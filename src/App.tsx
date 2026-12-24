import { LocateFixed } from 'lucide-react'
import { lazy, Suspense, useCallback, useMemo, useState } from 'react'
import { DisplayMenu } from './components/DisplayMenu'
import { Header } from './components/Header'
import { LinePicker } from './components/LinePicker'
import { Panel } from './components/Panel'
import { RaceEntry, RaceHead, RaceSheet } from './components/RaceSheet'
import { StopHead, StopSheet } from './components/StopSheet'
import { VehicleHead, VehicleSheet } from './components/VehicleSheet'
import { VehicleList } from './components/VehicleList'
import type { FleetFilter } from './components/VehicleList'
import { useLiveTrips } from './hooks/useLiveTrips'
import { useNow } from './hooks/useNow'
import { useRealtimeVehicles } from './hooks/useRealtimeVehicles'
import { useShownFleet } from './hooks/useShownFleet'
import { useStaticNetwork } from './hooks/useStaticNetwork'
import { useStoredPreference } from './hooks/useStoredPreference'
import { nextDeparture, vehicleDelay } from './utils/punctuality'
import { formatTime } from './utils/time'

const isBoolean = (value: unknown): value is boolean => typeof value === 'boolean'
const isRoute = (value: unknown): value is string | null => value === null || typeof value === 'string'
const isFilter = (value: unknown): value is FleetFilter => value === 'all' || value === 'Bus' || value === 'Tram'
const isMode = (value: unknown): value is '2D' | '3D' => value === '2D' || value === '3D'

const TransitMap = lazy(() => import('./components/TransitMap').then((module) => ({ default: module.TransitMap })))
const VectorTransitMap = lazy(() => import('./components/VectorTransitMap').then((module) => ({ default: module.VectorTransitMap })))

type Selection = { kind: 'vehicle' | 'stop' | 'race'; id: string }

