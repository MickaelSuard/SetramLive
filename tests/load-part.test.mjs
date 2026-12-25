import assert from 'node:assert/strict'
import test, { mock } from 'node:test'
import { loadPart } from '../src/utils/loadPart.ts'
import { fetchAgain } from '../src/utils/persist.ts'

/** Runs pending timers until `promise` settles. */
async function settled(promise) {
  let done = false
  const result = promise.then((value) => ({ value }), (error) => ({ error })).finally(() => { done = true })
  while (!done) { await new Promise((next) => setImmediate(next)); mock.timers.runAll() }
  return result
}
test.beforeEach(() => mock.timers.enable({ apis: ['setTimeout'] }))
test.afterEach(() => mock.timers.reset())

const failing = (times) => { let calls = 0; return { load: async () => { if (++calls <= times) throw new Error('coupure'); return 'cabine' }, calls: () => calls } }
test('une coupure brève ne se voit pas', async () => {
  const part = failing(2)
  assert.deepEqual(await settled(loadPart(part.load, async () => false)), { value: 'cabine' })
  assert.equal(part.calls(), 3)
})
test('une coupure longue rend la main pour proposer de réessayer', async () => {
  const { error } = await settled(loadPart(failing(9).load, async () => false))
  assert.equal(error.message, 'coupure')
})
test('après une mise en ligne, la page se recharge au lieu d’échouer', async () => {
  // The page is on its way out: nothing else is said, not even an error.
  const reloaded = new Promise((done) => { void loadPart(failing(9).load, async () => true, () => done('rechargée')).then(done, done) })
  assert.deepEqual(await settled(reloaded), { value: 'rechargée' })
})
test('un fichier de la cabine est redemandé après une coupure, pas après un refus net', async () => {
  const signal = new AbortController().signal, answers = [new Error('coupure'), 503, 200]; let asked = 0
  mock.method(globalThis, 'fetch', async () => { const next = answers[asked++]; if (next instanceof Error) throw next; return { status: next } })
  assert.equal((await settled(fetchAgain('/x', signal))).value.status, 200)
  assert.equal(asked, 3)
  answers.splice(0, 3, 404); asked = 0
  assert.equal((await settled(fetchAgain('/x', signal))).value.status, 404)
  assert.equal(asked, 1)
  mock.restoreAll()
})
