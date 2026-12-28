import assert from 'node:assert/strict'
import test from 'node:test'
import { alertsFor, readAlerts } from '../src/utils/alerts.ts'
import { newMemory, readService } from '../src/utils/service.ts'
import { nextPassages, stopPassages } from '../src/utils/timetable.ts'

const h = (hour, minute = 0) => hour * 3600 + minute * 60, at = (time) => Date.parse(`2026-12-23T${time}:00+01:00`) / 1000, all = () => true
/** Une ligne à trois arrêts, dix minutes entre chacun. */
function network(trips) {
  const stops = ['a', 'b', 'c'].map((id, sequence) => ({ stopId: id, stationId: id, sequence, name: id, headsign: 'C' }))
  return { tripsById: Object.fromEntries(trips.map(([id], k) => [id, { id, routeId: 'T1', serviceId: 's', directionId: 0, headsign: 'C', timesAt: k * 3 }])), tripStopsByTripId: Object.fromEntries(trips.map(([id]) => [id, stops])),
    timetable: { times: Int32Array.from(trips.flatMap(([, start]) => [start, start + 600, start + 1200])), services: { s: { weekdays: Array(7).fill(true), startDate: '20260101', endDate: '20271231', exceptions: {} } } }, stopsById: {}, routesById: {} }
}
const told = (tripId, ...times) => [tripId, { tripId, routeId: 'T1', canceled: false, stops: times.map((time, k) => ({ stopId: 'abc'[k], dueAt: at(time), skipped: false })) }]
const seen = (tripId, now) => ({ tripId, routeId: 'T1', timestamp: now - 10 })

