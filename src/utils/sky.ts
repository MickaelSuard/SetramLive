const RADIAN = Math.PI / 180

/** Height of the sun above the horizon in degrees, within a fraction of one. `now` in seconds. */
export function sunHeight(now: number, { lat, lng }: { lat: number; lng: number }) {
  const days = now / 86_400 - 10_957.5, mean = (357.529 + .98560028 * days) * RADIAN
  const along = (280.459 + .98564736 * days + 1.915 * Math.sin(mean) + .02 * Math.sin(2 * mean)) * RADIAN, tilt = (23.439 - 3.6e-7 * days) * RADIAN
  const rise = Math.asin(Math.sin(tilt) * Math.sin(along)), right = Math.atan2(Math.cos(tilt) * Math.sin(along), Math.cos(along))
  const turn = (280.46061837 + 360.98564736629 * days + lng) * RADIAN - right
  return Math.asin(Math.sin(lat * RADIAN) * Math.sin(rise) + Math.cos(lat * RADIAN) * Math.cos(rise) * Math.cos(turn)) / RADIAN
}

/** What the driver's view needs to know of the weather, each from 0 to 1. */
export type Air = { night: number; cloud: number; rain: number }
/** Day until the sun sets, night once street lamps are all that is left. */
export const nightAt = (height: number) => { const t = Math.max(0, Math.min(1, (2 - height) / 9)); return t * t * (3 - 2 * t) }

export type Weather = { cloud: number; rain: number }
/** From the share of sky covered in %, and millimetres fallen in the last quarter of an hour. */
export function readWeather(answer: unknown): Weather | undefined {
  const now = (answer as { current?: Record<string, unknown> } | null)?.current, cover = Number(now?.cloud_cover ?? NaN), fallen = Number(now?.precipitation ?? NaN)
  if (!Number.isFinite(cover) || !Number.isFinite(fallen)) return undefined
  const rain = fallen > 0 ? Math.min(1, .35 + fallen * .8) : 0
  return { rain, cloud: Math.max(rain ? .8 : 0, Math.min(1, Math.max(0, (cover - 45) / 50))) }
}
