import { memo } from 'react'
import type { ReactNode } from 'react'
import type { Route, StaticNetwork, Vehicle } from '../types/transit'
import type { LiveTrip } from '../utils/livePassages'
import { minutesLate, nextDeparture, punctuality } from '../utils/punctuality'
import { formatTime } from '../utils/time'
import { tripStopTimes } from '../utils/timetable'
import { RouteBadge } from './RouteBadge'

export type FleetFilter = 'all' | 'Bus' | 'Tram'
type VehicleListProps = {
  network?: StaticNetwork
  vehicles: Vehicle[]
  live: ReadonlyMap<string, LiveTrip>
  now: number
  filter: FleetFilter
  loading: boolean
  /** The feed is down: nobody knows what is running. */
  failed: boolean
  error?: string
  children?: ReactNode
  onFilter: (filter: FleetFilter) => void
  onSelect: (vehicleId: string) => void
}

export function VehicleList({ network, vehicles: all, live, now, filter, loading, failed, error, children, onFilter, onSelect }: VehicleListProps) {
  // Those on no line take nobody anywhere: they stay on the map only.
  const vehicles = network ? all.filter(({ route }) => route) : all
  const count = (type: FleetFilter) => type === 'all' ? vehicles.length : vehicles.filter(({ route }) => route?.type === type).length
  const visible = vehicles.filter(({ route }) => filter === 'all' || route?.type === filter)
  return (
    <>
      {children}
      <h2 className="section-title">Véhicules en circulation</h2>
      <div className="types" role="group" aria-label="Type de véhicule">
        {([['all', 'Tous'], ['Bus', 'Bus'], ['Tram', 'Trams']] as const).map(([type, label]) => (
          <button key={type} type="button" aria-pressed={filter === type} onClick={() => onFilter(type)}>{label} <small>{count(type)}</small></button>
        ))}
      </div>
      {error && <p className="notice" role="status">{error}</p>}
      <ul className="rows">
        {visible.map((vehicle) => {
          const next = vehicle.upcomingStops?.[0]
          const index = next && vehicle.tripId ? network?.tripStopsByTripId[vehicle.tripId]?.indexOf(next) ?? -1 : -1
          const time = network && vehicle.tripId && index >= 0 ? tripStopTimes(network, vehicle.tripId, now, live.get(vehicle.tripId))[index] : undefined
          const departure = vehicle.waiting ? nextDeparture(network, vehicle, live, now) : undefined, due = departure ?? (time?.skipped ? undefined : time?.dueAt)
          const detail = vehicle.signalLost ? 'Signal perdu' : vehicle.waiting ? departure ? 'Au terminus, départ à' : 'En pause au terminus' : vehicle.dwelling && vehicle.stopName ? `À quai · ${vehicle.stopName}` : next ? `Prochain : ${next.name}` : `Véhicule ${vehicle.label}`
          return <VehicleRow key={vehicle.id} id={vehicle.id} route={vehicle.route} routeId={vehicle.routeId} title={vehicle.destination ?? (vehicle.route ? vehicle.route.longName : 'Sans ligne')} detail={detail}
            time={due === undefined || vehicle.signalLost ? undefined : formatTime(due)} late={departure ? undefined : minutesLate(time)} onSelect={onSelect} />
        })}
      </ul>
      {!visible.length && <p className="empty">{loading ? 'Recherche des véhicules…' : failed ? 'Positions indisponibles pour le moment. Les arrêts et leurs horaires restent consultables sur la carte.' : 'Aucun véhicule en circulation ici pour le moment.'}</p>}
    </>
  )
}

type VehicleRowProps = { id: string; route?: Route; routeId?: string; title: string; detail: string; time?: string; late?: number; onSelect: (vehicleId: string) => void }
const VehicleRow = memo(function VehicleRow({ id, route, routeId, title, detail, time, late, onSelect }: VehicleRowProps) {
  return (
    <li>
      <button type="button" className="row" data-vehicle-kind={route?.type === 'Tram' ? 'tram' : 'bus'} onClick={() => onSelect(id)}>
        <RouteBadge route={route} fallback={routeId ?? '–'} />
        <span className="row-main"><strong>{title}</strong><small>{detail}</small></span>
        {time && <span className="row-time">{time}{late !== undefined && punctuality(late) !== 'onTime' && <small className="delay" data-state={punctuality(late)}>{late > 0 ? '+' : '−'}{Math.abs(late)} min</small>}</span>}
      </button>
    </li>
  )
})
