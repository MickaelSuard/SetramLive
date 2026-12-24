import { MercatorCoordinate } from 'maplibre-gl'
import type { CustomLayerInterface, CustomRenderMethodInput, Map as GLMap } from 'maplibre-gl'
import type { LatLng } from '../types/transit'
import { buildingMesh, CELL, cellsAround, decodeBuildings, STRIDE } from '../utils/buildings'

export const CAB_BUILDINGS = 'setram-cab-buildings'
/** Metres: what the fog leaves visible, and a margin to load ahead. */
const SIGHT = 520
const KEEP = 1_400

const VERTEX = `#version 300 es
uniform mat4 u_matrix;
uniform vec2 u_eye;
in vec3 a_pos;
in vec2 a_uv;
in vec4 a_normal;
in vec4 a_colour;
in vec4 a_params;
out vec2 v_uv;
out vec3 v_colour;
out float v_far;
out float v_height;
flat out vec3 v_normal;
flat out float v_kind;
flat out vec4 v_params;
void main() {
  gl_Position = u_matrix * vec4(a_pos, 1.);
  v_uv = a_uv;
  v_colour = a_colour.rgb;
  v_kind = floor(a_colour.a * 255. + .5);
  v_normal = a_normal.xyz;
  v_params = a_params;
  v_height = a_pos.z;
  v_far = distance(a_pos.xy, u_eye);
}`

// Windows, doors and courses are computed, not photographed. Every edge is averaged over the pixel, or far façades would sparkle.
const FRAGMENT = `#version 300 es
precision highp float;
in vec2 v_uv;
in vec3 v_colour;
in float v_far;
in float v_height;
flat in vec3 v_normal;
flat in float v_kind;
flat in vec4 v_params;
out vec4 colour;
const vec3 FOG = vec3(.902, .941, .957);
const vec3 SUN = vec3(.42, -.62, .66);
float hash(vec2 p) { p = fract(p * vec2(.1031, .1130)); p += dot(p, p.yx + 33.33); return fract((p.x + p.y) * p.x * 7.13); }
float band(float x, float a, float b, float w) { return clamp((min(b, x + w * .5) - max(a, x - w * .5)) / w, 0., 1.); }
float box(vec2 p, vec2 a, vec2 b, vec2 w) { return band(p.x, a.x, b.x, w.x) * band(p.y, a.y, b.y, w.y); }
float lines(float x, float step, float width, float w) { return w > step * .5 ? width / step : band(mod(x, step), 0., width, w); }
void main() {
  vec3 c = v_colour;
  float seed = v_params.w;
  float shine = 0.;
  if (v_kind < .5) {
    float w = max(fwidth(v_uv.y), .004), u = max(fwidth(v_uv.x), .004);
    if (v_params.z > .5) {
      c *= 1. - .22 * lines(v_uv.y, .3, .05, w) - .08 * lines(v_uv.x + .13 * floor(v_uv.y / .3), .28, .03, u);
      c = mix(c, c * 1.25 + .04, band(v_uv.y, -.1, .17, w));
      float cell = floor(v_uv.x / 4.6);
      float skylight = step(hash(vec2(cell, seed)), .3) * box(vec2(mod(v_uv.x, 4.6), v_uv.y), vec2(1.9, 1.5), vec2(2.7, 2.6), vec2(u, w));
      c = mix(c, vec3(.32, .4, .48), skylight);
      shine = skylight;
    } else c *= .96 + .06 * hash(floor(v_uv * .5));
  } else {
    float bay = v_params.x / 20., storey = v_params.y / 20., floors = v_params.z, eave = storey * floors;
    float level = floor(v_uv.y);
    vec2 metres = vec2(v_uv.x * max(bay, 2.75), v_height), w = max(fwidth(metres), vec2(.004));
    vec2 p = vec2((fract(v_uv.x) - .5) * bay, v_height - level * storey);
    float brick = step(v_colour.g * 1.35, v_colour.r);
    c *= 1. - (brick > .5 ? .16 : .05) * lines(v_height, brick > .5 ? .075 : .32, brick > .5 ? .014 : .015, w.y);
    c *= .97 + .05 * hash(vec2(floor(metres.x * .7), floor(v_height * .7)) + seed);
    c = mix(c, c * .74, band(v_height, -1., .42, w.y));
    c = mix(c, min(c * 1.14 + .03, 1.), band(v_height, eave - .24, eave, w.y) + (floors > 1.5 ? .7 * band(v_height, storey - .1, storey + .04, w.y) : 0.));
    if (bay > 0. && level < floors) {
      vec2 id = vec2(floor(v_uv.x), level) + seed;
      float h = hash(id), high = min(storey - .38, 2.3);
      bool shop = v_kind > 1.5 && level < .5, door = !shop && level < .5 && hash(id + 7.) < .3;
      vec2 low = shop ? vec2(-bay * .5 + .16, .38) : vec2(door ? -.48 : -.53, door ? 0. : .92), up = shop ? vec2(bay * .5 - .16, min(storey - .7, 2.6)) : vec2(-low.x, high);
      float stone = box(p, low - .15, up + .15, w), hole = box(p, low, up, w);
      if (!shop) c = mix(c, brick > .5 ? vec3(.86, .82, .74) : min(c * 1.1 + .05, 1.), stone);
      vec3 glass = mix(vec3(.13, .17, .21), vec3(.43, .52, .6), h * h * .8 + .25 * (p.y - low.y) / (up.y - low.y));
      if (!door) {
        float bars = shop ? band(abs(p.x), .02, .05, w.x) : max(band(p.x, -.035, .035, w.x), max(1. - box(p, low + .07, up - .07, w), band(p.y, 1.75, 1.8, w.y)));
        glass = mix(glass, shop ? vec3(.2) : vec3(.9, .9, .87), clamp(bars, 0., 1.));
        shine = hole * .5;
      } else glass = mix(vec3(.24, .3, .34), vec3(.4, .24, .17), hash(vec2(seed, 3.)));
      c = mix(c, glass, hole);
      if (!shop && !door && hash(vec2(seed, 11.)) < .5) {
        float tint = hash(vec2(seed, 5.));
        vec3 shutter = tint < .4 ? vec3(.87, .87, .84) : tint < .65 ? vec3(.5, .57, .6) : tint < .85 ? vec3(.34, .45, .42) : vec3(.45, .3, .22);
        float leaf = band(abs(p.x), .56, 1.03, w.x) * band(p.y, low.y, up.y, w.y);
        c = mix(c, shutter * (1. - .12 * lines(p.y, .09, .03, w.y)), leaf);
      }
      if (shop) {
        float hue = hash(vec2(seed, 17.));
        c = mix(c, .3 + .45 * vec3(hue, fract(hue * 5.3), fract(hue * 9.7)), band(v_height, up.y + .08, up.y + .58, w.y));
      }
    }
    c *= mix(.8, 1., smoothstep(0., 2.2, v_height));
  }
  vec3 n = normalize(v_normal);
  c *= .66 + .12 * n.z + .5 * max(dot(n, normalize(SUN)), 0.);
  c += shine * .06;
  colour = vec4(mix(c, FOG, smoothstep(90., 520., v_far) * .96), 1.);
}`

