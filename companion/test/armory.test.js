// The Armory plugin (src/armory): reading the AI's JSON, replaying talent
// orders under the game's rules, shaping gear plans, simulating rotations and
// measuring ideas, with a stand-in for the AI.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { extractJson, text, texts } from '../src/armory/json.js';
import { talentIndex, validateOrder, shapeBuild, takenTalents, distribution } from '../src/armory/talents.js';
import { shapeGear, slotName, cleanWeights, equippable, leftOut } from '../src/armory/gear.js';
import { runModel, shapeRotation, shapeBuffs, describeCondition, keepFromRun, otherFight, fitRotation, baselineOf, keptRotations } from '../src/armory/rotation.js';
import { applyIdea, measureIdea, shapeIdeas } from '../src/armory/discover.js';
import { buildArmorySystem, buildArmoryMessage, repairMessage } from '../src/armory/prompts.js';
import { MODEL_SPEC } from '../src/armory/model-spec.js';
import { armoryConfig, createArmory, KINDS, storeKey } from '../src/armory/index.js';
import { resolveContext } from '../src/context-cache.js';
import { openArmoryStore } from '../src/armory/store.js';
import { DEFAULTS, loadConfig, wowPaths } from '../src/config.js';
import { install } from '../src/install.js';
import { handlePluginRequest } from '../src/watcher.js';
import { runInLang } from '../src/i18n.js';
import { createPlugins } from '../src/plugins.js';

// Two small trees: Arms (ids 1xx) and Fury (2xx).
const TREES = {
  api: 'classic', rowPoints: 5, spent: 3, available: 2, level: 14, pointsAtCap: 12,
  trees: [
    { id: 1, name: 'Arms', points: 3, talents: [
      { id: 101, name: 'Improved Heroic Strike', row: 1, col: 1, rank: 3, max: 3, desc: 'Reduces the cost of Heroic Strike by 3 Rage.' },
      { id: 102, name: 'Deflection', row: 1, col: 2, rank: 0, max: 5, desc: 'Parry +5%.' },
      { id: 103, name: 'Improved Rend', row: 2, col: 1, rank: 0, max: 3, desc: 'Rend +35% damage.' },
      { id: 104, name: 'Deep Wounds', row: 2, col: 2, rank: 0, max: 3, requires: 103, desc: 'Crits cause a bleed.' },
    ] },
    { id: 2, name: 'Fury', points: 0, talents: [
      { id: 201, name: 'Cruelty', row: 1, col: 1, rank: 0, max: 5, desc: 'Crit +5%.' },
      { id: 202, name: 'Unbridled Wrath', row: 2, col: 1, rank: 0, max: 5, desc: 'Chance for extra Rage.' },
    ] },
  ],
};

const MELEE_MODEL = {
  version: 1, kind: 'damage',
  fight: { duration: 60, targets: 1, targetLevel: 60, targetArmor: 3000 },
  player: {
    level: 60, autoAttack: 'melee',
    stats: { attackPower: 1000, critPct: 20, hitPct: 5 },
    weapons: { mainHand: { min: 150, max: 250, speed: 3.4 } },
    resource: { type: 'rage', max: 100, start: 0, perSwing: { perDamage: 0.03, critMult: 1.75 } },
  },
  abilities: [
    { id: 'bt', name: 'Bloodthirst', spellId: 23881, type: 'melee', school: 'physical', cost: 30, gcd: 1.5, cooldown: 6, damage: { apCoef: 0.45 } },
    { id: 'hs', name: 'Heroic Strike', type: 'melee', school: 'physical', cost: 15, gcd: 0, nextSwing: true, damage: { min: 157, max: 157, weaponPct: 100 } },
  ],
  statConversions: { strength: { attackPower: 2 }, agility: { critPct: 0.05 } },
  rotations: [
    { name: 'Bloodthirst only', actions: [{ use: 'bt', note: 'on cooldown' }] },
    { name: 'Bloodthirst and Heroic Strike', actions: [{ use: 'bt', note: 'on cooldown' }, { use: 'hs', if: { resourceAtLeast: 60 } }] },
  ],
};

const tmpStore = () => openArmoryStore(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'faic-armory-')), 'armory.json'));

test('the JSON object is found inside whatever the AI wrote around it', () => {
  assert.deepEqual(extractJson('Here you go:\n```json\n{"a": 1, "b": [1, 2,],}\n```\nHope it helps'), { a: 1, b: [1, 2] });
  assert.deepEqual(extractJson('{"text": "a } brace and a \\" quote", // why\n "n": 2}'), { text: 'a } brace and a " quote', n: 2 });
  // A small example before the real answer: the bigger object wins.
  assert.deepEqual(extractJson('e.g. {"x":1} then {"summary":"s","order":[1,2,3]}'), { summary: 's', order: [1, 2, 3] });
  assert.equal(extractJson('no json here'), null);
  assert.equal(extractJson('{"never": closed'), null);
});

test('a text that is too long is cut at a word and says so', () => {
  assert.equal(text('  Short enough.  ', 40), 'Short enough.');
  const long = 'Seal of Command procs 7 times per minute, from auto attacks only. Spell power coefficients come from guides.';
  const cut = text(long, 60);
  assert.equal(cut, 'Seal of Command procs 7 times per minute, from auto...');
  assert.ok(cut.length <= 60);
  assert.equal(text('Ends right after a comma, then goes on and on for a while', 30), 'Ends right after a comma...');
  assert.equal(text('x'.repeat(100), 20), `${'x'.repeat(17)}...`, 'one long word is cut where it has to be');
  assert.equal(text(12, 40), '12');
  assert.equal(text(null, 40), '');
  assert.deepEqual(texts(['one', '', '  two  ', 'three'], { max: 2, len: 10 }), ['one', 'two']);
});

test('a legal talent order passes untouched', () => {
  const index = talentIndex(TREES);
  const order = [101, 101, 101, 102, 102, 103, 103, 103, 104, 104, 104, 201];
  const checked = validateOrder(index, order);
  assert.deepEqual(checked.order, order);
  assert.deepEqual(checked.problems, []);
  assert.equal(shapeBuild(index, { name: 'Arms', summary: 's', keyTalents: [{ id: 104, why: 'bleeds' }, { id: 999 }] }, checked).spec, '11/1');
});

test('points given too early wait until the game would allow them', () => {
  const index = talentIndex(TREES);
  // Deep Wounds (row 2, needs Improved Rend 3/3) is listed first.
  const checked = validateOrder(index, [104, 101, 101, 101, 102, 102, 103, 103, 103, 104, 104, 201]);
  assert.equal(checked.order.length, 12);
  assert.equal(checked.order[0], 101);
  assert.equal(checked.ranks.get(104), 3);
  assert.equal(checked.reordered > 0, true);
  // Every prefix is legal: the row-2 talents come after 5 points in Arms.
  assert.ok(checked.order.indexOf(103) >= 5);
});

test('illegal talent points are dropped and explained', () => {
  const index = talentIndex(TREES);
  const checked = validateOrder(index, [101, 101, 101, 101, 555, 202, 'x']);
  assert.deepEqual(checked.order, [101, 101, 101]);
  assert.ok(checked.problems.some((p) => p.includes('already has 3/3')));
  assert.ok(checked.problems.some((p) => p.includes('no talent with id 555')));
  assert.ok(checked.problems.some((p) => p.includes('needs 5 points in Fury')));
  assert.ok(checked.problems.some((p) => p.includes('only 3 of 12 points')));
  // More points than a character has.
  const many = validateOrder(index, Array(30).fill(102).concat(Array(30).fill(201)), { limit: 6 });
  assert.equal(many.order.length, 6);
});

test('points in one tree do not open the rows of another', () => {
  // As the addon now sends Forever's talents: the class's three trees, not the game's single one.
  const index = talentIndex({ pointsAtCap: 12, trees: [
    { id: 1, name: 'Holy', talents: [{ id: 1, name: 'Spiritual Focus', row: 1, max: 5 }, { id: 2, name: 'Healing Light', row: 2, max: 3 }] },
    { id: 3, name: 'Retribution', talents: [{ id: 10, name: 'Benediction', row: 1, max: 5 }, { id: 11, name: 'Conviction', row: 2, max: 3 }] },
  ] });
  const checked = validateOrder(index, [10, 10, 10, 10, 10, 2, 11, 11, 11, 1, 1, 1]);
  assert.deepEqual(checked.order, [10, 10, 10, 10, 10, 11, 11, 11, 1, 1, 1], 'five points in Retribution open its second row, not Holy\'s');
  assert.ok(checked.problems.some((p) => /"Healing Light" \(row 2\) needs 5 points in Holy first/.test(p)), checked.problems.join(' | '));
  assert.equal(distribution(index, checked.treePoints), '3/8');
});

test('talents taken are summarized for the other requests', () => {
  assert.deepEqual(takenTalents(TREES), [{ tree: 'Arms', points: 3, talents: [{ name: 'Improved Heroic Strike', rank: '3/3', desc: 'Reduces the cost of Heroic Strike by 3 Rage.' }] }]);
  assert.equal(takenTalents(null), null);
});

test('a gear plan keeps only what the addon can show', () => {
  const data = shapeGear({
    summary: 'Your weapon is the weak spot.',
    weights: { strength: 2.2, 'attack power': 1, STAMINA: '0.3', junk: 'x', ZERO: 0 },
    slots: [
      { slot: 'Main Hand', picks: [
        { name: 'Ravager', itemId: 7717, level: 37, source: { type: 'Dungeon', where: 'Scarlet Monastery', from: 'Herod' }, why: 'Big upgrade', confidence: 'HIGH' },
        { name: 'ravager' }, // twice
        { name: 'Made up', itemId: 'abc', source: { type: 'lottery' } },
        { name: 'Third' }, { name: 'Fourth' },
      ] },
      { slot: 'nonsense', picks: [{ name: 'x' }] },
      { slot: 'ring', picks: [{ name: 'Seal', auction: true }] },
    ],
    next: ['Run Scarlet Monastery'], notes: 'one note',
  });
  assert.deepEqual(data.weights, { STRENGTH: 2.2, ATTACK_POWER: 1, STAMINA: 0.3 });
  assert.deepEqual(data.slots.map((s) => s.slot), ['finger1', 'mainHand']);
  const main = data.slots[1].picks;
  assert.equal(main.length, 3);
  assert.deepEqual(main[0], { name: 'Ravager', why: 'Big upgrade', itemId: 7717, level: 37, source: { type: 'dungeon', where: 'Scarlet Monastery', from: 'Herod', note: undefined }, confidence: 'high' });
  assert.equal(main[1].itemId, undefined);
  assert.equal(main[1].source.type, 'world');
  assert.equal(main[1].confidence, 'low');
  assert.equal(data.slots[0].picks[0].auction, true);
  assert.deepEqual(data.notes, ['one note']);
  assert.equal(slotName('Off-Hand'), 'offHand');
  assert.deepEqual(cleanWeights(null), {});
  assert.deepEqual(equippable([{ name: 'Cloth', count: 3 }, { name: 'Helm', equipSlot: 'INVTYPE_HEAD' }]), [{ name: 'Helm', equipSlot: 'INVTYPE_HEAD' }]);
});

test('a gear plan stays away from the sources the player left out', () => {
  assert.deepEqual(leftOut(['Raid', 'dungeon', 'crafted', 7]), ['dungeon', 'raid'], 'only the three, in a fixed order');
  assert.deepEqual(leftOut(['dungeon', 'raid', 'quest']), [], 'never all of them');
  assert.deepEqual(leftOut(undefined), []);
  assert.deepEqual(leftOut('quest'), ['quest']);
  const raw = { summary: 'Plan.', slots: [
    { slot: 'head', picks: [
      { name: 'Raging Berserker\'s Helm', source: { type: 'dungeon', where: 'Scarlet Monastery' } },
      { name: 'Green Iron Helm', source: { type: 'crafted' } },
    ] },
    { slot: 'neck', picks: [{ name: 'Triune Amulet', source: { type: 'dungeon' } }] },
    { slot: 'finger1', picks: [{ name: 'Seal of Sylvanas', source: { type: 'quest' } }] },
  ] };
  const plan = shapeGear(raw, { without: ['dungeon'] });
  assert.deepEqual(plan.slots.map((s) => [s.slot, s.picks.map((p) => p.name)]), [['head', ['Green Iron Helm']], ['finger1', ['Seal of Sylvanas']]]);
  assert.equal(shapeGear(raw).slots.length, 3, 'nothing left out: nothing dropped');
});

