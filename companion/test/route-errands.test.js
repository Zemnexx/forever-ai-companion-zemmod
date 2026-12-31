// Errands in a city (QuestHelp.CityErrand, Route.lua). Seen in the owner's
// game, 2026-12-29: level 12 in Orgrimmar, limit +2, and the plan left for the
// Barrens without a level 15 errand 90 seconds away that opens another worth 800.
//   - an errand inside one capital city has nothing to fight: the level limit
//     and the difficulty don't count, only the level the game asks for;
//   - what is here and worth its bar comes before what the plan ends with
//     elsewhere, when there is no room for both (Route.Select, hereFirst);
//   - a quest that waits for a level says so when that is why it is left out.
// Each zone map is 4000 yd across: one map unit is 40 yd.
import test from 'node:test';
import assert from 'node:assert/strict';
import { runLua } from './helpers.js';
import { BOOT, JOBS, ROUTE_FILES, ROUTE_PRELUDE } from './route-game.js';

// Level 12 in the middle of Orgrimmar (area 1637). ERRAND: a delivery there
// from 'at' to 'back' (level 15 unless o says otherwise), 'extra' for its row.
const CITY = `
  LEVEL = 12
  UnitXP, UnitXPMax = function() return 0 end, function() return 3000 end
  MAP, POS, ZONE = 1454, { 0.5, 0.5 }, "Orgrimmar"
  AREAS[1638] = "Thunder Bluff"
  function ERRAND(id, at, back, xp, o, extra)
    o = o or {}
    o.map, o.back, o.level = o.map or 1454, back, o.level or 15
    JOB(id, "Errand " .. id, at, nil, xp or 500, o)
    QUESTS[id].requiredLevel = o.req or 5
    for k, v in pairs(extra or {}) do QUESTS[id][k] = v end
  end
  local function at(area, x, y) return { [area] = { { x or 51, y or 51 } } } end
  OBJECTS[7001] = { name = "City Crate", spawns = at(1637) }
  OBJECTS[7002] = { name = "Barrens Crate", spawns = at(17) }
  OBJECTS[7012] = { name = "Crate Everywhere", spawns = { [1637] = { { 51, 51 } }, [17] = { { 51, 51 } } } }
  NPCS[7003] = { name = "City Vendor", spawns = at(1637) }
  NPCS[7004] = { name = "Barrens Vendor", spawns = at(17) }
  NPCS[7005] = { name = "City Rat", spawns = at(1637), minLevel = 12, maxLevel = 12 }
  NPCS[7006] = { name = "Two Homes", friendlyToFaction = "H", spawns = { [1637] = { { 50, 50 } }, [17] = { { 50, 50 } } } }
  NPCS[7007] = { name = "Another Faction's", friendlyToFaction = "A", spawns = at(17) }
  NPCS[7008] = { name = "Bluff Taker", friendlyToFaction = "H", spawns = at(1638) }
  NPCS[7009] = { name = "Nowhere", friendlyToFaction = "H" }
  ITEMS[7101] = { name = "Crated", objectDrops = { 7001 } }
  ITEMS[7102] = { name = "Crated Afar", objectDrops = { 7001, 7002 } }
  ITEMS[7103] = { name = "Sold", vendors = { 7004, 7003 } }
  ITEMS[7104] = { name = "Sold Afar", vendors = { 7004 } }
  ITEMS[7105] = { name = "Unknown" }
  ITEMS[7106] = { name = "Looted", npcDrops = { 7005 }, vendors = { 7003 } }
`;
const lua = (script, before = '', globals = {}) => runLua(JOBS + CITY + before + BOOT + script, globals, ROUTE_FILES, ROUTE_PRELUDE);
const json = (script, before, globals) => JSON.parse(lua(`local R, QH, out = ns.Route, ns.QuestHelp, {}\nREAL_RULES() STAY_OFF()\n${script}\nRESULT = ns.Json.Encode(out)`, before, globals));

