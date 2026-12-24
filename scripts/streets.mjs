// Packs streets, tracks, trees and crossings along the lines for the driver's view: node scripts/streets.mjs <work> public/rues
// <work> comes from fetch-ign.mjs and read-osm.mjs. Streets, water and green areas: IGN BD TOPO (Licence Ouverte 2.0).
// Track surfaces, single trees and crossings: © OpenStreetMap contributors (ODbL). Pavements and trees inside green areas are drawn, not surveyed.
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { CELL } from '../src/utils/buildings.ts'
import { DENSITY, encodeStreets } from '../src/utils/streets.ts'

const [work, out] = process.argv.slice(2), read = (name) => JSON.parse(readFileSync(`${work}/${name}.json`, 'utf8'))
const KY = 111_320, KX = KY * Math.cos(48 * Math.PI / 180), NEAR = 90
const flat = ({ lat, lng }) => [lng * KX, lat * KY], point = ([lng, lat]) => ({ lat, lng }), distance = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1])
function grid(size) {
  const cells = new Map(), key = (x, y) => `${Math.floor(x / size)}:${Math.floor(y / size)}`
  return { add: ([x, y], value) => { const k = key(x, y); if (cells.has(k)) cells.get(k).push(value); else cells.set(k, [value]) },
    around: ([x, y]) => [-1, 0, 1].flatMap((a) => [-1, 0, 1].flatMap((b) => cells.get(key(x + a * size, y + b * size)) ?? [])) }
}
const along = (points, step) => points.slice(1).flatMap((b, k) => { const a = points[k], n = Math.max(1, Math.ceil(distance(a, b) / step)); return Array.from({ length: n + (k === points.length - 2 ? 1 : 0) }, (_, t) => [a[0] + (b[0] - a[0]) * t / n, a[1] + (b[1] - a[1]) * t / n]) })
function offSegment(p, a, b) { const dx = b[0] - a[0], dy = b[1] - a[1], t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy || 1))); return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy) }
const within = (p, ring) => { let odd = false; for (let k = 0, l = ring.length - 1; k < ring.length; l = k++) if (ring[k][1] > p[1] !== ring[l][1] > p[1] && p[0] < (ring[l][0] - ring[k][0]) * (p[1] - ring[k][1]) / (ring[l][1] - ring[k][1]) + ring[k][0]) odd = !odd; return odd }

const line = grid(NEAR)
for (const { p } of read('traces')) for (const q of along(p.map(([lat, lng]) => flat({ lat, lng })), 30)) line.add([Math.round(q[0] / 8) * 8, Math.round(q[1] / 8) * 8], q)
const near = (p, reach = NEAR) => line.around(p).some((q) => distance(p, q) < reach)

const cells = new Map()
const cell = (i, j) => { const key = `${i}_${j}`; if (!cells.has(key)) cells.set(key, { i, j, roads: [], tracks: [], areas: [], trees: [], crossings: [], density: new Uint8Array((DENSITY + 1) ** 2) }); return cells.get(key) }
const home = ({ lat, lng }) => cell(Math.floor(lat / CELL.lat), Math.floor(lng / CELL.lng))
/** Pieces short enough to stay around the cell they are filed in. */
function pieces(points, longest = 240) {
  const dense = points.slice(1).flatMap((b, k) => { const a = points[k], n = Math.max(1, Math.ceil(distance(flat(a), flat(b)) / longest)); return Array.from({ length: n }, (_, t) => ({ lat: a.lat + (b.lat - a.lat) * t / n, lng: a.lng + (b.lng - a.lng) * t / n })) })
  dense.push(points.at(-1))
  const list = [[dense[0]]]
  let length = 0
  for (let k = 1; k < dense.length; k++) {
    const step = distance(flat(dense[k - 1]), flat(dense[k]))
    if (length + step > longest && list.at(-1).length > 1 || list.at(-1).length > 200) { list.push([dense[k - 1]]); length = 0 }
    list.at(-1).push(dense[k])
    length += step
  }
  return list
}

