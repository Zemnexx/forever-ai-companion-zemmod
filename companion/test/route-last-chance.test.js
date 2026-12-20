// Last chance (Route.LAST_CHANCE_LEVELS, the owner's rule of 2026-12-20): a
// quest that keeps its value can wait, the best first; one about to lose it
// (green, grey, past its highest level, or worth less than killing creatures
// a level up) only has to beat grinding, when its trip is paid. Level 53 at
// (50, 50) in Ashenvale, the floor on (about 431 XP/min, 437.5 at 54). Each
// zone map is 4000 yd across: one map unit is 40 yd.
import test from 'node:test';
import assert from 'node:assert/strict';
import { runLua } from './helpers.js';
import { buildRouteSystem, buildRouteMessage } from '../src/route.js';
import { BOOT, ROUTE_FILES, ROUTE_PRELUDE } from './route-game.js';

// Route.Select on stops made by hand: QS(list, id, map, x, y, level, xp,
// minutes of work, to pick up) adds a quest's pick-up (to pick up), objective
// and hand-in, all at one place. SEL(build, { min, horizon, off }) plans
// them from the character with the later values of Route:LastChanceData
// (off: without them, as before the rule) and returns the quests kept, the
// minutes, the marks (q = why@level) and info.lastChance.
const SEL = `
  LEVEL = 53
  local P = ns.Route.Place
  local here = P(1440, 50, 50)
  function QS(list, id, map, x, y, lvl, xp, minutes, pick)
    local function mk(kind, pre, m)
      local s = P(map, x, y)
      s.id, s.kind, s.q, s.title, s.lvl, s.rel, s.xp, s.minutes = pre .. id, kind, id, "Q" .. id, lvl, lvl - 53, xp, m
      list[#list + 1] = s
      return s
    end
    if pick then mk("pickup", "p", 0.5) end
    mk("objective", "o", minutes)
    mk("turnin", "t", 0.5).afterObjective = true
  end
  local function ids(kept)
    local out, seen = {}, {}
    for _, s in ipairs(kept) do if not seen[s.q] then seen[s.q] = true; out[#out + 1] = s.q end end
    table.sort(out)
    return out
  end
  function SEL(build, o)
    local list = {}
    build(list)
    o = o or {}
    local opts = { level = 53, floor = ns.Route.Floor(53, 1, 0), minMinutes = o.min or 10, horizon = o.horizon or 180 }
    if not o.off then opts.lastChance = ns.Route:LastChanceData(list, 53, 1) end
    local kept, _, info = ns.Route.Select(list, here, opts)
    local marks = {}
    for _, s in ipairs(kept) do if s.lastChance then marks[tostring(s.q)] = s.lastChance.why .. "@" .. s.lastChance.at end end
    return { q = ids(kept), minutes = info.minutes, marks = marks, lc = info.lastChance or false }
  end
  -- A plan in Ashenvale past its least (10 min here): two quests of 20,000
  -- by the character, about 1,800 XP/min, so FILL_SHARE's bar is about 1,350.
  function HUB(list)
    QS(list, 1, 1440, 51, 50, 53, 20000, 10, true)
    QS(list, 2, 1440, 52, 50, 53, 20000, 10, true)
  end
`;
const sel = (script, globals = {}) => JSON.parse(runLua(BOOT + 'FLOOR_ON()\n' + SEL + script, globals, ROUTE_FILES, ROUTE_PRELUDE));

// Quest 9 to pick up 800 yd east, 6,000 XP for 6 minutes of work: about 660
// XP/min, between the floor x 1.1 (474) and 75% of the plan's (about 1,350).
const NEAR = (lvl, map = 1440, x = 70, xp = 6000) => `function(list) HUB(list); QS(list, 9, ${map}, ${x}, 50, ${lvl}, ${xp}, 6, true) end`;

test('a pick-up 4 below in a zone the plan visits, worth the floor but not 75% of the plan: left out before, taken now as last chance (green from 54)', () => {
  const out = sel(`
    local w = ${NEAR(49)}
    local on, off = SEL(w), SEL(w, { off = true })
    RESULT = ns.Json.Encode({ on = on, off = off, datos = ns.Route.LastChanceText({ lastChance = on.lc }) })`);
  assert.deepEqual(out.off.q, [1, 2], 'the old bar leaves it out');
  assert.deepEqual(out.on.q, [1, 2, 9]);
  assert.deepEqual(out.on.marks, { 9: 'green@54' });
  assert.deepEqual(out.on.lc.taken, [{ q: 9, why: 'green' }]);
  assert.deepEqual(out.on.lc.left, []);
  assert.equal(out.on.lc.level, 54);
  assert.equal(out.datos, 'level 54, floor 430.6 xp/min now, 437.5 then; taken: 9 green; left: none');
});

