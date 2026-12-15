// What a plan is worth and how long it is (Route.lua): the creatures a
// quest's work kills counted in its value (Route.KillXp, Route.WorkMinutes),
// the floor every choice passes (Route.Floor: killing creatures where the
// character stands), the plan's length between PLAN_MIN_MINUTES and
// PLAN_MAX_MINUTES, the note on a short plan, crossings for work only, the
// hearthstone's cost, the order reworked after the fill (Route.OrOpt), the
// last plan's quests kept only while worth it, and the looks on the way.
// Each zone map is 4000 yd across: one map unit is 40 yd.
import test from 'node:test';
import assert from 'node:assert/strict';
import { runLua } from './helpers.js';
import { BOOT, ROUTE_FILES, ROUTE_PRELUDE } from './route-game.js';

// (The floor on: BOOT turns it off for the other tests.)
const lua = (script, globals = {}, before = '') => runLua(before + BOOT + 'FLOOR_ON()\n' + script, globals, ROUTE_FILES, ROUTE_PRELUDE);
const json = (script, globals, before) => JSON.parse(lua(script, globals, before));

// Level 53 at (50, 50) in Ashenvale, mounted (11 yd/s). OFFER: a quest to
// pick up with a creature to kill 120 yd east of its giver, handed in there;
// the experience by the quest's level (the estimate: about 5,000 at 52-53)
// and 8 kills (no count in its text). Flight points known: Splintertree,
// the Crossroads, Orgrimmar, Gadgetzan, Camp Taurajo.
const WORLD = `
  for k in pairs(QUESTS) do QUESTS[k] = nil end
  LOG, COMPLETE, NEXT_WAYPOINT, UIMAP, ONMAP, OBJECTIVES = {}, {}, {}, {}, {}, {}
  LEVEL = 53
  MAP, POS, ZONE, SUBZONE = 1440, { 0.5, 0.5 }, "Ashenvale", ""
  ns.Route.Speed = function() return 11, 75 end
  GetQuestLogRewardXP = function() return nil end
  function OFFER(id, name, map, x, y, level, extra)
    local area = AREA_OF[map]
    NPCS[40000 + id] = { name = "Giver " .. id, friendlyToFaction = "H", spawns = { [area] = { { x, y } } } }
    NPCS[50000 + id] = { name = "Beast " .. id, spawns = { [area] = { { x + 3, y }, { x + 4, y } } } }
    local row = QUEST_ROW(name, area, level or 53, 40000 + id, { objectives = { { { 50000 + id } } }, finishedBy = { { 40000 + id } } })
    for k, v in pairs(extra or {}) do row[k] = v end
    QUESTS[id] = row
  end
  function QIDS(r)
    local out, seen = {}, {}
    for _, st in ipairs(r.steps) do
      local s = st.stop and r.stops[st.stop]
      if s and not seen[s.q] then seen[s.q] = true; out[#out + 1] = s.q end
    end
    return out
  end
  function IN_PLAN(r, q) return (r.stops["p" .. q] or r.stops["o" .. q] or r.stops["t" .. q]) ~= nil end
  function WAIT(seconds) RUN_FRAMES(math.floor(seconds / 0.016) + 1) end
`;
const FLIGHTS = `
  ns.Core:CharData().flights[1414].known = { { id = 1 }, { id = 2 }, { id = 3 }, { id = 5 }, { id = 6 } }
`;
// Review A's thin pool: a hub of two by the character, singles in eight zones.
const THIN = `
  for i = 2, 3 do OFFER(100 + i, "Hub " .. i, 1440, 50 + i * 0.5, 50, 53) end
  OFFER(301, "Barrens A", 1413, 30, 40, 52); OFFER(302, "Barrens B", 1413, 70, 60, 52)
  OFFER(303, "Stonetalon", 1442, 50, 50, 52); OFFER(304, "Needles", 1441, 50, 50, 52)
  OFFER(305, "Desolace", 1443, 50, 50, 52); OFFER(306, "Feralas", 1444, 50, 50, 52)
  OFFER(307, "Dustwallow", 1445, 50, 50, 52); OFFER(308, "Tanaris", 1446, 55, 35, 52)
`;

