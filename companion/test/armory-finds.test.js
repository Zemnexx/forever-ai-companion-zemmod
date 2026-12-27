// What the Armory's slot searches at the auction house found
// (armory_auction_finds): bounded, passed to the AI with a gear request and
// described there, and the only source of a price on an auction pick.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { auctionFinds, shapeGear } from '../src/armory/gear.js';
import { createArmory } from '../src/armory/index.js';
import { openArmoryStore } from '../src/armory/store.js';
import { DEFAULTS } from '../src/config.js';

const FINDS = [
  { slot: 'head', ageHours: 2.5, level: 34, picks: [
    { itemId: 300, name: 'Iron Cap', reqLevel: 30, price: 10000, score: 16, gain: 4, role: 'cheapest,value' },
    { itemId: 303, name: 'Knight Helm', reqLevel: 34, price: 200000, score: 28, gain: 16, role: 'biggest' },
    { itemId: 308, name: 'Veteran Helm', reqLevel: 36, price: 90000, score: 37, gain: 25, role: 'soon' },
  ] },
  { slot: 'finger', ageHours: 20, level: 34, picks: [{ itemId: 310, name: 'Band of the Bear', reqLevel: 31, price: 5000, gain: 3, role: 'step' }] },
];

test('the finds are bounded and checked like any input', () => {
  const many = Array.from({ length: 20 }, (_, i) => ({ itemId: 1000 + i, name: `Item ${i}`, price: 100 + i, role: 'step' }));
  const out = auctionFinds([
    ...FINDS,
    { slot: 'head', ageHours: 1, picks: [{ itemId: 1, name: 'twice', price: 1 }] },       // a slot once
    { slot: 'tabard', ageHours: 1, picks: [{ itemId: 2, name: 'x', price: 1 }] },          // not a slot
    { slot: 'neck', ageHours: 30, picks: [{ itemId: 3, name: 'old', price: 1 }] },         // older than a day
    { slot: 'back', ageHours: 1, picks: [{ itemId: 'x', name: 'no id', price: 1 }, { itemId: 4, name: 'free', price: 0 }, { itemId: 5, name: 'odd role', price: 9, role: 'hack' }] },
    { slot: 'legs', ageHours: 1, picks: many },
  ]);
  assert.deepEqual(out.map((g) => g.slot), ['head', 'finger', 'back', 'legs']);
  assert.deepEqual(out[0].picks[0], { itemId: 300, suffix: undefined, name: 'Iron Cap', reqLevel: 30, price: 10000, score: 16, gain: 4, role: 'cheapest,value' });
  assert.deepEqual(out[2].picks, [{ itemId: 5, suffix: undefined, name: 'odd role', reqLevel: undefined, price: 9, score: undefined, gain: undefined, role: 'step' }]);
  assert.equal(out[3].picks.length, 9, 'nine picks a slot at most');
  assert.equal(auctionFinds(undefined), undefined);
  assert.equal(auctionFinds([{ slot: 'head', ageHours: 1, picks: [] }]), undefined);
});

test('an auction pick gets its price only from the finds, by item id and name', () => {
  const finds = auctionFinds(FINDS);
  const plan = shapeGear({ summary: 's', slots: [
    { slot: 'head', picks: [
      { name: 'Knight Helm', itemId: 303, source: { type: 'auction', note: 'about 25g' }, confidence: 'high' },
      { name: 'Made Up Helm', itemId: 999, source: { type: 'auction', note: 'about 12g 50s on the auction house' }, auction: true },
      { name: 'Iron Cap', itemId: 301, source: { type: 'auction' } }, // a find's name with another id
    ] },
    { slot: 'finger2', picks: [{ name: 'Band of the Bear', itemId: 310, auction: true, source: { type: 'world', note: 'buy it' } }] },
    { slot: 'neck', picks: [{ name: 'Iron Cap', itemId: 300, source: { type: 'dungeon', note: '10g' } }] }, // not said to be bought
  ] }, { finds });
  const [knight, madeUp, wrongId] = plan.slots[0].picks;
  assert.equal(knight.price, 200000, 'the search\'s price, not the AI\'s 25g');
  assert.equal(knight.auction, true);
  assert.equal(madeUp.price, undefined);
  assert.equal(madeUp.source.note, undefined, 'a price the AI made up is dropped');
  assert.equal(madeUp.itemId, 999, 'otherwise checked like any pick: the id goes on to the usual checks');
  assert.deepEqual([wrongId.itemId, wrongId.price], [300, 10000], 'the find of that name, with its own id');
  const ring = plan.slots.find((s) => s.slot === 'finger2').picks[0];
  assert.equal(ring.price, 5000);
  assert.equal(ring.source.type, 'auction');
  const neck = plan.slots.find((s) => s.slot === 'neck').picks[0];
  assert.equal(neck.price, undefined);
  assert.equal(neck.source.note, '10g', 'a pick not from the auction house keeps its note');
  // Without finds (an older addon), nothing changes.
  const plain = shapeGear({ slots: [{ slot: 'head', picks: [{ name: 'Knight Helm', itemId: 303, source: { type: 'auction', note: 'Stormwind' } }] }] });
  assert.equal(plain.slots[0].picks[0].price, undefined);
  assert.equal(plain.slots[0].picks[0].source.note, 'Stormwind');
});

