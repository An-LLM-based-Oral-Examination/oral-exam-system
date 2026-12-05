import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { AlertTriangle, Info, LoaderCircle, type LucideIcon } from 'lucide-react'
import { cn } from '@/lib/utils'
import { lockBodyScroll } from './bodyScrollLock'
import { ds, overlay } from './system'
import { isTopmostOverlayModal, trapOverlayTabKey } from './overlayFocus'
import { DialogFooter, OverlayCloseButton } from './overlays'
import { useDialogContext } from './dialogContextState'

type ConfirmTone = 'info' | 'warning' | 'danger'

const TONE_STYLE: Record<
  ConfirmTone,
  { eyebrow: string; iconWrap: string; confirm: string; icon: LucideIcon }
> = {
  info: {
    eyebrow: 'Thông báo',
    iconWrap: 'border border-[#9EB7D2] bg-[#F4FBFD] text-[#1C4D8D]',
    confirm: ds.primaryButton,
    icon: Info,
  },
  warning: {
    eyebrow: 'Cảnh báo',
    iconWrap: 'border border-[#f3ddb0] bg-[#fff8eb] text-[#855209]',
    confirm: ds.primaryButton,
    icon: AlertTriangle,
  },
  danger: {
    eyebrow: 'Cần xác nhận',
    iconWrap: 'border border-[#f3c2c8] bg-[#fdecec] text-[#b8344b]',
    confirm:
      'inline-flex h-10 items-center justify-center gap-2 rounded-xl bg-[#c2415b] px-4 text-sm font-bold text-white shadow-[0_8px_16px_rgba(194,65,91,0.22)] transition duration-200 hover:-translate-y-0.5 hover:bg-[#a4334b] hover:shadow-[0_12px_22px_rgba(164,51,75,0.28)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#c2415b] disabled:pointer-events-none disabled:opacity-45 motion-reduce:transform-none',
    icon: AlertTriangle,
  },
}