test('kill experience: 5 x level + 45 at the character\'s level, 5% more a level above (4 at most), less below by the zero difference, none at grey', () => {
  const out = json(`
    local K = ns.Route.KillXp
    RESULT = ns.Json.Encode({ K(53, 53), K(55, 53), K(57, 53), K(60, 53), K(50, 53), K(43, 53), K(42, 53), K(25, 25), K(20, 25), K(nil, 30) })`);
  // (Level 53: zero difference 15, grey at 42.)
  assert.deepEqual(out, [310, 341, 372, 372, 248, 103, 0, 170, 93, 195]);
});

test('a quest\'s kill experience: kill targets at their count, 1.5 kills per item creatures drop, none for objects; the creatures\' level from QuestieDB, else the quest\'s', () => {
  const out = json(`
    local s = { kind = "objective", lvl = 52, rel = 0 }
    local need = { t = {
      { k = "n1", kind = "kill", c = 8, lvl = 55 },
      { k = "i2", kind = "collect", c = 6, via = { "n3" } },
      { k = "i4", kind = "collect", c = 4, via = { "o5" } },
      { k = "o6", kind = "use", c = 3 },
    } }
    local minutes, kill = ns.Route.WorkMinutes(s, need)
    local logMinutes, logKill = ns.Route.WorkMinutes({ kind = "objective", lvl = 52, rel = 0,
      logWork = { { kind = "kill", n = 5 }, { kind = "talk", n = 1 } } }, nil)
    local _, pickKill = ns.Route.WorkMinutes({ kind = "pickup" })
    -- QuestieDB's creature levels (min 54, max 56): the target's level 55.
    NPCS[50000 + 901] = nil
    OFFER(901, "Ridge Beasts", 1440, 60, 60, 52)
    NPCS[50000 + 901].minLevel, NPCS[50000 + 901].maxLevel = 54, 56
    local raw = ns.QuestHelp:Needs({ 901 })
    local n = ns.Route.NeedOf(raw[901])
    local _, dbKill = ns.Route.WorkMinutes({ kind = "objective", lvl = 52, rel = 0 }, n)
    RESULT = ns.Json.Encode({ kill = kill, minutes = minutes, logKill = logKill, logMinutes = logMinutes, pick = pickKill,
      level = raw[901].targets[1].level, lvl = n.t[1].lvl, dbKill = dbKill })`, {}, WORLD);
  assert.equal(out.kill, 8 * 341 + 9 * 289, '8 at level 55, 9 for the 6 items at the quest\'s 52; the object\'s items and use none');
  assert.ok(Math.abs(out.minutes - (8 * 0.4 + 6 * 0.7 + 4 * 0.7 + 3 * 0.3)) < 1e-9, 'its minutes as before');
  assert.equal(out.logKill, 5 * 289, 'the quest log\'s own kills');
  assert.equal(out.pick, 0);
  assert.equal(out.level, 55);
  assert.equal(out.lvl, 55);
  assert.equal(out.dbKill, 8 * 341, 'no count in its text: 8 kills (DEFAULT_COUNTS) at level 55');
});

test('the floor: the level\'s kill experience per kill minute, 0.8 more until the work factor is learned (it holds that time); the rested pool doubles it over 45 minutes', () => {
  const out = json(`
    local F = ns.Route.Floor
    local a, parts = F(53, 1, 0)
    local b = F(53, 2.2, 0)
    local c = F(53, 1.1, 0)
    local d = F(53, 1, 10000)
    local e = F(53, 1, 1000000)
    RESULT = ns.Json.Encode({ a = a, parts = parts, b = b, c = c, d = d, e = e, overhead = ns.Route.GRIND_OVERHEAD })`);
  // The owner's measured pace, about 1.8 x the model: a kill every 0.72 minutes, not every 0.5.
  assert.equal(out.overhead, 0.8);
  const floor = 310 / 0.72;
  assert.ok(Math.abs(out.a - floor) < 0.01, `${out.a}: 310 xp per 0.72 min`);
  assert.equal(Math.round(out.a), 431);
  assert.equal(out.parts.kill, 310);
  assert.ok(Math.abs(out.parts.perKill - 0.72) < 1e-9, String(out.parts.perKill));
  assert.equal(out.parts.rested, 0);
  assert.ok(Math.abs(out.b - 310 / 0.88) < 0.01, `${out.b}: a work factor past 1.8 holds the time itself`);
  assert.ok(Math.abs(out.c - floor) < 0.01, 'a work factor under 1.8: the overhead still stands');
  assert.ok(Math.abs(out.d - (floor + 10000 / 45)) < 0.01, String(out.d));
  assert.ok(Math.abs(out.e - 2 * floor) < 0.01, 'a pool larger than 45 minutes of grinding: all of it doubled');
});

