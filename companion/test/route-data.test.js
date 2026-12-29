// What the route reads about a quest, and the real values it learns (Route.lua,
// QuestHelp.lua): what a quest asks for (an escort, a place to explore, a spot
// to use something at, a delivery), the experience the game gives for every
// character on the account, the game's own quest levels, work spread over
// several zones, rare creatures and counts, givers and hand-ins with no place,
// items found nowhere in the world, and quests abandoned or failed. Each zone
// map is 4000 yd across: one map unit is 40 yd.
import test from 'node:test';
import assert from 'node:assert/strict';
import { runLua } from './helpers.js';
import { buildRouteSystem } from '../src/route.js';
import { BOOT, ROUTE_FILES, ROUTE_PRELUDE } from './route-game.js';

const lua = (script, globals = {}, before = '') => runLua(before + BOOT + script, globals, ROUTE_FILES, ROUTE_PRELUDE);
const json = (script, globals, before) => JSON.parse(lua(script, globals, before));

// Level 30 at a camp in Ashenvale (50, 50), nothing in the log. GIVER: an NPC
// at a place; OFFER: a quest to pick up from it, handed back to it unless
// `extra` says otherwise; BEASTS: a creature with n spawn points by (x, y).
const CAMP = `
  for k in pairs(QUESTS) do QUESTS[k] = nil end
  LOG, COMPLETE, NEXT_WAYPOINT, UIMAP, ONMAP, OBJECTIVES = {}, {}, {}, {}, {}, {}
  LEVEL = 30
  MAP, POS, ZONE, SUBZONE = 1440, { 0.5, 0.5 }, "Ashenvale", ""
  function GIVER(id, name, x, y, area) NPCS[id] = { name = name, friendlyToFaction = "H", spawns = { [area or 331] = { { x, y } } } } end
  function BEASTS(id, name, x, y, n, area, rank)
    local pts = {}
    for i = 1, n do pts[i] = { x + (i % 4) * 0.5, y + math.floor(i / 4) * 0.5 } end
    NPCS[id] = { name = name, spawns = { [area or 331] = pts }, rank = rank }
  end
  function OFFER(id, name, giver, extra, level, zone)
    local row = QUEST_ROW(name, zone or 331, level or 30, giver, { finishedBy = { { giver } } })
    row.requiredLevel = 25
    for k, v in pairs(extra or {}) do row[k] = v end
    QUESTS[id] = row
  end
  function HAS(r, ...)
    local out = {}
    for i, id in ipairs({ ... }) do out[i] = r.stops[id] ~= nil end
    return out
  end
  GIVER(8001, "Camp Elder", 52, 50)
  GIVER(8002, "Runner", 58, 50)
`;

// What a quest asks for (C2): escorts by their trigger's words (English and
// Spanish), a place to explore (specialFlags 2, let through), an event with no
// place (left out by its flags, as before), a spot to use something at, and
// quests with no objective entries at all, whether the field is an empty table
// or missing: a delivery to someone else, no place when handed back to the giver.
const ASKS = `
  OFFER(3001, "Escort Kanati", 8001, { objectives = {}, triggerEnd = { "Escort Kanati Greycloud to safety", { [331] = { { 60, 60 } } } } })
  OFFER(3002, "Lead the Way", 8001, { triggerEnd = { "Lead Ringo to Spraggle", { [331] = { { 61, 60 } } } } })
  OFFER(3003, "Caravana", 8001, { objectives = {}, triggerEnd = { "Escolta a la caravana hasta el puesto" } })
  OFFER(3010, "The Lost Pools", 8001, { specialFlags = 2, triggerEnd = { "Explore the Lost Pools", { [331] = { { 56, 50 } } } } })
  OFFER(3011, "Hold the Line", 8001, { specialFlags = 2, triggerEnd = { "Survive the attack" } })
  OFFER(3020, "Torch the Wagons", 8001, { objectives = {}, extraObjectives = { { { [331] = { { 54, 52 } } }, "Interface\\\\Icons\\\\Torch", "Use the torch on the wagons" } } })
  OFFER(3030, "Report to the Runner", 8001, { objectives = {}, finishedBy = { { 8002 } } })
  OFFER(3031, "Talk Back", 8001, { objectives = {} })
  OFFER(3032, "Word to the Runner", 8001, { finishedBy = { { 8002 } } })
`;

test('what a quest asks for: escorts left out and counted; a place to explore planned there; a spot to use; deliveries, with an empty objectives table too; no place when handed back to the giver', () => {
  const run = (locale) => json(`
    local r = PLAN(true)
    local d = ns.Route:Diagnostics()
    local a = { escorts = HAS(r, "p3001", "p3002", "p3003"), escort = r.excluded.escort or 0,
      explore = HAS(r, "p3010", "o3010", "t3010"), event = HAS(r, "p3011"),
      spot = HAS(r, "p3020", "o3020", "t3020"), report = HAS(r, "p3030", "o3030", "t3030"), back = HAS(r, "p3031"),
      word = HAS(r, "p3032", "t3032"), noPlace = r.excluded.noPlace or 0, needsRead = d.needsRead,
      left = ns.RouteUI:ViewData().leftOut or "", why = ns.Route:RouteReason(r, 3001, 0) }
    local o = r.stops.o3010
    if o then a.place = { o.x, o.y, o.minutes, r.stops.p3010.xp, r.stops.p3010.xpEst or false } end
    local s = r.stops.o3020
    if s then a.spotAt = { s.x, s.y } end
    local t = r.stops.t3030
    if t then a.hand = { t.handInOnly or false, t.giver, t.x, t.y, r.stops.p3030.xp } end
    RESULT = ns.Json.Encode(a)`, { LOCALE: locale }, CAMP + ASKS);
  const en = run('enUS');
  assert.deepEqual(en.escorts, [false, false, false], 'by its words: Escort, Lead, Escolta');
  assert.equal(en.escort, 3);
  assert.equal(en.why, 'an escort quest: the route never picks those up');
  // A place to explore: its specialFlags 2 let through; placed there, about EXPLORE_MIN of work,
  // valued at half the level's estimate (exploration's first guess): 1,895 x 0.5.
  assert.deepEqual(en.explore, [true, true, true]);
  assert.deepEqual(en.place, [56, 50, 2, 1225, true]);
  assert.deepEqual(en.event, [false], 'an event with no place: left out by its flags');
  assert.deepEqual(en.spot, [true, true, true]);
  assert.deepEqual(en.spotAt, [54, 52]);
  // The 1.31.0 regression: an empty objectives table is a delivery too (pick-up and hand-in),
  // valued at a fifth of the estimate (deliveries' first guess): 1,895 x 0.2.
  assert.deepEqual(en.report, [true, false, true]);
  assert.deepEqual(en.hand, [true, 'Runner', 58, 50, 490]);
  assert.deepEqual(en.word, [true, true], 'objectives missing: a delivery, as before');
  assert.deepEqual(en.back, [false], 'handed back to its giver with nothing to do: no place for its work');
  assert.equal(en.noPlace, 1);
  assert.match(en.needsRead, /; escort 3, exploration 1, delivery 2, no place 1$/);
  assert.match(en.left, /3 escort/);
  const es = run('esES');
  assert.match(es.left, /3 de escolta/);
});

