// Repeatable quests in the quest route (QuestHelp.lua, Route.lua, route.js):
// a quest that can be done again is planned the first time, while it still
// gives its full experience, like any other quest; a repeat (done before) is
// never planned, nor is any daily or weekly quest (QuestHelp.Repeatable: the
// game's C_QuestLog.IsRepeatableQuest, the quest log's frequency, quest
// givers' windows, Questie, QuestieDB's fields). Done before: for a quest in
// the log the game gives it no experience; for one to pick up the game flags
// it completed or the addon's record of quests turned in has it. A complete
// repeat is still handed in, at 0 experience. These tests are about the first
// time: the option "Skip repeatable quests" (on by default) is turned off in
// them; route-repeatables-option.test.js has the option. Each zone map is
// 4000 yd across: one map unit is 40 yd.
import test from 'node:test';
import assert from 'node:assert/strict';
import { runLua } from './helpers.js';
import { buildRouteSystem } from '../src/route.js';
import { BOOT, ROUTE_FILES, ROUTE_PRELUDE } from './route-game.js';

const lua = (script, globals = {}, before = '') => runLua(before + BOOT + script, globals, ROUTE_FILES, ROUTE_PRELUDE);
const json = (script, globals, before) => JSON.parse(lua(script, globals, before));

// Level 30 at (30, 50) in Ashenvale; a camp of four quests at (50, 50), their
// creatures at (60, 50). QUEST: a quest given and handed in at (x, y), its
// creatures at (bx, by). REPEAT: the quests the game calls repeatable
// (C_QuestLog.IsRepeatableQuest); XP_OF: the game's experience for a quest in
// the log (900 unless said). The quest log carries each quest's frequency,
// and the client has Enum.QuestFrequency, as Forever's does.
const WORLD = `
  for k in pairs(QUESTS) do QUESTS[k] = nil end
  LOG, COMPLETE, NEXT_WAYPOINT, UIMAP, ONMAP, OBJECTIVES = {}, {}, {}, {}, {}, {}
  LEVEL = 30
  MAP, POS, ZONE, SUBZONE = 1440, { 0.3, 0.5 }, "Ashenvale", ""
  function QUEST(id, name, level, x, y, bx, by)
    NPCS[40000 + id] = { name = "Giver " .. id, friendlyToFaction = "H", spawns = { [331] = { { x, y } } } }
    NPCS[50000 + id] = { name = "Beast " .. id, spawns = { [331] = { { bx, by }, { bx + 1, by } } } }
    QUESTS[id] = QUEST_ROW(name, 331, level, 40000 + id, { objectives = { { { 50000 + id } } }, finishedBy = { { 40000 + id } } })
  end
  for i = 1, 4 do QUEST(3000 + i, "Camp " .. i, 30, 50, 50, 60, 50) end
  function IN_PLAN(r, q) return (r.stops["p" .. q] or r.stops["o" .. q] or r.stops["t" .. q]) ~= nil end
  REPEAT, XP_OF = {}, {}
  C_QuestLog.IsRepeatableQuest = function(id) return REPEAT[id] == true end
  GetQuestLogRewardXP = function(id) return XP_OF[id] or 900 end
  Enum = { QuestFrequency = { Default = 0, Daily = 1, Weekly = 2, ResetByScheduler = 3 } }
  C_QuestLog.GetInfo = function(i)
    local e = LOG[i]
    if not e then return nil end
    if e.header then return { isHeader = true, title = e.header } end
    return { title = e.title, questID = e.id, level = e.level, suggestedGroup = e.group or 0, frequency = e.frequency }
  end
`;

