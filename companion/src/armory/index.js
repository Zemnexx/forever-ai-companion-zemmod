// The Armory plugin: the app's side of the Forever AI Companion Armory addon
// (character builds: talents, gear, rotation, interactions). The addon sends
// typed requests through the main addon (Plugins.lua there, plugins.js here)
// with the character's talents, spells and gear as read from the game; each
// kind of request is answered with data the addon shows in its own window.
//
//   talents   the AI proposes a build order; talents.js replays it under the
//             game's rules so only legal points reach the player.
//   gear      the AI researches upgrades and where they come from; item-ids.js
//             checks their ids with Wowhead and looks up missing ones, and
//             the addon checks every id against the game. With a combat
//             model of the same build kept, the AI also writes item effects
//             (procs) as changes to it, and effects.js measures their worth.
//   rotation  the AI writes a combat model; tooltips.js checks it against
//             the character's tooltips and corrects what disagrees, and
//             sim/engine.js simulates the candidate rotations and measures
//             stat weights. What the addon measured of how abilities scale
//             (scaling.js) goes to the AI, and the model is compared with it
//             afterwards. Where today's tooltips no longer match the last
//             analysis's model, the AI is told that too.
//   discover  the AI looks for strong interactions; ideas with a model patch
//             are measured against the stored baseline.
//
// The AI is the one chosen in the app (same provider, model and keys as the
// chat), asked with more effort and a longer timeout (config "armory").
import { ask, canSearch } from '../providers.js';
import { DEFAULTS } from '../config.js';
import { err, t } from '../i18n.js';
import { playerLang } from '../prompt.js';
import { buildArmoryMessage, buildArmorySystem, repairMessage } from './prompts.js';
import { extractJson, list, num, opensUnclosed, str } from './json.js';
import { shapeBuild, takenTalents, talentIndex, validateOrder } from './talents.js';
import { armorName, auctionFinds, equippable, leftOut, markLighter, questGear, questRewards, shapeGear } from './gear.js';
import { baselineOf, currentKept, fitRotation, keepFromRun, runModel, shapeRotation } from './rotation.js';
import { effectItems, fitEffects, hasUnits, keptMeter, matchEffects, measureEffects, modelAbilities, withSchoolWeights } from './effects.js';
import { shapeIdeas } from './discover.js';
import { accountTalents, aurasForPrompt, talentNames } from './accounting.js';
import { fillIds } from './item-ids.js';
import { compareScaling, shapeScaling } from './scaling.js';
import { changesSince, gameRecord, shapeChanges, spellsForPrompt } from './tooltips.js';
import { openArmoryStore } from './store.js';
import { sampleResult } from './sample.js';

export const KINDS = ['talents', 'gear', 'rotation', 'discover'];
const PET_CLASSES = ['HUNTER', 'WARLOCK'];
const MAX_DATA_BYTES = 60000; // what one answer may weigh in the game's mailbox

// How thorough an analysis is asked to be (the app's window offers these).
export const ARMORY_EFFORTS = ['low', 'medium', 'high'];

// The model chosen for the Armory with the current AI option, or null for
// the chat's own model.
export function armoryModel(cfg) {
  const model = cfg.armory?.models?.[cfg.preset || cfg.provider];
  return typeof model === 'string' && model.trim() ? model.trim() : null;
}

// The change to the saved settings for what the app's window sent: how
// thorough, and the model for the current AI option (empty = the chat's).
// Kept per AI option, so changing the AI never leaves a model it doesn't have.
export function armoryPatch(cfg, { effort, model } = {}) {
  const patch = {};
  if (effort !== undefined) {
    if (!ARMORY_EFFORTS.includes(effort)) throw err('unknownOption');
    patch.effort = effort;
  }
  if (model !== undefined) {
    const name = String(model ?? '').trim();
    if (name && !/^[\w.:/-]{1,80}$/.test(name)) throw err('unknownOption');
    patch.models = { [cfg.preset || cfg.provider]: name || null };
  }
  return { armory: patch };
}