test('the AI is told of the new reasons a quest is left out, and of a quest in the log taken only on the way for a rare creature', () => {
  const sys = buildRouteSystem('en');
  for (const key of ['"escort"', '"rare"', '"split"', '"needsItem"', '"noSource"']) assert.ok(sys.includes(key), key);
  assert.match(sys, /or "rare" \(a quest in the log whose work needs a rare creature/);
});

// The experience quests really give (C1): kill quests from the camp, each with
// a creature by its giver; and a delivery.
const XP = `
  for i = 1, 6 do
    BEASTS(5000 + i, "Boar " .. i, 53 + i, 55, 12)
    OFFER(4000 + i, "Boar Job " .. i, 8001, { objectives = { { { 5000 + i } } } })
  end
  OFFER(4100, "Letter to the Runner", 8001, { finishedBy = { { 8002 } } })
  function LEARNED(id) local rec = ns.QuestHelp.LearnedXp(id); return rec and { rec.xp, rec.level, rec.qlevel or false, rec.kind or false } or false end
`;

test('real experience: learned at the turn-in, in the quest window and from the quest log, used first (rescaled for the level), kept for every character', () => {
  const out = json(`
    local a = {}
    -- The turn-in's second argument.
    FIRE("QUEST_TURNED_IN", 4001, 1234, 0)
    a.turnIn = LEARNED(4001)
    -- The quest window offering a quest.
    GetQuestID = function() return 4002 end
    GetRewardXP = function() return 2222 end
    FIRE("QUEST_DETAIL")
    a.window = LEARNED(4002)
    -- A quest in the log: what the game shows for it, read when planning.
    ADD_QUEST(4003, "Boar Job 3", 1440, 0.56, 0.55, false, 30)
    QUESTS[4003].objectives = { { { 5003 } } }
    GetQuestLogRewardXP = function(id) return id == 4003 and 1900 or 900 end
    local r = PLAN(true)
    a.log = LEARNED(4003)
    -- Used first: the game's own number at this level, not an estimate.
    local p = r.stops.p4002
    a.p4002 = p and { p.xp, p.xpEst or false, p.xpFrom } or false
    -- Rescaled for another level: 10 levels up, 2 past the trivial range of 8: 60%.
    a.rescaled = { ns.Route.QuestXp(4002, 30, 40) }
    a.none = { ns.Route.QuestXp(4004, 30, 30) }
    -- Another character on the account: the same numbers.
    UnitGUID = function() return "Player-1-00ROUTE2" end
    a.other = { LEARNED(4002), ns.Core:CharData().route == nil }
    r = PLAN(true)
    a.otherP = r.stops.p4002 and r.stops.p4002.xp or false
    -- Nothing learned from no experience (a quest done before, the level cap).
    FIRE("QUEST_TURNED_IN", 4005, 0, 0)
    a.zero = LEARNED(4005)
    RESULT = ns.Json.Encode(a)`, {}, CAMP + XP);
  assert.deepEqual(out.turnIn, [1234, 30, 30, 'kill']);
  assert.deepEqual(out.window, [2222, 30, 30, 'kill']);
  assert.deepEqual(out.log, [1900, 30, 30, 'kill']);
  assert.deepEqual(out.p4002, [2222, false, 'learned']);
  assert.deepEqual(out.rescaled, [1333, 'rescaled']);
  assert.deepEqual(out.none, [2450, 'estimate'], 'never seen: the level\'s estimate (a kill quest: x1 to start)');
  assert.deepEqual(out.other, [[2222, 30, 30, 'kill'], true]);
  assert.equal(out.otherP, 2222);
  assert.equal(out.zero, false);
});

test('quests never seen: a factor per kind (deliveries 0.2, exploration 0.5, others 1 to start), the median of what was learned once 3 of a kind are known, within bounds; the oldest go past XP_KEPT', () => {
  const out = json(`
    local R, QH = ns.Route, ns.QuestHelp
    local a = {}
    local function value(id) return (R.QuestXp(id, 30, 30, R.XpFactors())) end
    a.start = { delivery = value(4100), kill = value(4006), text = R.QuestXpText() }
    -- Two kill quests learned at half the estimate (1,895): not enough to say.
    QH.NoteXp(4001, 950, 30)
    QH.NoteXp(4002, 950, 30)
    a.two = value(4006)
    -- A third: the median, 0.5, for every kill quest never seen.
    QH.NoteXp(4003, 1000, 30)
    a.three = { value(4006), math.abs(R.XpFactors().kill.factor - 950 / 2450) < 1e-9 }
    a.text = R.QuestXpText()
    -- Ten times the estimate: within XP_FACTOR_MAX.
    for id = 4001, 4003 do QH.NoteXp(id, 30000, 30) end
    a.high = R.XpFactors().kill.factor
    -- At most XP_KEPT: the ones seen longest ago go.
    QH.XP_KEPT = 3
    for id = 4001, 4004 do NOW = NOW + 10; QH.NoteXp(id, 1000 + id, 30) end
    a.kept = { QH.LearnedXp(4001) ~= nil, QH.LearnedXp(4002) ~= nil, QH.LearnedXp(4003) ~= nil, QH.LearnedXp(4004) ~= nil }
    -- In /ia datos.
    a.diag = ns.Route:Diagnostics().questXp
    RESULT = ns.Json.Encode(a)`, {}, CAMP + XP);
  assert.equal(out.start.delivery, 490, 'a delivery: 2,450 x 0.2');
  assert.equal(out.start.kill, 2450);
  assert.equal(out.start.text, '0 learned (account); factors: delivery 0.20 (start), explore 0.50 (start), kill 1.00 (start), collect 1.00 (start), use 1.00 (start), forever 1.00 (start), escort 1.00 (start)');
  assert.equal(out.two, 2450);
  assert.equal(out.three[0], 950);
  assert.equal(out.three[1], true, 'the median of 950, 950 and 1,000 over 2,450');
  assert.match(out.text, /^3 learned \(account\); factors: delivery 0\.20 \(start\), explore 0\.50 \(start\), kill 0\.39 \(from 3\),/);
  assert.equal(out.high, 2);
  assert.deepEqual(out.kept, [false, true, true, true]);
  assert.match(out.diag, /^3 learned \(account\); factors: /);
});

test('quest experience records: the one seen nearest full experience is kept (the fewest levels past the trivial range), stamped with the client build; one seen more than 2 levels past is neither rescaled nor learned from', () => {
  const out = json(`
    local R, QH = ns.Route, ns.QuestHelp
    local a = {}
    GetBuildInfo = function() return "1.15.8", "71427", "Dec 1 2026", 11508 end
    local function rec(id) local x = QH.LearnedXp(id); return x and { x.xp, x.level, x.build or false } or false end
    -- (The quests are level 30; the trivial range 8: up to level 38 is full experience.)
    QH.NoteXp(4001, 2000, 30)
    a.first = rec(4001)
    -- An alt 7 levels past the range: a reduced number, not kept over it.
    a.alt = { QH.NoteXp(4001, 1000, 45), rec(4001) }
    -- Another at full experience: the newer kept.
    a.full = { QH.NoteXp(4001, 2100, 33), rec(4001) }
    -- 1 past: not over one at full experience.
    a.one = { QH.NoteXp(4001, 1700, 39), rec(4001) }
    -- Seen only 3 past (level 41): neither rescaled nor learned from.
    QH.NoteXp(4002, 1000, 41)
    a.far = { R.QuestXp(4002, 30, 30) }
    -- 2 past (level 40): rescaled.
    QH.NoteXp(4003, 1200, 40)
    a.near = { R.QuestXp(4003, 30, 30) }
    -- The factors: three kill quests learned at full experience, three far past, which don't count.
    for id = 4004, 4006 do QH.NoteXp(id, 950, 30) end
    a.factors = R.XpFactors().kill
    RESULT = ns.Json.Encode(a)`, {}, CAMP + XP);
  assert.deepEqual(out.first, [2000, 30, '71427']);
  assert.deepEqual(out.alt, [false, [2000, 30, '71427']]);
  assert.deepEqual(out.full, [true, [2100, 33, '71427']]);
  assert.deepEqual(out.one, [false, [2100, 33, '71427']]);
  assert.deepEqual(out.far, [2450, 'estimate']);
  assert.deepEqual(out.near, [2000, 'rescaled'], '1,200 at 60% (2 past), 2,000 in full');
  // 4001 (2,100), 4003 (1,200 at 40: 2 past), 4004 to 4006 (950): 4002 (3 past) left out.
  assert.equal(out.factors.n, 5);
});

test('quest experience records kept from an earlier session: one replaced before anything is learned this session (a level up) gives no error, and past XP_KEPT the one seen longest ago still goes', () => {
  // An earlier session learns three quests, a minute apart, at level 30.
  const saved = lua(`
    for _, id in ipairs({ 4001, 4002, 4003 }) do NOW = NOW + 60; ns.QuestHelp.NoteXp(id, 2000, 30) end
    RESULT = SERIALIZE(ForeverAICompanion_DB)`, {}, CAMP + XP);
  // The next session, from the saved variables, an hour later and a level up: nothing learned yet.
  const out = json(`
    local QH = ns.QuestHelp
    local function rec(id) local x = QH.LearnedXp(id); return x and { x.xp, x.level } or false end
    local a = { before = { rec(4001), rec(4002), rec(4003) } }
    NOW = NOW + 3600
    LEVEL = 31
    QH.XP_KEPT = 3
    -- 4001 read again at the new level: its record replaced (1.34.0: "attempt to compare number with nil").
    local ok, kept = pcall(QH.NoteXp, 4001, 2000)
    a.replaced = { ok, ok and kept or tostring(kept), rec(4001) }
    a.still = { rec(4002) ~= false, rec(4003) ~= false }
    -- A fourth: past XP_KEPT, the one seen longest ago goes (4002; 4001 was just seen).
    NOW = NOW + 60
    a.added = QH.NoteXp(4004, 2000)
    a.kept = { rec(4001) ~= false, rec(4002) ~= false, rec(4003) ~= false, rec(4004) ~= false }
    RESULT = ns.Json.Encode(a)`, { SAVED: saved }, 'ForeverAICompanion_DB = assert(load("return " .. SAVED))()\n' + CAMP + XP);
  assert.deepEqual(out.before, [[2000, 30], [2000, 30], [2000, 30]]);
  assert.deepEqual(out.replaced, [true, true, [2000, 31]]);
  assert.deepEqual(out.still, [true, true], 'nothing dropped while the three fit');
  assert.equal(out.added, true);
  assert.deepEqual(out.kept, [true, false, true, true]);
});

test('the game\'s quest levels: kept from a giver\'s list, a greeting window and the log, for every character; they decide over Questie\'s (the level limit here)', () => {
  const out = json(`
    local QH = ns.QuestHelp
    local a = {}
    local r = PLAN(true)
    a.before = { r.stops.p5101 ~= nil, r.stops.p5105 ~= nil }
    -- A giver's list (C_GossipInfo), then a greeting window (GetAvailableLevel).
    C_GossipInfo = {
      GetAvailableQuests = function() return { { questID = 5101, questLevel = 32 }, { questID = 5105, questLevel = 33 } } end,
      GetActiveQuests = function() return { { questID = 5102, questLevel = 29 } } end,
    }
    FIRE("GOSSIP_SHOW")
    GetNumAvailableQuests = function() return 1 end
    GetAvailableQuestInfo = function() return false, 0, false, false, 5103 end
    GetAvailableLevel = function() return 31 end
    FIRE("QUEST_GREETING")
    -- The quest log.
    ADD_QUEST(5104, "In the Log", 1440, 0.56, 0.55, false, 28)
    QUESTS[5104].questLevel = 33
    a.levels = { { QH.QuestLevel(5101) }, { QH.QuestLevel(5102) }, { QH.QuestLevel(5103) }, { QH.QuestLevel(5106) } }
    r = PLAN(true)
    a.log = { QH.QuestLevel(5104) }
    a.after = { r.stops.p5101 ~= nil, r.stops.p5105 ~= nil, r.stops.p5101 and r.stops.p5101.lvl or false }
    a.hard = r.excluded.hard or 0
    -- Another character on the account: the same levels.
    UnitGUID = function() return "Player-1-00ROUTE2" end
    a.other = { QH.QuestLevel(5101) }
    a.diag = ns.Route:Diagnostics().questLevels
    RESULT = ns.Json.Encode(a)`, {}, CAMP + `
    -- Questie says 33 (+3, above the limit of +2): the game shows 32. Questie says 30: the game shows 33.
    BEASTS(5201, "Wolf", 56, 55, 12)
    BEASTS(5202, "Bear", 46, 55, 12)
    OFFER(5101, "Wolf Pack", 8001, { objectives = { { { 5201 } } }, questLevel = 33 })
    OFFER(5105, "Harder Than It Looks", 8001, { objectives = { { { 5202 } } }, questLevel = 30 })
  `);
  assert.deepEqual(out.before, [false, true], 'by Questie\'s levels');
  assert.deepEqual(out.levels, [[32, 'game'], [29, 'game'], [31, 'game'], []]);
  assert.deepEqual(out.log, [28, 'game']);
  assert.deepEqual(out.after, [true, false, 32], 'by the game\'s');
  assert.equal(out.hard, 1);
  assert.deepEqual(out.other, [32, 'game']);
  assert.equal(out.diag, '5 from the game (account)');
});

// Work spread over several areas or zones (C3).
const SPREAD = `
  -- Six creatures drop the same tusk: five in the Barrens, listed first, and one in Ashenvale, the quest's own zone.
  ITEMS[5250] = { name = "Sharp Tusk", npcDrops = { 5251, 5252, 5253, 5254, 5255, 5256 } }
  for i = 1, 5 do BEASTS(5250 + i, "Barrens Boar " .. i, 20 + i * 5, 50, 4, 17) end
  BEASTS(5256, "Ashenvale Boar", 60, 55, 4)
  OFFER(5260, "Sharp Tusks", 8001, { objectives = { nil, nil, { { 5250 } } } })
  -- A creature with 200 spawn points in the Barrens (read first by area id before) and 3 in Ashenvale.
  local many = {}
  for i = 1, 200 do many[i] = { (i % 20) * 4, math.floor(i / 20) * 8 } end
  NPCS[5261] = { name = "Kodo", spawns = { [17] = many, [331] = { { 62, 56 }, { 62.5, 56 }, { 63, 56 } } } }
  OFFER(5262, "Kodo Count", 8001, { objectives = { { { 5261 } } } })
  -- Boars here, vultures only in the Barrens.
  BEASTS(5271, "Grey Boar", 56, 58, 12)
  BEASTS(5272, "Vulture", 50, 50, 12, 17)
  OFFER(5270, "Lungs and Gizzards", 8001, { objectives = { { { 5271 }, { 5272 } } } })
  -- Two creatures 1,000 yd apart in Ashenvale (25 map units).
  BEASTS(5281, "West Stag", 40, 70, 12)
  BEASTS(5282, "East Stag", 65, 70, 12)
  OFFER(5280, "Stags Both Ways", 8001, { objectives = { { { 5281 }, { 5282 } } } })
`;

test('work spread over zones: the quest\'s own zone read first (the source cut and the spawn cut never drop it); a quest also needing another zone only when the plan goes there; the travel between its areas counted', () => {
  const out = json(`
    local raw = ns.QuestHelp:Needs({ 5260, 5262, 5270 })
    local a = { tusk = { raw[5260].zone, raw[5260].targets[1].at and raw[5260].targets[1].at.zone, raw[5260].targets[1].cut or false, raw[5260].split or false },
      kodo = { raw[5262].zone, raw[5262].areas[1] and raw[5262].areas[1].zone }, split = raw[5270].split }
    local r = PLAN(true)
    local d = ns.Route:Diagnostics()
    a.alone = { r.stops.p5270 ~= nil, r.excluded.split or 0, ns.Route:RouteReason(r, 5270, 0), d.workLeftOut or false }
    local o = r.stops.o5280
    a.stags = o and { o.minutes, r.speed } or false
    a.left = ns.RouteUI:ViewData().leftOut or ""
    -- With a quest in the log in the Barrens, the plan goes there: then it is planned.
    ADD_QUEST(5290, "Barrens Work", 1413, 0.5, 0.5, false, 30)
    r = PLAN(true)
    a.with = { r.stops.p5270 ~= nil, r.stops.o5290 ~= nil, r.excluded.split or 0 }
    RESULT = ns.Json.Encode(a)`, {}, CAMP + SPREAD);
  assert.deepEqual(out.tusk, ['Ashenvale', 'Ashenvale', true, false], 'its sources cut, but the quest\'s own zone read first: no split');
  assert.deepEqual(out.kodo, ['Ashenvale', 'Ashenvale']);
  assert.deepEqual(out.split, [['The Barrens']], 'the vultures only in the Barrens');
  assert.deepEqual(out.alone, [false, 1, 'its work is also in The Barrens, where the plan doesn\'t go',
    ['p5270 Lungs and Gizzards: its work is also in The Barrens, where the plan doesn\'t go']]);
  // Two kill targets with no count (8 each, 0.4 min) and 1,000 yd between them at 7 yd/s x ROAD_FACTOR.
  assert.equal(out.stags[1], 7);
  assert.ok(Math.abs(out.stags[0] - (6.4 + 1000 * 1.2 / 7 / 60)) < 0.05, String(out.stags[0]));
  assert.match(out.left, /1 spread over zones the route doesn't go to/);
  assert.deepEqual(out.with, [true, true, 0]);
});

// Rare creatures and counts (C4).
const RARES = `
  -- Clunk (rare, one spawn point) drops the casing; Rak'shiri (rare elite) is to be killed; a quest
  -- that needs boars and Clunk's casing; a named creature (normal) with one spawn point.
  BEASTS(5401, "Clunk", 60, 60, 1, 331, 4)
  ITEMS[5402] = { name = "Mithril Casing", npcDrops = { 5401 } }
  OFFER(5400, "Mithril Casing", 8001, { objectives = { nil, nil, { { 5402 } } }, objectivesText = { "Bring the Mithril Casing to the Camp Elder." } })
  BEASTS(5404, "Rak'shiri", 62, 60, 1, 331, 2)
  OFFER(5403, "Rak'shiri", 8001, { objectives = { { { 5404 } } } })
  BEASTS(5406, "Boar", 54, 56, 20)
  OFFER(5405, "Boars and a Casing", 8001, { objectives = { { { 5406 } }, nil, { { 5402 } } } })
  BEASTS(5408, "Grimtusk", 55, 58, 1)
  OFFER(5407, "Grimtusk", 8001, { objectives = { { { 5408 } } }, objectivesText = { "Kill Grimtusk." } })
  BEASTS(5410, "Plainstrider", 56, 58, 40)
  OFFER(5409, "Plainstriders", 8001, { objectives = { { { 5410 } } }, objectivesText = { "Kill 10 Plainstriders." } })
  -- An elite creature (rank 1) that no tag calls elite.
  BEASTS(5412, "Bonecrusher", 57, 58, 3, 331, 1)
  OFFER(5411, "Bonecrusher", 8001, { objectives = { { { 5412 } } } })
`;

test('rare creatures: a quest to pick up whose work needs one is left out with why; one in the log only on the way; a normal named creature waits for its respawn; elite by its creature\'s rank', () => {
  const run = (locale) => json(`
    local r = PLAN(true)
    local d = ns.Route:Diagnostics()
    local a = { rare = { r.stops.p5400 ~= nil, r.stops.p5403 ~= nil, r.stops.p5405 ~= nil }, n = r.excluded.rare or 0,
      why = ns.Route:RouteReason(r, 5400, 0), elite = { r.stops.p5411 ~= nil, ns.QuestHelp.Kind(5411), ns.QuestHelp.Kind(5403), r.excluded.elite or 0 },
      left = ns.RouteUI:ViewData().leftOut or "" }
    a.grimtusk = r.stops.o5407 and r.stops.o5407.minutes or false
    a.striders = r.stops.o5409 and r.stops.o5409.minutes or false
    -- In the log: one right by the character (Old Murk-Eye at 51, 51), worth the stop, and one far out.
    GetQuestLogRewardXP = function(id) return id == 5420 and 3000 or 900 end
    BEASTS(5421, "Old Murk-Eye", 51, 51, 1, 331, 4)
    ADD_QUEST(5420, "Murk-Eye", 1440, 0.51, 0.50, false, 30)
    QUESTS[5420].objectives = { { { 5421 } } }
    BEASTS(5423, "Far Rare", 90, 90, 1, 331, 4)
    ADD_QUEST(5422, "Far Out", 1440, 0.90, 0.90, false, 30)
    QUESTS[5422].objectives = { { { 5423 } } }
    r = PLAN(true)
    d = ns.Route:Diagnostics()
    a.log = { r.stops.o5420 and r.stops.o5420.onWay or false, r.stops.o5422 ~= nil, r.excluded.rare or 0, d.onWay or false }
    a.details = r.stops.o5420 and ns.Route:Details((function() for i, st in ipairs(r.steps) do if st.stop == "o5420" then return i end end end)()).what or false
    a.farWhy = ns.Route:RouteReason(r, 5422, 0)
    RESULT = ns.Json.Encode(a)`, { LOCALE: locale }, CAMP + RARES);
  const en = run('enUS');
  // Only Clunk (rare) gives the casing, with boars too; Rak'shiri (rare elite) is elite first.
  assert.deepEqual(en.rare, [false, false, false]);
  assert.equal(en.n, 2);
  assert.equal(en.why, 'its work needs Mithril Casing, which only a rare creature gives');
  assert.deepEqual(en.elite, [false, 'elite', 'elite', 2]);
  // "Kill Grimtusk.": one, and one spawn point: its respawn, RESPAWN_MIN.
  assert.equal(en.grimtusk, 5);
  // Ten of 40 spawn points: ten kills, KILL_MIN each.
  assert.equal(en.striders, 4);
  assert.match(en.left, /2 need a rare creature/);
  assert.equal(en.log[0], 'rare', 'right by the character: on the way');
  assert.equal(en.log[1], false, 'far out: not planned');
  assert.equal(en.log[2], 3, 'the two to pick up and the one far out');
  assert.match(en.log[3], /rare: taken 1 \(5420\); near but not worth it: 0; not near: 1 \(5422\)/);
  assert.ok(en.details.includes('Needs a rare creature: taken because it is right where you are or next to your other objectives.'), en.details.join('\n'));
  assert.equal(en.farWhy, 'its work needs a rare creature: only right where you are or next to your other objectives');
  const es = run('esES');
  assert.match(es.left, /2 necesitan una criatura rara/);
  assert.ok(es.details.includes('Necesita una criatura rara: tomada porque está justo donde estás o junto a tus otros objetivos.'));
});

test('counts: a text with no number means one; "the" or "a" before a name means one; the quest log\'s own counts for a quest with no target known, or one whose name the log writes otherwise', () => {
  const out = json(`
    local C = ns.QuestHelp.CountIn
    local a = { counts = { C("bring the mithril casing to the camp elder.", "Mithril Casing", true), C("kill grimtusk.", "Grimtusk", true),
      C("kill 10 kobold vermin.", "Kobold Vermin", true), C("bring 5 hyena hides and the gnoll totem.", "Gnoll Totem", false),
      C("bring 5 hyena hides and the gnoll totem.", "Hyena Hide", false), C("collect 8 bones and the skull.", "Ancient Relic", false) or false,
      C("trae el corazón de piedra.", "Corazón de piedra", true) } }
    -- In the log: QuestieDB names no target, the game counts 4 of 10 killed.
    ADD_QUEST(5430, "Strider Count", 1440, 0.55, 0.55, false, 30)
    OBJECTIVES[5430] = { { text = "Plainstrider killed: 4/10", type = "monster", numRequired = 10, numFulfilled = 4, finished = false } }
    -- QuestieDB's target and the log's line differ in name: the one count goes with the one target.
    BEASTS(5432, "Bristleback Quilboar", 56, 56, 20)
    ADD_QUEST(5431, "Quilboar Count", 1440, 0.56, 0.56, false, 30)
    QUESTS[5431].objectives = { { { 5432 } } }
    OBJECTIVES[5431] = { { text = "Quilboar slain: 2/8", type = "monster", numRequired = 8, numFulfilled = 2, finished = false } }
    local r = PLAN(true)
    a.log = { r.stops.o5430 and r.stops.o5430.minutes or false, r.stops.o5431 and r.stops.o5431.minutes or false }
    local raw = ns.QuestHelp:Needs({ 5431 })
    local n = ns.Route.NeedOf(raw[5431], { { text = "quilboar slain: 2/8", need = 8, left = 6 } })
    a.paired = { n.t[1].c, n.t[1].left }
    RESULT = ns.Json.Encode(a)`, {}, CAMP);
  assert.deepEqual(out.counts, [1, 1, 10, 1, 5, false, 1]);
  // Six kills left, KILL_MIN each (TALK_MIN before, with no target known); six left, not DEFAULT_COUNTS' eight.
  assert.ok(Math.abs(out.log[0] - 2.4) < 1e-9, String(out.log[0]));
  assert.ok(Math.abs(out.log[1] - 2.4) < 1e-9, String(out.log[1]));
  assert.deepEqual(out.paired, [8, 6]);
});

test('counts: another target\'s number is not this one\'s; one named on its own is one, one in the plural several; numbers in words, and before what it comes in', () => {
  const texts = {
    // [the text, the target's name, whether it is the only one, its count (null: the text doesn't say)]
    others: ["kill 8 razormane geomancers, 8 razormane defenders, and kreenig snarlsnout. then bring kreenig snarlsnout's tusk to thork.", "Kreenig Snarlsnout's Tusk", false, 1],
    otherWord: ['kill 4 hillsbrad councilmen. destroy the hillsbrad proclamation.', 'Hillsbrad Proclamation', false, 1],
    longer: ['slay twilight marauder morna and 5 twilight marauders.', 'Twilight Marauder Morna', false, 1],
    shorter: ['slay twilight marauder morna and 5 twilight marauders.', 'Twilight Marauder', false, 5],
    notItsOwn: ['find sentinel shaya and heal her wounds using lesser heal (rank 2).', 'Sentinel Shaya', true, 1],
    // No number at all: a name of its own in the plural is one, the plural of the name is not.
    several: ['gather searing collars from the cultists in skull rock.', 'Searing Collar', true, null],
    theSeveral: ['kill the murlocs at crystal lake.', 'Murloc', true, null],
    es: ['bring the lost torches back.', 'Lost Torch', true, null],
    ownPlural: ["find and return crossroads' supply crates to thork.", "Crossroads' Supply Crates", true, 1],
    unnamed: ['bring a sign of his fate to misha.', "Kron's Amulet", true, 1],
    bothWays: ['bring a blood shard to mangletooth. collect more blood shards for his blessing.', 'Blood Shard', true, 1],
    // In words, and before what it comes in.
    words: ['bring five duskbat pelts and some coarse thread to gretchen dedmar.', 'Duskbat Pelt', false, 5],
    some: ['bring five duskbat pelts and some coarse thread to gretchen dedmar.', 'Coarse Thread', false, 1],
    joined: ['bring twenty-four robo-mechanical guts to shoni.', 'Robo-mechanical Guts', true, 24],
    pieces: ['bring 10 pieces of turtle meat and some soothing spices to chef jessen.', 'Turtle Meat', false, 10],
    of: ["bring 3 silk cloth and 2 of clara's fresh apples to tyrion.", "Clara's Fresh Apple", false, 2],
    pair: ['bring a pair of perfect courser antlers to ogtinc.', 'Perfect Courser Antler', true, 2],
    // The second mention has it.
    later: ['use the jar on the termites. gather 12 termites for mickey.', 'Termite', true, 12],
    tooMany: ["use the jar. after you've gathered 100 plagueland termites, return.", 'Plagueland Termites', true, null],
    // As before: the name's first word, the only target's number, nothing said.
    first: ['kill 10 gnolls and 3 wolves.', 'Gnoll Poacher', false, 10],
    first3: ['slay 7 orcs and 3 wolves.', 'Orc Raider', false, null],
    only: ['kill them until you have 12 of their skulls.', 'Troll Skull', true, 12],
    unsaid: ['collect 8 bones and the skull.', 'Ancient Relic', false, null],
    // A name inside a word is no mention of it.
    inside: ['explore the mine and bring 5 iron bars.', 'Ore', false, null],
    insideUtf8: ['trae 5 corazón', 'N', false, null],
    startsUtf8: ['trae 5 flores y la poción.', 'Poci', false, null],
  };
  const list = Object.entries(texts);
  const out = json(`RESULT = ns.Json.Encode({ ${list.map(([, c]) => `ns.QuestHelp.CountIn(${c.slice(0, 3).map((v) => JSON.stringify(v)).join(', ')}) or false`).join(', ')} })`);
  assert.deepEqual(Object.fromEntries(list.map(([k], i) => [k, out[i] || null])), Object.fromEntries(list.map(([k, c]) => [k, c[3]])));
});

test('counts: what only one creature or object with one spawn point gives is one when the text doesn\'t say; its number when it does', () => {
  const out = json(`
    BEASTS(5441, "Lone Boss", 60, 60, 1) BEASTS(5442, "Pair Boss", 61, 60, 2) BEASTS(5443, "Other Boss", 62, 60, 1)
    NPCS[5444] = { name = "Two Zones", spawns = { [331] = { { 60, 60 } }, [17] = { { 50, 50 } } } }
    OBJECTS[5445] = { name = "Lone Chest", spawns = { [331] = { { 60, 61 } } } }
    OBJECTS[5446] = { name = "Attack Plan", spawns = { [331] = { { 60, 62 } } } }
    local function item(id, drops, objects) ITEMS[id] = { name = "Trophy " .. id, npcDrops = drops, objectDrops = objects } return { nil, nil, { { id } } } end
    OFFER(5450, "One", 8001, { objectives = item(5450, { 5441 }) })
    OFFER(5451, "Two Points", 8001, { objectives = item(5451, { 5442 }) })
    OFFER(5452, "Two Creatures", 8001, { objectives = item(5452, { 5441, 5443 }) })
    OFFER(5453, "Two Zones", 8001, { objectives = item(5453, { 5444 }) })
    OFFER(5454, "Chest", 8001, { objectives = item(5454, nil, { 5445 }) })
    OFFER(5455, "The Plan", 8001, { objectives = { nil, { { 5446 } } }, objectivesText = { "Destroy the 3 sets of plans." , "Kill 2 guards." } })
    QUESTS[5455].objectives[1] = { { 5442 } }
    OFFER(5456, "Its Head", 8001, { objectives = { { { 5441 } } } })
    OFFER(5457, "Said", 8001, { objectives = item(5457, { 5441 }), objectivesText = { "Bring 5 Trophy 5457." } })
    NPCS[5447] = { name = "Nobody Knows Where" }
    OFFER(5458, "One of Two", 8001, { objectives = item(5458, { 5441, 5447 }) })
    local a = {}
    for i = 5450, 5458 do local n = ns.QuestHelp:Needs({ i })[i] for _, t in ipairs(n.targets) do a[#a + 1] = t.key .. "=" .. tostring(t.count) end end
    RESULT = ns.Json.Encode(a)`, {}, CAMP);
  assert.deepEqual(out, ['i5450=1', 'i5451=nil', 'i5452=nil', 'i5453=nil', 'i5454=1', 'n5442=nil', 'o5446=1', 'n5441=1', 'i5457=5', 'i5458=nil']);
});

// Givers and hand-ins with no place (C5).
const PLACES = `
  BEASTS(5501, "Thistle Boar", 55, 56, 20)
  -- Two givers: the first with no spawn point, the second at the camp.
  NPCS[8101] = { name = "Wanderer", friendlyToFaction = "H" }
  GIVER(8102, "Camp Cook", 53, 51)
  OFFER(5500, "Cook's Boars", 8101, { objectives = { { { 5501 } } }, startedBy = { { 8101, 8102 } }, finishedBy = { { 8102 } } })
  -- Its only giver has no place; its hand-in NPC has none.
  OFFER(5510, "Lost Giver", 8101, { objectives = { { { 5501 } } }, finishedBy = { { 8001 } } })
  NPCS[8103] = { name = "Ghost", friendlyToFaction = "H" }
  OFFER(5520, "Lost Ender", 8001, { objectives = { { { 5501 } } }, finishedBy = { { 8103 } } })
  -- Handed in to the Runner or to its own giver: at its giver's place.
  OFFER(5530, "Either Way", 8001, { objectives = { { { 5501 } } }, finishedBy = { { 8002, 8001 } } })
`;

test('a giver with a place is preferred; a quest to pick up whose giver or hand-in NPC has no place is left out with why; one its giver takes back is handed in where it was picked up', () => {
  const out = json(`
    local r = PLAN(true)
    local d = ns.Route:Diagnostics()
    local t = r.stops.t5530
    RESULT = ns.Json.Encode({ cook = { r.stops.p5500 and r.stops.p5500.giver or false, r.stops.p5500 and r.stops.p5500.x or false },
      lost = { r.stops.p5510 ~= nil, r.stops.p5520 ~= nil }, noPlace = r.excluded.noPlace or 0, work = d.workLeftOut or false,
      why = { ns.Route:RouteReason(r, 5510, 0), ns.Route:RouteReason(r, 5520, 0) },
      either = t and { t.giver, t.x, t.y } or false })`, {}, CAMP + PLACES);
  assert.deepEqual(out.cook, ['Camp Cook', 53]);
  assert.deepEqual(out.lost, [false, false]);
  assert.equal(out.noPlace, 2);
  assert.deepEqual(out.work, ['p5510 Lost Giver: no place for its quest giver in the quest database',
    'p5520 Lost Ender: no place for the NPC it is handed in to in the quest database']);
  assert.deepEqual(out.why, ['no place for its quest giver in the quest database: never only picked up',
    'no place for the NPC it is handed in to in the quest database: never only picked up']);
  assert.deepEqual(out.either, ['Camp Elder', 52, 50]);
});

// Items found nowhere in the world, and items a quest needs (C8).
const ITEMS_ = `
  BEASTS(5601, "Mossy Boar", 55, 56, 20)
  ITEMS[5602] = { name = "Bundle of Torches" }
  OFFER(5600, "Burn the Nests", 8001, { objectives = { { { 5601 } } }, requiredSourceItems = { 5602 } })
  OFFER(5603, "Given Torches", 8001, { objectives = { { { 5601 } } }, requiredSourceItems = { 5602 }, sourceItemId = 5602 })
  BAGS = {}
  GetItemCount = function(item) return BAGS[item] or (item == 6948 and 1 or 0) end
`;

test('items found nowhere in the world: only the hand-in, once complete; a quest needing an item its giver doesn\'t hand over: left out unless it is in the bags', () => {
  const run = (locale) => json(`
    -- Morrowgrain Research: its morrowgrain grows from a seed (no source in QuestieDB).
    ADD_QUEST(5610, "Morrowgrain Research", 1440, 0.56, 0.56, false, 30)
    QUESTS[5610].objectives = { nil, nil, { { 5611 } } }
    ITEMS[5611] = { name = "Morrowgrain" }
    local r = PLAN(true)
    local a = { grain = { r.stops.o5610 ~= nil, r.stops.t5610 ~= nil, r.excluded.noSource or 0 }, why = ns.Route:RouteReason(r, 5610, 0),
      torches = { r.stops.p5600 ~= nil, r.stops.p5603 ~= nil, r.excluded.needsItem or 0 }, itemWhy = ns.Route:RouteReason(r, 5600, 0),
      left = ns.RouteUI:ViewData().leftOut or "" }
    -- In the bags now; and the morrowgrain gathered.
    BAGS[5602] = 3
    COMPLETE[5610] = true
    NEXT_WAYPOINT[5610] = { 1440, 0.57, 0.56 }
    r = PLAN(true)
    a.after = { r.stops.p5600 ~= nil, r.stops.t5610 ~= nil, r.excluded.noSource or 0 }
    RESULT = ns.Json.Encode(a)`, { LOCALE: locale }, CAMP + ITEMS_);
  const en = run('enUS');
  assert.deepEqual(en.grain, [false, false, 1]);
  assert.equal(en.why, 'needs items you make or buy: Morrowgrain');
  assert.deepEqual(en.torches, [false, true, 1], 'the giver hands the torches over for the second');
  assert.equal(en.itemWhy, 'needs Bundle of Torches, which its giver doesn\'t hand over and you don\'t have');
  assert.match(en.left, /1 need an item you don't have, 1 with items you make or buy \(handed in once complete\)/);
  assert.deepEqual(en.after, [true, true, 0]);
  const es = run('esES');
  assert.match(es.left, /1 necesitan un objeto que no tienes, 1 con objetos que fabricas o compras tú \(se entregan al completarlas\)/);
});

test('a quest abandoned stays out like a skip, "failed" when it had failed; the skipped line and its reason say so; picked up again, it comes back', () => {
  const out = json(`
    FAILED = {}
    C_QuestLog.IsFailed = function(id) return FAILED[id] or false end
    local r = PLAN(true)
    ABANDON(5700)
    FAILED[5701] = true
    FIRE("QUEST_LOG_UPDATE")
    ABANDON(5701)
    RUN_FRAMES(150)
    local a = { recs = { ns.Route.SkipRecord(5700) and ns.Route.SkipRecord(5700).why or false, ns.Route.SkipRecord(5701) and ns.Route.SkipRecord(5701).why or false } }
    a.skipped = ns.Route:Diagnostics().skipped
    r = PLAN(true)
    a.plan = { r.stops.p5700 ~= nil, r.stops.p5701 ~= nil, r.excluded.skipped or 0 }
    a.why = { ns.Route:RouteReason(r, 5700, 0), ns.Route:RouteReason(r, 5701, 0) }
    a.nearby = ns.Route:Diagnostics().nearbyLeftOut or {}
    -- Picked up again: the record goes.
    ACCEPT(5700, "Given Up", 30)
    a.again = ns.Route.SkipRecord(5700) == nil
    RESULT = ns.Json.Encode(a)`, {}, CAMP + `
    -- Two quests in the log, each with work by its giver at the camp.
    ADD_QUEST(5700, "Given Up", 1440, 0.55, 0.50, false, 30)
    ADD_QUEST(5701, "Escort Gone Wrong", 1440, 0.56, 0.50, false, 30)
    GIVE_WORK()
  `);
  assert.deepEqual(out.recs, ['abandoned', 'failed']);
  assert.match(out.skipped, /^2 \((5700 abandoned|5701 failed) at \d{4}-\d\d-\d\d \d\d:\d\d, (5700 abandoned|5701 failed) at \d{4}-\d\d-\d\d \d\d:\d\d\)$/);
  assert.deepEqual(out.plan, [false, false, 2]);
  assert.match(out.why[0], /^you abandoned it on \d{4}-\d\d-\d\d \d\d:\d\d$/);
  assert.match(out.why[1], /^it failed and you abandoned it on \d{4}-\d\d-\d\d \d\d:\d\d$/);
  assert.ok(out.nearby.some((l) => /^p5700 Given Up: rule skipped: you abandoned it on /.test(l)), out.nearby.join('\n'));
  assert.equal(out.again, true);
});
