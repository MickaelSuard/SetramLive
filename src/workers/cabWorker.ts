import { buildingMesh, CELL, decodeBuildings } from '../utils/buildings'
import type { Block } from '../utils/buildings'
import { decodeRelief, heightAt, landMesh, NODES } from '../utils/relief'
import { cellMetres, decodeStreets, DENSITY, groundMesh } from '../utils/streets'
import type { Point, Street, Tree } from '../utils/streets'

type Shape = { data: Uint8Array<ArrayBuffer>; count: number }
export type CabTile = { key: string; size: Point; ground?: Shape & { ranges: Block[][] }; walls?: Shape & { blocks: Block[] }; land?: Uint8Array<ArrayBuffer>; heights?: Float32Array<ArrayBuffer>; photo?: ImageBitmap; streets: Street[]; tracks: Array<{ line: Point[] }>; trees: Tree[]; decks: Array<{ width: number; line: Array<[number, number, number]> }> }

const scope = self as unknown as { postMessage: (message: CabTile, transfer: Transferable[]) => void; onmessage: (event: MessageEvent<[number, number]>) => void }

// Outside the network there is no file, and a single-page host may answer with the page itself.
const file = (path: string) => fetch(path).then((response) => response.ok && !response.headers.get('content-type')?.includes('html') ? response : undefined).catch(() => undefined)
/** Phones keep these files for a week: to be raised whenever their format changes. */
const EDITION = 2
const get = async (folder: string, key: string) => (await file(`/${folder}/${key}.bin?v=${EDITION}`))?.arrayBuffer().catch(() => undefined)
/** Without its relief, a cell lies flat at the height of the last one read. */
let usual = 0

/** Reads one cell and turns it into triangles, away from the thread that draws. */
scope.onmessage = async ({ data: [i, j] }) => {
  const key = `${i}_${j}`, at = cellMetres(i, j), size = at({ lat: (i + 1) * CELL.lat, lng: (j + 1) * CELL.lng }), tile: CabTile = { key, size, streets: [], tracks: [], trees: [], decks: [] }
  const [streets, buildings, relief, photo] = await Promise.all([get('rues', key), get('batiments', key), get('relief', key), file(`/sol/${key}.webp?v=${EDITION}`).then((response) => response?.blob()).then((blob) => blob && createImageBitmap(blob)).catch(() => undefined)])
  if (streets) {
    const read = decodeStreets(streets, i, j)
    let heights: Float32Array<ArrayBuffer>
    try { heights = decodeRelief(new Uint8Array(relief!)); usual = heights[heights.length >> 1] } catch { heights = new Float32Array(NODES * NODES).fill(usual) }
    tile.heights = heights
    tile.photo = photo
    tile.ground = groundMesh(read, i, j, (x, y) => heightAt(heights, x / size[0], y / size[1]))
    tile.land = landMesh(heights, size, (u, v) => read.density[Math.round(v * DENSITY) * (DENSITY + 1) + Math.round(u * DENSITY)] / 255)
    tile.streets = read.roads.map(({ width, lanes, oneway, path, urban, points }) => ({ width, lanes, oneway, path, urban, line: points.map(at) }))
    tile.tracks = read.tracks.map(({ points }) => ({ line: points.map(at) }))
    tile.trees = read.trees
    tile.decks = read.decks.map(({ width, points }) => ({ width, line: points.map((p) => [...at(p), p.z]) }))
  }
  if (buildings) {
    const { data, count, blocks } = buildingMesh(decodeBuildings(buildings, i, j), i, j)
    if (count) tile.walls = { data: data.slice(), count, blocks }
  }
  scope.postMessage(tile, [tile.ground?.data.buffer, tile.walls?.data.buffer, tile.land?.buffer, tile.heights?.buffer, tile.photo].filter((part): part is ArrayBuffer | ImageBitmap => Boolean(part)))
}
