import assert from 'node:assert/strict'
import test from 'node:test'
import { isUpToDate } from '../src/utils/feedStatus.ts'

const NOW = 1_000_000, fix = (age, extra = {}) => ({ timestamp: NOW - age, ...extra }), check = (vehicles, feedAge = 5) => isUpToDate(vehicles, feedAge === null ? undefined : NOW - feedAge, NOW * 1000)
test('la nuit, un flux vivant et vide n’est pas une panne', () => assert.equal(check([]), true))
test('en fin de service, des véhicules qui attendent au terminus non plus', () => {
  assert.equal(check([fix(300, { waiting: true }), fix(200, { waiting: true })]), true)
  assert.equal(check([fix(300, { waiting: true }), fix(200, { signalLost: true })]), true)
})
test('un flux figé se signale, même quand il répond', () => {
  assert.equal(check([fix(10)], 120), false)
  assert.equal(check([], 120), false)
  assert.equal(check([], null), false)
})
test('des positions toutes vieilles se signalent, puis restent signalées une fois les véhicules perdus', () => {
  assert.equal(check([fix(35), fix(40)]), false)
  assert.equal(check([fix(35), fix(4)]), true)
  assert.equal(check([1, 2, 3].map(() => fix(80, { signalLost: true }))), false)
})
