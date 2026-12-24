import { useEffect, useState } from 'react'
import { REALTIME_REFRESH_MS } from '../constants/endpoints'
import { fetchVehiclePositions } from '../services/realtime'
import type { LoadStatus, StaticNetwork, Vehicle } from '../types/transit'
import { clockNow, syncClock } from '../utils/clock'
import { observeFeed } from '../utils/feedClock'
import { nextFeedDelay, pollWhileVisible } from '../utils/poll'
import { reconcileFleet } from '../utils/vehicle'

type RealtimeState = {
  status: LoadStatus
  vehicles: Vehicle[]
  feedTimestamp?: number
  fetchedAt?: number
  version?: string
  error?: string
  isRefreshing: boolean
  fleet?: ReturnType<typeof reconcileFleet>
}

export function useRealtimeVehicles(network?: StaticNetwork) {
  const [state, setState] = useState<RealtimeState>({
    status: 'loading',
    vehicles: [],
    isRefreshing: false,
  })

  useEffect(() => { void syncClock() }, [])

  useEffect(() => {
    let alive = true
    let initial = true
    let published: number | undefined
    let misses = 0

    async function load() {
      const first = initial
      initial = false
      setState((current) => ({
        ...current,
        status: first && !current.vehicles.length ? 'loading' : current.status,
        isRefreshing: !first,
      }))

      try {
        const snapshot = await fetchVehiclePositions(network)
        if (!alive) return
        const changed = snapshot.feedTimestamp === undefined || snapshot.feedTimestamp !== published
        if (changed && snapshot.feedTimestamp !== undefined) observeFeed(snapshot.feedTimestamp, Date.now())
        const wait = nextFeedDelay(changed, misses)
        published = snapshot.feedTimestamp
        misses = changed ? 0 : misses + 1
        setState(current => {
          const fleet = reconcileFleet(current.fleet, snapshot)
          return { status: 'ready', fleet, vehicles: fleet.vehicles, feedTimestamp: fleet.feedTimestamp,
            fetchedAt: snapshot.fetchedAt, version: snapshot.version, isRefreshing: false }
        })
        return wait
      } catch (error) {
        console.warn('Lecture du temps réel impossible', error)
        if (!alive) return
        const fetchedAt = clockNow()
        setState(current => {
          const fleet = reconcileFleet(current.fleet, { vehicles: [], fetchedAt }, true)
          return { ...current, fleet, fetchedAt, vehicles: fleet.vehicles, status: fleet.vehicles.length ? 'ready' : 'error',
            error: 'Positions en direct indisponibles, nouvel essai automatique.', isRefreshing: false }
        })
      }
    }

    const stop = pollWhileVisible(load, REALTIME_REFRESH_MS)
    return () => {
      alive = false
      stop()
    }
  }, [network])

  return state
}
