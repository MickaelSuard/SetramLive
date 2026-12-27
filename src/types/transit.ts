export type LatLng = {
  lat: number
  lng: number
}

export type Bounds = {
  north: number
  south: number
  east: number
  west: number
}

export type Stop = LatLng & {
  id: string
  name: string
  code?: string
  locationType: '0' | '1' | string
  parentStation?: string
  parentStationName?: string
  /** Whether a wheelchair can board, where the operator says so. */
  wheelchair?: boolean
  routeIds: string[]
  transportTypes: Array<Route['type']>
}

export type Route = {
  id: string
  shortName: string
  longName: string
  color: string
  textColor: string
  type: 'Tram' | 'Bus' | 'Transport'
  sortOrder: number
}

export type Shape = {
  id: string
  routeId: string
  points: LatLng[]
  bounds: Bounds
  mappedRails?: boolean
}

export type TripInfo = {
  id: string
  routeId?: string
  serviceId?: string
  shapeId?: string
  /** Index of the trip's first departure in `Timetable.times`. */
  timesAt?: number
  headsign?: string
  directionId?: number
}

export type ServiceCalendar = { weekdays: boolean[]; startDate: string; endDate: string; exceptions: Record<string, 1 | 2> }

/** `times` holds seconds since the start of the service day for every stop of every trip, trip after trip. */
export type Timetable = { times: Int32Array; services: Record<string, ServiceCalendar> }

export type TripStop = { stopId: string; stationId: string; sequence: number; name: string; headsign?: string }

export type StaticNetwork = {
  stops: Stop[]
  stationStops: Stop[]
  stopsById: Record<string, Stop>
  routes: Route[]
  routesById: Record<string, Route>
  shapes: Shape[]
  tripRouteIds: Record<string, string>
  tripShapeIds: Record<string, string>
  tripsById: Record<string, TripInfo>
  tripStopsByTripId: Record<string, TripStop[]>
  timetable: Timetable
}

export type Vehicle = LatLng & {
  id: string
  label: string
  routeId?: string
  tripId?: string
  directionId?: number
  stopId?: string
  stopName?: string
  bearing?: number
  stopSequence?: number
  stopStatus?: 'stopped' | 'transit'
  destination?: string
  upcomingStops?: TripStop[]
  speed?: number
  timestamp?: number
  status?: string
  signalLost?: boolean
  /** Stands at one end of its line, where vehicles stop reporting until they leave. */
  atTerminus?: boolean
  waiting?: boolean
  /** Its position makes no sense yet: known, but not on the map. */
  unplaced?: boolean
  dwelling?: boolean
  route?: Route
}

export type RealtimeSnapshot = {
  vehicles: Vehicle[]
  feedTimestamp?: number
  fetchedAt: number
  version?: string
}

export type LoadStatus = 'idle' | 'loading' | 'ready' | 'error'