test('a plan\'s value counts the kills (rested: doubled as far as the pool goes), apart from the quest rewards in /ia datos', () => {
  const run = (rested) => json(FLIGHTS + `
    ${rested ? `GetXPExhaustion = function() return ${rested} end` : ''}
    local r = PLAN(true)
    local d = ns.Route:Diagnostics()
    local reward = 0
    for _, s in pairs(r.stops) do if s.kind == "turnin" then reward = reward + (s.xp or 0) end end
    local kills = 0
    for _, s in pairs(r.stops) do if s.kind == "objective" then kills = kills + (s.killXp or 0) end end
    RESULT = ns.Json.Encode({ xp = r.xp, kill = r.killXp, reward = reward, kills = kills, used = d.horizonUsed, floor = d.floor, rested = r.rested or false,
      value = r.stops.p102.value, worth = ns.Route:Payload(r).stops[1].worth })`, {}, WORLD + `
    for i = 2, 3 do OFFER(100 + i, "Hub " .. i, 1440, 50 + i * 0.5, 50, 53) end
  `);
  const plain = run(0);
  assert.equal(plain.kill, plain.kills, 'each objective\'s kills');
  assert.equal(plain.kill, 2 * 8 * 310);
  assert.equal(plain.xp, plain.reward + plain.kill);
  assert.match(plain.used, new RegExp(`^\\d+ min \\(45 to 180\\), ${plain.xp} xp \\(quests ${plain.reward}, kills ${plain.kill}\\), speed 11\\.0 yd/s \\(riding 75\\)$`));
  assert.equal(plain.floor, '431 xp/min (killing creatures where you stand)');
  assert.ok(plain.value > (plain.reward / 2) / 5, 'the worth counts the kills');
  const rested = run(3000);
  assert.equal(rested.rested, 3000);
  assert.equal(rested.kill, plain.kill + 3000, 'the first 3,000 of kill experience doubled');
  assert.match(rested.used, /, kills \d+, rested pool 3000\), /);
  assert.equal(rested.floor, `${Math.round(310 / 0.72 + 3000 / 45)} xp/min (killing creatures where you stand)`);
  assert.ok(rested.value > plain.value);
});

