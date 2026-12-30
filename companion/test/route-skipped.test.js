// Quests the player skipped by hand (Route.lua, QuestHelp.lua, RouteUI.lua):
// a pick-up skipped is recorded per character and stays out of every later
// plan (QuestHelp's rule "skipped", like a quest its giver didn't offer),
// with its own reason, for Route.SKIP_KEEP_DAYS days; un-skipping it,
// picking it up after all or the view's "Bring back skipped quests" ends
// it. Never a quest in the log. Each zone map is 4000 yd across: one map
// unit is 40 yd.
import test from 'node:test';
import assert from 'node:assert/strict';
import { runLua } from './helpers.js';
import { buildRouteSystem } from '../src/route.js';
import { BOOT, ROUTE_FILES, ROUTE_PRELUDE } from './route-game.js';

const lua = (script, globals = {}, before = '') => runLua(before + BOOT + script, globals, ROUTE_FILES, ROUTE_PRELUDE);
const json = (script, globals, before) => JSON.parse(lua(script, globals, before));

// Level 30 at (50, 50) in Ashenvale, two camps of four quests at level 32
// (as route-reputation.test.js): one by the character (52, 50), one at (20, 20).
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
  for i = 1, 4 do QUEST(3010 + i, "West Camp " .. i, 32, 20, 20, 23, 20) end
  function IN_PLAN(r, q) return (r.stops["p" .. q] or r.stops["o" .. q] or r.stops["t" .. q]) ~= nil end
  function STEP_OF(r, stop) for i, st in ipairs(r.steps) do if st.stop == stop then return i end end end
  function RECORD(q) local s = ns.Core:CharData().questsSkipped return s and s[q] and s[q].at or false end
