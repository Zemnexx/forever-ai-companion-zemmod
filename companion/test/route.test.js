// The quest route in the addon (Route.lua, RouteUI.lua), run against a
// stand-in for the game (route-game.js): the stops it builds, what it leaves
// out, the local order, every step checking itself off, skips, out-of-date
// detection, what is kept across a reload, the map waypoint, the view's and
// the tracker's data, and the AI's answer checked again on arrival.
import test from 'node:test';
import assert from 'node:assert/strict';
import { runLua } from './helpers.js';
import { BOOT, ROUTE_FILES, ROUTE_PRELUDE } from './route-game.js';

const lua = (script, globals = {}, before = '') => runLua(before + BOOT + script, globals, ROUTE_FILES, ROUTE_PRELUDE);
const json = (script, globals, before) => JSON.parse(lua(script, globals, before));

test('stops: turn-ins and objectives from the log, pickups from QuestieDB, with places; left out and counted', () => {
  const out = json(`
    local r = PLAN(true)
    local stops = {}
    for id, s in pairs(r.stops) do
      stops[id] = { kind = s.kind, q = s.q, title = s.title, zone = s.zone, map = s.map, x = s.x, y = s.y, wx = s.wx, giver = s.giver, xp = s.xp }
    end
    RESULT = ns.Json.Encode({ stops = stops, excluded = r.excluded, questie = r.questie, order = KINDS(r), source = r.source,
      left = ns.Route:ExcludedText(r) })`);
  assert.deepEqual(Object.keys(out.stops).sort(), ['o850', 'p100', 'p851', 't6571', 't850']);
  // Complete: handed in where the game's waypoint says.
  assert.deepEqual(out.stops.t6571, { kind: 'turnin', q: 6571, title: 'Warsong Supplies', zone: 'Ashenvale', map: 1440, x: 60, y: 50, wx: 2400, xp: 900 });
  // Not complete: the area the game's map gives, and the quest ender QuestieDB knows.
  assert.equal(out.stops.o850.zone, 'The Barrens');
  assert.deepEqual([out.stops.o850.map, out.stops.o850.x, out.stops.o850.y], [1413, 40, 20]);
  assert.deepEqual([out.stops.t850.map, out.stops.t850.x, out.stops.t850.y, out.stops.t850.giver], [1413, 51.5, 30.3, 'Thork']);
  // Available now: at the quest giver, in this zone and in a zone the log points to.
  assert.deepEqual([out.stops.p100.kind, out.stops.p100.giver, out.stops.p100.map], ['pickup', "Kuray'bin", 1440]);
  assert.equal(out.stops.p851.zone, 'The Barrens');
  // A group quest in the log, a dungeon quest to pick up, and two grey ones.
  assert.deepEqual(out.excluded, { group: 1, dungeon: 1, grey: 2 });
  assert.equal(out.left, 'Left out: 1 group, 1 dungeon, 2 grey.');
  assert.equal(out.questie, true);
  assert.equal(out.source, 'local');
  // Local order: the two at Kuray'bin (the turn-in first), a flight for the long leg, then the Barrens.
  assert.equal(out.order, 'turnin:t6571,pickup:p100,fly:1>2,objective:o850,turnin:t850,pickup:p851');
});

test('options bring group, dungeon and grey quests back', () => {
  const out = json(`
    ns.Route:SetOption("group", true)
    ns.Route:SetOption("grey", true)
    local r = PLAN(true)
    local ids = {}
    for id in pairs(r.stops) do ids[#ids + 1] = id end
    table.sort(ids)
    RESULT = ns.Json.Encode({ ids = ids, excluded = r.excluded })`);
  for (const id of ['p130', 'p107', 'o861', 'o870']) assert.ok(out.ids.includes(id), id);
  assert.equal(Object.keys(out.excluded).length, 0, 'nothing left out');
});

