// The route's option "Plan easy elite quests" (Route.DEFAULTS.easyElites,
// off): an elite or group quest 3 or more levels below the character is
// planned like any other quest, not only on the way; one that is not easy
// is never planned, and one in the log with a suggested group size stays
// only on the way. Each zone map is 4000 yd across: one map unit is 40 yd.
import test from 'node:test';
import assert from 'node:assert/strict';
import { runLua } from './helpers.js';
import { buildRouteMessage, buildRouteSystem } from '../src/route.js';
import { BOOT, ROUTE_FILES, ROUTE_PRELUDE } from './route-game.js';

const json = (script, globals = {}, before = '') => JSON.parse(runLua(before + BOOT + script, globals, ROUTE_FILES, ROUTE_PRELUDE));

// Level 30 at (30, 50) in Ashenvale; a camp of four quests at (50, 50), its
// creatures at (60, 50). Away from it, an elite hub at (30, 80):
//   3801, 3802 group (tag 1), 3803 elite, 24 (6 below: green); 3804 elite, 26 (4 below);
//   3805 elite, 28 (2 below): not easy;
// and by itself at (80, 20): 3806 a dungeon's, 24; 3807 green, 24, not elite.
// The creatures of 3801 to 3804 are elite in QuestieDB (rank 1).
const WORLD = `
  for k in pairs(QUESTS) do QUESTS[k] = nil end
  LOG, COMPLETE, NEXT_WAYPOINT, UIMAP, ONMAP, OBJECTIVES = {}, {}, {}, {}, {}, {}
  LEVEL = 30
  MAP, POS, ZONE, SUBZONE = 1440, { 0.3, 0.5 }, "Ashenvale", ""
  function QUEST(id, name, level, x, y, bx, by, rank)
    NPCS[40000 + id] = { name = "Giver " .. id, friendlyToFaction = "H", spawns = { [331] = { { x, y } } } }
    NPCS[50000 + id] = { name = "Beast " .. id, rank = rank, minLevel = level, maxLevel = level, spawns = { [331] = { { bx, by }, { bx + 1, by } } } }
    QUESTS[id] = QUEST_ROW(name, 331, level, 40000 + id, { objectives = { { { 50000 + id } } }, finishedBy = { { 40000 + id } } })
  end
  for i = 1, 4 do QUEST(3000 + i, "Camp " .. i, 30, 50, 50, 60, 50) end
  for i = 1, 3 do QUEST(3800 + i, "Elite " .. i, 24, 30, 80, 32, 80, 1) end
  QUEST(3804, "Elite 4", 26, 30, 80, 32, 80, 1)
  QUEST(3805, "Hard Elite", 28, 30, 80, 32, 80, 1)
  QUEST(3806, "Deep Errand", 24, 80, 20, 82, 20)
  QUEST(3807, "Green Errand", 24, 80, 22, 82, 22)
  TAGS[3801], TAGS[3802] = { tagID = 1 }, { tagID = 1 }
  for _, id in ipairs({ 3803, 3804, 3805 }) do TAGS[id] = { tagID = 0, isElite = true } end
  TAGS[3806] = { tagID = 81, isElite = true }
  function IN_PLAN(r, q) return (r.stops["p" .. q] or r.stops["o" .. q] or r.stops["t" .. q]) ~= nil end
`;
const ON = 'ns.Route:SetOption("easyElites", true)\n';

const PLANNED = `
  local r = PLAN(true)
  local d = ns.Route:Diagnostics()
  local payload = ns.Route:Payload(r)
  local a = { planned = {}, excluded = r.excluded, line = d.onWay, option = d.easyElites, payload = payload, elite = {},
    hard = ns.Route:RouteReason(r, 3805, -2) or false }
  for q = 3801, 3807 do a.planned[#a.planned + 1] = IN_PLAN(r, q) end
  for _, s in ipairs(payload.stops) do if s.elite then a.elite[#a.elite + 1] = s.id .. (s.onWay or "") end end
  table.sort(a.elite)
  for i, st in ipairs(r.steps) do
    if st.stop == "o3804" then a.title, a.what = ns.Route:Rows()[i].title, table.concat(ns.Route:Details(i).what, " | ") end
  end
`;

test('off (the default): easy elites away from the plan stay out, and nothing sent to the AI changes', () => {
  const out = json(PLANNED + 'RESULT = ns.Json.Encode(a)', {}, WORLD);
  assert.deepEqual(out.planned, [false, false, false, false, false, false, false]);
  assert.deepEqual([out.excluded.group, out.excluded.elite], [2, 3]);
  assert.match(out.line, /elite: taken 0; near but not worth it: 0; not near: 4 \(3801, 3802, 3803, 3804\); not easy \(needs 4 below\): 1 \(3805\)/);
  assert.equal(out.option, 'option off (only on the way)');
  assert.deepEqual(out.elite, []);
});

