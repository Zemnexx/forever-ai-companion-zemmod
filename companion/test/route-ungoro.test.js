// From the owner's report out of 1.26.0 ("it really wants me to go to
// Burning Steppes, despite being in Un'Goro Crater"): the waypoint set again
// and again until the C stack ran out (Route:SetWaypoint and the game's
// USER_WAYPOINT_UPDATED), complete repeats of repeatable quests counted at
// an estimate though the game gives them no experience (Route.RewardXp), and
// profession quests whose log header ("Blacksmithing") became a zone. Each
// zone map is 4000 yd across: one map unit is 40 yd.
import test from 'node:test';
import assert from 'node:assert/strict';
import { runLua } from './helpers.js';
import { BOOT, ROUTE_FILES, ROUTE_PRELUDE } from './route-game.js';

const lua = (script, globals = {}, before = '') => runLua(before + BOOT + script, globals, ROUTE_FILES, ROUTE_PRELUDE);
const json = (script, globals, before) => JSON.parse(lua(script, globals, before));

// The game replacing its waypoint: the old one goes first, and it says so at
// once (USER_WAYPOINT_UPDATED, from inside C_Map.SetUserWaypoint), then the
// new one, and it says so again. GUARD_OFF: the route's guard undone at each
// call, to see the cycle it stops.
const SETS_AT_ONCE = `
  WAYPOINTS_SET = 0
  C_Map.SetUserWaypoint = function(point)
    if GUARD_OFF then ns.Route.settingWaypoint = nil end
    WAYPOINT = nil
    FIRE("USER_WAYPOINT_UPDATED")
    WAYPOINT = point
    WAYPOINTS_SET = WAYPOINTS_SET + 1
    FIRE("USER_WAYPOINT_UPDATED")
  end
`;

test('the waypoint: the game telling of its change while it sets one no longer makes the route set it again and again; an error caught says what was running', () => {
  const run = (guardOff) => json(`
    local r = PLAN(true)
    ${SETS_AT_ONCE}
    GUARD_OFF = ${guardOff}
    -- After a reload: no waypoint in the game, none remembered; the game's event starts it.
    WAYPOINT, r.waypoint, ns.Route.seenOwn = nil, nil, nil
    ns.Route.lastError, ns.Route.lastErrorWhile = nil, nil
    FIRE("USER_WAYPOINT_UPDATED")
    local d = ns.Route:Diagnostics()
    local a = { set = WAYPOINTS_SET, state = ns.Route.waypointState, mine = r.waypoint ~= nil, err = d.lastError or false,
      during = d.lastErrorWhile or false }
    if not ${guardOff} then
      -- The next step: set at most once more, no error.
      ns.Route:Skip()
      a.afterSkip = { WAYPOINTS_SET, ns.Route.lastError or false }
      -- The player moves the waypoint while a step's place is broken: the error and what was running.
      local target = ns.Route.WaypointTarget
      ns.Route.WaypointTarget = function() error("broken place") end
      WAYPOINT = { uiMapID = 1440, position = CreateVector2D(0.1, 0.1) }
      FIRE("USER_WAYPOINT_UPDATED")
      ns.Route.WaypointTarget = target
      d = ns.Route:Diagnostics()
      a.broken = { d.lastError or false, d.lastErrorWhile or false }
    end
    RESULT = ns.Json.Encode(a)`);
  const fixed = run(false);
  assert.equal(fixed.set, 1, 'set once');
  assert.equal(fixed.state, 'set');
  assert.equal(fixed.mine, true);
  assert.equal(fixed.err, false);
  assert.ok(fixed.afterSkip[0] <= 2, String(fixed.afterSkip[0]));
  assert.equal(fixed.afterSkip[1], false);
  assert.match(fixed.broken[0], /broken place/);
  assert.equal(fixed.broken[1], 'event USER_WAYPOINT_UPDATED > UpdateWaypoint');
  // Without the guard: the cycle the owner's game ran into, until the C stack ran out.
  const cycle = run(true);
  assert.ok(cycle.set > 20, String(cycle.set));
  assert.match(cycle.err, /stack overflow/);
  assert.match(cycle.during, /^event USER_WAYPOINT_UPDATED > UpdateWaypoint > SetWaypoint > event USER_WAYPOINT_UPDATED > UpdateWaypoint > SetWaypoint > .* > \.\.\. > .* \(\d+ deep\)$/);
});

