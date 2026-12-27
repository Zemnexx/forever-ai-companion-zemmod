// What an item's effect is worth: the effects the item score leaves out (a
// weapon's "Chance on hit:", an "Equip: ... chance ..." proc, a passive that
// is no plain stat). With a gear plan the AI writes each one as a patch to
// the character's kept combat model, the simulator measures the model with
// and without it on the same random numbers, and the gain is put in the unit
// of the plan's weights, so the addon can add it to an item's score. The same
// way it measures what spell damage of a single school is worth.
import { list, num, round, str, strings, text } from './json.js';
import { nameKey, sameName, validId } from './item-ids.js';
import { applyIdea } from './discover.js';
import { baselineOf } from './rotation.js';
import { gainMeter, RULES } from './sim/engine.js';

export const MAX_EFFECTS = 12;
const MAX_LINES = 4;
const MAX_ABILITIES = 40;
// One item's effect is never worth more than this share of what the character
// does: above it, the AI's proc rate or numbers are wrong.
const MAX_SHARE = 0.2;
// The rotation's own number of fights (300 unless the settings say otherwise)
// is quick enough for every item; a much higher setting is not followed here,
// so that a gear plan is not kept waiting.
const MAX_ITERATIONS = 1000;

// The kept weights' stats that can be the unit, in the order they are tried
// after the reference stat, and their names in a plan's weights.
const UNITS = [
  ['attackPower', ['ATTACK_POWER']],
  ['rangedAttackPower', ['RANGED_ATTACK_POWER']],
  ['spellPower', ['SPELL_POWER', 'SPELL_DAMAGE_DONE']],
  ['healingPower', ['SPELL_HEALING_DONE', 'SPELL_POWER']],
  ['strength', ['STRENGTH']],
  ['agility', ['AGILITY']],
  ['intellect', ['INTELLECT']],
];

// The items the addon asks about (armory_effect_items), checked and bounded
// like any input: worn ones and auction finds, with the lines of their
// tooltips that the score leaves out.
export function effectItems(raw) {
  const out = [];
  for (const it of list(raw)) {
    const itemId = validId(it?.itemId);
    const name = str(it?.name, 80);
    const lines = strings(it?.lines, { max: MAX_LINES, len: 200 });
    if (!itemId || !name || !lines.length || out.some((x) => x.itemId === itemId)) continue;
    out.push({ itemId, name, slot: str(it.slot, 20) || undefined, worn: it.worn === true || undefined, lines });
    if (out.length >= MAX_EFFECTS) break;
  }
  return out.length ? out : undefined;
}

// Whether a kept analysis has anything to put an effect's gain in a unit with.
export function hasUnits(kept) {
  return UNITS.some(([stat]) => num(kept?.weights?.perPoint?.[stat]) > 0);
}

// The kept model's abilities, for the AI to name in a proc or a modifier.
export function modelAbilities(kept) {
  return list(kept?.model?.abilities).slice(0, MAX_ABILITIES).map((a) => ({ id: a?.id, name: a?.name }));
}

// Score units per point of the metric: what the plan's weight gives for one
// point of a stat, over what the simulation measured for it. Null when no
// stat has both.
export function unitOf(measured, weights) {
  const order = [...UNITS].sort((a, b) => (b[0] === measured?.reference) - (a[0] === measured?.reference));
  for (const [stat, keys] of order) {
    const perPoint = num(measured?.perPoint?.[stat]);
    const key = keys.find((k) => weights?.[k] > 0);
    if (perPoint > 0 && key) return weights[key] / perPoint;
  }
  return null;
}

// The AI's effects that belong to an item sent with the request or to one of
// the plan's picks: [{ raw, target }], one per item. Done before the picks'
// ids are checked and filled in (item-ids.js changes them in place), so an
// effect found by the id or name its pick had then ends with the final id.
export function matchEffects(raw, plan, items) {
  const picks = plan.slots.flatMap((s) => s.picks);
  const out = [];
  for (const entry of list(raw)) {
    if (!entry || typeof entry !== 'object') continue;
    const id = validId(entry.itemId);
    const target = (id && (list(items).find((it) => it.itemId === id) || picks.find((p) => p.itemId === id)))
      || picks.find((p) => (!id || !p.itemId) && sameName(p.name, entry.name));
    if (target && !out.some((x) => x.target === target)) out.push({ raw: entry, target });
  }
  return out;
}

const objects = (v) => list(v).filter((x) => x && typeof x === 'object' && !Array.isArray(x));

// The parts of an effect's patch that are used, as new objects, every id it
// defines starting with the item's own prefix so that none can replace or be
// taken for something of the model. What it names of its own buffs follows;
// any other reference is to the model. Null when nothing is left, or when a
// buff in it could never be up (which would measure as worth nothing).
export function ownPatch(sim, itemId) {
  if (!sim || typeof sim !== 'object' || Array.isArray(sim)) return null;
  const prefix = `item${itemId}_`;
  const named = (entries, kind) => {
    const used = new Set();
    return objects(entries).map((x, i) => {
      const base = prefix + (str(x.id, 60) || nameKey(x.name).slice(0, 60) || `${kind}${i + 1}`);
      let id = base;
      for (let n = 2; used.has(id); n++) id = `${base}_${n}`;
      used.add(id);
      return { from: x, to: { ...x, id } };
    });
  };
  const buffs = named(sim.buffs, 'buff');
  const same = (a, b) => str(a, 80) !== '' && str(a, 80).toLowerCase() === str(b, 80).toLowerCase();
  const ownBuff = (ref) => (buffs.find((b) => same(b.from.id, ref)) || buffs.find((b) => same(b.from.name, ref)))?.to.id;
  const procs = named(sim.procs, 'proc').map(({ to: p }) => {
    const chance = num(p.chance);
    // 5 for 5%: read as the simulator reads it, which would call it a problem.
    if (chance > 1 && chance <= 100) p.chance = chance / 100;
    const own = p.effect && typeof p.effect === 'object' ? ownBuff(p.effect.buff) : null;
    return own ? { ...p, effect: { ...p.effect, buff: own } } : p;
  });
  const patch = { procs, buffs: buffs.map((b) => b.to), modifiers: objects(sim.modifiers) };
  if (patch.buffs.some((b) => !b.initial && !procs.some((p) => p.effect?.buff === b.id))) return null;
  const stats = Object.entries(sim.stats && typeof sim.stats === 'object' && !Array.isArray(sim.stats) ? sim.stats : {}).filter(([, v]) => num(v));
  if (stats.length) patch.stats = Object.fromEntries(stats);
  return procs.length || buffs.length || patch.modifiers.length || stats.length ? patch : null;
}

