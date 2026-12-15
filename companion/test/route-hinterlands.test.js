// The owner's data at Hammerfall (addon 1.24.0): a group's area in a zone
// none of its quests belong to, steering a quest to pick up whole, the
// steer kept by its notes whatever their capitals, a crossing seen once
// between zones the data does not join, and a zone's flight point.
import test from 'node:test';
import assert from 'node:assert/strict';
import { runLua } from './helpers.js';
import { checkPlan } from '../src/route.js';
import { BOOT, ROUTE_FILES, ROUTE_PRELUDE } from './route-game.js';

const lua = (script, globals = {}, before = '') => runLua(before + BOOT + script, globals, ROUTE_FILES, ROUTE_PRELUDE);
const json = (script, globals, before) => JSON.parse(lua(script, globals, before));

test('a group\'s area is where its members work: two log quests whose items drop elsewhere do not pull it (nor its pick-ups\' work) into their zone', () => {
  const out = json(`
    local P = ns.Route.Place
    local here = P(1413, 50, 50)
    -- Five quests to pick up at Revantusk (Ashenvale here), all killing owlbeasts there.
    local owl = { k = "n7001", n = "Savage Owlbeast" }
    local stops, needs = {}, {}
    for i = 1, 5 do
      local q = 7827 + i
      local s = P(1440, 77, 80)
      s.id, s.kind, s.q, s.title = "p" .. q, "pickup", q, "Revantusk " .. i
      stops[#stops + 1] = s
      needs[q] = { t = { owl }, a = { P(1440, 60 + i, 70) }, keys = { n7001 = true }, fin = { name = "Elder", at = { zone = "Ashenvale", x = 77, y = 80 } } }
    end
    -- One of them also has an area in the Barrens (its targets in two zones).
    table.insert(needs[7829].a, 1, P(1413, 52, 40))
    -- Two quests in the log with no place of their own (their objective where their
    -- targets are): items many creatures drop, most of them in the Barrens.
    for _, e in ipairs({ { 3123, "Testing the Vessel", "Wildkin Muisek" }, { 6610, "Clamlette Surprise", "Giant Egg" } }) do
      local o = P(1413, 67, 29)
      o.id, o.kind, o.q, o.title, o.fromTargets = "o" .. e[1], "objective", e[1], e[2], true
      stops[#stops + 1] = o
      needs[e[1]] = { t = { { k = "i" .. e[1], n = e[3], via = { "n7001", "n7002" } } }, a = { P(1413, 67, 29), P(1413, 70, 35) },
        keys = { ["i" .. e[1]] = true, n7001 = true, n7002 = true } }
    end
    local groups, share = ns.Route.FindGroups(stops, needs, here, {})
    local g = groups[1]
    local applied = ns.Route.ApplyGroups(stops, groups, needs, share)
    local objectives = {}
    for _, s in ipairs(applied) do if s.kind == "objective" and s.forPickup then objectives[s.id] = s.zone end end
    RESULT = ns.Json.Encode({ n = #groups, quests = g.quests, zone = g.zone, area = { g.area.zone, g.area.x, g.area.y }, objectives = objectives,
      names = g.names })`);
  assert.equal(out.n, 1);
  assert.deepEqual(out.quests, [3123, 6610, 7828, 7829, 7830, 7831, 7832]);
  assert.equal(out.zone, 'Ashenvale', 'five of seven work there');
  assert.equal(out.area[0], 'Ashenvale');
  // Every pick-up's work in Ashenvale, the one with an area in the Barrens too.
  assert.deepEqual(out.objectives, { o7828: 'Ashenvale', o7829: 'Ashenvale', o7830: 'Ashenvale', o7831: 'Ashenvale', o7832: 'Ashenvale' });
});

