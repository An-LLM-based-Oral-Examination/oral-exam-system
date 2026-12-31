import React, { useCallback, useEffect, useRef, useState } from 'react'
import { Card, CardHeader, CardTitle, CardContent, CardFooter } from '@/components/common/Card'
import { Button } from '@/components/common/Button'
import { FieldError } from '@/components/common/formField'
import { fieldInvalidClass } from '@/components/common/formFieldClasses'
import { toast } from '@/components/common/toastStore'
import { lockBodyScroll } from '@/design/bodyScrollLock'
import { cn } from '@/lib/utils'
import { checkTranscriptRevision, isWhisperSilenceHallucination } from '@/lib/transcriptGuards'
import { Clock, CheckCircle, Edit3, AlertTriangle, LockKeyhole, RotateCcw } from 'lucide-react'

interface BufferScreenProps {
  initialTranscript: string
  durationSeconds?: number
  deadlineTimestamp?: number | null
  onConfirmSubmit: (finalText: string) => void
  onTranscriptChange?: (text: string) => void
  onCancel?: (currentTranscript: string) => void
  onReRecord?: () => void
  isSubmitting?: boolean
  isVoiceOnly?: boolean
  /** Số ký tự tối thiểu; câu trả lời một từ (điền khuyết, ý con) dùng giá trị nhỏ hơn. */
  minLength?: number
  errorMessage?: string
  warningMessage?: string
}

const INAUDIBLE_TRANSCRIPT_BANNER =
  '[Không nhận diện được giọng nói hoặc âm thanh quá nhỏ. Vui lòng kiểm tra micro hoặc bấm Thu âm lại để trả lời lại.]'

const PICTURE_HALLUCINATION_REGEX =
  /(?:looking\s+at\s+the\s+picture\s*,?\s*i\s+see\s+a\s+family|they\s+are\s+in\s+the\s+kitchen(?:\s+room)?|demonstrate\s+the\s+wearing\s+t-?shirt\s+and\s+jeans)/iu

function isTranscriptInaudibleOrEmpty(text: string | null | undefined): boolean {
  if (!text) return true
  const trimmed = text.trim()
  if (!trimmed) return true
  if (trimmed === INAUDIBLE_TRANSCRIPT_BANNER) return true
  if (trimmed.startsWith('[Không nhận diện') || trimmed.includes('Không nhận diện được giọng nói')) return true
  if (isWhisperSilenceHallucination(trimmed)) return true
  if (PICTURE_HALLUCINATION_REGEX.test(trimmed)) return true
  return false
}

