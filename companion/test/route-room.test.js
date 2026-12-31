// The plan never leaves better work close by for worse work far away
// (Route.lua), the owner's case of 2026-12-28: a level 8 character by the
// Echo Isles, six quests there in the log, and a plan kept to Tirisfal
// that had "no room" for them.
//   - below level 20 a far trip waits until nothing on this side passes,
//     whatever the plan's length;
//   - a full plan exchanges what is worth less for what found no room, a
//     group's quests one by one (Route.Select's exchange, and once more over
//     the order the plan is walked in: its improve);
//   - a plan again gives what a fresh one does, but for PLAN_MARGIN;
//   - a quest begun, its work left beside the character, is not dropped as low.
// And the plan used fits, whatever came before (its walked order, not only
// the one it was filled in): no longer than its length, no more crossings
// than CROSS_MAX, a stop with no known place last and no bridge between far ones.
import test from 'node:test';
import assert from 'node:assert/strict';
import { runLua } from './helpers.js';
import { BOOT, JOBS, ROUTE_FILES, ROUTE_PRELUDE } from './route-game.js';

// (The rules as in the game.)
const json = (script, globals = {}, before = '') => JSON.parse(runLua(before + BOOT + 'LONE_RULE_ON() STAY_OFF()\n' + script, globals, ROUTE_FILES, ROUTE_PRELUDE));

// Level 15 in the Barrens: six quests by the character (111 to 116), four
// across the sea in Stranglethorn Vale (401 to 404), each worth more but
// not for the ride. Each zone map is 4000 yd across: one map unit is 40 yd.
const WORLD = `
  for k in pairs(QUESTS) do QUESTS[k] = nil end
  LOG, COMPLETE, NEXT_WAYPOINT, UIMAP, ONMAP, OBJECTIVES = {}, {}, {}, {}, {}, {}
  MAPS[1411] = { name = "Durotar", mapType = 3, parentMapID = 1414, ox = 8000, oy = 8000 }
  MAPS[1434] = { name = "Stranglethorn Vale", mapType = 3, parentMapID = 1415, ox = 0, oy = 16000, c = 0 }
  AREAS[14], AREAS[33] = "Durotar", "Stranglethorn Vale"
  AREA_OF[1411], AREA_OF[1434] = 14, 33
  LEVEL = 15
  MAP, POS, ZONE, SUBZONE = 1413, { 0.55, 0.5 }, "The Barrens", ""
  XPS = {}
  function OFFER(id, name, x, y, bx, by, map, xp, count)
    local area = AREA_OF[map]
    NPCS[40000 + id] = { name = "Giver " .. id, friendlyToFaction = "H", spawns = { [area] = { { x, y } } } }
    local points = {}
    for i = 0, 11 do points[#points + 1] = { bx + i % 4 * 0.3, by + math.floor(i / 4) * 0.3 } end
    NPCS[50000 + id] = { name = "Beast " .. id, minLevel = 1, maxLevel = 1, spawns = { [area] = points } }
    QUESTS[id] = QUEST_ROW(name, area, 15, 40000 + id, { objectives = { { { 50000 + id } } }, finishedBy = { { 40000 + id } },
      objectivesText = "Kill " .. (count or 20) .. " Beast " .. id })
    XPS[id] = { 15, xp }
  end
  for i = 1, 6 do OFFER(110 + i, "Near " .. i, 56, 50 + i, 59, 50 + i, 1413, 10000) end
  for i = 1, 4 do OFFER(400 + i, "Far " .. i, 33, 28 + i, 36, 28 + i, 1434, 12000) end
  LibQuestieDB.Support = { Get = function(n) return n == "QuestXP" and { db = XPS } or nil end }
  GetQuestLogRewardXP = function(id) return XPS[id] and XPS[id][2] or nil end
  -- The near quests hidden (neither offered nor in the log), and picked up.
  function HIDE() for i = 1, 6 do DONE[#DONE + 1] = 110 + i; DONE_SET[110 + i] = true end end
  function PICK_UP()
    for i = 1, 6 do
      DONE_SET[110 + i] = nil
      for k = #DONE, 1, -1 do if DONE[k] == 110 + i then table.remove(DONE, k) end end
      LOG[#LOG + 1] = { id = 110 + i, title = "Near " .. i, level = 15 }
    end
  end
  function COUNTS(r)
    local n, seen = { 0, 0 }, {}
    for _, s in pairs(r.stops) do if not seen[s.q] then seen[s.q] = true; local k = s.q > 400 and 2 or 1; n[k] = n[k] + 1 end end
    return n
  end
  function AFRESH() ns.Core:CharData().route = nil; return PLAN(false) end
`;

