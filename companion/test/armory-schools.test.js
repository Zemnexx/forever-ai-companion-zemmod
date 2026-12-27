// Spell damage of a single school in a gear plan's weights
// ("HOLY_SPELL_DAMAGE"...): measured on the kept combat model, never the AI's.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DEFAULTS } from '../src/config.js';
import { withSchoolWeights, keptMeter } from '../src/armory/effects.js';
import { createArmory } from '../src/armory/index.js';
import { buildArmorySystem } from '../src/armory/prompts.js';
import { keepFromRun, runModel } from '../src/armory/rotation.js';
import { RULES, gainMeter } from '../src/armory/sim/engine.js';
import { openArmoryStore } from '../src/armory/store.js';

const spell = (id, school, over = {}) => ({ id, name: id, type: 'spell', school, castTime: 0, gcd: 1.5, cooldown: 6, damage: { min: 100, max: 120, spCoef: 0.5 }, ...over });
const model = (abilities, over = {}) => ({
  kind: 'damage', fight: { duration: 60, targets: 1, targetLevel: 60, targetArmor: 0 },
  player: { level: 60, autoAttack: 'melee', stats: { attackPower: 200, spellPower: 100, spellCritPct: 10 }, weapons: { mainHand: { min: 100, max: 200, speed: 2 } }, resource: { type: 'none' } },
  abilities, rotations: [{ name: 'r', actions: abilities.map((a) => ({ use: a.id })) }], ...over,
});
const keep = (m, over = {}) => ({ ...keepFromRun(runModel(m, { iterations: 300 })), spec: 'Shockadin', role: 'dps', goal: 'raids', ...over });
const HOLY = [spell('shock', 'holy'), spell('burn', 'holy', { damage: null, dot: { tickDamage: 20, spCoefPerTick: 0.1, interval: 3, duration: 12 }, cooldown: 12 })];
const HOLY_PROC = { id: 'seal', name: 'Seal', trigger: 'meleeHit', chance: 0.5, effect: { damage: { min: 20, max: 20, spCoef: 0.2, school: 'holy' } } };

async function plan(kept, weights, role = 'dps') {
  const store = openArmoryStore(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'armory-schools-')), 'armory.json'));
  if (kept) store.set('Player-1-ABC', kept);
  let system;
  const askImpl = async (c, s) => {
    system = s;
    return { text: JSON.stringify({ summary: 'g', weights, slots: [{ slot: 'head', picks: [{ name: 'Helm', source: { type: 'world' } }] }] }), model: 'fake' };
  };
  const out = await createArmory({ store, askImpl, fetchImpl: async () => { throw new Error('no network'); } }).handle({
    id: '1', question: 'gear', charKey: 'Player-1-ABC', lang: 'en',
    ext: { name: 'armory', kind: 'gear', input: { spec: 'Shockadin', goal: 'raids', role } }, context: { character: { classToken: 'PALADIN', level: 60 } },
  }, { cfg: { ...DEFAULTS, provider: 'anthropic', webSearch: false } });
  return { weights: out.data.weights, system };
}
const schoolKeys = (weights) => Object.keys(weights).filter((k) => /^(HOLY|FIRE|FROST|SHADOW|NATURE|ARCANE)_SPELL_DAMAGE$/.test(k)).sort();

test('spell power for one school raises that school\'s abilities, dots and procs, as plain spell power does, and nothing else', () => {
  const delta = RULES.WEIGHT_DELTA.spellPower;
  const fire = { ...HOLY_PROC, id: 'flame', effect: { damage: { ...HOLY_PROC.effect.damage, school: 'fire' } } };
  const heal = spell('heal', 'holy', { type: 'heal' });
  const strike = spell('strike', 'physical', { type: 'melee' });
  // Each source on its own: the school's modifier is the plain raise, or nothing.
  for (const [why, m, own] of [
    ['ability', model([HOLY[0]]), true], ['dot', model([HOLY[1]]), true], ['proc', model([strike], { procs: [HOLY_PROC] }), true],
    ['fire ability', model([spell('bolt', 'fire')]), false], ['fire dot', model([{ ...HOLY[1], school: 'fire' }]), false],
    ['fire proc', model([], { procs: [fire] }), false], ['physical', model([strike]), false], ['heal in a damage model', model([heal]), false],
  ]) {
    // Spell power on a melee strike is the plain raise's own; only the proc is the school's.
    const base = why === 'proc' ? model([], { procs: [HOLY_PROC] }) : m;
    const meter = gainMeter(base, { iterations: 100 });
    const plain = meter.gainOf({ ...base, player: { ...base.player, stats: { ...base.player.stats, spellPower: 100 + delta } } });
    const school = meter.gainOf({ ...base, player: { ...base.player, modifiers: [{ stat: 'spellPower', value: delta, school: 'holy' }] } });
    if (own) {
      assert.ok(plain > 0, why);
      assert.ok(Math.abs(school - plain) < 1e-9 * plain, `${why}: ${school} vs ${plain}`);
    } else assert.equal(school, 0, why);
  }
});

