import type { Shape, StaticNetwork, Vehicle } from '../types/transit'
import { feedNow } from './feedClock'
import { courseOf } from './course'
import { NO_PACE } from './pace'
import type { Pace } from './pace'
import { advance, drawnVehicle, receiveFix } from './playback'
import type { Timeline } from './playback'

/** Where the whole fleet is now, shared by the map and the sheets so that both tell the same moment. */
export class FleetPlayback {
  timelines = new Map<string, Timeline>()
  shapes: ReadonlyMap<string, Shape> = new Map()
  /** Who was put elsewhere at once since the map last looked. */
  private restarted = new Set<string>()
  /** Something arrived since the map last drew. */
  private changed = true
  /** The map is running: until then every step goes straight to the right moment. */
  running = false
  private last = -Infinity
  private network?: StaticNetwork

  receive(vehicles: readonly Vehicle[], network?: StaticNetwork, pace: Pace = NO_PACE, now = feedNow()) {
    if (network !== this.network) { this.network = network; this.shapes = new Map(network?.shapes.map((shape) => [shape.id, shape])) }
    // Until something is drawn, start again from the latest fix: it can now be placed on its route.
    const prior = this.running || !network ? this.timelines : new Map<string, Timeline>(), next = new Map<string, Timeline>()
    for (const vehicle of vehicles) {
      const old = prior.get(vehicle.id), shapeId = vehicle.tripId ? network?.tripShapeIds[vehicle.tripId] : undefined
      const shape = shapeId ? this.shapes.get(shapeId) : undefined, tram = vehicle.route?.type === 'Tram'
      const course = shape && vehicle.route ? courseOf(shape.points, tram, pace, network, vehicle.tripId) : undefined
      const timeline = receiveFix(old, vehicle, now, shapeId, shape, course)
      if (timeline) next.set(vehicle.id, timeline)
      if (old && timeline?.jumps !== old.jumps) this.restarted.add(vehicle.id)
    }
    this.timelines = next
    this.changed = true
  }

  advance(now = performance.now(), feed = feedNow()) {
    const elapsed = this.running ? now - this.last : Infinity
    this.last = now
    for (const [id, timeline] of this.timelines) {
      const { jumps } = timeline
      advance(timeline, feed, elapsed)
      if (timeline.jumps !== jumps) this.restarted.add(id)
    }
  }

  /** One step for the map: tells whose trail no longer holds. */
  step() {
    this.advance()
    this.running = true
    const { restarted } = this
    this.restarted = new Set()
    return (id: string) => restarted.has(id) || !this.timelines.has(id)
  }

  touch() { this.changed = true }
  /** Whether there is anything new to draw; asking settles it. */
  settle() { const { changed } = this; this.changed = false; return changed }

  /** The vehicle as the map shows it now; as last received while it cannot be placed. */
  shown = (vehicle: Vehicle): Vehicle => {
    const timeline = this.timelines.get(vehicle.id)
    return timeline ? drawnVehicle(timeline) : { ...vehicle, unplaced: true }
  }
}
