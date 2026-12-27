// What item effects are worth (armory_effect_items): the AI writes each one
// as a change to the kept combat model, the simulator measures it, and the
// gain comes back in the unit of the plan's weights.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DEFAULTS } from '../src/config.js';
import { applyIdea } from '../src/armory/discover.js';
import { effectItems, fitEffects, matchEffects, measureEffects, ownPatch, unitOf } from '../src/armory/effects.js';
import { createArmory } from '../src/armory/index.js';
import { EFFECT_SPEC, MODEL_SPEC } from '../src/armory/model-spec.js';
import { buildArmorySystem } from '../src/armory/prompts.js';
import { keepFromRun, runModel } from '../src/armory/rotation.js';
import { gainMeter, simulate } from '../src/armory/sim/engine.js';
import { openArmoryStore } from '../src/armory/store.js';

// Auto attacks only: 30 swings of a speed-2 weapon in 60 seconds against an
// enemy of the same level, 90% of which land. About 75 damage per second.
const MODEL = {
  kind: 'damage', fight: { duration: 60, targets: 1, targetLevel: 60, targetArmor: 0 },
  player: { level: 60, autoAttack: 'melee', stats: { attackPower: 0 }, weapons: { mainHand: { min: 100, max: 200, speed: 2 } }, resource: { type: 'none' } },
  abilities: [{ id: 'cry', name: 'War Cry', type: 'melee', cooldown: 30, applies: ['rage'], canMiss: false }],
  buffs: [{ id: 'rage', name: 'Rage', duration: 10, modifiers: [{ stat: 'damagePct', value: 20 }] }],
  procs: [{ id: 'fire', name: 'Fire', trigger: 'meleeHit', chance: 0.2, effect: { damage: { min: 30, max: 30, school: 'fire', canCrit: false } } }],
  rotations: [{ name: 'Cry', actions: [{ use: 'cry' }] }],
};
const KEPT = {
  spec: 'Arms', role: 'dps', goal: 'raids', metric: 'dps', model: keepFromRun(runModel(MODEL, { iterations: 50, weights: false })).model,
  weights: { metric: 'dps', reference: 'attackPower', perPoint: { attackPower: 0.05, strength: 0.1 } },
};
// 10% of hits for 100, never a crit: 30 swings x 0.9 x 0.1 x 100 / 60 = 4.5 damage per second.
const proc = (over = {}) => ({ id: 'strike', name: 'Strike', trigger: 'meleeHit', chance: 0.1, effect: { damage: { min: 100, max: 100, school: 'holy', canCrit: false } }, ...over });
const ITEMS = [
  { itemId: 501, name: 'Glowing Sword', slot: 'mainHand', worn: true, lines: ['Chance on hit: 100 Holy damage.'] },
  { itemId: 502, name: 'Berserker Ring', slot: 'finger1', lines: ['Equip: Chance on melee hit to gain attack power.'] },
];
const PICKS = [{ slot: 'head', picks: [{ name: 'Bag Helm', itemId: 77, source: { type: 'world' }, confidence: 'high' }, { name: 'Lookup Helm', source: { type: 'world' } }] }];
const plan = (effects, over = {}) => ({ summary: 'g', weights: { STRENGTH: 2, ATTACK_POWER: 1 }, slots: PICKS, ...(effects ? { effects } : {}), ...over });

