// Ground travel between zones for the quest route (Route.GroundYards): where
// the zones connect on the ground (each crossing seen from both sides), the
// city gates, and each zone's road factor (the real way over the straight
// line), from Mapzeroth, a WoW Forever travel addon (MIT licensed).
//
//   node scripts/ground-data.js <path to a Mapzeroth checkout> [--source "<label>"]
//
// The source is named by the checkout's commit ("Mapzeroth d3e444b"); a
// copy of its files that is not a git checkout is named by --source
// ("Mapzeroth main, read 2026-12-15"), which also stands in for a commit.
//
// Reads, from the checkout:
//   Data/Forever/Borders.lua      the crossings: addon.Nodes.Borders (a point
//                                 per side, "BORDER_<A>_TO_<B>[_2]") and the
//                                 edges joining the two sides (cost = 0: no
//                                 travel inside; pathFactor; a quest needed)
//   Data/Forever/Geometry.lua     mapFactors: each zone's factor, worked out
//                                 from walks along the game's own roads
//   Data/Forever/PathFactors.lua  the cities' factors (measured or set by
//                                 hand); a map's own comes first, as in
//                                 Mapzeroth (TravelGraph.lua's mapFactor)
//   Data/Forever/Pois.lua, Nodes_*.lua  the cities (addon.Cities) and their
//                                 gates ("entrance" nodes, inside on the
//                                 city's map, outside on the zone's)
//   tools/border_checklist.md     a short note for a crossing with travel
//                                 inside it (a tunnel, sides apart)
//   LICENSE                       copied into the data file's header
//
// Writes addon/ForeverAICompanion/GroundData.lua. Run it again when
// Mapzeroth's data changes, and commit the file with the addon.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { ADDON_SRC } from '../src/config.js';

export const REPO_URL = 'https://github.com/tr0tsky0/Mapzeroth';
export const OUT_FILE = path.join(ADDON_SRC, 'GroundData.lua');
export const FILES = {
  borders: 'Data/Forever/Borders.lua',
  geometry: 'Data/Forever/Geometry.lua',
  pathFactors: 'Data/Forever/PathFactors.lua',
  pois: 'Data/Forever/Pois.lua',
  nodes: ['Data/Forever/Nodes_Kalimdor.lua', 'Data/Forever/Nodes_EasternKingdoms.lua', 'Data/Forever/Nodes_ZephrasIsle.lua'],
  checklist: 'tools/border_checklist.md',
  license: 'LICENSE',
};
const NOTE_MAX = 60;

// A Lua file's text without its comments ("--" to the end of a line; the
// data has no "--" inside strings).
const noComments = (text) => String(text || '').split(/\r?\n/).map((l) => l.replace(/--.*$/, '')).join('\n');

// The text of the table that starts at `marker` ("mapFactors = {"), braces
// balanced, or ''.
export function tableText(text, marker) {
  const s = noComments(text);
  const at = s.indexOf(marker);
  if (at < 0) return '';
  const open = s.indexOf('{', at + marker.length - 1);
  if (open < 0) return '';
  let depth = 0;
  for (let i = open; i < s.length; i++) {
    if (s[i] === '{') depth++;
    else if (s[i] === '}' && --depth === 0) return s.slice(open + 1, i);
  }
  return '';
}

const field = (line, name, pattern = '[-\\d.]+') => {
  const m = line.match(new RegExp(`\\b${name}\\s*=\\s*(${pattern})`));
  return m ? m[1] : undefined;
};
const str = (line, name) => field(line, name, '"[^"]*"')?.slice(1, -1);
const number = (line, name) => {
  const v = field(line, name);
  return v === undefined ? undefined : Number(v);
};

