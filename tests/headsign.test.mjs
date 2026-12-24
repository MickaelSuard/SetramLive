import test from 'node:test'
import assert from 'node:assert/strict'
import { createHeadsignFormatter } from '../src/utils/headsign.ts'

test('les destinations en capitales retrouvent les accents des noms d’arrêts', () => {
  const format = createHeadsignFormatter(['Université', 'Antarès-Stade Marie Marvingt', 'Théodore Monod', 'République', 'Éperon', 'St-Martin'])
  assert.equal(format('UNIVERSITE'), 'Université')
  assert.equal(format('ANTARES STADE'), 'Antarès Stade')
  assert.equal(format('THEODORE MONOD'), 'Théodore Monod')
  assert.equal(format('AUCHAN - EPERON'), 'Auchan - Éperon')
  assert.equal(format('OASIS PAR RAINE'), 'Oasis par Raine')
  assert.equal(format('FOUR  A CHANVRE'), 'Four à Chanvre')
  assert.equal(format('Les Croisettes'), 'Les Croisettes')
})
