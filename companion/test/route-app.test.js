// The quest route in the app (route.js): the prompt, the check on the AI's
// answer, the plugin, and the whole round trip through the real addon
// (Route.lua and Plugins.lua over the invisible voice) and back.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadConfig, wowPaths } from '../src/config.js';
import { install } from '../src/install.js';
import { handlePluginRequest, parseRequest } from '../src/watcher.js';
import { createAssembler } from '../src/voice-inbox.js';
import { createPlugins } from '../src/plugins.js';
import { runInLang } from '../src/i18n.js';
import {
  ADVICE_MAX, HEARTH_MIN_YARDS, MAX_STEPS, REASON_MAX, buildRouteMessage, buildRouteSystem, checkPlan, createRoute, extractJson,
  CHECK_DEFAULTS, checkLimits, orderRate, TEXT_STEPS, AI_TRAVEL_MIN, AI_TRAVEL_SHARE, AI_LEFT_SHARE, HEARTH_READY_MIN, CROSS_MAX,
  STEER_MIN_MINUTES, STEER_MAX_MINUTES, STEER_LIST_MAX, STEER_NAME_MIN, STEER_NAME_MAX, ELITE_EASY_BELOW, ELITE_PLAIN_BELOW, FLY_MIN, FLY_CUT, FLIGHTS_SHOWN,
} from '../src/route.js';
import { runLua } from './helpers.js';
import { BOOT, ROUTE_FILES, ROUTE_PRELUDE } from './route-game.js';

// What the addon sends (Route:Payload), small: Ashenvale and the Barrens.
const at = (zone, wx, wy) => ({ zone, c: 1, wx, wy });
const PLAN = () => ({
  v: 1,
  level: 25,
  at: { ...at('Ashenvale', 2000, 2000), x: 50, y: 50 },
  stops: [
    { id: 't6571', kind: 'turnin', quest: 6571, title: 'Warsong Supplies', ...at('Ashenvale', 2400, 2000) },
    { id: 'p100', kind: 'pickup', quest: 100, title: 'Wood for the Front', ...at('Ashenvale', 2400, 2000) },
    { id: 'o850', kind: 'objective', quest: 850, title: 'Kolkar Leaders', ...at('The Barrens', 1600, 8800) },
    { id: 't850', kind: 'turnin', quest: 850, title: 'Kolkar Leaders', ...at('The Barrens', 2060, 9212) },
    { id: 'p851', kind: 'pickup', quest: 851, title: 'Barrens Errand', ...at('The Barrens', 2060, 9212) },
    { id: 'p50', kind: 'pickup', quest: 50, title: 'Orgrimmar Errand', ...at('Orgrimmar', 9800, 6400) },
    { id: 't51', kind: 'turnin', quest: 51, title: 'Orgrimmar Delivery', ...at('Orgrimmar', 9800, 6400) },
  ],
  flights: [
    { id: 1, name: 'Splintertree Post, Ashenvale', ...at('Ashenvale', 2800, 2400) },
    { id: 2, name: 'Crossroads, The Barrens', ...at('The Barrens', 2000, 9200) },
  ],
  hearth: { bind: 'Orgrimmar', ...at('Orgrimmar', 9800, 6400), cooldownMin: 0 },
  localOrder: [
    { kind: 'turnin', stop: 't6571' }, { kind: 'pickup', stop: 'p100' }, { kind: 'fly', from: 1, to: 2 },
    { kind: 'objective', stop: 'o850' }, { kind: 'turnin', stop: 't850' }, { kind: 'pickup', stop: 'p851' },
    { kind: 'pickup', stop: 'p50' }, { kind: 'turnin', stop: 't51' },
  ],
  excluded: { group: 1 },
  questie: true,
});
const order = (r) => r.steps.map((s) => `${s.kind}:${s.stop ?? s.zone ?? (s.from ? `${s.from}>${s.to}` : '')}${s.added ? '+' : ''}`).join(',');
const dropped = (r) => Object.fromEntries(r.dropped.map((d) => [d.why, d.n]));

test('the check drops stops, flight points and zones that were not sent, and keeps the rest', () => {
  const r = checkPlan({
    steps: [
      { kind: 'turnin', stop: 't6571', why: 'Right here.' },
      { kind: 'pickup', stop: 'p100' },
      { kind: 'pickup', stop: 'p404', why: 'Invented' },
      { kind: 'objective', stop: 'p100' },
      { kind: 'fly', from: 1, to: 9 },
      { kind: 'fly', from: 2, to: '2' },
      { kind: 'fly', from: '1', to: 2, why: 'Long leg.' },
      { kind: 'travel', zone: 'Atlantis' },
      { kind: 'travel', zone: 'the barrens' },
      { kind: 'objective' },
      { kind: 'teleport' },
      'nonsense',
      { kind: 'objective', stop: 'o850' }, { kind: 'turnin', stop: 't850' }, { kind: 'pickup', stop: 'p851' },
    ],
    leftOut: [{ stop: 'p50', why: 'Another zone.' }, { stop: 't51', why: 'Later.' }, { stop: 'zzz', why: 'x' }],
    advice: 'Move on to Stonetalon after this.',
  }, PLAN());
  assert.equal(order(r), 'turnin:t6571,pickup:p100,fly:1>2,travel:The Barrens,objective:o850,turnin:t850,pickup:p851');
  assert.deepEqual(dropped(r), {
    'unknown stop': 2, duplicate: 1, 'unknown flight point': 1, 'same flight point': 1, 'unknown zone': 1, 'unknown kind': 1, 'not a step': 1,
  });
  assert.equal(r.steps[2].why, 'Long leg.');
  assert.equal(r.steps[2].from, 1, 'flight ids as numbers');
  assert.deepEqual(r.leftOut, [{ stop: 'p50', why: 'Another zone.' }, { stop: 't51', why: 'Later.' }]);
  assert.equal(r.advice, 'Move on to Stonetalon after this.');
});

