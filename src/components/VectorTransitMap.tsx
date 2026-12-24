import { LngLat, LngLatBounds, Map as GLMap, Marker as GLMarker } from 'maplibre-gl'
import type { ExpressionSpecification, FilterSpecification, GeoJSONSource, MapGeoJSONFeature, MapMouseEvent, SkySpecification, SymbolLayerSpecification } from 'maplibre-gl'
import type { FeatureCollection, LineString, Point, Polygon } from 'geojson'
import { useEffect, useMemo, useRef, useState } from 'react'
import { DEFAULT_CENTER } from '../constants/endpoints'
import { useAnimatedVehicles } from '../hooks/useAnimatedVehicles'
import { CAB_FOV, CAB_MAX_ZOOM, CAB_PITCH, cabCamera, glide, inSight } from '../utils/cabCamera'
import type { CabView } from '../utils/cabCamera'
import { centerKeeping, followFraction } from '../utils/cameraFollow'
import type { LatLng, Stop } from '../types/transit'
import { vehicleBoardingPoints, vehicleFront, vehicleGeometry, vehicleIsBoarding, vehicleKind, vehicleMapPosition } from '../utils/vehicleModels'
import { stopsAtZoom } from '../utils/visibleStops'
import { VEHICLE_DETAIL_ZOOM, vehicleIconSize, vehicleZoomRanges } from '../utils/vehicleZoom'

import { CabBuildings, CAB_BUILDINGS } from './cabBuildings'
import { CabPanel } from './CabPanel'
import { MapControls } from './MapControls'
import { BOARDING_DETAIL_ZOOM, boardingMarkup } from './boardingMarkup'
import type { TransitMapProps } from './TransitMap'
import { BEAK_OFFSET, vehicleBeak, vehiclePictogram, VEHICLE_BEAKS, VEHICLE_MODELS, VEHICLE_PICTOGRAMS } from './vehiclePictograms'
import 'maplibre-gl/dist/maplibre-gl.css'

const CENTER = coordinates(DEFAULT_CENTER)
const HOME_ZOOM = 12.6
const MAX_ZOOM = 19
const MAX_PITCH = 65
const TILT = 53
const PAUSE_DRAG_PX = 28
const BUILDINGS = 'building-3d'
const STOP_LAYER = 'setram-stops'
const STOP_NAMES = 'setram-stop-names'
const VEHICLE_LAYER = 'setram-vehicles'
const VEHICLE_LABELS = 'setram-vehicle-labels'
const ROUTE_LAYER = 'setram-routes'
/** Above the horizon in the driver's view; the style has no sky of its own. */
const SKY: SkySpecification = { 'sky-color': '#9cc7e8', 'horizon-color': '#e6f0f4', 'fog-color': '#e6f0f4', 'fog-ground-blend': .75, 'horizon-fog-blend': .6, 'sky-horizon-blend': .8, 'atmosphere-blend': 0 }
const NO_SKY: SkySpecification = { 'atmosphere-blend': 0 }
const CAB_PAVEMENT = 'setram-cab-pavement'
const CAB_ROAD = 'setram-cab-road'
const CAB_MARKING = 'setram-cab-marking'
const EMPTY: FeatureCollection = { type: 'FeatureCollection', features: [] }

type Mode = '2D' | '3D'
type VectorProps = TransitMapProps & { onUnavailable: () => void; preferredMode: Mode; cab: boolean; onExitCab: () => void }

