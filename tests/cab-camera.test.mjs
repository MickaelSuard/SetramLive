import test from 'node:test'
import assert from 'node:assert/strict'
import { CAB_FOV, cabCamera, glide, inSight } from '../src/utils/cabCamera.ts'

test('la caméra tourne par le plus court chemin et finit dans l’axe du véhicule', () => {
  let view = glide(undefined, { lat: 48, lng: .2, bearing: 350 }, 0)
  for (let i = 0; i < 20; i++) {
    view = glide(view, { lat: 48, lng: .2, bearing: 10 }, 50)
    assert.ok(view.bearing >= 350 || view.bearing <= 10, String(view.bearing))
  }
  for (let i = 0; i < 200; i++) view = glide(view, { lat: 48, lng: .2, bearing: 10 }, 50)
  assert.ok(Math.abs(view.bearing - 10) < .1)
})
test('sans cap connu elle garde le sien, et un saut lointain ne traverse pas la ville', () => {
  const view = { lat: 48, lng: .2, bearing: 90 }
  assert.equal(glide(view, { lat: 48, lng: .2 }, 50).bearing, 90)
  assert.equal(glide(view, { lat: 48.01, lng: .2, bearing: 5 }, 16).lat, 48.01)
})
test('elle est à l’avant du véhicule et regarde la rue devant lui, quel que soit l’écran', () => {
  for (const height of [390, 844, 1200]) {
    const { center, zoom, pitch } = cabCamera({ lat: 48, lng: .2, bearing: 90 }, height)
    const metresPerPixel = 40_075_017 * Math.cos(48 * Math.PI / 180) / (512 * 2 ** zoom), sight = .5 / Math.tan(CAB_FOV * Math.PI / 360) * height * metresPerPixel
    const east = (center.lng - .2) * Math.cos(48 * Math.PI / 180) * 40_075_017 / 360
    assert.ok(Math.abs(sight * Math.cos(pitch * Math.PI / 180) - 6) < .05, `hauteur ${sight}`)
    assert.ok(Math.abs(east - sight * Math.sin(pitch * Math.PI / 180)) < .1 && Math.abs(center.lat - 48) < 1e-9, `avance ${east}`)
  }
})
test('seuls les véhicules devant et proches sont en vue', () => {
  const view = { lat: 48, lng: .2, bearing: 0 }
  assert.equal(inSight(view, { lat: 48.001, lng: .2 }), true)
  assert.equal(inSight(view, { lat: 47.999, lng: .2 }), false)
  assert.equal(inSight(view, { lat: 48.01, lng: .2 }), false)
})
