import { Activity, Radio, TramFront } from 'lucide-react'
import { formatClock } from '../utils/time'

type HeaderProps = { vehicleCount: number; feedTimestamp?: number; isRefreshing: boolean; hasError: boolean }

export function Header({ vehicleCount, feedTimestamp, isRefreshing, hasError }: HeaderProps) {
  const status = hasError ? 'Flux indisponible' : feedTimestamp ? 'En direct' : 'Connexion…'
  return (
    <header className="setram-header glass">
      <div className="setram-brand">
        <div className="setram-brand-sign"><TramFront size={21} aria-hidden="true" /></div>
        <div><h1>SETRAM <em>Live</em></h1><p>Le Mans Métropole</p></div>
      </div>
      <div className="setram-header-context"><Radio size={16} aria-hidden="true" /><span>Carte du réseau</span></div>
      <div className="setram-live" data-offline={hasError}>
        <span className="setram-live-dot" data-refreshing={isRefreshing} aria-hidden="true" />
        <span><strong>{status}</strong><small>{feedTimestamp ? formatClock(feedTimestamp) : 'Positions GTFS-RT'}</small></span>
        <span className="setram-live-count" aria-label={`${vehicleCount} véhicules`}><Activity size={14} aria-hidden="true" /> {vehicleCount}</span>
      </div>
    </header>
  )
}
