// The AI's combat model checked against the character's tooltips
// (src/armory/tooltips.js): what disagrees is corrected before the
// simulation, what cannot be compared is reported, and the model kept from
// the last analysis is held against today's tooltips.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { changesSince, checkTooltips, readParsed, shapeCheck, spellsForPrompt, talentsKey } from '../src/armory/tooltips.js';
import { normalizeModel } from '../src/armory/sim/engine.js';
import { runModel } from '../src/armory/rotation.js';
import { buildArmorySystem } from '../src/armory/prompts.js';
import { createArmory } from '../src/armory/index.js';
import { openArmoryStore } from '../src/armory/store.js';
import { DEFAULTS } from '../src/config.js';

// A real paladin's tooltips (level 37, WoW Forever's client 1.60.1, build
// 71037; test/forever-paladin.js in the Armory) as Scan.Spells has them, with
// "parsed" exactly as the Armory addon reads them (Calibrate.Numbers). The
// Armory's tooltips.test.js checks that the addon makes these very objects.
const PALADIN = [
  { name: 'Holy Shock', id: 1311606, rank: 'Rank 1',
    tip: 'Enemy: 20 yd range | 147 Mana  Friendly: 40 yd range | Instant  10 sec cooldown | Blasts the target with Holy energy, causing 154 to 166 Holy damage to an enemy, or 129 to 138 healing to an ally.',
    parsed: { cost: 147, res: 'mana', cast: 0, cd: 10, fx: [{ k: 'damage', lo: 154, hi: 166 }, { k: 'heal', lo: 129, hi: 138 }] } },
  { name: "Light's Vigil", id: 1310911,
    tip: "730 Mana  40 yd range | 1.5 sec cast  6 sec cooldown | Applies Light's Vigil to a friendly target for 30 sec. The caster's next Holy Shock on the target incurs no cooldown and heals the target and their party for 321 to 340. Only one Vigil per Paladin may be active in each party.",
    parsed: { cost: 730, res: 'mana', cast: 1.5, cd: 6, fx: [{ k: 'heal', lo: 321, hi: 340 }] } },
  { name: 'Seal of Command', id: 20375,
    tip: "60 Mana | Instant | Gives the Paladin a chance to deal additional Holy damage equal to 70% of normal weapon damage. Only one Seal can be active on the Paladin at any one time. Lasts 30 sec. Unleashing this Seal's energy will judge an enemy, instantly causing 82 to 87 Holy damage, 164 to 173 if the target is stunne...",
    parsed: { cost: 60, res: 'mana', cast: 0, fx: [{ k: 'damage', lo: 82, hi: 87 }, { k: 'damage', lo: 164, hi: 173 }] } },
  { name: 'Holy Shield', id: 20925,
    tip: '92 Mana | Instant  10 sec cooldown | Requires Shields | Increases chance to block by 30% for 10 sec, and deals 82 Holy damage for each attack blocked while active. Damage caused by Holy Shield causes 20% additional threat. Each block expends a charge. 4 charges.',
    parsed: { cost: 92, res: 'mana', cast: 0, cd: 10, fx: [{ k: 'damage', lo: 82 }] } },
  { name: 'Divine Favor', id: 20216,
    tip: '36 Mana | Instant  2 min cooldown | When activated, gives your next Flash of Light, Holy Light, or Holy Shock spell a 100% critical effect chance.',
    parsed: { cost: 36, res: 'mana', cast: 0, cd: 120 } },
];
const COMBAT = { level: 37, attackPower: 500, spellPower: 100, healingPower: 150, resource: 'MANA', resourceMax: 2000 };
const GAME = { spells: PALADIN, combat: COMBAT };

