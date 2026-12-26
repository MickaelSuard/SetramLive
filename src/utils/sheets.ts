export type Selection = { kind: 'vehicle' | 'stop' | 'race' | 'near'; id: string }
/** What is open, kept with each step of the browser's history. `depth` counts our own steps, so that closing never leaves the site. */
export type Sheets = { depth: number; opened: Selection[]; driven: string | null }

export const NOTHING: Sheets = { depth: 0, opened: [], driven: null }
const KINDS = ['vehicle', 'stop', 'race', 'near']

/** History can hold anything, from an older release for instance. */
export function readSheets(state: unknown): Sheets {
  const kept = (state as { sheets?: Partial<Sheets> } | null)?.sheets
  if (!kept || !Number.isInteger(kept.depth) || kept.depth! < 0 || !Array.isArray(kept.opened) || !kept.opened.every((one) => KINDS.includes(one?.kind) && typeof one.id === 'string')) return NOTHING
  return { depth: kept.depth!, opened: kept.opened, driven: typeof kept.driven === 'string' ? kept.driven : null }
}

/** Opening from the list or from another sheet adds a step; picking something else on the map replaces the sheet, but keeps the stops around here below. */
export function opening(from: Sheets, next: Selection, over: boolean): { to: Sheets; push: boolean } {
  const below = next.kind === 'near' ? [] : from.opened.slice(0, 1).filter(({ kind }) => kind === 'near')
  const push = over || from.opened.length <= below.length
  return { to: { depth: from.depth + Number(push), opened: over ? [...from.opened.slice(-5), next] : [...below, next], driven: null }, push }
}

/** Steps back that close the sheet, and the driver's view with it. */
export function closing({ depth, opened, driven }: Sheets) {
  return opened.length < 2 ? depth : Math.min(depth, driven ? 2 : 1)
}
