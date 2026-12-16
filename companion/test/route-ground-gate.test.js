// The quest route's gates on the ground (Route.GROUND_GATES, Route.lua): a
// crossing of the ground data whose note names Timbermaw Hold is closed while
// the character is below Unfriendly with Timbermaw Hold (its furbolgs attack
// on sight), by the game's standing, else the faction's base for the race and
// class (QuestHelp.Standing), read again at each plan and re-sort. Closed is
// no way through, in the addon's ground graph and in what the app's check is
// sent. A zone it parts from where the plan starts, with no known flight
// point on its side, is out of reach: its quests are left out whole (pick-up,
// work and hand-in, those in the log too), with why.
import test from 'node:test';
import assert from 'node:assert/strict';
import { runLua } from './helpers.js';
import { groundYards, travelModel, buildRouteSystem, addMissingFlights } from '../src/route.js';
import { BOOT, ROUTE_FILES, ROUTE_PRELUDE } from './route-game.js';

const lua = (script, globals = {}, before = '') => runLua(before + BOOT + script, globals, ROUTE_FILES, ROUTE_PRELUDE);
const json = (script, globals, before) => JSON.parse(lua(script, globals, before));

// The game's data ------------------------------------------------------------------------------

test('the real ground data: its crossings through the Timbermaw Hold tunnel, and only those, are gated by Timbermaw Hold, closed below Unfriendly', () => {
  const out = json(`
    local gated, notes = {}, {}
    for _, c in ipairs(REAL.crossings) do
      local text = ns.Route.GateOf(c[7])
      if text then gated[#gated + 1] = { c[1], c[4], text, c[7] } end
      if c[7] then notes[#notes + 1] = c[7] end
    end
    RESULT = ns.Json.Encode({ gated = gated, notes = #notes, gate = ns.Route.GROUND_GATES["Timbermaw Hold"],
      unfriendly = ns.QuestHelp.StandingOf(ns.Route.GROUND_GATES["Timbermaw Hold"].need) })`, {}, 'REAL = ns.GroundData\n');
  // Felwood to Winterspring, Felwood to Moonglade, and Winterspring to Moonglade: the tunnel's three ways.
  assert.deepEqual(out.gated, [
    [1448, 1452, 'Timbermaw Hold', 'via Timbermaw Hold tunnel'],
    [1448, 1450, 'Timbermaw Hold', 'via Timbermaw Hold tunnel'],
    [1452, 1450, 'Timbermaw Hold', 'via Timbermaw Hold tunnel'],
  ]);
  assert.equal(out.notes, 17, 'the other notes name no gate');
  assert.deepEqual(out.gate, { faction: 576, need: -3000, name: 'Timbermaw Hold tunnel' });
  assert.equal(out.unfriendly, 3);
});

// Mapzeroth's data with every map placed (the stand-in places only its own):
// a 4,000-yard square for each, by its id, on its continent (as
// route-ground.test.js places them); each zone named "Zone <id>".
const PLACE_ALL = `
  ns.GroundData = REAL
  local KALIMDOR = {}
  for _, id in ipairs({ 1411, 1412, 1413, 1438, 1439, 1440, 1441, 1442, 1443, 1444, 1445, 1446, 1447, 1448, 1449, 1450, 1451, 1452,
    1454, 1456, 1457, 2482, 2652 }) do KALIMDOR[id] = true end
  C_Map.GetWorldPosFromMapPos = function(map, v)
    if map == 1414 then return 1, CreateVector2D(-10000 + v.x * 40000, -10000 + v.y * 40000) end
    local k = map % 2000
    return KALIMDOR[map] and 1 or 0, CreateVector2D((k % 7) * 4000 - 14000 + v.x * 4000, (math.floor(k / 7) % 9) * 4000 - 18000 + v.y * 4000)
  end
  function ZONE_AT(id)
    MAPS[id] = { name = "Zone " .. id, mapType = 3, parentMapID = KALIMDOR[id] and 1414 or 1415 }
    local c, v = C_Map.GetWorldPosFromMapPos(id, CreateVector2D(0.5, 0.5))
    return { c = c, wx = math.floor(v.x + 0.5), wy = math.floor(v.y + 0.5), zone = "Zone " .. id, map = id }
  end
  function CUT(from, flights, crossings)
    local cut = ns.Route.OutOfReach(ns.Route.Ground(), from, flights, crossings)
    if not cut then return false end
    local ids = {}
    for z, e in pairs(cut) do ids[#ids + 1] = z .. ":" .. table.concat(e.gates, ",") end
    table.sort(ids)
    return ids
  end
  REP = {}
  C_Reputation = { GetFactionDataByID = function(id)
    if REP[id] == nil then return nil end
    local level = 1
    for i, min in ipairs({ -42000, -6000, -3000, 0, 3000, 9000, 21000, 42000 }) do if REP[id] >= min then level = i end end
    return { factionID = id, name = "Timbermaw Hold", currentStanding = REP[id], reaction = level }
  end }
`;

