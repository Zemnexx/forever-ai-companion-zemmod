// A quest the route in use took for one the character can't have, when the
// game shows that it can (QuestHelp.lua, Route.lua). Seen in the owner's game,
// 2026-12-28: the list of a giver, one second after a hand-in to him, did not
// have the quest that hand-in opened yet; its steps went ("not offered"), and
// stayed away though the player accepted it from him a moment later.
//   - what a hand-in opened a moment ago is not judged (QuestHelp.JustOpened);
//   - whatever shows it offered ends the record that it is not (and the
//     faction gate that record made: route-faction-gate.test.js);
//   - its steps come back when a giver offers it (Route:Offered), and when it
//     is in the log (Route:CheckLog), with the follow-ups that went with it.
// Every run is held to the "log" rule of SANITY too (route-game.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { runLua } from './helpers.js';
import { BOOT, JOBS, ROUTE_FILES, ROUTE_PRELUDE } from './route-game.js';

// One giver (40111) has a chain of three (111, 112, 113) and a quest of its
// own (141); two others elsewhere (121, 131).
const WORLD = `
  JOB(111, "First", { 52, 50 }, { 54, 50 }, 3000, { count = 5 })
  JOB(112, "Second", { 52, 50 }, { 55, 51 }, 3000, { count = 5, after = 111 })
  JOB(113, "Third", { 52, 50 }, { 55, 52 }, 3000, { count = 5, after = 112 })
  JOB(121, "Other", { 53, 47 }, { 56, 47 }, 3000, { count = 5 })
  JOB(131, "Else", { 48, 52 }, { 46, 53 }, 3000, { count = 5 })
  JOB(141, "Loose", { 52, 50 }, { 54, 52 }, 3000, { count = 5 })
  NPCS[40111].questStarts = { 111, 112, 113, 141 }
  QUESTS[112].startedBy, QUESTS[113].startedBy, QUESTS[141].startedBy = { { 40111 } }, { { 40111 } }, { { 40111 } }
  UNITS, QUEST_ID, OFFERED, ACTIVE, FAILED = {}, 0, {}, {}, {}
  UnitGUID = function(unit) return UNITS[unit] or (unit == "player" and "Player-1-00ROUTE1" or nil) end
  GetQuestID = function() return QUEST_ID end
  C_QuestLog.IsFailed = function(id) return FAILED[id] or false end
  C_GossipInfo = {
    GetAvailableQuests = function() local out = {} for _, id in ipairs(OFFERED) do out[#out + 1] = { questID = id } end return out end,
    GetActiveQuests = function() local out = {} for _, id in ipairs(ACTIVE) do out[#out + 1] = { questID = id } end return out end,
  }
  GetNumAvailableQuests = function() return #OFFERED end
  GetAvailableQuestInfo = function(i) return false, 0, false, false, OFFERED[i] end
  function GUID(npc) return "Creature-0-1-0-1-" .. npc .. "-0000ABCD" end
  -- A giver's list (its window closed again); a quest's panel.
  function LIST(npc, offered, active) UNITS.npc, OFFERED, ACTIVE = GUID(npc), offered or {}, active or {}; FIRE("GOSSIP_SHOW"); FIRE("GOSSIP_CLOSED"); NOW = NOW + 5 end
  function PANEL(event, npc, q) UNITS.npc, QUEST_ID = type(npc) == "string" and npc or GUID(npc), q; FIRE(event) end
`;
const TOOLS = `
  REAL_RULES()
  local R, QH = ns.Route, ns.QuestHelp
  local out = {}
  local function TAKE(id) ACCEPT(id, QUESTS[id].name, 15) end
  local function WAIT(s) for _ = 1, s do NOW = NOW + 1; R:Tick() end RUN_FRAMES(5) end
  local function HAND_IN(id) TAKE(id) COMPLETE[id] = true FIRE("QUEST_LOG_UPDATE") TURN_IN(id) COMPLETE[id] = nil end
  local function SKIP(id) local _, i = STEP(R:Current(), id) R:Skip(i) end
  -- The states of a quest's pick-up, work and hand-in: "todo done gone:level".
  local function ST(q)
    local r, l = R:Current(), {}
    for i, k in ipairs({ "p", "o", "t" }) do
      local st = STEP(r, k .. q)
      l[i] = st and (st.state or "todo") .. (st.goneWhy and ":" .. st.goneWhy or "") or "-"
    end
    return table.concat(l, " ")
  end
  local function RECORD(q) local s = ns.Core:CharData().questsNotOffered return s ~= nil and s[q] ~= nil end
  local function LOGGED(q)
    local l = {}
    for _, line in ipairs(R:Current().stepLog or {}) do local _, at = line:find(" [pot]" .. q .. " .-: ") if at then l[#l + 1] = line:sub(at + 1) end end
    return l
  end
`;
const lua = (script, before = '') => runLua(JOBS + WORLD + before + BOOT + TOOLS + script, {}, ROUTE_FILES, ROUTE_PRELUDE);
const json = (script, before) => JSON.parse(lua(`${script}\nRESULT = ns.Json.Encode(out)`, before));
const TODO = 'todo todo todo';
const DROPPED = 'gone:notOffered gone:notOffered gone:notOffered';
const WITH_OPENER = 'gone:opener gone:opener gone:opener';
const TAKEN = 'done todo todo';
// The game does not call 112 available a while after the hand-in that should open it.
const NOT_AVAILABLE = `HAND_IN(111)
  local real = QH.IsAvailable
  QH.IsAvailable = function(q, ...) if q == 112 then return false end return real(q, ...) end
  WAIT(15) RUN_FRAMES(600)`;
