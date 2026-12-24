import test from 'node:test'
import assert from 'node:assert/strict'
import * as vehicle from '../src/utils/vehicle.ts'

const now = 1_800_000_000_000
const atStop = { stopStatus: 'stopped', stopId: '1047', speed: 0, timestamp: now / 1000 - 8 }

test('la pulsation est réservée à un arrêt confirmé par un relevé récent', () => {
  assert.equal(vehicle.isDwellingAtStop?.(atStop, now), true)
  assert.equal(vehicle.isDwellingAtStop?.({ ...atStop, speed: 12 }, now), false)
  assert.equal(vehicle.isDwellingAtStop?.({ ...atStop, signalLost: true }, now), false)
  assert.equal(vehicle.isDwellingAtStop?.({ ...atStop, stopId: undefined }, now), false)
  assert.equal(vehicle.isDwellingAtStop?.(atStop, now + 12_000), true, 'un paquet oublié ne referme pas les portes')
  assert.equal(vehicle.isDwellingAtStop?.(atStop, now + 45_000), false)
})
