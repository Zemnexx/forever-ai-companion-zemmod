// A faction that refused the character once (QuestHelp.lua, Route.lua): a
// giver that didn't offer a quest rewarding reputation with a faction (a
// not-offered record), or an NPC seen unfriendly that starts one, while the
// character is below Neutral with that faction, makes a gate: its other
// quests whose givers are of a faction QuestieDB doesn't know (factionID 0
// or none) are left out, counted as reputation, while the standing level
// stays (the record that made it may go). And the diagnostics' reputation
// line: what QuestieDB has of each planned pick-up, and the gates. Each zone
// map is 4000 yd across: one map unit is 40 yd.
import test from 'node:test';
import assert from 'node:assert/strict';
import { runLua } from './helpers.js';
import { BOOT, ROUTE_FILES, ROUTE_PRELUDE } from './route-game.js';

const lua = (script, globals = {}, before = '') => runLua(before + BOOT + script, globals, ROUTE_FILES, ROUTE_PRELUDE);
const json = (script, globals, before) => JSON.parse(lua(script, globals, before));

// Level 30 Horde (Undead) at (50, 50) in Ashenvale. REP: the character's
// reputation values the game gives (Argent Dawn 529 at 1,200, the one row of
// the reputation list: the fingerprint); Timbermaw Hold 576 never met (its
// base for the Undead, -3500: Hostile, from the game's tables). By the
// character (QuestieDB's reputationReward as Questie has it):
//   3851 Report to Rageroar, Ekkal (no factionID): Timbermaw +100;
//   3860 Encroaching Corruption, Furze (factionID 0): Timbermaw +10;
//   3870 Later, Satyr, Graal (no factionID): Timbermaw +100;
//   3880 Deadwood Errand, Nafien (factionID 35, a template QuestieDB knows): Timbermaw +50;
//   3890 Dawn Errand (factionID 0): Argent Dawn +25;
//   3895 Timber Duty, in the log (its ender of factionID 0): Timbermaw +25.
const WORLD = `
  for k in pairs(QUESTS) do QUESTS[k] = nil end
  LOG, COMPLETE, NEXT_WAYPOINT, UIMAP, ONMAP, OBJECTIVES = {}, {}, {}, {}, {}, {}
  LEVEL = 30
  MAP, POS, ZONE, SUBZONE = 1440, { 0.5, 0.5 }, "Ashenvale", ""
  function QUEST(id, name, level, x, y, template, rewards)
    NPCS[40000 + id] = { name = "Giver " .. id, friendlyToFaction = "H", factionID = template, questStarts = { id }, spawns = { [331] = { { x, y } } } }
    NPCS[50000 + id] = { name = "Beast " .. id, spawns = { [331] = { { x + 2, y }, { x + 3, y } } } }
    QUESTS[id] = QUEST_ROW(name, 331, level, 40000 + id, { objectives = { { { 50000 + id } } }, finishedBy = { { 40000 + id } } })
    QUESTS[id].requiredLevel = level - 3
    QUESTS[id].reputationReward = rewards
  end
  QUEST(3851, "Report to Rageroar", 30, 51, 51, nil, { { 576, 100 } })
  NPCS[43851].name = "Ekkal"
  QUEST(3860, "Encroaching Corruption", 30, 51, 52, 0, { { 576, 10 } })
  NPCS[43860].name = "Furze"
  QUEST(3870, "Later, Satyr", 30, 52, 51, nil, { { 576, 100 } })
  NPCS[43870].name = "Graal"
  QUEST(3880, "Deadwood Errand", 30, 52, 52, 35, { { 576, 50 } })
  NPCS[43880].name = "Nafien"
  QUEST(3890, "Dawn Errand", 30, 51, 50, 0, { { 529, 25 } })
  ADD_QUEST(3895, "Timber Duty", 1440, 0.51, 0.53, false, 30)
  QUESTS[3895].reputationReward = { { 576, 25 } }
  NPCS[9000 + 3895].factionID = 0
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
  -- A quest giver's window (GOSSIP_SHOW) at NPC npc listing offered; a unit looked at.
  UNITS, REACTION = {}, {}
  UnitGUID = function(unit) return UNITS[unit] or (unit == "player" and "Player-1-00ROUTE1" or nil) end
  UnitReaction = function(unit) return REACTION[unit] end
  UnitName = function(unit) if unit == "target" then return UNIT_NAME end return "Thrall" end
  OFFERED = {}
  C_GossipInfo = {
    GetAvailableQuests = function() local out = {} for _, id in ipairs(OFFERED) do out[#out + 1] = { questID = id } end return out end,
    GetActiveQuests = function() return {} end,
  }
  function GUID(npc) return "Creature-0-1-0-1-" .. npc .. "-0000ABCD" end
  function LIST(npc, offered) UNITS.npc, OFFERED = GUID(npc), offered; FIRE("GOSSIP_SHOW") end
  function LOOK(npc, reaction, name) UNITS.target, REACTION.target, UNIT_NAME = GUID(npc), reaction, name; FIRE("PLAYER_TARGET_CHANGED") end
  -- Looked at twice, QuestHelp.UNFRIENDLY_AGAIN apart: a record (one reading is none, nor a gate).
  function LOOK2(npc, reaction, name) LOOK(npc, reaction, name); NOW = NOW + ns.QuestHelp.UNFRIENDLY_AGAIN; LOOK(npc, reaction, name) end
  function STATE()
    local r = PLAN(true)
    return { report = IN_PLAN(r, 3851), furze = IN_PLAN(r, 3860), graal = IN_PLAN(r, 3870), nafien = IN_PLAN(r, 3880),
      dawn = IN_PLAN(r, 3890), duty = r.stops.o3895 ~= nil, rep = r.excluded.rep or 0, notOffered = r.excluded.notOffered or 0 }
  end
  function GATE(f)
    local g = (ns.Core:CharData().factionGates or {})[f or 576]
    return g and { level = g.level, from = g.from, npc = g.npc, name = g.name or false, via = g.via } or false
  end
`;

