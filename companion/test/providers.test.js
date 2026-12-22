// How each provider treats a long answer: whether it says the output limit
// cut it off, how a long one is asked for, and that chat questions are asked
// exactly as before.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { LONG_ANSWER_TOKENS, ask, askChat, askClaudeApi, claudeCodeEnv } from '../src/providers.js';
import { runInLang } from '../src/i18n.js';
import { handleRequest } from '../src/watcher.js';
import { DEFAULTS, loadConfig, saveConfig, wowPaths } from '../src/config.js';
import { armoryConfig, armoryPatch, lookupConfig } from '../src/armory/index.js';

// A stand-in for the Anthropic SDK: the same error classes the provider
// checks, and messages.create / messages.stream (and the beta ones) that
// answer from a script and record how they were called.
class APIError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
class AuthenticationError extends APIError {}
class PermissionDeniedError extends APIError {}
class RateLimitError extends APIError {}
class BadRequestError extends APIError {}
class APIUserAbortError extends APIError { constructor() { super(undefined, 'Request was aborted.'); } }
class APIConnectionTimeoutError extends APIError { constructor() { super(undefined, 'Request timed out.'); } }
const ERRORS = { APIError, AuthenticationError, PermissionDeniedError, RateLimitError, BadRequestError, APIUserAbortError, APIConnectionTimeoutError };

function fakeSdk(...replies) {
  const calls = [];
  const next = async (how, body, options) => {
    calls.push({ how, body, options });
    const reply = replies[Math.min(calls.length - 1, replies.length - 1)];
    if (reply instanceof Error) throw reply;
    return structuredClone(reply);
  };
  const api = (prefix) => ({
    create: (body, options) => next(`${prefix}create`, body, options),
    // Like the SDK's, stream() returns at once and finalMessage() settles.
    stream: (body, options) => ({ finalMessage: () => next(`${prefix}stream`, body, options) }),
  });
  class Anthropic {
    constructor() {
      this.messages = api('');
      this.beta = { messages: api('beta.') };
    }
  }
  Object.assign(Anthropic, ERRORS);
  return { Anthropic, calls };
}

const message = (text, stop = 'end_turn', extra = {}) => ({
  model: 'claude-opus-5-5', stop_reason: stop, content: [{ type: 'text', text }],
  usage: { input_tokens: 10, cache_read_input_tokens: 5, cache_creation_input_tokens: 0, output_tokens: 7 }, ...extra,
});
const claudeCfg = (maxTokens, extra = {}) => ({
  ...DEFAULTS, provider: 'anthropic', webSearch: false, timeoutMs: 1000,
  anthropic: { ...DEFAULTS.anthropic, maxTokens, fallbacks: false, ...extra },
});
const messages = [{ role: 'user', content: 'hi' }];

test('Claude API: a chat question is sent whole, as before, and a cut-off one says so', async () => {
  const sdk = fakeSdk(message('Go to the Deadmines.'));
  const out = await askClaudeApi(sdk.Anthropic, claudeCfg(2000), 'system', messages);
  assert.deepEqual(out, { text: 'Go to the Deadmines.', model: 'claude-opus-5-5', usage: { input: 15, cached: 5, output: 7 } });
  assert.equal(sdk.calls[0].how, 'create');
  assert.equal(sdk.calls[0].body.max_tokens, 2000);
  assert.deepEqual(sdk.calls[0].options, { timeout: 1000 }, 'no deadline of its own: exactly as before');

  const cut = await askClaudeApi(fakeSdk(message('Go to the', 'max_tokens')).Anthropic, claudeCfg(2000), 'system', messages);
  assert.equal(cut.text, 'Go to the [...]', 'the chat still shows it was cut');
  assert.equal(cut.truncated, true);
});

test('Claude API: a long answer is streamed, with the same result as a whole one', async () => {
  const whole = fakeSdk(message('{"a":1}', 'max_tokens'));
  const streamed = fakeSdk(message('{"a":1}', 'max_tokens'));
  const a = await askClaudeApi(whole.Anthropic, claudeCfg(LONG_ANSWER_TOKENS), 'system', messages);
  const b = await askClaudeApi(streamed.Anthropic, claudeCfg(64000), 'system', messages);
  assert.equal(whole.calls[0].how, 'create', 'at the threshold: sent whole');
  assert.equal(streamed.calls[0].how, 'stream', 'above it: streamed');
  assert.deepEqual(b, a);
  assert.equal(b.truncated, true);
  assert.equal(streamed.calls[0].body.max_tokens, 64000);
  assert.equal(streamed.calls[0].options.timeout, 1000);
  assert.ok(streamed.calls[0].options.signal instanceof AbortSignal, 'the whole answer has a deadline');
  assert.deepEqual({ ...whole.calls[0].body }, { ...streamed.calls[0].body, max_tokens: LONG_ANSWER_TOKENS }, 'the same request otherwise');
});