// The chosen AI with the Armory's own effort, model, answer size and patience.
// The answer size reaches the Claude API and Claude Code; the OpenAI-compatible
// option sends no limit, so its server's own (the model's) applies.
export function armoryConfig(cfg) {
  const a = cfg.armory || {};
  const effort = a.effort || 'high';
  const model = armoryModel(cfg);
  const maxTokens = a.maxTokens || DEFAULTS.armory.maxTokens;
  const withModel = (section) => (model ? { ...section, model } : section);
  return {
    ...cfg,
    timeoutMs: a.timeoutMs || 600000,
    anthropic: { ...withModel(cfg.anthropic), effort, maxTokens },
    claudeCode: { ...withModel(cfg.claudeCode), effort, maxTokens },
    codex: { ...withModel(cfg.codex), effort },
    openai: withModel(cfg.openai),
  };
}

// The same AI for a gear plan's item id lookup (item-ids.js): a short,
// bounded task, so the lowest effort, a small answer and little patience.
export function lookupConfig(cfg) {
  const base = armoryConfig(cfg);
  const effort = ARMORY_EFFORTS[0];
  return {
    ...base,
    timeoutMs: 120000,
    anthropic: { ...base.anthropic, effort, maxTokens: 4000 },
    claudeCode: { ...base.claudeCode, effort, maxTokens: 4000 },
    codex: { ...base.codex, effort },
  };
}

const sum = (a, b) => (a && b ? { input: a.input + b.input, cached: a.cached + b.cached, output: a.output + b.output } : a || b || null);

// Sections of the character data each kind of request shows the AI.
const pick = (ctx, keys) => {
  const out = {};
  for (const k of keys) if (ctx[k] !== undefined && ctx[k] !== null) out[k] = ctx[k];
  return out;
};
const BASE = ['character', 'specialization', 'stats', 'skills'];

function profileOf(req, kind) {
  const input = req.ext?.input && typeof req.ext.input === 'object' ? req.ext.input : {};
  const goal = str(input.goal, 20).toLowerCase();
  const role = str(input.role, 20).toLowerCase();
  return {
    spec: str(input.spec, 80) || undefined,
    goal: ['leveling', 'dungeons', 'raids', 'pvp', 'solo'].includes(goal) ? goal : 'leveling',
    role: ['dps', 'tank', 'healer'].includes(role) ? role : 'dps',
    notes: str(input.notes, 400) || undefined,
    // Rotations only: the player ticked fighting several enemies at once.
    aoe: (kind === 'rotation' && input.aoe === true) || undefined,
    // Gear plans only: dungeons, raids or questing the player left out.
    without: leftOut(input.without).length ? leftOut(input.without) : undefined,
    // Gear plans only: the heaviest armor type the character can wear now.
    armor: (kind === 'gear' && armorName(input.armor)) || undefined,
  };
}

// A reply the output limit cut off: the provider said so, or it opened an
// object and never closed it. Asking for a correction would not help, since
// the corrected answer would be just as long.
const cutOff = (reply, raw) => reply.truncated || (!raw && opensUnclosed(reply.text));

// One line for the app's log about an answer that could not be used, enough
// to tell a cut-off answer from one that was not JSON. Only its end is shown:
// a reply can hold the player's character data.
const TAIL = 120;
function noteUnusable(log, kind, reply) {
  const tail = reply.text.replace(/[\r\n]+/g, ' ').slice(-TAIL);
  const output = reply.output ?? 'unknown';
  log(`Armory ${kind}: answer not used. ${reply.text.length} characters, cut off by the provider: ${reply.truncated ? 'yes' : 'no'}, output tokens: ${output}, ends with: ${tail}`);
}

