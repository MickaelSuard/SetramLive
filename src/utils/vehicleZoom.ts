import type { ExpressionSpecification } from 'maplibre-gl'

export const VEHICLE_DETAIL_ZOOM = 17.75

export function vehicleZoomRanges(spatial: boolean) {
  return { iconMax: spatial ? VEHICLE_DETAIL_ZOOM : 24, volumeMin: VEHICLE_DETAIL_ZOOM }
}

export function vehicleIconSize(spatial: boolean): ExpressionSpecification {
  const selected: ExpressionSpecification = ['==', ['get', 'selected'], true]
  const normalSize: ExpressionSpecification = ['case', selected, 1.12, .88]
  return spatial ? ['interpolate', ['linear'], ['zoom'], 16, normalSize, VEHICLE_DETAIL_ZOOM, ['case', selected, 1.26, 1.03]] : normalSize
}
