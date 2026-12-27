import { RotateCcw, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import type { KeyboardEvent, PointerEvent } from 'react'
import { CabScene } from '../cab/scene'
import { useAir } from '../hooks/useAir'
import type { AnimatedVehicle } from '../hooks/useAnimatedVehicles'
import type { StaticNetwork } from '../types/transit'
import { AHEAD, cabAngle, turnHead } from '../utils/cabCamera'
import { clockNow } from '../utils/clock'
import { formatAge, formatTime } from '../utils/time'
import { RouteBadge } from './RouteBadge'

type CabViewProps = { vehicles: readonly AnimatedVehicle[]; id: string; network?: StaticNetwork; late?: number; departure?: number; onExit: () => void }

/** Phones take the drawing context back when short of memory or left in the background: how often to start again by itself. */
const RETRIES = 4
const STEADY_MS = 60_000

/** The driver's seat: drag to look around. */
export default function CabView({ vehicles, id, network, late, departure, onExit }: CabViewProps) {
  const root = useRef<HTMLDivElement>(null)
  const scene = useRef<CabScene | null>(null)
  const head = useRef(AHEAD)
  const finger = useRef<{ id: number; x: number; y: number } | null>(null)
  const [status, setStatus] = useState<'loading' | 'ready' | 'back' | 'lost' | 'broken'>('loading')
  const losses = useRef(0)
  const [round, setRound] = useState(0)
  const [turned, setTurned] = useState(false)
  const [touched, setTouched] = useState(false)
  const [speed, setSpeed] = useState(0)
  const vehicle = vehicles.find((one) => one.id === id), air = useAir()

  useEffect(() => { head.current = AHEAD; losses.current = 0 }, [id])
  useEffect(() => {
    let left = false, lost = false, timer = 0
    const restart = () => { if (!left) setRound((count) => count + 1) }
    const recover = () => {
      if (left || lost) return
      lost = true
      window.clearTimeout(timer)
      if (++losses.current > RETRIES) { setStatus('lost'); return }
      setStatus('back')
      // In the background it would be taken back at once.
      if (document.hidden) document.addEventListener('visibilitychange', restart, { once: true })
      else timer = window.setTimeout(restart, 300 * losses.current)
    }
    // A canvas gives its drawing context once: a fresh one each time the seat changes.
    const surface = document.createElement('canvas')
    root.current?.prepend(surface)
    surface.className = 'cab-surface'
    surface.setAttribute('aria-hidden', 'true')
    surface.addEventListener('webglcontextlost', recover)
    try {
      // Lighter after each loss: memory is often what was missing.
      scene.current = new CabScene(surface, () => { if (lost) return; setStatus('ready'); timer = window.setTimeout(() => { losses.current = 0 }, STEADY_MS) }, setSpeed, losses.current)
      scene.current.look(head.current)
    } catch (error) {
      console.warn('Vue conducteur indisponible', error)
      queueMicrotask(losses.current ? recover : () => setStatus('broken'))
    }
    return () => {
      left = true
      window.clearTimeout(timer)
      document.removeEventListener('visibilitychange', restart)
      const old = scene.current
      scene.current = null
      old?.destroy()
      surface.remove()
    }
  }, [id, round])
  useEffect(() => { scene.current?.update({ vehicles, id, network, late, time: formatTime(clockNow() / 1000), air }) }, [vehicles, id, late, network, round, air])
  useEffect(() => {
    const leave = (event: globalThis.KeyboardEvent) => { if (event.key === 'Escape') onExit() }
    document.addEventListener('keydown', leave)
    return () => document.removeEventListener('keydown', leave)
  }, [onExit])

  function face(next: typeof AHEAD) {
    head.current = next
    scene.current?.look(next)
    setTurned(Math.abs(next.yaw) > .12 || Math.abs(next.pitch - AHEAD.pitch) > .2)
  }
  function onPointerMove(event: PointerEvent<HTMLElement>) {
    const from = finger.current
    if (!from || from.id !== event.pointerId) return
    const { clientWidth, clientHeight } = event.currentTarget, step = cabAngle(clientWidth / clientHeight) / clientHeight
    // The street follows the finger, a little faster than it moves.
    face(turnHead(head.current, (from.x - event.clientX) * step * 1.35, (event.clientY - from.y) * step * 1.1))
    finger.current = { id: event.pointerId, x: event.clientX, y: event.clientY }
    setTouched(true)
  }
  const onPointerEnd = (event: PointerEvent) => { if (finger.current?.id === event.pointerId) finger.current = null }
  function onKeyDown(event: KeyboardEvent) {
    const step = { ArrowLeft: [-.12, 0], ArrowRight: [.12, 0], ArrowUp: [0, .08], ArrowDown: [0, -.08] }[event.key]
    if (!step) return
    event.preventDefault()
    face(turnHead(head.current, step[0], step[1]))
  }

  const next = vehicle?.upcomingStops?.[0]?.name
  const [label, place] = vehicle?.signalLost ? ['Signal perdu', `Vu il y a ${formatAge(vehicle.timestamp)}`]
    : vehicle?.waiting ? ['En pause au terminus', departure ? `Départ à ${formatTime(departure)}` : vehicle.stopName ?? vehicle.destination]
    : vehicle?.dwelling && vehicle.stopName ? ['À quai', vehicle.stopName] : next ? ['Prochain arrêt', next] : ['Direction', vehicle?.destination]
  return (
    <div ref={root} className="cab-view" role="group" aria-label="Vue conducteur">
      <div className="cab-look" role="application" tabIndex={0} aria-label="Vue depuis la cabine. Glisser, ou utiliser les flèches, pour tourner la tête."
        onPointerDown={(event) => { if (finger.current) return; event.currentTarget.setPointerCapture(event.pointerId); finger.current = { id: event.pointerId, x: event.clientX, y: event.clientY } }}
        onPointerMove={onPointerMove} onPointerUp={onPointerEnd} onPointerCancel={onPointerEnd} onKeyDown={onKeyDown} />
      <div className="cab">
        {vehicle && <RouteBadge route={vehicle.route} fallback={vehicle.routeId ?? '–'} />}
        <span className="cab-stop"><small>{label}</small>
          <strong>{place ?? 'Destination inconnue'}</strong></span>
        <span className="cab-speed"><strong>{speed}</strong><small>km/h</small></span>
        <button type="button" className="icon-button" aria-label="Quitter la vue conducteur" onClick={onExit}><X size={22} aria-hidden="true" /></button>
      </div>
      {turned && status === 'ready' && <button type="button" className="cab-ahead" onClick={() => face(AHEAD)}><RotateCcw size={17} aria-hidden="true" /> Regarder devant</button>}
      {status === 'ready' && !touched && <p className="cab-hint">Glisse pour tourner la tête</p>}
      {status !== 'ready' && <div className="cab-wait" role="status">
        <p>{{ loading: 'Installation en cabine…', back: 'La vue revient…', lost: 'La vue s’est coupée.', broken: 'Cet appareil ne peut pas afficher la vue conducteur.' }[status]}</p>
        {status === 'lost' && <button type="button" onClick={() => { losses.current = 1; setStatus('back'); setRound((count) => count + 1) }}>Réessayer</button>}
      </div>}
      <small className="cab-credits"><a href="https://geoservices.ign.fr/" target="_blank" rel="noreferrer">© IGN</a> · <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">© OpenStreetMap</a> · <a href="https://open-meteo.com/" target="_blank" rel="noreferrer">Météo Open-Meteo</a> <a href="https://creativecommons.org/licenses/by/4.0/deed.fr" target="_blank" rel="noreferrer">CC BY 4.0</a></small>
    </div>
  )
}
