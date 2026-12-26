import type { ServiceCalendar, StaticNetwork, TripStop } from '../types/transit'
import { alignLiveStops } from './livePassages.ts'
import type { LiveTrip } from './livePassages'

/** `planned` is the published time, given next to a prediction. */
export type StopTime = { dueAt: number; live: boolean; skipped?: boolean; planned?: number }
export type Passage = { tripId: string; routeId: string; headsign?: string; dueAt: number; live: boolean; canceled?: boolean; planned?: number }
type ServiceDay = { date: string; weekday: number; start: number }
type Timetabled = Pick<StaticNetwork, 'tripsById' | 'tripStopsByTripId' | 'timetable'> & Partial<Pick<StaticNetwork, 'stopsById'>>

const DAY = 86_400
const paris = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Paris', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' })

function parisParts(epoch: number) {
  const parts = Object.fromEntries(paris.formatToParts(epoch * 1000).map(({ type, value }) => [type, Number(value)]))
  return { year: parts.year, month: parts.month, day: parts.day, seconds: parts.hour * 3600 + parts.minute * 60 + parts.second }
}

const knownDays = new Map<string, ServiceDay>()

/** GTFS counts from "noon minus 12 h", which is not midnight on the two days the clocks change. */
export function serviceDay(now: number, shift = 0): ServiceDay {
  // The answer only changes at midnight, and every row of the list asks for it.
  const key = `${Math.floor(now / 900)}:${shift}`
  let day = knownDays.get(key)
  if (!day) {
    if (knownDays.size > 200) knownDays.clear()
    day = computeServiceDay(now, shift)
    knownDays.set(key, day)
  }
  return day
}

function computeServiceDay(now: number, shift: number): ServiceDay {
  const { year, month, day } = parisParts(now)
  const noonUtc = Date.UTC(year, month - 1, day + shift, 12) / 1000
  const noon = noonUtc - (parisParts(noonUtc).seconds - DAY / 2)
  const calendar = new Date(noonUtc * 1000)
  return { date: calendar.toISOString().slice(0, 10).replaceAll('-', ''), weekday: calendar.getUTCDay(), start: noon - DAY / 2 }
}

export function runsOn(service: ServiceCalendar | undefined, { date, weekday }: ServiceDay) {
  const exception = service?.exceptions[date]
  if (!service || exception === 2) return false
  return exception === 1 || (date >= service.startDate && date <= service.endDate && Boolean(service.weekdays[weekday]))
}

/** Planned and predicted time of every stop of a trip under way, aligned with its stop list. */
export function tripStopTimes(network: Timetabled, tripId: string, now: number, live?: LiveTrip): Array<StopTime | undefined> {
  const pattern = network.tripStopsByTripId[tripId] ?? []
  const trip = network.tripsById[tripId]
  const predicted = live ? alignLiveStops(pattern, live.stops) : []
  const timesAt = trip?.timesAt
  let start: number | undefined
  if (timesAt !== undefined && pattern.length) {
    // After midnight the trip under way usually belongs to yesterday's service.
    const span = (day: ServiceDay) => {
      const first = day.start + network.timetable.times[timesAt], last = day.start + network.timetable.times[timesAt + pattern.length - 1]
      return Math.max(0, first - now, now - last)
    }
    const days = [0, -1, 1].map((shift) => serviceDay(now, shift))
    const running = days.filter((day) => runsOn(network.timetable.services[trip.serviceId ?? ''], day))
    start = (running.length ? running : days).reduce((best, day) => span(day) < span(best) ? day : best).start
  }
  return pattern.map((_, i) => {
    const stop = predicted[i]
    if (stop?.skipped) return { dueAt: stop.dueAt ?? 0, live: true, skipped: true }
    const seconds = timesAt === undefined ? -1 : network.timetable.times[timesAt + i]
    const planned = start !== undefined && seconds >= 0 ? start + seconds : undefined
    if (stop?.dueAt) return { dueAt: stop.dueAt, live: true, ...(planned === undefined ? {} : { planned }) }
    return planned === undefined ? undefined : { dueAt: planned, live: false }
  })
}

