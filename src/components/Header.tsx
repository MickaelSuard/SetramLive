import { TramFront } from 'lucide-react'
import { formatClock } from '../utils/time'

type HeaderProps = {
  vehicleCount: number
  feedTimestamp?: number
  isRefreshing: boolean
  hasError: boolean
}

export function Header({ vehicleCount, feedTimestamp, isRefreshing, hasError }: HeaderProps) {
  const status = hasError ? 'Flux indisponible' : feedTimestamp ? 'En direct' : 'Connexion…'
  return (
    <header className="setram-header">
      <div className="setram-brand">
        <div className="setram-brand-sign"><TramFront size={24} aria-hidden="true" /></div>
        <div><p>LE MANS / MOBILITÉS</p><h1>SETRAM <em>Live</em></h1></div>
      </div>
      <div className="setram-live" data-offline={hasError}>
        <span className="setram-live-dot" data-refreshing={isRefreshing} aria-hidden="true" />
        <span><strong>{status}</strong><small>{vehicleCount} véhicules{feedTimestamp ? ` · ${formatClock(feedTimestamp)}` : ''}</small></span>
      </div>
    </header>
  )
}
