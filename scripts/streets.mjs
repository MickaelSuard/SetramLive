// Packs streets, tracks, trees and crossings along the lines for the driver's view: node scripts/streets.mjs <work> public/relief public/rues
// <work> comes from fetch-ign.mjs, read-osm.mjs and survey.mjs. Streets and water: IGN BD TOPO; trees: IGN LiDAR HD (Licence Ouverte 2.0).
// Track surfaces and crossings: © OpenStreetMap contributors (ODbL). Pavements are drawn, not surveyed.
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { CELL } from '../src/utils/buildings.ts'
import { decodeRelief, heightAt } from '../src/utils/relief.ts'
import { DENSITY, encodeStreets } from '../src/utils/streets.ts'

const [work, relief, out] = process.argv.slice(2), read = (name) => JSON.parse(readFileSync(`${work}/${name}.json`, 'utf8'))
const KY = 111_320, KX = KY * Math.cos(48 * Math.PI / 180), NEAR = 90
const flat = ({ lat, lng }) => [lng * KX, lat * KY], point = ([lng, lat, z]) => ({ lat, lng, z }), distance = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1])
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
const cell = (i, j) => { const key = `${i}_${j}`; if (!cells.has(key)) cells.set(key, { i, j, roads: [], tracks: [], areas: [], trees: [], crossings: [], decks: [], barriers: [], masts: [], density: new Uint8Array((DENSITY + 1) ** 2) }); return cells.get(key) }
const home = ({ lat, lng }) => cell(Math.floor(lat / CELL.lat), Math.floor(lng / CELL.lng))
/** Pieces cut at the edge of the cells: each lies on the relief of a single one. */
function pieces(whole, longest = 240) {
  const points = [whole[0]], edges = new Set()
  for (let k = 1; k < whole.length; k++) {
    const a = whole[k - 1], b = whole[k], cuts = []
    for (const axis of ['lat', 'lng']) { const u = a[axis] / CELL[axis], v = b[axis] / CELL[axis]; for (let n = Math.ceil(Math.min(u, v)); n <= Math.max(u, v); n++) if (n !== u && n !== v) cuts.push((n - u) / (v - u)) }
    for (const t of cuts.sort((x, y) => x - y)) { const at = { lat: a.lat + (b.lat - a.lat) * t, lng: a.lng + (b.lng - a.lng) * t }; edges.add(at); points.push(at) }
    points.push(b)
  }
  const dense = points.slice(1).flatMap((b, k) => { const a = points[k], n = Math.max(1, Math.ceil(distance(flat(a), flat(b)) / longest)); return Array.from({ length: n }, (_, t) => t ? ({ lat: a.lat + (b.lat - a.lat) * t / n, lng: a.lng + (b.lng - a.lng) * t / n }) : a) })
  dense.push(points.at(-1))
  const list = [[dense[0]]]
  let length = 0
  for (let k = 1; k < dense.length; k++) {
    const step = distance(flat(dense[k - 1]), flat(dense[k]))
    if (length + step > longest && list.at(-1).length > 1 || list.at(-1).length > 200 || edges.has(dense[k - 1])) { list.push([dense[k - 1]]); length = 0 }
    list.at(-1).push(dense[k])
    length += step
  }
  return list
}