test('the owner\'s case: a plan kept far away, full; the better quests picked up here since go in, and the far trip out, as in a fresh plan', () => {
  const run = (gate) => json(`
    local R, a = ns.Route, {}
    R.MAX_STOPS = 14
    R.LEVEL_GATE_BELOW = ${gate}
    HIDE()
    a.before = COUNTS(PLAN(false))
    PICK_UP()
    local r = PLAN(false)
    a.kept, a.keptRate = COUNTS(r), r.xpPerHour
    r = AFRESH()
    a.fresh, a.freshRate = COUNTS(r), r.xpPerHour
    a.margin, a.error = R.PLAN_MARGIN, R.lastError or false
    RESULT = ns.Json.Encode(a)`, {}, WORLD);
  // Below level 20, and by the exchange alone past it.
  for (const gate of [20, 15]) {
    const out = run(gate);
    assert.equal(out.error, false);
    assert.deepEqual(out.before, [0, 4], 'the trip is all there is');
    assert.equal(out.kept[0], 6, `${gate}: ${out.kept}`);
    assert.deepEqual(out.kept, out.fresh);
    assert.ok(out.keptRate * (1 + out.margin) >= out.freshRate, `${out.keptRate} against ${out.freshRate}`);
  }
});

test('the exchange: with it off the full plan keeps the worse work; with it nothing left out for room is clearly better than what could make room for it', () => {
  const out = json(`
    local R, a = ns.Route, {}
    R.LEVEL_GATE_BELOW, R.MAX_STOPS, R.PLAN_MARGIN = 15, 14, 100
    R.LOG_LOSS = 0 -- (the last plan's quests held by that margin alone: those picked up here are of the log)
    for i = 1, 6 do XPS[110 + i][2] = 14000 end
    HIDE()
    PLAN(false)
    PICK_UP()
    local saved = SERIALIZE(ns.Core:CharData().route)
    local rounds, most, walked = R.EXCHANGE_ROUNDS, R.SWAP_MAX, R.WALKED_TRIES
    R.EXCHANGE_ROUNDS, R.SWAP_MAX, R.WALKED_TRIES = 0, 0, 0
    a.off, a.found = COUNTS(PLAN(false)), SANITY_TAKE()
    ns.Core:CharData().route = load("return " .. saved)()
    R.EXCHANGE_ROUNDS, R.SWAP_MAX, R.WALKED_TRIES = rounds, most, walked
    a.on = COUNTS(PLAN(false))
    RESULT = ns.Json.Encode(a)`, {}, WORLD);
  assert.equal(out.off[1], 4);
  assert.match(out.found[0], /^room: .*11\d.* is not in the plan, \d+ xp\/min; for .*Stranglethorn Vale.* the plan gives \d+ instead of \d+$/, 'the owner\'s complaint, seen by the tests\' own check');
  assert.equal(out.on[0], 6, out.on.join());
});

