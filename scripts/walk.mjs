// Streets, paths and footbridges one can walk along around the stops, from an OpenStreetMap extract (ODbL):
//   node scripts/walk.mjs sarthe.osm.pbf public/reseau.bin public/marche.bin
import { readFileSync, writeFileSync } from 'node:fs'
import { runnerImport } from 'vite'
import { readOsm } from './pbf.mjs'

const load = async (path) => (await runnerImport(new URL(path, import.meta.url).pathname, { configFile: false, logLevel: 'error' })).module
const [source, networkFile, out] = process.argv.slice(2), { simplify, unpackNetwork } = await load('../src/utils/networkPack.ts'), { packStreets } = await load('../src/utils/walk.ts')
const FINE = 1e5, KY = 111_320, KX = KY * .669, AROUND_M = 1_200, CELL = 400
const { stops } = unpackNetwork(readFileSync(networkFile)).network

// Only what is within a walk of a stop.
const near = new Set(), reach = Math.ceil(AROUND_M / CELL), cell = (lat, lng) => [Math.floor(lat * KY / CELL), Math.floor(lng * KX / CELL)]
for (const { lat, lng } of stops) { const [y, x] = cell(lat, lng); for (let dy = -reach; dy <= reach; dy++) for (let dx = -reach; dx <= reach; dx++) near.add(`${y + dy},${x + dx}`) }
const places = new Map(), ways = []
const NEVER = /^(motorway|motorway_link|trunk|trunk_link|proposed|construction|corridor|platform|raceway|bus_guideway|elevator|razed|abandoned)$/, no = /^(no|private|customers|delivery|permit|agricultural|forestry|military)$/
function walkable({ highway, foot, access, area, service, railway, public_transport }) {
  if (railway === 'platform' || public_transport === 'platform' || highway === 'platform') return true
  if (!highway || /^(no|private|use_sidepath)$/.test(foot ?? '')) return false
  const welcome = /^(yes|designated|permissive)$/.test(foot ?? '')
  if (NEVER.test(highway)) return welcome && /^trunk/.test(highway)
  return (welcome || !no.test(access ?? '')) && (welcome || service !== 'driveway') && area !== 'no'
}
readOsm(source, (_, [lat, lng], id) => { if (near.has(String(cell(lat, lng)))) places.set(id, { lat, lng }) }, (tags, ids) => { if (walkable(tags)) ways.push(ids) })

// Cut where the ways meet, or leave the area.
const uses = new Map(), runs = []
for (const ids of ways) { let run = []; for (const id of [...ids, undefined]) { if (id !== undefined && places.has(id)) { run.push(id); continue } if (run.length > 1) runs.push(run); run = [] } }
for (const run of runs) run.forEach((id, k) => uses.set(id, (uses.get(id) ?? 0) + (k && k < run.length - 1 ? 1 : 2)))
let lines = []
for (const run of runs) { let from = 0; for (let k = 1; k < run.length; k++) if (uses.get(run[k]) > 1 || k === run.length - 1) { lines.push(run.slice(from, k + 1)); from = k } }
// One long line instead of several where nothing branches off.
const ends = new Map(), touch = (id, line, add) => { const set = ends.get(id) ?? new Set(); if (add) set.add(line); else set.delete(line); ends.set(id, set) }
const alive = new Set(lines.filter((line) => line.length > 1 && !(line.length === 2 && line[0] === line[1])))
for (const line of alive) { touch(line[0], line, true); touch(line.at(-1), line, true) }
for (const [id, set] of ends) if (set.size === 2) {
  const [a, b] = set
  if (a[0] === a.at(-1) || b[0] === b.at(-1)) continue
  const joined = [...(a.at(-1) === id ? a : [...a].reverse()), ...(b[0] === id ? b : [...b].reverse()).slice(1)]
  for (const old of [a, b]) { alive.delete(old); touch(old[0], old, false); touch(old.at(-1), old, false) }
  alive.add(joined); touch(joined[0], joined, true); touch(joined.at(-1), joined, true)
}
lines = [...alive]
// Leave out the islands: a courtyard, a path that starts outside the area.
const root = new Map(), find = (id) => { let top = id; while (root.get(top) !== top) top = root.get(top); while (root.get(id) !== top) { const up = root.get(id); root.set(id, top); id = up } return top }
for (const line of lines) for (const id of [line[0], line.at(-1)]) if (!root.has(id)) root.set(id, id)
for (const line of lines) root.set(find(line[0]), find(line.at(-1)))
const sizes = new Map(); for (const line of lines) sizes.set(find(line[0]), (sizes.get(find(line[0])) ?? 0) + line.length)
const main = [...sizes].filter(([, size]) => size > 400).map(([id]) => id)
lines = lines.filter((line) => main.includes(find(line[0])))

const spread = (id) => { const { lat, lng } = places.get(id), [y, x] = cell(lat, lng); return y * 1e6 + (y % 2 ? x : 1e5 - x) }
const order = [...new Set(lines.flatMap((line) => [line[0], line.at(-1)]))].sort((a, b) => spread(a) - spread(b)), at = new Map(order.map((id, k) => [id, k]))
const round = ({ lat, lng }) => [Math.round(lat * FINE), Math.round(lng * FINE)], nodes = []
let y = 0, x = 0
for (const id of order) { const [lat, lng] = round(places.get(id)); nodes.push(lat - y, lng - x); y = lat; x = lng }
let last = 0
const packed = lines.map((line) => { const a = at.get(line[0]), b = at.get(line.at(-1)); return a <= b ? { a, b, line } : { a: b, b: a, line: [...line].reverse() } }).sort((p, q) => p.a - q.a || p.b - q.b).map(({ a, b, line }) => {
  const row = [a - last, b - a]; last = a
  let [lat, lng] = round(places.get(line[0]))
  for (const p of simplify(line.map((id) => places.get(id)), 3).slice(1, -1)) { const [v, u] = round(p); row.push(v - lat, u - lng); lat = v; lng = u }
  return row
})
const bytes = packStreets({ nodes, lines: packed })
writeFileSync(out, bytes)
console.log(`${ways.length} voies, ${order.length} carrefours, ${packed.length} tronçons, ${main.length} ensemble(s), ${Math.round(bytes.length / 1000)} Ko`)
