// The time model calibrated from real play (Route.lua: Route.TimeCheckOff,
// Route.Calibration, the calibration's own play time Route:TrackCalib, the
// speed measured in the game Route:TrackSpeed): each quest step checked off
// is timed against the one before, from where the character stood then, the
// quiet stretches, the AFK flag and vendors left out; ground samples are the
// travel alone against the ground's minutes at the measured speed, work
// samples the rest after the calibrated leg; the medians of what is kept
// become a work factor and a ground factor, and no leg is priced faster than
// its straight line at the measured speed. Each zone map is 4000 yd across:
// one map unit is 40 yd.
import test from 'node:test';
import assert from 'node:assert/strict';
import { runLua } from './helpers.js';
import { legMinutes, travelModel, groundMinutes } from '../src/route.js';
import { BOOT, ROUTE_FILES, ROUTE_PRELUDE } from './route-game.js';

const lua = (script, globals = {}, before = '') => runLua(before + BOOT + script, globals, ROUTE_FILES, ROUTE_PRELUDE);
const json = (script, globals, before) => JSON.parse(lua(script, globals, before));

// A hand-in at (50, 50) and an objective 200 yd south (50, 55) with 4
// minutes of work: the work's model is its 4 minutes, the leg there (200 yd
// x ROAD_FACTOR at 7 yd/s, 0.57 min) comes off the real time as calibrated.
// TICK(n, acted, afk): n seconds of the calibration's count, something done
// each second or not, the character where it stands (AT). CHECK(st): the
// step checked off now, the character at its stop.
const PAIR = `
  local P = ns.Route.Place
  A = P(1440, 50, 50); A.id, A.kind, A.q, A.minutes = "t1", "turnin", 1, 0.5
  B = P(1440, 50, 55); B.id, B.kind, B.q, B.minutes = "o2", "objective", 2, 4
  R = { stops = { t1 = A, o2 = B }, steps = { { kind = "turnin", stop = "t1" }, { kind = "objective", stop = "o2" } }, flights = {},
    speed = 7, speedRaw = 7 }
  AT = A
  function TICK(n, acted, afk)
    for _ = 1, n do NOW = NOW + 1; ns.Route:TrackCalib(acted, afk, false, AT) end
  end
  function STAND(p) MAP, POS = p.map, { p.x / 100, p.y / 100 }; AT = ns.Route.Here() end
  function CHECK(st)
    STAND(R.stops[st.stop])
    st.state, st.doneAt = "done", time()
    st.doneAct, st.doneIdle = ns.Route.PlayCounts()
    ns.Route.TimeCheckOff(R, st, true)
  end
  -- One sample: the hand-in, then what happens, then the next stop.
  function SAMPLE(between)
    CHECK(R.steps[1])
    between()
    CHECK(R.steps[2])
  end
  function STORE() return ns.Core:CharData().routeCalib end
  function LAST(kind) local l = STORE()[kind] or {}; return l[#l] end
`;
// The leg to the objective as calibrated (factor 1): 200 yd x 1.2 at 7 yd/s.
const LEG = 200 * 1.2 / 7 / 60;
const r1 = (v) => Math.round(v * 10) / 10;

test('a work sample: the real minutes less the leg there as calibrated, against the work\'s model; a quiet stretch of 60 seconds is cut whole, one of 30 counts', () => {
  const out = json(PAIR + `
    TICK(1, true)
    local a = {}
    SAMPLE(function() TICK(120, true); TICK(60, false); TICK(120, true) end)
    a.cut = LAST("work")
    SAMPLE(function() TICK(120, true); TICK(30, false); TICK(120, true) end)
    a.kept = LAST("work")
    a.n = #STORE().work
    -- (The work factor in the stop's minutes is taken out of the model: s.wf.)
    B.minutes, B.wf = 8, 2
    SAMPLE(function() TICK(300, true) end)
    a.raw = LAST("work")
    -- A stop with no work worked out (one added after the plan): not timed.
    B.minutes, B.wf = nil, nil
    SAMPLE(function() TICK(300, true) end)
    a.noMinutes = #STORE().work
    RESULT = ns.Json.Encode(a)`);
  assert.deepEqual(out.cut, { r: r1(4 - LEG), m: 4 }, '240 s counted: the 60 s of quiet left out, not only its last 15');
  assert.deepEqual(out.kept, { r: r1(4.5 - LEG), m: 4 }, 'under 45 s: play');
  assert.equal(out.n, 2);
  assert.deepEqual(out.raw, { r: r1(5 - LEG), m: 4 });
  assert.equal(out.noMinutes, 3);
});