test('on: the easy elites are planned like any other quest, green ones too; not easy, dungeon and plain green ones as before', () => {
  const run = (locale) => json(ON + PLANNED + 'RESULT = ns.Json.Encode(a)', { LOCALE: locale }, WORLD);
  const out = run('enUS');
  assert.deepEqual(out.planned, [true, true, true, true, false, false, false]);
  assert.deepEqual([out.excluded.group, out.excluded.elite, out.excluded.dungeon, out.excluded.green], [undefined, 1, 1, 1]);
  assert.equal(out.hard, 'elite and not easy (2 levels below you, needs 3)');
  assert.match(out.line, /elite: planned like any other quest \(option on\): in the plan 4 \(3801, 3802, 3803, 3804\), left out 0; not easy \(needs 3 below\): 1 \(3805\)/);
  assert.match(out.line, /^green: .* 0 by the floor/);
  assert.equal(out.option, 'option on (elite quests 3 or more below planned like any other)');
  assert.equal(out.title, 'Elite 4 (elite)');
  assert.match(out.what, /An elite or group quest, easy at your level: its creatures may be elite, which hit harder/);
  // The AI: each of their stops flagged, none "onWay", and told what it means.
  assert.deepEqual(out.elite, ['o', 'p', 't'].flatMap((k) => [1, 2, 3, 4].map((i) => `${k}380${i}`)));
  assert.ok(buildRouteMessage(out.payload).includes('"elite":true'));
  assert.match(buildRouteSystem('en'), /"elite": true: an elite or group quest 3 or more levels below the character, .* can be done alone, but its creatures may hit harder/);
  const es = run('esES');
  assert.equal(es.title, 'Elite 4 (élite)');
  assert.match(es.what, /Misión de élite o de grupo, fácil a tu nivel/);
});

test('on: one left out on its rate says so, never "only on the way"', () => {
  // The elites across the zone map with many creatures each: far below the camp's rate.
  const out = json(ON + `
    for i = 1, 4 do QUESTS[3800 + i].objectivesText = "Kill 80 Beast " .. (3800 + i); NPCS[50000 + 3800 + i].minLevel, NPCS[50000 + 3800 + i].maxLevel = 10, 10 end
    local r = PLAN(true)
    local a = { planned = IN_PLAN(r, 3801), why = ns.Route:RouteReason(r, 3801, -6), lines = {}, excluded = r.excluded, line = ns.Route.OnWayText(r) }
    for _, l in ipairs(ns.Route.VerdictLines(r)) do if l:find("^3801") then a.lines[#a.lines + 1] = l end end
    RESULT = ns.Json.Encode(a)`, {}, WORLD);
  assert.equal(out.planned, false);
  assert.ok(!/on the way/.test(out.why + out.lines.join()), out.why + '\n' + out.lines.join());
  assert.equal(out.lines.length, 1);
  assert.match(out.lines[0], /xp\/min/);
  assert.equal(out.excluded.group, undefined);
  assert.match(out.line, /in the plan 0, left out 4 \(3801, 3802, 3803, 3804\)/);
});

test('its work: twice the time, and twice the experience only for elite creatures and only when planned like any other', () => {
  const out = json(`
    local function work(kind, way, elite)
      local m, kill = ns.Route.WorkMinutes({ kind = "objective", rel = -4, lvl = 26, questKind = kind, onWay = way },
        { t = { { k = "n1", n = "Beast", kind = "kill", c = 8, elite = elite } } }, nil, nil, 1, 30)
      return { m, kill }
    end
    local need = ns.QuestHelp:Needs({ 3801, 3001 })
    RESULT = ns.Json.Encode({ normal = work(), plain = work("group", nil, true), notElite = work("group"), way = work("elite", "elite", true),
      ranks = { need[3801].targets[1].elite or false, need[3001].targets[1].elite or false } })`, {}, WORLD);
  const [m, xp] = out.normal;
  assert.deepEqual(out.plain, [m * 2, xp * 2]);
  assert.deepEqual(out.notElite, [m * 2, xp]);
  assert.deepEqual(out.way, [m * 2, xp], 'on the way: as before the option');
  assert.deepEqual(out.ranks, [true, false]);
});

test('on, in the log: an easy elite is planned anywhere; with a suggested group size only on the way, a hard one never', () => {
  const run = (on) => json((on ? ON : '') + `
    ADD_QUEST(3811, "Log Elite", 1440, 0.20, 0.80, false, 24)
    ADD_QUEST(3812, "Log Group Of Three", 1440, 0.80, 0.80, false, 24)
    LOG[#LOG].group = 3
    ADD_QUEST(3813, "Log Hard Elite", 1440, 0.20, 0.80, false, 29)
    TAGS[3811], TAGS[3812], TAGS[3813] = { tagID = 1 }, { tagID = 1 }, { tagID = 1 }
    local r = PLAN(true)
    local a = { IN_PLAN(r, 3811), IN_PLAN(r, 3812), IN_PLAN(r, 3813) }
    -- Picked up after the plan: joins it when it is planned like any other.
    TAGS[3814] = { tagID = 1 }
    UIMAP[3814] = 1440
    ONMAP[1440] = ONMAP[1440] or {}
    table.insert(ONMAP[1440], { questID = 3814, x = 0.2, y = 0.8 })
    ACCEPT(3814, "Late Elite", 24)
    a[4] = IN_PLAN(ns.Route:Current(), 3814)
    a[5] = ns.Route:StaleText(ns.Route:Current()) or false
    RESULT = ns.Json.Encode({ a = a, line = ns.Route.OnWayText(r) })`, {}, WORLD);
  const on = run(true);
  assert.deepEqual(on.a, [true, false, false, true, false]);
  assert.match(on.line, /; only on the way, with a group size: taken 0; near but not worth it: 0; not near: 1 \(3812\); not easy/);
  const off = run(false);
  assert.deepEqual(off.a.slice(0, 4), [false, false, false, false]);
  assert.match(off.a[4], /only taken when it is easy and right where you are/);
});