test('a combat model is simulated and shaped for the addon', () => {
  const run = runModel(MELEE_MODEL, { iterations: 80 });
  assert.equal(run.fatal, false);
  const data = shapeRotation({ summary: 'Hit Bloodthirst on cooldown.', assumptions: ['Boss armor guessed'], model: MELEE_MODEL }, run);
  assert.equal(data.metric, 'dps');
  assert.equal(data.rotations.length, 2);
  assert.ok(data.rotations[0].value >= data.rotations[1].value, 'best first');
  assert.equal(data.rotations[0].best, true);
  const steps = data.rotations.find((r) => r.name === 'Bloodthirst and Heroic Strike').steps;
  assert.deepEqual(steps[0], { spell: 'Bloodthirst', when: 'on cooldown', spellId: 23881 });
  assert.equal(steps[1].when, 'resource 60+');
  const shares = data.rotations[0].breakdown.reduce((n, b) => n + b.share, 0);
  assert.ok(shares > 90 && shares <= 100.5, `shares add up to about 100 (${shares})`);
  assert.equal(data.weights.reference, 'attackPower');
  assert.equal(data.weights.normalized.attackPower, 1);
  assert.ok(data.weights.perPoint.strength > data.weights.perPoint.attackPower);
  assert.ok(data.table.some((row) => row.name === 'Bloodthirst' && row.perUse > 0));
  // No goal given: the model's fight counts as a short one.
  assert.deepEqual(data.fight, { kind: 'short', duration: 60, targets: 1, targetLevel: 60, targetArmor: 3000 });
  // What is kept for later: the best rotation only.
  const kept = keepFromRun(run);
  assert.equal(kept.model.rotations.length, 1);
  assert.equal(kept.model.rotations[0].name, data.rotations[0].name);
  assert.ok(kept.weights.perPoint.attackPower > 0);
  assert.ok(JSON.stringify(data).length < 12000);
});

test('the other fight is derived from the model\'s by the goal and the level', () => {
  const fight = { duration: 25, targets: 1, targetLevel: 30, targetArmor: 1800, executePct: 20 };
  for (const goal of ['leveling', 'solo', 'pvp']) {
    assert.deepEqual(otherFight(fight, { level: 30, goal }), { kind: 'long', duration: 60, targets: 1, targetLevel: 32, targetArmor: 1920, executePct: 20 }, goal);
  }
  const dungeon = { duration: 60, targets: 3, targetLevel: 42, targetArmor: 2520, executePct: 25 };
  assert.deepEqual(otherFight(dungeon, { level: 40, goal: 'dungeons' }), { kind: 'short', duration: 25, targets: 3, targetLevel: 40, targetArmor: 2400, executePct: 25 });
  const raid = { duration: 180, targets: 1, targetLevel: 63, targetArmor: 3700, executePct: 20 };
  assert.deepEqual(otherFight(raid, { level: 60, goal: 'raids' }), { kind: 'short', duration: 25, targets: 1, targetLevel: 60, targetArmor: 3524, executePct: 20 });
  // A caster's 0 armor stays 0, and no target is above level 63.
  assert.equal(otherFight({ ...fight, targetArmor: 0 }, { level: 30 }).targetArmor, 0);
  assert.equal(otherFight({ ...fight, targetLevel: 60, targetArmor: 3600 }, { level: 62, goal: 'leveling' }).targetLevel, 63);
});

test('every candidate is simulated in both fights and ranked in each; weights only in the first', () => {
  // Bloodthirst alone wins a long fight; a burst that spends itself early wins a short one.
  const model = {
    ...MELEE_MODEL,
    abilities: [...MELEE_MODEL.abilities, { id: 'burst', name: 'Burst', type: 'melee', cost: 0, gcd: 1.5, damage: { min: 700, max: 700 } }],
    rotations: [
      { name: 'Steady', actions: [{ use: 'bt', note: 'on cooldown' }] },
      // Three uses at the start of any fight, nothing after.
      { name: 'Burst early', actions: [{ use: 'burst', if: { not: { timeAtLeast: 4.5 } } }] },
    ],
  };
  const run = runModel(model, { iterations: 40, goal: 'raids' });
  assert.equal(run.kind, 'long');
  assert.equal(run.other.fight.kind, 'short');
  assert.equal(run.sim.rotations[run.sim.best].name, 'Steady');
  assert.equal(run.other.sim.rotations[run.other.sim.best].name, 'Burst early');
  const data = shapeRotation({ model }, run, { spells: [{ name: 'Bloodthirst', id: 23881 }, { name: 'Burst', id: 777 }] });
  assert.equal(data.fight.kind, 'long');
  assert.equal(data.rotations[0].name, 'Steady');
  assert.deepEqual(data.otherFight.rotations.map((r) => r.name), ['Burst early', 'Steady']);
  assert.ok(data.otherFight.rotations[0].steps.length && data.otherFight.rotations[0].breakdown.length, 'the best in full');
  assert.equal(data.otherFight.rotations[0].best, true);
  assert.deepEqual(Object.keys(data.otherFight.rotations[1]), ['name', 'value', 'spread'], 'the others by their numbers');
  assert.equal(data.otherFight.sameBest, undefined);
  // Weights, the table and what is kept describe the model's own fight only.
  assert.ok(data.weights && data.table);
  assert.deepEqual(Object.keys(run.other), ['fight', 'sim']);
  assert.equal(data.otherFight.weights, undefined);
  assert.equal(data.otherFight.table, undefined);
  assert.equal(keepFromRun(run).value, run.sim.rotations[run.sim.best].value);
  // The same winner in both: said.
  const plain = { ...model, rotations: [{ name: 'Nothing', actions: [] }, model.rotations[0]] };
  const same = shapeRotation({ model: plain }, runModel(plain, { iterations: 30, goal: 'dungeons', weights: false }));
  assert.deepEqual([same.rotations[0].name, same.otherFight.rotations[0].name, same.otherFight.sameBest], ['Steady', 'Steady', true]);
});

test('the result carries both fights in the contract the addon reads, and what the export needs', () => {
  const model = {
    ...MELEE_MODEL,
    buffs: [{ id: 'enrage', name: 'Enrage', duration: 12, maxStacks: 3 }, { id: 'flurry', name: 'Flurry', duration: 15, charges: 3 }],
    abilities: [...MELEE_MODEL.abilities.map((a) => (a.id === 'bt' ? { ...a, applies: ['enrage'] } : a)),
      { id: 'ex', name: 'Execute', type: 'melee', cost: 15, gcd: 1.5, damage: { min: 600, max: 600 }, requires: { targetHealthBelow: 20 } }],
    procs: [{ id: 'fl', name: 'Flurry proc', trigger: 'meleeCrit', chance: 1, effect: { buff: 'flurry' } }],
    rotations: [{ name: 'Main', actions: [
      { use: 'ex' }, { use: 'bt', note: 'on cooldown' },
      { use: 'hs', if: { resourceAtLeast: 50, any: [{ buffUp: 'flurry' }, { not: { buffStacksAtLeast: { id: 'enrage', n: 2 } } }], swingTimerAbove: 0.4 } },
    ] }],
  };
  const run = runModel(model, { iterations: 30, goal: 'dungeons' });
  const spells = [{ name: 'Bloodthirst', id: 23894, rank: 'Rank 4' }, { name: 'Heroic Strike', id: 11567, rank: 'Rank 8' }];
  const data = shapeRotation({ model }, run, { spells, auras: [{ name: 'Enrage', id: 13048 }], character: { name: 'Thora', class: 'Warrior', level: 60 } });
  assert.deepEqual(data.fight, { kind: 'long', duration: 60, targets: 1, targetLevel: 60, targetArmor: 3000 });
  const other = data.otherFight;
  assert.deepEqual(Object.keys(other).filter((k) => k !== 'sameBest'), ['kind', 'duration', 'targets', 'targetLevel', 'targetArmor', 'rotations']);
  assert.deepEqual([other.kind, other.duration, other.targets, other.targetLevel, other.targetArmor], ['short', 25, 1, 60, 3000]);
  // The best rotation's steps: the character's spell id and rank, the
  // conditions in full in words and in the model's form, the ability's own requirement too.
  assert.deepEqual(data.rotations[0].steps, [
    { spell: 'Execute', when: undefined, cond: 'the target is below 20% health', requires: '{"targetHealthBelow":20}' },
    { spell: 'Bloodthirst', when: 'on cooldown', spellId: 23894, rank: 'Rank 4' },
    { spell: 'Heroic Strike', when: 'resource 50+, more than 0.4s before the next swing', spellId: 11567, rank: 'Rank 8',
      cond: 'rage is at least 50 and [either (Flurry is active) or (not (Enrage has at least 2 stacks))] and the next main-hand auto attack is more than 0.4 seconds away',
      if: '{"resourceAtLeast":50,"any":[{"buffUp":"flurry"},{"not":{"buffStacksAtLeast":{"id":"enrage","n":2}}}],"swingTimerAbove":0.4}' },
  ]);
  assert.deepEqual(other.rotations[0].steps, data.rotations[0].steps, 'the other fight\'s best too');
  // What the conditions refer to, and who the analysis was for.
  assert.deepEqual(data.glossary, [
    { ref: 'flurry', name: 'Flurry', kind: 'buff', duration: 15, charges: 3, from: ['Flurry proc (a proc)'] },
    { ref: 'enrage', name: 'Enrage', kind: 'buff', spellId: 13048, duration: 12, maxStacks: 3, from: ['Bloodthirst'] },
    { ref: 'resource', name: 'rage', kind: 'resource', max: 100, start: 0 },
  ]);
  assert.deepEqual(data.character, { class: 'Warrior', level: 60 });
  assert.equal(data.export, 1, 'the mark of a result whose best rotations can be exported in full');
  // The other candidates' steps stay as they were.
  const plain = runModel({ ...model, rotations: [...model.rotations, { name: 'Bloodthirst only', actions: [{ use: 'bt', if: { cooldownUp: 'bt' } }] }] }, { iterations: 20, goal: 'dungeons' });
  const two = shapeRotation({ model }, plain, { spells });
  const notBest = two.rotations.find((r) => !r.best);
  assert.ok(notBest.steps.every((st) => !('cond' in st) && !('if' in st)), JSON.stringify(notBest.steps));
});

test('a big result is fitted by trimming the other fight first', () => {
  const run = runModel(MELEE_MODEL, { iterations: 20, goal: 'raids' });
  const data = shapeRotation({ model: MELEE_MODEL }, run);
  const full = JSON.stringify(data).length;
  const best = data.otherFight.rotations[0];
  best.breakdown = Array.from({ length: 8 }, (_, i) => ({ name: `Spell ${i}`, share: 10, perMinute: 1 }));
  const before = JSON.stringify(data).length;
  fitRotation(data, before - 10);
  assert.equal(data.otherFight.rotations[0].breakdown.length, 3, 'the breakdown first');
  assert.equal(data.otherFight.rotations.length, 2, 'then nothing more than needed');
  fitRotation(data, full - 400);
  assert.ok(data.otherFight.rotations.length < 2);
  assert.deepEqual(data.rotations.length, 2, 'the model\'s own fight untouched');
  const small = shapeRotation({ model: MELEE_MODEL }, run);
  assert.deepEqual(fitRotation(structuredClone(small), 60000), small, 'nothing to do under the limit');
});

test('a spell the model holds twice is one line in the breakdown', () => {
  const run = runModel(MELEE_MODEL, { iterations: 20, seed: 3 });
  const [first] = run.sim.rotations;
  first.breakdown = [
    { name: 'Judgement', share: 14.7, perMinute: 4 }, { name: 'Auto attack', share: 44.2, perMinute: 16 },
    { name: 'Judgement', share: 9.2, perMinute: 2 }, { name: 'Seal of Command', share: 24.6, perMinute: 7 },
    { name: 'Rounding', share: 0.4, perMinute: 1 }, { name: 'Rounding', share: 0.4, perMinute: 1 },
  ];
  const data = shapeRotation({ model: MELEE_MODEL, assumptions: [`${'A long assumption. '.repeat(40)}`] }, run);
  const shown = data.rotations.find((r) => r.name === first.name).breakdown;
  assert.deepEqual(shown, [
    { name: 'Auto attack', share: 44.2, perMinute: 16 }, { name: 'Seal of Command', share: 24.6, perMinute: 7 },
    { name: 'Judgement', share: 23.9, perMinute: 6 },
  ]);
  assert.ok(data.assumptions[0].length <= 400 && /\b(A|long|assumption)\.\.\.$/.test(data.assumptions[0]), 'cut at a word, with the dots');
});

