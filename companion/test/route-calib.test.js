// The time model calibrated from real play (Route.lua: Route.TimeCheckOff,
// Route.Calibration, the calibration's own play time Route:TrackCalib): each
// quest step checked off is timed against the one before, the quiet
// stretches, the AFK flag and vendors left out, and the medians of what is
// kept become a work factor and a ground factor. Each zone map is 4000 yd
// across: one map unit is 40 yd.
import test from 'node:test';
import assert from 'node:assert/strict';
import { runLua } from './helpers.js';
import { BOOT, ROUTE_FILES, ROUTE_PRELUDE } from './route-game.js';

const lua = (script, globals = {}, before = '') => runLua(before + BOOT + script, globals, ROUTE_FILES, ROUTE_PRELUDE);
const json = (script, globals, before) => JSON.parse(lua(script, globals, before));

// A hand-in at (50, 50) and an objective 800 yd south (50, 70) with 4
// minutes of work: the model's minutes for the objective are the walk (800
// yd x ROAD_FACTOR at 7 yd/s, about 2.3) and the work, about 6.3. TICK(n,
// acted, afk): n seconds of the calibration's count, something done each
// second or not. CHECK(st): the step checked off now.
const PAIR = `
  local P = ns.Route.Place
  A = P(1440, 50, 50); A.id, A.kind, A.q, A.minutes = "t1", "turnin", 1, 0.5
  B = P(1440, 50, 70); B.id, B.kind, B.q, B.minutes = "o2", "objective", 2, 4
  R = { stops = { t1 = A, o2 = B }, steps = { { kind = "turnin", stop = "t1" }, { kind = "objective", stop = "o2" } }, flights = {},
    speed = 7, speedRaw = 7 }
  function TICK(n, acted, afk)
    for _ = 1, n do NOW = NOW + 1; ns.Route:TrackCalib(acted, afk, false, A) end
  end
  function CHECK(st)
    st.state, st.doneAt = "done", time()
    st.doneAct, st.doneIdle = ns.Route.PlayCounts()
    ns.Route.TimeCheckOff(R, st, true)
  end
  -- One sample: the hand-in, then what happens, then the objective.
  function SAMPLE(between)
    CHECK(R.steps[1])
    between()
    CHECK(R.steps[2])
  end
  function STORE() return ns.Core:CharData().routeCalib end
  function LAST(kind) local l = STORE()[kind] or {}; return l[#l] end
`;

