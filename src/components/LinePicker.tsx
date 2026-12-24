import { useEffect, useMemo, useRef } from 'react'
import type { Route, StaticNetwork, Vehicle } from '../types/transit'

type LinePickerProps = { network?: StaticNetwork; vehicles: Vehicle[]; selected: string | null; onSelect: (routeId: string | null) => void }

/** Lines running right now, one tap away; the others stay in a native list. */
export function LinePicker({ network, vehicles, selected, onSelect }: LinePickerProps) {
  const strip = useRef<HTMLDivElement>(null)
  const running = useMemo(() => {
    const lines = new Map<string, Route>()
    for (const { route } of vehicles) if (route) lines.set(route.id, route)
    const chosen = selected ? network?.routesById[selected] : undefined
    if (chosen) lines.set(chosen.id, chosen)
    return [...lines.values()].sort((a, b) => a.sortOrder - b.sortOrder || a.shortName.localeCompare(b.shortName, 'fr', { numeric: true }))
  }, [network, vehicles, selected])
  const others = useMemo(() => (network?.routes ?? []).filter(({ id }) => !running.some((line) => line.id === id)), [network, running])

  useEffect(() => {
    const chip = strip.current?.querySelector<HTMLElement>('[aria-pressed="true"]')
    if (chip && strip.current) strip.current.scrollTo({ left: chip.offsetLeft - strip.current.clientWidth / 2 + chip.offsetWidth / 2 })
  }, [selected])

  return (
    <div ref={strip} className="lines" role="group" aria-label="Lignes">
      <button type="button" className="line-all" aria-pressed={selected === null} onClick={() => onSelect(null)}>Toutes</button>
      {running.map((line) => (
        <button key={line.id} type="button" className="line-chip" aria-pressed={selected === line.id} aria-label={`Ligne ${line.shortName}`}
          style={{ background: line.color, color: line.textColor }} onClick={() => onSelect(selected === line.id ? null : line.id)}>{line.shortName}</button>
      ))}
      {others.length > 0 && (
        <select className="line-more" aria-label="Autres lignes" value="" onChange={(event) => onSelect(event.target.value || null)}>
          <option value="">Autres…</option>
          {others.map((line) => <option key={line.id} value={line.id}>{line.shortName} · {line.longName}</option>)}
        </select>
      )}
    </div>
  )
}
