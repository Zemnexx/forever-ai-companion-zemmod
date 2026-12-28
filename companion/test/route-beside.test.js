// What is done on passing, and what is not left behind (Route.lua):
//   - a pick-up of the plan, or the hand-in of a complete quest, beside the
//     character or a stop on the way is done then rather than on the way back
//     (Route.Beside): in the plan, on a re-sort, in the AI's order, and when
//     the character comes near while walking (Route:CheckBeside);
//   - so is any hand-in whose work is done by then, once the plan's quests
//     are settled (Route.HandInsUp), and one whose taker the character
//     comes near;
//   - below level 20, a plan that has its least goes on a far trip (across
//     the sea, or a long way to another zone) only when that doesn't slow it
//     down (Route.FAR_TRIP_SHARE).
// Each zone map is 4000 yd across: one map unit is 40 yd.
import test from 'node:test';
import assert from 'node:assert/strict';
import { runLua } from './helpers.js';
import { BOOT, JOBS, ROUTE_FILES, ROUTE_PRELUDE } from './route-game.js';

const lua = (script, globals = {}, before = '') => runLua(before + BOOT + script, globals, ROUTE_FILES, ROUTE_PRELUDE);
const json = (script, globals, before) => JSON.parse(lua(script, globals, before));

// Stops for the local order, by hand: S(id, x, y, block, extra).
const STOPS = `
  local P, R = ns.Route.Place, ns.Route
  LOG = {}
  function S(id, x, y, block, extra)
    local p = P(1440, x, y)
    p.id, p.q, p.title, p.lvl, p.xp, p.minutes, p.block = id, tonumber(id:sub(2)), id, 25, 900, 0.5, block
    p.kind = ({ p = "pickup", o = "objective", t = "turnin" })[id:sub(1, 1)]
    for k, v in pairs(extra or {}) do p[k] = v end
    return p
  end
  function ORDER(stops, x, y)
    local out = {}
    for _, st in ipairs(R.LocalOrder(stops, P(1440, x or 50, y or 50), {}, {})) do if st.stop then out[#out + 1] = st.stop end end
    return out
  end
  -- The owner's case: a giver 30 yd west (p1), its quest handed in at the last camp; the plan's
  -- first camp 320 yd east, then back past the giver to the second one.
  function CASE(extra)
    return { S("p1", 49.25, 50, 2, extra), S("t1", 40, 50, 2), S("p2", 58, 50, 1), S("o2", 60, 50, 1), S("t2", 58, 50, 1), S("p3", 42, 50, 2), S("o3", 41, 50, 2), S("t3", 40, 50, 2) }
  end
`;

test('a pick-up beside the character is done before the route goes the other way and comes back; so is a complete hand-in; not one its opener or the log\'s size holds back', () => {
  const out = json(STOPS + `
    local a = { now = ORDER(CASE()) }
    R.BESIDE_YARDS = 0
    a.before = ORDER(CASE())
    R.BESIDE_YARDS = 150
    -- 280 yd away: not beside.
    local far = CASE()
    far[1] = S("p1", 43, 50, 2)
    a.far = ORDER(far)
    -- Opened by the hand-in of 2.
    a.after = ORDER(CASE({ predicted = true, afterTurnin = "t2" }))
    -- A full log: the other camp's quest comes first and back out of it.
    R.LOG_SIZE = 1
    a.full = ORDER(CASE())
    R.LOG_SIZE = 20
    -- A complete quest's taker beside the character.
    a.hand = ORDER({ S("t9", 49.25, 50, 2, { complete = true }), S("p2", 58, 50, 1), S("o2", 60, 50, 1), S("t2", 58, 50, 1), S("p3", 42, 50, 2), S("o3", 41, 50, 2), S("t3", 40, 50, 2) })
    -- Beside a stop on the way: the giver by the first camp's objective.
    a.way = ORDER({ S("p1", 60, 51, 2), S("t1", 40, 50, 2), S("p2", 52, 50, 1), S("o2", 60, 50, 1), S("t2", 52, 50, 1), S("p3", 42, 50, 2), S("o3", 41, 50, 2), S("t3", 40, 50, 2) })
    RESULT = ns.Json.Encode(a)`);
  assert.deepEqual(out.now, ['p1', 'p2', 'o2', 't2', 'p3', 'o3', 't1', 't3']);
  assert.ok(out.before.indexOf('p1') > out.before.indexOf('t2'), out.before.join());
  assert.equal(out.far[0], 'p2');
  assert.ok(out.after.indexOf('p1') > out.after.indexOf('t2'), out.after.join());
  assert.ok(out.full.indexOf('p1') > out.full.indexOf('t2'), out.full.join());
  assert.equal(out.hand[0], 't9');
  assert.ok(out.way.indexOf('p1') < out.way.indexOf('t2'), out.way.join());
  for (const k of ['now', 'before', 'after', 'full']) assert.equal(out[k].length, 8, k);
});

