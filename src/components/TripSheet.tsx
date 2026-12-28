import { ArrowUpDown, BellRing, ChevronRight, Footprints, Route as RouteIcon, Search, X } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import type { MyPlace } from '../hooks/useMyPlace'
import { useStreets } from '../hooks/useStreets'
import type { StaticNetwork, Stop, TripStop, Vehicle } from '../types/transit'
import { Planner, refresh } from '../utils/journeys'
import type { Journey, RideLeg, Spot } from '../utils/journeys'
import { linesAt } from '../utils/connections'
import { findStops } from '../utils/findStops'
import type { LiveTrip } from '../utils/livePassages'
import { formatDistance, isInTown } from '../utils/nearby'
import type { Place } from '../utils/nearby'
import { punctuality } from '../utils/punctuality'
import type { Ride } from '../utils/ride'
import { formatDay, formatTime, formatWait } from '../utils/time'
import { readTrip, traceOf, writeTrip } from '../utils/trip'
import type { Side } from '../utils/sheets'
import type { Trace, TripEnd } from '../utils/trip'
import { Delay } from './Delay'
import { Legend } from './Legend'
import { LineDots } from './LineDots'
import { RouteBadge } from './RouteBadge'
import { ShareButton } from './ShareButton'
import { AlertNotes, TroubleBrief } from './Trouble'
import type { Troubles } from './Trouble'

/** Kept while a vehicle or a stop of the journey is looked at. */
export type TripChoice = { leave?: number; /** The journey asked for, the one shown for it, and whether the visitor picked it. */ id?: string; journey?: Journey; picked?: boolean; /** The one they had picked no longer runs. */ lost?: boolean }
const minutes = (time: number) => Math.max(1, Math.round(time / 60))
const lasting = (time: number) => { const all = minutes(time); return all < 60 ? `${all} min` : `${Math.floor(all / 60)} h ${String(all % 60).padStart(2, '0')}` }

/** Between two times as they are shown, or the sum would look wrong. */
const between = (from: number, to: number) => lasting((Math.floor(to / 60) - Math.floor(from / 60)) * 60)

export function TripEntry({ onOpen, label, detail }: { onOpen: () => void; label: string; detail: string }) {
  return (
    <button type="button" className="row entry" onClick={onOpen}>
      <RouteIcon size={20} aria-hidden="true" />
      <span className="row-main"><strong>{label}</strong><small>{detail}</small></span>
      <ChevronRight size={20} aria-hidden="true" />
    </button>
  )
}

export function TripHead({ id, onClose }: { id: string; onClose: () => void }) {
  return (
    <div className="sheet-head">
      <div className="sheet-title"><h2>Itinéraire</h2></div>
      {readTrip(id).to && <ShareButton selection={{ kind: 'trip', id }} title="Itinéraire" />}
      <button type="button" className="icon-button" aria-label="Fermer l’itinéraire" onClick={onClose}><X size={20} aria-hidden="true" /></button>
    </div>
  )
}

type TripSheetProps = Troubles & {
  id: string; network: StaticNetwork; place: MyPlace; live: ReadonlyMap<string, LiveTrip>; now: number; vehicles: Vehicle[]; myStops: ReadonlyArray<{ stop: Stop }>; choice: TripChoice
  onChoice: (choice: TripChoice) => void; onChange: (id: string) => void; onPick: (side: Side) => void; onTrace: (trace: Trace | undefined) => void; onSelectVehicle: (vehicleId: string) => void; onSelectLine: (routeId: string) => void
  ride: Ride | null; onRide: OnRide; /** A name is being typed: the keyboard takes half the screen. */ onTyping: (typing: boolean) => void
}
type OnRide = (vehicle: Vehicle, stop: TripStop, hops: number) => void

function spotOf(network: StaticNetwork, me: Place | undefined, end: TripEnd | undefined): Spot | undefined {
  if (end?.kind === 'me') return me && { ...me, name: 'Ma position' }
  if (end?.kind === 'place') return { ...end, name: 'Point choisi sur la carte' }
  const stop = end && network.stopsById[end.id]
  return stop && { lat: stop.lat, lng: stop.lng, name: stop.parentStationName ?? stop.name, stopId: stop.id }
}

