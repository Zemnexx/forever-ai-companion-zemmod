// A plan made before QuestieDB can be read (Route.lua: Route:Plan's wait,
// Route:CheckQuestie). In the game QuestieDB is there from the start; what
// comes late is QuestHelp's index of it (START_DELAY after login, a little
// per frame, never in combat).
import test from 'node:test';
import assert from 'node:assert/strict';
import { runLua } from './helpers.js';
import { BOOT, ROUTE_FILES, ROUTE_PRELUDE } from './route-game.js';

const lua = (script, globals = {}, before = '') => runLua(before + BOOT + script, globals, ROUTE_FILES, ROUTE_PRELUDE);
const json = (script, globals, before) => JSON.parse(lua(script, globals, before));

// Started without QuestieDB: DB_BACK() brings it.
const ABSENT = `
  GIVE_WORK()
  local lib, none = LibQuestieDB, {}
  LibQuestieDB, QuestDB, NpcDB, ObjectDB, ItemDB = nil, nil, nil, nil, nil
  function DB_BACK() LibQuestieDB = lib end
`;
const TOOLS = `
  PLANS = 0
  local plan = ns.Route.Plan
  ns.Route.Plan = function(self, l, auto) local ok, why = plan(self, l, auto); if ok then PLANS = PLANS + 1; LAST = { l and true or false, auto or false } end; return ok, why end
  function SAID() local n, text = 0, nil for _, s in ipairs(PRINTED) do if s:find("QuestieDB") then n, text = n + 1, s end end return n, text end
  local function has(r) return r.stops.p100 ~= nil or r.stops.p851 ~= nil end
  function STATE() local r = ns.Route:Current(); local n, text = SAID()
    return { plans = PLANS, questie = r.questie, pool = has(r), said = n, text = text or false, source = ns.Route:SourceText(r),
      stale = ns.Route:StaleText(r) or false, replanned = ns.Route:Diagnostics().plan.replanned or false } end
`;

test('planned without QuestieDB, then it is there: planned again once by itself, one chat line; never without it', () => {
  const run = (locale) => json(`${TOOLS}
    PLAN(true)
    RUN_FRAMES(300)
    local a = { before = STATE() }
    DB_BACK()
    local during
    for _ = 1, 600 do RUN_FRAMES(1); if ns.Route.building and not during then during = ns.RouteUI:TrackerData().status end end
    a.after, a.during, a.last = STATE(), during, LAST
    -- Once a session: a plan like the first again changes nothing.
    ns.Route:Current().questie = false
    RUN_FRAMES(600)
    a.again = STATE()
    RESULT = ns.Json.Encode(a)`, { LOCALE: locale }, ABSENT);
  const en = run('enUS');
  assert.deepEqual([en.before.plans, en.before.questie, en.before.pool, en.before.said], [1, false, false, 0], 'no Questie: nothing happens');
  assert.deepEqual([en.after.plans, en.after.questie, en.after.pool, en.after.said], [2, true, true, 1]);
  assert.match(en.after.text, /The route was planned again: the last plan was made before QuestieDB was ready, with only the quests in your log\.$/);
  assert.equal(en.during, 'QuestieDB is ready: planning again...');
  assert.match(en.after.source, /planned again by itself: QuestieDB was not ready before/);
  assert.equal(en.after.replanned, 'questie');
  assert.deepEqual(en.last, [true, 'questie'], 'the route\'s own order alone, as it was asked for');
  assert.deepEqual([en.again.plans, en.again.said], [2, 1]);
  const es = run('esES');
  assert.match(es.after.text, /La ruta se planeó de nuevo: el plan anterior se hizo antes de que QuestieDB estuviera lista/);
  assert.equal(es.during, 'QuestieDB está lista: planeando de nuevo...');
});

test('not in combat, nor while an AI request is out; with re-sorting off the plan is marked out of date instead', () => {
  const out = json(`${TOOLS}
    PLAN(true)
    DB_BACK()
    local a, fight = {}, true
    InCombatLockdown = function() return fight end
    RUN_FRAMES(300)
    a.combat = PLANS
    fight = false
    local r = ns.Route:Current()
    r.ai = { state = "asking", at = time() }
    RUN_FRAMES(300)
    a.asking = PLANS
    -- (An answer that can no longer come holds nothing back.)
    r.ai.at = time() - ns.Route.AI_TIMEOUT - 60
    RUN_FRAMES(600)
    a.after = PLANS
    RESULT = ns.Json.Encode(a)`, {}, ABSENT);
  assert.deepEqual([out.combat, out.asking, out.after], [1, 1, 2]);
  const off = json(`${TOOLS}
    ns.Route:SetOption("resort", false)
    PLAN(true)
    DB_BACK()
    RUN_FRAMES(600)
    RESULT = ns.Json.Encode(STATE())`, {}, ABSENT);
  assert.deepEqual([off.plans, off.said], [1, 0]);
  assert.match(off.stale, /^Out of date: it was planned before QuestieDB was ready/);
});

test('asked for while the index is still being built: the plan waits for it; past the wait it goes on without, and is made again after', () => {
  const start = (delay) => `ns.FlightData, ns.GroundData, ns.QuestHelp.START_DELAY = nil, nil, ${delay}
    ns.Route.CHEAP_MIN, ns.Route.LAST_CHANCE_LEVELS = 1e9, 0
    START()`;
  const run = (delay) => JSON.parse(runLua(`GIVE_WORK() ${start(delay)} ${TOOLS}
    PLAN(true)
    local a = { first = STATE() }
    RUN_FRAMES(2500)
    a.after = STATE()
    RESULT = ns.Json.Encode(a)`, {}, ROUTE_FILES, ROUTE_PRELUDE));
  const soon = run(3);
  assert.deepEqual([soon.first.plans, soon.first.questie, soon.first.pool], [1, true, true], 'waited');
  assert.deepEqual([soon.after.plans, soon.after.said], [1, 0]);
  const late = run(30);
  assert.deepEqual([late.first.plans, late.first.questie], [1, false], 'not longer than QUESTIE_WAIT');
  assert.match(late.first.source, /QuestieDB was still loading/);
  assert.deepEqual([late.after.plans, late.after.questie, late.after.said], [2, true, 1]);
});
