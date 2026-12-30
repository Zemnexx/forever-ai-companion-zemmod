// A follow-up is offered only once the quest before it is handed in
// (Route.lua). So whatever takes a quest out of a plan takes the follow-ups
// only it opens too, and a quest is judged with the follow-ups behind it:
//   - the plan: a cheap errand goes in, and stays, for what it opens; one that
//     goes for want of worth or room goes with them; and it never makes room
//     for what it opens itself;
//   - every order: a follow-up without its opener's hand-in is left out whole;
//   - in play: an opener skipped, abandoned, failed, steered or left out by the AI.
// (Every plan made here is checked: route-game.js, SANITY.)
import test from 'node:test';
import assert from 'node:assert/strict';
import { runLua } from './helpers.js';
import { BOOT, JOBS, ROUTE_FILES, ROUTE_PRELUDE } from './route-game.js';

const json = (script, before = '', globals = {}) =>
  JSON.parse(runLua(JOBS + before + BOOT + 'REAL_RULES() STAY_OFF()\n' + script, globals, ROUTE_FILES, ROUTE_PRELUDE));

// Six camps by the character; an errand to the east (501), and the quest its hand-in opens there (502).
const CAMPS = `
  for i = 1, 6 do JOB(110 + i, "Camp " .. i, { 52, 48 + i }, { 55, 48 + i }, 3000, { count = 20 }) end
  JOB(501, "Errand", { 53, 52 }, nil, 100, { back = { 62, 52 } })
  JOB(502, "Worth It", { 62, 52 }, { 64, 52 }, 6000, { after = 501 })
  function HAS(r, q) return (r.stops["p" .. q] or r.stops["o" .. q] or r.stops["t" .. q]) ~= nil end
  function WHY(r, q) for _, e in ipairs(r.verdicts and r.verdicts.list or {}) do if e.q == q then return e.why end end return false end
`;

test('an errand worth little goes in for the follow-up it opens, and not without one; a plan again keeps both', () => {
  const out = json(`
    local a = {}
    local r = PLAN(true)
    a.both, a.line = { HAS(r, 501), HAS(r, 502) }, LINE(r)
    r = PLAN(true)
    a.again = LINE(r)
    QUESTS[502].requiredLevel = 60
    ns.Core:CharData().route = nil
    r = PLAN(true)
    a.alone, a.why = { HAS(r, 501), HAS(r, 502) }, WHY(r, 501)
    RESULT = ns.Json.Encode(a)`, CAMPS);
  assert.deepEqual(out.both, [true, true], out.line);
  assert.ok(out.line.indexOf('t501') < out.line.indexOf('p502'), out.line);
  assert.equal(out.again, out.line);
  assert.deepEqual(out.alone, [false, false]);
  assert.equal(out.why, 'bar');
});

test('a plan kept: an errand worth little by now stays for what it opens; when that is worth little too, both go, weighed together', () => {
  const run = (after) => json(`
    ns.Route.PLAN_MARGIN = 100 -- (the kept plan)
    XPS[501][2] = 3000
    local r = PLAN(true)
    local a = { first = { HAS(r, 501), HAS(r, 502) } }
    XPS[501][2], XPS[502][2] = 60, ${after}
    r = PLAN(true)
    a.kept, a.why, a.error = { HAS(r, 501), HAS(r, 502) }, { WHY(r, 501), WHY(r, 502) }, ns.Route.lastError or false
    RESULT = ns.Json.Encode(a)`, CAMPS);
  const worth = run(6000);
  assert.deepEqual([worth.first, worth.kept, worth.error], [[true, true], [true, true], false]);
  const poor = run(60);
  assert.deepEqual([poor.first, poor.kept, poor.why], [[true, true], [false, false], ['bar', 'bar']]);
});

test('a full plan: an errand and what it opens make room together for better work; and the errand never does for what it opens', () => {
  const out = json(`
    local R, a = ns.Route, {}
    R.PLAN_MARGIN = 100 -- (the kept plan)
    -- The pair first in the plan, then worth the least of it, the plan full.
    XPS[501][2] = 3000
    a.first = LINE(PLAN(true))
    XPS[501][2], XPS[502][2] = 60, 1700
    for i = 1, 2 do JOB(600 + i, "New " .. i, { 52, 46 + i }, { 55, 46 + i }, 5000, { count = 20 }); IN_LOG(600 + i) end
    R.MAX_STOPS = 23
    local r = PLAN(true)
    a.room = { HAS(r, 501), HAS(r, 502), HAS(r, 601), HAS(r, 602) }
    -- Without them: the errand alone, its plan full; then what it opens, worth the most.
    LOG = {}
    QUESTS[601], QUESTS[602] = nil, nil
    ns.Core:CharData().route = nil
    XPS[501][2], XPS[502][2] = 3000, 9000
    QUESTS[502].requiredLevel = 60
    R.MAX_STOPS = 20
    a.errand = HAS(PLAN(true), 501)
    XPS[501][2] = 60
    QUESTS[502].requiredLevel = 12
    r = PLAN(true)
    a.opens = { HAS(r, 501), HAS(r, 502) }
    RESULT = ns.Json.Encode(a)`, CAMPS);
  assert.match(out.first, /t501 .*t502/);
  assert.deepEqual(out.room, [false, false, true, true]);
  assert.equal(out.errand, true);
  assert.deepEqual(out.opens, [true, true]);
});

