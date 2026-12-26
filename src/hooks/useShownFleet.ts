import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { StaticNetwork, Vehicle } from '../types/transit'
import { FleetPlayback } from '../utils/fleetPlayback'
import { loadPart } from '../utils/loadPart'
import { readPace } from '../utils/pace'
import type { Pace } from '../utils/pace'

const REFRESH_MS = 1_000
/** What the sheets and the list say of a vehicle. Its place is the map's business. */
const wording = (vehicle: Vehicle) => [vehicle.tripId, vehicle.route?.id, vehicle.destination, vehicle.upcomingStops?.length, vehicle.upcomingStops?.[0]?.stopId, vehicle.stopName, vehicle.dwelling, vehicle.signalLost, vehicle.waiting, vehicle.unplaced, Math.round(vehicle.speed ?? 0), vehicle.signalLost && vehicle.timestamp].join()

const loadPace = () => import('../constants/pace.json').then(({ default: file }) => readPace(file))

/** The fleet as the map draws it, where it should be now, refreshed every second. */
export function useShownFleet(vehicles: Vehicle[], network?: StaticNetwork) {
  const [playback] = useState(() => new FleetPlayback())
  const [shown, setShown] = useState<Vehicle[]>([])
  const [pace, setPace] = useState<Pace>()
  const latest = useRef(vehicles)

  // Without it, vehicles go at the pace of the timetable.
  useEffect(() => { loadPart(loadPace).then(setPace, () => undefined) }, [])

  useLayoutEffect(() => {
    latest.current = vehicles
    playback.receive(vehicles, network, pace)
  }, [playback, vehicles, network, pace])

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
