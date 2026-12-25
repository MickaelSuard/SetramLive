import test from 'node:test'
import assert from 'node:assert/strict'
import { spotsInTile, withoutBuildings } from '../src/utils/tilePassages.ts'

const varint = (n) => { const out = []; while (n > 127) { out.push(n % 128 + 128); n = Math.floor(n / 128) } return [...out, n] }
const chunk = (id, bytes) => [...varint(id << 3 | 2), ...varint(bytes.length), ...bytes], number = (id, n) => [...varint(id << 3), ...varint(n)], text = (value) => [...new TextEncoder().encode(value)]
const zigzag = (n) => n < 0 ? -n * 2 - 1 : n * 2
const draw = (rings) => { let x = 0, y = 0; return rings.flatMap((ring) => ring.flatMap(([u, v], k) => { const move = [...varint(zigzag(u - x)), ...varint(zigzag(v - y))]; x = u; y = v; return [...(k === 0 ? [9] : k === 1 ? varint((ring.length - 1) << 3 | 2) : []), ...move, ...(k === ring.length - 1 ? [15] : [])] })) }
const square = (x, y, size) => [[x, y], [x + size, y], [x + size, y + size], [x, y + size]], hole = (...from) => square(...from).reverse()
const layer = (name, rings) => chunk(3, [...number(15, 2), ...chunk(1, text(name)), ...chunk(2, [...number(1, 7), ...chunk(2, [0, 0]), ...number(3, 3), ...chunk(4, draw(rings))]), ...chunk(3, text('render_height')), ...number(5, 4096)])

test('seul l’immeuble posé sur le passage disparaît de la tuile, avec ses cours', () => {
  const before = [square(100, 100, 200), square(1000, 1000, 600), hole(1100, 1100, 50), square(3000, 500, 900)], after = [before[0], before[3]]
  const tile = (rings) => Uint8Array.from([...layer('water', before), ...layer('building', rings), ...layer('road', before)])
  assert.deepEqual(withoutBuildings(tile(before), [{ x: 1400 / 4096, y: 1300 / 4096 }]), tile(after))
  assert.deepEqual(withoutBuildings(tile(before), [{ x: .9, y: .9 }]), tile(before))
})
test('un passage est cherché dans la bonne tuile et dans la marge de ses voisines', () => {
  const spots = [{ lat: 48.003877, lng: .199808 }]
  const [spot] = spotsInTile(spots, 14, 8201, 5694).concat(spotsInTile(spots, 14, 8201, 5695))
  assert.ok(spot.x > 0 && spot.x < 1 && spot.y > -.05 && spot.y < 1.05)
  assert.equal(spotsInTile(spots, 14, 8203, 5694).length, 0)
})
