export type LivePassage = { tripId: string; routeId?: string; stopId: string; dueAt: number }
type Numeric = number | { toString(): string } | null
type Event = { time?: Numeric }
export type PassageFeed = { header?: { timestamp?: Numeric }; entity?: Array<{ isDeleted?: boolean; tripUpdate?: {
  trip?: { tripId?: string; routeId?: string; scheduleRelationship?: number | string }; timestamp?: Numeric;
  stopTimeUpdate?: Array<{ stopId?: string; scheduleRelationship?: number | string; departure?: Event; arrival?: Event }>
} }> }

export function collectLivePassages(feed: PassageFeed, now: number): LivePassage[] {
  const stamp = Number(feed.header?.timestamp ?? 0)
  if (!Number.isFinite(stamp) || stamp < now - 90 || stamp > now + 30) return []
  const rows = new Map<string, LivePassage>()
  for (const entity of feed.entity ?? []) {
    const update = entity.tripUpdate
    const trip = update?.trip
    const relationship = String(trip?.scheduleRelationship ?? 0)
    if (entity.isDeleted || !trip?.tripId || ['3', '6', 'CANCELED', 'DELETED'].includes(relationship)) continue
    const updatedAt = Number(update?.timestamp ?? 0)
    if (updatedAt > 0 && (updatedAt < now - 120 || updatedAt > now + 30)) continue
    for (const stop of update?.stopTimeUpdate ?? []) {
      const status = String(stop.scheduleRelationship ?? 0)
      if (!stop.stopId || ['1', '2', 'SKIPPED', 'NO_DATA'].includes(status)) continue
      const dueAt = Number(stop.departure?.time ?? 0) || Number(stop.arrival?.time ?? 0)
      if (!Number.isFinite(dueAt) || dueAt < now || dueAt > now + 10_800) continue
      const row = { tripId: trip.tripId, routeId: trip.routeId, stopId: stop.stopId, dueAt }
      rows.set(JSON.stringify([row.tripId, row.stopId, row.dueAt]), row)
    }
  }
  return [...rows.values()].sort((a, b) => a.dueAt - b.dueAt)
}
