import { useEffect, useRef, useState } from 'react'
import type { PointerEvent, ReactNode } from 'react'

type Snap = 'peek' | 'half' | 'full'
type PanelProps = {
  /** Identifies the open sheet; `null` for the vehicle list. */
  detail: string | null
  label: string
  head: ReactNode
  floating?: ReactNode
  /** Leaves the whole map free, as low as the panel goes. */
  lowered?: boolean
  /** Takes the whole height, above the keyboard. */
  raised?: boolean
  children: ReactNode
}

const SHEET = '(max-width: 740px) and (orientation: portrait)'
const SNAPS: Snap[] = ['peek', 'half', 'full']

/** Side panel on wide screens, bottom sheet dragged between three heights on phones. */
export function Panel({ detail, label, head, floating, lowered = false, raised = false, children }: PanelProps) {
  const [snap, setSnap] = useState<Snap>(detail ? 'half' : 'peek')
  const [shown, setShown] = useState(detail)
  if (shown !== detail) {
    setShown(detail)
    setSnap(detail ? 'half' : 'peek')
  }
  const [wasRaised, setWasRaised] = useState(raised)
  if (wasRaised !== raised) {
    setWasRaised(raised)
    if (detail) setSnap(raised ? 'full' : 'half')
  }
  const [wasLowered, setWasLowered] = useState(lowered)
  if (wasLowered !== lowered) {
    setWasLowered(lowered)
    if (detail) setSnap(lowered ? 'peek' : 'half')
  }
  const panel = useRef<HTMLElement>(null)
  const grip = useRef<HTMLDivElement>(null)
  const body = useRef<HTMLDivElement>(null)
  const drag = useRef<{ id: number; y: number; height: number; moving: boolean; lastY: number; lastAt: number; speed: number } | null>(null)

  useEffect(() => { body.current?.scrollTo(0, 0) }, [detail])
  useEffect(() => {
    const element = grip.current
    if (!element) return
    // The lowest position shows the whole head, whatever it holds.
    const observer = new ResizeObserver(() => panel.current?.parentElement?.style.setProperty('--panel-head', `${element.offsetHeight}px`))
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  function heights() {
    const app = panel.current?.parentElement
    const total = app?.clientHeight ?? window.innerHeight
    const head = grip.current?.offsetHeight ?? 90
    return { peek: head, half: total * .52, full: total - 60 }
  }
  function onPointerDown(event: PointerEvent) {
    if (!window.matchMedia(SHEET).matches || !panel.current || (event.pointerType === 'mouse' && event.button !== 0)) return
    drag.current = { id: event.pointerId, y: event.clientY, height: panel.current.offsetHeight, moving: false, lastY: event.clientY, lastAt: event.timeStamp, speed: 0 }
  }
  function onPointerMove(event: PointerEvent) {
    const state = drag.current
    if (!state || state.id !== event.pointerId || !panel.current) return
    const travelled = state.y - event.clientY
    if (!state.moving) {
      if (Math.abs(travelled) < 7) return
      state.moving = true
      grip.current?.setPointerCapture(event.pointerId)
      panel.current.dataset.dragging = ''
    }
    const elapsed = event.timeStamp - state.lastAt
    if (elapsed > 0) state.speed = (state.lastY - event.clientY) / elapsed
    state.lastY = event.clientY
    state.lastAt = event.timeStamp
    const { peek, full } = heights()
    panel.current.style.height = `${Math.max(peek, Math.min(full, state.height + travelled))}px`
  }
  function onPointerEnd(event: PointerEvent) {
    const state = drag.current
    if (!state || state.id !== event.pointerId) return
    drag.current = null
    if (!state.moving || !panel.current) return
    // Project the throw so a quick flick reaches the next position.
    const landing = panel.current.offsetHeight + state.speed * 160
    const sizes = heights()
    delete panel.current.dataset.dragging
    panel.current.style.height = ''
    setSnap(SNAPS.reduce((best, name) => Math.abs(sizes[name] - landing) < Math.abs(sizes[best] - landing) ? name : best))
  }

  return (
    <aside ref={panel} className="panel" data-snap={snap} data-detail={detail !== null} data-raised={raised} aria-label={label}>
      {floating}
      <div ref={grip} className="panel-grip" onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerEnd} onPointerCancel={onPointerEnd}>
        <button type="button" className="panel-handle" aria-expanded={snap !== 'peek'} aria-label={snap === 'peek' ? 'Déplier le volet' : 'Replier le volet'}
          onClick={() => setSnap(snap === 'peek' ? 'half' : 'peek')}><span /></button>
        {head}
      </div>
      <div ref={body} className="panel-body">{children}</div>
    </aside>
  )
}
