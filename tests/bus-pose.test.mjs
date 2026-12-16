import test from 'node:test'
import assert from 'node:assert/strict'
import * as motion from '../src/utils/vehicle.ts'

const bus = {lat:48, lng:.2, bearing:333, speed:0}
const route = [{lat:47.999,lng:.201},{lat:48.001,lng:.199}]
const angle = (a,b) => Math.abs((a-b+540)%360-180)

test('Polygone : un nouveau cap GPS en travers ne fait pas pivoter un bus immobile', () => {
  const before = motion.advanceBusPose?.(bus, undefined, route)
  const after = motion.advanceBusPose?.({...bus,bearing:45,speed:1}, before, route)
  assert.ok(before && after)
  assert.equal(after.bearing,before.bearing)
  assert.ok(angle(after.bearing,326)<1)
})

test('une position fiable sur la ligne fournit un cap initial sans déplacer le bus', () => {
  const sample = {...bus,bearing:45}
  const pose = motion.advanceBusPose?.(sample,undefined,route)
  assert.ok(pose && angle(pose.bearing,326)<1)
  assert.equal(pose.lat,sample.lat)
  assert.equal(pose.lng,sample.lng)
})

test('en déviation la direction suit le déplacement, pas le cap GPS ni le parcours', () => {
  let pose = motion.advanceBusPose?.({...bus, lng:.204, bearing:0,speed:18},undefined,route)
  for(let i=1;i<=30;i++) pose=motion.advanceBusPose?.({...bus, lng:.204+i*2/74480,bearing:0,speed:18},pose,route)
  assert.ok(pose && angle(pose.bearing,90)<5)
  assert.ok(pose.lng>.204)
})

test('un bus ne pivote pas pour une oscillation GPS inférieure à deux mètres au ralenti', () => {
  const pose = motion.advanceBusPose?.(bus)
  assert.ok(pose)
  assert.equal(motion.advanceBusPose({...bus,lng:.20001,speed:1,bearing:90},pose).bearing,333)
})
