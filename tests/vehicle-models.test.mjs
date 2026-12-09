import test from 'node:test'
import assert from 'node:assert/strict'
import { vehicleGeometry, vehicleKind } from '../src/utils/vehicleModels.ts'

const base = { lat: 48, lng: 0.2, id: '1', label: '01', bearing: 0 }
const bus = { ...base, route: { type: 'Bus', color: '#b34235' } }
const tram = { ...base, id: '2', route: { type: 'Tram', color: '#59b8ec' } }

const bodies = (vehicle, trail) => vehicleGeometry(vehicle, false, trail).filter((feature) => feature.properties.part === 'body')

test('deux trams sur le même axe en sens opposés ont des carrosseries latéralement disjointes', () => {
  const longitudes = vehicle => bodies(vehicle).flatMap(f => f.geometry.coordinates[0].map(([lng]) => lng))
  const north = longitudes(tram), south = longitudes({ ...tram, bearing: 180 })
  assert.ok(Math.min(...north) > Math.max(...south))
})

test('la tête tourne vers l’est avant la dernière caisse, encore orientée au nord', () => {
  const turned = { ...tram, bearing: 90 }
  const trail = [{ ...tram, lat: 47.9994 }, { ...tram, lat: 47.99996 }, { ...tram, lng: .19999, bearing: 90 }]
  const [front, , rear] = bodies(turned, trail).map(({ geometry }) => ranges(geometry.coordinates))
  assert.ok(front[0] > front[1])
  assert.ok(rear[0] < rear[1])
  assert.equal(vehicleGeometry(turned, false, trail).filter(f => f.properties.part === 'hinge').length, 2)
})

test('l’afficheur 3D est placé à l’avant du bus, et non au centre', () => {
  const sign = vehicleGeometry({ ...bus, bearing: 90 }).find(f => f.properties.part === 'display')
  assert.ok(sign && sign.geometry.coordinates[0].every(([lng]) => lng > bus.lng))
})
const ranges = (polygon) => [0, 1].map((axis) => {
  const values = polygon[0].map((coordinate) => coordinate[axis])
  return Math.max(...values) - Math.min(...values)
})

test('bus et tram ont des silhouettes et des carrosseries distinctes', () => {
  assert.equal(vehicleKind(bus), 'bus')
  assert.equal(vehicleKind(tram), 'tram')
  assert.equal(bodies(bus).length, 1)
  assert.equal(bodies(tram).length, 3)
  assert.ok(vehicleGeometry(tram).some(({ properties }) => properties.part === 'pantograph'))
})

test('bus et tram ne montrent une porte ouverte que pendant l’embarquement', () => {
  for (const vehicle of [bus, tram]) {
    assert.ok(vehicleGeometry(vehicle).some(f => f.properties.part === 'door'))
    assert.ok(!vehicleGeometry(vehicle).some(f => f.properties.part === 'doorway'))
    const open = vehicleGeometry({ ...vehicle, dwelling: true })
    assert.ok(open.some(f => f.properties.part === 'doorway'))
    assert.ok(open.some(f => f.properties.part === 'step'))
    assert.ok(!vehicleGeometry({ ...vehicle, dwelling: true, signalLost: true }).some(f => f.properties.part === 'doorway'))
  }
})

test('les extrusions sont valides et identifiables pour la sélection', () => {
  for (const vehicle of [bus, tram]) {
    const features = vehicleGeometry(vehicle)
    assert.ok(features.some(({ properties }) => properties.part === 'glazing'))
    for (const { geometry, properties } of features) {
      assert.deepEqual(geometry.coordinates[0][0], geometry.coordinates[0].at(-1))
      assert.ok(geometry.coordinates[0].flat().every(Number.isFinite))
      assert.ok(properties.height > properties.base && properties.base >= 0)
      assert.equal(properties.key, vehicle.id)
    }
  }
  assert.deepEqual(vehicleGeometry({ ...bus, lat: Number.NaN }), [])
})

test('le cap du véhicule oriente l’axe long de la carrosserie', () => {
  const [northWidth, northLength] = ranges(bodies(bus)[0].geometry.coordinates)
  const [eastLength, eastWidth] = ranges(bodies({ ...bus, bearing: 90 })[0].geometry.coordinates)
  assert.ok(northWidth < northLength)
  assert.ok(eastWidth < eastLength)
})
