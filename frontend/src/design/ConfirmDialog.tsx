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
    confirm: ds.dangerButton,
    icon: AlertTriangle,
  },
}

export function ConfirmDialog({
  title,
  message,
  tone = 'warning',
  compact = false,
  headerClassName,
  eyebrow,
  icon: Icon,
  confirmIcon: ConfirmIcon,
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
  compact?: boolean
  /** Both legacy variants use the shared confirmation layout. */
  variant?: 'default' | 'calm'
  headerClassName?: string
  eyebrow?: string
  icon?: LucideIcon
  confirmIcon?: LucideIcon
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
        className="flex max-h-[90dvh] w-full max-w-md flex-col overflow-hidden rounded-2xl border border-[#94A3B8] bg-white shadow-[0_16px_40px_rgba(15,40,84,0.16)] focus:outline-none"
      >
        <div className={cn('shrink-0 border-b border-[#B8D1EA] bg-gradient-to-r from-[#DBF2F8] to-[#F3FAFD] px-4 py-3', headerClassName)}>
          <div className="flex items-center gap-3">
            <span className={cn('flex size-10 shrink-0 items-center justify-center rounded-xl', style.iconWrap)}>
              <Glyph className="size-5" strokeWidth={1.9} aria-hidden="true" />
            </span>
            <div className="min-w-0 flex-1">
              {!compact && <p className="wrap-anywhere text-[11px] font-bold uppercase tracking-[0.06em] text-[#28558A]">
                {context ?? eyebrow ?? style.eyebrow}
              </p>}
              <h2 id="confirm-dialog-title" className="mt-0.5 wrap-anywhere text-base font-bold leading-snug tracking-[-0.01em] text-[#0F2854] sm:text-lg">
                {title}
              </h2>
            </div>
            <OverlayCloseButton
              onClose={() => dismissRef.current()}
              busy={pending}
              className="rounded-xl border-[#7290B0]"
            />
          </div>
        </div>
        {(message || children) && (
          <div className={cn('dialog-fields min-h-0 space-y-2.5 overflow-y-auto p-4 font-medium', compact && 'py-3')}>
            {message && (
              <p className="wrap-anywhere text-sm leading-relaxed text-[#1E3A5F]">
                {message}
              </p>
            )}
            {children && <div>{children}</div>}
          </div>
        )}
        <DialogFooter variant="calm" className={cn('bg-[#F5FAFE] px-4 py-3', compact && 'flex-row flex-wrap justify-end [&>button]:px-3 [&>button]:shadow-sm max-sm:[&>button]:grow')}>
          {cancelLabel && onCancel && (
            <button
              type="button"
              data-space-ignore="true"
              onClick={onCancel}
              disabled={pending}
              className={ds.outlineButton}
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
            className={style.confirm}
          >
            {pending ? <LoaderCircle className="size-4 animate-spin motion-reduce:animate-none" aria-hidden="true" />
              : ConfirmIcon && <ConfirmIcon className="size-4" aria-hidden="true" />}
            {confirmLabel}
          </button>
        </DialogFooter>
      </section>
    </div>
  )

  return typeof document !== 'undefined' ? createPortal(dialogNode, document.body) : dialogNode
}
