import assert from 'node:assert/strict'
import test from 'node:test'
import { closing, NOTHING, opening, readSheets } from '../src/utils/sheets.ts'

const tram = { kind: 'vehicle', id: '1001' }, bus = { kind: 'vehicle', id: '42' }, stop = { kind: 'stop', id: 'A' }
test('chaque fiche ouverte depuis une autre ajoute un pas, et se ferme d’un pas', () => {
  const first = opening(NOTHING, tram, false), second = opening(first.to, stop, true)
  assert.deepEqual([first.push, second.push], [true, true])
  assert.deepEqual(second.to, { depth: 2, opened: [tram, stop], driven: null })
  assert.deepEqual([closing(first.to), closing(second.to)], [1, 1])
})
test('choisir un autre véhicule sur la carte remplace la fiche ; la fermer revient à la carte sans quitter le site', () => {
  const { to, push } = opening({ depth: 2, opened: [tram, stop], driven: null }, bus, false)
  assert.equal(push, false)
  assert.deepEqual(to, { depth: 2, opened: [bus], driven: null })
  assert.equal(closing(to), 2)
})
test('fermer la fiche depuis la cabine ferme aussi la cabine', () => {
  assert.equal(closing({ depth: 2, opened: [tram], driven: '1001' }), 2)
  assert.equal(closing({ depth: 3, opened: [stop, tram], driven: '1001' }), 2)
})
test('fermer ne recule jamais au-delà des pas du site', () => assert.equal(closing({ depth: 0, opened: [tram, stop], driven: null }), 0))
test('un historique inconnu ou abîmé est ignoré', () => {
  for (const state of [null, undefined, 3, {}, { sheets: { depth: -1, opened: [] } }, { sheets: { depth: 1, opened: [{ kind: 'autre', id: 'x' }] } }, { sheets: { depth: 1, opened: 'x' } }]) assert.deepEqual(readSheets(state), NOTHING)
  assert.deepEqual(readSheets({ sheets: { depth: 1, opened: [tram] } }), { depth: 1, opened: [tram], driven: null })
})
test('depuis Autour de moi, choisir sur la carte puis fermer y ramène', () => {
  const near = { kind: 'near', id: 'me' }, first = opening(opening(NOTHING, near, false).to, stop, false), second = opening(first.to, tram, false)
  assert.deepEqual([first.push, first.to], [true, { depth: 2, opened: [near, stop], driven: null }])
  assert.deepEqual([second.push, second.to, closing(second.to)], [false, { depth: 2, opened: [near, tram], driven: null }, 1])
  assert.deepEqual(opening(second.to, near, false), { to: { depth: 2, opened: [near], driven: null }, push: false })
})
