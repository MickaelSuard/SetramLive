import test from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { CELL } from '../src/utils/buildings.ts'
import { barrierMesh, cellMetres, closest, decodeStreets, DENSITY, encodeStreets, GROUND_PASSES, GROUND_STRIDE, groundMesh, kerbBerth, laneShift, nearestStreet, platformBerth } from '../src/utils/streets.ts'

const I = 4800, J = 13, KY = 111_320, KX = KY * Math.cos((I + .5) * CELL.lat * Math.PI / 180), at = (x, y) => ({ lat: I * CELL.lat + y / KY, lng: J * CELL.lng + x / KX })
const road = (extra = {}) => ({ points: [at(100, 100), at(100, 300)], width: 6, lanes: 2, oneway: false, urban: true, path: false, starts: false, ends: true, walk: false, lined: true, lit: true, cover: 'asphalt', pavements: [2.3, 1.2], cycles: [false, true], ...extra })
const streets = (extra = {}) => ({ roads: [road()], tracks: [{ surface: 'grass', points: [at(120, 100), at(120, 300)] }], areas: [{ cover: undefined, ring: [at(10, 10), at(40, 10), at(40, 40)] }],
  trees: [{ ...at(130, 150), height: 8.5, reach: 2.3, kind: 'conifer' }], crossings: [{ ...at(100, 200), angle: Math.PI / 2, width: 6 }], decks: [{ width: 9, points: [{ ...at(80, 200), z: 71.5 }, { ...at(120, 200), z: 72 }] }], barriers: [{ kind: 'hedge', height: 1.7, points: [at(90, 100), at(90, 160)] }], masts: [at(123, 180)], density: new Uint8Array((DENSITY + 1) ** 2).fill(90), ...extra })
const street = (extra = {}) => { const { points, ...rest } = road(extra); return { ...rest, line: points.map(cellMetres(I, J)) } }

