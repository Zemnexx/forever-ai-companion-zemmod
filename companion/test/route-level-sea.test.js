// A quest to pick up that waits for its level never takes a route over the
// sea a third time (Route.lua: Route.GateOrder, Route.LevelKeeps,
// Route.KeepsInUse). It is ordered behind the experience it needs; when that
// comes across the sea from its giver, right behind it was in the middle of
// the work there, and the route went back for it and over once more. So it
// waits until the route is back on its side, or for its end, and goes whole
// when even that crosses more often than CROSS_MAX, or than the order it came
// from does when that is more. Which order a re-sort uses: route-resort.test.js.
import test from 'node:test';
import assert from 'node:assert/strict';
import { runLua } from './helpers.js';
import { BOOT, JOBS, ROUTE_FILES, ROUTE_PRELUDE } from './route-game.js';

// Stranglethorn Vale across the sea from the Barrens, the ways over known (route-cross.test.js).
const SEA = `
  MAPS[1411] = { name = "Durotar", mapType = 3, parentMapID = 1414, ox = 8000, oy = 8000 }
  MAPS[1434] = { name = "Stranglethorn Vale", mapType = 3, parentMapID = 1415, ox = 0, oy = 16000, c = 0 }
  AREAS[14], AREAS[33] = "Durotar", "Stranglethorn Vale"
  AREA_OF[1411], AREA_OF[1434] = 14, 33
`;
// quests: a world of quests (JOB), when the test plans in the game.
const json = (script, quests = '') => JSON.parse(runLua((quests && JOBS) + SEA + quests + BOOT + 'LONE_RULE_ON()\nlocal R, P, a = ns.Route, ns.Route.Place, {}\n'
  + script + '\nRESULT = ns.Json.Encode(a)', {}, ROUTE_FILES, ROUTE_PRELUDE));

// Level 25, 1,800 XP to the next. STOPS("p3 o3 t3 p11 ..."): quests 1 to 9 in
// the Barrens (HERE), the others across the sea (OVER), 1,000 XP each unless
// `more` says so ({ [quest] = fields }; far: worked on the other side); AT26,
// AT27: only from that level.
const STOPS = `
  LEVEL = 25
  UnitXP, UnitXPMax = function() return 0 end, function() return 1800 end
  R.LEVEL_XP[26] = 2700
  local HERE, OVER = P(1413, 50, 50), P(1434, 40, 25)
  local AT26, AT27 = { atLevel = 26, reqLevel = 26 }, { atLevel = 27, reqLevel = 27 }
  local KIND = { p = "pickup", o = "objective", t = "turnin" }
  local function STOPS(line, more)
    local seq = {}
    for id in line:gmatch("%S+") do
      local q, kind = tonumber(id:sub(2)), KIND[id:sub(1, 1)]
      local far = kind == "objective" and more and more[q] and more[q].far or false
      local s = P((q < 10) ~= far and 1413 or 1434, 20 + 10 * (q % 10), 50)
      s.id, s.q, s.kind, s.title, s.lvl, s.rel, s.xp, s.minutes = id, q, kind, "Q" .. q, 25, 0, 1000, kind == "objective" and 5 or 0.5
      for k, v in pairs(more and more[q] or {}) do s[k] = v end
      seq[#seq + 1] = s
    end
    return seq
  end
  local function IDS(seq) local out = {} for i, s in ipairs(seq) do out[i] = s.id end return table.concat(out, " ") end
  -- The order held to its levels: its stops, its crossings, the quests gone, and whether it is the same list.
  local function GATE(line, more, start)
    local seq = STOPS(line, more)
    local out, _, gone = R.GateOrder(seq, start)
    local left = {}
    for q in pairs(gone or {}) do left[#left + 1] = q end
    table.sort(left)
    return { IDS(out), R.CrossingsOf(out, start), table.concat(left, " "), out == seq }
  end
  local HUB = "p11 o11 t11 p12 o12 t12 p13 o13 t13"
`;

