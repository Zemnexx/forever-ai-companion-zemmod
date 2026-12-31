// What the player does after the plan never puts it out of date (Route.lua:
// r.aside, Route:AsideText, Route:AddFinished, Route:LevelText,
// Route:LevelOpens). A quest picked up that the route leaves out is named in
// the plan's notes with the reason; finished anyway, its hand-in joins; one
// abandoned takes only its own steps with it; a level gained is a line in the
// notes, and the quests of the log that were out for their level join. Only a
// plan made before QuestieDB was ready, with re-sorting off, is out of date
// (Route:CheckQuestie: route-questie-late.test.js). What the player does
// while the AI answers: route-learned.test.js.
import test from 'node:test';
import assert from 'node:assert/strict';
import { runLua } from './helpers.js';
import { BOOT, JOBS, ROUTE_FILES, ROUTE_PRELUDE } from './route-game.js';

// SHOWN(): what says "out of date" (the window's orange line, the tracker's
// bottom line, both texts' data, StaleText), the plan's notes, everything the
// tracker writes, and the plan's part of /ia datos.
const SHOWN = `
  function SHOWN()
    ns.UI:Show()
    ns.RouteUI:ShowView()
    ns.RouteUI:Refresh()
    local p, t, tracker = ns.RouteUI.viewParts, ns.RouteUI.trackerParts, {}
    local function texts(list)
      for _, f in pairs(list) do
        if type(f) == "table" and type(rawget(f, "text")) == "string" then tracker[#tracker + 1] = f.text elseif f == t.next then texts(f) end
      end
    end
    texts(t)
    return { stale = { p.stale.text or "", t.status.shown and t.status.text or "", ns.RouteUI:ViewData().stale or false,
      ns.RouteUI:TrackerData().stale or false, ns.Route:StaleText() or false }, notes = p.leftOut.text or "",
      tracker = table.concat(tracker, " / "), diag = ns.Route:Diagnostics().plan }
  end
  function WAIT(seconds) RUN_FRAMES(math.floor(seconds / 0.016) + 1) end
`;
const NOT_STALE = ['', '', false, false, false];

// ASKED: the quests asked to join the route (Route:AddQuest), in order.
// FINISH(id): its work done (the log says complete).
const ASKED = `
  ASKED = {}
  do
    local add = ns.Route.AddQuest
    ns.Route.AddQuest = function(self, r, q) ASKED[#ASKED + 1] = q.id return add(self, r, q) end
  end
  function FINISH(id)
    COMPLETE[id] = true
    FIRE("QUEST_LOG_UPDATE")
  end
`;

const lua = (script, globals = {}, before = '') => runLua(before + BOOT + SHOWN + script, globals, ROUTE_FILES, ROUTE_PRELUDE);
const json = (script, globals, before) => JSON.parse(lua(script, globals, before));

test('re-sorting on, a grey quest picked up: named in the plan\'s notes with the reason, nothing out of date, the steps as they were; a new plan starts with none', () => {
  const out = json(`
    local r = PLAN(true)
    local a = { before = KINDS(r) }
    ACCEPT(107, "Grey Errand", 12)
    a.after, a.shown = KINDS(r), SHOWN()
    a.next = ns.Route:AsideText(PLAN(true)) or false
    RESULT = ns.Json.Encode(a)`);
  assert.deepEqual(out.shown.stale, NOT_STALE);
  assert.equal(out.shown.notes.split('\n')[0], 'You picked up Grey Errand, a grey quest. The route leaves grey quests out: turn on "Grey quests" in the route\'s options '
    + 'and plan again to include it.');
  assert.doesNotMatch(out.shown.tracker, /Grey Errand|out of date/);
  assert.deepEqual([out.shown.diag.stale, out.shown.diag.aside], [undefined, ['107 Grey Errand: grey']]);
  assert.match(out.before, /^turnin:t6571,.*objective:o850,turnin:t850/);
  assert.equal(out.after, out.before);
  assert.equal(out.next, false);
});

