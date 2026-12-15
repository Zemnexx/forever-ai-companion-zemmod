// The travel model's round of 2026-12-15 (Route.lua): a flight's fixed
// minutes and flights flown on in full, a city's flight point in its city,
// the flight times learned used for their pair (slower too), flight points
// learned mid-route joining the plan, and the current moving step decided
// again from where the character stands. Each zone map is 4000 yd across:
// one map unit is 40 yd.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runLua } from './helpers.js';
import { buildRouteMessage, nearestShown, checkPlan, FLIGHTS_SHOWN } from '../src/route.js';
import { parseArgs, toLua, makeGroundData } from '../scripts/ground-data.js';
import { BOOT, ROUTE_FILES, ROUTE_PRELUDE } from './route-game.js';

const lua = (script, globals = {}, before = '') => runLua(before + BOOT + script, globals, ROUTE_FILES, ROUTE_PRELUDE);
const json = (script, globals, before) => JSON.parse(lua(script, globals, before));

test('a flight\'s fixed minutes are 0.3 (the taxi path holds its take-off and landing), flown on in full (no chain saving), half a minute into another zone; the app is sent them', () => {
  const out = json(`
    local r = PLAN(true)
    local t = ns.Route:Payload(r).travel
    RESULT = ns.Json.Encode({ fixed = ns.Route.FLIGHT_FIXED_MIN, chain = ns.Route.FLIGHT_CHAIN_SAVING, zone = ns.Route.ZONE_CHANGE_MIN,
      sent = { t.flightFixedMinutes, t.zoneChangeMinutes, t.straightYardsPerSecond, t.yardsPerSecond } })`);
  assert.deepEqual([out.fixed, out.chain, out.zone], [0.3, 0, 0.5]);
  assert.deepEqual(out.sent, [0.3, 0.5, 7, 7]);
});

// Three flight points in a row (1 - 2 - 3): 6,000 and 3,000 yd along their
// paths (200 s and 100 s by the tables).
const NET = `
  FLIGHT_DATA = { build = "test", nodes = { [1] = { c = 1, f = 1 }, [2] = { c = 1, f = 1 }, [3] = { c = 1, f = 1 } },
    paths = { { 1, 2, 6000, 0 }, { 2, 1, 6000, 0 }, { 2, 3, 3000, 0 }, { 3, 2, 3000, 0 } } }
`;

test('a flight time learned is that pair\'s time, slower than the tables too; in a longer way it replaces the tables\' path between its two flight points', () => {
  const out = json(`
    ns.Core:CharData().flights[1414].known = { { id = 1 }, { id = 2 }, { id = 3 } }
    local function fm(a, b) local m, how = ns.Route.FlightMinutes({ id = a }, { id = b }, ns.Route.FlightContext()); return { math.floor(m * 60 + 0.5), how } end
    local a = { before = { fm(1, 2), fm(1, 3), fm(2, 3) } }
    -- The server flies 1 to 2 in 300 s, half again the tables' 200: learned on one flight, and used.
    ns.Route.LearnFlight({ fromId = 1, toId = 2, real = 300, predicted = 200, from = "Splintertree Post", to = "Crossroads", at = 1 })
    a.slow = fm(1, 2)
    -- In a longer way from 1: through 2 at its learned time.
    a.through = fm(1, 3)
    -- From another flight point: 2 to 3 learned slower (150 s against 100): 1 to 3 takes it, the tables' direct path between them not.
    ns.Route.LearnFlight({ fromId = 2, toId = 3, real = 150, predicted = 100, at = 2 })
    a.inner = fm(1, 3)
    -- And quicker (40 s): the same.
    ns.Core:CharData().flightsLearned["2>3"].real = { 40 }
    a.innerQuick = fm(1, 3)
    a.back = fm(2, 1)
    RESULT = ns.Json.Encode(a)`, {}, NET);
  assert.deepEqual(out.before, [[200, 'path'], [300, 'path'], [100, 'path']]);
  assert.deepEqual(out.slow, [300, 'learned']);
  assert.deepEqual(out.through, [400, 'learned']);
  assert.deepEqual(out.inner, [450, 'learned']);
  assert.deepEqual(out.innerQuick, [340, 'learned']);
  assert.deepEqual(out.back, [200, 'path'], 'that direction only');
});

