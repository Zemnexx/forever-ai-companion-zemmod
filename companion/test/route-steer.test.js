// Steering the route (Route.lua, RouteUI.lua, route.js): the player's own
// words for the AI ("playerNotes"), the rules the AI makes of them (the
// steer), checked by code and applied everywhere: the pool, the route's own
// order, the AI's, the re-sort, "Zones ahead", the horizon. Each zone map is
// 4000 yd across: one map unit is 40 yd.
import test from 'node:test';
import assert from 'node:assert/strict';
import { runLua } from './helpers.js';
import { checkPlan, validateSteer, steerExcludes, steerName, buildRouteSystem, buildRouteMessage, xpPerHour, AI_LEFT_SHARE } from '../src/route.js';
import { BOOT, ROUTE_FILES, ROUTE_PRELUDE } from './route-game.js';

const lua = (script, globals = {}, before = '') => runLua(before + BOOT + script, globals, ROUTE_FILES, ROUTE_PRELUDE);
const json = (script, globals, before) => JSON.parse(lua(script, globals, before));

// Level 30 in Ashenvale (50, 50): three quests by the character, four
// better ones (level 32) at the Crossroads in the Barrens (the owner's
// Blasted Lands: the most experience, the zone they want to avoid), two
// poorer ones (level 26) in Thousand Needles. Flight points known at
// Splintertree, the Crossroads, Gadgetzan and Camp Taurajo.
const WORLD = `
  for k in pairs(QUESTS) do QUESTS[k] = nil end
  LOG, COMPLETE, NEXT_WAYPOINT, UIMAP, ONMAP, OBJECTIVES = {}, {}, {}, {}, {}, {}
  LEVEL = 30
  MAP, POS, ZONE, SUBZONE = 1440, { 0.5, 0.5 }, "Ashenvale", ""
  function OFFER(id, name, map, x, y, level)
    local area = AREA_OF[map]
    NPCS[40000 + id] = { name = "Giver " .. id, friendlyToFaction = "H", spawns = { [area] = { { x, y } } } }
    NPCS[50000 + id] = { name = "Beast " .. id, spawns = { [area] = { { x + 3, y }, { x + 4, y } } } }
    QUESTS[id] = QUEST_ROW(name, area, level or 30, 40000 + id, { objectives = { { { 50000 + id } } }, finishedBy = { { 40000 + id } } })
  end
  for i = 1, 3 do OFFER(2000 + i, "Ashen Job " .. i, 1440, 54, 50, 30) end
  for i = 1, 4 do OFFER(2100 + i, "Barrens Job " .. i, 1413, 50, 34, 32) end
  for i = 1, 2 do OFFER(2200 + i, "Needles Job " .. i, 1441, 50, 50, 26) end
  -- The AI's answer to the plan: its own steps, without the stops whose id matches skip.
  function ANSWER(r, id, steer, skip)
    local steps = {}
    for _, st in ipairs(r.steps) do
      if st.stop and not (skip and st.stop:match(skip)) then steps[#steps + 1] = { kind = st.kind, stop = st.stop } end
    end
    r.ai = { state = "asking", id = id }
    ns.Route:OnResult({ id = id, ok = true, model = "Test AI", data = { steps = steps, steer = steer } })
  end
  function HAS(r, pattern)
    for id in pairs(r.stops) do if id:match(pattern) then return true end end
    return false
  end
`;
const FLIGHTS = `
  ns.Core:CharData().flights[1414].known = { { id = 1 }, { id = 2 }, { id = 5 }, { id = 6 } }
`;
const AVOID = `{ avoidZones = { "the barrens" }, applied = "Avoiding The Barrens. The route can't see other players." }`;

test('the field: Enter or leaving the box keeps the notes cleaned, per character; the clear button and an empty box remove them; a hint while empty', () => {
  const run = (locale) => json(`
    GameTooltip = { SetOwner = function() TIP = {} end, AddLine = function(_, s) TIP[#TIP + 1] = s end, Show = function() end, Hide = function() end }
    ns.UI:Show()
    ns.RouteUI:ShowView()
    local p = ns.RouteUI.viewParts
    local box = p.steerBox
    local a = { label = p.steerLabel.text, hint = p.steerHint.text, hintShown = p.steerHint.shown, max = ns.Route.NOTES_MAX }
    box.scripts.OnEnter(box)
    a.tip = TIP
    -- Typed with the game's colour codes, a line break, spaces: kept clean.
    box:SetText("  Avoid |cffff0000Blasted|r Lands,\\n   it is   contested  ")
    box.scripts.OnTextChanged(box)
    a.hintTyping = p.steerHint.shown
    box.scripts.OnEnterPressed(box)
    a.kept, a.shown, a.saved = ns.Route:Notes(), box:GetText(), ns.Core:CharData().routeNotes
    a.said = ns.RouteUI.message and ns.RouteUI.message.text or false
    -- Leaving the box saves too.
    box:SetText("Stay in Ashenvale")
    box.scripts.OnEditFocusLost(box)
    a.left = ns.Route:Notes()
    -- 300 letters (accented: two bytes each) are cut to NOTES_MAX letters.
    box:SetText(string.rep("é", 300))
    box.scripts.OnEnterPressed(box)
    local n = 0
    for _ in ns.Route:Notes():gmatch("[^\\128-\\191]") do n = n + 1 end
    a.letters = n
    a.whole = ns.Route:Notes():sub(-2) == "é"
    -- The clear button, and an emptied box.
    p.steerClear.scripts.OnClick(p.steerClear)
    a.cleared, a.clearedBox, a.hintBack = ns.Route:Notes() or false, box:GetText(), p.steerHint.shown
    box:SetText("Avoid Tanaris"); box.scripts.OnEnterPressed(box)
    box:SetText("   "); box.scripts.OnEnterPressed(box)
    a.emptied = ns.Route:Notes() or false
    RESULT = ns.Json.Encode(a)`, { LOCALE: locale }, WORLD);
  const en = run('enUS');
  assert.equal(en.label, 'Steer the route');
  assert.equal(en.hint, 'Avoid a zone, stay in one, skip a quest, play time, what first');
  assert.equal(en.hintShown, true);
  assert.equal(en.hintTyping, false);
  assert.equal(en.tip[0], 'Steer the route');
  assert.match(en.tip[1], /^Tell the route which zones to avoid or stay in, .* It cannot see other players or what happens in the world\.$/);
  assert.equal(en.kept, 'Avoid Blasted Lands, it is contested');
  assert.equal(en.shown, en.kept);
  assert.equal(en.saved, en.kept, 'kept with the character');
  assert.equal(en.said, 'Changed: it applies when you plan again.');
  assert.equal(en.left, 'Stay in Ashenvale');
  assert.equal(en.letters, 250);
  assert.equal(en.whole, true, 'never a letter cut in two');
  assert.deepEqual([en.cleared, en.clearedBox, en.hintBack], [false, '', true]);
  assert.equal(en.emptied, false);
  const es = run('esES');
  assert.equal(es.label, 'Orientar la ruta');
  assert.equal(es.hint, 'Evitar una zona, quedarse en una, saltar una misión, tiempo de juego, qué primero');
  assert.equal(es.tip[0], 'Orientar la ruta');
});

