// Measures the colour of façades along the lines from 360° street photographs: node scripts/facades.mjs <work>
// Source: IGN pictures published on Panoramax, Licence Ouverte 2.0 (others are left out). Needs ffmpeg. Writes <work>/facades.json, read by buildings.mjs.
// Panoramax is a shared public service: one request at a time, spaced out, and only the pictures that show a façade not seen yet.
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { CELL } from '../src/utils/buildings.ts'

const [work] = process.argv.slice(2), read = (name) => JSON.parse(readFileSync(`${work}/${name}.json`, 'utf8')), store = `${work}/photos`, wait = (ms) => new Promise((done) => setTimeout(done, ms))
mkdirSync(store, { recursive: true })
const AGENT = { 'User-Agent': 'SetramLive/1.0 (https://setram-live.vercel.app)' }, KY = 111_320, KX = KY * Math.cos(48 * Math.PI / 180), O = { lat: 47.9, lng: .1 }, RADIAN = Math.PI / 180
const flat = (lat, lng) => [(lng - O.lng) * KX, (lat - O.lat) * KY]
function grid(size) {
  const cells = new Map(), key = (x, y) => `${Math.floor(x / size)}:${Math.floor(y / size)}`
  return { add: (x, y, v) => { const k = key(x, y); if (cells.has(k)) cells.get(k).push(v); else cells.set(k, [v]) }, at: (x, y) => cells.get(key(x, y)) ?? [],
    around: (x, y) => [-1, 0, 1].flatMap((i) => [-1, 0, 1].flatMap((j) => cells.get(key(x + i * size, y + j * size)) ?? [])) }
}

const line = grid(25), quarters = new Set()
for (const { p } of read('traces')) for (let k = 1; k < p.length; k++) {
  const a = flat(...p[k - 1]), b = flat(...p[k]), n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 12))
  for (let t = 0; t <= n; t++) {
    const x = a[0] + (b[0] - a[0]) * t / n, y = a[1] + (b[1] - a[1]) * t / n
    if (!line.at(x, y).some((q) => Math.hypot(q[0] - x, q[1] - y) < 8)) line.add(x, y, [x, y])
    quarters.add(`${Math.floor((O.lat + y / KY) / CELL.lat * 2)}_${Math.floor((O.lng + x / KX) / CELL.lng * 2)}`)
  }
}

const photos = []
let asked = 0
for (const key of quarters) {
  const name = `${store}/${key}.json`, [i, j] = key.split('_').map(Number)
  if (!existsSync(name)) for (let attempt = 0; ; attempt++) {
    const box = [j * CELL.lng / 2, i * CELL.lat / 2, (j + 1) * CELL.lng / 2, (i + 1) * CELL.lat / 2].map((v) => v.toFixed(5))
    await wait(3_000)
    const response = await fetch(`https://api.panoramax.xyz/api/search?bbox=${box}&limit=1000`, { headers: AGENT, signal: AbortSignal.timeout(60_000) }).catch(() => undefined)
    if (response?.ok) {
      const list = (await response.json()).features.filter(({ properties: p }) => p.license === 'etalab-2.0' && p['pers:interior_orientation']?.field_of_view === 360 && Number.isFinite(p['view:azimuth']))
      writeFileSync(name, JSON.stringify(list.map(({ id, geometry, properties: p, assets }) => ({ id, at: geometry.coordinates, heading: p['view:azimuth'], date: p.datetime, url: assets.sd.href }))))
      if (++asked % 40 === 0) console.log(`${asked} zones demandées sur ${quarters.size}`)
      break
    }
    if (attempt === 5) throw new Error(`Panoramax : ${response?.status ?? 'pas de réponse'}`)
    await wait((Number(response?.headers.get('retry-after')) || 60) * 1_000)
  }
  photos.push(...JSON.parse(readFileSync(name, 'utf8')))
}
// Two pictures at most per spot, on different days: another light, other lorries in front.
const taken = grid(14), chosen = photos.filter((photo) => {
  const [x, y] = photo.xy = flat(photo.at[1], photo.at[0]), day = photo.date.slice(0, 10)
  if (!line.around(x, y).some((q) => Math.hypot(q[0] - x, q[1] - y) < 22)) return false
  const near = taken.around(x, y).filter((o) => Math.hypot(o.xy[0] - x, o.xy[1] - y) < 12)
  if (near.length > 1 || near.some((o) => o.date.slice(0, 10) === day)) return false
  taken.add(x, y, photo)
  return true
})
console.log(`${photos.length} photos libres, ${chosen.length} retenues`)

