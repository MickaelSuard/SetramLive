import { useEffect, useMemo, useState } from 'react'
import records from '../constants/punctuality.json'
import { fetchAlerts } from '../services/realtime'
import type { StaticNetwork, Vehicle } from '../types/transit'
import type { Alert } from '../utils/alerts'
import type { LiveTrip } from '../utils/livePassages'
import { pollWhileVisible } from '../utils/poll'
import { newMemory, readService } from '../utils/service'
import type { Service } from '../utils/service'

/** Lines seen running on recorded days are lines whose vehicles report where they are. */
const followed = (routeId: string) => routeId in records.lines
const memory = newMemory()
const NO_ALERTS: Alert[] = []

/** Predictions one can count on, lines in trouble, and what the operator announces. */
export function useService(network: StaticNetwork | undefined, live: ReadonlyMap<string, LiveTrip>, vehicles: readonly Vehicle[], now: number): Service & { alerts: readonly Alert[] } {
  const [alerts, setAlerts] = useState<readonly Alert[]>(NO_ALERTS)
  useEffect(() => {
    const controller = new AbortController()
    const stop = pollWhileVisible(async () => {
      try { const next = await fetchAlerts(controller.signal); if (!controller.signal.aborted) setAlerts((before) => next.length || before.length ? next : before) } catch { /* What was announced still stands. */ }
    }, 120_000)
    return () => { stop(); controller.abort() }
  }, [])
  const service = useMemo((): Service => network ? readService(network, live, vehicles, now, followed, memory) : { live, troubles: new Map(), held: new Map(), settled: false }, [network, live, vehicles, now])
  return useMemo(() => ({ ...service, alerts }), [service, alerts])
}
