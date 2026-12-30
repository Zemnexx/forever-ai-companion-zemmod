// Several versions of one quest, of which the game offers only one
// (QuestHelp.OnlyOne, Route.OnlyOne): quests that exclude each other
// (QuestieDB's exclusiveTo), and class quests of one name and level that can
// both be picked up now. The plan takes one of them: the one the last plan
// had, else the one whose giver is nearest, and only among those nothing else
// keeps out. What any of them opens hangs on that one. Seen with a shaman:
// two of the four Call of Fire planned, both for the same follow-up.
import test from 'node:test';
import assert from 'node:assert/strict';
import { runLua } from './helpers.js';
import { BOOT, JOBS, ROUTE_FILES, ROUTE_PRELUDE } from './route-game.js';

// A level 15 paladin at 50, 50 (route-game.js, JOBS). VERSIONS(ids): they
// exclude each other. CLASS(id): for paladins alone, filed under their sort.
const WORLD = `
  function VERSIONS(...)
    for _, id in ipairs({ ... }) do
      QUESTS[id].exclusiveTo = {}
      for _, o in ipairs({ ... }) do if o ~= id then table.insert(QUESTS[id].exclusiveTo, o) end end
    end
  end
  function CLASS(...) for _, id in ipairs({ ... }) do QUESTS[id].requiredClasses, QUESTS[id].zoneOrSort = 2, -141 end end
`;
// Four givers of Call of Fire, 302 the nearest and 303 the next, all handed
// in at 52, 50, where any of them opens 305.
const FIRE = `
  for i, x in ipairs({ 40, 47, 55, 62 }) do JOB(300 + i, "Call of Fire", { x, 50 }, nil, 1500, { back = { 52, 50 } }) end
  VERSIONS(301, 302, 303, 304)
  JOB(305, "Call of Fire", { 52, 50 }, { 54, 52 }, 3000, { count = 8 })
  QUESTS[305].preQuestSingle = { 301, 302, 303, 304 }
`;
const json = (script, world = FIRE) => JSON.parse(runLua(BOOT + `local R, QH, out = ns.Route, ns.QuestHelp, {}
  REAL_RULES()
  local function P() return LINE(PLAN(true)) end
  ${script}
  out.err = R.lastError or false
  RESULT = ns.Json.Encode(out)`, {}, ROUTE_FILES, ROUTE_PRELUDE + JOBS + WORLD + world));
const pick = (line) => line.split(' ').filter((s) => s[0] === 'p').join(' ');

test('four that exclude each other open one quest: the nearest is planned, the follow-up behind it, and the others say so', () => {
  const out = json(`
    out.line = P()
    local r = R:Current()
    local p = r.stops.p305
    out.after = { p.afterTurnin, p.opener }
    out.why = { R:RouteReason(r, 301), R:RouteReason(r, 303), R:RouteReason(r, 302) }
    out.datos = R:Diagnostics().onlyOne`);
  assert.equal(out.line, 'p302 t302 p305 o305 t305');
  assert.deepEqual(out.after, ['t302', 302]);
  assert.deepEqual(out.why, ['the game offers only one of these: 302 Call of Fire instead', 'the game offers only one of these: 302 Call of Fire instead',
    'in the plan, since done or removed']);
  assert.match(out.datos, /^301 Call of Fire: the game offers only one of these: 302 Call of Fire instead; 303 Call of Fire: .*; 304 Call of Fire: [^;]*$/);
  assert.equal(out.err, false);
  // As class quests the follow-up has their name and level too, but it is offered only after them.
  assert.equal(json('out.line = P()', `${FIRE} CLASS(301, 302, 303, 304, 305)`).line, out.line);
  // None that exclude each other: nothing said.
  assert.equal(json('P() out.datos = R:Diagnostics().onlyOne or false', 'JOB(301, "One", { 52, 50 }, nil, 900, { back = { 54, 50 } })').datos, false);
});

