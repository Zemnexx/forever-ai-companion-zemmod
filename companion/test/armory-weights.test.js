// What the gear plan's weights rest on: weapon damage and speed as the
// simulator measures them, whose simulation is used, and the armor type of
// the picks.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DEFAULTS } from '../src/config.js';
import { createArmory } from '../src/armory/index.js';
import { openArmoryStore } from '../src/armory/store.js';
import { markLighter, shapeGear } from '../src/armory/gear.js';
import { buildArmorySystem } from '../src/armory/prompts.js';
import { keepFromRun, runModel, shapeRotation } from '../src/armory/rotation.js';
import { normalizeModel, statWeights, weaponSpeed } from '../src/armory/sim/engine.js';

const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol * Math.abs(b), `${msg || ''} ${a} vs ${b}`);
const melee = (over = {}) => ({
  kind: 'damage',
  fight: { duration: 120, targets: 1, targetLevel: 60, targetArmor: 0 },
  player: {
    level: 60, autoAttack: 'melee', stats: { attackPower: 500, critPct: 20, ...over.stats },
    weapons: over.weapons || { mainHand: { min: 120, max: 180, speed: 3 } }, resource: { type: 'none' },
  },
  abilities: over.abilities || [], procs: over.procs || [], buffs: [],
  rotations: [{ name: 'r', actions: (over.abilities || []).map((a) => ({ use: a.id })) }],
});
const STRIKE = { id: 'strike', name: 'Strike', type: 'melee', cooldown: 6, damage: { weaponPct: 100, normalizedSpeed: 3.3 } };
const weights = (m) => statWeights(m, { iterations: 300 }).perPoint;

test('one weapon damage per second is worth 14 attack power to auto attacks, and more is measured where abilities use the weapon', () => {
  const auto = weights(melee());
  near(auto.mainHandDps, 14 * auto.attackPower, 0.01, 'auto attacks');
  assert.ok(!('offHandDps' in auto) && !('rangedDps' in auto), 'only the weapons there are');
  // A proc for a share of weapon damage counts too, attack power included.
  const seal = weights(melee({ procs: [{ id: 'seal', name: 'Seal', trigger: 'meleeHit', chance: 1, effect: { damage: { weaponPct: 70, school: 'holy', canCrit: false } } }] }));
  assert.ok(seal.mainHandDps > 1.4 * auto.mainHandDps, 'more than 40% on top');
  near(seal.mainHandDps, 14 * seal.attackPower, 0.01, 'its attack power part grows alike');
  // The same proc as a number worked out by hand hides it.
  const byHand = weights(melee({ procs: [{ id: 'seal', name: 'Seal', trigger: 'meleeHit', chance: 1, effect: { damage: { min: 180, max: 180, school: 'holy' } } }] }));
  near(byHand.mainHandDps, auto.mainHandDps, 0.01);
});

test('each weapon has its own worth: the off hand about half, the ranged weapon for who shoots, none for a caster', () => {
  const dual = weights(melee({ weapons: { mainHand: { min: 100, max: 140, speed: 2.6 }, offHand: { min: 100, max: 140, speed: 2.6 } } }));
  near(dual.offHandDps, dual.mainHandDps / 2, 0.05);
  const bow = melee({ weapons: { mainHand: null, offHand: null, ranged: { min: 100, max: 140, speed: 2.8 } }, stats: { rangedAttackPower: 500 } });
  bow.player.autoAttack = 'ranged';
  const shot = weights(bow);
  near(shot.rangedDps, 14 * shot.rangedAttackPower, 0.01);
  assert.ok(!('mainHandDps' in shot));
  const caster = melee({ abilities: [{ id: 'bolt', name: 'Bolt', type: 'spell', school: 'fire', castTime: 2.5, damage: { min: 100, max: 120, spCoef: 0.7 } }] });
  caster.player.autoAttack = 'none';
  assert.ok(!Object.keys(weights(caster)).some((k) => k.endsWith('Dps')));
});

test('a slower weapon is said to be better only when the model can tell and every speed tried agrees', () => {
  const speed = (m) => weaponSpeed(m, { iterations: 200, rotation: 0 });
  const slow = speed(melee({ abilities: [STRIKE] }));
  assert.equal(slow.better, 'slower', 'an instant strike hits for the weapon\'s damage, whatever the speed');
  // 0.4 seconds at 50 dps is 20 more damage every 6 seconds, times what lands and crits.
  near(slow.value, (20 / 6) * 0.9 * 1.2, 0.35);
  assert.equal(speed(melee()), null, 'auto attacks alone: only the damage per second counts');
  // A fixed number on every hit may itself depend on the weapon's speed.
  const perSwing = { id: 'seal', name: 'Seal', trigger: 'meleeHit', chance: 1, effect: { damage: { min: 60, max: 60, school: 'holy' } } };
  assert.equal(speed(melee({ abilities: [STRIKE], procs: [perSwing] })), null);
  // One with a long hidden cooldown does not.
  assert.equal(speed(melee({ abilities: [STRIKE], procs: [{ ...perSwing, icd: 15 }] })).better, 'slower');
  const run = runModel(normalizeModel(melee({ abilities: [STRIKE] })).model, { iterations: 200 });
  const shown = shapeRotation({}, run).weights;
  assert.equal(shown.speed.better, 'slower');
  assert.ok(shown.speed.asDps > 0 && shown.perPoint.mainHandDps > 0);
  assert.deepEqual(keepFromRun(run).weights.speed, shown.speed, 'kept for the gear plan');
});

