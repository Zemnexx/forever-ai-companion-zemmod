// Across the sea (Route.lua: Route.CROSSINGS, the other continent's pool,
// the crossing in the time model and the planner, the "cross" step; route.js:
// the answer check). The stand-in world gets Durotar, Stranglethorn Vale and
// Tirisfal Glades, so the Horde zeppelins and the Ratchet boat are placed:
// the Ratchet dock is at The Barrens (63.7, 38.6), world (2548, 9544) on
// Kalimdor; Booty Bay at (1036, 18924) and Grom'gol at (1264, 17168) on the
// Eastern Kingdoms. Each zone map is 4000 yd across: one map unit is 40 yd.
import test from 'node:test';
import assert from 'node:assert/strict';
import { runLua } from './helpers.js';
import { buildRouteMessage, buildRouteSystem, checkPlan, crossingsOf, routeConfig } from '../src/route.js';
import { DEFAULTS } from '../src/config.js';
import { LONG_ANSWER_TOKENS } from '../src/providers.js';
import { BOOT, ROUTE_FILES, ROUTE_PRELUDE } from './route-game.js';

const lua = (script, globals = {}, before = '') => runLua(before + BOOT + 'STAY_OFF()\n' + script, globals, ROUTE_FILES, ROUTE_PRELUDE);
const json = (script, globals, before) => JSON.parse(lua(script, globals, before));

// Level 48 in the Barrens, 570 yd from the Ratchet dock. OFFER: a quest to
// pick up with a creature to kill next to its giver, handed in there.
const SEA = `
  for k in pairs(QUESTS) do QUESTS[k] = nil end
  LOG, COMPLETE, NEXT_WAYPOINT, UIMAP, ONMAP, OBJECTIVES = {}, {}, {}, {}, {}, {}
  LEVEL = 48
  MAPS[1411] = { name = "Durotar", mapType = 3, parentMapID = 1414, ox = 8000, oy = 8000 }
  MAPS[1434] = { name = "Stranglethorn Vale", mapType = 3, parentMapID = 1415, ox = 0, oy = 16000, c = 0 }
  MAPS[1420] = { name = "Tirisfal Glades", mapType = 3, parentMapID = 1415, ox = -4000, oy = -8000, c = 0 }
  AREAS[14], AREAS[33], AREAS[85] = "Durotar", "Stranglethorn Vale", "Tirisfal Glades"
  AREA_OF[1411], AREA_OF[1434], AREA_OF[1420] = 14, 33, 85
  MAP, POS, ZONE, SUBZONE = 1413, { 0.55, 0.5 }, "The Barrens", ""
  function OFFER(id, name, map, x, y, level, extra)
    local area = AREA_OF[map]
    NPCS[40000 + id] = { name = "Giver " .. id, friendlyToFaction = "H", spawns = { [area] = { { x, y } } } }
    NPCS[50000 + id] = { name = "Beast " .. id, spawns = { [area] = { { x + 3, y }, { x + 4, y } } } }
    local row = QUEST_ROW(name, area, level or 48, 40000 + id, { objectives = { { { 50000 + id } } }, finishedBy = { { 40000 + id } } })
    row.requiredLevel = 40
    for k, v in pairs(extra or {}) do row[k] = v end
    QUESTS[id] = row
  end
  function QIDS(r)
    local out, seen = {}, {}
    for _, st in ipairs(r.steps) do
      local s = st.stop and r.stops[st.stop]
      if s and not seen[s.q] then seen[s.q] = true; out[#out + 1] = s.q end
    end
    return out
  end
  function COUNT(r, kind) local n = 0 for _, st in ipairs(r.steps) do if st.kind == kind then n = n + 1 end end return n end
  function INDEX(r, kind) for i, st in ipairs(r.steps) do if st.kind == kind then return i end end end
  function BIND_AT(map, x, y, name)
    BIND = name
    local b = ns.Route.Place(map, x, y); b.name = name
    ns.Core:CharData().routeBind = b
  end
`;
// Four quests here; across the sea five complete quests to hand in at
// Grom'gol and three quests to pick up next to them.
const GROMGOL = `
  for i = 1, 5 do ADD_QUEST(3000 + i, "Gromgol Report " .. i, 1434, 0.30 + i * 0.005, 0.31, true, 46) end
  for i = 1, 3 do OFFER(3100 + i, "Gromgol Job " .. i, 1434, 33 + i, 28, 47) end
  for i = 1, 4 do OFFER(3200 + i, "Barrens Job " .. i, 1413, 50 + i, 55, 47) end
`;
// The same four here, and only one small quest across the sea.
const ONE_ACROSS = `
  OFFER(3101, "Gromgol Job", 1434, 34, 28, 47)
  for i = 1, 4 do OFFER(3200 + i, "Barrens Job " .. i, 1413, 50 + i, 55, 47) end
`;
// GROMGOL, plus two quests done across the sea and handed in here (worth a
// lot), and one done here and handed in across the sea.
const THERE_AND_BACK = GROMGOL + `
  for i = 1, 2 do
    ADD_QUEST(4000 + i, "Bring It Back " .. i, 1434, 0.36, 0.30 + i * 0.01, false, 47)
    NPCS[9000 + 4000 + i].spawns = { [17] = { { 56, 50 } } }
  end
  ADD_QUEST(4010, "Take It Over", 1413, 0.57, 0.52, false, 47)
  NPCS[9000 + 4010].spawns = { [33] = { { 31, 30 } } }
  XP = { [4001] = 7000, [4002] = 7000 }
  GetQuestLogRewardXP = function(id) return XP[id] or 900 end
`;

