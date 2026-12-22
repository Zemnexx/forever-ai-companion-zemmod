// The AI's combat model checked against the character's own tooltips: the AI
// proposes, code checks. The Armory addon reads the numbers of each ability's
// tooltip itself (Calibrate.Numbers there, sent as "parsed" on each entry of
// armory_spells) with the same reading its calibration uses, so the addon
// and the app never read a tooltip two ways; nothing here parses tooltip text.
//
// Each ability of a normalized model is found in the spellbook (by spell id,
// else by its exact name) and compared at the character's stats now
// (armory_combat): damage or healing (min/max plus each coefficient times
// the stat), a dot per tick or over its duration, a channel per tick or in
// total, cost, cast time and cooldown. Where the model and the tooltip
// disagree beyond a tooltip's rounding and it is clear which number of the
// tooltip is meant, the model takes the tooltip's: the base becomes the
// tooltip minus the coefficient times the stat now (the coefficient is kept,
// it is what the stat weights rest on), and a cost, cast time or cooldown
// becomes the tooltip's. What cannot be compared (weapon damage, an ability
// that is not in the spellbook, several numbers that could be the one) is
// left as the AI wrote it and reported with why.
//
// changesSince() runs the same check on the model kept from the last
// analysis, so the AI hears where today's tooltips no longer match it.
import { createHash } from 'node:crypto';
import { list, num, round, str } from './json.js';
import { normalizeModel } from './sim/engine.js';

const KINDS = ['damage', 'heal', 'absorb', 'other'];
const RESOURCES = ['mana', 'rage', 'energy', 'focus'];
const MAX_FX = 6;
const MAX_LISTED = 12;
const MAX_CHANGES = 10;

// A tooltip shows whole numbers, so a model within one point of it agrees;
// past 50 points, within 2%, which a coefficient that is a little off (or a
// stat read a moment apart) easily moves at high stats. Times: a tenth of a
// second, or 2% of a long cooldown.
const near = (model, game) => Math.abs(model - game) <= Math.max(1, 0.02 * Math.abs(game));
const nearTime = (model, game) => Math.abs(model - game) <= Math.max(0.1, 0.02 * Math.abs(game));
// Several numbers of the right kind in one tooltip: the closest is taken for
// a correction only when it is this close (relative) and the next one is at
// least SEPARATED times farther; otherwise which one is meant is not clear.
const CLOSE = 0.15;
const SEPARATED = 3;

const bounded = (v, lo, hi) => {
  const n = num(v);
  return n !== null && n >= lo && n <= hi ? n : null;
};
const nameKey = (name) => String(name ?? '').trim().toLowerCase();
const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);

// One spell's "parsed" as the addon sends it, read defensively: unknown
// fields dropped, numbers bounded. null when it says nothing usable.
export function readParsed(raw) {
  if (!isObj(raw)) return null;
  const fx = [];
  for (const e of list(raw.fx).slice(0, MAX_FX)) {
    if (!isObj(e)) continue;
    const lo = bounded(e.lo, 0, 1e7);
    if (lo === null) continue;
    const f = { k: KINDS.includes(e.k) ? e.k : 'other', lo, hi: bounded(e.hi, lo, 1e7) ?? lo };
    const over = bounded(e.over, 0.1, 3600);
    const every = bounded(e.every, 0.1, 600);
    if (over !== null) f.over = over;
    if (every !== null) f.every = every;
    fx.push(f);
  }
  const out = { fx };
  const cost = bounded(raw.cost, 0, 1e6);
  if (cost !== null && RESOURCES.includes(raw.res)) { out.cost = cost; out.res = raw.res; }
  const cast = bounded(raw.cast, 0, 600);
  if (cast !== null) out.cast = cast;
  const cd = bounded(raw.cd, 0, 86400);
  if (cd !== null) out.cd = cd;
  if (raw.channeled === true) out.channeled = true;
  if (raw.nextMelee === true) out.nextMelee = true;
  return fx.length || Object.keys(out).length > 1 ? out : null;
}

// The spellbook for the prompt: what the addon worked out of each tooltip
// is the program's to check with, and the AI reads the tooltip itself.
export function spellsForPrompt(spells) {
  if (!Array.isArray(spells)) return spells;
  return spells.map((s) => {
    if (!isObj(s) || !('parsed' in s)) return s;
    const { parsed, ...rest } = s;
    return rest;
  });
}