async function ask(answer, { kept = KEPT, items = ITEMS, fetchImpl, webSearch = false, lookup, role = 'dps' } = {}) {
  const store = openArmoryStore(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'armory-effects-')), 'armory.json'));
  if (kept) store.set('Player-1-ABC', kept);
  const calls = [];
  const logs = [];
  const askImpl = async (c, system, messages) => {
    calls.push({ system, content: messages[0].content });
    return { text: JSON.stringify(calls.length > 1 && lookup ? lookup : answer), model: 'fake' };
  };
  const req = {
    id: '1', question: 'gear', charKey: 'Player-1-ABC', lang: 'en',
    ext: { name: 'armory', kind: 'gear', input: { spec: 'Arms', goal: 'raids', role } },
    context: { character: { classToken: 'WARRIOR', level: 60 }, inventory: [{ name: 'Bag Helm', itemId: 77, equipSlot: 'INVTYPE_HEAD' }], ...(items ? { armory_effect_items: items } : {}) },
  };
  const out = await createArmory({ store, askImpl, fetchImpl: fetchImpl || (async () => { throw new Error('no network'); }) })
    .handle(req, { cfg: { ...DEFAULTS, provider: 'anthropic', webSearch }, log: (l) => logs.push(l) });
  return { data: out.data, system: calls[0].system, content: calls[0].content, sent: JSON.parse(calls[0].content.split('\n')[1]), calls, logs };
}

test('the items with effects are bounded and checked like any input', () => {
  const ok = (i, over = {}) => ({ itemId: i, name: `Item ${i}`, slot: 'head', lines: ['Equip: x'], ...over });
  assert.deepEqual(effectItems([
    null, 'x', ok(0), ok('abc'), ok(1.5), ok(10000000), ok(5, { name: '' }), ok(6, { lines: [] }), ok(7, { lines: undefined }), ok(7, { lines: [{}, null] }),
    ok(8, { name: 'n'.repeat(100), worn: true, lines: ['a'.repeat(300), 'b', '', 'c', 'd', 'e'] }), ok(8, { name: 'again' }), ok(9, { worn: 'yes', extra: 1 }),
  ]), [
    { itemId: 8, name: 'n'.repeat(80), slot: 'head', worn: true, lines: ['a'.repeat(200), 'b', 'c', 'd'] },
    { itemId: 9, name: 'Item 9', slot: 'head', worn: undefined, lines: ['Equip: x'] },
  ]);
  assert.equal(effectItems(Array.from({ length: 30 }, (_, i) => ok(i + 1))).length, 12);
  for (const none of [undefined, null, [], {}, 'x', [null]]) assert.equal(effectItems(none), undefined);
});

test('an effect of a sent item is measured, in the unit of the plan\'s weights', async () => {
  const { data, sent, system, logs } = await ask(plan([{ itemId: 501, name: 'whatever', sim: { procs: [proc()] }, left: 'Use: heals.', assumed: '10% per hit' }]));
  assert.equal(data.effectsOff, undefined);
  assert.equal(data.effects.length, 1);
  const e = data.effects[0];
  assert.ok(e.gain > 4 && e.gain < 5, `about 4.5 damage per second: ${e.gain}`);
  // One attack power is worth 0.05 damage per second and weighs 1: 20 score per damage per second.
  assert.ok(Math.abs(e.value - e.gain * 20) <= 1.05, `${e.value}`);
  assert.ok(e.pct > 4 && e.pct < 7, `${e.pct}`);
  assert.deepEqual({ ...e, value: 0, gain: 0, pct: 0 }, { itemId: 501, name: 'Glowing Sword', value: 0, gain: 0, pct: 0, partial: true, left: 'Use: heals.', assumed: '10% per hit' });
  assert.deepEqual(sent.armory_effect_items, ITEMS);
  assert.deepEqual(sent.armory_model_abilities, [{ id: 'cry', name: 'War Cry' }]);
  for (const part of ['"effects": [', '"armory_effect_items"', '"armory_model_abilities"', EFFECT_SPEC]) assert.ok(system.includes(part), part);
  assert.ok(logs.some((l) => /1 measured, 0 not/.test(l)));
});

test('the parts of the model format an effect needs are the format\'s own words', () => {
  for (const part of ['BUFF = {', 'MODIFIER = {', 'PROC = {']) assert.ok(EFFECT_SPEC.includes(part), part);
  assert.ok(!/ABILITY = |ACTION = |CONDITION = /.test(EFFECT_SPEC));
  for (const part of EFFECT_SPEC.split('\n\n')) assert.ok(MODEL_SPEC.includes(part));
});