test('Claude API streamed: web tools, a paused turn, the fallback beta, usage, refusals and errors as before', async () => {
  // Web search on, a fallback model: the beta path, and a paused turn resumed.
  const sdk = fakeSdk(message('', 'pause_turn'), message('Done.'));
  const cfg = { ...claudeCfg(64000, { fallbacks: true }), webSearch: true };
  const out = await askClaudeApi(sdk.Anthropic, cfg, 'system', messages);
  assert.deepEqual(sdk.calls.map((c) => c.how), ['beta.stream', 'beta.stream']);
  assert.deepEqual(sdk.calls[0].body.betas, ['server-side-fallback-2026-07-01']);
  assert.equal(sdk.calls[0].body.fallbacks, 'default');
  assert.deepEqual(sdk.calls[0].body.tools.map((t) => t.name), ['web_search', 'web_fetch']);
  assert.equal(sdk.calls[1].body.messages.at(-1).role, 'assistant', 'the paused turn is sent back');
  assert.deepEqual(out.usage, { input: 30, cached: 10, output: 14 }, 'both rounds counted');
  assert.equal(out.text, 'Done.');
  assert.equal('truncated' in out, false);

  await runInLang('en', async () => {
    await assert.rejects(askClaudeApi(fakeSdk(message('', 'refusal')).Anthropic, claudeCfg(64000), 's', messages), /declined to answer/);
    await assert.rejects(askClaudeApi(fakeSdk(new BadRequestError(400, 'nope')).Anthropic, claudeCfg(64000), 's', messages), /The API rejected the request: nope/);
    await assert.rejects(askClaudeApi(fakeSdk(new AuthenticationError(401, 'x')).Anthropic, claudeCfg(64000), 's', messages), /Claude key is not valid/);
    // A stream stopped by its deadline reads as a timeout, as a whole request's would.
    const aborted = fakeSdk(new APIUserAbortError());
    await assert.rejects(askClaudeApi(aborted.Anthropic, claudeCfg(64000), 's', messages), /Anthropic API error \(network\): Request timed out\./);
  });
});

test('OpenAI-compatible: an answer ended by the length limit says so; no limit is sent', async (t) => {
  const bodies = [];
  const reply = (finish) => ({ model: 'gpt-5-mini', choices: [{ message: { content: '{"a":' }, finish_reason: finish }], usage: { prompt_tokens: 3, completion_tokens: 4 } });
  let finish = 'length';
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    bodies.push(JSON.parse(init.body));
    return new Response(JSON.stringify(reply(finish)), { status: 200, headers: { 'content-type': 'application/json' } });
  });
  const cfg = { ...DEFAULTS, provider: 'openai', timeoutMs: 1000, openai: { ...DEFAULTS.openai, apiKey: 'k' } };
  const cut = await ask(cfg, 'system', messages, {});
  assert.equal(cut.truncated, true);
  assert.equal(cut.text, '{"a":', 'the text as the server sent it');
  finish = 'stop';
  const whole = await ask(cfg, 'system', messages, {});
  assert.equal('truncated' in whole, false);
  assert.equal(bodies[0].max_tokens, undefined);
  assert.equal(bodies[0].max_completion_tokens, undefined);
});

test('Claude Code is told a long answer\'s limit, and nothing for a chat question', () => {
  assert.deepEqual(claudeCodeEnv({ maxTokens: 64000 }), { CLAUDE_CODE_MAX_OUTPUT_TOKENS: '64000' });
  assert.deepEqual(claudeCodeEnv({ maxTokens: LONG_ANSWER_TOKENS }), { CLAUDE_CODE_MAX_OUTPUT_TOKENS: String(LONG_ANSWER_TOKENS) }, 'the route\'s limit');
  assert.equal(claudeCodeEnv({ maxTokens: LONG_ANSWER_TOKENS - 1 }), null);
  assert.equal(claudeCodeEnv(DEFAULTS.claudeCode), null);
  assert.equal(claudeCodeEnv(armoryConfig({ ...DEFAULTS, provider: 'claude-code' }).claudeCode).CLAUDE_CODE_MAX_OUTPUT_TOKENS, '64000');
  assert.equal(claudeCodeEnv(lookupConfig({ ...DEFAULTS, provider: 'claude-code' }).claudeCode), null, 'the short id lookup is not');
});