test('dropped, each counted with why: the AFK flag, a long quiet, a loading screen, a death, a jump, a flight, a leg that is most of the sample, one quicker than the straight line, outliers; vendor time is cut', () => {
  const out = json(PAIR + `
    TICK(1, true)
    local a = {}
    local function n() return #(STORE().work or {}) end
    SAMPLE(function() TICK(100, true); TICK(20, false, true); TICK(100, true) end)
    a.afk = n()
    SAMPLE(function() TICK(100, true); TICK(200, false); TICK(100, true) end)
    a.long = n()
    SAMPLE(function() TICK(100, true); ns.Route:CalibLoad(); TICK(100, true) end)
    a.load = n()
    -- A death (the event), and a ghost seen by the tick.
    SAMPLE(function() TICK(100, true); FIRE("PLAYER_DEAD"); TICK(100, true) end)
    a.dead = n()
    UnitIsDeadOrGhost = function() return GHOST end
    SAMPLE(function() TICK(100, true); GHOST = true; TICK(5, true); GHOST = false; TICK(100, true) end)
    a.ghost = n()
    -- A jump of 2,000 yd in a second (a hearthstone with no loading screen, a summon).
    SAMPLE(function()
      TICK(100, true)
      AT = ns.Route.Place(1440, 50, 0); TICK(1, true)
      AT = A; TICK(100, true)
    end)
    a.jump = n()
    -- At a vendor for two minutes (moving about in front of it): not quest work.
    SAMPLE(function()
      TICK(100, true)
      FIRE("MERCHANT_SHOW")
      TICK(120, true)
      FIRE("MERCHANT_CLOSED")
      TICK(100, true)
    end)
    a.vendor = LAST("work")
    -- The mailbox, closed with no event, left behind: shut once the character is 30 yd away.
    SAMPLE(function()
      TICK(100, true)
      FIRE("MAIL_SHOW")
      TICK(60, true)
      for _ = 1, 100 do NOW = NOW + 1; ns.Route:TrackCalib(true, false, false, B) end
    end)
    a.mail = LAST("work")
    a.kept = n()
    -- Far off the model either way: 0.6 min of work against 4; 25 min against 4.
    SAMPLE(function() TICK(70, true) end)
    SAMPLE(function() TICK(1500, true) end)
    -- The leg there a third of the work's model or more: mostly travel.
    B.minutes = 1.5
    SAMPLE(function() TICK(200, true) end)
    B.minutes = 4
    -- Quicker than the straight line between the two places at the speed (20 s for 200 yd at 7 yd/s).
    SAMPLE(function() TICK(20, true) end)
    -- A flight between them.
    table.insert(R.steps, 2, { kind = "fly", from = 1, to = 2 })
    CHECK(R.steps[1])
    TICK(200, true)
    R.steps[2].state, R.steps[2].doneAt = "done", time()
    CHECK(R.steps[3])
    a.n = n()
    a.dropped = STORE().dropped.work
    a.text = ns.Route.CalibrationText()
    a.datos = ns.Route:Diagnostics().calibration
    RESULT = ns.Json.Encode(a)`);
  for (const k of ['afk', 'long', 'load', 'dead', 'ghost', 'jump']) assert.equal(out[k], 0, k);
  assert.deepEqual(out.vendor, { r: r1(200 / 60 - LEG), m: 4 }, 'the two minutes at the vendor left out');
  assert.deepEqual(out.mail, { r: r1(200 / 60 - LEG), m: 4 }, 'the mailbox time left out until the character walked away');
  assert.equal(out.n, 2);
  assert.deepEqual(out.dropped, { afk: 1, 'long quiet': 1, 'loading screen': 1, death: 2, jump: 1, outlier: 2, 'mostly travel': 1,
    'faster than a straight ride': 1, 'flight or crossing': 1 });
  assert.match(out.text, /^work 1\.00 \(2 samples kept, 10 needed; 11 dropped: 2 death, 2 outlier, 1 afk, 1 faster than a straight ride, 1 flight or crossing, 1 jump, 1 loading screen, 1 long quiet, 1 mostly travel\), ground 1\.00 \(none kept\); its play time \d+ min \(quiet over 45 s, AFK and vendors left out\)$/);
  assert.equal(out.datos, out.text, '/ia datos shows it, with or without a plan');
});

