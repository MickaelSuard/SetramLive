import type { Route } from '../types/transit'

const SHOWN = 5
/** Lines to change to, small enough to sit under a stop's name. */
export function LineDots({ routes }: { routes: readonly Route[] }) {
  if (!routes.length) return null
  return (
    <span className="line-dots" role="img" aria-label={`Correspondances : ${routes.map(({ shortName }) => shortName).join(', ')}`}>
      {routes.slice(0, SHOWN).map(({ id, shortName, color, textColor }) => <b key={id} style={{ background: color, color: textColor }}>{shortName}</b>)}
      {routes.length > SHOWN && <i>+{routes.length - SHOWN}</i>}
    </span>
  )
}
