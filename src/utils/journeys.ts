import type { LatLng, StaticNetwork, Stop, TripStop } from '../types/transit'
import type { LiveTrip } from './livePassages'
import { runsOn, serviceDay, tripStopTimes, trustedStops } from './timetable.ts'
import { guessMetres, metresOnFoot, pathOnFoot, seconds, standOn, walkFrom } from './walk.ts'
import type { Footing, Reach, Streets } from './walk'

export type Spot = LatLng & { name: string; /** The stop or station it is, if it is one. */ stopId?: string }
export type WalkLeg = { kind: 'walk'; from: string; to: string; metres: number; seconds: number; path: LatLng[] }
export type RideLeg = { kind: 'ride'; tripId: string; routeId: string; headsign?: string; calls: Array<{ stop: TripStop; at: number }>; leaveAt: number; arriveAt: number; /** Published departure, next to a prediction. */ planned?: number; live: boolean }
export type Journey = { key: string; leaveAt: number; arriveAt: number; legs: Array<WalkLeg | RideLeg>; rides: number; /** Seconds on foot. */ walk: number }

type Run = { id: string; times: Float64Array; planned: Float64Array; live: boolean }
type Line = { routeId: string; calls: TripStop[]; stops: number[]; runs: Run[] }
type Step = { line: Line; run: Run; board: number; alight: number; before?: Step; /** Walked to the stop it was boarded at, from the step before. */ transfer?: number; walked?: { from: number; metres: number } }
type Live = ReadonlyMap<string, LiveTrip>

const HOUR = 3600, MAX_RIDES = 4
/** Nobody spends the night at a stop to catch the first bus. */
const MAX_WAIT_S = 2 * HOUR
/** Metres between two stops one can walk to change. */
const CHANGE_M = 500
/** Seconds to get off, find the other platform and be there before the doors close. */
const CHANGE_S = 60
/** Metres to the first stop, and from the last one. The short one finds what spares a long walk. */
const ACCESS_M = [450, 1_100]
const WALK_ALL_M = 2_500
/** What a change, and a second on foot, are worth in seconds of travel. */
const CHANGE_COST = 240, WALK_COST = .7

export class Planner {
  private network: StaticNetwork
  private streets?: Streets
  private stops: Stop[]
  private index: Map<string, number>
  private footings: Array<Footing | undefined> = []
  private around: Array<Array<[stop: number, metres: number]> | undefined> = []

  constructor(network: StaticNetwork, streets?: Streets) {
    this.network = network
    this.streets = streets
    const used = new Set(Object.values(network.tripStopsByTripId).flatMap((calls) => calls.map(({ stopId }) => stopId)))
    this.stops = network.stops.filter(({ id }) => used.has(id))
    this.index = new Map(this.stops.map(({ id }, k) => [id, k]))
    if (streets) this.footings = this.stops.map((stop) => standOn(streets, stop))
  }

  /** The best ways to go, soonest arrival first. */
  plan(from: Spot, to: Spot, leave: number, now: number, live: Live): Journey[] {
    const access = this.reach(from, WALK_ALL_M), egress = this.reach(to, ACCESS_M[1])
    const straight = this.onFoot(access, from, to), found = this.search(from, to, leave, now, live, access, egress, 5 * HOUR)
    // At night, the first ones of the morning; on a Saturday night, those of Monday where nothing runs on Sundays.
    const journeys = found.length ? found : this.search(from, to, leave, now, live, access, egress, 60 * HOUR)
    const walk = seconds(straight.metres)
    const kept = pick(journeys).filter((one) => walk > 15 * 60 || one.arriveAt - one.leaveAt < walk - 60).sort((a, b) => a.arriveAt - b.arriveAt || b.leaveAt - a.leaveAt).slice(0, 4)
    if (straight.metres > WALK_ALL_M || kept.length && walk > 25 * 60) return kept
    const onFoot: Journey = { key: 'walk', leaveAt: leave, arriveAt: leave + walk, rides: 0, walk, legs: [straight] }
    return kept.length && kept[0].arriveAt < onFoot.arriveAt ? [...kept.slice(0, 3), onFoot] : [onFoot, ...kept.slice(0, 3)]
  }