// At Splintertree Post; a quest in the log whose work is in Tanaris (by
// Gadgetzan, not known yet) and which is handed in at the Crossroads.
// FLIGHT_MAP: what a flight master's map shows (Collect.FlightMapStatus).
const MIDROUTE = `
  for k in pairs(QUESTS) do QUESTS[k] = nil end
  LOG, COMPLETE = {}, {}
  MAP, POS, ZONE, SUBZONE = 1440, { 0.70, 0.60 }, "Ashenvale", "Splintertree Post"
  NPCS[7010] = { name = "Crossroads Ender", friendlyToFaction = "H", spawns = { [17] = { { 51, 30 } } } }
  NPCS[7110] = { name = "Tanaris Beast", spawns = { [440] = { { 52, 32 }, { 53, 32 } } } }
  LOG[#LOG + 1] = { header = "Tanaris" }
  LOG[#LOG + 1] = { id = 990, title = "Tanaris Job", level = 25 }
  QUESTS[990] = QUEST_ROW("Tanaris Job", 440, 25, 7010, { objectives = { { { 7110 } } }, finishedBy = { { 7010 } } })
  UIMAP[990] = 1446
  ONMAP[1446] = { { questID = 990, x = 0.52, y = 0.32 } }
  FLIGHT_MAP = nil
  ns.Collect.FlightMapStatus = function() return FLIGHT_MAP end
`;

test('a flight point learned mid-route joins the plan at the flight master\'s map: the steps still to do ordered again with it, the flight times learned on its continent dropped', () => {
  const out = json(`
    local r = PLAN(true)
    local a = { plan = KINDS(r), known = r.flights[5] ~= nil }
    ns.Route.LearnFlight({ fromId = 1, toId = 2, real = 500, predicted = 267, at = 1 })
    -- At the work by Gadgetzan: its flight master's map shows it known now.
    GO(1446, 0.50, 0.31, "Tanaris", "Gadgetzan")
    FLIGHT_MAP = { continent = 1414, name = "Kalimdor", known = { { id = 1, name = "Splintertree Post" }, { id = 2, name = "Crossroads" },
      { id = 3, name = "Orgrimmar" }, { id = 5, name = "Gadgetzan" } }, notKnown = {} }
    FIRE("TAXIMAP_OPENED")
    a.joined, a.resorted = r.flights[5] ~= nil, r.resorted and r.resorted.trigger or false
    a.learned = next(ns.Core:CharData().flightsLearned or {}) ~= nil
    COMPLETE[990] = true
    NEXT_WAYPOINT[990] = { 1413, 0.51, 0.30 }
    FIRE("QUEST_LOG_UPDATE")
    a.after = KINDS(r)
    a.datos = ns.Route:Diagnostics().wayRedecided
    -- The map again, nothing new: no re-sort.
    r.resorted = nil
    FIRE("TAXIMAP_OPENED")
    a.again = r.resorted and r.resorted.trigger or false
    RESULT = ns.Json.Encode(a)`, {}, MIDROUTE);
  assert.equal(out.known, false);
  assert.doesNotMatch(out.plan, /fly:5>/);
  assert.equal(out.joined, true);
  assert.equal(out.resorted, 'flight point');
  assert.equal(out.learned, false, 'Kalimdor\'s learned times dropped: the server may route them through the new one');
  // The hand-in at the Crossroads: flown from Gadgetzan now.
  assert.match(out.after, /objective:o990=done,fly:5>2,turnin:t990/);
  assert.match(out.datos, /1 flight point joined since the plan$/);
  assert.equal(out.again, false);
});