test('the check repairs each quest\'s order and adds what the AI forgot, in the local order, marked', () => {
  const r = checkPlan({
    steps: [
      { kind: 'turnin', stop: 't850', why: 'First?' },
      { kind: 'objective', stop: 'o850' },
      { kind: 'pickup', stop: 'p851' },
    ],
  }, PLAN());
  // The turn-in waits for its objective; the forgotten stops come after, in the addon's order.
  // (The ground legs between the Barrens and Ashenvale get their flights: see the flight test.)
  assert.equal(order(r), 'fly:1>2+,objective:o850,turnin:t850,pickup:p851,fly:2>1+,turnin:t6571+,pickup:p100+,pickup:p50+,turnin:t51+');
  assert.deepEqual(dropped(r), { "added: not in the AI's plan": 4, 'order repaired': 1, 'flight added': 2 });
});

test('the hearthstone: kept for a long skip with quest work at the bind point, dropped otherwise', () => {
  const hearthAfter = (before, after, change = (p) => p) => checkPlan({
    steps: [...before.map((stop) => ({ stop })), { kind: 'hearth', why: 'Skip the run.' }, ...after.map((stop) => ({ stop }))],
    leftOut: PLAN().stops.map((s) => ({ stop: s.id, why: 'x' })),
  }, change({ ...PLAN(), flights: [] })); // (no flight points: only the hearthstone's rules here)
  // From the Barrens to Orgrimmar (about 8,000 yards), to pick up there.
  const ok = hearthAfter(['o850'], ['p50', 't51']);
  assert.equal(order(ok), 'objective:o850,hearth:,pickup:p50,turnin:t51');
  assert.equal(ok.steps[1].why, 'Skip the run.');
  // Not ready (more than 5 minutes left).
  assert.deepEqual(dropped(hearthAfter(['o850'], ['p50'], (p) => ({ ...p, hearth: { ...p.hearth, cooldownMin: 12 } }))), { 'hearthstone not ready': 1 });
  // Ready in 5 minutes: counts as ready.
  assert.deepEqual(dropped(hearthAfter(['o850'], ['p50'], (p) => ({ ...p, hearth: { ...p.hearth, cooldownMin: 5 } }))), {});
  // No hearthstone in the bags.
  assert.deepEqual(dropped(hearthAfter(['o850'], ['p50'], (p) => ({ ...p, hearth: { ...p.hearth, missing: true } }))), { 'hearthstone not ready': 1 });
  // Where it is bound is not known.
  assert.deepEqual(dropped(hearthAfter(['o850'], ['p50'], (p) => ({ ...p, hearth: { bind: 'Orgrimmar', cooldownMin: 0 } }))), { 'bind place unknown': 1 });
  // Only turn-ins at the bind point: handing quests in is the player's call.
  assert.deepEqual(dropped(hearthAfter(['o850'], ['t51'])), { 'only turn-ins at the bind point': 1 });
  // Nothing to do there.
  assert.deepEqual(dropped(hearthAfter(['o850'], ['t850'])), { 'nothing to do at the bind point': 1 });
  // Not a long skip: within the bind zone, or closer than the threshold.
  assert.deepEqual(dropped(hearthAfter(['p50'], ['t51'])), { 'not a long skip': 1 });
  const near = (p) => ({ ...p, hearth: { ...p.hearth, zone: 'Durotar', wx: 1600 + HEARTH_MIN_YARDS - 100, wy: 8800 } });
  assert.deepEqual(dropped(hearthAfter(['o850'], ['p50'], near)), { 'not a long skip': 1 });
  // No world positions to measure with: not kept.
  const blind = (p) => ({ ...p, stops: p.stops.map(({ wx, ...s }) => s), at: { zone: 'Ashenvale' } });
  assert.deepEqual(dropped(hearthAfter(['o850'], ['p50'], blind)), { 'not a long skip': 1 });
  // From the character's position when it is the first step; another continent counts as long.
  const otherContinent = (p) => ({ ...p, hearth: { ...p.hearth, c: 0 } });
  assert.equal(order(hearthAfter([], ['p50'], otherContinent)), 'hearth:,pickup:p50');
  // Once per route.
  const twice = checkPlan({
    steps: [{ stop: 'o850' }, { kind: 'hearth' }, { stop: 'p50' }, { kind: 'hearth' }, { stop: 'p100' }],
    leftOut: PLAN().stops.map((s) => ({ stop: s.id })),
  }, PLAN());
  assert.equal(dropped(twice)['hearthstone used already'], 1);
});

test('reasons and advice are short plain text; the route is at most MAX_STEPS long', () => {
  const long = 'word '.repeat(80);
  const r = checkPlan({
    steps: [{ stop: 't6571', why: `**Bold** |cffff0000red|r {{item:1|x}}\nnext ${long}` }],
    advice: long,
  }, PLAN());
  assert.ok(r.steps[0].why.length <= REASON_MAX);
  assert.match(r.steps[0].why, /^Bold red item:1x next word/);
  assert.ok(r.steps[0].why.endsWith('...'));
  assert.ok(r.advice.length <= ADVICE_MAX);
  const many = { ...PLAN(), stops: Array.from({ length: 80 }, (_, i) => ({ id: `p${i}`, kind: 'pickup', quest: i, zone: 'Ashenvale' })), localOrder: [] };
  const capped = checkPlan({ steps: many.stops.map((s) => ({ stop: s.id })) }, many);
  assert.equal(capped.steps.length, MAX_STEPS);
  assert.equal(dropped(capped)['too many steps'], 80 - MAX_STEPS);
});

test('the JSON is found in an answer with words around it', () => {
  assert.deepEqual(extractJson('Here is the route:\n```json\n{"steps":[{"stop":"p1"}],"advice":"Go {north}",}\n```\nEnjoy!'), {
    steps: [{ stop: 'p1' }], advice: 'Go {north}',
  });
  assert.equal(extractJson('no json here'), null);
});

