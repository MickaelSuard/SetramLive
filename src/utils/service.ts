import type { StaticNetwork, TripInfo, Vehicle } from '../types/transit'
import type { LiveTrip } from './livePassages'
import { minutesLate } from './punctuality.ts'
import { runsOn, serviceDay, tripStopTimes } from './timetable.ts'

/** A line that does not run as it should. `late`: minutes, for the worst of its vehicles. */
export type Trouble = { routeId: string; running: number; late: number; /** Departures that should be on their way and that nobody has heard of. */ silent: number; expected: number; /** The vehicle that has been standing for longest. */ held?: Held; /** Nothing gets past this place any more. */ wall?: { name: string; since: number } }
/** Standing far longer than a stop or a red light takes. `minutes` since it left the stop before `name`. */
export type Held = { tripId: string; stationId: string; name: string; minutes: number }
export type Service = { live: ReadonlyMap<string, LiveTrip>; troubles: ReadonlyMap<string, Trouble>; /** By trip. */ held: ReadonlyMap<string, Held>; /** Watched for long enough to say that nothing is wrong. */ settled: boolean }
type Under = Pick<Vehicle, 'tripId' | 'routeId' | 'timestamp' | 'stopId'>
type Planned = { trip: TripInfo & { routeId: string }; start: number; end: number }

/** Seconds after its planned departure before a trip nobody has heard of is given up. */
export const SILENT_S = 240
const FRESH_S = 180
/** Two departures told for the same minute are the same vehicle, promised twice. */
const SAME_S = 90
/** Minutes. */
export const VERY_LATE = 15

const plans = new WeakMap<object, Map<string, Planned[]>>()
/** Trips of the service days around `now`, with their hours. */
function planned(network: StaticNetwork, now: number): Planned[] {
  const days = [serviceDay(now, -1), serviceDay(now)], key = days[1].date
  let known = plans.get(network.tripsById)
  if (!known) plans.set(network.tripsById, known = new Map())
  let list = known.get(key)
  if (!list) {
    list = []
    const { times, services } = network.timetable
    for (const trip of Object.values(network.tripsById)) {
      const count = network.tripStopsByTripId[trip.id]?.length ?? 0
      if (!trip.routeId || trip.timesAt === undefined || count < 2) continue
      for (const day of days) if (runsOn(services[trip.serviceId ?? ''], day)) list.push({ trip: trip as Planned['trip'], start: day.start + times[trip.timesAt], end: day.start + times[trip.timesAt + count - 1] })
    }
    known.clear()
    known.set(key, list)
  }
  return list
}

/** What was seen since the page is open. */
export type Memory = {
  /** First time a departure was heard of, to tell the one that is put off for ever. */
  told: Map<string, { since: number; at: number }>
  /** Trips whose vehicle was seen: one that ends early has run all the same. */
  ran: Map<string, number>
  /** Lines with a sign of trouble; `calm` since when there is none left, however small. */
  suspects: Map<string, { since: number; last: number; calm?: number }>
  /** Where trams were held, and the furthest back each trip was seen, to know when one gets through again. */
  walls: Map<string, { name: string; since: number; last: number }>
  behind: Map<string, number>
  opened?: number
  /** Last answer, given again when nothing has changed. */
  last?: { live: ReadonlyMap<string, LiveTrip>; key: string; service: Service }
}
export const newMemory = (): Memory => ({ told: new Map(), ran: new Map(), suspects: new Map(), walls: new Map(), behind: new Map() })
const WATCHED_S = 100
/** Minutes: later than this without a vehicle, no need to watch it slide. */
const HOPELESS = 45
/** One odd answer of the feed is no trouble. Blocked trams go through quiet minutes: it is over once nothing at all has been wrong for a while. Buses go around. */
const CONFIRMED_S = 40, OVER_S = 600, BUS_OVER_S = 60
/** Told to have left this long ago, though no vehicle has ever been on it. Never seen on an ordinary day. */
const GHOST_S = 300
/** The feed forgets a vehicle now and then, for an answer or two: just opened, that looks like one that does not exist. Until then only what is seen counts, not what is missing. */
const SETTLED_S = 60
/** Vehicles may end their trip this much early. */
const EARLY_S = 360
/** Seconds beyond the usual between two stops. On an ordinary day a tram never stands for the longer one. */
const HELD_S = 360, STUCK_S = 600
/** After its last sign, a blocked place is forgotten. */
const WALL_S = 1_800

/**
 * What really runs. While a line is blocked the feed goes on promising departures with no vehicle, put off minute after minute,
 * and says nothing of those that do not take place. They are marked `silent`, so that nobody waits for them.
 * `followed`: lines whose vehicles report where they are; nothing can be told of the others.
 */
