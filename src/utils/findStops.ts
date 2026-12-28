import type { Stop } from '../types/transit'

/** Without accents, capitals nor hyphens, and with « saint » written the short way, as on the stops. */
export const plain = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/œ/g, 'oe').replace(/[^a-z0-9]+/g, ' ').trim().replace(/\bsaint(e?)\b/g, (_, e: string) => e ? 'ste' : 'st')

/** One letter wrong, missing, added or swapped with its neighbour. */
function nearly(a: string, b: string) {
  if (Math.abs(a.length - b.length) > 1) return false
  let k = 0
  while (k < a.length && a[k] === b[k]) k++
  return a.slice(k + 1) === b.slice(k + 1) || a.slice(k + 1) === b.slice(k) || a.slice(k) === b.slice(k + 1) || a[k] === b[k + 1] && a[k + 1] === b[k] && a.slice(k + 2) === b.slice(k + 2)
}

/** Stops whose name holds every word typed, the last one perhaps unfinished; failing that, those one slip away. */
export function findStops(stops: readonly Stop[], typed: string, count = 8): Stop[] {
  const asked = plain(typed), words = asked.split(' ').filter(Boolean)
  if (!words.length) return []
  const rank = (name: string) => {
    const own = name.split(' ')
    if (name === asked) return 0
    if (name.startsWith(asked)) return 1
    if (words.every((word) => own.some((one) => one.startsWith(word)))) return 2
    if (asked.length > 2 && words.every((word) => name.includes(word))) return 3
    // A slip is forgiven in a word long enough not to become another one.
    return words.every((word) => own.some((one) => one.startsWith(word) || word.length > 3 && (nearly(word, one) || nearly(word, one.slice(0, word.length))))) ? 4 : undefined
  }
  const found = stops.flatMap((stop) => { const at = stop.routeIds.length ? rank(plain(stop.name)) : undefined; return at === undefined ? [] : [{ stop, at }] })
  // Letters met in the middle of a word, then slips, only count when there is nothing better.
  const limit = [2, 3].find((most) => found.some(({ at }) => at <= most)) ?? 4
  return found.filter(({ at }) => at <= limit).sort((a, b) => a.at - b.at || b.stop.routeIds.length - a.stop.routeIds.length || a.stop.name.localeCompare(b.stop.name, 'fr', { numeric: true })).slice(0, count).map(({ stop }) => stop)
}
