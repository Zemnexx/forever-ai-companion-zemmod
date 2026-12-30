// Quests that can be done alone (Route.lua, QuestHelp.lua, RouteUI.lua,
// route.js): raid and pvp quests are never planned (a battleground's quest
// is pvp); elite and group quests only when easy (Route.ELITE_EASY_BELOW
// levels below the character or more) and on the way
// (Route.Select's on-the-way pass: every place of the quest close to
// the character or to an objective the plan takes for another quest), and
// worth the plan's experience per minute, an elite's work taking
// Route.ELITE_WORK times as long; dungeon quests only while the character
// stands in that dungeon (more in route-alone). A complete quest is handed in whatever its
// kind. The option "Group, elite, dungeon and raid quests" is gone. The game
// knows a quest's tag only while the quest is in its cache: every tag it
// reports is kept (QuestHelp.QuestTag), and an elite or group quest the plan
// took for a normal one goes once its tag shows (Route:OfferShown,
// Route:LeaveOutHard). Each zone map is 4000 yd across: one map unit is 40 yd.
import test from 'node:test';
import assert from 'node:assert/strict';
import { runLua } from './helpers.js';
import { buildRouteSystem, buildRouteMessage } from '../src/route.js';
import { BOOT, ROUTE_FILES, ROUTE_PRELUDE } from './route-game.js';

const lua = (script, globals = {}, before = '') => runLua(before + BOOT + script, globals, ROUTE_FILES, ROUTE_PRELUDE);
const json = (script, globals, before) => JSON.parse(lua(script, globals, before));

// Level 30 at (30, 50) in Ashenvale. QUEST: a quest to pick up and hand in
// at (x, y), its creatures at (bx, by) and one east, `count` of them to kill
// (8 when not said). The camp: four quests at the character's level, given
// and handed in at (50, 50), 800 yd from the character, their 30 creatures
// each at (60, 50): their objectives are 420 yd from their pick-ups and
// hand-ins, and the plan's experience per minute is low enough (long work)
// for an easy elite quest with no walk of its own to match it.
const WORLD = `
  for k in pairs(QUESTS) do QUESTS[k] = nil end
  LOG, COMPLETE, NEXT_WAYPOINT, UIMAP, ONMAP, OBJECTIVES = {}, {}, {}, {}, {}, {}
  LEVEL = 30
  MAP, POS, ZONE, SUBZONE = 1440, { 0.3, 0.5 }, "Ashenvale", ""
  function QUEST(id, name, level, x, y, bx, by, count, area)
    area = area or 331
    NPCS[40000 + id] = { name = "Giver " .. id, friendlyToFaction = "H", spawns = { [area] = { { x, y } } } }
    NPCS[50000 + id] = { name = "Beast " .. id, spawns = { [area] = { { bx, by }, { bx + 1, by } } } }
    QUESTS[id] = QUEST_ROW(name, area, level, 40000 + id, { objectives = { { { 50000 + id } } }, finishedBy = { { 40000 + id } },
      objectivesText = count and ("Kill " .. count .. " Beast " .. id) or nil })
  end
  for i = 1, 4 do QUEST(3000 + i, "Camp " .. i, 30, 50, 50, 60, 50, 30) end
  function IN_PLAN(r, q) return (r.stops["p" .. q] or r.stops["o" .. q] or r.stops["t" .. q]) ~= nil end
`;

// Elite quests (the game's tag) around the camp's objectives (60.5, 50):
//   3102 Elite Two (28, 2 below): all its places within 120 yd of them: not easy;
//   3104 Elite Four (26, 4 below): within 120 yd: easy, on the way, worth it;
//   3106 Elite Six (24, 6 below): within 100 yd: easy, on the way, worth it;
//   3107 Elite Six Long (24): within 100 yd, but 60 creatures: not worth it;
//   3108 Elite Six Far (24): at (20, 80): not on the way;
//   3109 Elite Six By The Givers (24): within 120 yd of the camp's pick-ups and
//     hand-ins (50, 50), 520 yd or more from its objectives and 720 yd from the character: not on the way;
//   3110 Green By The Givers (25, 5 below, not elite): the same places: a green
//     quest's anchors are every stop of the plan, so it is.
const ELITES = `
  QUEST(3102, "Elite Two", 28, 61, 52, 62, 52)
  QUEST(3104, "Elite Four", 26, 61, 48, 62, 48)
  QUEST(3106, "Elite Six", 24, 59, 52, 60, 52)
  QUEST(3107, "Elite Six Long", 24, 59, 48, 60, 48, 60)
  QUEST(3108, "Elite Six Far", 24, 20, 80, 21, 80)
  QUEST(3109, "Elite Six By The Givers", 24, 48, 52, 47, 52)
  QUEST(3110, "Green By The Givers", 25, 48, 53, 47, 53)
  for _, id in ipairs({ 3102, 3104, 3106, 3107, 3108, 3109 }) do TAGS[id] = { tagID = 0, isElite = true } end
`;

