// Quests judged by where their work is (QuestHelp.WorkInside, .Kind,
// Route.WorkElsewhere, Route.KindReason): a quest with work found only
// inside a raid or a dungeon is a quest of that instance though no tag says
// so. The instance zones are QuestieDB's own table (its support data's
// ZoneDB dungeons); its creatures there have no position ({ -1, -1 }). A raid
// is told from a dungeon by QuestieDB's quest flag (64) and the game's tags.
import test from 'node:test';
import assert from 'node:assert/strict';
import { runLua } from './helpers.js';
import { BOOT, ROUTE_FILES, ROUTE_PRELUDE } from './route-game.js';

const json = (script, globals = {}, before = '') => JSON.parse(runLua(before + BOOT + script, globals, ROUTE_FILES, ROUTE_PRELUDE));

// Level 30 at (30, 50) in Ashenvale; three ordinary quests at a camp, their
// creatures at (60, 50). By their objectives: Raid Parts (an item only
// Naxxramas' creatures drop; flagged 64), Dungeon Hunt (a creature of
// Stratholme), Half Inside (one creature by the camp's, one in Stratholme),
// Elemental Equation (the item of quest 9128: dropped in Dire Maul and out in
// the open, flagged 64 too), Sold Outside (dropped in Stratholme, sold by a
// vendor of the zone), Battle Work (a creature of Alterac Valley), No Spawn
// (dropped in Stratholme and by a creature QuestieDB places nowhere).
const WORLD = `
  for k in pairs(QUESTS) do QUESTS[k] = nil end
  LOG, COMPLETE, NEXT_WAYPOINT, UIMAP, ONMAP, OBJECTIVES = {}, {}, {}, {}, {}, {}
  LEVEL = 30
  MAP, POS, ZONE, SUBZONE = 1440, { 0.3, 0.5 }, "Ashenvale", ""
  if not NO_TABLE then
    LibQuestieDB.Support = { Get = function(name) return name == "ZoneDB" and { private = { dungeons = {
      [3456] = { "Naxxramas", { 10062 }, 65, { { 331, 60, 50 } } }, [2017] = { "Stratholme", nil, 139, {} },
      [2557] = { "Dire Maul", nil, 357, {} }, [2597] = { "Alterac Valley", nil, 36, {} },
    } } } or nil end }
  end
  AREAS[3456] = "Naxxramas"
  local function beast(id, area, x, y) NPCS[id] = { name = "Beast " .. id, minLevel = 30, maxLevel = 30, spawns = area and { [area] = { { x or -1, y or -1 } } } or nil } end
  beast(70001, 10062); beast(70002, 3456); beast(70003, 2017); beast(70004, 2557)
  beast(70005, 331, 61, 51); beast(70006, 2597, 40, 40); beast(70007)
  ITEMS[80001] = { name = "Raid Part", npcDrops = { 70001, 70002 } }
  ITEMS[80002] = { name = "Core", npcDrops = { 70004, 70004, 70004, 70004, 70004, 70005 } }
  ITEMS[80003] = { name = "Sold Thing", npcDrops = { 70003 }, vendors = { 70005 } }
  ITEMS[80004] = { name = "Odd Part", npcDrops = { 70007, 70003 } }
  function QUEST(id, name, objectives, extra)
    NPCS[40000 + id] = { name = "Giver " .. id, friendlyToFaction = "H", spawns = { [331] = { { 60, 51 } } } }
    QUESTS[id] = QUEST_ROW(name, 331, 30, 40000 + id, { objectives = objectives, finishedBy = { { 40000 + id } } })
    for k, v in pairs(extra or {}) do QUESTS[id][k] = v end
  end
  for i = 1, 3 do
    NPCS[60100 + i] = { name = "Quarry " .. i, spawns = { [331] = { { 60, 50 }, { 61, 50 } } } }
    QUEST(3000 + i, "Camp " .. i, { { { 60100 + i } } })
  end
  QUEST(4001, "Raid Parts", { nil, nil, { { 80001 } } }, { questFlags = 72 })
  QUEST(4002, "Dungeon Hunt", { { { 70003 } } })
  QUEST(4003, "Half Inside", { { { 70005 }, { 70003 } } })
  QUEST(4004, "Elemental Equation", { nil, nil, { { 80002 } } }, { questFlags = 72 })
  QUEST(4005, "Sold Outside", { nil, nil, { { 80003 } } })
  QUEST(4006, "Battle Work", { { { 70006 } } })
  QUEST(4007, "No Spawn", { nil, nil, { { 80004 } } })
  -- What QuestieDB files under Naxxramas (not to pick up here: level 60).
  QUESTS[9001] = QUEST_ROW("Inside Naxxramas", 3456, 60, 1, { questFlags = 72 })
  function IN_PLAN(r, q) return (r.stops["p" .. q] or r.stops["o" .. q] or r.stops["t" .. q]) ~= nil end
`;
const IDS = '{ 4001, 4002, 4003, 4004, 4005, 4006, 4007 }';

