import { loadStaticNetwork } from '../services/gtfs'
import type { StaticNetwork } from '../types/transit'

type WorkerRequest = {
  type: 'load-static-network'
}

export type WorkerResponse =
  | { type: 'static-network-ready'; data: StaticNetwork }
  | { type: 'static-network-done' }
  | { type: 'static-network-error'; error: string }

const workerScope = globalThis as unknown as {
  onmessage: ((event: MessageEvent<WorkerRequest>) => void) | null
  postMessage: (message: WorkerResponse) => void
}

workerScope.onmessage = (event) => {
  if (event.data.type !== 'load-static-network') {
    return
  }

  loadStaticNetwork((data) => workerScope.postMessage({ type: 'static-network-ready', data }))
    .then(() => workerScope.postMessage({ type: 'static-network-done' }))
    .catch((error: unknown) => {
      workerScope.postMessage({
        type: 'static-network-error',
        error: error instanceof Error ? error.message : 'Chargement GTFS impossible',
      })
    })
}
