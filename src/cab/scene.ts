import type { AnimatedVehicle } from '../hooks/useAnimatedVehicles'
import type { LatLng, StaticNetwork, Stop } from '../types/transit'
import { CELL, cellsAround, STRIDE } from '../utils/buildings'
import type { Block } from '../utils/buildings'
import { AHEAD, cabAngle, glide } from '../utils/cabCamera'
import type { CabView, Look } from '../utils/cabCamera'
import { fetchAgain } from '../utils/persist'
import type { Air } from '../utils/sky'
import { heightAt, LAND_STRIDE, landIndex } from '../utils/relief'
import { cellMetres, closest, GROUND_PASSES, GROUND_STRIDE, kerbBerth, laneShift, nearestStreet, PLATFORM, platformBerth, slab } from '../utils/streets'
import type { Point, Street, Tree } from '../utils/streets'
import { driverPose, vehicleKind, vehicleSolids } from '../utils/vehicleModels'
import { EDITION } from '../workers/edition'
import type { CabOrder, CabTile } from '../workers/cabWorker'
import { aimed, axes, gaze, moved, multiply, perspective, pitched, placed, sunlight, undone } from './math'
import type { Matrix } from './math'
import { STUFF, STUFF_SIZE } from './materials'
import { busCab, busStop, deck, lamp, Paint, PAINT_STRIDE, platform, tramCab, trees, vehicleMesh, wirePole } from './models'
import type { Cab, Mesh, Spot } from './models'
import { glowPicture, servicePicture, speedPicture, stopPicture } from './pictures'
import type { Dash } from './pictures'
import { BUILDING_SHADER, DEPTH_SHADER, FENCE_SHADER, GROUND_SHADER, LAND_SHADER, PAINT_SHADER, PANEL_SHADER, RAIN_SHADER, SKY, TREE_SHADER } from './shaders'

/** Metres. What the haze leaves visible, what is kept loaded, and where trees, poles and stops are drawn. */
const SIGHT = 480
const KEEP = 1_300
const DETAIL = 230
/** Beyond this, a tree is a few leaves on a stick. */
const CLOSE = 45
/** What a slow phone gives up, step by step: far trees first, then some sharpness, but never a blurred picture. */
const EASE = [{ sharp: 2, trees: 700 }, { sharp: 2, trees: 380 }, { sharp: 1.65, trees: 380 }, { sharp: 1.65, trees: 200 }, { sharp: 1.35, trees: 200 }]
/** The street furniture and the shadows are prepared again after this much travel. */
const REFRESH = 22
const SHADOW = { size: 2_048, half: 120, depth: 240 }

type Part = { array: WebGLVertexArrayObject; buffer: WebGLBuffer; count: number }
type Track = { line: Point[] }
type Tile = { key: string; corner: LatLng; size: Point; land?: Part; heights?: Float32Array; photo?: WebGLTexture; ground?: Part & { ranges: Block[][] }; walls?: Part & { blocks: Block[] }; fences?: Part; masts: Point[]; lamps: CabTile['lamps']; streets: Street[]; tracks: Track[]; trees: Tree[]; decks: CabTile['decks']; at: (place: LatLng) => Point }
type Program = { program: WebGLProgram; at: (name: string) => WebGLUniformLocation | null }
/** Height under a vehicle, and how much it climbs, in radians. */
type Footing = { z: number; slope: number }
type Label = { texture: WebGLTexture; spot: Spot; chosen: boolean }
type Neighbour = { vehicle: AnimatedVehicle; view?: CabView; shift: number; footing: Footing }
export type CabState = { vehicles: readonly AnimatedVehicle[]; id: string; network?: StaticNetwork; late?: number; time: string; air: Air }

const ATTRIBUTES = ['a_pos', 'a_normal', 'a_colour', 'a_uv', 'a_params', 'a_kind', 'a_tree', 'a_crown']
const RADIAN = Math.PI / 180

/** The street as the driver sees it, and the cab around. Draws only when something has changed. */
export class CabScene {
  private gl: WebGL2RenderingContext
  private programs: Record<'sky' | 'land' | 'ground' | 'walls' | 'fences' | 'paint' | 'trees' | 'panel' | 'rain' | 'depth', Program>
  private canvas: HTMLCanvasElement
  private network?: StaticNetwork
  /** Where the way ahead was last told: it says which bridges are taken and which are passed below. */
  private told?: { shapeId?: string; place: LatLng }
  private onReady: () => void
  private onSpeed: (speed: number) => void
  private tiles = new Map<string, Tile | 'coming' | 'none'>()
  private loaded: Tile[] = []
  private squares = landIndex()
  private mesh: WebGLBuffer
  private stop = new AbortController()
  private worker!: Worker
  /** Street furniture pictures use the second texture unit and the ground the third one; the first always holds the shadows. */
  private blank: WebGLTexture
  private raf = 0
  private previous = 0
  private state?: CabState
  private next?: string
  private view?: CabView
  private shift?: number
  private footing?: Footing
  private head: Look = AHEAD
  private drawn = ''
  private version = 0
  private announced = false
  private anchor?: LatLng
  private stale = true
  private sheltered = new Set<string>()
  private cab?: { kind: 'bus' | 'tram'; model: Cab; body: Part; wheel?: Part; screens: WebGLTexture[] }
  private dash = ''
  /** What the dial shows: the speed of the picture itself, with the weight of a needle. */
  private needle = 0
  private shown = -1
  private stuff: WebGLTexture
  /** Where stops stand when their published place is not enough. No length: a bus stop, moved off the way. */
  private platforms: Record<string, [lat: number, lng: number, towards: number, long: number, deep?: number]> = {}
  private steering = 0
  private props?: Part
  /** Overhead wires come last in the props: too thin for a clean shadow. */
  private casting = 0
  /** Cells the network failed to bring, and when to ask again. */
  private missed = new Map<string, { tries: number; at: number }>()
  private forests: Array<Part & { instances: WebGLBuffer; trees: number; index: number }> = []
  private labels: Label[] = []
  /** Heads of the street lamps around. */
  private bulbs: Spot[] = []
  /** Halo of a lamp, of headlights and of tail lights. */
  private glows: WebGLTexture[]
  private still = window.matchMedia('(prefers-reduced-motion: reduce)').matches
  private names = new Map<string, WebGLTexture>()
  private models = new Map<string, Part>()
  private neighbours = new Map<string, Neighbour>()
  private shadow: { frame: WebGLFramebuffer; texture: WebGLTexture; sun: Matrix }
  private bare: WebGLVertexArrayObject
  private ease = 0
  private pace = { frames: 0, spent: 0 }