function spellIndex(spells) {
  const byId = new Map();
  const byName = new Map();
  let any = false;
  for (const s of list(spells)) {
    if (!isObj(s) || s.passive === true) continue;
    const entry = { id: num(s.id), name: str(s.name, 80), rank: str(s.rank, 40) || undefined, parsed: readParsed(s.parsed) };
    if (entry.parsed) any = true;
    if (entry.id !== null && !byId.has(entry.id)) byId.set(entry.id, entry);
    const key = nameKey(entry.name);
    if (key) {
      if (!byName.has(key)) byName.set(key, []);
      byName.get(key).push(entry);
    }
  }
  return { byId, byName, any };
}

// The spell an ability of the model is: by its spell id, else by its exact
// name when only one spell has it (a classic spellbook lists every rank
// under one name).
function spellOf(ab, index) {
  const byId = ab.spellId != null ? index.byId.get(ab.spellId) : null;
  if (byId) return { spell: byId };
  const named = index.byName.get(nameKey(ab.name)) || [];
  if (named.length === 1) return { spell: named[0] };
  return { reason: named.length > 1 ? 'rank' : 'nospell' };
}

// Whether a talent with points planned but not spent yet speaks of an
// ability: its tooltip does not have what that talent changes in it. An
// ability's own talent is not one that changes it.
function plannedFor(talents) {
  const planned = [];
  for (const tree of list(talents?.trees)) {
    for (const t of list(tree?.talents)) {
      if ((num(t?.planned) || 0) > 0) planned.push({ name: nameKey(t.name), text: str(t.desc, 1000).toLowerCase() });
    }
  }
  return (name) => {
    const key = nameKey(name);
    return !!key && planned.some((t) => t.name !== key && t.text.includes(key));
  };
}

// The character's stats now, as the simulator multiplies them.
function statsOf(combat) {
  const c = isObj(combat) ? combat : {};
  return {
    ap: bounded(c.attackPower, 0, 1e6),
    rap: bounded(c.rangedAttackPower, 0, 1e6),
    sp: bounded(c.spellPower, 0, 1e6),
    hp: bounded(c.healingPower, 0, 1e6),
    bySchool: isObj(c.spellPowerBySchool) ? c.spellPowerBySchool : {},
  };
}

// What a coefficient adds at the stats now: attack power (ranged for a
// ranged ability), spell power (the ability's school's when the game gave
// one per school; healing power for a heal). null when a stat it needs is
// not known.
function scaledBy(apCoef, spCoef, ab, heal, st) {
  const ap = ab.type === 'ranged' ? st.rap : st.ap;
  const sp = heal ? st.hp : (bounded(st.bySchool[ab.school], 0, 1e6) ?? st.sp);
  if (apCoef > 0 && ap === null) return null;
  if (spCoef > 0 && sp === null) return null;
  return (apCoef > 0 ? apCoef * ap : 0) + (spCoef > 0 ? spCoef * sp : 0);
}

const value = (lo, hi, digits = 1) => (round(lo, digits) === round(hi, digits) ? round(lo, digits) : [round(lo, digits), round(hi, digits)]);
const mid = (lo, hi) => (lo + hi) / 2;
const rel = (a, b) => Math.abs(a - b) / Math.max(1, Math.abs(b));

// Which of the candidate readings of a tooltip a part of the model is, and
// whether it agrees. Each candidate: { modelLo, modelHi, gameLo, gameHi,
// single (the model has one number for it: a dot's tick), blocked (why it
// cannot be this one) }. Returns { agree } | { pick } | { reason }.
const agrees = (c) => (c.single
  ? near(mid(c.modelLo, c.modelHi), mid(c.gameLo, c.gameHi))
  : near(c.modelLo, c.gameLo) && near(c.modelHi, c.gameHi));
function choose(candidates) {
  const usable = candidates.filter((c) => !c.blocked);
  if (!usable.length) return { reason: candidates[0]?.blocked || 'nonumber' };
  if (usable.some(agrees)) return { agree: true };
  if (usable.length === 1) return { pick: usable[0] };
  const ranked = usable.map((c) => ({ c, d: rel(mid(c.modelLo, c.modelHi), mid(c.gameLo, c.gameHi)) })).sort((a, b) => a.d - b.d);
  const [first, second] = ranked;
  if (first.d <= CLOSE && second.d >= SEPARATED * first.d) return { pick: first.c };
  return { reason: 'ambiguous' };
}

