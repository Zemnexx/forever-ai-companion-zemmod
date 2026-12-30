// Reputation in the quest route (QuestHelp.lua, Route.lua): a quest that
// needs a reputation the character does not have (QuestieDB's
// requiredMinRep / requiredMaxRep) stays out wherever it could come in: a
// pick-up close by, for later, on the way, a predicted follow-up; one in the
// log whose reputation is lost is neither planned nor handed in. A quest its
// giver's window didn't list (a requirement the data doesn't show) is learned
// per character and left out until the level or the reputations change, or
// a day passes. Each zone map is 4000 yd across: one map unit is 40 yd.
import test from 'node:test';
import assert from 'node:assert/strict';
import { runLua } from './helpers.js';
import { buildRouteSystem } from '../src/route.js';
import { BOOT, ROUTE_FILES, ROUTE_PRELUDE } from './route-game.js';

const lua = (script, globals = {}, before = '') => runLua(before + BOOT + script, globals, ROUTE_FILES, ROUTE_PRELUDE);
const json = (script, globals, before) => JSON.parse(lua(script, globals, before));

// Level 30 at (50, 50) in Ashenvale, two camps of four quests at level 32
// (as route-green.test.js): one by the character (52, 50), one at (10, 10).
// REP: the character's reputation values by faction (Argent Dawn 529 at
// 1,200: Neutral); the game's standing words (FACTION_STANDING_LABELn).
const WORLD = `
  for k in pairs(QUESTS) do QUESTS[k] = nil end
  LOG, COMPLETE, NEXT_WAYPOINT, UIMAP, ONMAP, OBJECTIVES = {}, {}, {}, {}, {}, {}
  LEVEL = 30
  MAP, POS, ZONE, SUBZONE = 1440, { 0.5, 0.5 }, "Ashenvale", ""
  function QUEST(id, name, level, x, y, bx, by)
    NPCS[40000 + id] = { name = "Giver " .. id, friendlyToFaction = "H", spawns = { [331] = { { x, y } } } }
    NPCS[50000 + id] = { name = "Beast " .. id, spawns = { [331] = { { bx, by }, { bx + 1, by } } } }
    QUESTS[id] = QUEST_ROW(name, 331, level, 40000 + id, { objectives = { { { 50000 + id } } }, finishedBy = { { 40000 + id } } })
    QUESTS[id].requiredLevel = level - 3
  end
  for i = 1, 4 do QUEST(3000 + i, "Camp " .. i, 32, 52, 50, 55, 50) end
  for i = 1, 4 do QUEST(3010 + i, "West Camp " .. i, 32, 10, 10, 13, 10) end
  function IN_PLAN(r, q) return (r.stops["p" .. q] or r.stops["o" .. q] or r.stops["t" .. q]) ~= nil end
  REP, FNAMES = { [529] = 1200 }, { [529] = "Argent Dawn" }
  C_Reputation = {
    GetFactionDataByID = function(id)
      if REP[id] == nil then return nil end
      local level = 1
      for i, min in ipairs({ -42000, -6000, -3000, 0, 3000, 9000, 21000, 42000 }) do if REP[id] >= min then level = i end end
      return { factionID = id, name = FNAMES[id] or ("Faction " .. id), currentStanding = REP[id], reaction = level }
    end,
    GetNumFactions = function() return 1 end,
    GetFactionDataByIndex = function(i) if i == 1 then return C_Reputation.GetFactionDataByID(529) end end,
  }
  local words = LOCALE == "esES" and { "Odiado", "Hostil", "Adverso", "Neutral", "Amistoso", "Honorable", "Reverenciado", "Exaltado" }
    or { "Hated", "Hostile", "Unfriendly", "Neutral", "Friendly", "Honored", "Revered", "Exalted" }
  for i, w in ipairs(words) do _G["FACTION_STANDING_LABEL" .. i] = w end
`;

// Needing Argent Dawn Friendly (3,000), each where it could come in:
//   3811 a quest to pick up by the character (51, 51);
//   3812 a green one (25) by the camp (taken on the way, as Green A of route-green.test.js);
//   3813 one at +3 (above the limit at +2: never picked up) by the character (51, 49);
//   3815 the follow-up of Camp 1 (predicted after its hand-in), given at the camp.
// And 3814, only below Friendly (requiredMaxRep).
const DAWN = `
  QUEST(3811, "Dawn Errand", 30, 51, 51, 53, 51)
  QUEST(3812, "Dawn Green", 25, 52.5, 51, 55, 51)
  -- (Its creatures of the character's level, as QuestieDB gives them: their kills worth the plan's rate on the way.)
  NPCS[50000 + 3812].minLevel, NPCS[50000 + 3812].maxLevel = 30, 30
  QUEST(3813, "Dawn Later", 33, 51, 49, 53, 49)
  QUEST(3815, "Camp Follow", 32, 52, 50, 55, 50)
  QUESTS[3815].preQuestSingle = { 3001 }
  for _, id in ipairs({ 3811, 3812, 3813, 3815 }) do QUESTS[id].requiredMinRep = { 529, 3000 } end
  QUEST(3814, "Before The Dawn", 30, 51, 52, 53, 52)
  QUESTS[3814].requiredMaxRep = { 529, 3000 }
`;