const DAMAGE_MODEL = {
  version: 1, kind: 'damage',
  fight: { duration: 60, targets: 1, targetLevel: 39, targetArmor: 2000 },
  player: {
    level: 37, autoAttack: 'melee',
    stats: { attackPower: 500, spellPower: 100, critPct: 5, spellCritPct: 5 },
    weapons: { mainHand: { min: 80, max: 120, speed: 3.5 } },
    resource: { type: 'mana', max: 2000, start: 2000, regenPerSec: 5 },
  },
  abilities: [
    // The tooltip's damage taken as the base, with spell power added on top.
    { id: 'shock', name: 'Holy Shock', spellId: 1311606, type: 'spell', school: 'holy', cost: 147, cooldown: 10, damage: { min: 154, max: 166, spCoef: 0.43 } },
    // Within a point of the tooltip.
    { id: 'shield', name: 'Holy Shield', spellId: 20925, type: 'spell', school: 'holy', cost: 92, cooldown: 10, damage: { min: 81.4, max: 81.4 } },
    // Weapon damage: not compared; its cost is.
    { id: 'seal', name: 'Seal of Command', spellId: 20375, type: 'melee', school: 'holy', cost: 50, damage: { weaponPct: 70 } },
    // A wrong cooldown.
    { id: 'favor', name: 'Divine Favor', spellId: 20216, type: 'spell', school: 'holy', cost: 36, cooldown: 60, applies: ['favor_buff'] },
    // Not in the spellbook.
    { id: 'crusader', name: 'Crusader Strike', type: 'melee', cooldown: 6, damage: { weaponPct: 110 } },
  ],
  buffs: [{ id: 'favor_buff', name: 'Divine Favor', duration: 10 }],
  rotations: [{ name: 'Shock first', actions: [{ use: 'favor' }, { use: 'shock' }, { use: 'shield' }, { use: 'crusader' }] }],
};

const normalized = (raw) => normalizeModel(JSON.parse(JSON.stringify(raw))).model;
const ability = (model, id) => model.abilities.find((a) => a.id === id);

test('the addon\'s numbers are read defensively', () => {
  assert.equal(readParsed(null), null);
  assert.equal(readParsed('147 Mana'), null);
  assert.equal(readParsed({}), null);
  assert.deepEqual(readParsed({ fx: [{ k: 'damage', lo: 82 }, { k: 'weird', lo: '5', hi: 3 }, { lo: -1 }, 'x'], cost: 30, res: 'runes', cast: 'soon', cd: 1e9, channeled: 'yes' }),
    { fx: [{ k: 'damage', lo: 82, hi: 82 }, { k: 'other', lo: 5, hi: 5 }] });
  assert.deepEqual(readParsed({ cost: 147, res: 'mana', cast: 0, cd: 10 }), { fx: [], cost: 147, res: 'mana', cast: 0, cd: 10 });
  // What the AI reads keeps the tooltip and loses the numbers read from it.
  const shown = spellsForPrompt(PALADIN);
  assert.equal(shown[0].tip, PALADIN[0].tip);
  assert.equal('parsed' in shown[0], false);
  assert.ok('parsed' in PALADIN[0], 'the spellbook itself is not changed');
});

test('base damage that disagrees with the tooltip is corrected and the coefficient kept; a match within rounding is left alone', () => {
  const model = normalized(DAMAGE_MODEL);
  const check = checkTooltips(model, GAME);
  assert.equal(check.checked, 4);
  assert.equal(check.of, 5);
  // 154 + 0.43 x 100 spell power = 197, which is not the 154 the tooltip shows at that spell power.
  assert.deepEqual(ability(model, 'shock').damage.min, 111);
  assert.deepEqual(ability(model, 'shock').damage.max, 123);
  assert.equal(ability(model, 'shock').damage.spCoef, 0.43);
  assert.equal(ability(model, 'shield').damage.min, 81.4, 'within a point of the tooltip: unchanged');
  assert.equal(ability(model, 'seal').cost, 60);
  assert.equal(ability(model, 'favor').cooldown, 120, '"2 min cooldown"');
  assert.deepEqual(shapeCheck(check), {
    checked: 4, of: 5,
    corrected: [
      { ability: 'Holy Shock', field: 'damage', model: [197, 209], game: [154, 166] },
      { ability: 'Seal of Command', field: 'cost', model: 50, game: 60 },
      { ability: 'Divine Favor', field: 'cooldown', model: 60, game: 120 },
    ],
    unchecked: [
      { ability: 'Seal of Command', field: 'damage', reason: 'weapon' },
      { ability: 'Crusader Strike', field: 'ability', reason: 'nospell' },
    ],
  });
  // The abilities checked, by the spell they were checked against.
  assert.deepEqual(check.matched.shock, { id: 1311606, rank: 'Rank 1' });
  assert.equal(check.matched.crusader, undefined);
});

