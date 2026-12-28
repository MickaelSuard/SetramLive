import { ChevronRight, Flag, X } from 'lucide-react'
import { useMemo, useState } from 'react'
import type { StaticNetwork, Vehicle } from '../types/transit'
import type { LiveTrip } from '../utils/livePassages'
import { raceStandings } from '../utils/race'
import type { Racer } from '../utils/race'
import { RouteBadge } from './RouteBadge'

type Category = 'all' | 'Tram' | 'Bus'
const decimal = new Intl.NumberFormat('fr-FR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })

export function RaceEntry({ onOpen }: { onOpen: () => void }) {
  return (
    <button type="button" className="row entry race-entry" onClick={onOpen}>
      <Flag size={20} aria-hidden="true" />
      <span className="row-main"><strong>Grand Prix du Mans</strong><small>Pour s’amuser : les plus rapides</small></span>
      <ChevronRight size={20} aria-hidden="true" />
    </button>
  )
}

export function RaceHead({ onClose }: { onClose: () => void }) {
  return (
    <div className="sheet-head race-head">
      <div className="sheet-title"><h2>Grand Prix du Mans</h2><p>Vitesse moyenne depuis le départ, arrêts compris</p></div>
      <button type="button" className="icon-button" aria-label="Fermer le Grand Prix" onClick={onClose}><X size={20} aria-hidden="true" /></button>
    </div>
  )
}

type RaceSheetProps = { network?: StaticNetwork; vehicles: Vehicle[]; live: ReadonlyMap<string, LiveTrip>; now: number; onSelectVehicle: (vehicleId: string) => void }

export function RaceSheet({ network, vehicles, live, now, onSelectVehicle }: RaceSheetProps) {
  const [category, setCategory] = useState<Category>('all')
  const everyone = useMemo(() => network ? raceStandings(network, vehicles, live, now) : [], [network, vehicles, live, now])
  const racers = category === 'all' ? everyone : everyone.filter(({ vehicle }) => vehicle.route?.type === category)
  const leader = racers[0]
  return (
    <section aria-label="Classement">
      <div className="segments race-classes" role="group" aria-label="Catégorie">
        {([['all', 'Général'], ['Tram', 'Trams'], ['Bus', 'Bus']] as const).map(([value, label]) => (
          <button key={value} type="button" aria-pressed={category === value} onClick={() => setCategory(value)}>{label}</button>
        ))}
      </div>
      {!leader ? <p className="empty">{network && live.size ? 'Personne n’a encore assez roulé pour être classé.' : 'Les horaires de passage n’arrivent pas : pas de classement pour l’instant.'}</p> : (
        <>
          <ol className="podium">
            {racers.slice(0, 3).map((racer, i) => (
              <li key={racer.vehicle.id} data-place={i + 1}>
                <button type="button" onClick={() => onSelectVehicle(racer.vehicle.id)}>
                  <RouteBadge route={racer.vehicle.route} fallback={racer.vehicle.routeId} />
                  <span className="podium-name">{racer.vehicle.destination ?? name(racer)}</span>
                  <span className="podium-step"><b>{i + 1}</b><strong>{decimal.format(racer.kmh)}</strong><small>km/h</small></span>
                </button>
              </li>
            ))}
          </ol>
          <ol className="rows" start={4}>
            {racers.slice(3).map((racer, i) => (
              <li key={racer.vehicle.id}>
                <button type="button" className="row" onClick={() => onSelectVehicle(racer.vehicle.id)}>
                  <span className="race-place">{i + 4}</span>
                  <RouteBadge route={racer.vehicle.route} fallback={racer.vehicle.routeId} />
                  <span className="row-main"><strong>{racer.vehicle.destination ?? name(racer)}</strong>
                    <small>{racer.vehicle.dwelling && racer.vehicle.stopName ? `Au stand · ${racer.vehicle.stopName}` : `${name(racer)} · ${decimal.format(racer.km)} km`}</small></span>
                  <span className="passage"><strong>{decimal.format(racer.kmh)}</strong><small>−{decimal.format(leader.kmh - racer.kmh)}</small></span>
                </button>
              </li>
            ))}
          </ol>
          <p className="empty">Classés après 1,5 km et 5 min de trajet.</p>
        </>
      )}
    </section>
  )
}

function name({ vehicle }: Racer) { return `${vehicle.route?.type === 'Tram' ? 'Tram' : 'Bus'} ${vehicle.label}` }