// To pick up by the character (30, 50), all repeatable in QuestieDB
// (specialFlags 1): 3601 never done; 3602 flagged completed by the game
// (C_QuestLog.IsQuestFlaggedCompleted, not in its list of completed quests);
// 3603 in the addon's record of quests turned in. 3604 daily and 3605
// weekly (QuestieDB's questFlags); 3606 a normal quest.
const BY_YOU = `
  QUEST(3601, "First Time Errand", 30, 30.5, 50, 31, 50)
  QUEST(3602, "Flagged Errand", 30, 30.5, 51, 31, 51)
  QUEST(3603, "Recorded Errand", 30, 30.5, 49, 31, 49)
  QUEST(3604, "Daily Errand", 30, 30.5, 52, 31, 52)
  QUEST(3605, "Weekly Errand", 30, 30.5, 48, 31, 48)
  QUEST(3606, "Plain Errand", 30, 30.5, 53, 31, 53)
  for _, id in ipairs({ 3601, 3602, 3603 }) do QUESTS[id].specialFlags = 1 end
  QUESTS[3604].questFlags = 4096
  QUESTS[3605].questFlags = 32768
  FLAGGED = { [3602] = true }
  C_QuestLog.IsQuestFlaggedCompleted = function(id) return DONE_SET[id] or FLAGGED[id] or false end
`;

test('to pick up: a repeatable quest never done is planned; one flagged completed or in the record is not; daily and weekly never; a normal one is unaffected', () => {
  const run = (locale) => json(`
    -- (First times planned: the option "Skip repeatable quests" off.)
    ns.Route:SetOption("repeatables", false)
    ns.Core:CharData().questsDone = { [3603] = { t = "Recorded Errand", z = "Ashenvale", d = "2026-12-01" } }
    local r = PLAN(true)
    local d = ns.Route:Diagnostics()
    local payload = ns.Route:Payload(r)
    local sent = {}
    for _, s in ipairs(payload.stops) do sent[#sent + 1] = s.id end
    local a = { excluded = r.excluded, left = ns.Route:ExcludedText(r), nearby = d.nearbyLeftOut or {}, sent = sent, line = d.repeatable or false,
      why = { ns.Route:RouteReason(r, 3604, 0), ns.Route:RouteReason(r, 3605, 0) } }
    for _, q in ipairs({ 3601, 3602, 3603, 3604, 3605, 3606 }) do a[tostring(q)] = IN_PLAN(r, q) end
    for _, z in ipairs(r.outlook) do if z.name == "Ashenvale" then a.quests = z.quests end end
    RESULT = ns.Json.Encode(a)`, { LOCALE: locale }, WORLD + BY_YOU);
  const en = run('enUS');
  assert.equal(en['3601'], true, 'never done: planned like any other quest');
  assert.equal(en['3602'], false, 'flagged completed by the game: a repeat');
  assert.equal(en['3603'], false, 'in the record of quests turned in: a repeat');
  assert.equal(en['3604'], false, 'daily');
  assert.equal(en['3605'], false, 'weekly');
  assert.equal(en['3606'], true, 'a normal quest is unaffected');
  assert.equal(en.quests, 6, 'Zones ahead: the camp, the first time and the normal quest');
  assert.deepEqual([en.excluded.daily, en.excluded.weekly, en.excluded.repeat], [1, 1, undefined],
    'the repeats never reach the plan (the availability rules leave out what is done), the daily and weekly ones are counted');
  assert.equal(en.left, 'Left out: 1 daily, 1 weekly.');
  assert.deepEqual(en.why, ['daily: the route doesn\'t plan daily quests', 'weekly: the route doesn\'t plan weekly quests']);
  assert.ok(!en.sent.some((id) => /^[pot]360[2345]$/.test(id)), en.sent.join());
  assert.ok(en.sent.includes('p3601') && en.sent.includes('p3606'));
  assert.ok(!en.nearby.some((l) => /360[2345]/.test(l)), en.nearby.join('\n'));
  assert.match(en.line, /3601 first time \(questiedb\)/);
  assert.match(en.line, /3604 daily \(questiedb\)/);
  assert.match(en.line, /3605 weekly \(questiedb\)/);
  const es = run('esES');
  assert.equal(es.left, 'Fuera de la ruta: 1 diarias, 1 semanales.');
});

