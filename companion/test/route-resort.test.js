// A re-sort never gives a worse order than the one in use (Route.lua:
// Route:Resort, Route.InUse, Route.KeepsInUse). The order a plan is walked in
// is chosen among several (Route:NewPlan), or the AI's; the local order from
// where the character stands goes block by block, so sorting again right
// after planning could take minutes more, cross the sea a third time, or
// need more steps than there are and lose a quest. Both are weighed: the
// crossings past CROSS_MAX, then the stops kept, then the minutes, the order
// in use staying within RESORT_KEEP, the AI's within what its travel may be
// when it is taken (Route.TravelMargin). Gone elsewhere, the local one is the
// rule. The player is told only when the stops come in another order.
import test from 'node:test';
import assert from 'node:assert/strict';
import { runLua } from './helpers.js';
import { BOOT, JOBS, ROUTE_FILES, ROUTE_PRELUDE } from './route-game.js';

// USE(r, line, blocks): the route in this order, with these areas (r.stops'
// blocks, by the first two digits of the quest); LOOK(r): what it takes from here.
const TOOLS = `
  local R, a = ns.Route, {}
  local function AREA(r, blocks) for _, s in pairs(r.stops) do s.block = blocks[math.floor(s.q / 10)] end end
  local function USE(r, line, blocks)
    r.steps = {}
    for id in line:gmatch("%S+") do r.steps[#r.steps + 1] = { n = #r.steps + 1, kind = r.stops[id].kind, stop = id } end
    AREA(r, blocks)
  end
  local function CTX(r) return R.TimeContext(r.flights, r.speed, r.hearth, r.crossings or {}, r.speedRaw) end
  local function LOOK(r)
    local seq = R.StopsOf({ steps = r.steps, r = r })
    return { line = LINE(r), minutes = math.floor((R.OrderMinutes(r.steps, r, CTX(r), nil, R.Here())) * 10 + 0.5) / 10,
      crossings = R.CrossingsOf(seq, R.Here()) }
  end
`;
const json = (before, script) => JSON.parse(runLua(JOBS + before + BOOT + 'REAL_RULES()\n' + TOOLS + script + '\n    RESULT = ns.Json.Encode(a)',
  {}, ROUTE_FILES, ROUTE_PRELUDE));

// Two quests each at three camps in the Barrens, West (35), East (62) and
// Far (85), the character at 50 between the first two. One map unit is 40 yd.
const CAMPS = `
  for i = 1, 2 do
    JOB(110 + i, "West " .. i, { 35, 47 + 2 * i }, { 34, 47 + 2 * i }, 3000, { count = 5 })
    JOB(120 + i, "East " .. i, { 62, 47 + 2 * i }, { 63, 47 + 2 * i }, 3000, { count = 5 })
    JOB(130 + i, "Far " .. i, { 85, 47 + 2 * i }, { 86, 47 + 2 * i }, 3000, { count = 5 })
  end`;
const WEST = 'p111 p112 o112 o111 t111 t112';
const EAST = 'p122 p121 o121 o122 t122 t121';
const FAR = 'p131 p132 o132 o131 t131 t132';

