// The Route view's plan notes (RouteUI.lua): the advice, the zones ahead and
// what was left out, folded under one line by default so the steps get the
// room; opened by a click, kept per character, and never taller than a share
// of the view. Run against the stand-in for the game (route-game.js), whose
// frames keep what is set on them (shown, anchors, sizes).
import test from 'node:test';
import assert from 'node:assert/strict';
import { runLua } from './helpers.js';
import { BOOT, ROUTE_FILES, ROUTE_PRELUDE } from './route-game.js';

const lua = (script, globals = {}, before = '') => runLua(before + BOOT + script, globals, ROUTE_FILES, ROUTE_PRELUDE);
const json = (script, globals, before) => JSON.parse(lua(script, globals, before));

// Lua helpers: is `frame` anchored with its TOPLEFT to `rel`'s BOTTOMLEFT, and
// the state of the view's parts.
const HELPERS = `
  function TOP_ON(frame, rel)
    for _, pt in ipairs(frame.points) do
      if pt[1] == "TOPLEFT" and pt[2] == rel and pt[3] == "BOTTOMLEFT" then return true end
    end
    return false
  end
  function NOTES_STATE()
    local p = ns.RouteUI.viewParts
    return {
      toggle = p.notesToggle.shown, label = p.notesToggle.label.text, area = p.notes.shown,
      advice = p.advice.shown, zones = p.zones.shown, leftOut = p.leftOut.shown,
      stepsUnderToggle = TOP_ON(p.scroll, p.notesToggle), stepsUnderNotes = TOP_ON(p.scroll, p.notes),
      stepsUnderStale = TOP_ON(p.scroll, p.stale), emptyUnderToggle = TOP_ON(p.empty, p.notesToggle),
      saved = ns.Core:CharData().routeTracker and ns.Core:CharData().routeTracker.notesOpen or false,
      source = p.source.shown and p.source.text, stale = p.stale.shown and p.stale.text,
    }
  end
`;

test('plan notes: folded by default, the steps right under the toggle, source line still there', () => {
  const out = json(HELPERS + `
    PLAN(true)
    ns.UI:Show()
    ns.RouteUI:ShowView()
    local a = NOTES_STATE()
    a.rows = ns.RouteUI.rows[1] and ns.RouteUI.rows[1].shown
    RESULT = ns.Json.Encode(a)`);
  assert.equal(out.toggle, true);
  // The default world: two zones ahead and two left-out lines (a short plan, what the options leave out), no advice (a local plan).
  assert.equal(out.label, '[+] Show plan notes: 2 zones ahead, 2 notes');
  assert.equal(out.area, false);
  assert.equal(out.advice, false);
  assert.equal(out.zones, false);
  assert.equal(out.leftOut, false);
  assert.equal(out.stepsUnderToggle, true, 'the steps start under the toggle');
  assert.equal(out.stepsUnderNotes, false);
  assert.equal(out.emptyUnderToggle, true);
  assert.equal(out.saved, false);
  assert.match(out.source, /^Planned at \d\d:\d\d · local order/);
  assert.equal(out.rows, true);
});

