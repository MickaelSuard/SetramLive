import type { Feature, Polygon } from 'geojson'
import type { Vehicle } from '../types/transit'
import type { VehiclePosition } from './vehicle'
import { mix, UNASSIGNED_COLOR } from './color.ts'

type ModelPart = 'chassis' | 'body' | 'glazing' | 'roof' | 'hinge' | 'pantograph' | 'headlights' | 'wheels' | 'wheelDetail' | 'trim' | 'direction' | 'display' | 'door' | 'doorway' | 'step'
type ModelProperties = { key: string; part: ModelPart; kind: 'bus' | 'tram'; height: number; base: number; color: string }
const METRES_PER_DEGREE = 111_320
// Rendering only: enlarge the models without altering their anchor coordinates.
const SYMBOL_SCALE = 1.75

export function vehicleKind(vehicle: Vehicle): 'bus' | 'tram' {
  return vehicle.route?.type === 'Tram' ? 'tram' : 'bus'
}

const COUPLING = 9.7
const TRAM_LENGTH = 9.1
const BUS_LENGTH = 12
/** Distances in metres from the middle of the bus, heights from the ground. */
const BUS = { width: 2.56, rearAxle: -2.85, frontAxle: 3.05, wheel: .52, arch: .68, skirt: .3, sill: 1.24, window: 1.52, windowTop: 2.66, roof: 2.98 }
type Pose = Pick<Vehicle, 'lat' | 'lng' | 'bearing'>
type Headings = readonly [number, number, number]
export type TramPose = { lat: number; lng: number; headings: Headings }
type RenderVehicle = Vehicle & Pick<VehiclePosition, 'alongRoute'> & { steering?: number; wheelPhase?: number; tramPose?: TramPose }

function shift(pose: Pose, along: number, across = 0): Pose {
  const angle = (pose.bearing ?? 0) * Math.PI / 180
  const scale = SYMBOL_SCALE / METRES_PER_DEGREE
  return { bearing: pose.bearing, lat: pose.lat + (along * Math.cos(angle) - across * Math.sin(angle)) * scale,
    lng: pose.lng + (along * Math.sin(angle) + across * Math.cos(angle)) * scale / Math.cos(pose.lat * Math.PI / 180) }
}

export function vehicleMapPosition(vehicle: Vehicle) {
  return vehicle
}

export function vehicleFront(vehicle: RenderVehicle, trail: readonly Pose[] = []) {
  return vehicleKind(vehicle) === 'tram' ? shift(tramSections(vehicle, trail).sections[0], TRAM_LENGTH / 2) : shift(vehicle, BUS_LENGTH / 2)
}

/** Metres the driver looks ahead to choose where to face. */
const GAZE = 16
/** From the middle of the vehicle to the driver's eyes, at true size: seen from the street, nothing is enlarged. */
const SEAT = { tram: COUPLING + TRAM_LENGTH / 2 - 1.7, bus: BUS_LENGTH / 2 - 1.3 }

/** The driver's seat, facing the way ahead. In a bend, the front of a tram has turned long before its middle. */
export function driverPose(vehicle: RenderVehicle): Pose {
  const reach = SEAT[vehicleKind(vehicle)]
  const seat = vehicle.alongRoute?.(reach), ahead = vehicle.alongRoute?.(reach + GAZE)
  if (!seat || !ahead) return shift(vehicle, reach / SYMBOL_SCALE)
  const north = ahead.lat - seat.lat, east = (ahead.lng - seat.lng) * Math.cos(seat.lat * Math.PI / 180)
  // At the end of the line there is nothing further to look at.
  if (Math.hypot(north, east) * METRES_PER_DEGREE < GAZE / 3) return { lat: seat.lat, lng: seat.lng, bearing: seat.bearing ?? vehicle.bearing }
  return { lat: seat.lat, lng: seat.lng, bearing: normalized(Math.atan2(east, north) * 180 / Math.PI) }
}

/** The model at true size around its own middle, facing north: x right, y ahead, z up, in metres. */
export function vehicleSolids(vehicle: RenderVehicle, bends: readonly [number, number]) {
  const still = { ...vehicle, lat: 48, lng: .2, bearing: 0, steering: 0, wheelPhase: 0, alongRoute: undefined, tramPose: { lat: 48, lng: .2, headings: [bends[0], 0, bends[1]] as Headings } }
  const north = METRES_PER_DEGREE / SYMBOL_SCALE, east = north * Math.cos(48 * Math.PI / 180)
  return vehicleGeometry(still).filter(({ properties }) => properties.part !== 'direction').map(({ geometry, properties }) => ({
    ring: geometry.coordinates[0].slice(0, -1).map(([lng, lat]) => [(lng - .2) * east, (lat - 48) * north]), base: properties.base / SYMBOL_SCALE, top: properties.height / SYMBOL_SCALE, color: properties.color, part: properties.part,
  }))
}

