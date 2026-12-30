// Random situations: quests strewn over five places on both sides of the
// sea (chains, shared work, deliveries, time limits, levels still to come, work
// nobody knows the place of, complete ones worth little), and a character who
// follows the plan by the game's own events, but not always: a step passed
// over, a quest skipped, dropped, or picked up that the plan didn't have, a
// ride elsewhere. Then plan again. Whatever comes, no plan is wrong by the
// tests' own check (route-game.js, SANITY), sorting one again on the spot
// makes it no worse, and nothing fails. And with givers whose list lacks a
// quest at first (one a hand-in opened just now, or any), and has it later or
// not: what is picked up is in the route. And with class quests, and hand-ins
// that are ready and open a quest for the creatures of others (MORE). And
// with two versions of a quest, of which the game offers one (VERSIONS). The
// seeds are fixed: the same worlds each time.
import test from 'node:test';
import assert from 'node:assert/strict';
import { runLua } from './helpers.js';
import { BOOT, JOBS, ROUTE_FILES, ROUTE_PRELUDE } from './route-game.js';

const WORLD = `
  -- (Numbers of its own, the same on every machine.)
  local state = SEED * 7919.0
  function RND(a, b)
    state = (state * 16807.0 + 11) % 2147483647.0
    return a + math.floor(state % (b - a + 1))
  end
  MAPS[1411] = { name = "Durotar", mapType = 3, parentMapID = 1414, ox = 8000, oy = 8000 }
  MAPS[1434] = { name = "Stranglethorn Vale", mapType = 3, parentMapID = 1415, ox = 0, oy = 16000, c = 0 }
  AREAS[14], AREAS[33] = "Durotar", "Stranglethorn Vale"
  AREA_OF[1411], AREA_OF[1434] = 14, 33
  LEVEL, CUR_XP = LOW and 12 or 30, 0
  UnitXP = function() return CUR_XP end
  UnitXPMax = function() return LEVEL * 900 end
  local HUBS = { { 1413, 50, 50 }, { 1413, 72, 34 }, { 1411, 40, 45 }, { 1434, 32, 35 }, { 1434, 30, 68 } }
  IDS = {}
  local function near(h, far) return { h[2] + RND(-far, far) / 10, h[3] + RND(-far, far) / 10 } end
  for h, hub in ipairs(HUBS) do
    local last, lastWork
    for i = 1, RND(2, 5) do
      local id = h * 100 + 40 + i
      local count = RND(4, 22)
      local o = { map = hub[1], count = count, level = LEVEL + RND(-2, 3) }
      local work = RND(1, 7) > 1 and near(hub, 120) or nil
      if last and RND(1, 3) == 1 then o.after = last end
      if work and lastWork and RND(1, 5) == 1 then o.same = lastWork end
      if RND(1, 4) == 1 then o.back = near(hub, 100) end
      if work and not o.same and RND(1, 12) == 1 then o.text = "Kill " .. count .. " Beast " .. id .. " within 25 minutes." end
      JOB(id, "Job " .. id, near(hub, 20), work, LEVEL * RND(30, 160), o)
      IDS[#IDS + 1] = { id = id, hub = hub, after = o.after }
      last, lastWork = id, work and not o.same and id or lastWork
      -- In the log: some, some of those with work of no known place.
      if not o.after and RND(1, 4) == 1 then
        IN_LOG(id)
        if work and not o.same and RND(1, 3) == 1 then NPCS[50000 + id].spawns = {} end
      end
    end
    -- And one complete, worth little, handed in at the place.
    if RND(1, 2) == 1 then
      JOB(h * 100 + 60, "Done " .. h, near(hub, 60), near(hub, 60), LEVEL * RND(3, 40), { map = hub[1], level = LEVEL, back = near(hub, 30) })
      IN_LOG(h * 100 + 60)
      COMPLETE[h * 100 + 60] = true
    end
    -- MORE: another complete one opens a quest for the creatures of the last here.
    if MORE and lastWork then
      local id, at = h * 100 + 80, near(hub, 60)
      JOB(id, "Report " .. h, near(hub, 60), nil, LEVEL * RND(20, 80), { map = hub[1], level = LEVEL, back = at })
      IN_LOG(id)
      COMPLETE[id] = true
      JOB(id + 1, "Follow-up " .. h, at, near(hub, 60), LEVEL * RND(5, 120), { map = hub[1], level = LEVEL, same = lastWork, after = id, count = RND(4, 22) })
      IDS[#IDS + 1] = { id = id + 1, hub = hub, after = id }
    end
  end
  -- (And one in three is a class quest.)
  for _, e in ipairs(MORE and IDS or {}) do
    if RND(1, 3) == 1 then QUESTS[e.id].requiredClasses, QUESTS[e.id].zoneOrSort = 2, -141 end
  end
  -- VERSIONS: the first quest of each place has another version, by another giver there, that excludes it.
  for h, hub in ipairs(VERSIONS and HUBS or {}) do
    local id = h * 100 + 41
    JOB(id + 30, "Job " .. id, near(hub, 60), near(hub, 120), LEVEL * RND(30, 160), { map = hub[1], level = LEVEL, count = RND(4, 22) })
    QUESTS[id].exclusiveTo, QUESTS[id + 30].exclusiveTo = { id + 30 }, { id }
    for _, e in ipairs(IDS) do if e.id == id then e.other = id + 30 end end
    IDS[#IDS + 1] = { id = id + 30, hub = hub, other = id }
  end
`;

