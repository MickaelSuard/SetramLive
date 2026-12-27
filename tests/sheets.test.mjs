import assert from 'node:assert/strict'
import test from 'node:test'
import { closing, linkTo, NOTHING, opening, readLink, readSheets } from '../src/utils/sheets.ts'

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
test('l’adresse d’une fiche la rouvre chez quelqu’un d’autre, et la fermer laisse sur la carte', () => {
  for (const sheet of [stop, bus, { kind: 'line', id: 'T1' }, { kind: 'stop', id: 'S:1 é&?' }, { kind: 'trip', id: 'moi~p.48.00823,0.19935' }]) {
    const read = readLink(new URL(linkTo(sheet), 'https://exemple.fr'))
    assert.deepEqual(read, { depth: 0, opened: [sheet], driven: null })
    assert.equal(closing(read), 0)
  }
  assert.deepEqual([linkTo(undefined), linkTo({ kind: 'near', id: 'me' })], ['/', '/'])
  for (const search of ['', '?x=1', '?arret=', `?arret=${'a'.repeat(200)}`, '?arret=constructor', '?ligne=__proto__']) assert.deepEqual(readLink({ search }), NOTHING)
})
test('un point choisi sur la carte reste après le # : l’hébergeur ne le reçoit pas, et les anciens liens marchent encore', () => {
  const url = new URL(linkTo({ kind: 'trip', id: 'p.48.00823,0.19935~a.X' }), 'https://exemple.fr')
  assert.equal(url.pathname + url.search, '/')
  assert.deepEqual(readLink({ search: '?trajet=moi~a.PLA_X' }).opened, [{ kind: 'trip', id: 'moi~a.PLA_X' }])
})
test('choisir un point sur la carte est un pas de plus ; ouvrir autre chose l’oublie', () => {
  const trip = { kind: 'trip', id: 'moi~' }, picking = { depth: 2, opened: [trip], driven: null, picking: 'to' }
  assert.deepEqual(readSheets({ sheets: picking }), picking)
  assert.deepEqual(readSheets({ sheets: { ...picking, picking: 'x' } }), { depth: 2, opened: [trip], driven: null })
  assert.deepEqual(opening(picking, stop, true).to, { depth: 3, opened: [trip, stop], driven: null })
  assert.equal(closing({ depth: 3, opened: [stop, trip], driven: null, picking: 'to' }), 2)
})