export function ConfirmDialog({
  title,
  message,
  tone = 'warning',
  variant = 'default',
  eyebrow,
  icon: Icon,
  confirmLabel,
  cancelLabel,
  onConfirm,
  onCancel,
  pending = false,
  children,
}: {
  title: string
  message?: string
  tone?: ConfirmTone
  variant?: 'default' | 'calm'
  eyebrow?: string
  icon?: LucideIcon
  confirmLabel: string
  cancelLabel?: string
  onConfirm: () => void
  onCancel?: () => void
  pending?: boolean
  children?: ReactNode
}) {
  const context = useDialogContext()
  const dialogRef = useRef<HTMLElement>(null)
  const confirmRef = useRef<HTMLButtonElement>(null)
  const dismissRef = useRef(onCancel ?? onConfirm)
  const [previousFocus] = useState<HTMLElement | null>(() =>
    typeof document !== 'undefined' && document.activeElement instanceof HTMLElement
      ? document.activeElement
      : null,
  )
  const style = TONE_STYLE[tone]
  const Glyph = Icon ?? style.icon
  const isCalm = variant === 'calm'

  const calmIconWrap =
    tone === 'danger'
      ? 'border border-[#f3c2c8] bg-[#fdecec] text-[#b8344b]'
      : tone === 'warning'
        ? 'border border-[#f3ddb0] bg-[#fff8eb] text-[#855209]'
        : 'border border-[#CBD8E6] bg-[#F4FBFD] text-[#1C4D8D]'

  const calmCancelClass =
    'inline-flex min-h-11 items-center justify-center gap-1.5 rounded-xl border border-[#7290B0] bg-white px-4 text-sm font-semibold text-[#1E3A5F] transition-colors duration-150 hover:bg-[#F4FBFD] hover:text-[#0F2854] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1C4D8D] disabled:pointer-events-none disabled:opacity-45 motion-reduce:transition-none'

  const calmConfirmClass =
    tone === 'danger'
      ? 'inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-[#c2415b] px-4 text-sm font-semibold text-white transition-colors duration-150 hover:bg-[#a4334b] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#c2415b] disabled:pointer-events-none disabled:opacity-45 motion-reduce:transition-none'
      : 'inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-[#1C4D8D] px-4 text-sm font-semibold text-white transition-colors duration-150 hover:bg-[#0F2854] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1C4D8D] disabled:pointer-events-none disabled:opacity-45 motion-reduce:transition-none'

  const pendingRef = useRef(pending)
  const pointerDownStartedInsideRef = useRef(false)

  useLayoutEffect(() => {
    dismissRef.current = onCancel ?? onConfirm
    pendingRef.current = pending
  }, [onCancel, onConfirm, pending])

  useEffect(() => {
    const dialog = dialogRef.current
    if (dialog && !dialog.contains(document.activeElement)) {
      if (confirmRef.current && !confirmRef.current.disabled) {
        confirmRef.current.focus()
      } else {
        dialog.focus()
      }
    }
    const unlock = lockBodyScroll()
    const onKeyDown = (event: KeyboardEvent) => {
      const currentDialog = dialogRef.current
      if (!currentDialog || !isTopmostOverlayModal(currentDialog)) return

      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        if (pendingRef.current) return
        dismissRef.current()
        return
      }

      if (event.key === 'Tab') {
        event.stopPropagation()
        trapOverlayTabKey(event, currentDialog)
      }
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => {
      unlock()
      window.removeEventListener('keydown', onKeyDown, true)
      if (!dialog?.isConnected && previousFocus?.isConnected) {
        previousFocus.focus()
      }
    }
  }, [previousFocus])

  const dialogNode = (
    <div
      className={cn(overlay.scrim, overlay.z.confirm)}
      role="presentation"
      data-space-ignore="true"
      onMouseDown={(event) => {
        pointerDownStartedInsideRef.current = event.target !== event.currentTarget
      }}
      onPointerDown={(event) => {
        pointerDownStartedInsideRef.current = event.target !== event.currentTarget
      }}
      onClick={(event) => {
        const startedInside = pointerDownStartedInsideRef.current
        pointerDownStartedInsideRef.current = false
        if (startedInside) return
        if (event.target === event.currentTarget && !pending) dismissRef.current()
      }}
    >
      <section
        ref={dialogRef}
        tabIndex={-1}
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="confirm-dialog-title"
        className={cn(
          isCalm
            ? 'flex w-full max-w-md flex-col overflow-hidden rounded-2xl border border-[#94A3B8] bg-white shadow-[0_16px_40px_rgba(15,40,84,0.16)]'
            : cn(overlay.panelCompact, 'max-w-md'),
          'focus:outline-none',
        )}
      >
        <div className="p-3.5">
          <div className="flex items-start gap-3">
            <span
              className={cn(
                'flex size-11 shrink-0 items-center justify-center',
                isCalm ? cn('rounded-xl', calmIconWrap) : cn('rounded-2xl', style.iconWrap),
              )}
            >
              <Glyph className="size-5" strokeWidth={1.9} aria-hidden="true" />
            </span>
            <div className="min-w-0 flex-1 pt-0.5">
              <p
                className={cn(
                  isCalm
                    ? 'text-xs font-medium text-[#1E3A5F]'
                    : 'text-xs font-bold tracking-[0.08em] text-[#1E3A5F] uppercase',
                  'wrap-anywhere',
                )}
              >
                {context ?? eyebrow ?? style.eyebrow}
              </p>
              <h2
                id="confirm-dialog-title"
                className={
                  isCalm
                    ? 'mt-1 text-base font-semibold tracking-[-0.01em] [overflow-wrap:anywhere] break-words text-[#0F2854] sm:text-lg'
                    : 'mt-1 text-base font-bold tracking-[-0.02em] [overflow-wrap:anywhere] break-words text-[#0F2854] sm:text-lg'
                }
              >
                {title}
              </h2>
            </div>
            <OverlayCloseButton
              onClose={() => dismissRef.current()}
              busy={pending}
              className={
                isCalm ? 'rounded-xl border-[#7290B0] hover:bg-[#F4FBFD]' : 'rounded-full'
              }
            />
          </div>
        </div>
        {(message || children) && (
          <div className="dialog-fields space-y-2.5 p-3.5">
            {message && (
              <p className="text-sm leading-relaxed [overflow-wrap:anywhere] break-words text-[#1E3A5F]">
                {message}
              </p>
            )}
            {children && <div>{children}</div>}
          </div>
        )}
        <DialogFooter variant={variant}>
          {cancelLabel && onCancel && (
            <button
              type="button"
              data-space-ignore="true"
              onClick={onCancel}
              disabled={pending}
              className={isCalm ? calmCancelClass : ds.outlineButton}
            >
              {cancelLabel}
            </button>
          )}
          <button
            ref={confirmRef}
            type="button"
            data-space-ignore="true"
            onClick={onConfirm}
            disabled={pending}
            className={isCalm ? calmConfirmClass : style.confirm}
          >
            {pending && <LoaderCircle className="size-4 animate-spin motion-reduce:animate-none" />}
            {confirmLabel}
          </button>
        </DialogFooter>
      </section>
    </div>
  )

  return typeof document !== 'undefined' ? createPortal(dialogNode, document.body) : dialogNode
}
