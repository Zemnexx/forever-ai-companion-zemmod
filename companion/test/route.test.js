// The quest route in the addon (Route.lua, RouteUI.lua), run against a
// stand-in for the game (route-game.js): the stops it builds, what it leaves
// out, the local order, every step checking itself off, skips, what the
// player does after the plan (a quest picked up or abandoned, a level
// gained), what is kept across a reload, the map waypoint, the view's and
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
  assert.deepEqual(Object.keys(out.stops).sort(), ['o850', 'p100', 'p851', 't100', 't6571', 't850', 't851']);
  // Complete: handed in where the game's waypoint says.
  assert.deepEqual(out.stops.t6571, { kind: 'turnin', q: 6571, title: 'Warsong Supplies', zone: 'Ashenvale', map: 1440, x: 60, y: 50, wx: 2400, xp: 900, giver: "Kuray'bin" });
  // Not complete: the area the game's map gives, and the quest ender QuestieDB knows.
  assert.equal(out.stops.o850.zone, 'The Barrens');
  assert.deepEqual([out.stops.o850.map, out.stops.o850.x, out.stops.o850.y], [1413, 40, 20]);
  assert.deepEqual([out.stops.t850.map, out.stops.t850.x, out.stops.t850.y, out.stops.t850.giver], [1413, 51.5, 30.3, 'Thork']);
  // Available now: at the quest giver, in this zone and in a zone the log points to.
  assert.deepEqual([out.stops.p100.kind, out.stops.p100.giver, out.stops.p100.map], ['pickup', "Kuray'bin", 1440]);
  assert.equal(out.stops.p851.zone, 'The Barrens');
  // Each with its work: these two are deliveries (no objectives, handed in to
  // someone else), so their hand-in is their work.
  assert.deepEqual([out.stops.t100.kind, out.stops.t100.giver, out.stops.t100.map], ['turnin', 'Bhaldaran', 1440]);
  assert.equal(out.stops.t851.giver, 'Gazrog');
  // A group quest in the log (at the character's level: not easy), a dungeon
  // quest to pick up (the character is not in it), and two grey ones.
  assert.deepEqual(out.excluded, { group: 1, dungeon: 1, grey: 2 });
  assert.equal(out.left, 'Left out: 1 group, 1 dungeon, 2 grey.');
  assert.equal(out.questie, true);
  assert.equal(out.source, 'local');
  // Local order: the three at Kuray'bin (the turn-in first), a flight for the long leg, then the Barrens.
  assert.equal(out.order, 'turnin:t6571,pickup:p100,turnin:t100,fly:1>2,objective:o850,turnin:t850,pickup:p851,turnin:t851');
});

test('the grey option brings grey quests back; group and dungeon quests have no option, a saved "group" changes nothing', () => {
  const out = json(`
    -- (Saved by an older version, when the option was there.)
    ns.db.routeOptions = ns.db.routeOptions or {}
    ns.db.routeOptions.group = true
    ns.Route:SetOption("grey", true)
    local r = PLAN(true)
    local ids = {}
    for id in pairs(r.stops) do ids[#ids + 1] = id end
    table.sort(ids)
    RESULT = ns.Json.Encode({ ids = ids, excluded = r.excluded, option = ns.Route:Option("group") or false })`);
  for (const id of ['p107', 'o870']) assert.ok(out.ids.includes(id), id);
  for (const id of ['p130', 'o861', 't861']) assert.ok(!out.ids.includes(id), id);
  assert.deepEqual(out.excluded, { group: 1, dungeon: 1 }, 'only the group and the dungeon quest left out');
  assert.equal(out.option, true, 'the saved value is still there, and not read');
});

