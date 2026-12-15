// The quest route after the owner's first /ia datos on 1.19.0 (Route.lua): the
// current zone's quests in the log are in the plan (no quest waits for a
// lower zone: the waiting rule is retired), a complete quest handed in close
// by is always in the route, a quest to pick up the route makes anyway keeps
// its group, and the diagnostics say what QuestieDB gave.
import test from 'node:test';
import assert from 'node:assert/strict';
import { runLua } from './helpers.js';
import { buildRouteSystem } from '../src/route.js';
import { BOOT, ROUTE_FILES, ROUTE_PRELUDE } from './route-game.js';

const lua = (script, globals = {}, before = '') => runLua(before + BOOT + script, globals, ROUTE_FILES, ROUTE_PRELUDE);
const json = (script, globals, before) => JSON.parse(lua(script, globals, before));

// The owner's case, on the stand-in's maps (4000 yd each): level 47 in Tanaris,
// three quests in the log there at +1, +2 started and +2 not started, 1,500 to
// 2,200 yd away. Feralas by flight (Gadgetzan to Camp Mojache): Zapped Giants
// in the log, two quest givers side by side at the camp. Desolace: slightly
// lower, 16,000 yd away, no flight. Razzeric's Tweaking complete, handed in
// 1,245 yd away in Thousand Needles (a thin zone); Zukk'ash Report and Far
// Tweaking complete, handed in farther. A quest in the log on the other
// continent needs the creatures Testing the Vessel needs.
// The flight from Gadgetzan to Camp Mojache is given a path in the game's data
// (FLIGHT_DATA, read by BOOT) as long as the straight line between them on the
// stand-in's maps, as the game's own path is close to straight: without it the
// flight is priced as the straight line x Route.FLIGHT_BEND, Feralas comes
// within Route.LEVEL_PREFER of Desolace, and Desolace, lower, is taken first.
// Mounted, as the owner was (riding 75, 11 yd/s): on foot (the stand-in's 7
// yd/s) a flight to Feralas and back first is the quicker order by half a
// zone change's minutes.
const OWNER = `
  FLIGHT_DATA = { build = "test", nodes = { [5] = { c = 1, f = 1 }, [9] = { c = 1, f = 1 } }, paths = { { 5, 9, 9635, 0 }, { 9, 5, 9635, 0 } } }
  for k in pairs(QUESTS) do QUESTS[k] = nil end
  LOG, COMPLETE, NEXT_WAYPOINT, UIMAP, ONMAP, OBJECTIVES = {}, {}, {}, {}, {}, {}
  LEVEL = 47
  ns.Route.Speed = function() return 11, 75 end
  MAP, POS, ZONE, SUBZONE = 1446, { 0.2, 0.2 }, "Tanaris", ""
  -- What the quests in the log give at level 47 (the stand-in's own answer is 900 for every quest).
  GetQuestLogRewardXP = function(id) return ({ [10] = 5000, [5863] = 5500, [2605] = 5500, [7003] = 5000 })[id] or 900 end
  local fm = MAPS[1444]
  NODES[#NODES + 1] = { nodeID = 9, name = "Camp Mojache, Feralas",
    position = CreateVector2D((fm.ox + 0.75 * 4000 + 10000) / 40000, (fm.oy + 0.44 * 4000 + 10000) / 40000) }
  function GIVER(id, name, area, x, y) NPCS[id] = { name = name, friendlyToFaction = "H", spawns = { [area] = { { x, y } } } } end
  ADD_QUEST(10, "The Scrimshank Redemption", 1446, 0.50, 0.45, false, 48)
  QUESTS[10].objectives = { {} }
  ADD_QUEST(5863, "The Dunemaul Compound", 1446, 0.55, 0.60, false, 49)
  OBJECTIVES[5863] = {
    { text = "Dunemaul Brute slain: 10/10", numRequired = 10, numFulfilled = 10, finished = true },
    { text = "Dunemaul Enforcer slain: 10/10", numRequired = 10, numFulfilled = 10, finished = true },
    { text = "Gor'marok the Ravager slain: 0/1", numRequired = 1, numFulfilled = 0, finished = false } }
  ADD_QUEST(2605, "The Thirsty Goblin", 1446, 0.35, 0.70, false, 49)
  OBJECTIVES[2605] = { { text = "Thirsty Goblin's drink: 0/1", numRequired = 1, numFulfilled = 0, finished = false } }
  ADD_QUEST(7003, "Zapped Giants", 1444, 0.441, 0.557, false, 48)
  NPCS[8002] = { name = "Sea Giant", spawns = { [357] = { { 44, 55 }, { 45, 56 }, { 44, 56 } } } }
  ITEMS[8201] = { name = "Miniaturization Residue", npcDrops = { 8002 } }
  QUESTS[7003].objectives = { nil, nil, { { 8201 } } }
  ADD_QUEST(1187, "Razzeric's Tweaking", 1441, 0.93, 0.98, true, 41)
  ADD_QUEST(7732, "Zukk'ash Report", 1454, 0.45, 0.60, true, 47)
  ADD_QUEST(1188, "Far Tweaking", 1441, 0.85, 0.90, true, 41)
  ADD_QUEST(9001, "Highland Screechers", 1417, 0.5, 0.5, false, 47)
  NPCS[8001] = { name = "Rogue Vale Screecher", spawns = { [357] = { { 55, 60 }, { 56, 60 } }, [45] = { { 50, 50 } } } }
  QUESTS[9001].objectives = { { { 8001 } } }
  GIVER(8101, "Witch Doctor Uzer'i", 357, 74.4, 43.4)
  GIVER(8102, "Jangdor Swiftstrider", 357, 74.4, 42.9)
  QUESTS[3123] = QUEST_ROW("Testing the Vessel", 357, 47, 8101, { objectives = { { { 8001 } } }, finishedBy = { { 8101 } } })
  QUESTS[7734] = QUEST_ROW("Improved Quality", 357, 48, 8102, { objectives = { { { 8002 } } }, finishedBy = { { 8102 } } })
  -- Needs the same giants, but its giver is in Orgrimmar, which this route does not go to.
  GIVER(8103, "Bounty Master", 1637, 50, 50)
  QUESTS[7735] = QUEST_ROW("Giant Bounty", 1637, 47, 8103, { objectives = { { { 8002 } } } })
  GIVER(8104, "Kreldig", 405, 50, 50)
  for i, l in ipairs({ 45, 46, 46, 47 }) do QUESTS[8300 + i] = QUEST_ROW("Desolace " .. i, 405, l, 8104) end
`;
const FLIGHTS = `
  ns.Core:CharData().flights[1414].known = { { id = 5 }, { id = 9 } }
`;
const IDS = `
  function IDS(r)
    local out = {}
    for _, st in ipairs(r.steps) do if st.stop then out[#out + 1] = st.stop end end
    return out
  end
`;

