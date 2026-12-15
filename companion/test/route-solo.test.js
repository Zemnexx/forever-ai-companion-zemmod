// Quests that can be done alone (Route.lua, QuestHelp.lua, RouteUI.lua,
// route.js): raid and pvp quests are never planned (a battleground's quest
// is pvp); elite and group quests only when easy (Route.ELITE_EASY_BELOW
// levels below the character or more) and on the way, dungeon quests only on
// the way (Route.Select's on-the-way pass: every place of the quest close to
// the character or to an objective the plan takes for another quest, or for
// a dungeon quest's objectives the character standing in that dungeon), and
// worth the plan's experience per minute, an elite's work taking
// Route.ELITE_WORK times as long. A complete quest is handed in whatever its
// kind. The option "Group, elite, dungeon and raid quests" is gone. Each zone
// map is 4000 yd across: one map unit is 40 yd.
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
  assert.equal(outside.why, 'dungeon, only taken when it is right where you are or next to your other objectives');
  assert.match(outside.line, /dungeon: taken 0; near but not worth it: 0; not near: 1 \(3401\)/);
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
  assert.equal(en.dungeon, 'Out of date: you picked up Deep Errand. The route plans quests you can do alone: dungeon, only taken when it is right where you are or next to your other objectives.');
  assert.equal(en.raid, 'Out of date: you picked up Raid Errand. The route plans quests you can do alone: raid, never planned.');
  assert.equal(en.pvp, 'Out of date: you picked up Battle Errand. The route plans quests you can do alone: PvP, never planned.');
  const es = run('esES');
  assert.equal(es.hard, 'Desactualizada: recogiste Hard Elite. La ruta planea misiones que puedes hacer sin grupo: de élite y no es fácil (1 nivel por debajo de ti, necesita 4).');
  assert.equal(es.easy, 'Desactualizada: recogiste Easy Elite. La ruta planea misiones que puedes hacer sin grupo: de élite, solo se toma cuando es fácil y está justo donde estás o junto a tus otros objetivos.');
  assert.equal(es.group, 'Desactualizada: recogiste Hard Group. La ruta planea misiones que puedes hacer sin grupo: de grupo y no es fácil (1 nivel por encima de ti, necesita 4).');
  assert.equal(es.dungeon, 'Desactualizada: recogiste Deep Errand. La ruta planea misiones que puedes hacer sin grupo: de mazmorra, solo se toma cuando está justo donde estás o junto a tus otros objetivos.');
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
  assert.match(sys, /"elite" \(an elite or group quest easy for the character, 4 or more levels below\), "dungeon" \(a dungeon quest\), "above" \(.*\) or "rare"/);
  assert.match(sys, /raid and pvp: never planned/);
});