// With re-sorting off, one too high for the character where it comes goes.
const TOO_HIGH = 'local s = R:Current().stops.p111 s.atLevel, s.reqLevel, s.limitLevel, s.held = 60, 60, 60, true R:HoldLevels(R:Current()) s.atLevel = nil';

test('the list right after a hand-in does not judge the quest that hand-in opened, the next one does; one no hand-in opened is judged as ever', () => {
  const run = (before, planned = '') => json(`
    local r = PLAN(true)
    ${planned}
    HAND_IN(111)
    NOW = NOW + 1
    LIST(40111, {})
    out.list = { ST(112), ST(141), RECORD(112), RECORD(141) }
    NOW = NOW + 4
    LIST(40111, {})
    out.later = { ST(112), RECORD(112) }
    NOW = NOW + 10
    LIST(40111, {})
    out.next = { ST(112), RECORD(112), ST(113) }`, before);
  const want = { list: [TODO, DROPPED, false, true], later: [TODO, false], next: [DROPPED, true, WITH_OPENER] };
  assert.deepEqual(run(''), want, 'its prerequisite handed in');
  assert.deepEqual(run('QUESTS[112].preQuestSingle, QUESTS[112].preQuestGroup = nil, { 111 }'), want, 'one of a group');
  // QuestieDB says of no prerequisite (as for Stormy Potential): the route planned it after that hand-in.
  assert.deepEqual(run('', 'QUESTS[112].preQuestSingle = nil'), want, 'the quest the route has it after');
});

test('nor does it when the route does not have that quest', () => {
  const run = (before) => json(`
    HAND_IN(111)
    NOW = NOW + 1
    LIST(40111, {})
    out.list = { RECORD(112), RECORD(141) }
    NOW = NOW + 60
    LIST(40111, {})
    out.next = RECORD(112)`, before);
  const want = { list: [false, true], next: true };
  assert.deepEqual(run(''), want);
  assert.deepEqual(run('QUESTS[112].preQuestSingle, QUESTS[112].preQuestGroup = nil, { 111 }'), want, 'one of a group');
});

test('nor does a panel its giver opens straight away right after the hand-in', () => {
  const out = json(`
    PLAN(true)
    HAND_IN(111)
    NOW = NOW + 1
    PANEL("QUEST_DETAIL", 40111, 141) FIRE("QUEST_FINISHED")
    out.at = { ST(112), RECORD(112), RECORD(141) }
    NOW = NOW + 60
    PANEL("QUEST_DETAIL", 40111, 141) FIRE("QUEST_FINISHED")
    out.after = { ST(112), RECORD(112) }`);
  assert.deepEqual(out, { at: [TODO, false, false], after: [DROPPED, true] });
});

