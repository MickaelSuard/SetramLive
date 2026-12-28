import type { TripStop, Vehicle } from '../types/transit'

/** The vehicle the visitor is in, and where they get off. */
export type Ride = {
  vehicleId: string; tripId: string; stop: Pick<TripStop, 'stopId' | 'stationId' | 'sequence' | 'name'>; since: number
  /** Stops travelled, when known from a journey: the vehicle may still be on its way to the visitor. */
  hops?: number
  /** The stop has been the next one. */
  near?: boolean
  /** What has already been rung for. */
  rung?: string[]
}
/** `lost`: nothing is heard of it for now. `changed`: it has been given another trip, and may not go there. */
export type RideState = { step: 'riding' | 'next' | 'arrived' | 'lost' | 'changed'; /** Stops until the one to get off at, that one included. */ left?: number }

const LONGEST_S = 3 * 3600
export const isRide = (value: unknown): value is Ride | null => value === null || typeof value === 'object' && typeof (value as Ride).vehicleId === 'string' && typeof (value as Ride).tripId === 'string'
  && typeof (value as Ride).stop?.stopId === 'string' && typeof (value as Ride).stop.name === 'string' && ((value as Ride).rung === undefined || Array.isArray((value as Ride).rung)) && Date.now() / 1000 - (value as Ride).since < LONGEST_S

export function rideState({ tripId, stop, near, hops = Infinity }: Ride, vehicle: Vehicle | undefined, now: number, dueAt?: number): RideState {
  // Out of sight, or without a trip for a while as happens on the way, the clock takes over.
  if (!vehicle?.tripId || vehicle.signalLost) return { step: dueAt !== undefined && now > dueAt + 60 ? 'arrived' : near ? 'next' : 'lost' }
  // At the terminus it takes its next trip at once; anywhere else, it has been sent another way.
  if (vehicle.tripId !== tripId) return { step: near || dueAt !== undefined && now > dueAt - 90 ? 'arrived' : 'changed' }
  // Its stops are not known yet, just after opening the site: that is no arrival.
  if (!vehicle.upcomingStops) return { step: 'riding' }
  const at = vehicle.upcomingStops.findIndex(({ sequence, stopId }) => sequence === stop.sequence && stopId === stop.stopId)
  return at < 0 ? { step: 'arrived' } : { step: at ? 'riding' : 'next', left: Math.min(at + 1, hops) }
}

/** What is worth a ring: getting off soon, even when only the clock says so, or a vehicle that goes elsewhere. */
export function rideAlarm({ step }: RideState, now: number, dueAt?: number): 'soon' | 'changed' | undefined {
  if (step === 'changed') return 'changed'
  return step === 'next' || step === 'arrived' || step === 'lost' && dueAt !== undefined && now > dueAt - 120 ? 'soon' : undefined
}
