// Pick-ups in passing and the order (Route.lua, route.js): a pick-up for
// later or with its work on another continent never leads an order (the
// local order, the re-sort, the last plan's order, the AI's); each goes in
// next to a stop near it in its zone, or is left out. The local order goes
// by the time model's minutes; a crossing seen in the game is kept only when
// it is believable; /ia datos lists the next steps. Each zone map is
// 4000 yd across: one map unit is 40 yd.
import test from 'node:test';
import assert from 'node:assert/strict';
import { runLua } from './helpers.js';
import { checkPlan, buildRouteSystem } from '../src/route.js';
import { BOOT, ROUTE_FILES, ROUTE_PRELUDE } from './route-game.js';

const lua = (script, globals = {}, before = '') => runLua(before + BOOT + script, globals, ROUTE_FILES, ROUTE_PRELUDE);
const json = (script, globals, before) => JSON.parse(lua(script, globals, before));

// A camp in Ashenvale: the character (level 47, the level limit +2) at (50,
// 50); Camp Work done at (60, 50), handed in at (65, 50); Hill Work done at
// (46, 60), handed in at (51, 60); Dreadmaul Rock (50, +3: for later) from
// the Hill Elder at (45, 57), 344 yd from the character and 662 yd from Camp Work.
const CAMP = `
  for k in pairs(QUESTS) do QUESTS[k] = nil end
  LOG = {}
  LEVEL = 47
  MAP, POS, ZONE, SUBZONE = 1440, { 0.5, 0.5 }, "Ashenvale", "Camp"
  function GIVER(id, name, x, y, area) NPCS[id] = { name = name, friendlyToFaction = "H", spawns = { [area or 331] = { { x, y } } } } end
  function OFFER(id, name, level, giver, extra, zone)
    QUESTS[id] = QUEST_ROW(name, zone or 331, level, giver, extra)
    QUESTS[id].requiredLevel = 40
  end
  ADD_QUEST(500, "Camp Work", 1440, 0.60, 0.50, false, 47)
  ADD_QUEST(501, "Hill Work", 1440, 0.46, 0.60, false, 47)
  GIVER(8001, "Hill Elder", 45, 57)
  OFFER(600, "Dreadmaul Rock", 50, 8001)
  function STOPS(r)
    local out = {}
    for _, st in ipairs(r.steps) do if st.stop then out[#out + 1] = st.stop end end
    return table.concat(out, ",")
  end
`;
// Without Hill Work (nothing near the Hill Elder but where the character starts).
const NO_HILL = `
  table.remove(LOG); table.remove(LOG); QUESTS[501] = nil; NPCS[9501] = nil
`;

test('a pick-up for later taken by where the character stood: first in the plan, then after the character moves it is dropped (noted), or goes next to a stop still near it', () => {
  const run = (before, locale = 'enUS') => json(`
    local r = PLAN(true)
    local a = { plan = STOPS(r), anchor = r.stops.p600 and r.stops.p600.anchor or false, next = ns.Route:Diagnostics().nextSteps }
    -- The character walks to Camp Work: the re-sort starts there.
    GO(1440, 0.60, 0.52)
    ns.Route:Resort("test")
    a.after = STOPS(r)
    a.stop = r.stops.p600 ~= nil
    a.anchorAfter = r.stops.p600 and r.stops.p600.anchor or false
    a.notes = ns.RouteUI:ViewData().leftOut or false
    a.next2 = ns.Route:Diagnostics().nextSteps
    RESULT = ns.Json.Encode(a)`, { LOCALE: locale }, CAMP + before);
  const alone = run(NO_HILL);
  assert.equal(alone.plan, 'p600,o500,t500', 'within 400 yd of where the character stands: right after the start');
  assert.equal(alone.anchor, 'start');
  assert.equal(alone.after, 'o500,t500', 'no stop near its giver any more, nor the character: not first, dropped');
  assert.equal(alone.stop, false);
  assert.equal(alone.notes, 'No longer on the way, left for a later route: Dreadmaul Rock.');
  assert.deepEqual(alone.next2, ['1 objective 500 Camp Work, Ashenvale, block 1', '2 turnin 500 Camp Work, Ashenvale, block 1']);
  const es = run(NO_HILL, 'esES');
  assert.equal(es.notes, 'Ya no quedan de camino, para una ruta posterior: Dreadmaul Rock.');
  // With Hill Work 126 yd from the Hill Elder: after the move, next to it.
  const hill = run('');
  assert.equal(hill.plan, 'p600,o501,t501,o500,t500');
  assert.deepEqual(hill.next, [
    '1 pickup 600 Dreadmaul Rock, Ashenvale, block 1, for later, next to the start',
    '2 objective 501 Hill Work, Ashenvale, block 1',
    '3 turnin 501 Hill Work, Ashenvale, block 1',
    '4 objective 500 Camp Work, Ashenvale, block 2',
    '5 turnin 500 Camp Work, Ashenvale, block 2',
  ]);
  assert.equal(hill.after, 'o500,t500,p600,o501,t501');
  assert.equal(hill.anchorAfter, 'o501');
  assert.equal(hill.next2[2], '3 pickup 600 Dreadmaul Rock, Ashenvale, block 1, for later, next to o501');
});

