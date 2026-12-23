import { lazy, Suspense, useCallback, useMemo, useState } from 'react'
import { FleetPanel } from './components/FleetPanel'
import type { FleetFilter } from './components/FleetPanel'
import { Header } from './components/Header'
import { SETRAM_DATASET_URL } from './constants/endpoints'
import { useRealtimeVehicles } from './hooks/useRealtimeVehicles'
import { useStaticNetwork } from './hooks/useStaticNetwork'
import { useStoredPreference } from './hooks/useStoredPreference'

const isBoolean = (value: unknown): value is boolean => typeof value === 'boolean'
const isRoute = (value: unknown): value is string | null => value === null || typeof value === 'string'
const isFilter = (value: unknown): value is FleetFilter => value === 'all' || value === 'Bus' || value === 'Tram'
const isMode = (value: unknown): value is '2D' | '3D' => value === '2D' || value === '3D'

const TransitMap = lazy(() => import('./components/TransitMap').then((module) => ({ default: module.TransitMap })))
const VectorTransitMap = lazy(() => import('./components/VectorTransitMap').then((module) => ({ default: module.VectorTransitMap })))

function App() {
  const networkState = useStaticNetwork()
  const realtimeState = useRealtimeVehicles(networkState.data)
  const [savedRoute, setSelectedRouteId] = useStoredPreference('line', null, isRoute)
  const selectedRouteId = !networkState.data || !savedRoute || networkState.data.routesById[savedRoute] ? savedRoute : null
  const [selectedVehicleId, setSelectedVehicleId] = useState<string | null>(null)
  const [following, setFollowing] = useState(false)
  const [showStops, setShowStops] = useStoredPreference('stops', true, isBoolean)
  const [showRoutes, setShowRoutes] = useStoredPreference('routes', true, isBoolean)
  const [fleetFilter, setFleetFilter] = useStoredPreference<FleetFilter>('type', 'all', isFilter)
  const [mapMode, setMapMode] = useStoredPreference<'2D' | '3D'>('perspective', '2D', isMode)
  const [useFallbackMap, setUseFallbackMap] = useState(false)
  const fallbackTo2D = useCallback(() => setUseFallbackMap(true), [])
  const clearVehicle = useCallback(() => { setSelectedVehicleId(null); setFollowing(false) }, [])
  const selectVehicle = useCallback((id: string) => { setSelectedVehicleId(id); setFollowing(true) }, [])
  const pauseFollow = useCallback(() => setFollowing(false), [])
  const resumeFollow = useCallback(() => setFollowing(true), [])
  const latest = realtimeState.vehicles.reduce((last, vehicle) => vehicle.signalLost ? last : Math.max(last, vehicle.timestamp ?? 0), 0)
  const checkedAt = realtimeState.fetchedAt ?? 0
  const isLive = !realtimeState.error && latest > 0 && checkedAt / 1000 - latest <= 30
  const status = realtimeState.status === 'loading' ? 'Connexion…' : realtimeState.error ? 'Signal interrompu' : isLive ? 'En direct' : 'Données non actualisées'
  const lastTimestamp = latest || realtimeState.feedTimestamp
  const vehicles = useMemo(() => selectedRouteId
    ? realtimeState.vehicles.filter((vehicle) => vehicle.routeId === selectedRouteId)
    : realtimeState.vehicles, [realtimeState.vehicles, selectedRouteId])

  const mapProps = {
    network: networkState.data,
    vehicles: fleetFilter === 'all' ? vehicles : vehicles.filter((vehicle) => vehicle.route?.type === fleetFilter),
    allVehicles: realtimeState.vehicles, selectedVehicleId, selectedRouteId,
    showStops, showRoutes, loading: networkState.status === 'loading' || realtimeState.status === 'loading', networkError: networkState.error,
    onSelectVehicle: selectVehicle, onClearVehicle: clearVehicle, following, onPauseFollow: pauseFollow, onResumeFollow: resumeFollow,
  }

  return (
    <div className="setram-app">
      <Header feedTimestamp={lastTimestamp} status={status}
        isRefreshing={realtimeState.isRefreshing} hasError={!isLive && realtimeState.status !== 'loading'} />
      <main className="setram-workspace">
        <section className="setram-map-pane" aria-label="Carte du réseau">
          <p className="map-live-status glass" data-live={isLive} role="status">
            {status}{!isLive && lastTimestamp && <> · {mansTime.format(lastTimestamp * 1000)}</>}
          </p>
          <Suspense fallback={<div className="map-status" role="status">Chargement de la carte…</div>}>
            {useFallbackMap ? (
              <>
                <TransitMap {...mapProps} />
                <p className="map-status" role="status">{networkState.error ?? 'Carte vectorielle indisponible · vue 2D'}</p>
              </>
            ) : <VectorTransitMap {...mapProps} onUnavailable={fallbackTo2D} preferredMode={mapMode} onModeChange={setMapMode} />}
          </Suspense>
        </section>
        <FleetPanel network={networkState.data} networkStatus={networkState.status} networkError={networkState.error}
          vehicles={vehicles} allVehicles={realtimeState.vehicles} selectedRouteId={selectedRouteId}
          selectedVehicleId={selectedVehicleId} showStops={showStops} showRoutes={showRoutes}
          realtimeError={realtimeState.error}
          filter={fleetFilter} onFilter={(filter) => { setFleetFilter(filter); clearVehicle() }}
          onSelectRoute={(routeId) => { setSelectedRouteId(routeId); clearVehicle() }}
          onSelectVehicle={selectVehicle} onToggleStops={() => setShowStops((current) => !current)}
          onToggleRoutes={() => setShowRoutes((current) => !current)} onReset={() => {
            clearVehicle(); setFleetFilter('all'); setSelectedRouteId(null); setShowStops(true); setShowRoutes(true); setMapMode('2D')
          }} />
      </main>
      <footer className="setram-footer glass">
        <a href={SETRAM_DATASET_URL} target="_blank" rel="noreferrer">Sources du réseau ↗</a>
      </footer>
    </div>
  )
}

const mansTime = new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', hour: '2-digit', minute: '2-digit' })

export default App
