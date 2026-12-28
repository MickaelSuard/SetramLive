import { Star, X } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import type { StaticNetwork, Stop, Vehicle } from '../types/transit'
import type { LiveTrip } from '../utils/livePassages'
import { minutesLate, punctuality } from '../utils/punctuality'
import { getStopTransportKind } from '../utils/stopKind'
import { formatDay, formatTime, formatWait } from '../utils/time'
import { nextPassages } from '../utils/timetable'
import type { Passage } from '../utils/timetable'
import { stopsBeside } from '../utils/connections'
import { formatDistance, stationOf } from '../utils/nearby'
import { Delay } from './Delay'
import { Legend } from './Legend'
import { LineDots } from './LineDots'
import { RouteBadge } from './RouteBadge'
import { ShareButton } from './ShareButton'
import { TripEntry } from './TripSheet'
import { AlertNotes, TroubleBrief } from './Trouble'
import type { Troubles } from './Trouble'

const KINDS = { tram: 'Arrêt de tram', bus: 'Arrêt de bus', mixed: 'Arrêt de bus et de tram', unknown: 'Arrêt' }

/** An address may name a stop the operator has since removed. */
export function UnknownHead({ loading, title, onClose }: { loading: boolean; title: string; onClose: () => void }) {
  return (
    <div className="sheet-head">
      <div className="sheet-title"><h2>{loading ? 'Chargement…' : title}</h2></div>
      <button type="button" className="icon-button" aria-label="Fermer" onClick={onClose}><X size={20} aria-hidden="true" /></button>
    </div>
  )
}

/** Both ways of a stop may differ: say so rather than promise. */
function access(stop: Stop, network?: StaticNetwork) {
  const sides = network && stop.locationType === '1' ? network.stops.filter(({ parentStation }) => parentStation === stop.id).map(({ wheelchair }) => wheelchair) : [stop.wheelchair]
  const known = sides.filter((side) => side !== undefined)
  return !known.length ? undefined : known.every(Boolean) ? 'accessible en fauteuil' : known.some(Boolean) ? 'un seul quai accessible en fauteuil' : 'non accessible en fauteuil'
}

export function StopHead({ stop, network, kept, onKeep, onClose }: { stop: Stop; network?: StaticNetwork; kept: boolean; onKeep: () => void; onClose: () => void }) {
  const wheelchair = useMemo(() => access(stop, network), [stop, network]), [said, setSaid] = useState<string>()
  useEffect(() => { if (!said) return; const timer = window.setTimeout(() => setSaid(undefined), 3_000); return () => window.clearTimeout(timer) }, [said])
  return (
    <div className="sheet-head">
      <div className="sheet-title"><h2>{stop.parentStationName ?? stop.name}</h2><p>{KINDS[getStopTransportKind(stop)]}{wheelchair && `, ${wheelchair}`}</p></div>
      <button type="button" className="icon-button keep" aria-pressed={kept} aria-label="Garder dans mes arrêts" title={kept ? 'Retirer de mes arrêts' : 'Garder dans mes arrêts'} onClick={() => { onKeep(); setSaid(kept ? 'Retiré de Mes arrêts' : 'Ajouté à Mes arrêts') }}><Star size={22} aria-hidden="true" /></button>
      <span className="share-said keep-said" role="status">{said}</span>
      <ShareButton selection={{ kind: 'stop', id: stop.id }} title={`Arrêt ${stop.parentStationName ?? stop.name}`} />
      <button type="button" className="icon-button" aria-label="Fermer la fiche arrêt" onClick={onClose}><X size={20} aria-hidden="true" /></button>
    </div>
  )
}

type StopSheetProps = Troubles & { stop: Stop; network: StaticNetwork; vehicles: Vehicle[]; live: ReadonlyMap<string, LiveTrip>; now: number; onSelectVehicle: (vehicleId: string) => void; onSelectStop: (stopId: string) => void; onSelectLine: (routeId: string) => void; onGo: () => void }

export function StopSheet(props: StopSheetProps) {
  const { stop, network, now, onSelectStop, onGo } = props, minute = Math.floor(now / 60) * 60
  const sides = useMemo(() => { const station = stop.parentStation ?? stop.id; return [station, stop.id, ...network.stops.filter(({ parentStation }) => parentStation === station).map(({ id }) => id)] }, [network, stop])
  const beside = useMemo(() => stopsBeside(network, stationOf(network, stop), minute), [network, stop, minute])
  return (
    <>
      <TripEntry onOpen={onGo} label="Y aller" detail="Itinéraire depuis ta position" />
      <AlertNotes alerts={props.alerts} routeIds={stop.routeIds} stopIds={sides} />
      <Departures {...props} />
      {beside.length > 0 && (
        <section aria-label="Correspondances à pied">
          <h3 className="section-title">Autres lignes à deux pas</h3>
          <ul className="rows">{beside.map(({ stop: other, metres, routes }) => <li key={other.id}><button type="button" className="row" onClick={() => onSelectStop(other.id)}><span className="row-main"><strong>{other.name}</strong><LineDots routes={routes} /></span><small>{formatDistance(metres)}</small></button></li>)}</ul>
        </section>
      )}
    </>
  )
}

function Departures({ stop, network, vehicles, live, now, troubles, onSelectVehicle, onSelectLine }: StopSheetProps) {
  const groups = useMemo(() => nextPassages(network, stop.id, now, live), [network, stop.id, now, live])
  const vehicleOf = (passage: Passage) => vehicles.find((vehicle) => vehicle.tripId === passage.tripId && !vehicle.signalLost)

  if (!groups.length) return <p className="empty">{stop.routeIds.length ? 'Aucun départ prévu dans les horaires publiés.' : 'Aucune ligne ne dessert cet arrêt en ce moment.'}</p>
  return (
    <section aria-label="Prochains passages">
      <TroubleBrief network={network} routeIds={[...new Set(groups.map(({ routeId }) => routeId))]} troubles={troubles} onSelectLine={onSelectLine} />
      <h3 className="section-title">Prochains passages <Legend /></h3>
      <ul className="rows">
        {groups.map(({ key, routeId, headsign, passages, last, silent }) => {
          const [first, ...later] = passages
          const route = network.routesById[routeId]
          const unheard = Boolean(silent?.length) && <small className="last-one told">Aucune nouvelle {silent!.length > 1 ? 'des départs' : 'du départ'} de {silent!.map((passage, i) => <span key={passage.tripId}>{i > 0 && ', '}{formatTime(passage.dueAt)}</span>)}</small>
          if (!first) return <li key={key}><div className="row"><RouteBadge route={route} fallback={routeId} /><span className="row-main"><strong>{headsign ?? route?.longName ?? 'Destination non précisée'}</strong>{unheard}</span></div></li>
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
                {later.length > 0 && first !== last && <small>puis {later.map((passage, i) => <span key={passage.dueAt + passage.tripId}>{i > 0 && ', '}<Time passage={passage} /></span>)}</small>}
                {unheard}
                {last && (first === last ? <small className="last-one">C’est le dernier départ</small> : <small className="last">Dernier départ à <Time passage={last} /></small>)}
              </span>
              <span className="passage" data-live={first.live} data-canceled={first.canceled}>
                <strong><Time passage={first} /></strong>
                <small>{late !== undefined && punctuality(late) !== 'onTime' && <><s aria-label={`Prévu à ${formatTime(first.planned!)}`}>{formatTime(first.planned!)}</s> </>}{first.canceled ? 'supprimé' : troubles.has(routeId) && !first.live && !day ? 'non confirmé' : day ?? wait}</small>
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
