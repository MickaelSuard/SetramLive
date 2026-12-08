import type { Feature, Polygon } from 'geojson'
import type { Vehicle } from '../types/transit'

type ModelPart = 'chassis' | 'body' | 'glazing' | 'roof' | 'hinge' | 'pantograph' | 'headlights' | 'wheels' | 'trim' | 'direction'
type ModelProperties = { key: string; part: ModelPart; kind: 'bus' | 'tram'; height: number; base: number; color: string }
const METRES_PER_DEGREE = 111_320
// Schematic models are enlarged for legibility; their GPS centres are unchanged.
const SYMBOL_SCALE = 2.8

export function vehicleKind(vehicle: Vehicle): 'bus' | 'tram' {
  return vehicle.route?.type === 'Tram' ? 'tram' : 'bus'
}

export function vehicleGeometry(vehicle: Vehicle, selected = false): Feature<Polygon, ModelProperties>[] {
  const { lat, lng } = vehicle
  if (!Number.isFinite(lat) || Math.abs(lat) >= 85 || !Number.isFinite(lng) || Math.abs(lng) > 180) return []
  const kind = vehicleKind(vehicle)
  const tram = kind === 'tram'
  const color = tram ? '#a44031' : '#176151'
  const bearing = Number.isFinite(vehicle.bearing) ? vehicle.bearing! * Math.PI / 180 : 0
  const cos = Math.cos(bearing)
  const sin = Math.sin(bearing)
  const latitudeScale = SYMBOL_SCALE / METRES_PER_DEGREE
  const longitudeScale = latitudeScale / Math.cos(lat * Math.PI / 180)
  const features: Feature<Polygon, ModelProperties>[] = []

  function box(part: ModelPart, y: number, length: number, width: number, base: number, top: number, paint: string, bevel = 0.35, xOffset = 0) {
    const w = width / 2
    const l = length / 2
    const ring = [[-w, -l + bevel], [-w + bevel, -l], [w - bevel, -l], [w, -l + bevel], [w, l - bevel], [w - bevel, l], [-w + bevel, l], [-w, l - bevel], [-w, -l + bevel]]
    polygon(part, y, ring, base, top, paint, xOffset)
  }

  function polygon(part: ModelPart, y: number, ring: number[][], base: number, top: number, paint: string, xOffset = 0) {
    const coordinates = ring.map(([x, offset]) => {
      const along = y + offset
      return [lng + ((x + xOffset) * cos + along * sin) * longitudeScale, lat + (along * cos - (x + xOffset) * sin) * latitudeScale]
    })
    features.push({ type: 'Feature', geometry: { type: 'Polygon', coordinates: [coordinates] },
      properties: { key: vehicle.id, kind, part, height: top * SYMBOL_SCALE, base: base * SYMBOL_SCALE, color: paint } })
  }

  const sections = tram ? [-9.7, 0, 9.7] : [0]
  const length = tram ? 9.1 : 12
  const width = tram ? 2.68 : 2.62
  for (const y of sections) {
    const bevel = tram && y !== 0 ? 0.95 : 0.40
    box('chassis', y, length - 0.3, width - 0.2, 0.2, 0.65, '#202737')
    box('body', y, length, width, 0.65, 2.08, color, bevel)
    box('trim', y, length, width, 2.08, 2.23, tram ? '#f6d5bd' : '#c5eadd', bevel)
    box('glazing', y, length - 0.04, width, 2.23, 3.03, '#23383a', bevel)
    box('roof', y, length - 0.20, width - 0.08, 3.03, 3.34, selected ? '#f2ce75' : tram ? '#f2d6c6' : '#e3ece5', bevel)
    for (const side of [-1, 1]) {
      for (const offset of [-length / 4, length / 4]) {
        box('trim', y + offset, 0.16, 0.10, 2.24, 3.02, '#a0b7ad', 0.03, side * width / 2)
      }
    }
  }
  if (tram) {
    for (const y of [-4.85, 4.85]) box('hinge', y, 0.62, 2.1, 0.7, 3.2, '#303341', 0.12)
    box('pantograph', -0.5, 1.7, 0.55, 3.34, 3.78, '#443b3c', 0.18)
    box('pantograph', 0, 1.1, 0.35, 3.78, 4.12, '#443b3c', 0.12)
    box('pantograph', 0.30, 0.22, 1.30, 4.12, 4.20, '#443b3c', 0.07)
  } else {
    box('roof', -1.05, 2.65, 1.25, 3.34, 3.56, '#80968e', 0.2)
    for (const side of [-1, 1]) {
      for (const y of [-3.65, 3.65]) box('wheels', y, 0.98, 0.29, 0.03, 0.89, '#222b29', 0.10, side * 1.19)
    }
  }
  for (const side of [-1, 1]) {
    box('headlights', tram ? 14.18 : 6, 0.24, 0.44, 1.18, 1.58, '#fff4bd', 0.06, side * 0.55)
  }
  if (Number.isFinite(vehicle.bearing)) {
    const arrow = [[-.37, -2.35], [.37, -2.35], [.37, .1], [1.12, .1], [0, 2.55], [-1.12, .1], [-.37, .1], [-.37, -2.35]]
    const y = tram ? 9.7 : 2.2
    polygon('direction', y, arrow.map(([x, along]) => [x * 1.15, along * 1.08]), 3.35, 3.43, '#fffdf5')
    polygon('direction', y, arrow, 3.43, 3.53, '#112922')
  }
  return features
}
