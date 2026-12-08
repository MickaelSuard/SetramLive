import type { Feature, Polygon } from 'geojson'
import type { Vehicle } from '../types/transit'

type ModelPart = 'chassis' | 'body' | 'glazing' | 'roof' | 'hinge' | 'pantograph' | 'headlights'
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
  const color = /^#[\da-f]{6}$/i.test(vehicle.route?.color ?? '') ? vehicle.route!.color : tram ? '#7250d4' : '#147fa0'
  const bearing = Number.isFinite(vehicle.bearing) ? vehicle.bearing! * Math.PI / 180 : 0
  const cos = Math.cos(bearing)
  const sin = Math.sin(bearing)
  const latitudeScale = SYMBOL_SCALE / METRES_PER_DEGREE
  const longitudeScale = latitudeScale / Math.cos(lat * Math.PI / 180)
  const features: Feature<Polygon, ModelProperties>[] = []

  function box(part: ModelPart, y: number, length: number, width: number, base: number, top: number, paint: string, bevel = 0.35) {
    const w = width / 2
    const l = length / 2
    const ring = [[-w, -l + bevel], [-w + bevel, -l], [w - bevel, -l], [w, -l + bevel], [w, l - bevel], [w - bevel, l], [-w + bevel, l], [-w, l - bevel], [-w, -l + bevel]]
    const coordinates = ring.map(([x, offset]) => {
      const along = y + offset
      return [lng + (x * cos + along * sin) * longitudeScale, lat + (along * cos - x * sin) * latitudeScale]
    })
    features.push({ type: 'Feature', geometry: { type: 'Polygon', coordinates: [coordinates] },
      properties: { key: vehicle.id, kind, part, height: top * SYMBOL_SCALE, base: base * SYMBOL_SCALE, color: paint } })
  }

  const sections = tram ? [-9.7, 0, 9.7] : [0]
  const length = tram ? 9.1 : 12
  const width = tram ? 2.68 : 2.62
  for (const y of sections) {
    box('chassis', y, length - 0.3, width - 0.2, 0.2, 0.65, '#202737')
    box('body', y, length, width, 0.65, 2.35, color)
    box('glazing', y, length - 0.04, width + 0.018, 2.35, 3.03, '#243848')
    box('roof', y, length - 0.20, width - 0.08, 3.03, 3.34, selected ? '#f6d575' : '#dfe9f3')
  }
  if (tram) {
    for (const y of [-4.85, 4.85]) box('hinge', y, 0.62, 2.1, 0.7, 3.2, '#303341', 0.12)
    box('pantograph', 0, 2.75, 0.75, 3.34, 3.88, '#514076', 0.2)
    box('headlights', 14.12, 0.28, 1.65, 1.2, 1.48, '#fff0bd', 0.08)
  } else {
    box('roof', -1.05, 2.65, 1.25, 3.34, 3.56, '#6d8392', 0.2)
    box('headlights', 5.86, 0.28, 1.65, 1.2, 1.48, '#fff0bd', 0.08)
  }
  return features
}