const tmpStore = () => openArmoryStore(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'armory-finds-')), 'armory.json'));
const request = (extra = {}) => ({
  id: '17000000001234', question: 'armory: gear', charKey: 'Player-1-ABC', lang: 'en',
  ext: { name: 'armory', kind: 'gear', input: { spec: 'Arms', goal: 'leveling', role: 'dps' } },
  context: {
    character: { name: 'Thora', class: 'Warrior', classToken: 'WARRIOR', level: 34, money: '25g 0s 0c' },
    gear: [{ slot: 'head', name: 'Worn Helm', itemId: 100, stats: { STRENGTH: 5 } }],
    ...extra,
  },
});
const scripted = (answer) => {
  const calls = [];
  const askImpl = async (cfg, system, messages) => {
    calls.push({ system, messages });
    return { text: JSON.stringify(answer), model: 'fake', usage: { input: 1, cached: 0, output: 1 } };
  };
  return { askImpl, calls };
};
const cfg = { ...DEFAULTS, provider: 'anthropic', webSearch: false };
const noNetwork = async () => { throw new Error('no network in tests'); };
const sentData = (call) => JSON.parse(call.messages[0].content.match(/\{[\s\S]*\}/)[0]);

test('a gear request passes the finds to the AI, describes them, and prices the pick it takes from them', async () => {
  const answer = { summary: 'Buy the helm.', weights: { STRENGTH: 2 }, slots: [{ slot: 'head', picks: [
    { name: 'Knight Helm', itemId: 303, source: { type: 'auction' }, confidence: 'high', why: 'On sale now.' },
  ] }] };
  const { askImpl, calls } = scripted(answer);
  const out = await createArmory({ store: tmpStore(), askImpl, fetchImpl: noNetwork })
    .handle(request({ armory_auction_finds: FINDS }), { cfg });
  const sent = sentData(calls[0]);
  assert.deepEqual(sent.armory_auction_finds.map((g) => g.slot), ['head', 'finger']);
  assert.equal(sent.armory_auction_finds[0].picks[1].price, 200000);
  assert.match(calls[0].system, /- armory_auction_finds: what the player's own searches at the auction house found/);
  assert.match(calls[0].system, /"armory_auction_finds", when present, are items on sale now at real prices/);
  assert.match(calls[0].system, /Prices age: a find many hours old is a hint, not an offer\./);
  const pick = out.data.slots[0].picks[0];
  assert.equal(pick.price, 200000);
  assert.equal(pick.itemId, 303, 'a find\'s id came from the game: kept without a check on the web');
});

test('without finds (an older addon) the gear request is as before', async () => {
  const answer = { summary: 's', weights: { STRENGTH: 2 }, slots: [{ slot: 'head', picks: [
    { name: 'Knight Helm', itemId: 303, source: { type: 'auction', note: '20g at the auction house' } },
  ] }] };
  const { askImpl, calls } = scripted(answer);
  const out = await createArmory({ store: tmpStore(), askImpl, fetchImpl: noNetwork }).handle(request(), { cfg });
  assert.equal(sentData(calls[0]).armory_auction_finds, undefined);
  const pick = out.data.slots[0].picks[0];
  assert.equal(pick.price, undefined);
  assert.equal(pick.source.note, '20g at the auction house', 'shaped exactly as before the finds existed');
});

// Items with random stats share one id and differ in their suffix.
const EXALTED = [{ slot: 'head', ageHours: 1, level: 60, picks: [
  { itemId: 14979, suffix: 1180, name: 'Exalted Helmet of the Gorilla', price: 50000, role: 'biggest' },
  { itemId: 14979, suffix: -34, name: 'Exalted Helmet of Magic', price: 20000, role: 'cheapest' },
  { itemId: 14979, suffix: 77, name: 'Exalted Helmet of Magic', price: 30000, role: 'step' },
] }];

test('the suffix of a find is bounded like any input', () => {
  const suffixes = [1180, -34, 0, 1.5, 'x', 1e9, null];
  const [g] = auctionFinds([{ slot: 'head', ageHours: 1, picks: suffixes.map((suffix, i) => ({ itemId: 1, suffix, name: `v${i}`, price: 5 })) }]);
  assert.deepEqual(g.picks.map((p) => p.suffix), [1180, -34, undefined, undefined, undefined, undefined, undefined]);
});

test('versions of one item id in the finds: each pick keeps its id, and gets its own price and suffix', () => {
  const finds = auctionFinds(EXALTED);
  const auction = (name, extra) => ({ name, source: { type: 'auction' }, ...extra });
  const picksOf = (...picks) => shapeGear({ slots: [{ slot: 'head', picks }] }, { finds }).slots[0].picks.map((p) => [p.itemId, p.suffix, p.price]);
  assert.deepEqual(picksOf(auction('Exalted Helmet of the Gorilla', { itemId: 14979 }), auction('Exalted Helmet of Magic', { itemId: 14979, suffix: 999 })),
    [[14979, 1180, 50000], [14979, -34, 20000]], 'the cheapest of one name; never the AI\'s own suffix');
  assert.deepEqual(picksOf(auction('exalted helmet of magic'), auction('Exalted Helmet of the Gorilla', { itemId: 5 }), auction('Exalted Helmet of the Bear', { itemId: 14979, suffix: 3 })),
    [[14979, -34, 20000], [14979, 1180, 50000], [14979, undefined, undefined]], 'a missing or wrong id is the find\'s; a version not found has no price');
  // Not said to be bought: which item it is, without a price.
  assert.deepEqual(picksOf({ name: 'Exalted Helmet of Magic', itemId: 14979, source: { type: 'world' } }), [[14979, -34, undefined]]);
  // An older addon sends no suffix: told apart by name.
  const old = auctionFinds(EXALTED.map((g) => ({ ...g, picks: g.picks.map(({ suffix, ...f }) => f) })));
  const [p] = shapeGear({ slots: [{ slot: 'head', picks: [auction('Exalted Helmet of the Gorilla', { itemId: 14979 })] }] }, { finds: old }).slots[0].picks;
  assert.deepEqual([p.itemId, p.price, 'suffix' in p], [14979, 50000, false]);
});

test('a gear request with versions of one item: ids, prices and suffixes arrive in the plan', async () => {
  const answer = { summary: 's', weights: { STRENGTH: 2 }, slots: [{ slot: 'head', picks: [
    { name: 'Exalted Helmet of the Gorilla', itemId: 14979, source: { type: 'auction' } },
    { name: 'Exalted Helmet of Magic', itemId: 14979, source: { type: 'auction' } },
  ] }] };
  const { askImpl, calls } = scripted(answer);
  const asked = [];
  const fetchImpl = async (url) => { asked.push(url); return new Response('{}', { status: 404 }); };
  const out = await createArmory({ store: tmpStore(), askImpl, fetchImpl }).handle(request({ armory_auction_finds: EXALTED }), { cfg });
  assert.deepEqual(sentData(calls[0]).armory_auction_finds[0].picks.map((p) => p.suffix), [1180, -34, 77]);
  assert.deepEqual(out.data.slots[0].picks.map((p) => [p.itemId, p.suffix, p.price]), [[14979, 1180, 50000], [14979, -34, 20000]]);
  assert.deepEqual(asked, [], 'every version\'s name is known: nothing to check on the web');
});
