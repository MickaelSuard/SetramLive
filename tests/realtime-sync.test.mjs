import test from 'node:test'
import assert from 'node:assert/strict'
import * as motion from '../src/utils/vehicle.ts'

const bus = { id: '42', label: '42', lat: 48, lng: .2, timestamp: 100, status: 'En route', speed: 20, bearing: 90 }
const packet = (vehicles, feedTimestamp, fetchedAt = feedTimestamp * 1000) => ({ vehicles, feedTimestamp, fetchedAt })
const update = (state, vehicles, time, fetchedAt) => motion.reconcileFleet?.(state, packet(vehicles, time, fetchedAt))

test('un véhicule oublié par un paquet n’est pas déclaré perdu ; il l’est quand son relevé vieillit', () => {
  const first = update(undefined, [bus], 100)
  const missing = update(first, [], 105)
  assert.equal(missing?.vehicles[0]?.id, bus.id)
  assert.equal(missing.vehicles[0].signalLost, false)
  assert.equal(update(missing, [], 150).vehicles[0].signalLost, true)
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
  assert.deepEqual(update(oldPosition, [], 168).vehicles, [])
})

test('un même paquet répété ne prolonge pas indéfiniment une position', () => {
  const first = update(undefined, [bus], 100)
  const repeated = update(first, [bus], 100, 161_000)
  assert.deepEqual(repeated?.vehicles, [])
})

test('un relevé plus récent est accepté même si l’en-tête du flux ne change pas', () => {
  const first = update(undefined, [bus], 100)
  const next = update(first, [{ ...bus, lng: .201, timestamp: 104 }], 100, 105_000)
  assert.equal(next.vehicles[0].lng, .201)
})

test('après une absence, un véhicule loin de sa dernière cible est replacé au lieu de rester figé', () => {
  const later = (seconds, lng) => ({ ...bus, timestamp: bus.timestamp + seconds, lng })
  assert.equal(motion.playbackExpired(bus, bus.timestamp, later(180, .203)), true)
  assert.equal(motion.playbackExpired(bus, bus.timestamp, later(15, .202)), false, 'cadence normale : on anime')
  assert.equal(motion.playbackExpired(bus, bus.timestamp, later(180, .2001)), false, 'véhicule resté sur place')
  assert.equal(motion.playbackExpired({ ...bus, timestamp: undefined }, undefined, later(180, .22)), false)
})

test('des relevés rejetés pendant une minute se rattrapent en roulant, sauf au-delà de toute animation', () => {
  const later = (seconds, lng) => ({ ...bus, timestamp: bus.timestamp + seconds, lng })
  assert.equal(motion.playbackExpired(bus, bus.timestamp + 50, later(60, .205)), false)
  assert.equal(motion.playbackExpired(bus, bus.timestamp + 170, later(180, .22)), true)
})

test('un véhicule muet attend au terminus ; ailleurs, ou s’il roulait, son signal est perdu', () => {
  const after = (extra) => { const { waiting, signalLost } = update(update(undefined, [{ ...bus, ...extra }], 100), [], 150).vehicles[0]; return [Boolean(waiting), Boolean(signalLost)] }
  assert.deepEqual(after({ speed: 0, atTerminus: true }), [true, false])
  assert.deepEqual(after({ speed: 0 }), [false, true])
  assert.deepEqual(after({ speed: 30, atTerminus: true }), [false, true])
})

test('le terminus est l’un des deux bouts de la course, pas un arrêt du milieu', () => {
  const stopsById = { a: { lat: 48, lng: .1 }, b: { lat: 48, lng: .15 }, c: { lat: 48, lng: .2 } }, network = { stopsById, tripStopsByTripId: { x: ['a', 'b', 'c'].map((stopId) => ({ stopId })) } }
  assert.deepEqual([.1, .15, .2].map((lng) => motion.isAtTerminus({ lat: 48, lng, tripId: 'x' }, network)), [true, false, true])
  assert.equal(motion.isAtTerminus({ lat: 48, lng: .1, tripId: 'x' }), false)
})

test('le véhicule dont la fiche est ouverte reste là pendant sa pause au terminus, pas les autres', () => {
  const tram = { ...bus, id: '1003', speed: 0, atTerminus: true }, first = motion.reconcileFleet(undefined, packet([bus, tram], 100))
  const silent = (state, time, watched) => motion.reconcileFleet(state, packet([], time), false, watched)
  const paused = silent(silent(first, 130, '1003'), 700, '1003')
  assert.deepEqual(paused.vehicles.map(({ id, waiting, signalLost }) => [id, waiting, signalLost]), [['1003', true, false]])
  assert.equal(motion.reconcileFleet(paused, packet([{ ...tram, timestamp: 710, tripId: 'retour' }], 710), false, '1003').vehicles[0].waiting, false)
  assert.equal(silent(paused, 705, null).vehicles.length, 0, 'fiche fermée')
  assert.equal(silent(paused, 100 + 20 * 60, '1003').vehicles.length, 0, 'parti pour de bon')
  assert.equal(motion.reconcileFleet(paused, { vehicles: [], fetchedAt: 720_000 }, true, '1003').vehicles.length, 1, 'flux coupé')
})
