/** Blends two `#rrggbb` colours; `amount` is the share of `other`. */
export function mix(color: string, other: string, amount: number) {
  const channel = (hex: string, i: number) => Number.parseInt(hex.slice(1 + 2 * i, 3 + 2 * i), 16)
  return `#${[0, 1, 2].map((i) => Math.round(channel(color, i) * (1 - amount) + channel(other, i) * amount).toString(16).padStart(2, '0')).join('')}`
}

/** Vehicles without a known line (depot runs, unlisted trips). */
export const UNASSIGNED_COLOR = '#76828a'

/** Dark or white text, whichever reads better on the colour. */
export function inkOn(color: string) {
  const value = Number.parseInt(color.slice(1), 16)
  return .3 * (value >> 16) + .59 * (value >> 8 & 255) + .11 * (value & 255) > 150 ? '#14201c' : '#ffffff'
}
