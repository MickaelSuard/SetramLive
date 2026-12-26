import { MapPin, Maximize, Minus, Plus } from 'lucide-react'

type MapControlsProps = { onZoomIn: () => void; onZoomOut: () => void; onRecenter: () => void; onNear: () => void }

export function MapControls({ onZoomIn, onZoomOut, onRecenter, onNear }: MapControlsProps) {
  return (
    <div className="map-controls">
      <button type="button" className="map-button" aria-label="Autour de moi" title="Autour de moi" onClick={onNear}><MapPin size={20} aria-hidden="true" /></button>
      <button type="button" className="map-button" aria-label="Voir tout le réseau" title="Voir tout le réseau" onClick={onRecenter}><Maximize size={20} aria-hidden="true" /></button>
      <button type="button" className="map-button map-zoom" aria-label="Zoomer" title="Zoomer" onClick={onZoomIn}><Plus size={20} aria-hidden="true" /></button>
      <button type="button" className="map-button map-zoom" aria-label="Dézoomer" title="Dézoomer" onClick={onZoomOut}><Minus size={20} aria-hidden="true" /></button>
    </div>
  )
}
