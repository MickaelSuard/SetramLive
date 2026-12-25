import test from 'node:test'
import assert from 'node:assert/strict'
import { closest, slab } from '../src/utils/streets.ts'
import { distance, drivenWays, flat, Grid, offRing, offSegment, point, readWorld, streetGrid } from '../scripts/driven.mjs'

const world = readWorld(new URL('../public', import.meta.url).pathname), streets = streetGrid(world.cells), ways = drivenWays(world, streets), seen = new Set()
/** Everything a tram or a bus drives over, once per half metre. */
const steps = ways.flatMap((way) => way.steps.map(({ p, heading }) => ({ p, heading, way }))).filter(({ p, way }) => { const key = `${Math.round(p[0] * 2)}:${Math.round(p[1] * 2)}:${way.tram}`; return !seen.has(key) && seen.add(key) })
const where = ({ p, way }) => `${way.name} ${point(p).lat.toFixed(5)},${point(p).lng.toFixed(5)}`
/** How far into the vehicle each thing reaches, worst first. */
function bites(grid, reach) {
  const list = []
  for (const step of steps) for (const thing of grid.at(step.p)) { const bite = reach(step, thing); if (bite > 0) list.push([bite, `${where(step)} : ${bite.toFixed(2)} m`]) }
  return list.sort((a, b) => b[0] - a[0]).map(([, text]) => text).slice(0, 5)
}
const file = (each) => world.cells.flatMap(({ streets: read }) => each(read))
const gridOf = (list, reach, line) => { const grid = new Grid(20); for (const thing of list) grid.add(line(thing), reach, thing); return grid }

test('tout le réseau est contrôlé', () => {
  assert.ok(ways.length > 140 && steps.length > 200_000, `${ways.length} ${steps.length}`)
  assert.ok(world.buildings.length > 50_000 && file(({ lamps }) => lamps).length > 15_000)
})
test('aucun tram ni aucun bus ne traverse un bâtiment', () => {
  // Corners of houses may still brush the side of a bus: surveys are no finer than that.
  const grid = gridOf(world.buildings.filter(({ open = 0 }) => open < 3.5), 3, ({ line }) => line)
  assert.deepEqual(bites(grid, ({ p, way }, { line }) => (way.tram ? way.half : way.half - .4) - offRing(p, line)), [])
})
test('ni arbre, ni poteau, ni réverbère, ni clôture sur leur chemin', () => {
  const post = (list) => gridOf(list.map((thing) => ({ ...thing, at: flat(thing) })), 3, ({ at }) => [at])
  assert.deepEqual(bites(post(file(({ masts, lamps, trees }) => [...masts, ...lamps, ...trees])), ({ p, way }, { at }) => way.half + .1 - distance(p, at)), [])
  const fences = file(({ barriers }) => barriers.flatMap(({ points }) => points.slice(1).map((b, k) => ({ a: flat(points[k]), b: flat(b) }))))
  assert.deepEqual(bites(gridOf(fences, 3, ({ a, b }) => [a, b]), ({ p, way }, { a, b }) => way.half - offSegment(p, a, b)), [])
})
test('sous chaque pont, la place de passer', () => {
  const decks = file((read) => read.decks.map((deck) => ({ ...deck, line: deck.points.map((p) => [...flat(p), p.z]) })))
  assert.ok(decks.length > 100)
  assert.deepEqual(bites(gridOf(decks, 8, ({ line }) => line), ({ p, heading, way }, { line, width, level }) => {
    if (level !== undefined && way.choices[level] === 'apply') return 0
    const at = closest(line, p)
    if (at.off > width / 2 + .6 || Math.abs(at.dx * Math.sin(heading) + at.dy * Math.cos(heading)) >= .9) return 0
    return 4 - (nearestHeight(line, p) - slab(width) - way.ground(p))
  }), [])
})
function nearestHeight(line, p) {
  let least = Infinity, height = 0
  for (let k = 1; k < line.length; k++) { const [a, b] = [line[k - 1], line[k]], off = offSegment(p, a, b); if (off < least) { const ex = b[0] - a[0], ey = b[1] - a[1], t = Math.max(0, Math.min(1, ((p[0] - a[0]) * ex + (p[1] - a[1]) * ey) / (ex * ex + ey * ey || 1))); least = off; height = a[2] + (b[2] - a[2]) * t } }
  return height
}
test('les trams longent les quais sans les mordre', () => {
  const grid = new Grid(20)
  for (const [lat, lng, towards, long] of Object.values(world.platforms)) if (long) { const p = flat({ lat, lng }); grid.add([p], long / 2 + 3, { p, towards, long }) }
  assert.deepEqual(bites(grid, ({ p, way }, stop) => {
    const x = p[0] - stop.p[0], y = p[1] - stop.p[1], along = x * Math.cos(stop.towards) - y * Math.sin(stop.towards), ahead = x * Math.sin(stop.towards) + y * Math.cos(stop.towards)
    return way.tram && Math.abs(along) < stop.long / 2 && ahead > -1.2 ? way.half - .05 - ahead : 0
  }), [])
})
