// Profession quests in the quest route (Route.lua, QuestHelp.lua): a quest
// that needs a profession the character cannot use, or a profession quest
// that names no rank, stays out of the route; and a step with no place
// never holds the route up (Route.LocalOrder, Route.CheckAnswer, the
// waypoint, and checkPlan in the app).
import test from 'node:test';
import assert from 'node:assert/strict';
import { runLua } from './helpers.js';
import { checkPlan, repairUnplaced } from '../src/route.js';
import { BOOT, ROUTE_FILES, ROUTE_PRELUDE } from './route-game.js';

const lua = (script, globals = {}, before = '') => runLua(before + BOOT + script, globals, ROUTE_FILES, ROUTE_PRELUDE);
const json = (script, globals, before) => JSON.parse(lua(script, globals, before));

// The owner's case: "Winter Frontier Fishery" in the log (header: a zone),
// "Fish up 10 Winter Squid...", an item QuestieDB knows no source for, no map
// point; the character has Blacksmithing 216 and Fishing 1.
const FISHERY = `
  for k in pairs(QUESTS) do QUESTS[k] = nil end
  LOG = {}
  LEVEL = 48
  MAP, POS, ZONE, SUBZONE = 1440, { 0.5, 0.5 }, "Ashenvale", "Camp"
  SKILLS = {
    { skillName = "Professions", isHeader = true },
    { skillName = "Blacksmithing", skillRank = 216, skillMaxRank = 300 },
    { skillName = "Mining", skillRank = 251, skillMaxRank = 300 },
    { skillName = "Secondary Skills", isHeader = true },
    { skillName = "Fishing", skillRank = 1, skillMaxRank = 75 },
  }
  C_SkillInfo = { GetNumSkillLines = function() return #SKILLS end, GetSkillLineInfo = function(i) return SKILLS[i] end }
  function SKILL(name, rank)
    for i = #SKILLS, 1, -1 do if SKILLS[i].skillName == name then table.remove(SKILLS, i) end end
    if rank then SKILLS[#SKILLS + 1] = { skillName = name, skillRank = rank, skillMaxRank = 300 } end
  end
  ADD_QUEST(500, "Camp Work", 1440, 0.52, 0.50, false, 48)
  ADD_QUEST(91610, "Winter Frontier Fishery", 1440, 0.55, 0.50, false, 48)
  UIMAP[91610] = nil
  for i = #ONMAP[1440], 1, -1 do if ONMAP[1440][i].questID == 91610 then table.remove(ONMAP[1440], i) end end
  QUESTS[91610].objectives = { nil, nil, { { 9161 } } }
  ITEMS[9161] = { name = "Raw Winter Squid" }
  GOALS[91610] = "Fish up 10 Winter Squid for Kurll at Valormok."
  function STOPS(r) local out = {} for id in pairs(r.stops) do out[#out + 1] = id end table.sort(out) return table.concat(out, ",") end
`;