test('an errand: a delivery, objects, items held or sold, a place to see, all in one capital; never one with a creature to kill or loot, an item nobody knows a source of, a kind, or a place elsewhere', () => {
  const is = {
    delivery: '',
    objects: 'objectives = { nil, { { 7001 } } }',
    held: 'objectives = { nil, nil, { { 7101 } } }',
    sold: 'objectives = { nil, nil, { { 7103 } } }',
    handed: 'objectives = { nil, nil, { { 7105 } } }, sourceItemId = 7105',
    place: 'triggerEnd = { "See the throne", { [1637] = { { 52, 52 } } } }, specialFlags = 2',
    spot: 'extraObjectives = { { { [1637] = { { 52, 52 } } }, "", "Light it" } }',
    otherFaction: 'startedBy = { { 7007, 40000 + 600 } }',
  };
  const not = {
    kill: 'objectives = { { { 7005 } } }',
    credit: 'objectives = { nil, nil, nil, nil, { { { 7005 }, 7005, "Rats" } } }',
    loot: 'objectives = { nil, nil, { { 7106 } } }',
    unknown: 'objectives = { nil, nil, { { 7105 } } }',
    objectsAfar: 'objectives = { nil, { { 7002 } } }',
    objectsAlsoAfar: 'objectives = { nil, { { 7012 } } }',
    heldAfar: 'objectives = { nil, nil, { { 7102 } } }',
    soldAfar: 'objectives = { nil, nil, { { 7104 } } }',
    placeAfar: 'triggerEnd = { "See the oasis", { [17] = { { 52, 52 } } } }, specialFlags = 2',
    placeUnknown: 'triggerEnd = { "See the feast", {} }',
    spotAfar: 'extraObjectives = { { { [17] = { { 52, 52 } } }, "", "Light it" } }',
    escort: 'triggerEnd = { "Escort the prisoner to safety", { [1637] = { { 52, 52 } } } }',
    event: 'specialFlags = 2',
    reputation: 'objectives = { nil, nil, nil, { { 76, 3000 } } }',
    spell: 'objectives = { nil, nil, nil, nil, nil, { { 6603 } } }',
    giverAfar: 'startedBy = { { 7006 } }',
    takerAfar: 'finishedBy = { { 7006 } }',
    otherCity: 'finishedBy = { { 7008 } }',
    nowhere: 'finishedBy = { { 7009 } }',
    startsFromItem: 'startedBy = { nil, nil, { 7101 } }',
  };
  const all = { ...is, ...not };
  const names = Object.keys(all);
  const out = json(`
    -- (Asked before the game says which faction the character is of: nothing is kept of it.)
    local side = UnitFactionGroup
    UnitFactionGroup = function() end
    out.early = QH.CityErrand(${600 + names.indexOf('otherFaction')})
    UnitFactionGroup = side
    ${names.map((k, i) => `out.${k} = QH.CityErrand(${600 + i})`).join('\n')}
    ERRAND(690, { 50, 52 }, { 52, 52 })
    out.before = QH.CityErrand(690)
    TAGS[690] = { tagID = 1, tagName = "Group" }
    out.group = QH.CityErrand(690)
    out.barrens = QH.CityErrand(691)`, `
    ${names.map((k, i) => `ERRAND(${600 + i}, { 50, 52 }, { 52, 52 }, 500, nil, { ${all[k]} })`).join('\n')}
    ERRAND(691, { 50, 52 }, { 52, 52 }, 500, { map = 1413 })`);
  assert.deepEqual(names.filter((k) => out[k]), Object.keys(is));
  assert.deepEqual([out.early, out.before, out.group, out.barrens], [false, true, false, false]);
});

// In the city: 610 (level 15, use something there) opens 611 (level 18, red);
// 605 is level 10; 620 out to the Barrens and 640 (rats to kill in the city),
// level 15 both; 630 needs level 13; and quests at the character's level to do
// (651 to 654).
const PLAN12 = `
  ERRAND(605, { 51, 50.5 }, { 51.5, 50.5 }, 500, { level = 10 })
  ERRAND(610, { 52, 50 }, { 52, 50 }, 500, nil, { objectives = { nil, { { 7001 } } }, objectivesText = "Open 10 City Crates." })
  ERRAND(611, { 52.5, 50 }, { 53, 50 }, 800, { level = 18, after = 610 })
  ERRAND(620, { 51, 50 }, { 50, 50 }, 500)
  QUESTS[620].finishedBy = { { 7006 } }
  ERRAND(630, { 51, 49 }, { 52, 49 }, 500, { req = 13 })
  JOB(640, "Rats", { 50, 52 }, { 51, 53 }, 900, { map = 1454, count = 5, level = 15 })
  for i = 1, 4 do JOB(650 + i, "Work " .. i, { 48, 48 + i }, { 47, 48 + i }, 900, { map = 1454, count = 8, level = 12 }) end
`;