test('without QuestieDB: only the quest log, and a turn-in is added once the game shows where it goes', () => {
  const out = json(`
    LibQuestieDB, QuestDB, Questie, QuestieLoader = nil, nil, nil, nil
    local r = PLAN(true)
    local a = { order = KINDS(r), questie = r.questie, source = ns.Route:SourceText(r), diag = ns.Route:Diagnostics().questie }
    -- Kolkar Leaders is done: the game's waypoint now points at its quest ender.
    COMPLETE[850] = true
    NEXT_WAYPOINT[850] = { 1413, 0.515, 0.303 }
    FIRE("QUEST_LOG_UPDATE")
    a.after = KINDS(r)
    a.added = r.steps[#r.steps].added
    RESULT = ns.Json.Encode(a)`);
  assert.equal(out.questie, false);
  assert.equal(out.diag, false);
  assert.match(out.source, /without QuestieDB: only the quests in your log/);
  // No pickups, and no turn-in place for a quest that is not complete yet.
  assert.equal(out.order, 'turnin:t6571,fly:1>2,objective:o850');
  // (The flight before it counts as passed.)
  assert.equal(out.after, 'turnin:t6571,fly:1>2=done,objective:o850=done,turnin:t850');
  assert.equal(out.added, true);
});

test('local order: picked up before the objective, objective before the turn-in, and the way between', () => {
  const out = json(`
    local P = ns.Route.Place
    local function s(id, kind, q, map, x, y) local p = P(map, x, y); p.id, p.kind, p.q = id, kind, q; return p end
    -- The turn-in is nearest and the pickup farthest: the order still goes pickup, objective, turn-in.
    local stops = {
      s("t9", "turnin", 9, 1440, 52, 50), s("o9", "objective", 9, 1440, 60, 60), s("p9", "pickup", 9, 1440, 90, 90),
      s("p5", "pickup", 5, 1413, 50, 50),
    }
    local start = P(1440, 50, 50)
    local a = {}
    local function order(steps)
      local out = {}
      for _, st in ipairs(steps) do out[#out + 1] = st.kind .. ":" .. (st.stop or st.zone or (st.from .. ">" .. st.to)) end
      return table.concat(out, ",")
    end
    -- Without flight points: a travel step when the zone changes.
    a.walk = order(ns.Route.LocalOrder(stops, start, {}))
    -- With flight points near both ends: a flight.
    local flights = ns.Route.KnownFlights(start)
    a.fly = order(ns.Route.LocalOrder(stops, start, flights))
    -- Flights only where they save at least half the walk.
    a.flightIds = {}
    for _, f in ipairs(flights) do a.flightIds[#a.flightIds + 1] = f.id .. "@" .. f.zone .. ":" .. f.map end
    RESULT = ns.Json.Encode(a)`);
  assert.equal(out.walk, 'pickup:p9,objective:o9,turnin:t9,travel:The Barrens,pickup:p5');
  assert.equal(out.fly, 'pickup:p9,objective:o9,turnin:t9,fly:1>2,pickup:p5');
  // Known ones only (Sun Rock Retreat is not), nearest first, on their zone's map (Durotar's
  // isn't in this stand-in, so that one stays on the continent's).
  assert.deepEqual(out.flightIds, ['1@Ashenvale:1440', '2@The Barrens:1413', '3@Durotar:1414']);
});

