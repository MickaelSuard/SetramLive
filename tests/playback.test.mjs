import test from 'node:test'
import assert from 'node:assert/strict'
import { advance, drawnVehicle, receiveFix } from '../src/utils/playback.ts'
import { layCourse, layStops, whereNow } from '../src/utils/course.ts'
import { NO_PACE, readPace } from '../src/utils/pace.ts'
import { feedNow, observeFeed } from '../src/utils/feedClock.ts'

const line = (metres) => ({ lat: 48 + metres / 111_320, lng: .2 })
const shape = { id: 's', routeId: '5', points: [line(0), line(5566)] }
const names = ['Départ', 'Gare', 'Préfecture', 'Terminus'], calls = names.map((name, i) => ({ stopId: name, stationId: name, sequence: i + 1, name }))
/** Stops at 0, 1000, 2000 and 5566 m, 7 m/s in between, 10 s at each. */
const network = { stopsById: Object.fromEntries([0, 1000, 2000, 5566].map((m, i) => [names[i], line(m)])), tripStopsByTripId: { t: calls }, tripsById: { t: { id: 't' } }, timetable: { times: [], services: {} } }
const pace = { at: () => 1 / 7, stay: () => 10 }
const free = layCourse(shape.points, false, pace), withStops = layCourse(shape.points, false, pace, network, 't')
const metres = vehicle => (vehicle.lat - 48) * 111_320
const bus = (seconds, m, extra = {}) => ({ id: '1', label: '1', tripId: 't', route: { type: 'Bus' }, ...line(m), bearing: 0, speed: 25, timestamp: 1000 + seconds, ...extra })
/** `AGE` seconds pass between a fix and its arrival, as with the real feed. */
const AGE = 10
function play(fixes, seconds, { course = free, geometry = shape, from = 0 } = {}) {
  let timeline; const drawn = [], queue = [...fixes]
  for (let ms = from * 1000; ms < (from + seconds) * 1000; ms += 50) {
    while (queue.length && queue[0].timestamp + AGE <= 1000 + ms / 1000) timeline = receiveFix(timeline, queue.shift(), 1_000_000 + ms, 's', geometry, course)
    if (!timeline) continue
    advance(timeline, 1_000_000 + ms, 50)
    if (ms % 1000 === 0) { const vehicle = drawnVehicle(timeline); drawn.push({ at: ms / 1000, m: metres(vehicle), vehicle, jumps: timeline.jumps }) }
  }
  return drawn
}
const steady = Array.from({ length: 30 }, (_, i) => bus(i * 10, i * 70))
const forward = drawn => drawn.slice(1).every(({ m }, i) => m >= drawn[i].m - .01)