test('all spells holy: holy damage is worth what spell power is, and no other school has a weight', async () => {
  const kept = keep(model(HOLY, { procs: [HOLY_PROC] }));
  assert.ok(kept.weights.perPoint.spellPower > 0);
  // The unit is attack power's; spell power gets what the simulation measured for it.
  const spellPower = Math.round((kept.weights.perPoint.spellPower / kept.weights.perPoint.attackPower) * 1000) / 1000;
  const { weights, system } = await plan(kept, { ATTACK_POWER: 1, SPELL_POWER: spellPower });
  // Same dice, same raise: only the rounding to 3 decimals (twice) can differ.
  assert.ok(Math.abs(weights.HOLY_SPELL_DAMAGE - spellPower) <= 0.0011, `${weights.HOLY_SPELL_DAMAGE} vs ${spellPower}`);
  assert.deepEqual(schoolKeys(weights), ['HOLY_SPELL_DAMAGE']);
  assert.match(system, /Do not give these keys: the program measures them/);
  assert.match(system, /and so is spell damage of one school/, 'not counted again as an effect');
  // Never above what the plan gives all spell damage.
  assert.equal((await plan(kept, { ATTACK_POWER: 1, SPELL_POWER: 0.2 })).weights.HOLY_SPELL_DAMAGE, 0.2);
  assert.equal((await plan(kept, { ATTACK_POWER: 1, SPELL_DAMAGE_DONE: 0.3 })).weights.HOLY_SPELL_DAMAGE, 0.3);
  assert.ok(Math.abs((await plan(kept, { ATTACK_POWER: 1 })).weights.HOLY_SPELL_DAMAGE - spellPower) <= 0.0011, 'no weight for it: no limit');
});

test('two schools split what spell power is worth', async () => {
  const kept = keep(model([spell('shock', 'holy', { damage: { min: 100, max: 120, spCoef: 0.6 } }), spell('bolt', 'fire', { damage: { min: 100, max: 120, spCoef: 0.2 } })]));
  const spellPower = kept.weights.perPoint.spellPower / kept.weights.perPoint.attackPower;
  const { weights } = await plan(kept, { ATTACK_POWER: 1, SPELL_POWER: spellPower });
  assert.deepEqual(schoolKeys(weights), ['FIRE_SPELL_DAMAGE', 'HOLY_SPELL_DAMAGE']);
  assert.ok(Math.abs(weights.HOLY_SPELL_DAMAGE + weights.FIRE_SPELL_DAMAGE - spellPower) <= 0.002, 'the parts add up, rounding aside');
  // Coefficients 3 to 1, cast equally often; which casts miss or crit differs a little.
  const ratio = weights.HOLY_SPELL_DAMAGE / weights.FIRE_SPELL_DAMAGE;
  assert.ok(ratio > 2.8 && ratio < 3.2, `${ratio}`);
});

test('the AI\'s own numbers for the schools are replaced, and 16 other weights do not crowd the measured one out', async () => {
  const kept = keep(model(HOLY));
  const over = await plan(kept, { ATTACK_POWER: 1, HOLY_SPELL_DAMAGE: 55, FIRE_SPELL_DAMAGE: 7 });
  assert.ok(over.weights.HOLY_SPELL_DAMAGE > 0 && over.weights.HOLY_SPELL_DAMAGE < 55);
  assert.deepEqual(schoolKeys(over.weights), ['HOLY_SPELL_DAMAGE'], 'nothing in the model is fire');
  const many = { ATTACK_POWER: 1, ...Object.fromEntries(Array.from({ length: 15 }, (_, i) => [`STAT_${i}`, 1])) };
  const full = await plan(kept, many);
  assert.equal(Object.keys(full.weights).length, 17);
  assert.equal(full.weights.HOLY_SPELL_DAMAGE, over.weights.HOLY_SPELL_DAMAGE);
});

test('without a model the AI may give them, and the program adds none', async () => {
  const { weights, system } = await plan(null, { SPELL_POWER: 1 });
  assert.deepEqual(weights, { SPELL_POWER: 1 });
  assert.match(system, /Such damage counts only through these keys/);
  assert.match(system, /spell power weight times the share of its spell damage in that school/);
  assert.ok(!system.includes('Do not give these keys'));
  assert.deepEqual((await plan(null, { SPELL_POWER: 1, HOLY_SPELL_DAMAGE: 0.9 })).weights, { SPELL_POWER: 1, HOLY_SPELL_DAMAGE: 0.9 });
  for (const kind of ['talents', 'rotation', 'discover']) assert.ok(!buildArmorySystem(kind, { hasModel: true }).includes('HOLY_SPELL_DAMAGE'), kind);
});

test('no school weight from a healer\'s model, from fixed damage, or without a unit', async () => {
  const healing = keep(model([spell('light', 'holy', { type: 'heal' })], { kind: 'healing' }), { role: 'healer' });
  assert.deepEqual(schoolKeys((await plan(healing, { SPELL_HEALING_DONE: 1 }, 'healer')).weights), [], 'spell damage does not heal');
  const flat = keep(model([spell('shock', 'holy', { damage: { min: 100, max: 100 } })]));
  assert.deepEqual(schoolKeys((await plan(flat, { ATTACK_POWER: 1 })).weights), []);
  const kept = keep(model(HOLY));
  const weights = { STAMINA: 1, HOLY_SPELL_DAMAGE: 2 };
  assert.equal(withSchoolWeights(weights, { kept, meter: keptMeter(kept) }), weights, 'nothing measured, nothing changed');
});
