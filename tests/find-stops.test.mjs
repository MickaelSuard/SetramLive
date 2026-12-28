import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { findStops, plain } from '../src/utils/findStops.ts'
import { unpackNetwork } from '../src/utils/networkPack.ts'

const { stops: all, stopsById, tripsById, tripStopsByTripId } = unpackNetwork(readFileSync(new URL('../public/reseau.bin', import.meta.url))).network
// Les lignes d’un arrêt ne sont pas dans le fichier : l’appli les tire des courses, ici aussi.
const served = new Map()
for (const { id, routeId } of Object.values(tripsById)) for (const { stationId } of tripStopsByTripId[id] ?? []) if (routeId) served.set(stationId, (served.get(stationId) ?? new Set()).add(routeId))
const stops = [...served].map(([id, lines]) => ({ ...stopsById[id], routeIds: [...lines] }))
const names = (typed, count) => findStops(stops, typed, count).map(({ name }) => name)


test('chaque arrêt desservi se retrouve par son nom, tapé sans accent ni majuscule', () => {
  assert.ok(stops.length > 300 && all.length > stops.length, String(stops.length))
  const lost = stops.filter((stop) => !findStops(stops, plain(stop.name)).some(({ name }) => plain(name) === plain(stop.name)))
  assert.deepEqual(lost.map(({ name }) => name), [])
})
test('les premières lettres suffisent, et l’arrêt le plus desservi vient d’abord', () => {
  assert.equal(names('repu')[0], 'République')
  assert.equal(names('gare')[0], 'Gares')
  assert.equal(names('hopital')[0], 'Hôpital')
  assert.equal(names('univ')[0], 'Université')
  assert.deepEqual(names('hopi'), ['Hôpital'], 'pas La Chopinière')
})
test('« saint » comme « st », et les mots dans le désordre', () => {
  assert.deepEqual(names('saint martin'), names('st martin'))
  assert.ok(names('saint martin').includes('St-Martin'))
  assert.ok(names('pavillon jaures').includes('Jaurès-Pavillon'))
})
test('une faute de frappe est pardonnée, seulement si rien ne correspond', () => {
  assert.equal(names('republque')[0], 'République')
  assert.equal(names('univresité')[0], 'Université')
  assert.deepEqual(names('zzzzzz'), [])
  assert.deepEqual([names(''), names('  - ')], [[], []])
})
test('un arrêt sans aucune ligne n’est pas proposé, et la liste reste courte', () => {
  assert.deepEqual(findStops([{ name: 'Fermé', routeIds: [] }], 'fermé'), [])
  assert.ok(names('a').length <= 8)
})
