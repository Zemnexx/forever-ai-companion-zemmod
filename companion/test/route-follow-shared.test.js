// A quest opened by a hand-in the player has ready, that needs the same
// creatures as another quest of the plan, shares its work like any other
// (Route.FindGroups' opts.ready): hand in, pick up, then the work of both,
// once. Only the first link of a chain, and only when its opener is complete
// in the log and the plan hands it in anyway. Hand in first may be a ride the
// other way, so Route:NewPlan plans both ways and uses the better one.
import test from 'node:test';
import assert from 'node:assert/strict';
import { runLua } from './helpers.js';
import { checkPlan } from '../src/route.js';
import { BOOT, JOBS, ROUTE_FILES, ROUTE_PRELUDE } from './route-game.js';

// Report (201) is complete, handed in 6 units south of the character; that
// opens Path (202), there, for the creatures of Skins (203), 10 units east.
// SEEN(r): a plan as { its order, its minutes, each quest's work, the stops
// of its groups }.
const SEEN = `
  function SEEN(r)
    local o = { line = LINE(r), minutes = r.minutes, rate = r.xpPerHour, work = {}, group = {}, err = ns.Route.lastError or false }
    for id, s in pairs(r.stops) do
      if s.kind == "objective" then o.work[id] = math.floor(s.minutes + 0.5) end
      if s.group then o.group[#o.group + 1] = id end
    end
    table.sort(o.group)
    o.group = table.concat(o.group, " ")
    return o
  end
  function CLASS(id) QUESTS[id].requiredClasses, QUESTS[id].zoneOrSort = 2, -141 end
`;
const world = ({ work = 'nil', path = 2000, back = '{ 50, 56 }', more = '' } = {}) => `${SEEN}
  JOB(201, "Report", { 48, 50 }, ${work}, 1500, { back = ${back} })
  JOB(202, "Path", ${back}, { 60, 56 }, ${path}, { after = 201, same = 203, count = 20 ${more} })
  JOB(203, "Skins", { 50.5, 50 }, { 60, 56 }, 2000, { count = 20 })
`;
const READY = 'IN_LOG(201) COMPLETE[201] = true IN_LOG(203) ';
const json = (script, before = world() + READY) => JSON.parse(runLua(JOBS + before + BOOT + 'REAL_RULES() STAY_OFF()\n' + script, {}, ROUTE_FILES, ROUTE_PRELUDE));
const planned = (before, script = '') => json(`${script} RESULT = ns.Json.Encode(SEEN(PLAN(true)))`, before);

test('hand in, pick up, then the work both need, once', () => {
  const both = planned();
  assert.deepEqual([both.line, both.group, both.err], ['t201 p202 o203 o202 t202 t203', 'o202 o203 p202', false]);
  assert.deepEqual(both.work, { o202: 0, o203: 8 }, 'the kills count for both');
  // The other one still to be picked up: before the work too.
  const pick = planned(world() + 'IN_LOG(201) COMPLETE[201] = true');
  assert.deepEqual([pick.line, pick.group], ['p203 t201 p202 o203 o202 t202 t203', 'o202 o203 p202 p203']);
  assert.deepEqual(pick.work, { o202: 0, o203: 8 });
  // Its stops say what they are, as those of a follow-up planned alone do.
  const marks = json(`
    local r, a = PLAN(true), {}
    for _, id in ipairs({ "p202", "o202", "t202" }) do
      local s = r.stops[id]
      a[#a + 1] = { s.predicted or false, s.classQuest or false, s.afterTurnin or false, s.opener or false, s.depth or false }
    end
    RESULT = ns.Json.Encode(a)`, `${world()} CLASS(202) ${READY}`);
  assert.deepEqual(marks, [[true, true, 't201', 201, 1], [true, true, false, false, false], [true, true, false, false, false]]);
});