test('the simulation, the stat weights and the kept model run on the corrected numbers', () => {
  const run = runModel(DAMAGE_MODEL, { iterations: 80, tooltips: GAME });
  assert.equal(ability(run.model, 'shock').damage.min, 111);
  // The same model with the tooltip's numbers written in by hand simulates the same.
  const byHand = JSON.parse(JSON.stringify(DAMAGE_MODEL));
  Object.assign(byHand.abilities[0].damage, { min: 111, max: 123 });
  byHand.abilities[2].cost = 60;
  byHand.abilities[3].cooldown = 120;
  const plain = runModel(byHand, { iterations: 80 });
  const row = (r) => r.table.find((x) => x.id === 'shock' || x.name === 'Holy Shock');
  assert.equal(row(run).perUse, row(plain).perUse);
  assert.equal(run.sim.rotations[0].value, plain.sim.rotations[0].value);
  assert.deepEqual(run.weights.perPoint, plain.weights.perPoint);
  // Without the tooltips nothing is checked.
  const unchecked = runModel(DAMAGE_MODEL, { iterations: 80 });
  assert.equal(unchecked.tooltips, undefined);
  assert.ok(row(unchecked).perUse > row(run).perUse);
});

test('healing: the heal\'s numbers, cost and cast time; the ability found by its name', () => {
  const model = normalized({
    version: 1, kind: 'healing',
    fight: { duration: 60, targets: 1, targetLevel: 37, targetArmor: 0 },
    player: { level: 37, autoAttack: 'none', stats: { healingPower: 150, spellCritPct: 5 }, resource: { type: 'mana', max: 3000, start: 3000, regenPerSec: 10 } },
    abilities: [
      { id: 'shock', name: 'Holy Shock', spellId: 1311606, type: 'heal', cost: 147, cooldown: 10, damage: { min: 129, max: 138, spCoef: 0.43 } },
      { id: 'vigil', name: "light's vigil ", type: 'heal', cost: 700, castTime: 2.5, cooldown: 6, damage: { min: 321, max: 340 } },
    ],
    rotations: [{ name: 'Heal', actions: [{ use: 'shock' }, { use: 'vigil' }] }],
  });
  const check = shapeCheck(checkTooltips(model, GAME));
  // Healing power for a heal, and Holy Shock's healing (not its damage) in the tooltip.
  assert.deepEqual(check.corrected, [
    { ability: 'Holy Shock', field: 'healing', model: [193.5, 202.5], game: [129, 138] },
    { ability: "light's vigil", field: 'cost', model: 700, game: 730 },
    { ability: "light's vigil", field: 'castTime', model: 2.5, game: 1.5 },
  ]);
  assert.deepEqual(ability(model, 'shock').damage.min, 64.5);
  assert.equal(ability(model, 'vigil').castTime, 1.5);
  assert.equal(ability(model, 'vigil').damage.min, 321);
  assert.deepEqual(check.unchecked, []);
});