export const BufferScreen: React.FC<BufferScreenProps> = ({
  initialTranscript,
  durationSeconds = 60,
  deadlineTimestamp = null,
  onConfirmSubmit,
  onTranscriptChange,
  onCancel,
  onReRecord,
  isSubmitting = false,
  isVoiceOnly = false,
  minLength = 10,
  errorMessage,
  warningMessage,
}) => {
  const isInitialInaudible = isTranscriptInaudibleOrEmpty(initialTranscript)
  const safeDuration = Math.min(300, Math.max(10, Math.round(durationSeconds)))
  const getTimeLeft = useCallback(
    () =>
      deadlineTimestamp === null
        ? safeDuration
        : Math.max(0, Math.ceil((deadlineTimestamp - Date.now()) / 1_000)),
    [deadlineTimestamp, safeDuration],
  )
  const [timeLeft, setTimeLeft] = useState(getTimeLeft)
  const [transcript, setTranscript] = useState(
    isInitialInaudible && initialTranscript === INAUDIBLE_TRANSCRIPT_BANNER ? '' : initialTranscript,
  )
  const [validationMessage, setValidationMessage] = useState('')
  const hasSubmittedRef = useRef(false)
  const hasReachedDeadlineRef = useRef(false)
  const baselineTranscriptRef = useRef(initialTranscript)
  const transcriptRef = useRef(
    isInitialInaudible && initialTranscript === INAUDIBLE_TRANSCRIPT_BANNER ? '' : initialTranscript,
  )
  const isSubmittingRef = useRef(isSubmitting)
  const onConfirmSubmitRef = useRef(onConfirmSubmit)
  const transcriptElementRef = useRef<HTMLTextAreaElement>(null)
  const dialogContainerRef = useRef<HTMLDivElement>(null)

  const handleReRecord = useCallback(() => {
    if (onReRecord) {
      onReRecord()
    } else if (onCancel) {
      onCancel('')
    }
  }, [onCancel, onReRecord])

  useEffect(() => {
    isSubmittingRef.current = isSubmitting
    onConfirmSubmitRef.current = onConfirmSubmit
  }, [isSubmitting, onConfirmSubmit])

  useEffect(() => {
    if (!errorMessage) return
    hasSubmittedRef.current = false
    toast.error(errorMessage)
  }, [errorMessage])

  useEffect(() => {
    const previouslyFocusedElement =
      document.activeElement instanceof HTMLElement ? document.activeElement : null
    const unlock = lockBodyScroll()
    transcriptElementRef.current?.focus()

    const handleDialogKeyboard = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && onCancel && !isSubmittingRef.current && !hasSubmittedRef.current) {
        onCancel(transcriptRef.current)
        return
      }
      if (event.key !== 'Tab') return

      const focusableElements = Array.from(
        dialogContainerRef.current?.querySelectorAll<HTMLElement>(
          'button:not(:disabled), textarea:not(:disabled), [href], [tabindex]:not([tabindex="-1"])',
        ) ?? [],
      ).filter((element) => element.getAttribute('aria-hidden') !== 'true')

      if (focusableElements.length === 0) {
        event.preventDefault()
        dialogContainerRef.current?.focus()
        return
      }

      const firstElement = focusableElements[0]
      const lastElement = focusableElements[focusableElements.length - 1]
      if (event.shiftKey && document.activeElement === firstElement) {
        event.preventDefault()
        lastElement.focus()
      } else if (!event.shiftKey && document.activeElement === lastElement) {
        event.preventDefault()
        firstElement.focus()
      }
    }
    window.addEventListener('keydown', handleDialogKeyboard)
    return () => {
      window.removeEventListener('keydown', handleDialogKeyboard)
      unlock()
      previouslyFocusedElement?.focus()
    }
  }, [onCancel])

  const handleConfirm = useCallback(
    (fromDeadline = false) => {
      if (hasSubmittedRef.current || isSubmittingRef.current) return
      const baseline = baselineTranscriptRef.current.trim()
      const isBaselineInaudible = isTranscriptInaudibleOrEmpty(baseline)
      const finalText = isVoiceOnly ? baseline : transcriptRef.current.trim()

      if (isVoiceOnly && isBaselineInaudible) {
        if (fromDeadline) {
          handleReRecord()
          return
        }
        setValidationMessage('Chưa có bản ghi âm giọng nói hợp lệ. Vui lòng bấm Thu âm lại.')
        return
      }

      if (finalText.length < minLength) {
        if (fromDeadline) {
          if (!isBaselineInaudible && baseline.length >= minLength) {
            hasSubmittedRef.current = true
            setValidationMessage('')
            onConfirmSubmitRef.current(baseline)
            return
          }
          handleReRecord()
          return
        }
        setValidationMessage(
          isVoiceOnly
            ? `Bản ghi âm quá ngắn (cần ít nhất ${minLength} ký tự). Vui lòng bấm Thu âm lại.`
            : `Câu trả lời cần ít nhất ${minLength} ký tự trước khi nộp.`,
        )
        return
      }

      // Voice-First Gate: chỉ áp dụng khi bản ghi âm ban đầu là giọng nói hợp lệ (không phải âm thanh im lặng/rỗng)
      if (!isVoiceOnly && !isBaselineInaudible && baseline.length >= 10) {
        const revision = checkTranscriptRevision(baseline, finalText)
        if (!revision.isAllowed) {
          if (fromDeadline) {
            hasSubmittedRef.current = true
            setValidationMessage('')
            onConfirmSubmitRef.current(baseline)
            return
          }
          setValidationMessage(
            revision.reason ??
              'Chỉ được chỉnh sửa thuật ngữ trên nội dung đã nhận diện từ giọng nói.',
          )
          return
        }
      }

      hasSubmittedRef.current = true
      setValidationMessage('')
      onConfirmSubmitRef.current(finalText)
    },
    [handleReRecord, isVoiceOnly, minLength],
  )

  useEffect(() => {
    if (timeLeft <= 0) {
      if (!hasReachedDeadlineRef.current) {
        hasReachedDeadlineRef.current = true
        handleConfirm(true)
      }
      return undefined
    }
    const timer = window.setTimeout(
      () => setTimeLeft(deadlineTimestamp === null ? (current) => current - 1 : getTimeLeft()),
      1_000,
    )
    return () => window.clearTimeout(timer)
  }, [deadlineTimestamp, getTimeLeft, handleConfirm, timeLeft])

  const progressPercent = Math.max(0, (timeLeft / safeDuration) * 100)
  const minutes = Math.floor(timeLeft / 60)
  const seconds = timeLeft % 60

  return (
    <div
      ref={dialogContainerRef}
      tabIndex={-1}
      className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-[#06152d]/76 p-3 backdrop-blur-md outline-none sm:p-6"
    >
      <div
        className="pointer-events-none absolute inset-0 [background-image:linear-gradient(rgba(115,181,255,0.12)_1px,transparent_1px),linear-gradient(90deg,rgba(115,181,255,0.12)_1px,transparent_1px)] [background-size:32px_32px] opacity-30"
        aria-hidden="true"
      />
      <div
        className="pointer-events-none absolute top-[-12rem] right-[-10rem] size-[30rem] rounded-full bg-[#2e6dff]/20 blur-3xl"
        aria-hidden="true"
      />
      <Card
        role="dialog"
        aria-modal="true"
        aria-labelledby="buffer-screen-title"
        aria-describedby="buffer-screen-description"
        className="relative flex max-h-[calc(100dvh-1.5rem)] w-full max-w-3xl flex-col overflow-hidden rounded-[22px] border border-white/70 bg-white shadow-[0_32px_90px_rgba(2,18,45,0.34)] sm:max-h-[calc(100dvh-3rem)]"
      >
        <CardHeader className="shrink-0 space-y-0 border-b border-[#9EB7D2] bg-[linear-gradient(135deg,#f8fbff_0%,#edf4ff_100%)] p-4 sm:p-6">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
            <div className="flex min-w-0 items-start gap-3">
              <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-[#1C4D8D] text-white shadow-[0_8px_20px_rgba(36,94,234,0.24)] sm:size-11">
                {isVoiceOnly ? (
                  <LockKeyhole className="size-5" aria-hidden="true" />
                ) : (
                  <Edit3 className="size-5" aria-hidden="true" />
                )}
              </span>
              <div className="min-w-0">
                <p className="text-xs font-bold tracking-[0.1em] text-[#1C4D8D] uppercase">
                  Rà soát trước khi nộp
                </p>
                <CardTitle
                  id="buffer-screen-title"
                  className="mt-1 text-lg leading-tight font-bold text-[#0F2854] sm:text-xl"
                >
                  {isVoiceOnly ? 'Rà soát bản trả lời' : 'Hiệu đính bản trả lời'}
                </CardTitle>
                <p
                  id="buffer-screen-description"
                  className="mt-1.5 max-w-xl text-xs leading-relaxed text-[#1E3A5F]"
                >
                  {isVoiceOnly
                    ? 'Kiểm tra văn bản bóc băng trước khi hệ thống tự động nộp khi hết thời gian hoặc bấm Thu âm lại nếu cần.'
                    : 'Kiểm tra nội dung lần cuối trước khi hệ thống tự động nộp câu trả lời khi hết thời gian.'}
                </p>
              </div>
            </div>

            <div
              role="timer"
              aria-label={`Còn ${minutes} phút ${seconds} giây để ${isVoiceOnly ? 'rà soát' : 'hiệu đính'}`}
              className={`flex min-h-11 shrink-0 items-center justify-center gap-2 self-start rounded-xl border px-3.5 font-mono text-sm font-black tabular-nums shadow-sm sm:min-w-28 ${
                timeLeft <= 10
                  ? 'border-rose-200 bg-rose-50 text-rose-700'
                  : timeLeft <= safeDuration / 3
                    ? 'border-amber-200 bg-amber-50 text-amber-700'
                    : 'border-[#9EB7D2] bg-white text-[#1C4D8D]'
              }`}
            >
              <Clock
                className="size-4 animate-pulse motion-reduce:animate-none"
                aria-hidden="true"
              />
              <span aria-hidden="true">
                {String(minutes).padStart(2, '0')}:{String(seconds).padStart(2, '0')}
              </span>
            </div>
          </div>

          <div className="mt-5 w-full overflow-hidden rounded-full progress-track">
            <div
              role="progressbar"
              aria-label="Thời gian hiệu đính bản trả lời còn lại"
              aria-valuemin={0}
              aria-valuemax={safeDuration}
              aria-valuenow={timeLeft}
              aria-valuetext={`Còn ${minutes} phút ${seconds} giây`}
              className={`h-full rounded-full transition-[width] duration-1000 ease-linear motion-reduce:transition-none ${
                timeLeft <= 10
                  ? 'bg-rose-500'
                  : timeLeft <= safeDuration / 3
                    ? 'bg-amber-500'
                    : 'progress-fill'
              }`}
              style={{ width: `${progressPercent}%` }}
            />
          </div>
        </CardHeader>

        <CardContent className="min-h-0 flex-1 space-y-4 overflow-y-auto bg-white p-4 sm:p-6">
          {isVoiceOnly && (
            <div
              role="status"
              className="flex items-start gap-2.5 rounded-xl border border-[#9EB7D2] bg-[#E7F3FB] p-3.5 text-sm leading-relaxed text-[#0F2854] shadow-xs"
            >
              <LockKeyhole className="mt-0.5 size-4 shrink-0 text-[#1C4D8D]" aria-hidden="true" />
              <p className="flex-1 text-xs font-semibold leading-relaxed text-[#0F2854]">
                Chế độ chỉ thu giọng nói (VoiceOnly) — văn bản bóc băng chỉ để xem, không thể chỉnh
                sửa thủ công. Hãy ghi âm lại nếu cần điều chỉnh.
              </p>
            </div>
          )}

          {isInitialInaudible && (
            <div
              role="alert"
              className="flex items-start gap-2.5 rounded-xl border border-amber-300 bg-amber-50 p-3.5 text-sm leading-relaxed text-amber-900 shadow-sm"
            >
              <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-700" aria-hidden="true" />
              <div className="flex-1">
                <p className="font-semibold text-amber-900">
                  {INAUDIBLE_TRANSCRIPT_BANNER}
                </p>
                <p className="mt-1 text-xs text-amber-800">
                  {isVoiceOnly ? (
                    <>
                      Môn học chỉ cho phép trả lời bằng giọng nói — hãy bấm nút{' '}
                      <strong>Thu âm lại</strong> để ghi âm lại câu trả lời.
                    </>
                  ) : (
                    <>
                      Bạn có thể nhập câu trả lời trực tiếp bên dưới hoặc bấm nút{' '}
                      <strong>Thu âm lại</strong> để ghi âm lại câu trả lời.
                    </>
                  )}
                </p>
              </div>
            </div>
          )}

          {warningMessage?.trim() && (
            <div
              role="alert"
              className="flex items-start gap-2.5 rounded-xl border border-amber-300 bg-amber-50 p-3.5 text-sm leading-relaxed text-amber-900 shadow-sm"
            >
              <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-700" aria-hidden="true" />
              <p className="flex-1 text-xs font-semibold leading-relaxed text-amber-900">
                {warningMessage}
              </p>
            </div>
          )}

          <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <label
                htmlFor="practice-transcript-editor"
                className="text-xs font-bold text-[#0F2854]"
              >
                Bản trả lời của bạn
              </label>
              <p className="mt-1 text-sm leading-relaxed text-[#1E3A5F]">
                {isVoiceOnly
                  ? 'Văn bản bóc băng từ giọng nói chỉ để xem (không thể chỉnh sửa thủ công).'
                  : 'Bạn có thể sửa lỗi phiên âm hoặc lỗi nhập liệu trước khi xác nhận nộp.'}
              </p>
            </div>
            <span className="shrink-0 text-sm font-semibold text-[#1E3A5F]" aria-live="polite">
              {transcript.trim().length} ký tự
            </span>
          </div>

          <div
            className={cn(
              'rounded-2xl border border-[#7290B0] bg-[#4988C4]/16 p-2 shadow-[inset_0_1px_0_rgba(255,255,255,0.8)]',
              !isVoiceOnly &&
                'focus-within:border-[#7fa4ff] focus-within:ring-3 focus-within:ring-[#1C4D8D]/10',
              isVoiceOnly && 'border-[#9EB7D2] bg-[#E7F3FB]/50',
              validationMessage && cn(fieldInvalidClass, 'focus-within:border-[#c2415b] focus-within:ring-[#c2415b]/25'),
            )}
          >
            <textarea
              ref={transcriptElementRef}
              id="practice-transcript-editor"
              readOnly={isVoiceOnly}
              aria-readonly={isVoiceOnly ? 'true' : undefined}
              aria-invalid={validationMessage ? true : undefined}
              aria-describedby={
                validationMessage
                  ? 'practice-transcript-help practice-transcript-error'
                  : 'practice-transcript-help'
              }
              className={cn(
                'min-h-44 w-full resize-y rounded-xl border-0 p-3.5 text-sm leading-6 shadow-sm outline-none placeholder:text-[#27476E] disabled:cursor-wait disabled:bg-[#f6f8fb] sm:min-h-56 sm:p-4',
                isVoiceOnly
                  ? 'cursor-default bg-[#f4f7fb] text-[#1E3A5F]'
                  : 'bg-white text-[#0F2854]',
                validationMessage && 'ring-1 ring-[#c2415b]',
              )}
              value={transcript}
              onChange={(event) => {
                if (isVoiceOnly) return
                setTranscript(event.target.value)
                transcriptRef.current = event.target.value
                onTranscriptChange?.(event.target.value)
                setValidationMessage('')
                hasSubmittedRef.current = false
              }}
              onPaste={(event) => event.preventDefault()}
              onCopy={(event) => event.preventDefault()}
              onCut={(event) => event.preventDefault()}
              onDrop={(event) => event.preventDefault()}
              placeholder={
                isVoiceOnly
                  ? 'Văn bản bóc băng từ giọng nói sẽ hiển thị tại đây (chỉ xem)…'
                  : isInitialInaudible
                    ? 'Nhập nội dung câu trả lời của bạn tại đây hoặc bấm Thu âm lại...'
                    : 'Nội dung câu trả lời…'
              }
              disabled={isSubmitting}
            />
          </div>

          <div
            id="practice-transcript-help"
            className="flex items-start gap-2.5 rounded-xl border border-[#9EB7D2] bg-[#4988C4]/16 px-3.5 py-3 text-sm leading-relaxed text-[#1E3A5F]"
          >
            <CheckCircle className="mt-0.5 size-4 shrink-0 text-[#1C4D8D]" aria-hidden="true" />
            <span>
              {isVoiceOnly
                ? 'Hệ thống chỉ ghi nhận văn bản bóc băng trực tiếp từ giọng nói của bạn. Bấm Thu âm lại nếu bản nhận diện chưa chính xác.'
                : 'Hãy chú ý tên công nghệ, từ viết tắt và thuật ngữ tiếng Anh. Hệ thống chỉ lưu nội dung văn bản cuối cùng trong phiên luyện tập.'}
            </span>
          </div>

          {validationMessage && (
            <div id="practice-transcript-error" role="alert" className="-mt-2">
              <FieldError message={validationMessage} />
            </div>
          )}
        </CardContent>

        <CardFooter className="mt-0 shrink-0 flex-col-reverse gap-2.5 border-t border-[#9EB7D2] bg-[#4988C4]/16 p-4 pt-4 sm:flex-row sm:justify-between sm:px-6 sm:py-4">
          <div className="flex flex-wrap items-center gap-2">
            {onCancel && (
              <Button
                variant="outline"
                size="sm"
                onClick={() => onCancel(transcriptRef.current)}
                disabled={isSubmitting}
                className="h-10 w-full rounded-xl border-[#4988C4] bg-white px-4 text-[#1E3A5F] hover:bg-[#f1f5fb] focus:ring-[#1C4D8D] sm:w-auto"
              >
                Quay lại câu hỏi
              </Button>
            )}
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={handleReRecord}
              disabled={isSubmitting}
              className={cn(
                'h-10 w-full rounded-xl px-4 font-semibold sm:w-auto',
                isInitialInaudible
                  ? 'border-amber-700 bg-amber-50 text-amber-900 hover:border-amber-700 hover:bg-amber-100 focus:ring-amber-500'
                  : 'border-[#4988C4] bg-white text-[#1C4D8D] hover:bg-[#f1f5fb] focus:ring-[#1C4D8D]',
              )}
            >
              <RotateCcw className="size-4" aria-hidden="true" />
              Thu âm lại
            </Button>
          </div>
          <Button
            variant="primary"
            size="md"
            onClick={() => handleConfirm(false)}
            isLoading={isSubmitting}
            disabled={transcript.trim().length < minLength || (isVoiceOnly && isInitialInaudible)}
            className="h-10 w-full rounded-xl bg-[#1C4D8D] px-5 text-sm font-bold text-white shadow-[0_10px_24px_rgba(36,94,234,0.22)] hover:-translate-y-0.5 hover:bg-[#0F2854] hover:shadow-[0_12px_22px_rgba(15,40,84,0.28)] focus:ring-[#1C4D8D] disabled:shadow-none sm:w-auto motion-reduce:transform-none"
          >
            <CheckCircle className="size-4" aria-hidden="true" />
            {isSubmitting ? 'Đang nộp câu trả lời…' : 'Xác nhận nộp ngay'}
          </Button>
        </CardFooter>
      </Card>
    </div>
  )
}
