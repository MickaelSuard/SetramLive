// Downloads what surrounds the lines from IGN BD TOPO (Licence Ouverte 2.0) for the driver's view:
//   npm run build && node scripts/fetch-ign.mjs dist <work>
// then pack it with buildings.mjs and streets.mjs. Answers are kept in <work>/wfs: run it again to fetch only what is missing.
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const [build, work] = process.argv.slice(2).map((path) => resolve(path))
const KY = 111_320, KX = KY * Math.cos(48 * Math.PI / 180), NEAR = 90
const LAYERS = [
  { name: 'proches', type: 'batiment', cell: .005, prefix: '', keep: (p) => p.etat_de_l_objet === 'En service',
    fields: 'cleabs,usage_1,etat_de_l_objet,date_d_apparition,nombre_d_etages,materiaux_des_murs,materiaux_de_la_toiture,hauteur,altitude_minimale_toit,altitude_maximale_toit,geometrie' },
  { name: 'routes', type: 'troncon_de_route', cell: .02, prefix: 'route_', keep: (p) => p.etat_de_l_objet === 'En service',
    fields: 'cleabs,nature,importance,etat_de_l_objet,largeur_de_chaussee,nombre_de_voies,sens_de_circulation,position_par_rapport_au_sol,urbain,geometrie' },
  { name: 'vegetation', type: 'zone_de_vegetation', cell: .02, prefix: 'vegetation_', keep: () => true, fields: 'cleabs,nature,geometrie' },
  { name: 'eau', type: 'surface_hydrographique', cell: .02, prefix: 'eau_', keep: () => true, fields: 'cleabs,nature,geometrie' },
]
mkdirSync(`${work}/wfs`, { recursive: true })

// The app's own worker knows how to read the timetable archive.
const ready = new Promise((done) => { globalThis.postMessage = (message) => message.type === 'static-network-ready' && done(message.data) })
await import(pathToFileURL(`${build}/assets/${readdirSync(`${build}/assets`).find((name) => name.startsWith('gtfsWorker'))}`).href)
globalThis.onmessage({ data: { type: 'load-static-network' } })
const network = await ready, traces = network.shapes.map(({ points }) => ({ p: points.map(({ lat, lng }) => [lat, lng]) }))
writeFileSync(`${work}/traces.json`, JSON.stringify(traces))
// Which way the trams go at each of their stops, in radians from the north: it tells the two tracks apart.
const headings = new Map(), shapes = new Map(network.shapes.map((shape) => [shape.id, shape.points]))
for (const [trip, list] of Object.entries(network.tripStopsByTripId)) {
  const line = shapes.get(network.tripShapeIds[trip])
  if (line) for (const { stopId } of list) {
    const stop = network.stopsById[stopId]
    if (!stop?.transportTypes.includes('Tram') || headings.has(stopId)) continue
    let least = Infinity
    for (let k = 1; k < line.length; k++) {
      const [a, b] = [line[k - 1], line[k]], ex = (b.lng - a.lng) * KX, ey = (b.lat - a.lat) * KY, l = Math.hypot(ex, ey)
      if (l < .2) continue
      const px = (stop.lng - a.lng) * KX, py = (stop.lat - a.lat) * KY, t = Math.max(0, Math.min(1, (px * ex + py * ey) / l ** 2)), off = Math.hypot(px - ex * t, py - ey * t)
      if (off < least) { least = off; headings.set(stopId, Number(Math.atan2(ex, ey).toFixed(3))) }
    }
  }
}
writeFileSync(`${work}/stops.json`, JSON.stringify(network.stops.map(({ id, name, lat, lng, transportTypes, locationType }) => ({ id, name, lat, lng, transportTypes, locationType, heading: headings.get(id) }))))

