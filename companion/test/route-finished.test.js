// Finished quests of the log and the plan's bar (Route.lua: Route.FinishedIn,
// Route.Select's newRate and barOf, Route.PlanBar). All they need is handing
// in, so they lift what a plan earns per minute, and with it the bar a new
// quest has to pass: the owner's plan of 2026-12-28 left out a quest right
// beside the way worth 163 XP a minute, its bar 170 with eight hand-ins,
// though the rest of its work earned about 145. So past its least the bar of
// a plan that holds some is no higher than what its new work earns; the lower
// bars stay the same part of that, a far trip still has to beat all the plan
// earns, and without any nothing changes.
// Each zone map is 4000 yd across: one map unit is 40 yd.
import test from 'node:test';
import assert from 'node:assert/strict';
import { runLua } from './helpers.js';
import { BOOT, JOBS, ROUTE_FILES, ROUTE_PRELUDE } from './route-game.js';

// Route.Select on stops made by hand, as in route-verdicts.test.js: from
// (50, 50) in Ashenvale. QS: a quest of the log to do; FIN: one to hand in.
// SEL: the quests kept, the verdicts of the others, in the view and /ia datos,
// and those left to expire (o.last: a quest about to lose its value).
const SEL = `
  LEVEL = 53
  local P = ns.Route.Place
  local here = P(1440, 50, 50)
  local function add(list, kind, id, map, x, y, xp, minutes, extra)
    local s = P(map, x, y)
    s.id, s.kind, s.q, s.title, s.lvl, s.rel, s.xp, s.minutes = kind:sub(1, 1) .. id, kind, id, "Q" .. id, LEVEL, 0, xp, minutes
    for k, v in pairs(extra or {}) do s[k] = v end
    list[#list + 1] = s
  end
  function QS(list, id, map, x, y, xp, minutes, group)
    add(list, "objective", id, map, x, y, xp, minutes, { group = group })
    add(list, "turnin", id, map, x, y, xp, 0.5, { afterObjective = true, group = group })
  end
  function FIN(list, id, map, x, y, xp) add(list, "turnin", id, map, x, y, xp, 0.5, { complete = true }) end
  function SEL(build, o)
    local list = {}
    build(list)
    local kept, _, info = ns.Route.Select(list, here, { level = LEVEL, minMinutes = o.min or 10, horizon = 180, prev = o.prev,
      lastChance = o.last and { level = LEVEL, q = { [o.last] = { why = "green" } } } or nil })
    local q, seen, out = {}, {}, { diag = {}, view = {}, es = {} }
    for _, s in ipairs(kept) do if not seen[s.q] then seen[s.q] = true; q[#q + 1] = s.q end end
    table.sort(q)
    out.q, out.expire = q, {}
    for i, e in ipairs(info.lastChance and info.lastChance.left or {}) do out.expire[i] = e.q end
    for _, e in ipairs(info.verdicts and info.verdicts.list or {}) do
      out.diag["q" .. e.q], out.view["q" .. e.q], out.es["q" .. e.q] = ns.Route.VerdictDiag(e), ns.Route.VerdictText(e), ns.Route.VerdictText(e, ns.Locales.es)
    end
    return out
  end
`;
// (A quest is weighed by itself beside the first two: a hub is weighed two at a time.)
const sel = (build, opts = '{}', before = '') => JSON.parse(runLua(BOOT + 'LONE_RULE_ON()\nns.Route.BATCH_MAX, ns.Route.PREFIX_MAX = 2, 2\n' + SEL
  + before + `RESULT = ns.Json.Encode(SEL(function(list) ${build} end, ${opts}))`, {}, ROUTE_FILES, ROUTE_PRELUDE));

