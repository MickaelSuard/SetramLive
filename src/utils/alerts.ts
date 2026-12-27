import type { StaticNetwork } from '../types/transit'

type Numeric = number | string | { toString(): string } | null
type Text = { translation?: Array<{ text?: string; language?: string }> } | null
export type AlertFeed = { entity?: Array<{ isDeleted?: boolean; alert?: { activePeriod?: Array<{ start?: Numeric; end?: Numeric }>; informedEntity?: Array<{ routeId?: string; stopId?: string; trip?: { routeId?: string } | null }>; headerText?: Text; descriptionText?: Text } | null }> }
/** `routeIds` and `stopIds` are empty when the whole network is concerned. */
export type Alert = { title: string; detail?: string; routeIds: string[]; stopIds: string[] }

const french = (text: Text | undefined) => { const all = text?.translation ?? []; return (all.find(({ language }) => language?.startsWith('fr')) ?? all[0])?.text?.trim() || undefined }

/** What the operator itself announces, when it does. */
export function readAlerts(feed: AlertFeed, now: number): Alert[] {
  return (feed.entity ?? []).flatMap(({ isDeleted, alert }) => {
    const title = french(alert?.headerText) ?? french(alert?.descriptionText), periods = alert?.activePeriod ?? [], detail = french(alert?.descriptionText)
    if (isDeleted || !alert || !title || periods.length && !periods.some(({ start, end }) => Number(start ?? 0) <= now && (Number(end ?? 0) || Infinity) >= now)) return []
    const concerned = alert.informedEntity ?? [], named = (ids: Array<string | undefined>) => [...new Set(ids.flatMap((id) => id || []))]
    return [{ title, ...(detail && detail !== title ? { detail } : {}), routeIds: named(concerned.map((one) => one.routeId || one.trip?.routeId)), stopIds: named(concerned.map(({ stopId }) => stopId)) }]
  })
}

/** Those that matter to someone looking at these lines and stops. One that names neither is for everyone. */
export const alertsFor = (alerts: readonly Alert[], routeIds: readonly string[], stopIds: readonly string[] = []) => alerts.filter((alert) => !alert.routeIds.length && !alert.stopIds.length || alert.routeIds.some((id) => routeIds.includes(id)) || alert.stopIds.some((id) => stopIds.includes(id)))
/** Lines an alert speaks of, by name. */
export const alertLines = ({ routeIds }: Alert, network?: Pick<StaticNetwork, 'routesById'>) => routeIds.flatMap((id) => network?.routesById[id] ?? [])