const PLAY = `
  local R, rnd, found = ns.Route, RND, {}
  SANITY_OFF("room", "left") -- (whether it could be better: the tests of the exchange)
  -- (The order as it stands, half done: a timed quest's pick-up is done, so what the plan has before its work no longer shows why.)
  local function look(tag, r)
    if R.lastError then found[#found + 1] = tag .. ": " .. tostring(R.lastError); R.lastError = nil end
    SANITY.off.timed = true
    if r then SANITY_CHECK(r, "it") else found[#found + 1] = tag .. ": no plan" end
    SANITY.off.timed = nil
    for _, x in ipairs(SANITY_TAKE()) do found[#found + 1] = tag .. ": " .. x end
  end
  -- That no hand-in is passed by, its work done, for a later visit (its
  -- taker within 50 yd, so a detour there is within BESIDE_ALLOW).
  local function passed(tag, r)
    local seq = r and R.StopsOf({ steps = r.steps, r = r }) or {}
    for j, s in ipairs(seq) do
      local from, beside = 1, nil
      for i = 1, j - 1 do if seq[i].q == s.q then from = i + 1 end end
      for i = from, s.kind == "turnin" and not s.timed and j - 1 or 0 do
        local d = R.Measured(seq[i], s)
        if d and d <= 50 then beside = beside or seq[i].id
        elseif d and d > R.BESIDE_YARDS and beside then
          found[#found + 1] = tag .. ": passes the taker of " .. s.q .. " at " .. beside .. ", and hands it in later"
          break
        end
      end
    end
  end
  local function takes(r)
    local ctx = R.TimeContext(r.flights, r.speed, r.hearth, r.crossings or {}, r.speedRaw)
    return #R.StopsOf({ steps = r.steps, r = r }), (R.OrderMinutes(r.steps, r, ctx, nil, R.Here()))
  end
  -- A plan; and sorted again on the spot, no worse than it is: all its
  -- stops, about its minutes (its crossings: route-game.js). Then it goes on
  -- as it was.
  SEEN = { shared = 0, class = 0 } -- (follow-ups worked together with others; class quests in for less than the bar)
  local function plan(tag)
    local r = PLAN(false)
    look(tag, r)
    for _, s in pairs(r and r.stops or {}) do if s.predicted and s.group and s.kind == "pickup" then SEEN.shared = SEEN.shared + 1 end end
    SEEN.class = SEEN.class + #(r and r.classRule and r.classRule.taken or {})
    passed(tag, r)
    if not r then return end
    local saved, n, m = SERIALIZE(r), takes(r)
    R:Resort("manual")
    local again, n2, m2 = tag .. ", sorted again", takes(r)
    look(again, r)
    passed(again, r)
    if n2 < n or m2 > m + R.RESORT_KEEP then found[#found + 1] = string.format("%s: %d stops in %.1f min, %d in %.1f before", again, n2, m2, n, m) end
    ns.Core:CharData().route = load("return " .. saved)()
  end
  local function inlog(q) for _, e in ipairs(LOG) do if e.id == q then return e end end end
  local function earn(xp)
    CUR_XP = CUR_XP + (xp or 0)
    while CUR_XP >= UnitXPMax() do CUR_XP = CUR_XP - UnitXPMax(); LEVEL = LEVEL + 1; FIRE("PLAYER_LEVEL_UP", LEVEL) end
  end
  local function go(s) GO(s.map, s.x / 100, s.y / 100, s.zone) end
  -- Givers' lists (LISTS; what they do by the seed and the quest, no number
  -- of the play's own): quest q's, with it or without; and whether its
  -- pick-up is to do as it should be.
  local function list(q, with)
    UnitGUID = function(unit) return unit == "npc" and "Creature-0-1-0-1-" .. 40000 + q .. "-0000ABCD" or "Player-1-00ROUTE1" end
    C_GossipInfo = { GetAvailableQuests = function() return with and { { questID = q } } or {} end, GetActiveQuests = function() return {} end }
    FIRE("GOSSIP_SHOW") FIRE("GOSSIP_CLOSED")
    RUN_FRAMES(3)
  end
  local function shows(q, why, want)
    local st = STEP(R:Current(), "p" .. q)
    if st and (st.goneWhy ~= "notOffered") ~= want then found[#found + 1] = "p" .. q .. " " .. why .. ": " .. tostring(st.goneWhy) end
  end
  local function opened(q)
    for _, e in ipairs(LISTS and IDS or {}) do
      if e.after == q and not inlog(e.id) then
        local what = (SEED + e.id) % 3
        NOW = NOW + 1
        list(e.id, false)
        shows(e.id, "right after the hand-in", true)
        if what == 0 then ACCEPT(e.id, QUESTS[e.id].name, XPS[e.id][1])
        elseif what == 1 then
          NOW = NOW + 20
          list(e.id, false)
          NOW = NOW + 20
          list(e.id, true)
          shows(e.id, "offered after all", true)
        end
      end
    end
  end
  -- One step as the game tells it.
  local function play(s)
    if s.x and s.map then go(s) end
    if s.kind == "pickup" then
      if LISTS and (SEED + s.q) % 3 == 0 then NOW = NOW + 20 list(s.q, false) shows(s.q, "not in the list", false) end
      if not inlog(s.q) then ACCEPT(s.q, s.title, s.lvl) end
    elseif s.kind == "objective" then
      COMPLETE[s.q] = true
      earn(s.killXp)
      FIRE("QUEST_LOG_UPDATE")
    else
      TURN_IN(s.q)
      COMPLETE[s.q] = nil
      earn(s.xp)
      opened(s.q)
    end
    RUN_FRAMES(rnd(1, 20))
  end
  -- The next step that can be done, now and then not the first.
  local function nextOf(r, passed)
    for i, st in ipairs(r.steps) do
      local s = st.stop and not st.state and not passed[st.stop] and r.stops[st.stop]
      if s then
        local ok = s.kind == "pickup" and (not s.afterTurnin or DONE_SET[tonumber(s.afterTurnin:sub(2))])
          or s.kind == "objective" and inlog(s.q) or s.kind == "turnin" and inlog(s.q) and (COMPLETE[s.q] or not r.stops["o" .. s.q])
        if ok and rnd(1, 15) > 1 then return s end
        passed[st.stop] = true
      end
    end
  end
  R:SetOption("levelCap", rnd(1, 3))
  plan("first plan")
  for turn = 1, TURNS do
    local r, what, passed, todo = R:Current(), {}, {}, 0
    if not r then break end
    for _, st in ipairs(r.steps) do if st.stop and not st.state then todo = todo + 1 end end
    for _ = 1, rnd(0, math.floor(todo * 0.6)) do
      local s = nextOf(R:Current(), passed)
      if not s then break end
      passed[s.id] = true
      play(s)
    end
    look(turn .. " on the way", R:Current())
    if rnd(1, 3) == 1 and #LOG > 0 then
      local e = LOG[rnd(1, #LOG)]
      what[#what + 1] = "dropped " .. e.id
      COMPLETE[e.id] = nil
      ABANDON(e.id)
      RUN_FRAMES(20)
      look(turn .. " " .. what[#what], R:Current())
    end
    if rnd(1, 3) == 1 then
      local open = {}
      for i, st in ipairs(R:Current().steps) do if st.stop and not st.state then open[#open + 1] = i end end
      if #open > 0 then
        local i = open[rnd(1, #open)]
        what[#what + 1] = "skipped " .. R:Current().steps[i].stop
        R:Skip(i)
        RUN_FRAMES(20)
        look(turn .. " " .. what[#what], R:Current())
      end
    end
    -- Picked up though the plan may not have it.
    for _ = 1, rnd(0, 2) do
      local e = IDS[rnd(1, #IDS)]
      if not inlog(e.id) and not DONE_SET[e.id] and (not e.after or DONE_SET[e.after]) and not (e.other and (inlog(e.other) or DONE_SET[e.other])) then
        what[#what + 1] = "picked up " .. e.id
        ACCEPT(e.id, QUESTS[e.id].name, XPS[e.id][1])
        RUN_FRAMES(20)
      end
    end
    if rnd(1, 3) == 1 then
      local h = IDS[rnd(1, #IDS)].hub
      GO(h[1], h[2] / 100, h[3] / 100)
      what[#what + 1] = "gone to " .. ZONE
    end
    if rnd(1, 3) == 1 then R:Resort("manual"); what[#what + 1] = "sorted again" end
    look(turn .. " " .. table.concat(what, ", "), R:Current())
    if rnd(1, 5) == 1 then ns.Core:CharData().route = nil; what[#what + 1] = "a fresh one" end
    plan("plan " .. turn + 1 .. " (" .. table.concat(what, ", ") .. ")")
  end
  RESULT = ns.Json.Encode({ found = found, plans = SANITY.plans, seen = SEEN })`;