test('the crossings: from the table, placed by the client, both ways; by faction (a Horde character never gets an Alliance boat)', () => {
  const run = (faction, locale) => json(`
    MAPS[1437] = { name = "Wetlands", mapType = 3, parentMapID = 1415, ox = 4000, oy = 0, c = 0 }
    MAPS[1439] = { name = "Darkshore", mapType = 3, parentMapID = 1414, ox = -4000, oy = -8000 }
    ${faction ? `UnitFactionGroup = function() return "${faction}", "${faction}" end` : 'UnitFactionGroup = function() return nil end'}
    local out = {}
    for _, x in ipairs(ns.Route.Crossings()) do out[#out + 1] = x.id .. " " .. x.kind .. " " .. x.fromName .. " > " .. x.toName .. " (" .. x.to.zone .. ")" end
    RESULT = ns.Json.Encode(out)`, { LOCALE: locale || 'enUS' }, SEA);
  const horde = run('Horde');
  assert.deepEqual(horde, [
    'boat-bootybay-ratchet boat Booty Bay > Ratchet (The Barrens)',
    'boat-ratchet-bootybay boat Ratchet > Booty Bay (Stranglethorn Vale)',
    'zeppelin-gromgol-orgrimmar zeppelin Grom\'gol > Orgrimmar (Durotar)',
    'zeppelin-orgrimmar-gromgol zeppelin Orgrimmar > Grom\'gol (Stranglethorn Vale)',
    'zeppelin-orgrimmar-undercity zeppelin Orgrimmar > Undercity (Tirisfal Glades)',
    'zeppelin-undercity-orgrimmar zeppelin Undercity > Orgrimmar (Durotar)',
  ]);
  const alliance = run('Alliance');
  assert.ok(alliance.some((l) => l.startsWith('boat-menethil-auberdine boat Menethil Harbor > Auberdine (Darkshore)')));
  assert.ok(alliance.some((l) => l.startsWith('boat-theramore-menethil boat Theramore > Menethil Harbor (Wetlands)')));
  assert.ok(alliance.some((l) => l.startsWith('boat-ratchet-bootybay')), 'the neutral boat');
  assert.ok(!alliance.some((l) => /zeppelin/.test(l)), 'no zeppelin for the Alliance');
  assert.deepEqual(run(null).map((l) => l.split(' ')[0]), ['boat-bootybay-ratchet', 'boat-ratchet-bootybay'], 'faction unknown: the neutral boat only');
  const es = run('Horde', 'esES');
  assert.ok(es.includes('boat-ratchet-bootybay boat Trinquete > Bahía del Botín (Stranglethorn Vale)'));
  assert.ok(es.includes('zeppelin-orgrimmar-undercity zeppelin Orgrimmar > Entrañas (Tirisfal Glades)'));
});

test('a crossing for better work: five hand-ins and three quests at Grom\'gol; its minutes are the way to the dock, the wait, the ride and the way on', () => {
  const run = (locale) => json(`
    local r = PLAN(true)
    local i = INDEX(r, "cross")
    local x = r.crossings[r.steps[i].crossing]
    local ctx = ns.Route.TimeContext(r.flights, r.speed, nil, r.crossings)
    local function upTo(n) local l = {} for k = 1, n do l[k] = r.steps[k] end return (ns.Route.OrderMinutes(l, r, ctx)) end
    local prev, nextS = r.stops[r.steps[i - 1].stop], r.stops[r.steps[i + 1].stop]
    local all = ns.Route.OrderMinutes(r.steps, r, ctx)
    local p = ns.Route:Payload(r)
    local across = {}
    for _, s in ipairs(p.stops) do if s.continent then across[#across + 1] = s.id .. " " .. s.continent end end
    local row = ns.Route:Rows()[i]
    local cur = ns.Route:CurrentIndex(r)
    RESULT = ns.Json.Encode({ kinds = KINDS(r), crossing = r.steps[i].crossing, minutes = r.minutes, all = all,
      cross = upTo(i) - upTo(i - 1), expect = ns.Route.LegMinutes(ctx, prev, x.from) + 7,
      on = upTo(i + 1) - upTo(i), expectOn = ns.Route.LegMinutes(ctx, x.to, nextS) + nextS.minutes,
      at = p.at.continent, across = across, crossings = p.crossings, travel = { p.travel.crossWaitMinutes, p.travel.crossRideMinutes, p.travel.crossMax },
      row = { row.marker, row.title, row.place }, way = ns.Route:WayText(i, r), details = ns.Route:Details(i).what,
      beyond = ns.Route.BeyondText(r.beyond) or false, elsewhere = ns.Route.ElsewhereText(r) or false,
      continent = ns.Route.ContinentElsewhereText(r) or false, frames = r.frames, cur = cur })`, { LOCALE: locale }, SEA + GROMGOL);
  const en = run('enUS');
  assert.match(en.kinds, /^pickup:p320\d.*turnin:t320\d,cross:boat-ratchet-bootybay,turnin:t300\d/, 'the work here first, then the boat');
  for (let i = 1; i <= 5; i++) assert.match(en.kinds, new RegExp(`turnin:t300${i}`));
  for (let i = 1; i <= 3; i++) assert.match(en.kinds, new RegExp(`objective:o310${i}`));
  assert.ok(Math.abs(en.cross - en.expect) < 1e-6, `to the dock, 5 + 2: ${en.cross} vs ${en.expect}`);
  assert.ok(Math.abs(en.on - en.expectOn) < 1e-6, 'the way on from Booty Bay');
  assert.ok(en.cross >= 7);
  assert.equal(en.minutes, Math.floor(en.all + 0.5), 'the plan\'s minutes count it');
  // The payload: the crossings, which continent the character is on, the stops across.
  assert.equal(en.at, 'Kalimdor');
  assert.ok(en.across.includes('t3001 Eastern Kingdoms'));
  assert.ok(!en.across.some((l) => l.startsWith('p320')), 'only the stops on the other continent say so');
  const boat = en.crossings.find((c) => c.id === 'boat-ratchet-bootybay');
  assert.deepEqual([boat.kind, boat.from, boat.fromZone, boat.to, boat.toZone, boat.minutes, boat.wx, boat.wy], ['boat', 'Ratchet', 'The Barrens', 'Booty Bay', 'Stranglethorn Vale', 7, 2548, 9544]);
  assert.deepEqual(en.travel, [5, 2, 2]);
  // Shown like a flight step: what, where, the way there.
  assert.deepEqual(en.row, ['Boat', 'Take the boat to Booty Bay', 'The Barrens (64, 39)']);
  assert.match(en.way, /^Go to the dock at Ratchet \(.+\) and take the boat to Booty Bay\.$/);
  assert.match(en.details.join(' '), /From Ratchet to Booty Bay \(Stranglethorn Vale\): about 7 minutes for the wait and the ride\./);
  // Everything across is in the plan: no line says it is not.
  assert.equal(en.beyond, false);
  assert.equal(en.elsewhere, false);
  assert.equal(en.continent, false);
  const es = run('esES');
  assert.deepEqual(es.row.slice(0, 2), ['Barco', 'Toma el barco a Bahía del Botín']);
  assert.match(es.way, /^Ve al muelle de Trinquete \(.+\) y toma el barco a Bahía del Botín\.$/);
  assert.match(es.details.join(' '), /De Trinquete a Bahía del Botín \(Stranglethorn Vale\): unos 7 minutos/);
});

test('not for one small quest: the route stays here, and the quest across is named as not in this route', () => {
  const out = json(`
    local r = PLAN(true)
    RESULT = ns.Json.Encode({ kinds = KINDS(r), cross = COUNT(r, "cross"), beyond = ns.Route.BeyondText(r.beyond) or false, minutes = r.minutes })`, {}, SEA + ONE_ACROSS);
  assert.equal(out.cross, 0);
  assert.doesNotMatch(out.kinds, /3101/);
  assert.ok(out.minutes < 60, 'though the two hours are far from full');
  assert.equal(out.beyond, 'Not in this route: 1 quests in Eastern Kingdoms.');
});

