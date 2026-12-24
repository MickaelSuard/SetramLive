import { TramFront } from 'lucide-react'
import { formatClock } from '../utils/time'

type HeaderProps = { status: string; note?: string; feedTimestamp?: number; isRefreshing: boolean; hasError: boolean }

export function Header({ feedTimestamp, isRefreshing, hasError, status, note }: HeaderProps) {
  return (
    <header className="setram-header">
      <div className="setram-brand">
        <div className="setram-brand-sign"><TramFront size={21} aria-hidden="true" /></div>
        <div><h1>SETRAM <em>Live</em></h1><p>Le Mans Métropole</p></div>
      </div>

      <div className="setram-live" data-offline={hasError}>
        <span className="setram-live-dot" data-refreshing={isRefreshing} aria-hidden="true" />
        <strong>{status}</strong>{feedTimestamp && <small>{formatClock(feedTimestamp)}</small>}
        {note && <small>· {note}</small>}
      </div>
    </header>
  )
}