test('the prompt states the rules, in the player\'s language', () => {
  const en = buildRouteSystem('en');
  for (const rule of [
    /Never invent a quest, an NPC, a place or a flight point/,
    /picked up before its objective, and its objective is done before it is handed in/,
    /Group stops that share an area/,
    /Before leaving a town or camp/,
    /prefer a flight between two known flight points/,
    /Never use the hearthstone just to go back and hand quests in/,
    /At most 60 steps: the current hub, then the hubs and chains the stops lead to/,
    /it is not used when its travel \(the ways between its stops, flights, crossings and the hearthstone\) takes more than 2 minutes or 10% \(whichever is more\) longer than the travel of "localOrder" for the same stops, when it changes zones more often than "localOrder", or when it gives more than 10% less experience/,
    /a "predicted" pick-up comes right after the turn-in in its "opensAfter"/,
    /Only one JSON object/,
  ]) assert.match(en, rule);
  assert.match(en, /in English/);
  assert.match(buildRouteSystem('es'), /in Spanish/);
  const msg = buildRouteMessage(PLAN(), { name: 'Thrall', level: 25, class: 'Paladin' });
  assert.match(msg, /^Character: \{"name":"Thrall","level":25,"class":"Paladin"\}/);
  assert.match(msg, /"id":"t6571"/);
});

test('the plugin asks the chosen AI without web search, checks the answer, and says what it did', async () => {
  const calls = [];
  const ask = async (cfg, system, messages, req) => {
    calls.push({ cfg, system, messages, req });
    return { text: 'Sure! {"steps":[{"kind":"pickup","stop":"p100","why":"Grab it first."},{"kind":"turnin","stop":"t6571"},{"kind":"pickup","stop":"nope"}],"leftOut":[{"stop":"p50","why":"Far."},{"stop":"t51","why":"Far."}],"advice":"Then go to Stonetalon."}', model: 'Test AI', usage: { input: 100, cached: 0, output: 50 } };
  };
  const route = createRoute({ ask });
  const logs = [];
  const req = { id: '1', question: 'Plan', ext: { name: 'route', kind: 'plan' }, context: { route_plan: PLAN(), character: { name: 'Thrall', level: 25 } } };
  const out = await runInLang('en', () => route.handle(req, { cfg: { provider: 'anthropic', webSearch: true }, lang: 'es', log: (m) => logs.push(m) }));
  assert.equal(calls[0].cfg.webSearch, false);
  assert.equal(calls[0].cfg.provider, 'anthropic');
  assert.match(calls[0].system, /in Spanish/);
  assert.match(calls[0].messages[0].content, /"title":"Warsong Supplies"/);
  assert.equal(order(out.data), 'pickup:p100,turnin:t6571,fly:1>2+,objective:o850+,turnin:t850+,pickup:p851+');
  assert.equal(out.data.advice, 'Then go to Stonetalon.');
  assert.equal(out.text, 'Route planned: 6 steps (5 dropped or repaired by the check).');
  assert.equal(out.model, 'Test AI');
  assert.deepEqual(out.usage, { input: 100, cached: 0, output: 50 });
  assert.ok(logs.some((l) => /unknown stop \(1\)/.test(l)));
  // No route in the request, or no usable answer: an error the addon shows.
  await assert.rejects(route.handle({ context: {} }, {}), /No route data arrived/);
  const prose = createRoute({ ask: async () => ({ text: 'I would go north first.', model: 'x' }) });
  await assert.rejects(prose.handle(req, {}), /did not answer with a route/);
  assert.equal(typeof createPlugins().route.handle, 'function');
});

// Game to app and back -------------------------------------------------------------

const tempWow = () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'faic-route-'));
  fs.mkdirSync(path.join(dir, 'Interface', 'AddOns'), { recursive: true });
  return dir;
};

function heard(spoken) {
  const assembler = createAssembler();
  let payload = null;
  for (const text of spoken) payload = assembler.add(text) || payload;
  assert.ok(payload, 'the spoken parts make a complete frame');
  return parseRequest(payload);
}