test('the bar: under PLAN_MIN_MINUTES only FLOOR_RELAX of the floor, then the floor and FILL_SHARE (0.75) of the plan\'s rate; nothing passes, the plan ends; PLAN_MAX_MINUTES holds', () => {
  const out = json(`
    local P = ns.Route.Place
    local here = P(1440, 50, 50)
    local function q(id, x, y, xp, minutes)
      local o, t = P(1440, x, y), P(1440, x, y)
      o.id, o.kind, o.q, o.title, o.lvl, o.rel, o.xp, o.minutes = "o" .. id, "objective", id, "Q" .. id, 53, 0, xp, minutes
      t.id, t.kind, t.q, t.title, t.lvl, t.rel, t.xp, t.minutes, t.afterObjective = "t" .. id, "turnin", id, "Q" .. id, 53, 0, xp, 0.5
      return o, t
    end
    local function stops()
      local list = {}
      for _, e in ipairs({ { 1, 50, 50, 2000, 10 }, { 2, 70, 50, 400, 5 } }) do
        local o, t = q(e[1], e[2], e[3], e[4], e[5])
        list[#list + 1] = o; list[#list + 1] = t
      end
      return list
    end
    local function ids(kept) local s = {} for _, k in ipairs(kept) do s[#s + 1] = k.id end table.sort(s) return table.concat(s, " ") end
    -- Quest 1: 2,000 in 10.5 minutes here (190 xp/min); quest 2: 400 for 800 yd and 5.5 minutes (about 60 xp/min).
    local a = { share = ns.Route.FILL_SHARE }
    local _, _, i = ns.Route.Select(stops(), here, { level = 53, floor = 75 })
    a.relaxed = ids(ns.Route.Select(stops(), here, { level = 53, floor = 75 }))
    a.minutes = i.minutes
    a.full = ids(ns.Route.Select(stops(), here, { level = 53, floor = 75, minMinutes = 0 }))
    a.none = ids(ns.Route.Select(stops(), here, { level = 53, floor = 400 }))
    -- PLAN_MAX_MINUTES: thirty such quests by the character fill three hours, not more.
    local many = {}
    for k = 1, 30 do local o, t = q(100 + k, 50 + k * 0.1, 50, 3000, 8); many[#many + 1] = o; many[#many + 1] = t end
    ns.Route.MAX_STOPS = 100
    local _, _, m = ns.Route.Select(many, here, { level = 53, floor = 75 })
    a.max = m.minutes
    RESULT = ns.Json.Encode(a)`);
  assert.equal(out.share, 0.75);
  assert.equal(out.relaxed, 'o1 o2 t1 t2', 'under 45 minutes: 60 xp/min passes 0.6 of the floor of 75');
  assert.ok(out.minutes < 45, String(out.minutes));
  assert.equal(out.full, 'o1 t1', 'with the floor in full (minMinutes 0): out');
  assert.equal(out.none, '', 'nothing passes 0.6 of a floor of 400: no plan');
  assert.ok(out.max <= 180 + 1e-6 && out.max > 170, String(out.max));
});

test('a plan shorter than 45 minutes says why, in the view and /ia datos, in both languages: the floor, and what the level limit leaves out', () => {
  const run = (locale) => json(FLIGHTS + `
    ns.Route:SetOption("levelCap", 1)
    local r = PLAN(true)
    local d = ns.Route:Diagnostics()
    RESULT = ns.Json.Encode({ minutes = r.minutes, short = r.short, view = ns.RouteUI:ViewData().leftOut, datos = d.short, hard = r.excluded.hard })`,
  { LOCALE: locale }, WORLD + `
    for i = 2, 3 do OFFER(100 + i, "Hub " .. i, 1440, 50 + i * 0.5, 50, 53) end
    -- Above the limit (+1): two at +2, one at +3.
    OFFER(401, "Ridge 1", 1440, 60, 50, 55); OFFER(402, "Ridge 2", 1440, 61, 50, 55); OFFER(403, "Peak", 1440, 62, 50, 56)
  `);
  const en = run('enUS');
  assert.ok(en.minutes < 45, String(en.minutes));
  assert.deepEqual(en.short, { minutes: en.minutes, floor: 431, cap: 1, hard: 3, nextUp: 2 });
  assert.equal(en.hard, 3);
  const line = `Planned ${en.minutes} min: nothing else within your level limit beats about 431 XP/min (killing mobs here). Your limit (+1) leaves out 3 quests; 2 of them are at +2.`;
  assert.ok(en.view.includes(line), en.view);
  assert.equal(en.datos, line);
  const es = run('esES');
  assert.ok(es.view.includes(`Plan de ${es.minutes} min: nada más dentro de tu límite de nivel supera unos 431 PX/min (matar criaturas aquí). Tu límite (+1) deja fuera 3 misiones; 2 de ellas están a +2.`), es.view);
  // No level limit: no sentence about it.
  const any = json(FLIGHTS + `
    ns.Route:SetOption("levelCap", 0)
    local r = PLAN(true)
    RESULT = ns.Json.Encode({ text = ns.Route.ShortText(r) or false, minutes = r.minutes })`, {}, WORLD + `
    for i = 2, 3 do OFFER(100 + i, "Hub " .. i, 1440, 50 + i * 0.5, 50, 53) end
  `);
  assert.equal(any.text, `Planned ${any.minutes} min: nothing else beats about 431 XP/min (killing mobs here).`);
});

// The owner's measured pace: the work takes 1.8 x the model's minutes
// (Route.Calibration, from CALIB_MIN check-offs).
const PACE = `
  for i = 1, ns.Route.CALIB_MIN do ns.Route.NoteCalibration("work", 18, 10) end
`;

