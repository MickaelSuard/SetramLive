// Some published bus routes jump in a straight line through houses, or cut across roundabouts. There they are put back on the
// streets, the shortest way traffic may go and the timetable leaves time for: node scripts/bus-paths.mjs <work> <network.bin> src/constants/busPaths.json
// Streets: © OpenStreetMap contributors (ODbL). The way really driven is not published: this is the likeliest one, not a survey.
import { readFileSync, writeFileSync } from 'node:fs'
import { unpackNetwork } from '../src/utils/networkPack.ts'
import { Grid } from './driven.mjs'

const [work, pack, out] = process.argv.slice(2), { network } = unpackNetwork(readFileSync(pack))
const KY = 111_320, KX = KY * Math.cos(48 * Math.PI / 180), flat = ([lat, lng]) => [lng * KX, lat * KY], far = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1])
const osm = JSON.parse(readFileSync(`${work}/osm.json`, 'utf8')), CLOSED = /^(footway|path|steps|cycleway|track|pedestrian|corridor|proposed|construction)$/
const between = (a, b, step) => { const n = Math.max(1, Math.ceil(far(a, b) / step)); return Array.from({ length: n + 1 }, (_, t) => [a[0] + (b[0] - a[0]) * t / n, a[1] + (b[1] - a[1]) * t / n]) }

const walls = new Grid(60)
for (const { geometry } of JSON.parse(readFileSync(`${work}/proches.json`, 'utf8'))) for (const [outer] of geometry.coordinates) { const ring = outer.map(([lng, lat]) => flat([lat, lng])); walls.add(ring, 0, ring) }
const within = ([x, y], ring) => { let odd = false; for (let k = 1; k < ring.length; k++) { const [a, b] = [ring[k - 1], ring[k]]; if (a[1] > y !== b[1] > y && x < (b[0] - a[0]) * (y - a[1]) / (b[1] - a[1]) + a[0]) odd = !odd } return odd }
const built = (p) => walls.at(p).some((ring) => within(p, ring))

/** Every corner of the street network, with the streets leaving it the way traffic may go. */
const next = new Map(), segments = new Grid(40)
const open = ({ highway = '', access = '', bus, psv, motor_vehicle: motor = '' }) => !CLOSED.test(highway) && (bus === 'yes' || psv === 'yes' || !/^(private|no)$/.test(access) && !/^(private|no)$/.test(motor)) || (bus ?? psv) === 'yes' || (bus ?? psv) === 'designated'
for (const { points, tags } of osm.ways) if (open(tags)) for (let k = 1; k < points.length; k++) {
  const [p, q] = [points[k - 1], points[k]], [a, b] = [flat(p), flat(q)], slow = tags.highway === 'service' ? 2 : 1, turning = /roundabout|circular/.test(tags.junction ?? '')
  for (const [from, to, u, v, allowed] of [[p.join(), q.join(), a, b, tags.oneway !== '-1'], [q.join(), p.join(), b, a, tags.oneway === '-1' || !turning && !/^(yes|1|true)$/.test(tags.oneway ?? '')]]) if (allowed) {
    const segment = { from, to, a: u, b: v, length: far(u, v), slow }
    if (!segment.length) continue
    next.set(from, [...next.get(from) ?? [], segment])
    segments.add([u, v], 14, segment)
  }
}
const foot = (p, { a, b, length }) => { const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * (b[0] - a[0]) + (p[1] - a[1]) * (b[1] - a[1])) / length ** 2)), at = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]; return { at, off: far(p, at), along: t * length } }
/** Shortest way from one place to another; with a heading (a unit vector), it sets off or arrives that way round. */
function way(from, to, leaving, arriving) {
  const near = (p, heading) => segments.at(p).map((segment) => ({ segment, ...foot(p, segment) })).filter(({ off, segment: { a, b, length } }) => off < 14 && !(heading && ((b[0] - a[0]) * heading[0] + (b[1] - a[1]) * heading[1]) / length < .5))
  const starts = near(from, leaving), ends = near(to, arriving), best = new Map(), came = new Map(), queue = []
  let least = Infinity, end
  for (const s of starts) for (const e of ends) if (s.segment === e.segment && e.along >= s.along) { const cost = s.off * 3 + e.off * 3 + e.along - s.along; if (cost < least) { least = cost; end = { list: [s.at, e.at] } } }
  for (const s of starts) { const cost = s.off * 3 + (s.segment.length - s.along) * s.segment.slow; if (cost < (best.get(s.segment.to) ?? Infinity)) { best.set(s.segment.to, cost); came.set(s.segment.to, { start: s }); queue.push([cost, s.segment.to]) } }
  while (queue.length) {
    let first = 0
    for (let k = 1; k < queue.length; k++) if (queue[k][0] < queue[first][0]) first = k
    const [cost, key] = queue.splice(first, 1)[0]
    if (cost >= least) break
    if (cost > best.get(key)) continue
    for (const e of ends) if (e.segment.from === key) { const total = cost + e.along * e.segment.slow + e.off * 3; if (total < least) { least = total; end = { key, last: e } } }
    for (const segment of next.get(key) ?? []) { const total = cost + segment.length * segment.slow; if (total < (best.get(segment.to) ?? Infinity)) { best.set(segment.to, total); came.set(segment.to, { segment }); queue.push([total, segment.to]) } }
  }
  if (!end) return []
  if (end.list) return end.list
  const list = [end.last.at]
  for (let step = came.get(end.key); step; step = step.segment && came.get(step.segment.from)) list.unshift(...step.start ? [step.start.at, step.start.segment.b] : [step.segment.b])
  return list
}