test('a fishing quest that names no rank is left out, with Fishing 1 and with Fishing 150; the option brings it back', () => {
  const run = (locale, script = '') => json(`
    ${script}
    local r = PLAN(true)
    local d = ns.Route:Diagnostics()
    RESULT = ns.Json.Encode({ stops = STOPS(r), profession = r.excluded.profession or 0, skipped = d.professionSkipped or false,
      left = ns.RouteUI:ViewData().leftOut or "", option = ns.L.ROUTE_OPT_PROFESSIONS, noSource = r.excluded.noSource or 0 })`, { LOCALE: locale }, FISHERY);
  const en = run('enUS');
  assert.equal(en.stops, 'o500,t500');
  assert.equal(en.profession, 1);
  assert.deepEqual(en.skipped, ['91610 Winter Frontier Fishery is a Fishing quest: left for you to do, the route does not plan it']);
  assert.match(en.left, /Profession quests left out: Winter Frontier Fishery is a Fishing quest: left for you to do, the route does not plan it\./);
  assert.match(en.left, /1 profession/);
  assert.equal(en.option, 'Leave out quests that need a profession you have not trained');
  const kept = run('enUS', 'SKILL("Fishing", 150)');
  assert.equal(kept.stops, 'o500,t500', 'no rank named: left out whatever the skill');
  // With the option off it is a quest like any other: its squid comes from no place in the
  // world (QuestieDB knows no source for it), so only its hand-in is planned, once complete.
  const off = run('enUS', 'ns.Route:SetOption("professions", false)');
  assert.equal(off.stops, 'o500,t500');
  assert.equal(off.profession, 0);
  assert.equal(off.noSource, 1);
  // Spanish: the client's word list ("Pesca ...") and the texts.
  const es = run('esES', 'GOALS[91610] = "Pesca 10 calamares de invierno para Kurll en Valormok."');
  assert.equal(es.stops, 'o500,t500');
  assert.match(es.left, /Misiones de profesión fuera de la ruta: Winter Frontier Fishery es una misión de Pesca: queda para que la hagas tú, la ruta no la planea\./);
  assert.equal(es.option, 'Dejar fuera las misiones que piden una profesión que no tienes entrenada');
  // The English words are not the Spanish client's: not a fishing quest, its squid from no place.
  const esEnglish = run('esES');
  assert.equal(esEnglish.stops, 'o500,t500');
  assert.equal(esEnglish.profession, 0);
  assert.equal(esEnglish.noSource, 1);
});

test('the words alone are not enough: an item with a known source, or a fisherman, keeps the quest', () => {
  const out = json(`
    local r = PLAN(true)
    RESULT = ns.Json.Encode({ stops = STOPS(r), skipped = ns.Route:Diagnostics().professionSkipped or {}, noSource = r.excluded.noSource or 0 })`, {}, FISHERY + `
    NPCS[9162] = { name = "Murloc", spawns = { [331] = { { 60, 60 } } } }
    ITEMS[9161] = { name = "Raw Winter Squid", npcDrops = { 9162 } }
    ADD_QUEST(930, "The Fisherman's Friend", 1440, 0.56, 0.50, false, 48)
    QUESTS[930].objectives = { nil, nil, { { 9301 } } }
    ITEMS[9301] = { name = "Old Boot" }
    GOALS[930] = "Bring the fisherman's old boot back to Kurll."
  `);
  assert.match(out.stops, /o91610/, 'the squid drops from a creature: not a fishing quest');
  // Not a profession quest; its boot comes from no place in the world: only its hand-in, once complete.
  assert.ok(!out.skipped.some((l) => /^930 /.test(l)), '"fisherman\'s" is not the word "fish"');
  assert.doesNotMatch(out.stops, /930/);
  assert.equal(out.noSource, 1);
});

test('a stated rank: kept when the character meets it, left out under it or without the profession', () => {
  const run = (script) => json(`
    ${script}
    local r = PLAN(true)
    local d = ns.Route:Diagnostics()
    RESULT = ns.Json.Encode({ stops = STOPS(r), skipped = d.professionSkipped or false })`, {}, FISHERY + `
    QUESTS[91610] = nil
    ADD_QUEST(920, "Smith Job", 1440, 0.56, 0.50, false, 48)
    QUESTS[920].requiredSkill = { 164, 200 }
  `);
  assert.match(run('').stops, /o920/);
  const under = run('QUESTS[920].requiredSkill = { 164, 250 }');
  assert.doesNotMatch(under.stops, /920/);
  assert.deepEqual(under.skipped, ['920 Smith Job needs Blacksmithing 250: you have 216']);
  const none = run('SKILL("Blacksmithing")');
  assert.deepEqual(none.skipped, ['920 Smith Job needs Blacksmithing 200: you have 0']);
});

