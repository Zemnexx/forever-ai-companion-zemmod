// A fresh plan under a new steer (Route:RefillUnderSteer) and flight times
// learned from the flights flown (Route.LearnFlight). Each zone map is 4000
// yd across: one map unit is 40 yd.
import test from 'node:test';
import assert from 'node:assert/strict';
import { runLua } from './helpers.js';
import { BOOT, ROUTE_FILES, ROUTE_PRELUDE } from './route-game.js';

const lua = (script, globals = {}, before = '') => runLua(before + BOOT + script, globals, ROUTE_FILES, ROUTE_PRELUDE);
const json = (script, globals, before) => JSON.parse(lua(script, globals, before));

// Level 30 in Ashenvale: quests by the character (three unless said),
// better ones at the Crossroads in the Barrens (the zone the notes avoid:
// twelve fill the first plan), six in Thousand Needles the first plan has
// no room for; with far, an errand in the log in a far corner of Ashenvale
// (900 xp, the game's number), no room for it either.
const WORLD = (barrens, ashen = 3, far = false) => `
  for k in pairs(QUESTS) do QUESTS[k] = nil end
  LOG, COMPLETE, NEXT_WAYPOINT, UIMAP, ONMAP, OBJECTIVES = {}, {}, {}, {}, {}, {}
  LEVEL = 30
  MAP, POS, ZONE, SUBZONE = 1440, { 0.5, 0.5 }, "Ashenvale", ""
  function OFFER(id, name, map, x, y, level)
    local area = AREA_OF[map]
    NPCS[40000 + id] = { name = "Giver " .. id, friendlyToFaction = "H", spawns = { [area] = { { x, y } } } }
    NPCS[50000 + id] = { name = "Beast " .. id, spawns = { [area] = { { x + 3, y }, { x + 4, y } } } }
    QUESTS[id] = QUEST_ROW(name, area, level or 30, 40000 + id, { objectives = { { { 50000 + id } } }, finishedBy = { { 40000 + id } } })
  end
  for i = 1, ${ashen} do OFFER(2000 + i, "Ashen Job " .. i, 1440, 54, 50, 30) end
  for i = 1, ${barrens} do OFFER(2100 + i, "Barrens Job " .. i, 1413, 50, 34, 32) end
  ${far ? 'ADD_QUEST(3001, "Far Errand", 1440, 0.10, 0.90, false, 30)' : 'for i = 1, 6 do OFFER(2200 + i, "Needles Job " .. i, 1441, 50, 50, 30) end'}
`;
const ANSWER = `
  ns.Core:CharData().flights[1414].known = { { id = 1 }, { id = 2 }, { id = 5 }, { id = 6 } }
  ns.Route:SetNotes("Avoid the Barrens")
  local r = PLAN(true)
  local a = { first = KINDS(r) }
  local steps = {}
  for _, st in ipairs(r.steps) do if st.stop and not st.stop:match("^%a21") then steps[#steps + 1] = { kind = st.kind, stop = st.stop } end end
  r.ai = { state = "asking", id = "ai1" }
  ns.Route:OnResult({ id = "ai1", ok = true, model = "Test AI", data = { steps = steps, advice = "Stay north.",
    steer = { avoidZones = { "The Barrens" }, applied = "Avoiding the Barrens." } } })
  a.ai, a.refilling = KINDS(ns.Route:Current()), ns.Route.refilling or false
`;
const FINISH = `
  local f = 0
  while ns.Route.refilling and f < 4000 do RUN_FRAMES(1); f = f + 1 end
`;

test('a new steer that frees most of the plan: a fresh plan under it, from where the plan was made, replaces the AI\'s order and says so', () => {
  const run = (locale) => json(ANSWER + `
    -- The character has moved on meanwhile: the fresh plan starts where the plan did.
    GO(1440, 0.9, 0.9)
    ${FINISH}
    local cur = ns.Route:Current()
    a.replaced = cur ~= r
    a.final, a.source, a.steer = KINDS(cur), cur.source, cur.steer and cur.steer.avoidZones or false
    a.at = { cur.at.x, cur.at.y }
    a.check = cur.refillCheck
    a.notes = ns.RouteUI:ViewData().leftOut
    a.diag = ns.Route:Diagnostics().steerRefill
    a.applied = cur.steerApplied
    a.ai2 = cur.ai and cur.ai.state
    RESULT = ns.Json.Encode(a)`, { LOCALE: locale }, WORLD(12));
  const en = run('enUS');
  assert.match(en.first, /p2101/, 'the first plan, before the steer: the Barrens');
  assert.doesNotMatch(en.first, /p220/, 'no room for the Needles then');
  assert.equal(en.refilling, true, 'a little per frame, after the answer');
  assert.doesNotMatch(en.ai, /21\d\d/);
  assert.equal(en.replaced, true);
  assert.equal(en.source, 'local');
  assert.match(en.final, /pickup:p2201/, 'the time freed goes to the Needles');
  assert.doesNotMatch(en.final, /21\d\d/);
  assert.deepEqual(en.steer, ['The Barrens']);
  assert.deepEqual(en.at, [50, 50]);
  assert.equal(en.check.used, true);
  assert.ok(en.check.fresh > en.check.kept * 1.25, JSON.stringify(en.check));
  assert.match(en.notes, /^A fresh plan under your steering replaced the route: about [\d,]+ XP\/hour against [\d,]+\./);
  assert.match(en.diag, /^fresh plan [\d,]+ xp\/h against [\d,]+ \(ai\): used, \d+ ms$/);
  assert.equal(en.applied.own, 36);
  assert.equal(en.ai2, 'done');
  const es = run('esES');
  assert.match(es.notes, /^Un plan nuevo con tu orientación sustituyó a la ruta: unos [\d.]+ PX\/hora frente a [\d.]+\./);
});

