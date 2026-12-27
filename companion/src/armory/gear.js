// Gear plans: the AI researches what to wear next and where to get it; this
// module keeps only what the addon can show and check. Items go back with
// their id when the AI is sure of one, and the addon verifies every id
// against the game before it shows a link or scores the item.
import { num, str, strings, text, texts, list } from './json.js';

export const SLOTS = [
  'head', 'neck', 'shoulder', 'back', 'chest', 'wrist', 'hands', 'waist', 'legs', 'feet',
  'finger1', 'finger2', 'trinket1', 'trinket2', 'mainHand', 'offHand', 'ranged',
];
export const SOURCE_TYPES = ['dungeon', 'raid', 'quest', 'vendor', 'reputation', 'crafted', 'pvp', 'world', 'auction'];
const CONFIDENCE = ['high', 'medium', 'low'];
// What a player can keep out of their gear plan. At least one stays in.
export const OPTIONAL_SOURCES = ['dungeon', 'raid', 'quest'];

// The sources a request leaves out: only known ones, and never all of them.
export function leftOut(value) {
  const asked = list(value).map((x) => str(x, 20).toLowerCase());
  const out = OPTIONAL_SOURCES.filter((s) => asked.includes(s));
  return out.length && out.length < OPTIONAL_SOURCES.length ? out : [];
}
// Armor types, lightest first, and the slots where they count (not cloaks,
// which are cloth for everyone, nor shields).
export const ARMOR_TYPES = ['cloth', 'leather', 'mail', 'plate'];
const ARMOR_SLOTS = ['head', 'shoulder', 'chest', 'wrist', 'hands', 'waist', 'legs', 'feet'];
export const armorName = (value) => ARMOR_TYPES.find((a) => a === str(value, 20).toLowerCase());
const MAX_PICKS = 3;
const MAX_WEIGHTS = 16;

// Loose spellings a model may use for a slot.
const SLOT_ALIASES = {
  helm: 'head', helmet: 'head', shoulders: 'shoulder', cloak: 'back', cape: 'back', bracers: 'wrist', wrists: 'wrist',
  gloves: 'hands', hand: 'hands', belt: 'waist', leggings: 'legs', boots: 'feet', ring1: 'finger1', ring2: 'finger2',
  ring: 'finger1', finger: 'finger1', trinket: 'trinket1', mainhand: 'mainHand', weapon: 'mainHand', offhand: 'offHand',
  shield: 'offHand', relic: 'ranged', wand: 'ranged', necklace: 'neck', amulet: 'neck', robe: 'chest',
};
export function slotName(value) {
  const s = str(value, 30);
  if (SLOTS.includes(s)) return s;
  const key = s.toLowerCase().replace(/[^a-z0-9]/g, '');
  return SLOTS.find((x) => x.toLowerCase() === key) || SLOT_ALIASES[key] || null;
}

// Stat weights keyed like the game's item stats ("STRENGTH", "DAMAGE_PER_SECOND").
export function cleanWeights(raw) {
  const out = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const [k, v] of Object.entries(raw)) {
    const key = String(k).trim().toUpperCase().replace(/[^A-Z0-9_]/g, '_');
    const value = num(v);
    if (!key || value === null || value === 0 || Math.abs(value) > 1000) continue;
    out[key] = Math.round(value * 1000) / 1000;
    if (Object.keys(out).length >= MAX_WEIGHTS) break;
  }
  return out;
}

function cleanPick(raw) {
  const name = str(raw?.name, 100);
  if (!name) return null;
  const pick = { name, why: text(raw.why, 320) };
  const id = num(raw.itemId);
  if (id !== null && Number.isInteger(id) && id > 0 && id < 10000000) pick.itemId = id;
  const level = num(raw.level);
  if (level !== null && level >= 1 && level <= 60) pick.level = Math.round(level);
  const src = raw.source && typeof raw.source === 'object' ? raw.source : {};
  const type = str(src.type, 20).toLowerCase();
  pick.source = {
    type: SOURCE_TYPES.includes(type) ? type : 'world',
    where: str(src.where, 80) || undefined,
    from: str(src.from, 80) || undefined,
    note: text(src.note, 200) || undefined,
  };
  if (raw.auction === true || pick.source.type === 'auction') pick.auction = true;
  const armor = armorName(raw.armor);
  if (armor) pick.armor = armor;
  const confidence = str(raw.confidence, 10).toLowerCase();
  pick.confidence = CONFIDENCE.includes(confidence) ? confidence : 'low';
  return pick;
}