test('the request carries the notes (and the zones the steer may name), then the steer once the AI made one; without notes, none of it', () => {
  const out = json(FLIGHTS + `
    local r0 = PLAN(true)
    local p0 = ns.Route:Payload(r0)
    local a = { none = { p0.playerNotes or false, p0.steer or false, p0.zoneNames or false } }
    ns.Route:SetNotes("Avoid the Barrens, it is contested")
    local r = PLAN(true)
    local p = ns.Route:Payload(r)
    a.notes, a.steer, a.names = p.playerNotes, p.steer or false, p.zoneNames
    a.view = ns.RouteUI:ViewData().steer
    ANSWER(r, "ai1", ${AVOID}, "^%a21")
    local r2 = PLAN(true)
    local p2 = ns.Route:Payload(r2)
    a.steer2 = p2.steer
    RESULT = ns.Json.Encode(a)`, {}, WORLD);
  assert.deepEqual(out.none, [false, false, false]);
  assert.equal(out.notes, 'Avoid the Barrens, it is contested');
  assert.equal(out.steer, false, 'not known yet for these notes');
  assert.ok(out.names.includes('The Barrens') && out.names.includes('Ashenvale'), out.names.join());
  assert.equal(out.view, "Your steering needs the AI: the route below doesn't use it yet", 'a plan made here alone, without the AI');
  assert.deepEqual(out.steer2, { avoidZones: ['The Barrens'], applied: "Avoiding The Barrens. The route can't see other players." });
});

test('the steer is checked: a zone or quest not in the request is dropped and counted, the minutes bounded; the app checks it the same way', () => {
  const out = json(FLIGHTS + `
    ns.Route:SetNotes("Avoid the Barrens and Atlantis, skip quest 2002, I have nine hours")
    local r = PLAN(true)
    local a = { payload = ns.Route:Payload(r) }
    -- (The Needles' two, worth far less than the bar, FILL_SHARE of the plan's rate, are not in this plan: quests of the request are Ashenvale's and the Barrens'.)
    ANSWER(r, "ai1", { avoidZones = { "THE BARRENS", "Atlantis" }, onlyZones = { 42 }, avoidQuests = { 2002, "2003", 999 },
      horizonMinutes = 540, applied = "Avoiding The Barrens, skipping one quest." }, "^%a21")
    a.steer = r.steer
    a.diag = ns.Route:Diagnostics().steer
    a.horizon = r.horizon
    RESULT = ns.Json.Encode(a)`, {}, WORLD);
  assert.deepEqual(out.steer.avoidZones, ['The Barrens'], 'the request\'s spelling');
  assert.equal(out.steer.onlyZones, undefined);
  assert.deepEqual(out.steer.avoidQuests, [2002, 2003]);
  assert.equal(out.steer.horizonMinutes, 240);
  assert.equal(out.horizon, 240);
  assert.deepEqual(out.steer.dropped, ['avoidZones: Atlantis', 'onlyZones: 42', 'avoidQuests: 999', 'horizonMinutes: 540, bounded to 240']);
  assert.match(out.diag, /^avoid zones: The Barrens; avoid quests: 2002, 2003; 240 min; applied: Avoiding The Barrens, skipping one quest\.; dropped: /);
  // The app.
  const plan = out.payload;
  const stops = new Map(plan.stops.map((s) => [s.id, s]));
  const zones = new Map(plan.stops.map((s) => [s.zone.toLowerCase(), s.zone]));
  const v = validateSteer({ steer: { avoidZones: ['THE BARRENS', 'Atlantis'], avoidQuests: [2002, 999], horizonMinutes: 5 } }, plan, stops, zones);
  assert.deepEqual(v.steer, { avoidZones: ['The Barrens'], avoidQuests: [2002], horizonMinutes: 15 });
  assert.deepEqual(v.dropped, ['avoidZones: Atlantis', 'avoidQuests: 999', 'horizonMinutes: 5, bounded to 15']);
  assert.equal(validateSteer({ steer: { avoidZones: ['The Barrens'] } }, { ...plan, playerNotes: undefined }, stops, zones), null, 'no notes, no steer');
});

