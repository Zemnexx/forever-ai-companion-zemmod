// Shared work in the quest route (Route.lua, QuestHelp.lua, route.js): quests
// that need the same creatures, objects or items, or work the same area, are
// picked up before the area is worked and done in one pass.
import test from 'node:test';
import assert from 'node:assert/strict';
import { runLua } from './helpers.js';
import { buildRouteSystem, checkPlan, repairGroupOrder } from '../src/route.js';
import { BOOT, ROUTE_FILES, ROUTE_PRELUDE } from './route-game.js';

const lua = (script, globals = {}, before = '') => runLua(before + BOOT + script, globals, ROUTE_FILES, ROUTE_PRELUDE);
const json = (script, globals, before) => JSON.parse(lua(script, globals, before));

// The owner's case: at the Dragonmurk in Dustwallow Marsh, two quests in the
// log need Firemane creatures (scouts and flamecallers, side by side); two
// more, from quest givers a little past the Dragonmurk, need the same ones
// (one through an item the flamecallers drop). Each zone map is 4000 yd
// across: one map unit is 40 yd.
const FIREMANE = `
  for k in pairs(QUESTS) do QUESTS[k] = nil end
  LOG = {}
  MAP, POS, ZONE, SUBZONE = 1445, { 0.35, 0.30 }, "Dustwallow Marsh", "Brackenwall Village"
  local function spread(x, y) return { { x, y }, { x + 1, y }, { x, y + 1 }, { x + 1, y + 1 }, { x - 1, y } } end
  NPCS[7001] = { name = "Firemane Scout", spawns = { [15] = spread(61, 70) } }
  NPCS[7002] = { name = "Firemane Flamecaller", spawns = { [15] = spread(62, 71) } }
  ITEMS[7401] = { name = "Firemane Flame", npcDrops = { 7002 } }
  ADD_QUEST(7101, "Dragonmurk Scouts", 1445, 0.61, 0.70)
  QUESTS[7101].objectives = { { { 7001, "Firemane Scout" } } }
  OBJECTIVES[7101] = { { text = "Firemane Scout slain: 0/10", numRequired = 10, finished = false } }
  ADD_QUEST(7102, "Flamecaller Menace", 1445, 0.62, 0.72)
  QUESTS[7102].objectives = { { { 7002 } } }
  function GIVER(id, name, x, y, area) NPCS[id] = { name = name, friendlyToFaction = "H", spawns = { [area or 15] = { { x, y } } } } end
  GIVER(7301, "Krog", 70, 80)
  GIVER(7302, "Tharg", 71, 80)
  QUESTS[7201] = QUEST_ROW("Scout Bounty", 15, 25, 7301, { objectives = { { { 7001 } } }, finishedBy = { { 7301 } } })
  QUESTS[7202] = QUEST_ROW("Firemane Flames", 15, 25, 7302, { objectives = { nil, nil, { { 7401 } } }, finishedBy = { { 7302 } } })
`;

// Where each group's steps sit in the order: the pick-ups, the objectives
// and the turn-ins of group G1, by their index among the steps.
const SHAPE = `
  function SHAPE(r, group)
    local out = { pickups = {}, objectives = {}, turnins = {}, order = KINDS(r) }
    local inGroup = {}
    for _, s in pairs(r.stops) do if s.group == group then inGroup[s.q] = true end end
    for i, st in ipairs(r.steps) do
      local s = st.stop and r.stops[st.stop]
      if s and inGroup[s.q] then table.insert(out[s.kind .. "s"], i) end
    end
    return out
  end
`;
const contiguous = (list) => list.every((v, i) => i === 0 || v === list[i - 1] + 1);