test('several left out: the newest first, three named, then how many more; one that left the log is not named; ten are kept; with none the log is not read', () => {
  const out = json(`
    local r = PLAN(true)
    local reads, log = 0, ns.Route.Log
    ns.Route.Log = function() reads = reads + 1 return log() end
    local a = { none = { ns.Route:AsideText(r) or false, reads } }
    ns.Route.Log = log
    local function grey(i) ACCEPT(2000 + i, "Grey " .. i, 12) end
    for i = 1, 5 do grey(i) end
    a.five = ns.Route:AsideText(r)
    -- Abandoned: the newest and the oldest.
    ABANDON(2005)
    ABANDON(2001)
    WAIT(3)
    a.three, a.diag = ns.Route:AsideText(r), ns.Route:Diagnostics().plan.aside
    -- Picked up again: the newest now, and once in the list.
    grey(1)
    a.again = ns.Route:AsideText(r)
    for i = 6, 14 do grey(i) end
    a.kept = { #r.aside, r.aside[1].title, r.aside[10].title }
    for i = 1, 14 do ABANDON(2000 + i) end
    WAIT(3)
    a.gone = { ns.Route:AsideText(r) or false, ns.Route:Diagnostics().plan.aside or false }
    RESULT = ns.Json.Encode(a)`);
  const names = (text) => text.split('\n').map((line) => (line.match(/^You picked up (Grey \d+), a grey quest\./) || [])[1] || line);
  assert.deepEqual(out.none, [false, 0]);
  assert.deepEqual(names(out.five), ['Grey 5', 'Grey 4', 'Grey 3', 'And 2 more you picked up that the route leaves out.']);
  assert.deepEqual(names(out.three), ['Grey 4', 'Grey 3', 'Grey 2']);
  assert.deepEqual(out.diag, ['2004 Grey 4: grey', '2003 Grey 3: grey', '2002 Grey 2: grey']);
  assert.deepEqual(names(out.again), ['Grey 1', 'Grey 4', 'Grey 3', 'And 1 more you picked up that the route leaves out.']);
  assert.deepEqual(out.kept, [10, 'Grey 1', 'Grey 14']);
  assert.deepEqual(out.gone, [false, false]);
});

test('a quest that goes where the route doesn\'t: the note names the zone, of its work or of its hand-in once complete; a class\'s header in the log is none', () => {
  const run = (locale) => json(`
    local r = PLAN(true)
    local a = {}
    ADD_QUEST(778, "Arathi Errand", 1417, 0.5, 0.5)
    FIRE("QUEST_LOG_UPDATE")
    a.work = ns.Route:AsideText(r)
    r.aside = nil
    -- Complete on accepting, its ender in Desolace.
    QUESTS[779] = QUEST_ROW("Desolace Letter", 331, 25, 900, { finishedBy = { { 9779 } } })
    NPCS[9779] = { name = "Far Ender", friendlyToFaction = "H", spawns = { [405] = { { 50, 50 } } } }
    COMPLETE[779] = true
    ACCEPT(779, "Desolace Letter")
    a.handIn = ns.Route:AsideText(r)
    -- Complete, its ender known to nobody, under a class's header.
    COMPLETE[780] = true
    LOG[#LOG + 1] = { header = "Paladin" }
    ACCEPT(780, "Class Letter")
    a.header, a.diag = ns.Route:AsideText(r), ns.Route:Diagnostics().plan.aside
    a.stops = { r.stops.o778 ~= nil, r.stops.t779 ~= nil, r.stops.t780 ~= nil }
    RESULT = ns.Json.Encode(a)`, { LOCALE: locale });
  const en = run('enUS');
  assert.deepEqual(en.stops, [false, false, false]);
  assert.equal(en.work, 'You picked up Arathi Errand, which goes to Arathi Highlands: this route doesn\'t. A new plan weighs it.');
  assert.equal(en.handIn, 'You picked up Desolace Letter, which goes to Desolace: this route doesn\'t. A new plan weighs it.');
  assert.equal(en.header, `You picked up Class Letter: where it goes isn't known yet. It joins the route once the game shows it.\n${en.handIn}`);
  assert.deepEqual(en.diag, ['780 Class Letter: none', '779 Desolace Letter: elsewhere']);
  const es = run('esES');
  assert.equal(es.work, 'Recogiste Arathi Errand, que lleva a Arathi Highlands: esta ruta no pasa por allí. Un plan nuevo la valora.');
  assert.match(es.header, /^Recogiste Class Letter: aún no se sabe adónde lleva\. Se une a la ruta en cuanto el juego lo muestre\.\n/);
});

