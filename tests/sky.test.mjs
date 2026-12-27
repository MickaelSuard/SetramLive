import assert from 'node:assert/strict'
import test from 'node:test'
import { nightAt, readWeather, sunHeight } from '../src/utils/sky.ts'

const MANS = { lat: 48.0061, lng: .1996 }, at = (iso) => sunHeight(Date.parse(iso) / 1000, MANS)
test('hauteur du soleil au Mans : midi en hiver et en été, lever et coucher', () => {
  // 90 − 48,0 ± 23,4 degrés au plus haut.
  assert.ok(Math.abs(at('2026-12-21T11:57:00Z') - 18.6) < .3, String(at('2026-12-21T11:57:00Z')))
  assert.ok(Math.abs(at('2026-06-21T12:01:00Z') - 65.4) < .3, String(at('2026-06-21T12:01:00Z')))
  // Une minute de coucher de soleil publié se joue à moins d’un degré.
  assert.ok(at('2026-12-27T07:30:00Z') < -.5 && at('2026-12-27T08:15:00Z') > .5)
  assert.ok(at('2026-12-27T15:45:00Z') > .5 && at('2026-12-27T16:35:00Z') < -.5)
})
test('jour, nuit, et un crépuscule entre les deux', () => {
  assert.deepEqual([nightAt(20), nightAt(2), nightAt(-7), nightAt(-40)], [0, 0, 1, 1])
  assert.ok(nightAt(-2) > .3 && nightAt(-2) < .7)
})
test('météo : ciel clair, couvert, pluie, réponse illisible', () => {
  const read = (cloud_cover, precipitation) => readWeather({ current: { cloud_cover, precipitation } })
  assert.deepEqual(read(10, 0), { rain: 0, cloud: 0 })
  assert.deepEqual(read(100, 0), { rain: 0, cloud: 1 })
  assert.ok(read(20, .2).rain > .4 && read(20, .2).cloud >= .8 && read(100, 9).rain === 1)
  for (const broken of [null, {}, { current: {} }, { current: { cloud_cover: 'x', precipitation: 0 } }]) assert.equal(readWeather(broken), undefined)
})
