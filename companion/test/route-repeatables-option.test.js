// The route's option "Skip repeatable quests" (Route.DEFAULTS.repeatables,
// on): every repeatable quest is left out, its first time too (some are
// handed in to the quest giver without being accepted first, so a pick-up
// planned for one is a stop the player never makes); off, a first time is
// planned as any other quest. Either way repeats, daily and weekly quests
// are left out and a complete repeatable quest in the log is handed in.
// Each zone map is 4000 yd across: one map unit is 40 yd.
import test from 'node:test';
import assert from 'node:assert/strict';
import { runLua } from './helpers.js';
import { buildRouteSystem } from '../src/route.js';
import { BOOT, ROUTE_FILES, ROUTE_PRELUDE } from './route-game.js';

const lua = (script, globals = {}, before = '') => runLua(before + BOOT + script, globals, ROUTE_FILES, ROUTE_PRELUDE);
const json = (script, globals, before) => JSON.parse(lua(script, globals, before));

// Level 30 at (30, 50) in Ashenvale; a camp of four quests at (50, 50).
// QUEST: given and handed in at (x, y), its creatures at (bx, by). REPEAT:
// the quests the game calls repeatable, none done before. By the character:
// 3701 repeatable (first time), 3702 repeatable at +3 (for later, with the
// limit at +2), 3703 repeatable and an easy elite (6 below) by the camp's
// objective, 3704 a normal quest. In the log: 3705 repeatable, complete.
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
  REPEAT = { [3701] = true, [3702] = true, [3703] = true, [3705] = true }
  C_QuestLog.IsRepeatableQuest = function(id) return REPEAT[id] == true end
  QUEST(3701, "Dadanga Is Peckish", 30, 30.5, 50, 31, 50)
  QUEST(3702, "Peckish Later", 33, 30.5, 51, 31, 51)
  QUEST(3703, "Peckish Elite", 24, 59, 52, 60, 52)
  TAGS[3703] = { tagID = 0, isElite = true }
  QUEST(3704, "Plain Errand", 30, 30.5, 49, 31, 49)
  ADD_QUEST(3705, "Bloodpetal Again", 1440, 0.31, 0.52, true, 30)