test('elite quests: 2 below by the plan\'s objectives left out as not easy; 4 and 6 below taken; far, not worth it, or by a pick-up and a hand-in only: left out', () => {
  const run = (locale) => json(`
    local r = PLAN(true)
    local d = ns.Route:Diagnostics()
    local a = { excluded = r.excluded, left = ns.Route:ExcludedText(r), kinds = r.onWayKinds, line = d.onWay }
    for _, q in ipairs({ 3001, 3102, 3104, 3106, 3107, 3108, 3109, 3110 }) do a[tostring(q)] = IN_PLAN(r, q) end
    a.way4, a.way10 = r.stops.p3104 and r.stops.p3104.onWay or false, r.stops.p3110 and r.stops.p3110.onWay or false
    a.why = {}
    for _, q in ipairs({ 3102, 3107, 3108, 3109 }) do a.why[tostring(q)] = ns.Route:RouteReason(r, q, -2) end
    -- An elite's work: ELITE_WORK times (8 creatures, 0.4 minutes each).
    a.minutes = r.stops.o3104 and r.stops.o3104.minutes
    local need = { t = { { k = "n1", n = "Beast", kind = "kill" } } }
    a.ratio = ns.Route.WorkMinutes({ kind = "objective", rel = -4, questKind = "elite" }, need) / ns.Route.WorkMinutes({ kind = "objective", rel = -4 }, need)
    a.groupRatio = ns.Route.WorkMinutes({ kind = "objective", rel = -4, questKind = "group" }, need) / ns.Route.WorkMinutes({ kind = "objective", rel = -4 }, need)
    a.consts = { ns.Route.ELITE_EASY_BELOW, ns.Route.ELITE_WORK }
    -- The zones ahead count only the camp: an elite quest is not work waiting in a zone.
    for _, z in ipairs(r.outlook) do if z.name == "Ashenvale" then a.quests = z.quests end end
    RESULT = ns.Json.Encode(a)`, { LOCALE: locale }, WORLD + ELITES);
  const en = run('enUS');
  assert.equal(en['3001'], true);
  assert.equal(en['3102'], false, '2 below: not easy, though right by the objectives');
  assert.equal(en['3104'], true, '4 below: easy (the owner\'s threshold, one level more than green), on the way, worth it');
  assert.equal(en['3106'], true, '6 below: easy, on the way, worth it');
  assert.equal(en['3107'], false, 'on the way, but 60 elite creatures: not worth the plan\'s experience per minute');
  assert.equal(en['3108'], false, 'far from the plan');
  assert.equal(en['3109'], false, 'only by pick-ups and hand-ins: not an anchor for an elite');
  assert.equal(en['3110'], true, 'the same places for a green quest: every stop is its anchor');
  assert.equal(en.way4, 'elite');
  assert.equal(en.way10, 'green');
  assert.deepEqual(en.consts, [4, 2]);
  assert.equal(en.minutes, 6.4, '8 x 0.4 minutes x ELITE_WORK');
  assert.equal(en.ratio, 2);
  assert.equal(en.groupRatio, 2, 'a group quest counts as elite');
  assert.equal(en.excluded.elite, 4, 'not easy, not worth it, far, by the givers');
  assert.equal(en.excluded.green, undefined);
  assert.equal(en.left, 'Left out: 4 elite.');
  assert.equal(en.quests, 4);
  assert.deepEqual(en.why, {
    3102: 'elite and not easy (2 levels below you, needs 4)',
    3107: 'elite (-6): right where you are or next to your other objectives, but worth less per minute than the plan (or no room)',
    3108: 'elite, only taken when it is easy and right where you are or next to your other objectives',
    3109: 'elite, only taken when it is easy and right where you are or next to your other objectives',
  });
  assert.deepEqual(en.kinds.elite, { way: 2, notWorth: 1, far: 2, notEasy: 1, wayIds: [3104, 3106], notWorthIds: [3107], farIds: [3108, 3109],
    notEasyIds: [3102] });
  assert.equal(en.line, 'green: option 0 (only on the way); taken: 0 you have, 0 by the floor, 1 on the way; near but not worth it: 0; not near: 0; '
    + 'elite: taken 2 (3104, 3106); near but not worth it: 1 (3107); not near: 2 (3108, 3109); not easy (needs 4 below): 1 (3102)');
  const es = run('esES');
  assert.equal(es.left, 'Fuera de la ruta: 4 de élite.');
});

test('an elite quest in the log: taken only on the way and easy; a group quest in the log counts as elite', () => {
  const out = json(`
    -- In the log: easy and by the camp's objectives; easy and far; a group quest 6 below by them; one at your level by them.
    ADD_QUEST(3201, "Elite In Log", 1440, 0.61, 0.52, false, 24)
    ADD_QUEST(3202, "Elite In Log Far", 1440, 0.20, 0.80, false, 24)
    ADD_QUEST(3203, "Group In Log", 1440, 0.61, 0.48, false, 24)
    LOG[#LOG].group = 3
    ADD_QUEST(3204, "Hard Group In Log", 1440, 0.59, 0.52, false, 30)
    LOG[#LOG].group = 3
    TAGS[3201], TAGS[3202] = { tagID = 0, isElite = true }, { tagID = 0, isElite = true }
    local r = PLAN(true)
    local log = ns.Route.Log()
    RESULT = ns.Json.Encode({ o1 = r.stops.o3201 ~= nil, t1 = r.stops.t3201 ~= nil, far = IN_PLAN(r, 3202), group = IN_PLAN(r, 3203),
      hard = IN_PLAN(r, 3204), way = r.stops.o3203 and r.stops.o3203.onWay or false, kind = r.stops.o3203 and r.stops.o3203.questKind or false,
      excluded = r.excluded, leave = ns.Route:OptionsLeaveOut(log[3201]) or false })`, {}, WORLD);
  assert.equal(out.o1, true);
  assert.equal(out.t1, true);
  assert.equal(out.far, false, 'an elite in the log is not planned anywhere: only on the way');
  assert.equal(out.group, true);
  assert.equal(out.way, 'elite');
  assert.equal(out.kind, 'group');
  assert.equal(out.hard, false);
  assert.deepEqual(out.excluded, { elite: 1, group: 1 });
  assert.equal(out.leave, 'elite', 'picked up after a plan: only a new plan takes it, on the way');
});

