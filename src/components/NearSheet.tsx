import { ChevronRight, MapPin, X } from 'lucide-react'
import { useMemo } from 'react'
import type { MyPlace } from '../hooks/useMyPlace'
import type { StaticNetwork } from '../types/transit'
import type { LiveTrip } from '../utils/livePassages'
import type { Trouble } from '../utils/service'
import { formatDistance, stopsAround, WALK_M } from '../utils/nearby'
import { StopCards } from './StopCards'
import { Legend } from './Legend'

export function NearEntry({ onOpen }: { onOpen: () => void }) {
  return (
    <button type="button" className="row entry" onClick={onOpen}>
      <MapPin size={20} aria-hidden="true" />
      <span className="row-main"><strong>Autour de moi</strong><small>Les arrêts proches et leurs départs</small></span>
      <ChevronRight size={20} aria-hidden="true" />
    </button>
  )
}

export function NearHead({ place, onClose }: { place: MyPlace; onClose: () => void }) {
  const rough = place.position && place.position.accuracy > 150
  return (
    <div className="sheet-head">
      <div className="sheet-title"><h2>Autour de moi</h2><p>{rough ? `Position approximative, à ${formatDistance(place.position!.accuracy)} près` : 'Ta position exacte reste sur ton appareil'}</p></div>
      <button type="button" className="icon-button" aria-label="Fermer les arrêts autour de moi" onClick={onClose}><X size={20} aria-hidden="true" /></button>
    </div>
  )
}

type NearSheetProps = { place: MyPlace; network?: StaticNetwork; troubles: ReadonlyMap<string, Trouble>; live: ReadonlyMap<string, LiveTrip>; now: number; onSelectStop: (stopId: string) => void }

export function NearSheet({ place: { anchor, trouble, retry }, network, troubles, live, now, onSelectStop }: NearSheetProps) {
  const around = useMemo(() => network && anchor ? stopsAround(network, anchor) : undefined, [network, anchor])
  if (!anchor) return trouble ? (
    <div className="empty near-trouble" role="status">
      <p>{trouble === 'denied' ? 'La position est bloquée pour ce site. Autorise-la dans les réglages de ton navigateur, puis réessaie.' : 'Ton appareil n’arrive pas à donner sa position.'}</p>
      <button type="button" className="cab-entry" onClick={retry}>Réessayer</button>
    </div>
  ) : <p className="empty" role="status">Recherche de ta position…</p>
  if (!around || !network) return <p className="empty">Chargement des arrêts…</p>
  if (around.away) return <p className="empty">{around.nearest === undefined ? 'Aucun arrêt connu pour le moment.' : `Tu es à ${formatDistance(around.nearest)} de l’arrêt le plus proche. Reviens ici une fois au Mans.`}</p>
  return (
    <section aria-label="Arrêts proches">
      <h3 className="section-title">Prochains départs <Legend /></h3>
      {around.nearest! > WALK_M && <p className="notice">Aucun arrêt à moins de {formatDistance(WALK_M)}. Voici les plus proches.</p>}
      <StopCards stops={around.stops} network={network} troubles={troubles} live={live} now={now} onSelect={onSelectStop} />
      <p className="empty">Distances à vol d’oiseau. L’étoile sur la fiche d’un arrêt le garde dans Mes arrêts.</p>
    </section>
  )
}
