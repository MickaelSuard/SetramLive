import type { StaticNetwork, TripStop } from '../types/transit'
import { runsOn, serviceDay } from './timetable.ts'

export type LineStop = { stop: TripStop; first?: number; last?: number }
/** One way to ride a line: a destination, and where it starts from when several places share that destination. */
export type LineCourse = { key: string; headsign?: string; from?: string; stops: LineStop[]; count: number; first: number; last: number; /** Usual minutes between two departures in daytime. */ every?: number; /** Departures that follow another route. */ others: number }
export type LineDay = { noon: number; shift: number; courses: LineCourse[] }
type Timetabled = Pick<StaticNetwork, 'tripsById' | 'tripStopsByTripId' | 'timetable'>
type Run = { stops: TripStop[]; times: number[] }

const HOUR = 3600
/** A second route is worth its own tab when it takes a good share of the departures. */
const SHARE = .25

/** First and last departures of a line, on the first day that still has some: tonight's service after midnight, or the day it resumes. */
export function lineDay(network: Timetabled, routeId: string, now: number, ahead = 21): LineDay | undefined {
  const trips = Object.values(network.tripsById).filter((trip) => trip.routeId === routeId && trip.timesAt !== undefined && network.tripStopsByTripId[trip.id]?.length > 1)
  for (let shift = -1; shift <= ahead; shift++) {
    const day = serviceDay(now, shift), ways = new Map<string, { headsign?: string; runs: Run[] }>()
    for (const { id, serviceId, timesAt, headsign, directionId } of trips) {
      if (!runsOn(network.timetable.services[serviceId ?? ''], day)) continue
      const stops = network.tripStopsByTripId[id], key = `${directionId ?? ''}|${headsign ?? ''}`, way = ways.get(key) ?? { headsign, runs: [] }
      way.runs.push({ stops, times: Array.from(network.timetable.times.subarray(timesAt, timesAt! + stops.length), (time) => time < 0 ? NaN : day.start + time) })
      ways.set(key, way)
    }
    const courses = [...ways].flatMap(([key, way]) => split(key, way.headsign, way.runs))
    if (courses.some(({ last }) => last >= now)) return { noon: day.start + 12 * HOUR, shift, courses: courses.sort((a, b) => b.count - a.count || a.key.localeCompare(b.key)) }
  }
  return undefined
}

function split(key: string, headsign: string | undefined, runs: Run[]): LineCourse[] {
  const routes = new Map<string, Run[]>()
  for (const run of runs) { const path = run.stops.map(({ stopId }) => stopId).join(); routes.set(path, [...routes.get(path) ?? [], run]) }
  const [main, ...rest] = [...routes.values()].sort((a, b) => b.length - a.length || b[0].stops.length - a[0].stops.length)
  const apart = rest.filter((other) => other.length >= runs.length * SHARE && other[0].stops[0].stationId !== main[0].stops[0].stationId)
  const joined = rest.filter((other) => !apart.includes(other))
  return [[main, ...joined], ...apart.map((other) => [other])].flatMap((group, i) => {
    const all = group.flat(), course = describe(`${key}|${i}`, headsign, group[0][0].stops, all, all.length - group[0].length)
    return course ? [{ ...course, ...(apart.length ? { from: group[0][0].stops[0].name } : {}) }] : []
  })
}

function describe(key: string, headsign: string | undefined, stops: TripStop[], runs: Run[], others: number): LineCourse | undefined {
  const leaves = runs.map(({ times }) => times[0]).filter(Number.isFinite).sort((a, b) => a - b)
  if (!leaves.length) return undefined
  // The last stop only lets passengers off.
  const listed = stops.map((stop, i): LineStop => {
    if (i === stops.length - 1) return { stop }
    const times = runs.flatMap((run) => run.stops.flatMap(({ stationId }, k) => stationId === stop.stationId && k < run.stops.length - 1 && Number.isFinite(run.times[k]) ? [run.times[k]] : []))
    return times.length ? { stop, first: Math.min(...times), last: Math.max(...times) } : { stop }
  })
  const midnight = serviceDay(leaves[0]).start, day = leaves.filter((time) => time >= midnight + 9 * HOUR && time <= midnight + 17 * HOUR)
  const gaps = day.slice(1).map((time, i) => time - day[i]).sort((a, b) => a - b)
  return { key, headsign, stops: listed, count: leaves.length, first: leaves[0], last: leaves.at(-1)!, others, ...(gaps.length >= 5 ? { every: Math.round(gaps[Math.floor(gaps.length / 2)] / 60) } : {}) }
}
