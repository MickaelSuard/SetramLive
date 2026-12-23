import { useEffect, useState } from 'react'
import { loadStaticNetwork } from '../services/gtfs'
import type { LoadStatus, StaticNetwork } from '../types/transit'
import type { WorkerResponse } from '../workers/gtfsWorker'

type StaticNetworkState = {
  status: LoadStatus
  data?: StaticNetwork
  error?: string
}

const RETRY_MS = [3_000, 8_000, 20_000, 60_000]

export function useStaticNetwork() {
  const [state, setState] = useState<StaticNetworkState>({ status: 'loading' })

  useEffect(() => {
    let alive = true
    let pending = false
    let done = false
    let failures = 0
    let retry: number | undefined
    let worker: Worker | undefined

    function settle(data?: StaticNetwork, reason?: unknown) {
      if (!alive || !pending) return
      pending = false
      worker?.terminate()
      worker = undefined
      if (data) {
        done = true
        setState({ status: 'ready', data })
        return
      }
      console.warn('Chargement GTFS impossible', reason)
      setState({ status: 'error', error: 'Lignes et arrêts indisponibles, nouvel essai automatique.' })
      retry = window.setTimeout(start, RETRY_MS[Math.min(failures++, RETRY_MS.length - 1)])
    }

    function start() {
      if (!alive || pending || done) return
      window.clearTimeout(retry)
      pending = true
      if (typeof Worker === 'undefined') {
        loadStaticNetwork().then((data) => settle(data), (error: unknown) => settle(undefined, error))
        return
      }
      worker = new Worker(new URL('../workers/gtfsWorker.ts', import.meta.url), { type: 'module' })
      worker.onmessage = ({ data }: MessageEvent<WorkerResponse>) => {
        if (data.type === 'static-network-ready') settle(data.data)
        else settle(undefined, data.error)
      }
      worker.onerror = (event) => settle(undefined, event.message)
      worker.postMessage({ type: 'load-static-network' })
    }

    start()
    window.addEventListener('online', start)
    return () => {
      alive = false
      window.clearTimeout(retry)
      window.removeEventListener('online', start)
      worker?.terminate()
    }
  }, [])

  return state
}
