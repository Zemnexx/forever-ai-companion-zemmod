// A quest in the log whose items no creature, object or vendor gives (Route.lua:
// Route.MadeLeft; QuestHelp's targets: made): the player makes or buys them,
// so nothing of it is planned until the game says it is complete. As
// QuestieDB has "That's Asking A Lot" (6026): a Thorium Bar and a Golden Rod
// with no source at all, a Hi-Explosive Bomb and an Unstable Trigger that
// come in an engineer's gift (itemDrops), which is no place.
import test from 'node:test';
import assert from 'node:assert/strict';
import { runLua } from './helpers.js';
import { BOOT, ROUTE_FILES, ROUTE_PRELUDE } from './route-game.js';

const lua = (script, globals = {}, before = '') => runLua(before + BOOT + script, globals, ROUTE_FILES, ROUTE_PRELUDE);
const json = (script, globals, before) => JSON.parse(lua(script, globals, before));

// Level 48 in the Barrens near the Ratchet dock; four quests to pick up
// there, two across the sea (a trip needs three quests with work).
const WORLD = `
  for k in pairs(QUESTS) do QUESTS[k] = nil end
  LOG, COMPLETE, NEXT_WAYPOINT, UIMAP, ONMAP, OBJECTIVES = {}, {}, {}, {}, {}, {}
  LEVEL = 48
  MAPS[1434] = { name = "Stranglethorn Vale", mapType = 3, parentMapID = 1415, ox = 0, oy = 16000, c = 0 }
  AREAS[33], AREA_OF[1434] = "Stranglethorn Vale", 33
  MAP, POS, ZONE, SUBZONE = 1413, { 0.55, 0.5 }, "The Barrens", ""
  local function offer(id, name, map, x, y)
    local area = AREA_OF[map]
    NPCS[40000 + id] = { name = "Giver " .. id, friendlyToFaction = "H", spawns = { [area] = { { x, y } } } }
    NPCS[50000 + id] = { name = "Beast " .. id, spawns = { [area] = { { x + 3, y }, { x + 4, y } } } }
    QUESTS[id] = QUEST_ROW(name, area, 47, 40000 + id, { objectives = { { { 50000 + id } } }, finishedBy = { { 40000 + id } } })
  end
  for i = 1, 4 do offer(3200 + i, "Barrens Job " .. i, 1413, 50 + i, 55) end
  for i = 1, 2 do offer(3100 + i, "Gromgol Job " .. i, 1434, 33 + i, 28) end
  ITEMS[12359] = { name = "Thorium Bar" }
  ITEMS[11128] = { name = "Golden Rod" }
  ITEMS[10562] = { name = "Hi-Explosive Bomb", itemDrops = { 11422 } }
  ITEMS[10560] = { name = "Unstable Trigger", itemDrops = { 11423 } }
  -- In the log, with no place from the game.
  ADD_QUEST(6026, "That's Asking A Lot", 1434, 0.35, 0.30, false, 47)
  UIMAP[6026], ONMAP[1434] = nil, {}
  QUESTS[6026].objectives = { nil, nil, { { 12359 }, { 11128 }, { 10562 }, { 10560 } } }
`;
const READ = `
  local function read(r)
    local stops = {}
    for id in pairs(r.stops) do if id:find("6026") then stops[#stops + 1] = id end end
    table.sort(stops)
    local d = ns.Route:Diagnostics()
    return { stops = table.concat(stops, ","), crossed = KINDS(r):find("cross:") ~= nil, minutes = r.minutes, excluded = r.excluded.noSource or 0,
      why = r.excluded.noSource and ns.Route:RouteReason(r, 6026, 0) or false, left = ns.RouteUI:ViewData().leftOut or "",
      unplaced = d.stops.unplaced, made = d.madeLeft or false }
  end
`;

