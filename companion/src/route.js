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
// AI neither used nor left out on purpose is added at the end, marked; and
// an order whose travel (by the addon's time model, sent as "travel") is more
// than the addon's own for the same stops and a margin (AI_TRAVEL_MIN,
// AI_TRAVEL_SHARE), that changes zones more often than the addon's own, or
// that leaves out more than AI_LEFT_SHARE of the experience the addon's own
// gives, is not used: the local order goes back instead (Route:OnResult
// checks the same, with the same numbers).
import { ask as askProvider } from './providers.js';
import { DEFAULTS } from './config.js';
import { err, t } from './i18n.js';

export const ROUTE_PLUGIN = 'route';
export const MAX_STEPS = 60;           // steps in one route: a plan of up to three hours (as Route.MAX_STEPS)
export const TEXT_STEPS = 25;          // steps with "why" and "how"; past them the order alone (as Route.TEXT_STEPS)
export const RETRY_STEPS = 30;         // ...when a first answer was cut off and is asked for again
export const RETRY_TEXT_STEPS = 10;    // ...and the steps with "why" and "how" then
export const AI_TRAVEL_MIN = 2;        // minutes: the AI's order may take this much more travel than the addon's own for the same stops... (as Route.AI_TRAVEL_MIN)
export const AI_TRAVEL_SHARE = 0.1;    // ...or this share of the addon's own travel, whichever is more (as Route.AI_TRAVEL_SHARE)
export const AI_LEFT_SHARE = 0.1;      // the AI's order may give this share less experience than the addon's own at most (what it leaves out) (as Route.AI_LEFT_SHARE)
export const HEARTH_MIN_YARDS = 3000;  // a hearthstone skip shorter than this is walked or flown
export const HEARTH_READY_MIN = 5;     // minutes of cooldown still counted as ready
export const REASON_MAX = 100;         // characters of a step's reason (10 words asked)
export const ADVICE_MAX = 320;         // characters of the advice
export const HOW_MAX = 220;            // characters of a step's "how to get there"
export const MAX_LEFT_OUT = 20;
export const FLY_MIN = 1500;           // yards: a shorter leg is walked (as Route.FLY_MIN)
export const FLY_CUT = 1 / 3;          // without the addon's ground data: a leg into another zone needs a flight when one cuts the ground distance by a third
export const CROSS_MAX = 2;            // crossings to the other continent in one route: there and back (as Route.CROSS_MAX)
export const STEER_MIN_MINUTES = 15;   // the play time the player's steering may set: at least... (as Route.STEER_MIN_MINUTES)
export const STEER_MAX_MINUTES = 240;  // ...and at most (as Route.STEER_MAX_MINUTES)
export const STEER_LIST_MAX = 20;      // zones, quests, givers or titles in one of the steer's lists at most (as Route.STEER_LIST_MAX)
export const STEER_NAME_MIN = 4;       // characters of a giver's name or a title in the steer at least (as Route.STEER_NAME_MIN)...
export const STEER_NAME_MAX = 40;      // ...and at most: a longer one is cut, what is left still matches as a part (as Route.STEER_NAME_MAX)
export const ELITE_EASY_BELOW = 4;     // an elite or group quest this many levels below the character is easy (as Route.ELITE_EASY_BELOW)
export const ELITE_PLAIN_BELOW = 3;    // ...with the option "Plan easy elite quests" on (as Route.ELITE_PLAIN_BELOW)
export const FLIGHTS_SHOWN = 30;       // known flight points the AI is shown, the nearest the character, when the addon sends no "maxFlights" (as Route.MAX_FLIGHTS)

// The AI check's limits the addon sends once ("check": Route.CheckForApp),
// as it sends the travel numbers: maxSteps, textSteps, the AI order's
// margins, the hearthstone's, the steer's and crossMax. The app's own
// values above stand in for an addon that does not send one (an older one).
export const CHECK_DEFAULTS = {
  maxSteps: MAX_STEPS, textSteps: TEXT_STEPS, aiTravelMin: AI_TRAVEL_MIN, aiTravelShare: AI_TRAVEL_SHARE, aiLeftShare: AI_LEFT_SHARE,
  hearthMinYards: HEARTH_MIN_YARDS, hearthReadyMin: HEARTH_READY_MIN, steerMinMinutes: STEER_MIN_MINUTES, steerMaxMinutes: STEER_MAX_MINUTES,
  steerListMax: STEER_LIST_MAX, steerNameMin: STEER_NAME_MIN, steerNameMax: STEER_NAME_MAX, crossMax: CROSS_MAX,
};

// The limits a plan is checked by: the addon's ("check"), each a number
// 0 or more, else the app's own (CHECK_DEFAULTS).
export function checkLimits(plan) {
  const out = { ...CHECK_DEFAULTS };
  const sent = plan?.check;
  if (sent && typeof sent === 'object') {
    for (const k of Object.keys(out)) {
      const v = Number(sent[k]);
      if (sent[k] != null && Number.isFinite(v) && v >= 0) out[k] = v;
    }
  }
  return out;
}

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