// Level 51 in the Barrens, 570 yd from the Ratchet dock; Stranglethorn Vale
// across the sea (the Blasted Lands of the owner's data). The five Bloodmage
// quests, repeatable in QuestieDB (specialFlags 1), in the log with their
// objectives and hand-in there: 2582 and 2586 complete and done before (the
// game gives them no experience), 2583, 2601 and 2603 never done (4,700).
// Four quests here, at the character's level.
const SEA = `
  for k in pairs(QUESTS) do QUESTS[k] = nil end
  LOG, COMPLETE, NEXT_WAYPOINT, UIMAP, ONMAP, OBJECTIVES = {}, {}, {}, {}, {}, {}
  LEVEL = 51
  MAPS[1411] = { name = "Durotar", mapType = 3, parentMapID = 1414, ox = 8000, oy = 8000 }
  MAPS[1434] = { name = "Stranglethorn Vale", mapType = 3, parentMapID = 1415, ox = 0, oy = 16000, c = 0 }
  MAPS[1420] = { name = "Tirisfal Glades", mapType = 3, parentMapID = 1415, ox = -4000, oy = -8000, c = 0 }
  AREAS[14], AREAS[33], AREAS[85] = "Durotar", "Stranglethorn Vale", "Tirisfal Glades"
  AREA_OF[1411], AREA_OF[1434], AREA_OF[1420] = 14, 33, 85
  MAP, POS, ZONE, SUBZONE = 1413, { 0.55, 0.5 }, "The Barrens", ""
  XP_OF = {}
  GetQuestLogRewardXP = function(id) return XP_OF[id] or 4900 end
  for i = 1, 4 do
    NPCS[40000 + i] = { name = "Giver " .. i, friendlyToFaction = "H", spawns = { [17] = { { 50 + i, 50 } } } }
    NPCS[50000 + i] = { name = "Beast " .. i, spawns = { [17] = { { 53 + i, 50 } } } }
    QUESTS[3000 + i] = QUEST_ROW("Barrens Job " .. i, 17, 51, 40000 + i, { objectives = { { { 50000 + i } } }, finishedBy = { { 40000 + i } } })
  end
  function BLOODMAGE(all)
    local quests = { { 2582, "Rage of Ages", true }, { 2586, "Salt of the Scorpok", true } }
    if all then
      for _, e in ipairs({ { 2583, "A Boar's Vitality" }, { 2601, "The Basilisk's Bite" }, { 2603, "Vulture's Vigor" } }) do quests[#quests + 1] = e end
    end
    for i, e in ipairs(quests) do
      ADD_QUEST(e[1], e[2], 1434, 0.30 + i * 0.01, 0.31, e[3] or false, 52)
      QUESTS[e[1]].specialFlags = 1
      XP_OF[e[1]] = e[3] and 0 or 4700
    end
  end
  function IN_PLAN(r, q) return (r.stops["p" .. q] or r.stops["o" .. q] or r.stops["t" .. q]) ~= nil end
  function COUNT(r, kind) local n = 0 for _, st in ipairs(r.steps) do if st.kind == kind then n = n + 1 end end return n end
`;