test('below level 20 a far trip waits while anything here passes, though the plan is short and the trip worth more; at 20 the best goes first', () => {
  const run = (gate) => json(`
    ns.Route.LEVEL_GATE_BELOW = ${gate}
    for i = 1, 4 do XPS[400 + i][2] = 60000 end
    for i = 3, 6 do QUESTS[110 + i] = nil end
    ns.Route.MAX_STOPS = 12
    ns.Route.EXCHANGE_ROUNDS = 0
    RESULT = ns.Json.Encode(COUNTS(PLAN(false)))`, {}, WORLD);
  assert.deepEqual(run(20)[0], 2);
  assert.deepEqual(run(15), [0, 4]);
});

test('below level 20 the nearer kind of trip goes first: a long way on this side before one across the sea, though that is worth more', () => {
  const run = (gate) => json(`
    ns.Route.LEVEL_GATE_BELOW = ${gate}
    MAP, POS, ZONE = 1454, { 0.5, 0.5 }, "Orgrimmar"
    for i = 1, 4 do XPS[400 + i][2] = 30000 end
    local r = PLAN(false)
    local a = { counts = COUNTS(r) }
    for _, st in ipairs(r.steps) do if st.stop then a.first = r.stops[st.stop].q break end end
    RESULT = ns.Json.Encode(a)`, {}, WORLD);
  const out = run(20);
  assert.deepEqual(out.counts, [6, 4], 'both, over ten minutes away each');
  assert.ok(out.first < 400, `${out.first}`);
  assert.deepEqual(run(15).counts, [0, 4]);
});

test('a quest begun whose work left is beside the character stays, though its hand-in is far; not begun, it is left out', () => {
  const run = (have) => json(`
    -- Old Business: its beasts by the character, handed in across the zone.
    OFFER(200, "Old Business", 20, 20, 51, 46, 1413, 3000, 4)
    LOG[#LOG + 1] = { id = 200, title = "Old Business", level = 15 }
    OBJECTIVES[200] = { { text = "Beast 200 slain: ${have}/4", numRequired = 4, numFulfilled = ${have}, finished = false } }
    ns.Route.PLAN_MARGIN = 100 -- (the kept plan)
    PLAN(false)
    local r = PLAN(false)
    RESULT = ns.Json.Encode({ planned = r.stops.o200 ~= nil, started = r.stops.o200 and r.stops.o200.started or false, near = COUNTS(r)[1] })`, {}, WORLD + `
    for i = 1, 4 do QUESTS[400 + i] = nil end`);
  const begun = run(3);
  const not = run(0);
  assert.equal(begun.planned, true, JSON.stringify(begun));
  assert.equal(begun.started, true);
  assert.equal(not.planned, false, JSON.stringify(not));
});

const jobs = (script, before) => JSON.parse(runLua(JOBS + before + BOOT + 'REAL_RULES()\n' + script, {}, ROUTE_FILES, ROUTE_PRELUDE));
const QUESTS_IN = `
  local r, qs, seen = PLAN(true), {}, {}
  for _, s in pairs(r.stops) do if not seen[s.q] then seen[s.q] = true; qs[#qs + 1] = s.q end end
  table.sort(qs)
`;

test('a good quest that shares its work with poor ones is not held back by them until lesser work has taken the room', () => {
  const out = jobs(`
    ns.Route.PLAN_MAX_MINUTES = 84
    -- (The fill alone.)
    ns.Route.EXCHANGE_ROUNDS, ns.Route.WALKED_TRIES = 0, 0${QUESTS_IN}
    RESULT = ns.Json.Encode(qs)`, `
    for i = 1, 5 do JOB(110 + i, "Camp " .. i, { 52, 47 + i }, { 55, 47 + i }, 5000, { count = 25 }) end
    JOB(201, "Few", { 53, 60 }, { 55, 60 }, 2600, { count = 8 })
    JOB(202, "Many", { 53, 61 }, { 55, 60 }, 400, { count = 60, same = 201 })
    JOB(203, "More", { 53, 62 }, { 55, 60 }, 400, { count = 90, same = 201 })
    for i = 1, 4 do JOB(140 + i, "Lesser " .. i, { 48, 32 + 8 * i }, { 46, 32 + 8 * i }, 4300, { count = 25 }) end`);
  assert.ok(out.includes(201) && !out.includes(202) && !out.includes(203), out.join());
});

