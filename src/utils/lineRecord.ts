import type { StaticNetwork, Vehicle } from '../types/transit'
import type { LiveTrip } from './livePassages'
import { punctuality, vehicleDelay } from './punctuality.ts'

/** What was measured on recorded days: calls per line, and the delay nine out of ten stay under. */
export type LineRecord = { calls: number; onTime: number; early: number; late: number; worst: number }
export type Records = { days: string[]; lines: Record<string, LineRecord> }

export const share = (part: number, all: number) => all ? Math.round(part / all * 100) : 0
export function recordedDays(days: readonly string[]) {
  const at = (day: string) => new Date(`${day.slice(0, 4)}-${day.slice(4, 6)}-${day.slice(6)}T12:00:00Z`), name = new Intl.DateTimeFormat('fr-FR', { timeZone: 'UTC', day: 'numeric', month: 'long' })
  return !days.length ? '' : days.length === 1 ? `le ${name.format(at(days[0]))}` : `du ${name.format(at(days[0]))} au ${name.format(at(days.at(-1)!))}`
}

/** How the vehicles running now are doing, line by line. */
export function punctualityNow(network: StaticNetwork, vehicles: readonly Vehicle[], live: ReadonlyMap<string, LiveTrip>, now: number) {
  const lines = new Map<string, { onTime: number; early: number; late: number; all: number }>(), total = { onTime: 0, early: 0, late: 0, all: 0 }
  for (const vehicle of vehicles) {
    const delay = vehicle.waiting ? undefined : vehicleDelay(network, vehicle, live, now)
    if (delay === undefined || !vehicle.routeId) continue
    const line = lines.get(vehicle.routeId) ?? { onTime: 0, early: 0, late: 0, all: 0 }, state = punctuality(delay)
    for (const one of [line, total]) { one[state]++; one.all++ }
    lines.set(vehicle.routeId, line)
  }
  return { total, lines }
}
