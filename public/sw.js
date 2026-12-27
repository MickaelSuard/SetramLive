// Opens the site without a network: the page and its files, the timetable shipped with it and the map already seen.
// Live positions and predictions are never kept: outdated ones would mislead.
const SITE = 'site-1', MAP = 'carte-1', LIMITS = { [SITE]: 90, [MAP]: 300 }, PATIENCE_MS = 4_000
const FRESH = ['/reseau.bin', '/marche.bin', '/manifest.webmanifest', '/favicon.svg', '/apple-touch-icon.png']

self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', (event) => event.waitUntil((async () => {
  for (const name of await caches.keys()) if (/^(site|carte)-/.test(name) && !(name in LIMITS)) await caches.delete(name)
  await self.clients.claim()
})()))

// The first page is loaded before this worker exists: it sends the list of what it is made of.
self.addEventListener('message', (event) => {
  if (!Array.isArray(event.data?.keep)) return
  event.waitUntil((async () => {
    const site = await caches.open(SITE)
    for (const url of event.data.keep.slice(0, 60)) {
      if (new URL(url, self.location.origin).origin !== self.location.origin || await site.match(url)) continue
      await fetch(url).then((response) => (url === '/' ? keepPage : keep)(SITE, url, response)).catch(() => undefined)
    }
  })())
})

self.addEventListener('fetch', (event) => {
  const { request } = event, url = new URL(request.url)
  if (request.method !== 'GET') return
  if (url.origin === self.location.origin) {
    // Every address of the site is the same page.
    if (request.mode === 'navigate') { if (url.pathname === '/') event.respondWith(fresh(event, SITE, '/', keepPage)) }
    else if (url.pathname.startsWith('/assets/')) event.respondWith(known(event, SITE))
    else if (FRESH.includes(url.pathname)) event.respondWith(fresh(event, SITE, url.pathname))
  } else if (url.hostname === 'tiles.openfreemap.org') event.respondWith(/^\/(styles\/|planet$)/.test(url.pathname) ? fresh(event, MAP, request.url) : known(event, MAP))
})

const held = (name, key) => caches.open(name).then((cache) => cache.match(key)).catch(() => undefined)

/** The network's answer, or the one kept if it fails or takes too long. */
async function fresh(event, name, key, store = keep) {
  const asked = fetch(event.request)
  event.waitUntil(asked.then((response) => store(name, key, response.clone())).catch(() => undefined))
  const late = new Promise((done) => setTimeout(done, PATIENCE_MS)).then(() => held(name, key))
  try {
    const response = await Promise.race([asked, late]) ?? await asked
    return response.status >= 500 ? await held(name, key) ?? response : response
  } catch (error) {
    const old = await held(name, key)
    if (old) return old
    throw error
  }
}

/** The page is kept only once the files it names are: it would otherwise open blank without a network. */
async function keepPage(name, key, response) {
  if (response.status !== 200) return
  const files = [...(await response.clone().text()).matchAll(/"(\/assets\/[^"]+)"/g)].map(([, file]) => file)
  for (const file of files) if (!await held(name, file)) { await keep(name, file, await fetch(file)); if (!await held(name, file)) return }
  await keep(name, key, response)
}

/** Files whose name changes with their content. */
async function known(event, name) {
  const old = await held(name, event.request.url)
  if (old) return old
  const response = await fetch(event.request)
  event.waitUntil(keep(name, event.request.url, response.clone()))
  return response
}

let kept = 0
async function keep(name, key, response) {
  // A host may answer a missing file with the page itself.
  if (response.status !== 200 || key.includes('/assets/') && response.headers.get('content-type')?.includes('html')) return
  try {
    const cache = await caches.open(name)
    await cache.put(key, response)
    if (kept++ % 25) return
    const all = await cache.keys()
    for (const old of all.slice(0, Math.max(0, all.length - LIMITS[name]))) await cache.delete(old)
  } catch { /* Storage full or refused: the site works as before. */ }
}
