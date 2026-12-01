const INTERACTIVE_ROW_IGNORE_SELECTOR =
  'button, a, input, select, textarea, label, summary, [role="button"], [role="link"], [role="checkbox"], [role="switch"], [role="tab"], [role="menuitem"], [role="option"], [role="combobox"], [contenteditable="true"], [contenteditable=""], [data-row-click-ignore="true"]'

export interface InteractiveRowClickEvent {
  target: EventTarget | null
  currentTarget: EventTarget | null
}

export interface InteractiveRowKeyDownEvent {
  key: string
  target: EventTarget | null
  currentTarget: EventTarget | null
  preventDefault: () => void
}

export function shouldIgnoreRowClick(event: InteractiveRowClickEvent): boolean {
  if (typeof window !== 'undefined' && typeof window.getSelection === 'function') {
    if (window.getSelection()?.toString().trim()) {
      return true
    }
  }

  const boundary = event.currentTarget instanceof Element ? event.currentTarget : null
  let node: Element | null =
    event.target instanceof Element
      ? event.target
      : event.target instanceof Node
        ? event.target.parentElement
        : null

  while (node && node !== boundary) {
    if (node.matches(INTERACTIVE_ROW_IGNORE_SELECTOR)) {
      return true
    }
    node = node.parentElement
  }

  return false
}

export function handleInteractiveRowKeyDown(
  event: InteractiveRowKeyDownEvent,
  onActivate: () => void,
): void {
  if (event.target !== event.currentTarget) return
  if (event.key !== 'Enter' && event.key !== ' ') return
  event.preventDefault()
  onActivate()
}
