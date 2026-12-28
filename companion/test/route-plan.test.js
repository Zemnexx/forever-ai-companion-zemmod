// The two-hour planner (Route.lua: the pool, the chains, the time model,
// Route.Select, the stability rules; route.js: the answer check by experience
// per hour). Each zone map is 4000 yd across: one map unit is 40 yd.
import test from 'node:test';
import assert from 'node:assert/strict';
import { runLua } from './helpers.js';
import { checkPlan, xpPerHour, AI_TRAVEL_MIN, AI_TRAVEL_SHARE } from '../src/route.js';
import { BOOT, ROUTE_FILES, ROUTE_PRELUDE } from './route-game.js';

const lua = (script, globals = {}, before = '') => runLua(before + BOOT + script, globals, ROUTE_FILES, ROUTE_PRELUDE);
const json = (script, globals, before) => JSON.parse(lua(script, globals, before));

// Level 30 in Ashenvale (50, 50); quests to pick up with a creature to kill
// next to each giver, handed in at the giver. QIDS: the plan's quests in the
// order of their first steps.
const WORLD30 = `
  for k in pairs(QUESTS) do QUESTS[k] = nil end
  LOG, COMPLETE, NEXT_WAYPOINT, UIMAP, ONMAP, OBJECTIVES = {}, {}, {}, {}, {}, {}
  LEVEL = 30
  MAP, POS, ZONE, SUBZONE = 1440, { 0.5, 0.5 }, "Ashenvale", ""
  function OFFER(id, name, map, x, y, level, extra)
    local area = AREA_OF[map]
    NPCS[40000 + id] = { name = "Giver " .. id, friendlyToFaction = "H", spawns = { [area] = { { x, y } } } }
    NPCS[50000 + id] = { name = "Beast " .. id, spawns = { [area] = { { x + 3, y }, { x + 4, y } } } }
    local row = QUEST_ROW(name, area, level or 30, 40000 + id, { objectives = { { { 50000 + id } } }, finishedBy = { { 40000 + id } } })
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
`;
const FLIGHTS = `
  ns.Core:CharData().flights[1414].known = { { id = 1 }, { id = 2 }, { id = 5 }, { id = 6 } }
`;

// Three camps in Ashenvale, two in the Barrens, one in Tanaris: more than two hours.
const CAMPS = `
  for i = 1, 4 do OFFER(2000 + i, "North Camp " .. i, 1440, 30 + i, 20, 30) end
  for i = 1, 4 do OFFER(2010 + i, "East Camp " .. i, 1440, 75, 40 + i, 31) end
  for i = 1, 4 do OFFER(2020 + i, "South Camp " .. i, 1440, 40 + i, 80, 29) end
  for i = 1, 5 do OFFER(2100 + i, "Crossroads Job " .. i, 1413, 50 + i, 32, 30) end
  for i = 1, 3 do OFFER(2110 + i, "Barrens South " .. i, 1413, 45, 70 + i, 31) end
  for i = 1, 6 do OFFER(2200 + i, "Gadgetzan Job " .. i, 1446, 48 + i, 32, 32) end
`;

test('stability: 500 yd on, the same quests in the same order; in another zone at least 80% stay', () => {
  const out = json(FLIGHTS + `
    local r = PLAN(true)
    local a = { first = QIDS(r), minutes = r.minutes, frames = r.frames }
    GO(1440, 0.5, 0.625)
    r = PLAN(true)
    a.moved = QIDS(r)
    a.changed = ns.Route.ChangedText(r) or false
    GO(1413, 0.5, 0.3)
    r = PLAN(true)
    a.zone = QIDS(r)
    a.diag = ns.Route:Diagnostics().changed or false
    RESULT = ns.Json.Encode(a)`, {}, WORLD30 + CAMPS);
  assert.ok(out.first.length >= 15, out.first.join());
  assert.ok(out.minutes <= 121, String(out.minutes));
  assert.deepEqual(out.moved, out.first, 'the same quests, in the same order');
  assert.equal(out.changed, false, 'nothing to say');
  const kept = out.zone.filter((q) => out.first.includes(q)).length;
  assert.ok(kept >= 0.8 * out.first.length, `${kept} of ${out.first.length}`);
  // In the Barrens, the Barrens first.
  assert.ok(out.zone[0] > 2100 && out.zone[0] < 2120, out.zone.join());
  assert.ok(out.frames > 0 && out.frames < 100, String(out.frames));
});

