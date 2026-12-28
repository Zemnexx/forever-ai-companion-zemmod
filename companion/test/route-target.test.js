// The route tracker's Target button (RouteUI.lua, Route:TargetNow): a secure
// button whose macro targets who the current step is about, kept on
// UIParent (never the tracker's child, never anchored to it), changed only
// out of combat, and clicked by a key binding (Bindings.xml) even with the
// tracker hidden. Run against the stand-in for the game (route-game.js),
// whose secure frames record what the game would block in combat (BLOCKED).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runLua } from './helpers.js';
import { BOOT, ROUTE_FILES, ROUTE_PRELUDE } from './route-game.js';
import { ADDON_SRC, loadConfig, wowPaths } from '../src/config.js';
import { addonFiles } from '../src/assets.js';
import { ensureAddon, install } from '../src/install.js';

const lua = (script, globals = {}, before = '') => runLua(WORLD + before + BOOT + script, globals, ROUTE_FILES, ROUTE_PRELUDE);
const json = (script, globals, before) => JSON.parse(lua(script, globals, before));

const BUTTON = 'ForeverAICompanionRouteTarget';
const BINDING = `CLICK ${BUTTON}:LeftButton`;

// The stand-in's world (before QuestHelp indexes it), with:
//   - Kolkar Leaders (850, in the log): two creatures to kill, as QuestieDB
//     lists them; the log has Barak Kodobane slain and Verog still to do;
//   - Faerie Dragon Muisek (3125, in the log): an item two creatures drop,
//     the Sprite Dragons (27 to 28) listed before the Sprite Darters (23 to 24);
//   - Statue Errand (120, to pick up): given by an object, the Statue of
//     Malorne; its work is a creature, Wildkin.
// The local plan: pickup:p120, objective:o120, turnin:t120, turnin:t6571,
// pickup:p100, turnin:t100, objective:o3125, turnin:t3125, fly:1>2,
// objective:o850, turnin:t850, pickup:p851, turnin:t851.
// COMBAT: InCombatLockdown. CURRENT(stop): the step of that stop current,
// the ones before it done. BUTTON(): the Target button. MACRO(): its macro.
// PLACE(left, top): where the game puts the tracker's Plan button.
const WORLD = `
  NPCS[7001] = { name = "Barak Kodobane", minLevel = 26, maxLevel = 26, spawns = { [17] = { { 40, 20 } } } }
  NPCS[7002] = { name = "Verog the Dervish", minLevel = 25, maxLevel = 25, spawns = { [17] = { { 41, 21 } } } }
  QUESTS[850].objectives = { { { 7001 }, { 7002 } } }
  ADD_QUEST(3125, "Faerie Dragon Muisek", 1440, 0.55, 0.5, false, 25)
  NPCS[8101] = { name = "Sprite Dragon", minLevel = 27, maxLevel = 28, spawns = { [331] = { { 56, 50 } } } }
  NPCS[8102] = { name = "Sprite Darter", minLevel = 23, maxLevel = 24, spawns = { [331] = { { 57, 50 } } } }
  ITEMS[8100] = { name = "Faerie Dragon Muisek", npcDrops = { 8101, 8102 } }
  QUESTS[3125].objectives = { nil, nil, { { 8100 } } }
  OBJECTIVES[3125] = { { text = "Faerie Dragon Muisek: 2/8", finished = false } }
  OBJECTS[3001] = { name = "Statue of Malorne", spawns = { [331] = { { 52, 52 } } } }
  NPCS[3002] = { name = "Wildkin", spawns = { [331] = { { 53, 52 } } } }
  QUESTS[120] = QUEST_ROW("Statue Errand", 331, 25, 900, { startedBy = { {}, { 3001 } }, finishedBy = { { 900 } }, objectives = { { { 3002 } } } })
  COMBAT = false
  InCombatLockdown = function() return COMBAT == true end
  function CURRENT(stop)
    local r = ns.Route:Current()
    for _, st in ipairs(r.steps) do st.state = nil end
    for i, st in ipairs(r.steps) do
      if st.stop == stop then ns.RouteUI:RefreshTracker() return i end
      st.state = "done"
    end
    error("no step " .. tostring(stop))
  end
  function BUTTON() return _G.${BUTTON} end
  function MACRO() return BUTTON():GetAttribute("macrotext") end
  function PLACE(left, top)
    local plan = ns.RouteUI.trackerParts.plan
    plan.rectLeft, plan.rectTop = left, top
  end
`;