/** Halfway along the first stretch: an end may lie on the edge of two cells. */
const inside = ([a, b]) => ({ lat: (a.lat + b.lat) / 2, lng: (a.lng + b.lng) / 2 })
const lands = new Map()
function altitude({ lat, lng }) {
  const i = Math.floor(lat / CELL.lat), j = Math.floor(lng / CELL.lng), name = `${relief}/${i}_${j}.bin`
  if (!lands.has(name)) lands.set(name, existsSync(name) ? decodeRelief(new Uint8Array(readFileSync(name))) : undefined)
  const land = lands.get(name)
  return land && heightAt(land, lng / CELL.lng - j, lat / CELL.lat - i)
}
/** Splits a street where it leaves the ground: what stays high above it is a bridge. */
function lifted(points) {
  const dense = points.slice(1).flatMap((b, k) => { const a = points[k], n = Math.max(1, Math.ceil(distance(flat(a), flat(b)) / 5)); return Array.from({ length: n }, (_, t) => ({ lat: a.lat + (b.lat - a.lat) * t / n, lng: a.lng + (b.lng - a.lng) * t / n, z: a.z + (b.z - a.z) * t / n, own: !t })) })
  dense.push({ ...points.at(-1), own: true })
  const high = dense.map((p) => p.z > 20 && p.z < 200 && p.z - (altitude(p) ?? p.z) > 2.4)
  const ground = [], bridges = []
  for (let from = 0, to; from < dense.length; from = to) {
    for (to = from + 1; to < dense.length && high[to] === high[from];) to++
    // One step more on each side: slabs rest on their banks, and streets reach them.
    const run = dense.slice(Math.max(0, from - 1), to + 1)
    if (high[from] && to - from > 1) bridges.push(run)
    else if (run.length > 1) ground.push(run.filter((p, k) => p.own || !k || k === run.length - 1))
  }
  return bridges.length ? { ground, bridges } : { ground: [points], bridges }
}
const degree = new Map(), corner = ({ lat, lng }) => `${lat.toFixed(6)}:${lng.toFixed(6)}`, streets = grid(40), stats = {}
const PATHS = { Sentier: 1.8, Escalier: 2, Chemin: 2.6, 'Route empierrée': 3.4, 'Piste cyclable': 2 }
const osm = read('osm'), COVER = { sett: 'setts', cobblestone: 'setts', unhewn_cobblestone: 'setts', paving_stones: 'slabs', paved: 'slabs', concrete: 'concrete' }