test('the real ground data at Hostile: from Felwood, Winterspring, Moonglade and Mount Hyjal are out of reach; Everlook known reaches Winterspring and Mount Hyjal, not Moonglade; from the other continent by the zeppelin the same; Unfriendly opens them', () => {
  const out = json(PLACE_ALL + `
    local felwood, winterspring, durotar, tirisfal = ZONE_AT(1448), ZONE_AT(1452), ZONE_AT(1411), ZONE_AT(1420)
    local a = {}
    -- The owner's standing: 2,955 into Hostile (-3,045).
    REP[576] = -3045
    ns.Route.ReadGates()
    local g = ns.Route.Ground()
    a.closed = #g.closed
    a.felwood = CUT(felwood, {}, {})
    local everlook = ZONE_AT(1452)
    everlook.id = 52
    a.everlook = CUT(felwood, { everlook }, {})
    -- In the Eastern Kingdoms (Tirisfal), the zeppelin to Durotar.
    a.zeppelin = CUT(tirisfal, {}, { { from = tirisfal, to = durotar } })
    a.noZeppelin = CUT(tirisfal, {}, {})
    -- Never met: the faction's base for the Undead, -3,500 (Hostile).
    REP[576] = nil
    ns.Route.ReadGates()
    a.base = CUT(felwood, {}, {})
    a.baseState = ns.Route.gateState["Timbermaw Hold"]
    REP[576] = -3000
    ns.Route.ReadGates()
    a.unfriendly = CUT(felwood, {}, {})
    a.links = { #g.links, #ns.Route.Ground().links }
    RESULT = ns.Json.Encode(a)`, {}, 'REAL = ns.GroundData\n');
  assert.equal(out.closed, 3);
  const all = ['1450:Timbermaw Hold', '1452:Timbermaw Hold', '2482:Timbermaw Hold'];
  assert.deepEqual(out.felwood, all);
  assert.deepEqual(out.everlook, ['1450:Timbermaw Hold'], 'Moonglade is joined to Winterspring only through the tunnel too');
  assert.deepEqual(out.zeppelin, all);
  assert.equal(out.noZeppelin, false, 'nothing on Kalimdor is where a plan in the Eastern Kingdoms starts without a crossing');
  assert.deepEqual(out.base, all);
  assert.deepEqual(out.baseState, { faction: 576, need: -3000, name: 'Timbermaw Hold tunnel', have: -3500, level: 2, base: true, closed: true });
  assert.equal(out.unfriendly, false);
  assert.deepEqual(out.links, [53 + 10, 56 + 10]);
});

// The stand-in's world ----------------------------------------------------------------------------

