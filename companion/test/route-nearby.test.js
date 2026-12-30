// Quests near the character in the quest route (Route.lua, QuestHelp.lua):
// a quest to pick up comes only with its work (the owner's rule), so a
// quest above the level limit, or one whose work is on another continent,
// is never picked up; the look after a hand-in and on the way adds a quest
// with its work; quest givers right by the character are offered with
// their work when it fits; and the diagnostics' "nearby left out". Each
// zone map is 4000 yd across: one map unit is 40 yd.
import test from 'node:test';
import assert from 'node:assert/strict';
import { runLua } from './helpers.js';
import { BOOT, ROUTE_FILES, ROUTE_PRELUDE } from './route-game.js';

const lua = (script, globals = {}, before = '') => runLua(before + BOOT + script, globals, ROUTE_FILES, ROUTE_PRELUDE);
const json = (script, globals, before) => JSON.parse(lua(script, globals, before));

// A camp in Ashenvale: the character (level 47) stands at (50, 50) with one
// quest in the log nearby (its objective at 52, 50, handed in at 57, 50).
const CAMP = `
  for k in pairs(QUESTS) do QUESTS[k] = nil end
  LOG = {}
  LEVEL = 47
  MAP, POS, ZONE, SUBZONE = 1440, { 0.5, 0.5 }, "Ashenvale", "Camp"
  function GIVER(id, name, x, y, area) NPCS[id] = { name = name, friendlyToFaction = "H", spawns = { [area or 331] = { { x, y } } } } end
  function OFFER(id, name, level, giver, extra, zone)
    QUESTS[id] = QUEST_ROW(name, zone or 331, level, giver, extra)
    QUESTS[id].requiredLevel = 40
  end
  ADD_QUEST(500, "Camp Work", 1440, 0.52, 0.50, false, 47)
  function STEP_OF(r, id) for k, st in ipairs(r.steps) do if st.stop == id then return k end end end
  function COUNT_STEPS(r, id) local n = 0 for _, st in ipairs(r.steps) do if st.stop == id then n = n + 1 end end return n end
  -- Frames until the look has run (the route ticks once a second).
  function WAIT(seconds) RUN_FRAMES(math.floor(seconds / 0.016) + 1) end
`;

// Two quest givers 150 yd away with quests 3 and 4 levels above (the limit
// is +2), one 600 yd away, and a red one (+5); each with its work by its
// giver, so nothing but the level keeps them out.
const LATER = `
  GIVER(8001, "Camp Elder", 53.75, 50)
  OFFER(600, "Long Walks on the Beach", 50, 8001)
  OFFER(601, "Up the Hill", 51, 8001)
  GIVER(8002, "Far Elder", 50, 65)
  OFFER(602, "Far Errand", 50, 8002)
  OFFER(603, "Too Red", 52, 8001)
  GIVE_WORK()
`;

test('above the limit: quests 3-4 levels above from a giver on the route are never picked up, nor their work: too hard, with why', () => {
  const run = (extra = '') => json(`
    ${extra}
    local r = PLAN(true)
    local a = { stops = {}, hard = r.excluded.hard or 0, nearby = ns.Route:Diagnostics().nearbyLeftOut or {},
      left = ns.RouteUI:ViewData().leftOut or "" }
    for id in pairs(r.stops) do a.stops[#a.stops + 1] = id end
    table.sort(a.stops)
    for _, z in ipairs(r.outlook) do if z.name == "Ashenvale" then a.quests, a.xp = z.quests, z.xp end end
    a.payload = {}
    for _, s in ipairs(ns.Route:Payload(r).stops) do a.payload[#a.payload + 1] = s.id end
    RESULT = ns.Json.Encode(a)`, {}, CAMP + LATER + extra);
  const out = run();
  // The Camp Elder stands 70 yd from Camp Work's objective, 150 yd from the character: still not.
  assert.deepEqual(out.stops, ['o500', 't500']);
  assert.deepEqual(out.payload, ['o500', 't500']);
  assert.equal(out.hard, 3, 'the three within reach of the limit, near or far: too hard');
  assert.match(out.left, /3 too hard for now/);
  assert.deepEqual(out.nearby, ['p600 Long Walks on the Beach: level limit (+3, limit +2): from level 48', 'p601 Up the Hill: level limit (+4, limit +2): from level 49',
    'p602 Far Errand: level limit (+3, limit +2): from level 48']);
  // Nor in the zone's outlook: the same without these quests.
  const without = run('QUESTS[600], QUESTS[601], QUESTS[602], QUESTS[603] = nil, nil, nil, nil');
  assert.equal(out.quests, without.quests);
  assert.equal(out.xp, without.xp);
});