test('a quiet stretch of 60 seconds is cut whole from a sample; one of 30 counts; the model is the walk and the work as first guessed', () => {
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
    RESULT = ns.Json.Encode(a)`);
  assert.deepEqual(out.cut, { r: 4, m: 6.3 }, '240 s counted: the 60 s of quiet left out, not only its last 15');
  assert.deepEqual(out.kept, { r: 4.5, m: 6.3 }, 'under 45 s: play');
  assert.equal(out.n, 2);
  assert.deepEqual(out.raw, { r: 5, m: 6.3 });
});

test('a sample with the AFK flag, a quiet stretch over 3 minutes or a loading screen is dropped; vendor time is cut; outliers and flights are dropped, each counted with why', () => {
  const out = json(PAIR + `
    TICK(1, true)
    local a = {}
    SAMPLE(function() TICK(100, true); TICK(20, false, true); TICK(100, true) end)
    a.afk = #(STORE().work or {})
    SAMPLE(function() TICK(100, true); TICK(200, false); TICK(100, true) end)
    a.long = #(STORE().work or {})
    SAMPLE(function() TICK(100, true); ns.Route:CalibLoad(); TICK(100, true) end)
    a.load = #(STORE().work or {})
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
    -- Far off the model either way: 0.5 min against 6.3; 15 min against 2.8 (a short objective).
    SAMPLE(function() TICK(30, true) end)
    B.minutes = 0.5
    SAMPLE(function() TICK(900, true) end)
    B.minutes = 4
    -- A flight between them.
    table.insert(R.steps, 2, { kind = "fly", from = 1, to = 2 })
    CHECK(R.steps[1])
    TICK(200, true)
    R.steps[2].state, R.steps[2].doneAt = "done", time()
    CHECK(R.steps[3])
    a.n = #STORE().work
    a.dropped = STORE().dropped.work
    a.text = ns.Route.CalibrationText()
    a.datos = ns.Route:Diagnostics().calibration
    RESULT = ns.Json.Encode(a)`);
  assert.equal(out.afk, 0, 'the AFK flag: dropped whole');
  assert.equal(out.long, 0, 'a quiet stretch over 3 minutes: a likely half-AFK, dropped');
  assert.equal(out.load, 0, 'a loading screen: dropped');
  assert.deepEqual(out.vendor, { r: 3.3, m: 6.3 }, 'the two minutes at the vendor left out');
  assert.deepEqual(out.mail, { r: 3.3, m: 6.3 }, 'the mailbox time left out until the character walked away');
  assert.equal(out.n, 2);
  assert.deepEqual(out.dropped, { afk: 1, 'long quiet': 1, 'loading screen': 1, outlier: 2, 'flight or crossing': 1 });
  assert.equal(out.text, 'work 1.00 (2 samples kept, 5 needed; 6 dropped: 2 outlier, 1 afk, 1 flight or crossing, 1 loading screen, 1 long quiet), '
    + 'ground 1.00 (none kept); its play time 36 min (quiet over 45 s, AFK and vendors left out)');
  assert.equal(out.datos, out.text, '/ia datos shows it, with or without a plan');
});

test('the factors move only with enough clean samples: the median of the last 30 from the fifth on, bounded to 0.6-3; used in the work and the ground speed', () => {
  const out = json(PAIR + `
    TICK(1, true)
    local a = { factors = {} }
    -- Four clean samples at 1.5 times the model: nothing moves yet.
    for i = 1, 4 do SAMPLE(function() TICK(566, true) end) end
    a.four = ns.Route.Calibration()
    -- Two dropped ones do not count toward the five.
    SAMPLE(function() TICK(100, true); TICK(10, false, true); TICK(400, true) end)
    SAMPLE(function() TICK(30, true) end)
    a.stillFour = ns.Route.Calibration()
    SAMPLE(function() TICK(566, true) end)
    a.five = ns.Route.Calibration()
    -- The ground: five legs of 1,000 yd to a hand-in, walked in half the model's time.
    local C = ns.Route.Place(1440, 50, 75); C.id, C.kind, C.q, C.minutes = "t3", "turnin", 3, 0.5
    R.stops.t3 = C
    R.steps = { { kind = "turnin", stop = "t1" }, { kind = "turnin", stop = "t3" } }
    for i = 1, 5 do SAMPLE(function() TICK(140, true) end) end
    a.ground = ns.Route.Calibration()
    a.text = ns.Route.CalibrationText()
    -- Used: an objective's work, and the plan's ground speed (the app is sent it).
    local s = { kind = "objective", rel = 0 }
    a.work = ns.Route.WorkMinutes(s, { t = { { k = "n1", kind = "kill", c = 10 } } })
    local r = PLAN(true)
    a.plan = { speed = r.speed, raw = r.speedRaw, calib = r.calib, sent = ns.Route:Payload(r).travel.yardsPerSecond,
      inPlan = ns.Route:Diagnostics().calibrationInPlan, divided = math.abs(r.speed - r.speedRaw / ns.Route.Calibration().ground) < 1e-9 }
    -- Bounded: a median of 10 is used as 3.
    local store = STORE()
    for i = 1, 30 do store.work[#store.work + 1] = { r = 60, m = 6 } end
    while #store.work > 30 do table.remove(store.work, 1) end
    a.bounded = ns.Route.Calibration()
    a.boundedText = ns.Route.CalibrationText():match("^(.-%)), ground")
    RESULT = ns.Json.Encode(a)`);
  assert.equal(out.four.work, 1);
  assert.equal(out.four.nWork, 4);
  assert.equal(out.stillFour.work, 1);
  assert.equal(out.stillFour.nWork, 4);
  assert.equal(out.five.nWork, 5);
  assert.ok(Math.abs(out.five.work - 1.5) < 0.02, String(out.five.work));
  assert.equal(out.ground.nGround, 5);
  assert.ok(out.ground.ground > 0.4 && out.ground.ground < 0.7, String(out.ground.ground));
  assert.match(out.text, /^work 1\.49 \(5 samples kept; 2 dropped: 1 afk, 1 outlier\), ground 0\.\d\d \(5 samples kept\)/);
  assert.ok(Math.abs(out.work - 10 * 0.4 * out.five.work) < 0.01, `${out.work}: 10 kills x KILL_MIN x the work factor`);
  assert.equal(out.plan.divided, true, 'the ground speed divided by the ground factor');
  assert.ok(out.plan.speed > out.plan.raw, JSON.stringify(out.plan));
  assert.equal(out.plan.sent, out.plan.speed);
  assert.ok(Math.abs(out.plan.calib.work - out.five.work) < 1e-9);
  assert.match(out.plan.inPlan, /^work 1\.49, ground 0\.\d\d$/);
  assert.equal(out.bounded.work, 3);
  assert.equal(out.bounded.workMedian, 10);
  assert.match(out.boundedText, /^work 3\.00 \(30 samples kept, median 10\.00 bounded; 2 dropped: 1 afk, 1 outlier\)$/);
});

test('the route checks a step off and times it: the first quest step of a check against the last check-off, whatever the plan', () => {
  const out = json(`
    LOG = {}
    ns.Route:SetOption("resort", false)
    -- Done near the character (handed in 200 yd east), and an objective 1,200 yd south.
    ADD_QUEST(6101, "Near Job", 1440, 0.5, 0.52, true, 25)
    ADD_QUEST(6102, "Far Job", 1440, 0.5, 0.80, false, 25)
    local r = PLAN(true)
    TURN_IN(6101)
    local a = { order = KINDS(r), last = ns.Core:CharData().routeCalib.last and ns.Core:CharData().routeCalib.last.calib or false }
    for _ = 1, 300 do NOW = NOW + 1; ns.Route:TrackCalib(true, false, false, ns.Route.Here()) end
    COMPLETE[6102] = true
    NEXT_WAYPOINT[6102] = { 1440, 0.55, 0.80 }
    FIRE("QUEST_LOG_UPDATE")
    a.work = ns.Core:CharData().routeCalib.work
    for _, st in ipairs(r.steps) do if st.stop == "o6102" then a.done = st.state end end
    RESULT = ns.Json.Encode(a)`);
  assert.match(out.order, /^turnin:t6101=done,.*objective:o6102/);
  assert.ok(out.last, 'the hand-in is the last check-off');
  assert.equal(out.done, 'done');
  assert.equal(out.work.length, 1);
  assert.equal(out.work[0].r, 5, 'five minutes played between the two');
  assert.ok(out.work[0].m > 3, JSON.stringify(out.work[0]));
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
