import { useEffect, useState } from 'react'

type InstallPrompt = Event & { prompt: () => Promise<unknown> }
let offered: InstallPrompt | undefined
// The browser offers it once, often before anything is drawn.
window.addEventListener('beforeinstallprompt', (event) => { event.preventDefault(); offered = event as InstallPrompt })

const isInstalled = () => window.matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true
const isApple = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || /Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1

/** How to put the site on the home screen: a button where the browser allows it, the gesture to make on iPhone, nothing elsewhere. */
export function useInstall(): { install?: () => void; byHand: boolean } {
  const [prompt, setPrompt] = useState(offered)
  useEffect(() => {
    const change = (event: Event) => { offered = event.type === 'appinstalled' ? undefined : event as InstallPrompt; setPrompt(offered) }
    window.addEventListener('beforeinstallprompt', change)
    window.addEventListener('appinstalled', change)
    return () => { window.removeEventListener('beforeinstallprompt', change); window.removeEventListener('appinstalled', change) }
  }, [])
  if (isInstalled()) return { byHand: false }
  return { install: prompt && (() => { offered = undefined; setPrompt(undefined); void prompt.prompt() }), byHand: !prompt && isApple() }
}