const used = new Map(Object.values(network.tripsById).map((trip) => [trip.shapeId, trip])), stops = new Map(network.stops.map((stop) => [stop.id, flat([stop.lat, stop.lng])])), jumps = new Map()
const length = (list) => list.slice(1).reduce((sum, p, k) => sum + far(p, list[k]), 0), place = ([x, y]) => [Number((y / KY).toFixed(6)), Number((x / KX).toFixed(6))]
const blocked = (a, b) => between(a, b, 1).filter(built).length
/** Seconds from one stop to the next, for a trip that calls at both ends of a jump. */
function planned(trip, a, b) {
  const calls = network.tripStopsByTripId[trip.id], times = network.timetable.times.subarray(trip.timesAt, trip.timesAt + calls.length)
  for (let k = 1; k < calls.length; k++) if (far(stops.get(calls[k - 1].stopId), a) < 40 && far(stops.get(calls[k].stopId), b) < 40) return times[k] - times[k - 1]
}
// Known to either survey: a place missing from one of them is not off the street.
const known = new Grid(40)
for (const { points } of [...osm.ways.filter((street) => !/^(proposed|construction)$/.test(street.tags.highway)), ...osm.tracks]) for (let k = 1; k < points.length; k++) known.add([flat(points[k - 1]), flat(points[k])], 12, [flat(points[k - 1]), flat(points[k])])
for (const { geometry } of JSON.parse(readFileSync(`${work}/routes.json`, 'utf8'))) for (let k = 1; k < geometry.coordinates.length; k++) { const [a, b] = [geometry.coordinates[k - 1], geometry.coordinates[k]].map(([lng, lat]) => flat([lat, lng])); known.add([a, b], 12, [a, b]) }
const offStreet = (p) => Math.min(12, ...known.at(p).map(([a, b]) => foot(p, { a, b, length: far(a, b) || 1 }).off))
const ahead = (a, b) => { const l = far(a, b) || 1; return [(b[0] - a[0]) / l, (b[1] - a[1]) / l] }

