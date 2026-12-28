// Running the plan, and the AI's late or partial answers (Route.lua, the
// app's route.js): a failed quest or one no longer complete
// (Route:CheckLog), a giver that doesn't offer a quest the route picks up
// there (Route:NotOffered), a delivery the game says is not complete, whole
// quests in the AI's order and at the step limit, an answer that comes after
// the player moved on, the AI's order judged on its travel and its way
// worked out again, and the blocks of stops added after the plan. The
// stand-in's world (route-game.js): each zone map is 4000 yd across.
import test from 'node:test';
import assert from 'node:assert/strict';
import { runLua } from './helpers.js';
import { BOOT, ROUTE_FILES, ROUTE_PRELUDE } from './route-game.js';
import { checkPlan, cutWhole, orderXp, xpPerHour, travelMinutes, travelModel, crossingsOf } from '../src/route.js';

const lua = (script, globals = {}, before = '') => runLua(before + BOOT + script, globals, ROUTE_FILES, ROUTE_PRELUDE);
const json = (script, globals, before) => JSON.parse(lua(script, globals, before));

const PRE = `
  FAILED = {}
  C_QuestLog.IsFailed = function(id) return FAILED[id] and true or false end
  function TICKS(n) for i = 1, n do NOW = NOW + 1; ns.Route:Tick() end end
  function CUR(r) local c = ns.Route:CurrentIndex(r); return c and (r.steps[c].stop or r.steps[c].kind) or "none" end
  function STATE(r, id) for _, st in ipairs(r.steps) do if st.stop == id then return tostring(st.state) .. (st.goneWhy and (":" .. st.goneWhy) or "") end end return "absent" end
  function ROW(id)
    local r = ns.Route:Current()
    for i, st in ipairs(r.steps) do if st.stop == id then return ns.RouteUI.RowSub(ns.Route:Rows()[i]) end end
  end
  function TODO(r, q)
    local out = {}
    for _, st in ipairs(r.steps) do
      local s = not st.state and st.stop and r.stops[st.stop]
      if s and s.q == q then out[#out + 1] = st.kind end
    end
    return table.concat(out, ",")
  end
`;

test('a failed quest: its objective and hand-in are gone, saying why in both languages, the rest re-sorted; abandoned and picked up again, it joins with a hand-in', () => {
  const run = (locale) => json(PRE + `
    GIVE_WORK()
    local r = PLAN(true)
    FAILED[850] = true
    FIRE("QUEST_LOG_UPDATE")
    local a = { o = STATE(r, "o850"), t = STATE(r, "t850"), trigger = r.resorted and r.resorted.trigger, row = ROW("o850") }
    -- As it says: abandoned, then picked up again.
    ABANDON(850)
    TICKS(3)
    FAILED[850] = nil
    LOG[#LOG + 1] = { id = 850, title = "Kolkar Leaders", level = 25 }
    FIRE("QUEST_ACCEPTED", 850)
    FIRE("QUEST_LOG_UPDATE")
    a.again = TODO(r, 850)
    RESULT = ns.Json.Encode(a)`, { LOCALE: locale });
  const en = run('enUS');
  assert.equal(en.o, 'gone:failed');
  assert.equal(en.t, 'gone:failed');
  assert.equal(en.trigger, 'quest log');
  assert.match(en.row, /failed: abandon it and pick it up again/);
  assert.equal(en.again, 'objective,turnin', 'its objective and a new hand-in');
  const es = run('esES');
  assert.match(es.row, /fallida: abandónala y vuelve a cogerla/);
});

