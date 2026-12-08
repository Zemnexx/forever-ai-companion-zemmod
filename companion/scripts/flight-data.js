// The game's flight network for the quest route (Route.FlightMinutes): the
// flight points and the paths between them, with each path's length along
// the way it flies, from the game's own tables for the client's build, as
// wago.tools serves them (product wowf, WoW Forever).
//
//   node scripts/flight-data.js [build]
//
// Writes addon/ForeverAICompanion/FlightData.lua. Run it again when Forever's
// build changes, and commit the file with the addon.
//
// Left out: retired flight points (names starting "zzOLD"), the quests'
// scripted flights ("Quest Path ..."), the boats' and zeppelins' own tracks
// ("Transport, ...", "Generic, ..."); a path whose two ends are not both
// kept, that ends where it starts, or that has no points; a path whose
// points change continent partway, or that ends on another continent than it
// starts or than its points (the zeppelin, boat and Alterac Valley tracks):
// counting only part of it would understate it; and the slower of two paths
// between the same two flight points.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ADDON_SRC } from '../src/config.js';

export const DEFAULT_BUILD = '1.60.1.71309';
export const TABLES = ['TaxiNodes', 'TaxiPath', 'TaxiPathNode'];
export const OUT_FILE = path.join(ADDON_SRC, 'FlightData.lua');
const LEFT_OUT_NAMES = /^(zzOLD|Quest Path|Transport,|Generic,)/i;

export const tableUrl = (table, build = DEFAULT_BUILD) => `https://wago.tools/db2/${table}/csv?build=${encodeURIComponent(build)}`;

// A CSV text as rows of { column: text } (quoted fields, "" inside quotes,
// commas and line breaks inside quotes). Rows with a different number of
// fields than the header are left out.
export function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  const s = String(text || '');
  const endRow = () => { row.push(field); rows.push(row); row = []; field = ''; };
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quoted) {
      if (c === '"') {
        if (s[i + 1] === '"') { field += '"'; i++; } else quoted = false;
      } else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && s[i + 1] === '\n') i++;
      endRow();
    } else field += c;
  }
  if (field !== '' || row.length) endRow();
  const [header, ...rest] = rows.filter((r) => !(r.length === 1 && r[0] === ''));
  if (!header) return [];
  return rest.filter((r) => r.length === header.length).map((r) => Object.fromEntries(header.map((k, i) => [k, r[i]])));
}

const n = (v) => Number(v);

// The flight points: { id: { c, x, y, f, n } }. f: 1 Horde (MountCreatureID_0),
// 2 Alliance (MountCreatureID_1), 3 both, 0 neither.
export function flightNodes(rows) {
  const out = {};
  for (const r of rows) {
    const id = n(r.ID);
    const name = String(r.Name_lang || '');
    if (!Number.isInteger(id) || id <= 0 || !name || LEFT_OUT_NAMES.test(name)) continue;
    const f = (n(r.MountCreatureID_0) ? 1 : 0) + (n(r.MountCreatureID_1) ? 2 : 0);
    out[id] = { c: n(r.ContinentID), x: Math.round(n(r.Pos_0)), y: Math.round(n(r.Pos_1)), f, n: name };
  }
  return out;
}

// Each path's length: the 3D segments between its points in NodeIndex
// order, and the seconds it waits on the way (Delay). Returns { [pathID]:
// { yards, delay, continents (a Set), points } }.
export function pathLengths(pointRows) {
  const byPath = new Map();
  for (const r of pointRows) {
    const id = n(r.PathID);
    if (!Number.isInteger(id)) continue;
    if (!byPath.has(id)) byPath.set(id, []);
    byPath.get(id).push({ i: n(r.NodeIndex), c: n(r.ContinentID), x: n(r.Loc_0), y: n(r.Loc_1), z: n(r.Loc_2), delay: n(r.Delay) || 0 });
  }
  const out = {};
  for (const [id, pts] of byPath) {
    pts.sort((a, b) => a.i - b.i);
    let yards = 0;
    let delay = 0;
    const continents = new Set();
    pts.forEach((p, k) => {
      continents.add(p.c);
      delay += p.delay;
      const q = pts[k - 1];
      if (q && q.c === p.c) yards += Math.hypot(p.x - q.x, p.y - q.y, p.z - q.z);
    });
    out[id] = { yards, delay, continents, points: pts.length };
  }
  return out;
}

