// Planning again: the last plan as it stands stays unless a new one is clearly
// better (Route.STAY_MARGIN; Route:NewPlan, Route.Select's opts.stand). Before,
// each click on "Plan again" made another plan, some of them much worse, and
// back again with the next.
// What the player changed counts: a quest accepted or finished joins it, one
// handed in, skipped or no candidate any more leaves it with what it opens;
// other options or notes, and leaving its way, are for a new plan.
// Each zone map is 4000 yd across: one map unit is 40 yd.
import test from 'node:test';
import assert from 'node:assert/strict';
import { runLua } from './helpers.js';
import { BOOT, JOBS, ROUTE_FILES, ROUTE_PRELUDE } from './route-game.js';

// Six camps east of the character (57 minutes, about 19,000 xp an hour), and
// LATER: a seventh, offered once quest 999 is done (OFFER).
const WORLD = `
  for i = 1, 6 do JOB(110 + i, "Camp " .. i, { 52, 48 + i }, { 55, 48 + i }, 3000, { count = 20 }) end
  function LATER(xp) JOB(120, "Later", { 52, 47 }, { 55, 47 }, xp, { count = 20, after = 999 }) end
  function OFFER() DONE_SET[999], DONE[#DONE + 1] = true, 999 end
  -- Done as the route says, up to the step 'id'.
  function FOLLOW(id)
    local r = ns.Route:Current()
    for _, s in ipairs(ns.Route.StopsOf({ steps = r.steps, r = r })) do
      GO(s.map, s.x / 100, s.y / 100, s.zone)
      if s.kind == "pickup" then ACCEPT(s.q, s.title, s.lvl)
      elseif s.kind == "objective" then COMPLETE[s.q] = true; FIRE("QUEST_LOG_UPDATE")
      else TURN_IN(s.q); COMPLETE[s.q] = nil end
      if s.id == id then return end
    end
  end
  -- What the plan notes on its stops.
  function MARKS()
    local r, out = ns.Route:Current(), {}
    for id, s in pairs(r.stops) do
      out[#out + 1] = table.concat({ id, tostring(s.block), tostring(s.value), tostring(s.near), tostring(s.group), tostring(s.minutes) }, " ")
    end
    table.sort(out)
    return table.concat(out, ", ")
  end
  -- A plan, as a test looks at it.
  function MADE(localOnly)
    local r, near, value, block = PLAN(localOnly ~= false), {}, 1e9, 0
    local a = r.again or {}
    for id, s in pairs(r.stops) do
      if s.near then near[#near + 1] = id end
      -- (The least a quest of it is worth, and its last area.)
      value, block = math.min(value, s.value or 0), math.max(block, s.block or 99)
    end
    table.sort(near)
    return { near = near, value = value, block = block, line = LINE(r), minutes = r.minutes, xp = r.xp, rate = r.xpPerHour, stays = ns.Route.Stays(r), last = a.last, new = a.new, why = a.why or "",
      later = r.beyond and r.beyond.later or 0, changed = ns.Route.ChangedText(r) or "", said = ns.Route:SourceText(r), diag = ns.Route:Diagnostics().lastPlan or "", err = ns.Route.lastError or "" }
  end
`;
const json = (script, before = '', globals = {}) => JSON.parse(runLua(JOBS + WORLD + before + BOOT
  + `local R, out = ns.Route, {}\nREAL_RULES()\n${script}\nRESULT = ns.Json.Encode(out)`, globals, ROUTE_FILES, ROUTE_PRELUDE));
const STAYS = { enUS: 'Nothing better found: your plan stays.', esES: 'No hay nada mejor: tu plan se queda.' };

