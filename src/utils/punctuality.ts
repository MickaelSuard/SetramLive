import type { StaticNetwork, Vehicle } from '../types/transit'
import type { LiveTrip } from './livePassages'
import { tripStopTimes } from './timetable.ts'

/** Minutes between the two times as they are displayed; negative when early, `undefined` without a prediction. */
export function minutesLate(time?: { dueAt: number; live: boolean; planned?: number; skipped?: boolean; canceled?: boolean }) {
  if (!time?.live || time.planned === undefined || time.skipped || time.canceled) return undefined
  return Math.floor(time.dueAt / 60) - Math.floor(time.planned / 60)
}

/** One minute late is on time for a passenger; one minute early can already make them miss it. */
export function punctuality(minutes: number): 'late' | 'early' | 'onTime' {
  return minutes >= 2 ? 'late' : minutes <= -1 ? 'early' : 'onTime'
}

export function formatDelay(minutes: number) {
  const state = punctuality(minutes)
  const late = minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, '0')}`
  return state === 'late' ? `${late} de retard` : state === 'early' ? `${-minutes} min d’avance` : 'à l’heure'
}

/** When a vehicle waiting at its first stop leaves, if that is still to come. */
export function nextDeparture(network: StaticNetwork | undefined, vehicle: Vehicle | undefined, live: ReadonlyMap<string, LiveTrip>, now: number) {
  const next = vehicle?.upcomingStops?.[0]
  if (!network || !vehicle?.tripId || !next || (network.tripStopsByTripId[vehicle.tripId]?.indexOf(next) ?? 2) > 1) return undefined
  const first = tripStopTimes(network, vehicle.tripId, now, live.get(vehicle.tripId))[0]
  return first && !first.skipped && first.dueAt > now ? first.dueAt : undefined
}

/** Delay announced at the vehicle's next stop. */
export function vehicleDelay(network: StaticNetwork | undefined, vehicle: Vehicle | undefined, live: ReadonlyMap<string, LiveTrip>, now: number) {
  const next = vehicle?.upcomingStops?.[0]
  if (!network || !vehicle?.tripId || !next || vehicle.signalLost) return undefined
  const index = network.tripStopsByTripId[vehicle.tripId]?.indexOf(next) ?? -1
  return index < 0 ? undefined : minutesLate(tripStopTimes(network, vehicle.tripId, now, live.get(vehicle.tripId))[index])
}
