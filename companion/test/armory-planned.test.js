// Points the player has but has not spent yet, counted where their talent
// build puts them ("planned" in armory_talents and armory_spells, from the
// Armory's Build.Effective): the AI is told to model them as taken, they are
// accounted for like the others, a planned ability goes through to the
// result with or without a spell id, and the check against the tooltips
// leaves alone what only a planned talent explains.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { talentNames } from '../src/armory/accounting.js';
import { shapeBuffs } from '../src/armory/rotation.js';
import { takenTalents } from '../src/armory/talents.js';
import { changesSince, checkTooltips, gameRecord, spellsForPrompt, talentsKey } from '../src/armory/tooltips.js';
import { normalizeModel } from '../src/armory/sim/engine.js';
import { buildArmorySystem } from '../src/armory/prompts.js';
import { createArmory } from '../src/armory/index.js';
import { openArmoryStore } from '../src/armory/store.js';
import { DEFAULTS } from '../src/config.js';

const TALENTS = {
  pointsAtCap: 51, spent: 8, available: 0, planned: 3,
  trees: [
    { id: 1, name: 'Holy', points: 1, talents: [
      { id: 105323, name: 'Holy Shock', row: 5, col: 2, rank: 1, planned: 1, max: 1, desc: 'Blasts the target with Holy energy, causing 154 to 166 Holy damage to an enemy.' },
      { id: 105321, name: 'Holy Power', row: 4, col: 3, rank: 0, max: 5, desc: 'Not taken.' },
    ] },
    { id: 3, name: 'Retribution', points: 7, talents: [
      { id: 105706, name: 'Benediction', row: 1, col: 1, rank: 5, max: 5, desc: 'Reduces the mana cost of your Seals by 15%.' },
      { id: 105705, name: 'Improved Judgement', row: 2, col: 1, rank: 2, planned: 2, max: 2, desc: 'Decreases the cooldown of your Judgement spell by 2 sec.' },
    ] },
  ],
};
const JUDGEMENT = { name: 'Judgement', id: 20271, rank: 'Rank 1', tip: 'Instant  10 sec cooldown | Causes 200 Holy damage.', parsed: { cast: 0, cd: 10, cost: 50, res: 'mana', fx: [{ k: 'damage', lo: 200 }] } };
const SHOCK = { name: 'Holy Shock', tab: 'Holy', planned: true, tip: '147 Mana | Instant  10 sec cooldown | Blasts the target.', parsed: { cast: 0, cd: 10, cost: 147, res: 'mana', fx: [{ k: 'damage', lo: 154, hi: 166 }] } };
const SPELLS = [JUDGEMENT, SHOCK];
const COMBAT = { attackPower: 600, spellPower: 0, critPct: 8, mainHand: { min: 200, max: 240, speed: 3.5 } };