const run = (seed, low, { lists = false, more = false, versions = false, turns = 1 } = {}) => JSON.parse(runLua(`SEED, LOW, LISTS, MORE, VERSIONS, TURNS = ${seed}, ${low}, ${lists}, ${more}, ${versions}, ${turns}\n${JOBS}${WORLD}`
  + BOOT + 'REAL_RULES()\n' + PLAY, {}, ROUTE_FILES, ROUTE_PRELUDE));

// (Each plays two plans and what lies between: about 2 seconds.)
for (const [low, seeds] of [[true, [28, 36, 37, 189]], [false, [21, 33, 60, 225]]]) {
  test(`random situations ${low ? 'below' : 'above'} level 20: no plan is wrong, whatever the character does`, () => {
    for (const seed of seeds) {
      const out = run(seed, low);
      assert.deepEqual(out.found, [], `seed ${seed}`);
      assert.ok(out.plans >= 4, `seed ${seed}: ${out.plans}`);
    }
  });
}

test('givers whose list lacks a quest at first: not judged right after the hand-in that opens it, back when offered after all, and in the route once accepted', () => {
  for (const [seed, low] of [[17, true], [27, true], [5, false], [8, false]]) {
    assert.deepEqual(run(seed, low, { lists: true }).found, [], `seed ${seed}, ${low ? 'below' : 'above'} level 20`);
  }
});

