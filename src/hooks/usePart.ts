import { useCallback, useEffect, useState } from 'react'
import { loadPart } from '../utils/loadPart'

/** A part of the app downloaded only when `wanted`. Failing leaves the rest of the page alone: say so and offer `retry`. */
export function usePart<T>(load: () => Promise<T>, wanted = true) {
  const [part, setPart] = useState<{ value: T }>()
  const [failed, setFailed] = useState(false)
  const [round, setRound] = useState(0)
  const missing = wanted && !part
  useEffect(() => {
    if (!missing) return
    let alive = true
    loadPart(load).then((value) => { if (alive) setPart({ value }) }, (error: unknown) => {
      console.warn('Partie du site non chargée', error)
      if (alive) setFailed(true)
    })
    return () => { alive = false }
  }, [load, missing, round])
  const retry = useCallback(() => { setFailed(false); setRound((count) => count + 1) }, [])
  return { part: part?.value, failed: failed && missing, retry }
}