test('picked up with no place from the game yet, then placed where the route doesn\'t go: the note names the zone from then on, in its place', () => {
  const out = json(`
    local r = PLAN(true)
    ACCEPT(781, "Late Hunt")
    ACCEPT(107, "Grey Errand", 12)
    local a = { ns.Route:AsideText(r) }
    UIMAP[781] = 1443
    ONMAP[1443] = { { questID = 781, x = 0.5, y = 0.5 } }
    WAIT(6)
    a[2] = ns.Route:AsideText(r)
    RESULT = ns.Json.Encode({ notes = a, waiting = ns.Route:Diagnostics().waitingForPlace or false, joined = r.stops.o781 ~= nil })`);
  assert.deepEqual(out.notes.map((text) => text.split('\n').slice(1)), [
    ['You picked up Late Hunt: where it goes isn\'t known yet. It joins the route once the game shows it.'],
    ['You picked up Late Hunt, which goes to Desolace: this route doesn\'t. A new plan weighs it.']]);
  assert.deepEqual([out.waiting, out.joined], [false, false]);
});

// Level 21 in the middle of the Barrens, the level limit at +2: ten jobs in a
// row fill the plan. In the log: Three Above (level 24), its work 480 yd
// north of them, so not on the way; and Not Worth It (level 21), one kill in
// the far corner for 40 experience.
const LEVELS = `${JOBS}${ASKED}
  LEVEL = 21
  for i = 1, 10 do JOB(i, "Job " .. i, { 40 + i * 1.5, 50 }, { 40 + i * 1.5, 53 }, 1500, { level = 21, count = 12 }) end
  JOB(31, "Three Above", { 50, 40 }, { 50, 38 }, 1500, { level = 24 })
  JOB(32, "Not Worth It", { 90, 90 }, { 95, 95 }, 40, { level = 21, count = 1 })
  IN_LOG(31)
  IN_LOG(32)
  -- The game's order at a new level: the event first, UnitLevel a moment later.
  function DING(level)
    FIRE("PLAYER_LEVEL_UP", level)
    LEVEL = level
  end
`;

test('a level gained: nothing out of date, a line in the notes and none on the tracker; a quest of the log that was above the limit joins, out of combat, once a level; one the plan left out as not worth it is not asked', () => {
  const out = json(`
    local r = PLAN(true)
    local a = { plan = { r.stops.o31 ~= nil, r.stops.o32 ~= nil, r.level }, why = { ns.Route:RouteReason(r, 31, 0), ns.Route:RouteReason(r, 32, 0) },
      notes = SHOWN().notes }
    local fight = true
    InCombatLockdown = function() return fight end
    FIRE("PLAYER_LEVEL_UP", 22)
    WAIT(6)
    a.early = #ASKED
    LEVEL = 22
    WAIT(6)
    a.combat, a.shown = #ASKED, SHOWN()
    fight = false
    WAIT(6)
    a.asked, a.joined = ASKED, { r.stops.o31 ~= nil, r.stops.t31 ~= nil, r.stops.o32 ~= nil }
    a.trigger, a.added, a.line = r.resorted and r.resorted.trigger or false, r.added or false, LINE(r)
    local at = r.resorted and r.resorted.at
    WAIT(12)
    a.once = r.resorted ~= nil and r.resorted.at == at
    a.after = SHOWN()
    RESULT = ns.Json.Encode(a)`, {}, LEVELS);
  assert.deepEqual(out.plan, [false, false, 21]);
  assert.match(out.why[0], /^above your level limit \(\+3, limit \+2\)/);
  assert.match(out.why[1], /xp\/min with the rides, bar \d+/);
  assert.doesNotMatch(out.notes, /You reached level/);
  assert.deepEqual([out.early, out.combat], [0, 0], 'not on the event, nor in combat');
  const line = 'You reached level 22 since this plan was made: a new plan weighs the quests it opened.';
  for (const shown of [out.shown, out.after]) {
    assert.deepEqual(shown.stale, NOT_STALE);
    assert.equal(shown.notes.split('\n')[0], line);
    assert.doesNotMatch(shown.tracker, /level 22|out of date/);
    assert.equal(shown.diag.stale, undefined);
  }
  assert.deepEqual(out.joined, [true, true, false]);
  assert.deepEqual(out.asked, [31], 'only the one above the limit, and once');
  assert.deepEqual([out.trigger, out.added], ['picked up', ['Three Above']]);
  assert.match(out.line, /(^| )o31 t31( |$)/, 'in the order, its work then its hand-in');
  assert.equal(out.once, true);
  assert.match(out.after.notes, /\nAdded on the way: Three Above\./);
});

