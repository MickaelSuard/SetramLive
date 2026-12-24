import { memo } from 'react'
import type { ReactNode } from 'react'
import type { StaticNetwork, Vehicle } from '../types/transit'
import type { LiveTrip } from '../utils/livePassages'
import { minutesLate, punctuality } from '../utils/punctuality'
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
  error?: string
  children?: ReactNode
  onFilter: (filter: FleetFilter) => void
  onSelect: (vehicleId: string) => void
}

export function VehicleList({ network, vehicles, live, now, filter, loading, error, children, onFilter, onSelect }: VehicleListProps) {
  const count = (type: FleetFilter) => type === 'all' ? vehicles.length : vehicles.filter(({ route }) => route?.type === type).length
  const visible = vehicles.filter(({ route }) => filter === 'all' || route?.type === filter)
  return (
    <>
      <div className="types" role="group" aria-label="Type de véhicule">
        {([['all', 'Tous'], ['Bus', 'Bus'], ['Tram', 'Trams']] as const).map(([type, label]) => (
          <button key={type} type="button" aria-pressed={filter === type} onClick={() => onFilter(type)}>{label} <small>{count(type)}</small></button>
        ))}
      </div>
      {error && <p className="notice" role="status">{error}</p>}
      {children}
      <ul className="rows">
        {visible.map((vehicle) => {
          const next = vehicle.upcomingStops?.[0]
          const index = next && vehicle.tripId ? network?.tripStopsByTripId[vehicle.tripId]?.indexOf(next) ?? -1 : -1
          const time = network && vehicle.tripId && index >= 0 ? tripStopTimes(network, vehicle.tripId, now, live.get(vehicle.tripId))[index] : undefined
          return <VehicleRow key={vehicle.id} vehicle={vehicle} next={next?.name} time={time?.skipped || !time ? undefined : formatTime(time.dueAt)} late={minutesLate(time)} onSelect={onSelect} />
        })}
      </ul>
      {!visible.length && <p className="empty">{loading ? 'Recherche des véhicules…' : 'Aucun véhicule en circulation ici pour le moment.'}</p>}
    </>
  )
}

const VehicleRow = memo(function VehicleRow({ vehicle, next, time, late, onSelect }: { vehicle: Vehicle; next?: string; time?: string; late?: number; onSelect: (vehicleId: string) => void }) {
  return (
    <li>
      <button type="button" className="row" data-vehicle-kind={vehicle.route?.type === 'Tram' ? 'tram' : 'bus'} onClick={() => onSelect(vehicle.id)}>
        <RouteBadge route={vehicle.route} fallback={vehicle.routeId ?? '–'} />
        <span className="row-main">
          <strong>{vehicle.destination ?? (vehicle.route ? vehicle.route.longName : 'Sans ligne')}</strong>
          <small>{vehicle.signalLost ? 'Signal perdu' : vehicle.dwelling && vehicle.stopName ? `À quai · ${vehicle.stopName}` : next ? `Prochain : ${next}` : `Véhicule ${vehicle.label}`}</small>
        </span>
        {time && !vehicle.signalLost && <span className="row-time">{time}{late !== undefined && punctuality(late) !== 'onTime' && <small className="delay" data-state={punctuality(late)}>{late > 0 ? '+' : '−'}{Math.abs(late)} min</small>}</span>}
      </button>
    </li>
  )
})