test('a level reached across the sea: the quest waits until the route is back on its side, or for its end, instead of a third crossing; an order that crosses more often by itself keeps to that', () => {
  const out = json(STOPS + `
    -- (Its level comes with the second quest of three across.)
    a.atEnd = GATE("p3 o3 t3 " .. HUB, { [3] = AT26 }, HERE)
    a.back = GATE("p3 o3 t3 " .. HUB .. " p4 o4 t4", { [3] = AT26 }, HERE)
    a.often = GATE("p3 o3 t3 p11 o11 t11 p12 o12 t12 p4 o4 t4 p13 o13 t13", { [3] = AT26 }, HERE)
    -- (Behind what was picked up before it and is still to be worked there: 12.)
    a.behind = GATE("p11 p12 o11 p3 o12 t12 t11 o3 t3", { [11] = { far = true, xp = 3000 }, [12] = AT26, [3] = AT26 }, OVER)
    -- As before: within the limit, and on one side.
    a.fine = GATE("p11 o11 t11 p12 o12 t12 p3 o3 t3 p13 o13 t13", { [3] = AT26 }, OVER)
    a.oneSide = GATE("p3 o3 t3 p4 o4 t4 p5 o5 t5 p6 o6 t6", { [3] = AT26 }, HERE)`);
  assert.deepEqual(out.atEnd, ['p11 o11 t11 p12 o12 t12 p13 o13 t13 p3 o3 t3', 2, '', false]);
  assert.deepEqual(out.back, ['p11 o11 t11 p12 o12 t12 p13 o13 t13 p3 o3 t3 p4 o4 t4', 2, '', false]);
  assert.deepEqual(out.often, ['p11 o11 t11 p12 o12 t12 p3 o3 t3 p4 o4 t4 p13 o13 t13', 3, '', false]);
  assert.deepEqual(out.behind, ['p11 o11 t11 p12 o12 t12 p3 o3 t3', 3, '', false]);
  assert.deepEqual(out.fine, ['p11 o11 t11 p12 o12 t12 p3 o3 t3 p13 o13 t13', 2, '', true]);
  assert.deepEqual(out.oneSide, ['p4 o4 t4 p5 o5 t5 p3 o3 t3 p6 o6 t6', 0, '', false]);
});

test('where even that is a crossing too many it goes whole, with what only it opens and what needs its experience: no other quest, and none of the log', () => {
  const out = json(STOPS + `
    -- From across, over here for 4 and back: 3's level comes only then. 5 opens with its hand-in, 16
    -- needs its experience, 7, of its group, is in the log.
    a.whole = GATE("p11 o11 t11 p3 o3 t3 p5 o5 t5 o7 t7 p4 o4 t4 p12 o12 t12 p13 o13 t13 p16 o16 t16 p14 o14 t14", {
      [3] = { atLevel = 26, reqLevel = 26, group = "G" }, [5] = { afterTurnin = "t3" }, [7] = { group = "G", xp = 100 }, [16] = AT27,
      [4] = { xp = 400 }, [14] = { xp = 200 } }, OVER)
    -- 1 is worked with 3, whose level never comes, and opens 2: only 3 goes.
    a.mates = GATE("p1 p3 o1 o3 t1 t3 p2 o2 t2", { [1] = { group = "G" }, [3] = { atLevel = 27, reqLevel = 27, group = "G" }, [2] = { afterTurnin = "t1" } }, HERE)
    -- Two that wait here, one of them worked across: only the way over for that is too many.
    a.workOver = GATE("p3 o3 t3 p4 o4 t4 p11 o11 t11", { [3] = { atLevel = 26, reqLevel = 26, far = true }, [4] = AT26, [11] = { xp = 3000 } }, HERE)
    -- A route being played: a quest waits at its end for a required level nothing in it brings, by the same rule.
    local HELD, HELD_FAR = { atLevel = 26, reqLevel = 26, held = true }, { atLevel = 26, reqLevel = 26, held = true, far = true }
    a.waits = GATE("p3 o3 t3 p4 o4 t4 p11 o11 t11", { [3] = HELD_FAR, [4] = HELD, [11] = { xp = 100 } }, HERE)
    -- Why it has no place there: its level never comes, or only across the sea; neither when there would be one.
    local p3 = STOPS("p3", { [3] = AT26 })[1]
    local function left(line, start) return R.LevelKeeps(p3, STOPS(line, { [4] = { xp = 100 } }), start) or false end
    a.why = { left("p4 o4 t4", HERE), left("p11 o11 t11 p4 o4 t4 p12 o12 t12 p13 o13 t13", OVER), left(HUB, HERE), left("", HERE) }
    -- And the verdict on a plan that lost it says so; one cut for want of steps does not.
    local function verdict(line, start)
      local whole, stops, seq, info = { p3 = p3 }, {}, STOPS(line, { [4] = { xp = 100 } }), { levelLeft = {} }
      for _, s in ipairs(seq) do whole[s.id], stops[s.id] = s, s end
      R.VerdictsCut(info, whole, stops, {}, seq, start)
      local e = info.verdicts.list[1]
      return { #info.verdicts.list, e.q, e.why, info.levelLeft[3] ~= nil }
    end
    a.verdicts = { verdict("p4 o4 t4", HERE), verdict("p11 o11 t11 p4 o4 t4 p12 o12 t12 p13 o13 t13", OVER), verdict(HUB, HERE) }`);
  assert.deepEqual(out.whole, ['p11 o11 t11 o7 t7 p4 o4 t4 p12 o12 t12 p13 o13 t13 p14 o14 t14', 2, '3 5 16', false]);
  assert.deepEqual(out.mates, ['p1 o1 t1 p2 o2 t2', 0, '3', false]);
  for (const x of ['workOver', 'waits']) assert.deepEqual(out[x], ['p11 o11 t11 p4 o4 t4', 2, '3', false], x);
  assert.deepEqual(out.why, ['level', 'crossings', false, 'level']);
  assert.deepEqual(out.verdicts, [[1, 3, 'level', true], [1, 3, 'crossings', false], [1, 3, 'room', false]]);
});