/**
 * Checks a normalized model against the tooltips, and corrects it in place.
 * game: { spells: armory_spells (with "parsed"), combat: armory_combat,
 * talents: armory_talents, for the planned points }. A cost, cast time or
 * cooldown below its tooltip's is left alone when a planned talent names the
 * ability: the tooltip will only show it once the point is spent.
 * only(ability, spell): when given, the abilities it refuses are skipped.
 * Returns null when no spell carries numbers (an older addon), else
 * { checked, of, corrected: [{ ability, id, spellId, rank, field, model,
 * game }], unchecked: [{ ability, field, reason }], matched: { [ability id]:
 * { id, rank } } }.
 */
export function checkTooltips(model, game, { only = null } = {}) {
  if (!model || !Array.isArray(model.abilities)) return null;
  const index = spellIndex(game?.spells);
  if (!index.any) return null;
  const st = statsOf(game?.combat);
  const planned = plannedFor(game?.talents);
  const resource = model.player?.resource?.type || 'none';
  const out = { checked: 0, of: 0, corrected: [], unchecked: [], matched: {} };
  for (const ab of model.abilities) {
    if (!isObj(ab)) continue;
    const found = spellOf(ab, index);
    if (found.spell && only && !only(ab, found.spell)) continue;
    out.of += 1;
    const name = str(ab.name, 60) || str(ab.id, 60);
    const unchecked = (field, reason) => {
      if (!out.unchecked.some((u) => u.ability === name && u.field === field && u.reason === reason)) out.unchecked.push({ ability: name, field, reason });
    };
    if (!found.spell) { unchecked('ability', found.reason); continue; }
    const { spell } = found;
    const tip = spell.parsed;
    if (!tip) { unchecked('ability', 'nonumber'); continue; }
    out.matched[ab.id] = { id: spell.id, rank: spell.rank };
    let compared = false;
    const corrected = (field, before, after) => {
      out.corrected.push({ ability: name, id: ab.id, spellId: spell.id ?? undefined, rank: spell.rank, field, model: before, game: after });
    };

    const sooner = (field, mine, tips) => {
      if (mine >= tips || !planned(spell.name)) return false;
      unchecked(field, 'planned');
      return true;
    };

    const heal = ab.type === 'heal' || model.kind === 'healing';
    const kinds = heal ? ['heal', 'absorb'] : ['damage'];
    const word = heal ? 'healing' : 'damage';
    const ofKind = tip.fx.filter((f) => kinds.includes(f.k));
    const channel = ab.channelTicks > 0;

    // The direct part (per tick for a channel).
    const d = ab.damage;
    if (d && (d.max > 0 || d.apCoef > 0 || d.spCoef > 0 || d.weaponPct > 0)) {
      const scaled = scaledBy(d.apCoef, d.spCoef, ab, heal, st);
      if (d.weaponPct > 0) unchecked(word, 'weapon');
      else if (!ofKind.length) unchecked(word, 'nonumber');
      else if (scaled === null) unchecked(word, 'stat');
      else {
        const lo = d.min + scaled;
        const hi = d.max + scaled;
        const candidates = [];
        for (const f of ofKind) {
          if (!channel) {
            if (f.over === undefined && f.every === undefined) candidates.push({ modelLo: lo, modelHi: hi, gameLo: f.lo, gameHi: f.hi, field: word, perTick: 1 });
            continue;
          }
          // A channel's damage lands once per tick: a tooltip states a total
          // ("over 3 sec"), an amount per tick ("every 1 sec") or does not say.
          const n = ab.channelTicks;
          if (f.over !== undefined || f.every === undefined) {
            candidates.push({ modelLo: lo * n, modelHi: hi * n, gameLo: f.lo, gameHi: f.hi, field: `${word}OverTime`, perTick: n, loose: f.over === undefined });
          }
          if (f.over === undefined) candidates.push({ modelLo: lo, modelHi: hi, gameLo: f.lo, gameHi: f.hi, field: `${word}PerTick`, perTick: 1, loose: f.every === undefined });
        }
        // A channel whose tooltip says neither: only an agreement counts.
        const loose = candidates.length > 0 && candidates.every((c) => c.loose);
        const verdict = candidates.length ? choose(candidates) : { reason: channel ? 'channel' : 'nonumber' };
        if (verdict.agree) compared = true;
        else if (loose) unchecked(word, 'pertick');
        else if (verdict.reason) unchecked(word, verdict.reason);
        else {
          const c = verdict.pick;
          const min = c.gameLo / c.perTick - scaled;
          const max = c.gameHi / c.perTick - scaled;
          if (min < -0.5) unchecked(word, 'negative');
          else {
            corrected(c.field, value(c.modelLo, c.modelHi), value(c.gameLo, c.gameHi));
            d.min = Math.max(0, min);
            d.max = Math.max(d.min, max);
            compared = true;
          }
        }
      }
    }

    // The periodic part: per tick, or in total over its duration.
    const dot = ab.dot;
    if (dot) {
      const field = `${word}OverTime`;
      const periodic = ofKind.filter((f) => f.over !== undefined || f.every !== undefined);
      const scaled = scaledBy(dot.apCoefPerTick, dot.spCoefPerTick, ab, heal, st);
      const ticks = Math.floor(dot.duration / dot.interval + 1e-9);
      if (!periodic.length) unchecked(field, 'nonumber');
      else if (scaled === null) unchecked(field, 'stat');
      else if (ticks < 1) unchecked(field, 'duration');
      else {
        const tick = dot.tickDamage + scaled;
        const candidates = periodic.map((f) => (f.over !== undefined
          ? { modelLo: tick * ticks, modelHi: tick * ticks, gameLo: f.lo, gameHi: f.hi, field, perTick: ticks, single: true, blocked: nearTime(dot.duration, f.over) ? null : 'duration' }
          : { modelLo: tick, modelHi: tick, gameLo: f.lo, gameHi: f.hi, field: `${word}PerTick`, perTick: 1, single: true, blocked: nearTime(dot.interval, f.every) ? null : 'duration' }));
        const verdict = choose(candidates);
        if (verdict.agree) compared = true;
        else if (verdict.reason) unchecked(field, verdict.reason);
        else {
          const c = verdict.pick;
          const base = mid(c.gameLo, c.gameHi) / c.perTick - scaled;
          if (base < -0.5) unchecked(field, 'negative');
          else {
            corrected(c.field, value(c.modelLo, c.modelHi), value(c.gameLo, c.gameHi));
            dot.tickDamage = Math.max(0, base);
            compared = true;
          }
        }
      }
    }

    // Cost, where the tooltip's resource is the model's (a model without a
    // resource ignores costs; a cost in percent of base mana is not compared).
    if (tip.cost !== undefined && resource !== 'none') {
      if (tip.res !== resource) unchecked('cost', 'resource');
      else {
        compared = true;
        if (!near(ab.cost, tip.cost) && !sooner('cost', ab.cost, tip.cost)) {
          corrected('cost', round(ab.cost, 1), tip.cost);
          ab.cost = tip.cost;
        }
      }
    }

    // Cast time: a channel's is its length, from a total "over N sec".
    if (tip.channeled || channel) {
      if (tip.channeled !== true || !channel) {
        if (tip.channeled || tip.cast !== undefined) unchecked('castTime', 'channel');
      } else {
        const length = ofKind.find((f) => f.over !== undefined)?.over;
        if (length !== undefined) {
          compared = true;
          if (!nearTime(ab.castTime, length)) {
            corrected('castTime', round(ab.castTime, 2), length);
            ab.castTime = length;
          }
        }
      }
    } else if (tip.cast !== undefined && !ab.nextSwing) {
      compared = true;
      if (!nearTime(ab.castTime, tip.cast) && !sooner('castTime', ab.castTime, tip.cast)) {
        corrected('castTime', round(ab.castTime, 2), tip.cast);
        ab.castTime = tip.cast;
      }
    }

    // Cooldown, where the tooltip states one (a tooltip without one is not
    // proof that there is none).
    if (tip.cd !== undefined) {
      compared = true;
      if (!nearTime(ab.cooldown, tip.cd) && !sooner('cooldown', ab.cooldown, tip.cd)) {
        corrected('cooldown', round(ab.cooldown, 1), tip.cd);
        ab.cooldown = tip.cd;
      }
    }
    if (compared) out.checked += 1;
  }
  return out;
}

