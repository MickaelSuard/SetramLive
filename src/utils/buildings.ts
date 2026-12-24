import earcut from 'earcut'
import type { LatLng } from '../types/transit'

/** Files of about 1.1 km by 1.1 km, named after their south-west corner. */
export const CELL = { lat: .01, lng: .015 }
/** Buildings are filed by their middle and may stick out of their cell. */
const MARGIN = .3
const SPAN = 1 + 2 * MARGIN

export type Building = {
  ring: LatLng[]
  /** Sides against a neighbour: no windows. */
  blind: boolean[]
  /** Metres from the ground to the gutter, and from there to the ridge. */
  eave: number
  rise: number
  /** Direction of the ridge, in radians from the east, between 0 and π. */
  ridge: number
  floors: number
  /** First digit of the land registry codes; 0 when unknown. */
  wall: number
  roof: number
  usage: number
  era: number
}

export function encodeBuildings(buildings: readonly Building[], i: number, j: number) {
  const view = new DataView(new ArrayBuffer(2 + buildings.reduce((size, { ring }) => size + 8 + ring.length * 4, 0)))
  let at = 2
  view.setUint16(0, buildings.length)
  for (const { ring, blind, eave, rise, ridge, floors, wall, roof, usage, era } of buildings) {
    view.setUint16(at, Math.min(65_535, Math.round(eave * 10)))
    view.setUint8(at + 2, Math.min(255, Math.round(rise * 10)))
    view.setUint8(at + 3, Math.floor(ridge / Math.PI * 256) % 256)
    view.setUint8(at + 4, Math.min(63, floors))
    view.setUint8(at + 5, wall << 4 | roof)
    view.setUint8(at + 6, usage << 4 | era)
    view.setUint8(at + 7, ring.length)
    at += 8
    ring.forEach(({ lat, lng }, k) => {
      const x = Math.round(Math.max(0, Math.min(1, (lng / CELL.lng - j + MARGIN) / SPAN)) * 32_767)
      const y = Math.round(Math.max(0, Math.min(1, (lat / CELL.lat - i + MARGIN) / SPAN)) * 65_535)
      view.setUint16(at, x << 1 | Number(blind[k]))
      view.setUint16(at + 2, y)
      at += 4
    })
  }
  return new Uint8Array(view.buffer)
}

export function decodeBuildings(buffer: ArrayBuffer, i: number, j: number): Building[] {
  const view = new DataView(buffer)
  let at = 2
  return Array.from({ length: view.getUint16(0) }, () => {
    const materials = view.getUint8(at + 5), kind = view.getUint8(at + 6), size = view.getUint8(at + 7)
    const building: Building = { ring: [], blind: [], eave: view.getUint16(at) / 10, rise: view.getUint8(at + 2) / 10, ridge: (view.getUint8(at + 3) + .5) / 256 * Math.PI,
      floors: view.getUint8(at + 4), wall: materials >> 4, roof: materials & 15, usage: kind >> 4, era: kind & 15 }
    at += 8
    for (let k = 0; k < size; k++, at += 4) {
      const x = view.getUint16(at)
      building.blind.push(Boolean(x & 1))
      building.ring.push({ lng: ((x >> 1) / 32_767 * SPAN - MARGIN + j) * CELL.lng, lat: (view.getUint16(at + 2) / 65_535 * SPAN - MARGIN + i) * CELL.lat })
    }
    return building
  })
}

type Colour = readonly [number, number, number]
// Le Mans: pale limestone, brick, and render in creams and greys.
const WALLS: Record<number, Colour[]> = {
  1: [[222, 208, 180], [213, 199, 172], [228, 216, 192]], 2: [[186, 160, 126], [176, 150, 120]], 3: [[205, 203, 196], [217, 214, 206], [190, 190, 186]],
  4: [[168, 94, 72], [178, 106, 82], [156, 86, 68]], 6: [[142, 106, 74], [120, 92, 68]], 0: [[226, 216, 198], [234, 228, 216], [216, 204, 184], [222, 212, 206], [208, 206, 198]],
}
const ROOFS: Record<number, Colour[]> = {
  1: [[158, 86, 62], [146, 78, 58], [170, 98, 72]], 2: [[74, 82, 94], [66, 74, 86], [84, 91, 101]], 3: [[142, 152, 158], [156, 164, 168]], 4: [[168, 166, 160], [180, 177, 170]],
}
/** x, y, z in metres from the cell's corner, then position on the wall in bays and floors. */
export const STRIDE = 32

