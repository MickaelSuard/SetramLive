import { ChevronRight, CircleCheck, TriangleAlert } from 'lucide-react'
import type { Route, StaticNetwork } from '../types/transit'
import { alertLines, alertsFor } from '../utils/alerts'
import type { Alert } from '../utils/alerts'
import { formatDelay } from '../utils/punctuality'
import { VERY_LATE } from '../utils/service'
import type { Trouble } from '../utils/service'
import { RouteBadge } from './RouteBadge'

export type Troubles = { troubles: ReadonlyMap<string, Trouble>; alerts: readonly Alert[] }

/** Counted from the vehicles themselves. */
function tell({ running, expected, late, silent, held, wall }: Trouble, tram: boolean) {
  const name = (count: number) => tram ? count > 1 ? 'trams' : 'tram' : 'bus'
  return [
    !running ? `aucun ${name(1)} en route` : `${running} ${name(running)} en route${expected > running ? ` au lieu de ${expected}` : ''}`,
    ...(late >= VERY_LATE ? [`jusqu’à ${formatDelay(late)}`] : []),
    ...(silent ? [`${silent} ${silent > 1 ? 'départs' : 'départ'} sans ${name(1)}`] : []),
    ...(wall ? [`trams bloqués vers ${wall.name}`] : held ? [`un ${name(1)} arrêté depuis ${held.minutes} min vers ${held.name}`] : []),
  ].join(', ')
}

/** First thing on the home sheet when something is wrong. */
export function TroubleList({ network, troubles, alerts, onSelect }: Troubles & { network: StaticNetwork; onSelect: (routeId: string) => void }) {
  const lines = [...troubles.values()].flatMap((trouble) => { const route = network.routesById[trouble.routeId]; return route ? [{ route, trouble }] : [] }).sort((a, b) => a.route.sortOrder - b.route.sortOrder)
  if (!lines.length && !alerts.length) return null
  return (
    <section className="troubles" aria-label="Trafic perturbé">
      <h2 className="section-title"><span className="troubles-title"><TriangleAlert size={17} aria-hidden="true" />Trafic perturbé</span></h2>
      {alerts.map((alert, i) => <p key={i} className="trouble-word">{alertLines(alert, network).map((route) => <RouteBadge key={route.id} route={route} />)}<strong>{alert.title}</strong>{alert.detail && <span>{alert.detail}</span>}</p>)}
      {lines.length > 0 && (
        <ul className="rows">{lines.map(({ route, trouble }) => (
          <li key={route.id}><button type="button" className="row" onClick={() => onSelect(route.id)}><RouteBadge route={route} /><span className="row-main trouble-said">{tell(trouble, route.type === 'Tram')}</span><ChevronRight size={20} aria-hidden="true" /></button></li>
        ))}</ul>
      )}
    </section>
  )
}

/** Said only when vehicles and departures are both heard of: silence is no good news. */
export function AllClear() {
  return <p className="all-clear"><CircleCheck size={17} aria-hidden="true" />Aucune perturbation repérée en ce moment</p>
}

/** What the operator announces about these lines and stops. */
export function AlertNotes({ alerts, routeIds, stopIds }: { alerts: readonly Alert[]; routeIds: readonly string[]; stopIds?: readonly string[] }) {
  return alertsFor(alerts, routeIds, stopIds).map(({ title, detail }, i) => (
    <div key={i} className="notice trouble" role="status"><strong><TriangleAlert size={17} aria-hidden="true" />{title}</strong>{detail && <span>{detail}</span>}</div>
  ))
}

/** What the vehicles themselves show, in the sheet of a line, of a stop or of a journey. */
export function TroubleNote({ route, troubles, alerts }: Troubles & { route: Route }) {
  const trouble = troubles.get(route.id), tram = route.type === 'Tram'
  if (!trouble) return null
  return (
    <div className="notice trouble" role="status">
      <strong><TriangleAlert size={17} aria-hidden="true" />{tram ? 'Tram' : 'Bus'} {route.shortName} perturbé</strong>
      <span>En ce moment : {tell(trouble, tram)}. {tram ? 'Aucune heure n’est sûre tant que la ligne n’a pas repris.' : 'Les horaires peuvent changer à tout moment.'}</span>
      {!alertsFor(alerts, [route.id]).length && <span>Le réseau n’a pas publié la cause.</span>}
    </div>
  )
}

const together = new Intl.ListFormat('fr-FR')
/** The same in two lines, where the times matter more: the sheet of a line tells the rest. */
export function TroubleBrief({ network, routeIds, troubles, onSelectLine }: { network: StaticNetwork; routeIds: readonly string[]; troubles: Troubles['troubles']; onSelectLine: (routeId: string) => void }) {
  const lines = routeIds.flatMap((id) => { const route = network.routesById[id], trouble = troubles.get(id); return route && trouble ? [{ route, trouble }] : [] })
  if (!lines.length) return null
  const walls = [...new Set(lines.flatMap(({ trouble }) => trouble.wall?.name ?? []))], tram = lines.some(({ route }) => route.type === 'Tram')
  return (
    <div className="notice trouble" role="status">
      <strong><TriangleAlert size={17} aria-hidden="true" />{together.format(lines.map(({ route }) => route.shortName))} {lines.length > 1 ? 'perturbés' : 'perturbé'}</strong>
      <span>{walls.length > 0 && `Trams bloqués vers ${together.format(walls)}. `}{!tram ? 'Les horaires peuvent changer à tout moment.' : lines.length > 1 ? 'Leurs heures ne sont pas sûres.' : 'Ses heures ne sont pas sûres.'}</span>
      <span className="trouble-more">{lines.map(({ route }) => <button key={route.id} type="button" onClick={() => onSelectLine(route.id)}>{lines.length > 1 ? `Détail du ${route.shortName}` : 'Voir le détail'}<ChevronRight size={17} aria-hidden="true" /></button>)}</span>
    </div>
  )
}
