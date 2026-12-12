// Dampen discrete position updates without restarting the camera animation on each update.
export function followFraction(distance: number, elapsedMs: number, pixelFloor = 0.15) {
  if (distance <= pixelFloor || elapsedMs <= 0) return 0
  const dt = Math.min(elapsedMs, 40)
  const step = Math.min(distance, 10, Math.max(pixelFloor, distance * -Math.expm1(-dt / 125)))
  return step / distance
}