// The owner's case in small, south of the stand-in's world, zones 4,000 yd
// across: Alpha Vale | Beta Hills (Felwood's part: Nafien outside the
// tunnel) | Gamma Wastes (Winterspring's: Donova Snowden), Epsilon Glade
// (Moonglade's) north of Gamma; Beta, Gamma and Epsilon joined only through
// the Timbermaw Hold tunnel, each to the other two, as in the game's data.
// Delta Isle apart, joined to nothing by the data. Level 54 Horde (Undead)
// in the middle of Alpha Vale, 2,955 into Hostile with Timbermaw Hold
// (-3,045: 45 short of Unfriendly). In the log, complete: It's a Secret to
// Everybody (Donova's) and Nafien's errand. To pick up: Alpha Chores (all in
// Alpha), Letter to Gamma (picked up and done in Alpha, handed in in Gamma),
// Glade Errand (in Epsilon), Delta Chores (on Delta Isle).
const WORLD = `
  MAPS[3001] = { name = "Alpha Vale", mapType = 3, parentMapID = 1414, ox = -10000, oy = 26000 }
  MAPS[3002] = { name = "Beta Hills", mapType = 3, parentMapID = 1414, ox = -6000, oy = 26000 }
  MAPS[3003] = { name = "Gamma Wastes", mapType = 3, parentMapID = 1414, ox = -2000, oy = 26000 }
  MAPS[3004] = { name = "Delta Isle", mapType = 3, parentMapID = 1414, ox = 6000, oy = 26000 }
  MAPS[3007] = { name = "Epsilon Glade", mapType = 3, parentMapID = 1414, ox = -2000, oy = 22000 }
  AREAS[9001], AREAS[9002], AREAS[9003], AREAS[9004], AREAS[9007] = "Alpha Vale", "Beta Hills", "Gamma Wastes", "Delta Isle", "Epsilon Glade"
  AREA_OF[3001], AREA_OF[3002], AREA_OF[3003], AREA_OF[3004], AREA_OF[3007] = 9001, 9002, 9003, 9004, 9007
  -- Alpha | Beta in the middle of their line (-6000, 28000); the tunnel: Beta | Gamma near the north
  -- (-2000, 26400), Beta | Epsilon at their corners (-2000, 26200 and 25800), Gamma | Epsilon (0, 26000).
  GROUND_DATA = { source = "test", gates = {}, factors = { [3001] = 1.5, [3002] = 1.1 },
    crossings = { { 3001, 1, 0.5, 3002, 0, 0.5 }, { 3002, 1, 0.1, 3003, 0, 0.1, "via Timbermaw Hold tunnel" },
      { 3002, 1, 0.05, 3007, 0, 0.95, "via Timbermaw Hold tunnel" }, { 3003, 0.5, 0, 3007, 0.5, 1, "via Timbermaw Hold tunnel" } } }
  for k in pairs(QUESTS) do QUESTS[k] = nil end
  LOG, COMPLETE, NEXT_WAYPOINT, UIMAP, ONMAP, OBJECTIVES = {}, {}, {}, {}, {}, {}
  LEVEL = 54
  MAP, POS, ZONE, SUBZONE = 3001, { 0.5, 0.5 }, "Alpha Vale", ""
  -- A quest to pick up: its giver at (x, y) in the map's zone, its creature a little east, handed back to the giver.
  function OFFER(id, name, map, x, y)
    local area = AREA_OF[map]
    NPCS[40000 + id] = { name = "Giver " .. id, friendlyToFaction = "H", spawns = { [area] = { { x, y } } } }
    NPCS[50000 + id] = { name = "Beast " .. id, spawns = { [area] = { { x + 3, y }, { x + 4, y } } } }
    QUESTS[id] = QUEST_ROW(name, area, 54, 40000 + id, { objectives = { { { 50000 + id } } }, finishedBy = { { 40000 + id } } })
  end
  -- A quest in the log, complete: handed in to its ender at (x, y) in the map's zone, the game's point there too.
  function HAND_IN(id, name, map, x, y)
    NPCS[9000 + id] = { name = "Ender " .. id, friendlyToFaction = "H", spawns = { [AREA_OF[map]] = { { x, y } } } }
    QUESTS[id] = QUEST_ROW(name, AREA_OF[map], 54, 9000 + id, { finishedBy = { { 9000 + id } } })
    LOG[#LOG + 1] = { header = MAPS[map].name }
    LOG[#LOG + 1] = { id = id, title = name, level = 54 }
    COMPLETE[id] = true
    NEXT_WAYPOINT[id] = { map, x / 100, y / 100 }
  end
  HAND_IN(3908, "It's a Secret to Everybody", 3003, 31.3, 45.2)
  HAND_IN(8462, "Nafien's Errand", 3002, 96, 12)
  OFFER(6000, "Alpha Chores", 3001, 40, 40)
  OFFER(6100, "Letter to Gamma", 3001, 45, 60)
  NPCS[9610] = { name = "Gamma Clerk", friendlyToFaction = "H", spawns = { [9003] = { { 40, 50 } } } }
  QUESTS[6100].finishedBy = { { 9610 } }
  OFFER(6200, "Glade Errand", 3007, 50, 60)
  OFFER(6300, "Delta Chores", 3004, 50, 50)
  -- Flight points (not known unless a test says so): Alpha Post, Gamma Post.
  local function node(id, name, map, x, y)
    local m = MAPS[map]
    return { nodeID = id, name = name, position = CreateVector2D((m.ox + x * 4000 + 10000) / 40000, (m.oy + y * 4000 + 10000) / 40000) }
  end
  table.insert(NODES, node(20, "Alpha Post, Alpha Vale", 3001, 0.5, 0.6))
  table.insert(NODES, node(21, "Gamma Post, Gamma Wastes", 3003, 0.3, 0.5))
  -- The game's reputation: Timbermaw Hold (576) at REP[576], the game's words for the standings.
  REP = { [576] = -3045 }
  C_Reputation = { GetFactionDataByID = function(id)
    if REP[id] == nil then return nil end
    local level = 1
    for i, min in ipairs({ -42000, -6000, -3000, 0, 3000, 9000, 21000, 42000 }) do if REP[id] >= min then level = i end end
    return { factionID = id, name = "Timbermaw Hold", currentStanding = REP[id], reaction = level }
  end }
  local words = LOCALE == "esES" and { "Odiado", "Hostil", "Adverso", "Neutral", "Amistoso", "Honorable", "Reverenciado", "Exaltado" }
    or { "Hated", "Hostile", "Unfriendly", "Neutral", "Friendly", "Honored", "Revered", "Exalted" }
  for i, w in ipairs(words) do _G["FACTION_STANDING_LABEL" .. i] = w end
  function PL(map, x, y) return ns.Route.Place(map, x, y) end
  function YD(a, b)
    local y, how = ns.Route.GroundYards(ns.Route.Ground(), a, b)
    return { math.floor(y + 0.5), how }
  end
  function STOPS(r, q)
    local out = {}
    for _, k in ipairs({ "p", "o", "t" }) do if r.stops[k .. q] then out[#out + 1] = k .. q end end
    return table.concat(out, ",")
  end
  function STATE(r)
    return { secret = STOPS(r, 3908), nafien = STOPS(r, 8462), alpha = STOPS(r, 6000), letter = STOPS(r, 6100), glade = STOPS(r, 6200),
      out = r.excluded.outOfReach or 0 }
  end
  -- A leg between two of the plan's places, in the addon, and the places as the app is sent them.
  function LEG(a, b)
    return { addon = YD(a, b), a = { zone = a.zone, c = a.c, wx = a.wx, wy = a.wy }, b = { zone = b.zone, c = b.c, wx = b.wx, wy = b.wy } }
  end
`;

