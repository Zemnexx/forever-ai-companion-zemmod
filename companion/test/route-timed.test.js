// Quests with a time limit (Route.lua, QuestHelp.TimeLimit): the game counts
// down from the pick-up on. The limit is read from the quest's text, or from a
// short table for one whose text doesn't say. From the pick-up to the hand-in
// a plan takes TIMED_SHARE of it at most, in every order; one that can't be is
// left out, saying why; one in the log goes before all else.
// (Every plan made here is checked for that too: route-game.js, SANITY.)
import test from 'node:test';
import assert from 'node:assert/strict';
import { runLua } from './helpers.js';
import { BOOT, JOBS, ROUTE_FILES, ROUTE_PRELUDE } from './route-game.js';

const json = (script, before = '', globals = {}) =>
  JSON.parse(runLua(JOBS + before + BOOT + 'REAL_RULES()\n' + script, globals, ROUTE_FILES, ROUTE_PRELUDE));

// Camps by the character and to the east, and a timed quest: its giver by the
// character, its work and its hand-in past the camps.
const CAMPS = (text) => `
  for i = 1, 4 do JOB(110 + i, "Camp " .. i, { 52, 47 + i }, { 55, 47 + i }, 3000, { count = 8 }) end
  for i = 1, 3 do JOB(120 + i, "East Camp " .. i, { 60, 47 + i }, { 58, 47 + i }, 3000, { count = 8 }) end
  JOB(700, "Hurry", { 51, 50 }, { 65, 50 }, 6000, { count = 2, text = "${text}", back = { 67, 50 } })
  -- The minutes from its pick-up to its hand-in, by the plan's own time model, and the stops between.
  function RUN(r, q)
    local R = ns.Route
    local ctx = R.TimeContext(r.flights, r.speed, r.hearth, r.crossings or {}, r.speedRaw)
    local seq, m, n, on = R.StopsOf({ steps = r.steps, r = r }), 0, 0, false
    for i, s in ipairs(seq) do
      if on then m = m + R.LegMinutes(ctx, seq[i - 1], s) + s.minutes end
      if on and s.q ~= q then n = n + 1 end
      if s.id == "p" .. q then on = true elseif s.id == "t" .. q then on = false end
    end
    return { r.stops["t" .. q] ~= nil, math.floor(m * 10 + 0.5) / 10, n }
  end
`;

test('the limit is read from the quest\'s text, in minutes; a limit with no length counts as 30; a table for one whose text doesn\'t say', () => {
  const texts = {
    'Kill 6 Mountain Buzzards and return to Daryl the Youngling in the Farstrider Lodge within 15 minutes.': 15,
    'Kill 5 Woodpaw Alphas and return to Hadoken Swiftstrider within one hour.': 60,
    'Bring it to him within an hour.': 60,
    'You have 6 minutes before Kindal decides it is time to retreat and you fail the quest.': 6,
    'Take a Scalding Mornbrew to Durnan Furcutter inside Anvilmar before it gets cold in five minutes!': 5,
    'hurry, you only have 1 hour to find him before the hatchling within the egg dies.': 60,
    'Collect 7 pieces of Living Rot in under 10 minutes.': 10,
    'Bring the Rendered Spores to Apothecary Zamah in Thunder Bluff, before the time limit is up.': 30,
    'Kill 12 Mana Surges in the allowed time limit.': 30,
    'Reach the other Odd Totem at the end of the massive skeleton before time runs out.': 30,
    'Deliver the Eternal Flame to Valanaar before the timer runs out.': 30,
    'Kill the clones that appear several seconds later. When you have slain 50 Polymorph Clones, return.': 0,
    'Kill 10 Bloodtalon Raptors, then speak with Gor\\\'mul.': 0,
  };
  const out = json(`
    local QH, a = ns.QuestHelp, { texts = {} }
    for i, t in ipairs({ ${Object.keys(texts).map((t) => `'${t}'`).join(', ')} }) do a.texts[i] = QH.LimitIn({ t }) or 0 end
    a.table, a.plain, a.read = QH.TimeLimit(812), QH.TimeLimit(111) or 0, QH.TimeLimit(700)
    a.none = QH.LimitIn(nil) or 0
    RESULT = ns.Json.Encode(a)`, CAMPS('Kill 2 Beast 700 within 20 minutes.'));
  assert.deepEqual(out.texts, Object.values(texts));
  assert.deepEqual([out.table, out.plain, out.read, out.none], [45, 0, 20, 0]);
});

test('from its pick-up to its hand-in a plan takes 60% of the limit at most, others only in between while there is time', () => {
  const run = (text) => json(`
    local r = PLAN(true)
    local a = { run = RUN(r, 700), line = LINE(r) }
    r = PLAN(true)
    a.again = RUN(r, 700)
    RESULT = ns.Json.Encode(a)`, CAMPS(text));
  const free = run('Kill 2 Beast 700.');
  assert.equal(free.run[0], true, free.line);
  // (Its work first, then all the camps' on the way back: 37.2 minutes in all, 38.3 with its work after some of them.)
  assert.ok(free.run[1] > 6 && free.run[2] > 6, `no limit: worked on the way ${free.run}`);
  // (Hours: no plan is that long.)
  assert.deepEqual(run('Kill 2 Beast 700. You have 5 hours to complete this task.').run, free.run);
  const some = run('Kill 2 Beast 700 within 10 minutes.');
  assert.ok(some.run[0] && some.run[1] <= 6 && some.run[2] > 0, `${some.run} ${some.line}`);
  assert.deepEqual(some.again, some.run);
  const tight = run('Kill 2 Beast 700 within 6 minutes.');
  assert.ok(tight.run[0] && tight.run[1] <= 3.6 && tight.run[2] === 0, `${tight.run} ${tight.line}`);
});

