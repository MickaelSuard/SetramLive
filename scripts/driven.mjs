// The way every vehicle really takes in the driver's view, over the whole network, and what is drawn around it.
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { CELL, decodeBuildings } from '../src/utils/buildings.ts'
import { chooseLevels, indexRoute, legsOf, readLevels, shapeGround } from '../src/utils/levels.ts'
import { unpackNetwork } from '../src/utils/networkPack.ts'
import { decodeRelief, heightAt } from '../src/utils/relief.ts'
import { decodeStreets, laneShift } from '../src/utils/streets.ts'

export const KY = 111_320, KX = KY * Math.cos(48 * Math.PI / 180)
/** Metres from the middle of a vehicle to its side, mirrors left out. */
export const HALF = { tram: 1.2, bus: 1.27 }
export const flat = ({ lat, lng }) => [lng * KX, lat * KY], point = ([x, y]) => ({ lat: y / KY, lng: x / KX }), distance = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1])
export const offSegment = ([x, y], a, b) => { const ex = b[0] - a[0], ey = b[1] - a[1], t = Math.max(0, Math.min(1, ((x - a[0]) * ex + (y - a[1]) * ey) / (ex * ex + ey * ey || 1))); return Math.hypot(a[0] + ex * t - x, a[1] + ey * t - y) }
export const within = ([x, y], ring) => { let odd = false; for (let k = 0, l = ring.length - 1; k < ring.length; l = k++) if (ring[k][1] > y !== ring[l][1] > y && x < (ring[l][0] - ring[k][0]) * (y - ring[k][1]) / (ring[l][1] - ring[k][1]) + ring[k][0]) odd = !odd; return odd }
/** Below zero inside. */
export const offRing = (p, ring) => { let off = Infinity; for (let k = 0; k < ring.length; k++) off = Math.min(off, offSegment(p, ring[k], ring[(k + 1) % ring.length])); return within(p, ring) ? -off : off }

/** Things filed by the squares they reach into. */
export class Grid {
  constructor(size) { this.size = size; this.cells = new Map() }
  add(points, reach, value) {
    const xs = points.map((p) => p[0]), ys = points.map((p) => p[1]), { size, cells } = this
    for (let x = Math.floor((Math.min(...xs) - reach) / size); x <= (Math.max(...xs) + reach) / size; x++) for (let y = Math.floor((Math.min(...ys) - reach) / size); y <= (Math.max(...ys) + reach) / size; y++) { const key = x * 1e6 + y; if (cells.has(key)) cells.get(key).push(value); else cells.set(key, [value]) }
  }
  at([x, y]) { return this.cells.get(Math.floor(x / this.size) * 1e6 + Math.floor(y / this.size)) ?? [] }
}

const bytes = (path) => { const data = readFileSync(path); return data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) }
const files = (folder) => existsSync(folder) ? readdirSync(folder).filter((name) => name.endsWith('.bin')).map((name) => ({ key: name.slice(0, -4), place: name.slice(0, -4).split('_').map(Number), path: `${folder}/${name}` })) : []
export function readWorld(folder) {
  const json = (name) => JSON.parse(readFileSync(`${folder}/rues/${name}.json`, 'utf8'))
  const { network } = unpackNetwork(readFileSync(`${folder}/reseau.bin`)), cells = files(`${folder}/rues`).map(({ key, place, path }) => ({ key, place, streets: decodeStreets(bytes(path), ...place) }))
  const buildings = files(`${folder}/batiments`).flatMap(({ place, path }) => decodeBuildings(bytes(path), ...place)).map((building) => ({ ...building, line: building.ring.map(flat) }))
  return { network, cells, buildings, relief: new Map(files(`${folder}/relief`).map(({ key, path }) => [key, decodeRelief(new Uint8Array(readFileSync(path)))])), levels: readLevels(json('niveaux')), platforms: json('quais'), sheltered: new Set(json('abris')) }
}
export function streetGrid(cells) {
  const grid = new Grid(40)
  for (const { streets } of cells) for (const road of streets.roads) { road.line = road.points.map(flat); grid.add(road.line, 17, road) }
  return grid
}

/** Every metre of every route in use: where the middle of the vehicle is once in its lane, its heading, and the lines passing there. */
export function drivenWays({ network, levels, relief }, streets) {
  const used = new Set(Object.values(network.tripsById).map(({ shapeId }) => shapeId)), known = new Set(), ways = []
  for (const { id, routeId, points } of network.shapes) {
    const { type, shortName } = network.routesById[routeId], tram = type === 'Tram', key = tram + JSON.stringify(points)
    if (!used.has(id) || known.has(key)) continue
    known.add(key)
    let shift
    for (const leg of legsOf(levels, points)) {
      const index = indexRoute(leg), choices = chooseLevels(levels, index), sheets = new Map(), steps = []
      const ground = (p) => {
        const { lat, lng } = point(p), i = Math.floor(lat / CELL.lat), j = Math.floor(lng / CELL.lng), name = `${i}_${j}`
        if (!sheets.has(name)) sheets.set(name, relief.has(name) && shapeGround(relief.get(name), i, j, levels, choices, index))
        return sheets.get(name) ? heightAt(sheets.get(name), lng / CELL.lng - j, lat / CELL.lat - i) : undefined
      }
      for (let k = 1; k < leg.length; k++) {
        const a = flat(leg[k - 1]), b = flat(leg[k]), length = distance(a, b), n = Math.max(1, Math.round(length)), heading = Math.atan2(b[0] - a[0], b[1] - a[1])
        if (length) for (let t = 0; t < n; t++) {
          const p = [a[0] + (b[0] - a[0]) * t / n, a[1] + (b[1] - a[1]) * t / n], lane = tram ? 0 : laneShift(streets.at(p), p, heading)
          // It changes lanes smoothly, as in the driver's view at 30 km/h.
          shift = shift === undefined ? lane : shift + (lane - shift) * -Math.expm1(-length / n / 7.5)
          steps.push({ p: [p[0] + Math.cos(heading) * shift, p[1] - Math.sin(heading) * shift], raw: p, heading, lane })
        }
      }
      ways.push({ name: shortName, tram, half: tram ? HALF.tram : HALF.bus, choices, ground, steps })
    }
  }
  return ways
}
