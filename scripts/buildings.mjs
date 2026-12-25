// Packs the buildings along the lines for the driver's view: node scripts/buildings.mjs <work> <relief> <out>
// Source: IGN BD TOPO, LiDAR HD and aerial photographs, Licence Ouverte 2.0. Real: outline, heights, floors, materials, roof colours. Guessed: ridge direction, missing materials.
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { CELL, encodeBuildings } from '../src/utils/buildings.ts'
import { decodeRelief, heightAt } from '../src/utils/relief.ts'

const [work, relief, out] = process.argv.slice(2), traces = `${work}/traces.json`, source = `${work}/proches.json`
const heights = new Map(), roofs = {}
function altitude(lat, lng) {
  const i = Math.floor(lat / CELL.lat), j = Math.floor(lng / CELL.lng), name = `${relief}/${i}_${j}.bin`
  if (!heights.has(name)) heights.set(name, existsSync(name) ? decodeRelief(new Uint8Array(readFileSync(name))) : undefined)
  const cell = heights.get(name)
  return cell && heightAt(cell, lng / CELL.lng - j, lat / CELL.lat - i)
}
const painted = existsSync(`${work}/facades.json`) ? JSON.parse(readFileSync(`${work}/facades.json`, 'utf8')) : {}
for (const name of readdirSync(`${work}/mesures`)) Object.assign(roofs, JSON.parse(readFileSync(`${work}/mesures/${name}`, 'utf8')).roofs)
const KY = 111_320, KX = KY * Math.cos(48 * Math.PI / 180), O = { lat: 47.9, lng: .1 }
const flat = ([lng, lat]) => [(lng - O.lng) * KX, (lat - O.lat) * KY]
const grid = (size) => {
  const cells = new Map(), key = (x, y) => `${Math.floor(x / size)}:${Math.floor(y / size)}`
  return { add: (x, y, v) => { const k = key(x, y); if (cells.has(k)) cells.get(k).push(v); else cells.set(k, [v]) },
    around: (x, y) => [-1, 0, 1].flatMap((i) => [-1, 0, 1].flatMap((j) => cells.get(key(x + i * size, y + j * size)) ?? [])) }
}

const USAGES = ['Indifférencié', 'Résidentiel', 'Commercial et services', 'Industriel', 'Annexe', 'Religieux', 'Sportif', 'Agricole']
const buildings = []
for (const { geometry, properties: p } of JSON.parse(readFileSync(source, 'utf8'))) for (const [part, [outer]] of geometry.coordinates.entries()) {
  let ring = outer.slice(0, -1).map(flat)
  // Points in line with their neighbours only cost weight.
  ring = ring.filter((b, i) => { const a = ring.at(i - 1), c = ring[(i + 1) % ring.length], l = Math.hypot(c[0] - a[0], c[1] - a[1]); return !l || Math.abs((c[0] - a[0]) * (a[1] - b[1]) - (a[0] - b[0]) * (c[1] - a[1])) / l > .12 })
  const area = ring.reduce((s, a, i) => { const b = ring[(i + 1) % ring.length]; return s + a[0] * b[1] - b[0] * a[1] }, 0) / 2
  if (ring.length < 3 || ring.length > 250 || Math.abs(area) < 6 || !(p.hauteur > 1.8)) continue
  if (area < 0) ring.reverse()
  const year = Number(p.date_d_apparition?.slice(0, 4)) || 0
  const wall = Number(p.materiaux_des_murs?.[0] || p.materiaux_des_murs?.[1]) || Number(p.materiaux_des_murs?.[1]) || 0, roof = Number(p.materiaux_de_la_toiture?.[0]) || Number(p.materiaux_de_la_toiture?.[1]) || 0
  buildings.push({ seen: roofs[`${p.cleabs}:${part}`], face: painted[`${p.cleabs}:${part}`], ring, area: Math.abs(area), at: [0, 1].map((k) => ring.reduce((s, q) => s + q[k], 0) / ring.length), eave: p.hauteur, rise: Math.max(0, (p.altitude_maximale_toit ?? 0) - (p.altitude_minimale_toit ?? Infinity)) || 0,
    floors: p.nombre_d_etages ?? 0, wall: wall === 9 ? 0 : wall, roof: roof === 9 ? 0 : roof, usage: Math.max(0, USAGES.indexOf(p.usage_1)), era: !year ? 0 : year < 1919 ? 1 : year < 1949 ? 2 : year < 1975 ? 3 : year < 2000 ? 4 : 5 })
}