// A quest to pick up in Ashenvale, by the character, whose creatures and
// hand-in are in the Barrens; and one wholly in Ashenvale.
const SPLIT = `
  for k in pairs(QUESTS) do QUESTS[k] = nil end
  LOG, COMPLETE, NEXT_WAYPOINT, UIMAP, ONMAP, OBJECTIVES = {}, {}, {}, {}, {}, {}
  LEVEL = 30
  MAP, POS, ZONE, SUBZONE = 1440, { 0.5, 0.5 }, "Ashenvale", ""
  NPCS[41001] = { name = "Giver", friendlyToFaction = "H", spawns = { [331] = { { 52, 50 } } } }
  NPCS[51001] = { name = "Barrens Beast", spawns = { [17] = { { 50, 20 }, { 51, 20 } } } }
  NPCS[61001] = { name = "Barrens Ender", friendlyToFaction = "H", spawns = { [17] = { { 50, 22 } } } }
  QUESTS[1001] = QUEST_ROW("Across The Border", 17, 30, 41001, { objectives = { { { 51001 } } }, finishedBy = { { 61001 } } })
  NPCS[41002] = { name = "Home Giver", friendlyToFaction = "H", spawns = { [331] = { { 54, 50 } } } }
  NPCS[51002] = { name = "Home Beast", spawns = { [331] = { { 57, 50 }, { 58, 50 } } } }
  QUESTS[1002] = QUEST_ROW("At Home", 331, 30, 41002, { objectives = { { { 51002 } } }, finishedBy = { { 41002 } } })
`;

test('steering leaves a quest to pick up whole: its pick-up goes with its work in the plan it is first applied to, in the AI\'s order and in the app\'s check', () => {
  const out = json(`
    ns.Route:SetNotes("Avoid the Barrens.")
    local r = PLAN(true)
    local a = { before = KINDS(r), payload = ns.Route:Payload(r) }
    -- The AI keeps the pick-up and drops its work.
    local steps = { { kind = "pickup", stop = "p1001" }, { kind = "pickup", stop = "p1002" }, { kind = "objective", stop = "o1002" }, { kind = "turnin", stop = "t1002" } }
    a.answer = steps
    r.ai = { state = "asking", id = "ai1" }
    ns.Route:OnResult({ id = "ai1", ok = true, model = "Test AI", data = { steps = steps, steer = { avoidZones = { "The Barrens" } } } })
    a.after, a.dropped, a.p = KINDS(r), r.dropped, r.stops.p1001 ~= nil
    RESULT = ns.Json.Encode(a)`, {}, SPLIT);
  assert.match(out.before, /pickup:p1001/);
  assert.match(out.before, /objective:o1001/);
  assert.equal(out.p, false, 'the pick-up left with its work');
  assert.doesNotMatch(out.after, /1001/);
  assert.equal(out.dropped['addon: left out by the steering'], 1);
  // The app: the same answer against the request made before the steer was known.
  const app = checkPlan({ steps: out.answer, steer: { avoidZones: ['The Barrens'] } }, out.payload);
  assert.ok(!app.steps.some((st) => /1001$/.test(st.stop || '')), JSON.stringify(app.steps));
  assert.deepEqual(app.dropped.find((d) => d.why === 'left out by the steering'), { why: 'left out by the steering', n: 1 });
});

test('the steer is kept by its notes whatever their capitals, spaces or closing punctuation; the exact text is shown', () => {
  const out = json(`
    ns.Route:SetNotes("Avoid blasted lands.")
    local r = PLAN(true)
    r.ai = { state = "asking", id = "ai1" }
    ns.Route:OnResult({ id = "ai1", ok = true, model = "Test AI", data = { steps = {}, steer = { avoidZones = { "The Barrens" }, applied = "Avoiding the Barrens." } } })
    -- The player only fixes the capitals.
    ns.Route:SetNotes("Avoid  Blasted Lands")
    local a = { view = ns.RouteUI:ViewData().steer, key = { ns.Route.NotesKey("Avoid blasted lands."), ns.Route.NotesKey("  AVOID Blasted   Lands !") } }
    local r2 = PLAN(true)
    a.steer = r2.steer and r2.steer.avoidZones or false
    a.notes = ns.Route:Payload(r2).playerNotes
    a.other = ns.Route:SteerFor("Avoid Blasted Lands and Tanaris") or false
    RESULT = ns.Json.Encode(a)`, {}, SPLIT);
  assert.deepEqual(out.key, ['avoid blasted lands', 'avoid blasted lands']);
  assert.equal(out.view, 'Steering: Avoiding the Barrens.', 'no "changed" note: the same notes');
  assert.deepEqual(out.steer, ['The Barrens'], 'the next plan uses the steer without asking again');
  assert.equal(out.notes, 'Avoid Blasted Lands', 'the text as the player wrote it last');
  assert.equal(out.other, false);
});

