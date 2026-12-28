import { MapPin, Route, Star } from 'lucide-react'

/** What people come for, in sight as soon as the site opens and whatever line is being looked at. */
export function QuickBar({ onTrip, onNear, onMine }: { onTrip: () => void; onNear: () => void; onMine: () => void }) {
  return (
    <nav className="quick" aria-label="Accès rapides">
      <button type="button" onClick={onTrip}><Route size={20} aria-hidden="true" />Itinéraire</button>
      <button type="button" onClick={onNear}><MapPin size={20} aria-hidden="true" />Autour de moi</button>
      <button type="button" onClick={onMine}><Star size={20} aria-hidden="true" />Mes arrêts</button>
    </nav>
  )
}