test('the hearthstone instead when it is bound across the sea and ready; the boat when it is not, and never twice', () => {
  const out = json(`
    BIND_AT(1434, 32, 30, "Grom'gol Base Camp")
    local r = PLAN(true)
    local a = { kinds = KINDS(r), hearth = COUNT(r, "hearth"), cross = COUNT(r, "cross"), minutes = r.minutes }
    -- Used already in this route (a re-sort after it): the boat.
    local list = {}
    for _, s in pairs(r.stops) do list[#list + 1] = s end
    table.sort(list, function(x, y) return x.id < y.id end)
    local again = ns.Route.LocalOrder(list, ns.Route.Here(), {}, { hearth = r.hearth, hearthUsed = true, crossings = r.crossings })
    local h2, c2 = 0, 0
    for _, st in ipairs(again) do if st.kind == "hearth" then h2 = h2 + 1 elseif st.kind == "cross" then c2 = c2 + 1 end end
    a.used = { h2, c2 }
    -- On cooldown: the boat.
    HEARTH_CD = { NOW - 10, 3600 }
    r = PLAN(true)
    a.cooldown = { hearth = COUNT(r, "hearth"), cross = COUNT(r, "cross"), minutes = r.minutes }
    RESULT = ns.Json.Encode(a)`, {}, SEA + GROMGOL);
  assert.equal(out.hearth, 1);
  assert.equal(out.cross, 0);
  assert.match(out.kinds, /turnin:t320\d,hearth:,\w+:[pot]3[01]0\d/, 'the work here, then the hearthstone to Grom\'gol');
  assert.deepEqual(out.used, [0, 1]);
  assert.deepEqual([out.cooldown.hearth, out.cooldown.cross], [0, 1]);
  assert.ok(out.minutes < out.cooldown.minutes, `the hearthstone is quicker: ${out.minutes} vs ${out.cooldown.minutes}`);
});

test('the last plan crosses and no way leads there now: no plan any more, a new one is made', () => {
  const out = json(`
    STAY_ON()
    local r = PLAN(true)
    local a = { first = COUNT(r, "cross") }
    r = PLAN(true)
    a.again = { ns.Route.Stays(r), COUNT(r, "cross") }
    ns.Route.CROSSINGS = {}
    r = PLAN(true)
    a.none = { r.again.why or false, COUNT(r, "cross"), #r.steps > 0, ns.Route.lastError or false }
    RESULT = ns.Json.Encode(a)`, {}, SEA + GROMGOL);
  assert.equal(out.first, 1);
  assert.deepEqual(out.again, [true, 1]);
  assert.deepEqual(out.none, ['over', 0, true, false]);
  // A hand-in here with work over there, as the log names since: one crossing too many, so it goes, and the rest stays.
  const work = json(`
    STAY_ON()
    ns.Route.CROSS_MAX = 1
    local a = { first = QIDS(PLAN(true)) }
    COMPLETE[5001], NEXT_WAYPOINT[5001], UIMAP[5001], ONMAP[1413] = nil, nil, 1434, {}
    table.insert(ONMAP[1434], { questID = 5001, x = 0.36, y = 0.3 })
    OBJECTIVES[5001] = { { text = "Beast slain: 0/5", type = "monster", numRequired = 5, numFulfilled = 0, finished = false } }
    FIRE("QUEST_LOG_UPDATE")
    local r = PLAN(true)
    a.last, a.stays, a.err = QIDS(r), ns.Route.Stays(r), ns.Route.lastError or false
    RESULT = ns.Json.Encode(a)`, {}, SEA + GROMGOL + 'ADD_QUEST(5001, "Report Here", 1413, 0.57, 0.52, true, 46)');
  assert.ok(work.first.includes(5001), work.first.join());
  assert.deepEqual([work.stays, work.last, work.err], [true, work.first.filter((q) => q !== 5001), false]);
});

test('at most two crossings: there and back by boat; a quest that would need a third is left out', () => {
  const out = json(`
    local r = PLAN(true)
    local ids = {}
    for _, st in ipairs(r.steps) do if st.kind == "cross" then ids[#ids + 1] = st.crossing end end
    RESULT = ns.Json.Encode({ kinds = KINDS(r), ids = ids, take = r.stops.o4010 ~= nil or r.stops.t4010 ~= nil,
      back = { r.stops.t4001 ~= nil, r.stops.t4002 ~= nil }, beyond = ns.Route.BeyondText(r.beyond) or false })`, {}, SEA + THERE_AND_BACK);
  assert.deepEqual(out.ids, ['boat-ratchet-bootybay', 'boat-bootybay-ratchet']);
  assert.deepEqual(out.back, [true, true], 'both handed in back here');
  assert.match(out.kinds, /objective:o400\d.*cross:boat-bootybay-ratchet.*turnin:t400\d/);
  assert.equal(out.take, false, 'a third crossing is never planned');
});

test('the crossing step: its waypoint at the dock; no re-sort moves it while waiting there; checked off on arrival across the sea', () => {
  const out = json(`
    local r = PLAN(true)
    local a = { first = KINDS(r):match("^[^,]+") }
    local cur = ns.Route:CurrentIndex(r)
    a.waypoint = WAYPOINT and { WAYPOINT.uiMapID, WAYPOINT.position.x, WAYPOINT.position.y }
    GO(1413, 0.637, 0.386, "The Barrens", "Ratchet")
    RUN_FRAMES(1500)
    a.waiting = { r.steps[ns.Route:CurrentIndex(r)].kind, r.resorted and r.resorted.trigger or false }
    -- A quest picked up at the dock re-sorts the rest: the boat is still next.
    ns.Route:Resort("picked up")
    r = ns.Route:Current()
    local st = r.steps[ns.Route:CurrentIndex(r)]
    a.resorted = { st.kind, st.crossing }
    -- Off the boat in Booty Bay.
    GO(1434, 0.259, 0.731, "Stranglethorn Vale", "Booty Bay")
    RUN_FRAMES(200)
    a.arrived = KINDS(r):match("^[^,]+")
    a.now = r.steps[ns.Route:CurrentIndex(r)].kind
    RESULT = ns.Json.Encode(a)`, {}, SEA + THERE_AND_BACK);
  assert.equal(out.first, 'cross:boat-ratchet-bootybay');
  assert.equal(out.waypoint[0], 1413);
  assert.ok(Math.abs(out.waypoint[1] - 0.637) < 0.01 && Math.abs(out.waypoint[2] - 0.386) < 0.01, JSON.stringify(out.waypoint));
  assert.deepEqual(out.waiting, ['cross', false], 'still the boat, nothing re-sorted');
  assert.deepEqual(out.resorted, ['cross', 'boat-ratchet-bootybay']);
  assert.equal(out.arrived, 'cross:boat-ratchet-bootybay=done');
  assert.match(out.now, /^(pickup|objective|turnin)$/, 'the first quest step across the sea');
});

