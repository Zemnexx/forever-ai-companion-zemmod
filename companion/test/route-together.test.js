// Shared work done together (Route.lua), the owner's rule: before the
// character works an area, what is picked up nearby with work there is
// picked up first, unless fetching it costs more than coming back.
//   - Route.Relocate: the order's stops move to where the whole takes the
//     fewest minutes, the shared work done twice counted (Route.MarkAlike);
//   - Route.WorkMinutes: the creatures killed for one quest of a group count
//     for another's items of theirs; the same item is collected for each;
//   - a look weighs a quest by its work beyond what the route does anyway;
//   - the AI's order: only a clear return, and none with the player's notes;
//   - /ia datos: the shared work left apart, and why (Route.ApartLines).
// Each zone map is 4000 yd across: one map unit is 40 yd.
import test from 'node:test';
import assert from 'node:assert/strict';
import { runLua } from './helpers.js';
import { BOOT, ROUTE_FILES, ROUTE_PRELUDE } from './route-game.js';

const lua = (script, globals = {}, before = '') => runLua(before + BOOT + script, globals, ROUTE_FILES, ROUTE_PRELUDE);
const json = (script, globals, before) => JSON.parse(lua(script, globals, before));

// Stops by hand: S(id, x, y, extra); MOVED(stops, least): their order after Route.Relocate.
const STOPS = `
  local P, R = ns.Route.Place, ns.Route
  LOG = {}
  function S(id, x, y, extra)
    local p = P(1440, x, y)
    p.id, p.q, p.title, p.lvl, p.xp, p.minutes = id, tonumber(id:sub(2)), "Quest " .. id:sub(2), 25, 900, 0.5
    p.kind = ({ p = "pickup", o = "objective", t = "turnin" })[id:sub(1, 1)]
    for k, v in pairs(extra or {}) do p[k] = v end
    return p
  end
  CTX = R.TimeContext({}, 7, nil, {}, 7)
  function IDLIST(seq) local out = {} for i, s in ipairs(seq) do out[i] = s.id end return table.concat(out, " ") end
  function MOVED(stops, least) return IDLIST((R.Relocate(stops, P(1440, 50, 50), CTX, nil, least))) end
`;

test('an area is worked once: a pick-up on the way there, and its work in the same place, come before the area is left; never against what a stop needs, the log\'s room or a hand-in\'s wait', () => {
  const out = json(STOPS + `
    -- Quest 1 worked 800 yd east; quest 2, its giver 80 yd off that way, worked in the same place, was left for after quest 3, to the west.
    local function CASE(p2, o2)
      return { S("p1", 51, 50), S("o1", 70, 50), S("t1", 51, 50), S("p3", 40, 50), S("o3", 30, 50), S("t3", 40, 50),
        S("p2", 52, 52, p2), S("o2", 70, 51, o2), S("t2", 52, 52) }
    end
    local a = { together = MOVED(CASE()) }
    a.opened = MOVED(CASE({ predicted = true, afterTurnin = "t1" }))
    a.wait = MOVED({ S("o1", 60, 50), S("t1", 70, 50), S("t2", 55, 50, { waitTask = true }), S("o3", 71, 50) })
    R.LOG_SIZE = 1
    a.full = MOVED(CASE())
    R.LOG_SIZE = 20
    a.off = MOVED(CASE(), 1000)
    local again = R.Relocate(CASE(), P(1440, 50, 50), CTX)
    a.stable = IDLIST((R.Relocate(again, P(1440, 50, 50), CTX))) == IDLIST(again)
    RESULT = ns.Json.Encode(a)`);
  const at = (order, id) => order.split(' ').indexOf(id);
  assert.ok(at(out.together, 'p2') < at(out.together, 'o1') && Math.abs(at(out.together, 'o1') - at(out.together, 'o2')) === 1, out.together);
  assert.ok(at(out.opened, 'p2') > at(out.opened, 't1'), out.opened);
  assert.equal(out.wait.split(' ').indexOf('t2') > at(out.wait, 't1'), true, out.wait);
  assert.ok(at(out.full, 'p2') > at(out.full, 't1') && at(out.full, 'p3') > at(out.full, 't2'), 'one quest at a time in a log for one: ' + out.full);
  assert.equal(out.off, 'p1 o1 t1 p3 o3 t3 p2 o2 t2');
  assert.equal(out.stable, true);
});

test('the shared work counts: a quest for the same creatures is fetched first when the way there costs less than killing them twice, else not', () => {
  const run = (minutes) => json(STOPS + `
    -- Quest 2, its giver and the same creatures 800 yd past quest 1's: fetched first, the way there and back is about 5 minutes more.
    local list = { S("p1", 51, 50), S("o1", 60, 50), S("p2", 80, 50), S("o2", 81, 50), S("t2", 80, 50) }
    list[4].alike = ${minutes} > 0 and { [1] = ${minutes} } or nil
    RESULT = ns.Json.Encode({ order = MOVED(list) })`).order;
  const first = (o) => o.indexOf('p2') < o.indexOf('o1');
  assert.equal(first(run(2)), false, run(2));
  assert.equal(first(run(8)), true, run(8));
});

