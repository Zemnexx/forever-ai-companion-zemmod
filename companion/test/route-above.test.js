// A quest in the log above the level limit (Route.lua, route.js): by
// Route.LATER_LEVELS at most, its work is
// planned only on the way ("above", Route.Select's on-the-way pass): every
// place of it still to do in the same zone as, and within ON_WAY_YARDS of,
// the character or an objective the plan does for another quest, and worth
// the plan's experience per minute, its work counting its difficulty.
// Farther above it is left out; a quest to pick up above the limit is never
// picked up (the owner's rule: the level limit always applies). Each zone
// map is 4000 yd across: one map unit is 40 yd.
import test from 'node:test';
import assert from 'node:assert/strict';
import { runLua } from './helpers.js';
import { buildRouteSystem } from '../src/route.js';
import { BOOT, ROUTE_FILES, ROUTE_PRELUDE } from './route-game.js';

const lua = (script, globals = {}, before = '') => runLua(before + BOOT + script, globals, ROUTE_FILES, ROUTE_PRELUDE);
const json = (script, globals, before) => JSON.parse(lua(script, globals, before));

// The owner's case, on Ashenvale's map: level 51, the limit at +1. In the
// log: Alien Ecology (3883, level 52) with its objective at (36, 66);
// Expedition Salvation (3881, level 53, +2) with its objective still to do
// at (38.4, 66.1), 336 yd from the character at (30, 66) and 96 yd from
// Alien Ecology's, handed in at (39, 67). Three quests of the log at
// (80, 20), 2,700 yd off. far: Expedition Salvation's place 2,000 yd away
// instead; level: its level; hub: both handed in at a hub 2,200 yd north
// (45, 10), as at Marshal's Refuge ("alone": Expedition Salvation's only).
const UNGORO = (far, level, hub) => `
  for k in pairs(QUESTS) do QUESTS[k] = nil end
  LOG, COMPLETE, NEXT_WAYPOINT, UIMAP, ONMAP, OBJECTIVES = {}, {}, {}, {}, {}, {}
  LEVEL = 51
  MAP, POS, ZONE, SUBZONE = 1440, { 0.30, 0.66 }, "Ashenvale", ""
  XP_OF = { [3883] = 4000, [3881] = 4700 }
  GetQuestLogRewardXP = function(id) return XP_OF[id] or 900 end
  ADD_QUEST(3883, "Alien Ecology", 1440, 0.36, 0.66, false, 52)
  local y = ${far ? '0.161' : '0.661'}
  ADD_QUEST(3881, "Expedition Salvation", 1440, 0.384, y, false, ${level || 53})
  NPCS[9000 + 3881].spawns = { [331] = { { 39, y * 100 + 1 } } }
  ${hub ? 'NPCS[9000 + 3881].spawns = { [331] = { { 45.5, 10 } } }' : ''}
  ${hub === true ? 'NPCS[9000 + 3883].spawns = { [331] = { { 45, 10 } } }' : ''}
  for i = 1, 3 do ADD_QUEST(3900 + i, "Far Errand " .. i, 1440, 0.80 + i * 0.01, 0.20, false, 51) end
`;

test('the owner\'s case: a +2 quest in the log next to an objective the plan does, with the limit at +1, is planned; the same 2,000 yd away is not', () => {
  const run = (far, locale = 'enUS') => json(`
    ns.Route:SetOption("levelCap", 1)
    local r = PLAN(true)
    local d = ns.Route:Diagnostics()
    local a = { o = r.stops.o3881 ~= nil, t = r.stops.t3881 ~= nil, ae = r.stops.o3883 ~= nil, way = r.stops.o3881 and r.stops.o3881.onWay or false,
      minutes = r.stops.o3881 and r.stops.o3881.minutes or false, line = d.onWay or false, excluded = r.excluded,
      why = ns.Route:RouteReason(r, 3881, 2) or false }
    for i, st in ipairs(r.steps) do if st.stop == "o3881" then a.details = ns.Route:DetailsText(i) end end
    local payload = ns.Route:Payload(r)
    for _, s in ipairs(payload.stops) do if s.id == "o3881" then a.sent = s.onWay end end
    RESULT = ns.Json.Encode(a)`, { LOCALE: locale }, UNGORO(far));
  const near = run(false);
  assert.equal(near.ae, true);
  assert.equal(near.o, true, 'its objective 96 yd from Alien Ecology\'s, 336 yd from the character: on the way');
  assert.equal(near.t, true, 'its hand-in too');
  assert.equal(near.way, 'above');
  assert.equal(near.sent, 'above');
  assert.equal(near.minutes, 1.7, 'its work counts its difficulty: 1 minute (no target known) x 1.7 at +2');
  assert.match(near.line, /above: taken 1 \(3881\); near but not worth it: 0; not near: 0/);
  assert.match(near.details, /Above your level limit \(\+2, limit \+1\): taken because it is right where you are or next to your other objectives\./);
  const es = run(false, 'esES');
  assert.match(es.details, /Por encima de tu límite de nivel \(\+2, límite \+1\): tomada porque está justo donde estás o junto a tus otros objetivos\./);
  const away = run(true);
  assert.equal(away.o, false, '2,000 yd from the plan: not on the way');
  assert.equal(away.t, false);
  assert.equal(away.excluded.hard, 1, 'counted too hard, as before');
  assert.equal(away.why, 'above your level limit (+2, limit +1): only planned when right where you are or next to your other objectives');
  assert.match(away.line, /above: taken 0; near but not worth it: 0; not near: 1 \(3881\)/);
});

