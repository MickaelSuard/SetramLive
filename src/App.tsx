import { LocateFixed } from 'lucide-react'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { DisplayMenu } from './components/DisplayMenu'
import { Header } from './components/Header'
import { LinePicker } from './components/LinePicker'
import { NearEntry, NearHead, NearSheet } from './components/NearSheet'
import { Panel } from './components/Panel'
import { RaceEntry, RaceHead, RaceSheet } from './components/RaceSheet'
import { StopCards } from './components/StopCards'
import { Legend, StopHead, StopSheet } from './components/StopSheet'
import { VehicleHead, VehicleSheet } from './components/VehicleSheet'
import { VehicleList } from './components/VehicleList'
import type { FleetFilter } from './components/VehicleList'
import { useLiveTrips } from './hooks/useLiveTrips'
import { useMyPlace } from './hooks/useMyPlace'
import { useNow } from './hooks/useNow'
import { usePart } from './hooks/usePart'
import { useRealtimeVehicles } from './hooks/useRealtimeVehicles'
import { useSheets } from './hooks/useSheets'
import { useShownFleet } from './hooks/useShownFleet'
import { useStaticNetwork } from './hooks/useStaticNetwork'
import { useStoredPreference } from './hooks/useStoredPreference'
import { isUpToDate } from './utils/feedStatus'
import { findKept, isKept, isKeptStops, stationOf, toggleKept } from './utils/nearby'
import type { KeptStop } from './utils/nearby'
import { nextDeparture, vehicleDelay } from './utils/punctuality'
import { formatTime } from './utils/time'

const isBoolean = (value: unknown): value is boolean => typeof value === 'boolean'
const isRoute = (value: unknown): value is string | null => value === null || typeof value === 'string'
const isFilter = (value: unknown): value is FleetFilter => value === 'all' || value === 'Bus' || value === 'Tram'
const isMode = (value: unknown): value is '2D' | '3D' => value === '2D' || value === '3D'

const NO_STOPS: KeptStop[] = []

const loadMap = () => import('./components/VectorTransitMap')
const loadPlainMap = () => import('./components/TransitMap')

