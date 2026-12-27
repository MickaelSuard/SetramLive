import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { lineDay } from '../src/utils/lines.ts'
import { unpackNetwork } from '../src/utils/networkPack.ts'

const at = (iso) => Date.parse(iso) / 1000, h = (hours, minutes = 0) => hours * 3600 + minutes * 60
const call = (stopId, sequence) => ({ stopId, stationId: 'S' + stopId, sequence, name: stopId, headsign: undefined })
const week = (weekdays) => ({ weekdays, startDate: '20260101', endDate: '20271231', exceptions: {} }), daily = week(Array(7).fill(true))
function network(trips, services = { all: daily }) {
  let next = 0
  const times = [], tripsById = {}, tripStopsByTripId = {}
  for (const [id, headsign, directionId, path, start, serviceId = 'all'] of trips) { tripsById[id] = { id, routeId: 'L', serviceId, headsign, directionId, timesAt: next }; tripStopsByTripId[id] = [...path].map(call); [...path].forEach((_, k) => { times.push(start + k * 300); next++ }) }
  return { tripsById, tripStopsByTripId, timetable: { times: Int32Array.from(times), services } }
}

test('premier et dernier départ de chaque sens, à chaque arrêt', () => {
  const day = lineDay(network([['a', 'Nord', 0, 'xyz', h(6)], ['b', 'Nord', 0, 'xyz', h(22)], ['c', 'Sud', 1, 'zyx', h(7)]]), 'L', at('2026-12-23T09:00:00Z'))
  assert.deepEqual([day.shift, day.courses.map(({ headsign, count }) => [headsign, count])], [0, [['Nord', 2], ['Sud', 1]]])
  const [north] = day.courses
  assert.deepEqual([north.first, north.last], [at('2026-12-23T05:00:00Z'), at('2026-12-23T21:00:00Z')])
  assert.deepEqual(north.stops.map(({ first, last }) => [first, last]), [[north.first, north.last], [north.first + 300, north.last + 300], [undefined, undefined]])
})
test('après minuit, le service du soir compte encore ; une fois fini, on passe au jour suivant', () => {
  const n = network([['a', 'Nord', 0, 'xy', h(6)], ['b', 'Nord', 0, 'xy', h(24, 40)]])
  assert.equal(lineDay(n, 'L', at('2026-12-22T23:20:00Z')).shift, -1)
  assert.equal(lineDay(n, 'L', at('2026-12-22T23:50:00Z')).shift, 0)
})
test('une ligne arrêtée annonce le jour où elle reprend, ou rien', () => {
  const monday = { s: week([false, true, false, false, false, false, false]) }, n = network([['a', 'Nord', 0, 'xy', h(8), 's']], monday)
  assert.equal(lineDay(n, 'L', at('2026-12-23T09:00:00Z')).shift, 5)
  assert.equal(lineDay(n, 'L', at('2026-12-23T09:00:00Z'), 3), undefined)
  assert.equal(lineDay(n, 'autre', at('2026-12-23T09:00:00Z')), undefined)
})
test('deux départs pour une même destination sont séparés, un parcours rare est seulement compté', () => {
  const trips = Array.from({ length: 10 }, (_, k) => [`t${k}`, 'Nord', 0, k < 5 ? 'abz' : k < 9 ? 'cbz' : 'bz', h(8 + k)]), { courses } = lineDay(network(trips), 'L', at('2026-12-23T06:00:00Z'))
  assert.deepEqual(courses.map(({ from, count, others }) => [from, count, others]), [['a', 6, 1], ['c', 4, 0]])
})
test('sur le vrai réseau, chaque ligne de tram a deux sens et des horaires dans l’ordre', () => {
  const { network: read } = unpackNetwork(readFileSync(new URL('../public/reseau.bin', import.meta.url)))
  for (const id of read.routes.filter(({ type }) => type === 'Tram').map((route) => route.id)) {
    const day = lineDay(read, id, Math.max(...Object.values(read.timetable.services).map(({ endDate }) => at(`${endDate.slice(0, 4)}-${endDate.slice(4, 6)}-${endDate.slice(6)}T06:00:00Z`))) - 5 * 86_400)
    assert.equal(day.courses.length, 2, id)
    for (const course of day.courses) { assert.ok(course.first < course.last && course.count > 20); const firsts = course.stops.slice(0, -1).map(({ last }) => last); assert.ok(firsts.every((time, i) => !i || time >= firsts[i - 1]), id) }
  }
})