test('a plan that takes a quest out for a better one, and with it the experience another here waited for, goes back for that at its end, not in the middle of the work across', () => {
  const out = json(`
    LEVEL = 15
    UnitXP, UnitXPMax = function() return 0 end, function() return 1000 end
    -- By the character: 1, long, brings level 16 for 2. Across: a hub of three. 31 and 32 are offered here, worked and handed
    -- in there: on both sides of the sea they go in only once the plan has its order, 31 for 1, 32 in the time that is left.
    local list, here = {}, P(1413, 50, 50)
    local function add(kind, id, map, x, y, xp, minutes, level)
      local s = P(map, x, y)
      s.id, s.kind, s.q, s.title, s.lvl, s.rel, s.xp, s.minutes = kind:sub(1, 1) .. id, kind, id, "Q" .. id, 15, 0, xp, minutes
      s.atLevel, s.reqLevel, s.afterObjective = level, level, kind == "turnin" or nil
      list[#list + 1] = s
    end
    local function quest(id, map, x, y, xp, minutes, level)
      add("pickup", id, map, x, y, xp, 0.5, level); add("objective", id, map, x, y, xp, minutes); add("turnin", id, map, x, y, xp, 0.5)
    end
    quest(1, 1413, 51, 50, 12000, 40)
    quest(2, 1413, 52, 50, 3000, 5, 16)
    for i = 11, 13 do quest(i, 1434, 40 + i, 20, 5000, 10) end
    for i, xp in ipairs({ 20000, 6500 }) do
      add("pickup", 30 + i, 1413, 51, 50 + i, xp, 0.5); add("objective", 30 + i, 1434, 52 + i, 21, xp, 5); add("turnin", 30 + i, 1434, 52 + i, 21, xp, 0.5)
    end
    local function look(i)
      local quests, seen = {}, {}
      for _, s in ipairs(i.seq) do if not seen[s.q] then seen[s.q] = true; quests[#quests + 1] = s.q end end
      return { table.concat(quests, " "), R.CrossingsOf(i.seq, here), R.GateBroken(i.seq) == nil }
    end
    -- (tries: how many are tried.)
    local function plan(tries)
      R.WALKED_TRIES = tries
      local _, _, info = R.Select(list, here, { level = 15, minMinutes = 60, horizon = 100 })
      local _, _, better = info.improve(info.seq, function() return true end)
      return { look(info), look(better), better.minutes < info.minutes }
    end
    a.one, a.two = plan(1), plan(2)
    -- The hub poor, and an order walked with no steps for 1: 2, whose level only 1 brings, goes for that.
    for _, s in ipairs(list) do if s.q > 10 and s.q < 20 then s.xp = 700 end end
    local _, _, info = R.Select(list, here, { level = 15, minMinutes = 60, horizon = 100 })
    local walked = {}
    for _, s in ipairs(info.seq) do if s.q > 2 then walked[#walked + 1] = s end end
    local function fits(seq) for _, s in ipairs(seq) do if s.q <= 2 then return false end end return true end
    local _, _, left = info.improve(walked, fits)
    a.all, a.left, a.why = look(info)[1], left and look(left)[1], {}
    for i, e in ipairs(left and left.verdicts.list or {}) do a.why[i] = e.q .. " " .. e.why end
    table.sort(a.why)`);
  assert.deepEqual(out.one, [['1 2 11 12 13', 1, true], ['31 11 12 13 2', 2, true], true]);
  assert.deepEqual(out.two, [['1 2 11 12 13', 1, true], ['31 32 11 12 13 2', 2, true], true]);
  assert.deepEqual([out.all, out.left, out.why], ['1 2 11 12 13', '31 32 11 12 13', ['1 room', '2 level']]);
});