test('game to app and back: "Plan again" sends the stops, the AI\'s order comes back checked twice', async (t) => {
  const wow = tempWow();
  t.after(() => fs.rmSync(wow, { recursive: true, force: true }));
  const cfg = { ...loadConfig(path.join(os.tmpdir(), 'no-config.json')), wowDir: wow, slots: 2, signals: 5, provider: 'echo' };
  const p = install(cfg, { log: () => {}, resetState: false });

  // In the game: plan, which shows the local order and asks the AI.
  const sent = JSON.parse(runLua(BOOT + `
    local r = PLAN(false)
    for i = 1, 300 do
      if r.ai and r.ai.state == "asking" and not ns.Core.working then break end
      RUN_FRAMES(1)
    end
    RESULT = ns.Json.Encode({ spoken = SPOKEN, ai = r.ai, order = KINDS(r), source = ns.Route:SourceText(r), saved = SERIALIZE(ForeverAICompanion_DB) })
  `, {}, ROUTE_FILES, ROUTE_PRELUDE));
  assert.equal(sent.ai.state, 'asking');
  assert.match(sent.source, /asking the AI for a better order/);
  const req = heard(sent.spoken);
  assert.equal(req.id, sent.ai.id);
  assert.deepEqual(req.ext, { name: 'route', kind: 'plan', v: 1 });
  assert.equal(req.question, 'Plan my questing route');
  const plan = req.context.route_plan;
  assert.deepEqual(plan.stops.map((s) => s.id), ['t6571', 'p100', 't100', 'o850', 't850', 'p851', 't851']);
  assert.deepEqual(plan.stops[0], { id: 't6571', kind: 'turnin', quest: 6571, title: 'Warsong Supplies', level: 25, zone: 'Ashenvale', x: 60, y: 50, c: 1, wx: 2400, wy: 2000, xp: 900, giver: "Kuray'bin", complete: true, levelsAbove: 0, worth: 547.8, minutes: 0.5,
    nearestFlight: { id: 1, name: 'Splintertree Post, Ashenvale', yards: 566 }, zoneOrder: 1 });
  assert.deepEqual(plan.flights.map((f) => f.id), [1, 2, 3]);
  assert.deepEqual(plan.hearth, { bind: 'Orgrimmar', zone: 'Orgrimmar', cooldownMin: 0 });
  assert.equal(plan.localOrder.length, 8);
  assert.deepEqual(plan.localOrder[3], { kind: 'fly', from: 1, to: 2 });
  assert.equal(plan.level, 25);
  assert.equal(plan.at.zone, 'Ashenvale');
  // The plan's length: what the AI's order and the addon's own are rated over.
  assert.ok(plan.horizonMinutes >= plan.planMinutes && plan.horizonMinutes - plan.planMinutes <= 1, `${plan.horizonMinutes} ${plan.planMinutes}`);
  assert.equal(plan.maxSteps, 60);
  assert.equal(plan.textSteps, 25);
  assert.equal(plan.travel.yardsPerSecond, 7);
  assert.equal(plan.travel.flightYardsPerSecond, 30);
  assert.ok(plan.planMinutes > 0 && plan.planXpPerHour > 0);
  assert.deepEqual(plan.excluded, { group: 1, dungeon: 1, grey: 2 });
  assert.equal(req.context.character.name, 'Thrall');
  assert.deepEqual(Object.keys(req.context).filter((k) => k !== 'diagnostics').sort(), ['character', 'route_plan']);

  // In the app: the AI answers (a stand-in), the plugin checks it.
  const ask = async () => ({
    model: 'Test AI',
    text: JSON.stringify({
      steps: [
        { kind: 'pickup', stop: 'p100', why: 'Grab it while here.' },
        { kind: 'turnin', stop: 't6571', why: 'Same NPC.' },
        { kind: 'turnin', stop: 't100', why: 'Bhaldaran stands right there.' },
        { kind: 'fly', from: 1, to: 2, why: 'Long way south.' },
        { kind: 'pickup', stop: 'p851', why: 'At the Crossroads.' },
        { kind: 'turnin', stop: 't850' },
        { kind: 'objective', stop: 'o850', why: 'Kolkar camp.' },
        { kind: 'turnin', stop: 't851' },
        { kind: 'fly', from: 3, to: 99 },
      ],
      advice: 'After this, head to Stonetalon.',
    }),
  });
  const state = { nextSig: 1, answers: [], processed: [] };
  const answer = await handlePluginRequest(req, {
    cfg, paths: wowPaths(wow), state, plugins: { route: createRoute({ ask }) }, save: () => {}, log: () => {},
  });
  assert.equal(answer.ok, true);
  assert.equal(answer.ext, 'route');
  assert.equal(order(answer.data), 'pickup:p100,turnin:t6571,turnin:t100,fly:1>2,pickup:p851,objective:o850,turnin:t850,turnin:t851');
  assert.deepEqual(dropped(answer.data), { 'unknown flight point': 1, 'order repaired': 1 });
  assert.equal(answer.data.xpRates.keptLocal, undefined, 'the AI\'s order travels no more than the addon\'s own');
  assert.ok(answer.data.travelMinutes.ai <= answer.data.travelMinutes.own + 2, JSON.stringify(answer.data.travelMinutes));
  assert.ok(answer.data.xpRates.ai > 0 && answer.data.xpRates.own > 0);

  // Back in the game: the mailbox is read and the route takes the AI's order.
  const inbox = fs.readFileSync(path.join(p.slotDir(1), 'Inbox.lua'), 'utf8');
  const got = JSON.parse(runLua('ForeverAICompanion_DB = assert(load("return " .. SAVED))()\n' + BOOT + `
    assert(load(INBOX))()
    ns.Core:ApplyInbox(ForeverAICompanion_Inbox)
    local r = ns.Route:Current()
    local v = ns.RouteUI:ViewData()
    RESULT = ns.Json.Encode({ order = KINDS(r), source = r.source, advice = v.advice, sourceText = v.source,
      why = v.rows[4].why, dropped = r.dropped, ai = r.ai })
  `, { SAVED: sent.saved, INBOX: inbox }, ROUTE_FILES, ROUTE_PRELUDE));
  // (Its own but for t851: the taker of that delivery stands beside its giver, so it is done there, not after the camp.)
  assert.equal(got.order, 'pickup:p100,turnin:t6571,turnin:t100,fly:1>2,pickup:p851,turnin:t851,objective:o850,turnin:t850');
  assert.equal(got.source, 'ai');
  assert.equal(got.ai.state, 'done');
  assert.equal(got.advice, 'Advice: After this, head to Stonetalon.');
  assert.match(got.sourceText, /order by the AI \(Test AI\)/);
  assert.equal(got.why, 'Long way south.');
  assert.deepEqual(got.dropped, { 'unknown flight point': 1, 'order repaired': 1 });
});

