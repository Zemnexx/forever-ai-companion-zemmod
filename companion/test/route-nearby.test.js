// Quests near the character in the quest route (Route.lua, QuestHelp.lua):
// pick-ups "for later" (above the level limit) and ones whose work is on
// another continent, kept only in passing; the look after a hand-in and on
// the way; quest givers right by the character always offered; and the
// diagnostics' "nearby left out". Each zone map is 4000 yd across: one map
// unit is 40 yd.
import test from 'node:test';
import assert from 'node:assert/strict';
import { runLua } from './helpers.js';
import { BOOT, ROUTE_FILES, ROUTE_PRELUDE } from './route-game.js';

const lua = (script, globals = {}, before = '') => runLua(before + BOOT + script, globals, ROUTE_FILES, ROUTE_PRELUDE);
const json = (script, globals, before) => JSON.parse(lua(script, globals, before));

// A camp in Ashenvale: the character (level 47) stands at (50, 50) with one
// quest in the log nearby (its objective at 52, 50, handed in at 57, 50).
const CAMP = `
  for k in pairs(QUESTS) do QUESTS[k] = nil end
  LOG = {}
  LEVEL = 47
  MAP, POS, ZONE, SUBZONE = 1440, { 0.5, 0.5 }, "Ashenvale", "Camp"
  function GIVER(id, name, x, y, area) NPCS[id] = { name = name, friendlyToFaction = "H", spawns = { [area or 331] = { { x, y } } } } end
  function OFFER(id, name, level, giver, extra, zone)
    QUESTS[id] = QUEST_ROW(name, zone or 331, level, giver, extra)
    QUESTS[id].requiredLevel = 40
  end
  ADD_QUEST(500, "Camp Work", 1440, 0.52, 0.50, false, 47)
  function STEP_OF(r, id) for k, st in ipairs(r.steps) do if st.stop == id then return k end end end
  function COUNT_STEPS(r, id) local n = 0 for _, st in ipairs(r.steps) do if st.stop == id then n = n + 1 end end return n end
  -- Frames until the look has run (the route ticks once a second).
  function WAIT(seconds) RUN_FRAMES(math.floor(seconds / 0.016) + 1) end
`;

// Two quest givers 150 yd away with quests 3 and 4 levels above (the limit
// is +2), one 600 yd away, and a red one (+5).
const LATER = `
  GIVER(8001, "Camp Elder", 53.75, 50)
  OFFER(600, "Long Walks on the Beach", 50, 8001)
  OFFER(601, "Up the Hill", 51, 8001)
  GIVER(8002, "Far Elder", 50, 65)
  OFFER(602, "Far Errand", 50, 8002)
  OFFER(603, "Too Red", 52, 8001)
`;

test('for later: quests 3-4 levels above from a giver close by are picked up, nothing more', () => {
  const run = (locale, extra = '') => json(`
    ${extra}
    local r = PLAN(true)
    local a = {}
    a.p600 = r.stops.p600 and r.stops.p600.forLater or false
    a.p601 = r.stops.p601 and r.stops.p601.forLater or false
    a.objective = r.stops.o600 ~= nil or r.stops.o601 ~= nil
    a.turnin = r.stops.t600 ~= nil or r.stops.t601 ~= nil
    a.p602 = r.stops.p602 ~= nil
    a.p603 = r.stops.p603 ~= nil
    a.hard = r.excluded.hard or 0
    local i = STEP_OF(r, "p600")
    a.sub = i and ns.RouteUI.RowSub(ns.Route:Rows()[i]) or false
    a.details = i and ns.Route:DetailsText(i) or false
    for _, z in ipairs(r.outlook) do if z.name == "Ashenvale" then a.quests, a.xp = z.quests, z.xp end end
    a.payload = {}
    for _, s in ipairs(ns.Route:Payload(r).stops) do if s.forLater then a.payload[#a.payload + 1] = s.id end end
    table.sort(a.payload)
    a.diag = ns.Route:Diagnostics().forLater
    RESULT = ns.Json.Encode(a)`, { LOCALE: locale }, CAMP + LATER);
  const en = run('enUS');
  assert.equal(en.p600, true);
  assert.equal(en.p601, true);
  assert.equal(en.objective, false, 'no objective is planned for a quest above the limit');
  assert.equal(en.turnin, false);
  assert.equal(en.p602, false, 'a giver 600 yd away is not passed');
  assert.equal(en.p603, false, 'red (+5) is never offered');
  assert.equal(en.hard, 1, 'only the one not picked up counts as too hard');
  assert.match(en.sub, /For later: 3 levels above you/);
  assert.match(en.details, /For later: 3 levels above you\. Picked up because you pass its quest giver; until it is within your level limit, its objective is planned only when it is right where you are or next to your other objectives\./);
  assert.deepEqual(en.payload, ['p600', 'p601']);
  assert.equal(en.diag, 2);
  const es = run('esES');
  assert.match(es.sub, /Para más adelante: 3 niveles por encima de ti/);
  assert.match(es.details, /Se recoge porque pasas junto a quien la da/);
  // The zone's outlook does not count them: the same without these quests.
  const without = run('enUS', 'QUESTS[600], QUESTS[601] = nil, nil');
  assert.equal(without.p600, false);
  assert.equal(en.quests, without.quests);
  assert.equal(en.xp, without.xp);
});

