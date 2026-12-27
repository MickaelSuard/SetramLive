/** Lets the site open again without a network. Never needed for it to work. */
export function keepForOffline() {
  if (!('serviceWorker' in navigator)) return
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').then(() => navigator.serviceWorker.ready).then(({ active }) => {
      // Parts of the page keep arriving for a few seconds: the map, then its workers.
      window.setTimeout(() => {
        const files = performance.getEntriesByType('resource').map(({ name }) => name).filter((name) => name.startsWith(`${window.location.origin}/assets/`))
        active?.postMessage({ keep: ['/', '/reseau.bin', '/manifest.webmanifest', '/favicon.svg', ...new Set(files)] })
      }, 6_000)
    }).catch((error: unknown) => console.warn('Ouverture hors réseau indisponible', error))
  }, { once: true })
}
