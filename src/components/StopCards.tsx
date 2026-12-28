import { memo, useMemo } from 'react'
import type { StaticNetwork, Stop } from '../types/transit'
import type { LiveTrip } from '../utils/livePassages'
import type { Trouble } from '../utils/service'
import { formatDistance } from '../utils/nearby'
import { formatDay, formatTime, formatWait } from '../utils/time'
import { nextPassages } from '../utils/timetable'
import { RouteBadge } from './RouteBadge'

const LINES = 3
const CANCELED_WITHIN = 3600
type StopCardsProps = { stops: ReadonlyArray<{ stop: Stop; metres?: number }>; network: StaticNetwork; troubles: ReadonlyMap<string, Trouble>; live: ReadonlyMap<string, LiveTrip>; now: number; /** Getting there later: waits are counted from then. */ arrival?: number; onSelect: (stopId: string) => void }

/** From the times as they are shown, or the sum would look wrong. */
const waitFrom = (arrival: number, dueAt: number) => { const wait = Math.floor(dueAt / 60) - Math.floor(arrival / 60); return wait < 60 ? `attente ${wait} min` : undefined }

/** Stops with their next departures, each opening its sheet. */
export function StopCards({ stops, ...props }: StopCardsProps) {
  return <ul className="rows">{stops.map(({ stop, metres }) => <StopCard key={stop.id} stop={stop} metres={metres} {...props} />)}</ul>
}

const StopCard = memo(function StopCard({ stop, metres, network, troubles, live, now, arrival, onSelect }: Omit<StopCardsProps, 'stops'> & { stop: Stop; metres?: number }) {
  const groups = useMemo(() => nextPassages(network, stop.id, now, live), [network, stop.id, now, live])
  // The next departure that runs, on each line.
  const lines = groups.flatMap(({ key, routeId, headsign, passages, last }) => { const next = passages.find(({ canceled }) => !canceled); return next ? [{ key, routeId, headsign, next, final: next === last }] : [] }).sort((a, b) => a.next.dueAt - b.next.dueAt)
  // Someone waiting for it must know, whatever comes after.
  const canceled = groups.flatMap(({ passages, ...group }) => passages.filter((passage) => passage.canceled && passage.dueAt < now + CANCELED_WITHIN).map((passage) => ({ ...group, passage }))).sort((a, b) => a.passage.dueAt - b.passage.dueAt)
  // Nothing else to wait for: say that nobody has heard of it.
  const unheard = groups.flatMap(({ passages, silent, ...group }) => silent && !passages.some((passage) => !passage.canceled) ? [{ ...group, passage: silent[0] }] : [])
  return (
    <li>
      <button type="button" className="stop-card" onClick={() => onSelect(stop.id)}>
        <span className="stop-card-name"><strong>{stop.name}</strong>{metres !== undefined && <small>{formatDistance(metres)}</small>}</span>
        {lines.slice(0, LINES).map(({ key, routeId, headsign, next, final }) => {
          const route = network.routesById[routeId]
          return (
            <span key={key} className="stop-card-line">
              <RouteBadge route={route} fallback={routeId} />
              <span>{headsign ?? route?.longName ?? 'Destination non précisée'}{troubles.has(routeId) && <small className="last-one"> perturbé</small>}</span>
              <span className="stop-card-time" data-live={next.live}><small>{final && <span className="last-one">dernier </span>}{formatDay(next.dueAt, now) ?? (arrival === undefined ? formatWait(next.dueAt, now) : waitFrom(arrival, next.dueAt))}</small> <strong>{formatTime(next.dueAt)}</strong></span>
            </span>
          )
        })}
        {canceled.map(({ key, routeId, headsign, passage }) => <span key={key + passage.tripId} className="stop-card-line stop-card-off"><RouteBadge route={network.routesById[routeId]} fallback={routeId} /><span>{headsign ?? 'Départ'}</span><span className="stop-card-time"><small>supprimé</small> <s>{formatTime(passage.dueAt)}</s></span></span>)}
        {unheard.map(({ key, routeId, headsign, passage }) => <span key={key} className="stop-card-line stop-card-off"><RouteBadge route={network.routesById[routeId]} fallback={routeId} /><span>{headsign ?? 'Départ'}</span><span className="stop-card-time"><small>sans nouvelle</small> {formatTime(passage.dueAt)}</span></span>)}
        {lines.length > LINES && <small className="stop-card-more">{lines.length - LINES === 1 ? 'et 1 autre direction' : `et ${lines.length - LINES} autres directions`}</small>}
        {!lines.length && !unheard.length && <small className="stop-card-more">Aucun départ prévu dans les horaires publiés.</small>}
      </button>
    </li>
  )
})