// Borders.lua's points: [{ id, mapID, x, y }] (x, y 0-1), in the file's order.
export function parseBorderPoints(text) {
  const out = [];
  for (const line of tableText(text, 'addon.Nodes.Borders = {').split('\n')) {
    const id = str(line, 'id');
    const mapID = number(line, 'mapID');
    const x = number(line, 'x');
    const y = number(line, 'y');
    if (id && /^BORDER_/.test(id) && [mapID, x, y].every(Number.isFinite)) out.push({ id, mapID, x, y });
  }
  return out;
}

// Borders.lua's edges between the two sides of a crossing: [{ from, to,
// cost, pathFactor, quest }] (undefined when the edge does not say).
export function parseBorderEdges(text) {
  const out = [];
  for (const line of noComments(text).split('\n')) {
    const from = str(line, 'from');
    const to = str(line, 'to');
    if (!from || !to || !/^BORDER_/.test(from)) continue;
    out.push({ from, to, cost: number(line, 'cost'), pathFactor: number(line, 'pathFactor'), quest: number(line, 'quest') });
  }
  return out;
}

// { [uiMapID]: factor } from a table's text ("[1411] = 1.36, ...").
function factorsIn(text) {
  const out = {};
  for (const m of text.matchAll(/\[(\d+)\]\s*=\s*([\d.]+)/g)) {
    const f = Number(m[2]);
    if (Number.isFinite(f) && f > 0) out[Number(m[1])] = f;
  }
  return out;
}
export const parseMapFactors = (text) => factorsIn(tableText(text, 'mapFactors = {'));
export const parsePathFactors = (text) => factorsIn(tableText(text, 'addon.PathFactors = {'));

// addon.Cities: { key: { mapID } }.
export function parseCities(text) {
  const out = {};
  for (const line of tableText(text, 'addon.Cities = {').split('\n')) {
    const m = line.match(/^\s*([a-z0-9_]+)\s*=\s*\{/);
    const mapID = number(line, 'mapID');
    if (m && Number.isFinite(mapID)) out[m[1]] = { mapID };
  }
  return out;
}

// The cities' gates: every node of kind "entrance" with a city, from any of
// the texts: [{ id, city, mapID, x, y }].
export function parseEntrances(...texts) {
  const out = [];
  for (const text of texts) {
    for (const line of noComments(text).split('\n')) {
      if (str(line, 'kind') !== 'entrance') continue;
      const city = str(line, 'city');
      const mapID = number(line, 'mapID');
      const x = number(line, 'x');
      const y = number(line, 'y');
      if (city && [mapID, x, y].every(Number.isFinite)) out.push({ id: str(line, 'id'), city, mapID, x, y });
    }
  }
  return out;
}

// tools/border_checklist.md's rows: [{ a, ax, ay, b, bx, by, note }] (zone
// names, x and y 0-1), the rows starting "***" (not walkable) left out.
export function parseChecklist(text) {
  const out = [];
  for (const raw of String(text || '').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line.startsWith('|')) continue;
    const cells = line.replace(/^\||\|$/g, '').split('|').map((c) => c.trim());
    if (cells.length < 4 || cells[0] === 'Zone A' || /^[-: ]*$/.test(cells[0])) continue;
    const coord = (c) => c.replace(/\.\s+(\d)/g, '.$1').split(',').map((v) => Number(v) / 100);
    const [ax, ay] = coord(cells[1]);
    const [bx, by] = coord(cells[3]);
    if (![ax, ay, bx, by].every(Number.isFinite)) continue;
    out.push({ a: cells[0], ax, ay, b: cells[2], bx, by, note: cells[4] || '' });
  }
  return out;
}

// A checklist note made short: the way through ("via Talondeep Path
// tunnel", "via Stonewrought Pass, needs a key") or the sides' distance
// ("walked, sides 357 yd apart"); "walked" when it says neither.
export function shortNote(note) {
  const s = String(note || '').replace(/\s*\[[^\]]*\]/g, '').trim();
  const apart = s.match(/sides (\d+) yd apart/i);
  if (apart) return `walked, sides ${apart[1]} yd apart`;
  const via = s.match(/\bvia\b[^,;(]*/i);
  if (via) {
    let out = via[0].trim().replace(/^Via/, 'via');
    if (/needs a key/i.test(s)) out += ', needs a key';
    return out.length > NOTE_MAX ? `${out.slice(0, NOTE_MAX - 3)}...` : out;
  }
  return 'walked';
}