// The app's yards for a leg between two of the plan's places, from what the plan sent.
const appYards = (payload, leg) => Math.round(groundYards(leg.a, leg.b, travelModel(payload)));

test('at Hostile (the owner\'s case): the tunnel is closed; the quests behind it are left out whole, in the log too, with why and a count; Nafien\'s hand-in and the zone the data never joins are not; the app is sent no tunnel crossing', () => {
  const run = (locale) => json(`
    local r = PLAN(true)
    local a = STATE(r)
    a.kinds = KINDS(r)
    a.outOfReach = r.outOfReach
    a.left = ns.Route:ExcludedText(r)
    a.text = ns.Route.OutOfReachText(r)
    a.why = { ns.Route:RouteReason(r, 3908, 0), ns.Route:RouteReason(r, 6100, 0), ns.Route:RouteReason(r, 6200, 0) }
    a.delta = ns.Route:RouteReason(r, 6300, 0) or false
    a.data = ns.Route:Diagnostics().groundData
    a.view = ns.RouteUI:ViewData().leftOut
    a.payload = ns.Route:Payload(r)
    a.leg = LEG(r.stops.t8462, PL(3003, 31.3, 45.2))
    RESULT = ns.Json.Encode(a)`, { LOCALE: locale }, WORLD);
  const out = run('enUS');
  assert.deepEqual([out.secret, out.nafien, out.alpha, out.letter, out.glade, out.out], ['', 't8462', 'p6000,o6000,t6000', '', '', 3]);
  assert.doesNotMatch(out.kinds, /3908|6100|6200/);
  // (Delta Isle, which the data joins to nothing: planned at NO_LINK_FACTOR, as before.)
  assert.match(out.kinds, /travel:Delta Isle,pickup:p6300/);
  assert.deepEqual(out.outOfReach.list, [
    { q: 3908, title: 'It\'s a Secret to Everybody', zone: 'Gamma Wastes', gates: ['Timbermaw Hold'] },
    { q: 6100, title: 'Letter to Gamma', zone: 'Gamma Wastes', gates: ['Timbermaw Hold'] },
    { q: 6200, title: 'Glade Errand', zone: 'Epsilon Glade', gates: ['Timbermaw Hold'] },
  ]);
  assert.deepEqual(out.outOfReach.gates['Timbermaw Hold'], { faction: 576, need: -3000, name: 'Timbermaw Hold tunnel', have: -3045, level: 2, closed: true });
  assert.equal(out.left, 'Left out: 3 out of reach.');
  const why = (zone) => `the only way to ${zone} on the ground is the Timbermaw Hold tunnel, whose guards attack you until you are Unfriendly with Timbermaw Hold (you are Hostile now), and you know no flight point there`;
  assert.equal(out.text, `Out of reach: It's a Secret to Everybody, Letter to Gamma: ${why('Gamma Wastes')}; Glade Errand: ${why('Epsilon Glade')}.`);
  assert.ok(out.view.includes(out.text) && out.view.includes(out.left), out.view);
  assert.deepEqual(out.why, [`out of reach: ${why('Gamma Wastes')}`, `out of reach: ${why('Gamma Wastes')}`, `out of reach: ${why('Epsilon Glade')}`]);
  assert.doesNotMatch(String(out.delta), /out of reach/, 'Delta Isle: never joined by the data, not out of reach');
  assert.equal(out.data, 'test: 4 crossings (4 placed), 0 city gates, 2 zone factors, 0 seen added; '
    + 'Timbermaw Hold tunnel closed: Hostile (-3045, the game\'s), needs Unfriendly (-3000), 3 crossings; '
    + 'out of reach: 3908 It\'s a Secret to Everybody (Gamma Wastes), 6100 Letter to Gamma (Gamma Wastes), 6200 Glade Errand (Epsilon Glade)');
  // The app: the Alpha | Beta crossing only (nothing of the plan's is past the tunnel: Gamma's not even named).
  assert.deepEqual(out.payload.travel.ground.x, [[1, 3001, -6000, 28000, 3002, -6000, 28000, 0, 0]]);
  assert.equal(out.payload.travel.ground.z['Gamma Wastes'], undefined);
  assert.equal(out.payload.excluded.outOfReach, 3);
  assert.equal(out.leg.addon[1], 'none', 'Nafien\'s hand-in to Donova\'s: no way on the ground');
  // In Spanish: the count and why, with the game's words.
  const es = run('esES');
  assert.equal(es.left, 'Fuera de la ruta: 3 inalcanzables.');
  const porque = (zone) => `el único camino por tierra a ${zone} es el túnel de Timbermaw Hold, cuyos guardianes te atacan hasta que estés en Adverso con Timbermaw Hold (ahora estás en Hostil), y no conoces ningún punto de vuelo allí`;
  assert.equal(es.text, `Fuera de alcance: It's a Secret to Everybody, Letter to Gamma: ${porque('Gamma Wastes')}; Glade Errand: ${porque('Epsilon Glade')}.`);
  assert.equal(es.why[0], `out of reach: ${why('Gamma Wastes')}`.replace('Unfriendly', 'Adverso').replace('Hostile', 'Hostil'), 'the diagnostics in English, the game\'s words as it gives them');
});

