// A hand-in still to do never goes out of the order as if it were done
// (Route.lua): what the game says for a moment (a quest not complete, one
// that left the log, one in its list of completed quests while it is in the
// log), a place that moves, a quest put behind another's area. What sets one
// aside on purpose says so in the chat, and the diagnostics keep what
// happened (stepLog, handInLog, handInsLeft). Each zone map is 4000 yd across.
import test from 'node:test';
import assert from 'node:assert/strict';
import { runLua } from './helpers.js';
import { BOOT, ROUTE_FILES, ROUTE_PRELUDE } from './route-game.js';

const PRE = `
  for k in pairs(QUESTS) do QUESTS[k] = nil end
  LOG, COMPLETE, NEXT_WAYPOINT, UIMAP, ONMAP, OBJECTIVES = {}, {}, {}, {}, {}, {}
`;
const FNS = `
  function TICKS(n) for i = 1, n do NOW = NOW + 1; ns.Route:Tick() end end
  function CUR(r) local c = ns.Route:CurrentIndex(r); return c and (r.steps[c].stop or r.steps[c].kind) or "none" end
  function ROW(id)
    local r = ns.Route:Current()
    for i, st in ipairs(r.steps) do if st.stop == id then return ns.RouteUI.RowSub(ns.Route:Rows()[i]) end end
  end
  function LOGGED() local l = ns.Route:Diagnostics().stepLog; return type(l) == "table" and table.concat(l, "\\n") or l end
  function LEFT() local l = ns.Route:Diagnostics().handInsLeft; return type(l) == "table" and table.concat(l, "\\n") or l end
  function SAID() return table.concat(PRINTED, "\\n") end
  -- 501: complete, handed in close by; 502: work in the same zone.
  function TWO(level) ADD_QUEST(501, "Ready One", 1440, 0.50, 0.50, true, level) ADD_QUEST(502, "Work Here", 1440, 0.60, 0.50) end
  function PELTS(n) OBJECTIVES[501] = { { text = "Pelt: " .. n .. "/5", finished = n == 5, numRequired = 5, numFulfilled = n } }; COMPLETE[501] = n == 5 or nil end
`;
const json = (script, globals = {}) => JSON.parse(runLua(PRE + BOOT + FNS + script, globals, ROUTE_FILES, ROUTE_PRELUDE));