test('the owner\'s case, "avoid Blasted Lands": the AI\'s order without that zone is compared with the route\'s own without it, not with the better unfiltered one', () => {
  const out = json(FLIGHTS + `
    -- (All three zones in the plan, the Needles' poor two too, as the owner's plan had them: no FILL_SHARE bar.)
    ns.Route.FILL_SHARE = 0
    ns.Route:SetNotes("Avoid the Barrens, it is contested")
    local r = PLAN(true)
    local a = { payload = ns.Route:Payload(r), rateBefore = r.xpPerHour }
    -- The AI keeps the Barrens' stops in its order: they go too.
    local steps = {}
    for _, st in ipairs(r.steps) do if st.stop then steps[#steps + 1] = { kind = st.kind, stop = st.stop } end end
    a.answer = steps
    ANSWER(r, "ai1", ${AVOID})
    a.kinds, a.source, a.rates, a.dropped, a.applied = KINDS(r), r.source, r.aiRates, r.dropped, r.steerApplied
    a.barrens = HAS(r, "^%a21")
    a.outlook = ns.Route:Diagnostics().outlook
    a.view = ns.RouteUI:ViewData().steer
    a.left = ns.RouteUI:ViewData().leftOut
    a.reason = ns.Route:RouteReason(r, 2101, 2)
    RESULT = ns.Json.Encode(a)`, {}, WORLD);
  assert.equal(out.source, 'ai', 'used: as good as the route\'s own without the Barrens');
  assert.equal(out.barrens, false);
  assert.doesNotMatch(out.kinds, /2\d*21\d\d|fly:1>2/);
  assert.equal(out.rates.ai, out.rates.own);
  assert.ok(out.rates.own < out.rateBefore * (1 - 0.2), `${out.rates.own} against ${out.rateBefore}: the unfiltered own would have refused it`);
  assert.equal(out.dropped['addon: left out by the steering'], 12);
  assert.deepEqual(out.applied, { pool: 0, own: 12, ai: 12 });
  // (No zone line for the Barrens; a flight point there may still serve a zone ahead: the route's own flights don't follow the steering.)
  assert.ok(!out.outlook.some((l) => /^\d+\. The Barrens\b/.test(l)), out.outlook.join('\n'));
  assert.equal(out.view, "Steering: Avoiding The Barrens. The route can't see other players.");
  assert.match(out.left, /Left out: 4 by your steering\./);
  assert.equal(out.reason, 'left out by your steering (zone The Barrens)');
  // The app, the same answer with the same steer: like with like.
  const plan = out.payload;
  const answer = { steps: out.answer, steer: { avoidZones: ['The Barrens'], applied: 'Avoiding The Barrens.' } };
  const app = checkPlan(answer, plan);
  assert.equal(app.xpRates.keptLocal, undefined);
  assert.ok(!app.steps.some((st) => /^[pot]21/.test(st.stop || '')), JSON.stringify(app.steps));
  assert.deepEqual(app.dropped.find((d) => d.why === 'left out by the steering'), { why: 'left out by the steering', n: 12 });
  assert.deepEqual(app.steer, { avoidZones: ['The Barrens'], applied: 'Avoiding The Barrens.' });
  assert.deepEqual(app.steerApplied, { ai: 12, own: 12 });
  // Without the steer, the AI's order that leaves the Barrens out (saying
  // so) is refused: it leaves out far more than AI_LEFT_SHARE of the
  // unfiltered own's experience, and it goes back there.
  const noBarrens = {
    steps: out.answer.filter((st) => !/^[pot]21/.test(st.stop)),
    leftOut: out.answer.filter((st) => /^[pot]21/.test(st.stop)).map((st) => ({ stop: st.stop, why: 'contested' })),
  };
  const plain = checkPlan(noBarrens, { ...plan, playerNotes: undefined });
  assert.equal(plain.xpRates.keptLocal, true);
  assert.equal(plain.xpRates.why, 'leftOut');
  assert.ok(plain.steps.some((st) => /^[pot]21/.test(st.stop || '')), 'falls back to the Barrens');
  // With it, the AI's order without them is used.
  const steered = checkPlan({ ...noBarrens, steer: answer.steer }, plan);
  assert.equal(steered.xpRates.keptLocal, undefined);
});

test('an AI order that is refused falls back to the route\'s own order without what the steer leaves out (the addon and the app)', () => {
  const out = json(FLIGHTS + `
    -- (The Needles' two in the plan too: no FILL_SHARE bar.)
    ns.Route.FILL_SHARE = 0
    ns.Route:SetNotes("Avoid the Barrens")
    local r = PLAN(true)
    local a = { payload = ns.Route:Payload(r) }
    -- A poor order: only the Needles, far away, Ashenvale's quests left out.
    local steps, leftOut = {}, {}
    for _, id in ipairs({ "p2201", "o2201", "t2201", "p2202", "o2202", "t2202" }) do steps[#steps + 1] = { kind = r.stops[id].kind, stop = id } end
    for _, id in ipairs({ "p2001", "o2001", "t2001", "p2002", "o2002", "t2002", "p2003", "o2003", "t2003" }) do leftOut[#leftOut + 1] = { stop = id, why = "x" } end
    a.answer, a.leftOut = steps, leftOut
    r.ai = { state = "asking", id = "ai1" }
    ns.Route:OnResult({ id = "ai1", ok = true, model = "Test AI", data = { steps = steps, leftOut = leftOut, steer = ${AVOID} } })
    a.kinds, a.source, a.refused = KINDS(r), r.source, r.aiXp and r.aiXp.refused or false
    a.barrens = HAS(r, "^%a21")
    RESULT = ns.Json.Encode(a)`, {}, WORLD);
  assert.equal(out.source, 'local');
  assert.ok(out.refused, 'refused: it leaves out Ashenvale\'s quests');
  assert.equal(out.barrens, false, 'the route\'s own order, without the Barrens');
  assert.match(out.kinds, /^pickup:p2001,.*turnin:t2003,.*pickup:p220/);
  const app = checkPlan({ steps: out.answer, leftOut: out.leftOut, steer: { avoidZones: ['The Barrens'] } }, out.payload);
  assert.equal(app.xpRates.keptLocal, true);
  assert.equal(app.xpRates.why, 'leftOut');
  assert.ok(!app.steps.some((st) => /^[pot]21/.test(st.stop || '')), 'the app\'s fallback is the steered own order too');
  assert.ok(!app.steps.some((st) => st.kind === 'fly' && st.to === 2), 'nor its flight to the Crossroads');
});

