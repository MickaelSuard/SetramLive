import type { Feature, Polygon } from 'geojson'
import type { Vehicle } from '../types/transit'
import type { VehiclePosition } from './vehicle'

type ModelPart = 'chassis' | 'body' | 'glazing' | 'roof' | 'hinge' | 'pantograph' | 'headlights' | 'wheels' | 'wheelDetail' | 'trim' | 'direction' | 'display' | 'door' | 'doorway' | 'step'
type ModelProperties = { key: string; part: ModelPart; kind: 'bus' | 'tram'; height: number; base: number; color: string }
const METRES_PER_DEGREE = 111_320
// Rendering only: enlarge the models and give trams directional tracks without altering feed coordinates.
const SYMBOL_SCALE = 1.75
const TRAM_LANE_METRES = 2.6

export function vehicleKind(vehicle: Vehicle): 'bus' | 'tram' {
  return vehicle.route?.type === 'Tram' ? 'tram' : 'bus'
}

const COUPLING = 9.7
const TRAM_LENGTH = 9.1
const BUS_LENGTH = 12
type Pose = Pick<Vehicle, 'lat' | 'lng' | 'bearing'>
type RenderVehicle = Vehicle & Pick<VehiclePosition, 'alongRoute'> & { steering?: number; wheelPhase?: number }

function shift(pose: Pose, along: number, across = 0): Pose {
  const angle = (pose.bearing ?? 0) * Math.PI / 180
  const scale = SYMBOL_SCALE / METRES_PER_DEGREE
  return { bearing: pose.bearing, lat: pose.lat + (along * Math.cos(angle) - across * Math.sin(angle)) * scale,
    lng: pose.lng + (along * Math.sin(angle) + across * Math.cos(angle)) * scale / Math.cos(pose.lat * Math.PI / 180) }
}

export function vehicleMapPosition(vehicle: Vehicle) {
  return vehicleKind(vehicle) === 'tram' && Number.isFinite(vehicle.bearing)
    ? shift(vehicle, 0, TRAM_LANE_METRES / SYMBOL_SCALE) : vehicle
}

export function vehicleFront(vehicle: RenderVehicle, trail: readonly Pose[] = []) {
  return vehicleKind(vehicle) === 'tram' ? shift(tramSections(vehicle, trail).sections[0], TRAM_LENGTH / 2) : shift(vehicle, BUS_LENGTH / 2)
}

export function vehicleIsBoarding(vehicle: Pick<Vehicle, 'dwelling' | 'signalLost'>) {
  return Boolean(vehicle.dwelling && !vehicle.signalLost)
}

function doorAlong(tram: boolean) { return tram ? 1.65 : 3.2 }

export function vehicleBoardingPoints(vehicle: RenderVehicle, is3D: boolean, trail: readonly Pose[] = []) {
  const tram = vehicleKind(vehicle) === 'tram'
  const center = is3D && tram ? tramSections(vehicle, trail).sections[0] : vehicle
  const along = is3D ? doorAlong(tram) : 0
  return { door: shift(center, along, is3D ? 1.4 : 0), pavement: shift(center, along, 7) }
}

function turnDelta(from: number, to: number) { return ((to - from + 540) % 360) - 180 }

function trailingBearing(vehicle: Pose, trail: readonly Pose[], distance: number) {
  let latest = vehicle
  let heading = vehicle.bearing ?? 0
  let remaining = distance
  const lngScale = Math.cos(vehicle.lat * Math.PI / 180)
  for (let i = trail.length - 1; i >= 0; i--) {
    const earlier = trail[i]
    const span = Math.hypot(latest.lat - earlier.lat, (latest.lng - earlier.lng) * lngScale) * METRES_PER_DEGREE
    if (span < 0.05) continue
    const angle = earlier.bearing ?? heading
    if (span >= remaining) return (heading + turnDelta(heading, angle) * remaining / span + 360) % 360
    remaining -= span
    latest = earlier
    heading = angle
  }
  return heading
}