const norm = (id) => String(id).replace(/_+$/, '');

// The ids the other side of a crossing may have: "BORDER_A_TO_B_2" ->
// "BORDER_B_TO_A_2" (for each "_TO_" in it, a zone's own name may hold one).
export function partnerIds(id) {
  const m = norm(id).match(/^BORDER_(.+?)(_\d+)?$/);
  if (!m) return [];
  const [, body, suffix = ''] = m;
  const out = [];
  for (let i = body.indexOf('_TO_'); i >= 0; i = body.indexOf('_TO_', i + 1)) {
    out.push(`BORDER_${body.slice(i + 4)}_TO_${body.slice(0, i)}${suffix}`);
  }
  return out;
}

// The two sides of each crossing, paired by id (a trailing "_" left out of
// the id), else by an edge joining them. Returns { pairs: [{ a, b, edge }],
// unpaired: [id] }; a pair's side a is the one first in the file.
export function pairBorders(points, edges = []) {
  const byId = new Map();
  for (const p of points) if (!byId.has(norm(p.id))) byId.set(norm(p.id), p);
  const edgeOf = new Map();
  for (const e of edges) {
    edgeOf.set(norm(e.from), e);
    edgeOf.set(norm(e.to), e);
  }
  const used = new Set();
  const pairs = [];
  const unpaired = [];
  for (const p of points) {
    const k = norm(p.id);
    if (used.has(k)) continue;
    let q = null;
    for (const cand of partnerIds(k)) {
      if (byId.has(cand) && !used.has(cand) && cand !== k) { q = byId.get(cand); break; }
    }
    const e = edgeOf.get(k);
    if (!q && e) {
      const other = norm(norm(e.from) === k ? e.to : e.from);
      if (byId.has(other) && !used.has(other) && other !== k) q = byId.get(other);
    }
    if (!q) { unpaired.push(p.id); used.add(k); continue; }
    used.add(k);
    used.add(norm(q.id));
    pairs.push({ a: p, b: q, edge: edgeOf.get(k) || edgeOf.get(norm(q.id)) || null });
  }
  return { pairs, unpaired };
}

const near = (u, v) => Math.abs(u - v) < 5e-4;
// The checklist row of a crossing (by the two sides' places, either way round).
function rowOf(rows, a, b) {
  return rows.find((r) => (near(r.ax, a.x) && near(r.ay, a.y) && near(r.bx, b.x) && near(r.by, b.y))
    || (near(r.ax, b.x) && near(r.ay, b.y) && near(r.bx, a.x) && near(r.by, a.y))) || null;
}

// Each city's gates: { city (its map), inner: [x, y, ...] on the city's
// map, outer: [map, x, y, ...] on the zones' } for every city with a gate
// outside its own map (one whose gates are all on its own map is not walled:
// Dalaran). In the addon, each inner gate joins the nearest outer one, as in
// Mapzeroth (TravelGraph.lua); with no inner gate, each outer one is the way in.
export function cityGates(cities, entrances) {
  const out = [];
  for (const key of Object.keys(cities).sort()) {
    const city = cities[key];
    const mine = entrances.filter((e) => e.city === key).sort((a, b) => String(a.id).localeCompare(String(b.id)));
    const inner = mine.filter((e) => e.mapID === city.mapID);
    const outer = mine.filter((e) => e.mapID !== city.mapID);
    if (!outer.length) continue;
    out.push({ key, city: city.mapID, inner: inner.flatMap((e) => [e.x, e.y]), outer: outer.flatMap((e) => [e.mapID, e.x, e.y]) });
  }
  return out;
}

