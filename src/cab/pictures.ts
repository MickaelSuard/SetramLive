import type { Route } from '../types/transit'

const FONT = '"Avenir Next", Avenir, "Segoe UI", Roboto, system-ui, sans-serif'
function board(width: number, height: number) {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  return { canvas, ink: canvas.getContext('2d')! }
}
function rounded(ink: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) { ink.beginPath(); ink.roundRect(x, y, w, h, r); ink.fill() }

/** Name of a stop and the lines that call there. The next stop stands out. */
export function stopPicture(name: string, routes: Route[], chosen: boolean) {
  const { canvas, ink } = board(640, 200)
  ink.font = `700 50px ${FONT}`
  const shown = routes.slice(0, 7), width = Math.min(620, Math.max(ink.measureText(name).width + 56, shown.length * 78 + 48, 220)), left = (640 - width) / 2
  ink.fillStyle = chosen ? '#f6b92b' : '#12271f'
  rounded(ink, left, 6, width, 168, 24)
  ink.beginPath(); ink.moveTo(298, 172); ink.lineTo(342, 172); ink.lineTo(320, 198); ink.fill()
  ink.fillStyle = chosen ? '#1b1607' : '#ffffff'
  ink.textAlign = 'center'
  ink.fillText(name, 320, 74, width - 40)
  ink.font = `750 34px ${FONT}`
  shown.forEach((route, k) => {
    const x = 320 + (k - (shown.length - 1) / 2) * 78
    ink.fillStyle = route.color
    rounded(ink, x - 35, 102, 70, 50, 10)
    ink.fillStyle = route.textColor
    ink.fillText(route.shortName, x, 139, 62)
  })
  return canvas
}

export type Dash = { speed: number; next?: string; destination?: string; line?: string; late?: number; time: string; tram: boolean }

export function speedPicture({ speed, tram }: Dash) {
  const { canvas, ink } = board(384, 224), middle = 192, foot = 176, radius = 142, top = tram ? 80 : 100
  ink.fillStyle = '#0a0e10'
  ink.fillRect(0, 0, 384, 224)
  const angle = (v: number) => Math.PI * (1.08 + .84 * Math.min(1, v / top))
  ink.lineCap = 'round'
  for (const [to, colour, width] of [[top, '#25333a', 16], [Math.max(.5, speed), tram ? '#6fd0b4' : '#74b7ec', 16]] as const) {
    ink.strokeStyle = colour; ink.lineWidth = width; ink.beginPath(); ink.arc(middle, foot, radius, angle(0), angle(to)); ink.stroke()
  }
  ink.fillStyle = '#9fb0b6'; ink.font = `600 19px ${FONT}`; ink.textAlign = 'center'
  for (let v = 0; v <= top; v += 20) ink.fillText(String(v), middle + Math.cos(angle(v)) * (radius - 32), foot + Math.sin(angle(v)) * (radius - 32) + 7)
  ink.fillStyle = '#ffffff'; ink.font = `750 88px ${FONT}`; ink.fillText(String(Math.round(speed)), middle, foot + 12)
  ink.fillStyle = '#9fb0b6'; ink.font = `600 22px ${FONT}`; ink.fillText('km/h', middle, foot + 40)
  return canvas
}

export function servicePicture({ next, destination, line, late, time }: Dash) {
  const { canvas, ink } = board(384, 224)
  ink.fillStyle = '#0a0e10'
  ink.fillRect(0, 0, 384, 224)
  ink.textAlign = 'left'; ink.fillStyle = '#9fb0b6'; ink.font = `600 26px ${FONT}`
  ink.fillText(line ? `Ligne ${line}` : '', 22, 42)
  ink.textAlign = 'right'; ink.fillStyle = '#ffffff'; ink.font = `700 30px ${FONT}`
  ink.fillText(time, 362, 43)
  ink.textAlign = 'left'; ink.fillStyle = '#9fb0b6'; ink.font = `600 22px ${FONT}`
  ink.fillText(next ? 'Prochain arrêt' : 'Direction', 22, 98)
  ink.fillStyle = '#ffd77a'; ink.font = `700 38px ${FONT}`
  ink.fillText(next ?? destination ?? '', 22, 140, 340)
  if (late !== undefined) {
    ink.fillStyle = late >= 2 ? '#ff9d5c' : late <= -1 ? '#b9a2ff' : '#6fd0b4'
    ink.font = `700 28px ${FONT}`
    ink.fillText(late >= 2 ? `+${late} min` : late <= -1 ? `−${-late} min` : 'À l’heure', 22, 196)
  }
  return canvas
}

/** A soft round light. `tint`: its red, green and blue. */
export function glowPicture(tint: string) {
  const { canvas, ink } = board(64, 64), light = ink.createRadialGradient(32, 32, 0, 32, 32, 32)
  for (const [at, strength] of [[0, 1], [.12, .8], [.3, .26], [.6, .07], [1, 0]]) light.addColorStop(at, `rgba(${tint},${strength})`)
  ink.fillStyle = light
  ink.fillRect(0, 0, 64, 64)
  return canvas
}