test('in the log: a first time is planned at its experience, a repeat (no experience from the game) is not, a complete repeat is handed in at 0; daily and weekly never', () => {
  const run = (locale) => json(`
    -- (First times planned: the option "Skip repeatable quests" off.)
    ns.Route:SetOption("repeatables", false)
    ADD_QUEST(3611, "Again In Log", 1440, 0.31, 0.50, false, 30)
    REPEAT[3611], XP_OF[3611] = true, 0
    ADD_QUEST(3612, "Again Done", 1440, 0.31, 0.51, true, 30)
    REPEAT[3612], XP_OF[3612] = true, 0
    ADD_QUEST(3613, "Daily Chore", 1440, 0.31, 0.52, false, 30)
    LOG[#LOG].frequency = 1
    ADD_QUEST(3614, "Weekly Chore", 1440, 0.31, 0.53, false, 30)
    LOG[#LOG].frequency = 2
    ADD_QUEST(3615, "First Time In Log", 1440, 0.31, 0.54, false, 30)
    REPEAT[3615], XP_OF[3615] = true, 4700
    -- Opened by the repeat in the log (and given by the character).
    QUEST(3616, "After Again", 30, 30.5, 52, 31, 52)
    QUESTS[3616].preQuestSingle = { 3611 }
    local r = PLAN(true)
    local log = ns.Route.Log()
    RESULT = ns.Json.Encode({ o3611 = r.stops.o3611 ~= nil, t3611 = r.stops.t3611 ~= nil, t3612 = r.stops.t3612 ~= nil,
      xp3612 = r.stops.t3612 and r.stops.t3612.xp, est3612 = r.stops.t3612 and r.stops.t3612.xpEst or false,
      daily = IN_PLAN(r, 3613), weekly = IN_PLAN(r, 3614), first = r.stops.o3615 ~= nil, xp3615 = r.stops.o3615 and r.stops.o3615.xp,
      follow = IN_PLAN(r, 3616), excluded = r.excluded, left = ns.Route:ExcludedText(r), why = ns.Route:RouteReason(r, 3611, 0),
      leave = { ns.Route:OptionsLeaveOut(log[3611]) or false, ns.Route:OptionsLeaveOut(log[3612]) or false, ns.Route:OptionsLeaveOut(log[3615]) or false } })`,
  { LOCALE: locale }, WORLD);
  const en = run('enUS');
  assert.equal(en.o3611, false, 'a repeat: no work planned');
  assert.equal(en.t3611, false, 'nor its hand-in');
  assert.equal(en.t3612, true, 'complete: handed in (by the character)');
  assert.equal(en.xp3612, 0, 'at the 0 experience the game gives');
  assert.equal(en.est3612, false, 'not an estimate');
  assert.equal(en.daily, false);
  assert.equal(en.weekly, false);
  assert.equal(en.first, true, 'a first time: planned');
  assert.equal(en.xp3615, 4700);
  assert.equal(en.follow, false, 'a follow-up of a repeat is not brought in for it');
  assert.deepEqual([en.excluded.repeat, en.excluded.daily, en.excluded.weekly], [1, 1, 1]);
  assert.equal(en.left, 'Left out: 1 repeatable, done before, 1 daily, 1 weekly.');
  assert.equal(en.why, 'repeatable, already done: the route doesn\'t plan repeats');
  assert.deepEqual(en.leave, ['repeat', false, false]);
  const es = run('esES');
  assert.equal(es.left, 'Fuera de la ruta: 1 repetibles ya hechas, 1 diarias, 1 semanales.');
  const reasons = json(`
    local en, es = ns.Locales.en, ns.Locales.es
    RESULT = ns.Json.Encode({ ns.Route.KindReason("repeat", nil, es), ns.Route.KindReason("daily", nil, es), ns.Route.KindReason("weekly", nil, es) })`);
  assert.deepEqual(reasons, ['repetible, ya hecha: la ruta no planea repeticiones', 'diaria: la ruta no planea misiones diarias',
    'semanal: la ruta no planea misiones semanales']);
});