test('who it targets: a kill objective\'s creatures, an item\'s creatures (the lowest level first), a giver or ender NPC; nobody for an object, a finished objective or travel', () => {
  const out = json(`
    ns.Route.RELOCATE_MOVES = 0 -- (the order before Route.Relocate: route-together.test.js)
    local r = PLAN(true)
    local a = { order = KINDS(r) }
    -- Kolkar Leaders, both still to kill: in QuestieDB's order.
    OBJECTIVES[850][1] = { text = "Barak Kodobane slain: 0/1", finished = false }
    CURRENT("o850")
    a.kill = MACRO()
    -- Barak slain (the stand-in's log): only Verog.
    OBJECTIVES[850][1] = { text = "Barak Kodobane slain: 1/1", finished = true }
    ns.RouteUI:RefreshTracker()
    a.killLeft = MACRO()
    -- A creature to kill, the only one.
    CURRENT("o120")
    a.single = MACRO()
    -- The item two creatures drop: the darters (23 to 24) first.
    CURRENT("o3125")
    a.item = MACRO()
    a.itemText = ns.RouteUI:TargetText()
    -- The item collected: nobody left to target.
    OBJECTIVES[3125] = { { text = "Faerie Dragon Muisek: 8/8", finished = true } }
    ns.RouteUI:RefreshTracker()
    a.itemDone = { MACRO(), ns.RouteUI.target.applied.why }
    -- Pick-ups: from an NPC, from an object.
    CURRENT("p100")
    a.pickupNpc = MACRO()
    CURRENT("p120")
    a.pickupObject = { MACRO(), ns.RouteUI.target.applied.why, ns.RouteUI:TargetTooltipLines()[2][1] }
    -- Hand-ins: the ender the route placed.
    CURRENT("t6571")
    a.handIn = MACRO()
    CURRENT("t100")
    a.handIn2 = MACRO()
    -- A flight, and travel to a zone.
    for i, st in ipairs(r.steps) do st.state = nil end
    for i, st in ipairs(r.steps) do if st.kind == "fly" then break end st.state = "done" end
    ns.RouteUI:RefreshTracker()
    a.fly = { MACRO(), ns.RouteUI.target.applied.why, ns.RouteUI.target.applied.kind }
    for _, st in ipairs(r.steps) do st.state = nil end
    table.insert(r.steps, 1, { kind = "travel", zone = "The Barrens" })
    ns.RouteUI:RefreshTracker()
    a.travel = { MACRO(), ns.RouteUI.target.applied.why }
    table.remove(r.steps, 1)
    -- The route done.
    for _, st in ipairs(r.steps) do st.state = "done" end
    ns.RouteUI:RefreshTracker()
    a.done = { MACRO(), ns.RouteUI.target.applied.why, ns.RouteUI:TargetTooltipLines()[2][1] }
    RESULT = ns.Json.Encode(a)`);
  assert.equal(out.order, 'pickup:p120,objective:o120,turnin:t120,turnin:t6571,pickup:p100,turnin:t100,objective:o3125,turnin:t3125,fly:1>2,objective:o850,turnin:t850,pickup:p851,turnin:t851');
  assert.equal(out.kill, '/cleartarget\n/targetexact Barak Kodobane\n/cleartarget [dead]\n/targetexact [noexists] Verog the Dervish\n/cleartarget [dead]');
  assert.equal(out.killLeft, '/cleartarget\n/targetexact Verog the Dervish\n/cleartarget [dead]', 'a finished objective\'s creature left out');
  assert.equal(out.single, '/cleartarget\n/targetexact Wildkin\n/cleartarget [dead]');
  assert.equal(out.item, '/cleartarget\n/targetexact Sprite Darter\n/cleartarget [dead]\n/targetexact [noexists] Sprite Dragon\n/cleartarget [dead]',
    'the lower level first, though QuestieDB lists the dragons first');
  assert.match(out.itemText, /^targets Sprite Darter, Sprite Dragon \(objective 3125\); /);
  assert.deepEqual(out.itemDone, ['', 'nothing left']);
  assert.equal(out.pickupNpc, "/cleartarget\n/targetexact Kuray'bin\n/cleartarget [dead]");
  assert.deepEqual(out.pickupObject, ['', 'object', 'Nothing to target for this step: a place, an object or travel.'],
    'the Statue of Malorne is an object: nobody to target');
  assert.equal(out.handIn, "/cleartarget\n/targetexact Kuray'bin\n/cleartarget [dead]");
  assert.equal(out.handIn2, '/cleartarget\n/targetexact Bhaldaran\n/cleartarget [dead]');
  assert.deepEqual(out.fly, ['', 'travel', 'fly']);
  assert.deepEqual(out.travel, ['', 'travel']);
  assert.deepEqual(out.done, ['', 'route done', 'Nothing to target: the route is complete.']);
});