export function readService(network: StaticNetwork, live: ReadonlyMap<string, LiveTrip>, vehicles: readonly Under[], now: number, followed: (routeId: string) => boolean, memory: Memory = newMemory()): Service {
  const seen = new Map(vehicles.flatMap(({ tripId, routeId, timestamp }) => tripId && now - (timestamp ?? 0) < FRESH_S ? [[tripId, network.tripsById[tripId]?.routeId ?? routeId] as const] : []))
  // Without news of anyone, the feed is at fault, not the lines.
  if (!live.size || !seen.size) return { live, troubles: new Map(), held: new Map(), settled: false }
  memory.opened ??= now
  const settled = now - memory.opened >= SETTLED_S + CONFIRMED_S
  for (const id of seen.keys()) memory.ran.set(id, now)
  for (const [id, at] of memory.ran) if (now - at > 3 * 3600) { memory.ran.delete(id); memory.behind.delete(id) }
  const marked = new Map<string, LiveTrip>(), lines = new Map<string, Trouble & { put: number; veryLate: number; ghosts: number }>()
  const line = (routeId: string) => { let one = lines.get(routeId); if (!one) lines.set(routeId, one = { routeId, running: 0, late: 0, silent: 0, expected: 0, put: 0, veryLate: 0, ghosts: 0 }); return one }

  const told: Array<{ id: string; way: string; start: number; end: number; late: number; putOff: boolean }> = [], silence = (id: string) => { marked.set(id, { ...live.get(id)!, silent: true }) }
  const held = new Map<string, Held>(), places = new Map<string, number>(), stuck = new Set<string>()
  for (const [id, update] of live) {
    const trip = network.tripsById[id]
    if (!trip?.routeId || update.canceled || !followed(trip.routeId)) continue
    const times = tripStopTimes(network, id, now, update), next = times.find((time) => time?.live && !time.skipped && time.dueAt >= now), end = times.findLast((time) => time?.live && !time.skipped)?.dueAt, start = times.find((time) => time && !time.skipped)?.dueAt
    if (!next || !end || !start) continue
    const late = minutesLate(next) ?? 0, state = line(trip.routeId), way = `${trip.routeId}|${trip.directionId ?? ''}|${trip.headsign ?? ''}`
    if (seen.has(id)) { memory.told.delete(id); state.late = Math.max(state.late, late); if (late >= VERY_LATE) state.veryLate++; told.push({ id, way, start, end, late: -Infinity, putOff: false }); continue }
    let first = memory.told.get(id)
    if (!first || now - first.since > 1_800) memory.told.set(id, first = { since: now, at: end })
    const watched = now - first.since, sliding = watched >= WATCHED_S && end - first.at > watched * .6, putOff = late >= HOPELESS || late >= VERY_LATE && sliding
    if (putOff) state.put++
    if (!memory.ran.has(id) && start + GHOST_S < now && end - now > EARLY_S) state.ghosts++
    told.push({ id, way, start, end, late, putOff })
  }
  for (const { tripId = '', stopId } of vehicles) {
    const routeId = seen.get(tripId), update = live.get(tripId), pattern = network.tripStopsByTripId[tripId]
    if (!routeId || !update || !pattern || !followed(routeId)) continue
    const times = tripStopTimes(network, tripId, now, update), at = pattern.findIndex((stop, k) => stop.stopId === stopId && (times[k]?.dueAt ?? 0) > now - 90)
    if (at < 0) continue
    places.set(tripId, at)
    memory.behind.set(tripId, Math.min(at, memory.behind.get(tripId) ?? Infinity))
    const before = times[at - 1], here = times[at]
    // Waiting at the first stop is no trouble.
    if (!before?.live || before.skipped || before.dueAt > now) continue
    const over = now - before.dueAt - (here?.planned !== undefined && before.planned !== undefined ? here.planned - before.planned : 90)
    if (over < HELD_S) continue
    held.set(tripId, { tripId, stationId: pattern[at].stationId, name: pattern[at].name, minutes: Math.floor((now - before.dueAt) / 60) })
    if (over >= STUCK_S && network.routesById[routeId]?.type === 'Tram') stuck.add(routeId)
  }
  for (const id of memory.told.keys()) if (!live.has(id)) memory.told.delete(id)
  for (const routeId of seen.values()) if (routeId && followed(routeId)) line(routeId).running++
  const due = planned(network, now).filter(({ trip, start, end }) => start + SILENT_S < now && end > now && followed(trip.routeId) && !live.get(trip.id)?.canceled)
  for (const { trip, end } of due) {
    const state = line(trip.routeId)
    state.expected++
    if (seen.has(trip.id) || live.has(trip.id) || memory.ran.has(trip.id)) continue
    if (end - now > EARLY_S) state.silent++
    marked.set(trip.id, { tripId: trip.id, routeId: trip.routeId, canceled: false, stops: [], silent: true })
  }

  const troubles = new Map<string, Trouble>()
  for (const [routeId, { put, veryLate, ghosts, ...state }] of lines) {
    const longest = [...held.values()].filter(({ tripId }) => seen.get(tripId) === routeId).sort((a, b) => b.minutes - a.minutes)[0]
    if (longest) state.held = longest
    const watched = now - memory.opened >= SETTLED_S, gone = watched ? ghosts : 0, missing = watched ? state.silent + ghosts : 0, few = state.running * 2 < state.expected || state.expected > 2 && state.running * 2 === state.expected
    const odd = stuck.has(routeId) || veryLate >= 2 || put >= 2 || gone >= 2 || (veryLate || put || longest || gone && few) && missing || longest && put || watched && state.silent >= 3 && state.silent * 2 > state.expected
    const known = memory.suspects.get(routeId), quiet = !odd && !missing && !few && !longest && !veryLate && !put
    if (!odd && !known) continue
    const suspect = { since: known?.since ?? now, last: odd ? now : known!.last, ...(quiet ? { calm: known?.calm ?? now } : {}) }
    // Just opened: there is no waiting for a second look at a line that may have been blocked for an hour.
    const confirmed = suspect.last - suspect.since >= CONFIRMED_S || suspect.since === memory.opened, over = !odd && (!confirmed || (network.routesById[routeId]?.type === 'Tram' ? suspect.calm !== undefined && now - suspect.calm >= OVER_S : now - suspect.last > BUS_OVER_S))
    if (over) memory.suspects.delete(routeId)
    else { memory.suspects.set(routeId, suspect); if (confirmed) troubles.set(routeId, state) }
  }
  // The last vehicle is in: the line is not blocked, it is asleep.
  for (const routeId of memory.suspects.keys()) if (!lines.has(routeId)) memory.suspects.delete(routeId)

  // On those lines only: on any other day a departure may well be told for a minute already gone while its vehicle ends the trip before.
  const kept = new Map<string, number[]>()
  for (const { id, way, start, end, putOff } of told.sort((a, b) => a.late - b.late)) {
    if (!troubles.has(network.tripsById[id].routeId!)) continue
    const others = kept.get(way) ?? []
    kept.set(way, others)
    // Put off for ever, gone without a vehicle, or the same one promised twice for the same minute.
    if (!seen.has(id) && (putOff || start + SILENT_S < now || others.some((at) => Math.abs(at - end) <= SAME_S))) silence(id)
    else others.push(end)
  }
  for (const { trip } of due) if (live.has(trip.id) && marked.has(trip.id)) troubles.get(trip.routeId)!.silent++

  // Trams cannot overtake: where one is held, none gets by until one is seen beyond.
  const tram = (routeId?: string) => routeId !== undefined && network.routesById[routeId]?.type === 'Tram'
  for (const { tripId, stationId, name } of held.values()) if (tram(seen.get(tripId)) && troubles.has(seen.get(tripId)!)) memory.walls.set(stationId, { name, since: memory.walls.get(stationId)?.since ?? now, last: now })
  for (const [stationId, { last }] of memory.walls) {
    const through = [...places].some(([id, at]) => { const wall = network.tripStopsByTripId[id].findIndex((stop) => stop.stationId === stationId); return tram(seen.get(id)) && wall >= 0 && memory.behind.get(id)! <= wall && at > wall })
    if (through || now - last > WALL_S) memory.walls.delete(stationId)
  }
  // While trams are blocked, not even the coming minutes of one that moves come true: four times in ten at best. Buses go around, and keep their word.
  for (const [id, update] of live) {
    const routeId = network.tripsById[id]?.routeId, at = places.get(id)
    if (!routeId || !troubles.has(routeId) || marked.has(id) || update.canceled) continue
    const from = tram(routeId) || at === undefined || !seen.has(id) ? 0 : held.has(id) ? at : -1
    if (from >= 0) marked.set(id, { ...update, doubtFrom: from })
  }
  for (const trouble of troubles.values()) if (tram(trouble.routeId)) {
    const wall = [...memory.walls].filter(([stationId]) => network.stopsById[stationId]?.routeIds?.includes(trouble.routeId)).sort(([, a], [, b]) => b.last - a.last)[0]?.[1]
    if (wall) trouble.wall = { name: wall.name, since: wall.since }
  }

  const key = JSON.stringify([settled, [...marked].map(([id, { silent, doubtFrom }]) => [id, silent, doubtFrom]), [...troubles.values()], [...held.values()]])
  if (memory.last?.live !== live || memory.last.key !== key) memory.last = { live, key, service: { live: marked.size ? new Map([...live, ...marked]) : live, troubles, held, settled } }
  return memory.last.service
}