test('the steer holds for a plan again and a re-sort until the notes change; new notes wait for the AI; no answer: the view says so', () => {
  const out = json(FLIGHTS + `
    ns.Route:SetNotes("Avoid the Barrens")
    local r = PLAN(true)
    ANSWER(r, "ai1", ${AVOID}, "^%a21")
    local a = {}
    -- Plan again: the Barrens are not in the pool, the count shows, the zones ahead lose them.
    local r2 = PLAN(true)
    a.again = HAS(r2, "^%a21")
    a.excluded = r2.excluded.notes
    a.pool = r2.steerApplied.pool
    a.outlook = ns.Route:Diagnostics().outlook
    a.view = ns.RouteUI:ViewData().steer
    -- A re-sort elsewhere: still without them.
    GO(1413, 0.5, 0.36)
    ns.Route:Resort("test")
    a.resort = HAS(r2, "^%a21")
    -- New notes: the next plan has no steer until the AI answers; it fails.
    ns.Route:SetNotes("Stay in Ashenvale")
    a.changed = ns.RouteUI:ViewData().steer
    GO(1440, 0.5, 0.5)
    local r3 = PLAN(true)
    a.fresh = HAS(r3, "^%a21")
    a.steer3 = r3.steer or false
    r3.ai = { state = "asking", id = "ai3" }
    a.asking = ns.RouteUI:ViewData().steer
    ns.Route:OnResult({ id = "ai3", ok = false, text = "Error: timed out" })
    a.failed = ns.RouteUI:ViewData().steer
    RESULT = ns.Json.Encode(a)`, {}, WORLD);
  assert.equal(out.again, false);
  assert.equal(out.excluded, 4);
  assert.equal(out.pool, 4);
  // (No zone line for the Barrens; a flight point there may still serve a zone ahead: the route's own flights don't follow the steering.)
  assert.ok(!out.outlook.some((l) => /^\d+\. The Barrens\b/.test(l)), out.outlook.join('\n'));
  assert.equal(out.view, "Steering: Avoiding The Barrens. The route can't see other players.");
  assert.equal(out.resort, false);
  assert.equal(out.changed, "Steering: Avoiding The Barrens. The route can't see other players. Your steering changed: it applies from the next plan.");
  assert.equal(out.fresh, true, 'the old steer is not used for other notes');
  assert.equal(out.steer3, false);
  assert.equal(out.asking, 'Your steering is with the AI: it applies when the answer comes.');
  assert.equal(out.failed, "Your steering needs the AI: the route below doesn't use it yet");
});

test('onlyZones keeps the route in those zones; avoidQuests skips quests; horizonMinutes sets the plan\'s length', () => {
  const out = json(FLIGHTS + `
    ns.Route:SetNotes("Stay in Ashenvale")
    local r = PLAN(true)
    ANSWER(r, "ai1", { onlyZones = { "Ashenvale" }, applied = "Staying in Ashenvale." })
    local a = { only = KINDS(r), zones = {} }
    for _, s in pairs(r.stops) do a.zones[s.zone] = true end
    ns.Route:SetNotes("Skip Ashen Job 2, I have 30 minutes")
    r = PLAN(true)
    ANSWER(r, "ai2", { avoidQuests = { 2002 }, horizonMinutes = 30, applied = "Skipping Ashen Job 2, 30 minutes." })
    a.skipped = HAS(r, "^%a2002$")
    a.horizon = r.horizon
    local r2 = PLAN(true)
    a.horizon2, a.minutes2, a.payloadHorizon = r2.horizon, r2.minutes, ns.Route:Payload(r2).horizonMinutes
    a.skipped2 = HAS(r2, "^%a2002$")
    a.reason = ns.Route:RouteReason(r2, 2002, 0)
    RESULT = ns.Json.Encode(a)`, {}, WORLD);
  assert.deepEqual(Object.keys(out.zones), ['Ashenvale']);
  assert.doesNotMatch(out.only, /fly:/);
  assert.equal(out.skipped, false);
  assert.equal(out.horizon, 30);
  // A plan under it: its length, the steer's play time at most.
  assert.ok(out.horizon2 <= 30 && out.horizon2 - out.minutes2 >= 0 && out.horizon2 - out.minutes2 <= 1, `${out.horizon2} ${out.minutes2}`);
  assert.equal(out.payloadHorizon, out.horizon2);
  assert.equal(out.skipped2, false);
  assert.equal(out.reason, 'left out by your steering (quest)');
});

test('a complete quest whose hand-in the steer leaves out is not handed in by this route: it shows under "To hand in elsewhere"', () => {
  const out = json(FLIGHTS + `
    ADD_QUEST(2900, "Crossroads Report", 1413, 0.5, 0.3, true, 30)
    ns.Route:SetNotes("Avoid the Barrens")
    local r = PLAN(true)
    local a = { first = r.stops.t2900 ~= nil }
    ANSWER(r, "ai1", ${AVOID})
    a.handed = r.stops.t2900 ~= nil
    a.elsewhere = ns.Route.ElsewhereText(r) or false
    local r2 = PLAN(true)
    a.again = r2.stops.t2900 ~= nil
    a.elsewhere2 = ns.Route.ElsewhereText(r2) or false
    RESULT = ns.Json.Encode(a)`, {}, WORLD);
  assert.equal(out.first, true, 'before the steer was known');
  assert.equal(out.handed, false);
  assert.equal(out.elsewhere, 'To hand in elsewhere: Crossroads Report in The Barrens.');
  assert.equal(out.again, false);
  assert.equal(out.elsewhere2, 'To hand in elsewhere: Crossroads Report in The Barrens.');
});

