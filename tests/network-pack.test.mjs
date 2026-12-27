import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { packNetwork, simplify, unpackNetwork } from '../src/utils/networkPack.ts'

const stop = (id, name, lng, parentStation) => ({ id, code: undefined, name, lat: 48, lng, locationType: parentStation ? '0' : '1', parentStation, ...(parentStation ? { parentStationName: name } : {}), routeIds: [], transportTypes: [] })
const stops = [{ ...stop('A', 'Gares', .19), wheelchair: true }, stop('B', 'Université', .2), { ...stop('a1', 'Gares', .19, 'A'), wheelchair: false }, stop('b1', 'Université', .2, 'B')]
const calls = [{ stopId: 'a1', stationId: 'A', sequence: 1, name: 'Gares', headsign: 'Université' }, { stopId: 'b1', stationId: 'B', sequence: 4, name: 'Université', headsign: undefined }]
const route = { id: 'T1', shortName: 'T1', longName: 'T1', color: '#E4151E', textColor: '#FFFFFF', type: 'Tram', sortOrder: 1 }
const trip = (id, timesAt) => ({ id, routeId: 'T1', serviceId: 'S', shapeId: 'V', headsign: 'Université', directionId: 0, timesAt })
const network = {
  stops, stopsById: Object.fromEntries(stops.map((s) => [s.id, s])), routes: [route], routesById: { T1: route },
  shapes: [{ id: 'V', routeId: 'T1', points: [{ lat: 48, lng: .19 }, { lat: 48, lng: .2 }], bounds: { north: 48, south: 48, east: .2, west: .19 }, mappedRails: true }],
  tripRouteIds: { x: 'T1', y: 'T1' }, tripShapeIds: { x: 'V', y: 'V' }, tripsById: { x: trip('x', 0), y: trip('y', 2) }, tripStopsByTripId: { x: calls, y: calls },
  // The second trip runs past midnight, with an unknown time.
  timetable: { times: Int32Array.of(3600, 3720, 90_000, -1), services: { S: { weekdays: [true], startDate: '20261201', endDate: '20270110', exceptions: { 20261225: 2 } } } },
}
test('le réseau compacté rend exactement le réseau d’origine', () => {
  const { source, network: read } = unpackNetwork(packNetwork(network, 'abc'))
  assert.equal(source, 'abc')
  assert.deepEqual(read, network)
  assert.equal(read.tripStopsByTripId.x, read.tripStopsByTripId.y)
})
test('un tracé allégé garde ses virages', () => {
  const line = [...Array.from({ length: 50 }, (_, k) => ({ lat: 48, lng: .19 + k * 1e-4 })), { lat: 48.001, lng: .1949 }]
  assert.deepEqual(simplify(line, .5), [line[0], line[49], line[50]])
})
test('le réseau livré avec le site est complet et léger', () => {
  const file = readFileSync(new URL('../public/reseau.bin', import.meta.url)), { network: read, source } = unpackNetwork(file)
  assert.ok(file.length < 400_000, String(file.length))
  assert.match(source, /^[0-9a-f]{64}$/)
  assert.ok(read.stops.length > 1000 && Object.keys(read.tripsById).length > 5000 && ['T1', 'T2', 'T3'].every((id) => read.routes.some(({ shortName }) => shortName === id)))
})
