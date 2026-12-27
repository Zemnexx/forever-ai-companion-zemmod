// Green quests in the quest route (Route.lua, RouteUI.lua, route.js): by
// default a green quest to pick up (QuestHelp.Band "standard": above the grey
// level, 5 or more levels below) is planned only on the way (Route.Select's
// green pass: every place of it within Route.ON_WAY_YARDS of the character or
// a stop the plan takes for another quest) and when it is worth the plan's
// experience per minute; "Green quests: down to N below" (Route.GREEN_FLOORS)
// plans those down to N below like any other quest. A green quest in the log
// is always planned. Each zone map is 4000 yd across: one map unit is 40 yd.
import test from 'node:test';
import assert from 'node:assert/strict';
import { runLua } from './helpers.js';
import { checkPlan, buildRouteSystem } from '../src/route.js';
import { BOOT, ROUTE_FILES, ROUTE_PRELUDE } from './route-game.js';

const lua = (script, globals = {}, before = '') => runLua(before + BOOT + script, globals, ROUTE_FILES, ROUTE_PRELUDE);
const json = (script, globals, before) => JSON.parse(lua(script, globals, before));

// Level 30 (grey level 22: green is 23 to 25) at (50, 50) in Ashenvale.
// QUEST: a quest to pick up at (x, y), its creatures at (bx, by) and one
// east (3 east of the giver by default), handed in at (ex, ey) (the giver
// by default). Two camps of four quests at level 32: one by the character
// (52, 50), one 2,260 yd away (10, 10), so the plan's experience per minute
// pays for a walk and a green quest with no walk of its own can match it
// (its creatures, 5 below, give about half the kill experience of the
// camps' 2 above).
const WORLD = `
  for k in pairs(QUESTS) do QUESTS[k] = nil end
  LOG, COMPLETE, NEXT_WAYPOINT, UIMAP, ONMAP, OBJECTIVES = {}, {}, {}, {}, {}, {}
  LEVEL = 30
  MAP, POS, ZONE, SUBZONE = 1440, { 0.5, 0.5 }, "Ashenvale", ""
  function QUEST(id, name, map, level, x, y, bx, by, ex, ey)
    local area = AREA_OF[map]
    bx, by = bx or x + 3, by or y
    NPCS[40000 + id] = { name = "Giver " .. id, friendlyToFaction = "H", spawns = { [area] = { { x, y } } } }
    NPCS[50000 + id] = { name = "Beast " .. id, spawns = { [area] = { { bx, by }, { bx + 1, by } } } }
    local ender = 40000 + id
    if ex then
      ender = 60000 + id
      NPCS[ender] = { name = "Ender " .. id, friendlyToFaction = "H", spawns = { [area] = { { ex, ey } } } }
    end
    QUESTS[id] = QUEST_ROW(name, area, level, 40000 + id, { objectives = { { { 50000 + id } } }, finishedBy = { { ender } } })
    QUESTS[id].requiredLevel = level - 3
  end
  for i = 1, 4 do QUEST(3000 + i, "Camp " .. i, 1440, 32, 52, 50) end
  for i = 1, 4 do QUEST(3010 + i, "West Camp " .. i, 1440, 32, 10, 10) end
  function STEP_OF(r, id) for k, st in ipairs(r.steps) do if st.stop == id then return k end end end
  function IN_PLAN(r, q) return (r.stops["p" .. q] or r.stops["o" .. q] or r.stops["t" .. q]) ~= nil end
  function WAIT(seconds) RUN_FRAMES(math.floor(seconds / 0.016) + 1) end
`;