test('the plan keeps every known flight point; the AI is shown the nearest the character (maxFlights), the app\'s check prices by them all', () => {
  const out = json(`
    -- Forty known flight points in a row across the Barrens and beyond.
    local m = MAPS[1413]
    local known = {}
    for i = 1, 40 do
      NODES[#NODES + 1] = { nodeID = 100 + i, name = "Post " .. i .. ", The Barrens", position = CreateVector2D((m.ox + 0.5 * 4000 + 10000) / 40000, (m.oy - 30000 + i * 1000 + 10000) / 40000) }
      known[i] = { id = 100 + i }
    end
    ns.Core:CharData().flights[1414].known = known
    local list = ns.Route.KnownFlights(ns.Route.Here())
    local r = PLAN(true)
    local n = 0
    for _ in pairs(r.flights) do n = n + 1 end
    RESULT = ns.Json.Encode({ list = #list, plan = n, payload = ns.Route:Payload(r) })`);
  assert.equal(out.list, 40);
  assert.equal(out.plan, 40);
  const plan = out.payload;
  assert.equal(plan.flights.length, 40, 'all of them for the check');
  assert.equal(plan.maxFlights, 30);
  assert.equal(FLIGHTS_SHOWN, 30);
  const shown = JSON.parse(buildRouteMessage(plan).split('Route data:\n')[1]);
  assert.equal(shown.flights.length, 30);
  assert.equal(shown.maxFlights, undefined);
  assert.equal(shown.travel.straightYardsPerSecond, undefined, 'the check\'s own number, not shown');
  // The nearest the character, in the order sent.
  const nearest = nearestShown(plan.flights, plan.at, 30).map((f) => f.id);
  assert.deepEqual(shown.flights.map((f) => f.id), nearest);
  const d = (f) => Math.hypot(f.wx - plan.at.wx, f.wy - plan.at.wy);
  const cut = Math.max(...shown.flights.map(d));
  assert.ok(plan.flights.filter((f) => !nearest.includes(f.id)).every((f) => d(f) >= cut));
  assert.deepEqual(nearest, [...nearest].sort((x, y) => x - y));
  // The check keeps the plan's own order with every flight point.
  const checked = checkPlan({ steps: plan.localOrder }, plan);
  assert.ok(checked.steps.length > 0);
});

// Ashenvale's south edge (50, 99) to a quest at the Barrens' north (50, 1),
// 4,080 yd: walked, the walks to Splintertree Post and from the Crossroads
// (1,753 + 1,160 yd) not cutting it by a third (the rule without ground
// data). From Splintertree Post itself they do (1,160 of 5,696 yd): flown.
const MOVING = `
  for k in pairs(QUESTS) do QUESTS[k] = nil end
  LOG, COMPLETE, NEXT_WAYPOINT, UIMAP, ONMAP, OBJECTIVES = {}, {}, {}, {}, {}, {}
  MAP, POS, ZONE, SUBZONE = 1440, { 0.5, 0.99 }, "Ashenvale", ""
  ADD_QUEST(4401, "Over the Border", 1413, 0.5, 0.01, false, 25)
  function TICKS(n) for _ = 1, n do NOW = NOW + 1; ns.Route:Tick() end end
`;
const KNOWN_TWO = `
  ns.Core:CharData().flights[1414].known = { { id = 1 }, { id = 2 } }
`;

test('the current moving step is decided again from where the character stands: a walk becomes a flight there, and a walk again nearer; each with where it was decided from', () => {
  const out = json(KNOWN_TWO + `
    local r = PLAN(true)
    local a = { plan = KINDS(r) }
    local st = r.steps[1]
    a.start = { st.kind, st.at and st.at.x, st.at and st.at.y }
    -- Gone to Splintertree Post: within MOVE_RECHECK seconds, the flight.
    MAP, POS, ZONE = 1440, { 0.7, 0.6 }, "Ashenvale"
    TICKS(1)
    a.soon = KINDS(r)
    TICKS(ns.Route.MOVE_RECHECK)
    a.flown = KINDS(r)
    st = r.steps[1]
    a.flyAt = { st.at and st.at.x, st.at and st.at.y }
    a.wayStart = ns.Route.WayStart(r, 2) == st.at
    -- Back to the south edge, without taking the flight: walking again.
    POS = { 0.5, 0.99 }
    TICKS(ns.Route.MOVE_RECHECK)
    a.walked = KINDS(r)
    a.datos = ns.Route:Diagnostics().wayRedecided
    -- On a taxi: never decided again.
    r.steps[1] = { kind = "fly", from = 1, to = 2, n = 1 }
    UnitOnTaxi = function() return true end
    TICKS(ns.Route.MOVE_RECHECK)
    a.onTaxi = KINDS(r)
    RESULT = ns.Json.Encode(a)`, {}, MOVING);
  assert.equal(out.plan, 'travel:The Barrens,objective:o4401,turnin:t4401');
  assert.deepEqual(out.start, ['travel', 50, 99], 'the walk decided from where the plan started');
  assert.equal(out.flown, 'fly:1>2,objective:o4401,turnin:t4401');
  assert.deepEqual(out.flyAt, [70, 60]);
  assert.equal(out.wayStart, true, 'the details weigh the way from there');
  assert.equal(out.walked, 'travel:The Barrens,objective:o4401,turnin:t4401');
  assert.match(out.datos, /^2 moving steps decided again from where you stood, 0 flight points joined since the plan$/);
  assert.equal(out.onTaxi, 'fly:1>2,objective:o4401,turnin:t4401');
});

