import { canvas, divIcon, latLngBounds } from 'leaflet'
import type { LatLngBounds, Map as LeafletMap } from 'leaflet'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Circle, MapContainer, Marker, TileLayer, useMap, useMapEvents } from 'react-leaflet'
import { DEFAULT_CENTER } from '../constants/endpoints'
import type { LatLng, StaticNetwork, Vehicle } from '../types/transit'
import { BusMarker } from './BusMarker'
import { BOARDING_DETAIL_ZOOM } from './boardingMarkup'
import { followFraction } from '../utils/cameraFollow'
import { stopsAtZoom } from '../utils/visibleStops'
import { useAnimatedVehicles } from '../hooks/useAnimatedVehicles'
import type { FleetPlayback } from '../utils/fleetPlayback'
import { isInTown, WALK_M } from '../utils/nearby'
import type { Place } from '../utils/nearby'
import { coveredHeight, whenPanelRests } from '../utils/panelCover'
import { MapControls } from './MapControls'
import { RouteLayer } from './RouteLayer'
import { StopMarker } from './StopMarker'

export type TransitMapProps = {
  playback: FleetPlayback
  network?: StaticNetwork
  vehicles: Vehicle[]
  allVehicles: Vehicle[]
  selectedVehicleId: string | null
  selectedRouteId: string | null
  selectedStopId: string | null
  showStops: boolean
  showRoutes: boolean
  loading: boolean
  networkError?: string
  onSelectVehicle: (vehicleId: string) => void
  onSelectStop: (stopId: string) => void
  onClear: () => void
  following: boolean
  onPauseFollow: () => void
  /** Where the visitor is; the map goes there when `centred`. */
  me?: Place
  centred: boolean
  onNear: () => void
}

type Viewport = {
  bounds: LatLngBounds
  zoom: number
}

const STOP_DETAIL_ZOOM = 16
/** Above the vehicles, which would hide it in the town centre. */
const ME_ICON = divIcon({ className: 'me-dot', iconSize: [22, 22] })

export function TransitMap({
  playback,
  network,
  vehicles,
  allVehicles,
  selectedVehicleId,
  selectedRouteId,
  selectedStopId,
  showStops,
  showRoutes,
  loading,
  networkError,
  onSelectVehicle,
  onSelectStop,
  onClear, following, onPauseFollow, me, centred, onNear,
}: TransitMapProps) {
  const renderer = useMemo(() => canvas({ padding: 0.5, tolerance: 8 }), [])
  const selectedVehicle = useMemo(
    () => allVehicles.find((vehicle) => vehicle.id === selectedVehicleId),
    [allVehicles, selectedVehicleId],
  )
  const displayedVehicles = useMemo(() => {
    if (!selectedVehicle || vehicles.some((vehicle) => vehicle.id === selectedVehicle.id)) {
      return vehicles
    }

    return [...vehicles, selectedVehicle]
  }, [selectedVehicle, vehicles])
  const animatedVehicles = useAnimatedVehicles(playback, displayedVehicles, false, true, network)
  const displayedShapes = useMemo(() => {
    if (!network || !showRoutes) {
      return []
    }

    return selectedRouteId
      ? network.shapes.filter((shape) => shape.routeId === selectedRouteId)
      : network.shapes
  }, [network, selectedRouteId, showRoutes])
  return (
    <section className="transit-map">
        <MapContainer
          center={[DEFAULT_CENTER.lat, DEFAULT_CENTER.lng]}
          zoom={13}
          minZoom={11}
          maxZoom={18}
          zoomControl={false}
          renderer={renderer}
          preferCanvas
          zoomAnimation
          fadeAnimation
          markerZoomAnimation
          wheelDebounceTime={60}
          wheelPxPerZoomLevel={90}
          zoomDelta={0.5}
          zoomSnap={0.5}
          touchZoom="center"
          className="h-full w-full"
        >
          <TileLayer
            attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
            url="https://tile.openstreetmap.org/{z}/{x}/{y}.png"
            keepBuffer={3}
            updateWhenIdle
            updateWhenZooming={false}
          />

          <MapResizeController />
          <MapViewportController
            network={network}
            vehicles={vehicles}
            selectedVehicle={animatedVehicles.find(vehicle => vehicle.id === selectedVehicleId)}
            selectedVehicleId={selectedVehicleId}
            following={following} onPauseFollow={onPauseFollow}
            selectedRouteId={selectedRouteId}
          />

          <RouteLayer
            shapes={displayedShapes}
            routesById={network?.routesById}
            renderer={renderer}
            selectedRouteId={selectedRouteId}
          />

          {network && showStops ? (
            <StopsLayer
              network={network}
              selectedStopId={selectedStopId}
              selectedRouteId={selectedRouteId}
              onSelect={onSelectStop}
            />
          ) : null}

          {animatedVehicles.map((vehicle) => (
            <BusMarker
              key={vehicle.id}
              vehicle={vehicle}
              selected={vehicle.id === selectedVehicleId}
              onSelect={onSelectVehicle}
            />
          ))}

          <LeafletMapControls points={vehicles.length ? vehicles : network?.stationStops ?? []} onRecenter={onClear} onNear={onNear} />
          {me && <MyPlaceLayer me={me} centred={centred} />}
        </MapContainer>

        <div className="map-status" role="status" data-brief={!loading && !networkError}>{loading ? 'Chargement du réseau…' : networkError ?? 'Carte simplifiée : la 3D n’est pas disponible ici'}</div>
    </section>
  )
}

