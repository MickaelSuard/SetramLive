import test from 'node:test'
import assert from 'node:assert/strict'
import { advancePlayhead, DISPLAY_DELAY_MS, drawnVehicle, receiveFix } from '../src/utils/playback.ts'
import { feedNow, observeFeed } from '../src/utils/feedClock.ts'

const shape = { id: 's', routeId: '5', points: [{ lat: 48, lng: .2 }, { lat: 48.05, lng: .2 }] }
const metres = vehicle => (vehicle.lat - 48) * 111_320
const bus = (seconds, m, extra = {}) => ({ id: '1', label: '1', tripId: 't', route: { type: 'Bus' }, lat: 48 + m / 111_320, lng: .2, bearing: 0, speed: 25, timestamp: 1000 + seconds, ...extra })
const receive = (timeline, vehicle, geometry = shape) => receiveFix(timeline, vehicle, 0, 's', geometry)
/** Plays `seconds` of display; fixes arrive when the feed clock reaches them. */
function play(fixes, from, seconds, delay = DISPLAY_DELAY_MS) {
  let timeline; const drawn = []; const queue = [...fixes]
  for (let ms = from * 1000; ms < (from + seconds) * 1000; ms += 50) {
    while (queue.length && queue[0].timestamp * 1000 <= 1_000_000 + ms) timeline = receiveFix(timeline, queue.shift(), 1_000_000 + ms, 's', shape)
    if (!timeline) continue
    advancePlayhead(timeline, 1_000_000 + ms - delay, 50)
    if (ms % 1000 === 0) drawn.push({ at: ms / 1000, m: metres(drawnVehicle(timeline)) })
  }
  return drawn
}
const steady = Array.from({ length: 30 }, (_, i) => bus(i * 10, i * 70))