test('only items the player makes or buys: no stop, no minutes, no crossing for it; named with the left-out quests', () => {
  const run = (locale, before = '') => json(`${READ} RESULT = ns.Json.Encode(read(PLAN(true)))`, { LOCALE: locale }, WORLD + before);
  const en = run('enUS');
  const without = run('enUS', 'table.remove(LOG) table.remove(LOG)');
  assert.equal(en.stops, '');
  assert.equal(en.crossed, false, 'it was the third quest that made the trip across the sea');
  assert.equal(en.minutes, without.minutes);
  assert.equal(en.unplaced, 0);
  assert.equal(en.excluded, 1);
  assert.equal(en.why, 'needs items you make or buy: Thorium Bar, Golden Rod, Hi-Explosive Bomb and 1 more');
  assert.ok(en.left.includes("Not planned until complete: That's Asking A Lot (needs items you make or buy: Thorium Bar, Golden Rod, Hi-Explosive Bomb and 1 more)."), en.left);
  assert.deepEqual(en.made, ["6026 That's Asking A Lot: needs items you make or buy: Thorium Bar, Golden Rod, Hi-Explosive Bomb and 1 more"]);
  const es = run('esES');
  assert.ok(es.left.includes("Sin planear hasta completarlas: That's Asking A Lot (necesita objetos que fabricas o compras: Thorium Bar, Golden Rod, Hi-Explosive Bomb y 1 más)."), es.left);
  assert.equal(without.made, false);
});

test('complete in the log: its hand-in is planned as usual, nothing said', () => {
  const out = json(`${READ} RESULT = ns.Json.Encode(read(PLAN(true)))`, {}, WORLD + `
    COMPLETE[6026] = true
    -- (Handed in on this side: a hand-in alone is no reason to cross.)
    NPCS[15026].spawns = { [17] = { { 56, 50 } } }
    NEXT_WAYPOINT[6026] = { 1413, 0.56, 0.50 }`);
  assert.equal(out.stops, 't6026');
  assert.equal(out.excluded, 0);
  assert.equal(out.made, false);
});

test('one item a creature gives or a vendor sells, or a place from the game: planned as before', () => {
  const sold = json(`${READ} RESULT = ns.Json.Encode(read(PLAN(true)))`, {}, WORLD + 'ITEMS[11128].vendors = { 9999 }');
  assert.equal(sold.excluded, 0);
  const dropped = json(`${READ} RESULT = ns.Json.Encode(read(PLAN(true)))`, {}, WORLD + 'ITEMS[11128].npcDrops = { 53101 }');
  assert.equal(dropped.stops, 'o6026,t6026');
  const placed = json(`${READ} RESULT = ns.Json.Encode(read(PLAN(true)))`, {}, WORLD + `
    UIMAP[6026] = 1434
    ONMAP[1434] = { { questID = 6026, x = 0.35, y = 0.30 } }`);
  assert.equal(placed.stops, 'o6026,t6026');
  assert.equal(placed.unplaced, 0);
});

test('the creature\'s item done, the made ones left: no longer work to plan', () => {
  const out = json(`${READ} RESULT = ns.Json.Encode(read(PLAN(true)))`, {}, WORLD + `
    ITEMS[11128].npcDrops = { 53101 }
    OBJECTIVES[6026] = { { text = "Golden Rod: 1/1", finished = true, numFulfilled = 1, numRequired = 1 },
      { text = "Thorium Bar: 0/2", finished = false, numFulfilled = 0, numRequired = 2 } }`);
  assert.equal(out.stops, '');
  assert.equal(out.why, 'needs items you make or buy: Thorium Bar, Hi-Explosive Bomb, Unstable Trigger');
});

test('picked up after the plan: out of date, saying why; it joins if the game places it a moment later', () => {
  const out = json(`
    local r = PLAN(true)
    LOG[#LOG + 1] = Q6026
    FIRE("QUEST_ACCEPTED", 6026)
    FIRE("QUEST_LOG_UPDATE")
    local a = { stops = r.stops.o6026 ~= nil or r.stops.t6026 ~= nil, stale = ns.Route:StaleText(r) or false }
    UIMAP[6026] = 1413
    ONMAP[1413] = { { questID = 6026, x = 0.52, y = 0.52 } }
    FIRE("QUEST_LOG_UPDATE")
    RUN_FRAMES(500)
    a.after, a.staleAfter = r.stops.o6026 ~= nil, ns.Route:StaleText(r) or false
    RESULT = ns.Json.Encode(a)`, {}, WORLD + 'Q6026 = table.remove(LOG) table.remove(LOG)');
  assert.equal(out.stops, false);
  assert.equal(out.stale, "Out of date: you picked up That's Asking A Lot, which the route leaves out: needs items you make or buy: Thorium Bar, Golden Rod, Hi-Explosive Bomb and 1 more.");
  assert.equal(out.after, true);
  assert.equal(out.staleAfter, false);
});