// True when `text` opens an object it never closes: what an answer cut off
// in the middle of its JSON looks like.
export function opensUnclosed(text) {
  const s = String(text || '');
  for (let at = 0; s.indexOf('{', at) >= 0;) {
    const found = firstObject(s, at);
    if (!found) return true;
    at = found.end;
  }
  return false;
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
  let s = v.replace(/\|c[0-9a-fA-F]{8}/g, '').replace(/\|r/g, '').replace(/\|/g, '').replace(/\{\{|\}\}/g, '').replace(/[*_`#]/g, '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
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
// objective (or else the pickup) before the turn-in; a predicted pick-up
// (a follow-up a hand-in opens) after that hand-in ("opensAfter").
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
    if (s.kind === 'pickup' && typeof s.opensAfter === 'string') return s.opensAfter;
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

// Lower case for the steer's names, as the addon's Lua does it (string.lower:
// A to Z only), so both sides match the same quests.
const asciiLower = (s) => String(s).replace(/[A-Z]/g, (c) => c.toLowerCase());

// A quest giver's name or a quest title as the steer keeps it (as
// Route.SteerName): the game's escape sequences and control characters out,
// spaces collapsed and trimmed, `max` characters at most (STEER_NAME_MAX, or
// the addon's: checkLimits). null for what is not a string.
export function steerName(v, max = STEER_NAME_MAX) {
  if (typeof v !== 'string') return null;
  let s = v.replace(/\|c[0-9a-fA-F]{8}/g, '').replace(/\|r/g, '').replace(/\|/g, '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
  const chars = Array.from(s);
  if (chars.length > max) s = chars.slice(0, max).join('').replace(/ $/, '');
  return s;
}

// The player's steering (as Route.ValidateSteer in the addon): the rules the
// AI made of "playerNotes", checked against the request. Zone names must be
// zones of the request (its stops, flights, the character, the hearthstone,
// the zone outlook, "zoneNames": any case, its spelling kept), quest ids
// quests of its stops, the minutes are bounded. Givers' names and titles
// (steerName) are not checked against the request: they apply to quests not
// in it yet; one shorter than STEER_NAME_MIN characters is dropped, the same
// one twice (in any capitals) kept once. The rules the addon already had for
// these notes ("steer" in the request) come first. The limits are the
// addon's when it sends them (checkLimits). Returns { steer, dropped (what
// did not hold) } or null: no notes, no steer.
export function validateSteer(answer, plan, stops, zones) {
  const notes = typeof plan?.playerNotes === 'string' && plan.playerNotes.trim() ? plan.playerNotes : null;
  if (!notes) return null;
  const lim = checkLimits(plan);
  const raw = plan?.steer && typeof plan.steer === 'object' ? plan.steer : answer?.steer;
  if (!raw || typeof raw !== 'object') return null;
  const names = new Map(zones);
  const add = (z) => { if (typeof z === 'string' && z) names.set(z.toLowerCase(), names.get(z.toLowerCase()) || z); };
  for (const z of list(plan?.zoneNames)) add(z);
  for (const z of list(plan?.zoneOutlook)) add(z?.zone);
  const quests = new Set([...stops.values()].map((s) => Number(s.quest)).filter(Number.isFinite));
  const dropped = [];
  const steer = {};
  for (const key of ['avoidZones', 'onlyZones']) {
    const out = [];
    for (const z of list(raw[key])) {
      const name = typeof z === 'string' ? names.get(z.trim().toLowerCase()) : null;
      if (name && !out.includes(name) && out.length < lim.steerListMax) out.push(name);
      else if (!name) dropped.push(`${key}: ${plainText(String(z), 40) || '?'}`);
    }
    if (out.length) steer[key] = out;
  }
  for (const key of ['avoidGivers', 'avoidTitles']) {
    const out = [];
    const seen = new Set();
    for (const v of list(raw[key])) {
      const name = steerName(v, lim.steerNameMax);
      if (name === null) dropped.push(`${key}: ? (not a name)`);
      else if (Array.from(name).length < lim.steerNameMin) dropped.push(`${key}: ${name || '?'} (too short)`);
      else if (!seen.has(asciiLower(name)) && out.length < lim.steerListMax) {
        seen.add(asciiLower(name));
        out.push(name);
      }
    }
    if (out.length) steer[key] = out;
  }
  const qs = [];
  for (const q of list(raw.avoidQuests)) {
    const id = Number(q);
    if (Number.isFinite(id) && quests.has(id) && !qs.includes(id) && qs.length < lim.steerListMax) qs.push(id);
    else if (!(Number.isFinite(id) && qs.includes(id))) dropped.push(`avoidQuests: ${plainText(String(q), 20) || '?'}`);
  }
  if (qs.length) steer.avoidQuests = qs.sort((a, b) => a - b);
  if (raw.horizonMinutes != null) {
    const m = Number(raw.horizonMinutes);
    if (Number.isFinite(m)) {
      const b = Math.max(lim.steerMinMinutes, Math.min(lim.steerMaxMinutes, Math.floor(m + 0.5)));
      if (b !== m) dropped.push(`horizonMinutes: ${m}, bounded to ${b}`);
      steer.horizonMinutes = b;
    } else {
      dropped.push(`horizonMinutes: ${plainText(String(raw.horizonMinutes), 20) || '?'}`);
    }
  }
  const applied = plainText(raw.applied, 200);
  if (applied) steer.applied = applied;
  if (!Object.keys(steer).length) return { steer: null, dropped };
  return { steer, dropped };
}

// What a steer leaves out: a place in a zone it avoids, or outside the zones
// it stays in, a stop of a quest it skips, a pick-up whose giver's name has
// one of its givers in it (in any capitals; only a pick-up: a stop of a
// quest in the log names who takes it back), or a stop whose quest title has
// one of its titles in it (as Route.SteerWhy); a quest to pick up's
// pick-up also by the zones of its work and of its hand-in its stops don't
// show, as the addon sends them (workZones, handInZone: as Route.SteerQuest),
// which takes the whole quest (checkPlan).
export function steerExcludes(steer) {
  if (!steer) return () => false;
  const avoid = new Set((steer.avoidZones || []).map((z) => z.toLowerCase()));
  const only = steer.onlyZones?.length ? new Set(steer.onlyZones.map((z) => z.toLowerCase())) : null;
  const quests = new Set(steer.avoidQuests || []);
  const givers = list(steer.avoidGivers).filter((n) => typeof n === 'string' && n).map(asciiLower);
  const titles = list(steer.avoidTitles).filter((n) => typeof n === 'string' && n).map(asciiLower);
  return (p) => {
    if (!p) return false;
    if (p.quest != null && quests.has(Number(p.quest))) return true;
    if (p.kind === 'pickup' && typeof p.giver === 'string' && givers.length) {
      const g = asciiLower(p.giver);
      if (givers.some((n) => g.includes(n))) return true;
    }
    if (typeof p.title === 'string' && titles.length) {
      const t = asciiLower(p.title);
      if (titles.some((n) => t.includes(n))) return true;
    }
    const out = (zone) => {
      const z = typeof zone === 'string' && zone ? zone.toLowerCase() : null;
      return !!z && (avoid.has(z) || (only !== null && !only.has(z)));
    };
    if (out(p.zone)) return true;
    return list(p.workZones).some(out) || out(p.handInZone);
  };
}

// An order of steps without what a steer leaves out: its stops, and the
// travel and flights into a zone it leaves out. Returns { steps, stops (how
// many stops went) }.
function steerOrder(steps, out, stops, flights) {
  let n = 0;
  const kept = [];
  for (const st of steps) {
    if (st?.stop) {
      if (out(stops.get(st.stop))) { n++; continue; }
    } else if (st?.kind === 'travel' && out({ zone: st.zone })) {
      continue;
    } else if (st?.kind === 'fly' && out({ zone: flights.get(Number(st.to))?.zone })) {
      continue;
    }
    kept.push(st);
  }
  return { steps: kept, stops: n };
}

// The crossings the addon sent (zeppelins and boats to the other continent,
// each way its own id): id -> { id, kind, from, to } with from and to as places.
export function crossingsOf(plan) {
  const out = new Map();
  for (const x of list(plan?.crossings)) {
    if (!x || typeof x.id !== 'string' || x.wx == null || x.toWx == null) continue;
    out.set(x.id, {
      id: x.id, kind: x.kind, name: x.to,
      from: { zone: x.fromZone, c: x.c, wx: x.wx, wy: x.wy },
      to: { zone: x.toZone, c: x.toC, wx: x.toWx, wy: x.toWy },
    });
  }
  return out;
}

// The place a step leads to.
function placeOf(st, plan, stops, flights, crossings) {
  if (st.stop) return stops.get(st.stop);
  if (st.kind === 'fly') return flights.get(st.to);
  if (st.kind === 'hearth') return plan.hearth;
  if (st.kind === 'cross') return crossings?.get(st.crossing)?.to || null;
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
// (The limits: the addon's when it sends them, checkLimits.)
export function hearthProblem(steps, i, plan, stops, flights, usedBefore, crossings) {
  const h = plan.hearth;
  const lim = checkLimits(plan);
  if (usedBefore) return 'hearthstone used already';
  if (!h || h.missing || typeof h.cooldownMin !== 'number' || h.cooldownMin > lim.hearthReadyMin) return 'hearthstone not ready';
  if (!h.zone) return 'bind place unknown';
  let from = null;
  for (let j = i - 1; j >= 0 && !from; j--) {
    const p = placeOf(steps[j], plan, stops, flights, crossings);
    if (p && p.wx != null) from = p;
  }
  from = from || plan.at;
  // To the other continent it is a crossing of its own, when the next stop
  // (with a place) is on the hearthstone's continent.
  if (yards(from, h) === Infinity) {
    for (let j = i + 1; j < steps.length; j++) {
      const p = steps[j].stop && stops.get(steps[j].stop);
      if (p && p.wx != null) {
        if (Number.isFinite(yards(p, h))) return null;
        break;
      }
    }
  }
  if (from?.zone && from.zone === h.zone) return 'not a long skip';
  const d = yards(from, h);
  if (d == null || d < lim.hearthMinYards) return 'not a long skip';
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

// The n known flight points nearest a place on its continent (with world
// positions), nearest first: by the straight line, then by id, as the addon
// takes them (Route.NearestFlights). [{ f, d (yards) }]
function nearestFlights(flights, p, n = 1) {
  const out = [];
  for (const f of flights.values()) {
    const d = yards(p, f);
    if (d != null && Number.isFinite(d)) out.push({ f, d });
  }
  out.sort((x, y) => (x.d !== y.d ? x.d - y.d : Number(x.f.id) - Number(y.f.id)));
  return out.slice(0, Math.max(1, n));
}

// A ground leg where the addon's own rule for its local order
// (Route.FlightOption) takes a flight between two known flight points: the
// fly step is put in before it, marked as added. The time model's own
// choice (flightChoice, as legMinutes prices the leg): with the addon's
// ground data, on any leg; without it, only on a leg into another zone (the
// flight then cuts the distance by flyCut). Returns { steps, added }.
export function addMissingFlights(steps, plan, stops, flights, crossings = new Map()) {
  const out = [];
  let added = 0;
  let at = plan?.at || null;
  const tr = travelModel(plan);
  for (const st of steps) {
    const p = st.stop ? stops.get(st.stop) : null;
    const prev = out[out.length - 1];
    let pair = null;
    if (p && at && prev?.kind !== 'fly' && (tr.ground || (at.zone && p.zone && at.zone !== p.zone))) {
      const d = yards(at, p);
      if (d != null && Number.isFinite(d)) {
        const fly = flightChoice(at, p, flights, tr).fly;
        if (fly) pair = [fly.fa, fly.fb];
      }
    }
    if (pair) {
      const fly = { kind: 'fly', from: Number(pair[0].f.id), to: Number(pair[1].f.id), added: true };
      // Before a walk into that zone, if the AI had one there.
      if (prev?.kind === 'travel' && prev.zone === p.zone) out.splice(out.length - 1, 0, fly);
      else out.push(fly);
      added++;
    }
    out.push(st);
    if (p && p.wx != null) at = p;
    else if (st.kind === 'fly') at = flights.get(st.to) || at;
    else if (st.kind === 'hearth' && plan?.hearth?.wx != null) at = plan.hearth;
    else if (st.kind === 'cross' && crossings?.get(st.crossing)) at = crossings.get(st.crossing).to;
  }
  return { steps: out, added };
}

// Where a step starts: a stop's place, a flight's or a crossing's departure
// (null for the hearthstone, used anywhere, and a travel step).
function startOf(st, stops, flights, crossings) {
  if (st.stop) return stops.get(st.stop) || null;
  if (st.kind === 'fly') return flights.get(st.from) || null;
  if (st.kind === 'cross') return crossings.get(st.crossing)?.from || null;
  return null;
}

// A step on another continent than where the route stands before it, with
// no crossing or hearthstone between (the addon's own rule,
// Route.AddMissingCrossings): the cheapest crossing by the time model goes in
// before it, marked as added; a crossing that leaves from the other side is
// dropped. Returns { steps, added, wrongSide }.
export function addMissingCrossings(steps, plan, stops, flights, crossings) {
  const tr = travelModel(plan);
  const out = [];
  let added = 0;
  let wrongSide = 0;
  let at = plan?.at || null;
  for (const st of steps) {
    const start = startOf(st, stops, flights, crossings);
    let keep = true;
    if (start && yards(at, start) === Infinity) {
      if (st.kind === 'cross') { keep = false; wrongSide++; } else {
        const best = crossMinutes(at, start, flights, tr, { crossings, hearth: null });
        if (best?.via) { out.push({ kind: 'cross', crossing: best.via.id, added: true }); added++; }
      }
    }
    if (!keep) continue;
    out.push(st);
    const p = placeOf(st, plan, stops, flights, crossings);
    if (p && p.wx != null) at = p;
    else if (st.kind === 'hearth') at = null;
  }
  return { steps: out, added, wrongSide };
}

// A group of shared work (stops with the same needs.group: quests that need
// the same creatures, objects or items, or work the same area) is picked up
// before its area is worked: a pick-up of a group that comes after one of
// the group's objectives moves to just before the first of them, and so does
// the hand-in that opens one ("opensAfter": repairOrder puts it first) (as
// Route.RepairGroups in the addon). Kills made before a quest is picked up do
// not count for it. Returns { steps, moved }.
export function repairGroupOrder(steps, stops) {
  const groupOf = (st) => (st.stop ? stops.get(st.stop)?.needs?.group : undefined);
  const first = new Map();
  steps.forEach((st, i) => {
    const g = groupOf(st);
    if (g && stops.get(st.stop).kind === 'objective' && !first.has(g)) first.set(g, i);
  });
  // The hand-in's stop id to the group it opens a pick-up of (the one worked first).
  const opens = new Map();
  for (const st of steps) {
    const g = groupOf(st);
    const s = st.stop && stops.get(st.stop);
    if (g && s.kind === 'pickup' && typeof s.opensAfter === 'string' && first.has(g)
      && !(opens.has(s.opensAfter) && first.get(opens.get(s.opensAfter)) <= first.get(g))) opens.set(s.opensAfter, g);
  }
  const late = new Map();
  let moved = 0;
  steps.forEach((st, i) => {
    const g = opens.get(st.stop) || (groupOf(st) && stops.get(st.stop).kind === 'pickup' ? groupOf(st) : undefined);
    if (g && first.has(g) && i > first.get(g)) {
      if (!late.has(g)) late.set(g, []);
      late.get(g).push(st);
      moved++;
    }
  });
  if (!moved) return { steps, moved: 0 };
  const lateSet = new Set([...late.values()].flat());
  const out = [];
  steps.forEach((st, i) => {
    if (lateSet.has(st)) return;
    const g = groupOf(st);
    if (g && first.get(g) === i) out.push(...late.get(g) || []);
    out.push(st);
  });
  return { steps: out, moved };
}

// A stop with a place: world position, or a position on its zone's map.
const hasPlace = (s) => !!s && ((s.wx != null && s.wy != null) || (s.x != null && s.y != null));

// Quest steps whose stop has no place go after the last quest step that
// has one (as Route.RepairUnplaced in the addon): the player would have
// nowhere to go, and the route would stand still on them. Returns { steps, moved }.
export function repairUnplaced(steps, stops) {
  let last = -1;
  steps.forEach((st, i) => { if (st.stop && hasPlace(stops.get(st.stop))) last = i; });
  const out = [];
  const tail = [];
  steps.forEach((st, i) => {
    const s = st.stop ? stops.get(st.stop) : null;
    if (s && !hasPlace(s) && i < last) { tail.push(st); return; }
    out.push(st);
    if (i === last) out.push(...tail);
  });
  return { steps: out, moved: tail.length };
}

// The addon's time model (Route.LegMinutes, Route.OrderMinutes), from the
// numbers it sends in "travel": minutes from place a to place b, a flight
// between known flight points near each end when the addon's own rule
// takes one (Route.FlightOption), else the ground (groundYards: with the
// addon's ground data, "ground", within a zone its factor x the straight
// line and between zones through the crossings; without it, roadFactor x
// the straight line); plus zoneChangeMinutes between two zones;
// unplacedMinutes for a place with no world position. A flight's own
// minutes are the addon's ("flightTimes": by the game's flight paths,
// Route.FlightMinutes), else the straight line x flightBend.
// To another continent: the cheapest crossing (the way to its departure,
// crossWaitMinutes, crossRideMinutes, the way on from where it arrives), or
// the hearthstone when it is bound there and ready (Route.CrossMinutes).
// Returns { minutes, via (a crossing, or 'hearth') } or null.
function crossMinutes(a, b, flights, tr, cross) {
  let best = null;
  for (const x of cross?.crossings?.values() || []) {
    if (Number.isFinite(yards(a, x.from)) && Number.isFinite(yards(x.to, b))) {
      const m = legMinutes(a, x.from, flights, tr, cross) + tr.crossWaitMinutes + tr.crossRideMinutes + legMinutes(x.to, b, flights, tr, cross);
      if (!best || m < best.minutes - 1e-9) best = { minutes: m, via: x };
    }
  }
  const h = cross?.hearth;
  if (h && Number.isFinite(yards(h, b))) {
    const m = tr.hearthMinutes + legMinutes(h, b, flights, tr, cross);
    if (!best || m < best.minutes - 1e-9) best = { minutes: m, via: 'hearth' };
  }
  return best;
}

// The flight's own minutes between two flight points: the addon's
// ("flightTimes"), else the straight line x flightBend.
function flightMinutes(fa, fb, tr) {
  const m = tr.flightTimes.get(`${Number(fa.id)}>${Number(fb.id)}`);
  return m ?? yards(fa, fb) * tr.flightBend / tr.flightYardsPerSecond / 60;
}

// The ground: as Route.Ground and Route.GroundYards in the addon, from what
// it sends ("travel"."ground", Route.GroundForApp): z, the zones of the
// plan's places by name ({ name: uiMapID }); f, their factors ([[id,
// factor]]); x, the crossings on the plan's continents ([[c, zone A, wx, wy,
// zone B, wx, wy, yards inside]]). By continent: the crossing points in the
// addon's order, each zone's points, and from each point the others of its
// zone (the straight line x the zone's factor) and the other side of its
// crossings; the quickest yards from a point worked out once (Dijkstra, as
// the addon does it, so the sums agree).
const hyp = (a, b) => {
  const dx = a.wx - b.wx;
  const dy = a.wy - b.wy;
  return Math.sqrt(dx * dx + dy * dy);
};
const groundGraphs = new WeakMap();

export function groundGraph(ground) {
  if (!ground || typeof ground !== 'object' || Array.isArray(ground)) return null;
  if (groundGraphs.has(ground)) return groundGraphs.get(ground);
  const zones = new Map();
  if (ground.z && typeof ground.z === 'object' && !Array.isArray(ground.z)) {
    for (const [name, id] of Object.entries(ground.z)) if (Number.isFinite(Number(id))) zones.set(name, Number(id));
  }
  const factors = new Map();
  for (const e of list(ground.f)) {
    if (Array.isArray(e) && Number.isFinite(Number(e[0])) && Number(e[1]) > 0) factors.set(Number(e[0]), Number(e[1]));
  }
  const nodes = [];
  const links = [];
  for (const e of list(ground.x)) {
    if (!Array.isArray(e) || e.length < 8 || !e.every((v) => Number.isFinite(Number(v)))) continue;
    const [c, za, ax, ay, zb, bx, by, walk] = e.map(Number);
    nodes.push({ c, z: za, wx: ax, wy: ay }, { c, z: zb, wx: bx, wy: by });
    // (A ninth 1: from A to B only, a crossing the addon saw walked one way.)
    links.push([nodes.length - 2, nodes.length - 1, walk, e.length > 8 && Number(e[8]) === 1]);
  }
  const byCont = new Map();
  nodes.forEach((p, i) => {
    if (!byCont.has(p.c)) byCont.set(p.c, { nodes: [], zone: new Map(), adj: null, rows: new Map() });
    const k = byCont.get(p.c);
    k.nodes.push(i);
    if (!k.zone.has(p.z)) k.zone.set(p.z, []);
    k.zone.get(p.z).push(i);
  });
  const g = { zones, factors, nodes, links, byCont };
  groundGraphs.set(ground, g);
  return g;
}

const factorOf = (g, z, tr) => (z != null && g.factors.has(z) ? g.factors.get(z) : tr.roadFactor);

function groundCont(g, c, tr) {
  const k = g.byCont.get(c);
  if (!k) return null;
  if (!k.adj) {
    k.adj = new Map();
    for (const i of k.nodes) {
      const p = g.nodes[i];
      const f = factorOf(g, p.z, tr);
      k.adj.set(i, k.zone.get(p.z).filter((j) => j !== i).map((j) => [j, hyp(p, g.nodes[j]) * f]));
    }
    for (const [i, j, walk, oneWay] of g.links) {
      if (g.nodes[i].c === c) {
        k.adj.get(i).push([j, walk]);
        if (!oneWay) k.adj.get(j).push([i, walk]);
      }
    }
  }
  return k;
}

function groundRow(k, s) {
  if (k.rows.has(s)) return k.rows.get(s);
  const row = new Map([[s, 0]]);
  const done = new Set();
  for (;;) {
    let cur = null;
    let best = null;
    for (const i of k.nodes) {
      const v = row.get(i);
      if (v !== undefined && !done.has(i) && (best === null || v < best)) { cur = i; best = v; }
    }
    if (cur === null) break;
    done.add(cur);
    for (const [j, w] of k.adj.get(cur)) {
      const v = best + w;
      if (!row.has(j) || v < row.get(j)) row.set(j, v);
    }
  }
  k.rows.set(s, row);
  return row;
}

// Yards on the ground from a to b (one continent, world positions), as
// Route.GroundYards: within one zone the straight line x its factor; between
// zones the quickest way through the crossings; two zones known by their
// uiMapIDs that the data does not join, the straight line x noLinkFactor; a
// zone whose uiMapID isn't known (not in "z"), roadFactor x the straight
// line. Without the addon's ground data: roadFactor x the straight line.
export function groundYards(a, b, tr) {
  const g = tr.ground;
  if (!g || a.c == null || b.c == null || a.c !== b.c) return yards(a, b) * tr.roadFactor;
  const d = hyp(a, b);
  const za = typeof a.zone === 'string' ? g.zones.get(a.zone) ?? null : null;
  const zb = typeof b.zone === 'string' ? g.zones.get(b.zone) ?? null : null;
  if ((za != null && za === zb) || ((za == null || zb == null) && (a.zone ?? null) === (b.zone ?? null))) return d * factorOf(g, za ?? zb, tr);
  if (za == null || zb == null) return d * tr.roadFactor;
  const k = groundCont(g, a.c, tr);
  const ia = k?.zone.get(za);
  const ib = k?.zone.get(zb);
  if (ia && ib) {
    const fa = factorOf(g, za, tr);
    const fb = factorOf(g, zb, tr);
    let best = null;
    for (const i of ia) {
      const row = groundRow(k, i);
      const wa = hyp(a, g.nodes[i]) * fa;
      for (const j of ib) {
        const dij = row.get(j);
        if (dij !== undefined) {
          const y = wa + dij + hyp(g.nodes[j], b) * fb;
          if (best === null || y < best) best = y;
        }
      }
    }
    if (best !== null) return best;
  }
  return d * tr.noLinkFactor;
}

// Minutes on the ground for `onGround` yards along the ground's way whose
// straight line is `straight` yards: at "yardsPerSecond" (the measured speed
// over the ground factor the addon learned), never fewer than the straight
// line takes at "straightYardsPerSecond" (the measured speed itself: a ride
// can't beat the straight line), as Route.GroundMinutes.
export function groundMinutes(onGround, straight, tr) {
  const m = onGround / tr.yardsPerSecond;
  const least = (Number.isFinite(straight) ? straight : 0) / tr.straightYardsPerSecond;
  return Math.max(m, least) / 60;
}

// The addon's choice for a leg between two places on one continent
// (Route.FlightOption): { fly: { fa, fb, minutes } when a flight is taken,
// ground: the ground's minutes }. Every pair of known flight points fa
// (among the flightCandidates nearest a) and fb (among those nearest b),
// fa != fb, priced: the walks to fa and from fb (with the addon's ground
// data their ground yards, else the straight lines x roadFactor), the
// flight (flightTimes, sent to one decimal: the addon decides by that too)
// and flightFixedMinutes. With the ground data, a pair is taken when the leg
// is at least flyMinYards on the ground (groundYards) and the pair takes
// less than the ground; without it, by straight lines: the leg at least
// flyMinYards and the walks cutting it by flyCut (into another zone) or
// flyCutSameZone (within one). Of the pairs taken, the quickest (the first
// found of equal ones, in the addon's order). Zone changes are not part of it.
// Every walk on the ground, and the ground itself, never quicker than its
// straight line at the measured speed (groundMinutes).
function flightChoice(a, b, flights, tr) {
  const d = yards(a, b);
  const g = tr.ground;
  let ground;
  if (g) {
    const gy = groundYards(a, b, tr);
    ground = groundMinutes(gy, d, tr);
    if (gy < tr.flyMinYards) return { ground };
  } else {
    ground = groundMinutes(d * tr.roadFactor, d, tr);
    if (!(d >= tr.flyMinYards)) return { ground };
  }
  const cut = a.zone && b.zone && a.zone !== b.zone ? tr.flyCut : tr.flyCutSameZone;
  const fixed = tr.flightFixedMinutes;
  const n = Math.max(1, Math.floor(tr.flightCandidates));
  const from = nearestFlights(flights, a, n);
  const to = nearestFlights(flights, b, n);
  let best = null;
  for (const fa of from) {
    for (const fb of to) {
      if (fa.f.id === fb.f.id) continue;
      const walk = g ? groundMinutes(groundYards(a, fa.f, tr), fa.d, tr) + groundMinutes(groundYards(fb.f, b, tr), fb.d, tr)
        : groundMinutes(fa.d * tr.roadFactor, fa.d, tr) + groundMinutes(fb.d * tr.roadFactor, fb.d, tr);
      const can = g ? walk + fixed < ground : fa.d + fb.d <= d * (1 - cut);
      // (The walks and the fixed cost alone no fewer than the best so far: not quicker.)
      if (!can || (best && walk + fixed >= best.minutes)) continue;
      const minutes = walk + flightMinutes(fa.f, fb.f, tr) + fixed;
      if ((!g || minutes < ground) && (!best || minutes < best.minutes - 1e-9)) best = { fa, fb, minutes };
    }
  }
  return best ? { ground, fly: best } : { ground };
}

export function legMinutes(a, b, flights, tr, cross) {
  if (!a || !b || a.wx == null || b.wx == null || a.c == null || b.c == null) return tr.unplacedMinutes;
  const d = yards(a, b);
  if (!Number.isFinite(d)) return crossMinutes(a, b, flights, tr, cross)?.minutes ?? 60;
  const zoneChange = a.zone && b.zone && a.zone !== b.zone ? tr.zoneChangeMinutes : 0;
  const choice = flightChoice(a, b, flights, tr);
  return (choice.fly ? choice.fly.minutes : choice.ground) + zoneChange;
}

// (zoneChangeMinutes and flightBend: an addon that does not send them priced
// a flight by the straight line and a change of zone at nothing; one that
// does not send "ground" priced the ground at roadFactor everywhere; one
// that does not send flightCandidates weighed only the known flight point
// nearest each end; one that does not send straightYardsPerSecond priced the
// ground at yardsPerSecond alone, the same speed for the straight line.)
const TRAVEL_DEFAULTS = {
  yardsPerSecond: 7, flightYardsPerSecond: 30, flightFixedMinutes: 1, roadFactor: 1.2, flyMinYards: FLY_MIN,
  flyCut: FLY_CUT, flyCutSameZone: 0.5, hearthMinutes: 1, unplacedMinutes: 5, crossWaitMinutes: 5, crossRideMinutes: 2,
  zoneChangeMinutes: 0, flightBend: 1, noLinkFactor: 2, flightCandidates: 1,
};

// The addon's numbers ("travel"), the defaults where one is missing, its
// flights' minutes ("flightTimes": [fromId, toId, minutes]) by "from>to",
// and its ground data ("ground", groundGraph), or null.
export function travelModel(plan) {
  const tr = { ...TRAVEL_DEFAULTS };
  for (const [k, v] of Object.entries(plan?.travel || {})) {
    if (k !== 'flightTimes' && k !== 'ground' && Number.isFinite(Number(v)) && Number(v) > 0) tr[k] = Number(v);
  }
  if (!(tr.straightYardsPerSecond > 0)) tr.straightYardsPerSecond = tr.yardsPerSecond;
  tr.ground = groundGraph(plan?.travel?.ground);
  tr.flightTimes = new Map();
  for (const e of list(plan?.travel?.flightTimes)) {
    if (Array.isArray(e) && e.length >= 3 && [0, 1, 2].every((i) => Number.isFinite(Number(e[i])))) {
      tr.flightTimes.set(`${Number(e[0])}>${Number(e[1])}`, Number(e[2]));
    }
  }
  return tr;
}

// The zone changes along an order of steps: each stop in another zone than
// the last stop with a known zone, from where the character stands (as
// Route.ZoneChanges in the addon). Only stops count.
export function zoneChanges(steps, plan, stops) {
  let n = 0;
  let cur = plan?.at?.zone || null;
  for (const st of steps) {
    const z = st?.stop ? stops.get(st.stop)?.zone : null;
    if (!z) continue;
    if (cur && z !== cur) n++;
    cur = z;
  }
  return n;
}

// The hearthstone as a crossing: ready, and its place known.
function readyHearth(plan) {
  const h = plan?.hearth;
  return h && !h.missing && typeof h.cooldownMin === 'number' && h.cooldownMin <= checkLimits(plan).hearthReadyMin && h.wx != null && h.c != null
    ? h : null;
}

// The stops of each quest the addon sent: quest -> [stop ids]. A quest's
// experience counts in an order only when all of them are in it (as
// Route.OrderMinutes: a quest whose objective is missing is not handed in).
function questStops(stops) {
  const out = new Map();
  for (const s of stops.values()) {
    if (!out.has(s.quest)) out.set(s.quest, []);
    out.get(s.quest).push(s.id);
  }
  return out;
}

// The quests whole in an order of steps: every stop the addon sent for them in it.
function wholeIn(steps, stops) {
  const inOrder = new Set(steps.filter((st) => st?.stop && stops.has(st.stop)).map((st) => st.stop));
  const whole = new Set();
  for (const [q, ids] of questStops(stops)) if (ids.every((id) => inOrder.has(id))) whole.add(q);
  return whole;
}

// The one rate two orders are weighed by (as Route.OrderRate in the
// addon), in experience per hour: from where the character stands, each
// stop's travel and work ("minutes") in turn, a hearthstone step jumping to
// where it is bound; a quest's experience counts at its last stop in the
// order, only when the order holds all of its stops, and only within the
// horizon (the plan's length: a stop that straddles its end counts by the
// part of its minutes, travel and work, that fits); the creatures an objective kills ("killXp")
// at that objective, doubled as far as the rested pool ("rested") goes (as
// Route.OrderMinutes); all of it per hour of the horizon, so the minutes the
// order leaves unused count for nothing. Without a horizon, over the order's own minutes.
export function orderRate(steps, plan, stops, flights, crossings = crossingsOf(plan)) {
  const tr = travelModel(plan);
  const cross = { crossings, hearth: readyHearth(plan) };
  const horizon = Number(plan?.horizonMinutes) > 0 ? Number(plan.horizonMinutes) : null;
  const whole = wholeIn(steps, stops);
  const last = new Map();
  steps.forEach((st, i) => { const s = st.stop && stops.get(st.stop); if (s) last.set(s.quest, i); });
  let pos = plan?.at || null;
  let minutes = 0;
  let inside = 0;
  let restLeft = Number(plan?.rested) > 0 ? Number(plan.rested) : 0;
  steps.forEach((st, i) => {
    const s = st.stop && stops.get(st.stop);
    if (s) {
      const before = minutes;
      minutes += legMinutes(pos, s, flights, tr, cross) + (Number(s.minutes) || 0);
      pos = s;
      // The part of the stop that fits in the horizon.
      let share = 1;
      if (horizon && minutes > horizon) share = before < horizon ? (horizon - before) / (minutes - before) : 0;
      let k = s.kind === 'objective' ? Number(s.killXp) || 0 : 0;
      if (k > 0) {
        const bonus = Math.min(k, restLeft);
        restLeft -= bonus;
        k += bonus;
        inside += k * share;
      }
      if (last.get(s.quest) === i && whole.has(s.quest)) inside += (Number(s.xp) || 0) * share;
    } else if (st.kind === 'hearth' && plan?.hearth) {
      minutes += tr.hearthMinutes;
      if (plan.hearth.wx != null) pos = plan.hearth;
    } else if (st.kind === 'cross' && crossings.get(st.crossing)) {
      // The way to the departure, the wait and the ride.
      const x = crossings.get(st.crossing);
      minutes += legMinutes(pos, x.from, flights, tr, cross) + tr.crossWaitMinutes + tr.crossRideMinutes;
      pos = x.to;
    }
  });
  const m = horizon || minutes;
  return m > 0 ? Math.floor(inside / m * 60 + 0.5) : 0;
}
// (Its older name.)
export const xpPerHour = orderRate;

// The stops of an order of steps, in turn.
const stopSeq = (steps, stops) => steps.map((st) => st?.stop && stops.get(st.stop)).filter(Boolean);

// The travel of an order of stops from `from`, in minutes: each leg between
// one stop and the next by the time model (legMinutes: the ground, a flight
// when the addon's rule takes one, the crossings and the hearthstone to the
// other continent, the zone changes), the work at the stops left out. The
// way the steps say they go is not read: the addon works the way out again
// from the stops (Route.TravelMinutes, the same sum).
export function travelMinutes(seq, from, flights, tr, cross) {
  let pos = from || null;
  let m = 0;
  for (const s of seq) {
    m += legMinutes(pos, s, flights, tr, cross);
    pos = s;
  }
  return m;
}

// The experience of an order of stops, whatever its minutes: each quest's
// when all of its stops are in it, and the creatures its objectives kill,
// doubled as far as the rested pool goes (as Route.OrderXp).
export function orderXp(seq, plan, stops) {
  const whole = wholeIn(seq.map((s) => ({ stop: s.id })), stops);
  let xp = 0;
  let restLeft = Number(plan?.rested) > 0 ? Number(plan.rested) : 0;
  const counted = new Set();
  for (const s of seq) {
    const k = s.kind === 'objective' ? Number(s.killXp) || 0 : 0;
    if (k > 0) {
      const bonus = Math.min(k, restLeft);
      restLeft -= bonus;
      xp += k + bonus;
    }
    if (whole.has(s.quest) && !counted.has(s.quest)) {
      counted.add(s.quest);
      xp += Number(s.xp) || 0;
    }
  }
  return Math.floor(xp + 0.5);
}

// How much more travel than the addon's own the AI's order may take (lim:
// checkLimits, the app's own numbers when not given).
export const travelMargin = (own, lim = CHECK_DEFAULTS) => Math.max(lim.aiTravelMin, lim.aiTravelShare * own);

// At most MAX_STEPS steps, whole quests (as Route.CutWhole): past the limit,
// a quest any of whose stops in the order would be cut goes whole (never a
// pick-up without its work, nor an objective without its hand-in), and
// moving steps with no stop after them go too. Returns { steps, cut }.
export function cutWhole(steps, stops, max = MAX_STEPS) {
  if (steps.length <= max) return { steps, cut: 0 };
  const head = steps.slice(0, max);
  const inHead = new Set(head.filter((st) => st?.stop).map((st) => st.stop));
  const partial = new Set();
  for (const st of steps) {
    const s = st?.stop && stops.get(st.stop);
    if (s && !inHead.has(s.id)) partial.add(s.quest);
  }
  const out = head.filter((st) => { const s = st?.stop && stops.get(st.stop); return !(s && partial.has(s.quest)); });
  while (out.length && !out[out.length - 1].stop) out.pop();
  return { steps: out, cut: steps.length - out.length };
}

// Checks the AI's answer against what was sent. Returns { steps, leftOut,
// advice, dropped: [{ why, n }], xpRates, travelMinutes, zoneChanges, xp }:
// xpRates = { ai, own } (the one rate of the AI's order and of the addon's
// own: orderRate, over the horizon), with keptLocal: true when the addon's own
// order is returned instead, and why, the first that holds: "zones" (it
// changed zones more often than the addon's own for the same stops),
// "travel" (it took more than the addon's own travel for the same stops and
// travelMargin) or "leftOut" (it gave more than AI_LEFT_SHARE less
// experience: orderXp);
// travelMinutes, zoneChanges and xp = { ai, own }.
export function checkPlan(answer, plan) {
  // (The addon's limits when it sends them: checkLimits.)
  const lim = checkLimits(plan);
  const stops = new Map(list(plan?.stops).filter((s) => s && typeof s.id === 'string').map((s) => [s.id, s]));
  const flights = new Map(list(plan?.flights).filter((f) => f && Number.isFinite(Number(f.id))).map((f) => [Number(f.id), f]));
  const crossings = crossingsOf(plan);
  const zones = new Map();
  const addZone = (z) => { if (typeof z === 'string' && z) zones.set(z.toLowerCase(), z); };
  for (const s of stops.values()) addZone(s.zone);
  for (const f of flights.values()) addZone(f.zone);
  addZone(plan?.at?.zone);
  addZone(plan?.hearth?.zone);
  // The player's steering: its rules checked, and applied to every order below.
  const steering = validateSteer(answer, plan, stops, zones);
  const steer = steering?.steer || null;
  // (A quest to pick up goes whole: any of its stops left out takes the others.)
  const steerOut = steerExcludes(steer);
  const wholeOut = new Set();
  if (steer) {
    const toPick = new Set([...stops.values()].filter((s) => s.kind === 'pickup').map((s) => s.quest));
    for (const s of stops.values()) if (toPick.has(s.quest) && steerOut(s)) wholeOut.add(s.quest);
  }
  const steered = (p) => !!p && ((p.quest != null && wholeOut.has(p.quest)) || steerOut(p));

  const dropped = new Map();
  const drop = (why, n = 1) => dropped.set(why, (dropped.get(why) || 0) + n);
  const reason = (s) => plainText(s?.why ?? s?.reason, REASON_MAX) || undefined;
  const how = (s) => plainText(s?.how, HOW_MAX) || undefined;
  const seen = new Set();
  let steps = [];
  for (const s of list(answer?.steps).slice(0, lim.maxSteps * 3)) {
    if (!s || typeof s !== 'object') { drop('not a step'); continue; }
    const kind = String(s.kind ?? '').toLowerCase();
    if (s.stop !== undefined && s.stop !== null) {
      const st = stops.get(String(s.stop));
      if (!st) drop('unknown stop');
      else if (steered(st)) drop('left out by the steering');
      else if (seen.has(st.id)) drop('duplicate');
      else {
        seen.add(st.id);
        steps.push({ kind: st.kind, stop: st.id, why: reason(s), how: how(s) });
      }
    } else if (kind === 'fly') {
      const a = flights.get(Number(s.from));
      const b = flights.get(Number(s.to));
      if (!a || !b) drop('unknown flight point');
      else if (a.id === b.id) drop('same flight point');
      else if (steered({ zone: b.zone })) drop('travel into what the steering leaves out');
      else steps.push({ kind: 'fly', from: Number(a.id), to: Number(b.id), why: reason(s), how: how(s) });
    } else if (kind === 'hearth') {
      steps.push({ kind: 'hearth', why: reason(s), how: how(s) });
    } else if (kind === 'cross') {
      const id = typeof s.crossing === 'string' ? s.crossing : null;
      if (!id || !crossings.has(id)) drop('unknown crossing');
      else steps.push({ kind: 'cross', crossing: id, why: reason(s), how: how(s) });
    } else if (kind === 'travel') {
      const zone = typeof s.zone === 'string' && zones.get(s.zone.toLowerCase());
      if (!zone) drop('unknown zone');
      else if (steered({ zone })) drop('travel into what the steering leaves out');
      else steps.push({ kind: 'travel', zone, why: reason(s), how: how(s) });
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
  // A quest to pick up goes whole (never a pick-up without its work, nor its
  // work without the pick-up): any of its stops left out takes the others,
  // with the same reason; so does a quest in the log whose objective is left
  // out (its hand-in would wait for work never done) (as Route.CheckAnswer).
  const toPickUp = new Set([...stops.values()].filter((s) => s.kind === 'pickup').map((s) => s.quest));
  const outQuest = new Map();
  for (const e of leftOut) {
    const s = stops.get(e.stop);
    if (s && (toPickUp.has(s.quest) || s.kind === 'objective') && !outQuest.has(s.quest)) outQuest.set(s.quest, e.why);
  }
  if (outQuest.size) {
    const before = steps.length;
    steps = steps.filter((st) => { const s = st.stop && stops.get(st.stop); return !(s && outQuest.has(s.quest)); });
    if (steps.length < before) drop('left out with its quest', before - steps.length);
    for (const s of stops.values()) {
      if (outQuest.has(s.quest) && !leftOut.some((x) => x.stop === s.id)) leftOut.push({ stop: s.id, why: outQuest.get(s.quest) });
    }
  }
  const order = [...list(plan?.localOrder).map((st) => st?.stop).filter(Boolean), ...stops.keys()];
  let forgotten = 0;
  for (const id of order) {
    if (stops.has(id) && !seen.has(id) && !leftOut.some((x) => x.stop === id) && !steered(stops.get(id))) {
      seen.add(id);
      steps.push({ kind: stops.get(id).kind, stop: id, added: true });
      forgotten++;
    }
  }
  if (forgotten) drop('added: not in the AI\'s plan', forgotten);

  const grouped = repairGroupOrder(steps, stops);
  steps = grouped.steps;
  if (grouped.moved) drop('group order repaired', grouped.moved);
  const unplaced = repairUnplaced(steps, stops);
  steps = unplaced.steps;
  if (unplaced.moved) drop('no place: moved last', unplaced.moved);
  const repaired = repairOrder(steps, stops);
  steps = repaired.steps;
  if (repaired.moved) drop('order repaired', repaired.moved);
  const flown = addMissingFlights(steps, plan, stops, flights, crossings);
  steps = flown.steps;
  if (flown.added) drop('flight added', flown.added);

  let out = [];
  let hearthUsed = false;
  steps.forEach((st, i) => {
    const why = st.kind === 'hearth' ? hearthProblem(steps, i, plan, stops, flights, hearthUsed, crossings) : null;
    if (why) { drop(why); return; }
    if (st.kind === 'hearth') hearthUsed = true;
    out.push(st);
  });
  // Between stops on different continents: a crossing (as for flights).
  const crossed = addMissingCrossings(out, plan, stops, flights, crossings);
  out = crossed.steps;
  if (crossed.added) drop('crossing added', crossed.added);
  if (crossed.wrongSide) drop('crossing from the other side', crossed.wrongSide);
  if (crossed.added) {
    // A flight on from where the crossing arrives, by the same rule.
    const flownOn = addMissingFlights(out, plan, stops, flights, crossings);
    out = flownOn.steps;
    if (flownOn.added) drop('flight added', flownOn.added);
  }
  // At most MAX_STEPS steps, whole quests.
  const cut = cutWhole(out, stops, lim.maxSteps);
  if (cut.cut) drop('too many steps', cut.cut);
  let final = cut.steps;
  // "why" and "how" for the first TEXT_STEPS steps only: past them the
  // addon shows its own text.
  final.forEach((st, i) => { if (i >= lim.textSteps) { delete st.why; delete st.how; } });
  // The AI's order against the addon's own (Route:OnResult does the same):
  // its travel for the same stops (the addon's own without what the AI left
  // out), its zone changes, and the experience of the quests it does.
  let xpRates;
  let zoneCount;
  let travel;
  let xpOf;
  let ownCut = 0;
  if (plan?.travel && typeof plan.travel === 'object') {
    const own = [];
    for (const st of list(plan?.localOrder)) {
      if (st?.stop && stops.has(st.stop)) own.push({ kind: stops.get(st.stop).kind, stop: st.stop });
      else if (st?.kind === 'fly' && flights.has(Number(st.from)) && flights.has(Number(st.to))) own.push({ kind: 'fly', from: Number(st.from), to: Number(st.to) });
      else if (st?.kind === 'travel' && typeof st.zone === 'string' && zones.has(st.zone.toLowerCase())) own.push({ kind: 'travel', zone: zones.get(st.zone.toLowerCase()) });
      else if (st?.kind === 'cross' && crossings.has(st.crossing)) own.push({ kind: 'cross', crossing: st.crossing });
      else if (st?.kind === 'hearth' && plan?.hearth) own.push({ kind: 'hearth' });
    }
    // Under the player's steering, like with like: the addon's own order
    // without the stops (and the travel into the zones) the steer leaves
    // out, kept in its order and priced by the same time model from where
    // the character stands, over the play time the steer sets.
    let ownSteered = own;
    let rated = plan;
    if (steer) {
      const cutOwn = steerOrder(own, steered, stops, flights);
      ownSteered = cutOwn.steps;
      ownCut = cutOwn.stops;
      if (steer.horizonMinutes) rated = { ...plan, horizonMinutes: steer.horizonMinutes };
    }
    const tr = travelModel(plan);
    const cross = { crossings, hearth: readyHearth(plan) };
    const aiSeq = stopSeq(final, stops);
    const inAi = new Set(aiSeq.map((s) => s.id));
    const ownSeq = stopSeq(ownSteered, stops);
    // (The same stops: the addon's own order without those the AI left out.)
    const ownLike = ownSeq.filter((s) => inAi.has(s.id));
    const asSteps = (seq) => seq.map((s) => ({ stop: s.id }));
    const round1 = (v) => Math.floor(v * 10 + 0.5) / 10;
    const travelRaw = { ai: travelMinutes(aiSeq, plan?.at, flights, tr, cross), own: travelMinutes(ownLike, plan?.at, flights, tr, cross) };
    travel = { ai: round1(travelRaw.ai), own: round1(travelRaw.own) };
    zoneCount = { ai: zoneChanges(asSteps(aiSeq), plan, stops), own: zoneChanges(asSteps(ownLike), plan, stops) };
    xpOf = { ai: orderXp(aiSeq, plan, stops), own: orderXp(ownSeq, plan, stops) };
    xpRates = { ai: orderRate(final, rated, stops, flights, crossings), own: orderRate(ownSteered, rated, stops, flights, crossings) };
    let why = null;
    if (ownSeq.length) {
      if (zoneCount.ai > zoneCount.own) why = 'zones';
      else if (travelRaw.ai > travelRaw.own + travelMargin(travelRaw.own, lim) + 1e-9) why = 'travel';
      else if (xpOf.ai < xpOf.own * (1 - lim.aiLeftShare) - 1e-9) why = 'leftOut';
    }
    if (why) {
      xpRates.keptLocal = true;
      xpRates.why = why;
      drop({
        travel: 'AI order travels more: the route\'s own kept',
        zones: 'AI order changed zones more often: the route\'s own kept',
        leftOut: 'AI order leaves out too much: the route\'s own kept',
      }[why]);
      final = cutWhole(ownSteered, stops, lim.maxSteps).steps;
    }
  }
  if (steering?.dropped.length) drop('steering rule dropped', steering.dropped.length);
  return {
    steps: final,
    leftOut: xpRates?.keptLocal ? [] : leftOut,
    advice: plainText(answer?.advice, ADVICE_MAX) || undefined,
    dropped: [...dropped].map(([why, n]) => ({ why, n })),
    xpRates,
    travelMinutes: travel,
    zoneChanges: zoneCount,
    xp: xpOf,
    // The steering's rules as checked (the addon checks and keeps them), and what they took out.
    steer: steer ? { ...steer, ...(steering.dropped.length ? { dropped: steering.dropped } : {}) } : undefined,
    steerApplied: steer ? { ai: dropped.get('left out by the steering') || 0, own: ownCut } : undefined,
  };
}

const LANGUAGE = {
  en: 'Write "why", "leftOut" reasons, "advice" and the steer\'s "applied" in English. Use the quest, zone and flight point names exactly as they are in the data.',
  es: 'Write "why", "leftOut" reasons, "advice" and the steer\'s "applied" in Spanish (the player\'s game is in Spanish). Use the quest, zone and flight point names exactly as they are in the data (they are the Spanish names the player sees).',
};

// The instructions for the AI.
export function buildRouteSystem(lang = 'en', limits = CHECK_DEFAULTS) {
  const lim = { ...CHECK_DEFAULTS, ...limits };
  return `You plan a short questing route for a player of World of Warcraft: Forever (the original 2004 game, level cap 60). The game addon sends you, as JSON:
- "at": where the character stands (zone; x, y on the zone map from 0 to 100; c, wx, wy: continent and position in yards in the world, when known; "continent": its name), and "level";
- "stops": the places the route can visit. Each has an "id", a "kind" ("pickup": a quest available now, at its quest giver; "objective": where a quest in the log is done; "turnin": where it is handed in), the "quest" id, "title", "level", "zone", x, y and the world position, sometimes "giver"; "levelsAbove": the quest's level minus the character's; "xp": the experience it gives ("xpEstimated": true when it is not the game's own number at this level: estimated from its level and its kind of quest, or the game's number for another level, rescaled); "worth": the experience per minute the addon worked out for its quest, the creatures its work kills included (higher is better); "killXp": the experience of the creatures an objective's work kills; "minutes": the work there in minutes (killing, collecting, talking), travel not included; "predicted": true for a follow-up quest that is not available yet: it opens when the turn-in "opensAfter" (a stop id) is done; "complete": true for a quest ready to hand in; "started": true for a quest in the log with some of its objectives already done; "onWay": why a quest is in the route only because all its places are close to the route's other stops (for "elite", "dungeon", "above" and "rare": close to the character or to the objectives of the other quests; an "above" or "rare" quest's hand-in may be close to any stop) and it is worth the time: "green" (a green quest to pick up, 5 or more levels below the character, less experience), "elite" (an elite or group quest easy for the character, ${ELITE_EASY_BELOW} or more levels below), "dungeon" (a quest of the dungeon the character is in), "above" (a quest in the log above the player's level limit, taken only because it is right there) or "rare" (a quest in the log whose work needs a rare creature, which may not be there: taken only because it is right there); "continent": only for a stop on the other continent than the character's;
- "flights": the flight points the character knows, with "id", "name", "zone" and world position; "flightNearYou": the known one nearest the character; and each stop's "nearestFlight": the known flight point nearest it, with "yards" from it to the stop;
- "hearth": the hearthstone: where it is bound ("bind", "zone", world position when known) and "cooldownMin" (0 = ready);
- "crossings" (only when stops are on the other continent): the zeppelins and boats between the continents, each way its own "id", with its "kind", where it leaves ("from", "fromZone", world position c, wx, wy) and arrives ("to", "toZone", toC, toWx, toWy), and its "minutes" (the wait and the ride);
- "localOrder": the order the addon worked out (its time model, "travel"): area by area, by distance within each. Start from it: keep what works, and change what sends the player back and forth.
- "excluded": how many quests the addon left out (group and elite: not easy, or not on the way; dungeon: planned only while the character is inside that dungeon; raid and pvp: never planned; "repeat" (a repeatable quest already done), daily and weekly: never planned; "repeatable": every other repeatable quest, by the player's option "Skip repeatable quests"; "rep": quests that need a reputation the character doesn't have; "notOffered": quests their giver didn't offer when the player was there; "skipped": quests the player skipped by hand; grey: by the player's options; "green": green quests not on the way, or not worth the time; "noPlace": quests to pick up whose quest giver, work or hand-in the quest database gives no place for; "escort": escort quests, never planned; "rare": quests whose work needs a creature only rare ones give (one in the log may come with "onWay": "rare"); "split": quests to pick up whose work is also in zones this route doesn't go to; "needsItem": quests that need an item their giver doesn't hand over and the character doesn't have; "noSource": quests in the log that only need items the player makes or buys (no creature, object or vendor gives them), handed in once complete; "outOfReach": quests with a place the character can't reach on the ground now (behind a pass closed to them, such as the Timbermaw Hold tunnel below Unfriendly with Timbermaw Hold) and no known flight point past it), and "profession": quests that need a profession the character cannot use, or profession quests that name no rank (the player does those on their own). They are not sent: do not plan them.
- "levelCap": the hardest quests the player wants, in levels above the character (0 = any); harder ones are not sent, except a quest in the log with "onWay": "above".
- "greenBelow": green quests (5 or more levels below the character, above grey) the player wants planned like any other, down to this many levels below (0 = none); lower ones are sent only with "onWay": "green", or "elite": true. A quest in the log is sent whatever its colour.
- "zoneOutlook": the zones of this continent in the order the addon plans them ("order"; "inRoute" for this route's): their quest "levels", how many "quests", the "xp" they add up to, how far ("yards"), a "knownFlightPoint" in them, and "why" they are where they are. Each stop's "zoneOrder" is its zone's place in that order.
- "notInRoute": what the addon kept for a later route (other continents, farther zones). Do not plan it; you may name it in the advice.
- "mostWorkElsewhere" (only when this continent has little left): the other continent where most of the player's quests are ("continent", how many "quests", how many "toHandIn"). You may say so in the advice; never invent stops there.
- "playerNotes" (only when the player wrote some): the player's steering of this route, in their own words. It is limited to zones, quests, play time and the order: which zones to avoid or stay in, which quests to skip (by name, by their quest giver or by a part of their title), how long they will play, what to do first. Follow it as far as a route can. Anything else (other players, what happens in the world, anything that is not routing) is not something a route can do: say so in the steer's "applied".
- "steer" (only with "playerNotes", when the addon already turned these same notes into rules): send it back unchanged.
- "zoneNames" (only with "playerNotes"): the zones the steer may name.
- A stop's "needs": what its quest asks for, from the quest database: "targets" (creatures to kill, objects to use, items to collect and what they come from, "x10" when the count is known), "area" (an id: stops with the same id are done in the same place) and "group".
- "groups": quests that share work: they need the same creatures, objects or items, or are done in the same area. Each has its "pickups" and "objectives" (stop ids), its "area" and the "sharedTargets".
- "horizonMinutes": the plan's length, what the addon's own order takes; "rested": the experience still doubled by rest (the creatures' experience counts double up to it); "planMinutes", "planXp" and "planXpPerHour": what the addon's own order ("localOrder") takes and gives (a plan is 45 minutes to three hours long: the addon stops where nothing left is worth it beside the rest of the plan, or where the quests in reach run out); "travel": the addon's time model for the legs between stops ("yardsPerSecond" on the ground, "roadFactor" for the way around, and between zones the way goes through the places where they connect, so a straight line across a mountain range is longer than it looks; a flight between two known flight points, one among the "flightCandidates" known ones nearest each end (the pair that takes the fewest minutes), taken when the leg is "flyMinYards" or longer on the ground and the walks to and from the flight points, the flight and "flightFixedMinutes" take less time than the way on the ground (when "flyCut" is given instead: when the leg is "flyMinYards" or longer and walking to and from the flight points cuts it by "flyCut", or "flyCutSameZone" within one zone): its minutes along the game's own flight paths ("flightTimes", when given: [from id, to id, minutes]), else the straight line x "flightBend" at "flightYardsPerSecond", plus "flightFixedMinutes"; and "zoneChangeMinutes" more for every leg into another zone).
The stops are already chosen: the quests worth the most experience per minute from here, by their worth, the creatures their work kills included, for about "planMinutes" minutes of play. Your job is their order.

## Rules
- Use only the stops, flight points and zones in the data. Never invent a quest, an NPC, a place or a flight point.
- A quest is picked up before its objective, and its objective is done before it is handed in.
- Every quest to pick up comes with its work: its objective and its hand-in (a quest with nothing to do but hand it in has only its hand-in). Never pick up a quest whose work this route does not do: leave out its pick-up, objective and hand-in together.
- Put quests 2 or more levels above the character late in their hub (the character may have levelled by then), unless they are "started": finish those where the route already is.
- Order the whole route, every stop, preferring to finish a hub before leaving it: pick up its quests together, do their work, hand them in, then take the follow-ups there.
- Come back to a zone you left only to hand a quest in on the way.
- When the current hub runs dry, move on to the next one, across the sea too, by the "crossings" given: the stops on the other continent are new hubs, never drop them to stay where you are. Among equal choices, lower-level zones first (the order of "zoneOutlook").
- Name the next zone in the advice from "zoneOutlook" (the first one not in this route), not from memory.
- Group stops that share an area: objectives and turn-ins close together go in one pass.
- Every quest in the stops can be done alone, except those with "onWay" "elite" or "dungeon". A quest with "onWay" is in the route only because its places are close to other stops: do its stops next to those stops, and never make a detour for it.
- "elite": true: an elite or group quest ${ELITE_PLAIN_BELOW} or more levels below the character, planned like any other by the player's option. It can be done alone, but its creatures may hit harder and take longer: never call it easy or quick.
- A stop with "lastChance": true is a quest that loses its value at the character's next level (it turns green or grey, or the game stops offering it): keep it in the order, before the character levels.
- A stop with "classQuest": true is one of the character's own class quests: it may earn less than the others, because it is planned for what it teaches or gives. Never leave it out for its experience.
- A pick-up with "xpNeededBefore" goes only after stops that give at least that much experience ("xp" handed in, "killXp"), or leave its quest out whole.
- Quests of one group are all picked up before the group's area is worked (kills made before a quest is picked up do not count for it), then their objectives are done together in one pass, then they are handed in. A group's pick-up never comes after one of its objectives.
- Before leaving a town or camp with several quest givers, pick up every quest there that the route will do.
- For a long leg, prefer a flight between two known flight points: a "fly" step with their ids. Only flight points in "flights".
- The distances in the data are straight lines, and zones only connect through certain passes: the way on the ground is longer. When a known flight point is in or near the destination's zone and the leg is long, the route MUST have a "fly" step to it rather than a ground leg.
- Cross to the other continent only by the "crossings" given: a "cross" step with its id, put between the last stop on one continent and the first on the other, leaving from where the route stands. Its "minutes" count, and so does the way to where it leaves: cross once this side's work is done, at most ${lim.crossMax} times (there and back). The hearthstone, when it is bound on the other continent and ready, may take the place of one crossing.
- The addon works out the way between your stops again by its time model (a flight where it is quicker, the crossings, the hearthstone to the other continent when it is bound there and "cooldownMin" is 0): your "fly", "cross", "hearth" and "travel" steps say the way you mean, and their "how" is kept where the addon's way is the same. Never use the hearthstone just to go back and hand quests in: that is the player's choice.
- At most ${lim.maxSteps} steps: the current hub, then the hubs and chains the stops lead to. If it is time to move on to another zone after this, say which in the advice.
- Your order is checked with "travel": it is not used when its travel (the ways between its stops, flights, crossings and the hearthstone) takes more than ${lim.aiTravelMin} minutes or ${Math.round(lim.aiTravelShare * 100)}% (whichever is more) longer than the travel of "localOrder" for the same stops, when it changes zones more often than "localOrder", or when it gives more than ${Math.round(lim.aiLeftShare * 100)}% less experience. Shorter travel and a hub's quests done together win.
- Use the chains: a "predicted" pick-up comes right after the turn-in in its "opensAfter", at the same quest giver or close by. Never invent a follow-up that is not in the stops.
- In "how", say "fly" only for a flight step, and "on foot or mount" for ground travel; never a bare "ride" for a leg a flight covers. When a stop's nearest flight point is one the character does not know (not in "flights"), "how" may say to pick it up on arrival.
- For every step, "how": one or two short sentences on the way there from the step before: which road or landmark to follow, a flight between two known flight points, a boat or zeppelin and where it leaves from, an entrance that is easy to miss. Flight points only from "flights", boats and zeppelins only from "crossings". A portal only when you are sure it exists in the original game. No invented NPCs or places: when unsure, give the direction and what to look for.
- Do not leave out stops for their worth: the addon already chose them by worth, the creatures their work kills included. Leave a stop out only when your order can't hold it (for example past ${lim.maxSteps} steps), in "leftOut" with a short reason; a quest goes whole (its pick-up, objective and hand-in together; a quest in the log's objective with its hand-in). A stop you neither use nor leave out is added at the end by the addon.
- With "playerNotes", answer with a "steer" too: "avoidZones" (zones to leave out) and "onlyZones" (only when the player asks to stay within some zones), with names exactly as "zoneNames" or the stops give them; "avoidGivers" (the names of quest givers whose quests the player wants to skip, as the player or the stops write them) and "avoidTitles" (the titles of quests the player wants to skip, or the part of a title several quests share, such as "Feralas Mission"), each at least ${lim.steerNameMin} characters: fill them from the notes even when none of those quests is in the stops, because the addon applies them to every later plan, to quests that are not in this one; "avoidQuests" (the ids of quests in the stops the player wants to skip: only quests in the stops; to skip quests by their giver or their title, later ones too, use "avoidGivers" or "avoidTitles"); "horizonMinutes" (only when the player says how long they will play, ${lim.steerMinMinutes} to ${lim.steerMaxMinutes}); and "applied": one short sentence saying what is skipped and avoided, and what a route can't do (for example "Skipping quests from Field Captain Arunnel. Avoiding Blasted Lands. The route can't see other players."). Leave out any field the notes don't ask for. A wish about what to do first ("do Searing Gorge first") goes into your order of steps, not into "steer". Without "playerNotes", no "steer". The addon leaves every stop the steer excludes out of your order and out of its own, and plans at most the steer's "horizonMinutes" of play.
- ${LANGUAGE[lang] || LANGUAGE.en}

## Answer
Only one JSON object, no other text:
{"steps":[...],"leftOut":[{"stop":"<id>","why":"..."}],"advice":"...","steer":{"avoidZones":["..."],"onlyZones":["..."],"avoidGivers":["..."],"avoidTitles":["..."],"avoidQuests":[0],"horizonMinutes":0,"applied":"..."}}
("steer" only with "playerNotes", and only the fields the notes ask for.)
Steps, in order:
- {"kind":"pickup"|"objective"|"turnin","stop":"<stop id>","why":"...","how":"..."}
- {"kind":"fly","from":<flight point id>,"to":<flight point id>,"why":"...","how":"..."}
- {"kind":"hearth","why":"...","how":"..."}
- {"kind":"cross","crossing":"<crossing id>","why":"...","how":"..."}
- {"kind":"travel","zone":"<a zone name from the data>","why":"...","how":"..."}
"why": 10 words at most, saying why this step comes here. "how": 35 words at most. Give "why" and "how" only for the first ${lim.textSteps} steps; after them, only "kind" and "stop" (or "from" and "to", "crossing", or "zone"): the addon shows its own text there. "leftOut" reasons: 10 words at most. "advice": one or two sentences, for example when to move on and to which zone.`;
}

// The message with the data.
// The flights' minutes ("travel"."flightTimes") stay in what the AI is shown
// up to this many (11 flight points each way, about 2 KB); more are only for
// the check (checkPlan), which reads them from the plan itself.
export const FLIGHT_TIMES_SHOWN = 110;

// The `n` flight points of `flights` nearest the character (`at`; those on
// another continent or with no place last, then by id), in their own order.
export function nearestShown(flights, at, n) {
  const all = list(flights);
  if (all.length <= n) return all;
  const ranked = all.map((f, i) => {
    const d = f && at ? yards(at, f) : null;
    return { i, id: Number(f?.id) || 0, d: d != null && Number.isFinite(d) ? d : Infinity };
  });
  ranked.sort((x, y) => (x.d !== y.d ? x.d - y.d : x.id - y.id));
  const keep = new Set(ranked.slice(0, n).map((e) => e.i));
  return all.filter((_, i) => keep.has(i));
}

export function buildRouteMessage(plan, character = {}) {
  const who = {
    name: character.name, level: character.level ?? plan.level, class: character.class, race: character.race, faction: character.faction,
  };
  // (The ground data, "travel"."ground", is only for the check: never shown.
  // With it, a flight is taken by minutes, and "flyCut" and
  // "flyCutSameZone", the rule without it, would only mislead.)
  let shown = plan;
  const tv = plan?.travel;
  if (tv && typeof tv === 'object' && (tv.ground !== undefined || tv.straightYardsPerSecond !== undefined
    || list(tv.flightTimes).length > FLIGHT_TIMES_SHOWN)) {
    const { flightTimes, ground, straightYardsPerSecond, ...travel } = tv;
    if (flightTimes !== undefined && list(flightTimes).length <= FLIGHT_TIMES_SHOWN) travel.flightTimes = flightTimes;
    if (groundGraph(ground)) { delete travel.flyCut; delete travel.flyCutSameZone; }
    shown = { ...plan, travel };
  }
  // (Every known flight point comes, for the check; the AI is shown the
  // "maxFlights" nearest the character, in the order sent.)
  if (plan?.maxFlights !== undefined || list(plan?.flights).length > FLIGHTS_SHOWN) {
    const { maxFlights, ...rest } = shown;
    shown = Array.isArray(plan?.flights)
      ? { ...rest, flights: nearestShown(plan.flights, plan.at, Number(maxFlights) > 0 ? Number(maxFlights) : FLIGHTS_SHOWN) } : rest;
  }
  // (The check's limits, "check", are for the check only: never shown.)
  if (shown?.check !== undefined) {
    const { check, ...rest } = shown;
    shown = rest;
  }
  // (The player's own words: plain text, as long as the addon lets them be.)
  if (typeof plan?.playerNotes === 'string') shown = { ...shown, playerNotes: plainText(plan.playerNotes, 300) || undefined };
  // (An addon that sends "onWay" also sends "greenOnWay" for an older app:
  // the AI is told of "onWay" only.)
  if (list(plan?.stops).some((s) => s && s.onWay !== undefined && s.greenOnWay !== undefined)) {
    shown = { ...shown, stops: list(plan.stops).map((s) => (s && s.onWay !== undefined && s.greenOnWay !== undefined ? (({ greenOnWay, ...rest }) => rest)(s) : s)) };
  }
  return `Character: ${JSON.stringify(who)}\n\nRoute data:\n${JSON.stringify(shown)}`;
}

// The route's limits from config.json's "route": a saved value smaller than
// the default (an older default, or a hand edit made before the route grew)
// gives way to the default; a larger one is the player's choice and stays.
export function routeLimits(saved) {
  const out = { ...DEFAULTS.route };
  for (const k of Object.keys(DEFAULTS.route)) {
    const v = Number(saved?.[k]);
    if (Number.isFinite(v) && v > out[k]) out[k] = v;
  }
  return out;
}

// The chat's AI with the route's own room for an answer and patience
// (config "route"): the output limit reaches the Claude API (max_tokens), the
// OpenAI-compatible API (max_completion_tokens or max_tokens, providers.js)
// and Claude Code (CLAUDE_CODE_MAX_OUTPUT_TOKENS). Codex has no output limit
// to set: only the timeout applies there. No web search: everything the AI
// needs is in the data.
export function routeConfig(cfg = {}) {
  const r = routeLimits(cfg.route);
  return {
    ...cfg,
    webSearch: false,
    timeoutMs: r.timeoutMs,
    anthropic: { ...(cfg.anthropic || {}), maxTokens: r.maxTokens },
    openai: { ...(cfg.openai || {}), maxTokens: r.maxTokens },
    claudeCode: { ...(cfg.claudeCode || {}), maxTokens: r.maxTokens },
    codex: { ...(cfg.codex || {}) },
  };
}

// What is added to the message when a first answer was cut off.
export const RETRY_NOTE = `Your previous answer was too long and was cut off. Answer again, shorter: at most ${RETRY_STEPS} steps, "why" and "how" only for the first ${RETRY_TEXT_STEPS} steps, "why" of 6 words at most, "how" of 20 words at most, and at most 5 entries in "leftOut".`;

// One line for the app's log about an answer that was not used: enough to
// tell a cut-off answer from one that was not JSON. Only its end is shown.
export function unusedLine(reply, attempt) {
  const text = String(reply?.text || '');
  const cut = reply?.truncated ? 'yes (the provider said so)' : opensUnclosed(text) ? 'probably (an object never closed)' : 'no';
  return `Route: answer ${attempt} not used. ${text.length} characters, cut off: ${cut}, ends with: ${text.replace(/[\r\n]+/g, ' ').slice(-120)}`;
}

const sumUsage = (a, b) => (a && b ? { input: a.input + b.input, cached: a.cached + b.cached, output: a.output + b.output } : a || b || null);

// The plugin: createRoute({ ask }) -> { name, handle(req, env) }. `ask` is
// the provider call (providers.js), replaceable in tests.
//
// At most two requests: when the first answer was cut off by the output limit
// (the provider said so, or its JSON never closes), it is asked once more
// for a shorter route; any other unusable answer is not asked again.
export function createRoute({ ask = askProvider } = {}) {
  return {
    name: ROUTE_PLUGIN,
    async handle(req, env = {}) {
      const plan = req.context?.route_plan;
      if (!plan || typeof plan !== 'object' || !Array.isArray(plan.stops)) throw err('routeNoPlan');
      const lang = env.lang || 'en';
      const cfg = routeConfig(env.cfg || {});
      // (The addon's own limits in the rules: checkLimits.)
      const system = buildRouteSystem(lang, checkLimits(plan));
      const message = buildRouteMessage(plan, req.context?.character || {});
      let usage = null;
      let cutOff = false;
      for (let attempt = 1; attempt <= 2; attempt++) {
        const content = attempt === 1 ? message : `${message}\n\n${RETRY_NOTE}`;
        let reply;
        try {
          reply = await ask(cfg, system, [{ role: 'user', content }], req);
        } catch (e) {
          // Claude Code and an OpenAI-compatible API without any text say it as an error.
          if (!e?.truncated) throw e;
          reply = { text: '', truncated: true };
        }
        usage = sumUsage(usage, reply.usage || null);
        const json = extractJson(reply.text);
        if (json && Array.isArray(json.steps)) {
          const checked = checkPlan(json, plan);
          const dropped = checked.dropped.reduce((n, d) => n + d.n, 0);
          if (checked.dropped.length) env.log?.(`Route: the check changed ${dropped}: ${checked.dropped.map((d) => `${d.why} (${d.n})`).join(', ')}`);
          return {
            text: t('routePlanned', { steps: checked.steps.length, dropped }),
            data: checked,
            model: reply.model,
            usage,
          };
        }
        env.log?.(unusedLine(reply, attempt));
        cutOff = !!reply.truncated || opensUnclosed(reply.text);
        if (!cutOff) break;
      }
      throw err(cutOff ? 'routeTooLong' : 'routeUnusable');
    },
  };
}
