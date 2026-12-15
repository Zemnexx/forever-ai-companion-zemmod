// Where stops are placed (Route.lua: Route.LogPlace, Route.WorkArea,
// Route.PickGiver, Route:PlaceFromGame; QuestHelp.lua: who gives and who
// takes a quest back, and where). The game's place for a quest in the log
// is checked against QuestieDB's targets still to do, and read again as it
// moves; a complete quest's hand-in goes to the game's point; the work of a
// quest goes to the spawn cluster that suits the trip, not the biggest
// alone; a giver or hand-in NPC at the spawn nearest the quest's zone and
// work, never an instance's point. Each zone map is 4000 yd across: one
// map unit is 40 yd.
import test from 'node:test';
import assert from 'node:assert/strict';
import { runLua } from './helpers.js';
import { BOOT, ROUTE_FILES, ROUTE_PRELUDE } from './route-game.js';

const lua = (script, globals = {}, before = '') => runLua(before + BOOT + script, globals, ROUTE_FILES, ROUTE_PRELUDE);
const json = (script, globals, before) => JSON.parse(lua(script, globals, before));

// Level 25 at Splintertree Post (Ashenvale 70, 60), nothing else to do.
// AT(s): a stop's place as "zone x,y".
const EMPTY = `
  for k in pairs(QUESTS) do QUESTS[k] = nil end
  LOG, COMPLETE, NEXT_WAYPOINT, UIMAP, ONMAP, OBJECTIVES = {}, {}, {}, {}, {}, {}
  MAP, POS, ZONE, SUBZONE = 1440, { 0.7, 0.6 }, "Ashenvale", "Splintertree Post"
  function AT(s) return s and string.format("%s %g,%g", tostring(s.zone), s.x or -1, s.y or -1) or false end
  function WAIT(seconds) RUN_FRAMES(math.floor(seconds / 0.016) + 1) end
`;

// The owner's case (Chasing A-Me 01): the item drops from Clunker, who
// stands in the Barrens; the game's quest map is Ashenvale, its point at the
// map's east edge (the client picked that map as the player moved).
const CLUNK = `
  NPCS[7001] = { name = "Clunker", spawns = { [17] = { { 30, 80 }, { 31, 81 }, { 32, 80 } } } }
  NPCS[7002] = { name = "Karna", friendlyToFaction = "H", spawns = { [17] = { { 52, 31 } } } }
  ITEMS[7003] = { name = "Mithril Casing", npcDrops = { 7001 } }
  QUESTS[4244] = QUEST_ROW("Chasing A-Me 01", 17, 25, 7002, { finishedBy = { { 7002 } }, objectives = { nil, nil, { { 7003 } } },
    objectivesText = { "Bring a Mithril Casing to Karna." } })
  LOG[#LOG + 1] = { header = "The Barrens" }
  LOG[#LOG + 1] = { id = 4244, title = "Chasing A-Me 01", level = 25 }
  UIMAP[4244] = 1440
  ONMAP[1440] = { { questID = 4244, x = 0.871, y = 0.589 } }
`;

test('the game\'s place for a quest in the log where none of its work still to do spawns: QuestieDB\'s place nearest it is used, the game\'s kept, /ia datos lists it', () => {
  const out = json(`
    local r = PLAN(true)
    local o = r.stops.o4244
    local a = { at = AT(o), gameAt = AT(o.gameAt), fromTargets = o.fromTargets or false, conflicts = ns.Route:Diagnostics().placeConflicts or false }
    -- The player goes on; the game's place moves into the Barrens, by Clunker: the same place, nothing moves.
    UIMAP[4244] = 1413
    ONMAP[1413] = { { questID = 4244, x = 0.31, y = 0.80 } }
    WAIT(6)
    a.after = AT(r.stops.o4244)
    a.gameAfter = AT(r.stops.o4244.gameAt)
    a.trigger = r.resorted and r.resorted.trigger or false
    RESULT = ns.Json.Encode(a)`, {}, EMPTY + CLUNK);
  assert.equal(out.at, 'The Barrens 31,80.3', 'where Clunker is');
  assert.equal(out.gameAt, 'Ashenvale 87.1,58.9');
  assert.equal(out.fromTargets, true);
  assert.deepEqual(out.conflicts, ['o4244 Chasing A-Me 01 (objective): the game Ashenvale 87,59, QuestieDB The Barrens 31,80 used']);
  assert.equal(out.after, 'The Barrens 31,80.3');
  assert.equal(out.gameAfter, 'The Barrens 31,80');
  assert.equal(out.trigger, false, 'nothing moved: no re-sort');
});