test('Report to Rageroar not offered at Hostile makes a gate for Timbermaw Hold: its other quests whose givers QuestieDB has no faction for are left out as reputation, not one whose giver has a template, nor a quest in the log; the gate outlives the record and goes when the standing level changes', () => {
  const out = json(`
    local a = {}
    a.before = STATE()
    -- Ekkal's window lists nothing: Report to Rageroar is not offered.
    LIST(43851, {})
    a.gated = STATE()
    a.gate = GATE()
    local r = ns.Route:Current()
    a.why = { ns.Route:RouteReason(r, 3860, 0), ns.Route:RouteReason(r, 3870, 0), ns.Route:RouteReason(r, 3851, 0) }
    a.line = ns.Route:Diagnostics().reputation
    a.nearby = ns.Route:Diagnostics().nearbyLeftOut
    a.left = ns.Route:ExcludedText(r)
    -- A level up drops the record (so would a day): the gate holds, Report to Rageroar itself is out by it now.
    LEVEL = 31
    a.levelUp = STATE()
    a.record = ns.Core:CharData().questsNotOffered[3851] ~= nil
    a.why2 = ns.Route:RouteReason(ns.Route:Current(), 3851, 0)
    NOW = NOW + 2 * 86400
    a.days = STATE()
    a.gateDays = GATE()
    -- Unfriendly with Timbermaw Hold now: the standing level changed, the gate goes.
    REP[576] = -2000
    a.unfriendly = STATE()
    a.gone = GATE()
    a.lineAfter = ns.Route:Diagnostics().reputation
    RESULT = ns.Json.Encode(a)`, {}, WORLD);
  const all = { report: true, furze: true, graal: true, nafien: true, dawn: true, duty: true, rep: 0, notOffered: 0 };
  assert.deepEqual(out.before, all);
  assert.deepEqual(out.gated, { ...all, report: false, furze: false, graal: false, rep: 2, notOffered: 1 });
  assert.deepEqual(out.gate, { level: 2, from: 3851, npc: 43851, name: false, via: 'notOffered' });
  assert.deepEqual(out.why, [
    'probably needs a better standing with Timbermaw Hold: Report to Rageroar wasn\'t offered to you at Hostile',
    'probably needs a better standing with Timbermaw Hold: Report to Rageroar wasn\'t offered to you at Hostile',
    'its giver didn\'t offer it to you when you were there (a requirement the data doesn\'t show, often reputation)',
  ]);
  assert.match(out.line, /^left out: 2 \(3860 gated; 3870 gated\); not offered: 1 \(3851 by 43851 at \d{4}-\d\d-\d\d \d\d:\d\d \(rewards Timbermaw Hold \+100\)\); /);
  assert.match(out.line, /; gates: Timbermaw Hold at Hostile \(3851 not offered \d{4}-\d\d-\d\d \d\d:\d\d\): 3860, 3870$/);
  assert.ok(out.nearby.includes('p3860 Encroaching Corruption: rule factionGate: Timbermaw Hold gated at Hostile (3851 not offered)'), out.nearby.join('\n'));
  assert.equal(out.left, 'Left out: 2 need reputation, 1 not offered by their giver.');
  assert.deepEqual(out.levelUp, { ...all, report: false, furze: false, graal: false, rep: 3 });
  assert.equal(out.record, false, 'the record went with the level');
  assert.equal(out.why2, 'probably needs a better standing with Timbermaw Hold: Report to Rageroar wasn\'t offered to you at Hostile');
  assert.deepEqual(out.days, out.levelUp, 'days later: the gate still holds');
  assert.deepEqual(out.gateDays, out.gate);
  assert.deepEqual(out.unfriendly, all);
  assert.equal(out.gone, false);
  assert.match(out.lineAfter, /; gates: none$/);
});