// The data from Mapzeroth's files' texts ({ borders, geometry, pathFactors,
// pois, nodes: [texts], checklist }): { crossings: [{ mapA, xA, yA, mapB,
// xB, yB, note, quest, k }], gates, factors, unpaired, walked }.
export function buildGroundData(texts) {
  const points = parseBorderPoints(texts.borders);
  const edges = parseBorderEdges(texts.borders);
  const rows = parseChecklist(texts.checklist);
  const { pairs, unpaired } = pairBorders(points, edges);
  const crossings = pairs.map(({ a, b, edge }) => {
    const row = rowOf(rows, a, b);
    // Travel inside it: the edge has no cost of 0 (Mapzeroth works it out
    // from the sides' distance), else the checklist says "not zero travel".
    const walked = edge ? edge.cost !== 0 : /not zero travel/i.test(row?.note || '');
    const k = edge?.pathFactor ?? Number(row?.note.match(/\[factor=([\d.]+)\]/)?.[1]);
    const quest = edge?.quest ?? Number(row?.note.match(/requires quest (\d+)/i)?.[1]);
    return {
      mapA: a.mapID, xA: a.x, yA: a.y, mapB: b.mapID, xB: b.x, yB: b.y,
      note: walked ? shortNote(row?.note) : undefined,
      quest: Number.isFinite(quest) ? quest : undefined,
      k: walked && Number.isFinite(k) ? k : undefined,
    };
  });
  const factors = { ...parseMapFactors(texts.geometry), ...parsePathFactors(texts.pathFactors) };
  const gates = cityGates(parseCities(texts.pois), parseEntrances(texts.pois, ...(texts.nodes || [])));
  return { crossings, gates, factors, unpaired, walked: crossings.filter((c) => c.note).length };
}

// A Lua string literal (Lua 5.1: no \u escapes; control characters as \ddd).
export function luaString(s) {
  return `"${String(s).replace(/[\\"]/g, (c) => `\\${c}`).replace(/[\u0000-\u001f\u007f]/g, (c) => `\\${c.charCodeAt(0)}`)}"`;
}
const num = (v) => String(Number(Number(v).toFixed(4)));

// The data file's text. meta: { commit, date, license, label }: label names
// the source in place of "Mapzeroth <commit>" (a copy with no commit known).
export function toLua(data, { commit = '', date = new Date().toISOString().slice(0, 10), license = '', label = '' } = {}) {
  const source = label || `Mapzeroth${commit ? ` ${commit}` : ''}`;
  const licenseLines = String(license).replace(/\s+$/, '').split(/\r?\n/).map((l) => (l ? `-- ${l}` : '--'));
  const lines = [
    '-- Ground travel between zones, for the quest route (Route.GroundYards). Generated by',
    '-- companion/scripts/ground-data.js: do not edit by hand, run it again when the source changes.',
    label ? `-- Source: ${label} (${REPO_URL}): Data/Forever/Borders.lua`
      : `-- Source: Mapzeroth (${REPO_URL})${commit ? `, commit ${commit}` : ''}, read ${date}: Data/Forever/Borders.lua`,
    '-- (the crossings), Geometry.lua (mapFactors) and PathFactors.lua (the zones\' and cities\' factors),',
    '-- Pois.lua and Nodes_*.lua (the city gates), tools/border_checklist.md (the notes).',
    '-- crossings: { zone map A, x, y (0-1 on A), zone map B, x, y, note }: a crossing between two zones seen',
    '--   from each side (uiMapIDs). note: there is travel inside it (a tunnel, or sides apart), walked;',
    '--   none: no travel inside. quest: needed to pass (a key). k: the walk\'s own factor.',
    '-- gates: { city map, { x, y, ... inside, on the city\'s map }, { map, x, y, ... outside } }: each gate',
    '--   inside joins the nearest outside; a city with none inside is entered at each one outside.',
    '-- factors: [uiMapID] = the real way on the ground over the straight line, in that zone or city.',
    '--',
    '-- The data below is copied from Mapzeroth, under its license:',
    '--',
    ...licenseLines,
    '',
    'local _, ns = ...',
    'ns.GroundData = {',
    `  source = ${luaString(source)},`,
    '  crossings = {',
    ...data.crossings.map((c) => {
      const parts = [c.mapA, num(c.xA), num(c.yA), c.mapB, num(c.xB), num(c.yB)];
      if (c.note) parts.push(luaString(c.note));
      if (c.quest) parts.push(`quest = ${c.quest}`);
      if (c.k) parts.push(`k = ${num(c.k)}`);
      return `    { ${parts.join(', ')} },`;
    }),
    '  },',
    '  gates = {',
    ...data.gates.map((g) => `    { ${g.city}, { ${g.inner.map(num).join(', ')} }, { ${g.outer.map((v, i) => (i % 3 === 0 ? String(v) : num(v))).join(', ')} } }, -- ${g.key}`),
    '  },',
    '  factors = {',
  ];
  const ids = Object.keys(data.factors).map(Number).sort((a, b) => a - b);
  for (let i = 0; i < ids.length; i += 6) {
    lines.push(`    ${ids.slice(i, i + 6).map((id) => `[${id}] = ${num(data.factors[id])},`).join(' ')}`);
  }
  lines.push('  },', '}', '');
  return lines.join('\n');
}

