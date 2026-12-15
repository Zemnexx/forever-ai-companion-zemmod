// The giver rule (QuestHelp's "giverRep", FactionData.lua from
// scripts/faction-data.js): a quest whose every giver is of a reputation
// faction the character is Unfriendly or worse with (a raw standing below 0)
// is not available, whatever QuestieDB says of the quest itself; a quest in
// the log whose every hand-in NPC is such is neither planned nor handed in.
// The standing is the game's when it gives one, else the faction's base for
// the character's race and class. Each zone map is 4000 yd across: one map
// unit is 40 yd.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { runLua, luaSyntaxError } from './helpers.js';
import { ADDON_SRC } from '../src/config.js';
import { parseCsv } from '../scripts/flight-data.js';
import { buildFactionData, toLua, baseEntries, DEFAULT_BUILD, tableUrl } from '../scripts/faction-data.js';
import { BOOT, ROUTE_FILES, ROUTE_PRELUDE } from './route-game.js';

const lua = (script, globals = {}, before = '') => runLua(before + BOOT + script, globals, ROUTE_FILES, ROUTE_PRELUDE);
const json = (script, globals, before) => JSON.parse(lua(script, globals, before));

// Level 30 at (50, 50) in Ashenvale, two camps of four quests at level 32, one by the character, one 2,260 yd away
// (as route-green.test.js). REP: the character's reputation values the game
// gives (Timbermaw Hold 576 not among them: never met; its base, -3500,
// from the game's tables). Furze (49001) and Ender (49002): Timbermaw Hold
// (faction template 414). QUEST(..., npcTemplate): the giver's template.
const WORLD = `
  for k in pairs(QUESTS) do QUESTS[k] = nil end
  LOG, COMPLETE, NEXT_WAYPOINT, UIMAP, ONMAP, OBJECTIVES = {}, {}, {}, {}, {}, {}
  LEVEL = 30
  MAP, POS, ZONE, SUBZONE = 1440, { 0.5, 0.5 }, "Ashenvale", ""
  function QUEST(id, name, level, x, y, bx, by, template)
    NPCS[40000 + id] = { name = "Giver " .. id, friendlyToFaction = "AH", factionID = template, spawns = { [331] = { { x, y } } } }
    NPCS[50000 + id] = { name = "Beast " .. id, spawns = { [331] = { { bx, by }, { bx + 1, by } } } }
    QUESTS[id] = QUEST_ROW(name, 331, level, 40000 + id, { objectives = { { { 50000 + id } } }, finishedBy = { { 40000 + id } } })
    QUESTS[id].requiredLevel = level - 3
  end
  for i = 1, 4 do QUEST(3000 + i, "Camp " .. i, 32, 52, 50, 55, 50) end
  for i = 1, 4 do QUEST(3010 + i, "West Camp " .. i, 32, 10, 10, 13, 10) end
  function IN_PLAN(r, q) return (r.stops["p" .. q] or r.stops["o" .. q] or r.stops["t" .. q]) ~= nil end
  REP = {}
  C_Reputation = {
    GetFactionDataByID = function(id) if REP[id] == nil then return nil end return { factionID = id, name = "Timbermaw Hold", currentStanding = REP[id] } end,
  }
  for i, w in ipairs({ "Hated", "Hostile", "Unfriendly", "Neutral", "Friendly", "Honored", "Revered", "Exalted" }) do _G["FACTION_STANDING_LABEL" .. i] = w end
  -- Furze, by the character; its quests where they could come in:
  --   4101 a pick-up close by, 4102 at +3 (above the limit), 4103 a green one by the camp (on the way).
  QUEST(4101, "Encroaching Corruption", 30, 51, 51, 53, 51, 414)
  QUEST(4102, "Deadwood Later", 33, 51, 49, 53, 49, 414)
  QUEST(4103, "Deadwood Green", 25, 52.5, 51, 55, 51, 414)
  -- (Its creatures of the character's level, as QuestieDB gives them: their kills worth the plan's rate on the way.)
  NPCS[50000 + 4103].minLevel, NPCS[50000 + 4103].maxLevel = 30, 30
  for _, id in ipairs({ 4101, 4102, 4103 }) do NPCS[40000 + id].name = "Furze" end
  -- 4104: two givers, Furze and a plain one; 4105: a giver of template 35 (a faction with no reputation).
  QUEST(4104, "Two Givers", 30, 51, 52, 53, 52)
  QUESTS[4104].startedBy = { { 44101, 40000 + 4104 } }
  QUEST(4105, "Plain Template", 30, 51, 48, 53, 48, 35)
`;