test('a quest with work only inside an instance is that instance\'s, and says so in both languages', () => {
  const run = (locale) => json(`
    local r = PLAN(true)
    local a = { excluded = r.excluded, left = ns.Route:ExcludedText(r), kind = {}, inPlan = {}, why = {}, line = ns.Route:Diagnostics().workInside }
    for i, q in ipairs(${IDS}) do
      a.kind[i], a.inPlan[i] = ns.QuestHelp.Kind(q) or "-", IN_PLAN(r, q)
      a.why[i] = ns.Route.KindReason(ns.QuestHelp.Kind(q), nil, nil, q) or "-"
    end
    a.reason, a.sold = ns.Route:RouteReason(r, 4002, 0), ns.Route:RouteReason(r, 4005, 0)
    for _, z in ipairs(r.outlook) do if z.name == "Ashenvale" then a.quests = z.quests end end
    RESULT = ns.Json.Encode(a)`, { LOCALE: locale }, WORLD);
  const en = run('enUS');
  assert.deepEqual(en.kind, ['raid', 'dungeon', 'dungeon', '-', '-', 'pvp', 'dungeon']);
  assert.deepEqual(en.inPlan, [false, false, false, true, false, false, false],
    'half of 4003 is by the camp, but it can\'t be finished outside; 4004 has a source in the open, past the first four read for its place');
  assert.equal(en.sold, 'no place for its work: never only picked up', '4005: a vendor\'s item is no instance\'s work, but gives the route no place, as before');
  assert.equal(en.why[0], 'raid, never planned: its work is inside Naxxramas');
  assert.equal(en.why[1], 'its work is inside an instance (Stratholme), only taken when you are in it');
  assert.equal(en.why[5], 'PvP, never planned');
  assert.equal(en.reason, en.why[1]);
  assert.equal(en.excluded.dungeon, 3);
  assert.equal(en.quests, 4, 'zones ahead: the camp\'s three and 4004; no quest of an instance counts as work in Ashenvale');
  assert.match(en.line, /^5 instance zones known; by where their work is: 4001 raid \(Naxxramas\), 4002 dungeon \(Stratholme\), 4003 dungeon/);
  const es = run('esES');
  assert.equal(es.why[0], 'de banda, nunca se planea: su trabajo está dentro de Naxxramas');
  assert.equal(es.why[1], 'su trabajo está dentro de una estancia (Stratholme), solo se toma cuando estás dentro');
});

test('without QuestieDB\'s table of instance zones nothing changes', () => {
  const out = json(`
    local kinds = {}
    for i, q in ipairs(${IDS}) do kinds[i] = ns.QuestHelp.Kind(q) or "-" end
    RESULT = ns.Json.Encode({ kinds = kinds, line = ns.Route.WorkInsideText() })`, {}, `NO_TABLE = true\n${WORLD}`);
  assert.deepEqual(out.kinds, ['-', '-', '-', '-', '-', '-', '-']);
  assert.equal(out.line, 'no instance zones known (QuestieDB)');
});