  private search(from: Spot, to: Spot, leave: number, now: number, live: Live, access: Ground, egress: Ground, horizon: number) {
    const lines = this.timetable(leave, leave + horizon, now, live), serving = this.stops.map((): Array<[line: number, at: number]> => [])
    lines.forEach((line, l) => line.stops.forEach((stop, at) => { if (stop >= 0) serving[stop].push([l, at]) }))
    const found = new Map<string, Journey>(), keep = (step: Step, last: number) => {
      const one = this.describe(step, last, from, to, access, egress), ridden = one.legs.filter((leg) => leg.kind === 'ride'), late = ridden.findLast((leg, k) => k > 0 && leg.leaveAt - ridden[k - 1].arriveAt > MAX_WAIT_S)
      if (late) return late.leaveAt - MAX_WAIT_S
      // The same trip of a later day is no other choice.
      if (!found.has(one.key)) found.set(one.key, one)
      return one.leaveAt
    }
    for (const limit of ACCESS_M) {
      const start = this.within(from, access, limit), end = this.within(to, egress, limit)
      if (!start.size || !end.size) continue
      let departure = leave
      for (let tries = 0; tries < 10 && departure < leave + horizon; tries++) {
        const ends = this.explore(lines, serving, start, end, departure)
        if (!ends.length) break
        departure = Math.min(...ends.map(({ step, last }) => keep(step, last))) + 30
        // Enough to choose from.
        if (found.size >= 8 && tries >= 4) break
      }
    }
    return [...found.values()]
  }

  /** Rounds of one more ride each: the soonest arrival with one ride, then two if that is sooner, and so on. */
  private explore(lines: Line[], serving: Array<Array<[number, number]>>, start: Map<number, number>, end: Map<number, number>, departure: number) {
    const count = this.stops.length, best = new Float64Array(count).fill(Infinity)
    let ready = new Float64Array(count).fill(Infinity), steps: Array<Step | undefined> = Array(count), marked = new Set<number>(), arrival = Infinity
    for (const [stop, metres] of start) { ready[stop] = departure + seconds(metres); marked.add(stop) }
    const ends: Array<{ step: Step; last: number }> = []
    for (let ride = 1; ride <= MAX_RIDES && marked.size; ride++) {
      const first = new Map<number, number>()
      for (const stop of marked) for (const [line, at] of serving[stop]) if (at < (first.get(line) ?? Infinity)) first.set(line, at)
      const next = ready.slice(), taken = [...steps], reached = new Set<number>(), margin = ride > 1 ? CHANGE_S : 0
      for (const [l, at] of first) {
        const line = lines[l]
        let run: Run | undefined, board = -1
        for (let i = at; i < line.stops.length; i++) {
          const stop = line.stops[i]
          if (stop < 0) continue
          const time = run ? run.times[i] : NaN
          if (run && time < best[stop] && time < arrival) { best[stop] = next[stop] = time; taken[stop] = { line, run, board, alight: i, before: steps[line.stops[board]] }; reached.add(stop) }
          const since = ready[stop] + margin
          if (i === line.stops.length - 1 || !(since <= (run && time === time ? time : Infinity))) continue
          let soonest: Run | undefined
          for (const one of line.runs) if (one.times[i] >= since && !(soonest && soonest.times[i] <= one.times[i])) soonest = one
          if (soonest && !(run && run.times[i] <= soonest.times[i])) { run = soonest; board = i }
        }
      }
      const arrived = [...reached].map((stop) => ({ stop, at: next[stop], step: taken[stop]! }))
      let final: { step: Step; last: number } | undefined
      for (const { stop, at, step } of arrived) { const rest = end.get(stop); if (rest !== undefined && at + seconds(rest) < arrival) { arrival = at + seconds(rest); final = { step, last: stop } } }
      if (final) ends.push(final)
      for (const { stop, at, step } of arrived) for (const [other, metres] of this.neighbours(stop)) {
        const time = at + seconds(metres)
        if (other !== stop && time < best[other] && time < arrival) { best[other] = next[other] = time; taken[other] = { ...step, walked: { from: stop, metres } }; reached.add(other) }
      }
      ready = next; steps = taken; marked = reached
    }
    return ends
  }