test('what was above the limit when the plan was made goes by the plan\'s own limit, though the option was raised since', () => {
  const out = json(`
    local r = PLAN(true)
    ns.Route:SetOption("levelCap", 3)
    DING(22)
    WAIT(6)
    RESULT = ns.Json.Encode({ joined = r.stops.o31 ~= nil, asked = ASKED })`, {}, LEVELS);
  assert.deepEqual([out.joined, out.asked], [true, [31]]);
});

test('set aside for its level: asked again once at each level, the note says in its place why it stays out for now; with no place from the game it waits for one and joins', () => {
  const out = json(`
    local r = PLAN(true)
    -- Five above: too far for any way. One goes to Stonetalon, which the route doesn't; one the game has no place for yet. Then a grey one.
    ADD_QUEST(41, "Stonetalon Hunt", 1442, 0.5, 0.5, false, 26)
    FIRE("QUEST_LOG_UPDATE")
    ACCEPT(42, "Somewhere", 26)
    ACCEPT(43, "Grey Errand", 5)
    local a = {}
    local function note()
      local d = ns.Route:Diagnostics()
      a[#a + 1] = { text = ns.Route:AsideText(r) or "", diag = d.plan.aside, waiting = d.waitingForPlace or false, asked = ASKED }
      ASKED = {}
    end
    note()
    DING(22)
    WAIT(12)
    note()
    DING(24)
    WAIT(12)
    note()
    UIMAP[42] = 1413
    ONMAP[1413] = { { questID = 42, x = 0.55, y = 0.6 } }
    WAIT(6)
    note()
    RESULT = ns.Json.Encode({ a = a, joined = r.stops.o42 ~= nil })`, {}, LEVELS);
  const cap = (name) => `You picked up ${name}, above the "Hardest quests in the route" limit. Raise the limit and plan again to include it now.`;
  const elsewhere = 'You picked up Stonetalon Hunt, which goes to Stonetalon Mountains: this route doesn\'t. A new plan weighs it.';
  const notes = out.a.map((x) => {
    const [first, ...rest] = x.text.split('\n');
    assert.match(first, /^You picked up Grey Errand, a grey quest\./, 'the newest stays first');
    return rest;
  });
  assert.deepEqual(notes, [[cap('Somewhere'), cap('Stonetalon Hunt')], [cap('Somewhere'), elsewhere],
    ['You picked up Somewhere: where it goes isn\'t known yet. It joins the route once the game shows it.', elsewhere], [elsewhere]]);
  assert.deepEqual(out.a.map((x) => x.diag.slice(1)), [['42 Somewhere: levelCap', '41 Stonetalon Hunt: levelCap'],
    ['42 Somewhere: above', '41 Stonetalon Hunt: elsewhere'], ['42 Somewhere: none', '41 Stonetalon Hunt: elsewhere'], ['41 Stonetalon Hunt: elsewhere']]);
  assert.deepEqual(out.a.map((x) => x.asked), [[41, 42, 43], [31, 41, 42], [41, 42], [42]]);
  assert.deepEqual(out.a.map((x) => x.waiting), [false, false, '42 Somewhere', false]);
  assert.equal(out.joined, true);
});

