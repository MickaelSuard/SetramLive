import { useEffect, useState } from 'react'
import { REALTIME_REFRESH_MS } from '../constants/endpoints'
import { fetchVehiclePositions } from '../services/realtime'
import type { LoadStatus, StaticNetwork, Vehicle } from '../types/transit'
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
    let intervalId: number | undefined

    const load = async (initial = false) => {
      if (!alive) {
        return
      }

      setState((current) => ({
        ...current,
        status: initial && !current.vehicles.length ? 'loading' : current.status,
        isRefreshing: !initial,
      }))

      try {
        const snapshot = await fetchVehiclePositions(network)

        if (!alive) {
          return
        }

        setState(current => {
          const fleet = reconcileFleet(current.fleet, snapshot)
          return { status: 'ready', fleet, vehicles: fleet.vehicles, feedTimestamp: fleet.feedTimestamp,
            fetchedAt: snapshot.fetchedAt, version: snapshot.version, isRefreshing: false }
        })
      } catch (error) {
        if (!alive) {
          return
        }

        const fetchedAt = Date.now()
        setState(current => {
          const fleet = reconcileFleet(current.fleet, { vehicles: [], fetchedAt }, true)
          return { ...current, fleet, fetchedAt, vehicles: fleet.vehicles, status: fleet.vehicles.length ? 'ready' : 'error',
            error: error instanceof Error ? error.message : 'Lecture du temps réel impossible', isRefreshing: false }
        })
      } finally {
        if (alive) intervalId = window.setTimeout(() => { void load() }, REALTIME_REFRESH_MS)
      }
    }

    void load(true)

    return () => {
      alive = false

      if (intervalId) {
        window.clearTimeout(intervalId)
      }
    }
  }, [network])

  return state
}
