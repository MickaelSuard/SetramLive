import type { LatLng, StaticNetwork, TripStop } from '../types/transit'
import type { Pace } from './pace.ts'
import { passesNear, placeOnRoute, routeLength } from './vehicle.ts'

/** A trip laid out along its route: where it calls, and how long it usually takes from place to place. */
export type Course = {
  points: readonly LatLng[]
  total: number
  /** `at`: metres from the start; `stay`: usual seconds spent there. */
  stops: Array<{ at: number; stay: number; index: number }>
  calls: readonly TripStop[]
  /** Seconds from the start to every `STEP` metres, stays left out. */
  runs: Float64Array
}

const STEP = 20, USUAL = 1 / 6.5
/** Around a stop, slowing down and leaving are part of the stay. */
export const AROUND_STOP = 30
export const STOP_PACE = 1 / 6
const DEFAULT_STAY = { tram: 18, bus: 8 }

/** Offsets of the stops, in order: a route may pass twice by the same place. */
export function layStops(points: readonly LatLng[], places: ReadonlyArray<LatLng | undefined>) {
  const choices = places.map((place) => place ? passesNear(points, place, 70) : [])
  // The cheapest way through, never going back.
  let paths: Array<{ cost: number; at: number; list: number[] }> = [{ cost: 0, at: -1, list: [] }]
  for (const list of choices) {
    const next = paths.map(({ cost, at, list: old }) => ({ cost: cost + 120, at, list: [...old, NaN] }))
    for (const { offset, distance } of list) {
      const best = paths.filter(({ at }) => at <= offset + 1).sort((a, b) => a.cost - b.cost)[0]
      if (best) next.push({ cost: best.cost + distance + offset / 1e5, at: offset, list: [...best.list, offset] })
    }
    paths = next.sort((a, b) => a.cost - b.cost).slice(0, 12)
  }
  return paths[0].list
}

export function layCourse(points: readonly LatLng[], tram: boolean, pace: Pace, network?: StaticNetwork, tripId?: string): Course {
  const calls = tripId ? network?.tripStopsByTripId[tripId] ?? [] : [], total = routeLength(points), count = Math.ceil(total / STEP)
  const offsets = calls.length ? layStops(points, calls.map(({ stopId }) => network!.stopsById[stopId])) : []
  const stops = offsets.flatMap((at, index) => Number.isNaN(at) ? [] : [{ at, stay: pace.stay(calls[index].stopId) ?? (tram ? DEFAULT_STAY.tram : DEFAULT_STAY.bus), index }])
  const from = tripId ? network?.tripsById[tripId]?.timesAt : undefined, times = network?.timetable.times
  const runs = new Float64Array(count + 1)
  let next = 0
  for (let k = 0; k < count; k++) {
    const middle = (k + .5) * STEP
    while (next < stops.length && stops[next].at < middle) next++
    let usual = USUAL
    // Where nobody was seen yet, the timetable tells how fast the street is.
    if (from !== undefined && times && next > 0 && next < stops.length) {
      const [a, b] = [stops[next - 1], stops[next]], length = b.at - a.at, seconds = times[from + b.index] - times[from + a.index] - b.stay
      if (length > 100) usual = Math.max(1 / 16, Math.min(1 / 3, seconds / length))
    }
    const beside = Math.min(Math.abs((stops[next]?.at ?? Infinity) - middle), Math.abs(middle - (stops[next - 1]?.at ?? -Infinity)))
    const place = placeOnRoute(points, middle)
    runs[k + 1] = runs[k] + STEP * (beside < AROUND_STOP ? STOP_PACE : pace.at(place, (place.bearing ?? 0) * Math.PI / 180, tram) ?? usual)
  }
  return { points, total, stops, calls, runs }
}

const runAt = ({ runs }: Course, offset: number) => {
  const at = Math.max(0, Math.min(runs.length - 1.000001, offset / STEP)), k = Math.floor(at)
  return runs[k] + (runs[k + 1] - runs[k]) * (at - k)
}
function offsetAfter({ runs, total }: Course, seconds: number) {
  let low = 0, high = runs.length - 1
  while (high - low > 1) { const mid = (low + high) >> 1; if (runs[mid] <= seconds) low = mid; else high = mid }
  return Math.min(total, (low + Math.min(1, (seconds - runs[low]) / (runs[high] - runs[low] || 1))) * STEP)
}

/** Metres per second usual around a place, stops left out. */
export const usualSpeed = (course: Course, at: number) => { const from = Math.max(0, at - 30), to = Math.min(course.total, at + 30), seconds = runAt(course, to) - runAt(course, from); return seconds > 0 ? (to - from) / seconds : 1 / USUAL }

/** Usual seconds between two places, stays included. */
export const usualTime = (course: Course, from: number, to: number) => runAt(course, to) - runAt(course, from) + course.stops.reduce((sum, { at, stay }) => at > from && at < to ? sum + stay : sum, 0)

/** Where a vehicle seen at `from` is after that many seconds, and at which stop if it is standing there. It is done with the stops up to `past`. */
export function drive(course: Course, from: number, seconds: number, past = -1): { at: number; stop?: number } {
  let left = seconds, at = from
  for (let k = past + 1; k < course.stops.length; k++) {
    const stop = course.stops[k]
    if (stop.at <= from) continue
    const need = runAt(course, stop.at) - runAt(course, at)
    if (left < need) return { at: offsetAfter(course, runAt(course, at) + left) }
    left -= need
    at = stop.at
    // Nobody leaves the last stop.
    if (left <= stop.stay || k === course.stops.length - 1) return { at, stop: k }
    left -= stop.stay
  }
  return { at: offsetAfter(course, runAt(course, at) + left) }
}

/** Within this distance, a vehicle standing still is at the stop. */
const BESIDE_STOP = 35
export const stopBeside = (course: Course, at: number) => {
  let best = -1
  course.stops.forEach((stop, k) => { if (Math.abs(stop.at - at) < Math.min(BESIDE_STOP, Math.abs((course.stops[best]?.at ?? Infinity) - at))) best = k })
  return best
}

/**
 * Where a vehicle is now, `seconds` after it was seen at `from`. Seen standing at a stop, it stays there a little longer,
 * the more so as it has been `waited` for: measured on 1,100 stays. At its first stop it leaves only once seen leaving.
 */
export function whereNow(course: Course, from: number, seconds: number, tram: boolean, waited?: number) {
  if (waited === undefined) return drive(course, from, seconds)
  const stop = stopBeside(course, from), left = seconds - (stop < 0 ? 5 : 8) - waited * (tram ? 0.3 : 0.8)
  if (left <= 0 || stop === 0 || stop === course.stops.length - 1) return stop < 0 ? { at: from } : { at: from, stop }
  return drive(course, from, left, stop)
}

const laid = new WeakMap<readonly LatLng[], { pace: Pace; courses: Map<string, Course> }>()
/** Trips that share a route and its stops share their course. */
export function courseOf(points: readonly LatLng[], tram: boolean, pace: Pace, network?: StaticNetwork, tripId?: string) {
  let known = laid.get(points)
  if (known?.pace !== pace) laid.set(points, known = { pace, courses: new Map() })
  const key = (tripId && network?.tripStopsByTripId[tripId]?.map(({ stopId }) => stopId).join()) || ''
  let course = known.courses.get(key)
  if (!course) known.courses.set(key, course = layCourse(points, tram, pace, network, tripId))
  // Same places, but each trip has its own list of calls.
  const calls = tripId ? network?.tripStopsByTripId[tripId] : undefined
  return calls && calls !== course.calls ? { ...course, calls } : course
}