test('un jour normal, rien ne change et rien n’est signalé', () => {
  const n = network([['1', h(10)], ['2', h(10, 20)]]), now = at('10:12'), live = new Map([told('1', '10:01', '10:13', '10:22'), told('2', '10:20', '10:30', '10:40')])
  const { live: kept, troubles } = readService(n, live, [seen('1', now)], now, all)
  assert.equal(troubles.size, 0)
  assert.ok([...kept.values()].every(({ silent }) => !silent))
})
test('départ annoncé pour une minute déjà passée, sans véhicule : gardé tant que la ligne va bien', () => {
  const n = network([['1', h(10)], ['2', h(10, 5)]]), now = at('10:12'), { live } = readService(n, new Map([told('1', '10:01', '10:13', '10:22'), told('2', '10:05', '10:19', '10:29')]), [seen('1', now)], now, all)
  assert.ok(!live.get('2').silent)
})
test('un départ sans aucune nouvelle n’est plus le prochain passage, il est dit à part', () => {
  const n = network([['1', h(10)], ['2', h(10, 5)], ['3', h(10, 30)]]), now = at('10:12'), { live, troubles } = readService(n, new Map([told('1', '10:01', '10:13', '10:22')]), [seen('1', now)], now, all)
  assert.equal(troubles.size, 0, 'un seul ne fait pas une perturbation')
  const [group] = nextPassages(n, 'b', now, live)
  assert.deepEqual([group.passages[0].tripId, group.passages[1].tripId, group.silent.map(({ tripId }) => tripId)], ['1', '3', ['2']])
})
test('ligne bloquée : signalée, et le départ repoussé sans fin disparaît', () => {
  const n = network([['1', h(9)], ['2', h(7, 30)], ['3', h(8, 10)], ['4', h(10, 5)]]), now = at('10:12')
  const { live, troubles } = readService(n, new Map([told('1', '09:55', '10:15', '10:25'), told('2', '10:18', '10:28', '10:38'), told('3', '10:18', '10:28', '10:38')]), [seen('1', now)], now, all)
  assert.deepEqual(troubles.get('T1'), { routeId: 'T1', running: 1, late: 65, silent: 1, expected: 1 })
  assert.deepEqual([live.get('2').silent, live.get('3').silent, live.get('4').silent, live.get('1').silent], [true, true, true, undefined])
  assert.deepEqual(stopPassages(n, 'b', now, live).filter(({ dueAt }) => dueAt < at('12:00')).map(({ tripId, silent }) => [tripId, silent]), [['1', undefined], ['4', true]])
})
test('des départs qui reculent minute après minute sont reconnus, et alors seulement écartés', () => {
  const n = network([['1', h(10)], ['2', h(9, 50)], ['3', h(9, 48)]]), memory = newMemory(), look = (now, ...rest) => readService(n, new Map([told('1', '10:01', '10:13', '10:22'), ...rest]), [seen('1', now)], now, all, memory)
  const first = look(at('10:08'), told('2', '10:12', '10:22', '10:32'), told('3', '10:12', '10:22', '10:32'))
  assert.deepEqual([first.troubles.size, first.live.get('2').silent], [0, undefined])
  look(at('10:11'), told('2', '10:15', '10:25', '10:35'), told('3', '10:15', '10:25', '10:35'))
  const later = look(at('10:12'), told('2', '10:16', '10:26', '10:36'), told('3', '10:16', '10:26', '10:36'))
  assert.deepEqual([later.troubles.has('T1'), later.live.get('2').silent, later.live.get('3').silent], [true, true, true])
})
test('un seul bus très en retard qui repousse sa course suivante : rien n’est écarté', () => {
  const n = network([['1', h(10)], ['2', h(9, 40)]]), memory = newMemory()
  for (const [now, ...times] of [['10:08', '10:12', '10:22', '10:32'], ['10:11', '10:15', '10:25', '10:35'], ['10:12', '10:16', '10:26', '10:36']]) {
    const { live, troubles } = readService(n, new Map([told('1', '10:01', '10:13', '10:22'), told('2', ...times)]), [seen('1', at(now))], at(now), all, memory)
    assert.deepEqual([troubles.size, live.get('2').silent], [0, undefined])
  }
})
test('un seul relevé étrange en cours de route ne déclenche pas d’alerte ; s’il dure, oui, et elle s’éteint ensuite', () => {
  const n = network([['1', h(9)], ['2', h(9, 10)]]), memory = newMemory(), quiet = new Map([told('1', '09:55', '10:05', '10:55')]), odd = new Map([told('1', '09:55', '10:35', '10:55'), told('2', '10:05', '10:45', '11:05')]), vehicles = (now) => [seen('1', now), seen('2', now)]
  const at0 = at('10:00'), look = (live, s) => readService(n, live, vehicles(at0 + s), at0 + s, all, memory).troubles.size
  assert.deepEqual([look(quiet, 0), look(odd, 15), look(quiet, 30), look(odd, 45), look(odd, 60), look(odd, 90), look(quiet, 105), look(quiet, 165)], [0, 0, 0, 0, 0, 1, 1, 0])
})
test('une course finie en avance n’est pas dite sans nouvelle', () => {
  const n = network([['1', h(10)], ['2', h(10, 1)]]), memory = newMemory(), live = new Map([told('1', '10:01', '10:13', '10:22')])
  readService(n, live, [seen('1', at('10:18')), seen('2', at('10:18'))], at('10:18'), all, memory)
  assert.equal(readService(n, live, [seen('1', at('10:19'))], at('10:19'), all, memory).live.get('2'), undefined)
})
test('un véhicule sur une course ajoutée compte parmi ceux de sa ligne', () => {
  const n = network([['1', h(9)], ['2', h(9, 5)]]), now = at('10:12'), { troubles } = readService(n, new Map([told('1', '09:55', '10:15', '10:25'), told('2', '09:58', '10:18', '10:28')]), [seen('1', now), seen('2', now), { tripId: 'en plus', routeId: 'T1', timestamp: now }], now, all)
  assert.equal(troubles.get('T1').running, 3)
})
test('rien de neuf : la même réponse, sans refaire la liste des arrêts', () => {
  const n = network([['1', h(10)], ['2', h(10, 5)]]), memory = newMemory(), live = new Map([told('1', '10:01', '10:13', '10:22')]), look = (now) => readService(n, live, [seen('1', now)], now, all, memory)
  assert.equal(look(at('10:12')), look(at('10:12') + 15))
})
test('sans aucun véhicule ni prévision, c’est le flux qui est en panne, pas les lignes', () => {
  const n = network([['1', h(10)]]), now = at('10:12')
  assert.equal(readService(n, new Map(), [], now, all).troubles.size, 0)
  assert.equal(readService(n, new Map([told('1', '10:01', '10:13', '10:22')]), [{ ...seen('1', now), timestamp: now - 900 }], now, all).troubles.size, 0)
})
test('une ligne dont les véhicules ne sont jamais suivis n’est jamais accusée', () => {
  const n = network([['1', h(10)], ['2', h(10, 2)], ['3', h(10, 4)], ['4', h(10, 6)]]), now = at('10:12')
  n.tripsById['1'].routeId = 'T9'
  const { live, troubles } = readService(n, new Map([told('1', '10:01', '10:13', '10:22')]), [seen('1', now)], now, (id) => id === 'T9')
  assert.deepEqual([troubles.size, live.size], [0, 1])
})
test('annonces du réseau : en français, en cours seulement, rattachées à leurs lignes', () => {
  const now = at('10:12'), alert = (start, end, text, routeId) => ({ alert: { activePeriod: [{ start, end }], informedEntity: [{ routeId }], headerText: { translation: [{ language: 'en', text: 'Accident' }, { language: 'fr', text }] } } })
  assert.deepEqual(readAlerts({ entity: [alert(now - 60, 0, 'Accident sur la voie', 'T1'), alert(now + 60, 0, 'Travaux demain', 'T2'), alert(1, now - 60, 'Terminé', 'T2')] }, now), [{ title: 'Accident sur la voie', routeIds: ['T1'], stopIds: [] }])
  assert.deepEqual(readAlerts({ entity: [] }, now), [])
})
test('une annonce arrive à ceux qu’elle concerne : la ligne, l’arrêt, ou tout le monde', () => {
  const [line, stop, everyone] = [{ title: 'l', routeIds: ['T1'], stopIds: [] }, { title: 'a', routeIds: [], stopIds: ['REP'] }, { title: 'x', routeIds: [], stopIds: [] }], all3 = [line, stop, everyone]
  const titles = (...asked) => alertsFor(all3, ...asked).map(({ title }) => title).join('')
  assert.deepEqual([titles(['T1']), titles(['T2'], ['REP']), titles(['T2'])], ['lx', 'ax', 'x'])
})
const tramway = (trips) => { const n = network(trips); n.routesById = { T1: { id: 'T1', type: 'Tram' } }; n.stopsById = Object.fromEntries(['a', 'b', 'c'].map((id) => [id, { id, name: id, routeIds: ['T1'] }])); return n }
test('un tram arrêté dix minutes entre deux arrêts : ligne signalée, endroit nommé, et plus aucune heure donnée pour sûre', () => {
  const n = tramway([['1', h(10)], ['2', h(10, 20)]]), memory = newMemory(), now = at('10:23'), live = new Map([told('1', '10:00', '10:24', '10:34'), told('2', '10:24', '10:34', '10:44')])
  const { troubles, held, live: read } = readService(n, live, [{ ...seen('1', now), stopId: 'b' }], now, all, memory)
  assert.deepEqual([held.get('1').name, held.get('1').minutes, troubles.get('T1').wall.name], ['b', 23, 'b'])
  assert.deepEqual([read.get('1').doubtFrom, read.get('2').doubtFrom], [0, 0])
  assert.ok(stopPassages(n, 'b', now, read).slice(0, 2).every(({ live: sure, doubt }) => !sure && doubt))
})
test('un tram passe de l’autre côté : l’endroit n’est plus dit bloqué', () => {
  const n = tramway([['1', h(10)], ['2', h(10, 20)]]), memory = newMemory(), first = at('10:23'), later = at('10:25')
  readService(n, new Map([told('1', '10:00', '10:24', '10:34')]), [{ ...seen('1', first), stopId: 'b' }], first, all, memory)
  assert.equal(memory.walls.size, 1)
  readService(n, new Map([told('1', '10:00', '10:24', '10:34')]), [{ ...seen('1', later), stopId: 'c' }], later, all, memory)
  assert.equal(memory.walls.size, 0)
})
test('des départs annoncés à l’heure mais que personne ne fait : la ligne est signalée, même sans aucun retard', () => {
  const n = network([['1', h(9, 58)], ['2', h(10)], ['3', h(9, 50)]]), memory = newMemory(), at0 = at('10:08'), fleet = (now) => [{ tripId: 'ailleurs', routeId: 'T9', timestamp: now }]
  const live = new Map([told('1', '09:58', '10:11', '10:21'), told('2', '10:00', '10:12', '10:22')]), look = (s) => readService(n, live, fleet(at0 + s), at0 + s, all, memory)
  assert.deepEqual([look(0), look(45), look(60)].map(({ troubles }) => troubles.size), [0, 0, 0], 'le temps d’être sûr que personne n’est là')
  const { troubles, live: read } = look(105)
  assert.deepEqual([troubles.get('T1').running, read.get('1').silent, read.get('2').silent], [0, true, true])
})
test('à l’ouverture, deux trams oubliés par le flux puis revenus : aucune alerte, et « aucune perturbation » attend d’être sûr', () => {
  const n = tramway([['1', h(10)], ['2', h(10, 1)], ['3', h(10, 2)], ['4', h(9, 59)]]), memory = newMemory(), start = at('10:08')
  const live = new Map([told('1', '10:00', '10:10', '10:20'), told('2', '10:01', '10:11', '10:21'), told('3', '10:02', '10:12', '10:22'), told('4', '09:59', '10:12', '10:22')])
  const look = (s, ...ids) => { const { troubles, settled } = readService(n, live, ids.map((id) => seen(id, start + s)), start + s, all, memory); return [troubles.size, settled] }
  assert.deepEqual([look(0, '1', '2'), look(15, '1', '2', '3', '4'), look(60, '1', '2'), look(105, '3', '4'), look(300, '1', '2', '3', '4')], [[0, false], [0, false], [0, false], [0, true], [0, true]])
})
test('à l’ouverture, un seul véhicule muet un instant ne fait pas une perturbation', () => {
  const n = network([['1', h(10)], ['2', h(10, 1)], ['3', h(10, 2)], ['4', h(9, 59)]]), memory = newMemory(), live = new Map([told('1', '10:00', '10:10', '10:20'), told('2', '10:01', '10:11', '10:21'), told('3', '10:02', '10:12', '10:22'), told('4', '09:59', '10:12', '10:22')])
  const look = (now, ...ids) => readService(n, live, ids.map((id) => seen(id, now)), now, all, memory).troubles.size, start = at('10:08')
  assert.deepEqual([look(start, '1', '2', '3'), look(start + 60, '1', '2', '3', '4'), look(start + 240, '1', '2', '3')], [0, 0, 0])
})
test('trams : l’alerte tient dix minutes de calme, le temps d’être sûr que la ligne a repris', () => {
  const n = tramway([['1', h(9, 10)], ['2', h(9, 20)]]), memory = newMemory(), start = at('09:20'), late = new Map([told('1', '09:30', '09:41', '09:51'), told('2', '09:40', '09:51', '10:01')]), fine = new Map([told('1', '09:10', '09:22', '09:34'), told('2', '09:20', '09:33', '09:43')])
  const look = (live, s) => readService(n, live, [seen('1', start + s), seen('2', start + s)], start + s, all, memory).troubles.size
  assert.deepEqual([look(late, 0), look(fine, 60), look(fine, 600), look(fine, 700)], [1, 1, 1, 0])
})
