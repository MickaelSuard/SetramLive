import type { LatLng } from '../types/transit'

export type CabView = LatLng & { bearing: number }
export const CAB_PITCH = 78
export const CAB_MAX_ZOOM = 23
/** Vertical angle, in degrees. The map's usual 37 would be a telephoto lens on an upright phone. */
export const CAB_FOV = 60
/** Metres above the street: a little higher than a real cab, the map being flat. */
const EYE = 6
/** Metres between the eye and the point it looks at, on the ground ahead. */
const SIGHT = EYE / Math.cos(CAB_PITCH * Math.PI / 180)
const EARTH = 40_075_017
/** Distance from the camera to the centre of the map, in map heights. */
const CAMERA_DISTANCE = .5 / Math.tan(CAB_FOV * Math.PI / 360)

/** Glides towards the vehicle: positions come 20 times a second, and a sharp turn must not swing the picture. */
export function glide(view: CabView | undefined, target: LatLng & { bearing?: number }, elapsedMs: number): CabView {
  const metres = view && Math.hypot(target.lat - view.lat, (target.lng - view.lng) * Math.cos(target.lat * Math.PI / 180)) * 111_320
  if (!view || metres === undefined || metres > 150) return { lat: target.lat, lng: target.lng, bearing: target.bearing ?? view?.bearing ?? 0 }
  const near = -Math.expm1(-Math.max(0, elapsedMs) / 250), turn = -Math.expm1(-Math.max(0, elapsedMs) / 900)
  const angle = target.bearing === undefined ? 0 : ((target.bearing - view.bearing) % 360 + 540) % 360 - 180
  return { lat: view.lat + (target.lat - view.lat) * near, lng: view.lng + (target.lng - view.lng) * near, bearing: (view.bearing + angle * turn + 360) % 360 }
}

/** Camera at the front of the vehicle, looking down its street. */
export function cabCamera(view: CabView, height: number) {
  const scale = Math.cos(view.lat * Math.PI / 180), heading = view.bearing * Math.PI / 180
  const ahead = SIGHT * Math.sin(CAB_PITCH * Math.PI / 180) / EARTH * 360
  return {
    zoom: Math.min(CAB_MAX_ZOOM, Math.log2(EARTH * scale * CAMERA_DISTANCE * height / (512 * SIGHT))), bearing: view.bearing, pitch: CAB_PITCH,
    center: { lat: view.lat + ahead * Math.cos(heading), lng: view.lng + ahead * Math.sin(heading) / scale },
  }
}

/** In front of the driver and close enough to matter; points behind the camera have no place on the screen. */
export function inSight(view: LatLng & { bearing?: number }, { lat, lng }: LatLng) {
  const heading = (view.bearing ?? 0) * Math.PI / 180
  const east = (lng - view.lng) * Math.cos(view.lat * Math.PI / 180) * 111_320, north = (lat - view.lat) * 111_320
  return east * Math.sin(heading) + north * Math.cos(heading) > 12 && Math.hypot(east, north) < 450
}
