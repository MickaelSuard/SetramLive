import { BusFront, Compass, Gauge, MapPin, Signal, TramFront, X } from 'lucide-react'
import type { Vehicle } from '../types/transit'
import { formatAge, formatClock, formatSpeed } from '../utils/time'
import { formatDirection } from '../utils/vehicle'
import { RouteBadge } from './RouteBadge'

type VehicleInfoPanelProps = {
  vehicle: Vehicle
  onClose: () => void
  following: boolean
  onResumeFollow: () => void
}

export function VehicleInfoPanel({ vehicle, onClose, following, onResumeFollow }: VehicleInfoPanelProps) {
  const VehicleIcon = vehicle.route?.type === 'Tram' ? TramFront : BusFront
  return (
    <div
      onPointerDown={(event) => event.stopPropagation()}
      onClick={(event) => event.stopPropagation()}
      className="map-detail overflow-y-auto p-3"
    >
      <div className="flex items-start gap-3">
        <VehicleIcon className="h-5 w-5 shrink-0 text-zinc-400" aria-hidden="true" />
        <RouteBadge route={vehicle.route} fallback={vehicle.routeId ?? 'Bus'} />
        <div className="min-w-0 flex-1">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <h2 className="truncate text-sm font-semibold sm:text-base">Véhicule {vehicle.label}</h2>
              <p className="mt-0.5 line-clamp-1 text-xs leading-snug text-zinc-400 sm:line-clamp-2 sm:text-sm">
                {vehicle.destination ? `Direction ${vehicle.destination}` : (vehicle.route?.longName ?? 'Ligne non renseignée')}
              </p>
            </div>
            <button
              type="button"
              title="Fermer"
              aria-label="Fermer la fiche véhicule"
              onClick={onClose}
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-md text-zinc-400 transition hover:bg-zinc-900 hover:text-zinc-100"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        </div>
      </div>

      <p className="mt-1 px-1 text-xs font-medium text-zinc-500">{vehicle.signalLost ? 'Signal interrompu' : vehicle.dwelling ? `À quai${vehicle.stopName ? ` · ${vehicle.stopName}` : ''}` : following ? 'Suivi actif' : 'Suivi en pause'}</p>
      {!following && <button type="button" className="min-h-11 rounded-md px-2 text-sm font-semibold text-sky-300" onClick={onResumeFollow}>Reprendre le suivi</button>}
      <div className="mt-2 grid grid-cols-2 gap-x-4 text-xs sm:mt-3 sm:text-sm">
        <InfoItem icon={Compass} label="Sens" value={formatDirection(vehicle)} />
        <InfoItem icon={Gauge} label="Vitesse" value={formatSpeed(vehicle.speed)} />
        <InfoItem icon={Signal} label="Signal" value={`${formatClock(vehicle.timestamp)} · ${formatAge(vehicle.timestamp)}`} />
        <InfoItem icon={MapPin} label="Arrêt proche" value={vehicle.stopName ?? 'Arrêt inconnu'} />
      </div>

      <section className="mt-1 border-t border-zinc-800 px-1 pt-2" aria-label="Prochains arrêts">
        <h3 className="text-sm font-semibold">Prochains arrêts</h3>
        {vehicle.upcomingStops?.length ? (
          <ol className="mt-1 divide-y divide-zinc-800 text-sm">
            {vehicle.upcomingStops.map((stop, index) => (
              <li key={`${stop.sequence}:${stop.stopId}`} className="flex items-baseline gap-2 py-1.5">
                <span aria-hidden="true" className="w-4 shrink-0 text-xs tabular-nums text-zinc-500">{index + 1}</span>
                <span className={index === 0 ? 'font-semibold' : undefined}>{stop.name}</span>
              </li>
            ))}
          </ol>
        ) : <p className="mt-1 text-xs text-zinc-500">{vehicle.upcomingStops ? 'Fin de parcours.' : 'Prochains arrêts non disponibles pour ce véhicule.'}</p>}
      </section>
    </div>
  )
}

function InfoItem({
  icon: Icon,
  label,
  value,
}: {
  icon: typeof Compass
  label: string
  value: string
}) {
  return (
    <div className="min-w-0 border-t border-zinc-800 px-1 py-2">
      <div className="mb-1 flex items-center gap-1.5 text-xs text-zinc-500">
        <Icon className="h-3.5 w-3.5" aria-hidden="true" />
        <span>{label}</span>
      </div>
      <div className="truncate text-zinc-100">{value}</div>
    </div>
  )
}
