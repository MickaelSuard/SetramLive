// Downloads the buildings within 90 m of the lines from IGN BD TOPO (Licence Ouverte 2.0), then pack them with buildings.mjs:
//   npm run build && node scripts/fetch-buildings.mjs dist <work> && node scripts/buildings.mjs <work>/traces.json <work>/proches.json public/batiments
// Answers are kept in <work>/wfs: run it again to fetch only what is missing.
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const [build, work] = process.argv.slice(2).map((path) => resolve(path))
const KY = 111_320, KX = KY * Math.cos(48 * Math.PI / 180), CELL = .005, NEAR = 90
mkdirSync(`${work}/wfs`, { recursive: true })

// The app's own worker knows how to read the timetable archive.
const ready = new Promise((done) => { globalThis.postMessage = (message) => message.type === 'static-network-ready' && done(message.data) })
await import(pathToFileURL(`${build}/assets/${readdirSync(`${build}/assets`).find((name) => name.startsWith('gtfsWorker'))}`).href)
globalThis.onmessage({ data: { type: 'load-static-network' } })
const traces = (await ready).shapes.map(({ points }) => ({ p: points.map(({ lat, lng }) => [lat, lng]) }))
writeFileSync(`${work}/traces.json`, JSON.stringify(traces))

const cells = new Set(), points = new Map(), place = (lat, lng) => `${Math.floor(lat / .001)}:${Math.floor(lng / .0015)}`
for (const { p } of traces) for (let i = 1; i < p.length; i++) {
  const [[a, b], [c, d]] = [p[i - 1], p[i]], steps = Math.max(1, Math.floor(Math.hypot((c - a) * KY, (d - b) * KX) / 20))
  for (let k = 0; k <= steps; k++) {
    const lat = a + (c - a) * k / steps, lng = b + (d - b) * k / steps, key = place(lat, lng)
    if (!points.has(key)) points.set(key, new Map())
    points.get(key).set(`${lat.toFixed(4)}:${lng.toFixed(4)}`, [lat, lng])
    for (const y of [-NEAR, NEAR]) for (const x of [-NEAR, NEAR]) cells.add(`${Math.floor((lat + y / KY) / CELL)}_${Math.floor((lng + x / KX) / CELL)}`)
  }
}

async function cell(key) {
  const file = `${work}/wfs/${key}.json`
  if (existsSync(file)) return JSON.parse(readFileSync(file, 'utf8'))
  const [i, j] = key.split('_').map(Number), found = []
  for (let start = 0; ; start += 5000) {
    const query = new URLSearchParams({ SERVICE: 'WFS', VERSION: '2.0.0', REQUEST: 'GetFeature', TYPENAMES: 'BDTOPO_V3:batiment', OUTPUTFORMAT: 'application/json', SRSNAME: 'EPSG:4326', COUNT: '5000', STARTINDEX: String(start),
      PROPERTYNAME: 'cleabs,usage_1,etat_de_l_objet,date_d_apparition,nombre_d_etages,materiaux_des_murs,materiaux_de_la_toiture,hauteur,altitude_minimale_toit,altitude_maximale_toit,geometrie',
      BBOX: `${i * CELL},${j * CELL},${(i + 1) * CELL},${(j + 1) * CELL},urn:ogc:def:crs:EPSG::4326` })
    let features
    for (let attempt = 0; !features; attempt++) {
      const response = await fetch(`https://data.geopf.fr/wfs/ows?${query}`, { signal: AbortSignal.timeout(60_000) }).catch(() => undefined)
      if (response?.ok) features = (await response.json()).features
      else if (attempt === 6) throw new Error(`Cellule ${key} : ${response?.status ?? 'pas de réponse'}`)
      else await new Promise((done) => setTimeout(done, 2000 * 2 ** attempt))
    }
    found.push(...features)
    if (features.length < 5000) break
  }
  writeFileSync(file, JSON.stringify(found))
  return found
}

const buildings = new Map(), queue = [...cells]
let downloaded = 0
await Promise.all(Array.from({ length: 4 }, async () => { for (let key = queue.pop(); key; key = queue.pop()) { if (!existsSync(`${work}/wfs/${key}.json`)) downloaded++; for (const feature of await cell(key)) buildings.set(feature.properties.cleabs, feature) } }))
const near = ({ geometry }) => geometry.coordinates.some(([ring]) => ring.some(([lng, lat]) => [-1, 0, 1].some((y) => [-1, 0, 1].some((x) =>
  [...points.get(`${Math.floor(lat / .001) + y}:${Math.floor(lng / .0015) + x}`)?.values() ?? []].some(([a, b]) => Math.hypot((a - lat) * KY, (b - lng) * KX) < NEAR)))))
const kept = [...buildings.values()].filter((feature) => feature.geometry && feature.properties.etat_de_l_objet === 'En service' && near(feature))
writeFileSync(`${work}/proches.json`, JSON.stringify(kept))
console.log(`${cells.size} cellules dont ${downloaded} téléchargées, ${buildings.size} bâtiments lus, ${kept.length} gardés`)
process.exit()