test('at Unfriendly or better: the tunnel is open; the quests behind it are planned through it as before; the app is sent its crossings and prices the leg alike', () => {
  const run = (rep) => json(`
    REP[576] = ${rep}
    local r = PLAN(true)
    local a = STATE(r)
    a.kinds = KINDS(r)
    a.outOfReach = r.outOfReach or false
    a.left = ns.Route:ExcludedText(r) or false
    a.text = ns.Route.OutOfReachText(r) or false
    a.data = ns.Route:Diagnostics().groundData
    a.payload = ns.Route:Payload(r)
    a.leg = LEG(r.at, r.stops.t3908)
    RESULT = ns.Json.Encode(a)`, {}, WORLD);
  for (const [rep, word] of [[-3000, 'Unfriendly'], [3000, 'Friendly']]) {
    const out = run(rep);
    assert.equal(out.out, 0, word);
    assert.deepEqual([out.outOfReach, out.left, out.text], [false, false, false], word);
    assert.equal(out.secret, 't3908', word);
    assert.equal(out.letter, 'p6100,o6100,t6100', word);
    assert.equal(out.data, `test: 4 crossings (4 placed), 0 city gates, 2 zone factors, 0 seen added; Timbermaw Hold tunnel open: ${word} (${rep}, the game's)`);
    // The app: every crossing, the tunnel's too (walked inside where its sides are apart); the leg through it, alike.
    assert.deepEqual(out.payload.travel.ground.x, [
      [1, 3001, -6000, 28000, 3002, -6000, 28000, 0, 0], [1, 3002, -2000, 26400, 3003, -2000, 26400, 0, 0],
      [1, 3002, -2000, 26200, 3007, -2000, 25800, 460, 0], [1, 3003, 0, 26000, 3007, 0, 26000, 0, 0],
    ], word);
    // From where the plan starts (Alpha) to Donova's hand-in: through the tunnel, in the addon and in the app.
    assert.equal(out.leg.addon[1], 'crossings');
    assert.equal(appYards(out.payload, out.leg), out.leg.addon[0], word);
  }
});