const points = new Map(), place = (lat, lng) => `${Math.floor(lat / .001)}:${Math.floor(lng / .0015)}`, wanted = LAYERS.map(() => new Set())
for (const { p } of traces) for (let i = 1; i < p.length; i++) {
  const [[a, b], [c, d]] = [p[i - 1], p[i]], steps = Math.max(1, Math.floor(Math.hypot((c - a) * KY, (d - b) * KX) / 20))
  for (let k = 0; k <= steps; k++) {
    const lat = a + (c - a) * k / steps, lng = b + (d - b) * k / steps, key = place(lat, lng)
    if (!points.has(key)) points.set(key, new Map())
    points.get(key).set(`${lat.toFixed(4)}:${lng.toFixed(4)}`, [lat, lng])
    for (const y of [-NEAR, NEAR]) for (const x of [-NEAR, NEAR]) LAYERS.forEach(({ cell }, n) => wanted[n].add(`${Math.floor((lat + y / KY) / cell)}_${Math.floor((lng + x / KX) / cell)}`))
  }
}

async function load({ type, fields, cell, prefix }, key) {
  const file = `${work}/wfs/${prefix}${key}.json`
  if (existsSync(file)) return JSON.parse(readFileSync(file, 'utf8'))
  const [i, j] = key.split('_').map(Number), found = []
  for (let start = 0; ; start += 5000) {
    const query = new URLSearchParams({ SERVICE: 'WFS', VERSION: '2.0.0', REQUEST: 'GetFeature', TYPENAMES: `BDTOPO_V3:${type}`, OUTPUTFORMAT: 'application/json', SRSNAME: 'EPSG:4326', COUNT: '5000', STARTINDEX: String(start),
      PROPERTYNAME: fields, BBOX: `${i * cell},${j * cell},${(i + 1) * cell},${(j + 1) * cell},urn:ogc:def:crs:EPSG::4326` })
    let features
    for (let attempt = 0; !features; attempt++) {
      const response = await fetch(`https://data.geopf.fr/wfs/ows?${query}`, { signal: AbortSignal.timeout(60_000) }).catch(() => undefined)
      if (response?.ok) features = (await response.json()).features
      else if (attempt === 6) throw new Error(`${type} ${key} : ${response?.status ?? 'pas de réponse'}`)
      else await new Promise((done) => setTimeout(done, 2000 * 2 ** attempt))
    }
    found.push(...features)
    if (features.length < 5000) break
  }
  writeFileSync(file, JSON.stringify(found))
  return found
}

const close = (lat, lng) => [-1, 0, 1].some((y) => [-1, 0, 1].some((x) =>
  [...points.get(`${Math.floor(lat / .001) + y}:${Math.floor(lng / .0015) + x}`)?.values() ?? []].some(([a, b]) => Math.hypot((a - lat) * KY, (b - lng) * KX) < NEAR)))
/** Long sides without a corner nearby still pass by the line. */
const near = (coordinates) => typeof coordinates[0]?.[0] === 'number'
  ? coordinates.some(([lng, lat], i) => { const [x, y] = coordinates[i + 1] ?? [lng, lat], steps = Math.min(200, Math.ceil(Math.hypot((x - lng) * KX, (y - lat) * KY) / 60)) || 1; return Array.from({ length: steps }, (_, k) => k / steps).some((t) => close(lat + (y - lat) * t, lng + (x - lng) * t)) })
  : coordinates.some(near)
for (const [n, layer] of LAYERS.entries()) {
  const found = new Map(), queue = [...wanted[n]]
  let downloaded = 0
  await Promise.all(Array.from({ length: 4 }, async () => { for (let key = queue.pop(); key; key = queue.pop()) { if (!existsSync(`${work}/wfs/${layer.prefix}${key}.json`)) downloaded++; for (const feature of await load(layer, key)) found.set(feature.properties.cleabs, feature) } }))
  const kept = [...found.values()].filter(({ geometry, properties }) => geometry && layer.keep(properties) && near(geometry.coordinates))
  writeFileSync(`${work}/${layer.name}.json`, JSON.stringify(kept))
  console.log(`${layer.type} : ${wanted[n].size} cellules dont ${downloaded} téléchargées, ${found.size} lus, ${kept.length} gardés`)
}
process.exit()