// OpenStreetMap knows what IGN does not: pedestrian streets, surfaces, pavements, cycle lanes, lighting. Each street takes after the way it lies on.
const ways = grid(30)
for (const { points, tags } of osm.ways) for (let k = 1; k < points.length; k++) {
  const a = flat({ lat: points[k - 1][0], lng: points[k - 1][1] }), b = flat({ lat: points[k][0], lng: points[k][1] })
  for (const p of along([a, b], 20)) ways.add(p, { a, b, tags })
}
function twin(line, reach) {
  const votes = new Map(), spots = along(line, 8)
  let last = line[0]
  for (const p of spots) {
    const dx = p[0] - last[0], dy = p[1] - last[1], l = Math.hypot(dx, dy)
    last = p
    if (!l) continue
    let best, least = reach
    for (const { a, b, tags } of ways.around(p)) {
      const e = distance(a, b)
      if (e < .1) continue
      const turn = (dx * (b[0] - a[0]) + dy * (b[1] - a[1])) / l / e, off = offSegment(p, a, b)
      if (Math.abs(turn) > .93 && off < least) { least = off; best = { tags, same: turn > 0 } }
    }
    if (!best) continue
    const vote = votes.get(best.tags) ?? { ...best, count: 0, same: 0 }
    vote.count++; vote.same += best.same ? 1 : -1
    votes.set(best.tags, vote)
  }
  const top = [...votes.values()].sort((a, b) => b.count - a.count)[0]
  return top && top.count >= spots.length * .3 ? { tags: top.tags, same: top.same >= 0 } : undefined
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
/** Metres from the middle of a street to the first wall on each side, over most of its length. */
function room(line) {
  const sides = [[], []], spots = along(line, 9)
  for (let k = 1; k < spots.length; k++) {
    const [a, b] = [spots[k - 1], spots[k]], l = distance(a, b)
    if (l < .5) continue
    const n = [-(b[1] - a[1]) / l, (b[0] - a[0]) / l]
    for (const [side, sign] of [[0, 1], [1, -1]]) {
      let off = .5
      while (off < 12 && !built([a[0] + n[0] * off * sign, a[1] + n[1] * off * sign])) off += .5
      sides[side].push(off - .25)
    }
  }
  return sides.map((list) => list.length ? list.sort((a, b) => a - b)[Math.floor(list.length * .35)] : 12)
}

// Below ground, only the tunnels the lines go through.
const roads = read('routes').filter(({ geometry, properties: p }) => (Number(p.position_par_rapport_au_sol) >= 0 || geometry.coordinates.every((c) => near(flat(point(c)), 12))) && p.nature !== 'Bac ou liaison maritime').map(({ geometry, properties: p }) => {
  const path = p.nature in PATHS, lanes = Number(p.nombre_de_voies) || (path ? 1 : 2), oneway = /Sens (direct|inverse)/.test(p.sens_de_circulation ?? ''), points = geometry.coordinates.map(point), line = points.map(flat)
  const { tags = {}, same = true } = twin(line, 9) ?? {}, walk = tags.highway === 'pedestrian' && !/chaussées|autoroutier|Bretelle|Rond/.test(p.nature), [left, right] = room(line), importance = Number(p.importance) || 5
  let width = path && !walk ? PATHS[p.nature] : Math.max(oneway && lanes < 2 ? 3.2 : 4.6, Math.min(16, Number(p.largeur_de_chaussee) || 5))
  // A street never runs through the houses, whatever its published width.
  if (walk) width = Math.max(3, Math.min(14, 2 * Math.min(left, right)))
  else if (!path) width = Math.max(2.8, Math.min(width, left + right - 1.2))
  const told = (key) => { const own = (side) => tags[`${key}:${side}`] ?? tags[`${key}:both`] ?? (tags[key] === 'both' ? 'yes' : tags[key] === side ? 'yes' : ['left', 'right'].includes(tags[key]) ? 'no' : tags[key]); return same ? [own('left'), own('right')] : [own('right'), own('left')] }
  const urban = Boolean(p.urbain), walks = told('sidewalk'), cycling = told('cycleway')
  const pavements = [left, right].map((free, k) => path || walk || !urban || /^(no|none)$/.test(walks[k] ?? '') ? 0 : Math.max(.8, Math.min(free < 9 ? 2.8 : 1.7, free - width / 2 + .3)))
  return { id: p.cleabs, points, path: path && !walk, walk, lanes, oneway, urban, width, pavements, cycles: cycling.map((v) => v === 'lane' && !walk && !path && width >= 6), cover: COVER[tags.surface] ?? 'asphalt', lit: tags.lit !== 'no',
    lined: !path && !walk && tags.lane_markings !== 'no' && (importance <= 3 || importance === 4 && width >= 5.5) }
})
stats.walk = roads.filter((r) => r.walk).length; stats.lined = roads.filter((r) => r.lined).length; stats.setts = roads.filter((r) => r.cover !== 'asphalt').length
for (const { points, path } of roads) if (!path) for (const end of [points[0], points.at(-1)]) degree.set(corner(end), (degree.get(corner(end)) ?? 0) + 1)
const levels = read('niveaux'), levelOf = new Map(levels.map(({ id, under }, k) => [under ? undefined : id, k]))
for (const { id, ...road } of roads) {
  const { ground, bridges } = lifted(road.points), meets = (p) => !road.path && degree.get(corner(p)) > 2
  for (const part of ground) pieces(part).forEach((points, k, list) => home(inside(points)).roads.push({ ...road, points, starts: !k && meets(points[0]), ends: k === list.length - 1 && meets(points.at(-1)) }))
  const level = levelOf.get(id)
  // A bridge some lines run along is a street for them, and a slab for those passing below.
  if (level !== undefined) for (const run of bridges) for (const points of pieces(run.filter((p, k) => p.own || !k || k === run.length - 1))) home(inside(points)).roads.push({ ...road, points, starts: false, ends: false, level })
  for (const points of bridges) for (let k = 0; k < points.length - 1; k += 40) {
    const part = points.slice(k, k + 41)
    if (!near(flat(part[0]), 200)) continue
    home(inside(part)).decks.push({ points: part, width: road.width, level })
    stats.decks = (stats.decks ?? 0) + 1
  }
  const flatten = road.points.map(flat)
  for (let k = 1; k < flatten.length; k++) for (const p of along([flatten[k - 1], flatten[k]], 25)) streets.add(p, { a: flatten[k - 1], b: flatten[k], road })
}

const SURFACE = { grass: 'grass', paving_stones: 'paving', sett: 'paving', gravel: 'gravel', asphalt: 'asphalt' }, tracks = grid(40)
for (const { points, tags } of osm.tracks) {
  const list = points.map(([lat, lng]) => ({ lat, lng }))
  if (list.length < 2 || !list.some((p) => near(flat(p), 60))) continue
  for (const part of pieces(list)) home(inside(part)).tracks.push({ points: part, surface: SURFACE[tags.surface] ?? 'concrete' })
  const flatten = list.map(flat)
  for (let k = 1; k < flatten.length; k++) for (const p of along([flatten[k - 1], flatten[k]], 25)) tracks.add(p, { a: flatten[k - 1], b: flatten[k] })
}

/** Free of streets, rails and, unless told otherwise, houses. In a pedestrian street only the middle has to be. */
const clear = (p, margin, beside = false, rail = 2.6) => !streets.around(p).some(({ a, b, road }) => offSegment(p, a, b) < (road.walk ? 1.6 : road.width / 2 + (road.path ? .3 : margin))) && !tracks.around(p).some(({ a, b }) => offSegment(p, a, b) < rail) && (beside || !built(p))

// Trees as measured. Seen from above, a crown may lean over the street: its trunk stands at the kerb.
const surveyed = `${work}/mesures`, KINDS = ['broad', 'conifer', 'bush']
for (const name of existsSync(surveyed) ? readdirSync(surveyed) : []) for (const [lat, lng, height, reach, kind] of JSON.parse(readFileSync(`${surveyed}/${name}`, 'utf8')).trees) {
  let p = flat({ lat, lng })
  if (!near(p, kind === 2 && height < 2.4 ? 50 : 110) || tracks.around(p).some(({ a, b }) => offSegment(p, a, b) < 2.2)) continue
  const over = streets.around(p).filter(({ road }) => !road.path && !road.walk).map((s) => ({ ...s, lack: s.road.width / 2 + .7 - offSegment(p, s.a, s.b) })).sort((x, y) => y.lack - x.lack)[0]
  if (over?.lack > 0) {
    const { a, b, lack } = over, l = distance(a, b) || 1, n = [-(b[1] - a[1]) / l, (b[0] - a[0]) / l], side = Math.sign((p[0] - a[0]) * n[0] + (p[1] - a[1]) * n[1]) || 1
    p = [p[0] + n[0] * lack * side, p[1] + n[1] * lack * side]
    if (lack > 3 || !clear(p, .5)) continue
  }
  const at = { lat: p[1] / KY, lng: p[0] / KX }
  home(at).trees.push({ ...at, height, reach, kind: KINDS[kind] })
  stats[KINDS[kind]] = (stats[KINDS[kind]] ?? 0) + 1
}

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
for (const { geometry } of read('eau')) for (const [outer] of geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates) {
  const ring = outer.slice(0, -1).map(([lng, lat]) => [lng, lat]), lngs = ring.map(([x]) => x), lats = ring.map(([, y]) => y)
  for (let i = Math.floor(Math.min(...lats) / CELL.lat); i <= Math.max(...lats) / CELL.lat; i++) for (let j = Math.floor(Math.min(...lngs) / CELL.lng); j <= Math.max(...lngs) / CELL.lng; j++) {
    const part = clip(ring, [j * CELL.lng, i * CELL.lat, (j + 1) * CELL.lng, (i + 1) * CELL.lat])
    if (part.length > 2 && part.some((p) => near(flat(point(p)), 160) || part.length < 12)) cell(i, j).areas.push({ ring: part.map(point) })
  }
}

/** Cut at the edge of the cells, like water. */
function spread(ring, cover) {
  const lngs = ring.map(([x]) => x), lats = ring.map(([, y]) => y)
  for (let i = Math.floor(Math.min(...lats) / CELL.lat); i <= Math.max(...lats) / CELL.lat; i++) for (let j = Math.floor(Math.min(...lngs) / CELL.lng); j <= Math.max(...lngs) / CELL.lng; j++) {
    const part = clip(ring, [j * CELL.lng, i * CELL.lat, (j + 1) * CELL.lng, (i + 1) * CELL.lat])
    if (part.length > 2) cell(i, j).areas.push({ ring: part.map(point), cover })
  }
}
for (const { points, tags } of osm.squares) {
  const ring = points.slice(0, -1).map(([lat, lng]) => [lng, lat])
  if (ring.length < 3 || !ring.some((p) => near(flat(point(p)))) || tags.surface === 'grass') continue
  spread(ring, COVER[tags.surface] ?? (tags.surface === 'asphalt' ? 'asphalt' : 'slabs'))
  stats.squares = (stats.squares ?? 0) + 1
}
for (const { points, tags } of osm.barriers) {
  const list = points.map(([lat, lng]) => ({ lat, lng })), kind = tags.barrier === 'retaining_wall' ? 'wall' : tags.barrier, height = Math.min(4, parseFloat(tags.height) || { hedge: 1.7, wall: 1.6, fence: 1.4 }[kind])
  if (!list.some((p) => near(flat(p), 75))) continue
  for (const part of pieces(list, 120)) {
    // Both sources disagree by a metre or so: nothing may stand on a street or on the rails.
    const free = part.every((p) => clear(flat(p), .3, true)) && along(part.map(flat), 4).every((p) => clear(p, .1, true))
    if (free) { home(inside(part)).barriers.push({ points: part, kind, height }); stats[`${kind}s`] = (stats[`${kind}s`] ?? 0) + 1 }
  }
}
for (const [lat, lng] of osm.masts) {
  let p = flat({ lat, lng })
  // Those of the railway do not count.
  if (!tracks.around(p).some(({ a, b }) => offSegment(p, a, b) < 6.5)) continue
  // Moved just off the street or the rails as drawn, or left out.
  for (let step = 0; step < 3; step++) {
    const lacks = [...streets.around(p).filter(({ road }) => !road.path && !road.walk).map((s) => ({ ...s, lack: s.road.width / 2 + .35 - offSegment(p, s.a, s.b) })), ...tracks.around(p).map((s) => ({ ...s, lack: 1.75 - offSegment(p, s.a, s.b) }))].filter(({ lack }) => lack > 0).sort((x, y) => y.lack - x.lack)
    if (!lacks.length) break
    const { a, b, lack } = lacks[0], l = distance(a, b) || 1, n = [-(b[1] - a[1]) / l, (b[0] - a[0]) / l], side = Math.sign((p[0] - a[0]) * n[0] + (p[1] - a[1]) * n[1]) || 1
    p = [p[0] + n[0] * (lack + .05) * side, p[1] + n[1] * (lack + .05) * side]
  }
  const moved = distance(p, flat({ lat, lng }))
  if (moved > 2.5 || !clear(p, .25, true, 1.65)) { stats.mastsLeft = (stats.mastsLeft ?? 0) + 1; continue }
  const at = { lat: p[1] / KY, lng: p[0] / KX }
  home(at).masts.push(at)
  stats.masts = (stats.masts ?? 0) + 1
}

// Where no mast is mapped, wires hang from the houses in narrow streets. In the open they need masts: these are placed by rule, well away from anywhere people walk or drive.
const standing = grid(45), plazas = osm.squares.map(({ points }) => points.map(([lat, lng]) => flat({ lat, lng })))
for (const { masts } of cells.values()) for (const mast of masts) standing.add(flat(mast), flat(mast))
const open = (p) => !streets.around(p).some(({ a, b, road }) => offSegment(p, a, b) < road.width / 2 + (road.path ? .8 : road.walk ? 2 : Math.max(...road.pavements) + .4)) && !tracks.around(p).some(({ a, b }) => offSegment(p, a, b) < 2) && !built(p) && !plazas.some((ring) => within(p, ring))
for (const { points, tags } of osm.tracks) {
  if (tags.service) continue
  const spots = along(points.map(([lat, lng]) => flat({ lat, lng })), 6)
  for (let k = 1; k < spots.length; k++) {
    const p = spots[k], a = spots[k - 1], l = distance(a, p)
    if (l < .1 || !near(p, 40) || standing.around(p).some((q) => distance(p, q) < 36)) continue
    const n = [(p[1] - a[1]) / l, -(p[0] - a[0]) / l], houses = [1, -1].every((side) => [4, 7, 10, 13].some((off) => built([p[0] + n[0] * off * side, p[1] + n[1] * off * side])))
    if (houses) continue
    const spot = [2.5, 3].map((off) => [p[0] + n[0] * off, p[1] + n[1] * off]).find(open)
    if (!spot) continue
    standing.add(spot, spot)
    const at = { lat: spot[1] / KY, lng: spot[0] / KX }
    home(at).masts.push(at)
    stats.mastsGuessed = (stats.mastsGuessed ?? 0) + 1
  }
}

for (const { at: [lat, lng], kind, markings } of osm.crossings) {
  const p = flat({ lat, lng })
  if (!near(p) || kind === 'unmarked' || markings === 'no') continue
  const best = streets.around(p).filter(({ road }) => !road.path).map((s) => ({ ...s, off: offSegment(p, s.a, s.b) })).sort((x, y) => x.off - y.off)[0]
  if (!best || best.off > 5 || best.road.walk) continue
  // Both sources draw the middle of the street a little differently: the stripes go on the street as drawn.
  const { a, b } = best, t = Math.max(0, Math.min(1, ((p[0] - a[0]) * (b[0] - a[0]) + (p[1] - a[1]) * (b[1] - a[1])) / (distance(a, b) ** 2 || 1))), on = { lat: (a[1] + (b[1] - a[1]) * t) / KY, lng: (a[0] + (b[0] - a[0]) * t) / KX }
  home(on).crossings.push({ ...on, angle: Math.atan2(best.b[1] - best.a[1], best.b[0] - best.a[0]), width: best.road.width })
  stats.crossings = (stats.crossings ?? 0) + 1
}

rmSync(out, { recursive: true, force: true }); mkdirSync(out, { recursive: true })
// Tram platforms as surveyed. The published stop is where the front of the tram comes to rest, at one end: taken for the middle, it puts the platform 18 m too far.
const rails = osm.tracks.map(({ points }) => points.map(([lat, lng]) => flat({ lat, lng })))
function rail(p, lines = rails, way) {
  let best = { off: Infinity }
  for (const line of lines) for (let k = 1; k < line.length; k++) {
    const a = line[k - 1], b = line[k], ex = b[0] - a[0], ey = b[1] - a[1], l = Math.hypot(ex, ey) || 1, t = Math.max(0, Math.min(1, ((p[0] - a[0]) * ex + (p[1] - a[1]) * ey) / l ** 2)), x = a[0] + ex * t, y = a[1] + ey * t, off = Math.hypot(p[0] - x, p[1] - y)
    if (off < best.off && !(way && (ex * way[0] + ey * way[1]) / l < .5)) best = { off, x, y, dx: ex / l, dy: ey / l, line }
  }
  return best
}
const berths = osm.platforms.map(({ points }) => {
  const ring = points.map(([lat, lng]) => flat({ lat, lng })), middle = [0, 1].map((k) => (Math.min(...ring.map((p) => p[k])) + Math.max(...ring.map((p) => p[k]))) / 2)
  return { ring, middle }
}).filter(({ middle }) => rail(middle).off < 9)
const platforms = {}
for (const stop of read('stops')) {
  if (stop.locationType === '1' || !stop.transportTypes.includes('Tram')) continue
  // OpenStreetMap draws each track the way trams run on it.
  const p = flat(stop), way = [Math.sin(stop.heading ?? NaN), Math.cos(stop.heading ?? NaN)], known = Number.isFinite(way[0]) && rail(p, rails, way).off < 12 ? way : undefined
  const choices = berths.map((berth) => {
    // Seen from the rails this stop is on.
    const at = rail(berth.middle, rails, known)
    if (at.off > 9) return { far: Infinity }
    const along = berth.ring.map((q) => (q[0] - at.x) * at.dx + (q[1] - at.y) * at.dy), side = Math.sign((berth.middle[0] - at.x) * at.dy - (berth.middle[1] - at.y) * at.dx) || 1
    // A platform with another track in between serves that other track.
    const between = rail([(berth.middle[0] + at.x) / 2, (berth.middle[1] + at.y) / 2]).off < at.off / 2 - .3
    return { at, side, from: Math.min(...along), to: Math.max(...along), far: distance(p, berth.middle), cost: distance(p, berth.middle) + at.off * 3 + (side < 0 ? 6 : 0) + (between ? 60 : 0) }
  }).filter(({ far, cost }) => far < 45 && cost < 80).sort((a, b) => a.cost - b.cost)
  const best = choices[0]
  if (!best) { stats.noPlatform = (stats.noPlatform ?? 0) + 1; continue }
  const { at, side, from, to } = best, middle = (from + to) / 2, long = Math.max(24, Math.min(60, to - from)), edge = rail([at.x + at.dx * middle, at.y + at.dy * middle], rails, known), n = [edge.dy * side, -edge.dx * side]
  platforms[stop.id] = [Number(((edge.y + n[1] * 1.42) / KY).toFixed(6)), Number(((edge.x + n[0] * 1.42) / KX).toFixed(6)), Number(Math.atan2(-n[0], -n[1]).toFixed(3)), Number(long.toFixed(1))]
}
writeFileSync(`${out}/niveaux.json`, JSON.stringify(levels.map(({ under, rail, even, half, points }) => [Number(under) | Number(rail) << 1 | Number(Boolean(even)) << 2, half, points.flatMap(([lat, lng, z]) => [Number(lat.toFixed(6)), Number(lng.toFixed(6)), Number(z.toFixed(2))])])))
writeFileSync(`${out}/quais.json`, JSON.stringify(platforms))
stats.platforms = Object.keys(platforms).length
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