test('what shows a quest offered ends the record that it is not: the giver\'s list, its panel (from a list or not, or shared by a player), the log; the diagnostics have none in the log or done', () => {
  const out = json(`
    local function REFUSED() NOW = NOW + 60 LIST(40111, {}) return RECORD(141) end
    PLAN(true)
    out.list = { REFUSED() } LIST(40111, { 111, 112, 113, 141 }) out.list[2] = RECORD(141)
    -- From the list to its panel: the list is of another giver that has it too, not read here.
    out.panel = { REFUSED() }
    UNITS.npc, OFFERED = GUID(40111), {} FIRE("GOSSIP_SHOW") PANEL("QUEST_DETAIL", 40111, 141) out.panel[2] = RECORD(141) FIRE("QUEST_FINISHED")
    out.shared = { REFUSED() } PANEL("QUEST_DETAIL", "Player-1-00OTHER1", 141) out.shared[2] = RECORD(141) FIRE("QUEST_FINISHED")
    -- One shown to be handed in is not offered: 121's panel says nothing for 141.
    out.other = { REFUSED() } PANEL("QUEST_PROGRESS", 40121, 141) out.other[2] = RECORD(141) FIRE("QUEST_FINISHED")
    out.log = { REFUSED() } TAKE(141) out.log[2] = RECORD(141)
    -- Kept by an older version, though in the log or done: not in the diagnostics.
    local store = ns.Core:CharData().questsNotOffered
    store[141] = { npc = 40111, level = 15, at = time() } store[131] = { npc = 40131, level = 15, at = time() } store[121] = { npc = 40121, level = 15, at = time() }
    DONE[#DONE + 1] = 131 DONE_SET[131] = true
    local l = {}
    for _, e in ipairs(QH.NotOfferedList()) do l[#l + 1] = e.q end
    table.sort(l)
    out.left = l
    out.kept = { RECORD(141), RECORD(131), RECORD(121) }`);
  for (const k of ['list', 'panel', 'shared', 'log']) assert.deepEqual(out[k], [true, false], k);
  assert.deepEqual(out.other, [true, true]);
  assert.deepEqual([out.left.includes(141), out.left.includes(131), out.left.includes(121)], [false, false, true]);
  assert.deepEqual(out.kept, [false, false, true]);
});

test('offered after all: the steps gone for it are to do again, the follow-ups that went with it too, and the rest is re-sorted; a line in the log of steps for each quest', () => {
  const run = (show) => json(`
    local r = PLAN(true)
    out.before = { ST(111), ST(112), ST(113) }
    LIST(40111, {})
    out.gone = { ST(111), ST(112), ST(113) }
    NOW = NOW + 60
    ${show}
    r = R:Current()
    out.back = { ST(111), ST(112), ST(113), ST(141) }
    out.order = LINE(r)
    out.trigger = r.resorted and r.resorted.trigger
    out.logged = { LOGGED(111), LOGGED(112), LOGGED(113) }
    local l = {} for _, st in ipairs(r.steps) do if st.joined then l[#l + 1] = st.stop end end
    out.joined = #l`);
  for (const [show, how] of [['LIST(40111, { 111 })', 'the list'], ['PANEL("QUEST_DETAIL", 40111, 111) FIRE("QUEST_FINISHED")', 'its panel, straight away'],
    ['FIRE("GOSSIP_SHOW") PANEL("QUEST_DETAIL", 40111, 111) FIRE("QUEST_FINISHED")', 'its panel, from a list'],
    ['OFFERED = { 111 } FIRE("QUEST_GREETING") FIRE("QUEST_FINISHED")', 'the older list']]) {
    const out = run(show);
    assert.deepEqual(out.before, [TODO, TODO, TODO], how);
    assert.deepEqual(out.gone, [DROPPED, WITH_OPENER, WITH_OPENER], how);
    assert.deepEqual(out.back, [TODO, TODO, TODO, DROPPED], how);
    assert.equal(out.trigger, 'offered', how);
    const at = (id) => out.order.split(' ').indexOf(id);
    const chain = ['p111', 'o111', 't111', 'p112', 'o112', 't112', 'p113', 'o113', 't113'].map(at);
    assert.ok(chain.every((v, i) => v >= 0 && (i === 0 || v > chain[i - 1])), `${how}: ${out.order}`);
    assert.deepEqual(out.logged, [['gone:notOffered', 'to do again: its giver offers it (was gone:notOffered)'],
      ['gone:opener', 'to do again: its opener is back (was gone:opener)'], ['gone:opener', 'to do again: its opener is back (was gone:opener)']], how);
    assert.equal(out.joined, 0, 'placed by the re-sort');
  }
});