test('without QuestieDB: only the quest log, and a turn-in is added once the game shows where it goes', () => {
  const out = json(`
    LibQuestieDB, QuestDB, Questie, QuestieLoader = nil, nil, nil, nil
    -- Re-sorting off: the order stays as planned (see the re-sort tests below).
    ns.Route:SetOption("resort", false)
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
  // Known ones only (Sun Rock Retreat is not), nearest first, on the map of the zone they stand in.
  assert.deepEqual(out.flightIds, ['1@Ashenvale:1440', '2@The Barrens:1413', '3@Orgrimmar:1454']);
});

test('each step checks itself off: pickup, objective, turn-in, flight, out of order, and skip (re-sorting off: today\'s order kept)', () => {
  const out = json(`
    -- Re-sorting off: the order stays as planned (see the re-sort tests below).
    ns.Route:SetOption("resort", false)
    local r = PLAN(true)
    local a = {}
    -- Turned in.
    TURN_IN(6571)
    a.turnin = KINDS(r)
    -- Picked up (a delivery: complete at once): part of the route with its hand-in, not one it leaves out.
    COMPLETE[100] = true
    ACCEPT(100, "Wood for the Front")
    a.pickup = KINDS(r)
    a.pickedUp, a.planned, a.aside = r.pickedUp or 0, r.groupPickedUp or 0, r.aside ~= nil
    TURN_IN(100)
    a.handedIn = KINDS(r)
    -- The flight: landing at Crossroads (the tick checks moving steps every second).
    GO(1413, 0.5, 0.3, "The Barrens", "The Crossroads")
    RUN_FRAMES(70)
    a.fly = KINDS(r)
    -- Out of order: Barrens Errand picked up and handed in before Kolkar Leaders is done.
    COMPLETE[851] = true
    ACCEPT(851, "Barrens Errand", 24)
    TURN_IN(851)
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
  assert.equal(out.turnin, 'turnin:t6571=done,pickup:p100,turnin:t100,fly:1>2,objective:o850,turnin:t850,pickup:p851,turnin:t851');
  assert.equal(out.pickup, 'turnin:t6571=done,pickup:p100=done,turnin:t100,fly:1>2,objective:o850,turnin:t850,pickup:p851,turnin:t851');
  assert.equal(out.pickedUp, 0, 'its work is in the route: nothing to plan again for');
  assert.equal(out.planned, 1);
  assert.equal(out.aside, false);
  assert.equal(out.handedIn, 'turnin:t6571=done,pickup:p100=done,turnin:t100=done,fly:1>2,objective:o850,turnin:t850,pickup:p851,turnin:t851');
  assert.equal(out.fly, 'turnin:t6571=done,pickup:p100=done,turnin:t100=done,fly:1>2=done,objective:o850,turnin:t850,pickup:p851,turnin:t851');
  assert.equal(out.outOfOrder, 'turnin:t6571=done,pickup:p100=done,turnin:t100=done,fly:1>2=done,objective:o850,turnin:t850,pickup:p851=done,turnin:t851=done');
  assert.equal(out.objective, 'turnin:t6571=done,pickup:p100=done,turnin:t100=done,fly:1>2=done,objective:o850=done,turnin:t850,pickup:p851=done,turnin:t851=done');
  assert.equal(out.skip, true);
  assert.match(out.skipped, /turnin:t850=skipped/);
  assert.match(out.unskipped, /turnin:t850,/);
  assert.match(out.slashSkip, /turnin:t850=skipped/);
  assert.deepEqual(out.progress, [8, 8]);
  assert.equal(out.finished, 'Route complete! Plan again for the next part.');
});

test('a delivery planned with its hand-in alone that the game does not show complete when picked up: its objective joins from the game, its hand-in stays one step', () => {
  const out = json(`
    local r = PLAN(true)
    TURN_IN(6571)
    local a = { before = KINDS(r) }
    -- Not complete after all: the game shows where its work is.
    UIMAP[100] = 1440
    ONMAP[1440] = { { questID = 100, x = 0.62, y = 0.55 } }
    ACCEPT(100, "Wood for the Front")
    local n = 0
    for _, st in ipairs(r.steps) do if st.stop == "t100" then n = n + 1 end end
    a.after, a.turnins, a.trigger = KINDS(r), n, r.resorted and r.resorted.trigger or false
    RESULT = ns.Json.Encode(a)`);
  assert.match(out.before, /pickup:p100,turnin:t100/);
  assert.match(out.after, /pickup:p100=done,.*objective:o100,.*turnin:t100/);
  assert.equal(out.turnins, 1);
  assert.equal(out.trigger, 'picked up');
});

test('travel and hearthstone steps check off on arriving; moving steps before a done step count as passed', () => {
  const out = json(`
    -- Re-sorting off: the order stays as given (it lacks a hand-in, which would join once its quest is finished).
    ns.Route:SetOption("resort", false)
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

test('a quest picked up that the route does not have, one abandoned, a level gained: never out of date; the plan\'s notes name the quest and the level', () => {
  const out = json(`
    -- Re-sorting off: the order stays as planned (see the re-sort tests below).
    ns.Route:SetOption("resort", false)
    local r = PLAN(true)
    local a = {}
    local function stale() return { ns.Route:StaleText(r) or false, ns.RouteUI:TrackerData().stale or false } end
    ACCEPT(999, "Unexpected Errand")
    a.accepted, a.acceptedStale = ns.Route:AsideText(r), stale()
    -- Abandoned: no turn-in follows within a second.
    ABANDON(850)
    a.waiting = KINDS(r):find("gone", 1, true) == nil
    RUN_FRAMES(130)
    a.gone, a.goneStale = KINDS(r), stale()
    -- Turned in is not abandoned.
    TURN_IN(6571)
    RUN_FRAMES(130)
    a.turnedIn = KINDS(r)
    LEVEL = 26
    FIRE("PLAYER_LEVEL_UP", 26)
    a.level, a.levelStale = ns.Route:LevelText(r), stale()
    -- It never plans again by itself.
    a.source, a.plannedAt = r.source, r.plannedAt == ns.Route:Current().plannedAt
    RESULT = ns.Json.Encode(a)`);
  assert.equal(out.accepted, 'You picked up Unexpected Errand, which is not in this route. A new plan weighs it.');
  assert.deepEqual(out.acceptedStale, [false, false]);
  assert.equal(out.waiting, true);
  assert.match(out.gone, /objective:o850=gone,turnin:t850=gone/);
  assert.deepEqual(out.goneStale, [false, false]);
  assert.match(out.turnedIn, /turnin:t6571=done/);
  assert.equal(out.level, 'You reached level 26 since this plan was made: a new plan weighs the quests it opened.');
  assert.deepEqual(out.levelStale, [false, false]);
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
  assert.equal(out.order, 'turnin:t6571=done,pickup:p100=skipped,turnin:t100=skipped,fly:1>2,objective:o850,turnin:t850,pickup:p851,turnin:t851');
  assert.equal(typeof out.plannedAt, 'number');
  assert.equal(out.tracker, true, 'the tracker comes back after the reload');
});

test('the map waypoint: set for the current step, never over the player\'s own, removable, and an option', () => {
  const out = json(`
    local r = PLAN(true)
    local function wp() return WAYPOINT and (WAYPOINT.uiMapID .. ":" .. WAYPOINT.position.x .. "," .. WAYPOINT.position.y) or "none" end
    local a = { first = wp(), super = SUPER, state = ns.Route.waypointState }
    -- The next step: the route replaces its own waypoint (Wood for the Front, a delivery, picked up and handed in).
    TURN_IN(6571)
    COMPLETE[100] = true
    ACCEPT(100, "Wood for the Front")
    TURN_IN(100)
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
  assert.match(out.source, /^Planned at \d\d:\d\d · local order \(by experience per minute\) · about \d+ min, about [\d,]+ XP$/);
  assert.match(out.leftOut, /^Planned \d+ min, less than 45: few quests within your level limit can be planned from here\.\nLeft out: 1 group, 1 dungeon, 2 grey\.$/);
  assert.equal(out.progress, '0 of 8 steps done');
  assert.deepEqual(out.rows[0], ['Turn in', "Warsong Supplies (Kuray'bin)", 'Ashenvale (60, 50)', '400 yd', 'current']);
  assert.deepEqual(out.rows[2], ['Turn in', 'Wood for the Front (Bhaldaran)', 'Ashenvale (60, 50)', '400 yd', 'todo']);
  assert.deepEqual(out.rows[3], ['Fly', 'to Crossroads, The Barrens (from Splintertree Post, Ashenvale)', 'Ashenvale (70, 60)', '894 yd', 'todo']);
  // In another zone: a straight line, said so.
  assert.deepEqual(out.rows[4], ['Do', 'Kolkar Leaders', 'The Barrens (40, 20)', '6,812 yd, straight line', 'todo']);
  // The quest's level in its difficulty colour, then the title (the current step's the brightest).
  assert.equal(out.viewTexts[1], "|cffffff00[25]|r |cffffffffWarsong Supplies (Kuray'bin)|r");
  assert.equal(out.viewTexts[2], 'Ashenvale (60, 50)');
  assert.equal(out.header, 'Route 0/8');
  assert.equal(out.trackerRows, 5);
  assert.match(out.current, /Turn in\|r \|cffffff00\[25\]\|r Warsong Supplies \(Kuray'bin\)$/);
  // (Its kind shows as an icon next to the line: see the icon tests.)
  assert.equal(out.next1, "Wood for the Front (Kuray'bin)");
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
  assert.match(out.left, /^Plan de \d+ min, menos de 45: pocas misiones dentro de tu límite de nivel se pueden planear desde aquí\.\nFuera de la ruta: 1 de grupo, 1 de mazmorra, 2 grises\.$/);
  assert.equal(out.row, 'Entregar');
  assert.equal(out.header, 'Ruta 0/8');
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
  // Unknown ids dropped, the forgotten ones added (marked), the AI's left-out kept with its reason (a quest
  // to pick up whole: its hand-in with it), the order repaired.
  assert.equal(out.mixed.order, 'objective:o850,turnin:t850,travel:The Barrens,turnin:t6571+,pickup:p100+,turnin:t100+');
  assert.deepEqual(out.mixed.dropped, {
    'unknown stop': 1, duplicate: 1, 'unknown flight point': 1, 'same flight point': 1, 'unknown zone': 1, 'unknown kind': 1, 'order repaired': 1,
  });
  assert.deepEqual(out.mixed.kept, [{ stop: 'p851', why: 'Too far for this hour' }, { stop: 't851', why: 'Too far for this hour' }]);
  assert.equal(out.why, 'Hand it in now', 'color codes taken out');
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
  assert.deepEqual(out.after.stops, { turnin: 4, objective: 1, pickup: 2, unplaced: 0 });
  assert.deepEqual(out.after.excluded, { group: 1, dungeon: 1, grey: 2 });
  assert.equal(out.after.plan.source, 'local');
  assert.equal(out.after.plan.steps, 8);
  assert.deepEqual(out.after.plan.dropped, { 'unknown stop': 2 });
  assert.equal(out.after.waypoint, 'set');
  assert.match(out.status, / · route: 2 pickups, 1 objectives, 4 turn-ins, local order, 0\/8 done, 2 dropped by the checks, QuestieDB yes, waypoint set/);
  assert.equal(out.sent, true, 'never sent with a question');
});

test('QuestieDB still building its index right after login: the route says so instead of "without QuestieDB"', () => {
  // (The plan waits for the index first: test/route-questie-late.test.js. Here, not at all.)
  const out = JSON.parse(runLua(`
    LONE_RULE_OFF()
    ns.Route.QUESTIE_WAIT = 0
    START()
    local r = PLAN(true)
    RESULT = ns.Json.Encode({ questie = r.questie, text = ns.Route:SourceText(r), order = KINDS(r) })`, {}, ROUTE_FILES, ROUTE_PRELUDE));
  assert.equal(out.questie, false);
  assert.match(out.text, /QuestieDB was still loading, so only the quests in your log: plan again in a moment/);
  assert.equal(out.order, 'turnin:t6571,travel:The Barrens,objective:o850');
});

// The owner's case: in Thousand Needles next to Tanaris, with quests on both continents.
const TWO_CONTINENTS = `
  GO(1441, 0.6, 0.8, "Thousand Needles")
  ADD_QUEST(2001, "Needles Done", 1441, 0.5, 0.6, true)
  ADD_QUEST(2002, "Needles Task", 1441, 0.7, 0.5)
  for i = 1, 14 do ADD_QUEST(2100 + i, "Tanaris Task " .. i, 1446, 0.2 + i * 0.04, 0.3) end
  for i = 1, 3 do ADD_QUEST(2200 + i, "Feralas Task " .. i, 1444, 0.6, 0.2 + i * 0.1) end
  for i = 1, 2 do ADD_QUEST(2300 + i, "Desolace Task " .. i, 1443, 0.5, 0.5) end
  -- Done in Desolace, handed in here in Thousand Needles: its turn-in is not offered without its objective.
  NPCS[9000 + 2301].spawns = { [400] = { { 55, 75 } } }
  for i = 1, 4 do ADD_QUEST(2400 + i, "Arathi Task " .. i, 1417, 0.5, 0.5) end
  for i = 1, 3 do ADD_QUEST(2500 + i, "Badlands Task " .. i, 1418, 0.5, 0.5) end
`;

test('the plan: this continent only, within PLAN_MAX_MINUTES, MAX_STOPS and MAX_STEPS hold; the rest named in one line', () => {
  const out = json(TWO_CONTINENTS + `
    local r = PLAN(true)
    local zones, n = {}, 0
    for id, s in pairs(r.stops) do zones[s.zone] = true; n = n + 1 end
    local list = {}
    for z in pairs(zones) do list[#list + 1] = z end
    table.sort(list)
    local v = ns.RouteUI:ViewData()
    local a = { steps = #r.steps, stops = n, zones = list, minutes = r.minutes, t2301 = r.stops.t2301 ~= nil, t2101 = r.stops.t2101 ~= nil,
      beyond = ns.Route.BeyondText(r.beyond), leftOut = v.leftOut, notInRoute = ns.Route:Payload(r).notInRoute,
      first = KINDS(r):match("^[^,]+,[^,]+,[^,]+,[^,]+"), max = { ns.Route.MAX_STOPS, ns.Route.MAX_STEPS, ns.Route.PLAN_MAX_MINUTES } }
    -- Tighter caps hold too.
    ns.Route.MAX_STOPS, ns.Route.MAX_STEPS = 20, 15
    local r2 = PLAN(true)
    local n2 = 0
    for _ in pairs(r2.stops) do n2 = n2 + 1 end
    a.capped = { steps = #r2.steps, stops = n2, whole = true }
    -- (Whole quests: no pick-up or objective without its hand-in.)
    for _, s in pairs(r2.stops) do if (s.kind == "pickup" or s.kind == "objective") and not r2.stops["t" .. s.q] then a.capped.whole = false end end
    RESULT = ns.Json.Encode(a)`);
  assert.deepEqual(out.max, [55, 60, 180]);
  assert.ok(out.steps <= 60, String(out.steps));
  assert.ok(out.stops <= 55, String(out.stops));
  assert.ok(out.minutes <= 181, String(out.minutes));
  // Only Kalimdor: Thousand Needles (here) and Tanaris first.
  assert.ok(out.zones.includes('Tanaris') && out.zones.includes('Thousand Needles'), out.zones.join());
  assert.ok(!out.zones.some((z) => /Arathi|Badlands/.test(z)), out.zones.join());
  // A turn-in for a quest not complete yet only with its objective.
  assert.equal(out.t2301, false);
  assert.equal(out.t2101, true);
  // With a zone change's cost and flights priced along bent paths, a quest close by can be left for the next route.
  // (Past PLAN_MIN_MINUTES a choice is worth FILL_SHARE of the plan's rate or stays out, no thin-plan exemption:
  // the Barrens and Ashenvale, worth far less after Tanaris, wait too.)
  assert.match(out.beyond, /^Not in this route: 7 quests in Eastern Kingdoms, \d+ farther away in Feralas, (Ashenvale, )?Desolace( and \d+ more)?(, \d+ nearby for the next route)?\.$/);
  assert.match(out.leftOut, /Not in this route: 7 quests in Eastern Kingdoms/);
  assert.equal(out.notInRoute, out.beyond, 'the AI gets the same line');
  assert.equal(out.first, 'turnin:t2001,objective:o2002,turnin:t2002,travel:Tanaris');
  // At most 15 steps, whole quests: one that does not fit goes whole, and the last steps may be fewer.
  assert.ok(out.capped.steps <= 15 && out.capped.steps >= 12, String(out.capped.steps));
  assert.equal(out.capped.whole, true);
  assert.ok(out.capped.stops <= 20, String(out.capped.stops));
});

test('a travel row shows the distance to the first stop the route visits in that zone, never a made-up number', () => {
  const out = json(TWO_CONTINENTS + `
    local r = PLAN(true)
    local rows = ns.Route:Rows()
    local travel
    for _, row in ipairs(rows) do if row.kind == "travel" then travel = row break end end
    -- Rough guesses are not shown; estimates from the map are marked.
    local P = ns.Route.Place
    local a, b = P(1999, 10, 10), P(1999, 20, 10)
    local d1, how1 = ns.Route.Distance(a, b)
    local d2, how2 = ns.Route.Distance(a, P(1440, 50, 50))
    RESULT = ns.Json.Encode({ travel = travel, est = ns.Route.DistanceText(d1, how1), rough = ns.Route.DistanceText(d2, how2) or "none" })`);
  assert.equal(out.travel.title, 'Tanaris');
  assert.equal(out.travel.place, 'Tanaris (24, 30)');
  assert.equal(out.travel.distText, '3,249 yd, straight line');
  assert.equal(out.est, '~350 yd');
  assert.equal(out.rough, 'none');
});

test('directions in words, from the world positions; an estimate says so', () => {
  const out = json(`
    local P = ns.Route.Place
    local from = P(1440, 50, 50)
    local r = {}
    for _, to in ipairs({ { 50, 40 }, { 60, 40 }, { 60, 50 }, { 60, 60 }, { 50, 60 }, { 40, 60 }, { 40, 50 }, { 40, 40 } }) do
      r[#r + 1] = ns.Route.BearingText(from, P(1440, to[1], to[2]))
    end
    -- Into the next zone south (the Barrens): measured in the world.
    r[#r + 1] = ns.Route.BearingText(from, P(1413, 50, 30))
    -- A zone without world positions: estimated from the map, and said so.
    r[#r + 1] = ns.Route.BearingText(P(1999, 10, 10), P(1999, 20, 10))
    -- Only the zone is known.
    r[#r + 1] = ns.Route.BearingText(from, { zone = "Desolace" })
    -- Another continent.
    r[#r + 1] = ns.Route.BearingText(from, P(1417, 50, 50))
    RESULT = ns.Json.Encode(r)`);
  assert.deepEqual(out, [
    '400 yd to the north', '566 yd to the north-east', '400 yd to the east', '566 yd to the south-east',
    '400 yd to the south', '566 yd to the south-west', '400 yd to the west', '566 yd to the north-west',
    '7,200 yd in a straight line, to the south', 'about 350 yd to the east', 'no exact position: somewhere in Desolace', 'on another continent',
  ]);
  const es = json(`RESULT = ns.Json.Encode({ ns.Route.BearingText(ns.Route.Place(1440, 50, 50), ns.Route.Place(1413, 50, 30)) })`, { LOCALE: 'esMX' });
  assert.deepEqual(es, ['7.200 m en línea recta, al sur']);
});

test('step details: what to do, where, and how to get there, for every kind of step', () => {
  const out = json(`
    local r = PLAN(true)
    -- turnin t6571, pickup p100, turnin t100, fly 1>2, objective o850, turnin t850, pickup p851, turnin t851;
    -- then a hearthstone and a walk.
    table.insert(r.steps, { kind = "hearth" })
    table.insert(r.steps, { kind = "travel", zone = "Ashenvale" })
    r.stops.p50 = nil
    local d = {}
    for i = 1, #r.steps do d[i] = ns.Route:Details(i) end
    RESULT = ns.Json.Encode({ d = d, text = ns.Route:DetailsText(5) })`);
  const [turnin, pickup, delivery, fly, objective, ender, , , hearth, travel] = out.d;
  assert.deepEqual(turnin.what, ['Hand it in to Kuray\'bin.', '900 XP', 'Level 25: your level.']);
  assert.deepEqual(turnin.where, ['Where: Ashenvale (60, 50)', 'From you: 400 yd to the east']);
  assert.equal(turnin.how, 'On foot: 400 yd to the east.');
  // QuestieDB gives no experience: estimated from the level (0.79 x 1,750 = 1,385), and said so.
  // A delivery: times the factor learned for deliveries (Route.XpFactors) from the four quests in
  // the stand-in's log, deliveries too, that the game says give 900 (900 / 1,385 = 0.65): 900.
  assert.deepEqual(pickup.what, ['Given by Kuray\'bin (level 25).', 'about 900 XP', 'Level 25: your level.']);
  // A delivery: its hand-in is its work.
  assert.equal(delivery.what[0], 'Hand it in to Bhaldaran.');
  assert.deepEqual(fly.what, ['Fly from the flight master at Splintertree Post, Ashenvale to Crossroads, The Barrens.']);
  assert.equal(fly.how, 'Go to the flight master at Splintertree Post, Ashenvale (566 yd to the south-east) and fly to Crossroads, The Barrens.');
  // (From the step before it: Bhaldaran, beside Kuray'bin.)
  // A quest in the log: its goal, its objectives with progress, the game's own waypoint text.
  assert.equal(objective.goal, 'Kill the Kolkar leaders in the Barrens and return to Thork.');
  assert.deepEqual(objective.objectives, [{ text: 'Barak Kodobane slain: 1/1', done: true }, { text: 'Verog the Dervish slain: 0/1', done: false }]);
  assert.equal(objective.waypointText, 'Kolkar camp, west of the Crossroads');
  assert.deepEqual(objective.where, [
    'Where: The Barrens (40, 20)', 'From you: 6,812 yd in a straight line, to the south',
    'By flight: from Splintertree Post, Ashenvale (894 yd from you) to Crossroads, The Barrens, then 566 yd to the north-west.',
  ]);
  assert.equal(objective.how, 'After landing at Crossroads, The Barrens: 566 yd to the north-west.');
  assert.equal(objective.howIsAI, undefined);
  // The subzone at the point, when the game has one there.
  assert.equal(ender.where[0], 'Where: The Barrens, The Crossroads (52, 30)');
  assert.deepEqual(ender.what, ['Hand it in to Thork.', '900 XP', 'Level 25: your level.']);
  assert.deepEqual(hearth.what, ['Use your hearthstone: it is bound to Orgrimmar.']);
  assert.equal(hearth.how, 'Use your hearthstone to go to Orgrimmar.');
  assert.deepEqual(travel.what, ['Go to Ashenvale.']);
  assert.match(out.text, /^900 XP\nLevel 25: your level\.\nKill the Kolkar leaders.*\n\|cff60c060- Barak Kodobane slain: 1\/1\|r\n.*\nWhere: The Barrens \(40, 20\)\n.*\nThe game says: Kolkar camp, west of the Crossroads\nGetting there: After landing/s);
});

test('the AI\'s "how" shows as the AI\'s, bounded; clicking a step opens its details in the view', () => {
  const out = json(`
    local r = PLAN(true)
    local long = string.rep("Follow the road south past the big tree ", 12)
    local steps = ns.Route.CheckAnswer({ steps = {
      { kind = "turnin", stop = "t6571", why = "Same NPC.", how = "Walk east along the |cffff0000road|r to Kuray'bin." },
      { kind = "pickup", stop = "p100", how = long },
    } }, r)
    r.steps, r.source = steps, "ai"
    local d1 = ns.Route:Details(1)
    ns.UI:Show()
    ns.RouteUI:ShowView()
    ns.RouteUI.rows[1].scripts.OnClick(ns.RouteUI.rows[1])
    local opened = ns.RouteUI.rows[1].details.shown and ns.RouteUI.rows[1].details.text
    ns.RouteUI.rows[1].scripts.OnClick(ns.RouteUI.rows[1])
    RESULT = ns.Json.Encode({ how1 = d1.how, ai = d1.howIsAI, len2 = #steps[2].how, opened = opened,
      closed = not ns.RouteUI.rows[1].details.shown, tracker = ns.Route:TrackerWay() })`);
  assert.equal(out.how1, 'Walk east along the road to Kuray\'bin.');
  assert.equal(out.ai, true);
  assert.ok(out.len2 <= 220);
  assert.match(out.opened, /AI: Walk east along the road to Kuray'bin\.$/);
  assert.equal(out.closed, true);
  // The tracker's line: direction and distance, then the way, cut to fit.
  assert.match(out.tracker, /^400 yd to the east · Walk east along the road/);
  assert.ok(out.tracker.length <= 90);
});

test('"Show on map" points the waypoint at that step until the current step changes', () => {
  const out = json(`
    local r = PLAN(true)
    local function wp() return WAYPOINT and (WAYPOINT.uiMapID .. ":" .. WAYPOINT.position.x .. "," .. WAYPOINT.position.y) or "none" end
    local a = { first = wp() }
    ns.UI:Show()
    ns.RouteUI:ShowView()
    ns.RouteUI:ToggleDetails(5)
    ns.RouteUI.rows[5].showOnMap.scripts.OnClick()
    a.shown, a.said = wp(), ns.RouteUI.viewParts.status.text
    -- Still the same current step: it stays.
    RUN_FRAMES(70)
    a.stays = wp()
    -- The current step changes: back to the route's current step.
    TURN_IN(6571)
    a.back = wp()
    -- The player's own waypoint: a click asks for the step's, so it is replaced.
    WAYPOINT = { uiMapID = 1440, position = CreateVector2D(0.1, 0.1) }
    a.ownState = ns.RouteUI:ShowOnMap(5)
    a.ownSaid = ns.RouteUI.viewParts.status.text
    a.ownWp = wp()
    RESULT = ns.Json.Encode(a)`);
  assert.equal(out.first, '1440:0.6,0.5');
  assert.equal(out.shown, '1413:0.4,0.2');
  assert.equal(out.said, 'Shown on the map until the current step changes.');
  assert.equal(out.stays, '1413:0.4,0.2');
  assert.equal(out.back, '1440:0.6,0.5');
  assert.equal(out.ownState, 'set');
  assert.equal(out.ownSaid, 'Shown on the map until the current step changes.');
  assert.equal(out.ownWp, '1413:0.4,0.2');
});

test('the window\'s button and the view are called "AI Quest Route" ("Ruta de misiones IA")', () => {
  const en = json(`
    ns.UI:Show()
    ns.RouteUI:ShowView()
    RESULT = ns.Json.Encode({ button = ns.UI.routeButton.text, title = ns.RouteUI.viewParts.title.text })`);
  assert.deepEqual(en, { button: 'AI Quest Route', title: 'AI Quest Route' });
  const es = json(`
    ns.UI:Show()
    ns.RouteUI:ShowView()
    RESULT = ns.Json.Encode({ button = ns.UI.routeButton.text, title = ns.RouteUI.viewParts.title.text })`, { LOCALE: 'esES' });
  assert.deepEqual(es, { button: 'Ruta de misiones IA', title: 'Ruta de misiones IA' });
});

test('an AI answer that comes after the addon stopped waiting still counts; the error shows the reason only', () => {
  const out = json(`
    local r = PLAN(true)
    r.ai = { state = "asking", id = "42" }
    ns.Route:OnResult({ id = "42", ok = false, timedOut = true, text = "Error: No answer arrived." })
    local failed = ns.Route:SourceText(r)
    ns.Route:OnResult({ id = "42", ok = true, model = "AI", data = { steps = { { kind = "pickup", stop = "p100", how = "Right behind you." } } } })
    ns.RouteUI:RefreshTracker()
    RESULT = ns.Json.Encode({ failed = failed, source = r.source, first = KINDS(r):match("^[^,]+"), way = ns.RouteUI.trackerParts.way.text })`);
  assert.match(out.failed, /the AI's order could not be used \(No answer arrived\.\)/);
  assert.equal(out.source, 'ai');
  assert.equal(out.first, 'pickup:p100');
  assert.match(out.way, /400 yd to the east · Right behind you\./);
});

// Re-sorting the remaining steps around the character ------------------------------------

const SECONDS = (n) => `RUN_FRAMES(${Math.ceil(n / 0.016)})`;

test('re-sort: a step done ahead of the current one orders the rest again from here; done and skipped steps keep their state', () => {
  const out = json(`
    local r = PLAN(true)
    -- An AI plan, with its reasons and its ways there.
    for _, st in ipairs(r.steps) do st.why = "why " .. (st.stop or st.kind) ; st.how = "how " .. (st.stop or st.kind) end
    r.source, r.model = "ai", "AI"
    ns.Route:Skip(2) -- Wood for the Front skipped by hand (its hand-in with it)
    local a = { before = KINDS(r) }
    -- In order: no re-sort.
    TURN_IN(6571)
    a.inOrder = r.resorted == nil
    -- In the Barrens without taking the flight: Barrens Errand picked up while the flight is the current step.
    GO(1413, 0.6, 0.35, "The Barrens")
    ACCEPT(851, "Barrens Errand", 24)
    a.after = KINDS(r)
    a.resorted = { trigger = r.resorted and r.resorted.trigger, moved = r.resorted and r.resorted.moved }
    a.texts = {}
    for _, st in ipairs(r.steps) do a.texts[#a.texts + 1] = (st.stop or st.kind) .. "|" .. tostring(st.why) .. "|" .. tostring(st.how) end
    a.source = ns.Route:SourceText(r)
    a.note = ns.RouteUI:TrackerData().note
    a.diag = ns.Route:Diagnostics().plan.resorted
    a.status = ns.Route:StatusLine()
    RESULT = ns.Json.Encode(a)`);
  assert.equal(out.before, 'turnin:t6571,pickup:p100=skipped,turnin:t100=skipped,fly:1>2,objective:o850,turnin:t850,pickup:p851,turnin:t851');
  assert.equal(out.inOrder, true, 'a step done in order re-sorts nothing');
  // Done and skipped steps first, as they were; the rest from where the character stands: the
  // flight is no longer needed, and Kolkar Leaders' objective still comes before its turn-in.
  assert.equal(out.after, 'turnin:t6571=done,pickup:p100=skipped,turnin:t100=skipped,pickup:p851=done,objective:o850,turnin:t850,turnin:t851');
  assert.deepEqual(out.resorted, { trigger: 'out of order', moved: 4 });
  // The AI's reasons stay with their steps; its "how" only where the step before is the same.
  assert.deepEqual(out.texts, [
    't6571|why t6571|how t6571', 'p100|why p100|how p100', 't100|why t100|how t100', 'p851|why p851|how p851',
    // The step before Kolkar Leaders was the flight, now it is Barrens Errand: its "how" goes.
    'o850|why o850|nil',
    // The step before the turn-in is still the objective: its "how" stays.
    't850|why t850|how t850',
    // Barrens Errand's hand-in now comes after Kolkar Leaders' (Thork and Gazrog side by side).
    't851|why t851|nil',
  ]);
  // Said only when the stops come in another order: here just the flight went (route-resort.test.js).
  assert.match(out.source, /order by the AI \(AI\) · /);
  assert.equal(out.note, undefined);
  assert.match(out.diag, /^\d\d:\d\d out of order, 4 moved$/);
  assert.match(out.status, /, last re-sort \d\d:\d\d out of order, 4 moved$/);
});

test('re-sort: the quest order is kept, the details stay open on their step, and the waypoint follows', () => {
  const out = json(`
    local r = PLAN(true)
    ns.UI:Show()
    ns.RouteUI:ShowView()
    ns.RouteUI:ToggleDetails(6) -- Kolkar Leaders' turn-in
    -- Standing at the Crossroads: the pickup there is done first, ahead of the plan.
    GO(1413, 0.515, 0.303, "The Barrens")
    ACCEPT(851, "Barrens Errand", 24)
    local order = KINDS(r)
    local open = ns.RouteUI.expanded and r.steps[ns.RouteUI.expanded].stop
    local wp = WAYPOINT and (WAYPOINT.uiMapID .. ":" .. WAYPOINT.position.x .. "," .. WAYPOINT.position.y)
    RESULT = ns.Json.Encode({ order = order, open = open, wp = wp, trigger = r.resorted.trigger })`);
  // From the Crossroads: Barrens Errand handed in right there, then Kolkar Leaders' objective before
  // its turn-in, even though the turn-in is nearer; then back north by air for Kuray'bin.
  assert.equal(out.order, 'pickup:p851=done,turnin:t851,objective:o850,turnin:t850,fly:2>1,turnin:t6571,pickup:p100,turnin:t100');
  assert.equal(out.trigger, 'out of order');
  assert.equal(out.open, 't850', 'the open details follow their step');
  assert.equal(out.wp, '1413:0.515,0.303', 'the waypoint points at the new current step');
});

test('re-sort: a quest picked up outside the route joins it; one out of reach is named in the plan\'s notes; abandoning re-sorts', () => {
  const out = json(`
    local r = PLAN(true)
    local a = {}
    -- A new quest here in Ashenvale: its objective and its ender (QuestieDB) join the route.
    ADD_QUEST(777, "Ashenvale Hunt", 1440, 0.45, 0.5)
    table.remove(LOG) ; table.remove(LOG) -- (ADD_QUEST put it in the log: take it out to accept it)
    LOG[#LOG + 1] = { id = 777, title = "Ashenvale Hunt", level = 25 }
    FIRE("QUEST_ACCEPTED", 777)
    FIRE("QUEST_LOG_UPDATE")
    a.added = KINDS(r)
    a.aside = r.aside ~= nil
    a.trigger = r.resorted and r.resorted.trigger
    a.left = ns.RouteUI:ViewData().leftOut
    -- One on the other continent: the route doesn't go there.
    ADD_QUEST(778, "Arathi Errand", 1417, 0.5, 0.5)
    FIRE("QUEST_LOG_UPDATE")
    a.far = ns.Route:AsideText(r)
    -- Abandoned: its steps go and the rest is re-sorted, not out of date.
    ABANDON(850)
    RUN_FRAMES(130)
    a.abandoned = KINDS(r)
    a.abandonTrigger = r.resorted.trigger
    a.staleAfter = r.stale ~= nil
    RESULT = ns.Json.Encode(a)`);
  assert.match(out.added, /objective:o777\+?/);
  assert.match(out.added, /turnin:t777/);
  assert.ok(out.added.indexOf('o777') < out.added.indexOf('t777'));
  assert.equal(out.aside, false);
  assert.equal(out.trigger, 'picked up');
  assert.match(out.left, /Added on the way: Ashenvale Hunt\./);
  assert.equal(out.far, 'You picked up Arathi Errand, which goes to Arathi Highlands: this route doesn\'t. A new plan weighs it.');
  assert.match(out.abandoned, /objective:o850=gone,turnin:t850=gone/);
  assert.equal(out.abandonTrigger, 'abandoned');
  assert.equal(out.staleAfter, false);
});

test('re-sort: gone elsewhere, held for a few seconds, at most once in 30 seconds, never on a taxi', () => {
  const out = json(`
    local r = PLAN(true)
    local a = {}
    -- Off to the Barrens without flying: the current step stays in Ashenvale, Barrens stops are much nearer.
    ONTAXI = true
    UnitOnTaxi = function() return ONTAXI end
    GO(1413, 0.45, 0.25, "The Barrens")
    a.zoneAlone = r.resorted == nil
    ${SECONDS(12)}
    a.onTaxi = r.resorted == nil
    ONTAXI = false
    ${SECONDS(4)}
    a.notHeldYet = r.resorted == nil
    ${SECONDS(8)}
    a.resorted = r.resorted and r.resorted.trigger
    a.order = KINDS(r)
    -- Straight back to Ashenvale: much nearer again, but not within 30 seconds of the last re-sort.
    GO(1440, 0.6, 0.52, "Ashenvale")
    local at = r.resorted.at
    ${SECONDS(20)}
    a.limited = r.resorted.at == at and KINDS(r) == a.order
    ${SECONDS(20)}
    a.again = KINDS(r) ~= a.order
    RESULT = ns.Json.Encode(a)`);
  assert.equal(out.zoneAlone, true, 'a zone change by itself re-sorts nothing');
  assert.equal(out.onTaxi, true, 'not on a taxi');
  assert.equal(out.notHeldYet, true, 'held for a few seconds first');
  assert.equal(out.resorted, 'elsewhere');
  assert.match(out.order, /^objective:o850/);
  assert.equal(out.limited, true, 'at most once in 30 seconds');
  assert.equal(out.again, true);
});

test('re-sort off: exactly the planned order, and an estimate never counts as "elsewhere"', () => {
  const out = json(`
    ns.Route:SetOption("resort", false)
    local r = PLAN(true)
    COMPLETE[850] = true
    FIRE("QUEST_LOG_UPDATE")
    GO(1413, 0.45, 0.25, "The Barrens")
    ${SECONDS(15)}
    local off = { order = KINDS(r), resorted = r.resorted == nil, diag = ns.Route:Diagnostics().resort }
    ns.UI:Show()
    ns.RouteUI:ShowView()
    off.box = ns.RouteUI.viewParts.resort.checked
    off.label = ns.RouteUI.viewParts.resort.label.text
    RESULT = ns.Json.Encode(off)`);
  assert.equal(out.order, 'turnin:t6571,pickup:p100,turnin:t100,fly:1>2=done,objective:o850=done,turnin:t850,pickup:p851,turnin:t851');
  assert.equal(out.resorted, true);
  assert.equal(out.diag, false);
  assert.equal(out.box, false);
  assert.equal(out.label, 'Re-sort the remaining steps around me');
});

test('the icon in front of a step says its kind: "!" to pick up, "?" to hand in; the current step gets an arrow, never a "?"', () => {
  const out = json(`
    local r = PLAN(true)
    table.insert(r.steps, { kind = "hearth" })
    table.insert(r.steps, { kind = "travel", zone = "Ashenvale" })
    GetItemIcon = function(id) return id == 6948 and 134414 or nil end
    ns.Route:Skip(2)
    ns.UI:Show()
    ns.RouteUI:ShowView()
    local rows = {}
    for _, row in ipairs(ns.Route:Rows()) do rows[#rows + 1] = { row.kind, row.icon, row.state } end
    local view = {}
    -- (The current step, the pick-up skipped by hand, and the flight after its hand-in.)
    for k, i in ipairs({ 1, 2, 4 }) do
      local row = ns.RouteUI.rows[i]
      view[k] = { state = row.check.shown and row.check.texture or "none", kind = row.kindIcon.shown and row.kindIcon.texture or "none",
        dimmed = row.kindIcon.alpha < 1, title = row.title.text }
    end
    local t = ns.RouteUI.trackerParts
    RESULT = ns.Json.Encode({ rows = rows, view = view, trackerIcon = t.icon.texture, trackerCurrent = t.current.text,
      next1 = t.next[1].text, next1Icon = t.next[1].icon.shown and t.next[1].icon.texture or "none" })`);
  assert.deepEqual(out.rows, [
    ['turnin', 'Interface\\GossipFrame\\ActiveQuestIcon', 'current'],
    ['pickup', 'Interface\\GossipFrame\\AvailableQuestIcon', 'skipped'],
    ['turnin', 'Interface\\GossipFrame\\ActiveQuestIcon', 'skipped'],
    ['fly', 'Interface\\TaxiFrame\\UI-Taxi-Icon-Green', 'todo'],
    ['objective', 'Interface\\Icons\\Ability_DualWield', 'todo'],
    ['turnin', 'Interface\\GossipFrame\\ActiveQuestIcon', 'todo'],
    ['pickup', 'Interface\\GossipFrame\\AvailableQuestIcon', 'todo'],
    ['turnin', 'Interface\\GossipFrame\\ActiveQuestIcon', 'todo'],
    ['hearth', 134414, 'todo'],
    ['travel', 'Interface\\Icons\\inv_misc_map02', 'todo'],
  ]);
  // The view: the state mark first (an arrow for the current step), then the kind's icon.
  assert.equal(out.view[0].state, 'Interface\\ChatFrame\\ChatFrameExpandArrow');
  assert.equal(out.view[0].kind, 'Interface\\GossipFrame\\ActiveQuestIcon');
  assert.equal(out.view[0].dimmed, false);
  // Skipped: its cross, and its kind still told apart, dimmed.
  assert.equal(out.view[1].state, 'Interface\\RaidFrame\\ReadyCheck-NotReady');
  assert.equal(out.view[1].kind, 'Interface\\GossipFrame\\AvailableQuestIcon');
  assert.equal(out.view[1].dimmed, true);
  assert.equal(out.view[2].state, 'none');
  assert.match(out.view[2].title, /^\|cffc8c8c8/);
  // Nothing uses the ready-check "waiting" question mark any more.
  assert.ok(!JSON.stringify(out).includes('ReadyCheck-Waiting'));
  // The tracker: the kind's icon and word for the current step; icons for the next ones.
  assert.equal(out.trackerIcon, 'Interface\\GossipFrame\\ActiveQuestIcon');
  assert.match(out.trackerCurrent, /Turn in\|r \|cffffff00\[25\]\|r Warsong Supplies/);
  assert.equal(out.next1Icon, 'Interface\\TaxiFrame\\UI-Taxi-Icon-Green');
  assert.equal(out.next1, 'to Crossroads, The Barrens (from Splintertree Post, Ashenvale)');
});

test('an icon the game does not have, or cannot load, leaves the coloured kind word, never a blank square', () => {
  const out = json(`
    -- The client lacks the objective's icon file, and fails to load the flight point's.
    GetFileIDFromPath = function(path) if path:find("DualWield") then return nil end return 1 end
    local r = PLAN(true)
    ns.Route:Skip(1)
    ns.Route:Skip(2)
    local rows = ns.Route:Rows()
    ns.UI:Show()
    ns.RouteUI:ShowView()
    local t = ns.RouteUI.trackerParts
    -- The tracker's current step is the flight: its texture fails to load.
    t.icon.SetTexture = function(self, v) if tostring(v):find("Taxi") then return false end self.texture = v return true end
    ns.RouteUI:RefreshTracker()
    local objRow = ns.RouteUI.rows[5]
    RESULT = ns.Json.Encode({ icon = rows[5].icon or "none", viewIcon = objRow.kindIcon.shown, viewWord = objRow.marker.text,
      trackerIcon = t.icon.texture, trackerText = t.current.text, next1 = t.next[1].text, next1Icon = t.next[1].icon.shown })`);
  assert.equal(out.icon, 'none');
  assert.equal(out.viewIcon, false);
  assert.match(out.viewWord, /Do\|r$/);
  // The flight's texture failed: the arrow shows instead, and the word is there.
  assert.equal(out.trackerIcon, 'Interface\\ChatFrame\\ChatFrameExpandArrow');
  assert.match(out.trackerText, /Fly\|r to Crossroads, The Barrens \(from Splintertree Post/);
  // The objective has no icon: its line on the tracker starts with the coloured word.
  assert.match(out.next1, /^\|cff[0-9a-f]{6}Do\|r Kolkar Leaders$/);
  assert.equal(out.next1Icon, false);
});

// The map waypoint after a relog, a removal during play, rounding, and each reason it can't be set.
const WP = `
  function WP() return WAYPOINT and (WAYPOINT.uiMapID .. ":" .. WAYPOINT.position.x .. "," .. WAYPOINT.position.y) or "none" end
  -- A game that keeps waypoint positions only to a step of QUANT (0-1 map coordinates).
  local set = C_Map.SetUserWaypoint
  C_Map.SetUserWaypoint = function(point)
    if QUANT then
      local q = function(v) return math.floor(v / QUANT + 0.5) * QUANT end
      point = { uiMapID = point.uiMapID, position = CreateVector2D(q(point.position.x), q(point.position.y)) }
    end
    return set(point)
  end
`;

test('waypoint after a relog: the missing waypoint is restored for the current step, and "Show on map" works', () => {
  const saved = lua(WP + `
    local r = PLAN(true)
    assert(WP() == "1440:0.6,0.5")
    RESULT = SERIALIZE(ForeverAICompanion_DB)`);
  // The next session: the game has no waypoint any more, the plan still remembers its own.
  const out = json(WP + `
    local a = { remembered = ns.Route:Current().waypoint ~= nil }
    RUN_FRAMES(70)
    a.restored, a.state = WP(), ns.Route.waypointState
    -- And "Show on map" on the current step, as the owner did.
    WAYPOINT = nil
    ns.UI:Show()
    ns.RouteUI:ShowView()
    a.click = ns.RouteUI:ShowOnMap(1)
    a.said = ns.RouteUI.viewParts.status.text
    a.after = WP()
    RESULT = ns.Json.Encode(a)`, { SAVED: saved }, 'ForeverAICompanion_DB = assert(load("return " .. SAVED))()\n');
  assert.equal(out.remembered, true);
  assert.equal(out.restored, '1440:0.6,0.5', 'restored, not taken as removed by the player');
  assert.equal(out.state, 'set');
  assert.equal(out.click, 'set');
  assert.equal(out.said, 'Shown on the map until the current step changes.');
  assert.equal(out.after, '1440:0.6,0.5');
});

test('waypoint removed during play: the automatic rule respects it, a click overrides it; the player\'s own: kept, replaced by a click', () => {
  const out = json(WP + `
    local r = PLAN(true)
    local a = {}
    WAYPOINT = nil
    FIRE("USER_WAYPOINT_UPDATED")
    RUN_FRAMES(70)
    a.respected, a.state = WP(), ns.Route.waypointState
    ns.UI:Show()
    ns.RouteUI:ShowView()
    a.click = ns.RouteUI:ShowOnMap(1)
    a.clicked = WP()
    RUN_FRAMES(70)
    a.kept = WP()
    -- The player's own.
    WAYPOINT = { uiMapID = 1440, position = CreateVector2D(0.1, 0.1) }
    RUN_FRAMES(70)
    a.own, a.ownState = WP(), ns.Route.waypointState
    a.ownClick = ns.RouteUI:ShowOnMap(1)
    a.replaced = WP()
    a.diag = ns.Route:Diagnostics()
    RESULT = ns.Json.Encode(a)`);
  assert.equal(out.respected, 'none');
  assert.equal(out.state, 'removed by the player');
  assert.equal(out.click, 'set');
  assert.equal(out.clicked, '1440:0.6,0.5');
  assert.equal(out.kept, '1440:0.6,0.5', 'after the click the automatic rule keeps it');
  assert.equal(out.own, '1440:0.1,0.1');
  assert.equal(out.ownState, "player's own");
  assert.equal(out.ownClick, 'set');
  assert.equal(out.replaced, '1440:0.6,0.5');
  assert.equal(out.diag.waypoint, 'set');
  assert.equal(out.diag.waypointBy, 'click');
});

test('waypoint: a read-back rounded by the game still counts as set; a different one does not', () => {
  const out = json(WP + `
    local r = PLAN(true)
    ns.UI:Show()
    ns.RouteUI:ShowView()
    -- Kept to a step of 0.002: Thork at 51.5, 30.3 comes back as 0.516, 0.304.
    QUANT = 0.002
    local a = { click = ns.RouteUI:ShowOnMap(6), said = ns.RouteUI.viewParts.status.text, wp = WP() }
    -- The automatic rule takes it as its own on the next check (not the player's).
    RUN_FRAMES(70)
    a.auto = ns.Route.waypointState
    -- A game that moves it much further than rounding: not reported as set.
    QUANT = 0.03
    a.far = ns.RouteUI:ShowOnMap(5)
    a.farSaid = ns.RouteUI.viewParts.status.text
    a.refused = ns.Route:Diagnostics().waypointRefused
    RESULT = ns.Json.Encode(a)`);
  assert.equal(out.click, 'set');
  assert.equal(out.said, 'Shown on the map until the current step changes.');
  assert.equal(out.wp, '1413:0.516,0.304');
  assert.equal(out.auto, 'set');
  assert.equal(out.far, 'failed');
  assert.equal(out.farSaid, 'The map waypoint could not be set for this step.');
  assert.equal(out.refused, 'failed');
});

test('waypoint: each reason it can\'t be set has its own message, in both languages', () => {
  const script = WP + `
    local r = PLAN(true)
    table.insert(r.steps, { kind = "hearth" })
    ns.UI:Show()
    ns.RouteUI:ShowView()
    local function try(i) ns.RouteUI:ShowOnMap(i); return ns.RouteUI.viewParts.status.text end
    local a = {}
    a.noPlace = try(#r.steps)
    NO_WAYPOINT_MAPS[1413] = true
    a.notAllowed = try(5)
    a.refused = ns.Route:Diagnostics().waypointRefused
    NO_WAYPOINT_MAPS[1413] = nil
    ns.Route:SetOption("waypoint", false)
    a.off = try(5)
    ns.Route:SetOption("waypoint", true)
    C_Map.SetUserWaypoint = nil
    a.unavailable = try(5)
    RESULT = ns.Json.Encode(a)`;
  assert.deepEqual(json(script), {
    noPlace: 'This step has no exact position to show on the map.',
    notAllowed: 'The game doesn\'t allow a map waypoint on this map.',
    refused: 'not on this map',
    off: 'The map waypoint is turned off in the route\'s options.',
    unavailable: 'This game client has no map waypoint function.',
  });
  assert.deepEqual(json(script, { LOCALE: 'esES' }), {
    noPlace: 'Este paso no tiene una posición exacta que mostrar en el mapa.',
    notAllowed: 'El juego no permite un punto de ruta en este mapa.',
    refused: 'not on this map',
    off: 'El punto de ruta está desactivado en las opciones de la ruta.',
    unavailable: 'Este cliente del juego no tiene la función de punto de ruta.',
  });
});

// Level and worth for the effort -----------------------------------------------------------

// The owner's case: level 45, quests from 35 to 50 around Thousand Needles and Tanaris.
const LEVELS = `
  LEVEL = 45
  LOG = {}
  GO(1441, 0.6, 0.8, "Thousand Needles")
  local levels = { 35, 36, 41, 44, 45, 45, 46, 46, 47, 47, 48, 49, 50 }
  for i, l in ipairs(levels) do ADD_QUEST(3000 + i, "Quest " .. l .. "-" .. i, i % 2 == 0 and 1446 or 1441, 0.2 + i * 0.05, 0.5, false, l) end
  -- A level 50 quest that is already complete: handed in whatever the limit.
  ADD_QUEST(3100, "Done At Fifty", 1441, 0.5, 0.6, true, 50)
`;

test('the level limit: +1, +2 (default), +3 or any; a complete quest is always handed in', () => {
  const out = json(LEVELS + `
    local a = {}
    for _, cap in ipairs({ 1, 2, 3, 0, false }) do
      if cap then ns.Route:SetOption("levelCap", cap) else ns.Core:CharData() ; ns.db.routeOptions.levelCap = nil end
      local built = ns.Route:Build()
      -- (Above the limit by LATER_LEVELS at most: only on the way, "above", in a list of their own.)
      local lv, above = {}, {}
      for _, s in ipairs(built.stops) do
        if s.kind ~= "turnin" or s.complete then
          if s.onWay == "above" then above[#above + 1] = s.lvl else lv[#lv + 1] = s.lvl end
        end
      end
      table.sort(lv)
      table.sort(above)
      a.list = a.list or {}
      a.list[#a.list + 1] = { cap = tostring(cap), hard = built.excluded.hard or 0, grey = built.excluded.grey or 0, levels = lv, above = above,
        done = (function() for _, s in ipairs(built.stops) do if s.id == "t3100" then return true end end return false end)() }
    end
    local r = PLAN(true)
    a.left = ns.Route:ExcludedText(r)
    RESULT = ns.Json.Encode(a)`);
  // Grey (35 and under at 45: the grey level) is a separate reason, as before; 36 is green.
  // Quests in the log above the limit by 4 at most (LATER_LEVELS) are kept for the on-the-way
  // pass ("above"); the level 50 one (+5) is too hard whatever the limit below +5.
  const [c1, c2, c3, any, byDefault] = out.list;
  assert.deepEqual(c1, { cap: '1', hard: 1, grey: 1, levels: [36, 41, 44, 45, 45, 46, 46, 50], above: [47, 47, 48, 49], done: true });
  assert.deepEqual(c2, { cap: '2', hard: 1, grey: 1, levels: [36, 41, 44, 45, 45, 46, 46, 47, 47, 50], above: [48, 49], done: true });
  assert.deepEqual(c3, { cap: '3', hard: 1, grey: 1, levels: [36, 41, 44, 45, 45, 46, 46, 47, 47, 48, 50], above: [49], done: true });
  assert.deepEqual(any, { cap: '0', hard: 0, grey: 1, levels: [36, 41, 44, 45, 45, 46, 46, 47, 47, 48, 49, 50, 50], above: [], done: true });
  assert.equal(byDefault.hard, 1, 'the default is +2');
  // The plan: the level 48 quest's objective is 400 yd from the level 46 one's (ON_WAY_YARDS):
  // taken on the way ("above"); 49 (near, not worth it) and 50 are too hard, as before.
  assert.equal(out.left, 'Left out: 2 too hard for now, 1 grey.');
});

test('the time model on fixed numbers: the work at each stop, a leg on foot, and the experience estimate', () => {
  const out = json(`
    local R, P = ns.Route, ns.Route.Place
    local W = R.WorkMinutes
    local ctx = R.TimeContext({}, R.RUN_YPS)
    RESULT = ns.Json.Encode({
      w = { W({ kind = "pickup" }), W({ kind = "turnin" }),
        W({ kind = "objective", rel = 0 }, { t = { { k = "n1", c = 10 } } }),
        W({ kind = "objective", rel = 0 }, { t = { { k = "i1", left = 3, c = 10 } } }),
        W({ kind = "objective", rel = 2 }, { t = { { k = "o1" } } }),
        W({ kind = "objective", rel = 0 }, { t = {} }) },
      leg = R.LegMinutes(ctx, P(1440, 50, 50), P(1440, 60, 50)),
      xp = { R.EstimateXp(45, 45), R.EstimateXp(30, 30), R.EstimateXp(30, 37), R.EstimateXp(30, 45), R.EstimateXp(10, nil) },
    })`);
  const near = (a, b) => Math.abs(a - b) < 0.01;
  // Pick up and hand in: PICKUP_MIN, TURNIN_MIN.
  assert.deepEqual(out.w.slice(0, 2), [0.5, 0.5]);
  assert.ok(near(out.w[2], 10 * 0.4), 'ten kills, KILL_MIN each');
  assert.ok(near(out.w[3], 3 * 0.7), 'what is left of the count in the log, COLLECT_MIN each');
  assert.ok(near(out.w[4], 4 * 0.3 * 1.7), 'an object with no count: DEFAULT_COUNTS, x the difficulty of +2');
  assert.ok(near(out.w[5], 1), 'no target known: TALK_MIN');
  // 400 yd on foot: ROAD_FACTOR x 400 / RUN_YPS.
  assert.ok(near(out.leg, 400 * 1.2 / 7 / 60), String(out.leg));
  // 0.79 of 20 x level + 2 x level^2 (XP_BASE) from level 40, a level's own number below (XP_LOW), reduced only past the game's trivial range
  // (8 here, the default): 7 below is not yet, 15 below is (7 past: 50%). Without a level
  // given, the character's (25 here).
  assert.deepEqual(out.xp, [3910, 2450, 2450, 1225, 420]);
});

test('the experience estimate on the owner\'s numbers (level 48, trivial range 5): full, 80% one level past the range, half from three past', () => {
  const out = json(`
    UnitQuestTrivialLevelRange = function() return 5 end
    local E = ns.Route.EstimateXp
    RESULT = ns.Json.Encode({ E(48, 48), E(43, 48), E(42, 48), E(41, 48), E(40, 48), E(39, 48), E(38, 48), E(45, 45) })`);
  // The game gave 4,400 at 48, 2,750 at 42, 1,600 at 40, 1,500 at 39 and 1,450 at 38; 3,900 at 45 for a level 45 character.
  assert.deepEqual(out, [4400, 3600, 2760, 1980, 1580, 1500, 1450, 3910]);
});

test('experience per minute decides what fits under the caps and the horizon; an area stays together', () => {
  const out = json(`
    local P = ns.Route.Place
    local function s(id, x, y, xp, rel) local p = P(1440, x, y); p.id, p.kind, p.q, p.xp, p.rel = id, "pickup", tonumber(id:sub(2)), xp, rel or 0; return p end
    local here = P(1440, 50, 50)
    ns.Route.MAX_STOPS = 4
    -- (The rule for quest givers right by the character, NEAR_PICKUP, is tested on its own.)
    ns.Route.NEAR_PICKUP = 0
    -- Near and worth little: p1, p2 and p6 (one area). Farther, worth a lot: p3, p4. Far out alone, worth little: p5.
    local stops = { s("p1", 52, 50, 100), s("p2", 53, 50, 100), s("p6", 54, 51, 150), s("p3", 70, 50, 2000), s("p4", 71, 50, 2000), s("p5", 10, 95, 50) }
    local function ids(list) local out = {} for _, k in ipairs(list) do out[#out + 1] = k.id end table.sort(out) return out end
    local kept = ns.Route.Select(stops, here)
    local blocks = {}
    for _, k in ipairs(kept) do blocks[k.id] = k.block end
    ns.Route.MAX_STOPS = 60
    local all, _, info = ns.Route.Select(stops, here)
    local short = ns.Route.Select(stops, here, { horizon = 40 })
    -- In the order: the +2 quest goes late, though it is nearest (its pick-up on passing: route-beside.test.js; moved for the way, its work held back: route-together.test.js).
    ns.Route.BESIDE_YARDS, ns.Route.RELOCATE_MOVES = 0, 0
    local order = {}
    for _, st in ipairs(ns.Route.LocalOrder({ s("p7", 51, 50, 1000, 2), s("p8", 58, 50, 1000, 0), s("p9", 60, 52, 1000, 0) }, here, {})) do order[#order + 1] = st.stop end
    RESULT = ns.Json.Encode({ capped = ids(kept), blocks = blocks, all = ids(all), short = ids(short), minutes = info.minutes, order = order })`);
  // Four places: the valuable area (both of its stops), then the near area's best as far as it fits.
  assert.deepEqual(out.capped, ['p1', 'p3', 'p4', 'p6']);
  assert.equal(out.blocks.p3, out.blocks.p4, 'an area stays together');
  assert.equal(out.blocks.p1, out.blocks.p6);
  // Without the cap, two hours hold them all, the far one worth little too (no "far and worth little" rule).
  assert.deepEqual(out.all, ['p1', 'p2', 'p3', 'p4', 'p5', 'p6']);
  assert.ok(out.minutes <= 120, String(out.minutes));
  // In 40 minutes: the best per minute; the far one worth little does not fit.
  assert.ok(!out.short.includes('p5'), out.short.join());
  assert.ok(out.short.includes('p3') && out.short.includes('p4'), out.short.join());
  assert.deepEqual(out.order, ['p8', 'p9', 'p7']);
});

test('the AI gets each stop\'s level and experience, and the prompt says how to use them', () => {
  const out = json(LEVELS + `
    local r = PLAN(true)
    local p = ns.Route:Payload(r)
    local first
    for _, s in ipairs(p.stops) do if s.id == "o3004" then first = s end end
    RESULT = ns.Json.Encode({ stop = first, cap = p.levelCap, done = (function() for _, s in ipairs(p.stops) do if s.id == "t3100" then return s end end end)() })`);
  assert.equal(out.stop.levelsAbove, -1);
  assert.equal(out.stop.xp, 900);
  assert.equal(typeof out.stop.worth, 'number');
  assert.equal(out.cap, 2);
  assert.equal(out.done.complete, true);
  assert.equal(out.done.levelsAbove, 5);
});

test('levels in the quest log\'s colours, and the difficulty in words, in both languages', () => {
  const out = json(`
    local R = ns.Route
    LEVEL = 45
    local bands = {}
    for _, l in ipairs({ 50, 49, 48, 47, 45, 43, 42, 37, 36, 35 }) do bands[#bands + 1] = l .. ":" .. R.LevelBand(l) .. ":" .. R.LevelColor(l) end
    -- The game's own colour when it gives one, for red, orange and yellow; green and grey stay ours.
    GetQuestDifficultyColor = function() return { r = 1, g = 0.5, b = 0.25 } end
    local game, green, grey = R.LevelColor(48), R.LevelColor(36), R.LevelColor(35)
    local words = {}
    for _, rel in ipairs({ -10, -9, -3, -1, 0, 1, 2, 3 }) do words[#words + 1] = R.DifficultyText(rel) end
    RESULT = ns.Json.Encode({ bands = bands, game = game, green = green, grey = grey, words = words })`);
  // Grey at and below the grey level (35 at 45).
  assert.deepEqual(out.bands, [
    '50:red:ff1919', '49:orange:ff8040', '48:orange:ff8040', '47:yellow:ffff00', '45:yellow:ffff00',
    '43:yellow:ffff00', '42:yellow:ffff00', '37:green:40bf40', '36:green:40bf40', '35:grey:808080',
  ]);
  assert.equal(out.game, 'ff8040');
  assert.equal(out.green, '40bf40');
  assert.equal(out.grey, '808080');
  assert.deepEqual(out.words, [
    'far below you: little experience', '9 levels below you: easy', '3 levels below you: easy', '1 level below you: easy', 'your level',
    '1 level above you: a little harder', '2 levels above you: harder', '3 levels above you: hard',
  ]);
  const es = json(`RESULT = ns.Json.Encode({ ns.Route.DifficultyText(0), ns.Route.DifficultyText(2), ns.Route.DifficultyText(-1) })`, { LOCALE: 'esES' });
  assert.deepEqual(es, ['tu nivel', '2 niveles por encima de ti: más difícil', '1 nivel por debajo de ti: fácil']);
});

test('the level limit\'s button cycles +1, +2, +3, any; the diagnostics show the limit, the count and the worth of the first stops', () => {
  const out = json(LEVELS + `
    local r = PLAN(true)
    ns.UI:Show()
    ns.RouteUI:ShowView()
    local b = ns.RouteUI.viewParts.levelCap
    local texts = { b.text }
    for i = 1, 4 do b.scripts.OnClick(b); ns.RouteUI:RefreshView(); texts[#texts + 1] = b.text end
    local d = ns.Route:Diagnostics()
    RESULT = ns.Json.Encode({ texts = texts, cap = d.levelCap, hard = d.tooHard, worth = d.plan.worth })`);
  assert.deepEqual(out.texts, [
    'Hardest quests: my level +2', 'Hardest quests: my level +3', 'Hardest quests: any level', 'Hardest quests: my level +1', 'Hardest quests: my level +2',
  ]);
  assert.equal(out.cap, 2);
  assert.equal(out.hard, 2, 'the level 48 quest taken on the way (400 yd from an objective of the plan)');
  assert.ok(out.worth.length >= 3);
  assert.match(out.worth[0], /^[opt]\d+ [\d.]+ xp\/min \(\d+ xp( est\.)?(, kills \d+ xp)?, [+-]\d+ levels, [\d.]+ min work\)$/);
});

// Flights across zones: the owner's case. At Gadgetzan; the stop in Dustwallow Marsh; Camp
// Taurajo, Ratchet and the Crossroads known, Brackenwall Village not.
const GADGETZAN = `
  -- (Without QuestieDB here: only this quest, so the zone choice doesn't come into it.)
  LibQuestieDB, QuestDB, Questie, QuestieLoader = nil, nil, nil, nil
  LOG = {}
  GO(1446, 0.5, 0.3, "Tanaris", "Gadgetzan")
  ADD_QUEST(4001, "Razzeric's Tweaking", 1445, 0.6, 0.6)
  ns.Core:CharData().flights[1414].known = { { id = 5 }, { id = 6 }, { id = 7 }, { id = 2 } }
`;

test('flights across zones: the details show the flight that helps, distances into another zone are straight lines', () => {
  const out = json(GADGETZAN + `
    local r = PLAN(true)
    local i
    for n, st in ipairs(r.steps) do if st.stop == "o4001" then i = n end end
    RESULT = ns.Json.Encode({ order = KINDS(r), details = ns.Route:Details(i), row = ns.Route:Rows()[i].distText })`);
  // The local planner flies: walking to Camp Taurajo's flight point and from it saves more than a third.
  assert.match(out.order, /^fly:5>6,objective:o4001/);
  assert.deepEqual(out.details.where, [
    'Where: Dustwallow Marsh (60, 60)',
    'From you: 7,299 yd in a straight line, to the north',
    'By flight: from Gadgetzan, Tanaris (right here) to Camp Taurajo, The Barrens, then 3,960 yd in a straight line, to the south-east.',
    'Nearest flight point: Brackenwall Village, Dustwallow Marsh (you don\'t know it yet: pick it up when you pass).',
  ]);
  assert.equal(out.details.how, 'After landing at Camp Taurajo, The Barrens: 3,960 yd in a straight line, to the south-east.');
  assert.equal(out.row, '7,299 yd, straight line');
});

test('flights across zones: a third saved is enough between zones, half within one; the AI gets the nearest known flight points', () => {
  const out = json(GADGETZAN + `
    local r = PLAN(true)
    local P = ns.Route.Place
    local flights = ns.Route.KnownFlights(P(1446, 50, 30))
    -- The same distances within one zone would need half saved: no flight.
    local here, stop = P(1446, 50, 30), P(1445, 60, 60)
    local cross = ns.Route.FlightOption(here, stop, flights) ~= nil
    stop.zone = "Tanaris"
    local same = ns.Route.FlightOption(here, stop, flights) ~= nil
    local p = ns.Route:Payload(r)
    local s
    for _, x in ipairs(p.stops) do if x.id == "o4001" then s = x end end
    RESULT = ns.Json.Encode({ cross = cross, same = same, near = s.nearestFlight, you = p.flightNearYou })`);
  assert.equal(out.cross, true);
  assert.equal(out.same, false);
  assert.deepEqual(out.near, { id: 6, name: 'Camp Taurajo, The Barrens', yards: 3960 });
  assert.deepEqual(out.you, { id: 5, name: 'Gadgetzan, Tanaris', yards: 0 });
});

// Zones: lower content first ---------------------------------------------------------------

// The owner's example: level 45, standing at the edge of Feralas; Thousand Needles has quests at
// 42-45, Tanaris at 45-50 (48 and 50 above the +2 limit), both about as far.
const TWO_ZONES = `
  LEVEL = 45
  LOG = {}
  GO(1444, 0.95, 0.5, "Feralas")
  for i, l in ipairs({ 42, 43, 44, 45 }) do ADD_QUEST(5000 + i, "Needles " .. l, 1441, 0.9 + i * 0.01, 0.95, false, l) end
  for i, l in ipairs({ 45, 46, 47, 48, 50 }) do ADD_QUEST(5100 + i, "Tanaris " .. l, 1446, 0.05 + i * 0.01, 0.05, false, l) end
`;

test('zones: lower-level content first (the owner\'s example), each zone finished before the next', () => {
  const out = json(TWO_ZONES + `
    local r = PLAN(true)
    local zones = {}
    for _, st in ipairs(r.steps) do
      local s = st.stop and r.stops[st.stop]
      if s and zones[#zones] ~= s.zone then zones[#zones + 1] = s.zone end
    end
    local o = {}
    for _, z in ipairs(r.outlook) do o[#o + 1] = { z.name, z.order, z.chosen, z.quests, z.min, z.max, z.mid, z.why } end
    RESULT = ns.Json.Encode({ zones = zones, outlook = o })`);
  assert.deepEqual(out.outlook, [
    ['Thousand Needles', 1, true, 4, 42, 45, 43.5, 'lower'],
    ['Tanaris', 2, true, 3, 45, 47, 46, 'higher'],
  ]);
  // Blocks: all of Thousand Needles, then Tanaris.
  assert.deepEqual(out.zones, ['Thousand Needles', 'Tanaris']);
});

test('zones: a near rich zone comes before a far thin low-level one, which only fills what the horizon leaves', () => {
  const run = (minutes) => json(`
    ${minutes ? `ns.Route.PLAN_MAX_MINUTES = ${minutes}` : ''}
    LEVEL = 45
    LOG = {}
    GO(1441, 0.9, 0.9, "Thousand Needles")
    for i = 1, 2 do ADD_QUEST(5200 + i, "Desolace " .. i, 1443, 0.5, 0.5, false, 42) end
    for i = 1, 5 do ADD_QUEST(5300 + i, "Tanaris " .. i, 1446, 0.1 + i * 0.02, 0.1, false, 45) end
    local r = PLAN(true)
    local o = {}
    for _, z in ipairs(r.outlook) do o[#o + 1] = { z.name, z.chosen or false, z.why } end
    RESULT = ns.Json.Encode(o)`);
  assert.deepEqual(run(), [['Tanaris', true, 'lower'], ['Desolace', true, 'lower']]);
  assert.deepEqual(run(40), [['Tanaris', true, 'lower'], ['Desolace', false, 'horizon']]);
});

test('zones: what is at hand in the current zone comes first; a not-started quest 2 levels above is done here, nothing waits', () => {
  const out = json(`
    LEVEL = 45
    LOG = {}
    GO(1446, 0.5, 0.3, "Tanaris", "Gadgetzan")
    ADD_QUEST(5401, "Done Here", 1446, 0.52, 0.3, true, 47)
    ADD_QUEST(5402, "Easy Here", 1446, 0.6, 0.4, false, 44)
    ADD_QUEST(5403, "Hard Here", 1446, 0.7, 0.4, false, 47)
    for i, l in ipairs({ 42, 43, 44 }) do ADD_QUEST(5500 + i, "Needles " .. l, 1441, 0.9, 0.9 - i * 0.01, false, l) end
    local r = PLAN(true)
    local zones = {}
    for _, st in ipairs(r.steps) do
      local s = st.stop and r.stops[st.stop]
      if s then zones[#zones + 1] = s.id end
    end
    RESULT = ns.Json.Encode({ order = zones, waiting = r.waiting or false, line = ns.RouteUI:ViewData().leftOut or "", hard = r.stops.o5403 ~= nil })`);
  // At hand in Tanaris, the +2 quest too (the waiting rule is retired); then Thousand Needles.
  assert.deepEqual(out.order.slice(0, 5).sort(), ['o5402', 'o5403', 't5401', 't5402', 't5403']);
  assert.ok(out.order.slice(5).every((id) => /^[ot]55/.test(id)), out.order.join());
  assert.equal(out.hard, true);
  assert.equal(out.waiting, false);
  assert.doesNotMatch(out.line, /wait/);
});

test('zones: a zone can be the destination for what can be picked up there, with nothing in the log', () => {
  const out = json(`
    -- The Barrens' quests are only to pick up (Kolkar Leaders out of the log), each with its work.
    table.remove(LOG, 4) ; table.remove(LOG, 3)
    NPCS[9850] = { name = "Kolkar Leader", spawns = { [17] = { { 40, 20 }, { 41, 20 } } } }
    QUESTS[850].objectives = { { { 9850 } } }
    local r = PLAN(true)
    local barrens
    for _, z in ipairs(r.outlook) do if z.name == "The Barrens" then barrens = z end end
    local picks = {}
    for _, st in ipairs(r.steps) do
      local s = st.stop and r.stops[st.stop]
      if s and s.zone == "The Barrens" then picks[#picks + 1] = s.id end
    end
    table.sort(picks)
    RESULT = ns.Json.Encode({ barrens = { barrens.log, barrens.pickups, barrens.min, barrens.max, barrens.chosen }, picks = picks })`);
  // QuestieDB's outlook for the Barrens: Kolkar Leaders (25) and Barrens Errand (24), near by air.
  assert.deepEqual(out.barrens, [0, 2, 24, 25, true]);
  assert.deepEqual(out.picks, ['o850', 'p850', 'p851', 't850', 't851']);
});

test('zones: a re-sort keeps the zone blocks, unless the character has gone on to a later zone', () => {
  const out = json(TWO_ZONES + `
    local r = PLAN(true)
    local function zones()
      local list = {}
      for _, st in ipairs(r.steps) do
        local s = not st.state and st.stop and r.stops[st.stop]
        if s and list[#list] ~= s.zone then list[#list + 1] = s.zone end
      end
      return list
    end
    local a = {}
    -- Out of order inside Thousand Needles: still Thousand Needles first.
    GO(1441, 0.93, 0.95, "Thousand Needles")
    COMPLETE[5003] = true
    FIRE("QUEST_LOG_UPDATE")
    a.inBlock = zones()
    a.trigger = r.resorted and r.resorted.trigger
    -- Gone to Tanaris and done one there: Tanaris becomes the current block.
    GO(1446, 0.07, 0.05, "Tanaris")
    COMPLETE[5102] = true
    FIRE("QUEST_LOG_UPDATE")
    a.moved = zones()
    RESULT = ns.Json.Encode(a)`);
  assert.equal(out.trigger, 'out of order');
  assert.deepEqual(out.inBlock, ['Thousand Needles', 'Tanaris']);
  assert.deepEqual(out.moved, ['Tanaris', 'Thousand Needles']);
});

test('zones: the outlook\'s numbers from the quest database, the "Zones ahead" lines in both languages, the request and the diagnostics', () => {
  const script = TWO_ZONES + `
    local r = PLAN(true)
    local v = ns.RouteUI:ViewData()
    local p = ns.Route:Payload(r)
    local stop
    for _, s in ipairs(p.stops) do if s.id == "o5101" then stop = s end end
    RESULT = ns.Json.Encode({ zones = v.zones, ai = p.zoneOutlook, zoneOrder = stop.zoneOrder, diag = ns.Route:Diagnostics().outlook })`;
  const out = json(script);
  // The zones in the plan's order, each with its experience per hour by the time
  // model (which counts Route.ZONE_CHANGE_MIN, half a minute, for each leg into another zone).
  assert.equal(out.zones, [
    'Zones ahead:',
    '|cff66ccff>|r Thousand Needles (42-45) · 4 quests · about 3,600 XP, 9,015 XP/hour · lower content first',
    '|cff66ccff>|r Tanaris (45-47) · 3 quests · about 2,700 XP, 6,367 XP/hour · higher content, after the lower',
  ].join('\n'));
  assert.deepEqual(out.ai[0], { zone: 'Thousand Needles', levels: '42-45', quests: 4, inLog: 4, toPickUp: 0, xp: 3600, yards: 6111, inRoute: true, order: 1, why: 'lower',
    xpPerHour: 9015 });
  assert.equal(out.zoneOrder, 2);
  assert.deepEqual(out.diag, ['1. Thousand Needles 42-45, 4 quests, 3600 xp, 6111 yd, lower, in route, 9015 xp/h', '2. Tanaris 45-47, 3 quests, 2700 xp, 6805 yd, higher, in route, 6367 xp/h']);
  const es = json(script, { LOCALE: 'esES' });
  assert.equal(es.zones.split('\n')[0], 'Zonas por delante:');
  assert.equal(es.zones.split('\n')[1], '|cff66ccff>|r Thousand Needles (42-45) · 4 misiones · unos 3.600 PX, 9.015 PX/hora · contenido más bajo primero');
  // The quest database's own numbers for a zone (QuestHelp:ZoneOutlook).
  const db = json(`
    local o = ns.QuestHelp:ZoneOutlook(nil, { ["The Barrens"] = true, Ashenvale = true }, { cap = 2 })
    local all = ns.QuestHelp:ZoneOutlook(nil, { Ashenvale = true }, { cap = 2, group = true, grey = true })
    RESULT = ns.Json.Encode({ barrens = { o["The Barrens"].n, o["The Barrens"].levels }, ashenvale = { o.Ashenvale.n, o.Ashenvale.levels },
      withOptions = { all.Ashenvale.n, all.Ashenvale.levels }, rows = #o["The Barrens"].rows })`);
  // (Kolkar Leaders is in the log, so not to pick up.)
  assert.deepEqual(db.barrens, [1, [24]]);
  assert.equal(db.rows, 1);
  // The dungeon quest counts (for the route to say it leaves it out); the grey
  // one only with its option ("group" is no option: ignored).
  assert.deepEqual(db.ashenvale, [2, [25, 25]]);
  assert.deepEqual(db.withOptions, [3, [12, 25, 25]]);
});

// Grey quests: one rule, what the player sees ---------------------------------------------
// Grey at and below the grey level (QuestHelp.GreyLevel, the classic rule Questie draws by);
// the game's trivial range only says where the experience starts to drop.

test('grey: the grey level, by the classic rule (38 at 48)', () => {
  const out = json(`
    local G = ns.QuestHelp.GreyLevel
    LEVEL = 48
    RESULT = ns.Json.Encode({ G(48), G(46), G(45), G(30), G(10), G(5), G(60), G() })`);
  assert.deepEqual(out, [38, 36, 35, 22, 4, 0, 51, 38], 'the last: the character\'s level by default');
});

// Level 46 (grey level 36); a level 36 quest in the log and one to pick up in Ashenvale; a
// complete one at 36; and one to pick up at 37, just above the grey level.
const GREY = (setup) => `
  LEVEL = 46
  ${setup}
  QUESTS[6000] = { name = "Ghost-o-plasm Round Up", zoneOrSort = 331, questLevel = 36, requiredLevel = 32, requiredRaces = 0, startedBy = { { 901 } } }
  QUESTS[6003] = { name = "Just Green", zoneOrSort = 331, questLevel = 37, requiredLevel = 33, requiredRaces = 0, startedBy = { { 901 } } }
`;
const GREY_LOG = `
  ADD_QUEST(6001, "Old Errand At 36", 1440, 0.55, 0.5, false, 36)
  ADD_QUEST(6002, "Done At 36", 1440, 0.56, 0.5, true, 36)
`;
const greyRun = (setup, script, globals) => runLua(GREY(setup) + BOOT + GREY_LOG + script, globals, ROUTE_FILES, ROUTE_PRELUDE);
// Is a quest offered in the chat's list, and in the zone outlook's rows for Ashenvale?
const OFFERED = `
  local function offered(id)
    for _, z in ipairs(ns.QuestHelp:Snapshot().availableQuests or {}) do for _, q in ipairs(z.quests or {}) do if q.id == id then return true end end end
    return false
  end
  local function inOutlook(id)
    local z = (ns.QuestHelp:ZoneOutlook(nil, { Ashenvale = true }, {}) or {}).Ashenvale
    for _, row in ipairs(z and z.rows or {}) do if row.id == id then return true end end
    return false
  end
`;

test('grey: at the grey level (36 at 46) a quest is grey everywhere, left out with the option off; one level above is green everywhere', () => {
  const out = JSON.parse(greyRun('UnitQuestTrivialLevelRange = function() return 6 end', OFFERED + `
    local r = PLAN(true)
    local a = { o6001 = r.stops.o6001 ~= nil, t6002 = r.stops.t6002 ~= nil, p6000 = r.stops.p6000 ~= nil, p6003 = r.stops.p6003 ~= nil,
      grey = r.excluded.grey, dungeon = r.excluded.dungeon, greenLeft = r.excluded.green or 0, chat = offered(6000), chatGreen = offered(6003), outlook = inOutlook(6000), outlookGreen = inOutlook(6003),
      band = ns.Route.LevelBand(36), bandGreen = ns.Route.LevelBand(37), words = ns.Route.DifficultyText(-10, 36),
      wordsGreen = ns.Route.DifficultyText(-9, 37), xp = ns.Route.EstimateXp(36, 46) }
    local d = ns.Route:Diagnostics()
    a.range, a.from, a.greyLevel = d.trivialRange, d.trivialFrom, d.greyLevel
    -- With the option on: kept, and drawn grey.
    ns.Route:SetOption("grey", true)
    r = PLAN(true)
    a.on = r.stops.o6001 ~= nil
    a.color = ns.Route.LevelColor(36)
    RESULT = ns.Json.Encode(a)`));
  assert.equal(out.o6001, false, 'left out with the option off');
  assert.equal(out.t6002, true, 'a complete quest is handed in whatever its colour');
  assert.equal(out.p6000, false);
  assert.equal(out.chat, false, 'the chat\'s list of quests to pick up agrees');
  assert.equal(out.outlook, false, 'and the zone outlook');
  assert.equal(out.band, 'grey');
  assert.equal(out.words, 'far below you: little experience');
  // One level above the grey level: green, not grey. Nine below and with no
  // place known for its work, "Green quests: only on the way" leaves it out
  // as green (it was in the plan before that option).
  assert.equal(out.p6003, false, 'one level above the grey level: green, left to the on-the-way rule');
  assert.equal(out.greenLeft, 1, 'counted as green, not as grey');
  // (Six, and the group quest at 25: easy, but grey, so left
  // out as grey with that option off before the on-the-way rule.)
  assert.deepEqual([out.grey, out.dungeon], [7, 1], 'the grey count as before the green option, with the group quest at 25; the dungeon quest by its kind');
  assert.equal(out.chatGreen, true);
  assert.equal(out.outlookGreen, true);
  assert.equal(out.bandGreen, 'green');
  assert.equal(out.wordsGreen, '9 levels below you: easy');
  assert.equal(out.xp, 1400, 'four levels past the trivial range of 6: half of 2,800');
  assert.equal(out.range, 6);
  assert.equal(out.from, 'UnitQuestTrivialLevelRange');
  assert.equal(out.greyLevel, 36);
  assert.equal(out.on, true);
  assert.equal(out.color, '808080');
});

test('grey: the trivial range (UnitQuestTrivialLevelRange, else GetQuestGreenRange, else 8) changes the experience, not grey', () => {
  const green = JSON.parse(greyRun('GetQuestGreenRange = function() return 6 end', `
    local r = PLAN(true)
    local d = ns.Route:Diagnostics()
    RESULT = ns.Json.Encode({ kept = r.stops.o6001 ~= nil, from = d.trivialFrom, band = ns.Route.LevelBand(36), xp = ns.Route.EstimateXp(36, 46) })`));
  assert.deepEqual(green, { kept: false, from: 'GetQuestGreenRange', band: 'grey', xp: 1400 });
  const none = JSON.parse(greyRun('', OFFERED + `
    local r = PLAN(true)
    local d = ns.Route:Diagnostics()
    RESULT = ns.Json.Encode({ kept = r.stops.o6001 ~= nil, pickup = r.stops.p6000 ~= nil, chat = offered(6000), from = d.trivialFrom, range = d.trivialRange,
      band = ns.Route.LevelBand(36), words = ns.Route.DifficultyText(-10, 36), xp = ns.Route.EstimateXp(36, 46), green = r.stops.p6003 ~= nil,
      greenLeft = r.excluded.green or 0 })`));
  // 10 below, within a range of 8 or not, grey all the same; two levels past the range: 60%.
  // (The green one at 37: left out as green, only on the way, since that option.)
  assert.deepEqual(none, { kept: false, pickup: false, chat: false, from: 'default', range: 8, band: 'grey', words: 'far below you: little experience',
    xp: 1680, green: false, greenLeft: 1 });
});

test('grey: the game\'s own colour no longer decides; the diagnostics show it and Questie\'s at the grey level and one above', () => {
  const game = `
    GetQuestGreenRange = function() return 8 end
    QuestDifficultyColors = { trivial = { r = 0.5, g = 0.5, b = 0.5 }, standard = { r = 0.25, g = 0.75, b = 0.25 } }
    GetQuestDifficultyColor = function(level) if level <= 37 then return QuestDifficultyColors.trivial end return QuestDifficultyColors.standard end
  `;
  const out = JSON.parse(greyRun(game, `
    local r = PLAN(true)
    local d = ns.Route:Diagnostics()
    local a = { green = r.stops.p6003 ~= nil, greenLeft = r.excluded.green or 0, grey = r.stops.o6001 ~= nil, band = ns.Route.LevelBand(37),
      words = ns.Route.DifficultyText(-9, 37),
      colour = ns.Route.LevelColor(37), greyLevel = d.greyLevel, check = d.greyCheck, gameColour = d.gameColour or false }
    -- Questie's QuestieLib, as Questie has it (a method: called with the module).
    local lib = {}
    function lib:GetDifficultyColorPercent(level)
      assert(self == lib)
      if level <= 36 then return 0.75, 0.75, 0.75 end
      return 0.25, 0.75, 0.25
    end
    local import = QuestieLoader.ImportModule
    QuestieLoader.ImportModule = function(loader, name) if name == "QuestieLib" then return lib end return import(loader, name) end
    a.questie = ns.Route:Diagnostics().greyCheck
    -- One that fails, and a client without the game's colour.
    function lib:GetDifficultyColorPercent() error("boom") end
    GetQuestDifficultyColor = nil
    a.neither = ns.Route:Diagnostics().greyCheck
    RESULT = ns.Json.Encode(a)`));
  // (The green one at 37: left out as green, only on the way, since that option; not as grey.)
  assert.deepEqual(out, {
    green: false, greenLeft: 1, grey: false, band: 'green', words: '9 levels below you: easy', colour: '40bf40', greyLevel: 36, gameColour: false,
    check: '36: game 0.50 0.50 0.50, questie none; 37: game 0.50 0.50 0.50, questie none',
    questie: '36: game 0.50 0.50 0.50, questie 0.75 0.75 0.75; 37: game 0.50 0.50 0.50, questie 0.25 0.75 0.25',
    neither: '36: game none, questie none; 37: game none, questie none',
  });
});

test('a flight row says where it goes first, so a cut row still shows it', () => {
  const out = json(`
    local r = PLAN(true)
    local rows = ns.Route:Rows()
    local es = ns.Route:Rows()
    RESULT = ns.Json.Encode({ title = rows[4].title })`);
  assert.equal(out.title, 'to Crossroads, The Barrens (from Splintertree Post, Ashenvale)');
  const es = json(`
    local r = PLAN(true)
    RESULT = ns.Json.Encode({ marker = ns.Route:Rows()[4].marker, title = ns.Route:Rows()[4].title })`, { LOCALE: 'esES' });
  assert.deepEqual(es, { marker: 'Volar', title: 'a Crossroads, The Barrens (desde Splintertree Post, Ashenvale)' });
});

// Skipping a step skips what depends on it ---------------------------------------------------

// The route with Wood for the Front's objective between its pick-up and its turn-in (as a plan can have).
const WITH_CHAIN = `
  local r = PLAN(true)
  local P = ns.Route.Place
  local o = P(1440, 62, 52)
  o.id, o.kind, o.q, o.title, o.lvl = "o100", "objective", 100, "Wood for the Front", 25
  r.stops.o100 = o
  r.stops.t100.handInOnly, r.stops.t100.afterObjective = nil, true
  table.insert(r.steps, 3, { kind = "objective", stop = "o100" })
  for n, st in ipairs(r.steps) do st.n = n end
  local function S(id) for _, st in ipairs(r.steps) do if st.stop == id then return st.state, st.skippedWith end end end
`;

test('skip: skipping a pick-up skips its objective and turn-in, marked as skipped with it; un-skipping brings back exactly those', () => {
  const out = json(WITH_CHAIN + `
    local a = {}
    -- Barrens Errand skipped by hand earlier: never brought back by another step.
    ns.Route:Skip(8)
    SlashCmdList.FOREVERAICOMPANION("route skip") -- the current step: Warsong Supplies' turn-in (no dependents)
    ns.Route:Skip(2) -- Wood for the Front's pick-up
    a.after = { { S("p100") }, { S("o100") }, { S("t100") }, { S("p851") } }
    local rows = ns.Route:Rows()
    a.row = ns.RouteUI.RowSub(rows[3])
    -- Un-skip the pick-up: its objective and turn-in come back; Barrens Errand stays skipped.
    ns.Route:Unskip(2)
    a.back = { S("p100") or "todo", S("o100") or "todo", S("t100") or "todo", S("p851") }
    -- A dependent un-skipped on its own leaves the others as they are.
    ns.Route:Skip(2)
    ns.Route:Unskip(3)
    a.alone = { (S("p100")), S("o100") or "todo", (S("t100")) }
    RESULT = ns.Json.Encode(a)`);
  assert.deepEqual(out.after, [['skipped'], ['skipped', 'p100'], ['skipped', 'p100'], ['skipped']]);
  assert.match(out.row, /skipped with its pick-up$/);
  assert.deepEqual(out.back, ['todo', 'todo', 'todo', 'skipped']);
  assert.deepEqual(out.alone, ['skipped', 'todo', 'skipped']);
});

test('skip: skipping an objective skips its turn-in; the game overrides a skip when the quest is picked up anyway', () => {
  const out = json(WITH_CHAIN + `
    local a = {}
    ns.Route:Skip(6) -- Kolkar Leaders' objective
    a.objective = { { S("o850") }, { S("t850") } }
    a.row = ns.RouteUI.RowSub(ns.Route:Rows()[7])
    -- Wood for the Front skipped with its steps, then picked up anyway.
    ns.Route:Skip(2)
    ACCEPT(100, "Wood for the Front")
    a.picked = { S("p100"), S("o100") or "todo", S("t100") or "todo" }
    -- ...and then done as usual.
    COMPLETE[100] = true
    FIRE("QUEST_LOG_UPDATE")
    a.done = S("o100")
    RESULT = ns.Json.Encode(a)`);
  assert.deepEqual(out.objective, [['skipped'], ['skipped', 'o850']]);
  assert.match(out.row, /skipped with its objective$/);
  assert.deepEqual(out.picked, ['done', 'todo', 'todo']);
  assert.equal(out.done, 'done');
});

test('skip: a re-sort keeps the steps skipped with a pick-up out of the remaining ones; Spanish wording', () => {
  const out = json(WITH_CHAIN + `
    ns.Route:Skip(2)
    -- Barrens Errand picked up ahead of the plan: a re-sort.
    GO(1413, 0.515, 0.303, "The Barrens")
    ACCEPT(851, "Barrens Errand", 24)
    local remaining = {}
    for _, st in ipairs(r.steps) do if not st.state and st.stop then remaining[#remaining + 1] = st.stop end end
    RESULT = ns.Json.Encode({ trigger = r.resorted and r.resorted.trigger, remaining = remaining, o = { S("o100") }, t = { S("t100") } })`);
  assert.equal(out.trigger, 'out of order');
  assert.ok(!out.remaining.includes('o100') && !out.remaining.includes('t100'), out.remaining.join());
  assert.deepEqual(out.o, ['skipped', 'p100']);
  assert.deepEqual(out.t, ['skipped', 'p100']);
  const es = json(WITH_CHAIN + `
    ns.Route:Skip(2)
    RESULT = ns.Json.Encode({ ns.RouteUI.RowSub(ns.Route:Rows()[3]) })`, { LOCALE: 'esES' });
  assert.match(es[0], /saltada junto con su recogida$/);
});

// "Plan" on the tracker ---------------------------------------------------------------------

test('the tracker\'s Plan: the view\'s "Plan again", disabled while under way, and what it is doing in a line of its own', () => {
  const out = json(`
    local r = PLAN(true)
    local t = ns.RouteUI.trackerParts
    local a = { header = t.header.text, plan = t.plan.label.text }
    -- The same planning as the view's button: Route:Plan(false).
    local calls = {}
    local real = ns.Route.Plan
    ns.Route.Plan = function(self, localOnly) calls[#calls + 1] = tostring(localOnly); return real(self, localOnly) end
    t.plan.scripts.OnClick()
    a.calls = calls
    a.planning = { t.plan.label.text, t.plan.alpha, t.status.text }
    -- A second click while it is under way starts nothing.
    t.plan.scripts.OnClick()
    a.secondCalls = #calls
    for i = 1, 400 do if not ns.Route.building then break end RUN_FRAMES(1) end
    for i = 1, 300 do if not ns.Core.working then break end RUN_FRAMES(1) end
    r = ns.Route:Current()
    ns.RouteUI:RefreshTracker()
    -- (On the spot the last plan stays: said first, for a few seconds.)
    a.stays = { r.ai and r.ai.state, t.status.text, t.plan.label.text }
    NOW = NOW + 10
    ns.RouteUI:RefreshTracker()
    a.asking = { r.ai and r.ai.state, t.status.text, t.plan.label.text }
    -- The AI's order arrives: said for a few seconds, then the line goes.
    ns.Route:OnResult({ id = r.ai.id, ok = true, model = "AI", data = { steps = { { kind = "pickup", stop = "p100" } } } })
    ns.RouteUI:RefreshTracker()
    a.arrived = { t.status.text, t.plan.label.text }
    NOW = NOW + 10
    ns.RouteUI:RefreshTracker()
    a.later = t.status.shown
    -- Out of date shows on that line too, not in the header.
    r.stale = { why = "questie" }
    ns.RouteUI:RefreshTracker()
    a.stale = { t.header.text, t.status.text }
    -- A failure: the reason, shortened.
    r.ai = { state = "failed", error = "The AI did not answer with a route the app could read, after a long wait.", failedAt = time() }
    ns.RouteUI:RefreshTracker()
    a.failed = t.status.text
    RESULT = ns.Json.Encode(a)`);
  assert.equal(out.header, 'Route 0/8');
  assert.equal(out.plan, 'Plan');
  assert.deepEqual(out.calls, ['false'], 'the view\'s "Plan again": local order, then the AI');
  assert.deepEqual(out.planning, ['...', 0.5, '|cff66ccffPlanning the route...|r']);
  assert.equal(out.secondCalls, 1);
  assert.deepEqual(out.stays, ['asking', '|cff66ccffNothing better found: your plan stays.|r', '...']);
  assert.deepEqual(out.asking, ['asking', '|cff66ccffAsking the AI...|r', '...']);
  assert.deepEqual(out.arrived, ['|cff66ccffThe AI\'s order arrived.|r', 'Plan']);
  assert.equal(out.later, false);
  // (The AI's order with its way worked out again: the flight to the Crossroads in it.)
  assert.equal(out.stale[0], 'Route 0/8', 'the header stays short');
  assert.match(out.stale[1], /out of date/);
  assert.match(out.failed, /AI order not used \(The AI did not answer with a route[^)]*\.\.\.\): local order kept\./);
});

test('the tracker\'s Plan in Spanish, and on a complete route', () => {
  const out = json(`
    local r = PLAN(true)
    for _, st in ipairs(r.steps) do st.state = "done" end
    ns.RouteUI:RefreshTracker()
    local t = ns.RouteUI.trackerParts
    local a = { shown = ns.RouteUI.tracker:IsShown(), current = t.current.text, plan = t.plan.label.text, planShown = t.plan.shown }
    t.plan.scripts.OnClick()
    a.building = ns.Route.building
    RESULT = ns.Json.Encode(a)`, { LOCALE: 'esES' });
  assert.equal(out.shown, true);
  assert.equal(out.current, '¡Ruta completa! Planea de nuevo para la siguiente parte.');
  assert.equal(out.plan, 'Planear');
  assert.notEqual(out.planShown, false);
  assert.equal(out.building, true, 'pressing it on a complete route plans the next part');
});