// Ground samples: a hand-in at (50, 50), another 1,000 yd south (50, 75),
// the speed measured mounted at 11 yd/s (three readings kept).
const GROUND = PAIR + `
  C = ns.Route.Place(1440, 50, 75); C.id, C.kind, C.q, C.minutes = "t3", "turnin", 3, 0.5
  R.stops.t3 = C
  R.steps = { { kind = "turnin", stop = "t1" }, { kind = "turnin", stop = "t3" } }
  function MEASURED(v) ns.Route.SpeedStore(true).mount = { v, v, v } end
`;

test('a ground sample: the travel alone (less the time stood at the stop, the model\'s at most) against the ground\'s minutes at the measured speed, no zone change; a hop under 500 yd, or before the speed is measured, is not one', () => {
  const out = json(GROUND + `
    TICK(1, true)
    local a = {}
    -- Before the speed is measured: dropped.
    SAMPLE(function() TICK(100, true) end)
    a.before = STORE().dropped and STORE().dropped.ground or false
    MEASURED(11)
    a.speed = { ns.Route.Speed() }
    -- 1,000 yd ridden in 100 s, 15 s stood at the hand-in before it is checked off.
    SAMPLE(function() TICK(115, true); ns.Route.movedAt = NOW - 15 end)
    a.stood = LAST("ground")
    -- Stood 2 minutes (talking, reading): no more than the model's half minute comes off.
    SAMPLE(function() TICK(220, true); ns.Route.movedAt = NOW - 120 end)
    a.long = LAST("ground")
    -- Not known (a reload): the model's half minute.
    ns.Route.movedAt = nil
    SAMPLE(function() TICK(130, true) end)
    a.unknown = LAST("ground")
    -- A hand-in 400 yd from the last one: no sample.
    C.y = 60; C.wy = nil; C.c = nil
    local before = #STORE().ground
    SAMPLE(function() TICK(60, true) end)
    a.hop = #STORE().ground - before
    RESULT = ns.Json.Encode(a)`);
  assert.deepEqual(out.before, { 'speed not measured': 1 });
  assert.deepEqual(out.speed, [11, 0, 'measured mounted']);
  // The model: 1,000 yd x ROAD_FACTOR (no ground data here) at 11 yd/s: 1.8 min.
  const model = r1(1000 * 1.2 / 11 / 60);
  assert.deepEqual(out.stood, { r: r1(100 / 60), m: model });
  assert.deepEqual(out.long, { r: r1(220 / 60 - 0.5), m: model });
  assert.deepEqual(out.unknown, { r: r1(130 / 60 - 0.5), m: model });
  assert.equal(out.hop, 0);
});