test('the same quest 2 below keeps its value a level up: still left out, nothing marked', () => {
  const out = sel(`RESULT = ns.Json.Encode(SEL(${NEAR(51)}))`);
  assert.deepEqual(out.q, [1, 2]);
  assert.deepEqual(out.marks, []);
  assert.deepEqual(out.lc.taken, []);
  assert.deepEqual(out.lc.left, [], 'not last chance: not listed as left to expire');
});

test('the same quest alone in a zone the plan doesn\'t visit: its bar stays (no far one-offs), it is left to expire, named in English and Spanish', () => {
  const run = (locale) => sel(`
    local r = SEL(${NEAR(49, 1442, 50, 16000)})
    RESULT = ns.Json.Encode({ r = r, text = ns.Route:ExcludedText({ lastChance = r.lc }) or false, datos = ns.Route.LastChanceText({ lastChance = r.lc }) })`,
  { LOCALE: locale });
  const en = run('enUS');
  assert.deepEqual(en.r.q, [1, 2]);
  assert.deepEqual(en.r.marks, []);
  assert.equal(en.r.lc.left.length, 1);
  const left = en.r.lc.left[0];
  assert.equal(left.q, 9);
  assert.equal(left.why, 'green');
  assert.equal(left.xp, 16000);
  assert.ok(left.ratio >= 474 && left.ratio < left.bar, JSON.stringify(left));
  assert.equal(en.text, 'Left to expire at 54: 1 quest, about 16,000 XP (Q9 in Stonetalon Mountains).');
  assert.match(en.datos, /^level 54, floor 430\.6 xp\/min now, 437\.5 then; taken: none; left: 9 green \d+(\.\d)? xp\/min \(bar \d+(\.\d)?\)$/);
  const es = run('esES');
  assert.equal(es.text, 'Pierden su valor al nivel 54: 1 misión, unos 16.000 PX (Q9 en Stonetalon Mountains).');
});

test('a last-chance batch elsewhere that beats the floor with its travel is taken; the same batch 2 levels higher (keeps its value) is not', () => {
  const batch = (lvl) => `function(list)
    HUB(list)
    QS(list, 9, 1442, 50, 50, ${lvl}, 16000, 6, true)
    QS(list, 10, 1442, 51, 50, ${lvl}, 16000, 6, true)
  end`;
  const out = sel(`RESULT = ns.Json.Encode({ low = SEL(${batch(49)}), off = SEL(${batch(49)}, { off = true }), high = SEL(${batch(51)}) })`);
  assert.deepEqual(out.off.q, [1, 2], 'before: under 75% of the plan\'s');
  assert.deepEqual(out.low.q, [1, 2, 9, 10]);
  assert.deepEqual(out.low.marks, { 9: 'green@54', 10: 'green@54' });
  assert.deepEqual(out.high.q, [1, 2]);
  assert.deepEqual(out.high.marks, []);
});

test('room for one of two hubs within 25%: the one about to expire goes first', () => {
  // Hub A (level 53, Stonetalon) about 1,010 XP/min; hub B (level 49, the
  // Barrens) about 800: 79% of A, out of LEVEL_PREFER's 15%. 45 minutes hold one.
  const two = `function(list)
    QS(list, 21, 1442, 50, 50, 53, 16000, 6, true)
    QS(list, 22, 1442, 51, 50, 53, 16000, 6, true)
    QS(list, 31, 1413, 50, 50, 49, 15000, 6, true)
    QS(list, 32, 1413, 51, 50, 49, 15000, 6, true)
  end`;
  const out = sel(`RESULT = ns.Json.Encode({ on = SEL(${two}, { horizon = 45 }), off = SEL(${two}, { horizon = 45, off = true }) })`);
  assert.deepEqual(out.off.q, [21, 22], 'before: the best per minute');
  assert.deepEqual(out.on.q, [31, 32]);
  assert.deepEqual(out.on.marks, { 31: 'green@54', 32: 'green@54' });
  assert.deepEqual(out.on.lc.left, [], 'hub A keeps its value: not left to expire');
});

