import { LocateFixed } from 'lucide-react'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { DisplayMenu } from './components/DisplayMenu'
import { Header } from './components/Header'
import { LinePicker } from './components/LinePicker'
import { Legend } from './components/Legend'
import { LineEntry, LineHead, LineSheet } from './components/LineSheet'
import { MyHead, MySheet } from './components/MySheet'
import { NearHead, NearSheet } from './components/NearSheet'
import { Panel } from './components/Panel'
import { PunctualEntry, PunctualHead, PunctualSheet } from './components/PunctualSheet'
import { QuickBar } from './components/QuickBar'
import { RaceEntry, RaceHead, RaceSheet } from './components/RaceSheet'
import { RideBar } from './components/RideBar'
import { StopCards } from './components/StopCards'
import { StopHead, StopSheet, UnknownHead } from './components/StopSheet'
import { TripHead, TripSheet } from './components/TripSheet'
import { AlertNotes, AllClear, TroubleList, TroubleNote } from './components/Trouble'
import type { TripChoice } from './components/TripSheet'
import { VehicleHead, VehicleSheet } from './components/VehicleSheet'
import { VehicleList } from './components/VehicleList'
import type { FleetFilter } from './components/VehicleList'
import { useAwake } from './hooks/useAwake'
import { useLiveTrips } from './hooks/useLiveTrips'
import { useMyPlace } from './hooks/useMyPlace'
import { useNow } from './hooks/useNow'
import { useOnline } from './hooks/useOnline'
import { usePart } from './hooks/usePart'
import { useRealtimeVehicles } from './hooks/useRealtimeVehicles'
import { useRide } from './hooks/useRide'
import { useService } from './hooks/useService'
import { useSheets } from './hooks/useSheets'
import { useShownFleet } from './hooks/useShownFleet'
import { useStaticNetwork } from './hooks/useStaticNetwork'
import { useStoredPreference } from './hooks/useStoredPreference'
import { useTheme } from './hooks/useTheme'
import { isUpToDate } from './utils/feedStatus'
import { findKept, isKept, isKeptStops, stationOf, toggleKept } from './utils/nearby'
import type { KeptStop } from './utils/nearby'
import { nextDeparture, vehicleDelay } from './utils/punctuality'
import { isRide, rideState } from './utils/ride'
import type { Ride } from './utils/ride'
import { allowRing } from './utils/ring'
import { formatTime } from './utils/time'
import { tripStopTimes } from './utils/timetable'
import { readTrip, writeTrip } from './utils/trip'
import type { Trace, TripEnd } from './utils/trip'
import type { TripStop } from './types/transit'

const isBoolean = (value: unknown): value is boolean => typeof value === 'boolean'
const isRoute = (value: unknown): value is string | null => value === null || typeof value === 'string'
const isFilter = (value: unknown): value is FleetFilter => value === 'all' || value === 'Bus' || value === 'Tram'
const isMode = (value: unknown): value is '2D' | '3D' => value === '2D' || value === '3D'

const NO_STOPS: KeptStop[] = []
const SEEK_S = 30
/** While a point is being chosen, seeing the whole network must not close the journey. */
const keepSheet = () => undefined

const loadMap = () => import('./components/VectorTransitMap')
const loadPlainMap = () => import('./components/TransitMap')

