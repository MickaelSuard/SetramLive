// Measures the ground along the lines for the driver's view, from IGN surveys (Licence Ouverte 2.0):
//   node scripts/survey.mjs <work> public [cell ...]      (needs ffmpeg for the pictures)
// Writes public/relief (bare ground, LiDAR HD), public/sol (ground colour, aerial photograph without cars, trees and shadows)
// <work>/mesures (trees and roof colours) and <work>/niveaux.json (bridges and underpasses), read by streets.mjs and buildings.mjs. Finished cells are not measured again.
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { CELL } from '../src/utils/buildings.ts'
import { chooseLevels, indexRoute, legsOf, shapeGround } from '../src/utils/levels.ts'
import { decodeRelief, encodeRelief, heightAt, NODES } from '../src/utils/relief.ts'

const [work, out, ...only] = process.argv.slice(2), read = (name) => JSON.parse(readFileSync(`${work}/${name}.json`, 'utf8'))
for (const folder of [`${work}/mesures`, `${work}/terrain`, `${out}/relief`, `${out}/sol`]) mkdirSync(folder, { recursive: true })
const KY = 111_320, LAYERS = { ground: 'IGNF_LIDAR-HD_MNT_ELEVATION.ELEVATIONGRIDCOVERAGE.WGS84G', above: 'IGNF_LIDAR-HD_MNH_ELEVATION.ELEVATIONGRIDCOVERAGE.WGS84G', spare: 'ELEVATION.ELEVATIONGRIDCOVERAGE.HIGHRES', photo: 'HR.ORTHOIMAGERY.ORTHOPHOTOS', infrared: 'ORTHOIMAGERY.ORTHOPHOTOS.IRC' }

async function picture(layer, box, width, height, format) {
  const query = new URLSearchParams({ SERVICE: 'WMS', VERSION: '1.3.0', REQUEST: 'GetMap', LAYERS: layer, STYLES: '', CRS: 'EPSG:4326', BBOX: box.join(','), WIDTH: String(width), HEIGHT: String(height), FORMAT: format })
  for (let attempt = 0; ; attempt++) {
    const response = await fetch(`https://data.geopf.fr/wms-r/wms?${query}`, { signal: AbortSignal.timeout(90_000) }).catch(() => undefined)
    if (response?.ok && !response.headers.get('content-type')?.includes('xml')) return Buffer.from(await response.arrayBuffer())
    if (attempt === 6) throw new Error(`${layer} ${box} : ${response?.status ?? 'pas de réponse'}`)
    await new Promise((done) => setTimeout(done, 1500 * 2 ** attempt))
  }
}
const floats = (buffer) => new Float32Array(buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength))
const ffmpeg = (input, ...options) => new Promise((done, fail) => {
  const run = spawn('ffmpeg', ['-hide_banner', '-loglevel', 'error', ...options, 'pipe:1']), parts = []
  let trouble = ''
  run.stdout.on('data', (part) => parts.push(part))
  run.stderr.on('data', (part) => { trouble += part })
  run.on('error', fail)
  run.on('close', (code) => code ? fail(new Error(trouble)) : done(Buffer.concat(parts)))
  run.stdin.on('error', () => undefined)
  run.stdin.end(input)
})
async function colours(buffer, width, height) {
  const pixels = await ffmpeg(buffer, '-f', 'mjpeg', '-i', 'pipe:0', '-vf', `scale=${width}:${height}:flags=area`, '-f', 'rawvideo', '-pix_fmt', 'rgb24')
  if (pixels.length !== width * height * 3) throw new Error(`Image de ${pixels.length} octets`)
  return pixels
}

/** Fills what is unknown from what is known around it, coarser and coarser, then finer and finer. */
function fill(values, weights, width, height) {
  if (width < 2 && height < 2) return
  const w = Math.max(1, width + 1 >> 1), h = Math.max(1, height + 1 >> 1), half = new Float32Array(w * h * 3), known = new Float32Array(w * h)
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const from = y * width + x, to = (y >> 1) * w + (x >> 1), weight = weights[from]
    known[to] += weight
    for (let k = 0; k < 3; k++) half[to * 3 + k] += values[from * 3 + k] * weight
  }
  for (let p = 0; p < w * h; p++) { if (known[p] > 0) for (let k = 0; k < 3; k++) half[p * 3 + k] /= known[p]; known[p] = Math.min(1, known[p]) }
  fill(half, known, w, h)
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const p = y * width + x, lack = 1 - Math.min(1, weights[p])
    if (lack <= 0) continue
    const fx = Math.max(0, Math.min(w - 1, x / 2 - .25)), fy = Math.max(0, Math.min(h - 1, y / 2 - .25)), x0 = Math.floor(fx), y0 = Math.floor(fy), x1 = Math.min(w - 1, x0 + 1), y1 = Math.min(h - 1, y0 + 1), tx = fx - x0, ty = fy - y0
    for (let k = 0; k < 3; k++) {
      const soft = (half[(y0 * w + x0) * 3 + k] * (1 - tx) + half[(y0 * w + x1) * 3 + k] * tx) * (1 - ty) + (half[(y1 * w + x0) * 3 + k] * (1 - tx) + half[(y1 * w + x1) * 3 + k] * tx) * ty
      values[p * 3 + k] = values[p * 3 + k] * (1 - lack) + soft * lack
    }
  }
}