const walls = grid(30), edges = grid(12)
for (const { geometry, properties: p } of read('proches')) geometry.coordinates.forEach(([outer], part) => {
  const ring = outer.map(([lng, lat]) => flat(lat, lng)), id = `${p.cleabs}:${part}`, turn = Math.sign(ring.reduce((sum, a, k) => { const b = ring[(k + 1) % ring.length]; return sum + a[0] * b[1] - b[0] * a[1] }, 0)) || 1
  for (let k = 1; k < ring.length; k++) {
    const a = ring[k - 1], b = ring[k], l = Math.hypot(b[0] - a[0], b[1] - a[1])
    if (l < .3) continue
    const wall = { id, a, b, l, height: p.hauteur, normal: [(b[1] - a[1]) / l * turn, (a[0] - b[0]) / l * turn], x: (a[0] + b[0]) / 2, y: (a[1] + b[1]) / 2 }
    if (l > 2.5 && p.hauteur > 3.4) walls.add(wall.x, wall.y, wall)
    for (let t = 0, n = Math.ceil(l / 6); t <= n; t++) edges.add(a[0] + (b[0] - a[0]) * t / n, a[1] + (b[1] - a[1]) * t / n, wall)
  }
})
const crosses = (p, q, a, b) => { const side = (u, v, w) => (v[0] - u[0]) * (w[1] - u[1]) - (v[1] - u[1]) * (w[0] - u[0]); return side(p, q, a) * side(p, q, b) < 0 && side(a, b, p) * side(a, b, q) < 0 }
function open(p, wall) {
  const q = [wall.x + wall.normal[0] * .6, wall.y + wall.normal[1] * .6], n = Math.ceil(Math.hypot(q[0] - p[0], q[1] - p[1]) / 8)
  for (let t = 0; t <= n; t++) if (edges.around(p[0] + (q[0] - p[0]) * t / n, p[1] + (q[1] - p[1]) * t / n).some((e) => crosses(p, q, e.a, e.b))) return false
  return true
}
/** Direction of the sun, x east, y north, z up: a wall in full light and one in the shade do not have the same colour. */
function sun(date, lat, lng) {
  const days = (Date.parse(date) - Date.UTC(2000, 0, 1, 12)) / 864e5, g = (357.529 + .98560028 * days) * RADIAN, l = (280.459 + .98564736 * days + 1.915 * Math.sin(g) + .02 * Math.sin(2 * g)) * RADIAN, e = 23.437 * RADIAN
  const right = Math.atan2(Math.cos(e) * Math.sin(l), Math.cos(l)), down = Math.asin(Math.sin(e) * Math.sin(l)), hour = ((18.697374558 + 24.06570982441908 * days) * 15 + lng) * RADIAN - right, f = lat * RADIAN
  return [-Math.cos(down) * Math.sin(hour), Math.cos(f) * Math.sin(down) - Math.sin(f) * Math.cos(down) * Math.cos(hour), Math.sin(f) * Math.sin(down) + Math.cos(f) * Math.cos(down) * Math.cos(hour)]
}
const W = 1_024, H = 512, median = (list) => list.sort((a, b) => a - b)[list.length >> 1]
const pixels = (buffer) => new Promise((done, fail) => {
  const run = spawn('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-f', 'mjpeg', '-i', 'pipe:0', '-vf', `scale=${W}:${H}`, '-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1']), parts = []
  run.stdout.on('data', (part) => parts.push(part)); run.on('error', fail); run.stdin.on('error', () => undefined)
  run.on('close', () => { const all = Buffer.concat(parts); if (all.length === W * H * 3) done(all); else fail(new Error('Image illisible')) })
  run.stdin.end(buffer)
})

/** Walls a picture shows well enough. */
const visible = ({ xy: [x, y] }) => walls.around(x, y).flatMap((wall) => {
  const dx = wall.x - x, dy = wall.y - y, far = Math.hypot(dx, dy), face = -(dx * wall.normal[0] + dy * wall.normal[1]) / far
  return far < 4 || far > 32 || face < .3 || !open([x, y], wall) ? [] : [{ wall, weight: face * Math.min(wall.l, 12) / (far + 6) }]
})
// The pictures showing most first; then only those that add something.
const views = new Map(), wanted = []
for (const photo of chosen.map((photo) => ({ ...photo, walls: visible(photo) })).sort((a, b) => b.walls.length - a.walls.length)) {
  const ids = new Set(photo.walls.filter(({ weight }) => weight > .12).map(({ wall }) => wall.id)), fresh = [...ids].filter((id) => !views.has(id)).length, second = [...ids].filter((id) => views.get(id) === 1).length
  if (fresh * 2 + second < 4) continue
  for (const id of ids) views.set(id, (views.get(id) ?? 0) + 1)
  wanted.push(photo)
}
console.log(`${wanted.length} photos utiles, ${views.size} bâtiments visibles`)
if (process.argv[3] === '--compte') process.exit()

