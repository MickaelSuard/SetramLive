/** Blends two `#rrggbb` colours; `amount` is the share of `other`. */
export function mix(color: string, other: string, amount: number) {
  const channel = (hex: string, i: number) => Number.parseInt(hex.slice(1 + 2 * i, 3 + 2 * i), 16)
  return `#${[0, 1, 2].map((i) => Math.round(channel(color, i) * (1 - amount) + channel(other, i) * amount).toString(16).padStart(2, '0')).join('')}`
}

/** Vehicles without a known line (depot runs, unlisted trips). */
export const UNASSIGNED_COLOR = '#76828a'

const brightness = (color: string) => [.2126, .7152, .0722].reduce((sum, weight, i) => { const v = Number.parseInt(color.slice(1 + 2 * i, 3 + 2 * i), 16) / 255; return sum + weight * (v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4) }, 0)
/** WCAG contrast between two colours, from 1 to 21. */
export function contrast(a: string, b: string) {
  const [low, high] = [brightness(a), brightness(b)].sort((x, y) => x - y)
  return (high + .05) / (low + .05)
}
/** The operator's own text colour, unless it can hardly be read on the line's colour. */
export const readable = (color: string, published: string) => contrast(color, published) >= 3 ? published : contrast(color, '#14201c') > contrast(color, '#ffffff') ? '#14201c' : '#ffffff'

/** Dark or white text, whichever reads better on the colour. */
export function inkOn(color: string) {
  const value = Number.parseInt(color.slice(1), 16)
  return .3 * (value >> 16) + .59 * (value >> 8 & 255) + .11 * (value & 255) > 150 ? '#14201c' : '#ffffff'
}