test('an errand is planned as it is, however high; what has something to fight or leads out of the city waits for the level limit, an errand for the level it requires', () => {
  const run = (cap, more = '') => json(`
    R:SetOption("levelCap", ${cap})
    local r = PLAN(true)
    for _, q in ipairs({ 605, 610, 611, 620, 630, 640 }) do
      local s = r.stops["p" .. q]
      out[tostring(q)] = s and { s.atLevel or 0, s.rel } or false
    end
    local o = r.stops.o610
    out.work = o and { o.rel, o.minutes } or false
    out.hard = r.excluded.hard or 0
    local function details(id) local _, i = STEP(r, id) return i and R:DetailsText(i) or "" end
    out.errand, out.fight = details("p610"), details("p640")
    ${more}`, PLAN12);
  const two = run(2, `
    -- (The nearby ones the pool doesn't have: only the fight for the limit.)
    R.lastBuild.stops = {}
    local function near(id) return { id = id, name = "Q", level = 15, at = { map = 1454, x = 50.5, y = 50, zone = "Orgrimmar" } } end
    out.near = R:NearbyLeftOut({ stops = {}, pool = { read = 1, kept = 1, beyond = 0 } }, { nearby = { near(610), near(640) }, level = 12 }, R.Here())`);
  assert.deepEqual(two[610], [0, 0]);
  assert.deepEqual(two[605], [0, -2], 'one below the character keeps its own level');
  assert.deepEqual(two[611], [0, 0], 'six levels above, a follow-up');
  assert.deepEqual(two[640], [13, 2], 'level 15, limit +2');
  assert.deepEqual(two[630], [13, -1]);
  assert.deepEqual(two.work, [0, 3], 'ten to use, USE_MIN each: no harder for its level');
  assert.doesNotMatch(two.errand, /Level 15|above you/);
  assert.match(two.fight, /Level 15: 2 levels above you/);
  assert.ok(two[620] === false || two[620][0] === 13, String(two[620]));
  assert.match(two.near[0], /^p610 Q: not in the pool/);
  assert.equal(two.near[1], 'p640 Q: level limit (+3, limit +2): from level 13');
  const one = run(1);
  assert.deepEqual([one[610], one[611]], [[0, 0], [0, 0]], 'whatever the limit');
  // A level gained: still no harder.
  const up = run(2, `LEVEL = 13 FIRE("PLAYER_LEVEL_UP", 13) out.up = { R:Current().stops.o610.rel, R:Current().stops.o640.rel }`);
  assert.deepEqual(up.up, [0, 2]);
});

test('from level 20 on too, and from another zone: the pool has an errand past what it counts as too hard; a fight is left out and counted', () => {
  const run = (where) => json(`
    LEVEL = 24
    ${where}
    local r, pool = PLAN(true), {}
    for _, s in ipairs(R.lastBuild.stops) do pool[s.id] = s end
    out.pool = { pool.p615 ~= nil and pool.p615.rel, pool.p616 ~= nil, pool.p617 ~= nil }
    out.hard = r.excluded.hard or 0
    out.why = R:RouteReason(r, 616, 3)`, `
    ERRAND(615, { 52, 50 }, { 52, 51 }, 900, { level = 35 })
    JOB(616, "Rats", { 50, 52 }, { 51, 53 }, 900, { map = 1454, count = 5, level = 27 })
    JOB(617, "Work", { 50, 53 }, { 51, 53 }, 900, { map = 1454, count = 5, level = 24 })
    for q = 615, 617 do QUESTS[q].requiredLevel = 20 end`);
  for (const where of ['', 'MAP, POS, ZONE = 1413, { 0.5, 0.5 }, "The Barrens"']) {
    const out = run(where);
    assert.deepEqual(out.pool, [0, false, true], where);
    assert.equal(out.hard, 1, where);
    assert.equal(out.why, 'level limit (+3, limit +2): from level 25', where);
  }
});

