// The quest log first (Route.LOG_LOSS; Route:NewPlan). New quests two or more
// levels above the character took a plan's room for a percent or two more
// experience an hour, while finished quests and work of the log at its level
// waited a zone away (the owner, level 21 at the Crossroads: Stonetalon). Such
// a plan is chosen once more without those new quests (class quests aside, which
// have their own rule); that one is used when it has more of the log, for as much
// less experience an hour as that is worth, 5% at most. The last plan and a new
// one are compared the same way, the margins between them fading with it.
// With it: a trip to a zone on land takes its finished quests along (choices),
// and the quest a finished one leads to (a breadcrumb) comes with its hand-in
// though Questie hides it while that one is in the log (QuestHelp.PreUnsure).
// Each zone map is 4000 yd across: one map unit is 40 yd.
import test from 'node:test';
import assert from 'node:assert/strict';
import { runLua } from './helpers.js';
import { BOOT, JOBS, ROUTE_FILES, ROUTE_PRELUDE } from './route-game.js';

// MADE(): a plan, as a test looks at it. LOG_JOB: a JOB in the quest log.
const TOOLS = `
  LEVEL = 21
  MAPS[1442].ox, MAPS[1442].oy = -4000, 8000 -- (Stonetalon right west of the Barrens, Dustwallow right east.)
  MAPS[1445].ox, MAPS[1445].oy = 4000, 8000
  POS = { 0.9, 0.5 }
  function LOG_JOB(done, id, ...) JOB(id, ...) IN_LOG(id) COMPLETE[id] = done or nil end
  function MADE()
    local r, marks, wait = PLAN(true), {}, {}
    local d = ns.Route:Diagnostics()
    for id, s in pairs(r.stops) do marks[#marks + 1] = table.concat({ id, tostring(s.block), tostring(s.value), tostring(s.near), tostring(s.minutes) }, " ") end
    for _, e in ipairs(r.verdicts and r.verdicts.list or {}) do if e.why == "wait" then wait[#wait + 1] = e.q end end
    table.sort(marks) table.sort(wait)
    return { line = LINE(r), minutes = r.minutes, rate = r.xpPerHour, stays = ns.Route.Stays(r), marks = table.concat(marks, ", "), wait = wait,
      log = d.logFirst or "", last = d.lastPlan or "", changed = ns.Route.ChangedText(r) or "", err = ns.Route.lastError or "" }
  end
`;
// Three camps by the character, at its level, and room in the hour for one trip
// more: to two new quests of level NEW in Dustwallow (201, 202), or for the log in
// Stonetalon: two finished quests worth READY each and one with work, worth twice that.
const HOUR = `
  READY, NEW = READY or 1100, NEW or 23
  for i = 1, 3 do JOB(110 + i, "Camp " .. i, { 88, 40 + i * 5 }, { 84, 40 + i * 5 }, 2000, { count = 18, level = 21 }) end
  for i = 1, 2 do JOB(200 + i, "New " .. i, { 4, 42 + i * 6 }, { 8, 42 + i * 6 }, 3000, { count = NEW > 21 and 15 or 25, level = NEW, map = 1445 }) end
  for i = 1, 2 do LOG_JOB(true, 300 + i, "Ready " .. i, { 90, 41 + i * 6 }, nil, READY, { level = 21, map = 1442 }) end
  LOG_JOB(false, 303, "Begun", { 88, 50 }, { 84, 50 }, 2 * READY, { count = 15, level = 21, map = 1442 })
`;
const json = (script, world = HOUR, globals = {}) => JSON.parse(runLua(`${JOBS}${TOOLS}${world}${BOOT}
  local R, out = ns.Route, {}
  REAL_RULES()
  local function afresh() ns.Core:CharData().route = nil return MADE() end
  ${script}
  RESULT = ns.Json.Encode(out)`, globals, ROUTE_FILES, ROUTE_PRELUDE));
const HAS = 'R.PLAN_MAX_MINUTES = 60\n';
const quests = (line) => [...new Set(line.split(' ').filter(Boolean).map((s) => Number(s.slice(1))))].sort((a, b) => a - b);
const LOG = [111, 112, 113, 301, 302, 303];
const NEW = [111, 112, 113, 201, 202];

