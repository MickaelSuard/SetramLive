import type { Map as GLMap } from 'maplibre-gl'
import { mix, UNASSIGNED_COLOR } from '../utils/color.ts'

export const VEHICLE_PICTOGRAMS = 'setram-vehicle-pictograms'
export const VEHICLE_MODELS = 'setram-vehicle-models'

const busShape = 'M5 4H39.5Q44.2 4 46.5 8L48 11V17L46.5 20Q44.2 24 39.5 24H5Q1 24 1 20V8Q1 4 5 4Z'
const tramShape = 'M8 6H14L16 8L18 6H30L32 8L34 6H39Q45 6 49 14Q45 22 39 22H34L32 20L30 22H18L16 20L14 22H8Q2 22 -2 14Q2 6 8 6Z'
// 'side', 'edge', 'roof', 'light' and 'dark' are shades of the line colour.
const artwork = {
  bus: [
    // Both sides use the same silhouette so rotating the sprite never puts its wheels on top.
    ['#20282e', 'M9 1.3H13Q15 1.3 15 3V6H7V3Q7 1.3 9 1.3ZM35 1.3H39Q41 1.3 41 3V6H33V3Q33 1.3 35 1.3ZM9 26.7H13Q15 26.7 15 25V22H7V25Q7 26.7 9 26.7ZM35 26.7H39Q41 26.7 41 25V22H33V25Q33 26.7 35 26.7Z'],
    ['#27323a', busShape],
    ['side', 'M5 5.5H39.5Q43.2 5.5 45.1 8.7L46.5 11.3V16.7L45.1 19.3Q43.2 22.5 39.5 22.5H5Q2.5 22.5 2.5 20V8Q2.5 5.5 5 5.5Z'],
    ['#193437', 'M6 7.3H39.2Q42.9 7.3 44.4 10.8Q45.4 14 44.4 17.2Q42.9 20.7 39.2 20.7H6Q4.4 20.7 4.4 19.1V8.9Q4.4 7.3 6 7.3Z'],
    ['edge', 'M7.5 8.8H35.6Q38.5 8.8 38.5 11.7V16.3Q38.5 19.2 35.6 19.2H7.5Q5.9 19.2 5.9 17.6V10.4Q5.9 8.8 7.5 8.8Z'],
    ['roof', 'M8 9.9H35.4Q37.2 9.9 37.2 11.7V16.3Q37.2 18.1 35.4 18.1H8Q7 18.1 7 17.1V10.9Q7 9.9 8 9.9Z'],
    ['light', 'M17.5 11.8H27.5Q28.5 11.8 28.5 12.8V15.2Q28.5 16.2 27.5 16.2H17.5Q16.5 16.2 16.5 15.2V12.8Q16.5 11.8 17.5 11.8Z'],
    ['#708e91', 'M40.2 10.2Q42 10.7 42.8 12.4Q43.3 14 42.8 15.6Q42 17.3 40.2 17.8Q41.3 14 40.2 10.2Z'],
    ['#f5f1d8', 'M43.2 7.8L44.9 10.1L43.8 10.8L42.2 8.5ZM43.2 20.2L44.9 17.9L43.8 17.2L42.2 19.5Z'],
    ['#fb806a', 'M2.8 8.5H4.4V10.8H2.8ZM2.8 19.5H4.4V17.2H2.8Z'],
  ],
  tram: [
    ['#2d3034', tramShape],
    ['side', 'M8 6H14V22H8Q2 22 -2 14Q2 6 8 6ZM18 6H30V22H18ZM34 6H39Q45 6 49 14Q45 22 39 22H34Z'],
    ['#21363b', 'M7 8H14V20H7Q3 19 1 14Q3 9 7 8ZM18 8H30V20H18ZM34 8H39Q43 8 47 14Q43 20 39 20H34Z'],
    ['roof', 'M8 10H14V18H8Q6 18 5 14Q6 10 8 10ZM18 10H30V18H18ZM34 10H39Q41 10 42 14Q41 18 39 18H34Z'],
    ['light', 'M9 10H14V11H8ZM18 10H30V11H18ZM34 10H38L40 11H34Z'],
    ['#6c6862', 'M15 10H16V18H15ZM17 10H18V18H17ZM31 10H32V18H31ZM33 10H34V18H33Z'],
    ['#a9d0d0', 'M43 10Q45 11 47 14Q45 17 43 18L44 14Z'],
    ['dark', 'M24 10L29 14L24 18L19 14ZM24 12L22 14L24 16L26 14Z'],
    ['#fff8df', 'M45 8L47 10L44 10ZM44 18L47 18L45 20Z'],
  ],
} as const

type Kind = keyof typeof artwork

function livery(kind: Kind, color: string) {
  const shades: Record<string, string> = { side: mix(color, '#ffffff', .22), edge: mix(color, '#000000', .2), roof: color,
    light: mix(color, '#ffffff', .45), dark: mix(color, '#000000', .5) }
  return artwork[kind].map(([paint, path]) => [shades[paint] ?? paint, path] as const)
}

const arrow = 'M51 12H57V8L66 14L57 20V16H51Z'

const spriteWidth = 88
const boardingDoor = [['#172127', 'M20 17H28V23H20Z'], ['#ffcc6d', 'M20 21H28V23H20Z']] as const

export function vehiclePictogramSvg(kind: Kind, hasHeading: boolean, boarding = false, color = UNASSIGNED_COLOR) {
  const paths = [...livery(kind, color), ...(boarding ? boardingDoor : [])].map(([paint, d]) => `<path fill="${paint}" d="${d}"/>`).join('')
  return `<svg viewBox="-20 0 ${spriteWidth} 28" width="77" height="25" aria-hidden="true">${paths}${hasHeading ? `<path fill="#132922" d="${arrow}"/>` : ''}</svg>`
}

/** Returns the icon name for a vehicle, drawing its sprite the first time a line colour is seen. */
export function vehiclePictogram(map: GLMap, kind: Kind, color = UNASSIGNED_COLOR, hasHeading: boolean, boarding: boolean) {
  const name = `vehicle-${kind}-${color}${boarding ? '-boarding' : ''}${hasHeading ? '' : '-unknown'}`
  if (map.hasImage(name)) return name
  const canvas = document.createElement('canvas')
  canvas.width = spriteWidth * 2
  canvas.height = 56
  const pen = canvas.getContext('2d')
  if (!pen) return name
  pen.scale(2, 2)
  pen.translate(20, 0)
  pen.shadowColor = '#10251e65'
  pen.shadowBlur = 4
  pen.shadowOffsetY = 2
  for (const [paint, path] of [...livery(kind, color), ...(boarding ? boardingDoor : []), ...(hasHeading ? [['#132922', arrow] as const] : [])]) {
    pen.fillStyle = paint
    pen.fill(new Path2D(path))
    pen.shadowColor = 'transparent'
  }
  map.addImage(name, pen.getImageData(0, 0, canvas.width, canvas.height), { pixelRatio: 2 })
  return name
}