type Tile = { origin: MercatorCoordinate; unit: number; corner: LatLng; count: number; array: WebGLVertexArrayObject; buffer: WebGLBuffer }

function compile(gl: WebGL2RenderingContext) {
  const program = gl.createProgram()
  for (const [type, source] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, FRAGMENT]] as const) {
    const shader = gl.createShader(type)!
    gl.shaderSource(shader, source)
    gl.compileShader(shader)
    gl.attachShader(program, shader)
  }
  ;['a_pos', 'a_uv', 'a_normal', 'a_colour', 'a_params'].forEach((name, i) => gl.bindAttribLocation(program, i, name))
  gl.linkProgram(program)
  if (gl.getProgramParameter(program, gl.LINK_STATUS)) return program
  console.warn('Bâtiments détaillés indisponibles', gl.getAttachedShaders(program)?.map((shader) => gl.getShaderInfoLog(shader)).join(' '))
  return undefined
}

/** Buildings of the driver's view. The map keeps its own until these are there, and for good if they cannot come. */
export class CabBuildings implements CustomLayerInterface {
  readonly id = CAB_BUILDINGS
  readonly type = 'custom' as const
  readonly renderingMode = '3d' as const
  private map?: GLMap
  private gl?: WebGL2RenderingContext
  private program?: WebGLProgram
  private places: { matrix: WebGLUniformLocation | null; eye: WebGLUniformLocation | null } = { matrix: null, eye: null }
  private tiles = new Map<string, Tile | 'coming' | 'none'>()
  private eye?: LatLng
  private stop = new AbortController()
  private announced = false
  private onReady: () => void

  constructor(onReady: () => void) { this.onReady = onReady }

  onAdd(map: GLMap, gl: WebGLRenderingContext | WebGL2RenderingContext) {
    this.map = map
    if (!(gl instanceof WebGL2RenderingContext)) return
    this.gl = gl
    this.program = compile(gl)
    if (this.program) this.places = { matrix: gl.getUniformLocation(this.program, 'u_matrix'), eye: gl.getUniformLocation(this.program, 'u_eye') }
  }

