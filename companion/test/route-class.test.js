// The character's class quests in the plan (the option classQuests, on by
// default): planned for what they teach or give, though they earn less than
// the plan's other quests (Route.Select's classFirst). One goes in where the
// plan goes (a zone it visits, or less than FAR_TRIP_MIN minutes of travel),
// never over the sea by itself, the longest run of a chain that does; all of
// them together take CLASS_LOSS (5%) off the plan's experience per minute at
// most; when there is no room its weakest quests go. The last plan's stay,
// and one that comes up later joins for what is left of that.
import test from 'node:test';
import assert from 'node:assert/strict';
import { runLua } from './helpers.js';
import { buildRouteSystem, buildRouteMessage } from '../src/route.js';
import { BOOT, JOBS, ROUTE_FILES, ROUTE_PRELUDE } from './route-game.js';

// A level 15 paladin (route-game.js, JOBS). CLASS: a JOB for paladins alone,
// filed under their sort (or o.sort). CAMPS(n): quests by the character
// worth 3,000 each. PLANNED(): a plan, as { its order, its class quests (the
// line of /ia datos), those of them in for less than its bar }.
const WORLD = `
  function CLASS(id, name, at, work, xp, o)
    JOB(id, name, at, work, xp, o)
    QUESTS[id].requiredClasses, QUESTS[id].zoneOrSort = 2, (o and o.sort) or -141
  end
  function CAMPS(n, xp) for i = 1, n do JOB(110 + i, "Camp " .. i, { 52, 48 + i }, { 55, 48 + i }, xp or 3000, { count = 20 }) end end
  function PLANNED(...)
    local r = PLAN(...)
    local out = { line = LINE(r), minutes = r.minutes, rate = r.xp / math.max(r.minutes, 45), class = ns.Route:Diagnostics().classQuests or false,
      taken = r.classRule and r.classRule.taken or {}, err = ns.Route.lastError or false }
    return out, r
  end
`;
const json = (script, world = '', globals = {}) => JSON.parse(runLua(BOOT + 'REAL_RULES() STAY_OFF()\n' + script, globals, ROUTE_FILES,
  ROUTE_PRELUDE + JOBS + WORLD + world));
const planned = (world, before = '') => json(`${before} RESULT = ns.Json.Encode((PLANNED(true)))`, world);
const quests = (line) => [...new Set(line.split(' ').filter(Boolean).map((s) => Number(s.slice(1))))].sort((a, b) => a - b);
const OFF = 'ns.Route:SetOption("classQuests", false)';
// Stranglethorn Vale, over the sea from Ratchet, where the character is.
const SEA = `
  MAPS[1434] = { name = "Stranglethorn Vale", mapType = 3, parentMapID = 1415, ox = 0, oy = 16000, c = 0 }
  AREAS[33], AREA_OF[1434] = "Stranglethorn Vale", 33
  POS = { 0.62, 0.38 }`;
// Six camps (18,985 XP an hour), and a class quest south of them.
const ERRAND = 'CAMPS(6) CLASS(700, "Divine Errand", { 54, 60 }, { 56, 60 }, 600, { count = 5 })';

test('which: only the class\'s, under no zone; those QuestieDB has no sort for are filed by their giver\'s zone too, but none marked "<..."', () => {
  const out = json(`
    local Q, is = ns.QuestHelp, {}
    PLAN(true)
    for id = 700, 707 do is[#is + 1] = Q.ClassQuest(id) end
    local filed = {}
    for _, z in pairs(Q:ZoneOutlook(nil, ns.Route.ZoneNames(), { cap = 0 })) do for _, row in ipairs(z.rows) do filed[#filed + 1] = row.id end end
    table.sort(filed)
    local r = ns.Route:Current()
    RESULT = ns.Json.Encode({ is = is, filed = filed, text = Q.FiledText(), marked = r.stops.o701.classQuest or false, other = r.stops.o703 and r.stops.o703.classQuest or false })`, `
    CLASS(700, "Its Sort", { 52, 50 }, { 54, 50 }, 900)
    CLASS(701, "No Sort", { 52, 51 }, { 54, 51 }, 900, { sort = -9999 })
    CLASS(702, "<NYI> Not There Yet", { 52, 52 }, { 54, 52 }, 900, { sort = -9999 })
    CLASS(703, "Under a Zone", { 52, 53 }, { 54, 53 }, 900, { sort = 17 })
    CLASS(704, "Two Classes", { 52, 54 }, { 54, 54 }, 900, { sort = -9999 })
    QUESTS[704].requiredClasses = 3
    CLASS(705, "Another Class", { 52, 55 }, { 54, 55 }, 900, { sort = -9999 })
    QUESTS[705].requiredClasses = 1
    CLASS(706, "No Class Set", { 52, 56 }, { 54, 56 }, 900, { sort = -9999 })
    QUESTS[706].requiredClasses = nil
    CLASS(707, "A Holiday's", { 52, 57 }, { 54, 57 }, 900, { sort = -22 })
  `);
  assert.deepEqual(out.is, [true, true, true, false, false, false, false, true]);
  assert.deepEqual(out.filed, [700, 701, 703], 'in the pool: its sort, no sort, a zone\'s');
  assert.match(out.text, /, 2 of the class;/);
  assert.deepEqual([out.marked, out.other], [true, false]);
});

test('the class not known yet is asked again; without QuestieDB none is', () => {
  const out = json(`
    local known = UnitClass
    UnitClass = function() end
    local a = { ns.QuestHelp.ClassQuest(700) }
    UnitClass = known
    a[2] = ns.QuestHelp.ClassQuest(700)
    a[3] = ns.QuestHelp.ClassQuest(nil)
    RESULT = ns.Json.Encode(a)`, ERRAND);
  assert.deepEqual(out, [false, true, false]);
});