export function vehicleIsBoarding(vehicle: Pick<Vehicle, 'dwelling' | 'signalLost'>) {
  return Boolean(vehicle.dwelling && !vehicle.signalLost)
}

function doorAlong(tram: boolean) { return tram ? 1.65 : 4.62 }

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

function desiredTramHeadings(vehicle: RenderVehicle, trail: readonly Pose[]): Headings {
  const half = COUPLING / 2
  const bearing = vehicle.bearing ?? 0
  const sample = vehicle.alongRoute
  if (sample) {
    const angleAt = (offset: number, fallback: number) => {
      const a = sample((offset - half) * SYMBOL_SCALE), b = sample((offset + half) * SYMBOL_SCALE)
      const east = (b.lng - a.lng) * Math.cos(vehicle.lat * Math.PI / 180), north = b.lat - a.lat
      return Math.hypot(east, north) < 1 / METRES_PER_DEGREE ? fallback : (Math.atan2(east, north) * 180 / Math.PI + 360) % 360
    }
    const middle = angleAt(0, bearing)
    return [angleAt(COUPLING, middle), middle, angleAt(-COUPLING, middle)]
  }
  return [bearing, trailingBearing(vehicle, trail, COUPLING * SYMBOL_SCALE), trailingBearing(vehicle, trail, 2 * COUPLING * SYMBOL_SCALE)]
}

const clampTurn = (degrees: number, limit: number) => Math.max(-limit, Math.min(limit, degrees))
const normalized = (degrees: number) => (degrees + 360) % 360

export function advanceTramPose(vehicle: RenderVehicle, trail: readonly Pose[] = [], previous?: TramPose): TramPose {
  const { lat, lng } = vehicle
  const travelled = previous ? Math.hypot(lat - previous.lat, (lng - previous.lng) * Math.cos(lat * Math.PI / 180)) * METRES_PER_DEGREE : 0
  if (previous && travelled < .025) return previous
  const [front, middle, rear] = desiredTramHeadings(vehicle, trail)
  const targetFrontBend = clampTurn(turnDelta(middle, front), 32), targetRearBend = clampTurn(turnDelta(middle, rear), 32)
  if (!previous) return { lat, lng, headings: [normalized(middle + targetFrontBend), middle, normalized(middle + targetRearBend)] }
  // Match changes only affect the target; the rendered pose turns as the tram moves.
  const old = previous.headings
  const center = normalized(old[1] + clampTurn(turnDelta(old[1], middle), Math.min(1.6 * travelled, 5)))
  const bend = (outer: number, target: number) => {
    const current = turnDelta(old[1], outer)
    return normalized(center + current + clampTurn(target - current, Math.min(1.2 * travelled, 4)))
  }
  return { lat, lng, headings: [bend(old[0], targetFrontBend), center, bend(old[2], targetRearBend)] }
}

function tramSections(vehicle: RenderVehicle, trail: readonly Pose[]) {
  const [frontBearing, middleBearing, rearBearing] = (vehicle.tramPose ?? advanceTramPose(vehicle, trail)).headings
  const half = COUPLING / 2
  const middle = { lat: vehicle.lat, lng: vehicle.lng, bearing: middleBearing }
  const frontJoint = shift(middle, half), rearJoint = shift(middle, -half)
  return { sections: [shift({ ...frontJoint, bearing: frontBearing }, half), middle, shift({ ...rearJoint, bearing: rearBearing }, -half)],
    hinges: [{ ...frontJoint, bearing: middleBearing + turnDelta(middleBearing, frontBearing) / 2 },
      { ...rearJoint, bearing: middleBearing + turnDelta(middleBearing, rearBearing) / 2 }] }
}

