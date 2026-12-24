import test from 'node:test'
import assert from 'node:assert/strict'
import { nextFeedDelay, pollWhileVisible } from '../src/utils/poll.ts'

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

test('le sondage se cale juste après chaque publication du flux', () => {
  let time = 3_700, published = -1, misses = 0, polls = 0; const waits = []
  while (time < 600_000) {
    const current = Math.floor(time / 10_000), changed = current !== published
    if (changed && published >= 0) waits.push(time - current * 10_000)
    time += nextFeedDelay(changed, misses); misses = changed ? 0 : misses + 1; published = current; polls++
  }
  assert.equal(waits.length, 59, 'aucune publication manquée')
  assert.ok(waits.slice(5).every(wait => wait <= 1_300), String(Math.max(...waits.slice(5))))
  assert.ok(polls < 120, `moins de requêtes qu’un sondage toutes les 5 s : ${polls}`)
})
