import test from 'node:test'
import assert from 'node:assert/strict'
import { collectLiveTrips } from '../src/utils/livePassages.ts'
import { groupPassages, nextPassages, runsOn, serviceDay, stopPassages, trustedStops, tripStopTimes } from '../src/utils/timetable.ts'

const at = iso => Date.parse(iso) / 1000
const h = (hours, minutes = 0) => hours * 3600 + minutes * 60
const stop = (stopId, sequence, headsign = 'Gare') => ({ stopId, stationId: 'S' + stopId, sequence, name: stopId, headsign })
const pattern = [stop('a', 1), stop('b', 2), stop('c', 3)]
const everyDay = { weekdays: Array(7).fill(true), startDate: '20260101', endDate: '20271231', exceptions: {} }
const network = (trips, services = { all: everyDay }) => ({
  tripsById: Object.fromEntries(trips.map(({ id, service = 'all' }, i) => [id, { id, routeId: 'T1', serviceId: service, timesAt: i * 3 }])),
  tripStopsByTripId: Object.fromEntries(trips.map(({ id }) => [id, pattern])),
  timetable: { times: Int32Array.from(trips.flatMap(({ times }) => times)), services }, stopsById: { x: { parentStation: 'Sb' } },
})
const live = (tripId, dueAt, extra = {}) => new Map([[tripId, { tripId, routeId: 'T1', canceled: false, stops: [{ stopId: 'b', dueAt, skipped: false }], ...extra }]])

test('le jour de service suit l’heure du Mans, été, hiver et changements d’heure', () => {
  assert.equal(serviceDay(at('2026-12-23T21:00:00Z')).start, at('2026-12-22T23:00:00Z'))
  assert.equal(serviceDay(at('2026-07-01T10:00:00Z')).start, at('2026-06-30T22:00:00Z'))
  assert.equal(serviceDay(at('2026-12-23T23:30:00Z')).date, '20261224', 'minuit et demi au Mans')
  // Le 25 octobre 2026 a 25 heures : 8 h doit rester 8 h.
  assert.equal(serviceDay(at('2026-10-25T12:00:00Z')).start + h(8), at('2026-10-25T07:00:00Z'))
  assert.equal(serviceDay(at('2026-03-29T12:00:00Z')).start + h(8), at('2026-03-29T06:00:00Z'))
})

test('un jour ajouté ou retiré du calendrier l’emporte sur la semaine type', () => {
  const day = serviceDay(at('2026-12-25T10:00:00Z'))
  assert.equal(runsOn(everyDay, day), true)
  assert.equal(runsOn({ ...everyDay, exceptions: { 20261225: 2 } }, day), false)
  assert.equal(runsOn({ ...everyDay, weekdays: [], exceptions: { 20261225: 1 } }, day), true)
  assert.equal(runsOn(undefined, day), false)
})

test('l’heure prévue s’affiche sans temps réel, et la prédiction la remplace', () => {
  const n = network([{ id: 't', times: [h(10), h(10, 10), h(10, 20)] }]), now = at('2026-12-23T08:55:00Z')
  const [planned] = stopPassages(n, 'b', now, new Map())
  assert.deepEqual([planned.dueAt, planned.live], [at('2026-12-23T09:10:00Z'), false])
  const [predicted, tomorrow] = stopPassages(n, 'Sb', now, live('t', at('2026-12-23T09:13:00Z')))
  assert.deepEqual([predicted.dueAt, predicted.live], [at('2026-12-23T09:13:00Z'), true])
  assert.deepEqual([tomorrow.dueAt, tomorrow.live], [at('2026-12-24T09:10:00Z'), false], 'la prédiction ne touche pas la course de demain')
})

test('un bus en retard reste annoncé après son heure prévue, un bus déjà passé disparaît', () => {
  const n = network([{ id: 't', times: [h(10), h(10, 10), h(10, 20)] }]), now = at('2026-12-23T09:15:00Z')
  assert.equal(stopPassages(n, 'b', now, live('t', at('2026-12-23T09:18:00Z')))[0].dueAt, at('2026-12-23T09:18:00Z'))
  assert.equal(stopPassages(n, 'b', now, live('t', at('2026-12-23T09:09:00Z')))[0].dueAt, at('2026-12-24T09:10:00Z'))
})

test('course supprimée signalée, arrêt sauté retiré, terminus sans départ', () => {
  const n = network([{ id: 't', times: [h(10), h(10, 10), h(10, 20)] }]), now = at('2026-12-23T08:55:00Z'), due = at('2026-12-23T09:10:00Z')
  assert.equal(stopPassages(n, 'b', now, live('t', undefined, { canceled: true, stops: [] }))[0].canceled, true)
  assert.notEqual(stopPassages(n, 'b', now, live('t', due, { stops: [{ stopId: 'b', dueAt: due, skipped: true }] }))[0].dueAt, due)
  assert.deepEqual(stopPassages(n, 'c', now, new Map()), [])
})

test('après minuit, la course en cours appartient encore au service de la veille', () => {
  const n = network([{ id: 'nuit', times: [h(23, 50), h(24, 10), h(24, 30)] }]), now = at('2026-12-23T23:15:00Z')
  assert.deepEqual(tripStopTimes(n, 'nuit', now).map(({ dueAt }) => dueAt), ['22:50', '23:10', '23:30'].map(t => at(`2026-12-23T${t}:00Z`)))
  assert.equal(stopPassages(n, 'b', at('2026-12-23T23:05:00Z'), new Map())[0].dueAt, at('2026-12-23T23:10:00Z'))
})