function App() {
  const networkState = useStaticNetwork()
  const network = networkState.data
  const realtimeState = useRealtimeVehicles(network)
  const { playback, shown } = useShownFleet(realtimeState.vehicles, network)
  const live = useLiveTrips()
  const now = useNow()
  const [savedRoute, setSelectedRouteId] = useStoredPreference('line', null, isRoute)
  const selectedRouteId = !network || !savedRoute || network.routesById[savedRoute] ? savedRoute : null
  // Sheets opened from one another: closing a stop returns to the vehicle it was opened from.
  const [opened, setOpened] = useState<Selection[]>([])
  const [following, setFollowing] = useState(false)
  const [drivenId, setDrivenId] = useState<string | null>(null)
  const [showStops, setShowStops] = useStoredPreference('stops', true, isBoolean)
  const [showRoutes, setShowRoutes] = useStoredPreference('routes', true, isBoolean)
  const [fleetFilter, setFleetFilter] = useStoredPreference<FleetFilter>('type', 'all', isFilter)
  const [mapMode, setMapMode] = useStoredPreference<'2D' | '3D'>('perspective', '2D', isMode)
  const [useFallbackMap, setUseFallbackMap] = useState(false)
  const fallbackTo2D = useCallback(() => setUseFallbackMap(true), [])

  const selection = opened.at(-1)
  const selectedVehicleId = selection?.kind === 'vehicle' ? selection.id : null
  const selectedStopId = selection?.kind === 'stop' ? selection.id : null
  // Sheets and list speak of the moment the map shows, half a minute behind the feed.
  const selectedVehicle = selectedVehicleId ? shown.find(({ id }) => id === selectedVehicleId) : undefined
  const cab = Boolean(selectedVehicle && drivenId === selectedVehicleId && !useFallbackMap)
  const racing = selection?.kind === 'race'
  const late = vehicleDelay(network, selectedVehicle, live, now)
  const departure = selectedVehicle?.waiting ? nextDeparture(network, selectedVehicle, live, now) : undefined
  const selectedStop = selectedStopId ? network?.stopsById[selectedStopId] : undefined
  const open = useCallback((next: Selection, over = false) => {
    setOpened((current) => over ? [...current.slice(-5), next] : [next])
    setFollowing(next.kind === 'vehicle')
    setDrivenId(null)
  }, [])
  const selectVehicle = useCallback((id: string) => open({ kind: 'vehicle', id }), [open])
  const selectStop = useCallback((id: string) => open({ kind: 'stop', id }), [open])
  const clear = useCallback(() => { setOpened([]); setFollowing(false); setDrivenId(null) }, [])
  const close = useCallback(() => { setOpened((current) => current.slice(0, -1)); setFollowing(true); setDrivenId(null) }, [])
  const leaveCab = useCallback(() => { setDrivenId(null); setFollowing(true) }, [])
  const pauseFollow = useCallback(() => setFollowing(false), [])

  const latest = realtimeState.vehicles.reduce((last, vehicle) => vehicle.signalLost ? last : Math.max(last, vehicle.timestamp ?? 0), 0)
  const checkedAt = realtimeState.fetchedAt ?? 0
  const isLive = !realtimeState.error && latest > 0 && checkedAt / 1000 - latest <= 30
  const lastTimestamp = latest || realtimeState.feedTimestamp
  // Moving vehicles speak for themselves: say something only when they cannot be trusted.
  const trouble = realtimeState.status === 'loading' ? 'Connexion…' : isLive ? undefined
    : `${realtimeState.error ? 'Signal interrompu' : 'Données non actualisées'}${lastTimestamp ? ` · ${formatTime(lastTimestamp)}` : ''}`
  const listed = useMemo(() => selectedRouteId ? shown.filter((vehicle) => vehicle.routeId === selectedRouteId) : shown, [shown, selectedRouteId])
  const mapVehicles = useMemo(() => realtimeState.vehicles.filter((vehicle) => (!selectedRouteId || vehicle.routeId === selectedRouteId) && (fleetFilter === 'all' || vehicle.route?.type === fleetFilter)), [realtimeState.vehicles, selectedRouteId, fleetFilter])

  const mapProps = {
    playback, network, vehicles: mapVehicles, allVehicles: realtimeState.vehicles, selectedVehicleId, selectedRouteId, selectedStopId,
    showStops, showRoutes, loading: networkState.status === 'loading' || realtimeState.status === 'loading', networkError: networkState.error,
    onSelectVehicle: selectVehicle, onSelectStop: selectStop, onClear: clear, following, onPauseFollow: pauseFollow,
  }
  const pickLine = (routeId: string | null) => { setSelectedRouteId(routeId); setFleetFilter('all'); clear() }

  const head = selectedStop ? <StopHead stop={selectedStop} onClose={close} />
    : selectedVehicleId ? <VehicleHead vehicle={selectedVehicle} late={departure ? undefined : late} departure={departure} brief={cab} onClose={close} />
      : racing ? <RaceHead onClose={close} />
      : <LinePicker network={network} vehicles={realtimeState.vehicles} selected={selectedRouteId} onSelect={pickLine} />

  return (
    <div className="setram-app" data-cab={cab}>
      <Header status={trouble} />
      <main className="map-pane" aria-label="Carte du réseau">
        <p className="map-live-status" role="status">{trouble}</p>
        <DisplayMenu mode={mapMode} canTilt={!useFallbackMap} showStops={showStops} showRoutes={showRoutes} onMode={setMapMode}
          onToggleStops={() => setShowStops((current) => !current)} onToggleRoutes={() => setShowRoutes((current) => !current)}
          onReset={() => { clear(); setFleetFilter('all'); setSelectedRouteId(null); setShowStops(true); setShowRoutes(true); setMapMode('2D') }} />
        <Suspense fallback={<div className="map-status" role="status">Chargement de la carte…</div>}>
          {useFallbackMap ? <TransitMap {...mapProps} /> : <VectorTransitMap {...mapProps} onUnavailable={fallbackTo2D} preferredMode={mapMode} cab={cab} late={cab ? late : undefined} onExitCab={leaveCab} />}
        </Suspense>
      </main>
      <Panel detail={selection ? `${selection.kind}:${selection.id}` : null} label={selection ? 'Détail' : 'Lignes et véhicules'} head={head} lowered={cab}
        floating={selectedVehicle && !following && !cab && (
          <button type="button" className="follow" onClick={() => setFollowing(true)}><LocateFixed size={17} aria-hidden="true" /> Reprendre le suivi</button>
        )}>
        {selectedStop && network ? <StopSheet stop={selectedStop} network={network} vehicles={shown} live={live} now={now} onSelectVehicle={(id) => open({ kind: 'vehicle', id }, true)} />
          : selectedVehicleId ? <VehicleSheet vehicle={selectedVehicle} network={network} live={live} now={now} onSelectStop={(id) => open({ kind: 'stop', id }, true)}
            onCab={useFallbackMap || cab ? undefined : () => setDrivenId(selectedVehicleId)} />
            : racing ? <RaceSheet network={network} vehicles={realtimeState.vehicles} live={live} now={now} onSelectVehicle={(id) => open({ kind: 'vehicle', id }, true)} />
            : <VehicleList network={network} vehicles={listed} live={live} now={now} filter={fleetFilter} onFilter={setFleetFilter} onSelect={selectVehicle}
              loading={realtimeState.status === 'loading' || realtimeState.vehicles.length > 0 && !shown.length} failed={Boolean(realtimeState.error)} error={realtimeState.error ?? networkState.error}>
              {!selectedRouteId && <RaceEntry onOpen={() => open({ kind: 'race', id: 'now' })} />}
            </VehicleList>}
      </Panel>
    </div>
  )
}

export default App
