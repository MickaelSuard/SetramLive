import { LngLatBounds, Map as GLMap, Marker as GLMarker } from 'maplibre-gl'
import type { GeoJSONSource, MapGeoJSONFeature, MapMouseEvent } from 'maplibre-gl'
import type { FeatureCollection, LineString, Point, Polygon } from 'geojson'
import { useEffect, useMemo, useRef, useState } from 'react'
import { DEFAULT_CENTER } from '../constants/endpoints'
import { useAnimatedVehicles } from '../hooks/useAnimatedVehicles'
import { followFraction } from '../utils/cameraFollow'
import type { LatLng, StaticNetwork, Stop } from '../types/transit'
import { vehicleBoardingPoints, vehicleFront, vehicleGeometry, vehicleIsBoarding, vehicleKind, vehicleMapPosition } from '../utils/vehicleModels'
import { VEHICLE_DETAIL_ZOOM, vehicleIconSize, vehicleZoomRanges } from '../utils/vehicleZoom'

import { MapControls } from './MapControls'
import { BOARDING_DETAIL_ZOOM, boardingMarkup } from './boardingMarkup'
import { StopInfoPanel } from './StopInfoPanel'
import { VehicleInfoPanel } from './VehicleInfoPanel'
import type { TransitMapProps } from './TransitMap'
import { vehiclePictogram, VEHICLE_MODELS, VEHICLE_PICTOGRAMS } from './vehiclePictograms'
import 'maplibre-gl/dist/maplibre-gl.css'

const CENTER = coordinates(DEFAULT_CENTER)
const HOME_ZOOM = 12.6
const DETAIL_ZOOM = 15.5
const BUILDINGS = 'building-3d'
const STOP_LAYER = 'setram-stops'
const VEHICLE_LAYER = 'setram-vehicles'
const ROUTE_LAYER = 'setram-routes'
const EMPTY: FeatureCollection = { type: 'FeatureCollection', features: [] }

type Mode = '2D' | '3D'
type VectorProps = TransitMapProps & { onUnavailable: () => void; preferredMode: Mode; onModeChange: (mode: Mode) => void }

