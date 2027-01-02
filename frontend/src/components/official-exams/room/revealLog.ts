export function revealLog(area: HTMLDivElement, target: EventTarget) {
  if (!(target instanceof Element)) return
  const entry = target.closest('summary')?.closest('details')
  if (!entry || entry.open) return

  requestAnimationFrame(() => {
    if (!entry.isConnected || !entry.open) return
    const reveal = () => {
      const bounds = area.getBoundingClientRect()
      const row = entry.getBoundingClientRect()
      const offset = Math.min(row.bottom - bounds.bottom + 12, row.top - bounds.top - 8)
      if (offset > 0.5) area.scrollTop += offset
    }
    reveal()
    const transitions = entry.getAnimations?.({ subtree: true }) ?? []
    if (!transitions.length || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(reveal)
    observer.observe(entry)
    void Promise.allSettled(transitions.map((animation) => animation.finished)).then(() =>
      observer.disconnect(),
    )
  })
}
