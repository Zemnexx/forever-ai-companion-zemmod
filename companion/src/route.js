// The quest route: the app's side of the addon's Route.lua, as a built-in
// plugin ("route", see plugins.js). The addon sends what it built from the
// game (Route:Payload): the stops (quests to pick up, objectives, turn-ins,
// each with its place), the character's position and level, the flight
// points it knows, the hearthstone and the order it worked out by distance.
// The AI returns a better order; checkPlan() checks it before it goes back,
// and the addon checks it again (Route.CheckAnswer).
//
// The AI proposes, code checks: a step that names a stop, a flight point or
// a zone that was not sent is dropped; every quest keeps pick up, objective,
// turn-in order; the hearthstone stays only for a real long skip; a stop the
// AI neither used nor left out on purpose is added at the end, marked.
import { ask as askProvider } from './providers.js';
import { err, t } from './i18n.js';

export const ROUTE_PLUGIN = 'route';
export const MAX_STEPS = 60;           // steps in one route (as Route.MAX_STEPS)
export const HEARTH_MIN_YARDS = 3000;  // a hearthstone skip shorter than this is walked or flown
export const HEARTH_READY_MIN = 5;     // minutes of cooldown still counted as ready
export const REASON_MAX = 140;         // characters of a step's reason
export const ADVICE_MAX = 320;         // characters of the advice
export const MAX_LEFT_OUT = 20;

const QUEST_KINDS = new Set(['pickup', 'objective', 'turnin']);

// The AI's answer is one JSON object, but not every provider can be made to
// return only JSON (the subscriptions run as plain chat): the biggest object
// that parses is dug out of whatever came back.
function firstObject(text, from = 0) {
  const start = text.indexOf('{', from);
  if (start < 0) return null;
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = start; i < text.length; i++) {
    const c = text[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (c === '\\') escaped = true;
      else if (c === '"') inString = false;
    } else if (c === '"') inString = true;
    else if (c === '{') depth++;
    else if (c === '}') {
      depth--;
      if (depth === 0) return { text: text.slice(start, i + 1), end: i + 1 };
    }
  }
  return null;
}

export function extractJson(text) {
  const s = String(text || '');
  let best = null;
  let at = 0;
  for (let n = 0; n < 20; n++) {
    const found = firstObject(s, at);
    if (!found) break;
    at = found.end;
    for (const candidate of [found.text, found.text.replace(/,(\s*[}\]])/g, '$1')]) {
      try {
        const value = JSON.parse(candidate);
        if (value && typeof value === 'object' && !Array.isArray(value) && (!best || found.text.length > best.size)) {
          best = { value, size: found.text.length };
        }
        break;
      } catch { /* the trailing-comma copy, then the next object */ }
    }
  }
  return best ? best.value : null;
}

const list = (v) => (Array.isArray(v) ? v : []);