test('the creatures of a target: a kill credit\'s base left out when it is placed nowhere, objects never, the lowest level first, one without a level last', () => {
  const out = json(`
    local area = 331
    NPCS[8201] = { name = "Credit Bunny" }
    NPCS[8202] = { name = "Ridge Stalker", minLevel = 30, maxLevel = 31, spawns = { [area] = { { 60, 60 } } } }
    NPCS[8203] = { name = "Ridge Huntress", minLevel = 28, maxLevel = 29, spawns = { [area] = { { 61, 60 } } } }
    NPCS[8204] = { name = "Ridge Whelp", spawns = { [area] = { { 62, 60 } } } }
    NPCS[8205] = { name = "Deep Lurker", minLevel = 20, maxLevel = 20, spawns = { [area] = { { -1, -1 } } } }
    OBJECTS[8206] = { name = "Ridge Cache", spawns = { [area] = { { 63, 60 } } } }
    ITEMS[8207] = { name = "Ridge Fang", npcDrops = { 8204, 8202, 8203 }, objectDrops = { 8206 } }
    ITEMS[8208] = { name = "Cache Key", objectDrops = { 8206 } }
    QUESTS[8301] = QUEST_ROW("Ridge Cull", area, 25, 900, { objectives = { nil, nil, nil, nil, { { { 8202, 8203, 8205 }, 8201, "Ridge beasts" } } } })
    QUESTS[8302] = QUEST_ROW("Ridge Fangs", area, 25, 900, { objectives = { nil, nil, { { 8207 } } } })
    QUESTS[8303] = QUEST_ROW("Ridge Keys", area, 25, 900, { objectives = { nil, { { 8206 } }, { { 8208 } } } })
    local raw = ns.QuestHelp:Needs({ 8301, 8302, 8303 })
    local function names(q)
      local n = ns.Route.NeedOf(raw[q])
      local out = {}
      for _, t in ipairs(n.t) do out[#out + 1] = table.concat(ns.Route.CreaturesOf(t), "+") end
      return out
    end
    local c = ns.QuestHelp.Creature
    local noneNames, noneWhy = ns.Route.TargetCreatures(8303)
    local unknownNames, unknownWhy = ns.Route.TargetCreatures(999999)
    RESULT = ns.Json.Encode({ credit = names(8301), fangs = names(8302), keys = names(8303),
      creditVia = raw[8301].targets[1].via, fangVia = raw[8302].targets[1].via,
      creature = c("n8202"), bunny = c("n8201"), object = c("o8206") or false, unknown = c("n999999") or false,
      macro = ns.Route.TargetMacro(ns.Route.CreaturesOf(ns.Route.NeedOf(raw[8302]).t[1])),
      none = { #noneNames, noneWhy }, notKnown = { #unknownNames, unknownWhy } })`);
  assert.deepEqual(out.creditVia, ['n8202', 'n8203', 'n8205']);
  assert.deepEqual(out.credit, ['Ridge Huntress+Ridge Stalker'],
    'the credit\'s base (the bunny) and the Deep Lurker (only in a dungeon) have no spawn point on a map: left out, though the lurker is the lowest');
  assert.deepEqual(out.fangVia, ['n8204', 'n8202', 'n8203', 'o8206']);
  assert.deepEqual(out.fangs, ['Ridge Huntress+Ridge Stalker+Ridge Whelp'], 'by level, the whelp (no level) last; the cache is an object');
  assert.deepEqual(out.keys, ['', ''], 'an object to use and an item from an object: nobody');
  assert.deepEqual(out.creature, { name: 'Ridge Stalker', level: 30.5, spawned: true });
  assert.deepEqual(out.bunny, { name: 'Credit Bunny', spawned: false });
  assert.equal(out.object, false);
  assert.equal(out.unknown, false);
  assert.equal(out.macro, '/cleartarget\n/targetexact Ridge Huntress\n/cleartarget [dead]\n/targetexact [noexists] Ridge Stalker\n/cleartarget [dead]\n/targetexact [noexists] Ridge Whelp\n/cleartarget [dead]');
  assert.deepEqual(out.none, [0, 'objects or places']);
  assert.deepEqual(out.notKnown, [0, 'unknown']);
});