export function vehicleGeometry(vehicle: RenderVehicle, selected = false, trail: readonly Pose[] = []): Feature<Polygon, ModelProperties>[] {
  const { lat, lng } = vehicle
  if (!Number.isFinite(lat) || Math.abs(lat) >= 85 || !Number.isFinite(lng) || Math.abs(lng) > 180) return []
  const kind = vehicleKind(vehicle)
  const tram = kind === 'tram'
  const color = vehicle.route?.color ?? UNASSIGNED_COLOR
  const roof = selected ? mix(color, '#ffffff', .3) : color
  const features: Feature<Polygon, ModelProperties>[] = []
  const { sections, hinges } = tram ? tramSections(vehicle, trail) : { sections: [vehicle as Pose], hinges: [] }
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

  /** Rectangle between two points along the vehicle, with its own corner radius at the rear and at the nose. */
  function slab(part: ModelPart, from: number, to: number, width: number, base: number, top: number, paint: string, { rear = 0, nose = 0, x = 0 } = {}) {
    const w = width / 2
    const ring: number[][] = []
    const corner = (cx: number, cy: number, radius: number, start: number) => {
      for (let i = 0; i <= (radius ? 3 : 0); i++) {
        const angle = (start + i * 30) * Math.PI / 180
        ring.push([cx + radius * Math.cos(angle), cy + radius * Math.sin(angle)])
      }
    }
    corner(-w + rear, from + rear, rear, 180)
    corner(w - rear, from + rear, rear, 270)
    corner(w - nose, to - nose, nose, 0)
    corner(-w + nose, to - nose, nose, 90)
    ring.push(ring[0])
    polygon(part, 0, ring, base, top, paint, x)
  }

  /** Extrusions only grow upwards: a disc standing on its edge is made of thin upright slices. */
  function disc(part: ModelPart, radius: number, thickness: number, height: number, slices: number, paint: string, x: number) {
    const step = 2 * radius / slices
    for (let i = 0; i < slices; i++) {
      const from = -radius + i * step
      const half = Math.sqrt(radius ** 2 - (from + step / 2) ** 2)
      slab(part, from, from + step, thickness, height - half, height + half, paint, { x })
    }
  }

  function busWheel(along: number, side: 1 | -1, steering: number, phase: number) {
    pose = shift(front, along, side * (BUS.width / 2 - .17))
    pose.bearing = (pose.bearing ?? 0) + steering
    const face = (depth: number) => side * (.15 + depth)
    disc('wheels', BUS.wheel, .3, BUS.wheel, 12, '#16191a', 0)
    disc('wheelDetail', .36, .03, BUS.wheel, 8, '#d5dadc', face(.008))
    slab('wheelDetail', -.09, .09, .03, BUS.wheel - .09, BUS.wheel + .09, '#8c979b', { x: face(.036) })
    // Five holes around the hub show the wheel turning.
    for (let i = 0; i < 5; i++) {
      const angle = phase + i * Math.PI * .4
      const y = .225 * Math.cos(angle), z = BUS.wheel + .225 * Math.sin(angle)
      slab('wheelDetail', y - .062, y + .062, .03, z - .062, z + .062, '#23292b', { x: face(.022) })
    }
    pose = front
  }

  function busModel() {
    const { width, rearAxle, frontAxle, wheel, arch, skirt, sill, window, windowTop } = BUS
    const end = BUS_LENGTH / 2, side = width / 2, round = { rear: .3, nose: .46 }
    const deep = mix(color, '#000000', .28), pale = mix(color, '#ffffff', .4)
    slab('body', -end, end, width, sill, window - .08, color, round)
    slab('chassis', -end + .3, end - .3, width - .74, .22, sill, '#15191b')
    slab('body', -end, rearAxle - arch, width, skirt, sill, color, { rear: .3 })
    slab('body', rearAxle + arch, frontAxle - arch, width, skirt, sill, color)
    slab('body', frontAxle + arch, end, width, skirt, sill, color, { nose: .46 })
    // Above each wheel the panel follows a circle.
    for (const axle of [rearAxle, frontAxle]) for (let i = 0, step = 2 * arch / 8; i < 8; i++) {
      const from = -arch + i * step
      slab('body', axle + from, axle + from + step, width, Math.min(sill - .02, wheel + Math.sqrt(arch ** 2 - (from + step / 2) ** 2)), sill, color)
    }
    slab('trim', -end + .01, end - .01, width + .01, window - .08, window, pale, round)
    slab('glazing', -end + .03, end - .02, width - .05, window, windowTop, '#152a31', round)
    slab('body', -end, end, width, windowTop, BUS.roof, color, round)
    slab('roof', -end + .12, end - .16, width - .22, BUS.roof, 3.08, roof, { rear: .3, nose: .42 })
    slab('roof', -4.7, -1.5, 1.7, 3.08, 3.36, pale, { rear: .18, nose: .18 })
    for (const fan of [-3.9, -2.35]) slab('trim', fan - .42, fan + .42, .84, 3.36, 3.4, '#39464b', { rear: .3, nose: .3 })
    slab('roof', .1, 1.4, 1.25, 3.08, 3.24, mix(color, '#ffffff', .2), { rear: .14, nose: .14 })

    // Doors on the pavement side: ahead of the front wheels, and between the axles.
    const open = vehicleIsBoarding(vehicle)
    for (const middle of [doorAlong(false), .2]) {
      slab(open ? 'doorway' : 'trim', middle - .66, middle + .66, .05, .36, 2.62, '#10171a', { x: side + .012 })
      for (const leaf of [-1, 1]) {
        const from = middle + (open ? leaf * .57 : leaf * .3), half = open ? .1 : .27
        slab('door', from - half, from + half, .06, .46, 2.5, open ? '#7799a0' : '#6d959c', { x: side + .022 })
      }
      if (open) slab('step', middle - .6, middle + .6, .5, .3, .44, '#f2bb59', { x: side + .16 })
    }

    slab('glazing', end - .5, end + .02, width - .34, 1.36, 2.62, '#1d3a43', { nose: .3 })
    slab('display', end - .5, end + .03, width - .62, 2.58, 2.9, '#0d1113', { nose: .2 })
    slab('trim', end - .4, end + .03, width - .3, skirt, .52, '#262d30', { nose: .3 })
    slab('trim', -end - .03, -end + .3, width - .3, skirt, .58, '#262d30', { rear: .2 })
    slab('glazing', -end - .02, -end + .3, width - .8, 1.62, 2.5, '#1d3a43', { rear: .15 })
    for (const hand of [-1, 1] as const) {
      for (const pillar of [-4.6, -3.1, -1.6, 2.3, 3.8]) slab('trim', pillar - .06, pillar + .06, .04, window, windowTop, '#2c4149', { x: hand * (side - .02) })
      for (const [from, to] of [[-end + .5, rearAxle - arch - .05], [rearAxle + arch + .05, frontAxle - arch - .05]]) slab('trim', from, to, .03, skirt, skirt + .16, deep, { x: hand * (side + .005) })
      slab('headlights', end - .3, end + .05, .46, .66, .9, '#fff6cf', { nose: .06, x: hand * .82 })
      slab('trim', -end - .05, -end + .1, .16, .8, 1.36, '#e8443c', { x: hand * 1.04 })
      slab('trim', end - .02, end + .16, .2, 1.78, 2.36, '#171c1e', { x: hand * (side + .16) })
      slab('trim', end - .1, end + .02, .34, 2.36, 2.44, '#171c1e', { x: hand * (side + .06) })
      busWheel(rearAxle, hand, 0, vehicle.wheelPhase ?? 0)
      busWheel(frontAxle, hand, vehicle.steering ?? 0, vehicle.wheelPhase ?? 0)
    }
  }

  function roofArrow(along: number, height: number, width: number, length: number) {
    if (!Number.isFinite(vehicle.bearing)) return
    const arrow = [[-.37, -2.35], [.37, -2.35], [.37, .1], [1.12, .1], [0, 2.55], [-1.12, .1], [-.37, .1], [-.37, -2.35]].map(([x, y]) => [x * width, y * length])
    polygon('direction', along, arrow.map(([x, y]) => [x * 1.15, y * 1.08]), height, height + .08, '#fffdf5')
    polygon('direction', along, arrow, height + .08, height + .18, '#112922')
  }

  if (!tram) {
    busModel()
    roofArrow(3.5, 3.08, .8, .62)
    return features
  }

  const length = TRAM_LENGTH
  const width = 2.68
  for (const [i, section] of sections.entries()) {
    pose = section
    const bevel = i !== 1 ? 1.05 : 0.40
    const door = doorAlong(true)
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
    sidePanel('trim', 2.12, 2.28, mix(color, '#ffffff', .45))
    sidePanel('glazing', 2.28, 3.08, '#193437', length - .04)
    box('roof', 0, length - 0.18, width - 0.06, 3.08, 3.34, roof, bevel)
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
  for (const joint of hinges) {
    pose = joint
    box('hinge', 0, 1.85, 1.44, 0.72, 3.2, '#454044', 0.18)
  }
  pose = sections[1]
  box('pantograph', -0.5, 1.7, 0.55, 3.34, 3.78, '#443b3c', 0.18)
  box('pantograph', 0, 1.1, 0.35, 3.78, 4.12, '#443b3c', 0.12)
  box('pantograph', 0.30, 0.22, 1.30, 4.12, 4.20, '#443b3c', 0.07)
  pose = front
  box('glazing', length / 2 - .24, 0.53, 1.07, 1.68, 2.94, '#254447', 0.13)
  box('display', length / 2 - .12, 0.34, .89, 2.72, 3.06, '#16181a', 0.08)
  for (const side of [-1, 1]) {
    box('headlights', length / 2, 0.24, 0.44, 1.18, 1.58, '#fff4bd', 0.06, side * 0.55)
  }
  roofArrow(0, 3.35, 1, 1)
  return features
}