export function TripSheet({ id, network, place, live, now, vehicles, myStops, choice, troubles, alerts, onChoice, onChange, onPick, onTrace, onSelectVehicle, onSelectLine, ride, onRide, onTyping }: TripSheetProps) {
  const asked = useMemo(() => readTrip(id), [id]), streets = useStreets()
  const [editing, setEditing] = useState<Side | undefined>(() => !asked.to ? 'to' : !asked.from ? 'from' : undefined)
  const { leave } = choice, { journey: chosen, picked = false, lost = false }: TripChoice = choice.id === id ? choice : {}
  const planner = useMemo(() => streets === undefined ? undefined : new Planner(network, streets ?? undefined), [network, streets])
  const from = useMemo(() => spotOf(network, place.anchor, asked.from), [network, place.anchor, asked]), to = useMemo(() => spotOf(network, place.anchor, asked.to), [network, place.anchor, asked])
  const departure = Math.max(leave ?? now, now)
  const planned = useMemo(() => planner && from && to ? planner.plan(from, to, departure, now, live) : undefined, [planner, from, to, departure, now, live])
  // The one picked stays until its end, whatever is better by then; the one only shown, while its vehicle can still be caught.
  const off = Boolean(chosen?.legs.some((leg) => { const update = leg.kind === 'ride' ? live.get(leg.tripId) : undefined; return update?.canceled || update?.silent }))
  const kept = chosen && chosen.rides > 0 && !off && (picked ? chosen.arriveAt > now : chosen.leaveAt < now + 60 && chosen.legs.find((leg) => leg.kind === 'ride')!.leaveAt > now) && !planned?.some(({ key }) => key === chosen.key) ? chosen : undefined
  const journeys = useMemo(() => planned && kept ? [refresh(network, kept, now, live), ...planned] : planned, [network, planned, kept, now, live])
  const journey = (picked || kept ? journeys?.find(({ key }) => key === chosen?.key) : undefined) ?? journeys?.[0]
  useEffect(() => { if (journey && journey.key !== chosen?.key) onChoice({ leave, id, journey, lost: lost || picked && off }) }, [journey, chosen, leave, id, lost, picked, off, onChoice])
  const trace = useMemo(() => journey && traceOf(network, journey, id), [network, journey, id])
  useEffect(() => { onTrace(trace) }, [trace, onTrace])
  useEffect(() => () => onTrace(undefined), [onTrace])

  const set = (side: Side, end: TripEnd) => { setEditing(undefined); onChoice({ leave }); onChange(writeTrip({ ...asked, [side]: end })) }
  const lines = [...new Set(journeys?.flatMap(({ legs }) => legs.flatMap((leg) => leg.kind === 'ride' ? [leg.routeId] : [])))]
  // On a line in trouble, a departure no vehicle stands behind is a guess.
  // Those asked for, even when the journey starts from the next one, and those it uses.
  const callsAt = [from?.stopId, to?.stopId].flatMap((stopId) => stopId ?? []).concat(journey?.legs.flatMap((leg) => leg.kind === 'ride' ? [leg.calls[0], leg.calls.at(-1)!].flatMap(({ stop }) => [stop.stopId, stop.stationId]) : []) ?? [])
  const unsure = ({ legs }: Journey) => legs.some((leg) => leg.kind === 'ride' && !leg.live && troubles.has(leg.routeId) && leg.leaveAt < now + 2 * 3600)
  const usesMe = asked.from?.kind === 'me' || asked.to?.kind === 'me'
  const end = (side: Side, label: string) => {
    const one = asked[side], name = one?.kind === 'me' ? 'Ma position' : spotOf(network, place.anchor, one)?.name ?? (one ? 'Arrêt introuvable' : 'Choisir')
    return (
      <>
        <button type="button" className="trip-end" aria-expanded={editing === side} onClick={() => setEditing(editing === side ? undefined : side)}><small>{label}</small><strong data-empty={!one}>{name}</strong></button>
        {editing === side && <EndPicker key={side} network={network} now={now} onTyping={onTyping} withMe={asked[side === 'from' ? 'to' : 'from']?.kind !== 'me'} myStops={myStops} onSet={(value) => set(side, value)} onMap={() => { setEditing(undefined); onPick(side) }} />}
      </>
    )
  }
  return (
    <>
      <div className="trip-ends">
        <div>{end('from', 'Départ')}{end('to', 'Arrivée')}</div>
        <button type="button" className="icon-button" aria-label="Inverser départ et arrivée" title="Inverser" onClick={() => { onChoice({ leave }); onChange(writeTrip({ from: asked.to, to: asked.from })) }}><ArrowUpDown size={20} aria-hidden="true" /></button>
      </div>
      <LeaveAt value={leave} now={now} onChange={(value) => onChoice({ leave: value })} />
      {!asked.from || !asked.to ? <p className="empty">Choisis {asked.from ? 'où tu vas' : asked.to ? 'd’où tu pars' : 'un départ et une arrivée'} : un arrêt, ta position ou un point de la carte.</p>
        : usesMe && !place.anchor ? <p className="empty" role="status">{place.trouble === 'denied' ? 'La position est bloquée pour ce site. Choisis un arrêt ou un point de la carte.' : place.trouble ? 'Ton appareil n’arrive pas à donner sa position. Choisis un arrêt ou un point de la carte.' : 'Recherche de ta position…'}</p>
        : usesMe && place.anchor && !isInTown(place.anchor) ? <p className="empty">Tu es loin du Mans. Choisis un arrêt ou un point de la carte à la place de ta position.</p>
        : !from || !to ? <p className="empty">Cet arrêt n’existe plus dans les horaires publiés.</p>
        : !journeys ? <p className="empty" role="status">Calcul du trajet…</p>
        : !journeys.length ? <p className="empty">Aucun trajet dans les deux jours qui suivent. La fiche de l’arrêt dit quand ses lignes reprennent.</p>
        : (
          <>
          {lost && <p className="notice" role="status">Le trajet que tu avais choisi n’est plus possible : un de ses départs est supprimé ou sans nouvelles.</p>}
          <AlertNotes alerts={alerts} routeIds={lines} stopIds={callsAt} />
          {departure < now + 2 * 3600 && <TroubleBrief network={network} routeIds={lines} troubles={troubles} onSelectLine={onSelectLine} />}
          <h3 className="section-title">Trajets possibles <Legend /></h3>
          <ul className="rows trips" aria-label="Trajets possibles">
            {journeys.map((one) => (
              <li key={one.key} data-chosen={one === journey}>
                <button type="button" className="trip" aria-expanded={one === journey} onClick={() => onChoice({ leave, id, journey: one, picked: true })}>
                  <span className="trip-times"><strong><Clock at={one.leaveAt} live={ridden(one)[0]?.live} /> → <Clock at={one.arriveAt} live={ridden(one).at(-1)?.live} /></strong><strong>{between(one.leaveAt, one.arriveAt)}</strong></span>
                  <span className="trip-line">{one.legs.map((leg, i) => leg.kind === 'ride' ? <RouteBadge key={i} route={network.routesById[leg.routeId]} fallback={leg.routeId} />
                    : <span key={i} className="trip-walk"><Footprints size={16} aria-hidden="true" />{minutes(leg.seconds)} min</span>)}</span>
                  <small>{one.rides ? <>{one.leaveAt < now - 30 ? 'commencé' : formatDay(one.leaveAt, now) ?? (formatWait(one.leaveAt, now) ? formatWait(one.leaveAt, now) === 'proche' ? 'pars maintenant' : `pars dans ${formatWait(one.leaveAt, now)}` : 'plus tard')} · {one.rides === 1 ? 'direct' : one.rides === 2 ? '1 changement' : `${one.rides - 1} changements`}{unsure(one) && <span className="last-one"> · non confirmé</span>}</> : 'tout à pied'}</small>
                </button>
                {one === journey && <Steps journey={one} network={network} vehicles={vehicles} onSelectVehicle={onSelectVehicle} ride={ride} onRide={onRide} />}
              </li>
            ))}
          </ul>
          </>
        )}
      {journeys && streets === null && <p className="notice">Le plan des rues n’a pas pu se charger : les temps de marche sont approximatifs.</p>}
    </>
  )
}

