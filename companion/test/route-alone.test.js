// Quests the player can't do alone stay out of the plan, though the game's
// tags or QuestieDB's fields don't say so at first sight (Route.lua,
// QuestHelp.lua):
//   - a dungeon quest, from outside its dungeon, however close its places are
//     (Route.KindRule, Route.InDungeon): the owner's Trouble at the Docks
//     (2026-12-30), whose creature stands in the cave before the dungeon;
//   - a quest for loot only elite creatures drop (QuestHelp.Kind);
//   - an escort whose trigger is named by where it ends, or that has none
//     (QuestHelp's escort words, Route.PickupOut).
// Each zone map is 4000 yd across: one map unit is 40 yd.
import test from 'node:test';
import assert from 'node:assert/strict';
import { runLua } from './helpers.js';
import { BOOT, ROUTE_FILES, ROUTE_PRELUDE } from './route-game.js';

const json = (script, globals = {}, before = '') => JSON.parse(runLua(before + BOOT + script, globals, ROUTE_FILES, ROUTE_PRELUDE));

// Level 30 at (30, 50) in Ashenvale. The camp: four quests at the character's
// level, given and handed in at (50, 50), their creatures at (60, 50). QUEST:
// one more, given and handed in at (x, y), its creatures at (bx, by), `count`
// of them to kill (8 when not said).
const WORLD = `
  for k in pairs(QUESTS) do QUESTS[k] = nil end
  LOG, COMPLETE, NEXT_WAYPOINT, UIMAP, ONMAP, OBJECTIVES = {}, {}, {}, {}, {}, {}
  LEVEL = 30
  MAP, POS, ZONE, SUBZONE = 1440, { 0.3, 0.5 }, "Ashenvale", ""
  function QUEST(id, name, level, x, y, bx, by, count, extra)
    NPCS[40000 + id] = { name = "Giver " .. id, friendlyToFaction = "H", spawns = { [331] = { { x, y } } } }
    NPCS[50000 + id] = { name = "Beast " .. id, spawns = { [331] = { { bx, by }, { bx + 1, by } } } }
    QUESTS[id] = QUEST_ROW(name, 331, level, 40000 + id, { objectives = { { { 50000 + id } } }, finishedBy = { { 40000 + id } },
      objectivesText = count and { "Kill " .. count .. " Beast " .. id } or nil })
    for k, v in pairs(extra or {}) do QUESTS[id][k] = v end
  end
  for i = 1, 4 do QUEST(3000 + i, "Camp " .. i, 30, 50, 50, 60, 50, 30) end
  INSIDE = false
  IsInInstance = function() if INSIDE then return true, "party" end return false, "none" end
  function IN_PLAN(r, q) return (r.stops["p" .. q] or r.stops["o" .. q] or r.stops["t" .. q]) ~= nil end
  function STATE(r, id) for _, st in ipairs(r.steps) do if st.stop == id then return tostring(st.state) .. (st.goneWhy and (":" .. st.goneWhy) or "") end end return "absent" end
  function SINCE(n) local out = {} for i = n + 1, #PRINTED do out[#out + 1] = PRINTED[i] end return out end
`;

// By the camp's creatures, every place within 120 yd of them: Trouble Below
// (3959), a dungeon quest by the game's tag, with its follow-up (3958), an
// ordinary quest; Old Watch (3104), elite and 4 levels below. In the log, there
// too: Deep Errand (3960), a dungeon quest, and Deep Report (3961), one complete.
const DEEP = `
  QUEST(3959, "Trouble Below", 30, 61, 52, 62, 52)
  QUEST(3958, "Trouble Above", 30, 61, 52, 62, 52, nil, { preQuestSingle = { 3959 } })
  QUEST(3104, "Old Watch", 26, 61, 48, 62, 48)
  TAGS[3104] = { tagID = 0, isElite = true }
  function DEEP_LOG(...)
    for _, id in ipairs({ ... }) do ADD_QUEST(id, id == 3960 and "Deep Errand" or "Deep Report", 1440, 0.61, 0.5, id == 3961, 30) end
  end
  function TAG(...) for _, id in ipairs({ ... }) do TAGS[id] = { tagID = 81 } end end
`;