test('every order leaves out a follow-up whose opener is not in it before it, nor done: whole, and what only it opens', () => {
  const out = json(`
    local R = ns.Route
    local r = PLAN(true)
    local all, without = R.StopsOf({ steps = r.steps, r = r }), {}
    for _, s in ipairs(all) do if s.q ~= 501 then without[#without + 1] = s end end
    local ctx = R.TimeContext(r.flights, r.speed, r.hearth, r.crossings or {}, r.speedRaw)
    local function left(steps)
      local out = {}
      for _, st in ipairs(steps) do if st.stop and r.stops[st.stop].q > 500 then out[#out + 1] = st.stop end end
      return out
    end
    local steps = {}
    for i, s in ipairs(without) do steps[i] = { kind = s.kind, stop = s.id } end
    local opts = { speed = r.speed, speedRaw = r.speedRaw, crossings = {} }
    local a = { all = left(r.steps), steps = left(R.StepsFor(without, r.at, {}, ctx)), own = left(R.LocalOrder(without, r.at, {}, opts)),
      kept = left(R.KeptOrder(without, steps, r.at, {}, opts)), cut = left((R.CutWhole(steps, r.stops, #steps - 1))) }
    DONE_SET[501] = true
    a.done = left(R.StepsFor(without, r.at, {}, ctx))
    RESULT = ns.Json.Encode(a)`, CAMPS + 'JOB(503, "Last of Three", { 64, 52 }, { 66, 52 }, 6000, { after = 502 })');
  assert.deepEqual([...out.all].sort(), ['o502', 'o503', 'p501', 'p502', 'p503', 't501', 't502', 't503']);
  assert.deepEqual([out.steps, out.own, out.kept, out.cut], [[], [], [], []]);
  assert.deepEqual([...out.done].sort(), ['o502', 'o503', 'p502', 'p503', 't502', 't503']);
});

test('in play: an opener skipped, abandoned or failed takes the follow-up it opens along, and the row says why', () => {
  const run = (act, locale = 'enUS') => json(`
    local r = PLAN(true)
    ${act}
    r = ns.Route:Current()
    local st, i = STEP(r, "p502")
    local row = st and ns.Route:Rows()[i]
    RESULT = ns.Json.Encode({ state = st and st.state or false, why = st and st.goneWhy or false, text = row and (row.gone or ns.RouteUI.RowSub(row)) or "",
      work = STEP(r, "o502") and STEP(r, "o502").state or false })`, CAMPS, { LOCALE: locale });
  const skipped = run('ns.Route:Skip((select(2, STEP(r, "t501"))))');
  assert.deepEqual([skipped.state, skipped.work], ['skipped', 'skipped']);
  assert.match(skipped.text, /the quest that opens it is left out of the route/);
  assert.match(run('ns.Route:Skip((select(2, STEP(r, "t501"))))', 'esES').text, /la misión que la abre queda fuera de la ruta/);
  const ACCEPT = 'ACCEPT(501, "Errand", 15); RUN_FRAMES(200)\n';
  const abandoned = run(ACCEPT + 'ABANDON(501); RUN_FRAMES(600)');
  assert.deepEqual([abandoned.state, abandoned.why, abandoned.work], ['gone', 'openerOut', 'gone']);
  const failed = run(ACCEPT + 'C_QuestLog.IsFailed = function(id) return id == 501 end; FIRE("QUEST_LOG_UPDATE"); RUN_FRAMES(200)');
  assert.deepEqual([failed.state, failed.why], ['gone', 'openerOut']);
  assert.match(failed.text, /the quest that opens it is left out of the route/);
});

test('the AI\'s answer and the steering: a follow-up goes with the opener they leave out', () => {
  const out = json(`
    local R = ns.Route
    local r = PLAN(true)
    local steps, left = {}, {}
    for _, id in ipairs(r.localOrder) do
      if r.stops[id].q == 501 then left[#left + 1] = { stop = id, why = "too far" } else steps[#steps + 1] = { stop = id } end
    end
    local checked, _, out = R.CheckAnswer({ steps = steps, leftOut = left }, r)
    local a = { ids = {}, out = {} }
    for _, st in ipairs(checked) do if st.stop then a.ids[#a.ids + 1] = st.stop end end
    for _, e in ipairs(out) do a.out[#a.out + 1] = e.stop end
    a.steered = {}
    for id in pairs(R.SteerPlan(r, { v = R.STEER_VERSION, avoidQuests = { 501 } })) do a.steered[#a.steered + 1] = id end
    table.sort(a.steered)
    RESULT = ns.Json.Encode(a)`, CAMPS);
  assert.ok(!out.ids.some((id) => /50[12]$/.test(id)), out.ids.join());
  assert.deepEqual([...out.out].sort(), ['o502', 'p501', 'p502', 't501', 't502']);
  assert.deepEqual(out.steered, ['o502', 'p501', 'p502', 't501', 't502']);
});