test('the macro stays within the game\'s 255 characters: three names at most, those that fit, never a name that would break it', () => {
  const out = json(`
    local M, N = ns.Route.TargetMacro, ns.Route.TargetName
    local long = string.rep("Venomous Cloud Serpent Hatchling ", 6)
    local a = {}
    local text, used = M({ "One", "Two", "Three", "Four" })
    a.four = { text, used }
    -- (A name of about 200 characters doesn't fit after the first; the short ones after it do.)
    text, used = M({ "Kobold Vermin", long, "Kobold Worker", "Kobold Miner" })
    a.long = { #text, used }
    text, used = M({ string.rep("x", 300) })
    a.tooLong = { text, #used }
    text, used = M({})
    a.empty = { text, #used }
    a.names = { N("  Mr. Smite  "), N("A;B") or false, N("[dead] X") or false, N("Line\\nTwo") or false, N("") or false, N(nil) or false,
      N("Kuray'bin") }
    -- Through the button: three creatures with very long names.
    for i, id in ipairs({ 8101, 8102 }) do NPCS[id].name = string.rep(string.char(64 + i), 70) end
    NPCS[8103] = { name = string.rep("C", 70), minLevel = 25, maxLevel = 25, spawns = { [331] = { { 58, 50 } } } }
    ITEMS[8100].npcDrops = { 8101, 8102, 8103 }
    PLAN(true)
    CURRENT("o3125")
    a.button = { #MACRO(), ns.RouteUI.target.applied.names }
    RESULT = ns.Json.Encode(a)`);
  assert.equal(out.four[0], '/cleartarget\n/targetexact One\n/cleartarget [dead]\n/targetexact [noexists] Two\n/cleartarget [dead]\n/targetexact [noexists] Three\n/cleartarget [dead]');
  assert.deepEqual(out.four[1], ['One', 'Two', 'Three']);
  assert.ok(out.long[0] <= 255, `${out.long[0]} characters`);
  assert.deepEqual(out.long[1], ['Kobold Vermin', 'Kobold Worker', 'Kobold Miner'], 'the short names still fit after a long one is left out');
  assert.deepEqual(out.tooLong, ['', 0]);
  assert.deepEqual(out.empty, ['', 0]);
  assert.deepEqual(out.names, ['Mr. Smite', false, false, false, false, false, "Kuray'bin"]);
  assert.ok(out.button[0] <= 255, `${out.button[0]} characters`);
  assert.ok(out.button[1].length >= 1 && out.button[1].length < 3, `${out.button[1].length} of the three long names fit`);
});

test('in combat the button is never touched: a new step waits for PLAYER_REGEN_ENABLED, and the tooltip and /ia datos say so', () => {
  const out = json(`
    ns.Route.RELOCATE_MOVES = 0 -- (the order before Route.Relocate: route-together.test.js)
    PLAN(true)
    PLACE(900, 600)
    CURRENT("p100")
    local b, a = BUTTON(), {}
    a.before = { MACRO(), b.shown }
    -- Combat: the hand-in to Bhaldaran comes up, the tracker hides, the setting for key down changes.
    COMBAT = true
    FIRE("PLAYER_REGEN_DISABLED")
    CURRENT("t100")
    SetCVar("ActionButtonUseKeyDown", "1")
    FIRE("CVAR_UPDATE", "ActionButtonUseKeyDown")
    ns.Route:SetOption("tracker", false)
    a.inCombat = { MACRO(), b.shown, ns.RouteUI.tracker:IsShown(), b.clicks[1], ns.RouteUI.target.pending }
    a.text = ns.RouteUI:TargetText()
    a.diag = ns.Route:Diagnostics().targetButton
    a.tip = {}
    for _, l in ipairs(ns.RouteUI:TargetTooltipLines()) do a.tip[#a.tip + 1] = l[1] end
    -- A click in combat still runs the macro it had.
    a.blocked = #BLOCKED
    -- Combat ends.
    COMBAT = false
    FIRE("PLAYER_REGEN_ENABLED")
    a.after = { MACRO(), b.shown, b.clicks, ns.RouteUI.target.pending }
    a.textAfter = ns.RouteUI:TargetText()
    RESULT = ns.Json.Encode(a)`);
  assert.deepEqual(out.before, ["/cleartarget\n/targetexact Kuray'bin\n/cleartarget [dead]", true]);
  // (The stand-in's template is an older one: one direction registered, the setting's.)
  assert.deepEqual(out.inCombat, ["/cleartarget\n/targetexact Kuray'bin\n/cleartarget [dead]", true, false, 'LeftButtonUp', true],
    'the macro, place, visibility and clicks of before');
  assert.equal(out.blocked, 0, 'no call the game would block');
  assert.equal(out.text, "targets Kuray'bin (pickup 100); shown; waiting for combat to end: Bhaldaran (turnin 100); key none, clicks up");
  assert.equal(out.diag, out.text, '/ia datos: routeDiagnostics.targetButton');
  assert.deepEqual(out.tip, ['Target', "Target: Kuray'bin.",
    "The game picks which one with that name it targets, among those near you, and can't be told to skip a dead one for a living one. A dead one is cleared, so move a little and click again if nothing is targeted.",
    'The step changed during combat: the button keeps its last target until combat ends.',
    'You can also give it a key in Key Bindings > Forever AI Companion.']);
  assert.deepEqual(out.after, ['/cleartarget\n/targetexact Bhaldaran\n/cleartarget [dead]', false, ['LeftButtonDown'], false]);
  assert.equal(out.textAfter, 'targets Bhaldaran (turnin 100); hidden; key none, clicks down');
});

