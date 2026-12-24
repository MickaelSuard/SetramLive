import type { LatLng } from '../types/transit'

// Dampen discrete position updates without restarting the camera animation on each update.
export function followFraction(distance: number, elapsedMs: number, pixelFloor = 0.15) {
  if (distance <= pixelFloor || elapsedMs <= 0) return 0
  const dt = Math.min(elapsedMs, 40)
  const step = Math.min(distance, 10, Math.max(pixelFloor, distance * -Math.expm1(-dt / 125)))
  return step / distance
}

/** Distance from the camera to the centre of the map, in map heights, for MapLibre's default field of view. */
const CAMERA_DISTANCE = 1.5

/** Centre the map must have for `target` to stay `lift` pixels above the middle of the screen. */
export function centerKeeping(target: LatLng, lift: number, { zoom, bearing, pitch }: { zoom: number; bearing: number; pitch: number }, height: number): LatLng {
  const tilt = pitch * Math.PI / 180, heading = bearing * Math.PI / 180, camera = CAMERA_DISTANCE * height
  // On a tilted map, the same number of pixels covers more ground above the middle.
  const ground = lift * camera / (camera * Math.cos(tilt) - lift * Math.sin(tilt)) / (512 * 2 ** zoom)
  const x = (180 + target.lng) / 360 - ground * Math.sin(heading)
  const y = .5 - Math.log(Math.tan(Math.PI / 4 + target.lat * Math.PI / 360)) / (2 * Math.PI) + ground * Math.cos(heading)
  return { lng: x * 360 - 180, lat: Math.atan(Math.exp((.5 - y) * 2 * Math.PI)) * 360 / Math.PI - 90 }
}
