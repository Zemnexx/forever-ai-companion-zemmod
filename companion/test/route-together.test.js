// Shared work done together (Route.lua), the owner's rule: before the
// character works an area, what is picked up nearby with work there is
// picked up first, unless fetching it costs more than coming back.
//   - Route.Relocate: the order's stops move to where the whole takes the
//     fewest minutes, the shared work done twice counted (Route.MarkAlike);
//   - Route.Reinsert, when planning: so do whole quests, a few at a time, by
//     the same costs and limits (Route.OrderRules);
//   - Route.WorkMinutes: the creatures killed for one quest of a group count
//     for another's items of theirs; the same item is collected for each;
//   - a look weighs a quest by its work beyond what the route does anyway;
//   - the AI's order: only a clear return, and none with the player's notes;
//   - /ia datos: the shared work left apart, and why (Route.ApartLines).
// Each zone map is 4000 yd across: one map unit is 40 yd.
import test from 'node:test';
import assert from 'node:assert/strict';
import { runLua } from './helpers.js';
import { BOOT, JOBS, ROUTE_FILES, ROUTE_PRELUDE } from './route-game.js';

const lua = (script, globals = {}, before = '') => runLua(before + BOOT + script, globals, ROUTE_FILES, ROUTE_PRELUDE);
const json = (script, globals, before) => JSON.parse(lua(script, globals, before));

// Stops by hand: S(id, x, y, extra); MOVED(stops, least): their order after
// Route.Relocate, BACK(stops) after Route.Reinsert.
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
  function BACK(stops) return IDLIST((R.Reinsert(stops, P(1440, 50, 50), CTX))) end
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

// Two quests from one camp, and two more once those are handed in, all four worked in one place 760 yd off.
const TWICE = `
  function CASE(extra)
    local function s(id, x, y) return S(id, x, y, extra and extra[id]) end
    return { s("p1", 51, 50), s("p2", 51, 51), s("o1", 70, 50), s("o2", 70, 51), s("t1", 51, 50), s("t2", 51, 51),
      s("p3", 52, 50), s("p4", 52, 51), s("o3", 71, 50), s("o4", 71, 51), s("t3", 52, 50), s("t4", 52, 51) }
  end
`;
const AS_IT_IS = 'p1 p2 o1 o2 t1 t2 p3 p4 o3 o4 t3 t4';
// Is each of these before the next?
const inOrder = (order, ...ids) => ids.every((id, i) => i === 0 || order.split(' ').indexOf(ids[i - 1]) < order.split(' ').indexOf(id));

test('quests that keep each other in a place, a hand-in between, are worked at once: no run of neighbours moves them, but the quests do, a few at a time; a yield between tries', () => {
  const out = json(STOPS + TWICE + `
    local a = { runs = MOVED(CASE()) }
    local start, tries = P(1440, 50, 50), 0
    local seq, n = R.Reinsert(CASE(), start, CTX, function() tries = tries + 1 end)
    a.back, a.n, a.tries = IDLIST(seq), n, tries
    a.stable = select(2, R.Reinsert(seq, start, CTX))
    R.RELOCATE_MOVES = 0
    a.off = BACK(CASE())
    RESULT = ns.Json.Encode(a)`);
  assert.equal(out.runs, AS_IT_IS);
  for (const p of ['p1', 'p2', 'p3', 'p4']) for (const o of ['o1', 'o2', 'o3', 'o4']) assert.ok(inOrder(out.back, p, o, 't1'), out.back);
  assert.equal(out.back.split(' ').length, 12);
  assert.deepEqual([out.n, out.stable, out.off], [1, 0, AS_IT_IS]);
  assert.ok(out.tries > 10, String(out.tries));
});

