// How often a creature drops an item (QuestHelp.DropRate, dropMix), and the
// kills it makes of an item to collect (Route.WorkMinutes: kills per item =
// 100 / the rate, KILLS_PER_ITEM where nobody knows it): the time, the
// creatures' experience, the plan, and what the player is told.
import test from 'node:test';
import assert from 'node:assert/strict';
import { runLua } from './helpers.js';
import { BOOT, ROUTE_FILES, ROUTE_PRELUDE } from './route-game.js';

const json = (script, globals = {}, before = '') => JSON.parse(runLua(before + BOOT + script, globals, ROUTE_FILES, ROUTE_PRELUDE));
const near = (a, b, d = 0.01) => assert.ok(Math.abs(a - b) <= d, `${a} is not ${b}`);

// QuestieDB's tables as it ships them: text, percents, comments and all. A
// creature's key can be an item's number ([80002] in the first block). Two
// items drop only on their quest (CMANGOS): 80003, and 80010 at a flat 15%.
const TABLES = `
  WOWHEAD = [[return {
    [80001] = { -- Rare Part [80009]
        [70001] = 4.0,
        [70002] = 6.0,
        [80002] = 50.0,
    },
    [80002] = { -- Common Part
        [70003] = 80.0,
    },
    [80003] = { [70004] = 2.0, [70005] = 2.0 },
    [80004]={[70006]=2.0},
    [80005] = { [70001] = 10.0 },
    [80006] = { [70007] = 11.0 },
    [80010] = { -- Lion Blood
        [70011] = 29.5,
        [70012] = 22.5,
        [70013] = 15.0,
        [70015] = 29.5,
        [70016] = 4.0,
        [70017] = 29.5,
        [70018] = 2307.1429,
    },
}]]
  CMANGOS = [[return {
    [80003] = { [70004] = 40.0 },
    [80010] = { -- Lion Blood
        [70011] = 15.0,
        [70012] = 15.0,
        [70013] = 15.0,
        [70014] = 15.0,
        [70015] = 15.0,
        [70016] = 15.0,
        [70017] = 15.0,
        [70018] = 15.0,
    },
}]]
  SUPPORT = { QuestieClassicItemDrops = { wowheadData = WOWHEAD, cmangosData = CMANGOS },
    QuestieItemDropCorrections = { Era = { [80004] = { [70006] = 25 }, [80002] = { [70003] = -1 },
      [80010] = { [70015] = -2, [70016] = -1, [70017] = 10 } } } }
  LibQuestieDB.Support = { Get = function(name) return SUPPORT[name] end }
`;

test('the rate: corrections first, then for an item of the quest-only table the higher of its number and Wowhead\'s (none for a creature it lacks), then Wowhead', () => {
  const rates = `
    local R = ns.QuestHelp.DropRate
    local function s(v) return v or "-" end
    RESULT = ns.Json.Encode({ from = (ns.QuestHelp.DropRows(80001) or {}).from or "-", wow = s(R(80001, 70001)), none = s(R(80001, 70009)), noItem = s(R(80009, 1)),
      key = s(R(80002, 70003)), quest = s(R(80003, 70004)), questOther = s(R(80003, 70005)), fixed = s(R(80004, 70006)),
      higher = s(R(80010, 70011)), equal = s(R(80010, 70013)), questAlone = s(R(80010, 70014)), over = s(R(80010, 70018)),
      namesQuest = s(R(80010, 70015)), namesWow = s(R(80010, 70016)), fixedQuest = s(R(80010, 70017)) })`;
  const want = { wow: 4, none: '-', noItem: '-', key: 80, quest: 40, questOther: '-', fixed: 25,
    // A flat 15% in the quest-only table, by what Wowhead has (29.5, 15, nothing, 2307) ...
    higher: 29.5, equal: 15, questAlone: 15, over: 100,
    // ... and by the correction: -2 (Wowhead 29.5), -1 (Wowhead 4), a percent (Wowhead 29.5).
    namesQuest: 15, namesWow: 4, fixedQuest: 10 };
  assert.deepEqual(json(rates, {}, TABLES), { from: 'QuestieDB', ...want });
  // Questie started: its own tables, the same answers.
  assert.deepEqual(json(rates, {}, `${TABLES}
    local db = { tableWowhead = load(WOWHEAD)(), tablePserver = load(CMANGOS)(), tableCorrections = SUPPORT.QuestieItemDropCorrections.Era }
    QuestieLoader = { ImportModule = function(_, name) return name == "DropDB" and db or {} end }
    LibQuestieDB.Support = nil`), { from: 'Questie', ...want });
  assert.deepEqual(json(rates), { from: '-', ...Object.fromEntries(Object.keys(want).map((k) => [k, '-'])) });
});

