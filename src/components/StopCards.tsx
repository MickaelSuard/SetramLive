import { memo, useMemo } from 'react'
import type { StaticNetwork, Stop } from '../types/transit'
import type { LiveTrip } from '../utils/livePassages'
import { formatDistance } from '../utils/nearby'
import { formatDay, formatTime, formatWait } from '../utils/time'
import { nextPassages } from '../utils/timetable'
import { RouteBadge } from './RouteBadge'

const LINES = 3
type StopCardsProps = { stops: ReadonlyArray<{ stop: Stop; metres?: number }>; network: StaticNetwork; live: ReadonlyMap<string, LiveTrip>; now: number; onSelect: (stopId: string) => void }

/** Stops with their next departures, each opening its sheet. */
export function StopCards({ stops, ...props }: StopCardsProps) {
  return <ul className="rows">{stops.map(({ stop, metres }) => <StopCard key={stop.id} stop={stop} metres={metres} {...props} />)}</ul>
}

const StopCard = memo(function StopCard({ stop, metres, network, live, now, onSelect }: Omit<StopCardsProps, 'stops'> & { stop: Stop; metres?: number }) {
  const groups = useMemo(() => nextPassages(network, stop.id, now, live), [network, stop.id, now, live])
  // A cancelled departure is told on the stop's own sheet; here, the next one that runs.
  const lines = groups.flatMap(({ key, routeId, headsign, passages }) => { const next = passages.find(({ canceled }) => !canceled); return next ? [{ key, routeId, headsign, next }] : [] }).sort((a, b) => a.next.dueAt - b.next.dueAt)
  return (
    <li>
      <button type="button" className="stop-card" onClick={() => onSelect(stop.id)}>
        <span className="stop-card-name"><strong>{stop.name}</strong>{metres !== undefined && <small>{formatDistance(metres)}</small>}</span>
        {lines.slice(0, LINES).map(({ key, routeId, headsign, next }) => {
          const route = network.routesById[routeId]
          return (
            <span key={key} className="stop-card-line">
              <RouteBadge route={route} fallback={routeId} />
              <span>{headsign ?? route?.longName ?? 'Destination non précisée'}</span>
              <span className="stop-card-time" data-live={next.live}><small>{formatDay(next.dueAt, now) ?? formatWait(next.dueAt, now)}</small> <strong>{formatTime(next.dueAt)}</strong></span>
            </span>
          )
        })}
        {lines.length > LINES && <small className="stop-card-more">{lines.length - LINES === 1 ? 'et 1 autre direction' : `et ${lines.length - LINES} autres directions`}</small>}
        {!lines.length && <small className="stop-card-more">Aucun départ prévu dans les horaires publiés.</small>}
      </button>
    </li>
  )
})