test('only for a hand-in that is ready, and only the first link of the chain', () => {
  const alone = { o202: 8, o203: 8 };
  // Its opener still to do, in the log or to pick up.
  const todo = planned(world({ work: '{ 46, 50 }' }) + 'IN_LOG(201) IN_LOG(203)');
  assert.deepEqual([todo.group, todo.work], ['', { o201: 4, ...alone }]);
  const pick = planned(world() + 'IN_LOG(203)');
  assert.deepEqual([pick.group, pick.work], ['', alone]);
  // The third link shares the same creatures too: it opens only after the second.
  const chain = planned(`${world()} JOB(204, "Third", { 50, 56 }, { 60, 56 }, 2000, { after = 202, same = 203, count = 20 }) ${READY}`);
  assert.equal(chain.group, 'o202 o203 p202');
  assert.equal(chain.work.o204, 8);
  assert.match(chain.line, /^t201 p202 o203 o202 t202 .*p204 .*o204 .*t204/);
  // Nor one that another quest opens, not done yet.
  const other = planned(`${world()} JOB(205, "Errand", { 50, 52 }, nil, 1500, { back = { 50, 53 } })
    JOB(206, "After It", { 50, 53 }, { 60, 56 }, 2000, { after = 205, same = 203, count = 20 }) ${READY}`);
  assert.deepEqual([other.group, other.work.o206], ['o202 o203 p202', 8], other.line);
  // (The second way is planned only when there is work to share: Route.Select's runs.)
  const runs = (before) => json(`
    local n, select = 0, ns.Route.Select
    ns.Route.Select = function(...) n = n + 1 return select(...) end
    PLAN(true)
    RESULT = ns.Json.Encode(n)`, before);
  assert.deepEqual([runs(world() + READY), runs(world() + 'QUESTS[203] = nil IN_LOG(201) COMPLETE[201] = true'), runs(world() + 'IN_LOG(203)')], [3, 2, 2]);
});

test('the opener\'s hand-in not in the plan, or its follow-up not to be had: the quest in the log is planned by itself, with all its work', () => {
  // Handed in at the far corner of the zone, for next to nothing: four camps by the character instead.
  const far = planned(`${world({ back: '{ 2, 98 }' })} XPS[201][2] = 10
    for i = 1, 4 do JOB(110 + i, "Camp " .. i, { 60, 57 + i }, { 63, 57 + i }, 3000, { count = 20 }) end ${READY}`);
  assert.doesNotMatch(far.line, /[pot]20[12]\b/);
  assert.match(far.line, /o203 .*t203/);
  assert.equal(far.work.o203, 8);
  const alone = ['t201 o203 t203', { o203: 8 }];
  const gone = json(`
    local a, r = {}, PLAN(true)
    local _, i = STEP(r, "p202")
    ns.Route:Skip(i)
    a.now, a.skipped = SEEN(r), SEEN(PLAN(true))
    RESULT = ns.Json.Encode(a)`);
  assert.equal(gone.now.line, 't201 o203 t203', 'skipped in the route: the work no longer waits for it');
  assert.deepEqual([gone.skipped.line, gone.skipped.work], alone);
  // Above the level limit; an elite quest.
  for (const out of ['QUESTS[202].questLevel, XPS[202][1] = 25, 25', 'TAGS[202] = { tagID = 1 }']) {
    const p = planned(world() + READY + out);
    assert.deepEqual([p.line, p.work], alone, out);
  }
});

// Path's and Report's place 28 units west, by five camps; the character by the work of Skins.
const other = (path, more = '') => `${SEEN}
  POS = { 0.58, 0.54 }
  JOB(201, "Report", { 48, 50 }, nil, 1500, { back = { 30, 56 } })
  JOB(202, "Path", { 30, 56 }, { 60, 56 }, ${path}, { after = 201, same = 203, count = 20 })
  JOB(203, "Skins", { 60, 54 }, { 60, 56 }, 3000, { count = 20 })
  for i = 1, 5 do JOB(110 + i, "Camp " .. i, { 30, 57 + i }, { 33, 57 + i }, 3000, { count = 20 }) end ${more} ${READY}`;