// Right by the character (30, 50): a raid quest and a pvp quest (the game's
// tags), a quest filed under Warsong Gulch, given by the character, and one
// given in Warsong Gulch (a zone of the continent: "Zones ahead" showed it);
// in the log, one whose map is Warsong Gulch. Complete in the log, by the
// character: one of each kind.
const NEVER = `
  AREAS[3277] = "Warsong Gulch"
  MAPS[1460] = { name = "Warsong Gulch", mapType = 3, parentMapID = 1414 }
  QUEST(3301, "Raid Errand", 30, 30.5, 50, 31, 50)
  TAGS[3301] = { tagID = 62 }
  QUEST(3302, "Battle Errand", 30, 30.5, 51, 31, 51)
  TAGS[3302] = { tagID = 41 }
  QUEST(3303, "Gulch Supplies", 30, 30.5, 49, 31, 49)
  QUESTS[3303].zoneOrSort = 3277
  QUEST(3304, "Gulch Orders", 30, 50, 50, 52, 50, nil, 3277)
`;

test('raid and pvp quests are never planned, even right by the character; a battleground\'s quest is pvp; complete quests of any kind are handed in', () => {
  const run = (locale) => json(`
    ADD_QUEST(3305, "Gulch Report", 1440, 0.31, 0.50, false, 30)
    UIMAP[3305] = 1460
    local kinds = { raid = 62, pvp = 41, dungeon = 81, group = 1 }
    local done = {}
    for i, k in ipairs({ "raid", "pvp", "dungeon", "group", "elite" }) do
      ADD_QUEST(3310 + i, "Done " .. k, 1440, 0.31, 0.5 + i / 100, true, 30)
      TAGS[3310 + i] = k == "elite" and { tagID = 0, isElite = true } or { tagID = kinds[k] }
      done[#done + 1] = 3310 + i
    end
    local r = PLAN(true)
    local K = ns.QuestHelp.Kind
    local a = { kinds = { K(3301), K(3302), K(3303), K(3304), K(3305) }, in_ = {}, handed = {}, excluded = r.excluded,
      left = ns.Route:ExcludedText(r), zones = {} }
    for _, q in ipairs({ 3301, 3302, 3303, 3304, 3305 }) do a.in_[#a.in_ + 1] = IN_PLAN(r, q) end
    for _, q in ipairs(done) do a.handed[#a.handed + 1] = r.stops["t" .. q] ~= nil end
    for _, z in ipairs(r.outlook) do a.zones[#a.zones + 1] = z.name end
    a.why = { ns.Route:RouteReason(r, 3301, 0), ns.Route:RouteReason(r, 3302, 0) }
    RESULT = ns.Json.Encode(a)`, { LOCALE: locale }, WORLD + NEVER);
  const en = run('enUS');
  assert.deepEqual(en.kinds, ['raid', 'pvp', 'pvp', 'pvp', 'pvp'], 'the tags; then a battleground by the quest\'s zone, its giver\'s, its map');
  assert.deepEqual(en.in_, [false, false, false, false, false]);
  assert.deepEqual(en.handed, [true, true, true, true, true], 'complete: handed in whatever the kind');
  assert.ok(!en.zones.includes('Warsong Gulch'), en.zones.join());
  assert.equal(en.excluded.raid, 1);
  // (The pool drops the two filed under Warsong Gulch before they are counted, as it does grey ones.)
  assert.equal(en.excluded.pvp, 2, 'the one given by the character and the one in the log');
  assert.equal(en.left, 'Left out: 1 raid, 2 PvP.');
  assert.deepEqual(en.why, ['raid, never planned', 'PvP, never planned']);
  const es = run('esES');
  assert.equal(es.left, 'Fuera de la ruta: 1 de banda, 2 JcJ.');
});

// Blackfathom Deeps (uiMap 221, QuestieDB's zone 719): a dungeon's own map,
// under Ashenvale, with the instance's own world positions. Its quest is
// given and handed in at (50, 50) inside, its creatures 800 yd further in.
// (No camp: from inside an instance the route counts the way out as to
// another continent, Route.FAR_MIN, and the camp would fill the horizon.)
const DUNGEON = `
  for i = 1, 4 do QUESTS[3000 + i] = nil end
  MAPS[221] = { name = "Blackfathom Deeps", mapType = 4, parentMapID = 1440, ox = 0, oy = 0, c = 48 }
  AREAS[719], AREA_OF[221] = "Blackfathom Deeps", 719
  -- The game lists every map under a continent, a dungeon's too.
  C_Map.GetMapChildrenInfo = function(id, _, all)
    local out = {}
    local function add(p)
      for mid, m in pairs(MAPS) do
        if m.parentMapID == p then out[#out + 1] = { mapID = mid, name = m.name, mapType = m.mapType }; if all then add(mid) end end
      end
    end
    add(id)
    table.sort(out, function(a, b) return a.mapID < b.mapID end)
    return out
  end
  QUEST(3401, "Deep Trouble", 30, 50, 50, 70, 50, nil, 719)
  TAGS[3401] = { tagID = 81 }
  INSIDE = false
  IsInInstance = function() if INSIDE then return true, "party" end return false, "none" end
`;