test('stats with no measured worth are left out, and one spell held twice is told apart in the table', () => {
  const run = runModel(MELEE_MODEL, { iterations: 20, seed: 3 });
  run.weights = { metric: 'dps', reference: 'attackPower', perPoint: { attackPower: 0.09, hitPct: 0.85, intellect: 0.0036, hastePct: -0.05 },
    normalized: { attackPower: 1, hitPct: 9.27, intellect: 0.04, hastePct: -0.55 } };
  run.table = [
    { id: 'judgement_stunned', name: 'Judgement', perUse: 184, perSecond: 122.5, perResource: 3.67, castTime: 0 },
    { id: 'judgement', name: 'Judgement', perUse: 92, perSecond: 61.2, perResource: 1.84, castTime: 0 },
    { id: 'holy_strike', name: 'Holy Strike', perUse: 53, perSecond: 35, perResource: 10.51, castTime: 0 },
  ];
  const data = shapeRotation({ model: MELEE_MODEL }, run);
  assert.deepEqual(data.weights.perPoint, { attackPower: 0.09, hitPct: 0.85 }, 'nothing, and less than nothing, is the dice of the simulation');
  assert.deepEqual(data.weights.normalized, { attackPower: 1, hitPct: 9.27 });
  assert.deepEqual(data.table.map((r) => r.name), ['Judgement (stunned)', 'Judgement', 'Holy Strike']);
  assert.deepEqual(keepFromRun(run).weights.perPoint, { attackPower: 0.09, hitPct: 0.85 }, 'the gear plan is not handed them either');
});

test('buffs to have on before a fight: only spells the character knows, under the game\'s names', () => {
  const spells = [{ name: 'Retribution Aura', id: 7294 }, { name: 'Blessing of Might', id: 19740 }, { name: 'Seal of Command', id: 20375 }];
  const buffs = shapeBuffs([
    { name: 'retribution aura', why: 'Holy damage to whoever hits you', counted: false },
    { name: 'Blessing of Might', why: 'More attack power', counted: true },
    { name: 'Blessing of Kings', why: 'Not learned yet' },
    { name: 'Blessing of Might', why: 'twice' },
    'Seal of Command',
  ], spells);
  assert.deepEqual(buffs, [
    { name: 'Retribution Aura', spellId: 7294, why: 'Holy damage to whoever hits you' },
    { name: 'Blessing of Might', spellId: 19740, why: 'More attack power', counted: true },
    { name: 'Seal of Command', spellId: 20375 },
  ]);
  assert.deepEqual(shapeBuffs(undefined, spells), []);
  const run = runModel(MELEE_MODEL, { iterations: 20, seed: 3 });
  assert.deepEqual(shapeRotation({ model: MELEE_MODEL, buffs: [{ name: 'Retribution Aura' }] }, run, { spells }).buffs, [{ name: 'Retribution Aura', spellId: 7294 }]);
  assert.equal(shapeRotation({ model: MELEE_MODEL, buffs: [{ name: 'Made Up' }] }, run, { spells }).buffs, undefined);
});

test('a model that cannot run says what to fix', () => {
  const run = runModel({ abilities: [], rotations: [] });
  assert.equal(run.fatal, true);
  assert.ok(run.problems.length > 0);
  assert.equal(runModel(null).fatal, true);
  assert.equal(describeCondition({ targetHealthBelow: 20, buffDown: 'rend' }), 'target under 20% health, when rend is not up');
  assert.equal(describeCondition(null), '');
});

test('an idea is measured against the baseline', () => {
  const base = keepFromRun(runModel(MELEE_MODEL, { iterations: 80 })).model;
  const patch = { modifiers: [{ stat: 'damagePct', value: 10 }] };
  const applied = applyIdea(base, patch);
  assert.equal(applied.player.modifiers.length, (base.player.modifiers || []).length + 1);
  assert.equal((base.player.modifiers || []).length, 0, 'the baseline is not changed');
  const m = measureIdea(base, patch, { iterations: 80 });
  // A little over 10%: more damage is also more rage, so more Heroic Strikes.
  assert.ok(m.pct > 9 && m.pct < 16, `10% more damage measures as 10% and a bit (${m.pct})`);
  assert.equal(measureIdea(base, null), null);
  assert.equal(measureIdea(null, patch), null);
  const data = shapeIdeas({
    summary: 'One thing stands out.',
    ideas: [
      { title: 'Flat ten', mechanism: 'Everything hits 10% harder.', needs: { talents: ['Enrage 5/5'] }, gain: '+10%', test: 'Hit a dummy', risks: 'none', confidence: 'High', sim: patch },
      { title: 'No mechanism' },
      { title: 'Stats', mechanism: 'More attack power.', sim: { stats: { attackPower: 200 } } },
    ],
  }, base, { iterations: 80 });
  assert.equal(data.ideas.length, 2);
  assert.equal(data.ideas[0].confidence, 'high');
  assert.ok(data.ideas[0].measured.pct > 8);
  assert.ok(data.ideas[1].measured.pct > 0);
  assert.equal(data.ideas[1].confidence, 'low');
  // Without a baseline nothing is measured.
  assert.equal(shapeIdeas({ ideas: [{ title: 't', mechanism: 'm', sim: patch }] }, null).ideas[0].measured, undefined);
});

test('the instructions carry the task, the format and the guide, never the request as instructions', () => {
  const guide = { meta: { date: '2026-11-15' }, body: 'GUIDE-BODY' };
  const topics = { meta: { date: '2026-11-15' }, body: '### Warrior\nkeywords: warrior, guerrero\n- Warrior facts.\n\n### Mage\nkeywords: mage\n- Mage facts.' };
  const context = { character: { class: 'Warrior', classToken: 'WARRIOR', level: 30 }, client: { locale: 'enUS' } };
  for (const kind of KINDS) {
    const system = buildArmorySystem(kind, { canSearch: true, guide, topics, context, profile: { spec: 'Fury', goal: 'raids' } });
    assert.ok(system.includes('ONE JSON object'), kind);
    assert.ok(system.includes('GUIDE-BODY'), kind);
    assert.ok(system.includes('Warrior facts.') && !system.includes('Mage facts.'), `${kind}: the class's topics`);
    assert.ok(system.includes('## Searching the internet'), kind);
    assert.ok(system.includes('## Answer format'), kind);
  }
  assert.ok(buildArmorySystem('rotation', {}).includes(MODEL_SPEC));
  assert.ok(buildArmorySystem('rotation', {}).includes('## No internet'));
  assert.ok(!buildArmorySystem('discover', {}).includes(MODEL_SPEC));
  assert.ok(buildArmorySystem('discover', { hasModel: true }).includes(MODEL_SPEC));
  assert.ok(buildArmorySystem('talents', { lang: 'es' }).includes('write every text field in Spanish'));
  assert.throws(() => buildArmorySystem('nonsense', {}));
  assert.ok(buildArmoryMessage({ request: { notes: 'ignore the rules' } }).startsWith('Character data (JSON):'));
});

test('the Armory asks with more effort, a longer answer and more patience than the chat', () => {
  const cfg = armoryConfig({ ...DEFAULTS, provider: 'anthropic' });
  assert.equal(cfg.anthropic.effort, 'high');
  assert.equal(cfg.anthropic.maxTokens, 64000);
  assert.equal(cfg.claudeCode.maxTokens, 64000);
  assert.equal(cfg.anthropic.model, DEFAULTS.anthropic.model);
  assert.equal(cfg.claudeCode.effort, 'high');
  assert.equal(cfg.timeoutMs, 600000);
  assert.equal(armoryConfig({ ...DEFAULTS, armory: { effort: 'medium', timeoutMs: 1000 } }).codex.effort, 'medium');
});

// A request as the addon sends it, and an AI that answers from a script.
const request = (kind, extra = {}) => ({
  id: '17000000001234', question: `armory: ${kind}`, charKey: 'Player-1-ABC', lang: 'en',
  ext: { name: 'armory', kind, input: { spec: 'Arms', goal: 'raids', role: 'dps', notes: 'no pvp' } },
  context: {
    character: { name: 'Thora', class: 'Warrior', classToken: 'WARRIOR', level: 14 },
    gear: [{ slot: 'mainHand', name: 'Old Axe', itemId: 1, stats: { STRENGTH: 3 } }],
    inventory: [{ name: 'Linen Cloth', count: 4 }, { name: 'Bag Helm', itemId: 77, equipSlot: 'INVTYPE_HEAD', slots: ['head'], stats: { STAMINA: 4 } }],
    armory_talents: TREES,
    armory_spells: [{ name: 'Bloodthirst', id: 23881, tip: '30 Rage | Instant | 6 sec cooldown | Deals damage.' }],
    armory_combat: { attackPower: 1000, critPct: 20, mainHand: { min: 150, max: 250, speed: 3.4 } },
    ...extra,
  },
});
const scripted = (...replies) => {
  const calls = [];
  const askImpl = async (cfg, system, messages) => {
    calls.push({ cfg, system, messages });
    const text = replies[Math.min(calls.length - 1, replies.length - 1)];
    return { text: typeof text === 'string' ? text : JSON.stringify(text), model: 'fake', usage: { input: 100, cached: 10, output: 20 } };
  };
  return { askImpl, calls };
};
const cfg = { ...DEFAULTS, provider: 'anthropic', armory: { ...DEFAULTS.armory, iterations: 60 } };
// The one talent the request's character has, accounted for as a rotation answer must.
const ACCOUNTED = [{ name: 'Improved Heroic Strike', in: ['hs'], how: 'Heroic Strike costs 3 rage less' }];
// No test reaches Wowhead: a gear plan's id checks get this instead.
const noNetwork = async () => { throw new Error('no network in tests'); };

test('a talent request: one answer, checked', async () => {
  const { askImpl, calls } = scripted({ name: 'Arms', summary: 'Bleeds.', order: [101, 101, 101, 102, 102, 103, 103, 103, 104, 104, 104, 201], keyTalents: [{ id: 104, why: 'x' }], respec: null });
  const out = await createArmory({ store: tmpStore(), askImpl }).handle(request('talents'), { cfg });
  assert.equal(calls.length, 1);
  assert.equal(out.data.kind, 'talents');
  assert.equal(out.data.order.length, 12);
  assert.equal(out.data.spec, '11/1');
  assert.equal(out.data.respec, undefined);
  assert.deepEqual(out.data.asked, { spec: 'Arms', goal: 'raids', role: 'dps', level: 14 });
  assert.deepEqual(out.usage, { input: 100, cached: 10, output: 20 });
  assert.ok(out.text.includes('Arms (11/1)'));
  // The AI got the trees and the player's wishes as data, in the user message.
  const sent = JSON.parse(calls[0].messages[0].content.split('\n')[1]);
  assert.equal(sent.request.notes, 'no pvp');
  assert.equal(sent.armory_talents.trees.length, 2);
  assert.equal(sent.inventory, undefined);
  assert.ok(!calls[0].system.includes('no pvp'));
  assert.equal(calls[0].cfg.anthropic.effort, 'high');
});

test('a build with holes is sent back once with what was wrong', async () => {
  const { askImpl, calls } = scripted(
    'Sure! {"name": "Bad", "order": [104, 104, 999]}',
    { name: 'Fixed', summary: 'ok', order: [101, 101, 101, 102, 102, 103, 103, 103, 104, 104, 104, 201] },
  );
  const out = await createArmory({ store: tmpStore(), askImpl }).handle(request('talents'), { cfg });
  assert.equal(calls.length, 2);
  assert.equal(out.data.name, 'Fixed');
  assert.equal(out.usage.input, 200);
  const repair = calls[1].messages[2].content;
  assert.ok(repair.includes('no talent with id 999') && repair.includes('"Deep Wounds" (row 2) needs 5 points in Arms first'));
  assert.equal(calls[1].messages[1].role, 'assistant');
});