test('re-sorting off: a quest abandoned loses its steps and nothing is out of date; a level gained is only the line, and a quest within the limit by then no longer needs it raised', () => {
  const out = json(`
    ns.Route:SetOption("resort", false)
    local r = PLAN(true)
    ABANDON(850)
    WAIT(3)
    local a = { gone = KINDS(r), shown = SHOWN() }
    ACCEPT(890, "Three Above", 28)
    a.above = ns.Route:AsideText(r)
    LEVEL = 26
    FIRE("PLAYER_LEVEL_UP", 26)
    WAIT(6)
    a.within, a.level = ns.Route:AsideText(r), SHOWN()
    a.same = r.resorted == nil and KINDS(r) == a.gone
    RESULT = ns.Json.Encode(a)`);
  assert.match(out.gone, /objective:o850=gone,turnin:t850=gone/);
  assert.deepEqual(out.shown.stale, NOT_STALE);
  assert.doesNotMatch(out.shown.notes, /You picked up|Kolkar/);
  assert.match(out.above, /^You picked up Three Above, above the "Hardest quests in the route" limit\./);
  assert.equal(out.within, 'You picked up Three Above, which is not in this route. A new plan weighs it.');
  assert.deepEqual(out.level.stale, NOT_STALE);
  assert.equal(out.level.notes.split('\n')[1], 'You reached level 26 since this plan was made: a new plan weighs the quests it opened.');
  assert.equal(out.same, true);
});

test('a plan saved by an older version with a mark for a quest or a level: nothing shown; one made before QuestieDB was ready is still out of date, in the window and on the tracker', () => {
  const out = json(`
    local r = PLAN(true)
    local a = {}
    for i, mark in ipairs({ { why = "level", detail = 26, at = 0 }, { why = "accepted", detail = "Grey Errand", reason = "grey", qlevel = 12, at = 0 },
      { why = "abandoned", detail = "Kolkar Leaders", at = 0 } }) do
      r.stale = mark
      a[i] = SHOWN()
    end
    -- (The new mark takes the old one's place.)
    ns.Route:MarkStale(r, "questie")
    a[4] = SHOWN()
    RESULT = ns.Json.Encode(a)`);
  for (const shown of out.slice(0, 3)) {
    assert.deepEqual(shown.stale, NOT_STALE);
    assert.doesNotMatch(`${shown.notes} ${shown.tracker}`, /Grey Errand|level 26|Out of date|out of date/);
    assert.equal(shown.diag.stale, undefined);
  }
  const text = 'Out of date: it was planned before QuestieDB was ready, with only the quests in your log. Plan again.';
  assert.deepEqual(out[3].stale, [`|cffff9933${text}|r`, '|cffff9933out of date|r', text, 'out of date', text]);
  assert.equal(out[3].diag.stale, 'questie');
});

test('in Spanish: a quest left out, how many more, and the level', () => {
  const out = json(`
    local r = PLAN(true)
    for i = 1, 5 do ACCEPT(2000 + i, "Gris " .. i, 12) end
    LEVEL = 26
    RESULT = ns.Json.Encode({ aside = ns.Route:AsideText(r), level = ns.Route:LevelText(r), notes = ns.RouteUI:ViewData().leftOut })`, { LOCALE: 'esES' });
  const lines = out.aside.split('\n');
  assert.equal(lines[0], 'Recogiste Gris 5, una misión gris. La ruta deja fuera las misiones grises: activa "Misiones grises" en las opciones de la ruta '
    + 'y planea de nuevo para incluirla.');
  assert.deepEqual([lines.length, lines[3]], [4, 'Y 2 más que recogiste y la ruta deja fuera.']);
  assert.equal(out.level, 'Llegaste al nivel 26 después de hacer este plan: un plan nuevo valora las misiones que eso abrió.');
  assert.ok(out.notes.startsWith(`${out.aside}\n${out.level}\n`), out.notes);
});

// Finished though the route has no hand-in for it (Route:AddFinished) ------------------------

