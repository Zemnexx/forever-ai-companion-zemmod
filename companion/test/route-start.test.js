// Starting areas (QuestHelp.lua, Route.lua): QuestieDB files their quests
// under a subzone (Valley of Trials 363, Northshire 9) or the class (-81),
// not under the zone the character is in, so the index files them under the
// zone their quest giver stands in; and Questie's own check (IsDoable), which
// here really tests prerequisites against the completed quests as Questie's
// does, no longer refuses a follow-up a planned hand-in opens. Also a
// dungeon's quests given outside it: judged by the rules of their kind.
import test from 'node:test';
import assert from 'node:assert/strict';
import { runLua } from './helpers.js';
import { buildRouteSystem } from '../src/route.js';
import { BOOT, ROUTE_FILES, ROUTE_PRELUDE } from './route-game.js';

const lua = (script, globals = {}, before = '') => runLua(before + BOOT + script, globals, ROUTE_FILES, ROUTE_PRELUDE);
const json = (script, globals, before) => JSON.parse(lua(script, globals, before));

// The world both starts share. OFFER: a quest filed under `sort`, its giver
// (and ender) NPC `giver`, its creatures by (bx, by) in zone area `area`; with extra.ender, a delivery to that NPC.
const START = `
  for k in pairs(QUESTS) do QUESTS[k] = nil end
  for k in pairs(NPCS) do NPCS[k] = nil end
  LOG, COMPLETE, NEXT_WAYPOINT, UIMAP, ONMAP, OBJECTIVES, DONE, DONE_SET = {}, {}, {}, {}, {}, {}, {}, {}
  LEVEL = 1
  UnitClass = function() return "Warrior", "WARRIOR", 1 end
  LibQuestieDB.Enum = { raceMaskById = { [1] = 1, [2] = 2 }, classKeys = { WARRIOR = 1, MAGE = 128 } }
  function GIVER(id, name, area, x, y, side) NPCS[id] = { name = name, friendlyToFaction = side, spawns = { [area] = { { x, y } } } } end
  function OFFER(id, name, sort, level, giver, area, bx, by, extra)
    local points = {}
    for i = 0, 11 do points[#points + 1] = { bx + (i % 4) * 0.4, by + math.floor(i / 4) * 0.4 } end
    NPCS[50000 + id] = { name = "Beast " .. id, spawns = { [area] = points } }
    QUESTS[id] = { name = name, zoneOrSort = sort, questLevel = level, requiredLevel = 1, requiredRaces = 0, startedBy = { { giver } },
      finishedBy = { { giver } }, objectives = { { { 50000 + id } } }, objectivesText = "Kill 8 Beast " .. id }
    for k, v in pairs(extra or {}) do QUESTS[id][k] = v end
    if extra and extra.ender then QUESTS[id].objectives, QUESTS[id].objectivesText, QUESTS[id].finishedBy = nil, nil, { { extra.ender } } end
  end
  -- Questie's own check: prerequisites against the quests it knows completed,
  -- its hidden quests, the ones the player hid.
  HIDDEN, QUESTIE_LAGS = {}, {}
  Questie = { API = { isReady = true }, db = { char = { hidden = {} } } }
  local function done(q) return DONE_SET[q] == true and not QUESTIE_LAGS[q] end
  QuestieLoader = { ImportModule = function(_, name)
    if name == "QuestieCorrections" then return { hiddenQuests = HIDDEN } end
    if name ~= "QuestieDB" then return {} end
    return { IsDoable = function(id)
      if HIDDEN[id] or Questie.db.char.hidden[id] then return false end
      local row = QUESTS[id]
      if row.preQuestSingle then
        local any = false
        for _, q in ipairs(row.preQuestSingle) do any = any or done(q) end
        if not any then return false end
      end
      for _, q in ipairs(row.preQuestGroup or {}) do if not done(q) then return false end end
      return true
    end }
  end }
  function IDS(r)
    local out, seen = {}, {}
    for _, s in pairs(r.stops) do if not seen[s.q] then seen[s.q] = true; out[#out + 1] = s.q end end
    table.sort(out)
    return out
  end
  function CHAT()
    local out = {}
    for _, z in ipairs(ns.QuestHelp:Snapshot().availableQuests or {}) do
      for _, q in ipairs(z.quests or {}) do out[#out + 1] = z.zone .. " " .. q.id end
    end
    return out
  end
  function WAIT(seconds) RUN_FRAMES(math.floor(seconds / 0.016) + 1) end
`;