test('a new plan only a little better: the last one stays, step for step, said in the view and the tracker; clearly better: it is the new one, saying what came', () => {
  const run = (xp, locale = 'enUS') => json(`
    for i = 1, 2 do out[i] = MADE() end
    OFFER()
    out[3] = MADE()
    out[4] = R:RouteReason(R:Current(), 120, 0) or ""
    for _, e in ipairs((R:Current().verdicts or { list = {} }).list) do if e.q == 120 then out[4] = { out[4], R.VerdictText(e) } end end
    out[5] = ns.RouteUI:TrackerData().status or ""
    NOW = NOW + ns.RouteUI.STATUS_SECONDS + 1
    out[6] = ns.RouteUI:TrackerData().status or ""`, `LATER(${xp})`, { LOCALE: locale });
  for (const locale of ['enUS', 'esES']) {
    const [first, again, little, why, tracker, later] = run(3700, locale);
    assert.deepEqual([first.stays, first.diag, first.err], [false, '', '']);
    for (const r of [again, little]) {
      assert.deepEqual([r.line, r.minutes, r.xp, r.rate, r.stays, r.changed], [first.line, first.minutes, first.xp, first.rate, true, '']);
      assert.ok(Math.abs(r.value / first.value - 1) < 0.03 && r.block === first.block, `${r.value} ${r.block} after ${first.value} ${first.block}`);
      assert.ok(r.said.endsWith(' · ' + STAYS[locale]), r.said);
    }
    assert.ok(!first.said.includes(STAYS[locale]), first.said);
    assert.ok(little.new > little.last * 1.02 && little.new < little.last * 1.03, little.diag);
    assert.match(little.diag, /^stays: \d+ xp\/h as it stands, the best new plan \d+ \(more than 3% better needed\)$/);
    assert.deepEqual([first.later, little.later], [0, 1], 'one more for later');
    assert.match(why[0], /in the new plan, which was not enough better: the last one stays/);
    assert.equal(why[1], locale === 'esES' ? 'un plan nuevo la tendría, pero no mejora el tuyo lo bastante para cambiarlo'
      : "a new plan would have it, but isn't enough better than yours to change it");
    assert.deepEqual([tracker, later], [STAYS[locale], '']);
  }
  const [first, , better, , tracker] = run(4300);
  assert.ok(better.new > better.last * 1.03, better.diag);
  assert.equal(better.stays, false);
  assert.notEqual(better.line, first.line);
  assert.match(better.line, /p120.*o120.*t120/);
  assert.match(better.diag, /^replaced: /);
  assert.match(better.changed, /^Changed since the last plan: added Later \(.*\)\.$/);
  assert.ok(!better.said.includes(STAYS.enUS), better.said);
  assert.equal(tracker, '');
  // Better than the last plan's quests filled up again, too: against what the last plan gives as it stands.
  const [same, fresh] = json('MADE() R.PLAN_MARGIN = -1 out[1] = MADE() OFFER() out[2] = MADE()', 'LATER(4300)');
  assert.deepEqual([same.stays, same.changed], [true, '']);
  assert.match(fresh.changed, /a better plan: about 19,970 XP\/hour against 18,947;/, fresh.diag);
});

test('the new plan is used as it was made: its stops as it had them, though the last one was weighed since', () => {
  const run = (set) => json(`MADE() OFFER() ${set} out[1], out[2] = MADE(), MARKS()`,
    'for i = 1, 4 do JOB(370 + i, "West " .. i, { 49, 48 + i }, { 46, 48 + i }, 4000, { count = 20, after = 999 }) end');
  const [made, marks] = run('');
  // (Not weighed: another wish.)
  const [other, plain] = run('R:Current().wishes = nil');
  assert.deepEqual([made.stays, made.why, other.why, made.line], [false, '', 'asked', other.line], made.diag);
  assert.equal(marks, plain);
});

