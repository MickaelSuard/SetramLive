import test from 'node:test'
import assert from 'node:assert/strict'
import { formatDelay, minutesLate, punctuality } from '../src/utils/punctuality.ts'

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
  assert.deepEqual([-2, 1, 5].map(formatDelay), ['2 min d’avance', 'à l’heure', '5 min de retard'])
})