test('a dungeon quest is neither picked up nor worked on from outside, though all its places are by the plan\'s own; counted by its kind, and why in both languages; a complete one is handed in', () => {
  const run = (locale) => json(`
    local r = PLAN(true)
    local a = { deep = IN_PLAN(r, 3959), after = IN_PLAN(r, 3958), log = IN_PLAN(r, 3960), complete = r.stops.t3961 ~= nil, elite = IN_PLAN(r, 3104),
      excluded = r.excluded, left = ns.Route:ExcludedText(r), why = { ns.Route:RouteReason(r, 3959, 0), ns.Route:RouteReason(r, 3960, 0) },
      line = ns.Route:Diagnostics().onWay }
    a.text = ns.Route.KindReason("dungeon")
    RESULT = ns.Json.Encode(a)`, { LOCALE: locale }, `${WORLD}${DEEP} DEEP_LOG(3960, 3961) TAG(3959, 3960, 3961)`);
  const en = run('enUS');
  assert.equal(en.elite, true, 'an easy elite quest at the same places is on the way');
  assert.deepEqual([en.deep, en.after, en.log], [false, false, false]);
  assert.equal(en.complete, true);
  assert.deepEqual(en.excluded, { dungeon: 2 });
  assert.equal(en.left, 'Left out: 2 dungeon.');
  assert.deepEqual(en.why, ['dungeon, only planned while you are inside it', 'dungeon, only planned while you are inside it']);
  assert.match(en.line, /elite: taken 1 \(3104\).*; dungeon: 2 left out \(3959, 3960\), planned only inside their dungeon$/);
  const es = run('esES');
  assert.equal(es.left, 'Fuera de la ruta: 2 de mazmorra.');
  assert.equal(es.text, 'de mazmorra, solo se planea mientras estás dentro');
});

test('picked up after the plan or found by a look, the same: a dungeon quest does not join from outside, and the note says why', () => {
  const run = (tag) => json(`
    local r = PLAN(true)
    r.stale = nil
    ${tag}
    UIMAP[3960], ONMAP[1440] = 1440, { { questID = 3960, x = 0.61, y = 0.5 } }
    ACCEPT(3960, "Deep Errand", 30)
    local a = { joined = r.stops.o3960 ~= nil, stale = ns.Route:StaleText(r) or false }
    GO(1440, 0.61, 0.52, "Ashenvale")
    r.looks = { n = 0, added = {} }
    a.looked = ns.Route:AddLooked(r, { { id = 3957, name = "Look Below", level = 30, kind = ns.QuestHelp.Kind(3957), giver = "Giver 3957",
      at = { zone = "Ashenvale", x = 61, y = 52 } } })
    RESULT = ns.Json.Encode(a)`, {}, `${WORLD}${DEEP}
    -- (Not in QuestieDB's pool: only the log and the look know them.)
    QUEST(3960, "Deep Errand", 30, 61, 50, 61, 50, nil, { requiredLevel = 60 })
    QUEST(3957, "Look Below", 30, 61, 52, 62, 52, nil, { requiredLevel = 60 })`);
  assert.deepEqual(run(''), { joined: true, stale: false, looked: true }, 'with no tag they join');
  const out = run('TAG(3957, 3960)');
  assert.deepEqual([out.joined, out.looked], [false, false]);
  assert.equal(out.stale, 'Out of date: you picked up Deep Errand. The route plans quests you can do alone: dungeon, only planned while you are inside it.');
});

