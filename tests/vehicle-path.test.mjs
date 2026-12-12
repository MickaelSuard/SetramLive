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

test('un cap GPS en retard ne fait pas quitter une voie de tram non ambiguë', () => {
  const rail = [{lat:48, lng:.2}, {lat:48.002, lng:.2}]
  const from = {lat:48.0005, lng:.2, bearing:310}
  const to = {lat:48.00085, lng:.2, bearing:278}
  const path = motion.pathBetweenVehiclePoints(rail, from, to, { rail: true })
  assert.ok(path)
  assert.equal(path(.5).bearing, 0)
  assert.equal(path(1).bearing, 0)
})

test('un tram immobilisé conserve la géométrie de sa voie entre deux mises à jour', () => {
  const rail = [{lat:48, lng:.2}, {lat:48.0006, lng:.2}, {lat:48.0006, lng:.201}]
  const sample = {lat:48.0006, lng:.20002, bearing:89}
  const path = motion.pathBetweenVehiclePoints(rail, sample, sample, { rail: true })
  assert.ok(path)
  assert.equal(path(.5).lng, sample.lng)
  assert.equal(path(.5).lat, sample.lat)
  assert.ok(path(.5).alongRoute(-12).lat < path(.5).alongRoute(12).lat)
})

test('un tram ne part pas en ligne droite si sa voie est absente', () => {
  const sample = {lat:48, lng:.2, bearing:90, speed:20, timestamp:1800000000, status:'En route'}
  const result = motion.predictFirstPosition(sample, sample.timestamp * 1000, 10000, undefined, true)
  assert.equal(result.lat, sample.lat)
  assert.equal(result.lng, sample.lng)
})

test('un état arrêt contradictoire ne bloque pas la progression sur une voie connue', () => {
  const sample = {lat:48, lng:.2, bearing:90, speed:14, timestamp:1800000000, status:'À l’arrêt'}
  const rail = [sample, {lat:48, lng:.202}]
  assert.ok(motion.predictFirstPosition(sample, sample.timestamp * 1000, 12000, rail, true).lng > sample.lng)
  assert.equal(motion.predictFirstPosition({...sample, speed:0}, sample.timestamp * 1000, 12000, rail, true).lng, sample.lng)
})

test('hors du tracé fiable, le cap du tram suit deux relevés confirmés sans pivoter à l’arrêt', () => {
  const first = {lat:48, lng:.2, bearing:0}
  const second = {lat:48.0002, lng:.2, bearing:285}
  assert.equal(motion.tramFallbackBearing?.(first, second, 340), 0)
  assert.equal(motion.tramFallbackBearing?.(second, {...second, bearing:190}, 12), 12)
})

test('un cap GPS incohérent ne fait pas couper un virage de bus si les deux points sont proches du même tracé', () => {
  const start = {...points[0], bearing:0}, end = {...points[2], bearing:180}
  const path = motion.pathBetweenVehiclePoints(points, start, end)
  assert.ok(path)
  assert.ok(Math.abs(path(.5).lng - .201) < .000001)
  assert.equal(path(1).bearing, 0)
  assert.equal(motion.pathBetweenVehiclePoints(points, end, start), undefined)
})

test('un bus signalé à l’arrêt mais roulant peut avancer sur un tracé confirmé', () => {
  const now = 1800000000000
  const bus = {...points[0], bearing:90, timestamp:now / 1000, speed:14, stopStatus:'stopped', status:'À l’arrêt'}
  assert.ok(motion.predictFirstPosition(bus, now, 5000, points).lng > bus.lng)
  assert.equal(motion.predictFirstPosition(bus, now, 5000).lng, bus.lng)
  assert.equal(motion.predictFirstPosition({...bus, speed:0}, now, 5000, points).lng, bus.lng)
})
