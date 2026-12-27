import { useEffect, useState } from 'react'
import { loadPart } from '../utils/loadPart'
import { unpackStreets } from '../utils/walk'
import type { Streets } from '../utils/walk'

let asked: Promise<Streets> | undefined
const load = async () => {
  const response = await fetch('/marche.bin')
  if (!response.ok || response.headers.get('content-type')?.includes('html')) throw new Error(`Plan piéton ${response.status}`)
  return unpackStreets(new Uint8Array(await response.arrayBuffer()))
}

/** The streets to walk along, loaded the first time a trip is asked. `null` without them: distances are then guessed. */
export function useStreets() {
  const [streets, setStreets] = useState<Streets | null>()
  useEffect(() => {
    let alive = true
    asked ??= loadPart(load)
    asked.then((value) => { if (alive) setStreets(value) }, () => { asked = undefined; if (alive) setStreets(null) })
    return () => { alive = false }
  }, [])
  return streets
}
