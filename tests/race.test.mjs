import test from 'node:test'
import assert from 'node:assert/strict'
import { distancesAlong, raceStandings } from '../src/utils/race.ts'

const KM = 1 / 111.32, now = 100_000
const at = (km, side = 0) => ({ lat: 48 + km * KM, lng: .2 + side * KM / Math.cos(48 * Math.PI / 180) })
const stop = (id) => ({ stopId: id, stationId: id, sequence: 0, name: id })
function race(times, extra = {}) {
  const ids = times.map((_, i) => `s${i}`)
  return raceStandings({
    tripStopsByTripId: { t: ids.map(stop) }, tripShapeIds: { t: 'f' }, stopsById: Object.fromEntries(ids.map((id, i) => [id, at(i)])),
    shapes: [{ id: 'f', routeId: 'r', points: [at(0), at(2.5), at(9)] }],
  }, [{ id: 'v', label: 'v', tripId: 't', ...at(1), ...extra }], new Map([['t', { tripId: 't', canceled: false, stops: ids.map((stopId, i) => ({ stopId, dueAt: now + times[i], skipped: false })) }]]), now)
}
test('la moyenne va du départ au dernier arrêt passé, le long du trajet', () => {
  const [racer] = race([-600, -400, -200, 100])
  assert.ok(Math.abs(racer.km - 2) < .01 && Math.abs(racer.kmh - 18) < .1, JSON.stringify(racer))
})
test('un trajet trop court ou un signal perdu ne se classe pas', () => {
  assert.equal(race([-200, -100, -10, 100]).length, 0)
  assert.equal(race([-900, -400, 100, 200]).length, 0)
  assert.equal(race([-600, -400, -200, 100], { signalLost: true }).length, 0)
})
test('sur un aller-retour dans la même rue, chaque arrêt compte dans l’ordre', () => {
  const [a, b, c] = distancesAlong([at(0), at(3), at(0)], [at(1), at(2.9), at(1)])
  assert.ok(Math.abs(a - 1000) < 5 && Math.abs(b - 2900) < 5 && Math.abs(c - 5000) < 5, `${a} ${b} ${c}`)
  assert.equal(distancesAlong([at(0), at(3)], [at(1, 1)]), undefined)
})
