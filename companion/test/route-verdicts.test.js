// Verdicts: why the plan left each candidate out (Route.Select's
// info.verdicts, /ia datos, the zones ahead), and one trip across the sea
// that counts the quests of every zone it covers (Route.SeaTrips). The
// owner's plan of 2026-12-21: a poor two-quest hub a long flight away was
// taken while two zones across the sea with two quests each were not, and
// nothing said why. Each zone map is 4000 yd across: one map unit is 40 yd.
import test from 'node:test';
import assert from 'node:assert/strict';
import { runLua } from './helpers.js';
import { BOOT, ROUTE_FILES, ROUTE_PRELUDE } from './route-game.js';

// Route.Select on stops made by hand, as in route-last-chance.test.js: level
// 53 at (50, 50) in Ashenvale, the lone-quest rule on. SEL returns the
// quests kept, the verdicts by quest ("why/kind"), the lines of /ia datos
// and those of the zones ahead.
const SEL = `
  LEVEL = 53
  local P = ns.Route.Place
  local here = P(1440, 50, 50)
  function QS(list, id, map, x, y, xp, minutes, extra)
    for _, kind in ipairs({ "objective", "turnin" }) do
      local s = P(map, x, y)
      s.id, s.kind, s.q, s.title, s.lvl, s.rel, s.xp = (kind == "objective" and "o" or "t") .. id, kind, id, "Q" .. id, 53, 0, xp
      s.minutes = kind == "objective" and minutes or 0.5
      if kind == "turnin" then s.afterObjective = true end
      for k, v in pairs(extra or {}) do s[k] = v end
      list[#list + 1] = s
    end
  end
  function SEL(build, o)
    local list = {}
    build(list)
    o = o or {}
    local kept, _, info = ns.Route.Select(list, here, { level = 53, minMinutes = o.min or 10, horizon = o.horizon or 180 })
    local r = { outlook = info.outlook, verdicts = info.verdicts, stops = {} }
    local q, seen, why = {}, {}, {}
    for _, s in ipairs(kept) do if not seen[s.q] then seen[s.q] = true; q[#q + 1] = s.q end end
    table.sort(q)
    for _, e in ipairs(info.verdicts and info.verdicts.list or {}) do why["q" .. e.q] = e.why .. (e.kind and ("/" .. e.kind) or "") end
    local lines, more = ns.Route.VerdictLines(r)
    return { q = q, why = why, lines = lines or {}, more = more or 0, n = info.verdicts and info.verdicts.n or 0, zones = ns.Route:ZonesAhead(r) }
  end
  -- Two quests of 20,000 by the character: past a least of 10 minutes, about 1,800 XP/min.
  function HUB(list) QS(list, 1, 1440, 51, 50, 20000, 10); QS(list, 2, 1440, 52, 50, 20000, 10) end
`;
const sel = (build, opts = '{}', locale = 'enUS') => JSON.parse(runLua(BOOT + 'LONE_RULE_ON()\n' + SEL
  + `RESULT = ns.Json.Encode(SEL(function(list) ${build} end, ${opts}))`, { LOCALE: locale }, ROUTE_FILES, ROUTE_PRELUDE));
const zone = (out, name) => out.zones.find((l) => l.includes(name));