const known = { wall: grid(70), roof: grid(70) }
for (const b of buildings) for (const k of ['wall', 'roof']) if (b[k]) known[k].add(...b.at, { at: b.at, v: b[k] })
let guessed = 0
for (const b of buildings) for (const k of ['wall', 'roof']) if (!b[k]) {
  const near = known[k].around(...b.at).map((o) => [Math.hypot(o.at[0] - b.at[0], o.at[1] - b.at[1]), o.v]).sort((x, y) => x[0] - y[0]).slice(0, 7)
  const votes = {}
  for (const [, v] of near) votes[v] = (votes[v] ?? 0) + 1
  b[k] = Number(Object.entries(votes).sort((x, y) => y[1] - x[1])[0]?.[0] ?? 0)
  guessed++
}

// A photograph says more than the land registry: most walls listed as stone are rendered. Houses no picture shows take after a neighbour.
const pack = ([r, g, c]) => (r >> 3) << 11 | (g >> 2) << 5 | c >> 3, faces = grid(120)
for (const b of buildings) if (b.face) faces.add(...b.at, b)
let shown = 0
for (const [k, b] of buildings.entries()) {
  const near = b.face ? undefined : faces.around(...b.at).map((o) => [Math.hypot(o.at[0] - b.at[0], o.at[1] - b.at[1]), o]).sort((x, y) => x[0] - y[0]).slice(0, 5)
  const from = b.face ? b : near[k * 7919 % (near.length || 1)]?.[1]
  if (b.face) shown++
  b.paint = from ? pack(from.face.map((v) => Math.max(24, Math.min(240, v)))) : 0
  if (!from) continue
  const [r, g, c] = from.face, warm = r / Math.max(1, c), light = r * .3 + g * .59 + c * .11
  if (b.wall < 5) b.wall = warm > 1.5 && light < 170 ? 4 : b.wall === 4 ? 0 : b.wall === 3 ? 3 : light > 178 || warm < 1.12 ? 0 : b.wall
}
console.log(`${shown} façades mesurées sur photo`)

const edges = grid(12)
buildings.forEach((b, id) => b.ring.forEach((a, i) => {
  const c = b.ring[(i + 1) % b.ring.length], n = Math.max(1, Math.ceil(Math.hypot(c[0] - a[0], c[1] - a[1]) / 8))
  for (let k = 0; k <= n; k++) edges.add(a[0] + (c[0] - a[0]) * k / n, a[1] + (c[1] - a[1]) * k / n, { id, a, c })
}))
const gap = (x, y, { a, c }) => { const dx = c[0] - a[0], dy = c[1] - a[1], t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / (dx * dx + dy * dy || 1))); return Math.hypot(x - a[0] - t * dx, y - a[1] - t * dy) }
const street = grid(40)
for (const { p } of JSON.parse(readFileSync(traces, 'utf8'))) for (let i = 1; i < p.length; i++) {
  const a = flat([p[i - 1][1], p[i - 1][0]]), c = flat([p[i][1], p[i][0]]), l = Math.hypot(c[0] - a[0], c[1] - a[1]), n = Math.max(1, Math.ceil(l / 15))
  if (l) for (let k = 0; k <= n; k++) street.add(a[0] + (c[0] - a[0]) * k / n, a[1] + (c[1] - a[1]) * k / n, { x: a[0] + (c[0] - a[0]) * k / n, y: a[1] + (c[1] - a[1]) * k / n, angle: Math.atan2(c[1] - a[1], c[0] - a[0]) })
}

