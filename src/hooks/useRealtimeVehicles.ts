import { useEffect, useState } from 'react'
import { REALTIME_REFRESH_MS } from '../constants/endpoints'
import { fetchVehiclePositions } from '../services/realtime'
import type { LoadStatus, StaticNetwork, Vehicle } from '../types/transit'
import { pollWhileVisible } from '../utils/poll'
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

  useEffect(() => {
    let alive = true
    let initial = true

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
        setState(current => {
          const fleet = reconcileFleet(current.fleet, snapshot)
          return { status: 'ready', fleet, vehicles: fleet.vehicles, feedTimestamp: fleet.feedTimestamp,
            fetchedAt: snapshot.fetchedAt, version: snapshot.version, isRefreshing: false }
        })
      } catch (error) {
        console.warn('Lecture du temps réel impossible', error)
        if (!alive) return
        const fetchedAt = Date.now()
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
