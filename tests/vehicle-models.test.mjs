import test from 'node:test'
import assert from 'node:assert/strict'
import * as models from '../src/utils/vehicleModels.ts'
const { vehicleGeometry, vehicleKind, vehicleMapPosition } = models

const base = { lat: 48, lng: 0.2, id: '1', label: '01', bearing: 0 }
const bus = { ...base, route: { type: 'Bus', color: '#b34235' } }
const tram = { ...base, id: '2', route: { type: 'Tram', color: '#59b8ec' } }

const bodies = (vehicle, trail) => vehicleGeometry(vehicle, false, trail).filter((feature) => feature.properties.part === 'body')

test('dans une courbe connue la caisse avant et la caisse arrière suivent des axes différents sans historique GPS', () => {
  const alongRoute = m => m >= 0 ? { lat: 48, lng: .2 + m / 74480, bearing: 90 } : { lat: 48 + m / 111320, lng: .2, bearing: 0 }
  const [front, , rear] = bodies({ ...tram, bearing: 45, alongRoute }).map(({ geometry }) => ranges(geometry.coordinates))
  assert.ok(front[0] > front[1] && rear[0] < rear[1])
})

test('le braquage tourne les roues avant sans déplacer l’essieu arrière', () => {
  const tyres = (vehicle, front) => vehicleGeometry(vehicle).filter(f => f.properties.part === 'wheels' && (f.geometry.coordinates[0][0][1] > bus.lat) === front)
  const turned = { ...bus, steering: 26 }
  assert.deepEqual(tyres(bus, false), tyres(turned, false))
  assert.notDeepEqual(tyres(bus, true), tyres(turned, true))
})

test('les roues du bus sont rondes, posées au sol et dégagées par le passage de roue', () => {
  const parts = vehicleGeometry(bus), tyres = parts.filter(f => f.properties.part === 'wheels')
  const height = Math.max(...tyres.map(f => f.properties.height)), base = Math.min(...tyres.map(f => f.properties.base))
  assert.ok(base < .05 && Math.abs(height - 2 * .52 * 1.75) < .05)
  const spans = tyres.map(f => f.properties.height - f.properties.base)
  assert.ok(Math.min(...spans) < Math.max(...spans) * .5, 'plus basses aux bords qu’au milieu')
  const along = f => f.geometry.coordinates[0].map(([, lat]) => (lat - bus.lat) * 111320 / 1.75), middle = f => (Math.min(...along(f)) + Math.max(...along(f))) / 2
  for (const axle of [-2.85, 3.05]) for (const f of parts.filter(f => f.properties.part === 'body' && Math.abs(middle(f) - axle) < .1 && Math.max(...along(f)) - Math.min(...along(f)) < 1)) assert.ok(f.properties.base > height)
})

test('un bus reste assez léger pour être animé', () => {
  assert.ok(vehicleGeometry({ ...bus, dwelling: true }).length < 190)
})

test('le repère sur la roue avance en fonction de la distance parcourue', () => {
  const spokes = vehicle => vehicleGeometry(vehicle).filter(f => f.properties.part === 'wheelDetail')
  assert.notDeepEqual(spokes({ ...bus, wheelPhase: 0 }), spokes({ ...bus, wheelPhase: 1 }))
})

test('le rendu 3D ne décale pas un tram quand son cap change', () => {
  for (const bearing of [0, 90, 180, 270]) {
    const pose = vehicleMapPosition({ ...tram, bearing })
    assert.equal(pose.lat, tram.lat)
    assert.equal(pose.lng, tram.lng)
  }
})

test('deux voies déjà distinctes selon les coordonnées restent distinctes sans décalage artificiel', () => {
  const longitudes = vehicle => bodies(vehicle).flatMap(f => f.geometry.coordinates[0].map(([lng]) => lng))
  const north = longitudes({ ...tram, lng: .20008 }), south = longitudes({ ...tram, bearing: 180 })
  assert.ok(Math.min(...north) > Math.max(...south))
})

test('la rame ne pivote pas sur place quand le tracé devient disponible', () => {
  const alongRoute = m => ({ lat: 48, lng: .2 + m / 74480, bearing: 90 })
  const original = models.advanceTramPose?.(tram)
  assert.ok(original)
  const matched = models.advanceTramPose({ ...tram, alongRoute }, [], original)
  assert.deepEqual(matched.headings, original.headings)
  const moved = models.advanceTramPose({ ...tram, alongRoute, lng: .20004 }, [], matched)
  const angle = (a,b) => Math.abs((a-b+540)%360-180)
  assert.ok(angle(moved.headings[0], matched.headings[0]) > 0)
  assert.ok(angle(moved.headings[0], matched.headings[0]) < 12)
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
  assert.equal(bodies(tram).length, 3)
  assert.ok(vehicleGeometry(bus).some(({ properties }) => properties.part === 'wheels'))
  assert.ok(!vehicleGeometry(tram).some(({ properties }) => properties.part === 'wheels'))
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