/** Triangles for a whole cell, ready for the graphics card. Layout: 3 floats, 2 floats, normal (4 bytes), colour and kind (4), bay width, floor height, floors, seed (4). */
export function buildingMesh(buildings: readonly Building[], i: number, j: number) {
  const north = 111_320, east = north * Math.cos((i + .5) * CELL.lat * Math.PI / 180)
  let capacity = 4_096, count = 0
  let bytes = new Uint8Array(capacity * STRIDE), view = new DataView(bytes.buffer)
  const vertex = (x: number, y: number, z: number, u: number, v: number, normal: readonly number[], colour: Colour, kind: number, params: readonly number[]) => {
    if (count === capacity) {
      const larger = new Uint8Array((capacity *= 2) * STRIDE)
      larger.set(bytes)
      bytes = larger
      view = new DataView(bytes.buffer)
    }
    const at = count++ * STRIDE
    view.setFloat32(at, x, true); view.setFloat32(at + 4, y, true); view.setFloat32(at + 8, z, true)
    view.setFloat32(at + 12, u, true); view.setFloat32(at + 16, v, true)
    for (let k = 0; k < 3; k++) { view.setInt8(at + 20 + k, Math.round(normal[k] * 127)); view.setUint8(at + 24 + k, colour[k]) }
    view.setUint8(at + 27, kind)
    for (let k = 0; k < 4; k++) view.setUint8(at + 28 + k, Math.max(0, Math.min(255, Math.round(params[k]))))
  }

  for (const building of buildings) {
    const { eave, rise, usage } = building
    const ring = building.ring.map(({ lat, lng }) => [(lng - j * CELL.lng) * east, (lat - i * CELL.lat) * north])
    const seed = Math.abs(Math.round(ring[0][0] * 7.3 + ring[0][1] * 13.7)) % 251
    const pick = (list: Colour[]) => list[seed % list.length]
    const wall = pick(WALLS[building.wall] ?? WALLS[0]), roof = pick(ROOFS[building.roof] ?? (rise ? ROOFS[2] : ROOFS[4]))
    const sin = Math.sin(building.ridge), cos = Math.cos(building.ridge)
    const across = ([x, y]: number[]) => y * cos - x * sin
    const all = ring.map(across), middle = (Math.min(...all) + Math.max(...all)) / 2, half = Math.max(.5, (Math.max(...all) - Math.min(...all)) / 2)
    const top = (point: number[]) => eave + rise * (1 - Math.min(1, Math.abs(across(point) - middle) / half))
    const plain = usage === 3 || usage === 4 || usage === 6 || usage === 7
    let floors = building.floors || Math.max(1, Math.round(eave / 2.9))
    while (floors > 1 && eave / floors < 2.35) floors--
    while (!plain && usage !== 5 && eave / floors > 4.2) floors++
    const storey = eave / floors

    ring.forEach((a, k) => {
      const b = ring[(k + 1) % ring.length], length = Math.hypot(b[0] - a[0], b[1] - a[1])
      if (length < .05) return
      const normal = [(b[1] - a[1]) / length, (a[0] - b[0]) / length, 0]
      const bays = building.blind[k] || plain || usage === 5 || length < 1.9 ? 0 : Math.max(1, Math.floor(length / 2.75))
      const params = [bays ? Math.min(12, length / bays) * 20 : 0, Math.min(12, storey) * 20, floors, seed]
      // A side that crosses the ridge line becomes a gable.
      const da = across(a) - middle, db = across(b) - middle, stops = [0]
      if (rise && da * db < 0) stops.push(da / (da - db))
      stops.push(1)
      for (let s = 1; s < stops.length; s++) {
        const [t, w] = [stops[s - 1], stops[s]]
        const p = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t], q = [a[0] + (b[0] - a[0]) * w, a[1] + (b[1] - a[1]) * w], hp = top(p), hq = top(q), n = bays || length / 2.75
        const corner = (c: number[], r: number, z: number) => vertex(c[0], c[1], z, r * n, z / storey, normal, wall, usage === 2 ? 2 : 1, params)
        corner(p, t, 0); corner(q, w, 0); corner(q, w, hq); corner(p, t, 0); corner(q, w, hq); corner(p, t, hp)
      }
    })

    for (const side of rise ? [-1, 1] : [0]) {
      const part: number[][] = []
      ring.forEach((a, k) => {
        const b = ring[(k + 1) % ring.length], da = (across(a) - middle) * side, db = (across(b) - middle) * side
        if (da >= 0) part.push(a)
        if (da * db < 0) { const t = da / (da - db); part.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]) }
      })
      if (part.length < 3) continue
      const slope = rise / half, steep = Math.hypot(1, slope), normal = [-sin * side * slope / steep, cos * side * slope / steep, 1 / steep]
      for (const index of earcut(part.flat())) {
        const p = part[index]
        vertex(p[0], p[1], top(p), p[0] * cos + p[1] * sin, Math.abs(across(p) - middle) * steep, normal, roof, 0, [0, 0, rise ? 1 : 0, seed])
      }
    }
  }
  return { data: bytes.subarray(0, count * STRIDE), count }
}

/** Cells to have ready around a point. */
export function cellsAround({ lat, lng }: LatLng, metres: number) {
  const dy = metres / 111_320, dx = dy / Math.cos(lat * Math.PI / 180), cells: Array<[number, number]> = []
  for (let i = Math.floor((lat - dy) / CELL.lat); i <= Math.floor((lat + dy) / CELL.lat); i++)
    for (let j = Math.floor((lng - dx) / CELL.lng); j <= Math.floor((lng + dx) / CELL.lng); j++) cells.push([i, j])
  return cells
}
