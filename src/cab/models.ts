import earcut from 'earcut'
import { slab } from '../utils/streets.ts'
import type { vehicleSolids } from '../utils/vehicleModels'

export type Spot = [number, number, number]
export type Mesh = { data: Uint8Array; count: number }
export const PAINT_STRIDE = 20

/** Collects flat-coloured shapes. Layout: position (3 floats), normal (4 bytes), colour and gloss (4 bytes). */
export class Paint {
  count = 0
  private bytes = new Uint8Array(1_024 * PAINT_STRIDE)
  private view = new DataView(this.bytes.buffer)
  private base = { x: 0, y: 0, z: 0, s: 0, c: 1, lean: 0 }

  /** Next shapes are placed from here: x to the right, y ahead, z up, facing `heading` (radians from the north). `lean` is what the ground gains per metre to the right. */
  from(x = 0, y = 0, z = 0, heading = 0, lean = 0) { this.base = { x, y, z, s: Math.sin(heading), c: Math.cos(heading), lean }; return this }

  private point([x, y, z]: Spot, [nx, ny, nz]: Spot, colour: number, gloss: number) {
    if ((this.count + 1) * PAINT_STRIDE > this.bytes.length) {
      const larger = new Uint8Array(this.bytes.length * 2)
      larger.set(this.bytes)
      this.bytes = larger
      this.view = new DataView(larger.buffer)
    }
    const { base, view } = this, at = this.count++ * PAINT_STRIDE
    view.setFloat32(at, base.x + x * base.c + y * base.s, true); view.setFloat32(at + 4, base.y - x * base.s + y * base.c, true); view.setFloat32(at + 8, base.z + z + x * base.lean, true)
    view.setInt8(at + 12, Math.round((nx * base.c + ny * base.s) * 127)); view.setInt8(at + 13, Math.round((ny * base.c - nx * base.s) * 127)); view.setInt8(at + 14, Math.round(nz * 127))
    view.setUint32(at + 16, colour << 8 | Math.round(gloss * 255))
  }