test('a quest of the new plan that the last one stays without: a look by its giver may still add it', () => {
  const out = json(`
    MADE()
    OFFER()
    out.made, out.notKept = MADE(), R:Current().notKept or {}
    GO(1413, 0.52, 0.472)
    RUN_FRAMES(400)
    out.line = LINE(R:Current())
    out.again = MADE()`, 'LATER(3700) JOB(340, "Worth Little", { 60, 60 }, { 70, 70 }, 300, { count = 20 })');
  assert.deepEqual([out.made.stays, out.made.line.includes('p120'), out.notKept], [true, false, [340]], out.made.diag);
  assert.equal(out.line, `p120 ${out.made.line.replace('o111', 'o111 o120 t120')}`);
  assert.deepEqual([out.again.stays, out.again.line], [true, out.line], out.again.diag);
  // One that shares the work of a quest of the last plan is left out like any other, and so is a green one on the way.
  for (const job of [`JOB(330, "Same Beasts", { 52, 48 }, nil, 400, { after = 999 })
    QUESTS[330].objectives, QUESTS[330].objectivesText = { { { 50111 } } }, "Kill 10 Beast 111"`,
  'JOB(330, "On The Way", { 52, 50.5 }, { 55, 50.5 }, 900, { count = 3, level = 10, after = 999 })']) {
    const [made, why] = json('MADE() OFFER() out[1], out[2] = MADE(), R:RouteReason(R:Current(), 330, 0) or ""', job);
    assert.deepEqual([made.stays, made.line.includes('330')], [true, false], made.diag);
    assert.match(why, /^in the new plan, which was not enough better: the last one stays/, job);
  }
});

test('shared work counts in it as in any plan: once for those picked up before it began, again for one picked up after', () => {
  const out = json(`
    R.STAY_MARGIN = 1 -- (whatever the new one gives)
    local function work(id) local s = R:Current().stops[id] return { s.minutes, s.group or "alone" } end
    out.first = MADE()
    out.shared = { work("o111"), work("o330") }
    MADE()
    out.same = { work("o111"), work("o330") }
    -- (An order that picks 330 up once the work it shares is done, as the AI's may.)
    local by, steps = {}, {}
    for _, st in ipairs(R:Current().steps) do if st.stop then by[st.stop] = st end end
    for id in ("p111 p112 p113 p114 p115 p116 o111 o112 o113 o114 o115 o116 p330 o330 t330 t111 t112 t113 t114 t115 t116"):gmatch("%S+") do steps[#steps + 1] = by[id] end
    R:Current().steps = steps
    out.late = MADE()
    out.apart = { work("o111"), work("o330") }
    out.groups = R:Diagnostics().groups`, `JOB(330, "Same Beasts", { 52, 48 }, nil, 1500, { same = 111 })
    QUESTS[330].objectives, QUESTS[330].objectivesText = { { { 50111 } } }, "Kill 10 Beast 111"`);
  assert.deepEqual(out.shared, [[8, 'G1'], [0, 'G1']]);
  assert.deepEqual(out.same, out.shared);
  assert.equal(out.late.stays, true);
  assert.deepEqual([out.apart[0], out.apart[1][1]], [[8, 'G1'], 'alone']);
  assert.ok(out.apart[1][0] >= 4, `10 Beasts more: ${out.apart[1][0]} min`);
  assert.ok(out.late.minutes >= out.first.minutes + 4, `${out.late.minutes} after ${out.first.minutes}`);
  assert.match(out.groups[0], /330 left out of the group: 1500 xp for [\d.]+ min, \d+ xp\/min, bar -/);
});

test('played on: what is done leaves it and the rest stays; nearly done, it is over for a new one', () => {
  const out = json(`
    out[1] = MADE()
    FOLLOW("p113")
    out[2] = MADE()
    FOLLOW("o113")
    out[3] = MADE()
    FOLLOW("t114")
    out[4], out[5] = LINE(R:Current()), MADE()`, `
    for i = 1, 4 do JOB(370 + i, "In The Hills " .. i, { 50, 50 + i }, { 53, 50 + i }, 3000, { count = 20, map = 1442 }) end`);
  const [first, begun, half, left, last] = out;
  const rest = (line, id) => line.slice(line.indexOf(id));
  assert.deepEqual([begun.stays, begun.line], [true, rest(first.line, 'p114')], begun.diag);
  assert.deepEqual([half.stays, half.line], [true, rest(first.line, 'o112')], half.diag);
  assert.ok(half.minutes < begun.minutes, `${half.minutes} of ${begun.minutes}`);
  assert.deepEqual([begun.near, half.near], [[], ['t113', 't114', 't115', 't116']], 'the hand-ins ready close by, marked so');
  // Its work to do again (an item lost): back in it.
  const [, again] = json('MADE() FOLLOW("o113") out[1] = LINE(R:Current()) COMPLETE[113] = nil FIRE("QUEST_LOG_UPDATE") out[2] = MADE()');
  assert.deepEqual([again.stays, again.line], [true, rest(first.line, 'o113')], again.diag);
  // Two hand-ins left: over the least a plan is rated over, that is little.
  assert.equal(left, 't116 t115');
  assert.deepEqual([last.stays, last.line.startsWith('t116 t115 p37')], [false, true], `${last.line} ${last.diag}`);
});

