import { BellRing, Gauge, X } from 'lucide-react'
import { useMemo, useState } from 'react'
import type { StaticNetwork, TripStop, Vehicle } from '../types/transit'
import type { LiveTrip } from '../utils/livePassages'
import type { Held } from '../utils/service'
import { minutesLate, punctuality } from '../utils/punctuality'
import { linesAt } from '../utils/connections'
import type { Ride } from '../utils/ride'
import { formatAge, formatSpeed, formatTime, formatWait } from '../utils/time'
import { tripStopTimes } from '../utils/timetable'
import { Delay } from './Delay'
import { LineDots } from './LineDots'
import { RouteBadge } from './RouteBadge'
import { ShareButton } from './ShareButton'
import { StopCards } from './StopCards'
import { AlertNotes, TroubleBrief } from './Trouble'
import type { Troubles } from './Trouble'

export function VehicleHead({ vehicle, searching, late, departure, brief, onClose }: { vehicle?: Vehicle; searching?: boolean; late?: number; departure?: number; brief?: boolean; onClose: () => void }) {
  const tram = vehicle?.route?.type === 'Tram'
  const state = !vehicle || brief ? undefined : vehicle.signalLost ? `signal perdu, vu il y a ${formatAge(vehicle.timestamp)}`
    : vehicle.waiting ? departure ? `au terminus, départ à ${formatTime(departure)}` : 'en pause au terminus'
    : vehicle.dwelling && vehicle.stopName ? `à quai, ${vehicle.stopName}` : formatSpeed(vehicle.speed)
  return (
    <div className="sheet-head">
      {vehicle && <RouteBadge route={vehicle.route} fallback={vehicle.routeId ?? '–'} />}
      <div className="sheet-title">
        <h2>{vehicle ? vehicle.destination ?? vehicle.route?.longName ?? 'Sans ligne' : searching ? 'Recherche…' : 'Véhicule introuvable'}</h2>
        {vehicle && <p data-lost={vehicle.signalLost}>{tram ? 'Tram' : 'Bus'} {vehicle.label}{state && ` · ${state}`}{late !== undefined && <> · <Delay minutes={late} /></>}</p>}
      </div>
      {vehicle && !brief && <ShareButton selection={{ kind: 'vehicle', id: vehicle.id }} title={`${tram ? 'Tram' : 'Bus'} ${vehicle.route?.shortName ?? vehicle.label}${vehicle.destination ? ` vers ${vehicle.destination}` : ''}`} />}
      <button type="button" className="icon-button" aria-label="Fermer la fiche véhicule" onClick={onClose}><X size={20} aria-hidden="true" /></button>
    </div>
  )
}

type VehicleSheetProps = Troubles & { vehicle?: Vehicle; searching?: boolean; network?: StaticNetwork; held?: Held; live: ReadonlyMap<string, LiveTrip>; now: number; onSelectStop: (stopId: string) => void; onSelectLine: (routeId: string) => void; onCab?: () => void; /** Set while the visitor is in this very vehicle. */ ride: Ride | null; arrival?: number; onRide: (stop: TripStop) => void }