test('an errand in the log, or picked up after the plan, is no more above the limit than any other; nor for a look on the way', () => {
  const out = json(`
    -- In the log at the plan: its work not only on the way.
    IN_LOG(612)
    local r = PLAN(true)
    out.log = { r.stops.o612 ~= nil and (r.stops.o612.onWay or "plan"), r.stops.o612 ~= nil and r.stops.o612.rel }
    -- Picked up later: it joins.
    out.before = r.stops.o613 ~= nil
    ACCEPT(613, "Errand 613", 19)
    r = R:Current()
    out.joined = { r.stops.o613 ~= nil or r.stops.t613 ~= nil, r.aside ~= nil }
    -- Found by the look after a hand-in that opens them: right here, 7 above.
    DONE[#DONE + 1], DONE_SET[999] = 999, true
    NOW = NOW + 30
    R:OnTurnedIn(999)
    for _ = 1, 5 do NOW = NOW + 1 R:Tick() RUN_FRAMES(100) end
    r = R:Current()
    out.looked = { r.stops.p614 ~= nil and r.stops.p614.rel, r.stops.p641 ~= nil }
    out.level = R:OptionsLeaveOut({ id = 613, level = 19 }) or false
    out.fight = R:OptionsLeaveOut({ id = 641, level = 19 }) or false`, `
    ${[612, 613].map((q) => `ERRAND(${q}, { 52, 50 }, { 52, 50 }, 900, { level = 19 }, { objectives = { nil, { { 7001 } } }, objectivesText = "Open 2 City Crates." })`).join('\n')}
    ERRAND(614, { 50.5, 50 }, { 51, 50 }, 900, { level = 19 })
    JOB(641, "Rats Too", { 50.5, 50 }, { 51, 53 }, 900, { map = 1454, count = 2, level = 19 })
    -- (Not in the plan's pool: they come up later.)
    QUESTS[613].preQuestSingle, QUESTS[614].preQuestSingle, QUESTS[641].preQuestSingle = { 999 }, { 999 }, { 999 }
    for i = 1, 4 do JOB(650 + i, "Work " .. i, { 48, 48 + i }, { 47, 48 + i }, 900, { map = 1454, count = 8, level = 12 }) end`);
  assert.deepEqual(out.log, ['plan', 0]);
  assert.equal(out.before, false);
  assert.deepEqual(out.joined, [true, false]);
  assert.deepEqual(out.looked, [0, false]);
  assert.deepEqual([out.level, out.fight], [false, 'levelCap']);
});

// Right here in the city, but only from level 13; by then the plan is in the Barrens, 200 zone units away.
const WAITS = (level, req, xp = 900) => `
  JOB(640, "Rats", { 50, 51 }, { 50, 52 }, ${xp}, { map = 1454, count = 5, level = ${level} })
  QUESTS[640].requiredLevel = ${req}
  for i = 1, 6 do JOB(650 + i, "Work " .. i, { 50, 48 + i }, { 51, 48 + i }, 1500, { count = 14, level = 12 }) end
`;

test('left out because it waits for a level: the reason says so, with the level; not when it is not worth it anyway', () => {
  const run = (before) => json(`
    local r = PLAN(true)
    out.plan = { r.stops.p640 ~= nil, r.stops.o651 ~= nil, r.minutes }
    out.why = R:RouteReason(r, 640)
    out.none = { R.LimitReason(2, 2, 12), R.LimitReason(3, 2) }
    for _, e in ipairs(r.verdicts and r.verdicts.list or {}) do if e.q == 640 then out.verdict, out.text = e.why, R.VerdictText(e) end if e.q == 642 then out.next = e.why end end
    out.hard = r.excluded.hard or 0
    -- (Its level put back for later: a plan at level 13 takes it.)
    out.at = 0
    for _, s in ipairs(R.lastBuild.stops) do if s.id == "p640" then out.at = s.atLevel end end`, before);
  const limit = run(WAITS(15, 5));
  assert.deepEqual(limit.plan.slice(0, 2), [false, true]);
  assert.deepEqual([limit.why, limit.verdict, limit.hard, limit.at], ['level limit (+3, limit +2): from level 13', 'level', 1, 13]);
  assert.equal(limit.text, 'it needs a higher level (its own or your level limit) than this plan brings you to');
  assert.deepEqual(limit.none, ['level limit (+2, limit +2)', 'level limit (+3, limit +2)'], 'no level to name');
  const required = run(WAITS(14, 13));
  assert.deepEqual([required.why, required.verdict, required.hard], ['required level 13: the plan doesn\'t reach it in time', 'level', 0]);
  // Worth too little right here as well, next to nothing or just under its bar: that is the reason.
  for (const xp of [20, 560]) {
    const poor = run(WAITS(15, 5, xp));
    assert.equal(poor.plan[0], false);
    assert.notEqual(poor.verdict, 'level', String(xp));
    assert.doesNotMatch(poor.why, /from level/);
  }
  // Nor would the level help: part of its work is where the plan doesn't go.
  assert.equal(run(`${WAITS(15, 5)}
    NPCS[7015] = { name = "Bluff Rat", spawns = { [1638] = { { 51, 51 } } }, minLevel = 12, maxLevel = 12 }
    QUESTS[640].objectives = { { { 50640 }, { 7015 } } }`).verdict, 'split');
  // Worth it only for what it opens.
  const opens = run(`${WAITS(15, 5, 20)} JOB(642, "More Rats", { 50, 51 }, { 50, 52 }, 1600, { map = 1454, count = 5, level = 14, after = 640 })`);
  assert.deepEqual([opens.why, opens.verdict, opens.next], ['level limit (+3, limit +2): from level 13', 'level', 'opener']);
});

