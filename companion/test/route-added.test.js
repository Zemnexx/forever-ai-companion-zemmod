// Stops added after the plan (Route.lua: Route:AddQuest, Route:AddLooked,
// Route:AddTurnIns, Route.BlockFor, Route:Resort): a quest picked up after
// the plan joins by the rules a plan reads a quest in the log by
// (Route:LogQuestStops: a rare creature's work or one above the level limit
// only on the way, an item found nowhere, the minutes of its work at the
// work factor in use); each stop added takes the block of its own place,
// the plan's area it is in (its seed), never before what its quest needs;
// and a re-sort takes a later area for the one the character stands in only
// by a stop of the plan that can be done now. Each zone map is 4000 yd
// across: one map unit is 40 yd.
import test from 'node:test';
import assert from 'node:assert/strict';
import { runLua } from './helpers.js';
import { BOOT, ROUTE_FILES, ROUTE_PRELUDE } from './route-game.js';

const lua = (script, globals = {}, before = '') => runLua(before + BOOT + script, globals, ROUTE_FILES, ROUTE_PRELUDE);
const json = (script, globals, before) => JSON.parse(lua(script, globals, before));

// Level 48 at a hub (Ashenvale 50, 50): the Hub Elder gives two quests,
// their creatures 280 yd east and west; the South Elder's camp 1,520 yd
// south (50, 88) gives two more. The Hub Scout stands 40 yd from the elder.
// STOPS(r): the stops still to do in order, each with its block.
const HUB = `
  for k in pairs(QUESTS) do QUESTS[k] = nil end
  LOG, COMPLETE, NEXT_WAYPOINT, UIMAP, ONMAP, OBJECTIVES = {}, {}, {}, {}, {}, {}
  LEVEL = 48
  MAP, POS, ZONE, SUBZONE = 1440, { 0.50, 0.50 }, "Ashenvale", "Hub"
  function GIVER(id, name, x, y, area) NPCS[id] = { name = name, friendlyToFaction = "H", spawns = { [area or 331] = { { x, y } } } } end
  function BEAST(id, x, y) NPCS[id] = { name = "Beast " .. id, spawns = { [331] = { { x, y }, { x + 0.5, y } } } } end
  function OFFER(id, name, giver, beast)
    QUESTS[id] = QUEST_ROW(name, 331, 48, giver, { objectives = { { { beast } } }, finishedBy = { { giver } } })
    QUESTS[id].requiredLevel = 40
  end
  GIVER(7001, "Hub Elder", 50, 50)
  BEAST(7101, 57, 50); OFFER(801, "Hub Job East", 7001, 7101)
  BEAST(7102, 43, 50); OFFER(802, "Hub Job West", 7001, 7102)
  GIVER(7002, "South Elder", 50, 88)
  BEAST(7103, 53, 88); OFFER(811, "South Job 1", 7002, 7103)
  GIVER(7003, "Hub Scout", 51, 50)
  function STOPS(r)
    local out = {}
    for _, st in ipairs(r.steps) do if st.stop and not st.state then out[#out + 1] = st.stop .. "@" .. tostring(r.stops[st.stop].block) end end
    return table.concat(out, ",")
  end
`;

test('a quest picked up at the hub, its work by a later camp, handed back at the hub: the hub\'s work first, its objective in the camp\'s block, its hand-in after it; no stop that can\'t be done yet takes a later area for the one the character stands in', () => {
  const out = json(`
    ns.Route.RELOCATE_MOVES = 0 -- (the order before Route.Relocate: route-together.test.js)
    local r = PLAN(true)
    ACCEPT(801, "Hub Job East", 48)
    ACCEPT(802, "Hub Job West", 48)
    local a = { pickedUp = STOPS(r) }
    -- At the scout, 40 yd east: his quest's work by the south camp, handed back to him.
    GO(1440, 0.51, 0.50, "Ashenvale", "Hub")
    BEAST(7105, 52, 86)
    QUESTS[950] = QUEST_ROW("Scout's Errand", 331, 48, 7003, { objectives = { { { 7105 } } }, finishedBy = { { 7003 } } })
    UIMAP[950] = 1440
    ONMAP[1440] = { { questID = 950, x = 0.52, y = 0.86 } }
    ACCEPT(950, "Scout's Errand", 48)
    a.accepted = STOPS(r)
    a.trigger = r.resorted and r.resorted.trigger or false
    a.later = { r.stops.o950.later or false, r.stops.t950.later or false, r.stops.o801.later or false }
    RESULT = ns.Json.Encode(a)`, {}, HUB);
  const camp = out.pickedUp.match(/p811@(\d+)/)[1];
  assert.equal(out.trigger, 'picked up');
  assert.match(out.accepted, /^o80\d@1,t80\d@1,o80\d@1,t80\d@1,/, 'the hub\'s own work still first: ' + out.accepted);
  assert.ok(out.accepted.includes(`o950@${camp}`), 'its objective in the camp\'s block: ' + out.accepted);
  assert.ok(out.accepted.includes(`t950@${camp}`), 'its hand-in held back to it: ' + out.accepted);
  assert.ok(out.accepted.indexOf('o950') < out.accepted.indexOf('t950'));
  assert.deepEqual(out.later, [true, true, false]);
});

