import test from 'node:test'
import assert from 'node:assert/strict'
import { createExpression } from '@maplibre/maplibre-gl-style-spec'
import * as zoomPaint from '../src/utils/vehicleZoom.ts'

function opacity(property, zoom) {
  const expression = createExpression(property)
  assert.equal(expression.result, 'success')
  return expression.value.evaluate({ zoom })
}

test('le zoom croise progressivement icône et volume sans perdre le repère', () => {
  const opacityAt = zoom => [opacity(zoomPaint.vehicleIconOpacity?.(true), zoom), opacity(zoomPaint.VEHICLE_VOLUME_OPACITY, zoom)]
  assert.deepEqual(opacityAt(15.55), [1, 0])
  assert.ok(opacityAt(17.4).every(value => value > 0 && value < 1))
  assert.deepEqual(opacityAt(18.3), [0, 1])
  let previous = [1, 0]
  for (let i = 0; i <= 160; i++) {
    const pair = opacityAt(15 + i / 40)
    assert.ok(pair[0] <= previous[0] && pair[1] >= previous[1])
    assert.ok(Math.max(...pair) >= .72)
    previous = pair
  }
  assert.equal(opacity(zoomPaint.vehicleIconOpacity?.(false), 19), 1)
})