test('a ride the other way first: worth it or not, the better of the two ways', () => {
  const poor = planned(other(1100));
  assert.match(poor.line, /^o203 t203 t201 p111 /, 'the work here, then west for good');
  assert.doesNotMatch(poor.line, /p202/);
  const good = planned(other(3000));
  assert.match(good.line, /^t201 p202 .*o203 o202 /);
  assert.equal(good.work.o202, 0);
  // (Both were planned each time: the way with it is used while it is not EXCHANGE_GAIN worse.)
  const forced = planned(other(1100), 'ns.Route.EXCHANGE_GAIN = 0.5');
  assert.match(forced.line, /^t201 p202 /);
  assert.ok(forced.rate < poor.rate * 0.99, `${forced.rate} against ${poor.rate}`);
  // Path a class quest: the way with it, though the plan gives up to 5% less; what that costs is said and counts.
  const own = json(`
    local a, r = {}, PLAN(true)
    a.seen, a.class, a.taken = SEEN(r), ns.Route:Diagnostics().classQuests, r.classRule.taken
    r = PLAN(true)
    a.again, a.takenAgain, a.classAgain = SEEN(r), r.classRule.taken, ns.Route:Diagnostics().classQuests
    RESULT = ns.Json.Encode(a)`, other(1300, 'CLASS(202)'));
  const any = planned(other(1300));
  assert.match(any.line, /^o203 t203 t201 p111 /);
  assert.match(own.seen.line, /^t201 p202 .*o203 o202 /);
  assert.ok(own.seen.rate < any.rate * 0.99 && own.seen.rate >= any.rate * 0.95, `${own.seen.rate} against ${any.rate}`);
  assert.deepEqual([own.taken, own.takenAgain, own.again.line], [[202], [202], own.seen.line], own.classAgain);
  assert.match(own.class, /202 Path \(for less than its bar\); they take 4\.\d% off its experience an hour, 5% at most;/);
  assert.match(planned(other(1100, 'CLASS(202)')).line, /^o203 t203 t201 /, 'more than 5%');
});

test('one 5% for the class quests of both ways: what a follow-up\'s way costs leaves less for the others', () => {
  const run = (xp) => json(`
    local r = PLAN(true)
    RESULT = ns.Json.Encode({ line = LINE(r), class = ns.Route:Diagnostics().classQuests, taken = r.classRule.taken })`,
  other(1300, `CLASS(202) JOB(700, "Divine Errand", { 31, 64 }, { 32, 65 }, ${xp}, { count = 5 }) CLASS(700)`));
  // (By itself it would take 5.2%.)
  const poor = run(100);
  assert.deepEqual(poor.taken, [202], poor.class);
  assert.match(poor.class, /they take 4\.\d% off .*; left out: 700 Divine Errand: it would take 8\.\d% off/);
  // It goes in the plan without that ride, for 4.6%: with the ride too it would be 7%.
  const better = run(300);
  assert.deepEqual(better.taken, [700], better.class);
  assert.doesNotMatch(better.line, /p202/);
});

test('the way with the follow-up lacks a class quest the other has: only a better one is used, not one about as good', () => {
  const run = (more) => json(`
    local r = PLAN(true)
    RESULT = ns.Json.Encode({ line = LINE(r), rate = r.xpPerHour, class = ns.Route:Diagnostics().classQuests, taken = r.classRule and r.classRule.taken or {} })`,
  other(1900, more));
  // (700 takes 4.9% off the plan without the ride, more than 5% off the one with it.)
  const [any, own] = [run(''), run('JOB(700, "Divine Errand", { 31, 64 }, { 32, 65 }, 400, { count = 7 }) CLASS(700)')];
  assert.deepEqual(own.taken, [700], own.class);
  assert.doesNotMatch(own.line, /p202/);
  // (The 5% is by the time model Route.Select plans with; by the order walked it is a little more here.)
  assert.ok(own.rate >= any.rate * 0.94, `${own.rate} against ${any.rate}`);
});

