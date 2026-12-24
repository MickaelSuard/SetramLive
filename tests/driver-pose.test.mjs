import test from 'node:test'
import assert from 'node:assert/strict'
import { driverPose, vehicleSolids } from '../src/utils/vehicleModels.ts'

const KY = 111_320, KX = KY * Math.cos(48 * Math.PI / 180), at = (x, y) => ({ lat: 48 + y / KY, lng: .2 + x / KX })
/** Rails going north, then turning east 10 m after the middle of the vehicle. */
const bend = (metres) => metres < 10 ? { ...at(0, metres), bearing: 0 } : { ...at(metres - 10, 10), bearing: 90 }
const vehicle = (type, extra = {}) => ({ id: 'v', label: 'v', ...at(0, 0), bearing: 0, route: { type, color: '#c81e1e' }, alongRoute: bend, ...extra })

test('dans un virage, le conducteur du tram regarde la voie devant lui et non le cap du milieu de la rame', () => {
  const pose = driverPose(vehicle('Tram'))
  assert.ok(Math.abs(pose.bearing - 90) < 1, String(pose.bearing))
  assert.ok(Math.abs((pose.lat - 48) * KY - 10) < .1 && (pose.lng - .2) * KX > 2)
})
test('en ligne droite il garde le cap du véhicule', () => {
  const straight = (metres) => ({ ...at(0, metres), bearing: 0 })
  for (const type of ['Tram', 'Bus']) { const { bearing } = driverPose(vehicle(type, { alongRoute: straight })); assert.ok(Math.min(bearing, 360 - bearing) < .5, `${type} ${bearing}`) }
})
test('au bout de la ligne, ou sans tracé connu, il regarde comme le véhicule, depuis l’avant', () => {
  const end = (metres) => ({ ...at(0, Math.min(metres, 5)), bearing: 0 })
  assert.equal(driverPose(vehicle('Bus', { alongRoute: end })).bearing, 0)
  const pose = driverPose(vehicle('Bus', { alongRoute: undefined, bearing: 90 }))
  assert.ok(pose.bearing === 90 && Math.abs((pose.lng - .2) * KX - 4.7) < .05, String((pose.lng - .2) * KX))
})
test('vus de la rue, un bus fait 12 m et un tram environ 29 m', () => {
  for (const [type, length, width] of [['Bus', 12, 2.55], ['Tram', 28.5, 2.65]]) {
    const points = vehicleSolids(vehicle(type), [0, 0]).filter(({ part }) => part === 'body').flatMap(({ ring }) => ring), size = (k) => Math.max(...points.map((p) => p[k])) - Math.min(...points.map((p) => p[k]))
    assert.ok(Math.abs(size(1) - length) < .5 && Math.abs(size(0) - width) < .2, `${type} ${size(1)} ${size(0)}`)
  }
})
