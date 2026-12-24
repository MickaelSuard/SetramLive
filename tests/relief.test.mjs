import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { CELL } from '../src/utils/buildings.ts'
import { decodeRelief, encodeRelief, heightAt, LAND_STRIDE, landIndex, landMesh, NODES } from '../src/utils/relief.ts'

const read = (name) => decodeRelief(new Uint8Array(readFileSync(new URL(`../public/relief/${name}.bin`, import.meta.url))))

test('le relief relu garde ses hauteurs à un centimètre, falaises et creux compris', () => {
  const heights = Float32Array.from({ length: NODES * NODES }, (_, k) => 60 + 20 * Math.sin(k / 900) + (k % NODES > 100 ? 45 : 0) - (k > 40_000 ? 70 : 0)), again = decodeRelief(encodeRelief(heights))
  assert.ok(again.every((h, k) => Math.abs(h - heights[k]) < .011))
})
test('la hauteur lue entre deux points est celle du sol dessiné', () => {
  const heights = Float32Array.from({ length: NODES * NODES }, (_, k) => (k * 7919) % 13), view = new DataView(landMesh(heights, [1120, 1113], () => 0).buffer), { index } = landIndex()
  for (let t = 0; t < index.length; t += 3 * 997) {
    const [a, b, c] = [0, 1, 2].map((n) => [0, 1, 2].map((f) => view.getFloat32(index[t + n] * LAND_STRIDE + f * 4, true))), m = [0, 1, 2].map((f) => a[f] * .5 + b[f] * .3 + c[f] * .2)
    assert.ok(Math.abs(heightAt(heights, m[0] / 1120, m[1] / 1113) - m[2]) < .01)
  }
})
test('les blocs du sol couvrent toute la cellule, sans trou ni doublon', () => {
  const { index, blocks } = landIndex()
  assert.equal(blocks.reduce((sum, { count }) => sum + count, 0), index.length)
  assert.equal(new Set(index).size, NODES * NODES)
})
test('la montée de la Préfecture est là', () => {
  const cell = read('4800_13'), at = (lat, lng) => heightAt(cell, lng / CELL.lng - 13, lat / CELL.lat - 4800)
  assert.ok(at(48.0022, .1988) - at(48.00106, .19784) > 4)
})
test('chaque cellule de rues a son relief et sa photo, et les reliefs voisins se rejoignent', () => {
  const list = readdirSync(new URL('../public/rues/', import.meta.url)).filter((name) => name.endsWith('.bin')).map((name) => name.split('.')[0]), cells = new Map(list.map((name) => [name, read(name)]))
  let joins = 0
  for (const [name, heights] of cells) {
    assert.ok(existsSync(new URL(`../public/sol/${name}.webp`, import.meta.url)), name)
    const [i, j] = name.split('_').map(Number), east = cells.get(`${i}_${j + 1}`), north = cells.get(`${i + 1}_${j}`)
    for (let k = 0; k < NODES; k += 8) for (const [other, a, b] of [[east, k * NODES + NODES - 1, k * NODES], [north, (NODES - 1) * NODES + k, k]]) if (other) { joins++; assert.ok(Math.abs(heights[a] - other[b]) < .5, `${name} ${k} ${heights[a]} ${other[b]}`) }
  }
  assert.ok(joins > 5_000, String(joins))
})
