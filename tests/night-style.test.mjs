import assert from 'node:assert/strict'
import test from 'node:test'
import { punctualityNow, recordedDays, share } from '../src/utils/lineRecord.ts'
import { nightStyle, readColor } from '../src/utils/nightStyle.ts'

const light = (text) => readColor(text)[2]
test('toutes les écritures de couleur du fond de carte sont lues', () => {
  assert.deepEqual(readColor('#fff'), [0, 0, 1, 1])
  assert.deepEqual(readColor('rgba(255, 0, 0, .5)'), [0, 1, .5, .5])
  assert.deepEqual(readColor('hsl(205,56%,73%)'), [205, .56, .73, 1])
  assert.deepEqual([readColor('zoom'), readColor('name:fr'), readColor('hsl(a)')], [undefined, undefined, undefined])
})
test('la nuit, le sol devient sombre, les rues restent plus claires que lui et les noms se lisent', () => {
  const { layers } = nightStyle({ version: 8, sources: {}, layers: [
    { id: 'background', type: 'background', paint: { 'background-color': '#f8f4f0' } },
    { id: 'road', type: 'line', source: 'x', 'source-layer': 'transportation', paint: { 'line-color': ['match', ['get', 'class'], 'path', '#eee', '#fff'], 'line-width': 2 } },
    { id: 'label', type: 'symbol', source: 'x', paint: { 'text-color': '#333', 'text-halo-color': '#fff' } }, { id: 'nu', type: 'line', source: 'x' }, { id: 'place', type: 'fill', source: 'x', paint: { 'fill-pattern': 'pavés' } }] })
  const [ground, road, label, bare, square] = layers
  assert.ok(light(ground.paint['background-color']) < .2)
  assert.ok(light(road.paint['line-color'].at(-1)) > light(ground.paint['background-color']) + .05)
  assert.deepEqual([road.paint['line-color'].slice(0, 2), road.paint['line-width']], [['match', ['get', 'class']], 2])
  assert.ok(light(label.paint['text-color']) > .65 && light(label.paint['text-halo-color']) < .15)
  assert.deepEqual(bare, { id: 'nu', type: 'line', source: 'x' })
  assert.deepEqual(square.paint, { 'fill-pattern': 'pavés', 'fill-opacity': .1 }, 'les hachures claires s’effacent')
})
test('ponctualité : parts et jours mesurés', () => {
  assert.deepEqual([share(1, 3), share(0, 0)], [33, 0])
  assert.deepEqual([recordedDays(['20261226']), recordedDays(['20270104', '20270105', '20270109']), recordedDays([])], ['le 26 décembre', 'du 4 janvier au 9 janvier', ''])
})
test('ponctualité du moment : chaque véhicule compte une fois, ceux en pause pas du tout', () => {
  const now = Date.parse('2026-12-23T09:00:00Z') / 1000, stops = ['a', 'b'].map((stopId, sequence) => ({ stopId, stationId: stopId, sequence, name: stopId }))
  const network = { tripsById: { t: { id: 't', routeId: 'T1', serviceId: 's', timesAt: 0 } }, tripStopsByTripId: { t: stops }, timetable: { times: Int32Array.of(36_000, 36_600), services: { s: { weekdays: Array(7).fill(true), startDate: '20260101', endDate: '20271231', exceptions: {} } } } }
  const live = new Map([['t', { tripId: 't', canceled: false, stops: [{ stopId: 'b', dueAt: now + 600 + 300, skipped: false }] }]]), one = { id: '1', routeId: 'T1', tripId: 't', upcomingStops: [stops[1]] }
  const { total, lines } = punctualityNow(network, [one, { ...one, id: '2', waiting: true }, { id: '3' }], live, now)
  assert.deepEqual([total, lines.get('T1').late], [{ onTime: 0, early: 0, late: 1, all: 1 }, 1])
})