test('the owner\'s case: both quests from the givers nearby are picked up before the Dragonmurk, which is worked once', () => {
  const out = json(SHAPE + `
    local r = PLAN(true)
    local a = SHAPE(r, "G1")
    a.groups = r.groups
    a.shared = { r.stops.p7201.sharedWith, r.stops.p7202.sharedWith }
    a.extra = r.stops.p7201.extra or false
    RESULT = ns.Json.Encode(a)`, {}, FIREMANE);
  assert.equal(out.groups.length, 1);
  assert.deepEqual(out.groups[0].quests, [7101, 7102, 7201, 7202]);
  assert.deepEqual(out.groups[0].log, [7101, 7102]);
  assert.deepEqual(out.groups[0].pickups, [7201, 7202]);
  assert.deepEqual(out.groups[0].names, ['Firemane Scout', 'Firemane Flamecaller', 'Firemane Flame']);
  assert.deepEqual([out.groups[0].area.zone, out.groups[0].area.x, out.groups[0].area.y], ['Dustwallow Marsh', 61, 70]);
  // Pick up A, pick up B, then all four objectives in one pass, then the turn-ins.
  assert.equal(out.pickups.length, 2);
  assert.equal(out.objectives.length, 4, out.order);
  assert.ok(Math.max(...out.pickups) < Math.min(...out.objectives), out.order);
  assert.ok(contiguous(out.objectives), out.order);
  assert.ok(Math.min(...out.turnins) > Math.max(...out.objectives), out.order);
  // Why each pick-up is there: the quest in the log it shares the most with.
  assert.deepEqual(out.shared, [{ title: 'Dragonmurk Scouts', names: 'Firemane Scout' }, { title: 'Flamecaller Menace', names: 'Firemane Flamecaller' }]);
});

test('without knowing what the quests need: no group, the Dragonmurk\'s objectives first, and the quests to pick up left out (no place for their work)', () => {
  const out = json(SHAPE + `
    for _, id in ipairs({ 7101, 7102, 7201, 7202 }) do QUESTS[id].objectives = nil end
    local r = PLAN(true)
    RESULT = ns.Json.Encode({ order = KINDS(r), groups = r.groups or false, noPlace = r.excluded.noPlace or 0 })`, {}, FIREMANE);
  assert.equal(out.groups, false);
  assert.match(out.order, /^objective:o710\d,objective:o710\d,/);
  assert.doesNotMatch(out.order, /pickup/, 'never only picked up');
  assert.equal(out.noPlace, 2);
});

test('what a quest needs is read from QuestieDB: kill, collect through a dropped item, kill credit, the areas', () => {
  const out = json(`
    OBJECTS[7501] = { name = "Firemane Egg", spawns = { [15] = { { 30, 30 }, { 31, 30 }, { -1, -1 } } } }
    NPCS[7003] = { name = "Firemane Whelp", spawns = { [15] = { { 80, 20 } } } }
    QUESTS[7210] = QUEST_ROW("Mixed Work", 15, 25, 7301, { objectives = { nil, { { 7501, "Egg" } }, nil, nil, { { { 7003, 7001 }, 7003, "Whelps" } } } })
    QUESTS[7211] = QUEST_ROW("Odd Data", 15, 25, 7301, { objectives = { "junk", { 5 }, { { "x" } } } })
    -- An item QuestieDB has no entry for: the objective's own text names it (no source, no place).
    QUESTS[7212] = QUEST_ROW("Unknown Item", 15, 25, 7301, { objectives = { nil, nil, { { 9999, "Strange Scale" } } } })
    local raw = ns.QuestHelp:Needs({ 7202, 7210, 7211, 7212, 99999 })
    RESULT = ns.Json.Encode({ item = raw[7202], mixed = raw[7210], odd = raw[7211], unnamed = raw[7212].targets, unknown = raw[99999] == nil })`, {}, FIREMANE);
  // An item: what it is called, the creature it drops from, where that creature is, its
  // spawn points there (the route's respawn floor) and the zones it spawns in (the
  // route checks the game's place for a quest in the log against them).
  assert.deepEqual(out.item.targets, [{ key: 'i7401', name: 'Firemane Flame', kind: 'collect', via: ['n7002'], viaNames: ['Firemane Flamecaller'],
    at: { zone: 'Dustwallow Marsh', x: 62.2, y: 71.4 }, spawns: 5, zones: ['Dustwallow Marsh'] }]);
  assert.deepEqual(out.item.areas, [{ zone: 'Dustwallow Marsh', x: 62.2, y: 71.4, n: 5 }]);
  assert.equal(out.item.zone, 'Dustwallow Marsh');
  // (Who takes it back, with the NPC's key: the route learns how long each NPC takes to reach.)
  assert.deepEqual(out.item.finisher, { name: 'Tharg', key: 'n7302', at: { zone: 'Dustwallow Marsh', x: 71, y: 80 } });
  // An object to use (a point in an instance, -1, skipped) and a kill credit for several creatures.
  assert.deepEqual(out.mixed.targets.map((t) => [t.key, t.name, t.kind, t.via || []]), [
    ['o7501', 'Firemane Egg', 'use', []], ['n7003', 'Firemane Whelp', 'kill', ['n7001']]]);
  assert.equal(out.mixed.areas.length, 3);
  assert.equal(out.mixed.areas[0].n, 5, 'the largest area first: the scouts counted for the kill credit');
  // Shapes that are not what QuestieDB uses are skipped, never an error.
  assert.deepEqual(out.odd.targets, []);
  assert.deepEqual(out.unnamed, [{ key: 'i9999', name: 'Strange Scale', kind: 'collect', via: [], viaNames: [] }]);
  assert.equal(out.unknown, true);
});