test('sorted again, a route is no longer than before: the order in use stays where the local one from here takes minutes more, and the plan\'s areas with it; gone elsewhere, the local one; only that is said, the diagnostics have every one', () => {
  const out = json(CAMPS, `
    local r = PLAN(true)
    -- (East is the area the plan took first: the local order from here starts there.)
    local BLOCKS = { [11] = 2, [12] = 1, [13] = 3 }
    AREA(r, BLOCKS)
    for i, e in ipairs(r.seeds) do e.block = BLOCKS[10 + i] end
    -- (What the tracker and the header say, the diagnostics and the status line.)
    local function SAID()
      local d = R:Diagnostics().plan.resorted
      return { ns.RouteUI:TrackerData().note or false, R:SourceText(r):match("re%-sorted around you at [%d:]+") or false, d and d:sub(7) or false, R:StatusLine():match("last re%-sort [%d:]+ (.-)$") or false }
    end
    a.plan = LOOK(r)
    a.sorted, a.moved, a.said = R:Resort("manual") and LOOK(r), r.resorted.moved, SAID()
    -- By the west's camp the local order goes west first too: its area would become the current one.
    GO(1413, 0.38, 0.5)
    R:Resort("manual")
    a.near = LOOK(r).line
    a.blocks = { r.stops.p111.block, r.stops.p121.block, r.stops.p131.block, r.seeds[1].block, r.seeds[2].block, r.seeds[3].block }
    GO(1413, 0.5, 0.5)
    R:Resort("elsewhere")
    a.elsewhere, a.saidThen = LOOK(r), SAID()
    -- An hour on, sorted again as it is.
    NOW = NOW + 3600
    R:Resort("manual")
    a.saidLater = SAID()
    -- And with steps for the first two camps only.
    local most = R.MAX_STEPS
    R.MAX_STEPS = 12
    R:Resort("manual")
    R.MAX_STEPS = most
    a.lost, a.saidLost = LINE(r), SAID()[1]`);
  assert.equal(out.plan.line, `${WEST} ${EAST} ${FAR}`);
  assert.deepEqual(out.sorted, out.plan);
  assert.equal(out.moved, 0);
  assert.equal(out.near, out.plan.line);
  assert.deepEqual(out.blocks, [2, 1, 3, 2, 1, 3], 'what the local order does to them goes with it');
  assert.match(out.elsewhere.line, /^p122 p121 .* p111 p112 /);
  assert.ok(out.elsewhere.minutes > out.plan.minutes + 2, JSON.stringify([out.plan.minutes, out.elsewhere.minutes]));
  assert.deepEqual(out.said, [false, false, 'manual, 0 moved', 'manual, 0 moved']);
  assert.deepEqual(out.saidThen.filter((_, i) => i !== 1), ['Re-sorted around you', 'elsewhere, 18 moved', 'elsewhere, 18 moved']);
  assert.match(out.saidThen[1], /^re-sorted around you at \d\d:\d\d$/);
  assert.deepEqual(out.saidLater, [false, out.saidThen[1], 'manual, 0 moved', 'manual, 0 moved'], 'the header keeps the time of the last that changed it');
  assert.equal(out.lost, out.elsewhere.line.replace(/ p13.*/, ''));
  assert.equal(out.saidLost, 'Re-sorted around you');
});

// Three quests here, three across the sea, two of them for a level reached
// on the other side (121 at 16, 151 at 17): nearest first and area by area,
// the local order goes over, back for 121 and over again.
const SEAS = `
  MAPS[1411] = { name = "Durotar", mapType = 3, parentMapID = 1414, ox = 8000, oy = 8000 }
  MAPS[1434] = { name = "Stranglethorn Vale", mapType = 3, parentMapID = 1415, ox = 0, oy = 16000, c = 0 }
  AREAS[14], AREAS[33] = "Durotar", "Stranglethorn Vale"
  AREA_OF[1411], AREA_OF[1434] = 14, 33
  UnitXP, UnitXPMax = function() return 0 end, function() return 4000 end
  JOB(111, "Here", { 52, 50 }, { 54, 50 }, 500, { count = 5 })
  JOB(121, "A level up", { 55, 45 }, { 57, 45 }, 1000, { count = 5 })
  JOB(131, "Big", { 62, 40 }, { 63, 41 }, 12000, { count = 5 })
  JOB(141, "Over there", { 30, 60 }, { 32, 60 }, 12000, { count = 5, map = 1434 })
  JOB(151, "Two up", { 34, 60 }, { 36, 60 }, 1000, { count = 5, map = 1434 })
  JOB(161, "Third", { 34, 64 }, { 36, 64 }, 1000, { count = 5, map = 1434 })`;

// sorted(trigger, steps, sea): sorted again from an order in use that crosses
// once, with so many steps to a route and crossings allowed (as in the game
// when not given).
const SORTED = `
    R.LEVEL_GATE_BELOW = 15
    local function sorted(trigger, steps, sea)
      local r, most, max = PLAN(true), R.MAX_STEPS, R.CROSS_MAX
      r.stops.p121.atLevel, r.stops.p121.reqLevel, r.stops.p151.atLevel, r.stops.p151.reqLevel = 16, 16, 17, 17
      USE(r, "p111 o111 t111 p131 o131 t131 p121 o121 t121 p141 o141 t141 p151 o151 t151 p161 o161 t161",
        { [11] = 1, [14] = 2, [12] = 3, [13] = 4, [15] = 5, [16] = 6 })
      a.use = LOOK(r)
      R.MAX_STEPS, R.CROSS_MAX = steps or most, sea or max
      R:Resort(trigger)
      R.MAX_STEPS, R.CROSS_MAX = most, max
      return LOOK(r)
    end`;