test('a quest in the log whose reward is cut a level up (past the trivial range) under the floor then: last chance, "low"', () => {
  // Level 45 at 53 (trivial range 8): its full reward; at 54, 80%. 5,000
  // over about 10 minutes: about 505 XP/min now, 404 then (the floor 437.5).
  const out = sel(`
    LOG[#LOG + 1] = { id = 9, title = "Q9", level = 45 }
    local w = function(list) HUB(list); QS(list, 9, 1440, 60, 50, 45, 5000, 8.5, false) end
    RESULT = ns.Json.Encode({ on = SEL(w), off = SEL(w, { off = true }) })`);
  assert.deepEqual(out.off.q, [1, 2]);
  assert.deepEqual(out.on.q, [1, 2, 9]);
  assert.deepEqual(out.on.marks, { 9: 'low@54' });
});

test('under the plan\'s least nothing changes: the same plans with the rule on and off', () => {
  const out = sel(`
    local a = {}
    for _, w in ipairs({ ${NEAR(49)}, ${NEAR(49, 1442, 50, 16000)}, function(list) HUB(list); QS(list, 9, 1442, 50, 50, 49, 16000, 6, true); QS(list, 10, 1442, 51, 50, 49, 16000, 6, true) end }) do
      local on, off = SEL(w, { min = 180 }), SEL(w, { min = 180, off = true })
      a[#a + 1] = { on = on.q, off = off.q, mOn = on.minutes, mOff = off.minutes }
    end
    RESULT = ns.Json.Encode(a)`);
  for (const e of out) {
    assert.deepEqual(e.on, e.off);
    assert.equal(e.mOn, e.mOff);
  }
});

test('greens planned down to 5 below: the 4-below pick-up does not leave the pool a level up, it is judged on its value alone (left out)', () => {
  const out = sel(`
    ns.Route:SetOption("greenBelow", 5)
    local data = ns.Route:LastChanceData((function() local l = {}; (${NEAR(49)})(l); return l end)(), 53, 1)
    RESULT = ns.Json.Encode({ r = SEL(${NEAR(49)}), why = data.q[9].why or false })`);
  assert.equal(out.why, false);
  assert.deepEqual(out.r.q, [1, 2]);
  assert.deepEqual(out.r.marks, []);
});

test('at the level cap, or one below it, and with the rule off: no later values, nothing marked, the plans as before', () => {
  const out = sel(`
    local a = { caps = {} }
    local function list() local l = {}; (${NEAR(49)})(l); return l end
    for _, max in ipairs({ 53, 54 }) do
      GetMaxPlayerLevel = function() return max end
      local data = ns.Route:LastChanceData(list(), 53, 1)
      local r = SEL(${NEAR(49)})
      a.caps[#a.caps + 1] = { data = data or false, q = r.q, marks = r.marks, lc = r.lc }
    end
    GetMaxPlayerLevel = function() return 60 end
    a.level = ns.Route.LastChanceLevel(53)
    ns.Route.LAST_CHANCE_LEVELS = 0
    a.off = ns.Route.LastChanceLevel(53) or false
    a.unknown = ns.Route.LastChanceLevel(nil) or false
    RESULT = ns.Json.Encode(a)`);
  assert.equal(out.caps.length, 2);
  for (const e of out.caps) {
    assert.equal(e.data, false);
    assert.deepEqual(e.q, [1, 2]);
    assert.deepEqual(e.marks, []);
    assert.equal(e.lc, false);
  }
  assert.equal(out.level, 54);
  assert.equal(out.off, false);
  assert.equal(out.unknown, false);
});

test('the looks on the way (Route.PlanBar): past the least, a last-chance quest whose trip is paid needs only the floor x 1.1; under it, as before', () => {
  const out = sel(`
    local r = { floor = 400, minutes = 60, xp = 60000, minMinutes = 45 }
    local short = { floor = 400, minutes = 20, xp = 20000, minMinutes = 45 }
    local B = ns.Route.PlanBar
    RESULT = ns.Json.Encode({ plain = B(r, { detour = 1 }), last = B(r, { detour = 1, last = true }),
      shortPlain = B(short, { detour = 1 }), shortLast = B(short, { detour = 1, last = true }),
      farShort = B(short, { detour = 10, last = true }) == math.huge })`);
  assert.equal(out.plain, 750);
  assert.equal(out.last, 440);
  assert.equal(out.shortLast, out.shortPlain);
  assert.equal(out.farShort, true, 'a lone quest far away under the least: none passes');
});

