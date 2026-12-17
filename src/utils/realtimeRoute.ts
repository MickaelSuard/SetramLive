import type { Route } from '../types/transit'

// Setram's rail route IDs are present in GTFS-RT before the static network loads.
const tramRoutes = new Map<string, Route>([
  ['T1', { id: 'T1', shortName: 'T1', longName: 'T1', color: '#E4151E', textColor: '#FFFFFF', type: 'Tram', sortOrder: 1 }],
  ['T2', { id: 'T2', shortName: 'T2', longName: 'T2', color: '#0D65AE', textColor: '#FFFFFF', type: 'Tram', sortOrder: 2 }],
])

export function realtimeRoute(id: string | undefined, routes?: Readonly<Record<string, Route>>) {
  return id ? routes?.[id] ?? tramRoutes.get(id) : undefined
}
