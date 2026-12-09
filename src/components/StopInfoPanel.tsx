import { BusFront, ChevronRight, MapPin, TramFront, X } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import type { Route, StaticNetwork, Stop, Vehicle } from '../types/transit'
import { getStopTransportKind } from '../utils/schedule'
import { fetchLivePassages } from '../services/realtime'
import type { LivePassage } from '../utils/livePassages'
import { RouteBadge } from './RouteBadge'

type StopInfoPanelProps = {
  stop: Stop
  network: StaticNetwork
  vehicles: Vehicle[]
  onClose: () => void
  onSelectVehicle: (vehicleId: string) => void
}

export function StopInfoPanel({ stop, network, vehicles, onClose, onSelectVehicle }: StopInfoPanelProps) {
  const [live, setLive] = useState<{ rows: LivePassage[]; now: number }>({ rows: [], now: 0 })
  const transportKind = getStopTransportKind(stop)
  const routes = useMemo(
    () => stop.routeIds.map((routeId) => network.routesById[routeId]).filter((route): route is Route => Boolean(route)),
    [network.routesById, stop.routeIds],
  )
  const upcomingDepartures = live.rows.filter(row => row.stopId === stop.id || network.stopsById[row.stopId]?.parentStation === stop.id).slice(0, 16)
  const vehiclesByTripId = useMemo(
    () => new Map(vehicles.filter((vehicle) => vehicle.tripId && !vehicle.signalLost).map((vehicle) => [vehicle.tripId, vehicle])),
    [vehicles],
  )

  useEffect(() => {
    const controller = new AbortController()
    let next: number | undefined
    async function refresh() {
      const rows = await fetchLivePassages(controller.signal).catch(() => [])
      if (controller.signal.aborted) return
      setLive({ rows, now: Date.now() / 1000 })
      next = window.setTimeout(refresh, 15_000)
    }
    void refresh()
    return () => { controller.abort(); window.clearTimeout(next) }
  }, [])

  return (
    <div
      onPointerDown={(event) => event.stopPropagation()}
      onClick={(event) => event.stopPropagation()}
      className="map-detail flex flex-col overflow-hidden"
    >
      <div className="flex shrink-0 items-start gap-3 border-b border-zinc-800 p-3">
        <span
          className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-md border ${getStopKindClassName(
            transportKind,
          )}`}
          aria-hidden="true"
        >
          {transportKind === 'tram' ? <TramFront className="h-5 w-5" /> : <BusFront className="h-5 w-5" />}
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="flex min-w-0 items-center gap-1.5 text-xs font-medium uppercase text-zinc-500">
                <MapPin className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span className="truncate">{getStopKindLabel(transportKind)}</span>
              </div>
              <h2 className="mt-0.5 line-clamp-2 text-base font-semibold leading-tight">{stop.name}</h2>
            </div>
            <button
              type="button"
              title="Fermer"
              aria-label="Fermer la fiche arrêt"
              onClick={onClose}
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-md text-zinc-400 transition hover:bg-zinc-900 hover:text-zinc-100"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>

          {routes.length ? (
            <div className="mt-2 flex gap-1.5 overflow-x-auto pb-1">
              {routes.slice(0, 10).map((route) => (
                <RouteBadge key={route.id} route={route} />
              ))}
            </div>
          ) : null}
        </div>
      </div>

      {upcomingDepartures.length > 0 && <div className="min-h-0 overflow-y-auto overscroll-contain p-3">
        <h3 className="mb-2 text-xs font-semibold uppercase text-zinc-500">Passages en temps réel</h3>
        <div className="space-y-2">
          {upcomingDepartures.map(({ tripId, stopId, dueAt, routeId }) => {
            const trip = network.tripsById[tripId]
            const id = routeId ?? trip?.routeId
            const route = id ? network.routesById[id] : undefined
            const vehicle = vehiclesByTripId.get(tripId)
            const minutes = Math.max(0, Math.ceil((dueAt - live.now) / 60))
            return <button key={JSON.stringify([tripId, stopId, dueAt])} type="button" disabled={!vehicle}
              onClick={() => vehicle && onSelectVehicle(vehicle.id)}
              className="grid w-full grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-2 rounded-md bg-zinc-900 p-2.5 text-left enabled:hover:bg-zinc-800">
              <RouteBadge route={route} fallback={id ?? '–'} />
              <span className="truncate text-sm font-medium">{trip?.headsign ? `vers ${trip.headsign}` : route?.shortName}</span>
              <span className="flex items-center gap-1 text-right text-xs">
                <span><strong className="block tabular-nums">{mansTime.format(dueAt * 1000)}</strong><span className="text-sky-300">{minutes ? `Dans ${minutes} min` : 'Maintenant'}</span></span>
                {vehicle && <ChevronRight className="h-4 w-4" aria-hidden="true" />}
              </span>
            </button>
          })}
        </div>
      </div>}
    </div>
  )
}

const mansTime = new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', hour: '2-digit', minute: '2-digit' })

function getStopKindLabel(kind: ReturnType<typeof getStopTransportKind>) {
  if (kind === 'tram') {
    return 'Arrêt tram'
  }

  if (kind === 'bus') {
    return 'Arrêt bus'
  }

  if (kind === 'mixed') {
    return 'Bus et tram'
  }

  return 'Arrêt'
}

function getStopKindClassName(kind: ReturnType<typeof getStopTransportKind>) {
  if (kind === 'tram') {
    return 'border-sky-400 bg-sky-500 text-white'
  }

  if (kind === 'mixed') {
    return 'border-emerald-300 bg-emerald-500 text-zinc-950'
  }

  return 'border-red-400 bg-red-600 text-white'
}
