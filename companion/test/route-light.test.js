// A light plan (Route.Select, QuestHelp:ZoneOutlook, the pool): the owner's
// first test of 1.19.3 gave 4 steps at level 48 in Tanaris while a dozen
// quests inside the level limit were on Kalimdor. Since the two-hour planner
// the zones are no longer chosen first: the pool of quests to pick up is
// weighed by experience per minute, and the zones are a view of it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { runLua } from './helpers.js';
import { BOOT, ROUTE_FILES, ROUTE_PRELUDE } from './route-game.js';

const lua = (script, globals = {}, before = '') => runLua(before + BOOT + script, globals, ROUTE_FILES, ROUTE_PRELUDE);
const json = (script, globals, before) => JSON.parse(lua(script, globals, before));

// The owner's case on the stand-in's maps (4000 yd each): Tanaris 63.7,65.6,
// level 48, limit +2. Cuergo's Gold in the log (no map point, its targets in
// Tanaris); Oasis and Thistleshrub Valley (+2) to pick up in Tanaris; Deadmire
// (filed under Dustwallow Marsh, its giver in Thunder Bluff) and two more in
// Thunder Bluff; two in Feralas; one each in Shen'dralas (43), Felwood and the
// Barrens; two for Darkspear Islands whose giver is in Orgrimmar; six quests
// in the log on the Eastern Kingdoms, two of them complete.
const TANARIS48 = `
  for k in pairs(QUESTS) do QUESTS[k] = nil end
  LOG, COMPLETE, NEXT_WAYPOINT, UIMAP, ONMAP, OBJECTIVES = {}, {}, {}, {}, {}, {}
  LEVEL = 48
  MAP, POS, ZONE, SUBZONE = 1446, { 0.637, 0.656 }, "Tanaris", "Southbreak Shore"
  -- The zones the stand-in lacks.
  local function addZone(map, area, name, ox, oy)
    MAPS[map] = { name = name, mapType = 3, parentMapID = 1414, ox = ox, oy = oy }
    AREAS[area] = name
    AREA_OF[map] = area
  end
  addZone(1456, 1638, "Thunder Bluff", -4000, 8000)
  addZone(1460, 9101, "Shen'dralas", -10000, 16000)
  addZone(1461, 9102, "Darkspear Islands", 12000, 12000)
  addZone(1448, 361, "Felwood", 0, -8000)
  local function addNode(id, name, map, x, y)
    local m = MAPS[map]
    NODES[#NODES + 1] = { nodeID = id, name = name, position = CreateVector2D((m.ox + x * 4000 + 10000) / 40000, (m.oy + y * 4000 + 10000) / 40000) }
  end
  addNode(9, "Camp Mojache, Feralas", 1444, 0.75, 0.44)
  addNode(10, "Thunder Bluff, Mulgore", 1456, 0.47, 0.5)
  function GIVER(id, name, area, x, y) NPCS[id] = { name = name, friendlyToFaction = "H", spawns = { [area] = { { x, y } } } } end
  -- In the log: Cuergo's Gold (header "Treasure Map", no map point; its targets in Tanaris).
  -- What the game gives for the quests in the log at level 48: Cuergo's Gold 4,500, the level 47
  -- ones across the sea 4,200. (The route learns from these numbers how far its estimate is off for
  -- each kind of quest, Route.XpFactors: the stand-in's flat 900 would value every quest to pick up
  -- at a fifth.)
  GetQuestLogRewardXP = function(id) return id == 2882 and 4500 or 4200 end
  LOG[#LOG + 1] = { header = "Treasure Map" }
  LOG[#LOG + 1] = { id = 2882, title = "Cuergo's Gold", level = 45 }
  NPCS[8882] = { name = "Pirate", spawns = { [440] = { { 72, 47 }, { 73, 47 } } } }
  GIVER(8883, "Yorba", 440, 74, 49)
  QUESTS[2882] = QUEST_ROW("Cuergo's Gold", 440, 45, 8883, { objectives = { { { 8882 } } }, finishedBy = { { 8883 } } })
  -- On the other continent: 6 in the log, 2 complete.
  for i = 1, 6 do ADD_QUEST(9400 + i, "Eastern Work " .. i, 1417, 0.3 + i * 0.05, 0.5, i <= 2, 47) end
  -- To pick up.
  GIVER(8501, "Tooga", 440, 29.5, 60.5)
  GIVER(8502, "Tran'rek", 440, 51.6, 26.8)
  QUESTS[97540] = QUEST_ROW("Oasis", 440, 50, 8501)
  QUESTS[3362] = QUEST_ROW("Thistleshrub Valley", 440, 50, 8502)
  GIVER(8503, "Melor Stonehoof", 1638, 50, 55)
  QUESTS[1205] = QUEST_ROW("Deadmire", 15, 45, 8503)
  GIVER(8504, "Elder", 1638, 50, 50)
  QUESTS[8601] = QUEST_ROW("Bluff Errand", 1638, 50, 8504)
  QUESTS[8602] = QUEST_ROW("Bluff Chore", 1638, 50, 8504)
  GIVER(8505, "Talo Thornhoof", 357, 76.2, 43.8)
  QUESTS[3062] = QUEST_ROW("Dark Heart", 357, 50, 8505)
  QUESTS[3063] = QUEST_ROW("Vengeance on the Northspring", 357, 50, 8505)
  QUESTS[81855] = QUEST_ROW("Too High", 357, 52, 8505)
  GIVER(8506, "Sentinel", 9101, 50, 50)
  QUESTS[92914] = QUEST_ROW("Shen'dralas Task", 9101, 43, 8506)
  GIVER(8507, "Orgrimmar Agent", 1637, 50, 50)
  QUESTS[8701] = QUEST_ROW("Island Call", 9102, 49, 8507)
  QUESTS[8702] = QUEST_ROW("Island Report", 9102, 49, 8507)
  GIVER(8508, "Felwood Scout", 361, 50, 50)
  QUESTS[8801] = QUEST_ROW("Felwood Scouting", 361, 48, 8508)
  GIVER(8509, "Barrens Scout", 17, 60, 60)
  QUESTS[8802] = QUEST_ROW("Barrens Scouting", 17, 49, 8509)
  -- Each quest to pick up with its work by its giver.
  GIVE_WORK()
`;
const KNOWN = `
  ns.Core:CharData().flights[1414].known = { { id = 1 }, { id = 2 }, { id = 3 }, { id = 5 }, { id = 7 }, { id = 9 }, { id = 10 } }
  function IDS(r) local out = {} for _, st in ipairs(r.steps) do if st.stop then out[#out + 1] = st.stop end end return out end
`;