test('the factors move only with CALIB_MIN clean samples (the median of the last 30), the work bounded to 0.6-3 and the ground to 0.8-1.5; a ground sample quicker than the straight line is dropped', () => {
  const out = json(GROUND + `
    TICK(1, true)
    MEASURED(11)
    local a = { min = ns.Route.CALIB_MIN }
    -- Nine ground samples at 0.9 of the model (1,000 yd in 98 s: the way x 1.2 at 0.9): nothing moves yet.
    for i = 1, 9 do SAMPLE(function() TICK(98, true); ns.Route.movedAt = NOW end) end
    a.nine = ns.Route.Calibration()
    -- 1,000 yd in 76 s at 11 yd/s is quicker than the straight line (91 s): dropped.
    SAMPLE(function() TICK(76, true); ns.Route.movedAt = NOW end)
    a.quick = STORE().dropped.ground
    SAMPLE(function() TICK(98, true); ns.Route.movedAt = NOW end)
    a.ten = ns.Route.Calibration()
    a.tenText = ns.Route.CalibrationText():match(", (ground .-%))")
    -- A median of 0.6 (a zone whose roads wind more than the data's): bounded to 0.8.
    local store = STORE()
    store.ground = {}
    for i = 1, 10 do store.ground[i] = { r = 6, m = 10 } end
    a.text = ns.Route.CalibrationText():match(", (ground .-%))")
    -- Used: the plan's ground speed is the measured speed over it, and the app is sent both.
    local r = PLAN(true)
    a.plan = { speed = r.speed, raw = r.speedRaw, how = r.speedHow, calib = r.calib, sent = ns.Route:Payload(r).travel,
      inPlan = ns.Route:Diagnostics().calibrationInPlan, used = ns.Route:Diagnostics().horizonUsed }
    -- Work samples: the median, bounded to 3.
    local store = STORE()
    store.work = {}
    for i = 1, 30 do store.work[i] = { r = 60, m = 6 } end
    a.bounded = ns.Route.Calibration()
    RESULT = ns.Json.Encode(a)`);
  assert.equal(out.min, 10);
  assert.equal(out.nine.ground, 1);
  assert.equal(out.nine.nGround, 9);
  assert.deepEqual(out.quick, { 'faster than a straight ride': 1 });
  assert.equal(out.ten.nGround, 10);
  assert.ok(Math.abs(out.ten.ground - 0.9) < 0.02, String(out.ten.ground));
  assert.match(out.tenText, /^ground 0\.[89]\d \(10 samples kept; 1 dropped: 1 faster than a straight ride\)$/);
  assert.match(out.text, /^ground 0\.80 \(10 samples kept, median 0\.60 bounded; 1 dropped: 1 faster than a straight ride\)$/);
  assert.ok(Math.abs(out.plan.speed - 11 / 0.8) < 1e-9, JSON.stringify(out.plan));
  assert.equal(out.plan.raw, 11);
  assert.equal(out.plan.how, 'measured mounted');
  assert.equal(out.plan.sent.yardsPerSecond, out.plan.speed);
  assert.equal(out.plan.sent.straightYardsPerSecond, 11);
  assert.equal(out.plan.inPlan, 'work 1.00, ground 0.80');
  assert.match(out.plan.used, /speed 13\.8 yd\/s \(riding 0, measured mounted, 11(\.0)? yd\/s before the ground factor\)$/);
  assert.equal(out.bounded.work, 3);
  assert.equal(out.bounded.workMedian, 10);
});

