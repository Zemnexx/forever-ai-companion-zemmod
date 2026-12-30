// No room in the bags (Route.BagShort): the tracker's line when the next quest
// of the route that collects something needs an item the bags have no room
// for. An item has room when some of it is carried and its last stack is not
// full; any other needs a free slot of a bag that holds anything.
import test from 'node:test';
import assert from 'node:assert/strict';
import { runLua } from './helpers.js';
import { BOOT, JOBS, ROUTE_FILES, ROUTE_PRELUDE } from './route-game.js';

const json = (script, world = '', globals = {}) => JSON.parse(runLua(BOOT + 'REAL_RULES()\n' + script, globals, ROUTE_FILES,
  ROUTE_PRELUDE + JOBS + world));

// Three quests on one way east of the character: 1 kills, 2 (in the log)
// collects 10 Zhevra Hooves and a Lost Ring, 3 (to pick up) Boar Snouts.
// FREE: the free slots of each bag and its type; HAVE: what is carried;
// STACK: how many of each a stack holds (none: the game doesn't know the item).
const BAGS = `
  JOB(1, "Only Kills", { 52, 50 }, { 54, 50 }, 900)
  JOB(2, "Hooves and a Ring", { 56, 50 }, { 58, 50 }, 900)
  JOB(3, "Snouts", { 60, 50 }, { 62, 50 }, 900)
  ITEMS[501] = { name = "Zhevra Hooves", npcDrops = { 50002 } }
  ITEMS[502] = { name = "Lost Ring", npcDrops = { 50002 } }
  ITEMS[503] = { name = "Boar Snout", npcDrops = { 50003 } }
  QUESTS[2].objectives, QUESTS[2].objectivesText = { nil, nil, { { 501 }, { 502 } } }, "Bring 10 Zhevra Hooves and the Lost Ring"
  QUESTS[3].objectives, QUESTS[3].objectivesText = { nil, nil, { { 503 } } }, "Bring 5 Boar Snouts"
  IN_LOG(2)
  function HOLD(hooves, ring)
    OBJECTIVES[2] = { { text = "Zhevra Hooves: " .. hooves .. "/10", type = "item", numRequired = 10, numFulfilled = hooves, finished = hooves >= 10 },
      { text = "Lost Ring: " .. ring .. "/1", type = "item", numRequired = 1, numFulfilled = ring, finished = ring >= 1 } }
    HAVE[501], HAVE[502] = hooves, ring
  end
  FREE, HAVE, STACK, ASKED = { [0] = { 0, 0 } }, {}, { [501] = 20, [502] = 1, [503] = 20 }, 0
  HOLD(0, 0)
  C_Container = { GetContainerNumFreeSlots = function(bag) ASKED = ASKED + 1; local b = FREE[bag]; if b then return b[1], b[2] end end }
  GetItemCount = function(id) return HAVE[id] or 0 end
  GetItemInfo = function(id) if STACK[id] then return ITEMS[id].name .. "!", "link", 1, 10, 0, "Quest", "Quest", STACK[id] end end
  -- The tracker's line, the bags changed.
  function SAY() FIRE("BAG_UPDATE_DELAYED"); return ns.RouteUI:TrackerData().bags or false end
`;

test('no room: the item is named, one of the next quest that collects something, in the log or to pick up, in both languages', () => {
  const run = (locale) => json(`
    local r = PLAN(true)
    local out = { line = LINE(r), full = SAY() }
    HOLD(10, 0) out.hooves = SAY()
    HOLD(10, 1) out.both = SAY()
    OBJECTIVES[2], COMPLETE[2] = {}, true out.complete = SAY()
    FIRE("QUEST_LOG_UPDATE") out.done = SAY()
    RESULT = ns.Json.Encode(out)`, BAGS, { LOCALE: locale });
  const en = run('enUS');
  assert.match(en.line, /^p1 o1 t1 o2 .*p3 o3/, en.line);
  assert.equal(en.full, 'No room in your bags for Zhevra Hooves!.', 'the name as the game has it');
  assert.equal(en.hooves, 'No room in your bags for Lost Ring!.', 'an objective finished no longer counts');
  // Quest 2's items all there: its objective is still a step until the game calls it complete.
  assert.equal(en.both, 'No room in your bags for Boar Snout!.');
  assert.equal(en.complete, 'No room in your bags for Boar Snout!.', 'nor does a complete quest');
  assert.equal(en.done, 'No room in your bags for Boar Snout!.', 'a quest still to pick up');
  assert.equal(run('esES').full, 'No queda sitio en las bolsas para Zhevra Hooves!.');
});

test('only among the next 10 steps still to do, the current one the first', () => {
  const out = json(`
    local r = PLAN(true)
    local _, at = STEP(r, "o2")
    local out = { at = at }
    -- (Steps of any kind before it, until it is the tenth.)
    for _ = at + 1, 10 do table.insert(r.steps, 1, { kind = "travel", zone = "The Barrens" }) end
    out.tenth = SAY()
    table.insert(r.steps, 1, { kind = "travel", zone = "The Barrens" })
    out.eleventh = SAY()
    r.steps[1].state = "done"
    out.oneDone = ns.RouteUI:TrackerData().bags or false
    RESULT = ns.Json.Encode(out)`, BAGS + 'QUESTS[3].objectives = { { { 50003 } } }');
  assert.deepEqual(out, { at: 4, tenth: 'No room in your bags for Zhevra Hooves!.', eleventh: false, oneDone: 'No room in your bags for Zhevra Hooves!.' });
});