// Green quests around the camp by the character (level 25, 5 below, unless said):
//   3101 Green A: every place within 60 yd of the camp's (giver 52.5, 51; creatures 55, 51): on the way, worth it;
//   3102 Green B: within 380 yd of Green A's places, 420 yd or more from the camp's and the character: not on the way;
//   3103 Green Low (23, 7 below): Green A's places, but less experience for more kills: near, not worth it;
//   3104 Green Far End: by the camp, handed in at (20, 50), 1,200 yd away: not on the way;
//   3105 Green Far: at (20, 80): not on the way.
const GREENS = `
  QUEST(3101, "Green A", 1440, 25, 52.5, 51, 55, 51)
  QUEST(3102, "Green B", 1440, 25, 52.5, 60.5, 55, 60.5)
  QUEST(3103, "Green Low", 1440, 23, 52.5, 51, 55, 51)
  QUESTS[3103].objectivesText = "Kill 20 Beast 3103"
  QUEST(3104, "Green Far End", 1440, 25, 53, 51, 55, 51, 20, 50)
  QUEST(3105, "Green Far", 1440, 25, 20, 80)
`;

test('by default a green quest is taken only on the way and when worth it: near and worth it in, near and not worth it out, one stop far out, far out', () => {
  const run = (locale) => json(`
    local r = PLAN(true)
    local d = ns.Route:Diagnostics()
    local a = { kinds = KINDS(r), green = r.excluded.green or 0, grey = r.excluded.grey or 0, greens = r.greens, line = d.onWay,
      option = d.greenBelow, notes = ns.Route:ExcludedText(r) or false, beyond = r.beyond or false }
    for _, q in ipairs({ 3101, 3102, 3103, 3104, 3105 }) do a[tostring(q)] = IN_PLAN(r, q) end
    a.onWay = r.stops.p3101 and r.stops.p3101.onWay or false
    -- Done next to the camp by the character, before the walk to the other camp.
    a.beforeWest = STEP_OF(r, "t3101") < STEP_OF(r, "p3011")
    a.whyB = ns.Route:RouteReason(r, 3102, -5)
    a.whyLow = ns.Route:RouteReason(r, 3103, -7)
    -- The zones ahead (by the option's floor, before the plan): the camps' eight quests, no green.
    for _, z in ipairs(r.outlook) do if z.name == "Ashenvale" then a.quests = z.quests end end
    RESULT = ns.Json.Encode(a)`, { LOCALE: locale }, WORLD + GREENS);
  const en = run('enUS');
  assert.equal(en['3101'], true, 'all its places within 60 yd of the camp, worth the plan\'s experience per minute');
  assert.equal(en.onWay, 'green');
  assert.equal(en.beforeWest, true);
  assert.equal(en['3102'], false, 'near Green A only: a green on the way does not bring in another');
  assert.equal(en['3103'], false, 'near, but 7 below and 20 kills: less experience than the plan\'s per minute');
  assert.equal(en['3104'], false, 'its hand-in 1,200 yd away');
  assert.equal(en['3105'], false, 'far from the plan');
  assert.equal(en.green, 4);
  assert.equal(en.grey, 0);
  assert.deepEqual(en.greens, { below: 0, have: 0, floor: 0, way: 1, notWorth: 1, far: 3, left: 4, notWorthIds: [3103], farIds: [3102, 3104, 3105] });
  assert.equal(en.option, 0);
  assert.equal(en.line, 'green: option 0 (only on the way); taken: 0 you have, 0 by the floor, 1 on the way; near but not worth it: 1 (p3103); '
    + 'not near: 3 (p3102, p3104, p3105)');
  assert.equal(en.whyB, 'green (-5, greens only on the way): not on the way (all its places within 400 yd of the plan\'s)');
  assert.equal(en.whyLow, 'green (-7, greens only on the way): on the way, but worth less per minute than the plan (or no room)');
  assert.equal(en.notes, 'Left out: 4 green, only taken on the way (option "Green quests").');
  assert.equal(en.beyond, false, '"Not in this route" counts no green the option leaves out');
  assert.equal(en.quests, 8);
  const es = run('esES');
  assert.equal(es.notes, 'Fuera de la ruta: 4 verdes, solo tomadas de camino (opción "Misiones verdes").');
});