const traces = read('traces').map(({ p }) => p), footprints = new Map(), spans = [], tunnels = [], ordinary = [], conifers = []
for (const { geometry, properties } of read('proches')) geometry.coordinates.forEach(([ring], part) => {
  const lat = ring.reduce((sum, p) => sum + p[1], 0) / ring.length, lng = ring.reduce((sum, p) => sum + p[0], 0) / ring.length
  for (let i = Math.floor((lat - .001) / CELL.lat); i <= Math.floor((lat + .001) / CELL.lat); i++) for (let j = Math.floor((lng - .0015) / CELL.lng); j <= Math.floor((lng + .0015) / CELL.lng); j++) {
    const key = `${i}_${j}`, own = i === Math.floor(lat / CELL.lat) && j === Math.floor(lng / CELL.lng)
    if (!footprints.has(key)) footprints.set(key, [])
    footprints.get(key).push({ id: `${properties.cleabs}:${part}`, ring, own })
  }
})
for (const { geometry, properties } of read('vegetation')) if (/conif/i.test(properties.nature)) for (const [ring] of geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates) conifers.push(ring)
// Bridges are missing from the bare ground: their own height is known, and only those a line runs along are rebuilt.
const beat = new Map(), spot = (lat, lng) => `${Math.round(lat * KY / 6)}:${Math.round(lng * KY * .669 / 6)}`, course = (a, b) => Math.atan2((b[0] - a[0]) * KY, (b[1] - a[1]) * KY * .669)
for (const line of traces) for (let k = 1; k < line.length; k++) {
  const [a, b] = [line[k - 1], line[k]], n = Math.max(1, Math.ceil(Math.hypot((b[0] - a[0]) * KY, (b[1] - a[1]) * KY * .669) / 4)), way = course(a, b)
  for (let t = 0; t <= n; t++) { const key = spot(a[0] + (b[0] - a[0]) * t / n, a[1] + (b[1] - a[1]) * t / n), ways = beat.get(key); if (!ways) beat.set(key, [way]); else if (!ways.some((w) => Math.abs(Math.sin(w - way)) < .1)) ways.push(way) }
}
/** Whether a line runs along a street, and not merely across it. */
const driven = (points) => {
  let on = 0, all = 0
  for (let k = 1; k < points.length; k++) {
    const [a, b] = [points[k - 1], points[k]], way = course(a, b), n = Math.max(1, Math.ceil(Math.hypot((b[0] - a[0]) * KY, (b[1] - a[1]) * KY * .669) / 5))
    for (let t = 0; t <= n; t++) { all++; const lat = a[0] + (b[0] - a[0]) * t / n, lng = a[1] + (b[1] - a[1]) * t / n; on += [-1, 0, 1].some((y) => [-1, 0, 1].some((x) => beat.get(spot(lat + y * 6 / KY, lng + x * 6 / KY / .669))?.some((w) => Math.abs(Math.sin(w - way)) < .45))) }
  }
  return on > all * .7
}
const PATHS = /Sentier|Escalier|Chemin|empierrée|cyclable/
for (const { geometry, properties } of read('routes')) {
  const points = geometry.coordinates.map(([lng, lat, z]) => [lat, lng, z]), place = Number(properties.position_par_rapport_au_sol) || 0
  if (PATHS.test(properties.nature) || !points.every(([, , z]) => z > 20 && z < 200) || !driven(points)) continue
  (place > 0 ? spans : place < 0 ? tunnels : ordinary).push({ id: properties.cleabs, points, half: (Number(properties.largeur_de_chaussee) || 6) / 2 + 3 })
}
for (const { points, tags } of read('osm').tracks) if (tags.bridge) spans.push({ points: points.map(([lat, lng]) => [lat, lng]), half: 4, rail: true })