// Class quests: Report's taker is out of the way west, where ten camps are,
// the work of Path back east by the character, and a third opens after it.
const CHAIN = `${SEEN}
  POS = { 0.70, 0.54 }
  JOB(201, "Report", { 60, 50 }, nil, 200, { back = { 44, 39 } })
  JOB(202, "Path", { 44, 39 }, { 72, 56 }, 600, { after = 201, same = 203, count = 20 })
  JOB(203, "Skins", { 72, 54 }, { 72, 56 }, 3300, { count = 20 })
  JOB(204, "Third", { 44, 39 }, nil, 600, { after = 202, back = { 36, 51 } })
  for i, c in ipairs({ { 30, 41, 35, 44, 3200, 20 }, { 31, 61, 35, 64, 3000, 23 }, { 24, 45, 26, 48, 2800, 12 }, { 21, 66, 24, 68, 3200, 13 },
    { 16, 45, 17, 47, 3400, 23 }, { 18, 79, 22, 81, 2300, 14 }, { 19, 78, 22, 78, 2300, 15 }, { 30, 48, 32, 51, 3000, 23 },
    { 27, 42, 30, 45, 3000, 24 }, { 21, 57, 24, 60, 2500, 15 } }) do
    JOB(110 + i, "Camp " .. i, { c[1], c[2] }, { c[3], c[4] }, c[5], { count = c[6] })
  end
  CLASS(201) CLASS(202) CLASS(204) ${READY}`;

test('a chain of class quests behind a ready hand-in: weighed as the plan stood without them, not by what the other way came to in the end', () => {
  const run = (on) => json(`
    ns.Route:SetOption("classQuests", ${on})
    local r = PLAN(true)
    local a = SEEN(r)
    a.taken, a.class = r.classRule and r.classRule.taken or {}, ns.Route:Diagnostics().classQuests
    RESULT = ns.Json.Encode(a)`, CHAIN);
  const [on, off] = [run(true), run(false)];
  assert.match(on.line, /^t201 p202 o20[23] o20[23] t203 t202 p204 /);
  assert.equal(on.work.o202, 0, 'the kills count for both');
  assert.deepEqual(on.taken, [201, 202, 204], on.class);
  assert.match(on.class, /they take 4\.\d% off its experience an hour, 5% at most; left out: none tried$/);
  assert.doesNotMatch(off.line, /p202/);
  assert.ok(on.rate >= off.rate * 0.95, `${on.rate} against ${off.rate}`);
});