test('the game\'s place in a zone where a target still to do spawns is kept; read again when it moves, the stop follows it and the route is re-sorted', () => {
  const out = json(`
    -- (A second creature drops the casing too, in Ashenvale.)
    NPCS[7004] = { name = "Clunker's Twin", spawns = { [331] = { { 80, 60 }, { 81, 60 } } } }
    ITEMS[7003].npcDrops = { 7001, 7004 }
    local r = PLAN(true)
    local o = r.stops.o4244
    local a = { at = AT(o), fromTargets = o.fromTargets or false, conflicts = ns.Route:Diagnostics().placeConflicts or false }
    -- The game's point moves 600 yd within Ashenvale (a target there).
    ONMAP[1440] = { { questID = 4244, x = 0.871, y = 0.739 } }
    WAIT(6)
    a.after = AT(r.stops.o4244)
    a.trigger = r.resorted and r.resorted.trigger or false
    a.placed = ns.Route:Diagnostics().placedLater or false
    RESULT = ns.Json.Encode(a)`, {}, EMPTY + CLUNK);
  assert.equal(out.at, 'Ashenvale 87.1,58.9', 'the game\'s: the casing drops in Ashenvale too');
  assert.equal(out.fromTargets, false);
  assert.equal(out.conflicts, false);
  assert.equal(out.after, 'Ashenvale 87.1,73.9');
  assert.equal(out.trigger, 'placed');
  assert.match(out.placed, /o4244 Chasing A-Me 01 \(Ashenvale\) moved/);
});

// Lost Delivery: in the log, its ender (QuestieDB) standing at two places in
// Ashenvale, (60, 50) and (80, 50); its work at (75, 62), nearer the second.
const DELIVERY = `
  NPCS[7010] = { name = "Ender Ten", friendlyToFaction = "H", spawns = { [331] = { { 60, 50 }, { 80, 50 } } } }
  NPCS[7011] = { name = "Mire Beast", spawns = { [331] = { { 75, 62 }, { 76, 62 } } } }
  QUESTS[4300] = QUEST_ROW("Lost Delivery", 331, 25, 7010, { finishedBy = { { 7010 } }, objectives = { { { 7011 } } } })
  LOG[#LOG + 1] = { header = "Ashenvale" }
  LOG[#LOG + 1] = { id = 4300, title = "Lost Delivery", level = 25 }
`;

test('a quest completed on the way: its hand-in takes the game\'s point when it stands by a spawn of its ender; a step on the way, or a point across the sea, leaves it by its ender, listed; with no point from the game it stays', () => {
  const out = json(`
    local r = PLAN(true)
    local a = { before = AT(r.stops.t4300) }
    -- Complete: the game's point 20 yd from the ender's other spawn.
    COMPLETE[4300] = true
    ONMAP[1440] = {}
    NEXT_WAYPOINT[4300] = { 1440, 0.605, 0.50 }
    FIRE("QUEST_LOG_UPDATE")
    WAIT(6)
    a.complete = AT(r.stops.t4300)
    a.placed = ns.Route:Diagnostics().placedLater or false
    -- A step on the way (1,200 yd from both spawns): it stays by the ender, the game's point listed.
    NEXT_WAYPOINT[4300] = { 1440, 0.30, 0.30 }
    WAIT(6)
    a.step = AT(r.stops.t4300)
    a.stepLine = (ns.Route:Diagnostics().placeConflicts or {})[1] or false
    -- Across the sea: the same (the stop's newest line replaces its last).
    NEXT_WAYPOINT[4300] = { 1417, 0.50, 0.50 }
    WAIT(6)
    a.sea = AT(r.stops.t4300)
    a.seaLines = ns.Route:Diagnostics().placeConflicts or false
    -- No point from the game for a moment: it stays.
    NEXT_WAYPOINT[4300] = nil
    WAIT(6)
    a.none = AT(r.stops.t4300)
    RESULT = ns.Json.Encode(a)`, {}, EMPTY + DELIVERY);
  assert.equal(out.before, 'Ashenvale 80,50', 'QuestieDB\'s ender nearest its work while it is not complete');
  assert.equal(out.complete, 'Ashenvale 60.5,50', 'the game\'s point, by the other spawn');
  assert.match(out.placed, /t4300 Lost Delivery \(Ashenvale\) moved/);
  assert.equal(out.step, 'Ashenvale 60.5,50');
  assert.equal(out.stepLine, 't4300 Lost Delivery (hand-in): the game Ashenvale 30,30, QuestieDB Ashenvale 61,50 used');
  assert.equal(out.sea, 'Ashenvale 60.5,50');
  assert.deepEqual(out.seaLines, ['t4300 Lost Delivery (hand-in): the game Arathi Highlands 50,50, QuestieDB Ashenvale 61,50 used']);
  assert.equal(out.none, 'Ashenvale 60.5,50');
});

