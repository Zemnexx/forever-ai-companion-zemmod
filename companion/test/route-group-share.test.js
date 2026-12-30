// Shared work, each quest on its own (Route.GroupShares, Route.Select's
// share test, the owner's rule): a group's choice goes in only when every
// quest of it adds enough by itself. Its share: the experience it adds (its
// reward, and its kills beyond the others') over the minutes it adds (its
// pick-up, hand-in, travel and work beyond the others'), against the bar the
// choice faces. One that does not pass leaves the group and is weighed
// alone, like any other quest. The owner's case, at Camp Mojache in Feralas
// at level 54: Volcanic Activity, from Ratchet, a long flight before the
// work in Un'Goro Crater, rode in on Finding the Source's value (the pair
// at 485 XP a minute against a bar of 438; on its own about 400). Each zone
// map is 4000 yd across: one map unit is 40 yd.
import test from 'node:test';
import assert from 'node:assert/strict';
import { runLua } from './helpers.js';
import { BOOT, ROUTE_FILES, ROUTE_PRELUDE } from './route-game.js';

// (The lone-quest rule on: BOOT turns it off for the other tests.)
const lua = (script, globals = {}, before = '') => runLua(before + BOOT + 'LONE_RULE_ON()\n' + script, globals, ROUTE_FILES, ROUTE_PRELUDE);
const json = (script, globals, before) => JSON.parse(lua(script, globals, before));

// Level 53 at (50, 50) in Ashenvale, mounted (11 yd/s), as route-floor.test.js
// has it. Under 45 minutes a member of a group that adds more than CHEAP_MIN
// minutes of travel needs FILL_SHARE of the group's own worth. OFFER: a quest to pick up with a creature to kill 120 yd east
// of its giver, handed in there (about 5,300 XP and 8 kills worth 2,480).
const WORLD = `
  for k in pairs(QUESTS) do QUESTS[k] = nil end
  LOG, COMPLETE, NEXT_WAYPOINT, UIMAP, ONMAP, OBJECTIVES = {}, {}, {}, {}, {}, {}
  LEVEL = 53
  MAP, POS, ZONE, SUBZONE = 1440, { 0.5, 0.5 }, "Ashenvale", ""
  ns.Route.Speed = function() return 11, 75 end
  GetQuestLogRewardXP = function() return nil end
  function OFFER(id, name, map, x, y, level, extra)
    local area = AREA_OF[map]
    NPCS[40000 + id] = { name = "Giver " .. id, friendlyToFaction = "H", spawns = { [area] = { { x, y } } } }
    NPCS[50000 + id] = { name = "Beast " .. id, spawns = { [area] = { { x + 3, y }, { x + 4, y } } } }
    local row = QUEST_ROW(name, area, level or 53, 40000 + id, { objectives = { { { 50000 + id } } }, finishedBy = { { 40000 + id } } })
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
`;
// Each share test: the group's own experience per minute, as its choice was weighed.
const HOOK = `
  PAIRS = {}
  local shares = ns.Route.GroupShares
  ns.Route.GroupShares = function(ctx, route, c, u, w)
    PAIRS[#PAIRS + 1] = c.ratio
    return shares(ctx, route, c, u, w)
  end
  -- The plan as before the share test: every quest of a group passing.
  function NO_SHARE_TEST() ns.Route.GroupShares = function() return {} end end
`;
// Near Beasts: its giver by its beasts, 600 yd north of you.
const NEAR = `
  OFFER(701, "Near Beasts", 1440, 50, 35, 53)
`;
// Far Errand: the same beasts, its giver 960 yd south of you (behind you: a
// detour before the work, within GROUP_DETOUR of you) and handed in there;
// 1,000 XP (learned: the game's own number).
const FAR = `
  OFFER(702, "Far Errand", 1440, 50, 74, 53, { objectives = { { { 50701 } } } })
  NPCS[50702] = nil
`;
// (A plan of 5 minutes at least: under the usual 45, a plan with no hub left
// takes a lone quest that far on its own when it passes the plan's bar.)
const FAR_XP = `ns.QuestHelp.NoteXp(702, 1000, 53)\nns.Route.PLAN_MIN_MINUTES = 5\n`;
const SHARE_LINE = /^G1: quests 701 \(702 left out of the group: 1000 xp for (\d+\.\d) min, (\d+) xp\/min, bar (\d+)\)$/;

