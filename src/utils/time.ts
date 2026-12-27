import { clockNow } from './clock'

export function formatClock(timestamp?: number) {
  if (!timestamp) {
    return 'Non reçu'
  }

  return new Intl.DateTimeFormat('fr-FR', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).format(new Date(timestamp * 1000))
}

export function formatAge(timestamp?: number) {
  if (!timestamp) {
    return 'Jamais'
  }

  const diffSeconds = Math.max(0, Math.round((clockNow() - timestamp * 1000) / 1000))

  if (diffSeconds < 60) {
    return `${diffSeconds}s`
  }

  const minutes = Math.round(diffSeconds / 60)

  if (minutes < 60) {
    return `${minutes} min`
  }

  return `${Math.round(minutes / 60)} h`
}

export function formatSpeed(speed?: number) {
  if (!Number.isFinite(speed)) {
    return undefined
  }

  return `${Math.round(speed ?? 0)} km/h`
}

const shortTime = new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', hour: '2-digit', minute: '2-digit' })
const weekday = new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', weekday: 'long' })
const calendarDay = new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', day: 'numeric', month: 'short' })
const dayKey = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris' })

/** Le Mans time, whatever the device's time zone. */
export function formatTime(epoch: number) { return shortTime.format(epoch * 1000) }

/** Waiting time for a passage: "proche", "6 min", then the clock time alone beyond an hour. */
export function formatWait(dueAt: number, now: number) {
  const minutes = Math.floor((dueAt - now) / 60)
  if (minutes < 1) return 'proche'
  return minutes < 60 ? `${minutes} min` : undefined
}

/** Names the day when a passage is not today, once the night is over. */
export function formatDay(dueAt: number, now: number) {
  if (dayKey.format(dueAt * 1000) === dayKey.format(now * 1000) || dueAt - now < 4 * 3600) return undefined
  if (dayKey.format(dueAt * 1000) === dayKey.format((now + 86_400) * 1000)) return 'demain'
  return dueAt - now < 6 * 86_400 ? weekday.format(dueAt * 1000) : calendarDay.format(dueAt * 1000)
}