const model = (abilities = ['judge', 'shock']) => ({
  version: 1, kind: 'damage', fight: { duration: 25, targets: 1, targetLevel: 58, targetArmor: 0 },
  player: { level: 58, autoAttack: 'melee', stats: { attackPower: 600, critPct: 8 }, weapons: { mainHand: { min: 80, max: 120, speed: 3.5 } },
    resource: { type: 'mana', max: 3000, start: 3000, regenPerSec: 10 } },
  abilities: [
    { id: 'judge', name: 'Judgement', spellId: 20271, type: 'spell', school: 'holy', cost: 50, gcd: 0, cooldown: 8, damage: { min: 200, max: 200 } },
    { id: 'shock', name: 'Holy Shock', type: 'spell', school: 'holy', cost: 147, gcd: 1.5, cooldown: 10, damage: { min: 100, max: 110 } },
  ].filter((a) => abilities.includes(a.id)),
  rotations: [
    { name: 'Both', actions: abilities.map((use) => ({ use, note: 'on cooldown' })) },
    { name: 'One', actions: [{ use: abilities[0], note: 'on cooldown' }] },
  ],
});
const answer = (counted, m) => ({ summary: 'Shock and judge.', assumptions: ['Includes points not spent yet.'], notes: [], model: m, talents: { counted } });
const COUNTED = [
  { name: 'Holy Shock', in: ['shock'], how: 'its own ability' },
  { name: 'Benediction', in: ['player'], how: 'cheaper seals' },
  { name: 'Improved Judgement', in: ['judge'], how: '8 second cooldown' },
];
const cfg = { ...DEFAULTS, provider: 'anthropic', armory: { ...DEFAULTS.armory, iterations: 40 } };
const tmpStore = () => openArmoryStore(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'faic-planned-')), 'armory.json'));
const request = (extra = {}) => ({
  id: '17000000001234', question: 'armory: rotation', charKey: 'Player-1-PAL', lang: 'en',
  ext: { name: 'armory', kind: 'rotation', input: { spec: 'Retribution', goal: 'leveling', role: 'dps' } },
  context: { character: { name: 'Lumen', class: 'Paladin', classToken: 'PALADIN', level: 58 }, armory_talents: TALENTS, armory_spells: SPELLS, armory_combat: COMBAT, ...extra },
});
const scripted = (...replies) => {
  const calls = [];
  const askImpl = async (c, system, messages) => {
    calls.push({ system, messages });
    return { text: JSON.stringify(replies[Math.min(calls.length - 1, replies.length - 1)]), model: 'fake' };
  };
  return { askImpl, calls };
};
const sent = (call) => JSON.parse(call.messages[0].content.split('\n')[1]);
const withoutPlanned = (section) => ({ ...section, trees: section.trees.map((t) => ({ ...t, talents: t.talents.map(({ planned, ...x }) => x) })) });

test('the AI is told what "planned" means and to model it as taken', () => {
  for (const kind of ['gear', 'rotation', 'discover']) {
    const system = buildArmorySystem(kind, {});
    assert.match(system, /"planned": N on a talent .*: N of the points in its "rank" are not spent yet\. The player has them unspent and will put them there, following their talent build/);
    assert.match(system, /"planned": true on an ability that a planned talent grants: not in the spellbook yet, but the player has the point for it and will take it\./);
  }
  const rotation = buildArmorySystem('rotation', { hasModel: true });
  assert.match(rotation, /- Planned points: a talent with "planned" and an ability with "planned": true are modelled as taken, the talent at the "rank" given and the ability from the "tip" given/);
  assert.match(rotation, /Say in one entry of "assumptions" that the numbers include points not spent yet\./);
  assert.ok(!buildArmorySystem('discover', {}).includes('- Planned points:'));
});

test('planned talents are listed and accounted for like the others, with their mark', () => {
  assert.deepEqual(talentNames(TALENTS), ['Holy Shock', 'Benediction', 'Improved Judgement']);
  assert.deepEqual(takenTalents(TALENTS)[1].talents.map(({ name, rank, planned }) => [name, rank, planned]), [['Benediction', '5/5', undefined], ['Improved Judgement', '2/2', 2]]);
  const [, shock] = spellsForPrompt(SPELLS);
  assert.deepEqual([shock.planned, shock.parsed, shock.tip], [true, undefined, SHOCK.tip]);
});

test('a planned ability without a spell id is checked by its name and reaches the result', async () => {
  const { askImpl, calls } = scripted(answer(COUNTED, model()));
  const store = tmpStore();
  const { data } = await createArmory({ store, askImpl }).handle(request(), { cfg });
  assert.equal(calls.length, 1, 'nothing to correct');
  const asked = sent(calls[0]);
  assert.equal(asked.armory_talents[0].talents[0].planned, 1);
  assert.equal(asked.armory_spells[1].planned, true);
  const both = data.rotations.find((r) => r.name === 'Both');
  const step = both.steps.find((s) => s.spell === 'Holy Shock');
  assert.equal(step.when, 'on cooldown');
  assert.equal(step.spellId, undefined);
  assert.ok(both.breakdown.some((b) => b.name === 'Holy Shock'));
  assert.deepEqual(data.talents.counted.map((t) => t.name), ['Holy Shock', 'Benediction', 'Improved Judgement']);
  assert.equal(data.talents.missing, undefined);
  // Its damage came from the talent's tooltip; Judgement's planned cooldown was left alone.
  assert.deepEqual(data.tooltipCheck.corrected, [{ ability: 'Holy Shock', field: 'damage', model: [100, 110], game: [154, 166] }]);
  assert.deepEqual(data.tooltipCheck.unchecked, [{ ability: 'Judgement', field: 'cooldown', reason: 'planned' }]);
  assert.equal(store.get('Player-1-PAL').model.abilities.find((a) => a.id === 'judge').cooldown, 8);
  assert.deepEqual(shapeBuffs(['Holy Shock'], SPELLS), [{ name: 'Holy Shock' }]);
});

