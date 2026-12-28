import { ChevronRight, Clock, X } from 'lucide-react'
import { useMemo } from 'react'
import records from '../constants/punctuality.json'
import type { Route, StaticNetwork, Vehicle } from '../types/transit'
import { punctualityNow, recordedDays, share } from '../utils/lineRecord'
import type { LineRecord, Records } from '../utils/lineRecord'
import type { LiveTrip } from '../utils/livePassages'
import { RouteBadge } from './RouteBadge'

const { days, lines }: Records = records

export function PunctualEntry({ onOpen }: { onOpen: () => void }) {
  return (
    <button type="button" className="row entry" onClick={onOpen}>
      <Clock size={20} aria-hidden="true" />
      <span className="row-main"><strong>Ponctualité</strong><small>Maintenant, et ligne par ligne</small></span>
      <ChevronRight size={20} aria-hidden="true" />
    </button>
  )
}

export function PunctualHead({ onClose }: { onClose: () => void }) {
  return (
    <div className="sheet-head">
      <div className="sheet-title"><h2>Ponctualité</h2><p>À l’heure : moins de 2 min de retard, et pas en avance</p></div>
      <button type="button" className="icon-button" aria-label="Fermer la ponctualité" onClick={onClose}><X size={20} aria-hidden="true" /></button>
    </div>
  )
}

function Bar({ onTime, early, late }: Pick<LineRecord, 'onTime' | 'early' | 'late'>) {
  const all = onTime + early + late
  return <span className="punctual-bar" role="img" aria-label={`${share(onTime, all)} % à l’heure, ${share(early, all)} % en avance, ${share(late, all)} % en retard`}><i data-state="onTime" style={{ flexGrow: onTime }} /><i data-state="early" style={{ flexGrow: early }} /><i data-state="late" style={{ flexGrow: late }} /></span>
}

export function PunctualSheet({ network, vehicles, live, now, onSelectLine }: { network?: StaticNetwork; vehicles: Vehicle[]; live: ReadonlyMap<string, LiveTrip>; now: number; onSelectLine: (routeId: string) => void }) {
  const current = useMemo(() => network && punctualityNow(network, vehicles, live, now), [network, vehicles, live, now])
  const ranked = useMemo(() => Object.entries(lines).flatMap(([id, one]): Array<[Route, LineRecord]> => { const route = network?.routesById[id]; return route ? [[route, one]] : [] }).sort(([, a], [, b]) => b.onTime / b.calls - a.onTime / a.calls), [network])
  const total = current?.total
  return (
    <>
      <section aria-label="En ce moment" className="punctual-now">
        <h3 className="section-title">En ce moment</h3>
        {!total?.all ? <p className="empty">Aucun véhicule n’annonce son horaire pour l’instant.</p> : (
          <div className="punctual-total">
            <strong>{total.onTime} sur {total.all}</strong><span>{total.all > 1 ? 'véhicules' : 'véhicule'} à l’heure</span>
            <Bar {...total} />
            <p className="punctual-key"><span data-state="onTime">à l’heure {total.onTime}</span><span data-state="early">en avance {total.early}</span><span data-state="late">en retard {total.late}</span></p>
          </div>
        )}
      </section>
      <section aria-label="Ligne par ligne">
        <h3 className="section-title">Mesuré {recordedDays(days)}</h3>
        <ul className="rows">
          {ranked.map(([route, one]) => (
            <li key={route.id}><button type="button" className="row" onClick={() => onSelectLine(route.id)}>
              <RouteBadge route={route} />
              <span className="row-main"><Bar {...one} /><small className="told">{one.worst < 2 ? 'Presque jamais en retard' : `Retard : moins de ${one.worst + 1} min, 9 fois sur 10`}</small></span>
              <span className="punctual-share"><strong>{share(one.onTime, one.calls)}</strong> %<small>à l’heure</small></span>
            </button></li>
          ))}
        </ul>
        <p className="empty">D’après les heures de passage annoncées par le réseau, relevées juste avant chaque arrêt. {days.length < 5 && 'Peu de jours sont mesurés pour l’instant : l’ordre des lignes peut changer.'}</p>
      </section>
    </>
  )
}

export function LineRecordNote({ routeId }: { routeId: string }) {
  const one = lines[routeId]
  return one ? <p className="line-record"><Bar {...one} /><span><strong>{share(one.onTime, one.calls)} %</strong> à l’heure, mesuré {recordedDays(days)}</span></p> : null
}