// A plan in Ashenvale: two camps, east (first) and west; the giver of 300 in between.
const CAMPS = `
  for k in pairs(QUESTS) do QUESTS[k] = nil end
  LOG, COMPLETE, NEXT_WAYPOINT, UIMAP, ONMAP, OBJECTIVES = {}, {}, {}, {}, {}, {}
  LEVEL = 30
  MAP, POS, ZONE, SUBZONE = 1440, { 0.62, 0.5 }, "Ashenvale", ""
  function OFFER(id, name, x, y, bx, by, map, level, count)
    local area = AREA_OF[map or 1440]
    NPCS[40000 + id] = { name = "Giver " .. id, friendlyToFaction = "H", spawns = { [area] = { { x, y } } } }
    local points = {}
    for i = 0, 11 do points[#points + 1] = { bx + i % 4 * 0.3, by + math.floor(i / 4) * 0.3 } end
    NPCS[50000 + id] = { name = "Beast " .. id, spawns = { [area] = points } }
    QUESTS[id] = QUEST_ROW(name, area, level or 30, 40000 + id, { objectives = { { { 50000 + id } } }, finishedBy = { { 40000 + id } },
      objectivesText = "Kill " .. (count or 8) .. " Beast " .. id })
  end
  function WAIT(seconds) RUN_FRAMES(math.floor(seconds / 0.016) + 1) end
  function LEFT(r) local out = {} for _, st in ipairs(r.steps) do if st.stop and not st.state then out[#out + 1] = st.stop end end return out end
`;
const WALK = CAMPS + `
  for i = 1, 3 do OFFER(100 + i, "East " .. i, 63, 50 + i, 66, 50 + i) end
  for i = 1, 3 do OFFER(200 + i, "West " .. i, 30, 50 + i, 27, 50 + i) end
  OFFER(300, "Between", 48, 50, 26, 50)
`;

test('a settled order: a hand-in is done where the way passes its taker, its work done by then, not on a later visit; nothing else moves, and a move that upsets another is undone alone', () => {
  const out = json(STOPS + `
    local ctx = R.TimeContext({}, 7, nil, {}, 7)
    -- The hub at 50: the work of 1, 2 and 4 west of it, that of 3 east; 2 and 4 handed in only after 3.
    local function HUB(x2)
      return { S("o1", 40, 50), S("o2", 38, 50), S("o4", 39, 50), S("t1", 50, 50), S("p3", 50, 50), S("p5", 62, 51), S("o3", 62, 50), S("t3", 50, 50), S("t4", 50, 51), S("t2", x2 or 50, 50),
        S("o5", 40, 49), S("t5", 50, 50) }
    end
    local function UP(seq, most)
      local r = { stops = {}, at = P(1440, 45, 50) }
      for _, s in ipairs(seq) do r.stops[s.id] = s end
      local given, out = R.StepsFor(seq, r.at, {}, ctx), {}
      local steps = R.HandInsUp(given, r, r.at, {}, ctx, nil, most)
      for _, st in ipairs(steps) do if st.stop then out[#out + 1] = st.stop end end
      return out, steps == given, (R.OrderMinutes(given, r, ctx, nil, r.at))
    end
    local a = {}
    a.up = UP(HUB())
    -- (What the plan's quests are chosen over: only what is complete now.)
    a.now = select(2, R.Beside(HUB(), P(1440, 45, 50), ctx))
    -- 120 yd west, on the way to the last work: 240 there and back before, more than BESIDE_ALLOW.
    a.off = UP(HUB(47))
    -- No minute more than given.
    local _, _, minutes = UP(HUB())
    _, a.kept = UP(HUB(), minutes - 1)
    -- One that would upset another (here: said to): that one stays, the other goes.
    local broken = R.GateBroken
    function R.GateBroken(seq)
      for i, s in ipairs(seq) do if s.id == "t2" and i < 10 then return s end end
      return broken(seq)
    end
    a.one = UP(HUB())
    R.GateBroken = broken
    RESULT = ns.Json.Encode(a)`);
  assert.deepEqual(out.up, ['o1', 'o2', 'o4', 't1', 't2', 't4', 'p3', 'p5', 'o3', 't3', 'o5', 't5'], out.up.join());
  assert.equal(out.now, false);
  assert.deepEqual(out.off, ['o1', 'o2', 'o4', 't1', 't4', 'p3', 'p5', 'o3', 't3', 't2', 'o5', 't5'], out.off.join());
  assert.equal(out.kept, true);
  assert.deepEqual(out.one, ['o1', 'o2', 'o4', 't1', 't4', 'p3', 'p5', 'o3', 't3', 't2', 'o5', 't5'], out.one.join());
});