// The owner's case (Delivery to Magatha): complete in the log, its ender
// Magatha (QuestieDB) in the Barrens (Thunder Bluff in the game); the game's
// next waypoint is Orgrimmar, a step on the way.
const MAGATHA = `
  NPCS[7102] = { name = "Magatha", friendlyToFaction = "H", spawns = { [17] = { { 70, 70 } } } }
  QUESTS[4290] = QUEST_ROW("Delivery to Magatha", 331, 25, 7102, { finishedBy = { { 7102 } } })
  LOG[#LOG + 1] = { header = "Ashenvale" }
  LOG[#LOG + 1] = { id = 4290, title = "Delivery to Magatha", level = 25 }
  COMPLETE[4290] = true
  NEXT_WAYPOINT[4290] = { 1454, 0.45, 0.6 }
`;

test('a complete quest whose game point is a step on the way (Orgrimmar) while QuestieDB\'s ender stands elsewhere: handed in at the ender, the game\'s point listed', () => {
  const out = json(`
    local r = PLAN(true)
    local t = r.stops.t4290
    RESULT = ns.Json.Encode({ at = AT(t), giver = t and t.giver or false, conflicts = ns.Route:Diagnostics().placeConflicts or false })`, {}, EMPTY + MAGATHA);
  assert.equal(out.at, 'The Barrens 70,70');
  assert.equal(out.giver, 'Magatha');
  assert.deepEqual(out.conflicts, ['t4290 Delivery to Magatha (hand-in): the game Orgrimmar 45,60, QuestieDB The Barrens 70,70 used']);
});

test('a complete quest\'s hand-in: the game\'s point next to its ender\'s spawn is used; with no place for its ender in QuestieDB, the game\'s point', () => {
  const run = (extra) => json(`
    local r = PLAN(true)
    local t = r.stops.t4290
    RESULT = ns.Json.Encode({ at = AT(t), conflicts = ns.Route:Diagnostics().placeConflicts or false })`, {}, EMPTY + MAGATHA + extra);
  assert.deepEqual(run('NEXT_WAYPOINT[4290] = { 1413, 0.703, 0.70 }'), { at: 'The Barrens 70.3,70', conflicts: false }, '12 yd from Magatha');
  assert.deepEqual(run('NPCS[7102].spawns = {}'), { at: 'Orgrimmar 45,60', conflicts: false });
});