// The files of a Mapzeroth checkout, as texts (a missing file reads as '').
export function readMapzeroth(dir) {
  const read = (f) => {
    try { return fs.readFileSync(path.join(dir, f), 'utf8'); } catch { return ''; }
  };
  return {
    borders: read(FILES.borders), geometry: read(FILES.geometry), pathFactors: read(FILES.pathFactors), pois: read(FILES.pois),
    nodes: FILES.nodes.map(read), checklist: read(FILES.checklist), license: read(FILES.license),
  };
}

// The checkout's commit (short), or '' when git can't tell.
export function commitOf(dir) {
  try {
    return execFileSync('git', ['-C', dir, 'rev-parse', '--short', 'HEAD'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    return '';
  }
}

// opts: { label }: the source's name (--source), for a copy that is not a
// git checkout; a checkout's commit otherwise.
export function makeGroundData(dir, file = OUT_FILE, { label = '' } = {}) {
  const texts = readMapzeroth(dir);
  if (!texts.borders) throw new Error(`no ${FILES.borders} in ${dir}`);
  if (!texts.license) throw new Error(`no ${FILES.license} in ${dir}: the data can't be copied without it`);
  const data = buildGroundData(texts);
  const commit = label ? '' : commitOf(dir);
  const text = toLua(data, { commit, license: texts.license, label });
  fs.writeFileSync(file, text);
  return { data, commit, label, bytes: Buffer.byteLength(text) };
}

// The command line: the folder, and --source "<label>" anywhere after it.
export function parseArgs(argv) {
  const out = { dir: '', label: '' };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--source') out.label = String(argv[++i] || '').trim();
    else if (!out.dir) out.dir = argv[i];
  }
  return out;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { dir, label } = parseArgs(process.argv.slice(2));
  if (!dir) {
    console.error('Usage: node scripts/ground-data.js <path to a Mapzeroth checkout> [--source "<label>"]');
    process.exit(1);
  }
  try {
    const { data, commit, bytes } = makeGroundData(dir, OUT_FILE, { label });
    console.log(`${label || `Mapzeroth ${commit || '(commit unknown)'}`}: ${data.crossings.length} crossings (${data.walked} walked), ${data.gates.length} city gates, ${Object.keys(data.factors).length} zone and city factors, ${bytes} bytes written to ${path.relative(process.cwd(), OUT_FILE)}.`);
    console.log(data.unpaired.length ? `Not paired (left out): ${data.unpaired.join(', ')}` : 'Every border point paired.');
  } catch (e) {
    console.error(`The ground data was not made: ${e.message}`);
    process.exit(1);
  }
}
