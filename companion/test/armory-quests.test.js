// Quest rewards in a gear plan (gear.js, questGear): the quests in the log
// that give something to wear go to the AI as "quest_rewards", bounded, and
// the plan says what has to be obtained first for a piece that is exchanged.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { questGear, shapeGear } from '../src/armory/gear.js';
import { buildArmorySystem } from '../src/armory/prompts.js';
import { createArmory } from '../src/armory/index.js';
import { openArmoryStore } from '../src/armory/store.js';
import { DEFAULTS } from '../src/config.js';

// The item ids, stats and amounts are made up: only their shape matters.
const wrist = (itemId, name, stats, more = {}) => ({
  itemId, name, quality: 'rare', type: 'Plate', equipSlot: 'INVTYPE_WRIST', itemLevel: 60, reqLevel: 58, stats, ...more,
});
const BRACERS = wrist(9001, 'Soulforge Bracers', { STRENGTH: 15, STAMINA: 10 }, { effects: ['Equip: Improves your chance to hit by 1%.'] });
const EARNEST = {
  id: 8930, title: 'An Earnest Proposition', level: 60, zone: 'Orgrimmar', tag: 'Elite',
  goal: 'Bring the samples, the gold and a set of Lightforge Bracers to Mokvar in Orgrimmar.',
  objectives: ['[ ] 3/15 Venom Sample', '[x] 1/1 Lightforge Bracers', '[ ] 0/20 Gold'],
  rewardChoices: [BRACERS, wrist(9002, 'Soulforge Wristguards', { INTELLECT: 14 }), wrist(9003, 'Soulforge Armguards', { STAMINA: 20 })],
};
const POTIONS = { id: 12, title: 'Potions for the Front', level: 55, rewardItems: [{ itemId: 13446, name: 'Major Healing Potion', type: 'Potion' }] };
const MALFORMED = [null, 'quest', 7, { title: 5 }, { rewardChoices: 'x' }, { title: 'No rewards' },
  { title: 'Odd rewards', rewardItems: [null, 'x', { equipSlot: 'INVTYPE_HEAD' }, { name: 'No slot' }], rewardChoices: {} }];

test('the section has the quests that give something to wear, with what is still missing', () => {
  assert.deepEqual(JSON.parse(JSON.stringify(questGear([EARNEST, POTIONS, ...MALFORMED]))), [{
    id: 8930, title: 'An Earnest Proposition', level: 60, tag: 'Elite', objectives: EARNEST.objectives, choice: true,
    rewards: EARNEST.rewardChoices.map(({ quality, reqLevel, ...it }) => it),
  }]);
  for (const none of [undefined, null, [], 'x', [POTIONS], MALFORMED]) assert.equal(questGear(none), undefined);
});

test('the section is bounded, and a fixed reward is told from a choice', () => {
  const long = 'x'.repeat(500);
  const [q] = questGear([{
    id: 'no', title: long, level: -1, complete: true, objectives: Array(20).fill(long),
    rewardChoices: Array.from({ length: 9 }, (_, i) => wrist(i + 1, long, Object.fromEntries(Array.from({ length: 30 }, (_, n) => [`S${n}`, n])), { effects: Array(9).fill(long) })),
  }]);
  assert.deepEqual([q.id, q.level, q.complete, q.title.length], [undefined, undefined, true, 100]);
  assert.deepEqual([q.objectives.length, q.objectives[0].length, q.rewards.length], [6, 120, 6]);
  const [r] = q.rewards;
  assert.deepEqual([r.name.length, Object.keys(r.stats).length, r.effects.length, r.effects[0].length], [100, 16, 4, 200]);
  assert.equal(questGear(Array(30).fill(EARNEST)).length, 12);
  const bad = questGear([{ title: 'Q', rewardItems: [wrist(-4, 'Bad', { STRENGTH: 'many', STAMINA: 3 })] }])[0];
  assert.deepEqual([bad.choice, bad.rewards[0].itemId, bad.rewards[0].stats, bad.rewards[0].always], [undefined, undefined, { STAMINA: 3 }, undefined]);
  // Both kinds: the one given in any case is marked.
  const both = questGear([{ ...EARNEST, rewardItems: [wrist(9, 'Given', {})] }])[0];
  assert.deepEqual(both.rewards.map((x) => x.always), [true, undefined, undefined, undefined]);
  // A bag has an equipSlot in the game's data, but is no gear.
  assert.equal(questGear([{ title: 'Bag', rewardItems: [{ itemId: 3, name: 'Pack', equipSlot: 'INVTYPE_BAG' }] }]), undefined);
});