test('the button stands on UIParent, never the tracker\'s child nor anchored to it: over the header left of Plan, following a drag, a moved header and combat\'s end', () => {
  const out = json(`
    PLAN(true)
    PLACE(900, 600)
    CURRENT("p100")
    local b, t, p = BUTTON(), ns.RouteUI.tracker, ns.RouteUI.trackerParts
    local a = { name = rawget(_G, "${BUTTON}") == ns.RouteUI.targetButton, template = b.template, parentUI = b.parent == UIParent,
      parentTracker = b.parent == t }
    local function point() local q = b.points[#b.points]; return { q[1], q[2] == UIParent, q[3], q[4], q[5], #b.points } end
    a.placed = point()
    a.scale, a.level = b.frameScale, b.frameLevel
    -- The header's text ends before the button.
    local h = p.header.points[#p.header.points]
    a.header = { h[1], h[2] == p.plan, h[3], h[4] }
    -- The header moved: the tracker grew with its middle kept (the default RIGHT point).
    PLACE(900, 607)
    ns.RouteUI:RefreshTracker()
    a.moved = point()
    -- Dragged: it follows while the tracker moves, and stays where the drag ends.
    t.scripts.OnDragStart(t)
    PLACE(700, 500)
    t.scripts.OnUpdate(t, 0.016)
    a.dragging = point()
    PLACE(650, 480)
    t.scripts.OnDragStop(t)
    a.dropped = { point(), rawget(t, "moving") }
    -- Not while it isn't dragged.
    PLACE(10, 10)
    t.scripts.OnUpdate(t, 0.016)
    a.notDragged = point()
    -- In combat it stays where it is; matched when combat ends.
    COMBAT = true
    ns.RouteUI:RefreshTracker()
    a.combat = { point(), #BLOCKED }
    COMBAT = false
    FIRE("PLAYER_REGEN_ENABLED")
    a.afterCombat = point()
    -- Every anchor of the button is UIParent, none the tracker or one of its
    -- regions; and nothing of the tracker is anchored to the button.
    local regions = { [t] = true }
    for _, r in pairs(p) do if type(r) == "table" then regions[r] = true end end
    for _, r in ipairs(p.next) do regions[r] = true; regions[r.icon] = true end
    a.anchors, a.toButton = {}, 0
    for _, q in ipairs(b.points) do a.anchors[#a.anchors + 1] = (q[2] == UIParent and not regions[q[2]]) and "UIParent" or "other" end
    local all = {}
    for _, f in ipairs(FRAMES) do all[f] = true end
    for r in pairs(regions) do all[r] = true end
    for f in pairs(all) do
      if f ~= b then for _, q in ipairs(rawget(f, "points") or {}) do if q[2] == b then a.toButton = a.toButton + 1 end end end
    end
    a.blocked = #BLOCKED
    RESULT = ns.Json.Encode(a)`);
  assert.equal(out.name, true, `the global ${BUTTON} is the button`);
  assert.equal(out.template, 'SecureActionButtonTemplate');
  assert.equal(out.parentUI, true);
  assert.equal(out.parentTracker, false);
  // Plan's left edge at 900 and top at 600 (18 tall): the 16-pixel button 2 to its left, centred on it.
  assert.deepEqual(out.placed, ['TOPRIGHT', true, 'BOTTOMLEFT', 898, 599, 1]);
  assert.equal(out.scale, 1, 'the tracker\'s scale');
  assert.equal(out.level, 3, 'above the tracker (the stand-in\'s level 1) and its own buttons (one above it)');
  assert.deepEqual(out.header, ['RIGHT', true, 'LEFT', -22]);
  assert.deepEqual(out.moved, ['TOPRIGHT', true, 'BOTTOMLEFT', 898, 606, 1]);
  assert.deepEqual(out.dragging, ['TOPRIGHT', true, 'BOTTOMLEFT', 698, 499, 1]);
  assert.deepEqual(out.dropped, [['TOPRIGHT', true, 'BOTTOMLEFT', 648, 479, 1], false]);
  assert.deepEqual(out.notDragged, ['TOPRIGHT', true, 'BOTTOMLEFT', 648, 479, 1]);
  assert.deepEqual(out.combat, [['TOPRIGHT', true, 'BOTTOMLEFT', 648, 479, 1], 0]);
  assert.deepEqual(out.afterCombat, ['TOPRIGHT', true, 'BOTTOMLEFT', 8, 9, 1]);
  assert.deepEqual(out.anchors, ['UIParent']);
  assert.equal(out.toButton, 0);
  assert.equal(out.blocked, 0);
});