test('the checkbox: off by default, saved, its label and tip in both languages', () => {
  const run = (locale) => json(`
    ns.UI:Show()
    ns.RouteUI:ShowView()
    ns.RouteUI:RefreshView()
    local box = ns.RouteUI.viewParts.easyElites
    local a = { default = ns.Route:Option("easyElites"), box = box.checked and true or false, label = box.label.text,
      tip = string.format(ns.L.ROUTE_OPT_EASY_ELITES_TIP, ns.Route.ELITE_PLAIN_BELOW) }
    box:SetChecked(true)
    box.scripts.OnClick(box)
    a.after = ns.db.routeOptions.easyElites
    RESULT = ns.Json.Encode(a)`, { LOCALE: locale }, WORLD);
  const en = run('enUS');
  assert.deepEqual([en.default, en.box, en.after], [false, false, true]);
  assert.equal(en.label, 'Plan easy elite quests');
  assert.match(en.tip, /3 or more levels below you.*Elite creatures hit harder/);
  const es = run('esES');
  assert.equal(es.label, 'Planear misiones de élite fáciles');
  assert.match(es.tip, /3 o más niveles por debajo de ti.*pegan más fuerte/);
});

// 3821 a group quest 3 below and 3822 2 below, both by the elite hub, and in
// the log 3823, 3 below with a suggested group size, by the camp's work.
const THREE = `
  QUEST(3821, "Three Below", 27, 30, 80, 32, 80, 1)
  QUEST(3822, "Two Below", 28, 30, 80, 32, 80, 1)
  TAGS[3821], TAGS[3822] = { tagID = 1 }, { tagID = 1 }
  ADD_QUEST(3823, "Sized Three Below", 1440, 0.60, 0.50, false, 27)
  LOG[#LOG].group = 3
  TAGS[3823] = { tagID = 1 }
`;

test('exactly 3 below: planned with the option on, not with it off; 2 below never; with a group size it needs 4 either way', () => {
  const run = (on) => json((on ? ON : '') + `
    local r = PLAN(true)
    local s = r.stops.p3821
    RESULT = ns.Json.Encode({ planned = { IN_PLAN(r, 3821), IN_PLAN(r, 3822), IN_PLAN(r, 3823) }, way = s and s.onWay or false,
      three = ns.Route:RouteReason(r, 3821, -3) or false, two = ns.Route:RouteReason(r, 3822, -2) or false,
      sized = ns.Route:RouteReason(r, 3823, -3) or false, line = ns.Route.OnWayText(r) })`, {}, WORLD + THREE);
  const on = run(true);
  assert.deepEqual(on.planned, [true, false, false]);
  assert.equal(on.way, false, 'an ordinary quest, not one on the way');
  assert.equal(on.two, 'group quest and not easy (2 levels below you, needs 3)');
  assert.equal(on.sized, 'group quest and not easy (3 levels below you, needs 4)');
  assert.match(on.line, /not easy \(needs 3 below, 4 with a group size\): 3 \(3805, 3822, 3823\)/);
  const off = run(false);
  assert.deepEqual(off.planned, [false, false, false]);
  assert.equal(off.three, 'group quest and not easy (3 levels below you, needs 4)');
  assert.equal(off.two, 'group quest and not easy (2 levels below you, needs 4)');
  assert.match(off.line, /not easy \(needs 4 below\): 4 /);
});

test('on: one 3 below stays in the route at its offer window and once picked up; one 2 below picked up says it needs 3', () => {
  const out = json(ON + `
    local r = PLAN(true)
    local a = { offer = ns.Route:OfferShown(3821) }
    ACCEPT(3821, "Three Below", 27)
    r = ns.Route:Current()
    ns.Route:Check()
    a.kept, a.left = false, r.hardLeft or {}
    for _, st in ipairs(r.steps) do if st.stop == "o3821" and st.state ~= "gone" then a.kept = true end end
    r = PLAN(true)
    a.again = IN_PLAN(r, 3821)
    TAGS[3824] = { tagID = 1 }
    r.stale = nil
    ACCEPT(3824, "Two Picked Up", 28)
    a.note = ns.Route:StaleText(r)
    RESULT = ns.Json.Encode(a)`, {}, WORLD + THREE);
  assert.equal(out.offer, false);
  assert.equal(out.kept, true);
  assert.deepEqual(out.left, []);
  assert.equal(out.again, true);
  assert.match(out.note, /group quest and not easy \(2 levels below you, needs 3\)\.$/);
});