const ORC = `
  MAPS[1411] = { name = "Durotar", mapType = 3, parentMapID = 1414, ox = 8000, oy = 8000 }
  AREAS[14], AREAS[363], AREAS[2437] = "Durotar", "Valley of Trials", "Ragefire Chasm"
  AREA_OF[1411] = 14
  UnitRace = function() return "Orc", "Orc", 2 end
  MAP, POS, ZONE, SUBZONE = 1411, { 0.433, 0.687 }, "Durotar", "Valley of Trials"
  GIVER(3143, "Gornek", 14, 42.1, 68.3, "H")
  GIVER(3287, "Hana'zua", 14, 40.6, 62.6, "H")
  GIVER(3145, "Zureetha Fargaze", 14, 42.8, 69.1, "H")
  GIVER(3153, "Frang", 14, 42.9, 69.4, "H")
  GIVER(3140, "Ukor", 14, 52.1, 68.3, "H")
  LOG = { { header = "Valley of Trials" }, { id = 4641, title = "Your Place in the World", level = 1 } }
  COMPLETE[4641] = true
  NEXT_WAYPOINT[4641] = { 1411, 0.421, 0.683 }
  QUESTS[4641] = { name = "Your Place in the World", zoneOrSort = 363, questLevel = 1, requiredLevel = 1, requiredRaces = 0,
    startedBy = { { 3143 } }, finishedBy = { { 3143 } }, nextQuestInChain = 788 }
  OFFER(788, "Cutting Teeth", 363, 2, 3143, 14, 44, 66, { preQuestSingle = { 4641 } })
  OFFER(789, "Sting of the Scorpid", 363, 3, 3143, 14, 42, 65, { preQuestSingle = { 788 } })
  OFFER(4402, "Galgar's Cactus Apple Surprise", 363, 3, 3143, 14, 43, 64, { preQuestSingle = { 788 } })
  OFFER(97279, "Wayward Weapons", 363, 2, 3143, 14, 44, 70)
  OFFER(790, "Sarkoth", 363, 5, 3287, 14, 40.5, 66.8)
  OFFER(792, "Vile Familiars", 363, 4, 3145, 14, 44.7, 57.7, { requiredLevel = 2 })
  OFFER(3065, "Simple Tablet", -81, 1, 3143, 14, 42.5, 68, { preQuestSingle = { 788 }, requiredClasses = 1, ender = 3153 })
  -- (Another class's, by its class or by its sort alone; a holiday's.)
  OFFER(3086, "Glyphic Tablet", -161, 1, 3143, 14, 42.5, 68, { requiredClasses = 128 })
  OFFER(3087, "Etched Tablet", -261, 1, 3143, 14, 42.5, 68)
  OFFER(3088, "Odd Tablet", -81, 1, 3143, 14, 42.5, 68, { requiredClasses = 128 })
  OFFER(8000, "Fair Errand", -364, 1, 3143, 14, 42.5, 68)
  OFFER(2161, "A Peon's Burden", 14, 5, 3140, 14, 51, 42)
`;
const CAP = (n) => `ns.Route:SetOption("levelCap", ${n})\n`;
// The limit judged at the character's level now, whatever the plan gives (Route.LevelGate off).
const NOW = 'ns.Route.LEVEL_GATE_BELOW = 0\n';