// A house over a street is cut in two or three: what stands on the ground, and what is carried above the way through.
const passages = existsSync(`${work}/osm.json`) ? (JSON.parse(readFileSync(`${work}/osm.json`, 'utf8')).passages ?? []).map((way) => ({ ...way, line: way.points.map(([lat, lng]) => flat([lng, lat])) })) : []
const within = (ring, [x, y]) => ring.reduce((is, a, i) => { const c = ring[(i + 1) % ring.length]; return a[1] > y !== c[1] > y && x < (c[0] - a[0]) * (y - a[1]) / (c[1] - a[1]) + a[0] ? !is : is }, false)
const along = (line) => line.slice(1).flatMap((c, i) => { const a = line[i], n = Math.max(1, Math.ceil(Math.hypot(c[0] - a[0], c[1] - a[1]))); return Array.from({ length: n }, (_, k) => [a[0] + (c[0] - a[0]) * (k + .5) / n, a[1] + (c[1] - a[1]) * (k + .5) / n]) })
// On the basemap only, in the way of buses: a footbridge drawn down to the ground by the Médiathèque, and a hut by the Hôpital.
const spots = [{ lat: 48.004319, lng: .192547 }, { lat: 48.013205, lng: .17468 }], HALF = { tram: 1.9, road: 3.4, foot: 1.2 }
for (const way of passages) {
  way.steps = along(way.line)
  const [a, c] = [way.line[0], way.line.at(-1)], l = Math.hypot(c[0] - a[0], c[1] - a[1]) || 1
  way.dir = [(c[0] - a[0]) / l, (c[1] - a[1]) / l]
  way.half = way.kind === 'road' ? Math.max(way.width, way.lanes * 3.2, 5) / 2 + .6 : HALF[way.kind]
  way.driven = way.kind !== 'foot' && way.steps.some(([x, y]) => street.around(x, y).some((s) => Math.hypot(s.x - x, s.y - y) < 9 && Math.abs((s.x - x) * way.dir[1] - (s.y - y) * way.dir[0]) < 2.5 && Math.abs(Math.sin(s.angle - Math.atan2(way.dir[1], way.dir[0]))) < .4))
}
/** The part of an outline on one side of a line; its new edge has no windows. */
function cut(ring, side) {
  const part = []
  ring.forEach((a, i) => {
    const c = ring[(i + 1) % ring.length], da = side(a.p), dc = side(c.p)
    if (da >= 0) part.push(a)
    if (da * dc < 0) { const t = da / (da - dc); part.push({ p: [0, 1].map((k) => a.p[k] + (c.p[k] - a.p[k]) * t), blind: da >= 0 || a.blind }) }
  })
  return part.filter((a, i) => { const c = part[(i + 1) % part.length]; return Math.hypot(a.p[0] - c.p[0], a.p[1] - c.p[1]) > .05 })
}
const size = (ring) => Math.abs(ring.reduce((s, { p: a }, i) => { const c = ring[(i + 1) % ring.length].p; return s + a[0] * c[1] - c[0] * a[1] }, 0) / 2)
function opened(b) {
  const under = passages.filter((way) => way.steps.filter((p) => within(b.ring, p)).length > 1.5), main = under.find((way) => way.driven && way.kind === 'tram') ?? under.find((way) => way.driven)
  if (!main) return [b]
  const [dx, dy] = main.dir, off = ([x, y]) => (x - main.line[0][0]) * dy - (y - main.line[0][1]) * dx
  let from = Infinity, to = -Infinity
  for (const way of under) if (Math.abs(way.dir[0] * dy - way.dir[1] * dx) < .4) for (const p of way.steps) if (within(b.ring, p)) { from = Math.min(from, off(p) - way.half); to = Math.max(to, off(p) + way.half) }
  const tram = passages.some((way) => way.kind === 'tram' && way.steps.some((p) => main.steps.some((q) => Math.hypot(p[0] - q[0], p[1] - q[1]) < 15)))
  const open = Math.min(tram ? 6.6 : Math.max(4.4, main.high + .4), b.eave - 1.5), ring = b.ring.map((p, i) => ({ p, blind: b.blind[i] }))
  // Surveys disagree on where the middle of a small street is.
  if (!tram) { from -= .7; to += .7 }
  // A narrow remainder is a row of posts, not a wall.
  const middle = main.steps.filter((p) => within(b.ring, p)), [mx, my] = middle[middle.length >> 1]
  spots.push({ lat: Number((O.lat + my / KY).toFixed(6)), lng: Number((O.lng + mx / KX).toFixed(6)) })
  const step = ([x, y]) => x * dx + y * dy, posts = [], left = (side) => {
    const part = cut(ring, side), steps = part.map(({ p }) => step(p)), low = Math.min(...steps), long = Math.max(...steps) - low
    if (part.length > 2 && size(part) / long >= 3) return true
    if (part.length > 2) for (const share of [.1, .5, .9]) {
      const at = low + long * share, spots = part.flatMap(({ p: a }, i) => { const c = part[(i + 1) % part.length].p, da = step(a) - at, dc = step(c) - at; return da * dc < 0 ? [off([0, 1].map((k) => a[k] + (c[k] - a[k]) * da / (da - dc)))] : [] })
      if (Math.max(...spots) - Math.min(...spots) < .9) continue
      // Back from "along and across" to east and north.
      const across = (Math.max(...spots) + Math.min(...spots)) / 2 + main.line[0][0] * dy - main.line[0][1] * dx, x = at * dx + across * dy, y = at * dy - across * dx
      posts.push([[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([u, v]) => [x + .4 * (u * dx - v * dy), y + .4 * (u * dy + v * dx)]))
    }
    return false
  }
  if (!left((p) => from - off(p))) from = -Infinity
  if (!left((p) => off(p) - to)) to = Infinity
  const parts = [[cut(cut(ring, (p) => Math.min(1e6, off(p) - from)), (p) => Math.min(1e6, to - off(p))), open]]
  if (Number.isFinite(from)) parts.push([cut(ring, (p) => from - off(p)), 0])
  if (Number.isFinite(to)) parts.push([cut(ring, (p) => off(p) - to), 0])
  stats.opened = [...(stats.opened ?? []), `${(O.lat + main.line[0][1] / KY).toFixed(5)},${(O.lng + main.line[0][0] / KX).toFixed(5)} ${main.kind} ${open.toFixed(1)} m ${parts.map(([part]) => Math.round(size(part))).join('+')} m², ${posts.length} poteaux`]
  return parts.filter(([part]) => part.length > 2 && size(part) > 1).map(([part, open]) => ({ ...b, open, ring: part.map(({ p }) => p), blind: part.map(({ blind }) => blind) }))
    .concat(posts.map((ring) => ({ ...b, open: 0, ring, blind: ring.map(() => true), eave: open, floors: 1, usage: 3, post: true })))
}

const overhead = [], cells = new Map(), stats = { pitched: 0, flat: 0, blind: 0, edges: 0 }
buildings.forEach((b, id) => {
  b.blind = b.ring.map((a, i) => { const c = b.ring[(i + 1) % b.ring.length], x = (a[0] + c[0]) / 2, y = (a[1] + c[1]) / 2; return edges.around(x, y).some((e) => e.id !== id && gap(x, y, e) < .6) })
  stats.blind += b.blind.filter(Boolean).length; stats.edges += b.ring.length
  const span = (angle) => { const d = b.ring.map(([x, y]) => -x * Math.sin(angle) + y * Math.cos(angle)); return Math.max(...d) - Math.min(...d) }
  const sides = b.ring.map((a, i) => { const c = b.ring[(i + 1) % b.ring.length]; return { angle: Math.atan2(c[1] - a[1], c[0] - a[0]), l: Math.hypot(c[0] - a[0], c[1] - a[1]) } }).sort((x, y) => y.l - x.l).slice(0, 6)
  const axes = sides.flatMap(({ angle }) => [angle, angle + Math.PI / 2])
  let ridge = axes.reduce((best, angle) => span(angle) < span(best) - .3 ? angle : best)
  // Terraced houses turn their gutter, not their gable, towards the street.
  const front = street.around(...b.at).map((s) => [Math.hypot(s.x - b.at[0], s.y - b.at[1]), s.angle]).sort((x, y) => x[0] - y[0])[0]
  if (front && front[0] < 45 && b.blind.some(Boolean)) {
    const off = (angle) => Math.abs(Math.sin(angle - front[1])), along = axes.reduce((best, angle) => off(angle) < off(best) ? angle : best)
    if (off(along) < .35 && span(along) < 16) ridge = along
  }
  const depth = span(ridge)
  // The highest point can be a chimney or an aerial, and a wide shed has a nearly flat roof.
  let rise = Math.min(b.rise, depth * (b.usage === 5 ? 1.2 : .55))
  if (rise < .8 || depth > 26 && b.usage !== 5) { b.eave += rise * .5; rise = 0 }
  stats[rise ? 'pitched' : 'flat']++
  // The photograph is taken from high up, through a blue haze.
  if (b.seen) {
    const [r, g, c] = b.seen.map((v, k) => Math.max(20, Math.min(235, v * [1.08, 1, .9][k]))), warm = r / c
    b.tint = (r >> 3) << 11 | (g >> 2) << 5 | c >> 3
    if (rise && b.roof < 3) b.roof = warm > 1.32 ? 1 : 2
    stats.tinted = (stats.tinted ?? 0) + 1
  } else b.tint = 0
  const feet = b.ring.map(([x, y]) => altitude(O.lat + y / KY, O.lng + x / KX)).filter((v) => v !== undefined)
  b.base = feet.length ? Math.min(...feet) : 0
  if (!feet.length) stats.lost = (stats.lost ?? 0) + 1
  const lat = O.lat + b.at[1] / KY, lng = O.lng + b.at[0] / KX, key = `${Math.floor(lat / CELL.lat)}_${Math.floor(lng / CELL.lng)}`
  if (!cells.has(key)) cells.set(key, [])
  const parts = opened(b)
  if (parts.length > 1) overhead.push(...parts.map(({ ring, open, eave }) => ({ base: open, top: Math.round(eave * 10) / 10, ring: ring.map(([x, y]) => [Number((O.lng + x / KX).toFixed(6)), Number((O.lat + y / KY).toFixed(6))]) })))
  for (const part of parts) cells.get(key).push({ ...part, rise: part.post ? 0 : rise, ridge: ((ridge % Math.PI) + Math.PI) % Math.PI, ring: part.ring.map(([x, y]) => ({ lat: O.lat + y / KY, lng: O.lng + x / KX })) })
})
rmSync(out, { recursive: true, force: true }); mkdirSync(out, { recursive: true })
let bytes = 0, largest = 0
for (const [key, list] of cells) { const [i, j] = key.split('_').map(Number), data = encodeBuildings(list, i, j); bytes += data.byteLength; largest = Math.max(largest, data.byteLength); writeFileSync(`${out}/${key}.bin`, data) }
writeFileSync(`${out}/index.json`, JSON.stringify([...cells.keys()].sort()))
// The map shows these houses too, with the same way through.
if (overhead.length) writeFileSync(new URL('../src/constants/passages.json', import.meta.url), JSON.stringify({ spots, parts: overhead }))
console.log(`${buildings.length} bâtiments, ${cells.size} fichiers, ${(bytes / 1e6).toFixed(2)} Mo, plus gros ${Math.round(largest / 1000)} Ko ; matériaux déduits ${guessed}/${buildings.length * 2} ;`, JSON.stringify(stats))