function StopsLayer({
  network,
  selectedStopId,
  selectedRouteId,
  onSelect,
}: {
  network: StaticNetwork
  selectedStopId: string | null
  selectedRouteId: string | null
  onSelect: (stopId: string) => void
}) {
  const map = useMap()
  const [viewport, setViewport] = useState<Viewport>(() => ({
    bounds: map.getBounds(),
    zoom: map.getZoom(),
  }))
  const updateViewport = useCallback(() => {
    setViewport({
      bounds: map.getBounds(),
      zoom: map.getZoom(),
    })
  }, [map])

  useMapEvents({
    moveend: updateViewport,
    zoomend: updateViewport,
  })

  const visibleStops = useMemo(() => {
    const paddedBounds = viewport.bounds.pad(0.18)
    // Leaflet's zoom levels are one above MapLibre's for the same scale.
    const stops = stopsAtZoom(network, viewport.zoom - 1, selectedRouteId, (stop) => paddedBounds.contains([stop.lat, stop.lng]))
    const selected = selectedStopId ? network.stopsById[selectedStopId] : undefined
    return selected && !stops.includes(selected) ? [...stops, selected] : stops
  }, [network, viewport, selectedRouteId, selectedStopId])

  return visibleStops.map((stop) => (
    <StopMarker
      key={stop.id}
      stop={stop}
      detailed={viewport.zoom >= STOP_DETAIL_ZOOM}
      selected={stop.id === selectedStopId}
      onSelect={onSelect}
    />
  ))
}

