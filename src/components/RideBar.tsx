import { BellRing, TriangleAlert, X } from 'lucide-react'
import type { Route } from '../types/transit'
import type { Ride, RideState } from '../utils/ride'
import { formatTime } from '../utils/time'
import { RouteBadge } from './RouteBadge'

type RideBarProps = { ride: Ride; state: RideState; route?: Route; dueAt?: number; onOpen: () => void; onEnd: () => void }

/** Stays on the map until the visitor gets off. */
export function RideBar({ ride, state: { step, left }, route, dueAt, onOpen, onEnd }: RideBarProps) {
  const [label, strong] = step === 'next' ? ['Prochain arrêt', `Descends à ${ride.stop.name}`] : step === 'arrived' ? ['Tu es arrivé', ride.stop.name]
    : step === 'changed' ? ['Il change de parcours', `${ride.stop.name} n’est plus sûr`]
    : step === 'lost' ? ['Signal perdu, surveille tes arrêts', ride.stop.name] : [left ? `Descente dans ${left} arrêts` : 'À bord, descente à', ride.stop.name]
  return (
    <div className="ride" data-step={step} role="status">
      <button type="button" className="ride-open" onClick={onOpen}>
        {step === 'next' ? <BellRing size={24} aria-hidden="true" /> : step === 'changed' ? <TriangleAlert size={24} aria-hidden="true" /> : <RouteBadge route={route} />}
        <span className="row-main"><small>{label}</small><strong>{strong}</strong></span>
        {dueAt !== undefined && step !== 'arrived' && step !== 'changed' && <span className="ride-time">{formatTime(dueAt)}</span>}
      </button>
      <button type="button" className="icon-button" aria-label="Je suis descendu" title="Je suis descendu" onClick={onEnd}><X size={20} aria-hidden="true" /></button>
    </div>
  )
}