test('worth less than the plan\'s bar and where it goes: in with the option, out without it; every stop of it marked, said in its details and to the AI', () => {
  const run = (locale) => json(`
    local a, r = PLANNED(true)
    a.on = ns.Route.DEFAULTS.classQuests
    a.marks, a.others = { r.stops.p700.classQuest, r.stops.o700.classQuest, r.stops.t700.classQuest }, r.stops.p111.classQuest or false
    a.details = ns.Route:DetailsText(select(2, STEP(r, "o700")))
    a.plain = ns.Route:DetailsText(select(2, STEP(r, "o111")))
    local payload, sent = ns.Route:Payload(r), {}
    for _, s in ipairs(payload.stops) do if s.classQuest then sent[#sent + 1] = s.id end end
    table.sort(sent)
    a.sent, a.payload = sent, payload
    RESULT = ns.Json.Encode(a)`, ERRAND, { LOCALE: locale });
  const en = run('enUS');
  assert.equal(en.on, true);
  assert.ok(quests(en.line).includes(700), en.line);
  assert.deepEqual([en.marks, en.others, en.taken, en.err], [[true, true, true], false, [700], false]);
  assert.match(en.details, /One of your class quests: planned even where it earns less than the rest\./);
  assert.doesNotMatch(en.plain, /class quest/);
  assert.match(run('esES').details, /Una de tus misiones de clase: se planea aunque dé menos que el resto\./);
  assert.match(en.class, /^on; in the plan: 700 Divine Errand \(for less than its bar\); they take 4\.\d% off its experience an hour, 5% at most; left out: none tried$/);
  assert.deepEqual(en.sent, ['o700', 'p700', 't700']);
  assert.ok(buildRouteMessage(en.payload).includes('"classQuest":true'));
  assert.match(buildRouteSystem('en'), /A stop with "classQuest": true is one of the character's own class quests: .* Never leave it out for its experience\./);
  const off = json(`${OFF}
    local a, r = PLANNED(true)
    a.why = ns.Route:RouteReason(r, 700)
    a.rule = r.classRule ~= nil
    RESULT = ns.Json.Encode(a)`, ERRAND);
  assert.ok(!quests(off.line).includes(700), off.line);
  assert.match(off.why, /^giver \d+ yd from a stop of the plan, but its work isn't worth the time: \d+ xp\/min against the bar of \d+ \(75% of the plan's\)$/);
  assert.deepEqual([off.class, off.rule], ['off (planned by their experience alone)', false]);
  assert.ok(en.rate >= off.rate * 0.95 && en.rate < off.rate, `${en.rate} against ${off.rate}`);
});

