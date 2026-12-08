import { ChevronDown, ChevronUp, MapPin, RouteIcon, Search, SlidersHorizontal } from 'lucide-react'
import { useMemo, useState } from 'react'
import type { LoadStatus, StaticNetwork, Vehicle } from '../types/transit'

import { VehicleCard } from './VehicleCard'

type FleetPanelProps = {
  network?: StaticNetwork
  networkStatus: LoadStatus
  networkError?: string
  vehicles: Vehicle[]
  allVehicles: Vehicle[]
  selectedRouteId: string | null
  selectedVehicleId: string | null
  showStops: boolean
  showRoutes: boolean

  realtimeError?: string
  filter: FleetFilter
  onFilter: (filter: FleetFilter) => void
  onSelectRoute: (routeId: string | null) => void
  onSelectVehicle: (vehicleId: string) => void
  onToggleStops: () => void
  onToggleRoutes: () => void
}

export type FleetFilter = 'all' | 'Bus' | 'Tram'

export function FleetPanel(props: FleetPanelProps) {
  const { network, networkStatus, networkError, vehicles, allVehicles, selectedRouteId, selectedVehicleId, showStops,
    showRoutes, realtimeError, filter, onFilter, onSelectRoute, onSelectVehicle, onToggleStops, onToggleRoutes } = props
  const [query, setQuery] = useState('')
  const [collapsed, setCollapsed] = useState(() => window.matchMedia('(max-width: 740px)').matches)
  const [showOptions, setShowOptions] = useState(false)
  const routeOptions = useMemo(() => network?.routes ?? Array.from(new Map(allVehicles.flatMap(({ routeId, route }) => routeId
    ? [[routeId, { id: routeId, shortName: route?.shortName ?? routeId, longName: route?.longName ?? 'Ligne temps réel' }] as const] : [])).values()), [network, allVehicles])
  const counts = useMemo(() => ({ all: vehicles.length, Bus: vehicles.filter((v) => v.route?.type === 'Bus').length,
    Tram: vehicles.filter((v) => v.route?.type === 'Tram').length }), [vehicles])
  const visible = useMemo(() => {
    const search = normalize(query.trim())
    return vehicles.filter((vehicle) => (filter === 'all' || vehicle.route?.type === filter)
      && (!search || [vehicle.label, vehicle.route?.shortName, vehicle.route?.longName, vehicle.stopName].some((item) => item && normalize(item).includes(search))))
  }, [vehicles, filter, query])

  return (
    <aside className="setram-fleet glass" aria-label="Lignes et véhicules" data-collapsed={collapsed}>
      <h2>
        <button type="button" className="fleet-heading" aria-controls="setram-fleet-body" aria-expanded={!collapsed}
          aria-label={collapsed ? 'Déplier les véhicules' : 'Replier les véhicules'} onClick={() => setCollapsed((value) => !value)}>
          <span>Véhicules <small>{visible.length}</small></span>
          {collapsed ? <ChevronUp size={18} aria-hidden="true" /> : <ChevronDown size={18} aria-hidden="true" />}
        </button>
      </h2>
      <div id="setram-fleet-body" className="fleet-body" hidden={collapsed}>
        <div className="fleet-filters">
          <div className="fleet-tabs" role="group" aria-label="Type de véhicule">
            {([['all', 'Tous'], ['Bus', 'Bus'], ['Tram', 'Tram']] as const).map(([key, label]) => (
              <button key={key} type="button" aria-pressed={filter === key} onClick={() => onFilter(key)}>
                <span>{label}</span><small>{counts[key]}</small>
              </button>
            ))}
          </div>
          <button type="button" className="fleet-options-toggle" aria-controls="setram-fleet-options" aria-expanded={showOptions} onClick={() => setShowOptions(value => !value)}>
            <SlidersHorizontal size={15} aria-hidden="true" /> Filtres et affichage
          </button>
          <div className="fleet-options" id="setram-fleet-options" data-expanded={showOptions}>
          <div className="fleet-inputs">
            <label className="fleet-field"><Search size={16} aria-hidden="true" /><span className="sr-only">Filtrer les véhicules du réseau</span>
              <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Véhicule ou arrêt" /></label>
            <label className="fleet-field"><RouteIcon size={16} aria-hidden="true" /><span className="sr-only">Ligne</span>
              <select value={selectedRouteId ?? ''} onChange={(event) => onSelectRoute(event.target.value || null)}>
                <option value="">Toutes les lignes</option>
                {routeOptions.map((route) => <option key={route.id} value={route.id}>{route.shortName} · {route.longName}</option>)}
              </select></label>
          </div>
          <div className="fleet-layers" role="group" aria-label="Couches du réseau">
            <button type="button" aria-pressed={showStops} onClick={onToggleStops}><MapPin size={15} aria-hidden="true" /> Arrêts</button>
            <button type="button" aria-pressed={showRoutes} onClick={onToggleRoutes}><RouteIcon size={15} aria-hidden="true" /> Tracés</button>
          </div>
          </div>
        </div>
        {(realtimeError || networkError) && <p className="fleet-error" role="status">{realtimeError ?? networkError}</p>}
        <div className="fleet-list" tabIndex={0} aria-label="Véhicules visibles">
          {visible.map((vehicle) => <VehicleCard key={vehicle.id} vehicle={vehicle} selected={vehicle.id === selectedVehicleId} onSelect={onSelectVehicle} />)}
          {!visible.length && <p className="fleet-empty">{networkStatus === 'loading' && counts.all === 0 ? 'Connexion au réseau…' : 'Aucun véhicule dans ce filtre.'}</p>}
        </div>

      </div>
    </aside>
  )
}

function normalize(value: string) { return value.toLocaleLowerCase('fr').normalize('NFD').replace(/\p{Diacritic}/gu, '') }
