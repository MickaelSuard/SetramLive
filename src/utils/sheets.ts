export type Selection = { kind: 'vehicle' | 'stop' | 'line' | 'trip' | 'race' | 'punctual' | 'near' | 'mine'; id: string }
/** What is open, kept with each step of the browser's history. `depth` counts our own steps, so that closing never leaves the site. */
export type Side = 'from' | 'to'
export type Sheets = { depth: number; opened: Selection[]; driven: string | null; /** End of the journey being chosen on the map. */ picking?: Side }

export const NOTHING: Sheets = { depth: 0, opened: [], driven: null }
const KINDS = ['vehicle', 'stop', 'line', 'trip', 'race', 'punctual', 'near', 'mine']

/** History can hold anything, from an older release for instance. */
export function readSheets(state: unknown): Sheets {
  const kept = (state as { sheets?: Partial<Sheets> } | null)?.sheets
  if (!kept || !Number.isInteger(kept.depth) || kept.depth! < 0 || !Array.isArray(kept.opened) || !kept.opened.every((one) => KINDS.includes(one?.kind) && typeof one.id === 'string')) return NOTHING
  return { depth: kept.depth!, opened: kept.opened, driven: typeof kept.driven === 'string' ? kept.driven : null, ...(kept.picking === 'from' || kept.picking === 'to' ? { picking: kept.picking } : {}) }
}

/** Opening from the list or from another sheet adds a step; picking something else on the map replaces the sheet, but keeps the stops around here below. */
export function opening(from: Sheets, next: Selection, over: boolean): { to: Sheets; push: boolean } {
  const below = next.kind === 'near' ? [] : from.opened.slice(0, 1).filter(({ kind }) => kind === 'near')
  const push = over || from.opened.length <= below.length
  return { to: { depth: from.depth + Number(push), opened: over ? [...from.opened.slice(-5), next] : [...below, next], driven: null }, push }
}

/** Steps back that close the sheet, and the driver's view with it. */
export function closing({ depth, opened, driven, picking }: Sheets) {
  return opened.length < 2 ? depth : Math.min(depth, driven || picking ? 2 : 1)
}

/** Names every object answers to, `constructor` for one, are nobody's id. */
export const isId = (id: string) => !(id in {})

const LINKS = { stop: 'arret', vehicle: 'vehicule', line: 'ligne', trip: 'trajet' } as const
/** Address of a sheet, to be sent to someone. */
export function linkTo(selection: Selection | undefined) {
  const name = selection && LINKS[selection.kind as keyof typeof LINKS]
  // A journey may hold a point near someone's home: after `#`, the browser keeps it from the host.
  return name ? `/${selection.kind === 'trip' ? '#' : '?'}${name}=${encodeURIComponent(selection.id)}` : '/'
}
/** The sheet an address asks for, with nothing below it. */
export function readLink({ search = '', hash = '' }: { search?: string; hash?: string }): Sheets {
  const asked = new URLSearchParams(`${search.replace(/^\?/, '')}&${hash.replace(/^#/, '')}`)
  for (const [kind, name] of Object.entries(LINKS)) { const id = asked.get(name); if (id && id.length < 160 && isId(id)) return { depth: 0, opened: [{ kind: kind as Selection['kind'], id }], driven: null } }
  return NOTHING
}