// What the addon shows of a check (data.tooltipCheck): bounded lists.
export function shapeCheck(check) {
  if (!check || !check.of) return null;
  const corrected = check.corrected.slice(0, MAX_LISTED).map(({ ability, field, model, game }) => ({ ability, field, model, game }));
  const unchecked = check.unchecked.slice(0, MAX_LISTED);
  const out = { checked: check.checked, of: check.of, corrected, unchecked };
  const more = check.corrected.length - corrected.length + check.unchecked.length - unchecked.length;
  if (more > 0) out.more = more;
  return out;
}

// The game client the request came from: the Armory's own section, else
// the main addon's.
export function clientOf(ctx) {
  const c = isObj(ctx?.armory_client) ? ctx.armory_client : isObj(ctx?.client) ? ctx.client : {};
  const build = num(c.build) ?? (str(c.build, 20) || null);
  return { build, version: str(c.version, 20) || null };
}

// A short fingerprint of the talents taken (id and rank of each), to tell
// whether two analyses were made with the same ones. Points planned but not
// spent are marked: spending them changes tooltips by itself.
export function talentsKey(armoryTalents) {
  const taken = [];
  for (const tree of list(armoryTalents?.trees)) {
    for (const t of list(tree?.talents)) {
      const rank = num(t?.rank);
      if (t?.id != null && rank > 0) taken.push(`${t.id}:${rank}${num(t.planned) > 0 ? `+${num(t.planned)}` : ''}`);
    }
  }
  if (!taken.length) return null;
  return createHash('sha1').update(taken.sort().join(',')).digest('hex').slice(0, 16);
}