test('an above quest\'s hand-in may be at the hub the plan goes to anyway (any stop of the plan anchors it); far from every stop, it is not', () => {
  const run = (hub) => json(`
    ns.Route:SetOption("levelCap", 1)
    local r = PLAN(true)
    local t = r.stops.t3883
    RESULT = ns.Json.Encode({ o = r.stops.o3881 ~= nil, t = r.stops.t3881 ~= nil, aeHub = t and t.y == 10 or false })`, {}, UNGORO(false, 53, hub));
  const hub = run(true);
  assert.equal(hub.aeHub, true, 'Alien Ecology is handed in at the hub');
  assert.deepEqual([hub.o, hub.t], [true, true], 'its work right there, its hand-in by Alien Ecology\'s: taken');
  const alone = run('alone');
  assert.deepEqual([alone.o, alone.t], [false, false], 'its hand-in 2,200 yd from every stop of the plan: not on the way');
});

test('a quest in the log past LATER_LEVELS (+5) is never taken; a complete one above the limit is handed in', () => {
  const out = json(`
    ns.Route:SetOption("levelCap", 1)
    ADD_QUEST(3890, "Done Above", 1440, 0.31, 0.66, true, 55)
    local r = PLAN(true)
    RESULT = ns.Json.Encode({ o = r.stops.o3881 ~= nil, hard = r.excluded.hard or 0, done = r.stops.t3890 ~= nil })`, {}, UNGORO(false, 56));
  assert.equal(out.o, false, '+5: too hard, whatever is next to it');
  assert.equal(out.hard, 1);
  assert.equal(out.done, true);
});

test('a quest to pick up above the limit is never picked up, even with its giver and its work right by an objective of the plan: too hard, with why', () => {
  const out = json(`
    ns.Route:SetOption("levelCap", 1)
    local r = PLAN(true)
    local nearby = ns.Route:Diagnostics().nearbyLeftOut or {}
    RESULT = ns.Json.Encode({ p = r.stops.p3885 ~= nil, o = r.stops.o3885 ~= nil, t = r.stops.t3885 ~= nil, hard = r.excluded.hard or 0,
      why = ns.Route:RouteReason(r, 3885, 2) or false, nearby = nearby[1] or false })`, {},
  UNGORO(false) + `
    -- (Read into QuestHelp's index at the start.)
    NPCS[47000] = { name = "Spraggle", friendlyToFaction = "H", spawns = { [331] = { { 31, 66 } } } }
    NPCS[47001] = { name = "Research Beast", spawns = { [331] = { { 36.5, 66 } } } }
    QUESTS[3885] = QUEST_ROW("Roll the Bones", 331, 53, 47000, { objectives = { { { 47001 } } }, finishedBy = { { 47000 } } })
    QUESTS[3885].requiredLevel = 48
  `);
  assert.deepEqual([out.p, out.o, out.t], [false, false, false], 'its giver 40 yd away and its work 20 yd from Alien Ecology\'s: still not');
  assert.equal(out.hard, 1);
  assert.equal(out.why, 'level limit (+2, limit +1): from level 52');
  assert.equal(out.nearby, 'p3885 Roll the Bones: level limit (+2, limit +1): from level 52');
});

test('the reasons in both languages; the AI is told what "above" means', () => {
  const out = json(`
    RESULT = ns.Json.Encode({ ns.Route.AboveReason(2, 1, ns.Locales.en), ns.Route.AboveReason(3, 1, ns.Locales.es) })`);
  assert.deepEqual(out, ['above your level limit (+2, limit +1): only planned when right where you are or next to your other objectives',
    'por encima de tu límite de nivel (+3, límite +1): solo se planea cuando está justo donde estás o junto a tus otros objetivos']);
  const sys = buildRouteSystem('en');
  assert.match(sys, /"above" \(a quest in the log above the player's level limit, taken only because it is right there\)/);
  assert.match(sys, /harder ones are not sent, except a quest in the log with "onWay": "above"/);
  assert.match(sys, /A quest with "onWay" is in the route only because its places are close to other stops: do its stops next to those stops, and never make a detour for it/);
});
