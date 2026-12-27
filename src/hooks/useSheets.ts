import { useCallback, useEffect, useRef, useState } from 'react'
import { closing, linkTo, NOTHING, opening, readLink, readSheets } from '../utils/sheets'
import type { Selection, Sheets, Side } from '../utils/sheets'

const isVehicle = ({ opened }: Sheets) => opened.at(-1)?.kind === 'vehicle'
/** The page may have been reloaded because the driver's view was too heavy: come back to the sheet, not to the seat. */
const seated = (sheets: Sheets) => sheets.driven ? { ...sheets, driven: null } : sheets

const about = ({ opened, ...rest }: Sheets, id: string): Sheets => ({ ...rest, opened: [...opened.slice(0, -1), { ...opened.at(-1)!, id }] })

/** Open sheets, tied to the browser's history: the phone's back button closes them one by one instead of leaving the site. */
export function useSheets() {
  const [sheets, setSheets] = useState(() => { const kept = seated(readSheets(window.history.state)); return kept.opened.length ? kept : readLink(window.location) })
  const [following, setFollowing] = useState(() => isVehicle(sheets))
  const current = useRef(sheets)
  const leaving = useRef(false)
  /** What the sheet below is to be about, once back to it. */
  const chosen = useRef<string>(undefined)

  const show = useCallback((next: Sheets, push: boolean) => {
    window.history[push ? 'pushState' : 'replaceState']({ sheets: next }, '', linkTo(next.opened.at(-1)))
    current.current = next
    setSheets(next)
  }, [])
  /** The steps back answer through `popstate`; a second tap meanwhile must not go further. */
  const back = useCallback((steps: number) => {
    if (leaving.current) return
    if (!steps) { if (current.current.opened.length) show(NOTHING, false); return }
    leaving.current = true
    window.history.go(-steps)
  }, [show])

  useEffect(() => {
    // Loaded again in the driver's view: its step is taken back, or closing would seem to do nothing.
    const seat = readSheets(window.history.state).driven && current.current.depth > 0
    window.history.replaceState({ sheets: current.current }, '', linkTo(current.current.opened.at(-1)))
    const arrive = (event: PopStateEvent) => {
      const id = chosen.current, next = event.state ? readSheets(event.state) : readLink(window.location)
      leaving.current = false
      chosen.current = undefined
      if (id !== undefined && next.opened.at(-1)?.kind === 'trip') { show(about(next, id), false); return }
      current.current = next
      setSheets(current.current)
      setFollowing(isVehicle(current.current))
    }
    window.addEventListener('popstate', arrive)
    if (seat) window.history.go(-1)
    return () => window.removeEventListener('popstate', arrive)
  }, [show])

  const open = useCallback((selection: Selection, over = false) => {
    const { to, push } = opening(current.current, selection, over)
    show(to, push)
    setFollowing(isVehicle(to))
  }, [show])
  /** The same sheet about something else. */
  const turn = useCallback((id: string) => { if (current.current.opened.length) show(about(current.current, id), false) }, [show])
  /** Choosing an end of the journey on the map is a step of its own, which the back button undoes. */
  const pick = useCallback((side: Side) => { const { depth, opened } = current.current; show({ depth: depth + 1, opened, driven: null, picking: side }, true) }, [show])
  const picked = useCallback((id?: string) => { if (!current.current.picking) return; chosen.current = id; back(1) }, [back])
  const drive = useCallback((id: string) => { const { depth, opened } = current.current; show({ depth: depth + 1, opened, driven: id }, true) }, [show])
  const leaveCab = useCallback(() => { if (current.current.driven) back(1) }, [back])
  const close = useCallback(() => back(closing(current.current)), [back])
  const clear = useCallback(() => { setFollowing(false); back(current.current.depth) }, [back])
  return { ...sheets, following, setFollowing, open, turn, pick, picked, drive, leaveCab, close, clear }
}