const degree = new Map(), corner = ({ lat, lng }) => `${lat.toFixed(6)}:${lng.toFixed(6)}`, streets = grid(40), stats = {}
const PATHS = { Sentier: 1.8, Escalier: 2, Chemin: 2.6, 'Route empierrée': 3.4, 'Piste cyclable': 2 }
const roads = read('routes').filter(({ properties: p }) => Number(p.position_par_rapport_au_sol) >= 0 && p.nature !== 'Bac ou liaison maritime').map(({ geometry, properties: p }) => {
  const path = p.nature in PATHS, lanes = Number(p.nombre_de_voies) || (path ? 1 : 2), oneway = /Sens (direct|inverse)/.test(p.sens_de_circulation ?? '')
  return { points: geometry.coordinates.map(point), path, lanes, oneway, urban: Boolean(p.urbain), width: path ? PATHS[p.nature] : Math.max(oneway && lanes < 2 ? 3.2 : 5, Math.min(16, Number(p.largeur_de_chaussee) || 5)) }
})
for (const { points, path } of roads) if (!path) for (const end of [points[0], points.at(-1)]) degree.set(corner(end), (degree.get(corner(end)) ?? 0) + 1)
for (const road of roads) {
  const list = pieces(road.points), meets = (p) => !road.path && degree.get(corner(p)) > 2
  list.forEach((points, k) => home(points[Math.floor(points.length / 2)]).roads.push({ ...road, points, starts: !k && meets(points[0]), ends: k === list.length - 1 && meets(points.at(-1)) }))
  const flatten = road.points.map(flat)
  for (let k = 1; k < flatten.length; k++) for (const p of along([flatten[k - 1], flatten[k]], 25)) streets.add(p, { a: flatten[k - 1], b: flatten[k], road })
}

const osm = read('osm'), SURFACE = { grass: 'grass', paving_stones: 'paving', sett: 'paving', gravel: 'gravel' }, tracks = grid(40)
for (const { points, tags } of osm.tracks) {
  const list = points.map(([lat, lng]) => ({ lat, lng }))
  if (list.length < 2 || !list.some((p) => near(flat(p), 60))) continue
  for (const part of pieces(list)) home(part[Math.floor(part.length / 2)]).tracks.push({ points: part, surface: SURFACE[tags.surface] ?? 'concrete' })
  const flatten = list.map(flat)
  for (let k = 1; k < flatten.length; k++) for (const p of along([flatten[k - 1], flatten[k]], 25)) tracks.add(p, { a: flatten[k - 1], b: flatten[k] })
}

const walls = grid(60), towns = new Map()
for (const { geometry } of read('proches')) for (const [ring] of geometry.coordinates) {
  const list = ring.map(point).map(flat), box = [0, 1].map((k) => [Math.min(...list.map((p) => p[k])), Math.max(...list.map((p) => p[k]))])
  for (let x = box[0][0]; x < box[0][1] + 60; x += 60) for (let y = box[1][0]; y < box[1][1] + 60; y += 60) walls.add([Math.min(x, box[0][1]), Math.min(y, box[1][1])], list)
  const area = Math.abs(list.reduce((sum, a, k) => { const b = list[(k + 1) % list.length]; return sum + (a[0] - list[0][0]) * (b[1] - list[0][1]) - (b[0] - list[0][0]) * (a[1] - list[0][1]) }, 0)) / 2
  const { lat, lng } = point(ring[0]), key = `${Math.round(lat / CELL.lat * DENSITY)}:${Math.round(lng / CELL.lng * DENSITY)}`
  towns.set(key, (towns.get(key) ?? 0) + area)
}
const built = (p) => walls.around(p).some((ring) => within(p, ring))
const clear = (p, margin) => !streets.around(p).some(({ a, b, road }) => offSegment(p, a, b) < road.width / 2 + (road.path ? .3 : margin)) && !tracks.around(p).some(({ a, b }) => offSegment(p, a, b) < 2.6) && !built(p)

let seed = 1
const random = () => { seed = seed * 16_807 % 2_147_483_647; return seed / 2_147_483_647 }
const planted = grid(8)
function plant(p, height, kind, margin = .9) {
  if (!near(p, 58) || !clear(p, margin) || planted.around(p).some((q) => distance(p, q) < (kind === 'bush' ? 1.6 : 3.2))) return
  planted.add(p, p)
  const at = { lat: p[1] / KY, lng: p[0] / KX }
  home(at).trees.push({ ...at, height, kind })
  stats[kind] = (stats[kind] ?? 0) + 1
}
for (const [lat, lng] of osm.trees) plant(flat({ lat, lng }), 6.5 + 5 * random(), 'broad', .4)
for (const { points } of osm.rows) for (const p of along(points.map(([lat, lng]) => flat({ lat, lng })), 8)) plant(p, 7 + 4 * random(), 'broad', .4)

