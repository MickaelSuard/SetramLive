import test from 'node:test'
import assert from 'node:assert/strict'
import busPaths from '../src/constants/busPaths.json' with { type: 'json' }
import { followStreets } from '../src/utils/busPaths.ts'

const at = ([lat, lng]) => ({ lat, lng }), before = { lat: 48.03, lng: .2 }, after = { lat: 48.01, lng: .16 }
test('un tracé qui saute à travers les maisons passe par les rues, dans son sens seulement', () => {
  const jump = busPaths.find(({ via }) => via.length > 10), [from, to] = [at(jump.from), at(jump.to)]
  assert.deepEqual(followStreets([before, from, to, after], busPaths), [before, ...jump.via.map(at), after])
  assert.deepEqual(followStreets([before, to, from, after], busPaths), [before, to, from, after])
})
test('les tracés corrigés sont continus et ne reviennent jamais sur leurs pas', () => {
  const flat = ([lat, lng]) => [lng * 111_320 * Math.cos(48 * Math.PI / 180), lat * 111_320]
  for (const { via, long } of busPaths) if (via.length > 2) {
    const line = via.map(flat).filter((p, k, all) => !k || Math.hypot(p[0] - all[k - 1][0], p[1] - all[k - 1][1]) > .5)
    for (let k = 2; k < line.length; k++) { const [a, b, c] = line.slice(k - 2, k + 1), u = [b[0] - a[0], b[1] - a[1]], v = [c[0] - b[0], c[1] - b[1]]; assert.ok((u[0] * v[0] + u[1] * v[1]) / Math.hypot(...u) / Math.hypot(...v) > -.5, `${via[k - 1]}`) }
    assert.ok(long > 0)
  }
})
test('les autres tracés ne changent pas', () => {
  assert.deepEqual(followStreets([before, after], busPaths), [before, after])
})
