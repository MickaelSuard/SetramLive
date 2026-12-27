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

    function receive(data: StaticNetwork) {
      if (alive && pending) setState({ status: 'ready', data })
    }

    function settle(reason?: unknown) {
      if (!alive || !pending) return
      pending = false
      worker?.terminate()
      worker = undefined
      if (reason === undefined) {
        done = true
        return
      }
      console.warn('Chargement GTFS impossible', reason)
      // The network kept from the last visit stays usable while trying again.
      setState((current) => current.data ? current : { status: 'error', error: 'Lignes et arrêts indisponibles, nouvel essai automatique.' })
      // Without a network, wait for it to come back instead.
      if (navigator.onLine) retry = window.setTimeout(start, RETRY_MS[Math.min(failures++, RETRY_MS.length - 1)])
    }

    function start() {
      if (!alive || pending || done) return
      window.clearTimeout(retry)
      pending = true
      if (typeof Worker === 'undefined') {
        loadStaticNetwork(receive).then(() => settle(), (error: unknown) => settle(error ?? 'inconnu'))
        return
      }
      worker = new Worker(new URL('../workers/gtfsWorker.ts', import.meta.url), { type: 'module' })
      worker.onmessage = ({ data }: MessageEvent<WorkerResponse>) => {
        if (data.type === 'static-network-ready') receive(data.data)
        else settle(data.type === 'static-network-error' ? data.error : undefined)
      }
      worker.onerror = (event) => settle(event.message || 'inconnu')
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