test('shared work only through a dropped item, areas that overlap without a shared id, and neither', () => {
  const out = json(`
    NPCS[7003] = { name = "Mire Lurker", spawns = { [15] = { { 69, 70 }, { 70, 70 } } } }
    QUESTS[7103] = QUEST_ROW("Lurkers", 15, 25, 7301, { objectives = { { { 7003 } } } })
    local raw = ns.QuestHelp:Needs({ 7101, 7102, 7103, 7202 })
    local n = {}
    for id, x in pairs(raw) do n[id] = ns.Route.NeedOf(x) end
    local a = {}
    -- Side by side (about 57 yd): the same area, though no creature is the same.
    a.area = ns.Route.Shares(n[7101], n[7102], 7101, 7102)
    a.area.area = nil
    -- About 320 yd apart: nothing shared.
    a.apart = ns.Route.Shares(n[7101], n[7103], 7101, 7103) or false
    -- Without any area: the item's creature still tells.
    for _, x in pairs(n) do x.a = {} end
    a.item = ns.Route.Shares(n[7102], n[7202], 7102, 7202)
    a.none = ns.Route.Shares(n[7101], n[7202], 7101, 7202) or false
    RESULT = ns.Json.Encode(a)`, {}, FIREMANE);
  assert.equal(out.area.byArea, true);
  assert.deepEqual(out.area.names, []);
  assert.ok(out.area.d > 50 && out.area.d < 60, String(out.area.d));
  assert.equal(out.apart, false);
  assert.deepEqual(out.item.names, ['Firemane Flamecaller', 'Firemane Flame']);
  assert.equal(out.item.byArea, undefined);
  assert.equal(out.none, false);
});

test('a quest giver far out of the way, but the route goes there anyway: the quest keeps its group', () => {
  // Tharg 1,281 yd out of the way, past GROUP_DETOUR, but in the zone the character stands in and
  // worth picking up on its own: the route makes the pick-up anyway, so the group's order holds.
  const out = json(SHAPE + `
    GIVER(7302, "Tharg", 10, 10)
    local r = PLAN(true)
    local a = SHAPE(r, "G1")
    a.groups = r.groups
    a.left = ns.RouteUI:ViewData().leftOut or ""
    a.diag = ns.Collect:Snapshot().routeDiagnostics.notGrouped or false
    -- Without the route's own choice (only the group would pull it in): refused, with the distances.
    local built = ns.Route:Build()
    local _, _, left = ns.Route.FindGroups(built.stops, built.needs, ns.Route.Here(), {})
    a.refused = left
    RESULT = ns.Json.Encode(a)`, {}, FIREMANE);
  assert.deepEqual(out.groups[0].quests, [7101, 7102, 7201, 7202]);
  assert.ok(Math.max(...out.pickups) < Math.min(...out.objectives), out.order);
  assert.doesNotMatch(out.left, /Not grouped/);
  assert.equal(out.diag, false);
  assert.equal(out.refused.length, 1);
  assert.deepEqual([out.refused[0].q, out.refused[0].why, out.refused[0].yards, out.refused[0].here], [7202, 'far', 1281, 1281]);
  // The partner whose place is nearest the giver, what they share, and that distance.
  assert.ok([7101, 7102].includes(out.refused[0].partner.q));
  assert.ok(out.refused[0].partner.d > 1000, String(out.refused[0].partner.d));
});

