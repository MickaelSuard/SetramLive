// Last touch on the files of the driver's view: nothing may stand where a tram or a bus passes. Run it after streets.mjs, buildings.mjs
// and network.mjs: node scripts/clear-way.mjs public
// Outlines, streets, trees and platforms come from different surveys that disagree by a metre or two; what the vehicles drive through wins.
import { writeFileSync } from 'node:fs'
import { CELL } from '../src/utils/buildings.ts'
import { heightAt } from '../src/utils/relief.ts'
import { closest, encodeStreets, kerbBerth, nearestStreet, slab } from '../src/utils/streets.ts'
import { distance, drivenWays, flat, Grid, offRing, offSegment, point, readWorld, streetGrid } from './driven.mjs'

const [folder] = process.argv.slice(2), world = readWorld(folder), { cells, buildings, platforms, sheltered, network } = world, stats = {}
const count = (name, n = 1) => { stats[name] = (stats[name] ?? 0) + n }
const walls = new Grid(30)
for (const building of buildings) if (!(building.open > 3.5)) walls.add(building.line, 5, building)

// A street is no wider than the houses along it allow; the bus then keeps nearer to its middle.
let streets = streetGrid(cells), ways = drivenWays(world, streets)
for (let round = 0; round < 3; round++) {
  const tight = new Map()
  for (const { tram, half, steps } of ways) if (!tram) for (const { p, raw, heading } of steps) for (const { line } of walls.at(p)) {
    if (offRing(p, line) > half + .1) continue
    const near = nearestStreet(streets.at(raw), raw, 9, heading), room = near && offRing([near.x, near.y], line)
    if (near && room > 1.3) tight.set(near.street, Math.min(tight.get(near.street) ?? Infinity, room * 2 - .1))
  }
  let changed = 0
  for (const [road, width] of tight) if (width < road.width - .05) { road.width = Math.max(2.8, Math.floor(width * 10) / 10); changed++ }
  if (!changed) break
  count('rues resserrées', changed)
  streets = streetGrid(cells)
  ways = drivenWays(world, streets)
}

/** Where vehicles pass, to the half metre. */
const passing = new Grid(8), seen = new Set()
for (const { tram, half, steps } of ways) for (const { p, heading } of steps) {
  const key = `${Math.round(p[0] * 2)}:${Math.round(p[1] * 2)}:${tram}`
  if (seen.has(key)) continue
  seen.add(key)
  passing.add([p], 0, { p, half, tram, heading })
}
/** Metres left between a place and the side of the nearest vehicle passing there. */
function room(q) {
  let least = Infinity
  for (let a = -1; a < 2; a++) for (let b = -1; b < 2; b++) for (const { p, half } of passing.at([q[0] + a * 8, q[1] + b * 8])) least = Math.min(least, distance(p, q) - half)
  return least
}

