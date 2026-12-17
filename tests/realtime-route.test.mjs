import test from 'node:test'
import assert from 'node:assert/strict'
import * as routes from '../src/utils/realtimeRoute.ts'

test('les T1 et T2 ont le modèle tram avant le chargement du réseau, pas T3', () => {
  assert.equal(routes.realtimeRoute?.('T1')?.type, 'Tram')
  assert.equal(routes.realtimeRoute?.('T2')?.type, 'Tram')
  assert.equal(routes.realtimeRoute?.('T3'), undefined)
})

test('le réseau chargé reste la source de référence', () => {
  const authoritative = { id: 'T1', type: 'Tram', longName: 'Destination du réseau' }
  assert.equal(routes.realtimeRoute?.('T1', { T1: authoritative }), authoritative)
})
