import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { pick, Planner, refresh } from '../src/utils/journeys.ts'
import { unpackNetwork } from '../src/utils/networkPack.ts'
import { rideAlarm, rideState } from '../src/utils/ride.ts'
import { readTrip, rideLine, writeTrip } from '../src/utils/trip.ts'
import { metresOnFoot, packStreets, pathOnFoot, standOn, unpackStreets, walkFrom } from '../src/utils/walk.ts'

const at = (iso) => Date.parse(iso) / 1000, NOW = at('2026-12-23T09:00:00Z'), h = (hours, minutes = 0) => hours * 3600 + minutes * 60
const KY = 111_320, KX = KY * Math.cos(48 * Math.PI / 180), place = (x, y = 0) => ({ lat: 48 + y / KY, lng: .2 + x / KX })
/** Lines are lists of stops `name: metres east`, trips are departures with ten metres a second between stops. */
function network(stops, lines) {
  const list = Object.entries(stops).map(([id, at]) => ({ id, name: id, ...place(...[at].flat()), locationType: '0', routeIds: [], transportTypes: [] })), tripsById = {}, tripStopsByTripId = {}, times = []
  for (const [routeId, { calls, starts }] of Object.entries(lines)) { const pattern = calls.map(([stopId], k) => ({ stopId, stationId: stopId, sequence: k, name: stopId, headsign: calls.at(-1)[0] })); starts.forEach((start, k) => { const id = `${routeId}-${k}`; tripsById[id] = { id, routeId, serviceId: 's', timesAt: times.length }; tripStopsByTripId[id] = pattern; for (const [, after] of calls) times.push(start + after) }) }
  return { stops: list, stationStops: list, stopsById: Object.fromEntries(list.map((s) => [s.id, s])), routes: [], routesById: {}, shapes: [], tripShapeIds: {}, tripsById, tripStopsByTripId, timetable: { times: Int32Array.from(times), services: { s: { weekdays: Array(7).fill(true), startDate: '20260101', endDate: '20271231', exceptions: {} } } } }
}
const spot = (n, id) => ({ ...n.stopsById[id], stopId: id }), none = new Map()
const rides = (journey) => journey.legs.filter(({ kind }) => kind === 'ride').map(({ routeId, leaveAt, arriveAt }) => [routeId, (leaveAt - NOW) / 60, (arriveAt - NOW) / 60])
const town = () => network({ A: 0, B: 3000, C: [3100, 0], D: 9000 }, { T1: { calls: [['A', 0], ['B', 600]], starts: [h(10, 5), h(10, 20)] }, 5: { calls: [['C', 0], ['D', 900]], starts: [h(10, 16), h(10, 40)] } })

