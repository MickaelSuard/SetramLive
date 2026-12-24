/** 4 by 4 matrices, column after column, in double precision. */
export type Matrix = Float64Array

export function multiply(a: ArrayLike<number>, b: ArrayLike<number>): Matrix {
  const m = new Float64Array(16)
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) m[c * 4 + r] += a[k * 4 + r] * b[c * 4 + k]
  return m
}
export function perspective(fov: number, aspect: number, near: number, far: number): Matrix {
  const f = 1 / Math.tan(fov / 2)
  return new Float64Array([f / aspect, 0, 0, 0, 0, f, 0, 0, 0, 0, (far + near) / (near - far), -1, 0, 0, 2 * far * near / (near - far), 0])
}
/** Axes of a gaze: x east, y north, z up; heading clockwise from the north. */
export function axes(heading: number, pitch: number) {
  const s = Math.sin(heading), c = Math.cos(heading), sp = Math.sin(pitch), cp = Math.cos(pitch)
  return { right: [c, -s, 0], up: [-s * sp, -c * sp, cp], ahead: [s * cp, c * cp, sp] }
}
export function gaze(heading: number, pitch: number): Matrix {
  const { right, up, ahead } = axes(heading, pitch)
  return new Float64Array([right[0], up[0], -ahead[0], 0, right[1], up[1], -ahead[1], 0, right[2], up[2], -ahead[2], 0, 0, 0, 0, 1])
}
export function moved(m: Matrix, x: number, y: number, z: number): Matrix {
  const out = m.slice()
  for (let r = 0; r < 4; r++) out[12 + r] = m[r] * x + m[4 + r] * y + m[8 + r] * z + m[12 + r]
  return out
}
/** Puts a model (x to its right, y ahead, z up) at a point, facing `heading`. */
export function placed(x: number, y: number, z: number, heading: number, scale = 1): Matrix {
  const s = Math.sin(heading) * scale, c = Math.cos(heading) * scale
  return new Float64Array([c, -s, 0, 0, s, c, 0, 0, 0, 0, scale, 0, x, y, z, 1])
}
/** Puts a model standing on a slope, nose up when `slope` is positive (radians). */
export function pitched(x: number, y: number, z: number, heading: number, slope: number): Matrix {
  const c = Math.cos(slope), s = Math.sin(slope)
  return multiply(placed(x, y, z, heading), [1, 0, 0, 0, 0, c, s, 0, 0, -s, c, 0, 0, 0, 0, 1])
}
/** The other way round, for a rotation alone. */
export function undone(m: Matrix): Matrix { return m.map((_, k) => m[(k & 3) * 4 + (k >> 2)]) }
export function aimed(m: Matrix, [x, y, z]: readonly number[]) { return [0, 1, 2].map((r) => m[r] * x + m[4 + r] * y + m[8 + r] * z) }
/** Towards the sun: south-south-east, 41° high. */
export const SUN = [.42, -.62, .66].map((v) => v / Math.hypot(.42, .62, .66))
/** From metres to the shadow picture, 0 to 1 on each axis, for a square of `half` metres around a point. */
export function sunlight(x: number, y: number, z: number, half: number, depth: number): Matrix {
  const f = SUN.map((v) => -v), l = Math.hypot(f[0], f[1]), r = [f[1] / l, -f[0] / l, 0]
  const u = [r[1] * f[2] - r[2] * f[1], r[2] * f[0] - r[0] * f[2], r[0] * f[1] - r[1] * f[0]], m = new Float64Array(16)
  for (let k = 0; k < 3; k++) { m[k * 4] = r[k] / half / 2; m[k * 4 + 1] = u[k] / half / 2; m[k * 4 + 2] = f[k] / depth / 2 }
  m[12] = m[13] = m[14] = .5
  m[15] = 1
  return moved(m, -x, -y, -z)
}