// What the Armory's slot searches at the auction house found
// (armory_auction_finds), checked and bounded like any input: per slot group
// searched in the last day, its picks with the Armory's own numbers.
const FIND_SLOTS = [...SLOTS.filter((s) => !/[12]$/.test(s)), 'finger', 'trinket'];
const FIND_ROLES = ['cheapest', 'value', 'biggest', 'step', 'soon'];
const MAX_FIND_GROUPS = 15;
const MAX_FINDS = 9;
const nameKey = (s) => String(s || '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
// The random suffix that tells versions of one item id apart ("Exalted Helmet
// of Magic" and "... of the Gorilla"), as the game numbers it: it can be negative.
const findSuffix = (v) => {
  const n = num(v);
  return n !== null && Number.isInteger(n) && n !== 0 && Math.abs(n) < 10000000 ? n : undefined;
};
const findCount = (v, max) => {
  const n = num(v);
  return n !== null && n >= 0 && n <= max ? n : undefined;
};
export function auctionFinds(raw) {
  const out = [];
  for (const g of list(raw)) {
    const slot = str(g?.slot, 20);
    if (!FIND_SLOTS.includes(slot) || out.some((x) => x.slot === slot)) continue;
    const age = findCount(g.ageHours, 24);
    if (age === undefined) continue;
    const picks = [];
    for (const f of list(g.picks)) {
      const itemId = num(f?.itemId);
      const name = str(f?.name, 80);
      const price = num(f?.price);
      if (!name || itemId === null || !Number.isInteger(itemId) || itemId <= 0 || itemId >= 10000000) continue;
      if (price === null || price <= 0 || price > 1e10) continue;
      const roles = str(f.role, 40).split(',').filter((r) => FIND_ROLES.includes(r));
      picks.push({
        itemId, suffix: findSuffix(f.suffix), name, reqLevel: findCount(f.reqLevel, 100), price: Math.round(price),
        score: num(f.score) ?? undefined, gain: num(f.gain) ?? undefined, role: roles.join(',') || 'step',
      });
      if (picks.length >= MAX_FINDS) break;
    }
    if (picks.length) out.push({ slot, ageHours: Math.round(age * 10) / 10, level: findCount(g.level, 100), picks });
    if (out.length >= MAX_FIND_GROUPS) break;
  }
  return out.length ? out : undefined;
}

// Every reward of the quests in the character's log, as the game gave them.
export function questRewards(quests) {
  return list(quests).flatMap((q) => [...list(q?.rewardItems), ...list(q?.rewardChoices)]);
}

// The quests in the log that give something to wear (the main addon's
// "quests" section), checked and bounded like any input. Bags, shirts and
// the like have an equipSlot too, but no place in a gear plan.
const NOT_GEAR = /^INVTYPE_(BAG|QUIVER|AMMO|BODY|TABARD|NON_EQUIP.*)$/;
const MAX_QUESTS = 12;
const MAX_REWARDS = 6;
const MAX_STATS = 16;
function cleanStats(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const stats = Object.entries(raw).filter(([k, v]) => k.length <= 60 && num(v) !== null).slice(0, MAX_STATS);
  return stats.length ? Object.fromEntries(stats.map(([k, v]) => [k, num(v)])) : undefined;
}
function cleanReward(raw) {
  const name = str(raw?.name, 100);
  const equipSlot = str(raw?.equipSlot, 40);
  if (!name || !equipSlot || NOT_GEAR.test(equipSlot)) return null;
  const id = num(raw.itemId);
  const effects = strings(raw.effects, { max: 4, len: 200 });
  return {
    itemId: Number.isInteger(id) && id > 0 && id < 10000000 ? id : undefined,
    name, equipSlot, type: str(raw.type, 40) || undefined, itemLevel: findCount(raw.itemLevel, 1000),
    stats: cleanStats(raw.stats), effects: effects.length ? effects : undefined,
  };
}
export function questGear(quests) {
  const out = [];
  for (const q of list(quests)) {
    const title = str(q?.title, 100);
    if (!title) continue;
    const given = list(q.rewardItems).map(cleanReward).filter(Boolean);
    const choices = list(q.rewardChoices).map(cleanReward).filter(Boolean);
    if (!given.length && !choices.length) continue;
    // Next to a choice, what the quest gives in any case is marked.
    if (choices.length) for (const it of given) it.always = true;
    const id = num(q.id);
    const objectives = strings(q.objectives, { max: 6, len: 120 });
    out.push({
      id: Number.isInteger(id) && id > 0 ? id : undefined,
      title, level: findCount(q.level, 100), tag: str(q.tag, 40) || undefined,
      complete: q.complete === true || undefined,
      objectives: objectives.length ? objectives : undefined,
      rewards: [...given, ...choices].slice(0, MAX_REWARDS),
      choice: choices.length > 0 || undefined,
    });
    if (out.length >= MAX_QUESTS) break;
  }
  return out.length ? out : undefined;
}

// Money in the text of a note ("12g 50s", "3 gold"): the AI's own idea of a
// price, which is not shown for an item the searches did not find.
const MONEY_TEXT = /\d+\s*(g|gold|s|silver|c|copper)\b/i;

// The find a pick is: same id and name, else the same name when only one item
// has it. Versions of an item with random stats share an id, so the name says
// which; of several listings of one name, the cheapest.
function findFor(pick, finds) {
  const named = finds.filter((f) => nameKey(f.name) === nameKey(pick.name));
  const byId = named.filter((f) => f.itemId === pick.itemId);
  if (!byId.length && new Set(named.map((f) => f.itemId)).size !== 1) return undefined;
  return (byId.length ? byId : named).reduce((best, f) => (f.price < best.price ? f : best));
}

// What the finds say of a pick. In them: their item id and random suffix,
// which came from the game (never a suffix the AI wrote). When the AI says the
// pick comes from the auction house, the find's price, which the program
// trusts, goes with it; not in the finds, whatever price the AI wrote is
// dropped, and the pick is checked like any other (its id against the game).
function fromFinds(pick, finds) {
  const found = findFor(pick, finds);
  if (found) {
    pick.itemId = found.itemId;
    if (found.suffix) pick.suffix = found.suffix;
  }
  if (!(pick.auction || pick.source.type === 'auction')) return;
  if (found) {
    pick.price = found.price;
    pick.auction = true;
    pick.source.type = 'auction';
    return;
  }
  if (pick.source.note && MONEY_TEXT.test(pick.source.note)) pick.source.note = undefined;
}

// The data the addon gets for a gear plan. `raw`: the AI's parsed answer.
// `without`: sources the player left out; a pick from one of them is dropped,
// whatever the AI made of the instruction. `finds`: auctionFinds() of the
// request, or undefined.
export function shapeGear(raw, { without = [], finds } = {}) {
  const found = list(finds).flatMap((g) => g.picks);
  const bySlot = new Map();
  for (const entry of list(raw?.slots)) {
    const slot = slotName(entry?.slot);
    if (!slot) continue;
    const picks = bySlot.get(slot) || [];
    for (const p of list(entry.picks)) {
      const pick = cleanPick(p);
      if (pick && without.includes(pick.source.type)) continue;
      // Only with finds: a request from an older addon is shaped as before.
      if (pick && finds) fromFinds(pick, found);
      if (pick && picks.length < MAX_PICKS && !picks.some((x) => x.name.toLowerCase() === pick.name.toLowerCase())) picks.push(pick);
    }
    if (picks.length) bySlot.set(slot, picks);
  }
  return {
    v: 1,
    kind: 'gear',
    summary: text(raw?.summary, 700),
    weights: cleanWeights(raw?.weights),
    weightsNote: text(raw?.weightsNote, 400) || undefined,
    slots: SLOTS.filter((s) => bySlot.has(s)).map((s) => ({ slot: s, picks: bySlot.get(s) })),
    next: texts(raw?.next, { max: 5, len: 320 }),
    notes: texts(raw?.notes, { max: 4, len: 400 }),
  };
}

// Marks picks of a lighter armor type than the character's heaviest whose
// "why" does not say so: "lighter" names the type, for the Gear tab. Nothing
// is dropped. armor: the character's heaviest type. items: the character
// data's items; the type the game gave one of them is taken over the AI's
// "armor", which is not part of the plan and is removed here.
export function markLighter(plan, { armor, items = [] } = {}) {
  const types = new Map();
  for (const it of list(items)) {
    const type = armorName(it?.type);
    if (type && num(it.itemId)) types.set(num(it.itemId), type);
  }
  const heaviest = ARMOR_TYPES.indexOf(armorName(armor));
  for (const { slot, picks } of plan.slots) {
    for (const pick of picks) {
      const type = types.get(pick.itemId) || pick.armor;
      delete pick.armor;
      if (!type || !ARMOR_SLOTS.includes(slot) || ARMOR_TYPES.indexOf(type) >= heaviest) continue;
      const said = String(pick.why || '').toLowerCase();
      if (!new RegExp(`\\b(lighter|${type})\\b`).test(said)) pick.lighter = type;
    }
  }
  return plan;
}

// Only what can be worn, without the fields that don't help choose gear.
export function equippable(items) {
  const out = list(items).filter((it) => it && typeof it === 'object' && (it.equipSlot || it.slot));
  return out.length ? out : undefined;
}