test('Review A\'s thin pool: with the pace learned, the floor ends the tour, and the plan is shorter, in fewer zones, worth more per hour; before, it is not cut short; past 45 minutes the bar ends it sooner still', () => {
  // (The floor alone first: no share of the plan's experience per minute in
  // the bar, FILL_SHARE 0; share null leaves the bar as it is.)
  const run = (floor, pace = PACE, share = 0) => json(FLIGHTS + pace + `
    ${floor ? '' : 'FLOOR_OFF()'}
    ${share === null ? '' : `ns.Route.FILL_SHARE = ${share}`}
    local r = PLAN(true)
    local path, changes = ns.Route.ZonePath(r)
    RESULT = ns.Json.Encode({ minutes = r.minutes, changes = changes, path = path, q = QIDS(r), rate = r.xpPerHour, short = r.short and true or false,
      why = ns.Route:RouteReason(r, 304, -1) or false })`,
  {}, WORLD + THIN);
  const off = run(false);
  const on = run(true);
  assert.ok(on.changes < off.changes, `${on.path} against ${off.path}`);
  assert.ok(on.minutes < off.minutes, `${on.minutes} against ${off.minutes}`);
  assert.ok(on.rate > off.rate, `${on.rate} against ${off.rate}`);
  assert.ok(on.q.includes(102) && on.q.includes(103), 'the hub by the character');
  assert.equal(on.short, false, 'past 45 minutes');
  // Before the pace is learned (work factor 1) the floor stands in for it
  // (GRIND_OVERHEAD 0.8: about 430 xp/min at level 53): the first plan is
  // not cut short of the model's quick work.
  const first = run(true, '');
  assert.equal(first.short, false);
  assert.ok(first.minutes >= on.minutes, `${first.minutes} against ${on.minutes}`);
  // The bar as it is: past PLAN_MIN_MINUTES a choice worth 0.75 of the
  // plan's experience per minute (FILL_SHARE), so the plan ends where only
  // clearly poorer trips are left: no one-off a zone farther, the hub kept,
  // and still 45 minutes.
  const bar = run(true, PACE, null);
  assert.ok(bar.changes < on.changes, `${bar.path} against ${on.path}`);
  assert.ok(bar.rate > on.rate, `${bar.rate} against ${on.rate}`);
  assert.ok(bar.minutes >= 45, String(bar.minutes));
  assert.ok(bar.q.includes(102) && bar.q.includes(103), 'the hub by the character');
  assert.equal(bar.short, false);
  assert.equal(bar.q.includes(304), false);
  assert.equal(bar.why, 'not in the plan (180 minutes at most): worth less per minute than its bar, the floor 431 xp/min or 75% of the plan\'s (or past 55 stops)');
});

// Level 48 in the Barrens, 570 yd from the Ratchet dock (as route-cross.test.js).
const SEA = WORLD + `
  LEVEL = 48
  MAPS[1411] = { name = "Durotar", mapType = 3, parentMapID = 1414, ox = 8000, oy = 8000 }
  MAPS[1434] = { name = "Stranglethorn Vale", mapType = 3, parentMapID = 1415, ox = 0, oy = 16000, c = 0 }
  MAPS[1420] = { name = "Tirisfal Glades", mapType = 3, parentMapID = 1415, ox = -4000, oy = -8000, c = 0 }
  AREAS[14], AREAS[33], AREAS[85] = "Durotar", "Stranglethorn Vale", "Tirisfal Glades"
  AREA_OF[1411], AREA_OF[1434], AREA_OF[1420] = 14, 33, 85
  MAP, POS, ZONE, SUBZONE = 1413, { 0.55, 0.5 }, "The Barrens", ""
  function COUNT(r, kind) local n = 0 for _, st in ipairs(r.steps) do if st.kind == kind then n = n + 1 end end return n end
`;

