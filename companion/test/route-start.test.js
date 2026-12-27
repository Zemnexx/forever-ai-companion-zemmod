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

test('a level 1 orc in the Valley of Trials, limit +1: its quests, their follow-ups and the class quest are planned; the note says what the limit leaves out', () => {
  const run = (cap, globals = {}, extra = '') => json(`${CAP(cap)}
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
  assert.ok(en.nearby.some((l) => /^p790 Sarkoth: level limit \(\+4, limit \+1\)$/.test(l)), en.nearby.join('\n'));
  assert.match(run(1, { LOCALE: 'esES' }).short, /Misiones que tu límite \(\+1\) deja fuera: 2, la más cercana a \+4\. .*pasan de tu límite \(\+1\): 2, la más cercana a \+2\. Planea de nuevo al subir de nivel\.$/);
  // No limit: all of it but what needs level 2 (and Simple Tablet, by its worth in a plan past 45 minutes).
  const any = run(0);
  assert.deepEqual(any.ids, [788, 789, 790, 2161, 4402, 4641, 97279]);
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
  assert.deepEqual(out.ids, [7, 783, 3100, 5261]);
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
  const run = (extra) => json(`${CAP(1)} ${extra}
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

test('a hand-in that gives a level: the follow-ups now within the limit join by the look after it; the plan says it is out of date', () => {
  const out = json(`${CAP(1)}
    ns.Route.SetOption(ns.Route, "resort", true)
    TURN_IN(4641)
    ACCEPT(788, "Cutting Teeth", 2)
    COMPLETE[788] = true
    NEXT_WAYPOINT[788] = { 1411, 0.421, 0.683 }
    local r = PLAN(true)
    local a = { before = IDS(r) }
    LEVEL = 2
    FIRE("PLAYER_LEVEL_UP", 2)
    a.stale = ns.Route:StaleText(r) or ""
    TURN_IN(788)
    WAIT(15)
    a.after = IDS(r)
    a.planned = IDS(PLAN(true))
    RESULT = ns.Json.Encode(a)`, {}, START + ORC);
  assert.ok(!out.before.includes(789) && !out.before.includes(4402), out.before.join());
  assert.match(out.stale, /level 2/);
  assert.ok(out.after.includes(789) && out.after.includes(4402), out.after.join());
  assert.ok(out.planned.includes(789) && out.planned.includes(4402), out.planned.join());
});

// Level 15 in Durotar. A dungeon's area (2437, no map), its quests given in
// Durotar: work only inside, a raid's by the game's tag, work in the open.
test('quests filed under a dungeon and given outside it follow their kind: work inside not planned (a dungeon quest, only on the way), a raid\'s never, work in the open like any other', () => {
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
