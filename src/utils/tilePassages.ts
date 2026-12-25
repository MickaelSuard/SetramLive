import type { LatLng } from '../types/transit'

/** The basemap knows a house over a street only by its outline, and would fill the way through. Its block is taken out of the tile; ours, open underneath, stands in its place. */
type Field = { id: number; wire: number; from: number; start: number; end: number; value: number }

function* fields(bytes: Uint8Array, at: number, end: number): Generator<Field> {
  while (at < end) {
    const from = at, tag = varint(bytes, at)
    at = tag.at
    const wire = tag.value & 7, id = tag.value >>> 3
    if (wire === 0) { const { value, at: next } = varint(bytes, at); yield { id, wire, from, start: at, end: next, value }; at = next }
    else {
      const head = wire === 2 ? varint(bytes, at) : { value: wire === 1 ? 8 : 4, at }
      yield { id, wire, from, start: head.at, end: head.at + head.value, value: 0 }
      at = head.at + head.value
    }
  }
}
function varint(bytes: Uint8Array, at: number) {
  let value = 0, scale = 1, byte: number
  do { byte = bytes[at++]; value += (byte & 127) * scale; scale *= 128 } while (byte > 127)
  return { value, at }
}
function put(out: number[], value: number) {
  while (value > 127) { out.push(value % 128 + 128); value = Math.floor(value / 128) }
  out.push(value)
}
const signed = (value: number) => value % 2 ? -(value + 1) / 2 : value / 2
const zigzag = (value: number) => value < 0 ? -value * 2 - 1 : value * 2

type Ring = Array<[number, number]>
function rings(bytes: Uint8Array, { start, end }: Field) {
  const list: Ring[] = []
  let x = 0, y = 0, at = start
  const next = () => { const read = varint(bytes, at); at = read.at; return read.value }
  while (at < end) {
    const command = next(), times = command >>> 3
    if ((command & 7) === 7) continue
    for (let k = 0; k < times; k++) {
      x += signed(next()); y += signed(next())
      if ((command & 7) === 1) list.push([])
      list[list.length - 1].push([x, y])
    }
  }
  return list
}
function geometry(list: readonly Ring[]) {
  const out: number[] = []
  let x = 0, y = 0
  for (const ring of list) ring.forEach(([u, v], k) => {
    if (k === 0) put(out, 9)
    if (k === 1) put(out, (ring.length - 1) << 3 | 2)
    put(out, zigzag(u - x)); put(out, zigzag(v - y))
    x = u; y = v
    if (k === ring.length - 1) put(out, 15)
  })
  return out
}
const area = (ring: Ring) => ring.reduce((sum, [x, y], k) => { const [u, v] = ring[(k + 1) % ring.length]; return sum + x * v - u * y }, 0)
const holds = (ring: Ring, x: number, y: number) => ring.reduce((is, [u, v], k) => { const [s, t] = ring[(k + 1) % ring.length]; return v > y !== t > y && x < (s - u) * (y - v) / (t - v) + u ? !is : is }, false)

const place = ({ lat, lng }: LatLng, zoom: number) => {
  const size = 2 ** zoom, sin = Math.sin(lat * Math.PI / 180)
  return { x: (lng + 180) / 360 * size, y: (.5 - Math.log((1 + sin) / (1 - sin)) / 4 / Math.PI) * size }
}
/** Tiles overlap a little. */
const EDGE = .05

/** The spots a tile shows, in fractions of it. */
export function spotsInTile(spots: readonly LatLng[], zoom: number, x: number, y: number) {
  return spots.map((spot) => place(spot, zoom)).map((p) => ({ x: p.x - x, y: p.y - y })).filter((p) => p.x > -EDGE && p.x < 1 + EDGE && p.y > -EDGE && p.y < 1 + EDGE)
}

/** The same tile without the buildings standing on these spots. */
export function withoutBuildings(tile: Uint8Array, spots: ReadonlyArray<{ x: number; y: number }>) {
  const replace = (bytes: Uint8Array, start: number, end: number, change: (field: Field) => Uint8Array | undefined) => {
    const parts: Uint8Array[] = []
    for (const field of fields(bytes, start, end)) {
      const body = field.wire === 2 ? change(field) : undefined
      if (!body) { parts.push(bytes.subarray(field.from, field.end)); continue }
      const head: number[] = []
      put(head, field.id << 3 | 2); put(head, body.length)
      parts.push(Uint8Array.from(head), body)
    }
    return joined(parts)
  }
  return replace(tile, 0, tile.length, (layer) => {
    if (layer.id !== 3) return undefined
    const parts = [...fields(tile, layer.start, layer.end)], name = parts.find(({ id }) => id === 1)
    if (!name || new TextDecoder().decode(tile.subarray(name.start, name.end)) !== 'building') return undefined
    const extent = parts.find(({ id }) => id === 5)?.value ?? 4096
    return replace(tile, layer.start, layer.end, (feature) => feature.id !== 2 ? undefined : replace(tile, feature.start, feature.end, (field) => {
      if (field.id !== 4) return undefined
      const list = rings(tile, field)
      let gone = false, changed = false
      // The holes of a polygon follow its outline, turning the other way.
      const kept = list.filter((ring) => {
        if (area(ring) > 0) { gone = spots.some(({ x, y }) => holds(ring, x * extent, y * extent)); changed ||= gone }
        return !gone
      })
      return changed ? Uint8Array.from(geometry(kept)) : undefined
    }))
  })
}
function joined(parts: readonly Uint8Array[]) {
  const all = new Uint8Array(parts.reduce((size, { length }) => size + length, 0))
  let at = 0
  for (const part of parts) { all.set(part, at); at += part.length }
  return all
}
