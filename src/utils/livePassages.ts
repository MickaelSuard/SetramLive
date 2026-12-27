type Numeric = number | { toString(): string } | null
type Event = { time?: Numeric } | null
export type PassageFeed = { header?: { timestamp?: Numeric }; entity?: Array<{ isDeleted?: boolean; tripUpdate?: {
  trip?: { tripId?: string; routeId?: string; scheduleRelationship?: number | string }; timestamp?: Numeric;
  stopTimeUpdate?: Array<{ stopId?: string; scheduleRelationship?: number | string; departure?: Event; arrival?: Event }>
} | null }> }

export type LiveStop = { stopId: string; dueAt?: number; skipped: boolean }
export type LiveTrip = { tripId: string; routeId?: string; canceled: boolean; stops: LiveStop[]; /** Nothing shows that it runs: see `readService`. */ silent?: boolean; /** Index in its stop list from which its times are anyone's guess. */ doubtFrom?: number }

/** Older than this, a prediction says less than the timetable. Most trips are only told again when something changes. */
const WORN_S = 1_800

/** Explicit predictions per trip, in travel order. A stale feed yields nothing rather than outdated times. */
export function collectLiveTrips(feed: PassageFeed, now: number): Map<string, LiveTrip> {
  const trips = new Map<string, LiveTrip>()
  const stamp = Number(feed.header?.timestamp ?? 0)
  if (!Number.isFinite(stamp) || stamp < now - 90 || stamp > now + 60) return trips
  for (const entity of feed.entity ?? []) {
    const update = entity.tripUpdate
    const trip = update?.trip
    if (entity.isDeleted || !trip?.tripId) continue
    const canceled = ['3', '7', 'CANCELED', 'DELETED'].includes(String(trip.scheduleRelationship ?? 0)), updatedAt = Number(update?.timestamp ?? 0)
    // A cancellation is stamped once and stands until the end; a prediction wears out.
    if (!canceled && updatedAt > 0 && (updatedAt < now - WORN_S || updatedAt > now + 60)) continue
    const stops = (update?.stopTimeUpdate ?? []).flatMap((stop): LiveStop[] => {
      if (!stop.stopId) return []
      const status = String(stop.scheduleRelationship ?? 0)
      const dueAt = ['2', 'NO_DATA'].includes(status) ? 0 : Number(stop.departure?.time ?? 0) || Number(stop.arrival?.time ?? 0)
      return [{ stopId: stop.stopId, dueAt: Number.isFinite(dueAt) && dueAt > 0 ? dueAt : undefined, skipped: ['1', 'SKIPPED'].includes(status) }]
    })
    trips.set(trip.tripId, { tripId: trip.tripId, routeId: trip.routeId, canceled, stops })
  }
  return trips
}

/** Matches predictions to a trip's stop list. Both are in travel order, which tells apart two calls at the same stop. */
export function alignLiveStops(pattern: ReadonlyArray<{ stopId: string }>, live: readonly LiveStop[]): Array<LiveStop | undefined> {
  const aligned: Array<LiveStop | undefined> = pattern.map(() => undefined)
  let from = 0
  for (const stop of live) {
    const index = pattern.findIndex(({ stopId }, i) => i >= from && stopId === stop.stopId)
    if (index < 0) continue
    aligned[index] = stop
    from = index + 1
  }
  return aligned
}