test('a dungeon quest is taken when the character is inside that dungeon, and left out otherwise', () => {
  const run = (inside) => json(`
    if ${inside} then
      INSIDE = true
      GO(221, 0.5, 0.52, "Blackfathom Deeps")
    end
    local r = PLAN(true)
    RESULT = ns.Json.Encode({ inPlan = IN_PLAN(r, 3401), o = r.stops.o3401 ~= nil, way = r.stops.p3401 and r.stops.p3401.onWay or false,
      excluded = r.excluded, kind = ns.QuestHelp.Kind(3401), why = ns.Route:RouteReason(r, 3401, 0) or false,
      inDungeon = ns.Route.InDungeon(ns.Route.Here()), line = ns.Route:Diagnostics().onWay or false })`, {}, WORLD + DUNGEON);
  const inside = run(true);
  assert.equal(inside.kind, 'dungeon');
  assert.equal(inside.inDungeon, true);
  assert.equal(inside.inPlan, true, 'its giver and hand-in 80 yd from the character, its creatures 800 yd in: in the dungeon the character stands in');
  assert.equal(inside.o, true);
  assert.equal(inside.way, 'dungeon');
  assert.equal(inside.excluded.dungeon, undefined);
  assert.match(inside.line, /dungeon: taken 1 \(3401\)/);
  const outside = run(false);
  assert.equal(outside.inDungeon, false);
  assert.equal(outside.inPlan, false);
  assert.equal(outside.excluded.dungeon, 1);
  assert.equal(outside.why, 'dungeon, only planned while you are inside it');
  assert.match(outside.line, /dungeon: 1 left out \(3401\), planned only inside their dungeon$/);
});

test('the option "Group, elite, dungeon and raid quests" is gone: no checkbox, and a saved group = true changes nothing', () => {
  const run = (saved) => json(`
    ns.db.routeOptions = ns.db.routeOptions or {}
    ns.db.routeOptions.group = ${saved}
    local r = PLAN(true)
    ns.UI:Show()
    ns.RouteUI:ShowView()
    local ids = {}
    for id in pairs(r.stops) do ids[#ids + 1] = id end
    table.sort(ids)
    RESULT = ns.Json.Encode({ ids = ids, excluded = r.excluded, box = ns.RouteUI.viewParts.group ~= nil, text = ns.L.ROUTE_OPT_GROUP,
      default = ns.Route.DEFAULTS.group == nil })`, {}, WORLD + ELITES);
  const on = run(true);
  const off = run(false);
  assert.deepEqual(on.ids, off.ids);
  assert.deepEqual(on.excluded, off.excluded);
  assert.equal(on.box, false);
  assert.equal(on.text, 'ROUTE_OPT_GROUP', 'no such text any more');
  assert.equal(on.default, true);
});

test('a quest picked up that can\'t be done alone: the note says why the route leaves it out, in both languages', () => {
  const run = (locale) => json(`
    local r = PLAN(true)
    local a = {}
    local function pick(id, title, level, tag, key)
      r.stale = nil
      TAGS[id] = tag
      ACCEPT(id, title, level)
      a[key] = ns.Route:StaleText(r)
    end
    pick(3501, "Hard Elite", 29, { tagID = 0, isElite = true }, "hard")
    pick(3502, "Easy Elite", 25, { tagID = 0, isElite = true }, "easy")
    pick(3503, "Hard Group", 31, { tagID = 1 }, "group")
    pick(3504, "Deep Errand", 30, { tagID = 81 }, "dungeon")
    pick(3505, "Raid Errand", 30, { tagID = 62 }, "raid")
    pick(3506, "Battle Errand", 30, { tagID = 41 }, "pvp")
    RESULT = ns.Json.Encode(a)`, { LOCALE: locale }, WORLD);
  const en = run('enUS');
  assert.equal(en.hard, 'Out of date: you picked up Hard Elite. The route plans quests you can do alone: elite and not easy (1 level below you, needs 4).');
  assert.equal(en.easy, 'Out of date: you picked up Easy Elite. The route plans quests you can do alone: elite, only taken when it is easy and right where you are or next to your other objectives.');
  assert.equal(en.group, 'Out of date: you picked up Hard Group. The route plans quests you can do alone: group quest and not easy (1 level above you, needs 4).');
  assert.equal(en.dungeon, 'Out of date: you picked up Deep Errand. The route plans quests you can do alone: dungeon, only planned while you are inside it.');
  assert.equal(en.raid, 'Out of date: you picked up Raid Errand. The route plans quests you can do alone: raid, never planned.');
  assert.equal(en.pvp, 'Out of date: you picked up Battle Errand. The route plans quests you can do alone: PvP, never planned.');
  const es = run('esES');
  assert.equal(es.hard, 'Desactualizada: recogiste Hard Elite. La ruta planea misiones que puedes hacer sin grupo: de élite y no es fácil (1 nivel por debajo de ti, necesita 4).');
  assert.equal(es.easy, 'Desactualizada: recogiste Easy Elite. La ruta planea misiones que puedes hacer sin grupo: de élite, solo se toma cuando es fácil y está justo donde estás o junto a tus otros objetivos.');
  assert.equal(es.group, 'Desactualizada: recogiste Hard Group. La ruta planea misiones que puedes hacer sin grupo: de grupo y no es fácil (1 nivel por encima de ti, necesita 4).');
  assert.equal(es.dungeon, 'Desactualizada: recogiste Deep Errand. La ruta planea misiones que puedes hacer sin grupo: de mazmorra, solo se planea mientras estás dentro.');
  assert.equal(es.raid, 'Desactualizada: recogiste Raid Errand. La ruta planea misiones que puedes hacer sin grupo: de banda, nunca se planea.');
  assert.equal(es.pvp, 'Desactualizada: recogiste Battle Errand. La ruta planea misiones que puedes hacer sin grupo: JcJ, nunca se planea.');
  // The levels, both ways and both languages.
  const levels = json(`
    local en, es = ns.Locales.en, ns.Locales.es
    RESULT = ns.Json.Encode({ ns.Route.KindReason("elite", -3, en), ns.Route.KindReason("group", 0, en), ns.Route.KindReason("elite", 2, en),
      ns.Route.KindReason("elite", -3, es), ns.Route.KindReason("group", 0, es), ns.Route.KindReason("elite", 2, es), ns.Route.KindReason(nil, -3, en) or false })`);
  assert.deepEqual(levels, ['elite and not easy (3 levels below you, needs 4)', 'group quest and not easy (your level, needs 4)',
    'elite and not easy (2 levels above you, needs 4)', 'de élite y no es fácil (3 niveles por debajo de ti, necesita 4)',
    'de grupo y no es fácil (tu nivel, necesita 4)', 'de élite y no es fácil (2 niveles por encima de ti, necesita 4)', false]);
});