test('a profession header names no rank: left out though the character has it, and a complete one keeps its hand-in', () => {
  const out = json(`
    local r = PLAN(true)
    RESULT = ns.Json.Encode({ stops = STOPS(r), skipped = ns.Route:Diagnostics().professionSkipped or false })`, {}, FISHERY + `
    QUESTS[91610] = nil
    LOG[#LOG + 1] = { header = "Blacksmithing" }
    LOG[#LOG + 1] = { id = 5301, title = "The Art of the Armorsmith", level = 46 }
    QUESTS[5301] = QUEST_ROW("The Art of the Armorsmith", 331, 46, 9500, { finishedBy = { { 9500 } } })
    LOG[#LOG + 1] = { id = 2757, title = "Booty Bay or Bust!", level = 46 }
    QUESTS[2757] = QUEST_ROW("Booty Bay or Bust!", 331, 46, 9500, { finishedBy = { { 9500 } } })
    COMPLETE[2757] = true
    NEXT_WAYPOINT[2757] = { 1440, 0.58, 0.50 }
    NPCS[9500] = { name = "Smith", friendlyToFaction = "H", spawns = { [331] = { { 58, 50 } } } }
  `);
  assert.doesNotMatch(out.stops, /5301/);
  assert.match(out.stops, /t2757/);
  assert.deepEqual(out.skipped, ['5301 The Art of the Armorsmith is a Blacksmithing quest: left for you to do, the route does not plan it']);
});

test('a complete fishing quest keeps its hand-in', () => {
  const out = json(`
    local r = PLAN(true)
    RESULT = ns.Json.Encode({ stops = STOPS(r) })`, {}, FISHERY + `
    COMPLETE[91610] = true
    NEXT_WAYPOINT[91610] = { 1440, 0.60, 0.50 }
  `);
  assert.match(out.stops, /t91610/);
});

test('a look after a hand-in does not add a fishing quest the plan would leave out; with the option off, not without a place for its work either', () => {
  const run = (script = '') => json(`
    ${script}
    local r = PLAN(true)
    local a = { before = r.stops.p701 ~= nil }
    TURN_IN_LAGGING(700)
    RUN_FRAMES(math.floor(5 / 0.016) + 1)
    a.after = r.stops.p701 ~= nil
    a.looks = r.looks and r.looks.n or 0
    RESULT = ns.Json.Encode(a)`, {}, FISHERY + `
    ADD_QUEST(700, "Home on the Range", 1440, 0.50, 0.52, true, 48)
    NPCS[9700].spawns = { [331] = { { 51, 50 } } }
    NEXT_WAYPOINT[700] = { 1440, 0.51, 0.50 }
    -- Its giver 50 yd away, in the zone, at the character's level, not in the log.
    NPCS[8700] = { name = "Kurll", friendlyToFaction = "H", spawns = { [331] = { { 51.25, 50 } } } }
    QUESTS[701] = QUEST_ROW("Squid Run", 331, 48, 8700, { preQuestSingle = { 700 }, objectives = { nil, nil, { { 9161 } } },
      objectivesText = { "Fish up 10 Winter Squid for Kurll." }, finishedBy = { { 8700 } } })
    QUESTS[701].requiredLevel = 40
    function TURN_IN_LAGGING(id)
      TURN_IN(id)
      for i, q in ipairs(DONE) do if q == id then table.remove(DONE, i) break end end
      DONE_SET[id] = nil
    end
  `);
  const on = run();
  assert.equal(on.before, false, 'not available before its prerequisite is handed in');
  assert.equal(on.looks, 1, 'the look ran');
  assert.equal(on.after, false, 'a Fishing quest is not added by a look');
  // With the option off it is a quest like any other, but its fish come from no place the
  // quest database knows: a look adds a quest only with its work.
  const off = run('ns.Route:SetOption("professions", false)');
  assert.equal(off.looks, 1);
  assert.equal(off.after, false, 'never only its pick-up');
});