test('quests go back in within the limits: an opener\'s hand-in, a group\'s pick-ups first, a level, the log\'s room, a time limit, a hand-in\'s wait; stops in the character\'s instance stay first and those with no place last', () => {
  const out = json(STOPS + TWICE + `
    local a, at26 = {}, { atLevel = 26, reqLevel = 26 }
    a.opener = BACK(CASE({ p3 = { afterTurnin = "t1" }, p4 = { afterTurnin = "t2" } }))
    a.wait = BACK(CASE({ t2 = { waitTask = true } }))
    -- 11 minutes from one pick-up to its hand-in with the others' work between: in time or not.
    local function timed(limit)
      local extra = { o1 = { minutes = 4 }, o2 = { minutes = 4 } }
      for _, id in ipairs({ "p3", "o3", "t3", "p4", "o4", "t4" }) do extra[id] = { timed = limit } end
      return BACK(CASE(extra))
    end
    a.late, a.inTime = timed(15), timed(60)
    R.LOG_SIZE = 2
    a.room = BACK(CASE())
    R.LOG_SIZE = 20
    LEVEL = 25
    UnitXPMax, UnitXP = function() return 1800 end, function() return 0 end
    a.level = BACK(CASE({ p3 = at26, p4 = at26 }))
    -- One of a group: its giver past the other's work.
    local function pass(g) return BACK({ S("p1", 51, 50), S("p2", 71, 50, { group = g }), S("o1", 60, 50, { group = g }), S("o2", 72, 50, { group = g }), S("t2", 71, 50), S("t1", 51, 50) }) end
    a.alone, a.group = pass(), pass("G1")
    -- A hand-in inside the instance, and work nobody knows the place of.
    local seq = CASE()
    table.insert(seq, 1, S("t9", 50, 50, { inside = true }))
    table.insert(seq, 11, table.remove(seq, 12))
    for _, s in ipairs({ seq[1], seq[12] }) do for _, k in ipairs({ "x", "y", "map", "wx", "wy", "c" }) do s[k] = nil end end
    a.given, a.ends = IDLIST(seq), BACK(seq)
    RESULT = ns.Json.Encode(a)`);
  for (const x of ['opener', 'wait', 'late', 'level']) assert.equal(out[x], AS_IT_IS, x);
  assert.ok(inOrder(out.inTime, 'p3', 'o1', 't1'), out.inTime);
  // (Two at a time, still.)
  let log = 0;
  for (const id of out.room.split(' ')) {
    log += id[0] === 'p' ? 1 : id[0] === 't' ? -1 : 0;
    assert.ok(log <= 2, out.room);
  }
  assert.ok(inOrder(out.alone, 'o1', 'p2'), out.alone);
  assert.ok(inOrder(out.group, 'p2', 'o1'), out.group);
  assert.equal(out.given, 't9 p1 p2 o1 o2 t1 t2 p3 p4 o3 t3 o4 t4');
  assert.match(out.ends, /^t9 .*o1.* o4 t4$/);
  assert.ok(inOrder(out.ends, 'p3', 'o1'), out.ends);
});

test('a level between: a quest that brings it by itself is done first, though that costs more, and the one that waited goes with the others', () => {
  const out = json(STOPS + `
    LEVEL = 25
    UnitXPMax, UnitXP = function() return 1800 end, function() return 0 end
    -- Quests 1, 5 and 3 are worked in one place, 2 on the way back from there; 4 by the camp. The kills for
    -- 1 and 2 bring level 26 for quest 3, so it is worked on a second trip; quest 2 whole brings it as well.
    local function order(line, xp)
      local seq, at26 = {}, { atLevel = 26, reqLevel = 26 }
      local at = { p1 = { 51, 50 }, p5 = { 51, 50 }, p2 = { 51, 51 }, p3 = { 52, 50 }, p4 = { 51, 50 },
        o1 = { 70, 50 }, o5 = { 70, 51 }, o2 = { 60, 54 }, o3 = { 71, 50 }, o4 = { 50, 50 } }
      for id in line:gmatch("%S+") do
        local xy = at[id] or at["p" .. id:sub(2)]
        local s = S(id, xy[1], xy[2], id:sub(2) == "3" and at26 or nil)
        s.xp, s.killXp = id == "t2" and xp or 0, (id == "o1" or id == "o2") and 1000 or nil
        seq[#seq + 1] = s
      end
      return seq
    end
    local TWO = "p1 p5 p2 o1 o5 o2 p3 o3 t3 t1 t5 t2"
    local a = { as = TWO, runs = MOVED(order(TWO, 2000)), back = BACK(order(TWO, 2000)), low = BACK(order(TWO, 500)) }
    -- At most two at a time: quests 2 and 3 are, 1 and 5 stay; then 1 and 2 are, 3 stays and lacks its level.
    R.REINSERT_MOST = 2
    a.waits = BACK(order(TWO, 2000))
    a.lacks = BACK(order("p1 p2 o1 o2 p4 o4 t4 p3 o3 t3 t1 t2", 2000))
    RESULT = ns.Json.Encode(a)`);
  assert.equal(out.runs, out.as);
  for (const x of ['back', 'waits', 'lacks']) {
    assert.ok(inOrder(out[x], 'o2', 't2', 'p3', 'o1', 't3') && inOrder(out[x], 'p3', 'o3', 't1'), x + ': ' + out[x]);
  }
  assert.equal(out.low, out.as, 'it does not bring it by itself');
});

