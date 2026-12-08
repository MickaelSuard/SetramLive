import test from 'node:test'
import assert from 'node:assert/strict'
import * as vehicle from '../src/utils/vehicle.ts'

const stops = [
  { stopId: 'a', sequence: 10, name: 'Départ' },
  { stopId: 'b', sequence: 20, name: 'Marché' },
  { stopId: 'c', sequence: 35, name: 'Gare' },
]
const network = { tripsById: { t: { headsign: 'Gare SNCF' } }, tripStopsByTripId: { t: stops }, stopsById: {} }

test('la destination et les arrêts suivent le trajet du véhicule en mouvement', () => {
  const result = vehicle.vehicleJourney?.({ tripId: 't', stopId: 'b', stopStatus: 'transit' }, network)
  assert.equal(result?.destination, 'Gare SNCF')
  assert.deepEqual(result?.upcoming?.map(s => s.name), ['Marché', 'Gare'])
})

test('un véhicule à quai ne répète pas son arrêt dans les prochains arrêts', () => {
  assert.deepEqual(vehicle.vehicleJourney?.({ tripId: 't', stopId: 'b', stopStatus: 'stopped' }, network)?.upcoming?.map(s => s.name), ['Gare'])
  assert.deepEqual(vehicle.vehicleJourney?.({ tripId: 't', stopId: 'c', stopStatus: 'stopped' }, network)?.upcoming, [])
})

test('la séquence identifie le bon passage sur une boucle', () => {
  const loop = { ...network, tripStopsByTripId: { t: [...stops, { ...stops[1], sequence: 42 }] } }
  assert.deepEqual(vehicle.vehicleJourney?.({ tripId: 't', stopId: 'b', stopSequence: 42 }, loop)?.upcoming?.map(s => s.sequence), [42])
  assert.equal(vehicle.vehicleJourney?.({ tripId: 't', stopId: 'b' }, loop)?.upcoming, undefined)
})

test('une course inconnue ne donne ni destination inventée ni arrêts estimés', () => {
  assert.deepEqual(vehicle.vehicleJourney?.({ tripId: 'inconnu', stopId: 'b' }, network), {})
})