test('the owner\'s Bloodmage quests: the complete repeats count 0 experience and pull no crossing; the first times are planned, the repeats are not handed in by them (no experience)', () => {
  const run = (all) => json(`
    -- (First times planned: the option "Skip repeatable quests" off.)
    ns.Route:SetOption("repeatables", false)
    BLOODMAGE(${all})
    local r = PLAN(true)
    local d = ns.Route:Diagnostics()
    local a = { cross = COUNT(r, "cross"), repeats = { IN_PLAN(r, 2582), IN_PLAN(r, 2586) }, firsts = {}, worth = d.plan.worth, line = d.repeatable,
      excluded = r.excluded }
    for _, q in ipairs({ 2583, 2601, 2603 }) do a.firsts[#a.firsts + 1] = r.stops["o" .. q] ~= nil and r.stops["t" .. q] ~= nil end
    local t = r.stops.t2582
    a.t2582 = t and { t.xp, t.xpEst or false, t.value or 0 } or false
    for _, z in ipairs(r.outlook) do if z.name == "Stranglethorn Vale" then a.stv = z.xp end end
    -- The time model's own numbers for the two complete repeats, wherever they are.
    local built = ns.Route:Build()
    for _, s in ipairs(built.stops) do if s.id == "t2586" then a.built = { s.xp, s.xpEst or false } end end
    RESULT = ns.Json.Encode(a)`, {}, SEA);
  const repeats = run(false);
  assert.equal(repeats.cross, 0, 'two hand-ins worth nothing across the sea: no crossing');
  assert.deepEqual(repeats.repeats, [false, false]);
  assert.deepEqual(repeats.built, [0, false], '0 experience, not an estimate');
  assert.ok(!repeats.worth.some((l) => /^t258[26] /.test(l)), repeats.worth.join('\n'));
  assert.match(repeats.line, /^option off \(first times planned\); 2 found: 2582 repeat \(questiedb\), 2586 repeat \(questiedb\); 0 seen at quest givers$/);
  const all = run(true);
  assert.equal(all.cross, 1, 'the first times are worth the crossing');
  assert.deepEqual(all.firsts, [true, true, true]);
  // (A complete quest handed in close to a stop kept comes in only with experience: NEAR_TURNIN's rule.)
  assert.deepEqual(all.repeats, [false, false], 'worth nothing: not handed in by the first times\' stops');
  assert.equal(all.t2582, false);
  assert.equal(all.stv, 3 * 4700, 'Zones ahead counts the first times\' experience only');
  assert.equal(all.excluded.repeat, undefined, 'complete: handed in, not left out');
  assert.match(all.line, /^option off \(first times planned\); 5 found: 2582 repeat \(questiedb\), 2586 repeat \(questiedb\), 2583 first time \(questiedb\), 2601 first time \(questiedb\), 2603 first time \(questiedb\); 0 seen at quest givers$/);
});

test('the game\'s 0 experience is 0 below the level cap; at the cap, where every quest says 0, the estimate stays', () => {
  const out = json(`
    GetMaxPlayerLevel = function() return 60 end
    GetQuestLogRewardXP = function() return 0 end
    local a = { below = ns.Route.RewardXp(850) }
    LEVEL = 60
    a.cap = ns.Route.RewardXp(850) or false
    RESULT = ns.Json.Encode(a)`);
  assert.deepEqual(out, { below: 0, cap: false });
});

// Level 48 in Tanaris with Blacksmithing 216. In the log under "Blacksmithing"
// (no map of the game's): 2773 The Mithril Kid (needs Blacksmithing 200,
// items to make: no map point); 2772 The World At Your Feet, complete, its
// hand-in placed by the game (Gadgetzan); 2771 A Good Head On Your
// Shoulders, complete, no hand-in place known; 2761 Smelt On Smelt Off,
// creatures to kill (not crafting: planned). Under "Paladin" (a class's
// header): 1661 The Tome of the Lost, no map point. A quest of Tanaris.
const SMITH = `
  for k in pairs(QUESTS) do QUESTS[k] = nil end
  LOG, COMPLETE, NEXT_WAYPOINT, UIMAP, ONMAP, OBJECTIVES = {}, {}, {}, {}, {}, {}
  LEVEL = 48
  MAP, POS, ZONE, SUBZONE = 1446, { 0.5, 0.35 }, "Tanaris", "Gadgetzan"
  -- (The game names the skill in its own language.)
  SKILLS = { { skillName = "Professions", isHeader = true },
    { skillName = LOCALE == "esES" and "Herrería" or "Blacksmithing", skillRank = 216, skillMaxRank = 300 } }
  C_SkillInfo = { GetNumSkillLines = function() return #SKILLS end, GetSkillLineInfo = function(i) return SKILLS[i] end }
  ADD_QUEST(500, "Gadgetzan Errand", 1446, 0.52, 0.36, false, 48)
  NPCS[8100] = { name = "Trenton Lighthammer", friendlyToFaction = "H", spawns = { [440] = { { 51, 28 } } } }
  NPCS[8101] = { name = "Mithril Beast", spawns = { [440] = { { 60, 60 } } } }
  local function smith(id, title, complete, extra)
    LOG[#LOG + 1] = { header = "Blacksmithing" }
    LOG[#LOG + 1] = { id = id, title = title, level = 45 }
    local row = QUEST_ROW(title, 440, 45, 8100, { requiredSkill = { 164, 200 } })
    for k, v in pairs(extra or {}) do row[k] = v end
    QUESTS[id] = row
    if complete then COMPLETE[id] = true end
  end
  smith(2773, "The Mithril Kid", false, { objectives = { nil, nil, { { 7930 } } }, finishedBy = { { 8100 } } })
  smith(2772, "The World At Your Feet", true, { objectives = { nil, nil, { { 7931 } } } })
  NEXT_WAYPOINT[2772] = { 1446, 0.51, 0.28 }
  smith(2771, "A Good Head On Your Shoulders", true, { objectives = { nil, nil, { { 7932 } } } })
  smith(2761, "Smelt On Smelt Off", false, { objectives = { { { 8101 } } }, finishedBy = { { 8100 } } })
  ITEMS[7930], ITEMS[7931], ITEMS[7932] = { name = "Mithril Coif" }, { name = "Mithril Boots" }, { name = "Mithril Helm" }
  LOG[#LOG + 1] = { header = "Paladin" }
  LOG[#LOG + 1] = { id = 1661, title = "The Tome of the Lost", level = 40 }
  QUESTS[1661] = QUEST_ROW("The Tome of the Lost", -141, 40, 8100)
  function STOPS(r) local out = {} for id in pairs(r.stops) do out[#out + 1] = id end table.sort(out) return table.concat(out, ",") end
`;

