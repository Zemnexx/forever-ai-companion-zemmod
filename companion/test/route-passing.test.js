// Quests to pick up and the order (Route.lua, route.js): a quest to pick up
// is never only picked up (the owner's rule), not one above the level limit
// next to where the character stands, nor one whose objective an AI order
// leaves out (its pick-up and hand-in go with it, in the addon and the
// app). The local order goes by the time model's minutes; a crossing seen
// in the game is kept only when it is believable. Each zone map is 4000 yd
// across: one map unit is 40 yd.
import test from 'node:test';
import assert from 'node:assert/strict';
import { runLua } from './helpers.js';
import { checkPlan, buildRouteSystem } from '../src/route.js';
import { BOOT, ROUTE_FILES, ROUTE_PRELUDE } from './route-game.js';

const lua = (script, globals = {}, before = '') => runLua(before + BOOT + script, globals, ROUTE_FILES, ROUTE_PRELUDE);
const json = (script, globals, before) => JSON.parse(lua(script, globals, before));

// A camp in Ashenvale: the character (level 47, the level limit +2) at (50,
// 50); Camp Work done at (60, 50), handed in at (65, 50); Hill Work done at
// (46, 60), handed in at (51, 60); Dreadmaul Rock (50, +3) from the Hill
// Elder at (45, 57), 344 yd from the character and 662 yd from Camp Work,
// its work by the Elder.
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
  GIVE_WORK()
  function STOPS(r)
    local out = {}
    for _, st in ipairs(r.steps) do if st.stop then out[#out + 1] = st.stop end end
    return table.concat(out, ",")
  end
`;

test('a quest above the limit next to where the character stands is not in the plan, nor after the character moves and the route is re-sorted', () => {
  const out = json(`
    local r = PLAN(true)
    local a = { plan = STOPS(r), left = ns.RouteUI:ViewData().leftOut or false }
    GO(1440, 0.45, 0.56)
    ns.Route:Resort("test")
    a.after = STOPS(r)
    a.next = ns.Route:Diagnostics().nextSteps
    RESULT = ns.Json.Encode(a)`, {}, CAMP);
  assert.doesNotMatch(out.plan, /600/);
  assert.doesNotMatch(out.after, /600/, 'standing by its giver changes nothing');
  assert.ok(!out.next.some((l) => /Dreadmaul/.test(l)), out.next.join('\n'));
  assert.match(out.left, /1 too hard for now/);
});

test('a quest to pick up goes whole in an AI order: one that leaves out its objective leaves out its pick-up and hand-in too (the addon and the app)', () => {
  const out = json(`
    local r = PLAN(true)
    local a = { plan = STOPS(r), payload = ns.Route:Payload(r) }
    -- The AI picks it up first but leaves its objective out.
    a.answer = { steps = { { kind = "pickup", stop = "p600" } }, leftOut = { { stop = "o600", why = "Too far" } } }
    for _, st in ipairs(r.steps) do
      if st.stop and st.stop ~= "p600" and st.stop ~= "o600" then a.answer.steps[#a.answer.steps + 1] = { kind = st.kind, stop = st.stop } end
    end
    local steps, dropped, kept = ns.Route.CheckAnswer(a.answer, r)
    a.ai = STOPS({ steps = steps })
    a.dropped, a.leftOut = dropped, kept
    RESULT = ns.Json.Encode(a)`, {}, CAMP + 'QUESTS[600].questLevel = 47');
  assert.match(out.plan, /p600.*o600.*t600/, 'at the character\'s level: planned whole');
  assert.doesNotMatch(out.ai, /600/, 'its pick-up and hand-in left out with its objective');
  assert.equal(out.dropped['left out with its quest'], 2);
  assert.deepEqual(out.leftOut.map((e) => e.stop).sort(), ['o600', 'p600', 't600']);
  assert.ok(out.leftOut.every((e) => e.why === 'Too far'), 'with the AI\'s reason');
  // The app's check does the same, and says so. (Its own order without the quest, so the
  // AI's is not measured as worse and kept.)
  const payload = { ...out.payload, localOrder: out.payload.localOrder.filter((st) => !/600$/.test(st.stop || '')) };
  const app = checkPlan(out.answer, payload);
  assert.equal(app.xpRates.keptLocal, undefined);
  assert.doesNotMatch(app.steps.filter((st) => st.stop).map((st) => st.stop).join(','), /600/);
  assert.deepEqual(app.dropped.find((d) => d.why === 'left out with its quest'), { why: 'left out with its quest', n: 2 });
  assert.deepEqual(app.leftOut.map((e) => e.stop).sort(), ['o600', 'p600', 't600']);
  assert.match(buildRouteSystem('en'), /Every quest to pick up comes with its work: its objective and its hand-in/);
  assert.doesNotMatch(buildRouteSystem('en'), /forLater|workElsewhere|pickOnly|passingYards/);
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
    -- The same without the jump: kept after SEEN_HOLD seconds of readings.
    ns.Route:GroundReset()
    NOW = NOW + 1; GO(3001, 0.99, 0.3)
    NOW = NOW + 1; GO(3002, 0.01, 0.3)
    a.waiting = #(ns.Core:CharData().crossingsSeen or {})
    for _ = 1, ns.Route.SEEN_HOLD do NOW = NOW + 1; ns.Route:WatchGround() end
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
  assert.equal(out.waiting, 0, 'waits for SEEN_HOLD seconds of readings');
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