test('a fresh plan between 10% and 25% better replaces the order under a new steer (REFILL_MARGIN, not PLAN_MARGIN); one under 10% does not', () => {
  const run = (ashen) => json(ANSWER + FINISH + `
    local cur = ns.Route:Current()
    a.replaced, a.check, a.far = cur ~= r, cur.refillCheck or r.refillCheck, cur.stops.o3001 ~= nil
    a.margins = { ns.Route.REFILL_MARGIN, ns.Route.PLAN_MARGIN }
    RESULT = ns.Json.Encode(a)`, {}, WORLD(12, ashen, true));
  // Two quests by the character (their kills counted too): the far errand adds about 13%.
  const between = run(2);
  assert.deepEqual(between.margins, [0.1, 0.25]);
  const gain = between.check.fresh / between.check.kept;
  assert.ok(gain > 1.10 && gain <= 1.25, String(gain));
  assert.equal(between.replaced, true);
  assert.equal(between.far, true, 'the time freed goes to the far errand');
  // Six: the same errand adds about 4%.
  const under = run(6);
  const small = under.check.fresh / under.check.kept;
  assert.ok(small > 1 && small <= 1.10, String(small));
  assert.equal(under.replaced, false);
  assert.equal(under.check.used, undefined);
});

test('a fresh plan no better keeps the AI\'s order (and says so in /ia datos); a plan asked for meanwhile stops it', () => {
  const kept = json(ANSWER + FINISH + `
    local cur = ns.Route:Current()
    a.same, a.check, a.diag = cur == r, r.refillCheck, ns.Route:Diagnostics().steerRefill
    RESULT = ns.Json.Encode(a)`, {}, WORLD(1));
  assert.equal(kept.same, true);
  assert.equal(kept.check.used, undefined);
  assert.ok(kept.check.fresh <= kept.check.kept * 1.10, JSON.stringify(kept.check));
  assert.match(kept.diag, /: kept the order, \d+ ms$/);
  const stopped = json(ANSWER + `
    local r2 = PLAN(true)
    ${FINISH}
    a.stopped = ns.Route:Current() == r2 and not ns.Route.refilling
    RESULT = ns.Json.Encode(a)`, {}, WORLD(12));
  assert.equal(stopped.stopped, true);
});

test('the character has moved when the fresh plan is ready: both plans are rated from there over a length that covers the order in use, not the fresh plan\'s', () => {
  const out = json(`
    ns.Route:SetNotes("Ashenvale first")
    local r = PLAN(true)
    -- (The fresh plan as worked out, for its own numbers.)
    local new, fresh = ns.Route.NewPlan, nil
    ns.Route.NewPlan = function(self, built, step, opts)
      local f, lb = new(self, built, step, opts)
      if opts and opts.dryRun then fresh = f end
      return f, lb
    end
    local steps = {}
    for _, st in ipairs(r.steps) do if st.stop then steps[#steps + 1] = { kind = st.kind, stop = st.stop } end end
    r.ai = { state = "asking", id = "ai1" }
    ns.Route:OnResult({ id = "ai1", ok = true, model = "Test AI", data = { steps = steps, steer = { applied = "Ashenvale first." } } })
    local a = { horizon = r.horizon, refilling = ns.Route.refilling }
    GO(1440, 0.45, 0.5)
    ${FINISH}
    local ctx = ns.Route.TimeContext(r.flights, r.speed, r.hearth, r.crossings or {}, r.speedRaw)
    local m, xp = ns.Route.OrderMinutes(r.steps, r, ctx, nil, ns.Route.Here())
    local over = math.ceil(m - 1e-9)
    a.minutes, a.over = m, over
    a.whole = math.floor((xp + r.floor * (over - m)) / over * 60 + 0.5)
    a.check = ns.Route:Current().refillCheck
    a.freshRate = ns.Route.PlanRate(fresh, over, ns.Route.Here(), r.floor)
    RESULT = ns.Json.Encode(a)`, {}, WORLD(1));
  assert.equal(out.refilling, true);
  assert.ok(out.minutes > out.horizon, JSON.stringify(out));
  assert.equal(out.over, out.horizon + 1);
  assert.equal(out.check.kept, out.whole, 'the order in use, nothing cut');
  assert.equal(out.check.fresh, out.freshRate, 'the fresh plan over the same length');
});