test('the AI is told which quests are on the way and why; the request marks them, and quests that can be done alone are the rest', () => {
  const out = json(`
    local r = PLAN(true)
    local payload = ns.Route:Payload(r)
    local marks = {}
    for _, s in ipairs(payload.stops) do
      if s.onWay then marks[#marks + 1] = s.id .. "=" .. s.onWay .. (s.greenOnWay and "*" or "") end
    end
    table.sort(marks)
    RESULT = ns.Json.Encode({ marks = marks, payload = payload })`, {}, WORLD + ELITES);
  assert.deepEqual(out.marks, ['o3104=elite', 'o3106=elite', 'o3110=green*', 'p3104=elite', 'p3106=elite', 'p3110=green*', 't3104=elite',
    't3106=elite', 't3110=green*']);
  // The app tells the AI of "onWay" only.
  const msg = buildRouteMessage(out.payload);
  assert.ok(!msg.includes('greenOnWay'), 'greenOnWay stays for an older app, not shown to the AI');
  assert.ok(msg.includes('"onWay":"green"'));
  const sys = buildRouteSystem('en');
  assert.match(sys, /Every quest in the stops can be done alone, except those with "onWay" "elite" or "dungeon"\. A quest with "onWay" is in the route only because its places are close to other stops: do its stops next to those stops, and never make a detour for it/);
  assert.match(sys, /"elite" \(an elite or group quest easy for the character, 4 or more levels below\), "dungeon" \(a quest of the dungeon the character is in\), "above" \(.*\) or "rare"/);
  assert.match(sys, /group and elite: not easy, or not on the way; dungeon: planned only while the character is inside that dungeon; raid and pvp: never planned/);
});

// Elite and group quests the plan took for normal ones. By the character
// (30, 50), the game knowing no tag when the plan is made:
//   3601 Ley of the Land (31, 1 above): elite;
//   3603 Ley Lines (31): its follow-up, predicted after its hand-in;
//   3602 Hold the Line (30): a group tag (tagID 1);
//   3604 Old Watch (26, 4 below): elite, easy.
// QUEST_ID: the quest of the offer window (GetQuestID).
const LEY = `
  QUEST(3601, "Ley of the Land", 31, 32, 52, 36, 52, 8)
  QUEST(3603, "Ley Lines", 31, 32, 52, 36, 54, 8)
  QUESTS[3603].preQuestSingle = { 3601 }
  QUEST(3602, "Hold the Line", 30, 32, 48, 36, 48, 8)
  QUEST(3604, "Old Watch", 26, 31, 52, 35, 52, 8)
  QUEST_ID = 0
  GetQuestID = function() return QUEST_ID end
  function STATE(r, id) for _, st in ipairs(r.steps) do if st.stop == id then return tostring(st.state) .. (st.goneWhy and (":" .. st.goneWhy) or "") end end return "absent" end
  function ROW(r, id) for i, st in ipairs(r.steps) do if st.stop == id then return ns.RouteUI.RowSub(ns.Route:Rows()[i]) end end end
  function SINCE(n) local out = {} for i = n + 1, #PRINTED do out[#out + 1] = PRINTED[i] end return out end
`;