// The network: { nodes, paths: [[from, to, yards, delay]], left } from the
// three tables' rows (see the header for what is left out).
export function buildFlightData({ nodes: nodeRows, paths: pathRows, points: pointRows }) {
  const nodes = flightNodes(nodeRows);
  const lengths = pathLengths(pointRows);
  const left = { endsLeftOut: 0, sameEnds: 0, noPoints: 0, continentChange: 0, duplicate: 0 };
  const byEnds = new Map();
  for (const r of pathRows) {
    const from = n(r.FromTaxiNode);
    const to = n(r.ToTaxiNode);
    const len = lengths[n(r.ID)];
    if (!nodes[from] || !nodes[to]) { left.endsLeftOut++; continue; }
    if (from === to) { left.sameEnds++; continue; }
    if (!len || len.points < 2) { left.noPoints++; continue; }
    if (len.continents.size > 1 || nodes[from].c !== nodes[to].c || !len.continents.has(nodes[from].c)) { left.continentChange++; continue; }
    const p = [from, to, Math.round(len.yards), Math.round(len.delay)];
    // Two paths between the same flight points: the quicker one.
    const key = `${from}>${to}`;
    const had = byEnds.get(key);
    if (had) {
      left.duplicate++;
      if (p[2] + p[3] * 30 >= had[2] + had[3] * 30) continue;
    }
    byEnds.set(key, p);
  }
  const paths = [...byEnds.values()].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  return { nodes, paths, left };
}

// A Lua string literal (Lua 5.1: no \u escapes; control characters as \ddd).
export function luaString(s) {
  return `"${String(s).replace(/[\\"]/g, (c) => `\\${c}`).replace(/[\u0000-\u001f\u007f]/g, (c) => `\\${c.charCodeAt(0)}`)}"`;
}

// The data file's text.
export function toLua(data, { build = DEFAULT_BUILD, date = new Date().toISOString().slice(0, 10) } = {}) {
  const ids = Object.keys(data.nodes).map(Number).sort((a, b) => a - b);
  const lines = [
    '-- The game\'s flight network, for the quest route (Route.FlightMinutes). Generated by',
    '-- companion/scripts/flight-data.js: do not edit by hand, run it again for a new build.',
    `-- Source: wago.tools, the game's tables ${TABLES.join(', ')} (${tableUrl('<Table>', build)}).`,
    `-- Product: wowf (WoW Forever), build ${build}, made ${date}.`,
    '-- nodes: [id] = { c = continent (0 Eastern Kingdoms, 1 Kalimdor), x, y = world position in yards,',
    '--   f = 1 Horde, 2 Alliance, 3 both, n = name }. The ids are the game\'s (C_TaxiMap nodeID).',
    '-- paths: { from, to, yards along the path, seconds of delay on the way }: the direct flights.',
    'local _, ns = ...',
    'ns.FlightData = {',
    `  build = ${luaString(build)},`,
    '  nodes = {',
    ...ids.map((id) => {
      const e = data.nodes[id];
      return `    [${id}] = { c = ${e.c}, x = ${e.x}, y = ${e.y}, f = ${e.f}, n = ${luaString(e.n)} },`;
    }),
    '  },',
    '  paths = {',
  ];
  for (let i = 0; i < data.paths.length; i += 8) {
    lines.push(`    ${data.paths.slice(i, i + 8).map((p) => `{ ${p.join(', ')} },`).join(' ')}`);
  }
  lines.push('  },', '}', '');
  return lines.join('\n');
}

export async function fetchTable(table, build = DEFAULT_BUILD) {
  const res = await fetch(tableUrl(table, build));
  if (!res.ok) throw new Error(`${table}: HTTP ${res.status} from wago.tools`);
  return res.text();
}

export async function makeFlightData(build = DEFAULT_BUILD, file = OUT_FILE) {
  const [nodes, paths, points] = await Promise.all(TABLES.map((t) => fetchTable(t, build).then(parseCsv)));
  if (!nodes.length || !paths.length || !points.length) throw new Error(`wago.tools gave an empty table for build ${build}`);
  const data = buildFlightData({ nodes, paths, points });
  const text = toLua(data, { build });
  fs.writeFileSync(file, text);
  return { data, bytes: Buffer.byteLength(text), rows: { nodes: nodes.length, paths: paths.length, points: points.length } };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const build = process.argv[2] || DEFAULT_BUILD;
  try {
    const { data, bytes, rows } = await makeFlightData(build);
    const l = data.left;
    console.log(`Build ${build}: ${Object.keys(data.nodes).length} flight points, ${data.paths.length} paths, ${bytes} bytes written to ${path.relative(process.cwd(), OUT_FILE)}.`);
    console.log(`Read ${rows.nodes} nodes, ${rows.paths} paths, ${rows.points} path points. Paths left out: ${l.endsLeftOut} with an end left out, ${l.sameEnds} ending where they start, ${l.noPoints} without points, ${l.continentChange} changing continent, ${l.duplicate} a second path between the same flight points.`);
  } catch (e) {
    console.error(`The flight data was not made: ${e.message}`);
    process.exit(1);
  }
}