test('ids of a patch that the model also has do not replace the model\'s', () => {
  const patch = ownPatch({
    procs: [{ id: 'fire', name: 'Fire', trigger: 'meleeHit', chance: 10, abilities: ['cry'], effect: { buff: 'Rage' } }, { id: 'fire', trigger: 'swing', chance: 1, effect: { buff: 'own' } }],
    buffs: [{ id: 'rage', name: 'Rage', duration: 5, modifiers: [{ stat: 'attackPower', value: 50, abilities: ['cry'] }] }, { name: 'Own', duration: 5 }],
  }, 501);
  assert.deepEqual(patch.procs.map((p) => [p.id, p.chance, p.effect.buff]), [['item501_fire', 0.1, 'item501_rage'], ['item501_fire_2', 1, 'item501_own']]);
  assert.deepEqual(patch.buffs.map((b) => b.id), ['item501_rage', 'item501_own']);
  assert.deepEqual(patch.procs[0].abilities, ['cry'], 'the model\'s own ability stays named');
  const model = applyIdea(KEPT.model, patch);
  const plain = (x) => JSON.parse(JSON.stringify(x));
  assert.deepEqual(model.procs.slice(0, 1), plain(KEPT.model.procs));
  assert.deepEqual(model.buffs.slice(0, 1), plain(KEPT.model.buffs));
  assert.equal(model.procs.length, 3);
  // A reference to a buff the patch does not define is to the model's.
  assert.equal(ownPatch({ procs: [proc({ effect: { buff: 'rage' } })] }, 501).procs[0].effect.buff, 'rage');
  // Measured: the item's "fire" adds to the model's, which it would lower by replacing it.
  const out = measureEffects([{ target: ITEMS[0], raw: { sim: { procs: [proc({ id: 'fire', chance: 0.05 })] } } }], { kept: KEPT, weights: { ATTACK_POWER: 1 } });
  assert.ok(out.effects[0].gain > 1.8 && out.effects[0].gain < 2.7, `about 2.25: ${out.effects[0].gain}`);
});

test('an effect of an item neither sent nor picked is dropped; a pick\'s is kept', async () => {
  const { data } = await ask(plan([
    { itemId: 999, name: 'Unknown', sim: { procs: [proc()] } },
    { name: 'Also Unknown', sim: { procs: [proc()] } },
    { itemId: 77, name: 'Bag Helm', sim: { procs: [proc()] } },
    { itemId: 77, name: 'Bag Helm', sim: { procs: [proc({ chance: 0.2 })] } },
  ]));
  assert.deepEqual(data.effects.map((e) => [e.itemId, e.name]), [[77, 'Bag Helm']], 'one entry per item');
});

test('an effect found by its pick carries the id the pick ends up with', async () => {
  // The plan came with the wrong id 88 for one pick and none for the other; the lookup finds both.
  const names = { 88: 'Something Else', 700: 'Wrong Helm', 701: 'Lookup Helm' };
  const fetchImpl = async (url) => {
    const name = names[url.split('/').pop()];
    return { status: name ? 200 : 404, text: async () => JSON.stringify({ name }) };
  };
  const slots = [{ slot: 'head', picks: [{ name: 'Wrong Helm', itemId: 88, source: { type: 'world' } }, { name: 'Lookup Helm', source: { type: 'world' } }] }];
  const { data } = await ask(plan([
    { itemId: 88, name: 'Wrong Helm', sim: { procs: [proc()] } }, { name: 'Lookup Helm', sim: { procs: [proc()] } },
  ], { slots }), { fetchImpl, webSearch: true, lookup: { ids: { 'Wrong Helm': 700, 'Lookup Helm': 701 } }, items: null });
  assert.deepEqual(data.slots[0].picks.map((p) => p.itemId), [700, 701]);
  assert.deepEqual(data.effects.map((e) => e.itemId), [700, 701]);
  // A pick left without an id has nowhere to carry its effect.
  const none = await ask(plan([{ name: 'Lookup Helm', sim: { procs: [proc()] } }]), { items: null });
  assert.ok(!('effects' in none.data) && !('effectsOff' in none.data));
});