const GEAR = { summary: 'g', weights: { STRENGTH: 2 }, slots: [{ slot: 'head', picks: [{ name: 'Bag Helm', itemId: 77, source: { type: 'world' }, confidence: 'high' }] }] };
const store = () => openArmoryStore(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'armory-')), 'armory.json'));
async function askGear(kept, { input = {}, answer = GEAR, context = {} } = {}) {
  const s = store();
  if (kept) s.set('Player-1-ABC', kept);
  let sent;
  const askImpl = async (cfg, system, messages) => {
    sent = JSON.parse(messages[0].content.split('\n')[1]);
    return { text: JSON.stringify(answer), model: 'fake' };
  };
  const req = {
    id: '1', question: 'gear', charKey: 'Player-1-ABC', lang: 'en',
    ext: { name: 'armory', kind: 'gear', input: { spec: 'Arms', goal: 'raids', role: 'dps', ...input } },
    context: { character: { classToken: 'PALADIN', level: 58 }, ...context },
  };
  const cfg = { ...DEFAULTS, provider: 'anthropic', webSearch: false };
  const out = await createArmory({ store: s, askImpl, fetchImpl: async () => { throw new Error('no network'); } }).handle(req, { cfg });
  return { sent, data: out.data };
}

test('a gear plan uses only a simulation of the same specialization and role, and says when there is none', async () => {
  const speed = { better: 'slower', seconds: 0.4, value: 4, asDps: 3 };
  const kept = { spec: 'Arms', role: 'dps', weights: { metric: 'dps', perPoint: { attackPower: 1, mainHandDps: 12 }, speed } };
  const same = await askGear(kept);
  assert.equal(same.sent.armory_weights.perPoint.mainHandDps, 12);
  assert.equal(same.data.unmeasured, undefined);
  assert.deepEqual(same.data.speed, speed, 'passed on by the program');
  for (const other of [{ ...kept, spec: 'Fury' }, { ...kept, role: 'tank' }, { ...kept, role: undefined, metric: 'tps' }, { ...kept, weights: null }, null]) {
    const out = await askGear(other);
    assert.equal(out.sent.armory_weights, undefined);
    assert.equal(out.data.unmeasured, true);
    assert.equal(out.data.speed, undefined);
  }
});

test('a pick of lighter armor that does not say so is marked, never dropped', async () => {
  const pick = (name, armor, why = '', itemId) => ({ name, armor, why, itemId, source: { type: 'world' } });
  const plan = shapeGear({ slots: [
    { slot: 'head', picks: [pick('Hood', 'cloth', 'More spell power.'), pick('Said', 'Leather', 'Lighter armor, but twice the Strength.'), pick('Helm', 'plate')] },
    { slot: 'legs', picks: [pick('Seen Legs', 'plate', '', 5), pick('Named', 'mail', 'Mail, but with 2% hit.'), pick('No type')] },
    { slot: 'back', picks: [pick('Cape', 'cloth')] },
  ] });
  markLighter(plan, { armor: 'plate', items: [{ itemId: 5, type: 'Mail' }, { itemId: 6, type: 'Two-Handed Swords' }, null] });
  const marks = Object.fromEntries(plan.slots.flatMap((s) => s.picks.map((p) => [p.name, p.lighter])));
  assert.deepEqual(marks, { Hood: 'cloth', Said: undefined, Helm: undefined, 'Seen Legs': 'mail', Named: undefined, 'No type': undefined, Cape: undefined });
  assert.ok(plan.slots.every((s) => s.picks.every((p) => !('armor' in p))), 'the AI\'s claim is not part of the plan');
  // Without knowing the heaviest type nothing is marked.
  const unknown = markLighter(shapeGear({ slots: [{ slot: 'head', picks: [pick('Hood', 'cloth')] }] }));
  assert.equal(unknown.slots[0].picks[0].lighter, undefined);
  // Through a request: the addon says what the heaviest type is.
  const answer = { ...GEAR, slots: [{ slot: 'head', picks: [{ ...GEAR.slots[0].picks[0], armor: 'plate' }] }] };
  const out = await askGear(null, { input: { armor: 'Plate' }, answer, context: { inventory: [{ name: 'Bag Helm', itemId: 77, equipSlot: 'INVTYPE_HEAD', type: 'Leather' }] } });
  assert.equal(out.sent.request.armor, 'plate');
  assert.equal(out.data.slots[0].picks[0].lighter, 'leather', 'the game\'s type over the AI\'s');
  assert.equal((await askGear(null, { input: { armor: 'adamant' } })).sent.request.armor, undefined);
});

test('the AI is told about armor types, measured weapon damage and the unit', () => {
  const gear = buildArmorySystem('gear', { profile: { spec: 'Arms', goal: 'raids' } });
  for (const text of ['prefer the heaviest type the character can wear', '"mainHandDps", that is its measured worth', 'OFF_HAND_DAMAGE_PER_SECOND',
    'RANGED_DAMAGE_PER_SECOND', 'is exactly 1', '"type" (the kind of item', '"armor": "plate"']) assert.ok(gear.includes(text), text);
  assert.ok(buildArmorySystem('rotation', { profile: { spec: 'Arms', goal: 'raids' } }).includes('goes in as "weaponPct", in "procs" as in abilities'));
});