test('a quest picked up complete (on accept), its game point a step on the way: it joins with its hand-in at the ender, listed', () => {
  const out = json(`
    -- (Something to do in the Barrens, so the route goes there.)
    ADD_QUEST(4301, "Barrens Chore", 1413, 0.65, 0.7)
    local r = PLAN(true)
    LOG[#LOG + 1] = { id = 4290, title = "Delivery to Magatha", level = 25 }
    COMPLETE[4290] = true
    NEXT_WAYPOINT[4290] = { 1454, 0.45, 0.6 }
    FIRE("QUEST_ACCEPTED", 4290)
    FIRE("QUEST_LOG_UPDATE")
    RESULT = ns.Json.Encode({ at = AT(r.stops.t4290), conflicts = ns.Route:Diagnostics().placeConflicts or false })`, {}, EMPTY + `
    NPCS[7102] = { name = "Magatha", friendlyToFaction = "H", spawns = { [17] = { { 70, 70 } } } }
    QUESTS[4290] = QUEST_ROW("Delivery to Magatha", 331, 25, 7102, { finishedBy = { { 7102 } } })`);
  assert.equal(out.at, 'The Barrens 70,70');
  assert.deepEqual(out.conflicts, ['t4290 Delivery to Magatha (hand-in): the game Orgrimmar 45,60, QuestieDB The Barrens 70,70 used']);
});

test('neither the game nor QuestieDB places a quest\'s work: its zone is QuestieDB\'s for it, not the quest log\'s header', () => {
  const out = json(`
    -- Its creature has no spawn in QuestieDB; the quest is Thousand Needles', the log files it under Ashenvale.
    NPCS[7020] = { name = "Unseen Beast" }
    QUESTS[4310] = QUEST_ROW("A Plague Upon Them", 400, 25, 7010, { finishedBy = { { 7010 } }, objectives = { { { 7020 } } } })
    NPCS[7010] = { name = "Ender Ten", friendlyToFaction = "H", spawns = { [331] = { { 60, 50 } } } }
    LOG[#LOG + 1] = { header = "Ashenvale" }
    LOG[#LOG + 1] = { id = 4310, title = "A Plague Upon Them", level = 25 }
    local r = PLAN(true)
    local o = r.stops.o4310
    RESULT = ns.Json.Encode({ zone = o and o.zone or false, x = o and o.x or false })`, {}, EMPTY);
  assert.deepEqual(out, { zone: 'Thousand Needles', x: false });
});

// A quest to pick up at a giver at (50, 50) in Ashenvale, taken back by the
// giver; its creature in two clusters: `far` spawns 1,200 yd south (50,
// 80), `near` 200 yd east (55, 50).
const CLUSTERS = (far, near) => `
  NPCS[7100] = { name = "Camp Giver", friendlyToFaction = "H", spawns = { [331] = { { 50, 50 } } } }
  local pts = {}
  for i = 1, ${far} do pts[#pts + 1] = { 50 + (i % 5) * 0.4, 80 + math.floor(i / 5) * 0.4 } end
  for i = 1, ${near} do pts[#pts + 1] = { 55 + (i % 5) * 0.4, 50 + math.floor(i / 5) * 0.4 } end
  NPCS[7101] = { name = "Spread Beast", spawns = { [331] = pts } }
  QUESTS[4400] = QUEST_ROW("Two Herds", 331, 25, 7100, { objectives = { { { 7101 } } }, finishedBy = { { 7100 } } })
`;

test('a quest to pick up: its work at the cluster with the shortest trip from the giver to the hand-in among those with half the largest\'s spawns or more', () => {
  const run = (far, near) => json(`
    local r = PLAN(true)
    local o = r.stops.o4400
    RESULT = ns.Json.Encode({ at = o and (math.floor(o.x) .. "," .. math.floor(o.y)) or false })`, {}, EMPTY + CLUSTERS(far, near));
  assert.equal(run(25, 20).at, '55,50', '20 spawns 200 yd away over 25 at 1,200 yd');
  assert.equal(run(25, 10).at, '50,80', '10 spawns: under half of 25, the largest');
});

test('a quest in the log with no place from the game: its work at the cluster nearest the character among the large ones', () => {
  const out = json(`
    LOG[#LOG + 1] = { header = "Ashenvale" }
    LOG[#LOG + 1] = { id = 4400, title = "Two Herds", level = 25 }
    -- The character by the smaller herd (east of the giver), then by the larger one.
    GO(1440, 0.56, 0.52, "Ashenvale")
    local r = PLAN(true)
    local a = { near = r.stops.o4400 and (math.floor(r.stops.o4400.x) .. "," .. math.floor(r.stops.o4400.y)) or false }
    GO(1440, 0.51, 0.79, "Ashenvale")
    r = PLAN(true)
    a.far = r.stops.o4400 and (math.floor(r.stops.o4400.x) .. "," .. math.floor(r.stops.o4400.y)) or false
    RESULT = ns.Json.Encode(a)`, {}, EMPTY + CLUSTERS(25, 20));
  assert.deepEqual(out, { near: '55,50', far: '50,80' });
});