test('for later: no limit changes nothing, a +5 is never taken, at most 4, and picking one up adds no objective', () => {
  const out = json(`
    local a = {}
    ns.Route:SetOption("levelCap", 0)
    local r = PLAN(true)
    a.anyP600 = r.stops.p600 ~= nil
    a.anyLater = r.stops.p600 and r.stops.p600.forLater or false
    a.anyP603 = r.stops.p603 ~= nil
    ns.Route:SetOption("levelCap", 2)
    -- Five more for later at the same camp, a little farther each: the 4 nearest are kept.
    for i = 1, 5 do
      GIVER(8100 + i, "Elder " .. i, 51 + i * 0.5, 50)
      OFFER(610 + i, "Later " .. i, 50, 8100 + i)
    end
    RESULT_LATER = true
    RESULT = ns.Json.Encode(a)`, {}, CAMP + LATER);
  assert.equal(out.anyP600, true, 'with no limit it is an ordinary quest to pick up');
  assert.equal(out.anyLater, false);
  assert.equal(out.anyP603, false);

  // The cap of 4 (quests added before the index is built).
  const capped = json(`
    local r = PLAN(true)
    local kept = {}
    for id, s in pairs(r.stops) do if s.forLater then kept[#kept + 1] = id end end
    table.sort(kept)
    -- Picked up: no objective while above the limit.
    ACCEPT(611, "Later 1", 50)
    local a = { kept = kept, o611 = r.stops.o611 ~= nil, t611 = r.stops.t611 ~= nil, pickedUpForLater = r.pickedUpForLater or 0,
      stale = r.stale and r.stale.why or false, notAdded = r.notAdded and #r.notAdded or 0 }
    RESULT = ns.Json.Encode(a)`, {}, CAMP + `
    for i = 1, 5 do
      GIVER(8100 + i, "Elder " .. i, 51 + i * 0.5, 50)
      OFFER(610 + i, "Later " .. i, 50, 8100 + i)
    end
  `);
  assert.deepEqual(capped.kept, ['p611', 'p612', 'p613', 'p614']);
  assert.equal(capped.o611, false);
  assert.equal(capped.t611, false);
  assert.equal(capped.pickedUpForLater, 1);
  assert.equal(capped.stale, false);
  assert.equal(capped.notAdded, 0);
});

// The owner's case: "Home on the Range" handed in at the camp makes "Gettin'
// Buzzed" available there, at the character's level.
// The look after a hand-in is what finds a follow-up the database does not
// predict (CHAIN_DEPTH 0 here: these tests are about the look; the predicted
// chains are in route-plan.test.js).
const BUZZED = `
  ns.Route.CHAIN_DEPTH = 0
  LEVEL = 48
  LOG = {}
  ADD_QUEST(700, "Home on the Range", 1440, 0.50, 0.52, true, 48)
  NPCS[9700].spawns = { [331] = { { 51, 50 } } }
  NEXT_WAYPOINT[700] = { 1440, 0.51, 0.50 }
  GIVER(8700, "Kroum", 51.25, 50)
  OFFER(701, "Gettin' Buzzed", 48, 8700, { preQuestSingle = { 700 } })
  -- The game's list of completed quests lags behind the hand-in.
  function TURN_IN_LAGGING(id)
    TURN_IN(id)
    for i, q in ipairs(DONE) do if q == id then table.remove(DONE, i) break end end
    DONE_SET[id] = nil
  end
`;