// Feralas (Dark Heart, Vengeance on the Northspring) was in this plan before
// flights were priced along the game's paths (the stand-in has no network, so
// a flight is the straight line x Route.FLIGHT_BEND), before a zone change cost
// Route.ZONE_CHANGE_MIN and before the plan stayed in its zone among close
// choices: it is now a third hub for two quests and stays on the horizon, and
// Oasis, in Tanaris, comes in instead.
test('the owner\'s case: a plan of about two hours with Cuergo\'s Gold, the Tanaris pick-ups and Thunder Bluff, crossing flights', () => {
  const out = json(KNOWN + `
    local r = PLAN(true)
    local d = ns.Route:Diagnostics()
    local flights = 0
    for _, st in ipairs(r.steps) do if st.kind == "fly" then flights = flights + 1 end end
    RESULT = ns.Json.Encode({ ids = IDS(r), steps = #r.steps, outlook = d.outlook, minutes = r.minutes, xp = r.xp, flights = flights,
      frames = r.frames, used = d.horizonUsed })`, {}, TANARIS48);
  for (const id of ['o2882', 't2882', 'p3362', 'p97540', 'p1205', 'p8601', 'p8602']) {
    assert.ok(out.ids.includes(id), `${id} in ${out.ids.join()}`);
  }
  assert.ok(out.steps >= 10, String(out.steps));
  assert.ok(out.flights >= 2, 'the plan crosses flights to more than one hub');
  // Long: more than 100 minutes of what passes the bar, within the plan's most (PLAN_MAX_MINUTES).
  assert.ok(out.minutes >= 100 && out.minutes <= 180.5, String(out.minutes));
  assert.ok(out.xp > 30000, String(out.xp));
  assert.ok(out.frames > 0 && out.frames < 100, String(out.frames));
  assert.match(out.used, /^\d+ min \(45 to 180\), \d+ xp \(quests \d+, kills \d+\)/);
  // Deadmire counts where its giver stands: Thunder Bluff has 3 quests in the plan; Dustwallow Marsh has none.
  assert.ok(out.outlook.some((l) => /^\d\. Thunder Bluff 45-50, 3 quests, .*higher, in route, \d+ xp\/h$/.test(l)), out.outlook.join('\n'));
  assert.ok(!out.outlook.some((l) => /Dustwallow/.test(l)), out.outlook.join('\n'));
  assert.match(out.outlook[0], /^1\. Tanaris .*here, in route/);
});

test('a quest to pick up is filed under the zone its giver stands in; a zone with no stop is not in the outlook', () => {
  const out = json(KNOWN + `
    local o = ns.QuestHelp:ZoneOutlook(nil, { ["Thunder Bluff"] = true, ["Dustwallow Marsh"] = true }, { cap = 2 })
    local tb = {}
    for _, row in ipairs(o["Thunder Bluff"].rows) do tb[#tb + 1] = row.id end
    table.sort(tb)
    -- QuestieDB counts 3 quests in Desolace, but no stop of the route is there.
    local P = ns.Route.Place
    local here = P(1446, 63.7, 65.6)
    local s = P(1446, 60, 60)
    s.id, s.kind, s.q, s.lvl, s.xp, s.zone = "p1", "pickup", 1, 48, 1000, "Tanaris"
    local outlook = ns.Route.Outlook({ s }, here, {}, { Desolace = { n = 3, levels = { 47, 48, 48 }, rows = {} } }, 48)
    local desolace = false
    for _, z in ipairs(outlook) do if z.name == "Desolace" then desolace = true end end
    RESULT = ns.Json.Encode({ tb = tb, n = o["Thunder Bluff"].n, dustwallow = o["Dustwallow Marsh"] ~= nil, desolace = desolace })`, {}, TANARIS48);
  assert.deepEqual(out.tb, [1205, 8601, 8602]);
  assert.equal(out.n, 3);
  assert.equal(out.dustwallow, false);
  assert.equal(out.desolace, false);
});