test('a step with no place never comes first while a placed one waits: the local order, the AI\'s order and the waypoint', () => {
  const out = json(`
    local a = {}
    local P = ns.Route.Place
    local function s(id, kind, q, place, block) local p = place or { zone = "Ashenvale" }; p.id, p.kind, p.q, p.block = id, kind, q, block; return p end
    -- The unplaced objective is in the current zone's block, the placed hand-in in a later one.
    local order = {}
    for _, st in ipairs(ns.Route.LocalOrder({ s("o1", "objective", 1, nil, 1), s("o2", "objective", 2, P(1440, 52, 50), 1),
        s("t3", "turnin", 3, P(1413, 50, 50), 2) }, P(1440, 50, 50), {})) do
      if st.stop then order[#order + 1] = st.stop end
    end
    a.localOrder = table.concat(order, ",")
    -- The owner's plan, with the option off: the fishing objective has no place (its squid sold by
    -- a vendor QuestieDB doesn't place: a source, so its objective is planned, but no place for it).
    ns.Route:SetOption("professions", false)
    ITEMS[9161].vendors = { 9999 }
    local r = PLAN(true)
    a.planned = KINDS(r)
    a.current = r.steps[ns.Route:CurrentIndex(r)].stop
    -- The AI puts it first: moved after the placed steps.
    r.ai = { state = "asking", id = "ai1" }
    ns.Route:OnResult({ id = "ai1", ok = true, data = { steps = {
      { kind = "objective", stop = "o91610" }, { kind = "objective", stop = "o500" }, { kind = "turnin", stop = "t500" },
      { kind = "turnin", stop = "t91610" } } } })
    r = ns.Route:Current()
    a.ai = KINDS(r)
    a.dropped = r.dropped and r.dropped["addon: no place: moved last"] or 0
    -- Standing on it anyway: the waypoint shows the next step with a place.
    table.insert(r.steps, 1, table.remove(r.steps, (function() for i, st in ipairs(r.steps) do if st.stop == "o91610" then return i end end end)()))
    ns.Route:UpdateWaypoint()
    a.waypoint = ns.Route.waypointState
    a.at = WAYPOINT and WAYPOINT.position and string.format("%.2f", WAYPOINT.position.x) or tostring(WAYPOINT and WAYPOINT.x)
    RESULT = ns.Json.Encode(a)`, {}, FISHERY);
  assert.equal(out.localOrder, 'o2,t3,o1');
  assert.equal(out.current, 'o500');
  assert.match(out.planned, /objective:o500.*objective:o91610/);
  assert.match(out.ai, /^objective:o500,turnin:t500,objective:o91610/);
  assert.equal(out.dropped, 1);
  assert.equal(out.waypoint, 'set');
});

test('the app moves a step with no place after the placed ones', () => {
  const at = (zone, wx, wy) => ({ zone, c: 1, wx, wy });
  const plan = {
    at: at('Ashenvale', 2000, 2000),
    stops: [
      { id: 'o9', kind: 'objective', quest: 9, title: 'Fishery', zone: 'Ashenvale' },
      { id: 'o5', kind: 'objective', quest: 5, title: 'Camp Work', ...at('Ashenvale', 2080, 2000) },
      { id: 't5', kind: 'turnin', quest: 5, title: 'Camp Work', ...at('Ashenvale', 2200, 2000) },
      { id: 't9', kind: 'turnin', quest: 9, title: 'Fishery', ...at('Ashenvale', 2300, 2000) },
    ],
    flights: [],
    localOrder: [{ kind: 'objective', stop: 'o5' }, { kind: 'turnin', stop: 't5' }, { kind: 'objective', stop: 'o9' }, { kind: 'turnin', stop: 't9' }],
  };
  const r = checkPlan({ steps: [{ stop: 'o9' }, { stop: 'o5' }, { stop: 't5' }, { stop: 't9' }] }, plan);
  // After the last placed step; its own hand-in follows it (the order's repair).
  assert.deepEqual(r.steps.map((s) => s.stop), ['o5', 't5', 'o9', 't9']);
  assert.deepEqual(r.dropped.find((d) => d.why === 'no place: moved last'), { why: 'no place: moved last', n: 1 });
  const stops = new Map(plan.stops.map((s) => [s.id, s]));
  assert.equal(repairUnplaced([{ stop: 'o5' }, { stop: 'o9' }], stops).moved, 0, 'already last');
});
