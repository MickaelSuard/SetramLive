import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { StaticNetwork, Vehicle } from '../types/transit'
import { FleetPlayback } from '../utils/fleetPlayback'

const REFRESH_MS = 1_000
/** What the sheets and the list say of a vehicle. Its place is the map's business. */
const wording = (vehicle: Vehicle) => [vehicle.tripId, vehicle.route?.id, vehicle.destination, vehicle.upcomingStops?.length, vehicle.upcomingStops?.[0]?.stopId, vehicle.stopName, vehicle.dwelling, vehicle.signalLost, vehicle.waiting, vehicle.unplaced, Math.round(vehicle.speed ?? 0), vehicle.signalLost && vehicle.timestamp].join()

/** The fleet as the map draws it, half a minute behind the feed, refreshed every second. */
export function useShownFleet(vehicles: Vehicle[], network?: StaticNetwork) {
  const [playback] = useState(() => new FleetPlayback())
  const [shown, setShown] = useState<Vehicle[]>([])
  const latest = useRef(vehicles)

  useLayoutEffect(() => {
    latest.current = vehicles
    playback.receive(vehicles, network)
  }, [playback, vehicles, network])

  useEffect(() => {
    const refresh = () => {
      playback.advance()
      setShown((before) => {
        const known = new Map(before.map((vehicle) => [vehicle.id, vehicle]))
        const next = latest.current.map((vehicle) => {
          const now = playback.shown(vehicle), old = known.get(vehicle.id)
          return old && wording(old) === wording(now) ? old : now
        })
        return next.length === before.length && next.every((vehicle, i) => vehicle === before[i]) ? before : next
      })
    }
    refresh()
    const timer = window.setInterval(refresh, REFRESH_MS)
    return () => window.clearInterval(timer)
  }, [playback, vehicles, network])

  return { playback, shown }
}