test('the Armory\'s room for an answer: 64000 by default, and saving its settings never stores a limit', () => {
  assert.equal(DEFAULTS.armory.maxTokens, 64000);
  assert.equal(DEFAULTS.anthropic.maxTokens, 8000, 'the chat keeps its own');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'faic-limit-'));
  const file = path.join(dir, 'config.json');
  // What the app's Armory settings write: how thorough and the model, no limit.
  const patch = armoryPatch({ ...DEFAULTS, preset: 'claude' }, { effort: 'medium', model: 'claude-opus-5-5' });
  assert.deepEqual(Object.keys(patch.armory).sort(), ['effort', 'models']);
  fs.writeFileSync(file, JSON.stringify(patch));
  const cfg = loadConfig(file);
  assert.equal(cfg.armory.maxTokens, 64000, 'a saved file without it gets the new default');
  assert.equal(armoryConfig(cfg).anthropic.maxTokens, 64000);
  assert.equal(armoryConfig(cfg).anthropic.effort, 'medium');
});

// The chat (askChat) --------------------------------------------------------------

// askChat over the stand-in SDK, as the app runs it over the real one.
const chat = (sdk, cfg) => askChat(cfg, 'system', messages, {}, { askImpl: (c, s, m) => askClaudeApi(sdk.Anthropic, c, s, m) });
const NO_ROOM = 'The answer ran out of room before it started. Ask again, or narrow the question.';
// All of the limit went on thinking: no text block at all.
const thoughtOnly = () => message('', 'max_tokens', { content: [{ type: 'thinking', thinking: '', signature: 'x' }] });

test('chat: an answer cut off before any text is asked for once more with double the room, and both calls are counted', async () => {
  for (const empty of [thoughtOnly(), message(' \n', 'max_tokens')]) {
    const sdk = fakeSdk(empty, message('Go to the Deadmines.'));
    const out = await chat(sdk, claudeCfg(4000));
    assert.deepEqual(out, { text: 'Go to the Deadmines.', model: 'claude-opus-5-5', usage: { input: 30, cached: 10, output: 14 } });
    assert.deepEqual(sdk.calls.map((c) => c.body.max_tokens), [4000, 8000]);
    assert.deepEqual({ ...sdk.calls[1].body, max_tokens: 4000 }, sdk.calls[0].body, 'the same question otherwise');
  }
  // From the default limit: as much as fits below a long answer, so not streamed.
  const sdk = fakeSdk(thoughtOnly(), message('Go.'));
  await chat(sdk, claudeCfg(DEFAULTS.anthropic.maxTokens));
  assert.deepEqual(sdk.calls.map((c) => [c.how, c.body.max_tokens]), [['create', 8000], ['create', LONG_ANSWER_TOKENS - 1]]);
  // A second answer that is cut off but has text is shown as any other.
  const cut = await chat(fakeSdk(thoughtOnly(), message('Go to the', 'max_tokens')), claudeCfg(4000));
  assert.equal(cut.text, 'Go to the [...]');
  assert.deepEqual(cut.usage, { input: 30, cached: 10, output: 14 });
});

test('chat: cut off twice before any text, the player gets a plain message in their language', async () => {
  const sdk = fakeSdk(thoughtOnly());
  const out = await runInLang('en', () => chat(sdk, claudeCfg(8000)));
  assert.equal(sdk.calls.length, 2);
  assert.equal(out.text, NO_ROOM);
  assert.deepEqual(out.usage, { input: 30, cached: 10, output: 14 });
  const es = await runInLang('es', () => chat(fakeSdk(thoughtOnly()), claudeCfg(8000)));
  assert.match(es.text, /^La respuesta se quedó sin espacio antes de empezar\./);
  // A limit set by hand with no room to double below a long answer: one call.
  const large = fakeSdk(thoughtOnly());
  assert.equal((await runInLang('en', () => chat(large, claudeCfg(32000)))).text, NO_ROOM);
  assert.equal(large.calls.length, 1);
});

test('chat: a normal answer, one cut off with text, and an error are one call, as before', async () => {
  const normal = fakeSdk(message('Go to the Deadmines.'));
  assert.deepEqual(await chat(normal, claudeCfg(8000)), { text: 'Go to the Deadmines.', model: 'claude-opus-5-5', usage: { input: 15, cached: 5, output: 7 } });
  assert.equal(normal.calls.length, 1);
  const cut = fakeSdk(message('Go to the', 'max_tokens'));
  const out = await chat(cut, claudeCfg(8000));
  assert.equal(out.text, 'Go to the [...]');
  assert.equal(out.truncated, true);
  assert.deepEqual(out.usage, { input: 15, cached: 5, output: 7 });
  assert.equal(cut.calls.length, 1);
  const refused = fakeSdk(message('', 'refusal'));
  await assert.rejects(runInLang('en', () => chat(refused, claudeCfg(8000))), /declined to answer/);
  assert.equal(refused.calls.length, 1);
});