test('a route saved by 1.47.0 with dungeon quests on the way drops them with a line in the chat: the pick-up, the work, what they open; not a complete one, and none while the character is inside', () => {
  const run = (locale) => json(`
    -- As that version left it: planned, their stops marked "dungeon".
    local r = PLAN(true)
    local a = { planned = { IN_PLAN(r, 3959), IN_PLAN(r, 3958), IN_PLAN(r, 3960), IN_PLAN(r, 3961) } }
    TAG(3959, 3960, 3961)
    for _, s in pairs(r.stops) do if s.q == 3959 or s.q == 3960 or s.q == 3961 then s.onWay, s.questKind = "dungeon", "dungeon" end end
    COMPLETE[3961], NEXT_WAYPOINT[3961] = true, { 1440, 0.66, 0.5 }
    local function states()
      local out = {}
      for _, id in ipairs({ "p3959", "o3959", "t3959", "p3958", "o3960", "t3960", "t3961" }) do out[#out + 1] = STATE(r, id) end
      return out
    end
    local n = #PRINTED
    INSIDE = true
    FIRE("QUEST_LOG_UPDATE")
    a.inside = states()
    INSIDE = false
    FIRE("QUEST_LOG_UPDATE")
    a.outside, a.chat, a.trigger = states(), SINCE(n), r.resorted and r.resorted.trigger
    n = #PRINTED
    FIRE("QUEST_LOG_UPDATE")
    a.again = #SINCE(n)
    a.line = ns.Route:Diagnostics().questTags
    -- And so does a new plan.
    local new = PLAN(true)
    a.new = { IN_PLAN(new, 3959), IN_PLAN(new, 3958), IN_PLAN(new, 3960), new.stops.t3961 ~= nil }
    RESULT = ns.Json.Encode(a)`, { LOCALE: locale }, `${WORLD}${DEEP} DEEP_LOG(3960) ADD_QUEST(3961, "Deep Report", 1440, 0.61, 0.5, false, 30)`);
  const en = run('enUS');
  assert.deepEqual(en.planned, [true, true, true, true]);
  assert.deepEqual(en.inside, ['nil', 'nil', 'nil', 'nil', 'nil', 'nil', 'nil']);
  assert.deepEqual(en.outside, ['gone:dungeon', 'gone:dungeon', 'gone:dungeon', 'gone:openerOut', 'gone:dungeon', 'gone:dungeon', 'nil']);
  assert.equal(en.trigger, 'elite', 're-sorted');
  assert.deepEqual([...en.chat].sort(), ['|cff66ccffForever AI:|r Route: Deep Errand left the route: dungeon, only planned while you are inside it.',
    '|cff66ccffForever AI:|r Route: Trouble Below left the route: dungeon, only planned while you are inside it.']);
  assert.equal(en.again, 0);
  assert.match(en.line, /left out of this plan: .*3959 dungeon \+0 still to pick up/);
  assert.match(en.line, /3960 dungeon \+0 in the log/);
  assert.deepEqual(en.new, [false, false, false, true]);
  const es = run('esES');
  assert.ok(es.chat.includes('|cff66ccffForever AI:|r Ruta: Trouble Below queda fuera de la ruta: de mazmorra, solo se planea mientras estás dentro.'), es.chat.join('\n'));
});

test('the hint names no dungeon quest from outside, one a saved route has included', () => {
  const out = json(`
    local r = PLAN(true)
    for _, st in ipairs(r.steps) do if st.kind ~= "objective" and not st.state then st.state = "done" else break end end
    local cur = r.stops[r.steps[ns.Route:CurrentIndex(r)].stop]
    GO(1440, 0.61, 0.52, "Ashenvale")
    r.hints = { { q = 3957, title = "Look Below", giver = "Giver 3957", place = ns.Route.NamedPlace({ zone = "Ashenvale", x = 61, y = 52 }), with = { { q = cur.q, names = "Beast" } } } }
    local a = { kind = cur.kind, plain = (ns.Route:Hint() or {}).q or false }
    TAG(3957)
    a.outside = ns.Route:Hint() or false
    INSIDE = true
    a.inside = (ns.Route:Hint() or {}).q or false
    RESULT = ns.Json.Encode(a)`, {}, `${WORLD}${DEEP} QUEST(3957, "Look Below", 30, 61, 52, 62, 52, nil, { requiredLevel = 60 })`);
  assert.deepEqual(out, { kind: 'objective', plain: 3957, outside: false, inside: 3957 });
});

