import { drawerButtons } from '@/design/drawerButtons'
import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { X, type LucideIcon } from 'lucide-react'
import { cn } from '@/lib/utils'
import { lockBodyScroll } from './bodyScrollLock'
import { getFocusableElements, isTopmostOverlayModal, trapOverlayTabKey } from './overlayFocus'
import { overlay, overlaySize } from './system'
import { DialogScope } from './DialogContext'
import { useDialogContext } from './dialogContextState'
import './dialogSpacing.css'

type OverlaySize = keyof typeof overlaySize
type LockScrollMode = boolean | 'mobile'

function shouldLockScroll(mode: LockScrollMode) {
  if (mode === false) return false
  if (mode === true) return true
  return !(window.matchMedia?.('(min-width: 1024px)').matches ?? window.innerWidth >= 1024)
}

function useOverlayChrome({
  onClose,
  containerRef,
  busy = false,
  lockScroll = true,
  trapFocus = true,
}: {
  onClose: () => void
  containerRef: { readonly current: HTMLElement | null }
  busy?: boolean
  lockScroll?: LockScrollMode
  trapFocus?: boolean
}) {
  const onCloseRef = useRef(onClose)
  const busyRef = useRef(busy)
  const [previousFocus] = useState<HTMLElement | null>(() =>
    typeof document !== 'undefined' && document.activeElement instanceof HTMLElement
      ? document.activeElement
      : null,
  )

  useLayoutEffect(() => {
    onCloseRef.current = onClose
    busyRef.current = busy
  }, [onClose, busy])

  useEffect(() => {
    const container = containerRef.current
    if (container && isTopmostOverlayModal(container) && !container.contains(document.activeElement)) {
      const focusables = getFocusableElements(container)
      if (focusables.length > 0) {
        focusables[0].focus()
      } else {
        container.focus()
      }
    }

    const unlock = shouldLockScroll(lockScroll) ? lockBodyScroll() : undefined

    const onKeyDown = (event: KeyboardEvent) => {
      const dialog = containerRef.current
      if (!dialog) return

      const topmost = isTopmostOverlayModal(dialog)

      if (event.key === 'Escape') {
        if (!topmost || busyRef.current || event.defaultPrevented) return
        event.preventDefault()
        onCloseRef.current()
        return
      }

      if (event.key !== 'Tab' || !topmost || !trapFocus) return
      trapOverlayTabKey(event, dialog)
    }

    window.addEventListener('keydown', onKeyDown)
    return () => {
      unlock?.()
      window.removeEventListener('keydown', onKeyDown)
      if (!container?.isConnected && previousFocus?.isConnected) {
        previousFocus.focus()
      }
    }
  }, [lockScroll, containerRef, previousFocus, trapFocus])
}

function OverlayCloseButton({
  onClose,
  busy,
  className,
}: {
  onClose: () => void
  busy?: boolean
  className?: string
}) {
  return (
    <button
      type="button"
      aria-label="Đóng"
      data-space-ignore="true"
      disabled={busy}
      onClick={onClose}
      className={cn(overlay.close, className)}
    >
      <X className="size-4" aria-hidden="true" />
    </button>
  )
}

export function DialogFooter({
  children,
  className,
  variant = 'default',
}: {
  children: ReactNode
  className?: string
  variant?: 'default' | 'calm'
}) {
  return (
    <div
      className={cn(
        variant === 'calm'
          ? 'flex shrink-0 flex-col-reverse gap-2 border-t border-[#CBD8E6] bg-white p-3.5 sm:flex-row sm:justify-end'
          : 'flex shrink-0 flex-col-reverse gap-2 border-t border-[#9EB7D2] bg-[#F4FBFD] p-3.5 sm:flex-row sm:justify-end',
        className,
      )}
    >
      {children}
    </div>
  )
}

interface FormDialogProps {
  contextName?: ReactNode
  /** Preserve spacing in explicitly tuned authoring/selection layouts. */
  spacing?: 'default' | 'custom'
  open?: boolean
  titleId?: string
  eyebrow?: ReactNode
  title?: ReactNode
  icon?: LucideIcon
  iconNode?: ReactNode
  /** Chip/tag hiển thị trên header, cạnh nút đóng. */
  headerExtra?: ReactNode
  /** Thay toàn bộ nội dung header (vẫn giữ khung header chuẩn). */
  header?: ReactNode
  headerClassName?: string
  onClose: () => void
  busy?: boolean
  size?: OverlaySize
  maxHeight?: string
  beforeBody?: ReactNode
  bodyClassName?: string
  footer?: ReactNode
  children: ReactNode
  lockScroll?: LockScrollMode
  nested?: boolean
  /** `sheet` = bottom sheet trên mobile; `center` = luôn giữa màn hình */
  align?: 'sheet' | 'center'
  variant?: 'default' | 'calm'
  labelledBy?: string
  label?: string
}

