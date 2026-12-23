import type { Map as GLMap } from 'maplibre-gl'

export const VEHICLE_PICTOGRAMS = 'setram-vehicle-pictograms'
export const VEHICLE_MODELS = 'setram-vehicle-models'


const busShape = 'M4.6 3H38.5Q42.6 3 44.6 6.4L48 13.2V19.6Q48 23.2 44.5 23.2H5.4Q1 23.2 1 19V7Q1 3 4.6 3Z'
const tramShape = 'M8 6H14L16 8L18 6H30L32 8L34 6H39Q45 6 49 14Q45 22 39 22H34L32 20L30 22H18L16 20L14 22H8Q2 22 -2 14Q2 6 8 6Z'
const artwork = {
  bus: [
    ['#27323a', busShape],
    ['#dc5727', 'M4.6 4.5H38.5Q41.7 4.5 43.2 7.2L46.5 13.5V19.6Q46.5 21.7 44.5 21.7H5.4Q2.5 21.7 2.5 19V7Q2.5 4.5 4.6 4.5Z'],
    ['#ac452b', 'M3 17.8H46.5V19.6Q46.5 21.7 44.5 21.7H5.4Q3 21.7 3 19.2Z'],
    ['#193437', 'M5.2 10H38.4L42 11.2L45.9 13.4V16.8H5.2Q4.2 16.8 4.2 15.8V11Q4.2 10 5.2 10Z'],
    ['#708e91', 'M6 12.2H10.7V15H6ZM12.3 12.2H17.2V15H12.3ZM18.8 12.2H23.7V15H18.8ZM25.3 12.2H30.2V15H25.3ZM31.8 12.2H36.7V15H31.8ZM40 11.7L44.7 13.8V15.5H40.7Z'],
    ['#f5eadd', 'M5.4 4.7H38.5Q40.6 4.7 41.7 6.2L43.1 9.8L39 11.4H5.2Q3.1 11.4 3.1 9.6V6.8Q3.1 4.7 5.4 4.7Z'],
    ['#d3c6b7', 'M15.5 6.1H27.2Q28.1 6.1 28.1 7V8.6Q28.1 9.5 27.2 9.5H15.5Q14.6 9.5 14.6 8.6V7Q14.6 6.1 15.5 6.1Z'],
    ['#e7f2eb', 'M44.7 17.5H46.5V19H44.7ZM43.8 20.3H45.5L44.7 21.1H43.8Z'],
    ['#20282e', 'M7 21.8A4 4 0 1 1 15 21.8A4 4 0 1 1 7 21.8ZM33 21.8A4 4 0 1 1 41 21.8A4 4 0 1 1 33 21.8Z'],
    ['#bbc4c5', 'M9.35 21.8A1.65 1.65 0 1 1 12.65 21.8A1.65 1.65 0 1 1 9.35 21.8ZM35.35 21.8A1.65 1.65 0 1 1 38.65 21.8A1.65 1.65 0 1 1 35.35 21.8Z'],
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

  }
}