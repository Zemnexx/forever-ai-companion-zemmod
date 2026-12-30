// What a plan is worth and how long it is (Route.lua): the creatures a
// quest's work kills counted in its value (Route.KillXp, Route.WorkMinutes),
// what killing creatures would earn (Route.Floor: for /ia datos only), the
// bar a choice passes (FILL_SHARE of the plan's own rate, none under the
// least), a plan never empty while a quest is there, the plan's length between PLAN_MIN_MINUTES and
// PLAN_MAX_MINUTES, the note on a short plan, crossings for work only, the
// hearthstone's cost, the order reworked after the fill (Route.OrOpt), the
// last plan's quests kept only while worth it, and the looks on the way.
// Each zone map is 4000 yd across: one map unit is 40 yd.
import test from 'node:test';
import assert from 'node:assert/strict';
import { runLua } from './helpers.js';
import { BOOT, ROUTE_FILES, ROUTE_PRELUDE } from './route-game.js';

// (The lone-quest and last-chance rules on: BOOT turns them off for the other tests.)
const lua = (script, globals = {}, before = '') => runLua(before + BOOT + 'LONE_RULE_ON() STAY_OFF()\n' + script, globals, ROUTE_FILES, ROUTE_PRELUDE);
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

// The owner's case (Faerie Dragon Muisek, quest 3125), at level 54: "Kill 8
// Sprite Darters or Sprite Dragons", then capture the fallen. QuestieDB lists
// the dragons (47 to 48) first; the owner killed darters (43 to 44) for 80 to
// 110 experience each, where the route had valued every kill at the dragons'
// 179 (2,148 for 12 kills). A target several creatures give takes the lowest
// of their levels: an item they drop and a kill credit for them alike.
test('a target several creatures give: the lowest of their QuestieDB levels, not the first one\'s; its kill experience at that level', () => {
  const out = json(`
    LEVEL = 54
    local area = AREA_OF[1440]
    local K = ns.Route.KillXp
    -- The dragons (OFFER's creature, listed first) and the darters, both by the giver.
    OFFER(903, "Faerie Dragon Muisek", 1440, 60, 60, 52, { objectives = { nil, nil, { { 9030 } } },
      objectivesText = { "Kill 8 Sprite Darters or Sprite Dragons. Use the Muisek Vessel to shrink and capture the fallen Faerie Dragons." } })
    local dragon, darter = 50000 + 903, 51000 + 903
    NPCS[dragon].name, NPCS[dragon].minLevel, NPCS[dragon].maxLevel = "Sprite Dragon", 47, 48
    NPCS[darter] = { name = "Sprite Darter", minLevel = 43, maxLevel = 44, spawns = { [area] = { { 64, 61 }, { 65, 61 } } } }
    ITEMS[9030] = { name = "Faerie Dragon Muisek", npcDrops = { dragon, darter } }
    -- A kill credit for both, the dragon its base.
    QUESTS[904] = QUEST_ROW("Sprite Cull", area, 52, 40000 + 903, { finishedBy = { { 40000 + 903 } },
      objectives = { nil, nil, nil, nil, { { { dragon, darter }, dragon, "Sprites" } } }, objectivesText = { "Kill 8 Sprites." } })
    -- An item whose first creature has no level in QuestieDB: the dragons' (a creature without one is no lower).
    NPCS[52000 + 903] = { name = "Sprite Hatchling", spawns = { [area] = { { 66, 61 } } } }
    ITEMS[9050] = { name = "Sprite Scale", npcDrops = { 52000 + 903, dragon } }
    QUESTS[905] = QUEST_ROW("Sprite Scales", area, 52, 40000 + 903, { finishedBy = { { 40000 + 903 } },
      objectives = { nil, nil, { { 9050 } } }, objectivesText = { "Bring 8 Sprite Scales." } })
    local raw = ns.QuestHelp:Needs({ 903, 904, 905 })
    local a = { xp = { K(43.5, 54), K(47.5, 54) } }
    for _, q in ipairs({ 903, 904, 905 }) do
      local t = raw[q].targets[1]
      local n = ns.Route.NeedOf(raw[q])
      local _, kill = ns.Route.WorkMinutes({ kind = "objective", lvl = 52, rel = 0 }, n)
      a[tostring(q)] = { key = t.key, via = t.via or {}, level = t.level, lvl = n.t[1].lvl, count = n.t[1].count, kill = kill }
    end
    RESULT = ns.Json.Encode(a)`, {}, WORLD);
  // (Level 54: 5 x 54 + 45 = 315 at the character's level, zero difference 15, grey at 43.)
  assert.deepEqual(out.xp, [95, 179], 'a darter\'s kill, a dragon\'s');
  const item = out['903'];
  assert.deepEqual([item.key, item.via], ['i9030', ['n50903', 'n51903']], 'the dragons listed first');
  assert.equal(item.level, 43.5, 'the darters\' 43 to 44, not the dragons\' 47 to 48');
  assert.equal(item.lvl, 43.5);
  assert.equal(item.count, 8);
  assert.equal(item.kill, 12 * 95, '8 items x 1.5 kills at the darters\' level, not 12 x 179 = 2,148');
  const credit = out['904'];
  assert.deepEqual([credit.key, credit.via], ['n50903', ['n51903']], 'the dragon the base');
  assert.equal(credit.level, 43.5);
  assert.equal(credit.lvl, 43.5);
  assert.equal(credit.kill, 8 * 95, '8 kills at the darters\' level');
  const scale = out['905'];
  assert.deepEqual([scale.key, scale.via], ['i9050', ['n52903', 'n50903']]);
  assert.equal(scale.level, 47.5, 'the only creature with a level');
  assert.equal(scale.kill, 12 * 179);
});