test('a level 1 orc in the Valley of Trials, limit +1: its quests, their follow-ups and the class quest are planned; the note says what the limit leaves out', () => {
  const run = (cap, globals = {}, extra = '') => json(`${CAP(cap)}${NOW}
    if CLASS_OFF then ns.Route:SetOption("classQuests", false) end
    local r = PLAN(true)
    local d = ns.Route:Diagnostics()
    RESULT = ns.Json.Encode({ ids = IDS(r), hard = r.excluded.hard or 0, short = ns.Route.ShortText(r) or "", pool = d.pool, filed = d.poolFiled,
      chains = d.chains or {}, chainLeft = d.chainLeftOut or {}, nearby = d.nearbyLeftOut or {}, err = ns.Route.lastError or "" })`, globals, START + ORC + extra);
  const en = run(1);
  assert.deepEqual(en.ids, [788, 3065, 4641, 97279]);
  assert.equal(en.err, '');
  assert.equal(en.hard, 2, '790 and 2161, 4 above');
  assert.match(en.short, /^Planned \d+ min, less than 45: few quests within your level limit can be planned from here\. Quests your limit \(\+1\) leaves out: 2, the nearest at \+4\. Follow-ups of this plan above your limit \(\+1\): 2, the nearest at \+2\. Plan again as you level up\.$/);
  // (Read: all but 4641, in the log, and 792, from level 2. Kept: 97279, and 790 and 2161 to be counted.)
  assert.match(en.pool, /^8 read, 2 prefiltered by level, 3 kept in 1 zones, 0 past the bound of 150; 9 of them filed by their giver's zone, 2 kept$/);
  assert.equal(en.filed, '7 from areas with no map of their own, 2 of the class; 0 with no giver for this faction placed in a zone');
  assert.deepEqual(en.chains, ['p3065 Simple Tablet after t788 Cutting Teeth (depth 2)', 'p788 Cutting Teeth after t4641 Your Place in the World (depth 1)']);
  assert.deepEqual(en.chainLeft, ['789 Sting of the Scorpid (3) after 788: hard', "4402 Galgar's Cactus Apple Surprise (3) after 788: hard"]);
  assert.ok(en.nearby.some((l) => /^p790 Sarkoth: level limit \(\+4, limit \+1\): from level 4$/.test(l)), en.nearby.join('\n'));
  assert.match(run(1, { LOCALE: 'esES' }).short, /Misiones que tu límite \(\+1\) deja fuera: 2, la más cercana a \+4\. .*pasan de tu límite \(\+1\): 2, la más cercana a \+2\. Planea de nuevo al subir de nivel\.$/);
  // No limit: all of it but what needs level 2 (and, without the option for class quests, Simple Tablet, by its worth in a plan past 45 minutes).
  assert.deepEqual(run(0).ids, [788, 789, 790, 2161, 3065, 4402, 4641, 97279]);
  assert.deepEqual(run(0, {}, 'CLASS_OFF = true').ids, [788, 789, 790, 2161, 4402, 4641, 97279]);
});

test('the same for a human in Northshire', () => {
  const out = json(`${CAP(1)}
    local r = PLAN(true)
    RESULT = ns.Json.Encode({ ids = IDS(r), chat = CHAT(), err = ns.Route.lastError or "" })`, {}, START + `
    MAPS[1429] = { name = "Elwynn Forest", mapType = 3, parentMapID = 1415, ox = 8000, oy = -8000, c = 0 }
    AREAS[12], AREAS[9] = "Elwynn Forest", "Northshire Valley"
    AREA_OF[1429] = 12
    UnitRace = function() return "Human", "Human", 1 end
    UnitFactionGroup = function() return "Alliance" end
    MAP, POS, ZONE, SUBZONE = 1429, { 0.481, 0.43 }, "Elwynn Forest", "Northshire Valley"
    GIVER(823, "Deputy Willem", 12, 48.2, 42.9, "A")
    GIVER(911, "Llane Beshere", 12, 50.2, 42.3, "A")
    GIVER(197, "Marshal McBride", 12, 48.9, 41.6, "A")
    -- (A giver of the other side's named first: not whose zone counts.)
    GIVER(3143, "Gornek", 17, 42.1, 68.3, "H")
    OFFER(783, "A Threat Within", 9, 1, 823, 12, 47, 41)
    OFFER(7, "Kobold Camp Cleanup", 9, 2, 197, 12, 47.5, 36, { preQuestSingle = { 783 } })
    OFFER(5261, "Eagan Peltskinner", 9, 2, 823, 12, 49, 40, { startedBy = { { 3143, 823 } } })
    OFFER(3100, "Simple Letter", -81, 1, 197, 12, 49, 41, { preQuestSingle = { 7 }, requiredClasses = 1, ender = 911 })
    OFFER(18, "Brotherhood of Thieves", 9, 4, 823, 12, 54, 48, { requiredLevel = 2 })`);
  assert.equal(out.err, '');
  assert.deepEqual(out.ids, [7, 18, 783, 3100, 5261], '18, offered from level 2, once the others brought it');
  assert.deepEqual(out.chat, ['Elwynn Forest 783', 'Elwynn Forest 5261']);
});

test('the chat: a starting area\'s quests once, under the zone; from elsewhere, once under the log\'s header; done ones and a class quest have their zone', () => {
  const out = json(`${CAP(1)}
    local a = { here = CHAT() }
    -- Asked for by its name: what QuestieDB files there; a zone asked with it doesn't repeat them.
    ZONE, MAP = "Orgrimmar", 1454
    FIRE("ZONE_CHANGED_NEW_AREA")
    WAIT(1)
    a.away = CHAT()
    -- (4641 sends to Durotar; with no place of it known, only its header points there.)
    NEXT_WAYPOINT[4641] = nil
    FIRE("ZONE_CHANGED_NEW_AREA")
    WAIT(1)
    a.header = CHAT()
    local asked = ns.QuestHelp:ForQuestion("What is there in the Valley of Trials, or in Durotar?")
    a.asked = {}
    for _, z in ipairs(asked.zones) do for _, q in ipairs(z.quests or {}) do a.asked[#a.asked + 1] = z.zone .. " " .. q.id end end
    local st = ns.QuestHelp:ForQuestion("Is Simple Tablet for me? And Cutting Teeth?").quests
    a.zones = { st[1].name .. ": " .. tostring(st[1].zone), st[2].name .. ": " .. tostring(st[2].zone) }
    -- 97279 done: among the zone's.
    DONE[1], DONE_SET[97279] = 97279, true
    ZONE, MAP = "Durotar", 1411
    FIRE("ZONE_CHANGED_NEW_AREA")
    WAIT(1)
    a.done = ns.QuestHelp:Snapshot().completedQuests.inZone
    RESULT = ns.Json.Encode(a)`, {}, START + ORC);
  assert.deepEqual(out.here, ['Durotar 97279', 'Durotar 790', 'Durotar 2161']);
  assert.deepEqual(out.away, ['Durotar 97279', 'Durotar 2161', 'Durotar 790']);
  assert.deepEqual(out.header, ['Valley of Trials 97279', 'Valley of Trials 790']);
  assert.deepEqual(out.asked, ['Valley of Trials 97279', 'Valley of Trials 790', 'Durotar 2161']);
  assert.deepEqual(out.zones, ['Cutting Teeth: Valley of Trials', 'Simple Tablet: Durotar']);
  assert.deepEqual(out.done, ['Wayward Weapons']);
});

test('Questie\'s own check: a follow-up it hides (not on this server, or by the player) is not planned; one it refuses only for the hand-in to come is', () => {
  const run = (extra) => json(`${CAP(1)}${NOW} ${extra}
    RESULT = ns.Json.Encode({ ids = IDS(PLAN(true)) })`, {}, START + ORC).ids;
  assert.deepEqual(run(''), [788, 3065, 4641, 97279]);
  assert.deepEqual(run('HIDDEN[788] = true'), [4641, 97279], 'and what it would open');
  assert.deepEqual(run('HIDDEN[3065] = true'), [788, 4641, 97279]);
  assert.deepEqual(run('Questie.db.char.hidden[3065] = true'), [788, 4641, 97279]);
  // Questie's inner tables named otherwise: kept.
  assert.deepEqual(run('Questie.db = nil; HIDDEN = {}; local m = QuestieLoader.ImportModule; QuestieLoader.ImportModule = function(s, n) if n ~= "QuestieDB" then error("none") end return { IsDoable = function(id) return id ~= 3065 end } end'),
    [788, 3065, 4641, 97279]);
  // A no with nothing assumed is taken.
  assert.deepEqual(run('HIDDEN[97279] = true'), [788, 3065, 4641]);
});

test('after the real hand-in: a follow-up is confirmed though Questie notes the hand-in late, in combat too; past a minute its word counts', () => {
  const run = (combat) => json(`${CAP(1)}
    local r = PLAN(true)
    QUESTIE_LAGS[4641] = true
    ${combat ? 'InCombatLockdown = function() return true end' : ''}
    TURN_IN(4641)
    WAIT(15)
    local a = { dropped = #(r.chainDropped or {}), predicted = r.stops.p788.predicted or false }
    for _, st in ipairs(r.steps) do if st.stop == "p788" then a.state = st.state or "to do" end end
    a.soon = ns.QuestHelp.IsAvailable(788)
    WAIT(50)
    a.late = ns.QuestHelp.IsAvailable(788)
    QUESTIE_LAGS[4641] = nil
    a.known = ns.QuestHelp.IsAvailable(788)
    RESULT = ns.Json.Encode(a)`, {}, START + ORC);
  for (const combat of [false, true]) {
    const out = run(combat);
    assert.deepEqual([out.dropped, out.predicted, out.state, out.soon, out.late, out.known], [0, false, 'to do', true, false, true], `combat ${combat}`);
  }
});

test('a hand-in that gives a level: the follow-ups now within the limit join by the look after it; the plan\'s notes say the level', () => {
  const out = json(`${CAP(1)}${NOW}
    ns.Route.SetOption(ns.Route, "resort", true)
    TURN_IN(4641)
    ACCEPT(788, "Cutting Teeth", 2)
    COMPLETE[788] = true
    NEXT_WAYPOINT[788] = { 1411, 0.421, 0.683 }
    local r = PLAN(true)
    local a = { before = IDS(r) }
    LEVEL = 2
    FIRE("PLAYER_LEVEL_UP", 2)
    a.level = ns.Route:LevelText(r) or ""
    TURN_IN(788)
    WAIT(15)
    a.after = IDS(r)
    a.planned = IDS(PLAN(true))
    RESULT = ns.Json.Encode(a)`, {}, START + ORC);
  assert.ok(!out.before.includes(789) && !out.before.includes(4402), out.before.join());
  assert.match(out.level, /level 2 since this plan was made/);
  assert.ok(out.after.includes(789) && out.after.includes(4402), out.after.join());
  assert.ok(out.planned.includes(789) && out.planned.includes(4402), out.planned.join());
});

// Level 15 in Durotar. A dungeon's area (2437, no map), its quests given in
// Durotar: work only inside, a raid's by the game's tag, work in the open.
test('quests filed under a dungeon and given outside it follow their kind: work inside not planned (a dungeon quest, only from inside), a raid\'s never, work in the open like any other', () => {
  const out = json(`${CAP(1)}
    local r = PLAN(true)
    local d = ns.Route:Diagnostics()
    RESULT = ns.Json.Encode({ ids = IDS(r), pool = d.pool, kinds = { ns.QuestHelp.Kind(901), ns.QuestHelp.Kind(902), ns.QuestHelp.Kind(903) or "none" },
      chat = CHAT(), raid = ns.QuestHelp.RaidInstance(ns.QuestHelp.Instances()[2437], 901),
      home = ns.QuestHelp:Needs({ 904 })[904].home, filed = d.poolFiled })`, {}, START + ORC + `
    LEVEL = 15
    LOG, COMPLETE = {}, {}
    LibQuestieDB.Support = { Get = function(n) return n == "ZoneDB" and { private = { dungeons = { [2437] = { "Ragefire Chasm" } } } } or nil end }
    for i = 1, 3 do OFFER(20 + i, "Razor Hill " .. i, 14, 15, 3140, 14, 51 + i, 42) end
    OFFER(901, "Slay the Beast", 2437, 15, 3140, 14, 51, 42)
    NPCS[50901].spawns = { [2437] = { { -1, -1 } } }
    OFFER(902, "The Big One", 2159, 15, 3140, 14, 51, 42); TAGS[902] = { tagID = 62 }
    OFFER(903, "Outside Job", 2437, 15, 3140, 14, 51, 43)
    OFFER(904, "Nowhere Known", 2437, 15, 3140, 14, 51, 43)
    NPCS[50904].spawns = nil
    -- (Its giver inside too: stays where it was.)
    GIVER(3999, "Prisoner", 2437, -1, -1, "H")
    OFFER(905, "Inside Out", 2437, 15, 3999, 14, 51, 43)`);
  assert.deepEqual(out.kinds, ['dungeon', 'raid', 'none']);
  assert.deepEqual(out.ids, [21, 22, 23, 903]);
  assert.equal(out.home, 'Ragefire Chasm', 'its work is not where its giver stands');
  assert.equal(out.raid, false);
  assert.match(out.filed, /; 1 with no giver for this faction placed in a zone$/);
  // The dungeon's after the zone's own (and not one whose giver is inside).
  assert.deepEqual(out.chat.map((l) => l.split(' ')[1]).slice(0, 3), ['21', '22', '23']);
  assert.ok(!out.chat.some((l) => l.endsWith(' 905')));
});

// The level limit at the level the plan brings (Route.LevelGate) --------------------
// Stand-in xp of the levels; XP: the character's into its level.
const XP = `
  XP = 0
  UnitXP = function() return XP end
  UnitXPMax = function() return ({ 400, 900, 1400, 2100, 2800, 3600, 4500 })[LEVEL] or 20000 end
`;
// Each pick-up of the steps still to do, with the experience missing for it
// (Route.GateNeed) and what the steps before it give (Route.Earned).
const GATES = `
  function GATES(r)
    local seq, out = {}, {}
    for _, st in ipairs(r.steps) do if st.stop and not st.state then seq[#seq + 1] = r.stops[st.stop] end end
    local before = ns.Route.Earned(seq)
    for i, s in ipairs(seq) do
      if s.kind == "pickup" and s.atLevel then out[#out + 1] = { q = s.q, at = s.atLevel, need = ns.Route.GateNeed(s), before = before[i] } end
    end
    return out
  end
  function LINE(r)
    local out = {}
    for _, st in ipairs(r.steps) do if st.stop and not st.state then out[#out + 1] = st.stop end end
    return out
  end
`;
const held = (list) => list.every((g) => g.before >= g.need);

test('below level 20 the limit is judged at the level the plan brings: quests above it now come after enough experience, never before; one the plan never gets to is too hard', () => {
  const run = (extra, cap = 1) => json(`${CAP(cap)}${extra}
    local r = PLAN(true)
    local first = {}
    for i, st in ipairs(r.steps) do if st.stop == "p790" then first = ns.Route:DetailsText(i) end end
    RESULT = ns.Json.Encode({ ids = IDS(r), gates = GATES(r), hard = r.excluded.hard or 0, details = first, err = ns.Route.lastError or "",
      rel = r.stops.o790 and r.stops.o790.rel, why = ns.Route:RouteReason(r, 790, 4) or "", payload = (function() for _, s in ipairs(ns.Route:Payload(r).stops) do if s.id == "p790" then return s.xpNeededBefore end end end)() })`,
  {}, START + ORC + XP + GATES);
  const out = run('');
  assert.equal(out.err, '');
  for (const q of [788, 789, 790, 4402]) assert.ok(out.ids.includes(q), out.ids.join());
  assert.deepEqual(out.gates.find((g) => g.q === 790).at, 4, 'level 5, limit +1');
  assert.equal(out.gates.find((g) => g.q === 790).need, 400 + 900 + 1400 - 140, 'a plan made may be a tenth of a level short (GATE_SLACK)');
  assert.ok(held(out.gates), JSON.stringify(out.gates));
  assert.equal(out.rel, 1, 'its work is reckoned for a character of level 4');
  assert.equal(out.payload, 2560);
  assert.match(JSON.stringify(out.details), /Planned for when you are level 4 \(your level limit: \+1\)\./);
  // Less to do before it: never reached, so out, and counted as too hard.
  const less = run('for _, q in ipairs({ 97279, 789, 4402, 2161 }) do QUESTS[q] = nil end\n');
  assert.ok(!less.ids.includes(790), less.ids.join());
  assert.equal(less.hard, 1);
  assert.equal(less.why, 'level limit (+4, limit +1): from level 4');
});

test('from level 20 on nothing changes: above the limit now is out', () => {
  const run = (level) => json(`${CAP(1)}
    local r = PLAN(true)
    RESULT = ns.Json.Encode({ ids = IDS(r), hard = r.excluded.hard or 0 })`, {}, START + ORC + XP + `
    LEVEL = ${level}
    LOG, COMPLETE = {}, {}
    for i = 1, 6 do OFFER(20 + i, "Hill " .. i, 14, ${level}, 3140, 14, 51 + i, 42) end
    OFFER(40, "Later", 14, ${level + 2}, 3140, 14, 55, 44)
    UnitXPMax = function() return 3000 end`);
  assert.ok(run(19).ids.includes(40));
  const at20 = run(20);
  assert.ok(!at20.ids.includes(40) && at20.hard === 1, JSON.stringify(at20));
});

test('every order keeps to it: the AI\'s with one too early, a skipped quest, a re-sort with less experience than reckoned, re-sorting off', () => {
  const out = json(`${CAP(1)}
    local r = PLAN(true)
    local a = { local0 = LINE(r) }
    -- The AI puts Sarkoth first: moved after its experience.
    local steps, rest = {}, {}
    for _, id in ipairs(r.localOrder) do
      local s = r.stops[id]
      if s.q == 790 then steps[#steps + 1] = { stop = id } else rest[#rest + 1] = { stop = id } end
    end
    for _, x in ipairs(rest) do steps[#steps + 1] = x end
    local got, dropped = ns.Route.CheckAnswer({ steps = steps }, r)
    local seq = {}
    for _, st in ipairs(got) do if st.stop then seq[#seq + 1] = r.stops[st.stop] end end
    a.aiN, a.aiHeld, a.aiMoved = #seq, ns.Route.GateBroken(seq) == nil, dropped["before its level: moved or left out"] ~= nil
    -- It leaves out what gives the experience: Sarkoth goes too, whole.
    local few = {}
    for _, x in ipairs(steps) do if ({ [790] = true, [4641] = true })[r.stops[x.stop].q] then few[#few + 1] = x end end
    local leftOut = {}
    for _, x in ipairs(rest) do if r.stops[x.stop].q ~= 4641 then leftOut[#leftOut + 1] = { stop = x.stop, why = "no" } end end
    local got2, _, out2 = ns.Route.CheckAnswer({ steps = few, leftOut = leftOut }, r)
    a.few = {}
    for _, st in ipairs(got2) do if st.stop then a.few[#a.few + 1] = st.stop end end
    a.fewOut = {}
    for _, e in ipairs(out2) do a.fewOut[e.stop] = true end
    -- The player skips most of the rest: what is left never brings level 4.
    for i, st in ipairs(r.steps) do
      if st.kind == "pickup" and st.stop ~= "p790" and not st.state then ns.Route:Skip(i) end
    end
    a.afterSkip, a.heldSkip = LINE(r), #GATES(r) == 0 or nil
    RESULT = ns.Json.Encode(a)`, {}, START + ORC + XP + GATES);
  assert.ok(out.local0.includes('p790'));
  assert.equal(out.aiN, out.local0.length);
  assert.deepEqual([out.aiHeld, out.aiMoved], [true, true]);
  assert.deepEqual(out.few, ['t4641']);
  assert.ok(out.fewOut.p790 && out.fewOut.o790 && out.fewOut.t790, JSON.stringify(out.fewOut));
  assert.ok(!out.afterSkip.includes('p790') && !out.afterSkip.includes('o790'), out.afterSkip.join());
  // Re-sorting off: the order stays, what comes too early is gone, saying why.
  const off = json(`${CAP(1)}
    ns.Route:SetOption("resort", false)
    local r = PLAN(true)
    for i, st in ipairs(r.steps) do
      if st.kind == "pickup" and st.stop ~= "p790" and not st.state then ns.Route:Skip(i) end
    end
    local a = {}
    for i, st in ipairs(r.steps) do if st.stop == "p790" then a.state, a.why = st.state, st.goneWhy; a.text = ns.Route:Rows()[i].gone end end
    RESULT = ns.Json.Encode(a)`, {}, START + ORC + XP + GATES);
  assert.deepEqual([off.state, off.why], ['gone', 'level']);
  assert.match(off.text, /^above your level limit/);
});

test('a level gained in a fight below level 20: a look once the fight is over', () => {
  const out = json(`${CAP(1)}${NOW}
    ns.Route.LEVEL_GATE_BELOW = 20
    local r = PLAN(true)
    WAIT(12)
    local before = r.looks and r.looks.level or 0
    FIGHT = true
    InCombatLockdown = function() return FIGHT end
    LEVEL = 2
    FIRE("PLAYER_LEVEL_UP", 2)
    WAIT(15)
    local a = { before = before, fighting = r.looks and r.looks.level or 0 }
    FIGHT = false
    WAIT(15)
    a.after = r.looks and r.looks.level or 0
    RESULT = ns.Json.Encode(a)`, {}, START + ORC + XP);
  assert.deepEqual(out, { before: 0, fighting: 0, after: 1 });
});

test('experience: the game\'s number first, then QuestieDB\'s for the character\'s level, then the estimate; malformed entries and 0 are not used', () => {
  const out = json(`
    local R, QH = ns.Route, ns.QuestHelp
    local a = { db = { R.QuestXp(790, 5, 5) }, far = { R.QuestXp(790, 5, 30) }, zero = { R.QuestXp(788, 2, 2) }, odd = { R.QuestXp(789, 3, 3) },
      none = { R.QuestXp(97279, 2, 2) }, delivery = (R.QuestXp(3065, 1, 1)), text = R.QuestXpText() }
    QH.NoteXp(790, 333, 5)
    a.learned = { R.QuestXp(790, 5, 5) }
    a.curve = {}
    for _, l in ipairs({ 1, 3, 5, 7, 10, 15, 20, 30, 39, 40, 48, 60 }) do a.curve[#a.curve + 1] = R.EstimateXp(l, l) end
    RESULT = ns.Json.Encode(a)`, {}, START + ORC + `
    LibQuestieDB.Support = { Get = function(n) return n == "QuestXP" and { db = { [790] = { 5, 450 }, [788] = { 2, 0 }, [789] = "250", [97279] = { "a" } } } or nil end }`);
  assert.deepEqual(out.db, [450, 'questiedb']);
  assert.deepEqual(out.far, [225, 'questiedb'], 'far below the character: half');
  assert.deepEqual([out.zero, out.odd, out.none], [[170, 'estimate'], [250, 'estimate'], [170, 'estimate']]);
  assert.equal(out.delivery, 10, 'a delivery: 40 x 0.2');
  assert.match(out.text, /; QuestieDB has 1$/);
  assert.deepEqual(out.learned, [333, 'learned']);
  // QuestieDB: 450 at 5, 630 at 7, 1,550 at 20, 2,450 at 30, 4,400 at 48, 6,600 at 60.
  assert.deepEqual(out.curve, [40, 250, 450, 630, 840, 1050, 1550, 2450, 3000, 3160, 4400, 6635]);
});

// The required level, at the level the plan brings too: a hard rule of the game --------
// 792 (level 4) is offered from level 2; limit +3, so only that holds it back.
const GOSSIP = `
  GIVER_OPEN, OFFERED = nil, {}
  UnitGUID = function(unit) return unit == "npc" and GIVER_OPEN and ("Creature-0-1-1-1-" .. GIVER_OPEN .. "-0000000001") or (unit == "player" and "Player-1-00ROUTE1") or nil end
  C_GossipInfo = { GetAvailableQuests = function() return OFFERED end, GetActiveQuests = function() return {} end }
  function LIST(npc, offered)
    GIVER_OPEN, OFFERED = npc, {}
    for _, q in ipairs(offered) do OFFERED[#OFFERED + 1] = { questID = q, title = "Q" .. q, questLevel = 4 } end
    FIRE("GOSSIP_SHOW")
  end
`;
const STATE = `
  function STATE(r, id) for i, st in ipairs(r.steps) do if st.stop == id then return st.state or "to do", i, ns.Route:Rows()[i].wait end end return "none" end
`;

test('a quest offered from a level the plan brings: after the experience for it and a margin, no tolerance while played; one of a kind never', () => {
  const run = (extra = '') => json(`${CAP(3)}${extra}
    local r = PLAN(true)
    local seq = {}
    for _, st in ipairs(r.steps) do if st.stop then seq[#seq + 1] = r.stops[st.stop] end end
    local before, a = ns.Route.Earned(seq), { ids = IDS(r), err = ns.Route.lastError or "" }
    for i, s in ipairs(seq) do if s.id == "p792" then
      a.before, a.held, a.at, a.rel = before[i], ns.Route.GateNeed(s), s.atLevel, s.rel
      s.held = nil
      a.strict = ns.Route.GateNeed(s)
      for k, st in ipairs(r.steps) do if st.stop == "p792" then a.row, a.details = ns.Route:Rows()[k].wait, ns.Route:DetailsText(k) end end
    end end
    RESULT = ns.Json.Encode(a)`, {}, START + ORC + XP + GATES);
  const out = run();
  assert.equal(out.err, '');
  assert.ok(out.ids.includes(792), out.ids.join());
  assert.deepEqual([out.at, out.rel, out.held, out.strict], [2, 2, 400, 440]);
  assert.ok(out.before >= 440, String(out.before));
  assert.equal(out.row, 'offered from level 2');
  assert.match(JSON.stringify(out.details), /Planned for when you are level 2 /);
  assert.ok(!run('TAGS[792] = { tagID = 1 }\n').ids.includes(792), 'a group quest: its own rule');
  assert.ok(!run('ns.Route.LEVEL_GATE_BELOW = 0\n').ids.includes(792));
});

test('at its giver too early: never recorded as not offered, nor gone; with nothing left that gives the level it waits as the last work, re-sorting on or off', () => {
  const run = (resort) => json(`${CAP(3)}
    ns.Route:SetOption("resort", ${resort})
    local r = PLAN(true)
    LIST(3145, {})
    WAIT(3)
    local a = { listed = ns.Core:CharData().questsNotOffered and ns.Core:CharData().questsNotOffered[792] ~= nil or false, records = #ns.QuestHelp.NotOfferedList() }
    a.atGiver = STATE(r, "p792")
    -- Everything else skipped: nothing gives level 2 any more.
    local again = true
    while again do
      again = false
      for i, st in ipairs(r.steps) do
        if st.stop and not st.state and r.stops[st.stop].q ~= 792 then ns.Route:Skip(i); again = true break end
      end
    end
    LIST(3145, {})
    WAIT(15)
    a.left = {}
    for _, st in ipairs(r.steps) do if st.stop and not st.state then a.left[#a.left + 1] = st.stop end end
    a.state, _, a.wait = STATE(r, "p792")
    a.records2 = #ns.QuestHelp.NotOfferedList()
    local sorts = r.resorted and r.resorted.at
    -- Level 2: offered.
    LEVEL = 2
    FIRE("PLAYER_LEVEL_UP", 2)
    a.after, _, a.waitAfter = STATE(r, "p792")
    a.need = ns.Route.GateNeed(r.stops.p792)
    -- (From now on the giver's silence counts again.)
    LIST(3145, {})
    a.records3 = #ns.QuestHelp.NotOfferedList()
    RESULT = ns.Json.Encode(a)`, {}, START + ORC + XP + GATES + GOSSIP + STATE);
  for (const resort of [true, false]) {
    const out = run(resort);
    assert.deepEqual([out.listed, out.records, out.atGiver], [false, 0, 'to do'], `resort ${resort}`);
    assert.deepEqual(out.left, ['p792', 'o792', 't792']);
    assert.deepEqual([out.state, out.wait, out.records2], ['to do', 'offered from level 2', 0]);
    assert.deepEqual([out.after, out.waitAfter ?? null, out.need, out.records3], ['to do', null, 0, 1]);
  }
});

test('less experience than reckoned: the pick-up moves after what brings its level, with no tolerance; the AI\'s order too', () => {
  const out = json(`${CAP(3)}
    local r = PLAN(true)
    local a = {}
    -- 792 first, as an order that forgets its level: moved after 400 experience.
    local steps = { { stop = "p792" } }
    for _, id in ipairs(r.localOrder) do if id ~= "p792" then steps[#steps + 1] = { stop = id } end end
    local got = ns.Route.CheckAnswer({ steps = steps }, r)
    local seq = {}
    for _, st in ipairs(got) do if st.stop then seq[#seq + 1] = r.stops[st.stop] end end
    local before = ns.Route.Earned(seq)
    a.n, a.of = #seq, #r.localOrder
    for i, s in ipairs(seq) do if s.id == "p792" then a.before = before[i] end end
    -- Played: what came before it gave 390 of the 400 (10 short): it waits for the next hand-in.
    local order = {}
    for _, st in ipairs(r.steps) do if st.stop then order[#order + 1] = r.stops[st.stop] end end
    XP = 390
    local p = r.stops.p792
    a.broken = ns.Route.GateBroken({ p }) ~= nil
    XP = 400
    a.fine = ns.Route.GateBroken({ p }) == nil
    RESULT = ns.Json.Encode(a)`, {}, START + ORC + XP + GATES);
  assert.equal(out.n, out.of);
  assert.ok(out.before >= 400, String(out.before));
  assert.deepEqual([out.broken, out.fine], [true, true]);
});

test('a predicted follow-up offered from a level not reached yet: confirmed after the hand-in that opens it, and it waits; a look does not add it early', () => {
  const out = json(`${CAP(3)}
    local r = PLAN(true)
    local a = { planned = r.stops.p788 ~= nil and r.stops.p788.predicted == true, req = r.stops.p788 and r.stops.p788.reqLevel }
    TURN_IN(4641)
    WAIT(15)
    a.state, _, a.wait = STATE(r, "p788")
    a.dropped, a.predicted = #(r.chainDropped or {}), r.stops.p788 and r.stops.p788.predicted or false
    a.now = ns.QuestHelp.IsAvailable(788)
    a.broken = false
    local seq = {}
    for _, st in ipairs(r.steps) do if st.stop and not st.state then seq[#seq + 1] = r.stops[st.stop] end end
    a.broken = ns.Route.GateBroken(seq) ~= nil
    RESULT = ns.Json.Encode(a)`, {}, START + ORC + XP + GATES + STATE + 'QUESTS[788].requiredLevel = 2\n');
  assert.deepEqual(out, { planned: true, req: 2, state: 'to do', wait: 'offered from level 2', dropped: 0, predicted: false, now: false, broken: false });
});

test('the AI is told what "xpNeededBefore" means', () => {
  assert.match(buildRouteSystem('en'), /"xpNeededBefore" goes only after stops that give at least that much experience/);
});