test('sorted again, a route crosses the sea no third time where the order in use does not, gone elsewhere too', () => {
  const out = json(SEAS, `${SORTED}
    a.sorted, a.elsewhere = sorted("manual"), sorted("elsewhere")`);
  assert.equal(out.use.crossings, 1);
  assert.deepEqual(out.sorted, out.use);
  assert.deepEqual(out.elsewhere, out.use);
});

test('sorted again, a route loses no quest for want of steps (MAX_STEPS) where the order in use has them all, gone elsewhere too', () => {
  // (20 steps: room for the 18 stops with one crossing, not with the local order's three.)
  const out = json(SEAS, `${SORTED}
    a.sorted, a.elsewhere = sorted("manual", 20, 9), sorted("elsewhere", 20, 9)`);
  assert.deepEqual(out.sorted, out.use);
  assert.deepEqual(out.elsewhere, out.use);
});

test('which order a re-sort uses: no more crossings than CROSS_MAX (or fewer), even with fewer stops, then more stops, then the minutes, the order in use staying within RESORT_KEEP; gone elsewhere, not for its minutes', () => {
  const out = json(CAMPS, `
    -- (Orders with nothing but their numbers.)
    R.StopsOf, R.CrossingsOf, R.OrderMinutes = function(o) return o.steps end, function(o) return o.sea end, function(o) return o.minutes end
    local function order(n, sea, minutes)
      local o = { sea = sea, minutes = minutes }
      for i = 1, n do o[i] = i end
      return o
    end
    for i, c in ipairs({
      { order(9, 1, 30), order(9, 1, 29.1) }, { order(9, 1, 30), order(9, 1, 28.9) }, { order(9, 2, 30), order(9, 0, 30) },
      { order(9, 1, 40), order(6, 1, 20) }, { order(6, 1, 20), order(9, 1, 40) },
      { order(9, 2, 40), order(9, 3, 20) }, { order(9, 3, 20), order(9, 2, 40) }, { order(9, 4, 40), order(9, 5, 20) },
      { order(9, 1, 20), order(9, 1, 40), true }, { order(9, 1, 40), order(6, 1, 20), true }, { order(9, 2, 40), order(9, 3, 20), true },
      { order(6, 2, 40), order(9, 3, 20) }, { order(9, 3, 20), order(6, 2, 40) }, { order(6, 2, 40), order(9, 3, 20), true }, { order(6, 0, 20), order(9, 2, 40) },
    }) do a[i] = R.KeepsInUse(c[1], c[2], {}, {}, {}, c[3]) end`);
  assert.deepEqual(out, [true, false, true, true, false, true, false, true, false, true, true, true, false, true, false]);
});

test('a quest that joins, picked up or found by a look, goes into the order in use where it costs least: the AI\'s reasons stay, its directions where the step before is the same; a step done out of order, the route goes on from there', () => {
  const run = (joins) => json(CAMPS + `
  JOB(141, "Late", { 62, 50 }, { 63, 50 }, 3000, { count = 5, after = 999 })`, `
    local r = PLAN(true)
    AREA(r, { [11] = 2, [12] = 1, [13] = 3 })
    r.source, r.notes = "ai", "West first"
    local before = {}
    for i, st in ipairs(r.steps) do st.why, st.how, before[st.stop] = "Why " .. st.stop, "How " .. st.stop, i > 1 and r.steps[i - 1].stop or "" end
    ${joins}
    a.trigger, a.line, a.wrong, a.joined = r.resorted.trigger, LOOK(r).line, {}, STEP(r, "o141").joined or false
    for i, st in ipairs(r.steps) do
      local prev = i > 1 and r.steps[i - 1].stop or ""
      if (st.why ~= nil) ~= (r.stops[st.stop].q ~= 141) then table.insert(a.wrong, st.stop .. " why") end
      if (st.how ~= nil) ~= (before[st.stop] == prev) then table.insert(a.wrong, st.stop .. " how") end
    end
    -- The east's first quest, though the west is next.
    GO(1413, 0.62, 0.49)
    ACCEPT(121, "East 1", 15)
    a.ahead, a.next = r.resorted.trigger, LOOK(r).line`);
  const picked = run('ACCEPT(141, "Late", 15)');
  const looked = run(`GO(1413, 0.54, 0.5)
    r.looks = { added = {}, refused = {} }
    R:AddLooked(r, { { id = 141, name = "Late", level = 15, giver = "Giver 141", at = { zone = "The Barrens", x = 62, y = 50 } } })`);
  assert.deepEqual([picked.trigger, looked.trigger], ['picked up', 'looked']);
  for (const out of [picked, looked]) {
    assert.equal(out.line.replace(/ .141/g, ''), `${WEST} ${EAST} ${FAR}`);
    assert.match(out.line, / p122 .*o141 .*t141 .*p131 /, 'on the pass through the east');
    assert.deepEqual(out.wrong, []);
    assert.equal(out.joined, false, 'placed: it stays there from now on');
    assert.equal(out.ahead, 'out of order');
    assert.match(out.next, /^(p141 )?p122 /, 'where the character stands');
  }
});