export function VectorTransitMap(props: VectorProps) {
  const { cab, network, vehicles, allVehicles, selectedVehicleId, selectedRouteId, selectedStopId, showStops, showRoutes, loading, networkError, onUnavailable } = props
  const frame = useRef<HTMLDivElement>(null)
  const container = useRef<HTMLDivElement>(null)
  const mapRef = useRef<GLMap | null>(null)
  const pointerOnMap = useRef(false)
  /** The camera has reached the followed vehicle: zooming, turning or tilting must not lose it. */
  const holding = useRef(false)
  const displays = useRef(new Map<string, { marker: GLMarker; element: HTMLButtonElement; signature: string }>())
  const boardingScenes = useRef(new Map<string, GLMarker>())
  const flatZoom = useRef(HOME_ZOOM)
  const actions = useRef(props)
  const modelsDrawn = useRef(false)
  const [ready, setReady] = useState(false)
  const [mode, setMode] = useState<Mode>('2D')
  const [stopOptions, setStopOptions] = useState<Stop[]>([])
  const selectedStop = selectedStopId ? network?.stopsById[selectedStopId] : undefined
  const selectedVehicle = allVehicles.find(({ id }) => id === selectedVehicleId)
  const visibleVehicles = useMemo(() => selectedVehicle && !vehicles.some(({ id }) => id === selectedVehicle.id)
    ? [...vehicles, selectedVehicle] : vehicles, [selectedVehicle, vehicles])
  const animatedVehicles = useAnimatedVehicles(allVehicles, visibleVehicles, true, ready, network)
  const followedVehicle = animatedVehicles.find(({ id }) => id === selectedVehicleId)
  const selectedStopPoint = useRef(selectedStop)
  const tramCount = visibleVehicles.filter((vehicle) => vehicle.route?.type === 'Tram').length
  const busCount = visibleVehicles.filter((vehicle) => vehicle.route?.type === 'Bus').length
  const selectedPoint = useRef(followedVehicle ?? selectedVehicle)
  const drivenVehicle = useRef(followedVehicle)
  const routeShapes = useMemo(() => selectedRouteId ? network?.shapes.filter(({ routeId }) => routeId === selectedRouteId) : network?.shapes, [network, selectedRouteId])
  const routePoints = useMemo(() => selectedRouteId ? routeShapes?.flatMap(({ points }) => points) : undefined, [routeShapes, selectedRouteId])

  useEffect(() => { actions.current = props }, [props])
  useEffect(() => {
    if (!ready || !window.matchMedia('(max-width: 740px)').matches) return
    // On small screens the credits open unfolded, then shrink to their (i) button as they do on the first drag.
    const fold = window.setTimeout(() => frame.current?.querySelector('.maplibregl-compact-show')?.classList.remove('maplibregl-compact-show'), 6000)
    return () => window.clearTimeout(fold)
  }, [ready])
  useEffect(() => {
    selectedPoint.current = followedVehicle ?? selectedVehicle
    drivenVehicle.current = followedVehicle
  }, [followedVehicle, selectedVehicle])
  useEffect(() => { selectedStopPoint.current = selectedStop }, [selectedStop])

  useEffect(() => {
    if (!container.current) return
    const mountedDisplays = displays.current
    const mountedScenes = boardingScenes.current
    let map: GLMap
    try {
      map = new GLMap({ container: container.current, style: 'https://tiles.openfreemap.org/styles/liberty', center: CENTER,
        zoom: HOME_ZOOM, minZoom: 10, maxZoom: MAX_ZOOM, maxPitch: 0, dragRotate: false, pitchWithRotate: false,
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
      const layers = [VEHICLE_LABELS, STOP_LAYER, zoom < iconMax ? VEHICLE_PICTOGRAMS : VEHICLE_MODELS]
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
    let fingers = 0, several = false
    let origin = { x: 0, y: 0 }
    // Fingers count wherever they land: one of a pinch often ends up on the sheet.
    window.addEventListener('pointerdown', ({ clientX, clientY, target }) => {
      if (target === map.getCanvas()) {
        if (!pointerOnMap.current) origin = { x: clientX, y: clientY }
        pointerOnMap.current = true
      }
      fingers += 1
      several ||= fingers > 1
    }, { signal: pointerEvents.signal, capture: true })
    const endPointer = (event?: Event) => {
      fingers = event instanceof PointerEvent ? Math.max(0, fingers - 1) : 0
      if (fingers) return
      several = false
      pointerOnMap.current = false
    }
    window.addEventListener('pointerup', endPointer, { signal: pointerEvents.signal })
    window.addEventListener('pointercancel', endPointer, { signal: pointerEvents.signal })
    window.addEventListener('blur', endPointer, { signal: pointerEvents.signal })
    map.on('drag', ({ originalEvent }) => {
      // A pinch also drags the map, and a finger is never quite still: only a real one-finger drag leaves the vehicle.
      const at = originalEvent && 'touches' in originalEvent ? originalEvent.touches[0] : originalEvent as MouseEvent | undefined
      if (at && !several && Math.hypot(at.clientX - origin.x, at.clientY - origin.y) > PAUSE_DRAG_PX) actions.current.onPauseFollow()
    })
    map.transformCameraUpdate = ({ zoom, bearing, pitch }) => {
      const vehicle = selectedPoint.current
      const turned = several || zoom !== map.getZoom() || bearing !== map.getBearing() || pitch !== map.getPitch()
      if (!holding.current || !vehicle || !turned) return {}
      const { lng, lat } = centerKeeping(vehicle, -focusOffset(map)[1], { zoom, bearing, pitch }, map.getContainer().clientHeight)
      return { center: new LngLat(lng, lat) }
    }
    map.on('click', (event) => {
      const feature = hit(event)
      const id = feature?.properties.key
      if (typeof id !== 'string') return
      if (feature?.layer.id === STOP_LAYER) actions.current.onSelectStop(id)
      else actions.current.onSelectVehicle(id)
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
    const map = mapRef.current
    if (!ready || !map) return
    const data: FeatureCollection<LineString> = { type: 'FeatureCollection', features: showRoutes ? (routeShapes ?? [])
      .filter(({ points }) => points.length > 1).map(({ routeId, points }) => ({
        type: 'Feature', properties: { color: network?.routesById[routeId]?.color ?? '#68768c' },
        geometry: { type: 'LineString', coordinates: points.map(coordinates) },
      })) : [] }
    map.getSource<GeoJSONSource>(ROUTE_LAYER)?.setData(data)
    map.setPaintProperty(ROUTE_LAYER, 'line-opacity', selectedRouteId ? 0.94 : 0.34)
    map.setPaintProperty(ROUTE_LAYER, 'line-width', ['interpolate', ['linear'], ['zoom'], 11, selectedRouteId ? 3 : 1, 16, selectedRouteId ? 6 : 3.5])
  }, [ready, network, routeShapes, selectedRouteId, showRoutes])

  useEffect(() => {
    const map = mapRef.current
    if (!ready || !map) return
    let shown = ''
    let updated = -Infinity
    function update() {
      // The driver's camera moves on every frame: a stop can wait half a second to appear.
      if (!map || cab && performance.now() - updated < 500) return
      updated = performance.now()
      const bounds = map.getBounds()
      const stops = network && showStops ? stopsAtZoom(network, map.getZoom(), selectedRouteId, (stop) => bounds.contains(coordinates(stop))) : []
      if (selectedStop && !stops.includes(selectedStop)) stops.push(selectedStop)
      // Following a vehicle moves the map on every frame: the stops in view seldom change.
      const key = stops.map(({ id }) => id).join()
      if (shown === `${key}.`) return
      shown = `${key}.`
      setStopOptions(stops)
      // Name a station once, not at each of its platforms; the chosen stop always keeps its name.
      const named = new Set(selectedStop ? [selectedStop.name] : [])
      const label = (stop: Stop) => stop === selectedStop || (!named.has(stop.name) && named.add(stop.name)) ? stop.name : ''
      const data: FeatureCollection<Point> = { type: 'FeatureCollection', features: stops.map((stop) => point(stop, {
        key: stop.id, name: label(stop), selected: stop.id === selectedStop?.id,
        kind: stop.transportTypes.length > 1 ? 'Mixte' : stop.transportTypes[0] ?? 'Transport',
      })) }
      map.getSource<GeoJSONSource>(STOP_LAYER)?.setData(data)
    }
    update()
    map.on('moveend', update)
    return () => { map.off('moveend', update) }
  }, [ready, network, showStops, selectedStop, selectedRouteId, cab])

  useEffect(() => {
    const map = mapRef.current
    if (!ready || !map) return
    const data: FeatureCollection<Point> = { type: 'FeatureCollection', features: animatedVehicles.map((vehicle) => point(mode === '3D' ? vehicleMapPosition(vehicle) : vehicle, {
      key: vehicle.id, route: cab && vehicle.id === selectedVehicleId ? '' : vehicle.route?.shortName ?? '·', selected: vehicle.id === selectedVehicleId,
      icon: vehiclePictogram(map, vehicleKind(vehicle), vehicle.route?.color, vehicle.route?.shortName, vehicleIsBoarding(vehicle)),
      beak: vehicle.bearing === undefined ? '' : vehicleBeak(map, vehicle.route?.color), rotation: vehicle.bearing === undefined ? 0 : vehicle.bearing - 90,
    })) }
    map.getSource<GeoJSONSource>(VEHICLE_LAYER)?.setData(data)
  }, [ready, animatedVehicles, selectedVehicleId, mode, cab])

  useEffect(() => {
    const map = mapRef.current
    if (!ready || !map) return
    let covered: LngLatBounds | undefined
    function draw() {
      if (!map) return
      // Volumes are detailed: build only those on screen, once close enough to replace the icons.
      const near = mode === '3D' && map.getZoom() > VEHICLE_DETAIL_ZOOM - .25 ? cab && selectedPoint.current ? closeTo(selectedPoint.current) : around(map.getBounds()) : undefined
      covered = near
      const models: FeatureCollection<Polygon> = { type: 'FeatureCollection', features: near ? animatedVehicles
        .filter((vehicle) => near.contains(coordinates(vehicle)) && !(cab && vehicle.id === selectedVehicleId))
        .flatMap((vehicle) => vehicleGeometry(vehicle, vehicle.id === selectedVehicleId, vehicle.trail)) : [] }
      if (!models.features.length && !modelsDrawn.current) return
      modelsDrawn.current = models.features.length > 0
      map.getSource<GeoJSONSource>(VEHICLE_MODELS)?.setData(models)
    }
    // Positions redraw them 20 times a second already: a moving camera only matters once it leaves the prepared area.
    function drawIfLeft() {
      if (!map || cab && covered) return
      const bounds = map.getBounds()
      if (map.getZoom() <= VEHICLE_DETAIL_ZOOM - .25 || !covered?.contains(bounds.getNorthEast()) || !covered.contains(bounds.getSouthWest())) draw()
    }
    draw()
    map.on('moveend', drawIfLeft)
    return () => { map.off('moveend', drawIfLeft) }
  }, [ready, animatedVehicles, selectedVehicleId, mode, cab])

  useEffect(() => {
    const map = mapRef.current
    if (!ready || !map) return
    const mounted = displays.current
    const scenes = boardingScenes.current
    const driven = cab ? animatedVehicles.find(({ id }) => id === selectedVehicleId) : undefined
    const near = driven ? animatedVehicles.filter((vehicle) => vehicle !== driven && inSight(driven, vehicle)) : animatedVehicles
    function sync() {
      if (!map) return
      const zoom = map.getZoom()
      const bounds = map.getBounds()
      const visible = new Set<string>()
      const activeScenes = new Set<string>()
      if (zoom >= BOARDING_DETAIL_ZOOM) for (const vehicle of near) {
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
      const candidates = mode === '3D' ? [...near].sort((a, b) => Number(b.id === selectedVehicleId) - Number(a.id === selectedVehicleId)) : []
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
    // Behind the wheel, positions already call this 20 times a second.
    if (cab) return
    map.on('move', sync)
    return () => { map.off('move', sync) }
  }, [ready, mode, animatedVehicles, selectedVehicleId, cab])

  useEffect(() => {
    const map = mapRef.current
    if (!props.following || cab || !ready || !map || !selectedVehicleId || !selectedPoint.current) return
    const position = mode === '3D' ? vehicleMapPosition(selectedPoint.current) : selectedPoint.current
    // Follows on from the sheet opening, so the vehicle lands in the visible part of the map.
    map.easeTo({ center: coordinates(position), zoom: Math.max(mode === '3D' ? VEHICLE_DETAIL_ZOOM + .1 : 15, map.getZoom()),
      offset: focusOffset(map), duration: duration() })
    const hold = () => { holding.current = true }
    if (map.isMoving()) map.once('moveend', hold)
    else hold()
    return () => {
      map.off('moveend', hold)
      holding.current = false
    }
  }, [ready, selectedVehicleId, mode, props.following, cab])

  useEffect(() => {
    const map = mapRef.current
    if (!props.following || cab || !ready || !map || !selectedVehicleId) return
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
  }, [ready, selectedVehicleId, mode, props.following, cab])

  useEffect(() => {
    const map = mapRef.current
    if (!cab || !ready || !map || mode !== '3D') return
    const gestures = [map.dragPan, map.dragRotate, map.scrollZoom, map.boxZoom, map.doubleClickZoom, map.touchZoomRotate, map.touchPitch, map.keyboard]
    for (const gesture of gestures) gesture.disable()
    map.stop()
    map.setMaxPitch(CAB_PITCH)
    map.setMaxZoom(CAB_MAX_ZOOM)
    map.setSky(SKY)
    const swap = (driving: boolean) => {
      for (const id of [CAB_PAVEMENT, CAB_ROAD, CAB_MARKING]) if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', driving ? 'visible' : 'none')
      for (const id of clutter) map.setLayoutProperty(id, 'visibility', driving ? 'none' : 'visible')
    }
    // Texts of a whole district pile up towards the horizon, and street names lying on the road cannot be read from
    // there, yet they take most of the drawing time: keep the stop names only.
    const clutter = map.getStyle().layers.filter(({ id, type, layout }) => type === 'symbol' && !id.startsWith('setram-') && layout?.visibility !== 'none').map(({ id }) => id)
    const sharpness = map.getPixelRatio(), angle = map.getVerticalFieldOfView()
    swap(true)
    map.setVerticalFieldOfView(CAB_FOV)
    // The horizon multiplies what there is to draw; everything moves, so fewer pixels go unnoticed.
    map.setPixelRatio(Math.min(sharpness, 1.5))
    // Seen from the street, a see-through building shows the road behind it.
    const seeThrough = map.getLayer(BUILDINGS) && map.getPaintProperty(BUILDINGS, 'fill-extrusion-opacity')
    if (map.getLayer(BUILDINGS)) map.setPaintProperty(BUILDINGS, 'fill-extrusion-opacity', 1)
    const city = new CabBuildings(() => { if (map.getLayer(BUILDINGS)) map.setLayoutProperty(BUILDINGS, 'visibility', 'none') })
    map.addLayer(city, VEHICLE_MODELS)
    let raf = 0
    let previous = performance.now()
    let view: CabView | undefined
    let drawn = ''
    function tick(time: number) {
      raf = requestAnimationFrame(tick)
      const elapsed = time - previous
      previous = time
      const vehicle = drivenVehicle.current
      if (!map || !vehicle) return
      const { lat, lng } = vehicleFront(vehicle, vehicle.trail)
      view = glide(view, { lat, lng, bearing: vehicle.bearing ?? (view ? undefined : map.getBearing()) }, elapsed)
      const height = map.getContainer().clientHeight
      // At a stop, nothing moves: let the phone rest.
      const key = `${view.lat.toFixed(7)},${view.lng.toFixed(7)},${view.bearing.toFixed(2)},${height}`
      if (key === drawn) return
      drawn = key
      city.look(view)
      map.jumpTo(cabCamera(view, height))
    }
    raf = requestAnimationFrame(tick)
    return () => {
      cancelAnimationFrame(raf)
      if (mapRef.current !== map) return
      for (const gesture of gestures) gesture.enable()
      map.setSky(NO_SKY)
      map.removeLayer(CAB_BUILDINGS)
      if (map.getLayer(BUILDINGS)) map.setLayoutProperty(BUILDINGS, 'visibility', 'visible')
      swap(false)
      map.setVerticalFieldOfView(angle)
      map.setPixelRatio(sharpness)
      if (map.getLayer(BUILDINGS)) map.setPaintProperty(BUILDINGS, 'fill-extrusion-opacity', seeThrough)
      map.jumpTo({ pitch: TILT, zoom: VEHICLE_DETAIL_ZOOM + .1 })
      map.setMaxPitch(MAX_PITCH)
      map.setMaxZoom(MAX_ZOOM)
    }
  }, [ready, selectedVehicleId, mode, cab])

  useEffect(() => {
    const map = mapRef.current, stop = selectedStopPoint.current
    if (!ready || !map || !selectedStopId || !stop) return
    // The sheet has just opened: measure the free part of the map once it is in place.
    const timer = window.setTimeout(() => map.easeTo({ center: coordinates(stop), zoom: Math.max(15.2, map.getZoom()), offset: focusOffset(map), duration: duration() }), 60)
    return () => window.clearTimeout(timer)
  }, [ready, selectedStopId])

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
    map.setLayoutProperty(VEHICLE_LABELS, 'visibility', spatial ? 'visible' : 'none')
    for (const id of [VEHICLE_BEAKS, VEHICLE_PICTOGRAMS]) {
      map.setLayerZoomRange(id, 0, vehicleZoomRanges(spatial).iconMax)
      map.setLayoutProperty(id, 'icon-size', vehicleIconSize(spatial))
    }
    if (spatial) {
      flatZoom.current = map.getZoom()
      map.setMaxPitch(MAX_PITCH)
      map.dragRotate.enable()
      map.touchZoomRotate.enableRotation()
      map.touchPitch.enable()
      map.keyboard.enableRotation()
      map.jumpTo({ pitch: TILT, bearing: -18, zoom: Math.max(15.55, map.getZoom()) })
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
    <div className="transit-map" ref={frame} data-map-ready={ready} data-cab={cab} data-pitch="0" data-vehicle-renderer={mode === '2D' ? 'pictograms' : 'volumes'} data-bus-count={busCount} data-tram-count={tramCount}>
      <div className="transit-canvas" ref={container} />

      {stopOptions.length > 0 && (
        // Keyboard and screen-reader access to the stops drawn on the canvas; appears when focused.
        <select className="map-stop-picker" aria-label="Arrêts visibles" value={selectedStop?.id ?? ''}
          onChange={(event) => { if (event.target.value) props.onSelectStop(event.target.value) }}>
          <option value="">Arrêts visibles</option>
          {stopOptions.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
        </select>
      )}
      {cab && (followedVehicle ?? selectedVehicle) && <CabPanel vehicle={(followedVehicle ?? selectedVehicle)!} onExit={props.onExitCab} />}
      <MapControls onZoomIn={() => mapRef.current?.zoomIn({ duration: duration() })}
        onZoomOut={() => mapRef.current?.zoomOut({ duration: duration() })}
        onRecenter={() => {
          const map = mapRef.current
          if (!map) return
          props.onClear()
          if (vehicles.length) fit(map, vehicles)
          else map.easeTo({ center: CENTER, zoom: HOME_ZOOM, duration: duration() })
        }} />
      {(!ready || loading || networkError) && <div className="map-status" role="status">{!ready ? 'Chargement du fond de carte…' : loading ? 'Chargement du réseau…' : networkError}</div>}
    </div>
  )
}

function addLayers(map: GLMap) {
  if (map.getLayer('poi_transit')) map.setLayoutProperty('poi_transit', 'visibility', 'none')
  // The basemap draws its own bus and tram stops next to ours; train stations stay.
  for (const id of ['poi_r1', 'poi_r7', 'poi_r20']) {
    const filter = map.getLayer(id) && map.getFilter(id)
    if (filter) map.setFilter(id, ['all', filter, ['!=', ['get', 'class'], 'bus'], ['!=', ['get', 'subclass'], 'tram_stop']] as FilterSpecification)
  }
  if (map.getLayer(BUILDINGS)) {
    map.setLayoutProperty(BUILDINGS, 'visibility', 'none')
    map.setPaintProperty(BUILDINGS, 'fill-extrusion-height', ['to-number', ['get', 'render_height'], 6])
    map.setPaintProperty(BUILDINGS, 'fill-extrusion-base', ['to-number', ['get', 'render_min_height'], 0])
  }
  for (const id of [ROUTE_LAYER, STOP_LAYER, VEHICLE_LAYER, VEHICLE_MODELS]) map.addSource(id, {
    type: 'geojson', data: EMPTY,
    ...(id === ROUTE_LAYER ? { attribution: 'Tracés tram © <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> · Bâtiments © IGN BD TOPO' } : {}),
  })
  const firstLabel = map.getStyle().layers.find(({ type }) => type === 'symbol')?.id
  // Streets at their real width, for the driver's view: the basemap stops widening them long before that zoom.
  const streets = { type: 'line', source: 'openmaptiles', 'source-layer': 'transportation', minzoom: 14 } as const
  const open = ['!=', ['get', 'brunnel'], 'tunnel'] as const
  const driven = ['match', ['get', 'class'], ['motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'minor', 'service', 'busway'], true, false] as const
  const marked = ['match', ['get', 'class'], ['primary', 'secondary', 'tertiary'], true, false] as const
  const layout = { visibility: 'none', 'line-cap': 'round', 'line-join': 'round' } as const
  map.addLayer({ ...streets, id: CAB_PAVEMENT, filter: ['all', open, driven] as unknown as FilterSpecification, layout, paint: { 'line-color': '#d9d6cf', 'line-width': metres(3.4) } }, firstLabel)
  map.addLayer({ ...streets, id: CAB_ROAD, filter: ['all', open, driven] as unknown as FilterSpecification, layout, paint: { 'line-color': '#8d949a', 'line-width': metres(0) } }, firstLabel)
  map.addLayer({ ...streets, id: CAB_MARKING, filter: ['all', open, marked] as unknown as FilterSpecification, layout: { visibility: 'none' }, paint: { 'line-color': '#fff', 'line-width': wide(.16), 'line-dasharray': [18, 24] } }, firstLabel)
  map.addLayer({ id: ROUTE_LAYER, type: 'line', source: ROUTE_LAYER,
    layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: {
      'line-width': ['interpolate', ['linear'], ['zoom'], 11, 1, 16, 3.5], 'line-color': ['get', 'color'], 'line-opacity': 0.34,
    } }, firstLabel)
  map.addLayer({ id: STOP_LAYER, type: 'circle', source: STOP_LAYER, paint: {
    'circle-radius': ['interpolate', ['linear'], ['zoom'], 13, ['case', ['==', ['get', 'selected'], true], 8, 2.6], 15, ['case', ['==', ['get', 'selected'], true], 9, 4.5], 17, ['case', ['==', ['get', 'selected'], true], 11, 7]],
    'circle-color': ['match', ['get', 'kind'], 'Bus', '#bb4c34', 'Tram', '#315f91', 'Mixte', '#684781', '#575c65'],
    'circle-stroke-width': 1.5, 'circle-stroke-color': '#fff',
  } })
  map.addLayer({ id: STOP_NAMES, type: 'symbol', source: STOP_LAYER, minzoom: 14.8, layout: {
    'text-field': ['get', 'name'], 'text-font': ['Noto Sans Bold'], 'text-size': 12, 'text-anchor': 'top', 'text-offset': [0, .7],
    'text-max-width': 9, 'symbol-sort-key': ['case', ['==', ['get', 'selected'], true], 0, 1],
  }, paint: { 'text-color': '#27382f', 'text-halo-color': '#fff', 'text-halo-width': 1.6 } })
  map.addLayer({ id: VEHICLE_MODELS, type: 'fill-extrusion', minzoom: vehicleZoomRanges(true).volumeMin, source: VEHICLE_MODELS,
    layout: { visibility: 'none' }, paint: {
      'fill-extrusion-color': ['get', 'color'], 'fill-extrusion-height': ['get', 'height'],
      'fill-extrusion-base': ['get', 'base'], 'fill-extrusion-vertical-gradient': true,
      'fill-extrusion-opacity': 1,
  } })
  const icons = { 'icon-size': vehicleIconSize(false), 'icon-allow-overlap': true, 'icon-ignore-placement': true,
    'symbol-sort-key': ['case', ['==', ['get', 'selected'], true], 2, 1] } satisfies SymbolLayerSpecification['layout']
  // Lying on the road, not facing the screen: on a tilted map, only this keeps the beak along its street while it turns.
  map.addLayer({ id: VEHICLE_BEAKS, type: 'symbol', source: VEHICLE_LAYER, layout: { ...icons,
    'icon-image': ['get', 'beak'], 'icon-offset': [BEAK_OFFSET, 0], 'icon-rotate': ['get', 'rotation'], 'icon-rotation-alignment': 'map', 'icon-pitch-alignment': 'map' } })
  map.addLayer({ id: VEHICLE_PICTOGRAMS, type: 'symbol', source: VEHICLE_LAYER, layout: { ...icons,
    'icon-image': ['get', 'icon'], 'icon-rotation-alignment': 'viewport', 'icon-pitch-alignment': 'viewport' } })

  // The icons carry their line; the volumes that replace them close up need a label.
  map.addLayer({ id: VEHICLE_LABELS, type: 'symbol', source: VEHICLE_LAYER, minzoom: vehicleZoomRanges(true).volumeMin, layout: {
    visibility: 'none', 'text-field': ['get', 'route'], 'symbol-sort-key': ['case', ['==', ['get', 'selected'], true], 0, 1], 'text-font': ['Noto Sans Bold'], 'text-size': 11,
    'text-offset': [0, 1.9], 'text-pitch-alignment': 'viewport', 'text-rotation-alignment': 'viewport',
  }, paint: { 'text-color': '#172b43', 'text-halo-color': '#fff', 'text-halo-width': 1.5 } })
}

/** Line width in metres on the ground at the latitude of Le Mans. */
function wide(width: ExpressionSpecification | number, extra = 0): ExpressionSpecification {
  const pixels = (zoom: number) => 512 * 2 ** zoom / (40_075_017 * Math.cos(DEFAULT_CENTER.lat * Math.PI / 180))
  const at = (zoom: number): ExpressionSpecification => ['*', ['+', width, extra], pixels(zoom)]
  return ['interpolate', ['exponential', 2], ['zoom'], 14, at(14), 23, at(23)]
}
function metres(extra: number) {
  return wide(['match', ['get', 'class'], ['motorway', 'trunk'], 10, 'primary', 8, ['secondary', 'tertiary'], 7, 'service', 3.5, 5.5], extra)
}

function fit(map: GLMap, points: LatLng[]) {
  const bounds = new LngLatBounds()
  for (const point of points) bounds.extend(coordinates(point))
  if (bounds.isEmpty()) return
  const covered = coveredHeight(map)
  map.fitBounds(bounds, { padding: { top: 60, left: 40, right: 56, bottom: covered + 36 }, maxZoom: 15, pitch: map.getPitch(), bearing: map.getBearing(), duration: duration() })
}

/** Height of the map hidden by the bottom sheet; 0 beside a side panel. */
function coveredHeight(map: GLMap) {
  const area = map.getContainer().getBoundingClientRect()
  const panel = map.getContainer().closest('.setram-app')?.querySelector('.panel')?.getBoundingClientRect()
  if (!panel || panel.left >= area.right || panel.right <= area.left + 1) return 0
  return Math.max(0, Math.min(area.height * .6, area.bottom - panel.top))
}

function focusOffset(map: GLMap): [number, number] { return [0, -coveredHeight(map) / 2] }

/** The area on screen and a little more, for vehicles about to enter it. */
function around(bounds: LngLatBounds) {
  const west = bounds.getWest(), east = bounds.getEast(), south = bounds.getSouth(), north = bounds.getNorth()
  const x = (east - west) * .15, y = (north - south) * .15
  return new LngLatBounds([west - x, south - y], [east + x, north + y])
}

/** Around the vehicle being driven: towards the horizon, the map's own bounds take in half the town. */
function closeTo({ lat, lng }: LatLng) { return new LngLatBounds([lng - .008, lat - .0055], [lng + .008, lat + .0055]) }

function coordinates({ lng, lat }: LatLng): [number, number] { return [lng, lat] }
function point(location: LatLng, properties: Record<string, string | number | boolean>) {
  return { type: 'Feature' as const, geometry: { type: 'Point' as const, coordinates: coordinates(location) }, properties }
}
function duration() { return window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 550 }