test('each source on its own: the game, the quest log\'s frequency, a quest giver\'s window, Questie, QuestieDB; daily and weekly, a first time and a repeat', () => {
  const out = json(`
    -- (First times planned: the option "Skip repeatable quests" off.)
    ns.Route:SetOption("repeatables", false)
    local R, K = ns.QuestHelp.Repeatable, ns.QuestHelp.Kind
    local function both(id, inLog) local as, by = R(id, inLog); return { as or false, by or false } end
    local a = {}
    -- The game: repeatable; a first time to pick up, a repeat once in the record.
    REPEAT[3620] = true
    a.game = both(3620)
    ns.Core:CharData().questsDone = { [3620] = { t = "x" } }
    a.gameDone = both(3620)
    -- In the log: the game's experience says it (0: a repeat).
    a.inLog = { both(3620, { xp = 4700 }), both(3620, { xp = 0 }), both(3620, {}) }
    -- The quest log's frequency: daily, weekly, reset by the scheduler (daily); not the default.
    a.log = { both(3690, { frequency = 1 }), both(3690, { frequency = 2 }), both(3690, { frequency = 3 }), both(3690, { frequency = 0 }) }
    -- A quest giver's window (gossip): offered and taken back; the greeting window.
    C_GossipInfo = {
      GetAvailableQuests = function() return { { questID = 3621, repeatable = true }, { questID = 3622, frequency = 1 }, { questID = 3623, frequency = 0 } } end,
      GetActiveQuests = function() return { { questID = 3624, frequency = 2 } } end,
    }
    FIRE("GOSSIP_SHOW")
    GetNumAvailableQuests = function() return 2 end
    GetAvailableQuestInfo = function(i) if i == 1 then return false, 2, false, false, 3625 end return false, 0, true, false, 3626 end
    FIRE("QUEST_GREETING")
    a.gossip = { both(3621), both(3622), both(3623), both(3624), both(3625), both(3626) }
    a.seen = { ns.db.repeatableSeen.n, ns.db.repeatableSeen.ids[3622], ns.db.repeatableSeen.ids[3621] }
    -- Saved by 1.26.0 (true): repeatable.
    ns.db.repeatableSeen.ids[3627] = true
    a.old = both(3627)
    -- Questie's own checks.
    QuestieLoader = { ImportModule = function(_, name)
      if name == "QuestieDB" then return { IsDoable = function() return true end,
        IsRepeatable = function(id) return id == 3631 end, IsDailyQuest = function(id) return id == 3632 end,
        IsWeeklyQuest = function(id) return id == 3633 end } end
      return {}
    end }
    a.questie = { both(3631), both(3632), both(3633), both(3634) }
    -- QuestieDB's fields: specialFlags bit 1; questFlags daily, weekly; an event's flag is not repeatable.
    for id, f in pairs({ [3641] = { specialFlags = 1 }, [3642] = { questFlags = 4096 }, [3643] = { questFlags = 32768 }, [3644] = { specialFlags = 2 } }) do
      QUESTS[id] = QUEST_ROW("Flags " .. id, 331, 30, 900, f)
    end
    a.questiedb = { both(3641), both(3642), both(3643), both(3644) }
    -- The kinds: daily, weekly and repeats first, whatever else they are (a dungeon quest); a first time is no kind.
    TAGS[3622], TAGS[3641] = { tagID = 81 }, { tagID = 81 }
    a.kind = { K(3622) or false, K(3624) or false, K(3620) or false, K(3641) or false, K(3690, nil, { frequency = 1 }) or false }
    -- Without Enum.QuestFrequency a frequency is never guessed.
    Enum = nil
    a.noEnum = both(3690, { frequency = 1 })
    RESULT = ns.Json.Encode(a)`, {}, WORLD);
  assert.deepEqual(out.game, ['first time', 'game']);
  assert.deepEqual(out.gameDone, ['repeat', 'game']);
  assert.deepEqual(out.inLog, [['first time', 'game'], ['repeat', 'game'], ['first time', 'game']], 'no number from the game: not known to be done');
  assert.deepEqual(out.log, [['daily', 'log'], ['weekly', 'log'], ['daily', 'log'], [false, false]]);
  assert.deepEqual(out.gossip, [['first time', 'gossip'], ['daily', 'gossip'], [false, false], ['weekly', 'gossip'], ['weekly', 'gossip'],
    ['first time', 'gossip']]);
  assert.deepEqual(out.seen, [5, 'daily', 'repeatable']);
  assert.deepEqual(out.old, ['first time', 'gossip']);
  assert.deepEqual(out.questie, [['first time', 'questie'], ['daily', 'questie'], ['weekly', 'questie'], [false, false]]);
  assert.deepEqual(out.questiedb, [['first time', 'questiedb'], ['daily', 'questiedb'], ['weekly', 'questiedb'], [false, false]]);
  assert.deepEqual(out.kind, ['daily', 'weekly', 'repeat', 'dungeon', 'daily'], '3641 never done: a dungeon quest like any other');
  assert.deepEqual(out.noEnum, [false, false]);
});