test('a chain whose follow-up is given across the sea is planned through the crossing', () => {
  const out = json(`
    local r = PLAN(true)
    local function at(id) for k, st in ipairs(r.steps) do if st.stop == id then return k end end end
    RESULT = ns.Json.Encode({ kinds = KINDS(r), t = at("t5000"), cross = INDEX(r, "cross"), p = at("p5001"),
      predicted = r.stops.p5001 and r.stops.p5001.predicted or false })`, {}, SEA + GROMGOL + `
    ADD_QUEST(5000, "Opener", 1413, 0.55, 0.52, true, 47)
    OFFER(5001, "Across Follow-up", 1434, 32, 30, 47, { preQuestSingle = { 5000 } })`);
  assert.equal(out.predicted, true);
  assert.ok(out.t < out.cross && out.cross < out.p, out.kinds);
});

test('stability: a crossing does not make the plan jump, 300 yd on, at the dock, or across the sea before the plan went there', () => {
  const out = json(`
    local r = PLAN(true)
    local a = { first = QIDS(r), kinds = KINDS(r) }
    GO(1413, 0.5575, 0.5)
    r = PLAN(true)
    a.moved = QIDS(r)
    GO(1413, 0.637, 0.386, "The Barrens", "Ratchet")
    r = PLAN(true)
    a.dock = QIDS(r)
    a.dockCross = COUNT(r, "cross")
    -- Across the sea at once: the same quests, those over there first, then back by boat.
    GO(1434, 0.259, 0.731, "Stranglethorn Vale", "Booty Bay")
    r = PLAN(true)
    a.across = QIDS(r)
    a.acrossKinds = KINDS(r)
    a.changed = ns.Route.ChangedText(r) or false
    RESULT = ns.Json.Encode(a)`, {}, SEA + GROMGOL);
  assert.deepEqual(out.moved, out.first);
  assert.deepEqual([...out.dock].sort(), [...out.first].sort(), 'the same quests');
  assert.equal(out.dockCross, 1);
  assert.deepEqual([...out.across].sort(), [...out.first].sort(), 'the last plan is kept across the sea');
  assert.match(out.acrossKinds, /^turnin:t300\d.*,cross:boat-bootybay-ratchet,pickup:p320\d/);
  assert.equal(out.changed, false);
});

test('the AI leaves the crossing out: inserted in the game and in the app, and its minutes count in the rate', () => {
  const out = json(`
    local r = PLAN(true)
    local payload = ns.Route:Payload(r)
    local own = KINDS(r)
    r.ai = { state = "asking", id = "ai1", t0 = GetTime() }
    local steps = {}
    for _, st in ipairs(r.steps) do if st.stop then steps[#steps + 1] = { kind = st.kind, stop = st.stop } end end
    RUN_FRAMES(100)
    ns.Route:OnResult({ id = "ai1", ok = true, model = "Test AI", data = { steps = steps } })
    local added
    for _, st in ipairs(r.steps) do if st.kind == "cross" then added = st.added end end
    local a = { own = own, ai = KINDS(r), source = r.source, added = added or false, dropped = r.dropped, rates = r.aiRates,
      seconds = r.ai.seconds, diag = ns.Route:Diagnostics().aiSeconds, text = ns.Route:SourceText(r) }
    -- A crossing from the wrong side, and one nobody knows.
    r.ai = { state = "asking", id = "ai2" }
    local wrong = { { kind = "cross", crossing = "boat-bootybay-ratchet" }, { kind = "cross", crossing = "boat-to-nowhere" } }
    for _, st in ipairs(steps) do wrong[#wrong + 1] = st end
    ns.Route:OnResult({ id = "ai2", ok = true, model = "Test AI", data = { steps = wrong } })
    a.wrong = { kinds = KINDS(r), dropped = r.dropped }
    a.payload = payload
    RESULT = ns.Json.Encode(a)`, {}, SEA + GROMGOL);
  // In the game.
  assert.equal(out.source, 'ai');
  assert.equal(out.ai, out.own, 'the same order, the crossing put back where it was');
  assert.equal(out.added, true);
  assert.equal(out.dropped['addon: crossing added'], 1);
  assert.equal(out.rates.ai, out.rates.own);
  assert.equal(out.seconds, 2, 'the AI\'s time, from the request to the answer');
  assert.equal(out.diag, 2);
  assert.match(out.text, / · the AI took 2 s/);
  assert.equal(out.wrong.dropped['addon: crossing from the other side'], 1);
  assert.equal(out.wrong.dropped['addon: unknown crossing'], 1);
  assert.equal(out.wrong.kinds, out.own);
  // In the app: the same insertion, and the crossing's minutes in the rate.
  const plan = out.payload;
  const noCross = plan.localOrder.filter((s) => s.kind !== 'cross').map((s) => ({ ...s }));
  const r = checkPlan({ steps: noCross }, plan);
  const i = r.steps.findIndex((s) => s.kind === 'cross');
  assert.deepEqual(r.steps[i], { kind: 'cross', crossing: 'boat-ratchet-bootybay', added: true });
  assert.ok(r.steps[i + 1].stop.startsWith('t300'));
  assert.ok(r.dropped.some((d) => d.why === 'crossing added' && d.n === 1));
  assert.equal(r.xpRates.ai, r.xpRates.own);
  assert.equal(r.xpRates.keptLocal, undefined);
  const slow = checkPlan({ steps: noCross }, { ...plan, travel: { ...plan.travel, crossWaitMinutes: 40 } });
  assert.ok(slow.xpRates.ai < r.xpRates.ai, 'a longer wait, fewer experience per hour');
  const wrong = checkPlan({ steps: [{ kind: 'cross', crossing: 'boat-bootybay-ratchet' }, { kind: 'cross', crossing: 'nowhere' }, ...noCross] }, plan);
  assert.ok(wrong.dropped.some((d) => d.why === 'unknown crossing'));
  assert.ok(wrong.dropped.some((d) => d.why === 'crossing from the other side'));
  assert.equal(wrong.steps.filter((s) => s.kind === 'cross').length, 1);
  assert.equal(crossingsOf(plan).size, 6);
  // The prompt: only the crossings given, the step between continents, its minutes count.
  const system = buildRouteSystem('en');
  assert.match(system, /Cross to the other continent only by the "crossings" given: a "cross" step with its id, put between the last stop on one continent and the first on the other/);
  assert.match(system, /Its "minutes" count/);
  assert.match(system, /at most 2 times \(there and back\)/);
  assert.match(system, /\{"kind":"cross","crossing":"<crossing id>","why":"\.\.\.","how":"\.\.\."\}/);
});

