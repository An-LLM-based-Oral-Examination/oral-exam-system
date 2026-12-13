import { useEffect, useMemo, useRef } from 'react'
import {
  findTranscriptHighlightRange,
  scrollElementIntoViewNearest,
  type TranscriptHighlightTone,
} from '@/lib/evidenceTimeline'
import { cn } from '@/lib/utils'

interface HighlightedTranscriptProps {
  transcript: string | null | undefined
  emptyMessage: string
  highlightQuote?: string | null
  highlightLabel?: string | null
  highlightTone?: TranscriptHighlightTone
  onHighlightClick?: () => void
  className?: string
}

const TONE_MARK_CLASSES: Record<TranscriptHighlightTone, string> = {
  rubric: 'rounded bg-[#d7f3e8] px-1 py-0.5 font-semibold text-[#0e5744] ring-1 ring-[#14765e]/40',
  warning: 'rounded bg-[#fef1cf] px-1 py-0.5 font-semibold text-[#7d500d] ring-1 ring-[#b47812]/40',
  danger: 'rounded bg-[#fde2e5] px-1 py-0.5 font-semibold text-[#962d39] ring-1 ring-[#b8404b]/40',
}

const TONE_BANNER_CLASSES: Record<TranscriptHighlightTone, string> = {
  rubric: 'border-[#a9dfc7] bg-[#eefaf5] text-[#11644e]',
  warning: 'border-[#edd398] bg-[#fff9ea] text-[#845610]',
  danger: 'border-[#f3c2c8] bg-[#fff3f4] text-[#a43c47]',
}

export function HighlightedTranscript({
  transcript,
  emptyMessage,
  highlightQuote,
  highlightLabel,
  highlightTone = 'rubric',
  onHighlightClick,
  className,
}: HighlightedTranscriptProps) {
  const markRef = useRef<HTMLElement>(null)
  const safeTranscript = transcript ?? ''

  const matchRange = useMemo(
    () => findTranscriptHighlightRange(safeTranscript, highlightQuote),
    [highlightQuote, safeTranscript],
  )

  useEffect(() => {
    if (!matchRange || !markRef.current) return
    scrollElementIntoViewNearest(markRef.current)
  }, [matchRange])

  if (!safeTranscript.trim()) {
    return (
      <p className={cn('text-xs leading-[1.7] whitespace-pre-wrap text-[#1E3A5F]', className)}>
        {emptyMessage}
      </p>
    )
  }

  return (
    <div className="space-y-2">
      {highlightQuote && !matchRange ? (
        <div
          data-testid="transcript-highlight-fallback"
          className={cn(
            'rounded-lg border px-2.5 py-1.5 text-[11px] leading-relaxed',
            TONE_BANNER_CLASSES[highlightTone],
          )}
        >
          <span className="font-bold">
            {highlightLabel ? `${highlightLabel}: ` : 'Đoạn trích dẫn liên quan: '}
          </span>
          <span>“{highlightQuote}”</span>
        </div>
      ) : null}

      <p className={cn('text-xs leading-[1.7] whitespace-pre-wrap text-[#1E3A5F]', className)}>
        {matchRange ? (
          <>
            {safeTranscript.slice(0, matchRange.start)}
            <mark
              ref={markRef}
              data-testid="transcript-highlight"
              className={TONE_MARK_CLASSES[highlightTone]}
            >
              {onHighlightClick ? (
                <button
                  type="button"
                  onClick={onHighlightClick}
                  title={highlightLabel ? `Nghe lại đoạn: ${highlightLabel}` : 'Nghe lại đoạn trích dẫn'}
                  className="inline cursor-pointer rounded text-left font-inherit text-inherit underline decoration-current/60 decoration-dashed underline-offset-2 hover:decoration-solid hover:bg-current/10 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[#1C4D8D]"
                >
                  {safeTranscript.slice(matchRange.start, matchRange.end)}
                </button>
              ) : (
                safeTranscript.slice(matchRange.start, matchRange.end)
              )}
            </mark>
            {safeTranscript.slice(matchRange.end)}
          </>
        ) : (
          safeTranscript
        )}
      </p>
    </div>
  )
}