test('several numbers that could be the one: the clearly closest is taken, otherwise nothing changes and it is said', () => {
  const judge = (min, max) => normalized({ ...DAMAGE_MODEL, abilities: [{ id: 'judge', name: 'Seal of Command', spellId: 20375, type: 'spell', school: 'holy', cost: 60, damage: { min, max } }], buffs: [], rotations: [{ name: 'J', actions: [{ use: 'judge' }] }] });
  // Seal of Command: 82 to 87, and 164 to 173 if the target is stunned.
  const between = judge(120, 125);
  const out = shapeCheck(checkTooltips(between, GAME));
  assert.deepEqual(out.corrected, []);
  assert.deepEqual(out.unchecked, [{ ability: 'Seal of Command', field: 'damage', reason: 'ambiguous' }]);
  assert.equal(ability(between, 'judge').damage.min, 120);
  const close = judge(88, 93);
  assert.deepEqual(shapeCheck(checkTooltips(close, GAME)).corrected, [{ ability: 'Seal of Command', field: 'damage', model: [88, 93], game: [82, 87] }]);
  const exact = judge(82, 87);
  assert.deepEqual(shapeCheck(checkTooltips(exact, GAME)).corrected, []);
  // Two spells of one name and no spell id: which rank is not known.
  const ranks = [{ ...PALADIN[0], rank: 'Rank 1' }, { ...PALADIN[0], id: 1311607, rank: 'Rank 2' }];
  const model = normalized({ ...DAMAGE_MODEL, abilities: [{ id: 'shock', name: 'Holy Shock', type: 'spell', school: 'holy', damage: { min: 1, max: 2 } }], buffs: [], rotations: [{ name: 'S', actions: [{ use: 'shock' }] }] });
  assert.deepEqual(shapeCheck(checkTooltips(model, { spells: ranks, combat: COMBAT })).unchecked, [{ ability: 'Holy Shock', field: 'ability', reason: 'rank' }]);
});

// Synthetic tooltips (the real data has no dot or channel yet), as the addon
// would read "over 18 sec", "every 3 sec" and "Channeled".
const SHADOW = [
  { name: 'Shadow Word: Pain', id: 589, parsed: { cost: 25, res: 'mana', cast: 0, fx: [{ k: 'damage', lo: 132, over: 18 }] } },
  { name: 'Mind Flay', id: 15407, parsed: { cost: 45, res: 'mana', channeled: true, fx: [{ k: 'damage', lo: 75, over: 3 }] } },
  { name: 'Drain', id: 1, parsed: { channeled: true, fx: [{ k: 'damage', lo: 25 }] } },
  { name: 'Renew', id: 139, parsed: { cost: 30, res: 'mana', cast: 0, fx: [{ k: 'heal', lo: 50, every: 3 }] } },
  { name: 'Smite', id: 585, parsed: { cost: 20, res: 'mana', channeled: true, fx: [{ k: 'damage', lo: 40, hi: 46 }] } },
];
const shadowModel = (abilities) => normalized({
  version: 1, kind: 'damage', fight: { duration: 60, targets: 1, targetLevel: 30, targetArmor: 0 },
  player: { level: 30, autoAttack: 'none', stats: { spellPower: 100 }, resource: { type: 'mana', max: 2000, start: 2000 } },
  abilities, rotations: [{ name: 'R', actions: abilities.map((a) => ({ use: a.id })) }],
});

