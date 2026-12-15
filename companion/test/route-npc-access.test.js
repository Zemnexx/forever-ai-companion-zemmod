// Getting to an NPC (Route.lua: Route.NoteNpcVisit, Route.NpcAccess,
// Route.TimeCheckOff): a quest giver or hand-in NPC that takes far longer to
// reach than the model says (up a tower: real 8.8 minutes against 1.5) is
// learned from real play, for every character: two overruns of
// NPC_OVER_MIN minutes or more, and every pick-up and hand-in there costs
// the smaller of them (NPC_ACCESS_MAX at most); quick visits from away
// expire it. A stop with no minutes worked out is not timed. Each zone map
// is 4000 yd across: one map unit is 40 yd.
import test from 'node:test';
import assert from 'node:assert/strict';
import { runLua } from './helpers.js';
import { BOOT, ROUTE_FILES, ROUTE_PRELUDE } from './route-game.js';

const lua = (script, globals = {}, before = '') => runLua(before + BOOT + script, globals, ROUTE_FILES, ROUTE_PRELUDE);
const json = (script, globals, before) => JSON.parse(lua(script, globals, before));

// A hand-in at (50, 50); Archmage Xylem's pick-up 40 yd away (50, 51), up
// his tower; another of his, 400 yd away (50, 60). TICK(n): n seconds played,
// the character where it stands. CHECK(st): the step checked off now, the
// character at its stop. VISIT(from, to, seconds): from one stop to the other.
const TOWER = `
  local P = ns.Route.Place
  A = P(1440, 50, 50); A.id, A.kind, A.q, A.minutes = "t1", "turnin", 1, 0.5
  X = P(1440, 50, 51); X.id, X.kind, X.q, X.minutes, X.giver, X.giverKey = "p2", "pickup", 2, 0.5, "Archmage Xylem", "n8379"
  F = P(1440, 50, 60); F.id, F.kind, F.q, F.minutes, F.giver, F.giverKey = "p3", "pickup", 3, 0.5, "Archmage Xylem", "n8379"
  R = { stops = { t1 = A, p2 = X, p3 = F }, steps = { { kind = "turnin", stop = "t1" }, { kind = "pickup", stop = "p2" }, { kind = "pickup", stop = "p3" } },
    flights = {}, speed = 7, speedRaw = 7 }
  AT = A
  function TICK(n) for _ = 1, n do NOW = NOW + 1; ns.Route:TrackCalib(true, false, false, AT) end end
  function STAND(p) MAP, POS = p.map, { p.x / 100, p.y / 100 }; AT = ns.Route.Here() end
  function CHECK(st)
    STAND(R.stops[st.stop])
    st.state, st.doneAt = "done", time()
    st.doneAct, st.doneIdle = ns.Route.PlayCounts()
    ns.Route.TimeCheckOff(R, st, true)
  end
  function VISIT(i, j, seconds) CHECK(R.steps[i]); TICK(seconds); CHECK(R.steps[j]) end
  function REC() return ns.db.routeNpc and ns.db.routeNpc.n8379 or false end
`;

test('an NPC up a tower: one overrun is not learned; two of 3 minutes or more are, the smaller of them on every pick-up and hand-in there, bounded', () => {
  const out = json(TOWER + `
    TICK(1)
    local a = {}
    -- 40 yd, 7 minutes played: 6.4 minutes over the model.
    VISIT(1, 2, 420)
    a.once = { ns.Route.NpcAccess("n8379"), #REC().over }
    VISIT(1, 2, 300)
    a.twice = ns.Route.NpcAccess("n8379")
    a.minutes = ns.Route.WorkMinutes(X, nil)
    a.hand = ns.Route.WorkMinutes({ kind = "turnin", giverKey = "n8379" }, nil)
    a.other = ns.Route.WorkMinutes({ kind = "pickup", giverKey = "n1" }, nil)
    -- Two slower ones (14.4 and 9.4 over): the smaller of the last two, bounded to NPC_ACCESS_MAX.
    VISIT(1, 2, 900); VISIT(1, 2, 600)
    a.bounded = ns.Route.NpcAccess("n8379")
    a.lines = ns.Route:Diagnostics().npcAccess
    -- (No ground sample: 40 yd is no leg.)
    a.ground = #(ns.Core:CharData().routeCalib.ground or {})
    RESULT = ns.Json.Encode(a)`);
  assert.deepEqual(out.once, [0, 1]);
  assert.ok(Math.abs(out.twice - 4.4) < 0.11, String(out.twice));
  assert.ok(Math.abs(out.minutes - (0.5 + out.twice)) < 1e-6);
  assert.ok(Math.abs(out.hand - (0.5 + out.twice)) < 1e-6, 'a hand-in at the same NPC');
  assert.equal(out.other, 0.5, 'another NPC: nothing');
  assert.equal(out.bounded, 5, 'the smaller of the last two (14.4 and 9.4), bounded to 5');
  assert.match(out.lines[0], /^n8379 Archmage Xylem \+5\.0 min \(overran 14\.4, 9\.4\)$/);
  assert.equal(out.ground, 0);
});

test('quick visits from 100 yd away or more, twice in a row, expire what was learned; from beside the NPC they say nothing, and an overrun counts again', () => {
  const out = json(TOWER + `
    TICK(1)
    local a = {}
    VISIT(1, 2, 420); VISIT(1, 2, 420)
    a.learned = ns.Route.NpcAccess("n8379")
    -- From beside it (40 yd): quick, but nothing said.
    VISIT(1, 2, 20)
    a.beside = { ns.Route.NpcAccess("n8379"), REC().quick or 0 }
    -- From 400 yd away, 1.5 minutes: quick once, then an overrun, then quick twice.
    VISIT(1, 3, 90)
    a.quickOnce = { ns.Route.NpcAccess("n8379"), REC().quick }
    VISIT(1, 3, 600)
    a.reset = REC().quick
    VISIT(1, 3, 90); VISIT(1, 3, 90)
    a.gone = REC()
    RESULT = ns.Json.Encode(a)`);
  assert.equal(out.learned, 5, '6.4 over twice: bounded');
  assert.deepEqual(out.beside, [out.learned, 0]);
  assert.deepEqual(out.quickOnce, [out.learned, 1]);
  assert.equal(out.reset, 0);
  assert.equal(out.gone, false);
});

test('kept for every character, at most NPC_KEPT NPCs; a stop with no minutes worked out is not timed, the next leg still starts where the character stood', () => {
  const out = json(TOWER + `
    TICK(1)
    local a = {}
    ns.Route.NPC_KEPT = 3
    for i = 1, 4 do ns.Route.NoteNpcVisit("n" .. i, "Npc " .. i, 5, 50); NOW = NOW + 10 end
    local keys = {}
    for k in pairs(ns.db.routeNpc) do keys[#keys + 1] = k end
    table.sort(keys)
    a.keys = keys
    -- No minutes: not timed (no record), but the anchor moved to it.
    X.minutes = nil
    VISIT(1, 2, 420)
    a.untimed = REC()
    a.anchor = { ns.Core:CharData().routeCalib.last.x, ns.Core:CharData().routeCalib.last.y }
    RESULT = ns.Json.Encode(a)`);
  assert.deepEqual(out.keys, ['n2', 'n3', 'n4'], 'the oldest went');
  assert.equal(out.untimed, false);
  assert.deepEqual(out.anchor, [50, 51]);
});
