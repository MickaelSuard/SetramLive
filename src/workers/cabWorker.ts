import { buildingMesh, CELL, decodeBuildings } from '../utils/buildings'
import type { Block } from '../utils/buildings'
import { chooseLevels, indexRoute, legsOf, levelsAround, readLevels, shapeGround } from '../utils/levels'
import type { Choice, Level } from '../utils/levels'
import { decodeRelief, heightAt, landMesh, NODES } from '../utils/relief'
import { barrierMesh, cellMetres, decodeStreets, DENSITY, groundMesh } from '../utils/streets'
import type { Point, Street, Tree } from '../utils/streets'
import type { LatLng } from '../types/transit'
import { EDITION } from './edition'

type Shape = { data: Uint8Array<ArrayBuffer>; count: number }
/** Cells to read, or where the vehicle now is on its way. */
export type CabOrder = { cell: [i: number, j: number] } | { route: LatLng[] | undefined; place: LatLng; bearing: number; held: Array<[i: number, j: number]> }
export type CabTile = { key: string; size: Point; /** The network failed on the way: ask again. */ missed: boolean; ground?: Shape & { ranges: Block[][] }; walls?: Shape & { blocks: Block[] }; land?: Uint8Array<ArrayBuffer>; heights?: Float32Array<ArrayBuffer>; photo?: ImageBitmap; streets: Street[]; tracks: Array<{ line: Point[] }>; trees: Tree[]; fences?: Shape; masts: Point[]; lamps: Array<[x: number, y: number, angle: number]>; decks: Array<{ width: number; line: Array<[number, number, number]> }> }

const scope = self as unknown as { postMessage: (message: CabTile, transfer: Transferable[]) => void; onmessage: (event: MessageEvent<CabOrder>) => void }

/** Outside the network there is no file, and a single-page host may answer with the page itself. `MISSED` when nobody knows yet. */
const MISSED = Symbol('missed')
async function file<T>(path: string, read: (response: Response) => Promise<T>): Promise<T | typeof MISSED | undefined> {
  try {
    const response = await fetch(path)
    if (response.status >= 500 || response.status === 429) return MISSED
    return response.ok && !response.headers.get('content-type')?.includes('html') ? await read(response) : undefined
  } catch { return MISSED }
}
const get = (folder: string, key: string) => file(`/${folder}/${key}.bin?v=${EDITION}`, (response) => response.arrayBuffer())
/** Without its relief, a cell lies flat at the height of the last one read. */
let usual = 0

let levels: Promise<Level[] | undefined> | undefined, chosenFor: Level[] | undefined, way: ReturnType<typeof indexRoute> | undefined, choices: Choice[] = [], turn = 0, legs: { route: LatLng[]; list: Array<{ points: LatLng[]; index: ReturnType<typeof indexRoute> }>; current: number } | undefined
/** How each cell was last drawn: another route only changes those with bridges. */
const drawn = new Map<string, string>()
const lookOf = (known: Level[], i: number, j: number) => levelsAround(known, i, j).map((k) => choices[k] === 'spare' ? `${choices[k]}${turn}` : choices[k]).join()

scope.onmessage = async ({ data }) => {
  levels ??= file(`/rues/niveaux.json?v=${EDITION}`, (response) => response.json()).then((list) => list === MISSED ? undefined : list ? readLevels(list) : [])
  const read = await levels, known = read ?? []
  if (!read) levels = undefined
  if ('cell' in data) { if (chosenFor !== read || !read) { chosenFor = read; choices = chooseLevels(known, way); legs = undefined } return build(...data.cell, known, !read) }
  const { route, place, bearing, held } = data
  if (!route) legs = undefined
  else if (route[0]?.lat !== legs?.route[0]?.lat || route.length !== legs?.route.length || route.at(-1)?.lat !== legs?.route.at(-1)?.lat) legs = { route, list: legsOf(known, route).map((points) => ({ points, index: indexRoute(points) })), current: -1 }
  if (legs) {
    // Where it passes twice, its direction tells which time this is; the leg under way is kept when in doubt.
    const cost = legs.list.map(({ index }, k) => { let best = Infinity; index.near(place.lng * 111_320 * Math.cos(48 * Math.PI / 180), place.lat * 111_320, 60, (off, other) => { best = Math.min(best, off + 60 * (1 - Math.cos(other - bearing * Math.PI / 180))) }); return best - (k === legs!.current ? 12 : 0) }), next = Math.max(0, cost.indexOf(Math.min(...cost)))
    if (next === legs.current) return
    legs.current = next
  }
  way = legs && legs.list[legs.current].index
  chosenFor = read
  choices = chooseLevels(known, way)
  turn++
  for (const [i, j] of held) if (drawn.get(`${i}_${j}`) !== lookOf(known, i, j)) void build(i, j, known, !read)
}