test('offered after all, with re-sorting off: its steps are where they stood', () => {
  const out = json(`
    R:SetOption("resort", false)
    local r = PLAN(true)
    out.before = LINE(r)
    LIST(40111, {})
    out.gone = LINE(r)
    NOW = NOW + 60
    LIST(40111, { 111, 141 })
    out.back = LINE(R:Current())
    out.same = r == R:Current()
    out.joined = { STEP(r, "p111").joined or false, STEP(r, "p141").joined or false, STEP(r, "p121").joined or false }`);
  assert.notEqual(out.gone, out.before);
  assert.equal(out.back, out.before);
  assert.equal(out.same, true);
  assert.deepEqual(out.joined, [true, true, false], 'for the next re-sort to place');
});

test('offered after all, whatever took it: its opener not offered or out for its kind, or the game did not call it available; not one too high for the level limit', () => {
  const run = (first, how, q = 112) => json(`
    ${first}
    local r = PLAN(true)
    ${how}
    out.gone = { ST(111), ST(${q}) }
    NOW = NOW + 60
    LIST(40111, { ${q} })
    r = R:Current()
    out.back = { ST(${q}), ST(113), ST(111) }
    out.predicted = { r.stops.p${q}.predicted or false, r.stops.p113.predicted or false }`);
  // (111 itself is still not offered.)
  assert.deepEqual(run('', 'LIST(40111, {})'), { gone: [DROPPED, WITH_OPENER], back: [TODO, TODO, DROPPED], predicted: [false, true] });
  const group = 'gone:group gone:group gone:group', openerOut = 'gone:openerOut gone:openerOut gone:openerOut';
  assert.deepEqual(run('', 'TAGS[111] = { tagID = 1, tagName = "Group" } PANEL("QUEST_DETAIL", 40111, 111) FIRE("QUEST_FINISHED")'),
    { gone: [group, openerOut], back: [TODO, TODO, group], predicted: [false, true] });
  assert.deepEqual(run('', NOT_AVAILABLE).gone[1], 'gone gone gone');
  assert.deepEqual(run('', NOT_AVAILABLE).back.slice(0, 2), [TODO, TODO]);
  const high = 'gone:level gone:level gone:level';
  assert.deepEqual(run('R:SetOption("resort", false)', TOO_HIGH, 111).back, [high, high, high]);
});

test('offered after all: what else keeps a quest out still does (its kind, the steering, the player\'s own skip); one offered that was never gone changes nothing', () => {
  const out = json(`
    PLAN(true)
    LIST(40111, {}) LIST(40121, {})
    out.gone = { ST(111), ST(141), ST(121) }
    -- Meanwhile the game says it is a group quest.
    TAGS[111] = { tagID = 1, tagName = "Group" }
    NOW = NOW + 60
    LIST(40111, { 111, 141 })
    out.group = { ST(111), ST(112), ST(141) }
    -- The steering leaves it out.
    local steer = R.SteerQuest
    R:Current().steer = { avoid = true }
    R.SteerQuest = function(_, q) return q == 121 and "avoid" or nil end
    LIST(40121, { 121 })
    R.SteerQuest = steer
    R:Current().steer = nil
    out.steered = ST(121)
    -- Skipped by hand: never gone, and its giver has it all the time.
    SKIP("p131")
    out.skipped = ST(131)
    local before = R:Current().resorted
    LIST(40131, { 131 })
    out.still = { ST(131), R:Current().resorted == before }`);
  assert.deepEqual(out.gone, [DROPPED, DROPPED, DROPPED]);
  assert.deepEqual(out.group, [DROPPED, WITH_OPENER, TODO]);
  assert.equal(out.steered, DROPPED);
  assert.equal(out.skipped, 'skipped skipped skipped');
  assert.deepEqual(out.still, ['skipped skipped skipped', true]);
});