// The owner's case, smaller: an errand here (610, which opens 611) worth 173 xp
// a minute, over the plan's bar but less than the plan, and quests far off (651
// and on, in a row) that fill its stops.
const FULL = (n = 10, more = '') => `
  ERRAND(610, { 52, 50 }, { 52, 50 }, 200, nil, { objectives = { nil, { { 7001 } } }, objectivesText = "Open 4 City Crates." })
  ERRAND(611, { 52.5, 50 }, { 53, 50 }, 500, { after = 610 })
  for i = 1, ${n} do JOB(650 + i, "Work " .. i, { 50, 40 + 2 * i }, { 53, 40 + 2 * i }, 1700, { count = 14, level = 12 }) end
  ${more}
`;
// The plan with room for 30 stops: its order, and what the script notes.
const filled = (before, set = '', script = '') => json(`
    ns.Route.MAX_STOPS = 30 ${set}
    local r = PLAN(true)
    out.line, out.rate, out.here, out.why = LINE(r), r.xpPerHour, r.hereFirst or {}, R:RouteReason(r, 610, 3) or ""
    ${script}`, before);
// The far quests in the order they are walked, 'n' of them.
const far = (n) => ['p', 'o', 't'].map((k) => Array.from({ length: n }, (_, i) => `${k}${651 + (k === 'o' ? n - 1 - i : i)}`).join(' ')).join(' ');
const OFF = 'R.HERE_FIRST = 0';

test('no room for an errand where the character stands, though worth its bar: quests the plan ends with make room, whole', () => {
  const off = filled(FULL(), OFF);
  assert.deepEqual([off.line, off.here], [far(10), []]);
  const out = filled(FULL(), '', `
    for _, e in ipairs(r.verdicts.list) do if e.q == 660 then out.verdict = { e.why, e.kind } end end
    out.diag = R:Diagnostics().hereFirst
    -- Planned again from the same place: it stays.
    out.again = LINE(PLAN(true))`);
  assert.equal(out.line, `p610 o610 t610 p611 t611 ${far(8)}`, 'five stops short: the two that start last');
  assert.ok(out.rate < off.rate && out.rate > off.rate * 0.95, `${out.rate} ${off.rate}`);
  assert.deepEqual(out.verdict, ['room', 'stops']);
  assert.match(out.diag, /^610, 611: in the zone you stood in/);
  assert.equal(out.again, out.line);
  // Without the lack of room nobody has to go.
  assert.equal(filled(FULL(), 'R.MAX_STOPS = 35').line, `p610 o610 t610 p611 t611 ${far(10)}`);
});

test('what makes room is as few quests as it takes, never one complete to hand in, nor one last chance', () => {
  // Three stops short. The plan starts 670 (complete) and 663 (two stops) last: the one stays, the other
  // is not enough, and not needed with 659.
  const ends = FULL(9, `
    QUESTS[611] = nil
    XPS[610][2] = 500
    JOB(663, "Letter", { 50, 62 }, nil, 240, { back = { 53, 62 }, level = 12 })
    JOB(670, "Done", { 50, 50 }, { 50, 50 }, 900, { back = { 50, 65 }, level = 12 })
    IN_LOG(670)
    COMPLETE[670] = true`);
  assert.equal(filled(ends, OFF).line, `${far(9)} p663 t670 t663`);
  assert.equal(filled(ends).line, `p610 o610 t610 ${far(8)} p663 t670 t663`);
  // 660 can't be picked up any more a level on: 658 and 659 go.
  assert.equal(filled(FULL(10, 'QUESTS[660].requiredMaxLevel = 12')).line.replace(/\S*(651|652|653|654|655|656|657) ?/g, ''), 'p610 o610 t610 p611 t611 p660 o660 t660 ');
});