test('inside a dungeon, only a quest whose objectives are in it: one out by the plan\'s work, a dungeon quest too, is not', () => {
  // Blackfathom Deeps (uiMap 221, QuestieDB's zone 719), its own quest 80 yd from the character.
  const out = json(`
    INSIDE = true
    GO(221, 0.5, 0.52, "Blackfathom Deeps")
    local r = PLAN(true)
    local a = { camp = r.stops.o3001 ~= nil, there = IN_PLAN(r, 3401), out = IN_PLAN(r, 3959), excluded = r.excluded.dungeon or 0,
      line = ns.Route:Diagnostics().onWay }
    -- Picked up now, its objective on the game's map: in here, then out by the camp's.
    UIMAP[3402], ONMAP[221] = 221, { { questID = 3402, x = 0.52, y = 0.5 } }
    ACCEPT(3402, "Deeper Trouble", 30)
    UIMAP[3960], ONMAP[1440] = 1440, { { questID = 3960, x = 0.61, y = 0.5 } }
    ACCEPT(3960, "Deep Errand", 30)
    a.joined = { r.stops.o3402 ~= nil, r.stops.o3960 ~= nil }
    RESULT = ns.Json.Encode(a)`, {}, `${WORLD}${DEEP}
    MAPS[221] = { name = "Blackfathom Deeps", mapType = 4, parentMapID = 1440, ox = 0, oy = 0, c = 48 }
    AREAS[719], AREA_OF[221] = "Blackfathom Deeps", 719
    C_Map.GetMapChildrenInfo = function(id, _, all)
      local out = {}
      local function add(p)
        for mid, m in pairs(MAPS) do
          if m.parentMapID == p then out[#out + 1] = { mapID = mid, name = m.name, mapType = m.mapType }; if all then add(mid) end end
        end
      end
      add(id)
      table.sort(out, function(a, b) return a.mapID < b.mapID end)
      return out
    end
    QUEST(3401, "Deep Trouble", 30, 50, 50, 70, 50)
    QUESTS[3401].zoneOrSort = 719
    NPCS[43401].spawns, NPCS[53401].spawns = { [719] = { { 50, 50 } } }, { [719] = { { 52, 50 } } }
    TAG(3401, 3402, 3959, 3960)`);
  assert.equal(out.camp, true, 'the camp is in the plan, Trouble Below by its work');
  assert.equal(out.there, true);
  assert.equal(out.out, false);
  assert.equal(out.excluded, 1);
  assert.match(out.line, /dungeon: taken 1 \(3401\); near but not worth it: 0; not near: 1 \(3959\)/);
  assert.deepEqual(out.joined, [true, false]);
});

// Loot, as QuestieDB has it: the creatures that drop the item, by their rank
// (1 elite, 2 rare elite, 3 boss, 4 rare), and what else gives it.
const LOOT = `
  for rank = 0, 4 do NPCS[70000 + rank] = { name = "Rank " .. rank, rank = rank, minLevel = 30, maxLevel = 30, spawns = { [331] = { { 62, 52 } } } } end
  function WANT(id, name, drops, item, extra, level)
    ITEMS[80000 + id] = { name = "Claw " .. id, npcDrops = drops }
    for k, v in pairs(item or {}) do ITEMS[80000 + id][k] = v end
    QUEST(id, name, level or 30, 61, 52, 62, 52, nil, { objectives = { nil, nil, { { 80000 + id } } }, objectivesText = { "Bring Claw " .. id .. " to Giver " .. id .. "." } })
    for k, v in pairs(extra or {}) do QUESTS[id][k] = v end
  end
`;

test('loot that only elite creatures drop makes an elite quest; one other source, a creature, an object, a vendor, a container or the giver, does not', () => {
  const out = json(`
    local K, a = ns.QuestHelp.Kind, {}
    for id = 4101, 4110 do a[#a + 1] = K(id) or "-" end
    RESULT = ns.Json.Encode(a)`, {}, `${WORLD}${LOOT}
    WANT(4101, "WANTED: The Gnasher", { 70001 })
    WANT(4102, "Three of a Kind", { 70001, 70002, 70003 })
    WANT(4103, "One of the Pack", { 70001, 70000 })
    WANT(4104, "The Rare One", { 70004 })
    WANT(4105, "In a Chest Too", { 70001 }, { objectDrops = { 9 } })
    WANT(4106, "Sold in Town", { 70001 }, { vendors = { 900 } })
    WANT(4107, "In a Pouch", { 70001 }, { itemDrops = { 77 } })
    WANT(4108, "Handed Over", { 70001 }, nil, { sourceItemId = 84108 })
    WANT(4109, "From Nobody", {})
    WANT(4110, "Pelts and a Head", { 70000 }, nil, { objectives = { nil, nil, { { 84109 }, { 84101 } } } })`);
  assert.deepEqual(out, ['elite', 'elite', '-', '-', '-', '-', '-', '-', '-', 'elite']);
});