// Plain text the player reads in the game: no escape codes, markup or
// control characters, cut at a word with "..." past `max`.
export function plainText(v, max) {
  if (typeof v !== 'string') return '';
  let s = v.replace(/\|/g, '').replace(/\{\{|\}\}/g, '').replace(/[*_`#]/g, '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
  if (s.length <= max) return s;
  const cut = s.slice(0, max - 3);
  const space = cut.lastIndexOf(' ');
  s = `${(space > max / 2 ? cut.slice(0, space) : cut).replace(/[\s,;:.(-]+$/, '')}...`;
  return s;
}

// Yards between two places with world positions (c = continent), or null.
export function yards(a, b) {
  if (!a || !b || a.c == null || b.c == null || a.wx == null || b.wx == null) return null;
  if (a.c !== b.c) return Infinity;
  return Math.hypot(a.wx - b.wx, a.wy - b.wy);
}

// Prerequisites inside a route: the pickup before the objective; the
// objective (or else the pickup) before the turn-in.
function prerequisite(stops) {
  const byQuest = new Map();
  for (const s of stops.values()) {
    if (!byQuest.has(s.quest)) byQuest.set(s.quest, {});
    byQuest.get(s.quest)[s.kind] = s.id;
  }
  return (s) => {
    const q = byQuest.get(s.quest) || {};
    if (s.kind === 'objective') return q.pickup;
    if (s.kind === 'turnin') return q.objective || q.pickup;
    return undefined;
  };
}

// Every step after the one it needs, the rest of the order kept. Returns
// { steps, moved }.
export function repairOrder(steps, stops) {
  const prereq = prerequisite(stops);
  const inRoute = new Set(steps.filter((s) => s.stop).map((s) => s.stop));
  const out = [];
  const emitted = new Set();
  const waiting = new Map();
  let moved = 0;
  const emit = (st) => {
    out.push(st);
    if (!st.stop) return;
    emitted.add(st.stop);
    const w = waiting.get(st.stop) || [];
    waiting.delete(st.stop);
    for (const x of w) emit(x);
  };
  for (const st of steps) {
    const s = st.stop && stops.get(st.stop);
    const p = s && prereq(s);
    if (p && inRoute.has(p) && !emitted.has(p)) {
      if (!waiting.has(p)) waiting.set(p, []);
      waiting.get(p).push(st);
      moved++;
    } else {
      emit(st);
    }
  }
  return { steps: out, moved };
}

// The place a step leads to.
function placeOf(st, plan, stops, flights) {
  if (st.stop) return stops.get(st.stop);
  if (st.kind === 'fly') return flights.get(st.to);
  if (st.kind === 'hearth') return plan.hearth;
  if (st.kind === 'travel') return { zone: st.zone };
  return null;
}

// Why a hearthstone step at i can't stay, or null. Rules: the hearthstone
// must be ready (HEARTH_READY_MIN minutes of cooldown at most) and its bind
// place known; it must be a long skip: from another zone than the bind
// point's, and HEARTH_MIN_YARDS or more away or on another continent (with
// world positions to measure; without them it is not kept); what follows it
// at the bind point must not be only turn-ins (handing quests in is left to
// the player) nor nothing; and once per route (its cooldown is an hour).
export function hearthProblem(steps, i, plan, stops, flights, usedBefore) {
  const h = plan.hearth;
  if (usedBefore) return 'hearthstone used already';
  if (!h || h.missing || typeof h.cooldownMin !== 'number' || h.cooldownMin > HEARTH_READY_MIN) return 'hearthstone not ready';
  if (!h.zone) return 'bind place unknown';
  let from = null;
  for (let j = i - 1; j >= 0 && !from; j--) {
    const p = placeOf(steps[j], plan, stops, flights);
    if (p && p.wx != null) from = p;
  }
  from = from || plan.at;
  if (from?.zone && from.zone === h.zone) return 'not a long skip';
  const d = yards(from, h);
  if (d == null || d < HEARTH_MIN_YARDS) return 'not a long skip';
  let quests = 0;
  let turnins = 0;
  for (let j = i + 1; j < steps.length; j++) {
    const p = steps[j].stop && stops.get(steps[j].stop);
    if (!p || p.zone !== h.zone) break;
    quests++;
    if (steps[j].kind === 'turnin') turnins++;
  }
  if (quests === 0) return 'nothing to do at the bind point';
  if (turnins === quests) return 'only turn-ins at the bind point';
  return null;
}

// Checks the AI's answer against what was sent. Returns { steps, leftOut,
// advice, dropped: [{ why, n }] }.
export function checkPlan(answer, plan) {
  const stops = new Map(list(plan?.stops).filter((s) => s && typeof s.id === 'string').map((s) => [s.id, s]));
  const flights = new Map(list(plan?.flights).filter((f) => f && Number.isFinite(Number(f.id))).map((f) => [Number(f.id), f]));
  const zones = new Map();
  const addZone = (z) => { if (typeof z === 'string' && z) zones.set(z.toLowerCase(), z); };
  for (const s of stops.values()) addZone(s.zone);
  for (const f of flights.values()) addZone(f.zone);
  addZone(plan?.at?.zone);
  addZone(plan?.hearth?.zone);

  const dropped = new Map();
  const drop = (why, n = 1) => dropped.set(why, (dropped.get(why) || 0) + n);
  const reason = (s) => plainText(s?.why ?? s?.reason, REASON_MAX) || undefined;
  const seen = new Set();
  let steps = [];
  for (const s of list(answer?.steps).slice(0, MAX_STEPS * 3)) {
    if (!s || typeof s !== 'object') { drop('not a step'); continue; }
    const kind = String(s.kind ?? '').toLowerCase();
    if (s.stop !== undefined && s.stop !== null) {
      const st = stops.get(String(s.stop));
      if (!st) drop('unknown stop');
      else if (seen.has(st.id)) drop('duplicate');
      else {
        seen.add(st.id);
        steps.push({ kind: st.kind, stop: st.id, why: reason(s) });
      }
    } else if (kind === 'fly') {
      const a = flights.get(Number(s.from));
      const b = flights.get(Number(s.to));
      if (!a || !b) drop('unknown flight point');
      else if (a.id === b.id) drop('same flight point');
      else steps.push({ kind: 'fly', from: Number(a.id), to: Number(b.id), why: reason(s) });
    } else if (kind === 'hearth') {
      steps.push({ kind: 'hearth', why: reason(s) });
    } else if (kind === 'travel') {
      const zone = typeof s.zone === 'string' && zones.get(s.zone.toLowerCase());
      if (!zone) drop('unknown zone');
      else steps.push({ kind: 'travel', zone, why: reason(s) });
    } else if (QUEST_KINDS.has(kind)) {
      drop('unknown stop');
    } else {
      drop('unknown kind');
    }
  }

  // Left out on purpose: kept with the AI's reason. Forgotten: added at the
  // end, in the addon's local order, marked.
  const leftOut = [];
  for (const e of list(answer?.leftOut)) {
    const id = e && e.stop != null ? String(e.stop) : null;
    if (id && stops.has(id) && !seen.has(id) && !leftOut.some((x) => x.stop === id) && leftOut.length < MAX_LEFT_OUT) {
      leftOut.push({ stop: id, why: plainText(e.why ?? e.reason, REASON_MAX) });
    }
  }
  const order = [...list(plan?.localOrder).map((st) => st?.stop).filter(Boolean), ...stops.keys()];
  let forgotten = 0;
  for (const id of order) {
    if (stops.has(id) && !seen.has(id) && !leftOut.some((x) => x.stop === id)) {
      seen.add(id);
      steps.push({ kind: stops.get(id).kind, stop: id, added: true });
      forgotten++;
    }
  }
  if (forgotten) drop('added: not in the AI\'s plan', forgotten);

  const repaired = repairOrder(steps, stops);
  steps = repaired.steps;
  if (repaired.moved) drop('order repaired', repaired.moved);

  const out = [];
  let hearthUsed = false;
  steps.forEach((st, i) => {
    const why = st.kind === 'hearth' ? hearthProblem(steps, i, plan, stops, flights, hearthUsed) : null;
    if (why) { drop(why); return; }
    if (st.kind === 'hearth') hearthUsed = true;
    out.push(st);
  });
  if (out.length > MAX_STEPS) drop('too many steps', out.length - MAX_STEPS);
  return {
    steps: out.slice(0, MAX_STEPS),
    leftOut,
    advice: plainText(answer?.advice, ADVICE_MAX) || undefined,
    dropped: [...dropped].map(([why, n]) => ({ why, n })),
  };
}

const LANGUAGE = {
  en: 'Write "why", "leftOut" reasons and "advice" in English. Use the quest, zone and flight point names exactly as they are in the data.',
  es: 'Write "why", "leftOut" reasons and "advice" in Spanish (the player\'s game is in Spanish). Use the quest, zone and flight point names exactly as they are in the data (they are the Spanish names the player sees).',
};

// The instructions for the AI.
export function buildRouteSystem(lang = 'en') {
  return `You plan a short questing route for a player of World of Warcraft: Forever (the original 2004 game, level cap 60). The game addon sends you, as JSON:
- "at": where the character stands (zone; x, y on the zone map from 0 to 100; c, wx, wy: continent and position in yards in the world, when known), and "level";
- "stops": the places the route can visit. Each has an "id", a "kind" ("pickup": a quest available now, at its quest giver; "objective": where a quest in the log is done; "turnin": where it is handed in), the "quest" id, "title", "level", "zone", x, y and the world position, sometimes "giver" and "xp";
- "flights": the flight points the character knows, with "id", "name", "zone" and world position;
- "hearth": the hearthstone: where it is bound ("bind", "zone", world position when known) and "cooldownMin" (0 = ready);
- "localOrder": the order the addon worked out by distance. Improve it.
- "excluded": how many quests the addon left out (group, elite, dungeon, raid, grey) by the player's options.

## Rules
- Use only the stops, flight points and zones in the data. Never invent a quest, an NPC, a place or a flight point.
- A quest is picked up before its objective, and its objective is done before it is handed in.
- Group stops that share an area: objectives and turn-ins close together go in one pass.
- Before leaving a town or camp with several quest givers, pick up every quest there that the route will do.
- For a long leg, prefer a flight between two known flight points: a "fly" step with their ids. Only flight points in "flights".
- Use the hearthstone only for a real long-distance skip (another zone, far beyond a short ride or flight) when "cooldownMin" is 0, and only when there is quest work to do at the bind point. Never use it just to go back and hand quests in: that is the player's choice.
- Plan about one hour of play: the current zone and the zones the quest log points to. If it is time to move on to another zone after this, say which in the advice.
- Leave out stops that do not fit that hour or are not worth the trip, in "leftOut" with a short reason. A stop you neither use nor leave out is added at the end by the addon.
- ${LANGUAGE[lang] || LANGUAGE.en}

## Answer
Only one JSON object, no other text:
{"steps":[...],"leftOut":[{"stop":"<id>","why":"..."}],"advice":"..."}
Steps, in order:
- {"kind":"pickup"|"objective"|"turnin","stop":"<stop id>","why":"..."}
- {"kind":"fly","from":<flight point id>,"to":<flight point id>,"why":"..."}
- {"kind":"hearth","why":"..."}
- {"kind":"travel","zone":"<a zone name from the data>","why":"..."}
"why": one short sentence (15 words at most) saying why this step comes here. "advice": one or two sentences, for example when to move on and to which zone.`;
}

// The message with the data.
export function buildRouteMessage(plan, character = {}) {
  const who = {
    name: character.name, level: character.level ?? plan.level, class: character.class, race: character.race, faction: character.faction,
  };
  return `Character: ${JSON.stringify(who)}\n\nRoute data:\n${JSON.stringify(plan)}`;
}

// The plugin: createRoute({ ask }) -> { name, handle(req, env) }. `ask` is
// the provider call (providers.js), replaceable in tests.
export function createRoute({ ask = askProvider } = {}) {
  return {
    name: ROUTE_PLUGIN,
    async handle(req, env = {}) {
      const plan = req.context?.route_plan;
      if (!plan || typeof plan !== 'object' || !Array.isArray(plan.stops)) throw err('routeNoPlan');
      const lang = env.lang || 'en';
      // No web search: everything the AI needs is in the data, and it is quicker.
      const cfg = { ...(env.cfg || {}), webSearch: false };
      const reply = await ask(cfg, buildRouteSystem(lang), [{ role: 'user', content: buildRouteMessage(plan, req.context?.character || {}) }], req);
      const json = extractJson(reply?.text);
      if (!json || !Array.isArray(json.steps)) {
        env.log?.(`Route: answer not used (${String(reply?.text || '').length} characters, no JSON with "steps").`);
        throw err('routeUnusable');
      }
      const checked = checkPlan(json, plan);
      const dropped = checked.dropped.reduce((n, d) => n + d.n, 0);
      if (checked.dropped.length) env.log?.(`Route: the check changed ${dropped}: ${checked.dropped.map((d) => `${d.why} (${d.n})`).join(', ')}`);
      return {
        text: t('routePlanned', { steps: checked.steps.length, dropped }),
        data: checked,
        model: reply.model,
        usage: reply.usage,
      };
    },
  };
}
