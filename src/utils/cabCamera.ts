import type { LatLng } from '../types/transit'

export type CabView = LatLng & { bearing: number }

/** Glides towards the vehicle: positions come 20 times a second, and a sharp turn must not swing the picture. */
export function glide(view: CabView | undefined, target: LatLng & { bearing?: number }, elapsedMs: number): CabView {
  const metres = view && Math.hypot(target.lat - view.lat, (target.lng - view.lng) * Math.cos(target.lat * Math.PI / 180)) * 111_320
  if (!view || metres === undefined || metres > 150) return { lat: target.lat, lng: target.lng, bearing: target.bearing ?? view?.bearing ?? 0 }
  const near = -Math.expm1(-Math.max(0, elapsedMs) / 250), turn = -Math.expm1(-Math.max(0, elapsedMs) / 900)
  const angle = target.bearing === undefined ? 0 : ((target.bearing - view.bearing) % 360 + 540) % 360 - 180
  return { lat: view.lat + (target.lat - view.lat) * near, lng: view.lng + (target.lng - view.lng) * near, bearing: (view.bearing + angle * turn + 360) % 360 }
}

/** Radians. An upright phone needs a tall angle to show both the street and the dashboard. */
export function cabAngle(aspect: number) { return Math.max(54, Math.min(76, 2 * Math.atan(Math.tan(28 * Math.PI / 180) / aspect) * 180 / Math.PI)) * Math.PI / 180 }

export type Look = { yaw: number; pitch: number }
export const AHEAD: Look = { yaw: 0, pitch: -.06 }
/** Turns the head, in radians, as far as a neck goes. */
export function turnHead({ yaw, pitch }: Look, right: number, up: number): Look {
  return { yaw: Math.max(-2.3, Math.min(2.3, yaw + right)), pitch: Math.max(-.95, Math.min(.7, pitch + up)) }
}
