import { ChevronRight, X } from 'lucide-react'
import { useMemo, useState } from 'react'
import type { Route, StaticNetwork } from '../types/transit'
import { lineDay } from '../utils/lines'
import type { LineCourse } from '../utils/lines'
import { linesAt } from '../utils/connections'
import { formatTime } from '../utils/time'
import { LineDots } from './LineDots'
import { LineRecordNote } from './PunctualSheet'
import { RouteBadge } from './RouteBadge'
import { ShareButton } from './ShareButton'

export function LineEntry({ route, onOpen }: { route: Route; onOpen: () => void }) {
  return (
    <button type="button" className="row entry" onClick={onOpen}>
      <RouteBadge route={route} />
      <span className="row-main"><strong>Fiche de la ligne</strong><small>Arrêts, premiers et derniers départs</small></span>
      <ChevronRight size={20} aria-hidden="true" />
    </button>
  )
}

export function LineHead({ id, route, loading, onClose }: { id: string; route?: Route; loading: boolean; onClose: () => void }) {
  return (
    <div className="sheet-head">
      {route && <RouteBadge route={route} />}
      <div className="sheet-title"><h2>{route ? route.longName : loading ? 'Chargement…' : 'Ligne introuvable'}</h2>{route && <p>{route.type === 'Tram' ? 'Ligne de tram' : 'Ligne de bus'}</p>}</div>
      {route && <ShareButton selection={{ kind: 'line', id }} title={`Ligne ${route.shortName}`} />}
      <button type="button" className="icon-button" aria-label="Fermer la fiche de la ligne" onClick={onClose}><X size={20} aria-hidden="true" /></button>
    </div>
  )
}

const dayName = new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', weekday: 'long', day: 'numeric', month: 'long' })
const nameOf = ({ headsign, from }: LineCourse) => `${headsign ?? 'Destination non précisée'}${from ? `, depuis ${from}` : ''}`

export function LineSheet({ route, network, now, running, onSelectStop, onShowVehicles }: { route: Route; network: StaticNetwork; now: number; running: number; onSelectStop: (stopId: string) => void; onShowVehicles: () => void }) {
  const day = useMemo(() => lineDay(network, route.id, now), [network, route.id, now])
  const [chosen, setChosen] = useState<string>()
  if (!day) return <p className="empty">Aucun départ dans les horaires publiés pour les trois prochaines semaines.</p>
  const course = day.courses.find(({ key }) => key === chosen) ?? day.courses[0]
  const when = day.shift === 0 ? 'Aujourd’hui' : day.shift === 1 ? 'Demain' : day.shift < 0 ? 'Cette nuit' : `Reprend ${dayName.format(day.noon * 1000)}`
  return (
    <>
      {running > 0 && <button type="button" className="row entry" onClick={onShowVehicles}><span className="row-main"><strong>{running === 1 ? '1 véhicule en ligne' : `${running} véhicules en ligne`}</strong><small>Voir où ils sont</small></span><ChevronRight size={20} aria-hidden="true" /></button>}
      <div className="line-ways">
        {day.courses.length > 2 ? (
          <label>Vers<select value={course.key} onChange={(event) => setChosen(event.target.value)}>{day.courses.map((one) => <option key={one.key} value={one.key}>{nameOf(one)}</option>)}</select></label>
        ) : day.courses.length === 2 ? (
          <div className="segments" role="group" aria-label="Destination">{day.courses.map((one) => <button key={one.key} type="button" aria-pressed={one === course} onClick={() => setChosen(one.key)}>{nameOf(one)}</button>)}</div>
        ) : <p>Vers <strong>{nameOf(course)}</strong></p>}
      </div>
      <dl className="line-facts">
        <div><dt>Premier départ</dt><dd>{formatTime(course.first)}</dd></div>
        <div><dt>Dernier départ</dt><dd>{formatTime(course.last)}</dd></div>
        <div><dt>{course.every ? 'En journée' : 'Départs'}</dt><dd>{course.every ? <>{course.every}<small> min</small></> : course.count}</dd></div>
      </dl>
      <LineRecordNote routeId={route.id} />
      <section aria-label="Arrêts de la ligne">
        <h3 className="section-title">{when}<span className="source" data-live="false">Premier et dernier passage</span></h3>
        {course.others > 0 && <p className="notice plain">{course.others === 1 ? `1 départ sur ${course.count} suit un autre parcours.` : `${course.others} départs sur ${course.count} suivent un autre parcours.`}</p>}
        <ol className="stops" style={{ '--line': route.color } as React.CSSProperties}>
          {course.stops.map(({ stop, first, last }) => (
            <li key={`${stop.sequence}:${stop.stopId}`}><button type="button" onClick={() => onSelectStop(stop.stationId)}>
              <span className="stop-name">{stop.name}<LineDots routes={linesAt(network, stop.stationId, now, route.id)} /></span>
              <span className="stop-time">{first === undefined ? <small>terminus</small> : first === last ? <strong>{formatTime(first)}</strong> : <><strong>{formatTime(first)}</strong><strong>{formatTime(last!)}</strong></>}</span>
            </button></li>
          ))}
        </ol>
      </section>
    </>
  )
}
