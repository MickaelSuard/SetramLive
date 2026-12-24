import { LocateFixed } from 'lucide-react'
import { lazy, Suspense, useCallback, useMemo, useState } from 'react'
import { DisplayMenu } from './components/DisplayMenu'
import { Header } from './components/Header'
import { LinePicker } from './components/LinePicker'
import { Panel } from './components/Panel'
import { StopHead, StopSheet } from './components/StopSheet'
import { VehicleHead, VehicleSheet } from './components/VehicleSheet'
import { VehicleList } from './components/VehicleList'
import type { FleetFilter } from './components/VehicleList'
import { useLiveTrips } from './hooks/useLiveTrips'
import { useNow } from './hooks/useNow'
import { useRealtimeVehicles } from './hooks/useRealtimeVehicles'
import { useStaticNetwork } from './hooks/useStaticNetwork'
import { useStoredPreference } from './hooks/useStoredPreference'
import { DISPLAY_DELAY_MS } from './utils/playback'
import { formatTime } from './utils/time'

const DELAY_NOTE = `décalé de ${DISPLAY_DELAY_MS / 1000} s`
const isBoolean = (value: unknown): value is boolean => typeof value === 'boolean'
const isRoute = (value: unknown): value is string | null => value === null || typeof value === 'string'
const isFilter = (value: unknown): value is FleetFilter => value === 'all' || value === 'Bus' || value === 'Tram'
const isMode = (value: unknown): value is '2D' | '3D' => value === '2D' || value === '3D'

const TransitMap = lazy(() => import('./components/TransitMap').then((module) => ({ default: module.TransitMap })))
const VectorTransitMap = lazy(() => import('./components/VectorTransitMap').then((module) => ({ default: module.VectorTransitMap })))

type Selection = { kind: 'vehicle' | 'stop'; id: string }