test('quest tags the game reported are kept account-wide: Kind uses one when the game says nothing; the offer window, a giver\'s list and the quest log keep them; a quest in the log the game reads untagged loses its record only when it has the quest\'s data, the entry its title, and the empty read repeats a minute later', () => {
  const out = json(`
    local QH, a = ns.QuestHelp, {}
    -- Read with the quest in the game's cache, then the cache is gone.
    TAGS[3601] = { tagID = 0, isElite = true }
    a.read = QH.Kind(3601)
    TAGS[3601] = nil
    a.kept = QH.Kind(3601)
    local rec = ns.db.questTag[3601]
    a.rec = { rec.elite, rec.kind or false, rec.at == time() }
    TAGS[3602] = { tagID = 1 }
    QH.Kind(3602)
    TAGS[3602] = nil
    a.group = QH.Kind(3602)
    -- The offer window, a giver's list and the quest log.
    TAGS[3604] = { tagID = 0, isElite = true }
    QUEST_ID = 3604
    FIRE("QUEST_DETAIL")
    FIRE("QUEST_FINISHED")
    TAGS[3604] = nil
    C_GossipInfo = { GetAvailableQuests = function() return { { questID = 3605 } } end, GetActiveQuests = function() return {} end }
    TAGS[3605] = { tagID = 81 }
    FIRE("GOSSIP_SHOW")
    FIRE("GOSSIP_CLOSED")
    TAGS[3605] = nil
    TAGS[3606] = { tagID = 1 }
    ACCEPT(3606, "Group Work", 30)
    TAGS[3606] = nil
    a.seen = { QH.Kind(3604), QH.Kind(3605), QH.Kind(3606) }
    a.line = ns.Route:Diagnostics().questTags
    -- In the log, no tag read: kept while the game may not have the quest's
    -- data yet (no HaveQuestData in this client, nor a title)...
    a.noData = QH.Kind(3606, nil, { xp = 900 }) or false
    a.noTitle = { QH.QuestTag(3606, true) ~= nil }
    -- ...then with HaveQuestData and the log entry's title: the first empty
    -- read keeps it, one 30 seconds later too, one 60 seconds after the first drops it.
    HaveQuestData = function(id) return id == 3606 end
    local kept1 = QH.Kind(3606, nil, { xp = 900, title = "Group Work" }) or false
    NOW = NOW + 30
    local kept2 = QH.Kind(3606, nil, { xp = 900, title = "Group Work" }) or false
    NOW = NOW + 30
    a.inLog = { kept1, kept2, QH.Kind(3606, nil, { xp = 900, title = "Group Work" }) or false }
    a.gone = ns.db.questTag[3606] == nil
    a.after = ns.Route:Diagnostics().questTags
    -- The game's tag between two empty reads starts it over; no data, never.
    HaveQuestData = function() return true end
    TAGS[3604] = { tagID = 0, isElite = true }
    QH.QuestTag(3604, "Old Watch")
    TAGS[3604] = nil
    QH.QuestTag(3604, "Old Watch")
    NOW = NOW + 40
    TAGS[3604] = { tagID = 0, isElite = true }
    QH.QuestTag(3604, "Old Watch")
    TAGS[3604] = nil
    NOW = NOW + 40
    a.over = QH.QuestTag(3604, "Old Watch") ~= nil
    NOW = NOW + 60
    HaveQuestData = function() return false end
    a.noHave = QH.QuestTag(3604, "Old Watch") ~= nil
    RESULT = ns.Json.Encode(a)`, {}, WORLD + LEY);
  assert.equal(out.read, 'elite');
  assert.equal(out.kept, 'elite', 'the game says nothing now: the tag it reported');
  assert.deepEqual(out.rec, [true, false, true]);
  assert.equal(out.group, 'group');
  assert.deepEqual(out.seen, ['elite', 'dungeon', 'group'], 'from the offer window, a giver\'s list, the quest log');
  assert.equal(out.line, '5 from the game (account), 4 elite or group');
  assert.equal(out.noData, 'group', 'a client without HaveQuestData never drops it');
  assert.deepEqual(out.noTitle, [true]);
  assert.deepEqual(out.inLog, ['group', 'group', false]);
  assert.equal(out.gone, true);
  assert.equal(out.over, true, 'the tag between two empty reads starts it over');
  assert.equal(out.noHave, true);
  assert.equal(out.after, '4 from the game (account), 3 elite or group');
  // At most TAGS_KEPT: the one seen longest ago goes (a tag read again is kept longer).
  const cap = json(`
    ns.QuestHelp.TAGS_KEPT = 2
    for _, id in ipairs({ 3601, 3602, 3601, 3604 }) do
      NOW = NOW + 10
      TAGS[id] = { tagID = 0, isElite = true }
      ns.QuestHelp.QuestTag(id)
    end
    local ids = {}
    for id in pairs(ns.db.questTag) do ids[#ids + 1] = id end
    table.sort(ids)
    RESULT = ns.Json.Encode(ids)`, {}, WORLD + LEY);
  assert.deepEqual(cap, [3601, 3604]);
});

