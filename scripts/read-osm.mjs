// Streets, walls, crossings, shelters, tram tracks, platforms and masts from an OpenStreetMap extract (ODbL), for the driver's view:
//   curl -o sarthe.osm.pbf https://download.openstreetmap.fr/extracts/europe/france/pays_de_la_loire/sarthe-latest.osm.pbf
//   node scripts/read-osm.mjs sarthe.osm.pbf <work>/osm.json
import { writeFileSync } from 'node:fs'
import { readOsm } from './pbf.mjs'

const [source, out] = process.argv.slice(2), AREA = { south: 47.85, west: .02, north: 48.12, east: .36 }

const places = new Map(), found = { crossings: [], stops: [], shelters: [], masts: [], tracks: [], platforms: [], ways: [], squares: [], barriers: [], passages: [] }
const inside = ([lat, lng]) => lat > AREA.south && lat < AREA.north && lng > AREA.west && lng < AREA.east
function node(tags, at, id) {
  if (!inside(at)) return
  places.set(id, at)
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

readOsm(source, node, way)
writeFileSync(out, JSON.stringify(found))
console.log(`${places.size} points lus ;`, JSON.stringify(Object.fromEntries(Object.entries(found).map(([name, list]) => [name, list.length]))))
