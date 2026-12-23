import type { Stop } from '../types/transit'

export function getStopTransportKind(stop: Stop): 'tram' | 'bus' | 'mixed' | 'unknown' {
  const hasTram = stop.transportTypes.includes('Tram')
  const hasBus = stop.transportTypes.includes('Bus')
  if (hasTram && hasBus) return 'mixed'
  if (hasTram) return 'tram'
  return hasBus ? 'bus' : 'unknown'
}