test('a quest needing reputation you don\'t have stays out wherever it could come in (close by, on the way, a predicted follow-up); at that standing it is planned; requiredMaxRep the other way', () => {
  const run = (value) => json(`
    REP[529] = ${value}
    local r = PLAN(true)
    local a = { excluded = r.excluded, why = ns.Route:RouteReason(r, 3811, 0) or false, why14 = ns.Route:RouteReason(r, 3814, 0) or false,
      follow = r.stops.p3815 and r.stops.p3815.predicted or false,
      green = r.stops.p3812 and r.stops.p3812.onWay or false, line = ns.Route:Diagnostics().reputation or false }
    for _, q in ipairs({ 3811, 3812, 3813, 3814, 3815 }) do a[tostring(q)] = IN_PLAN(r, q) end
    local payload = ns.Route:Payload(r)
    a.sent = {}
    for _, s in ipairs(payload.stops) do a.sent[#a.sent + 1] = s.id end
    RESULT = ns.Json.Encode(a)`, {}, WORLD + DAWN);
  const neutral = run(1200);
  assert.deepEqual([neutral['3811'], neutral['3812'], neutral['3813'], neutral['3815']], [false, false, false, false]);
  assert.equal(neutral['3814'], true, 'below Friendly: the requiredMaxRep quest is open');
  assert.ok(!neutral.sent.some((id) => /^[pot]381[1235]$/.test(id)), neutral.sent.join());
  assert.equal(neutral.excluded.rep, 3, 'the current zone\'s three (the follow-up is not open yet)');
  assert.equal(neutral.why, 'needs reputation you don\'t have (Argent Dawn at least Friendly)');
  assert.match(neutral.line, /^left out: 3 \(3811 Argent Dawn at least Friendly \(3000\), have Neutral \(1200\); 3812 .*; 3813 .*\); not offered: none; /);
  const friendly = run(3000);
  assert.equal(friendly['3811'], true);
  assert.equal(friendly.green, 'green', 'on the way');
  assert.equal(friendly['3812'], true);
  assert.equal(friendly['3813'], false, 'above the level limit: never picked up');
  assert.equal(friendly.follow, true, 'predicted after Camp 1\'s hand-in');
  assert.equal(friendly['3814'], false, 'Friendly: the requiredMaxRep quest is closed');
  assert.equal(friendly.why14, 'needs reputation you don\'t have (Argent Dawn below Friendly)');
  assert.equal(friendly.excluded.rep, 1);
});

test('a quest in the log whose reputation is lost is neither planned nor handed in; an unknown standing never leaves one out', () => {
  const out = json(`
    ADD_QUEST(3820, "Dawn Duty", 1440, 0.51, 0.53, false, 30)
    ADD_QUEST(3821, "Dawn Done", 1440, 0.51, 0.54, true, 30)
    ADD_QUEST(3822, "Unknown Duty", 1440, 0.51, 0.55, false, 30)
    QUESTS[3820].requiredMinRep, QUESTS[3821].requiredMinRep = { 529, 3000 }, { 529, 3000 }
    QUESTS[3822].requiredMinRep = { 999, 3000 }
    local r = PLAN(true)
    RESULT = ns.Json.Encode({ duty = IN_PLAN(r, 3820), done = IN_PLAN(r, 3821), unknown = IN_PLAN(r, 3822), rep = r.excluded.rep or 0,
      why = ns.Route:RouteReason(r, 3821, 0) or false })`, {}, WORLD);
  assert.equal(out.duty, false);
  assert.equal(out.done, false, 'not handed in either');
  assert.equal(out.unknown, true, 'a faction the game says nothing of: never on doubt');
  assert.equal(out.rep, 2);
  assert.equal(out.why, 'needs reputation you don\'t have (Argent Dawn at least Friendly)');
});

// A giver by the character (51, 51), NPC 43830: QuestieDB says it starts 3830
// and 3831 (questStarts); its window lists 3831 only. NPC 43840 (no
// questStarts: the zone's quests it starts) gives 3840, listed by nobody.
const GIVER = `
  QUEST(3830, "Field Orders", 30, 51, 51, 53, 51)
  QUEST(3831, "Field Supplies", 30, 51, 51, 53, 51)
  QUESTS[3831].startedBy = { { 43830 } }
  NPCS[43830].questStarts = { 3830, 3831 }
  QUEST(3840, "Ridge Orders", 30, 51, 49, 53, 49)
  NPC_GUID = nil
  UnitGUID = function(unit) if unit == "npc" then return NPC_GUID end return "Player-1-00ROUTE1" end
  OFFERED = {}
  C_GossipInfo = {
    GetAvailableQuests = function() local out = {} for _, id in ipairs(OFFERED) do out[#out + 1] = { questID = id } end return out end,
    GetActiveQuests = function() return {} end,
  }
  function TALK(npc, offered)
    NPC_GUID, OFFERED = "Creature-0-1-0-1-" .. npc .. "-0000ABCD", offered
    FIRE("GOSSIP_SHOW")
  end
`;