test('les rues relues gardent leur tracé et leurs caractéristiques', () => {
  const read = decodeStreets(encodeStreets(streets(), I, J).buffer, I, J), [first] = read.roads
  first.points.forEach((p, k) => { const o = road().points[k]; assert.ok(Math.hypot((p.lat - o.lat) * KY, (p.lng - o.lng) * KX) < .05) })
  assert.deepEqual([first.width, first.lanes, first.oneway, first.urban, first.path, first.starts, first.ends], [6, 2, false, true, false, false, true])
  assert.deepEqual([first.walk, first.lined, first.lit, first.cover, first.pavements, first.cycles], [false, true, true, 'asphalt', [2.3, 1.2], [false, true]])
  assert.deepEqual([read.barriers[0].kind, read.barriers[0].height, read.masts.length], ['hedge', 1.7, 1])
  assert.deepEqual([read.tracks[0].surface, read.areas[0].ring.length, read.trees[0].height, read.trees[0].reach, read.trees[0].kind, read.crossings[0].width, read.decks[0].width, Math.round(read.decks[0].points[1].z * 10), read.density[5]], ['grass', 3, 8.5, 2.3, 'conifer', 6, 9, 720, 90])
})
test('la chaussée se peint après le trottoir et la bordure, et les rails par-dessus tout', () => {
  const { data, count, ranges } = groundMesh(streets(), I, J), view = new DataView(data.buffer), kinds = ranges.map((blocks) => new Set(blocks.flatMap(({ from, count: size }) => Array.from({ length: size }, (_, k) => view.getUint8((from + k) * GROUND_STRIDE + 20)))))
  assert.equal(ranges.length, GROUND_PASSES)
  assert.equal(ranges.flat().reduce((sum, block) => sum + block.count, 0), count)
  assert.deepEqual([[...kinds[1]], [...kinds[3]], [...kinds[4]], [...kinds[6]]], [[3], [5], [6], [13]])
})
test('chaque bloc annonce la place qu’il couvre, pour ne dessiner que ce qui est en vue', () => {
  const far = road({ points: [at(900, 900), at(980, 900)] }), { data, ranges } = groundMesh(streets({ roads: [road(), far] }), I, J), view = new DataView(data.buffer)
  assert.equal(ranges[4].length, 2)
  for (const { from, count, x, y, reach } of ranges.flat()) for (let k = from; k < from + count; k++) assert.ok(Math.hypot(view.getFloat32(k * GROUND_STRIDE, true) - x, view.getFloat32(k * GROUND_STRIDE + 4, true) - y) <= reach + .01)
})
test('une rue piétonne n’a ni trottoir, ni bordure, ni marquage', () => {
  const { data, count } = groundMesh(streets({ roads: [road({ walk: true, cover: 'slabs' })], tracks: [], areas: [], crossings: [] }), I, J), view = new DataView(data.buffer)
  assert.deepEqual([...new Set(Array.from({ length: count }, (_, k) => view.getUint8(k * GROUND_STRIDE + 20)))], [15])
  assert.ok(Math.abs(laneShift([street({ walk: true })], [100, 200], 0)) < .01)
})
test('une petite rue sans marquage n’a pas de ligne au milieu', () => {
  const kinds = (extra) => { const { data, count } = groundMesh(streets({ roads: [road({ cycles: [false, false], ...extra })], tracks: [], areas: [], crossings: [] }), I, J), view = new DataView(data.buffer); return new Set(Array.from({ length: count }, (_, k) => view.getUint8(k * GROUND_STRIDE + 20))) }
  assert.ok(kinds({}).has(7) && !kinds({ lined: false }).has(7))
})
test('le trottoir garde sa largeur de chaque côté', () => {
  const { data, count } = groundMesh(streets({ tracks: [], areas: [], crossings: [] }), I, J), view = new DataView(data.buffer), xs = Array.from({ length: count }, (_, k) => k).filter((k) => view.getUint8(k * GROUND_STRIDE + 20) === 3 && Math.abs(view.getFloat32(k * GROUND_STRIDE + 4, true) - 200) < 60).map((k) => view.getFloat32(k * GROUND_STRIDE, true))
  // Heading north: its left is to the west.
  assert.ok(Math.abs(Math.min(...xs) - (100 - 3 - 2.3)) < .05 && Math.abs(Math.max(...xs) - (100 + 3 + 1.2)) < .05, `${Math.min(...xs)} ${Math.max(...xs)}`)
})
test('une haie se dresse sur le sol, à sa hauteur', () => {
  const { data, count } = barrierMesh(streets().barriers, I, J, () => 50), view = new DataView(data.buffer), zs = Array.from({ length: count }, (_, k) => view.getFloat32(k * GROUND_STRIDE + 8, true))
  assert.ok(Math.abs(Math.max(...zs) - 51.7) < .01 && Math.min(...zs) < 50)
})
test('la rue suit la pente, avec une hauteur tous les cinq mètres au plus', () => {
  const { data, count } = groundMesh(streets({ areas: [] }), I, J, (x, y) => y / 10), view = new DataView(data.buffer), read = (k, f) => view.getFloat32(k * GROUND_STRIDE + f * 4, true)
  for (let k = 0; k < count; k++) assert.ok(Math.abs(read(k, 2) - read(k, 1) / 10) < .001)
  for (let k = 0; k < count; k += 3) assert.ok(Math.max(read(k, 1), read(k + 1, 1), read(k + 2, 1)) - Math.min(read(k, 1), read(k + 1, 1), read(k + 2, 1)) < 7, String(k))
})
test('le bus roule à droite de l’axe, dans les deux sens', () => {
  const list = [street()]
  assert.ok(Math.abs(laneShift(list, [100, 200], 0) - 1.5) < .01)
  assert.ok(Math.abs(laneShift(list, [100, 200], Math.PI) - 1.5) < .01)
  // Published route 2 m to the left of the street as drawn.
  assert.ok(Math.abs(laneShift(list, [98, 200], 0) - 3.5) < .01)
  assert.ok(Math.abs(laneShift([street({ oneway: true, lanes: 1 })], [100, 200], 0)) < .01)
})
test('une rue qui croise ou trop lointaine ne déporte pas le bus', () => {
  assert.equal(laneShift([street()], [100, 200], Math.PI / 2), 0)
  assert.equal(laneShift([street()], [130, 200], 0), 0)
  assert.equal(nearestStreet([street({ path: true })], [100, 200], 9), undefined)
})
test('un quai ne couvre jamais une voie, même si l’arrêt est publié entre les deux', () => {
  const tracks = [[[0, -100], [0, 100]], [[3.3, 100], [3.3, -100]]]
  for (const x of [1.2, 2.1, 5]) { const berth = platformBerth(tracks, [x, 0]), out = -Math.sin(berth.towards); for (const [track] of tracks) for (const reach of [0, 1.5, 3]) assert.ok(Math.abs(berth.x + out * reach - track[0]) > 1.2, `${x} ${berth.x}`) }
  assert.ok(platformBerth(tracks, [2.1, 0]).x > 3.3 && platformBerth(tracks, [-1, 0]).x < 0)
  assert.equal(platformBerth(tracks, [60, 0]), undefined)
})
test('un arrêt de bus se tient sur le trottoir, de son côté de la rue', () => {
  const kerb = kerbBerth([street()], [105, 200], 0)
  assert.ok(Math.abs(kerb.x - 105) < .1 && Math.abs(Math.sin(kerb.towards) + 1) < .01)
  // Mapped in the middle of the street: to the right of the bus.
  assert.ok(Math.abs(kerbBerth([street()], [100, 200], 0).x - 103.55) < .1 && Math.abs(kerbBerth([street()], [100, 200], Math.PI).x - 96.45) < .1)
})
test('tous les fichiers publiés se lisent et se dessinent', () => {
  const folder = new URL('../public/rues/', import.meta.url), files = readdirSync(folder).filter((name) => name.endsWith('.bin'))
  let roads = 0
  for (const name of files) { const [i, j] = name.split('.')[0].split('_').map(Number), read = decodeStreets(new Uint8Array(readFileSync(new URL(name, folder))).buffer, i, j); roads += read.roads.length; assert.ok(read.roads.every(({ width, points }) => width >= 1.5 && width <= 16 && points.length > 1), name)
    // Cut at the edge of the cell, or its height would be read in the wrong file.
    for (const { points } of [...read.roads, ...read.tracks]) for (const p of points) assert.ok(Math.abs(p.lat / CELL.lat - i - .5) < .5001 && Math.abs(p.lng / CELL.lng - j - .5) < .5001, name) }
  assert.ok(files.length > 150 && roads > 15_000, `${files.length} ${roads}`)
})

