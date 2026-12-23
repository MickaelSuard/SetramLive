import type { ExpressionSpecification } from 'maplibre-gl'

export const VEHICLE_VOLUME_START = 16.3
export const VEHICLE_ICON_END = 18
export const VEHICLE_DIRECTION_START = 17.65
export const VEHICLE_DIRECTION_END = 18.4

// Let the volume become readable before fading out the screen-sized icon.
export const VEHICLE_VOLUME_OPACITY: ExpressionSpecification =
  ['interpolate', ['linear'], ['zoom'], VEHICLE_VOLUME_START, 0, 17.65, 1]

export function vehicleIconOpacity(spatial: boolean): number | ExpressionSpecification {
  return spatial ? ['interpolate', ['linear'], ['zoom'], 17.25, 1, VEHICLE_ICON_END, 0] : 1
}

export const VEHICLE_DIRECTION_OPACITY: ExpressionSpecification =
  ['interpolate', ['linear'], ['zoom'], VEHICLE_DIRECTION_START, 0, 18, 1, VEHICLE_DIRECTION_END, 0]