test('accepted after all, whatever took its steps: its pick-up is done, its work and hand-in are to do, its follow-ups with them', () => {
  const cases = {
    notOffered: ['LIST(40111, {})', 111, DROPPED],
    opener: ['LIST(40111, {}) DONE[#DONE + 1] = 111 DONE_SET[111] = true', 112, WITH_OPENER],
    abandoned: ['TAKE(111) ABANDON(111) WAIT(6)', 111, 'done gone:abandoned gone:abandoned'],
    failed: ['TAKE(111) FAILED[111] = true FIRE("QUEST_LOG_UPDATE") ABANDON(111) WAIT(6) FAILED[111] = nil', 111, 'done gone:failed gone:failed'],
    openerOut: ['TAGS[111] = { tagID = 1, tagName = "Group" } PANEL("QUEST_DETAIL", 40111, 111) FIRE("QUEST_FINISHED") DONE[#DONE + 1] = 111 DONE_SET[111] = true',
      112, 'gone:openerOut gone:openerOut gone:openerOut'],
    unavailable: [NOT_AVAILABLE, 112, 'gone gone gone'],
    level: [TOO_HIGH, 111, 'gone:level gone:level gone:level', 'R:SetOption("resort", false)'],
  };
  for (const [name, [how, q, gone, first = '']] of Object.entries(cases)) {
    const out = json(`
      ${first}
      PLAN(true)
      ${how}
      out.gone = ST(${q})
      TAKE(${q}) WAIT(3)
      out.taken = ST(${q})
      out.next = ST(${q + 1})
      out.predicted = { R:Current().stops.p${q}.predicted or false, R:Current().stops.p${q + 1}.predicted or false }
      out.line = LOGGED(${q})
      out.stale = R:Current().stale and R:Current().stale.why or false`);
    assert.equal(out.gone, gone, name);
    assert.equal(out.taken, TAKEN, name);
    assert.equal(out.next, TODO, `${name}: its follow-up`);
    assert.deepEqual(out.predicted, [false, true], name);
    assert.equal(out.stale, false, name);
    const why = gone.split(' ')[1].split(':')[1] || '?';
    assert.deepEqual(out.line.filter((l) => /again/.test(l)), [`to do again: in the log (was gone:${why})`], name);
  }
});

test('accepted after all: a route saved with its steps gone heals by the state of the log alone; complete, only its hand-in is to do; not while it is failed', () => {
  const out = json(`
    PLAN(true)
    LIST(40111, {})
    -- (As 1.45.0 left it: accepted, known to the route, its steps gone.)
    local r = R:Current()
    LOG[#LOG + 1] = { id = 111, title = "First", level = 15 }
    r.quests[111] = true
    out.saved = ST(111)
    FIRE("QUEST_LOG_UPDATE")
    out.healed = { ST(111), ST(112) }
    out.joined = 0
    for _, st in ipairs(R:Current().steps) do if st.joined then out.joined = out.joined + 1 end end
    -- Complete by then.
    LOG[#LOG + 1] = { id = 141, title = "Loose", level = 15 }
    r.quests[141], COMPLETE[141] = true, true
    FIRE("QUEST_LOG_UPDATE")
    out.complete = ST(141)
    -- Failed: it stays so until it is picked up again.
    FAILED[111] = true
    out.failed = {}
    for i = 1, 3 do FIRE("QUEST_LOG_UPDATE") out.failed[i] = ST(111) end`);
  assert.equal(out.saved, DROPPED);
  assert.deepEqual(out.healed, [TAKEN, TODO]);
  assert.equal(out.joined, 0, 'placed by the re-sort');
  assert.equal(out.complete, 'done done todo');
  assert.deepEqual(out.failed, ['done gone:failed gone:failed', 'done gone:failed gone:failed', 'done gone:failed gone:failed']);
});

test('accepted after all: a group quest goes again, for that; one the steering leaves out stays so', () => {
  const out = json(`
    PLAN(true)
    LIST(40111, {}) LIST(40121, {})
    TAGS[111] = { tagID = 1, tagName = "Group" }
    TAKE(111) WAIT(3)
    out.group = { ST(111), ST(112) }
    local steer = R.SteerQuest
    R:Current().steer = { avoid = true }
    R.SteerQuest = function(_, q) return q == 121 and "avoid" or nil end
    TAKE(121) WAIT(3)
    out.steered = ST(121)`);
  assert.deepEqual(out.group, ['done gone:group gone:group', 'gone:openerOut gone:openerOut gone:openerOut']);
  assert.equal(out.steered, DROPPED);
});

