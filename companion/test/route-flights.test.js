// The quest route's flights and zones: the game's flight network made from
// its own tables (scripts/flight-data.js, FlightData.lua), a flight priced
// along its paths (Route.FlightMinutes), a zone change's cost
// (Route.ZONE_CHANGE_MIN), the plan staying in its zone among close choices
// (Route.ZONE_PREFER), the AI's order refused when it changes zones more often
// (in the game and in the app), the app's time model agreeing with the
// addon's, and what /ia datos says to measure the model (the flights flown,
// the pace, the zones' path, the flight data).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { runLua, luaSyntaxError } from './helpers.js';
import { ADDON_SRC } from '../src/config.js';
import { checkPlan, legMinutes, travelModel, buildRouteMessage, buildRouteSystem, FLIGHT_TIMES_SHOWN } from '../src/route.js';
import { parseCsv, flightNodes, pathLengths, buildFlightData, toLua, tableUrl, DEFAULT_BUILD } from '../scripts/flight-data.js';
import { BOOT, ROUTE_FILES, ROUTE_PRELUDE } from './route-game.js';

const lua = (script, globals = {}, before = '') => runLua(before + BOOT + script, globals, ROUTE_FILES, ROUTE_PRELUDE);
const json = (script, globals, before) => JSON.parse(lua(script, globals, before));

// Level 30; quests to pick up with a creature to kill next to each giver,
// handed in at the giver (as route-plan.test.js has them).
const WORLD30 = `
  for k in pairs(QUESTS) do QUESTS[k] = nil end
  LOG, COMPLETE, NEXT_WAYPOINT, UIMAP, ONMAP, OBJECTIVES = {}, {}, {}, {}, {}, {}
  LEVEL = 30
  MAP, POS, ZONE, SUBZONE = 1440, { 0.5, 0.5 }, "Ashenvale", ""
  function OFFER(id, name, map, x, y, level)
    local area = AREA_OF[map]
    NPCS[40000 + id] = { name = "Giver " .. id, friendlyToFaction = "H", spawns = { [area] = { { x, y } } } }
    NPCS[50000 + id] = { name = "Beast " .. id, spawns = { [area] = { { x + 3, y }, { x + 4, y } } } }
    QUESTS[id] = QUEST_ROW(name, area, level or 30, 40000 + id, { objectives = { { { 50000 + id } } }, finishedBy = { { 40000 + id } } })
  end
  function QIDS(r)
    local out, seen = {}, {}
    for _, st in ipairs(r.steps) do
      local s = st.stop and r.stops[st.stop]
      if s and not seen[s.q] then seen[s.q] = true; out[#out + 1] = s.q end
    end
    return out
  end
`;
// Two poor quests in Ashenvale, six good ones at Gadgetzan, a flight away.
const HUBS = WORLD30 + `
  OFFER(1001, "Poor One", 1440, 15, 85, 23)
  OFFER(1002, "Poor Two", 1440, 85, 15, 23)
  for i = 1, 6 do OFFER(1100 + i, "Gadgetzan Job " .. i, 1446, 48 + i, 32, 30) end
`;
// Splintertree Post to Gadgetzan by the game's paths: by way of the Crossroads
// and Camp Taurajo, with 20 seconds of delay on the way, each leg after the
// first FLIGHT_CHAIN_SAVING less (266.7 + 198 + 270 s: 734.7 s, 12.2 min; the
// other way 12.3 min; where the straight line x FLIGHT_BEND would be 14.4 min).
const HUB_NETWORK = `
  FLIGHT_DATA = { build = "test", nodes = { [1] = { c = 1, f = 1 }, [2] = { c = 1, f = 1 }, [5] = { c = 1, f = 1 }, [6] = { c = 1, f = 1 } },
    paths = { { 1, 2, 8000, 0 }, { 2, 1, 8000, 0 }, { 2, 6, 6000, 20 }, { 6, 2, 6000, 20 }, { 6, 5, 9000, 0 }, { 5, 6, 9000, 0 } } }
`;
const HUB_FLIGHTS = `
  ns.Core:CharData().flights[1414].known = { { id = 1 }, { id = 2 }, { id = 5 }, { id = 6 } }
`;

// The flight data script ---------------------------------------------------------------------