test('the continent runs dry: a hub across the sea is planned with its crossing, weighed whole; a lone quest there is not, nor hand-ins alone', () => {
  const run = (across) => json(FLIGHTS + `
    local r = PLAN(true)
    local path = ns.Route.ZonePath(r)
    RESULT = ns.Json.Encode({ cross = COUNT(r, "cross"), q = QIDS(r), path = path, elsewhere = ns.Route.ContinentElsewhereText(r) or false })`, {}, SEA + `
    -- Here, one quest a zone away, little left.
    OFFER(3301, "Barrens Leftover", 1413, 30, 80, 47)
    ${across}
  `);
  // Four quests at Grom'gol, their givers side by side: each one alone is far under the floor with the crossing, together they pass it.
  const hub = run('for i = 1, 4 do OFFER(3100 + i, "Gromgol Job " .. i, 1434, 33 + i * 0.5, 28, 48) end');
  assert.equal(hub.cross, 1, hub.path);
  for (const q of [3101, 3102, 3103, 3104]) assert.ok(hub.q.includes(q), `${q} in ${hub.q.join()}`);
  const lone = run('OFFER(3101, "Gromgol Job", 1434, 34, 28, 48)');
  assert.equal(lone.cross, 0, lone.path);
  assert.ok(!lone.q.includes(3101));
  // Three complete quests to hand in at Grom'gol and the lone quest: one quest with work across, the crossing is not taken.
  const hands = run(`
    OFFER(3101, "Gromgol Job", 1434, 34, 28, 48)
    GetQuestLogRewardXP = function() return 4000 end
    for i = 1, 3 do ADD_QUEST(3000 + i, "Gromgol Report " .. i, 1434, 0.30 + i * 0.005, 0.31, true, 46) end
  `);
  assert.equal(hands.cross, 0, hands.path);
  assert.ok(!hands.q.some((q) => q >= 3001 && q <= 3003), hands.q.join());
});

test('the hearthstone costs 10 minutes (its cast and its hour of cooldown): in the time model and sent to the app', () => {
  const out = json(`
    local r = PLAN(true)
    RESULT = ns.Json.Encode({ cast = ns.Route.HEARTH_CAST_MIN, sent = ns.Route:Payload(r).travel.hearthMinutes })`);
  assert.deepEqual(out, { cast: 10, sent: 10 });
});

// Review A's case for the order: at the Crossroads, a hub of five at the south edge of Ashenvale, lower singles in the Barrens and Dustwallow.
const SOUTH = `
  MAP, POS, ZONE = 1413, { 0.5, 0.3 }, "The Barrens"
  for i = 1, 5 do OFFER(500 + i, "Ashen hub " .. i, 1440, 50 + i * 0.4, 85, 53) end
  OFFER(511, "Low A", 1413, 45, 75, 49); OFFER(512, "Low B", 1413, 60, 90, 49)
  OFFER(513, "Low C", 1445, 30, 40, 50); OFFER(514, "Low D", 1441, 40, 20, 49)
`;

test('the order after the fill: each area moved whole to where it saves the most minutes, so the plan does not come back to a zone it left for nothing', () => {
  // (Everything that fits taken, no floor and no FILL_SHARE: the fill as it was. A zone change priced at
  // 2 minutes, as it was: the fill's order comes back to the Barrens; see below for half a minute.)
  const run = (rounds, zoneMin = 2) => json(FLIGHTS + `
    FLOOR_OFF()
    ns.Route.ZONE_CHANGE_MIN = ${zoneMin}
    ns.Route.FILL_SHARE = 0
    ns.Route.OR_OPT_ROUNDS = ${rounds}
    local moves = 0
    local select = ns.Route.Select
    ns.Route.Select = function(...) local k, b, i = select(...); moves = i.reordered; return k, b, i end
    local r = PLAN(true)
    local path, changes = ns.Route.ZonePath(r)
    -- The zones of its stops in turn (not where the character starts).
    local zones = {}
    for _, st in ipairs(r.steps) do
      local s = st.stop and r.stops[st.stop]
      if s and s.zone ~= zones[#zones] then zones[#zones + 1] = s.zone end
    end
    RESULT = ns.Json.Encode({ path = table.concat(zones, " > "), changes = changes, minutes = r.minutes, moves = moves })`, {}, WORLD + SOUTH);
  const off = run(0);
  const on = run(20);
  const revisits = (path) => { const z = path.split(' > '); return new Set(z).size < z.length; };
  assert.equal(revisits(off.path), true, `as the fill adds them: ${off.path}`);
  assert.equal(revisits(on.path), false, on.path);
  assert.ok(on.minutes < off.minutes, `${on.minutes} against ${off.minutes}`);
  assert.ok(on.moves >= 1);
  // At half a minute (Route.ZONE_CHANGE_MIN): back through the Barrens to the flight point, by Low A's
  // quest, is the quicker way; the reorder never makes the plan longer.
  const half = run(20, 0.5);
  const fill = run(0, 0.5);
  assert.ok(half.minutes <= fill.minutes, `${half.minutes} against ${fill.minutes}`);
});

