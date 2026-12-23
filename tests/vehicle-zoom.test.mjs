import test from 'node:test'
import assert from 'node:assert/strict'
import { createExpression } from '@maplibre/maplibre-gl-style-spec'
import * as zoomPaint from '../src/utils/vehicleZoom.ts'

function valueAt(property, zoom, selected = false) {
  const expression = createExpression(property)
  assert.equal(expression.result, 'success')
  return expression.value.evaluate({ zoom }, { properties: { selected } })
}

test('un zoom fractionnaire affiche exactement un rendu, même au seuil', () => {
  const { iconMax, volumeMin } = zoomPaint.vehicleZoomRanges?.(true) ?? {}
  assert.ok(volumeMin >= 17.5 && volumeMin <= 18)
  for (const zoom of [14.5, 16, volumeMin - .001, volumeMin, volumeMin + .001, 19]) {
    assert.notEqual(zoom < iconMax, zoom >= volumeMin)
  }
  assert.ok(zoomPaint.vehicleZoomRanges(false).iconMax > 19)
})

test('en perspective, l’icône grandit avant le passage au volume sans devenir minuscule', () => {
  const expr = zoomPaint.vehicleIconSize?.(true)
  for (const selected of [false, true]) {
    const wide = valueAt(expr, 15, selected), mid = valueAt(expr, 17, selected), near = valueAt(expr, 17.74, selected)
    assert.ok(wide >= .88 && wide < mid && mid < near)
    assert.equal(valueAt(zoomPaint.vehicleIconSize(false), 19, selected), wide)
  }
})

test('en vue d’ensemble les icônes sont plus petites, et le véhicule choisi ressort', () => {
  for (const spatial of [false, true]) {
    const expr = zoomPaint.vehicleIconSize(spatial)
    assert.ok(valueAt(expr, 12.6) < .6 && valueAt(expr, 12.6) > .45)
    assert.ok(valueAt(expr, 12.6, true) > valueAt(expr, 12.6) * 1.4)
  }
})