function App() {
  const networkState = useStaticNetwork()
  const network = networkState.data
  // Sheets opened from one another: closing a stop returns to the vehicle it was opened from.
  const { opened, driven: drivenId, following, setFollowing, open, drive, leaveCab, close, clear } = useSheets()
  const selection = opened.at(-1)
  const selectedVehicleId = selection?.kind === 'vehicle' ? selection.id : null
  const realtimeState = useRealtimeVehicles(network, opened.findLast(({ kind }) => kind === 'vehicle')?.id ?? null)
  const { playback, shown } = useShownFleet(realtimeState.vehicles, network)
  const live = useLiveTrips()
  const now = useNow()
  const [savedRoute, setSelectedRouteId] = useStoredPreference('line', null, isRoute)
  const selectedRouteId = !network || !savedRoute || network.routesById[savedRoute] ? savedRoute : null
  const [keptStops, setKeptStops] = useStoredPreference('my-stops', NO_STOPS, isKeptStops)
  const [showStops, setShowStops] = useStoredPreference('stops', true, isBoolean)
  const [showRoutes, setShowRoutes] = useStoredPreference('routes', true, isBoolean)
  const [fleetFilter, setFleetFilter] = useStoredPreference<FleetFilter>('type', 'all', isFilter)
  const [mapMode, setMapMode] = useStoredPreference<'2D' | '3D'>('perspective', '2D', isMode)
  const [useFallbackMap, setUseFallbackMap] = useState(false)
  const fallbackTo2D = useCallback(() => setUseFallbackMap(true), [])
  const vectorMap = usePart(loadMap, !useFallbackMap), plainMap = usePart(loadPlainMap, useFallbackMap)
  const VectorTransitMap = vectorMap.part?.VectorTransitMap, TransitMap = plainMap.part?.TransitMap, wantedMap = useFallbackMap ? plainMap : vectorMap

  const selectedStopId = selection?.kind === 'stop' ? selection.id : null
  // Sheets and list speak of the vehicles as the map shows them.
  const selectedVehicle = selectedVehicleId ? shown.find(({ id }) => id === selectedVehicleId) : undefined
  const cab = Boolean(selectedVehicle && drivenId === selectedVehicleId && !useFallbackMap)
  const racing = selection?.kind === 'race', near = selection?.kind === 'near'
  const place = useMyPlace(opened.some(({ kind }) => kind === 'near'))
  const late = vehicleDelay(network, selectedVehicle, live, now)
  const departure = selectedVehicle?.waiting ? nextDeparture(network, selectedVehicle, live, now) : undefined
  const selectedStop = selectedStopId ? network?.stopsById[selectedStopId] : undefined
  const station = selectedStop && network ? stationOf(network, selectedStop) : undefined
  const myStops = useMemo(() => network ? findKept(network, keptStops).map((stop) => ({ stop })) : [], [network, keptStops])
  // Departures are told in minutes: no need to look them all up every few seconds.
  const quarter = Math.floor(now / 15) * 15
  const selectVehicle = useCallback((id: string) => open({ kind: 'vehicle', id }), [open])
  const selectStop = useCallback((id: string) => open({ kind: 'stop', id }), [open])
  const openNear = useCallback(() => open({ kind: 'near', id: 'me' }), [open])
  const pauseFollow = useCallback(() => setFollowing(false), [setFollowing])

  const latest = realtimeState.vehicles.reduce((last, vehicle) => vehicle.signalLost ? last : Math.max(last, vehicle.timestamp ?? 0), 0)
  const isLive = !realtimeState.error && isUpToDate(realtimeState.vehicles, realtimeState.feedTimestamp, realtimeState.fetchedAt ?? 0)
  const lastTimestamp = latest || realtimeState.feedTimestamp
  const searching = realtimeState.status === 'loading' || realtimeState.vehicles.length > 0 && !shown.length
  // The seat has gone: step out of it, so that one step back closes the sheet.
  const unseated = Boolean(drivenId) && !searching && !cab
  useEffect(() => { if (unseated) leaveCab() }, [unseated, leaveCab])
  // Moving vehicles speak for themselves: say something only when they cannot be trusted.
  const trouble = realtimeState.status === 'loading' ? 'Connexion…' : isLive ? undefined
    : `${realtimeState.error ? 'Signal interrompu' : 'Données non actualisées'}${lastTimestamp ? ` · ${formatTime(lastTimestamp)}` : ''}`
  const listed = useMemo(() => selectedRouteId ? shown.filter((vehicle) => vehicle.routeId === selectedRouteId) : shown, [shown, selectedRouteId])
  const mapVehicles = useMemo(() => realtimeState.vehicles.filter((vehicle) => (!selectedRouteId || vehicle.routeId === selectedRouteId) && (fleetFilter === 'all' || vehicle.route?.type === fleetFilter)), [realtimeState.vehicles, selectedRouteId, fleetFilter])

  const mapProps = {
    playback, network, vehicles: mapVehicles, allVehicles: realtimeState.vehicles, selectedVehicleId, selectedRouteId, selectedStopId,
    showStops, showRoutes, loading: networkState.status === 'loading' || realtimeState.status === 'loading', networkError: networkState.error,
    onSelectVehicle: selectVehicle, onSelectStop: selectStop, onClear: clear, following, onPauseFollow: pauseFollow, me: opened.some(({ kind }) => kind === 'near') ? place.position : undefined, centred: near, onNear: openNear,
  }
  const pickLine = (routeId: string | null) => { setSelectedRouteId(routeId); setFleetFilter('all'); clear() }

  const head = selectedStop ? <StopHead stop={selectedStop} kept={Boolean(station && isKept(keptStops, station))} onKeep={() => { if (station) setKeptStops((kept) => toggleKept(kept, station)) }} onClose={close} />
    : selectedVehicleId ? <VehicleHead vehicle={selectedVehicle} searching={searching} late={departure ? undefined : late} departure={departure} brief={cab} onClose={close} />
      : racing ? <RaceHead onClose={close} />
      : near ? <NearHead place={place} onClose={close} />
      : <LinePicker network={network} vehicles={realtimeState.vehicles} selected={selectedRouteId} onSelect={pickLine} />

  return (
    <div className="setram-app" data-cab={cab}>
      <Header status={trouble} />
      <main className="map-pane" aria-label="Carte du réseau">
        <p className="map-live-status" role="status">{trouble}</p>
        <DisplayMenu mode={mapMode} canTilt={!useFallbackMap} showStops={showStops} showRoutes={showRoutes} onMode={setMapMode}
          onToggleStops={() => setShowStops((current) => !current)} onToggleRoutes={() => setShowRoutes((current) => !current)}
          onReset={() => { clear(); setFleetFilter('all'); setSelectedRouteId(null); setShowStops(true); setShowRoutes(true); setMapMode('2D') }} />
        {wantedMap.failed ? <div className="map-failed" role="status"><p>La carte n’a pas pu se charger.</p><button type="button" onClick={wantedMap.retry}>Réessayer</button></div>
          : useFallbackMap ? TransitMap && <TransitMap {...mapProps} />
          : VectorTransitMap && <VectorTransitMap {...mapProps} onUnavailable={fallbackTo2D} preferredMode={mapMode} cab={cab} late={cab ? late : undefined} departure={departure} onExitCab={leaveCab} />}
        {!wantedMap.failed && !wantedMap.part && <div className="map-status" role="status">Chargement de la carte…</div>}
      </main>
      <Panel detail={selection ? `${selection.kind}:${selection.id}` : null} label={selection ? 'Détail' : 'Lignes et véhicules'} head={head} lowered={cab}
        floating={selectedVehicle && !following && !cab && (
          <button type="button" className="follow" onClick={() => setFollowing(true)}><LocateFixed size={17} aria-hidden="true" /> Reprendre le suivi</button>
        )}>
        {selectedStop && network ? <StopSheet stop={selectedStop} network={network} vehicles={shown} live={live} now={now} onSelectVehicle={(id) => open({ kind: 'vehicle', id }, true)} />
          : selectedVehicleId ? <VehicleSheet vehicle={selectedVehicle} searching={searching} network={network} live={live} now={now} onSelectStop={(id) => open({ kind: 'stop', id }, true)}
            onCab={useFallbackMap || cab ? undefined : () => drive(selectedVehicleId)} />
            : racing ? <RaceSheet network={network} vehicles={shown} live={live} now={now} onSelectVehicle={(id) => open({ kind: 'vehicle', id }, true)} />
            : near ? <NearSheet place={place} network={network} live={live} now={quarter} onSelectStop={(id) => open({ kind: 'stop', id }, true)} />
            : <>
              {!selectedRouteId && <NearEntry onOpen={openNear} />}
              {!selectedRouteId && network && myStops.length > 0 && (
                <section className="my-stops" aria-label="Mes arrêts">
                  <h2 className="section-title">Mes arrêts <Legend /></h2>
                  <StopCards stops={myStops} network={network} live={live} now={quarter} onSelect={selectStop} />
                </section>
              )}
              <VehicleList network={network} vehicles={listed} live={live} now={now} filter={fleetFilter} onFilter={setFleetFilter} onSelect={selectVehicle}
              loading={searching} failed={Boolean(realtimeState.error)} error={realtimeState.error ?? networkState.error}>
              {!selectedRouteId && <RaceEntry onOpen={() => open({ kind: 'race', id: 'now' })} />}
            </VehicleList></>}
      </Panel>
    </div>
  )
}

export default App