test('the ways back in the order in use go, only clear ones from the AI\'s (RELOCATE_AI), none when it was made with the player\'s notes; the notes don\'t hold the route\'s own', () => {
  const out = json(CAMPS, `
    local r = PLAN(true)
    -- (Each camp walked a little longer than it need be: less than RESORT_KEEP minutes in all.)
    local line = "p111 p112 o111 o112 t111 t112 p121 p122 o121 o122 t121 t122 p131 p132 o131 o132 t131 t132"
    local function sorted(source, notes)
      USE(r, line, { [11] = 1, [12] = 2, [13] = 3 })
      r.source, r.notes = source, notes
      local before = LOOK(r)
      R:Resort("manual")
      return { before, LOOK(r) }
    end
    a.own, a.ownNotes, a.ai = sorted("local"), sorted("local", "Tidy camps"), sorted("ai")
    -- (Were these ways back clear ones.)
    R.RELOCATE_AI = R.RELOCATE_SAVE
    a.aiClear, a.aiNotes = sorted("ai"), sorted("ai", "Tidy camps")`);
  assert.ok(out.own[1].minutes < out.own[0].minutes, JSON.stringify(out.own));
  for (const x of ['ownNotes', 'aiClear']) assert.deepEqual(out[x][1], out.own[1], x);
  for (const x of ['ai', 'aiNotes']) assert.deepEqual(out[x][1], out[x][0], x);
});

test('the AI\'s order stays while it travels no more than TravelMargin past the local one, with the player\'s notes or not; once a re-sort has used the local one it is the route\'s own (RESORT_KEEP), its source as it was, until the AI\'s is taken again', () => {
  const out = json(CAMPS, `
    local r = PLAN(true)
    -- The east first, there and back: 2.8 minutes longer.
    local line = "${EAST} ${WEST} ${FAR}"
    local function sorted(source, notes, margin)
      USE(r, line, { [11] = 1, [12] = 2, [13] = 3 })
      r.source, r.notes, R.AI_TRAVEL_MIN = source, notes, margin
      local before = LOOK(r).minutes
      R:Resort("manual")
      return { LINE(r) == line, r.sortedLocal or false, r.source, math.floor((before - LOOK(r).minutes) * 10 + 0.5) / 10 }
    end
    a.ai, a.aiNotes = sorted("ai", nil, 4), sorted("ai", "East first", 4)
    R.AI_TRAVEL_SHARE = 0.5
    a.share = sorted("ai", nil, 2)
    R.AI_TRAVEL_SHARE = 0.1
    a.far, a.since = sorted("ai", "East first", 2), sorted("ai", "East first", 4)
    r.sortedLocal = nil
    a.own, a.ownNotes = sorted("local", nil, 4), sorted("local", "East first", 4)
    r.ai = { state = "asking", id = "1" }
    local steps = {}
    for id in LINE(r):gmatch("%S+") do steps[#steps + 1] = { kind = r.stops[id].kind, stop = id } end
    R:OnResult({ id = "1", ok = true, model = "AI", data = { steps = steps } })
    a.again = { r.source, r.sortedLocal or false }
    a.then_ = sorted("ai", nil, 4)`);
  for (const x of ['ai', 'aiNotes', 'share', 'then_']) assert.deepEqual(out[x], [true, false, 'ai', 0], x);
  for (const x of ['far', 'since']) assert.deepEqual(out[x].slice(0, 3), [false, true, 'ai'], x);
  assert.ok(out.far[3] > 2 && out.far[3] < 4, String(out.far[3]));
  for (const x of ['own', 'ownNotes']) assert.deepEqual(out[x].slice(0, 3), [false, true, 'local'], x);
  assert.deepEqual(out.again, ['ai', false]);
});