// A plan made in the game's stand-in: three quests to pick up by the
// character (level 53) and one of level 49 about 1,700 yd north-east; the
// plan's least at 10 minutes.
const WORLD = `
  for k in pairs(QUESTS) do QUESTS[k] = nil end
  LOG, COMPLETE, NEXT_WAYPOINT, UIMAP, ONMAP, OBJECTIVES = {}, {}, {}, {}, {}, {}
  LEVEL = 53
  MAP, POS, ZONE, SUBZONE = 1440, { 0.5, 0.5 }, "Ashenvale", ""
  ns.Route.Speed = function() return 11, 75 end
  GetQuestLogRewardXP = function() return nil end
  local function offer(id, name, map, x, y, level)
    local area = AREA_OF[map]
    NPCS[40000 + id] = { name = "Giver " .. id, friendlyToFaction = "H", spawns = { [area] = { { x, y } } } }
    NPCS[50000 + id] = { name = "Beast " .. id, spawns = { [area] = { { x + 3, y }, { x + 4, y } } } }
    QUESTS[id] = QUEST_ROW(name, area, level, 40000 + id, { objectives = { { { 50000 + id } } }, finishedBy = { { 40000 + id } } })
  end
  for i = 2, 4 do offer(100 + i, "Hub " .. i, 1440, 50 + i * 0.5, 50, 53) end
  offer(109, "Old Camp", 1440, 80, 20, 49)
  function QIDS(r)
    local out, seen = {}, {}
    for _, st in ipairs(r.steps) do
      local s = st.stop and r.stops[st.stop]
      if s and not seen[s.q] then seen[s.q] = true; out[#out + 1] = s.q end
    end
    return out
  end
`;