// The game's tables as wago.tools gives them (only the columns read, in its order).
const NODES_CSV = [
  'Name_lang,Pos_0,Pos_1,Pos_2,ID,ContinentID,MountCreatureID_0,MountCreatureID_1',
  '"Kargath, Badlands",-6633.9,-2180.2,178.6,21,0,2224,0',
  '"Stonard, Swamp of Sorrows",-10457.2,-3279.4,22.4,56,0,2224,0',
  '"Ironforge, Dun Morogh",-4821.1,-1152.4,502.2,6,0,0,1572',
  '"The ""Quoted"" Camp \\ Back",100.4,200.6,0,7,0,2224,1572',
  '"zzOLD Retired Point",0,0,0,99,0,2224,0',
  '"Quest Path 1",0,0,0,98,0,0,0',
  '"Theramore, Dustwallow Marsh",-3828.9,-4517.6,10.7,32,1,0,3837',
].join('\r\n');
const PATHS_CSV = [
  'ID,FromTaxiNode,ToTaxiNode,Cost',
  '1,21,56,100', // 18 yd (3D), 2 s of delay
  '2,56,21,100', // 50 yd
  '3,21,99,10', // to a retired flight point: left out
  '4,21,32,10', // changes continent partway: left out
  '5,21,56,10', // a second path between the same two, slower: left out
  '6,6,6,0', // ends where it starts
  '7,21,6,0', // one point only
  '8,6,7,0', // 7 yd
  '9,32,21,0', // between continents, its points on one: left out
].join('\n');
const POINTS_CSV = [
  'Loc_0,Loc_1,Loc_2,ID,PathID,NodeIndex,ContinentID,Flags,Delay',
  // Path 1, out of order: (0,0,0) > (3,4,12) (13 yd) > (3,9,12) (5 yd), 2 s at the middle point.
  '3,9,12,1,1,2,0,0,0', '0,0,0,2,1,0,0,0,0', '3,4,12,3,1,1,0,0,2',
  '0,0,0,4,2,0,0,0,0', '30,40,0,5,2,1,0,0,0',
  '0,0,0,6,3,0,0,0,0', '5,0,0,7,3,1,0,0,0',
  '0,0,0,8,4,0,0,0,0', '10,0,0,9,4,1,1,0,0',
  '0,0,0,10,5,0,0,0,0', '100,0,0,11,5,1,0,0,0',
  '0,0,0,12,6,0,0,0,0', '1,0,0,13,6,1,0,0,0',
  '0,0,0,14,7,0,0,0,0',
  '0,0,0,15,8,0,0,0,0', '0,0,7,16,8,1,0,0,0',
  '0,0,0,17,9,0,1,0,0', '5,0,0,18,9,1,1,0,0',
].join('\n');