test('such a quest goes by the rules of an elite one: not easy, left out and why; 4 levels below, on the way; planned like any other with the option', () => {
  const run = (level, option = '') => json(`
    ${option}
    local r = PLAN(true)
    local p = r.stops.p4101
    RESULT = ns.Json.Encode({ planned = p ~= nil, way = p and p.onWay or false, kind = p and p.questKind or false, elite = r.excluded.elite or 0,
      why = ns.Route:RouteReason(r, 4101, 0) or false, work = r.stops.o4101 and r.stops.o4101.minutes or 0 })`, {}, `${WORLD}${LOOT} WANT(4101, "WANTED: The Gnasher", { 70001 }, nil, nil, ${level})`);
  const hard = run(30);
  assert.deepEqual([hard.planned, hard.elite, hard.why], [false, 1, 'elite and not easy (your level, needs 4)']);
  const easy = run(26);
  assert.deepEqual([easy.planned, easy.way, easy.kind, easy.elite], [true, 'elite', 'elite', 0]);
  const plain = run(27, 'ns.Route:SetOption("easyElites", true)');
  assert.deepEqual([plain.planned, plain.way, plain.kind], [true, false, 'elite']);
  assert.equal(run(27).planned, false, '3 below, without the option');
});

// Escorts and the rest, as QuestieDB's corrected entries have them: { the
// trigger's words or nil, the quest's own text, its specialFlags, its
// objectives }. A trigger has its place by the camp's work.
const ESCORTS = [
  ['Kana Escorted to Camp Aska', 'Escort Kana to Camp Aska, and then return to Maka.', 2],
  ['Erl must reach the crossing', 'Escort Erl through the wolves, to the crossing.', 2],
  ['Dori Escort', 'Meet Dori by the gates of the city.', 2],
  ['Help Volk escape the cave', 'Get out of the cave and meet Teren at the harbor.', 2],
  ['Take the outpost.', 'Escort Torr on the attack against the outpost, then report to Ertog.', 2],
  ['Defend the professor', 'Bring the professor to the cave and back.', 2],
  ['The Long March', 'Follow Reg through the city. Protect him from harm!', 2],
  ['Save at least 6 sprites', 'Free the sprites from the pen. At least 6 of them and Kind must survive.', 2],
  ['Take Sha to the camp', "Pick up Sha's bell from the chest.  Escort Sha to the camp.", 2, '{ nil, nil, { { 80000 } } }'],
  ['Confront the priestess', 'Escort Father Tutt to the harbor.', 'nil'],
  [null, 'Escort the captive elemental out of the keep.', 'nil'],
  [null, 'Safely escort Gil back to the captain.', 'nil'],
  [null, 'Protect the refugees as they pass through the rift.', 'nil'],
  [null, 'Help Dori get back to the city.', 'nil'],
  [null, 'Help Keld escape the encampment, then speak to the commander.', 'nil'],
  [null, 'Help Grah break out of the stronghold, then inform Kor.', 'nil'],
  [null, 'Show Toog the way back to Tort.', 'nil'],
  [null, 'Keep Mug safe as he travels to the brazier. Help him put it out.', 2, '{ { { 70000 } } }'],
  [null, 'Go with Og to speak with Reet, then return to Kog.', 2, '{ { { 70000 } } }'],
];
const PLACES = [
  ['Scout through the mine', 'Explore the mine, then report back to Marshal Dunn.', 2, null, 'explore'],
  ["Locate the hunters' camp", "Find the hunters' camp and report its location to Kraz.", 2, null, 'explore'],
  ['Fully explore the hold', 'Explore the hold, and kill 5 of the headhunters.', 2, '{ { { 70000 } } }', 'kill'],
  ['Go to the lighthouse.', 'Take the orphan to see the lighthouse off the coast.', 2, null, 'explore'],
  ['Free Rasch.', 'Free Rasch from the hive. Let Gin know that Rasch is alive and well.', 2, null, 'explore'],
  [null, 'Speak with the protector of the grove.', 'nil', null, 'delivery'],
  [null, 'Defenders of the keep are needed. Bring the letter to the leader of the harbor.', 'nil', null, 'delivery'],
  [null, 'Leaders of both camps wait: take the note to Smit. Nobody can help you improve.', 'nil', null, 'delivery'],
  [null, "Kill the caravan's escort.", 'nil', '{ { { 70000 } } }', 'kill'],
];

