import { ArrowUpRight, BusFront, TramFront } from 'lucide-react'
import { memo } from 'react'
import type { Vehicle } from '../types/transit'
import { formatAge } from '../utils/time'
import { RouteBadge } from './RouteBadge'

type VehicleCardProps = { vehicle: Vehicle; selected: boolean; onSelect: (vehicleId: string) => void }

export const VehicleCard = memo(function VehicleCard({ vehicle, selected, onSelect }: VehicleCardProps) {
  const tram = vehicle.route?.type === 'Tram'
  const VehicleIcon = tram ? TramFront : BusFront
  return (
    <button className="fleet-vehicle" type="button" aria-pressed={selected} data-vehicle-kind={tram ? 'tram' : 'bus'} onClick={() => onSelect(vehicle.id)}>
      <span className="fleet-vehicle-icon"><VehicleIcon size={18} aria-hidden="true" /></span>
      <span className="fleet-vehicle-copy"><strong>Véhicule {vehicle.label}</strong><small>{vehicle.destination ? `→ ${vehicle.destination}` : (vehicle.stopName ?? 'Direction non renseignée')}</small></span>
      <span className="fleet-vehicle-meta"><RouteBadge route={vehicle.route} fallback={vehicle.routeId ?? (tram ? 'Tram' : 'Bus')} /><small>{vehicle.signalLost ? 'Signal perdu' : formatAge(vehicle.timestamp)}</small></span>
      <ArrowUpRight className="fleet-vehicle-arrow" size={14} aria-hidden="true" />
    </button>
  )
})