test('a quest accepted by hand, one finished since, one ready close by now: each joins the last plan where it costs least when a new one has it, saying so; one no plan takes does not, nor one of the log it left out', () => {
  const world = `
    JOB(330, "By Hand", { 60, 47 }, { 62, 47 }, 2600, { count = 20 })
    JOB(340, "Worth Little", { 60, 60 }, { 70, 70 }, 300, { count = 20 })
    JOB(345, "In The Log", { 60, 48 }, { 62, 48 }, 2400, { count = 20 })
    JOB(346, "Ready Then", { 50, 90 }, { 62, 48 }, 1300, { count = 20 })
    JOB(350, "Finished Since", { 58, 45 }, { 60, 45 }, 900, { count = 20, level = 25 })
    IN_LOG(345) IN_LOG(346) IN_LOG(350)
    COMPLETE[346] = true`;
  const [first, taken, near, finished, again, skipped] = json(`
    -- (No room for more in it, and 350 far above the level limit. LOG_LOSS off: with it a new plan 1% worse that has 345 and
    -- 346 of the log replaces the last one, route-log-first.test.js.)
    R.MAX_STOPS, R.LOG_LOSS = 18, 0
    out[1] = MADE()
    ACCEPT(330, "By Hand", 15)
    ACCEPT(340, "Worth Little", 15)
    R.MAX_STOPS = 55
    out[2] = MADE()
    out[2].why346 = R:RouteReason(R:Current(), 346, 0) or ""
    -- (1,600 yd from 346's hand-in before, 1,280 now.)
    GO(1413, 0.5, 0.58)
    out[3] = MADE()
    -- (Re-sorting off: with it on its hand-in joins at once, before any new plan, route-not-stale.test.js.)
    R:SetOption("resort", false)
    COMPLETE[350] = true
    FIRE("QUEST_LOG_UPDATE")
    R:SetOption("resort", true)
    out[4], out[5] = MADE(), MADE()
    -- Skipped by the player, it is not back for being in the log.
    local _, i = STEP(R:Current(), "o330")
    R:Skip(i)
    out[6] = MADE()`, world);
  assert.ok(!/3[345]\d/.test(first.line), first.line);
  assert.deepEqual([taken.stays, taken.line, taken.changed],
    [true, `${first.line} o330 t330`, 'Changed since the last plan: added By Hand (picked up by you).'], taken.diag);
  assert.match(taken.why346, /in the new plan, which was not enough better: the last one stays/);
  assert.deepEqual([near.stays, near.line, near.near], [true, `${taken.line} t346`, ['t346']], near.diag);
  assert.deepEqual([finished.stays, finished.line], [true, near.line.replace('o330', 't350 o330')], finished.diag);
  assert.match(finished.changed, /added Finished Since/);
  assert.deepEqual([again.stays, again.line, again.changed], [true, finished.line, '']);
  assert.deepEqual([skipped.stays, skipped.line], [true, finished.line.replace(' o330 t330', '')], skipped.diag);
  // Whichever new plan has it: the one made afresh, or that of the last plan's quests.
  for (const has of ['not opts.prev', 'opts.prev']) {
    const one = json(`
      local select = R.Select
      R.MAX_STOPS, R.LOG_LOSS = 18, 0
      out[1] = MADE()
      ACCEPT(330, "By Hand", 15)
      R.MAX_STOPS = 55
      R.Select = function(stops, here, opts)
        local list = {}
        for _, s in ipairs(stops) do if s.q ~= 330 or opts.stand or ${has} then list[#list + 1] = s end end
        return select(list, here, opts)
      end
      out[2] = MADE()`, world);
    assert.deepEqual([one[1].stays, one[1].line], [true, `${one[0].line} o330 t330`], `${has}: ${one[1].diag}`);
  }
});