// The Hill Elder at (46, 63): 544 yd from the character, 120 yd from Hill Work.
const FAR_ELDER = `
  NPCS[8001].spawns = { [331] = { { 46, 63 } } }
`;

test('a pick-up in passing sits next to the stop it is near in the local order, the last plan\'s order and an AI order that put it first (the addon and the app)', () => {
  const out = json(`
    local r = PLAN(true)
    -- The order with it first, as the last plan or the AI might have it.
    local first = { { kind = "pickup", stop = "p600" } }
    for _, st in ipairs(r.steps) do if st.stop and st.stop ~= "p600" then first[#first + 1] = { kind = st.kind, stop = st.stop } end end
    local list = {}
    for _, s in pairs(r.stops) do list[#list + 1] = s end
    table.sort(list, function(a, b) return a.id < b.id end)
    local kept = ns.Route.KeptOrder(list, first, r.at, {}, {})
    local keptIds = {}
    for _, st in ipairs(kept) do keptIds[#keptIds + 1] = st.stop or st.kind end
    local a = { plan = STOPS(r), anchor = r.stops.p600.anchor, kept = table.concat(keptIds, ","), payload = ns.Route:Payload(r), first = first }
    r.ai = { state = "asking", id = "ai1" }
    ns.Route:OnResult({ id = "ai1", ok = true, model = "Test AI", data = { steps = first } })
    a.ai, a.source, a.dropped = STOPS(r), r.source, r.dropped
    RESULT = ns.Json.Encode(a)`, {}, CAMP + FAR_ELDER);
  assert.equal(out.plan, 'o501,p600,t501,o500,t500', 'the local order: right after Hill Work, 120 yd from it');
  assert.equal(out.anchor, 'o501');
  assert.equal(out.kept, 'o501,p600,t501,o500,t500');
  assert.equal(out.source, 'ai');
  assert.equal(out.ai, 'o501,p600,t501,o500,t500');
  assert.equal(out.dropped['addon: passing pick-up moved next to its stop'], 1);
  // The app's check does the same, and says so.
  assert.equal(out.payload.passingYards, 400);
  assert.equal(out.payload.passingMax, 4);
  const app = checkPlan({ steps: out.first }, out.payload);
  assert.equal(app.steps.filter((st) => st.stop).map((st) => st.stop).join(','), 'o501,p600,t501,o500,t500');
  assert.deepEqual(app.dropped.find((d) => d.why === 'passing pick-up moved next to its stop'), { why: 'passing pick-up moved next to its stop', n: 1 });
  // With Hill Work left out by the AI, nothing is near it: the app leaves it out too.
  const alone = checkPlan({ steps: out.first.filter((st) => !/501$/.test(st.stop)), leftOut: [{ stop: 'o501', why: 'x' }, { stop: 't501', why: 'x' }] }, out.payload);
  assert.equal(alone.steps.filter((st) => st.stop).map((st) => st.stop).join(','), 'o500,t500');
  assert.deepEqual(alone.dropped.find((d) => d.why === 'passing pick-up: no stop near, left out'), { why: 'passing pick-up: no stop near, left out', n: 1 });
  assert.match(buildRouteSystem('en'), /It never leads the route: the addon puts it right next to a stop of your order within "passingYards" of it/);
});

