import test from 'node:test'
import assert from 'node:assert/strict'
import { centerKeeping } from '../src/utils/cameraFollow.ts'

const vehicle = { lat: 48.004, lng: .198 }
/** Screen position of the vehicle, in pixels from the middle, for a map centred on `center`. */
function screen(center, { zoom, bearing, pitch }, height) {
  const world = 512 * 2 ** zoom, y = lat => .5 - Math.log(Math.tan(Math.PI / 4 + lat * Math.PI / 360)) / (2 * Math.PI)
  const east = (vehicle.lng - center.lng) / 360 * world, south = (y(vehicle.lat) - y(center.lat)) * world
  const b = bearing * Math.PI / 180, p = pitch * Math.PI / 180, camera = 1.5 * height
  const right = east * Math.cos(b) + south * Math.sin(b), down = -east * Math.sin(b) + south * Math.cos(b)
  const depth = camera / (camera - down * Math.sin(p))
  return [right * depth, down * Math.cos(p) * depth]
}
test('le véhicule suivi reste au même endroit de l’écran, quels que soient le zoom, la rotation et l’inclinaison', () => {
  for (const zoom of [12, 15.5, 19]) for (const bearing of [-170, -18, 0, 90]) for (const pitch of [0, 53, 65]) for (const lift of [0, 180]) {
    const view = { zoom, bearing, pitch }, [x, y] = screen(centerKeeping(vehicle, lift, view, 844), view, 844)
    assert.ok(Math.abs(x) < .01 && Math.abs(y + lift) < .01, `${JSON.stringify(view)} : ${x}, ${y}`)
  }
})
