const panelOver = (map: HTMLElement) => map.closest('.setram-app')?.querySelector<HTMLElement>('.panel')

/** Height of the map hidden by the bottom sheet; 0 beside a side panel. */
export function coveredHeight(map: HTMLElement) {
  const area = map.getBoundingClientRect(), panel = panelOver(map)?.getBoundingClientRect()
  if (!panel || panel.left >= area.right || panel.right <= area.left + 1) return 0
  return Math.max(0, Math.min(area.height * .6, area.bottom - panel.top))
}

/** Runs once the sheet that is opening has stopped moving: only then is the free part of the map known. Returns how to cancel it. */
export function whenPanelRests(map: HTMLElement, run: () => void) {
  let wanted = true
  const timer = window.setTimeout(() => {
    const moving = panelOver(map)?.getAnimations?.() ?? []
    void Promise.allSettled(moving.map(({ finished }) => finished)).then(() => { if (wanted) run() })
  }, 60)
  return () => { wanted = false; window.clearTimeout(timer) }
}