// The kept model ready to be measured against (its own run is done once), or
// null when it cannot run.
export function keptMeter(kept, { iterations = 300, seed = 1 } = {}) {
  return gainMeter(baselineOf(kept), { iterations: Math.min(iterations, MAX_ITERATIONS), seed, metric: kept.metric ?? kept.weights?.metric });
}

// Spell damage of one school ("Increases damage done by Holy spells and
// effects by up to 41"), under the names the addon reads such lines as.
const SCHOOL_KEYS = {
  holy: 'HOLY_SPELL_DAMAGE', fire: 'FIRE_SPELL_DAMAGE', frost: 'FROST_SPELL_DAMAGE',
  shadow: 'SHADOW_SPELL_DAMAGE', nature: 'NATURE_SPELL_DAMAGE', arcane: 'ARCANE_SPELL_DAMAGE',
};

// The schools of the model's damage that grows with spell power. None for a
// healer's model: there everything counts as healing, which this never raises.
function damageSchools(model) {
  if (model.kind === 'healing') return [];
  const from = [
    ...model.abilities.filter((a) => a.type !== 'heal' && (a.damage?.spCoef > 0 || a.dot?.spCoefPerTick > 0)).map((a) => a.school),
    ...model.procs.filter((p) => p.effect.damage?.spCoef > 0).map((p) => p.effect.damage.school),
  ];
  return Object.keys(SCHOOL_KEYS).filter((s) => from.includes(s));
}

/**
 * The plan's weights with one point of spell damage of each school as the
 * kept model measures it (new object). The AI's own numbers for these keys
 * are replaced; a school the model gains nothing from has none. Unchanged
 * when nothing can be measured.
 */
export function withSchoolWeights(weights, { kept, meter }) {
  const unit = unitOf(kept.weights, weights);
  if (!unit || !meter) return weights;
  const out = { ...weights };
  for (const key of Object.values(SCHOOL_KEYS)) delete out[key];
  const all = [weights.SPELL_POWER, weights.SPELL_DAMAGE_DONE].find((w) => w > 0);
  const delta = RULES.WEIGHT_DELTA.spellPower;
  for (const school of damageSchools(meter.model)) {
    const gain = meter.gainOf(applyIdea(meter.model, { modifiers: [{ stat: 'spellPower', value: delta, school }] }));
    // One school is a part of all spell damage, so never worth more than it:
    // where the plan's weight for that is lower than what was measured, or the
    // dice differ from the kept analysis's, the plan's weight is the limit.
    const value = round(Math.min((gain / delta) * unit, all ?? Infinity), 3);
    if (value > 0) out[SCHOOL_KEYS[school]] = value;
  }
  return out;
}

/**
 * Measures matched effects (matchEffects) against the kept model.
 * meter: keptMeter() of it, when there is one already.
 * Returns { effects } for the addon, or { effects: [], off: "noUnit" } when
 * the plan's weights share no stat with the measured ones.
 */
export function measureEffects(matched, { kept, weights, meter, iterations, log = () => {} }) {
  const unit = unitOf(kept.weights, weights);
  if (!unit) return { effects: [], off: 'noUnit' };
  const effects = [];
  const seen = new Set();
  let refused = 0;
  for (const { raw, target } of matched) {
    const itemId = target.itemId;
    // A pick that ended up without an id has nothing to carry its effect.
    if (!itemId || seen.has(itemId)) continue;
    if (seen.size >= MAX_EFFECTS) break;
    seen.add(itemId);
    if (meter === undefined) meter = keptMeter(kept, { iterations });
    const patch = ownPatch(raw.sim, itemId);
    const known = patch && meter && Object.keys(patch.stats || {}).every((k) => Object.hasOwn(meter.model.player.stats, k));
    const gain = known ? meter.gainOf(applyIdea(meter.model, patch)) : null;
    if (gain === null || gain > MAX_SHARE * meter.base) { refused++; continue; }
    const effect = {
      itemId, name: str(target.name, 80),
      // "|| 0": never -0.
      value: round(Math.max(0, gain * unit), 1), gain: round(gain, 1) || 0, pct: round((100 * gain) / meter.base, 1) || 0,
    };
    const left = text(raw.left, 200);
    if (left) Object.assign(effect, { partial: true, left });
    const assumed = text(raw.assumed, 200);
    if (assumed) effect.assumed = assumed;
    effects.push(effect);
  }
  if (seen.size) log(`Item effects: ${effects.length} measured, ${refused} not (the model could not run them, or the gain was too big to be true).`);
  return { effects };
}

// The effects are the part of a gear plan that can go: when the answer is
// too big for the game's mailbox, the last ones are dropped until it fits.
export function fitEffects(data, maxBytes) {
  while (data.effects?.length && JSON.stringify(data).length > maxBytes) data.effects.pop();
  if (data.effects && !data.effects.length) delete data.effects;
}