test('a hand-in whose quest reads "not complete" for a moment waits, says so once, and is the next step again once it is complete', () => {
  const run = (locale, resort = true) => json(`
    ns.Route:SetOption("resort", ${resort})
    TWO() PELTS(5)
    ADD_QUEST(503, "Work There", 1413, 0.40, 0.20)
    local r = PLAN(true)
    local a = { plan = KINDS(r) }
    for i = 1, 2 do
      PELTS(0) FIRE("QUEST_LOG_UPDATE")
      a.blip, a.row = CUR(r), ROW("t501")
      PELTS(5) FIRE("QUEST_LOG_UPDATE")
    end
    a.after, a.said, a.log = KINDS(r), PRINTED, LOGGED()
    RESULT = ns.Json.Encode(a)`, { LOCALE: locale });
  const en = run('enUS');
  assert.equal(en.plan, 'turnin:t501,objective:o502,turnin:t502,fly:1>2,objective:o503,turnin:t503');
  assert.equal(en.blip, 'o502');
  assert.match(en.row, /do its task first/);
  assert.equal(en.after, en.plan);
  assert.equal(en.said.length, 1, en.said.join('\n'));
  assert.match(en.said[0], /Route: Ready One can't be handed in yet, your quest log shows a task left/);
  assert.match(en.log, /^\d\d:\d\d:\d\d t501 Ready One: waits: do its task first .*\n\d\d:\d\d:\d\d t501 Ready One: waits no longer: complete in the log/);
  assert.match(run('esES').said[0], /Ruta: Ready One aún no se puede entregar/);
  assert.equal(run('enUS', false).after, en.plan, 're-sorting off: back where it was');
});

test('an elite quest complete, not complete for a moment, complete: its hand-in goes, saying so, and comes back', () => {
  const out = json(`
    TWO(27) PELTS(5) TAGS[501] = { tagID = 1 }
    local r = PLAN(true)
    local a = { plan = CUR(r) }
    PELTS(0) FIRE("QUEST_LOG_UPDATE")
    a.gone = KINDS(r)
    PELTS(5) FIRE("QUEST_LOG_UPDATE")
    a.back, a.said, a.log = KINDS(r), PRINTED, LOGGED()
    RESULT = ns.Json.Encode(a)`);
  assert.equal(out.plan, 't501');
  assert.match(out.gone, /t501=gone/);
  assert.equal(out.back, 'turnin:t501,objective:o502,turnin:t502');
  assert.equal(out.said.length, 2, out.said.join('\n'));
  assert.match(out.said[1], /Ready One is complete, its hand-in is back in the route/);
  assert.match(out.log, /gone:(group|elite)\n.*to do again: complete in the log/);
});

test('QUEST_REMOVED for a quest still in the log is no abandoning; one really gone says so in its row; picked up again, nothing is held against it', () => {
  const out = json(`
    TWO()
    local r = PLAN(true)
    local a = {}
    FIRE("QUEST_REMOVED", 501) TICKS(10)
    a.still, a.skipped = KINDS(r), ns.Route.SkipRecord(501) ~= nil
    ABANDON(501) TICKS(3)
    a.gone, a.row, a.log = KINDS(r), ROW("t501"), LOGGED()
    RESULT = ns.Json.Encode(a)`);
  assert.equal(out.still, 'turnin:t501,objective:o502,turnin:t502');
  assert.equal(out.skipped, false);
  assert.match(out.gone, /t501=gone/);
  assert.match(out.row, /it left your quest log without being handed in/);
  assert.match(out.log, /t501 Ready One: gone:abandoned/);
});

test('a failed quest abandoned and picked up again at once, before the route saw it leave: it joins again', () => {
  const out = json(`
    TWO()
    COMPLETE[501] = nil
    local FAILED = true
    C_QuestLog.IsFailed = function(id) return id == 501 and FAILED end
    FAILED = false
    local r = PLAN(true)
    FAILED = true FIRE("QUEST_LOG_UPDATE")
    local a = { failed = KINDS(r), said = SAID() }
    ABANDON(501) FAILED = false
    ACCEPT(501, "Ready One") TICKS(4)
    a.again = KINDS(r)
    RESULT = ns.Json.Encode(a)`);
  assert.match(out.failed, /o501=gone,.*t501=gone|t501=gone/);
  assert.match(out.said, /Ready One left the route: failed/);
  assert.match(out.again, /objective:o501(,|$)/);
  assert.match(out.again, /turnin:t501(,|$)/);
});

test('a quest in the log is not handed in because the game lists it as completed; it is once it leaves the log', () => {
  const out = json(`
    TWO()
    local r = PLAN(true)
    DONE_SET[501] = true FIRE("QUEST_LOG_UPDATE")
    local a = { listed = CUR(r) }
    -- (Its event missed: the list alone says so, and the log.)
    table.remove(LOG, 2) FIRE("QUEST_LOG_UPDATE")
    a.after, a.log, a.hand = KINDS(r), LOGGED(), ns.Route:Diagnostics().handInLog
    TURN_IN(502)
    a.hand2 = ns.Route:Diagnostics().handInLog
    RESULT = ns.Json.Encode(a)`);
  assert.equal(out.listed, 't501');
  assert.match(out.after, /^turnin:t501=done/);
  assert.match(out.log, /t501 Ready One: done by the game's flag/);
  assert.match(out.hand[0], /done by the game's flag$/);
  assert.match(out.hand2[1], /t502 Work Here: done by turnedIn/);
});

test('a repeatable quest handed in, then accepted again in the same session: the next plan hands it in, not marked done', () => {
  const out = json(`
    TWO()
    PLAN(true)
    TURN_IN(501) DONE_SET[501] = nil
    ACCEPT(501, "Ready One")
    RESULT = ns.Json.Encode({ KINDS(PLAN(true)) })`);
  assert.equal(out[0], 'turnin:t501,objective:o502,turnin:t502');
});

test('the only stop of its zone placed again a little way off keeps its turn; it does not go after every other zone', () => {
  const out = json(`
    ADD_QUEST(501, "Ready One", 1440, 0.50, 0.50, true)
    ADD_QUEST(503, "Work There", 1413, 0.40, 0.20)
    ADD_QUEST(504, "Work There Too", 1413, 0.42, 0.20)
    NEXT_WAYPOINT[501] = nil
    MAP, POS, ZONE = 1442, { 0.9, 0.5 }, "Stonetalon Mountains"
    local r = PLAN(true)
    local a = { plan = KINDS(r) }
    -- The game's point comes: another of its ender's places, 200 yd away.
    NEXT_WAYPOINT[501] = { 1440, 0.55, 0.55 }
    NPCS[9501].spawns = { [331] = { { 55, 50 }, { 55, 55 } } }
    TICKS(6)
    a.after, a.y, a.log, a.trigger = KINDS(r), r.stops.t501.y, LOGGED(), r.resorted.trigger
    RESULT = ns.Json.Encode(a)`);
  assert.match(out.plan, /^travel:Ashenvale,turnin:t501,/);
  assert.equal(out.trigger, 'placed');
  assert.equal(out.y, 55);
  assert.equal(out.after, out.plan);
  assert.match(out.log, /t501 Ready One: placed again by the game \(Ashenvale > Ashenvale, block (\d+) > \1\)/);
});

test('a hand-in added or placed after the plan, nearer than the next area\'s work, is not put behind that area', () => {
  const out = json(`
    TWO()
    local r = PLAN(true)
    r.stops.t501.later, r.stops.t501.block = true, 1
    r.stops.o502.block, r.stops.t502.block = 2, 2
    POS = { 0.57, 0.505 }
    ns.Route:Resort("test")
    RESULT = ns.Json.Encode({ KINDS(r) })`);
  assert.equal(out[0], 'turnin:t501,objective:o502,turnin:t502');
});

test('a re-sort or the AI\'s order that puts the next hand-in later, or leaves it out, says so; kept in the diagnostics over a new plan and a /reload', () => {
  const run = (locale) => json(`
    TWO()
    local r = PLAN(true)
    -- The player stands at the other quest's work.
    POS = { 0.60, 0.50 }
    ns.Route:Resort("elsewhere")
    local a = { cur = CUR(r), later = SAID(), log = LOGGED(), left = LEFT() }
    -- The AI leaves it out (little enough for its order to be taken: Route.AI_LEFT_SHARE).
    PRINTED = {}
    r.stops.t501.xp = 20
    r.ai = { state = "asking", id = "ai1" }
    ns.Route:OnResult({ id = "ai1", ok = true, model = "Test AI", data = { steps = { { stop = "o502" }, { stop = "t502" } },
      leftOut = { { stop = "t501", why = "out of the way" } } } })
    a.source, a.ai, a.out, a.aiLeft = r.source, KINDS(r), SAID(), LEFT()
    local saved = {}
    for k, v in pairs({ stepLog = r.stepLog, handInsOut = r.handInsOut }) do saved[k] = v end
    a.saved = SERIALIZE(saved)
    r = PLAN(true)
    a.kept, a.now = LOGGED(), LEFT()
    RESULT = ns.Json.Encode(a)`, { LOCALE: locale });
  const en = run('enUS');
  assert.equal(en.cur, 'o502');
  assert.match(en.later, /the order changed, handing in Ready One comes later\. It is not handed in yet/);
  assert.match(en.log, /t501 Ready One: moved by re-sort:elsewhere: was next, now \d quest steps later/);
  assert.equal(en.left, 'none');
  assert.equal(en.source, 'ai');
  assert.doesNotMatch(en.ai, /t501/);
  assert.match(en.out, /still to hand in, but no longer in the route: Ready One/);
  assert.match(en.aiLeft, /^501 Ready One: left out by the AI's order: out of the way/);
  assert.match(en.saved, /left out by the AI's order/);
  assert.match(en.kept, /left out by the AI's order/);
  assert.equal(en.now, 'none');
  const es = run('esES');
  assert.match(es.later, /ha cambiado el orden, la entrega de Ready One queda para más tarde/);
  assert.match(es.out, /por entregar, pero ya fuera de la ruta: Ready One/);
});

test('the log is short: 12 lines at most, the same thing again only its time, a long title cut whole', () => {
  const out = json(`
    local r = {}
    local s = { id = "t9", title = "La misión más larga dé áéíóúñ de todas" }
    for i = 1, 20 do ns.Route.LogStep(r, s, "x" .. i) end
    ns.Route.LogStep(r, s, "x20")
    RESULT = ns.Json.Encode({ n = #r.stepLog, first = r.stepLog[1], last = r.stepLog[12] })`);
  assert.equal(out.n, 12);
  assert.match(out.first, /: x9$/);
  assert.match(out.last, /: x20$/);
  assert.doesNotMatch(out.last, /\uFFFD/);
});

test('a new plan that leaves out a ready hand-in the last one had says so and why; one the game does not call complete with nothing left is named', () => {
  const out = json(`
    TWO()
    local r = PLAN(true)
    LONE_RULE_ON()
    -- Across the sea now: hand-ins alone never pull the route there.
    MAP, POS, ZONE, SUBZONE = 1417, { 0.5, 0.5 }, "Arathi Highlands", ""
    ADD_QUEST(505, "Highland Work", 1417, 0.55, 0.50)
    OBJECTIVES[505] = { { text = "Raptor slain: 5/5", finished = true, numRequired = 5, numFulfilled = 5 } }
    PRINTED = {}
    r = PLAN(true)
    RESULT = ns.Json.Encode({ KINDS(r), SAID(), LEFT(), LOGGED() })`);
  assert.doesNotMatch(out[0], /t501/);
  assert.match(out[1], /no longer in the route: Ready One/);
  assert.match(out[2], /501 Ready One: left out by re-plan: \w+/);
  assert.match(out[2], /505 Highland Work: the game does not call it complete, all its objectives finished/);
  assert.match(out[3], /t501 Ready One: left out by re-plan/);
});
