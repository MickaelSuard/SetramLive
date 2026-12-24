import type { ExpressionSpecification } from 'maplibre-gl'

export const VEHICLE_DETAIL_ZOOM = 17.75

export function vehicleZoomRanges(spatial: boolean) {
  return { iconMax: spatial ? VEHICLE_DETAIL_ZOOM : 24, volumeMin: VEHICLE_DETAIL_ZOOM }
}

/** Smaller icons in the network overview, where dozens of vehicles share the city centre. */
export function vehicleIconSize(spatial: boolean): ExpressionSpecification {
  const size = (normal: number, chosen: number): ExpressionSpecification => ['case', ['==', ['get', 'selected'], true], chosen, normal]
  const stops = [11, size(.55, .98), 13, size(.75, 1.17), 15, size(1.14, 1.46)] as const
  return spatial
    ? ['interpolate', ['linear'], ['zoom'], ...stops, 16, size(1.14, 1.46), VEHICLE_DETAIL_ZOOM, size(1.34, 1.64)]
    : ['interpolate', ['linear'], ['zoom'], ...stops]
}
