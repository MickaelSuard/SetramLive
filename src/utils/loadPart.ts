const PAUSES_MS = [500, 2_000]
const RELOADED = 'setram-live:reloaded'
const pause = (ms: number) => new Promise((done) => setTimeout(done, ms))

/**
 * Downloads a part of the app, trying again after a short cut. File names change with every release and the old ones are
 * gone: a page left open since then has to reload.
 */
export async function loadPart<T>(load: () => Promise<T>, outdated: () => Promise<boolean> = isOutdated, reload = () => window.location.reload()): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      const part = await load()
      if (attempt) forget()
      return part
    } catch (error) {
      if (attempt < PAUSES_MS.length) { await pause(PAUSES_MS[attempt]); continue }
      if (await outdated()) { reload(); return new Promise(() => undefined) }
      throw error
    }
  }
}

function forget() { try { sessionStorage.removeItem(RELOADED) } catch { /* Private browsing. */ } }

/** Whether the site now serves another release. True once per release, so that a page never reloads in a loop. */
async function isOutdated() {
  try {
    const running = document.querySelector<HTMLScriptElement>('script[type="module"][src*="/assets/"]')?.src
    if (!running) return false
    const response = await fetch('/', { cache: 'no-store', signal: AbortSignal.timeout(6_000) }), page = response.ok ? await response.text() : ''
    const served = page.match(/\/assets\/index-[\w-]+\.js/)?.[0]
    if (!served || running.endsWith(served) || sessionStorage.getItem(RELOADED) === served) return false
    sessionStorage.setItem(RELOADED, served)
    return true
  } catch { return false }
}
