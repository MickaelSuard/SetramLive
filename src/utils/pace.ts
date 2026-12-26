import type { LatLng } from '../types/transit'

/** How long vehicles usually take, place by place: measured on recorded traffic by scripts/pace.mjs. */
export type PaceFile = {
  /** x, y, direction and tenths of a second per 20 m, one after the other; x and y are differences with the previous cell. */
  tram: number[]
  bus: number[]
  /** Seconds spent at each stop, on average. */
  stays: Record<string, number>
}
export type Pace = {
  /** Seconds per metre at a place, for a vehicle heading that way in radians from the north. Unknown where nobody was seen. */
  at: (place: LatLng, heading: number, tram: boolean) => number | undefined
  stay: (stopId: string) => number | undefined
}

export const PACE_CELL = 20
const KY = 111_320, KX = KY * Math.cos(48 * Math.PI / 180), REACH = 30
export const octant = (heading: number) => Math.round(heading / (Math.PI / 4)) & 7
export const paceCell = ({ lat, lng }: LatLng) => [Math.round(lng * KX / PACE_CELL), Math.round(lat * KY / PACE_CELL)]
const key = (x: number, y: number, way: number) => (x * 100_000 + y) * 8 + way

export const NO_PACE: Pace = { at: () => undefined, stay: () => undefined }

export function readPace({ tram, bus, stays }: PaceFile): Pace {
  const unpack = (list: number[]) => {
    const cells = new Map<number, number>()
    let x = 0, y = 0
    for (let k = 0; k + 3 < list.length; k += 4) { x += list[k]; y += list[k + 1]; cells.set(key(x, y, list[k + 2]), list[k + 3] / 10 / PACE_CELL) }
    return cells
  }
  const trams = unpack(tram), buses = unpack(bus)
  return {
    stay: (stopId) => stays[stopId],
    at(place, heading, isTram) {
      const cells = isTram ? trams : buses, [cx, cy] = paceCell(place), way = octant(heading), px = place.lng * KX, py = place.lat * KY
      let sum = 0, weight = 0
      for (let x = cx - 1; x <= cx + 1; x++) for (let y = cy - 1; y <= cy + 1; y++) for (const turn of [0, 1, 7]) {
        const pace = cells.get(key(x, y, (way + turn) & 7))
        if (pace === undefined) continue
        const near = Math.max(0, 1 - Math.hypot(x * PACE_CELL - px, y * PACE_CELL - py) / REACH) * (turn ? .4 : 1)
        sum += pace * near
        weight += near
      }
      return weight > .15 ? sum / weight : undefined
    },
  }
}