test('picking up: a quest valued like the rest does not push in; one far better does, with "picked up by you" in both languages', () => {
  const run = (locale) => json(FLIGHTS + `
    ns.Route.MAX_STOPS = 51
    local r = PLAN(true)
    local a = { first = QIDS(r) }
    -- Not in the plan (the stops are full): picked up anyway, it is worth only its pick-up more.
    a.left = r.stops.o2112 == nil and r.stops.p2112 == nil
    ACCEPT(2112, "Barrens South 2", 31)
    r = PLAN(true)
    a.second = QIDS(r)
    a.changed = ns.Route.ChangedText(r) or false
    -- A quest the game gave without QuestieDB knowing it before, worth far more.
    ns.Route.MAX_STOPS = 55
    ADD_QUEST(2300, "Big Find", 1440, 0.55, 0.5, false, 30)
    GetQuestLogRewardXP = function(id) return id == 2300 and 9000 or 900 end
    r = PLAN(true)
    a.big = r.stops.o2300 ~= nil
    a.text = ns.Route.ChangedText(r) or false
    a.notes = ns.RouteUI:ViewData().leftOut or ""
    a.diag = ns.Route:Diagnostics().changed or false
    RESULT = ns.Json.Encode(a)`, { LOCALE: locale }, WORLD30 + CAMPS);
  const en = run('enUS');
  assert.equal(en.left, true);
  assert.deepEqual(en.second, en.first, 'the plan stays as it was');
  assert.equal(en.changed, false);
  assert.equal(en.big, true);
  assert.match(en.text, /^Changed since the last plan: added .*Big Find \(picked up by you\)/);
  assert.ok(en.notes.includes(en.text), 'in the notes');
  assert.match(en.diag, /\+2300 Big Find \(picked\)/);
  const es = run('esES');
  assert.match(es.text, /^Cambios desde el último plan: añadidas .*Big Find \(la cogiste tú\)/);
});

// The owner's chain: "Home on the Range" handed in at the camp opens "Gettin'
// Buzzed" from Kroum, next to its ender; that opens "Buzzed Again". "Two Keys"
// needs a quest elsewhere too, which is not done and not in the plan.
const CAMP = `
  for k in pairs(QUESTS) do QUESTS[k] = nil end
  LOG = {}
  LEVEL = 48
  MAP, POS, ZONE, SUBZONE = 1440, { 0.5, 0.5 }, "Ashenvale", "Camp"
  function GIVER(id, name, x, y) NPCS[id] = { name = name, friendlyToFaction = "H", spawns = { [331] = { { x, y } } } } end
  function OFFER(id, name, level, giver, extra)
    QUESTS[id] = QUEST_ROW(name, 331, level, giver, extra)
    QUESTS[id].requiredLevel = 40
  end
  ADD_QUEST(700, "Home on the Range", 1440, 0.50, 0.52, true, 48)
  NPCS[9700].spawns = { [331] = { { 51, 50 } } }
  NEXT_WAYPOINT[700] = { 1440, 0.51, 0.50 }
  GIVER(8700, "Kroum", 51.25, 50)
  NPCS[8750] = { name = "Range Boar", spawns = { [331] = { { 55, 55 }, { 56, 55 } } } }
  OFFER(701, "Gettin' Buzzed", 48, 8700, { preQuestSingle = { 700 }, objectives = { { { 8750 } } }, finishedBy = { { 8700 } } })
  OFFER(702, "Buzzed Again", 48, 8700, { preQuestSingle = { 701 } })
  OFFER(703, "Two Keys", 48, 8700, { preQuestGroup = { 700, 799 } })
  QUESTS[799] = QUEST_ROW("Elsewhere", 17, 48, 905)
  QUESTS[799].requiredLevel = 55
  -- (Each with its work by its giver: a quest to pick up comes only with its work.)
  GIVE_WORK()
  function STEP_OF(r, id) for k, st in ipairs(r.steps) do if st.stop == id then return k end end end
  function WAIT(seconds) RUN_FRAMES(math.floor(seconds / 0.016) + 1) end
`;

test('chains: Home on the Range predicts Gettin\' Buzzed at the same camp, no travel; depth 2; an unmet second prerequisite is not predicted', () => {
  const run = (locale) => json(`
    local r = PLAN(true)
    local d = ns.Route:Diagnostics()
    local i, t = STEP_OF(r, "p701"), STEP_OF(r, "t700")
    local a = { kinds = KINDS(r), next = i == t + 1, chains = d.chains, p701 = r.stops.p701 and r.stops.p701.predicted or false,
      p702 = r.stops.p702 and r.stops.p702.afterTurnin or false, depth = r.stops.p702 and r.stops.p702.depth or false,
      p703 = r.stops.p703 ~= nil, sub = ns.RouteUI.RowSub(ns.Route:Rows()[i]) }
    for _, s in ipairs(ns.Route:Payload(r).stops) do if s.id == "p701" then a.payload = { s.predicted, s.opensAfter, s.minutes } end end
    RESULT = ns.Json.Encode(a)`, { LOCALE: locale }, CAMP);
  const en = run('enUS');
  assert.equal(en.p701, true);
  assert.equal(en.next, true, 'right after the hand-in that opens it');
  assert.match(en.kinds, /^turnin:t700,pickup:p701,/, 'no travel between: the giver stands at the hand-in');
  assert.equal(en.p702, 't701', 'depth 2: opened by the follow-up\'s own hand-in');
  assert.equal(en.depth, 2);
  assert.equal(en.p703, false, 'its other prerequisite is neither done nor handed in by the plan');
  assert.deepEqual(en.chains, ["p701 Gettin' Buzzed after t700 Home on the Range (depth 1)", 'p702 Buzzed Again after t701 Gettin\' Buzzed (depth 2)']);
  assert.match(en.sub, /opens when Home on the Range is handed in/);
  assert.deepEqual(en.payload, [true, 't700', 0.5]);
  const es = run('esES');
  assert.match(es.sub, /se abre al entregar Home on the Range/);
});

