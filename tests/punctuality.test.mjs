import test from 'node:test'
import assert from 'node:assert/strict'
import { formatDelay, minutesLate, nextDeparture, punctuality } from '../src/utils/punctuality.ts'

const at = (h, m, s = 0) => h * 3600 + m * 60 + s
test('le retard est l’écart entre les deux heures affichées', () => {
  assert.equal(minutesLate({ dueAt: at(12, 7, 10), planned: at(12, 4, 50), live: true }), 3)
  assert.equal(minutesLate({ dueAt: at(12, 3, 59), planned: at(12, 4), live: true }), -1)
  assert.equal(minutesLate({ dueAt: at(12, 4, 59), planned: at(12, 4), live: true }), 0)
})
test('aucun retard n’est inventé sans prévision, ni pour un arrêt non desservi ou supprimé', () => {
  assert.equal(minutesLate(undefined), undefined)
  assert.equal(minutesLate({ dueAt: at(12, 4), live: false }), undefined)
  assert.equal(minutesLate({ dueAt: at(12, 4), live: true }), undefined)
  assert.equal(minutesLate({ dueAt: at(12, 9), planned: at(12, 4), live: true, skipped: true }), undefined)
  assert.equal(minutesLate({ dueAt: at(12, 9), planned: at(12, 4), live: true, canceled: true }), undefined)
})
test('une minute de retard reste à l’heure, une minute d’avance se signale', () => {
  assert.deepEqual([-1, 0, 1, 2].map(punctuality), ['early', 'onTime', 'onTime', 'late'])
  assert.deepEqual([-2, 1, 5, 62].map(formatDelay), ['2 min d’avance', 'à l’heure', '5 min de retard', '1 h 02 de retard'])
})
test('au premier arrêt, le départ à venir est annoncé ; jamais un départ passé', () => {
  const stops = [{ stopId: 'a', sequence: 1 }, { stopId: 'b', sequence: 2 }, { stopId: 'c', sequence: 3 }], ten = Date.UTC(2026, 11, 24, 9) / 1000
  const network = { stopsById: {}, tripsById: { x: { id: 'x', serviceId: 'S', timesAt: 0 } }, tripStopsByTripId: { x: stops }, timetable: { times: Int32Array.of(at(10, 5), at(10, 8), at(10, 12)), services: { S: { weekdays: Array(7).fill(true), startDate: '20261201', endDate: '20261231', exceptions: {} } } } }
  const leaves = (from, now) => nextDeparture(network, { tripId: 'x', upcomingStops: stops.slice(from) }, new Map(), now)
  assert.equal(leaves(0, ten), ten + 300)
  assert.equal(leaves(0, ten + 301), undefined)
  assert.equal(leaves(2, ten), undefined)
})