// Level 53 in Ashenvale: three ordinary quests, and item quests near them.
const WORLD = `
  for k in pairs(QUESTS) do QUESTS[k] = nil end
  LOG, COMPLETE, NEXT_WAYPOINT, UIMAP, ONMAP, OBJECTIVES = {}, {}, {}, {}, {}, {}
  LEVEL = 53
  MAP, POS, ZONE, SUBZONE = 1440, { 0.5, 0.5 }, "Ashenvale", ""
  function DROPPER(npc, n, area)
    local pts = {}
    for i = 1, n do pts[i] = { 60 + (i % 6) * 0.5, 50 + math.floor(i / 6) * 0.5 } end
    NPCS[npc] = { name = "Dropper " .. npc, minLevel = 53, maxLevel = 53, spawns = { [area or 331] = pts } }
  end
  function QUEST(id, name, objectives, text)
    NPCS[40000 + id] = { name = "Giver " .. id, friendlyToFaction = "H", spawns = { [331] = { { 58, 50 } } } }
    QUESTS[id] = QUEST_ROW(name, 331, 53, 40000 + id, { objectives = objectives, finishedBy = { { 40000 + id } }, objectivesText = text })
  end
  DROPPER(70001, 30); DROPPER(70002, 10); DROPPER(70003, 30); DROPPER(70007, 30); DROPPER(70008, 5, 17)
  ITEMS[80001] = { name = "Rare Part", npcDrops = { 70001, 70002, 70008 } }
  ITEMS[80002] = { name = "Common Part", npcDrops = { 70003 } }
  ITEMS[80006] = { name = "Mid Part", npcDrops = { 70007 } }
  ITEMS[80007] = { name = "Unknown Part", npcDrops = { 70003 } }
  OBJECTS[90001] = { name = "Crate", spawns = { [331] = { { 60, 50 } } } }
  ITEMS[80005] = { name = "Crated Part", npcDrops = { 70001 }, objectDrops = { 90001 } }
  for i = 1, 7 do
    DROPPER(60100 + i, 20)
    QUEST(3000 + i, "Camp " .. i, { { { 60100 + i } } })
  end
`;
const RARE = 'QUEST(4001, "Rare Errand", { nil, nil, { { 80001 } } }, "Bring 30 Rare Part.")';
const COMMON = 'QUEST(4002, "Common Errand", { nil, nil, { { 80002 } } }, "Bring 30 Common Part.")';

test('the work: kills per item by the rates of the creatures there, by their spawns; the respawns by the kills; as before without a rate', () => {
  const out = json(`
    local QH, R = ns.QuestHelp, ns.Route
    local raw = QH:Needs({ 4001, 4002, 4003, 4004 })
    local a = {}
    for _, q in ipairs({ 4001, 4002, 4003, 4004 }) do
      local n = R.NeedOf(raw[q])
      local m, k, g = R.WorkMinutes({ kind = "objective", q = q, lvl = 53, rel = 0 }, n, nil, 10, 1, 53)
      a[#a + 1] = { m = m, kills = k / R.KillXp(53, 53), grind = g, drops = R.DropWork(n) or false }
    end
    -- In the log, 28 of 30 done: the work of the two left.
    local n = R.NeedOf(raw[4001], { { text = "rare part: 28/30", need = 30, left = 2 } })
    a[#a + 1] = { k = R.DropWork(n)[1].k }
    RESULT = ns.Json.Encode(a)`, {}, `${TABLES}${WORLD}${RARE}\n${COMMON}
    QUEST(4003, "Unknown Errand", { nil, nil, { { 80007 } } }, "Bring 30 Unknown Part.")
    QUEST(4004, "Crated Errand", { nil, nil, { { 80005 } } }, "Bring 30 Crated Part.")`);
  // (30 x 4% + 10 x 6%) / 40 = 4.5%: 22.2 kills each, 667 in all; the Barrens' creature not counted.
  near(out[0].kills, 666.67, 0.1);
  near(out[0].m, 30 * (0.7 + (100 / 4.5 - 1.5) * 0.4), 0.05);
  assert.ok(out[0].grind > 200 && out[0].grind < out[0].m);
  assert.deepEqual(out[0].drops, [{ n: 'Rare Part', c: 30, k: 667, lo: 4, hi: 6 }]);
  near(out[1].kills, 37.5, 0.1);
  near(out[1].m, 30 * (0.7 - 0.25 * 0.4), 0.05);
  assert.equal(out[1].grind, 0);
  near(out[2].m, 21, 0.01);
  near(out[2].kills, 45, 0.1);
  assert.equal(out[2].drops, false);
  near(out[3].kills, 45, 0.1);
  assert.equal(out[3].drops, false, 'a crate there gives it too: nobody has to kill for it');
  assert.equal(out[4].k, 44);
});

