import type { Map as GLMap } from 'maplibre-gl'
import { inkOn, mix, UNASSIGNED_COLOR } from '../utils/color.ts'

export const VEHICLE_PICTOGRAMS = 'setram-vehicle-pictograms'
export const VEHICLE_BEAKS = 'setram-vehicle-beaks'
export const VEHICLE_MODELS = 'setram-vehicle-models'

type Kind = 'bus' | 'tram'
type Layer = readonly [paint: string, path: string]

const GLASS = '#1b2f36', SHINE = '#7fa3a9', RUBBER = '#14181a', LAMP = '#fff2bf', INDICATOR = '#ff9f1a'

/** Rectangle with its corner radii: top left, top right, bottom right, bottom left. */
function rect(x: number, y: number, w: number, h: number, a: number, b = a, c = b, d = a) {
  return `M${x + a} ${y}H${x + w - b}Q${x + w} ${y} ${x + w} ${y + b}V${y + h - c}Q${x + w} ${y + h} ${x + w - c} ${y + h}H${x + d}Q${x} ${y + h} ${x} ${y + h - d}V${y + a}Q${x} ${y} ${x + a} ${y}Z`
}
const lamp = (x: number, y: number, rx: number, ry: number) => `M${x - rx} ${y}A${rx} ${ry} 0 1 1 ${x + rx} ${y}A${rx} ${ry} 0 1 1 ${x - rx} ${y}Z`

/**
 * Vehicles seen from the front, always upright: they stay recognisable whichever way they or the map turn.
 * A separate beak tells the direction. Their indicators light up at a stop.
 */
function face(kind: Kind, color: string, boarding: boolean): Layer[] {
  const outline = mix(color, '#000000', .42), lights = boarding ? INDICATOR : LAMP, glow = boarding ? 1.35 : 1
  return kind === 'tram' ? [
    ['#23282b', 'M-5.5 -20.2H5.5V-18.9H.9L-1.9 -16.8L1.2 -14L.2 -13L-4 -16.8L-1.1 -18.9H-5.5Z'],
    [outline, rect(-11.6, -14.6, 23.2, 29, 9, 9, 6, 6)],
    [color, rect(-10.5, -13.5, 21, 26.8, 8, 8, 5, 5)],
    [GLASS, rect(-8.4, -.6, 16.8, 7.4, 1.4, 1.4, 4, 4)],
    [SHINE, 'M-7 4L-3.8 .2H-.8L-4.4 5Z'],
    [lights, lamp(-6.4, 9.8, 2 * glow, 1.2 * glow) + lamp(6.4, 9.8, 2 * glow, 1.2 * glow)],
  ] : [
    [RUBBER, rect(-10.6, 9, 5, 6.6, 1.4) + rect(5.6, 9, 5, 6.6, 1.4)],
    [outline, rect(-13.4, -14.6, 26.8, 27.4, 5.5, 5.5, 3.6, 3.6)],
    [color, rect(-12.3, -13.5, 24.6, 25.2, 4.6, 4.6, 2.8, 2.8)],
    [RUBBER, rect(-16.2, -5.6, 2.3, 6.6, 1.1) + rect(13.9, -5.6, 2.3, 6.6, 1.1)],
    [GLASS, rect(-10.4, -.6, 20.8, 6.6, 1.8)],
    [SHINE, 'M-9 4.6L-5.8 .2H-2.8L-6.4 4.6Z'],
    [lights, lamp(-8.8, 8.7, 1.8 * glow, 1.6 * glow) + lamp(8.8, 8.7, 1.8 * glow, 1.6 * glow)],
    [mix(color, '#000000', .35), rect(-4, 8, 8, 1.5, .7)],
  ]
}

const beak = 'M18.6 -9.4L31.5 -1Q32.6 0 31.5 1L18.6 9.4A21 21 0 0 0 18.6 -9.4Z'
const beakColor = (color: string) => mix(color, '#000000', .3)
const LINE_Y = -6.4
const LINE_WIDTH = { bus: 21, tram: 16.5 }
const LINE_FONT = '"Avenir Next", Avenir, "Segoe UI", Roboto, system-ui, sans-serif'
const lineSize = (line: string) => line.length > 3 ? 6.6 : line.length > 2 ? 8.6 : 11.4

/** The same artwork for the fallback map; `bearing` turns the beak only. */
export function vehiclePictogramSvg(kind: Kind, bearing?: number, boarding = false, color = UNASSIGNED_COLOR, line = '') {
  const paths = face(kind, color, boarding).map(([paint, d]) => `<path fill="${paint}" d="${d}"/>`).join('')
  const text = line.replace(/[&<>"]/g, (character) => `&#${character.charCodeAt(0)};`)
  return `<svg viewBox="-22 -22 44 44" width="50" height="50" overflow="visible" aria-hidden="true">${bearing === undefined ? '' : `<path fill="${beakColor(color)}" d="${beak}" transform="rotate(${bearing - 90})"/>`}${paths}`
    + `<text y="${LINE_Y}" fill="${inkOn(color)}" font-size="${lineSize(line)}" font-weight="800" text-anchor="middle" dominant-baseline="central">${text}</text></svg>`
}

// The map copies every icon in use each time vehicles move: keep them small and cropped to the artwork.
const PIXEL_RATIO = 2.5
/** Middle of the beak's sprite, ahead of the vehicle. */
export const BEAK_OFFSET = 25.6

function sprite(map: GLMap, name: string, width: number, height: number, draw: (pen: CanvasRenderingContext2D) => void) {
  if (map.hasImage(name)) return name
  const canvas = document.createElement('canvas')
  canvas.width = width * PIXEL_RATIO
  canvas.height = height * PIXEL_RATIO
  const pen = canvas.getContext('2d')
  if (!pen) return name
  pen.scale(PIXEL_RATIO, PIXEL_RATIO)
  pen.translate(width / 2, height / 2)
  draw(pen)
  map.addImage(name, pen.getImageData(0, 0, canvas.width, canvas.height), { pixelRatio: PIXEL_RATIO })
  return name
}

/** Returns the icon name for a vehicle, drawing its sprite the first time a line is seen. */
export function vehiclePictogram(map: GLMap, kind: Kind, color = UNASSIGNED_COLOR, line = '', boarding = false) {
  return sprite(map, `vehicle-${kind}-${color}-${line}${boarding ? '-boarding' : ''}`, 38, 44, (pen) => {
    pen.shadowColor = '#10251e80'
    pen.shadowBlur = 5 * PIXEL_RATIO / 2
    pen.shadowOffsetY = 2 * PIXEL_RATIO / 2
    for (const [paint, path] of face(kind, color, boarding)) {
      // Only the silhouette casts a shadow on the map.
      if (paint === color) pen.shadowColor = 'transparent'
      pen.fillStyle = paint
      pen.fill(new Path2D(path))
    }
    pen.fillStyle = inkOn(color)
    pen.font = `800 ${lineSize(line)}px ${LINE_FONT}`
    pen.textAlign = 'center'
    pen.textBaseline = 'middle'
    pen.fillText(line, 0, LINE_Y, LINE_WIDTH[kind])
  })
}

export function vehicleBeak(map: GLMap, color = UNASSIGNED_COLOR) {
  return sprite(map, `vehicle-beak-${color}`, 16, 20, (pen) => {
    pen.translate(-BEAK_OFFSET, 0)
    pen.fillStyle = beakColor(color)
    pen.fill(new Path2D(beak))
  })
}