test('a gain no single item gives, and what the simulator cannot run whole, is not shown as a value', async () => {
  const refused = {
    'over 20%': { procs: [proc({ chance: 1 })] },
    'unknown trigger': { procs: [proc({ trigger: 'whenever' })] },
    'half unknown': { procs: [proc()], modifiers: [{ stat: 'luck', value: 5 }] },
    'unknown ability': { procs: [proc({ abilities: ['nothing'] })] },
    'no chance': { procs: [proc({ chance: 0 })] },
    'a buff nothing starts': { buffs: [{ id: 'b', duration: 10, modifiers: [{ stat: 'damagePct', value: 5 }] }] },
    'unknown stat': { stats: { luck: 5 } },
    empty: {},
    'not an object': 'proc',
  };
  for (const [why, sim] of Object.entries(refused)) {
    const { data, logs } = await ask(plan([{ itemId: 501, sim }]));
    assert.ok(!('effects' in data) && !('effectsOff' in data), why);
    assert.ok(logs.some((l) => /0 measured, 1 not/.test(l)), why);
  }
});

test('an effect that adds nothing is kept at 0', async () => {
  const { data } = await ask(plan([
    { itemId: 501, sim: { modifiers: [{ stat: 'spellPower', value: 50 }] } }, { itemId: 502, sim: { modifiers: [{ stat: 'damagePct', value: -5 }] } },
  ]));
  assert.deepEqual(data.effects.map((e) => e.value), [0, 0]);
  assert.equal(data.effects[0].gain, 0);
  assert.ok(data.effects[1].gain < 0, 'what was measured is said');
});

test('buffs, modifiers and stats are measured too; abilities and a rotation in a patch are not', async () => {
  const buff = { buffs: [{ id: 'b', duration: 0, initial: true, modifiers: [{ stat: 'damagePct', value: 5 }] }] };
  const alone = await ask(plan([{ itemId: 501, sim: buff }, { itemId: 502, sim: { stats: { attackPower: 28 } } }]));
  assert.ok(Math.abs(alone.data.effects[0].pct - 5) <= 0.2);
  assert.ok(alone.data.effects[1].gain > 1, '2 weapon damage per second, less what misses');
  const extra = { abilities: [{ id: 'nuke', type: 'spell', gcd: 0, damage: { min: 9999 } }, { id: 'cry', name: 'War Cry', damage: { min: 9999 } }], rotation: { name: 'x', actions: [{ use: 'nuke' }] } };
  const both = await ask(plan([{ itemId: 501, sim: { ...buff, ...extra } }]));
  assert.deepEqual(both.data.effects[0], alone.data.effects[0]);
  assert.ok(!('effects' in (await ask(plan([{ itemId: 501, sim: extra }]))).data));
});

test('without a model of this build nothing is asked, and the addon is told why', async () => {
  const answer = plan([{ itemId: 501, sim: { procs: [proc()] } }]);
  const before = await ask(plan(), { kept: null, items: null });
  assert.ok(!('effects' in before.data) && !('effectsOff' in before.data));
  for (const kept of [null, { ...KEPT, spec: 'Fury' }, { ...KEPT, role: 'tank' }]) {
    const out = await ask(answer, { kept });
    assert.equal(out.system, before.system);
    assert.equal(out.content, before.content, 'the request is as without the items');
    const { effectsOff, ...rest } = out.data;
    assert.equal(effectsOff, 'noModel');
    assert.equal(JSON.stringify(rest), JSON.stringify(before.data));
  }
  assert.ok(!before.system.includes('"effects": ['));
});