test('a green quest in the log is planned like any other, a complete one handed in; the option never leaves out what you have', () => {
  const out = json(`
    -- Its objective 400 yd from the camp (not on the way), worth the game's own number.
    ADD_QUEST(3301, "Green In Log", 1440, 0.62, 0.50, false, 25)
    ADD_QUEST(3302, "Green Done", 1440, 0.48, 0.50, true, 24)
    GetQuestLogRewardXP = function(id) if id == 3301 or id == 3302 then return 1385 end return 900 end
    local r = PLAN(true)
    local log = ns.Route.Log()
    RESULT = ns.Json.Encode({ o = r.stops.o3301 ~= nil, t = r.stops.t3301 ~= nil, done = r.stops.t3302 ~= nil, way = r.stops.o3301 and r.stops.o3301.onWay or false,
      have = r.greens.have, green = r.excluded.green or 0, log = ns.Route:OptionsLeaveOut(log[3301]) or false,
      offered = ns.Route:OptionsLeaveOut({ id = 3105, level = 25 }, 30, true) or false,
      offered6 = (function() ns.Route:SetOption("greenBelow", 6) return ns.Route:OptionsLeaveOut({ id = 3105, level = 25 }, 30, true) or false end)() })`,
  {}, WORLD);
  assert.equal(out.o, true);
  assert.equal(out.t, true);
  assert.equal(out.done, true);
  assert.equal(out.way, false, 'planned as any other quest, not by the on-the-way rule');
  assert.equal(out.have, 2);
  assert.equal(out.green, 0);
  assert.equal(out.log, false, 'a quest in the log is never "green"');
  assert.equal(out.offered, 'green', 'the same level to pick up is');
  assert.equal(out.offered6, false, 'with the option down to 6 below: like any other');
});

// Option 6: one 6 below (24) and one 7 below (23) 600 yd east of the camp,
// and one 5 below (25) in the Barrens, a flight away.
const FLOORS = `
  QUEST(3106, "Six Below", 1440, 24, 65, 50)
  QUEST(3107, "Seven Below", 1440, 23, 65, 80)
  QUEST(3108, "Barrens Green", 1413, 25, 50, 60)
`;

test('option 6: a green 6 below is planned anywhere, one 7 below only on the way; the zones ahead and "not in this route" follow the option', () => {
  const run = (below) => json(`
    -- (The worth bar of the plans this was written for, FILL_SHARE 0.5: Six
    -- Below, 600 yd off the camp at about 270 xp/min, passes half the plan's
    -- 510 and not 0.75 of it. What is checked is the option, not the bar.)
    ns.Route.FILL_SHARE = 0.5
    ns.Route:SetOption("greenBelow", ${below})
    local r = PLAN(true)
    local a = { six = IN_PLAN(r, 3106), seven = IN_PLAN(r, 3107), barrens = IN_PLAN(r, 3108), greens = r.greens, line = ns.Route:Diagnostics().onWay,
      green = r.excluded.green or 0, zones = {}, beyond = {} }
    for _, z in ipairs(r.outlook) do a.zones[#a.zones + 1] = z.name .. " " .. tostring(z.quests) end
    for _, z in ipairs(r.beyond and r.beyond.zones or {}) do a.beyond[#a.beyond + 1] = z.name .. " " .. z.quests end
    RESULT = ns.Json.Encode(a)`, {}, WORLD + FLOORS);
  const six = run(6);
  assert.equal(six.six, true, '6 below: like any other quest, 600 yd off the camp');
  assert.equal(six.seven, false, '7 below, not on the way');
  assert.deepEqual([six.greens.floor, six.greens.way, six.greens.far, six.green], [1, 0, 1, 1]);
  assert.match(six.line, /^green: option 6 \(down to -6, lower only on the way\); taken: 0 you have, 1 by the floor, 0 on the way; .*not near: 1 \(p3107\)$/);
  // The Barrens' green (5 below) counts as work waiting there, left for later.
  assert.ok(six.zones.includes('The Barrens 1'), six.zones.join());
  assert.equal(six.barrens, false);
  assert.deepEqual(six.beyond, ['The Barrens 1']);
  const none = run(0);
  assert.equal(none.six, false);
  assert.equal(none.seven, false);
  assert.equal(none.green, 3);
  assert.ok(!none.zones.some((z) => /Barrens/.test(z)), none.zones.join());
  assert.deepEqual(none.beyond, []);
});

