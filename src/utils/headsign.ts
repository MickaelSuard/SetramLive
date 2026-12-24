const fold = (word: string) => word.normalize('NFD').replace(/\p{M}/gu, '').toUpperCase()

/**
 * The feed shouts its destinations without accents ("THEODORE MONOD"). Rewrites them with the spelling
 * found in the stop names; words already in mixed case are left alone.
 */
export function createHeadsignFormatter(stopNames: Iterable<string>) {
  const spelling = new Map<string, string>()
  for (const name of stopNames) for (const word of name.match(/\p{L}+/gu) ?? []) {
    const key = fold(word)
    // Prefer the accented form when both exist.
    if (word.length > 1 && word !== word.toUpperCase() && (!spelling.has(key) || word.toUpperCase() !== key)) spelling.set(key, word)
  }
  return (headsign: string) => headsign.replace(/\s+/g, ' ').replace(/\p{L}+/gu, (word, at: number) => {
    if (word !== word.toUpperCase()) return word
    if (at > 0 && /^(PAR|DE|DU|DES|LA|LE|LES|L|A|ET|VIA)$/.test(word)) return word === 'A' ? 'à' : word.toLowerCase()
    const known = spelling.get(word)
    if (word.length === 1) return word
    return known ? known[0].toUpperCase() + known.slice(1) : word[0] + word.slice(1).toLowerCase()
  }).replace(/\ble Mans\b/, 'Le Mans')
}