test('the giver\'s window: a quest it doesn\'t list is learned and left out, back after a level-up, a standing crossed or a day (not reputation gained within a standing); one it lists is unaffected and drops a record', () => {
  const out = json(`
    STAY_OFF()
    local function state()
      local r = PLAN(true)
      return { orders = IN_PLAN(r, 3830), supplies = IN_PLAN(r, 3831), ridge = IN_PLAN(r, 3840), notOffered = r.excluded.notOffered or 0 }
    end
    local a = {}
    a.before = state()
    TALK(43830, { 3831 })
    TALK(43840, {})
    local store = ns.Core:CharData().questsNotOffered
    a.recorded = { store[3830] and store[3830].npc or false, store[3831] ~= nil, store[3840] and store[3840].npc or false }
    a.after = state()
    local r = ns.Route:Current()
    a.why = ns.Route:RouteReason(r, 3830, 0)
    a.line = ns.Route:Diagnostics().reputation
    -- A level up: back.
    LEVEL = 31
    a.level = state()
    -- Learned again at level 31; reputation gained within Neutral (any hand-in): still out; Friendly reached: back.
    TALK(43830, { 3831 })
    a.again = state()
    REP[529] = 1500
    a.within = state()
    REP[529] = 3000
    a.rep = state()
    -- Learned again, then a day later: back.
    TALK(43830, { 3831 })
    NOW = NOW + 24 * 3600
    a.day = state()
    -- Listed again by its giver: the record goes.
    TALK(43830, { 3831 })
    TALK(43830, { 3830, 3831 })
    a.listed = { ns.Core:CharData().questsNotOffered[3830] ~= nil, state().orders }
    RESULT = ns.Json.Encode(a)`, {}, WORLD + GIVER);
  assert.deepEqual(out.before, { orders: true, supplies: true, ridge: true, notOffered: 0 });
  assert.deepEqual(out.recorded, [43830, false, 43840], 'the zone\'s quests it starts when QuestieDB has no questStarts');
  assert.deepEqual(out.after, { orders: false, supplies: true, ridge: false, notOffered: 2 });
  assert.equal(out.why, 'its giver didn\'t offer it to you when you were there (a requirement the data doesn\'t show, often reputation)');
  assert.match(out.line, /not offered: 2 \((3830 by 43830|3840 by 43840) at \d{4}-\d\d-\d\d \d\d:\d\d \(rewards: none in Questie\); (3830 by 43830|3840 by 43840) at [^;]*\); unfriendly seen: none; /);
  assert.equal(out.level.orders, true);
  assert.equal(out.again.orders, false);
  assert.equal(out.within.orders, false, 'the same standing: the record holds');
  assert.equal(out.rep.orders, true);
  assert.equal(out.day.orders, true);
  assert.deepEqual(out.listed, [false, true]);
});

test('the texts in both languages: the count, the reasons, the standing words; the AI is told', () => {
  const run = (locale) => json(`
    TALK(43830, { 3831 })
    local r = PLAN(true)
    local L = ns.L
    RESULT = ns.Json.Encode({ left = ns.Route:ExcludedText(r), rep = ns.Route.RepReason({ faction = 529, need = 9000 }, L),
      below = ns.Route.RepReason({ faction = 529, need = 3000, below = true }, L), hostile = ns.Route.RepReason({ hostile = true }, L),
      offered = L.ROUTE_WHY_NOT_OFFERED })`, { LOCALE: locale }, WORLD + DAWN + GIVER);
  const en = run('enUS');
  assert.equal(en.left, 'Left out: 3 need reputation, 1 not offered by their giver.');
  assert.equal(en.rep, 'needs reputation you don\'t have (Argent Dawn at least Honored)');
  assert.equal(en.below, 'needs reputation you don\'t have (Argent Dawn below Friendly)');
  assert.equal(en.hostile, 'needs reputation you don\'t have (with a faction hostile to you)');
  const es = run('esES');
  assert.equal(es.left, 'Fuera de la ruta: 3 necesitan reputación, 1 no las ofrece quien las da.');
  assert.equal(es.rep, 'necesita una reputación que no tienes (Argent Dawn al menos Honorable)');
  assert.equal(es.below, 'necesita una reputación que no tienes (Argent Dawn por debajo de Amistoso)');
  assert.equal(es.hostile, 'necesita una reputación que no tienes (con una facción hostil contigo)');
  assert.equal(es.offered, 'quien la da no te la ofreció cuando estuviste allí (un requisito que los datos no muestran, a menudo reputación)');
  assert.match(buildRouteSystem('en'), /"rep": quests that need a reputation the character doesn't have; "notOffered": quests their giver didn't offer/);
});