const tracks = new Grid(40)
for (const cell of cells) for (const { points } of cell.streets.tracks) { const line = points.map(flat); tracks.add(line, 20, line) }
for (const cell of cells) {
  const { streets: file } = cell
  // A trunk in the way goes. Leaves within reach of the windscreen are drawn in: along a line, real trees are kept clear of it.
  file.trees = file.trees.filter((tree) => {
    const free = room(flat(tree)), { kind, height, reach } = tree, low = kind === 'bush' || (kind === 'conifer' ? height * .18 : height * .4) < 3
    if (free < .45) { count('arbres retirés'); return false }
    if (!low || reach <= free - .1) return true
    const least = kind === 'bush' ? .4 : height * (kind === 'conifer' ? .1 : .13)
    if (free - .1 < least) { count('arbres retirés'); return false }
    tree.reach = Math.floor((free - .1) * 10) / 10
    count('feuillages rentrés')
    return true
  })
  const masts = file.masts.length
  file.masts = file.masts.filter((mast) => room(flat(mast)) > .2)
  if (masts > file.masts.length) count('mâts retirés', masts - file.masts.length)
  file.barriers = file.barriers.flatMap((barrier) => {
    const parts = []
    let part = []
    for (let k = 1; k < barrier.points.length; k++) {
      const a = flat(barrier.points[k - 1]), b = flat(barrier.points[k]), n = Math.max(1, Math.ceil(distance(a, b)))
      for (let t = k > 1 ? 1 : 0; t <= n; t++) {
        const p = [a[0] + (b[0] - a[0]) * t / n, a[1] + (b[1] - a[1]) * t / n]
        if (room(p) < .3) { if (part.length > 1) parts.push(part); part = [] } else part.push(t ? t < n ? point(p) : barrier.points[k] : barrier.points[k - 1])
      }
    }
    if (part.length > 1) parts.push(part)
    const whole = barrier.points.slice(1).reduce((sum, p, k) => sum + Math.max(1, Math.ceil(distance(flat(barrier.points[k]), flat(p)))), 1)
    if (parts.length === 1 && parts[0].length === whole) return [barrier]
    count('clôtures ouvertes')
    // Only the ends and the corners are worth keeping.
    return parts.map((points) => ({ ...barrier, points: points.filter((p, k) => !k || k === points.length - 1 || barrier.points.includes(p)) }))
  })
  // Lamps every 27 m on alternate sides, where there is a pavement to stand on: neither in pedestrian streets nor on the rails.
  file.lamps = []
  for (const { line, width, urban, path, walk, lit, pavements } of file.roads) {
    if (!urban || path || walk || !lit || width < 5) continue
    let along = 0, next = 14, side = 1
    for (let k = 1; k < line.length; k++) {
      const [a, b] = [line[k - 1], line[k]], length = distance(a, b)
      for (; next < along + length; next += 27, side = -side) {
        const t = (next - along) / length, dx = (b[0] - a[0]) / length, dy = (b[1] - a[1]) / length, out = (width / 2 + .7) * side, p = [a[0] + (b[0] - a[0]) * t + dy * out, a[1] + (b[1] - a[1]) * t - dx * out]
        if (!pavements[side > 0 ? 1 : 0] || tracks.at(p).some((track) => closest(track, p).off < 2.6) || (nearestStreet(streets.at(p).filter((street) => street.line !== line), p, 9)?.off ?? 9) < 6) continue
        if (room(p) < .35 || walls.at(p).some(({ line: ring }) => offRing(p, ring) < .2)) { count('réverbères écartés'); continue }
        file.lamps.push({ ...point(p), angle: Math.atan2(-dy * side, dx * side) })
      }
      along += length
    }
  }
  count('réverbères', file.lamps.length)
}

// A bridge leaves room for what passes below: 4.3 m over a street, as signs would announce otherwise, and 4.6 over rails. Its ends stay on the ground.
const decks = new Grid(40)
for (const { streets: file } of cells) for (const deck of file.decks) { deck.line = deck.points.map((p) => [...flat(p), p.z]); deck.lack = 0; decks.add(deck.line, deck.width / 2 + 3, deck) }
for (const { tram, half, choices, ground, steps } of ways) for (const { p, heading } of steps) for (const deck of decks.at(p)) {
  if (deck.level !== undefined && choices[deck.level] === 'apply') continue
  const at = closest(deck.line, p)
  if (at.off > deck.width / 2 + .6 + half || Math.abs(at.dx * Math.sin(heading) + at.dy * Math.cos(heading)) >= .9) continue
  let height = Infinity, least = Infinity
  for (let k = 1; k < deck.line.length; k++) { const [a, b] = [deck.line[k - 1], deck.line[k]], off = offSegment(p, a, b); if (off < least) { least = off; height = a[2] + (b[2] - a[2]) * Math.min(1, distance(a, [at.x, at.y]) / (distance(a, b) || 1)) } }
  const land = ground(p)
  if (land !== undefined) deck.lack = Math.max(deck.lack, (tram ? 4.6 : 4.3) - (height - slab(deck.width) - land))
}
for (const { streets: file, place: [i, j] } of cells) for (const deck of file.decks) if (deck.lack > .02) {
  const land = (p) => { const key = `${Math.floor(p.lat / CELL.lat)}_${Math.floor(p.lng / CELL.lng)}`, sheet = world.relief.get(key); return sheet ? heightAt(sheet, p.lng / CELL.lng - Math.floor(p.lng / CELL.lng), p.lat / CELL.lat - Math.floor(p.lat / CELL.lat)) : undefined }
  for (const p of deck.points) p.z += deck.lack * Math.max(0, Math.min(1, (p.z - (land(p) ?? -Infinity) - .3) / 2))
  count('ponts relevés')
  console.log(`pont relevé de ${deck.lack.toFixed(1)} m : ${deck.points[0].lat.toFixed(5)},${deck.points[0].lng.toFixed(5)}, large de ${deck.width} m (${i}_${j})`)
}

