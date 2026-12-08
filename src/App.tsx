import { lazy, Suspense, useCallback, useMemo, useState } from 'react'
import { FleetPanel } from './components/FleetPanel'
import type { FleetFilter } from './components/FleetPanel'
import { Header } from './components/Header'
import { SETRAM_DATASET_URL } from './constants/endpoints'
import { useRealtimeVehicles } from './hooks/useRealtimeVehicles'
import { useStaticNetwork } from './hooks/useStaticNetwork'

const TransitMap = lazy(() => import('./components/TransitMap').then((module) => ({ default: module.TransitMap })))
const VectorTransitMap = lazy(() => import('./components/VectorTransitMap').then((module) => ({ default: module.VectorTransitMap })))

function App() {
  const networkState = useStaticNetwork()
  const realtimeState = useRealtimeVehicles(networkState.data)
  const [selectedRouteId, setSelectedRouteId] = useState<string | null>(null)
  const [selectedVehicleId, setSelectedVehicleId] = useState<string | null>(null)
  const [showStops, setShowStops] = useState(true)
  const [showRoutes, setShowRoutes] = useState(true)
  const [fleetFilter, setFleetFilter] = useState<FleetFilter>('all')
  const [useFallbackMap, setUseFallbackMap] = useState(false)
  const fallbackTo2D = useCallback(() => setUseFallbackMap(true), [])
  const clearVehicle = useCallback(() => setSelectedVehicleId(null), [])
  const vehicles = useMemo(() => selectedRouteId
    ? realtimeState.vehicles.filter((vehicle) => vehicle.routeId === selectedRouteId)
    : realtimeState.vehicles, [realtimeState.vehicles, selectedRouteId])

  const mapProps = {
    network: networkState.data,
    vehicles: fleetFilter === 'all' ? vehicles : vehicles.filter((vehicle) => vehicle.route?.type === fleetFilter),
    allVehicles: realtimeState.vehicles, selectedVehicleId, selectedRouteId,
    showStops, showRoutes, loading: networkState.status === 'loading' || realtimeState.status === 'loading',
    onSelectVehicle: setSelectedVehicleId, onClearVehicle: clearVehicle,
  }

  return (
    <div className="setram-app">
      <Header vehicleCount={realtimeState.vehicles.length} feedTimestamp={realtimeState.feedTimestamp}
        isRefreshing={realtimeState.isRefreshing} hasError={Boolean(realtimeState.error)} />
      <main className="setram-workspace">
        <section className="setram-map-pane" aria-label="Carte du réseau">
          <Suspense fallback={<div className="map-status" role="status">Chargement de la carte…</div>}>
            {useFallbackMap ? (
              <>
                <TransitMap {...mapProps} />
                <p className="map-status" role="status">Carte vectorielle indisponible · vue 2D</p>
              </>
            ) : <VectorTransitMap {...mapProps} onUnavailable={fallbackTo2D} />}
          </Suspense>
        </section>
        <FleetPanel network={networkState.data} networkStatus={networkState.status} networkError={networkState.error}
          vehicles={vehicles} allVehicles={realtimeState.vehicles} selectedRouteId={selectedRouteId}
          selectedVehicleId={selectedVehicleId} showStops={showStops} showRoutes={showRoutes}
          feedTimestamp={realtimeState.feedTimestamp} realtimeError={realtimeState.error}
          filter={fleetFilter} onFilter={(filter) => { setFleetFilter(filter); clearVehicle() }}
          onSelectRoute={(routeId) => { setSelectedRouteId(routeId); clearVehicle() }}
          onSelectVehicle={setSelectedVehicleId} onToggleStops={() => setShowStops((current) => !current)}
          onToggleRoutes={() => setShowRoutes((current) => !current)} />
      </main>
      <footer className="setram-footer glass">
        <a href={SETRAM_DATASET_URL} target="_blank" rel="noreferrer">Sources du réseau ↗</a>
      </footer>
    </div>
  )
}

export default App