`;

test('a pick-up skipped by hand stays out of every later plan with its own reason, not only the next one; seven days later it is back', () => {
  const out = json(`
    STAY_OFF()
    local a = {}
    local r = PLAN(true)
    a.before = IN_PLAN(r, 3001)
    local at = time()
    assert(ns.Route:Skip(STEP_OF(r, "p3001")))
    a.record = RECORD(3001) == at
    -- Its objective and hand-in were skipped with it: not recorded on their own.
    a.with = r.steps[STEP_OF(r, "o3001")].skippedWith
    r = PLAN(true)
    a.next = { IN_PLAN(r, 3001), r.excluded.skipped or 0 }
    a.why = ns.Route:RouteReason(r, 3001, 2)
    local d = ns.Route:Diagnostics()
    a.diag, a.nearby = d.skipped, d.nearbyLeftOut
    a.left = ns.Route:ExcludedText(r)
    a.payload = ns.Route:Payload(r).excluded.skipped
    -- Plans after that: still out.
    NOW = NOW + 3600
    r = PLAN(true)
    a.later = IN_PLAN(r, 3001)
    -- Seven days after the skip: back, the record gone.
    NOW = NOW + 7 * 86400
    r = PLAN(true)
    a.week = { IN_PLAN(r, 3001), RECORD(3001), ns.Route:Diagnostics().skipped }
    RESULT = ns.Json.Encode(a)`, {}, WORLD);
  assert.equal(out.before, true);
  assert.equal(out.record, true, 'recorded with the time it was skipped');
  assert.equal(out.with, 'p3001');
  assert.deepEqual(out.next, [false, 1]);
  assert.match(out.why, /^you skipped it on \d{4}-\d\d-\d\d \d\d:\d\d$/);
  assert.match(out.diag, /^1 \(3001 at \d{4}-\d\d-\d\d \d\d:\d\d\)$/);
  assert.ok(out.nearby.some((l) => /^p3001 Camp 1: rule skipped: you skipped it on \d{4}-\d\d-\d\d \d\d:\d\d$/.test(l)), out.nearby.join('\n'));
  assert.equal(out.left, 'Left out: 1 skipped by you.');
  assert.equal(out.payload, 1, 'the AI is told');
  assert.equal(out.later, false, 'not only for the plan after the skip');
  assert.deepEqual(out.week, [true, false, 'none']);
});

test('un-skipping the step, or picking the quest up after all, ends the record; an objective skipped records nothing; a quest in the log is never left out by a record', () => {
  const out = json(`
    STAY_OFF()
    local a = {}
    local r = PLAN(true)
    ns.Route:Skip(STEP_OF(r, "p3001"))
    ns.Route:Skip(STEP_OF(r, "p3002"))
    a.both = { RECORD(3001) ~= false, RECORD(3002) ~= false }
    -- Unskip of that step: its record goes, the other stays.
    assert(ns.Route:Unskip(STEP_OF(r, "p3001")))
    a.unskip = { RECORD(3001), RECORD(3002) ~= false }
    -- Picked up after all: its record goes.
    ACCEPT(3002, "Camp 2", 32)
    a.accepted = RECORD(3002)
    -- An objective skipped by hand: nothing recorded. (Worth more per
    -- minute than the camps, so the plan takes it by its worth: the bar,
    -- FILL_SHARE of the plan's, is not what this is about.)
    ADD_QUEST(3820, "Camp Duty", 1440, 0.51, 0.53, false, 30)
    GetQuestLogRewardXP = function(id) return id == 3820 and 1800 or 900 end
    r = PLAN(true)
    ns.Route:Skip(STEP_OF(r, "o3820"))
    a.objective = RECORD(3820)
    -- A record for a quest in the log (as an older one could be): planned all the same.
    ns.Core:CharData().questsSkipped = { [3820] = { at = time() } }
    r = PLAN(true)
    a.inLog = { r.stops.o3820 ~= nil, r.excluded.skipped or 0 }
    RESULT = ns.Json.Encode(a)`, {}, WORLD);
  assert.deepEqual(out.both, [true, true]);
  assert.deepEqual(out.unskip, [false, true]);
  assert.equal(out.accepted, false);
  assert.equal(out.objective, false);
  assert.deepEqual(out.inLog, [true, 0]);
});

test('"Bring back skipped quests (N)" in the view\'s options: shown only while there are records, it removes them all and the next plan has them again; both languages', () => {
  const run = (locale) => json(`
    local a = {}
    ns.UI:Show()
    ns.RouteUI:ShowView()
    local p = ns.RouteUI.viewParts
    local r = PLAN(true)
    ns.RouteUI:RefreshView()
    a.none = { p.bringBack.shown, ns.RouteUI:ViewData().bringBack or false, p.opts.h }
    -- (Its own row under the options' last one: the left column's labels run long.)
    local at = p.bringBack.points[1]
    a.anchor = { at[1], at[2], at[3] }
    ns.Route:Skip(STEP_OF(r, "p3001"))
    ns.Route:Skip(STEP_OF(r, "p3002"))
    ns.RouteUI:RefreshView()
    a.two = { p.bringBack.shown, p.bringBack.label.text, p.opts.h }
    r = PLAN(true)
    a.out = { IN_PLAN(r, 3001), IN_PLAN(r, 3002) }
    -- Without a plan the link is there all the same.
    ns.Route:Clear()
    a.noPlan = ns.RouteUI:ViewData().bringBack
    p.bringBack.scripts.OnClick(p.bringBack)
    a.said = ns.RouteUI.message and ns.RouteUI.message.text or false
    a.gone = { p.bringBack.shown, ns.Core:CharData().questsSkipped or false, p.opts.h }
    r = PLAN(true)
    a.back = { IN_PLAN(r, 3001), IN_PLAN(r, 3002) }
    RESULT = ns.Json.Encode(a)`, { LOCALE: locale }, WORLD);
  const en = run('enUS');
  assert.deepEqual(en.none, [false, false, 144]);
  assert.deepEqual(en.anchor, ['TOPLEFT', 0, -144]);
  assert.deepEqual(en.two, [true, 'Bring back skipped quests (2)', 168], 'the options a row taller while it shows');
  assert.deepEqual(en.out, [false, false]);
  assert.equal(en.noPlan, 'Bring back skipped quests (2)');
  assert.equal(en.said, 'Changed: it applies when you plan again.');
  assert.deepEqual(en.gone, [false, false, 144]);
  assert.deepEqual(en.back, [true, true]);
  const es = run('esES');
  assert.deepEqual(es.two, [true, 'Recuperar misiones saltadas (2)', 168]);
  assert.equal(es.said, 'Cambiado: se aplica al planear de nuevo.');
});

test('at most 100 records, the oldest go; the chat\'s list of quests to pick up keeps a skipped quest (the game still offers it); the AI is told what "skipped" means', () => {
  const out = json(`
    local a = {}
    for i = 1, 105 do
      NOW = NOW + 1
      ns.Route:NoteSkipped(10000 + i)
    end
    local n, oldest = 0, nil
    for q in pairs(ns.Core:CharData().questsSkipped) do n = n + 1; if not oldest or q < oldest then oldest = q end end
    a.kept = { n, oldest }
    a.diag = ns.Route:Diagnostics().skipped
    -- The chat's lists (QuestHelp:Snapshot): the quest skipped in the route is still there.
    ns.Route:NoteSkipped(3001)
    ns.QuestHelp:Refresh()
    RUN_FRAMES(300)
    local snap = ns.QuestHelp:Snapshot()
    a.chat = false
    for _, z in ipairs(snap.availableQuests or {}) do
      for _, q in ipairs(z.quests or {}) do if q.id == 3001 then a.chat = true end end
    end
    a.route = ns.QuestHelp.IsAvailable(3001)
    RESULT = ns.Json.Encode(a)`, {}, WORLD);
  assert.deepEqual(out.kept, [100, 10006]);
  assert.match(out.diag, /^100 \(10105 at [^,]+, 10104 at .*, \.\.\.\)$/);
  assert.equal(out.chat, true);
  assert.equal(out.route, false);
  assert.match(buildRouteSystem('en'), /"notOffered": quests their giver didn't offer when the player was there; "skipped": quests the player skipped by hand;/);
});