// Alpha | Beta | Gamma joined by the data, Epsilon next to Gamma but joined to nothing.
const ROW = `
  MAPS[3001] = { name = "Alpha Vale", mapType = 3, parentMapID = 1414, ox = -10000, oy = 26000 }
  MAPS[3002] = { name = "Beta Hills", mapType = 3, parentMapID = 1414, ox = -6000, oy = 26000 }
  MAPS[3003] = { name = "Gamma Wastes", mapType = 3, parentMapID = 1414, ox = -2000, oy = 26000 }
  MAPS[3007] = { name = "Epsilon Fen", mapType = 3, parentMapID = 1414, ox = 2000, oy = 26000 }
  AREAS[9001], AREAS[9002], AREAS[9003], AREAS[9007] = "Alpha Vale", "Beta Hills", "Gamma Wastes", "Epsilon Fen"
  AREA_OF[3001], AREA_OF[3002], AREA_OF[3003], AREA_OF[3007] = 9001, 9002, 9003, 9007
  GROUND_DATA = { source = "test", gates = {}, factors = { [3001] = 1.5, [3002] = 1.1 },
    crossings = { { 3001, 1, 0.5, 3002, 0, 0.5 }, { 3002, 1, 0.1, 3003, 0, 0.1 } } }
`;

test('a crossing seen between zones the data does not join joins the graph only once seen twice at the same place; one read on a map that is not its zone\'s is dropped', () => {
  const out = json(`
    local function rebuild()
      local copy = {}
      for k, v in pairs(ns.GroundData) do copy[k] = v end
      ns.GroundData = copy
      return ns.Route.Ground()
    end
    local a = {}
    -- Gamma to Epsilon: walked once.
    local gx = { c = 1, wx = 1990, wy = 28000, zone = "Gamma Wastes", map = 3003, x = 99.8, y = 50 }
    local ex = { c = 1, wx = 2010, wy = 28000, zone = "Epsilon Fen", map = 3007, x = 0.2, y = 50 }
    ns.Route:RecordCrossing(gx, 3003, ex, 3007)
    a.once = { rebuild().seenAdded, ns.Route.CrossingsSeenLines() }
    -- Walked again at the same place.
    ns.Route:RecordCrossing(gx, 3003, ex, 3007)
    a.twice = { rebuild().seenAdded, ns.Route.CrossingsSeenLines() }
    -- Saved by an older version: Gamma -> Delta with the second place read on the
    -- continent's map (no zone to check it by) and lying in Gamma, not in Epsilon.
    local list = ns.Core:CharData().crossingsSeen
    list[#list + 1] = { za = 3003, na = "Gamma Wastes", zb = 3007, nb = "Epsilon Fen", c = 1, at = 1, n = 1,
      a = { m = 3003, x = 60, y = 30, wx = 400, wy = 27200 }, b = { m = 1414, x = 30, y = 43, wx = 404, wy = 27200 } }
    a.dropped = ns.Route.PruneSeen()
    a.left = #ns.Core:CharData().crossingsSeen
    a.lines = ns.Route.CrossingsSeenLines()
    RESULT = ns.Json.Encode(a)`, {}, ROW);
  assert.equal(out.once[0], 0, 'seen once: not in the graph');
  assert.deepEqual(out.once[1], ['Gamma Wastes -> Epsilon Fen: not in the data, added once seen twice (maps 3003 > 3007, 20 yd apart, seen 1)']);
  assert.equal(out.twice[0], 1);
  // (Walked, not fallen: both ways.)
  assert.deepEqual(out.twice[1], ['Gamma Wastes -> Epsilon Fen: not in the data, added, both ways (maps 3003 > 3007, 20 yd apart, seen 2)']);
  assert.equal(out.dropped, 1);
  assert.equal(out.left, 1);
  assert.equal(out.lines[1], 'Gamma Wastes -> Epsilon Fen: a place outside its zone\'s map, dropped');
});