test('a full plan: one quest of a group makes the room, not the whole group, whose other quests are worth more', () => {
  const run = (tries) => jobs(`
    ns.Route.MAX_STOPS = 18
    ns.Route.EXCHANGE_ROUNDS, ns.Route.WALKED_TRIES = ${tries ? 2 : 0}, ${tries}${QUESTS_IN}
    RESULT = ns.Json.Encode({ qs = qs, found = SANITY_TAKE() })`, `
    for i = 1, 4 do JOB(110 + i, "Camp " .. i, { 52, 47 + i }, { 55, 47 + i }, 3000, { count = 15 }) end
    JOB(115, "Camp 5", { 53, 54 }, { 55, 51 }, 300, { count = 15, same = 114 })
    JOB(121, "East 1", { 66, 50 }, { 69, 50 }, 3000, { count = 15 })
    JOB(122, "East 2", { 66, 56 }, { 69, 56 }, 3000, { count = 15 })`);
  const off = run(0);
  assert.deepEqual(off.qs, [111, 112, 113, 114, 115, 121]);
  assert.match(off.found.join(), /^room: q122 is not in the plan, \d+ xp\/min; for 115 the plan gives \d+ instead of \d+$/);
  assert.deepEqual(run(12), { qs: [111, 112, 113, 114, 121, 122], found: [] });
});