test('a quest under its bar: its rate with the rides, the bar and which one, in /ia datos and in the zone\'s line instead of the zone\'s rate, in both languages', () => {
  // On a poor plan (about 530 XP/min, little more than killing creatures would earn): 75% of it all the same.
  const poor = `QS(list, 1, 1440, 51, 50, 3000, 5); QS(list, 2, 1440, 52, 50, 3000, 5); QS(list, 9, 1413, 50, 50, 6000, 6)`;
  const en = sel(poor);
  assert.deepEqual(en.q, [1, 2]);
  assert.deepEqual(en.why, { q9: 'bar/share' });
  assert.match(en.lines[0], /^9 Q9 \(The Barrens\): \d+ xp\/min with the rides, bar 401 \(75% of the plan's rate\)$/);
  assert.match(zone(en, 'The Barrens'), /1 quests · about 6,000 XP · not in this plan: \d+ XP\/min with the rides, well under the rest of the plan \(its bar: 401\)$/);
  assert.doesNotMatch(zone(en, 'The Barrens'), /XP\/hour/);
  assert.match(zone(en, 'Ashenvale'), /XP\/hour · you are here/, 'a zone in the plan keeps its line');
  const es = sel(poor, '{}', 'esES');
  assert.match(zone(es, 'The Barrens'), /fuera de este plan: \d+ PX\/min con los viajes, muy por debajo del resto del plan \(su mínimo: 401\)$/);
  // Under 75% of a rich plan's rate.
  const rich = `HUB(list); QS(list, 9, 1413, 50, 50, 16000, 6)`;
  const share = sel(rich);
  assert.deepEqual(share.why, { q9: 'bar/share' });
  assert.match(share.lines[0], /^9 Q9 \(The Barrens\): \d+ xp\/min with the rides, bar 1,\d{3} \(75% of the plan's rate\)$/);
  assert.match(zone(share, 'The Barrens'), /not in this plan: \d+ XP\/min with the rides, well under the rest of the plan \(its bar: 1,\d{3}\)$/);
  assert.match(zone(sel(rich, '{}', 'esES'), 'The Barrens'), /muy por debajo del resto del plan \(su mínimo: 1\.\d{3}\)$/);
});

test('a lone quest far away while the plan is under its least; two there go in, however poor', () => {
  const lone = `QS(list, 1, 1440, 51, 50, 4000, 4); QS(list, 9, 1413, 50, 50, 14000, 6)`;
  const en = sel(lone, '{ min = 45 }');
  assert.deepEqual(en.why, { q9: 'lone' });
  assert.match(en.lines[0], /^9 Q9 \(The Barrens\): \d+ xp\/min with the rides, a lone quest far away while the plan is under its 45 minutes$/);
  assert.match(zone(en, 'The Barrens'), /not in this plan: \d+ XP\/min with the rides, but a lone quest far away: a plan under 45 min goes far only for a hub \(2 quests or more in one zone\)$/);
  assert.match(zone(sel(lone, '{ min = 45 }', 'esES'), 'The Barrens'), /es una misión suelta lejana: un plan de menos de 45 min/);
  const two = sel(`QS(list, 1, 1440, 51, 50, 4000, 4); QS(list, 8, 1413, 50, 50, 1500, 6); QS(list, 9, 1413, 51, 50, 1500, 6)`, '{ min = 45 }');
  assert.deepEqual(two.q, [1, 8, 9]);
  assert.deepEqual(two.why, []);
});

test('no room: worth its bar, but past the plan\'s length', () => {
  const build = `HUB(list); QS(list, 9, 1440, 70, 50, 60000, 20)`;
  const en = sel(build.replace('60000, 20', '18000, 8'), '{ horizon = 28 }');
  assert.deepEqual(en.q, [1, 2]);
  assert.deepEqual(en.why, { q9: 'room/time' });
  assert.match(en.lines[0], /^9 Q9 \(Ashenvale\): 1,\d{3} xp\/min with the rides, passed its bar \(1,\d{3}\), no room in 28 minutes$/);
  // Its zone is in the plan: in another zone, the line says it.
  const far = (locale) => zone(sel(`HUB(list); QS(list, 9, 1413, 50, 50, 60000, 8)`, '{ horizon = 28 }', locale), 'The Barrens');
  assert.match(far('enUS'), /not in this plan: \d,\d{3} XP\/min with the rides, worth it, but there is no room for it in 28 min$/);
  assert.match(far('esES'), /vale la pena, pero no cabe en 28 min$/);
});

test('a quest only on the way and not near; its zone\'s own words in both languages', () => {
  const build = `HUB(list); QS(list, 9, 1413, 50, 50, 5000, 6, { onWay = "elite" })`;
  const en = sel(build);
  assert.deepEqual(en.why, { q9: 'way/far' });
  assert.match(en.lines[0], /^9 Q9 \(The Barrens\): only on the way \(green, easy elite, dungeon, rare or above the limit\), and not near the plan$/);
  // Such a quest is no work waiting in a zone: The Barrens has no line of its own. The words, on a zone that had one:
  assert.equal(zone(en, 'The Barrens'), undefined);
  const words = (locale) => runLua(BOOT + `RESULT = ns.Route:ZonesAhead({ outlook = { { name = "The Barrens", min = 53, max = 53, quests = 1, xp = 5000,
    perHour = 9000, chosen = false, why = "horizon", verdict = { why = "way", kind = "far" } } } })[1]`, { LOCALE: locale }, ROUTE_FILES, ROUTE_PRELUDE);
  assert.match(words('enUS'), /about 5,000 XP · not in this plan: only taken on the way, and it isn't near this route$/);
  assert.match(words('esES'), /fuera de este plan: solo se hace de paso, y no queda cerca de esta ruta$/);
});

test('work spread over zones the plan does not visit; a quest that left its group and is not worth it alone', () => {
  const out = sel(`HUB(list)
    QS(list, 9, 1413, 50, 50, 30000, 6)
    local p = ns.Route.Place(1413, 50, 50)
    p.id, p.kind, p.q, p.title, p.lvl, p.rel, p.xp, p.minutes, p.split = "p9", "pickup", 9, "Q9", 53, 0, 30000, 0.5, { { "Tanaris" } }
    list[#list + 1] = p
    QS(list, 7, 1440, 53, 50, 17000, 5, { group = "G1" })
    QS(list, 8, 1440, 55, 50, 500, 5, { group = "G1" })`);
  assert.equal(out.why.q9, 'split');
  assert.ok(out.lines.includes("9 Q9 (The Barrens): its work is spread over zones the plan doesn't visit"), out.lines.join('\n'));
  assert.ok(out.q.includes(7) && !out.q.includes(8), out.q.join());
  assert.match(out.lines.find((l) => l.startsWith('8 ')), /^8 Q8 \(Ashenvale\): \d+ xp\/min with the rides, bar \d,\d{3} \(75% of the plan's rate\); left group G1$/);
});

test('every reason has its words, in the view in both languages and in /ia datos', () => {
  const run = (locale) => JSON.parse(runLua(BOOT + `
    local out = {}
    for _, e in ipairs({ { "bar", "share" }, { "bar", "last" }, { "bar", "kept" }, { "bar", "close" }, { "lone" },
      { "sea" }, { "sea", "back" }, { "room", "time" }, { "room", "stops" }, { "split" }, { "group" }, { "way", "far" }, { "way", "notWorth" }, { "near" },
      { "opener" }, { "crossings" }, { "crossings", "both" }, { "order" }, { "swap" }, { "none" }, { "away" } }) do
      local v = { why = e[1], kind = e[2], ratio = 446.2, bar = 459, n = 1, q = 5 }
      out[#out + 1] = { ns.Route.VerdictText(v) or false, ns.Route.VerdictDiag(v) or false }
    end
    out[#out + 1] = { ns.Route.VerdictText({ why = "bar", kind = "share", ratio = 458.8, bar = 459.1 }), "" }
    RESULT = ns.Json.Encode(out)`, { LOCALE: locale }, ROUTE_FILES, ROUTE_PRELUDE));
  const en = run('enUS'), es = run('esES');
  assert.equal(new Set(en.map((e) => e[0])).size, 22, JSON.stringify(en));
  assert.equal(new Set(es.map((e) => e[0])).size, 22, JSON.stringify(es));
  for (let i = 0; i < en.length; i++) assert.notEqual(en[i][0], es[i][0]);
  assert.equal(new Set(en.map((e) => e[1])).size, 22);
  assert.equal(en[0][0], '446 XP/min with the rides, well under the rest of the plan (its bar: 459)');
  assert.equal(en[0][1], '446 xp/min with the rides, bar 459 (75% of the plan\'s rate)');
  assert.doesNotMatch(JSON.stringify([en, es]), /killing|floor|matar/);
  // (A verdict saved by an older version, by a bar that is gone.)
  assert.equal(runLua(BOOT + 'RESULT = ns.Route.VerdictText({ why = "bar", kind = "mobs", ratio = 446.2, bar = 459 })', {}, ROUTE_FILES, ROUTE_PRELUDE), en[0][0]);
  assert.equal(en[5][1], 'across the sea, the trip has 1 quest with work, needs 3 (446 xp/min with the rides)');
  assert.equal(en[21][0], '458.8 XP/min with the rides, well under the rest of the plan (its bar: 459.1)', 'a miss by a hair keeps its decimal');
  assert.doesNotMatch(JSON.stringify([en, es]), /\u2014/);
});

test('the verdicts kept with the plan are 25 at most, the best rates first, the rest counted; every candidate left out has one, once', () => {
  const out = sel(`HUB(list); for i = 1, 40 do QS(list, 100 + i, 1413, 10 + i * 2, 50, 100 * i, 30) end`);
  assert.deepEqual(out.q, [1, 2]);
  assert.equal(out.n, 40);
  assert.equal(out.lines.length, 25);
  assert.equal(out.more, 15);
  const rates = out.lines.map((l) => Number(/: ([\d,]+) xp\/min/.exec(l)[1].replace(',', '')));
  assert.deepEqual(rates, [...rates].sort((a, b) => b - a));
  assert.equal(new Set(out.lines.map((l) => l.split(' ')[0])).size, 25);
});

// Whole plans in the world of route-cross.test.js, with Duskwood next to
// Stranglethorn Vale: level 48 in the Barrens, 570 yd from the Ratchet dock,
// the lone-quest rule on. JOB: a quest in the log worth `xp`.
const SEA = `
  for k in pairs(QUESTS) do QUESTS[k] = nil end
  LOG, COMPLETE, NEXT_WAYPOINT, UIMAP, ONMAP, OBJECTIVES = {}, {}, {}, {}, {}, {}
  LEVEL = 48
  MAPS[1411] = { name = "Durotar", mapType = 3, parentMapID = 1414, ox = 8000, oy = 8000 }
  MAPS[1434] = { name = "Stranglethorn Vale", mapType = 3, parentMapID = 1415, ox = 0, oy = 16000, c = 0 }
  MAPS[1431] = { name = "Duskwood", mapType = 3, parentMapID = 1415, ox = 0, oy = 12000, c = 0 }
  MAPS[1420] = { name = "Tirisfal Glades", mapType = 3, parentMapID = 1415, ox = -4000, oy = -8000, c = 0 }
  AREAS[14], AREAS[33], AREAS[85], AREAS[10] = "Durotar", "Stranglethorn Vale", "Tirisfal Glades", "Duskwood"
  AREA_OF[1411], AREA_OF[1434], AREA_OF[1420], AREA_OF[1431] = 14, 33, 85, 10
  MAP, POS, ZONE, SUBZONE = 1413, { 0.55, 0.5 }, "The Barrens", ""
  local XP = {}
  GetQuestLogRewardXP = function(id) return XP[id] or 900 end
  function JOB(id, name, map, x, y, xp, complete) ADD_QUEST(id, name, map, x, y, complete, 48); XP[id] = xp end
`;
// This side: a small hub here, and a two-quest hub far off worth about 260 XP/min.
const SIDE = `
  JOB(1, "Camp Job 1", 1413, 0.56, 0.5, 5000)
  JOB(2, "Camp Job 2", 1413, 0.57, 0.5, 5000)
  JOB(11, "Far Job 1", 1446, 0.50, 0.7, 5500)
  JOB(12, "Far Job 2", 1446, 0.52, 0.7, 5500)
`;
const VALE = `JOB(21, "Vale Job 1", 1434, 0.40, 0.2, 7000); JOB(22, "Vale Job 2", 1434, 0.42, 0.2, 7000)\n`;
const WOOD = `JOB(23, "Wood Job", 1431, 0.40, 0.7, 7000); JOB(24, "Wood Report", 1431, 0.42, 0.72, 5000, true)\n`;
const plan = (before, script = '', locale = 'enUS') => JSON.parse(runLua(SEA + before + BOOT + `LONE_RULE_ON()
  ${script}
  local r = PLAN(true)
  local d = ns.Route:Diagnostics()
  local q, seen, cross, blocks = {}, {}, 0, {}
  for _, st in ipairs(r.steps) do
    local s = st.stop and r.stops[st.stop]
    if s and not seen[s.q] then seen[s.q] = true; q[#q + 1] = s.q end
    if s then blocks[s.zone] = s.block end
    if st.kind == "cross" then cross = cross + 1 end
  end
  RESULT = ns.Json.Encode({ path = ns.Route.ZonePath(r), q = q, cross = cross, blocks = blocks, seeds = #(r.seeds or {}), verdicts = d.verdicts or {},
    zones = ns.Route:ZonesAhead(r), outlook = d.outlook, minutes = r.minutes })`,
{ LOCALE: locale }, ROUTE_FILES, ROUTE_PRELUDE));

test('one trip across the sea counts the quests of all its zones: two in the Vale, one and a hand-in in Duskwood, one crossing, before the poorer hub far off on this side', () => {
  const out = plan(SIDE + VALE + WOOD);
  assert.equal(out.cross, 1, out.path);
  assert.equal(out.path, 'The Barrens > Stranglethorn Vale > Duskwood');
  assert.deepEqual([...out.q].sort((a, b) => a - b), [1, 2, 21, 22, 23, 24]);
  // Its zones are in the plan, each a block of its own with its place.
  assert.match(zone(out, 'Stranglethorn Vale'), /^\|cff66ccff>\|r/);
  assert.match(zone(out, 'Duskwood'), /^\|cff66ccff>\|r .*XP\/hour/);
  assert.ok(out.blocks['Stranglethorn Vale'] < out.blocks.Duskwood, JSON.stringify(out.blocks));
  assert.equal(out.seeds, 3);
  // As it was: no choice covered two zones, so none had three quests with work, and the poorer hub was the plan.
  const before = plan(SIDE + VALE + WOOD, 'ns.Route.SEA_ZONES = 1');
  assert.equal(before.cross, 0, before.path);
  assert.equal(before.path, 'The Barrens > Tanaris');
});

test('a trip of fewer than three quests with work is not taken, and says so: the count is the trip\'s, over its zones', () => {
  const two = plan(SIDE + VALE);
  assert.equal(two.cross, 0, two.path);
  const line = two.verdicts.find((l) => l.startsWith('21 '));
  assert.match(line, /^21 Vale Job 1 \(Stranglethorn Vale\): across the sea, the trip has 2 quests with work, needs 3 \([\d,]+ xp\/min with the rides\); 2 quests together$/);
  assert.match(zone(two, 'Stranglethorn Vale'), /not in this plan: across the sea, and the trip has only 2 of the 3 quests with work it needs$/);
  assert.match(two.outlook.find((l) => l.includes('Stranglethorn')), /xp\/h; left out: 21 across the sea, the trip has 2 quests with work, needs 3/);
  assert.match(zone(plan(SIDE + VALE, '', 'esES'), 'Stranglethorn Vale'),
    /fuera de este plan: al otro lado del mar, y el viaje solo tiene 2 de las 3 misiones con trabajo que necesita$/);
  // One in each of two zones: the trip has two.
  const split = plan(SIDE + `JOB(21, "Vale Job", 1434, 0.40, 0.2, 9000); JOB(23, "Wood Job", 1431, 0.40, 0.7, 9000)`);
  assert.equal(split.cross, 0, split.path);
  assert.match(split.verdicts.find((l) => l.startsWith('23 ')), /the trip has 2 quests with work, needs 3 .*; with Stranglethorn Vale \+ Duskwood; 2 quests together$/);
});

test('a tour across of three far-apart single quests is left out on its own rides, and the verdict says so', () => {
  const out = plan(SIDE + `
    JOB(21, "Vale Job", 1434, 0.4, 0.2, 5000)
    JOB(23, "Wood Job", 1431, 0.4, 0.2, 5000)
    JOB(25, "Glade Job", 1420, 0.4, 0.2, 5000)`);
  assert.equal(out.cross, 0, out.path);
  const line = out.verdicts.find((l) => l.startsWith('25 '));
  assert.match(line, /^25 Glade Job \(Tirisfal Glades\): \d+ xp\/min with the rides, bar \d+ \(.+\); with .+ \+ .+ \+ .+; 3 quests together$/);
  assert.match(zone(out, 'Tirisfal Glades'), /not in this plan: \d+ XP\/min with the rides, well under the rest of the plan \(its bar: \d+\)/);
});

test('hand-ins alone across never pull the route, in however many zones and however rich', () => {
  const out = plan(SIDE + `
    JOB(21, "Vale Report 1", 1434, 0.40, 0.2, 20000, true); JOB(22, "Vale Report 2", 1434, 0.42, 0.2, 20000, true)
    JOB(23, "Wood Report 1", 1431, 0.40, 0.7, 20000, true); JOB(24, "Wood Report 2", 1431, 0.42, 0.72, 20000, true)`);
  assert.equal(out.cross, 0, out.path);
  assert.match(out.verdicts.find((l) => l.startsWith('21 ')), /across the sea, the trip has 0 quests with work, needs 3/);
  // With two quests with work beside them: still two.
  const two = plan(SIDE + VALE + `JOB(23, "Wood Report 1", 1431, 0.40, 0.7, 20000, true); JOB(24, "Wood Report 2", 1431, 0.42, 0.72, 20000, true)`);
  assert.equal(two.cross, 0, two.path);
});

test('a trip covers SEA_ZONES zones at most, and the plan again keeps it', () => {
  const four = SIDE + `
    MAPS[1433] = { name = "Redridge Mountains", mapType = 3, parentMapID = 1415, ox = 4000, oy = 12000, c = 0 }
    AREAS[44] = "Redridge Mountains"; AREA_OF[1433] = 44
    JOB(21, "Vale Job", 1434, 0.4, 0.1, 9000); JOB(23, "Wood Job", 1431, 0.5, 0.9, 9000); JOB(26, "Ridge Job", 1433, 0.1, 0.9, 9000)`;
  const three = plan(four);
  assert.equal(three.cross, 1, three.path);
  for (const q of [21, 23, 26]) assert.ok(three.q.includes(q), three.path);
  assert.equal(plan(four, 'ns.Route.SEA_ZONES = 2').cross, 0, 'two zones hold two quests with work only');
  const again = plan(four, 'PLAN(true)');
  assert.deepEqual(again.q, three.q);
});

// A quest whose giver and hand-in are in the Barrens and whose creatures are in the Vale.
const THERE_AND_BACK = `
  NPCS[40031] = { name = "Giver 31", friendlyToFaction = "H", spawns = { [17] = { { 60, 60 } } } }
  NPCS[50031] = { name = "Beast 31", spawns = { [33] = { { 41, 21 }, { 42, 21 } } } }
  QUESTS[31] = QUEST_ROW("Bring It Home", 17, 48, 40031, { objectives = { { { 50031 } } }, finishedBy = { { 40031 } } })
  QUESTS[31].requiredLevel = 40
`;

test('a quest given and handed in on this side and worked across, in a zone the plan crosses once to: all its stops go into one place of the order, so it is never weighed, and the verdict says it is on both sides', () => {
  const out = plan(SIDE + VALE + WOOD + THERE_AND_BACK);
  assert.equal(out.cross, 1, out.path);
  assert.match(out.path, /Stranglethorn Vale/);
  assert.ok(!out.q.includes(31), out.q.join());
  assert.equal(out.verdicts.find((l) => l.startsWith('31 ')),
    '31 Bring It Home (The Barrens): its stops are on both sides of the sea: placed together they would need more than 2 crossings');
  // With room for a third crossing it goes in somewhere, so it is weighed: its rate, not the crossings.
  const three = plan(SIDE + VALE + WOOD + THERE_AND_BACK, 'ns.Route.CROSS_MAX = 3');
  const line = three.verdicts.find((l) => l.startsWith('31 '));
  assert.ok(three.q.includes(31) || /across the sea again|xp\/min with the rides/.test(line), line);
});

// Route.Select on stops by hand with the sea between, the character in the
// Barrens. STOP: one stop; FOLLOW: a quest that opens with hand-in `after`,
// all of it in one place.
const STOPS = `
  local function STOP(kind, id, map, x, y, xp, minutes, extra)
    local s = ns.Route.Place(map, x, y)
    s.id, s.kind, s.q, s.title, s.lvl, s.rel, s.xp, s.minutes = kind:sub(1, 1) .. id, kind, id, "Q" .. id, 48, 0, xp, minutes
    for k, v in pairs(extra or {}) do s[k] = v end
    list[#list + 1] = s
  end
  local function FOLLOW(id, after, map, x, y)
    STOP("pickup", id, map, x, y, 20000, 0.5, { afterTurnin = after, predicted = true, depth = 1 })
    STOP("objective", id, map, x, y, 20000, 5)
    STOP("turnin", id, map, x, y, 20000, 0.5, { afterObjective = true })
  end
`;
const byHand = (build, locale = 'enUS') => JSON.parse(runLua(SEA + BOOT + `LONE_RULE_ON()
  local list = {}
  ${STOPS}
  ${build}
  local here = ns.Route.Place(1413, 55, 50)
  local kept, _, info = ns.Route.Select(list, here, { level = 48, minMinutes = 10, horizon = 180 })
  local has, r = {}, { outlook = info.outlook, verdicts = info.verdicts, stops = {} }
  for _, s in ipairs(kept) do has["q" .. s.q] = true end
  local why, text = {}, {}
  for _, e in ipairs(info.verdicts and info.verdicts.list or {}) do
    why["q" .. e.q] = e.why .. (e.kind and ("/" .. e.kind) or "")
    text["q" .. e.q] = ns.Route.VerdictText(e)
  end
  RESULT = ns.Json.Encode({ has = has, why = why, text = text, lines = ns.Route.VerdictLines(r) or {} })`, { LOCALE: locale }, ROUTE_FILES, ROUTE_PRELUDE));
// A hub of three across, and quest 5 worked there and handed in back here: the plan goes there and back.
const HUB_AND_BACK = `
  for i = 1, 3 do
    STOP("objective", 20 + i, 1434, 40 + i, 20, 20000, 5)
    STOP("turnin", 20 + i, 1434, 40 + i, 20, 20000, 0.5, { afterObjective = true })
  end
  STOP("objective", 5, 1434, 45, 20, 40000, 5)
  STOP("turnin", 5, 1413, 60, 40, 40000, 0.5, { afterObjective = true })
`;

test('a follow-up all across the sea, opened by a hand-in back on this side: with the crossings unlimited it goes in, so "crossings"', () => {
  const out = byHand(HUB_AND_BACK + 'FOLLOW(6, "t5", 1434, 50, 20)');
  assert.ok(out.has.q5 && out.has.q21, JSON.stringify(out));
  assert.equal(out.why.q6, 'crossings');
  assert.deepEqual(out.lines, ['6 Q6 (Stranglethorn Vale): would need more than 2 crossings']);
  assert.equal(out.text.q6, 'it would need more than 2 sea crossings');
});

test('a quest that goes in nowhere, whatever the crossings, is not called a crossings case: a follow-up here, opened by a hand-in across, its area already in the route before the crossing', () => {
  // (On one continent a follow-up goes with the area of its opener; across the sea, with the area of its own place.)
  const build = `
    STOP("objective", 1, 1413, 56, 50, 20000, 5); STOP("turnin", 1, 1413, 56, 50, 20000, 0.5, { afterObjective = true })
    for i = 1, 3 do
      STOP("objective", 20 + i, 1434, 40 + i, 20, 20000, 5)
      STOP("turnin", 20 + i, 1434, 40 + i, 20, 20000, 0.5, { afterObjective = true })
    end
    FOLLOW(6, "t21", 1413, 56, 51)`;
  const out = byHand(build);
  assert.ok(out.has.q1 && out.has.q21, JSON.stringify(out));
  assert.equal(out.why.q6, 'order');
  assert.deepEqual(out.lines, ["6 Q6 (The Barrens): could not be placed in the plan's order"]);
  assert.equal(out.text.q6, "it could not be placed in the plan's order");
  assert.equal(byHand(build, 'esES').text.q6, 'no se pudo colocar en el orden del plan');
});
