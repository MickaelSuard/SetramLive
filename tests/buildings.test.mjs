import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { buildingMesh, CELL, cellsAround, decodeBuildings, encodeBuildings, STRIDE } from '../src/utils/buildings.ts'

const I = 4800, J = 13, KY = 111_320, KX = KY * Math.cos((I + .5) * CELL.lat * Math.PI / 180)
const at = (x, y) => ({ lat: I * CELL.lat + y / KY, lng: J * CELL.lng + x / KX })
const house = (extra = {}) => ({ ring: [at(100, 100), at(110, 100), at(110, 108), at(100, 108)], blind: [false, true, false, true], eave: 6, rise: 3, ridge: 0, floors: 2, wall: 1, roof: 2, usage: 1, era: 2, base: 0, tint: 0, paint: 0, ...extra })
const points = ({ data, count }) => { const view = new DataView(data.buffer, data.byteOffset); return Array.from({ length: count }, (_, i) => ({ x: view.getFloat32(i * STRIDE, true), y: view.getFloat32(i * STRIDE + 4, true), z: view.getFloat32(i * STRIDE + 8, true), kind: view.getUint8(i * STRIDE + 27), bay: view.getUint8(i * STRIDE + 28) })) }

test('un bâtiment relu garde sa forme à quelques centimètres et toutes ses caractéristiques', () => {
  const [read] = decodeBuildings(encodeBuildings([house()], I, J).buffer, I, J)
  read.ring.forEach((p, k) => { const o = house().ring[k]; assert.ok(Math.hypot((p.lat - o.lat) * KY, (p.lng - o.lng) * KX) < .06) })
  assert.deepEqual([read.blind, read.eave, read.rise, read.floors, read.wall, read.roof, read.usage, read.era], [[false, true, false, true], 6, 3, 2, 1, 2, 1, 2])
  const [placed] = decodeBuildings(encodeBuildings([house({ base: 61.3, tint: 0x8a5f, paint: 0xef7b })], I, J).buffer, I, J)
  assert.ok(Math.abs(placed.base - 61.3) < .011 && placed.tint === 0x8a5f && placed.paint === 0xef7b)
})
test('le toit monte de la gouttière au faîtage, au milieu de la maison', () => {
  const all = points(buildingMesh([house()], I, J)), roof = all.filter(({ kind }) => kind === 0)
  assert.ok(Math.abs(Math.max(...roof.map(({ z }) => z)) - 9) < .01 && Math.min(...all.map(({ z }) => z)) === -1)
  assert.ok(Math.abs(Math.max(...points(buildingMesh([house({ base: 60 })], I, J)).map(({ z }) => z)) - Math.max(...all.map(({ z }) => z)) - 60) < .01)
  for (const { y, z } of roof) assert.ok(Math.abs(z - (6 + 3 * (1 - Math.abs(y - 104) / 4))) < .05, `${y} ${z}`)
})
test('un mur mitoyen ou un hangar n’a pas de fenêtre', () => {
  const walls = points(buildingMesh([house()], I, J)).filter(({ kind }) => kind)
  assert.ok(walls.filter(({ bay }) => bay).every(({ y }) => Math.abs(y - 100) < .1 || Math.abs(y - 108) < .1) && walls.some(({ bay }) => bay))
  assert.ok(points(buildingMesh([house({ usage: 3 })], I, J)).every(({ bay }) => bay === 0))
})
test('les cellules voisines sont prévues près d’un bord', () => {
  assert.equal(cellsAround(at(550, 550), 300).length, 1)
  assert.equal(cellsAround(at(20, 20), 300).length, 4)
})
test('les fichiers publiés se lisent et donnent des hauteurs plausibles', () => {
  const list = decodeBuildings(new Uint8Array(readFileSync(new URL('../public/batiments/4800_13.bin', import.meta.url))).buffer, 4800, 13)
  assert.ok(list.length > 300, String(list.length))
  assert.ok(list.every(({ eave, rise, ring }) => eave > 1.5 && eave < 90 && rise <= 25.5 && ring.length >= 3))
})
test('un immeuble au-dessus d’une rue garde le passage libre, une fois écrit et relu', () => {
  const [plain, over] = decodeBuildings(encodeBuildings([house(), house({ eave: 26, floors: 9, rise: 0, open: 6.6 })], I, J).buffer, I, J)
  assert.deepEqual([plain.open, over.open], [undefined, 6.6])
  const all = points(buildingMesh([over], I, J))
  assert.ok(Math.abs(Math.min(...all.map(({ z }) => z)) - 6.6) < .01 && Math.max(...all.map(({ z }) => z)) > 25.9)
})
test('à Comtes du Maine, rien ne barre les rails', () => {
  const list = decodeBuildings(new Uint8Array(readFileSync(new URL('../public/batiments/4800_13.bin', import.meta.url))).buffer, 4800, 13)
  const inside = (ring, lat, lng) => ring.reduce((is, a, k) => { const b = ring[(k + 1) % ring.length]; return a.lat > lat !== b.lat > lat && lng < (b.lng - a.lng) * (lat - a.lat) / (b.lat - a.lat) + a.lng ? !is : is }, false)
  const over = [[48.00391, .19982], [48.00387, .1998], [48.00391, .19986], [48.00391, .19971]].map(([lat, lng]) => list.filter(({ ring }) => inside(ring, lat, lng)))
  assert.ok(over.every((found) => found.length === 1 && found[0].open > 6), JSON.stringify(over.map((found) => found.map(({ open }) => open))))
})
