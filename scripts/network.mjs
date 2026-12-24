// Packs the published timetable for a first visit: node scripts/network.mjs public/reseau.bin
// Run it before each release. Until then visitors get the previous one, soon replaced by the published archive.
import { writeFileSync } from 'node:fs'
import { runnerImport } from 'vite'
import { STATIC_GTFS_URL } from '../src/constants/endpoints.ts'

const load = async (path) => (await runnerImport(new URL(path, import.meta.url).pathname, { configFile: false, logLevel: 'error' })).module
const { fingerprint, readNetwork } = await load('../src/services/gtfs.ts'), { packNetwork } = await load('../src/utils/networkPack.ts')
const response = await fetch(STATIC_GTFS_URL)
if (!response.ok) throw new Error(`GTFS ${response.status}`)
const archive = new Uint8Array(await response.arrayBuffer()), network = readNetwork(archive), packed = packNetwork(network, await fingerprint(archive))
writeFileSync(process.argv[2], packed)
console.log(`${Object.keys(network.tripsById).length} courses, ${Math.round(packed.length / 1000)} Ko au lieu de ${Math.round(archive.length / 1000)}`)