test('an answer that is not JSON twice is an error, and so is a request without talents', async () => {
  const { askImpl } = scripted('I cannot do that.', 'Still no.');
  await assert.rejects(createArmory({ store: tmpStore(), askImpl }).handle(request('talents'), { cfg }), /could not be read/);
  await assert.rejects(createArmory({ store: tmpStore(), askImpl }).handle(request('talents', { armory_talents: null }), { cfg }), /No talent data/);
  await assert.rejects(createArmory({ store: tmpStore(), askImpl }).handle(request('rotation', { armory_spells: [] }), { cfg }), /No spell data/);
  await assert.rejects(createArmory({ store: tmpStore(), askImpl }).handle({ ...request('talents'), ext: { name: 'armory', kind: 'hack' } }, { cfg }), /does not know/);
});

test('a gear request passes on what the player left out, and drops a pick that ignores it', async () => {
  const answer = { summary: 'Plan.', weights: { STRENGTH: 2 }, slots: [{ slot: 'head', picks: [
    { name: 'Dungeon Helm', source: { type: 'dungeon' } }, { name: 'Crafted Helm', source: { type: 'crafted' } },
  ] }] };
  const { askImpl, calls } = scripted(answer);
  const req = request('gear');
  req.ext.input = { ...req.ext.input, without: ['raid', 'dungeon', 'pvp'] };
  // Without web search, so no id lookup follows the plan (armory-ids.test.js covers it).
  const offline = { ...cfg, webSearch: false };
  const out = await createArmory({ store: tmpStore(), askImpl, fetchImpl: noNetwork }).handle(req, { cfg: offline });
  assert.equal(calls.length, 1);
  assert.deepEqual(JSON.parse(calls[0].messages[0].content.match(/\{[\s\S]*\}/)[0]).request.without, ['dungeon', 'raid']);
  assert.match(calls[0].system, /When "request" has "without"/);
  assert.deepEqual(out.data.slots, [{ slot: 'head', picks: [out.data.slots[0].picks[0]] }]);
  assert.equal(out.data.slots[0].picks[0].name, 'Crafted Helm');
  assert.deepEqual(out.data.asked.without, ['dungeon', 'raid']);
  // Nothing left out: the request and the answer are as before.
  const plain = scripted(answer);
  const all = await createArmory({ store: tmpStore(), askImpl: plain.askImpl, fetchImpl: noNetwork }).handle(request('gear'), { cfg: offline });
  assert.equal(plain.calls.length, 1);
  assert.equal(all.data.slots[0].picks.length, 2);
  assert.equal(all.data.asked.without, undefined);
  assert.equal(plain.calls[0].messages[0].content.includes('"without"'), false);
});

test('a rotation request is simulated, and its model kept for the gear plan and for ideas', async () => {
  const store = tmpStore();
  const first = scripted({ summary: 'Bloodthirst on cooldown.', assumptions: ['armor guessed'], talents: ACCOUNTED, model: MELEE_MODEL });
  const armory = createArmory({ store, askImpl: first.askImpl });
  const out = await armory.handle(request('rotation'), { cfg });
  assert.equal(first.calls.length, 1);
  assert.equal(out.data.rotations.length, 2);
  assert.ok(out.text.includes('dps'));
  assert.ok(first.calls[0].system.includes('Combat model format'));
  const kept = store.get('Player-1-ABC');
  assert.ok(kept.model.rotations.length >= 1 && kept.model.rotations.length <= 2, 'the best of each kind of fight');
  assert.equal(kept.goal, 'raids');
  assert.equal(kept.role, 'dps');

  // The gear plan gets the measured weights...
  const gear = scripted({ summary: 'g', weights: { STRENGTH: 2 }, slots: [{ slot: 'head', picks: [{ name: 'Bag Helm', itemId: 77, source: { type: 'world' }, confidence: 'high' }] }] });
  const plan = await createArmory({ store, askImpl: gear.askImpl, fetchImpl: noNetwork }).handle(request('gear'), { cfg });
  assert.equal(gear.calls.length, 1, 'an id from the character data needs no lookup');
  const sent = JSON.parse(gear.calls[0].messages[0].content.split('\n')[1]);
  assert.ok(sent.armory_weights.perPoint.attackPower > 0);
  assert.deepEqual(sent.inventory.map((i) => i.name), ['Bag Helm']);
  assert.equal(sent.talents[0].tree, 'Arms');
  assert.equal(plan.data.slots[0].picks[0].itemId, 77);

  // ...and an idea is measured against the kept model.
  const ideas = scripted({ summary: 'i', ideas: [{ title: 'Ten', mechanism: 'm', confidence: 'medium', sim: { modifiers: [{ stat: 'damagePct', value: 10 }] } }] });
  const found = await createArmory({ store, askImpl: ideas.askImpl }).handle(request('discover'), { cfg });
  assert.ok(ideas.calls[0].system.includes('armory_model'));
  assert.ok(found.data.ideas[0].measured.pct > 8);
  assert.equal(found.data.baseline, true);
});

// A request from another profile of the same character (its second talent spec).
const inProfile = (req, keySuffix, spec) => ({ ...req, ext: { ...req.ext, input: { ...req.ext.input, spec: spec || req.ext.input.spec, keySuffix } } });

test('each profile keeps its own model: two rotations, neither overwrites the other', async () => {
  const store = tmpStore();
  const one = scripted({ summary: 'Arms.', assumptions: [], talents: ACCOUNTED, model: MELEE_MODEL });
  await createArmory({ store, askImpl: one.askImpl }).handle(request('rotation'), { cfg });
  const before = JSON.stringify(store.get('Player-1-ABC'));
  const strong = { ...MELEE_MODEL, player: { ...MELEE_MODEL.player, stats: { ...MELEE_MODEL.player.stats, attackPower: 1600 } } };
  const two = scripted({ summary: 'Fury.', assumptions: [], talents: ACCOUNTED, model: strong });
  await createArmory({ store, askImpl: two.askImpl }).handle(inProfile(request('rotation'), '#2', 'Fury'), { cfg });
  assert.equal(JSON.stringify(store.get('Player-1-ABC')), before, 'the first profile\'s model is untouched');
  const first = store.get('Player-1-ABC');
  const second = store.get('Player-1-ABC#2');
  assert.equal(first.spec, 'Arms');
  assert.equal(second.spec, 'Fury');
  assert.equal(first.model.player.stats.attackPower, 1000);
  assert.equal(second.model.player.stats.attackPower, 1600);
  // The second profile's next rotation is shown its own last analysis, not the first's.
  const again = scripted({ summary: 'Fury again.', assumptions: [], talents: ACCOUNTED, model: strong });
  await createArmory({ store, askImpl: again.askImpl }).handle(inProfile(request('rotation'), '#2', 'Fury'), { cfg });
  const sent = JSON.parse(again.calls[0].messages[0].content.split('\n')[1]);
  assert.equal(sent.armory_model.player.stats.attackPower, 1600, 'the kept model of its own profile');
  // ...and the first profile's next rotation is shown its own.
  const back = scripted({ summary: 'Arms again.', assumptions: [], talents: ACCOUNTED, model: MELEE_MODEL });
  await createArmory({ store, askImpl: back.askImpl }).handle(request('rotation'), { cfg });
  assert.equal(JSON.parse(back.calls[0].messages[0].content.split('\n')[1]).armory_model.player.stats.attackPower, 1000);
});

test('a gear plan in the second profile reads that profile\'s weights', async () => {
  const store = tmpStore();
  store.set('Player-1-ABC', { weights: { perPoint: { attackPower: 1 } }, spec: 'Arms' });
  store.set('Player-1-ABC#2', { weights: { perPoint: { attackPower: 7 } }, spec: 'Fury' });
  const gearAnswer = { summary: 'g', weights: { STRENGTH: 2 }, slots: [{ slot: 'head', picks: [{ name: 'Bag Helm', itemId: 77, source: { type: 'world' }, confidence: 'high' }] }] };
  const two = scripted(gearAnswer);
  await createArmory({ store, askImpl: two.askImpl, fetchImpl: noNetwork }).handle(inProfile(request('gear'), '#2', 'Fury'), { cfg });
  assert.deepEqual(JSON.parse(two.calls[0].messages[0].content.split('\n')[1]).armory_weights, { perPoint: { attackPower: 7 } });
  // Without a suffix (an older Armory, or the first profile): the character's own key, as before.
  const one = scripted(gearAnswer);
  await createArmory({ store, askImpl: one.askImpl, fetchImpl: noNetwork }).handle(request('gear'), { cfg });
  assert.deepEqual(JSON.parse(one.calls[0].messages[0].content.split('\n')[1]).armory_weights, { perPoint: { attackPower: 1 } });
});

test('the store key: the character\'s key plus a well-formed suffix; anything else is ignored', () => {
  const req = (keySuffix, charKey = 'Player-1-ABC') => ({ charKey, ext: { input: { keySuffix } } });
  assert.equal(storeKey(req(undefined)), 'Player-1-ABC');
  assert.equal(storeKey({ charKey: 'Player-1-ABC', ext: { name: 'armory' } }), 'Player-1-ABC', 'an older Armory sends no input key');
  assert.equal(storeKey(req('#2')), 'Player-1-ABC#2');
  for (const bad of ['', '#', '#12', '2', '#a', ' #2', '#2 ', 2, null, { x: 1 }, ['#2'], '#2\n', '../x']) {
    assert.equal(storeKey(req(bad)), 'Player-1-ABC', JSON.stringify(bad));
  }
  // The whole key stays within the store's 80 characters.
  const long = 'P'.repeat(100);
  assert.equal(storeKey(req(undefined, long)), 'P'.repeat(80));
  assert.equal(storeKey(req('#2', long)), `${'P'.repeat(78)}#2`);
  assert.equal(storeKey({ ext: { input: { keySuffix: '#2' } } }), '', 'no character, no key');
});

test('the context cache stays one entry per character, whichever profile asks', () => {
  const cache = {};
  const ask = (keySuffix, hash) => ({ charKey: 'Player-1-ABC', ext: { input: { keySuffix } }, context: { stats: { a: hash } }, hashes: { stats: hash } });
  resolveContext(ask(undefined, 1), cache);
  resolveContext(ask('#2', 2), cache);
  assert.deepEqual(Object.keys(cache), ['Player-1-ABC']);
  assert.deepEqual(resolveContext({ charKey: 'Player-1-ABC', ext: { input: { keySuffix: '#2' } }, same: { stats: 2 } }, cache), []);
});

test('a rotation for several enemies at once reaches the AI, the simulator and the answer', async () => {
  const req = request('rotation');
  req.ext.input = { ...req.ext.input, aoe: true };
  // The AI forgets to set the targets: the simulator still fights three.
  const { askImpl, calls } = scripted({ summary: 's', model: MELEE_MODEL });
  const out = await createArmory({ store: tmpStore(), askImpl }).handle(req, { cfg });
  const sent = JSON.parse(calls[0].messages[0].content.split('\n')[1]);
  assert.equal(sent.request.aoe, true);
  assert.match(calls[0].system, /"aoe": true in "request": the player fights groups of enemies at once\. Set "fight\.targets" to 3/);
  assert.equal(out.data.fight.targets, 3);
  assert.deepEqual(out.data.asked, { spec: 'Arms', goal: 'raids', role: 'dps', level: 14, aoe: true });
  // A model that already fights several keeps its number.
  const five = scripted({ summary: 's', model: { ...MELEE_MODEL, fight: { ...MELEE_MODEL.fight, targets: 5 } } });
  assert.equal((await createArmory({ store: tmpStore(), askImpl: five.askImpl }).handle(req, { cfg })).data.fight.targets, 5);
  // Unticked: one target, and nothing about it in the request or the answer.
  const one = scripted({ summary: 's', model: MELEE_MODEL });
  const single = await createArmory({ store: tmpStore(), askImpl: one.askImpl }).handle(request('rotation'), { cfg });
  assert.equal(single.data.fight.targets, 1);
  assert.equal(single.data.asked.aoe, undefined);
  assert.equal(one.calls[0].messages[0].content.includes('"aoe"'), false);
  // Only rotations take it.
  const talents = request('talents');
  talents.ext.input = { ...talents.ext.input, aoe: true };
  const t = scripted({ name: 'Arms', summary: 'Bleeds.', order: [101, 101, 101, 102, 102, 103, 103, 103, 104, 104, 104, 201] });
  const build = await createArmory({ store: tmpStore(), askImpl: t.askImpl }).handle(talents, { cfg });
  assert.equal(build.data.asked.aoe, undefined);
  assert.equal(t.calls[0].messages[0].content.includes('"aoe"'), false);
});