/** Shell form/popup chuẩn: sheet mobile → centered desktop. */
export function FormDialog({ open = true, ...props }: FormDialogProps) {
  const context = useDialogContext()
  if (!open) return null
  return (
    <DialogScope name={props.contextName ?? context ?? props.eyebrow}>
      <FormDialogContent {...props} eyebrow={props.contextName ?? context ?? props.eyebrow} />
    </DialogScope>
  )
}

function FormDialogContent({
  spacing = 'default',
  titleId: titleIdProp,
  eyebrow,
  title,
  icon: Icon,
  iconNode,
  headerExtra,
  header,
  headerClassName,
  onClose,
  busy = false,
  size = 'md',
  maxHeight = 'max-h-[min(92dvh,680px)]',
  beforeBody,
  bodyClassName,
  footer,
  children,
  lockScroll = true,
  nested = false,
  align = 'sheet',
  variant = 'default',
  labelledBy,
  label,
}: Omit<FormDialogProps, 'open'>) {
  const autoId = useId()
  const titleId = titleIdProp ?? labelledBy ?? autoId
  const dialogRef = useRef<HTMLDivElement>(null)
  const pointerDownStartedInsideRef = useRef(false)
  useOverlayChrome({ onClose, containerRef: dialogRef, busy, lockScroll })

  const hasChrome = title != null || eyebrow != null || Icon != null || iconNode != null
  const isCalm = variant === 'calm'

  return (
    <div
      className={cn(
        align === 'center' ? overlay.scrimCenter : overlay.scrim,
        nested ? overlay.z.nested : overlay.z.modal,
      )}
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
        if (event.target === event.currentTarget && !busy) onClose()
      }}
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby={label ? undefined : labelledBy || (!header && hasChrome) ? titleId : undefined}
        aria-label={label ?? undefined}
        className={cn(
          isCalm
            ? 'flex w-full flex-col overflow-hidden rounded-t-2xl border border-[#94A3B8] bg-white shadow-[0_16px_40px_rgba(15,40,84,0.16)] sm:rounded-2xl'
            : overlay.panel,
          'focus:outline-none',
          overlaySize[size],
          maxHeight,
        )}
      >
        {header != null ? (
          <header
            className={cn(
              isCalm
                ? 'shrink-0 border-b border-[#CBD8E6] bg-white px-5 py-4'
                : overlay.header,
              headerClassName,
            )}
          >
            {header}
          </header>
        ) : hasChrome ? (
          <header
            className={cn(
              isCalm
                ? 'shrink-0 border-b border-[#CBD8E6] bg-white p-3.5'
                : 'shrink-0 border-b border-[#9EB7D2] bg-[linear-gradient(180deg,#D7F1F8_0%,#F4FBFD_100%)] p-3.5',
              headerClassName,
            )}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex min-w-0 flex-1 items-start gap-3">
                {Icon || iconNode ? (
                  <span
                    className={
                      isCalm
                        ? 'flex size-10 shrink-0 items-center justify-center rounded-xl border border-[#CBD8E6] bg-[#F4FBFD] text-[#1C4D8D]'
                        : overlay.iconWrap
                    }
                  >
                    {Icon ? (
                      <Icon className="size-5" strokeWidth={isCalm ? 1.9 : 2} aria-hidden="true" />
                    ) : (
                      iconNode
                    )}
                  </span>
                ) : null}
                <div className="min-w-0 flex-1">
                  {eyebrow != null ? (
                    <p
                      className={cn(
                        isCalm ? 'text-xs font-medium text-[#1E3A5F]' : overlay.eyebrow,
                        '[overflow-wrap:anywhere] break-words',
                      )}
                    >
                      {eyebrow}
                    </p>
                  ) : null}
                  {title != null ? (
                    <h2
                      id={titleId}
                      className={cn(
                        isCalm
                          ? 'mt-0.5 text-lg font-semibold tracking-[-0.01em] text-[#0F2854]'
                          : overlay.title,
                        '[overflow-wrap:anywhere] break-words',
                        eyebrow == null && 'mt-0',
                      )}
                    >
                      {title}
                    </h2>
                  ) : null}
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                {headerExtra}
                <OverlayCloseButton
                  onClose={onClose}
                  busy={busy}
                  className={isCalm ? 'border-[#7290B0] hover:bg-[#F4FBFD]' : undefined}
                />
              </div>
            </div>
          </header>
        ) : null}
        {beforeBody}
        <div
          data-dialog-spacing={spacing}
          className={cn(
            isCalm
              ? 'min-h-0 max-w-full min-w-0 flex-1 overflow-y-auto overscroll-contain bg-white p-3.5'
              : 'min-h-0 max-w-full min-w-0 flex-1 overflow-y-auto overscroll-contain bg-[#F8FBFD] p-3.5',
            spacing === 'default' && 'dialog-fields',
            !hasChrome && 'rounded-none',
            bodyClassName,
          )}
        >
          {children}
        </div>
        {footer}
      </div>
    </div>
  )
}