async function survey(key, full) {
  const [i, j] = key.split('_').map(Number), south = i * CELL.lat, west = j * CELL.lng, KX = KY * Math.cos((south + CELL.lat / 2) * Math.PI / 180)
  const W = Math.round(CELL.lng * KX), H = Math.round(CELL.lat * KY), box = [south, west, south + CELL.lat, west + CELL.lng]
  // Heights: four readings per interval, averaged, on nodes shared with the neighbouring cells.
  const F = 4, size = (NODES + 1) * F, dy = CELL.lat / (NODES - 1), dx = CELL.lng / (NODES - 1), wide = [south - dy, west - dx, south + CELL.lat + dy, west + CELL.lng + dx]
  const [ground, spare, above, photo, infrared] = await Promise.all([picture(LAYERS.ground, wide, size, size, 'image/x-bil;bits=32'), picture(LAYERS.spare, wide, size, size, 'image/x-bil;bits=32'), full && picture(LAYERS.above, box, W, H, 'image/x-bil;bits=32'),
    full && picture(LAYERS.photo, box, W * 2, H * 2, 'image/jpeg').then((data) => colours(data, W, H)), full && picture(LAYERS.infrared, box, W, H, 'image/jpeg').then((data) => colours(data, W, H))])
  const fine = floats(ground), rough = floats(spare), sane = (v) => v > -20 && v < 400, heights = new Float32Array(NODES * NODES)
  for (let y = 0; y < NODES; y++) for (let x = 0; x < NODES; x++) {
    let sum = 0, count = 0
    for (let a = -2; a < 2; a++) for (let b = -2; b < 2; b++) { const p = ((NODES - y) * F + a) * size + (x + 1) * F + b, v = sane(fine[p]) ? fine[p] : rough[p]; if (sane(v)) { sum += v; count++ } }
    heights[y * NODES + x] = count ? sum / count : NaN
  }
  const typical = heights.find(Number.isFinite) ?? 50
  for (let p = 0; p < heights.length; p++) if (!Number.isFinite(heights[p])) heights[p] = p ? heights[p - 1] : typical
  writeFileSync(`${work}/terrain/${key}.bin`, encodeRelief(heights))
  if (!full) return `${key} : terrain`

  const top = floats(above), px = (lng) => (lng - west) * KX / (CELL.lng * KX) * W, py = (lat) => (south + CELL.lat - lat) / CELL.lat * H
  /** Pixels inside an outline. */
  const cover = (ring, each) => {
    const list = ring.map(([lng, lat]) => [px(lng), py(lat)]), from = Math.max(0, Math.floor(Math.min(...list.map((p) => p[1])))), to = Math.min(H - 1, Math.ceil(Math.max(...list.map((p) => p[1]))))
    for (let y = from; y <= to; y++) {
      const cuts = []
      for (let k = 1; k < list.length; k++) { const [a, b] = [list[k - 1], list[k]], c = y + .5; if (a[1] > c !== b[1] > c) cuts.push(a[0] + (b[0] - a[0]) * (c - a[1]) / (b[1] - a[1])) }
      cuts.sort((a, b) => a - b)
      for (let k = 0; k + 1 < cuts.length; k += 2) for (let x = Math.max(0, Math.ceil(cuts[k] - .5)); x <= Math.min(W - 1, Math.floor(cuts[k + 1] - .5)); x++) each(y * W + x)
    }
  }
  const built = new Uint8Array(W * H), roofs = {}
  for (const { id, ring, own } of footprints.get(key) ?? []) {
    const seen = []
    cover(ring, (p) => { built[p] = 1; if (own && top[p] > 1.5) seen.push(p) })
    if (seen.length < 6) continue
    // The middle of the brighter half: the sunny slope, without its shadows.
    const light = (p) => photo[p * 3] + photo[p * 3 + 1] + photo[p * 3 + 2], bright = seen.sort((a, b) => light(a) - light(b)).slice(seen.length >> 1), median = (k) => bright.map((p) => photo[p * 3 + k]).sort((a, b) => a - b)[bright.length >> 1]
    roofs[id] = [median(0), median(1), median(2)]
  }
  const green = new Float32Array(W * H), pines = new Uint8Array(W * H)
  for (let p = 0; p < W * H; p++) { const n = infrared[p * 3], r = infrared[p * 3 + 1]; green[p] = (n - r) / (n + r + 1) }
  for (const ring of conifers) if (ring.some(([lng, lat]) => lng > west && lng < west + CELL.lng && lat > south && lat < south + CELL.lat)) cover(ring, (p) => { pines[p] = 1 })

  // Trees: the highest point of each crown.
  const crown = new Float32Array(W * H), trees = []
  for (let p = 0; p < W * H; p++) crown[p] = !built[p] && green[p] > (top[p] > 2.2 ? .1 : .14) && top[p] > .9 && top[p] < 40 ? top[p] : 0
  const soft = new Float32Array(W * H)
  for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) { const p = y * W + x; if (crown[p]) { let sum = 0; for (let a = -1; a < 2; a++) for (let b = -1; b < 2; b++) sum += crown[p + a * W + b] * (a || b ? 1 : 2); soft[p] = sum / 10 } }
  const peaks = []
  for (let y = 2; y < H - 2; y++) for (let x = 2; x < W - 2; x++) {
    const p = y * W + x, h = soft[p]
    if (h < .8) continue
    const reach = h > 9 ? 2 : 1
    let highest = true
    for (let a = -reach; a <= reach && highest; a++) for (let b = -reach; b <= reach; b++) if (soft[p + a * W + b] > h || soft[p + a * W + b] === h && (a < 0 || !a && b < 0)) { highest = false; break }
    if (highest) peaks.push([h, x, y, p])
  }
  const claimed = new Uint8Array(W * H)
  for (const [, x, y, p] of peaks.sort((a, b) => b[0] - a[0])) {
    if (claimed[p]) continue
    const height = Math.max(crown[p], soft[p]), most = Math.min(7, 1.2 + height * .34)
    let area = 0
    for (let a = -7; a <= 7; a++) for (let b = -7; b <= 7; b++) { const q = (y + a) * W + x + b; if (Math.hypot(a, b) <= most && y + a >= 0 && y + a < H && x + b >= 0 && x + b < W && !claimed[q] && crown[q] > height * .45) { area++; if (Math.hypot(a, b) <= most * .72) claimed[q] = 1 } }
    const radius = Math.sqrt(area / Math.PI)
    if (radius < (height < 2.4 ? .55 : .7)) continue
    trees.push([Number((south + CELL.lat - (y + .5) / H * CELL.lat).toFixed(6)), Number((west + (x + .5) / W * CELL.lng).toFixed(6)), Number(height.toFixed(1)), Number(radius.toFixed(1)), height < 3.2 ? 2 : pines[p] ? 1 : 0])
  }

  // Ground: what stands on it or shades it is unknown, and comes from the lit ground around.
  const values = new Float32Array(W * H * 3), weights = new Float32Array(W * H), stands = new Uint8Array(W * H)
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const p = y * W + x; if (!built[p] && top[p] <= .45) continue; const wide = !built[p] && top[p] > 2 && green[p] > .06 ? 3 : 1; for (let a = -wide; a <= wide; a++) for (let b = -wide; b <= wide; b++) if (y + a >= 0 && y + a < H && x + b >= 0 && x + b < W) stands[p + a * W + b] = 1 }
  for (let p = 0; p < W * H; p++) {
    const [r, g, b] = [photo[p * 3], photo[p * 3 + 1], photo[p * 3 + 2]], light = r * .3 + g * .59 + b * .11, lit = Math.max(0, Math.min(1, (light - 62) / 34))
    // Shaded ground still says something where nothing lit is near, once brightened and freed from the blue of the sky.
    weights[p] = stands[p] ? 0 : Math.max(.012, lit)
    const gain = lit < .5 ? Math.min(2.6, 112 / Math.max(28, light)) : 1, grass = Math.max(0, Math.min(1, (green[p] - .04) / .1)), warm = lit < .5 ? [1.1, 1, .84] : [1.04, 1, .93]
    // Lawns are yellow in summer: no infrared, but warmer than any street, and never as bright as sand or concrete.
    const dry = Math.max(0, Math.min(1, ((r - b) / Math.max(30, light) - .11) / .06)) * Math.max(0, Math.min(1, (178 - light) / 30)) * lit, soil = Math.max(grass, dry)
    let c = [r * gain * warm[0], g * gain * warm[1], b * gain * warm[2]]
    // Grass is told apart by its infrared: its green is made plain enough for the shader to recognise.
    const l = c[0] * .3 + c[1] * .59 + c[2] * .11
    c = c.map((v, k) => v * (1 - soil * .9) + [l * .93, l * 1.12, l * .56][k] * soil * .9)
    if (soil < .3) c[1] = Math.min(c[1], Math.max(c[0], c[2]))
    for (let k = 0; k < 3; k++) values[p * 3 + k] = c[k]
  }
  fill(values, weights, W, H)
  writeFileSync(`${out}/sol/${key}.webp`, await ffmpeg(Buffer.from(Uint8ClampedArray.from(values).buffer), '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', `${W}x${H}`, '-i', 'pipe:0', '-vf', 'scale=1024:1024:flags=area', '-c:v', 'libwebp', '-quality', '58', '-compression_level', '6', '-f', 'webp'))
  writeFileSync(`${work}/mesures/${key}.json`, JSON.stringify({ trees, roofs }))
  const list = [...heights].sort((a, b) => a - b)
  return `${key} : altitude ${list[0].toFixed(0)} à ${list.at(-1).toFixed(0)} m, ${trees.length} arbres, ${Object.keys(roofs).length} toits`
}

