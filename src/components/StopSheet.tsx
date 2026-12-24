import { X } from 'lucide-react'
import { useMemo } from 'react'
import type { StaticNetwork, Stop, Vehicle } from '../types/transit'
import type { LiveTrip } from '../utils/livePassages'
import { minutesLate, punctuality } from '../utils/punctuality'
import { getStopTransportKind } from '../utils/stopKind'
import { formatDay, formatTime, formatWait } from '../utils/time'
import { groupPassages, stopPassages } from '../utils/timetable'
import type { Passage } from '../utils/timetable'
import { Delay } from './Delay'
import { RouteBadge } from './RouteBadge'

const KINDS = { tram: 'Arrêt de tram', bus: 'Arrêt de bus', mixed: 'Arrêt de bus et de tram', unknown: 'Arrêt' }

export function StopHead({ stop, onClose }: { stop: Stop; onClose: () => void }) {
  return (
    <div className="sheet-head">
      <div className="sheet-title"><h2>{stop.parentStationName ?? stop.name}</h2><p>{KINDS[getStopTransportKind(stop)]}</p></div>
      <button type="button" className="icon-button" aria-label="Fermer la fiche arrêt" onClick={onClose}><X size={20} aria-hidden="true" /></button>
    </div>
  )
}

type StopSheetProps = { stop: Stop; network: StaticNetwork; vehicles: Vehicle[]; live: ReadonlyMap<string, LiveTrip>; now: number; onSelectVehicle: (vehicleId: string) => void }

export function StopSheet({ stop, network, vehicles, live, now, onSelectVehicle }: StopSheetProps) {
  const groups = useMemo(() => {
    const all = groupPassages(stopPassages(network, stop.id, now, live))
    // At night, or on a line that has stopped for the day, the next departures may be tomorrow's.
    const soon = all.filter(({ passages }) => passages[0].dueAt < now + 3 * 3600)
    if (soon.length) return soon
    // School and suburban lines can pause for whole holidays: name the day they resume.
    return (all.length ? all : groupPassages(stopPassages(network, stop.id, now, live, 21 * 86_400))).slice(0, 6)
  }, [network, stop.id, now, live])
  const vehicleOf = (passage: Passage) => vehicles.find((vehicle) => vehicle.tripId === passage.tripId && !vehicle.signalLost)

  if (!groups.length) return <p className="empty">{stop.routeIds.length ? 'Aucun départ prévu dans les horaires publiés.' : 'Aucune ligne ne dessert cet arrêt en ce moment.'}</p>
  return (
    <section aria-label="Prochains passages">
      <h3 className="section-title">Prochains passages <Legend /></h3>
      <ul className="rows">
        {groups.map(({ key, routeId, headsign, passages }) => {
          const [first, ...later] = passages
          const route = network.routesById[routeId]
          const vehicle = first.canceled ? undefined : vehicleOf(first)
          const day = formatDay(first.dueAt, now)
          const wait = formatWait(first.dueAt, now)
          const late = minutesLate(first)
          const content = (
            <>
              <RouteBadge route={route} fallback={routeId} />
              <span className="row-main">
                <strong>{headsign ?? route?.longName ?? 'Destination non précisée'}</strong>
                {late !== undefined && punctuality(late) !== 'onTime' && <small><Delay minutes={late} /></small>}
                <small>{later.length ? <>puis {later.map((passage, i) => <span key={passage.dueAt + passage.tripId}>{i > 0 && ', '}<Time passage={passage} /></span>)}</> : 'Dernier départ affiché'}</small>
              </span>
              <span className="passage" data-live={first.live} data-canceled={first.canceled}>
                <strong><Time passage={first} /></strong>
                <small>{late !== undefined && punctuality(late) !== 'onTime' && <><s aria-label={`Prévu à ${formatTime(first.planned!)}`}>{formatTime(first.planned!)}</s> </>}{first.canceled ? 'supprimé' : day ?? wait}</small>
              </span>
            </>
          )
          return (
            <li key={key}>
              {vehicle ? <button type="button" className="row" title="Suivre ce véhicule" onClick={() => onSelectVehicle(vehicle.id)}>{content}</button>
                : <div className="row">{content}</div>}
            </li>
          )
        })}
      </ul>
    </section>
  )
}

function Time({ passage }: { passage: Passage }) {
  return <time dateTime={new Date(passage.dueAt * 1000).toISOString()} data-live={passage.live} data-canceled={passage.canceled}>{formatTime(passage.dueAt)}</time>
}

function Legend() {
  return <span className="legend"><span className="source" data-live="true">Actualisé</span><span className="source" data-live="false">Prévu</span></span>
}
