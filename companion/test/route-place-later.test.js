// Stops the game gives a place for only later (Route.lua: Route:PlaceFromGame,
// Route:CheckPlaces): the game's place for a quest (its area on its map, its
// next waypoint) may come a moment after the quest is accepted. The owner's
// case (addon 1.30.0): "Scarlet Diversions", a predicted follow-up whose work
// QuestieDB has no place for, picked up at the Bulwark; the route never took
// its objective in and sent the character on to Hillsbrad. (Such a follow-up
// is no longer predicted: a quest to pick up comes only with its work.) Each
// zone map is 4000 yd across: one map unit is 40 yd.
import test from 'node:test';
import assert from 'node:assert/strict';
import { runLua } from './helpers.js';
import { BOOT, ROUTE_FILES, ROUTE_PRELUDE } from './route-game.js';

const lua = (script, globals = {}, before = '') => runLua(before + BOOT + script, globals, ROUTE_FILES, ROUTE_PRELUDE);
const json = (script, globals, before) => JSON.parse(lua(script, globals, before));

// A camp in Ashenvale (level 48, at 50, 50): "Home on the Range" is complete
// and handed in at the camp; that opens "Scarlet Diversions" from Kroum next
// to its ender, whose one target (a tent) QuestieDB has no spawn for. Four
// jobs in the Barrens, a flight away, fill the rest of the plan.
const CAMP = `
  for k in pairs(QUESTS) do QUESTS[k] = nil end
  LOG = {}
  LEVEL = 48
  MAP, POS, ZONE, SUBZONE = 1440, { 0.5, 0.5 }, "Ashenvale", "Camp"
  function GIVER(id, name, x, y, area) NPCS[id] = { name = name, friendlyToFaction = "H", spawns = { [area or 331] = { { x, y } } } } end
  function OFFER(id, name, level, giver, extra, zone)
    QUESTS[id] = QUEST_ROW(name, zone or 331, level, giver, extra)
    QUESTS[id].requiredLevel = 40
  end
  ADD_QUEST(700, "Home on the Range", 1440, 0.50, 0.52, true, 48)
  NPCS[9700].spawns = { [331] = { { 51, 50 } } }
  NEXT_WAYPOINT[700] = { 1440, 0.51, 0.50 }
  GIVER(8700, "Kroum", 51.25, 50)
  OBJECTS[60000] = { name = "Command Tent" }
  OFFER(704, "Scarlet Diversions", 48, 8700, { preQuestSingle = { 700 }, objectives = { nil, { { 60000 } } }, finishedBy = { { 8700 } } })
  for i = 1, 4 do
    GIVER(41000 + i, "Barrens Giver " .. i, 50 + i, 30, 17)
    NPCS[51000 + i] = { name = "Barrens Beast " .. i, spawns = { [17] = { { 53 + i, 30 }, { 54 + i, 30 } } } }
    OFFER(2100 + i, "Barrens Job " .. i, 48, 41000 + i, { objectives = { { { 51000 + i } } }, finishedBy = { { 41000 + i } } }, 17)
  end
  function STEP_OF(r, id) for k, st in ipairs(r.steps) do if st.stop == id then return k end end end
  function FIRST_FLY(r) for k, st in ipairs(r.steps) do if st.kind == "fly" and not st.state then return k end end end
  -- Frames until the route has ticked that many seconds.
  function WAIT(seconds) RUN_FRAMES(math.floor(seconds / 0.016) + 1) end
  -- The game's place for Scarlet Diversions: south-west of the camp, 1100 yd away.
  function POI_704() UIMAP[704] = 1440; ONMAP[1440] = { { questID = 704, x = 0.3, y = 0.7 } } end
`;

