import test from 'node:test'
import assert from 'node:assert/strict'
import * as rt from '../src/utils/livePassages.ts'

const now = 1800000000
const update = {trip:{tripId:'t',routeId:'T1'},stopTimeUpdate:[{stopId:'a',departure:{time:now+120},arrival:{time:now+90}},{stopId:'b',departure:{delay:30}},{stopId:'c',scheduleRelationship:1,arrival:{time:now+180}}]}
test('garde seulement les heures explicites du flux temps réel et préfère le départ',()=>{
  const passages = rt.collectLivePassages?.({header:{timestamp:now-5},entity:[{tripUpdate:update}]}, now)
  assert.deepEqual(passages,[{tripId:'t',routeId:'T1',stopId:'a',dueAt:now+120}])
})
test('ne remplace pas un flux périmé ou une course annulée par des horaires théoriques',()=>{
  assert.deepEqual(rt.collectLivePassages?.({header:{timestamp:now-120},entity:[{tripUpdate:update}]}, now),[])
  assert.deepEqual(rt.collectLivePassages?.({header:{timestamp:now},entity:[{tripUpdate:{...update,trip:{...update.trip,scheduleRelationship:3}}}]}, now),[])
})