test('no room for want of minutes: the same; and what they leave over is for another quest that had no room', () => {
  // 84 minutes: 659, the longest, goes for 5 minutes here; 662 fits in the rest.
  const run = (set) => filled(FULL(8, `
    JOB(659, "Long", { 50, 58 }, { 53, 58 }, 4000, { count = 30, level = 12 })
    JOB(662, "Short", { 46, 50 }, { 49, 50 }, 1600, { count = 14, level = 12 })`), `R.MAX_STOPS, R.PLAN_MAX_MINUTES = 50, 84 ${set}`, `
    out.has = { r.stops.p610 ~= nil, r.stops.p659 ~= nil, r.stops.p662 ~= nil }
    for _, e in ipairs(r.verdicts.list) do if e.q == 659 then out.verdict = { e.why, e.kind } end end`);
  assert.deepEqual(run(OFF).has, [false, true, false]);
  const out = run('R.HERE_LOSS = 0.1');
  assert.deepEqual([out.has, out.here, out.verdict], [[true, false, true], [610, 611], ['room', 'time']]);
  // Without the longest the plan is more than HERE_LOSS worse.
  assert.deepEqual(run('').has, [false, true, false]);
});

test('the best first, HERE_FIRST choices at most, and the plan no more than HERE_LOSS worse for all of them', () => {
  const run = (errands, set) => filled(FULL(10, `QUESTS[610], QUESTS[611] = nil, nil ${errands}`), set).here;
  const four = 'for i = 1, 4 do ERRAND(620 + i, { 55 - i, 50 }, { 55.5 - i, 50 }, 194 - i) end';
  assert.deepEqual(run(four, ''), [622, 623, 624]);
  assert.deepEqual(run(four, 'R.HERE_FIRST = 4'), [621, 622, 623, 624]);
  assert.deepEqual(run(four, 'R.HERE_FIRST, R.HERE_LOSS = 4, 0.03'), [622, 623, 624]);
  // The farther one is worth more per minute.
  assert.deepEqual(run('ERRAND(621, { 51, 50 }, { 51.5, 50 }, 191) ERRAND(622, { 52, 50 }, { 52.5, 50 }, 236)', 'R.HERE_FIRST = 1'), [622]);
});

test('its bar is the one it passed in the fill, though the plan is better by now', () => {
  // (As if the plan had grown by a fifth between the fill and the last look, its order made then.)
  const out = filled(FULL(), 'local order = R.LocalOrder function R.LocalOrder(...) R.FILL_SHARE = 0.9 return order(...) end', 'out.bar = R.PlanBar(r)');
  assert.ok(out.bar > 175, `610 and 611: 173 a minute, the bar ${out.bar}`);
  assert.deepEqual(out.here, [610, 611]);
});

test('worth its bar in the fill, with no room: that stands, though the order walked asks a few seconds more for it', () => {
  // 150 a minute against a bar of 149 there, 146 once it takes 6 seconds more. One choice: the pair, not 610 by itself.
  const run = (xp) => filled(FULL(10, `XPS[611][2] = ${xp}`), `R.HERE_FIRST = 1
    local select, order, offered = R.Select, R.LocalOrder, nil
    function R.Select(stops, here, opts) offered = stops return select(stops, here, opts) end
    function R.LocalOrder(...)
      for _, s in ipairs(offered) do if s.id == "o610" then s.minutes = s.minutes + 0.1 end end
      return order(...)
    end`);
  assert.deepEqual(run(410).here, [610, 611]);
  // Under it in the fill: not worth it.
  assert.deepEqual(run(398).here, []);
});

// Planned again where the character still stands (the owner's click on "Plan
// again"). AGAIN: a plan, with the plan's rate grown since its fill as above:
// 610 no longer passes its bar at the last look, so as an ordinary quest of
// the last plan it would make way for the far ones and come back in the plan
// after that (seen in the owner's game with 1.46.0).
const AGAIN = `
  local order, share = R.LocalOrder, R.FILL_SHARE
  function R.LocalOrder(...) R.FILL_SHARE = 0.9 return order(...) end
  function AGAIN()
    R.FILL_SHARE = share
    local r = PLAN(true)
    return { line = LINE(r), here = r.hereFirst or {}, rate = r.xpPerHour, err = R.lastError or false }
  end
  R.MAX_STOPS = 30`;
const times = (script, before = FULL()) => json(`${AGAIN}\n${script}`, before);
const HERE = `p610 o610 t610 p611 t611 ${far(8)}`;