  triangle(a: Spot, b: Spot, c: Spot, colour: number, gloss = 0, normals?: [Spot, Spot, Spot]) {
    const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]], n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]], l = Math.hypot(...n)
    if (!l) return
    const flat = n.map((k) => k / l) as Spot;
    [a, b, c].forEach((p, k) => this.point(p, normals?.[k] ?? flat, colour, gloss))
  }
  quad(a: Spot, b: Spot, c: Spot, d: Spot, colour: number, gloss = 0) { this.triangle(a, b, c, colour, gloss); this.triangle(a, c, d, colour, gloss) }

  /** Block between two corners. */
  block(x0: number, x1: number, y0: number, y1: number, z0: number, z1: number, colour: number, gloss = 0) {
    this.extrude([[x0, y0], [x1, y0], [x1, y1], [x0, y1]], z0, z1, colour, gloss)
  }
  /** Upright prism over an outline given anticlockwise. */
  extrude(ring: number[][], z0: number, z1: number, colour: number, gloss = 0, floor = true) {
    ring.forEach(([x, y], k) => { const [u, v] = ring[(k + 1) % ring.length]; this.quad([x, y, z0], [u, v, z0], [u, v, z1], [x, y, z1], colour, gloss) })
    const flat = ring.flat(), index = earcut(flat), at = (k: number, z: number): Spot => [flat[k * 2], flat[k * 2 + 1], z]
    for (let k = 0; k < index.length; k += 3) {
      const [a, b, c] = [index[k], index[k + 1], index[k + 2]], left = (flat[b * 2] - flat[a * 2]) * (flat[c * 2 + 1] - flat[a * 2 + 1]) - (flat[b * 2 + 1] - flat[a * 2 + 1]) * (flat[c * 2] - flat[a * 2]) > 0
      const [p, q] = left ? [b, c] : [c, b]
      this.triangle(at(a, z1), at(p, z1), at(q, z1), colour, gloss)
      if (floor) this.triangle(at(a, z0), at(q, z0), at(p, z0), colour, gloss)
    }
  }
  /** Shape seen from the side (y ahead, z up), stretched from x0 to x1. */
  profile(side: Array<[number, number]>, x0: number, x1: number, colour: number, gloss = 0) {
    side.forEach(([y, z], k) => { const [v, w] = side[(k + 1) % side.length]; this.quad([x0, y, z], [x0, v, w], [x1, v, w], [x1, y, z], colour, gloss) })
    const flat = side.flat(), index = earcut(flat)
    for (const [x, order] of [[x0, [0, 1, 2]], [x1, [0, 2, 1]]] as Array<[number, number[]]>) for (let k = 0; k < index.length; k += 3) {
      const [a, b, c] = order.map((o): Spot => [x, flat[index[k + o] * 2], flat[index[k + o] * 2 + 1]])
      this.triangle(a, b, c, colour, gloss)
    }
  }
  tube(a: Spot, b: Spot, from: number, to: number, colour: number, sides = 8, gloss = 0) {
    const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], l = Math.hypot(...d) || 1, w = d.map((v) => v / l), h = Math.abs(w[2]) > .9 ? [1, 0, 0] : [0, 0, 1]
    let u = [w[1] * h[2] - w[2] * h[1], w[2] * h[0] - w[0] * h[2], w[0] * h[1] - w[1] * h[0]]
    const m = Math.hypot(...u)
    u = u.map((v) => v / m)
    const v = [w[1] * u[2] - w[2] * u[1], w[2] * u[0] - w[0] * u[2], w[0] * u[1] - w[1] * u[0]]
    const way = (k: number): Spot => { const t = k / sides * 2 * Math.PI, c = Math.cos(t), s = Math.sin(t); return [u[0] * c + v[0] * s, u[1] * c + v[1] * s, u[2] * c + v[2] * s] }
    const at = (p: Spot, n: Spot, r: number): Spot => [p[0] + n[0] * r, p[1] + n[1] * r, p[2] + n[2] * r]
    for (let k = 0; k < sides; k++) {
      const m0 = way(k), m1 = way(k + 1)
      this.triangle(at(a, m0, from), at(a, m1, from), at(b, m1, to), colour, gloss, [m0, m1, m1])
      this.triangle(at(a, m0, from), at(b, m1, to), at(b, m0, to), colour, gloss, [m0, m1, m0])
      if (to > .01) this.triangle(b, at(b, m0, to), at(b, m1, to), colour, gloss)
      if (from > .01) this.triangle(a, at(a, m1, from), at(a, m0, from), colour, gloss)
    }
  }
  ball([x, y, z]: Spot, [rx, ry, rz]: Spot, colour: number, gloss = 0, detail = 8, shade?: (up: number) => number) {
    const rows = Math.max(3, Math.round(detail * .6)), way = (i: number, k: number): Spot => { const t = i / rows * Math.PI, p = k / detail * 2 * Math.PI; return [Math.sin(t) * Math.cos(p), Math.sin(t) * Math.sin(p), Math.cos(t)] }
    for (let i = 0; i < rows; i++) for (let k = 0; k < detail; k++) {
      const n = [way(i, k), way(i + 1, k), way(i + 1, k + 1), way(i, k + 1)], p = n.map((q): Spot => [x + q[0] * rx, y + q[1] * ry, z + q[2] * rz]), tint = shade ? shade(n[0][2] / 2 + n[1][2] / 2) : colour
      this.triangle(p[0], p[1], p[2], tint, gloss, [n[0], n[1], n[2]])
      this.triangle(p[0], p[2], p[3], tint, gloss, [n[0], n[2], n[3]])
    }
  }
  mesh(): Mesh { return { data: this.bytes.slice(0, this.count * PAINT_STRIDE), count: this.count } }
}

const mixed = (a: number, b: number, t: number) => [16, 8, 0].reduce((sum, s) => sum | Math.round((a >> s & 255) * (1 - t) + (b >> s & 255) * t) << s, 0)