test('the tracker still hides, shows and resizes as before, and the button goes with it; nobody to target: greyed, with why', () => {
  const out = json(`
    local r = PLAN(true)
    PLACE(900, 600)
    CURRENT("p100")
    local b, t = BUTTON(), ns.RouteUI.tracker
    local function height()
      local d = ns.RouteUI:TrackerData()
      return 78 + math.max(0, #d.rows - 1) * 14 + ((d.status or d.note or d.stale) and 14 or 0) + (d.hint and 14 or 0) + (d.elsewhere and 14 or 0)
    end
    local a = { shown = { t.shown, b.shown }, h = { t.h, height() } }
    -- Near the end: fewer rows, a shorter tracker.
    for i = 1, #r.steps - 2 do r.steps[i].state = "done" end
    ns.RouteUI:RefreshTracker()
    a.hEnd = { t.h, height(), #ns.RouteUI:TrackerData().rows }
    -- Hidden with its "x", back by slash command.
    ns.RouteUI.trackerParts.close.scripts.OnClick()
    a.hidden = { t.shown, b.shown }
    SlashCmdList.FOREVERAICOMPANION("route tracker")
    a.back = { t.shown, b.shown }
    -- Nobody to target (a flight): greyed out, its macro empty, the tooltip says why.
    for _, st in ipairs(r.steps) do st.state = nil end
    for i, st in ipairs(r.steps) do if st.kind == "fly" then break end st.state = "done" end
    ns.RouteUI:RefreshTracker()
    a.none = { MACRO(), rawget(b.icon, "alpha"), b.shown }
    GameTooltip = { lines = {}, SetOwner = function() end, AddLine = function(self, s) self.lines[#self.lines + 1] = s end,
      Show = function(self) self.shown = true end, Hide = function(self) self.shown = false end }
    b.scripts.OnEnter(b)
    a.tip = GameTooltip.lines
    b.scripts.OnLeave(b)
    -- Someone to target again: in full colour.
    CURRENT("p100")
    a.some = rawget(b.icon, "alpha")
    -- The route cleared: the tracker and the button go, the macro empties.
    ns.Route:Clear()
    a.cleared = { t.shown, b.shown, MACRO() }
    RESULT = ns.Json.Encode(a)`);
  assert.deepEqual(out.shown, [true, true]);
  assert.equal(out.h[0], out.h[1], 'the height as before');
  assert.equal(out.h[0], 78 + 4 * 14);
  assert.deepEqual(out.hEnd, [78 + 1 * 14, 78 + 1 * 14, 2]);
  assert.deepEqual(out.hidden, [false, false]);
  assert.deepEqual(out.back, [true, true]);
  assert.deepEqual(out.none, ['', 0.4, true]);
  assert.deepEqual(out.tip, ['Target', 'Nothing to target for this step: a place, an object or travel.',
    'You can also give it a key in Key Bindings > Forever AI Companion.']);
  assert.equal(out.some, 0.8);
  assert.deepEqual(out.cleared, [false, false, '']);
});

// How the game runs the button on one press: the clicks it is registered for
// reach it (one on the way down, one on the way up), and its template acts
// on those its rule takes. The rule as Blizzard's SecureActionButton_OnClick
// (SecureTemplates.lua) has it, the same in Classic Era, Classic and the
// live game: a hardware mouse click (isSecureAction, not isKeyPress) acts on
// release; a key on press when useOnKeyDown (the attribute, else
// ActionButtonUseKeyDown) says so, else on release. An older template (no
// SecureActionButton_ShouldUseOnKeyDown) acts on every click it gets.
const PRESS = `
  KEY_DOWN = false
  GetCVarBool = function(name) return name == "ActionButtonUseKeyDown" and KEY_DOWN end
  function RUNS(b, isKeyPress)
    local registered, n = {}, 0
    for _, c in ipairs(b.clicks) do registered[c] = true end
    for _, down in ipairs({ true, false }) do
      if registered[down and "LeftButtonDown" or "LeftButtonUp"] then
        local act = true
        if SecureActionButton_ShouldUseOnKeyDown then
          local isSecureMousePress = not isKeyPress
          local useOnKeyDown = b:GetAttribute("useOnKeyDown")
          if useOnKeyDown == nil then useOnKeyDown = GetCVarBool("ActionButtonUseKeyDown") end
          useOnKeyDown = not isSecureMousePress and useOnKeyDown
          act = (down and useOnKeyDown) or (not down and not useOnKeyDown)
        end
        if act then n = n + 1 end
      end
    end
    return n
  end
`;