function App() {
  const networkState = useStaticNetwork()
  const network = networkState.data
  // Sheets opened from one another: closing a stop returns to the vehicle it was opened from.
  const { opened, driven: drivenId, picking = null, following, setFollowing, open, turn, pick, picked, drive, leaveCab, close, clear } = useSheets()
  const selection = opened.at(-1)
  const selectedVehicleId = selection?.kind === 'vehicle' ? selection.id : null
  const [ride, setRide] = useStoredPreference<Ride | null>('ride', null, isRide)
  const realtimeState = useRealtimeVehicles(network, opened.findLast(({ kind }) => kind === 'vehicle')?.id ?? ride?.vehicleId ?? null)
  const { playback, shown } = useShownFleet(realtimeState.vehicles, network)
  const told = useLiveTrips()
  const now = useNow(), [openedAt] = useState(now)
  // Departures are told in minutes: no need to look them all up every few seconds.
  const quarter = Math.floor(now / 15) * 15
  const { live, troubles, held, alerts, settled } = useService(network, told, realtimeState.vehicles, quarter)
  const [savedRoute, setSelectedRouteId] = useStoredPreference('line', null, isRoute)
  // The sheet of a line shows that line alone on the map.
  const lineId = opened.findLast(({ kind }) => kind === 'line')?.id ?? null, lineRoute = lineId ? network?.routesById[lineId] : undefined
  const selectedRouteId = lineRoute ? lineRoute.id : !network || !savedRoute || network.routesById[savedRoute] ? savedRoute : null
  const lineStops = useMemo(() => network && lineId ? network.stops.filter(({ routeIds }) => routeIds.includes(lineId)).map(({ id }) => id) : [], [network, lineId])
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
  const racing = selection?.kind === 'race', near = selection?.kind === 'near', mine = selection?.kind === 'mine', onLine = selection?.kind === 'line', tripId = selection?.kind === 'trip' ? selection.id : null
  // The journey being looked at, as the map draws it.
  const [tripChoice, setTripChoice] = useState<TripChoice>({}), [trace, setTrace] = useState<Trace>(), picks = picking !== null && tripId !== null, [menu, setMenu] = useState(false), [typing, setTyping] = useState(false)
  const online = useOnline(), { theme, setTheme, dark } = useTheme(), [mapDark, setMapDark] = useState(dark), punctual = selection?.kind === 'punctual'
  // New colours take a new map: not under the driver's view, which would start again.
  if (!cab && mapDark !== dark) setMapDark(dark)
  const riding = ride ? shown.find(({ id }) => id === ride.vehicleId) : undefined
  const rideTime = useMemo(() => { if (!network || !ride) return undefined; const at = network.tripStopsByTripId[ride.tripId]?.findIndex(({ sequence }) => sequence === ride.stop.sequence) ?? -1; return at < 0 ? undefined : tripStopTimes(network, ride.tripId, now, live.get(ride.tripId))[at]?.dueAt }, [network, ride, now, live])
  // Nothing is known of it until the first positions are in.
  const rideNow = ride && !(realtimeState.status === 'loading' || realtimeState.vehicles.length > 0 && !shown.length) ? rideState(ride, riding, now, rideTime) : undefined
  useRide(ride, setRide, rideNow, now, rideTime)
  const endRide = useCallback(() => setRide(null), [setRide])
  const startRide = (vehicle: { id: string; tripId?: string }, { stopId, stationId, sequence, name }: TripStop, hops?: number) => { if (!vehicle.tripId) return; allowRing(); setRide({ vehicleId: vehicle.id, tripId: vehicle.tripId, stop: { stopId, stationId, sequence, name }, hops, since: Date.now() / 1000 }) }
  useAwake(cab || Boolean(selectedVehicle && following) || Boolean(ride))
  const place = useMyPlace(opened.some(({ kind, id }) => kind === 'near' || kind === 'trip' && id.includes('moi')))
  const late = vehicleDelay(network, selectedVehicle, live, now)
  const departure = selectedVehicle?.waiting ? nextDeparture(network, selectedVehicle, live, now) : undefined
  const selectedStop = selectedStopId ? network?.stopsById[selectedStopId] : undefined
  const station = selectedStop && network ? stationOf(network, selectedStop) : undefined
  const myStops = useMemo(() => network ? findKept(network, keptStops).map((stop) => ({ stop })) : [], [network, keptStops])
  const pickEnd = useCallback((end: TripEnd) => {
    if (!picking || tripId === null) return
    picked(writeTrip({ ...readTrip(tripId), [picking]: end }))
  }, [picking, tripId, picked])
  // While a point is being chosen, a vehicle in the way is not what was meant.
  const selectVehicle = useCallback((id: string) => { if (!picks) open({ kind: 'vehicle', id }, Boolean(trace)) }, [open, picks, trace])
  const selectStop = useCallback((id: string) => { if (picks) pickEnd({ kind: 'stop', id }); else open({ kind: 'stop', id }, Boolean(trace)) }, [open, picks, pickEnd, trace])
  const pickPlace = useCallback(({ lat, lng }: { lat: number; lng: number }) => pickEnd({ kind: 'place', lat, lng }), [pickEnd])
  const openNear = useCallback(() => open({ kind: 'near', id: 'me' }), [open]), openLine = (id: string) => open({ kind: 'line', id }, true)
  const pauseFollow = useCallback(() => setFollowing(false), [setFollowing])

  const latest = realtimeState.vehicles.reduce((last, vehicle) => vehicle.signalLost ? last : Math.max(last, vehicle.timestamp ?? 0), 0)
  const isLive = !realtimeState.error && isUpToDate(realtimeState.vehicles, realtimeState.feedTimestamp, realtimeState.fetchedAt ?? 0)
  const lastTimestamp = latest || realtimeState.feedTimestamp
  const searching = realtimeState.status === 'loading' || realtimeState.vehicles.length > 0 && !shown.length
  // The feed forgets a vehicle now and then, for one answer: just after opening its link, that is no reason to say it does not exist.
  const seeking = searching || now - openedAt < SEEK_S
  // The seat has gone: step out of it, so that one step back closes the sheet.
  const unseated = Boolean(drivenId) && !searching && !cab
  useEffect(() => { if (unseated) leaveCab() }, [unseated, leaveCab])
  // Moving vehicles speak for themselves: say something only when they cannot be trusted.
  const trouble = !online ? 'Hors connexion · horaires prévus' : realtimeState.status === 'loading' ? 'Connexion…' : isLive ? undefined
    : `${realtimeState.error ? 'Signal interrompu' : 'Données non actualisées'}${lastTimestamp ? ` · ${formatTime(lastTimestamp)}` : ''}`
  const listed = useMemo(() => selectedRouteId ? shown.filter((vehicle) => vehicle.routeId === selectedRouteId) : shown, [shown, selectedRouteId])
  const mapVehicles = useMemo(() => realtimeState.vehicles.filter((vehicle) => trace ? trace.routeIds.includes(vehicle.routeId ?? '') : (!selectedRouteId || vehicle.routeId === selectedRouteId) && (fleetFilter === 'all' || vehicle.route?.type === fleetFilter)), [realtimeState.vehicles, selectedRouteId, fleetFilter, trace])

  const mapProps = {
    playback, network, vehicles: mapVehicles, allVehicles: realtimeState.vehicles, selectedVehicleId, selectedRouteId, selectedStopId,
    showStops, showRoutes, loading: networkState.status === 'loading' || realtimeState.status === 'loading', networkError: networkState.error,
    onSelectVehicle: selectVehicle, onSelectStop: selectStop, onClear: picks ? keepSheet : clear, following, onPauseFollow: pauseFollow, me: place.position, centred: near, onNear: openNear, trace, onPick: picks ? pickPlace : undefined, dark: mapDark,
  }
  const pickLine = (routeId: string | null) => { setSelectedRouteId(routeId); setFleetFilter('all'); clear() }

  const head = selectedStop ? <StopHead stop={selectedStop} network={network} kept={Boolean(station && isKept(keptStops, station))} onKeep={() => { if (station) setKeptStops((kept) => toggleKept(kept, station)) }} onClose={close} />
    : selectedVehicleId ? <VehicleHead vehicle={selectedVehicle} searching={seeking} late={departure ? undefined : late} departure={departure} brief={cab} onClose={close} />
      : selectedStopId ? <UnknownHead loading={!network} title="Arrêt introuvable" onClose={close} />
      : onLine ? <LineHead id={selection.id} route={lineRoute} loading={!network} onClose={close} />
      : tripId !== null ? <TripHead id={tripId} onClose={close} />
      : racing ? <RaceHead onClose={close} />
      : punctual ? <PunctualHead onClose={close} />
      : near ? <NearHead place={place} onClose={close} />
      : mine ? <MyHead onClose={close} />
      : <><QuickBar onTrip={() => { setTripChoice({}); open({ kind: 'trip', id: writeTrip({ from: { kind: 'me' } }) }) }} onNear={openNear} onMine={() => open({ kind: 'mine', id: 'all' })} /><LinePicker network={network} troubles={troubles} vehicles={realtimeState.vehicles} selected={selectedRouteId} onSelect={pickLine} /></>

  return (
    <div className="setram-app" data-cab={cab}>
      <Header status={trouble} />
      <main className="map-pane" aria-label="Carte du réseau">
        <p className="map-live-status" role="status">{trouble}</p>
        <DisplayMenu open={menu} onOpen={setMenu} theme={theme} onTheme={setTheme} mode={mapMode} canTilt={!useFallbackMap} showStops={showStops} showRoutes={showRoutes} onMode={setMapMode}
          onToggleStops={() => setShowStops((current) => !current)} onToggleRoutes={() => setShowRoutes((current) => !current)}
          onReset={() => { clear(); setFleetFilter('all'); setSelectedRouteId(null); setShowStops(true); setShowRoutes(true); setMapMode('2D'); setTheme('auto') }} />
        {wantedMap.failed ? <div className="map-failed" role="status"><p>La carte n’a pas pu se charger.</p><button type="button" onClick={wantedMap.retry}>Réessayer</button></div>
          : useFallbackMap ? TransitMap && <TransitMap {...mapProps} />
          : VectorTransitMap && <VectorTransitMap key={String(mapDark)} {...mapProps} onUnavailable={fallbackTo2D} preferredMode={mapMode} cab={cab} late={cab ? late : undefined} departure={departure} onExitCab={leaveCab} />}
        {picks && <div className="map-pick" role="status"><span>{picking === 'from' ? 'Touche ton point de départ' : 'Touche ta destination'}</span><button type="button" onClick={() => picked()}>Annuler</button></div>}
        {ride && rideNow && !picks && <RideBar ride={ride} state={rideNow} route={network?.routesById[network.tripsById[ride.tripId]?.routeId ?? '']} dueAt={rideTime} onOpen={() => { if (cab && ride.vehicleId === selectedVehicleId) leaveCab(); else selectVehicle(ride.vehicleId) }} onEnd={endRide} />}
        {!wantedMap.failed && !wantedMap.part && <div className="map-status" role="status">Chargement de la carte…</div>}
      </main>
      <Panel detail={selection ? `${selection.kind}:${selection.id}` : null} label={selection ? 'Détail' : 'Lignes et véhicules'} head={head} lowered={cab || picks || menu} raised={typing}
        floating={selectedVehicle && !following && !cab && (
          <button type="button" className="follow" onClick={() => setFollowing(true)}><LocateFixed size={17} aria-hidden="true" /> Reprendre le suivi</button>
        )}>
        {selectedStop && network ? <StopSheet stop={selectedStop} network={network} troubles={troubles} alerts={alerts} vehicles={shown} live={live} now={now} onSelectVehicle={(id) => open({ kind: 'vehicle', id }, true)} onSelectStop={(id) => open({ kind: 'stop', id }, true)} onSelectLine={openLine}
            onGo={() => { setTripChoice({}); open({ kind: 'trip', id: writeTrip({ from: { kind: 'me' }, to: { kind: 'stop', id: selectedStop.id } }) }, true) }} />
          : selectedVehicleId ? <VehicleSheet key={selectedVehicleId} ride={ride?.vehicleId === selectedVehicleId ? ride : null} arrival={rideTime} onRide={(stop) => { if (selectedVehicle) startRide(selectedVehicle, stop) }} vehicle={selectedVehicle} searching={seeking} network={network} troubles={troubles} alerts={alerts} held={selectedVehicle?.tripId ? held.get(selectedVehicle.tripId) : undefined} live={live} now={now} onSelectStop={(id) => open({ kind: 'stop', id }, true)} onSelectLine={openLine}
            onCab={useFallbackMap || cab ? undefined : () => drive(selectedVehicleId)} />
            : selectedStopId ? <p className="empty">{network ? 'Cet arrêt n’existe plus dans les horaires publiés.' : 'Chargement des arrêts…'}</p>
            : onLine ? network && lineRoute ? <><AlertNotes alerts={alerts} routeIds={[lineRoute.id]} stopIds={lineStops} /><TroubleNote route={lineRoute} troubles={troubles} alerts={alerts} /><LineSheet key={lineRoute.id} route={lineRoute} network={network} now={quarter} running={listed.length} onSelectStop={(id) => open({ kind: 'stop', id }, true)} onShowVehicles={() => pickLine(lineRoute.id)} /></>
              : <p className="empty">{network ? 'Cette ligne n’existe plus dans les horaires publiés.' : 'Chargement des horaires…'}</p>
            : tripId !== null ? network ? <TripSheet id={tripId} network={network} troubles={troubles} alerts={alerts} place={place} live={live} now={quarter} vehicles={shown} myStops={myStops} choice={tripChoice} onChoice={setTripChoice} onChange={turn} onPick={pick} onTrace={setTrace} onSelectVehicle={(id) => open({ kind: 'vehicle', id }, true)} onSelectLine={openLine} ride={ride} onRide={startRide} onTyping={setTyping} />
              : <p className="empty">Chargement des horaires…</p>
            : punctual ? <PunctualSheet network={network} vehicles={shown} live={live} now={quarter} onSelectLine={openLine} />
            : racing ? <RaceSheet network={network} vehicles={shown} live={live} now={now} onSelectVehicle={(id) => open({ kind: 'vehicle', id }, true)} />
            : mine ? <MySheet stops={myStops} network={network} troubles={troubles} live={live} now={quarter} onSelectStop={(id) => open({ kind: 'stop', id }, true)} onNear={openNear} />
            : near ? <NearSheet place={place} network={network} troubles={troubles} live={live} now={quarter} onSelectStop={(id) => open({ kind: 'stop', id }, true)} />
            : <>
              {!selectedRouteId && network && <TroubleList network={network} troubles={troubles} alerts={alerts} onSelect={(id) => open({ kind: 'line', id })} />}
              {!selectedRouteId && isLive && settled && shown.length > 0 && !troubles.size && !alerts.length && <AllClear />}
              {selectedRouteId && <AlertNotes alerts={alerts} routeIds={[selectedRouteId]} />}
              {selectedRouteId && network?.routesById[selectedRouteId] && <TroubleNote route={network.routesById[selectedRouteId]} troubles={troubles} alerts={alerts} />}
              {selectedRouteId && network?.routesById[selectedRouteId] && <LineEntry route={network.routesById[selectedRouteId]} onOpen={() => open({ kind: 'line', id: selectedRouteId })} />}
              {!selectedRouteId && network && myStops.length > 0 && (
                <section className="my-stops" aria-label="Mes arrêts">
                  <h2 className="section-title">Mes arrêts <Legend /></h2>
                  <StopCards stops={myStops} network={network} troubles={troubles} live={live} now={quarter} onSelect={selectStop} />
                </section>
              )}
              <VehicleList network={network} vehicles={listed} live={live} now={now} filter={fleetFilter} onFilter={setFleetFilter} onSelect={selectVehicle}
              loading={searching} failed={Boolean(realtimeState.error)} error={realtimeState.error ?? networkState.error}>
              {!selectedRouteId && <><PunctualEntry onOpen={() => open({ kind: 'punctual', id: 'now' })} /><RaceEntry onOpen={() => open({ kind: 'race', id: 'now' })} /></>}
            </VehicleList></>}
      </Panel>
    </div>
  )
}

export default App