test('at Hostile with a known flight point past the tunnel (Gamma Post): what is on its side is planned by flight; Epsilon, still out of reach; the app is sent no tunnel crossing, prices the leg alike and puts in the same flight', () => {
  const out = json(`
    ns.Core:CharData().flights[1414].known = { { id = 20 }, { id = 21 } }
    local r = PLAN(true)
    local a = STATE(r)
    a.kinds = KINDS(r)
    a.list = r.outOfReach and r.outOfReach.list or false
    -- The stop after each fly step.
    a.landed = {}
    for i, st in ipairs(r.steps) do
      if st.kind == "fly" then
        local nxt = r.steps[i + 1]
        local s = nxt and nxt.stop and r.stops[nxt.stop]
        a.landed[#a.landed + 1] = st.from .. ">" .. st.to .. " " .. tostring(s and s.zone)
      end
    end
    a.payload = ns.Route:Payload(r)
    a.leg = LEG(r.at, r.stops.t3908)
    RESULT = ns.Json.Encode(a)`, {}, WORLD);
  assert.equal(out.secret, 't3908');
  assert.equal(out.letter, 'p6100,o6100,t6100');
  assert.equal(out.glade, '');
  assert.equal(out.out, 1);
  assert.deepEqual(out.list.map((e) => [e.q, e.zone]), [[6200, 'Epsilon Glade']]);
  assert.ok(out.landed.includes('20>21 Gamma Wastes'), `${out.landed} (${out.kinds})`);
  // The app: still no tunnel crossing; from where the plan starts (Alpha) to Donova's hand-in, NO_LINK_FACTOR in both.
  const x = out.payload.travel.ground.x;
  assert.ok(x.every((e) => e[1] === 3001 || e[4] === 3001), JSON.stringify(x));
  assert.equal(out.payload.travel.ground.z['Gamma Wastes'], 3003);
  assert.equal(out.leg.addon[1], 'none');
  assert.equal(appYards(out.payload, out.leg), out.leg.addon[0]);
  // The app's check puts the same flight into the order without it.
  const plan = out.payload;
  const stops = new Map(plan.stops.map((s) => [s.id, s]));
  const flights = new Map(plan.flights.map((f) => [Number(f.id), f]));
  const order = plan.localOrder.map((st) => (st.stop ? { kind: stops.get(st.stop).kind, stop: st.stop } : { ...st }));
  const { steps } = addMissingFlights(order.filter((st) => st.kind !== 'fly'), plan, stops, flights);
  const show = (list) => list.map((st) => st.stop || `${st.kind}${st.from ? `:${st.from}>${st.to}` : ''}`).join(',');
  assert.equal(show(steps), show(order));
});