test('the caps and the level limit still hold with shared work', () => {
  const out = json(SHAPE + `
    local a = {}
    local r = PLAN(true)
    a.hard = r.excluded.hard or 0
    a.p7203 = r.stops.p7203 ~= nil
    a.o7203 = r.stops.o7203 ~= nil
    a.group7203 = r.stops.p7203 and r.stops.p7203.group or false
    a.hint = false
    for _, h in ipairs(r.hints or {}) do if h.q == 7203 then a.hint = true end end
    ns.Route.MAX_STOPS = 5
    r = PLAN(true)
    local n = 0
    for _ in pairs(r.stops) do n = n + 1 end
    a.stops, a.steps = n, #r.steps
    a.groups = r.groups
    RESULT = ns.Json.Encode(a)`, {}, FIREMANE + `
    -- Needs the same scouts, but 3 levels above (the limit is +2): though its giver stands by Krog's,
    -- it is never picked up (no objective, no group, no hint): too hard.
    GIVER(7303, "Mok", 69, 79)
    QUESTS[7203] = QUEST_ROW("Scout Warlord", 15, 28, 7303, { objectives = { { { 7001 } } } })
    QUESTS[7203].requiredLevel = 25
  `);
  assert.equal(out.hard, 1);
  assert.equal(out.p7203, false);
  assert.equal(out.o7203, false);
  assert.equal(out.group7203, false);
  assert.equal(out.hint, false);
  assert.ok(out.stops <= 5, String(out.stops));
  assert.ok(out.steps <= 25);
  // Within 5 stops the whole group (10 stops) does not fit: its quests come in one by one, by
  // experience per minute (a quest to pick up is worth more than the stand-in's 900 xp of a quest
  // in the log), and the two kept still share their work.
  assert.equal(out.groups.length, 1);
  assert.equal(out.groups[0].quests.length, 2);
  assert.ok(out.groups[0].quests.every((q) => [7101, 7102, 7201, 7202].includes(q)), JSON.stringify(out.groups));
});

// The scouts' quest leads to another that needs the same scouts (handed in to its giver: a
// quest to pick up whose hand-in has no place is left out).
const CHAIN = `
  QUESTS[7101].nextQuestInChain = 7204
  QUESTS[7204] = QUEST_ROW("Scout Captain", 15, 25, 7301, { objectives = { { { 7001 } } }, preQuestSingle = { 7101 }, finishedBy = { { 7301 } } })
`;

test('a follow-up in a chain is predicted after its first part\'s hand-in, never grouped, and the details say it sends the player back', () => {
  const out = json(`
    local r = PLAN(true)
    local i
    for k, st in ipairs(r.steps) do if st.stop == "o7101" then i = k end end
    local raw = ns.QuestHelp:Needs({ 7101, 7204 })
    local a, b = ns.Route.NeedOf(raw[7101]), ns.Route.NeedOf(raw[7204])
    local p = r.stops.p7204
    local ip, it
    for k, st in ipairs(r.steps) do if st.stop == "p7204" then ip = k elseif st.stop == "t7101" then it = k end end
    RESULT = ns.Json.Encode({ details = ns.Route:DetailsText(i), p7204 = p ~= nil, predicted = p and p.predicted or false,
      group7204 = p and p.group or false, after = (ip and it and ip > it) or false, quests = r.groups[1].quests,
      shares = ns.Route.Shares(a, b, 7101, 7204) or false, work = ns.Route.SharedWork(a, b) ~= nil })`, {}, FIREMANE + CHAIN);
  assert.equal(out.p7204, true, 'predicted: it opens when its first part is handed in');
  assert.equal(out.predicted, true);
  assert.equal(out.group7204, false);
  assert.equal(out.after, true, 'after the hand-in that opens it');
  assert.deepEqual(out.quests, [7101, 7102, 7201, 7202]);
  assert.equal(out.shares, false);
  assert.equal(out.work, true);
  assert.match(out.details, /Its follow-up, Scout Captain, sends you back here\./);
});