test('above the limit: no limit plans them whole like any quest, a +5 never; one picked up anyway does not join (the plan is out of date)', () => {
  const out = json(`
    local a = {}
    ns.Route:SetOption("levelCap", 0)
    local r = PLAN(true)
    a.any = { r.stops.p600 ~= nil, r.stops.o600 ~= nil, r.stops.t600 ~= nil }
    a.anyP603 = r.stops.p603 ~= nil
    ns.Route:SetOption("levelCap", 2)
    r = PLAN(true)
    -- Picked up anyway: not in the route, and the route says why.
    ACCEPT(600, "Long Walks on the Beach", 50)
    a.o600 = r.stops.o600 ~= nil
    a.stale = ns.Route:StaleText(r) or false
    a.notAdded = r.notAdded and #r.notAdded or 0
    RESULT = ns.Json.Encode(a)`, {}, CAMP + LATER);
  assert.deepEqual(out.any, [true, true, true], 'with no limit it is an ordinary quest, with its work');
  assert.equal(out.anyP603, false, 'red (+5) is never offered');
  assert.equal(out.o600, false);
  assert.match(out.stale, /^Out of date: you picked up Long Walks on the Beach/);
  assert.equal(out.notAdded, 0);
});

// The owner's case: "Home on the Range" handed in at the camp makes "Gettin'
// Buzzed" available there, at the character's level.
// The look after a hand-in is what finds a follow-up the database does not
// predict (CHAIN_DEPTH 0 here: these tests are about the look; the predicted
// chains are in route-plan.test.js).
const BUZZED = `
  ns.Route.CHAIN_DEPTH = 0
  LEVEL = 48
  LOG = {}
  ADD_QUEST(700, "Home on the Range", 1440, 0.50, 0.52, true, 48)
  NPCS[9700].spawns = { [331] = { { 51, 50 } } }
  NEXT_WAYPOINT[700] = { 1440, 0.51, 0.50 }
  GIVER(8700, "Kroum", 51.25, 50)
  OFFER(701, "Gettin' Buzzed", 48, 8700, { preQuestSingle = { 700 } })
  -- (Its work: a creature by Kroum, handed in to him.)
  GIVE_WORK()
  -- The game's list of completed quests lags behind the hand-in.
  function TURN_IN_LAGGING(id)
    TURN_IN(id)
    for i, q in ipairs(DONE) do if q == id then table.remove(DONE, i) break end end
    DONE_SET[id] = nil
  end
`;

