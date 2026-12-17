import test from 'node:test'
import assert from 'node:assert/strict'
import * as motion from '../src/utils/vehicle.ts'

const from = {lat:48, lng:.2, bearing:90}
const to = {lat:48.001, lng:.201, bearing:0}
const corner = [from,{lat:48,lng:.201},to]

test('si la prédiction sort du tracé, le bus suit la courbe jusqu’au relevé confirmé', () => {
  const correction={lat:48.0005,lng:.2005,bearing:0}
  const result=motion.guardBusPlayback?.(corner,from,to,from,correction,to)
  assert.ok(result?.path)
  assert.equal(result.target,to)
  assert.ok(Math.abs(result.path(.5).lng-.201)<1e-8)
})

test('si la branche est ambiguë, aucun trajet en diagonale n’est inventé', () => {
  const u=[from,{lat:48,lng:.202},{lat:48.0004,lng:.202},{lat:48.0004,lng:.2}]
  const end=u.at(-1)
  const result=motion.guardBusPlayback?.(u,from,end,from,end)
  assert.equal(result?.target,end)
  assert.equal(result?.path,undefined)
})

test('deux relevés hors parcours restent libres de suivre une déviation', () => {
  const offFrom={lat:48,lng:.195},offTo={lat:48.001,lng:.195}
  assert.equal(motion.guardBusPlayback?.(corner,offFrom,offTo,offFrom,offTo),undefined)
})

test('un court segment droit au bord de la voie conserve son animation', () => {
  const start={lat:48.00004,lng:.20008},end={lat:48.00005,lng:.20017}
  assert.equal(motion.guardBusPlayback?.(corner,start,end,start,end),undefined)
})