test('a quest complete, then not complete again with a task left in its log: its objective opens again and its hand-in is no longer the step to do', () => {
  const out = json(PRE + `
    GIVE_WORK()
    local r = PLAN(true)
    for i = 1, 20 do
      local c = ns.Route:CurrentIndex(r)
      if not c or r.steps[c].stop == "o850" then break end
      ns.Route:Skip(c)
    end
    COMPLETE[850] = true
    FIRE("QUEST_LOG_UPDATE")
    local a = { mid = STATE(r, "o850"), curMid = CUR(r) }
    -- (An item it needed used up: the log counts it again.)
    COMPLETE[850] = nil
    FIRE("QUEST_LOG_UPDATE")
    a.after, a.curAfter = STATE(r, "o850"), CUR(r)
    -- Not complete by the game's word, but no task left in its log (all its objectives finished): left as it is.
    COMPLETE[850] = true
    FIRE("QUEST_LOG_UPDATE")
    COMPLETE[850] = nil
    OBJECTIVES[850] = { { text = "Barak Kodobane slain: 1/1", finished = true }, { text = "Verog the Dervish slain: 1/1", finished = true } }
    FIRE("QUEST_LOG_UPDATE")
    a.noTask = STATE(r, "o850")
    RESULT = ns.Json.Encode(a)`);
  assert.equal(out.mid, 'done');
  assert.equal(out.curMid, 't850');
  assert.equal(out.after, 'nil');
  assert.notEqual(out.curAfter, 't850');
  assert.equal(out.noTask, 'done');
});

