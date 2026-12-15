// What a plan keeps from when it was made, read again (Route.lua:
// Route.Refresh at each re-sort, Route:BindChanged at HEARTHSTONE_BOUND,
// Route.Relevel at a level-up): the hearthstone (a bind moved mid-route:
// the hearth step goes to the new one), the rested pool, the floor, each
// stop's levels above the character. The stand-in's world (route-game.js):
// at Splintertree Post, the hearthstone bound at Orgrimmar's inn.
import test from 'node:test';
import assert from 'node:assert/strict';
import { runLua } from './helpers.js';
import { BOOT, ROUTE_FILES, ROUTE_PRELUDE } from './route-game.js';

const lua = (script, globals = {}, before = '') => runLua(before + BOOT + script, globals, ROUTE_FILES, ROUTE_PRELUDE);
const json = (script, globals, before) => JSON.parse(lua(script, globals, before));

test('the hearthstone bound elsewhere mid-route: the plan\'s hearthstone follows, a hearth step still to do goes to the new bind and the rest is ordered again; a re-sort reads it too', () => {
  const en = json(`
    GIVE_WORK()
    local r = PLAN(true)
    local a = { before = r.hearth and r.hearth.bind or false }
    -- A hearth step still to do (as a long skip would have it).
    table.insert(r.steps, { kind = "hearth", n = #r.steps + 1 })
    -- Bound at the Crossroads' inn.
    GO(1413, 0.515, 0.303, "The Barrens", "The Crossroads")
    BIND = "The Crossroads"
    FIRE("HEARTHSTONE_BOUND")
    a.after = { r.hearth.bind, r.hearth.zone, r.hearth.x, r.hearth.y }
    a.trigger = r.resorted and r.resorted.trigger or false
    -- Bound again, no event seen (a reload): the next re-sort reads it.
    BIND = "Orgrimmar"
    ns.Route:Resort("test")
    a.resort = r.hearth.bind
    -- The hearth step's row names the bind in use.
    table.insert(r.steps, { kind = "hearth", n = #r.steps + 1 })
    a.row = ns.Route:Row(r.steps[#r.steps], r, ns.Route.Here(), nil, #r.steps).title
    RESULT = ns.Json.Encode(a)`);
  assert.equal(en.before, 'Orgrimmar');
  assert.deepEqual(en.after, ['The Crossroads', 'The Barrens', 51.5, 30.3]);
  assert.equal(en.trigger, 'hearth');
  assert.equal(en.resort, 'Orgrimmar');
  assert.match(en.row, /Orgrimmar/);
});

test('each re-sort reads the rested pool and the floor again; a level gained sets each stop\'s levels above the character again', () => {
  const out = json(`
    GIVE_WORK()
    FLOOR_ON()
    local r = PLAN(true)
    local a = { rested = r.rested or false, floor = r.floor }
    GetXPExhaustion = function() return 40000 end
    ns.Route:Resort("test")
    a.restedAfter = r.rested
    a.floorAfter = r.floor
    a.floorWant = math.floor(ns.Route.Floor(25, ns.Route.Calibration().work, 40000) * 10 + 0.5) / 10
    -- Old Errand (12) and Kolkar Leaders (25) at level 25, then 26.
    a.rel = { r.stops.o850 and r.stops.o850.rel or false }
    LEVEL = 26
    FIRE("PLAYER_LEVEL_UP", 26)
    a.relAfter = { r.stops.o850 and r.stops.o850.rel or false, r.relLevel }
    RESULT = ns.Json.Encode(a)`);
  assert.equal(out.rested, false);
  assert.equal(out.restedAfter, 40000);
  assert.ok(out.floorAfter > out.floor, `${out.floorAfter} against ${out.floor}`);
  assert.equal(out.floorAfter, out.floorWant);
  assert.deepEqual(out.rel, [0]);
  assert.deepEqual(out.relAfter, [-1, 26]);
});