test('offered after all: the gate that refusal made goes with its record; what another record still holds makes it again', () => {
  const out = json(`
    local a = {}
    -- (Another faction's, from another refusal whose record is gone since, is no business of this one.)
    QUESTS[3890].reputationReward, FNAMES[590] = { { 590, 25 } }, "Dawn's Rivals"
    REP[590] = -4000
    LIST(43890, {})
    ns.Core:CharData().questsNotOffered[3890] = nil
    LIST(43851, {})
    a.gated = { GATE().from or false, STATE().furze }
    LIST(43851, { 3851 })
    a.offered = { GATE(), STATE().furze }
    a.rivals = GATE(590).from
    -- Two refusals, one gate, from the first: with that one taken back, the other makes it.
    LIST(43851, {}) LIST(43880, {})
    a.two = GATE().from
    LIST(43851, { 3851 })
    a.gone = GATE()
    a.other = { STATE().furze, GATE().from or false }
    -- Picked up, with no window seen to offer it: the same.
    ACCEPT(3880, "Deadwood Errand", 30)
    a.taken = { GATE(), STATE().furze }
    -- One an older version kept, though its quest is in the log: no gate of it at the next plan.
    ns.Core:CharData().questsNotOffered[3880] = { npc = 43880, level = 30, rep = ns.QuestHelp.RepPrint(), at = time() }
    a.kept = { STATE().furze, GATE() }
    -- One an NPC seen unfriendly made is not a refusal's: it stays.
    LOOK2(43851, 3, "Ekkal")
    a.seen = GATE().via
    LIST(43851, { 3851 })
    a.stays = GATE().via or false
    RESULT = ns.Json.Encode(a)`, {}, WORLD);
  assert.deepEqual(out.gated, [3851, false]);
  assert.deepEqual(out.offered, [false, true]);
  assert.equal(out.two, 3851);
  assert.equal(out.gone, false);
  assert.deepEqual(out.other, [false, 3880]);
  assert.deepEqual(out.taken, [false, true]);
  assert.deepEqual(out.kept, [true, false]);
  assert.equal(out.rivals, 3890);
  assert.equal(out.seen, 'seen');
  assert.equal(out.stays, 'seen');
});