test('the key works with the tracker hidden: the macro follows the step all the same; one target per press, key or mouse, as the client\'s key-down setting says', () => {
  const out = json(`
    ns.Route.RELOCATE_MOVES = 0 -- (the order before Route.Relocate: route-together.test.js)
    PLAN(true)
    PLACE(900, 600)
    ns.Route:SetOption("tracker", false)
    local b, a = BUTTON(), {}
    CURRENT("p100")
    a.pickup = { MACRO(), b.shown, ns.RouteUI.tracker:IsShown() }
    CURRENT("o3125")
    a.objective = { MACRO(), b.shown }
    CURRENT("t3125")
    a.handIn = { MACRO(), b.shown }
    -- (Back to the pick-up: the stand-in's events reach Route.lua too, whose
    -- check brings back an objective marked done by hand.)
    CURRENT("p100")
    local function presses() return { b.clicks, RUNS(b, true), RUNS(b, false) } end
    -- An older template: the setting's direction alone, again when it changes.
    a.oldUp = presses()
    KEY_DOWN = true
    FIRE("CVAR_UPDATE", "ActionButtonUseKeyDown")
    a.oldDown = presses()
    -- The game's template now: both registered, it picks one of each press.
    SecureActionButton_ShouldUseOnKeyDown = function() end
    ns.RouteUI:SafeUpdateTarget()
    a.newDown = presses()
    a.textDown = ns.RouteUI:TargetText()
    KEY_DOWN = false
    FIRE("CVAR_UPDATE", "ActionButtonUseKeyDown")
    a.newUp = presses()
    a.attr = b:GetAttribute("useOnKeyDown") or false
    -- The key bound: shown in the tooltip and /ia datos.
    GetBindingKey = function(command) if command == "${BINDING}" then return "SHIFT-T" end end
    a.key = ns.RouteUI:TargetTooltipLines()
    a.key = a.key[#a.key][1]
    a.text = ns.RouteUI:TargetText()
    a.blocked = #BLOCKED
    RESULT = ns.Json.Encode(a)`, {}, PRESS);
  assert.deepEqual(out.pickup, ["/cleartarget\n/targetexact Kuray'bin\n/cleartarget [dead]", false, false]);
  assert.deepEqual(out.objective, ['/cleartarget\n/targetexact Sprite Darter\n/cleartarget [dead]\n/targetexact [noexists] Sprite Dragon\n/cleartarget [dead]', false]);
  assert.deepEqual(out.handIn, ['/cleartarget\n/targetexact Ender 3125\n/cleartarget [dead]', false]);
  // [clicks registered, runs for one key press, runs for one mouse click]
  assert.deepEqual(out.oldUp, [['LeftButtonUp'], 1, 1]);
  assert.deepEqual(out.oldDown, [['LeftButtonDown'], 1, 1]);
  assert.deepEqual(out.newDown, [['LeftButtonDown', 'LeftButtonUp'], 1, 1],
    'the game\'s template: a key on its press, a mouse click on its release (registering only "down" would leave the mouse dead)');
  assert.equal(out.textDown, "targets Kuray'bin (pickup 100); hidden; key none, clicks both (a key acts on its press)");
  assert.deepEqual(out.newUp, [['LeftButtonDown', 'LeftButtonUp'], 1, 1]);
  assert.equal(out.attr, false, 'no useOnKeyDown of its own: the template follows the setting as it changes');
  assert.equal(out.key, 'Key: SHIFT-T');
  assert.equal(out.text, "targets Kuray'bin (pickup 100); hidden; key SHIFT-T, clicks both (a key acts on its release)");
  assert.equal(out.blocked, 0);
});