test('an objective 2 or more levels above is not moved to where the character would work it a level lower for a few minutes', () => {
  const out = json(STOPS + `
    LEVEL = 25
    UnitXPMax = function() return 1000 end
    UnitXP = function() return 0 end
    local function CASE(rel)
      local hard = { rel = rel, lvl = 25 + rel }
      return { S("o1", 52, 50, { xp = 1500 }), S("t1", 54, 50, { xp = 1500 }), S("o3", 58, 50), S("o2", 53, 50, hard) }
    end
    RESULT = ns.Json.Encode({ even = MOVED(CASE(0)), above = MOVED(CASE(2)) })`);
  assert.ok(out.even.indexOf('o2') < out.even.indexOf('t1'), out.even);
  assert.ok(out.above.indexOf('o2') > out.above.indexOf('t1'), out.above);
});

test('kills count for every quest that needs the creature: a kill and an item it drops, two items of its; the same item is collected for each', () => {
  const out = json(`
    local R = ns.Route
    local kill = { t = { { k = "n1", n = "Boar", c = 10, kind = "kill" } }, a = {} }
    local function item(k, c) return { t = { { k = k, n = k, c = c, kind = "collect", via = { "n1" }, kpi = 2 } }, a = {} } end
    local function after(first, second)
      local s = function(q) return { kind = "objective", q = q, lvl = 25, group = "G1" } end
      local shared = first and {} or nil
      if first then R.WorkMinutes(s(1), first, shared, 7, 1, 25) end
      local m, k = R.WorkMinutes(s(2), second, shared, 7, 1, 25)
      return { m, k }
    end
    RESULT = ns.Json.Encode({ alone = after(nil, item("i1", 8)), kill = after(kill, item("i1", 8)), more = after(item("i2", 8), item("i1", 8)),
      same = after(item("i1", 8), item("i1", 8)), back = after(item("i1", 8), kill) })`);
  const [m, k] = out.alone;
  // 16 kills for 8 items: 10 of them done by the kill quest, all by another item's.
  assert.ok(Math.abs(out.kill[0] / m - 6 / 16) < 1e-6 && Math.abs(out.kill[1] / k - 6 / 16) < 0.01, JSON.stringify(out));
  assert.deepEqual(out.more, [0, 0]);
  assert.deepEqual(out.same, out.alone);
  assert.deepEqual(out.back, [0, 0]);
});

test('what a quest saves is marked for quests in no group together, never for two parts of a chain; a group or another creature has none', () => {
  const out = json(STOPS + `
    local function need(k, nx) return { t = { { k = k, n = k, c = 10, kind = "kill" } }, a = {}, nx = nx } end
    local function mark(n1, n2, g)
      local a, b = S("o1", 60, 50, { group = g }), S("o2", 60, 50, { group = g })
      R.MarkAlike({ a, b }, { [1] = n1, [2] = n2 }, 7, 1, 25)
      return { a.alike and a.alike[2] or 0, b.alike and b.alike[1] or 0 }
    end
    RESULT = ns.Json.Encode({ same = mark(need("n1"), need("n1")), other = mark(need("n1"), need("n2")),
      chain = mark(need("n1", 2), need("n1")), group = mark(need("n1"), need("n1"), "G1") })`);
  assert.ok(out.same[0] > 1 && out.same[0] === out.same[1], JSON.stringify(out));
  assert.deepEqual([out.other, out.chain, out.group], [[0, 0], [0, 0], [0, 0]]);
});

test('the diagnostics say why shared work is still apart: the costs, or that it is not offered yet; a few lines at most', () => {
  const out = json(STOPS + `
    local function need() return { t = { { k = "n1", n = "Boar", c = 10, kind = "kill" } }, a = {} } end
    local N = { need(), need() }
    local function lines(extra) return R.ApartLines({ S("p1", 51, 50), S("o1", 60, 50), S("t1", 51, 50), S("p2", 40, 50, extra), S("o2", 60, 50), S("t2", 40, 50) }, N, CTX, P(1440, 50, 50)) or {} end
    R.APART_KEPT = 1
    RESULT = ns.Json.Encode({ cost = lines(), opens = lines({ afterTurnin = "t1" }), none = R.ApartLines({ S("p1", 51, 50), S("p2", 40, 50), S("o1", 60, 50), S("o2", 60, 50) }, N, CTX, P(1440, 50, 50)) or false })`);
  assert.equal(out.cost.length, 1);
  assert.match(out.cost[0], /^2 Quest 2 shares Boar with 1 Quest 1; fetching it first [+-]\d+\.\d min, coming back \+\d+\.\d min$/);
  assert.match(out.opens[0], /; opens after t1$/);
  assert.equal(out.none, false);
});

