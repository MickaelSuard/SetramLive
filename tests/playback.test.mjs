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
test('à l’ouverture, le premier relevé s’affiche tout de suite puis le retard se constitue au ralenti', () => {
  const drawn = play(steady, 0, 120)
  assert.equal(Math.round(drawn[0].m), 0)
  const moving = drawn.filter(({ at }) => at > 11)
  moving.slice(1).forEach(({ m }, i) => assert.ok(m > moving[i].m, `arrêté à ${moving[i].at} s`))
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
  assert.equal(timeline.fixes.length, 1)
  assert.equal(Math.round(metres(drawnVehicle(timeline))), 1500)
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
  assert.deepEqual(noise.fixes.map(fix => Math.round(metres(fix.position))), [2000, 2070, 2210])
})
test('après deux minutes sans nouvelles au terminus, le départ ne traîne pas l’attente derrière lui', () => {
  const fixes = [bus(0, 0), ...Array.from({ length: 20 }, (_, i) => bus(130 + i * 10, 20 + i * 70))]
  const drawn = play(fixes, 0, 300).filter(({ at }) => at > 190)
  for (const { at, m } of drawn) assert.ok(Math.abs(m - (20 + (at - 160) * 7)) < 30, `${at} s : ${m} m`)
})