test('a planned ability with the id the game gave is found by it', async () => {
  const { askImpl } = scripted(answer(COUNTED, model()));
  const spells = [JUDGEMENT, { ...SHOCK, id: 1311606 }];
  const { data } = await createArmory({ store: tmpStore(), askImpl }).handle(request({ armory_spells: spells }), { cfg });
  const best = data.rotations.find((r) => r.best);
  assert.equal(best.steps.find((s) => s.spell === 'Holy Shock').spellId, 1311606);
});

test('a lower cooldown is still corrected when no planned talent explains it, and a higher one always', () => {
  const check = (talents, cooldown) => {
    const m = model(['judge']);
    m.abilities[0].cooldown = cooldown;
    const { model: normal } = normalizeModel(m);
    const out = checkTooltips(normal, { spells: SPELLS, combat: COMBAT, talents });
    return [normal.abilities[0].cooldown, out.corrected.length, out.unchecked.length];
  };
  assert.deepEqual(check(TALENTS, 8), [8, 0, 1]);
  assert.deepEqual(check(withoutPlanned(TALENTS), 8), [10, 1, 0]);
  assert.deepEqual(check(undefined, 8), [10, 1, 0]);
  assert.deepEqual(check(TALENTS, 15), [10, 1, 0]);
});

test('spending the planned points is not taken for a change of the game', () => {
  const ctx = { armory_talents: TALENTS, armory_spells: SPELLS, armory_combat: COMBAT };
  const { model: normal } = normalizeModel(model());
  const kept = { model: normal, game: gameRecord(ctx, checkTooltips(normal, { spells: SPELLS, combat: COMBAT, talents: TALENTS })) };
  assert.equal(changesSince(kept, ctx), null, 'nor is the planned cooldown, before that');
  // Spent: Judgement's tooltip shows what the talent did, and more damage.
  const after = { ...JUDGEMENT, parsed: { ...JUDGEMENT.parsed, cd: 8, fx: [{ k: 'damage', lo: 230 }] } };
  assert.equal(changesSince(kept, { ...ctx, armory_talents: withoutPlanned(TALENTS), armory_spells: [after, SHOCK] }), null);
  assert.notEqual(talentsKey(TALENTS), talentsKey(withoutPlanned(TALENTS)));
});

test('a model kept from the blank spec does not keep the planned abilities out', async () => {
  const store = tmpStore();
  const blank = { ...TALENTS, planned: undefined, trees: TALENTS.trees.map((t) => ({ ...t, points: 0, talents: t.talents.map(({ planned, ...x }) => ({ ...x, rank: 0 })) })) };
  const first = scripted({ ...answer([], model(['judge'])), talents: { counted: [], left: [] } });
  await createArmory({ store, askImpl: first.askImpl }).handle(request({ armory_talents: blank, armory_spells: [JUDGEMENT] }), { cfg });
  assert.deepEqual(store.get('Player-1-PAL').model.abilities.map((a) => a.id), ['judge']);

  // The next one first says nothing of the planned talents, then has them.
  const next = scripted(answer([], model(['judge'])), answer(COUNTED, model()));
  const { data } = await createArmory({ store, askImpl: next.askImpl }).handle(request(), { cfg });
  assert.deepEqual(sent(next.calls[0]).armory_model.abilities.map((a) => a.id), ['judge'], 'the last model is shown');
  assert.match(next.calls[1].messages.at(-1).content, /does not account for these talents the character has: Holy Shock, Benediction, Improved Judgement/);
  assert.ok(data.rotations[0].steps.some((s) => s.spell === 'Holy Shock'));
  assert.equal(data.talents.missing, undefined);
  assert.deepEqual(store.get('Player-1-PAL').model.abilities.map((a) => a.id), ['judge', 'shock'], 'and kept from now on');
});
