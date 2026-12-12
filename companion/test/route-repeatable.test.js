// Repeatable quests in the quest route (QuestHelp.lua, Route.lua, route.js):
// a quest that can be done again, daily and weekly ones included, is never
// planned (QuestHelp.Repeatable: the game's C_QuestLog.IsRepeatableQuest,
// the quest log's frequency, quest givers' windows, Questie, QuestieDB's
// fields); a complete one is handed in like any other. Each zone map is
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
// (C_QuestLog.IsRepeatableQuest). The quest log carries each quest's
// frequency, and the client has Enum.QuestFrequency, as Forever's does.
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
  REPEAT = {}
  C_QuestLog.IsRepeatableQuest = function(id) return REPEAT[id] == true end
  Enum = { QuestFrequency = { Default = 0, Daily = 1, Weekly = 2, ResetByScheduler = 3 } }
  C_QuestLog.GetInfo = function(i)
    local e = LOG[i]
    if not e then return nil end
    if e.header then return { isHeader = true, title = e.header } end
    return { title = e.title, questID = e.id, level = e.level, suggestedGroup = e.group or 0, frequency = e.frequency }
  end
`;

// By the character (30, 50): 3601 repeatable (the game), 3602 normal, 3603
// repeatable by QuestieDB's specialFlags (so not even available to pick up).
const BY_YOU = `
  QUEST(3601, "Again Errand", 30, 30.5, 50, 31, 50)
  REPEAT[3601] = true
  QUEST(3602, "Plain Errand", 30, 30.5, 51, 31, 51)
  QUEST(3603, "Flagged Errand", 30, 30.5, 49, 31, 49)
  QUESTS[3603].specialFlags = 1