test('beyond the pool\'s bound: a quest that shares the work comes in, though not among the nearest in level', () => {
  const out = json(`
    -- A pool of 7: the seven at the character's level fill it.
    ns.Route.POOL_MAX = 7
    local r = PLAN(true)
    local d = ns.Route:Diagnostics()
    RESULT = ns.Json.Encode({ p7201 = r.stops.p7201 and r.stops.p7201.extra or false, group = r.groups and r.groups[1].quests,
      via = d.groupPickups, order = KINDS(r) })`, {}, FIREMANE + `
    -- In the Barrens, with the Dragonmurk's quests in the log; seven quests at the character's level in
    -- Dustwallow fill the pool, the one that shares the scouts is two levels below.
    MAP, POS, ZONE, SUBZONE = 1413, { 0.9, 0.9 }, "The Barrens", ""
    QUESTS[7202] = nil
    QUESTS[7201].questLevel, QUESTS[7201].requiredLevel = 23, 20
    GIVER(7350, "Filler", 50, 50)
    for i = 1, 7 do QUESTS[7360 + i] = QUEST_ROW("Errand " .. i, 15, 25, 7350) end
  `);
  assert.equal(out.p7201, true);
  assert.deepEqual(out.group, [7101, 7102, 7201]);
  assert.deepEqual(out.via, ["p7201 via G1 (with Dragonmurk Scouts, beyond the pool's bound)"]);
});