test('a grey quest picked up, then finished: its hand-in joins the route in its place in the order, asked once; the note about it goes, and the notes name it as added', () => {
  const out = json(`
    local r = PLAN(true)
    ACCEPT(107, "Grey Errand", 12)
    local a = { aside = ns.Route:AsideText(r) or false }
    FINISH(107)
    a.order, a.trigger = KINDS(r), r.resorted and r.resorted.trigger or false
    for i = 1, 3 do FIRE("QUEST_LOG_UPDATE") end
    WAIT(6)
    a.asked, a.later, a.after = ASKED, KINDS(r), ns.Route:AsideText(r) or false
    a.notes, a.added = SHOWN().notes, r.added or false
    TURN_IN(107)
    a.handedIn = KINDS(r)
    RESULT = ns.Json.Encode(a)`, {}, ASKED);
  assert.match(out.aside, /^You picked up Grey Errand, a grey quest\./);
  assert.match(out.order, /turnin:t107,.*fly:1>2/, 'at its taker, before the flight to the Barrens');
  assert.equal(out.later, out.order);
  assert.equal(out.trigger, 'finished');
  assert.deepEqual(out.asked, [107, 107], 'when it was picked up and once it was finished');
  assert.equal(out.after, false);
  assert.deepEqual(out.added, ['Grey Errand']);
  assert.match(out.notes, /(^|\n)Added on the way: Grey Errand\./);
  assert.match(out.handedIn, /turnin:t107=done/);
});

// More of the plan's log than in LEVELS: Far Letter, complete when the plan is
// made, its taker far off in Tanaris; Small Job by the others, for little; and
// Lost Taker, taken back by an NPC nothing places yet.
const DONE_ANYWAY = `${LEVELS}
  JOB(33, "Far Letter", { 50, 50 }, nil, 10, { level = 21 })
  NPCS[45033].spawns = { [440] = { { 50, 90 } } }
  COMPLETE[33] = true
  JOB(34, "Small Job", { 53, 50 }, { 53, 53 }, 150, { level = 21, count = 1 })
  JOB(35, "Lost Taker", { 47, 50 }, { 47, 53 }, 1500, { level = 21, count = 5 })
  QUESTS[35].finishedBy = nil
  for id = 33, 35 do IN_LOG(id) end
`;

test('a quest of the log the plan left out as not worth it, finished anyway: its hand-in joins; one complete when the plan was made is not asked, until it is picked up again, nor one whose work the route has, whose hand-in comes as before', () => {
  const out = json(`
    local r = PLAN(true)
    local a = { plan = { r.stops.t32 ~= nil, r.stops.t33 ~= nil, r.stops.o35 ~= nil, r.stops.t35 ~= nil }, why = { ns.Route:RouteReason(r, 32, 0), ns.Route:RouteReason(r, 33, 0) } }
    NEXT_WAYPOINT[35] = { 1413, 0.47, 0.50 }
    FINISH(35)
    a.taker = { r.stops.t35 ~= nil, #ASKED, r.added or false }
    FINISH(32)
    FIRE("QUEST_LOG_UPDATE")
    a.asked, a.line, a.trigger, a.added = ASKED, LINE(r), r.resorted and r.resorted.trigger or false, r.added or false
    -- (An empty log is one the game has not read yet: nothing is asked again after it.)
    local log = LOG
    LOG = {}
    FIRE("QUEST_LOG_UPDATE")
    LOG = log
    FIRE("QUEST_LOG_UPDATE")
    a.once = #ASKED
    ABANDON(33)
    WAIT(3)
    COMPLETE[33], ASKED = nil, {}
    ACCEPT(33, "Far Letter", 21)
    FINISH(33)
    a.again = ASKED
    RESULT = ns.Json.Encode(a)`, {}, DONE_ANYWAY);
  assert.deepEqual(out.plan, [false, false, true, false]);
  for (const why of out.why) assert.match(why, /^\d+ xp\/min with the rides, bar \d+/);
  assert.deepEqual(out.taker, [true, 0, false]);
  assert.deepEqual(out.asked, [32]);
  assert.match(out.line, /(^| )t32( |$)/);
  assert.deepEqual([out.trigger, out.added], ['finished', ['Not Worth It']]);
  assert.equal(out.once, 1);
  assert.deepEqual(out.again, [33, 33], 'when picked up, and once finished');
});

