import { MapPin, Star, X } from 'lucide-react'
import type { StaticNetwork, Stop } from '../types/transit'
import type { LiveTrip } from '../utils/livePassages'
import type { Trouble } from '../utils/service'
import { Legend } from './Legend'
import { StopCards } from './StopCards'

export function MyHead({ onClose }: { onClose: () => void }) {
  return (
    <div className="sheet-head">
      <div className="sheet-title"><h2>Mes arrêts</h2></div>
      <button type="button" className="icon-button" aria-label="Fermer mes arrêts" onClick={onClose}><X size={20} aria-hidden="true" /></button>
    </div>
  )
}

type MySheetProps = { stops: ReadonlyArray<{ stop: Stop }>; network?: StaticNetwork; troubles: ReadonlyMap<string, Trouble>; live: ReadonlyMap<string, LiveTrip>; now: number; onSelectStop: (stopId: string) => void; onNear: () => void }

export function MySheet({ stops, network, troubles, live, now, onSelectStop, onNear }: MySheetProps) {
  if (!network) return <p className="empty">Chargement des arrêts…</p>
  if (!stops.length) return (
    <div className="empty near-trouble">
      <p>Tu n’as pas encore d’arrêt gardé. Ouvre un arrêt, puis touche son étoile <Star size={17} aria-label="étoile" className="inline-icon" /> : ses prochains départs s’afficheront ici.</p>
      <button type="button" className="cab-entry" onClick={onNear}><MapPin size={20} aria-hidden="true" /> Voir les arrêts autour de moi</button>
    </div>
  )
  return (
    <section aria-label="Prochains départs">
      <h3 className="section-title">Prochains départs <Legend /></h3>
      <StopCards stops={stops} network={network} troubles={troubles} live={live} now={now} onSelect={onSelectStop} />
    </section>
  )
}
