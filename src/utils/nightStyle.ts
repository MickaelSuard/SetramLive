import type { StyleSpecification } from 'maplibre-gl'

/** Hue in degrees, the rest from 0 to 1. */
type Tone = [hue: number, saturation: number, lightness: number, alpha: number]

export function readColor(text: string): Tone | undefined {
  const hex = /^#([\da-f]{3}|[\da-f]{6})$/i.exec(text)?.[1], call = /^(rgb|hsl)a?\(([^)]+)\)$/.exec(text)
  if (hex) return fromRgb(...([0, 1, 2].map((k) => Number.parseInt(hex.length === 3 ? hex[k] + hex[k] : hex.slice(2 * k, 2 * k + 2), 16) / 255) as [number, number, number]), 1)
  if (!call) return text === 'white' ? [0, 0, 1, 1] : text === 'black' ? [0, 0, 0, 1] : undefined
  const [a, b, c, alpha = 1] = call[2].split(/[,/\s]+/).filter(Boolean).map((part) => part.endsWith('%') ? Number.parseFloat(part) / 100 : Number.parseFloat(part))
  if (![a, b, c, alpha].every(Number.isFinite)) return undefined
  return call[1] === 'hsl' ? [a, b, c, alpha] : fromRgb(a / 255, b / 255, c / 255, alpha)
}
function fromRgb(r: number, g: number, b: number, alpha: number): Tone {
  const high = Math.max(r, g, b), low = Math.min(r, g, b), range = high - low, light = (high + low) / 2
  if (!range) return [0, 0, light, alpha]
  const hue = high === r ? (g - b) / range + (g < b ? 6 : 0) : high === g ? (b - r) / range + 2 : (r - g) / range + 4
  return [hue * 60, range / (1 - Math.abs(2 * light - 1)), light, alpha]
}
const write = ([hue, saturation, lightness, alpha]: Tone) => `hsla(${hue.toFixed(0)},${(saturation * 100).toFixed(0)}%,${(lightness * 100).toFixed(1)}%,${alpha})`

/** Finds the colours wherever they are: alone, by zoom level or in a condition. */
function repaint(value: unknown, change: (tone: Tone) => Tone): unknown {
  if (typeof value === 'string') { const tone = readColor(value); return tone ? write(change(tone)) : value }
  if (Array.isArray(value)) return value.map((part) => repaint(part, change))
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, part]) => [key, repaint(part, change)]))
  return value
}

/** The same map at night: light and dark change places, streets stay lighter than the ground, colours fade. */
export function nightStyle(style: StyleSpecification): StyleSpecification {
  return { ...style, layers: style.layers.map((layer) => {
    if (!('paint' in layer) || !layer.paint) return layer
    const street = layer.type === 'line' && 'source-layer' in layer && layer['source-layer'] === 'transportation', edge = /casing|outline/.test(layer.id)
    const paint = Object.fromEntries(Object.entries(layer.paint).map(([name, value]) => name === 'text-halo-color' ? [name, 'hsla(155,18%,9%,.92)'] : !name.endsWith('-color') ? [name, value]
      : [name, repaint(value, ([hue, saturation, light, alpha]) => name === 'text-color' ? [hue, saturation * .5, Math.max(.66, 1 - light * .6), alpha]
        : street ? [hue, saturation * .28, edge ? .11 : .22 + (1 - light) * .22, alpha] : [hue, saturation * .42, .115 + (1 - light) * .62, alpha])]))
    // Patterns are pictures drawn for a light ground: barely there, they still tell a square from a street.
    if ('fill-pattern' in paint) paint['fill-opacity'] = .1
    return { ...layer, paint } as typeof layer
  }) }
}
