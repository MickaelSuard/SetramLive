import test from 'node:test'
import assert from 'node:assert/strict'
import { vehiclePictogramSvg } from '../src/components/vehiclePictograms.ts'

test('la livrée du bus vu de dessus reste cohérente avec le volume 3D, à quai comme en route', () => {
  for (const boarding of [false, true]) {
    const bus = vehiclePictogramSvg('bus', true, boarding)
    for (const color of ['#dc5727', '#f5eadd', '#193437']) assert.ok(bus.includes(`fill="${color}"`), color)
  }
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