test('no leg on the ground is priced faster than its straight line at the measured speed, whatever the ground factor (the addon and the app alike)', () => {
  const out = json(`
    local P = ns.Route.Place
    local a, b, c = P(1440, 50, 50), P(1440, 50, 75), P(1440, 50, 60)
    -- The measured speed 11 yd/s, the ground factor 0.8: 13.75 yd/s on the ground's way.
    local ctx = ns.Route.TimeContext({}, 11 / 0.8, nil, {}, 11)
    local plain = ns.Route.TimeContext({}, 11 / 0.8, nil, {})
    local function m(v) return math.floor(v * 1e6 + 0.5) end
    RESULT = ns.Json.Encode({ floored = m(ns.Route.LegMinutes(ctx, a, b)), unfloored = m(ns.Route.LegMinutes(plain, a, b)),
      slow = m(ns.Route.LegMinutes(ns.Route.TimeContext({}, 11 / 1.5, nil, {}, 11), a, c)),
      leg = { a = { c = a.c, wx = a.wx, wy = a.wy, zone = a.zone }, b = { c = b.c, wx = b.wx, wy = b.wy, zone = b.zone } } })`);
  // 1,000 yd: its way x ROAD_FACTOR at 13.75 yd/s would be 1.45 min; the straight line at 11 yd/s takes 1.52.
  assert.equal(out.floored, Math.round(1000 / 11 / 60 * 1e6));
  assert.equal(out.unfloored, Math.round(1000 * 1.2 / (11 / 0.8) / 60 * 1e6), 'with no measured speed given, the speed alone');
  // Slower than the model (1.5): the way at 7.3 yd/s, above the straight line.
  assert.equal(out.slow, Math.round(400 * 1.2 / (11 / 1.5) / 60 * 1e6));
  // The app: the same minutes from "straightYardsPerSecond"; without it (an older addon), the speed alone.
  const tr = travelModel({ travel: { yardsPerSecond: 11 / 0.8, straightYardsPerSecond: 11, roadFactor: 1.2, zoneChangeMinutes: 0.5 } });
  assert.ok(Math.abs(legMinutes(out.leg.a, out.leg.b, new Map(), tr, { crossings: new Map() }) * 1e6 - out.floored) <= 1);
  const old = travelModel({ travel: { yardsPerSecond: 11 / 0.8, roadFactor: 1.2 } });
  assert.equal(old.straightYardsPerSecond, 11 / 0.8);
  assert.ok(Math.abs(groundMinutes(1200, 1000, old) * 1e6 - out.unfloored) <= 1);
});

test('the samples kept before CALIB_VERSION 2 are dropped once (the play time\'s counts stay); /ia datos says so while the factors are learned again', () => {
  const out = json(`
    ns.Core:CharData().routeCalib = { work = { { r = 18, m = 10 } }, ground = { { r = 3, m = 10 } }, dropped = { ground = { outlier = 2 } },
      last = { at = 1 }, play = { sec = 600, afk = 1, long = 0, loads = 2 } }
    local c = ns.Route.Calibration()
    local store = ns.Core:CharData().routeCalib
    local a = { nWork = c.nWork, nGround = c.nGround, v = store.v, play = store.play.sec, dropped = store.dropped or false, last = store.last or false,
      text = ns.Route.CalibrationText() }
    -- Once: samples kept since stay.
    ns.Route.NoteCalibration("work", 12, 10)
    a.again = ns.Route.Calibration().nWork
    RESULT = ns.Json.Encode(a)`);
  assert.deepEqual([out.nWork, out.nGround, out.v, out.play, out.dropped, out.last], [0, 0, 2, 600, false, false]);
  assert.match(out.text, /; older samples dropped \d{4}-\d\d-\d\d \d\d:\d\d \(version 2\)$/);
  assert.equal(out.again, 1);
});

test('the route checks a step off and times it from where the character stood: the first quest step of a check against the last check-off, whatever the plan', () => {
  const out = json(`
    ns.Route.RELOCATE_MOVES = 0 -- (the order before Route.Relocate: route-together.test.js)
    LOG = {}
    ns.Route:SetOption("resort", false)
    -- Done near the character (handed in 200 yd east), and an objective 400 yd south: twelve boars.
    ADD_QUEST(6101, "Near Job", 1440, 0.5, 0.52, true, 25)
    ADD_QUEST(6102, "Far Job", 1440, 0.5, 0.60, false, 25)
    OBJECTIVES[6102] = { { text = "Boar slain: 0/12", numRequired = 12, numFulfilled = 0, finished = false } }
    local r = PLAN(true)
    -- (The hand-in turned in where the character stands: the next leg starts there.)
    POS = { 0.55, 0.52 }
    TURN_IN(6101)
    local last = ns.Core:CharData().routeCalib.last
    local a = { order = KINDS(r), last = last and last.calib or false, lastAt = last and { last.x, last.y } or false }
    for _ = 1, 300 do NOW = NOW + 1; ns.Route:TrackCalib(true, false, false, ns.Route.Here()) end
    POS = { 0.5, 0.6 }
    COMPLETE[6102] = true
    NEXT_WAYPOINT[6102] = { 1440, 0.55, 0.60 }
    FIRE("QUEST_LOG_UPDATE")
    a.work = ns.Core:CharData().routeCalib.work
    a.minutes = r.stops.o6102.minutes
    for _, st in ipairs(r.steps) do if st.stop == "o6102" then a.done = st.state end end
    RESULT = ns.Json.Encode(a)`);
  assert.match(out.order, /^turnin:t6101=done,.*objective:o6102/);
  assert.ok(out.last, 'the hand-in is the last check-off');
  assert.deepEqual(out.lastAt, [55, 52], 'where the character stood, not the stop\'s planned place');
  assert.equal(out.done, 'done');
  assert.equal(out.work.length, 1);
  // Five minutes played, less the leg from (55, 52) to the objective (50, 60): 377 yd x 1.2 at 7 yd/s.
  const leg = Math.hypot(5, 8) * 40 * 1.2 / 7 / 60;
  assert.equal(out.work[0].r, r1(5 - leg));
  assert.equal(out.work[0].m, r1(out.minutes));
});