test('each step checks itself off: pickup, objective, turn-in, flight, out of order, and skip', () => {
  const out = json(`
    local r = PLAN(true)
    local a = {}
    -- Turned in.
    TURN_IN(6571)
    a.turnin = KINDS(r)
    -- Picked up: part of the route, not out of date.
    ACCEPT(100, "Wood for the Front")
    a.pickup = KINDS(r)
    a.pickedUp, a.stale = r.pickedUp, r.stale ~= nil
    -- The flight: landing at Crossroads (the tick checks moving steps every second).
    GO(1413, 0.5, 0.3, "The Barrens", "The Crossroads")
    RUN_FRAMES(70)
    a.fly = KINDS(r)
    -- Out of order: Barrens Errand picked up before Kolkar Leaders is done.
    ACCEPT(851, "Barrens Errand", 24)
    a.outOfOrder = KINDS(r)
    -- The objective done.
    COMPLETE[850] = true
    FIRE("QUEST_LOG_UPDATE")
    a.objective = KINDS(r)
    -- Skipped by hand, then back.
    a.skip = ns.Route:Skip()
    a.skipped = KINDS(r)
    SlashCmdList.FOREVERAICOMPANION("ruta recuperar")
    a.unskipped = KINDS(r)
    SlashCmdList.FOREVERAICOMPANION("route skip")
    a.slashSkip = KINDS(r)
    a.progress = { ns.Route:Progress() }
    a.finished = ns.RouteUI:TrackerData().finished
    RESULT = ns.Json.Encode(a)`);
  assert.equal(out.turnin, 'turnin:t6571=done,pickup:p100,fly:1>2,objective:o850,turnin:t850,pickup:p851');
  assert.equal(out.pickup, 'turnin:t6571=done,pickup:p100=done,fly:1>2,objective:o850,turnin:t850,pickup:p851');
  assert.equal(out.pickedUp, 1);
  assert.equal(out.stale, false);
  assert.equal(out.fly, 'turnin:t6571=done,pickup:p100=done,fly:1>2=done,objective:o850,turnin:t850,pickup:p851');
  assert.equal(out.outOfOrder, 'turnin:t6571=done,pickup:p100=done,fly:1>2=done,objective:o850,turnin:t850,pickup:p851=done');
  assert.equal(out.objective, 'turnin:t6571=done,pickup:p100=done,fly:1>2=done,objective:o850=done,turnin:t850,pickup:p851=done');
  assert.equal(out.skip, true);
  assert.match(out.skipped, /turnin:t850=skipped/);
  assert.match(out.unskipped, /turnin:t850,/);
  assert.match(out.slashSkip, /turnin:t850=skipped/);
  assert.deepEqual(out.progress, [6, 6]);
  assert.equal(out.finished, 'Route complete! Plan again for the next part.');
});

test('travel and hearthstone steps check off on arriving; moving steps before a done step count as passed', () => {
  const out = json(`
    local r = PLAN(true)
    -- An order with a hearthstone and a walk, as an answer could give it.
    r.steps = {
      { kind = "travel", zone = "The Barrens", map = 1413, x = 40, y = 20, n = 1 },
      { kind = "objective", stop = "o850", n = 2 },
      { kind = "hearth", n = 3 },
      { kind = "travel", zone = "Ashenvale", n = 4 },
      { kind = "turnin", stop = "t6571", n = 5 },
    }
    r.hearth = { bind = "Orgrimmar", zone = "Orgrimmar", cooldownMin = 0 }
    local a = {}
    -- Not current yet: being in Ashenvale doesn't tick step 4.
    ns.Route:Check()
    a.start = KINDS(r)
    GO(1413, 0.1, 0.1, "The Barrens")
    a.travel = KINDS(r)
    COMPLETE[850] = true
    FIRE("QUEST_LOG_UPDATE")
    -- Arrived at the inn the hearthstone is bound to.
    GO(1454, 0.5, 0.5, "Orgrimmar", "Orgrimmar")
    a.hearth = KINDS(r)
    -- Step 4 (walk to Ashenvale) is passed when the turn-in after it is done.
    TURN_IN(6571)
    a.passed = KINDS(r)
    RESULT = ns.Json.Encode(a)`);
  assert.equal(out.start, 'travel:The Barrens,objective:o850,hearth:,travel:Ashenvale,turnin:t6571');
  assert.equal(out.travel, 'travel:The Barrens=done,objective:o850,hearth:,travel:Ashenvale,turnin:t6571');
  assert.equal(out.hearth, 'travel:The Barrens=done,objective:o850=done,hearth:=done,travel:Ashenvale,turnin:t6571');
  assert.equal(out.passed, 'travel:The Barrens=done,objective:o850=done,hearth:=done,travel:Ashenvale=done,turnin:t6571=done');
});

