import test from 'node:test'
import assert from 'node:assert/strict'
import { pollWhileVisible } from '../src/utils/poll.ts'

function fakePage(t) {
  const page = Object.assign(new EventTarget(), { hidden: false })
  const previous = globalThis.document
  globalThis.document = page
  t.after(() => { globalThis.document = previous })
  t.mock.timers.enable({ apis: ['setTimeout'] })
  return { show(visible) { page.hidden = !visible; page.dispatchEvent(new Event('visibilitychange')) } }
}
const settle = () => new Promise(resolve => setImmediate(resolve))

test('le flux n’est plus demandé onglet caché et repart dès le retour', async t => {
  const page = fakePage(t)
  let calls = 0
  const stop = pollWhileVisible(async () => { calls++ }, 5000)
  await settle(); t.mock.timers.tick(5000); await settle()
  assert.equal(calls, 2)
  page.show(false); t.mock.timers.tick(60_000); await settle()
  assert.equal(calls, 2)
  page.show(true); await settle()
  assert.equal(calls, 3)
  t.mock.timers.tick(5000); await settle()
  assert.equal(calls, 4)
  stop(); t.mock.timers.tick(60_000); page.show(true); await settle()
  assert.equal(calls, 4)
})

test('un retour rapide ne lance pas deux requêtes en parallèle', async t => {
  const page = fakePage(t)
  let calls = 0, finish
  const stop = pollWhileVisible(() => { calls++; return new Promise(resolve => { finish = resolve }) }, 5000)
  page.show(false); page.show(true); await settle()
  assert.equal(calls, 1)
  finish(); await settle(); t.mock.timers.tick(5000); await settle()
  assert.equal(calls, 2)
  stop()
})