test('a class quest in such a group: worth less than the bar it stays for what the 5% allows, and that is counted; past it, it leaves, and the other is planned alone', () => {
  const camps = 'for i = 1, 5 do JOB(110 + i, "Camp " .. i, { 56, 40 + i * 6 }, { 59, 40 + i * 6 }, 3000, { count = 20 }) end ';
  const run = (back, on = true) => json(`
    ns.Route:SetOption("classQuests", ${on})
    local r = PLAN(true)
    local a = SEEN(r)
    a.class, a.rule = ns.Route:Diagnostics().classQuests, r.classRule or false
    RESULT = ns.Json.Encode(a)`, `${world({ path: 100, more: `, back = { 50, ${back} }` })} CLASS(202) ${camps}${READY}`);
  const plain = run(62, false);
  assert.doesNotMatch(plain.line, /p202/, 'as any quest: worth less than its minutes');
  const near = run(62);
  assert.match(near.line, /^t201 p202 .*o203 o202 .*t202/);
  assert.equal(near.work.o202, 0);
  assert.deepEqual(near.rule.taken, [202]);
  assert.match(near.class, /^on; in the plan: 202 Path \(for less than its bar\); they take [1-4]\.\d% off its experience an hour, 5% at most;/);
  assert.ok(near.rate < plain.rate * 0.99 && near.rate >= plain.rate * 0.95, `${near.rate} against ${plain.rate}`);
  // Handed in at the other end of the zone.
  const far = run(98);
  assert.doesNotMatch(far.line, /p202/);
  assert.deepEqual([far.line, far.rate, far.rule.taken], [plain.line, plain.rate, []]);
  assert.match(far.class, /^on; in the plan: none; left out: 202 Path: it would take \d+(\.\d)?% off the plan's experience an hour, 5% at most$/);
});

// The orders that hold both rules together: the opener's hand-in before the
// pick-up, every pick-up of the group before its work.
const ORDER = 't201 p202 o203 o202 t202 t203';

test('the AI\'s order works the area first and hands the opener in afterwards: the hand-in goes before the pick-up, both before the work, in the addon and in the app', () => {
  const orders = [
    ['o203', 't201', 'p202', 'o202', 't202', 't203'],
    // The pick-up before its opener's hand-in too.
    ['o203', 'p202', 't201', 'o202', 't202', 't203'],
    // Without the opener's hand-in: it is put back, in its place.
    ['o203', 'p202', 'o202', 't202', 't203'],
  ];
  const KIND = { p: 'pickup', o: 'objective', t: 'turnin' };
  const out = json(`
    local r = PLAN(true)
    local a = { payload = ns.Route:Payload(r) }
    for _, line in ipairs({ ${orders.map((o) => `"${o.join(' ')}"`).join(', ')} }) do
      local steps, ids = {}, {}
      for id in line:gmatch("%S+") do steps[#steps + 1] = { kind = r.stops[id].kind, stop = id } end
      local checked, dropped = ns.Route.CheckAnswer({ steps = steps }, r)
      for _, st in ipairs(checked) do ids[#ids + 1] = st.stop end
      a[#a + 1] = { table.concat(ids, " "), dropped["group order repaired"] or 0 }
    end
    RESULT = ns.Json.Encode({ payload = a.payload, checked = { a[1], a[2], a[3] } })`);
  assert.deepEqual(out.checked.map(([line, n]) => [line, n > 0]), Array(3).fill([ORDER, true]));
  orders.forEach((order, i) => {
    const app = checkPlan({ steps: order.map((stop) => ({ kind: KIND[stop[0]], stop })) }, out.payload);
    assert.equal(app.steps.map((s) => s.stop).join(' '), ORDER);
    assert.equal(app.dropped.find((d) => d.why === 'group order repaired').n, out.checked[i][1], 'as many moved as in the addon');
    assert.ok(!app.xpRates?.keptLocal, 'the repaired order itself, not the route\'s own instead');
  });
});

test('sorted again, planned again and picked up on the way: the hand-in and the pick-up stay before the work', () => {
  const out = json(`
    local R, a, r = ns.Route, {}, PLAN(true)
    a.plan = LINE(r)
    -- By the work already.
    GO(1413, 0.60, 0.56)
    R:Resort("elsewhere")
    a.sorted = LINE(r)
    r = PLAN(true)
    a.again = LINE(r)
    -- Handed in and picked up: the work of both, side by side.
    GO(1413, 0.50, 0.56)
    TURN_IN(201)
    ACCEPT(202, "Path", 15)
    a.picked = LINE(r)
    GO(1413, 0.60, 0.56)
    R:Resort("elsewhere")
    a.after = LINE(r)
    a.next = LINE(PLAN(true))
    a.err = R.lastError or false
    RESULT = ns.Json.Encode(a)`);
  for (const x of ['plan', 'sorted', 'again']) assert.match(out[x], /^t201 p202 o20[23] o20[23] t20[23] t20[23]$/, x);
  for (const x of ['picked', 'after', 'next']) assert.match(out[x], /^o20[23] o20[23] t20[23] t20[23]$/, x);
  assert.equal(out.err, false);
});