const keys = only.length ? only : readdirSync(`${out}/rues`).filter((name) => name.endsWith('.bin')).map((name) => name.split('.')[0]), known = (key) => existsSync(`${work}/mesures/${key}.json`), queue = keys.filter((key) => only.length || !known(key) || !existsSync(`${work}/terrain/${key}.bin`))
let done = keys.length - queue.length, failed = 0
console.log(`${keys.length} cellules, ${done} déjà faites, ${spans.length} ponts et ${tunnels.length} tunnels empruntés`)
await Promise.all(Array.from({ length: 3 }, async () => { for (let key = queue.shift(); key; key = queue.shift()) try { const line = await survey(key, only.length || !known(key)); done++; if (only.length || done % 20 === 0) console.log(done, line) } catch (error) { failed++; console.log(key, 'ÉCHEC', String(error).slice(0, 200)) } }))

// The land is known; now come the streets that leave it, over bridges and under embankments.
const sheets = new Map(keys.filter((key) => existsSync(`${work}/terrain/${key}.bin`)).map((key) => [key, decodeRelief(new Uint8Array(readFileSync(`${work}/terrain/${key}.bin`)))])), last = NODES - 1
const level = (lat, lng) => { const i = Math.floor(lat / CELL.lat), j = Math.floor(lng / CELL.lng), sheet = sheets.get(`${i}_${j}`); return sheet && heightAt(sheet, lng / CELL.lng - j, lat / CELL.lat - i) }
const walk = (points, each) => { for (let k = 1; k < points.length; k++) { const a = points[k - 1], b = points[k], n = Math.max(1, Math.ceil(Math.hypot((b[0] - a[0]) * KY, (b[1] - a[1]) * KY * .669) / 5)); for (let t = 0; t <= n; t++) each(a.map((v, f) => v + (b[f] - v) * t / n)) } }
// Where a street is known to run well below the surveyed land, it goes under something the survey took for a hill.
const sunken = ordinary.filter(({ points }) => { let deep = 0; walk(points, ([lat, lng, z]) => { deep = Math.max(deep, (level(lat, lng) ?? z) - z) }); return deep > 2 })
for (const { points } of spans) if (points[0].length < 3) { // no height of its own: straight from one bank to the other
  const ends = [points[0], points.at(-1)].map((p) => level(...p)), lengths = [0]
  for (let k = 1; k < points.length; k++) lengths.push(lengths[k - 1] + Math.hypot((points[k][0] - points[k - 1][0]) * KY, (points[k][1] - points[k - 1][1]) * KY * .669))
  points.forEach((p, k) => { p[2] = ends.includes(undefined) ? -Infinity : ends[0] + (ends[1] - ends[0]) * lengths[k] / lengths.at(-1) })
}
// Which of them shapes the ground depends on the route being driven: src/utils/levels.ts decides, on the phone.
const levels = [[spans, false], [sunken, true], [tunnels, true]].flatMap(([list, under]) => list.filter(({ points }) => points.every(([, , z]) => Number.isFinite(z))).map(({ id, points, half, rail }) => ({ id, under, rail: Boolean(rail), half, points })))
const formed = new Map([...sheets].map(([key, sheet]) => [key, sheet.slice()]))