// Quests of the Barrens (111, 121 at level 16, 131) and across (141, which 131 opens, 151, 161), as they go into a
// route; 111 brings the level, and so does 141. USE: the route in this order; LEFT: what is still to do.
const ROUTE = `
  UnitXP, UnitXPMax = function() return 0 end, function() return 4000 end
  JOB(111, "Brings it", { 52, 50 }, { 54, 50 }, 8000, { count = 5 })
  JOB(121, "A level up", { 55, 45 }, { 57, 45 }, 3000, { count = 5 })
  JOB(131, "Here", { 62, 40 }, { 63, 41 }, 1000, { count = 5 })
  JOB(141, "Over there", { 30, 60 }, { 32, 60 }, 8000, { count = 5, map = 1434, after = 131 })
  JOB(151, "Second", { 44, 60 }, { 46, 60 }, 3000, { count = 5, map = 1434 })
  JOB(161, "Third", { 44, 74 }, { 46, 74 }, 1000, { count = 5, map = 1434 })
`;
const USE = `
  REAL_RULES()
  R.LEVEL_GATE_BELOW = 15
  local r = PLAN(true)
  r.stops.p121.atLevel, r.stops.p121.reqLevel = 16, 16
  local function USE(line, blocks)
    r.steps = {}
    for id in line:gmatch("%S+") do r.steps[#r.steps + 1] = { n = #r.steps + 1, kind = r.stops[id].kind, stop = id } end
    for _, s in pairs(r.stops) do s.block = blocks[math.floor(s.q / 10)] end
  end
  local function LEFT(steps)
    local ids, seq = {}, {}
    for _, st in ipairs(steps or r.steps) do if st.stop and not st.state then ids[#ids + 1] = st.stop; seq[#seq + 1] = r.stops[st.stop] end end
    return { table.concat(ids, " "), R.CrossingsOf(seq, R.Here()) }
  end
`;

test('sorted again when what brought the level is skipped: the route crosses no more often than before, whichever order it takes, and the quest whose level then comes across the sea goes', () => {
  const out = json(USE + `
    GO(1434, 0.44, 0.74)
    USE("p161 o161 t161 p111 o111 t111 p121 o121 t121 p131 o131 t131 p141 o141 t141 p151 o151 t151", { [16] = 1, [11] = 2, [12] = 2, [13] = 3, [14] = 4, [15] = 4 })
    a.before = LEFT()
    R:Skip((select(2, STEP(r, "p111"))))
    a.after, a.trigger = LEFT(), r.resorted.trigger`, ROUTE);
  assert.deepEqual([out.before[1], out.trigger], [2, 'level']);
  assert.deepEqual(out.after, ['p161 o161 t161 p131 o131 t131 p141 o141 t141 p151 o151 t151', 2]);
});

test('the AI\'s order with it too early: checked from where the character stands, it goes to the end, or whole', () => {
  const out = json(USE + `
    -- (What brought the level is done, and gave less than reckoned; without: what it leaves for later.)
    local function ai(line, without)
      local steps, later = {}, {}
      for id in line:gmatch("%S+") do steps[#steps + 1] = { stop = id } end
      for id in (without or ""):gmatch("%S+") do later[#later + 1] = { stop = id } end
      for _, st in ipairs(r.steps) do if st.stop and r.stops[st.stop].q == 111 then st.state = "done" end end
      local got, dropped, leftOut = R.CheckAnswer({ steps = steps, leftOut = later }, r)
      local out = LEFT(got)
      out[3], out[4] = dropped["before its level: moved or left out"] or 0, #leftOut
      return out
    end
    a.here = ai("p121 o121 t121 p131 o131 t131 p141 o141 t141 p151 o151 t151 p161 o161 t161")
    for _, st in ipairs(r.steps) do st.state = nil end
    GO(1434, 0.44, 0.74)
    a.over = ai("p161 o161 t161 p121 o121 t121 p131 o131 t131 p141 o141 t141 p151 o151 t151")
    -- (From there it is one crossing less than from where the plan was made: 151 for a level that 131 brings here.)
    UnitXP = function() return 3500 end
    r.stops.p151.atLevel, r.stops.p151.reqLevel = 16, 16
    a.back = ai("p151 o151 t151 p161 o161 t161 p131 o131 t131", "p121 p141")`, ROUTE);
  assert.deepEqual(out.here.slice(0, 2), ['p131 o131 t131 p141 o141 t141 p151 o151 t151 p161 o161 t161 p121 o121 t121', 2]);
  assert.deepEqual(out.over.slice(0, 2), ['p161 o161 t161 p131 o131 t131 p141 o141 t141 p151 o151 t151', 2]);
  assert.deepEqual(out.back.slice(0, 2), ['p161 o161 t161 p131 o131 t131 p151 o151 t151', 2]);
  assert.equal(out.here[3], 0);
  assert.equal(out.over[3], 3, 'its three stops, among what the AI left out');
});