  /** Throws when the device cannot draw it. */
  constructor(canvas: HTMLCanvasElement, onReady: () => void, onSpeed: (speed: number) => void = () => undefined, ease = 0) {
    const gl = canvas.getContext('webgl2', { antialias: true, alpha: false, powerPreference: 'high-performance' })
    if (!gl) throw new Error('WebGL 2 absent')
    this.gl = gl
    this.canvas = canvas
    this.onReady = onReady
    this.onSpeed = onSpeed
    this.ease = Math.min(ease, EASE.length - 1)
    const compile = ({ vertex, fragment }: { vertex: string; fragment: string }): Program => {
      const program = gl.createProgram()
      for (const [type, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]] as const) {
        const shader = gl.createShader(type)!
        gl.shaderSource(shader, source)
        gl.compileShader(shader)
        gl.attachShader(program, shader)
      }
      ATTRIBUTES.forEach((name, k) => gl.bindAttribLocation(program, k, name))
      gl.linkProgram(program)
      if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error((gl.getAttachedShaders(program) ?? []).map((shader) => gl.getShaderInfoLog(shader)).join(' ') || 'Programme refusé')
      const places = new Map<string, WebGLUniformLocation | null>()
      return { program, at: (name) => { if (!places.has(name)) places.set(name, gl.getUniformLocation(program, name)); return places.get(name)! } }
    }
    this.programs = { sky: compile(SKY), land: compile(LAND_SHADER), ground: compile(GROUND_SHADER), walls: compile(BUILDING_SHADER), fences: compile(FENCE_SHADER), paint: compile(PAINT_SHADER), trees: compile(TREE_SHADER), panel: compile(PANEL_SHADER), rain: compile(RAIN_SHADER), depth: compile(DEPTH_SHADER) }
    this.bare = gl.createVertexArray()
    this.mesh = gl.createBuffer()
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.mesh)
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, this.squares.index, gl.STATIC_DRAW)
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, null)
    const texture = gl.createTexture(), frame = gl.createFramebuffer()
    gl.bindTexture(gl.TEXTURE_2D, texture)
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.DEPTH_COMPONENT24, SHADOW.size, SHADOW.size)
    for (const [name, value] of [[gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE], [gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, name, value)
    gl.bindFramebuffer(gl.FRAMEBUFFER, frame)
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, texture, 0)
    gl.drawBuffers([gl.NONE])
    gl.bindFramebuffer(gl.FRAMEBUFFER, null)
    this.shadow = { frame, texture, sun: sunlight(0, 0, 0, SHADOW.half, SHADOW.depth) }
    const models = trees()
    this.forests = [models.broad, models.conifer, models.bush, models.far].map((mesh, index) => {
      const part = this.painted(mesh), instances = gl.createBuffer()
      gl.bindVertexArray(part.array)
      gl.bindBuffer(gl.ARRAY_BUFFER, instances)
      for (const [place, size, offset] of [[6, 4, 0], [7, 2, 16]]) {
        gl.enableVertexAttribArray(place)
        gl.vertexAttribPointer(place, size, gl.FLOAT, false, 24, offset)
        gl.vertexAttribDivisor(place, 1)
      }
      gl.bindVertexArray(null)
      return { ...part, instances, trees: 0, index }
    })
    const { signal } = this.stop, read = <T>(name: string, use: (data: T) => void) => fetchAgain(`/rues/${name}.json?v=${EDITION}`, signal).then((response) => response.json()).then((data: T) => { use(data); this.stale = true }).catch(() => undefined)
    read<string[]>('abris', (ids) => { this.sheltered = new Set(ids) })
    read<typeof this.platforms>('quais', (list) => { this.platforms = list })
    // Until the materials are there, every surface keeps its plain colour.
    this.stuff = gl.createTexture()
    gl.activeTexture(gl.TEXTURE3)
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.stuff)
    gl.texImage3D(gl.TEXTURE_2D_ARRAY, 0, gl.RGBA, 1, 1, STUFF.length, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(STUFF.length * 4).fill(128))
    void this.dress(signal)
    this.hire()
    this.blank = gl.createTexture()
    gl.activeTexture(gl.TEXTURE1)
    gl.bindTexture(gl.TEXTURE_2D, this.blank)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4))
    this.glows = ['255,196,120', '255,244,222', '255,48,34'].map((tint) => this.picture(glowPicture(tint)))
    this.raf = requestAnimationFrame(this.tick)
  }

  /** The worker's own file can be lost on the way too: start another one, which knows nothing yet. */
  private hire() {
    let heard = false
    this.worker = new Worker(new URL('../workers/cabWorker.ts', import.meta.url), { type: 'module' })
    this.worker.onmessage = ({ data }: MessageEvent<CabTile>) => { heard = true; this.receive(data) }
    this.worker.onerror = () => {
      if (heard) return
      this.worker.terminate()
      window.setTimeout(() => {
        if (this.stop.signal.aborted) return
        for (const [key, tile] of this.tiles) if (tile === 'coming') this.tiles.delete(key)
        this.told = undefined
        this.hire()
      }, 2_000)
    }
  }

  private async dress(signal: AbortSignal) {
    try {
      const sheet = await fetchAgain(`/matieres.webp?v=${EDITION}`, signal).then((response) => response.blob()).then((blob) => createImageBitmap(blob))
      const squares = await Promise.all(STUFF.map((_, k) => createImageBitmap(sheet, 0, k * STUFF_SIZE, STUFF_SIZE, STUFF_SIZE)))
      sheet.close()
      if (signal.aborted) return
      const gl = this.gl, texture = gl.createTexture(), sharp = gl.getExtension('EXT_texture_filter_anisotropic')
      gl.activeTexture(gl.TEXTURE3)
      gl.bindTexture(gl.TEXTURE_2D_ARRAY, texture)
      gl.texStorage3D(gl.TEXTURE_2D_ARRAY, Math.log2(STUFF_SIZE) + 1, gl.RGBA8, STUFF_SIZE, STUFF_SIZE, STUFF.length)
      squares.forEach((square, k) => { gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, 0, 0, 0, k, STUFF_SIZE, STUFF_SIZE, 1, gl.RGBA, gl.UNSIGNED_BYTE, square); square.close() })
      gl.generateMipmap(gl.TEXTURE_2D_ARRAY)
      gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR)
      // The road is seen at a low angle: without this, its grain melts a few metres ahead.
      if (sharp) gl.texParameterf(gl.TEXTURE_2D_ARRAY, sharp.TEXTURE_MAX_ANISOTROPY_EXT, Math.min(8, gl.getParameter(sharp.MAX_TEXTURE_MAX_ANISOTROPY_EXT)))
      gl.deleteTexture(this.stuff)
      this.stuff = texture
      this.version++
    } catch { /* The street stays plain. */ }
  }

  destroy() {
    cancelAnimationFrame(this.raf)
    this.worker.terminate()
    this.stop.abort()
    // Frees the memory at once rather than whenever the browser thinks of it.
    this.gl.getExtension('WEBGL_lose_context')?.loseContext()
  }

  update(state: CabState) {
    const next = ({ vehicles, id }: CabState) => vehicles.find((vehicle) => vehicle.id === id)?.upcomingStops?.[0]?.stopId
    // Another stop comes next: its sign changes colour.
    if (!this.state || next(state) !== this.next) { this.next = next(state); this.stale = true }
    // Timetables often arrive after boarding: only the stops and their signs change, not the whole cab.
    if (state.network !== this.network) {
      this.network = state.network
      for (const old of this.names.values()) this.gl.deleteTexture(old)
      this.names.clear()
      this.stale = true
    }
    this.state = state
    this.version++
  }
  look(head: Look) { this.head = head; this.version++ }

  private upload(data: Uint8Array, count: number, stride: number, attributes: ReadonlyArray<readonly [number, number, number, boolean, number]>, usage: number = this.gl.STATIC_DRAW): Part {
    const gl = this.gl, array = gl.createVertexArray(), buffer = gl.createBuffer()
    gl.bindVertexArray(array)
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer)
    gl.bufferData(gl.ARRAY_BUFFER, data, usage)
    for (const [place, size, type, normalized, offset] of attributes) { gl.enableVertexAttribArray(place); gl.vertexAttribPointer(place, size, type, normalized, stride, offset) }
    gl.bindVertexArray(null)
    return { array, buffer, count }
  }
  private painted({ data, count }: Mesh) { const { FLOAT, BYTE, UNSIGNED_BYTE } = this.gl; return this.upload(data, count, PAINT_STRIDE, [[0, 3, FLOAT, false, 0], [1, 4, BYTE, true, 12], [2, 4, UNSIGNED_BYTE, true, 16]]) }
  private free(part?: Part) { if (part) { this.gl.deleteBuffer(part.buffer); this.gl.deleteVertexArray(part.array) } }
  private picture(source: HTMLCanvasElement, old?: WebGLTexture) {
    const gl = this.gl, texture = old ?? gl.createTexture()
    gl.activeTexture(gl.TEXTURE1)
    gl.bindTexture(gl.TEXTURE_2D, texture)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source)
    gl.generateMipmap(gl.TEXTURE_2D)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
    return texture
  }

  private settle() { this.loaded = [...this.tiles.values()].filter((tile): tile is Tile => typeof tile === 'object'); this.stale = true; this.version++ }

  /** Metres above the sea, at metres from the anchor. */
  private level(x: number, y: number) {
    for (const { corner, size, heights } of this.loaded) {
      if (!heights) continue
      const [cx, cy] = this.around(corner), u = (x - cx) / size[0], v = (y - cy) / size[1]
      if (u >= -.001 && u <= 1.001 && v >= -.001 && v <= 1.001) return heightAt(heights, u, v)
    }
    return undefined
  }
  private stand(x: number, y: number, heading: number, front: number, back: number): Footing | undefined {
    const s = Math.sin(heading), c = Math.cos(heading), a = this.level(x + s * front, y + c * front), b = this.level(x - s * back, y - c * back), here = this.level(x, y)
    for (const { corner, decks } of this.loaded) for (const { line, width } of decks) {
      // On a bridge the ground does not know about, as others are when we pass below.
      const [cx, cy] = this.around(corner), at = closest(line as unknown as Point[], [x - cx, y - cy])
      if (at.off > width / 2 + 2 || Math.abs(at.dx * s + at.dy * c) < .9) continue
      const k = Math.min(line.length - 2, line.findIndex((p, n) => n < line.length - 1 && (at.x - p[0]) * (at.x - line[n + 1][0]) + (at.y - p[1]) * (at.y - line[n + 1][1]) <= .01)), [p, q] = [line[Math.max(0, k)], line[Math.max(0, k) + 1]], share = Math.min(1, Math.hypot(at.x - p[0], at.y - p[1]) / (Math.hypot(q[0] - p[0], q[1] - p[1]) || 1)), z = p[2] + (q[2] - p[2]) * share
      if (here === undefined || z > here) return { z, slope: Math.atan2(q[2] - p[2], Math.hypot(q[0] - p[0], q[1] - p[1]) || 1) * Math.sign((q[0] - p[0]) * s + (q[1] - p[1]) * c) }
    }
    return a === undefined || b === undefined || here === undefined ? undefined : { z: here, slope: Math.atan2(a - b, front + back) }
  }
  /** Springs soften the breaks in the slope. */
  private ride(old: Footing | undefined, next: Footing | undefined, elapsed: number): Footing | undefined {
    if (!old || !next || Math.abs(old.z - next.z) > 4) return next ?? old
    return { z: old.z + (next.z - old.z) * -Math.expm1(-elapsed / 180), slope: old.slope + (next.slope - old.slope) * -Math.expm1(-elapsed / 450) }
  }

  private aerial(source: ImageBitmap) {
    const gl = this.gl, texture = gl.createTexture()
    gl.activeTexture(gl.TEXTURE2)
    gl.bindTexture(gl.TEXTURE_2D, texture)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source)
    gl.generateMipmap(gl.TEXTURE_2D)
    for (const [name, value] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, name, value)
    source.close()
    return texture
  }
  private laid(data: Uint8Array) {
    const gl = this.gl, part = this.upload(data, 0, LAND_STRIDE, [[0, 3, gl.FLOAT, false, 0], [1, 4, gl.BYTE, true, 12]])
    gl.bindVertexArray(part.array)
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.mesh)
    gl.bindVertexArray(null)
    return part
  }

  private receive({ key, size, missed, ground, walls, fences, masts, lamps, land, heights, photo, streets, tracks, trees, decks }: CabTile) {
    const old = this.tiles.get(key)
    if (!old || old === 'none' && !this.missed.has(key)) { photo?.close(); return }
    if (typeof old === 'object') this.drop(old)
    if (missed) { const tries = (this.missed.get(key)?.tries ?? 0) + 1; this.missed.set(key, { tries, at: performance.now() + Math.min(15_000, 1_500 * 2 ** (tries - 1)) }) } else this.missed.delete(key)
    const { FLOAT, BYTE, UNSIGNED_BYTE } = this.gl, [i, j] = key.split('_').map(Number)
    this.tiles.set(key, !ground && !walls ? 'none' : { key, corner: { lat: i * CELL.lat, lng: j * CELL.lng }, at: cellMetres(i, j), size, streets, tracks, trees, decks, masts, lamps, heights,
      fences: fences && this.upload(fences.data, fences.count, GROUND_STRIDE, [[0, 3, FLOAT, false, 0], [3, 2, FLOAT, false, 12], [5, 4, UNSIGNED_BYTE, false, 20]]),
      land: land && this.laid(land), photo: photo && this.aerial(photo),
      ground: ground && { ...this.upload(ground.data, ground.count, GROUND_STRIDE, [[0, 3, FLOAT, false, 0], [3, 2, FLOAT, false, 12], [5, 4, UNSIGNED_BYTE, false, 20]]), ranges: ground.ranges },
      walls: walls && { ...this.upload(walls.data, walls.count, STRIDE, [[0, 3, FLOAT, false, 0], [3, 2, FLOAT, false, 12], [1, 4, BYTE, true, 20], [2, 4, UNSIGNED_BYTE, true, 24], [4, 4, UNSIGNED_BYTE, false, 28]]), blocks: walls.blocks } })
    this.settle()
  }

  private drop(tile: Tile) {
    this.free(tile.ground); this.free(tile.walls); this.free(tile.fences); this.free(tile.land)
    if (tile.photo) this.gl.deleteTexture(tile.photo)
  }

  private tellWay({ tripId }: AnimatedVehicle, { lat, lng, bearing }: LatLng & { bearing: number }) {
    const { network } = this, shapeId = tripId ? network?.tripShapeIds[tripId] : undefined, told = this.told
    if (told && told.shapeId === shapeId && Math.hypot(lat - told.place.lat, (lng - told.place.lng) * .669) * 111_320 < 30) return
    this.told = { shapeId, place: { lat, lng } }
    this.worker.postMessage({ route: shapeId ? network?.shapes.find(({ id }) => id === shapeId)?.points : undefined, place: { lat, lng }, bearing, held: [...this.tiles].flatMap(([key, tile]) => tile === 'none' ? [] : [key.split('_').map(Number) as [number, number]]) } satisfies CabOrder)
  }

  private fetchAround(place: LatLng) {
    const wanted = cellsAround(place, SIGHT)
    for (const [i, j] of wanted) if (!this.tiles.has(`${i}_${j}`)) { this.tiles.set(`${i}_${j}`, 'coming'); this.worker.postMessage({ cell: [i, j] } satisfies CabOrder) }
    // A cut on the way must not leave a hole in the town: ask again, more and more rarely.
    for (const [i, j] of wanted) { const lost = this.missed.get(`${i}_${j}`); if (lost && lost.at < performance.now()) { lost.at = Infinity; this.worker.postMessage({ cell: [i, j] } satisfies CabOrder) } }
    // Without any street, wait a little longer before showing an empty scene.
    if (!this.announced && cellsAround(place, 60).every(([i, j]) => { const tile = this.tiles.get(`${i}_${j}`); return tile && tile !== 'coming' && (tile !== 'none' || (this.missed.get(`${i}_${j}`)?.tries ?? 9) > 2) })) { this.announced = true; this.onReady() }
    if (this.tiles.size <= 6) return
    const kept = new Set(cellsAround(place, KEEP).map(([i, j]) => `${i}_${j}`))
    for (const [key, tile] of this.tiles) if (!kept.has(key)) { if (typeof tile === 'object') this.drop(tile); this.tiles.delete(key); this.missed.delete(key) }
    if (this.loaded.some(({ key }) => !kept.has(key))) this.settle()
  }

  /** Distance to the right that puts a bus in its lane, at a place on its published route. */
  private lane(place: LatLng, bearing: number) {
    for (const tile of this.loaded) {
      const { lat, lng } = tile.corner
      if (place.lat < lat || place.lat >= lat + CELL.lat || place.lng < lng || place.lng >= lng + CELL.lng) continue
      return laneShift(tile.streets, tile.at(place), bearing * RADIAN)
    }
    return 0
  }

  private around = (place: LatLng): Point => {
    const { lat, lng } = this.anchor!
    return [(place.lng - lng) * 111_320 * Math.cos(lat * RADIAN), (place.lat - lat) * 111_320]
  }
  private corner = (tile: Tile) => this.around(tile.corner)

  /** Trees, lamps, wires, stops and shadows around a new anchor. */
  private refresh(place: LatLng, heading: number) {
    const gl = this.gl
    this.anchor = place
    this.stale = false
    const tiles = this.loaded, paint = new Paint(), foot = this.level(0, 0) ?? this.footing?.z ?? 0, level = (x: number, y: number) => this.level(x, y) ?? foot
    this.shadow.sun = sunlight(0, 0, foot, SHADOW.half, SHADOW.depth)
    const near = tiles.flatMap((tile) => { const [x, y] = this.corner(tile); return tile.streets.filter(({ line }) => line.some((p) => Math.abs(p[0] + x) < DETAIL + 60 && Math.abs(p[1] + y) < DETAIL + 60)).map((street) => ({ ...street, line: street.line.map((p): Point => [p[0] + x, p[1] + y]) })) })
    const rails = tiles.flatMap((tile) => { const [x, y] = this.corner(tile); return tile.tracks.map(({ line }) => ({ line: line.map((p): Point => [p[0] + x, p[1] + y]) })) })
    this.labels = []
    const lines = rails.map(({ line }) => line)
    /** Room taken by stops, where nothing else may stand. */
    const taken: Array<{ x: number; y: number; dx: number; dy: number; long: number; deep: number }> = []
    for (const stop of this.network?.stops ?? []) {
      if (stop.locationType === '1' || !stop.routeIds.length) continue
      const p = this.around(stop)
      if (Math.hypot(...p) > DETAIL) continue
      const chosen = stop.id === this.next, tram = stop.transportTypes.includes('Tram')
      const known = this.platforms[stop.id], place = known && this.around({ lat: known[0], lng: known[1] })
      const { x, y, towards } = (known ? { x: place[0], y: place[1], towards: known[2] } : tram ? platformBerth(lines, p) : kerbBerth(near, p, heading)) ?? { x: p[0], y: p[1], towards: heading - Math.PI / 2 }
      const ground = level(x, y), run = tram ? 15 : 2, lean = (level(x + Math.cos(towards) * run, y - Math.sin(towards) * run) - level(x - Math.cos(towards) * run, y + Math.sin(towards) * run)) / run / 2
      paint.from(x, y, ground, towards, lean)
      if (known?.[3]) platform(paint, -known[3] / 2, known[3] / 2, chosen, known[4])
      else if (tram) {
        // A platform stops where a street crosses.
        const reach = [-1, 1].map((side) => {
          let long = 6
          while (long < PLATFORM.length / 2 && [.5, 2.5].every((deep) => { const q: Point = [x + Math.cos(towards) * side * (long + 1) - Math.sin(towards) * deep, y - Math.sin(towards) * side * (long + 1) - Math.cos(towards) * deep], road = nearestStreet(near, q, 9); return !road || road.off > road.street.width / 2 })) long++
          return side * long
        })
        platform(paint, reach[0], reach[1], chosen)
      }
      else busStop(paint, this.sheltered.has(stop.id), chosen)
      taken.push({ x: x - Math.sin(towards) * 1.5, y: y - Math.cos(towards) * 1.5, dx: Math.cos(towards), dy: -Math.sin(towards), long: known?.[3] ? known[3] / 2 + 1 : tram ? 18 : 4, deep: tram ? 3.4 : 3 })
      this.labels.push({ texture: this.nameOf(stop, chosen), spot: [x - Math.sin(towards) * (tram ? 1.9 : 0), y - Math.cos(towards) * (tram ? 1.9 : 0), ground + (tram ? 3.5 : 3.05)], chosen })
    }
    const free = (x: number, y: number) => taken.every((t) => Math.abs((x - t.x) * t.dx + (y - t.y) * t.dy) > t.long || Math.abs((x - t.x) * t.dy - (y - t.y) * t.dx) > t.deep)

    const lists: number[][] = [[], [], [], []], kinds: Array<Tree['kind']> = ['broad', 'conifer', 'bush'], grown: Array<{ x: number; y: number; far: number; tree: Tree }> = []
    for (const tile of tiles) for (const tree of tile.trees) {
      const [x, y] = this.around(tree), far = Math.hypot(x, y)
      if (far < (tree.kind === 'bush' ? DETAIL * .5 : DETAIL) && free(x, y)) grown.push({ x, y, far, tree })
    }
    if (grown.length > EASE[this.ease].trees) { grown.sort((a, b) => a.far - a.tree.height * 4 - b.far + b.tree.height * 4); grown.length = EASE[this.ease].trees }
    // Only the first few deserve all their leaves.
    const close = Math.min(CLOSE, grown.map(({ far }) => far).sort((a, b) => a - b)[30] ?? CLOSE)
    // The model crowns are a third as wide as the tree is tall; real ones are what was measured.
    for (const { x, y, far, tree } of grown) lists[tree.kind === 'broad' && far > close ? 3 : kinds.indexOf(tree.kind)].push(x, y, level(x, y) - .1, tree.height, Math.max(tree.height * .4, tree.reach / (tree.kind === 'bush' ? .7 : tree.kind === 'conifer' ? .24 : .32)), (tree.lat * 9e4 + tree.lng * 7e4) % 6.283)
    this.forests.forEach((forest) => {
      forest.trees = lists[forest.index].length / 6
      gl.bindBuffer(gl.ARRAY_BUFFER, forest.instances)
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(lists[forest.index]), gl.DYNAMIC_DRAW)
    })

    this.bulbs = []
    for (const tile of tiles) {
      const [cx, cy] = this.corner(tile)
      for (const [x, y, angle] of tile.lamps) if (Math.hypot(x + cx, y + cy) < DETAIL * .8 && free(x + cx, y + cy)) {
        const foot = level(x + cx, y + cy)
        lamp(paint.from(x + cx, y + cy, foot, angle))
        this.bulbs.push([x + cx + Math.sin(angle) * 1.6, y + cy + Math.cos(angle) * 1.6, foot + 6.85])
      }
    }
    for (const tile of tiles) for (const { line, width } of tile.decks) {
      const [x, y] = this.corner(tile), here = line.map((p): Spot => [p[0] + x, p[1] + y, p[2]])
      if (here.some((p) => Math.hypot(p[0], p[1]) < DETAIL * 1.4)) deck(paint.from(), here, width)
    }
    const wires: Array<[Spot, Spot]> = []
    // Masts stand where they really are; elsewhere the wires hang from the houses.
    for (const tile of tiles) {
      const [cx, cy] = this.corner(tile)
      for (const mast of tile.masts) {
        const x = mast[0] + cx, y = mast[1] + cy
        if (Math.hypot(x, y) > DETAIL || !free(x, y)) continue
        const held = lines.map((track) => closest(track, [x, y])).filter(({ off }) => off < 6.5).sort((a, b) => a.off - b.off)
        if (!held.length) continue
        const angle = Math.atan2(held[0].dx, held[0].dy), reaches = held.map((at) => (at.x - x) * Math.cos(angle) - (at.y - y) * Math.sin(angle))
        wirePole(paint.from(x, y, level(x, y), angle), [Math.max(...reaches.filter((reach) => reach > 0)), Math.min(...reaches.filter((reach) => reach < 0))].filter(Number.isFinite))
      }
    }
    const bridges = tiles.flatMap((tile) => { const [x, y] = this.corner(tile); return tile.decks.map(({ line, width }) => ({ width, line: line.map((p): Spot => [p[0] + x, p[1] + y, p[2]]) })) }).filter(({ line }) => line.some((p) => Math.hypot(p[0], p[1]) < DETAIL))
    /** Below a bridge the wires come down to its underside. */
    const ceiling = (p: Point) => Math.min(...bridges.map(({ line, width }) => closest(line as unknown as Point[], p).off < width / 2 + 1.5 ? Math.min(...line.map(([, , z]) => z)) - slab(width) - .08 : Infinity))
    for (const { line } of rails) {
      for (let k = 1; k < line.length; k++) {
        const [a, b] = [line[k - 1], line[k]]
        if (Math.min(Math.hypot(...a), Math.hypot(...b)) >= DETAIL * .75) continue
        const pieces = bridges.length ? Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 6)) : 1, at = (t: number): Point => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]
        for (let n = 1; n <= pieces; n++) {
          const [p, q] = [at((n - 1) / pieces), at(n / pieces)], [low, high] = [level(...p), level(...q)], [here, there] = bridges.length ? [ceiling(p), ceiling(q)] : [Infinity, Infinity]
          for (const [up, under] of [[5.75, .12], [6.35, 0]]) wires.push([[p[0], p[1], Math.min(low + up, here - under)], [q[0], q[1], Math.min(high + up, there - under)]])
        }
      }
    }
    this.casting = paint.count
    paint.from()
    for (const [a, b] of wires) paint.tube(a, b, .011, .011, 0x2c3236, 3)
    this.free(this.props)
    this.props = paint.count ? this.painted(paint.mesh()) : undefined
    this.castShadows(tiles)
  }

  private nameOf(stop: Stop, chosen: boolean) {
    const key = `${stop.id}:${chosen}`, routes = stop.routeIds.map((id) => this.network!.routesById[id]).filter(Boolean)
    let texture = this.names.get(key)
    if (!texture) {
      if (this.names.size > 60) { for (const old of this.names.values()) this.gl.deleteTexture(old); this.names.clear() }
      this.names.set(key, texture = this.picture(stopPicture(stop.parentStationName ?? stop.name, routes, chosen)))
    }
    return texture
  }

  private castShadows(tiles: Tile[]) {
    const { gl, programs: { depth }, shadow } = this
    gl.bindFramebuffer(gl.FRAMEBUFFER, shadow.frame)
    gl.viewport(0, 0, SHADOW.size, SHADOW.size)
    gl.enable(gl.DEPTH_TEST); gl.depthMask(true); gl.disable(gl.BLEND)
    gl.clear(gl.DEPTH_BUFFER_BIT)
    gl.enable(gl.POLYGON_OFFSET_FILL); gl.polygonOffset(1.5, 3)
    gl.useProgram(depth.program)
    gl.uniform1f(depth.at('u_trees'), 0)
    for (const tile of tiles) if (tile.walls) {
      gl.uniformMatrix4fv(depth.at('u_matrix'), false, moved(shadow.sun, ...this.corner(tile), 0))
      gl.bindVertexArray(tile.walls.array)
      const [cx, cy] = this.corner(tile)
      for (const { from, count, x, y, reach } of tile.walls.blocks) if (Math.hypot(x + cx, y + cy) < reach + SHADOW.half * 1.7) gl.drawArrays(gl.TRIANGLES, from, count)
    }
    gl.uniformMatrix4fv(depth.at('u_matrix'), false, shadow.sun)
    if (this.props) { gl.bindVertexArray(this.props.array); gl.drawArrays(gl.TRIANGLES, 0, this.casting) }
    gl.uniform1f(depth.at('u_trees'), 1)
    for (const { array, count, trees } of this.forests) if (trees) { gl.bindVertexArray(array); gl.drawArraysInstanced(gl.TRIANGLES, 0, count, trees) }
    gl.disable(gl.POLYGON_OFFSET_FILL)
    gl.bindFramebuffer(gl.FRAMEBUFFER, null)
  }

  private model(vehicle: AnimatedVehicle) {
    const [front, middle, rear] = vehicle.tramPose?.headings ?? [0, 0, 0], bend = (angle: number) => Math.round(((angle - middle) % 360 + 540) % 360 - 180)
    const key = [vehicleKind(vehicle), vehicle.route?.color, vehicle.dwelling && !vehicle.signalLost, bend(front), bend(rear)].join()
    let part = this.models.get(key)
    if (!part) {
      if (this.models.size > 40) { for (const old of this.models.values()) this.free(old); this.models.clear() }
      this.models.set(key, part = this.painted(vehicleMesh(vehicleSolids(vehicle, [bend(front), bend(rear)]))))
    }
    return part
  }

  private furnish(vehicle: AnimatedVehicle) {
    const kind = vehicleKind(vehicle)
    if (this.cab?.kind !== kind) {
      const model = kind === 'tram' ? tramCab() : busCab()
      this.free(this.cab?.body); this.free(this.cab?.wheel)
      this.cab = { kind, model, body: this.painted(model.body), wheel: model.wheel && this.painted(model.wheel.mesh), screens: [] }
      this.dash = ''
    }
    const { late, time } = this.state!, info: Dash = { speed: Math.round(this.needle), next: vehicle.upcomingStops?.[0]?.name, destination: vehicle.destination, line: vehicle.route?.shortName, late, time, tram: kind === 'tram' }
    const key = JSON.stringify(info)
    if (key === this.dash) return
    this.dash = key
    this.version++
    this.cab.screens = [speedPicture(info), servicePicture(info)].map((source, k) => this.picture(source, this.cab!.screens[k]))
  }

  private tick = (time: number) => {
    this.raf = requestAnimationFrame(this.tick)
    const elapsed = this.previous ? time - this.previous : 0
    this.previous = time
    const vehicle = this.state?.vehicles.find(({ id }) => id === this.state?.id)
    if (!vehicle) return
    const pose = driverPose(vehicle), bus = vehicleKind(vehicle) === 'bus'
    this.view = glide(this.view, pose, elapsed)
    const { view } = this, target = bus ? this.lane(view, view.bearing) : 0
    this.tellWay(vehicle, view)
    this.fetchAround(view)
    this.shift = this.shift === undefined || !this.announced ? target : this.shift + (target - this.shift) * -Math.expm1(-elapsed / 900)
    this.steering += ((bus ? vehicle.steering ?? 0 : 0) - this.steering) * -Math.expm1(-elapsed / 300)
    const speed = vehicle.speed ?? 0
    this.needle += (speed - this.needle) * -Math.expm1(-elapsed / 600)
    if (Math.abs(speed - this.needle) < .5) this.needle = speed
    if (Math.round(this.needle) !== this.shown) this.onSpeed(this.shown = Math.round(this.needle))
    this.furnish(vehicle)

    const heading = view.bearing * RADIAN, { eye: seat } = this.cab!.model
    if (!this.anchor || this.stale || Math.hypot(...this.around(view)) > REFRESH) this.refresh({ lat: view.lat, lng: view.lng }, heading)
    const [x, y] = this.around(view), aside = this.shift + seat.aside
    // Under the wheels, not under the published route: beside it can be a bank or a wall.
    this.footing = this.ride(this.footing, this.stand(x + Math.cos(heading) * this.shift, y - Math.sin(heading) * this.shift, heading, 1.5, bus ? 6 : 8), elapsed)
    const { z, slope } = this.footing ?? { z: 0, slope: 0 }
    const eye: Spot = [x + Math.cos(heading) * aside, y - Math.sin(heading) * aside, z + seat.height]
    for (const other of this.state!.vehicles) {
      if (other.id === vehicle.id || other.signalLost) continue
      const old = this.neighbours.get(other.id), [ox, oy] = this.around(other)
      if (Math.hypot(ox - eye[0], oy - eye[1]) > 320) { if (old) this.neighbours.delete(other.id); continue }
      const place = glide(old?.view, other, elapsed), side = vehicleKind(other) === 'bus' ? this.lane(place, place.bearing) : 0
      const reach = vehicleKind(other) === 'tram' ? 9 : 4, angle = place.bearing * RADIAN, [px, py] = this.around(place), drift = old?.shift ?? side
      const footing = this.ride(old?.footing, this.stand(px + Math.cos(angle) * drift, py - Math.sin(angle) * drift, angle, reach, reach), elapsed) ?? { z, slope: 0 }
      this.neighbours.set(other.id, { vehicle: other, view: place, footing, shift: old ? old.shift + (side - old.shift) * -Math.expm1(-elapsed / 900) : side })
    }
    for (const id of this.neighbours.keys()) if (!this.state!.vehicles.some((other) => other.id === id)) this.neighbours.delete(id)

    const { clientWidth, clientHeight } = this.canvas
    const key = `${eye.map((v) => v.toFixed(3))},${slope.toFixed(4)},${view.bearing.toFixed(2)},${this.head.yaw.toFixed(4)},${this.head.pitch.toFixed(4)},${this.version},${this.steering.toFixed(1)},${clientWidth},${clientHeight},${this.sharpness},${this.state!.air.rain && !this.still ? Math.floor(time / 33) : 0}`
    if (key === this.drawn || !clientWidth || !clientHeight) { this.pace = { frames: 0, spent: 0 }; return }
    this.drawn = key
    this.keepPace(elapsed)
    this.draw(eye, heading, slope, clientWidth, clientHeight, time)
  }

  private get sharpness() { return Math.min(window.devicePixelRatio || 1, EASE[this.ease].sharp) }
  /** Slow phones get a lighter street rather than a jerky ride. */
  private keepPace(elapsed: number) {
    if (elapsed <= 0 || elapsed > 1_000) return
    this.pace.frames++
    this.pace.spent += elapsed
    if (this.pace.frames < 60) return
    if (this.pace.spent / this.pace.frames > 30 && this.ease < EASE.length - 1) { this.ease++; this.stale = true }
    this.pace = { frames: 0, spent: 0 }
  }

  private draw(eye: Spot, heading: number, slope: number, width: number, height: number, time: number) {
    const { gl, programs, shadow, canvas } = this, w = Math.round(width * this.sharpness), h = Math.round(height * this.sharpness)
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h }
    const angle = cabAngle(w / h), turn = heading + this.head.yaw
    // The driver leans with the vehicle: the head turns within the cab, and the cab follows the slope.
    const seat = pitched(0, 0, 0, heading, slope), head = multiply(gaze(this.head.yaw, this.head.pitch), undone(seat)), own = axes(this.head.yaw, this.head.pitch), [right, up, ahead] = [own.right, own.up, own.ahead].map((way) => aimed(seat, way))
    const outside = moved(multiply(perspective(angle, w / h, .35, 900), head), -eye[0], -eye[1], -eye[2])
    const { night, cloud, rain } = this.state!.air
    // The lamps that matter are those ahead.
    const front = [eye[0] + Math.sin(turn) * 16, eye[1] + Math.cos(turn) * 16], bulbs = night > .01 ? [...this.bulbs].sort((a, b) => Math.hypot(a[0] - front[0], a[1] - front[1]) - Math.hypot(b[0] - front[0], b[1] - front[1])) : []
    const lamps = new Float32Array(32)
    bulbs.slice(0, 8).forEach((bulb, k) => lamps.set([bulb[0] - eye[0], bulb[1] - eye[1], bulb[2] - eye[2], 1], k * 4))
    const breathe = ({ at }: Program) => { gl.uniform3f(at('u_air'), night, cloud, rain) }
    const start = (one: Program) => {
      const { program, at } = one
      gl.useProgram(program)
      breathe(one)
      gl.uniform3f(at('u_beam'), Math.sin(heading) * .996, Math.cos(heading) * .996, -.087)
      gl.uniform4fv(at('u_lamps'), lamps)
 gl.uniform1i(at('u_shadow'), 0); gl.uniform1i(at('u_stuff'), 3); gl.uniform3f(at('u_eye'), ...eye); gl.uniformMatrix4fv(at('u_matrix'), false, outside); gl.uniformMatrix4fv(at('u_sun'), false, shadow.sun)
    }
    const inTile = ({ at }: Program, tile: Tile) => {
      const [x, y] = this.corner(tile)
      gl.uniform3f(at('u_eye'), eye[0] - x, eye[1] - y, eye[2])
      gl.uniformMatrix4fv(at('u_matrix'), false, moved(outside, x, y, 0))
      gl.uniformMatrix4fv(at('u_sun'), false, moved(shadow.sun, x, y, 0))
    }
    /** Blocks that may be in view: near enough, and not wholly beside or behind. */
    const broad = Math.tan(angle / 2) * w / h, slant = Math.hypot(1, broad), sight = [Math.sin(turn), Math.cos(turn)]
    const show = (blocks: Block[], tile: Tile, land = false) => {
      const [cx, cy] = this.corner(tile)
      const far = ({ x, y }: Block) => Math.hypot((land ? x * tile.size[0] : x) + cx - eye[0], (land ? y * tile.size[1] : y) + cy - eye[1])
      for (const { from, count, x, y, reach: known } of [...blocks].sort((a, b) => far(a) - far(b))) {
        const reach = land ? 170 : known
        const dx = (land ? x * tile.size[0] : x) + cx - eye[0], dy = (land ? y * tile.size[1] : y) + cy - eye[1], ahead = dx * sight[0] + dy * sight[1], aside = Math.abs(dx * sight[1] - dy * sight[0])
        // Looking far up or down brings in what lies at the driver's feet.
        if (Math.hypot(dx, dy) - reach > SIGHT + 60 || Math.hypot(dx, dy) > reach + 40 && (aside - ahead * broad * 1.25) / slant > reach) continue
        if (land) gl.drawElements(gl.TRIANGLES, count, gl.UNSIGNED_SHORT, from * 2)
        else gl.drawArrays(gl.TRIANGLES, from, count)
      }
    }
    const away = (tile: Tile) => { const [x, y] = this.corner(tile); return Math.hypot(x + tile.size[0] / 2 - eye[0], y + tile.size[1] / 2 - eye[1]) }
    // Nearest first: what they hide then costs nothing.
    const tiles = [...this.loaded].sort((a, b) => away(a) - away(b))
    const aerial = ({ at }: Program, { photo, size }: Tile) => {
      gl.uniform1i(at('u_photo'), 2)
      gl.uniform3f(at('u_cover'), size[0], size[1], photo ? 1 : 0)
      gl.bindTexture(gl.TEXTURE_2D, photo ?? this.blank)
    }
    gl.viewport(0, 0, w, h)
    gl.activeTexture(gl.TEXTURE0)
    gl.bindTexture(gl.TEXTURE_2D, shadow.texture)
    gl.disable(gl.CULL_FACE); gl.disable(gl.BLEND)
    gl.enable(gl.DEPTH_TEST)
    gl.depthFunc(gl.LEQUAL)
    gl.depthMask(true)
    gl.clear(gl.DEPTH_BUFFER_BIT)

    // The cab first: it hides nearly half of the picture, which then costs nothing. It keeps the nearest depths to
    // itself, being within arm's reach, with the eyes at the origin.
    gl.depthRange(0, .05)
    const inside = multiply(perspective(angle, w / h, .04, 24), head), { model, body, wheel, screens } = this.cab!
    const paint = (part: Part, place: Matrix) => { gl.uniformMatrix4fv(programs.paint.at('u_model'), false, place); gl.bindVertexArray(part.array); gl.drawArrays(gl.TRIANGLES, 0, part.count) }
    start(programs.paint)
    gl.uniformMatrix4fv(programs.paint.at('u_matrix'), false, inside)
    gl.uniform3f(programs.paint.at('u_eye'), 0, 0, 0)
    gl.uniform1f(programs.paint.at('u_inside'), 1)
    paint(body, seat)
    if (wheel && model.wheel) {
      const { at, tilt } = model.wheel, spin = -this.steering * 9 * RADIAN, c = Math.cos(tilt), s = Math.sin(tilt), cs = Math.cos(spin), ss = Math.sin(spin)
      const tipped = new Float64Array([1, 0, 0, 0, 0, c, s, 0, 0, -s, c, 0, ...at, 1]), turned = new Float64Array([cs, ss, 0, 0, -ss, cs, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1])
      paint(wheel, multiply(seat, multiply(tipped, turned)))
    }
    const board = programs.panel, hang = (texture: WebGLTexture, corner: Spot, across: Spot, down: Spot) => {
      gl.bindTexture(gl.TEXTURE_2D, texture)
      gl.uniform3f(board.at('u_corner'), ...corner); gl.uniform3f(board.at('u_across'), ...across); gl.uniform3f(board.at('u_down'), ...down)
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4)
    }
    start(board)
    gl.uniform1i(board.at('u_picture'), 1)
    gl.uniform1f(board.at('u_shade'), 0)
    gl.uniformMatrix4fv(board.at('u_matrix'), false, multiply(inside, seat))
    gl.activeTexture(gl.TEXTURE1)
    gl.bindVertexArray(this.bare)
    model.screens.forEach(({ corner, across, down }, k) => hang(screens[k], corner, across, down))

    gl.depthRange(.05, 1)
    start(programs.walls)
    for (const tile of tiles) if (tile.walls) { inTile(programs.walls, tile); gl.bindVertexArray(tile.walls.array); show(tile.walls.blocks, tile) }
    start(programs.fences)
    for (const tile of tiles) if (tile.fences) { inTile(programs.fences, tile); gl.bindVertexArray(tile.fences.array); gl.drawArrays(gl.TRIANGLES, 0, tile.fences.count) }
    const neighbours = [...this.neighbours.values()]
      .map(({ vehicle, view, shift, footing }) => {
      const [x, y] = this.around(view!), angle = view!.bearing * RADIAN
      return { vehicle, x: x + Math.cos(angle) * shift, y: y - Math.sin(angle) * shift, angle, ...footing, length: vehicleKind(vehicle) === 'tram' ? 29 : 12 }
    })
    start(programs.paint)
    gl.uniform1f(programs.paint.at('u_inside'), 0)
    if (this.props) paint(this.props, placed(0, 0, 0, 0))
    for (const { vehicle, x, y, z, angle, slope } of neighbours) paint(this.model(vehicle), pitched(x, y, z, angle, slope))
    start(programs.trees)
    for (const { array, count, trees } of this.forests) if (trees) { gl.bindVertexArray(array); gl.drawArraysInstanced(gl.TRIANGLES, 0, count, trees) }

    // The land hides what lies behind a hill, so it keeps its depth; the sky fills what is left.
    start(programs.land)
    gl.activeTexture(gl.TEXTURE2)
    for (const tile of tiles) if (tile.land) { inTile(programs.land, tile); aerial(programs.land, tile); gl.bindVertexArray(tile.land.array); show(this.squares.blocks, tile, true) }
    gl.depthMask(false)
    gl.bindVertexArray(this.bare)
    gl.useProgram(programs.sky.program)
    breathe(programs.sky)
    const tall = Math.tan(angle / 2)
    gl.uniform3f(programs.sky.at('u_right'), right[0] * broad, right[1] * broad, right[2] * broad)
    gl.uniform3f(programs.sky.at('u_up'), up[0] * tall, up[1] * tall, up[2] * tall)
    gl.uniform3f(programs.sky.at('u_ahead'), ahead[0], ahead[1], ahead[2])
    gl.drawArrays(gl.TRIANGLES, 0, 3)

    // Streets are painted on the land layer upon layer, wherever nothing stands in front.
    gl.enable(gl.BLEND)
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA)
    start(programs.ground)
    for (let pass = 0; pass < GROUND_PASSES; pass++) for (const tile of tiles) if (tile.ground?.ranges[pass].length) {
      inTile(programs.ground, tile)
      aerial(programs.ground, tile)
      gl.bindVertexArray(tile.ground.array)
      show(tile.ground.ranges[pass], tile)
    }
    gl.activeTexture(gl.TEXTURE1)
    start(board)
    gl.uniform1i(board.at('u_picture'), 1)
    gl.uniform1f(board.at('u_shade'), .5)
    gl.bindVertexArray(this.bare)
    for (const { x, y, z, angle, slope, length } of neighbours) {
      const s = Math.sin(angle), c = Math.cos(angle), half = length / 2 + .5, climb = Math.tan(slope) * half
      hang(this.blank, [x - c * 1.7 - s * half, y + s * 1.7 - c * half, z - climb + .03], [c * 3.4, -s * 3.4, 0], [s * half * 2, c * half * 2, climb * 2])
    }

    // Names grow with distance, so that a stop can be read before it is reached.
    start(board)
    gl.uniform1f(board.at('u_shade'), 0)
    const flat = [Math.cos(turn), -Math.sin(turn)]
    const seen = this.labels.map((label) => ({ ...label, far: Math.hypot(label.spot[0] - eye[0], label.spot[1] - eye[1]) })).filter(({ far, chosen }) => far > 4 && far < (chosen ? 220 : 130)).sort((a, b) => b.far - a.far)
    for (const { texture, spot, far, chosen } of seen) {
      const size = (chosen ? 2.6 : 2) * Math.max(.8, far / (chosen ? 17 : 24)), high = size * 200 / 640
      hang(texture, [spot[0] - flat[0] * size / 2, spot[1] - flat[1] * size / 2, spot[2] + high], [flat[0] * size, flat[1] * size, 0], [0, 0, -high])
    }
    if (night > .15) {
      // Halos add their light to what is behind them.
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE)
      const rise = aimed(seat, own.up), wide = aimed(seat, own.right), halo = (picture: WebGLTexture, [x, y, z]: Spot, size: number) => hang(picture, [x - (wide[0] - rise[0]) * size / 2, y - (wide[1] - rise[1]) * size / 2, z - (wide[2] - rise[2]) * size / 2], [wide[0] * size, wide[1] * size, wide[2] * size], [-rise[0] * size, -rise[1] * size, -rise[2] * size])
      for (const bulb of bulbs.slice(0, 26)) halo(this.glows[0], bulb, 1.5 + night)
      for (const { x, y, z, angle, length } of neighbours) {
        const s = Math.sin(angle), c = Math.cos(angle), towards = (eye[0] - x) * s + (eye[1] - y) * c > 0 ? 1 : -1, reach = (length / 2 + .15) * towards
        for (const side of [-.85, .85]) halo(this.glows[towards > 0 ? 1 : 2], [x + s * reach + c * side, y + c * reach - s * side, z + .85], towards > 0 ? 1.5 : .8)
      }
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA)
    }
    if (rain) {
      gl.useProgram(programs.rain.program)
      breathe(programs.rain)
      gl.uniform3f(programs.rain.at('u_fall'), this.still ? 0 : time / 1_000 % 600, h, 0)
      gl.bindVertexArray(this.bare)
      gl.drawArrays(gl.TRIANGLES, 0, 3)
    }
    gl.depthMask(true)
    gl.depthRange(0, 1)
    gl.bindVertexArray(null)
  }
}