test('a plan: the last-chance quest is taken, its step says why, /ia datos has the line, and the AI request carries the flag; the instructions say to keep it', () => {
  const run = (locale) => JSON.parse(runLua(WORLD + BOOT + 'FLOOR_ON()\n' + `
    ns.Route.PLAN_MIN_MINUTES = 10
    local a = {}
    for _, n in ipairs({ 0, 1 }) do
      ns.Route.LAST_CHANCE_LEVELS = n
      local r = PLAN(true)
      local d = ns.Route:Diagnostics()
      local at
      for i, st in ipairs(r.steps) do if st.stop == "p109" then at = i end end
      local payload = ns.Route:Payload(r)
      local flags = {}
      for _, s in ipairs(payload.stops) do if s.lastChance then flags[#flags + 1] = s.id end end
      table.sort(flags)
      a[#a + 1] = { q = QIDS(r), datos = d.lastChance or false, details = at and ns.Route:DetailsText(at) or false, flags = flags,
        mark = r.stops.p109 and r.stops.p109.lastChance or false, payload = n == 1 and payload or nil }
    end
    RESULT = ns.Json.Encode(a)`, { LOCALE: locale }, ROUTE_FILES, ROUTE_PRELUDE));
  const [off, on] = run('enUS');
  assert.deepEqual(off.q, [102, 103, 104], 'the rule off: out');
  assert.equal(off.datos, false);
  assert.deepEqual(off.flags, []);
  assert.deepEqual(on.q, [102, 103, 104, 109]);
  assert.deepEqual(on.mark, { why: 'green', at: 54 });
  assert.equal(on.datos, 'level 54, floor 430.6 xp/min now, 437.5 then; taken: 109 green; left: none');
  assert.ok(on.details.includes('\nLast level for this quest: from 54 it is green, and the route only picks it up on the way.\n'), on.details);
  assert.deepEqual(on.flags, ['o109', 'p109', 't109']);
  const msg = buildRouteMessage(on.payload);
  assert.ok(msg.includes('"lastChance":true'), 'sent to the AI');
  const sys = buildRouteSystem('en');
  assert.match(sys, /A stop with "lastChance": true is a quest that loses its value at the character's next level \(it turns green or grey, the game stops offering it, or it gives less than killing creatures\): keep it in the order, before the character levels\./);
  const es = run('esES')[1];
  assert.ok(es.details.includes('\nÚltimo nivel para esta misión: desde el 54 es verde, y la ruta solo la recoge de camino.\n'), es.details);
});

test('the step lines for each reason, in English and Spanish', () => {
  const run = (locale) => sel(`
    local out = {}
    for _, why in ipairs({ "green", "grey", "maxLevel", "low", "levelCap" }) do
      out[#out + 1] = ns.Route.LastChanceLine({ lastChance = { why = why, at = 57 } })
    end
    out[#out + 1] = ns.Route.LastChanceLine({}) or false
    RESULT = ns.Json.Encode(out)`, { LOCALE: locale });
  assert.deepEqual(run('enUS'), [
    'Last level for this quest: from 57 it is green, and the route only picks it up on the way.',
    'Last level for this quest: from 57 it is grey, and grey quests are off.',
    'Last level for this quest: from 57 the game no longer offers it.',
    'Last level worth doing: from 57 it gives less than killing mobs.',
    'Last level for this quest: from 57 the route leaves it out.',
    false,
  ]);
  assert.deepEqual(run('esES'), [
    'Último nivel para esta misión: desde el 57 es verde, y la ruta solo la recoge de camino.',
    'Último nivel para esta misión: desde el 57 es gris, y las misiones grises están desactivadas.',
    'Último nivel para esta misión: desde el 57 el juego ya no la ofrece.',
    'Último nivel en que vale la pena: desde el 57 da menos que matar criaturas.',
    'Último nivel para esta misión: desde el 57 la ruta la deja fuera.',
    false,
  ]);
});

test('left to expire: the count, the experience and three titles with their zones at most', () => {
  const out = sel(`
    local left = {}
    for i = 1, 4 do left[i] = { q = i, xp = 3000 + i, title = "T" .. i, zone = "Feralas" } end
    left[2].zone = nil
    RESULT = ns.Json.Encode({ many = ns.Route.LastChanceLeftText({ lastChance = { level = 57, left = left } }),
      none = ns.Route.LastChanceLeftText({ lastChance = { level = 57, left = {} } }) or false })`);
  assert.equal(out.many, 'Left to expire at 57: 4 quests, about 12,010 XP (T1 in Feralas, T2, T3 in Feralas, ...).');
  assert.equal(out.none, false);
});

test('a group last chance as a whole: each quest by itself, one that keeps its value against the bar without the rule (it leaves the group)', () => {
  // Quests 9 (level 49: green from 54) and 10 (level 51) share their work
  // 800 yd east. Together last chance (half of it is worth nothing a level
  // up); quest 10 alone is not, and its share is under 75% of the plan's.
  const out = sel(`
    local function w(list)
      HUB(list)
      QS(list, 9, 1440, 70, 50, 49, 6000, 6, true)
      QS(list, 10, 1440, 70, 50, 51, 6000, 6, true)
      for _, s in ipairs(list) do if s.q == 9 or s.q == 10 then s.group = "G1" end end
    end
    local list = {}
    w(list)
    local opts = { level = 53, floor = ns.Route.Floor(53, 1, 0), minMinutes = 10, horizon = 180, lastChance = ns.Route:LastChanceData(list, 53, 1) }
    local kept, _, info = ns.Route.Select(list, ns.Route.Place(1440, 50, 50), opts)
    local q, seen, left = {}, {}, {}
    for _, s in ipairs(kept) do if not seen[s.q] then seen[s.q] = true; q[#q + 1] = s.q end end
    table.sort(q)
    for k, v in pairs(info.groupLeft or {}) do left[#left + 1] = { q = k, ratio = v.ratio, bar = v.bar } end
    RESULT = ns.Json.Encode({ q = q, left = left, off = SEL(w, { off = true }).q })`);
  assert.deepEqual(out.off, [1, 2]);
  assert.deepEqual(out.q, [1, 2, 9]);
  assert.equal(out.left.length, 1);
  assert.equal(out.left[0].q, 10);
  assert.ok(out.left[0].bar > 1300 && out.left[0].ratio < out.left[0].bar, JSON.stringify(out.left));
});

test('a quest a look found (Route:LookedLast): last chance as a plan weighs it, by its own later value', () => {
  const out = sel(`
    local r = { floor = 430.6, minutes = 60, xp = 60000, minMinutes = 45, calib = { work = 1 }, lastChance = { level = 54, floor = 437.5 } }
    local function look(lvl, ratio, added)
      local list = {}
      QS(list, 9, 1440, 70, 50, lvl, 6000, 6, true)
      local yes, why = ns.Route:LookedLast(r, list, ratio, added, 53, nil)
      return { yes = yes, why = why or false }
    end
    RESULT = ns.Json.Encode({ green = look(49, 600, 10), keeps = look(51, 600, 10), under = look(49, 450, 10),
      off = ns.Route:LookedLast({ floor = 430.6, minutes = 60 }, {}, 600, 10, 53) })`);
  assert.deepEqual(out.green, { yes: true, why: 'green' });
  assert.deepEqual(out.keeps, { yes: false, why: false }, '6,000 over 10 minutes a level up: 600 a minute, over the floor then');
  assert.deepEqual(out.under, { yes: false, why: false }, 'under the floor x 1.1 now: not worth doing now');
  assert.equal(out.off, false, 'a plan made without the rule');
});

// A batch in Stonetalon of quest 9 (level 49: green from 54) and quest 10
// (level 53: keeps its value), 12,000 each: about 750 XP/min together, half
// of it a level up (under the floor then), so the batch is last chance as a
// whole; quest 10 by itself is not.
const MIXED = `function(list)
  HUB(list)
  QS(list, 9, 1442, 50, 50, 49, 12000, 6, true)
  QS(list, 10, 1442, 51, 50, 53, 12000, 6, true)
end`;

test('a last-chance batch with a quest that keeps its value: only the quest last chance itself is marked; the other\'s step has no last-level line', () => {
  const out = sel(`
    local list = {}
    local w = ${MIXED}
    w(list)
    local opts = { level = 53, floor = ns.Route.Floor(53, 1, 0), minMinutes = 10, horizon = 180, lastChance = ns.Route:LastChanceData(list, 53, 1) }
    local kept, _, info = ns.Route.Select(list, ns.Route.Place(1440, 50, 50), opts)
    local lines, q, seen = {}, {}, {}
    for _, s in ipairs(kept) do
      if not seen[s.q] then seen[s.q] = true; q[#q + 1] = s.q end
      lines[s.id] = ns.Route.LastChanceLine(s) or false
    end
    table.sort(q)
    RESULT = ns.Json.Encode({ q = q, lines = lines, taken = info.lastChance.taken, off = SEL(w, { off = true }).q,
      datos = ns.Route.LastChanceText({ lastChance = info.lastChance }) })`);
  assert.deepEqual(out.off, [1, 2]);
  assert.deepEqual(out.q, [1, 2, 9, 10], 'the batch is taken whole');
  assert.equal(out.lines.p9, 'Last level for this quest: from 54 it is green, and the route only picks it up on the way.');
  assert.equal(out.lines.p10, false);
  assert.equal(out.lines.o10, false);
  assert.equal(out.lines.t10, false);
  assert.deepEqual(out.taken, [{ q: 9, why: 'green' }]);
  assert.equal(out.datos, 'level 54, floor 430.6 xp/min now, 437.5 then; taken: 9 green; left: none');
});

test('the same batch left out (no room): left to expire counts only the quest last chance itself, and only its experience', () => {
  const out = sel(`
    local r = SEL(${MIXED}, { horizon = 25 })
    RESULT = ns.Json.Encode({ r = r, text = ns.Route:ExcludedText({ lastChance = r.lc }) or false })`);
  assert.deepEqual(out.r.q, [1, 2]);
  assert.deepEqual(out.r.lc.left.map((e) => e.q), [9]);
  assert.equal(out.text, 'Left to expire at 54: 1 quest, about 12,000 XP (Q9 in Stonetalon Mountains).');
});

test('what is saved with the plan: 20 quests left to expire at most, the most experience first, the true count and experience kept', () => {
  const out = sel(`
    local function w(list)
      HUB(list)
      for i = 1, 24 do QS(list, 100 + i, 1442, 50 + (i % 6) * 0.5, 50 + math.floor(i / 6) * 0.5, 49, 12000 + i * 10, 6, true) end
    end
    local r = SEL(w, { horizon = 25 })
    RESULT = ns.Json.Encode({ lc = r.lc, text = ns.Route:ExcludedText({ lastChance = r.lc }) or false,
      datos = ns.Route.LastChanceText({ lastChance = r.lc }) })`);
  assert.deepEqual(out.lc.taken, []);
  assert.equal(out.lc.leftN, 24);
  assert.equal(out.lc.left.length, 20);
  let all = 0;
  for (let i = 1; i <= 24; i++) all += 12000 + i * 10;
  assert.equal(out.lc.leftXp, all);
  assert.deepEqual(out.lc.left.slice(0, 3).map((e) => e.q), [124, 123, 122], 'the most experience first');
  assert.equal(out.text, `Left to expire at 54: 24 quests, about ${all.toLocaleString('en-US')} XP (Q124 in Stonetalon Mountains, Q123 in Stonetalon Mountains, Q122 in Stonetalon Mountains, ...).`);
  assert.match(out.datos, /, \.\.\. and 4 more$/);
});