/** Sutherland-Hodgman: a wood or a river goes to every cell it covers, cut at the edge. */
function clip(ring, box) {
  let list = ring
  for (const [axis, limit, side] of [[0, box[0], 1], [0, box[2], -1], [1, box[1], 1], [1, box[3], -1]]) {
    const next = []
    list.forEach((b, k) => {
      const a = list.at(k - 1), da = (a[axis] - limit) * side, db = (b[axis] - limit) * side
      if (da < 0 !== db < 0) { const t = da / (da - db); next.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]) }
      if (db >= 0) next.push(b)
    })
    list = next
  }
  return list
}
for (const [name, water] of [['vegetation', false], ['eau', true]]) for (const { geometry, properties } of read(name)) for (const [outer] of geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates) {
  const ring = outer.slice(0, -1).map(([lng, lat]) => [lng, lat]), lngs = ring.map(([x]) => x), lats = ring.map(([, y]) => y)
  for (let i = Math.floor(Math.min(...lats) / CELL.lat); i <= Math.max(...lats) / CELL.lat; i++) for (let j = Math.floor(Math.min(...lngs) / CELL.lng); j <= Math.max(...lngs) / CELL.lng; j++) {
    const part = clip(ring, [j * CELL.lng, i * CELL.lat, (j + 1) * CELL.lng, (i + 1) * CELL.lat])
    if (part.length > 2 && part.some((p) => near(flat(point(p)), 160) || part.length < 12)) cell(i, j).areas.push({ water, ring: part.map(point) })
  }
  if (water) continue
  const list = ring.map(point).map(flat), xs = list.map((p) => p[0]), ys = list.map((p) => p[1]), hedge = properties.nature === 'Haie', step = hedge ? 5 : 7.5
  for (let x = Math.min(...xs); x < Math.max(...xs); x += step) for (let y = Math.min(...ys); y < Math.max(...ys); y += step) {
    const p = [x + step * random(), y + step * random()]
    if (!within(p, list)) continue
    const conifer = /conif/i.test(properties.nature) || random() < .08, bush = /Lande|Verger/.test(properties.nature) || hedge && random() < .3
    plant(p, bush ? 1.6 + 1.6 * random() : 6 + 6 * random(), bush ? 'bush' : conifer ? 'conifer' : 'broad')
  }
}

for (const { at: [lat, lng], kind, markings } of osm.crossings) {
  const p = flat({ lat, lng })
  if (!near(p) || kind === 'unmarked' || markings === 'no') continue
  const best = streets.around(p).filter(({ road }) => !road.path).map((s) => ({ ...s, off: offSegment(p, s.a, s.b) })).sort((x, y) => x.off - y.off)[0]
  if (!best || best.off > 5) continue
  // Both sources draw the middle of the street a little differently: the stripes go on the street as drawn.
  const { a, b } = best, t = Math.max(0, Math.min(1, ((p[0] - a[0]) * (b[0] - a[0]) + (p[1] - a[1]) * (b[1] - a[1])) / (distance(a, b) ** 2 || 1))), on = { lat: (a[1] + (b[1] - a[1]) * t) / KY, lng: (a[0] + (b[0] - a[0]) * t) / KX }
  home(on).crossings.push({ ...on, angle: Math.atan2(best.b[1] - best.a[1], best.b[0] - best.a[0]), width: best.road.width })
  stats.crossings = (stats.crossings ?? 0) + 1
}

rmSync(out, { recursive: true, force: true }); mkdirSync(out, { recursive: true })
const sheltered = read('stops').filter((stop) => {
  const p = flat(stop), known = osm.stops.map((s) => [distance(p, flat({ lat: s.at[0], lng: s.at[1] })), s.shelter]).sort((a, b) => a[0] - b[0])[0]
  return known[0] < 15 && known[1] === 'yes' || osm.shelters.some(([lat, lng]) => distance(p, flat({ lat, lng })) < 12)
}).map(({ id }) => id)
writeFileSync(`${out}/abris.json`, JSON.stringify(sheltered))
stats.shelters = sheltered.length
let bytes = 0, largest = 0, files = 0
for (const { i, j, ...streets } of cells.values()) {
  const middle = flat({ lat: (i + .5) * CELL.lat, lng: (j + .5) * CELL.lng })
  if (!near(middle) && !streets.roads.length && !streets.tracks.length) continue
  for (let y = 0; y <= DENSITY; y++) for (let x = 0; x <= DENSITY; x++) {
    let area = 0
    for (const a of [-1, 0, 1]) for (const b of [-1, 0, 1]) area += towns.get(`${i * DENSITY + y + a}:${j * DENSITY + x + b}`) ?? 0
    streets.density[y * (DENSITY + 1) + x] = Math.min(255, area / (9 * 70 * 70) / .42 * 255)
  }
  const data = encodeStreets(streets, i, j)
  bytes += data.byteLength; largest = Math.max(largest, data.byteLength); files++
  writeFileSync(`${out}/${i}_${j}.bin`, data)
}
const total = (name) => [...cells.values()].reduce((sum, c) => sum + c[name].length, 0)
console.log(`${files} fichiers, ${(bytes / 1e6).toFixed(2)} Mo, plus gros ${Math.round(largest / 1000)} Ko ; rues ${total('roads')}, voies ${total('tracks')}, zones ${total('areas')} ;`, JSON.stringify(stats))
