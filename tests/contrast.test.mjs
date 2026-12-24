import test from 'node:test'
import assert from 'node:assert/strict'
import { contrast, readable } from '../src/utils/color.ts'

test('le texte d’une ligne garde sa couleur officielle tant qu’elle se lit', () => {
  assert.ok(contrast('#5FB34C', '#FFFFFF') < 3 && contrast('#000000', '#FFFFFF') > 20)
  assert.equal(readable('#E4151E', '#FFFFFF'), '#FFFFFF')
  assert.equal(readable('#5FB34C', '#FFFFFF'), '#14201c')
  assert.ok(contrast('#5FB34C', readable('#5FB34C', '#FFFFFF')) > 4.5)
})
