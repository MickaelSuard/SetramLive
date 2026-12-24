import test from 'node:test'
import assert from 'node:assert/strict'
import { alignLiveStops, collectLiveTrips } from '../src/utils/livePassages.ts'

const now = 1800000000
const update = {trip:{tripId:'t',routeId:'T1'},stopTimeUpdate:[{stopId:'a',departure:{time:now+120},arrival:{time:now+90}},{stopId:'b',departure:{delay:30}},{stopId:'c',scheduleRelationship:1,arrival:{time:now+180}}]}
const feed = (tripUpdate, timestamp = now - 5) => ({header:{timestamp},entity:[{tripUpdate}]})

test('garde seulement les heures explicites du flux temps réel et préfère le départ',()=>{
  const trip = collectLiveTrips(feed(update), now).get('t')
  assert.deepEqual(trip.stops,[{stopId:'a',dueAt:now+120,skipped:false},{stopId:'b',dueAt:undefined,skipped:false},{stopId:'c',dueAt:now+180,skipped:true}])
  assert.equal(trip.canceled,false)
})
test('un flux périmé ne donne aucune heure, une course supprimée est signalée',()=>{
  assert.equal(collectLiveTrips(feed(update, now-120), now).size,0)
  assert.equal(collectLiveTrips(feed({...update,trip:{...update.trip,scheduleRelationship:3}}), now).get('t').canceled,true)
})
test('sur une boucle, deux passages au même arrêt gardent chacun leur heure',()=>{
  const pattern = ['gare','parc','gare','depot'].map(stopId=>({stopId}))
  const live = [['gare',1],['parc',2],['gare',3]].map(([stopId,dueAt])=>({stopId,dueAt,skipped:false}))
  assert.deepEqual(alignLiveStops(pattern,live).map(s=>s?.dueAt),[1,2,3,undefined])
  assert.deepEqual(alignLiveStops(pattern,live.slice(1)).map(s=>s?.dueAt),[undefined,2,3,undefined])
})