test('a kept order is reordered the same way: a block that sits between two that belong together moves after them', () => {
  const out = json(`
    local P = ns.Route.Place
    local here = P(1440, 50, 50)
    local function s(id, map, x, y, block)
      local p = P(map, x, y)
      p.id, p.kind, p.q, p.title, p.lvl, p.xp, p.minutes, p.complete, p.block = id, "turnin", tonumber(id:sub(2)), id, 25, 900, 0.5, true, block
      return p
    end
    local stops = { s("t1", 1440, 50, 52, 1), s("t2", 1413, 50, 50, 2), s("t3", 1440, 52, 52, 3) }
    local old = { { kind = "turnin", stop = "t1" }, { kind = "turnin", stop = "t2" }, { kind = "turnin", stop = "t3" } }
    local steps = ns.Route.KeptOrder(stops, old, here, {}, {})
    local ids = {}
    for _, st in ipairs(steps) do if st.stop then ids[#ids + 1] = st.stop end end
    RESULT = ns.Json.Encode(ids)`);
  assert.deepEqual(out, ['t1', 't3', 't2']);
});

test('the last plan\'s quests: one that no longer passes the floor is dropped (said so), and they are kept up to the plan\'s length, not a quarter past it', () => {
  const out = json(FLIGHTS + PACE + `
    -- (The floor alone: no share of the plan's experience per minute in
    -- the bar, FILL_SHARE 0, which would end the tour by itself.)
    ns.Route.FILL_SHARE = 0
    -- First without the floor: the plan tours the thin pool.
    FLOOR_OFF()
    local r = PLAN(true)
    local a = { before = QIDS(r), beforeMinutes = r.minutes }
    FLOOR_ON()
    r = PLAN(true)
    a.after, a.changed = QIDS(r), ns.Route.ChangedText(r) or false
    -- Kept up to the plan's length: plans of 60 minutes at most.
    FLOOR_OFF()
    ns.Core:CharData().route = nil
    ns.Route.PLAN_MAX_MINUTES = 120
    r = PLAN(true)
    a.long = r.minutes
    ns.Route.PLAN_MAX_MINUTES = 60
    r = PLAN(true)
    a.capped = r.minutes
    RESULT = ns.Json.Encode(a)`, {}, WORLD + THIN);
  assert.ok(out.before.length > out.after.length, `${out.before.join()} then ${out.after.join()}`);
  assert.match(out.changed, /^Changed since the last plan: dropped .*\(worth too little for the way\)/);
  assert.ok(out.long > 75, String(out.long));
  assert.ok(out.capped <= 60.5, String(out.capped));
});

// Review A's four hubs: by the character, at the Crossroads, in Thousand
// Needles and at Gadgetzan; the character's hub has a quest handed in at
// Gadgetzan (Ashen to Gadgetzan), in the same group as the hub's three.
const HUBS = `
  for i = 1, 3 do OFFER(110 + i, "Ashen " .. i, 1440, 50 + i * 0.5, 50, 53) end
  OFFER(120, "Ashen to Gadgetzan", 1440, 50.2, 50.4, 53, { finishedBy = { { 45120 } } })
  NPCS[45120] = { name = "Gadgetzan ender", friendlyToFaction = "H", spawns = { [440] = { { 50, 30 } } } }
  for i = 1, 4 do OFFER(130 + i, "Crossroads " .. i, 1413, 51 + i * 0.4, 31, 53) end
  for i = 1, 4 do OFFER(150 + i, "Needles " .. i, 1441, 50 + i * 0.4, 50, 53) end
  for i = 1, 4 do OFFER(160 + i, "Gadgetzan " .. i, 1446, 52 + i * 0.4, 32, 53) end
`;