test('flights: Undercity to Thorium Point has no direct path in the tables (Horde node 75: 545 s by Kargath); the zone\'s flight point is the nearest; a flight point\'s own name says its zone', () => {
  const out = json(`
    local function ctx(known)
      local k = {}
      for _, id in ipairs(known) do k[id] = true end
      return { known = k, side = 1, from = {} }
    end
    local a = { m = {} }
    for _, set in ipairs({ { 11, 21, 75 }, { 11, 75 }, { 11, 21, 74 } }) do
      local m, how = ns.Route.FlightMinutes({ id = 11, c = 0, wx = 1569, wy = 268 }, { id = set[#set], c = 0, wx = -6555, wy = -1100 }, ctx(set))
      a.m[#a.m + 1] = { m and math.floor(m * 60 + 0.5) or false, how or false }
    end
    a.direct = false
    for _, p in ipairs(ns.FlightData.paths) do
      if (p[1] == 11 and (p[2] == 75 or p[2] == 74)) or (p[2] == 11 and (p[1] == 75 or p[1] == 74)) then a.direct = true end
    end
    a.nodes = { ns.FlightData.nodes[74].f, ns.FlightData.nodes[75].f }
    -- In Stonetalon, far from every known flight point (no flight would help); known
    -- flight points in Ashenvale: one by the zone's quests (the southern edge), and
    -- Splintertree and North Watch far from them (North Watch the last in the list).
    FLIGHT_DATA = nil
    ns.FlightData = nil
    local m = MAPS[1440]
    local function node(id, name, x, y) return { nodeID = id, name = name, position = CreateVector2D((m.ox + x * 4000 + 10000) / 40000, (m.oy + y * 4000 + 10000) / 40000) } end
    table.insert(NODES, node(30, "South Gate, Ashenvale", 0.5, 0.97))
    -- On Ashenvale's map, named for the Barrens: the map's lookup says Ashenvale.
    table.insert(NODES, node(31, "Border Post, The Barrens", 0.2, 0.99))
    table.insert(NODES, node(33, "North Watch, Ashenvale", 0.5, 0.05))
    ns.Core:CharData().flights[1414].known = { { id = 1 }, { id = 2 }, { id = 30 }, { id = 31 }, { id = 33 } }
    GO(1442, 0.5, 0.5)
    local r = PLAN(true)
    for _, z in ipairs(r.outlook) do if z.name == "Ashenvale" then a.flight = z.flight or false end end
    for _, f in ipairs(ns.Route.KnownFlights(ns.Route.Here())) do if f.id == 31 then a.borderZone = f.zone end end
    RESULT = ns.Json.Encode(a)`, {}, `
    FLIGHT_DATA = ns.FlightData
    UnitFactionGroup = function() return "Horde", "Horde" end
    for k in pairs(QUESTS) do QUESTS[k] = nil end
    LOG = {}
    NPCS[41005] = { name = "South Giver", friendlyToFaction = "H", spawns = { [331] = { { 50, 95 } } } }
    NPCS[51005] = { name = "South Beast", spawns = { [331] = { { 52, 95 } } } }
    QUESTS[1005] = QUEST_ROW("South Work", 331, 25, 41005, { objectives = { { { 51005 } } }, finishedBy = { { 41005 } } })
  `);
  assert.deepEqual(out.nodes, [2, 1], '74 Alliance, 75 Horde');
  assert.equal(out.direct, false, 'no direct path between them in the tables');
  // Known Kargath: 551 s by it (16,519 yd, each leg in full). Only the two
  // ends known: the same 551 s, "assumed" through Kargath (the game can't fly
  // through a point the character doesn't know). The Alliance node: no Horde
  // path at all, the straight line x FLIGHT_BEND, 373 s.
  assert.deepEqual(out.m, [[551, 'path'], [551, 'assumed'], [373, 'straight']]);
  assert.equal(out.flight, 'South Gate, Ashenvale', 'the one by the zone\'s quests, not the last one listed');
  assert.equal(out.borderZone, 'The Barrens');
});