function tramSections(vehicle: RenderVehicle, trail: readonly Pose[]) {
  const anchor = vehicleMapPosition(vehicle)
  const half = COUPLING / 2
  const sample = vehicle.alongRoute
  if (sample) {
    const angleAt = (offset: number, fallback: number) => {
      const a = sample((offset - half) * SYMBOL_SCALE), b = sample((offset + half) * SYMBOL_SCALE)
      const east = (b.lng - a.lng) * Math.cos(vehicle.lat * Math.PI / 180), north = b.lat - a.lat
      return Math.hypot(east, north) < 1 / METRES_PER_DEGREE ? fallback : (Math.atan2(east, north) * 180 / Math.PI + 360) % 360
    }
    const middleHeading = angleAt(0, anchor.bearing ?? 0)
    const middle = { ...anchor, bearing: middleHeading }
    const limitBend = (bearing: number) => (middleHeading + Math.max(-65, Math.min(65, turnDelta(middleHeading, bearing))) + 360) % 360
    const frontBearing = limitBend(angleAt(COUPLING, middleHeading))
    const rearBearing = limitBend(angleAt(-COUPLING, middleHeading))
    const frontJoint = shift(middle, half), rearJoint = shift(middle, -half)
    return { sections: [shift({ ...frontJoint, bearing: frontBearing }, half), middle, shift({ ...rearJoint, bearing: rearBearing }, -half)],
      hinges: [{ ...frontJoint, bearing: middleHeading + turnDelta(middleHeading, frontBearing) / 2 },
        { ...rearJoint, bearing: middleHeading + turnDelta(middleHeading, rearBearing) / 2 }] }
  }
  const sections = [shift(anchor, COUPLING)]
  const hinges: Pose[] = []
  for (let i = 1; i < 3; i++) {
    const previous = sections[i - 1]
    const prevHeading = previous.bearing ?? 0
    const desired = trailingBearing(vehicle, trail, COUPLING * SYMBOL_SCALE * i)
    const delta = Math.max(-55, Math.min(55, turnDelta(prevHeading, desired)))
    const joint = shift(previous, -half)
    hinges.push({ ...joint, bearing: (prevHeading + delta / 2 + 360) % 360 })
    sections.push(shift({ ...joint, bearing: (prevHeading + delta + 360) % 360 }, -half))
  }
  return { sections, hinges }
}