// Both continents in the pool: about 150 quests here and 100 across the
// sea, 18 in the log over there (six complete, nine near Booty Bay): the
// plan crosses and fills its 55 stops.
const BOTH = `
  MAP, POS, ZONE, SUBZONE = 1413, { 0.6, 0.4 }, "The Barrens", "Ratchet"
  local id = 6000
  for _, map in ipairs({ 1413, 1440, 1446, 1444, 1443, 1441, 1442, 1445, 1411 }) do
    for i = 1, 20 do id = id + 1; OFFER(id, "Kalimdor Job " .. id, map, 10 + (i * 37) % 80, 10 + (i * 53) % 80, 44 + (i % 7)) end
  end
  local ek = { 1434, 1417, 1418, 1420 }
  for _, map in ipairs(ek) do
    for i = 1, 30 do id = id + 1; OFFER(id, "Eastern Job " .. id, map, 10 + (i * 41) % 80, 10 + (i * 29) % 80, 44 + (i % 7)) end
  end
  for i = 1, 18 do
    local map = i <= 9 and 1434 or ek[(i % 4) + 1]
    local x, y = i <= 9 and (0.27 + (i % 3) * 0.01) or (0.2 + (i % 6) * 0.1), i <= 9 and (0.70 + (i % 4) * 0.01) or (0.3 + (i % 5) * 0.1)
    ADD_QUEST(7000 + i, "Eastern Log " .. i, map, x, y, i <= 6, 46 + (i % 3))
  end
  for i = 1, 4 do ADD_QUEST(7100 + i, "Tanaris Log " .. i, 1446, 0.3 + i * 0.1, 0.5, false, 47) end
  GetQuestLogRewardXP = function(q) return (q > 7000 and q < 7020) and 4400 or 900 end
`;

test('the request with both continents stays small; the answer\'s room, the timeouts and an old saved limit', () => {
  const out = json(`
    -- (The request at its largest: no share of the plan's experience per
    -- minute in the bar, FILL_SHARE 0, so the plan fills its 55 stops.)
    ns.Route.FILL_SHARE = 0
    local r = PLAN(true)
    local d = ns.Route:Diagnostics()
    RESULT = ns.Json.Encode({ payload = ns.Route:Payload(r), frames = r.frames, planSeconds = d.planSeconds, pool = d.pool, poolOther = d.poolOther,
      cross = COUNT(r, "cross"), timeout = ns.Route.AI_TIMEOUT, crossings = d.crossings })`, {}, SEA + BOTH);
  assert.match(out.pool, /150 kept/);
  assert.match(out.poolOther, /^Eastern Kingdoms: 120 read, 100 kept in 4 zones, 20 past the bound of 100$/);
  assert.equal(out.cross, 1);
  assert.equal(out.payload.stops.length, 55);
  assert.equal(out.crossings.length, 6);
  assert.match(out.crossings[1], /^boat-ratchet-bootybay boat: Ratchet The Barrens \(63\.7, 38\.6\) -> Booty Bay Stranglethorn Vale \(25\.9, 73\.1\)$/);
  // The request: the system prompt and the message, about 4 characters a
  // token. (About 41,200 since the plan takes the Barrens' best quests
  // together before it crosses, Route.BATCH_MAX, and two more there before the
  // last ones over the sea, Route.HERE_FIRST: their stops say more.)
  const message = buildRouteMessage(out.payload, { name: 'Thrall', level: 48 });
  const chars = message.length + buildRouteSystem('en').length;
  assert.ok(chars < 41500, `${chars} characters`);
  // (The check's limits go to the app, not to the AI.)
  assert.equal(typeof out.payload.check, 'object');
  assert.doesNotMatch(message, /"check"/);
  // The answer: 60 steps, 25 with a reason (10 words) and directions (35 words), 20 left out, the advice.
  const answer = JSON.stringify({
    steps: Array.from({ length: 60 }, (_, i) => (i < 25
      ? { kind: 'objective', stop: 'o7001', why: 'word '.repeat(10).trim(), how: 'words '.repeat(35).trim() }
      : { kind: 'turnin', stop: 't7001' })),
    leftOut: Array.from({ length: 20 }, () => ({ stop: 'p6001', why: 'word '.repeat(10).trim() })),
    advice: 'x'.repeat(320),
  });
  const answerTokens = Math.ceil(answer.length / 3); // JSON and Spanish take more tokens than English prose
  const cfg = routeConfig({});
  assert.ok(answerTokens * 4 < cfg.anthropic.maxTokens, `${answerTokens} tokens, with room for the reasoning`);
  assert.ok(cfg.anthropic.maxTokens > LONG_ANSWER_TOKENS, 'streamed by the Claude API');
  // The addon waits for both requests the app may make, and a margin.
  assert.ok(out.timeout * 1000 >= 2 * DEFAULTS.route.timeoutMs + 60000, `${out.timeout} s`);
  assert.equal(cfg.timeoutMs, 360000);
  // The per-frame budget: the plan is worked out over a few hundred frames.
  assert.ok(out.frames < 1000, `${out.frames} frames`);
  assert.ok(out.planSeconds > 0);
});


// The owner's case (1.21.0): a last plan made without crossings (1.20.0) of
// Kalimdor quests spread thin, at Camp Mojache in Feralas; complete
// hand-ins at Booty Bay and open quests in Stranglethorn across the sea.
const LOCK = SEA + `
  MAP, POS, ZONE, SUBZONE = 1444, { 0.755, 0.441 }, "Feralas", "Camp Mojache"
  XP = {}
  GetQuestLogRewardXP = function(id) return XP[id] or 900 end
  -- Kalimdor: quests in the log spread over the continent, little each.
  local spots = { { 1444, 0.3, 0.3 }, { 1446, 0.6, 0.6 }, { 1445, 0.5, 0.7 }, { 1441, 0.2, 0.5 }, { 1443, 0.4, 0.4 },
    { 1442, 0.6, 0.2 }, { 1440, 0.2, 0.8 }, { 1413, 0.3, 0.9 }, { 1444, 0.8, 0.9 }, { 1446, 0.2, 0.2 } }
  for i, sp in ipairs(spots) do ADD_QUEST(8000 + i, "Kalimdor Errand " .. i, sp[1], sp[2], sp[3], false, 47); XP[8000 + i] = 2500 end
  for i, sp in ipairs(spots) do ADD_QUEST(8020 + i, "Kalimdor Chore " .. i, sp[1], sp[3], sp[2], false, 47); XP[8020 + i] = 2500 end
  -- Booty Bay: complete hand-ins, and open quests in Stranglethorn.
  local bb = { 4850, 3900, 900, 775 }
  for i, x in ipairs(bb) do ADD_QUEST(8100 + i, "Booty Bay Report " .. i, 1434, 0.26, 0.72 + i * 0.002, true, 45); XP[8100 + i] = x end
  local stv = { 5850, 4850, 3900, 1200 }
  for i, x in ipairs(stv) do ADD_QUEST(8200 + i, "Stranglethorn Job " .. i, 1434, 0.30 + i * 0.03, 0.60, false, 45); XP[8200 + i] = x end
`;
// The last plan as 1.20.0 made it (no crossings), then a plan again with them.
// The plans are weighed by the one rate (Route.OrderRate) over the longer
// of the two (LENGTH): every rate worked out is kept, RATES.
const LAST_PLAN = `
  local saved = ns.Route.CROSSINGS
  ns.Route.CROSSINGS = {}
  local old = PLAN(true)
  ns.Route.CROSSINGS = saved
  RATES = {}
  local orderRate = ns.Route.OrderRate
  ns.Route.OrderRate = function(steps, r, ctx, length, from)
    local v, m = orderRate(steps, r, ctx, length, from)
    RATES[#RATES + 1], LENGTH = v, length
    return v, m
  end
`;

