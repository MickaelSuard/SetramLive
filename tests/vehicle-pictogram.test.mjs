import test from 'node:test'
import assert from 'node:assert/strict'
import { vehiclePictogramSvg } from '../src/components/vehiclePictograms.ts'
import { UNASSIGNED_COLOR } from '../src/utils/color.ts'
import { vehicleGeometry } from '../src/utils/vehicleModels.ts'

test('bus et tram portent la couleur de leur ligne en 2D comme en 3D, à quai comme en route', () => {
  for (const [kind, type] of [['bus', 'Bus'], ['tram', 'Tram']]) for (const color of ['#0D65AE', '#FCD500']) {
    for (const boarding of [false, true]) assert.ok(vehiclePictogramSvg(kind, 0, boarding, color).includes(`fill="${color}"`))
    const volume = vehicleGeometry({ id: '1', label: '1', lat: 48, lng: .2, bearing: 0, route: { type, color } })
    assert.ok(volume.some(({ properties }) => properties.part === 'body' && properties.color === color))
  }
})

test('un véhicule sans ligne connue reste gris', () => {
  assert.ok(vehiclePictogramSvg('bus', 0).includes(`fill="${UNASSIGNED_COLOR}"`))
})

test('le véhicule reste droit : seul le bec tourne avec le cap, et disparaît quand il est inconnu', () => {
  for (const kind of ['bus', 'tram']) for (const boarding of [false, true]) {
    const [north, east, unknown] = [0, 90, undefined].map(bearing => vehiclePictogramSvg(kind, bearing, boarding))
    const beak = /<path [^>]*transform="rotate\((-?\d+)\)"\/>/
    assert.equal(north.match(beak)[1], '-90'); assert.equal(east.match(beak)[1], '0'); assert.doesNotMatch(unknown, /rotate/)
    assert.equal(north.replace(beak, ''), east.replace(beak, '')); assert.equal(north.replace(beak, ''), unknown)
  }
})

test('le numéro de ligne est écrit sur le véhicule, lisible sur sa couleur et sans risque pour la page', () => {
  assert.match(vehiclePictogramSvg('tram', 0, false, '#0D65AE', 'T1'), /fill="#ffffff"[^>]*>T1</)
  assert.match(vehiclePictogramSvg('bus', 0, false, '#FCD500', '10A'), /fill="#14201c"[^>]*>10A</)
  assert.doesNotMatch(vehiclePictogramSvg('bus', 0, false, '#FCD500', '<img>'), /<img/)
})