test('en régime établi, le véhicule roule sans pause, 30 s derrière', () => {
  const drawn = play(steady, 0, 280).filter(({ at }) => at > 200)
  for (const { at, m } of drawn) assert.ok(Math.abs(m - (at - 30) * 7) < 12, `${at} s : ${m} m`)
  drawn.slice(1).forEach(({ m }, i) => assert.ok(m - drawn[i].m > 5, 'aucun arrêt'))
})
test('à l’ouverture, le véhicule roule dès la première seconde, déjà 30 s derrière', () => {
  const drawn = play(steady.slice(6).map(fix => ({ ...fix, speed: 25.2 })), 60, 120)
  for (const { at, m } of drawn) assert.ok(Math.abs(m - (at - 30) * 7) < 3, `${at} s : ${m} m`)
  drawn.slice(1).forEach(({ m }, i) => assert.ok(m - drawn[i].m > 5, `arrêté à ${drawn[i].at} s`))
})
test('à l’ouverture, un véhicule arrêté ou sans tracé connu attend sur son relevé, sans mouvement inventé', () => {
  for (const [fix, geometry] of [[bus(0, 700, { speed: 0 }), shape], [bus(0, 700), undefined], [bus(0, 700, { lng: .21 }), shape]]) {
    const timeline = receiveFix(undefined, fix, 1_008_000, 's', geometry)
    assert.equal(timeline.fixes.length, 1)
    advancePlayhead(timeline, 978_000, 50)
    assert.equal(Math.round(metres(drawnVehicle(timeline))), 700)
  }
})
test('à l’ouverture, le trajet reconstitué ne part pas avant le début de la ligne et finit sur le relevé', () => {
  const timeline = receiveFix(undefined, bus(0, 40), 1_008_000, 's', shape), seen = []
  for (let ms = 0; ms < 60_000; ms += 50) { advancePlayhead(timeline, 978_000 + ms, 50); seen.push(metres(drawnVehicle(timeline))) }
  assert.ok(Math.abs(seen[0]) < 1); assert.ok(Math.abs(seen.at(-1) - 40) < .01)
  assert.ok(seen.every((m, i) => !i || m >= seen[i - 1] - 1e-6) && Math.max(...seen) < 40.01)
})
test('à l’ouverture, un tram à contresens de sa course annoncée n’arrive pas du mauvais côté', () => {
  const rails = { ...shape, mappedRails: true }, tram = bearing => bus(0, 2000, { bearing, route: { type: 'Tram' } })
  assert.equal(receiveFix(undefined, tram(180), 1_008_000, 's', rails).fixes.length, 1)
  assert.equal(receiveFix(undefined, tram(0), 1_008_000, 's', rails).fixes.length, 2)
})
test('un relevé manquant ne se voit pas', () => {
  const drawn = play(steady.filter((_, i) => i !== 15), 0, 280).filter(({ at }) => at > 150 && at < 220)
  drawn.slice(1).forEach(({ m }, i) => assert.ok(m - drawn[i].m > 5, `arrêté à ${drawn[i].at} s`))
})
test('si le flux s’arrête, le véhicule attend au dernier relevé sans le dépasser', () => {
  const drawn = play(steady.slice(0, 10), 0, 200)
  assert.equal(Math.round(drawn.at(-1).m), 630)
})
test('un relevé GPS aberrant est sauté', () => {
  const odd = steady.map((fix, i) => i === 15 ? bus(150, 4000) : fix)
  const drawn = play(odd, 0, 280).filter(({ at }) => at > 150)
  drawn.slice(1).forEach(({ m }, i) => assert.ok(m - drawn[i].m > 5 && m - drawn[i].m < 12))
})
test('après une longue absence, l’histoire repart du nouveau relevé', () => {
  const timeline = receive(receive(undefined, bus(0, 0)), bus(180, 1500))
  assert.equal(Math.round(metres(timeline.fixes.at(-1).position)), 1500)
  assert.ok(metres(drawnVehicle(timeline)) > 1200, 'il arrive sur le nouveau relevé, sans refaire le trajet manqué')
})
test('au retour d’un onglet masqué quelques secondes, on reprend au bon moment sans dépasser', () => {
  let timeline = receive(receive(undefined, bus(0, 0)), bus(10, 70))
  advancePlayhead(timeline, 1_006_000, 20_000)
  assert.equal(Math.round(metres(drawnVehicle(timeline))), 42)
  advancePlayhead(timeline, 1_060_000, 20_000)
  assert.equal(Math.round(metres(drawnVehicle(timeline))), 70)
})
test('les portes s’ouvrent au moment dessiné, pas 30 s trop tôt', () => {
  const timeline = [bus(10, 70, { dwelling: true, speed: 0 }), bus(20, 70, { dwelling: true, speed: 0 }), bus(30, 140)].reduce(receive1, receive(undefined, bus(0, 0)))
  const at = seconds => { timeline.playhead = 1_000_000 + seconds * 1000; return drawnVehicle(timeline).dwelling }
  assert.deepEqual([at(5), at(12), at(18), at(28)], [false, true, true, false])
})
function receive1(timeline, vehicle) { return receive(timeline, vehicle) }
test('la ligne chargée après coup s’applique au véhicule déjà affiché, sans le déplacer', () => {
  const before = receiveFix(undefined, bus(0, 0, { route: undefined, tripId: undefined }), 0)
  const after = receive(before, bus(0, 0))
  assert.equal(drawnVehicle(after).route.type, 'Bus')
  assert.equal(after.playhead, before.playhead)
})
test('l’heure du flux se cale sur la publication la plus fraîche, même si l’horloge du téléphone est fausse', () => {
  observeFeed(2000, 1_990_000); assert.equal(feedNow(1_990_000), 2_000_000)
  observeFeed(2010, 2_006_000); assert.ok(Math.abs(feedNow(2_006_000) - 2_016_000) < 100, 'une lecture tardive ne recule pas l’heure')
  observeFeed(2020, 3_000_000); assert.equal(feedNow(3_000_000), 2_020_000, 'horloge du téléphone déréglée')
})
test('une position qui tremble à l’arrêt ne retarde pas le départ', () => {
  const fixes = Array.from({ length: 30 }, (_, i) => i < 10 ? bus(i * 10, i * 70) : i < 15 ? bus(i * 10, 700 - (i % 2) * 4 - i / 10, { speed: 0 }) : bus(i * 10, 700 + (i - 14) * 70))
  const drawn = play(fixes, 0, 290).filter(({ at }) => at > 185)
  for (const { at, m } of drawn) assert.ok(Math.abs(m - (700 + (at - 30 - 140) * 7)) < 15, `${at} s : ${m} m`)
})
test('un tram qui roule à contresens de sa course annoncée est suivi, un relevé isolé en arrière non', () => {
  const rails = { ...shape, mappedRails: true }, tram = (s, m) => bus(s, m, { route: { type: 'Tram' } })
  const run = list => list.map(([s, m]) => tram(s, m)).reduce((timeline, fix) => receive(timeline, fix, rails), undefined)
  const back = run([[0, 2000], [10, 1900], [20, 1800], [30, 1700], [40, 1600]])
  assert.equal(Math.round(metres(back.fixes.at(-1).position)), 1600)
  back.playhead = 1_025_000
  assert.ok(Math.abs(metres(drawnVehicle(back)) - 1750) < 5)
  const noise = run([[0, 2000], [10, 2070], [20, 1990], [30, 2210]])
  assert.deepEqual(noise.fixes.slice(-3).map(fix => Math.round(metres(fix.position))), [2000, 2070, 2210])
})
test('après deux minutes sans nouvelles au terminus, le départ ne traîne pas l’attente derrière lui', () => {
  const fixes = [bus(0, 0), ...Array.from({ length: 20 }, (_, i) => bus(130 + i * 10, 20 + i * 70))]
  const drawn = play(fixes, 0, 300).filter(({ at }) => at > 190)
  for (const { at, m } of drawn) assert.ok(Math.abs(m - (20 + (at - 160) * 7)) < 30, `${at} s : ${m} m`)
})

