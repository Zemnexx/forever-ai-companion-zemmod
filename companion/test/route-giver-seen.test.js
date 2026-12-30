// What the game shows of a quest giver, learned in the quest route
// (QuestHelp.lua, Route.lua). A quest panel an NPC opens straight away, with
// no list, means it has that one quest: the others QuestieDB places at it
// are learned as not offered, but never from a panel reached by picking from
// a list. An NPC the character targets or points at whose reaction is
// Unfriendly or worse won't give quests: recorded, and a quest whose every
// giver is so recorded is left out, until the NPC is seen Neutral or better
// or the reputations change; never read in combat or when the game keeps the
// unit's identity secret. The diagnostics' reputation line is always there,
// with what the giver rule saw for the plan's pick-ups. Each zone map is
// 4000 yd across: one map unit is 40 yd.
import test from 'node:test';
import assert from 'node:assert/strict';
import { runLua } from './helpers.js';
import { BOOT, ROUTE_FILES, ROUTE_PRELUDE } from './route-game.js';

const lua = (script, globals = {}, before = '') => runLua(before + BOOT + script, globals, ROUTE_FILES, ROUTE_PRELUDE);
const json = (script, globals, before) => JSON.parse(lua(script, globals, before));

// Level 30 Horde at (50, 50) in Ashenvale, two camps of four quests at level
// 32 (as route-reputation.test.js). REP: the character's reputation values
// (Argent Dawn 529 at 1,200, the one row of the reputation list: the
// fingerprint).
const WORLD = `
  for k in pairs(QUESTS) do QUESTS[k] = nil end
  LOG, COMPLETE, NEXT_WAYPOINT, UIMAP, ONMAP, OBJECTIVES = {}, {}, {}, {}, {}, {}
  LEVEL = 30
  MAP, POS, ZONE, SUBZONE = 1440, { 0.5, 0.5 }, "Ashenvale", ""
  function QUEST(id, name, level, x, y, bx, by, template)
    NPCS[40000 + id] = { name = "Giver " .. id, friendlyToFaction = "H", factionID = template, spawns = { [331] = { { x, y } } } }
    NPCS[50000 + id] = { name = "Beast " .. id, spawns = { [331] = { { bx, by }, { bx + 1, by } } } }
    QUESTS[id] = QUEST_ROW(name, 331, level, 40000 + id, { objectives = { { { 50000 + id } } }, finishedBy = { { 40000 + id } } })
    QUESTS[id].requiredLevel = level - 3
  end
  for i = 1, 4 do QUEST(3000 + i, "Camp " .. i, 32, 52, 50, 55, 50) end
  for i = 1, 4 do QUEST(3010 + i, "West Camp " .. i, 32, 20, 20, 23, 20) end
  function IN_PLAN(r, q) return (r.stops["p" .. q] or r.stops["o" .. q] or r.stops["t" .. q]) ~= nil end
  REP, FNAMES = { [529] = 1200 }, { [529] = "Argent Dawn", [576] = "Timbermaw Hold" }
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

// Ekkal (43851) by the character (51, 51): QuestieDB says he starts 3851
// (Report to Rageroar) and 3852, and takes 3850 (Legashi Horns, in the log).
// UNITS: the GUID of each unit ("npc": the one whose window is open);
// QUEST_ID: the quest of the open panel (GetQuestID); OFFERED: what a list
// shows (gossip or greeting).
const EKKAL = `
  QUEST(3851, "Report to Rageroar", 30, 51, 51, 53, 51)
  QUEST(3852, "Ekkal's Errand", 30, 51, 51, 53, 51)
  QUESTS[3852].startedBy = { { 43851 } }
  NPCS[43851].name, NPCS[43851].questStarts = "Ekkal", { 3851, 3852 }
  ADD_QUEST(3850, "Legashi Horns", 1440, 0.51, 0.51, false, 30)
  QUESTS[3850].finishedBy = { { 43851 } }
  NPCS[43851].questEnds = { 3850 }
  UNITS = {}
  UnitGUID = function(unit) return UNITS[unit] or (unit == "player" and "Player-1-00ROUTE1" or nil) end
  QUEST_ID = 0
  GetQuestID = function() return QUEST_ID end
  OFFERED = {}
  C_GossipInfo = {
    GetAvailableQuests = function() local out = {} for _, id in ipairs(OFFERED) do out[#out + 1] = { questID = id } end return out end,
    GetActiveQuests = function() return {} end,
  }
  GetNumAvailableQuests = function() return #OFFERED end
  GetAvailableQuestInfo = function(i) return false, 0, false, false, OFFERED[i] end
  function GUID(npc) return "Creature-0-1-0-1-" .. npc .. "-0000ABCD" end
  -- A panel (QUEST_DETAIL, QUEST_PROGRESS, QUEST_COMPLETE) for quest q at NPC npc.
  function PANEL(event, npc, q) UNITS.npc, QUEST_ID = GUID(npc), q; FIRE(event) end
  -- A list (GOSSIP_SHOW or QUEST_GREETING) at NPC npc showing offered.
  function LIST(event, npc, offered) UNITS.npc, OFFERED = GUID(npc), offered; FIRE(event) end
  function NOT_OFFERED(q) local s = ns.Core:CharData().questsNotOffered return s and s[q] and s[q].npc or false end
`;

test('a panel an NPC opens straight away: its other quests are learned as not offered, the panel\'s own quest is not', () => {
  const out = json(`
    local a = {}
    local r = PLAN(true)
    a.before = { IN_PLAN(r, 3851), IN_PLAN(r, 3852) }
    -- Ekkal opens his progress panel for Legashi Horns (in the log), no list.
    PANEL("QUEST_PROGRESS", 43851, 3850)
    a.progress = { NOT_OFFERED(3851), NOT_OFFERED(3852), NOT_OFFERED(3850) }
    -- The reward panel follows: the same interaction, nothing else changes.
    PANEL("QUEST_COMPLETE", 43851, 3850)
    FIRE("QUEST_FINISHED")
    r = PLAN(true)
    a.after = { IN_PLAN(r, 3851), IN_PLAN(r, 3852), r.excluded.notOffered or 0 }
    a.why = ns.Route:RouteReason(r, 3851, 0)
    -- Later he opens the offer of 3851 straight away: 3851 is offered (its record goes), 3852 still not.
    NOW = NOW + 60
    PANEL("QUEST_DETAIL", 43851, 3851)
    FIRE("QUEST_FINISHED")
    a.detail = { NOT_OFFERED(3851), NOT_OFFERED(3852) }
    -- A quest shared by another player (a player's GUID): nothing learned.
    ns.Core:CharData().questsNotOffered = {}
    UNITS.npc, QUEST_ID = "Player-1-00OTHER1", 3851
    FIRE("QUEST_DETAIL")
    a.shared = { NOT_OFFERED(3851), NOT_OFFERED(3852) }
    RESULT = ns.Json.Encode(a)`, {}, WORLD + EKKAL);
  assert.deepEqual(out.before, [true, true]);
  assert.deepEqual(out.progress, [43851, 43851, false], 'the quests he would list: neither shown, so neither offered');
  assert.deepEqual(out.after, [false, false, 2]);
  assert.equal(out.why, 'its giver didn\'t offer it to you when you were there (a requirement the data doesn\'t show, often reputation)');
  assert.deepEqual(out.detail, [false, 43851]);
  assert.deepEqual(out.shared, [false, false]);
});

test('a list that doesn\'t show a quest the route picks up there: its pick-up, objective and hand-in are gone at once, saying why; the rest is re-sorted', () => {
  const out = json(`
    local r = PLAN(true)
    local a = { before = { IN_PLAN(r, 3851), IN_PLAN(r, 3852) } }
    LIST("GOSSIP_SHOW", 43851, { 3851 })
    local states = {}
    for _, st in ipairs(r.steps) do
      local s = st.stop and r.stops[st.stop]
      if s and (s.q == 3851 or s.q == 3852) then states[st.stop] = tostring(st.state) .. (st.goneWhy and (":" .. st.goneWhy) or "") end
    end
    a.states, a.trigger = states, r.resorted and r.resorted.trigger
    for i, st in ipairs(r.steps) do if st.stop == "p3852" then a.row = ns.RouteUI.RowSub(ns.Route:Rows()[i]) end end
    RESULT = ns.Json.Encode(a)`, {}, WORLD + EKKAL);
  assert.deepEqual(out.before, [true, true]);
  assert.equal(out.states.p3852, 'gone:notOffered');
  assert.equal(out.states.o3852, 'gone:notOffered');
  assert.equal(out.states.t3852, 'gone:notOffered');
  assert.equal(out.states.p3851, 'nil', 'the one it shows stays');
  assert.equal(out.trigger, 'not offered');
  assert.match(out.row, /not offered by its giver/);
});

test('a panel reached from a list never counts as straight away: gossip (closed before or after), greeting, a reward panel read slowly; after the interaction, a panel straight away does', () => {
  const out = json(`
    local a = {}
    -- Gossip list, then the offer: the list closes as the panel opens (after).
    LIST("GOSSIP_SHOW", 43851, { 3851, 3852 })
    PANEL("QUEST_DETAIL", 43851, 3851)
    FIRE("GOSSIP_CLOSED")
    FIRE("QUEST_FINISHED")
    a.after = NOT_OFFERED(3852)
    -- The list closes first, the panel a moment later.
    NOW = NOW + 30
    LIST("GOSSIP_SHOW", 43851, { 3851, 3852 })
    FIRE("GOSSIP_CLOSED")
    NOW = NOW + 0.5
    PANEL("QUEST_DETAIL", 43851, 3851)
    FIRE("QUEST_FINISHED")
    a.before = NOT_OFFERED(3852)
    -- Legashi Horns picked from the list; the reward panel comes after a long read.
    NOW = NOW + 30
    LIST("GOSSIP_SHOW", 43851, { 3851, 3852 })
    PANEL("QUEST_PROGRESS", 43851, 3850)
    FIRE("GOSSIP_CLOSED")
    NOW = NOW + 20
    PANEL("QUEST_COMPLETE", 43851, 3850)
    FIRE("QUEST_FINISHED")
    a.slow = NOT_OFFERED(3852)
    -- A greeting list (the quest frame), then the offer.
    NOW = NOW + 30
    LIST("QUEST_GREETING", 43851, { 3851, 3852 })
    PANEL("QUEST_DETAIL", 43851, 3851)
    FIRE("QUEST_FINISHED")
    a.greeting = NOT_OFFERED(3852)
    -- Another NPC's list does not cover Ekkal's panel.
    NOW = NOW + 30
    LIST("GOSSIP_SHOW", 43001, { 3001 })
    FIRE("GOSSIP_CLOSED")
    PANEL("QUEST_DETAIL", 43851, 3851)
    FIRE("QUEST_FINISHED")
    a.other = NOT_OFFERED(3852)
    -- Ekkal again, later, straight to the offer: learned.
    ns.Core:CharData().questsNotOffered = {}
    NOW = NOW + 30
    PANEL("QUEST_DETAIL", 43851, 3851)
    FIRE("QUEST_FINISHED")
    a.later = NOT_OFFERED(3852)
    RESULT = ns.Json.Encode(a)`, {}, WORLD + EKKAL);
  assert.equal(out.after, false);
  assert.equal(out.before, false);
  assert.equal(out.slow, false, 'the reward panel keeps the verdict of the progress panel picked from the list');
  assert.equal(out.greeting, false);
  assert.equal(out.other, 43851);
  assert.equal(out.later, 43851);
});

// Furze (43860): gives 3860 (no factionID in QuestieDB) and, with a plain
// giver, 3862. 53860: a beast (no quests). 43870: the other side's quest
// giver. Hostile 43875 takes 3875, in the log. REACTION: UnitReaction(unit,
// "player"); READS: how often it was asked.
const FURZE = `
  QUEST(3860, "Encroaching Corruption", 30, 51, 51, 53, 51)
  NPCS[43860].name, NPCS[43860].questStarts = "Furze", { 3860, 3862 }
  QUEST(3862, "Two Givers", 30, 51, 52, 53, 52)
  QUESTS[3862].startedBy = { { 43860, 43862 } }
  QUEST(3870, "Alliance Errand", 30, 51, 48, 53, 48)
  NPCS[43870].friendlyToFaction, NPCS[43870].questStarts = "A", { 3870 }
  ADD_QUEST(3875, "Hide Delivery", 1440, 0.51, 0.53, true, 30)
  QUESTS[3875].finishedBy = { { 43875 } }
  NPCS[43875] = { name = "Grumpy Ender", friendlyToFaction = "H", questEnds = { 3875 }, spawns = { [331] = { { 51, 53 } } } }
  UNITS, REACTION, READS = {}, {}, 0
  UnitGUID = function(unit) return UNITS[unit] or (unit == "player" and "Player-1-00ROUTE1" or nil) end
  UnitReaction = function(unit, other) READS = READS + 1; return REACTION[unit] end
  UnitName = function(unit) if unit == "target" or unit == "mouseover" then return UNIT_NAME end return "Thrall" end
  function LOOK(event, unit, npc, reaction, name)
    UNITS[unit], REACTION[unit], UNIT_NAME = "Creature-0-1-0-1-" .. npc .. "-0000F00D", reaction, name
    FIRE(event)
  end
  function SEEN(npc) local s = ns.Core:CharData().npcUnfriendly return s and s[npc] and s[npc].reaction or false end
  -- (A first reading, kept apart until another one 10 minutes later makes the record.)
  function FIRST(npc) local s = ns.Core:CharData().npcUnfriendlyFirst return s and s[npc] and s[npc].reaction or false end
  -- Looked at twice, the second time QuestHelp.UNFRIENDLY_AGAIN later: a record.
  function LOOK2(event, unit, npc, reaction, name)
    LOOK(event, unit, npc, reaction, name)
    NOW = NOW + ns.QuestHelp.UNFRIENDLY_AGAIN
    LOOK(event, unit, npc, reaction, name)
  end
`;

test('an NPC seen Unfriendly twice, 10 minutes apart: recorded and its quests left out (every giver), never a complete quest\'s hand-in on it alone; Neutral again or a standing crossed, back (not reputation gained within a standing); nothing read in combat or when secret', () => {
  const out = json(`
    local a = {}
    local function state()
      local r = PLAN(true)
      return { furze = IN_PLAN(r, 3860), two = IN_PLAN(r, 3862), hides = IN_PLAN(r, 3875), rep = r.excluded.rep or 0 }
    end
    a.before = state()
    -- Furze targeted at Unfriendly (3), the beast pointed at (Hostile, no quests), the other side's giver (Hostile), the ender (Hated).
    LOOK("PLAYER_TARGET_CHANGED", "target", 43860, 3, "Furze")
    LOOK("UPDATE_MOUSEOVER_UNIT", "mouseover", 53860, 2, "Beast")
    LOOK("UPDATE_MOUSEOVER_UNIT", "mouseover", 43870, 2, "Alliance Giver")
    LOOK("UPDATE_MOUSEOVER_UNIT", "mouseover", 43875, 1, "Grumpy Ender")
    -- One reading is no record: kept apart, nothing left out.
    a.once = { SEEN(43860), FIRST(43860), FIRST(43875), FIRST(53860), FIRST(43870), state().furze }
    -- Read again 5 minutes later: still none; 10 minutes after the first: recorded.
    NOW = NOW + 300
    LOOK("PLAYER_TARGET_CHANGED", "target", 43860, 3, "Furze")
    LOOK("UPDATE_MOUSEOVER_UNIT", "mouseover", 43875, 1, "Grumpy Ender")
    a.soon = { SEEN(43860), SEEN(43875) }
    NOW = NOW + 300
    LOOK("PLAYER_TARGET_CHANGED", "target", 43860, 3, "Furze")
    LOOK("UPDATE_MOUSEOVER_UNIT", "mouseover", 43875, 1, "Grumpy Ender")
    a.seen = { SEEN(43860), SEEN(53860), SEEN(43870), SEEN(43875), FIRST(43860) }
    a.unfriendly = state()
    local r = ns.Route:Current()
    a.why = ns.Route:RouteReason(r, 3860, 0)
    a.line = ns.Route:Diagnostics().reputation
    -- Neutral again (4): the record goes.
    LOOK("PLAYER_TARGET_CHANGED", "target", 43860, 4, "Furze")
    a.neutral = { SEEN(43860), state().furze }
    -- Seen Unfriendly again (twice); reputation gained within Neutral (any hand-in): the record holds; Friendly reached: it no longer does.
    LOOK2("PLAYER_TARGET_CHANGED", "target", 43860, 3, "Furze")
    a.again = state().furze
    REP[529] = 1500
    a.within = { SEEN(43860), state().furze }
    REP[529] = 3000
    a.rep = state().furze
    ns.Core:CharData().npcUnfriendly, ns.Core:CharData().npcUnfriendlyFirst = nil, nil
    -- In combat: nothing read.
    local reads = READS
    InCombatLockdown = function() return true end
    LOOK("PLAYER_TARGET_CHANGED", "target", 43860, 3, "Furze")
    InCombatLockdown = function() return false end
    a.combat = { FIRST(43860), READS - reads }
    -- The game keeps the unit's identity secret: nothing read.
    C_Secrets = { HasSecretRestrictions = function() return true end, ShouldUnitIdentityBeSecret = function(unit) return unit == "target" end }
    LOOK("PLAYER_TARGET_CHANGED", "target", 43860, 3, "Furze")
    a.secret = { FIRST(43860), READS - reads }
    -- (Not secret for the mouseover: read.)
    LOOK("UPDATE_MOUSEOVER_UNIT", "mouseover", 43860, 3, "Furze")
    a.mouseover = { FIRST(43860), READS - reads }
    RESULT = ns.Json.Encode(a)`, {}, WORLD + FURZE);
  assert.deepEqual(out.before, { furze: true, two: true, hides: true, rep: 0 });
  assert.deepEqual(out.once, [false, 3, 1, false, false, true], 'only quest givers and enders of the character\'s side, and only kept apart');
  assert.deepEqual(out.soon, [false, false], 'a second reading under 10 minutes later is no record');
  assert.deepEqual(out.seen, [3, false, false, 1, false]);
  // 3862 has another giver who deals with you; Hide Delivery is complete: its hand-in stays.
  assert.deepEqual(out.unfriendly, { furze: false, two: true, hides: true, rep: 1 });
  assert.equal(out.why, 'its giver Furze is unfriendly to you (seen in the game)');
  assert.match(out.line, /left out: 1 \(3860 giver Furze: seen unfriendly in the game \(reaction 3\)\)/);
  assert.match(out.line, /unfriendly seen: 2 \((43860 Furze, reaction 3|43875 Grumpy Ender, reaction 1) at \d{4}-\d\d-\d\d \d\d:\d\d \(its quests' rewards: none in Questie\); /);
  assert.deepEqual(out.neutral, [false, true]);
  assert.equal(out.again, false);
  assert.deepEqual(out.within, [3, false], 'the same standing: the record holds');
  assert.equal(out.rep, true);
  assert.deepEqual(out.combat, [false, 0]);
  assert.deepEqual(out.secret, [false, 0]);
  assert.deepEqual(out.mouseover, [3, 1]);
});

test('an NPC seen unfriendly: the first reading shows in the diagnostics; a record goes 3 days after its last reading; never one for an NPC whose faction is known and you stand Neutral or better with it; a record made on one reading before counts as a first reading', () => {
  const out = json(`
    STAY_OFF()
    local a = {}
    local function state()
      local r = PLAN(true)
      return { furze = IN_PLAN(r, 3860), timber = IN_PLAN(r, 3885), rep = r.excluded.rep or 0 }
    end
    LOOK("PLAYER_TARGET_CHANGED", "target", 43860, 3, "Furze")
    a.once = ns.Route:Diagnostics().reputation
    NOW = NOW + ns.QuestHelp.UNFRIENDLY_AGAIN
    LOOK("PLAYER_TARGET_CHANGED", "target", 43860, 3, "Furze")
    a.recorded = { SEEN(43860), state().furze }
    -- Not read again for 3 days: it goes.
    NOW = NOW + 3 * 86400 + 60
    a.expired = { state().furze, SEEN(43860) }
    -- A giver of a template FactionData knows (414: Timbermaw Hold, 576), Neutral (0) with it: no record, no first reading.
    REP[576] = 0
    LOOK2("PLAYER_TARGET_CHANGED", "target", 43885, 3, "Timber Giver")
    a.neutral = { SEEN(43885), FIRST(43885), state().timber }
    -- Unfriendly with it (-3000): recorded as any other.
    REP[576] = -3000
    LOOK2("PLAYER_TARGET_CHANGED", "target", 43885, 2, "Timber Giver")
    a.below = { SEEN(43885), state().timber }
    -- A record from before two readings were needed (no first reading kept): a first reading now.
    ns.Core:CharData().npcUnfriendly = { [43860] = { name = "Furze", reaction = 3, rep = ns.QuestHelp.RepPrint(), at = time() } }
    ns.Core:CharData().npcUnfriendlyFirst = nil
    a.old = { state().furze, SEEN(43860), FIRST(43860) }
    RESULT = ns.Json.Encode(a)`, {}, WORLD + FURZE + `
    QUEST(3885, "Timber Task", 30, 51, 54, 53, 54, 414)
    NPCS[43885].questStarts = { 3885 }
  `);
  assert.match(out.once, /unfriendly seen: none, 1 more seen once;/);
  assert.deepEqual(out.recorded, [3, false]);
  assert.deepEqual(out.expired, [true, false]);
  assert.deepEqual(out.neutral, [false, false, true]);
  assert.deepEqual(out.below, [2, false]);
  assert.deepEqual(out.old, [true, false, 3]);
});

test('the texts in both languages: a giver or hand-in NPC seen unfriendly', () => {
  const run = (locale) => json(`
    local L = ns.L
    RESULT = ns.Json.Encode({ giver = ns.Route.RepReason({ seen = true, giver = true, name = "Furze", npc = 43860, reaction = 3 }, L),
      ender = ns.Route.RepReason({ seen = true, ender = true, name = "Furze", npc = 43860, reaction = 3 }, L) })`, { LOCALE: locale }, WORLD);
  assert.deepEqual(run('enUS'), { giver: 'its giver Furze is unfriendly to you (seen in the game)',
    ender: 'its hand-in NPC Furze is unfriendly to you (seen in the game)' });
  assert.deepEqual(run('esES'), { giver: 'quien la da, Furze, no es amistoso contigo (visto en el juego)',
    ender: 'quien la recibe, Furze, no es amistoso contigo (visto en el juego)' });
});

// Givers by the character: 3880 of template 414 (Timbermaw Hold, Neutral by
// the game), 3881 of template 35 (a faction with no reputation).
const TIMBER = `
  QUEST(3880, "Timber Errand", 30, 51, 51, 53, 51, 414)
  QUEST(3881, "Plain Errand", 30, 51, 49, 53, 49, 35)
  REP[576] = 0
`;

test('the diagnostics\' reputation line is always there: without a plan, with nothing left out, and with what the giver rule saw for up to 8 pick-ups', () => {
  const out = json(`
    local a = {}
    a.none = ns.Route:Diagnostics().reputation
    local r = PLAN(true)
    a.line = ns.Route:Diagnostics().reputation
    a.pickups = {}
    local seen = {}
    for _, st in ipairs(r.steps) do
      local s = st.stop and r.stops[st.stop]
      if s and s.kind == "pickup" and not seen[s.q] then seen[s.q] = true; a.pickups[#a.pickups + 1] = s.q end
    end
    a.planned = { IN_PLAN(r, 3880), IN_PLAN(r, 3881) }
    RESULT = ns.Json.Encode(a)`, {}, WORLD + TIMBER);
  assert.equal(out.none, 'left out: no plan; not offered: none; unfriendly seen: none; givers: no plan; gates: none');
  assert.deepEqual(out.planned, [true, true]);
  assert.match(out.line, /^left out: none; not offered: none; unfriendly seen: none; givers: .*; gates: none$/);
  const givers = out.line.replace(/^.*givers: /, '').replace(/; gates: none$/, '');
  const entries = givers.split('; ').filter((e) => !/^\d+ more$/.test(e));
  assert.equal(entries.length, Math.min(out.pickups.length, 8));
  assert.deepEqual(entries.map((e) => Number(e.split(' ')[0])), out.pickups.slice(0, 8), 'in the plan\'s order');
  if (out.pickups.length > 8) assert.match(givers, new RegExp(`; ${out.pickups.length - 8} more$`));
  const of = (q) => entries.find((e) => e.startsWith(`${q} `));
  const shown = (q) => out.pickups.indexOf(q) >= 0 && out.pickups.indexOf(q) < 8;
  // (What QuestieDB has of each quest first: none of these has reputation rewards or prerequisites.)
  const facts = '(rewards: none in Questie, after: none in Questie)';
  if (shown(3880)) assert.equal(of(3880), `3880 ${facts} giver 43880 Giver 3880: factionID 414: Timbermaw Hold, Neutral (0), the game's`);
  if (shown(3881)) assert.equal(of(3881), `3881 ${facts} giver 43881 Giver 3881: factionID 35: not a reputation faction`);
  assert.ok(shown(3880) || shown(3881), 'one of them among the first 8');
  const plain = entries.find((e) => / giver \d+ Giver \d+: factionID none \(unknown\)$/.test(e));
  assert.ok(plain, 'a giver QuestieDB has no factionID for');
});

test('the standings fingerprint: reputation gained within a standing keeps it, a standing crossed changes it; headers skipped; the older list API too', () => {
  const out = json(`
    local a = {}
    ROWS = {
      { name = "Horde", isHeader = true },
      { factionID = 76, currentStanding = 4000, reaction = 5 },
      { factionID = 530, currentStanding = 500, reaction = 4 },
      { name = "Steamwheedle", isHeader = true, isHeaderWithRep = true, factionID = 169, currentStanding = 100, reaction = 4 },
    }
    C_Reputation = { GetNumFactions = function() return #ROWS end, GetFactionDataByIndex = function(i) return ROWS[i] end }
    a.first = ns.QuestHelp.RepPrint()
    ROWS[2].currentStanding, ROWS[3].currentStanding = 8000, 2900
    a.within = ns.QuestHelp.RepPrint()
    ROWS[3].currentStanding, ROWS[3].reaction = 3100, 5
    a.crossed = ns.QuestHelp.RepPrint()
    -- No reaction given: worked out from the value.
    ROWS[3].reaction = nil
    a.fromValue = ns.QuestHelp.RepPrint()
    -- The same standings in another order.
    ROWS[2], ROWS[3] = ROWS[3], ROWS[2]
    a.order = ns.QuestHelp.RepPrint()
    -- The older API (GetFactionInfo: standingId 3rd, value 6th, isHeader 9th, hasRep 11th, factionID 14th).
    C_Reputation = nil
    OLD = { { "Horde", "", 4, 0, 0, 0, false, false, true, false, false, false, false, 67 },
            { "Orgrimmar", "", 5, 3000, 9000, 4000, false, false, false, false, false, false, true, 76 },
            { "Thunder Bluff", "", 5, 3000, 9000, 3100, false, false, false, false, false, false, true, 530 },
            { "Steamwheedle", "", 4, 0, 3000, 100, false, false, true, false, true, false, false, 169 } }
    GetNumFactions = function() return #OLD end
    GetFactionInfo = function(i) return (table.unpack or unpack)(OLD[i]) end
    a.old = ns.QuestHelp.RepPrint()
    OLD[2][6] = 8500
    a.oldWithin = ns.QuestHelp.RepPrint()
    OLD[2][3] = 6
    a.oldCrossed = ns.QuestHelp.RepPrint()
    RESULT = ns.Json.Encode(a)`, {}, WORLD);
  assert.match(out.first, /^3:\d+$/, 'two factions and a header with reputation; the plain header skipped');
  assert.equal(out.within, out.first);
  assert.notEqual(out.crossed, out.first);
  assert.equal(out.fromValue, out.crossed);
  assert.equal(out.order, out.crossed);
  assert.equal(out.old, out.crossed, 'the same standings by either API');
  assert.equal(out.oldWithin, out.old);
  assert.notEqual(out.oldCrossed, out.old);
});

test('a nameplate shown (NAME_PLATE_UNIT_ADDED, its unit the first argument) records a hostile quest giver (two readings, as a target); an NPC seen again at the same reaction is not looked up in QuestieDB again; nothing in combat', () => {
  const out = json(`
    local a = {}
    -- Every QuestieDB lookup of an NPC, counted.
    GETS = 0
    local get0 = NpcDB.Get
    NpcDB.Get = function(...) GETS = GETS + 1; return get0(...) end
    local function plate(unit, npc, reaction)
      UNITS[unit], REACTION[unit] = "Creature-0-1-0-1-" .. npc .. "-0000F00D", reaction
      local g = GETS
      FIRE("NAME_PLATE_UNIT_ADDED", unit)
      return GETS - g
    end
    a.furze = { plate("nameplate1", 43860, 3), FIRST(43860) }
    -- (A record from a second reading 10 minutes later.)
    NOW = NOW + ns.QuestHelp.UNFRIENDLY_AGAIN
    a.second = { plate("nameplate1", 43860, 3), SEEN(43860) }
    local r = PLAN(true)
    a.planned = IN_PLAN(r, 3860)
    -- The same NPC's nameplate again (out of view and back), and a beast's twice.
    a.again = { plate("nameplate1", 43860, 3), SEEN(43860) }
    a.beast = { plate("nameplate2", 53860, 2), plate("nameplate2", 53860, 2) }
    -- The record went (seen Neutral): seen Unfriendly again, recorded again without looking the NPC up
    -- (the faction gates a new record forms read only its quests' rewards: QuestDB, not NpcDB).
    plate("nameplate1", 43860, 4)
    a.cleared = SEEN(43860)
    plate("nameplate1", 43860, 3)
    NOW = NOW + ns.QuestHelp.UNFRIENDLY_AGAIN
    a.back = { plate("nameplate1", 43860, 3), SEEN(43860) }
    -- Another reaction: looked up again.
    a.other = plate("nameplate1", 43860, 2) > 0
    -- A player's nameplate, a missing unit, in combat: nothing read.
    local reads = READS
    UNITS.nameplate3 = "Player-1-00OTHER1"
    FIRE("NAME_PLATE_UNIT_ADDED", "nameplate3")
    FIRE("NAME_PLATE_UNIT_ADDED")
    a.player = READS - reads
    InCombatLockdown = function() return true end
    a.combat = { plate("nameplate4", 43875, 1), READS - reads }
    InCombatLockdown = function() return false end
    a.error = ns.QuestHelp.lastError or false
    RESULT = ns.Json.Encode(a)`, {}, WORLD + FURZE);
  assert.ok(out.furze[0] > 0, 'looked up the first time');
  assert.equal(out.furze[1], 3, 'a first reading');
  assert.deepEqual(out.second, [0, 3], 'the second, 10 minutes later: recorded, not looked up again');
  assert.equal(out.planned, false, 'its quest left out, as for a target');
  assert.deepEqual(out.again, [0, 3]);
  assert.ok(out.beast[0] > 0);
  assert.equal(out.beast[1], 0, 'a beast seen again: no lookup');
  assert.equal(out.cleared, false);
  assert.deepEqual(out.back, [0, 3]);
  assert.equal(out.other, true);
  assert.equal(out.player, 0, 'a player\'s nameplate, or none: not even its reaction is read');
  assert.deepEqual(out.combat, [0, 0]);
  assert.equal(out.error, false);
});