test('the request carries what each quest needs and the groups; the prompt says how to use them', () => {
  const out = json(`
    local r = PLAN(true)
    local p = ns.Route:Payload(r)
    local byId = {}
    for _, s in ipairs(p.stops) do byId[s.id] = s.needs or false end
    RESULT = ns.Json.Encode({ needs = byId, groups = p.groups })`, {}, FIREMANE);
  assert.deepEqual(out.needs.o7101, { targets: ['Firemane Scout x10'], area: 'A1', group: 'G1' });
  assert.deepEqual(out.needs.p7202, { targets: ['Firemane Flame (from Firemane Flamecaller)'], area: 'A1', group: 'G1' });
  assert.equal(out.needs.t7101, false, 'a turn-in carries no needs');
  assert.equal(out.groups.length, 1);
  const g = out.groups[0];
  assert.deepEqual([g.id, g.area, g.zone], ['G1', 'A1', 'Dustwallow Marsh']);
  assert.deepEqual(g.quests, [7101, 7102, 7201, 7202]);
  assert.deepEqual(g.pickups, ['p7201', 'p7202']);
  assert.deepEqual([...g.objectives].sort(), ['o7101', 'o7102', 'o7201', 'o7202']);
  assert.deepEqual(g.sharedTargets, ['Firemane Scout', 'Firemane Flamecaller', 'Firemane Flame']);
  const system = buildRouteSystem('en');
  assert.match(system, /"groups": quests that share work/);
  assert.match(system, /Quests of one group are all picked up before the group's area is worked/);
  assert.match(system, /kills made before a quest is picked up do not count for it/);
  assert.match(system, /A group's pick-up never comes after one of its objectives\./);
  assert.match(system, /"needs": what its quest asks for/);
});

test('the answer check repairs a group\'s objective before one of its pick-ups, in the app and in the addon', () => {
  const out = json(`
    local r = PLAN(true)
    local steps = {
      { kind = "objective", stop = "o7101" }, { kind = "pickup", stop = "p7201" }, { kind = "objective", stop = "o7102" },
      { kind = "pickup", stop = "p7202" }, { kind = "objective", stop = "o7201" }, { kind = "objective", stop = "o7202" },
      { kind = "turnin", stop = "t7101" }, { kind = "turnin", stop = "t7102" }, { kind = "turnin", stop = "t7201" }, { kind = "turnin", stop = "t7202" },
    }
    local checked, dropped = ns.Route.CheckAnswer({ steps = steps }, r)
    local order = {}
    for _, st in ipairs(checked) do order[#order + 1] = st.stop end
    RESULT = ns.Json.Encode({ order = order, dropped = dropped, payload = ns.Route:Payload(r) })`, {}, FIREMANE);
  assert.deepEqual(out.order, ['p7201', 'p7202', 'o7101', 'o7102', 'o7201', 'o7202', 't7101', 't7102', 't7201', 't7202']);
  assert.deepEqual(out.dropped, { 'group order repaired': 2 });
  // The app: the same answer against the same request.
  const answer = { steps: [
    { kind: 'objective', stop: 'o7101' }, { kind: 'pickup', stop: 'p7201' }, { kind: 'objective', stop: 'o7102' },
    { kind: 'pickup', stop: 'p7202' }, { kind: 'objective', stop: 'o7201' }, { kind: 'objective', stop: 'o7202' },
    { kind: 'turnin', stop: 't7101' }, { kind: 'turnin', stop: 't7102' }, { kind: 'turnin', stop: 't7201' }, { kind: 'turnin', stop: 't7202' },
  ] };
  const checked = checkPlan(answer, out.payload);
  assert.deepEqual(checked.steps.map((s) => s.stop), ['p7201', 'p7202', 'o7101', 'o7102', 'o7201', 'o7202', 't7101', 't7102', 't7201', 't7202']);
  assert.deepEqual(checked.dropped, [{ why: 'group order repaired', n: 2 }]);
});

test('the group repair moves only pick-ups still in the plan, and keeps the rest of the order', () => {
  const stops = new Map([
    ['p1', { id: 'p1', kind: 'pickup', quest: 1, needs: { group: 'G1' } }],
    ['p2', { id: 'p2', kind: 'pickup', quest: 2, needs: { group: 'G1' } }],
    ['o1', { id: 'o1', kind: 'objective', quest: 1, needs: { group: 'G1' } }],
    ['o3', { id: 'o3', kind: 'objective', quest: 3, needs: { group: 'G1' } }],
    ['p9', { id: 'p9', kind: 'pickup', quest: 9 }],
  ]);
  const ids = (r) => r.steps.map((s) => s.stop || s.kind);
  const a = repairGroupOrder([{ stop: 'o3' }, { kind: 'travel' }, { stop: 'p9' }, { stop: 'p1' }, { stop: 'o1' }, { stop: 'p2' }], stops);
  assert.deepEqual(ids(a), ['p1', 'p2', 'o3', 'travel', 'p9', 'o1']);
  assert.equal(a.moved, 2);
  // p2 left out by the AI: nothing to move for it.
  const b = repairGroupOrder([{ stop: 'p1' }, { stop: 'o3' }, { stop: 'o1' }], stops);
  assert.deepEqual(ids(b), ['p1', 'o3', 'o1']);
  assert.equal(b.moved, 0);
});

test('the re-sort keeps the group\'s rule: never an objective of the group before its remaining pick-ups, unless skipped', () => {
  const out = json(SHAPE + `
    local r = PLAN(true)
    local a = {}
    -- Krog's quest picked up: part of the plan already, nothing added twice.
    ACCEPT(7201, "Scout Bounty")
    local n = 0
    for _, st in ipairs(r.steps) do if st.stop == "o7201" then n = n + 1 end end
    a.once = n
    a.added = r.added or false
    -- At the Dragonmurk now, the objectives right here: Tharg's quest still comes first.
    GO(1445, 0.61, 0.70)
    ns.Route:Resort("elsewhere")
    a.after = SHAPE(r, "G1")
    -- Tharg's quest skipped: the objectives no longer wait for it.
    for i, st in ipairs(r.steps) do if st.stop == "p7202" and not st.state then ns.Route:Skip(i) end end
    ns.Route:Resort("elsewhere")
    local cur = ns.Route:CurrentIndex(r)
    a.next = r.steps[cur].kind
    RESULT = ns.Json.Encode(a)`, {}, FIREMANE);
  assert.equal(out.once, 1);
  assert.equal(out.added, false);
  const remaining = out.after.pickups.filter((i) => i > 1);
  assert.equal(remaining.length, 1, out.after.order);
  assert.ok(remaining[0] < Math.min(...out.after.objectives), out.after.order);
  assert.equal(out.next, 'objective');
});

// The AI left Krog's quest out; Tharg's is picked up and the Dragonmurk is next.
// (Leaving a quest out costs this short plan more than AI_LEFT_SHARE of its
// experience: that check is turned off, these tests are about the hint.)
const LEFT_OUT = `
  ns.Route.AI_LEFT_SHARE = 1
  local r = PLAN(true)
  r.ai = { state = "asking", id = "ai1" }
  ns.Route:OnResult({ id = "ai1", ok = true, data = { steps = {
      { kind = "pickup", stop = "p7202" }, { kind = "objective", stop = "o7101" }, { kind = "objective", stop = "o7102" },
      { kind = "objective", stop = "o7202" }, { kind = "turnin", stop = "t7101" }, { kind = "turnin", stop = "t7102" },
      { kind = "turnin", stop = "t7202" } },
    leftOut = { { stop = "p7201", why = "later" }, { stop = "o7201", why = "later" }, { stop = "t7201", why = "later" } } } })
  ACCEPT(7202, "Firemane Flames")
`;

test('the hint: a quest giver nearby with the same targets, one line, not again once dismissed or skipped, off by option', () => {
  const out = json(LEFT_OUT + `
    local a = {}
    a.current = r.steps[ns.Route:CurrentIndex(r)].stop
    a.far = ns.Route:Hint() or false
    GO(1445, 0.68, 0.78)
    a.near = ns.Route:Hint()
    a.tracker = ns.RouteUI:TrackerData().hint.text
    ns.RouteUI:RefreshTracker()
    a.line = ns.RouteUI.trackerParts.hint.text
    a.shown = ns.RouteUI.trackerParts.hint.shown
    -- Dismissed: not again for this quest.
    ns.RouteUI.trackerParts.hintClose.scripts.OnClick(ns.RouteUI.trackerParts.hintClose)
    a.dismissed = ns.Route:Hint() or false
    -- A quest the player skipped is not hinted either.
    r.hintDismissed = nil
    r.steps[#r.steps + 1] = { kind = "pickup", stop = "p7201", state = "skipped" }
    a.skipped = ns.Route:Hint() or false
    table.remove(r.steps)
    -- Off by option.
    ns.Route:SetOption("hints", false)
    a.off = ns.Route:Hint() or false
    ns.Route:SetOption("hints", true)
    -- Only while working an objective: not on a turn-in.
    a.back = ns.Route:Hint() and true or false
    for _, st in ipairs(r.steps) do if st.kind == "objective" then st.state = "done" end end
    a.onTurnin = ns.Route:Hint() or false
    RESULT = ns.Json.Encode(a)`, {}, FIREMANE);
  assert.equal(out.current, 'o7101');
  assert.equal(out.far, false, 'Krog is far from where the character stands');
  assert.equal(out.near.q, 7201);
  assert.equal(out.near.text, 'Also here: Scout Bounty from Krog, 113 yd: same targets as Dragonmurk Scouts');
  assert.equal(out.tracker, out.near.text);
  assert.match(out.line, /Also here: Scout Bounty from Krog/);
  assert.equal(out.shown, true);
  assert.equal(out.dismissed, false);
  assert.equal(out.skipped, false);
  assert.equal(out.off, false);
  assert.equal(out.back, true);
  assert.equal(out.onTurnin, false);
});

test('shared work in Spanish: the details, a pick-up\'s reason, one pass in the list, the hint and the options', () => {
  const run = (locale) => json(LEFT_OUT + `
    local a = {}
    GO(1445, 0.68, 0.78)
    a.hint = ns.Route:Hint().text
    PLAN(true)
    r = ns.Route:Current()
    local v = ns.RouteUI:ViewData()
    a.subs = {}
    for _, row in ipairs(v.rows) do a.subs[#a.subs + 1] = ns.RouteUI.RowSub(row) end
    local i
    for k, st in ipairs(r.steps) do if st.stop == "o7101" then i = k end end
    a.details = ns.Route:DetailsText(i)
    for k, st in ipairs(r.steps) do if st.stop == "p7201" then i = k end end
    a.pickup = ns.Route:DetailsText(i)
    GIVER(7302, "Tharg", 10, 10)
    a.far = ns.Route:NotGroupedText({ notGrouped = { { q = 7202, title = "Firemane Flames", why = "far", yards = 1281 } } })
    a.option = ns.L.ROUTE_OPT_HINTS
    RESULT = ns.Json.Encode(a)`, { LOCALE: locale }, FIREMANE + CHAIN);
  const en = run('enUS');
  assert.match(en.details, /Needs: Firemane Scout x10\./);
  assert.match(en.details, /Shares targets with: Flamecaller Menace \(same area\); Scout Bounty \(Firemane Scout\); Firemane Flames \(same area\)\./);
  assert.match(en.details, /Its follow-up, Scout Captain, sends you back here\./);
  assert.match(en.pickup, /Needs: Firemane Scout\./);
  assert.ok(en.subs.some((t) => t.includes('needs the same Firemane Scout as Dragonmurk Scouts')), en.subs.join('\n'));
  // (Two on each visit, as Scout Captain sends the player back anyway: 28.5 minutes, 28.8 with all four on the first.)
  assert.ok(en.subs.some((t) => /^One pass: Firemane Scout, Firemane Flamecaller \(2 quests\)/.test(t)), en.subs.join('\n'));
  assert.equal(en.subs.filter((t) => t.startsWith('same pass as above')).length, 2);
  assert.equal(en.far, 'Not grouped: Firemane Flames (its quest giver is 1,281 yd out of the way).');
  assert.equal(en.option, 'Hint at nearby quests with the same targets');
  const es = run('esES');
  assert.equal(es.hint, 'También aquí: Scout Bounty, de Krog, a 113 m: mismos objetivos que Dragonmurk Scouts');
  assert.match(es.details, /Necesita: Firemane Scout x10\./);
  assert.match(es.details, /Comparte objetivos con: Flamecaller Menace \(misma zona\); Scout Bounty \(Firemane Scout\); Firemane Flames \(misma zona\)\./);
  assert.match(es.details, /Su continuación, Scout Captain, te trae de vuelta aquí\./);
  assert.match(es.pickup, /Necesita: Firemane Scout\./);
  assert.ok(es.subs.some((t) => t.includes('pide lo mismo (Firemane Scout) que Dragonmurk Scouts')), es.subs.join('\n'));
  assert.ok(es.subs.some((t) => /^De una vez: Firemane Scout, Firemane Flamecaller \(2 misiones\)/.test(t)), es.subs.join('\n'));
  assert.equal(es.subs.filter((t) => t.startsWith('en la misma pasada que la anterior')).length, 2);
  assert.equal(es.far, 'Sin agrupar: Firemane Flames (quien la da está a 1.281 m, demasiado lejos).');
  assert.equal(es.option, 'Avisar de misiones cercanas con los mismos objetivos');
});

test('the tracker reads a pass as one piece of work, and the view has the hints option', () => {
  const out = json(`
    local r = PLAN(true)
    ACCEPT(7201, "Scout Bounty")
    ACCEPT(7202, "Firemane Flames")
    ns.RouteUI:RefreshTracker()
    local p = ns.RouteUI.trackerParts
    local lines = {}
    for _, l in ipairs(p.next) do if l.shown then lines[#lines + 1] = l.text end end
    ns.RouteUI:ShowView()
    local box = ns.RouteUI.viewParts.hints
    box.checked = false
    box.scripts.OnClick(box)
    RESULT = ns.Json.Encode({ detail = p.detail.text, lines = lines, option = ns.Route:Option("hints"), label = box.label.text })`, {}, FIREMANE);
  assert.match(out.detail, /^One pass: Firemane Scout, Firemane Flamecaller \(4 quests\)/);
  assert.deepEqual(out.lines.slice(0, 3).map((l) => l.startsWith('+ ')), [true, true, true]);
  assert.equal(out.option, false);
  assert.equal(out.label, 'Hint at nearby quests with the same targets');
});

test('diagnostics: the groups, the pick-ups that came in through one, and what was left out of a group', () => {
  const out = json(`
    -- (An hour: no time for Feralas on its own worth.)
    ns.Route.PLAN_MAX_MINUTES = 60
    PLAN(true)
    RESULT = ns.Json.Encode(ns.Collect:Snapshot().routeDiagnostics)`, {}, FIREMANE + `
    -- Needs the same scouts, but its giver is in Feralas, far out of the way: only the group would
    -- pull it in, and it is too far.
    QUESTS[7205] = QUEST_ROW("Far Scouts", 357, 25, 7305, { objectives = { { { 7001 } } } })
    GIVER(7305, "Far Giver", 50, 50, 357)
    -- (Three deliveries in the Barrens: nothing to do but hand them in to Gazrog, by their giver.)
    for i = 1, 3 do QUESTS[7380 + i] = QUEST_ROW("Barrens Errand " .. i, 17, 25, 905, { finishedBy = { { 907 } } }) end
  `);
  assert.deepEqual(out.groups, ['G1: quests 7101+7102+7201+7202 (pick up 7201+7202), shared Firemane Scout, Firemane Flamecaller, Firemane Flame, area Dustwallow Marsh (61, 70)']);
  assert.deepEqual(out.groupPickups, ['p7201 via G1 (with Dragonmurk Scouts)', 'p7202 via G1 (with Flamecaller Menace)']);
  assert.equal(out.notGrouped.length, 1);
  assert.match(out.notGrouped[0], /^p7205 Far Scouts: giver \d+ yd out of the way; shares Firemane Scout with 7\d+ [A-Za-z ]+; you to giver \d+ yd, giver to partner \d+ yd, giver to route \d+ yd$/);
  assert.equal(out.hints, true);
});
