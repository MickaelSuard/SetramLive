import test from 'node:test'
import assert from 'node:assert/strict'
import * as motion from '../src/utils/vehicle.ts'

const bus = { id: '42', label: '42', lat: 48, lng: .2, timestamp: 100, status: 'En route', speed: 20, bearing: 90 }
const packet = (vehicles, feedTimestamp, fetchedAt = feedTimestamp * 1000) => ({ vehicles, feedTimestamp, fetchedAt })
const update = (state, vehicles, time, fetchedAt) => motion.reconcileFleet?.(state, packet(vehicles, time, fetchedAt))

test('une omission ne retire pas le véhicule et le retour reprend la même identité', () => {
  const first = update(undefined, [bus], 100)
  const missing = update(first, [], 105)
  assert.equal(missing?.vehicles[0]?.id, bus.id)
  assert.equal(missing.vehicles[0].signalLost, true)
  const restored = update(missing, [{ ...bus, timestamp: 110, lng: .201 }], 110)
  assert.equal(restored.vehicles[0].lng, .201)
  assert.equal(restored.vehicles[0].signalLost, false)
})

test('les réponses anciennes ne font pas reculer le véhicule ni réinitialiser son expiration', () => {
  const first = update(undefined, [bus], 100)
  const current = update(first, [{ ...bus, lng: .201, timestamp: 104 }], 105)
  const old = update(current, [bus], 103, 106_000)
  assert.equal(old?.vehicles[0]?.lng, .201)
  const oldPosition = update(old, [bus], 107)
  assert.equal(oldPosition.vehicles[0].lng, .201)
  assert.deepEqual(update(oldPosition, [], 142).vehicles, [])
})

test('un même paquet répété ne prolonge pas indéfiniment une position', () => {
  const first = update(undefined, [bus], 100)
  const repeated = update(first, [bus], 100, 140_000)
  assert.deepEqual(repeated?.vehicles, [])
})

test('un relevé plus récent est accepté même si l’en-tête du flux ne change pas', () => {
  const first = update(undefined, [bus], 100)
  const next = update(first, [{ ...bus, lng: .201, timestamp: 104 }], 100, 105_000)
  assert.equal(next.vehicles[0].lng, .201)
})

test('les corrections minimes derrière une estimation ne font pas reculer le marqueur', () => {
  const reported = { ...bus, lng: .2001, timestamp: 110 }
  const drawn = { ...bus, lng: .2005 }
  assert.equal(motion.vehicleMotionCorrection?.(drawn, reported, 110_000, 5000)?.lng, drawn.lng)
  const turned = { ...reported, bearing: 270 }
  assert.ok(motion.vehicleMotionCorrection?.(drawn, turned, 110_000, 5000)?.lng < drawn.lng)
})