export function VectorTransitMap(props: VectorProps) {
  const { network, vehicles, allVehicles, selectedVehicleId, selectedRouteId, showStops, showRoutes, loading, networkError, onUnavailable } = props
  const frame = useRef<HTMLDivElement>(null)
  const container = useRef<HTMLDivElement>(null)
  const mapRef = useRef<GLMap | null>(null)
  const pointerOnMap = useRef(false)
  const displays = useRef(new Map<string, { marker: GLMarker; element: HTMLButtonElement; signature: string }>())
  const boardingScenes = useRef(new Map<string, GLMarker>())
  const flatZoom = useRef(HOME_ZOOM)
  const actions = useRef(props)
  const [ready, setReady] = useState(false)
  const [mode, setMode] = useState<Mode>('2D')
  const [selectedStopId, setSelectedStopId] = useState<string | null>(null)
  const [stopOptions, setStopOptions] = useState<Stop[]>([])
  const selectedStop = showStops && selectedStopId && !selectedVehicleId ? network?.stopsById[selectedStopId] : undefined
  const selectedVehicle = allVehicles.find(({ id }) => id === selectedVehicleId)
  const visibleVehicles = useMemo(() => selectedVehicle && !vehicles.some(({ id }) => id === selectedVehicle.id)
    ? [...vehicles, selectedVehicle] : vehicles, [selectedVehicle, vehicles])
  const animatedVehicles = useAnimatedVehicles(visibleVehicles, true, ready, network)
  const followedVehicle = animatedVehicles.find(({ id }) => id === selectedVehicleId)
  const tramCount = visibleVehicles.filter((vehicle) => vehicle.route?.type === 'Tram').length
  const busCount = visibleVehicles.filter((vehicle) => vehicle.route?.type === 'Bus').length
  const selectedPoint = useRef(followedVehicle ?? selectedVehicle)
  const routeShapes = useMemo(() => selectedRouteId ? network?.shapes.filter(({ routeId }) => routeId === selectedRouteId) : network?.shapes, [network, selectedRouteId])
  const routePoints = useMemo(() => selectedRouteId ? routeShapes?.flatMap(({ points }) => points) : undefined, [routeShapes, selectedRouteId])

  useEffect(() => { actions.current = props }, [props])
  useEffect(() => {
    if (!ready || !window.matchMedia('(max-width: 740px)').matches) return
    // On small screens the credits open unfolded, then shrink to their (i) button as they do on the first drag.
    const fold = window.setTimeout(() => frame.current?.querySelector('.maplibregl-compact-show')?.classList.remove('maplibregl-compact-show'), 6000)
    return () => window.clearTimeout(fold)
  }, [ready])
  useEffect(() => { selectedPoint.current = followedVehicle ?? selectedVehicle }, [followedVehicle, selectedVehicle])

  useEffect(() => {
    if (!container.current) return
    const mountedDisplays = displays.current
    const mountedScenes = boardingScenes.current
    let map: GLMap
    try {
      map = new GLMap({ container: container.current, style: 'https://tiles.openfreemap.org/styles/liberty', center: CENTER,
        zoom: HOME_ZOOM, minZoom: 10, maxZoom: 19, maxPitch: 0, dragRotate: false, pitchWithRotate: false,
        touchPitch: false, renderWorldCopies: false })
    } catch {
      onUnavailable()
      return
    }
    mapRef.current = map
    map.touchZoomRotate.disableRotation()
    map.keyboard.disableRotation()
    map.getCanvas().setAttribute('aria-label', 'Carte des bus et tramways du Mans')
    const timeout = window.setTimeout(onUnavailable, 18000)
    const observer = new ResizeObserver(() => map.resize())
    observer.observe(container.current)
    const trackPitch = () => { frame.current?.setAttribute('data-pitch', String(map.getPitch())) }
    map.on('pitch', trackPitch)
    const onBasemapReady = () => {
      // A load event can also occur after failed tiles. Require actual vector data.
      if (!map.getSource('openmaptiles') || !map.querySourceFeatures('openmaptiles', { sourceLayer: 'transportation' }).length) return
      map.off('idle', onBasemapReady)
      window.clearTimeout(timeout)
      addLayers(map)
      setReady(true)
    }
    map.on('idle', onBasemapReady)

    const hit = (event: MapMouseEvent) => {
      if (!map.getLayer(STOP_LAYER)) return null
      const { x, y } = event.point
      const zoom = map.getZoom()
      const spatial = map.getLayoutProperty(VEHICLE_MODELS, 'visibility') === 'visible'
      const { iconMax } = vehicleZoomRanges(spatial)
      const layers = ['setram-vehicle-labels', STOP_LAYER, zoom < iconMax ? VEHICLE_PICTOGRAMS : VEHICLE_MODELS]
      // Overview icons are smaller than a fingertip: look precisely first, then take the nearest one around.
      for (const reach of [5, 16]) {
        const features = map.queryRenderedFeatures([[x - reach, y - reach], [x + reach, y + reach]], { layers })
        const distance = ({ geometry }: MapGeoJSONFeature) => geometry.type === 'Point' ? map.project(geometry.coordinates as [number, number]).dist(event.point) : 0
        const candidates = features.filter(({ layer }) => layer.id !== STOP_LAYER)
        const nearest = (candidates.length ? candidates : features).sort((a, b) => distance(a) - distance(b))[0]
        if (nearest) return nearest
      }
      return undefined
    }
    map.on('mousemove', (event) => { map.getCanvas().style.cursor = hit(event) ? 'pointer' : '' })
    const pointerEvents = new AbortController()
    map.getCanvas().addEventListener('pointerdown', () => { pointerOnMap.current = true }, { signal: pointerEvents.signal })
    const endPointer = () => { pointerOnMap.current = false }
    window.addEventListener('pointerup', endPointer, { signal: pointerEvents.signal })
    window.addEventListener('pointercancel', endPointer, { signal: pointerEvents.signal })
    window.addEventListener('blur', endPointer, { signal: pointerEvents.signal })
    map.on('dragstart', () => actions.current.onPauseFollow())
    map.on('click', (event) => {
      const feature = hit(event)
      const id = feature?.properties.key
      if (typeof id !== 'string') return
      if (feature?.layer.id !== STOP_LAYER) {
        setSelectedStopId(null)
        actions.current.onSelectVehicle(id)
      } else {
        setSelectedStopId(id)
        actions.current.onClearVehicle()
      }
    })
    return () => {
      window.clearTimeout(timeout)
      observer.disconnect()
      pointerEvents.abort()
      endPointer()
      mountedDisplays.forEach(({ marker }) => marker.remove())
      mountedDisplays.clear()
      mountedScenes.forEach(marker => marker.remove())
      mountedScenes.clear()
      mapRef.current = null
      map.remove()
    }
  }, [onUnavailable])

  useEffect(() => {
    if (selectedVehicleId || !showStops) {
      // oxlint-disable-next-line react/set-state-in-effect
      setSelectedStopId(null)
    }
  }, [selectedVehicleId, showStops])

  useEffect(() => {
    const map = mapRef.current
    if (!ready || !map) return
    const data: FeatureCollection<LineString> = { type: 'FeatureCollection', features: showRoutes ? (routeShapes ?? [])
      .filter(({ points }) => points.length > 1).map(({ routeId, points }) => ({
        type: 'Feature', properties: { color: network?.routesById[routeId]?.color ?? '#68768c' },
        geometry: { type: 'LineString', coordinates: points.map(coordinates) },
      })) : [] }
    map.getSource<GeoJSONSource>(ROUTE_LAYER)?.setData(data)
    map.setPaintProperty(ROUTE_LAYER, 'line-opacity', selectedRouteId ? 0.94 : 0.34)
  }, [ready, network, routeShapes, selectedRouteId, showRoutes])

  useEffect(() => {
    const map = mapRef.current
    if (!ready || !map) return
    function update() {
      if (!map) return
      const stops = network && showStops ? visibleStops(map, network) : []
      setStopOptions(stops)
      const data: FeatureCollection<Point> = { type: 'FeatureCollection', features: stops.map((stop) => point(stop, {
        key: stop.id, selected: stop.id === selectedStop?.id,
        kind: stop.transportTypes.length > 1 ? 'Mixte' : stop.transportTypes[0] ?? 'Transport',
      })) }
      map.getSource<GeoJSONSource>(STOP_LAYER)?.setData(data)
    }
    update()
    map.on('moveend', update)
    return () => { map.off('moveend', update) }
  }, [ready, network, showStops, selectedStop?.id])

  useEffect(() => {
    const map = mapRef.current
    if (!ready || !map) return
    const data: FeatureCollection<Point> = { type: 'FeatureCollection', features: animatedVehicles.map((vehicle) => point(mode === '3D' ? vehicleMapPosition(vehicle) : vehicle, {
      key: vehicle.id, route: vehicle.route?.shortName ?? '·', selected: vehicle.id === selectedVehicleId,
      icon: vehiclePictogram(map, vehicleKind(vehicle), vehicle.route?.color, vehicle.bearing !== undefined, vehicleIsBoarding(vehicle)), rotation: vehicle.bearing === undefined ? 0 : vehicle.bearing - 90,
    })) }
    map.getSource<GeoJSONSource>(VEHICLE_LAYER)?.setData(data)
    const models: FeatureCollection<Polygon> = { type: 'FeatureCollection', features: mode === '3D'
      ? animatedVehicles.flatMap((vehicle) => vehicleGeometry(vehicle, vehicle.id === selectedVehicleId, vehicle.trail)) : [] }
    map.getSource<GeoJSONSource>(VEHICLE_MODELS)?.setData(models)
  }, [ready, animatedVehicles, selectedVehicleId, mode])

  useEffect(() => {
    const map = mapRef.current
    if (!ready || !map) return
    const mounted = displays.current
    const scenes = boardingScenes.current
    function sync() {
      if (!map) return
      const zoom = map.getZoom()
      const bounds = map.getBounds()
      const visible = new Set<string>()
      const activeScenes = new Set<string>()
      if (zoom >= BOARDING_DETAIL_ZOOM) for (const vehicle of animatedVehicles) {
        if (activeScenes.size >= 16 || !vehicleIsBoarding(vehicle) || !bounds.contains(coordinates(vehicle))) continue
        activeScenes.add(vehicle.id)
        const spatial = mode === '3D'
        const { door, pavement } = vehicleBoardingPoints(vehicle, spatial, vehicle.trail)
        const point = coordinates(door)
        const entrance = map.project(point), outside = map.project(coordinates(pavement))
        const dx = outside.x - entrance.x, dy = outside.y - entrance.y
        const length = Math.hypot(dx, dy) || 1
        const ux = dx / length, uy = dy / length
        let scene = scenes.get(vehicle.id)
        if (!scene) {
          const element = document.createElement('div')
          element.className = 'vehicle-boarding'
          element.setAttribute('aria-hidden', 'true')
          element.innerHTML = boardingMarkup
          scene = new GLMarker({ element }).setLngLat(point).addTo(map)
          scenes.set(vehicle.id, scene)
        }
        const element = scene.getElement()
        const distance = spatial ? Math.max(19, Math.min(42, length)) : 25
        element.style.setProperty('--boarding-x', `${ux * distance}px`)
        element.style.setProperty('--boarding-y', `${uy * distance}px`)
        const threshold = spatial ? 0 : 7
        scene.setOffset([ux * threshold, uy * threshold]).setLngLat(point)
      }
      for (const [id, scene] of scenes) if (!activeScenes.has(id)) { scene.remove(); scenes.delete(id) }
      const positions: { x: number; y: number; halfWidth: number }[] = []
      const candidates = mode === '3D' ? [...animatedVehicles].sort((a, b) => Number(b.id === selectedVehicleId) - Number(a.id === selectedVehicleId)) : []
      for (const vehicle of candidates) {
        const selected = vehicle.id === selectedVehicleId
        if (zoom < VEHICLE_DETAIL_ZOOM || (!selected && (!bounds.contains(coordinates(vehicle)) || visible.size >= 16))) continue
        const front = coordinates(vehicleFront(vehicle, vehicle.trail))
        const destination = vehicle.destination ?? 'Destination inconnue'
        // Approximate the height of the roof while keeping the text upright and tappable.
        const pixelsPerMetre = 512 * 2 ** zoom / (40_075_017 * Math.cos(vehicle.lat * Math.PI / 180))
        const lift = 5 * pixelsPerMetre * Math.sin(map.getPitch() * Math.PI / 180)
        const { x, y } = map.project(front)
        const halfWidth = Math.min(80, 14 + destination.length * 3.1)
        const screenY = y - lift
        if (!selected && positions.some(p => Math.abs(p.x - x) < p.halfWidth + halfWidth + 6 && Math.abs(p.y - screenY) < 44)) continue
        positions.push({ x, y: screenY, halfWidth })
        visible.add(vehicle.id)
        let display = mounted.get(vehicle.id)
        if (!display) {
          const element = document.createElement('button')
          element.type = 'button'
          element.setAttribute('role', 'button')
          element.className = 'vehicle-front-display'
          element.innerHTML = '<strong></strong><span class="vehicle-headsign"><span class="vehicle-headsign-text"></span></span><small></small>'
          element.addEventListener('click', event => {
            event.stopPropagation()
            setSelectedStopId(null)
            actions.current.onSelectVehicle(vehicle.id)
          })
          display = { marker: new GLMarker({ element, anchor: 'bottom' }), element, signature: '' }
          display.marker.setLngLat(front).addTo(map)
          mounted.set(vehicle.id, display)
        }
        const line = vehicle.route?.shortName ?? vehicle.routeId ?? (vehicleKind(vehicle) === 'tram' ? 'Tram' : 'Bus')
        const number = `N° ${vehicle.label}`
        const signature = JSON.stringify([line, destination, number, selected])
        if (display.signature !== signature) {
          display.signature = signature
          const [route, headsign, fleetNumber] = Array.from(display.element.children) as HTMLElement[]
          const text = headsign.firstElementChild as HTMLElement
          route.textContent = line
          text.textContent = destination
          fleetNumber.textContent = number
          const overflow = Math.max(0, text.offsetWidth - headsign.clientWidth)
          headsign.dataset.scroll = String(overflow > 0)
          headsign.style.setProperty('--headsign-shift', `${overflow}px`)
          headsign.style.setProperty('--headsign-duration', `${2.5 + overflow / 28}s`)
          display.element.title = `${line} • ${destination} • ${number}`
          display.element.setAttribute('aria-label', `Ouvrir la fiche : ${line} vers ${destination}, véhicule ${vehicle.label}`)
          display.element.setAttribute('aria-pressed', String(selected))
        }
        display.marker.setOffset([0, -lift]).setLngLat(front)
      }
      for (const [id, { marker }] of mounted) if (!visible.has(id)) { marker.remove(); mounted.delete(id) }
    }
    sync()
    map.on('move', sync)
    return () => { map.off('move', sync) }
  }, [ready, mode, animatedVehicles, selectedVehicleId])

  useEffect(() => {
    const map = mapRef.current
    if (!props.following || !ready || !map || !selectedVehicleId || !selectedPoint.current) return
    const position = mode === '3D' ? vehicleMapPosition(selectedPoint.current) : selectedPoint.current
    map.easeTo({ center: coordinates(position), zoom: Math.max(mode === '3D' ? VEHICLE_DETAIL_ZOOM + .1 : 15, map.getZoom()),
      offset: focusOffset(map), duration: duration() })
  }, [ready, selectedVehicleId, mode, props.following])

  useEffect(() => {
    const map = mapRef.current
    if (!props.following || !ready || !map || !selectedVehicleId) return
    let raf = 0
    let previous = performance.now()
    function tick(time: number) {
      raf = requestAnimationFrame(tick)
      const elapsed = time - previous
      previous = time
      const vehicle = selectedPoint.current
      if (!map || !vehicle || vehicle.id !== selectedVehicleId || pointerOnMap.current || map.isMoving()) return
      const position = mode === '3D' ? vehicleMapPosition(vehicle) : vehicle
      const point = map.project(coordinates(position))
      const center = map.project(map.getCenter())
      const [dx, dy] = focusOffset(map)
      const x = point.x - dx - center.x, y = point.y - dy - center.y
      const fraction = followFraction(Math.hypot(x, y), elapsed)
      if (fraction) map.setCenter(map.unproject([center.x + x * fraction, center.y + y * fraction]))
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [ready, selectedVehicleId, mode, props.following])

  useEffect(() => {
    const map = mapRef.current
    if (!ready || !map || selectedVehicleId || !routePoints?.length) return
    fit(map, routePoints)
  }, [ready, routePoints, selectedVehicleId])

  useEffect(() => {
    const next = props.preferredMode
    const map = mapRef.current
    if (mode === next || !ready || !map) return
    const spatial = next === '3D'
    if (map.getLayer(BUILDINGS)) map.setLayoutProperty(BUILDINGS, 'visibility', spatial ? 'visible' : 'none')
    map.setLayoutProperty(VEHICLE_MODELS, 'visibility', spatial ? 'visible' : 'none')
    map.setLayerZoomRange(VEHICLE_PICTOGRAMS, 0, vehicleZoomRanges(spatial).iconMax)
    map.setLayoutProperty(VEHICLE_PICTOGRAMS, 'icon-size', vehicleIconSize(spatial))
    if (spatial) {
      flatZoom.current = map.getZoom()
      map.setMaxPitch(65)
      map.dragRotate.enable()
      map.touchZoomRotate.enableRotation()
      map.touchPitch.enable()
      map.keyboard.enableRotation()
      map.jumpTo({ pitch: 53, bearing: -18, zoom: Math.max(15.55, map.getZoom()) })
    } else {
      map.dragRotate.disable()
      map.touchZoomRotate.disableRotation()
      map.touchPitch.disable()
      map.keyboard.disableRotation()
      map.jumpTo({ pitch: 0, bearing: 0, zoom: flatZoom.current })
      map.setMaxPitch(0)
    }
    setMode(next)
  }, [ready, mode, props.preferredMode])

  return (
    <div className="transit-map" ref={frame} data-map-ready={ready} data-pitch="0" data-vehicle-renderer={mode === '2D' ? 'pictograms' : 'volumes'} data-bus-count={busCount} data-tram-count={tramCount}>
      <div className="transit-canvas" ref={container} />

      {showStops && stopOptions.length > 0 && (
        <select className="map-stop-picker" aria-label="Arrêts visibles"
          value={stopOptions.some(({ id }) => id === selectedStop?.id) ? selectedStop?.id ?? '' : ''}
          onChange={(event) => { props.onClearVehicle(); setSelectedStopId(event.target.value || null) }}>
          <option value="">Arrêts visibles</option>
          {stopOptions.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
        </select>
      )}
      <div className="map-modes" role="group" aria-label="Perspective de la carte">
        <button type="button" aria-pressed={mode === '2D'} disabled={!ready} onClick={() => props.onModeChange('2D')}>2D</button>
        <button type="button" aria-pressed={mode === '3D'} disabled={!ready} onClick={() => props.onModeChange('3D')}>3D</button>
      </div>
      <MapControls onZoomIn={() => mapRef.current?.zoomIn({ duration: duration() })}
        onZoomOut={() => mapRef.current?.zoomOut({ duration: duration() })}
        onRecenter={() => {
          const map = mapRef.current
          if (!map) return
          props.onClearVehicle()
          if (vehicles.length) fit(map, vehicles)
          else map.easeTo({ center: CENTER, zoom: HOME_ZOOM, duration: duration() })
        }} />
      <div className="map-key glass" role="group" aria-label="Légende des arrêts"><b>Arrêts</b><span><i />Bus</span><span><i />Tram</span><span><i />Mixte</span></div>
      {(!ready || loading || networkError) && <div className="map-status" role="status">{!ready ? 'Chargement du fond de carte…' : loading ? 'Chargement du réseau…' : networkError}</div>}
      {selectedVehicle && <VehicleInfoPanel vehicle={selectedVehicle} onClose={props.onClearVehicle} following={props.following} onResumeFollow={props.onResumeFollow} />}
      {selectedStop && network && <StopInfoPanel stop={selectedStop} network={network} vehicles={allVehicles}
        onClose={() => setSelectedStopId(null)} onSelectVehicle={(id) => { setSelectedStopId(null); props.onSelectVehicle(id) }} />}
    </div>
  )
}

function addLayers(map: GLMap) {
  if (map.getLayer('poi_transit')) map.setLayoutProperty('poi_transit', 'visibility', 'none')
  if (map.getLayer(BUILDINGS)) {
    map.setLayoutProperty(BUILDINGS, 'visibility', 'none')
    map.setPaintProperty(BUILDINGS, 'fill-extrusion-height', ['to-number', ['get', 'render_height'], 6])
    map.setPaintProperty(BUILDINGS, 'fill-extrusion-base', ['to-number', ['get', 'render_min_height'], 0])
  }
  for (const id of [ROUTE_LAYER, STOP_LAYER, VEHICLE_LAYER, VEHICLE_MODELS]) map.addSource(id, {
    type: 'geojson', data: EMPTY,
    ...(id === ROUTE_LAYER ? { attribution: 'Tracés tram © <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>' } : {}),
  })
  const firstLabel = map.getStyle().layers.find(({ type }) => type === 'symbol')?.id
  map.addLayer({ id: ROUTE_LAYER, type: 'line', source: ROUTE_LAYER,
    layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: {
      'line-width': ['interpolate', ['linear'], ['zoom'], 11, 1, 16, 3.5], 'line-color': ['get', 'color'], 'line-opacity': 0.34,
    } }, firstLabel)
  map.addLayer({ id: STOP_LAYER, type: 'circle', source: STOP_LAYER, paint: {
    'circle-radius': ['case', ['==', ['get', 'selected'], true], 8, 4],
    'circle-color': ['match', ['get', 'kind'], 'Bus', '#bb4c34', 'Tram', '#315f91', 'Mixte', '#684781', '#575c65'],
    'circle-stroke-width': 1.5, 'circle-stroke-color': '#fff',
  } })
  map.addLayer({ id: VEHICLE_MODELS, type: 'fill-extrusion', minzoom: vehicleZoomRanges(true).volumeMin, source: VEHICLE_MODELS,
    layout: { visibility: 'none' }, paint: {
      'fill-extrusion-color': ['get', 'color'], 'fill-extrusion-height': ['get', 'height'],
      'fill-extrusion-base': ['get', 'base'], 'fill-extrusion-vertical-gradient': true,
      'fill-extrusion-opacity': 1,
  } })
  map.addLayer({ id: VEHICLE_PICTOGRAMS, type: 'symbol', source: VEHICLE_LAYER, layout: {
    'icon-image': ['get', 'icon'], 'icon-rotate': ['get', 'rotation'],
    'icon-size': vehicleIconSize(false),
    'icon-rotation-alignment': 'map', 'icon-pitch-alignment': 'viewport', 'icon-allow-overlap': true,
    'icon-ignore-placement': true, 'symbol-sort-key': ['case', ['==', ['get', 'selected'], true], 2, 1],
  } })

  map.addLayer({ id: 'setram-vehicle-labels', type: 'symbol', source: VEHICLE_LAYER, layout: {
    'text-field': ['get', 'route'], 'text-font': ['Noto Sans Bold'], 'text-size': 11,
    'text-offset': ['interpolate', ['linear'], ['zoom'], 11, ['literal', [0, 1.1]], 13, ['literal', [0, 1.35]], 15, ['literal', [0, 1.9]]], 'text-ignore-placement': true, 'text-pitch-alignment': 'viewport', 'text-rotation-alignment': 'viewport',
  }, paint: { 'text-color': '#172b43', 'text-halo-color': '#fff', 'text-halo-width': 1.5 } })
}

function visibleStops(map: GLMap, network: StaticNetwork): Stop[] {
  if (map.getZoom() < 14.5) {
    const { clientWidth, clientHeight } = map.getContainer()
    const center = map.project(map.getCenter())
    const radius = Math.min(clientWidth, clientHeight) * 0.42
    return network.stationStops.filter(({ transportTypes }) => transportTypes.includes('Bus') || transportTypes.includes('Tram'))
      .map((stop) => ({ stop, distance: map.project(coordinates(stop)).dist(center) }))
      .filter(({ distance }) => distance <= radius).sort((a, b) => a.distance - b.distance).slice(0, 28).map(({ stop }) => stop)
  }
  const bounds = map.getBounds()
  const detail = map.getZoom() >= DETAIL_ZOOM
  return (detail ? network.stops : network.stationStops).filter((stop) => (!detail || stop.locationType !== '1') && bounds.contains(coordinates(stop))).slice(0, 450)
}

function fit(map: GLMap, points: LatLng[]) {
  const bounds = new LngLatBounds()
  for (const point of points) bounds.extend(coordinates(point))
  if (!bounds.isEmpty()) map.fitBounds(bounds, { padding: 48, maxZoom: 15, pitch: map.getPitch(), bearing: map.getBearing(), duration: duration() })
}

function focusOffset(map: GLMap): [number, number] {
  const { width, height } = map.getContainer().getBoundingClientRect()
  const detail = map.getContainer().parentElement?.querySelector('.map-detail')?.getBoundingClientRect()
  if (width <= 740 && detail) return [0, -Math.min(detail.height * 0.46, height * 0.23)]
  const fleet = map.getContainer().closest('.setram-app')?.querySelector('.setram-fleet')?.getBoundingClientRect()
  if (!fleet) return [0, 0]
  return fleet.width > width * 0.6 ? [0, -Math.min(fleet.height * 0.55, height * 0.2)] : [fleet.width * 0.48, -height * 0.04]
}

function coordinates({ lng, lat }: LatLng): [number, number] { return [lng, lat] }
function point(location: LatLng, properties: Record<string, string | number | boolean>) {
  return { type: 'Feature' as const, geometry: { type: 'Point' as const, coordinates: coordinates(location) }, properties }
}
function duration() { return window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 550 }
