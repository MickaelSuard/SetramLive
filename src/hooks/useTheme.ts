import { useEffect, useSyncExternalStore } from 'react'
import { useStoredPreference } from './useStoredPreference'

export type Theme = 'auto' | 'light' | 'dark'
const isTheme = (value: unknown): value is Theme => value === 'auto' || value === 'light' || value === 'dark'
const device = window.matchMedia('(prefers-color-scheme: dark)')
const watch = (tell: () => void) => { device.addEventListener('change', tell); return () => device.removeEventListener('change', tell) }

/** Light or dark, as the device unless the visitor has chosen. The page itself is coloured before anything is drawn, in `index.html`. */
export function useTheme() {
  const [theme, setTheme] = useStoredPreference<Theme>('theme', 'auto', isTheme), night = useSyncExternalStore(watch, () => device.matches), dark = theme === 'auto' ? night : theme === 'dark'
  useEffect(() => {
    document.documentElement.dataset.theme = dark ? 'dark' : 'light'
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', dark ? '#131d19' : '#145a49')
  }, [dark])
  return { theme, setTheme, dark }
}