test('un changement à pied laisse le temps de marcher, et un départ raté passe au suivant', () => {
  const n = town(), [first] = new Planner(n).plan(spot(n, 'A'), spot(n, 'D'), NOW, NOW, none)
  // Off the tram at 10:15, 135 m to walk: the 10:16 is gone.
  assert.deepEqual(rides(first), [['T1', 20, 30], ['5', 40, 55]])
  assert.ok(first.legs.some((leg) => leg.kind === 'walk' && leg.from === 'B' && leg.to === 'C'))
})
test('retards et suppressions du flux changent le trajet', () => {
  const n = town(), planner = new Planner(n), update = (tripId, extra) => new Map([[tripId, { tripId, routeId: '5', canceled: false, stops: [], ...extra }]])
  const late = update('5-0', { stops: [{ stopId: 'C', dueAt: NOW + 25 * 60, skipped: false }, { stopId: 'D', dueAt: NOW + 40 * 60, skipped: false }] })
  const [journey] = planner.plan(spot(n, 'A'), spot(n, 'D'), NOW, NOW, late)
  assert.deepEqual(rides(journey), [['T1', 5, 15], ['5', 25, 40]])
  assert.equal(journey.legs.at(-1).planned, NOW + 16 * 60)
  // Without the 10:40, the tram would only lead to a night at the stop: wait for tomorrow's.
  const [next] = planner.plan(spot(n, 'A'), spot(n, 'D'), NOW, NOW, update('5-1', { canceled: true }))
  assert.deepEqual(rides(next), [['T1', 24 * 60 + 20, 24 * 60 + 30], ['5', 24 * 60 + 40, 24 * 60 + 55]])
})
test('une course ajoutée le jour même est proposée', () => {
  const n = town(), extra = new Map([['TR-1', { tripId: 'TR-1', routeId: '5', canceled: false, stops: [{ stopId: 'A', dueAt: NOW + 120, skipped: false }, { stopId: 'D', dueAt: NOW + 720, skipped: false }] }]])
  assert.deepEqual(rides(new Planner(n).plan(spot(n, 'A'), spot(n, 'D'), NOW, NOW, extra)[0]), [['5', 2, 12]])
})
test('trajet commencé : ses heures suivent le véhicule, celles déjà passées restent', () => {
  const n = town(), [journey] = new Planner(n).plan(spot(n, 'A'), spot(n, 'B'), NOW, NOW, none), now = NOW + 7 * 60
  const later = refresh(n, journey, now, new Map([['T1-0', { tripId: 'T1-0', routeId: 'T1', canceled: false, stops: [{ stopId: 'B', dueAt: NOW + 19 * 60, skipped: false }] }]]))
  assert.deepEqual([rides(later), (later.arriveAt - NOW) / 60, later.leaveAt], [[['T1', 5, 19]], 19, journey.leaveAt])
  // Pas encore parti : un tram en retard laisse partir plus tard.
  const early = refresh(n, journey, NOW - 600, new Map([['T1-0', { tripId: 'T1-0', routeId: 'T1', canceled: false, stops: [{ stopId: 'A', dueAt: NOW + 9 * 60, skipped: false }] }]]))
  assert.equal((early.leaveAt - journey.leaveAt) / 60, 4)
})
test('rien le dimanche : le samedi soir, le trajet du lundi est proposé', () => {
  const n = town(); n.timetable.services.s.weekdays = [false, true, true, true, true, true, true]
  const saturday = at('2026-12-26T21:00:00Z'), [journey] = new Planner(n).plan(spot(n, 'A'), spot(n, 'B'), saturday, saturday, none)
  assert.equal(new Date(journey.legs.find(({ kind }) => kind === 'ride').leaveAt * 1000).toISOString(), '2026-12-28T09:05:00.000Z')
})
test('tout près, on y va à pied', () => {
  const n = town(), journeys = new Planner(n).plan(spot(n, 'B'), spot(n, 'C'), NOW, NOW, none)
  assert.deepEqual([journeys[0].key, journeys[0].rides], ['walk', 0])
})
test('un changement ou une longue marche pour gagner deux minutes ne valent pas la peine', () => {
  const one = (key, leaveAt, arriveAt, rides, walk) => ({ key, leaveAt, arriveAt, rides, walk, legs: [] })
  assert.deepEqual(pick([one('direct', 0, 1200, 1, 60), one('changement', 0, 1080, 2, 60), one('marche', 0, 1100, 1, 900)]).map(({ key }) => key), ['direct'])
  assert.deepEqual(pick([one('direct', 0, 1600, 1, 60), one('changement', 0, 1200, 2, 60)]).map(({ key }) => key).sort(), ['changement', 'direct'])
  assert.deepEqual(pick([one('direct', 0, 2400, 1, 60), one('changement', 0, 1200, 2, 60)]).map(({ key }) => key), ['changement'])
})