// What is kept with a model (store.js) to tell later what changed: the
// client's build, the talents and the spell (id and rank) each ability of
// the model was checked against.
export function gameRecord(ctx, check) {
  const { build, version } = clientOf(ctx);
  const spells = {};
  for (const [id, s] of Object.entries(check?.matched || {})) spells[id] = { id: s.id ?? null, rank: s.rank ?? null };
  return { build, version, talents: talentsKey(ctx?.armory_talents), spells };
}

/**
 * What no longer matches since the last analysis (kept: what the store kept,
 * with "game" from gameRecord): the client's build when it changed, and the
 * abilities whose tooltip today disagrees with the kept model at today's
 * stats, for the abilities checked then against the same spell id and rank,
 * and only when the talents are the same as then (other talents change
 * tooltips by themselves). Returns { build: { from, to, fromVersion,
 * toVersion }, abilities: [{ name, spellId, rank, what, last, now }] }, either
 * part only when there is one, or null.
 */
export function changesSince(kept, ctx) {
  const rec = isObj(kept?.game) ? kept.game : null;
  if (!rec) return null;
  const out = {};
  const now = clientOf(ctx);
  const then = { build: num(rec.build) ?? (str(rec.build, 20) || null), version: str(rec.version, 20) || null };
  if (then.build !== null && now.build !== null && String(then.build) !== String(now.build)) {
    out.build = { from: then.build, to: now.build };
    if (then.version) out.build.fromVersion = then.version;
    if (now.version) out.build.toVersion = now.version;
  }
  const same = rec.talents && rec.talents === talentsKey(ctx?.armory_talents);
  if (same && isObj(rec.spells) && isObj(kept.model)) {
    let model = null;
    try {
      model = normalizeModel(JSON.parse(JSON.stringify(kept.model))).model;
    } catch {
      model = null;
    }
    const check = model ? checkTooltips(model, { spells: ctx?.armory_spells, combat: ctx?.armory_combat, talents: ctx?.armory_talents }, {
      only: (ab, spell) => {
        const was = rec.spells[ab.id];
        return isObj(was) && num(was.id) === spell.id && String(was.rank ?? '') === String(spell.rank ?? '');
      },
    }) : null;
    const abilities = list(check?.corrected).slice(0, MAX_CHANGES).map((c) => ({
      name: c.ability, spellId: c.spellId, rank: c.rank, what: c.field, last: c.model, now: c.game,
    }));
    if (abilities.length) out.abilities = abilities;
  }
  return Object.keys(out).length ? out : null;
}

// The changes as the addon shows them (data.changes).
export function shapeChanges(changes) {
  if (!changes) return null;
  const out = {};
  if (changes.build) out.build = { from: changes.build.from, to: changes.build.to };
  if (changes.abilities?.length) out.abilities = changes.abilities.map(({ name, what, last, now }) => ({ name, what, last, now }));
  return Object.keys(out).length ? out : null;
}