/** Reads one cell and turns it into triangles, away from the thread that draws. */
async function build(i: number, j: number, known: Level[], unsure: boolean) {
  const key = `${i}_${j}`, at = cellMetres(i, j), size = at({ lat: (i + 1) * CELL.lat, lng: (j + 1) * CELL.lng }), tile: CabTile = { key, size, missed: unsure, streets: [], tracks: [], trees: [], decks: [], masts: [], lamps: [] }, look = lookOf(known, i, j), chosen = choices, route = way
  drawn.set(key, look)
  const parts = await Promise.all([get('rues', key), get('batiments', key), get('relief', key), file(`/sol/${key}.webp?v=${EDITION}`, (response) => response.blob()).then(async (blob) => blob instanceof Blob ? await createImageBitmap(blob) : blob).catch(() => undefined)])
  tile.missed ||= parts.some((part) => part === MISSED)
  const [streets, buildings, relief, photo] = parts.map((part) => part === MISSED ? undefined : part) as [ArrayBuffer | undefined, ArrayBuffer | undefined, ArrayBuffer | undefined, ImageBitmap | undefined]
  // Overtaken by another route while reading.
  if (drawn.get(key) !== look) { photo?.close(); return }
  if (streets) {
    const read = decodeStreets(streets, i, j)
    let heights: Float32Array<ArrayBuffer>
    try { heights = decodeRelief(new Uint8Array(relief!)); usual = heights[heights.length >> 1] } catch { heights = new Float32Array(NODES * NODES).fill(usual) }
    heights = shapeGround(heights, i, j, known, chosen, route)
    const raised = (level?: number) => level !== undefined && chosen[level] === 'apply'
    tile.heights = heights
    tile.photo = photo
    tile.ground = groundMesh({ ...read, roads: read.roads.filter(({ level }) => level === undefined || raised(level)) }, i, j, (x, y) => heightAt(heights, x / size[0], y / size[1]))
    tile.land = landMesh(heights, size, (u, v) => read.density[Math.round(v * DENSITY) * (DENSITY + 1) + Math.round(u * DENSITY)] / 255)
    tile.streets = read.roads.map(({ width, lanes, oneway, path, urban, walk, lit, pavements, points }) => ({ width, lanes, oneway, path, urban, walk, lit, pavements, line: points.map(at) }))
    tile.tracks = read.tracks.map(({ points }) => ({ line: points.map(at) }))
    tile.trees = read.trees
    tile.masts = read.masts.map(at)
    tile.lamps = (read.lamps ?? []).map((spot) => [...at(spot), spot.angle])
    if (read.barriers.length) tile.fences = barrierMesh(read.barriers, i, j, (x, y) => heightAt(heights, x / size[0], y / size[1]))
    tile.decks = read.decks.filter(({ level }) => !raised(level)).map(({ width, points }) => ({ width, line: points.map((p) => [...at(p), p.z]) }))
  }
  if (buildings) {
    const { data, count, blocks } = buildingMesh(decodeBuildings(buildings, i, j), i, j)
    if (count) tile.walls = { data: data.slice(), count, blocks }
  }
  scope.postMessage(tile, [tile.ground?.data.buffer, tile.fences?.data.buffer, tile.walls?.data.buffer, tile.land?.buffer, tile.heights?.buffer, tile.photo].filter((part): part is ArrayBuffer | ImageBitmap => Boolean(part)))
}