// One request's conversation with the AI: asks, reads the JSON, and asks once
// more with what was wrong when `check` says the answer can't be used. A
// first answer that was cut off is asked for again from the start, shorter.
// check(raw) -> { result, score, retry: [problems] | null, fatal: message
// key }. Returns the verdict of the answer that was kept.
// ai(system, messages) -> { text, truncated, output }.
async function converse(ai, system, data, check, { kind = 'request', log = () => {} } = {}) {
  const messages = [{ role: 'user', content: buildArmoryMessage(data) }];
  let reply = await ai(system, messages);
  let raw = extractJson(reply.text);
  if (cutOff(reply, raw)) {
    noteUnusable(log, kind, reply);
    // Without the cut-off text, which would only make the conversation longer.
    reply = await ai(system, [{ role: 'user', content: buildArmoryMessage(data, { cutOff: kind }) }]);
    raw = extractJson(reply.text);
    const verdict = raw && !reply.truncated ? check(raw) : null;
    if (!verdict?.result) {
      noteUnusable(log, kind, reply);
      throw err(verdict?.fatal || (cutOff(reply, raw) ? 'armoryCutOff' : 'armoryNoJson'));
    }
    return verdict;
  }
  let verdict = raw ? check(raw) : { retry: [t('armoryNoJson')] };
  if (!verdict.result) noteUnusable(log, kind, reply);
  if (verdict.retry?.length) {
    reply = await ai(system, [...messages, { role: 'assistant', content: String(reply.text || '(empty)') },
      { role: 'user', content: repairMessage(verdict.retry) }]);
    const second = reply.truncated ? null : extractJson(reply.text);
    const again = second ? check(second) : null;
    // The second answer wins unless it is worse than the first.
    if (second && (!verdict.result || (again.result && (again.score ?? 0) >= (verdict.score ?? 0)))) { raw = second; verdict = again; }
    if (!again?.result) noteUnusable(log, kind, reply);
    if (!verdict.result && !verdict.fatal && cutOff(reply, second)) throw err('armoryCutOff');
  }
  if (!raw || !verdict.result) throw err(verdict.fatal || 'armoryNoJson');
  return verdict;
}

// Targets the player asked for: a model written for one enemy when the
// player ticked several at once is simulated against AOE_TARGETS all the same.
const AOE_TARGETS = 3;
function withTargets(model, profile) {
  if (!profile.aoe || !model || typeof model !== 'object' || (num(model.fight?.targets) || 1) >= 2) return model;
  return { ...model, fight: { ...(model.fight && typeof model.fight === 'object' ? model.fight : {}), targets: AOE_TARGETS } };
}

// Whether what is kept was made for the same specialization and role as this
// request. An entry kept before the role was recorded takes it from its metric.
function forBuild(kept, profile) {
  if (!kept) return false;
  const role = kept.role || (kept.metric === 'tps' ? 'tank' : kept.metric === 'hps' ? 'healer' : 'dps');
  return kept.spec === profile.spec && role === profile.role;
}

// The last rotation analysis of this character, when it was for the same
// build as this request: the AI builds on it, so that two analyses of an
// unchanged character stay comparable.
function lastAnalysis(kept, profile) {
  return kept?.model && typeof kept.model === 'object' && forBuild(kept, profile) ? kept : null;
}