test('reaching Unfriendly opens the tunnel at the next re-sort (its legs priced through it) and the next plan (the quests behind it back), not before', () => {
  const out = json(`
    local r = PLAN(true)
    local a = { first = STATE(r) }
    local beta, gamma = PL(3002, 96, 12), PL(3003, 31.3, 45.2)
    -- 45 more: Unfriendly.
    REP[576] = -3000
    a.notRead = YD(beta, gamma)
    a.resorted = ns.Route:Resort("out of order")
    a.afterResort = YD(beta, gamma)
    a.stillOut = STATE(r)
    a.data = ns.Route:Diagnostics().groundData
    local r2 = PLAN(true)
    a.next = STATE(r2)
    a.nextOut = r2.outOfReach or false
    -- And back below Unfriendly: closed again at the next plan.
    REP[576] = -3001
    local r3 = PLAN(true)
    a.again = STATE(r3)
    RESULT = ns.Json.Encode(a)`, {}, WORLD);
  assert.deepEqual([out.first.secret, out.first.out], ['', 3]);
  assert.equal(out.notRead[1], 'none', 'read at a plan or a re-sort, not on every leg');
  assert.equal(out.resorted, true);
  assert.equal(out.afterResort[1], 'crossings');
  assert.deepEqual([out.stillOut.secret, out.stillOut.out], ['', 3], 'a re-sort orders the plan\'s own stops: what it left out waits for the next plan');
  assert.match(out.data, /; Timbermaw Hold tunnel open: Unfriendly \(-3000, the game's\); out of reach: 3908 /);
  assert.deepEqual([out.next.secret, out.next.letter, out.next.out, out.nextOut], ['t3908', 'p6100,o6100,t6100', 0, false]);
  assert.deepEqual([out.again.secret, out.again.out], ['', 3]);
});

test('a quest picked up after the plan whose hand-in is out of reach does not join; the plan is out of date, saying why', () => {
  const run = (locale) => json(`
    local r = PLAN(true)
    NPCS[56400] = { name = "Beast 6400", spawns = { [9001] = { { 60, 40 }, { 61, 40 } } } }
    NPCS[9640] = { name = "Gamma Scout", friendlyToFaction = "H", spawns = { [9003] = { { 45, 50 } } } }
    QUESTS[6400] = QUEST_ROW("Word for Gamma", 9001, 54, 46400, { objectives = { { { 56400 } } }, finishedBy = { { 9640 } } })
    UIMAP[6400] = 3001
    ONMAP[3001] = { { questID = 6400, x = 0.6, y = 0.4 } }
    ACCEPT(6400, "Word for Gamma", 54)
    RESULT = ns.Json.Encode({ stops = STOPS(r, 6400), stale = r.stale and r.stale.reason or false, text = ns.Route:StaleText(r) or false })`,
  { LOCALE: locale }, WORLD);
  const out = run('enUS');
  assert.deepEqual([out.stops, out.stale], ['', 'outOfReach']);
  assert.equal(out.text, 'Out of date: you picked up Word for Gamma, which the route leaves out: the only way to Gamma Wastes on the ground is '
    + 'the Timbermaw Hold tunnel, whose guards attack you until you are Unfriendly with Timbermaw Hold (you are Hostile now), and you know no flight point there.');
  assert.match(run('esES').text, /^Desactualizada: recogiste Word for Gamma, que la ruta deja fuera: el único camino por tierra a Gamma Wastes es el túnel de Timbermaw Hold, /);
});

test('a crossing seen in the game between two zones only the tunnel joins is closed with it (it went through the tunnel), and /ia datos says so', () => {
  const out = json(`
    -- Walked twice from Beta to Gamma in the south (-2040 and -1960, 29800), 3,400 yd from the tunnel's crossing.
    local b, g = { c = 1, wx = -2040, wy = 29800, zone = "Beta Hills", map = 3002, x = 99, y = 95 },
      { c = 1, wx = -1960, wy = 29800, zone = "Gamma Wastes", map = 3003, x = 1, y = 95 }
    ns.Route:RecordCrossing(b, 3002, g, 3003)
    ns.Route:RecordCrossing(b, 3002, g, 3003)
    ns.Route.ReadGates()
    local beta, gamma = PL(3002, 90, 95), PL(3003, 10, 95)
    local a = { hostile = YD(beta, gamma), lines = ns.Route.CrossingsSeenLines(), added = ns.Route.Ground().seenAdded }
    REP[576] = -3000
    ns.Route.ReadGates()
    a.unfriendly, a.linesOpen, a.addedOpen = YD(beta, gamma), ns.Route.CrossingsSeenLines(), ns.Route.Ground().seenAdded
    RESULT = ns.Json.Encode(a)`, {}, WORLD);
  assert.equal(out.hostile[1], 'none');
  assert.deepEqual(out.lines, ['Beta Hills -> Gamma Wastes: 3400 yd from the data\'s, closed with the Timbermaw Hold tunnel (maps 3002 > 3003, 80 yd apart, seen 2)']);
  assert.equal(out.added, 0);
  assert.deepEqual(out.unfriendly, [Math.round(360 * 1.1 + 80 * (1.1 + 1.2) / 2 + 360 * 1.2), 'crossings']);
  assert.deepEqual(out.linesOpen, ['Beta Hills -> Gamma Wastes: 3400 yd from the data\'s, added, both ways (maps 3002 > 3003, 80 yd apart, seen 2)']);
  assert.equal(out.addedOpen, 1);
});

test('the AI is told of quests left out as out of reach', () => {
  assert.match(buildRouteSystem('en'), /"outOfReach": quests with a place the character can't reach on the ground now \(behind a pass closed to them, such as the Timbermaw Hold tunnel below Unfriendly/);
});