const ANSWER = { summary: 'Hand it in.', weights: { STRENGTH: 1 }, slots: [{ slot: 'wrist', picks: [
  { name: 'Soulforge Bracers', itemId: 9001, armor: 'plate', why: 'More Strength.', source: { type: 'quest', from: 'An Earnest Proposition' }, confidence: 'high' },
] }] };
async function askGear({ input = {}, quests = [EARNEST, POTIONS, ...MALFORMED], answer = ANSWER } = {}) {
  const store = openArmoryStore(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'armory-quests-')), 'armory.json'));
  let sent;
  const checked = [];
  const askImpl = async (cfg, system, messages) => {
    sent = JSON.parse(messages[0].content.split('\n')[1]);
    return { text: JSON.stringify(answer), model: 'fake' };
  };
  // Wowhead knows none of these ids: one that is asked about is dropped.
  const fetchImpl = async (url) => { checked.push(url); return new Response('{}', { status: 404 }); };
  const out = await createArmory({ store, askImpl, fetchImpl }).handle({
    id: '1', question: 'gear', charKey: 'Player-1-ABC', lang: 'en',
    ext: { name: 'armory', kind: 'gear', input: { spec: 'Retribution', goal: 'raids', role: 'dps', ...input } },
    context: { character: { classToken: 'PALADIN', level: 60 }, quests },
  }, { cfg: { ...DEFAULTS, provider: 'anthropic', webSearch: false } });
  return { sent, checked, data: out.data };
}

test('a gear request sends the quest rewards, and their ids count as given by the game', async () => {
  const { sent, checked, data } = await askGear();
  assert.deepEqual(sent.quest_rewards.map((q) => q.title), ['An Earnest Proposition']);
  assert.equal(sent.quests, undefined, 'not the whole log');
  assert.equal(data.slots[0].picks[0].itemId, 9001);
  assert.equal(checked.length, 0, 'not asked about on the web');
});

test('the section is left out when it is empty or the player wants no quests', async () => {
  for (const quests of [null, [], [POTIONS]]) assert.ok(!('quest_rewards' in (await askGear({ quests })).sent));
  assert.ok(!('quest_rewards' in (await askGear({ input: { without: ['quest'] } })).sent));
  assert.ok('quest_rewards' in (await askGear({ input: { without: ['raid'] } })).sent);
});

test('the game\'s armor type of a quest reward counts over the AI\'s', async () => {
  const quests = [{ ...EARNEST, rewardChoices: [{ ...BRACERS, type: 'Mail' }] }];
  assert.equal((await askGear({ quests, input: { armor: 'plate' } })).data.slots[0].picks[0].lighter, 'mail');
});

test('the gear prompt asks for the item needed first; the other prompts have none of it', () => {
  const added = ['- A pick that is not obtained directly:', 'names the item needed first and how to get that one', 'that it may be on the auction house',
    'it is worn until it is handed in', '- quest_rewards: the quests in the character\'s log', '"quest_rewards", when present, are rewards of quests the character already has',
    'armory_seen or quest_rewards'];
  for (const hasModel of [false, true]) {
    const gear = buildArmorySystem('gear', { hasModel });
    for (const text of added) assert.ok(gear.includes(text), text);
    for (const kind of ['talents', 'rotation', 'discover']) {
      const other = buildArmorySystem(kind, { hasModel });
      for (const text of [...added, 'quest_rewards']) assert.ok(!other.includes(text), `${kind}: ${text}`);
    }
  }
});

test('such a note and step fit the plan\'s fields whole', () => {
  const note = 'Handed in for it: Lightforge Bracers, a drop in the level 60 dungeons that can be traded, so they may be on the auction house. Still missing: 12 venom samples and the gold.';
  const next = 'Look for Lightforge Bracers at the auction house first: Mokvar in Orgrimmar takes them for the Soulforge Bracers.';
  const plan = shapeGear({ slots: [{ slot: 'wrist', picks: [{ name: 'Soulforge Bracers', source: { type: 'quest', note } }] }], next: [next] });
  assert.equal(plan.slots[0].picks[0].source.note, note);
  assert.deepEqual(plan.next, [next]);
});