const handlers = {
  async talents({ ctx, profile, system, ai, log }) {
    const index = talentIndex(ctx.armory_talents);
    const data = { request: profile, ...pick(ctx, [...BASE, 'gear', 'armory_talents']) };
    return (await converse(ai, system('talents'), data, (raw) => {
      const checked = validateOrder(index, raw.order);
      const missing = index.pointsAtCap - checked.order.length;
      // A few misplaced points are dropped; a build with holes is sent back.
      const result = checked.order.length ? shapeBuild(index, raw, checked) : null;
      return { result, score: checked.order.length, retry: missing > 2 || !result ? checked.problems : null };
    }, { kind: 'talents', log })).result;
  },

  async gear({ ctx, profile, system, ai, kept, ids, iterations, log }) {
    // The Armory's own auction house searches: items on sale now, already scored.
    const finds = auctionFinds(ctx.armory_auction_finds);
    // Measured by a simulation of this build only: another specialization's
    // or role's numbers would rank the items for that one.
    const weights = (forBuild(kept, profile) && kept.weights) || undefined;
    // Item effects are measured on the last analysis's model of this build:
    // without one the AI is not asked about them.
    const items = effectItems(ctx.armory_effect_items);
    const last = lastAnalysis(kept, profile);
    const measuring = !!last && hasUnits(last);
    const data = {
      request: profile,
      ...pick(ctx, [...BASE, 'gear', 'emptySlots', 'professions', 'reputations', 'lockouts', 'auctionPrices', 'armory_seen']),
      inventory: equippable(ctx.inventory),
      bank: ctx.bank?.items ? { seenAt: ctx.bank.seenAt, items: equippable(ctx.bank.items) } : undefined,
      talents: takenTalents(ctx.armory_talents) || undefined,
      quest_rewards: profile.without?.includes('quest') ? undefined : questGear(ctx.quests),
      armory_weights: weights,
      armory_auction_finds: finds,
      armory_effect_items: measuring ? items : undefined,
      armory_model_abilities: measuring ? modelAbilities(last) : undefined,
    };
    const { result: plan, effects } = await converse(ai, system('gear', { hasModel: measuring }), data, (raw) => {
      const result = shapeGear(raw, { without: profile.without, finds });
      const picks = result.slots.reduce((n, s) => n + s.picks.length, 0);
      return { result: picks || result.summary ? result : null, score: picks, effects: raw.effects, retry: picks ? null : ['"slots" has no usable picks'] };
    }, { kind: 'gear', log });
    const matched = measuring ? matchEffects(effects, plan, items) : [];
    // Ids checked and filled in afterwards; whatever goes wrong there, the plan stands.
    try {
      await ids(plan);
    } catch {
      // Picks keep whatever ids they had.
    }
    // With the ids in: the game's own type of an item it described counts first.
    markLighter(plan, { armor: profile.armor, items: [ctx.gear, ctx.inventory, ctx.bank?.items, ctx.armory_seen, questRewards(ctx.quests)].flatMap(list) });
    // No simulation of this build: the tab says the weights are the AI's own.
    if (!weights) plan.unmeasured = true;
    // What the simulation said about weapon speed, which no weight carries.
    if (weights?.speed) plan.speed = weights.speed;
    const meter = measuring ? keptMeter(last, { iterations }) : null;
    // Spell damage of a single school: measured too, never the AI's number.
    if (measuring) plan.weights = withSchoolWeights(plan.weights, { kept: last, meter });
    const measured = measuring ? measureEffects(matched, { kept: last, weights: plan.weights, meter, log }) : { effects: [], off: last ? 'noUnit' : 'noModel' };
    if (measured.effects.length) plan.effects = measured.effects;
    if (items && measured.off) plan.effectsOff = measured.off;
    return plan;
  },

  async rotation({ ctx, profile, system, ai, store, charKey, kept, iterations, log }) {
    const scaling = shapeScaling(ctx.armory_scaling);
    const last = lastAnalysis(kept, profile);
    // Where today's tooltips no longer match the last model, and whether the
    // game client changed since: the AI takes those numbers from the tooltips.
    const changes = last ? changesSince(last, ctx) : null;
    const data = {
      request: profile,
      ...pick(ctx, [...BASE, 'armory_combat', 'armory_spells', 'gear', 'buffs', 'pet']),
      armory_spells: spellsForPrompt(ctx.armory_spells),
      armory_auras: aurasForPrompt(ctx.armory_auras) || undefined,
      armory_talents: takenTalents(ctx.armory_talents) || undefined,
      armory_scaling: scaling || undefined,
      armory_model: last?.model || undefined,
      armory_changes: changes || undefined,
    };
    // The talents the character has: the answer has to account for each one.
    const talents = talentNames(ctx.armory_talents);
    const shape = { spells: ctx.armory_spells, auras: list(ctx.armory_auras), talents, character: ctx.character };
    // The tooltips' numbers the model is checked and corrected against.
    const tooltips = { spells: ctx.armory_spells, combat: ctx.armory_combat, talents: ctx.armory_talents };
    // A tank's rotations are ranked by threat, and survival is estimated with
    // the defensive numbers the game gave (never the AI's).
    const tank = profile.role === 'tank';
    const verdict = await converse(ai, system('rotation', { hasModel: !!last }), data, (raw) => {
      const run = runModel(withTargets(raw.model, profile), { iterations, tank, defense: tank ? ctx.armory_combat : null, goal: profile.goal, kept: last, tooltips });
      if (run.fatal) return { result: null, retry: run.problems.length ? run.problems : ['"model" is missing or empty'], fatal: 'armoryNoModel' };
      const result = shapeRotation(raw, run, shape);
      const shownChanges = shapeChanges(changes);
      if (shownChanges) result.changes = shownChanges;
      // The model's scaling next to what was measured (only reported, not changed).
      const compared = scaling ? compareScaling(run.model, scaling) : null;
      if (compared) result.scaling = compared;
      // Simulated, but with parts the simulator had to drop, or with talents
      // the model does not account for: worth one correction (the model's
      // own smaller problems ride along). Either way the answer can be used.
      const accounted = accountTalents(raw.talents, run.model, talents);
      const retry = run.problems.length >= 3 || accounted.problems.length ? [...accounted.problems, ...run.problems] : null;
      return {
        // Kept with the model: the build, talents and spells it was checked against.
        result, keep: { ...keepFromRun(run, { rawModel: raw.model }), game: gameRecord(ctx, run.tooltips) },
        score: 1000 - run.problems.length - accounted.missing.length,
        retry,
      };
    }, { kind: 'rotation', log });
    // Kept on this PC for the gear plan (measured weights), for testing ideas
    // and for the next rotation analysis of the same build.
    if (verdict.keep) store.set(charKey, { ...verdict.keep, spec: profile.spec, goal: profile.goal, role: profile.role });
    // Pets are not simulated yet (later work): a class that fights with one is told.
    if (PET_CLASSES.includes(ctx.character?.classToken)) {
      verdict.result.assumptions = [t('armoryNoPets'), ...verdict.result.assumptions].slice(0, 6);
    }
    return verdict.result;
  },

  async discover({ ctx, profile, system, ai, kept, iterations, log }) {
    const base = baselineOf(kept);
    const data = {
      request: profile,
      ...pick(ctx, [...BASE, 'armory_combat', 'armory_talents', 'armory_spells', 'gear', 'buffs', 'pet', 'armory_seen']),
      armory_spells: spellsForPrompt(ctx.armory_spells),
      inventory: equippable(ctx.inventory),
      bank: ctx.bank?.items ? { seenAt: ctx.bank.seenAt, items: equippable(ctx.bank.items) } : undefined,
      armory_model: base || undefined,
      armory_weights: kept?.weights || undefined,
      armory_scaling: shapeScaling(ctx.armory_scaling) || undefined,
    };
    return (await converse(ai, system('discover', { hasModel: !!base }), data, (raw) => {
      const result = shapeIdeas(raw, base, { iterations, metric: kept?.metric });
      return { result: result.ideas.length || result.summary ? result : null, score: result.ideas.length };
    }, { kind: 'discover', log })).result;
  },
};