const published = () => { const folder = new URL('../public/rues/', import.meta.url); return readdirSync(folder).filter((name) => name.endsWith('.bin')).map((name) => { const [i, j] = name.split('.')[0].split('_').map(Number); return { i, j, ...decodeStreets(new Uint8Array(readFileSync(new URL(name, folder))).buffer, i, j) } }) }
test('la rue des Minimes est piétonne', () => {
  const metres = cellMetres(4800, 13), place = metres({ lat: 48.00274, lng: .19703 })
  const near = published().filter(({ i, j }) => i === 4800 && j === 13).flatMap(({ roads }) => roads).filter(({ path, points }) => !path && closest(points.map(metres), place).off < 4)
  assert.ok(near.length && near.every(({ walk }) => walk))
})
test('aucun poteau de tram sur les rails ni sur une chaussée', () => {
  let masts = 0
  for (const { i, j, roads, tracks, masts: list } of published()) {
    const metres = cellMetres(i, j), rails = tracks.map(({ points }) => points.map(metres)), streets = roads.filter(({ path, walk }) => !path && !walk).map((street) => ({ ...street, line: street.points.map(metres) }))
    for (const mast of list) {
      masts++
      const p = metres(mast)
      assert.ok(rails.every((line) => closest(line, p).off > 1.55), `rails ${i}_${j} ${p}`)
      assert.ok(streets.every(({ line, width }) => closest(line, p).off > width / 2 + .1), `chaussée ${i}_${j} ${p}`)
    }
  }
  assert.ok(masts > 270, String(masts))
})
test('chaque quai de tram borde une voie, sans jamais la couvrir', () => {
  const platforms = Object.values(JSON.parse(readFileSync(new URL('../public/rues/quais.json', import.meta.url)))).filter(([, , , long]) => long), tracks = published().flatMap(({ i, j, tracks: list }) => { const metres = cellMetres(i, j); return list.map(({ points }) => ({ i, j, metres, line: points.map(metres) })) })
  assert.equal(platforms.length, 70)
  for (const [lat, lng, towards, long] of platforms) {
    assert.ok(long >= 24 && long <= 60)
    const off = (reach) => { const p = { lat: lat - Math.cos(towards) * reach / KY, lng: lng - Math.sin(towards) * reach / (KY * Math.cos(lat * Math.PI / 180)) }; return Math.min(...tracks.filter(({ i, j }) => Math.abs(i * CELL.lat - lat) < .021 && Math.abs(j * CELL.lng - lng) < .031).map(({ line, metres }) => closest(line, metres(p)).off)) }
    // Set back where the track bends.
    assert.ok(off(0) > 1.17 && off(0) < 2.2, `${lat},${lng} ${off(0)}`)
    assert.ok(off(1.2) > 1.3, `${lat},${lng} ${off(1.2)}`)
  }
})