test('the work of a quest-only item: the kills by Wowhead\'s rates where those are higher, and the text names them', () => {
  const out = json(`
    local QH, R = ns.QuestHelp, ns.Route
    local n = R.NeedOf(QH:Needs({ 4010 })[4010])
    local _, k = R.WorkMinutes({ kind = "objective", q = 4010, lvl = 53, rel = 0 }, n, nil, 10, 1, 53)
    local drops = R.DropWork(n)
    RESULT = ns.Json.Encode({ kills = k / R.KillXp(53, 53), drops = drops, text = R.DropText(drops[1]) })`, {}, `${TABLES}${WORLD}
    DROPPER(70011, 30); DROPPER(70012, 10)
    ITEMS[80010] = { name = "Lion Blood", npcDrops = { 70011, 70012 } }
    QUEST(4010, "Blood Errand", { nil, nil, { { 80010 } } }, "Bring 10 Lion Blood.")`);
  // (30 x 29.5% + 10 x 22.5%) / 40 = 27.75%: 3.6 kills each. By the flat 15%: 67 in all.
  near(out.kills, 36.04, 0.1);
  assert.deepEqual(out.drops, [{ n: 'Lion Blood', c: 10, k: 36, lo: 22.5, hi: 29.5 }]);
  assert.equal(out.text, 'about 36 kills for 10 Lion Blood (drops 23 to 30% of the time)');
});

test('the mix: creatures that drop it over three times less often than the one that gives the most there are left out; a rare creature is not the measure', () => {
  // Each: { rate, spawn points in Ashenvale, rare }, and the kills per item, lowest and highest rate it makes.
  const items = {
    // Raptor Heads: 85 and 59% from those they are for, 6 and 2% from kills off the quest.
    heads: [[[85, 30], [59, 10], [6, 40], [2, 20]], [40 / 31.4, 59, 85]],
    third: [[[90, 10], [30, 10]], [100 / 60, 30, 90]],
    underThird: [[[90, 10], [29.9, 10]], [100 / 90, 90, 90]],
    // The most by spawn points x rate, not the best rate.
    common: [[[100, 1], [20, 30]], [31 / 7, 20, 100]],
    rare: [[[100, 1, true], [3, 30]], [31 / 1.9, 3, 100]],
    onlyRare: [[[10, 1, true], [90, 1, true]], [100 / 90, 90, 90]],
    first: [[[2, 40], [80, 10]], [1.25, 80, 80]],
  };
  const list = Object.entries(items);
  const out = json(`
    local rates = {}
    ${list.map(([, [from]], i) => `
      ITEMS[${81000 + i}] = { name = "Trophy ${i}", npcDrops = {} } rates[${81000 + i}] = {}
      ${from.map(([rate, points, rare], k) => { const npc = 71000 + i * 10 + k; return `
        DROPPER(${npc}, ${points}) NPCS[${npc}].rank = ${rare ? 4 : 0} rates[${81000 + i}][${npc}] = ${rate}
        table.insert(ITEMS[${81000 + i}].npcDrops, ${npc})`; }).join('')}
      QUEST(${4100 + i}, "Trophies ${i}", { nil, nil, { { ${81000 + i} } } }, "Bring 10 Trophy ${i}.")`).join('')}
    SUPPORT.QuestieItemDropCorrections.Era = rates
    local a = {}
    for i = 0, ${list.length - 1} do
      local d = ns.QuestHelp:Needs({ 4100 + i })[4100 + i].targets[1].drop
      a[#a + 1] = { d.kills, d.lo, d.hi }
    end
    RESULT = ns.Json.Encode(a)`, {}, `${TABLES}${WORLD}`);
  list.forEach(([name, [, want]], i) => want.forEach((v, k) => assert.ok(Math.abs(out[i][k] - v) < 0.006, `${name}: ${out[i]} is not ${want}`)));
});