// A line for the app's log and list of questions.
function summarize(kind, data) {
  if (kind === 'talents') return `${data.name || 'Talent build'} (${data.spec}). ${data.summary}`;
  if (kind === 'rotation') {
    const best = data.rotations[0];
    return `${best ? `${best.name}: ${best.value} ${data.metric}. ` : ''}${data.summary}`;
  }
  if (kind === 'discover') return `${data.ideas.length} idea${data.ideas.length === 1 ? '' : 's'}. ${data.summary}`;
  return data.summary || kind;
}

// The key the Armory keeps a profile's data under (store.js): the
// character's key, plus the profile's suffix the addon sends ("#2" for the
// secondary talent spec; nothing for the profile that had the character's
// data first). A suffix that is not "#" and one digit is ignored, so an
// older addon, which sends none, keeps its one key.
const MAX_KEY = 80;
export function storeKey(req) {
  const suffix = req?.ext?.input?.keySuffix;
  const extra = typeof suffix === 'string' && /^#\d$/.test(suffix) ? suffix : '';
  const base = str(req?.charKey, MAX_KEY - extra.length);
  return base ? base + extra : '';
}

// store: what is kept per character profile (store.js); tests pass their own, and
// a fetch and a clock for the item id checks.
export function createArmory({ store = null, askImpl = ask, fetchImpl = globalThis.fetch, now = Date.now } = {}) {
  let opened = store;
  return {
    name: 'armory',
    // req: the addon's request (req.ext = { name, kind, input }, req.context
    // with the character's sections). env: { cfg, log, lang, guides, knowledge }.
    // Returns { text, data, model, usage }.
    async handle(req, { cfg, log = () => {}, guides = null, knowledge = '' } = {}) {
      const started = now();
      const kind = str(req.ext?.kind, 40);
      if (!KINDS.includes(kind)) throw err('armoryUnknownKind', { kind });
      opened = opened || openArmoryStore();
      const ctx = req.context && typeof req.context === 'object' ? req.context : {};
      const profile = profileOf(req, kind);
      // What this profile keeps (the model, the weights, the baseline) is
      // under its own key; the context cache stays on the character's.
      const charKey = storeKey(req);
      // Kept by an older version, read as this one reads it.
      const kept = currentKept(opened.get(charKey));
      const iterations = Math.min(Math.max(num(cfg.armory?.iterations) || 300, 50), 2000);

      // What every answer needs from the game, test mode included.
      if (kind === 'talents' && !talentIndex(ctx.armory_talents).byId.size) throw err('armoryNoTalents');
      if (kind === 'rotation' && !list(ctx.armory_spells).length) throw err('armoryNoSpells');

      // Test mode: no AI, a result made from the character's own data.
      if (cfg.provider === 'echo') {
        const data = sampleResult(kind, { ctx, profile, iterations });
        return { text: `${t('armoryTestMode')} ${summarize(kind, data)}`, data, model: 'echo' };
      }

      const aiCfg = armoryConfig(cfg);
      const searching = canSearch(aiCfg);
      let usage = null;
      let model = null;
      const ai = async (system, messages) => {
        const out = await askImpl(aiCfg, system, messages, req);
        usage = sum(usage, out.usage || null);
        model = out.model || model;
        // What converse needs to tell an answer cut off by the output limit.
        return { text: String(out.text ?? ''), truncated: out.truncated === true, output: out.usage?.output ?? null };
      };
      // The id lookup counts toward the request's tokens, not its model line.
      const idCfg = lookupConfig(cfg);
      const lookup = async (system, messages) => {
        const out = await askImpl(idCfg, system, messages, req);
        usage = sum(usage, out.usage || null);
        return out.text;
      };
      const ids = (plan) => fillIds(plan, {
        ctx, lookup, canLookUp: searching, english: playerLang({ lang: req.lang, client: ctx.client }) === 'en',
        fetchImpl, elapsed: () => now() - started, log,
      });
      const guide = guides?.current?.() || undefined;
      const topics = guides?.topics?.() || undefined;
      const system = (k, extra = {}) => buildArmorySystem(k, {
        canSearch: searching, context: ctx, client: ctx.client || null, lang: req.lang, profile, knowledge,
        ...(guide ? { guide } : {}), ...(topics ? { topics } : {}), ...extra,
      });

      const data = await handlers[kind]({ ctx, profile, system, ai, ids, store: opened, charKey, kept, iterations, log });
      // What was asked for, so the addon can tell a result for another build.
      data.asked = { spec: profile.spec, goal: profile.goal, role: profile.role, level: num(ctx.character?.level) ?? undefined };
      if (kind === 'gear' && profile.without) data.asked.without = profile.without;
      if (kind === 'rotation' && profile.aoe) data.asked.aoe = true;
      if (kind === 'rotation') fitRotation(data, MAX_DATA_BYTES);
      if (kind === 'gear') fitEffects(data, MAX_DATA_BYTES);
      if (JSON.stringify(data).length > MAX_DATA_BYTES) throw err('armoryTooBig');
      return { text: summarize(kind, data), data, model, usage };
    },
  };
}