/** Trees one metre tall; each is stretched to its own height. Foliage is marked by a gloss of 1. */
export function trees(): Record<'broad' | 'conifer' | 'bush' | 'far', Mesh> {
  const broad = new Paint(), far = new Paint(), conifer = new Paint(), bush = new Paint()
  const leaves = (low: number, high: number) => (up: number) => mixed(low, high, up * .5 + .5)
  broad.tube([0, 0, 0], [.012, .006, .40], .026, .016, 0x5f5145, 6)
  broad.tube([.01, 0, .26], [.15, .06, .52], .013, .006, 0x5f5145, 5)
  broad.tube([.01, 0, .24], [-.13, -.07, .50], .013, .006, 0x5f5145, 5)
  // Many uneven lobes, wider in the middle, as measured crowns are.
  const lobe = (paint: Paint, [x, y, z, r]: number[], detail: number) => paint.ball([x, y, z], [r, r, r * .86], 0, 1, detail, leaves(z > .6 ? 0x3d4f25 : 0x2f3f1d, z > .6 ? 0x8a9f55 : 0x6f8746))
  for (const at of [[0, 0, .60, .19], [.17, .06, .50, .13], [-.16, -.08, .52, .14], [-.05, .18, .48, .13], [.06, -.18, .53, .13], [.15, -.11, .67, .12], [-.17, .07, .68, .12], [.08, .15, .73, .12], [-.08, -.14, .76, .12], [.03, .02, .86, .12], [.12, .01, .38, .09], [-.09, .08, .36, .09]]) lobe(broad, at, 8)
  far.tube([0, 0, 0], [0, 0, .42], .024, .014, 0x5f5145, 4)
  for (const at of [[0, 0, .56, .21], [.16, .05, .52, .15], [-.15, -.06, .55, .16], [.02, .16, .63, .15], [-.03, -.15, .70, .14], [.02, .01, .84, .15]]) lobe(far, at, 6)
  conifer.tube([0, 0, 0], [0, 0, .3], .024, .018, 0x5f4c3c, 6)
  for (const [z, r, h] of [[.18, .24, .34], [.38, .19, .30], [.57, .14, .26], [.74, .085, .26]]) conifer.tube([0, 0, z], [0, 0, z + h], r, .004, mixed(0x263a26, 0x4c6a42, z), 9, 1)
  for (const [x, y, z, r] of [[0, 0, .5, .46], [.38, .1, .4, .36], [-.36, -.1, .42, .38], [.05, .3, .38, .32]]) bush.ball([x, y, z], [r, r, r * .95], 0, 1, 7, leaves(0x3a4b24, 0x7b9048))
  return { broad: broad.mesh(), far: far.mesh(), conifer: conifer.mesh(), bush: bush.mesh() }
}

const STEEL = 0x8b9397, DARK = 0x2a3034, GLASS = 0x9fb4bd

/** Pole, and shelter if there is one. The road is ahead. */
export function busStop(paint: Paint, sheltered: boolean, chosen: boolean) {
  const flag = chosen ? 0xf6b92b : 0x145a49
  paint.tube([1.7, .55, 0], [1.7, .55, 2.75], .038, .038, STEEL, 8, .3)
  paint.block(1.66, 1.74, .30, .80, 2.25, 2.72, flag, .15)
  paint.block(1.655, 1.745, .36, .74, 2.33, 2.64, 0xfafaf6)
  paint.block(1.66, 1.74, .36, .74, 1.05, 1.75, 0xf4f4ef)
  if (!sheltered) return
  for (const x of [-1.9, .9]) { paint.tube([x, -.95, 0], [x, -.95, 2.4], .04, .04, DARK, 6, .3); paint.tube([x, .25, 0], [x, .25, 2.4], .035, .035, DARK, 6, .3) }
  paint.block(-2.1, 1.1, -1.1, .55, 2.4, 2.5, DARK, .3)
  paint.block(-1.86, .86, -.99, -.95, .3, 2.2, GLASS, .9)
  paint.block(.88, .92, -.92, -.1, .3, 2.2, GLASS, .9)
  // The advertising case at the end.
  paint.block(-1.96, -1.84, -.98, .28, .2, 2.15, DARK, .2)
  for (const x of [-1.965, -1.835]) paint.block(x, x + .015, -.86, .16, .35, 2.0, 0xe9e4d6, .3)
  for (const x of [-1.968, -1.822]) { paint.block(x, x + .005, -.74, .04, 1.15, 1.85, 0x3f7f93, .3); paint.block(x, x + .005, -.74, -.2, .6, .95, 0xd9694a, .3) }
  paint.block(-1.5, .5, -.85, -.45, .44, .5, 0x9b7b56)
  for (const x of [-1.3, .3]) paint.block(x - .03, x + .03, -.7, -.6, 0, .44, DARK)
}