test('the plan: an item that seldom drops is left out and says why; one that often drops goes in, with its kills in the details', () => {
  const run = (locale) => json(`
    local r = PLAN(true)
    local d = ns.Route:Diagnostics()
    local a = { rare = r.stops.o4001 ~= nil, common = r.stops.o4002 ~= nil, line = d.dropRates, details = {}, reason = ns.Route:RouteReason(r, 4001, 0) }
    for _, e in ipairs(r.verdicts and r.verdicts.list or {}) do if e.q == 4001 then a.verdict = ns.Route.VerdictText(e) end end
    for i, st in ipairs(r.steps) do
      if st.stop == "o4002" or st.stop == "p4002" or st.stop == "t4002" then a.details[st.kind] = ns.Route:DetailsText(i) end
    end
    RESULT = ns.Json.Encode(a)`, { LOCALE: locale }, `${TABLES}${WORLD}${RARE}\n${COMMON}`);
  const en = run('enUS');
  assert.equal(en.rare, false);
  assert.equal(en.common, true);
  assert.match(en.verdict, /; about 670 kills for 30 Rare Part \(drops 4 to 6% of the time\)$/);
  assert.match(en.reason, /; about 670 kills for 30 Rare Part/);
  assert.match(en.details.objective, /\nAbout 38 kills for 30 Common Part \(drops 80% of the time\)\.\n/);
  assert.match(en.details.pickup, /About 38 kills/);
  assert.doesNotMatch(en.details.turnin, /kills/);
  assert.match(en.line, /^2 items by their drop rate, 0 without one \(1\.5 kills each\); rates from QuestieDB; in the plan: o4002 30 Common Part 38 kills \(80\.0-80\.0%\)$/);
  const es = run('esES');
  assert.match(es.verdict, /; unas 670 muertes para 30 Rare Part \(cae entre el 4 y el 6% de las veces\)$/);
  assert.match(es.details.objective, /Unas 38 muertes para 30 Common Part \(cae el 80% de las veces\)\./);
});

test('a grind never fills the plan\'s least minutes: it needs the plan\'s bar even next to the camp, or nothing better to do', () => {
  const MID = 'QUEST(4006, "Mid Errand", { nil, nil, { { 80006 } } }, "Bring 30 Mid Part.")';
  const run = (extra) => json(`
    local r = PLAN(true)
    RESULT = ns.Json.Encode({ mid = r.stops.o4006 ~= nil, minutes = r.minutes, least = r.minMinutes })`, {}, `${TABLES}${WORLD}${MID}\n${extra}`);
  const camp = run('');
  assert.equal(camp.mid, false, 'two hours of killing at an 11% drop, by quests worth twice as much');
  assert.ok(camp.minutes < camp.least + 15);
  assert.equal(run('for i = 1, 7 do QUESTS[3000 + i] = nil end').mid, true, 'nothing else in the world: the best there is');
});

test('picked up after the plan: a grind the plan has no room for stays out, and the note says why', () => {
  const out = json(`
    QUESTS[4001].requiredLevel, QUESTS[4002].requiredLevel = 60, 60
    local r = PLAN(true)
    r.aside = nil
    ACCEPT(4001, "Rare Errand", 53)
    local a = { rare = r.stops.o4001 ~= nil, text = ns.Route:AsideText(r) }
    r.aside = nil
    ACCEPT(4002, "Common Errand", 53)
    a.common = r.stops.o4002 ~= nil
    RESULT = ns.Json.Encode(a)`, {}, `${TABLES}${WORLD}${RARE}\n${COMMON}`);
  assert.equal(out.rare, false);
  assert.equal(out.text, 'You picked up Rare Errand, which the route leaves out: about 670 kills for 30 Rare Part (drops 4 to 6% of the time).');
  assert.equal(out.common, true);
});
