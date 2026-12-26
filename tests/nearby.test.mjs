import assert from 'node:assert/strict'
import test from 'node:test'
import { findKept, formatDistance, isKept, isKeptStops, stationOf, stopsAround, toggleKept } from '../src/utils/nearby.ts'

const at = (metres, name, extra = {}) => ({ id: name, name, lat: 48 + metres / 111_320, lng: .2, locationType: '1', routeIds: ['T1'], transportTypes: ['Tram'], ...extra })
const place = { lat: 48, lng: .2 }, names = ({ stops }) => stops.map(({ stop }) => stop.name)
test('les arrêts desservis, du plus proche au plus lointain, à portée de marche', () => {
  const stationStops = [at(900, 'C'), at(120, 'A'), at(400, 'B'), at(50, 'Fermé', { routeIds: [] }), at(4000, 'Loin')]
  assert.deepEqual(names(stopsAround({ stationStops }, place)), ['A', 'B', 'C'])
  assert.deepEqual(names(stopsAround({ stationStops }, place, 2)), ['A', 'B'])
})
test('rien à portée de marche : les trois plus proches ; dans une autre ville : aucun, mais la distance', () => {
  const far = stopsAround({ stationStops: [3000, 5000, 6000, 7000].map((m) => at(m, String(m))) }, place)
  assert.deepEqual(names(far), ['3000', '5000', '6000']); assert.equal(far.away, false)
  const away = stopsAround({ stationStops: [at(60_000, 'X')] }, place)
  assert.deepEqual([away.stops, away.away, Math.round(away.nearest)], [[], true, 60_000])
  assert.equal(stopsAround({ stationStops: [] }, place).away, true)
})
test('distances lisibles', () => assert.deepEqual([3, 124, 996, 1240, 42_300].map(formatDistance), ['10 m', '120 m', '1 km', '1,2 km', '42 km']))
test('garder un arrêt, le retirer, et le retrouver si l’exploitant change ses numéros', () => {
  const a = at(0, 'Gares'), b = at(10, 'Madon'), kept = toggleKept(toggleKept([], a), b)
  assert.deepEqual(kept, [{ id: 'Gares', name: 'Gares' }, { id: 'Madon', name: 'Madon' }]); assert.ok(isKept(kept, a))
  assert.deepEqual(toggleKept(kept, a), [{ id: 'Madon', name: 'Madon' }])
  const renamed = { ...a, id: 'S-77' }, other = { ...b, id: 'Gares', name: 'Autre' }, network = { stationStops: [renamed, other], stopsById: { 'S-77': renamed, Gares: other } }
  assert.deepEqual(findKept(network, [kept[0]]), [renamed]); assert.ok(isKept([kept[0]], renamed))
  assert.deepEqual(findKept({ stationStops: [], stopsById: {} }, kept), [])
})
test('un quai garde sa station ; ce qui est abîmé dans la mémoire du navigateur est ignoré', () => {
  const station = at(0, 'Gares'), quay = { ...station, id: 'q', parentStation: 'Gares' }
  assert.equal(stationOf({ stopsById: { Gares: station } }, quay), station); assert.equal(stationOf({ stopsById: {} }, quay), quay)
  assert.deepEqual([[], [{ id: 'a', name: 'b' }], [{ id: 1 }], null, 'x', [null]].map(isKeptStops), [true, true, false, false, false, false])
})
