// How often each line is on time, from recorded traffic (one folder of raw GTFS-RT answers per recording):
//   node scripts/punctuality.mjs public/reseau.bin src/constants/punctuality.json <recording>...
import { createRequire } from 'node:module'
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { runnerImport } from 'vite'

const load = async (path) => (await runnerImport(new URL(path, import.meta.url).pathname, { configFile: false, logLevel: 'error' })).module
const { unpackNetwork } = await load('../src/utils/networkPack.ts'), { collectLiveTrips } = await load('../src/utils/livePassages.ts'), { serviceDay, tripStopTimes } = await load('../src/utils/timetable.ts'), { minutesLate, punctuality } = await load('../src/utils/punctuality.ts')
const { FeedMessage } = createRequire(import.meta.url)('gtfs-realtime-bindings').transit_realtime
const [networkFile, out, ...folders] = process.argv.slice(2), { network } = unpackNetwork(readFileSync(networkFile))
/** A prediction is as good as a fact when the vehicle is about to call. */
const CLOSE_S = 45, ENOUGH = 60
const calls = new Map(), days = new Set()
for (const folder of folders) for (const file of readdirSync(folder).filter((name) => name.endsWith('trip-update.pb')).sort()) {
  let feed
  try { feed = FeedMessage.toObject(FeedMessage.decode(readFileSync(`${folder}/${file}`)), { longs: Number }) } catch { continue }
  const now = feed.header?.timestamp
  if (!now) continue
  for (const live of collectLiveTrips(feed, now).values()) {
    const trip = network.tripsById[live.tripId]
    if (!trip?.routeId || live.canceled) continue
    const times = tripStopTimes(network, live.tripId, now, live), next = times.findIndex((time) => time?.live && !time.skipped && time.dueAt >= now)
    // Leaving the first stop early or late says little of the ride; the last one often keeps its planned time.
    if (next < 1 || times[next].dueAt > now + CLOSE_S) continue
    const late = minutesLate(times[next])
    if (late === undefined) continue
    const { date } = serviceDay(now - 4 * 3600)
    days.add(date)
    calls.set(`${date}|${live.tripId}|${next}`, { routeId: trip.routeId, late })
  }
}
const lines = {}
for (const { routeId, late } of calls.values()) { const line = lines[routeId] ??= { calls: 0, onTime: 0, early: 0, late: 0, all: [] }, state = punctuality(late); line.calls++; line[state]++; line.all.push(late) }
const kept = Object.fromEntries(Object.entries(lines).filter(([, { calls }]) => calls >= ENOUGH).map(([id, { calls, onTime, early, late, all }]) => [id, { calls, onTime, early, late, worst: all.sort((a, b) => a - b)[Math.floor(all.length * .9)] }]))
writeFileSync(out, `${JSON.stringify({ days: [...days].sort(), lines: kept }, null, 1)}\n`)
console.log(`${calls.size} passages, jours ${[...days].sort().join(' ')}, ${Object.keys(kept).length} lignes`)
for (const [id, one] of Object.entries(kept).sort(([, a], [, b]) => b.onTime / b.calls - a.onTime / a.calls)) console.log(network.routesById[id].shortName, one.calls, `${Math.round(one.onTime / one.calls * 100)} % à l'heure, avance ${Math.round(one.early / one.calls * 100)} %, retard ${Math.round(one.late / one.calls * 100)} %, 9 sur 10 sous ${one.worst} min`)