test('out of date: a quest picked up that the route does not have, one abandoned, a level gained', () => {
  const out = json(`
    local r = PLAN(true)
    local a = {}
    ACCEPT(999, "Unexpected Errand")
    a.accepted = ns.Route:StaleText(r)
    a.tracker = ns.RouteUI:TrackerData().stale
    r.stale = nil
    -- Abandoned: no turn-in follows within a second.
    ABANDON(850)
    a.waiting = r.stale == nil
    RUN_FRAMES(130)
    a.abandoned = ns.Route:StaleText(r)
    a.gone = KINDS(r)
    r.stale = nil
    -- Turned in is not abandoned.
    TURN_IN(6571)
    RUN_FRAMES(130)
    a.turnedIn = r.stale == nil
    FIRE("PLAYER_LEVEL_UP", 26)
    a.level = ns.Route:StaleText(r)
    -- It never plans again by itself.
    a.source, a.plannedAt = r.source, r.plannedAt == ns.Route:Current().plannedAt
    RESULT = ns.Json.Encode(a)`);
  assert.equal(out.accepted, 'Out of date: you picked up Unexpected Errand, which is not in the route. Plan again to include it.');
  assert.equal(out.tracker, 'out of date');
  assert.equal(out.waiting, true);
  assert.equal(out.abandoned, 'Out of date: you abandoned Kolkar Leaders. Plan again.');
  assert.match(out.gone, /objective:o850=gone,turnin:t850=gone/);
  assert.equal(out.turnedIn, true);
  assert.equal(out.level, 'Out of date: you reached level 26, so more quests may be open. Plan again.');
  assert.equal(out.source, 'local');
});

test('the route is kept per character across a reload, with when it was planned', () => {
  const saved = lua(`
    local r = PLAN(true)
    TURN_IN(6571)
    ns.Route:Skip(2)
    RESULT = SERIALIZE(ForeverAICompanion_DB)`);
  const out = json(`
    local r = ns.Route:Current()
    RESULT = ns.Json.Encode({ order = KINDS(r), plannedAt = r.plannedAt, tracker = ns.RouteUI.tracker and ns.RouteUI.tracker:IsShown() })`,
  { SAVED: saved }, 'ForeverAICompanion_DB = assert(load("return " .. SAVED))()\n');
  assert.equal(out.order, 'turnin:t6571=done,pickup:p100=skipped,fly:1>2,objective:o850,turnin:t850,pickup:p851');
  assert.equal(typeof out.plannedAt, 'number');
  assert.equal(out.tracker, true, 'the tracker comes back after the reload');
});

test('the map waypoint: set for the current step, never over the player\'s own, removable, and an option', () => {
  const out = json(`
    local r = PLAN(true)
    local function wp() return WAYPOINT and (WAYPOINT.uiMapID .. ":" .. WAYPOINT.position.x .. "," .. WAYPOINT.position.y) or "none" end
    local a = { first = wp(), super = SUPER, state = ns.Route.waypointState }
    -- The next step: the route replaces its own waypoint.
    TURN_IN(6571)
    ACCEPT(100, "Wood for the Front")
    a.flight = wp()
    -- The player sets their own: left alone.
    WAYPOINT = { uiMapID = 1440, position = CreateVector2D(0.1, 0.1) }
    RUN_FRAMES(70)
    a.own = wp()
    a.ownState = ns.Route.waypointState
    -- They remove it: the route's comes back.
    WAYPOINT = nil
    RUN_FRAMES(70)
    a.back = wp()
    -- They remove the route's: not set again for this step.
    WAYPOINT = nil
    RUN_FRAMES(70)
    a.removed = wp()
    a.removedState = ns.Route.waypointState
    -- A map that doesn't allow one: none.
    GO(1413, 0.5, 0.3, "The Barrens")
    RUN_FRAMES(70)
    NO_WAYPOINT_MAPS[1413] = true
    ns.Route:UpdateWaypoint()
    a.notAllowed = ns.Route.waypointState
    NO_WAYPOINT_MAPS[1413] = nil
    ns.Route:UpdateWaypoint()
    a.allowed = wp()
    -- The option off: the route's waypoint goes away.
    ns.Route:SetOption("waypoint", false)
    a.off = wp()
    a.offState = ns.Route.waypointState
    RESULT = ns.Json.Encode(a)`);
  assert.equal(out.first, '1440:0.6,0.5');
  assert.equal(out.super, true);
  assert.equal(out.state, 'set');
  // The flight step: the flight master it leaves from (Splintertree Post).
  assert.equal(out.flight, '1440:0.7,0.6');
  assert.equal(out.own, '1440:0.1,0.1');
  assert.equal(out.ownState, "player's own");
  assert.equal(out.back, '1440:0.7,0.6');
  assert.equal(out.removed, 'none');
  assert.equal(out.removedState, 'removed by the player');
  assert.equal(out.notAllowed, 'not on this map');
  assert.equal(out.allowed, '1413:0.4,0.2');
  assert.equal(out.off, 'none');
  assert.equal(out.offState, 'off');
});