function App() {
  const networkState = useStaticNetwork()
  const network = networkState.data
  const realtimeState = useRealtimeVehicles(network)
  const live = useLiveTrips()
  const now = useNow()
  const [savedRoute, setSelectedRouteId] = useStoredPreference('line', null, isRoute)
  const selectedRouteId = !network || !savedRoute || network.routesById[savedRoute] ? savedRoute : null
  // Sheets opened from one another: closing a stop returns to the vehicle it was opened from.
  const [opened, setOpened] = useState<Selection[]>([])
  const [following, setFollowing] = useState(false)
  const [showStops, setShowStops] = useStoredPreference('stops', true, isBoolean)
  const [showRoutes, setShowRoutes] = useStoredPreference('routes', true, isBoolean)
  const [fleetFilter, setFleetFilter] = useStoredPreference<FleetFilter>('type', 'all', isFilter)
  const [mapMode, setMapMode] = useStoredPreference<'2D' | '3D'>('perspective', '2D', isMode)
  const [useFallbackMap, setUseFallbackMap] = useState(false)
  const fallbackTo2D = useCallback(() => setUseFallbackMap(true), [])

  const selection = opened.at(-1)
  const selectedVehicleId = selection?.kind === 'vehicle' ? selection.id : null
  const selectedStopId = selection?.kind === 'stop' ? selection.id : null
  const selectedVehicle = selectedVehicleId ? realtimeState.vehicles.find(({ id }) => id === selectedVehicleId) : undefined
  const selectedStop = selectedStopId ? network?.stopsById[selectedStopId] : undefined
  const open = useCallback((next: Selection, over = false) => {
    setOpened((current) => over ? [...current.slice(-5), next] : [next])
    setFollowing(next.kind === 'vehicle')
  }, [])
  const selectVehicle = useCallback((id: string) => open({ kind: 'vehicle', id }), [open])
  const selectStop = useCallback((id: string) => open({ kind: 'stop', id }), [open])
  const clear = useCallback(() => { setOpened([]); setFollowing(false) }, [])
  const close = useCallback(() => { setOpened((current) => current.slice(0, -1)); setFollowing(true) }, [])
  const pauseFollow = useCallback(() => setFollowing(false), [])

  const latest = realtimeState.vehicles.reduce((last, vehicle) => vehicle.signalLost ? last : Math.max(last, vehicle.timestamp ?? 0), 0)
  const checkedAt = realtimeState.fetchedAt ?? 0
  const isLive = !realtimeState.error && latest > 0 && checkedAt / 1000 - latest <= 30
  const status = realtimeState.status === 'loading' ? 'Connexion…' : realtimeState.error ? 'Signal interrompu' : isLive ? 'En direct' : 'Données non actualisées'
  const lastTimestamp = latest || realtimeState.feedTimestamp
  const vehicles = useMemo(() => selectedRouteId
    ? realtimeState.vehicles.filter((vehicle) => vehicle.routeId === selectedRouteId)
    : realtimeState.vehicles, [realtimeState.vehicles, selectedRouteId])
  const mapVehicles = useMemo(() => fleetFilter === 'all' ? vehicles : vehicles.filter((vehicle) => vehicle.route?.type === fleetFilter), [vehicles, fleetFilter])

  const mapProps = {
    network, vehicles: mapVehicles, allVehicles: realtimeState.vehicles, selectedVehicleId, selectedRouteId, selectedStopId,
    showStops, showRoutes, loading: networkState.status === 'loading' || realtimeState.status === 'loading', networkError: networkState.error,
    onSelectVehicle: selectVehicle, onSelectStop: selectStop, onClear: clear, following, onPauseFollow: pauseFollow,
  }
  const pickLine = (routeId: string | null) => { setSelectedRouteId(routeId); setFleetFilter('all'); clear() }

  const head = selectedStop ? <StopHead stop={selectedStop} onClose={close} />
    : selectedVehicleId ? <VehicleHead vehicle={selectedVehicle} onClose={close} />
      : <LinePicker network={network} vehicles={realtimeState.vehicles} selected={selectedRouteId} onSelect={pickLine} />

  return (
    <div className="setram-app">
      <Header feedTimestamp={lastTimestamp} status={status} note={isLive ? `Carte : ${DELAY_NOTE.replace('décalé', 'positions décalées')}` : undefined}
        isRefreshing={realtimeState.isRefreshing} hasError={!isLive && realtimeState.status !== 'loading'} />
      <main className="map-pane" aria-label="Carte du réseau">
        <p className="map-live-status" data-live={isLive} role="status">
          {status}{isLive ? ` · ${DELAY_NOTE}` : lastTimestamp ? ` · ${formatTime(lastTimestamp)}` : ''}
        </p>
        <DisplayMenu mode={mapMode} canTilt={!useFallbackMap} showStops={showStops} showRoutes={showRoutes} onMode={setMapMode}
          onToggleStops={() => setShowStops((current) => !current)} onToggleRoutes={() => setShowRoutes((current) => !current)}
          onReset={() => { clear(); setFleetFilter('all'); setSelectedRouteId(null); setShowStops(true); setShowRoutes(true); setMapMode('2D') }} />
        <Suspense fallback={<div className="map-status" role="status">Chargement de la carte…</div>}>
          {useFallbackMap ? <TransitMap {...mapProps} /> : <VectorTransitMap {...mapProps} onUnavailable={fallbackTo2D} preferredMode={mapMode} />}
        </Suspense>
      </main>
      <Panel detail={selection ? `${selection.kind}:${selection.id}` : null} label={selection ? 'Détail' : 'Lignes et véhicules'} head={head}
        floating={selectedVehicle && !following && (
          <button type="button" className="follow" onClick={() => setFollowing(true)}><LocateFixed size={17} aria-hidden="true" /> Reprendre le suivi</button>
        )}>
        {selectedStop && network ? <StopSheet stop={selectedStop} network={network} vehicles={realtimeState.vehicles} live={live} now={now} onSelectVehicle={(id) => open({ kind: 'vehicle', id }, true)} />
          : selectedVehicleId ? <VehicleSheet vehicle={selectedVehicle} network={network} live={live} now={now} onSelectStop={(id) => open({ kind: 'stop', id }, true)} />
            : <VehicleList network={network} vehicles={vehicles} live={live} now={now} filter={fleetFilter} onFilter={setFleetFilter} onSelect={selectVehicle}
              loading={realtimeState.status === 'loading'} error={realtimeState.error ?? networkState.error} />}
      </Panel>
    </div>
  )
}

export default App