// Two zones joined in the middle of their border (Alpha | Beta at -6000,
// 28000), as the ground tests have them: Alpha's ground x1.5, Beta's x1.1.
const ROW = `
  MAPS[3001] = { name = "Alpha Vale", mapType = 3, parentMapID = 1414, ox = -10000, oy = 26000 }
  MAPS[3002] = { name = "Beta Hills", mapType = 3, parentMapID = 1414, ox = -6000, oy = 26000 }
  MAPS[3003] = { name = "Gamma Wastes", mapType = 3, parentMapID = 1414, ox = -2000, oy = 26000 }
  AREAS[9001], AREAS[9002], AREAS[9003] = "Alpha Vale", "Beta Hills", "Gamma Wastes"
  AREA_OF[3001], AREA_OF[3002], AREA_OF[3003] = 9001, 9002, 9003
  GROUND_DATA = { source = "test", gates = {}, factors = { [3001] = 1.5, [3002] = 1.1 },
    crossings = { { 3001, 1, 0.5, 3002, 0, 0.5 }, { 3002, 1, 0.1, 3003, 0, 0.1 } } }
  function STOP(id, kind, q, map, x, y, extra)
    local s = ns.Route.Place(map, x, y)
    s.id, s.kind, s.q, s.title, s.block = id, kind, q, "Q" .. q, 1
    for k, v in pairs(extra or {}) do s[k] = v end
    return s
  end
  function ORDER(steps)
    local out = {}
    for _, st in ipairs(steps) do out[#out + 1] = st.stop or (st.kind .. (st.zone and (":" .. st.zone) or "")) end
    return table.concat(out, ",")
  end
`;

test('the local order goes by minutes: a hand-in 688 yd away in the zone comes before a pick-up 673 yd away across the border (the owner\'s Searing Gorge case)', () => {
  const out = json(`
    -- Mounted (11 yd/s) in Alpha near the border, at (-6600, 28200).
    local here = ns.Route.Place(3001, 85, 55)
    local turnin = STOP("t1", "turnin", 1, 3001, 85, 72.2, { complete = true })
    local pickup = STOP("p2", "pickup", 2, 3002, 1.3, 50.8)
    local steps = ns.Route.LocalOrder({ pickup, turnin }, here, {}, { speed = 11 })
    local ctx = ns.Route.TimeContext({}, 11)
    RESULT = ns.Json.Encode({ order = ORDER(steps), dT = ns.Route.Distance(here, turnin), dP = ns.Route.Distance(here, pickup),
      mT = math.floor(ns.Route.LegMinutes(ctx, here, turnin) * 100 + 0.5), mP = math.floor(ns.Route.LegMinutes(ctx, here, pickup) * 100 + 0.5) })`,
  {}, ROW);
  // The straight line favours the pick-up across the border...
  assert.ok(out.dP < out.dT, JSON.stringify(out));
  assert.equal(Math.round(out.dT), 688);
  assert.equal(Math.round(out.dP), 673);
  // ...the minutes (the way through the crossing and ZONE_CHANGE_MIN) the hand-in.
  assert.ok(out.mT < out.mP, JSON.stringify(out));
  assert.equal(out.order, 't1,travel:Beta Hills,p2');
});

test('a re-sort does not bounce Alpha > Beta > Alpha when Beta holds only a pick-up in passing: no Beta stop near it, it is left out', () => {
  const out = json(`
    local here = ns.Route.Place(3001, 80, 50)
    local a1 = STOP("o1", "objective", 1, 3001, 90, 50)
    local a2 = STOP("o2", "objective", 2, 3001, 60, 50)
    -- For later, 120 yd across the border from o1: nearer to it than o2 is.
    local p = STOP("p3", "pickup", 3, 3002, 2, 50, { forLater = true, rel = 3 })
    local steps, dropped = ns.Route.LocalOrder({ a1, a2, p }, here, {}, { speed = 7 })
    local zones, last = {}, nil
    for _, st in ipairs(steps) do
      local s = ({ o1 = a1, o2 = a2, p3 = p })[st.stop]
      if s and s.zone ~= last then zones[#zones + 1] = s.zone; last = s.zone end
    end
    -- With a stop of its own zone near it, it goes in next to that one.
    local b = STOP("o4", "objective", 4, 3002, 5, 50)
    local steps2 = ns.Route.LocalOrder({ a1, a2, p, b }, here, {}, { speed = 7 })
    RESULT = ns.Json.Encode({ order = ORDER(steps), zones = zones, dropped = #dropped, droppedId = dropped[1] and dropped[1].id or false,
      order2 = ORDER(steps2), anchor = p.anchor or false })`, {}, ROW);
  assert.equal(out.order, 'o1,o2');
  assert.deepEqual(out.zones, ['Alpha Vale']);
  assert.deepEqual([out.dropped, out.droppedId], [1, 'p3']);
  assert.match(out.order2, /o4,p3|p3,o4/);
  assert.equal(out.anchor, 'o4');
});