const ridden = ({ legs }: Journey) => legs.filter((leg) => leg.kind === 'ride')
function Clock({ at, live = false }: { at: number; live?: boolean }) { return <time data-live={live}>{formatTime(at)}</time> }

function Steps({ journey, network, vehicles, onSelectVehicle, ride, onRide }: { journey: Journey; network: StaticNetwork; vehicles: Vehicle[]; onSelectVehicle: (vehicleId: string) => void; ride: Ride | null; onRide: OnRide }) {
  const first = journey.legs.findIndex(({ kind }) => kind === 'ride')
  return (
    <ol className="trip-steps">
      {journey.legs.map((leg, i) => {
        const before = journey.legs[i - 1], arrived = !before ? undefined : before.kind === 'ride' ? before.arriveAt : (journey.legs[i - 2] as RideLeg | undefined)?.arriveAt
        if (leg.kind === 'walk') return <li key={i} className="trip-step"><Footprints size={20} aria-hidden="true" /><span>{minutes(leg.seconds)} min à pied, {formatDistance(leg.metres)}<small>jusqu’à {leg.to}</small></span></li>
        const route = network.routesById[leg.routeId], vehicle = vehicles.find(({ tripId, signalLost }) => tripId === leg.tripId && !signalLost), late = leg.planned === undefined ? undefined : Math.floor(leg.leaveAt / 60) - Math.floor(leg.planned / 60)
        const off = leg.calls.at(-1)!.stop
        const spare = arrived === undefined ? undefined : leg.leaveAt - arrived - (before?.kind === 'walk' ? before.seconds : 0)
        return (
          <li key={i} className="trip-step" style={{ '--line': route?.color } as React.CSSProperties}>
            <RouteBadge route={route} fallback={leg.routeId} />
            <span>
              {spare !== undefined && <small className={spare < 150 ? 'last-one' : undefined}>{spare < 150 ? `Changement serré : ${minutes(spare)} min` : `${minutes(spare)} min d’attente`}</small>}
              <span>vers {leg.headsign ?? route?.longName}</span>
              <span className="trip-call"><time data-live={leg.live}>{formatTime(leg.leaveAt)}</time><strong>{leg.calls[0].stop.name}</strong></span>
              {late !== undefined && punctuality(late) !== 'onTime' && <small><Delay minutes={late} /></small>}
              <small>{leg.calls.length === 2 ? '1 arrêt' : `${leg.calls.length - 1} arrêts`}, {between(leg.leaveAt, leg.arriveAt)}</small>
              <span className="trip-call"><time data-live={leg.live}>{formatTime(leg.arriveAt)}</time><strong>{leg.calls.at(-1)!.stop.name}</strong></span>
              {vehicle && <button type="button" className="text-button" onClick={() => onSelectVehicle(vehicle.id)}>Voir ce {route?.type === 'Tram' ? 'tram' : 'bus'} sur la carte</button>}
              {ride?.tripId === leg.tripId && ride.stop.sequence === off.sequence ? <span className="trip-bell" role="status"><BellRing size={17} aria-hidden="true" />Sonnera un arrêt avant. Garde l’appli ouverte.</span>
                : vehicle?.upcomingStops?.some(({ sequence }) => sequence === off.sequence) ? <button type="button" className="trip-ring" onClick={() => onRide(vehicle, off, leg.calls.length - 1)}><BellRing size={18} aria-hidden="true" />Sonner un arrêt avant</button>
                : i === first && <small>La sonnerie avant ton arrêt sera proposée quand ce {route?.type === 'Tram' ? 'tram' : 'bus'} sera en route.</small>}
            </span>
          </li>
        )
      })}
    </ol>
  )
}

