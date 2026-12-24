import type { AnimatedVehicle } from '../hooks/useAnimatedVehicles'
import type { LatLng, StaticNetwork, Stop } from '../types/transit'
import { CELL, cellsAround, STRIDE } from '../utils/buildings'
import type { Block } from '../utils/buildings'
import { AHEAD, cabAngle, glide } from '../utils/cabCamera'
import type { CabView, Look } from '../utils/cabCamera'
import { cellMetres, GROUND_PASSES, GROUND_STRIDE, kerbBerth, laneShift, nearestStreet, PLATFORM, platformBerth } from '../utils/streets'
import type { Point, Street, Tree } from '../utils/streets'
import { driverPose, vehicleKind, vehicleSolids } from '../utils/vehicleModels'
import type { CabTile } from '../workers/cabWorker'
import { axes, gaze, moved, multiply, perspective, placed, sunlight } from './math'
import type { Matrix } from './math'
import { busCab, busStop, lamp, Paint, PAINT_STRIDE, platform, tramCab, trees, vehicleMesh, wirePole } from './models'
import type { Cab, Mesh, Spot } from './models'
import { servicePicture, speedPicture, stopPicture } from './pictures'
import type { Dash } from './pictures'
import { BUILDING_SHADER, DEPTH_SHADER, GROUND_SHADER, PAINT_SHADER, PANEL_SHADER, SKY, TREE_SHADER } from './shaders'

/** Metres. What the haze leaves visible, what is kept loaded, and where trees, poles and stops are drawn. */
const SIGHT = 480
const KEEP = 1_300
const DETAIL = 230
/** Beyond this, a tree is a few leaves on a stick. */
const CLOSE = 60
/** The street furniture and the shadows are prepared again after this much travel. */
const REFRESH = 22
const SHADOW = { size: 2_048, half: 120, depth: 240 }

type Part = { array: WebGLVertexArrayObject; buffer: WebGLBuffer; count: number }
type Track = { line: Point[] }
type Tile = { key: string; corner: LatLng; ground?: Part & { ranges: Block[][] }; walls?: Part & { blocks: Block[] }; streets: Street[]; tracks: Track[]; trees: Tree[]; at: (place: LatLng) => Point }
type Program = { program: WebGLProgram; at: (name: string) => WebGLUniformLocation | null }
type Label = { texture: WebGLTexture; spot: Spot; chosen: boolean }
type Neighbour = { vehicle: AnimatedVehicle; view?: CabView; shift: number }
export type CabState = { vehicles: readonly AnimatedVehicle[]; id: string; late?: number; time: string }

const ATTRIBUTES = ['a_pos', 'a_normal', 'a_colour', 'a_uv', 'a_params', 'a_kind', 'a_tree']
const RADIAN = Math.PI / 180

/** The street as the driver sees it, and the cab around. Draws only when something has changed. */
export class CabScene {
  private gl: WebGL2RenderingContext
  private programs: Record<'sky' | 'ground' | 'walls' | 'paint' | 'trees' | 'panel' | 'depth', Program>
  private canvas: HTMLCanvasElement
  private network?: StaticNetwork
  private onReady: () => void
  private tiles = new Map<string, Tile | 'coming' | 'none'>()
  private stop = new AbortController()
  private worker = new Worker(new URL('../workers/cabWorker.ts', import.meta.url), { type: 'module' })
  /** Street furniture pictures use the second texture unit; the first one always holds the shadows. */
  private blank: WebGLTexture
  private raf = 0
  private previous = 0
  private state?: CabState
  private next?: string
  private view?: CabView
  private shift?: number
  private head: Look = AHEAD
  private drawn = ''
  private version = 0
  private announced = false
  private anchor?: LatLng
  private stale = true
  private sheltered = new Set<string>()
  private cab?: { kind: 'bus' | 'tram'; model: Cab; body: Part; wheel?: Part; screens: WebGLTexture[] }
  private dash = ''
  private steering = 0
  private props?: Part
  private forests: Array<Part & { instances: WebGLBuffer; trees: number; index: number }> = []
  private labels: Label[] = []
  private names = new Map<string, WebGLTexture>()
  private models = new Map<string, Part>()
  private neighbours = new Map<string, Neighbour>()
  private shadow: { frame: WebGLFramebuffer; texture: WebGLTexture; sun: Matrix }
  private bare: WebGLVertexArrayObject
  private sharpness = Math.min(window.devicePixelRatio || 1, 2)
  private pace = { frames: 0, spent: 0 }

