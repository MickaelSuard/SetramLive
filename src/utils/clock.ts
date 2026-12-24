let offset = 0

/** Current time in ms, corrected when the device clock is wrong. */
export function clockNow() { return Date.now() + offset }

/** A phone set a minute off would show every vehicle as lost: compare its clock with our own server once. */
export async function syncClock() {
  try {
    const sent = Date.now()
    const response = await fetch('/favicon.svg', { method: 'HEAD', cache: 'no-store' })
    const date = Date.parse(response.headers.get('date') ?? '')
    const received = Date.now()
    // The header has a resolution of one second; ignore slow answers and differences that change nothing.
    if (!Number.isFinite(date) || received - sent > 4_000) return
    const difference = date + 500 - (sent + received) / 2
    offset = Math.abs(difference) > 3_000 ? difference : 0
  } catch { /* Keep the device clock. */ }
}