test('the one the last plan had stays though another is nearer now; without a last plan the nearest', () => {
  const out = json(`
    out.first = P()
    GO(1413, 0.61, 0.50)
    out.again = P()
    ns.Core:CharData().route = nil
    out.fresh = P()`);
  assert.deepEqual([out.first, out.again, out.fresh].map(pick), ['p302 p305', 'p302 p305', 'p304 p305']);
  // As near as each other: the lowest id.
  assert.equal(pick(json('out.line = P()', `${FIRE} NPCS[40304].spawns, NPCS[40301].spawns = NPCS[40302].spawns, NPCS[40302].spawns`).line), 'p301 p305');
});

test('the nearest skipped, not offered, held back, steered away from, out of reach or without a taker: the next one is taken, with the follow-up', () => {
  const skipped = json('P() local _, i = STEP(R:Current(), "p302") R:Skip(i) out.line = P()');
  assert.equal(pick(skipped.line), 'p303 p305');
  const offered = json(`
    P()
    -- (Its giver's window, without it.)
    UnitGUID = function(unit) return unit == "npc" and "Creature-0-1-0-1-40302-0000ABCD" or "Player-1-00ROUTE1" end
    C_GossipInfo = { GetAvailableQuests = function() return {} end, GetActiveQuests = function() return {} end }
    GO(1413, 0.47, 0.50)
    NOW = NOW + 20
    FIRE("GOSSIP_SHOW") FIRE("GOSSIP_CLOSED")
    RUN_FRAMES(3)
    GO(1413, 0.50, 0.50)
    out.line = P()
    out.why = R:RouteReason(R:Current(), 302)`);
  assert.equal(pick(offered.line), 'p303 p305', offered.why);
  // Above the level limit, a dungeon quest, one that waits for a level: never the one kept.
  for (const held of ['QUESTS[302].questLevel, XPS[302][1] = 19, 19', 'TAGS[302] = { tagID = 81 }', 'QUESTS[302].requiredLevel = 16']) {
    assert.equal(pick(json('out.line = P()', FIRE + held).line), 'p303 p305', held);
  }
  // Left out by the plan itself: the player's steering, a giver the ground can't reach.
  const plan = 'out.line = LINE((R:NewPlan(R:Build(), nil, { dryRun = true, steer = STEER })))';
  assert.equal(pick(json(`local STEER = nil ${plan}`).line), 'p302 p305');
  assert.equal(pick(json(`local STEER = { avoidGivers = { "Giver 302" } } ${plan}`).line), 'p303 p305');
  assert.equal(pick(json(`R.OutOfReachQuests = function() return { [302] = { q = 302, title = "Call of Fire", zone = "?", gates = {} } } end local STEER = nil ${plan}`).line), 'p303 p305');
  // Its taker is nowhere to be found: its work can't be planned.
  assert.equal(pick(json('out.line = P()', `${FIRE} NPCS[45302].spawns = {}`).line), 'p303 p305');
});

test('class quests of one name and level, both to be picked up now, count as versions without exclusiveTo; no other quest does, nor one that opens the other', () => {
  const DIVINITY = `
    for i, x in ipairs({ 44, 53, 58 }) do JOB(710 + i, "A Lesson in Divinity", { x, 50 }, { x, 52 }, 2500, { count = 6 }) end `;
  const plans = (more) => pick(json('out.line = P()', DIVINITY + more).line).split(' ').sort().join(' ');
  assert.equal(plans('CLASS(711, 712, 713)'), 'p712');
  assert.equal(plans(''), 'p711 p712 p713', 'not class quests');
  assert.equal(plans('CLASS(711, 712, 713) QUESTS[711].questLevel, QUESTS[713].questLevel = 14, 16'), 'p711 p712 p713', 'other levels');
  assert.equal(plans('CLASS(711, 712, 713) QUESTS[711].name, QUESTS[713].name = "Another", "A Third"'), 'p711 p712 p713', 'other names');
  // 712 names 713 as its next: a chain, whatever else the data leaves out. 711 is neither's.
  assert.equal(plans('CLASS(711, 712, 713) QUESTS[712].nextQuestInChain = 713'), 'p712 p713');
  // One of them in the log: the game offers none of the others until it is handed in.
  const log = json('out.line = P() out.why = R:RouteReason(R:Current(), 712)', `${DIVINITY} CLASS(711, 712, 713) IN_LOG(711)`);
  assert.equal(log.line, 'o711 t711');
  assert.equal(log.why, 'the game offers only one of these: 711 A Lesson in Divinity instead');
  // With the option off as well: it is what the game offers.
  assert.equal(pick(json('R:SetOption("classQuests", false) out.line = P()', `${DIVINITY} CLASS(711, 712, 713)`).line), 'p712');
});