// (Plans of 90 minutes at most: the kept plan's quests spread thin leave it
// no room for the crossing.)
const SHORTER = 'ns.Route.PLAN_MAX_MINUTES = 90\n';
test('the whole plan is weighed: a fresh plan far better than the kept one replaces it, and the note gives both rates', () => {
  const out = json(SHORTER + LAST_PLAN + `
    local a = { old = old.xpPerHour, oldCross = COUNT(old, "cross") }
    local r = PLAN(true)
    a.rate, a.cross, a.kinds, a.rates = r.xpPerHour, COUNT(r, "cross"), KINDS(r), RATES
    a.changed = ns.Route.ChangedText(r) or false
    a.better = r.changed and r.changed.better or false
    a.diag = ns.Route:Diagnostics().changed
    RESULT = ns.Json.Encode(a)`, {}, LOCK);
  assert.equal(out.oldCross, 0);
  // Fresh, then kept (with the last plan), then the fresh one again: it is used.
  const [fresh, kept] = out.rates;
  assert.ok(fresh > kept * 1.25, `${fresh} against ${kept}`);
  assert.deepEqual(out.better, { fresh, kept });
  assert.equal(out.cross, 1);
  assert.match(out.kinds, /cross:boat-ratchet-bootybay,turnin:t810\d.*objective:o820\d/);
  const th = (n) => n.toLocaleString('en-US');
  assert.ok(out.changed.startsWith(`Changed since the last plan: a better plan: about ${th(fresh)} XP/hour against ${th(kept)}; added `), out.changed);
  assert.match(out.diag, new RegExp(`^fresh plan ${fresh} xp/h, last plan ${kept} xp/h: fresh used, \\+`));
  const es = json(SHORTER + LAST_PLAN + `
    local r = PLAN(true)
    RESULT = ns.Json.Encode({ changed = ns.Route.ChangedText(r) })`, { LOCALE: 'esES' }, LOCK);
  assert.match(es.changed, /^Cambios desde el último plan: un plan mejor: unos [\d.,]+ PX\/hora frente a [\d.,]+; añadidas /);
});

test('the whole plan is weighed: a fresh plan better by less than PLAN_MARGIN does not replace the last plan', () => {
  // Less across the sea: the fresh plan crosses for about 4% more, each
  // over its own length. (Plans of 80 minutes at most: the last plan's leave no room
  // for the crossing, so the plan that keeps them stays as it was. Every quest here is of the log,
  // the fresh plan has more of them and would win for that: LOG_LOSS off, see route-log-first.test.js.)
  const out = json(`ns.Route.PLAN_MAX_MINUTES, ns.Route.LOG_LOSS = 80, 0
    for i = 1, 4 do XP[8100 + i] = math.floor(XP[8100 + i] * 0.6); XP[8200 + i] = math.floor(XP[8200 + i] * 0.6) end` + LAST_PLAN + `
    local a = { first = KINDS(old), oldRate = old.xpPerHour }
    local r = PLAN(true)
    a.rates, a.rate, a.cross, a.kinds = RATES, r.xpPerHour, COUNT(r, "cross"), KINDS(r)
    a.better = r.changed and r.changed.better or false
    a.changed = ns.Route.ChangedText(r) or false
    -- (The last plan itself by the one rate, as the kept one was weighed: after them in RATES.)
    a.lastRate = ns.Route.PlanRate(old, LENGTH)
    RESULT = ns.Json.Encode(a)`, {}, LOCK);
  const [fresh, kept] = out.rates;
  assert.ok(fresh > kept * 1.02 && fresh <= kept * 1.05, `${fresh} against ${kept}`);
  assert.equal(kept, out.lastRate, 'the kept plan keeps its rate');
  assert.equal(out.better, false);
  assert.equal(out.rate, out.oldRate, 'and its own experience per hour');
  assert.equal(out.cross, 0);
  assert.equal(out.kinds, out.first, 'the last plan, step for step');
  assert.equal(out.changed, false);
});

test('an idle replan, five times over, gives the same steps and rate, with nothing changed: with crossings and without', () => {
  const run = (before) => json(before + `
    local out = {}
    for i = 1, 6 do
      local r = PLAN(true)
      out[#out + 1] = { kinds = KINDS(r), rate = r.xpPerHour, changed = r.changed and true or false, text = ns.Route.ChangedText(r) or false }
    end
    RESULT = ns.Json.Encode(out)`, {}, LOCK);
  for (const before of ['', 'ns.Route.CROSSINGS = {}\n']) {
    const out = run(before);
    const [first, ...rest] = out;
    for (const r of rest) {
      assert.equal(r.kinds, first.kinds, before);
      assert.equal(r.rate, first.rate);
      assert.equal(r.changed, false);
      assert.equal(r.text, false);
    }
    assert.equal(/cross:/.test(first.kinds), before === '');
  }
});

