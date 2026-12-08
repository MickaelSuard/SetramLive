import type { Map as GLMap } from 'maplibre-gl'

export const VEHICLE_PICTOGRAMS = 'setram-vehicle-pictograms'
export const VEHICLE_MODELS = 'setram-vehicle-models'
export const VEHICLE_DIRECTIONS = 'setram-vehicle-directions'

const busShape = 'M13 8H34Q41 8 41 13V15Q41 20 34 20H13Q9 20 9 16V12Q9 8 13 8Z'
const tramShape = 'M9 8H38Q43 8 47 14Q43 20 38 20H9Q4 20 1 14Q4 8 9 8Z'
const artwork = {
  bus: [
    ['#176151', busShape],
    ['#143c36', 'M13 7H17V9H13ZM31 7H35V9H31ZM13 19H17V21H13ZM31 19H35V21H31Z'],
    ['#c5eadd', 'M15 10H29V18H15Z'],
    ['#b2d8d0', 'M34 10Q38 10 39 13V15Q38 18 34 18Z'],

  ],
  tram: [
    ['#a44031', tramShape],
    ['#312c31', 'M15 8H17V20H15ZM31 8H33V20H31Z'],
    ['#ffe2d5', 'M7 10H13V18H7ZM19 10H29V18H19ZM35 10H39L43 14L39 18H35Z'],
    ['#643f39', 'M23 10L27 14L23 18L19 14ZM23 12L21 14L23 16L25 14Z'],

  ],
} as const

const arrow = 'M43 11H51V7L61 14L51 21V17H43Z'

export function vehiclePictogramSvg(kind: keyof typeof artwork, hasHeading: boolean) {
  const paths = artwork[kind].map(([color, d]) => `<path fill="${color}" d="${d}"/>`).join('')
  return `<svg viewBox="-15 0 78 28" width="69" height="25" aria-hidden="true"><path fill="none" stroke="white" stroke-width="3" stroke-linejoin="round" d="${artwork[kind][0][1]}"/>${paths}${hasHeading ? `<path fill="#132922" stroke="white" stroke-width="1.7" stroke-linejoin="round" d="${arrow}"/>` : ''}</svg>`
}

export function addVehiclePictograms(map: GLMap) {
  for (const kind of ['bus', 'tram'] as const) {
    const canvas = document.createElement('canvas')
    canvas.width = 156
    canvas.height = 56
    const pen = canvas.getContext('2d')
    if (!pen) continue
    pen.scale(2, 2)
    pen.translate(15, 0)
    pen.strokeStyle = '#fff'
    pen.lineWidth = 3
    pen.lineJoin = 'round'
    pen.shadowColor = '#10251e50'
    pen.shadowBlur = 3
    pen.shadowOffsetY = 2
    pen.stroke(new Path2D(artwork[kind][0][1]))
    pen.shadowColor = 'transparent'
    for (const [color, path] of artwork[kind]) {
      pen.fillStyle = color
      pen.fill(new Path2D(path))
    }
    map.addImage(`vehicle-${kind}-unknown`, pen.getImageData(0, 0, canvas.width, canvas.height), { pixelRatio: 2 })
    const pointer = new Path2D(arrow)
    pen.fillStyle = '#132922'
    pen.fill(pointer)
    pen.lineWidth = 1.7
    pen.stroke(pointer)
    map.addImage(`vehicle-${kind}`, pen.getImageData(0, 0, canvas.width, canvas.height), { pixelRatio: 2 })
    if (kind === 'bus') {
      pen.clearRect(-15, 0, 78, 28)
      pen.fill(pointer)
      pen.stroke(pointer)
      map.addImage('vehicle-direction', pen.getImageData(0, 0, canvas.width, canvas.height), { pixelRatio: 2 })
    }
  }
}