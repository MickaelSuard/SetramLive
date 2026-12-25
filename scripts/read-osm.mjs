// Streets, walls, crossings, shelters, tram tracks, platforms and masts from an OpenStreetMap extract (ODbL), for the driver's view:
//   curl -o sarthe.osm.pbf https://download.openstreetmap.fr/extracts/europe/france/pays_de_la_loire/sarthe-latest.osm.pbf
//   node scripts/read-osm.mjs sarthe.osm.pbf <work>/osm.json
import { readFileSync, writeFileSync } from 'node:fs'
import { inflateSync } from 'node:zlib'

const [source, out] = process.argv.slice(2), AREA = { south: 47.85, west: .02, north: 48.12, east: .36 }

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

const places = new Map(), found = { crossings: [], stops: [], shelters: [], masts: [], tracks: [], platforms: [], ways: [], squares: [], barriers: [], passages: [] }
const inside = ([lat, lng]) => lat > AREA.south && lat < AREA.north && lng > AREA.west && lng < AREA.east
function node(tags, at) {
  if (tags.power === 'catenary_mast') found.masts.push(at)
  if (tags.highway === 'crossing') found.crossings.push({ at, kind: tags.crossing, markings: tags['crossing:markings'] })
  if (tags.highway === 'bus_stop' || tags.public_transport === 'platform') found.stops.push({ at, name: tags.name, shelter: tags.shelter })
  if (tags.amenity === 'shelter') found.shelters.push(at)
}
const KEPT = ['name', 'highway', 'surface', 'lanes', 'lane_markings', 'lit', 'sidewalk', 'sidewalk:both', 'sidewalk:left', 'sidewalk:right', 'cycleway', 'cycleway:both', 'cycleway:left', 'cycleway:right', 'barrier', 'height', 'bridge', 'service', 'railway', 'area', 'oneway', 'junction', 'access', 'bus', 'psv', 'motor_vehicle']
function way(tags, refs) {
  const closed = refs[0] === refs.at(-1), square = tags.place === 'square' || tags.highway === 'pedestrian' && (tags.area === 'yes' || closed)
  const kind = tags.railway === 'tram' ? 'tracks' : tags.public_transport === 'platform' || tags.railway === 'platform' ? 'platforms' : tags.amenity === 'shelter' ? 'shelters' : square && closed ? 'squares'
    : /^(hedge|wall|fence|retaining_wall)$/.test(tags.barrier ?? '') ? 'barriers' : tags.highway && !/^(footway|path|steps|cycleway|track|corridor|proposed|construction|platform)$/.test(tags.highway) ? 'ways' : undefined
  const points = kind ? refs.map((id) => places.get(id)).filter(Boolean) : []
  // Where a house stands over the way.
  if (tags.tunnel === 'building_passage' && tags.covered !== 'arcade' && (tags.highway || tags.railway === 'tram')) {
    const line = refs.map((id) => places.get(id)).filter(Boolean)
    if (line.length > 1) found.passages.push({ points: line, kind: tags.railway ? 'tram' : /^(footway|path|steps|cycleway|pedestrian|corridor)$/.test(tags.highway) ? 'foot' : 'road', width: Number(tags.width) || 0, lanes: Number(tags.lanes) || 0, high: Number(tags.maxheight) || 0 })
  }
  if (!points.length) return
  if (kind === 'shelters') found.shelters.push([0, 1].map((k) => points.reduce((sum, p) => sum + p[k], 0) / points.length))
  else found[kind].push({ points, tags: Object.fromEntries(KEPT.filter((key) => tags[key]).map((key) => [key, tags[key]])) })
}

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
        if (!inside(place)) return
        places.set(id, place)
        node(own, place)
      })
    } else if (kind === 3) {
      const keys = packed(one(item, 2)), values = packed(one(item, 3))
      way(Object.fromEntries(keys.map((key, i) => [words[key], words[values[i]]])), deltas(packed(one(item, 8), true)))
    }
  }
}
writeFileSync(out, JSON.stringify(found))
console.log(`${places.size} points lus ;`, JSON.stringify(Object.fromEntries(Object.entries(found).map(([name, list]) => [name, list.length]))))