// (The two swap tests below need the last plan full to the minute, as it was
// made before a change of zone cost anything: ZONE_CHANGE_MIN is 0 there.
// With it, the plan has room left and the fill takes either quest without a
// swap. And as plans were before the plan's length became a range: two
// hours at most, PLAN_MAX_MINUTES 120, and the thin pool taken to the end
// of them, FILL_SHARE 0; with today's bar the plan ends at about 51
// minutes, with room for anything.)
// (And as plans were made before zone batches, Route.BATCH_ZONES 0: with
// them the plan takes another set of quests, with room left.)
const FULL = `ns.Route.FILL_SHARE = 0
  ns.Route.PLAN_MAX_MINUTES = 120
  ns.Route.BATCH_ZONES = 0
  ns.Route.EXCHANGE_ROUNDS, ns.Route.WALKED_TRIES = 0, 0 -- the swap loop alone (the exchange once the plan is full: route-room.test.js)
  SANITY_OFF("room", "left")
`;
test('a swap that does not raise the plan\'s rate is not taken: Kalimdor Chore 2 for Errand 2, at the same spot', () => {
  const out = json(FULL + `ns.Route.CROSSINGS = {}
    ns.Route.ZONE_CHANGE_MIN = 0
    local old = PLAN(true)
    local swaps = {}
    local select = ns.Route.Select
    ns.Route.Select = function(...)
      local k, b, i = select(...)
      for _, w in ipairs(i.swaps) do swaps[#swaps + 1] = table.concat(w.add, "+") .. ">" .. table.concat(w.drop, "+") end
      return k, b, i
    end
    local r = PLAN(true)
    RESULT = ns.Json.Encode({ swaps = swaps, errand = r.stops.t8002 ~= nil, chore = r.stops.t8022 ~= nil, rate = r.xpPerHour, oldRate = old.xpPerHour })`, {}, LOCK);
  assert.deepEqual(out.swaps, []);
  assert.equal(out.errand, true);
  assert.equal(out.chore, false);
  assert.equal(out.rate, out.oldRate);
});

test('the swap loop goes past a candidate that cannot make room for the next one that can', () => {
  // The whole-plan weighing off (PLAN_MARGIN; LOG_LOSS: all of them are of the log), to see the swap loop alone:
  // Stranglethorn is the best new work, but no quest of the last plan is
  // weak enough to make its 37 minutes of room; a quest by Camp Mojache,
  // worth less, can.
  const out = json(FULL + 'ns.Route.ZONE_CHANGE_MIN = 0\n' + LAST_PLAN + `
    ns.Route.PLAN_MARGIN, ns.Route.LOG_LOSS = 100, 0
    for i = 1, 4 do XP[8100 + i] = XP[8100 + i] * 3; XP[8200 + i] = XP[8200 + i] * 3 end
    ADD_QUEST(8300, "Mojache Task", 1444, 0.5, 0.46, false, 47); XP[8300] = 2500
    local swaps
    local select = ns.Route.Select
    ns.Route.Select = function(stops, here, opts)
      local k, b, i = select(stops, here, opts)
      if not opts.stand then swaps = i.swaps end -- (the new plan's)
      return k, b, i
    end
    local r = PLAN(true)
    local parts = {}
    for _, w in ipairs(swaps) do parts[#parts + 1] = table.concat(w.add, "+") .. ">" .. table.concat(w.drop, "+") end
    RESULT = ns.Json.Encode({ swaps = parts, task = r.stops.t8300 ~= nil, cross = COUNT(r, "cross") })`, {}, LOCK);
  assert.equal(out.cross, 0);
  assert.equal(out.task, true);
  assert.ok(out.swaps.some((s) => s.startsWith('8300>')), out.swaps.join(' '));
  assert.ok(out.swaps.length <= 5);
});

test('the outlook names the way to a zone across the sea, not yards: in the diagnostics and the zones ahead, in both languages', () => {
  const run = (locale) => json(`
    local r = PLAN(true)
    local line, diag
    for _, l in ipairs(ns.Route:ZonesAhead(r)) do if l:find("Stranglethorn") then line = l end end
    for _, l in ipairs(ns.Route:Diagnostics().outlook) do if l:find("Stranglethorn") then diag = l end end
    local ai
    for _, z in ipairs(ns.Route.OutlookForAI(r.outlook)) do if z.zone == "Stranglethorn Vale" then ai = z end end
    RESULT = ns.Json.Encode({ line = line, diag = diag, ai = ai })`, { LOCALE: locale }, LOCK);
  const en = run('enUS');
  assert.match(en.diag, /^\d+\. Stranglethorn Vale 45, 8 quests, \d+ xp, across: boat from Ratchet, about \d+ min, /);
  assert.doesNotMatch(en.diag, / yd/);
  assert.match(en.line, /Stranglethorn Vale \(45\) · 8 quests · about [\d,]+ XP, [\d,]+ XP\/hour · across: boat from Ratchet, about \d+ min · /);
  assert.equal(en.ai.crossing, 'boat');
  assert.equal(en.ai.crossingFrom, 'Ratchet');
  assert.ok(en.ai.crossingMinutes > 20);
  const es = run('esES');
  assert.match(es.line, /al otro lado: barco desde Trinquete, unos \d+ min/);
});

// At Camp Mojache: rich log quests close by (6000 xp each, `n` of them), and
// a complete 500 xp hand-in far away in Ashenvale.
const LOW = (n) => SEA + `
  MAP, POS, ZONE, SUBZONE = 1444, { 0.755, 0.441 }, "Feralas", "Camp Mojache"
  XP = {}
  GetQuestLogRewardXP = function(id) return XP[id] or 900 end
  local spots = { { 1444, 0.3, 0.3 }, { 1444, 0.6, 0.6 }, { 1444, 0.5, 0.7 }, { 1441, 0.2, 0.5 }, { 1444, 0.4, 0.4 }, { 1441, 0.6, 0.2 },
    { 1444, 0.2, 0.6 }, { 1444, 0.7, 0.3 }, { 1441, 0.4, 0.4 }, { 1441, 0.7, 0.6 } }
  for i = 1, ${n} do local sp = spots[i]; ADD_QUEST(8000 + i, "Rich Errand " .. i, sp[1], sp[2], sp[3], false, 47); XP[8000 + i] = 6000 end
  ADD_QUEST(8400, "Far Report", 1440, 0.9, 0.1, true, 46); XP[8400] = 500
`;