test('a dot over its duration or per tick, a channel per tick or in total, and its length', () => {
  const model = shadowModel([
    { id: 'swp', name: 'Shadow Word: Pain', spellId: 589, type: 'spell', school: 'shadow', cost: 25, dot: { tickDamage: 20, spCoefPerTick: 0.05, interval: 3, duration: 18 } },
    { id: 'flay', name: 'Mind Flay', spellId: 15407, type: 'spell', school: 'shadow', cost: 45, castTime: 2, channelTicks: 3, damage: { min: 25, max: 25, spCoef: 0.1 } },
    { id: 'drain', name: 'Drain', spellId: 1, type: 'spell', school: 'shadow', castTime: 5, channelTicks: 5, damage: { min: 20, max: 20, spCoef: 0.1 } },
    { id: 'renew', name: 'Renew', spellId: 139, type: 'heal', school: 'holy', cost: 30, dot: { tickDamage: 40, interval: 3, duration: 15 } },
    { id: 'smite', name: 'Smite', spellId: 585, type: 'spell', school: 'holy', cost: 20, castTime: 2.5, damage: { min: 40, max: 46 } },
  ]);
  const check = shapeCheck(checkTooltips(model, { spells: SHADOW, combat: { spellPower: 100, healingPower: 0 } }));
  assert.deepEqual(check.corrected, [
    // (20 + 0.05 x 100) per tick, 6 ticks: 150 against the tooltip's 132 over 18 sec.
    { ability: 'Shadow Word: Pain', field: 'damageOverTime', model: 150, game: 132 },
    // (25 + 0.1 x 100) per tick, 3 ticks: 105 against 75 over 3 sec; and 3 sec long, not 2.
    { ability: 'Mind Flay', field: 'damageOverTime', model: 105, game: 75 },
    { ability: 'Mind Flay', field: 'castTime', model: 2, game: 3 },
    { ability: 'Renew', field: 'healingPerTick', model: 40, game: 50 },
  ]);
  assert.equal(ability(model, 'swp').dot.tickDamage, 17);
  assert.equal(ability(model, 'swp').dot.spCoefPerTick, 0.05);
  assert.equal(ability(model, 'flay').damage.min, 15);
  assert.equal(ability(model, 'flay').castTime, 3);
  assert.equal(ability(model, 'renew').dot.tickDamage, 50);
  assert.deepEqual(check.unchecked, [
    // 25 per tick or in total? Neither agrees with the model, so it is not changed.
    { ability: 'Drain', field: 'damage', reason: 'pertick' },
    // The tooltip says channeled, the model casts it.
    { ability: 'Smite', field: 'castTime', reason: 'channel' },
  ]);
  assert.equal(ability(model, 'drain').damage.min, 20);
  // A dot of another length than the tooltip's: how the total splits is not known.
  const longer = shadowModel([{ id: 'swp', name: 'Shadow Word: Pain', spellId: 589, type: 'spell', school: 'shadow', cost: 25, dot: { tickDamage: 20, interval: 3, duration: 15 } }]);
  assert.deepEqual(shapeCheck(checkTooltips(longer, { spells: SHADOW, combat: { spellPower: 100 } })).unchecked, [{ ability: 'Shadow Word: Pain', field: 'damageOverTime', reason: 'duration' }]);
  // A dot has one number per tick: against a range, its middle.
  const ranged = shadowModel([{ id: 'swp', name: 'Shadow Word: Pain', spellId: 589, type: 'spell', school: 'shadow', cost: 25, dot: { tickDamage: 130 / 6, interval: 3, duration: 18 } }]);
  const range = [{ ...SHADOW[0], parsed: { fx: [{ k: 'damage', lo: 120, hi: 140, over: 18 }] } }];
  assert.deepEqual(shapeCheck(checkTooltips(ranged, { spells: range, combat: { spellPower: 100 } })), { checked: 1, of: 1, corrected: [], unchecked: [] });
  // A coefficient but no stat to multiply it with, and costs in another resource.
  const noStats = shadowModel([{ id: 'flay', name: 'Mind Flay', spellId: 15407, type: 'spell', school: 'shadow', castTime: 3, channelTicks: 3, damage: { min: 25, max: 25, spCoef: 0.1 } }]);
  noStats.player.resource.type = 'rage';
  assert.deepEqual(shapeCheck(checkTooltips(noStats, { spells: SHADOW, combat: {} })).unchecked, [
    { ability: 'Mind Flay', field: 'damage', reason: 'stat' },
    { ability: 'Mind Flay', field: 'cost', reason: 'resource' },
  ]);
});

