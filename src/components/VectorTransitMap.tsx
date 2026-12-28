import { addProtocol, LngLat, LngLatBounds, Map as GLMap, Marker as GLMarker } from 'maplibre-gl'
import type { FillExtrusionLayerSpecification, FilterSpecification, GeoJSONSource, MapGeoJSONFeature, MapMouseEvent, SymbolLayerSpecification } from 'maplibre-gl'
import type { Feature, FeatureCollection, LineString, Point, Polygon } from 'geojson'
import { useEffect, useMemo, useRef, useState } from 'react'
import { DEFAULT_CENTER } from '../constants/endpoints'
import passages from '../constants/passages.json'
import { useAnimatedVehicles } from '../hooks/useAnimatedVehicles'
import { usePart } from '../hooks/usePart'
import { centerKeeping, followFraction } from '../utils/cameraFollow'
import type { LatLng, Stop } from '../types/transit'
import { vehicleBoardingPoints, vehicleFront, vehicleGeometry, vehicleIsBoarding, vehicleKind, vehicleMapPosition } from '../utils/vehicleModels'
import { nightStyle } from '../utils/nightStyle'
import { spotsInTile, withoutBuildings } from '../utils/tilePassages'
import { isInTown, WALK_M } from '../utils/nearby'
import type { Place } from '../utils/nearby'
import { coveredHeight, whenPanelRests } from '../utils/panelCover'
import { stopsAtZoom } from '../utils/visibleStops'
import { VEHICLE_DETAIL_ZOOM, vehicleIconSize, vehicleZoomRanges } from '../utils/vehicleZoom'

import { MapControls } from './MapControls'
import { BOARDING_DETAIL_ZOOM, boardingMarkup } from './boardingMarkup'
import type { TransitMapProps } from './TransitMap'
import { BEAK_OFFSET, vehicleBeak, vehiclePictogram, VEHICLE_BEAKS, VEHICLE_MODELS, VEHICLE_PICTOGRAMS } from './vehiclePictograms'
import 'maplibre-gl/dist/maplibre-gl.css'

const CENTER = coordinates(DEFAULT_CENTER)
const HOME_ZOOM = 12.6
const BASEMAP = 'https://tiles.openfreemap.org/styles/liberty'
const MAX_ZOOM = 19
const MAX_PITCH = 65
/** Losses of the drawing context forgiven within this time, before turning to the plain map. */
const MAX_LOSSES = 3
const STEADY_MS = 60_000
const CREDITS_MS = 6_000
const TILT = 53
const PAUSE_DRAG_PX = 28
const BUILDINGS = 'building-3d'
/** Houses standing over a street or a tramway. */
const PASSAGES = 'setram-passages'
const STOP_LAYER = 'setram-stops'
const STOP_NAMES = 'setram-stop-names'
const VEHICLE_LAYER = 'setram-vehicles'
const VEHICLE_LABELS = 'setram-vehicle-labels'
const ROUTE_LAYER = 'setram-routes'
const ME_LAYER = 'setram-me'
const TRIP_LAYER = 'setram-trip'
const TRIP_EDGE = 'setram-trip-edge'
const TRIP_WALK = 'setram-trip-walk'
const ME_AROUND = 'setram-me-around'
const loadCab = () => import('./CabView')
const EMPTY: FeatureCollection = { type: 'FeatureCollection', features: [] }

/** Basemap tiles where a house has to be opened go through here; every other tile is fetched as usual. */
const OPENED = 'passages'
const spotsAt = (url: string) => {
  const [, zoom, x, y] = url.match(/\/(\d+)\/(\d+)\/(\d+)\.pbf/)?.map(Number) ?? []
  return zoom >= 13 ? spotsInTile(passages.spots, zoom, x, y) : []
}
addProtocol(OPENED, async ({ url }, { signal }) => {
  const address = url.slice(OPENED.length + 3), response = await fetch(address, { signal })
  if (!response.ok) throw new Error(`Tile ${response.status}`)
  const tile = await response.arrayBuffer()
  try { return { data: withoutBuildings(new Uint8Array(tile), spotsAt(address)).buffer } } catch { return { data: tile } }
})