test('le véhicule est dessiné là où il est maintenant, sans décalage', () => {
  for (const { at, m } of play(steady, 280)) assert.ok(Math.abs(m - at * 7) < 3, `${at} s : ${m} m`)
})
test('à l’ouverture, il roule dès la première seconde', () => {
  const drawn = play(steady.slice(6), 60, { from: 70 })
  assert.ok(Math.abs(drawn[0].m - 490) < 5)
  drawn.slice(1).forEach(({ m }, i) => assert.ok(m - drawn[i].m > 5))
})
test('un relevé manquant ou aberrant ne se voit pas', () => {
  for (const fixes of [steady.filter((_, i) => i !== 15), steady.map((fix, i) => i === 15 ? bus(150, 4000) : fix)])
    for (const { at, m, jumps } of play(fixes, 280)) { assert.ok(Math.abs(m - at * 7) < 5, `${at} s : ${m} m`); assert.equal(jumps, 0) }
})
test('plus lent ou plus rapide que prévu, il se recale sans reculer, sans saut ni à-coup', () => {
  for (const speed of [3, 11]) {
    const drawn = play(Array.from({ length: 30 }, (_, i) => bus(i * 10, i * 10 * speed)), 290)
    assert.ok(forward(drawn)); assert.equal(drawn.at(-1).jumps, 0)
    drawn.slice(2).forEach(({ m }, i) => assert.ok(Math.abs(m - 2 * drawn[i + 1].m + drawn[i].m) < 2.5, 'à-coup'))
    for (const { at, m } of drawn.slice(60)) assert.ok(Math.abs(m - at * speed) < 90, `${speed} m/s, ${at} s : ${m - at * speed} m`)
  }
})
test('sans nouvelles, il attend au bout de 45 secondes au lieu de rouler dans le vide', () => {
  const drawn = play(steady.slice(0, 10), 400)
  assert.ok(Math.abs(drawn.at(-1).m - (630 + 45 * 7)) < 5)
  assert.equal(drawn.at(-1).vehicle.speed, 0)
})
test('il s’arrête à l’arrêt le temps habituel, puis repart', () => {
  const drawn = play([bus(0, 850)], 45, { course: withStops }), quay = drawn.filter(({ vehicle }) => vehicle.dwelling)
  assert.ok(quay.length >= 6 && quay.length <= 14, `${quay.length} s à quai`)
  for (const { m, vehicle } of quay) { assert.ok(Math.abs(m - 1000) < 4); assert.equal(vehicle.stopName, 'Gare'); assert.equal(vehicle.upcomingStops[0].name, 'Préfecture') }
  assert.equal(drawn[0].vehicle.upcomingStops[0].name, 'Gare')
})
test('vu à l’arrêt, il y reste d’autant plus longtemps qu’il attend déjà', () => {
  const at = (seconds, waited) => whereNow(withStops, 1000, seconds, false, waited).at
  assert.equal(at(7, 0), 1000); assert.ok(at(15, 0) > 1020); assert.equal(at(30, 40), 1000)
  assert.equal(whereNow(withStops, 0, 45, false, 0).at, 0, 'au départ de la ligne, il ne part que vu parti')
  assert.equal(whereNow(withStops, 5566, 45, false, 0).at, 5566)
  assert.equal(whereNow(withStops, 1500, 20, false, 60).at, 1500, 'arrêté entre deux arrêts, il ne repart pas à chaque relevé')
})
test('arrêté pour de bon, il ne dérive pas de relevé en relevé', () => {
  const fixes = [...steady.slice(0, 15), ...Array.from({ length: 30 }, (_, i) => bus(150 + i * 10, 980 - (i % 2) * 3, { speed: 0 }))], drawn = play(fixes, 430)
  // It was thought to be leaving: after a minute it goes back to where it is, once and for all.
  assert.ok(Math.max(...drawn.map(({ m }) => m)) < 1200); assert.equal(Math.round(drawn.at(-1).m), 980); assert.equal(drawn.at(-1).jumps, 1); assert.equal(drawn.at(-1).vehicle.speed, 0)
})
test('après une longue absence, il est remis au bon endroit d’un coup, et son sillage effacé', () => {
  const drawn = play([bus(0, 0), bus(180, 1500)], 195)
  assert.ok(Math.abs(drawn.at(-1).m - (1500 + 14 * 7)) < 5); assert.equal(drawn.at(-1).jumps, 1)
})
test('au retour d’un onglet masqué, il est tout de suite au bon endroit', () => {
  const timeline = receiveFix(undefined, bus(0, 0), 1_010_000, 's', shape, free)
  advance(timeline, 1_030_000, 20_000)
  assert.equal(Math.round(metres(drawnVehicle(timeline))), 210)
})
test('sans tracé connu, il rejoint ses relevés sans rien inventer', () => {
  const drawn = play(steady.slice(0, 5), 120, { course: null, geometry: null })
  assert.ok(forward(drawn)); assert.equal(Math.round(drawn.at(-1).m), 280); assert.ok(drawn.every(({ at, m }) => m <= at * 7))
})
test('le tracé chargé après coup fait partir le véhicule de là où il est dessiné', () => {
  const before = receiveFix(undefined, bus(0, 700), 1_010_000), after = receiveFix(before, bus(0, 700), 1_010_000, 's', shape, free)
  assert.ok(Math.abs(metres(drawnVehicle(after)) - 700) < 1)
  for (let ms = 0; ms < 20_000; ms += 50) advance(after, 1_010_000 + ms, 50)
  assert.ok(Math.abs(metres(drawnVehicle(after)) - (700 + 30 * 7)) < 15); assert.equal(after.jumps, 0)
})
test('l’heure du flux se cale sur la publication la plus fraîche, même si l’horloge du téléphone est fausse', () => {
  observeFeed(2000, 1_990_000); assert.equal(feedNow(1_990_000), 2_000_000)
  observeFeed(2010, 2_006_000); assert.ok(Math.abs(feedNow(2_006_000) - 2_016_000) < 100, 'une lecture tardive ne recule pas l’heure')
  observeFeed(2020, 3_000_000); assert.equal(feedNow(3_000_000), 2_020_000, 'horloge du téléphone déréglée')
})
test('un tram qui roule à contresens de sa course annoncée est suivi, un relevé isolé en arrière non', () => {
  const rails = { ...shape, mappedRails: true }, tram = (s, m) => bus(s, m, { route: { type: 'Tram' } }), course = layCourse(shape.points, true, pace)
  const run = list => play(list.map(([s, m]) => tram(s, m)), 75, { geometry: rails, course })
  const back = run([[0, 2000], [10, 1900], [20, 1800], [30, 1700], [40, 1600]])
  assert.equal(Math.round(back.at(-1).m), 1600)
  const noise = run([[0, 2000], [10, 2070], [20, 1990], [30, 2210]])
  assert.ok(forward(noise)); assert.equal(noise.at(-1).jumps, 0)
})
test('le compteur suit le véhicule à l’écran, sans jamais dire 0 quand il roule', () => {
  const drawn = play([bus(0, 700, { speed: 0 }), ...Array.from({ length: 6 }, (_, i) => bus(10 + i * 10, 700 + i * 70))], 70, { course: withStops })
  drawn.slice(1).forEach(({ m, vehicle }, i) => { const real = (m - drawn[i].m) * 3.6; if (real > 8) assert.ok(vehicle.speed > 5 && vehicle.speed < real + 6, `${real} ${vehicle.speed}`); if (real < .5) assert.ok(vehicle.speed < 6) })
})
test('un véhicule qui rattrape son retard à l’écran n’annonce pas cette vitesse-là', () => {
  // Usual here: 25 km/h. It stands 200 m behind, then has to be joined.
  for (const type of ['Bus', 'Tram']) {
    const drawn = play([bus(0, 700), bus(10, 770), bus(20, 1040), ...Array.from({ length: 8 }, (_, i) => bus(30 + i * 10, 1110 + i * 70))].map(fix => ({ ...fix, route: { type } })), 100, { course: layCourse(shape.points, type === 'Tram', pace), geometry: { ...shape, mappedRails: type === 'Tram' } })
    const shown = drawn.slice(1).map(({ m }, i) => (m - drawn[i].m) * 3.6)
    assert.ok(Math.max(...shown) > 32, 'il rattrape bien'); assert.ok(Math.max(...shown) < 25.2 * 1.6 + 5, `sans foncer : ${Math.max(...shown)}`)
    assert.ok(drawn.every(({ vehicle }) => vehicle.speed <= 25.2 * 1.15 + .1), `compteur ${Math.max(...drawn.map(({ vehicle }) => vehicle.speed))}`)
  }
})
test('le compteur va un peu au-delà de l’habitude quand le véhicule l’annonce lui-même', () => {
  const fast = play(Array.from({ length: 12 }, (_, i) => bus(i * 10, i * 85, { speed: 31 })), 110), top = Math.max(...fast.map(({ vehicle }) => vehicle.speed))
  assert.ok(top > 27 && top < 30, `${top}`)
})
test('un tram garé au-delà du bout de sa ligne est montré où il se trouve, puis rejoint ses rails', () => {
  const rails = { ...shape, mappedRails: true }, course = layCourse(shape.points, true, pace), tram = (seconds, m, extra) => bus(seconds, m, { route: { type: 'Tram' }, speed: 0, atTerminus: true, ...extra })
  const receive = (timeline, vehicle) => receiveFix(timeline, vehicle, vehicle.timestamp * 1000 + 10_000, 's', rails, course)
  let timeline = receive(undefined, tram(0, -80))
  assert.equal(Math.round(metres(drawnVehicle(timeline))), -80)
  timeline = receive(timeline, tram(40, 20, { speed: 10 }))
  for (let ms = 0; ms < 15_000; ms += 50) advance(timeline, 1_050_000 + ms, 50)
  assert.ok(metres(drawnVehicle(timeline)) > 20)
  // Rolling, or in the middle of the line, such a fix is an error.
  assert.equal(receive(undefined, tram(0, -80, { speed: 20 })), undefined)
  assert.equal(receive(undefined, tram(0, -80, { atTerminus: false })), undefined)
})
test('les arrêts sont posés dans l’ordre, même quand la ligne repasse au même endroit', () => {
  const loop = [line(0), line(1000), { ...line(1000), lng: .201 }, { ...line(0), lng: .201 }]
  const [a, b, c] = layStops(loop, [line(500), line(990), { ...line(500), lng: .201 }])
  assert.ok(Math.abs(a - 500) < 2 && Math.abs(b - 990) < 2 && c > 1500, [a, b, c].join())
  assert.ok(Number.isNaN(layStops(loop, [line(0), { lat: 48.2, lng: .2 }, line(900)])[1]), 'un arrêt loin de la ligne est laissé de côté')
})
test('l’allure d’un lieu dépend du sens et du type ; sans mesure, elle vient de l’horaire', () => {
  const x = Math.round(.2 * 111_320 * Math.cos(48 * Math.PI / 180) / 20), y = Math.round(48 * 111_320 / 20), known = readPace({ tram: [x, y, 0, 40, 0, 1, 0, 40], bus: [], stays: { Gare: 21 } })
  assert.ok(Math.abs(known.at(line(5), 0, true) - .2) < 1e-9)
  assert.equal(known.at(line(5), Math.PI, true), undefined); assert.equal(known.at(line(5), 0, false), undefined); assert.equal(known.stay('Gare'), 21)
  const timed = { ...network, tripsById: { t: { id: 't', timesAt: 0 } }, timetable: { times: [0, 108, 208, 600], services: {} } }
  const course = layCourse(shape.points, false, NO_PACE, timed, 't'), run = course.runs[90] - course.runs[60]
  assert.ok(Math.abs(run / 600 - .092) < .002, `${run / 600}`)
})