test('one that can\'t be done in that time is left out, saying why, in both languages', () => {
  const run = (locale) => json(`
    local r = PLAN(true)
    local a = { run = RUN(r, 700), diag = ns.Route:RouteReason(r, 700, 0) }
    for _, e in ipairs(r.verdicts.list) do if e.q == 700 then a.why, a.text = e.why, ns.Route.VerdictText(e) end end
    RESULT = ns.Json.Encode(a)`, CAMPS('Kill 2 Beast 700 within 5 minutes.'), { LOCALE: locale });
  const en = run('enUS');
  assert.equal(en.run[0], false);
  assert.equal(en.why, 'timed');
  assert.match(en.text, /^its time limit of 5 min is too short for the way \(about \d+ min to hand it in\)$/);
  assert.match(en.diag, /^a time limit of 5 min, [\d.]+ min to its hand-in; a plan takes 60% of a limit at most$/);
  assert.match(run('esES').text, /^su límite de tiempo de 5 min no alcanza para el camino \(unos \d+ min hasta entregarla\)$/);
});

test('one in the log goes before all else, in a plan and a re-sort; so does one picked up on the way; its row says its limit', () => {
  const text = 'Kill 2 Beast 700 within 20 minutes.';
  const log = json(`
    IN_LOG(700)
    local r = PLAN(true)
    local a = { line = LINE(r), row = ns.RouteUI.RowSub(ns.Route:Rows()[1]) }
    GO(1413, 0.6, 0.48)
    ns.Route:Resort("test")
    a.sorted = LINE(ns.Route:Current())
    RESULT = ns.Json.Encode(a)`, CAMPS(text));
  assert.match(log.line, /^o700 t700 p/);
  assert.match(log.sorted, /^o700 t700 /);
  assert.match(log.row, /timed: 20 min/);
  const out = json(`
    QUESTS[700].requiredLevel = 60
    local r = PLAN(true)
    local a = { before = LINE(r) }
    QUESTS[700].requiredLevel = 12
    ACCEPT(700, "Hurry", 15)
    RUN_FRAMES(200)
    a.after = LINE(ns.Route:Current())
    RESULT = ns.Json.Encode(a)`, CAMPS(text));
  assert.ok(!out.before.includes('700'), out.before);
  assert.match(out.after, /^o700 t700 p/);
});

test('whatever order comes, the time is kept: the AI\'s with others in between, the last plan\'s, one with its work first in the log', () => {
  const out = json(`
    local R = ns.Route
    local r = PLAN(true)
    local ctx = R.TimeContext(r.flights, r.speed, r.hearth, r.crossings or {}, r.speedRaw)
    local all = R.StopsOf({ steps = r.steps, r = r })
    -- Its pick-up first, its work in the middle, its hand-in last.
    local mixed, own = {}, {}
    for _, s in ipairs(all) do if s.q == 700 then own[s.kind] = s else mixed[#mixed + 1] = s end end
    table.insert(mixed, 1, own.pickup)
    table.insert(mixed, 10, own.objective)
    mixed[#mixed + 1] = own.turnin
    local steps = {}
    for i, s in ipairs(mixed) do steps[i] = { kind = s.kind, stop = s.id } end
    local function run(st) return RUN({ steps = st, stops = r.stops, flights = r.flights, speed = r.speed, speedRaw = r.speedRaw, crossings = r.crossings }, 700) end
    local opts = { speed = r.speed, speedRaw = r.speedRaw, crossings = {} }
    local a = { mixed = run(steps), steps = run(R.StepsFor(mixed, r.at, {}, ctx)), broken = R.TimeBroken(mixed, ctx) or 0 }
    a.kept = R.KeptOrder(all, steps, r.at, {}, opts) == nil
    a.own = run(R.LocalOrder(mixed, r.at, {}, opts))
    -- In the log: its work and hand-in come to the front.
    local late = {}
    for _, s in ipairs(mixed) do if s ~= own.pickup then late[#late + 1] = s end end
    a.log = {}
    for i, st in ipairs(R.StepsFor(late, r.at, {}, ctx)) do if i <= 2 then a.log[i] = st.stop end end
    RESULT = ns.Json.Encode(a)`, CAMPS('Kill 2 Beast 700 within 20 minutes.'));
  assert.ok(out.mixed[1] > 12 && out.broken === 700, JSON.stringify(out));
  assert.ok(out.steps[0] && out.steps[1] <= 12, `${out.steps}`);
  assert.equal(out.kept, true, 'the last order does not hold: the local one is used');
  assert.ok(out.own[0] && out.own[1] <= 12, `${out.own}`);
  assert.deepEqual(out.log, ['o700', 't700']);
});

test('a look on the way: a timed quest joins with its time kept, or is refused for it', () => {
  const run = (minutes) => json(`
    QUESTS[700].requiredLevel = 60
    local r = PLAN(true)
    r.looks = { added = {}, refused = {} }
    ns.Route:AddLooked(r, { { id = 700, name = "Hurry", level = 15, giver = "Giver 700", at = { zone = "The Barrens", x = 51, y = 50 } } })
    r = ns.Route:Current()
    RESULT = ns.Json.Encode({ run = RUN(r, 700), refused = r.looks.refused[1] or "" })`, CAMPS(`Kill 2 Beast 700 within ${minutes} minutes.`));
  const long = run(20);
  assert.ok(long.run[0] && long.run[1] <= 12, JSON.stringify(long));
  const short = run(5);
  assert.equal(short.run[0], false);
  assert.match(short.refused, /^p700 Hurry: a time limit of 5 min, too short for the way$/);
});