test('a raid is told from a dungeon by the quest flag and the game\'s tags, never on doubt; a tag of the quest itself goes first', () => {
  const out = json(`
    local K = ns.QuestHelp.Kind
    local a = {}
    a.allFlagged = K(4008)
    a.unknown = K(4002)
    -- The game tags a quest of Stratholme's zone as a raid's; then another as a dungeon's.
    ns.db.questTag = { [9002] = { kind = "raid", at = 1 } }
    a.sibling = K(4002)
    ns.db.questTag[9003] = { kind = "dungeon", at = 1 }
    a.both = K(4002)
    -- The quest's own tags.
    TAGS[4001] = { tagID = 81 }
    a.own = K(4001)
    a.ownWhy = ns.Route.KindReason("dungeon", nil, nil, 4001)
    TAGS[4002] = { tagID = 1 }
    a.group = K(4002)
    RESULT = ns.Json.Encode(a)`, {}, `${WORLD}
    QUEST(4008, "Raid Hunt", { { { 70002 } } })
    QUESTS[9002] = QUEST_ROW("In Stratholme", 2017, 60, 1)
    QUESTS[9003] = QUEST_ROW("In Stratholme Too", 2017, 60, 1)`);
  assert.deepEqual(out, { allFlagged: 'raid', unknown: 'dungeon', sibling: 'raid', both: 'dungeon', own: 'dungeon',
    ownWhy: 'dungeon, only taken when it is right where you are or next to your other objectives', group: 'dungeon' });
});

test('in the log: the same rule by what is left to do; a complete quest is handed in whatever its kind', () => {
  const out = json(`
    local function log(id, title) LOG[#LOG + 1] = { id = id, title = title, level = 30 } end
    LOG[#LOG + 1] = { header = "Ashenvale" }
    log(4001, "Raid Parts"); log(4003, "Half Inside"); log(4002, "Dungeon Hunt")
    TAGS[4009] = { tagID = 62 }
    log(4009, "Tagged Raid")
    -- (The game points at the entrance, right by the camp's objectives.)
    UIMAP[4002], ONMAP[1440] = 1440, { { questID = 4002, x = 0.61, y = 0.5 } }
    OBJECTIVES[4003] = { { text = "Beast 70005 slain: 0/1", finished = false }, { text = "Beast 70003 slain: 0/1", finished = false } }
    local a = {}
    local function see(key)
      local r = PLAN(true)
      a[key] = {}
      for i, q in ipairs({ 4001, 4002, 4003, 4009 }) do
        a[key][i] = r.stops["o" .. q] and "work" or r.stops["t" .. q] and "hand-in" or r.excluded and ns.Route:RouteReason(r, q, 0) or "-"
      end
    end
    see("start")
    -- The part of Half Inside in Stratholme is done; the rest is out in the open.
    OBJECTIVES[4003][2] = { text = "Beast 70003 slain: 1/1", finished = true }
    see("half")
    COMPLETE[4001], COMPLETE[4002], COMPLETE[4009] = true, true, true
    see("complete")
    RESULT = ns.Json.Encode(a)`, {}, `${WORLD}
    QUEST(4009, "Tagged Raid", { { { 70002 } } })`);
  const inside = 'its work is inside an instance (Stratholme), only taken when you are in it';
  assert.deepEqual(out.start, ['raid, never planned: its work is inside Naxxramas', inside, inside, 'raid, never planned']);
  assert.equal(out.half[2], 'work');
  assert.deepEqual(out.complete, ['hand-in', 'hand-in', 'work', 'hand-in']);
});

test('picked up after the plan: the note says where its work is', () => {
  const run = (locale) => json(`
    QUESTS[4001].requiredLevel, QUESTS[4002].requiredLevel = 60, 60
    local r = PLAN(true)
    local a = {}
    r.stale = nil
    ACCEPT(4001, "Raid Parts", 30)
    a.raid = ns.Route:StaleText(r)
    r.stale = nil
    ACCEPT(4002, "Dungeon Hunt", 30)
    a.dungeon = ns.Route:StaleText(r)
    RESULT = ns.Json.Encode(a)`, { LOCALE: locale }, WORLD);
  const en = run('enUS');
  assert.match(en.raid, /: raid, never planned: its work is inside Naxxramas\.$/);
  assert.match(en.dungeon, /: its work is inside an instance \(Stratholme\), only taken when you are in it\.$/);
  const es = run('esES');
  assert.match(es.dungeon, /: su trabajo está dentro de una estancia \(Stratholme\), solo se toma cuando estás dentro\.$/);
});