export function vehicleGeometry(vehicle: RenderVehicle, selected = false, trail: readonly Pose[] = []): Feature<Polygon, ModelProperties>[] {
  const { lat, lng } = vehicle
  if (!Number.isFinite(lat) || Math.abs(lat) >= 85 || !Number.isFinite(lng) || Math.abs(lng) > 180) return []
  const kind = vehicleKind(vehicle)
  const tram = kind === 'tram'
  const color = tram ? '#bc4e29' : '#dc5727'
  const features: Feature<Polygon, ModelProperties>[] = []
  const { sections, hinges } = tram ? tramSections(vehicle, trail) : { sections: [vehicle], hinges: [] }
  const front = sections[0]
  let pose = front

  function box(part: ModelPart, y: number, length: number, width: number, base: number, top: number, paint: string, bevel = 0.35, xOffset = 0) {
    const w = width / 2
    const l = length / 2
    const ring = [[-w, -l + bevel], [-w + bevel, -l], [w - bevel, -l], [w, -l + bevel], [w, l - bevel], [w - bevel, l], [-w + bevel, l], [-w, l - bevel], [-w, -l + bevel]]
    polygon(part, y, ring, base, top, paint, xOffset)
  }

  function polygon(part: ModelPart, y: number, ring: number[][], base: number, top: number, paint: string, xOffset = 0) {
    const angle = (pose.bearing ?? 0) * Math.PI / 180
    const north = Math.cos(angle), east = Math.sin(angle)
    const latScale = SYMBOL_SCALE / METRES_PER_DEGREE
    const lngScale = latScale / Math.cos(pose.lat * Math.PI / 180)
    const coordinates = ring.map(([x, offset]) => {
      const along = y + offset
      return [pose.lng + ((x + xOffset) * north + along * east) * lngScale,
        pose.lat + (along * north - (x + xOffset) * east) * latScale]
    })
    features.push({ type: 'Feature', geometry: { type: 'Polygon', coordinates: [coordinates] },
      properties: { key: vehicle.id, kind, part, height: top * SYMBOL_SCALE, base: base * SYMBOL_SCALE, color: paint } })
  }

  const length = tram ? TRAM_LENGTH : BUS_LENGTH
  const width = tram ? 2.68 : 2.62
  for (const [i, section] of sections.entries()) {
    pose = section
    const bevel = tram && i !== 1 ? 1.05 : 0.40
    const door = doorAlong(tram)
    const open = i === 0 && vehicleIsBoarding(vehicle)
    function sidePanel(part: ModelPart, base: number, top: number, paint: string, panelLength = length) {
      if (!open) { box(part, 0, panelLength, width, base, top, paint, bevel); return }
      const w = width / 2, l = panelLength / 2, inset = w - .57
      polygon(part, 0, [[-w, -l + bevel], [-w + bevel, -l], [w - bevel, -l], [w, -l + bevel],
        [w, door - .82], [inset, door - .82], [inset, door + .82], [w, door + .82], [w, l - bevel],
        [w - bevel, l], [-w + bevel, l], [-w, l - bevel], [-w, -l + bevel]], base, top, paint)
    }
    box('chassis', 0, length - 0.3, width - 0.2, 0.2, 0.65, '#242629')
    sidePanel('body', 0.65, 2.12, color)
    sidePanel('trim', 2.12, 2.28, tram ? '#dd8460' : '#f7e9da')
    sidePanel('glazing', 2.28, 3.08, '#193437', length - .04)
    box('roof', 0, length - 0.18, width - 0.06, 3.08, 3.34, tram ? (selected ? '#e58252' : '#c65932') : (selected ? '#fff3de' : '#f5eadd'), bevel)
    if (i === 0) {
      if (open) {
        box('doorway', door, 1.56, .10, .68, 2.75, '#12171b', .03, width / 2 - .54)
        box('step', door, 1.65, .71, .47, .67, '#f2bb59', .06, width / 2 - .10)
        for (const offset of [-.93, .93]) box('door', door + offset, .28, .10, .65, 2.75, '#7799a0', .03, width / 2 + .02)
      } else {
        for (const offset of [-.42, .42]) box('door', door + offset, .77, .10, .68, 2.75, '#45676d', .03, width / 2 + .02)
      }
    }
    for (const side of [-1, 1]) {
      for (const offset of [-length / 4, length / 4]) {
        box('trim', offset, 0.19, 0.10, 2.28, 3.07, '#343a3b', .03, side * width / 2)
      }
    }
  }
  if (tram) {
    for (const joint of hinges) {
      pose = joint
      box('hinge', 0, 1.85, 1.44, 0.72, 3.2, '#454044', 0.18)
    }
    pose = sections[1]
    box('pantograph', -0.5, 1.7, 0.55, 3.34, 3.78, '#443b3c', 0.18)
    box('pantograph', 0, 1.1, 0.35, 3.78, 4.12, '#443b3c', 0.12)
    box('pantograph', 0.30, 0.22, 1.30, 4.12, 4.20, '#443b3c', 0.07)
  } else {
    box('roof', -1.05, 2.65, 1.25, 3.34, 3.56, '#e5dccd', 0.2)
    for (const side of [-1, 1]) {
      for (const y of [-3.65, 3.65]) {
        pose = shift(front, y, side * 1.19)
        pose.bearing = (pose.bearing ?? 0) + (y > 0 ? (vehicle.steering ?? 0) : 0)
        box('wheels', 0, .98, .36, .03, .89, '#222b29', .10)
        box('wheelDetail', 0, .10, .055, .39, .53, '#b8bec0', .02, side * .184)
        const phase = vehicle.wheelPhase ?? 0
        const height = .46 + .25 * Math.sin(phase)
        box('wheelDetail', .30 * Math.cos(phase), .14, .06, height - .058, height + .058, '#c2c8ca', .02, side * .183)
      }
    }
  }
  pose = front
  box('glazing', length / 2 - .24, 0.53, tram ? 1.07 : 1.84, 1.68, 2.94, '#254447', 0.13)
  box('display', length / 2 - .12, 0.34, tram ? .89 : 1.69, 2.72, 3.06, '#16181a', 0.08)
  for (const side of [-1, 1]) {
    box('headlights', length / 2, 0.24, 0.44, 1.18, 1.58, '#fff4bd', 0.06, side * 0.55)
  }
  if (Number.isFinite(vehicle.bearing)) {
    const arrow = [[-.37, -2.35], [.37, -2.35], [.37, .1], [1.12, .1], [0, 2.55], [-1.12, .1], [-.37, .1], [-.37, -2.35]]
    const y = tram ? 0 : 2.2
    polygon('direction', y, arrow.map(([x, along]) => [x * 1.15, along * 1.08]), 3.35, 3.43, '#fffdf5')
    polygon('direction', y, arrow, 3.43, 3.53, '#112922')
  }
  return features
}