/** Tram platform, from left to right along the track ahead. */
export function platform(paint: Paint, left: number, right: number, chosen: boolean, deep = 3) {
  const back = 3 - deep
  paint.extrude([[left, -deep], [right, -deep], [right, 0], [left, 0]], 0, .29, 0xbcb8ae)
  paint.block(left, right, -.32, 0, .29, .297, 0xe9e6dc)
  paint.block(left, right, -.72, -.42, .29, .298, 0xf0ead2)
  for (const x of [-8.5, 4.5]) {
    if (x - .6 < left || x + 4.6 > right || deep < 2) continue
    for (const u of [0, 4]) paint.tube([x + u, back - 2.7, .29], [x + u, back - 2.7, 2.85], .05, .05, DARK, 6, .3)
    paint.profile([[-deep, 2.85], [-1.1, 3.02], [-1.1, 3.1], [-deep, 2.94]], x - .4, x + 4.4, DARK, .4)
    paint.block(x, x + 4, back - 2.74, back - 2.7, .55, 2.6, GLASS, .9)
    paint.block(x + .5, x + 3.4, back - 2.55, back - 2.1, .72, .78, 0x9b7b56)
    for (const u of [.8, 3.1]) paint.block(x + u - .03, x + u + .03, back - 2.4, back - 2.3, .29, .72, DARK)
  }
  const post = Math.max(-1.9, .5 - deep)
  for (const x of [left + 1.2, right - 1.2]) { paint.tube([x, post, .29], [x, post, 2.95], .05, .05, STEEL, 8, .3); paint.block(x - .05, x + .05, post - .45, post + .45, 2.35, 2.95, chosen ? 0xf6b92b : 0x145a49, .15) }
  paint.block(-1.5, -.9, back - 2.6, back - 2.2, .29, 1.95, 0x39444a, .4)
}

/** A bridge overhead: slab and parapets along a line. */
export function deck(paint: Paint, line: readonly Spot[], width: number) {
  const half = width / 2 + .6, thick = slab(width), edges = line.map(([x, y, z], k) => {
    const a = line[Math.max(0, k - 1)], b = line[Math.min(line.length - 1, k + 1)], l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, nx = (b[1] - a[1]) / l * half, ny = (a[0] - b[0]) / l * half
    return (side: number, up: number): Spot => [x + nx * side, y + ny * side, z + up]
  })
  for (let k = 1; k < line.length; k++) {
    const [a, b] = [edges[k - 1], edges[k]]
    paint.quad(a(-1, 0), a(1, 0), b(1, 0), b(-1, 0), 0x5a5b5e)
    paint.quad(a(1, -thick), a(-1, -thick), b(-1, -thick), b(1, -thick), 0x9a968d)
    for (const side of [-1, 1]) {
      paint.quad(a(side, -thick), b(side, -thick), b(side, .25), a(side, .25), 0xbdb8ac)
      // Railing: two bars, and a post at each joint.
      for (const up of [.65, 1.05]) paint.tube(a(side, up), b(side, up), .035, .035, 0x6d7478, 4)
      paint.tube(a(side, .2), a(side, 1.05), .035, .035, 0x6d7478, 4)
    }
  }
}
export function lamp(paint: Paint) {
  paint.tube([0, 0, 0], [0, 0, 6.6], .075, .045, 0x5d666a, 7, .25)
  paint.tube([0, 0, 6.5], [0, 1.5, 6.95], .035, .03, 0x5d666a, 6, .25)
  paint.block(-.13, .13, 1.25, 1.95, 6.9, 7.0, 0x4a5256, .3)
}
/** A mast and an arm over each track it holds; `reaches` are metres to its right, or to its left below zero. */
export function wirePole(paint: Paint, reaches: readonly number[]) {
  paint.tube([0, 0, 0], [0, 0, 7.1], .11, .08, 0x4f585c, 8, .25)
  for (const reach of reaches) {
    const tip = reach + Math.sign(reach) * .15
    paint.tube([0, 0, 6.5], [tip, 0, 6.05], .028, .028, 0x4f585c, 5, .2)
    paint.tube([0, 0, 5.75], [tip, 0, 6.0], .02, .02, 0x4f585c, 5, .2)
    paint.tube([reach, 0, 5.75], [reach, 0, 6.05], .02, .02, 0x4f585c, 5)
  }
}