test('an escort is known by the words of its trigger or of the quest itself, whatever the trigger is named after; a place to scout or explore, a delivery and a kill quest stay what they are', () => {
  const rows = [...ESCORTS, ...PLACES];
  const quests = rows.map(([label, text, flags, objectives], i) => `
    QUEST(${5000 + i}, "Row ${i}", 30, 61, 52, 62, 52, nil, { objectives = false, specialFlags = ${flags}, objectivesText = { ${JSON.stringify(text)} } })
    QUESTS[${5000 + i}].objectives = ${objectives || 'nil'}
    QUESTS[${5000 + i}].triggerEnd = ${label ? `{ ${JSON.stringify(label)}, { [331] = { { 62, 52 } } } }` : 'nil'}
    NPCS[${45000 + i}] = nil`).join('');
  const out = json(`
    local a = {}
    for id = 5000, ${5000 + rows.length - 1} do a[#a + 1] = ns.QuestHelp.XpKind(id) or "-" end
    RESULT = ns.Json.Encode(a)`, {}, `${WORLD}${LOOT} ITEMS[80000] = { name = "Bell", objectDrops = { 9 } } ${quests}`);
  assert.deepEqual(out, [...ESCORTS.map(() => 'escort'), ...PLACES.map((p) => p[4])]);
});

test('an escort is never picked up: one QuestieDB flags is no candidate, one with no flag is left out and counted; a place to explore is planned', () => {
  const offer = (id, label, text, flags) => `
    QUEST(${id}, "Quest ${id}", 30, 61, 52, 62, 52, nil, { specialFlags = ${flags}, objectivesText = { ${JSON.stringify(text)} } })
    QUESTS[${id}].objectives = nil
    QUESTS[${id}].triggerEnd = ${label ? `{ ${JSON.stringify(label)}, { [331] = { { 62, 52 } } } }` : 'nil'}
    QUESTS[${id}].finishedBy = { { 43001 } }`;
  const out = json(`
    local r = PLAN(true)
    local offered = {}
    for _, z in ipairs(ns.QuestHelp:Snapshot().availableQuests or {}) do for _, q in ipairs(z.quests or {}) do offered[q.id] = true end end
    RESULT = ns.Json.Encode({ planned = { IN_PLAN(r, 5101), IN_PLAN(r, 5102), IN_PLAN(r, 5103), IN_PLAN(r, 5104), r.stops.o5104 ~= nil }, escort = r.excluded.escort or 0,
      offered = { offered[5101] or false, offered[5104] or false }, why = ns.Route:RouteReason(r, 5102, 0), needsRead = ns.Route:Diagnostics().needsRead })`, {}, `${WORLD}
    ${offer(5101, 'Erl must reach the crossing', 'Escort Erl through the wolves, to the crossing.', 2)}
    ${offer(5102, 'Confront the priestess', 'Escort Father Tutt to the harbor.', 'nil')}
    ${offer(5103, null, 'Escort the captive elemental out of the keep.', 'nil')}
    ${offer(5104, 'Find a corrupt camp', 'Find a corrupt camp and return to Teren.', 2)}`);
  assert.deepEqual(out.planned, [false, false, false, true, true]);
  assert.equal(out.escort, 2);
  assert.deepEqual(out.offered, [false, true]);
  assert.equal(out.why, 'an escort quest: the route never picks those up');
  assert.match(out.needsRead, /; escort 2, exploration 1, /);
});
