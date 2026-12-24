import { Layers } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { DATASET_URL } from '../constants/endpoints'

type DisplayMenuProps = {
  mode: '2D' | '3D'
  canTilt: boolean
  showStops: boolean
  showRoutes: boolean
  onMode: (mode: '2D' | '3D') => void
  onToggleStops: () => void
  onToggleRoutes: () => void
  onReset: () => void
}

export function DisplayMenu({ mode, canTilt, showStops, showRoutes, onMode, onToggleStops, onToggleRoutes, onReset }: DisplayMenuProps) {
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const close = (event: Event) => {
      if (event instanceof KeyboardEvent ? event.key === 'Escape' : !root.current?.contains(event.target as Node)) setOpen(false)
    }
    document.addEventListener('pointerdown', close)
    document.addEventListener('keydown', close)
    return () => { document.removeEventListener('pointerdown', close); document.removeEventListener('keydown', close) }
  }, [open])

  return (
    <div ref={root} className="display">
      <button type="button" className="map-button" aria-label="Affichage de la carte" aria-expanded={open} aria-controls="display-menu" onClick={() => setOpen(!open)}>
        <Layers size={20} aria-hidden="true" />
      </button>
      {open && (
        <div id="display-menu" className="display-menu">
          <div className="segments" role="group" aria-label="Perspective de la carte">
            {(['2D', '3D'] as const).map((value) => (
              <button key={value} type="button" aria-pressed={(canTilt ? mode : '2D') === value} disabled={!canTilt && value === '3D'} onClick={() => onMode(value)}>{value}</button>
            ))}
          </div>
          <label><span>Arrêts<small>visibles en zoomant</small></span><input type="checkbox" role="switch" checked={showStops} onChange={onToggleStops} /></label>
          <label><span>Tracés des lignes</span><input type="checkbox" role="switch" checked={showRoutes} onChange={onToggleRoutes} /></label>
          <button type="button" className="text-button" onClick={onReset}>Réinitialiser l’affichage</button>
          <a href={DATASET_URL} target="_blank" rel="noreferrer"><span>Site indépendant<small>Source des données : SETRAM ↗</small></span></a>
        </div>
      )}
    </div>
  )
}