test('plan notes: a click opens them in their own area, saved per character, kept by a rebuilt view, a new plan and a reload', () => {
  const first = json(HELPERS + `
    PLAN(true)
    ns.UI:Show()
    ns.RouteUI:ShowView()
    local p = ns.RouteUI.viewParts
    p.notesToggle.scripts.OnClick(p.notesToggle)
    local a = { open = NOTES_STATE() }
    a.zonesText, a.leftText = p.zones.text, p.leftOut.text
    -- Stacked inside the area: the zones at the top, the left-out lines 4 below them.
    a.zonesAt = { p.zones.points[1][2] == p.notesChild, p.zones.points[1][5] }
    a.leftAt = { p.leftOut.points[1][2] == p.notesChild, p.leftOut.points[1][5] }
    a.childH, a.areaH = p.notesChild.h, p.notes.h
    -- A rebuilt view comes back open.
    ns.RouteUI.view, ns.RouteUI.viewParts = nil, nil
    ns.RouteUI:ShowView()
    a.rebuilt = NOTES_STATE()
    -- So does a new plan.
    PLAN(true)
    ns.RouteUI:RefreshView()
    a.replanned = NOTES_STATE()
    RESULT = ns.Json.Encode({ a = a, saved = SERIALIZE(ForeverAICompanion_DB) })`);
  // The next session, from the saved variables.
  const next = json(HELPERS + `
    PLAN(true)
    ns.UI:Show()
    ns.RouteUI:ShowView()
    local a = { reloaded = NOTES_STATE() }
    -- A second click folds them again.
    local p = ns.RouteUI.viewParts
    p.notesToggle.scripts.OnClick(p.notesToggle)
    a.folded = NOTES_STATE()
    RESULT = ns.Json.Encode(a)`, { SAVED: first.saved }, 'ForeverAICompanion_DB = assert(load("return " .. SAVED))()\n');
  const a = first.a;
  assert.equal(a.open.saved, true, 'notesOpen saved in routeTracker');
  assert.equal(a.open.label, '[-] Hide plan notes');
  assert.equal(a.open.area, true);
  assert.equal(a.open.zones, true);
  assert.equal(a.open.leftOut, true);
  assert.equal(a.open.advice, false, 'no advice in a local plan: its text stays hidden');
  assert.equal(a.open.stepsUnderNotes, true, 'the steps start under the notes area');
  assert.equal(a.open.stepsUnderToggle, false);
  assert.match(a.zonesText, /^Zones ahead:\n/);
  assert.match(a.leftText, /^Planned \d+ min, less than 45: few quests within your level limit can be planned from here\.\nLeft out: 1 group, 1 dungeon, 2 grey\.$/);
  // The stand-in measures every text at 10: 10 + 4 + 10.
  assert.deepEqual(a.zonesAt, [true, 0]);
  assert.deepEqual(a.leftAt, [true, -14]);
  assert.equal(a.childH, 24);
  assert.equal(a.areaH, 24, 'as tall as the texts while they fit');
  for (const [name, state] of [['rebuilt', a.rebuilt], ['replanned', a.replanned], ['reloaded', next.reloaded]]) {
    assert.equal(state.area, true, name);
    assert.equal(state.label, '[-] Hide plan notes', name);
    assert.equal(state.stepsUnderNotes, true, name);
  }
  assert.equal(next.folded.saved, false);
  assert.equal(next.folded.area, false);
  assert.equal(next.folded.zones, false);
  assert.equal(next.folded.stepsUnderToggle, true);
});

test('plan notes: the folded toggle names only the parts that have something, in both languages', () => {
  const script = HELPERS + `
    local r = PLAN(true)
    ns.UI:Show()
    ns.RouteUI:ShowView()
    local p = ns.RouteUI.viewParts
    local a = {}
    local function label() ns.RouteUI:RefreshView(); return p.notesToggle.label.text end
    a.plain = label()
    -- Advice and the two left-out lines (the short plan's, the options'), no zones.
    r.advice, r.outlook = "Start with the turn-ins.", nil
    a.noZones = label()
    -- Advice, nine zones ahead and four left-out lines.
    r.outlook = {}
    for i = 1, 9 do r.outlook[i] = { other = true, name = "Zone " .. i, quests = 3 } end
    r.pickedUp, r.added = 2, { "Wood for the Front" }
    a.all = label()
    -- One zone and nothing else.
    r.advice, r.pickedUp, r.added = nil, 0, nil
    r.outlook = { { other = true, name = "Zone 1", quests = 3 } }
    ns.Route:SetOption("grey", true)
    r.excluded, r.short = {}, nil
    a.oneZone = label()
    a.summary = { ns.RouteUI.NotesSummary(true, 0, 0), ns.RouteUI.NotesSummary(false, 0, 2), ns.RouteUI.NotesSummary(false, 0, 0) or false }
    RESULT = ns.Json.Encode(a)`;
  const en = json(script);
  assert.equal(en.plain, '[+] Show plan notes: 2 zones ahead, 2 notes');
  assert.equal(en.noZones, '[+] Show plan notes: advice, 2 notes');
  assert.equal(en.all, '[+] Show plan notes: advice, 9 zones ahead, 4 notes');
  assert.equal(en.oneZone, '[+] Show plan notes: 1 zone ahead');
  assert.deepEqual(en.summary, ['advice', '2 notes', false]);
  const es = json(script, { LOCALE: 'esES' });
  assert.equal(es.all, '[+] Mostrar notas del plan: consejo, 9 zonas por delante, 4 notas');
  assert.equal(es.oneZone, '[+] Mostrar notas del plan: 1 zona por delante');
  assert.equal(es.noZones, '[+] Mostrar notas del plan: consejo, 2 notas');
});