test('a step to do again, its quest no longer complete or complete after all, goes into the order in use where it costs least, not back where it was', () => {
  const out = json(CAMPS + `
  JOB(171, "Used up", { 50, 49 }, { 86, 47 }, 3000, { count = 5, back = { 87, 50 } })
  JOB(181, "Back again", { 50, 48 }, { 50, 47 }, 3000, { count = 5, back = { 63, 50 } })`, `
    local r = PLAN(true)
    USE(r, "p171 o171 p181 o181 t181 ${WEST} ${EAST} ${FAR} t171", { [11] = 2, [12] = 1, [13] = 3, [17] = 1, [18] = 1 })
    r.source, r.notes = "ai", "As I like it"
    for i = 1, 4 do r.steps[i].state = "done" end
    r.steps[5].state, r.steps[5].goneWhy = "gone", "failed"
    IN_LOG(171)
    IN_LOG(181)
    COMPLETE[181] = true
    OBJECTIVES[171] = { { text = "Beast 171 slain: 3/5", finished = false, numRequired = 5, numFulfilled = 3 } }
    FIRE("QUEST_LOG_UPDATE")
    a.trigger, a.line = r.resorted.trigger, LOOK(r).line`);
  assert.equal(out.trigger, 'quest log');
  assert.equal(out.line.replace(' t181', '').replace(' o171', ''), `${WEST} ${EAST} ${FAR} t171`);
  assert.match(out.line, / p121 .*t181 .*p131 .*o171 /);
});

test('in the order in use too a hand-in that waits for its task stays behind the current block, its taker beside the character or not, and goes with its task once the game places that; a stop with no known place comes last, a hand-in inside the instance first', () => {
  const out = json(CAMPS + `
  JOB(151, "Letter", { 50, 50 }, nil, 500, { back = { 50, 51 } })
  JOB(161, "Nowhere", { 60, 50 }, { 61, 50 }, 6000, { count = 5 })
  NPCS[50161].spawns = {}
  IN_LOG(161)`, `
    local r = PLAN(true)
    local BLOCKS = { [11] = 2, [12] = 1, [13] = 3, [15] = 2, [16] = 1 }
    r.source, r.notes = "ai", "West first"
    USE(r, "p151 t151 ${WEST} o161 t161 ${EAST} ${FAR}", BLOCKS)
    OBJECTIVES[151] = { { text = "Seal: 0/1", finished = false, numRequired = 1, numFulfilled = 0 } }
    ACCEPT(151, "Letter", 15)
    a.waits, a.trigger, a.line = r.stops.t151.waitTask, r.resorted.trigger, LOOK(r).line
    -- (Wherever it stood.)
    USE(r, "t151 ${WEST} ${EAST} ${FAR} o161 t161", BLOCKS)
    R:Resort("manual")
    a.again = LOOK(r).line
    -- (Its task at the far camp; the order in use, whatever the local one saves.)
    R.RESORT_KEEP = 9
    UIMAP[151], ONMAP[1413] = 1413, { { questID = 151, x = 0.86, y = 0.5 } }
    for _ = 1, 6 do NOW = NOW + 1; R:Tick() end
    a.placed, a.placedBy = LOOK(r).line, r.resorted.trigger
    a.inside = R.PlaceIn({ { id = "t1", q = 1, kind = "turnin", inside = true }, r.stops.p131 }, r.stops.p111, {}, CTX(r), function() return {} end)`);
  assert.deepEqual([out.waits, out.trigger], [true, 'quest log']);
  assert.equal(out.line, `${WEST} t151 ${EAST} ${FAR} o161 t161`);
  assert.equal(out.again, out.line);
  assert.equal(out.placedBy, 'placed');
  assert.equal(out.placed.replace(/ .151/g, ''), `${WEST} ${EAST} ${FAR} o161 t161`);
  assert.match(out.placed, / p131 .*o151 .*t151 /);
  assert.equal(out.inside, 2);
});