test('the calibration\'s count: a spell cast, a loot window and quest progress are something done; another unit\'s cast is not; the AFK flag counts nothing', () => {
  const out = json(`
    local c = ns.Route.CalibPlay()
    local here = ns.Route.Here()
    local function tick(n, acted, afk) for _ = 1, n do NOW = NOW + 1; ns.Route:TrackCalib(acted, afk, false, here) end end
    tick(1, true)
    local start = c.sec
    -- 40 s quiet, then a spell: counted.
    tick(40, false); FIRE("UNIT_SPELLCAST_SUCCEEDED", "player"); tick(1, false)
    local a = { spell = c.sec - start }
    start = c.sec
    -- 40 s quiet, then a party member's spell: still quiet; then 10 s more: 50 s, left out whole.
    tick(40, false); FIRE("UNIT_SPELLCAST_SUCCEEDED", "party1"); tick(10, false); FIRE("LOOT_OPENED"); tick(1, false)
    a.party = c.sec - start
    start = c.sec
    tick(30, false); FIRE("QUEST_WATCH_UPDATE"); tick(1, false)
    a.quest = c.sec - start
    start = c.sec
    tick(60, false, true); tick(5, true)
    a.afk, a.afkCount = c.sec - start, c.afk
    RESULT = ns.Json.Encode(a)`);
  assert.equal(out.spell, 41);
  assert.equal(out.party, 1, 'the 50 s before the loot were idle');
  assert.equal(out.quest, 31);
  assert.equal(out.afk, 5);
  assert.equal(out.afkCount, 1);
});

// The speed measured in the game -------------------------------------------------------------

// GetUnitSpeed: the speed now and the run speed. A paladin with Pursuit of
// Justice on a 60% mount: 7 x 1.6 x 1.15 = 12.88 yd/s; on foot 8.05.
const SPEED = `
  SPEED_NOW, SPEED_RUN, MOUNTED = 12.88, 12.88, true
  GetUnitSpeed = function(unit) assert(unit == "player"); return SPEED_NOW, SPEED_RUN, 4.72, 4.72 end
  IsMounted = function() return MOUNTED end
  IsSwimming = function() return SWIMMING end
  UnitOnTaxi = function() return ONTAXI end
  UnitAffectingCombat = function() return FIGHTING end
  function SECONDS(n) for _ = 1, n do NOW = NOW + 1; ns.Route:TrackSpeed(NOW) end end
`;