export function VehicleSheet({ onCab, searching, ride, arrival, onRide, onSelectLine, held, ...props }: VehicleSheetProps) {
  const [choosing, setChoosing] = useState(false)
  if (!props.vehicle) return <p className="empty">{searching ? 'Recherche du véhicule…' : 'Ce véhicule n’envoie plus sa position.'}</p>
  const ringable = !props.vehicle.signalLost && !props.vehicle.unplaced && Boolean(props.vehicle.tripId && props.vehicle.upcomingStops?.length)
  return (
    <>
      {props.vehicle.unplaced && <p className="notice">Position imprécise : il n’est pas affiché sur la carte pour l’instant.</p>}
      {props.vehicle.route && <AlertNotes alerts={props.alerts} routeIds={[props.vehicle.route.id]} />}
      {held && <p className="notice" role="status">Il n’avance plus depuis {held.minutes} min, vers {held.name}.</p>}
      {props.vehicle.route && props.network && <TroubleBrief network={props.network} routeIds={[props.vehicle.route.id]} troubles={props.troubles} onSelectLine={onSelectLine} />}
      {!props.vehicle.signalLost && !props.vehicle.unplaced && (
        <div className="cab-entries">
          {ringable && <button type="button" className="cab-entry" aria-pressed={choosing} onClick={() => setChoosing(!choosing)}><BellRing size={20} aria-hidden="true" /> {choosing ? 'Annuler' : ride ? 'Changer d’arrêt' : 'Sonner à mon arrêt'}</button>}
          {onCab && <button type="button" className="cab-entry quiet" onClick={onCab}><Gauge size={20} aria-hidden="true" /> Vue conducteur</button>}
        </div>
      )}
      {ringable && !choosing && <p className="ring-hint">{ride ? 'Garde l’appli ouverte à l’écran, sinon elle ne pourra pas sonner.' : `Tu es dans ce ${props.vehicle.route?.type === 'Tram' ? 'tram' : 'bus'} ? Le téléphone sonne un arrêt avant le tien.`}</p>}
      {choosing && <p className="notice plain" role="status">Touche l’arrêt où tu descends. Garde ensuite l’appli ouverte à l’écran, sinon elle ne pourra pas sonner.</p>}
      {ride && !choosing && props.network && arrival !== undefined && <OnArrival ride={ride} arrival={arrival} network={props.network} troubles={props.troubles} live={props.live} onSelectStop={props.onSelectStop} />}
      <NextStops {...props} vehicle={props.vehicle} goal={ride?.stop.sequence} onChoose={choosing ? (stop) => { setChoosing(false); onRide(stop) } : undefined} />
    </>
  )
}

const NEXT_DEPARTURES_AFTER = 60
/** What can be caught when getting off. */
function OnArrival({ ride, arrival, network, troubles, live, onSelectStop }: { ride: Ride; arrival: number; network: StaticNetwork; troubles: Troubles['troubles']; live: ReadonlyMap<string, LiveTrip>; onSelectStop: (stopId: string) => void }) {
  // A minute is close enough, and saves looking them up again at each prediction.
  const at = Math.floor(arrival / 60) * 60 + NEXT_DEPARTURES_AFTER, stop = network.stopsById[ride.stop.stationId], stops = useMemo(() => stop ? [{ stop }] : [], [stop])
  return stop && <section className="my-stops" aria-label="À l’arrivée"><h3 className="section-title">À ton arrivée, vers {formatTime(arrival)}</h3><StopCards stops={stops} network={network} troubles={troubles} live={live} now={at} arrival={arrival} onSelect={onSelectStop} /></section>
}

function NextStops({ vehicle, network, live, now, goal, onSelectStop, onChoose }: Pick<VehicleSheetProps, 'network' | 'live' | 'now' | 'onSelectStop'> & { vehicle: Vehicle; goal?: number; onChoose?: (stop: TripStop) => void }) {
  if (!vehicle.upcomingStops) return <p className="empty">{network ? 'Ce véhicule n’indique pas sa course : ses prochains arrêts ne sont pas connus.' : 'Chargement des arrêts…'}</p>
  if (!vehicle.upcomingStops.length) return <p className="empty">Fin de parcours.</p>
  const pattern = vehicle.tripId ? network?.tripStopsByTripId[vehicle.tripId] ?? [] : []
  const update = vehicle.tripId ? live.get(vehicle.tripId) : undefined
  const times = network && vehicle.tripId ? tripStopTimes(network, vehicle.tripId, now, update) : []
  const first = pattern.length - vehicle.upcomingStops.length
  const predicted = times.slice(first).some((time) => time?.live), doubt = times.slice(first).some((time) => time?.doubt)
  return (
    <section aria-label="Prochains arrêts">
      <h3 className="section-title">{onChoose ? 'Où descends-tu ?' : 'Prochains arrêts'} {doubt && !predicted ? <span className="source" data-live="false">Heures non confirmées</span> : <Source live={predicted} />}</h3>
      <ol className="stops" style={{ '--line': vehicle.route?.color } as React.CSSProperties}>
        {vehicle.upcomingStops.map((stop, i) => {
          const time = times[first + i]
          const late = minutesLate(time)
          return (
            <li key={`${stop.sequence}:${stop.stopId}`} data-goal={goal === stop.sequence}>
              <button type="button" onClick={() => onChoose ? onChoose(stop) : onSelectStop(stop.stationId)}>
                <span className="stop-name">{stop.name}{goal === stop.sequence && <small className="goal">Tu descends ici</small>}{network && <LineDots routes={linesAt(network, stop.stationId, now, vehicle.route?.id)} />}</span>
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