test('walking past a later camp\'s objective at the hub, its pick-up not done: the hub stays the current area', () => {
  const out = json(`
    ns.Route.RELOCATE_MOVES = 0 -- (the order before Route.Relocate: route-together.test.js)
    local r = PLAN(true)
    ACCEPT(801, "Hub Job East", 48)
    ACCEPT(802, "Hub Job West", 48)
    local a = { before = STOPS(r) }
    GO(1440, 0.47, 0.48, "Ashenvale", "Hub")
    ns.Route:Resort("test")
    a.after = STOPS(r)
    RESULT = ns.Json.Encode(a)`, {}, HUB + `
    -- A camp quest whose work is by the hub, 160 yd north-west of it.
    BEAST(7104, 47, 47); OFFER(812, "South Job 2 (work by the hub)", 7002, 7104)`);
  assert.match(out.before, /^o80\d@1,t80\d@1,o80\d@1,t80\d@1,p81\d@2/);
  assert.match(out.after, /^o80\d@1,t80\d@1,o80\d@1,t80\d@1,p81\d@2/, 'not promoted by o812: ' + out.after);
});

test('a stop added later joins the plan\'s area it is in (its place, the area\'s seed), not the block of the nearest stop\'s quest', () => {
  const out = json(`
    local r = PLAN(true)
    local a = { seeds = {} }
    for _, e in ipairs(r.seeds) do a.seeds[#a.seeds + 1] = string.format("%d:%g,%g", e.block, e.at.x, e.at.y) end
    -- The hub's quest's creatures stand by the camp (58, 86), the nearest stop to (58, 88), 80 yd away
    -- (the camp's own objective is 190 yd away, its seed, the South Elder, 320 yd).
    local campBlock = r.stops.p811.block
    a.hubWork = r.stops.o803 and r.stops.o803.block or false
    a.campBlock = campBlock
    a.blockFor = ns.Route.BlockFor(r, ns.Route.Place(1440, 58, 88), {})
    -- (A plan kept from before the seeds: the nearest stop's block, as it was.)
    local seeds = r.seeds
    r.seeds = nil
    a.noSeeds = ns.Route.BlockFor(r, ns.Route.Place(1440, 58, 88), {})
    r.seeds = seeds
    -- With no area of the plan in its zone (Thousand Needles): after the last block.
    local last = 0
    for _, s in pairs(r.stops) do if s.block and s.block > last then last = s.block end end
    a.far, a.last = ns.Route.BlockFor(r, ns.Route.Place(1441, 50, 50), {}), last
    RESULT = ns.Json.Encode(a)`, {}, HUB + `
    BEAST(7106, 58, 86); OFFER(803, "Hub Job by the Camp", 7001, 7106)`);
  assert.equal(out.seeds.length, 2, out.seeds.join(' '));
  assert.notEqual(out.hubWork, out.campBlock, 'the hub quest\'s objective by the camp is in the hub\'s block');
  assert.equal(out.blockFor, out.campBlock, '320 yd from the camp\'s seed: the camp\'s area');
  assert.equal(out.noSeeds, out.hubWork, 'without seeds: the nearest stop\'s quest\'s block');
  assert.equal(out.far, Math.floor(out.last) + 1);
});

// The camp's quest (Boars, 20 of them south-east) and a rare creature 800 yd
// east (one spawn): a quest in the log whose work needs it is planned only on
// the way, in a plan or picked up afterwards.
const RARE = `
  for k in pairs(QUESTS) do QUESTS[k] = nil end
  LOG, COMPLETE, NEXT_WAYPOINT, UIMAP, ONMAP, OBJECTIVES = {}, {}, {}, {}, {}, {}
  LEVEL = 30
  MAP, POS, ZONE, SUBZONE = 1440, { 0.5, 0.5 }, "Ashenvale", ""
  function GIVER(id, name, x, y) NPCS[id] = { name = name, friendlyToFaction = "H", spawns = { [331] = { { x, y } } } } end
  function BEASTS(id, name, x, y, n, rank)
    local pts = {}
    for i = 1, n do pts[i] = { x + (i % 4) * 0.5, y + math.floor(i / 4) * 0.5 } end
    NPCS[id] = { name = name, spawns = { [331] = pts }, rank = rank }
  end
  GIVER(8001, "Camp Elder", 52, 50)
  BEASTS(5406, "Boar", 54, 56, 20)
  QUESTS[5405] = QUEST_ROW("Boars", 331, 30, 8001, { objectives = { { { 5406 } } }, finishedBy = { { 8001 } } })
  QUESTS[5405].requiredLevel = 25
  BEASTS(5423, "Far Rare", 70, 50, 1, 4)
  QUESTS[5422] = QUEST_ROW("Far Out", 331, 30, 8001, { objectives = { { { 5423 } } }, finishedBy = { { 8001 } } })
`;