test('a crossing seen is kept only when believable: a place on a map of another zone is not, nor one a jump follows; saved bad ones are dropped', () => {
  const out = json(`
    -- In Alpha by the border; the zone's name turns to Beta while the map and place are still Alpha's (a teleport's moment).
    NOW = NOW + 1; GO(3001, 0.99, 0.5)
    NOW = NOW + 1; ZONE = "Beta Hills"; POS = { 0.995, 0.5 }; ns.Route:WatchGround()
    NOW = NOW + 3; ns.Route:WatchGround()
    local a = { stale = #(ns.Core:CharData().crossingsSeen or {}), refused = ns.Route.seenRefused or 0 }
    -- A real step across, then the place jumps 2,000 yd (a loading screen not seen): not kept.
    ns.Route:GroundReset()
    NOW = NOW + 1; GO(3001, 0.99, 0.3)
    NOW = NOW + 1; GO(3002, 0.01, 0.3)
    NOW = NOW + 1; GO(3002, 0.5, 0.8)
    NOW = NOW + 3; ns.Route:WatchGround()
    a.jump = #(ns.Core:CharData().crossingsSeen or {})
    -- The same without the jump: kept after SEEN_HOLD.
    ns.Route:GroundReset()
    NOW = NOW + 1; GO(3001, 0.99, 0.3)
    NOW = NOW + 1; GO(3002, 0.01, 0.3)
    a.waiting = #(ns.Core:CharData().crossingsSeen or {})
    NOW = NOW + ns.Route.SEEN_HOLD; ns.Route:WatchGround()
    a.kept = #(ns.Core:CharData().crossingsSeen or {})
    -- Saved before this: Alpha -> Gamma with both places in Alpha (zones that do not touch:
    -- the owner's Searing Gorge -> Stranglethorn Vale), one 2,000 yd apart, and a good one.
    local list = ns.Core:CharData().crossingsSeen
    list[#list + 1] = { za = 3001, na = "Alpha Vale", zb = 3003, nb = "Gamma Wastes", c = 1, at = 1, n = 1,
      a = { m = 3001, x = 50, y = 50, wx = -8000, wy = 28000 }, b = { m = 3001, x = 51, y = 50, wx = -7960, wy = 28000 } }
    list[#list + 1] = { za = 3001, na = "Alpha Vale", zb = 3002, nb = "Beta Hills", c = 1, at = 1, n = 1,
      a = { m = 3001, x = 99, y = 90, wx = -6040, wy = 29600 }, b = { m = 3002, x = 50, y = 90, wx = -4000, wy = 29600 } }
    -- (Built again: a new data table.)
    local copy = {}
    for k, v in pairs(ns.GroundData) do copy[k] = v end
    ns.GroundData = copy
    local g = ns.Route.Ground()
    local d = ns.Route:Diagnostics()
    a.after = #ns.Core:CharData().crossingsSeen
    a.lines = d.crossingsSeen
    a.added = g.seenAdded
    RESULT = ns.Json.Encode(a)`, {}, ROW);
  assert.equal(out.stale, 0);
  assert.ok(out.refused >= 1);
  assert.equal(out.jump, 0);
  assert.equal(out.waiting, 0, 'waits for a reading SEEN_HOLD seconds later');
  assert.equal(out.kept, 1);
  assert.equal(out.after, 1);
  assert.deepEqual(out.lines.slice(1), [
    'Alpha Vale -> Gamma Wastes: a place on a map of another zone, dropped',
    'Alpha Vale -> Beta Hills: 2040 yd apart, dropped',
  ]);
  assert.match(out.lines[0], /^Alpha Vale -> Beta Hills: /);
});

test('saved crossings that are not believable are dropped at login too', () => {
  const out = json(`
    ns.Core:CharData().crossingsSeen = {
      { za = 3001, na = "Alpha Vale", zb = 3003, nb = "Gamma Wastes", c = 1, at = 1, n = 1,
        a = { m = 3001, x = 50, y = 50, wx = -8000, wy = 28000 }, b = { m = 3001, x = 51, y = 50, wx = -7960, wy = 28000 } },
      { za = 3001, na = "Alpha Vale", zb = 3002, nb = "Beta Hills", c = 1, at = 1, n = 1,
        a = { m = 3001, x = 99, y = 20, wx = -6040, wy = 26800 }, b = { m = 3002, x = 1, y = 20, wx = -5960, wy = 26800 } },
    }
    local n = ns.Route.PruneSeen()
    RESULT = ns.Json.Encode({ n = n, left = #ns.Core:CharData().crossingsSeen, kept = ns.Core:CharData().crossingsSeen[1].zb })`, {}, ROW);
  assert.deepEqual(out, { n: 1, left: 1, kept: 3002 });
});
