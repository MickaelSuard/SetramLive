import { useCallback, useEffect, useRef, useState } from 'react'
import { closing, NOTHING, opening, readSheets } from '../utils/sheets'
import type { Selection, Sheets } from '../utils/sheets'

const isVehicle = ({ opened }: Sheets) => opened.at(-1)?.kind === 'vehicle'
/** The page may have been reloaded because the driver's view was too heavy: come back to the sheet, not to the seat. */
const seated = (sheets: Sheets) => sheets.driven ? { ...sheets, driven: null } : sheets

/** Open sheets, tied to the browser's history: the phone's back button closes them one by one instead of leaving the site. */
export function useSheets() {
  const [sheets, setSheets] = useState(() => seated(readSheets(window.history.state)))
  const [following, setFollowing] = useState(() => isVehicle(sheets))
  const current = useRef(sheets)
  const leaving = useRef(false)

  const show = useCallback((next: Sheets, push: boolean) => {
    window.history[push ? 'pushState' : 'replaceState']({ sheets: next }, '')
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
    window.history.replaceState({ sheets: current.current }, '')
    const arrive = (event: PopStateEvent) => {
      leaving.current = false
      current.current = readSheets(event.state)
      setSheets(current.current)
      setFollowing(isVehicle(current.current))
    }
    window.addEventListener('popstate', arrive)
    return () => window.removeEventListener('popstate', arrive)
  }, [])

  const open = useCallback((selection: Selection, over = false) => {
    const { to, push } = opening(current.current, selection, over)
    show(to, push)
    setFollowing(isVehicle(to))
  }, [show])
  const drive = useCallback((id: string) => { const { depth, opened } = current.current; show({ depth: depth + 1, opened, driven: id }, true) }, [show])
  const leaveCab = useCallback(() => { if (current.current.driven) back(1) }, [back])
  const close = useCallback(() => back(closing(current.current)), [back])
  const clear = useCallback(() => { setFollowing(false); back(current.current.depth) }, [back])
  return { ...sheets, following, setFollowing, open, drive, leaveCab, close, clear }
}