`;

const PLANNED = `
  local r = PLAN(true)
  local d = ns.Route:Diagnostics()
  local payload = ns.Route:Payload(r)
  local sent = {}
  for _, s in ipairs(payload.stops) do sent[#sent + 1] = s.id end
  local a = { excluded = r.excluded, left = ns.Route:ExcludedText(r) or false, sent = sent, line = d.repeatable,
    nearby = d.nearbyLeftOut or {}, why = ns.Route:RouteReason(r, 3701, 0) or false, done = r.stops.t3705 ~= nil,
    later = r.stops.p3702 ~= nil and r.stops.p3702.forLater or false }
  for _, q in ipairs({ 3701, 3702, 3703, 3704 }) do a[tostring(q)] = IN_PLAN(r, q) end
`;

test('on (the default): a first-time repeatable quest is not planned, not as a pick-up close by, for later or on the way; a normal one is unaffected; the AI never sees it', () => {
  const run = (locale) => json(PLANNED + 'RESULT = ns.Json.Encode(a)', { LOCALE: locale }, WORLD);
  const en = run('enUS');
  assert.deepEqual([en['3701'], en['3702'], en['3703']], [false, false, false], 'right by the character, for later, on the way: none');
  assert.equal(en['3704'], true, 'a normal quest is unaffected');
  assert.equal(en.later, false);
  assert.equal(en.done, true, 'a complete repeatable quest in the log is handed in');
  assert.equal(en.excluded.repeatable, 3);
  assert.equal(en.left, 'Left out: 3 repeatable.');
  assert.equal(en.why, 'repeatable: left out by the option "Skip repeatable quests"');
  assert.ok(!en.sent.some((id) => /^[pot]370[123]$/.test(id)), en.sent.join());
  assert.ok(en.sent.includes('p3704') && en.sent.includes('t3705'));
  assert.ok(!en.nearby.some((l) => /370[123]/.test(l)), en.nearby.join('\n'));
  assert.match(en.line, /^option on \(every repeatable quest skipped\); \d+ found: /);
  const es = run('esES');
  assert.equal(es.left, 'Fuera de la ruta: 3 repetibles.');
});

test('off: the first time is planned as before (a pick-up close by, for later, on the way), repeats still not; a complete one is handed in', () => {
  const out = json(`ns.Route:SetOption("repeatables", false)\n` + PLANNED + 'RESULT = ns.Json.Encode(a)', {}, WORLD);
  assert.equal(out['3701'], true, 'right by the character: planned');
  assert.equal(out.later, true, 'above the limit: picked up for later');
  assert.equal(out['3704'], true);
  assert.equal(out.done, true);
  assert.equal(out.excluded.repeatable, undefined);
  assert.match(out.line, /^option off \(first times planned\); /);
});

test('the default is on; a saved "off" is kept, and the checkbox shows it', () => {
  const first = json(`
    ns.UI:Show()
    ns.RouteUI:ShowView()
    local p = ns.RouteUI.viewParts
    ns.RouteUI:RefreshView()
    local a = { default = ns.Route:Option("repeatables"), defaults = ns.Route.DEFAULTS.repeatables, box = p.repeatables.checked,
      label = p.repeatables.label.text }
    p.repeatables:SetChecked(false)
    p.repeatables.scripts.OnClick(p.repeatables)
    a.after = ns.Route:Option("repeatables")
    RESULT = ns.Json.Encode({ a = a, saved = SERIALIZE(ForeverAICompanion_DB) })`, {}, WORLD);
  assert.deepEqual(first.a, { default: true, defaults: true, box: true, label: 'Skip repeatable quests', after: false });
  const after = json(`
    ns.UI:Show()
    ns.RouteUI:ShowView()
    ns.RouteUI:RefreshView()
    local r = PLAN(true)
    RESULT = ns.Json.Encode({ option = ns.Route:Option("repeatables"), box = ns.RouteUI.viewParts.repeatables.checked, planned = IN_PLAN(r, 3701) })`,
  { SAVED: first.saved }, 'ForeverAICompanion_DB = assert(load("return " .. SAVED))()\n' + WORLD);
  assert.deepEqual(after, { option: false, box: false, planned: true });
});

test('the texts in both languages: the option, its tip, the reason, the out-of-date note; the AI is told of the option', () => {
  const run = (locale) => json(`
    local r = PLAN(true)
    -- Picked up: a first-time repeatable quest.
    REPEAT[3751] = true
    ACCEPT(3751, "Peckish Again", 30)
    local L = ns.L
    RESULT = ns.Json.Encode({ option = L.ROUTE_OPT_REPEATABLES, tip = L.ROUTE_OPT_REPEATABLES_TIP, note = ns.Route:StaleText(r),
      why = ns.Route.KindReason("repeatable", nil, L) })`, { LOCALE: locale }, WORLD);
  const en = run('enUS');
  assert.equal(en.option, 'Skip repeatable quests');
  assert.match(en.tip, /^Leaves out every quest that can be done again, the first time too/);
  assert.equal(en.note, 'Out of date: you picked up Peckish Again, a repeatable quest: left out by the option "Skip repeatable quests".');
  assert.equal(en.why, 'repeatable: left out by the option "Skip repeatable quests"');
  const es = run('esES');
  assert.equal(es.option, 'Saltar misiones repetibles');
  assert.match(es.tip, /^Deja fuera toda misión que se puede repetir, también la primera vez/);
  assert.equal(es.note, 'Desactualizada: recogiste Peckish Again, una misión repetible: la deja fuera la opción "Saltar misiones repetibles".');
  assert.equal(es.why, 'repetible: la deja fuera la opción "Saltar misiones repetibles"');
  assert.match(buildRouteSystem('en'), /"repeatable": every other repeatable quest, by the player's option "Skip repeatable quests"/);
});