test('planned again and again from there: what came in for being here stays, and the plan with it', () => {
  // (A new plan each time, and the last one as it stands.)
  for (const stay of ['', 'STAY_ON() ']) {
    const out = times(`${stay}for i = 1, 4 do out[i] = AGAIN() end`);
    for (const [i, plan] of out.entries()) assert.deepEqual([plan.line, plan.here, plan.rate, plan.err], [HERE, [610, 611], out[0].rate, false], `${stay}plan ${i + 1}`);
  }
  // The errand done, what it opened stays the same way, though 611 alone counts then.
  const rest = times(`
    AGAIN()
    ACCEPT(610, "Errand 610", 15)
    COMPLETE[610] = true
    TURN_IN(610)
    out.now = AGAIN()
    COMPLETE[611] = true
    ACCEPT(611, "Errand 611", 15)
    out.log = AGAIN()`);
  assert.match(rest.now.line, /^p611 t611 p651 /);
  assert.match(rest.log.line, /^t611 p651 /);
  assert.deepEqual([rest.now.here, rest.log.here], [[611], [611]]);
});

test('gone to another zone, or part of it elsewhere now: a quest like any other again', () => {
  const away = times('out.first = AGAIN() GO(1413, 0.5, 0.41) out.next = AGAIN()');
  assert.deepEqual(away.first.here, [610, 611]);
  assert.deepEqual([away.next.here, away.next.line], [[], far(10)]);
  // (As if 651 had been let in here too: what is left of it is in the Barrens.)
  const part = times('AGAIN() table.insert(R:Current().hereFirst, 651) out.next = AGAIN()');
  assert.deepEqual([part.next.here, part.next.line], [[610, 611], HERE]);
});

test('those kept count: never more than HERE_FIRST choices nor HERE_LOSS in all, however often it is planned', () => {
  const four = FULL(10, `QUESTS[610], QUESTS[611] = nil, nil
    for i = 1, 4 do ERRAND(620 + i, { 55 - i, 50 }, { 55.5 - i, 50 }, 194 - i) end`);
  const run = (script) => times(script, four);
  const same = run('for i = 1, 4 do out[i] = AGAIN() end');
  for (const plan of same) assert.deepEqual([plan.here, plan.rate], [[622, 623, 624], same[0].rate]);
  // Fewer allowed by then: the ones worth the least are quests like any other again.
  const fewer = run('out.first = AGAIN() R.HERE_FIRST = 1 out.next = AGAIN()');
  assert.deepEqual([fewer.first.here, fewer.next.here], [[622, 623, 624], [623]]);
  // Less allowed: against the plan without them, which has the far quests they took the place of (the three take 3.9%).
  const less = run('R.HERE_FIRST = 0 out.off = AGAIN() ns.Core:CharData().route = nil R.HERE_FIRST = 3 out.first = AGAIN() R.HERE_LOSS = 0.03 out.next = AGAIN()');
  assert.deepEqual([less.first.here, less.next.here], [[622, 623, 624], [623]]);
  assert.ok(less.first.rate < less.off.rate * 0.97 && less.next.rate >= less.off.rate * 0.97, `${less.first.rate}, ${less.next.rate} against ${less.off.rate}`);
  // More turn up later: only for what the one kept leaves of both (624 takes 2%, another 2% more).
  const later = (set) => json(`
    R.MAX_STOPS = 30
    local function P() local r = PLAN(true) return { r.hereFirst or {}, r.xpPerHour } end
    QUESTS[622].requiredLevel, QUESTS[623].requiredLevel = 60, 60
    out[1] = P()
    QUESTS[622].requiredLevel, QUESTS[623].requiredLevel = 5, 5
    ${set}
    out[2], out[3] = P(), P()`, four).map(([here]) => here.join(' '));
  assert.deepEqual(later(''), ['624', '622 623 624', '622 623 624']);
  assert.deepEqual(later('R.HERE_FIRST = 2'), ['624', '623 624', '623 624']);
  assert.deepEqual(later('R.HERE_LOSS = 0.03'), ['624', '624', '624']);
  // The last plan does not stay without them, though it earns more: a plan may lose that much for them.
  assert.deepEqual(later('STAY_ON()'), ['624', '622 623 624', '622 623 624']);
});