test('the Armory and the route ask without the chat\'s second try: an empty cut-off answer reaches them as it was', async () => {
  const sdk = fakeSdk(thoughtOnly());
  const out = await askClaudeApi(sdk.Anthropic, claudeCfg(8000), 'system', messages);
  assert.equal(out.text, ' [...]');
  assert.equal(out.truncated, true);
  assert.equal(sdk.calls.length, 1);
  // What they call by default is ask(), never the chat's askChat().
  for (const file of ['../src/armory/index.js', '../src/route.js']) {
    assert.doesNotMatch(fs.readFileSync(new URL(file, import.meta.url), 'utf8'), /askChat/);
  }
});

test('OpenAI-compatible chat: no text before the server\'s limit is said plainly, in one call; the route still sees the cut-off error', async (t) => {
  let calls = 0;
  t.mock.method(globalThis, 'fetch', async () => {
    calls++;
    return new Response(JSON.stringify({ choices: [{ message: { content: '' }, finish_reason: 'length' }] }), { status: 200 });
  });
  const cfg = { ...DEFAULTS, provider: 'openai', timeoutMs: 1000, openai: { ...DEFAULTS.openai, apiKey: 'k' } };
  await runInLang('en', async () => {
    await assert.rejects(askChat(cfg, 'system', messages, {}), { message: NO_ROOM });
    assert.equal(calls, 1);
    await assert.rejects(ask(cfg, 'system', messages, {}), (e) => e.truncated === true && /returned no text/.test(e.message));
  });
});

test('a question from the game goes through the second try, and both calls\' tokens reach the game', async (t) => {
  const wow = fs.mkdtempSync(path.join(os.tmpdir(), 'faic-room-'));
  t.after(() => fs.rmSync(wow, { recursive: true, force: true }));
  const cfg = { ...claudeCfg(8000, { apiKey: 'k' }), wowDir: wow, slots: 2, signals: 3 };
  const paths = wowPaths(wow);
  fs.mkdirSync(paths.sigDir, { recursive: true });
  for (let i = 1; i <= cfg.slots; i++) fs.mkdirSync(paths.slotDir(i), { recursive: true });
  // The real SDK over a stand-in for the network.
  const limits = [];
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    limits.push(JSON.parse(init.body).max_tokens);
    const body = { id: 'm', type: 'message', role: 'assistant', ...(limits.length === 1 ? thoughtOnly() : message('Go to the Deadmines.')) };
    return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
  });
  const state = { nextSig: 1, answers: [], processed: [] };
  const answer = await handleRequest({ id: 'q1', question: 'Where?', sig: 1, lang: 'enUS' }, { cfg, paths, state, system: 'system', save: () => {} });
  assert.deepEqual(limits, [8000, LONG_ANSWER_TOKENS - 1]);
  assert.equal(answer.ok, true);
  assert.equal(answer.answer, 'Go to the Deadmines.');
  assert.deepEqual(answer.tokens, { i: 30, c: 10, o: 14 });
  assert.match(fs.readFileSync(path.join(paths.slotDir(1), 'Inbox.lua'), 'utf8'), /Go to the Deadmines\./);
});

test('the chat\'s limit: 8000 by default, and the old default of 2000 saved in config.json gives way to it', (t) => {
  assert.equal(DEFAULTS.anthropic.maxTokens, 8000);
  assert.ok(DEFAULTS.anthropic.maxTokens < LONG_ANSWER_TOKENS, 'not streamed');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'faic-chat-limit-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'config.json');
  const limit = (saved) => {
    fs.writeFileSync(file, JSON.stringify(saved));
    return loadConfig(file).anthropic.maxTokens;
  };
  assert.equal(limit({}), 8000);
  assert.equal(limit({ preset: 'claude', anthropic: { maxTokens: 2000 } }), 8000);
  assert.equal(limit({ anthropic: { maxTokens: 3000 } }), 3000, 'any other value is the player\'s choice');
  assert.equal(limit({ anthropic: { maxTokens: 12000 } }), 12000);
  // Saving another setting stores no limit.
  fs.writeFileSync(file, '{}');
  saveConfig({ closeAction: 'tray' }, file);
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), { closeAction: 'tray' });
  assert.equal(DEFAULTS.anthropic.maxTokens, 8000, 'the defaults themselves are untouched');
});
