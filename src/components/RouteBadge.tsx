import { memo } from 'react'
import type { Route } from '../types/transit'

type RouteBadgeProps = {
  route?: Route
  fallback?: string
}

export const RouteBadge = memo(function RouteBadge({ route, fallback = '?' }: RouteBadgeProps) {
  return (
    <span
      className="route-badge"
      style={{
        backgroundColor: route?.color ?? '#52525b',
        color: route?.textColor ?? '#ffffff',
      }}
    >
      {route?.shortName ?? fallback}
    </span>
  )
})