test('a flight master\'s map decides the current moving step again at once', () => {
  const out = json(KNOWN_TWO + `
    ns.Collect.FlightMapStatus = function() return { continent = 1414, name = "Kalimdor", known = { { id = 1 }, { id = 2 } }, notKnown = {} } end
    local r = PLAN(true)
    MAP, POS, ZONE = 1440, { 0.7, 0.6 }, "Ashenvale"
    FIRE("TAXIMAP_OPENED")
    RESULT = ns.Json.Encode({ kinds = KINDS(r) })`, {}, MOVING);
  assert.equal(out.kinds, 'fly:1>2,objective:o4401,turnin:t4401');
});

test('a city\'s flight point is in its city ("Orgrimmar, Durotar" in Orgrimmar) whatever the continent map\'s lookup says there, and /ia datos shows both', () => {
  const out = json(`
    -- Durotar's map over Orgrimmar's: the continent's lookup names Durotar there.
    MAPS[1411] = { name = "Durotar", mapType = 3, parentMapID = 1414, ox = 8000, oy = 4000 }
    local lookup = C_Map.GetMapInfoAtPosition
    C_Map.GetMapInfoAtPosition = function(map, x, y)
      local wx, wy = -10000 + x * 40000, -10000 + y * 40000
      if map == 1414 and wx >= 8000 and wx < 12000 and wy >= 4000 and wy < 8000 then return { name = "Durotar", mapType = 3 } end
      return lookup(map, x, y)
    end
    local zones = {}
    for _, f in ipairs(ns.Route.KnownFlights(ns.Route.Here())) do zones["f" .. f.id] = { f.zone, f.lookup } end
    RESULT = ns.Json.Encode({ zones = zones, lines = ns.Route:Diagnostics().flightZones })`);
  assert.deepEqual(out.zones.f3, ['Orgrimmar', 'Durotar']);
  assert.deepEqual(out.zones.f1, ['Ashenvale', 'Ashenvale'], 'a town\'s name is no map');
  assert.deepEqual(out.lines, ['Orgrimmar, Durotar: Orgrimmar (the game\'s map lookup: Durotar)']);
});

test('the ground data script: a copy that is not a git checkout is named by --source; a checkout keeps its commit', () => {
  assert.deepEqual(parseArgs(['/tmp/mz', '--source', 'Mapzeroth main, read 2026-12-15']), { dir: '/tmp/mz', label: 'Mapzeroth main, read 2026-12-15' });
  assert.deepEqual(parseArgs(['--source', 'x', '/tmp/mz']), { dir: '/tmp/mz', label: 'x' });
  assert.deepEqual(parseArgs(['/tmp/mz']), { dir: '/tmp/mz', label: '' });
  const data = { crossings: [], gates: [], factors: { 1411: 1.33 } };
  const labelled = toLua(data, { label: 'Mapzeroth main, read 2026-12-15', license: 'MIT' });
  assert.match(labelled, /^-- Source: Mapzeroth main, read 2026-12-15 \(https:\/\/github\.com\/tr0tsky0\/Mapzeroth\): Data\/Forever\/Borders\.lua$/m);
  assert.match(labelled, /source = "Mapzeroth main, read 2026-12-15",/);
  const plain = toLua(data, { commit: 'abc1234', date: '2026-12-08', license: 'MIT' });
  assert.match(plain, /source = "Mapzeroth abc1234",/);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mapzeroth-label-'));
  try {
    fs.mkdirSync(path.join(dir, 'Data', 'Forever'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'Data/Forever/Borders.lua'), 'addon.Nodes.Borders = {\n}\n');
    fs.writeFileSync(path.join(dir, 'LICENSE'), 'MIT License');
    const outFile = path.join(dir, 'GroundData.lua');
    const made = makeGroundData(dir, outFile, { label: 'Mapzeroth main, read 2026-12-15' });
    assert.equal(made.label, 'Mapzeroth main, read 2026-12-15');
    assert.match(fs.readFileSync(outFile, 'utf8'), /source = "Mapzeroth main, read 2026-12-15",/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