test('a quest whose giver is a detour before the shared work: the pair passes, its own share does not; it leaves the group and stays out, its partner is planned, and the diagnostics say why', () => {
  const run = (locale) => json(FAR_XP + HOOK + `
    ns.Route.RELOCATE_MOVES = 0 -- (the order before Route.Relocate: route-together.test.js)
    local r = PLAN(true)
    local d = ns.Route:Diagnostics()
    local a = { q = QIDS(r), groups = d.groups or false, notGrouped = d.notGrouped or false, pairs = PAIRS, rGroups = r.groups or false,
      left = ns.RouteUI:ViewData().leftOut or "", reason = ns.Route:RouteReason(r, 702, 0) or false,
      marks = { r.stops.p701 and r.stops.p701.group or false, r.stops.o701 and r.stops.o701.group or false } }
    -- Before the share test, the pair went in whole.
    ns.Core:CharData().route = nil
    NO_SHARE_TEST()
    r = PLAN(true)
    a.before = QIDS(r)
    a.beforeGroups = ns.Route:Diagnostics().groups or false
    RESULT = ns.Json.Encode(a)`, { LOCALE: locale }, WORLD + NEAR + FAR);
  const en = run('enUS');
  assert.deepEqual(en.q, [701], 'Near Beasts planned, Far Errand out');
  assert.equal(en.groups.length, 1);
  const m = SHARE_LINE.exec(en.groups[0]);
  assert.ok(m, en.groups[0]);
  const [minutes, share, bar] = [Number(m[1]), Number(m[2]), Number(m[3])];
  // The walk behind you and back, and the hand-in back there: its pick-up,
  // hand-in and travel (its kills are Near Beasts' own: none beyond them).
  assert.ok(minutes > 6, String(minutes));
  assert.ok(Math.abs(share - 1000 / minutes) <= 1, `${share} against ${1000 / minutes}`);
  assert.ok(share < bar, `${share} against ${bar}`);
  // The bar under the plan's least for an errand like this one: FILL_SHARE (0.75) of the pair's experience per minute.
  assert.equal(en.pairs.length, 1);
  assert.ok(Math.abs(bar - 0.75 * en.pairs[0]) <= 1, `${bar} against ${en.pairs[0]}`);
  // No group left in the plan, its stops unmarked.
  assert.equal(en.rGroups, false);
  assert.deepEqual(en.marks, [false, false]);
  // Why, in the diagnostics and the view.
  assert.deepEqual(en.notGrouped, [`p702 Far Errand: left G1, worth too little for the way (${share} xp/min, bar ${bar}), and out of the plan on its own`]);
  assert.match(en.left, /Not grouped: Far Errand \(worth too little for the way\)\./);
  assert.equal(en.reason, `left G1, worth too little for the way: 1000 xp for ${m[1]} min, ${share} xp/min against the bar of ${bar}; not worth it on its own either`);
  // As before this change: the two together.
  assert.deepEqual(en.before, [701, 702]);
  assert.deepEqual(en.beforeGroups, ['G1: quests 701+702 (pick up 701+702), shared Beast 701, area Ashenvale (54, 35)']);
  // Planned again the last plan stays, and says the same: Far Errand out of it, and (under the usual 45 minutes) in by itself.
  for (const least of [5, 45]) {
    const again = json(FAR_XP + `
      ns.Route.RELOCATE_MOVES, ns.Route.PLAN_MIN_MINUTES = 0, ${least}
      local function said()
        local r = PLAN(true)
        local d = ns.Route:Diagnostics()
        return { q = QIDS(r), groups = d.groups or false, notGrouped = d.notGrouped or false, left = ns.RouteUI:ViewData().leftOut or "",
          reason = ns.Route:RouteReason(r, 702, 0) or false }
      end
      RESULT = ns.Json.Encode({ said(), said(), ns.Route.Stays(ns.Route:Current()) })`, {}, WORLD + NEAR + FAR);
    assert.deepEqual([again[1], again[2]], [again[0], true]);
    assert.equal(again[0].q.includes(702), least === 45);
    assert.match(again[0].groups[0], /^G1: quests 701 \(702 left out of the group: 1000 xp for /);
  }
  // Under the usual 45 minutes, with nothing else to do: out of the group all the same, and in by itself.
  const short = json(FAR_XP + `
    ns.Route.PLAN_MIN_MINUTES = 45
    local r = PLAN(true)
    RESULT = ns.Json.Encode({ q = QIDS(r), mark = r.loneFar or false, groups = r.groups or false })`, {}, WORLD + NEAR + FAR);
  assert.deepEqual([short.q.slice().sort(), short.mark, short.groups], [[701, 702], true, false]);
  const es = run('esES');
  assert.deepEqual(es.q, [701]);
  assert.match(es.left, /Sin agrupar: Far Errand \(rinde muy poco para el camino\)\./);
});

// Next Door: the same beasts, its giver by Near Beasts' (40 yd).
const NEXT = `
  OFFER(703, "Next Door", 1440, 51, 35, 53, { objectives = { { { 50701 } } } })
  NPCS[50703] = nil
`;

test('two quests sharing work with both givers on the way: one group as before, the same plan as without the share test', () => {
  const out = json(HOOK + `
    local r = PLAN(true)
    local d = ns.Route:Diagnostics()
    local a = { kinds = KINDS(r), groups = d.groups or false, left = r.groupLeft or false, notGrouped = d.notGrouped or false, pairs = PAIRS }
    ns.Core:CharData().route = nil
    NO_SHARE_TEST()
    r = PLAN(true)
    a.before, a.beforeGroups = KINDS(r), ns.Route:Diagnostics().groups or false
    RESULT = ns.Json.Encode(a)`, {}, WORLD + NEAR + NEXT);
  // Weighed once, both quests passing: picked up together, worked in one pass.
  assert.equal(out.pairs.length, 1);
  assert.equal(out.left, false);
  assert.equal(out.notGrouped, false);
  assert.deepEqual(out.groups, ['G1: quests 701+703 (pick up 701+703), shared Beast 701, area Ashenvale (54, 35)']);
  assert.equal(out.kinds, 'pickup:p701,pickup:p703,objective:o701,objective:o703,turnin:t703,turnin:t701');
  assert.equal(out.before, out.kinds);
  assert.deepEqual(out.beforeGroups, out.groups);
});

// Own Beasts: the same beasts, its giver 640 yd south of you (behind you)
// and handed in there, 800 XP. The beasts stand by Near Beasts (three) and
// by its own giver (two): in the group its work is done with Near Beasts'
// (its kills theirs), alone by its own giver.
const OWN = `
  OFFER(701, "Near Beasts", 1440, 50, 35, 53)
  NPCS[50701].spawns[331] = { { 53, 35 }, { 54, 35 }, { 53, 36 }, { 53, 66 }, { 54, 66 } }
  OFFER(704, "Own Beasts", 1440, 50, 66, 53, { objectives = { { { 50701 } } } })
  NPCS[50704] = nil
`;

test('a quest that fails as a member but is worth it alone is still planned, on its own: its work by its own giver, its own kills', () => {
  const out = json(`ns.QuestHelp.NoteXp(704, 800, 53)\n` + HOOK + `
    ns.Route.RELOCATE_MOVES = 0 -- (the order before Route.Relocate: route-together.test.js)
    local r = PLAN(true)
    local d = ns.Route:Diagnostics()
    local o = r.stops.o704
    RESULT = ns.Json.Encode({ q = QIDS(r), kinds = KINDS(r), groups = d.groups or false, notGrouped = d.notGrouped or false,
      left = ns.RouteUI:ViewData().leftOut or "", work = o and { o.x, o.y, o.killXp or 0 } or false,
      marks = { r.stops.p704 and r.stops.p704.group or false, o and o.group or false } })`, {}, WORLD + OWN);
  const m = /^G1: quests 701 \(704 left out of the group: 800 xp for (\d+\.\d) min, (\d+) xp\/min, bar (\d+)\)$/.exec(out.groups[0]);
  assert.ok(m, JSON.stringify(out.groups));
  assert.ok(Number(m[2]) < Number(m[3]), out.groups[0]);
  // Planned all the same, on its own: a few minutes off the way, twice that with Near Beasts' work in between.
  assert.deepEqual(out.q.slice().sort(), [701, 704]);
  assert.equal(out.kinds, 'pickup:p701,objective:o701,turnin:t701,pickup:p704,objective:o704,turnin:t704');
  assert.deepEqual(out.marks, [false, false]);
  assert.equal(out.work[1], 66, 'its work by its own giver, not by the group\'s area');
  assert.equal(out.work[2], 8 * 310, 'its own 8 kills');
  assert.equal(out.notGrouped, false);
  assert.doesNotMatch(out.left, /Not grouped/);
});

// Old Order: a quest in the log that needs Near Beasts' beasts too (its
// objective by them), handed in 1,900 yd from them, across the zone; 1,000 XP.
const OLD = `
  ADD_QUEST(705, "Old Order", 1440, 0.53, 0.35, false, 53)
  QUESTS[705].objectives = { { { 50701 } } }
  NPCS[9705].spawns = { [331] = { { 90, 5 } } }
`;

test('a quest in the log that fails as a member leaves the group and still competes alone: weighed by its own work and kills, its verdict says so', () => {
  const out = json(`GetQuestLogRewardXP = function(id) if id == 705 then return 1000 end end\n` + HOOK + `
    -- (The bar in full past 5 minutes: a lone quest that far waits for it.)
    ns.Route.PLAN_MIN_MINUTES = 5
    local r = PLAN(true)
    local d = ns.Route:Diagnostics()
    RESULT = ns.Json.Encode({ kinds = KINDS(r), groups = d.groups or false, notGrouped = d.notGrouped or false, rGroups = r.groups or false, verdicts = d.verdicts or {},
      marks = { r.stops.o705 and r.stops.o705.group or false, r.stops.p701 and r.stops.p701.group or false } })`, {}, WORLD + NEAR + OLD);
  const m = /^G1: quests 701 \(705 left out of the group: 1000 xp for (\d+\.\d) min, (\d+) xp\/min, bar (\d+)\)$/.exec(out.groups[0]);
  assert.ok(m, JSON.stringify(out.groups));
  assert.ok(Number(m[2]) < Number(m[3]), out.groups[0]);
  // Alone, its own kills count: worth more than its share, here still under the bar.
  assert.equal(out.kinds, 'pickup:p701,objective:o701,turnin:t701');
  const v = /^705 Old Order \(Ashenvale\): ([\d,]+) xp\/min with the rides, bar [\d,]+ \(75% of the plan's rate\); left group G1$/.exec(out.verdicts[0]);
  assert.ok(v, JSON.stringify(out.verdicts));
  assert.ok(Number(v[1].replace(',', '')) > Number(m[2]), out.verdicts[0]);
  assert.equal(out.rGroups, false);
  assert.deepEqual(out.marks, [false, false]);
  assert.match(out.notGrouped[0], /^o705 Old Order: left G1, worth too little for the way/);
});

test('the last plan took the pair whole (made before the share test): the next keeps Near Beasts and drops Far Errand, by the bar the last plan\'s quests keep their place by', () => {
  const out = json(FAR_XP + HOOK + `
    ns.Route.RELOCATE_MOVES = 0 -- (the order before Route.Relocate: route-together.test.js)
    local shares = ns.Route.GroupShares
    NO_SHARE_TEST()
    local r = PLAN(true)
    local a = { first = QIDS(r) }
    ns.Route.GroupShares = shares
    r = PLAN(true)
    local d = ns.Route:Diagnostics()
    a.second, a.changed, a.groups = QIDS(r), ns.Route.ChangedText(r) or false, d.groups or false
    RESULT = ns.Json.Encode(a)`, {}, WORLD + NEAR + FAR);
  assert.deepEqual(out.first, [701, 702]);
  assert.deepEqual(out.second, [701]);
  assert.equal(out.changed, 'Changed since the last plan: dropped Far Errand (worth too little for the way).');
  // (The bar: FILL_SHARE less KEEP_MARGIN, 0.5625, of the pair's worth, about 581.)
  assert.match(out.groups[0], /^G1: quests 701 \(702 left out of the group: 1000 xp for \d+\.\d min, \d+ xp\/min, bar 32\d\)$/);
});
