import test from 'node:test'
import assert from 'node:assert/strict'
import { vehiclePictogramSvg } from '../src/components/vehiclePictograms.ts'
import { UNASSIGNED_COLOR } from '../src/utils/color.ts'
import { vehicleGeometry } from '../src/utils/vehicleModels.ts'

test('bus et tram portent la couleur de leur ligne en 2D comme en 3D, à quai comme en route', () => {
  for (const [kind, type] of [['bus', 'Bus'], ['tram', 'Tram']]) for (const color of ['#0D65AE', '#FCD500']) {
    for (const boarding of [false, true]) assert.ok(vehiclePictogramSvg(kind, true, boarding, color).includes(`fill="${color}"`))
    const volume = vehicleGeometry({ id: '1', label: '1', lat: 48, lng: .2, bearing: 0, route: { type, color } })
    assert.ok(volume.some(({ properties }) => properties.part === 'body' && properties.color === color))
  }
})

test('un véhicule sans ligne connue reste gris', () => {
  assert.ok(vehiclePictogramSvg('bus', true).includes(`fill="${UNASSIGNED_COLOR}"`))
})

test('le repère de direction est absent quand le cap est inconnu', () => {
  for (const kind of ['bus', 'tram']) {
    const arrow = /M51 12H57V8L66 14L57 20V16H51Z/
    for (const boarding of [false, true]) {
      assert.match(vehiclePictogramSvg(kind, true, boarding), arrow)
      assert.doesNotMatch(vehiclePictogramSvg(kind, false, boarding), arrow)
    }
  }
})
