import { TramFront } from 'lucide-react'
import { formatClock } from '../utils/time'

type HeaderProps = { feedTimestamp?: number; isRefreshing: boolean; hasError: boolean }

export function Header({ feedTimestamp, isRefreshing, hasError }: HeaderProps) {
  const status = hasError ? 'Flux indisponible' : feedTimestamp ? 'En direct' : 'Connexion…'
  return (
    <header className="setram-header glass">
      <div className="setram-brand">
        <div className="setram-brand-sign"><TramFront size={21} aria-hidden="true" /></div>
        <div><h1>SETRAM <em>Live</em></h1><p>Le Mans Métropole</p></div>
      </div>

      <div className="setram-live" data-offline={hasError}>
        <span className="setram-live-dot" data-refreshing={isRefreshing} aria-hidden="true" />
        <strong>{status}</strong>{feedTimestamp && <small>{formatClock(feedTimestamp)}</small>}
      </div>
    </header>
  )
}
