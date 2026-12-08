import { LngLatBounds, Map as GLMap } from 'maplibre-gl'
import type { GeoJSONSource, MapMouseEvent } from 'maplibre-gl'
import type { FeatureCollection, LineString, Point } from 'geojson'
import { useEffect, useMemo, useRef, useState } from 'react'
import { DEFAULT_CENTER } from '../constants/endpoints'
import type { LatLng, StaticNetwork, Stop } from '../types/transit'
import { MapControls } from './MapControls'
import { StopInfoPanel } from './StopInfoPanel'
import { VehicleInfoPanel } from './VehicleInfoPanel'
import type { TransitMapProps } from './TransitMap'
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
type VectorProps = TransitMapProps & { onUnavailable: () => void }

export function VectorTransitMap(props: VectorProps) {
  const { network, vehicles, allVehicles, selectedVehicleId, selectedRouteId, showStops, showRoutes, loading, onUnavailable } = props
  const frame = useRef<HTMLDivElement>(null)
  const container = useRef<HTMLDivElement>(null)
  const mapRef = useRef<GLMap | null>(null)
  const actions = useRef(props)
  const [ready, setReady] = useState(false)
  const [mode, setMode] = useState<Mode>('2D')
  const [selectedStopId, setSelectedStopId] = useState<string | null>(null)
  const [stopOptions, setStopOptions] = useState<Stop[]>([])
  const selectedStop = showStops && selectedStopId && !selectedVehicleId ? network?.stopsById[selectedStopId] : undefined
  const selectedVehicle = allVehicles.find(({ id }) => id === selectedVehicleId)
  const selectedPoint = useRef(selectedVehicle)
  const routeShapes = useMemo(() => selectedRouteId ? network?.shapes.filter(({ routeId }) => routeId === selectedRouteId) : network?.shapes, [network, selectedRouteId])
  const routePoints = useMemo(() => selectedRouteId ? routeShapes?.flatMap(({ points }) => points) : undefined, [routeShapes, selectedRouteId])

  useEffect(() => { actions.current = props; selectedPoint.current = selectedVehicle }, [props, selectedVehicle])

  useEffect(() => {
    if (!container.current) return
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
      const features = map.queryRenderedFeatures([[x - 5, y - 5], [x + 5, y + 5]], { layers: [VEHICLE_LAYER, STOP_LAYER] })
      return features.find(({ layer }) => layer.id === VEHICLE_LAYER) ?? features[0]
    }
    map.on('mousemove', (event) => { map.getCanvas().style.cursor = hit(event) ? 'pointer' : '' })
    map.on('click', (event) => {
      const feature = hit(event)
      const id = feature?.properties.key
      if (typeof id !== 'string') return
      if (feature?.layer.id === VEHICLE_LAYER) {
        setSelectedStopId(null)
        actions.current.onSelectVehicle(id)
      } else {
        setSelectedStopId(id)
        actions.current.onClearVehicle()
      }
    })
    return () => { window.clearTimeout(timeout); observer.disconnect(); mapRef.current = null; map.remove() }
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
    map.setPaintProperty(ROUTE_LAYER, 'line-opacity', selectedRouteId ? 0.94 : 0.44)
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
    if (!ready) return
    const visible = selectedVehicle && !vehicles.some(({ id }) => id === selectedVehicle.id) ? [...vehicles, selectedVehicle] : vehicles
    const data: FeatureCollection<Point> = { type: 'FeatureCollection', features: visible.map((vehicle) => point(vehicle, {
      key: vehicle.id, route: vehicle.route?.shortName ?? '·', selected: vehicle.id === selectedVehicleId,
      color: vehicle.route?.color ?? '#233652', textColor: vehicle.route?.textColor ?? '#fff',
    })) }
    mapRef.current?.getSource<GeoJSONSource>(VEHICLE_LAYER)?.setData(data)
  }, [ready, vehicles, selectedVehicle, selectedVehicleId])

  useEffect(() => {
    const map = mapRef.current
    if (!ready || !map || !selectedVehicleId || !selectedPoint.current) return
    map.easeTo({ center: coordinates(selectedPoint.current), zoom: Math.max(15, map.getZoom()), duration: duration() })
  }, [ready, selectedVehicleId])

  useEffect(() => {
    const map = mapRef.current
    if (!ready || !map || selectedVehicleId || !routePoints?.length) return
    fit(map, routePoints)
  }, [ready, routePoints, selectedVehicleId])

  function changeMode(next: Mode) {
    const map = mapRef.current
    if (mode === next || !ready || !map) return
    const spatial = next === '3D'
    if (map.getLayer(BUILDINGS)) map.setLayoutProperty(BUILDINGS, 'visibility', spatial ? 'visible' : 'none')
    if (spatial) {
      map.setMaxPitch(65)
      map.dragRotate.enable()
      map.touchZoomRotate.enableRotation()
      map.touchPitch.enable()
      map.keyboard.enableRotation()
      map.jumpTo({ pitch: 55, bearing: -18, zoom: Math.max(15.15, map.getZoom()) })
    } else {
      map.dragRotate.disable()
      map.touchZoomRotate.disableRotation()
      map.touchPitch.disable()
      map.keyboard.disableRotation()
      map.jumpTo({ pitch: 0, bearing: 0 })
      map.setMaxPitch(0)
    }
    setMode(next)
  }

  return (
    <div className="transit-map" ref={frame} data-map-ready={ready} data-pitch="0">
      <div className="transit-canvas" ref={container} />
      <div className="map-view-label" aria-hidden="true"><i /><span>LE MANS MÉTROPOLE</span></div>
      {showStops && stopOptions.length > 0 && (
        <select className="map-stop-picker" aria-label="Arrêts visibles"
          value={stopOptions.some(({ id }) => id === selectedStop?.id) ? selectedStop?.id ?? '' : ''}
          onChange={(event) => { props.onClearVehicle(); setSelectedStopId(event.target.value || null) }}>
          <option value="">Arrêts visibles</option>
          {stopOptions.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
        </select>
      )}
      <div className="map-modes" role="group" aria-label="Perspective de la carte">
        <button type="button" aria-pressed={mode === '2D'} disabled={!ready} onClick={() => changeMode('2D')}>2D</button>
        <button type="button" aria-pressed={mode === '3D'} disabled={!ready} onClick={() => changeMode('3D')}>3D</button>
      </div>
      <MapControls onZoomIn={() => mapRef.current?.zoomIn({ duration: duration() })}
        onZoomOut={() => mapRef.current?.zoomOut({ duration: duration() })}
        onRecenter={() => {
          const map = mapRef.current
          if (!map) return
          if (mode === '3D') map.easeTo({ center: CENTER, zoom: 15.15, pitch: 55, bearing: -18, duration: duration() })
          else if (vehicles.length) fit(map, vehicles)
          else map.easeTo({ center: CENTER, zoom: HOME_ZOOM, duration: duration() })
        }} />
      <div className="map-key" aria-label="Légende des arrêts"><span><i />Bus</span><span><i />Tram</span><span><i />Mixte</span></div>
      {(!ready || loading) && <div className="map-status" role="status">{ready ? 'Chargement du réseau…' : 'Chargement du fond de carte…'}</div>}
      {selectedVehicle && <VehicleInfoPanel vehicle={selectedVehicle} onClose={props.onClearVehicle} />}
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
  for (const id of [ROUTE_LAYER, STOP_LAYER, VEHICLE_LAYER]) map.addSource(id, { type: 'geojson', data: EMPTY })
  const firstLabel = map.getStyle().layers.find(({ type }) => type === 'symbol')?.id
  map.addLayer({ id: ROUTE_LAYER, type: 'line', source: ROUTE_LAYER,
    layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: {
      'line-width': ['interpolate', ['linear'], ['zoom'], 11, 1, 16, 3.5], 'line-color': ['get', 'color'], 'line-opacity': 0.44,
    } }, firstLabel)
  map.addLayer({ id: STOP_LAYER, type: 'circle', source: STOP_LAYER, paint: {
    'circle-radius': ['case', ['==', ['get', 'selected'], true], 8, 4],
    'circle-color': ['match', ['get', 'kind'], 'Bus', '#bb4c34', 'Tram', '#315f91', 'Mixte', '#684781', '#575c65'],
    'circle-stroke-width': 1.5, 'circle-stroke-color': '#fff',
  } })
  map.addLayer({ id: VEHICLE_LAYER, type: 'circle', source: VEHICLE_LAYER, paint: {
    'circle-radius': ['case', ['==', ['get', 'selected'], true], 15, 11], 'circle-color': ['get', 'color'],
    'circle-stroke-width': ['case', ['==', ['get', 'selected'], true], 3, 1.5], 'circle-stroke-color': '#fff',
  } })
  map.addLayer({ id: 'setram-vehicle-labels', type: 'symbol', source: VEHICLE_LAYER, layout: {
    'text-field': ['get', 'route'], 'text-font': ['Noto Sans Bold'], 'text-size': 10, 'text-allow-overlap': true,
    'text-ignore-placement': true, 'text-pitch-alignment': 'viewport', 'text-rotation-alignment': 'viewport',
  }, paint: { 'text-color': ['get', 'textColor'] } })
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
  if (!bounds.isEmpty()) map.fitBounds(bounds, { padding: 48, maxZoom: 15, duration: duration() })
}

function coordinates({ lng, lat }: LatLng): [number, number] { return [lng, lat] }
function point(location: LatLng, properties: Record<string, string | boolean>) {
  return { type: 'Feature' as const, geometry: { type: 'Point' as const, coordinates: coordinates(location) }, properties }
}
function duration() { return window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 550 }