test('an elite or group quest the plan took for a normal one, once in the log: its steps still to do are gone, saying why, with a line in the chat, in both languages', () => {
  const run = (locale) => json(`
    local r = PLAN(true)
    local a = { before = { IN_PLAN(r, 3601), IN_PLAN(r, 3602), r.stops.p3603.predicted }, way = r.stops.o3601.onWay or false }
    TAGS[3601] = { tagID = 0, isElite = true }
    TAGS[3602] = { tagID = 1 }
    local n = #PRINTED
    ACCEPT(3601, "Ley of the Land", 31)
    ACCEPT(3602, "Hold the Line", 30)
    a.states = { STATE(r, "p3601"), STATE(r, "o3601"), STATE(r, "t3601"), STATE(r, "p3602"), STATE(r, "o3602"), STATE(r, "t3602"),
      STATE(r, "p3603") }
    a.rows = { ROW(r, "o3601"), ROW(r, "t3602"), ROW(r, "o3603") }
    a.chat = SINCE(n)
    -- The next updates of the log: nothing more.
    n = #PRINTED
    FIRE("QUEST_LOG_UPDATE")
    a.again = #SINCE(n)
    a.todo = {}
    for _, st in ipairs(r.steps) do if not st.state then a.todo[#a.todo + 1] = st.stop or st.kind end end
    a.line = ns.Route:Diagnostics().questTags
    RESULT = ns.Json.Encode(a)`, { LOCALE: locale }, WORLD + LEY);
  const en = run('enUS');
  assert.deepEqual(en.before, [true, true, true], 'planned as normal quests (the game knew no tag), with the follow-up');
  assert.equal(en.way, false);
  assert.deepEqual(en.states, ['done', 'gone:elite', 'gone:elite', 'done', 'gone:group', 'gone:group', 'gone:openerOut']);
  assert.match(en.rows[0], /elite: not easy at your level \(\+1\)$/);
  assert.match(en.rows[1], /group quest: not easy at your level \(\+0\)$/);
  assert.match(en.rows[2], /the quest that opens it is left out of the route$/);
  assert.deepEqual(en.chat, ['|cff66ccffForever AI:|r Route: Ley of the Land is an elite quest (+1): left out of the route.',
    '|cff66ccffForever AI:|r Route: Hold the Line is a group quest (+0): left out of the route.']);
  assert.equal(en.again, 0);
  assert.ok(!en.todo.some((id) => /^[pot]360[123]$/.test(id)), en.todo.join());
  assert.ok(en.todo.includes('o3604'), 'the rest of the plan stays');
  assert.equal(en.line, '2 from the game (account), 2 elite or group; left out of this plan: 3601 elite +1 in the log, 3602 group +0 in the log');
  const es = run('esES');
  assert.match(es.rows[0], /de élite: no es fácil a tu nivel \(\+1\)$/);
  assert.match(es.rows[1], /de grupo: no es fácil a tu nivel \(\+0\)$/);
  assert.match(es.rows[2], /la misión que la abre queda fuera de la ruta$/);
  assert.deepEqual(es.chat, ['|cff66ccffForever AI:|r Ruta: Ley of the Land es una misión de élite (+1): fuera de la ruta.',
    '|cff66ccffForever AI:|r Ruta: Hold the Line es una misión de grupo (+0): fuera de la ruta.']);
});

test('the quest offer window: an elite pick-up of the route not easy at your level goes before it is accepted, with its work, saying why, with a line in the chat; a normal one stays; the next plan leaves it out by the kept tag', () => {
  const run = (locale) => json(`
    local r = PLAN(true)
    local a = {}
    local n = #PRINTED
    -- A normal quest offered: nothing changes.
    QUEST_ID = 3602
    FIRE("QUEST_DETAIL")
    FIRE("QUEST_FINISHED")
    a.normal = { STATE(r, "p3602"), #SINCE(n) }
    -- Ley of the Land: the game tags it elite in the offer window.
    TAGS[3601] = { tagID = 0, isElite = true }
    QUEST_ID = 3601
    FIRE("QUEST_DETAIL")
    a.states = { STATE(r, "p3601"), STATE(r, "o3601"), STATE(r, "t3601"), STATE(r, "p3603"), STATE(r, "o3603"), STATE(r, "t3603") }
    a.trigger = r.resorted and r.resorted.trigger
    a.chat = SINCE(n)
    a.row = ROW(r, "p3601")
    -- Accepted all the same: nothing more.
    FIRE("QUEST_FINISHED")
    n = #PRINTED
    ACCEPT(3601, "Ley of the Land", 31)
    a.accepted = { STATE(r, "p3601"), STATE(r, "o3601"), #SINCE(n) }
    a.line = ns.Route:Diagnostics().questTags
    RESULT = ns.Json.Encode(a)`, { LOCALE: locale }, WORLD + LEY);
  const en = run('enUS');
  assert.deepEqual(en.normal, ['nil', 0]);
  assert.deepEqual(en.states, ['gone:elite', 'gone:elite', 'gone:elite', 'gone:openerOut', 'gone:openerOut', 'gone:openerOut'],
    'with its follow-up, predicted after its hand-in');
  assert.equal(en.trigger, 'elite');
  assert.deepEqual(en.chat, ['|cff66ccffForever AI:|r Route: Ley of the Land is an elite quest (+1): left out of the route.']);
  assert.match(en.row, /elite: not easy at your level \(\+1\)$/);
  assert.deepEqual(en.accepted, ['gone:elite', 'gone:elite', 0]);
  assert.match(en.line, /; left out of this plan: 3601 elite \+1 at the offer window$/);
  const es = run('esES');
  assert.deepEqual(es.chat, ['|cff66ccffForever AI:|r Ruta: Ley of the Land es una misión de élite (+1): fuera de la ruta.']);
  assert.match(es.row, /de élite: no es fácil a tu nivel \(\+1\)$/);
  // The game's cache empty again (a new client build): the next plan leaves it out by the tag kept.
  const next = json(`
    TAGS[3601] = { tagID = 0, isElite = true }
    QUEST_ID = 3601
    FIRE("QUEST_DETAIL")
    FIRE("QUEST_FINISHED")
    TAGS[3601] = nil
    local r = PLAN(true)
    RESULT = ns.Json.Encode({ inPlan = IN_PLAN(r, 3601), elite = r.excluded.elite or 0, why = ns.Route:RouteReason(r, 3601, 1) })`, {}, WORLD + LEY);
  assert.deepEqual(next, { inPlan: false, elite: 1, why: 'elite and not easy (1 level above you, needs 4)' });
});

