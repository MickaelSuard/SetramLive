// Learns how long trams and buses take from place to place, on recorded positions: node scripts/pace.mjs <network.bin> src/constants/pace.json <recording>...
// A recording is a folder of raw GTFS-RT answers named <ms>-vehicle-position.pb. The more ordinary days, the better.
// Trip numbers change with every timetable: a recording may hold its own as reseau.bin, made that day by scripts/network.mjs.
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import Realtime from 'gtfs-realtime-bindings'
import { AROUND_STOP, layStops, STOP_PACE } from '../src/utils/course.ts'
import { octant, PACE_CELL, paceCell } from '../src/utils/pace.ts'
import { unpackNetwork } from '../src/utils/networkPack.ts'
import { offsetOnRoute, placeOnRoute, routeLength } from '../src/utils/vehicle.ts'

const [pack, out, ...folders] = process.argv.slice(2)
const read = (path) => { const { network } = unpackNetwork(readFileSync(path)); return { network, shapes: new Map(network.shapes.map((shape) => [shape.id, shape])) } }, current = read(pack)
const { FeedMessage } = Realtime.transit_realtime, cells = { tram: new Map(), bus: new Map() }, waits = new Map(), laid = new Map()
const journeys = []
for (const folder of folders) {
  const open = new Map(), { network, shapes } = existsSync(`${folder}/reseau.bin`) ? read(`${folder}/reseau.bin`) : current
  for (const name of readdirSync(folder).filter((name) => name.endsWith('vehicle-position.pb')).sort()) {
    let feed
    try { feed = FeedMessage.decode(readFileSync(`${folder}/${name}`)) } catch { continue }
    for (const { vehicle } of feed.entity) {
      const trip = vehicle?.trip?.tripId, shape = trip && shapes.get(network.tripShapeIds[trip])
      if (!shape) continue
      const key = `${vehicle.vehicle.id}|${trip}`, time = Number(vehicle.timestamp)
      let journey = open.get(key)
      if (!journey) { open.set(key, journey = { trip, network, shape, tram: network.routesById[shape.routeId]?.type === 'Tram', fixes: [] }); journeys.push(journey) }
      const last = journey.fixes.at(-1)
      if (last && time <= last.time) continue
      const found = offsetOnRoute(shape.points, { lat: vehicle.position.latitude, lng: vehicle.position.longitude }, 35, last ? [last.at - 40, last.at + (time - last.time) * 22 + 60] : undefined)
      if (found) journey.fixes.push({ time, at: Math.max(last?.at ?? 0, found.offset) })
    }
  }
}
for (const { trip, network, shape, tram, fixes } of journeys) {
  const { points } = shape, calls = network.tripStopsByTripId[trip] ?? [], key = `${shape.id}|${calls.map(({ stopId }) => stopId)}`
  if (!laid.has(key)) laid.set(key, layStops(points, calls.map(({ stopId }) => network.stopsById[stopId])))
  const stops = laid.get(key), total = routeLength(points), known = tram ? cells.tram : cells.bus
  /** Seconds spent between two places, or nothing when the vehicle was silent there. */
  const spent = (from, to) => {
    let sum = 0
    for (let k = 1; k < fixes.length; k++) {
      const [a, b] = [fixes[k - 1], fixes[k]]
      if (b.at < from || a.at > to) continue
      if (b.time - a.time > 60) return undefined
      if (b.at - a.at < .5) { if (a.at >= from && a.at < to) sum += b.time - a.time } else sum += (b.time - a.time) * (Math.min(to, b.at) - Math.max(from, a.at)) / (b.at - a.at)
    }
    return sum
  }
  if (fixes.length < 3) continue
  const first = fixes[0].at, end = fixes.at(-1).at
  // Not at either end of the line: that is a break, not a stay.
  stops.forEach((at, k) => {
    if (Number.isNaN(at) || !k || k === stops.length - 1 || at - AROUND_STOP < first || at + AROUND_STOP > end) return
    const time = spent(at - AROUND_STOP, at + AROUND_STOP), { stopId } = calls[k]
    if (time !== undefined && time < 240) waits.set(stopId, [...waits.get(stopId) ?? [], Math.max(0, time - 2 * AROUND_STOP * STOP_PACE)])
  })
  for (let from = Math.ceil(first / PACE_CELL) * PACE_CELL; from + PACE_CELL <= Math.min(end, total - 60); from += PACE_CELL) {
    const middle = from + PACE_CELL / 2
    if (from < 60 || stops.some((at) => Math.abs(at - middle) < AROUND_STOP)) continue
    const time = spent(from, from + PACE_CELL)
    if (time === undefined || time > 90) continue
    const place = placeOnRoute(points, middle), [x, y] = paceCell(place), id = [x, y, octant(place.bearing * Math.PI / 180)].join(), old = known.get(id) ?? [0, 0]
    known.set(id, [old[0] + time, old[1] + 1])
  }
}
const pack4 = (map) => {
  let x = 0, y = 0
  return [...map].map(([id, [time, n]]) => [...id.split(',').map(Number), Math.round(time / n * 10)]).sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2]).flatMap(([a, b, way, tenths]) => { const step = [a - x, b - y, way, tenths]; x = a; y = b; return step })
}
// One very long wait must not speak for every day.
const mean = (list) => { const sorted = [...list].sort((a, b) => a - b), kept = sorted.length > 4 ? sorted.slice(0, Math.ceil(sorted.length * .9)) : sorted; return kept.reduce((a, b) => a + b, 0) / kept.length }
const file = { tram: pack4(cells.tram), bus: pack4(cells.bus), stays: Object.fromEntries([...waits].sort(([a], [b]) => a < b ? -1 : 1).map(([id, list]) => [id, Math.round(mean(list))])) }
writeFileSync(out, JSON.stringify(file))
console.log(`${journeys.length} courses observées, ${cells.tram.size} carrés de tram, ${cells.bus.size} de bus, ${waits.size} arrêts`)
