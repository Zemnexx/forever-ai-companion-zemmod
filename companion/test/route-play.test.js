// Idle time is not play time (Route.lua: Route:TrackActive, the pace and the
// experience really gained): the seconds played are counted per character,
// every second, unless the character is idle (AFK, or nothing done for
// Route.IDLE_AFTER: no move, fight, experience or quest progress); a flight
// is never idle. Each zone map is 4000 yd across: one map unit is 40 yd.
import test from 'node:test';
import assert from 'node:assert/strict';
import { runLua } from './helpers.js';
import { BOOT, ROUTE_FILES, ROUTE_PRELUDE } from './route-game.js';

const lua = (script, globals = {}, before = '') => runLua(before + BOOT + script, globals, ROUTE_FILES, ROUTE_PRELUDE);
const json = (script, globals, before) => JSON.parse(lua(script, globals, before));

// SECONDS(n): n seconds go by, counted as the game's ticks do. GAINED(f):
// what f adds to the counts (played, idle).
const PLAY = `
  FIGHTING, AFK, ONTAXI = false, false, false
  UnitAffectingCombat = function() return FIGHTING end
  UnitIsAFK = function() return AFK end
  UnitOnTaxi = function() return ONTAXI end
  function SECONDS(n) for _ = 1, n do NOW = NOW + 1; ns.Route:TrackActive() end end
  function GAINED(f)
    local a0, i0 = ns.Route.PlayCounts()
    f()
    local a1, i1 = ns.Route.PlayCounts()
    return { a1 - a0, i1 - i0 }
  end
  -- (A step to start from: the character moves, so the count runs.)
  function MOVE(x) GO(1440, x, 0.5); SECONDS(1) end
`;

test('standing still past IDLE_AFTER is idle from the last activity on, moving starts the count again; the AFK flag stops it; a flight keeps counting', () => {
  const out = json(PLAY + `
    MOVE(0.6)
    local a = { after = ns.Route.IDLE_AFTER }
    -- Five minutes without moving: when the detector trips at IDLE_AFTER, the
    -- quiet seconds counted until then move to idle too: all of it idle.
    local base, mid = { ns.Route.PlayCounts() }, {}
    a.still = GAINED(function() SECONDS(120); mid = { ns.Route.PlayCounts() }; SECONDS(180) end)
    a.beforeTrip = { mid[1] - base[1], mid[2] - base[2] }
    a.idleNow = ns.Route.idleNow
    -- Moving again (80 yd): a minute played.
    a.moved = GAINED(function() GO(1440, 0.62, 0.5); SECONDS(60) end)
    -- Fighting on the spot: played.
    a.fight = GAINED(function() FIGHTING = true; SECONDS(200); FIGHTING = false end)
    -- Marked AFK: idle at once; back from it: played again.
    a.afk = GAINED(function() AFK = true; SECONDS(30) end)
    a.back = GAINED(function() AFK = false; SECONDS(10) end)
    -- A minute standing still, then AFK: that minute (since the last activity) was idle too.
    MOVE(0.63)
    a.quietAfk = GAINED(function() SECONDS(60); AFK = true; SECONDS(10); AFK = false end)
    -- The move never reaches back past the last activity: 50 s still, an
    -- objective, then still past IDLE_AFTER: the 50 s before it stay played.
    MOVE(0.635)
    a.notBack = GAINED(function() SECONDS(50); FIRE("QUEST_WATCH_UPDATE", 1); SECONDS(130) end)
    -- Five minutes on a taxi without moving on the map, AFK too: never idle.
    a.taxi = GAINED(function() ONTAXI, AFK = true, true; SECONDS(300); ONTAXI, AFK = false, false end)
    -- Experience gained, or quest progress, counts as doing something.
    MOVE(0.64)
    XP = 100
    UnitXP = function() return XP end
    UnitXPMax = function() return 10000 end
    a.xp = GAINED(function() SECONDS(100); XP = 200; SECONDS(100) end)
    MOVE(0.66)
    a.quest = GAINED(function() SECONDS(100); FIRE("QUEST_WATCH_UPDATE", 1); SECONDS(100) end)
    -- An hour with no count (away): neither; the detector trips on the
    -- next count, so the 100 quiet seconds before the hour go to idle.
    a.away = GAINED(function() NOW = NOW + 3600; SECONDS(1) end)
    a.saved = ns.Core:CharData().activity ~= nil
    RESULT = ns.Json.Encode(a)`);
  assert.equal(out.after, 120);
  assert.deepEqual(out.beforeTrip, [120, 0], 'counted as played until the detector trips');
  assert.deepEqual(out.still, [0, 300], 'then moved: the quiet since the last activity was idle');
  assert.equal(out.idleNow, true);
  assert.deepEqual(out.moved, [60, 0]);
  assert.deepEqual(out.fight, [200, 0]);
  assert.deepEqual(out.afk, [0, 30]);
  assert.deepEqual(out.back, [10, 0]);
  assert.deepEqual(out.quietAfk, [0, 70]);
  assert.deepEqual(out.notBack, [50, 130]);
  assert.deepEqual(out.taxi, [300, 0]);
  assert.deepEqual(out.xp, [200, 0], 'the experience at 100 s: counts from there');
  assert.deepEqual(out.quest, [200, 0], 'an objective at 100 s: counts from there');
  assert.deepEqual(out.away, [-100, 100]);
  assert.equal(out.saved, true);
});