for (const { id, routeId, points, mappedRails } of network.shapes) {
  if (mappedRails || !used.has(id)) continue
  const line = points.map(({ lat, lng }) => flat([lat, lng])), name = network.routesById[routeId].shortName
  const note = (from, to, via, why, long) => { const key = [place(from), place(to)].join(); if (!jumps.has(key)) { jumps.set(key, { from: place(from), to: place(to), via: via.map(place), long: Math.ceil(long) }); console.log(name, id, place(from).join(), why) } }
  for (let k = 1; k < line.length; k++) {
    const [a, b] = [line[k - 1], line[k]], direct = far(a, b)
    if (blocked(a, b) > 2 && !osm.passages.some(({ points: way }) => way.some((p) => between(a, b, 5).some((q) => far(flat(p), q) < 12)))) {
      if (direct > 80) {
        const found = way(a, b), total = length(found), time = planned(used.get(id), a, b), speed = time ? total / time * 3.6 : 0
        if (found.length > 1 && (total < direct * 1.6 || speed > 8 && speed < 45)) note(a, b, found, `${Math.round(direct)} m en ligne droite → ${Math.round(total)} m par les rues, ${speed.toFixed(0)} km/h d'après l'horaire`, direct)
        else console.log(name, id, `${Math.round(direct)} m en ligne droite gardés : ${Math.round(total)} m par les rues`)
        continue
      }
      // A turning place drawn a few metres off, through the corner of a house: the points inside or against it are left out.
      const calls = network.tripStopsByTripId[used.get(id).id].map(({ stopId }) => stops.get(stopId))
      const [from, to] = [[k - 1, k + 1], [k - 2, k], [k - 2, k + 1], [k - 1, k + 2], [k - 3, k + 1], [k - 2, k + 2]].find(([from, to]) => from >= 0 && to < line.length && !blocked(line[from], line[to]) && !line.slice(from + 1, to).some((p) => far(p, line[from]) > 130 || calls.some((stop) => far(stop, p) < 20))) ?? []
      if (to) { note(line[from], line[to], [], `demi-tour à travers un mur : ${to - from - 1} point(s) écarté(s)`, length(line.slice(from, to + 1))); k = to }
      continue
    }
    // Straight across a roundabout, or beside a junction since rebuilt.
    const lost = (n) => between(line[n - 1], line[n], 2).filter((p) => offStreet(p) > 7).length
    if (lost(k) < 4) continue
    let from = k - 1, to = k
    // From the last place where it plainly runs along a street to the first one where it does again.
    const steady = (n, way) => n > 0 && n < line.length && segments.at(line[n]).some((segment) => foot(line[n], segment).off < 3 && ((segment.b[0] - segment.a[0]) * way[0] + (segment.b[1] - segment.a[1]) * way[1]) / segment.length > .85)
    while (to < line.length - 1 && !(steady(to, ahead(line[to], line[to + 1])) && lost(to + 1) < 2 && offStreet(line[to + 1]) < 4)) to++
    while (from > 0 && !(steady(from, ahead(line[from - 1], line[from])) && offStreet(line[from - 1]) < 4)) from--
    const [p, q] = [line[from], line[to]], found = way(p, q, from ? ahead(line[from - 1], p) : undefined, to < line.length - 1 ? ahead(q, line[to + 1]) : undefined), total = length(found), old = length(line.slice(from, to + 1)), swerve = Math.max(0, ...found.map((r) => Math.min(...line.slice(from + 1, to + 1).map((v, n) => foot(r, { a: line[from + n], b: v, length: far(line[from + n], v) || 1 }).off))))
    if (found.length > 1 && total < old * 1.8 + 20 && total > old * .5 && swerve < 45) note(p, q, found, `hors des rues : ${Math.round(old)} → ${Math.round(total)} m, écart de ${Math.round(swerve)} m au plus`, old)
    else console.log(name, id, place(p).join(), `hors des rues, gardé : ${Math.round(old)} m, ${Math.round(total)} m par les rues, écart ${Math.round(swerve)} m`)
    k = to
  }
}
writeFileSync(out, JSON.stringify([...jumps.values()]))
