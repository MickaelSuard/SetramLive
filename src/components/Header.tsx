import { TramFront } from 'lucide-react'
import { APP_NAME, APP_TAGLINE } from '../constants/brand'

/** `status` is given only when something is wrong. */
export function Header({ status }: { status?: string }) {
  return (
    <header className="setram-header">
      <div className="setram-brand">
        <div className="setram-brand-sign"><TramFront size={21} aria-hidden="true" /></div>
        <div><h1>{APP_NAME}</h1><p>{APP_TAGLINE}</p></div>
      </div>
      {status && <div className="setram-live"><span className="setram-live-dot" aria-hidden="true" /><strong>{status}</strong></div>}
    </header>
  )
}