// The check every plan of the route tests goes through (route-game.js,
// SANITY): what it is told to look for, it finds.
test('the tests\' own check of a plan finds each kind of mistake, and none in a plan as made', () => {
  const out = jobs(`
    local R, a = ns.Route, { found = {} }
    IN_LOG(150)
    local r = PLAN(true)
    a.plain, a.plans = SANITY_TAKE(), SANITY.plans
    local function check(name, change)
      local copy = {}
      for k, v in pairs(r) do copy[k] = v end
      copy.steps, copy.stops = {}, {}
      for i, st in ipairs(r.steps) do copy.steps[i] = st end
      for id, s in pairs(r.stops) do local x = {} for k, v in pairs(s) do x[k] = v end copy.stops[id] = x end
      change(copy)
      SANITY_CHECK(copy, name, true)
      a.found[name] = table.concat(SANITY_TAKE(), "; ")
    end
    local function at(p, id) for i, st in ipairs(p.steps) do if st.stop == id then return i end end end
    local function move(p, id, to) table.insert(p.steps, to, table.remove(p.steps, at(p, id))) end
    check("opener", function(p) move(p, "p502", 1) end)
    check("whole", function(p) table.remove(p.steps, at(p, "t111")) end)
    check("order", function(p) move(p, "o111", 1) end)
    check("group", function(p) p.stops.p112.predicted = true; move(p, "p111", 1); move(p, "o111", 2) end)
    check("timed", function(p) move(p, "p700", 1); move(p, "t700", at(p, "o150") - 1) end)
    check("size", function(p) p.minutes = 200 end)
    check("level", function(p) p.stops.p111.atLevel, p.stops.p111.reqLevel = 60, 60 end)
    check("tail", function(p) move(p, "o150", 1) end)
    RESULT = ns.Json.Encode(a)`, `
    for i = 1, 4 do JOB(110 + i, "Camp " .. i, { 52, 47 + i }, { 55, 47 + i }, 3000, { count = 15 }) end
    JOB(501, "Errand", { 53, 52 }, nil, 100, { back = { 62, 52 } })
    JOB(502, "Worth It", { 62, 52 }, { 64, 52 }, 6000, { after = 501 })
    JOB(700, "Hurry", { 53, 53 }, { 56, 53 }, 3000, { count = 2, text = "Kill 2 Beast 700 within 15 minutes." })
    JOB(150, "Somewhere", { 53, 54 }, { 55, 54 }, 5000, { count = 5 })
    NPCS[50150].spawns = {}`);
  assert.deepEqual(out.plain, []);
  assert.equal(out.plans, 1);
  assert.match(out.found.opener, /^opener: opener picks up 502 Worth It, 501 is not handed in before it$/);
  assert.match(out.found.whole, /^whole: whole has 111 without its turnin$/);
  assert.match(out.found.order, /^order: order has the stops of 111 in the wrong order$/);
  assert.match(out.found.group, /^group: group picks up the follow-up p112 after o111, its group's work$/);
  assert.match(out.found.timed, /^timed: timed takes [\d.]+ min from the pick-up of 700 to its hand-in, its limit is 15$/);
  assert.match(out.found.size, /^size: size takes 200 min$/);
  assert.match(out.found.level, /^level: level picks up p111 before its level$/);
  assert.match(out.found.tail, /^tail: tail goes to \w+ after o150, that has no known place$/);
});

test('why a quest is left out: every verdict is in memory, those of quests the step limit cuts too; one that only a giver close by brings says that its work does not fit', () => {
  const run = (limits, world) => jobs(`
    ${limits}
    local r, n = PLAN(true), 0
    for _ in pairs(ns.Route.lastBuild.why) do n = n + 1 end
    RESULT = ns.Json.Encode({ line = LINE(r), all = r.verdicts.n, memory = n, near = r.nearbyLeftOut or {} })`, world);
  const cut = run('ns.Route.MAX_STEPS = 12 SANITY_OFF("room", "left")', 'for i = 1, 6 do JOB(110 + i, "Camp " .. i, { 52, 48 + i }, { 55, 48 + i }, 3000, { count = 20 }) end');
  assert.deepEqual([cut.line, cut.all, cut.memory], ['', 6, 6]);
  // Past the pool's bound, and past the plan's stops.
  const near = run('ns.Route.POOL_MAX, ns.Route.MAX_STOPS = 0, 6', `
    for i = 1, 3 do JOB(110 + i, "Camp " .. i, { 49, 48 + i }, { 47, 48 + i }, 3000, { count = 20 }) end
    JOB(120, "Farther", { 56, 50 }, { 59, 50 }, 3000, { count = 20 })`);
  assert.deepEqual([near.all, near.memory], [2, 2]);
  assert.match(near.near[0], /^p113 Camp 3: giver 57 yd away; \d+ xp\/min with the rides, no room in 6 stops \(60 steps\)$/);
  assert.equal(near.near[1], 'p120 Farther: giver 240 yd away, but its work does not fit the plan (180 minutes, 6 stops; 8 close by at most)');
});

test('a low-level plan: a complete quest handed in close to a stop of it goes in when it is worth the minutes, else it is left out; there is a plan either way', () => {
  const run = (xp) => jobs(`
    IN_LOG(120)
    COMPLETE[120] = true
    local r = PLAN(true)
    local v = r and r.verdicts and r.verdicts.list[1] or {}
    RESULT = ns.Json.Encode({ error = ns.Route.lastError or false, line = r and LINE(r), why = v.why, kind = v.kind })`, `
    -- (The character far from both: past NEAR_TURNIN.)
    POS = { 0.2, 0.5 }
    for i = 1, 5 do JOB(110 + i, "Camp " .. i, { 64, 47 + i }, { 67, 47 + i }, 4000, { count = 25 }) end
    JOB(120, "Small Change", { 56, 49 }, { 58, 49 }, ${xp}, { back = { 65.5, 49 } })`);
  const poor = run(60);
  assert.equal(poor.error, false);
  assert.ok(poor.line.includes('t111') && !poor.line.includes('t120'), poor.line);
  assert.deepEqual([poor.why, poor.kind], ['bar', 'share']);
  assert.match(run(400).line, /\bt120\b/);
});

test('a quest nobody knows the place of is no bridge to a far zone: the plan takes the minutes it was filled with, and has it last', () => {
  const run = (xp) => jobs(`
    ns.Route.LEVEL_GATE_BELOW = 15
    IN_LOG(150)
    local r = PLAN(true)
    RESULT = ns.Json.Encode({ filled = ns.Route.lastBuild.minutes, minutes = r.minutes, line = LINE(r) })`, `
    for i = 1, 4 do JOB(110 + i, "Here " .. i, { 52, 47 + i }, { 55, 47 + i }, 3000, { count = 15 }) end
    for i = 1, 4 do JOB(140 + i, "Tanaris " .. i, { 50, 60 + i }, { 53, 60 + i }, 8000, { count = 20, map = 1446 }) end
    -- From here, handed in there, its work who knows where.
    JOB(150, "Somewhere", { 52, 53 }, { 55, 53 }, ${xp}, { count = 5 })
    NPCS[50150].spawns = {}
    NPCS[45150].spawns = { [440] = { { 51, 60 } } }`);
  for (const xp of [3000, 9000]) {
    const out = run(xp);
    // (It was 52 minutes against 90, and the quests here not worth it for a plan that quick.)
    assert.ok(Math.abs(out.minutes - out.filled) <= 3, `${out.minutes} ${out.filled}`);
    for (let i = 1; i <= 4; i++) assert.ok(out.line.includes(`t11${i}`) && out.line.includes(`t14${i}`), out.line);
    if (xp === 9000) assert.match(out.line, / o150 t150$/);
    else assert.ok(!out.line.includes('o150'), out.line);
  }
});

test('the way from a stop with no known place across the sea takes the crossing too, as the way to it; a last plan\'s order that crosses too often from here is not kept, nor does making an order quicker cross more often', () => {
  const out = json(`
    local R, a = ns.Route, {}
    local ctx = R.TimeContext({}, 7, nil, nil, 7)
    local here, there = R.Place(1413, 50, 50), R.Place(1434, 30, 60)
    local function lost(p) return { cont = p.cont, zone = p.zone } end
    a.boat = R.CROSS_WAIT_MIN + R.CROSS_RIDE_MIN
    a.to, a.from, a.both = R.LegMinutes(ctx, here, lost(there)), R.LegMinutes(ctx, lost(there), here), R.LegMinutes(ctx, lost(here), lost(there))
    a.same = R.LegMinutes(ctx, lost(here), here)
    local function S(id, p)
      local s = { id = id, q = tonumber(id:sub(2)), kind = "turnin", complete = true, minutes = 0.5 }
      for k, v in pairs(p) do s[k] = v end
      return s
    end
    local stops = { S("t1", there), S("t2", here), S("t3", there) }
    local old = { { kind = "turnin", stop = "t1" }, { kind = "turnin", stop = "t2" }, { kind = "turnin", stop = "t3" } }
    a.there, a.here = R.KeptOrder(stops, old, there, {}, {}) ~= nil, R.KeptOrder(stops, old, here, {}, {}) ~= nil
    -- Booty Bay, Grom'gol, the zeppelin to Durotar, and a long ride on to Ratchet: there and back
    -- by the boat from Booty Bay before the rest it would take less.
    local way = { S("t4", R.Place(1434, 26, 72)), S("t5", R.Place(1434, 32, 31)), S("t6", R.Place(1411, 50, 15)), S("t7", R.Place(1413, 63, 39)) }
    local function order(max, move)
      R.CROSS_MAX = max
      local out, line = move(way, way[1], ctx), {}
      for i, s in ipairs(out) do line[i] = s.id end
      return table.concat(line, " ") .. ", " .. R.CrossingsOf(out, way[1])
    end
    a.three, a.two = order(3, R.Relocate), order(2, R.Relocate)
    a.backThree, a.backTwo = order(3, R.Reinsert), order(2, R.Reinsert)
    RESULT = ns.Json.Encode(a)`, {}, WORLD);
  assert.equal(out.same, 5);
  assert.ok(Math.abs(out.to - out.from) < 0.01 && out.from > 5 + out.boat, JSON.stringify(out));
  assert.equal(out.both, 5 + out.boat + 5);
  assert.deepEqual([out.there, out.here], [true, false]);
  assert.deepEqual([out.three, out.two], ['t4 t7 t5 t6, 3', 't4 t5 t6 t7, 1']);
  assert.deepEqual([out.backThree, out.backTwo], [out.three, out.two]);
});

test('the last look: an order walked that takes longer than the plan may loses its weakest quests, but for what fits elsewhere in it; a last plan that lost some holds only while it is the better one', () => {
  const run = (tries) => jobs(`
    local R = ns.Route
    R.PLAN_MAX_MINUTES = 110
    local select, last = R.Select, nil
    function R.Select(stops, here, opts)
      opts.yield = nil
      local kept, beyond, info = select(stops, here, opts)
      if not opts.plain then last = info end
      return kept, beyond, info
    end
    local r = PLAN(true)
    -- The same stops, there and back between the two camps for each one's work.
    local walked = {}
    for id in ("p143 p142 p141 p144 p145 p115 p114 p113 p112 p111 o111 o145 o112 o141 o113 o142 o114 o143 o115 o144 "
      .. "t145 t144 t143 t142 t141 t115 t114 t113 t112 t111"):gmatch("%S+") do walked[#walked + 1] = r.stops[id] end
    R.WALKED_TRIES = ${tries}
    local kept, _, info = last.improve(walked, function() return true end)
    local a = { all = #walked, kept = #kept, minutes = info.minutes, trimmed = info.trimmed or false, out = {} }
    for _, e in ipairs(info.verdicts and info.verdicts.list or {}) do a.out[#a.out + 1] = e.why .. " " .. e.kind .. (e.ratio > 0 and "" or " for nothing") end
    RESULT = ns.Json.Encode(a)`, `
    for i = 1, 5 do JOB(110 + i, "West " .. i, { 30, 47 + i }, { 27, 47 + i }, 3000, { count = 15 }) end
    for i = 1, 5 do JOB(140 + i, "East " .. i, { 70, 47 + i }, { 73, 47 + i }, 2000 + 200 * i, { count = 15 }) end`);
  const cut = run(0);
  assert.ok(cut.minutes <= 110, String(cut.minutes));
  assert.equal(cut.trimmed, true);
  assert.equal(cut.kept, 24);
  assert.deepEqual(cut.out, ['room time', 'room time']);
  const again = run(12);
  assert.ok(again.minutes <= 110, String(again.minutes));
  assert.deepEqual([again.kept, again.trimmed], [30, false], 'back in where they cost less');
  const held = json(`
    local R, a = ns.Route, {}
    SANITY_OFF("room", "left")
    R.LEVEL_GATE_BELOW, R.MAX_STOPS, R.PLAN_MARGIN = 15, 14, 100
    R.LOG_LOSS = 0 -- (the last plan's quests held by that margin alone: those picked up here are of the log)
    R.EXCHANGE_ROUNDS, R.SWAP_MAX, R.WALKED_TRIES = 0, 0, 0
    for i = 1, 6 do XPS[110 + i][2] = 14000 end
    HIDE()
    PLAN(false)
    PICK_UP()
    local saved, select = SERIALIZE(ns.Core:CharData().route), R.Select
    a.held = COUNTS(PLAN(false))
    ns.Core:CharData().route = load("return " .. saved)()
    function R.Select(...)
      local kept, beyond, info = select(...)
      info.trimmed = true
      return kept, beyond, info
    end
    a.trimmed = COUNTS(PLAN(false))
    RESULT = ns.Json.Encode(a)`, {}, WORLD);
  assert.equal(held.held[1], 4, held.held.join());
  assert.equal(held.trimmed[0], 6, held.trimmed.join());
});
