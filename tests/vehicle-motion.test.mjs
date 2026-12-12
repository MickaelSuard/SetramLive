import test from 'node:test'
import assert from 'node:assert/strict'
import * as motion from '../src/utils/vehicle.ts'

const from = { lat: 48, lng: .2, bearing: 350 }
const to = { lat: 48.002, lng: .202, bearing: 10 }

test('au premier relevé récent un véhicule en mouvement avance, avec une limite', () => {
  const now = 1_800_000_000_000
  const moving = { ...from, bearing: 90, speed: 9, timestamp: now / 1000 - 12, status: 'En route' }
  const start = motion.predictFirstPosition?.(moving, now, 0)
  const after = motion.predictFirstPosition?.(moving, now, 2000)
  assert.equal(start?.lng, moving.lng)
  assert.ok(after?.lng > moving.lng)
  assert.ok(motion.predictFirstPosition?.(moving, now, 9000)?.lng > motion.predictFirstPosition?.(moving, now, 4000)?.lng)
  assert.deepEqual(motion.predictFirstPosition?.(moving, now, 12000), motion.predictFirstPosition?.(moving, now, 30000))
  assert.equal(motion.predictFirstPosition?.({ ...moving, status: 'À l’arrêt' }, now, 2000)?.lng, moving.lng)
  assert.equal(motion.predictFirstPosition?.(moving, now + 30_000, 2000)?.lng, moving.lng)
})

test('la position progresse entre deux relevés et le cap passe par le nord', () => {
  const result = motion.interpolateVehicle?.(from, to, .5)
  assert.ok(result && Math.abs(result.lat - 48.001) < 1e-8)
  assert.ok(Math.abs(result.lng - .201) < 1e-8)
  assert.equal(result.bearing, 0)
})

test('la position affichée ne dépasse jamais le dernier relevé', () => {
  assert.deepEqual(motion.interpolateVehicle?.(from, to, 2), to)
  assert.deepEqual(motion.interpolateVehicle?.(from, to, -1), from)
})

test('le cap traverse un virage progressivement au lieu de sauter au sommet', () => {
  const start = { lat: 48, lng: .2, bearing: 0 }
  const end = { lat: 48.0002, lng: .2003, bearing: 90 }
  const path = motion.pathBetweenVehiclePoints([start, { lat: end.lat, lng: start.lng }, end], start, end)
  const before = path(.49).bearing, after = path(.51).bearing
  assert.ok(before > 10 && after < 80 && after > before && after - before < 20, `${before} → ${after}`)
})

test('une position à quai ne change pas si les coordonnées restent identiques', () => {
  assert.deepEqual(motion.interpolateVehicle?.(from, from, .5), from)
})