test('a quest whose work needs a rare creature 800 yd away: left out when it is in the log at plan time, and when it is picked up afterwards, saying why', () => {
  const run = (locale) => json(`
    LOG[#LOG + 1] = { header = "Ashenvale" }
    LOG[#LOG + 1] = { id = 5422, title = "Far Out", level = 30 }
    local r = PLAN(true)
    local a = { atPlan = r.stops.o5422 and (r.stops.o5422.onWay or "normal") or false }
    table.remove(LOG); table.remove(LOG)
    r = PLAN(true)
    ACCEPT(5405, "Boars", 30)
    ACCEPT(5422, "Far Out", 30)
    a.added = r.stops.o5422 ~= nil
    a.stale = ns.Route:StaleText(r) or false
    RESULT = ns.Json.Encode(a)`, { LOCALE: locale }, RARE);
  const en = run('enUS');
  assert.equal(en.atPlan, false);
  assert.equal(en.added, false, 'not parked at the spawn');
  assert.equal(en.stale, 'Out of date: you picked up Far Out, which the route leaves out: its work needs a rare creature: only planned when right where you are or next to your other objectives.');
  const es = run('esES');
  assert.equal(es.stale, 'Desactualizada: recogiste Far Out, que la ruta deja fuera: su trabajo necesita una criatura rara: solo se planea cuando está justo donde estás o junto a tus otros objetivos.');
});

// A long quest in the log (30 boars 800 yd east, handed in at the camp);
// Up the Hill (+3, the level limit +2) with its creatures by the boars,
// Far Hill (+3) with its creatures 1,600 yd west.
const ABOVE = `
  for k in pairs(QUESTS) do QUESTS[k] = nil end
  LOG, COMPLETE, NEXT_WAYPOINT, UIMAP, ONMAP, OBJECTIVES = {}, {}, {}, {}, {}, {}
  LEVEL = 47
  MAP, POS, ZONE, SUBZONE = 1440, { 0.5, 0.5 }, "Ashenvale", "Camp"
  function GIVER(id, name, x, y) NPCS[id] = { name = name, friendlyToFaction = "H", spawns = { [331] = { { x, y } } } } end
  function BEASTS(id, name, x, y, n)
    local pts = {}
    for i = 1, n do pts[i] = { x + (i % 4) * 0.5, y + math.floor(i / 4) * 0.5 } end
    NPCS[id] = { name = name, spawns = { [331] = pts } }
  end
  GIVER(8100, "Camp Ender", 50, 50)
  BEASTS(8101, "Far Boar", 70, 50, 12)
  QUESTS[900] = QUEST_ROW("Long Hunt", 331, 47, 8100, { objectives = { { { 8101 } } }, finishedBy = { { 8100 } }, objectivesText = { "Kill 30 Far Boar" } })
  LOG[#LOG + 1] = { header = "Ashenvale" }
  LOG[#LOG + 1] = { id = 900, title = "Long Hunt", level = 47 }
  GIVER(8001, "Camp Elder", 51, 50)
  BEASTS(8002, "Hill Cat", 71, 51, 12)
  QUESTS[601] = QUEST_ROW("Up the Hill", 331, 50, 8001, { objectives = { { { 8002 } } }, finishedBy = { { 8001 } }, objectivesText = { "Kill 4 Hill Cat" } })
  QUESTS[601].requiredLevel = 40
  BEASTS(8003, "West Cat", 10, 50, 12)
  QUESTS[602] = QUEST_ROW("Far Hill", 331, 50, 8001, { objectives = { { { 8003 } } }, finishedBy = { { 8001 } }, objectivesText = { "Kill 4 West Cat" } })
  QUESTS[602].requiredLevel = 40
  GetQuestLogRewardXP = function(q) return q == 601 and 3000 or 900 end
`;