test('the bar from plan to plan: the four hubs planned; the far hand-in it leaves out of a group stays out of the next plan, which keeps the group\'s other quests', () => {
  const out = json(FLIGHTS + `
    local r = PLAN(true)
    local a = { first = QIDS(r), groups = {} }
    for _, s in ipairs(ns.Route.lastBuild.stops) do if s.id == "p111" or s.id == "p120" then a.groups[s.id] = s.group or false end end
    r = PLAN(true)
    a.second, a.changed = QIDS(r), ns.Route.ChangedText(r) or false
    RESULT = ns.Json.Encode(a)`, {}, WORLD + HUBS);
  for (const q of [111, 112, 113, 131, 132, 133, 134, 151, 152, 153, 154, 161, 162, 163, 164]) assert.ok(out.first.includes(q), `${q} in ${out.first.join()}`);
  assert.equal(out.first.includes(120), false, 'its hand-in at Gadgetzan: worth less than the bar');
  assert.ok(out.groups.p120 && out.groups.p120 === out.groups.p111, JSON.stringify(out.groups));
  // (Kept whole, the group would bring it back: "added Ashen to Gadgetzan (room in the horizon)".)
  assert.deepEqual(out.second, out.first);
  assert.equal(out.changed, false);
});

// At the Crossroads: three quests of a camp in the log, by the character.
// Around them, the quests a look could find (the pool left empty, POOL_MAX
// 0, and the zone's quests not read for the plan, ROUTE_HERE 0, so the plan
// never weighs them): Next Door (good, by the camp), Poor Errand (its work
// across the zone), Far Hand-in (handed in in Thousand Needles).
const LOOK = `
  MAP, POS, ZONE = 1413, { 0.5, 0.3 }, "The Barrens"
  for i = 1, 3 do ADD_QUEST(700 + i, "Camp " .. i, 1413, 0.50 + i * 0.004, 0.30, false, 53) end
  OFFER(801, "Next Door", 1413, 51, 31.5, 53)
  OFFER(802, "Poor Errand", 1413, 50, 32, 50)
  NPCS[50000 + 802].spawns = { [17] = { { 90, 90 }, { 91, 90 } } }
  OFFER(803, "Far Hand-in", 1413, 49.5, 31.5, 53, { finishedBy = { { 45803 } } })
  NPCS[45803] = { name = "Needles ender", friendlyToFaction = "H", spawns = { [400] = { { 50, 50 } } } }
`;

test('looks on the way: a quest the plan left out is never added back; a new one joins only worth the plan\'s bar and handed in where the route goes', () => {
  const out = json(FLIGHTS + PACE + `
    ns.Route.POOL_MAX = 0
    ns.QuestHelp.ROUTE_HERE = 0
    -- (The bar in full from the first quest on: the floor and FILL_SHARE of the plan's rate.)
    ns.Route.PLAN_MIN_MINUTES = 0
    local r = PLAN(true)
    local a = { first = QIDS(r) }
    -- The plan weighed Next Door and left it out (as if): a look never adds it back.
    r.notKept = { 801 }
    GO(1413, 0.505, 0.305)
    ns.QuestHelp.ROUTE_HERE = 20
    WAIT(5)
    a.after = { IN_PLAN(r, 801), IN_PLAN(r, 802), IN_PLAN(r, 803) }
    a.refused = ns.Route:Diagnostics().looksRefused or false
    -- Not left out by the plan: Next Door joins.
    r.notKept = nil
    NOW = NOW + 40
    GO(1413, 0.506, 0.306)
    WAIT(5)
    a.next = IN_PLAN(r, 801)
    RESULT = ns.Json.Encode(a)`, {}, WORLD + LOOK);
  assert.deepEqual(out.after, [false, false, false], JSON.stringify(out));
  assert.match(out.refused, /p802 Poor Errand: \d+ xp\/min over [\d.]+ min, bar \d+/);
  assert.match(out.refused, /p803 Far Hand-in: hand-in in Thousand Needles/);
  assert.equal(out.next, true);
});