// A hub 1,200 yd off: two quests of 2,000 in 10.5 minutes each, about 165 XP
// a minute with the ride there. Three finished ones by the character, 6,000 in 1.5.
const HUB = 'QS(list, 1, 1440, 80, 50, 2000, 10); QS(list, 2, 1440, 81, 50, 2000, 10); ';
const DONE = 'for i = 11, 13 do FIN(list, i, 1440, 50.5, 50, 2000) end ';
const AND = (xp3, xp4 = 1000) => `QS(list, 3, 1440, 82, 50, ${xp3}, 10); QS(list, 4, 1440, 83, 50, ${xp4}, 10)`;

test('past the least the bar is no higher than what the plan\'s new work earns: with finished quests to hand in the same new ones go in as without them, and the reason names it; without any the bar is what it was', () => {
  const none = sel(HUB + AND(1850)), some = sel(DONE + HUB + AND(1850));
  assert.deepEqual(none.q, [1, 2, 3]);
  assert.deepEqual(some.q, [1, 2, 3, 11, 12, 13], some.diag.q3);
  assert.match(none.diag.q4, /^\d+ xp\/min with the rides, bar 125 \(75% of the plan's rate\)$/);
  assert.match(none.view.q4, /^\d+ XP\/min with the rides, well under the rest of the plan \(its bar: 125\)$/);
  assert.match(some.diag.q4, /^\d+ xp\/min with the rides, bar 16\d \(what the plan's new work earns\)$/);
  assert.match(some.view.q4, /^\d+ XP\/min with the rides, less than the plan's new work \(16\d\)$/);
  assert.match(some.es.q4, /^\d+ PX\/min con los viajes, menos que el trabajo nuevo del plan \(16\d\)$/);
});

test('it is the new work of the plan as it grows: a finished quest it comes past later is left out of it too, and what little new work there is counts over the least', () => {
  // (Report 14, 1,500 for 3.6 minutes from the hub, goes in after it: with it the new work would seem to earn 204.)
  assert.deepEqual(sel(DONE + HUB + 'FIN(list, 14, 1440, 98, 50, 1500); ' + AND(1850)).q, [1, 2, 3, 11, 12, 13, 14]);
  // (One new quest of 600 in 2 minutes, and hand-ins past the least of 7: 86 a minute, not 220.)
  assert.deepEqual(sel(DONE + 'FIN(list, 14, 1440, 20, 50, 2000); QS(list, 1, 1440, 51, 50, 600, 2); QS(list, 2, 1440, 52, 50, 800, 5)', '{ min = 7 }').q,
    [1, 2, 11, 12, 13, 14]);
});

test('the last plan\'s quests keep their place by the same part of it as before: one a fresh plan would not take stays, a poor one goes, and then the next by what is left', () => {
  const prev = (ranks) => `{ prev = { onWay = true, rank = { [1] = 1, [2] = 1, [3] = ${ranks}, [4] = ${ranks} } } }`;
  const fresh = sel(DONE + HUB + AND(1500)), kept = sel(DONE + HUB + AND(1500), prev(1));
  assert.deepEqual(fresh.q, [1, 2, 11, 12, 13]);
  assert.deepEqual(kept.q, [1, 2, 3, 11, 12, 13], JSON.stringify(kept.diag));
  assert.match(kept.view.q4, /^\d+ XP\/min with the rides, too little to keep it from the last plan \(its bar: 10\d\)$/);
  const both = sel(DONE + HUB + AND(400, 1120), prev(1));
  assert.deepEqual(both.q, [1, 2, 11, 12, 13], JSON.stringify(both.diag));
  // Two that share their work: each by it too, not the group for the better one's sake.
  const group = (xp) => sel(DONE + HUB + `QS(list, 3, 1440, 82, 50, 2400, 10, "G1"); QS(list, 4, 1440, 83, 50, ${xp}, 10, "G1")`, prev(2)).q;
  assert.deepEqual([group(1400), group(1200)], [[1, 2, 3, 4, 11, 12, 13], [1, 2, 3, 11, 12, 13]]);
});

test('a quest about to lose its value: its lower bar falls with it, in the last plan as well, and so does the one for what is left to expire', () => {
  const last = '{ last = 3 }', prev = 'prev = { onWay = true, rank = { [1] = 1, [2] = 1, [3] = 1, [4] = 1 } }';
  assert.deepEqual([sel(DONE + HUB + AND(1300)).q, sel(DONE + HUB + AND(1300), last).q], [[1, 2, 11, 12, 13], [1, 2, 3, 11, 12, 13]]);
  assert.deepEqual([sel(DONE + HUB + AND(1100), `{ ${prev} }`).q, sel(DONE + HUB + AND(1100), `{ last = 3, ${prev} }`).q],
    [[1, 2, 11, 12, 13], [1, 2, 3, 11, 12, 13]]);
  const far = (xp) => sel(DONE + HUB + `QS(list, 5, 1413, 50, 50, ${xp}, 5)`, '{ last = 5 }');
  assert.deepEqual([far(3500).q, far(3500).expire, far(3000).expire], [[1, 2, 11, 12, 13], [5], []]);
});

test('under the least nothing changes: a far hand-in needs 75% of the plan\'s rate, finished quests and all', () => {
  const out = sel(DONE + 'QS(list, 1, 1440, 51, 50, 2000, 10); FIN(list, 20, 1413, 50, 50, 2000)', '{ min = 45 }');
  assert.deepEqual(out.q, [1, 11, 12, 13]);
  assert.match(out.diag.q20, /^\d+ xp\/min with the rides, bar 133 \(75% of the plan's rate\)$/);
});

test('a far trip at a low level still needs the plan\'s whole rate, finished quests and all: one worth more than the new work but less than that stays out, for the reason it always had; one that beats it goes', () => {
  const trip = (xp, done = DONE) => sel(`${done}${HUB}QS(list, 5, 1413, 50, 50, ${xp}, 5); QS(list, 6, 1413, 51, 50, ${xp}, 5)`, '{}', 'LEVEL = 15\n');
  const between = trip(3500);
  assert.deepEqual(between.q, [1, 2, 11, 12, 13]);
  assert.match(between.diag.q5, /^a trip of \d+ min that would slow the plan down \(20\d xp\/min with the rides, the plan's 38\d\); 2 quests together$/);
  assert.match(between.view.q5, /^a trip of \d+ min that would slow the plan down: 20\d XP\/min with the rides, the plan's 38\d$/);
  // (The new work by itself earns about 165: with no finished ones the same trip goes.)
  assert.deepEqual(trip(3500, '').q, [1, 2, 5, 6]);
  assert.deepEqual(trip(7000).q, [1, 2, 5, 6, 11, 12, 13]);
  // Two that share their work there: together by that rate, each by the bar of any quest (about 165, not 290).
  const shared = sel(`${DONE}${HUB}QS(list, 5, 1413, 50, 50, 14000, 5, "G1"); QS(list, 6, 1413, 51, 50, 1000, 5, "G1")`, '{}', 'LEVEL = 15\n');
  assert.deepEqual(shared.q, [1, 2, 5, 6, 11, 12, 13], JSON.stringify(shared.diag));
});

// The Barrens: in the log, two quests to do 1,200 yd east of the camp, and three finished ones to hand in
// there. "Beside" is picked up by that work; "Close" by the character, its work far from the rest.
const LOGGED = (xp) => `
  for i = 1, 2 do JOB(110 + i, "East " .. i, { 50, 50 }, { 80, 49 + i }, 2000, { count = 15 }); IN_LOG(110 + i) end
  for i = 1, 3 do JOB(120 + i, "Done " .. i, { 50, 50.5 }, { 60, 60 }, 2000); IN_LOG(120 + i); COMPLETE[120 + i] = true end
  JOB(131, "Beside", { 78, 50 }, { 80, 52 }, ${xp}, { count = 15 })
  JOB(132, "Close", { 50, 49 }, { 45, 80 }, 1500, { count = 15 })
`;
const plan = (xp, script, before = '') => JSON.parse(runLua(JOBS + LOGGED(xp) + before + BOOT + `
  REAL_RULES()
  local R, a = ns.Route, {}
  R.PLAN_MIN_MINUTES = 10
  local function HAS(q) local r = R:Current() return r.stops["p" .. q] ~= nil end
  ${script}
  RESULT = ns.Json.Encode(a)`, {}, ROUTE_FILES, ROUTE_PRELUDE));

test('planned again, a quest beside the rest of the work stays, and the plan keeps what its new work earns', () => {
  const out = plan(1500, `
    STAY_OFF()
    local r = PLAN(true)
    a.first, a.work, a.bar, a.xp, a.minutes = HAS(131), r.newWork, R.PlanBar(r), r.xp, r.minutes
    a.close = R:RouteReason(r, 132, 0)
    a.used = R:Diagnostics().horizonUsed
    r = PLAN(true)
    a.again = HAS(131)`);
  assert.deepEqual([out.first, out.again], [true, true]);
  // (Its three hand-ins, 6,000 in about 1.5 minutes, aside.)
  assert.ok(Math.abs(out.work - (out.xp - 6000) / (out.minutes - 1.6)) < 8, JSON.stringify(out));
  assert.equal(out.bar, out.work);
  assert.match(out.close, /^giver \d+ yd away, but its work isn't worth the time: \d+ xp\/min against the bar of \d+ \(100% of the plan's new work\)$/);
  assert.match(out.used, /, its new work 2\d\d xp\/min, speed /);
});

test('a look on the way: the same bar, and as before for a route with none, one under its least or one saved before', () => {
  const run = (xp) => plan(xp, `
    PLAN(true)
    a.before = HAS(131)
    QUESTS[131].requiredLevel = 1
    GO(1413, 0.78, 0.505)
    RUN_FRAMES(400)
    a.joined, a.refused = HAS(131), R:Diagnostics().looksRefused or false
    local r = { xp = 10000, minutes = 50, minMinutes = 45, newWork = 90 }
    a.bars = { R.PlanBar(r), R.PlanBar(r, { last = true }) }
    r.newWork = nil
    a.old = { R.PlanBar(r), R.PlanBar(r, { last = true }) }
    r.newWork, r.minutes = 90, 40
    a.short = { R.PlanBar(r), R.PlanBar(r, { grind = 15 }) }`, 'QUESTS[131].requiredLevel = 60\n');
  const good = run(2000), poor = run(1200);
  assert.deepEqual([good.before, good.joined], [false, true], String(good.refused));
  assert.equal(poor.joined, false);
  assert.match(poor.refused, /^p131 Beside: 16\d xp\/min over [\d.]+ min, bar 199$/);
  const near = (list, want) => list.forEach((x, i) => assert.ok(Math.abs(x - want[i]) < 0.01, `${list} not ${want}`));
  near(good.bars, [90, 60]);
  near(good.old, [150, 100]);
  near(good.short, [0, 0.75 * 10000 / 45]);
});

test('picked up by hand, hours of killing for an item go in by that bar too; as before with none, or under the plan\'s least', () => {
  const run = (as) => plan(1500, `
    -- (Its work: 20 minutes of kills for an item that seldom drops.)
    local stops = R.LogQuestStops
    function R:LogQuestStops(...)
      local list, out, info = stops(self, ...)
      for _, s in ipairs(list) do if s.kind == "objective" then s.grind = 20 end end
      return list, out, info
    end
    local r = PLAN(true)
    ${as}
    QUESTS[133].requiredLevel = 1
    ACCEPT(133, "Errand", 15)
    a.joined = r.stops.o133 ~= nil`, 'JOB(133, "Errand", { 50, 49 }, { 80, 49 }, 1500, { count = 15 })\nQUESTS[133].requiredLevel = 60\n').joined;
  // (Worth about 220 a minute: the new work earns 200, 75% of the plan's rate is 300.)
  assert.deepEqual([run(''), run('r.newWork = nil'), run('r.minMinutes = 60')], [true, false, false]);
});