test('an easy elite (4 or more levels below) is unaffected, at the offer window and in the log; the rule goes by the game\'s tag and the game\'s level', () => {
  const out = json(`
    local r = PLAN(true)
    local a = { before = IN_PLAN(r, 3604) }
    local n = #PRINTED
    TAGS[3604] = { tagID = 0, isElite = true }
    QUEST_ID = 3604
    FIRE("QUEST_DETAIL")
    FIRE("QUEST_FINISHED")
    a.offer = { STATE(r, "p3604"), STATE(r, "o3604"), STATE(r, "t3604") }
    ACCEPT(3604, "Old Watch", 26)
    a.log = { STATE(r, "p3604"), STATE(r, "o3604"), STATE(r, "t3604") }
    a.chat = #SINCE(n)
    -- The rule itself: the kind and the levels above the character, or nil.
    local function hard(id, lvl) local k, rel = ns.Route.HardTag(id, lvl) return tostring(k) .. " " .. tostring(rel) end
    TAGS[3601], TAGS[3602] = { tagID = 0, isElite = true }, { tagID = 1 }
    TAGS[3605], TAGS[3607], TAGS[3608] = { tagID = 81, isElite = true }, { tagID = 0, isElite = true }, { tagID = 1 }
    a.rule = { hard(3601), hard(3602), hard(3605, 30), hard(3607, 27), hard(3608, 26), hard(3609, 31) }
    -- The game's level (QuestHelp.NoteLevel) over Questie's: 27 for Old Watch, 3 below.
    ns.QuestHelp.NoteLevel(3604, 27)
    a.gameLevel = hard(3604)
    RESULT = ns.Json.Encode(a)`, {}, WORLD + LEY);
  assert.equal(out.before, true);
  assert.deepEqual(out.offer, ['nil', 'nil', 'nil']);
  assert.deepEqual(out.log, ['done', 'nil', 'nil']);
  assert.equal(out.chat, 0);
  // (The rule is QuestHelp.Kind with the plan's own Route.KindRule: a dungeon
  // quest the plan took for a normal one goes too.)
  assert.deepEqual(out.rule, ['elite 1', 'group 0', 'dungeon 0', 'elite -3', 'nil nil', 'nil nil'],
    '+1, 0: not easy; a dungeon tag: out; 3 below: not easy; 4 below: easy; no tag: nothing');
  assert.equal(out.gameLevel, 'elite -3');
});

test('after the plan, any kind its rule leaves out goes, as the plan would have: a raid tag at the offer window, a dungeon quest planned as a normal one in the log; one planned on the way stays inside', () => {
  const run = (locale) => json(`
    local r = PLAN(true)
    local a = {}
    local n = #PRINTED
    -- Ley of the Land: the game tags it a raid quest in the offer window.
    TAGS[3601] = { tagID = 62 }
    QUEST_ID = 3601
    FIRE("QUEST_DETAIL")
    a.raid = { STATE(r, "p3601"), STATE(r, "o3601"), STATE(r, "t3601") }
    a.rows = { ROW(r, "o3601") }
    -- Hold the Line, picked up as planned: in the log, the game calls it a dungeon quest.
    TAGS[3602] = { tagID = 81 }
    ACCEPT(3602, "Hold the Line", 30)
    a.dungeon = { STATE(r, "p3602"), STATE(r, "o3602"), STATE(r, "t3602") }
    a.chat = SINCE(n)
    a.line = ns.Route:Diagnostics().questTags
    -- The rule itself: a dungeon quest planned only on the way stays while the character is in a dungeon.
    a.onWay = { tostring(ns.Route.HardTag(3602, 30, true, "dungeon")) }
    IsInInstance = function() return true, "party" end
    a.onWay[2], a.onWay[3] = tostring(ns.Route.HardTag(3602, 30, true, "dungeon")), tostring(ns.Route.HardTag(3602, 30, true))
    RESULT = ns.Json.Encode(a)`, { LOCALE: locale }, WORLD + LEY);
  const en = run('enUS');
  assert.deepEqual(en.raid, ['gone:raid', 'gone:raid', 'gone:raid']);
  assert.match(en.rows[0], /raid, never planned$/);
  assert.deepEqual(en.dungeon, ['done', 'gone:dungeon', 'gone:dungeon']);
  assert.deepEqual(en.chat, ['|cff66ccffForever AI:|r Route: Ley of the Land left the route: raid, never planned.',
    '|cff66ccffForever AI:|r Route: Hold the Line left the route: dungeon, only planned while you are inside it.']);
  assert.match(en.line, /left out of this plan: 3601 raid \+1 at the offer window, 3602 dungeon \+0 in the log$/);
  assert.deepEqual(en.onWay, ['dungeon', 'nil', 'dungeon']);
  const es = run('esES');
  assert.match(es.rows[0], /de banda, nunca se planea$/);
  assert.equal(es.chat[0], '|cff66ccffForever AI:|r Ruta: Ley of the Land queda fuera de la ruta: de banda, nunca se planea.');
});
