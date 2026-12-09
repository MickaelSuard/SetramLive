import type { Map as GLMap } from 'maplibre-gl'

export const VEHICLE_PICTOGRAMS = 'setram-vehicle-pictograms'
export const VEHICLE_MODELS = 'setram-vehicle-models'
export const VEHICLE_DIRECTIONS = 'setram-vehicle-directions'

const busShape = 'M5 5H43Q46 5 46 8V20Q46 23 43 23H5Q2 23 2 20V8Q2 5 5 5Z'
const tramShape = 'M8 6H14L16 8L18 6H30L32 8L34 6H39Q45 6 49 14Q45 22 39 22H34L32 20L30 22H18L16 20L14 22H8Q2 22 -2 14Q2 6 8 6Z'
const artwork = {
  bus: [
    ['#702e20', busShape],
    ['#252a2c', 'M9 4H15V8H9ZM34 4H40V8H34ZM9 20H15V24H9ZM34 20H40V24H34Z'],
    ['#e36b32', 'M5 6H43Q45 6 45 8V20Q45 22 43 22H5Q3 22 3 20V8Q3 6 5 6Z'],
    ['#25373f', 'M6 7H41L44 9V19L41 21H6Z'],
    ['#f6dfbd', 'M6 10H36V18H6Z'],
    ['#c5ad8b', 'M8 11H17V16H8ZM21 12H33V16H21Z'],
    ['#f2dfbe', 'M9 12H16V13H9ZM9 14H16V15H9ZM22 13H32V14H22Z'],
    ['#77a4b0', 'M7 8H11V9H7ZM13 8H17V9H13ZM19 8H23V9H19ZM25 8H29V9H25ZM31 8H37V9H31ZM7 19H11V20H7ZM14 18H19V21H14ZM21 19H24V20H21ZM26 18H31V21H26ZM35 18H40V21H35Z'],
    ['#a4c6cc', 'M38 10H42V18H38Z'],
    ['#705322', 'M42 10H44V18H42Z'],
    ['#ffcc6d', 'M43 11H44V17H43Z'],
    ['#fff8df', 'M43 7H45V9H43ZM43 19H45V21H43Z'],
  ],
  tram: [
    ['#2d3034', tramShape],
    ['#b9482b', 'M8 6H14V22H8Q2 22 -2 14Q2 6 8 6ZM18 6H30V22H18ZM34 6H39Q45 6 49 14Q45 22 39 22H34Z'],
    ['#21363b', 'M7 8H14V20H7Q3 19 1 14Q3 9 7 8ZM18 8H30V20H18ZM34 8H39Q43 8 47 14Q43 20 39 20H34Z'],
    ['#e87643', 'M8 10H14V18H8Q6 18 5 14Q6 10 8 10ZM18 10H30V18H18ZM34 10H39Q41 10 42 14Q41 18 39 18H34Z'],
    ['#f6a071', 'M9 10H14V11H8ZM18 10H30V11H18ZM34 10H38L40 11H34Z'],
    ['#6c6862', 'M15 10H16V18H15ZM17 10H18V18H17ZM31 10H32V18H31ZM33 10H34V18H33Z'],
    ['#a9d0d0', 'M43 10Q45 11 47 14Q45 17 43 18L44 14Z'],
    ['#763926', 'M24 10L29 14L24 18L19 14ZM24 12L22 14L24 16L26 14Z'],
    ['#fff8df', 'M45 8L47 10L44 10ZM44 18L47 18L45 20Z'],
  ],
} as const

const arrow = 'M51 12H57V8L66 14L57 20V16H51Z'
const arrow3D = 'M43 11H51V7L61 14L51 21V17H43Z'
const spriteWidth = 88
const boardingDoor = [['#172127', 'M20 17H28V23H20Z'], ['#ffcc6d', 'M20 21H28V23H20Z']] as const

export function vehiclePictogramSvg(kind: keyof typeof artwork, hasHeading: boolean, boarding = false) {
  const paths = [...artwork[kind], ...(boarding ? boardingDoor : [])].map(([color, d]) => `<path fill="${color}" d="${d}"/>`).join('')
  return `<svg viewBox="-20 0 ${spriteWidth} 28" width="77" height="25" aria-hidden="true">${paths}${hasHeading ? `<path fill="#132922" d="${arrow}"/>` : ''}</svg>`
}

export function addVehiclePictograms(map: GLMap) {
  for (const kind of ['bus', 'tram'] as const) {
    const canvas = document.createElement('canvas')
    canvas.width = spriteWidth * 2
    canvas.height = 56
    const pen = canvas.getContext('2d')
    if (!pen) continue
    pen.scale(2, 2)
    pen.translate(20, 0)
    pen.lineJoin = 'round'
    pen.shadowColor = '#10251e65'
    pen.shadowBlur = 4
    pen.shadowOffsetY = 2
    for (const [color, path] of artwork[kind]) {
      pen.fillStyle = color
      pen.fill(new Path2D(path))
      pen.shadowColor = 'transparent'
    }
    map.addImage(`vehicle-${kind}-unknown`, pen.getImageData(0, 0, canvas.width, canvas.height), { pixelRatio: 2 })
    const pointer = new Path2D(arrow)
    pen.fillStyle = '#132922'
    pen.fill(pointer)

    map.addImage(`vehicle-${kind}`, pen.getImageData(0, 0, canvas.width, canvas.height), { pixelRatio: 2 })
    for (const [color, path] of boardingDoor) {
      pen.fillStyle = color
      pen.fill(new Path2D(path))
    }
    map.addImage(`vehicle-${kind}-boarding`, pen.getImageData(0, 0, canvas.width, canvas.height), { pixelRatio: 2 })
    pen.clearRect(50, 0, spriteWidth - 70, 28)
    map.addImage(`vehicle-${kind}-boarding-unknown`, pen.getImageData(0, 0, canvas.width, canvas.height), { pixelRatio: 2 })
    if (kind === 'bus') {
      pen.clearRect(-20, 0, spriteWidth, 28)
      pen.save()
      pen.translate(5, 0) // Keep the 3D arrow anchored as before on the wider sprite.
      const direction = new Path2D(arrow3D)
      pen.fillStyle = '#132922'
      pen.strokeStyle = '#fff'
      pen.lineWidth = 1.7
      pen.fill(direction)
      pen.stroke(direction)
      pen.restore()
      map.addImage('vehicle-direction', pen.getImageData(0, 0, canvas.width, canvas.height), { pixelRatio: 2 })
    }
  }
}