import { divIcon } from 'leaflet'
import type { LeafletMouseEvent } from 'leaflet'
import { memo, useMemo } from 'react'
import { Marker, useMap } from 'react-leaflet'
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
  /** While a point is being chosen, the place under the vehicle is what was meant. */
  onPick?: (place: { lat: number; lng: number }) => void
}

export const BusMarker = memo(function BusMarker({ vehicle, selected, onSelect, onPick }: BusMarkerProps) {
  const map = useMap()
  const routeLabel = vehicle.route?.shortName ?? vehicle.routeId ?? vehicle.label
  const title = `${getVehicleEmoji(vehicle)} ${routeLabel} · ${formatDirection(vehicle)} · Véhicule ${vehicle.label}`
  const boarding = vehicleIsBoarding(vehicle)
  const kind = vehicleKind(vehicle)
  const bearing = Number.isFinite(vehicle.bearing) ? vehicle.bearing : undefined
  const routeColor = vehicle.route?.color ?? UNASSIGNED_COLOR
  const icon = useMemo(
    () =>
      divIcon({
        className: 'setram-vehicle-icon',
        html: `<span class="setram-vehicle-marker ${selected ? 'setram-vehicle-marker--selected' : ''}">
          <span class="setram-vehicle-pictogram">${vehiclePictogramSvg(kind, bearing, boarding, routeColor, vehicle.route?.shortName)}${boarding ? `<span class="vehicle-boarding" aria-hidden="true">${boardingMarkup}</span>` : ''}</span>
        </span>`,
        iconSize: [52, 58],
        iconAnchor: [26, 29],
      }),
    [bearing, boarding, kind, routeColor, selected, vehicle.route?.shortName],
  )
  const eventHandlers = useMemo(
    () => ({
      // Leaflet gives the place of the marker, not the one that was touched.
      click: ({ latlng, originalEvent }: LeafletMouseEvent) => { if (!onPick) { onSelect(vehicle.id); return } const { lat, lng } = Number.isFinite(originalEvent?.clientX) ? map.mouseEventToLatLng(originalEvent) : latlng; onPick({ lat, lng }) },
    }),
    [map, onSelect, onPick, vehicle.id],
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