// Neighbouring cells are read apart: their shared edge gets a single height, without a step in the street.
let worst = 0
for (const [key, own] of formed) {
  const [i, j] = key.split('_').map(Number), at = (a, b) => formed.get(`${i + a}_${j + b}`)
  const join = (list) => {
    const known = list.filter(([sheet]) => sheet), values = known.map(([sheet, k]) => sheet[k]), mean = values.reduce((sum, v) => sum + v, 0) / values.length
    worst = Math.max(worst, Math.max(...values) - Math.min(...values))
    for (const [sheet, k] of known) sheet[k] = mean
  }
  for (let k = 1; k < last; k++) { join([[own, k * NODES + last], [at(0, 1), k * NODES]]); join([[own, last * NODES + k], [at(1, 0), k]]) }
  // The four cells around a corner, seen from any of them.
  for (const a of [0, 1]) for (const b of [0, 1]) join([-1, 0].flatMap((c) => [-1, 0].map((d) => [at(a + c, b + d), (c ? last : 0) * NODES + (d ? last : 0)])))
}

// Where surveys still contradict each other along a line, its street would jump: no street here climbs more than STEEP.
const STEEP = .11, evened = [], legs = traces.flatMap((line) => legsOf(levels, line.map(([lat, lng]) => ({ lat, lng }))))
// Slopes evened for one line can disturb another: go round again until none is left.
for (let round = 0, before = -1; round < 6 && evened.length !== before; round++) { before = evened.length; for (const leg of legs) {
  const line = leg.map(({ lat, lng }) => [lat, lng]), all = [...levels, ...evened], route = indexRoute(leg), choices = chooseLevels(all, route), shaped = new Map(), spots = []
  walk(line, (p) => { const q = spots.at(-1); if (!q || Math.hypot((p[0] - q[0]) * KY, (p[1] - q[1]) * KY * .669) > 3) spots.push([p[0], p[1]]) })
  const height = (lat, lng) => {
    const i = Math.floor(lat / CELL.lat), j = Math.floor(lng / CELL.lng), key = `${i}_${j}`
    if (!shaped.has(key)) shaped.set(key, formed.has(key) ? shapeGround(formed.get(key), i, j, all, choices, route) : undefined)
    return shaped.get(key) && heightAt(shaped.get(key), lng / CELL.lng - j, lat / CELL.lat - i)
  }
  const at = [0], real = spots.map(([lat, lng]) => height(lat, lng))
  for (let k = 1; k < spots.length; k++) at.push(at[k - 1] + Math.hypot((spots[k][0] - spots[k - 1][0]) * KY, (spots[k][1] - spots[k - 1][1]) * KY * .669))
  const known = real.map((v, k) => v === undefined ? undefined : k).filter((k) => k !== undefined), low = [...real], high = [...real]
  for (const order of [known, [...known].reverse()]) for (let n = 1; n < order.length; n++) { const k = order[n], l = order[n - 1], most = Math.abs(at[k] - at[l]) * STEEP; low[k] = Math.min(low[k], low[l] + most); high[k] = Math.max(high[k], high[l] - most) }
  // The lane is a few metres to the right of the published way: it must not run along the edge of a wall.
  const aside = (k) => { const a = spots[Math.max(0, k - 1)], b = spots[Math.min(spots.length - 1, k + 1)], north = (b[0] - a[0]) * KY, east = (b[1] - a[1]) * KY * .669, l = Math.hypot(north, east) || 1; return height(spots[k][0] - east / l * 4 / KY, spots[k][1] + north / l * 4 / KY / .669) }
  const even = real.map((v, k) => v === undefined ? undefined : (low[k] + high[k]) / 2), off = (k) => even[k] !== undefined && (Math.abs(even[k] - real[k]) > .2 || Math.abs((aside(k) ?? real[k]) - even[k]) > 1.8)
  for (let from = 0; from < spots.length; from++) {
    if (!off(from)) continue
    let to = from
    while (to + 1 < spots.length && [1, 2, 3, 4].some((n) => off(to + n))) to++
    const points = spots.slice(Math.max(0, from - 2), to + 3).map(([lat, lng], n) => [lat, lng, even[Math.max(0, from - 2) + n]]).filter(([, , z]) => z !== undefined)
    if (points.length > 1) evened.push({ under: false, even: true, rail: false, half: 9, points })
    from = to
  }
} }
writeFileSync(`${work}/niveaux.json`, JSON.stringify([...levels, ...evened]))
for (const [key, sheet] of formed) writeFileSync(`${out}/relief/${key}.bin`, encodeRelief(sheet))
console.log(`${done} cellules prêtes, ${failed} en échec ; ${sunken.length} rues sous un talus ; ${evened.length} pentes adoucies ; écart le plus grand entre voisines ${worst.toFixed(2)} m`)