export function vehicleMesh(solids: ReturnType<typeof vehicleSolids>): Mesh {
  const paint = new Paint()
  for (const { ring, base, top, color, part } of solids) {
    const area = ring.reduce((sum, a, k) => { const b = ring[(k + 1) % ring.length]; return sum + a[0] * b[1] - b[0] * a[1] }, 0)
    paint.extrude(area < 0 ? [...ring].reverse() : ring, base, top, Number.parseInt(color.slice(1), 16), part === 'glazing' ? .9 : part === 'body' || part === 'roof' ? .25 : 0, false)
  }
  return paint.mesh()
}

/** A picture in the cab, by three corners: top left, top right, bottom left. */
export type Screen = { corner: Spot; across: Spot; down: Spot }
/** The eyes are at the origin. `wheel` turns around its own middle, tipped towards the driver. */
export type Cab = { body: Mesh; wheel?: { mesh: Mesh; at: Spot; tilt: number }; screens: Screen[]; eye: { height: number; aside: number } }

const facing = (x0: number, x1: number, [y0, z0]: [number, number], [y1, z1]: [number, number]): Screen => ({ corner: [x0, y1, z1], across: [x1 - x0, 0, 0], down: [0, y0 - y1, z0 - z1] })
const between = ([a, b]: [number, number], [c, d]: [number, number], t: number, out = 0): [number, number] => { const l = Math.hypot(c - a, d - b); return [a + (c - a) * t - (d - b) / l * out, b + (d - b) * t + (c - a) / l * out] }

export function tramCab(): Cab {
  const p = new Paint(), shell = 0xc6caca, dash = 0x666e73, soft = 0x3c4347, low: [number, number] = [.66, -.615], high: [number, number] = [.84, -.445]
  // Desk: a ledge under the hands, then the instrument panel, then the shelf to the windscreen.
  p.profile([[.46, -1.45], [.46, -.665], [.50, -.64], low, high, [.92, -.44], [1.42, -.55], [1.42, -1.45]], -.72, .72, dash, .25)
  for (const side of [-1, 1]) {
    p.profile([[.1, -1.45], [.1, -.675], [.16, -.65], [.86, -.615], [1.36, -.565], [1.36, -1.45]], side < 0 ? -1.24 : .72, side < 0 ? -.72 : 1.24, 0x737b80, .2)
    p.block(side * 1.25 - .04, side * 1.25 + .04, -1.2, 1.2, -1.5, -.60, shell, .1)
    p.block(side * 1.24 - .05, side * 1.24 + .05, -1.2, 1.15, .70, .92, shell, .1)
    p.tube([side * 1.2, 1.24, -.5], [side * 1.12, 1.12, .8], .06, .055, soft, 8, .2)
    p.block(side * 1.24 - .045, side * 1.24 + .045, -.36, -.24, -.5, .75, soft, .1)
    p.block(side * 1.24 - .045, side * 1.24 + .045, -1.2, -1.05, -.5, .75, shell, .1)
    // Rear-view screens, where mirrors used to be.
    p.block(side * 1.0 - .1, side * 1.0 + .1, 1.0, 1.05, -.12, .2, soft, .3)
  }
  p.block(-1.25, 1.25, .98, 1.34, .70, .95, shell, .1)
  p.block(-1.18, 1.18, .94, .99, .66, .74, soft, .15)
  p.block(-1.3, 1.3, -1.2, 1.1, .92, .97, 0xcfd2d1, .1)
  p.block(-1.3, 1.3, -1.2, 1.4, -1.5, -1.45, 0x3a3d3f)
  p.block(-1.3, 1.3, -1.25, -1.2, -1.5, .95, shell, .1)
  p.block(-.42, .42, -1.2, -1.17, -1.45, .72, 0x9aa1a3, .1)
  p.block(-.30, .30, -1.17, -1.16, -.3, .55, 0x27343b, .9)
  p.block(-1.2, 1.2, 1.40, 1.44, -.60, -.525, 0x15181a)
  p.tube([.05, 1.42, -.53], [.72, 1.39, -.46], .012, .008, 0x111314, 5)
  // Traction and brake lever under the left hand.
  p.block(-.52, -.36, .50, .68, -.645, -.61, soft, .3)
  p.tube([-.44, .59, -.615], [-.44, .57, -.50], .014, .012, STEEL, 8, .8)
  p.ball([-.44, .57, -.48], [.034, .034, .03], 0x16191b, .6)
  p.tube([.62, .56, -.645], [.62, .56, -.605], .034, .034, 0xc62f27, 10, .5)
  p.block(.56, .68, .50, .62, -.65, -.64, 0xe6c02a)
  const row = [0x3fa35a, 0xe2e5e2, 0xe2e5e2, 0xe0a52c, 0xe2e5e2, 0x3b78b5]
  row.forEach((colour, k) => { for (const line of [0, 1]) p.block(.24 + k * .048, .272 + k * .048, .535 + line * .05, .567 + line * .05, -.642 + line * .005, -.625 + line * .005, line && k % 2 ? 0xcfd3d0 : colour, .4) })
  for (let k = 0; k < 4; k++) p.block(-.28 + k * .05, -.248 + k * .05, .54, .575, -.642, -.625, k ? 0xe2e5e2 : 0x3b78b5, .4)
  // Radio handset on the right-hand desk.
  p.block(.98, 1.05, .42, .66, -.62, -.58, 0x15181a, .4)
  // Both must fit in the width of an upright phone.
  const screens = [[-.232, -.008], [.008, .232]].map(([x0, x1]) => {
    p.quad([x0 - .02, ...between(low, high, .06, .003)], [x1 + .02, ...between(low, high, .06, .003)], [x1 + .02, ...between(low, high, .97, .003)], [x0 - .02, ...between(low, high, .97, .003)], 0x0c0f10, .5)
    return facing(x0, x1, between(low, high, .24, .006), between(low, high, .77, .006))
  })
  return { body: p.mesh(), screens, eye: { height: 2.62, aside: 0 } }
}