test('the fill: a far hand-in worth a small share of the plan\'s rate is not taken, and is dropped from a kept plan, once', () => {
  const out = json(`
    ns.Route.FILL_SHARE = 0
    local r = PLAN(true)
    local a = { before = r.stops.t8400 ~= nil, beforeRate = r.xpPerHour }
    ns.Route.FILL_SHARE = 0.5
    r = PLAN(true)
    a.kept, a.rate = r.stops.t8400 ~= nil, r.xpPerHour
    a.changed = ns.Route.ChangedText(r) or false
    a.elsewhere = ns.Route:Diagnostics().handInElsewhere or false
    a.later = {}
    for i = 1, 3 do r = PLAN(true); a.later[#a.later + 1] = { far = r.stops.t8400 ~= nil, changed = r.changed and true or false } end
    a.fresh = {}
    ns.Core:CharData().route = nil
    r = PLAN(true)
    a.fresh = r.stops.t8400 ~= nil
    RESULT = ns.Json.Encode(a)`, {}, LOW(10));
  assert.equal(out.before, true, 'without the rule the fill takes it');
  assert.equal(out.kept, false);
  assert.ok(out.rate > out.beforeRate);
  assert.equal(out.changed, 'Changed since the last plan: dropped Far Report (worth too little for the way).');
  assert.equal(out.elsewhere, '1: Far Report in Ashenvale');
  assert.deepEqual(out.later, [{ far: false, changed: false }, { far: false, changed: false }, { far: false, changed: false }]);
  assert.equal(out.fresh, false, 'nor in a plan made afresh');
  const es = json(`
    ns.Route.FILL_SHARE = 0
    PLAN(true)
    ns.Route.FILL_SHARE = 0.5
    RESULT = ns.Json.Encode({ changed = ns.Route.ChangedText(PLAN(true)) })`, { LOCALE: 'esES' }, LOW(10));
  assert.match(es.changed, /Far Report \(rinde muy poco para el camino\)/);
});

test('the fill: a plan under its least (PLAN_MIN_MINUTES) has no bar: a far hand-in worth little goes in', () => {
  const out = json(`
    local r = PLAN(true)
    RESULT = ns.Json.Encode({ far = r.stops.t8400 ~= nil, minutes = r.minutes })`, {}, LOW(2));
  assert.equal(out.far, true, `${out.minutes} min`);
});

// Closer to the game: the hearthstone bound in Thunder Bluff (a city that is
// a map of its own), seen where the game gave no world position for it, and
// ready; and, in the first case, Stranglethorn's quests known only by their
// zone (no map point from the game, no place from QuestieDB).
const BLUFF = `
  MAPS[1456] = { name = "Thunder Bluff", mapType = 3, parentMapID = 1414, ox = -3000, oy = 10500 }
  AREAS[1638] = "Thunder Bluff"; AREA_OF[1456] = 1638
  BIND = "Thunder Bluff"
`;
const ZONE_ONLY = `
  ONMAP[1434] = {}
  for _, id in ipairs({ 8101, 8102, 8103, 8104, 8201, 8202, 8203, 8204 }) do NEXT_WAYPOINT[id] = nil; NPCS[9000 + id].spawns = {} end
`;
const OUTLOOK_STV = `
  ns.Core:CharData().routeBind = { map = 1456, x = 50, y = 50, zone = "Thunder Bluff", name = "Thunder Bluff" }
  local r = PLAN(true)
  local d = ns.Route:Diagnostics()
  local a = { hearth = COUNT(r, "hearth"), cross = COUNT(r, "cross"), place = d.hearthPlace }
  for _, l in ipairs(d.outlook) do if l:find("Stranglethorn") then a.diag = l end end
  for _, l in ipairs(d.outlookCheck or {}) do if l:find("Stranglethorn") then a.check = l end end
  for _, l in ipairs(ns.Route:ZonesAhead(r)) do if l:find("Stranglethorn") then a.line = l end end
  for _, z in ipairs(r.outlook) do if z.name == "Stranglethorn Vale" then a.xp, a.minutes, a.perHour = z.xp, z.minutes, z.perHour end end
  RESULT = ns.Json.Encode(a)`;

test('the outlook across the sea, as in the game: quests known only by their zone count the crossing, not 5 minutes', () => {
  const out = json(OUTLOOK_STV, {}, LOCK + BLUFF + ZONE_ONLY);
  const way = Number(/across: boat from Ratchet, about (\d+) min/.exec(out.diag)?.[1]);
  assert.ok(way >= 20, out.diag);
  assert.match(out.check, /^Stranglethorn Vale: across Eastern Kingdoms \(side \d+\), 8 stops, 0 placed, nearest false .*crossing \d+ min by boat-ratchet-bootybay, trip \d+ min$/);
  assert.match(out.line, /across: boat from Ratchet, about \d+ min/);
  assert.ok(out.minutes >= way, `${out.minutes} min`);
  assert.ok(Math.abs(out.perHour - out.xp * 60 / out.minutes) < out.perHour * 0.02, `${out.perHour} xp/h in ${out.minutes} min`);
  assert.ok(out.perHour < out.xp * 60 / way, 'the trip counts the crossing');
  // The route crosses by boat once, and goes on over there from where it lands.
  assert.equal(out.cross, 1);
  assert.equal(out.hearth, 0);
  assert.match(out.place, /^Thunder Bluff: map 1456, c false, wx false, cont 1414, ready in 0 min$/);
});

test('the outlook across the sea: a bind with no world position is not taken for one across the sea', () => {
  const out = json(OUTLOOK_STV, {}, LOCK + BLUFF);
  assert.match(out.check, /crossing \d+ min by boat-ratchet-bootybay/);
  assert.match(out.diag, /across: boat from Ratchet, about \d+ min/);
  assert.equal(out.hearth, 0);
});

test('a plan there and back, the character 200 yd on when the AI answers: both rates are what the orders give from there with nothing cut, over the length stretched to them', () => {
  const out = json(`
    LONE_RULE_ON()
    local r = PLAN(true)
    -- The route's own order given back from where the character stands, and what both rates are with nothing cut.
    local function answer(id, extra)
      r.ai = { state = "asking", id = id, t0 = GetTime() }
      local own = {}
      for _, st in ipairs(r.steps) do if st.stop then own[#own + 1] = { kind = st.kind, stop = st.stop } end end
      local data = { steps = own }
      for k, v in pairs(extra or {}) do data[k] = v end
      ns.Route:OnResult({ id = id, ok = true, model = "Test AI", data = data })
      return { rates = r.aiRates, diag = ns.Route:Diagnostics().aiRates }
    end
    local ctx = ns.Route.TimeContext(r.flights, r.speed, r.hearth, r.crossings or {}, r.speedRaw)
    local function whole()
      local m, xp = ns.Route.OrderMinutes(r.steps, r, ctx, nil, ns.Route.Here())
      local over = math.ceil(m - 1e-9)
      return { minutes = m, over = over, rate = math.floor(xp / over * 60 + 0.5) }
    end
    local a = { horizon = r.horizon, cross = COUNT(r, "cross") }
    GO(1413, 0.55, 0.55)
    a.whole, a.after = whole(), answer("ai1")
    RESULT = ns.Json.Encode(a)`, {}, SEA + THERE_AND_BACK);
  assert.equal(out.cross, 2);
  assert.ok(out.whole.minutes > out.horizon, JSON.stringify(out));
  assert.equal(out.after.rates.over, out.horizon + 1);
  assert.equal(out.after.rates.own, out.whole.rate);
  assert.equal(out.after.rates.ai, out.whole.rate);
});