test('without numbers from the addon (an older one), nothing is checked', () => {
  const model = normalized(DAMAGE_MODEL);
  assert.equal(checkTooltips(model, { spells: PALADIN.map(({ parsed, ...s }) => s), combat: COMBAT }), null);
  assert.equal(checkTooltips(model, {}), null);
  assert.equal(shapeCheck(null), null);
  assert.equal(ability(model, 'shock').damage.min, 154);
});

const TALENTS = (rank) => ({ trees: [{ id: 1, name: 'Holy', points: rank, talents: [{ id: 105320, name: "Light's Vigil", rank, max: 1, row: 1, col: 1, desc: 'x' }] }] });

test('the kept model against today\'s tooltips: a changed number at the same rank and talents, a new rank ignored, the build', () => {
  const model = normalized({ ...DAMAGE_MODEL, abilities: [{ id: 'shock', name: 'Holy Shock', spellId: 1311606, type: 'spell', school: 'holy', cost: 147, cooldown: 10, damage: { min: 111, max: 123, spCoef: 0.43 } }], buffs: [], rotations: [{ name: 'S', actions: [{ use: 'shock' }] }] });
  const kept = { model, game: { build: 71037, version: '1.60.1', talents: talentsKey(TALENTS(1)), spells: { shock: { id: 1311606, rank: 'Rank 1' } } } };
  const today = (shock, extra = {}) => ({
    armory_spells: [{ ...PALADIN[0], ...shock, parsed: { ...PALADIN[0].parsed, ...shock.parsed } }],
    armory_combat: COMBAT, armory_talents: TALENTS(1), armory_client: { version: '1.60.1', build: 71037 }, ...extra,
  });
  // Nothing changed.
  assert.equal(changesSince(kept, today({})), null);
  // The tooltip moved at the same rank: last model 154 to 166 at today's stats, the tooltip 160 to 172.
  const moved = { parsed: { fx: [{ k: 'damage', lo: 160, hi: 172 }] } };
  assert.deepEqual(changesSince(kept, today(moved)), { abilities: [{ name: 'Holy Shock', spellId: 1311606, rank: 'Rank 1', what: 'damage', last: [154, 166], now: [160, 172] }] });
  assert.equal(ability(model, 'shock').damage.min, 111, 'the kept model itself is not changed');
  // A new rank: other numbers are expected, so it is not listed.
  assert.equal(changesSince(kept, today({ rank: 'Rank 2', parsed: { fx: [{ k: 'damage', lo: 200, hi: 214 }] } })), null);
  // Other talents: not compared either.
  assert.equal(changesSince(kept, today(moved, { armory_talents: TALENTS(0) })), null);
  // Another build of the client, from the Armory's section or the main addon's.
  const build = { from: 71037, to: 71210, fromVersion: '1.60.1', toVersion: '1.60.2' };
  assert.deepEqual(changesSince(kept, today({}, { armory_client: { version: '1.60.2', build: 71210 } })), { build });
  assert.deepEqual(changesSince(kept, today({}, { armory_client: undefined, client: { version: '1.60.2', build: '71210', locale: 'enUS' } })), { build: { ...build, to: 71210 } });
  // A model kept before this was recorded: nothing to compare with.
  assert.equal(changesSince({ model }, today(moved)), null);
});

const tmpStore = () => openArmoryStore(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'faic-tooltips-')), 'armory.json'));
const cfg = { ...DEFAULTS, provider: 'anthropic', armory: { ...DEFAULTS.armory, iterations: 60 } };
const request = (context) => ({
  id: '17000000001234', question: 'armory: rotation', charKey: 'Player-1-ABC', lang: 'en',
  ext: { name: 'armory', kind: 'rotation', input: { spec: 'Retribution', goal: 'leveling', role: 'dps' } },
  context: { character: { name: 'Lumen', class: 'Paladin', classToken: 'PALADIN', level: 37 }, armory_combat: COMBAT, armory_talents: TALENTS(1), ...context },
});
const scripted = (reply) => {
  const calls = [];
  return { calls, askImpl: async (c, system, messages) => { calls.push({ system, messages }); return { text: JSON.stringify(reply), model: 'fake' }; } };
};
const sent = (call) => JSON.parse(call.messages[0].content.split('\n')[1]);