test('walking past a giver of the plan: its pick-up moves up once, nothing else moves, and it stays up; the AI\'s order too', () => {
  const out = json(`
    local r = PLAN(true)
    local a = { first = LEFT(r) }
    WAIT(12)
    -- Off the plan's way, 32 yd from the giver, the east camp still to do.
    GO(1440, 0.488, 0.50)
    ns.Route.ELSEWHERE_HOLD = 1e9
    WAIT(3)
    a.near, a.trigger = LEFT(r), r.resorted and r.resorted.trigger
    local n = 0
    ns.Route.onResort = function(t) n = n + 1 end
    for _, x in ipairs({ 0.49, 0.50, 0.505, 0.495, 0.488, 0.50 }) do POS = { x, 0.5 }; WAIT(12) end
    a.sorts, a.after = n, LEFT(r)
    -- A re-sort from there: still up.
    ns.Route:Resort("test")
    a.resorted = LEFT(r)
    -- The AI leaves it for the way back, after two pick-ups in the west: done on passing all the same.
    local steps = {}
    for _, id in ipairs(a.resorted) do if id ~= "p300" then steps[#steps + 1] = { stop = id } end end
    table.insert(steps, 3, { stop = "p300" })
    r.ai = { state = "asking", id = "x", done = ns.Route.DoneCount(r) }
    ns.Route:OnResult({ id = "x", ok = true, data = { steps = steps } })
    a.ai, a.source = LEFT(r), r.source
    RESULT = ns.Json.Encode(a)`, {}, WALK);
  assert.ok(out.first.includes('p300') && out.first[0] !== 'p300', out.first.join());
  assert.equal(out.trigger, 'beside');
  assert.deepEqual(out.near, ['p300', ...out.first.filter((id) => id !== 'p300')]);
  assert.deepEqual([out.sorts, out.after], [0, out.near]);
  assert.equal(out.resorted[0], 'p300');
  assert.equal(out.source, 'ai');
  assert.equal(out.ai[0], 'p300', out.ai.join());
  assert.equal(out.ai.length, out.first.length);
});

test('walking past the taker of a quest whose work was done on the way: it is handed in first; one still to do waits', () => {
  const out = json(`
    REAL_RULES()
    local r, a = PLAN(true), {}
    a.plan = LINE(r)
    for _, id in ipairs({ 111, 112 }) do ACCEPT(id, QUESTS[id].name, 15) end
    COMPLETE[111] = true
    FIRE("QUEST_LOG_UPDATE")
    RUN_FRAMES(50)
    a.done = LINE(r)
    GO(1413, 0.545, 0.54)
    RUN_FRAMES(700)
    a.near, a.trigger = LINE(r), r.resorted and r.resorted.trigger
    RESULT = ns.Json.Encode(a)`, {}, JOBS + `
    JOB(111, "First", { 50, 50 }, { 54, 50 }, 3000, { back = { 54, 55 } })
    JOB(112, "Second", { 50, 50 }, { 57, 50 }, 3000, { back = { 54, 55 } })
  `);
  assert.deepEqual(out, { plan: 'p111 p112 o111 o112 t111 t112', done: 'o112 t111 t112', near: 't111 o112 t112', trigger: 'beside' });
});