test('a look on the way adds no version of a quest the route has or the log holds, nor two found at once', () => {
  const run = (script) => json(`
    local function LOOK(...)
      local r, rows, had = R:Current(), {}, {}
      for _, id in ipairs({ ... }) do rows[#rows + 1] = { id = id, name = QUESTS[id].name, level = 15, giver = "Giver " .. id, at = { map = 1413, zone = "The Barrens", x = POS[1] * 100, y = POS[2] * 100 } } end
      r.looks = { n = 0, added = {} }
      R:AddLooked(r, rows)
      local out = {}
      for _, id in ipairs({ ... }) do out[#out + 1] = r.stops["p" .. id] and "joined" or (r.looks.refused and table.concat(r.looks.refused, "; ")) or "nothing said" end
      return out
    end
    P()
    ${script}`, 'JOB(120, "Camp", { 52, 50 }, { 55, 50 }, 3000, { count = 20 })');
  const FOUND = `${FIRE} JOB(311, "Any Other", { 47, 50 }, nil, 1500, { back = { 52, 50 } })`;
  const route = run(`${FOUND} out.first = LOOK(303) out.second, out.other = LOOK(301), LOOK(311)`);
  assert.deepEqual(route.first, ['joined']);
  assert.deepEqual([route.second, route.other], [['p301 Call of Fire: the game offers only one of these: 303 Call of Fire instead'], ['joined']]);
  const two = run(`${FOUND} out.both = LOOK(301, 302)`);
  assert.deepEqual([...two.both].sort(), ['joined', 'p302 Call of Fire: the game offers only one of these: 301 Call of Fire instead']);
  // Only in the log: none of its steps in the route.
  const log = run(`${FOUND} COMPLETE[304] = true ACCEPT(304, "Call of Fire", 15)
    local r, keep = R:Current(), {}
    for _, st in ipairs(r.steps) do if not (st.stop and r.stops[st.stop].q == 304) then keep[#keep + 1] = st end end
    r.steps = keep
    out.log = LOOK(301)`);
  assert.deepEqual(log.log, ['p301 Call of Fire: the game offers only one of these: 304 Call of Fire instead']);
});

test('QuestHelp: either way round, the sets, and what opens a quest', () => {
  const out = json(`
    out.one = { QH.OnlyOne(301, 304), QH.OnlyOne(304, 301), QH.OnlyOne(301, 301), QH.OnlyOne(301, 305), QH.OnlyOne(301, nil) }
    QUESTS[301].exclusiveTo = nil
    out.way = { QH.OnlyOne(301, 304), QH.OnlyOne(304, 301) }
    local sets, sizes = QH.Versions({ 301, 304, 305, 303 }), {}
    for i, id in ipairs({ 301, 303, 304, 305 }) do sizes[i] = sets[id] and #sets[id] or 0 end
    out.sizes = sizes
    out.openers, out.none = QH.OpenersOf(305), QH.OpenersOf(301)
    LibQuestieDB = nil
    out.without = { QH.OnlyOne(301, 304), next(QH.Versions({ 301, 304 })) == nil, #QH.OpenersOf(305) }`);
  assert.deepEqual(out.one, [true, true, false, false, false]);
  assert.deepEqual(out.way, [true, true], 'one of the two names the other');
  assert.deepEqual(out.sizes, [3, 3, 3, 0]);
  assert.deepEqual([out.openers, Object.keys(out.none).length], [[301, 302, 303, 304], 0]);
  assert.deepEqual(out.without, [false, true, 0]);
});
