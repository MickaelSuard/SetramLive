import type { Map as GLMap } from 'maplibre-gl'

export const VEHICLE_PICTOGRAMS = 'setram-vehicle-pictograms'
export const VEHICLE_MODELS = 'setram-vehicle-models'

// Draw at double resolution so the silhouettes stay sharp on high-DPI screens.
export function addVehiclePictograms(map: GLMap) {
  for (const kind of ['bus', 'tram'] as const) {
    const tram = kind === 'tram'
    const canvas = document.createElement('canvas')
    canvas.width = 96
    canvas.height = 56
    const pen = canvas.getContext('2d')
    if (!pen) continue
    pen.scale(2, 2)
    const hull = new Path2D(tram
      ? 'M9 5 H35 Q43 5 45 14 Q43 23 35 23 H9 Q4 23 2 14 Q4 5 9 5 Z'
      : 'M11 5 H35 Q42 5 42 11 V17 Q42 23 35 23 H11 Q6 23 6 18 V10 Q6 5 11 5 Z')
    pen.shadowColor = '#101b2966'
    pen.shadowBlur = 4
    pen.shadowOffsetY = 2
    pen.fillStyle = tram ? '#7443bf' : '#126890'
    pen.fill(hull)
    pen.shadowColor = 'transparent'
    pen.strokeStyle = '#fff'
    pen.lineWidth = 1.8
    pen.stroke(hull)
    pen.fillStyle = '#d7e8f7'
    if (tram) {
      pen.fillRect(8, 8, 8, 12); pen.fillRect(18, 8, 10, 12); pen.fillRect(30, 8, 6, 12)
      pen.fillStyle = '#3e215f'; pen.fillRect(16, 6, 2, 16); pen.fillRect(28, 6, 2, 16)
    } else {
      pen.fillRect(11, 8, 21, 12)
      pen.fillStyle = '#213655'; pen.fillRect(32, 7.5, 6, 13)
      pen.fillRect(10, 3.8, 5, 2.3); pen.fillRect(31, 3.8, 5, 2.3)
      pen.fillRect(10, 21.9, 5, 2.3); pen.fillRect(31, 21.9, 5, 2.3)
    }
    pen.fillStyle = '#fff4bd'
    pen.fillRect(tram ? 40 : 39, 10, 2.5, 2)
    pen.fillRect(tram ? 40 : 39, 16, 2.5, 2)
    map.addImage(`vehicle-${kind}`, pen.getImageData(0, 0, canvas.width, canvas.height), { pixelRatio: 2 })
  }
}