export function busCab(): Cab {
  const p = new Paint(), shell = 0xced1cf, dash = 0x60686d, soft = 0x383f43, left = -.62, right = 1.86, low: [number, number] = [.66, -.62], high: [number, number] = [.82, -.435]
  p.profile([[.40, -1.3], [.40, -.74], low, high, [.92, -.425], [1.24, -.51], [1.24, -1.3]], -.58, .44, dash, .25)
  p.profile([[.52, -1.3], [.52, -.78], [.66, -.65], [.80, -.565], [1.24, -.565], [1.24, -1.3]], .44, right, 0x6b7378, .2)
  // Driver's side, then the saloon behind.
  for (const [x, side] of [[left, -1], [right, 1]]) {
    p.tube([x, 1.16, -.6], [x + side * -.03, 1.04, .7], .062, .055, soft, 8, .2)
    p.block(x - .04, x + .04, side < 0 ? -9 : -9, side < 0 ? 1.1 : -.32, -1.3, -.46, shell, .1)
    p.block(x - .05, x + .05, -9, 1.08, .56, .86, shell, .1)
    for (let y = -.42; y > -9; y -= 1.5) p.block(x - .045, x + .045, y - .05, y + .05, -.46, .56, soft, .1)
  }
  p.block(left - .04, left + .04, .52, .57, -.46, .56, soft, .1)
  // Front door: two glazed leaves.
  for (const y of [-.30, .30, .36, .98]) p.block(right - .03, right + .03, y - .025, y + .025, -1.25, .56, soft, .2)
  p.block(right - .03, right + .03, -.30, .98, -1.25, -1.05, soft, .2)
  p.tube([right - .06, .24, -.7], [right - .06, .24, .1], .015, .015, 0xf0b62c, 6, .4)
  p.block(left, right, .92, 1.22, .64, .80, shell, .1)
  p.block(left + .04, right - .04, .88, .93, .60, .68, soft, .15)
  p.block(left, right, -9, 1.1, .80, .86, 0xd5d7d5, .1)
  p.block(left, right, -9, 1.3, -1.32, -1.28, 0x4a4d50)
  p.block(left, right, -9.05, -9, -1.3, .8, shell)
  p.block(-.55, 1.8, 1.22, 1.27, -.60, -.505, 0x15181a)
  p.tube([.30, 1.25, -.51], [1.05, 1.23, -.44], .012, .008, 0x111314, 5)
  // The driver's own door and the ticket machine.
  p.block(.52, .57, -.62, .40, -1.3, -.42, 0x596064, .2)
  p.block(.50, .59, -.64, .42, -.42, -.38, soft, .3)
  p.block(.465, .715, .60, .645, -.50, -.325, soft, .3)
  p.tube([.59, .63, -.62], [.59, .63, -.48], .02, .02, soft, 8, .3)
  p.block(.76, .84, .62, .70, -.60, -.46, 0xf0b62c, .3)
  p.block(.775, .825, .615, .62, -.54, -.48, 0x1a1d1f, .6)
  p.block(-.62, .52, -.98, -.94, -1.3, .50, 0x596064, .2)
  p.block(-.50, .40, -.945, -.935, -.35, .42, 0x9fb4bd, .9)
  for (let y = -1.8; y > -8.4; y -= .86) for (const x of [-.38, 1.60]) {
    p.block(x - .22, x + .22, y - .22, y + .22, -.88, -.78, 0x2f6d66)
    p.block(x - .22, x + .22, y - .28, y - .20, -.80, -.14, 0x2f6d66)
  }
  for (const y of [-2.2, -4.8, -7.2]) p.tube([.62, y, -1.28], [.62, y, .8], .018, .018, 0xf0b62c, 6, .4)
  // Outside mirrors on their arms, and the one that watches the saloon.
  for (const [x, y] of [[-.98, 1.12], [2.2, 1.34]]) {
    p.block(x - .13, x + .13, y, y + .1, -.24, .22, 0x191d1f, .4)
    p.quad([x - .11, y - .003, -.21], [x + .11, y - .003, -.21], [x + .11, y - .003, .19], [x - .11, y - .003, .19], 0x8fa6b2, 1)
    p.tube([x, y + .05, .2], [x < 0 ? left : right, 1.1, .5], .018, .018, 0x191d1f, 6, .3)
  }
  p.block(.98, 1.36, .90, .94, .36, .50, 0x191d1f, .4)
  p.quad([1.0, .897, .375], [1.34, .897, .375], [1.34, .897, .485], [1.0, .897, .485], 0x8fa6b2, 1)
  ;[0xc62f27, 0xe2e5e2, 0xe2e5e2, 0x3fa35a, 0xe0a52c].forEach((colour, k) => p.block(-.52 + k * .042, -.492 + k * .042, .47, .50, -.70, -.68, colour, .4))
  p.tube([0, .66, -.80], [0, .54, -.56], .045, .038, soft, 10, .2)

  const wheel = new Paint(), radius = .225, rim = 28
  const ring = (k: number): Spot => [Math.cos(k / rim * 2 * Math.PI) * radius, Math.sin(k / rim * 2 * Math.PI) * radius, 0]
  for (let k = 0; k < rim; k++) wheel.tube(ring(k), ring(k + 1), .0165, .0165, 0x17191b, 8, .35)
  for (const angle of [.15, Math.PI - .15, -Math.PI / 2]) wheel.tube([0, 0, -.02], [Math.cos(angle) * radius, Math.sin(angle) * radius, 0], .022, .014, 0x24282b, 6, .3)
  wheel.tube([0, 0, -.045], [0, 0, .012], .072, .062, 0x1f2326, 16, .35)
  const [x0, x1] = [-.21, .21]
  p.quad([x0 - .02, ...between(low, high, .10, .003)], [x1 + .02, ...between(low, high, .10, .003)], [x1 + .02, ...between(low, high, .97, .003)], [x0 - .02, ...between(low, high, .97, .003)], 0x0c0f10, .5)
  return { body: p.mesh(), wheel: { mesh: wheel.mesh(), at: [0, .54, -.55], tilt: .5 }, eye: { height: 2.2, aside: -.6 },
    screens: [facing(x0, x1, between(low, high, .30, .006), between(low, high, .93, .006)), { corner: [.48, .597, -.345], across: [.22, 0, 0], down: [0, 0, -.13] }] }
}