test('grey is unaffected: left out with "Grey quests" off and never counted green; with it on, planned like any other quest', () => {
  const run = (on) => json(`
    -- (No worth bar, FILL_SHARE 0: a grey quest gives no kill experience and
    -- little for itself; what is checked is that the option makes it a quest
    -- like any other, not one only on the way.)
    ns.Route.FILL_SHARE = 0
    ns.Route:SetOption("grey", ${on})
    local r = PLAN(true)
    RESULT = ns.Json.Encode({ grey = IN_PLAN(r, 3201), greyOut = r.excluded.grey or 0, green = r.excluded.green or 0,
      way = r.stops.p3201 and r.stops.p3201.onWay or false, line = r.greens })`, {}, WORLD + `
    -- Level 22 at 30: grey; 400 yd east of the camp, not on the way.
    QUEST(3201, "Grey Errand", 1440, 22, 62, 50)
  `);
  const off = run(false);
  assert.equal(off.grey, false);
  assert.equal(off.greyOut, 1);
  assert.equal(off.green, 0);
  assert.deepEqual([off.line.way, off.line.notWorth, off.line.far], [0, 0, 0]);
  const on = run(true);
  assert.equal(on.grey, true, 'off the way, taken by its own worth');
  assert.equal(on.way, false);
  assert.equal(on.green, 0);
});

test('a look after a hand-in does not add a green quest the option leaves out; with the option down to it, it does', () => {
  // (CHAIN_DEPTH 0: the follow-up is found by the look, not predicted by the plan.)
  const run = (below) => json(`
    ns.Route.CHAIN_DEPTH = 0
    ns.Route:SetOption("greenBelow", ${below})
    local r = PLAN(true)
    TURN_IN(3401)
    WAIT(5)
    RESULT = ns.Json.Encode({ p = r.stops.p3402 ~= nil, looks = r.looks and r.looks.n or 0 })`, {}, WORLD + `
    ADD_QUEST(3401, "Camp Report", 1440, 0.505, 0.50, true, 30)
    QUEST(3402, "Green Follow-up", 1440, 25, 51, 50)
    QUESTS[3402].preQuestSingle = { 3401 }
  `);
  const none = run(0);
  assert.equal(none.looks, 1, 'the look ran');
  assert.equal(none.p, false, 'its giver 40 yd away, but green: only a plan takes it, on the way');
  const five = run(5);
  assert.equal(five.p, true, 'down to 5 below: added like any other');
});