test('more than 5% of the plan\'s experience an hour: left out, saying so; a short plan\'s free minutes cost nothing', () => {
  const dear = json(`
    local a, r = PLANNED(true)
    a.why = ns.Route:RouteReason(r, 700)
    a.edge = {}
    -- (By what it costs: in or out right at the limit.)
    for i, loss in ipairs({ 0.070, 0.071, 0.072, 0.073 }) do
      ns.Route.CLASS_LOSS = loss
      ns.Core:CharData().route = nil
      a.edge[i] = PLANNED(true).line:find("o700") ~= nil
    end
    RESULT = ns.Json.Encode(a)`, ERRAND.replace('count = 5', 'count = 10'));
  assert.deepEqual([quests(dear.line), dear.taken], [[111, 112, 113, 114, 115, 116], []]);
  assert.match(dear.class, /^on; in the plan: none; left out: 700 Divine Errand: it would take 7\.1% off the plan's experience an hour, 5% at most$/);
  assert.match(dear.why, /^giver \d+ yd from .* \(75% of the plan's\); a class quest: it would take 7\.1% off the plan's experience an hour, 5% at most$/);
  assert.deepEqual(dear.edge, [false, false, true, true]);
  // In a group with the camps, its work by theirs, that goes in while the plan has no bar yet: held to the 5% all the same.
  const by = (count) => planned(`CAMPS(6) CLASS(700, "Divine Errand", { 54, 56 }, { 56, 57 }, 100, { count = ${count} })`);
  const [little, much] = [by(3), by(40)];
  assert.deepEqual([quests(little.line).includes(700), little.taken], [true, [700]], little.class);
  assert.deepEqual([quests(much.line).includes(700), much.taken], [false, []], much.class);
  assert.match(much.class, /left out: 700 Divine Errand: it would take 2\d\.\d% off/);
  // Two camps, 19 minutes: 11 more for almost nothing, still under the plan's least.
  const short = planned('CAMPS(2) CLASS(700, "Divine Errand", { 54, 90 }, { 56, 95 }, 50, { count = 10 })');
  assert.deepEqual([quests(short.line), short.taken], [[111, 112, 700], [700]]);
  assert.ok(short.minutes < 45);
});

test('all of them together: the one worth the most first, and the next only for what is left of the 5%', () => {
  const second = 'CLASS(701, "Second", { 51, 60 }, { 49, 60 }, 500, { count = 3 })';
  const both = planned(`${ERRAND} ${second}`);
  assert.deepEqual(both.taken, [701], both.class);
  assert.match(both.class, /701 Second \(for less than its bar\); they take 3\.\d% off .*; left out: 700 Divine Errand: it would take [56]\.\d% off/);
  assert.deepEqual([planned(ERRAND).taken, planned(`CAMPS(6) ${second}`).taken], [[700], [701]], 'either alone');
});

test('in a group that shares work, the plan past its least: a class quest that does not pass the bar by itself stays for what the 5% allows, the work done once', () => {
  // The same creatures as Weak's, its giver 9 units north of them.
  const world = (xp) => `CAMPS(6) JOB(120, "Weak", { 52, 47 }, { 55, 47 }, 2700, { count = 20 })
    CLASS(700, "Same Beasts", { 52, 38 }, { 55, 47 }, ${xp}, { count = 20, same = 120 })`;
  const out = json(`
    local a, r = PLANNED(true)
    a.work = r.stops.o700 and r.stops.o700.minutes + r.stops.o120.minutes
    RESULT = ns.Json.Encode(a)`, world(400));
  assert.deepEqual([out.taken, out.work], [[700], 8], out.class);
  assert.match(out.class, /they take [34]\.\d% off its experience an hour, 5% at most/);
  assert.ok(!quests(planned(world(400), OFF).line).includes(700));
  // (Alone it would cost its own work too: 14%.)
  const dear = planned(world(100));
  assert.deepEqual([quests(dear.line).includes(700), quests(dear.line).includes(120), dear.taken], [false, true, []], dear.class);
  // A group the plan does not take: by itself it is weighed with all its work, not with what the other would do.
  const left = planned(`CAMPS(6) JOB(120, "Poor", { 58, 38 }, { 55, 44 }, 400, { count = 20 })
    CLASS(700, "Same Beasts", { 55, 44 }, { 55, 44 }, 100, { count = 20, same = 120 }) IN_LOG(120)`);
  assert.deepEqual(quests(left.line), [111, 112, 113, 114, 115, 116], left.class);
  assert.match(left.class, /700 Same Beasts: it would take 1\d\.\d% off/);
  // One that keeps its group from the plan leaves it, and the others, worth it only together, go in.
  const others = planned(`CAMPS(6) JOB(120, "One", { 54, 45 }, { 55, 44 }, 1400, { count = 20 })
    JOB(121, "Other", { 54, 45 }, { 55, 44 }, 1400, { count = 20, same = 120 }) CLASS(700, "Same Beasts", { 52, 38 }, { 55, 44 }, 100, { count = 20, same = 120 })`);
  assert.deepEqual(quests(others.line), [111, 112, 113, 114, 115, 116, 120, 121], others.class);
});

test('near: less than 10 minutes of travel, or in the zones the plan visits, whatever the level; never over the sea by itself', () => {
  for (const level of [15, 25]) {
    // By the Barrens' south edge; Dustwallow Marsh begins there.
    const near = planned(`LEVEL, POS = ${level}, { 0.8, 0.9 }
      for i = 1, 2 do JOB(110 + i, "Camp " .. i, { 82, 90 + i }, { 84, 90 + i }, 3000, { count = 20, level = ${level} }) end
      CLASS(700, "Divine Errand", { 40, 50 }, { 42, 50 }, 100, { count = 5, map = 1445, level = ${level} })`);
    assert.deepEqual([quests(near.line), near.taken], [[111, 112, 700], [700]], `level ${level}: ${near.class}`);
    // The far corner of the Barrens, which the marsh's map shows too: 10 minutes there. In the plan's zone it goes in, in the other it does not.
    const far = (at, map) => planned(`LEVEL, POS = ${level}, { 0.2, 0.25 }
      for i = 1, 11 do JOB(110 + i, "Camp " .. i, { 20, 20 + i }, { 23, 20 + i }, 3000, { count = 20, level = ${level} }) end
      CLASS(700, "Divine Errand", { ${at}, ${at === 62 ? 92 : 2} }, { ${at + 1}, ${at === 62 ? 92 : 2} }, 2400, { count = 5, map = ${map}, level = ${level} })`);
    const visited = far(62, 1413);
    assert.deepEqual([quests(visited.line).includes(700), visited.taken], [true, [700]], `level ${level}: ${visited.class}`);
    const other = far(2, 1445);
    assert.deepEqual([quests(other.line).includes(700), other.taken], [false, []], `level ${level}: ${other.class}`);
    assert.match(other.class, /^on; in the plan: none; left out: 700 Divine Errand: 10 min of travel, out of the zones the plan visits$/);
  }
  // By the camps, but some of its creatures only in Ashenvale: not where the plan does not go.
  const split = json('local a, r = PLANNED(true) a.why = ns.Route:RouteReason(r, 700) RESULT = ns.Json.Encode(a)', `CAMPS(6)
    CLASS(700, "Both Zones", { 54, 60 }, { 56, 60 }, 3500, { count = 5 })
    NPCS[50799] = { name = "Far Beast", minLevel = 1, maxLevel = 1, spawns = { [331] = { { 50, 50 }, { 51, 50 } } } }
    QUESTS[700].objectives, QUESTS[700].objectivesText = { { { 50700 }, { 50799 } } }, "Kill 5 Beast 700 and 5 Far Beast"`);
  assert.deepEqual([quests(split.line).includes(700), split.why], [false, "its work is also in Ashenvale, where the plan doesn't go"]);
  // Over the sea: only where the plan crosses too.
  const sea = (more) => planned(`${SEA}
    for i = 1, 6 do JOB(110 + i, "Camp " .. i, { 62, 38 + i }, { 64, 38 + i }, 3000, { count = 20 }) end
    CLASS(700, "Divine Errand", { 27, 72 }, { 27, 73 }, 400, { count = 3, map = 1434 }) ${more}`);
  const stays = sea('');
  assert.deepEqual(quests(stays.line), [111, 112, 113, 114, 115, 116]);
  assert.match(stays.class, /^on; in the plan: none; left out: 700 Divine Errand: only across the sea from the plan$/);
  const goes = sea('for i = 1, 4 do JOB(120 + i, "Over There " .. i, { 28, 72 + i }, { 30, 72 + i }, 9000, { count = 20, map = 1434 }) end');
  assert.deepEqual([quests(goes.line).filter((q) => q === 700 || q > 120), goes.taken], [[121, 122, 123, 124, 700], [700]], goes.class);
});

test('a chain: the longest run of it that keeps to the 5% goes in, each after the hand-in that opens it', () => {
  const chain = (xp, last) => `CAMPS(6)
    CLASS(700, "One", { 54, 56 }, nil, 300, { back = { 56, 58 } })
    CLASS(701, "Two", { 56, 58 }, { 57, 58 }, ${xp}, { count = 3, after = 700 })
    CLASS(702, "Three", { 56, 58 }, { 57, 59 }, ${xp}, { count = ${last}, after = 701 })`;
  const all = planned(chain(600, 3));
  assert.deepEqual(all.taken, [700, 701, 702], all.class);
  assert.match(all.line, /p700 .*t700 .*p701 .*o701 .*t701 .*p702 .*o702 .*t702/);
  const two = planned(chain(300, 10));
  assert.deepEqual([two.taken, quests(two.line).includes(702)], [[700, 701], false]);
  assert.match(two.class, /left out: 702 Three: it would take \d+(\.\d)?% off the plan's experience an hour, 5% at most$/);
  // The first alone would cost too much (5.4%): only with what it opens.
  const far = (xp) => planned(`CAMPS(6) CLASS(700, "One", { 54, 58 }, nil, 10, { back = { 54, 68 } })
    CLASS(701, "Two", { 54, 68 }, { 55, 69 }, ${xp}, { count = 3, after = 700 }) CLASS(702, "Three", { 54, 68 }, { 55, 70 }, ${xp}, { count = 3, after = 701 })`);
  assert.deepEqual(far(920).taken, [700, 701, 702], far(920).class);
  assert.deepEqual(far(100).taken, []);
  assert.match(far(100).class, /left out: 700 One: it would take 5\.4% off/);
  // One in the log, complete: its hand-in, and what that opens.
  const ready = json('IN_LOG(700) COMPLETE[700] = true RESULT = ns.Json.Encode((PLANNED(true)))', chain(600, 3));
  assert.match(ready.line, /t700 .*p701 .*t701 .*p702 .*t702/);
  assert.doesNotMatch(ready.line, /p700/);
});

test('one that passes the plan\'s bar goes in as any quest, and uses none of the 5%', () => {
  const out = json(`
    local a, r = PLANNED(true)
    a.base, a.plain = r.classRule.base, r.classRule.xp / math.max(r.classRule.minutes, 45)
    RESULT = ns.Json.Encode(a)`, `${ERRAND} CLASS(701, "Worth It", { 53, 55 }, { 55, 55 }, 3000, { count = 20 })`);
  assert.deepEqual([quests(out.line), out.taken], [[111, 112, 113, 114, 115, 116, 700, 701], [700]], out.class);
  assert.match(out.class, /^on; in the plan: .*701 Worth It[,;]/);
  assert.ok(out.plain >= out.base * 0.95 && out.plain < out.base);
});

test('one that turns grey a level up keeps to the last-chance bar, half of the plan\'s rate, and uses none of the 5% either', () => {
  const world = (level) => `CAMPS(6) CLASS(700, "Old One", { 53, 56 }, { 55, 57 }, 1500, { count = 18, level = ${level} })`;
  const last = planned(world(10));
  assert.deepEqual([quests(last.line).includes(700), last.taken], [true, []], last.class);
  // (Any other class quest of its worth: 6.5%.)
  const other = planned(world(15));
  assert.ok(!quests(other.line).includes(700));
  assert.match(other.class, /700 Old One: it would take 6\.\d% off/);
});

test('no room: the plan\'s weakest quests go for it, whatever they are worth, never a class quest nor what opens it; for want of stops, minutes or steps', () => {
  const world = `${ERRAND} JOB(120, "Weak", { 52, 47 }, { 55, 47 }, 2700, { count = 20 })`;
  for (const [name, limit] of [['stops', 'ns.Route.MAX_STOPS = 21'], ['minutes', 'ns.Route.PLAN_MAX_MINUTES = 70'], ['steps', 'ns.Route.MAX_STEPS = 21']]) {
    const off = planned(world, `${OFF} ${limit}`);
    assert.deepEqual(quests(off.line), [111, 112, 113, 114, 115, 116, 120], name);
    const on = planned(world, limit);
    assert.deepEqual([quests(on.line), on.taken], [[111, 112, 113, 114, 115, 116, 700], [700]], `${name}: ${on.class}`);
  }
  // The weakest is a class quest, in by the plan's bar: the weakest other goes.
  const weakest = planned(`CAMPS(5) JOB(120, "Weak", { 52, 54 }, { 55, 54 }, 2500, { count = 20 })
    CLASS(701, "Weak One", { 52, 47 }, { 55, 47 }, 2300, { count = 20 }) CLASS(700, "Divine Errand", { 54, 60 }, { 56, 60 }, 600, { count = 5 })`, 'ns.Route.MAX_STOPS = 21');
  assert.deepEqual([quests(weakest.line), weakest.taken], [[111, 112, 113, 114, 115, 700, 701], [700]], weakest.class);
  // Two class quests and what one of them opens: none makes room for another.
  const more = planned(`CAMPS(6) CLASS(700, "One", { 54, 55 }, nil, 100, { back = { 54, 55.5 } })
    CLASS(701, "Two", { 54, 55.5 }, { 55, 55 }, 700, { count = 5, after = 700 }) CLASS(702, "Three", { 53, 55 }, { 54, 55 }, 300, { count = 5 })`, 'ns.Route.MAX_STOPS = 20');
  assert.ok(more.taken.includes(700) && more.taken.includes(701) && quests(more.line).length < 9, `${more.line}: ${more.class}`);
});

test('no room, and the weakest of the plan is a whole zone or a whole group: one quest of it goes, not all of them', () => {
  // The way there counts for all seven camps together, so together they are worth less per minute than any of them. One is room enough.
  const worlds = {
    // Too far apart to share anything: the zone.
    zone: `POS = { 0.30, 0.45 }
      for i = 0, 6 do
        local x, y = 60 + i % 3 * 6, 40 + math.floor(i / 3) * 6
        JOB(111 + i, "Camp " .. i + 1, { x, y }, { x + 1, y + 1 }, 3000, { count = 20 })
      end
      CLASS(700, "Divine Errand", { 66, 42 }, { 68, 43 }, 500, { count = 5 })`,
    group: 'POS = { 0.20, 0.50 } CAMPS(7) CLASS(700, "Divine Errand", { 54, 60 }, { 56, 60 }, 1200, { count = 5 })',
  };
  for (const [name, world] of Object.entries(worlds)) {
    const off = planned(world, `${OFF} ns.Route.MAX_STOPS = 21`);
    assert.deepEqual(quests(off.line), [111, 112, 113, 114, 115, 116, 117], name);
    const on = planned(world, 'ns.Route.MAX_STOPS = 21');
    assert.deepEqual([on.taken, quests(on.line).length, quests(on.line).includes(700)], [[700], 7, true], `${name}: ${on.class}`);
    assert.ok(on.rate >= off.rate * 0.95, `${name}: ${on.rate} against ${off.rate}`);
  }
});

test('from plan to plan: they stay though worth little, planned again on the spot or with a level gained; one that costs too much by then goes', () => {
  const out = json(`
    local a = { PLANNED(true) }
    for i = 2, 3 do a[i] = PLANNED(true) end
    LEVEL = 16
    a[4] = PLANNED(true)
    LEVEL = 15
    PLANNED(true)
    XPS[700][2] = 20
    local poor = PLANNED(true)
    RESULT = ns.Json.Encode({ lines = { a[1].line, a[2].line, a[3].line, a[4].line }, taken = a[4].taken, poor = poor })`, ERRAND);
  assert.deepEqual(out.lines.map(quests), Array(4).fill([111, 112, 113, 114, 115, 116, 700]));
  assert.deepEqual(out.taken, [700]);
  // 600 less for the same way: past the 5%, so out by the rule itself, not by the last plan's bar.
  assert.deepEqual([quests(out.poor.line).includes(700), out.poor.taken], [false, []]);
  assert.match(out.poor.class, /700 Divine Errand: it would take \d\.\d% off/);
  // What had no room for it comes in then (21 stops, seven quests).
  const room = json(`
    ns.Route.MAX_STOPS = 21
    local a = { first = PLANNED(true) }
    XPS[700][2] = 20
    a.second = PLANNED(true)
    RESULT = ns.Json.Encode(a)`, `${ERRAND} JOB(120, "Another", { 52, 47 }, { 55, 47 }, 3300, { count = 20 })`);
  assert.deepEqual([room.first.taken, quests(room.first.line).length, quests(room.second.line)], [[700], 7, [111, 112, 113, 114, 115, 116, 120]]);
  // Neither it nor what opens it (in by the plan's bar) goes for a better quest that comes up.
  const opener = json(`
    ns.Route.MAX_STOPS = 23
    local a = { first = PLANNED(true) }
    DONE_SET[999], DONE[#DONE + 1] = true, 999
    a.second = PLANNED(true)
    a.why = ns.Route:RouteReason(ns.Route:Current(), 120)
    RESULT = ns.Json.Encode(a)`, `CAMPS(6) CLASS(700, "One", { 54, 56 }, nil, 700, { back = { 54, 57 } })
    CLASS(701, "Two", { 54, 57 }, { 56, 58 }, 200, { count = 5, after = 700 }) JOB(120, "New", { 52, 48.5 }, { 55, 48.5 }, 3000, { count = 20, after = 999 })`);
  assert.deepEqual([opener.first.taken, opener.second.taken], [[701], [701]], opener.first.class);
  assert.deepEqual(quests(opener.second.line), quests(opener.first.line));
  assert.match(opener.why, /no room in 23 stops/);
  // Opened by a quest of any other kind, both in by the plan's bar, and worth little by now: what the two cost counts.
  const pair = (xp) => json(`
    local a = { first = PLANNED(true) }
    XPS[701][2] = ${xp}
    a.second = PLANNED(true)
    RESULT = ns.Json.Encode(a)`, `CAMPS(6) JOB(700, "Opener", { 54, 56 }, nil, 100, { back = { 56, 58 } })
    CLASS(701, "Class One", { 56, 58 }, { 57, 59 }, 1200, { count = 5, after = 700 })`);
  const [stays, goes] = [pair(600), pair(500)];
  assert.deepEqual([stays.first.taken, stays.second.taken, quests(stays.second.line).slice(-2)], [[], [701], [700, 701]]);
  assert.match(stays.second.class, /701 Class One \(for less than its bar\); they take 4\.\d% off/);
  assert.deepEqual([goes.second.taken, quests(goes.second.line)], [[], [111, 112, 113, 114, 115, 116]]);
  assert.match(goes.second.class, /left out: 701 Class One: it would take 5\.\d% off/);
});

test('from plan to plan: one no longer near goes, though it costs nothing (a short plan)', () => {
  const twice = (world, then) => json(`
    local a = { first = PLANNED(true) }
    ${then || ''}
    a.second = PLANNED(true)
    RESULT = ns.Json.Encode(a)`, world);
  // Two camps, and the quest 10 minutes away in their zone; then two in the next zone, from level 20 on.
  const corner = `POS = { 0.2, 0.25 }
    for i = 1, 2 do
      JOB(110 + i, "Camp " .. i, { 20, 20 + i }, { 23, 20 + i }, 3000, { count = 20 })
      JOB(130 + i, "Peak " .. i, { 20, 20 + i }, { 23, 20 + i }, 3000, { count = 20, map = 1442, level = 20 })
      QUESTS[130 + i].requiredLevel = 20
    end
    CLASS(700, "Divine Errand", { 62, 92 }, { 63, 92 }, 100, { count = 5 })`;
  const there = twice(corner);
  assert.deepEqual([there.first.taken, there.second.taken], [[700], [700]], there.second.class);
  const gone = twice(corner, `for i = 1, 2 do DONE_SET[110 + i] = true; DONE[#DONE + 1] = 110 + i end
    LEVEL, MAP, POS, ZONE = 20, 1442, { 0.2, 0.25 }, "Stonetalon Mountains"`);
  assert.deepEqual([quests(gone.second.line), gone.second.taken], [[131, 132], []], gone.second.class);
  assert.match(gone.second.class, /left out: 700 Divine Errand: \d+ min of travel, out of the zones the plan visits$/);
  // A few minutes off, in a zone the plan does not go to: it stays.
  const beside = twice(`POS = { 0.8, 0.9 } for i = 1, 2 do JOB(110 + i, "Camp " .. i, { 82, 90 + i }, { 84, 90 + i }, 3000, { count = 20 }) end
    CLASS(700, "Divine Errand", { 40, 50 }, { 42, 50 }, 100, { count = 5, map = 1445 })`);
  assert.deepEqual([beside.first.taken, beside.second.taken], [[700], [700]], beside.second.class);
  // Over the sea, where the plan went for four more; they are done, and it is all there is left there.
  const sea = twice(`${SEA} for i = 1, 2 do JOB(110 + i, "Camp " .. i, { 62, 38 + i }, { 64, 38 + i }, 3000, { count = 20 }) end
    for i = 1, 4 do JOB(120 + i, "Over There " .. i, { 28, 72 + i }, { 30, 72 + i }, 9000, { count = 20, map = 1434 }) end
    CLASS(700, "Divine Errand", { 27, 72 }, { 27, 73 }, 100, { count = 3, map = 1434 })`, 'for i = 1, 4 do DONE_SET[120 + i] = true; DONE[#DONE + 1] = 120 + i end');
  assert.deepEqual([sea.first.taken, quests(sea.second.line), sea.second.taken], [[700], [111, 112], []], sea.second.class);
  assert.match(sea.second.class, /left out: 700 Divine Errand: only across the sea from the plan$/);
});

test('the last plan stays, its class quests still held to their rule: too dear by now or no longer near, they go', () => {
  const run = (world, then) => json(`
    STAY_ON()
    local a = { first = PLANNED(true) }
    ${then}
    a.last = PLANNED(true)
    a.stays, a.diag, a.cross = ns.Route.Stays(ns.Route:Current()), ns.Route.AgainText(ns.Route:Current()), 0
    for _, st in ipairs(ns.Route:Current().steps) do if st.kind == "cross" then a.cross = a.cross + 1 end end
    RESULT = ns.Json.Encode(a)`, world);
  // (What the class rule said stays said: 710 is too dear.)
  const same = run(`${ERRAND} CLASS(710, "Dear Errand", { 60, 60 }, { 62, 60 }, 100, { count = 20 })`, '');
  assert.deepEqual([same.first.taken, same.stays, same.last.taken, same.last.line], [[700], true, [700], same.first.line]);
  assert.match(same.first.class, /left out: 710 Dear Errand: it would take/);
  assert.equal(same.last.class.replace(/[\d.]+% off/g, ''), same.first.class.replace(/[\d.]+% off/g, ''));
  // One worth its bar is a quest like any other there too.
  const rich = run(ERRAND.replace(', 600,', ', 3000,'), '');
  assert.deepEqual([rich.first.taken, rich.stays, rich.last.taken, rich.last.line], [[], true, [], rich.first.line]);
  // (The rest in the order it had, not in a better one: 112 picked up last.)
  const dear = run(ERRAND, `XPS[700][2] = 20
    local steps = ns.Route:Current().steps
    table.insert(steps, 6, table.remove(steps, 2))
    a.order = LINE(ns.Route:Current())`);
  assert.deepEqual(dear.first.taken, [700]);
  assert.match(dear.order, /^p111 p113 p114 p115 p116 p112 /);
  assert.deepEqual([dear.stays, dear.last.line, dear.last.taken], [true, dear.order.replace(/ \w700/g, ''), []]);
  assert.match(dear.last.class, /700 Divine Errand: it would take \d\.\d% off/);
  // (As if no new plan could have these.)
  const without = (...ids) => `local select = ns.Route.Select
    ns.Route.Select = function(stops, here, opts)
      local list = {}
      for _, s in ipairs(stops) do if opts.stand or not ({ ${ids.map((q) => `[${q}] = true`)} })[s.q] then list[#list + 1] = s end end
      return select(list, here, opts)
    end`;
  // A new plan without it is better by what it costs, more than the margin: that is not held against it.
  const kept = run(ERRAND, without(700));
  assert.deepEqual([kept.stays, kept.last.taken], [true, [700]], kept.diag);
  // Nor is it too dear for the last plan while that gives more with it than the new one without.
  const less = run(ERRAND, `XPS[700][2] = 200 ${without(115, 116)}`);
  assert.deepEqual([less.stays, less.last.taken], [true, [700]], less.last.class);
  // Over the sea, where it is all there is left; and then nothing else left of the plan here either: no plan any more.
  const there = `${SEA} for i = 1, 2 do JOB(110 + i, "Camp " .. i, { 62, 38 + i }, { 64, 38 + i }, 3000, { count = 20 }) end
    for i = 1, 4 do JOB(120 + i, "Over There " .. i, { 28, 72 + i }, { 30, 72 + i }, 9000, { count = 20, map = 1434 }) end
    CLASS(700, "Divine Errand", { 27, 72 }, { 27, 73 }, 100, { count = 3, map = 1434 })`;
  const done = 'for i = 1, 4 do DONE_SET[120 + i] = true; DONE[#DONE + 1] = 120 + i end';
  const sea = run(there, done);
  assert.deepEqual([sea.first.taken, sea.stays, quests(sea.last.line), sea.cross], [[700], true, [111, 112], 0]);
  assert.match(sea.last.class, /left out: 700 Divine Errand: only across the sea from the plan$/);
  const none = run(there, `${done} for i = 1, 2 do DONE_SET[110 + i] = true; DONE[#DONE + 1] = 110 + i end`);
  assert.deepEqual([none.first.taken, none.stays, none.last.line, none.last.err], [[700], false, '', false], none.diag);
  assert.match(none.diag, /^not weighed: nothing of it left to do/);
  // One that comes up with a level is worth its 5% to the plan again too: the new plan with it.
  const later = run(`${ERRAND} QUESTS[700].requiredLevel = 30`, 'QUESTS[700].requiredLevel = 12');
  assert.deepEqual([quests(later.first.line).includes(700), later.stays, later.last.taken], [false, false, [700]], later.last.class);
  assert.ok(later.last.rate < later.first.rate * 0.97 && later.last.rate > later.first.rate * 0.95, `${later.last.rate} after ${later.first.rate}`);
  assert.match(later.diag, /^replaced: \d+ xp\/h as it stands, the best new plan \d+ \(with class quests, or some for being here, that the last one lacks\)$/);
});

test('the last plan against one chosen afresh: a class quest the fresh one lacks counts what it may cost', () => {
  // 7.1% off the plan's experience an hour: the fresh plan is better by more than PLAN_MARGIN.
  const out = json(`
    local R, select = ns.Route, ns.Route.Select
    R.CLASS_LOSS = 0.075
    local a = { first = PLANNED(true).line }
    -- (As if the plan chosen without the last one had no way to take it.)
    R.Select = function(stops, here, opts)
      local list = {}
      for _, s in ipairs(stops) do if s.q ~= 700 or opts.prev or opts.plain then list[#list + 1] = s end end
      return select(list, here, opts)
    end
    a.second = PLANNED(true).line
    a.better = R:Current().changed and R:Current().changed.better or false
    RESULT = ns.Json.Encode(a)`, ERRAND.replace('count = 5', 'count = 10'));
  assert.deepEqual([quests(out.first).includes(700), quests(out.second).includes(700), out.better], [true, true, false]);
});

test('a green class quest is planned like any other, not only on the way, nor counted among the greens; a grey one only with grey quests on', () => {
  // The character six levels above it (green from 5 below), and far above it.
  const world = (level, errand = 'xp = 900, count = 3') => `LEVEL = 25 for i = 1, 6 do JOB(110 + i, "Camp " .. i, { 52, 48 + i }, { 55, 48 + i }, 3000, { count = 20, level = 25 }) end
    local e = { ${errand} } CLASS(700, "Divine Errand", { 54, 56 }, { 56, 57 }, e.xp, { count = e.count, level = ${level} })`;
  const run = (before, w) => json(`${before}
    local a, r = PLANNED(true)
    a.way, a.green, a.greens = r.stops.p700 and r.stops.p700.onWay or false, ns.Route.IsGreen(QUESTS[700].questLevel, LEVEL), r.greens.floor + r.greens.way
    a.nearby = r.nearbyLeftOut or {}
    RESULT = ns.Json.Encode(a)`, w);
  const green = run('', world(19));
  assert.deepEqual([green.green, green.way, quests(green.line).includes(700), green.greens], [true, false, true, 0], green.class);
  assert.ok(!quests(run(OFF, world(19)).line).includes(700));
  // Left out beside the character it is named, as one they would expect.
  const dear = 'xp = 100, count = 40';
  const left = run('POS = { 0.54, 0.56 }', world(19, dear));
  assert.equal(left.nearby.length, 1, left.class);
  assert.match(left.nearby[0], /^p700 Divine Errand: giver 0 yd away; .*; a class quest: it would take 2\d\.\d% off the plan's experience an hour, 5% at most$/);
  assert.deepEqual(run(`${OFF} POS = { 0.54, 0.56 }`, world(19, dear)).nearby, []);
  assert.ok(!quests(planned(world(10)).line).includes(700));
  assert.ok(quests(planned(world(10), 'ns.Route:SetOption("grey", true)').line).includes(700));
});

test('the pool\'s bound: a class quest is kept before those nearer the character\'s level, but not one above the level limit', () => {
  const kept = (level, option = '') => json(`${option} ns.Route.POOL_MAX = 6
    PLAN(true)
    RESULT = ns.Json.Encode(ns.Route:Diagnostics().pool)`, `${ERRAND} QUESTS[700].questLevel, XPS[700] = ${level}, { ${level}, 600 }`);
  // (The class quest is the one filed by its giver's zone.)
  assert.match(kept(12), /6 kept in 1 zones, 1 past the bound of 6; 1 of them filed by their giver's zone, 1 kept$/);
  assert.match(kept(12, OFF), /, 0 kept$/);
  assert.match(kept(18), /, 0 kept$/);
});

// AT(id): the character by that quest's giver. LOOK(id): what a look there
// finds, without the plan's own word on it. RULE(): what the class rule has
// of the plan now.
const LOOKS = `
  CAMPS(6)
  function AT(id) for area, l in pairs(NPCS[40000 + id].spawns) do GO(area == 15 and 1445 or 1413, l[1][1] / 100, l[1][2] / 100) end end
  function LOOK(id)
    local R, r, p = ns.Route, ns.Route:Current(), NPCS[40000 + id].spawns[17][1]
    AT(id)
    r.looks = { added = {}, refused = {} }
    R:AddLooked(r, { { id = id, name = QUESTS[id].name, level = 15, giver = "Giver " .. id, at = { zone = "The Barrens", x = p[1], y = p[2] } } })
    return R:Diagnostics().looksRefused or (r.stops["t" .. id] and "joined" or "nothing said")
  end
  function RULE() return ns.Route:Diagnostics().classQuests end
`;

test('joining later: a class quest a look finds needs only what the 5% still leaves, near the route, though the plan left it out; what it costs counts', () => {
  const out = json(`
    local R, a, r = ns.Route, {}, PLAN(true)
    -- (Found only now: after the plan.)
    CLASS(700, "One", { 54, 60 }, { 56, 60 }, 600, { count = 5 })
    CLASS(701, "Two", { 54, 61 }, { 56, 61 }, 600, { count = 5 })
    CLASS(702, "Three", { 54, 62 }, { 56, 62 }, 300, { count = 5 })
    CLASS(703, "Far", { 54, 58 }, nil, 300)
    CLASS(704, "Worth It", { 54, 56 }, { 56, 56 }, 3000, { count = 5 })
    JOB(710, "Any Other", { 54, 60 }, { 56, 60 }, 600, { count = 5 })
    -- (Handed in deep in Dustwallow Marsh.)
    NPCS[45703].spawns = { [15] = { { 80, 60 } } }
    a.rule = r.classRule or false
    a.any = LOOK(710)
    R:SetOption("classQuests", false)
    a.off = LOOK(700)
    r.notKept = { 700, 710 }
    a.anyLeft, a.offLeft = LOOK(710), LOOK(700)
    R:SetOption("classQuests", true)
    a.far = LOOK(703)
    a.one, a.after1 = LOOK(700), RULE()
    a.three = LOOK(702)
    a.two, a.after2 = LOOK(701), RULE()
    a.none, a.worth, a.last = LOOK(702), LOOK(704), RULE()
    a.err = R.lastError or false
    RESULT = ns.Json.Encode(a)`, LOOKS);
  assert.equal(out.rule, false, 'the plan knew no class quest');
  assert.match(out.any, /^p710 Any Other: 168 xp\/min over 3\.6 min, bar 237$/);
  assert.match(out.off, /^p700 One: 168 xp\/min over 3\.6 min, bar 237$/);
  assert.deepEqual([out.anyLeft, out.offLeft], ['nothing said', 'nothing said'], 'left out by the plan: not weighed again');
  assert.match(out.far, /^p703 Far: a class quest \d\d\.\d min of travel away$/);
  assert.deepEqual([out.one, out.two, out.worth], ['joined', 'joined', 'joined']);
  // (Its bar: what is left of the 5%; nothing left, the bar of any other.)
  assert.equal(out.three, 'p702 Three: 83 xp/min over 3.6 min, bar 182');
  assert.equal(out.none, 'p702 Three: 90 xp/min over 3.3 min, bar 237');
  assert.match(out.after1, /^on; in the plan: 700 One \(for less than its bar\); they take 2\.8% off its experience an hour, 5% at most;/);
  assert.match(out.after2, /; they take 4\.8% off its experience an hour, 5% at most;/);
  assert.match(out.last, /704 Worth It, /);
  assert.equal(out.err, false);
});

test('what the 5% leaves (Route.ClassBar): by the plan without its class quests, over its least, less what they and those that joined already cost', () => {
  const out = json(`
    local R, a = ns.Route, {}
    -- 100 minutes and 30,000 XP, 300 a minute: with 5% off, 285.
    local r = { xp = 30000, minutes = 100, minMinutes = 45 }
    local function bars(...) local l = {} for i, m in ipairs({ ... }) do l[i] = math.floor(R.ClassBar(r, m) * 100 + 0.5) / 100 end return l end
    a.free, a.plain, a.asClass = bars(4, 5, 10, 20), R.PlanBar(r, { detour = 1 }), R.PlanBar(r, { detour = 1, class = true, added = 10 })
    a.long = R.PlanBar(r, { detour = 1, class = true, added = 300 })
    R.ClassJoined(r, 700, 500, 5)
    a.joined, a.rule = bars(4, 5, 10), r.classRule
    -- One the plan took: 500 XP for 5 minutes, already in the plan's numbers.
    r = { xp = 30500, minutes = 105, minMinutes = 45, classRule = { base = 300, xp = 30500, minutes = 105, taken = { 700 }, left = {} } }
    a.taken = bars(4, 5, 10)
    -- Shorter than its least: its free minutes cost nothing.
    r = { xp = 9000, minutes = 30, minMinutes = 45 }
    a.short = bars(10, 15, 20)
    RESULT = ns.Json.Encode(a)`);
  // (285 x 110 - 30000) / 10 = 135: what 10 minutes more have to give; nothing while the 5% has room for them.
  assert.deepEqual(out.free, [0, 0, 135, 210]);
  assert.deepEqual([out.plain, out.asClass, out.long], [225, 135, 225], 'never more than the bar of any other');
  assert.deepEqual(out.joined, [141.25, 170, 227.5]);
  assert.deepEqual(out.taken, out.joined);
  assert.deepEqual(out.rule, { base: 300, xp: 30500, minutes: 105, taken: [700], left: [] });
  assert.deepEqual(out.short, [0, 0, 25]);
});

test('a class quest offered since the plan was made: found by its giver or after a hand-in, a green one too, and planned; any other of its worth is not', () => {
  // (999, that opens them, is done only after the plan: nothing says so before.)
  const run = (how, option = '') => json(`
    ${option}
    local a, r = PLANNED(true)
    a.first = a.line
    DONE_SET[999], DONE[#DONE + 1] = true, 999
    ${how}
    RUN_FRAMES(400)
    a.line, a.class, a.looks, a.refused = LINE(r), RULE(), r.looks and r.looks.n or 0, ns.Route:Diagnostics().looksRefused or false
    a.err, a.green = ns.Route.lastError or false, ns.Route.IsGreen(QUESTS[700].questLevel, LEVEL)
    RESULT = ns.Json.Encode(a)`, `${LOOKS}
    CLASS(700, "Divine Errand", { 54, 60 }, { 56, 60 }, 600, { count = 5, after = 999 })
    JOB(710, "Any Other", { 54, 60 }, { 56, 60 }, 600, { count = 5, after = 999 })
    ${how.includes('green') ? 'QUESTS[700].questLevel, XPS[700][1] = 10, 10' : ''}`);
  for (const how of ['AT(700)', 'AT(700) -- green', 'AT(111) ACCEPT(111, "Camp 1", 15) TURN_IN(111) AT(700)']) {
    const out = run(how);
    assert.ok(!quests(out.first).includes(700) && out.looks > 0, `${how}: ${out.looks} looks`);
    assert.equal(out.green, how.includes('green'));
    assert.deepEqual([quests(out.line).includes(700), quests(out.line).includes(710), out.err], [true, false, false], `${how}: ${out.refused}`);
    // (The green one is grey a level up, so half the plan's rate does: last chance.)
    assert.match(out.class, out.green ? /^on; in the plan: 700 Divine Errand;/ : /^on; in the plan: 700 Divine Errand \(for less than its bar\);/);
    assert.match(out.refused, /^p710 Any Other: \d+ xp\/min over [\d.]+ min, bar \d+$/);
  }
  assert.ok(!quests(run('AT(700)', OFF).line).includes(700));
});

test('picked up by the player, hours of killing for its items: by what the 5% leaves, not by the bar of any other quest, and what it costs counts', () => {
  // 55 kills for 11 items, 23 minutes, against a plan of 105.
  const run = (xp, option = '', camps = 11) => json(`
    ${option}
    local r = PLAN(true)
    r.stale = nil
    ACCEPT(705, "Divine Parts", 15)
    RESULT = ns.Json.Encode({ joined = r.stops.o705 ~= nil, class = RULE(), text = ns.Route:StaleText(r) or false, taken = r.classRule and r.classRule.taken or {} })`, `
    CAMPS(${camps})
    CLASS(705, "Divine Parts", { 54, 58 }, { 56, 58 }, ${xp}, { after = 999 })
    ITEMS[80705] = { name = "Rare Part", npcDrops = { 50705 } }
    QUESTS[705].objectives, QUESTS[705].objectivesText = { nil, nil, { { 80705 } } }, "Bring 11 Rare Part."
    local get = LibQuestieDB.Support.Get
    LibQuestieDB.Support = { Get = function(name) return name == "QuestieClassicItemDrops" and { wowheadData = "return { [80705] = { [50705] = 20.0 } }" } or get(name) end }
    function RULE() return ns.Route:Diagnostics().classQuests end`);
  const out = run(5600);
  assert.deepEqual([out.joined, out.text, out.taken], [true, false, [705]]);
  assert.match(out.class, /705 Divine Parts \(for less than its bar\); they take 4\.8% off its experience an hour, 5% at most;/);
  // In a plan of 19 minutes they are free up to its least; by the bar of any other quest they are not.
  assert.deepEqual(run(600, '', 2).joined, true);
  assert.equal(run(600, OFF, 2).joined, false);
  for (const less of [run(5300), run(5600, OFF)]) {
    assert.equal(less.joined, false);
    assert.equal(less.text, 'Out of date: you picked up Divine Parts, which the route leaves out: about 55 kills for 11 Rare Part (drops 20% of the time).');
  }
});

test('the checkbox: on by default, saved, its label and tip in both languages, beside the elite quests\'', () => {
  const run = (locale) => json(`
    ns.UI:Show()
    ns.RouteUI:ShowView()
    ns.RouteUI:RefreshView()
    local p = ns.RouteUI.viewParts
    local a = { default = ns.Route:Option("classQuests"), box = p.classQuests.checked and true or false, label = p.classQuests.label.text, tip = ns.L.ROUTE_OPT_CLASS_TIP,
      row = { p.classQuests.points[1][3], p.easyElites.points[1][3] } }
    p.classQuests:SetChecked(false)
    p.classQuests.scripts.OnClick(p.classQuests)
    a.after = ns.db.routeOptions.classQuests
    ns.Route:SetOption("classQuests", true)
    ns.RouteUI:RefreshView()
    a.shown = p.classQuests.checked
    RESULT = ns.Json.Encode(a)`, ERRAND, { LOCALE: locale });
  const en = run('enUS');
  assert.deepEqual([en.default, en.box, en.after, en.shown, en.label], [true, true, false, true, 'Plan class quests']);
  assert.equal(en.row[0], en.row[1]);
  assert.match(en.tip, /at most 5% of the plan's experience an hour\. With this off they are planned by their experience alone\.$/);
  const es = run('esES');
  assert.equal(es.label, 'Planear misiones de clase');
  assert.match(es.tip, /como mucho un 5% de la experiencia por hora del plan\. Con esto desactivado se planean solo por su experiencia\.$/);
});