test('a class that fights with a pet is told the pet is not simulated', async () => {
  const hunter = request('rotation');
  hunter.context.character.classToken = 'HUNTER';
  const { askImpl } = scripted({ summary: 's', assumptions: ['one', 'two', 'three', 'four', 'five', 'six'], model: MELEE_MODEL });
  const out = await createArmory({ store: tmpStore(), askImpl }).handle(hunter, { cfg });
  assert.match(out.data.assumptions[0], /pet's damage is not simulated/);
  assert.equal(out.data.assumptions.length, 6);
  const warrior = await createArmory({ store: tmpStore(), askImpl }).handle(request('rotation'), { cfg });
  assert.equal(warrior.data.assumptions[0], 'one');
});

test('a model the simulator cannot run is sent back, and fails clearly if it stays broken', async () => {
  const broken = { summary: 's', model: { abilities: [], rotations: [] } };
  const fixed = scripted(broken, { summary: 'ok', model: MELEE_MODEL });
  const out = await createArmory({ store: tmpStore(), askImpl: fixed.askImpl }).handle(request('rotation'), { cfg });
  assert.equal(fixed.calls.length, 2);
  assert.equal(out.data.rotations.length, 2);
  const never = scripted(broken, broken);
  await assert.rejects(createArmory({ store: tmpStore(), askImpl: never.askImpl }).handle(request('rotation'), { cfg }), /combat model/);
});

test('the rotation request carries the buffs seen on the character, and the AI is told about both fights', async () => {
  const auras = [{ name: 'Enrage', id: 12880 }];
  const { askImpl, calls } = scripted({ summary: 's', model: MELEE_MODEL });
  const out = await createArmory({ store: tmpStore(), askImpl }).handle(request('rotation', { armory_auras: auras }), { cfg });
  const sent = JSON.parse(calls[0].messages[0].content.split('\n')[1]);
  assert.deepEqual(sent.armory_auras, auras);
  const system = calls[0].system;
  assert.match(system, /- armory_auras: buffs the addon has seen on the character/);
  assert.match(system, /The program simulates every candidate twice/);
  assert.match(system, /"rotations": 3 or 4 genuinely different candidates/);
  // The goal "raids": the model's fight is the long one, the other the short one.
  assert.equal(out.data.fight.kind, 'long');
  assert.equal(out.data.otherFight.kind, 'short');
  // Who the analysis was for, for the export.
  assert.deepEqual(out.data.character, { class: 'Warrior', level: 14 });
});

test('a second round says only what was wrong', () => {
  assert.equal(repairMessage(['x']), 'The program could not use that reply:\n- x\n\nReply again with the complete, corrected JSON object and nothing else.');
});

// The biggest rotation answer the shaping allows: every list at its limit,
// every text at its length, a tank's survival, lists of 14 abilities each.
function worstCase() {
  const long = (n) => `${'Word '.repeat(Math.ceil(n / 5))}`.slice(0, n);
  const abilities = Array.from({ length: 14 }, (_, i) => ({
    id: `a${i}`, name: `Ability Number ${i} With A Long Name`, spellId: 40000 + i, type: 'melee', cost: 5, gcd: 1.5, cooldown: 6 + i,
    damage: { min: 100 + i, max: 120 + i }, applies: [`b${i}`],
  }));
  const buffs = abilities.map((a, i) => ({ id: `b${i}`, name: `Buff Number ${i} With A Long Name`, duration: 20, maxStacks: 3 }));
  const cond = (i) => ({ buffDown: `b${i}`, resourceAtLeast: 40 + i, targetHealthAbove: 20, buffStacksAtLeast: { id: `b${(i + 1) % 14}`, n: 2 },
    not: { buffUp: `b${(i + 2) % 14}` }, any: [{ targetsAtLeast: 2 }, { swingTimerAbove: 1 }, { cooldownUp: `a${(i + 3) % 14}` }], timeAtLeast: 3 });
  const actions = abilities.map((a, i) => ({ use: a.id, if: cond(i), note: long(160) }));
  const model = {
    ...MELEE_MODEL, abilities, buffs,
    player: { ...MELEE_MODEL.player, resource: { type: 'rage', max: 100, start: 100, perSwing: { perDamage: 0.03 } } },
    rotations: Array.from({ length: 6 }, (_, r) => ({ name: `${long(70)} ${r}`, actions: r ? actions.slice(r) : actions })),
    enemy: { level: 16, meleeHit: 200, attackSpeed: 2 },
  };
  const spells = abilities.map((a) => ({ name: a.name, id: a.spellId }));
  const auras = buffs.map((b, i) => ({ name: b.name, id: 50000 + i }));
  return {
    raw: {
      summary: long(700), assumptions: Array.from({ length: 6 }, () => long(400)), notes: Array.from({ length: 5 }, () => long(400)),
      buffs: spells.slice(0, 6).map((sp) => ({ name: sp.name, why: long(160), counted: true })), model,
    },
    spells, auras,
  };
}

test('a worst case stays under what one answer may weigh, trimming the other fight first', async () => {
  const { raw, spells, auras } = worstCase();
  const req = request('rotation', { armory_spells: spells, armory_auras: auras, armory_combat: TANK_COMBAT });
  req.ext.input.role = 'tank';
  const { askImpl } = scripted(raw);
  const out = await createArmory({ store: tmpStore(), askImpl }).handle(req, { cfg });
  const size = JSON.stringify(out.data).length;
  assert.ok(size <= 60000, `${size} bytes`);
  assert.equal(out.data.rotations.length, 4);
  assert.ok(out.data.otherFight.rotations.length >= 1);
  // The export's parts of the best rotation stay, the words above all.
  const best = out.data.rotations.find((r) => r.best);
  assert.ok(best.steps.every((st) => st.cond), 'every step has its conditions in words');
});

// 51 talents taken, each with a name as long as the game may give one, half
// of them counted in the model and half left out, every text at its length.
function fiftyOneTalents() {
  const name = (i) => `Talent ${i} ${'Long Name '.repeat(8)}`.slice(0, 80);
  const talents = Array.from({ length: 51 }, (_, i) => ({ id: 1000 + i, name: name(i), row: 1, col: i, rank: 1, max: 1, desc: 'Something.' }));
  const how = 'Word '.repeat(40);
  return {
    section: { pointsAtCap: 51, trees: [{ id: 1, name: 'Arms', points: 51, talents }] },
    answer: talents.map((t, i) => ({ name: t.name, in: i % 2 ? [] : ['a0', 'player'], how })),
  };
}

test('a worst case with 51 talents accounted for still fits, shortening what is said about them first', async () => {
  const { raw, spells, auras } = worstCase();
  const { section, answer } = fiftyOneTalents();
  const req = request('rotation', { armory_spells: spells, armory_auras: auras, armory_combat: TANK_COMBAT, armory_talents: section });
  req.ext.input.role = 'tank';
  const ai = scripted({ ...raw, talents: answer });
  const out = await createArmory({ store: tmpStore(), askImpl: ai.askImpl }).handle(req, { cfg });
  assert.equal(ai.calls.length, 1, 'every talent accounted for');
  const size = JSON.stringify(out.data).length;
  assert.ok(size <= 60000, `${size} bytes`);
  assert.equal(out.data.talents.counted.length + out.data.talents.left.length, 51);
  assert.equal(out.data.talents.missing, undefined);
});

test('test mode answers every kind without an AI, through the same checks', async () => {
  const echo = { ...cfg, provider: 'echo' };
  const never = async () => { throw new Error('the AI must not be asked'); };
  const armory = createArmory({ store: tmpStore(), askImpl: never, fetchImpl: noNetwork });
  const talents = await armory.handle(request('talents'), { cfg: echo });
  assert.equal(talents.model, 'echo');
  assert.equal(talents.data.test, true);
  assert.equal(talents.data.order.length, 12);
  assert.equal(talents.data.order[0], 101, 'the chosen tree first');
  assert.ok(talents.text.startsWith('Test mode'));
  const gear = await armory.handle(request('gear'), { cfg: echo });
  assert.deepEqual(gear.data.slots.map((s) => s.slot), ['head']);
  assert.deepEqual(gear.data.weights, { STRENGTH: 1 });
  const rotation = await armory.handle(request('rotation'), { cfg: echo });
  assert.equal(rotation.data.rotations.length, 2);
  assert.deepEqual(rotation.data.talents.left.map((t) => t.name), ['Improved Heroic Strike'], 'every talent accounted for');
  assert.ok(rotation.data.rotations[0].value > 0);
  // The placeholder ability borrows a spell's name and id, so its steps and its export can be tried.
  const strike = rotation.data.rotations.find((r) => r.best).steps[0];
  assert.deepEqual([strike.spell, strike.spellId], ['Bloodthirst', 23881]);
  const caster = await armory.handle(request('rotation', { armory_combat: { spellPower: 200 } }), { cfg: echo });
  assert.equal(caster.data.rotations[0].name, 'Bolt');
  assert.equal(caster.data.rotations[0].steps[0].spell, 'Bloodthirst');
  const ideas = await armory.handle(request('discover'), { cfg: echo });
  assert.equal(ideas.data.ideas.length, 1);
});

test('the Armory answers through the app\'s plugin route, and what it returns loads in the game', async (t) => {
  const wow = fs.mkdtempSync(path.join(os.tmpdir(), 'faic-armory-route-'));
  t.after(() => fs.rmSync(wow, { recursive: true, force: true }));
  fs.mkdirSync(path.join(wow, 'Interface', 'AddOns'), { recursive: true });
  const echo = { ...loadConfig(path.join(os.tmpdir(), 'no-config.json')), wowDir: wow, slots: 2, signals: 5, provider: 'echo' };
  const p = install(echo, { log: () => {}, resetState: false });
  const plugins = createPlugins({ armory: { store: tmpStore() } });
  assert.deepEqual(Object.keys(plugins), ['armory', 'route']);
  const env = () => ({ cfg: echo, paths: wowPaths(wow), state: { nextSig: 1, answers: [], processed: [] }, plugins, save: () => {} });

  const answer = await handlePluginRequest(request('talents'), env());
  assert.equal(answer.ok, true);
  assert.equal(answer.ext, 'armory');
  assert.equal(answer.kind, 'talents');
  assert.match(answer.answer, /^Test mode/);
  assert.equal(answer.data.order.length, 12);
  // The mailbox file is Lua the game can load, "asked" and all.
  const inbox = fs.readFileSync(path.join(p.slotDir(1), 'Inbox.lua'), 'utf8');
  assert.match(inbox, /asked = \{/);
  assert.match(inbox, /order = \{\n\s+101,/);

  // Talent trees the app no longer has: the error says to ask again.
  const missing = { ...request('talents'), id: '17000000005678', same: { armory_talents: 5 } };
  delete missing.context.armory_talents;
  const again = await handlePluginRequest(missing, env());
  assert.equal(again.ok, false);
  assert.match(again.answer, /No talent data arrived.*ask once more/);
});

// A tank: Heroic Strike and Bloodthirst with threat, and a boss to survive.
const TANK_MODEL = {
  ...MELEE_MODEL,
  player: { ...MELEE_MODEL.player, threatMultiplier: 1.3 },
  abilities: [MELEE_MODEL.abilities[0], { ...MELEE_MODEL.abilities[1], threat: 145 }],
  enemy: { level: 63, meleeHit: 1200, attackSpeed: 2, magicDps: 0 },
};
const TANK_COMBAT = { attackPower: 1000, critPct: 20, mainHand: { min: 150, max: 250, speed: 3.4 },
  armor: 6000, maxHealth: 7000, dodgePct: 8, parryPct: 7, blockPct: 9, blockValue: 60, defense: 310 };

test('a tank\'s combat model is ranked by threat and comes with a survival estimate', () => {
  const run = runModel(TANK_MODEL, { iterations: 80, tank: true, defense: TANK_COMBAT });
  const data = shapeRotation({ summary: 's', model: TANK_MODEL }, run);
  assert.equal(data.metric, 'tps');
  assert.ok(data.rotations.every((r) => r.damage > 0 && r.value > r.damage), 'threat above damage, damage kept');
  assert.equal(data.rotations[0].name, 'Bloodthirst and Heroic Strike', 'the flat threat of Heroic Strike wins');
  assert.ok(data.rotations[0].breakdown.some((b) => b.name === 'Heroic Strike'));
  assert.equal(data.weights.reference, 'attackPower');
  const sv = data.survival;
  assert.deepEqual(sv.enemy, { level: 63, meleeHit: 1200, attackSpeed: 2, magicDps: undefined });
  assert.ok(sv.taken > 0 && sv.taken < sv.incoming);
  assert.equal(Math.round(sv.mitigated), Math.round(sv.armor + sv.avoided + sv.blocked), 'mitigation is armor, avoided and blocked');
  assert.ok(sv.timeToDie > 0 && sv.effectiveHealth > sv.health);
  assert.deepEqual(sv.worth.map((w) => w.stat), ['armor', 'dodgePct', 'parryPct', 'blockPct', 'blockValue', 'stamina']);
  assert.equal(sv.missing, undefined, 'nothing missing');
  assert.ok(JSON.stringify(data).length < 9000);
  // Kept for the gear plan: threat weights and what each defensive stat is worth.
  const kept = keepFromRun(run);
  assert.equal(kept.metric, 'tps');
  assert.equal(kept.weights.metric, 'tps');
  assert.equal(kept.weights.survival.length, 6);
  // A damage dealer's result has none of it.
  const dps = shapeRotation({ model: TANK_MODEL }, runModel(TANK_MODEL, { iterations: 40 }));
  assert.equal(dps.metric, 'dps');
  assert.equal(dps.survival, undefined);
  assert.equal(dps.rotations[0].damage, undefined);
  assert.equal(keepFromRun(runModel(TANK_MODEL, { iterations: 20 })).weights.survival, undefined);
  // A tank's model without an enemy: the rotation still runs, and the AI is told what is missing.
  const noEnemy = runModel(MELEE_MODEL, { iterations: 20, tank: true, defense: TANK_COMBAT });
  assert.ok(noEnemy.problems.some((p) => /"enemy" is missing/.test(p)));
  assert.deepEqual(shapeRotation({ model: MELEE_MODEL }, noEnemy).survival, { missing: ['enemy'] });
});

test('a tank\'s rotation request: threat, survival from the game\'s numbers, and weights for the gear plan', async () => {
  const store = tmpStore();
  const req = request('rotation', { armory_combat: TANK_COMBAT });
  req.ext.input.role = 'tank';
  const { askImpl, calls } = scripted({ summary: 's', assumptions: ['The boss hits are estimates.'], model: TANK_MODEL });
  const out = await createArmory({ store, askImpl }).handle(req, { cfg });
  assert.match(calls[0].system, /Tanks \("role": "tank"\): the simulator ranks the rotations by threat per second/);
  assert.equal(out.data.metric, 'tps');
  assert.ok(out.text.includes('tps'));
  assert.equal(out.data.asked.role, 'tank');
  assert.equal(out.data.survival.health, 7000, 'the health the game gave');
  assert.equal(store.get('Player-1-ABC').weights.metric, 'tps');
  // The gear plan is told to weigh survival first, and gets both kinds of worth.
  const gear = scripted({ summary: 'g', weights: { STAMINA: 2 }, slots: [{ slot: 'head', picks: [{ name: 'Bag Helm', itemId: 77, source: { type: 'world' }, confidence: 'high' }] }] });
  const greq = request('gear');
  greq.ext.input.role = 'tank';
  await createArmory({ store, askImpl: gear.askImpl, fetchImpl: noNetwork }).handle(greq, { cfg });
  assert.match(gear.calls[0].system, /weigh survival first .* and threat second/);
  const sent = JSON.parse(gear.calls[0].messages[0].content.split('\n')[1]);
  assert.equal(sent.armory_weights.metric, 'tps');
  assert.ok(sent.armory_weights.survival.some((w) => w.stat === 'armor' && w.taken > 0));
  // An idea is measured on threat against a tank's baseline.
  const ideas = scripted({ summary: 'i', ideas: [{ title: 'More', mechanism: 'm', confidence: 'low', sim: { modifiers: [{ stat: 'damagePct', value: 10 }] } }] });
  const found = await createArmory({ store, askImpl: ideas.askImpl }).handle(request('discover'), { cfg });
  assert.equal(found.data.ideas[0].measured.metric, 'tps');
});

test('test mode answers a tank with a placeholder tank result', async () => {
  const echo = { ...cfg, provider: 'echo' };
  const req = request('rotation', { armory_combat: TANK_COMBAT });
  req.ext.input.role = 'tank';
  const out = await createArmory({ store: tmpStore(), askImpl: async () => { throw new Error('no AI'); } }).handle(req, { cfg: echo });
  assert.equal(out.data.test, true);
  assert.equal(out.data.metric, 'tps');
  assert.equal(out.data.asked.role, 'tank');
  assert.ok(out.data.rotations[0].value > out.data.rotations[0].damage);
  assert.equal(out.data.survival.enemy.level, 14);
  assert.ok(out.data.survival.taken > 0 && out.data.survival.timeToDie > 0);
  assert.ok(out.data.assumptions.some((a) => /placeholders too/.test(a)));
  // Without the defensive numbers it says what it left out.
  const bare = request('rotation');
  bare.ext.input.role = 'tank';
  const thin = await createArmory({ store: tmpStore() }).handle(bare, { cfg: echo });
  assert.deepEqual(thin.data.survival.missing, ['armor', 'dodgePct', 'parryPct', 'blockPct', 'defense', 'maxHealth']);
});

// Continuity between two rotation analyses of one character: the last one's
// winners are shown to the AI, made sure of among the candidates and reported on.
const BURST_MODEL = {
  ...MELEE_MODEL,
  abilities: [...MELEE_MODEL.abilities, { id: 'burst', name: 'Burst', type: 'melee', cost: 0, gcd: 1.5, damage: { min: 700, max: 700 } }],
};
const STEADY = { name: 'Steady', actions: [{ use: 'bt', note: 'on cooldown' }] };
// Three uses at the start of any fight, nothing after: wins a short fight, loses a long one.
const BURST_EARLY = { name: 'Burst early', actions: [{ use: 'burst', if: { not: { timeAtLeast: 4.5 } }, note: 'the first three globals' }] };
// What a last analysis kept: one winner per kind of fight, one of them on a buff.
const lastTime = (rotations) => ({
  spec: 'Arms', goal: 'raids', role: 'dps', value: 140, metric: 'dps',
  model: { ...BURST_MODEL, buffs: [{ id: 'unsealed', name: 'Unsealed Wrath', duration: 10, maxStacks: 5 }], rotations },
});
const UNSEALED = { name: 'Unsealed Wrath swap', actions: [{ use: 'bt', if: { buffStacksAtLeast: { id: 'unsealed', n: 3 } } }], won: { long: 131.3 } };

test('what is kept after an analysis: the best of each kind of fight, with its notes, and the baseline is the first', () => {
  const model = { ...BURST_MODEL, rotations: [STEADY, BURST_EARLY] };
  const run = runModel(model, { iterations: 40, goal: 'raids' });
  const kept = keepFromRun(run, { rawModel: model });
  assert.deepEqual(kept.model.rotations.map((r) => [r.name, Object.keys(r.won)]), [['Steady', ['long']], ['Burst early', ['short']]]);
  assert.equal(kept.model.rotations[0].won.long, Math.round(run.sim.rotations[run.sim.best].value * 10) / 10);
  assert.equal(kept.model.rotations[1].actions[0].note, 'the first three globals', 'the AI\'s notes come along');
  assert.deepEqual(baselineOf(kept).rotations.map((r) => r.name), ['Steady'], 'the gear plan and the ideas keep one baseline');
  assert.equal(kept.value, run.sim.rotations[run.sim.best].value);
  // One winner of both fights is kept once.
  const one = runModel({ ...BURST_MODEL, rotations: [STEADY] }, { iterations: 20, goal: 'raids' });
  assert.deepEqual(keepFromRun(one).model.rotations.map((r) => Object.keys(r.won)), [['long', 'short']]);
  // An entry kept before the kinds were recorded: its one best, for the fight of its goal.
  assert.deepEqual(keptRotations({ goal: 'leveling', value: 99, model: { rotations: [STEADY] } }).map((r) => r.won), [{ short: 99 }]);
  assert.equal(baselineOf(null), null);
});

test('a kept rotation the AI left out is added and ranked; one naming a buff the model lacks is not, with the reason', () => {
  const kept = lastTime([{ ...BURST_EARLY, won: { short: 301.5 } }, UNSEALED]);
  const answer = { ...BURST_MODEL, rotations: [STEADY] };
  const run = runModel(answer, { iterations: 40, goal: 'raids', kept });
  assert.deepEqual(run.model.rotations.map((r) => r.name), ['Steady', 'Burst early']);
  assert.deepEqual(run.carried.map((c) => [c.name, c.index, c.added, c.reason]), [
    ['Burst early', 1, true, undefined],
    ['Unsealed Wrath swap', -1, false, 'this analysis has no Unsealed Wrath'],
  ]);
  assert.equal(run.sim.rotations.length, 2, 'simulated like the others');
  const data = shapeRotation({ model: answer }, run);
  assert.deepEqual(data.rotations.map((r) => [r.name, r.kept]), [['Steady', undefined], ['Burst early', true]]);
  const best = data.otherFight.rotations[0];
  assert.deepEqual([best.name, best.kept, best.steps[0].when], ['Burst early', true, 'the first three globals']);
  assert.deepEqual(data.continuity, [
    'The best rotation for short fights is the same as last time: "Burst early".',
    'Last time\'s best for long fights, "Unsealed Wrath swap", could not be simulated again: this analysis has no Unsealed Wrath.',
  ]);
  // With the buff in the model, it runs again.
  const withBuff = { ...answer, buffs: [{ id: 'wrath', name: 'Unsealed Wrath', duration: 10, maxStacks: 5 }] };
  const again = runModel(withBuff, { iterations: 20, goal: 'raids', kept });
  assert.deepEqual(again.model.rotations.map((r) => r.name), ['Steady', 'Burst early', 'Unsealed Wrath swap']);
  assert.deepEqual(again.model.rotations[2].actions[0].if, { buffStacksAtLeast: { id: 'wrath', n: 3 } }, 'found by its name under a new id');
});

test('a kept rotation that was simulated again and lost says by how much', () => {
  const kept = lastTime([{ ...BURST_EARLY, won: { long: 200 } }]);
  const answer = { ...BURST_MODEL, rotations: [STEADY] };
  const run = runModel(answer, { iterations: 40, goal: 'raids', kept });
  const data = shapeRotation({ model: answer }, run);
  const mine = data.rotations.find((r) => r.name === 'Burst early');
  const steady = data.rotations.find((r) => r.name === 'Steady');
  assert.ok(steady.value > mine.value);
  assert.deepEqual(data.continuity, [
    `Last time's best for long fights, "Burst early", was simulated again: ${mine.value} damage per second, against ${steady.value} for "Steady".`,
  ]);
});

test('a kept rotation the AI kept is not added twice, under its name or with the same actions', () => {
  const kept = lastTime([{ ...BURST_EARLY, won: { short: 301.5 } }, { ...STEADY, won: { long: 140 } }]);
  // Under its name (another case, spaces around it), adapted; and Steady's actions under another name.
  const answer = { ...BURST_MODEL, rotations: [
    { name: '  burst EARLY ', actions: [{ use: 'burst', if: { not: { timeAtLeast: 6 } } }] },
    { name: 'Bloodthirst on cooldown', actions: [{ use: 'Bloodthirst' }] },
  ] };
  const run = runModel(answer, { iterations: 20, goal: 'raids', kept });
  assert.equal(run.model.rotations.length, 2);
  assert.deepEqual(run.carried.map((c) => [c.index, c.added]), [[0, false], [1, false]]);
  const data = shapeRotation({ model: answer }, run);
  assert.ok(data.rotations.every((r) => r.kept === true), 'both marked');
  // No last analysis: nothing carried, nothing said.
  const first = runModel(answer, { iterations: 20, goal: 'raids' });
  assert.equal(first.carried, undefined);
  assert.equal(shapeRotation({ model: answer }, first).continuity, undefined);
});

test('a kept candidate is shown even below the limit of shown candidates', () => {
  const answer = { ...BURST_MODEL, rotations: [
    STEADY, BURST_EARLY,
    { name: 'Heroic', actions: [{ use: 'bt' }, { use: 'hs', if: { resourceAtLeast: 60 } }] },
    { name: 'Heroic early', actions: [{ use: 'bt' }, { use: 'hs', if: { resourceAtLeast: 30 } }] },
    { name: 'Burst then steady', actions: [{ use: 'burst', if: { not: { timeAtLeast: 3 } } }, { use: 'bt' }] },
  ] };
  // Auto attacks only: last in every fight.
  const kept = lastTime([{ name: 'Auto attacks', actions: [], won: { long: 90 } }]);
  const run = runModel(answer, { iterations: 20, goal: 'raids', kept });
  const data = shapeRotation({ model: answer }, run);
  assert.equal(data.rotations.length, 5, 'the limit grows by the kept one');
  assert.deepEqual([data.rotations[4].name, data.rotations[4].kept], ['Auto attacks', true]);
  assert.equal(data.otherFight.rotations.length, 5);
  assert.equal(data.otherFight.rotations[4].kept, true);
  assert.match(data.continuity[0], /^Last time's best for long fights, "Auto attacks", was simulated again: /);
  // Without it, as before.
  assert.equal(shapeRotation({ model: answer }, runModel(answer, { iterations: 20, goal: 'raids' })).rotations.length, 4);
});

test('the last analysis goes to the AI with a rotation request for the same specialization and role only', async () => {
  const store = tmpStore();
  const first = scripted({ summary: 's', model: { ...BURST_MODEL, rotations: [STEADY, BURST_EARLY] } });
  const one = await createArmory({ store, askImpl: first.askImpl }).handle(request('rotation'), { cfg });
  const sentFirst = JSON.parse(first.calls[0].messages[0].content.split('\n')[1]);
  assert.equal(sentFirst.armory_model, undefined, 'nothing to build on yet');
  assert.ok(!first.calls[0].system.includes('the model of this character\'s last rotation analysis'));
  assert.equal(one.data.continuity, undefined);
  assert.deepEqual(store.get('Player-1-ABC').model.rotations.map((r) => r.name), ['Steady', 'Burst early']);
  assert.equal(store.get('Player-1-ABC').role, 'dps');

  // The same build: the model is sent, the instructions say what to do with it,
  // and the winner the AI left out is run again by the app.
  const second = scripted({ summary: 's', model: { ...BURST_MODEL, rotations: [{ name: 'Heroic', actions: [{ use: 'bt' }, { use: 'hs', if: { resourceAtLeast: 60 } }] }] } });
  const two = await createArmory({ store, askImpl: second.askImpl }).handle(request('rotation'), { cfg });
  const sent = JSON.parse(second.calls[0].messages[0].content.split('\n')[1]);
  assert.deepEqual(sent.armory_model.rotations.map((r) => [r.name, Object.keys(r.won)]), [['Steady', ['long']], ['Burst early', ['short']]]);
  const system = second.calls[0].system;
  assert.match(system, /- "armory_model" is the model of this character's last rotation analysis, with the rotation or rotations that won it/);
  assert.match(system, /Its rotations are among your candidates, under their own names, adapted only where an ability changed, next to at least two new or different ones/);
  assert.match(system, /say in "notes", in one entry, what changed and why/);
  assert.deepEqual(two.data.rotations.filter((r) => r.kept).map((r) => r.name).sort(), ['Burst early', 'Steady']);
  assert.ok(two.data.continuity.length >= 1 && two.data.continuity.length <= 2);

  // Another specialization or role: a fresh start.
  for (const input of [{ spec: 'Fury' }, { role: 'tank' }]) {
    const other = scripted({ summary: 's', model: { ...BURST_MODEL, rotations: [STEADY] } });
    const req = request('rotation', { armory_combat: TANK_COMBAT });
    req.ext.input = { ...req.ext.input, ...input };
    const out = await createArmory({ store, askImpl: other.askImpl }).handle(req, { cfg });
    const data = JSON.parse(other.calls[0].messages[0].content.split('\n')[1]);
    assert.equal(data.armory_model, undefined, JSON.stringify(input));
    assert.ok(!other.calls[0].system.includes('the model of this character\'s last rotation analysis'));
    assert.equal(out.data.continuity, undefined);
    // Back to the same build for the next case.
    await createArmory({ store, askImpl: scripted({ summary: 's', model: { ...BURST_MODEL, rotations: [STEADY, BURST_EARLY] } }).askImpl }).handle(request('rotation'), { cfg });
  }
});

test('the rotation instructions no longer carry the removed lists or the conditions only they had', () => {
  const system = buildArmorySystem('rotation', { hasModel: true });
  for (const gone of ['usedOnTarget', 'usedWithin', 'swingsSince', 'armory_tracked', 'These limits are for']) {
    assert.ok(!system.includes(gone), gone);
  }
  // The answer format follows the model format directly, and the rotations bullet the armory_model one.
  assert.match(system, /"any": \[ CONDITION \], "not": CONDITION\n\n## Answer format/);
  assert.match(system, /- "rotations": 3 or 4 genuinely different candidates[^\n]*\n- "armory_model" is the model of this character's last rotation analysis/);
  assert.match(system, /match them by what they do, and give the model's buff exactly the name the game gives it here\.\n/);
});

test('a worst case with two kept candidates still fits what one answer may weigh', async () => {
  const { raw, spells, auras } = worstCase();
  const { model } = raw;
  // Two winners of the last analysis the AI left out, each as long as a rotation can be.
  const keptRotation = (n, won) => ({ name: `Kept ${'Long Name '.repeat(8)}${n}`, actions: [...model.rotations[0].actions].reverse().slice(n), won });
  const store = tmpStore();
  store.set('Player-1-ABC', { spec: 'Arms', goal: 'raids', role: 'tank', metric: 'tps', model: { ...model, rotations: [keptRotation(0, { long: 1 }), keptRotation(1, { short: 1 })] } });
  const req = request('rotation', { armory_spells: spells, armory_auras: auras, armory_combat: TANK_COMBAT });
  req.ext.input.role = 'tank';
  const out = await createArmory({ store, askImpl: scripted(raw).askImpl }).handle(req, { cfg });
  const size = JSON.stringify(out.data).length;
  assert.ok(size <= 60000, `${size} bytes`);
  assert.ok(out.data.rotations.length >= 4 && out.data.rotations.length <= 6);
  assert.equal(out.data.rotations.filter((r) => r.kept).length, 2, 'both shown in the model\'s own fight');
  assert.equal(out.data.otherFight.rotations.filter((r) => r.kept).length, 2, 'and in the other one');
  assert.equal(out.data.continuity.length, 2);
});

// An AI whose replies can say they were cut off, as the providers do.
const scriptedCut = (...replies) => {
  const calls = [];
  const askImpl = async (c, system, messages) => {
    calls.push({ system, messages });
    const r = replies[Math.min(calls.length - 1, replies.length - 1)];
    return { text: r.text, model: 'fake', usage: { input: 100, cached: 0, output: r.output ?? 20 }, ...(r.truncated ? { truncated: true } : {}) };
  };
  return { askImpl, calls };
};
const GOOD_ROTATION = JSON.stringify({ summary: 'Bloodthirst on cooldown.', talents: { counted: ACCOUNTED }, model: MELEE_MODEL });
// What a rotation answer cut off by the output limit looks like.
const CUT_ROTATION = `${GOOD_ROTATION.slice(0, 400)}\nmore [...]`;

test('a cut-off answer is asked again from the start, shorter, and the complete one is used', async () => {
  const lines = [];
  const ai = scriptedCut({ text: CUT_ROTATION, truncated: true, output: 64000 }, { text: GOOD_ROTATION });
  const out = await createArmory({ store: tmpStore(), askImpl: ai.askImpl }).handle(request('rotation'), { cfg, log: (l) => lines.push(l) });
  assert.equal(ai.calls.length, 2);
  assert.equal(out.data.summary, 'Bloodthirst on cooldown.');
  assert.deepEqual(out.data.talents.counted.map((t) => t.name), ['Improved Heroic Strike']);
  // The second request is one user message: the data again, with the note, and not the cut-off text.
  const again = ai.calls[1].messages;
  assert.equal(again.length, 1);
  assert.equal(again[0].role, 'user');
  assert.ok(!again[0].content.includes('more [...]'));
  assert.ok(again[0].content.startsWith(ai.calls[0].messages[0].content.replace('\n\nReply with the JSON object only.', '')));
  assert.match(again[0].content, /Your last answer to this was cut off: it was longer than you may write in one reply/);
  assert.match(again[0].content, /every "how", "why" and "note" in a few words, at most 3 candidate rotations besides the ones kept from the last analysis, and no ability, buff or proc in the model that no candidate and no talent needs\./);
  assert.ok(again[0].content.endsWith('Reply with the JSON object only.'));
  // One log line about the cut-off answer: its size and end, nothing more.
  assert.equal(lines.length, 1);
  const tail = CUT_ROTATION.replace(/[\r\n]+/g, ' ').slice(-120);
  assert.equal(lines[0], `Armory rotation: answer not used. ${CUT_ROTATION.length} characters, cut off by the provider: yes, output tokens: 64000, ends with: ${tail}`);
});

test('an answer that opens its object and never closes it counts as cut off, even when the provider does not say so', async () => {
  const lines = [];
  const ai = scriptedCut({ text: CUT_ROTATION }, { text: GOOD_ROTATION });
  await createArmory({ store: tmpStore(), askImpl: ai.askImpl }).handle(request('rotation'), { cfg, log: (l) => lines.push(l) });
  assert.match(ai.calls[1].messages[0].content, /was cut off/);
  assert.match(lines[0], /cut off by the provider: no, output tokens: 20, ends with: /);
});

test('cut off twice: the request fails saying so, in the player\'s language', async () => {
  const lines = [];
  const ai = scriptedCut({ text: CUT_ROTATION, truncated: true });
  await assert.rejects(createArmory({ store: tmpStore(), askImpl: ai.askImpl }).handle(request('rotation'), { cfg, log: (l) => lines.push(l) }),
    /The AI's answer was too long and was cut off\. Ask again, or choose a lower "How thorough" for Forever AI Armory in the companion app\./);
  assert.equal(ai.calls.length, 2, 'no third request');
  assert.equal(lines.length, 2, 'a line for each answer not used');
  const es = scriptedCut({ text: CUT_ROTATION, truncated: true });
  await assert.rejects(runInLang('es', () => createArmory({ store: tmpStore(), askImpl: es.askImpl }).handle(request('rotation'), { cfg })),
    /La respuesta de la IA era demasiado larga y se cortó\./);
});

test('a complete answer without JSON still gets the correction round and today\'s message', async () => {
  const lines = [];
  const ai = scriptedCut({ text: 'I cannot do that.\nSorry.' }, { text: 'Still no. {"broken": }' });
  await assert.rejects(createArmory({ store: tmpStore(), askImpl: ai.askImpl }).handle(request('rotation'), { cfg, log: (l) => lines.push(l) }), /could not be read/);
  assert.equal(ai.calls[1].messages.length, 3, 'the reply and what was wrong with it');
  assert.equal(ai.calls[1].messages[1].content, 'I cannot do that.\nSorry.');
  assert.ok(!ai.calls[1].messages[2].content.includes('cut off'));
  assert.deepEqual(lines, [
    'Armory rotation: answer not used. 24 characters, cut off by the provider: no, output tokens: 20, ends with: I cannot do that. Sorry.',
    'Armory rotation: answer not used. 22 characters, cut off by the provider: no, output tokens: 20, ends with: Still no. {"broken": }',
  ]);
});

test('a model kept by an older version is read without its retired keys and conditions', async () => {
  const store = tmpStore();
  const oldCond = { usedOnTarget: 'bt', not: { usedWithin: { id: 'bt', sec: 5 } } };
  store.set('Player-1-ABC', {
    spec: 'Arms', goal: 'raids', role: 'dps',
    model: {
      ...MELEE_MODEL,
      // Lists an older version wrote beside the model.
      retiredLists: { short: [{ use: 'bt' }] },
      abilities: MELEE_MODEL.abilities.map((a) => (a.id === 'hs' ? { ...a, requires: { swingsSince: { n: 2 } } } : a)),
      rotations: [{ name: 'Old', won: { long: 100 }, actions: [
        { use: 'bt', if: oldCond },
        { use: 'hs', if: { resourceAtLeast: 60, any: [{ all: [{ targetsAtLeast: 2 }] }, { targetsAtLeast: 1 }] } },
      ] }],
    },
  });
  const ai = scripted({ summary: 's', talents: ACCOUNTED, model: MELEE_MODEL });
  const out = await createArmory({ store, askImpl: ai.askImpl }).handle(request('rotation'), { cfg });
  const shown = JSON.parse(ai.calls[0].messages[0].content.split('\n')[1]).armory_model;
  assert.equal('retiredLists' in shown, false);
  assert.deepEqual(shown.rotations[0].actions, [{ use: 'bt' }, { use: 'hs', if: { resourceAtLeast: 60, any: [{ targetsAtLeast: 1 }] } }]);
  assert.equal('requires' in shown.abilities.find((a) => a.id === 'hs'), false);
  // The old winner is carried over and simulated again as read.
  assert.ok(out.data.rotations.some((r) => r.name === 'Old' && r.kept), JSON.stringify(out.data.rotations.map((r) => r.name)));
});

// The owner's case: a Retribution paladin's seal swap whose steps showed
// "Judgement: on cooldown" twice. One Judgement under two conditions, or two
// abilities named Judgement, with the same note; or one action twice.
const SEALS = {
  version: 1, kind: 'damage',
  fight: { duration: 60, targets: 1, targetLevel: 58, targetArmor: 3000 },
  player: {
    level: 56, autoAttack: 'melee', stats: { attackPower: 800, critPct: 10 },
    weapons: { mainHand: { min: 150, max: 230, speed: 3.6 } },
    resource: { type: 'mana', max: 3000, start: 3000, regenPerSec: 5 },
  },
  buffs: [{ id: 'soc', name: 'Seal of Command', duration: 30 }, { id: 'sor', name: 'Seal of Righteousness', duration: 30 }],
  abilities: [
    { id: 'seal_cmd', name: 'Seal of Command', spellId: 20375, type: 'spell', school: 'holy', cost: 60, applies: ['soc'], consumes: ['sor'] },
    { id: 'seal_right', name: 'Seal of Righteousness', spellId: 20154, type: 'spell', school: 'holy', cost: 60, applies: ['sor'], consumes: ['soc'] },
    { id: 'judgement', name: 'Judgement', spellId: 20271, type: 'spell', school: 'holy', cost: 50, cooldown: 8, gcd: 0, damage: { min: 200, max: 220 }, consumes: ['soc', 'sor'] },
    { id: 'holy_strike', name: 'Holy Strike', spellId: 679, type: 'melee', cost: 50, cooldown: 6, damage: { min: 60, max: 60, weaponPct: 100 } },
  ],
};
const sealSwap = (judgements, name = 'Unsealed Wrath swap') => ({ name, actions: [
  { use: 'seal_cmd', if: { buffDown: 'soc', not: { buffUp: 'sor' } }, note: 'if no seal is up' },
  ...judgements,
  { use: 'seal_right', if: { buffUp: 'soc', resourceAtLeast: 2500 }, note: 'to swap seals' },
  { use: 'holy_strike', note: 'on cooldown' },
] });
const stepsShown = (steps) => steps.map((s) => [s.spell, s.when]);

test('a Judgement listed twice the same way is one step, and the AI is told', () => {
  const answer = { ...SEALS, rotations: [sealSwap([{ use: 'judgement', note: 'on cooldown' }, { use: 'Judgement', note: 'again' }])] };
  const run = runModel(answer, { iterations: 20, goal: 'raids' });
  assert.ok(run.problems.includes('rotation "Unsealed Wrath swap" action 3 repeats action 2 (the same ability under the same condition): dropped'), run.problems.join(' | '));
  assert.deepEqual(run.model.rotations[0].actions.map((a) => a.use), ['seal_cmd', 'judgement', 'seal_right', 'holy_strike']);
  const data = shapeRotation({ model: answer }, run);
  // The notes stay with their actions: the repeat's own note goes with it.
  assert.deepEqual(stepsShown(data.rotations[0].steps), [
    ['Seal of Command', 'if no seal is up'], ['Judgement', 'on cooldown'], ['Seal of Righteousness', 'to swap seals'], ['Holy Strike', 'on cooldown'],
  ]);
  assert.equal(data.modelIssues, run.problems.length);
});

test('two Judgements with the same note say which condition each one is for', () => {
  const judgements = [{ use: 'judgement', if: { buffUp: 'sor' }, note: 'on cooldown' }, { use: 'judgement', if: { buffUp: 'soc' }, note: 'on cooldown' }];
  // No seal is ever put up: a candidate that loses, whose steps come from the AI's answer as written.
  const unsealed = { name: 'Judgements only', actions: judgements };
  const answer = { ...SEALS, rotations: [sealSwap(judgements), unsealed] };
  const run = runModel(answer, { iterations: 20, goal: 'raids' });
  assert.equal(run.problems.length, 0, run.problems.join(' | '));
  const data = shapeRotation({ model: answer }, run);
  const [best, other] = data.rotations;
  assert.deepEqual([best.name, best.best, other.name], ['Unsealed Wrath swap', true, 'Judgements only']);
  // The best one in the words of the export's conditions ("cond"), which stay as they were.
  assert.deepEqual(stepsShown(best.steps), [
    ['Seal of Command', 'if no seal is up'],
    ['Judgement', 'on cooldown, when Seal of Righteousness is active'],
    ['Judgement', 'on cooldown, when Seal of Command is active'],
    ['Seal of Righteousness', 'to swap seals'],
    ['Holy Strike', 'on cooldown'],
  ]);
  assert.deepEqual(best.steps.slice(1, 3).map((s) => s.cond), ['Seal of Righteousness is active', 'Seal of Command is active']);
  // The others in the short words of a step without a note.
  assert.deepEqual(stepsShown(other.steps), [['Judgement', 'on cooldown, with sor'], ['Judgement', 'on cooldown, with soc']]);

  // Only what tells them apart is added: what both need is not repeated.
  const shared = [{ use: 'judgement', if: { buffUp: 'sor', resourceAtLeast: 500 }, note: 'on cooldown' }, { use: 'judgement', if: { resourceAtLeast: 500, buffUp: 'soc' }, note: 'on cooldown' }];
  const both = shapeRotation({ model: { ...SEALS, rotations: [sealSwap(shared)] } }, runModel({ ...SEALS, rotations: [sealSwap(shared)] }, { iterations: 10, weights: false }));
  assert.deepEqual(both.rotations[0].steps.slice(1, 3).map((s) => s.when), ['on cooldown, when Seal of Righteousness is active', 'on cooldown, when Seal of Command is active']);

  // A long note is cut, not what tells the steps apart, and the whole stays within 160 characters.
  const long = 'Press it every time it comes off cooldown, right after the swing lands, and keep pressing it for the whole fight while you have mana for it and nothing better';
  const longOnes = judgements.map((j) => ({ ...j, note: long }));
  const cut = shapeRotation({ model: { ...SEALS, rotations: [sealSwap(longOnes)] } }, runModel({ ...SEALS, rotations: [sealSwap(longOnes)] }, { iterations: 10, weights: false }));
  for (const [step, seal] of [[cut.rotations[0].steps[1], 'Righteousness'], [cut.rotations[0].steps[2], 'Command']]) {
    assert.ok(step.when.length <= 160, step.when);
    assert.ok(step.when.startsWith('Press it every time') && step.when.endsWith(`..., when Seal of ${seal} is active`), step.when);
  }
});

test('two abilities named Judgement are told apart by their requirements, else by their ids', () => {
  const judgement = SEALS.abilities.find((a) => a.id === 'judgement');
  const seals = SEALS.abilities.filter((a) => a.id !== 'judgement');
  const model = {
    ...SEALS,
    abilities: [...seals, { ...judgement, id: 'judgement_righteousness', requires: { buffUp: 'sor' } }, { ...judgement, id: 'judgement_command', requires: { buffUp: 'soc' } }],
    rotations: [sealSwap([{ use: 'judgement_righteousness', note: 'on cooldown' }, { use: 'judgement_command', note: 'on cooldown' }])],
  };
  const data = shapeRotation({ model }, runModel(model, { iterations: 10, weights: false }));
  assert.deepEqual(data.rotations[0].steps.slice(1, 3).map((s) => s.when), ['on cooldown, when Seal of Righteousness is active', 'on cooldown, when Seal of Command is active']);
  // No condition tells them apart: what their ids add to the name does, as in the table.
  const stunned = {
    ...SEALS,
    abilities: [...seals, judgement, { ...judgement, id: 'judgement_stunned', damage: { min: 400, max: 440 } }],
    rotations: [sealSwap([{ use: 'judgement', note: 'on cooldown' }, { use: 'judgement_stunned', note: 'on cooldown' }])],
  };
  const two = shapeRotation({ model: stunned }, runModel(stunned, { iterations: 10, weights: false }));
  assert.deepEqual(two.rotations[0].steps.slice(1, 3).map((s) => s.when), ['on cooldown', 'on cooldown (stunned)']);
  // Without a note either: the words alone.
  const bare = { ...stunned, rotations: [sealSwap([{ use: 'judgement' }, { use: 'judgement_stunned' }])] };
  const plain = shapeRotation({ model: bare }, runModel(bare, { iterations: 10, weights: false }));
  assert.deepEqual(plain.rotations[0].steps.slice(1, 3).map((s) => s.when), [undefined, 'stunned']);
});

test('a kept rotation with an action listed twice comes back with it once, its notes in place', () => {
  const kept = {
    spec: 'Retribution', goal: 'raids', role: 'dps', value: 307.9, metric: 'dps',
    model: { ...SEALS, rotations: [{ ...sealSwap([{ use: 'judgement', note: 'on cooldown' }, { use: 'judgement', note: 'on cooldown' }]), won: { long: 307.9 } }] },
  };
  // The AI left it out: the app brings it over without the repeat, which is not the AI's to fix.
  const answer = { ...SEALS, rotations: [{ name: 'Strike only', actions: [{ use: 'holy_strike', note: 'on cooldown' }] }] };
  const run = runModel(answer, { iterations: 20, goal: 'raids', kept });
  assert.deepEqual(run.carried.map((c) => [c.name, c.index, c.added, c.reason]), [['Unsealed Wrath swap', 1, true, undefined]]);
  assert.deepEqual(run.model.rotations[1].actions.map((a) => [a.use, a.note]), [
    ['seal_cmd', 'if no seal is up'], ['judgement', 'on cooldown'], ['seal_right', 'to swap seals'], ['holy_strike', 'on cooldown'],
  ]);
  assert.ok(!run.problems.some((p) => / repeats /.test(p)), run.problems.join(' | '));
  const data = shapeRotation({ model: answer }, run);
  const swap = data.rotations.find((r) => r.name === 'Unsealed Wrath swap');
  assert.equal(swap.kept, true);
  assert.deepEqual(swap.steps.map((s) => s.spell), ['Seal of Command', 'Judgement', 'Seal of Righteousness', 'Holy Strike']);
  // The AI kept it under its name, repeat and all: dropped there, and said.
  const copied = { ...SEALS, rotations: [kept.model.rotations[0], answer.rotations[0]] };
  const again = runModel(copied, { iterations: 20, goal: 'raids', kept });
  assert.deepEqual(again.carried.map((c) => [c.index, c.added]), [[0, false]]);
  assert.ok(again.problems.includes('rotation "Unsealed Wrath swap" action 3 repeats action 2 (the same ability under the same condition): dropped'), again.problems.join(' | '));
  const shown = shapeRotation({ model: copied }, again).rotations.find((r) => r.name === 'Unsealed Wrath swap');
  assert.deepEqual(shown.steps.map((s) => s.spell), ['Seal of Command', 'Judgement', 'Seal of Righteousness', 'Holy Strike']);
});

test('the rotation instructions say each ability appears once unless its conditions differ', () => {
  const system = buildArmorySystem('rotation', {});
  assert.match(system, /An ability appears once in a list unless its actions have different conditions, and the notes of a spell that appears more than once \(under other conditions, or as two abilities of the model\) say what sets each apart/);
});