test('a rotation request: the result says what was corrected, the next one tells the AI what no longer matches', async () => {
  const store = tmpStore();
  const answer = {
    summary: 's', assumptions: [], talents: { counted: [{ name: "Light's Vigil", in: ['player'], how: 'x' }] },
    model: { ...DAMAGE_MODEL, abilities: [DAMAGE_MODEL.abilities[0], DAMAGE_MODEL.abilities[4]], buffs: [], rotations: [{ name: 'Shock first', actions: [{ use: 'shock' }, { use: 'crusader' }] }] },
  };
  const first = scripted(answer);
  const out = await createArmory({ store, askImpl: first.askImpl }).handle(request({ armory_spells: PALADIN, armory_client: { version: '1.60.1', build: 71037 } }), { cfg });
  assert.deepEqual(out.data.tooltipCheck, {
    checked: 1, of: 2,
    corrected: [{ ability: 'Holy Shock', field: 'damage', model: [197, 209], game: [154, 166] }],
    unchecked: [{ ability: 'Crusader Strike', field: 'ability', reason: 'nospell' }],
  });
  // The AI reads the tooltips, not what the addon worked out of them; nothing changed yet.
  assert.equal('parsed' in sent(first.calls[0]).armory_spells[0], false);
  assert.equal('armory_changes' in sent(first.calls[0]), false);
  assert.equal(out.data.changes, undefined);
  // Kept with the model: the build, the talents and the spell each ability was checked against.
  const kept = store.get('Player-1-ABC');
  assert.deepEqual(kept.game, { build: 71037, version: '1.60.1', talents: talentsKey(TALENTS(1)), spells: { shock: { id: 1311606, rank: 'Rank 1' } } });
  assert.equal(kept.model.abilities.find((a) => a.id === 'shock').damage.min, 111, 'the corrected model is the one kept');

  // A new client build, and Holy Shock's tooltip moved.
  const spells = [{ ...PALADIN[0], parsed: { ...PALADIN[0].parsed, fx: [{ k: 'damage', lo: 160, hi: 172 }] } }, ...PALADIN.slice(1)];
  const second = scripted(answer);
  const again = await createArmory({ store, askImpl: second.askImpl }).handle(request({ armory_spells: spells, armory_client: { version: '1.60.2', build: 71210 } }), { cfg });
  assert.deepEqual(sent(second.calls[0]).armory_changes, {
    build: { from: 71037, to: 71210, fromVersion: '1.60.1', toVersion: '1.60.2' },
    abilities: [{ name: 'Holy Shock', spellId: 1311606, rank: 'Rank 1', what: 'damage', last: [154, 166], now: [160, 172] }],
  });
  assert.deepEqual(again.data.changes, {
    build: { from: 71037, to: 71210 },
    abilities: [{ name: 'Holy Shock', what: 'damage', last: [154, 166], now: [160, 172] }],
  });
  assert.equal(store.get('Player-1-ABC').game.build, 71210);
});

test('the AI is told about the check and about armory_changes', () => {
  const system = buildArmorySystem('rotation', { hasModel: true });
  assert.match(system, /- armory_changes: where the character's tooltips no longer match armory_model/);
  assert.match(system, /either way the tooltip is right/);
  assert.match(system, /The program then checks every ability against its tooltip in "armory_spells" at the character's current stats/);
  assert.match(system, /Where "armory_changes" lists an ability, take that number from its tooltip \("now"\), not from armory_model/);
  assert.doesNotMatch(buildArmorySystem('rotation', { hasModel: false }), /Where "armory_changes" lists an ability/);
  // A difference is not called a patch: it may be an error in the last model.
  assert.doesNotMatch(system.match(/- armory_changes: .*/)[0], /patch/i);
});