test('an errand and all it opens came in as one choice, and stay one when each stands by itself', () => {
  // 610 opens 611 and 613: 4.6% for the three, HERE_FIRST and HERE_LOSS leave no room for counting them twice.
  const opens = FULL(10, 'ERRAND(613, { 52.5, 50 }, { 53, 50 }, 200, { after = 610 })');
  const out = times(`
    R.HERE_FIRST = 1
    local function P()
      local a, seen = AGAIN(), {}
      a.cost = 0
      for _, e in pairs(R:Current().hereTook or {}) do if not seen[e.id] then seen[e.id], a.cost = true, a.cost + e.cost end end
      return a
    end
    out[1], out[2] = P(), P()
    ACCEPT(610, "Errand 610", 15)
    COMPLETE[610] = true
    TURN_IN(610)
    out[3], out[4] = P(), P()`, opens);
  assert.deepEqual(out.map((p) => p.here), [[610, 611, 613], [610, 611, 613], [611, 613], [611, 613]]);
  assert.deepEqual([out[1].rate, out[3].rate], [out[0].rate, out[2].rate]);
  for (const p of out) assert.ok(p.cost > 0.04 && p.cost <= 0.05, `${p.cost}`);
  // A plan of 1.46.0 noted no choices: a follow-up counts with the errand that opens it.
  const old = times('AGAIN() R:Current().hereTook = nil R.HERE_FIRST = 1 out.next = AGAIN()');
  assert.deepEqual([old.next.here, old.next.line], [[610, 611], HERE]);
});

test('a fresh plan without it does not win for that alone', () => {
  // Worth less than its bar by now, so a plan made afresh leaves it: 5% better, with a margin of 3%.
  const run = (loss, set = '') => times(`
    R.PLAN_MARGIN = 0.03 ${set}
    out.first = AGAIN()
    XPS[611][2] = 300
    R.HERE_LOSS = ${loss}
    out.next = AGAIN()
    ns.Core:CharData().route = nil
    out.fresh = AGAIN()`);
  const kept = run(0.05);
  assert.deepEqual([kept.next.here, kept.fresh.here, kept.fresh.line], [[610, 611], [], far(10)]);
  assert.ok(kept.fresh.rate > kept.next.rate * 1.03, `${kept.fresh.rate} against ${kept.next.rate}`);
  // Nor against the last plan as it stands.
  assert.deepEqual(run(0.05, 'STAY_ON() R.PLAN_MARGIN = -1').next.here, [610, 611]);
  // More than it may cost: like any other, and the fresh plan is used.
  assert.deepEqual([run(0.01).next.here, run(0.01).next.line], [[], far(10)]);
});

test('nobody makes room for what is here when it is not worth its bar, the plan ends here or would have to come back for it, nor for a quest that leads elsewhere or has work there', () => {
  const run = (more) => filled(FULL(10, more));
  // 660 handed in here, last: the next plan begins here.
  const home = run(`
    NPCS[7010] = { name = "City Taker", friendlyToFaction = "H", spawns = { [1637] = { { 55, 50 } } } }
    QUESTS[660].finishedBy = { { 7010 } }
    XPS[660][2] = 4000`);
  assert.match(home.line, /^p651 .* t660$/);
  assert.doesNotMatch(home.line, /p610/);
  // Every quest of the plan is picked up here: none of them is one it only ends with.
  const begun = run(`
    NPCS[7014] = { name = "City Giver", friendlyToFaction = "H", spawns = { [1637] = { { 50, 50 } } } }
    for i = 1, 10 do QUESTS[650 + i].startedBy = { { 7014 } } end`);
  assert.equal(begun.line.split(' ').length, 30);
  assert.doesNotMatch(begun.line, /p610/);
  const others = {
    'worth less than its bar': ['XPS[611][2] = 200', /yd away/],
    // (Its taker stands elsewhere too, so no errand; the plan reaches level 13 far from here.)
    'waits for level 13': [`
      QUESTS[611] = nil
      XPS[610][2] = 3000
      QUESTS[610].finishedBy = { { 7006 } }`, /^level limit \(\+3, limit \+2\): from level 13$/],
    'handed in elsewhere': [`
      QUESTS[611] = nil
      XPS[610] = { 12, 900 }
      QUESTS[610].questLevel = 12
      NPCS[7011] = { name = "Barrens Taker", friendlyToFaction = "H", spawns = { [17] = { { 50, 41 } } } }
      QUESTS[610].finishedBy = { { 7011 } }`, /^giver \d+ yd away; \d+ xp\/min with the rides, no room in 30 stops \(60 steps\)$/],
    'more of its work in Thunder Bluff': [`
      QUESTS[611] = nil
      XPS[610][2] = 900
      OBJECTS[7013] = { name = "Bluff Crate", spawns = { [1638] = { { 51, 51 } } } }
      QUESTS[610].objectives = { nil, { { 7001 }, { 7013 } } }`, /^its work is also in Thunder Bluff/],
  };
  for (const [name, [more, why]] of Object.entries(others)) {
    const out = run(more);
    assert.equal(out.line, far(10), name);
    assert.match(out.why, why, name);
  }
});