// Three flight points in a row (1 - 2 - 3), 8,000 yd apart along their paths:
// 267 s a leg by the tables.
const NET = `
  FLIGHT_DATA = { build = "test-3", nodes = { [1] = { c = 1, f = 1 }, [2] = { c = 1, f = 1 }, [3] = { c = 1, f = 1 } },
    paths = { { 1, 2, 8000, 0 }, { 2, 1, 8000, 0 }, { 2, 3, 8000, 0 }, { 3, 2, 8000, 0 } } }
`;

test('a flight much quicker than the tables is learned from one flight: the pair, a leg of a longer way, the flight times sent to the app', () => {
  const out = json(`
    ns.Core:CharData().flights[1414].known = { { id = 1 }, { id = 2 }, { id = 3 } }
    local function fm(a, b) local m, how = ns.Route.FlightMinutes({ id = a }, { id = b }, ns.Route.FlightContext()); return { m and math.floor(m * 60 + 0.5), how } end
    local a = { before = fm(1, 2) }
    -- Within 15% (or 30 s) of the model: not learned.
    ns.Route.LearnFlight({ fromId = 1, toId = 2, from = "Splintertree Post", to = "Crossroads", real = 250, predicted = 267, at = 1 })
    a.close = fm(1, 2)
    -- 170 s against 267: learned, that direction only.
    ns.Route.LearnFlight({ fromId = 1, toId = 2, from = "Splintertree Post", to = "Crossroads", real = 170, predicted = 267, at = 2 })
    a.learned, a.back = fm(1, 2), fm(2, 1)
    -- One leg of a longer way: 1 to 3 through 2 (the second leg by the tables).
    a.chain = fm(1, 3)
    -- The median of the last three; then a fourth.
    ns.Route.LearnFlight({ fromId = 1, toId = 2, real = 190, predicted = 267, at = 3 })
    ns.Route.LearnFlight({ fromId = 1, toId = 2, real = 400, predicted = 267, at = 4 })
    a.median = fm(1, 2)
    ns.Route.LearnFlight({ fromId = 1, toId = 2, real = 180, predicted = 267, at = 5 })
    a.median4 = fm(1, 2)
    -- A pair the tables have only a longer way for (3 to 1 through 2): the direct flight learned.
    ns.Route.LearnFlight({ fromId = 3, toId = 1, real = 300, at = 6 })
    a.shorter = fm(3, 1)
    -- Flight points the tables don't have at all: learned all the same.
    ns.Route.LearnFlight({ fromId = 7, toId = 8, real = 240, at = 7 })
    a.noPath = fm(7, 8)
    -- What the app gets.
    local r = PLAN(true)
    a.times = ns.Route.FlightTimes(r)
    a.lines = ns.Route:Diagnostics().flightsLearned
    -- At most LEARN_PAIRS pairs: the least recently flown go.
    for i = 1, 45 do ns.Route.LearnFlight({ fromId = 100 + i, toId = 200 + i, real = 100, at = 100 + i }) end
    local n = 0
    for _ in pairs(ns.Core:CharData().flightsLearned) do n = n + 1 end
    a.pairs, a.oldestGone = n, ns.Core:CharData().flightsLearned["1>2"] == nil
    RESULT = ns.Json.Encode(a)`, {}, NET);
  assert.deepEqual(out.before, [267, 'path']);
  assert.deepEqual(out.close, [267, 'path']);
  assert.deepEqual(out.learned, [170, 'learned']);
  assert.deepEqual(out.back, [267, 'path']);
  assert.deepEqual(out.chain, [Math.round(170 + 8000 / 30), 'learned']);
  assert.deepEqual(out.median, [190, 'learned'], '170, 190, 400');
  assert.deepEqual(out.median4, [190, 'learned'], '190, 400, 180');
  assert.deepEqual(out.shorter, [300, 'learned']);
  assert.deepEqual(out.noPath, [240, 'learned']);
  const t12 = out.times.find((t) => t[0] === 1 && t[1] === 2);
  assert.deepEqual(t12, [1, 2, 3.2], 'the learned minutes go to the app');
  assert.deepEqual(out.lines, [
    'Splintertree Post -> Crossroads: 3.2 min learned (190, 400, 180 s, 3 flights), model 4.4 min',
    '3 -> 1: 5.0 min learned (300 s, 1 flight), model 8.9 min',
    '7 -> 8: 4.0 min learned (240 s, 1 flight), model unknown',
  ]);
  assert.equal(out.pairs, 40);
  assert.equal(out.oldestGone, true);
});