const FOUND = 8
function EndPicker({ network, now, withMe, myStops, onSet, onMap, onTyping }: { network: StaticNetwork; now: number; onTyping: (typing: boolean) => void; withMe: boolean; myStops: ReadonlyArray<{ stop: Stop }>; onSet: (end: TripEnd) => void; onMap: () => void }) {
  const letters = useMemo(() => {
    const groups = new Map<string, Stop[]>()
    for (const stop of network.stationStops.filter(({ routeIds }) => routeIds.length).sort((a, b) => a.name.localeCompare(b.name, 'fr', { numeric: true }))) { const letter = stop.name.normalize('NFD')[0].toUpperCase(), key = /[A-Z]/.test(letter) ? letter : '0–9'; groups.set(key, [...groups.get(key) ?? [], stop]) }
    return [...groups]
  }, [network])
  const [typed, setTyped] = useState(''), found = useMemo(() => findStops(network.stationStops, typed, FOUND + 1), [network, typed]), choose = ({ id }: Stop) => onSet({ kind: 'stop', id })
  useEffect(() => () => onTyping(false), [onTyping])
  const search = (
    <label className="trip-search"><Search size={20} aria-hidden="true" />
      <input type="search" aria-label="Chercher un arrêt" placeholder="Nom de l’arrêt" enterKeyHint="go" autoComplete="off" autoCorrect="off" spellCheck={false} value={typed} onFocus={() => onTyping(true)} onChange={(event) => setTyped(event.target.value)}
        onKeyDown={(event) => { if (event.key === 'Enter' && found.length) choose(found[0]) }} />
    </label>
  )
  if (typed.trim()) return (
    <div className="trip-picker">
      {search}
      {found.slice(0, FOUND).map((stop) => <button key={stop.id} type="button" className="trip-found" onClick={() => choose(stop)}><span>{stop.name}</span><LineDots routes={linesAt(network, stop.id, now)} /></button>)}
      <p role="status">{!found.length ? 'Aucun arrêt à ce nom. Pour une adresse, efface puis touche « Choisir sur la carte ».' : found.length > FOUND ? 'Il y en a d’autres : continue à taper.' : ''}</p>
    </div>
  )
  return (
    <div className="trip-picker">
      {search}
      {withMe && <button type="button" onClick={() => onSet({ kind: 'me' })}>Ma position</button>}
      <button type="button" onClick={onMap}>Choisir sur la carte</button>
      {myStops.map(({ stop }) => <button key={stop.id} type="button" onClick={() => onSet({ kind: 'stop', id: stop.id })}>★ {stop.name}</button>)}
      <select aria-label="Choisir un arrêt" value="" onChange={(event) => { if (event.target.value) onSet({ kind: 'stop', id: event.target.value }) }}>
        <option value="">Tous les arrêts, de A à Z…</option>
        {letters.map(([letter, stops]) => <optgroup key={letter} label={letter}>{stops.map((stop) => <option key={stop.id} value={stop.id}>{stop.name}</option>)}</optgroup>)}
      </select>
    </div>
  )
}