// Complete quests by where they are handed in (Route.HandInElsewhere,
// Route:LogQuestOut): Operative Bijou (the owner's, 2026-12-26), a dungeon's
// by its tag, with no objectives, so complete in the log, handed in to Bijou
// inside Blackrock Spire across the sea; Raid Report, inside Naxxramas; Town
// Report, a dungeon's too, handed in at the camp; Lost Report, by an NPC
// nothing places, under a header that is no zone.
const HANDS = `
  LibQuestieDB.Support = { Get = function(name) return name == "ZoneDB" and { private = { dungeons = {
    [3456] = { "Naxxramas" }, [1583] = { "Blackrock Spire", nil, 46, {} } } } } or nil end }
  AREAS[1583] = "Blackrock Spire"
  NPCS[10257] = { name = "Bijou", friendlyToFaction = "H", spawns = { [1583] = { { -1, -1 } } } }
  NPCS[10258] = { name = "Raid Ender", friendlyToFaction = "H", spawns = { [3456] = { { -1, -1 } } } }
  NPCS[10259] = { name = "Town Ender", friendlyToFaction = "H", spawns = { [331] = { { 60, 52 } } } }
  NPCS[10260] = { name = "Lost Ender", friendlyToFaction = "H", spawns = {} }
  local XP = { [4981] = 11850, [4982] = 9000, [4983] = 5000, [4984] = 7000 }
  GetQuestLogRewardXP = function(id) return XP[id] end
  function READY(id, title, header, ender, tag)
    LOG[#LOG + 1] = { header = header }
    LOG[#LOG + 1] = { id = id, title = title, level = 30 }
    COMPLETE[id] = true
    QUESTS[id] = QUEST_ROW(title, id == 4981 and 1583 or 331, 30, ender, { finishedBy = { { ender } } })
    if tag then TAGS[id] = { tagID = tag } end
  end
  READY(4981, "Operative Bijou", "Blackrock Spire", 10257, 81)
`;
const SEE = `
  function HANDS_OF(r)
    local d, t = ns.Route:Diagnostics(), r.stops.t4981
    return { t = t ~= nil, xp = r.xp, rate = r.xpPerHour, left = d.handInsLeft, view = ns.RouteUI:ViewData().leftOut or "", excluded = r.excluded,
      waiting = d.waitingForPlace or false, unplaced = d.stops.unplaced, first = KINDS(r):match("^[^,]+") }
  end
`;