test('no gate at Neutral, nor when QuestieDB has no reputationReward for the quest refused (the diagnostics show it has none); a gate from an NPC seen unfriendly twice, 10 minutes apart, that starts such a quest (once: none)', () => {
  const run = (setup) => json(`
    ns.Route.GIVERS_KEPT = 30
    ${setup}
    local a = { state = STATE(), gate = GATE() }
    local r = ns.Route:Current()
    a.why = ns.Route:RouteReason(r, 3860, 0) or false
    a.line = ns.Route:Diagnostics().reputation
    RESULT = ns.Json.Encode(a)`, {}, WORLD);
  const neutral = run('REP[576] = 0; LIST(43851, {})');
  assert.equal(neutral.gate, false);
  assert.deepEqual([neutral.state.report, neutral.state.furze, neutral.state.graal], [false, true, true]);
  assert.match(neutral.line, /; gates: none$/);
  const noData = run('for _, q in ipairs({ 3851, 3860, 3870, 3880, 3890 }) do QUESTS[q].reputationReward = nil end; LIST(43851, {})');
  assert.equal(noData.gate, false);
  assert.deepEqual([noData.state.report, noData.state.furze, noData.state.graal], [false, true, true]);
  assert.match(noData.line, /givers: .*3860 \(rewards: none in Questie, after: none in Questie\) giver 43860 Furze: factionID 0 \(unknown\)/);
  assert.match(noData.line, /not offered: 1 \(3851 by 43851 at [^;]*\(rewards: none in Questie\)\)/, 'why no gate formed');
  assert.match(noData.line, /; gates: none$/);
  // Ekkal seen Hostile once: no record, no gate.
  const once = run('LOOK(43851, 2, "Ekkal")');
  assert.equal(once.gate, false);
  assert.deepEqual([once.state.report, once.state.furze, once.state.graal], [true, true, true]);
  // Seen Hostile again 10 minutes later: his quest out by the giver rule, the others of Timbermaw Hold by a gate.
  const seen = run('LOOK2(43851, 2, "Ekkal")');
  assert.deepEqual(seen.gate, { level: 2, from: 3851, npc: 43851, name: 'Ekkal', via: 'seen' });
  assert.deepEqual(seen.state, { report: false, furze: false, graal: false, nafien: true, dawn: true, duty: true, rep: 3, notOffered: 0 });
  assert.equal(seen.why, 'probably needs a better standing with Timbermaw Hold: Ekkal was unfriendly to you at Hostile');
  assert.match(seen.line, /; gates: Timbermaw Hold at Hostile \(43851 Ekkal seen unfriendly \d{4}-\d\d-\d\d \d\d:\d\d\): 3860, 3870$/);
  assert.match(seen.line, /unfriendly seen: 1 \(43851 Ekkal, reaction 2 at [^;]*\(its quests reward Timbermaw Hold\)\)/);
});

test('a gate an NPC seen unfriendly once made (before a record took two readings) goes at the next plan; one made from a record of two readings holds', () => {
  const out = json(`
    local gate = { level = 2, from = 3851, npc = 43851, name = "Ekkal", at = time(), via = "seen" }
    ns.Core:CharData().factionGates = { [576] = gate }
    local a = { old = STATE(), oldGate = GATE() }
    gate.two = true
    ns.Core:CharData().factionGates = { [576] = gate }
    a.two, a.twoGate = STATE(), GATE()
    RESULT = ns.Json.Encode(a)`, {}, WORLD);
  assert.equal(out.oldGate, false);
  assert.deepEqual([out.old.furze, out.old.graal], [true, true]);
  assert.deepEqual(out.twoGate, { level: 2, from: 3851, npc: 43851, name: 'Ekkal', via: 'seen' });
  assert.deepEqual([out.two.furze, out.two.graal], [false, false]);
});

test('the reputation line says what QuestieDB has of each planned pick-up: the factions it rewards, a reputation it needs, its prerequisites, and a factionID of 0 or none as unknown', () => {
  const out = json(`
    ns.Route.GIVERS_KEPT = 30
    -- Dawn Errand needs Argent Dawn Neutral and one of 3001, 3002 done (3001 is);
    -- Deadwood Errand rewards two factions, one of them a loss, after 3003 and 3004 (both done).
    QUESTS[3890].requiredMinRep, QUESTS[3890].preQuestSingle = { 529, 0 }, { 3001, 3002 }
    QUESTS[3880].reputationReward, QUESTS[3880].preQuestGroup = { { 576, 50 }, { 529, -10 } }, { 3003, 3004 }
    for _, q in ipairs({ 3001, 3003, 3004 }) do DONE[#DONE + 1] = q; DONE_SET[q] = true end
    local r = PLAN(true)
    RESULT = ns.Json.Encode({ line = ns.Route:Diagnostics().reputation })`, {}, WORLD);
  const givers = out.line.replace(/^.*givers: /, '').replace(/; gates: none$/, '').split('; ');
  const of = (q) => givers.find((e) => e.startsWith(`${q} `));
  assert.equal(of(3860), '3860 (rewards Timbermaw Hold +10, after: none in Questie) giver 43860 Furze: factionID 0 (unknown)');
  assert.equal(of(3870), '3870 (rewards Timbermaw Hold +100, after: none in Questie) giver 43870 Graal: factionID none (unknown)');
  assert.equal(of(3880), '3880 (rewards Timbermaw Hold +50 and Argent Dawn -10, after 3003 and 3004) giver 43880 Nafien: factionID 35: not a reputation faction');
  assert.equal(of(3890), '3890 (rewards Argent Dawn +25, needs Argent Dawn at least Neutral (0), after one of 3001, 3002) giver 43890 Giver 3890: factionID 0 (unknown)');
});

