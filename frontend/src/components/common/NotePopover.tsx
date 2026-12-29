import { useEffect, useId, useRef, useState } from 'react'

export function NotePopover({ notes, label }: { notes: string; label: string }) {
  const id = useId()
  const trigger = useRef<HTMLButtonElement>(null)
  const bubble = useRef<HTMLSpanElement>(null)
  const [open, setOpen] = useState(false)

  function position() {
    const panel = bubble.current
    const anchor = trigger.current?.getBoundingClientRect()
    if (!panel || !anchor) return
    const viewport = document.documentElement.clientWidth
    const width = Math.min(336, viewport - 24)
    const center = anchor.left + anchor.width / 2
    const left = Math.max(12, Math.min(center - width / 2, viewport - width - 12))
    const below = anchor.top < 112 && window.innerHeight - anchor.bottom > anchor.top
    const space = below ? window.innerHeight - anchor.bottom : anchor.top
    panel.style.width = width + 'px'
    panel.style.left = left + 'px'
    panel.style.top = below ? anchor.bottom + 12 + 'px' : 'auto'
    panel.style.bottom = below ? 'auto' : window.innerHeight - anchor.top + 12 + 'px'
    panel.style.setProperty('--note-height', Math.min(280, space - 26) + 'px')
    panel.style.setProperty('--note-arrow', center - left + 'px')
    panel.dataset.side = below ? 'bottom' : 'top'
  }

  useEffect(() => {
    if (!open) return
    window.addEventListener('resize', position)
    window.addEventListener('scroll', position, true)
    return () => {
      window.removeEventListener('resize', position)
      window.removeEventListener('scroll', position, true)
    }
  }, [open])

  return (
    <>
      <button
        type="button"
        ref={trigger}
        popoverTarget={id}
        className="shrink-0 font-semibold text-[#1C4D8D] underline underline-offset-4 hover:text-[#0F2854]"
      >
        Ghi chú
      </button>
      <span
        ref={bubble}
        id={id}
        popover="auto"
        role="note"
        onClick={(event) => event.stopPropagation()}
        aria-label={label}
        onBeforeToggle={event => { if (event.newState === 'open') position() }}
        onToggle={event => setOpen(event.newState === 'open')}
        className="group fixed inset-auto m-0 overflow-visible rounded-xl border border-[#9EB7D2] bg-white p-0 text-left text-sm font-normal text-[#0F2854] shadow-[0_6px_22px_rgba(15,40,84,0.16)]"
      >
        <span aria-hidden="true" className="absolute -bottom-2 left-[var(--note-arrow)] size-4 -translate-x-1/2 rotate-45 border-r border-b border-[#9EB7D2] bg-white group-data-[side=bottom]:-top-2 group-data-[side=bottom]:rotate-225" />
        <span className="relative block max-h-[var(--note-height)] overflow-y-auto overscroll-contain rounded-xl bg-white px-4 py-3 leading-relaxed wrap-anywhere whitespace-pre-wrap">
          {notes}
        </span>
      </span>
    </>
  )
}