const seen = new Map()
async function look({ id, xy: [x, y], at, heading, date, url, walls: shown }) {
  const name = `${store}/${id}.mesure.json`
  if (!existsSync(name)) writeFileSync(name, JSON.stringify(await measure({ x, y, at, heading, date, url, shown })))
  for (const [id, sample] of JSON.parse(readFileSync(name, 'utf8'))) { if (!seen.has(id)) seen.set(id, []); seen.get(id).push(sample) }
}
async function measure({ x, y, at, heading, date, url, shown }) {
  const response = await fetch(url, { headers: AGENT, signal: AbortSignal.timeout(60_000) }), found = []
  if (!response.ok) throw new Error(String(response.status))
  const view = await pixels(Buffer.from(await response.arrayBuffer())), light = sun(date, at[1], at[0])
  for (const { wall, weight } of shown) {
    const samples = []
    // Above parked cars and shop windows, below the gutter.
    for (let u = .12; u < .9; u += Math.min(.2, .7 / wall.l)) for (let z = Math.min(3.6, wall.height * .55); z < wall.height - .5; z += .35) {
      const px = wall.a[0] + (wall.b[0] - wall.a[0]) * u - x, py = wall.a[1] + (wall.b[1] - wall.a[1]) * u - y, turn = (Math.atan2(px, py) / RADIAN - heading + 540) % 360, up = Math.atan2(z - 2, Math.hypot(px, py)) / RADIAN
      const k = (Math.min(H - 1, Math.floor((90 - up) / 180 * H)) * W + Math.floor(turn / 360 * W) % W) * 3, [r, g, b] = [view[k], view[k + 1], view[k + 2]]
      if (b > r * 1.12 && b > 120 || g > r * 1.04 && g > b * 1.12) continue // sky, leaves
      samples.push([r, g, b])
    }
    if (samples.length < 12) continue
    // The wall itself is brighter than its windows; the very brightest are reflections and frames.
    samples.sort((p, q) => p[0] + p[1] + p[2] - q[0] - q[1] - q[2])
    const kept = samples.slice(Math.floor(samples.length * .45), Math.floor(samples.length * .9)), lit = light[2] > 0 && wall.normal[0] * light[0] + wall.normal[1] * light[1] > .2
    found.push([wall.id, { colour: [0, 1, 2].map((c) => median(kept.map((s) => s[c]))), lit, weight }])
  }
  return found
}
let done = 0, failed = 0
const queue = [...wanted]
await Promise.all(Array.from({ length: 3 }, async () => { for (let photo = queue.shift(); photo; photo = queue.shift()) { await look(photo).catch(() => { failed++ }); if (++done % 250 === 0) console.log(`${done} photos lues`) } }))

const middle = (list, c) => { const sorted = [...list].sort((a, b) => a.colour[c] - b.colour[c]), half = sorted.reduce((sum, s) => sum + s.weight, 0) / 2; let sum = 0; for (const s of sorted) if ((sum += s.weight) >= half) return s.colour[c] }
// Buildings seen both ways tell how much light and warmth the shade takes away. Some walls facing the sun stand in the shadow of others: those say nothing.
const bright = ([r, g, b]) => r * .3 + g * .59 + b * .11, whole = (list) => [0, 1, 2].map((c) => middle(list, c))
const both = [...seen.values()].map((list) => [list.filter((s) => s.lit), list.filter((s) => !s.lit)]).filter(([a, b]) => a.length && b.length).map((pair) => pair.map(whole)).filter(([a, b]) => bright(a) > bright(b) * 1.2)
const gain = [0, 1, 2].map((c) => median(both.map(([a, b]) => a[c] / b[c]))), sunny = median([...seen.values()].flatMap((list) => list.filter((s) => s.lit).map((s) => bright(s.colour))))
const mixed = new Map([...seen].map(([id, list]) => [id, whole(list.map((s) => s.lit && bright(s.colour) > sunny * .8 ? { ...s, weight: s.weight * 2 } : { ...s, colour: s.colour.map((v, c) => v * gain[c]) }))]))
// Cameras set their own exposure: the order from dark to light is kept, around the brightness of an ordinary rendered wall.
const usual = median([...mixed.values()].map(bright))
const colours = Object.fromEntries([...mixed].map(([id, colour]) => { const light = bright(colour), wished = Math.max(80, Math.min(228, 188 * (light / usual) ** .6)); return [id, colour.map((v) => Math.round(Math.min(244, wished + (v / light - 1) * wished * .85)))] }))
writeFileSync(`${work}/facades.json`, JSON.stringify(colours))
console.log(`${Object.keys(colours).length} bâtiments, ${failed} photos en échec ; ombre → soleil ${gain.map((v) => v.toFixed(2)).join(' ')} (${both.length} bâtiments vus des deux façons), clarté habituelle ${Math.round(usual)}`)