function MapViewportController({
  network,
  vehicles,
  selectedVehicle,
  selectedVehicleId,
  selectedRouteId, following, onPauseFollow,
}: {
  network?: StaticNetwork
  vehicles: Vehicle[]
  selectedVehicle?: Vehicle
  selectedVehicleId: string | null
  selectedRouteId: string | null
  following: boolean
  onPauseFollow: () => void
}) {
  const map = useMap()
  const initialFitDone = useRef(false)
  const followedPoint = useRef(selectedVehicle)
  useEffect(() => { followedPoint.current = selectedVehicle }, [selectedVehicle])
  useEffect(() => { map.on('dragstart', onPauseFollow); return () => { map.off('dragstart', onPauseFollow) } }, [map, onPauseFollow])
  const previousRouteId = useRef<string | null>(null)

  useEffect(() => {
    if (initialFitDone.current || !vehicles.length) {
      return
    }

    fitMapToPoints(map, vehicles, 14, false)
    initialFitDone.current = true
  }, [map, vehicles])

  useEffect(() => {
    if (!following || !selectedVehicleId) return
    let focused = false
    let raf = 0
    let previous = performance.now()
    function tick(time: number) {
      raf = requestAnimationFrame(tick)
      const elapsed = time - previous
      previous = time
      const target = followedPoint.current
      if (!target || target.id !== selectedVehicleId) return
      if (!focused) {
        focused = true
        map.setView([target.lat, target.lng], Math.max(15, map.getZoom()), { animate: false })
        return
      }
      const current = map.project(map.getCenter())
      const delta = map.project([target.lat, target.lng]).subtract(current)
      // Leaflet rounds panning to whole pixels.
      const fraction = followFraction(Math.hypot(delta.x, delta.y), elapsed, 1)
      if (fraction) map.panTo(map.unproject(current.add(delta.multiplyBy(fraction))), { animate: false })
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [map, selectedVehicleId, following])

  useEffect(() => {
    if (selectedRouteId === previousRouteId.current) {
      return
    }

    previousRouteId.current = selectedRouteId

    if (!selectedRouteId || selectedVehicleId) {
      return
    }

    const routePoints = network?.shapes
      .filter((shape) => shape.routeId === selectedRouteId)
      .flatMap((shape) => shape.points)
    fitMapToPoints(map, vehicles.length ? vehicles : routePoints ?? [], 15)
  }, [map, network, selectedRouteId, selectedVehicleId, vehicles])

  return null
}

function MapResizeController() {
  const map = useMap()
  useEffect(() => {
    const container = map.getContainer()
    function syncZoom() {
      container.toggleAttribute('data-boarding-close', map.getZoom() >= BOARDING_DETAIL_ZOOM)
      container.toggleAttribute('data-overview', map.getZoom() < 14)
    }
    syncZoom()
    map.on('zoomend', syncZoom)
    return () => { map.off('zoomend', syncZoom) }
  }, [map])

  useEffect(() => {
    const container = map.getContainer()
    let animationFrame = 0
    const observer = new ResizeObserver(() => {
      window.cancelAnimationFrame(animationFrame)
      animationFrame = window.requestAnimationFrame(() => map.invalidateSize({ pan: false }))
    })

    observer.observe(container)

    return () => {
      window.cancelAnimationFrame(animationFrame)
      observer.disconnect()
    }
  }, [map])

  return null
}

function MyPlaceLayer({ me, centred }: { me: Place; centred: boolean }) {
  const map = useMap()
  const latest = useRef(me)
  useEffect(() => { latest.current = me }, [me])
  const located = isInTown(me)
  useEffect(() => {
    if (!centred || !located) return
    return whenPanelRests(map.getContainer(), () => {
      const zoom = Math.max(16, map.getZoom()), { x, y } = map.project([latest.current.lat, latest.current.lng], zoom)
      map.setView(map.unproject([x, y + coveredHeight(map.getContainer()) / 2], zoom), zoom)
    })
  }, [map, centred, located])
  return (
    <>
      {me.accuracy > 30 && <Circle center={[me.lat, me.lng]} radius={Math.min(me.accuracy, WALK_M)} pathOptions={{ stroke: false, fillColor: '#1a66d9', fillOpacity: .12 }} interactive={false} />}
      <Marker position={[me.lat, me.lng]} icon={ME_ICON} zIndexOffset={10_000} interactive={false} keyboard={false} />
    </>
  )
}

function LeafletMapControls({ points, onRecenter, onNear }: { points: LatLng[]; onRecenter: () => void; onNear: () => void }) {
  const map = useMap()

  return (
    <MapControls
      onZoomIn={() => map.zoomIn(0.5)}
      onZoomOut={() => map.zoomOut(0.5)}
      onNear={onNear}
      onRecenter={() => { onRecenter(); fitMapToPoints(map, points, 14) }}
    />
  )
}

function fitMapToPoints(map: LeafletMap, points: LatLng[], maxZoom: number, animate = true) {
  if (!points.length) {
    return
  }

  const bounds = latLngBounds(points.map((point) => [point.lat, point.lng]))
  map.fitBounds(bounds, {
    animate,
    duration: animate ? 0.4 : 0,
    maxZoom,
    padding: [44, 44],
  })
}