test('plan notes: nothing to show hides the toggle, even when saved open; the steps start under the stale line', () => {
  const out = json(HELPERS + `
    ns.Route:SetOption("grey", true)
    -- (No group or dungeon quest: the route leaves those out whatever the options.)
    QUESTS[130], QUESTS[861] = nil, nil
    for i, e in ipairs(LOG) do if e.id == 861 then table.remove(LOG, i) break end end
    local r = PLAN(true)
    r.outlook, r.advice, r.short = nil, nil, nil
    ns.Core:CharData().routeTracker = { notesOpen = true }
    ns.UI:Show()
    ns.RouteUI:ShowView()
    local a = { nothing = NOTES_STATE(), leftOut = ns.RouteUI:ViewData().leftOut or false }
    -- No route at all: no toggle either.
    ns.Route:Clear()
    ns.RouteUI:RefreshView()
    a.noRoute = NOTES_STATE()
    a.empty = ns.RouteUI.viewParts.empty.shown
    a.emptyUnderStale = TOP_ON(ns.RouteUI.viewParts.empty, ns.RouteUI.viewParts.stale)
    RESULT = ns.Json.Encode(a)`);
  assert.equal(out.leftOut, false, 'nothing left out with those options');
  assert.equal(out.nothing.toggle, false);
  assert.equal(out.nothing.area, false);
  assert.equal(out.nothing.zones, false);
  assert.equal(out.nothing.stepsUnderStale, true);
  assert.equal(out.noRoute.toggle, false);
  assert.equal(out.noRoute.area, false);
  assert.equal(out.empty, true);
  assert.equal(out.emptyUnderStale, true);
});

test('plan notes: the stale warning and "Route complete!" stay on their line while the notes are folded', () => {
  const out = json(HELPERS + `
    ns.Route:SetOption("resort", false)
    local r = PLAN(true)
    ns.UI:Show()
    ns.RouteUI:ShowView()
    ns.Route:MarkStale(r, "questie")
    ns.RouteUI:RefreshView()
    local a = { stale = NOTES_STATE() }
    r.stale = nil
    -- A quest picked up that the route leaves out is no such warning: it is named in the notes.
    ACCEPT(999, "Unexpected Errand")
    ns.RouteUI:RefreshView()
    a.aside, a.left = NOTES_STATE(), ns.RouteUI.viewParts.leftOut.text
    for i = 1, #r.steps do ns.Route:Skip(i) end
    ns.RouteUI:RefreshView()
    a.finished = NOTES_STATE()
    RESULT = ns.Json.Encode(a)`);
  assert.equal(out.stale.area, false, 'folded');
  assert.match(out.stale.stale, /^\|cffff9933Out of date: it was planned before QuestieDB was ready/);
  assert.deepEqual([out.aside.stale, out.aside.area], ['', false]);
  assert.match(out.left, /^You picked up Unexpected Errand/);
  assert.equal(out.finished.area, false);
  assert.equal(out.finished.stale, '|cffffffffRoute complete! Plan again for the next part.|r');
});

test('plan notes: the open area is capped at 40% of the view and measured again when the window is resized', () => {
  const out = json(HELPERS + `
    PLAN(true)
    ns.UI:Show()
    ns.RouteUI:ShowView()
    local p = ns.RouteUI.viewParts
    p.notesToggle.scripts.OnClick(p.notesToggle)
    -- A long left-out text in a view 400 high: 160 shown, the rest scrolls.
    ns.RouteUI.view.h = 400
    p.leftOut.GetStringHeight = function() return 500 end
    ns.RouteUI:RefreshView()
    local a = { areaH = p.notes.h, childH = p.notesChild.h }
    -- The window made taller and wider: the steps scroll's OnSizeChanged lays the view out again.
    ns.RouteUI.view.h, ns.RouteUI.view.w = 600, 600
    p.scroll.scripts.OnSizeChanged(p.scroll)
    a.tallerH = p.notes.h
    a.widths = { p.notes.w, p.notesChild.w, p.zones.w, p.leftOut.w }
    -- Short again: as tall as the texts.
    p.leftOut.GetStringHeight = nil
    p.scroll.scripts.OnSizeChanged(p.scroll)
    a.shortH = p.notes.h
    a.stepsUnderNotes = TOP_ON(p.scroll, p.notes)
    RESULT = ns.Json.Encode(a)`);
  assert.equal(out.areaH, 160);
  assert.equal(out.childH, 514, 'the whole text scrolls inside: 10 + 4 + 500');
  assert.equal(out.tallerH, 240);
  assert.deepEqual(out.widths, [552, 552, 552, 552], 'the text column: 600 - 16 - 32');
  assert.equal(out.shortH, 24);
  assert.equal(out.stepsUnderNotes, true);
});
