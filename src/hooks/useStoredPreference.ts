import { useEffect, useState } from 'react'

export function useStoredPreference<T>(name: string, fallback: T, isValid: (value: unknown) => value is T) {
  const key = `setram-live:${name}`
  const [value, setValue] = useState<T>(() => {
    try {
      const saved: unknown = JSON.parse(localStorage.getItem(key) ?? 'null')
      return isValid(saved) ? saved : fallback
    } catch { return fallback }
  })
  useEffect(() => {
    try { localStorage.setItem(key, JSON.stringify(value)) } catch { /* Optional storage. */ }
  }, [key, value])
  return [value, setValue] as const
}