test('one finished and one picked up in the same update of the log: both join, with one re-sort', () => {
  const out = json(`
    local r = PLAN(true)
    local sorts, resort = {}, ns.Route.Resort
    ns.Route.Resort = function(self, why, ...) sorts[#sorts + 1] = why return resort(self, why, ...) end
    COMPLETE[32] = true
    ACCEPT(36, "Late Job", 21)
    RESULT = ns.Json.Encode({ line = LINE(r), sorts = sorts, added = r.added })`, {}, `${LEVELS}
    JOB(36, "Late Job", { 49, 50 }, { 49, 53 }, 1500, { level = 21, count = 5 })
    -- (Not one the plan could pick up itself.)
    QUESTS[36].requiredLevel = 60`);
  assert.deepEqual(out.sorts, ['picked up']);
  for (const stop of ['o36', 't36', 't32']) assert.ok(out.line.split(' ').includes(stop), `${stop}: ${out.line}`);
  assert.deepEqual(out.added.sort(), ['Late Job', 'Not Worth It']);
});

test('one the AI left out, finished anyway: its hand-in joins, and the notes no longer name it as left out by the AI', () => {
  const out = json(`
    local r = PLAN(true)
    local steps = {}
    for _, st in ipairs(r.steps) do if st.stop and st.stop ~= "o34" and st.stop ~= "t34" then steps[#steps + 1] = { kind = st.kind, stop = st.stop } end end
    r.ai = { state = "asking", id = "ai1" }
    ns.Route:OnResult({ id = "ai1", ok = true, model = "AI", data = { steps = steps, leftOut = { { stop = "o34", why = "little for its time" } } } })
    local a = { source = r.source, left = LINE(r), before = SHOWN().notes }
    FINISH(34)
    FIRE("QUEST_LOG_UPDATE")
    a.asked, a.line, a.after, a.stop = ASKED, LINE(r), SHOWN().notes, r.stops.o34 ~= nil
    RESULT = ns.Json.Encode(a)`, {}, DONE_ANYWAY);
  assert.equal(out.source, 'ai');
  assert.doesNotMatch(out.left, /[ot]34\b/);
  assert.match(out.before, /The AI left out: Small Job \(little for its time\)/);
  assert.deepEqual(out.asked, [34]);
  assert.match(out.line, /(^| )t34( |$)/);
  assert.doesNotMatch(out.after, /The AI left out/);
  assert.match(out.after, /Added on the way: Small Job\./);
  assert.equal(out.stop, false, 'its work, done, is no stop any more');
});

test('finished with its hand-in where the route doesn\'t go: it does not join, the note names that zone, asked once; picked up again it starts afresh', () => {
  const out = json(`
    local r = PLAN(true)
    -- Handed in in Desolace.
    QUESTS[779] = QUEST_ROW("Grey Letter", 331, 12, 900, { finishedBy = { { 9779 } } })
    NPCS[9779] = { name = "Far Taker", friendlyToFaction = "H", spawns = { [405] = { { 50, 50 } } } }
    ACCEPT(779, "Grey Letter", 12)
    local a = { first = ns.Route:AsideText(r) or false, order = KINDS(r) }
    FINISH(779)
    for i = 1, 3 do FIRE("QUEST_LOG_UPDATE") end
    WAIT(6)
    a.asked, a.note, a.after = ASKED, ns.Route:AsideText(r) or false, KINDS(r)
    a.diag = { ns.Route:Diagnostics().plan.aside, ns.Route.HandInsLeft(r) }
    -- Abandoned, picked up again and finished in Desolace: its hand-in is right there.
    ABANDON(779)
    WAIT(3)
    COMPLETE[779], ASKED = nil, {}
    ACCEPT(779, "Grey Letter", 12)
    MAP, POS, ZONE = 1443, { 0.5, 0.5 }, "Desolace"
    FINISH(779)
    a.again, a.joined = ASKED, r.stops.t779 ~= nil
    RESULT = ns.Json.Encode(a)`, {}, ASKED);
  assert.match(out.first, /^You picked up Grey Letter, a grey quest\./);
  assert.deepEqual(out.asked, [779, 779]);
  assert.equal(out.note, 'You picked up Grey Letter, which goes to Desolace: this route doesn\'t. A new plan weighs it.');
  assert.equal(out.after, out.order);
  assert.deepEqual(out.diag, [['779 Grey Letter: elsewhere'], ['779 Grey Letter: finished since the plan, not joined: elsewhere']]);
  assert.deepEqual(out.again, [779, 779]);
  assert.equal(out.joined, true);
});