test('une course ajoutée le jour même apparaît à l’arrêt', () => {
  const now = at('2026-12-23T09:00:00Z'), stops = [{ stopId: 'x', dueAt: now + 300, skipped: false }, { stopId: 'fin', dueAt: now + 900, skipped: false }]
  assert.deepEqual(stopPassages(network([]), 'Sb', now, live('extra', 0, { stops })), [{ tripId: 'extra', routeId: 'T1', dueAt: now + 300, live: true }])
})

test('les passages sont regroupés par ligne et destination, trois au plus', () => {
  const passage = (dueAt, headsign) => ({ tripId: String(dueAt), routeId: 'T1', headsign, dueAt, live: false })
  const groups = groupPassages([passage(1, 'Nord'), passage(2, 'Sud'), passage(3, 'Nord'), passage(4, 'Nord'), passage(5, 'Nord')])
  assert.deepEqual(groups.map(g => [g.headsign, g.passages.map(p => p.dueAt)]), [['Nord', [1, 3, 4]], ['Sud', [2]]])
})

test('le dernier départ de la nuit est connu, sans compter demain ni une course supprimée', () => {
  const n = network([{ id: 'soir', times: [h(22), h(22, 10), h(22, 20)] }, { id: 'nuit', times: [h(24, 30), h(24, 40), h(24, 50)] }]), now = at('2026-12-23T20:00:00Z')
  assert.equal(nextPassages(n, 'b', now, new Map())[0].last.dueAt, at('2026-12-23T23:40:00Z'))
  assert.equal(nextPassages(n, 'b', now, live('nuit', undefined, { canceled: true, stops: [] }))[0].last.dueAt, at('2026-12-23T21:10:00Z'))
  assert.equal(nextPassages(n, 'b', at('2026-12-23T23:50:00Z'), new Map())[0].last, undefined, 'plus rien cette nuit')
})

test('une prévision à rebours du trajet est refaite avec le retard des arrêts voisins', () => {
  const n = network([{ id: 't', times: [h(10), h(10, 10), h(10, 20)] }]), told = (...times) => ({ tripId: 't', routeId: 'T1', canceled: false, stops: times.map((time, k) => ({ stopId: 'abc'[k], dueAt: at(`2026-12-23T${time}:00Z`), skipped: false })) })
  const read = (...times) => trustedStops(n, 't', told(...times)).map(({ dueAt }) => new Date(dueAt * 1000).toISOString().slice(11, 16))
  // Comme vu dans le flux : le terminus annoncé une heure avant l’arrêt qui le précède.
  assert.deepEqual(read('09:00', '09:10', '08:09'), ['09:00', '09:10', '09:20'])
  assert.deepEqual(read('09:30', '08:10', '09:50'), ['09:30', '09:40', '09:50'], 'en retard de 30 min partout, donc ici aussi')
  assert.deepEqual(read('10:30', '09:12', '09:22'), ['09:02', '09:12', '09:22'], 'le premier est le faux')
  assert.deepEqual(read('10:00', '10:10', '10:20'), ['10:00', '10:10', '10:20'], 'une heure de retard partout reste crue')
})

test('trois départs supprimés de suite ne cachent pas ceux qui roulent', () => {
  const passage = (dueAt, canceled) => ({ tripId: String(dueAt), routeId: 'T1', headsign: 'Nord', dueAt, live: false, ...(canceled ? { canceled } : {}) })
  assert.deepEqual(groupPassages([1, 2, 3].map((k) => passage(k, true)).concat([4, 5, 6, 7].map((k) => passage(k))))[0].passages.map(({ dueAt }) => dueAt), [1, 2, 3, 4, 5, 6])
})

test('le dernier départ dont personne n’a de nouvelles est dit, même s’il n’y en a plus d’autre', () => {
  const n = network([{ id: 'soir', times: [h(22), h(22, 10), h(22, 20)] }]), now = at('2026-12-23T21:05:00Z'), silent = new Map([['soir', { tripId: 'soir', routeId: 'T1', canceled: false, stops: [], silent: true }]])
  const [group] = nextPassages(n, 'b', now, silent)
  assert.deepEqual([group.silent.map(({ dueAt }) => dueAt), group.passages[0].dueAt, group.last], [[at('2026-12-23T21:10:00Z')], at('2026-12-24T21:10:00Z'), undefined])
  const once = network([{ id: 'soir', times: [h(22), h(22, 10), h(22, 20)], service: 'jour' }], { jour: { ...everyDay, endDate: '20261223' } }), [only] = nextPassages(once, 'b', now, silent)
  assert.deepEqual([only.silent.length, only.passages], [1, []])
})

test('une course supprimée le reste, même annoncée une seule fois il y a longtemps', () => {
  const now = at('2026-12-23T09:00:00Z'), feed = (scheduleRelationship, age) => ({ header: { timestamp: now }, entity: [{ tripUpdate: { trip: { tripId: 't', scheduleRelationship }, timestamp: now - age, stopTimeUpdate: [] } }] })
  assert.equal(collectLiveTrips(feed('CANCELED', 7200), now).get('t').canceled, true)
  assert.deepEqual([collectLiveTrips(feed(0, 600), now).size, collectLiveTrips(feed(0, 3600), now).size], [1, 0])
})
