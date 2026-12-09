import test from 'node:test'
import assert from 'node:assert/strict'
import * as motion from '../src/utils/vehicle.ts'

const points = [{lat:48,lng:.2},{lat:48,lng:.201},{lat:48.001,lng:.201}]
test('la trajectoire garde le virage au lieu de couper en diagonale', () => {
  const path = motion.pathBetweenVehiclePoints?.(points, {...points[0], bearing:90}, {...points[2], bearing:0})
  assert.ok(path)
  const mid = path(.5)
  assert.ok(Math.abs(mid.lng - .201) < .000001)
  assert.ok(mid.lat > 48 && mid.lat < 48.001)
  assert.equal(mid.bearing, 0)
})
test('une position trop éloignée ou un chemin à rebours ne sont pas forcés sur le tracé', () => {
  assert.equal(motion.pathBetweenVehiclePoints?.(points, {lat:48,lng:.19}, points[2]), undefined)
  assert.equal(motion.pathBetweenVehiclePoints?.(points, points[2], points[0]), undefined)
})