// Level 15 in the Barrens: a hub of six by the character (over 45 minutes),
// and four quests across the sea (Stranglethorn Vale, by the boat from
// Ratchet), their rate with the ride about four fifths of the hub's.
const SEA = CAMPS + `
  MAPS[1411] = { name = "Durotar", mapType = 3, parentMapID = 1414, ox = 8000, oy = 8000 }
  MAPS[1434] = { name = "Stranglethorn Vale", mapType = 3, parentMapID = 1415, ox = 0, oy = 16000, c = 0 }
  AREAS[14], AREAS[33] = "Durotar", "Stranglethorn Vale"
  AREA_OF[1411], AREA_OF[1434] = 14, 33
  LEVEL = 15
  MAP, POS, ZONE = 1413, { 0.55, 0.5 }, "The Barrens"
  XPS = {}
  for i = 1, 6 do OFFER(110 + i, "Hub " .. i, 56, 50 + i, 59, 50 + i, 1413, 15, 20); XPS[110 + i] = { 15, 10000 } end
  for i = 1, 4 do OFFER(400 + i, "Far " .. i, 33, 28 + i, 36, 28 + i, 1434, 15, 20); XPS[400 + i] = { 15, 12000 } end
  -- (Creatures too low to give any experience: only the quests'.)
  for id, n in pairs(NPCS) do if id > 50000 then n.minLevel, n.maxLevel = 1, 1 end end
  LibQuestieDB.Support = { Get = function(n) return n == "QuestXP" and { db = XPS } or nil end }
  function WHERE(fresh)
    if fresh then ns.Core:CharData().route = nil end
    LAST = PLAN(false)
    local n = { far = 0, hub = 0 }
    for _, s in pairs(LAST.stops) do if s.kind == "pickup" then local k = s.q > 400 and "far" or "hub"; n[k] = n[k] + 1 end end
    return { n.hub, n.far }
  end
`;

test('below level 20 a plan with its 45 minutes ends rather than cross the sea for less than its own rate, and says so; a last plan that crossed doesn\'t hold on to it; a trip worth it, a plan still short and level 20 cross as before', () => {
  const run = (locale) => json(`
    local R, a = ns.Route, {}
    R.FAR_TRIP_SHARE = 0.75
    a.without = WHERE(true)
    R.FAR_TRIP_SHARE = 1
    a.again = WHERE(false)
    a.rule = WHERE(true)
    a.minutes = LAST.minutes
    a.line = (R.VerdictLines(LAST) or {})[1]
    a.text = R.VerdictText(LAST.verdicts.list[1])
    -- (Level 15 counted as past the low levels: at 20 these quests would be green.)
    R.LEVEL_GATE_BELOW = 15
    a.at20 = WHERE(true)
    R.LEVEL_GATE_BELOW = 20
    for i = 1, 4 do XPS[400 + i][2] = 16000 end
    a.better = WHERE(true)
    for i = 1, 4 do XPS[400 + i][2] = 12000; QUESTS[112 + i] = nil end
    a.short = WHERE(true)
    RESULT = ns.Json.Encode(a)`, { LOCALE: locale }, SEA);
  const out = run('enUS');
  assert.deepEqual(out.without, [6, 4]);
  assert.deepEqual([out.again, out.rule], [[6, 0], [6, 0]]);
  assert.ok(out.minutes >= 45, String(out.minutes));
  assert.match(out.line, /^40\d Far \d \(Stranglethorn Vale\): a trip of \d+ min that would slow the plan down \(\d+ xp\/min with the rides, the plan's [\d,]+\); 4 quests together$/);
  assert.match(out.text, /^a trip of \d+ min that would slow the plan down: /);
  assert.match(run('esES').text, /^un viaje de \d+ min que haría el plan más lento: /);
  assert.deepEqual(out.at20, [6, 4]);
  assert.deepEqual(out.better, [6, 4]);
  assert.deepEqual(out.short, [2, 4], 'under 45 minutes: as before');
});
