import { gunzipSync, gzipSync } from 'fflate'
import { BLOCKS } from './buildings.ts'
import type { Block } from './buildings'

/** Heights per side of a cell, one every 5 m; the outer ones are shared with the neighbouring cells. */
export const NODES = 225

/** Metres above the sea, from the south-west corner, row after row. */
export function encodeRelief(heights: ArrayLike<number>) {
  let lowest = Infinity
  for (let k = 0; k < heights.length; k++) lowest = Math.min(lowest, heights[k])
  const count = NODES * NODES, bytes = new Uint8Array(2 + count * 2), base = Math.floor(lowest)
  bytes[0] = base + 100 >> 8; bytes[1] = base + 100 & 255
  // Differences between neighbours, in steps of 2 cm, high bytes apart from low bytes: this packs much smaller.
  let last = 0
  for (let k = 0; k < count; k++) {
    const above = k % NODES ? last : k ? Math.round((heights[k - NODES] - base) * 50) : 0, value = Math.round((heights[k] - base) * 50), step = value - above & 65_535
    bytes[2 + k] = step >> 8; bytes[2 + count + k] = step & 255
    last = value
  }
  return gzipSync(bytes, { level: 9, mtime: 0 })
}

export function decodeRelief(packed: Uint8Array) {
  const bytes = gunzipSync(packed), count = NODES * NODES, base = (bytes[0] << 8 | bytes[1]) - 100, values = new Int32Array(count), heights = new Float32Array(count)
  for (let k = 0; k < count; k++) {
    const step = (bytes[2 + k] << 8 | bytes[2 + count + k]) << 16 >> 16
    values[k] = step + (k % NODES ? values[k - 1] : k ? values[k - NODES] : 0)
    heights[k] = base + values[k] / 50
  }
  return heights
}

/** Height at a place given in shares of the cell, on the same triangles as those drawn. */
export function heightAt(heights: Float32Array, u: number, v: number) {
  const x = Math.max(0, Math.min(NODES - 1.001, u * (NODES - 1))), y = Math.max(0, Math.min(NODES - 1.001, v * (NODES - 1))), i = Math.floor(x), j = Math.floor(y), s = x - i, t = y - j, k = j * NODES + i
  return s > t ? heights[k] + (heights[k + 1] - heights[k]) * s + (heights[k + NODES + 1] - heights[k + 1]) * t : heights[k] + (heights[k + NODES + 1] - heights[k + NODES]) * s + (heights[k + NODES] - heights[k]) * t
}

/** Layout: x, y, height (3 floats), then the normal and how built-up the place is (4 bytes). */
export const LAND_STRIDE = 16
export function landMesh(heights: Float32Array, [wide, tall]: readonly number[], town: (u: number, v: number) => number) {
  const view = new DataView(new ArrayBuffer(NODES * NODES * LAND_STRIDE)), last = NODES - 1, dx = wide / last, dy = tall / last
  for (let y = 0; y < NODES; y++) for (let x = 0; x < NODES; x++) {
    const k = y * NODES + x, at = k * LAND_STRIDE, l = Math.max(0, x - 1), r = Math.min(last, x + 1), b = Math.max(0, y - 1), t = Math.min(last, y + 1)
    const gx = (heights[y * NODES + r] - heights[y * NODES + l]) / (r - l) / dx, gy = (heights[t * NODES + x] - heights[b * NODES + x]) / (t - b) / dy, n = 127 / Math.hypot(gx, gy, 1)
    view.setFloat32(at, x * dx, true); view.setFloat32(at + 4, y * dy, true); view.setFloat32(at + 8, heights[k], true)
    view.setInt8(at + 12, Math.round(-gx * n)); view.setInt8(at + 13, Math.round(-gy * n)); view.setInt8(at + 14, Math.round(n)); view.setInt8(at + 15, Math.round(town(x / last, y / last) * 127))
  }
  return new Uint8Array(view.buffer)
}
/** The triangles are the same in every cell, block after block; blocks are given in shares of the cell. */
export function landIndex() {
  const index = new Uint16Array((NODES - 1) ** 2 * 6), blocks: Block[] = [], edge = (k: number) => Math.round((NODES - 1) * k / BLOCKS)
  let at = 0
  for (let j = 0; j < BLOCKS; j++) for (let i = 0; i < BLOCKS; i++) {
    const from = at
    for (let y = edge(j); y < edge(j + 1); y++) for (let x = edge(i); x < edge(i + 1); x++) { const k = y * NODES + x; for (const n of [k, k + 1, k + NODES + 1, k, k + NODES + 1, k + NODES]) index[at++] = n }
    blocks.push({ from, count: at - from, x: (edge(i) + edge(i + 1)) / 2 / (NODES - 1), y: (edge(j) + edge(j + 1)) / 2 / (NODES - 1), reach: 0 })
  }
  return { index, blocks }
}