test('a complete quest handed in only inside a dungeon: no step and no experience while the character is elsewhere, its entrance on the map or not, and why in both languages; planned, and first, inside it', () => {
  const run = (locale, extra = '') => json(`${SEE}
    ${extra}
    RESULT = ns.Json.Encode(HANDS_OF(PLAN(true)))`, { LOCALE: locale }, WORLD + HANDS);
  const none = json(`${SEE}
    RESULT = ns.Json.Encode(HANDS_OF(PLAN(true)))`, {}, WORLD + HANDS.replace(/\n  READY\(4981.*/, ''));
  assert.ok(none.xp > 0);
  const en = run('enUS');
  assert.equal(en.t, false);
  assert.deepEqual([en.xp, en.rate], [none.xp, none.rate], 'the plan is worth what it is without it');
  assert.deepEqual(en.left, ['4981 Operative Bijou: handed in inside Blackrock Spire, only taken when you are in it']);
  assert.match(en.view, /1 handed in inside an instance/);
  assert.match(en.view, /Complete, hand-in not planned: Operative Bijou \(handed in inside Blackrock Spire, only taken when you are in it\)\./);
  const es = run('esES');
  assert.match(es.view, /Completas, entrega sin planear: Operative Bijou \(se entrega dentro de Blackrock Spire, solo se toma cuando estás dentro\)\./);
  // The game points at the entrance, by the character: the same.
  assert.equal(run('enUS', 'NEXT_WAYPOINT[4981] = { 1440, 0.31, 0.5 }').t, false);
  // Inside, where the client gives no position.
  const inside = run('enUS', `
    IsInInstance = function() return true, "party" end
    POS, ZONE = nil, "Blackrock Spire"`);
  assert.equal(inside.t, true);
  assert.equal(inside.first, 'turnin:t4981');
  assert.equal(inside.left, 'none');
  assert.ok(inside.xp >= 11850, String(inside.xp));
  // In another dungeon: not there.
  assert.equal(run('enUS', 'IsInInstance = function() return true, "party" end\nPOS, ZONE = nil, "Scholomance"').t, false);
});

test('inside a raid never; a dungeon quest handed in at a town as before; one nothing places is no step until the game gives its place', () => {
  const out = json(`${SEE}
    local r = PLAN(true)
    local a = { start = HANDS_OF(r), town = r.stops.t4983 ~= nil, townWhere = r.stops.t4983 and r.stops.t4983.giver or false, raid = r.stops.t4982 ~= nil, lost = r.stops.t4984 ~= nil }
    NEXT_WAYPOINT[4984] = { 1440, 0.6, 0.55 }
    RUN_FRAMES(400)
    a.lostPlaced = r.stops.t4984 ~= nil and r.stops.t4984.map or false
    a.after = HANDS_OF(r)
    IsInInstance = function() return true, "raid" end
    POS, ZONE = nil, "Naxxramas"
    a.inRaid = PLAN(true).stops.t4982 ~= nil
    RESULT = ns.Json.Encode(a)`, {}, `${WORLD}${HANDS}
    READY(4982, "Raid Report", "Naxxramas", 10258, 62)
    READY(4983, "Town Report", "Ashenvale", 10259, 81)
    READY(4984, "Lost Report", "Special", 10260)`);
  assert.equal(out.town, true);
  assert.equal(out.townWhere, 'Town Ender');
  assert.deepEqual([out.raid, out.inRaid], [false, false]);
  assert.equal(out.lost, false);
  assert.deepEqual(out.start.left, ['4981 Operative Bijou: handed in inside Blackrock Spire, only taken when you are in it',
    '4982 Raid Report: handed in inside Naxxramas, never planned', '4984 Lost Report: no place known for its hand-in']);
  assert.deepEqual([out.start.waiting, out.start.unplaced, out.start.excluded.noPlace, out.start.excluded.handInside], ['4984 Lost Report', 0, 3, 2],
    'the two others with no place are quests to pick up');
  assert.equal(out.lostPlaced, 1440, 'joined once the game placed it');
  assert.equal(out.after.waiting, false);
  assert.doesNotMatch(JSON.stringify(out.after.left), /4984/);
  assert.doesNotMatch(out.after.view, /Lost Report \(/);
});

test('picked up or completed after the plan, handed in inside a dungeon: no step, and the note says why; not complete, its hand-in makes it that dungeon\'s', () => {
  const run = (locale) => json(`${SEE}
    local r = PLAN(true)
    r.stale = nil
    READY(4985, "Second Bijou", "Blackrock Spire", 10257)
    FIRE("QUEST_LOG_UPDATE")
    ns.Route:OnLogChanged()
    RESULT = ns.Json.Encode({ t = r.stops.t4985 ~= nil, stale = ns.Route:StaleText(r) or false, kind = ns.QuestHelp.Kind(4986) or false })`, { LOCALE: locale }, `${WORLD}${HANDS}
    QUEST(4986, "Errand Below", { { { 70005 } } }, { finishedBy = { { 10257 } } })`);
  const en = run('enUS');
  assert.equal(en.t, false);
  assert.equal(en.stale, 'Out of date: you picked up Second Bijou, which the route leaves out: handed in inside Blackrock Spire, only taken when you are in it.');
  assert.equal(en.kind, 'dungeon');
  assert.match(run('esES').stale, /: se entrega dentro de Blackrock Spire, solo se toma cuando estás dentro\.$/);
});
