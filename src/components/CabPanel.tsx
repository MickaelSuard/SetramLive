import { X } from 'lucide-react'
import { useEffect } from 'react'
import type { Vehicle } from '../types/transit'
import { RouteBadge } from './RouteBadge'

/** What the driver would read: line, next stop, speed. */
export function CabPanel({ vehicle, onExit }: { vehicle: Vehicle; onExit: () => void }) {
  useEffect(() => {
    const leave = (event: KeyboardEvent) => { if (event.key === 'Escape') onExit() }
    document.addEventListener('keydown', leave)
    return () => document.removeEventListener('keydown', leave)
  }, [onExit])
  const next = vehicle.upcomingStops?.[0]?.name
  return (
    <div className="cab" role="group" aria-label="Vue conducteur">
      <RouteBadge route={vehicle.route} fallback={vehicle.routeId ?? '–'} />
      <span className="cab-stop"><small>{vehicle.dwelling ? 'À quai' : next ? 'Prochain arrêt' : 'Direction'}</small>
        <strong>{(vehicle.dwelling ? vehicle.stopName : undefined) ?? next ?? vehicle.destination ?? 'Terminus'}</strong></span>
      <span className="cab-speed"><strong>{vehicle.dwelling ? 0 : Math.round(vehicle.speed ?? 0)}</strong><small>km/h</small></span>
      <button type="button" className="icon-button" aria-label="Quitter la vue conducteur" onClick={onExit}><X size={22} aria-hidden="true" /></button>
    </div>
  )
}