test('the key: Bindings.xml clicks the button by its exact name, in the talk key\'s section; its name in English and Spanish', () => {
  const xml = fs.readFileSync(path.join(ADDON_SRC, 'Bindings.xml'), 'utf8');
  // (<Binding ...>script</Binding>, or <Binding .../> with no script: a click binding, as Bartender4 writes them.)
  const bindings = [...xml.matchAll(/<Binding\s+([^>]*?)\s*(\/>|>([^<]*)<\/Binding>)/g)].map((m) => ({
    attrs: Object.fromEntries([...m[1].matchAll(/(\w+)="([^"]*)"/g)].map((a) => [a[1], a[2]])),
    closed: m[2] === '/>',
    body: (m[3] || '').trim(),
  }));
  assert.equal(bindings.length, 2);
  assert.equal(bindings[0].attrs.name, 'FOREVERAICOMPANION_TALK', 'the talk key first, as it was');
  assert.equal(bindings[0].body, 'ForeverAICompanion_Talk(keystate)');
  const target = bindings[1];
  assert.equal(target.attrs.name, BINDING);
  assert.equal(target.attrs.category, 'Forever AI Companion', 'the same section as the talk key');
  assert.equal(target.attrs.header, undefined, 'a header shows as a dead, bindable row in this client');
  assert.equal(target.attrs.runOnUp, undefined, 'the game\'s template decides key down or up');
  assert.deepEqual([target.closed, target.body], [true, ''], 'no script: the game clicks the button');
  const names = (locale) => json(`
    RESULT = ns.Json.Encode({ binding = ns.RouteUI.TARGET_BINDING, name = _G["BINDING_NAME_" .. ns.RouteUI.TARGET_BINDING],
      button = rawget(_G, "${BUTTON}") ~= nil and rawget(_G, "${BUTTON}") == ns.RouteUI.targetButton,
      title = ns.L.ROUTE_TARGET, none = ns.L.ROUTE_TARGET_NONE })`, { LOCALE: locale });
  const en = names('enUS');
  assert.equal(en.binding, BINDING);
  assert.equal(en.button, true, 'made at login, with or without a route');
  assert.equal(en.name, "Target the route's quest mob or NPC");
  assert.equal(en.title, 'Target');
  const es = names('esES');
  assert.equal(es.name, 'Seleccionar la criatura o el PNJ de la misión de la ruta');
  assert.equal(es.title, 'Seleccionar');
  assert.equal(es.none, 'Nada que seleccionar en este paso: es un lugar, un objeto o un viaje.');
});

test('the app carries Bindings.xml with the addon and installs it, and an install without it gets it back', (t) => {
  const embedded = addonFiles()['Bindings.xml'];
  assert.ok(embedded && embedded.includes(`name="${BINDING}"`), 'embedded with the addon\'s files');
  // The packaged app embeds exactly addonFiles() (scripts/bundle.js).
  const bundle = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'scripts', 'bundle.js'), 'utf8');
  assert.match(bundle, /const ADDON = \$\{JSON\.stringify\(addonFiles\(\)\)\};/);
  const wow = fs.mkdtempSync(path.join(os.tmpdir(), 'faic-bindings-'));
  t.after(() => fs.rmSync(wow, { recursive: true, force: true }));
  const cfg = { ...loadConfig(path.join(os.tmpdir(), 'no-config.json')), wowDir: wow, slots: 2, signals: 3 };
  install(cfg, { wowDir: wow, log: () => {}, resetState: false, wowRunning: false });
  const file = path.join(wowPaths(wow).addonDir, 'Bindings.xml');
  assert.equal(fs.readFileSync(file, 'utf8'), embedded, 'installed as the app carries it');
  fs.rmSync(file);
  assert.equal(ensureAddon(cfg, { wowDir: wow, wowRunning: false }), true);
  assert.equal(fs.readFileSync(file, 'utf8'), embedded, 'the same version without it: its files are written again');
});

test('/ia datos: the button\'s part without a route, and Spanish tooltips', () => {
  const out = json(`
    local a = { none = ns.Route:Diagnostics().targetButton, shown = BUTTON().shown, macro = MACRO() }
    PLAN(true)
    PLACE(900, 600)
    CURRENT("p120")
    a.tip = {}
    for _, l in ipairs(ns.RouteUI:TargetTooltipLines()) do a.tip[#a.tip + 1] = l[1] end
    CURRENT("o3125")
    a.tipSome = ns.RouteUI:TargetTooltipLines()[2][1]
    RESULT = ns.Json.Encode(a)`, { LOCALE: 'esES' });
  assert.equal(out.none, 'targets nobody, no route; hidden; key none, clicks up');
  assert.equal(out.shown, false);
  assert.equal(out.macro, '');
  assert.deepEqual(out.tip, ['Seleccionar', 'Nada que seleccionar en este paso: es un lugar, un objeto o un viaje.',
    'También puedes asignarle una tecla en Asignación de teclas > Forever AI Companion.']);
  assert.equal(out.tipSome, 'Selecciona: Sprite Darter o Sprite Dragon.');
});