`;

test('a repeatable quest offered by the character is not planned, counted and explained; a normal one next to it is; the AI never sees it', () => {
  const run = (locale) => json(`
    local r = PLAN(true)
    local d = ns.Route:Diagnostics()
    local payload = ns.Route:Payload(r)
    local sent = {}
    for _, s in ipairs(payload.stops) do sent[#sent + 1] = s.id end
    local a = { again = IN_PLAN(r, 3601), plain = IN_PLAN(r, 3602), flagged = IN_PLAN(r, 3603), excluded = r.excluded,
      left = ns.Route:ExcludedText(r), why = ns.Route:RouteReason(r, 3601, 0), nearby = d.nearbyLeftOut or {}, sent = sent,
      payloadExcluded = payload.excluded, line = d.repeatable or false }
    for _, z in ipairs(r.outlook) do if z.name == "Ashenvale" then a.quests = z.quests end end
    RESULT = ns.Json.Encode(a)`, { LOCALE: locale }, WORLD + BY_YOU);
  const en = run('enUS');
  assert.equal(en.again, false);
  assert.equal(en.plain, true, 'a normal quest by the character is unaffected');
  assert.equal(en.flagged, false);
  assert.equal(en.excluded.repeatable, 1, 'the one the game calls repeatable (QuestieDB\'s flagged one is not even available)');
  assert.equal(en.payloadExcluded.repeatable, 1);
  assert.equal(en.left, 'Left out: 1 repeatable.');
  assert.equal(en.why, 'repeatable: the route doesn\'t plan quests you can do again');
  assert.ok(!en.sent.some((id) => /^[pot]360[13]$/.test(id)), en.sent.join());
  assert.ok(en.sent.includes('p3602'));
  assert.ok(!en.nearby.some((l) => /Again Errand|Flagged Errand/.test(l)), en.nearby.join('\n'));
  assert.equal(en.quests, 5, 'Zones ahead: the camp and the normal quest only');
  assert.match(en.line, /^2 found: (3601 \(game\), 3603 \(questiedb\)|3603 \(questiedb\), 3601 \(game\)); 0 seen at quest givers$/);
  const es = run('esES');
  assert.equal(es.left, 'Fuera de la ruta: 1 repetibles.');
  const reasons = json(`
    RESULT = ns.Json.Encode({ ns.Route.KindReason("repeatable", nil, ns.Locales.en), ns.Route.KindReason("repeatable", -3, ns.Locales.es) })`);
  assert.deepEqual(reasons, ['repeatable: the route doesn\'t plan quests you can do again',
    'repetible: la ruta no planea misiones que puedes repetir']);
});

test('in the log: a repeatable quest not complete has no work planned, a complete one is handed in; daily and weekly count; its follow-up is not planned for it', () => {
  const out = json(`
    ADD_QUEST(3611, "Again In Log", 1440, 0.31, 0.50, false, 30)
    REPEAT[3611] = true
    ADD_QUEST(3612, "Again Done", 1440, 0.31, 0.51, true, 30)
    REPEAT[3612] = true
    ADD_QUEST(3613, "Daily Chore", 1440, 0.31, 0.52, false, 30)
    LOG[#LOG].frequency = 1
    ADD_QUEST(3614, "Weekly Chore", 1440, 0.31, 0.53, false, 30)
    LOG[#LOG].frequency = 2
    ADD_QUEST(3615, "Plain In Log", 1440, 0.31, 0.54, false, 30)
    LOG[#LOG].frequency = 0
    -- Opened by the repeatable one in the log (and given by the character).
    QUEST(3616, "After Again", 30, 30.5, 52, 31, 52)
    QUESTS[3616].preQuestSingle = { 3611 }
    local r = PLAN(true)
    local log = ns.Route.Log()
    RESULT = ns.Json.Encode({ o3611 = r.stops.o3611 ~= nil, t3611 = r.stops.t3611 ~= nil, t3612 = r.stops.t3612 ~= nil,
      daily = IN_PLAN(r, 3613), weekly = IN_PLAN(r, 3614), plain = r.stops.o3615 ~= nil, follow = IN_PLAN(r, 3616),
      frequency = { log[3613].frequency, log[3614].frequency }, excluded = r.excluded,
      leave = { ns.Route:OptionsLeaveOut(log[3611]) or false, ns.Route:OptionsLeaveOut(log[3612]) or false, ns.Route:OptionsLeaveOut(log[3615]) or false } })`,
  {}, WORLD);
  assert.equal(out.o3611, false, 'no work planned');
  assert.equal(out.t3611, false, 'nor its hand-in');
  assert.equal(out.t3612, true, 'complete: handed in');
  assert.equal(out.daily, false);
  assert.equal(out.weekly, false);
  assert.equal(out.plain, true, 'a frequency of 0 (Default) is not repeatable');
  assert.equal(out.follow, false, 'a follow-up of a repeatable quest is not brought in for it');
  assert.deepEqual(out.frequency, [1, 2]);
  assert.equal(out.excluded.repeatable, 3);
  assert.deepEqual(out.leave, ['repeatable', false, false]);
});

test('each source on its own marks a quest repeatable: the game, the quest log\'s frequency, a quest giver\'s window, Questie, QuestieDB', () => {
  const out = json(`
    local R, K = ns.QuestHelp.Repeatable, ns.QuestHelp.Kind
    local a = {}
    -- The game.
    REPEAT[3620] = true
    a.game = R(3620) or false
    -- The quest log's frequency: daily, weekly, reset by the scheduler; not the default.
    a.log = { R(3690, 1) or false, R(3690, 2) or false, R(3690, 3) or false, R(3690, 0) or false }
    -- A quest giver's window (gossip): offered and taken back; the greeting window.
    C_GossipInfo = {
      GetAvailableQuests = function() return { { questID = 3621, repeatable = true }, { questID = 3622, frequency = 1 }, { questID = 3623, frequency = 0 } } end,
      GetActiveQuests = function() return { { questID = 3624, frequency = 2 } } end,
    }
    FIRE("GOSSIP_SHOW")
    GetNumAvailableQuests = function() return 2 end
    GetAvailableQuestInfo = function(i) if i == 1 then return false, 2, false, false, 3625 end return false, 0, true, false, 3626 end
    FIRE("QUEST_GREETING")
    a.gossip = { R(3621) or false, R(3622) or false, R(3623) or false, R(3624) or false, R(3625) or false, R(3626) or false }
    a.seen = ns.db.repeatableSeen.n
    -- Questie's own checks.
    QuestieLoader = { ImportModule = function(_, name)
      if name == "QuestieDB" then return { IsDoable = function() return true end,
        IsRepeatable = function(id) return id == 3631 end, IsDailyQuest = function(id) return id == 3632 end,
        IsWeeklyQuest = function(id) return id == 3633 end } end
      return {}
    end }
    a.questie = { R(3631) or false, R(3632) or false, R(3633) or false, R(3634) or false }
    -- QuestieDB's fields: specialFlags bit 1; questFlags daily, weekly; an event's flag is not repeatable.
    for id, f in pairs({ [3641] = { specialFlags = 1 }, [3642] = { questFlags = 4096 }, [3643] = { questFlags = 32768 }, [3644] = { specialFlags = 2 } }) do
      QUESTS[id] = QUEST_ROW("Flags " .. id, 331, 30, 900, f)
    end
    a.questiedb = { R(3641) or false, R(3642) or false, R(3643) or false, R(3644) or false }
    -- Repeatable before every other kind: a dungeon quest that comes round again is never planned.
    TAGS[3620] = { tagID = 81 }
    a.kind = { K(3620), K(3622), K(3690, nil, 1), K(3644) or false }
    -- Without Enum.QuestFrequency a frequency is never guessed.
    Enum = nil
    a.noEnum = R(3690, 1) or false
    a.line = ns.Route:Diagnostics().repeatable
    RESULT = ns.Json.Encode(a)`, {}, WORLD);
  assert.equal(out.game, 'game');
  assert.deepEqual(out.log, ['log', 'log', 'log', false]);
  assert.deepEqual(out.gossip, ['gossip', 'gossip', false, 'gossip', 'gossip', 'gossip']);
  assert.equal(out.seen, 5);
  assert.deepEqual(out.questie, ['questie', 'questie', 'questie', false]);
  assert.deepEqual(out.questiedb, ['questiedb', 'questiedb', 'questiedb', false]);
  assert.deepEqual(out.kind, ['repeatable', 'repeatable', 'repeatable', false]);
  assert.equal(out.noEnum, false);
  assert.match(out.line, /^\d+ found: 3620 \(game\), 3690 \(log\), 3621 \(gossip\), 3622 \(gossip\), 3624 \(gossip\), \.\.\.; 5 seen at quest givers$/);
});

test('a quest seen repeatable at a quest giver stays out of the next plan, also after a reload', () => {
  const first = json(`
    C_GossipInfo = { GetAvailableQuests = function() return { { questID = 3601, frequency = 1 } } end }
    FIRE("GOSSIP_SHOW")
    local r = PLAN(true)
    RESULT = ns.Json.Encode({ again = IN_PLAN(r, 3601), plain = IN_PLAN(r, 3602), saved = SERIALIZE(ForeverAICompanion_DB) })`, {},
  WORLD + BY_YOU.replace('REPEAT[3601] = true', ''));
  assert.equal(first.again, false);
  assert.equal(first.plain, true);
  const after = json(`
    local r = PLAN(true)
    RESULT = ns.Json.Encode({ again = IN_PLAN(r, 3601), by = ns.QuestHelp.Repeatable(3601) or false })`, { SAVED: first.saved },
  'ForeverAICompanion_DB = assert(load("return " .. SAVED))()\n' + WORLD + BY_YOU.replace('REPEAT[3601] = true', ''));
  assert.equal(after.again, false);
  assert.equal(after.by, 'gossip');
});

test('a repeatable quest picked up: the out-of-date note says the route doesn\'t plan it, in both languages; the AI is told', () => {
  const run = (locale) => json(`
    local r = PLAN(true)
    REPEAT[3651] = true
    ACCEPT(3651, "Runecloth Again", 30)
    RESULT = ns.Json.Encode({ note = ns.Route:StaleText(r), joined = r.stops.o3651 ~= nil })`, { LOCALE: locale }, WORLD);
  const en = run('enUS');
  assert.equal(en.joined, false);
  assert.equal(en.note, 'Out of date: you picked up Runecloth Again, a repeatable quest. The route doesn\'t plan quests you can do again.');
  const es = run('esES');
  assert.equal(es.note, 'Desactualizada: recogiste Runecloth Again, una misión repetible. La ruta no planea misiones que puedes repetir.');
  assert.match(buildRouteSystem('en'), /"excluded": how many quests the addon left out \(.*repeatable \(quests that can be done again, daily and weekly ones too\): never planned/);
});
