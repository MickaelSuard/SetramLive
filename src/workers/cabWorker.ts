import { buildingMesh, decodeBuildings } from '../utils/buildings'
import type { Block } from '../utils/buildings'
import { cellMetres, decodeStreets, groundMesh } from '../utils/streets'
import type { Point, Street, Tree } from '../utils/streets'

type Shape = { data: Uint8Array<ArrayBuffer>; count: number }
export type CabTile = { key: string; ground?: Shape & { ranges: Block[][] }; walls?: Shape & { blocks: Block[] }; streets: Street[]; tracks: Array<{ line: Point[] }>; trees: Tree[] }

const scope = self as unknown as { postMessage: (message: CabTile, transfer: Transferable[]) => void; onmessage: (event: MessageEvent<[number, number]>) => void }

// Outside the network there is no file, and a single-page host may answer with the page itself.
const get = (folder: string, key: string) => fetch(`/${folder}/${key}.bin`)
  .then((response) => response.ok && !response.headers.get('content-type')?.includes('html') ? response.arrayBuffer() : undefined).catch(() => undefined)

/** Reads one cell and turns it into triangles, away from the thread that draws. */
scope.onmessage = async ({ data: [i, j] }) => {
  const key = `${i}_${j}`, at = cellMetres(i, j), tile: CabTile = { key, streets: [], tracks: [], trees: [] }
  const [streets, buildings] = await Promise.all([get('rues', key), get('batiments', key)])
  if (streets) {
    const read = decodeStreets(streets, i, j)
    tile.ground = groundMesh(read, i, j)
    tile.streets = read.roads.map(({ width, lanes, oneway, path, urban, points }) => ({ width, lanes, oneway, path, urban, line: points.map(at) }))
    tile.tracks = read.tracks.map(({ points }) => ({ line: points.map(at) }))
    tile.trees = read.trees
  }
  if (buildings) {
    const { data, count, blocks } = buildingMesh(decodeBuildings(buildings, i, j), i, j)
    if (count) tile.walls = { data: data.slice(), count, blocks }
  }
  scope.postMessage(tile, [tile.ground, tile.walls].flatMap((shape) => shape ? [shape.data.buffer] : []))
}