test('a quest above the level limit picked up afterwards joins only on the way, worth the plan\'s experience per minute, as a plan takes one in the log', () => {
  const out = json(`
    local r = PLAN(true)
    ACCEPT(601, "Up the Hill", 50)
    local o = r.stops.o601
    local a = { o601 = o and { o.onWay, o.block, o.later or false } or false, t601 = r.stops.t601 ~= nil }
    ACCEPT(602, "Far Hill", 50)
    a.o602 = r.stops.o602 ~= nil
    a.stale = ns.Route:StaleText(r) or false
    RESULT = ns.Json.Encode(a)`, {}, ABOVE);
  assert.deepEqual(out.o601, ['above', 1, true]);
  assert.equal(out.t601, true);
  assert.equal(out.o602, false, 'not on the way');
  assert.equal(out.stale, 'Out of date: you picked up Far Hill, above the "Hardest quests in the route" limit. Raise the limit and plan again to include it.');
});

test('a quest picked up afterwards: its objective\'s minutes, kill experience and work factor as a plan gives them, at the work factor in use', () => {
  const out = json(`
    -- A work factor learned: 1.6.
    local c = ns.Route.CalibStore(true)
    c.work = {}
    for i = 1, ns.Route.CALIB_MIN do c.work[i] = { r = 16, m = 10 } end
    local r = PLAN(true)
    local a = { inPlan = r.stops.p5405 ~= nil }
    ACCEPT(5405, "Boars", 30)
    local o = r.stops.o5405
    local step
    for _, st in ipairs(r.steps) do if st.stop == "o5405" then step = st end end
    a.added = { o.minutes, o.wf or false, o.killXp or false, step.added or false }
    -- The same quest in the log when a plan is made.
    r = PLAN(true)
    local p = r.stops.o5405
    a.planned = { p.minutes, p.wf or false, p.killXp or false }
    RESULT = ns.Json.Encode(a)`, {}, RARE + `
    QUESTS[5422] = nil
    -- (Not available to the plan, so Boars is picked up off the route; something else in the plan.)
    QUESTS[5405].requiredLevel = 31
    GIVER(8002, "Far Elder", 20, 20)
    BEASTS(5407, "Wolf", 22, 20, 10)
    QUESTS[5408] = QUEST_ROW("Wolves", 331, 30, 8002, { objectives = { { { 5407 } } }, finishedBy = { { 8002 } } })`);
  assert.equal(out.inPlan, false);
  assert.equal(out.added[3], true, 'added after the plan');
  assert.equal(out.added[1], 1.6);
  assert.ok(out.added[0] > 0 && out.added[2] > 0, JSON.stringify(out.added));
  assert.deepEqual(out.added.slice(0, 3), out.planned);
});

test('a quest picked up afterwards whose items are found nowhere: no objective, saying why; the next plan leaves its work out the same way', () => {
  const run = (locale) => json(`
    local r = PLAN(true)
    ACCEPT(5430, "Seed Grain", 30)
    local a = { added = r.stops.o5430 ~= nil or r.stops.t5430 ~= nil, stale = ns.Route:StaleText(r) or false }
    r = PLAN(true)
    a.planned = r.stops.o5430 ~= nil
    a.excluded = r.excluded.noSource or 0
    RESULT = ns.Json.Encode(a)`, { LOCALE: locale }, RARE + `
    ITEMS[5431] = { name = "Morrowgrain" }
    QUESTS[5430] = QUEST_ROW("Seed Grain", 331, 30, 8001, { objectives = { nil, nil, { { 5431 } } }, finishedBy = { { 8001 } } })`);
  const en = run('enUS');
  assert.equal(en.added, false);
  assert.equal(en.stale, 'Out of date: you picked up Seed Grain, which the route leaves out: needs items you make or buy: Morrowgrain.');
  assert.equal(en.planned, false);
  assert.equal(en.excluded, 1);
  const es = run('esES');
  assert.match(es.stale, /^Desactualizada: recogiste Seed Grain, que la ruta deja fuera: necesita objetos que fabricas o compras: Morrowgrain\.$/);
});

test('a hand-in added once the game places it (no ender in QuestieDB): worth its quest\'s experience, as its objective was, with its minutes', () => {
  const out = json(`
    local r = PLAN(true)
    local a = { before = r.stops.t5440 ~= nil, xp = r.stops.o5440.xp }
    COMPLETE[5440] = true
    NEXT_WAYPOINT[5440] = { 1440, 0.53, 0.51 }
    FIRE("QUEST_LOG_UPDATE")
    local t = r.stops.t5440
    a.t = t and { t.xp, t.minutes, t.complete or false, t.later or false } or false
    RESULT = ns.Json.Encode(a)`, {}, RARE + `
    -- Its ender unknown to QuestieDB.
    QUESTS[5440] = QUEST_ROW("Lost Ender", 331, 30, 8001, { objectives = { { { 5406 } } } })
    LOG[#LOG + 1] = { header = "Ashenvale" }
    LOG[#LOG + 1] = { id = 5440, title = "Lost Ender", level = 30 }`);
  assert.equal(out.before, false);
  assert.deepEqual(out.t, [out.xp, 0.5, true, true]);
});