  private describe(step: Step, last: number, from: Spot, to: Spot, access: Ground, egress: Ground): Journey {
    const rides: Step[] = []
    for (let one: Step | undefined = step; one; one = one.before) rides.unshift(one)
    const first = this.stops[rides[0].line.stops[rides[0].board]], legs: Journey['legs'] = [], walkTo = this.onFoot(access, from, first), walkEnd = this.onFoot(egress, to, this.stops[last])
    rides.forEach(({ line, run, board, alight, walked }, k) => {
      const calls = line.calls.slice(board, alight + 1).map((stop, i) => ({ stop, at: run.times[board + i] })).filter(({ at }) => Number.isFinite(at)), planned = run.planned[board]
      legs.push({ kind: 'ride', tripId: run.id, routeId: line.routeId, headsign: line.calls[board].headsign, calls, leaveAt: run.times[board], arriveAt: run.times[alight], live: run.live, ...(run.live && Number.isFinite(planned) ? { planned } : {}) })
      if (walked && k < rides.length - 1) {
        const a = this.stops[walked.from], b = this.stops[rides[k + 1].line.stops[rides[k + 1].board]]
        if (walked.metres > 25 || a.name !== b.name) legs.push(this.onFoot(this.reach(a, CHANGE_M * 1.5), { ...a, name: nameOf(a) }, { ...b, name: nameOf(b) }))
      }
    })
    const leaveAt = rides[0].run.times[rides[0].board] - walkTo.seconds, arriveAt = step.run.times[step.alight] + walkEnd.seconds
    if (walkTo.metres > 25) legs.unshift({ ...walkTo, to: nameOf(first) })
    if (walkEnd.metres > 25) legs.push({ ...walkEnd, from: nameOf(this.stops[last]), to: to.name, path: [...walkEnd.path].reverse() })
    return { key: rides.map(({ run, board, alight }) => `${run.id}:${board}:${alight}`).join('|'), leaveAt, arriveAt, legs, rides: rides.length, walk: legs.reduce((sum, leg) => sum + (leg.kind === 'walk' ? leg.seconds : 0), 0) }
  }

  /** Every trip of the coming hours, with the predicted times where there are some. */
  private timetable(from: number, until: number, now: number, live: Live): Line[] {
    const { tripsById, tripStopsByTripId, timetable: { times, services } } = this.network, lines = new Map<string, Line>(), days = Array.from({ length: Math.ceil((until - from) / 86_400) + 2 }, (_, k) => serviceDay(from, k - 1))
    const known = new Map<TripStop[], Map<string, Line>>()
    const lineOf = (calls: TripStop[], routeId: string) => {
      const same = known.get(calls) ?? new Map<string, Line>()
      known.set(calls, same)
      let line = same.get(routeId)
      if (!line) { const key = `${routeId}|${calls.map(({ stopId }) => stopId).join()}|${calls[0].headsign ?? ''}`; line = lines.get(key) ?? { routeId, calls, stops: calls.map(({ stopId }) => this.index.get(stopId) ?? -1), runs: [] }; lines.set(key, line); same.set(routeId, line) }
      return line
    }
    for (const { id, routeId, serviceId, timesAt } of Object.values(tripsById)) {
      const calls = tripStopsByTripId[id]
      if (!routeId || timesAt === undefined || !calls || calls.length < 2) continue
      const service = services[serviceId ?? ''], update = live.get(id)
      for (const day of days) {
        const first = day.start + times[timesAt], last = day.start + times[timesAt + calls.length - 1]
        // Late ones are still to come: look two hours back for those the feed speaks of.
        if (first > until || last < from - (update ? 2 * HOUR : 0) || !runsOn(service, day)) continue
        const planned = Float64Array.from({ length: calls.length }, (_, k) => times[timesAt + k] < 0 ? NaN : day.start + times[timesAt + k])
        const ours = update && first - (update.canceled ? 24 : 3) * HOUR < now && last + 3 * HOUR > now
        if (ours && (update.canceled || update.silent)) continue
        const predicted = ours ? trustedStops(this.network, id, update) : undefined
        let late = 0, told = false, latest = -Infinity
        const run: Run = { id, planned, live: false, times: predicted ? planned.map((time, k) => {
          const stop = predicted[k]
          if (stop?.skipped) return NaN
          if (stop?.dueAt) { late = Number.isFinite(time) ? stop.dueAt - time : late; told = true }
          const at = stop?.dueAt ?? time + late
          // Never at a stop before the previous one.
          return Number.isFinite(at) ? latest = Math.max(latest, at) : at
        }) : planned }
        run.live = told && update?.doubtFrom === undefined
        lineOf(calls, routeId).runs.push(run)
      }
    }
    // Extra trips exist in the feed only.
    for (const { tripId, routeId, canceled, stops } of live.values()) {
      const { stopsById } = this.network, told = stops.filter(({ stopId, dueAt, skipped }) => dueAt && !skipped && stopsById[stopId])
      if (tripsById[tripId] || canceled || !routeId || told.length < 2 || told.at(-1)!.dueAt! < from || told[0].dueAt! > until) continue
      const headsign = stopsById[told.at(-1)!.stopId].name
      const calls = told.map(({ stopId }, sequence): TripStop => { const stop = stopsById[stopId]; return { stopId, stationId: stop.parentStation ?? stopId, sequence, name: stop.parentStationName ?? stop.name, headsign } })
      lineOf(calls, routeId).runs.push({ id: tripId, live: true, planned: new Float64Array(calls.length).fill(NaN), times: Float64Array.from(told, ({ dueAt }) => dueAt!) })
    }
    return [...lines.values()]
  }