test('chains: a follow-up whose work has no place is not picked up (listed among the chains left out); a delivery comes with its hand-in', () => {
  const out = json(`
    local r = PLAN(true)
    local d = ns.Route:Diagnostics()
    RESULT = ns.Json.Encode({ trace = { r.stops.p705 ~= nil, r.stops.o705 ~= nil, r.stops.t705 ~= nil }, left = d.chainLeftOut or false,
      word = { r.stops.p706 and r.stops.p706.predicted or false, r.stops.o706 ~= nil, r.stops.t706 and r.stops.t706.giver or false }, kinds = KINDS(r) })`, {},
  CAMP + `
    -- Its one target has no spawn in QuestieDB.
    NPCS[8799] = { name = "Shadow" }
    OFFER(705, "No Trace", 48, 8700, { preQuestSingle = { 700 }, objectives = { { { 8799 } } }, finishedBy = { { 8700 } } })
    -- Nothing to do but take word to someone else at the camp.
    GIVER(9706, "Runner", 51.5, 50)
    OFFER(706, "Word to the Runner", 48, 8700, { preQuestSingle = { 700 }, finishedBy = { { 9706 } } })
  `);
  assert.deepEqual(out.trace, [false, false, false]);
  assert.ok(out.left.includes('705 No Trace (48) after 700: no place for its work'), JSON.stringify(out.left));
  assert.deepEqual(out.word, [true, false, 'Runner'], 'predicted, with its hand-in as its work');
  // (Picked up at the same giver right after the hand-in, Gettin' Buzzed or it first.)
  assert.match(out.kinds, /^turnin:t700,(pickup:p701,)?pickup:p706,.*turnin:t706/);
});