test('game to app and back: an AI that fails leaves the local order, and says why', async (t) => {
  const wow = tempWow();
  t.after(() => fs.rmSync(wow, { recursive: true, force: true }));
  const cfg = { ...loadConfig(path.join(os.tmpdir(), 'no-config.json')), wowDir: wow, slots: 2, signals: 5, provider: 'echo' };
  const p = install(cfg, { log: () => {}, resetState: false });
  const sent = JSON.parse(runLua(BOOT + `
    local r = PLAN(false)
    for i = 1, 300 do
      if r.ai and r.ai.state == "asking" and not ns.Core.working then break end
      RUN_FRAMES(1)
    end
    RESULT = ns.Json.Encode({ spoken = SPOKEN, saved = SERIALIZE(ForeverAICompanion_DB) })
  `, {}, ROUTE_FILES, ROUTE_PRELUDE));
  const state = { nextSig: 1, answers: [], processed: [] };
  // The echo "AI" answers in prose: no route in it.
  const answer = await handlePluginRequest(heard(sent.spoken), { cfg, paths: wowPaths(wow), state, plugins: createPlugins(), save: () => {}, log: () => {} });
  assert.equal(answer.ok, false);
  const inbox = fs.readFileSync(path.join(p.slotDir(1), 'Inbox.lua'), 'utf8');
  const got = JSON.parse(runLua('ForeverAICompanion_DB = assert(load("return " .. SAVED))()\n' + BOOT + `
    assert(load(INBOX))()
    ns.Core:ApplyInbox(ForeverAICompanion_Inbox)
    local r = ns.Route:Current()
    RESULT = ns.Json.Encode({ source = r.source, text = ns.Route:SourceText(r), order = KINDS(r) })
  `, { SAVED: sent.saved, INBOX: inbox }, ROUTE_FILES, ROUTE_PRELUDE));
  assert.equal(got.source, 'local');
  // The reason only, without "Error:".
  assert.match(got.text, /the AI's order could not be used \(The AI did not answer with a route the app could read\.\), so the local order stays/);
  assert.equal(got.order, 'turnin:t6571,pickup:p100,turnin:t100,fly:1>2,objective:o850,turnin:t850,pickup:p851,turnin:t851');
});

// The route's own room for an answer --------------------------------------------------

import { ask as askProvider, claudeCodeEnv, LONG_ANSWER_TOKENS, openaiLimit } from '../src/providers.js';
import { DEFAULTS } from '../src/config.js';
import { HOW_MAX, RETRY_NOTE, routeConfig, unusedLine } from '../src/route.js';

test('the route has its own output limit and patience, for each provider; the chat keeps its own', () => {
  const chat = loadConfig(path.join(os.tmpdir(), 'no-config.json'));
  const cfg = routeConfig(chat);
  assert.equal(DEFAULTS.route.maxTokens, 32000);
  assert.equal(DEFAULTS.route.timeoutMs, 360000);
  assert.ok(DEFAULTS.route.maxTokens > LONG_ANSWER_TOKENS, 'the Claude API streams the route\'s answer');
  assert.equal(cfg.anthropic.maxTokens, 32000, 'Claude API: max_tokens');
  assert.equal(cfg.openai.maxTokens, 32000);
  assert.equal(cfg.claudeCode.maxTokens, 32000);
  assert.equal(cfg.codex.maxTokens, undefined, 'Codex has no output limit to set');
  assert.equal(cfg.timeoutMs, DEFAULTS.route.timeoutMs);
  assert.equal(cfg.webSearch, false);
  assert.equal(chat.anthropic.maxTokens, 8000, 'the chat\'s limit is unchanged');
  assert.equal(chat.timeoutMs, 180000);
  // A route limit saved in config.json wins only when larger: an older,
  // smaller one (the 16,000 and 240 s of app 2.13.0) gives way to the default.
  assert.equal(routeConfig({ ...chat, route: { maxTokens: 9000 } }).anthropic.maxTokens, 32000);
  const old = routeConfig({ ...chat, route: { maxTokens: 16000, timeoutMs: 240000 } });
  assert.equal(old.anthropic.maxTokens, 32000);
  assert.equal(old.timeoutMs, 360000);
  const larger = routeConfig({ ...chat, route: { maxTokens: 64000, timeoutMs: 900000 } });
  assert.equal(larger.anthropic.maxTokens, 64000);
  assert.equal(larger.timeoutMs, 900000);
  assert.equal(routeConfig({ ...chat, route: { maxTokens: 'lots' } }).anthropic.maxTokens, 32000);
  // OpenAI's own API takes max_completion_tokens, the other compatible ones max_tokens; the chat sends none.
  assert.deepEqual(openaiLimit({ ...cfg.openai, baseUrl: 'https://api.openai.com/v1' }), { max_completion_tokens: 32000 });
  assert.deepEqual(openaiLimit({ ...cfg.openai, baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai' }), { max_tokens: 32000 });
  assert.deepEqual(openaiLimit({ ...cfg.openai, baseUrl: 'http://localhost:11434/v1' }), { max_tokens: 32000 });
  assert.deepEqual(openaiLimit(chat.openai), {});
  // Claude Code: through its environment variable.
  assert.deepEqual(claudeCodeEnv(cfg.claudeCode), { CLAUDE_CODE_MAX_OUTPUT_TOKENS: '32000' });
  assert.equal(claudeCodeEnv(chat.claudeCode), null);
});

test('the OpenAI-compatible request carries the route\'s limit, and a cut-off answer is known as one', async (t) => {
  const bodies = [];
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; });
  globalThis.fetch = async (url, init) => {
    bodies.push(JSON.parse(init.body));
    return new Response(JSON.stringify({ model: 'gpt-x', choices: [{ message: { content: '{"steps":[{"stop":"t6' }, finish_reason: 'length' }] }), { status: 200 });
  };
  const chat = { ...loadConfig(path.join(os.tmpdir(), 'no-config.json')), provider: 'openai' };
  const reply = await askProvider(routeConfig(chat), 'system', [{ role: 'user', content: 'x' }], {});
  assert.equal(bodies[0].max_completion_tokens, 32000);
  assert.equal(reply.truncated, true);
  await askProvider(chat, 'system', [{ role: 'user', content: 'x' }], {});
  assert.equal(bodies[1].max_completion_tokens, undefined, 'the chat sends no limit');
  assert.equal(bodies[1].max_tokens, undefined);
});

test('a cut-off answer is recognized, asked once more for a shorter route, and logged', async () => {
  const good = JSON.stringify({ steps: [{ stop: 't6571', why: 'Here.', how: 'Walk east to Kuray\'bin.' }], leftOut: PLAN().stops.slice(1).map((s) => ({ stop: s.id })) });
  const req = { id: '1', ext: { name: 'route', kind: 'plan' }, context: { route_plan: PLAN() } };
  const run = async (replies) => {
    const asked = [];
    const logs = [];
    const route = createRoute({ ask: async (cfg, system, messages) => { asked.push(messages[0].content); return replies[asked.length - 1](); } });
    let result;
    let error;
    try { result = await runInLang('en', () => route.handle(req, { cfg: {}, log: (m) => logs.push(m) })); } catch (e) { error = e.message; }
    return { asked, logs, result, error };
  };
  // Cut off (the provider said so), then a good one: two requests, the second asking for fewer steps.
  const a = await run([() => ({ text: '{"steps":[{"stop":"t6571","why":"x"},{"st', truncated: true, usage: { input: 10, cached: 0, output: 5 } }),
    () => ({ text: good, model: 'AI', usage: { input: 10, cached: 0, output: 5 } })]);
  assert.equal(a.asked.length, 2);
  assert.ok(!a.asked[0].includes(RETRY_NOTE));
  assert.ok(a.asked[1].endsWith(RETRY_NOTE));
  assert.match(RETRY_NOTE, /at most 30 steps, "why" and "how" only for the first 10 steps/);
  assert.equal(a.result.data.steps[0].how, 'Walk east to Kuray\'bin.');
  assert.deepEqual(a.result.usage, { input: 20, cached: 0, output: 10 });
  assert.match(a.logs[0], /^Route: answer 1 not used\. 41 characters, cut off: yes \(the provider said so\), ends with: \{"steps".*\{"st$/);
  // Cut off twice: never a third request, and the reason says so.
  const b = await run([() => ({ text: '{"steps":[', truncated: true }), () => ({ text: '{"steps":[{', truncated: false })]);
  assert.equal(b.asked.length, 2);
  assert.equal(b.error, 'The AI\'s answer was too long and was cut off.');
  assert.match(b.logs[1], /answer 2 not used\. 11 characters, cut off: probably \(an object never closed\)/);
  // Claude Code reports it as an error: retried too.
  const cc = await run([() => { const e = new Error('Claude\'s response exceeded the 16000 output token maximum.'); e.truncated = true; throw e; }, () => ({ text: good })]);
  assert.equal(cc.asked.length, 2);
  assert.equal(cc.result.data.steps.length, 1);
  // An answer in plain words: not cut off, so not asked again.
  const prose = await run([() => ({ text: 'Go north.' }), () => ({ text: good })]);
  assert.equal(prose.asked.length, 1);
  assert.equal(prose.error, 'The AI did not answer with a route the app could read.');
  assert.match(prose.logs[0], /cut off: no, ends with: Go north\./);
  assert.match(unusedLine({ text: 'a\nb' }, 1), /ends with: a b$/);
});

test('the prompt asks for the plan\'s length, at most 60 steps, "why" and "how" for the first 25, and a "how" that invents nothing', () => {
  const en = buildRouteSystem('en');
  assert.match(en, /At most 60 steps/);
  assert.match(en, /The stops are already chosen: the quests worth the most experience per minute from here, by their worth, the creatures their work kills included, for about "planMinutes" minutes of play\. Your job is their order\./);
  assert.doesNotMatch(en, /two hours/);
  assert.match(en, /Give "why" and "how" only for the first 25 steps/);
  assert.doesNotMatch(en, /one hour|an hour of play/);
  assert.match(en, /"why": 10 words at most/);
  assert.match(en, /"how": one or two short sentences on the way there from the step before/);
  assert.match(en, /a boat or zeppelin and where it leaves from/);
  assert.match(en, /boats and zeppelins only from "crossings"\. A portal only when you are sure it exists in the original game/);
  assert.match(en, /when unsure, give the direction and what to look for/);
  assert.match(en, /"notInRoute": what the addon kept for a later route/);
  const r = checkPlan({ steps: [{ stop: 't6571', how: `|cff00ff00Take|r the road ${'south '.repeat(80)}` }] }, PLAN());
  assert.ok(r.steps[0].how.length <= HOW_MAX);
  assert.match(r.steps[0].how, /^Take the road south/);
});

test('a ground leg into another zone that a known flight cuts by a third gets its flight from the check; the prompt says so', () => {
  const w = (zone, wx, wy) => ({ zone, c: 1, wx, wy });
  const plan = {
    at: w('Tanaris', 6000, 21200),
    stops: [{ id: 'o4001', kind: 'objective', quest: 4001, title: "Razzeric's Tweaking", ...w('Dustwallow Marsh', 4800, 14000) },
      { id: 'p4002', kind: 'pickup', quest: 4002, title: 'Gadgetzan Errand', ...w('Tanaris', 6050, 21300) }],
    flights: [{ id: 5, name: 'Gadgetzan, Tanaris', ...w('Tanaris', 6000, 21200) }, { id: 6, name: 'Camp Taurajo, The Barrens', ...w('The Barrens', 2000, 11200) },
      { id: 7, name: 'Ratchet, The Barrens', ...w('The Barrens', 3600, 10000) }],
    localOrder: [],
  };
  // The AI goes on the ground ("ride north"), through a walk into the zone.
  const r = checkPlan({ steps: [{ stop: 'p4002' }, { kind: 'travel', zone: 'Dustwallow Marsh', how: 'Ride north.' }, { stop: 'o4001', how: 'Ride north.' }] }, plan);
  assert.equal(order(r), 'pickup:p4002,fly:5>6+,travel:Dustwallow Marsh,objective:o4001');
  assert.deepEqual(dropped(r), { 'flight added': 1 });
  // With the flight already there: nothing added.
  const ok = checkPlan({ steps: [{ stop: 'p4002' }, { kind: 'fly', from: 5, to: 6 }, { stop: 'o4001' }] }, plan);
  assert.deepEqual(dropped(ok), {});
  const en = buildRouteSystem('en');
  assert.match(en, /The distances in the data are straight lines, and zones only connect through certain passes/);
  assert.match(en, /the route MUST have a "fly" step to it rather than a ground leg/);
  assert.match(en, /say "fly" only for a flight step, and "on foot or mount" for ground travel; never a bare "ride"/);
  assert.match(en, /may say to pick it up on arrival/);
  assert.match(en, /"flightNearYou": the known one nearest the character; and each stop's "nearestFlight"/);
});

test('the AI gets the zone outlook and keeps its order: no zone repair (the check counts the zone changes); the prompt prefers hubs, across the sea too', () => {
  const w = (zone, wx, wy) => ({ zone, c: 1, wx, wy });
  const plan = {
    at: w('Feralas', -2200, 18000),
    stops: [
      { id: 'o1', kind: 'objective', quest: 1, ...w('Thousand Needles', 3800, 19800), zoneOrder: 1 },
      { id: 'o2', kind: 'objective', quest: 2, ...w('Thousand Needles', 3700, 19800), zoneOrder: 1 },
      { id: 'o3', kind: 'objective', quest: 3, ...w('Tanaris', 4300, 20300), zoneOrder: 2 },
    ],
    flights: [],
    localOrder: [],
    zoneOutlook: [{ zone: 'Thousand Needles', order: 1, inRoute: true }, { zone: 'Tanaris', order: 2, inRoute: true }],
  };
  const r = checkPlan({ steps: [{ kind: 'travel', zone: 'Tanaris' }, { stop: 'o3' }, { stop: 'o1' }, { stop: 'o2' }] }, plan);
  // The AI's zone order stays: sorting stops by their zone's rank made the
  // route go back and forth (A > B > C > A became A > B > A > B > C > A).
  assert.equal(order(r), 'travel:Tanaris,objective:o3,objective:o1,objective:o2');
  assert.deepEqual(dropped(r), {});
  // Left out on purpose: no repair needed.
  const left = checkPlan({ steps: [{ stop: 'o3' }], leftOut: [{ stop: 'o1', why: 'Detour' }, { stop: 'o2', why: 'Detour' }] }, plan);
  assert.deepEqual(dropped(left), {});
  const en = buildRouteSystem('en');
  assert.match(en, /"zoneOutlook": the zones of this continent in the order the addon plans them/);
  assert.doesNotMatch(en, /do not come back to a zone/);
  assert.doesNotMatch(en, /Improve it/);
  assert.doesNotMatch(en, /not worth the trip/);
  assert.match(en, /Order the whole route, every stop, preferring to finish a hub before leaving it: pick up its quests together, do their work, hand them in, then take the follow-ups there\./);
  assert.match(en, /Come back to a zone you left only to hand a quest in on the way\./);
  assert.match(en, /When the current hub runs dry, move on to the next one, across the sea too, by the "crossings" given: the stops on the other continent are new hubs, never drop them to stay where you are\. Among equal choices, lower-level zones first/);
  assert.match(en, /Do not leave out stops for their worth: the addon already chose them by worth, the creatures their work kills included\. Leave a stop out only when your order can't hold it/);
  assert.match(en, /Name the next zone in the advice from "zoneOutlook"/);
});

test('the AI check\'s limits have one source: each Route constant the app mirrors equals its export, and the addon sends them ("check") for the app to use', () => {
  const out = JSON.parse(runLua(BOOT + `
    local R = ns.Route
    local r = PLAN(true)
    RESULT = ns.Json.Encode({ check = R:Payload(r).check, floor = r.floor or false,
      consts = { MAX_STEPS = R.MAX_STEPS, TEXT_STEPS = R.TEXT_STEPS, AI_TRAVEL_MIN = R.AI_TRAVEL_MIN, AI_TRAVEL_SHARE = R.AI_TRAVEL_SHARE,
        AI_LEFT_SHARE = R.AI_LEFT_SHARE, HEARTH_MIN = R.HEARTH_MIN, HEARTH_READY_MIN = R.HEARTH_READY_MIN, CROSS_MAX = R.CROSS_MAX,
        STEER_MIN_MINUTES = R.STEER_MIN_MINUTES, STEER_MAX_MINUTES = R.STEER_MAX_MINUTES, STEER_LIST_MAX = R.STEER_LIST_MAX,
        STEER_NAME_MIN = R.STEER_NAME_MIN, STEER_NAME_MAX = R.STEER_NAME_MAX, ELITE_EASY_BELOW = R.ELITE_EASY_BELOW, ELITE_PLAIN_BELOW = R.ELITE_PLAIN_BELOW,
        FLY_MIN = R.FLY_MIN, FLY_CUT = R.FLY_CUT, MAX_FLIGHTS = R.MAX_FLIGHTS } })`, {}, ROUTE_FILES, ROUTE_PRELUDE));
  // Each constant, by name, against the app's own (FLY_CUT, a third, to the two decimals the addon's JSON gives).
  const { FLY_CUT: flyCut, ...consts } = out.consts;
  assert.ok(Math.abs(flyCut - FLY_CUT) < 0.005, String(flyCut));
  assert.deepEqual(consts, {
    MAX_STEPS, TEXT_STEPS, AI_TRAVEL_MIN, AI_TRAVEL_SHARE, AI_LEFT_SHARE, HEARTH_MIN: HEARTH_MIN_YARDS, HEARTH_READY_MIN, CROSS_MAX,
    STEER_MIN_MINUTES, STEER_MAX_MINUTES, STEER_LIST_MAX, STEER_NAME_MIN, STEER_NAME_MAX, ELITE_EASY_BELOW, ELITE_PLAIN_BELOW, FLY_MIN,
    MAX_FLIGHTS: FLIGHTS_SHOWN,
  });
  // The request's "check": every limit the app's check would otherwise keep a copy of, and nothing else (no rate for killing creatures).
  assert.deepEqual(out.check, CHECK_DEFAULTS);
  assert.equal(out.floor, false, 'nor does the plan keep one');
  assert.deepEqual(checkLimits({ check: out.check }), out.check);
});

test('the app checks by the addon\'s limits when it sends them, its own for an older addon; the AI is told the same numbers and never shown "check"', () => {
  const base = PLAN();
  // At most 4 steps by the addon's word (an older addon: MAX_STEPS).
  const answer = { steps: base.localOrder.filter((st) => st.stop).map((st) => ({ stop: st.stop, why: 'Because.', how: 'This way.' })) };
  const old = checkPlan(answer, base);
  const four = checkPlan(answer, { ...base, check: { maxSteps: 4, textSteps: 1 } });
  assert.ok(old.steps.length > 4);
  assert.ok(four.steps.length <= 4, order(four));
  assert.ok(dropped(four)['too many steps'] > 0);
  assert.equal(four.steps[0].why, 'Because.');
  assert.ok(four.steps.slice(1).every((st) => st.why === undefined && st.how === undefined), 'why and how for the first textSteps only');
  // A hearthstone 10 minutes from ready: not ready by the app's 5, ready by an addon's 15.
  const cool = { ...base, hearth: { ...base.hearth, cooldownMin: 10 } };
  const hearth = { steps: [{ stop: 't6571' }, { kind: 'hearth' }, { stop: 'p50' }, { stop: 't51' }] };
  assert.equal(dropped(checkPlan(hearth, cool))['hearthstone not ready'], 1);
  assert.equal(dropped(checkPlan(hearth, { ...cool, check: { hearthReadyMin: 15 } }))['hearthstone not ready'], undefined);
  // The steer's play time, bounded by the addon's numbers.
  const steer = { steps: [{ stop: 't6571' }], steer: { horizonMinutes: 300 } };
  const notes = { ...base, playerNotes: 'I have five hours.' };
  assert.equal(checkPlan(steer, notes).steer.horizonMinutes, STEER_MAX_MINUTES);
  assert.equal(checkPlan(steer, { ...notes, check: { steerMaxMinutes: 300 } }).steer.horizonMinutes, 300);
  // The rules the AI reads carry the addon's numbers; the message never shows "check".
  assert.match(buildRouteSystem('en', checkLimits({ check: { maxSteps: 80, textSteps: 30 } })), /At most 80 steps/);
  assert.match(buildRouteSystem('en'), new RegExp(`At most ${MAX_STEPS} steps`));
  const message = buildRouteMessage({ ...base, check: { maxSteps: 80, crossMax: 2 } });
  assert.doesNotMatch(message, /"check"/);
  assert.doesNotMatch(message, /"floor"|crossMax/);
});

test('the AI is never told to weigh killing creatures: neither in its instructions, in either language, nor in the message', () => {
  for (const lang of ['en', 'es']) assert.doesNotMatch(buildRouteSystem(lang), /killing (mobs|creatures)|grind|matar criaturas/i);
  const out = runLua(BOOT + 'RESULT = ns.Json.Encode(ns.Route:Payload(PLAN(true)))', {}, ROUTE_FILES, ROUTE_PRELUDE);
  assert.doesNotMatch(out, /floor|killing|grind/i);
  assert.doesNotMatch(buildRouteMessage(JSON.parse(out)), /floor|killing|grind/i);
});

test('one rate for "which order is better", as the addon\'s Route.OrderRate: the experience within the plan\'s length over that length, nothing for the minutes it leaves unused', () => {
  const base = { ...PLAN(), travel: { yardsPerSecond: 7 }, horizonMinutes: 120 };
  for (const s of base.stops) s.xp = 1000;
  const stops = new Map(base.stops.map((s) => [s.id, s]));
  const flights = new Map(base.flights.map((f) => [f.id, f]));
  const none = orderRate(base.localOrder, base, stops, flights);
  // The order takes less than its 120 minutes: the same experience over twice the length is half the rate.
  assert.ok(none > 0);
  assert.ok(Math.abs(orderRate(base.localOrder, { ...base, horizonMinutes: 240 }, stops, flights) - none / 2) <= 1);
  // An older addon's rate for killing creatures ("check".floor) is not read.
  assert.equal(orderRate(base.localOrder, { ...base, check: { floor: 300 } }, stops, flights), none);
});

// (Route.OrderRate's for the same stops, by hand: 65 of the 130 at 5 minutes, 130 at 10, 130 + 500 at 15, 130 + 900 at 19, all at 20 and 25.)
const SHARE_RATES = [780, 780, 2520, 3253, 3390, 2712];

test('the stop that straddles the plan\'s length counts by the part of it that fits, creatures and quest alike: the same numbers as the addon\'s (route-run.test.js)', () => {
  // Two stops with no place (5 minutes to each) and 5 minutes of work: 0 to 10, 10 to 20.
  const stops = [{ id: 'o1', kind: 'objective', quest: 1, minutes: 5, killXp: 100 }, { id: 't1', kind: 'turnin', quest: 1, minutes: 5, xp: 1000 }];
  const map = new Map(stops.map((s) => [s.id, s]));
  const steps = [{ kind: 'objective', stop: 'o1' }, { kind: 'turnin', stop: 't1' }];
  const rate = (horizonMinutes) => orderRate(steps, { at: { zone: 'Ashenvale' }, stops, rested: 30, horizonMinutes, travel: { unplacedMinutes: 5 } }, map, new Map());
  assert.deepEqual([5, 10, 15, 19, 20, 25].map(rate), SHARE_RATES);
});