test('after a hand-in: the follow-up from a giver at the same camp is the next step, with its work, once, marked added', () => {
  const out = json(`
    local r = PLAN(true)
    local a = { before = r.stops.p701 ~= nil }
    TURN_IN_LAGGING(700)
    a.soon = r.stops.p701 ~= nil
    WAIT(5)
    a.after = r.stops.p701 ~= nil
    a.work = { r.stops.o701 ~= nil, r.stops.t701 ~= nil }
    a.trigger = r.resorted and r.resorted.trigger or false
    local cur = ns.Route:CurrentIndex(r)
    a.next = cur and r.steps[cur].stop or false
    a.added = cur and r.steps[cur].added or false
    a.sub = cur and ns.RouteUI.RowSub(ns.Route:Rows()[cur]) or false
    a.looks = ns.Route:Diagnostics().looks
    a.printed = PRINTED[#PRINTED]
    -- Another look later adds nothing twice.
    NOW = NOW + 30
    ns.Route:OnTurnedIn(999)
    WAIT(5)
    a.count = COUNT_STEPS(r, "p701")
    RESULT = ns.Json.Encode(a)`, {}, CAMP + BUZZED);
  assert.equal(out.before, false, 'not available before its prerequisite is handed in');
  assert.equal(out.soon, false, 'the look waits a moment');
  assert.equal(out.after, true);
  assert.deepEqual(out.work, [true, true], 'with its objective and its hand-in: never only picked up');
  assert.equal(out.trigger, 'looked', 'the route re-sorted around the character');
  assert.equal(out.next, 'p701');
  assert.equal(out.added, true);
  assert.match(out.sub, /added on the way, with its work: its quest giver is close by/);
  assert.match(out.looks, /^1 looks \(turnin 1\), added p701 Gettin' Buzzed$/);
  assert.match(out.printed, /Route: added Gettin' Buzzed, its quest giver is \d+ yd away\./);
  assert.equal(out.count, 1);
});

test('after a hand-in: a giver 900 yd away, the option off, and two hand-ins in a row', () => {
  const far = json(`
    local r = PLAN(true)
    TURN_IN_LAGGING(700)
    WAIT(5)
    RESULT = ns.Json.Encode({ p701 = r.stops.p701 ~= nil, looks = r.looks and r.looks.n or 0 })`, {}, CAMP + BUZZED + `
    NPCS[8700].spawns = { [331] = { { 50, 72.5 } } }
  `);
  assert.equal(far.p701, false);
  assert.equal(far.looks, 1);

  const off = json(`
    local r = PLAN(true)
    ns.Route:SetOption("resort", false)
    TURN_IN_LAGGING(700)
    WAIT(5)
    RESULT = ns.Json.Encode({ p701 = r.stops.p701 ~= nil, looks = r.looks and r.looks.n or 0 })`, {}, CAMP + BUZZED);
  assert.equal(off.p701, false);
  assert.equal(off.looks, 0);

  const two = json(`
    local r = PLAN(true)
    TURN_IN_LAGGING(700)
    TURN_IN_LAGGING(702)
    WAIT(5)
    RESULT = ns.Json.Encode({ p701 = r.stops.p701 ~= nil, looks = r.looks and r.looks.n or 0 })`, {}, CAMP + BUZZED + `
    ADD_QUEST(702, "Range Supplies", 1440, 0.50, 0.53, true, 48)
  `);
  assert.equal(two.p701, true);
  assert.equal(two.looks, 1, 'hand-ins in a row share one look');
});

test('a look never adds a pick-up without its work: no place for it, or its work in a zone the route does not go to', () => {
  const run = (extra) => json(`
    local r = PLAN(true)
    TURN_IN_LAGGING(700)
    WAIT(5)
    RESULT = ns.Json.Encode({ stops = { r.stops.p701 ~= nil, r.stops.o701 ~= nil, r.stops.t701 ~= nil }, looks = r.looks and r.looks.n or 0,
      added = r.looks and #r.looks.added or 0 })`, {}, CAMP + BUZZED + extra);
  // Its target has no place in the quest database.
  const noPlace = run('NPCS[60701].spawns = {}');
  assert.deepEqual(noPlace.stops, [false, false, false]);
  assert.equal(noPlace.looks, 1);
  assert.equal(noPlace.added, 0);
  // Its work in the Barrens, where this route does not go.
  const elsewhere = run('NPCS[60701].spawns = { [17] = { { 40, 40 }, { 41, 40 } } }');
  assert.deepEqual(elsewhere.stops, [false, false, false]);
  // In Ashenvale, by Kroum: added whole.
  assert.deepEqual(run('').stops, [true, true, true]);
});

// A quest whose work is in Arathi Highlands (Eastern Kingdoms), from a giver at the camp.
// (Each handed in to its giver: a quest to pick up whose hand-in has no place is left out.)
const AWAY = `
  NPCS[8101] = { name = "Highland Raptor", spawns = { [45] = { { 50, 50 }, { 51, 50 } } } }
  NPCS[8102] = { name = "Bog Beast", spawns = { [45] = { { 50, 50 } }, [331] = { { 40, 40 } } } }
  GIVER(8800, "Traveller", 51, 50)
  OFFER(800, "Raptors Abroad", 47, 8800, { objectives = { { { 8101 } } }, finishedBy = { { 8800 } } })
  GIVER(8801, "Hunter", 51, 50.5)
  OFFER(801, "Beasts Everywhere", 47, 8801, { objectives = { { { 8102 } } }, finishedBy = { { 8801 } } })
  -- A quest in the log with no map point, whose targets are all in Arathi.
  LOG[#LOG + 1] = { id = 810, title = "Lost Abroad", level = 47 }
  QUESTS[810] = QUEST_ROW("Lost Abroad", 331, 47, 8800, { objectives = { { { 8101 } } } })
`;

test('work on another continent: a quest to pick up whose work is all there is not picked up, left for a route there, with why; both continents is local', () => {
  const run = (locale, extra = '') => json(`
    ${extra}
    local r = PLAN(true)
    local d = ns.Route:Diagnostics()
    local a = { p800 = { r.stops.p800 ~= nil, r.stops.o800 ~= nil }, p801 = { r.stops.p801 ~= nil, r.stops.o801 ~= nil },
      why = ns.Route:RouteReason(r, 800, 0) or false, workLeft = d.workLeftOut or false, nearby = d.nearbyLeftOut or {},
      beyond = ns.Route.BeyondText(r.beyond) or false }
    for _, z in ipairs(r.outlook) do if z.name == "Ashenvale" then a.quests = z.quests end end
    a.payload = {}
    for _, p in ipairs(ns.Route:Payload(r).stops) do a.payload[#a.payload + 1] = p.id end
    -- The log quest with no map point: placed where its targets are, on the other continent.
    for _, b in ipairs(ns.Route.lastBuild.stops) do
      if b.id == "o810" then a.o810 = { cont = b.contName, fromTargets = b.fromTargets or false, zone = b.zone } end
    end
    a.o810InPlan = r.stops.o810 ~= nil
    -- The rule itself: its work kept when a crossing reaches the other continent.
    local P = ns.Route.Place
    local giver, work, hand = P(1440, 51, 50), P(1417, 50, 50), P(1440, 51, 50)
    giver.id, giver.kind, giver.q = "p1", "pickup", 1
    work.id, work.kind, work.q = "o1", "objective", 1
    hand.id, hand.kind, hand.q = "t1", "turnin", 1
    local here = P(1440, 50, 50)
    local _, none = ns.Route.WithWork({ giver, work, hand }, here, nil)
    local kept = ns.Route.WithWork({ giver, work, hand }, here, { crossings = { { from = P(1440, 60, 60), to = P(1417, 10, 10) } } })
    a.rule = { none[1] and none[1].why or false, #kept }
    RESULT = ns.Json.Encode(a)`, { LOCALE: locale }, CAMP + AWAY + extra);
  const en = run('enUS');
  assert.deepEqual(en.p800, [false, false], 'its giver at the camp, its work in Arathi Highlands: not picked up');
  assert.ok(!en.payload.includes('p800'));
  assert.deepEqual(en.p801, [true, true], 'areas on both continents: local work, planned whole');
  assert.equal(en.why, 'its work is on Eastern Kingdoms (Arathi Highlands): left for a route there');
  assert.deepEqual(en.workLeft, ['p800 Raptors Abroad: its work is on Eastern Kingdoms (Arathi Highlands)']);
  assert.ok(en.nearby.includes('p800 Raptors Abroad: its work is on Eastern Kingdoms (Arathi Highlands): left for a route there'), en.nearby.join('\n'));
  // Counted with the other continent's quests for a later route (Lost Abroad too).
  assert.equal(en.beyond, 'Not in this route: 2 quests in Eastern Kingdoms.');
  assert.deepEqual(en.o810, { cont: 'Eastern Kingdoms', fromTargets: true, zone: 'Arathi Highlands' });
  assert.equal(en.o810InPlan, false);
  assert.deepEqual(en.rule, ['away', 3], 'a crossing that reaches it makes it a quest like any other');
  // Out of the zone's worth: the same count without it.
  const without = json(`
    local r = PLAN(true)
    local n
    for _, z in ipairs(r.outlook) do if z.name == "Ashenvale" then n = z.quests end end
    RESULT = ns.Json.Encode({ n = n })`, {}, CAMP + AWAY + 'QUESTS[800] = nil');
  assert.equal(en.quests, without.n);
});

test('a quest giver right by the character: its quest goes in with its work when that fits; when it does not, left out with why; one skipped is not forced in again', () => {
  const run = (maxStops) => json(`
    -- Three complete quests in the log, handed in far away.
    ns.Route.MAX_STOPS = ${maxStops}
    local r = PLAN(true)
    local d = ns.Route:Diagnostics()
    local a = { stops = { r.stops.p900 ~= nil, r.stops.o900 ~= nil, r.stops.t900 ~= nil }, nearPick = r.stops.p900 and r.stops.p900.nearPick or false,
      nearPickUps = d.nearPickUps or false, nearby = d.nearbyLeftOut or {}, why = ns.Route:RouteReason(r, 900, 0) or false }
    -- Skipped by the player: the next plan does not force it in.
    local i = STEP_OF(r, "p900")
    if i then ns.Route:Skip(i) end
    r = PLAN(true)
    a.again = r.stops.p900 ~= nil
    RESULT = ns.Json.Encode(a)`, {}, CAMP + `
    LOG = {}
    QUESTS[500] = nil
    ADD_QUEST(510, "Far One", 1440, 0.10, 0.90, true, 47)
    ADD_QUEST(511, "Far Two", 1440, 0.12, 0.90, true, 47)
    ADD_QUEST(512, "Far Three", 1440, 0.14, 0.90, true, 47)
    GIVER(8900, "Neighbour", 52, 50)
    OFFER(900, "Next Door", 47, 8900)
    GIVE_WORK()
  `);
  const fits = run(6);
  assert.deepEqual(fits.stops, [true, true, true], 'pick-up, objective and hand-in');
  assert.equal(fits.nearPick, true);
  assert.equal(fits.nearPickUps, 'p900');
  assert.deepEqual(fits.nearby, []);
  assert.equal(fits.again, false);
  // Room for its pick-up but not its work: never only picked up.
  const full = run(2);
  assert.deepEqual(full.stops, [false, false, false]);
  assert.match(full.why, /^giver 80 yd away; \d+ xp\/min with the rides, no room in 2 stops \(60 steps\)$/);
  assert.deepEqual(full.nearby, [`p900 Next Door: ${full.why}`]);
});

test('why a quest beside the character is left out: its own verdict, for all of them, though the plan keeps only the first few', () => {
  const out = json(`
    ns.Route.MAX_STOPS, ns.Route.VERDICTS_KEPT = 2, 1
    local r = PLAN(true)
    RESULT = ns.Json.Encode({ n = r.verdicts.n, kept = #r.verdicts.list, near = r.nearbyLeftOut or {}, saved = r.why ~= nil })`, {}, CAMP + `
    LOG = {}
    QUESTS[500] = nil
    ADD_QUEST(510, "Far One", 1440, 0.10, 0.90, true, 47)
    ADD_QUEST(511, "Far Two", 1440, 0.12, 0.90, true, 47)
    GIVER(8900, "Neighbour", 52, 50)
    OFFER(900, "Next Door", 47, 8900)
    GIVER(8901, "Other Neighbour", 53, 50)
    OFFER(901, "Two Doors Down", 47, 8901)
    GIVE_WORK()
  `);
  assert.deepEqual([out.kept, out.n >= 2, out.saved], [1, true, false], 'the plan keeps one; all of them only in memory');
  assert.equal(out.near.length, 2);
  for (const line of out.near) assert.match(line, /^p90[01] .*: giver \d+ yd away; [\d,]+ xp\/min with the rides, no room in 2 stops \(60 steps\); 2 quests together$/);
});

test('the planner: a quest giver close by brings its quest in whole when its work is worth the time; one whose work is across the zone does not', () => {
  const out = json(`
    local P = ns.Route.Place
    local here = P(1440, 50, 50)
    local function s(id, kind, x, y, xp, extra)
      local p = P(1440, x, y)
      p.id, p.kind, p.q, p.title, p.lvl, p.rel, p.xp = id, kind, tonumber(id:sub(2)), id, 47, 0, xp
      for k, v in pairs(extra or {}) do p[k] = v end
      return p
    end
    -- Two quests of the current zone outside the pool (only the close-by pass takes them), their
    -- givers 40 yd away: one with its work by its giver, one with its work 2,500 yd off.
    local work, back = { forPickup = true, outsidePool = true }, { afterObjective = true, outsidePool = true }
    local function stops()
      return {
        s("o2", "objective", 52, 50, 900), s("t2", "turnin", 53, 50, 900),
        s("p1", "pickup", 51, 50, 900, { outsidePool = true }), s("o1", "objective", 52, 51, 900, work), s("t1", "turnin", 51, 50, 900, back),
        s("p3", "pickup", 50, 51, 900, { outsidePool = true }), s("o3", "objective", 95, 95, 900, work), s("t3", "turnin", 50, 51, 900, back),
      }
    end
    local function ids(kept) local out = {} for _, k in ipairs(kept) do out[#out + 1] = k.id end table.sort(out) return out end
    -- (The fill's bar from the first quest on, minMinutes 0: under the plan's least, PLAN_MIN_MINUTES,
    -- there is no bar.)
    local list = stops()
    local kept, _, info = ns.Route.Select(list, here, { level = 47, minMinutes = 0 })
    local a = { kept = ids(kept), nearPick = list[3].nearPick or false, left = info.nearLeft[3] or false, left1 = info.nearLeft[1] or false }
    a.thin = ids(ns.Route.Select(stops(), here, { level = 47 }))
    RESULT = ns.Json.Encode(a)`);
  assert.deepEqual(out.kept, ['o1', 'o2', 'p1', 't1', 't2'], 'its work by its giver: in, whole');
  assert.equal(out.nearPick, true);
  assert.equal(out.left1, false);
  // Its work across the zone: far less experience per minute than the bar (FILL_SHARE of the plan's).
  assert.equal(out.left.fromYou, true);
  assert.equal(out.left.d, 40);
  assert.ok(out.left.ratio < 0.5 * out.left.rate, JSON.stringify(out.left));
  // A plan under its least takes whatever fits, as the fill does.
  assert.deepEqual(out.thin, ['o1', 'o2', 'o3', 'p1', 'p3', 't1', 't2', 't3']);
});

test('the planner, a plan short of its least: a giver close by whose work is a lone quest far away has the plan\'s bar when no hub is left, and is left out by it, with the reason', () => {
  const run = (xp) => json(`
    LONE_RULE_ON()
    local XP3 = ${xp}
    local P = ns.Route.Place
    local here = P(1440, 50, 50)
    local function s(id, kind, x, y, xp, extra)
      local p = P(1440, x, y)
      p.id, p.kind, p.q, p.title, p.lvl, p.rel, p.xp = id, kind, tonumber(id:sub(2)), id, 47, 0, xp
      for k, v in pairs(extra or {}) do p[k] = v end
      return p
    end
    -- As above: quest 3's giver 40 yd away, its work 2,500 yd off; here worth XP3.
    local work, back = { forPickup = true, outsidePool = true }, { afterObjective = true, outsidePool = true }
    local list = {
      s("o2", "objective", 52, 50, 900), s("t2", "turnin", 53, 50, 900),
      s("p3", "pickup", 50, 51, XP3, { outsidePool = true }), s("o3", "objective", 95, 95, XP3, work), s("t3", "turnin", 50, 51, XP3, back),
    }
    local kept, _, info = ns.Route.Select(list, here, { level = 47, speed = 11 })
    local ids = {}
    for _, k in ipairs(kept) do ids[#ids + 1] = k.id end
    table.sort(ids)
    ns.Route.lastBuild = { excludedIds = {}, stops = list, nearLeft = info.nearLeft, kept = {}, reached = {}, offered = {} }
    RESULT = ns.Json.Encode({ kept = ids, left = info.nearLeft[3] or false,
      why = ns.Route:RouteReason({ at = here, minMinutes = 45, stops = {} }, 3, 0) or false })`);
  assert.deepEqual(run(4000).kept, ['o2', 'o3', 'p3', 't2', 't3']);
  const out = run(100);
  assert.deepEqual(out.kept, ['o2', 't2']);
  assert.match(out.why, /^giver 40 yd away, but its work isn't worth the time: \d+ xp\/min against the bar of 15 \(75% of the plan's\)$/);
});

test('a quest giver right by the character whose work is across the zone is not worth the detour: left out, with why; with its work by the giver, it is in', () => {
  const run = (far) => json(`
    -- (The fill's bar from the first quest on: see above.)
    ns.Route.PLAN_MIN_MINUTES = 0
    local r = PLAN(true)
    local d = ns.Route:Diagnostics()
    RESULT = ns.Json.Encode({ stops = { r.stops.p900 ~= nil, r.stops.o900 ~= nil, r.stops.t900 ~= nil }, why = ns.Route:RouteReason(r, 900, 0) or false,
      nearby = d.nearbyLeftOut or {} })`, {}, CAMP + `
    -- Camp Work in the log (4,000 xp) sets the plan's worth.
    GetQuestLogRewardXP = function(id) return id == 500 and 4000 or 900 end
    GIVER(8900, "Neighbour", 52, 50)
    OFFER(900, "Next Door", 47, 8900)
    GIVE_WORK()
    ${far ? 'NPCS[60900].spawns = { [331] = { { 95, 95 }, { 96, 95 } } }' : ''}
  `);
  const near = run(false);
  assert.deepEqual(near.stops, [true, true, true]);
  assert.deepEqual(near.nearby, []);
  const far = run(true);
  assert.deepEqual(far.stops, [false, false, false]);
  // (Kill experience counted on both sides; the bar: 0.75 of the plan's 1,386 xp/min, FILL_SHARE.)
  assert.equal(far.why, 'giver 80 yd away, but its work isn\'t worth the time: 357 xp/min against the bar of 1040 (75% of the plan\'s)');
  assert.deepEqual(far.nearby, ['p900 Next Door: giver 80 yd away, but its work isn\'t worth the time: 357 xp/min against the bar of 1040 (75% of the plan\'s)']);
});

test('on the way: a plan made in another zone gets the giver the character arrives at, once, in both languages', () => {
  const run = (locale, script) => json(`
    MAP, POS, ZONE, SUBZONE = 1413, { 0.5, 0.5 }, "The Barrens", ""
    -- An empty pool: the plan in the Barrens must leave Ashenvale out.
    ns.Route.POOL_MAX = 0
    local r = PLAN(true)
    local a = { before = r.stops.p900 ~= nil, later = false }
    ${script}
    RESULT = ns.Json.Encode(a)`, { LOCALE: locale }, CAMP + `
    LOG = {}
    QUESTS[500] = nil
    ADD_QUEST(520, "Barrens Work", 1413, 0.52, 0.50, false, 47)
    GIVER(8900, "Neighbour", 52, 50)
    OFFER(900, "Next Door", 47, 8900)
    GIVER(8901, "Elder", 53, 50)
    OFFER(901, "Higher Up", 50, 8901)
    GIVE_WORK()
  `);
  const en = run('enUS', `
    GO(1440, 0.5, 0.5)
    WAIT(5)
    local cur = ns.Route:CurrentIndex(r)
    a.next = cur and r.steps[cur].stop or false
    a.p900 = r.stops.p900 ~= nil
    a.work = { r.stops.o900 ~= nil, r.stops.t900 ~= nil }
    a.later = r.stops.p901 ~= nil
    a.printed = {}
    for _, p in ipairs(PRINTED) do if p:find("added", 1, true) then a.printed[#a.printed + 1] = p end end
    -- Skipped: another look does not bring it back.
    ns.Route:Skip(STEP_OF(r, "p900"))
    NOW = NOW + 40
    FIRE("ZONE_CHANGED")
    WAIT(5)
    a.count = COUNT_STEPS(r, "p900")
    a.looks = r.looks.n`);
  assert.equal(en.before, false, 'the plan made in the Barrens left Ashenvale out');
  assert.equal(en.p900, true);
  assert.deepEqual(en.work, [true, true], 'with its work');
  assert.equal(en.next, 'p900', 'the nearest added comes first');
  assert.equal(en.later, false, 'a quest above the limit is never added');
  assert.equal(en.printed.length, 1);
  assert.match(en.printed[0], /Route: added Next Door, its quest giver is 80 yd away\./);
  assert.equal(en.count, 1);
  assert.equal(en.looks, 2);
  const es = run('esES', `
    GO(1440, 0.5, 0.5)
    WAIT(5)
    for _, p in ipairs(PRINTED) do if p:find("añadida", 1, true) then a.printed = p end end`);
  assert.match(es.printed, /Ruta: añadida Next Door, quien la da está a 80 m\./);
  // In combat, or with re-sorting off: nothing.
  const combat = run('enUS', `
    InCombatLockdown = function() return true end
    GO(1440, 0.5, 0.5)
    WAIT(5)
    InCombatLockdown = function() return false end
    a.p900 = r.stops.p900 ~= nil`);
  assert.equal(combat.p900, false);
  const off = run('enUS', `
    ns.Route:SetOption("resort", false)
    GO(1440, 0.5, 0.5)
    WAIT(5)
    a.p900 = r.stops.p900 ~= nil`);
  assert.equal(off.p900, false);
  // Moved far without a zone change: a look once MOVE_GAP has passed.
  const moved = run('enUS', `
    WAIT(2)
    MAP, POS, ZONE = 1440, { 0.5, 0.5 }, "Ashenvale"
    NOW = NOW + 31
    WAIT(5)
    a.p900 = r.stops.p900 ~= nil
    a.moved = r.looks and r.looks.moved or 0`);
  assert.equal(moved.p900, true);
  assert.equal(moved.moved, 1);
});

test('nearby left out: each quest near the character a player would expect says why; completed, in the log, other levels, red and grey are not listed', () => {
  const run = (script = '') => json(`
    ${script}
    local r = PLAN(true)
    RESULT = ns.Json.Encode({ nearby = ns.Route:Diagnostics().nearbyLeftOut })`, {}, CAMP + `
    GIVER(8001, "Camp Elder", 53.75, 50)
    OFFER(603, "Too Red", 52, 8001)
    OFFER(607, "The Charge of the Dragonflights", 60, 8001)
    QUESTS[607].requiredLevel = 60
    OFFER(608, "Old Chore", 30, 8001)
    OFFER(604, "After Something", 47, 8001, { preQuestSingle = { 999 } })
    OFFER(605, "Done Already", 47, 8001)
    DONE[#DONE + 1] = 605
    GIVER(8003, "Ridge Elder", 50, 62.5)
    OFFER(606, "Ridge Errand", 50, 8003)
    OFFER(500, "Camp Work", 47, 8001)
    GIVE_WORK()
  `);
  const out = run();
  assert.deepEqual(out.nearby, [
    'p604 After Something: rule preQuestSingle: one of: 999 not done',
    'p606 Ridge Errand: level limit (+3, limit +2): from level 48',
  ]);
  // With grey quests on, a grey one near the character is offered (in the plan, so not listed either).
  assert.ok(!run('ns.Route:SetOption("grey", true)').nearby.some((l) => /Old Chore/.test(l)));
});

test('nearby left out: a quest that can\'t be done alone is not expected (only on the way, or never); the pool\'s rule for one says why', () => {
  const out = json(`
    local r = PLAN(true)
    RESULT = ns.Json.Encode({ nearby = ns.Route:Diagnostics().nearbyLeftOut or false, has = r.stops.p130 ~= nil,
      dungeon = ns.Route:PoolReason(r, { id = 130, kind = "dungeon", level = 49 }, 2),
      elite = ns.Route:PoolReason(r, { id = 1, kind = "elite", level = 45 }, -2),
      easy = ns.Route:PoolReason(r, { id = 1, kind = "group", level = 43 }, -4),
      raid = ns.Route:PoolReason(r, { id = 1, kind = "raid", level = 47 }, 0),
      pvp = ns.Route:PoolReason(r, { id = 1, kind = "pvp", level = 47 }, 0) })`, {}, CAMP + `
    GIVER(8001, "Camp Elder", 53.75, 50)
    for i = 1, 16 do OFFER(700 + i, "Camp Chore " .. i, 47, 8001) end
    OFFER(130, "Lost for Words", 49, 8001)
    GIVE_WORK()
  `);
  assert.equal(out.has, false);
  // (The sixteen chores, each with its work by the camp, all fit the two hours.)
  assert.deepEqual(out.nearby, []);
  assert.equal(out.dungeon, 'dungeon, only taken when it is right where you are or next to your other objectives');
  assert.equal(out.elite, 'elite and not easy (2 levels below you, needs 4)');
  assert.equal(out.easy, 'group quest, only taken when it is easy and right where you are or next to your other objectives');
  assert.equal(out.raid, 'raid, never planned');
  assert.equal(out.pvp, 'PvP, never planned');
});

test('nearby left out: the pool\'s reasons by level, past its bound, and none known', () => {
  const out = json(`
    local r = PLAN(true)
    ns.Route:SetOption("levelCap", 2)
    ns.Route.lastBuild.cap = 2
    local a = {}
    a.later = ns.Route:PoolReason(r, { id = 1 }, 3)
    a.hard = ns.Route:PoolReason(r, { id = 1 }, 5)
    r.pool = { read = 40, kept = 150, beyond = 12 }
    a.bound = ns.Route:PoolReason(r, { id = 1 }, 0)
    r.pool = { read = 40, kept = 32, beyond = 0 }
    a.none = ns.Route:PoolReason(r, { id = 1 }, 0)
    RESULT = ns.Json.Encode(a)`, {}, CAMP);
  assert.equal(out.later, 'level limit (+3, limit +2): from level 48');
  assert.equal(out.hard, 'level limit (+5, limit +2): from level 50');
  assert.equal(out.bound, 'past the pool\'s bound (150 kept, 12 past; nearest the character\'s level first)');
  assert.equal(out.none, 'not in the pool (40 read, 32 kept) nor among the 15 quests read for the zone: no rule known');
});