  onRemove() {
    this.stop.abort()
    for (const tile of this.tiles.values()) this.release(tile)
    this.tiles.clear()
    if (this.program) this.gl?.deleteProgram(this.program)
  }

  /** Where the driver is: loads what comes into sight, forgets what is far behind. */
  look(eye: LatLng) {
    this.eye = eye
    if (!this.program) return
    const wanted = cellsAround(eye, SIGHT).map(([i, j]) => ({ i, j, key: `${i}_${j}` }))
    for (const { i, j, key } of wanted) if (!this.tiles.has(key)) void this.load(i, j, key)
    if (!this.announced && wanted.every(({ key }) => this.tiles.get(key) !== 'coming') && wanted.some(({ key }) => typeof this.tiles.get(key) === 'object')) {
      this.announced = true
      this.onReady()
    }
    if (this.tiles.size <= 4) return
    const kept = new Set(cellsAround(eye, KEEP).map(([i, j]) => `${i}_${j}`))
    for (const [key, tile] of this.tiles) if (!kept.has(key)) { this.release(tile); this.tiles.delete(key) }
  }

  private release(tile: Tile | 'coming' | 'none') {
    if (typeof tile !== 'object') return
    this.gl?.deleteBuffer(tile.buffer)
    this.gl?.deleteVertexArray(tile.array)
  }

  private async load(i: number, j: number, key: string) {
    this.tiles.set(key, 'coming')
    const { signal } = this.stop
    try {
      const response = await fetch(`/batiments/${key}.bin`, { signal })
      // Outside the network there is no file, and a single-page host may answer with the page itself.
      const buffer = response.ok && !response.headers.get('content-type')?.includes('html') ? await response.arrayBuffer() : undefined
      const mesh = buffer && buildingMesh(decodeBuildings(buffer, i, j), i, j)
      if (signal.aborted) return
      this.tiles.set(key, mesh?.count ? this.upload(mesh, i, j) : 'none')
    } catch {
      if (signal.aborted) return
      this.tiles.set(key, 'none')
    }
    if (this.eye) this.look(this.eye)
    this.map?.triggerRepaint()
  }

  private upload({ data, count }: { data: Uint8Array; count: number }, i: number, j: number): Tile {
    const gl = this.gl!, corner = { lat: i * CELL.lat, lng: j * CELL.lng }
    const array = gl.createVertexArray(), buffer = gl.createBuffer()
    gl.bindVertexArray(array)
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer)
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW)
    const attributes = [[3, gl.FLOAT, false, 0], [2, gl.FLOAT, false, 12], [4, gl.BYTE, true, 20], [4, gl.UNSIGNED_BYTE, true, 24], [4, gl.UNSIGNED_BYTE, false, 28]] as const
    attributes.forEach(([size, type, normalized, offset], index) => { gl.enableVertexAttribArray(index); gl.vertexAttribPointer(index, size, type, normalized, STRIDE, offset) })
    gl.bindVertexArray(null)
    gl.bindBuffer(gl.ARRAY_BUFFER, null)
    const middle = MercatorCoordinate.fromLngLat({ lat: corner.lat + CELL.lat / 2, lng: corner.lng })
    return { origin: MercatorCoordinate.fromLngLat(corner), unit: middle.meterInMercatorCoordinateUnits(), corner, count, array, buffer }
  }

  render(_: WebGLRenderingContext | WebGL2RenderingContext, { defaultProjectionData }: CustomRenderMethodInput) {
    const { gl, program, eye } = this
    if (!gl || !program || !eye || !this.announced) return
    const m = defaultProjectionData.mainMatrix
    gl.useProgram(program)
    gl.disable(gl.CULL_FACE)
    gl.disable(gl.BLEND)
    for (const tile of this.tiles.values()) {
      if (typeof tile !== 'object') continue
      const { origin: { x, y }, unit, corner } = tile
      // Multiplied in double precision: at this zoom, single precision makes whole streets tremble.
      const matrix = new Float32Array(16)
      for (let k = 0; k < 4; k++) {
        matrix[k] = m[k] * unit
        matrix[4 + k] = -m[4 + k] * unit
        matrix[8 + k] = m[8 + k] * unit
        matrix[12 + k] = m[k] * x + m[4 + k] * y + m[12 + k]
      }
      gl.uniformMatrix4fv(this.places.matrix, false, matrix)
      gl.uniform2f(this.places.eye, (eye.lng - corner.lng) * 111_320 * Math.cos((corner.lat + CELL.lat / 2) * Math.PI / 180), (eye.lat - corner.lat) * 111_320)
      gl.bindVertexArray(tile.array)
      gl.drawArrays(gl.TRIANGLES, 0, tile.count)
    }
    gl.bindVertexArray(null)
  }
}