test('finished with nothing that places its hand-in: the note says so, and it joins once the game does', () => {
  const out = json(`
    local r = PLAN(true)
    QUESTS[107].finishedBy = nil
    ACCEPT(107, "Grey Errand", 12)
    FINISH(107)
    local a = { note = ns.Route:AsideText(r) or false, waiting = ns.Route:Diagnostics().waitingForPlace or false, before = r.stops.t107 ~= nil }
    NEXT_WAYPOINT[107] = { 1440, 0.6, 0.5 }
    WAIT(6)
    a.after, a.added, a.gone = r.stops.t107 ~= nil, r.added or false, ns.Route:AsideText(r) == nil
    RESULT = ns.Json.Encode(a)`, {}, ASKED);
  assert.equal(out.note, 'You picked up Grey Errand: where it goes isn\'t known yet. It joins the route once the game shows it.');
  assert.deepEqual([out.waiting, out.before], ['107 Grey Errand', false]);
  assert.deepEqual([out.after, out.added, out.gone], [true, ['Grey Errand'], true]);
});

test('one of the plan\'s log the game placed off the route, finished with its hand-in on it: named as added, no longer as out of reach', () => {
  const out = json(`
    local r = PLAN(true)
    -- (Its place comes after the plan: in Desolace.)
    UIMAP[790] = 1443
    ONMAP[1443] = { { questID = 790, x = 0.5, y = 0.5 } }
    WAIT(6)
    local a = { before = ns.RouteUI:ViewData().leftOut or "" }
    NEXT_WAYPOINT[790] = { 1440, 0.6, 0.5 }
    FINISH(790)
    a.joined, a.after = r.stops.t790 ~= nil, ns.RouteUI:ViewData().leftOut or ""
    RESULT = ns.Json.Encode(a)`, {}, ASKED + `
    -- In the log when the plan is made, nothing known of it.
    LOG[#LOG + 1] = { header = "Paladin" }
    LOG[#LOG + 1] = { id = 790, title = "Lost Errand", level = 25 }`);
  assert.match(out.before, /Picked up but out of this route's reach: Lost Errand\./);
  assert.equal(out.joined, true);
  assert.match(out.after, /Added on the way: Lost Errand\./);
  assert.doesNotMatch(out.after, /out of this route's reach/);
});

test('with re-sorting off a quest finished joins nothing, and is not counted as asked: turned on again, its hand-in joins; one complete when it was picked up is not asked twice', () => {
  const out = json(`
    ns.Route:SetOption("resort", false)
    local r = PLAN(true)
    ACCEPT(107, "Grey Errand", 12)
    FINISH(107)
    local a = { off = { #ASKED, r.stops.t107 ~= nil, KINDS(r):find("t107", 1, true) ~= nil } }
    ns.Route:SetOption("resort", true)
    FIRE("QUEST_LOG_UPDATE")
    a.on = { #ASKED, r.stops.t107 ~= nil }
    -- A delivery, complete on accepting, to Desolace.
    QUESTS[779] = QUEST_ROW("Desolace Letter", 331, 25, 900, { finishedBy = { { 9779 } } })
    NPCS[9779] = { name = "Far Taker", friendlyToFaction = "H", spawns = { [405] = { { 50, 50 } } } }
    COMPLETE[779], ASKED = true, {}
    ACCEPT(779, "Desolace Letter")
    for i = 1, 3 do FIRE("QUEST_LOG_UPDATE") end
    a.delivery = ASKED
    RESULT = ns.Json.Encode(a)`, {}, ASKED);
  assert.deepEqual(out.off, [0, false, false]);
  assert.deepEqual(out.on, [1, true]);
  assert.deepEqual(out.delivery, [779]);
});