test('a giver: of every spawn of every NPC that gives the quest, one in the quest\'s zone, the one nearest its work; an instance\'s point is never one', () => {
  const out = json(`
    local r = PLAN(true)
    local p = r.stops.p4500
    local a = { at = AT(p), giver = p and p.giver or false, key = p and p.giverKey or false, deep = r.stops.p4501 ~= nil }
    local reason = ns.Route:RouteReason(r, 4501, 0)
    a.deepWhy = reason
    RESULT = ns.Json.Encode(a)`, {}, EMPTY + `
    -- Two givers: one in Feralas (listed first), one patrolling Ashenvale
    -- between (20, 20) and (62, 60), and a point in an instance (-1, -1); the work at (65, 60).
    NPCS[7200] = { name = "Feralas Giver", friendlyToFaction = "H", spawns = { [357] = { { 50, 50 } } } }
    NPCS[7201] = { name = "Patrol Giver", friendlyToFaction = "H", spawns = { [331] = { { -1, -1 }, { 20, 20 }, { 40, 40 }, { 62, 60 } } } }
    NPCS[7202] = { name = "Herd", spawns = { [331] = { { 65, 60 }, { 66, 60 } } } }
    QUESTS[4500] = QUEST_ROW("Patrol Job", 331, 25, 7200, { objectives = { { { 7202 } } }, finishedBy = { { 7201 } } })
    QUESTS[4500].startedBy = { { 7200, 7201 } }
    -- One whose only giver stands in an instance: no place for it.
    NPCS[7203] = { name = "Deep Giver", friendlyToFaction = "H", spawns = { [331] = { { -1, -1 } } } }
    QUESTS[4501] = QUEST_ROW("Deep Job", 331, 25, 7203, { objectives = { { { 7202 } } }, finishedBy = { { 7203 } } })`);
  assert.equal(out.at, 'Ashenvale 62,60');
  assert.equal(out.giver, 'Patrol Giver');
  assert.equal(out.key, 'n7201');
  assert.equal(out.deep, false);
  assert.match(out.deepWhy, /no place for its quest giver/);
});

test('a hand-in NPC listed in two zones, neither the quest\'s own: the spawn nearest the quest\'s work; QuestHelp.Finisher names its key', () => {
  const out = json(`
    -- The work at the south edge of Ashenvale (50, 95); the ender in Stonetalon (50, 50: 6,300 yd) and the Barrens (50, 10: 4,600 yd).
    NPCS[7300] = { name = "Two Homes", friendlyToFaction = "H", spawns = { [406] = { { 50, 50 } }, [17] = { { 50, 10 } } } }
    NPCS[7301] = { name = "Edge Beast", spawns = { [331] = { { 50, 95 }, { 51, 95 } } } }
    NPCS[7302] = { name = "Edge Giver", friendlyToFaction = "H", spawns = { [331] = { { 50, 90 } } } }
    QUESTS[4600] = QUEST_ROW("Edge Work", 331, 25, 7302, { objectives = { { { 7301 } } }, finishedBy = { { 7300 } } })
    local need = ns.QuestHelp:Needs({ 4600 })[4600]
    local function pick(f) return { name = f.name, key = f.key, at = f.at, spots = #(f.spots or {}) } end
    RESULT = ns.Json.Encode({ fin = pick(need.finisher), again = pick(ns.QuestHelp.Finisher(4600)) })`, {}, EMPTY);
  assert.deepEqual(out.fin, { name: 'Two Homes', key: 'n7300', at: { zone: 'The Barrens', x: 50, y: 10 }, spots: 2 },
    'with both spawns listed, for the check of the game\'s point when it is complete');
  assert.deepEqual(out.again, out.fin, 'the same once the need is read');
});