// The Barrens: two quests on an isle east of the camp, two to the west, and one more on the isle that the
// camp offers at level 16, which either two bring.
const ISLE = `
    UnitXP, UnitXPMax = function() return 0 end, function() return 4000 end
    for i = 1, 3 do JOB(110 + i, "Isle " .. i, { 50, 49.5 + i % 3 / 2 }, { 62, 49 + i }, 3000, { count = 5 }) end
    for i = 1, 2 do JOB(120 + i, "West " .. i, { 50, 48 + i }, { 20, 49 + i }, 3000, { count = 5 }) end
    QUESTS[113].requiredLevel = 16
`;
// (flow: what the plan does in turn: what was left out weighed again (Route.Select's improve), the quests put back.)
const isle = (more = '', script = '') => JSON.parse(lua(`
    REAL_RULES()
    local R, flow, select, back = ns.Route, {}, ns.Route.Select, ns.Route.Reinsert
    local function noted(kept, beyond, info)
      local improve = info.improve
      info.improve = function(...)
        if flow[#flow] ~= "improve" then flow[#flow + 1] = "improve" end
        local k, b, i = improve(...)
        if k then return noted(k, b, i) end
      end
      return kept, beyond, info
    end
    function R.Select(...) return noted(select(...)) end
    R.Reinsert = function(seq, ...) flow[#flow + 1] = "back " .. #seq; return back(seq, ...) end
    ${script}
    local r = PLAN(true)
    local trips, on = 0, false
    for _, s in ipairs(R.StopsOf({ steps = r.steps, r = r })) do
      if s.x > 55 and not on then trips = trips + 1 end
      on = s.x > 55
    end
    RESULT = ns.Json.Encode({ line = LINE(r), trips = trips, level = r.stops.p113.atLevel, flow = flow })`, {}, JOBS + ISLE + more));

test('a plan goes to an area once though the level for its last quest comes in between: the quests that bring it first', () => {
  const out = isle();
  assert.equal(out.level, 16);
  assert.equal(out.trips, 1, out.line);
  for (const id of ['t111', 't112', 't113', 't121', 't122']) assert.ok(out.line.includes(id), out.line);
  assert.deepEqual(out.flow, ['improve', 'back 15', 'improve'], 'looked over again only when something came in');
  // (An order that has no steps for one of them is not used.)
  const lost = isle('', `R.Reinsert = function(seq)
    local out = {}
    for _, s in ipairs(seq) do if s.q ~= 122 then out[#out + 1] = s end end
    return out, 1
  end`);
  assert.ok(lost.line.includes('t122'), lost.line);
});

test('the minutes saved let another quest in, and the order with it is looked over once more', () => {
  // (At most 30 minutes: with two trips to the isle five of the six take 28.9, with one all six take 29.3.)
  const out = isle('JOB(131, "North", { 50, 49 }, { 50, 47 }, 2500, { count = 6 })', 'R.PLAN_MAX_MINUTES = 30');
  for (const id of ['t111', 't112', 't113', 't121', 't122', 't131']) assert.ok(out.line.includes(id), out.line);
  assert.equal(out.trips, 1, out.line);
  assert.deepEqual(out.flow, ['improve', 'back 15', 'improve', 'back 18']);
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

test('the shared work with a group counts from its first work on, whose kills are all of theirs, once: its last work never waits for a quest that comes after the first', () => {
  const out = json(STOPS + `
    -- Quests 1 and 3 need the same creatures (a group), so does 2, which 1 opens.
    local function order(g)
      return { S("p1", 51, 50, { group = g }), S("p3", 51, 51, { group = g }), S("o1", 60, 51, { group = g }), S("o3", 60, 50, { group = g, alike = { [2] = 3 } }),
        S("t1", 51, 50), S("t3", 51, 51), S("p2", 51, 50, { afterTurnin = "t1" }), S("o2", 60, 50, { alike = { [3] = 3 } }), S("t2", 51, 50) }
    end
    local a = { alone = BACK(order()), group = BACK(order("G1")), as = IDLIST(order()) }
    -- (Two of a group that share with quest 2: one time the work, not two.)
    local list = order("G1")
    list[8].alike = { [1] = 2, [3] = 3 }
    local rules = R.OrderRules(list, P(1440, 50, 50), CTX)
    local at = {}
    for i, s in ipairs(list) do at[s] = i end
    a.once, a.none = rules.twice(function(s) return at[s] end), rules.twice(function(s) return s.id == "p2" and 0 or at[s] end)
    RESULT = ns.Json.Encode(a)`);
  assert.ok(inOrder(out.alone, 'p2', 'o3'), 'worked with quest 2\'s: ' + out.alone);
  assert.equal(out.group, out.as);
  assert.deepEqual([out.once, out.none], [3, 0]);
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
    RESULT = ns.Json.Encode({ even = MOVED(CASE(0)), above = MOVED(CASE(2)), evenBack = BACK(CASE(0)), aboveBack = BACK(CASE(2)) })`);
  for (const even of [out.even, out.evenBack]) assert.ok(even.indexOf('o2') < even.indexOf('t1'), even);
  for (const above of [out.above, out.aboveBack]) assert.ok(above.indexOf('o2') > above.indexOf('t1'), above);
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