  /** Throws when the device cannot draw it. */
  constructor(canvas: HTMLCanvasElement, network: StaticNetwork | undefined, onReady: () => void) {
    const gl = canvas.getContext('webgl2', { antialias: true, alpha: false, powerPreference: 'high-performance' })
    if (!gl) throw new Error('WebGL 2 absent')
    this.gl = gl
    this.canvas = canvas
    this.network = network
    this.onReady = onReady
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
    this.programs = { sky: compile(SKY), ground: compile(GROUND_SHADER), walls: compile(BUILDING_SHADER), paint: compile(PAINT_SHADER), trees: compile(TREE_SHADER), panel: compile(PANEL_SHADER), depth: compile(DEPTH_SHADER) }
    this.bare = gl.createVertexArray()
    const texture = gl.createTexture(), frame = gl.createFramebuffer()
    gl.bindTexture(gl.TEXTURE_2D, texture)
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.DEPTH_COMPONENT24, SHADOW.size, SHADOW.size)
    for (const [name, value] of [[gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE], [gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, name, value)
    gl.bindFramebuffer(gl.FRAMEBUFFER, frame)
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, texture, 0)
    gl.drawBuffers([gl.NONE])
    gl.bindFramebuffer(gl.FRAMEBUFFER, null)
    this.shadow = { frame, texture, sun: sunlight(0, 0, SHADOW.half, SHADOW.depth) }
    const models = trees()
    this.forests = [models.broad, models.conifer, models.bush, models.far].map((mesh, index) => {
      const part = this.painted(mesh), instances = gl.createBuffer()
      gl.bindVertexArray(part.array)
      gl.bindBuffer(gl.ARRAY_BUFFER, instances)
      gl.enableVertexAttribArray(6)
      gl.vertexAttribPointer(6, 4, gl.FLOAT, false, 16, 0)
      gl.vertexAttribDivisor(6, 1)
      gl.bindVertexArray(null)
      return { ...part, instances, trees: 0, index }
    })
    fetch('/rues/abris.json', { signal: this.stop.signal }).then((response) => response.json()).then((ids: string[]) => { this.sheltered = new Set(ids); this.stale = true }).catch(() => undefined)
    this.worker.onmessage = ({ data }: MessageEvent<CabTile>) => this.receive(data)
    this.blank = gl.createTexture()
    gl.activeTexture(gl.TEXTURE1)
    gl.bindTexture(gl.TEXTURE_2D, this.blank)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4))
    this.raf = requestAnimationFrame(this.tick)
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

  private ready() { return [...this.tiles.values()].filter((tile): tile is Tile => typeof tile === 'object') }

  private receive({ key, ground, walls, streets, tracks, trees }: CabTile) {
    if (this.tiles.get(key) !== 'coming') return
    const { FLOAT, BYTE, UNSIGNED_BYTE } = this.gl, [i, j] = key.split('_').map(Number)
    this.tiles.set(key, !ground && !walls ? 'none' : { key, corner: { lat: i * CELL.lat, lng: j * CELL.lng }, at: cellMetres(i, j), streets, tracks, trees,
      ground: ground && { ...this.upload(ground.data, ground.count, GROUND_STRIDE, [[0, 2, FLOAT, false, 0], [3, 2, FLOAT, false, 8], [5, 4, UNSIGNED_BYTE, false, 16]]), ranges: ground.ranges },
      walls: walls && { ...this.upload(walls.data, walls.count, STRIDE, [[0, 3, FLOAT, false, 0], [3, 2, FLOAT, false, 12], [1, 4, BYTE, true, 20], [2, 4, UNSIGNED_BYTE, true, 24], [4, 4, UNSIGNED_BYTE, false, 28]]), blocks: walls.blocks } })
    this.stale = true
    this.version++
  }

  private fetchAround(place: LatLng) {
    const wanted = cellsAround(place, SIGHT)
    for (const [i, j] of wanted) if (!this.tiles.has(`${i}_${j}`)) { this.tiles.set(`${i}_${j}`, 'coming'); this.worker.postMessage([i, j]) }
    if (!this.announced && cellsAround(place, 60).every(([i, j]) => { const tile = this.tiles.get(`${i}_${j}`); return tile && tile !== 'coming' })) { this.announced = true; this.onReady() }
    if (this.tiles.size <= 6) return
    const kept = new Set(cellsAround(place, KEEP).map(([i, j]) => `${i}_${j}`))
    for (const [key, tile] of this.tiles) if (!kept.has(key)) { if (typeof tile === 'object') { this.free(tile.ground); this.free(tile.walls) } this.tiles.delete(key) }
  }

  /** Distance to the right that puts a bus in its lane, at a place on its published route. */
  private lane(place: LatLng, bearing: number) {
    for (const tile of this.ready()) {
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
    const tiles = this.ready(), paint = new Paint()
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
      const { x, y, towards } = (tram ? platformBerth(lines, p) : kerbBerth(near, p, heading)) ?? { x: p[0], y: p[1], towards: heading - Math.PI / 2 }
      paint.from(x, y, 0, towards)
      if (tram) {
        // A platform stops where a street crosses.
        const reach = [-1, 1].map((side) => {
          let long = 6
          while (long < PLATFORM.length / 2 && [.5, 2.5].every((deep) => { const q: Point = [x + Math.cos(towards) * side * (long + 1) - Math.sin(towards) * deep, y - Math.sin(towards) * side * (long + 1) - Math.cos(towards) * deep], road = nearestStreet(near, q, 9); return !road || road.off > road.street.width / 2 })) long++
          return side * long
        })
        platform(paint, reach[0], reach[1], chosen)
      }
      else busStop(paint, this.sheltered.has(stop.id), chosen)
      taken.push({ x: x - Math.sin(towards) * 1.5, y: y - Math.cos(towards) * 1.5, dx: Math.cos(towards), dy: -Math.sin(towards), long: tram ? 18 : 4, deep: tram ? 3.4 : 3 })
      this.labels.push({ texture: this.nameOf(stop, chosen), spot: [x - Math.sin(towards) * (tram ? 1.9 : 0), y - Math.cos(towards) * (tram ? 1.9 : 0), tram ? 3.5 : 3.05], chosen })
    }
    const free = (x: number, y: number) => taken.every((t) => Math.abs((x - t.x) * t.dx + (y - t.y) * t.dy) > t.long || Math.abs((x - t.x) * t.dy - (y - t.y) * t.dx) > t.deep)

    const lists: number[][] = [[], [], [], []], kinds: Array<Tree['kind']> = ['broad', 'conifer', 'bush']
    for (const tile of tiles) for (const tree of tile.trees) {
      const [x, y] = this.around(tree)
      const reach = tree.kind === 'bush' ? DETAIL * .5 : DETAIL
      if (Math.hypot(x, y) < reach && free(x, y)) lists[tree.kind === 'broad' && Math.hypot(x, y) > CLOSE ? 3 : kinds.indexOf(tree.kind)].push(x, y, tree.height, (tree.lat * 9e4 + tree.lng * 7e4) % 6.283)
    }
    this.forests.forEach((forest) => {
      forest.trees = lists[forest.index].length / 4
      gl.bindBuffer(gl.ARRAY_BUFFER, forest.instances)
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(lists[forest.index]), gl.DYNAMIC_DRAW)
    })

    for (const { line, width, urban, path } of near) {
      if (!urban || path || width < 5) continue
      let along = 0, next = 14, side = 1
      for (let k = 1; k < line.length; k++) {
        const [a, b] = [line[k - 1], line[k]], length = Math.hypot(b[0] - a[0], b[1] - a[1])
        for (; next < along + length; next += 27, side = -side) {
          const t = (next - along) / length, dx = (b[0] - a[0]) / length, dy = (b[1] - a[1]) / length, out = (width / 2 + .7) * side
          const p: Point = [a[0] + (b[0] - a[0]) * t + dy * out, a[1] + (b[1] - a[1]) * t - dx * out]
          if (Math.hypot(...p) > DETAIL * .8 || !free(p[0], p[1]) || (nearestStreet(near.filter((street) => street.line !== line), p, 9)?.off ?? 9) < 6) continue
          lamp(paint.from(p[0], p[1], 0, Math.atan2(-dy * side, dx * side)))
        }
        along += length
      }
    }
    for (const { line } of rails) {
      let along = 0, next = 9
      for (let k = 1; k < line.length; k++) {
        const [a, b] = [line[k - 1], line[k]], length = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, angle = Math.atan2(b[0] - a[0], b[1] - a[1])
        if (Math.min(Math.hypot(...a), Math.hypot(...b)) < DETAIL * .75) {
          paint.from().tube([a[0], a[1], 5.75], [b[0], b[1], 5.75], .011, .011, 0x2c3236, 3)
          paint.tube([a[0], a[1], 6.35], [b[0], b[1], 6.35], .011, .011, 0x2c3236, 3)
          for (; next < along + length; next += 38) {
            const t = (next - along) / length, x = a[0] + (b[0] - a[0]) * t, y = a[1] + (b[1] - a[1]) * t
            const px = x + Math.cos(angle) * 2.6, py = y - Math.sin(angle) * 2.6
            if (free(px, py)) wirePole(paint.from(px, py, 0, angle))
          }
        }
        along += length
        next = Math.max(next, along - 38)
      }
    }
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
    if (this.props) { gl.bindVertexArray(this.props.array); gl.drawArrays(gl.TRIANGLES, 0, this.props.count) }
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
    const { late, time } = this.state!, info: Dash = { speed: vehicle.dwelling ? 0 : Math.round(vehicle.speed ?? 0), next: vehicle.upcomingStops?.[0]?.name, destination: vehicle.destination, line: vehicle.route?.shortName, late, time, tram: kind === 'tram' }
    const key = JSON.stringify(info)
    if (key === this.dash) return
    this.dash = key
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
    this.fetchAround(view)
    this.shift = this.shift === undefined || !this.announced ? target : this.shift + (target - this.shift) * -Math.expm1(-elapsed / 900)
    this.steering += ((bus ? vehicle.steering ?? 0 : 0) - this.steering) * -Math.expm1(-elapsed / 300)
    this.furnish(vehicle)

    const heading = view.bearing * RADIAN, { eye: seat } = this.cab!.model
    if (!this.anchor || this.stale || Math.hypot(...this.around(view)) > REFRESH) this.refresh({ lat: view.lat, lng: view.lng }, heading)
    const [x, y] = this.around(view), aside = this.shift + seat.aside
    const eye: Spot = [x + Math.cos(heading) * aside, y - Math.sin(heading) * aside, seat.height]
    for (const other of this.state!.vehicles) {
      if (other.id === vehicle.id || other.signalLost) continue
      const old = this.neighbours.get(other.id), [ox, oy] = this.around(other)
      if (Math.hypot(ox - eye[0], oy - eye[1]) > 320) { if (old) this.neighbours.delete(other.id); continue }
      const place = glide(old?.view, other, elapsed), side = vehicleKind(other) === 'bus' ? this.lane(place, place.bearing) : 0
      this.neighbours.set(other.id, { vehicle: other, view: place, shift: old ? old.shift + (side - old.shift) * -Math.expm1(-elapsed / 900) : side })
    }
    for (const id of this.neighbours.keys()) if (!this.state!.vehicles.some((other) => other.id === id)) this.neighbours.delete(id)

    const { clientWidth, clientHeight } = this.canvas
    const key = `${eye.map((v) => v.toFixed(3))},${view.bearing.toFixed(2)},${this.head.yaw.toFixed(4)},${this.head.pitch.toFixed(4)},${this.version},${this.steering.toFixed(1)},${clientWidth},${clientHeight},${this.sharpness}`
    if (key === this.drawn || !clientWidth || !clientHeight) { this.pace = { frames: 0, spent: 0 }; return }
    this.drawn = key
    this.keepPace(elapsed)
    this.draw(eye, heading, clientWidth, clientHeight)
  }

  /** Slow phones get fewer pixels rather than a jerky ride. */
  private keepPace(elapsed: number) {
    if (elapsed <= 0 || elapsed > 1_000) return
    this.pace.frames++
    this.pace.spent += elapsed
    if (this.pace.frames < 60) return
    if (this.pace.spent / this.pace.frames > 30 && this.sharpness > .8) this.sharpness = Math.max(.8, this.sharpness * .8)
    this.pace = { frames: 0, spent: 0 }
  }

  private draw(eye: Spot, heading: number, width: number, height: number) {
    const { gl, programs, shadow, canvas } = this, w = Math.round(width * this.sharpness), h = Math.round(height * this.sharpness)
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h }
    const angle = cabAngle(w / h), turn = heading + this.head.yaw, head = gaze(turn, this.head.pitch), { right, up, ahead } = axes(turn, this.head.pitch)
    const outside = moved(multiply(perspective(angle, w / h, .35, 900), head), -eye[0], -eye[1], -eye[2])
    const start = ({ program, at }: Program) => { gl.useProgram(program); gl.uniform1i(at('u_shadow'), 0); gl.uniform3f(at('u_eye'), ...eye); gl.uniformMatrix4fv(at('u_matrix'), false, outside); gl.uniformMatrix4fv(at('u_sun'), false, shadow.sun) }
    const inTile = ({ at }: Program, tile: Tile) => {
      const [x, y] = this.corner(tile)
      gl.uniform3f(at('u_eye'), eye[0] - x, eye[1] - y, eye[2])
      gl.uniformMatrix4fv(at('u_matrix'), false, moved(outside, x, y, 0))
      gl.uniformMatrix4fv(at('u_sun'), false, moved(shadow.sun, x, y, 0))
    }
    /** Blocks that may be in view: near enough, and not wholly beside or behind. */
    const broad = Math.tan(angle / 2) * w / h, slant = Math.hypot(1, broad), sight = [Math.sin(turn), Math.cos(turn)]
    const show = (blocks: Block[], tile: Tile) => {
      const [cx, cy] = this.corner(tile)
      for (const { from, count, x, y, reach } of blocks) {
        const dx = x + cx - eye[0], dy = y + cy - eye[1], ahead = dx * sight[0] + dy * sight[1], aside = Math.abs(dx * sight[1] - dy * sight[0])
        // Looking far up or down brings in what lies at the driver's feet.
        if (Math.hypot(dx, dy) - reach > SIGHT + 60 || Math.hypot(dx, dy) > reach + 40 && (aside - ahead * broad * 1.25) / slant > reach) continue
        gl.drawArrays(gl.TRIANGLES, from, count)
      }
    }
    const tiles = this.ready()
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
    const inside = multiply(perspective(angle, w / h, .04, 24), head), { model, body, wheel, screens } = this.cab!, seat = placed(0, 0, 0, heading)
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
    const neighbours = [...this.neighbours.values()].map(({ vehicle, view, shift }) => {
      const [x, y] = this.around(view!), angle = view!.bearing * RADIAN
      return { vehicle, x: x + Math.cos(angle) * shift, y: y - Math.sin(angle) * shift, angle, length: vehicleKind(vehicle) === 'tram' ? 29 : 12 }
    })
    start(programs.paint)
    gl.uniform1f(programs.paint.at('u_inside'), 0)
    if (this.props) paint(this.props, placed(0, 0, 0, 0))
    for (const { vehicle, x, y, angle } of neighbours) paint(this.model(vehicle), placed(x, y, 0, angle))
    start(programs.trees)
    for (const { array, count, trees } of this.forests) if (trees) { gl.bindVertexArray(array); gl.drawArraysInstanced(gl.TRIANGLES, 0, count, trees) }

    // The sky, then the ground over it: neither leaves a depth behind.
    gl.depthMask(false)
    gl.bindVertexArray(this.bare)
    gl.useProgram(programs.sky.program)
    const tall = Math.tan(angle / 2)
    gl.uniform3f(programs.sky.at('u_right'), right[0] * broad, right[1] * broad, right[2] * broad)
    gl.uniform3f(programs.sky.at('u_up'), up[0] * tall, up[1] * tall, up[2] * tall)
    gl.uniform3f(programs.sky.at('u_ahead'), ahead[0], ahead[1], ahead[2])
    gl.drawArrays(gl.TRIANGLES, 0, 3)

    // The ground is painted layer upon layer, all at the same height, wherever nothing stands in front.
    gl.enable(gl.BLEND)
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA)
    start(programs.ground)
    for (let pass = 0; pass < GROUND_PASSES; pass++) for (const tile of tiles) if (tile.ground?.ranges[pass].length) {
      inTile(programs.ground, tile)
      gl.bindVertexArray(tile.ground.array)
      show(tile.ground.ranges[pass], tile)
    }
    start(board)
    gl.uniform1i(board.at('u_picture'), 1)
    gl.uniform1f(board.at('u_shade'), .5)
    gl.bindVertexArray(this.bare)
    for (const { x, y, angle, length } of neighbours) {
      const s = Math.sin(angle), c = Math.cos(angle), half = length / 2 + .5
      hang(this.blank, [x - c * 1.7 - s * half, y + s * 1.7 - c * half, .02], [c * 3.4, -s * 3.4, 0], [s * half * 2, c * half * 2, 0])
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
    gl.depthMask(true)
    gl.depthRange(0, 1)
    gl.bindVertexArray(null)
  }
}