test('the outlook is a view: the current zone first, then the zones by experience per hour', () => {
  const out = json(`
    local P = ns.Route.Place
    local here = P(1446, 50, 50)
    local function s(id, map, x, lvl, zone) local p = P(map, x, 50); p.id, p.kind, p.q, p.lvl, p.zone = id, "pickup", tonumber(id:sub(2)), lvl, zone; return p end
    local stops = { s("p1", 1446, 52, 48, "Tanaris"),
      s("p2", 1441, 50, 43, "Thousand Needles"),
      s("p6", 1441, 51, 43, "Thousand Needles"),
      s("p3", 1444, 50, 50, "Feralas"), s("p4", 1444, 51, 50, "Feralas"),
      s("p5", 1445, 50, 45, "Dustwallow Marsh") }
    -- The lowest zone gives little experience: last.
    stops[2].xp, stops[3].xp = 100, 100
    local o = {}
    for _, z in ipairs(ns.Route.Outlook(stops, here, {}, nil, 48)) do o[#o + 1] = { z.name, z.perHour or 0, z.here or false } end
    RESULT = ns.Json.Encode(o)`);
  assert.equal(out[0][0], 'Tanaris');
  assert.equal(out[0][2], true);
  const others = out.slice(1);
  for (let i = 1; i < others.length; i++) assert.ok(others[i - 1][1] >= others[i][1], JSON.stringify(out));
  assert.equal(others[others.length - 1][0], 'Thousand Needles');
});

test('the plan never brings in what the level limit, an option or a profession left out', () => {
  const out = json(KNOWN + `
    local r = PLAN(true)
    RESULT = ns.Json.Encode({ ids = IDS(r), excluded = r.excluded })`, {}, TANARIS48 + `
    QUESTS[3064] = QUEST_ROW("Old Feralas Chore", 357, 38, 8505)
    QUESTS[3065] = QUEST_ROW("Feralas Group Hunt", 357, 50, 8505)
    TAGS[3065] = { tagID = 1 }
    LOG[#LOG + 1] = { header = "Cooking" }
    LOG[#LOG + 1] = { id = 6610, title = "Clamlette Surprise", level = 47 }
    QUESTS[6610] = QUEST_ROW("Clamlette Surprise", 440, 47, 8883, { finishedBy = { { 8883 } } })
  `);
  for (const id of ['p81855', 'p3064', 'p3065', 'o6610', 't6610']) assert.ok(!out.ids.includes(id), `${id} not in ${out.ids.join()}`);
  assert.equal(out.excluded.profession, 1);
});

// Little left on Kalimdor: Cuergo's Gold and one quest in Feralas.
const DRY = `
  for _, id in ipairs({ 97540, 3362, 1205, 8601, 8602, 3063, 92914, 8701, 8702, 8801, 8802, 81855 }) do QUESTS[id] = nil end
`;

test('when the continent runs dry, the view, the tracker and the AI are told where the work is', () => {
  const run = (locale) => json(KNOWN + `
    local r = PLAN(true)
    local v = ns.RouteUI:ViewData()
    RESULT = ns.Json.Encode({ n = #r.steps, left = v.leftOut or "", tracker = ns.RouteUI:TrackerData().elsewhere or false,
      payload = ns.Route:Payload(r).mostWorkElsewhere or false, diag = ns.Route:Diagnostics().continentElsewhere or false })`, { LOCALE: locale }, TANARIS48 + DRY);
  const en = run('enUS');
  assert.match(en.left, /Most of what you have left is in Eastern Kingdoms: 6 quests, 2 to hand in\./);
  assert.equal(en.tracker, 'Most of what you have left is in Eastern Kingdoms: 6 quests, 2 to hand in.');
  assert.deepEqual(en.payload, { continent: 'Eastern Kingdoms', quests: 6, toHandIn: 2 });
  assert.equal(en.diag, 'Eastern Kingdoms: 6 quests, 2 to hand in');
  const es = run('esES');
  assert.equal(es.tracker, 'La mayor parte de lo que te queda está en Eastern Kingdoms: 6 misiones, 2 para entregar.');
  // A full plan says nothing of it.
  const full = json(KNOWN + `
    local r = PLAN(true)
    RESULT = ns.Json.Encode({ e = r.elsewhereContinent or false })`, {}, TANARIS48);
  assert.equal(full.e, false);
});