test('a giver of a faction never met whose base is -3500 (Timbermaw Hold) offers nothing: left out close by, above the limit and on the way; at Neutral known from the game, planned', () => {
  const run = (value) => json(`
    REP[576] = ${value}
    local r = PLAN(true)
    local a = { excluded = r.excluded, why = ns.Route:RouteReason(r, 4101, 0) or false, line = ns.Route:Diagnostics().reputation or false,
      green = r.stops.p4103 and r.stops.p4103.onWay or false }
    for _, q in ipairs({ 4101, 4102, 4103, 4104, 4105 }) do a[tostring(q)] = IN_PLAN(r, q) end
    RESULT = ns.Json.Encode(a)`, {}, WORLD);
  const never = run('nil');
  assert.deepEqual([never['4101'], never['4102'], never['4103']], [false, false, false]);
  assert.equal(never['4104'], true, 'one of its two givers deals with you');
  assert.equal(never['4105'], true, 'a template of a faction with no reputation never refuses');
  assert.equal(never.excluded.rep, 3);
  assert.equal(never.why, 'its giver Furze is of Timbermaw Hold, which is Hostile to you: it won\'t offer quests until you are Neutral');
  assert.match(never.line, /4101 giver Furze: Timbermaw Hold Hostile \(-3500\), its base/);
  const neutral = run(0);
  // (4102, 3 levels above with the limit at +2: never picked up, too hard.)
  assert.deepEqual([neutral['4101'], neutral['4102'], neutral.green], [true, false, 'green']);
  assert.equal(neutral.excluded.rep, undefined);
  assert.equal(neutral.excluded.hard, 1);
  const known = run(-1000);
  assert.equal(known['4101'], false, 'Unfriendly by the game: still refused');
  assert.match(known.line, /4101 giver Furze: Timbermaw Hold Unfriendly \(-1000\), the game's/);
});

test('a quest in the log whose every hand-in NPC refuses you is not handed in; the reasons in both languages', () => {
  const run = (locale) => json(`
    ADD_QUEST(4110, "Deadwood Done", 1440, 0.51, 0.53, true, 30)
    NPCS[9000 + 4110].name, NPCS[9000 + 4110].factionID = "Nafien", 414
    ADD_QUEST(4111, "Plain Done", 1440, 0.51, 0.54, true, 30)
    local r = PLAN(true)
    local L = ns.L
    RESULT = ns.Json.Encode({ done = r.stops.t4110 ~= nil, plain = r.stops.t4111 ~= nil, rep = r.excluded.rep or 0,
      why = ns.Route:RouteReason(r, 4110, 0) or false,
      giver = ns.Route.RepReason({ giver = true, name = "Furze", faction = 576, have = -3500 }, L),
      ender = ns.Route.RepReason({ ender = true, name = "Nafien", faction = 576, have = -3500 }, L) })`, { LOCALE: locale }, WORLD);
  const en = run('enUS');
  assert.equal(en.done, false);
  assert.equal(en.plain, true);
  assert.equal(en.rep, 4, 'the hand-in, and the three of Furze');
  assert.equal(en.why, 'its hand-in NPC Nafien is of Timbermaw Hold, which is Hostile to you: it won\'t take quests until you are Neutral');
  assert.equal(en.giver, 'its giver Furze is of Timbermaw Hold, which is Hostile to you: it won\'t offer quests until you are Neutral');
  const es = run('esES');
  assert.equal(es.giver, 'quien la da, Furze, es de Timbermaw Hold, con quien estás en Hostile: no te ofrecerá misiones hasta que estés en Neutral');
  assert.equal(es.ender, 'quien la recibe, Nafien, es de Timbermaw Hold, con quien estás en Hostile: no te recibirá misiones hasta que estés en Neutral');
});

test('the base by race and class: the first entry that fits, a race in the high half, a race mask of 0 with a class mask, -1 for all', () => {
  const out = json(`
    local B = ns.QuestHelp.FactionBase
    local a = { orgrimmar = { B(76, 2, 1), B(76, 6, 1), B(76, 8, 3), B(76, 5, 4), B(76, 1, 1), B(76, 34, 1), B(76, 3, 1) },
      cenarion = { B(609, 4, 11), B(609, 4, 1), B(609, 6, 11) }, timbermaw = { B(576, 1, 1), B(576, 2, 9), B(576, 70, 1) },
      none = B(99999, 1, 1) or false }
    ns.FactionData.factions[9001] = { "Paladins Only", { 0, 0, 2, 500 } }
    a.classOnly = { B(9001, 3, 2), B(9001, 3, 1), B(9001, 2) }
    RESULT = ns.Json.Encode(a)`);
  // Orgrimmar: Tauren and Trolls 3100, the Alliance -42000, Orcs 4000, the Undead (and race 34) 2000.
  assert.deepEqual(out.orgrimmar, [4000, 3100, 3100, 2000, -42000, 2000, -42000]);
  // Cenarion Circle: druids of the Night Elves and Tauren 2000; everyone else 0.
  assert.deepEqual(out.cenarion, [2000, 0, 2000]);
  assert.deepEqual(out.timbermaw, [-3500, -3500, 0], '-1: every race up to 64 (a race past 64: no entry fits, 0)');
  assert.equal(out.none, false);
  assert.deepEqual(out.classOnly, [500, 0, 0], 'a race mask of 0 with a class mask fits every race of that class; no class known: no fit');
});

test('FactionData.lua: made by scripts/faction-data.js from the game\'s tables, the same text each time; in the .toc before QuestHelp.lua', () => {
  const FACTION = [
    'ID,Name_lang,Description_lang,ReputationIndex,ReputationClassMask_0,ReputationClassMask_1,ReputationClassMask_2,ReputationClassMask_3,'
      + 'ReputationBase_0,ReputationBase_1,ReputationBase_2,ReputationBase_3,ReputationRaceMasks0_0,ReputationRaceMasks0_1,'
      + 'ReputationRaceMasks1_0,ReputationRaceMasks1_1,ReputationRaceMasks2_0,ReputationRaceMasks2_1,ReputationRaceMasks3_0,ReputationRaceMasks3_1',
    '576,"Timbermaw Hold","As one of the last uncorrupted furbolg tribes, ...",35,0,0,0,0,-3500,0,0,0,-1,-1,0,0,0,0,0,0',
    '35,Friendly,,-1,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0',
  ].join('\n');
  const TEMPLATE = ['ID,Faction,Flags', '414,576,1', '636,576,0', '35,35,0'].join('\n');
  const data = buildFactionData({ templates: parseCsv(TEMPLATE), factions: parseCsv(FACTION) });
  assert.deepEqual(data.templates, { 414: 576, 636: 576 });
  assert.deepEqual(data.factions, { 576: { name: 'Timbermaw Hold', entries: [{ lo: -1, hi: -1, cls: 0, base: -3500 }] } });
  const a = toLua(data, { build: 'test-1' });
  assert.equal(a, toLua(buildFactionData({ templates: parseCsv(TEMPLATE), factions: parseCsv(FACTION) }), { build: 'test-1' }), 'byte for byte');
  assert.equal(luaSyntaxError(a, 'FactionData.lua'), null);
  // (Builds with 32-bit race masks.)
  assert.deepEqual(baseEntries({ ReputationRaceMask_0: '160', ReputationClassMask_0: '0', ReputationBase_0: '3100' }), [{ lo: 160, hi: 0, cls: 0, base: 3100 }]);
  // The file in the addon: this build's, its source named, the same lines for Timbermaw Hold.
  const text = fs.readFileSync(path.join(ADDON_SRC, 'FactionData.lua'), 'utf8');
  assert.equal(luaSyntaxError(text, 'FactionData.lua'), null);
  assert.ok(text.includes(`build ${DEFAULT_BUILD}.`) && text.includes(tableUrl('<Table>', DEFAULT_BUILD)), text.slice(0, 400));
  assert.ok(text.includes('    [576] = { "Timbermaw Hold", { -1, -1, 0, -3500 } },'));
  assert.match(text, /\[414\] = 576,/);
  assert.ok(!/\d{4}-\d\d-\d\d/.test(text), 'no date: the same tables give the same file');
  const toc = fs.readFileSync(path.join(ADDON_SRC, 'ForeverAICompanion.toc'), 'utf8');
  assert.ok(toc.indexOf('FactionData.lua') > 0 && toc.indexOf('FactionData.lua') < toc.indexOf('QuestHelp.lua'), 'in the .toc before QuestHelp.lua');
});