test('one for a level still to come stays when the experience comes in a little short, as in a plan being played', () => {
  // Its level is 13,000 away; a plan made anew wants a tenth of a level more, and has 13,500.
  const [first, next, last] = json(`
    out[1] = MADE()
    for i = 1, 6 do XPS[110 + i][2] = 2250 end
    out[2] = MADE()
    for i = 1, 6 do XPS[110 + i][2] = 2100 end
    out[3] = MADE()`, `
    JOB(380, "At Sixteen", { 52, 53 }, { 54, 57 }, 3000, { count = 20 })
    QUESTS[380].requiredLevel = 16
    UnitXP = function() return 0 end
    UnitXPMax = function() return 13000 end`);
  assert.match(first.line, / t11\d p380 o380 t380$/);
  for (const r of [next, last]) assert.deepEqual([r.stays, r.line], [true, first.line], r.diag);
});

test('a quest that is no candidate any more leaves it whole, with what only it opens: too low a level up, skipped, done elsewhere', () => {
  const run = (then) => json(`out[1] = MADE() ${then} out[2], out[3] = MADE(), { R:RouteReason(R:Current(), 331, 0) or "", R:RouteReason(R:Current(), 330, 0) or "" }`, `
    JOB(330, "Easy Work", { 53, 46 }, { 56, 46 }, 3000, { count = 20, level = 11 })
    JOB(331, "What It Opens", { 53, 46 }, { 56, 45 }, 3000, { count = 20, after = 330 })
    JOB(335, "On The Way", { 52, 50.5 }, { 55, 50.5 }, 900, { count = 3, level = 10 })`);
  // (Five levels below it is green, from then on only on the way: not in this plan before. 335 is grey then.)
  for (const [then, gone] of [['LEVEL = 16 FIRE("PLAYER_LEVEL_UP", 16)', /33[015]/], ['local _, i = STEP(R:Current(), "p330") R:Skip(i)', /33[01]/],
    ['DONE_SET[330], DONE[#DONE + 1] = true, 330', /330/]]) {
    const [first, next, why] = run(then);
    assert.match(first.line, /p330 .*t330 p331 .*t331/);
    assert.match(first.line, /p335 .*t335/, 'on the way then and now');
    const left = first.line.split(' ').filter((id) => !gone.test(id)).join(' ');
    assert.deepEqual([next.stays, next.line], [true, left], `${then}: ${next.diag}`);
    if (then.startsWith('LEVEL')) {
      assert.match(why[0], /a follow-up, its opener's hand-in is not in the plan$/);
      assert.match(why[1], /^green \(-5, greens only on the way\): on the way, but worth less per minute than the plan/);
    }
  }
  // All of it, done elsewhere: no plan any more.
  const [, over] = json('out[1] = MADE() for i = 1, 6 do DONE_SET[110 + i], DONE[#DONE + 1] = true, 110 + i end out[2] = MADE()',
    'JOB(370, "In The Hills", { 50, 50 }, { 53, 50 }, 900, { count = 20, map = 1442 })');
  assert.deepEqual([over.stays, over.why, over.line, over.err], [false, 'over', 'p370 o370 t370', '']);
});

test('other options or notes, and skipped quests brought back: a new plan is made for them, however little better', () => {
  const world = 'JOB(360, "Harder", { 53, 56 }, { 56, 56 }, 3000, { count = 20, level = 18 })';
  const run = (then) => json(`out[1] = MADE() ${then} out[2], out[3] = MADE(), MADE()`, world);
  const [first, wider, after] = run('R:SetOption("levelCap", 3)');
  assert.ok(!first.line.includes('360'), first.line);
  assert.deepEqual([wider.stays, wider.why], [false, 'asked']);
  assert.match(wider.line, /p360/);
  assert.match(wider.diag, /^not weighed: other options or notes/);
  assert.deepEqual([after.stays, after.line], [true, wider.line], 'and from then on that one stays');
  for (const [i, r] of json(`
    local others = { greenBelow = 5, grey = true, easyElites = true, classQuests = false, professions = false, repeatables = false }
    MADE()
    for _, k in ipairs({ "greenBelow", "grey", "easyElites", "classQuests", "professions", "repeatables" }) do R:SetOption(k, others[k]) out[#out + 1] = MADE() end`, world).entries()) {
    assert.deepEqual([r.stays, r.why], [false, 'asked'], `option ${i + 1}`);
  }
  assert.deepEqual(run('R:SetOption("hints", false)').slice(1).map((r) => r.stays), [true, true], 'an option that says nothing of the quests');
  assert.deepEqual(run('R:SetNotes("Stay near the camps")').slice(1).map((r) => r.why), ['asked', '']);
  const back = json(`
    MADE()
    local _, i = STEP(R:Current(), "p113")
    R:Skip(i)
    out[1] = MADE()
    R:BringBackSkipped()
    out[2] = MADE()`);
  assert.deepEqual(back.map((r) => [r.stays, r.line.includes('p113')]), [[true, false], [false, true]]);
});

test('for one who has left its way a new plan begins with what is there; still on its way it stays', () => {
  const run = (x, y, map, zone) => json(`out[1] = MADE() GO(${map || 1413}, ${x}, ${y}, "${zone || 'The Barrens'}") out[2] = MADE()`, `
    JOB(370, "In The Hills", { 50, 50 }, { 53, 50 }, 900, { count = 20, map = 1442 })
    IN_LOG(370)
    COMPLETE[370] = true`);
  const [first, near] = run(0.47, 0.48);
  assert.deepEqual([near.stays, near.line], [true, first.line], near.diag);
  const [, away] = run(0.5, 0.52, 1442, 'Stonetalon Mountains');
  assert.deepEqual([away.stays, away.why], [false, 'away']);
  assert.match(away.line, /^t370 /, 'the hand-in ready there first');
  assert.match(away.diag, /^not weighed: you have left its way$/);
});

// The AI's answer to request `id`: the order `line`.
const ANSWER = `
    local function answer(id, line, how, steer)
      local r, steps = R:Current(), {}
      for stop in line:gmatch("%S+") do steps[#steps + 1] = { kind = r.stops[stop].kind, stop = stop, why = "Why " .. stop, how = how .. stop } end
      R:OnResult({ id = id, ok = true, model = "Test AI", data = { steps = steps, advice = "Stay together.", steer = steer } })
    end`;

test('the AI\'s order: it stays as the AI\'s, with its words, and the AI is asked again; its new order takes the text away; the route\'s own asked for, it does not stay', () => {
  const out = json(`${ANSWER}
    -- (The hand-ins the other way round at the end.)
    local r = PLAN(true)
    out.first = LINE(r)
    r.ai = { state = "asking", id = "ai1" }
    out.ai = (out.first:gsub("t116 t115$", "t115 t116"))
    answer("ai1", out.ai, "How ")
    out.used = { LINE(r), r.source }
    -- (Its first step done: the way to the next is as the AI said.)
    FOLLOW("p111")
    r = PLAN(false)
    local next, st = STEP(r, "p112"), STEP(r, "o114")
    out.stays = { R.Stays(r), LINE(r), r.source, r.model, r.advice, next.how, st.why, st.how, r.ai.state, table.concat(r.localOrder, " ") }
    out.said, out.tracker = R:SourceText(r), { ns.RouteUI:TrackerData().status, ns.RouteUI:TrackerData().planning }
    NOW = NOW + ns.RouteUI.STATUS_SECONDS + 1
    out.later = { ns.RouteUI:TrackerData().status, ns.RouteUI:TrackerData().planning }
    answer(r.ai.id, (out.first:gsub("^p111 ", "")), "New ")
    out.new = { R.Stays(r), LINE(r), r.source, R:SourceText(r):find("your plan stays", 1, true) or false }
    out.diag = R.AgainText(r)
    -- "Own order": the route's, not the AI's.
    r = PLAN(true)
    out.own = { R.Stays(r), r.source, r.again.why }`);
  assert.notEqual(out.ai, out.first);
  assert.deepEqual(out.used, [out.ai, 'ai']);
  const rest = (line) => line.replace(/^p111 /, '');
  assert.deepEqual(out.stays, [true, rest(out.ai), 'ai', 'Test AI', 'Stay together.', 'How p112', 'Why o114', 'How o114', 'asking', rest(out.ai)]);
  assert.match(out.said, /order by the AI \(Test AI\) .* asking the AI .* · Nothing better found: your plan stays\.$/);
  assert.deepEqual([out.tracker, out.later], [[STAYS.enUS, true], ['Asking the AI...', true]]);
  assert.deepEqual(out.new, [false, rest(out.first), 'ai', false]);
  assert.match(out.diag, /^stays: .* \(more than 3% better needed\), since then in the AI's order$/);
  assert.deepEqual(out.own, [false, 'local', 'asked']);
  // To the player's notes, a hand-in the way passes left for the end: not moved up either.
  const noted = json(`${ANSWER}
    R:SetNotes("Camp 1's hand-in last")
    local r = PLAN(true)
    r.ai = { state = "asking", id = "ai1" }
    out[1] = (LINE(r):gsub(" t111", "") .. " t111")
    answer("ai1", out[1], "", { avoidZones = {} })
    out[2] = LINE(r)
    out[3] = MADE(false)`);
  assert.deepEqual([noted[1], noted[2].stays, noted[2].line], [noted[0], true, noted[0]], noted[2].diag);
});

test('work the quest log names since goes in with what is left of its quest, accepted since or not, and what that opens comes after; a last plan with more stops than one may have, or longer, is no plan any more', () => {
  // (The log asks for more than a delivery.)
  const asks = `
    COMPLETE[330] = nil
    ONMAP[1413] = { { questID = 330, x = 0.57, y = 0.47 } }
    OBJECTIVES[330] = { { text = "Beast 111 slain: 0/5", type = "monster", numRequired = 5, numFulfilled = 0, finished = false } }
    FIRE("QUEST_LOG_UPDATE")`;
  const letter = 'JOB(330, "Letter", { 50, 51 }, nil, 4000, { back = { 58, 47 } })';
  const [first, more, few, short, near] = json(`
    out[1] = MADE()
    FOLLOW("p330") ${asks}
    out[2] = MADE()
    local saved, most = R:Current(), R.MAX_STOPS
    R.MAX_STOPS = 12
    out[3] = MADE()
    ns.Core:CharData().route, R.MAX_STOPS, R.PLAN_MAX_MINUTES = saved, most, 40
    out[4] = MADE()
    -- (A little over a plan's length, as any may be.)
    ns.Core:CharData().route, R.PLAN_MAX_MINUTES = saved, saved.minutes - 3
    out[5] = MADE()`, letter);
  assert.match(first.line, /^p330 /);
  assert.ok(!first.line.includes('o330'), first.line);
  assert.equal(more.stays, true, more.diag);
  assert.match(more.line, /o330 .*t330/);
  const camps = (line) => line.split(' ').filter((id) => !id.endsWith('330')).join(' ');
  assert.equal(camps(more.line), camps(first.line), 'the rest as it was');
  assert.deepEqual([few.stays, few.why, short.stays, short.why], [false, 'over', false, 'over']);
  assert.match(short.diag, /^not weighed: nothing of it left to do, or no longer a plan/);
  assert.deepEqual([near.stays, near.line], [true, more.line], near.diag);
  const then = json(`out[1] = MADE() ${asks} out[2] = MADE()`, `${letter} IN_LOG(330) COMPLETE[330] = true`);
  assert.ok(!then[0].line.includes('o330') && then[0].line.includes('t330'), then[0].line);
  assert.equal(then[1].stays, true, then[1].diag);
  assert.match(then[1].line, /o330 .*t330/);
  // (The plan in use has put the hand-in last until its work is done, what it opens before it.)
  const opens = json(`out[1] = MADE() FOLLOW("p330") ${asks} SANITY_TAKE() out[2] = MADE()`,
    `${letter} JOB(331, "Next", { 58, 47 }, { 60, 47 }, 3000, { count = 20, after = 330 })`);
  assert.match(opens[0].line, /t330 .*p331 /);
  assert.equal(opens[1].stays, true, opens[1].diag);
  assert.match(opens[1].line, / o330 t330 p331 o331 t331$/);
});
