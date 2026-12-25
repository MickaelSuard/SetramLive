import type { Vehicle } from '../types/transit'

const FEED_S = 60, FIX_S = 30
/** Vehicles silent together point at the feed; one or two are only on their own. */
const CROWD = 3

/** Whether what is on the map can be trusted. At night nothing moves and nothing is wrong. */
export function isUpToDate(vehicles: ReadonlyArray<Pick<Vehicle, 'timestamp' | 'signalLost' | 'waiting'>>, feedTimestamp: number | undefined, checkedAt: number) {
  const now = checkedAt / 1000, talking = vehicles.filter(({ signalLost, waiting }) => !signalLost && !waiting)
  if (feedTimestamp !== undefined && now - feedTimestamp > FEED_S) return false
  if (talking.length) return talking.some(({ timestamp }) => timestamp !== undefined && now - timestamp <= FIX_S)
  return feedTimestamp !== undefined && vehicles.filter(({ signalLost }) => signalLost).length < CROWD
}
