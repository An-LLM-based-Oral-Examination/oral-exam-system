import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Maximize2, X } from 'lucide-react'
import { ds } from '@/design/system'
import { lockBodyScroll } from '@/design/bodyScrollLock'
import { cn } from '@/lib/utils'
import { resolvePublicAssetUrl } from '@/utils/mediaUrl'

interface QuestionImageProps {
  imageUrl?: string | null
  imageAlt?: string | null
  className?: string
  /** Stretch to match sibling column height (side-by-side layouts). */
  fillHeight?: boolean
  /** Show imageDescription/imageAlt as visible caption under the image. */
  showCaption?: boolean
  /** Draw own border/background. Turn off when nested inside a shared frame. */
  framed?: boolean
  previewOnly?: boolean
  triggerLabel?: string
}

export function QuestionImage({
  imageUrl,
  imageAlt,
  className = '',
  fillHeight = false,
  showCaption = true,
  framed = true,
  previewOnly = false,
  triggerLabel,
}: QuestionImageProps) {
  const [failedUrl, setFailedUrl] = useState<string | null>(null)
  const closeRef = useRef<HTMLButtonElement>(null)
  const [isExpanded, setIsExpanded] = useState(false)
  const resolvedImageUrl = resolvePublicAssetUrl(imageUrl)
  const caption = imageAlt?.trim() || ''
  const hasError = Boolean(resolvedImageUrl && failedUrl === resolvedImageUrl)
  const altText = showCaption && caption ? caption : 'Hình ảnh minh họa cho câu hỏi'

  useEffect(() => {
    if (!isExpanded) return

    const previous = document.activeElement
    closeRef.current?.focus({ preventScroll: true })
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Tab') {
        event.preventDefault()
        closeRef.current?.focus()
        return
      }
      if (event.key !== 'Escape') return
      event.stopImmediatePropagation()
      setIsExpanded(false)
    }
    const unlock = lockBodyScroll()
    window.addEventListener('keydown', handleKeyDown, true)

    return () => {
      unlock()
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus({ preventScroll: true })
      window.removeEventListener('keydown', handleKeyDown, true)
    }
  }, [isExpanded])

  if (!resolvedImageUrl || hasError) return null

  return (
    <>
      {previewOnly ? (
        <button
          type="button"
          aria-label="Phóng to hình ảnh câu hỏi"
          aria-haspopup="dialog"
          onClick={() => setIsExpanded(true)}
          className={cn('mx-auto block w-fit max-w-full cursor-zoom-in overflow-hidden rounded-lg transition-shadow hover:shadow-md focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1C4D8D]', className)}
        >
          <img
            src={resolvedImageUrl}
            alt={altText}
            onError={() => setFailedUrl(resolvedImageUrl)}
            className="max-h-[min(20rem,40dvh)] max-w-full object-contain transition duration-200 hover:brightness-95 motion-safe:hover:scale-[1.02]"
          />
        </button>
      ) : triggerLabel ? (
        <button
          type="button"
          onClick={() => setIsExpanded(true)}
          aria-haspopup="dialog"
          className={cn(ds.outlineButton, ds.listRowAction, 'shrink-0', className)}
        >
          <Maximize2 className="size-3.5" aria-hidden="true" />
          {triggerLabel}
        </button>
      ) : <figure
        className={cn(
          'overflow-hidden',
          framed &&
            'rounded-2xl border border-[#9EB7D2] bg-[#F8FBFE] p-2 shadow-[0_6px_20px_rgba(31,61,105,0.05)]',
          fillHeight && 'relative flex h-full min-h-0 flex-col',
          className,
        )}
      >
        <div
          className={cn(
            'flex items-center justify-center overflow-hidden',
            framed ? 'rounded-xl bg-white p-2' : 'rounded-xl',
            fillHeight
              ? 'absolute inset-0 min-h-0'
              : framed
                ? 'min-h-40 sm:min-h-52'
                : null,
          )}
        >
          <button
            type="button"
            onClick={() => setIsExpanded(true)}
            aria-label="Phóng to hình ảnh câu hỏi"
            className="group relative flex h-full w-full items-center justify-center rounded-lg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1C4D8D]"
          >
            <img
              src={resolvedImageUrl}
              alt={altText}
              loading="lazy"
              onError={() => setFailedUrl(resolvedImageUrl)}
              className={cn(
                'cursor-zoom-in rounded-xl object-contain',
                fillHeight
                  ? 'h-full w-full'
                  : framed
                    ? 'w-full max-h-[min(28rem,60vh)]'
                    : 'h-auto w-full',
              )}
            />
            <span className="pointer-events-none absolute right-2 top-2 flex size-8 items-center justify-center rounded-full bg-[#0F2854]/75 text-white opacity-0 shadow-md transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100">
              <Maximize2 className="size-4" />
            </span>
          </button>
        </div>
        {showCaption && caption ? (
          <figcaption className="relative z-10 mt-auto shrink-0 px-1 pb-1 text-center text-xs leading-relaxed text-[#1E3A5F]">
            {caption}
          </figcaption>
        ) : null}
      </figure>}

      {isExpanded &&
        createPortal(
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Hình ảnh câu hỏi phóng to"
            className="fixed inset-0 z-[100] flex items-center justify-center bg-[#07152d]/85 p-4 backdrop-blur-sm sm:p-8"
            onMouseDown={(event) => {
              if (event.target === event.currentTarget) setIsExpanded(false)
            }}
          >
            <button
              type="button"
              onClick={() => setIsExpanded(false)}
              ref={closeRef}
              aria-label="Đóng hình phóng to"
              className="absolute right-4 top-4 z-10 flex size-10 items-center justify-center rounded-full border border-white/60 bg-white/15 text-white shadow-lg transition hover:bg-white/25 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white sm:right-7 sm:top-7"
            >
              <X className="size-5" />
            </button>
            <figure className="flex max-h-[90dvh] max-w-full flex-col items-center gap-2">
              <img src={resolvedImageUrl} alt={altText}
                className="min-h-0 max-w-full rounded-xl object-contain shadow-2xl" />
              {triggerLabel && showCaption && caption && (
                <figcaption className="max-h-[15dvh] max-w-3xl shrink-0 overflow-y-auto text-center text-sm font-medium wrap-anywhere text-white">
                  {caption}
                </figcaption>
              )}
            </figure>
          </div>,
          document.body,
        )}
    </>
  )
}