// In the game, Ashenvale: Boar Hunt in the log, its boars 800 yd east; Boar Meat's giver 60 yd from the character, off that way.
const GAME = `
  for k in pairs(QUESTS) do QUESTS[k] = nil end
  LOG, COMPLETE, NEXT_WAYPOINT, UIMAP, ONMAP, OBJECTIVES = {}, {}, {}, {}, {}, {}
  MAP, POS, ZONE, SUBZONE = 1440, { 0.5, 0.5 }, "Ashenvale", ""
  ns.Route.Speed = function() return 7, 0 end
  NPCS[8101] = { name = "Thicket Boar", spawns = { [331] = { { 70, 50 }, { 70.5, 50 }, { 71, 50 } } } }
  ITEMS[8201] = { name = "Boar Meat", npcDrops = { 8101 } }
  ADD_QUEST(910, "Boar Hunt", 1440, 0.70, 0.50, false, 25)
  QUESTS[910].objectives = { { { 8101 } } }
  OBJECTIVES[910] = { { text = "Thicket Boar slain: 0/15", numRequired = 15, numFulfilled = 0, finished = false } }
  ADD_QUEST(920, "Far Away", 1440, 0.20, 0.50, false, 25)
  NPCS[8301] = { name = "Cook", friendlyToFaction = "H", spawns = { [331] = { { 51, 51 } } } }
`;

test('a quest offered on the way that needs the creatures of work not started yet is weighed by what it adds, joins, and is picked up before that work', () => {
  const run = (hunt) => json(`
    local r = PLAN(true)
    ${hunt ? '' : 'r.stops.o910.started = true'}
    -- Boar Meat is offered now; the bar is over its worth alone.
    QUESTS[930] = QUEST_ROW("Boar Meat", 331, 25, 8301, { objectives = { nil, nil, { { 8201 } } }, finishedBy = { { 8301 } } })
    ns.QuestHelp.NoteXp(930, 700, 25)
    local worth
    local added = ns.Route.AddedWorth
    ns.Route.AddedWorth = function(...) local a, b = added(...); worth = a; return a, b end
    ns.Route.PlanBar = function() return 0 end
    r.looks = r.looks or { added = {} }
    ns.Route:AddLooked(r, { { id = 930, name = "Boar Meat", level = 25, giver = "Cook", at = { map = 1440, zone = "Ashenvale", x = 51, y = 51 } } })
    RESULT = ns.Json.Encode({ worth = worth or 0, order = KINDS(r), error = ns.Route.lastError or false })`, {}, GAME);
  const shared = run(true);
  const apart = run(false);
  assert.equal(shared.error, false);
  assert.ok(shared.worth > 0 && shared.worth !== apart.worth, `${shared.worth} against ${apart.worth}`);
  assert.ok(shared.order.includes('p930'), shared.order);
  assert.ok(shared.order.indexOf('p930') < shared.order.indexOf('o910'), shared.order);
});

test('the AI\'s order: an area it would come back to is worked once; with the player\'s notes its order stays', () => {
  const run = (notes) => json(`
    local r = PLAN(true)
    r.notes = ${notes ? '"far away first"' : 'nil'}
    r.ai = { state = "asking", id = "ai1" }
    ns.Route.AiTooFar = nil
    -- One step at a time across the zone: the objective beside the other left for the end.
    local steps = {}
    for _, id in ipairs({ "o910", "t910", "o920", "t920", "o940", "t940" }) do if r.stops[id] then steps[#steps + 1] = { kind = r.stops[id].kind, stop = id } end end
    local seen = {}
    local relocate = ns.Route.Relocate
    ns.Route.Relocate = function(seq, a, b, c, least) local out, n = relocate(seq, a, b, c, least); seen[#seen + 1] = { least or 0, n }; return out, n end
    ns.Route:OnResult({ id = "ai1", ok = true, model = "Test AI", data = { steps = steps } })
    RESULT = ns.Json.Encode({ seen = seen, n = #steps, state = r.ai.state })`, {}, GAME + `
    ADD_QUEST(940, "By the Boars", 1440, 0.705, 0.505, false, 25)`);
  const plain = run(false);
  assert.equal(plain.n, 6);
  assert.equal(plain.seen[0][0], 2, 'only a clear return');
  assert.ok(plain.seen[0][1] >= 1);
  const noted = run(true);
  assert.equal(noted.state, 'done');
  assert.ok(!Array.isArray(noted.seen) || noted.seen.every((s) => s[0] !== 2));
});