test('a follow-up skipped along with its opener\'s hand-in, then accepted: it and what comes after it are back; the opener, its other follow-up and what the player skipped stay skipped', () => {
  const run = (first) => json(`
    PLAN(true)
    TAKE(111) TAKE(121)
    ${first}
    SKIP("t111") SKIP("t121")
    out.skipped = { ST(111), ST(112), ST(113), ST(115), ST(121) }
    DONE[#DONE + 1] = 111 DONE_SET[111] = true
    TAKE(112) WAIT(3)
    out.taken = { ST(112), ST(113), ST(115), ST(121) }`, `
    JOB(115, "Second Too", { 52, 50 }, { 53, 51 }, 3000, { count = 5, after = 111 })
    QUESTS[115].startedBy = { { 40111 } }`);
  const all = 'skipped skipped skipped';
  const out = run('');
  assert.deepEqual(out.skipped, ['done todo skipped', all, all, all, 'done todo skipped']);
  assert.deepEqual(out.taken, [TAKEN, TODO, all, 'done todo skipped']);
  assert.deepEqual(run('SKIP("p113")').taken, [TAKEN, all, all, 'done todo skipped']);
});

test('the same when the player brings that follow-up back by hand: its work and what comes after it too', () => {
  const out = json(`
    PLAN(true)
    TAKE(111) SKIP("t111")
    local _, i = STEP(R:Current(), "p112")
    R:Unskip(i)
    out.back = { ST(111), ST(112), ST(113) }`);
  assert.deepEqual(out.back, ['done todo skipped', TODO, TODO]);
});

test('a route saved by an older version, where the quest had joined again beside its steps gone: they stay gone', () => {
  const out = json(`
    local r = PLAN(true)
    TAKE(121)
    for _, id in ipairs({ "o121", "t121" }) do table.insert(r.steps, 1, { kind = r.stops[id].kind, stop = id, state = "gone", goneWhy = "failed", n = 1 }) end
    FIRE("QUEST_LOG_UPDATE")
    out.steps = {}
    for _, st in ipairs(R:Current().steps) do if st.stop == "o121" or st.stop == "t121" then out.steps[#out.steps + 1] = st.stop .. " " .. (st.state or "todo") end end`);
  assert.deepEqual(out.steps, ['t121 gone', 'o121 gone', 'o121 todo', 't121 todo']);
});

test('one the AI left out, then accepted: it joins as a quest the plan does not have; so does one in the log it left out, dropped and picked up again', () => {
  const run = (first, then) => json(`
    local r = PLAN(true)
    ${first}
    r.ai = { state = "asking", id = "1" }
    local steps, left = {}, {}
    for _, st in ipairs(r.steps) do
      if st.stop and not st.state then
        local s = r.stops[st.stop]
        if s.q == 121 or s.q == 131 then left[#left + 1] = { stop = st.stop, why = "far" } else steps[#steps + 1] = { stop = st.stop } end
      end
    end
    R.AI_LEFT_SHARE = 1
    R:OnResult({ id = "1", ok = true, model = "AI", data = { steps = steps, leftOut = left } })
    r = R:Current()
    out.source, out.before = r.source, ST(121)
    ${then}
    TAKE(121) WAIT(3)
    out.after = { ST(121), ST(131) }
    out.kept = {}
    for _, e in ipairs(r.leftOut) do out.kept[#out.kept + 1] = e.stop end
    table.sort(out.kept)`);
  const out = run('', '');
  assert.deepEqual([out.source, out.before], ['ai', '- - -']);
  assert.match(out.after[0], /^(-|done) todo todo$/);
  assert.equal(out.after[1], '- - -');
  assert.deepEqual(out.kept, ['o131', 'p131', 't131']);
  const again = run('TAKE(121)', 'ABANDON(121) WAIT(6)');
  assert.deepEqual([again.source, again.before], ['ai', 'done - -']);
  assert.deepEqual(again.after, ['done todo todo', '- - -']);
  assert.deepEqual(again.kept, ['o131', 'p131', 't131']);
});