test('the gate\'s reasons in both languages', () => {
  const run = (locale) => json(`
    local L = ns.L
    RESULT = ns.Json.Encode({
      notOffered = ns.Route.RepReason({ factionGate = true, faction = 576, level = 2, from = 3851, fromName = "Report to Rageroar", via = "notOffered" }, L),
      seen = ns.Route.RepReason({ factionGate = true, faction = 576, level = 3, from = 3851, npc = 43851, npcName = "Ekkal", via = "seen" }, L),
      steer = ns.Route.SteerNamesText({ avoidGivers = { "Field Captain Arunnel" }, avoidTitles = { "Feralas Mission" } }, L) })`, { LOCALE: locale }, WORLD);
  assert.deepEqual(run('enUS'), {
    notOffered: 'probably needs a better standing with Timbermaw Hold: Report to Rageroar wasn\'t offered to you at Hostile',
    seen: 'probably needs a better standing with Timbermaw Hold: Ekkal was unfriendly to you at Unfriendly',
    steer: 'Skipping quests from Field Captain Arunnel. Skipping quests whose title has "Feralas Mission".',
  });
  assert.deepEqual(run('esES'), {
    notOffered: 'probablemente necesita una reputación mejor con Timbermaw Hold: Report to Rageroar no se te ofreció estando en Hostil',
    seen: 'probablemente necesita una reputación mejor con Timbermaw Hold: Ekkal no era amistoso contigo estando en Adverso',
    steer: 'Se saltan las misiones de Field Captain Arunnel. Se saltan las misiones cuyo título contiene "Feralas Mission".',
  });
});

test('a gate forms when the refusal is learned: the record dropped before the next plan (a standing crossed elsewhere changes the fingerprint) still leaves its gate, which still leaves out the other quests; the same for an NPC seen unfriendly', () => {
  const out = json(`
    local a = {}
    -- Learned at Ekkal's window; no plan made since.
    LIST(43851, {})
    a.formed = GATE()
    -- Argent Dawn crosses to Friendly before the next plan: the record goes with the fingerprint.
    REP[529] = 3000
    a.state = STATE()
    a.record = ns.Core:CharData().questsNotOffered[3851] ~= nil
    a.gate = GATE()
    a.why = ns.Route:RouteReason(ns.Route:Current(), 3860, 0)
    -- Ekkal seen Hostile (twice), no plan made since; then Argent Dawn crosses to Honored.
    ns.Core:CharData().factionGates = nil
    LOOK2(43851, 2, "Ekkal")
    a.seenFormed = GATE()
    REP[529] = 9000
    a.seenState = STATE()
    a.seenRecord = (ns.Core:CharData().npcUnfriendly or {})[43851] ~= nil
    a.seenGate = GATE()
    a.seenWhy = ns.Route:RouteReason(ns.Route:Current(), 3860, 0)
    RESULT = ns.Json.Encode(a)`, {}, WORLD);
  const gated = { report: false, furze: false, graal: false, nafien: true, dawn: true, duty: true, rep: 3, notOffered: 0 };
  assert.deepEqual(out.formed, { level: 2, from: 3851, npc: 43851, name: false, via: 'notOffered' }, 'formed with the record, before any plan');
  assert.equal(out.record, false, 'the record went with the fingerprint');
  assert.deepEqual(out.gate, out.formed);
  assert.deepEqual(out.state, gated, 'Report to Rageroar out by the gate now, the others still');
  assert.equal(out.why, 'probably needs a better standing with Timbermaw Hold: Report to Rageroar wasn\'t offered to you at Hostile');
  assert.deepEqual(out.seenFormed, { level: 2, from: 3851, npc: 43851, name: 'Ekkal', via: 'seen' });
  assert.equal(out.seenRecord, false);
  assert.deepEqual(out.seenGate, out.seenFormed);
  assert.deepEqual(out.seenState, gated);
  assert.equal(out.seenWhy, 'probably needs a better standing with Timbermaw Hold: Ekkal was unfriendly to you at Hostile');
});
