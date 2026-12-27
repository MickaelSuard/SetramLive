// Reads an OpenStreetMap extract (.osm.pbf): nodes first, then the ways that join them.
import { readFileSync } from 'node:fs'
import { inflateSync } from 'node:zlib'

/** Protocol buffers, as far as this format needs them. Plain numbers hold OpenStreetMap's identifiers exactly. */
function fields(buffer) {
  let at = 0
  const varint = () => { let value = 0, scale = 1, byte; do { byte = buffer[at++]; value += (byte & 127) * scale; scale *= 128 } while (byte > 127); return value }
  const list = []
  while (at < buffer.length) {
    const tag = varint(), field = Math.floor(tag / 8), type = tag % 8
    if (type === 0) list.push([field, varint()])
    else if (type === 2) { const size = varint(); list.push([field, buffer.subarray(at, at + size)]); at += size }
    else at += type === 1 ? 8 : 4
  }
  return list
}
function packed(buffer = new Uint8Array(), signed = false) {
  const values = []
  for (let at = 0; at < buffer.length;) {
    let value = 0, scale = 1, byte
    do { byte = buffer[at++]; value += (byte & 127) * scale; scale *= 128 } while (byte > 127)
    values.push(signed ? value % 2 ? -(value + 1) / 2 : value / 2 : value)
  }
  return values
}
const one = (list, field) => list.find(([name]) => name === field)?.[1]
const deltas = (values) => { let sum = 0; return values.map((value) => (sum += value)) }

/** Calls `node(tags, place, id)` for every point, then `way(tags, ids)` for every line. */
export function readOsm(source, node, way) {
  const file = readFileSync(source)
  for (let at = 0; at < file.length;) {
    const size = file.readUInt32BE(at), header = fields(file.subarray(at + 4, at + 4 + size)), length = one(header, 3)
    at += 4 + size
    const blob = fields(file.subarray(at, at + length))
    at += length
    if (Buffer.from(one(header, 1)).toString() !== 'OSMData') continue
    const block = fields(one(blob, 3) ? inflateSync(one(blob, 3)) : one(blob, 1))
    const words = fields(one(block, 1)).map(([, bytes]) => Buffer.from(bytes).toString()), unit = (one(block, 17) ?? 100) * 1e-9
    for (const [field, group] of block) if (field === 2) for (const [kind, content] of fields(group)) {
      const item = kind === 2 || kind === 3 ? fields(content) : []
      if (kind === 2) {
        const ids = deltas(packed(one(item, 1), true)), lats = deltas(packed(one(item, 8), true)), lngs = deltas(packed(one(item, 9), true)), tags = packed(one(item, 10))
        let t = 0
        ids.forEach((id, i) => {
          const place = [lats[i] * unit, lngs[i] * unit], own = {}
          while (t < tags.length && tags[t]) { own[words[tags[t]]] = words[tags[t + 1]]; t += 2 }
          t++
          node(own, place, id)
        })
      } else if (kind === 3) {
        const keys = packed(one(item, 2)), values = packed(one(item, 3))
        way(Object.fromEntries(keys.map((key, i) => [words[key], words[values[i]]])), deltas(packed(one(item, 8), true)))
      }
    }
  }
}