test('the AI\'s instructions describe the notes, the steer and its answer; the message carries the notes as plain text', () => {
  const sys = buildRouteSystem('en');
  assert.match(sys, /- "playerNotes" \(only when the player wrote some\): the player's steering of this route, in their own words\. It is limited to zones, quests, play time and the order/);
  assert.match(sys, /Anything else \(other players, what happens in the world, anything that is not routing\) is not something a route can do: say so in the steer's "applied"\./);
  assert.match(sys, /- With "playerNotes", answer with a "steer" too: "avoidZones"/);
  assert.match(sys, /"horizonMinutes" \(only when the player says how long they will play, 15 to 240\)/);
  assert.match(sys, /"steer":\{"avoidZones":\["\.\.\."\],"onlyZones":\["\.\.\."\],"avoidGivers":\["\.\.\."\],"avoidTitles":\["\.\.\."\],"avoidQuests":\[0\],"horizonMinutes":0,"applied":"\.\.\."\}\}/);
  assert.match(buildRouteSystem('es'), /"advice" and the steer's "applied" in Spanish/);
  const msg = buildRouteMessage({ stops: [], playerNotes: 'Avoid\u0007 *Blasted* Lands' });
  assert.match(msg, /"playerNotes":"Avoid Blasted Lands"/);
  assert.equal(typeof xpPerHour, 'function');
  assert.equal(AI_LEFT_SHARE, 0.1);
});

// The owner's case of 1.29.2: "Skip quests from Field Captain Arunnel" while
// none of his quests was in the stops. Givers and titles are rules for every
// later pool: by the character, Scouting the Coast from Field Captain
// Arunnel and Feralas Mission II from another giver; in the log, a complete
// quest handed in to Arunnel and Feralas Mission Debrief.
const ARUNNEL = `
  OFFER(2301, "Scouting the Coast", 1440, 55, 52, 30)
  NPCS[42301].name = "Field Captain Arunnel"
  OFFER(2302, "Feralas Mission II", 1440, 55, 48, 30)
  ADD_QUEST(2900, "Arunnel's Report", 1440, 0.53, 0.53, true, 30)
  NPCS[9000 + 2900].name = "Field Captain Arunnel"
  ADD_QUEST(2901, "Feralas Mission Debrief", 1440, 0.56, 0.5, false, 30)
`;
const ARUNNEL_STEER = `{ avoidGivers = { "captain ARUNNEL", "Ab" }, avoidTitles = { "feralas mission" },
  applied = "Skipping quests from Field Captain Arunnel." }`;

test('avoidGivers leaves out a pick-up whose giver has the name in it, whole, never a quest in the log; avoidTitles leaves out a part of a title, pick-ups and log quests alike; from the AI\'s answer and every plan after (the addon and the app)', () => {
  const out = json(FLIGHTS + `
    ns.Route:SetNotes("Skip quests from Field Captain Arunnel and the Feralas Missions")
    local r = PLAN(true)
    local function state(x) return { HAS(x, "^%a2301$"), HAS(x, "^%a2302$"), x.stops.t2900 ~= nil, HAS(x, "^%a2901$") } end
    local a = { payload = ns.Route:Payload(r), before = state(r) }
    ANSWER(r, "ai1", ${ARUNNEL_STEER})
    a.after = state(r)
    local kept = ns.Core:CharData().routeSteer.steer
    a.kept = { givers = kept.avoidGivers, titles = kept.avoidTitles, dropped = kept.dropped, v = kept.v }
    -- Plan again: out of the pool.
    local r2 = PLAN(true)
    a.again = state(r2)
    a.why = { ns.Route:RouteReason(r2, 2301, 0), ns.Route:RouteReason(r2, 2302, 0), ns.Route:RouteReason(r2, 2901, 0) }
    a.excluded = r2.excluded.notes
    local d = ns.Route:Diagnostics()
    a.diag, a.nearby, a.applied = d.steer, d.nearbyLeftOut, d.steerApplied
    a.view = ns.RouteUI:ViewData().steer
    a.payload2 = ns.Route:Payload(r2)
    RESULT = ns.Json.Encode(a)`, {}, WORLD + ARUNNEL);
  assert.deepEqual(out.before, [true, true, true, true], 'all planned before the steer');
  assert.deepEqual(out.after, [false, false, true, false], 'the hand-in to Arunnel of a quest in the log stays');
  assert.deepEqual(out.kept, { givers: ['captain ARUNNEL'], titles: ['feralas mission'], dropped: ['avoidGivers: Ab (too short)'], v: 2 });
  assert.deepEqual(out.again, [false, false, true, false]);
  assert.deepEqual(out.why, ['left out by your steering (giver captain ARUNNEL)', 'left out by your steering (title feralas mission)',
    'left out by your steering (title feralas mission)']);
  assert.equal(out.excluded, 3);
  assert.equal(out.diag, 'avoid givers: captain ARUNNEL; avoid titles: feralas mission; applied: Skipping quests from Field Captain Arunnel.; dropped: avoidGivers: Ab (too short)');
  assert.ok(!out.nearby.some((l) => /^p230[12] /.test(l)), out.nearby.join('\n'));
  assert.match(out.applied, /, 4 out of the pool$/, 'the stops: p2301, p2302, o2901, t2901');
  assert.equal(out.view, 'Steering: Skipping quests from Field Captain Arunnel. Skipping quests whose title has "feralas mission".',
    'the giver its sentence names is not said again; the title it doesn\'t name is');
  assert.deepEqual(out.payload2.steer, { avoidGivers: ['captain ARUNNEL'], avoidTitles: ['feralas mission'], applied: 'Skipping quests from Field Captain Arunnel.' });
  // The app: the AI's own steer, its order with every stop: the same stops go.
  const plan = out.payload;
  const answer = { steps: plan.stops.map((s) => ({ kind: s.kind, stop: s.id })),
    steer: { avoidGivers: ['captain ARUNNEL', 'Ab'], avoidTitles: ['feralas mission'], applied: 'Skipping quests from Field Captain Arunnel.' } };
  const app = checkPlan(answer, plan);
  const left = (steps) => steps.filter((st) => /^[pot]230[12]$|^[pot]2901$/.test(st.stop || '')).map((st) => st.stop);
  assert.deepEqual(left(app.steps), []);
  assert.ok(app.steps.some((st) => st.stop === 't2900'), 'the hand-in to Arunnel stays');
  assert.equal(app.dropped.find((d) => d.why === 'left out by the steering').n, plan.stops.filter((s) => /^[pot]230[12]$|^[ot]2901$/.test(s.id)).length);
  assert.deepEqual(app.steer, { avoidGivers: ['captain ARUNNEL'], avoidTitles: ['feralas mission'], applied: 'Skipping quests from Field Captain Arunnel.',
    dropped: ['avoidGivers: Ab (too short)'] });
  // The addon's kept steer, carried by the request: kept by the app too, whatever the AI says.
  const plan2 = out.payload2;
  const stops2 = new Map(plan2.stops.map((s) => [s.id, s]));
  const kept = validateSteer({ steer: { avoidZones: ['Ashenvale'] } }, plan2, stops2, new Map());
  assert.deepEqual(kept, { steer: { avoidGivers: ['captain ARUNNEL'], avoidTitles: ['feralas mission'], applied: 'Skipping quests from Field Captain Arunnel.' }, dropped: [] });
});

test('a steer kept before givers and titles existed (no version) is not used: the same notes go to the AI again, and its answer is kept with version 2', () => {
  const out = json(FLIGHTS + `
    ns.Route:SetNotes("Avoid the Barrens. Skip quests from Field Captain Arunnel")
    -- Kept by addon 1.29.2: these notes, a zone, and the AI's sentence of then.
    ns.Core:CharData().routeSteer = { notes = "avoid the barrens. skip quests from field captain arunnel",
      steer = { avoidZones = { "The Barrens" }, applied = "Avoiding The Barrens. No quest from Field Captain Arunnel is in this route." } }
    -- (The same steer with the version would be used: only the version keeps it out.)
    ns.Core:CharData().routeSteer.steer.v = 2
    local control = ns.Route:SteerFor(ns.Route:Notes()) ~= nil
    ns.Core:CharData().routeSteer.steer.v = nil
    local r = PLAN(true)
    local p = ns.Route:Payload(r)
    local a = { control = control, steer = r.steer or false, barrens = HAS(r, "^%a21"), sent = p.steer or false, notes = p.playerNotes or false,
      view = ns.RouteUI:ViewData().steer }
    ANSWER(r, "ai1", { avoidZones = { "The Barrens" }, avoidGivers = { "Field Captain Arunnel" },
      applied = "Skipping quests from Field Captain Arunnel. Avoiding The Barrens." }, "^%a21")
    local kept = ns.Core:CharData().routeSteer.steer
    a.kept = { v = kept.v, givers = kept.avoidGivers, zones = kept.avoidZones }
    local r2 = PLAN(true)
    a.steer2 = { v = r2.steer and r2.steer.v or false, givers = r2.steer and r2.steer.avoidGivers or false }
    a.barrens2 = HAS(r2, "^%a21")
    a.sent2 = ns.Route:Payload(r2).steer
    a.view2 = ns.RouteUI:ViewData().steer
    RESULT = ns.Json.Encode(a)`, {}, WORLD + ARUNNEL);
  assert.equal(out.control, true, 'kept for these notes');
  assert.equal(out.steer, false, 'not used');
  assert.equal(out.barrens, true);
  assert.equal(out.sent, false, 'the request carries the notes without a steer: the AI makes a new one');
  assert.equal(out.notes, 'Avoid the Barrens. Skip quests from Field Captain Arunnel');
  assert.equal(out.view, "Your steering needs the AI: the route below doesn't use it yet");
  assert.deepEqual(out.kept, { v: 2, givers: ['Field Captain Arunnel'], zones: ['The Barrens'] });
  assert.deepEqual(out.steer2, { v: 2, givers: ['Field Captain Arunnel'] });
  assert.equal(out.barrens2, false);
  assert.deepEqual(out.sent2, { avoidZones: ['The Barrens'], avoidGivers: ['Field Captain Arunnel'],
    applied: 'Skipping quests from Field Captain Arunnel. Avoiding The Barrens.' });
  assert.equal(out.view2, 'Steering: Skipping quests from Field Captain Arunnel. Avoiding The Barrens.');
});

test('givers and titles are checked the same way by the addon and the app: cleaned, too short dropped, cut at 40 letters, once in any capitals; a steer of them alone holds; matching is a plain part in any capitals', () => {
  const out = json(`
    local V = ns.Route.ValidateSteer
    local a = {}
    a.names = V({ avoidGivers = { "Ab", "  Field |cffff0000Captain|r   Arunnel  ", "field captain ARUNNEL", 42, "" },
      avoidTitles = { "Feralas Mission", string.rep("\\195\\156", 45), "Mission " .. string.rep("x", 40), "a.b(" } }, {}, {})
    a.alone = V({ avoidTitles = { "Feralas Mission" } }, {}, {})
    a.short = V({ avoidGivers = { "Ab" } }, {}, {}) or false
    local W = ns.Route.SteerWhy
    local steer = { avoidGivers = { "captain ARUNNEL" }, avoidTitles = { "a.b(" } }
    a.why = { W(steer, { kind = "pickup", giver = "Field Captain Arunnel" }) or false, W(steer, { kind = "turnin", giver = "Field Captain Arunnel" }) or false,
      W(steer, { kind = "objective", title = "Try A.B( Here" }) or false, W(steer, { kind = "pickup", title = "aXb(" }) or false }
    RESULT = ns.Json.Encode(a)`);
  const longTitle = 'Ü'.repeat(40);
  const expected = { avoidGivers: ['Field Captain Arunnel'], avoidTitles: ['Feralas Mission', longTitle, `Mission ${'x'.repeat(32)}`, 'a.b('],
    dropped: ['avoidGivers: Ab (too short)', 'avoidGivers: ? (not a name)', 'avoidGivers: ? (too short)'] };
  assert.deepEqual(out.names, expected);
  assert.deepEqual(out.alone, { avoidTitles: ['Feralas Mission'] });
  assert.equal(out.short, false, 'nothing holds: no steer');
  assert.deepEqual(out.why, ['giver captain ARUNNEL', false, 'title a.b(', false], 'a giver only on a pick-up; a title as plain text, not a pattern');
  // The app.
  const raw = { avoidGivers: ['Ab', '  Field |cffff0000Captain|r   Arunnel  ', 'field captain ARUNNEL', 42, ''],
    avoidTitles: ['Feralas Mission', 'Ü'.repeat(45), `Mission ${'x'.repeat(40)}`, 'a.b('] };
  const v = validateSteer({ steer: raw }, { playerNotes: 'x', stops: [] }, new Map(), new Map());
  const { dropped, ...rules } = expected;
  assert.deepEqual(v, { steer: rules, dropped });
  assert.equal(validateSteer({ steer: { avoidTitles: ['Feralas Mission'] } }, { playerNotes: 'x' }, new Map(), new Map()).steer.avoidTitles[0], 'Feralas Mission');
  assert.deepEqual(validateSteer({ steer: { avoidGivers: ['Ab'] } }, { playerNotes: 'x' }, new Map(), new Map()), { steer: null, dropped: ['avoidGivers: Ab (too short)'] });
  assert.equal(steerName('x'.repeat(39) + ' yz'), 'x'.repeat(39), 'cut, then trimmed');
  const ex = steerExcludes({ avoidGivers: ['captain ARUNNEL'], avoidTitles: ['a.b('] });
  assert.deepEqual([ex({ kind: 'pickup', giver: 'Field Captain Arunnel' }), ex({ kind: 'turnin', giver: 'Field Captain Arunnel' }),
    ex({ kind: 'objective', title: 'Try A.B( Here' }), ex({ kind: 'pickup', title: 'aXb(' })], [true, false, true, false]);
});

test('the AI is told to fill givers and titles from the notes even when none of those quests is in the stops, and that avoidQuests is only for the stops', () => {
  const sys = buildRouteSystem('en');
  assert.match(sys, /"avoidGivers" \(the names of quest givers whose quests the player wants to skip/);
  assert.match(sys, /"avoidTitles" \(the titles of quests the player wants to skip, or the part of a title several quests share, such as "Feralas Mission"\), each at least 4 characters/);
  assert.match(sys, /fill them from the notes even when none of those quests is in the stops, because the addon applies them to every later plan/);
  assert.match(sys, /"avoidQuests" \(the ids of quests in the stops the player wants to skip: only quests in the stops;/);
  assert.match(sys, /"applied": one short sentence saying what is skipped and avoided, and what a route can't do \(for example "Skipping quests from Field Captain Arunnel\. Avoiding Blasted Lands\./);
  assert.match(sys, /which quests to skip \(by name, by their quest giver or by a part of their title\)/);
});

// Border Job: given at Ashenvale (2, 2), its creatures at (95, 95), taken
// back by its giver or by a clerk in Orgrimmar, the one nearest its work:
// its hand-in stop stands at the giver (who takes it back too), in
// Ashenvale, but QuestieDB's ender is in Orgrimmar.
const BORDER = `
  NPCS[46000] = { name = "Border Giver", friendlyToFaction = "H", spawns = { [331] = { { 2, 2 } } } }
  NPCS[46001] = { name = "Orgrimmar Clerk", friendlyToFaction = "H", spawns = { [1637] = { { 2, 2 } } } }
  NPCS[46002] = { name = "Border Beast", spawns = { [331] = { { 95, 95 }, { 96, 95 } } } }
  QUESTS[2300] = QUEST_ROW("Border Job", 331, 30, 46000, { objectives = { { { 46002 } } }, finishedBy = { { 46000, 46001 } } })
`;

test('one steer rule after the plan as at plan time: a quest to pick up goes whole when its ender\'s zone or a target area is avoided, though its stops stand elsewhere: the steer the AI brings, the AI\'s order, the app', () => {
  const out = json(FLIGHTS + `
    ns.Route.FILL_SHARE = 0
    ns.Route:SetNotes("Avoid Orgrimmar")
    local r = PLAN(true)
    local a = { stops = { r.stops.p2300 and r.stops.p2300.zone or false, r.stops.o2300 and r.stops.o2300.zone or false,
      r.stops.t2300 and r.stops.t2300.zone or false }, fz = r.needs[2300] and r.needs[2300].fz or false }
    local p = ns.Route:Payload(r)
    for _, s in ipairs(p.stops) do if s.quest == 2300 then a[s.id] = { s.workZones or false, s.handInZone or false } end end
    a.payload = p
    local steer = { avoidZones = { "Orgrimmar" } }
    -- The AI's order (all of it) checked against the steer: Border Job's steps dropped as steered.
    local steps = {}
    for _, st in ipairs(r.steps) do if st.stop then steps[#steps + 1] = { kind = st.kind, stop = st.stop } end end
    a.answer = steps
    r.steer = steer
    local checked, dropped = ns.Route.CheckAnswer({ steps = steps }, r, {}, {})
    a.checked = 0
    for _, st in ipairs(checked) do if st.stop and st.stop:match("2300$") then a.checked = a.checked + 1 end end
    a.dropped = dropped["left out by the steering"] or 0
    -- The steer applied to the plan: gone whole.
    r.steer = nil
    a.removed = {}
    for id in pairs(ns.Route.SteerPlan(r, steer)) do if id:match("2300$") then a.removed[#a.removed + 1] = id end end
    table.sort(a.removed)
    RESULT = ns.Json.Encode(a)`, {}, WORLD + BORDER);
  assert.deepEqual(out.stops, ['Ashenvale', 'Ashenvale', 'Ashenvale'], 'all its stops in Ashenvale');
  assert.equal(out.fz, 'Orgrimmar');
  assert.deepEqual(out.p2300, [false, 'Orgrimmar'], 'the app is sent the zone its stops don\'t show, on its pick-up');
  assert.deepEqual(out.o2300, [false, false], 'its other stops: nothing more');
  assert.equal(out.checked, 0);
  assert.equal(out.dropped, 3);
  assert.deepEqual(out.removed, ['o2300', 'p2300', 't2300']);
  // The app: the same rule by the zones it is sent.
  const app = checkPlan({ steps: out.answer, steer: { avoidZones: ['Orgrimmar'] } }, out.payload);
  assert.ok(!app.steps.some((st) => /2300$/.test(st.stop || '')), JSON.stringify(app.steps));
  assert.deepEqual(app.dropped.find((d) => d.why === 'left out by the steering'), { why: 'left out by the steering', n: 3 });
});

test('one steer rule: a re-sort, and a quest picked up after the plan whose work QuestieDB puts in an avoided zone, though the game places it elsewhere', () => {
  const run = (locale) => json(FLIGHTS + `
    ns.Route.FILL_SHARE = 0
    local r = PLAN(true)
    r.steer = { avoidZones = { "Orgrimmar" } }
    ns.Route:Resort("test")
    local a = { resorted = r.stops.p2300 ~= nil or r.stops.o2300 ~= nil or r.stops.t2300 ~= nil }
    -- Picked up: the Clerk's quest, its work in Orgrimmar by QuestieDB (most of its rats), the game's place in
    -- Ashenvale by the two rats there (kept: a target spawns there), handed in at the Border Giver.
    UIMAP[2310] = 1440
    ONMAP[1440] = { { questID = 2310, x = 0.6, y = 0.5 } }
    ACCEPT(2310, "Clerk's Errand", 30)
    a.added = r.stops.o2310 ~= nil
    a.stale = ns.Route:StaleText(r) or false
    RESULT = ns.Json.Encode(a)`, { LOCALE: locale }, WORLD + BORDER + `
    NPCS[46003] = { name = "City Rat", spawns = { [1637] = { { 50, 50 }, { 51, 50 }, { 52, 50 }, { 50, 51 } }, [331] = { { 60, 50 }, { 61, 50 } } } }
    QUESTS[2310] = QUEST_ROW("Clerk's Errand", 1637, 30, 46000, { objectives = { { { 46003 } } }, finishedBy = { { 46000 } } })`);
  const en = run('enUS');
  assert.equal(en.resorted, false, 'the re-sort leaves Border Job out whole');
  assert.equal(en.added, false);
  assert.match(en.stale, /which your steering leaves out/);
});

test('one steer rule: a quest found on the way (a look) whose ender is in an avoided zone, though its stops stand elsewhere, is not added', () => {
  const run = (steer) => json(FLIGHTS + `
    ns.Route.FILL_SHARE = 0
    GO(1440, 0.01, 0.01, "Ashenvale")
    local r = PLAN(true)
    r.steer = ${steer}
    -- Its prerequisite done now: the look finds it (its giver 60 yd away).
    DONE[#DONE + 1] = 999; DONE_SET[999] = true
    ns.Route:StartLook()
    for i = 1, 800 do if not ns.Route.looking then break end RUN_FRAMES(1) end
    local p = r.stops.p2330
    RESULT = ns.Json.Encode({ added = p ~= nil, t = r.stops.t2330 and r.stops.t2330.zone or false })`, {}, WORLD + `
    NPCS[46020] = { name = "Corner Giver", friendlyToFaction = "H", spawns = { [331] = { { 2, 2 } } } }
    NPCS[46021] = { name = "Orgrimmar Clerk", friendlyToFaction = "H", spawns = { [1637] = { { 2, 2 } } } }
    NPCS[46022] = { name = "Far Corner Beast", spawns = { [331] = { { 95, 95 }, { 96, 95 } } } }
    QUESTS[2330] = QUEST_ROW("Corner Job", 331, 30, 46020, { objectives = { { { 46022 } } }, finishedBy = { { 46020, 46021 } } })
    QUESTS[2330].preQuestSingle = { 999 }`);
  assert.deepEqual(run('nil'), { added: true, t: 'Ashenvale' }, 'without the steer: added, handed in at its giver');
  assert.deepEqual(run('{ avoidZones = { "Orgrimmar" } }'), { added: false, t: false });
});

test('a plan under a steer with a play time is rated over that play time, not past it, however far the character has gone', () => {
  const out = json(FLIGHTS + `
    ns.Route:SetNotes("I have 30 minutes")
    ANSWER(PLAN(true), "ai1", { horizonMinutes = 30, applied = "30 minutes." })
    local r = PLAN(true)
    local a = { horizon = r.horizon, max = r.horizonMax, steer = r.steer and r.steer.horizonMinutes }
    GO(1440, 0.05, 0.05)
    ANSWER(r, "ai2")
    a.rates, a.diag = r.aiRates, ns.Route:Diagnostics().aiRates
    RESULT = ns.Json.Encode(a)`, {}, WORLD);
  assert.equal(out.steer, 30);
  assert.equal(out.max, 30);
  assert.ok(out.rates.ownMinutes > 30, JSON.stringify(out));
  assert.equal(out.rates.over, 30);
  assert.match(out.diag, /, over 30 min$/);
});