  private reach(place: Spot | Stop, limit: number): Ground {
    const footing = this.streets && standOn(this.streets, place)
    return footing && this.streets ? { place, footing, reach: walkFrom(this.streets, footing, limit + 200) } : { place }
  }
  private onFoot({ place, footing, reach }: Ground, from: { name: string }, to: Spot | Stop): WalkLeg {
    const there = footing && this.streets && ('id' in to && this.index.has(to.id) ? this.footings[this.index.get(to.id)!] : standOn(this.streets, to))
    // Out of reach by the streets means too far, however close it looks: there is a river or a railway in between.
    const known = there && reach && this.streets ? metresOnFoot(this.streets, reach, there) : undefined, metres = known ?? guessMetres(place, to)
    // Standing on it already.
    const same = 'stopId' in place && place.stopId && 'id' in to && (to.id === place.stopId || to.parentStation === place.stopId)
    return { kind: 'walk', from: from.name, to: to.name, metres: same ? 0 : metres, seconds: same ? 0 : seconds(metres), path: Number.isFinite(known ?? NaN) ? pathOnFoot(this.streets!, reach!, there!) : [place, to] }
  }
  private within(place: Spot, ground: Ground, limit: number) {
    const near = new Map<number, number>()
    this.stops.forEach((stop, k) => { if (guessMetres(place, stop) / 1.35 > limit) return; const { metres } = this.onFoot(ground, place, stop); if (metres <= limit) near.set(k, metres) })
    return near
  }
  private neighbours(stop: number) {
    if (this.around[stop]) return this.around[stop]
    const here = this.stops[stop], ground = this.reach(here, CHANGE_M), list: Array<[number, number]> = []
    this.stops.forEach((other, k) => { if (k === stop || guessMetres(here, other) / 1.35 > CHANGE_M) return; const { metres } = this.onFoot(ground, here, other); if (metres <= CHANGE_M) list.push([k, metres]) })
    return this.around[stop] = list
  }
}
type Ground = { place: Spot | Stop; footing?: Footing; reach?: Reach }
const nameOf = (stop: Stop) => stop.parentStationName ?? stop.name

/** A journey being kept, with the latest times of its vehicles. */
export function refresh(network: StaticNetwork, journey: Journey, now: number, live: Live): Journey {
  const legs = journey.legs.map((leg) => {
    const pattern = leg.kind === 'ride' ? network.tripStopsByTripId[leg.tripId] : undefined
    if (leg.kind === 'walk' || !pattern) return leg
    const times = tripStopTimes(network, leg.tripId, now, live.get(leg.tripId))
    // Once passed, a stop is no longer spoken of: what was last said of it stands.
    const calls = leg.calls.map(({ stop, at }) => { const time = times[pattern.findIndex(({ sequence, stopId }) => sequence === stop.sequence && stopId === stop.stopId)]; return { stop, at: time?.live && !time.skipped && time.dueAt > now - 60 ? time.dueAt : at } })
    return { ...leg, calls, leaveAt: calls[0].at, arriveAt: calls.at(-1)!.at }
  })
  const k = legs.findLastIndex(({ kind }) => kind === 'ride'), last = legs[k], first = legs.find((leg) => leg.kind === 'ride'), lead = legs[0].kind === 'walk' ? legs[0].seconds : 0, rest = legs.slice(k + 1).reduce((sum, leg) => sum + (leg.kind === 'walk' ? leg.seconds : 0), 0)
  // Someone already on their way left when they left.
  return first && last?.kind === 'ride' ? { ...journey, legs, leaveAt: journey.leaveAt < now ? journey.leaveAt : first.leaveAt - lead, arriveAt: last.arriveAt + rest } : journey
}

/** Drops what nobody would choose: a change to save two minutes, a long walk to save one. */
export function pick(journeys: readonly Journey[]) {
  // Staying seated is worth a few minutes to many.
  const simpler = (one: Journey, other: Journey) => one.rides < other.rides && one.arriveAt - other.arriveAt <= 480
  const cost = (one: Journey) => one.arriveAt - one.leaveAt + CHANGE_COST * one.rides + WALK_COST * one.walk, kept: Journey[] = []
  for (const one of [...journeys].sort((a, b) => cost(a) - cost(b))) {
    const beaten = kept.some((other) => !simpler(one, other) && (other.leaveAt >= one.leaveAt - 60 && other.arriveAt <= one.arriveAt || Math.abs(other.leaveAt - one.leaveAt) <= 300 && other.arriveAt <= one.arriveAt + 300 && cost(other) < cost(one) - 60))
    if (!beaten) kept.push(one)
  }
  return kept
}