test('an item has room on a stack of it that is not full; any other takes a free slot, and the first past them is named', () => {
  const out = json(`
    PLAN(true)
    local out = {}
    HOLD(3, 0) out.onStack = SAY()                 -- the hooves go on their stack, the ring has no slot
    FREE[1] = { 1, 0 } out.oneSlot = SAY()          -- one slot: the ring's
    HOLD(0, 0) out.oneForTwo = SAY()                -- the hooves take it
    FREE[2] = { 5, 32 } out.profession = SAY()      -- an herb bag's slots don't count
    FREE[2] = { 1 } out.noType = SAY()              -- one that says no type does
    FREE = { [0] = { 0, 0 } } STACK[501] = 3 HOLD(6, 1) out.lastFull = SAY()
    STACK[501] = nil HOLD(6, 1) out.unknownStack = SAY()
    HOLD(0, 1) out.unknownName = SAY()              -- the game doesn't know the item: QuestieDB's name
    RESULT = ns.Json.Encode(out)`, BAGS);
  assert.deepEqual(out, { onStack: 'No room in your bags for Lost Ring!.', oneSlot: false, oneForTwo: 'No room in your bags for Lost Ring!.',
    profession: 'No room in your bags for Lost Ring!.', noType: false, lastFull: 'No room in your bags for Zhevra Hooves!.', unknownStack: false,
    unknownName: 'No room in your bags for Zhevra Hooves.' });
});

test('when the game can\'t say there is no line; and the bags are read again only when they, the log or the route changed', () => {
  const out = json(`
    local r = PLAN(true)
    local out = {}
    local say = SAY()
    ASKED = 0
    for _ = 1, 5 do say = ns.RouteUI:TrackerData().bags end
    out.again, out.kept = ASKED, say
    ns.Route:Skip() ns.RouteUI:TrackerData() out.step = ASKED > 0
    ASKED = 0 FIRE("QUEST_LOG_UPDATE") ns.RouteUI:TrackerData() out.log = ASKED > 0
    local free, count = C_Container.GetContainerNumFreeSlots, GetItemCount
    C_Container.GetContainerNumFreeSlots = function() end out.noSlots = SAY()
    C_Container.GetContainerNumFreeSlots = free
    GetItemCount = function() end out.noCount = SAY()
    GetItemCount = count out.back = SAY()
    local needs = ns.QuestHelp.Needs
    ns.QuestHelp.Needs = function() error("no data") end out.noData = SAY()
    RESULT = ns.Json.Encode(out)`, BAGS);
  assert.deepEqual(out, { again: 0, kept: 'No room in your bags for Zhevra Hooves!.', step: true, log: true, noSlots: false, noCount: false,
    back: 'No room in your bags for Zhevra Hooves!.', noData: false });
});

test('a quest with more items than the plan keeps of one: all of them count', () => {
  const out = json(`
    PLAN(true)
    local out = { none = SAY() }
    FREE[1] = { 5, 0 } out.five = SAY()
    FREE[1] = { 6, 0 } out.six = SAY()
    RESULT = ns.Json.Encode(out)`, BAGS + `
    local items = {}
    for i = 1, 6 do ITEMS[600 + i] = { name = "Part " .. i, npcDrops = { 50003 } }; items[i] = { 600 + i } end
    LOG = {}
    QUESTS[2] = nil
    QUESTS[3].objectives, QUESTS[3].objectivesText = { nil, nil, items }, "Bring the parts"
  `);
  assert.deepEqual(out, { none: 'No room in your bags for Part 1.', five: 'No room in your bags for Part 6.', six: false });
});

test('the tracker: a line of its own at the bottom, above the others, in the colour of "out of date"', () => {
  const out = json(`
    local r = PLAN(true)
    local function look()
      FIRE("BAG_UPDATE_DELAYED")
      ns.RouteUI:RefreshTracker()
      local p, t = ns.RouteUI.trackerParts, ns.RouteUI.tracker
      return { text = p.bags:GetText(), shown = p.bags:IsShown(), y = p.bags.points[1][3], h = t:GetHeight(), elsewhere = p.elsewhere.points[1][3] }
    end
    local out = { on = look() }
    FREE[1] = { 9, 0 } out.off = look()
    FREE = {} FREE[0] = { 0, 0 }
    r.stale = { why = "level", detail = 16, at = 0 }
    r.elsewhereContinent = { continent = "Eastern Kingdoms", quests = 9, toHandIn = 0 }
    out.three = look()
    RESULT = ns.Json.Encode(out)`, BAGS);
  assert.equal(out.on.text, '|cffff9933No room in your bags for Zhevra Hooves!.|r');
  assert.equal(out.on.shown, true);
  assert.deepEqual([out.off.text, out.off.shown], ['', false]);
  assert.equal(out.on.h, out.off.h + 14);
  assert.equal(out.on.y, 6);
  assert.deepEqual([out.three.y, out.three.elsewhere, out.three.h], [34, 20, out.off.h + 42]);
});
