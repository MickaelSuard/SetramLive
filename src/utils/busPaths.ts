import type { LatLng } from '../types/transit'

/** `long`: metres between both ends along the published route. */
export type Jump = { from: readonly number[]; to: readonly number[]; via: ReadonlyArray<readonly number[]>; long: number }
const NEAR = 2
const metres = (a: LatLng, b: LatLng) => Math.hypot((a.lat - b.lat) * 111_320, (a.lng - b.lng) * 111_320 * Math.cos(a.lat * Math.PI / 180))

/** Where a published route leaves the streets, puts the way along them in. Found from the places alone: identifiers change with each timetable. */
export function followStreets(points: readonly LatLng[], jumps: readonly Jump[]): LatLng[] {
  let list = [...points]
  for (const { from: [south, west], to: [north, east], via, long } of jumps) for (let k = 0; k < list.length - 1; k++) {
    if (metres(list[k], { lat: south, lng: west }) > NEAR) continue
    let end = k, run = 0
    do { end++; run += metres(list[end - 1], list[end]) } while (end < list.length - 1 && run < long + 8 && metres(list[end], { lat: north, lng: east }) > NEAR)
    if (metres(list[end], { lat: north, lng: east }) > NEAR || run > long + 8) continue
    // The way along the streets has its own ends: the published ones beside it would make the bus swerve.
    const ends = via.length ? 0 : 1
    list = [...list.slice(0, k + ends), ...via.map(([lat, lng]) => ({ lat, lng })), ...list.slice(end + 1 - ends)]
    k += via.length
  }
  return list
}