test('the speed is measured while moving: mounted and on foot apart, never standing, swimming, fighting or on a taxi; the median of the last readings is the plan\'s (Pursuit of Justice: about 12.9 mounted)', () => {
  const out = json(SPEED + `
    local a = {}
    -- Not measured yet: the riding rank's (none read here: on foot, 7).
    a.none = { ns.Route.Speed() }
    -- Two readings: not enough.
    SECONDS(20)
    a.two = select(2, ns.Route.MeasuredSpeed("mount"))
    SECONDS(20)
    a.mount = { ns.Route.Speed() }
    -- Standing (the speed now 0), swimming, fighting, on a taxi: nothing read.
    local n0 = #ns.Route.SpeedStore().mount
    SPEED_NOW = 0; SECONDS(30); SPEED_NOW = 12.88
    SWIMMING = true; SECONDS(30); SWIMMING = false
    FIGHTING = true; SECONDS(30); FIGHTING = false
    ONTAXI = true; SPEED_NOW, SPEED_RUN = 32, 32; SECONDS(30); ONTAXI = false; SPEED_NOW, SPEED_RUN = 12.88, 12.88
    a.held = #ns.Route.SpeedStore().mount - n0
    -- On foot: its own readings, a moment of Sprint among them not moving the median.
    MOUNTED, SPEED_NOW, SPEED_RUN = false, 8.05, 8.05
    SECONDS(40)
    SPEED_NOW, SPEED_RUN = 13.7, 13.7; SECONDS(10)
    SPEED_NOW, SPEED_RUN = 8.05, 8.05; SECONDS(20)
    a.foot = { ns.Route.MeasuredSpeed("foot") }
    -- With riding the mounted one is used.
    a.inUse = { ns.Route.Speed() }
    -- The plan's speed, and /ia datos.
    MOUNTED = true
    local r = PLAN(true)
    local d = ns.Route:Diagnostics()
    a.plan = { raw = r.speedRaw, how = r.speedHow, used = d.horizonUsed, speed = d.speed }
    -- At most SPEED_KEPT readings.
    SECONDS(400)
    a.kept = #ns.Route.SpeedStore().mount
    RESULT = ns.Json.Encode(a)`);
  assert.deepEqual(out.none, [7, 0, 'riding 0']);
  assert.equal(out.two, 2);
  assert.deepEqual(out.mount, [12.88, 0, 'measured mounted']);
  assert.equal(out.held, 0);
  assert.deepEqual(out.foot, [8.05, 7]);
  assert.deepEqual(out.inUse, [12.88, 0, 'measured mounted']);
  assert.equal(out.plan.raw, 12.88);
  assert.equal(out.plan.how, 'measured mounted');
  assert.match(out.plan.used, /speed 12\.9 yd\/s \(riding 0, measured mounted\)$/);
  assert.equal(out.plan.speed, 'mounted 12.9 yd/s (4 readings), on foot 8.1 yd/s (7 readings); in use: 12.9 yd/s (measured mounted, riding 0)');
  assert.equal(out.kept, 15);
});

test('a new riding rank starts the mounted readings afresh; with riding and no mounted reading the riding rank\'s speed stands in; a secret value is no reading', () => {
  const out = json(SPEED + `
    RANK = 75
    ns.Collect.SkillRanks = function() return { riding = RANK } end
    local a = {}
    a.before = { ns.Route.Speed() }
    SECONDS(40)
    a.measured = { ns.Route.Speed() }
    -- Riding 150 now, a faster mount: the 60% readings go.
    RANK = 150
    SPEED_NOW, SPEED_RUN = 16.1, 16.1
    SECONDS(10)
    a.afresh = #ns.Route.SpeedStore().mount
    a.stand = { ns.Route.Speed() }
    SECONDS(30)
    a.epic = { ns.Route.Speed() }
    -- A secret value (a newer client in combat): not read.
    SPEED_NOW, SPEED_RUN = 17.7, 17.7
    issecretvalue = function(v) return v == 17.7 end
    local n0 = #ns.Route.SpeedStore().mount
    SECONDS(30)
    a.secret = #ns.Route.SpeedStore().mount - n0
    issecretvalue = nil
    RESULT = ns.Json.Encode(a)`);
  assert.deepEqual(out.before, [11, 75, 'riding 75']);
  assert.deepEqual(out.measured, [12.88, 75, 'measured mounted']);
  assert.equal(out.afresh, 1);
  assert.deepEqual(out.stand, [14, 150, 'riding 150']);
  assert.deepEqual(out.epic, [16.1, 150, 'measured mounted']);
  assert.equal(out.secret, 0);
});
