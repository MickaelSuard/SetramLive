import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { CELL } from '../src/utils/buildings.ts'
import { chooseLevels, indexRoute, legsOf, readLevels, shapeGround } from '../src/utils/levels.ts'
import { heightAt, NODES } from '../src/utils/relief.ts'

const I = 4800, J = 13, KY = 111_320, KX = KY * Math.cos(48 * Math.PI / 180)
/** Metres from the middle of the cell. */
const at = (x, y) => ({ lat: (I + .5) * CELL.lat + y / KY, lng: (J + .5) * CELL.lng + x / KX })
const spot = (x, y, z) => { const { lat, lng } = at(x, y); return [lat, lng, z] }
const flat = new Float32Array(NODES * NODES).fill(50)
const level = (extra) => ({ under: false, rail: false, half: 6, ...extra })
/** A bridge from west to east, 6 m above the street it crosses, and an underpass from south to north. */
const bridge = level({ points: [spot(-60, 0, 56), spot(60, 0, 56)] }), underpass = level({ under: true, points: [spot(0, -60, 44), spot(0, 60, 44)] })
const east = [at(-300, 0), at(300, 0)], north = [at(0, -300), at(0, 300)]
const height = (sheet, x, y) => { const p = at(x, y); return heightAt(sheet, p.lng / CELL.lng - J, p.lat / CELL.lat - I) }
const drive = (levels, points) => { const route = indexRoute(points), choices = chooseLevels(levels, route); return { choices, sheet: shapeGround(flat, I, J, levels, choices, route) } }

test('le même croisement garde la bonne hauteur dessus comme dessous', () => {
  const over = drive([bridge], east), below = drive([bridge], north)
  assert.deepEqual([over.choices, below.choices], [['apply'], ['skip']])
  assert.ok(Math.abs(height(over.sheet, 0, 0) - 56) < .1)
  for (let y = -100; y <= 100; y += 5) assert.ok(Math.abs(height(below.sheet, 0, y) - 50) < .01)
})
test('un souterrain se creuse pour celui qui le prend, pas sous celui qui passe au-dessus', () => {
  const inside = drive([underpass], north), above = drive([underpass], east)
  assert.deepEqual([inside.choices, above.choices], [['apply'], ['spare']])
  assert.ok(Math.abs(height(inside.sheet, 0, 0) - 44) < .1)
  for (let x = -100; x <= 100; x += 5) assert.ok(Math.abs(height(above.sheet, x, 0) - 50) < .01, String(x))
  assert.ok(height(above.sheet, 0, 40) < 45)
})
test('sans itinéraire, tous les ponts sont levés', () => assert.deepEqual(chooseLevels([bridge, underpass]), ['apply', 'apply']))
test('une ligne qui passe sur le pont puis dessous est coupée entre les deux', () => {
  const loop = [at(-300, 0), at(200, 0), at(200, 250), at(0, 250), at(0, -300)], legs = legsOf([bridge], loop)
  assert.equal(legs.length, 2)
  assert.deepEqual(legs.map((leg) => chooseLevels([bridge], indexRoute(leg))[0]), ['apply', 'skip'])
  assert.equal(legsOf([bridge], east).length, 1)
})
test('une pente adoucie ne vaut que pour ceux qui la suivent jusqu’au bout', () => {
  const even = level({ even: true, points: [spot(-60, 0, 51), spot(60, 0, 49)] })
  assert.equal(chooseLevels([even], indexRoute(east))[0], 'apply')
  assert.equal(chooseLevels([even], indexRoute([at(-300, 0), at(0, 0), at(0, 300)]))[0], 'skip')
  assert.ok(height(drive([even], east).sheet, 50, 0) < 49.4)
})
test('les niveaux publiés se lisent et sont plausibles', () => {
  const levels = readLevels(JSON.parse(readFileSync(new URL('../public/rues/niveaux.json', import.meta.url))))
  assert.ok(levels.length > 150 && levels.some(({ under }) => under) && levels.some(({ even }) => even))
  for (const { points, half } of levels) { assert.ok(points.length > 1 && half > 2 && half < 20); for (const [lat, lng, z] of points) assert.ok(lat > 47.8 && lat < 48.2 && lng > 0 && lng < .4 && z > 30 && z < 160) }
})