test('hand-ins that are ready and open a quest for the creatures of others, and class quests: no plan is wrong with them either', () => {
  const seen = { shared: 0, class: 0 };
  for (const [seed, low] of [[3, true], [30, true], [1, false], [12, false]]) {
    const out = run(seed, low, { more: true });
    assert.deepEqual(out.found, [], `seed ${seed}, ${low ? 'below' : 'above'} level 20`);
    for (const k of Object.keys(seen)) seen[k] += out.seen[k];
  }
  // (Worked together with others, and in though worth less than the plan's bar.)
  assert.ok(seen.shared > 0 && seen.class > 0, JSON.stringify(seen));
});

test('two versions of a quest in each place: never both in a plan, nor one with the other in the log', () => {
  for (const [seed, low] of [[2, true], [6, true], [4, false], [9, false]]) {
    assert.deepEqual(run(seed, low, { versions: true, turns: 2 }).found, [], `seed ${seed}, ${low ? 'below' : 'above'} level 20`);
  }
});

// The first plan of such a world (MORE), and planned again on the spot, n in
// all: { its order, its experience per hour }.
const plans = (seed, low, on, n = 1, set = '') => JSON.parse(runLua(`SEED, LOW, LISTS, MORE, TURNS = ${seed}, ${low}, false, true, 1\n${JOBS}${WORLD}`
  + BOOT + 'REAL_RULES()\n' + `
  local R, out = ns.Route, {}
  SANITY_OFF("room", "left") ${set}
  R:SetOption("levelCap", RND(1, 3))
  R:SetOption("classQuests", ${on})
  for i = 1, ${n} do
    local r = PLAN(true)
    out[i] = { line = LINE(r), rate = r.xpPerHour, numbers = { r.minutes, r.xp, r.xpPerHour }, stays = R.Stays(r), odd = {}, blocks = {} }
    for _, s in ipairs(R.StopsOf({ steps = r.steps, r = r })) do table.insert(out[i].blocks, s.block) end
    -- (A quest said to share the work of a group whose work is its own, or the other way round.)
    for _, g in ipairs(r.groups or {}) do
      for _, q in ipairs(g.quests) do if (r.stops["o" .. q] or {}).group ~= g.id then table.insert(out[i].odd, q) end end
    end
    for _, g in ipairs(r.groupLeft or {}) do
      for _, e in ipairs(g.left) do if (r.stops["o" .. e.q] or {}).group then table.insert(out[i].odd, e.q) end end
    end
  end
  R:Resort("moved")
  out[${n}].sorted = LINE(R:Current())
  RESULT = ns.Json.Encode(out)`, {}, ROUTE_FILES, ROUTE_PRELUDE));