test('the green quests\' button cycles only on the way, 5, 6, 7, 8 below and back, saved; its tooltip; the diagnostics show Questie\'s colours 2 to 5 below', () => {
  const run = (locale) => json(`
    GameTooltip = { SetOwner = function() TIP = {} end, AddLine = function(_, s) TIP[#TIP + 1] = s end, Show = function() end, Hide = function() end }
    local r = PLAN(true)
    ns.UI:Show()
    ns.RouteUI:ShowView()
    local b = ns.RouteUI.viewParts.greenBelow
    local texts, saved = { b.text }, {}
    for i = 1, 5 do
      b.scripts.OnClick(b)
      ns.RouteUI:RefreshView()
      texts[#texts + 1] = b.text
      saved[#saved + 1] = ns.db.routeOptions.greenBelow
    end
    b.scripts.OnEnter(b)
    local tip = TIP
    -- A number from elsewhere (as the options keep it): read as one.
    ns.Route:SetOption("greenBelow", "7")
    local a = { texts = texts, saved = saved, tip = tip, parsed = ns.Route:Option("greenBelow"), floors = ns.Route.GREEN_FLOORS }
    -- Questie's colours, as QuestieLib has them (a method), 2 to 5 levels below (28 to 25).
    local lib = {}
    function lib:GetDifficultyColorPercent(level)
      if level >= 27 then return 1, 1, 0 end
      return 0.25, 0.75, 0.25
    end
    local import = QuestieLoader.ImportModule
    QuestieLoader.ImportModule = function(loader, name) if name == "QuestieLib" then return lib end return import(loader, name) end
    a.check = ns.Route:Diagnostics().greenCheck
    RESULT = ns.Json.Encode(a)`, { LOCALE: locale }, WORLD);
  const en = run('enUS');
  assert.deepEqual(en.texts, ['Green quests: only on the way', 'Green quests: down to 5 below', 'Green quests: down to 6 below',
    'Green quests: down to 7 below', 'Green quests: down to 8 below', 'Green quests: only on the way']);
  assert.deepEqual(en.saved, [5, 6, 7, 8, 0]);
  assert.equal(en.tip[0], 'Green quests');
  assert.match(en.tip[1], /^Green quests \(5 or more levels below you\) give less experience\. "Only on the way": /);
  assert.equal(en.parsed, 7);
  assert.deepEqual(en.floors, [0, 5, 6, 7, 8]);
  assert.equal(en.check, '28 (-2): game none, questie 1.00 1.00 0.00; 27 (-3): game none, questie 1.00 1.00 0.00; '
    + '26 (-4): game none, questie 0.25 0.75 0.25; 25 (-5): game none, questie 0.25 0.75 0.25');
  const es = run('esES');
  assert.deepEqual(es.texts.slice(0, 3), ['Misiones verdes: solo de camino', 'Misiones verdes: hasta 5 por debajo', 'Misiones verdes: hasta 6 por debajo']);
  assert.equal(es.tip[0], 'Misiones verdes');
});

test('the AI gets only the greens the addon allowed; an answer naming one left out is dropped by the app and by the addon', () => {
  const out = json(`
    local r = PLAN(true)
    local payload = ns.Route:Payload(r)
    local sent = {}
    for _, s in ipairs(payload.stops) do sent[#sent + 1] = s.id .. (s.greenOnWay and "*" or "") end
    -- The AI's answer puts Green B (left out) first.
    local steps = { { kind = "pickup", stop = "p3102" }, { kind = "objective", stop = "o3102" }, { kind = "turnin", stop = "t3102" } }
    for _, st in ipairs(r.steps) do if st.stop then steps[#steps + 1] = { kind = st.kind, stop = st.stop } end end
    r.ai = { state = "asking", id = "ai1" }
    ns.Route:OnResult({ id = "ai1", ok = true, model = "Test AI", data = { steps = steps } })
    RESULT = ns.Json.Encode({ payload = payload, sent = sent, after = r.stops.p3102 ~= nil, dropped = r.dropped or false, answer = steps })`,
  {}, WORLD + GREENS);
  assert.equal(out.payload.greenBelow, 0);
  assert.ok(out.sent.includes('p3101*'), out.sent.join());
  for (const q of [3102, 3103, 3104, 3105]) assert.ok(!out.sent.some((id) => id.slice(1) === String(q)), `${q} in ${out.sent.join()}`);
  assert.equal(out.after, false);
  assert.equal(out.dropped['addon: unknown stop'], 3);
  // The app: the same answer, checked against what the addon sent.
  const app = checkPlan({ steps: out.answer }, out.payload);
  assert.ok(!app.steps.some((st) => /^[pot]3102$/.test(st.stop)), JSON.stringify(app.steps));
  assert.deepEqual(app.dropped.find((d) => d.why === 'unknown stop'), { why: 'unknown stop', n: 3 });
  // And the instructions say what the green fields mean.
  const sys = buildRouteSystem('en');
  assert.match(sys, /"onWay": why a quest is in the route only because .*"green" \(a green quest to pick up/);
  assert.match(sys, /"greenBelow": green quests \(5 or more levels below the character, above grey\)/);
  assert.match(sys, /"green": green quests not on the way, or not worth the time/);
});