test('without a stat both measured and weighed there is no unit', async () => {
  const answer = plan([{ itemId: 501, sim: { procs: [proc()] } }], { weights: { STAMINA: 1 } });
  assert.equal((await ask(answer)).data.effectsOff, 'noUnit');
  assert.ok(!('effectsOff' in (await ask(answer, { items: null })).data), 'only said when items were sent');
  const unmeasured = await ask(answer, { kept: { ...KEPT, weights: { metric: 'dps', reference: null, perPoint: {} } } });
  assert.equal(unmeasured.data.effectsOff, 'noUnit');
  assert.equal(unmeasured.sent.armory_effect_items, undefined, 'not worth asking');
  const measured = { reference: 'spellPower', perPoint: { attackPower: 0.1, spellPower: 0.5, strength: 0.2 } };
  assert.equal(unitOf(measured, { ATTACK_POWER: 1, SPELL_POWER: 1 }), 2, 'the reference stat first');
  assert.equal(unitOf(measured, { ATTACK_POWER: 1, SPELL_DAMAGE_DONE: 2 }), 4);
  assert.equal(unitOf(measured, { SPELL_POWER: -1, ATTACK_POWER: 1 }), 10);
  assert.equal(unitOf(measured, { STRENGTH: 2 }), 10);
  assert.equal(unitOf({ reference: 'healingPower', perPoint: { healingPower: 0.5 } }, { SPELL_POWER: 1 }), 2);
  assert.equal(unitOf(null, { STRENGTH: 1 }), null);
});

test('a tank\'s effects are measured in threat', async () => {
  const model = { ...KEPT.model, player: { ...KEPT.model.player, threatMultiplier: 2 } };
  const kept = { ...KEPT, role: 'tank', metric: 'tps', model, weights: { ...KEPT.weights, metric: 'tps' } };
  const { data } = await ask(plan([{ itemId: 501, sim: { procs: [proc()] } }]), { kept, role: 'tank' });
  assert.ok(data.effects[0].gain > 8 && data.effects[0].gain < 10, `twice 4.5: ${data.effects[0].gain}`);
});

test('the meter runs the model once and gives the paired difference', () => {
  const meter = gainMeter(KEPT.model, { iterations: 200, seed: 1 });
  const value = (m) => simulate(m, { iterations: 200, seed: 1 }).rotations[0].value;
  assert.equal(meter.base, value(KEPT.model));
  assert.equal(meter.gainOf(KEPT.model), 0);
  const changed = applyIdea(KEPT.model, { procs: [proc()] });
  assert.ok(Math.abs(meter.gainOf(changed) - (value(changed) - meter.base)) < 1e-9);
  assert.equal(gainMeter({}), null);
});

test('at most 12 effects, and they are what goes when the answer is too big', () => {
  const items = Array.from({ length: 20 }, (_, i) => ({ itemId: i + 1, name: `Item ${i}` }));
  const raw = items.map((it) => ({ itemId: it.itemId, sim: { procs: [proc()] } }));
  const matched = matchEffects(raw, { slots: [] }, items);
  const { effects } = measureEffects(matched, { kept: KEPT, weights: { ATTACK_POWER: 1 }, iterations: 50 });
  assert.equal(effects.length, 12);
  const data = { summary: 's'.repeat(500), effects: [...effects] };
  fitEffects(data, 60000);
  assert.equal(data.effects.length, 12);
  fitEffects(data, 700);
  assert.ok(data.effects.length > 0 && data.effects.length < 12 && JSON.stringify(data).length <= 700);
  fitEffects(data, 100);
  assert.ok(!('effects' in data) && data.summary.length === 500);
});

test('the instructions ask for effects only with a model', () => {
  const system = (hasModel) => buildArmorySystem('gear', { hasModel, now: new Date('2026-12-27') });
  assert.ok(system(true).includes('never give a worth yourself') && system(true).includes(EFFECT_SPEC));
  assert.ok(!system(false).includes('armory_effect_items'));
});