interface BareDialogProps {
  open?: boolean
  onClose: () => void
  busy?: boolean
  size?: OverlaySize
  maxHeight?: string
  children: ReactNode
  lockScroll?: LockScrollMode
  label: string
}

/** Panel overlay không header — dùng khi nội dung tự có chrome (vd. form tạo câu hỏi). */
export function BareDialog({ open = true, ...props }: BareDialogProps) {
  if (!open) return null
  return <BareDialogContent {...props} />
}

function BareDialogContent({
  onClose,
  busy = false,
  size = '6xl',
  maxHeight = 'max-h-[min(94dvh,920px)]',
  children,
  lockScroll = true,
  label,
}: Omit<BareDialogProps, 'open'>) {
  const dialogRef = useRef<HTMLDivElement>(null)
  const pointerDownStartedInsideRef = useRef(false)
  useOverlayChrome({ onClose, containerRef: dialogRef, busy, lockScroll })

  return (
    <div
      className={cn(overlay.scrim, overlay.z.modal)}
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
        if (event.target === event.currentTarget && !busy) onClose()
      }}
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label={label}
        className={cn(overlay.panel, 'focus:outline-none', overlaySize[size], maxHeight)}
      >
        {children}
      </div>
    </div>
  )
}

interface SideDrawerProps {
  nonModal?: boolean
  open?: boolean
  onClose: () => void
  busy?: boolean
  titleId?: string
  eyebrow?: ReactNode
  title?: ReactNode
  meta?: ReactNode
  actions?: ReactNode
  /** Thay toàn bộ nội dung header (vẫn giữ khung header chuẩn). */
  header?: ReactNode
  size?: 'lg' | 'xl' | '2xl'
  children: ReactNode
  footer?: ReactNode
  lockScroll?: LockScrollMode
  bodyClassName?: string
  label?: string
}

/** Drawer phải — danh sách chi tiết / review. */
export function SideDrawer({ open = true, ...props }: SideDrawerProps) {
  if (!open) return null
  return <SideDrawerContent {...props} />
}

function SideDrawerContent({
  onClose,
  busy = false,
  titleId: titleIdProp,
  eyebrow,
  title,
  meta,
  actions,
  header,
  size = 'xl',
  children,
  footer,
  /** Desktop giữ list nền cuộn được; mobile mới khóa body. */
  lockScroll = 'mobile',
  nonModal = false,
  bodyClassName,
  label,
}: Omit<SideDrawerProps, 'open'>) {
  const autoId = useId()
  const titleId = titleIdProp ?? autoId
  const drawerRef = useRef<HTMLElement>(null)
  useOverlayChrome({ onClose, containerRef: drawerRef, busy, lockScroll: nonModal ? false : lockScroll, trapFocus: !nonModal })

  const width = size === '2xl' ? 'max-w-2xl' : size === 'lg' ? 'max-w-lg' : 'max-w-xl'

  return (
    <>
      {!nonModal && <button
        type="button"
        disabled={busy}
        className={cn(overlay.scrimDrawer, overlay.z.drawer, busy && 'cursor-wait')}
        onClick={() => {
          if (!busy) onClose()
        }}
        aria-label="Đóng bảng chi tiết"
      />}
      <aside
        ref={drawerRef}
        tabIndex={-1}
        onClick={(event) => event.stopPropagation()}
        className={cn(overlay.drawer, overlay.z.modal, width, 'focus:outline-none')}
        role="dialog"
        aria-modal={nonModal ? undefined : true}
        aria-labelledby={header ? undefined : titleId}
        aria-label={header ? label : undefined}
      >
        <header className={overlay.header}>
          {header ?? (
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0 flex-1">
                {eyebrow != null ? (
                  <p className={cn(overlay.eyebrow, '[overflow-wrap:anywhere] break-words')}>
                    {eyebrow}
                  </p>
                ) : null}
                {title != null ? (
                  <h2
                    id={titleId}
                    className={cn(
                      overlay.title,
                      '[overflow-wrap:anywhere] break-words',
                      eyebrow == null && 'mt-0',
                    )}
                  >
                    {title}
                  </h2>
                ) : null}
                {meta}
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                {actions}
                <OverlayCloseButton className={drawerButtons.icon} onClose={onClose} busy={busy} />
              </div>
            </div>
          )}
        </header>
        <div className={cn(overlay.body, bodyClassName)}>{children}</div>
        {footer}
      </aside>
    </>
  )
}

export { OverlayCloseButton }