test('a follow-up with no place for its work is not planned; picked up anyway before the game has its place, it joins the route once the game gives one, before the far jobs', () => {
  const run = (locale) => json(`
    local r = PLAN(true)
    local a = { planned = r.stops.p704 ~= nil or r.stops.o704 ~= nil, chains = ns.Route:Diagnostics().chainLeftOut or false }
    TURN_IN(700)
    WAIT(5)
    -- Accepted: the game has no place for it yet.
    ACCEPT(704, "Scarlet Diversions", 48)
    a.atAccept = { o = r.stops.o704 ~= nil, note = ns.Route:AsideText(r) or false, waiting = ns.Route:Diagnostics().waitingForPlace or false }
    WAIT(6)
    a.stillNone = r.stops.o704 == nil
    -- The game's place comes.
    POI_704()
    WAIT(6)
    local o = r.stops.o704
    a.o704 = o and { o.map, o.x, o.y, o.zone } or false
    a.t704 = r.stops.t704 ~= nil
    local i, fly = STEP_OF(r, "o704"), FIRST_FLY(r)
    a.beforeFly = (i and fly and i < fly) or false
    a.kinds = KINDS(r)
    a.trigger = r.resorted and r.resorted.trigger or false
    a.noteAfter = ns.Route:AsideText(r) or false
    a.added = r.added or false
    local d = ns.Route:Diagnostics()
    a.placedLater = d.placedLater or false
    a.waitingAfter = d.waitingForPlace or false
    a.left = ns.RouteUI:ViewData().leftOut or ""
    RESULT = ns.Json.Encode(a)`, { LOCALE: locale }, CAMP);
  const en = run('enUS');
  assert.equal(en.planned, false, 'QuestieDB has no place for its work: never only picked up, so not planned');
  assert.deepEqual(en.chains, ['704 Scarlet Diversions (48) after 700: no place for its work']);
  assert.equal(en.atAccept.o, false, 'no place yet: not in the route');
  assert.match(en.atAccept.note, /^You picked up Scarlet Diversions: where it goes isn't known yet/);
  assert.equal(en.atAccept.waiting, '704 Scarlet Diversions');
  assert.equal(en.stillNone, true);
  assert.deepEqual(en.o704, [1440, 30, 70, 'Ashenvale'], 'the game\'s place');
  assert.equal(en.t704, true, 'its hand-in at the giver QuestieDB knows');
  assert.equal(en.beforeFly, true, 'worked before the flight to the Barrens: ' + en.kinds);
  assert.match(en.kinds, /turnin:t700=done,objective:o704,turnin:t704,fly:/);
  assert.equal(en.trigger, 'placed');
  assert.equal(en.noteAfter, false, 'in the route now: no longer named as left out');
  assert.deepEqual(en.added, ['Scarlet Diversions']);
  assert.match(en.placedLater, /704 Scarlet Diversions joined \(Ashenvale\)/);
  assert.equal(en.waitingAfter, false);
  assert.match(en.left, /Added on the way: Scarlet Diversions\./);
  const es = run('esES');
  assert.equal(es.beforeFly, true);
  assert.match(es.left, /Scarlet Diversions/);
});

// The stand-in's world (route-game.js): at Splintertree Post with a quest in
// the Barrens. "Hidden Errand" is in the log when the plan is made, but the
// game has no place for its objective yet (QuestieDB knows only its ender,
// south-west of the post); "Lost Letter" is complete, with no waypoint yet
// and no ender in QuestieDB. Then the game moves Kolkar Leaders' place
// 2,000 yd east on the Barrens' map (QuestieDB has no place for its work).
const NO_PLACE = `
  ADD_QUEST(880, "Hidden Errand", 1440, 0.3, 0.7)
  UIMAP[880] = nil
  table.remove(ONMAP[1440])
  LOG[#LOG + 1] = { id = 881, title = "Lost Letter", level = 25 }
  COMPLETE[881] = true
  QUESTS[881] = QUEST_ROW("Lost Letter", 331, 25, 900)
  -- The game's places, once it has them; and Kolkar Leaders' area moved on the map.
  function PLACES()
    UIMAP[880] = 1440
    table.insert(ONMAP[1440], { questID = 880, x = 0.3, y = 0.7 })
    NEXT_WAYPOINT[881] = { 1440, 0.45, 0.55 }
    ONMAP[1413][1].x = 0.9
  end
`;

test('a stop with no place takes the game\'s place when it comes (an objective, a complete quest\'s hand-in) and the route is re-sorted; a placed stop is read again when the game\'s place moves; /ia datos names the stops with none', () => {
  const out = json(`
    ns.Route.RELOCATE_MOVES = 0 -- (the order before Route.Relocate: route-together.test.js)
    local r = PLAN(true)
    local d = ns.Route:Diagnostics()
    local a = { before = KINDS(r), stops = d.stops }
    PLACES()
    RUN_FRAMES(400)
    a.after = KINDS(r)
    a.o880 = { r.stops.o880.map, r.stops.o880.x, r.stops.o880.y }
    a.t881 = { r.stops.t881.map, r.stops.t881.x, r.stops.t881.y }
    a.o850 = { r.stops.o850.x, r.stops.o850.y }
    a.trigger = r.resorted and r.resorted.trigger or false
    d = ns.Route:Diagnostics()
    a.stopsAfter = d.stops
    a.placedLater = d.placedLater or false
    RESULT = ns.Json.Encode(a)`, {}, NO_PLACE);
  assert.match(out.before, /objective:o850.*objective:o880/, 'with no place: after every placed stop');
  assert.equal(out.stops.unplaced, 2);
  assert.equal(out.stops.unplacedStops, 'o880 Hidden Errand (Ashenvale), t881 Lost Letter (Ashenvale)');
  assert.deepEqual(out.o880, [1440, 30, 70]);
  assert.deepEqual(out.t881, [1440, 45, 55]);
  assert.deepEqual(out.o850, [90, 20], 'read again: the game\'s new place (QuestieDB has none for its work)');
  assert.equal(out.trigger, 'placed');
  // (The order in use, the two put where they cost least: 29.7 minutes; the
  // local order from here, Splintertree before Hidden Errand, takes 32.1.)
  assert.equal(out.after, 'turnin:t881,objective:o880,turnin:t880,turnin:t6571,pickup:p100,turnin:t100,fly:1>2,objective:o850,turnin:t850,pickup:p851,turnin:t851',
    'Hidden Errand worked where it is, before the flight; no flight back for its hand-in');
  assert.equal(out.stopsAfter.unplaced, 0);
  assert.equal(out.stopsAfter.unplacedStops, undefined);
  assert.match(out.placedLater, /t881 Lost Letter \(Ashenvale\)/);
  assert.match(out.placedLater, /o880 Hidden Errand \(Ashenvale\)/);
});

test('re-sorting off: the stop takes the game\'s place, the order stays as planned', () => {
  const out = json(`
    ns.Route:SetOption("resort", false)
    local r = PLAN(true)
    local a = { before = KINDS(r) }
    PLACES()
    RUN_FRAMES(400)
    a.after = KINDS(r)
    a.o880 = { r.stops.o880.map, r.stops.o880.x, r.stops.o880.y }
    a.resorted = r.resorted ~= nil
    RESULT = ns.Json.Encode(a)`, {}, NO_PLACE);
  assert.equal(out.after, out.before);
  assert.deepEqual(out.o880, [1440, 30, 70]);
  assert.equal(out.resorted, false);
});

test('a quest entering the log gives the waiting stops the game\'s place at once; one picked up off the route waits for its own and joins (no longer named as left out), or is forgotten once it leaves the log', () => {
  const run = (locale) => json(`
    local r = PLAN(true)
    PLACES()
    -- Picked up off the route, no place from the game yet: they wait.
    ACCEPT(882, "Errand Elsewhere", 25)
    local a = { o880 = r.stops.o880.map ~= nil, trigger = r.resorted and r.resorted.trigger or false, note = ns.Route:AsideText(r) or false }
    ACCEPT(883, "Second Errand", 25)
    a.waiting = ns.Route:Diagnostics().waitingForPlace or false
    -- The game's place for the first: it joins; only the second is named now.
    UIMAP[882] = 1440
    table.insert(ONMAP[1440], { questID = 882, x = 0.55, y = 0.45 })
    RUN_FRAMES(400)
    a.o882 = r.stops.o882 ~= nil
    a.noteNow = ns.Route:AsideText(r) or false
    a.added = r.added or false
    ABANDON(883)
    RUN_FRAMES(400)
    a.waitingAfter, a.noteAfter = ns.Route:Diagnostics().waitingForPlace or false, ns.Route:AsideText(r) or false
    RESULT = ns.Json.Encode(a)`, { LOCALE: locale }, NO_PLACE);
  const en = run('enUS');
  assert.equal(en.o880, true, 'placed without waiting for the next check');
  assert.equal(en.trigger, 'placed');
  assert.equal(en.note, 'You picked up Errand Elsewhere: where it goes isn\'t known yet. It joins the route once the game shows it.');
  assert.equal(en.waiting, '882 Errand Elsewhere, 883 Second Errand');
  assert.equal(en.o882, true);
  assert.deepEqual(en.added, ['Errand Elsewhere']);
  assert.equal(en.noteNow, 'You picked up Second Errand: where it goes isn\'t known yet. It joins the route once the game shows it.');
  assert.deepEqual([en.waitingAfter, en.noteAfter], [false, false]);
  const es = run('esES');
  assert.equal(es.o882, true);
  assert.equal(es.noteNow, 'Recogiste Second Errand: aún no se sabe adónde lleva. Se une a la ruta en cuanto el juego lo muestre.');
});
