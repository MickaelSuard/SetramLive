/** Two kinds of times: told by the feed, or read in the timetable. */
export function Legend() {
  return <span className="legend"><span className="source" data-live="true">Actualisé</span><span className="source" data-live="false">Prévu</span></span>
}