test('after a hand-in: the follow-up from a giver at the same camp is the next step, once, marked added', () => {
  const out = json(`
    local r = PLAN(true)
    local a = { before = r.stops.p701 ~= nil }
    TURN_IN_LAGGING(700)
    a.soon = r.stops.p701 ~= nil
    WAIT(5)
    a.after = r.stops.p701 ~= nil
    local cur = ns.Route:CurrentIndex(r)
    a.next = cur and r.steps[cur].stop or false
    a.added = cur and r.steps[cur].added or false
    a.sub = cur and ns.RouteUI.RowSub(ns.Route:Rows()[cur]) or false
    a.looks = ns.Route:Diagnostics().looks
    a.printed = PRINTED[#PRINTED]
    -- Another look later adds nothing twice.
    NOW = NOW + 30
    ns.Route:OnTurnedIn(999)
    WAIT(5)
    a.count = COUNT_STEPS(r, "p701")
    RESULT = ns.Json.Encode(a)`, {}, CAMP + BUZZED);
  assert.equal(out.before, false, 'not available before its prerequisite is handed in');
  assert.equal(out.soon, false, 'the look waits a moment');
  assert.equal(out.after, true);
  assert.equal(out.next, 'p701');
  assert.equal(out.added, true);
  assert.match(out.sub, /added in passing/);
  assert.match(out.looks, /^1 looks \(turnin 1\), added p701 Gettin' Buzzed$/);
  assert.match(out.printed, /Route: added Gettin' Buzzed, its quest giver is \d+ yd away\./);
  assert.equal(out.count, 1);
});

test('after a hand-in: a giver 900 yd away, the option off, and two hand-ins in a row', () => {
  const far = json(`
    local r = PLAN(true)
    TURN_IN_LAGGING(700)
    WAIT(5)
    RESULT = ns.Json.Encode({ p701 = r.stops.p701 ~= nil, looks = r.looks and r.looks.n or 0 })`, {}, CAMP + BUZZED + `
    NPCS[8700].spawns = { [331] = { { 50, 72.5 } } }
  `);
  assert.equal(far.p701, false);
  assert.equal(far.looks, 1);

  const off = json(`
    local r = PLAN(true)
    ns.Route:SetOption("resort", false)
    TURN_IN_LAGGING(700)
    WAIT(5)
    RESULT = ns.Json.Encode({ p701 = r.stops.p701 ~= nil, looks = r.looks and r.looks.n or 0 })`, {}, CAMP + BUZZED);
  assert.equal(off.p701, false);
  assert.equal(off.looks, 0);

  const two = json(`
    local r = PLAN(true)
    TURN_IN_LAGGING(700)
    TURN_IN_LAGGING(702)
    WAIT(5)
    RESULT = ns.Json.Encode({ p701 = r.stops.p701 ~= nil, looks = r.looks and r.looks.n or 0 })`, {}, CAMP + BUZZED + `
    ADD_QUEST(702, "Range Supplies", 1440, 0.50, 0.53, true, 48)
  `);
  assert.equal(two.p701, true);
  assert.equal(two.looks, 1, 'hand-ins in a row share one look');
});

// A quest whose work is in Arathi Highlands (Eastern Kingdoms), from a giver at the camp.
const AWAY = `
  NPCS[8101] = { name = "Highland Raptor", spawns = { [45] = { { 50, 50 }, { 51, 50 } } } }
  NPCS[8102] = { name = "Bog Beast", spawns = { [45] = { { 50, 50 } }, [331] = { { 40, 40 } } } }
  GIVER(8800, "Traveller", 51, 50)
  OFFER(800, "Raptors Abroad", 47, 8800, { objectives = { { { 8101 } } } })
  GIVER(8801, "Hunter", 51, 50.5)
  OFFER(801, "Beasts Everywhere", 47, 8801, { objectives = { { { 8102 } } } })
  -- A quest in the log with no map point, whose targets are all in Arathi.
  LOG[#LOG + 1] = { id = 810, title = "Lost Abroad", level = 47 }
  QUESTS[810] = QUEST_ROW("Lost Abroad", 331, 47, 8800, { objectives = { { { 8101 } } } })
`;

test('work on another continent: kept only in passing, out of the zone\'s worth, with its text; both continents is local', () => {
  const run = (locale, extra = '') => json(`
    ${extra}
    local r = PLAN(true)
    local a = {}
    local s = r.stops.p800
    a.p800 = s ~= nil
    a.away = s and s.awayWork and (s.awayWork.zone .. "/" .. s.awayWork.contName) or false
    a.p801Away = r.stops.p801 and r.stops.p801.awayWork and true or false
    a.p801 = r.stops.p801 ~= nil
    local i = STEP_OF(r, "p800")
    a.sub = i and ns.RouteUI.RowSub(ns.Route:Rows()[i]) or false
    a.details = i and ns.Route:DetailsText(i) or false
    for _, z in ipairs(r.outlook) do if z.name == "Ashenvale" then a.quests = z.quests end end
    for _, p in ipairs(ns.Route:Payload(r).stops) do if p.id == "p800" then a.payload = p.workElsewhere end end
    -- The log quest with no map point: placed where its targets are, on the other continent.
    for _, b in ipairs(ns.Route.lastBuild.stops) do
      if b.id == "o810" then a.o810 = { cont = b.contName, fromTargets = b.fromTargets or false, zone = b.zone } end
    end
    a.o810InPlan = r.stops.o810 ~= nil
    RESULT = ns.Json.Encode(a)`, { LOCALE: locale }, CAMP + AWAY + extra);
  const en = run('enUS');
  assert.equal(en.p800, true);
  assert.equal(en.away, 'Arathi Highlands/Eastern Kingdoms');
  assert.equal(en.p801, true);
  assert.equal(en.p801Away, false, 'areas on both continents: local work');
  assert.match(en.sub, /Its work is in Arathi Highlands \(Eastern Kingdoms\)/);
  assert.match(en.details, /Its work is in Arathi Highlands \(Eastern Kingdoms\): picked up only because you pass its quest giver\./);
  assert.equal(en.payload, 'Arathi Highlands (Eastern Kingdoms)');
  assert.deepEqual(en.o810, { cont: 'Eastern Kingdoms', fromTargets: true, zone: 'Arathi Highlands' });
  assert.equal(en.o810InPlan, false);
  const es = run('esES');
  assert.match(es.sub, /Su trabajo está en Arathi Highlands \(Eastern Kingdoms\)/);
  // Out of the zone's worth: the same count without it.
  const without = json(`
    local r = PLAN(true)
    local n
    for _, z in ipairs(r.outlook) do if z.name == "Ashenvale" then n = z.quests end end
    RESULT = ns.Json.Encode({ n = n })`, {}, CAMP + AWAY + 'QUESTS[800] = nil');
  assert.equal(en.quests, without.n);
  // A giver 600 yd away: not passed, so not kept.
  const far = run('enUS', 'NPCS[8800].spawns = { [331] = { { 50, 65 } } }');
  assert.equal(far.p800, false);
});

test('a quest giver right by the character is always offered, whatever the caps; one skipped is not forced in again', () => {
  const out = json(`
    -- Three complete quests in the log, handed in far away (always kept first), fill a cap of 3 stops.
    ns.Route.MAX_STOPS = 3
    local r = PLAN(true)
    local a = { p900 = r.stops.p900 ~= nil, nearPick = r.stops.p900 and r.stops.p900.nearPick or false }
    local d = ns.Route:Diagnostics()
    a.nearPickUps = d.nearPickUps or false
    a.nearby = d.nearbyLeftOut
    -- Skipped by the player: the next plan does not force it in.
    ns.Route:Skip(STEP_OF(r, "p900"))
    r = PLAN(true)
    a.again = r.stops.p900 ~= nil
    RESULT = ns.Json.Encode(a)`, {}, CAMP + `
    LOG = {}
    QUESTS[500] = nil
    ADD_QUEST(510, "Far One", 1440, 0.10, 0.90, true, 47)
    ADD_QUEST(511, "Far Two", 1440, 0.12, 0.90, true, 47)
    ADD_QUEST(512, "Far Three", 1440, 0.14, 0.90, true, 47)
    GIVER(8900, "Neighbour", 52, 50)
    OFFER(900, "Next Door", 47, 8900)
  `);
  assert.equal(out.p900, true);
  assert.equal(out.nearPick, true);
  assert.equal(out.nearPickUps, 'p900');
  assert.deepEqual(out.nearby, []);
  assert.equal(out.again, false);
});

test('on the way: a plan made in another zone gets the giver the character arrives at, once, in both languages', () => {
  const run = (locale, script) => json(`
    MAP, POS, ZONE, SUBZONE = 1413, { 0.5, 0.5 }, "The Barrens", ""
    -- An empty pool: the plan in the Barrens must leave Ashenvale out.
    ns.Route.POOL_MAX = 0
    local r = PLAN(true)
    local a = { before = r.stops.p900 ~= nil, later = false }
    ${script}
    RESULT = ns.Json.Encode(a)`, { LOCALE: locale }, CAMP + `
    LOG = {}
    QUESTS[500] = nil
    ADD_QUEST(520, "Barrens Work", 1413, 0.52, 0.50, false, 47)
    GIVER(8900, "Neighbour", 52, 50)
    OFFER(900, "Next Door", 47, 8900)
    GIVER(8901, "Elder", 53, 50)
    OFFER(901, "Higher Up", 50, 8901)
  `);
  const en = run('enUS', `
    GO(1440, 0.5, 0.5)
    WAIT(5)
    local cur = ns.Route:CurrentIndex(r)
    a.next = cur and r.steps[cur].stop or false
    a.p900 = r.stops.p900 ~= nil
    a.later = r.stops.p901 and r.stops.p901.forLater or false
    a.printed = {}
    for _, p in ipairs(PRINTED) do if p:find("added", 1, true) then a.printed[#a.printed + 1] = p end end
    -- Skipped: another look does not bring it back.
    ns.Route:Skip(STEP_OF(r, "p900"))
    NOW = NOW + 40
    FIRE("ZONE_CHANGED")
    WAIT(5)
    a.count = COUNT_STEPS(r, "p900")
    a.looks = r.looks.n`);
  assert.equal(en.before, false, 'the plan made in the Barrens left Ashenvale out');
  assert.equal(en.p900, true);
  assert.equal(en.next, 'p900', 'the nearest added comes first');
  assert.equal(en.later, true, 'a quest above the limit joins as for later');
  assert.equal(en.printed.length, 2);
  assert.match(en.printed[0], /Route: added Next Door, its quest giver is 80 yd away\./);
  assert.equal(en.count, 1);
  assert.equal(en.looks, 2);
  const es = run('esES', `
    GO(1440, 0.5, 0.5)
    WAIT(5)
    a.printed = PRINTED[#PRINTED - 1]`);
  assert.match(es.printed, /Ruta: añadida Next Door, quien la da está a 80 m\./);
  // In combat, or with re-sorting off: nothing.
  const combat = run('enUS', `
    InCombatLockdown = function() return true end
    GO(1440, 0.5, 0.5)
    WAIT(5)
    InCombatLockdown = function() return false end
    a.p900 = r.stops.p900 ~= nil`);
  assert.equal(combat.p900, false);
  const off = run('enUS', `
    ns.Route:SetOption("resort", false)
    GO(1440, 0.5, 0.5)
    WAIT(5)
    a.p900 = r.stops.p900 ~= nil`);
  assert.equal(off.p900, false);
  // Moved far without a zone change: a look once MOVE_GAP has passed.
  const moved = run('enUS', `
    WAIT(2)
    MAP, POS, ZONE = 1440, { 0.5, 0.5 }, "Ashenvale"
    NOW = NOW + 31
    WAIT(5)
    a.p900 = r.stops.p900 ~= nil
    a.moved = r.looks and r.looks.moved or 0`);
  assert.equal(moved.p900, true);
  assert.equal(moved.moved, 1);
});

test('nearby left out: each quest near the character a player would expect says why; completed, in the log, other levels, red and grey are not listed', () => {
  const run = (script = '') => json(`
    ${script}
    local r = PLAN(true)
    RESULT = ns.Json.Encode({ nearby = ns.Route:Diagnostics().nearbyLeftOut })`, {}, CAMP + `
    GIVER(8001, "Camp Elder", 53.75, 50)
    OFFER(603, "Too Red", 52, 8001)
    OFFER(607, "The Charge of the Dragonflights", 60, 8001)
    QUESTS[607].requiredLevel = 60
    OFFER(608, "Old Chore", 30, 8001)
    OFFER(604, "After Something", 47, 8001, { preQuestSingle = { 999 } })
    OFFER(605, "Done Already", 47, 8001)
    DONE[#DONE + 1] = 605
    GIVER(8003, "Ridge Elder", 50, 62.5)
    OFFER(606, "Ridge Errand", 50, 8003)
    OFFER(500, "Camp Work", 47, 8001)
  `);
  const out = run();
  assert.deepEqual(out.nearby, [
    'p604 After Something: rule preQuestSingle: one of: 999 not done',
    'p606 Ridge Errand: for later (+3): giver not within 400 yd of you or a stop, or past 4',
  ]);
  // With grey quests on, a grey one near the character is offered (in the plan, so not listed either).
  assert.ok(!run('ns.Route:SetOption("grey", true)').nearby.some((l) => /Old Chore/.test(l)));
});

test('nearby left out: a quest that can\'t be done alone is not expected (only on the way, or never); the pool\'s rule for one says why', () => {
  const out = json(`
    local r = PLAN(true)
    RESULT = ns.Json.Encode({ nearby = ns.Route:Diagnostics().nearbyLeftOut or false, has = r.stops.p130 ~= nil,
      dungeon = ns.Route:PoolReason(r, { id = 130, kind = "dungeon", level = 49 }, 2),
      elite = ns.Route:PoolReason(r, { id = 1, kind = "elite", level = 45 }, -2),
      easy = ns.Route:PoolReason(r, { id = 1, kind = "group", level = 43 }, -4),
      raid = ns.Route:PoolReason(r, { id = 1, kind = "raid", level = 47 }, 0),
      pvp = ns.Route:PoolReason(r, { id = 1, kind = "pvp", level = 47 }, 0) })`, {}, CAMP + `
    GIVER(8001, "Camp Elder", 53.75, 50)
    for i = 1, 16 do OFFER(700 + i, "Camp Chore " .. i, 47, 8001) end
    OFFER(130, "Lost for Words", 49, 8001)
  `);
  assert.equal(out.has, false);
  assert.deepEqual(out.nearby, [
    'p715 Camp Chore 15: giver 152 yd away: past the 8 always offered close by, and not in the 120 minutes by worth',
    'p716 Camp Chore 16: giver 152 yd away: past the 8 always offered close by, and not in the 120 minutes by worth']);
  assert.equal(out.dungeon, 'dungeon, only taken when it is right where you are or next to your other objectives');
  assert.equal(out.elite, 'elite and not easy (2 levels below you, needs 4)');
  assert.equal(out.easy, 'group quest, only taken when it is easy and right where you are or next to your other objectives');
  assert.equal(out.raid, 'raid, never planned');
  assert.equal(out.pvp, 'PvP, never planned');
});

test('nearby left out: the pool\'s reasons by level, past its bound, and none known', () => {
  const out = json(`
    local r = PLAN(true)
    ns.Route:SetOption("levelCap", 2)
    ns.Route.lastBuild.cap = 2
    local a = {}
    a.later = ns.Route:PoolReason(r, { id = 1 }, 3)
    a.hard = ns.Route:PoolReason(r, { id = 1 }, 5)
    r.pool = { read = 40, kept = 150, beyond = 12 }
    a.bound = ns.Route:PoolReason(r, { id = 1 }, 0)
    r.pool = { read = 40, kept = 32, beyond = 0 }
    a.none = ns.Route:PoolReason(r, { id = 1 }, 0)
    RESULT = ns.Json.Encode(a)`, {}, CAMP);
  assert.equal(out.later, 'for later (+3, limit +2): not in the pool');
  assert.equal(out.hard, 'level limit (+5, limit +2, for later up to +4)');
  assert.equal(out.bound, 'past the pool\'s bound (150 kept, 12 past; nearest the character\'s level first)');
  assert.equal(out.none, 'not in the pool (40 read, 32 kept) nor among the 15 quests read for the zone: no rule known');
});