test('the pace and the experience really gained count only the time played, and say how much idle time they left out; a step done before this keeps the clock', () => {
  const out = json(PLAY + `
    XP, XPMAX = 1000, 10000
    UnitXP = function() return XP end
    UnitXPMax = function() return XPMAX end
    local r = PLAN(true)
    -- (As the game's ticks do: the experience read every second too, so it has
    -- counted the quiet seconds the detector's move later takes back.)
    function SECONDS(n) for _ = 1, n do NOW = NOW + 1; ns.Route:TrackActive(); ns.Route:TrackXp(true) end end
    local wall0 = time()
    MOVE(0.52)
    -- Handing in Warsong Supplies (complete) checks its step off.
    SECONDS(5)
    XP = 1900
    TURN_IN(6571)
    -- Five minutes standing still (idle from the hand-in on: the detector's
    -- move takes back the two minutes before it trips), then a minute moving.
    SECONDS(120)
    local beforeTrip = r.xpReal.sec
    SECONDS(180)
    local afterTrip = r.xpReal.sec
    GO(1440, 0.54, 0.5)
    SECONDS(60)
    -- Kolkar Leaders' objectives done: its step checked off.
    COMPLETE[850] = true
    FIRE("QUEST_LOG_UPDATE")
    local d = ns.Route:Diagnostics()
    local a = { pace = d.pace, steps = d.paceSteps or false, xp = d.xpReal, idle = r.xpReal.idle, sec = r.xpReal.sec, counted = time() - wall0,
      t = r.stops.t6571 and true or false, playTime = d.playTime, beforeTrip = beforeTrip, afterTrip = afterTrip }
    for _, st in ipairs(r.steps) do
      if st.stop == "t6571" then a.doneT = { st.doneAct ~= nil, st.doneIdle ~= nil } end
    end
    -- Two steps done before the counts were kept (no doneAct): the clock, 4 minutes, nothing said about idle time.
    local t0 = r.plannedAt
    for _, st in ipairs(r.steps) do st.state, st.doneAt, st.doneAct, st.doneIdle = nil, nil, nil, nil end
    local idx = {}
    for i, st in ipairs(r.steps) do if st.stop then idx[#idx + 1] = i end end
    r.steps[idx[1]].state, r.steps[idx[1]].doneAt = "done", t0 + 60
    r.steps[idx[2]].state, r.steps[idx[2]].doneAt = "done", t0 + 300
    local d2 = ns.Route:Diagnostics()
    a.oldPace, a.oldSteps = d2.pace, d2.paceSteps
    RESULT = ns.Json.Encode(a)`);
  assert.deepEqual(out.doneT, [true, true]);
  assert.match(out.pace, /^1 step timed: real 1 min, model \d+ min \(\d+\.\d\dx\), 0 gaps skipped, 5 min idle left out$/);
  assert.equal(out.steps.length, 1);
  assert.match(out.steps[0], /^o850 Kolkar Leaders: real 1\.0 min, model \d+\.\d min, .*, idle 5\.0 min left out$/);
  // (The experience gained with the hand-in is seen at the next second's count: idle starts a second later.)
  assert.ok(out.idle >= 298 && out.idle <= 300, String(out.idle));
  assert.ok(out.sec >= 60 && out.sec <= 70, String(out.sec));
  // The experience's count had the quiet seconds; the move took them back
  // (IDLE_AFTER of them, the last one or two counted after the first reading).
  assert.ok(out.beforeTrip - out.afterTrip >= 118 && out.beforeTrip - out.afterTrip <= 120, `${out.beforeTrip} ${out.afterTrip}`);
  // Every second counted since the plan, once: played or idle (the move takes from one and gives to the other).
  assert.equal(out.sec + out.idle, out.counted);
  assert.match(out.xp, /^since \d\d:\d\d: 900 xp in 1 min played, 5 min idle left out, [\d,]+ xp\/h \(plan [\d,]+\)$/);
  assert.match(out.playTime, /^\d+ min played, \d+ min idle$/);
  assert.match(out.oldPace, /^1 step timed: real 4 min, model \d+ min \(\d+\.\d\dx\), 0 gaps skipped$/);
  assert.match(out.oldSteps[0], /: real 4\.0 min, model \d+\.\d min, [a-z ,]+$/);
  assert.doesNotMatch(out.oldSteps[0], /idle/);
});