test('the Route view and the tracker: what they show, opened from the window and by slash command', () => {
  const out = json(`
    local r = PLAN(true)
    ns.UI:Show()
    -- The window has a Route button; it opens the view in place of the chat.
    ns.UI.routeButton.scripts.OnClick(ns.UI.routeButton)
    local a = { viewShown = ns.RouteUI:IsViewShown(), mainHidden = not ns.UI.main:IsShown() }
    local v = ns.RouteUI:ViewData()
    a.source, a.leftOut, a.progress = v.source, v.leftOut, v.progress
    a.rows = {}
    for _, row in ipairs(v.rows) do a.rows[#a.rows + 1] = { row.marker, row.title, row.place, row.distText, row.state } end
    a.viewTexts = { ns.RouteUI.viewParts.source.text, ns.RouteUI.rows[1].title.text, ns.RouteUI.rows[1].sub.text }
    -- The tracker: the current step and the next four.
    local t = ns.RouteUI:TrackerData()
    a.header, a.trackerRows = t.header, #t.rows
    a.current = ns.RouteUI.trackerParts.current.text
    a.next1 = ns.RouteUI.trackerParts.next[1].text
    -- A step done: it fades out of the tracker.
    TURN_IN(6571)
    a.fading = ns.RouteUI.fading ~= nil and ns.RouteUI.trackerParts.fade.shown
    RUN_FRAMES(80)
    a.faded = ns.RouteUI.fading == nil
    a.currentAfter = ns.RouteUI.trackerParts.current.text
    -- Skip from the tracker.
    ns.RouteUI.trackerParts.skip.scripts.OnClick()
    a.skipped = r.steps[2].state
    -- Hidden, and back by slash command.
    ns.RouteUI.trackerParts.close.scripts.OnClick()
    a.hidden = not ns.RouteUI.tracker:IsShown()
    SlashCmdList.FOREVERAICOMPANION("ruta rastreador")
    a.shownAgain = ns.RouteUI.tracker:IsShown()
    -- Locked: not dragged.
    SlashCmdList.FOREVERAICOMPANION("route lock")
    ns.RouteUI.tracker.scripts.OnDragStart(ns.RouteUI.tracker)
    a.locked = ns.Core:CharData().routeTracker.locked and not rawget(ns.RouteUI.tracker, "dragged")
    -- Back to the chat.
    ns.RouteUI.viewParts.back.scripts.OnClick()
    a.backToChat = not ns.RouteUI:IsViewShown() and ns.UI.main:IsShown()
    SlashCmdList.FOREVERAICOMPANION("route")
    a.slashOpens = ns.RouteUI:IsViewShown()
    RESULT = ns.Json.Encode(a)`);
  assert.equal(out.viewShown, true);
  assert.equal(out.mainHidden, true);
  assert.match(out.source, /^Planned at \d\d:\d\d · local order \(by distance\)$/);
  assert.equal(out.leftOut, 'Left out: 1 group, 1 dungeon, 2 grey.');
  assert.equal(out.progress, '0 of 6 steps done');
  assert.deepEqual(out.rows[0], ['Turn in', 'Warsong Supplies', 'Ashenvale (60, 50)', '400 yd', 'current']);
  assert.deepEqual(out.rows[2], ['Fly', 'Splintertree Post, Ashenvale to Crossroads, The Barrens', 'Ashenvale (70, 60)', '894 yd', 'todo']);
  assert.deepEqual(out.rows[3], ['Do', 'Kolkar Leaders', 'The Barrens (40, 20)', '6812 yd', 'todo']);
  assert.equal(out.viewTexts[1], 'Warsong Supplies');
  assert.equal(out.viewTexts[2], 'Ashenvale (60, 50)');
  assert.equal(out.header, 'Route 0/6');
  assert.equal(out.trackerRows, 5);
  assert.match(out.current, /Turn in\|r Warsong Supplies$/);
  assert.match(out.next1, /Pick up\|r Wood for the Front \(Kuray'bin\)$/);
  assert.equal(out.fading, true);
  assert.equal(out.faded, true);
  assert.match(out.currentAfter, /Wood for the Front/);
  assert.equal(out.skipped, 'skipped');
  assert.equal(out.hidden, true);
  assert.equal(out.shownAgain, true);
  assert.equal(out.locked, true);
  assert.equal(out.backToChat, true);
  assert.equal(out.slashOpens, true);
});

test('Spanish: the view and the tracker in the game\'s language', () => {
  const out = json(`
    local r = PLAN(true)
    local v = ns.RouteUI:ViewData()
    RESULT = ns.Json.Encode({ left = v.leftOut, row = v.rows[1].marker, header = ns.RouteUI:TrackerData().header, dist = v.rows[1].distText })`,
  { LOCALE: 'esES' });
  assert.equal(out.left, 'Fuera de la ruta: 1 de grupo, 1 de mazmorra, 2 grises.');
  assert.equal(out.row, 'Entregar');
  assert.equal(out.header, 'Ruta 0/6');
  assert.equal(out.dist, '400 m');
});

test('the AI\'s answer is checked again in the addon: unknown stops, flights and zones, forgotten stops, order, hearthstone', () => {
  const out = json(`
    local r = PLAN(true)
    r.hearth = { bind = "Orgrimmar", zone = "Orgrimmar", cooldownMin = 0, c = 1, wx = 10000, wy = 6000 }
    local function check(steps, leftOut)
      local s, dropped, kept = ns.Route.CheckAnswer({ steps = steps, leftOut = leftOut }, r)
      local order = {}
      for _, st in ipairs(s) do order[#order + 1] = st.kind .. ":" .. (st.stop or st.zone or (st.from and (st.from .. ">" .. st.to)) or "") .. (st.added and "+" or "") end
      return { order = table.concat(order, ","), dropped = dropped, kept = kept }
    end
    local a = {}
    a.mixed = check({
      { kind = "turnin", stop = "t850", why = "Hand it in |cffff0000now|r" },
      { kind = "objective", stop = "o850" },
      { kind = "pickup", stop = "p404" },
      { kind = "pickup", stop = "o850" },
      { kind = "fly", from = 1, to = 4 },
      { kind = "fly", from = 2, to = 2 },
      { kind = "travel", zone = "Atlantis" },
      { kind = "travel", zone = "the barrens" },
      { kind = "teleport" },
    }, { { stop = "p851", why = "Too far for this hour" } })
    a.why = ns.Route.CheckAnswer({ steps = { { kind = "turnin", stop = "t6571", why = "Hand it in |cffff0000now|r" } } }, r)[1].why
    -- The hearthstone: kept for a long skip with quest work at the bind point.
    r.stops.p50 = { id = "p50", kind = "pickup", q = 50, title = "Orgrimmar Errand", zone = "Orgrimmar", map = 1454, x = 50, y = 50, c = 1, wx = 10000, wy = 6000 }
    r.localOrder[#r.localOrder + 1] = "p50"
    a.hearthOk = check({ { kind = "objective", stop = "o850" }, { kind = "hearth" }, { kind = "pickup", stop = "p50" } }).order
    -- Not ready.
    r.hearth.cooldownMin = 30
    a.notReady = check({ { kind = "objective", stop = "o850" }, { kind = "hearth" }, { kind = "pickup", stop = "p50" } }).dropped
    r.hearth.cooldownMin = 0
    -- Only turn-ins after it at the bind point.
    r.stops.p50.kind = "turnin"
    a.turnins = check({ { kind = "objective", stop = "o850" }, { kind = "hearth" }, { kind = "turnin", stop = "p50" } }).dropped
    r.stops.p50.kind = "pickup"
    -- Not a long skip: from the bind zone itself.
    r.stops.o850.zone = "Orgrimmar"
    a.short = check({ { kind = "objective", stop = "o850" }, { kind = "hearth" }, { kind = "pickup", stop = "p50" } }).dropped
    RESULT = ns.Json.Encode(a)`);
  // Unknown ids dropped, the forgotten ones added (marked), the AI's left-out kept with its reason, the order repaired.
  assert.equal(out.mixed.order, 'objective:o850,turnin:t850,travel:The Barrens,turnin:t6571+,pickup:p100+');
  assert.deepEqual(out.mixed.dropped, {
    'unknown stop': 1, duplicate: 1, 'unknown flight point': 1, 'same flight point': 1, 'unknown zone': 1, 'unknown kind': 1, 'order repaired': 1,
  });
  assert.deepEqual(out.mixed.kept, [{ stop: 'p851', why: 'Too far for this hour' }]);
  assert.equal(out.why, 'Hand it in cffff0000nowr');
  assert.match(out.hearthOk, /objective:o850,hearth:,pickup:p50/);
  assert.equal(out.notReady['hearthstone not ready'], 1);
  assert.equal(out.turnins['only turn-ins at the bind point'], 1);
  assert.equal(out.short['not a long skip'], 1);
});

test('diagnostics: /ia datos and /ia status say what the route is doing', () => {
  const out = json(`
    local before = ns.Collect:Snapshot().routeDiagnostics
    local r = PLAN(true)
    r.dropped = { ["unknown stop"] = 2 }
    local snap = ns.Collect:Snapshot()
    RESULT = ns.Json.Encode({ before = before, after = snap.routeDiagnostics, status = ns.Live:Status(),
      sent = ns.Core:BuildFrame({ id = "x" }, function() end, 999999) ~= nil and ns.Collect:Gather().routeDiagnostics == nil })`);
  assert.equal(out.before.plan, 'none');
  assert.equal(out.before.questie, true);
  assert.deepEqual(out.after.stops, { turnin: 2, objective: 1, pickup: 2, unplaced: 0 });
  assert.deepEqual(out.after.excluded, { group: 1, dungeon: 1, grey: 2 });
  assert.equal(out.after.plan.source, 'local');
  assert.equal(out.after.plan.steps, 6);
  assert.deepEqual(out.after.plan.dropped, { 'unknown stop': 2 });
  assert.equal(out.after.waypoint, 'set');
  assert.match(out.status, / · route: 2 pickups, 1 objectives, 2 turn-ins, local order, 0\/6 done, 2 dropped by the checks, QuestieDB yes, waypoint set/);
  assert.equal(out.sent, true, 'never sent with a question');
});

test('QuestieDB still building its index right after login: the route says so instead of "without QuestieDB"', () => {
  const out = JSON.parse(runLua(`
    START()
    local r = PLAN(true)
    RESULT = ns.Json.Encode({ questie = r.questie, text = ns.Route:SourceText(r), order = KINDS(r) })`, {}, ROUTE_FILES, ROUTE_PRELUDE));
  assert.equal(out.questie, false);
  assert.match(out.text, /QuestieDB was still loading, so only the quests in your log: plan again in a moment/);
  assert.equal(out.order, 'turnin:t6571,travel:The Barrens,objective:o850');
});