test('the flight data script: the tables read, the paths measured along their points, what is left out, the Lua file', () => {
  assert.equal(tableUrl('TaxiNodes'), 'https://wago.tools/db2/TaxiNodes/csv?build=1.60.1.71309');
  assert.equal(DEFAULT_BUILD, '1.60.1.71309');
  const nodeRows = parseCsv(NODES_CSV);
  assert.equal(nodeRows.length, 7);
  assert.equal(nodeRows[0].Name_lang, 'Kargath, Badlands');
  assert.equal(nodeRows[3].Name_lang, 'The "Quoted" Camp \\ Back');
  const nodes = flightNodes(nodeRows);
  assert.deepEqual(Object.keys(nodes).map(Number).sort((a, b) => a - b), [6, 7, 21, 32, 56]);
  assert.deepEqual(nodes[21], { c: 0, x: -6634, y: -2180, f: 1, n: 'Kargath, Badlands' });
  assert.deepEqual([nodes[6].f, nodes[7].f, nodes[32].f], [2, 3, 2]);
  assert.equal(nodes[32].c, 1);
  const lengths = pathLengths(parseCsv(POINTS_CSV));
  assert.equal(lengths[1].yards, 18);
  assert.equal(lengths[1].delay, 2);
  assert.equal(lengths[1].points, 3);
  // A step onto another continent is not measured, and the path is marked.
  assert.equal(lengths[4].yards, 0);
  assert.equal(lengths[4].continents.size, 2);
  const data = buildFlightData({ nodes: nodeRows, paths: parseCsv(PATHS_CSV), points: parseCsv(POINTS_CSV) });
  assert.deepEqual(data.paths, [[6, 7, 7, 0], [21, 56, 18, 2], [56, 21, 50, 0]]);
  assert.deepEqual(data.left, { endsLeftOut: 1, sameEnds: 1, noPoints: 1, continentChange: 2, duplicate: 1 });
  // The Lua file: Lua 5.1 syntax, and the data as written.
  const text = toLua(data, { build: 'test-1', date: '2026-12-08' });
  assert.equal(luaSyntaxError(text, 'FlightData.lua'), null);
  assert.match(text, /^-- The game's flight network/);
  assert.match(text, /-- Product: wowf \(WoW Forever\), build test-1, made 2026-12-08\./);
  const out = JSON.parse(runLua(`
    local t = {}
    assert(load(GEN, "FlightData"))("ForeverAICompanion", t)
    local d = t.FlightData
    local k = d.nodes[21]
    RESULT = ns.Json.Encode({ build = d.build, name = d.nodes[7].n, kargath = { k.c, k.x, k.y, k.f, k.n }, path = d.paths[2], n = #d.paths })`,
  { GEN: text }, ['Json.lua']));
  assert.deepEqual(out, { build: 'test-1', name: 'The "Quoted" Camp \\ Back', kargath: [0, -6634, -2180, 1, 'Kargath, Badlands'], path: [21, 56, 18, 2], n: 3 });
});

test('the flight data in the addon: loaded before the route, every path between flight points in it, Kargath to Stonard along its path', () => {
  const text = fs.readFileSync(path.join(ADDON_SRC, 'FlightData.lua'), 'utf8');
  assert.equal(luaSyntaxError(text, 'FlightData.lua'), null);
  assert.match(text, /^-- The game's flight network/);
  const toc = fs.readFileSync(path.join(ADDON_SRC, 'ForeverAICompanion.toc'), 'utf8').split(/\r?\n/);
  assert.ok(toc.indexOf('FlightData.lua') > 0 && toc.indexOf('FlightData.lua') < toc.indexOf('Route.lua'), 'in the .toc before Route.lua');
  // (BOOT replaces the game's data with the test's own: kept before it.)
  const out = json(`
    local d = REAL
    local nodes, paths, bad, old = 0, 0, 0, 0
    for id, n in pairs(d.nodes) do
      nodes = nodes + 1
      if not (n.c and n.x and n.y and n.f and type(n.n) == "string") then bad = bad + 1 end
      if n.n:match("^zzOLD") then old = old + 1 end
    end
    for _, p in ipairs(d.paths) do
      paths = paths + 1
      if not (d.nodes[p[1]] and d.nodes[p[2]] and p[3] > 0 and d.nodes[p[1]].c == d.nodes[p[2]].c) then bad = bad + 1 end
    end
    ns.FlightData = REAL
    local fctx = { known = { [21] = true, [56] = true, [23] = true, [25] = true }, side = 1, from = {} }
    local m, how = ns.Route.FlightMinutes({ id = 21 }, { id = 56 }, fctx)
    local m2 = ns.Route.FlightMinutes({ id = 23 }, { id = 25 }, fctx)
    RESULT = ns.Json.Encode({ build = d.build, nodes = nodes, paths = paths, bad = bad, old = old, kargath = { math.floor(m * 6000 + 0.5), how },
      orgrimmar = math.floor(m2 * 6000 + 0.5) })`, {}, 'REAL = ns.FlightData\n');
  assert.equal(out.build, '1.60.1.71309');
  assert.equal(out.bad, 0);
  assert.equal(out.old, 0);
  assert.ok(out.nodes >= 60 && out.paths >= 200, `${out.nodes} flight points, ${out.paths} paths`);
  // Kargath to Stonard: 8,424 yd along the path at 30 yd/s (4.68 min, in hundredths of a second); Orgrimmar to the Crossroads 3,304 yd.
  assert.deepEqual(out.kargath, [Math.round(8424 / 30 * 100), 'path']);
  assert.equal(out.orgrimmar, Math.round(3304 / 30 * 100));
});

// Route.FlightMinutes ----------------------------------------------------------------------

// The stand-in's flight points (1 Splintertree Post, 2 Crossroads, 3 Orgrimmar
// known, 4 Sun Rock Retreat not), and a network: 1 > 2 > 3 through known
// flight points, 1 > 4 > 3 shorter through one not known, 1 > 4 > 5 only
// through it, 1 > 6 > 7 through an Alliance one; one way each.
const NETWORK = `
  FLIGHT_DATA = { build = "test", nodes = { [1] = { c = 1, f = 1 }, [2] = { c = 1, f = 1 }, [3] = { c = 1, f = 1 }, [4] = { c = 1, f = 1 },
    [5] = { c = 1, f = 1 }, [6] = { c = 1, f = 2 }, [7] = { c = 1, f = 3 } },
    paths = { { 1, 2, 6000, 0 }, { 2, 3, 9000, 30 }, { 1, 4, 3000, 0 }, { 4, 3, 3000, 0 }, { 4, 5, 6000, 0 }, { 1, 6, 1500, 0 }, { 6, 7, 1500, 0 } } }
`;
const PLACES = `
  function P(id)
    for _, n in ipairs(NODES) do
      if n.nodeID == id then return { id = id, c = 1, wx = -10000 + n.position.x * 40000, wy = -10000 + n.position.y * 40000 } end
    end
  end
  function SECONDS(a, b, fctx)
    local m, how = ns.Route.FlightMinutes(P(a), P(b), fctx)
    return { m and math.floor(m * 6000 + 0.5) or false, how or false }
  end
  function STRAIGHT(a, b)
    local pa, pb = P(a), P(b)
    local d = math.sqrt((pa.wx - pb.wx) ^ 2 + (pa.wy - pb.wy) ^ 2)
    return math.floor(d * ns.Route.FLIGHT_BEND / ns.Route.FLIGHT_YPS * 100 + 0.5)
  end
`;

test('flights by the game\'s paths: the quickest way through known flight points, else the faction\'s, else the straight line x FLIGHT_BEND', () => {
  const run = (faction) => json(PLACES + `
    UnitFactionGroup = function() return FACTION end
    local fctx = ns.Route.FlightContext()
    local nothing = { ns.Route.FlightMinutes({ id = 98 }, { id = 99 }, fctx) }
    RESULT = ns.Json.Encode({ bend = ns.Route.FLIGHT_BEND, known = SECONDS(1, 2, fctx), twoHops = SECONDS(1, 3, fctx), assumed = SECONDS(1, 5, fctx),
      alliance = SECONDS(1, 7, fctx), notInData = SECONDS(1, 8, fctx), oneWay = SECONDS(2, 1, fctx), same = SECONDS(1, 1, fctx),
      straight = { STRAIGHT(1, 7), STRAIGHT(1, 8), STRAIGHT(2, 1), STRAIGHT(1, 5) }, nothing = #nothing,
      cached = fctx.from[1] ~= nil and fctx.from[1].known ~= nil and fctx.from[1].assumed ~= nil })`, { FACTION: faction }, NETWORK);
  const horde = run('Horde');
  assert.equal(horde.bend, 1.36);
  // 6,000 yd at 30 yd/s: 200 s (in hundredths).
  assert.deepEqual(horde.known, [20000, 'path']);
  // Through the Crossroads (known), 200 s, then 300 + 30 s of delay flown on (FLIGHT_CHAIN_SAVING: 90%, 297 s), not the
  // shorter way through Sun Rock Retreat (not known).
  assert.deepEqual(horde.twoHops, [49700, 'path']);
  // Only through Sun Rock Retreat: the faction's flight point, assumed (100 s, then 200 s flown on: 180 s).
  assert.deepEqual(horde.assumed, [28000, 'assumed']);
  // Through an Alliance flight point: not for the Horde. Not in the data, or no path that way: the straight line x FLIGHT_BEND.
  assert.deepEqual(horde.alliance, [horde.straight[0], 'straight']);
  assert.deepEqual(horde.notInData, [horde.straight[1], 'straight']);
  assert.deepEqual(horde.oneWay, [horde.straight[2], 'straight']);
  assert.deepEqual(horde.same, [0, 'path']);
  assert.equal(horde.nothing, 0);
  assert.equal(horde.cached, true);
  const alliance = run('Alliance');
  // 50 s, then 50 s flown on (45 s).
  assert.deepEqual(alliance.alliance, [9500, 'assumed']);
  assert.deepEqual(alliance.assumed, [alliance.straight[3], 'straight']);
  // The faction unknown: any faction's flight points.
  const unknown = run('');
  assert.deepEqual(unknown.assumed, [28000, 'assumed']);
  assert.deepEqual(unknown.alliance, [9500, 'assumed']);
});

test('the time model: a leg into another zone costs ZONE_CHANGE_MIN, within one zone nothing; a flight leg is priced by its path', () => {
  const out = json(PLACES + `
    local ctx = ns.Route.TimeContext({}, 7)
    local a = { c = 1, wx = 0, wy = 0, zone = "Ashenvale" }
    local function leg(b) return math.floor(ns.Route.LegMinutes(ctx, a, b) * 1000 + 0.5) end
    local other = leg({ c = 1, wx = 700, wy = 0, zone = "The Barrens" })
    local same = leg({ c = 1, wx = 700, wy = 0, zone = "Ashenvale" })
    local noZone = leg({ c = 1, wx = 700, wy = 0 })
    -- From Splintertree Post to the Crossroads: walks of 100 yd at each end, the flight by its path.
    local f1, f2 = P(1), P(2)
    f1.name, f2.name = "Splintertree Post", "Crossroads"
    local fctx = ns.Route.TimeContext({ f1, f2 }, 7)
    local from = { c = 1, wx = f1.wx + 100, wy = f1.wy, zone = "Ashenvale" }
    local to = { c = 1, wx = f2.wx + 100, wy = f2.wy, zone = "The Barrens" }
    local fly = math.floor(ns.Route.LegMinutes(fctx, from, to) * 1000 + 0.5)
    RESULT = ns.Json.Encode({ other = other, same = same, noZone = noZone, fly = fly, zoneMin = ns.Route.ZONE_CHANGE_MIN, prefer = ns.Route.ZONE_PREFER,
      fixed = ns.Route.FLIGHT_FIXED_MIN, yps = ns.Route.FLIGHT_YPS })`, {}, NETWORK);
  assert.deepEqual([out.zoneMin, out.prefer, out.fixed, out.yps], [2, 0.25, 1, 30]);
  // 700 yd x 1.2 at 7 yd/s: 2 min, and 2 more into another zone.
  assert.equal(out.same, 2000);
  assert.equal(out.noZone, 2000);
  assert.equal(out.other, 4000);
  // 200 yd x 1.2 on foot (0.571 min), 200 s along the path, the fixed minute, the zone change.
  assert.equal(out.fly, Math.round((200 * 1.2 / 7 / 60 + 200 / 60 + 1 + 2) * 1000));
});

// Route.ZONE_PREFER ---------------------------------------------------------------------

// Level 30 at the west edge of Ashenvale (200 yd in); one quest in Ashenvale
// to the east and one in Stonetalon Mountains to the west, about as far.
// MAX_STOPS 3: room for one quest.
const EDGE = (ax, alevel, blevel) => WORLD30 + `
  MAP, POS = 1440, { 0.05, 0.5 }
  OFFER(3001, "Ashenvale Job", 1440, ${ax}, 50, ${alevel})
  OFFER(3002, "Stonetalon Job", 1442, 95, 50, ${blevel})
`;

test('the plan stays in its zone among close choices (ZONE_PREFER); a choice clearly better leaves; LEVEL_PREFER does not pull it into another zone', () => {
  const pick = (ax, alevel, blevel, setup = '') => json(`
    ns.Route.MAX_STOPS = 3
    ${setup}
    local r = PLAN(true)
    RESULT = ns.Json.Encode(QIDS(r))`, {}, EDGE(ax, alevel, blevel));
  // About 7% more per minute across the zone line (14 min against 15, the zone change counted): the plan stays.
  assert.deepEqual(pick(90, 30, 30), [3001]);
  assert.deepEqual(pick(90, 30, 30, 'ns.Route.ZONE_PREFER = 0'), [3002]);
  // A lower quest across the zone line, within LEVEL_PREFER but worth less per minute: it no longer pulls the plan out.
  assert.deepEqual(pick(85, 30, 29), [3001]);
  assert.deepEqual(pick(85, 30, 29, 'ns.Route.ZONE_PREFER = 0'), [3002]);
  // Half as much again per minute across the line (a level 24 quest here): the plan leaves.
  assert.deepEqual(pick(85, 24, 30), [3002]);
});

// The AI's order and the zones ---------------------------------------------------------------

// Level 30 at the edge of the Barrens where Dustwallow Marsh begins: two
// quests on each side, a few hundred yards apart.
const BORDER = WORLD30 + `
  MAP, POS, ZONE = 1413, { 0.85, 0.9 }, "The Barrens"
  OFFER(3101, "Barrens One", 1413, 88, 93, 30)
  OFFER(3102, "Barrens Two", 1413, 92, 93, 30)
  OFFER(3201, "Marsh One", 1445, 30, 5, 30)
  OFFER(3202, "Marsh Two", 1445, 34, 5, 30)
`;

test('the AI\'s order in the game: changing zones more often than the route\'s own, it is not used, saying so in both languages', () => {
  const run = (locale) => json(`
    local r = PLAN(true)
    local before = KINDS(r)
    local own = {}
    for _, st in ipairs(r.steps) do if st.stop then own[#own + 1] = { kind = st.kind, stop = st.stop } end end
    -- A pick-up in the marsh first, then the route's own order: in and out of the marsh once more.
    local ai = { { kind = "pickup", stop = "p3201" } }
    for _, st in ipairs(own) do if st.stop ~= "p3201" then ai[#ai + 1] = st end end
    r.ai = { state = "asking", id = "ai1" }
    ns.Route:OnResult({ id = "ai1", ok = true, model = "Test AI", data = { steps = ai } })
    local d = ns.Route:Diagnostics()
    local a = { same = KINDS(r) == before, source = r.source, state = r.ai.state, zones = r.aiZones, rates = r.aiRates, travel = r.aiTravel,
      dropped = r.dropped, notes = ns.RouteUI:ViewData().leftOut or "", diag = d.aiZoneChanges, zonePath = d.zonePath, zoneChanges = d.zoneChanges }
    -- The app said so already (its own check, with its own counts).
    r.ai = { state = "asking", id = "ai2" }
    ns.Route:OnResult({ id = "ai2", ok = true, model = "Test AI", data = { steps = own,
      xpRates = { ai = 111, own = 222, keptLocal = true, why = "zones" }, zoneChanges = { ai = 4, own = 1 } } })
    a.app = { zones = r.aiZones, travel = r.aiTravel.refused or false, text = ns.Route.AIZonesText(r) }
    -- The route's own order, given back: used.
    r.ai = { state = "asking", id = "ai3" }
    ns.Route:OnResult({ id = "ai3", ok = true, model = "Test AI", data = { steps = own } })
    a.fair = { source = r.source, zones = r.aiZones, text = ns.Route.AIZonesText(r) or false, diag = ns.Route:Diagnostics().aiZoneChanges }
    RESULT = ns.Json.Encode(a)`, { LOCALE: locale }, BORDER);
  const en = run('enUS');
  assert.equal(en.same, true);
  assert.equal(en.source, 'local');
  assert.equal(en.state, 'done');
  assert.deepEqual(en.zones, { ai: 3, own: 1, refused: true });
  // For its zones (checked first), not its travel: no other refusal said.
  assert.equal(en.travel.refused, undefined);
  assert.ok(en.rates.ai <= en.rates.own, JSON.stringify(en.rates));
  assert.deepEqual(en.dropped, { 'addon: AI order changed zones more often, route\'s kept': 1 });
  assert.match(en.notes, /The AI's order changed zones more often \(3 times, the route's own 1\): the route's own order is used\./);
  assert.equal(en.diag, 'AI 3, route\'s own 1: route\'s own used');
  assert.equal(en.zonePath, 'The Barrens > Dustwallow Marsh');
  assert.equal(en.zoneChanges, 1);
  assert.deepEqual(en.app, { zones: { ai: 4, own: 1, refused: true }, travel: false,
    text: 'The AI\'s order changed zones more often (4 times, the route\'s own 1): the route\'s own order is used.' });
  assert.equal(en.fair.source, 'ai');
  assert.deepEqual(en.fair.zones, { ai: 1, own: 1 });
  assert.equal(en.fair.text, false);
  assert.equal(en.fair.diag, 'AI 1, route\'s own 1');
  const es = run('esES');
  assert.match(es.notes, /El orden de la IA cambiaba de zona más veces \(3 veces, el de la ruta 1\): se usa el orden de la ruta\./);
});

// The app's side: two quests on each side of a zone line, close together.
const TRAVEL = {
  yardsPerSecond: 7, flightYardsPerSecond: 30, flightFixedMinutes: 1, roadFactor: 1.2, flyMinYards: 1500, flyCut: 1 / 3,
  flyCutSameZone: 0.5, hearthMinutes: 1, unplacedMinutes: 5, zoneChangeMinutes: 2, flightBend: 1.36,
};
const BORDER_PLAN = (far = 0) => {
  const at = (zone, wx) => ({ zone, c: 1, wx, wy: 0 });
  const quest = (q, wx, zone) => [
    { id: `p${q}`, kind: 'pickup', quest: q, title: `Q${q}`, xp: 2000, minutes: 0.5, ...at(zone, wx) },
    { id: `t${q}`, kind: 'turnin', quest: q, title: `Q${q}`, xp: 2000, minutes: 6, ...at(zone, wx + 10) },
  ];
  const stops = [...quest(1, 100, 'The Barrens'), ...quest(2, 120, 'The Barrens'),
    ...quest(3, 160 + far, 'Dustwallow Marsh'), ...quest(4, 180 + far, 'Dustwallow Marsh')];
  return {
    at: at('The Barrens', 0), stops, flights: [], horizonMinutes: 120, travel: TRAVEL,
    localOrder: stops.map((s) => ({ kind: s.kind, stop: s.id })),
  };
};
const order = (r) => r.steps.map((s) => s.stop || s.kind).join(',');
const steps = (ids) => ids.map((stop) => ({ stop }));

test('the AI\'s order in the app: changing zones more often than the addon\'s own, the addon\'s own goes back, marked "zones"', () => {
  const plan = BORDER_PLAN();
  const bounce = checkPlan({ steps: steps(['p1', 't1', 'p3', 'p2', 't2', 't3', 'p4', 't4']) }, plan);
  assert.deepEqual(bounce.zoneChanges, { ai: 3, own: 1 });
  assert.equal(bounce.xpRates.keptLocal, true);
  assert.equal(bounce.xpRates.why, 'zones');
  assert.ok(bounce.dropped.some((d) => d.why === 'AI order changed zones more often: the route\'s own kept'));
  assert.equal(order(bounce), 'p1,t1,p2,t2,p3,t3,p4,t4');
  // Another order within each zone: used.
  const fair = checkPlan({ steps: steps(['p2', 'p1', 't1', 't2', 'p4', 'p3', 't3', 't4']) }, plan);
  assert.deepEqual(fair.zoneChanges, { ai: 1, own: 1 });
  assert.equal(fair.xpRates.keptLocal, undefined);
  assert.equal(order(fair), 'p2,p1,t1,t2,p4,p3,t3,t4');
  // Far more travel too (the marsh 3,000 yd away): the zones are said, checked first.
  const far = checkPlan({ steps: steps(['p1', 't1', 'p3', 'p2', 't2', 't3', 'p4', 't4']) }, BORDER_PLAN(3000));
  assert.equal(far.xpRates.why, 'zones');
  assert.ok(far.travelMinutes.ai > far.travelMinutes.own + 2, JSON.stringify(far.travelMinutes));
  assert.ok(!far.dropped.some((d) => /travels more/.test(d.why)));
  // The AI is told.
  assert.match(buildRouteSystem('en'), /when it changes zones more often than "localOrder"/);
  assert.match(buildRouteSystem('en'), /"flightTimes", when given: \[from id, to id, minutes\]/);
});

test('the app\'s time model: a flight\'s minutes from "flightTimes", else the straight line x "flightBend"; "zoneChangeMinutes" into another zone', () => {
  const flights = new Map([[1, { id: 1, c: 1, wx: 0, wy: 0 }], [2, { id: 2, c: 1, wx: 9000, wy: 0 }]]);
  const a = { zone: 'Ashenvale', c: 1, wx: 100, wy: 0 };
  const b = { zone: 'The Barrens', c: 1, wx: 9100, wy: 0 };
  const walk = 200 * 1.2 / 7 / 60;
  const cross = { crossings: new Map() };
  const tr = travelModel({ travel: { ...TRAVEL, flightTimes: [[1, 2, 7.5], [2, 1, 8], ['x', 2, 1]] } });
  assert.equal(tr.flightTimes.size, 2);
  assert.ok(Math.abs(legMinutes(a, b, flights, tr, cross) - (walk + 7.5 + 1 + 2)) < 1e-9);
  assert.ok(Math.abs(legMinutes(b, a, flights, tr, cross) - (walk + 8 + 1 + 2)) < 1e-9);
  // No minutes for the flight: the straight line x flightBend.
  const bent = travelModel({ travel: TRAVEL });
  assert.ok(Math.abs(legMinutes(a, b, flights, bent, cross) - (walk + 9000 * 1.36 / 30 / 60 + 1 + 2)) < 1e-9);
  // On the ground within one zone: no zone change.
  const near = { zone: 'Ashenvale', c: 1, wx: 800, wy: 0 };
  assert.ok(Math.abs(legMinutes(a, near, flights, tr, cross) - 700 * 1.2 / 7 / 60) < 1e-9);
  // An addon that sends neither (older): the straight line, no zone change.
  const { zoneChangeMinutes, flightBend, ...oldTravel } = TRAVEL;
  const old = travelModel({ travel: oldTravel });
  assert.deepEqual([old.zoneChangeMinutes, old.flightBend, old.flightTimes.size], [0, 1, 0]);
  assert.ok(Math.abs(legMinutes(a, b, flights, old, cross) - (walk + 9000 / 30 / 60 + 1)) < 1e-9);
});

test('the app\'s time model agrees with the addon\'s, leg by leg: the flight by its path ("flightTimes"), the zone change', () => {
  const out = json(HUB_FLIGHTS + `
    local r = PLAN(true)
    local ctx = ns.Route.TimeContext(r.flights, r.speed, r.hearth, r.crossings or {})
    local legs, pos = {}, r.at
    for _, id in ipairs(r.localOrder) do
      local s = r.stops[id]
      legs[#legs + 1] = { id, math.floor(ns.Route.LegMinutes(ctx, pos, s) * 1000 + 0.5) }
      pos = s
    end
    RESULT = ns.Json.Encode({ payload = ns.Route:Payload(r), legs = legs, kinds = KINDS(r) })`, {}, HUB_NETWORK + HUBS);
  assert.match(out.kinds, /fly:1>5/);
  const plan = out.payload;
  // The flights between the flight points the route weighs (the FLIGHT_CANDIDATES known ones nearest the character
  // and each stop: Splintertree Post, the Crossroads, Camp Taurajo, Gadgetzan), each way.
  // (Each leg after the first FLIGHT_CHAIN_SAVING less: 12.2 min, and 12.3 the other way, whose last leg is the longer one.)
  assert.equal(plan.travel.flightCandidates, 3);
  assert.deepEqual(plan.travel.flightTimes, [[1, 2, 4.4], [1, 5, 12.2], [1, 6, 7.7], [2, 1, 4.4], [2, 5, 8.2], [2, 6, 3.7],
    [5, 1, 12.3], [5, 2, 8.3], [5, 6, 5], [6, 1, 7.7], [6, 2, 3.7], [6, 5, 5]]);
  assert.equal(plan.travel.zoneChangeMinutes, 2);
  assert.equal(plan.travel.flightBend, 1.36);
  const tr = travelModel(plan);
  const stops = new Map(plan.stops.map((s) => [s.id, s]));
  const flights = new Map(plan.flights.map((f) => [Number(f.id), f]));
  const cross = { crossings: new Map() };
  let pos = plan.at;
  let flown = false;
  for (const [id, addon] of out.legs) {
    const s = stops.get(id);
    const app = legMinutes(pos, s, flights, tr, cross) * 1000;
    // Within 0.06 min: the flight's minutes go to the app with one decimal.
    assert.ok(Math.abs(app - addon) <= 60, `${id}: addon ${addon / 1000}, app ${(app / 1000).toFixed(3)}`);
    if (pos.zone !== s.zone) {
      flown = true;
      // Without the path's minutes the app would be 2.2 min off.
      const straight = legMinutes(pos, s, flights, { ...tr, flightTimes: new Map() }, cross) * 1000;
      assert.ok(straight - addon > 1000, `${id}: ${straight}`);
    }
    pos = s;
  }
  assert.equal(flown, true);
});

test('the request: "flightTimes" stays out of what the AI is shown past FLIGHT_TIMES_SHOWN, and the check still prices by them', () => {
  assert.equal(FLIGHT_TIMES_SHOWN, 110);
  const plan = BORDER_PLAN();
  plan.travel = { ...TRAVEL, flightTimes: [[1, 5, 13.1], [5, 1, 13.1]] };
  assert.match(buildRouteMessage(plan), /"flightTimes":\[\[1,5,13\.1\],\[5,1,13\.1\]\]/);
  const many = Array.from({ length: 111 }, (_, i) => [1, 100 + i, 5]);
  plan.travel = { ...TRAVEL, flightTimes: many };
  const message = buildRouteMessage(plan);
  assert.doesNotMatch(message, /flightTimes/);
  assert.match(message, /"zoneChangeMinutes":2/);
  // The plan itself keeps them: the check reads them from there.
  assert.equal(plan.travel.flightTimes.length, 111);
  assert.equal(travelModel(plan).flightTimes.get('1>150'), 5);
});

// Measuring the model (/ia datos) --------------------------------------------------------------

test('/ia datos: the flight data, the flights flown against the model (by the events or the tick; a stun is not a flight), the last 10 kept', () => {
  const out = json(`
    UnitOnTaxi = function() return ONTAXI end
    local d0 = ns.Route:Diagnostics()
    -- Splintertree Post to the Crossroads, 290 s.
    GO(1440, 0.7, 0.6)
    ONTAXI = true
    FIRE("PLAYER_CONTROL_LOST")
    NOW = NOW + 290
    GO(1413, 0.5, 0.3)
    ONTAXI = false
    FIRE("PLAYER_CONTROL_GAINED")
    -- A stun: control lost and back, never on a taxi.
    FIRE("PLAYER_CONTROL_LOST")
    NOW = NOW + 5
    FIRE("PLAYER_CONTROL_GAINED")
    -- Back, on the taxi a moment after control is lost; landed without the event (the tick sees it).
    FIRE("PLAYER_CONTROL_LOST")
    ONTAXI = true
    RUN_FRAMES(70)
    NOW = NOW + 200
    GO(1440, 0.7, 0.6)
    ONTAXI = false
    RUN_FRAMES(70)
    local d = ns.Route:Diagnostics()
    local a = { data0 = d0.flightData, flown0 = d0.flightsFlown or false, data = d.flightData, flown = d.flightsFlown }
    -- Twelve more: the last ten kept.
    for i = 1, 12 do
      ONTAXI = true
      FIRE("PLAYER_CONTROL_LOST")
      NOW = NOW + i
      ONTAXI = false
      FIRE("PLAYER_CONTROL_GAINED")
    end
    local kept = ns.Core:CharData().flightsFlown
    a.kept = { #kept, kept[1].real, kept[10].real }
    -- No flight data loaded.
    ns.FlightData = nil
    a.none = ns.Route:Diagnostics().flightData
    RESULT = ns.Json.Encode(a)`, {}, `
    FLIGHT_DATA = { build = "test-2", nodes = { [1] = { c = 1, f = 1 }, [2] = { c = 1, f = 1 } }, paths = { { 1, 2, 8000, 0 }, { 2, 1, 8000, 0 } } }
  `);
  assert.equal(out.data0, 'build test-2, 2 of 3 known flight points in the data');
  assert.equal(out.flown0, false);
  assert.equal(out.flown.length, 2);
  // 8,000 yd at 30 yd/s: 267 s by the model, the flight master's fixed minute left out.
  assert.equal(out.flown[0], 'Splintertree Post -> Crossroads: 290 s real, 267 s path');
  // (65 s quicker than the model, more than 15% and 30 s: that pair is learned from then on.)
  assert.match(out.flown[1], /^Crossroads -> Splintertree Post: 20\d s real, 267 s path, learned$/);
  // Twelve more (taking off and landing at the same place, so no prediction): the 3rd to the 12th kept.
  assert.deepEqual(out.kept, [10, 3, 12]);
  assert.equal(out.none, 'none loaded, 3 known flight points');
});

test('/ia datos: the zones the plan goes through, and the pace of the steps checked off against the model (a break is not timed)', () => {
  const out = json(HUB_FLIGHTS + `
    local r = PLAN(true)
    local d0 = ns.Route:Diagnostics()
    local t0 = r.plannedAt
    local idx = {}
    for i, st in ipairs(r.steps) do if st.stop then idx[#idx + 1] = i end end
    -- Done 1, 4 and 6 minutes after the plan, the fourth after an hour's break; one done when the plan was made (not timed).
    local at = { 60, 240, 360, 360 + 3600, 0 }
    for k = 1, 5 do local st = r.steps[idx[k]]; st.state, st.doneAt = "done", t0 + at[k] end
    local d = ns.Route:Diagnostics()
    RESULT = ns.Json.Encode({ zonePath = d.zonePath, zoneChanges = d.zoneChanges, pace0 = d0.pace, steps0 = d0.paceSteps or false,
      pace = d.pace, paceSteps = d.paceSteps, first = { r.steps[idx[2]].stop, r.stops[r.steps[idx[2]].stop].title } })`, {}, HUB_NETWORK + HUBS);
  assert.equal(out.zonePath, 'Ashenvale > Tanaris');
  assert.equal(out.zoneChanges, 1);
  assert.equal(out.pace0, 'no steps timed yet, 0 gaps skipped');
  assert.equal(out.steps0, false);
  assert.match(out.pace, /^2 steps timed: real 5 min, model \d+ min \(\d+\.\d\dx\), 1 gap skipped$/);
  assert.equal(out.paceSteps.length, 2);
  // Each with how the model takes its leg: both within Ashenvale, on the ground.
  assert.match(out.paceSteps[0], new RegExp(`^${out.first[0]} ${out.first[1]}: real 3\\.0 min, model \\d+\\.\\d min, ground$`));
  assert.match(out.paceSteps[1], /: real 2\.0 min, model \d+\.\d min, ground$/);
});
