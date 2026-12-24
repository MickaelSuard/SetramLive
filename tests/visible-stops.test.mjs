import test from 'node:test'
import assert from 'node:assert/strict'
import { stopsAtZoom } from '../src/utils/visibleStops.ts'

const station = { id: 'S', locationType: '1', routeIds: ['T1', '5'] }, quay = { id: 'q', locationType: '0', parentStation: 'S', routeIds: ['T1'] }, closed = { id: 'z', locationType: '1', routeIds: [] }
const network = { stops: [station, quay, closed], stationStops: [station, closed] }
const ids = (zoom, route = null, visible = () => true) => stopsAtZoom(network, zoom, route, visible).map(({ id }) => id)

test('aucun point d’arrêt en vue d’ensemble, même quand une ligne est choisie', () => {
  for (const zoom of [10, 11, 12, 12.4]) { assert.deepEqual(ids(zoom), []); assert.deepEqual(ids(zoom, 'T1'), []) }
  assert.deepEqual(ids(13.4), [])
})
test('les arrêts apparaissent en approchant : stations, puis quais', () => {
  assert.deepEqual(ids(13.6), ['S'])
  assert.deepEqual(ids(16), ['q'])
  assert.deepEqual(ids(13, 'T1'), ['S'])
  assert.deepEqual(ids(16, '5'), [])
  assert.deepEqual(ids(14, null, () => false), [])
})