test('a profession quest whose items you make or gather: its work never planned, its hand-in once complete and placed; a name that is no map is no zone', () => {
  const run = (locale) => json(`
    local r = PLAN(true)
    local d = ns.Route:Diagnostics()
    local zones = {}
    for _, z in ipairs(r.outlook) do zones[#zones + 1] = z.name end
    local travel = {}
    for _, st in ipairs(r.steps) do if st.kind == "travel" then travel[#travel + 1] = tostring(st.zone) end end
    RESULT = ns.Json.Encode({ stops = STOPS(r), skipped = d.professionSkipped or false, path = d.zonePath or false, zones = zones, travel = travel,
      left = ns.Route:ProfessionLeftText(r) or false, profession = r.excluded.profession or 0,
      waiting = d.waitingForPlace or false, noPlace = r.excluded.noPlace or 0,
      tome = { r.stops.o1661 and r.stops.o1661.zone or false, r.stops.o1661 ~= nil } })`, { LOCALE: locale }, SMITH);
  const en = run('enUS');
  assert.ok(!/o2773|t2773/.test(en.stops), en.stops);
  assert.ok(/t2772/.test(en.stops), 'complete, its hand-in placed: handed in');
  assert.ok(!/t2771/.test(en.stops), 'complete, no place for its hand-in: not planned');
  assert.ok(/o2761/.test(en.stops), 'creatures to kill: not crafting, planned as before');
  assert.deepEqual(en.tome, [false, false], 'a class\'s header is no zone: with no place either, no stop until the game places it');
  assert.equal(en.waiting, '1661 The Tome of the Lost');
  assert.equal(en.noPlace, 1);
  assert.equal(en.profession, 2);
  assert.deepEqual(en.skipped, [
    '2773 The Mithril Kid is a Blacksmithing quest: you make or gather its items, the route does not plan that; it plans the hand-in once the quest is complete',
    '2771 A Good Head On Your Shoulders is a complete Blacksmithing quest: the route does not know where it is handed in',
  ]);
  assert.ok(!en.zones.some((z) => /Blacksmithing|Paladin/.test(z)), en.zones.join());
  assert.ok(!en.travel.some((z) => /Blacksmithing|Paladin/.test(z)), en.travel.join());
  assert.ok(!/Blacksmithing|Paladin/.test(String(en.path)), String(en.path));
  const es = run('esES');
  assert.equal(es.left, 'Misiones de profesión fuera de la ruta: The Mithril Kid es una misión de Herrería: sus objetos los fabricas o recoges tú, '
    + 'la ruta no planea eso; planea la entrega cuando la misión esté completa; A Good Head On Your Shoulders es una misión de Herrería completa: '
    + 'la ruta no sabe dónde se entrega.');
});