test('le compteur donne la vitesse du véhicule à l’écran, même quand il vient de quitter l’arrêt', () => {
  // Standing at the stop, then 100 m in 10 s: the fix it leaves from still says 0.
  const fixes = [bus(0, 0, { speed: 0 }), bus(10, 0.5, { speed: 0 }), bus(20, 100, { speed: 40 }), bus(30, 200, { speed: 0 }), bus(40, 200.6, { speed: 0 })]
  let timeline
  for (const fix of fixes) timeline = receiveFix(timeline, fix, 1_000_000 + fix.timestamp - 1000, 's', shape)
  const speeds = []
  for (let ms = 0; ms < 41_000; ms += 50) { const before = drawnVehicle(timeline), from = timeline.playhead; advancePlayhead(timeline, 1_000_000 + ms, 50); const after = drawnVehicle(timeline), real = timeline.playhead > from ? Math.abs(metres(after) - metres(before)) / (timeline.playhead - from) * 3600 : 0; speeds.push([real, Math.max(before.speed, after.speed), Math.min(before.speed, after.speed)]) }
  assert.ok(speeds.some(([real]) => real > 30))
  // One of the two says how fast it went: the change falls between them when a fix is passed.
  for (const [real, most, least] of speeds) { if (real > 5) assert.ok(Math.abs(most - real) < 1, `${real} ${most}`); if (real < 1) assert.equal(least, 0) }
  assert.equal(speeds.at(-1)[1], 0)
})
test('un tram garé au-delà du bout de sa ligne est montré où il se trouve, puis rejoint ses rails', () => {
  const rails = { ...shape, mappedRails: true }, tram = (seconds, m, extra) => bus(seconds, m, { route: { type: 'Tram' }, speed: 0, atTerminus: true, ...extra })
  let timeline = receive(undefined, tram(0, -80), rails)
  assert.equal(Math.round(metres(drawnVehicle(timeline))), -80)
  timeline = receive(timeline, tram(40, 20, { speed: 10 }), rails)
  timeline.playhead = 1_040_000
  assert.equal(Math.round(metres(drawnVehicle(timeline))), 20)
  // Rolling, or in the middle of the line, such a fix is an error.
  assert.equal(receive(undefined, tram(0, -80, { speed: 20 }), rails), undefined)
  assert.equal(receive(undefined, tram(0, -80, { atTerminus: false }), rails), undefined)
})