type Mode = '2D' | '3D'
/** Changing the colours starts a new map: it opens where the other one was. */
let lastView: { center: [number, number]; zoom: number } = { center: CENTER, zoom: HOME_ZOOM }
type VectorProps = TransitMapProps & { onUnavailable: () => void; preferredMode: Mode; cab: boolean; late?: number; departure?: number; onExitCab: () => void }

export function VectorTransitMap(props: VectorProps) {
  const { cab, playback, network, vehicles, allVehicles, selectedVehicleId, selectedRouteId, selectedStopId, showStops, showRoutes, loading, networkError, onUnavailable, me, centred, trace } = props
  const frame = useRef<HTMLDivElement>(null)
  const container = useRef<HTMLDivElement>(null)
  const mapRef = useRef<GLMap | null>(null)
  const pointerOnMap = useRef(false)
  /** The camera has reached the followed vehicle: zooming, turning or tilting must not lose it. */
  const holding = useRef(false)
  const displays = useRef(new Map<string, { marker: GLMarker; element: HTMLButtonElement; signature: string }>())
  const boardingScenes = useRef(new Map<string, GLMarker>())
  const flatZoom = useRef(HOME_ZOOM)
  /** Phones take the drawing context back in the background or when short of memory: start a new map at the same place. */
  const [round, setRound] = useState(0)
  const kept = useRef<typeof lastView>(undefined)
  const losses = useRef<number[]>([])
  const actions = useRef(props)
  const modelsDrawn = useRef(false)
  const [ready, setReady] = useState(false)
  const [mode, setMode] = useState<Mode>('2D')
  const [stopOptions, setStopOptions] = useState<Stop[]>([])
  const { part: seat, failed: noSeat, retry: retrySeat } = usePart(loadCab, Boolean(cab))
  const CabView = seat?.default
  // A journey shows its own stops only, unless another one is being chosen.
  const tripStops = props.onPick ? undefined : trace?.stopIds.join(' ')
  const selectedStop = selectedStopId ? network?.stopsById[selectedStopId] : undefined
  const selectedVehicle = allVehicles.find(({ id }) => id === selectedVehicleId)
  const visibleVehicles = useMemo(() => selectedVehicle && !vehicles.some(({ id }) => id === selectedVehicle.id)
    ? [...vehicles, selectedVehicle] : vehicles, [selectedVehicle, vehicles])
  const animatedVehicles = useAnimatedVehicles(playback, visibleVehicles, true, ready, network)
  const followedVehicle = animatedVehicles.find(({ id }) => id === selectedVehicleId)
  const selectedStopPoint = useRef(selectedStop), stopKnown = Boolean(selectedStop)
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
      map = new GLMap({ container: container.current, ...(actions.current.dark ? {} : { style: BASEMAP }), ...(kept.current ?? lastView),
        transformRequest: (url, type) => type === 'Tile' && spotsAt(url).length ? { url: `${OPENED}://${url}` } : { url },
        minZoom: 10, maxZoom: MAX_ZOOM, maxPitch: 0, dragRotate: false, pitchWithRotate: false,
        touchPitch: false, renderWorldCopies: false })
    } catch {
      onUnavailable()
      return
    }
    mapRef.current = map
    if (actions.current.dark) map.setStyle(BASEMAP, { transformStyle: (_, next) => nightStyle(next) })
    map.touchZoomRotate.disableRotation()
    map.keyboard.disableRotation()
    map.getCanvas().setAttribute('aria-label', 'Carte des bus et tramways du Mans')
    const timeout = window.setTimeout(onUnavailable, 18000)
    let again = 0, credits = 0, left = false
    const restart = () => setRound((count) => count + 1)
    map.on('webglcontextlost', () => {
      if (left) return
      // Its style is gone: nothing may ask it anything from now on.
      mapRef.current = null
      const { lng, lat } = map.getCenter(), now = performance.now()
      kept.current = { center: [lng, lat], zoom: map.getZoom() }
      losses.current = [...losses.current.filter((at) => now - at < STEADY_MS), now]
      window.clearTimeout(timeout)
      setReady(false)
      setMode('2D')
      if (losses.current.length > MAX_LOSSES) { onUnavailable(); return }
      // In the background it would be taken back at once.
      if (document.hidden) document.addEventListener('visibilitychange', restart, { once: true })
      else again = window.setTimeout(restart, 300 * losses.current.length)
    })
    const observer = new ResizeObserver(() => map.resize())
    observer.observe(container.current)
    const trackPitch = () => { frame.current?.setAttribute('data-pitch', String(map.getPitch())) }
    map.on('pitch', trackPitch)
    const onBasemapReady = () => {
      // A load event can also occur after failed tiles. Require actual vector data.
      if (!map.getSource('openmaptiles') || !map.querySourceFeatures('openmaptiles', { sourceLayer: 'transportation' }).length) return
      map.off('idle', onBasemapReady)
      window.clearTimeout(timeout)
      addLayers(map, actions.current.dark)
      setReady(true)
      // Read by then; the button brings them back.
      credits = window.setTimeout(() => map.getContainer().querySelector('.maplibregl-ctrl-attrib.maplibregl-compact')?.classList.remove('maplibregl-compact-show'), CREDITS_MS)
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
      if (actions.current.onPick && feature?.layer.id !== STOP_LAYER) { actions.current.onPick({ lat: event.lngLat.lat, lng: event.lngLat.lng }); return }
      if (typeof id !== 'string') return
      if (feature?.layer.id === STOP_LAYER) actions.current.onSelectStop(id)
      else actions.current.onSelectVehicle(id)
    })
    const place = container.current
    return () => {
      if (mapRef.current) { const { lng, lat } = map.getCenter(); lastView = { center: [lng, lat], zoom: map.getZoom() } }
      left = true
      window.clearTimeout(timeout)
      window.clearTimeout(again)
      window.clearTimeout(credits)
      document.removeEventListener('visibilitychange', restart)
      observer.disconnect()
      pointerEvents.abort()
      endPointer()
      mountedDisplays.forEach(({ marker }) => marker.remove())
      mountedDisplays.clear()
      mountedScenes.forEach(marker => marker.remove())
      mountedScenes.clear()
      mapRef.current = null
      // A map that lost its context is already half gone.
      try { map.remove() } catch { place.replaceChildren() }
    }
  }, [onUnavailable, round])

  useEffect(() => {
    const map = mapRef.current
    if (!ready || !map) return
    const data: FeatureCollection<LineString> = { type: 'FeatureCollection', features: showRoutes && !trace ? (routeShapes ?? [])
      .filter(({ points }) => points.length > 1).map(({ routeId, points }) => ({
        type: 'Feature', properties: { color: network?.routesById[routeId]?.color ?? '#68768c' },
        geometry: { type: 'LineString', coordinates: points.map(coordinates) },
      })) : [] }
    map.getSource<GeoJSONSource>(ROUTE_LAYER)?.setData(data)
    map.setPaintProperty(ROUTE_LAYER, 'line-opacity', selectedRouteId ? 0.94 : 0.34)
    map.setPaintProperty(ROUTE_LAYER, 'line-width', ['interpolate', ['linear'], ['zoom'], 11, selectedRouteId ? 3 : 1, 16, selectedRouteId ? 6 : 3.5])
  }, [ready, network, routeShapes, selectedRouteId, showRoutes, trace])

  useEffect(() => {
    const map = mapRef.current
    if (!ready || !map) return
    let shown = ''
    function update() {
      if (!map) return
      const bounds = map.getBounds()
      const stops = network && tripStops ? tripStops.split(' ').flatMap((id) => network.stopsById[id] ?? []) : network && showStops ? stopsAtZoom(network, map.getZoom(), selectedRouteId, (stop) => bounds.contains(coordinates(stop))) : []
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
  }, [ready, network, showStops, selectedStop, selectedRouteId, tripStops])

  useEffect(() => {
    const map = mapRef.current
    // Under the driver's view, the map rests.
    if (!ready || !map || cab) return
    const data: FeatureCollection<Point> = { type: 'FeatureCollection', features: animatedVehicles.map((vehicle) => point(mode === '3D' ? vehicleMapPosition(vehicle) : vehicle, {
      key: vehicle.id, route: vehicle.route?.shortName ?? '·', selected: vehicle.id === selectedVehicleId,
      icon: vehiclePictogram(map, vehicleKind(vehicle), vehicle.route?.color, vehicle.route?.shortName, vehicleIsBoarding(vehicle)),
      beak: vehicle.bearing === undefined ? '' : vehicleBeak(map, vehicle.route?.color), rotation: vehicle.bearing === undefined ? 0 : vehicle.bearing - 90,
    })) }
    map.getSource<GeoJSONSource>(VEHICLE_LAYER)?.setData(data)
  }, [ready, animatedVehicles, selectedVehicleId, mode, cab])

  useEffect(() => {
    const map = mapRef.current
    if (!ready || !map || cab) return
    let covered: LngLatBounds | undefined
    function draw() {
      if (!map) return
      // Volumes are detailed: build only those on screen, once close enough to replace the icons.
      const near = mode === '3D' && map.getZoom() > VEHICLE_DETAIL_ZOOM - .25 ? around(map.getBounds()) : undefined
      covered = near
      const models: FeatureCollection<Polygon> = { type: 'FeatureCollection', features: near ? animatedVehicles
        .filter((vehicle) => near.contains(coordinates(vehicle)))
        .flatMap((vehicle) => vehicleGeometry(vehicle, vehicle.id === selectedVehicleId, vehicle.trail)) : [] }
      if (!models.features.length && !modelsDrawn.current) return
      modelsDrawn.current = models.features.length > 0
      map.getSource<GeoJSONSource>(VEHICLE_MODELS)?.setData(models)
    }
    // Positions redraw them 20 times a second already: a moving camera only matters once it leaves the prepared area.
    function drawIfLeft() {
      if (!map) return
      const bounds = map.getBounds()
      if (map.getZoom() <= VEHICLE_DETAIL_ZOOM - .25 || !covered?.contains(bounds.getNorthEast()) || !covered.contains(bounds.getSouthWest())) draw()
    }
    draw()
    map.on('moveend', drawIfLeft)
    return () => { map.off('moveend', drawIfLeft) }
  }, [ready, animatedVehicles, selectedVehicleId, mode, cab])

  useEffect(() => {
    const map = mapRef.current
    if (!ready || !map || cab) return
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
            const { left, top } = map.getContainer().getBoundingClientRect(), { onPick, onSelectVehicle } = actions.current
            if (onPick) { const { lat, lng } = map.unproject([event.clientX - left, event.clientY - top]); onPick({ lat, lng }) } else onSelectVehicle(vehicle.id)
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
  }, [ready, mode, animatedVehicles, selectedVehicleId, cab])

  useEffect(() => {
    const map = mapRef.current
    if (!props.following || cab || !ready || !map || !selectedVehicleId) return
    const hold = () => { holding.current = true }
    const reach = () => {
      const vehicle = selectedPoint.current
      if (vehicle?.id !== selectedVehicleId) return false
      // Follows on from the sheet opening, so the vehicle lands in the visible part of the map.
      map.easeTo({ center: coordinates(mode === '3D' ? vehicleMapPosition(vehicle) : vehicle), zoom: Math.max(mode === '3D' ? VEHICLE_DETAIL_ZOOM + .1 : 15, map.getZoom()),
        offset: focusOffset(map), duration: duration() })
      if (map.isMoving()) map.once('moveend', hold)
      else hold()
      return true
    }
    // Opened from a link, the vehicle may not have been heard of yet.
    const wait = reach() ? undefined : window.setInterval(() => { if (reach()) window.clearInterval(wait) }, 250)
    return () => {
      window.clearInterval(wait)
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
    const map = mapRef.current, stop = selectedStopPoint.current
    if (!ready || !map || !selectedStopId || !stop) return
    return whenPanelRests(map.getContainer(), () => map.easeTo({ center: coordinates(stop), zoom: Math.max(15.2, map.getZoom()), offset: focusOffset(map), duration: duration() }))
    // Opened from a link, the stop is known only once the timetable has arrived.
  }, [ready, selectedStopId, stopKnown])

  useEffect(() => {
    const map = mapRef.current
    if (!ready || !map) return
    map.getSource<GeoJSONSource>(ME_LAYER)?.setData(me ? { type: 'FeatureCollection', features: [...(me.accuracy > 30 ? [circle(me)] : []), point(me, {})] } : EMPTY)
  }, [ready, me])

  useEffect(() => {
    const map = mapRef.current
    if (!ready || !map) return
    const line = (points: LatLng[], properties: object): Feature<LineString> => ({ type: 'Feature', properties, geometry: { type: 'LineString', coordinates: points.map(coordinates) } })
    map.getSource<GeoJSONSource>(TRIP_LAYER)?.setData({ type: 'FeatureCollection', features: (trace?.lines ?? []).filter(({ points }) => points.length > 1).map(({ points, color, walk }) => line(points, { color, walk })) })
  }, [ready, trace])
  const traceKey = trace?.key
  useEffect(() => {
    const map = mapRef.current, { trace } = actions.current
    if (!ready || !map || !traceKey || !trace) return
    return whenPanelRests(map.getContainer(), () => fit(map, trace.lines.flatMap(({ points }) => points), 16))
  }, [ready, traceKey])

  // Outside the town the map stays on the network.
  const located = Boolean(me && isInTown(me))
  useEffect(() => {
    const map = mapRef.current, { me } = actions.current
    if (!ready || !map || !centred || !located || !me) return
    return whenPanelRests(map.getContainer(), () => map.easeTo({ center: coordinates(me), zoom: Math.max(15.2, map.getZoom()), offset: focusOffset(map), duration: duration() }))
  }, [ready, centred, located])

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
    for (const id of [BUILDINGS, PASSAGES]) if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', spatial ? 'visible' : 'none')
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
      {cab && selectedVehicleId && (
        CabView ? <CabView vehicles={animatedVehicles} id={selectedVehicleId} network={network} late={props.late} departure={props.departure} onExit={props.onExitCab} />
          : <div className="cab-view"><div className="cab-wait" role="status">
            <p>{noSeat ? 'La vue conducteur n’a pas pu se charger.' : 'Installation en cabine…'}</p>
            {noSeat && <><button type="button" onClick={retrySeat}>Réessayer</button><button type="button" onClick={props.onExitCab}>Revenir à la carte</button></>}
          </div></div>
      )}
      <MapControls onZoomIn={() => mapRef.current?.zoomIn({ duration: duration() })}
        onZoomOut={() => mapRef.current?.zoomOut({ duration: duration() })}
        onNear={props.onNear}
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

function addLayers(map: GLMap, dark: boolean) {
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
    map.addSource(PASSAGES, { type: 'geojson', data: { type: 'FeatureCollection', features: passages.parts.map(({ ring, base, top }) => ({ type: 'Feature', properties: { base, top }, geometry: { type: 'Polygon', coordinates: [[...ring, ring[0]]] } })) } })
    const { paint, minzoom } = map.getStyle().layers.find(({ id }) => id === BUILDINGS) as FillExtrusionLayerSpecification
    map.addLayer({ id: PASSAGES, type: 'fill-extrusion', source: PASSAGES, minzoom, layout: { visibility: 'none' }, paint: { ...paint, 'fill-extrusion-height': ['get', 'top'], 'fill-extrusion-base': ['get', 'base'] } })
  }
  for (const id of [ROUTE_LAYER, TRIP_LAYER, STOP_LAYER, VEHICLE_LAYER, VEHICLE_MODELS, ME_LAYER]) map.addSource(id, {
    type: 'geojson', data: EMPTY,
    ...(id === ROUTE_LAYER ? { attribution: 'Tracés tram © <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>' } : {}),
  })
  // Above the flat buildings, which spread over the streets when zoomed out, and below those with a volume.
  const { layers } = map.getStyle(), flat = layers.findLastIndex(({ id, type }) => type === 'fill' && id.startsWith('building'))
  const ground = layers[flat + 1]?.id ?? layers.find(({ type }) => type === 'symbol')?.id
  map.addLayer({ id: ROUTE_LAYER, type: 'line', source: ROUTE_LAYER,
    layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: {
      'line-width': ['interpolate', ['linear'], ['zoom'], 11, 1, 16, 3.5], 'line-color': ['get', 'color'], 'line-opacity': 0.34,
    } }, ground)
  const round = { 'line-cap': 'round', 'line-join': 'round' } as const, ridden: FilterSpecification = ['!', ['get', 'walk']]
  map.addLayer({ id: TRIP_EDGE, type: 'line', source: TRIP_LAYER, layout: round, paint: { 'line-width': ['case', ['get', 'walk'], 9, 11], 'line-color': dark ? '#0d1512' : '#fff', 'line-opacity': .9 } }, ground)
  map.addLayer({ id: TRIP_LAYER, type: 'line', source: TRIP_LAYER, filter: ridden, layout: round, paint: { 'line-width': 7, 'line-color': ['get', 'color'] } }, ground)
  map.addLayer({ id: TRIP_WALK, type: 'line', source: TRIP_LAYER, filter: ['get', 'walk'], layout: round, paint: { 'line-width': 5, 'line-color': dark ? '#e4ede7' : ['get', 'color'], 'line-dasharray': [.1, 1.6] } }, ground)
  map.addLayer({ id: ME_AROUND, type: 'fill', source: ME_LAYER, filter: ['==', ['geometry-type'], 'Polygon'], paint: { 'fill-color': '#1a66d9', 'fill-opacity': .12 } }, ground)
  map.addLayer({ id: STOP_LAYER, type: 'circle', source: STOP_LAYER, paint: {
    'circle-radius': ['interpolate', ['linear'], ['zoom'], 13, ['case', ['==', ['get', 'selected'], true], 8, 2.6], 15, ['case', ['==', ['get', 'selected'], true], 9, 4.5], 17, ['case', ['==', ['get', 'selected'], true], 11, 7]],
    'circle-color': ['match', ['get', 'kind'], 'Bus', '#bb4c34', 'Tram', '#315f91', 'Mixte', '#684781', '#575c65'],
    'circle-stroke-width': 1.5, 'circle-stroke-color': '#fff',
  } })
  map.addLayer({ id: STOP_NAMES, type: 'symbol', source: STOP_LAYER, minzoom: 14.8, layout: {
    'text-field': ['get', 'name'], 'text-font': ['Noto Sans Bold'], 'text-size': 12, 'text-anchor': 'top', 'text-offset': [0, .7],
    'text-max-width': 9, 'symbol-sort-key': ['case', ['==', ['get', 'selected'], true], 0, 1],
  }, paint: { 'text-color': dark ? '#dfe9e3' : '#27382f', 'text-halo-color': dark ? '#131d19' : '#fff', 'text-halo-width': 1.6 } })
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
  // Above the vehicles, which would hide it in the town centre.
  map.addLayer({ id: ME_LAYER, type: 'circle', source: ME_LAYER, filter: ['==', ['geometry-type'], 'Point'], paint: {
    'circle-radius': 8, 'circle-color': '#1a66d9', 'circle-stroke-width': 3, 'circle-stroke-color': '#fff',
  } })
}

function fit(map: GLMap, points: LatLng[], maxZoom = 15) {
  const bounds = new LngLatBounds()
  for (const point of points) bounds.extend(coordinates(point))
  if (bounds.isEmpty()) return
  const covered = coveredHeight(map.getContainer())
  map.fitBounds(bounds, { padding: { top: 60, left: 40, right: 56, bottom: covered + 36 }, maxZoom, pitch: map.getPitch(), bearing: map.getBearing(), duration: duration() })
}

function focusOffset(map: GLMap): [number, number] { return [0, -coveredHeight(map.getContainer()) / 2] }

/** The area on screen and a little more, for vehicles about to enter it. */
function around(bounds: LngLatBounds) {
  const west = bounds.getWest(), east = bounds.getEast(), south = bounds.getSouth(), north = bounds.getNorth()
  const x = (east - west) * .15, y = (north - south) * .15
  return new LngLatBounds([west - x, south - y], [east + x, north + y])
}

function coordinates({ lng, lat }: LatLng): [number, number] { return [lng, lat] }
function point(location: LatLng, properties: Record<string, string | number | boolean>) {
  return { type: 'Feature' as const, geometry: { type: 'Point' as const, coordinates: coordinates(location) }, properties }
}
/** How far off the position may be. */
function circle({ lat, lng, accuracy }: Place) {
  const north = Math.min(accuracy, WALK_M) / 111_320, east = north / Math.cos(lat * Math.PI / 180)
  const ring = Array.from({ length: 49 }, (_, i) => [lng + east * Math.cos(i * Math.PI / 24), lat + north * Math.sin(i * Math.PI / 24)])
  return { type: 'Feature' as const, geometry: { type: 'Polygon' as const, coordinates: [ring] }, properties: {} }
}
function duration() { return window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 550 }