// Two banks and one bridge, 500 m away.
const streets = unpackStreets(packStreets((() => {
  const points = [[0, 0], [500, 0], [500, 50], [0, 50]].map(([x, y]) => place(x, y)).map(({ lat, lng }) => [Math.round(lat * 1e5), Math.round(lng * 1e5)]), nodes = []
  points.forEach(([lat, lng], k) => nodes.push(lat - (points[k - 1]?.[0] ?? 0), lng - (points[k - 1]?.[1] ?? 0)))
  return { nodes, lines: [[0, 1], [1, 1], [1, 1]] }
})()))
test('la marche passe par le pont, pas à travers la rivière', () => {
  const from = standOn(streets, place(0, 0)), to = standOn(streets, place(0, 50)), reach = walkFrom(streets, from, 3000), metres = metresOnFoot(streets, reach, to)
  assert.ok(Math.abs(metres - 1050) < 5, String(metres))
  const path = pathOnFoot(streets, reach, to)
  assert.ok(path.some(({ lng }) => (lng - .2) * KX > 495))
  assert.equal(metresOnFoot(streets, walkFrom(streets, from, 300), to), Infinity)
})
test('une rue en boucle se quitte par ses deux bouts, sans tourner en rond', () => {
  const read = unpackStreets(readFileSync(new URL('../public/marche.bin', import.meta.url))), sizes = []
  for (let k = 0; k < 400; k++) { const from = standOn(read, { lat: 47.95 + (k % 20) * .005, lng: .14 + Math.floor(k / 20) * .006 }), to = from && standOn(read, { lat: 47.952 + (k % 20) * .005, lng: .143 + Math.floor(k / 20) * .006 }); if (to) { const reach = walkFrom(read, from, 1500); if (Number.isFinite(metresOnFoot(read, reach, to))) sizes.push(pathOnFoot(read, reach, to).length) } }
  assert.ok(sizes.length > 100 && Math.max(...sizes) < 1500, `${sizes.length} ${Math.max(...sizes)}`)
})
test('un arrêt derrière la rivière est trop loin, même à 50 m', () => {
  const n = network({ A: 0, B: [0, 50], D: [4000, 50] }, { 5: { calls: [['B', 0], ['D', 600]], starts: [h(10, 10), h(10, 40)] } })
  const [journey] = new Planner(n, streets).plan(spot(n, 'A'), spot(n, 'D'), NOW, NOW, none)
  assert.equal(journey.legs[0].kind, 'walk')
  assert.ok(journey.legs[0].metres > 1000 && journey.leaveAt >= NOW, String(journey.legs[0].metres))
  assert.equal(rides(journey)[0][1], 40)
})
test('le plan piéton livré couvre tous les arrêts', () => {
  const read = unpackStreets(readFileSync(new URL('../public/marche.bin', import.meta.url))), { network: real } = unpackNetwork(readFileSync(new URL('../public/reseau.bin', import.meta.url)))
  const far = real.stops.filter((stop) => !((standOn(read, stop)?.off ?? 999) < 60))
  assert.deepEqual(far.map(({ name }) => name), [])
})
test('sur le vrai réseau, le tracé d’un trajet va de son arrêt de montée à celui de descente', () => {
  const { network: real } = unpackNetwork(readFileSync(new URL('../public/reseau.bin', import.meta.url))), id = Object.keys(real.tripsById).find((one) => real.tripsById[one].routeId === 'T1'), calls = real.tripStopsByTripId[id].slice(3, 9)
  const line = rideLine(real, { tripId: id, calls: calls.map((stop) => ({ stop, at: 0 })) }), gap = (a, b) => Math.hypot((a.lat - b.lat) * KY, (a.lng - b.lng) * KX)
  assert.ok(gap(line[0], real.stopsById[calls[0].stopId]) < 70 && gap(line.at(-1), real.stopsById[calls.at(-1).stopId]) < 70 && line.length > 5)
})
test('l’adresse d’un trajet garde ses deux bouts, jamais la position du visiteur', () => {
  const asked = { from: { kind: 'me' }, to: { kind: 'stop', id: 'PLA_X' } }
  assert.equal(writeTrip(asked), 'moi~a.PLA_X')
  assert.deepEqual(readTrip('moi~a.PLA_X'), asked)
  assert.deepEqual(readTrip(writeTrip({ to: { kind: 'place', lat: 48.00612, lng: .19 } })), { from: undefined, to: { kind: 'place', lat: 48.00612, lng: .19 } })
  for (const text of ['', '~', 'x~p.1', 'p.a,b~a.']) assert.deepEqual(readTrip(text), { from: undefined, to: undefined })
})

const calls = ['a', 'b', 'c', 'd'].map((stopId, sequence) => ({ stopId, stationId: stopId, sequence, name: stopId })), ride = { vehicleId: '1', tripId: 't', stop: calls[2], since: 0 }
test('à bord : le signal vient un arrêt avant, puis l’arrivée', () => {
  const seen = (from, extra = {}) => rideState(ride, { id: '1', tripId: 't', upcomingStops: calls.slice(from), ...extra }, 100, 200)
  assert.deepEqual([seen(0), seen(2), seen(3)], [{ step: 'riding', left: 3 }, { step: 'next', left: 1 }, { step: 'arrived' }])
  assert.deepEqual(rideState({ ...ride, hops: 1 }, { id: '1', tripId: 't', upcomingStops: calls }, 100, 200), { step: 'riding', left: 1 }, 'réglé depuis un trajet : les arrêts avant la montée ne comptent pas')
  assert.deepEqual(rideState({ ...ride, near: true }, { id: '1', tripId: 'autre' }, 100, 200), { step: 'arrived' }, 'terminus : il repart aussitôt')
  assert.deepEqual(seen(0, { tripId: 'autre' }), { step: 'changed' }, 'renvoyé ailleurs en route : ce n’est pas une arrivée')
  assert.deepEqual(rideState(ride, { id: '1', tripId: 'autre' }, 150, 200), { step: 'arrived' })
  assert.deepEqual([seen(0, { tripId: undefined }), rideState({ ...ride, near: true }, { id: '1' }, 100, 200)], [{ step: 'lost' }, { step: 'next' }], 'course perdue un moment')
  assert.deepEqual(rideState(ride, { id: '1', tripId: 't' }, 100, 200), { step: 'riding' }, 'arrêts pas encore connus')
})
test('à bord, sans signal : on le dit, puis l’heure prévue fait foi', () => {
  assert.deepEqual([rideState(ride, undefined, 100, 200), rideState(ride, undefined, 300, 200), rideState(ride, undefined, 300)], [{ step: 'lost' }, { step: 'arrived' }, { step: 'lost' }])
  assert.deepEqual([[{ step: 'riding' }, 100], [{ step: 'lost' }, 50], [{ step: 'lost' }, 100], [{ step: 'next' }, 0], [{ step: 'arrived' }, 0], [{ step: 'changed' }, 0]].map(([state, now]) => rideAlarm(state, now, 200)), [undefined, undefined, 'soon', 'soon', 'soon', 'changed'])
})
