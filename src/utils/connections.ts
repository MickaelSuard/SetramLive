import type { Route, StaticNetwork, Stop } from '../types/transit'
import { metresTo } from './nearby.ts'
import { runsOn, serviceDay } from './timetable.ts'

const AROUND_M = 300
let known: { network: object; date: string; routes: Set<string> } | undefined

/** Lines with trips today: school lines would otherwise crowd every stop during the holidays. */
export function linesToday(network: Pick<StaticNetwork, 'tripsById' | 'timetable'>, now: number) {
  const day = serviceDay(now - 4 * 3600)
  if (known?.network !== network || known.date !== day.date) {
    const running = new Map(Object.entries(network.timetable.services).map(([id, service]) => [id, runsOn(service, day)]))
    known = { network, date: day.date, routes: new Set(Object.values(network.tripsById).flatMap(({ routeId, serviceId }) => routeId && running.get(serviceId ?? '') ? [routeId] : [])) }
  }
  return known.routes
}

/** The other lines one can take at a stop today. */
export function linesAt(network: StaticNetwork, stopId: string, now: number, except?: string): Route[] {
  const today = linesToday(network, now)
  return (network.stopsById[stopId]?.routeIds ?? []).flatMap((id) => id !== except && today.has(id) ? network.routesById[id] ?? [] : [])
}

/** Stops a few steps away that have other lines, nearest first. */
export function stopsBeside(network: StaticNetwork, station: Stop, now: number) {
  const today = linesToday(network, now), here = new Set(station.routeIds)
  return network.stationStops.filter((stop) => stop.id !== station.id && stop.name !== station.name)
    .map((stop) => ({ stop, metres: metresTo(station, stop), routes: stop.routeIds.filter((id) => today.has(id) && !here.has(id)).flatMap((id) => network.routesById[id] ?? []) }))
    .filter(({ metres, routes }) => metres <= AROUND_M && routes.length).sort((a, b) => a.metres - b.metres).slice(0, 4)
}