test('chains: confirmed by the game after the hand-in, or dropped with a note (and what it opens with it), in both languages', () => {
  const confirmed = json(`
    local r = PLAN(true)
    TURN_IN(700)
    WAIT(5)
    RESULT = ns.Json.Encode({ p701 = r.stops.p701 and r.stops.p701.predicted or false, p702 = r.stops.p702 and r.stops.p702.predicted or false,
      kinds = KINDS(r), dropped = r.chainDropped or false })`, {}, CAMP);
  assert.equal(confirmed.p701, false, 'a normal stop now');
  assert.equal(confirmed.p702, true, 'its own follow-up still waits for its hand-in');
  assert.match(confirmed.kinds, /^turnin:t700=done,pickup:p701,/);
  assert.equal(confirmed.dropped, false);
  const run = (locale) => json(`
    local r = PLAN(true)
    -- The game does not offer it after all.
    QUESTS[701].requiredLevel = 55
    TURN_IN(700)
    WAIT(5)
    RESULT = ns.Json.Encode({ kinds = KINDS(r), dropped = r.chainDropped, notes = ns.RouteUI:ViewData().leftOut or "",
      diag = ns.Route:Diagnostics().chainDropped or false })`, { LOCALE: locale }, CAMP);
  const en = run('enUS');
  assert.equal(en.kinds, 'turnin:t700=done,pickup:p701=gone,objective:o701=gone,turnin:t701=gone,pickup:p702=gone,objective:o702=gone,turnin:t702=gone');
  assert.deepEqual(en.dropped, ['Buzzed Again', "Gettin' Buzzed"]);
  assert.match(en.notes, /Not offered after its hand-in, dropped: Buzzed Again, Gettin' Buzzed\./);
  assert.ok(en.diag);
  const es = run('esES');
  assert.match(es.notes, /No se ofreció tras su entrega, quitada: Buzzed Again, Gettin' Buzzed\./);
});

// The owner's client at level 48 (/ia datos): the game's trivial range is 5 and its own
// colour draws a level 39 quest grey, while Questie draws 39 green and 38 grey. The camp's
// hand-in opens "The Big Payback" (39) and a level 38 quest.
const OWNER48 = `
  UnitQuestTrivialLevelRange = function() return 5 end
  QuestDifficultyColors = { trivial = { r = 0.5, g = 0.5, b = 0.5 }, standard = { r = 0.25, g = 0.75, b = 0.25 } }
  GetQuestDifficultyColor = function(level) if level <= 39 then return QuestDifficultyColors.trivial end return QuestDifficultyColors.standard end
  OFFER(95326, "The Big Payback", 39, 8700, { preQuestSingle = { 700 } })
  OFFER(95327, "Small Change", 38, 8700, { preQuestSingle = { 700 } })
  QUESTS[95326].requiredLevel, QUESTS[95327].requiredLevel = 35, 34
  GIVE_WORK()
`;

test('grey as the player sees it (level 48): a level 39 follow-up is predicted with "Grey quests" off and drawn green; a level 38 one is left out and listed', () => {
  const out = json(`
    local predicted, built = {}, {}
    for _, s in ipairs(ns.Route:Build().stops) do if s.predicted then predicted[#predicted + 1] = s.id; built[s.id] = s end end
    table.sort(predicted)
    local r = PLAN(true)
    local d = ns.Route:Diagnostics()
    local b = built.p95326
    local a = { predicted = predicted, after = b and b.afterTurnin or false, xp = b and b.xp or false, inPlan = r.stops.p95326 ~= nil,
      small = r.stops.p95327 ~= nil, leftOut = d.chainLeftOut or false, green = ns.Route.LevelColor(39), grey = ns.Route.LevelColor(38),
      greyLevel = d.greyLevel, check = d.greyCheck }
    -- Questie not loaded at all.
    Questie, QuestieLoader = nil, nil
    a.noQuestie = ns.Route:Diagnostics().greyCheck
    RESULT = ns.Json.Encode(a)`, {}, CAMP + OWNER48);
  assert.deepEqual(out.predicted, ['p701', 'p702', 'p95326']);
  assert.equal(out.after, 't700', 'after the hand-in that opens it');
  assert.equal(out.xp, 1500, 'estimated: four levels past the trivial range of 5, half');
  // Nine below with no place known for its work: "Green quests: only on the way" leaves it out of the plan.
  assert.equal(out.inPlan, false);
  assert.equal(out.small, false);
  assert.deepEqual(out.leftOut, ['95327 Small Change (38) after 700: grey']);
  assert.equal(out.green, '40bf40', 'green, as Questie draws it, though the game\'s colour says grey');
  assert.equal(out.grey, '808080');
  assert.equal(out.greyLevel, 38);
  assert.equal(out.check, '38: game 0.50 0.50 0.50, questie none; 39: game 0.50 0.50 0.50, questie none');
  assert.equal(out.noQuestie, out.check);
});

test('a quest picked up that the route leaves out: the note says which option includes it, or why the route leaves it out, in both languages, with re-sorting on or off', () => {
  const run = (locale, resort) => json(`
    ns.Route:SetOption("resort", ${resort})
    local r = PLAN(true)
    ACCEPT(95327, "Small Change", 38)
    local a = { grey = ns.Route:StaleText(r), diag = ns.Route:Diagnostics().plan.stale }
    -- Above the level limit (+2 by default).
    r.stale = nil
    ACCEPT(96001, "Far Too Hard", 51)
    a.cap = ns.Route:StaleText(r)
    -- A group quest (the game's tag), at the character's level: not easy.
    r.stale = nil
    TAGS[96002] = { tagID = 1 }
    ACCEPT(96002, "Bring Friends", 48)
    a.group = ns.Route:StaleText(r)
    a.groupDiag = ns.Route:Diagnostics().plan.stale
    RESULT = ns.Json.Encode(a)`, { LOCALE: locale }, CAMP + OWNER48);
  for (const resort of [true, false]) {
    const en = run('enUS', resort);
    assert.equal(en.grey, 'Out of date: you picked up Small Change, a grey quest. The route leaves grey quests out: turn on "Grey quests" in the route\'s options and plan again to include it.', String(resort));
    assert.equal(en.diag, 'accepted (grey)');
    assert.equal(en.cap, 'Out of date: you picked up Far Too Hard, above the "Hardest quests in the route" limit. Raise the limit and plan again to include it.');
    assert.equal(en.group, 'Out of date: you picked up Bring Friends. The route plans quests you can do alone: group quest and not easy (your level, needs 4).');
    assert.equal(en.groupDiag, 'accepted (group)');
  }
  const es = run('esES', true);
  assert.equal(es.grey, 'Desactualizada: recogiste Small Change, una misión gris. La ruta deja fuera las misiones grises: activa "Misiones grises" en las opciones de la ruta y planea de nuevo para incluirla.');
  assert.equal(es.cap, 'Desactualizada: recogiste Far Too Hard, por encima del límite de "Misiones más difíciles de la ruta". Sube el límite y planea de nuevo para incluirla.');
  assert.equal(es.group, 'Desactualizada: recogiste Bring Friends. La ruta planea misiones que puedes hacer sin grupo: de grupo y no es fácil (tu nivel, necesita 4).');
});

test('the pool: the eighth best is in it from anywhere on the continent, the same set from two places', () => {
  const out = json(`
    ns.Route.POOL_MAX = 8
    local function poolIds()
      local built = ns.Route:Build()
      local ids = {}
      for _, s in ipairs(built.stops) do if s.kind == "pickup" and s.pool and not s.extra then ids[#ids + 1] = s.q end end
      table.sort(ids)
      return ids
    end
    local a = { here = poolIds(), stats = ns.QuestHelp.lastPool, diag = nil }
    GO(1446, 0.5, 0.3, "Tanaris")
    a.there = poolIds()
    PLAN(true)
    a.diag = ns.Route:Diagnostics().pool
    RESULT = ns.Json.Encode(a)`, {}, WORLD30 + `
    -- Seven at the character's level, far away; the eighth best one level above, in Tanaris; six two
    -- levels above, right by the character in Ashenvale.
    for i = 1, 3 do OFFER(3000 + i, "Feralas Even " .. i, 1444, 50 + i, 50, 30) end
    for i = 1, 4 do OFFER(3010 + i, "Barrens Even " .. i, 1413, 50 + i, 60, 30) end
    OFFER(3020, "Far Eighth", 1446, 60, 60, 31)
    for i = 1, 6 do OFFER(3030 + i, "Near But Higher " .. i, 1440, 50 + i, 52, 32) end
  `);
  assert.deepEqual(out.here, [3001, 3002, 3003, 3011, 3012, 3013, 3014, 3020]);
  assert.deepEqual(out.there, out.here);
  assert.deepEqual([out.stats.read, out.stats.kept, out.stats.beyond], [14, 8, 6]);
  assert.match(out.diag, /^14 read, 0 prefiltered by level, 8 kept in 4 zones, 6 past the bound of 8$/);
});

// A near zone with two poor quests (7 levels below, far apart) and a hub a flight away with six good ones.
// (The poor ones are green, 7 below: planned like any other quest with
// "Green quests: down to 7 below", GREEN7, set after BOOT.)
const GREEN7 = `
  ns.Route:SetOption("greenBelow", 7)
`;
const HUBS = `
  OFFER(1001, "Poor One", 1440, 15, 85, 23)
  OFFER(1002, "Poor Two", 1440, 85, 15, 23)
  for i = 1, 6 do OFFER(1100 + i, "Gadgetzan Job " .. i, 1446, 48 + i, 32, 30) end
`;

test('the horizon: two poor quests near lose to six good ones a flight away; a full plan holds the hub and leaves the poor ones; MAX_STOPS holds', () => {
  const run = (setup) => json(FLIGHTS + GREEN7 + setup + `
    local r = PLAN(true)
    local fly = false
    for _, st in ipairs(r.steps) do if st.kind == "fly" and st.to == 5 then fly = true end end
    local n = 0
    for _ in pairs(r.stops) do n = n + 1 end
    local d = ns.Route:Diagnostics()
    RESULT = ns.Json.Encode({ q = QIDS(r), fly = fly, minutes = r.minutes, stops = n, used = d.horizonUsed, perHour = d.xpPerHour,
      minutesDiag = d.minutes, outlook = d.outlook })`, {}, WORLD30 + HUBS);
  // 50 minutes: room for one of the two; the hub a flight away is worth more.
  // (It was 45 before a flight was priced along a bent path and a zone change
  // cost Route.ZONE_CHANGE_MIN: the hub now takes about 48 minutes.)
  const short = run('ns.Route.PLAN_MAX_MINUTES = 50');
  // (In the order of the minutes from where the flight lands at Gadgetzan
  // (50, 30): Job 2 at (50, 32) first. By the straight line from Ashenvale,
  // Job 1 was first.)
  assert.deepEqual(short.q, [1102, 1101, 1103, 1104, 1105, 1106]);
  assert.equal(short.fly, true);
  assert.ok(short.minutes <= 50.5, String(short.minutes));
  assert.match(short.outlook.find((l) => /Ashenvale/.test(l)), /^-\. Ashenvale .*here, \d+ xp\/h; left out: 1002 \d+ xp\/min with the rides, bar \d+ \(75% of the plan's rate\)$/);
  // As long as the plan may take (PLAN_MAX_MINUTES): the whole hub, and not
  // the poor quests: past PLAN_MIN_MINUTES the fill takes only what is worth
  // Route.FILL_SHARE of its rate, and theirs (green, in far corners, their
  // creatures worth little) is far under it. (When plans filled two hours,
  // at least one of them came in.)
  const full = run('');
  for (const id of [1101, 1102, 1103, 1104, 1105, 1106]) assert.ok(full.q.includes(id), `${id} in ${full.q.join()}`);
  assert.ok(!full.q.includes(1001) && !full.q.includes(1002), full.q.join());
  assert.equal(full.fly, true);
  assert.ok(full.minutes <= 180, String(full.minutes));
  assert.match(full.used, /^\d+ min \(45 to 180\), \d+ xp \(quests \d+, kills \d+\), speed 7\.0 yd\/s \(riding 0, not measured: by the riding rank\)$/);
  assert.ok(full.perHour > 0);
  // A cap of 10 stops holds, whatever the horizon has room for.
  const capped = run('ns.Route.MAX_STOPS = 10');
  assert.ok(capped.stops <= 10, String(capped.stops));
});

test('value: a quest in the log and the same quest to pick up differ only by the pick-up', () => {
  const out = json(`
    local P = ns.Route.Place
    local here = P(1440, 50, 50)
    local function s(id, kind, x, y)
      local p = P(1440, x, y)
      p.id, p.kind, p.q, p.lvl, p.rel, p.xp, p.title = id, kind, 1, 30, 0, 2400, "Same Quest"
      return p
    end
    local log = { s("o1", "objective", 60, 50), s("t1", "turnin", 50, 50) }
    log[2].complete = false
    log[2].afterObjective = true
    -- The giver stands where the character does (no walk to it): only PICKUP_MIN more.
    local offer = { s("p1", "pickup", 50, 50), s("o1", "objective", 60, 50), s("t1", "turnin", 50, 50) }
    offer[3].afterObjective = true
    local _, _, a = ns.Route.Select(log, here, { level = 30 })
    local _, _, b = ns.Route.Select(offer, here, { level = 30 })
    RESULT = ns.Json.Encode({ a = a.minutes, b = b.minutes, wa = a.worth[1], wb = b.worth[1], pick = ns.Route.PICKUP_MIN })`);
  assert.ok(Math.abs(out.b - out.a - out.pick) < 0.01, JSON.stringify(out));
  assert.ok(Math.abs(2400 / out.wb - 2400 / out.wa - out.pick) < 0.05, JSON.stringify(out));
});

test('the AI\'s order in the game: more travel than the route\'s own for the same stops and the route\'s own stays, saying so; a fair one is used', () => {
  const run = (locale) => json(FLIGHTS + GREEN7 + `
    ns.Route.RELOCATE_MOVES = 0 -- (the order before Route.Relocate: route-together.test.js)
    -- (The poor two in the plan too, no FILL_SHARE bar: the AI's order goes back and forth to them.)
    ns.Route.FILL_SHARE = 0
    local r = PLAN(true)
    local before = KINDS(r)
    r.ai = { state = "asking", id = "ai1" }
    -- Back and forth between the two poor quests, at either end of Ashenvale
    -- (the zones changed as often as the route's own; the rest added).
    local zig = {}
    for _, id in ipairs({ "p1001", "p1002", "o1001", "o1002", "t1001", "t1002" }) do zig[#zig + 1] = { kind = r.stops[id].kind, stop = id } end
    ns.Route:OnResult({ id = "ai1", ok = true, model = "Test AI", data = { steps = zig, advice = "Zigzag." } })
    local a = { same = KINDS(r) == before, travel = r.aiTravel, notes = ns.RouteUI:ViewData().leftOut or "", diag = ns.Route:Diagnostics().aiTravel,
      source = r.source, state = r.ai.state, margin = ns.Route.TravelMargin(r.aiTravel.own) }
    -- The app said so already (its own check): the route's own stays, with the app's numbers.
    r.ai = { state = "asking", id = "ai2" }
    ns.Route:OnResult({ id = "ai2", ok = true, model = "Test AI", data = { steps = zig, xpRates = { ai = 111, own = 222, keptLocal = true, why = "travel" },
      travelMinutes = { ai = 30, own = 20 } } })
    a.app = r.aiTravel
    -- The route's own order, given back: used.
    r.ai = { state = "asking", id = "ai3" }
    local fair = {}
    for _, st in ipairs(r.steps) do if st.stop then fair[#fair + 1] = { kind = st.kind, stop = st.stop } end end
    ns.Route:OnResult({ id = "ai3", ok = true, model = "Test AI", data = { steps = fair } })
    a.fair = { source = r.source, refused = r.aiTravel.refused or false, travel = r.aiTravel, rates = r.aiRates, diag = ns.Route:Diagnostics().aiRates }
    RESULT = ns.Json.Encode(a)`, { LOCALE: locale }, WORLD30 + HUBS);
  const en = run('enUS');
  assert.equal(en.same, true);
  assert.equal(en.source, 'local');
  assert.equal(en.state, 'done');
  assert.equal(en.travel.refused, true);
  assert.ok(en.travel.ai > en.travel.own + en.margin, JSON.stringify(en.travel));
  assert.match(en.notes, /The AI's order travelled more \(about \d+ min, the route's own \d+ for the same stops\): the route's own order is used\./);
  assert.match(en.diag, /^AI [\d.]+ min, route's own [\d.]+ min for the same stops \(margin [\d.]+\): route's own used$/);
  assert.deepEqual(en.app, { ai: 30, own: 20, refused: true });
  assert.equal(en.fair.source, 'ai');
  assert.equal(en.fair.refused, false);
  assert.equal(en.fair.travel.ai, en.fair.travel.own);
  assert.equal(en.fair.rates.ai, en.fair.rates.own);
  assert.match(en.fair.diag, /^AI \d+ xp\/h \([\d.]+ min\), route \d+ xp\/h \([\d.]+ min\), over \d+ min$/);
  const es = run('esES');
  assert.match(es.notes, /El orden de la IA viajaba más \(unos \d+ min, el de la ruta \d+ para las mismas paradas\): se usa el orden de la ruta\./);
});

// The app's side: two hubs 6,000 yd apart, two quests at each.
const TRAVEL = {
  yardsPerSecond: 7, flightYardsPerSecond: 30, flightFixedMinutes: 1, roadFactor: 1.2, flyMinYards: 1500, flyCut: 1 / 3,
  flyCutSameZone: 0.5, hearthMinutes: 1, unplacedMinutes: 5,
};
const HUB_PLAN = (zone2 = 'The Barrens') => {
  const at = (zone, wx) => ({ zone, c: 1, wx, wy: 0 });
  const quest = (q, wx, zone) => [
    { id: `p${q}`, kind: 'pickup', quest: q, title: `Q${q}`, xp: 2000, minutes: 0.5, ...at(zone, wx) },
    { id: `t${q}`, kind: 'turnin', quest: q, title: `Q${q}`, xp: 2000, minutes: 0.5, ...at(zone, wx + 10) },
  ];
  const stops = [...quest(1, 100, 'Ashenvale'), ...quest(2, 120, 'Ashenvale'), ...quest(3, 6000, zone2), ...quest(4, 6020, zone2)];
  return {
    at: at('Ashenvale', 0), stops, flights: [], horizonMinutes: 120, travel: TRAVEL,
    localOrder: stops.map((s) => ({ kind: s.kind, stop: s.id })),
  };
};
const order = (r) => r.steps.map((s) => s.stop || s.kind).join(',');

test('the AI\'s order in the app: more travel than the addon\'s own for the same stops and the addon\'s own order goes back, marked; a fair one passes', () => {
  assert.equal(AI_TRAVEL_MIN, 2);
  assert.equal(AI_TRAVEL_SHARE, 0.1);
  // (Both hubs in one zone: the zone changes are the same, the travel is not.)
  const plan = HUB_PLAN('Ashenvale');
  const zig = checkPlan({ steps: ['p1', 't1', 'p3', 't3', 'p2', 't2', 'p4', 't4'].map((stop) => ({ stop, why: 'Because.' })), advice: 'Zigzag.' }, plan);
  assert.equal(zig.xpRates.keptLocal, true);
  assert.equal(zig.xpRates.why, 'travel');
  // About 6,000 yd more at 7 yd/s, x1.2: some 17 minutes more than the addon's own 17.
  assert.ok(zig.travelMinutes.ai > zig.travelMinutes.own + Math.max(2, zig.travelMinutes.own * 0.1), JSON.stringify(zig.travelMinutes));
  assert.equal(order(zig), 'p1,t1,p2,t2,p3,t3,p4,t4');
  assert.ok(zig.dropped.some((d) => d.why === 'AI order travels more: the route\'s own kept'));
  // Within one hub, another order: about the same travel, used.
  const fair = checkPlan({ steps: ['p2', 'p1', 't1', 't2', 'p3', 'p4', 't4', 't3'].map((stop) => ({ stop })) }, plan);
  assert.equal(fair.xpRates.keptLocal, undefined);
  assert.ok(fair.travelMinutes.ai - fair.travelMinutes.own < 1, JSON.stringify(fair.travelMinutes));
  assert.equal(order(fair), 'p2,p1,t1,t2,p3,p4,t4,t3');
  // The rates by the addon's model: the local order's walk is about 6,000 yd at 7 yd/s, x1.2.
  const stops = new Map(plan.stops.map((s) => [s.id, s]));
  const own = xpPerHour(plan.localOrder, plan, stops, new Map());
  assert.equal(own, zig.xpRates.own);
  // An addon that sends no time model (older): no rate check.
  const old = checkPlan({ steps: ['p1', 't1', 'p3', 't3', 'p2', 't2', 'p4', 't4'].map((stop) => ({ stop })) }, { ...plan, travel: undefined });
  assert.equal(old.xpRates, undefined);
  assert.equal(order(old), 'p1,t1,p3,t3,p2,t2,p4,t4');
});

test('the app: a predicted pick-up goes after the hand-in that opens it; "why" and "how" only for the first 25 steps', () => {
  const plan = HUB_PLAN();
  plan.stops.push({ id: 'p5', kind: 'pickup', quest: 5, title: 'Q5', xp: 2000, minutes: 0.5, predicted: true, opensAfter: 't1', zone: 'Ashenvale', c: 1, wx: 110, wy: 0 });
  plan.localOrder.splice(2, 0, { kind: 'pickup', stop: 'p5' });
  const r = checkPlan({ steps: ['p5', 'p1', 't1', 'p2', 't2', 'p3', 't3', 'p4', 't4'].map((stop) => ({ stop })) }, plan);
  assert.equal(order(r), 'p1,t1,p5,p2,t2,p3,t3,p4,t4');
  assert.ok(r.dropped.some((d) => d.why === 'order repaired'));
  // Thirty steps at one camp: the reasons and directions stop after 25.
  const many = { at: { zone: 'Ashenvale' }, stops: Array.from({ length: 30 }, (_, i) => ({ id: `p${i}`, kind: 'pickup', quest: i, zone: 'Ashenvale' })), localOrder: [] };
  const long = checkPlan({ steps: many.stops.map((s) => ({ stop: s.id, why: 'Close by.', how: 'Walk.' })) }, many);
  assert.equal(long.steps.length, 30);
  assert.equal(long.steps[24].why, 'Close by.');
  assert.equal(long.steps[24].how, 'Walk.');
  assert.equal(long.steps[25].why, undefined);
  assert.equal(long.steps[25].how, undefined);
});

test('a plan cut anywhere: the addon and the app give the same rate', () => {
  const out = json(`
    local r = PLAN(true)
    -- (The app is sent the minutes to one decimal: the same ones here.)
    for _, s in pairs(r.stops) do s.minutes = math.floor((s.minutes + (s.guess or 0)) * 10 + 0.5) / 10; s.guess = nil end
    local a = { payload = ns.Route:Payload(r), rates = {} }
    for h = 1, r.horizon + 2 do a.rates[h] = ns.Route.PlanRate(r, h) end
    RESULT = ns.Json.Encode(a)`, {}, WORLD30 + HUBS);
  const plan = out.payload;
  const stops = new Map(plan.stops.map((s) => [s.id, s]));
  const flights = new Map(plan.flights.map((f) => [Number(f.id), f]));
  assert.ok(out.rates.length > 10);
  out.rates.forEach((rate, i) => assert.equal(xpPerHour(plan.localOrder, { ...plan, horizonMinutes: i + 1 }, stops, flights), rate, `over ${i + 1} min`));
});

// The orders rated over a length that covers them from where the character stands (Route.RateLength).
const EXP2 = WORLD30 + `
  LEVEL = 53
  ns.Route.Speed = function() return 11, 75 end
  GetQuestLogRewardXP = function() return nil end
  for i = 2, 3 do OFFER(100 + i, "Hub " .. i, 1440, 50 + i * 0.5, 50, 53) end
  OFFER(301, "Barrens A", 1413, 30, 40, 52); OFFER(302, "Barrens B", 1413, 70, 60, 52)
`;
test('the character rides 200 yd off while the AI answers: both rates are what the orders give from there with nothing cut, over the length stretched to them; the diagnostics say the minutes and the length', () => {
  const out = json(`
    LONE_RULE_ON()
    ns.Core:CharData().flights[1414].known = { { id = 1 }, { id = 2 }, { id = 3 }, { id = 5 }, { id = 6 } }
    local r = PLAN(true)
    -- The route's own order given back from where the character stands, and what both rates are with nothing cut.
    local function answer(id, extra)
      r.ai = { state = "asking", id = id, t0 = GetTime() }
      local own = {}
      for _, st in ipairs(r.steps) do if st.stop then own[#own + 1] = { kind = st.kind, stop = st.stop } end end
      local data = { steps = own }
      for k, v in pairs(extra or {}) do data[k] = v end
      ns.Route:OnResult({ id = id, ok = true, model = "Test AI", data = data })
      return { rates = r.aiRates, diag = ns.Route:Diagnostics().aiRates }
    end
    local ctx = ns.Route.TimeContext(r.flights, r.speed, r.hearth, r.crossings or {}, r.speedRaw)
    local function whole()
      local m, xp = ns.Route.OrderMinutes(r.steps, r, ctx, nil, ns.Route.Here())
      local over = math.ceil(m - 1e-9)
      return { minutes = m, shown = math.floor(m * 10 + 0.5) / 10, over = over, rate = math.floor(xp / over * 60 + 0.5) }
    end
    local a = { horizon = r.horizon, wholeSame = whole(), same = answer("ai1") }
    GO(1440, 0.45, 0.5)
    a.whole, a.after = whole(), answer("ai2")
    -- The app's own rates come without minutes: none are shown.
    a.app = answer("ai3", { xpRates = { ai = 111, own = 222, keptLocal = true, why = "travel" }, travelMinutes = { ai = 30, own = 20 } })
    RESULT = ns.Json.Encode(a)`, {}, EXP2);
  // From the same spot: the plan's own minutes and length.
  assert.deepEqual(out.same.rates, { ai: out.wholeSame.rate, own: out.wholeSame.rate, aiMinutes: out.wholeSame.shown, ownMinutes: out.wholeSame.shown, over: out.horizon });
  // Moved: past the plan's length.
  assert.ok(out.whole.minutes > out.horizon, JSON.stringify(out));
  const { rates, diag } = out.after;
  assert.deepEqual(rates, { ai: out.whole.rate, own: out.whole.rate, aiMinutes: out.whole.shown, ownMinutes: out.whole.shown, over: out.horizon + 1 });
  assert.equal(diag, `AI ${rates.ai} xp/h (${rates.aiMinutes.toFixed(1)} min), route ${rates.own} xp/h (${rates.ownMinutes.toFixed(1)} min), over ${out.horizon + 1} min`);
  assert.equal(out.app.diag, 'AI 111 xp/h, route 222 xp/h');
  assert.deepEqual(out.app.rates, { ai: 111, own: 222 });
});

test('Route.RateLength: the plan\'s length, stretched to the longer order, never past the steer\'s play time nor, without one, the longest plan', () => {
  const out = json(`
    local L = ns.Route.RateLength
    local plan = { horizon = 87, horizonMax = 180 }
    RESULT = ns.Json.Encode({ L(plan), L(plan, 80, 86.2), L(plan, 87, nil), L(plan, 87.01, 85), L(plan, nil, 95.5), L(plan, 170, 200),
      L({ horizon = 50, horizonMax = 60, steer = { horizonMinutes = 60 } }, 50.4), L({ horizon = 60, horizonMax = 60, steer = { horizonMinutes = 60 } }, 61, 70),
      -- A steer that came after the plan: its play time, over the plan's own most.
      L({ horizon = 240, horizonMax = 180, steer = { horizonMinutes = 240 } }, 250), L({ horizon = 30, horizonMax = 180, steer = { horizonMinutes = 30 } }, 80),
      L({ horizon = 87, horizonMax = 180, steer = { avoidZones = { "Tanaris" } } }, 88.5), L({}, 20) })`);
  assert.deepEqual(out, [87, 87, 87, 88, 96, 180, 51, 60, 240, 30, 89, 180]);
});