test('a quest seen daily at a quest giver stays out of the next plan, also after a reload', () => {
  const world = WORLD + BY_YOU + 'QUESTS[3601].specialFlags = 0\n';
  const first = json(`
    C_GossipInfo = { GetAvailableQuests = function() return { { questID = 3601, frequency = 1 } } end }
    FIRE("GOSSIP_SHOW")
    local r = PLAN(true)
    RESULT = ns.Json.Encode({ daily = IN_PLAN(r, 3601), plain = IN_PLAN(r, 3606), saved = SERIALIZE(ForeverAICompanion_DB) })`, {}, world);
  assert.equal(first.daily, false);
  assert.equal(first.plain, true);
  const after = json(`
    local r = PLAN(true)
    RESULT = ns.Json.Encode({ daily = IN_PLAN(r, 3601), as = ns.QuestHelp.Repeatable(3601) or false })`, { SAVED: first.saved },
  'ForeverAICompanion_DB = assert(load("return " .. SAVED))()\n' + world);
  assert.equal(after.daily, false);
  assert.equal(after.as, 'daily');
});

test('picked up: a repeat, a daily and a weekly quest get an out-of-date note in both languages; a first time joins the route; the AI is told', () => {
  const run = (locale) => json(`
    -- (First times planned: the option "Skip repeatable quests" off.)
    ns.Route:SetOption("repeatables", false)
    local r = PLAN(true)
    local a = {}
    local function pick(id, title, key, freq)
      r.stale = nil
      LOG[#LOG + 1] = { id = id, title = title, level = 30, frequency = freq }
      FIRE("QUEST_ACCEPTED", id)
      FIRE("QUEST_LOG_UPDATE")
      a[key] = ns.Route:StaleText(r) or false
    end
    REPEAT[3651], XP_OF[3651] = true, 0
    pick(3651, "Runecloth Again", "repeat")
    pick(3652, "Daily Delivery", "daily", 1)
    pick(3653, "Weekly Bounty", "weekly", 2)
    REPEAT[3654], XP_OF[3654] = true, 1500
    pick(3654, "First Runecloth", "first")
    RESULT = ns.Json.Encode(a)`, { LOCALE: locale }, WORLD);
  const en = run('enUS');
  assert.equal(en.repeat, 'Out of date: you picked up Runecloth Again, a repeatable quest you have done before. The route doesn\'t plan repeats.');
  assert.equal(en.daily, 'Out of date: you picked up Daily Delivery, a daily quest. The route doesn\'t plan daily or weekly quests.');
  assert.equal(en.weekly, 'Out of date: you picked up Weekly Bounty, a weekly quest. The route doesn\'t plan daily or weekly quests.');
  // (A first time is a quest like any other: no place known for its work in this world, so the plain note.)
  assert.equal(en.first, 'Out of date: you picked up First Runecloth, which is not in the route. Plan again to include it.');
  const es = run('esES');
  assert.equal(es.repeat, 'Desactualizada: recogiste Runecloth Again, una misión repetible que ya hiciste. La ruta no planea repeticiones.');
  assert.equal(es.daily, 'Desactualizada: recogiste Daily Delivery, una misión diaria. La ruta no planea misiones diarias ni semanales.');
  assert.equal(es.weekly, 'Desactualizada: recogiste Weekly Bounty, una misión semanal. La ruta no planea misiones diarias ni semanales.');
  assert.match(buildRouteSystem('en'), /"excluded": how many quests the addon left out \(.*"repeat" \(a repeatable quest already done\), daily and weekly: never planned/);
});
