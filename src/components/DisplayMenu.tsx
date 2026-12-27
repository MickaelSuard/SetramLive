import { Layers } from 'lucide-react'
import { useEffect, useRef } from 'react'
import { DATASET_URL } from '../constants/endpoints'
import { useInstall } from '../hooks/useInstall'
import type { Theme } from '../hooks/useTheme'

type DisplayMenuProps = {
  mode: '2D' | '3D'
  canTilt: boolean
  showStops: boolean
  showRoutes: boolean
  onMode: (mode: '2D' | '3D') => void
  onToggleStops: () => void
  onToggleRoutes: () => void
  onReset: () => void
  theme: Theme
  onTheme: (theme: Theme) => void
  open: boolean
  onOpen: (open: boolean) => void
}

export function DisplayMenu({ mode, canTilt, showStops, showRoutes, onMode, onToggleStops, onToggleRoutes, onReset, theme, onTheme, open, onOpen: setOpen }: DisplayMenuProps) {
  const root = useRef<HTMLDivElement>(null)
  const { install, byHand } = useInstall()
  useEffect(() => {
    if (!open) return
    const close = (event: Event) => {
      if (event instanceof KeyboardEvent ? event.key === 'Escape' : !root.current?.contains(event.target as Node)) setOpen(false)
    }
    document.addEventListener('pointerdown', close)
    document.addEventListener('keydown', close)
    return () => { document.removeEventListener('pointerdown', close); document.removeEventListener('keydown', close) }
  }, [open, setOpen])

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
          <div className="segments" role="group" aria-label="Couleurs">
            {([['auto', 'Auto'], ['light', 'Clair'], ['dark', 'Sombre']] as const).map(([value, label]) => <button key={value} type="button" aria-pressed={theme === value} onClick={() => onTheme(value)}>{label}</button>)}
          </div>
          <label><span>Arrêts<small>visibles en zoomant</small></span><input type="checkbox" role="switch" checked={showStops} onChange={onToggleStops} /></label>
          <label><span>Tracés des lignes</span><input type="checkbox" role="switch" checked={showRoutes} onChange={onToggleRoutes} /></label>
          <button type="button" className="text-button" onClick={onReset}>Réinitialiser l’affichage</button>
          {install && <button type="button" className="text-button" onClick={install}>Ajouter à l’écran d’accueil</button>}
          {byHand && <p className="display-tip">Pour l’ouvrir comme une appli : bouton Partager de Safari, puis « Sur l’écran d’accueil ».</p>}
          <a href={DATASET_URL} target="_blank" rel="noreferrer"><span>Site indépendant<small>Source des données : SETRAM ↗</small></span></a>
        </div>
      )}
    </div>
  )
}
