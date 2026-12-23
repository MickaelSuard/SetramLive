import { divIcon } from 'leaflet'
import { memo, useMemo } from 'react'
import { Marker } from 'react-leaflet'
import type { Vehicle } from '../types/transit'
import { formatDirection, getVehicleEmoji } from '../utils/vehicle'
import { UNASSIGNED_COLOR } from '../utils/color'
import { vehicleIsBoarding, vehicleKind } from '../utils/vehicleModels'
import { boardingMarkup } from './boardingMarkup'
import { vehiclePictogramSvg } from './vehiclePictograms'

type BusMarkerProps = {
  vehicle: Vehicle
  selected: boolean
  onSelect: (vehicleId: string) => void
}

export const BusMarker = memo(function BusMarker({ vehicle, selected, onSelect }: BusMarkerProps) {
  const routeLabel = vehicle.route?.shortName ?? vehicle.routeId ?? vehicle.label
  const title = `${getVehicleEmoji(vehicle)} ${routeLabel} · ${formatDirection(vehicle)} · Véhicule ${vehicle.label}`
  const boarding = vehicleIsBoarding(vehicle)
  const kind = vehicleKind(vehicle)
  const bearing = Number.isFinite(vehicle.bearing) ? vehicle.bearing : undefined
  const routeColor = vehicle.route?.color ?? UNASSIGNED_COLOR
  const textColor = vehicle.route?.textColor ?? '#ffffff'
  const icon = useMemo(
    () =>
      divIcon({
        className: 'setram-vehicle-icon',
        html: `<span class="setram-vehicle-marker ${selected ? 'setram-vehicle-marker--selected' : ''}">
          <span class="setram-vehicle-pictogram" style="transform:rotate(${bearing === undefined ? 0 : bearing - 90}deg)">${vehiclePictogramSvg(kind, bearing !== undefined, boarding, routeColor)}${boarding ? `<span class="vehicle-boarding" aria-hidden="true">${boardingMarkup}</span>` : ''}</span>
          <span class="setram-vehicle-route" style="background:${escapeHtml(
            routeColor,
          )};color:${escapeHtml(textColor)}">${escapeHtml(routeLabel)}</span>
        </span>`,
        iconSize: [52, 58],
        iconAnchor: [26, 29],
      }),
    [bearing, boarding, kind, routeColor, routeLabel, selected, textColor],
  )
  const eventHandlers = useMemo(
    () => ({
      click: () => onSelect(vehicle.id),
    }),
    [onSelect, vehicle.id],
  )

  return (
    <Marker
      position={[vehicle.lat, vehicle.lng]}
      icon={icon}
      eventHandlers={eventHandlers}
      title={title}
      alt={title}
      keyboard
      riseOnHover
      zIndexOffset={selected ? 1000 : 500}
    />
  )
})

function escapeHtml(value: string) {
  return value.replace(
    /[&<>"']/g,
    (character) =>
      ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#039;',
      })[character] ?? character,
  )
}