test('the finished quests of the log and its work come before new quests two levels above, which wait, saying why in the view and /ia datos; without the rule the plan is as it was', () => {
  const TEXT = {
    enUS: "it's 2 or more levels above you: it waits while your quest log has about as much to do",
    esES: 'está 2 o más niveles por encima de ti: espera mientras tu registro de misiones tenga casi lo mismo que hacer',
  };
  for (const [locale, text] of Object.entries(TEXT)) {
    const [on, zones, why, off] = json(`${HAS}
      out[1] = MADE()
      out[2], out[3] = R:ZonesAhead(), R:RouteReason(R:Current(), 201, 2)
      R.LOG_LOSS = 0
      out[4] = afresh()`, HOUR, { LOCALE: locale });
    assert.deepEqual([quests(on.line), on.wait, on.err], [LOG, [201, 202], ''], on.line);
    assert.match(on.log, /^on: without 201, 202 \(2 or more levels above\): \d+ xp\/h against \d+, 4400 xp of the log's quests against 0$/);
    const [rate, other] = on.log.match(/\d+(?= xp\/h)|(?<=against )\d+(?=,)/g).map(Number);
    assert.ok(rate < other * 0.99 && rate > other * 0.95, on.log);
    assert.ok(zones.some((l) => l.includes('Dustwallow') && l.includes(text)), zones.join('\n'));
    assert.equal(why, "2 or more levels above: it waits, the log's quests first (logFirst)");
    assert.deepEqual([quests(off.line), off.wait, off.log], [NEW, [], ''], off.line);
  }
});

test('held back by whatever way they come in: a group (the others do all their work), a giver close by, a cheap one on the way, a follow-up; a quest of the log never, whatever its level', () => {
  const [all, held] = json(`
    R.LOG_LOSS, R.PLAN_MAX_MINUTES = 0, 180
    local select, wait = R.Select, nil
    R.Select = function(stops, here, opts)
      opts.wait = wait
      -- (205: one of the zone's outside the pool, in only for its giver close by.)
      for _, s in ipairs(stops) do if s.q == 205 then s.outsidePool = true end end
      return select(stops, here, opts)
    end
    for i, w in ipairs({ false, 2 }) do
      wait = w or nil
      out[i] = afresh()
      local s = R:Current().stops
      out[i].camp, out[i].shares = { s.o111.minutes, s.o111.group or "alone" }, s.o104 and s.o104.group or "out"
      out[i].opener = R:RouteReason(R:Current(), 208, 0)
    end`, `READY = 1700 ${HOUR}
    JOB(104, "Same Beasts", { 88, 45 }, { 84, 45 }, 1500, { same = 111, level = 23, count = 24 })
    JOB(205, "By You", { 91, 50 }, { 92, 52 }, 1100, { level = 23, count = 3 })
    JOB(206, "By The Camps", { 87, 52 }, { 86, 53 }, 900, { level = 23, count = 3 })
    JOB(207, "After Ready 1", { 90, 47 }, { 89, 45 }, 1500, { level = 23, count = 3, after = 301, map = 1442 })
    JOB(208, "After By The Camps", { 87, 52 }, { 86, 52 }, 900, { level = 21, count = 3, after = 206 })
    -- (Begun, two levels above.)
    XPS[303][1], QUESTS[303].questLevel, LOG[#LOG].level = 23, 23, 23`);
  assert.deepEqual(quests(all.line), [104, 111, 112, 113, 201, 202, 205, 206, 207, 208, 301, 302, 303], all.line);
  assert.deepEqual([all.camp[1], all.shares], ['G1', 'G1']);
  assert.deepEqual([quests(held.line), held.wait, held.err], [LOG, [104, 201, 202, 205, 206, 207], ''], held.line);
  assert.deepEqual([held.camp, held.shares], [[7.5, 'alone'], 'out']);
  assert.match(held.opener, /a follow-up, its opener's hand-in is not in the plan$/);
});

test('too dear, or with no more of the log: the plan stays the one with the new quests, as if nothing had been tried; with nothing of the log left out nothing is', () => {
  const run = (world, script = '') => json(`${HAS}
    local n, select = 0, R.Select
    R.Select = function(...) n = n + 1 return select(...) end
    ${script}
    out[1] = MADE()
    out[1].n, n = n, 0
    R.LOG_LOSS = 0
    out[2] = afresh()
    out[2].n = n`, world);
  for (const [world, how] of [[`READY = 1000 ${HOUR}`, 'more than 5.0% less an hour'], [`READY = 500 ${HOUR}`, 'no more of the log']]) {
    const [tried, off] = run(world);
    assert.deepEqual([quests(tried.line), tried.wait, tried.n - off.n], [NEW, [], 1], tried.line);
    assert.ok(tried.log.startsWith(`not used, ${how}: without 201, 202 (2 or more levels above): `), tried.log);
    for (const k of ['line', 'minutes', 'rate', 'marks']) assert.equal(tried[k], off[k], k);
  }
  // What it may cost is what the log's quests are worth of the plan: 150 of about 10,700 here, 1.4%; its kills are not the log's.
  const kills = (reward) => `
    ${HOUR}
    LOG[1], LOG[2] = LOG[3], nil
    LOG[2], QUESTS[301], QUESTS[302] = nil, nil, nil
    QUESTS[303].objectivesText, XPS[303][2] = "Kill 30 Beast 303", ${reward}
    NPCS[50303].minLevel, NPCS[50303].maxLevel = 21, 21`;
  const [little] = run(kills(150));
  assert.deepEqual(quests(little.line), NEW, little.line);
  assert.match(little.log, /^not used, more than 1\.4% less an hour: .*, 150 xp of the log's quests against 0$/);
  const [more] = run(kills(700));
  assert.deepEqual(quests(more.line), [111, 112, 113, 303], more.log);
  // Nothing of the log left out.
  const [none, same] = run(`${HOUR} LOG = {}`);
  assert.deepEqual([quests(none.line), none.log, none.n], [NEW, '', same.n]);
});

test('a last plan by the old rules: the first one after the update is new, saying why the new quests left; planned again and again it stays, though the plan with them is clearly better by then', () => {
  const [old, first, second, third, dear, last] = json(`${HAS}
    local rules, loss = R.RULES, R.LOG_LOSS
    R.RULES, R.LOG_LOSS = 1, 0
    out[1] = MADE()
    R.RULES, R.LOG_LOSS = rules, loss
    for i = 2, 4 do out[i] = MADE() end
    -- (The log's worth less since: by now 5.2% less an hour than with the new ones.)
    XPS[301][2], XPS[302][2], XPS[303][2] = 1000, 1000, 2000
    for i = 5, 6 do out[i] = MADE() end`);
  assert.deepEqual(quests(old.line), NEW, old.line);
  assert.deepEqual([quests(first.line), first.stays], [LOG, false], first.last);
  assert.match(first.last, /^not weighed: other options or notes, new planning rules \(an update\), or /);
  assert.match(first.changed, /dropped New 1 \(well above your level, your quest log first\), New 2 \(well above your level, your quest log first\)\.$/);
  for (const r of [second, third]) {
    assert.deepEqual([r.stays, r.line, r.changed], [true, first.line, ''], r.last);
    assert.match(r.log, /^on in the new plan: without 201, 202 /);
  }
  for (const r of [dear, last]) {
    assert.deepEqual([r.stays, r.line], [true, first.line], r.last);
    assert.match(r.log, /^not used, more than 5\.0% less an hour: /);
  }
});

test('a last plan by the same rules without the quests of the log gives way to one a little worse that has them, and that one stays; so does one it is only a little better than, with no quest above the character; one much worse does not', () => {
  const run = (world, max, script) => json(`
    R.PLAN_MAX_MINUTES = ${max}
    local loss = R.LOG_LOSS
    ${script}
    for i = 2, 4 do out[i] = MADE() end`, world);
  const gives = ([first, given, again, once], was, is) => {
    assert.deepEqual([quests(first.line), quests(given.line), given.stays], [was, is, false], given.last);
    assert.match(given.last, /^replaced: \d+ xp\/h as it stands, the best new plan \d+ \(with more of the quest log than the last one\)$/);
    for (const r of [again, once]) assert.deepEqual([r.stays, r.line], [true, given.line], r.last);
    const [old, now] = given.last.match(/\d+/g).map(Number);
    // (The note calls it a better plan only when it gives more.)
    assert.equal(given.changed.includes('a better plan'), now > old, given.changed);
    return now / old;
  };
  const worse = gives(run(HOUR, 60, 'R.LOG_LOSS = 0 out[1] = MADE() R.LOG_LOSS = loss'), NEW, LOG);
  assert.ok(worse > 0.95 && worse < 0.99, String(worse));
  // Two of the log beside the character, worth little at first, and two new ones a zone away, all at its level.
  const world = `
    for i = 1, 3 do JOB(110 + i, "Camp " .. i, { 88, 40 + i * 5 }, { 84, 40 + i * 5 }, 2000, { count = 18, level = 21 }) end
    for i = 1, 2 do JOB(200 + i, "New " .. i, { 92, 42 + i * 6 }, { 88, 42 + i * 6 }, 3700, { count = 25, level = 21, map = 1442 }) end
    for i = 1, 2 do LOG_JOB(false, 320 + i, "Begun " .. i, { 4, 42 + i * 6 }, { 8, 42 + i * 6 }, 300, { count = 25, level = 21, map = 1445 }) end`;
  const raised = 'out[1] = MADE() XPS[321][2], XPS[322][2] = 2800, 2800';
  const better = gives(run(world, 70, raised), NEW, [111, 112, 113, 321, 322]);
  assert.ok(better > 1 && better < 1.03, String(better));
  assert.deepEqual(run(world, 70, `R.LOG_LOSS = 0 ${raised}`).slice(1).map((r) => r.stays), [true, true, true], 'without the rule it stays');
  const dear = run(`READY = 1000 ${HOUR}`, 60, 'R.LOG_LOSS = 0 out[1] = MADE() R.LOG_LOSS = loss');
  for (const r of dear.slice(1)) assert.deepEqual([r.stays, r.line], [true, dear[0].line], r.last);
});

test('between the last plan and a new one the margin fades with what that has more of the log: a little more, and a little better is not enough; more of it, and the new one is used though less than 3% better', () => {
  // Two of the log beside the character that give their experience by their kills, `reward` each on top, and two new ones a zone away.
  const run = (reward, set = '') => json(`
    R.PLAN_MAX_MINUTES = 70
    ${set}
    local select, without = R.Select, true
    -- (The last plan: made without those of the log.)
    R.Select = function(stops, here, opts)
      local list = {}
      for _, s in ipairs(stops) do if not (without and s.q > 320) then list[#list + 1] = s end end
      return select(list, here, opts)
    end
    out[1] = MADE()
    without = false
    out[2] = MADE()`, `
    for i = 1, 3 do JOB(110 + i, "Camp " .. i, { 88, 40 + i * 5 }, { 84, 40 + i * 5 }, 2000, { count = 18, level = 21 }) end
    for i = 1, 2 do JOB(200 + i, "New " .. i, { 92, 42 + i * 6 }, { 88, 42 + i * 6 }, 3700, { count = 25, level = 21, map = 1442 }) end
    for i = 1, 2 do
      LOG_JOB(false, 320 + i, "Begun " .. i, { 4, 42 + i * 6 }, { 8, 42 + i * 6 }, ${reward}, { count = 25, level = 21, map = 1445 })
      NPCS[50320 + i].minLevel, NPCS[50320 + i].maxLevel = 18, 18
    end`);
  const rates = (r) => r.last.match(/\d+/g).map(Number);
  // 0.9% more of the log: of the 5% and of the 3% most is left, and the new plan is 1.3% better.
  const [first, kept] = run(50);
  assert.deepEqual([quests(first.line), kept.stays, kept.line], [NEW, true, first.line], kept.last);
  assert.equal(rates(kept)[1], rates(kept)[0], 'the new plan is the one with the last plan\'s quests');
  const [, stays] = run(50, 'R.PLAN_MARGIN = -1'); // (Always the fresh one.)
  assert.deepEqual([stays.stays, stays.line], [true, first.line], stays.last);
  assert.match(stays.last, /^stays: .* \(with more of the quest log than the last one\)$/);
  assert.ok(rates(stays)[1] > rates(stays)[0] * 1.01 && rates(stays)[1] < rates(stays)[0] * 1.015, stays.last);
  // 2.3% more: about half is left of each.
  const [, given] = run(130);
  assert.deepEqual([given.stays, quests(given.line)], [false, [111, 112, 113, 321, 322]], given.last);
  assert.match(given.last, /^replaced: .* \(with more of the quest log than the last one\)$/);
  assert.ok(rates(given)[1] > rates(given)[0] * 1.02 && rates(given)[1] < rates(given)[0] * 1.03, given.last);
  assert.equal(run(130, 'R.LOG_LOSS = 0')[1].stays, true, 'without the rule it takes the whole 3%');
});

test('a class quest two levels above does not wait: it stays in with the quests of the log, by its own rule, and in the plan that stays; alone it makes no second choice', () => {
  const errand = `
    JOB(700, "Divine Errand", { 87, 50 }, { 86, 50 }, 100, { count = 1, level = 23 })
    QUESTS[700].requiredClasses, QUESTS[700].zoneOrSort = 2, -141`;
  const [off, ...on] = json(`${HAS}
    local loss = R.LOG_LOSS
    R.LOG_LOSS = 0
    out[1] = MADE()
    R.LOG_LOSS = loss
    out[2] = afresh()
    for i = 3, 4 do out[i] = MADE() end`, `${HOUR} ${errand}`);
  assert.deepEqual(quests(off.line), [...NEW, 700], off.line);
  assert.deepEqual([quests(on[0].line), on[0].wait], [[...LOG, 700], [201, 202]], on[0].line);
  assert.match(on[0].log, /^on: without 201, 202 \(/);
  for (const r of on.slice(1)) assert.deepEqual([r.stays, r.line, r.wait], [true, on[0].line, [201, 202]], r.last);
  // The other new quests at the character's level: the class quest is the only one above it.
  const [alone] = json(`${HAS} out[1] = MADE()`, `NEW = 21 ${HOUR} ${errand}`);
  assert.deepEqual([quests(alone.line), alone.log], [[...NEW, 700], ''], alone.line);
});

test('a trip on land takes the zone\'s finished quests along, which make it worth its bar; without them it is not, nor is one for them alone', () => {
  // Five camps by the character (its bar: 148 a minute); in Stonetalon work at 113 with its ride, and two hand-ins, each 800 yd from it.
  const world = (work, ready, xp = 1100) => `
    for i = 1, 5 do JOB(110 + i, "Camp " .. i, { 88, 35 + i * 5 }, { 84, 35 + i * 5 }, 2000, { count = 18, level = 21 }) end
    if ${ready} then for i = 1, 2 do LOG_JOB(true, 300 + i, "Ready " .. i, { 90, i * 40 - 10 }, nil, ${xp}, { level = 21, map = 1442 }) end end
    if ${work} then LOG_JOB(false, 303, "Begun", { 88, 50 }, { 84, 50 }, 2200, { count = 15, level = 21, map = 1442 }) end`;
  const camps = [111, 112, 113, 114, 115];
  assert.deepEqual(quests(json('out = MADE()', world(true, true)).line), [...camps, 301, 302, 303]);
  assert.deepEqual(quests(json('out = MADE()', world(true, false)).line), camps);
  // (Worth 1,700 each, the two together would be worth the ride: each is weighed on its own, as before.)
  assert.deepEqual(quests(json('out = MADE()', world(false, true, 1700)).line), camps);
  // By their worth, six with work at most and eight in all.
  const most = (finished) => json(`
    local prefixes, most = R.PrefixChoices, 0
    R.PrefixChoices = function(ctx, route, list, area, ...)
      local work = 0
      for _, u in ipairs(list) do work = work + (u.nWork > 0 and 1 or 0) end
      if area and #list > most then most, out[1], out[2] = #list, work, #list - work end
      return prefixes(ctx, route, list, area, ...)
    end
    MADE()`, `
    for i = 0, 9 do
      local done = i > 9 - ${finished}
      LOG_JOB(done, 310 + i, "Job " .. i, { 10 + i * 9, 20 }, not done and { 10 + i * 9, 40 } or nil, 1500, { count = 8, level = 21, map = 1442 })
    end`);
  assert.deepEqual([most(1), most(3)], [[6, 1], [5, 3]]);
});

test('the quest a finished one of the log leads to comes with its hand-in, though Questie says no to it till then; not one Questie hides', () => {
  // (Questie's own check: no to a quest while one that leads to it is in the log, or it hides it. LATE: it has not noted the hand-in yet.)
  const world = `
    HIDDEN, LATE = {}, false
    QuestieLoader = { ImportModule = function(_, name)
      if name == "QuestieCorrections" then return { hiddenQuests = HIDDEN } end
      return name == "QuestieDB" and { IsDoable = function(id)
        for _, q in ipairs(QUESTS[id].breadcrumbs or {}) do
          if LATE then return false end
          for _, e in ipairs(LOG) do if e.id == q then return false end end
        end
        return not HIDDEN[id]
      end } or {}
    end }
    LOG_JOB(true, 330, "Leads To It", { 88, 50 }, nil, 420, { level = 21 })
    JOB(331, "Led To", { 88, 50 }, { 84, 50 }, 1650, { count = 5, level = 21 })
    QUESTS[330].breadcrumbForQuestId, QUESTS[330].nextQuestInChain, QUESTS[331].breadcrumbs = 331, 331, { 330 }`;
  const [plan, can, chains, soon, late, known] = json(`
    local QH = ns.QuestHelp
    out[1], out[2], out[3] = MADE(), QH.IsAvailable(331), R:Diagnostics().chains
    LATE = true
    TURN_IN(330)
    out[4] = QH.IsAvailable(331)
    NOW = NOW + QH.QUESTIE_LATE
    out[5] = QH.IsAvailable(331)
    LATE = false
    out[6] = QH.IsAvailable(331)`, world);
  assert.deepEqual([plan.line, plan.err], ['t330 p331 o331 t331', '']);
  assert.deepEqual(chains, ['p331 Led To after t330 Leads To It (depth 1)']);
  assert.deepEqual([can, soon, late, known], [false, true, false, true], 'in the log: its no is taken; just handed in, not; a minute later it is again');
  assert.equal(json('out = MADE()', `${world} HIDDEN[331] = true`).line, 't330');
});