// Platforms stop at the side of the trams, and leave their back to the buses that pass there.
for (const [id, entry] of Object.entries(platforms)) {
  let [lat, lng, towards, long] = entry
  if (!long) { delete platforms[id]; continue }
  const from = flat({ lat, lng }), out = [-Math.sin(towards), -Math.cos(towards)], way = [Math.cos(towards), -Math.sin(towards)], beside = []
  for (let u = -long / 2 - 4; u <= long / 2 + 4; u += 3) for (let v = -6; v <= 10; v += 3) beside.push(...passing.at([from[0] + way[0] * u + out[0] * v, from[1] + way[1] * u + out[1] * v]))
  const spots = beside.map(({ p, half, tram }) => ({ u: (p[0] - from[0]) * way[0] + (p[1] - from[1]) * way[1], v: (p[0] - from[0]) * out[0] + (p[1] - from[1]) * out[1], half, tram })).filter(({ u }) => Math.abs(u) < long / 2 + 1)
  const back = Math.max(0, ...spots.filter(({ v }) => v < 1.2).map(({ v, half }) => v + half + .08)), deep = Math.min(3, ...spots.filter(({ v }) => v >= 1.2).map(({ v, half }) => v - half - .25 - back))
  if (back < .02 && deep > 2.95) { platforms[id] = [lat, lng, towards, long]; continue }
  if (back >= .02) { const moved = point([from[0] + out[0] * back, from[1] + out[1] * back]); lat = Number(moved.lat.toFixed(6)); lng = Number(moved.lng.toFixed(6)); count('quais reculés') }
  if (deep < 2.95) count('quais amincis')
  platforms[id] = deep < 2.95 ? [lat, lng, towards, long, Number(Math.max(.6, deep).toFixed(1))] : [lat, lng, towards, long]
  if (back > .3 || deep < 2.5) console.log(`quai ${network.stops.find((stop) => stop.id === id)?.name} : reculé de ${back.toFixed(2)} m, profond de ${deep.toFixed(1)} m`)
}

// Bus stops stand at the kerb of the street, unless a bus turning there would knock them down.
const calls = new Map()
for (const { id, shapeId } of Object.values(network.tripsById)) if (!calls.has(shapeId)) calls.set(shapeId, network.tripStopsByTripId[id] ?? [])
for (const stop of network.stops) {
  if (stop.locationType === '1' || platforms[stop.id]) continue
  const shape = network.shapes.find(({ id }) => calls.get(id)?.some(({ stopId }) => stopId === stop.id))
  if (!shape || network.routesById[shape.routeId].type === 'Tram') continue
  const p = flat(stop), on = closest(shape.points.map(flat), p), berth = kerbBerth(streets.at(p), p, Math.atan2(on.dx, on.dy))
  if (!berth) continue
  const { towards } = berth, corners = sheltered.has(stop.id) ? [[1.7, .55], [-2.1, .55], [1.1, .55], [-2.1, -1.1], [1.1, -1.1]] : [[1.7, .55]]
  const set = (off, aside = 0) => corners.map(([u, v]) => [berth.x + (u + aside) * Math.cos(towards) + (v - off) * Math.sin(towards), berth.y - (u + aside) * Math.sin(towards) + (v - off) * Math.cos(towards)])
  const free = (off, aside) => Math.min(...set(off, aside).map(room))
  /** On a pavement or a square: neither on a carriageway nor inside a house. */
  const aground = (off, aside) => set(off, aside).every((q) => !streets.at(q).some(({ path, walk, width, line }) => !path && !walk && closest(line, q).off < width / 2 - .1) && !walls.at(q).some(({ line }) => offRing(q, line) < .1))
  if (free(0) > .05) continue
  // Away from the street first, then the nearest free spot around.
  let spot
  for (let off = .1; off < 4 && !spot; off += .1) if (free(off) >= .25 && aground(off)) spot = [0, off]
  for (let reach = .5; reach < 16 && !spot; reach += .5) for (let turn = 0; turn < 24 && !spot; turn++) { const aside = Math.sin(turn * Math.PI / 12) * reach, off = Math.cos(turn * Math.PI / 12) * reach; if (free(off, aside) >= .25 && aground(off, aside)) spot = [aside, off] }
  if (!spot) { count('arrêts sans place'); console.log('arrêt sans place', stop.name); continue }
  if (Math.hypot(...spot) > 3) console.log(`arrêt ${stop.name} : déplacé de ${Math.hypot(...spot).toFixed(1)} m`)
  const [aside, off] = spot, at = point([berth.x + aside * Math.cos(towards) - off * Math.sin(towards), berth.y - aside * Math.sin(towards) - off * Math.cos(towards)])
  platforms[stop.id] = [Number(at.lat.toFixed(6)), Number(at.lng.toFixed(6)), Number(towards.toFixed(3)), 0]
  count('arrêts de bus reculés')
}

for (const { key, place, streets: file } of cells) writeFileSync(`${folder}/rues/${key}.bin`, encodeStreets(file, ...place))
writeFileSync(`${folder}/rues/quais.json`, JSON.stringify(platforms))
console.log(JSON.stringify(stats))