test('the owner\'s case: the quests in the log here, the hand-in close by and the quest in the log in Feralas are in the route', () => {
  const out = json(FLIGHTS + IDS + `
    local r = PLAN(true)
    local zones = {}
    for _, z in ipairs(r.outlook) do zones[#zones + 1] = { z.name, z.chosen or false, z.why } end
    local blocks = {}
    for _, id in ipairs({ "o10", "o5863", "o2605", "t1187" }) do blocks[id] = r.stops[id] and r.stops[id].block end
    local started = {}
    for _, s in ipairs(ns.Route:Payload(r).stops) do if s.started then started[#started + 1] = s.id end end
    table.sort(started)
    RESULT = ns.Json.Encode({ ids = IDS(r), waiting = r.waiting or false, zones = zones, blocks = blocks, started = started,
      near = r.stops.t1187 and r.stops.t1187.near or false, left = ns.RouteUI:ViewData().leftOut or "" })`, {}, OWNER);
  // The zones in the plan's order, as a view: Tanaris first, then the hand-in close by in Thousand Needles, Feralas by flight.
  assert.deepEqual(out.zones.slice(0, 3), [['Tanaris', true, 'here'], ['Thousand Needles', true, 'lower'], ['Feralas', true, 'higher']]);
  assert.equal(out.waiting, false);
  for (const id of ['o10', 'o5863', 'o2605', 't1187', 'o7003']) assert.ok(out.ids.includes(id), `${id} in ${out.ids.join()}`);
  // The hand-in close by (1,245 yd) comes first, then Tanaris' three quests
  // in the log together (a zone batch), which end by Gadgetzan's flight
  // point: about 5 minutes less than handing it in after the work and riding
  // back to fly (47 minutes against 53).
  assert.equal(out.blocks.t1187, 1);
  assert.equal(Math.min(out.blocks.o10, out.blocks.o5863, out.blocks.o2605), 2);
  assert.equal(out.near, true);
  // Not just pick-ups: the first steps are the hand-in and the work at hand.
  assert.ok(out.ids.slice(0, 4).every((id) => !id.startsWith('p')), out.ids.join());
  // Far Tweaking, handed in 450 yd from Razzeric's Tweaking, gives 900 for
  // 2 minutes there, under the bar of a plan this dense (75% of about 830
  // XP a minute): handed in elsewhere, named with the one out of the plan in one line.
  assert.ok(!out.ids.includes('t1188'));
  assert.match(out.left, /To hand in elsewhere: Zukk'ash Report in Orgrimmar, Far Tweaking in Thousand Needles\./);
  assert.ok(!out.ids.includes('t7732'));
  // The AI is told which quests are started, and not to put those late.
  assert.deepEqual(out.started, ['o5863', 't5863']);
  assert.match(buildRouteSystem('en'), /unless they are "started": finish those where the route already is\./);
});

test('the owner\'s case: a partner on the other continent never links a group; a pick-up the route makes anyway keeps its group', () => {
  const out = json(FLIGHTS + `
    local r = PLAN(true)
    local d = ns.Route:Diagnostics()
    RESULT = ns.Json.Encode({ groups = r.groups or false, notGrouped = d.notGrouped or false, left = ns.RouteUI:ViewData().leftOut or "",
      p3123 = r.stops.p3123 and (r.stops.p3123.group or "none") or false, p7734 = r.stops.p7734 and r.stops.p7734.group or false })`, {}, OWNER);
  // Testing the Vessel shares its creatures only with a quest on the other continent: no group, and not "Not grouped".
  assert.equal(out.p3123, 'none');
  // Improved Quality's giver is 1,300 yd from Zapped Giants' area, but the route goes to the camp anyway.
  assert.equal(out.groups.length, 1);
  assert.deepEqual(out.groups[0].quests, [7003, 7734]);
  assert.equal(out.p7734, 'G1');
  // Only the quest the group alone would pull in, from Orgrimmar, is left out for the detour.
  assert.equal(out.notGrouped.length, 1);
  assert.match(out.notGrouped[0], /^p7735 Giant Bounty: giver \d+ yd out of the way; shares (Sea Giant|Miniaturization Residue) with 7(003|734) [A-Za-z ]+; you to giver \d+ yd, giver to partner \d+ yd, giver to route \d+ yd$/);
  assert.match(out.left, /Not grouped: Giant Bounty \(its quest giver is [\d,]+ yd out of the way\)\./);
  assert.doesNotMatch(out.left, /Testing the Vessel/);
});

test('the owner\'s case: the diagnostics say what QuestieDB gave, the pairs found and the hand-ins', () => {
  const out = json(FLIGHTS + `
    PLAN(true)
    RESULT = ns.Json.Encode(ns.Collect:Snapshot().routeDiagnostics)`, {}, OWNER);
  assert.match(out.needsRead, /^asked \d+, known \d+, objectives table \d+, with targets \d+ \(kill \d+, use 0, collect 1, explore 0, collect with source 1\), with area \d+, item entity yes; escort 0, exploration 0, delivery 0, no place \d+$/);
  assert.ok(out.needsSample.length <= 6);
  assert.equal(out.needsSample[0], 'o10 The Scrimshank Redemption: no targets read (objectives 1=table 2=nil 3=nil 5=nil)');
  assert.ok(out.needsSample.includes('o7003 Zapped Giants: Miniaturization Residue (from Sea Giant) @ Feralas 44,55'), out.needsSample.join('\n'));
  // The types are shown for the first quest without targets only.
  assert.ok(out.needsSample.includes('o5863 The Dunemaul Compound: no targets read'), out.needsSample.join('\n'));
  assert.ok(out.shares.length <= 8);
  assert.ok(out.shares.includes('3123+9001: Rogue Vale Screecher (not linked: 9001 other continent)'), out.shares.join('\n'));
  assert.ok(out.shares.includes('7003+7734: Miniaturization Residue'), out.shares.join('\n'));
  assert.equal(out.handInElsewhere, "2: Zukk'ash Report in Orgrimmar, Far Tweaking in Thousand Needles");
  assert.equal(out.nearHandIns, 't1187');
  assert.equal(out.waitRule, undefined, 'nothing waits');
});

test('no quest waits: with Desolace close by, the not-started +2 quest here is in the plan (the waiting rule is retired)', () => {
  // Desolace's quest giver moved next to Tanaris (a stand-in for a lower zone 2,500 yd away).
  const out = json(FLIGHTS + IDS + `
    local r = PLAN(true)
    local d = ns.Route:Diagnostics()
    RESULT = ns.Json.Encode({ ids = IDS(r), waiting = r.waiting or false, rule = d.waitRule or false, left = ns.RouteUI:ViewData().leftOut or "" })`, {}, OWNER + `
    MAPS[1443].ox, MAPS[1443].oy = 1000, 20000
  `);
  for (const id of ['o10', 'o5863', 'o2605']) assert.ok(out.ids.includes(id), `${id} in ${out.ids.join()}`);
  assert.equal(out.waiting, false);
  assert.equal(out.rule, false);
  assert.doesNotMatch(out.left, /wait/);
});

test('a complete quest handed in close to a stop kept is in the route when it gives experience and its minutes pass the bar; a repeat worth nothing, or one worth too little, is not', () => {
  const out = json(`
    local P = ns.Route.Place
    local here = P(1446, 20, 20)
    local function s(id, kind, map, x, y, extra)
      local p = P(map, x, y)
      p.id, p.kind, p.q, p.title, p.lvl, p.rel, p.xp = id, kind, tonumber(id:sub(2)), id, 45, 0, 1000
      for k, v in pairs(extra or {}) do p[k] = v end
      return p
    end
    -- A pick-up in Feralas worth the trip; complete quests handed in in Desolace (not chosen,
    -- moved here next to Feralas): t2, 1,000 yd from it and worth 1,000; t5, beside t2, worth 5;
    -- t6, beside t2, a repeat worth nothing; t4, 1,697 yd from it; t3 in Thousand Needles, 1,697 yd
    -- from the character.
    MAPS[1443].ox, MAPS[1443].oy = -7000, 15000
    local stops = {
      s("p1", "pickup", 1444, 10, 10, { xp = 10000 }),
      s("t2", "turnin", 1443, 50, 55, { complete = true }),
      s("t3", "turnin", 1441, 90, 90, { complete = true }),
      s("t4", "turnin", 1443, 65, 65, { complete = true }),
      s("t5", "turnin", 1443, 50.5, 55, { complete = true, xp = 5 }),
      s("t6", "turnin", 1443, 51, 55, { complete = true, xp = 0 }),
    }
    local outlook = {
      { name = "Tanaris", here = true, chosen = true, order = 1, mid = 45 },
      { name = "Feralas", chosen = true, order = 2, mid = 45, travel = 2000 },
    }
    local kept = ns.Route.Select(stops, here, { outlook = outlook, level = 45, horizon = 120, minMinutes = 0, floor = 20 })
    local got = {}
    for _, k in ipairs(kept) do got[k.id] = k.block end
    RESULT = ns.Json.Encode({ got = got, d2 = math.floor(ns.Route.Distance(stops[1], stops[2])), d4 = math.floor(ns.Route.Distance(stops[1], stops[4])),
      d3 = math.floor(ns.Route.Distance(here, stops[3])) })`);
  assert.ok(out.d2 <= 1500 && out.d4 > 1500 && out.d3 > 1500, JSON.stringify(out));
  assert.ok(out.got.p1 && out.got.t2, JSON.stringify(out.got));
  assert.equal(out.got.t5, undefined, 'worth 5 for its minutes: under the bar');
  assert.equal(out.got.t6, undefined, 'worth nothing: never by the rule');
});

test('a quest in the log in a zone the route goes to is not held back as "far and worth little" by quest givers side by side', () => {
  // The owner's Zapped Giants: in Feralas, about 2,200 yd from Camp Mojache, where two quest givers
  // stand side by side (each the other's nearest stop, so each looks free to reach). Under the old
  // rule its worth (5000 / 1.3 / (1 + 2200 / 800), about 1,030) was under a quarter of the median
  // (5,360): it waited for the next route, while the pick-ups went in.
  const out = json(`
    local P = ns.Route.Place
    local here = P(1446, 20, 20)
    local function s(id, kind, map, x, y, xp, rel)
      local p = P(map, x, y)
      p.id, p.kind, p.q, p.title, p.lvl, p.rel, p.xp = id, kind, tonumber(id:sub(2)), id, 47 + rel, rel, xp
      return p
    end
    local stops = {
      s("p1", "pickup", 1444, 74.4, 43.4, 5360, 0), s("p2", "pickup", 1444, 74.4, 42.9, 5360, 0),
      s("p3", "pickup", 1443, 50, 50, 5360, 0), s("p4", "pickup", 1443, 50.5, 50, 5360, 0),
      s("o5", "objective", 1444, 20, 50, 5000, 1),
    }
    local outlook = {
      { name = "Tanaris", here = true, chosen = true, order = 1, mid = 47 },
      { name = "Desolace", chosen = true, order = 2, mid = 47, travel = 9000 },
      { name = "Feralas", chosen = true, order = 3, mid = 47, travel = 900 },
    }
    local kept, beyond = ns.Route.Select(stops, here, { outlook = outlook, level = 47 })
    local ids = {}
    for _, k in ipairs(kept) do ids[#ids + 1] = k.id end
    table.sort(ids)
    RESULT = ns.Json.Encode({ ids = ids, later = next(beyond.later) or false, value = stops[5].value })`);
  assert.ok(out.value < 1300, String(out.value));
  assert.deepEqual(out.ids, ['o5', 'p1', 'p2', 'p3', 'p4']);
  assert.equal(out.later, false);
});

test('a partner with no place that can be measured never links a group, and is not why a quest is "not grouped"', () => {
  const out = json(`
    local P = ns.Route.Place
    local here = P(1446, 20, 20)
    local function need(key, name) return { t = { { k = key, n = name } }, a = {}, keys = { [key] = true } } end
    local log = { id = "o1", kind = "objective", q = 1, title = "Somewhere", zone = "A Zone Without A Map" }
    local pick = P(1444, 50, 50)
    pick.id, pick.kind, pick.q, pick.title = "p2", "pickup", 2, "Far Giver"
    local groups, share, left, found = ns.Route.FindGroups({ log, pick }, { [1] = need("n9", "Ghost"), [2] = need("n9", "Ghost") }, here, {})
    RESULT = ns.Json.Encode({ groups = #groups, share = next(share) or false, left = #left, found = found })`);
  assert.equal(out.groups, 0);
  assert.equal(out.share, false);
  assert.equal(out.left, 0);
  assert.deepEqual(out.found, [{ a: 1, b: 2, what: 'Ghost', unlinked: '1 no place' }]);
});

// Azshara (added to the stand-in's maps) has no flight point of its own; the
// character in Tanaris knows Gadgetzan and Orgrimmar. Its quest givers stand
// at (gx, gy) on its map.
const AZSHARA = (ox, oy, gx, gy) => `
  for k in pairs(QUESTS) do QUESTS[k] = nil end
  LOG, COMPLETE, NEXT_WAYPOINT = {}, {}, {}
  MAPS[1447] = { name = "Azshara", mapType = 3, parentMapID = 1414, ox = ${ox}, oy = ${oy} }
  AREAS[16], AREA_OF[1447] = "Azshara", 16
  MAP, POS, ZONE, SUBZONE = 1446, { 0.2, 0.2 }, "Tanaris", ""
  NPCS[8500] = { name = "Azshara Giver", friendlyToFaction = "H", spawns = { [16] = { { ${gx}, ${gy} } } } }
  for i = 1, 3 do QUESTS[8500 + i] = QUEST_ROW("Azshara " .. i, 16, 25, 8500) end
  GIVE_WORK()
`;
const AZSHARA_RUN = `
  ns.Core:CharData().flights[1414].known = { { id = 5 }, { id = 3 } }
  local r = PLAN(true)
  local z
  for _, x in ipairs(r.outlook) do if x.name == "Azshara" then z = x end end
  local ai
  for _, x in ipairs(ns.Route:Payload(r).zoneOutlook) do if x.zone == "Azshara" then ai = x end end
  local diag
  for _, l in ipairs(ns.Route:Diagnostics().outlook) do if l:find("Azshara") then diag = l end end
  RESULT = ns.Json.Encode({ travel = z.travel, flight = z.flight or false, worthFlight = z.flightWorth or false, ai = ai, diag = diag,
    zones = ns.RouteUI:ViewData().zones or "" })
`;

test('a zone\'s travel counts a known flight point just outside it, close to its nearest place (the route\'s own flight rule)', () => {
  // The givers 2,400 yd from Orgrimmar's flight point (Azshara just east of Orgrimmar's map):
  // 1,265 yd to Gadgetzan + 500 for the flight + 2,400, instead of 16,190 yd in a straight line.
  const out = json(AZSHARA_RUN, {}, AZSHARA(12000, 4000, 5, 60));
  assert.equal(out.travel, 4165);
  assert.equal(out.flight, 'Orgrimmar, Durotar');
  assert.equal(out.worthFlight, true);
  assert.equal(out.ai.yards, 4165);
  assert.equal(out.ai.knownFlightPoint, 'Orgrimmar, Durotar');
  assert.match(out.diag, /Azshara 25, 3 quests, \d+ xp, 4165 yd, flight Orgrimmar, Durotar/);
  assert.match(out.zones, /Azshara \(25\) .*worth the flight/);
});

test('a known flight point in a neighbouring zone too far from the zone\'s nearest place does not count', () => {
  // The givers between Tanaris and Orgrimmar: flying to Orgrimmar and walking 5,882 yd back
  // (1,265 + 5,882) is more than two thirds of the 9,364 yd straight line: no flight.
  const out = json(AZSHARA_RUN, {}, AZSHARA(6000, 10000, 50, 50));
  assert.equal(out.travel, 9364);
  assert.equal(out.flight, false);
  assert.doesNotMatch(out.diag, /flight/);
});

test('an item from an object or creature of the same name has no "from"', () => {
  const out = json(`
    local n = ns.Route.NeedOf({ targets = {
      { key = "i1", name = "Scrimshank's Surveying Gear", kind = "collect", via = { "o5" }, viaNames = { "scrimshank's surveying gear" } },
      { key = "i2", name = "Firemane Flame", kind = "collect", via = { "n7" }, viaNames = { "Firemane Flamecaller" } } }, areas = {} })
    RESULT = ns.Json.Encode({ ns.Route.TargetText(n.t[1]), ns.Route.TargetText(n.t[2]), n.t[1].from or false })`);
  assert.deepEqual(out, ["Scrimshank's Surveying Gear", 'Firemane Flame (from Firemane Flamecaller)', false]);
});