test('a giver that doesn\'t offer: the route\'s pick-up there, its objective and hand-in, and the follow-up it would open, are gone at once', () => {
  const out = json(PRE + `
    GIVE_WORK()
    local r = PLAN(true)
    -- A follow-up the plan predicts after Wood for the Front's hand-in.
    local f = ns.Route.Place(1440, 61, 50)
    f.id, f.kind, f.q, f.title, f.lvl, f.predicted, f.afterTurnin, f.opener = "p120", "pickup", 120, "More Wood", 25, true, "t100", 100
    r.stops.p120 = f
    r.steps[#r.steps + 1] = { kind = "pickup", stop = "p120" }
    ns.Route:NotOffered({ 100, 999 })
    local a = { p = STATE(r, "p100"), o = STATE(r, "o100"), t = STATE(r, "t100"), follow = STATE(r, "p120"),
      other = STATE(r, "o850"), trigger = r.resorted and r.resorted.trigger, row = ROW("p100"), rowFollow = ROW("p120") }
    -- Not a pick-up of the route: nothing changes.
    a.none = ns.Route:NotOffered({ 999 })
    RESULT = ns.Json.Encode(a)`);
  assert.deepEqual([out.p, out.o, out.t], ['gone:notOffered', 'gone:notOffered', 'gone:notOffered']);
  assert.equal(out.follow, 'gone:opener');
  assert.equal(out.other, 'nil');
  assert.equal(out.trigger, 'not offered');
  assert.match(out.row, /not offered by its giver/);
  assert.match(out.rowFollow, /the quest that opens it isn't offered/);
  assert.equal(out.none, false);
});

test('a delivery the game says is not complete, a task in its log: its hand-in waits behind the current block, "do its task first"; the game places its objective, it joins before the hand-in', () => {
  const run = (locale) => json(PRE + `
    local r = PLAN(true)
    local a = { first = KINDS(r) }
    TURN_IN(6571)
    -- Wood for the Front: by the quest database only a hand-in; the game's log has a task.
    OBJECTIVES[100] = { { text = "Splintered Wood: 0/6", finished = false, numRequired = 6, numFulfilled = 0 } }
    ACCEPT(100, "Wood for the Front")
    a.held, a.cur, a.wait, a.row = KINDS(r), CUR(r), r.stops.t100.waitTask or false, ROW("t100")
    -- The Kolkar camp done: it waits behind the next block.
    GO(1413, 0.4, 0.2)
    COMPLETE[850] = true
    FIRE("QUEST_LOG_UPDATE")
    TURN_IN(850)
    a.next = KINDS(r)
    -- The game places its objective: the quest joins with it, before its hand-in, which no longer waits.
    UIMAP[100] = 1440
    ONMAP[1440] = { { questID = 100, x = 0.62, y = 0.52 } }
    TICKS(6)
    a.placed, a.waitAfter = KINDS(r), r.stops.t100.waitTask or false
    RESULT = ns.Json.Encode(a)`, { LOCALE: locale });
  const en = run('enUS');
  assert.equal(en.first, 'turnin:t6571,pickup:p100,turnin:t100,fly:1>2,objective:o850,turnin:t850,pickup:p851,turnin:t851');
  // Behind the current block (the Kolkar camp): what comes first is done first.
  const after = (order, a, b) => order.indexOf(a) > order.indexOf(b);
  assert.match(en.held, /^turnin:t6571=done,pickup:p100=done,fly:1>2,objective:o850,turnin:t850,/);
  assert.ok(after(en.held, 't100', 't850'), en.held);
  assert.equal(en.cur, 'fly');
  assert.equal(en.wait, true);
  // ...and still waiting once that block is done: behind the next one.
  assert.ok(after(en.next, 't100', 't851'), en.next);
  assert.match(en.row, /do its task first/);
  assert.match(en.placed, /objective:o100\+?,.*turnin:t100/);
  assert.ok(en.placed.indexOf('o100') < en.placed.indexOf('t100'));
  assert.equal(en.waitAfter, false);
  const es = run('esES');
  assert.match(es.row, /haz antes su tarea/);
});

test('a delivery whose log shows no task is ready: its hand-in stays next', () => {
  const out = json(PRE + `
    local r = PLAN(true)
    TURN_IN(6571)
    ACCEPT(100, "Wood for the Front")
    RESULT = ns.Json.Encode({ cur = CUR(r), wait = r.stops.t100.waitTask or false })`);
  assert.deepEqual(out, { cur: 't100', wait: false });
});

test('whole quests in the AI\'s order: leaving out a quest in the log\'s objective takes its hand-in (the game and the app); its experience counts only with all its stops', () => {
  const out = json(PRE + `
    GIVE_WORK()
    GetXPExhaustion = function() return 500 end
    local r = PLAN(true)
    local steps = {}
    for _, st in ipairs(r.steps) do if st.stop and st.stop ~= "o850" then steps[#steps + 1] = { kind = st.kind, stop = st.stop } end end
    local left = { { stop = "o850", why = "Too far." } }
    local checked, dropped, kept = ns.Route.CheckAnswer({ steps = steps, leftOut = left }, r)
    local a = { checked = {}, kept = kept, payload = ns.Route:Payload(r), steps = steps, left = left }
    for _, st in ipairs(checked) do a.checked[#a.checked + 1] = st.stop or st.kind end
    -- The experience of an order: 850's only with both its stops.
    local seq, without = {}, {}
    for _, id in ipairs(r.localOrder) do seq[#seq + 1] = r.stops[id]; if id ~= "o850" then without[#without + 1] = r.stops[id] end end
    a.xp, a.xpWithout, a.xp850 = ns.Route.OrderXp(seq, r), ns.Route.OrderXp(without, r), r.stops.t850.xp
    a.kill850 = r.stops.o850.killXp or 0
    -- The route's own order given back: its rate over the plan's length, as the app works it out.
    r.ai = { state = "asking", id = "ai1" }
    local own = {}
    for _, st in ipairs(r.steps) do if st.stop then own[#own + 1] = { kind = st.kind, stop = st.stop } end end
    ns.Route:OnResult({ id = "ai1", ok = true, model = "Test AI", data = { steps = own } })
    a.rates, a.travel, a.aiXp = r.aiRates, r.aiTravel, r.aiXp
    RESULT = ns.Json.Encode(a)`);
  assert.ok(!out.checked.includes('t850') && !out.checked.includes('o850'), out.checked.join());
  assert.deepEqual(out.kept.map((e) => `${e.stop}:${e.why}`), ['o850:Too far.', 't850:Too far.']);
  assert.ok(out.kill850 > 0);
  // (The rested pool's 500 doubles the first objective's kills, not Kolkar Leaders'.)
  assert.equal(out.xpWithout, out.xp - out.xp850 - out.kill850, 'nor its hand-in\'s experience');
  // The app: the same, with the kills and the rested pool counted as the addon counts them.
  const plan = out.payload;
  assert.equal(plan.rested, 500);
  assert.ok(plan.stops.find((s) => s.id === 'o850').killXp > 0);
  // (Without the time model, no check of the order: what the leftOut does alone.)
  const { travel: _travel, ...untimed } = plan;
  const app = checkPlan({ steps: out.steps, leftOut: out.left }, untimed);
  assert.ok(!app.steps.some((st) => st.stop === 't850' || st.stop === 'o850'));
  assert.deepEqual(app.leftOut.map((e) => e.stop).sort(), ['o850', 't850']);
  // With it: Kolkar Leaders is a fifth of this plan, more than AI_LEFT_SHARE: refused, by the same numbers as the game's.
  const timed = checkPlan({ steps: out.steps, leftOut: out.left }, plan);
  assert.equal(timed.xpRates.why, 'leftOut');
  assert.deepEqual(timed.xp, { ai: out.xpWithout, own: out.xp });
  const stops = new Map(plan.stops.map((s) => [s.id, s]));
  const seq = plan.localOrder.filter((st) => st.stop).map((st) => stops.get(st.stop));
  assert.equal(orderXp(seq, plan, stops), out.xp);
  assert.equal(orderXp(seq.filter((s) => s.id !== 'o850'), plan, stops), out.xpWithout);
  const flights = new Map(plan.flights.map((f) => [Number(f.id), f]));
  assert.equal(xpPerHour(plan.localOrder, plan, stops, flights), out.rates.own);
  assert.equal(out.rates.ai, out.rates.own);
  assert.deepEqual(out.aiXp, { ai: out.xp, own: out.xp });
  assert.equal(out.travel.ai, out.travel.own);
  // The travel the same on both sides.
  const tr = travelModel(plan);
  const travel = travelMinutes(seq, plan.at, flights, tr, { crossings: crossingsOf(plan), hearth: null });
  assert.ok(Math.abs(travel - out.travel.own) <= 0.05, `${travel} against ${out.travel.own}`);
});

test('a late answer: what was skipped or gone meanwhile stays so, done keeps its time; with a step done or another zone since the request, the order stays and only the AI\'s text is taken', () => {
  const run = (meanwhile, locale) => json(PRE + `
    GIVE_WORK()
    local r = PLAN(true)
    r.ai = { state = "asking", id = "ai1", done = ns.Route.DoneCount(r), zone = ZONE }
    local ai = {}
    for i = #r.steps, 1, -1 do
      local st = r.steps[i]
      if st.stop then table.insert(ai, 1, { kind = st.kind, stop = st.stop, why = "Why " .. st.stop .. "." }) end
    end
    ${meanwhile}
    local before = KINDS(r)
    local doneAt = {}
    for _, st in ipairs(r.steps) do if st.state == "done" then doneAt[st.stop or st.kind] = st.doneAt end end
    NOW = NOW + 300
    ns.Route:OnResult({ id = "ai1", ok = true, model = "Test AI", data = { steps = ai, advice = "Keep going." } })
    local a = { before = before, after = KINDS(r), source = r.source, late = r.aiLate or false, advice = r.advice or false,
      note = ns.RouteUI:ViewData().leftOut or "", dropped = r.dropped, kept = true }
    for _, st in ipairs(r.steps) do
      if st.state == "done" and doneAt[st.stop or st.kind] ~= st.doneAt then a.kept = false end
      if st.stop == "t850" then a.why = st.why or false end
    end
    RESULT = ns.Json.Encode(a)`, { LOCALE: locale || 'enUS' });
  // Skipped by hand and abandoned meanwhile: the AI's order of the rest, those as they were.
  const skip = run(`
    for i, st in ipairs(r.steps) do if st.stop == "p100" then ns.Route:Skip(i) end end
    ABANDON(850)
    TICKS(3)`);
  assert.equal(skip.source, 'ai');
  assert.equal(skip.late, false);
  assert.match(skip.after, /pickup:p100=skipped/);
  assert.match(skip.after, /objective:o850=gone/);
  assert.match(skip.after, /turnin:t850=gone/);
  assert.doesNotMatch(skip.after, /pickup:p100,|pickup:p100$/, 'not brought back');
  assert.equal((skip.after.match(/p100/g) || []).length, 1);
  // A step done meanwhile: the route's order stays, with the AI's reasons and advice.
  const done = run(`
    TURN_IN(6571)`);
  assert.equal(done.after, done.before);
  assert.equal(done.late, true);
  assert.equal(done.kept, true, 'done keeps its time');
  assert.equal(done.why, 'Why t850.');
  assert.equal(done.advice, 'Keep going.');
  assert.match(done.note, /The AI's answer came after you moved on: the route's order stays, with the AI's notes\./);
  assert.equal(done.dropped['addon: late, the route\'s order kept with the AI\'s notes'], 1);
  // Another zone: the same.
  const zone = run(`
    GO(1413, 0.5, 0.5)`);
  assert.equal(zone.after, zone.before);
  assert.equal(zone.late, true);
  const es = run(`
    TURN_IN(6571)`, 'esES');
  assert.match(es.note, /La respuesta de la IA llegó cuando ya habías seguido: se mantiene el orden de la ruta, con las notas de la IA\./);
});

test('the AI\'s order in the game: its way worked out again by the time model, its directions kept where the way is the same, a way it did not have marked', () => {
  const out = json(PRE + `
    GIVE_WORK()
    local r = PLAN(true)
    r.ai = { state = "asking", id = "ai1" }
    -- The route's own stops, the AI's way: no flight to the Crossroads, a walk into the Barrens instead.
    local ai = {}
    for _, st in ipairs(r.steps) do
      if st.stop then ai[#ai + 1] = { kind = st.kind, stop = st.stop, why = "Why " .. st.stop .. ".", how = "How " .. st.stop .. "." }
      elseif st.kind == "fly" then ai[#ai + 1] = { kind = "travel", zone = "The Barrens", why = "South.", how = "Ride south." } end
    end
    ns.Route:OnResult({ id = "ai1", ok = true, model = "Test AI", data = { steps = ai } })
    local a = { kinds = KINDS(r), source = r.source, steps = {} }
    for _, st in ipairs(r.steps) do a.steps[#a.steps + 1] = { key = st.stop or st.kind, why = st.why or false, how = st.how or false, added = st.added or false } end
    RESULT = ns.Json.Encode(a)`);
  assert.equal(out.source, 'ai');
  assert.match(out.kinds, /fly:1>2/, 'the flight the time model takes');
  assert.doesNotMatch(out.kinds, /travel:The Barrens/);
  const byKey = new Map(out.steps.map((s) => [s.key, s]));
  const fly = out.steps.find((s) => s.key === 'fly');
  assert.equal(fly.added, true, 'not in the AI\'s plan');
  assert.equal(fly.how, false);
  // The first stop after the flight: its reason kept, not its directions (another way).
  const i = out.steps.indexOf(fly);
  const next = out.steps[i + 1];
  assert.equal(next.why, `Why ${next.key}.`);
  assert.equal(next.how, false);
  // A stop reached the same way as the AI said: both kept.
  assert.equal(byKey.get('t6571').how, 'How t6571.');
  assert.equal(byKey.get('t6571').why, 'Why t6571.');
});

test('stops added after the plan take the block of the nearest stop of their zone still to do, else after the last; the local order puts a stop with no block after every block', () => {
  const out = json(PRE + `
    ns.Route.RELOCATE_MOVES = 0 -- (the order before Route.Relocate: route-together.test.js)
    GIVE_WORK()
    local r = PLAN(true)
    local blocks = {}
    for id, s in pairs(r.stops) do blocks[id] = s.block end
    -- A quest picked up in Ashenvale, its work there: Ashenvale's block.
    ADD_QUEST(777, "Ashenvale Hunt", 1440, 0.62, 0.5)
    table.remove(LOG); table.remove(LOG)
    LOG[#LOG + 1] = { id = 777, title = "Ashenvale Hunt", level = 25 }
    FIRE("QUEST_ACCEPTED", 777)
    FIRE("QUEST_LOG_UPDATE")
    -- One in Thousand Needles, where the route doesn't go: after the last block.
    local b = ns.Route.BlockFor(r, ns.Route.Place(1441, 50, 50), {})
    local last = 0
    for _, s in pairs(r.stops) do if s.block and s.block > last then last = s.block end end
    -- The local order: a stop with no block waits for every block.
    local P = ns.Route.Place
    local function s(id, x, block)
      local p = P(1440, x, 50)
      p.id, p.kind, p.q, p.title, p.lvl, p.xp, p.minutes, p.complete, p.block = id, "turnin", tonumber(id:sub(2)), id, 25, 900, 0.5, true, block
      return p
    end
    ns.Route.BESIDE_YARDS = 0 -- (what is done on passing: route-beside.test.js)
    local order = ns.Route.LocalOrder({ s("t1", 51, nil), s("t2", 70, 1), s("t3", 72, 1) }, P(1440, 50, 50), {}, {})
    local ids = {}
    for _, st in ipairs(order) do if st.stop then ids[#ids + 1] = st.stop end end
    RESULT = ns.Json.Encode({ ashen = blocks.t6571, o777 = r.stops.o777 and r.stops.o777.block or false, t777 = r.stops.t777 and r.stops.t777.block or false,
      far = b, last = last, order = ids })`);
  assert.equal(out.o777, out.ashen);
  assert.equal(out.t777, out.ashen);
  assert.equal(out.far, Math.floor(out.last) + 1);
  assert.deepEqual(out.order, ['t2', 't3', 't1'], 'the stop with no block last, though nearest');
});

test('MAX_STEPS cuts whole quests: in the app, a pick-up never without its work, an objective never without its hand-in', () => {
  const stops = new Map();
  const steps = [];
  for (let q = 1; q <= 25; q++) {
    for (const kind of ['pickup', 'objective', 'turnin']) {
      const id = `${kind[0]}${q}`;
      stops.set(id, { id, kind, quest: q });
      steps.push({ kind, stop: id });
    }
    steps.push({ kind: 'travel', zone: 'Ashenvale' });
  }
  const { steps: cut, cut: n } = cutWhole(steps, stops, 60);
  assert.ok(cut.length <= 60);
  assert.equal(n, steps.length - cut.length);
  const quests = new Map();
  for (const st of cut) if (st.stop) quests.set(stops.get(st.stop).quest, (quests.get(stops.get(st.stop).quest) || 0) + 1);
  for (const [q, k] of quests) assert.equal(k, 3, `quest ${q} whole`);
  assert.ok(cut[cut.length - 1].stop, 'no moving step at the end');
  // Under the limit: as it was.
  assert.equal(cutWhole(steps.slice(0, 8), stops, 60).steps.length, 8);
});

test('zones ahead: the experience counts the creatures the work kills, and the trip is priced at the plan\'s calibrated speed', () => {
  const out = json(PRE + `
    GIVE_WORK()
    local r = PLAN(true)
    local kills = {}
    for _, s in pairs(r.stops) do if s.kind == "objective" then kills[s.zone] = (kills[s.zone] or 0) + (s.killXp or 0) end end
    local zones = {}
    for _, z in ipairs(r.outlook) do if not z.other then zones[z.name] = { xp = z.xp, minutes = z.minutes } end end
    -- The same stops at half the ground speed (a ground factor of 2): longer trips.
    local stops = {}
    for _, s in pairs(r.stops) do stops[#stops + 1] = s end
    table.sort(stops, function(a, b) return a.id < b.id end)
    local fast = ns.Route.Outlook(stops, r.at, r.flights, nil, 25, nil, 14)
    local slow = ns.Route.Outlook(stops, r.at, r.flights, nil, 25, nil, 3.5)
    local rested = ns.Route.Outlook(stops, r.at, r.flights, nil, 25, nil, 14, 100000)
    local function of(list, name) for _, z in ipairs(list) do if z.name == name then return z end end end
    RESULT = ns.Json.Encode({ kills = kills, fast = of(fast, "The Barrens"), slow = of(slow, "The Barrens"), rested = of(rested, "The Barrens") })`);
  assert.ok(out.kills['The Barrens'] > 0);
  assert.equal(out.rested.xp, out.fast.xp + out.kills['The Barrens'], 'rested: the kills doubled');
  assert.ok(out.slow.minutes > out.fast.minutes, `${out.slow.minutes} against ${out.fast.minutes}`);
  assert.ok(out.slow.perHour < out.fast.perHour);
});

test('one rate for "which order is better" (Route.OrderRate): the AI check\'s rates equal the app\'s for the same plan; over the steps still to do from where the character stands, nothing for the time an order leaves unused', () => {
  const out = json(PRE + `
    LONE_RULE_ON()
    LEVEL = 25
    local r = PLAN(true)
    local a = { payload = ns.Route:Payload(r), horizon = r.horizon }
    -- The route's own order given back: its rate and the AI's by the one rate.
    r.ai = { state = "asking", id = "ai1" }
    local own = {}
    for _, st in ipairs(r.steps) do if st.stop then own[#own + 1] = { kind = st.kind, stop = st.stop } end end
    ns.Route:OnResult({ id = "ai1", ok = true, model = "Test AI", data = { steps = own } })
    a.rates = r.aiRates
    -- By hand: the steps from where the plan starts, and with its first stop done, from there.
    a.planRate = ns.Route.PlanRate(r)
    a.twice = ns.Route.PlanRate(r, 2 * r.horizon)
    local first
    local _, m = ns.Route.PlanRate(r)
    for _, st in ipairs(r.steps) do if st.stop then first = st break end end
    first.state = "done"
    local _, rest = ns.Route.PlanRate(r, nil, r.stops[first.stop])
    local m1 = m - rest
    a.afterFirst = ns.Route.PlanRate(r, r.horizon - m1, r.stops[first.stop])
    -- (Charged the minutes already played, as the order in use was before: every step from where the plan started.)
    local ctx = ns.Route.TimeContext(r.flights, r.speed, r.hearth, r.crossings or {}, r.speedRaw)
    a.charged = ns.Route.OrderRate(r.steps, r, ctx, r.horizon - m1, r.at)
    RESULT = ns.Json.Encode(a)`);
  const plan = out.payload;
  assert.equal('floor' in plan.check, false);
  const stops = new Map(plan.stops.map((s) => [s.id, s]));
  const flights = new Map(plan.flights.map((f) => [Number(f.id), f]));
  // The app's same rate of the addon's own order (the addon's numbers).
  assert.equal(xpPerHour(plan.localOrder, plan, stops, flights), out.rates.own);
  assert.equal(out.rates.ai, out.rates.own);
  assert.equal(out.planRate, out.rates.own, 'Route.PlanRate: the same rate for the plan as made');
  // The minutes the order leaves unused count for nothing: over twice the length, half the rate; in the app too.
  assert.ok(Math.abs(out.twice - out.planRate / 2) <= 1, `${out.twice} against ${out.planRate}`);
  assert.equal(xpPerHour(plan.localOrder, { ...plan, horizonMinutes: 2 * out.horizon }, stops, flights), out.twice);
  // A step done: the rest from where it was done, not charged the minutes it took.
  assert.ok(out.afterFirst > out.charged, `${out.afterFirst} against ${out.charged}`);
});

test('the stop that straddles the plan\'s length counts by the part of it that fits, creatures and quest alike: the same numbers as the app\'s (route-app.test.js)', () => {
  const out = json(`
    local stops = { o1 = { id = "o1", kind = "objective", q = 1, minutes = 5, killXp = 100 }, t1 = { id = "t1", kind = "turnin", q = 1, minutes = 4, guess = 1, xp = 1000 } }
    local r = { at = { zone = "Ashenvale" }, stops = stops, rested = 30 }
    local steps = { { kind = "objective", stop = "o1" }, { kind = "turnin", stop = "t1" } }
    local ctx = ns.Route.TimeContext({}, 7, nil, {})
    local a = { rates = {}, inside = {}, all = {} }
    for i, h in ipairs({ 5, 10, 15, 19, 20, 25 }) do
      a.rates[i] = ns.Route.OrderRate(steps, r, ctx, h)
      a.all[i] = { ns.Route.OrderMinutes(steps, r, ctx, h) }
      a.inside[i] = table.remove(a.all[i], 3)
    end
    a.none = select(3, ns.Route.OrderMinutes(steps, r, ctx))
    RESULT = ns.Json.Encode(a)`);
  assert.deepEqual(out.rates, [780, 780, 2520, 3253, 3390, 2712]);
  assert.deepEqual(out.inside, [65, 130, 630, 1030, 1130, 1130]);
  for (const all of out.all) assert.deepEqual(all, [20, 1130, 130, 10], 'the minutes, the experience in all, the kills and the travel do not change');
  assert.equal(out.none, 1130, 'no horizon: everything');
});