test('what class quests cost there: the plan gives about 5% less at most than with them planned like any other', () => {
  // (48: a way that lacks a class quest of the other, but is worth a fifth more. 1%: the order walked against the planner's own count.)
  for (const [seed, low] of [[3, true], [41, true], [48, false]]) {
    const [[on], [off]] = [plans(seed, low, true), plans(seed, low, false)];
    assert.ok(on.rate >= off.rate * 0.94, `seed ${seed}: ${on.rate} against ${off.rate}`);
  }
});

test('planned again on the spot: a follow-up keeps sharing its work, though a plan made afresh does not go there by itself', () => {
  // (The new plan's own doing, not because the last one stays.)
  const [first, ...again] = plans(29, true, true, 3, 'STAY_OFF()');
  assert.match(first.line, / t280 p281 .* o243 o281 /);
  for (const r of again) assert.deepEqual([r.line, r.numbers], [first.line, first.numbers]);
});

test('planned again on the spot, again and again: another plan only for the better, once, and one that stays is the same to the last number', () => {
  // (A group weighed quest by quest; a world that has something better; one where the next plan was worse.)
  for (const [seed, low, on] of [[78, false, false], [3, true, true], [16, false, false]]) {
    const all = plans(seed, low, on, 3);
    for (let i = 1; i < all.length; i++) {
      const [was, now, at] = [all[i - 1], all[i], `seed ${seed}, plan ${i + 1}: ${all[i].numbers.join()} after ${all[i - 1].numbers.join()}`];
      if (now.stays) assert.deepEqual([now.line, now.numbers, now.blocks, now.odd], [was.line, was.numbers, was.blocks, []], at);
      else assert.ok(i === 1 && now.rate > was.rate, at);
    }
    assert.equal(all[2].sorted, all[2].line, `seed ${seed}: sorted again there`);
  }
});