test('what killing creatures would earn (for /ia datos only): the level\'s kill experience per kill minute, 0.8 more until the work factor is learned (it holds that time); the rested pool doubles it over 45 minutes', () => {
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
  // One line, for information: worded as no bar.
  assert.equal(plain.floor, '431 xp/min (killing creatures where you stand, for comparison only: the plan does not use it)');
  assert.ok(plain.value > (plain.reward / 2) / 5, 'the worth counts the kills');
  const rested = run(3000);
  assert.equal(rested.rested, 3000);
  assert.equal(rested.kill, plain.kill + 3000, 'the first 3,000 of kill experience doubled');
  assert.match(rested.used, /, kills \d+, rested pool 3000\), /);
  assert.equal(rested.floor, `${Math.round(310 / 0.72 + 3000 / 45)} xp/min (killing creatures where you stand, for comparison only: the plan does not use it)`);
  assert.ok(rested.value > plain.value);
});

test('the bar: none under PLAN_MIN_MINUTES, then FILL_SHARE (0.75) of the plan\'s rate; nothing passes, the plan ends; PLAN_MAX_MINUTES holds', () => {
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
    local _, _, i = ns.Route.Select(stops(), here, { level = 53 })
    a.short = ids(ns.Route.Select(stops(), here, { level = 53 }))
    a.minutes = i.minutes
    a.full = ids(ns.Route.Select(stops(), here, { level = 53, minMinutes = 0 }))
    -- (What killing creatures would earn is not read, whatever a caller sends.)
    a.floor = ids(ns.Route.Select(stops(), here, { level = 53, floor = 400 }))
    -- PLAN_MAX_MINUTES: thirty such quests by the character fill three hours, not more.
    local many = {}
    for k = 1, 30 do local o, t = q(100 + k, 50 + k * 0.1, 50, 3000, 8); many[#many + 1] = o; many[#many + 1] = t end
    ns.Route.MAX_STOPS = 100
    local _, _, m = ns.Route.Select(many, here, { level = 53 })
    a.max = m.minutes
    RESULT = ns.Json.Encode(a)`);
  assert.equal(out.share, 0.75);
  assert.equal(out.short, 'o1 o2 t1 t2', 'under 45 minutes: 60 xp/min goes in');
  assert.ok(out.minutes < 45, String(out.minutes));
  assert.equal(out.full, 'o1 t1', 'with the bar from the first quest on (minMinutes 0): out');
  assert.equal(out.floor, out.short);
  assert.ok(out.max <= 180 + 1e-6 && out.max > 170, String(out.max));
});

test('a plan shorter than 45 minutes says why, in the view and /ia datos, in both languages: few quests here, and what the level limit leaves out', () => {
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
  assert.deepEqual(en.short, { minutes: en.minutes, cap: 1, hard: 3, nextUp: 2, least: 45, horizon: 180 });
  assert.equal(en.hard, 3);
  const line = `Planned ${en.minutes} min, less than 45: few quests within your level limit can be planned from here. Your limit (+1) leaves out 3 quests; 2 of them are at +2.`;
  assert.ok(en.view.includes(line), en.view);
  assert.equal(en.datos, line);
  const es = run('esES');
  assert.ok(es.view.includes(`Plan de ${es.minutes} min, menos de 45: pocas misiones dentro de tu límite de nivel se pueden planear desde aquí. Tu límite (+1) deja fuera 3 misiones; 2 de ellas están a +2.`), es.view);
  // No level limit: no sentence about it.
  const any = json(FLIGHTS + `
    ns.Route:SetOption("levelCap", 0)
    local r = PLAN(true)
    RESULT = ns.Json.Encode({ text = ns.Route.ShortText(r) or false, minutes = r.minutes })`, {}, WORLD + `
    for i = 2, 3 do OFFER(100 + i, "Hub " .. i, 1440, 50 + i * 0.5, 50, 53) end
  `);
  assert.equal(any.text, `Planned ${any.minutes} min, less than 45: few quests can be planned from here.`);
});

// The owner's measured pace: the work takes 1.8 x the model's minutes
// (Route.Calibration, from CALIB_MIN check-offs).
const PACE = `
  for i = 1, ns.Route.CALIB_MIN do ns.Route.NoteCalibration("work", 18, 10) end
`;

test('Review A\'s thin pool: the hub and the Barrens\' two quests first; then, no hub left and the plan under its 45 minutes, the best lone quest far away, not a tour of them; what stays out says its bar', () => {
  const run = (pace) => json(FLIGHTS + pace + `
    local r = PLAN(true)
    RESULT = ns.Json.Encode({ minutes = r.minutes, path = ns.Route.ZonePath(r), q = QIDS(r), short = r.short or false, datos = ns.Route:Diagnostics().loneFar or false,
      verdicts = ns.Route:Diagnostics().verdicts, text = ns.Route.ShortText(r) or false, why = ns.Route:RouteReason(r, 304, -1) or false })`,
  {}, WORLD + THIN);
  const slow = run(PACE);
  // Dustwallow, the best per minute with its rides, takes the plan past 45: the other five wait.
  assert.deepEqual(slow.q, [102, 103, 301, 302, 307]);
  assert.equal(slow.path, 'Ashenvale > The Barrens > Dustwallow Marsh');
  assert.ok(slow.minutes >= 45, String(slow.minutes));
  assert.equal(slow.short, false);
  assert.equal(slow.datos, 'no hub left: lone quests far away may fill the 45 minutes, 1 taken');
  assert.match(slow.why, /^\d+ xp\/min with the rides, bar \d+ \(75% of the plan's rate\)$/);
  assert.ok(slow.verdicts.some((v) => v.startsWith('304 ') && v.endsWith(slow.why)), 'the verdict /ia datos lists');
  // Before the pace is learned (work factor 1) the same quests take 43 minutes: short, and the reason is the bar, not the lone rule.
  const quick = run('');
  assert.deepEqual(quick.q, slow.q);
  assert.ok(quick.minutes < 45, String(quick.minutes));
  assert.deepEqual(quick.short.left, { bar: 5 });
  assert.equal(quick.text, `Planned ${quick.minutes} min, less than 45: few quests within your level limit can be planned from here. Left out for giving far less per minute than the rest of the plan: 5.`);
  assert.equal(quick.verdicts.length, 5);
  for (const v of quick.verdicts) assert.match(v, /xp\/min with the rides, bar \d+ \(75% of the plan's rate\)$/);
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
  // Four quests at Grom'gol, their givers side by side: each one alone is little for the crossing, together they are worth it.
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
  // (Everything that fits taken, no lone-quest rule and no FILL_SHARE: the fill as it was. A zone change priced at
  // 2 minutes, as it was: the fill's order comes back to the Barrens; see below for half a minute.)
  const run = (rounds, zoneMin = 2) => json(FLIGHTS + `
    ns.Route.RELOCATE_MOVES = 0 -- (the order before Route.Relocate: route-together.test.js)
    LONE_RULE_OFF()
    -- (Nor the zone batches: they take Low A and Low B together, the fill no longer comes back to the Barrens.)
    ns.Route.BATCH_ZONES = 0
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

test('the last plan\'s quests: one worth far less than the rest is dropped (said so), and they are kept up to the plan\'s length, not a quarter past it', () => {
  const out = json(FLIGHTS + PACE + `
    -- First with no bar (FILL_SHARE 0) nor the lone-quest rule: the plan tours the thin pool.
    -- Desolace's quest gives 100 (the game's own number) and its kills, for the longest way.
    ns.QuestHelp.NoteXp(305, 100, 53)
    ns.Route.PLAN_MARGIN = 100 -- (the kept plan alone, never a fresh one in its place)
    local share = ns.Route.FILL_SHARE
    ns.Route.FILL_SHARE = 0
    LONE_RULE_OFF()
    local r = PLAN(true)
    local a = { before = QIDS(r), beforeMinutes = r.minutes }
    ns.Route.FILL_SHARE = share
    LONE_RULE_ON()
    r = PLAN(true)
    a.after, a.changed = QIDS(r), ns.Route.ChangedText(r) or false
    -- Kept up to the plan's length: plans of 60 minutes at most.
    LONE_RULE_OFF()
    ns.Route.FILL_SHARE = 0
    ns.Core:CharData().route = nil
    ns.Route.PLAN_MAX_MINUTES = 120
    r = PLAN(true)
    a.long = r.minutes
    ns.Route.PLAN_MAX_MINUTES = 60
    r = PLAN(true)
    a.capped = r.minutes
    RESULT = ns.Json.Encode(a)`, {}, WORLD + THIN);
  assert.ok(out.before.length > out.after.length, `${out.before.join()} then ${out.after.join()}`);
  assert.ok(out.before.includes(305) && !out.after.includes(305), out.after.join());
  assert.match(out.changed, /^Changed since the last plan: dropped .*Desolace \(worth too little for the way\)/);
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
  // (The fill alone.)
  const out = json(FLIGHTS + `
    ns.Route.WALKED_TRIES = 0
    SANITY_OFF("left")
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
  // Over the order walked its hand-in is no ride of its own: the plan comes to Gadgetzan later. So it goes in, and stays.
  const walked = json(FLIGHTS + `
    local a = { first = QIDS(PLAN(true)) }
    a.second = QIDS(PLAN(true))
    RESULT = ns.Json.Encode(a)`, {}, WORLD + HUBS);
  assert.deepEqual([...walked.first].sort(), [...out.first, 120].sort());
  assert.deepEqual(walked.second, walked.first);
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
    -- (The bar in full from the first quest on: FILL_SHARE of the plan's rate.)
    ns.Route.PLAN_MIN_MINUTES = 0
    ns.Route.FILL_SHARE = 0.9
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

// Hub chaining (Route.Select's zone batches): review A's thin pool with a
// hub of five by the character (exp1 of the review's stand-in cases).
const HUB5 = `
  for i = 2, 6 do OFFER(100 + i, "Hub " .. i, 1440, 50 + i * 0.5, 50, 53) end
  OFFER(301, "Barrens A", 1413, 30, 40, 52); OFFER(302, "Barrens B", 1413, 70, 60, 52)
  OFFER(303, "Stonetalon", 1442, 50, 50, 52); OFFER(304, "Needles", 1441, 50, 50, 52)
  OFFER(305, "Desolace", 1443, 50, 50, 52); OFFER(306, "Feralas", 1444, 50, 50, 52)
  OFFER(307, "Dustwallow", 1445, 50, 50, 52); OFFER(308, "Tanaris", 1446, 55, 35, 52)
  -- Turns the quests in (picked up first when the plan picks them up).
  function HAND_IN(r, ids)
    for _, q in ipairs(ids) do if r.stops["p" .. q] then ACCEPT(q, "Q" .. q, 53) end end
    for _, q in ipairs(ids) do
      local t = r.stops["t" .. q]
      FIRE("QUEST_TURNED_IN", q, t and t.xp or 900, 0)
      DONE[#DONE + 1] = q
      DONE_SET[q] = true
      for i, e in ipairs(LOG) do if e.id == q then table.remove(LOG, i) break end end
      FIRE("QUEST_REMOVED", q)
      FIRE("QUEST_LOG_UPDATE")
    end
  end
`;

test('hub chaining: the hub by the character kept whole, then the Barrens\' two quests (1,800 yd apart) as one batch, each area a block of its own; "Plan again" once the hub is handed in takes that batch first, then the best singles up to its 45 minutes', () => {
  const out = json(FLIGHTS + PACE + `
    local r = PLAN(true)
    local a = { first = QIDS(r), blocks = { r.stops.p102.block, r.stops.p106.block, r.stops.p301.block, r.stops.p302.block } }
    -- 200 yd on, the same plan.
    GO(1440, 0.505, 0.5)
    a.on = QIDS(PLAN(true))
    HAND_IN(r, { 102, 103, 104, 105, 106 })
    GO(1440, 0.52, 0.5)
    r = PLAN(true)
    a.again, a.short, a.minutes = QIDS(r), r.short or false, r.minutes
    a.mark = r.loneFar or false
    RESULT = ns.Json.Encode(a)`, {}, WORLD + HUB5);
  assert.deepEqual(out.first, [102, 103, 104, 105, 106, 301, 302]);
  // The hub one block; the batch's two areas a block each, after it.
  assert.equal(out.blocks[0], out.blocks[1]);
  assert.ok(out.blocks[2] > out.blocks[0] && out.blocks[3] > out.blocks[0] && out.blocks[2] !== out.blocks[3], JSON.stringify(out.blocks));
  assert.deepEqual(out.on, out.first);
  assert.equal(out.mark, true, 'the batch alone is under 45 minutes, and no hub is left');
  assert.deepEqual(out.again, [301, 302, 307, 304, 308]);
  assert.ok(out.minutes >= 45, String(out.minutes));
  assert.equal(out.short, false);
});

test('hub chaining, no hub left: the lone quests far away go in after all, the best first, so the route still leaves; the plan says so in /ia datos, and a look gets the same bar', () => {
  const run = (locale) => json(FLIGHTS + `
    local r = PLAN(true)
    -- The hub and the Barrens' two quests done: only singles, each alone in its zone, are left.
    HAND_IN(r, { 102, 103, 104, 105, 106 })
    GO(1440, 0.52, 0.5)
    r = PLAN(true)
    HAND_IN(r, { 301, 302 })
    GO(1440, 0.52, 0.5)
    -- (Afresh: the last plan's own lone quests would be kept, richer per hour than all of them.)
    ns.Core:CharData().route = nil
    r = PLAN(true)
    local d = ns.Route:Diagnostics()
    local a = { q = QIDS(r), minutes = r.minutes, mark = r.loneFar or false, xp = r.xp,
      text = ns.Route.ShortText(r) or false, datos = d.loneFar or false, bar = ns.Route.PlanBar(r, { detour = 10, batch = false }) }
    STAY_ON()
    r = PLAN(true)
    a.again = { ns.Route.Stays(r), r.loneFar or false, ns.Route:Diagnostics().loneFar or false }
    RESULT = ns.Json.Encode(a)`,
  { LOCALE: locale }, WORLD + HUB5);
  const en = run('enUS');
  assert.ok(en.q.length > 0, 'not an empty plan');
  assert.ok(en.q.every((q) => q >= 303 && q <= 308), en.q.join());
  assert.equal(en.mark, true);
  assert.match(en.datos, /^no hub left: lone quests far away may fill the 45 minutes, [1-9] taken$/);
  assert.deepEqual(en.again, [true, true, en.datos], 'the same of the last plan as it stands');
  assert.ok(Math.abs(en.bar - 0.75 * en.xp / Math.max(45, en.minutes)) < 0.01, 'a look on the way: the bar the plan took them by');
  // A pool of lone quests only, from the start: a plan with them, not an empty one.
  const only = json(FLIGHTS + `
    local r = PLAN(true)
    RESULT = ns.Json.Encode({ q = QIDS(r), mark = r.loneFar or false })`, {}, WORLD + `
    OFFER(303, "Stonetalon", 1442, 50, 50, 52); OFFER(304, "Needles", 1441, 50, 50, 52)
    OFFER(305, "Desolace", 1443, 50, 50, 52); OFFER(306, "Feralas", 1444, 50, 50, 52)
    OFFER(307, "Dustwallow", 1445, 50, 50, 52); OFFER(308, "Tanaris", 1446, 55, 35, 52)
  `);
  assert.ok(only.q.length > 0, 'not an empty plan');
  assert.equal(only.mark, true);
});

test('hub chaining under the least: no bar for a batch (2 quests with work, or 15 minutes of work, in one zone) or a cheap insertion (CHEAP_MIN minutes of travel), only for those; a lone quest far away waits until no hub can be taken, then goes in by the plan\'s bar', () => {
  const out = json(`
    local P = ns.Route.Place
    local here = P(1440, 50, 50)
    local function q(id, map, x, y, xp, minutes)
      local o, t = P(map, x, y), P(map, x, y)
      o.id, o.kind, o.q, o.title, o.lvl, o.rel, o.xp, o.minutes = "o" .. id, "objective", id, "Q" .. id, 53, 0, xp, minutes
      t.id, t.kind, t.q, t.title, t.lvl, t.rel, t.xp, t.minutes, t.afterObjective = "t" .. id, "turnin", id, "Q" .. id, 53, 0, xp, 0.5
      return o, t
    end
    local function ids(kept) local s = {} for _, k in ipairs(kept) do s[#s + 1] = k.id end table.sort(s) return table.concat(s, " ") end
    local function plan(list, extra)
      local stops = {}
      for _, e in ipairs(list) do local o, t = q(e[1], e[2], e[3], e[4], e[5], e[6]); stops[#stops + 1] = o; stops[#stops + 1] = t end
      for _, x in ipairs(extra or {}) do stops[#stops + 1] = x end
      local kept, _, info = ns.Route.Select(stops, here, { level = 53, speed = 11 })
      return { ids = ids(kept), left = info.leftWhy or false, mark = info.loneFar or false, taken = info.loneTaken }
    end
    -- A complete quest handed in by the character: no work.
    local function handIn()
      local t = P(1440, 51, 50)
      t.id, t.kind, t.q, t.title, t.lvl, t.rel, t.xp, t.minutes, t.complete = "t9", "turnin", 9, "Q9", 53, 0, 900, 0.5, true
      return t
    end
    -- Mounted (11 yd/s). Quest 1 here: 2,000 in 10.5 minutes (about 190 a
    -- minute). The Barrens' quests 8,000
    -- yd away: 15 minutes there, 3,200 for 5.5 minutes' work (about 155 a minute).
    local here1 = { 1, 1440, 50, 50, 2000, 10 }
    RESULT = ns.Json.Encode({
      cheap = plan({ here1, { 2, 1440, 60, 50, 700, 5 } }),                                       -- 400 yd: about 1 minute's travel
      lone = plan({ here1, { 2, 1413, 50, 50, 3200, 5 } }),                                       -- a lone quest in the Barrens, 8,000 yd away
      loneLow = plan({ here1, { 2, 1413, 50, 50, 300, 5 } }),                                     -- the same, under 75% of what the plan earns over 45 minutes
      full = plan({ { 1, 1440, 50, 50, 9000, 50 }, { 2, 1413, 50, 50, 2000, 5 } }),               -- the plan past its 45 minutes: the ordinary bar
      batch = plan({ here1, { 2, 1413, 50, 50, 3200, 5 }, { 3, 1413, 60, 60, 3200, 5 } }),         -- two there, 560 yd apart
      long = plan({ here1, { 2, 1413, 50, 50, 3000, 16 } }),                                      -- one there with 16 minutes of work
      poor = plan({ here1, { 2, 1413, 50, 50, 20, 5 }, { 3, 1413, 60, 60, 20, 5 } }),             -- two there worth next to nothing
      -- No hub left and nothing with work in the plan (nothing, or a hand-in only): the lone quest.
      alone = plan({ { 2, 1413, 50, 50, 3200, 5 } }),
      afterHandIn = plan({ { 2, 1413, 50, 50, 3200, 5 } }, { handIn() }),
      before = (function() ns.Route.CHEAP_MIN = 1e9; return plan({ here1, { 2, 1413, 50, 50, 3200, 5 } }) end)(), -- every choice cheap
    })`);
  assert.equal(out.cheap.ids, 'o1 o2 t1 t2', 'a cheap insertion');
  assert.equal(out.lone.ids, 'o1 o2 t1 t2', 'a lone quest a zone away: no hub left, it fills the least');
  assert.deepEqual([out.lone.mark, out.lone.taken], [true, 1]);
  assert.equal(out.loneLow.ids, 'o1 t1', 'under the bar: not to fill the least');
  assert.deepEqual(out.loneLow.left, { bar: 1 }, 'its bar is its reason');
  assert.equal(out.full.ids, 'o1 t1');
  assert.deepEqual([out.full.left, out.full.mark], [{ bar: 1 }, false]);
  assert.equal(out.alone.ids, 'o2 t2', 'no hub left, nothing in the plan: the lone quest');
  assert.equal(out.alone.mark, true);
  assert.equal(out.afterHandIn.ids, 'o2 t2 t9', 'only a hand-in in the plan: the same');
  assert.equal(out.afterHandIn.mark, true);
  assert.equal(out.before.ids, 'o1 o2 t1 t2', 'without the rule it fills the least');
  assert.equal(out.batch.ids, 'o1 o2 o3 t1 t2 t3', 'two quests in one zone: a batch');
  assert.equal(out.long.ids, 'o1 o2 t1 t2', '15 minutes of work or more: a batch');
  assert.equal(out.poor.ids, 'o1 o2 o3 t1 t2 t3', 'however poor');
});

test('a poor hub far away still goes in while the plan is under its least: the plan is never cut short for it', () => {
  // Tanaris: three quests of a hub the game said give 250 each.
  const out = json(FLIGHTS + PACE + `
    ns.Route:SetOption("levelCap", 1)
    for i = 1, 3 do ns.QuestHelp.NoteXp(410 + i, 250, 53) end
    local r = PLAN(true)
    RESULT = ns.Json.Encode({ q = QIDS(r), minutes = r.minutes, short = r.short or false })`, {}, WORLD + `
    for i = 2, 3 do OFFER(100 + i, "Hub " .. i, 1440, 50 + i * 0.5, 50, 53) end
    for i = 1, 3 do OFFER(410 + i, "Tanaris Camp " .. i, 1446, 40 + i * 10, 40 + i * 8, 53) end
    OFFER(401, "Ridge 1", 1440, 60, 50, 55)
  `);
  assert.deepEqual(out.q, [102, 103, 411, 412, 413]);
  assert.ok(out.minutes >= 45, String(out.minutes));
  assert.equal(out.short, false);
});

// The owner's plan of 2026-12-24: level 58 in Undercity, 11,860 rested, two
// single quests on this side worth about 580 and 570 XP/min, two with work
// across the sea. Killing creatures would have earned about 729 XP/min
// there, and the plan came out empty. JOB: a quest in the log worth `xp`.
const UNDERCITY = SEA + `
  LEVEL = 58
  GetXPExhaustion = function() return 11860 end
  MAPS[1422] = { name = "Western Plaguelands", mapType = 3, parentMapID = 1415, ox = 1000, oy = -7000, c = 0 }
  MAPS[1424] = { name = "Hillsbrad Foothills", mapType = 3, parentMapID = 1415, ox = -4000, oy = -2500, c = 0 }
  AREAS[28], AREAS[267] = "Western Plaguelands", "Hillsbrad Foothills"
  AREA_OF[1422], AREA_OF[1424] = 28, 267
  MAP, POS, ZONE, SUBZONE = 1420, { 0.6, 0.6 }, "Tirisfal Glades", "Undercity"
  local XP = {}
  GetQuestLogRewardXP = function(id) return XP[id] end
  function JOB(id, name, map, x, y, xp) ADD_QUEST(id, name, map, x, y, false, 58); XP[id] = xp end
`;
const ACROSS = `JOB(21, "Tanaris Job 1", 1446, 0.50, 0.40, 8000); JOB(22, "Tanaris Job 2", 1446, 0.52, 0.40, 8000)\n`;

test('never an empty plan while a quest can be done: the owner\'s two single quests are planned though killing creatures would earn more, and nothing the player or the AI reads weighs that', () => {
  const run = (locale) => json(`
    local asked = 0
    local ask = ns.Route.AskAI
    ns.Route.AskAI = function(self, r) asked = asked + 1; return ask(self, r) end
    local r = PLAN()
    local d = ns.Route:Diagnostics()
    local view, tracker = ns.RouteUI:ViewData(), ns.RouteUI:TrackerData()
    RESULT = ns.Json.Encode({ q = QIDS(r), asked = asked, ai = r.ai and r.ai.state or false, floor = d.floor, text = ns.Route.ShortText(r),
      seen = { view, tracker.header, tracker.rows, tracker.finished or false, ns.Route:ZonesAhead(r) }, verdicts = d.verdicts, payload = ns.Route:Payload(r) })`,
  { LOCALE: locale }, UNDERCITY + ACROSS + `
    JOB(11, "Plaguelands Single", 1422, 0.40, 0.60, 5930); JOB(12, "Hillsbrad Single", 1424, 0.50, 0.40, 6220)`);
  const en = run('enUS');
  assert.deepEqual([...en.q].sort(), [11, 12]);
  assert.match(en.floor, /^729 xp\/min \(killing creatures where you stand, for comparison only/);
  assert.deepEqual([en.asked, en.ai], [1, 'asking']);
  assert.match(en.text, /^Planned \d+ min, less than 45: few quests within your level limit can be planned from here\. Quests across the sea are left for later \(2\): the route crosses only for a trip with 3 or more to do there\.$/);
  const es = run('esES');
  for (const out of [en, es]) assert.doesNotMatch(JSON.stringify([out.seen, out.verdicts, out.payload, out.text]), /killing|floor|grind|matar|729/i);
});

test('a plan with no steps: the tracker and the view say why in both languages, and the AI is not asked to order it', () => {
  const run = (locale, world, options = '') => json(options + `
    local r = PLAN()
    local ok, why = ns.Route:AskAI(r)
    local v, t = ns.RouteUI:ViewData(), ns.RouteUI:TrackerData()
    ns.RouteUI:RefreshTracker()
    RESULT = ns.Json.Encode({ steps = #r.steps, ai = r.ai or false, ok = ok, why = why, empty = v.empty, finished = v.finished or false,
      lines = { t.finished or false, t.detail or false, t.why or false } })`, { LOCALE: locale }, UNDERCITY + world);
  // Only two quests across the sea: too few to cross for.
  const en = run('enUS', ACROSS);
  assert.equal(en.steps, 0);
  assert.equal(en.ai, false);
  assert.equal(en.ok, false);
  const [lead, sea] = ['No quest within your level limit can be planned from here now.', 'Quests across the sea are left for later (2): the route crosses only for a trip with 3 or more to do there.'];
  assert.equal(en.why, lead);
  assert.equal(en.empty, `${lead} ${sea}`);
  assert.deepEqual(en.lines, [lead, sea, false]);
  assert.equal(en.finished, false, 'not "Route complete!"');
  const es = run('esES', ACROSS);
  assert.equal(es.empty, 'Ninguna misión dentro de tu límite de nivel se puede planear desde aquí ahora. Misiones al otro lado del mar, para más tarde (2): la ruta solo cruza por un viaje con 3 o más por hacer allí.');
  // No quest at all, and no level limit.
  const none = run('enUS', '', 'ns.Route:SetOption("levelCap", 0)\n');
  assert.deepEqual(none.lines, ['No quest can be planned from here now.', false, false]);
  assert.equal(none.ai, false);
});

test('hub chaining across the sea: with the near side dry, a hub spread over a zone there (its quests 400 yd and more apart, no one area) is taken whole with its crossing; two quests there are not', () => {
  const run = (across) => json(FLIGHTS + `
    local r = PLAN(true)
    local path = ns.Route.ZonePath(r)
    RESULT = ns.Json.Encode({ cross = COUNT(r, "cross"), q = QIDS(r), path = path })`, {}, SEA + `
    OFFER(3301, "Barrens Leftover", 1413, 30, 80, 47)
    ${across}
  `);
  // Four quests across Stranglethorn, about 450 yd apart each.
  const hub = run('for i = 1, 4 do OFFER(3100 + i, "Stranglethorn Job " .. i, 1434, 25 + i * 8, 25 + i * 8, 48) end');
  assert.equal(hub.cross, 1, hub.path);
  for (const q of [3101, 3102, 3103, 3104]) assert.ok(hub.q.includes(q), `${q} in ${hub.q.join()}`);
  // Two: fewer than CROSS_MIN_QUESTS with work across the sea.
  const two = run('for i = 1, 2 do OFFER(3100 + i, "Stranglethorn Job " .. i, 1434, 25 + i * 8, 25 + i * 8, 48) end');
  assert.equal(two.cross, 0, two.path);
});

test('looks on the way under the plan\'s least: no hub left, a lone quest far away joins when it passes the plan\'s bar (as a plan takes it), and is refused by that bar otherwise; one by the camp joins', () => {
  const run = (share) => json(FLIGHTS + PACE + `
    ns.Route.POOL_MAX = 0
    ns.QuestHelp.ROUTE_HERE = 0
    ns.Route.FILL_SHARE = ${share}
    local r = PLAN(true)
    local a = { minutes = r.minutes, least = r.minMinutes }
    GO(1413, 0.505, 0.305)
    ns.QuestHelp.ROUTE_HERE = 20
    WAIT(5)
    a.after = { IN_PLAN(r, 801), IN_PLAN(r, 802) }
    a.refused = ns.Route:Diagnostics().looksRefused or false
    RESULT = ns.Json.Encode(a)`, {}, WORLD + LOOK);
  const out = run(0.75);
  assert.ok(out.minutes < out.least, `${out.minutes} of ${out.least}`);
  assert.deepEqual(out.after, [true, true], JSON.stringify(out));
  const high = run(8);
  assert.deepEqual(high.after, [true, false], JSON.stringify(high));
  assert.match(high.refused, /p802 Poor Errand: \d+ xp\/min over [\d.]+ min, bar [1-9]\d*/);
});

// The owner's plan of 2026-12-26: level 59 in the Barrens, one quest in
// Feralas (in the game: Winterspring) and single quests in four other zones,
// two across the sea (fewer than CROSS_MIN_QUESTS), and a hub in Desolace
// with hours of work. JOB: a quest in the log worth `xp`, `n` creatures to kill.
const SHORT = SEA + `
  LEVEL = 59
  local XP = {}
  GetQuestLogRewardXP = function(id) return XP[id] end
  function JOB(id, name, map, x, y, xp, n)
    ADD_QUEST(id, name, map, x, y, false, 59)
    XP[id] = xp
    if n then OBJECTIVES[id] = { { text = "Beasts slain: 0/" .. n, finished = false } } end
  end
  MAP, POS, ZONE = 1413, { 0.5, 0.5 }, "The Barrens"
  JOB(1, "Far Errand", 1444, 0.50, 0.50, 11400)
  JOB(2, "Second Best", 1446, 0.55, 0.35, 8000)
  JOB(3, "Third", 1442, 0.50, 0.50, 2600)
`;
const SEA_ONE = 'JOB(21, "Across", 1434, 0.40, 0.30, 30000)\n';
const HUB_LONG = 'JOB(31, "Slog 1", 1443, 0.50, 0.50, 20000, 600); JOB(32, "Slog 2", 1443, 0.52, 0.50, 20000, 600)\n';
const HUB_GOOD = 'for i = 1, 4 do JOB(40 + i, "Camp " .. i, 1443, 0.48 + i * 0.01, 0.50, 6000, 20) end\n';
const shortPlan = (world, locale = 'enUS') => json(FLIGHTS + `
  local r = PLAN(true)
  local d = ns.Route:Diagnostics()
  RESULT = ns.Json.Encode({ q = QIDS(r), minutes = r.minutes, xp = r.xp, cross = COUNT(r, "cross"), datos = d.loneFar or false, verdicts = d.verdicts or {},
    text = ns.Route.ShortText(r) or false, zones = table.concat(ns.Route:ZonesAhead(r), " / ") })`, { LOCALE: locale }, WORLD + world);

test('hubs left on paper and none that can be taken (across the sea with one quest, no room): the best lone quests fill the plan toward its 45 minutes; what stays out says its real reason', () => {
  const out = shortPlan(SHORT + SEA_ONE + HUB_LONG);
  assert.deepEqual(out.q.slice().sort(), [1, 2], JSON.stringify(out));
  assert.equal(out.cross, 0);
  assert.match(out.datos, /^no hub left can be taken \(Desolace: room\): lone quests far away may fill the 45 minutes, \d taken$/);
  const why = Object.fromEntries(out.verdicts.map((v) => [v.split(' ')[0], v]));
  assert.match(why[3], /bar \d+ \(75% of the plan's rate\)$/);
  assert.match(why[21], /across the sea, the trip has 1 quest with work, needs 3/);
  assert.match(why[31], /no room in 180 minutes/);
  assert.doesNotMatch(JSON.stringify(out), /lone quest far away/i);
  const es = shortPlan(SHORT + SEA_ONE + HUB_LONG, 'esES');
  assert.deepEqual(es.q, out.q);
  assert.doesNotMatch(JSON.stringify([es.text, es.zones]), /suelta/);
});

test('a hub that can be taken goes first and the lone quests wait: past 45 minutes they need 75% of its rate; nothing but a lone quest across the sea is no plan', () => {
  const hub = shortPlan(SHORT + SEA_ONE + HUB_GOOD);
  for (const q of [41, 42, 43, 44]) assert.ok(hub.q.includes(q), JSON.stringify(hub));
  assert.ok(!hub.q.includes(3) && !hub.q.includes(21), JSON.stringify(hub));
  assert.ok(hub.minutes >= 45, String(hub.minutes));
  assert.equal(hub.datos, false, 'the hub alone fills the least');
  const alone = shortPlan(SHORT.replace(/\n  JOB\(\d.*/g, '') + SEA_ONE);
  assert.deepEqual([alone.q, alone.cross], [[], 0]);
  assert.match(alone.text, /Quests across the sea are left for later \(1\)/);
});