const tripsByPattern = new WeakMap<object, Map<TripStop[], string[]>>()
function patterns(network: Timetabled) {
  let index = tripsByPattern.get(network.tripStopsByTripId)
  if (!index) {
    index = new Map()
    for (const [tripId, stops] of Object.entries(network.tripStopsByTripId)) {
      const trips = index.get(stops)
      if (trips) trips.push(tripId)
      else index.set(stops, [tripId])
    }
    tripsByPattern.set(network.tripStopsByTripId, index)
  }
  return index
}

/** Next departures from a stop or station: predictions where the feed has them, the timetable otherwise. */
export function stopPassages(network: Timetabled, stopId: string, now: number, live: ReadonlyMap<string, LiveTrip>, horizon = 1.5 * DAY): Passage[] {
  const days = Array.from({ length: Math.ceil(horizon / DAY) + 2 }, (_, i) => serviceDay(now, i - 1))
  const passages: Passage[] = []
  for (const [stops, tripIds] of patterns(network)) {
    // The last stop only lets passengers off.
    const calls = stops.flatMap((stop, i) => i < stops.length - 1 && (stop.stopId === stopId || stop.stationId === stopId) ? [i] : [])
    if (!calls.length) continue
    for (const tripId of tripIds) {
      const trip = network.tripsById[tripId]
      if (!trip?.routeId || trip.timesAt === undefined) continue
      const service = network.timetable.services[trip.serviceId ?? '']
      const update = live.get(tripId)
      const predicted = update ? alignLiveStops(stops, update.stops) : undefined
      for (const i of calls) {
        const seconds = network.timetable.times[trip.timesAt + i]
        if (seconds < 0) continue
        const planned = days.filter((day) => runsOn(service, day)).map((day) => day.start + seconds)
        // A prediction belongs to the run closest to it; the same trip also runs on other days.
        const stop = predicted?.[i]
        const matched = update && planned.length ? planned.reduce((a, b) => Math.abs(b - (stop?.dueAt ?? now)) < Math.abs(a - (stop?.dueAt ?? now)) ? b : a) : undefined
        for (const due of planned) {
          const isLive = due === matched
          if (isLive && stop?.skipped) continue
          const dueAt = isLive && stop?.dueAt ? stop.dueAt : due
          if (dueAt < now - 20 || dueAt > now + horizon) continue
          passages.push({ tripId, routeId: trip.routeId, headsign: stops[i].headsign, dueAt, live: Boolean(isLive && stop?.dueAt),
            ...(isLive && stop?.dueAt ? { planned: due } : {}),
            ...(isLive && update?.canceled ? { canceled: true } : {}) })
        }
      }
    }
  }
  // Extra trips exist in the feed only.
  for (const update of live.values()) {
    if (network.tripsById[update.tripId] || update.canceled || !update.routeId) continue
    update.stops.forEach((stop, i) => {
      if (i === update.stops.length - 1 || stop.skipped || !stop.dueAt || stop.dueAt < now - 20) return
      if (stop.stopId === stopId || network.stopsById?.[stop.stopId]?.parentStation === stopId) passages.push({ tripId: update.tripId, routeId: update.routeId!, dueAt: stop.dueAt, live: true })
    })
  }
  return passages.sort((a, b) => a.dueAt - b.dueAt)
}

/** What to show at a stop: the coming hours, or the day its lines run again. */
export function nextPassages(network: Timetabled, stopId: string, now: number, live: ReadonlyMap<string, LiveTrip>): PassageGroup[] {
  const all = groupPassages(stopPassages(network, stopId, now, live))
  // At night, or on a line that has stopped for the day, the next departures may be tomorrow's.
  const soon = all.filter(({ passages }) => passages[0].dueAt < now + 3 * 3600)
  if (soon.length) return soon
  // School and suburban lines can pause for whole holidays: name the day they resume.
  return (all.length ? all : groupPassages(stopPassages(network, stopId, now, live, 21 * DAY))).slice(0, 6)
}

export type PassageGroup = { key: string; routeId: string; headsign?: string; passages: Passage[] }

/** One row per line and destination, soonest first. */
export function groupPassages(passages: readonly Passage[], perGroup = 3): PassageGroup[] {
  const groups = new Map<string, PassageGroup>()
  for (const passage of passages) {
    const key = `${passage.routeId}|${passage.headsign ?? ''}`
    const group = groups.get(key) ?? { key, routeId: passage.routeId, headsign: passage.headsign, passages: [] }
    if (group.passages.length < perGroup) group.passages.push(passage)
    groups.set(key, group)
  }
  return [...groups.values()]
}
