import test from 'node:test'
import assert from 'node:assert/strict'
import { busCab, tramCab } from '../src/cab/models.ts'
import { AHEAD, cabAngle, glide, turnHead } from '../src/utils/cabCamera.ts'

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
test('on tourne la tête comme avec un cou, et on peut revenir devant', () => {
  let head = AHEAD
  for (let i = 0; i < 100; i++) head = turnHead(head, .1, .1)
  assert.ok(head.yaw > 2 && head.yaw < Math.PI && head.pitch < 1, JSON.stringify(head))
  for (let i = 0; i < 100; i++) head = turnHead(head, -.1, -.1)
  assert.ok(head.yaw < -2 && head.yaw > -Math.PI && head.pitch > -1.1)
  assert.equal(AHEAD.yaw, 0)
})
test('l’angle de vue s’ouvre sur un téléphone tenu droit', () => {
  const degrees = (aspect) => cabAngle(aspect) * 180 / Math.PI
  assert.ok(degrees(390 / 844) === 76 && degrees(844 / 390) === 54 && degrees(1) > 54)
})
test('les écrans du tableau de bord tiennent en entier sur un téléphone tenu droit', () => {
  for (const [width, height] of [[390, 844], [360, 800], [412, 915]]) {
    const tall = Math.tan(cabAngle(width / height) / 2), s = Math.sin(AHEAD.pitch), c = Math.cos(AHEAD.pitch)
    for (const [name, screens] of [['tram', tramCab().screens], ['bus', busCab().screens.slice(0, 1)]]) for (const { corner, across, down } of screens) for (const u of [0, 1]) for (const v of [0, 1]) {
      const [x, y, z] = [0, 1, 2].map((k) => corner[k] + across[k] * u + down[k] * v), far = y * c + z * s
      assert.ok(Math.abs(x / far / (tall * width / height)) < .98 && Math.abs((z * c - y * s) / far / tall) < 1, `${name} ${width}x${height} : ${(x / far / (tall * width / height)).toFixed(2)} ; ${((z * c - y * s) / far / tall).toFixed(2)}`)
    }
  }
})
