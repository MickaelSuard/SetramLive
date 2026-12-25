import { Gauge, X } from 'lucide-react'
import type { StaticNetwork, Vehicle } from '../types/transit'
import type { LiveTrip } from '../utils/livePassages'
import { minutesLate, punctuality } from '../utils/punctuality'
import { formatAge, formatSpeed, formatTime, formatWait } from '../utils/time'
import { tripStopTimes } from '../utils/timetable'
import { Delay } from './Delay'
import { RouteBadge } from './RouteBadge'

export function VehicleHead({ vehicle, searching, late, departure, brief, onClose }: { vehicle?: Vehicle; searching?: boolean; late?: number; departure?: number; brief?: boolean; onClose: () => void }) {
  const tram = vehicle?.route?.type === 'Tram'
  const state = !vehicle || brief ? undefined : vehicle.signalLost ? `signal perdu, vu il y a ${formatAge(vehicle.timestamp)}`
    : vehicle.waiting ? departure ? `au terminus, départ à ${formatTime(departure)}` : 'en attente au terminus'
    : vehicle.dwelling && vehicle.stopName ? `à quai, ${vehicle.stopName}` : formatSpeed(vehicle.speed)
  return (
    <div className="sheet-head">
      {vehicle && <RouteBadge route={vehicle.route} fallback={vehicle.routeId ?? '–'} />}
      <div className="sheet-title">
        <h2>{vehicle ? vehicle.destination ?? vehicle.route?.longName ?? 'Sans ligne' : searching ? 'Recherche…' : 'Véhicule introuvable'}</h2>
        {vehicle && <p data-lost={vehicle.signalLost}>{tram ? 'Tram' : 'Bus'} {vehicle.label}{state && ` · ${state}`}{late !== undefined && <> · <Delay minutes={late} /></>}</p>}
      </div>
      <button type="button" className="icon-button" aria-label="Fermer la fiche véhicule" onClick={onClose}><X size={20} aria-hidden="true" /></button>
    </div>
  )
}

type VehicleSheetProps = { vehicle?: Vehicle; searching?: boolean; network?: StaticNetwork; live: ReadonlyMap<string, LiveTrip>; now: number; onSelectStop: (stopId: string) => void; onCab?: () => void }

export function VehicleSheet({ onCab, searching, ...props }: VehicleSheetProps) {
  if (!props.vehicle) return <p className="empty">{searching ? 'Recherche du véhicule…' : 'Ce véhicule n’envoie plus sa position.'}</p>
  return (
    <>
      {props.vehicle.unplaced && <p className="notice">Position imprécise : il n’est pas affiché sur la carte pour l’instant.</p>}
      {onCab && !props.vehicle.signalLost && !props.vehicle.unplaced && <button type="button" className="cab-entry" onClick={onCab}><Gauge size={20} aria-hidden="true" /> Vue conducteur</button>}
      <NextStops {...props} vehicle={props.vehicle} />
    </>
  )
}

function NextStops({ vehicle, network, live, now, onSelectStop }: Omit<VehicleSheetProps, 'vehicle' | 'searching' | 'onCab'> & { vehicle: Vehicle }) {
  if (!vehicle.upcomingStops) return <p className="empty">{network ? 'Ce véhicule n’indique pas sa course : ses prochains arrêts ne sont pas connus.' : 'Chargement des arrêts…'}</p>
  if (!vehicle.upcomingStops.length) return <p className="empty">Fin de parcours.</p>
  const pattern = vehicle.tripId ? network?.tripStopsByTripId[vehicle.tripId] ?? [] : []
  const update = vehicle.tripId ? live.get(vehicle.tripId) : undefined
  const times = network && vehicle.tripId ? tripStopTimes(network, vehicle.tripId, now, update) : []
  const first = pattern.length - vehicle.upcomingStops.length
  const predicted = times.slice(first).some((time) => time?.live)
  return (
    <section aria-label="Prochains arrêts">
      <h3 className="section-title">Prochains arrêts <Source live={predicted} /></h3>
      <ol className="stops" style={{ '--line': vehicle.route?.color } as React.CSSProperties}>
        {vehicle.upcomingStops.map((stop, i) => {
          const time = times[first + i]
          const late = minutesLate(time)
          return (
            <li key={`${stop.sequence}:${stop.stopId}`}>
              <button type="button" onClick={() => onSelectStop(stop.stationId)}>
                <span className="stop-name">{stop.name}</span>
                {time?.skipped ? <span className="stop-time"><small>non desservi</small></span> : time && (
                  <span className="stop-time" data-live={time.live}>
                    {i < 4 && formatWait(time.dueAt, now) && <small>{formatWait(time.dueAt, now)}</small>}
                    {late !== undefined && punctuality(late) !== 'onTime' && <s aria-label={`Prévu à ${formatTime(time.planned!)}`}>{formatTime(time.planned!)}</s>}
                    <strong>{formatTime(time.dueAt)}</strong>
                  </span>
                )}
              </button>
            </li>
          )
        })}
      </ol>
    </section>
  )
}

export function Source({ live }: { live: boolean }) {
  return <span className="source" data-live={live}>{live ? 'Actualisé' : 'Horaires prévus'}</span>
}