const parisClock = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Paris', dateStyle: 'short', timeStyle: 'short' })
/** Le Mans time, whatever the device's time zone, as a date field writes it. */
const written = (epoch: number) => parisClock.format(epoch * 1000).replace(' ', 'T')
const readWritten = (text: string) => { const utc = Date.parse(`${text}Z`) / 1000; return [7200, 3600].map((shift) => utc - shift).find((epoch) => Number.isFinite(epoch) && written(epoch) === text) }
function LeaveAt({ value, now, onChange }: { value?: number; now: number; onChange: (value?: number) => void }) {
  return (
    <div className="trip-leave">
      <div className="segments" role="group" aria-label="Heure de départ">
        <button type="button" aria-pressed={value === undefined} onClick={() => onChange(undefined)}>Partir maintenant</button>
        <button type="button" aria-pressed={value !== undefined} onClick={() => { if (value === undefined) onChange(Math.ceil(now / 900) * 900 + 900) }}>Plus tard</button>
      </div>
      {value !== undefined && <input type="datetime-local" aria-label="Partir à" value={written(value)} min={written(now)} onChange={(event) => { const at = readWritten(event.target.value); if (at !== undefined) onChange(at) }} />}
      {value !== undefined && value < now - 60 && <small role="status">Cette heure est passée : trajets à partir de maintenant.</small>}
    </div>
  )
}
