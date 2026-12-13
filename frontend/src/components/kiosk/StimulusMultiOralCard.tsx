import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import {
  CheckCircle2,
  EyeOff,
  FileText,
  Headphones,
  LoaderCircle,
  Mic2,
  Play,
  RefreshCw,
  Send,
  Timer,
  Volume2,
} from 'lucide-react'
import { computeSubItemScaledPoints, sanitizeSafeMediaUrl } from '@/lib/mf04V4Archetypes'
import { renderTtsFormattedPrompt } from '@/lib/ttsPromptFormat'
import { cn } from '@/lib/utils'
import { ds } from '@/design/system'
import type {
  KioskQuestionItemDto,
  KioskSlotStateDto,
  WorkstationExamQuestion,
} from '@/types/kiosk.types'

export interface StimulusTurnRuntimeState {
  turnKey: string
  storageKey: string
  isSaved: boolean
  isRecording: boolean
  isTranscribing: boolean
  isSubmitting: boolean
  hasLocalAudio: boolean
  isSttFailed: boolean
  isDraftMissingAudio: boolean
  baselineTranscript: string
  answerText: string
  bufferRemainingSeconds: number
  revisionError: string | null
  editPercent: number
}

export interface StimulusMultiOralCardProps {
  question: WorkstationExamQuestion
  displayNumber: number
  difficultyLabel: string
  imageUrl: string | null
  slotState: KioskSlotStateDto | null
  cachedAudioUrl: string | null
  isVoiceOnly: boolean
  transcriptBufferSeconds: number
  isExamSessionActive: boolean
  isSubmitted: boolean
  isTurnLocked: boolean
  isInGraceWindow: boolean
  busy: boolean
  completingScope: boolean
  isAnyTurnBusy: boolean
  submittingTurnKey: string | null
  transcribingTurnKey: string | null
  retryingFollowUpKey: string | null
  recordingTurnKey: string | null
  isConsumingAudioPlay: boolean
  isRefreshingMedia: boolean
  notepadValue: string
  onChangeNotepad: (nextValue: string) => void
  onConsumeAndAuthorizeAudioPlay: (slotId: string) => Promise<boolean>
  onRefreshMediaUrls: () => Promise<void>
  getTurnState: (questionItemId: string | null) => StimulusTurnRuntimeState
  onToggleTurnVoice: (
    questionId: string,
    displayNumber: number,
    followUpIndex: number,
    questionItemId: string | null,
    subItemOrderIndex?: number | null,
  ) => void
  onRetrySttTurn: (
    questionId: string,
    displayNumber: number,
    followUpIndex: number,
    questionItemId: string | null,
    subItemOrderIndex?: number | null,
  ) => void
  onSubmitTurnAnswer: (
    questionId: string,
    displayNumber: number,
    followUpIndex: number,
    parentSubmissionId: string | null,
    questionItemId: string | null,
    subItemOrderIndex?: number | null,
  ) => void
  onChangeTranscript: (storageKey: string, baselineTranscript: string, nextValue: string) => void
  formatDuration: (seconds: number) => string
  hasFollowUp?: boolean
  followUpSection?: ReactNode
}

function getMonotonicMs(): number {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now()
}

/**
 * Thẻ câu hỏi MF-04 v4.1 cho dạng STIMULUS_MULTI_ORAL (và các câu có Audio ngữ liệu / Notepad / Câu hỏi con):
 * - Phát Audio R2 private đã tải sẵn cục bộ, gọi nguyên tử `consumeAudioPlay` trước khi phát, khóa nút khi hết lượt.
 * - Hỗ trợ thời gian chuẩn bị đọc ngữ liệu (`prepSeconds`), ẩn ngữ liệu (`keepStimulusVisible === false`),
 *   và Bảng nháp Notepad cục bộ (`allowNotepad === true`, không gửi lên server).
 * - Trả lời tuần tự danh sách `items[]` (mỗi câu con gửi kèm `questionItemId` độc lập).
 */
export function StimulusMultiOralCard({
  question,
  displayNumber,
  difficultyLabel,
  imageUrl,
  slotState,
  cachedAudioUrl,
  isVoiceOnly,
  transcriptBufferSeconds,
  isExamSessionActive,
  isSubmitted,
  isTurnLocked,
  isInGraceWindow,
  busy,
  completingScope,
  isAnyTurnBusy,
  submittingTurnKey,
  transcribingTurnKey,
  retryingFollowUpKey,
  recordingTurnKey,
  isConsumingAudioPlay,
  isRefreshingMedia,
  notepadValue,
  onChangeNotepad,
  onConsumeAndAuthorizeAudioPlay,
  onRefreshMediaUrls,
  getTurnState,
  onToggleTurnVoice,
  onRetrySttTurn,
  onSubmitTurnAnswer,
  onChangeTranscript,
  formatDuration,
  hasFollowUp = false,
  followUpSection = null,
}: StimulusMultiOralCardProps) {
  const audioRef = useRef<HTMLAudioElement | null>(null)
  const [isAudioPlaying, setIsAudioPlaying] = useState(false)
  const [audioPlaybackError, setAudioPlaybackError] = useState<string | null>(null)
  const effectiveIsAudioPlaying =
    isAudioPlaying && !isTurnLocked && !isSubmitted && !completingScope

  const initialPrepSeconds =
    typeof question.prepSeconds === 'number' &&
    Number.isFinite(question.prepSeconds) &&
    question.prepSeconds > 0
      ? Math.trunc(question.prepSeconds)
      : 0
  const [prepRemainingSeconds, setPrepRemainingSeconds] = useState<number>(initialPrepSeconds)
  const [prepSkipped, setPrepSkipped] = useState<boolean>(initialPrepSeconds <= 0)
  const prepStartPerfRef = useRef<number | null>(null)

  useEffect(() => {
    if (initialPrepSeconds <= 0 || prepSkipped || !isExamSessionActive || isSubmitted) {
      return
    }
    if (prepStartPerfRef.current === null) {
      prepStartPerfRef.current = getMonotonicMs()
    }
    const timer = window.setInterval(() => {
      const startedAt = prepStartPerfRef.current ?? getMonotonicMs()
      const elapsedSec = Math.floor(Math.max(0, getMonotonicMs() - startedAt) / 1000)
      const left = Math.max(0, initialPrepSeconds - elapsedSec)
      setPrepRemainingSeconds(left)
      if (left <= 0) {
        window.clearInterval(timer)
      }
    }, 500)
    return () => window.clearInterval(timer)
  }, [initialPrepSeconds, isExamSessionActive, isSubmitted, prepSkipped])

  const sortedItems = useMemo<KioskQuestionItemDto[]>(
    () => [...(question.items ?? [])].sort((a, b) => a.orderIndex - b.orderIndex),
    [question.items],
  )
  const scaledSubItemPoints = useMemo(
    () =>
      sortedItems.length > 0 && typeof question.maxPoints === 'number'
        ? computeSubItemScaledPoints(sortedItems, question.maxPoints)
        : [],
    [question.maxPoints, sortedItems],
  )

  const hasSubItems = sortedItems.length > 0
  const hasStimulusAudio = Boolean(question.audioObjectKey || question.audioPresignedUrl)

  useEffect(() => {
    if (!isTurnLocked && !isSubmitted && !completingScope) return
    const audioEl = audioRef.current
    if (audioEl && typeof audioEl.pause === 'function') {
      audioEl.pause()
    }
    const timer = window.setTimeout(() => setIsAudioPlaying(false), 0)
    return () => window.clearTimeout(timer)
  }, [completingScope, isSubmitted, isTurnLocked])

  useEffect(() => {
    const audioEl = audioRef.current
    return () => {
      if (audioEl && typeof audioEl.pause === 'function') {
        audioEl.pause()
      }
    }
  }, [hasStimulusAudio])
  const safeCachedAudioUrl = sanitizeSafeMediaUrl(cachedAudioUrl, { allowBlob: true })
  const safePresignedAudioUrl = sanitizeSafeMediaUrl(question.audioPresignedUrl, {
    allowBlob: false,
  })
  const resolvedAudioSrc = safeCachedAudioUrl ?? safePresignedAudioUrl
  const hasBlockedUnsafeAudioUrl = Boolean(
    hasStimulusAudio &&
      !resolvedAudioSrc &&
      Boolean((cachedAudioUrl ?? '').trim() || (question.audioPresignedUrl ?? '').trim()),
  )
  const audioSlotId = slotState?.slotId ?? question.structureSlotId ?? null
  const maxAudioPlays = slotState?.maxAudioPlays ?? question.maxAudioPlays ?? null
  const audioPlayCount = slotState?.audioPlayCount ?? 0
  const remainingAudioPlays =
    maxAudioPlays === null
      ? null
      : slotState?.remainingAudioPlays !== undefined && slotState?.remainingAudioPlays !== null
        ? Math.max(0, slotState.remainingAudioPlays)
        : Math.max(0, maxAudioPlays - audioPlayCount)
  const isAudioQuotaExhausted = maxAudioPlays !== null && (remainingAudioPlays ?? 0) <= 0

  const isInPrepPhase = !prepSkipped && prepRemainingSeconds > 0
  const anySubItemRecordedOrActive = hasSubItems
    ? sortedItems.some((item) => {
        const st = getTurnState(item.id)
        return st.isSaved || st.isRecording || st.hasLocalAudio
      })
    : (() => {
        const st = getTurnState(null)
        return st.isSaved || st.isRecording || st.hasLocalAudio
      })()
  const hideStimulusNow =
    question.keepStimulusVisible === false &&
    ((initialPrepSeconds > 0 && !isInPrepPhase) || anySubItemRecordedOrActive)

  const savedSubItemCount = hasSubItems
    ? sortedItems.filter((item) => getTurnState(item.id).isSaved).length
    : getTurnState(null).isSaved
      ? 1
      : 0
  const totalTurnCount = hasSubItems ? sortedItems.length : 1

  const handlePlayAudio = async () => {
    if (
      !resolvedAudioSrc ||
      isRefreshingMedia ||
      effectiveIsAudioPlaying ||
      isConsumingAudioPlay ||
      isAudioQuotaExhausted ||
      isTurnLocked ||
      isSubmitted ||
      busy ||
      completingScope
    ) {
      return
    }
    const audioEl = audioRef.current
    if (!audioEl) {
      setAudioPlaybackError('Không khởi tạo được trình phát âm thanh trên trình duyệt.')
      return
    }
    setAudioPlaybackError(null)
    if (audioSlotId && maxAudioPlays !== null) {
      const authorized = await onConsumeAndAuthorizeAudioPlay(audioSlotId)
      if (!authorized) return
    }
    try {
      audioEl.currentTime = 0
      setIsAudioPlaying(true)
      await audioEl.play()
    } catch (playError) {
      setIsAudioPlaying(false)
      const errorName =
        playError instanceof DOMException || playError instanceof Error ? playError.name : ''
      setAudioPlaybackError(
        errorName === 'NotAllowedError'
          ? 'Trình duyệt đang chặn tự động phát âm thanh (NotAllowedError). Hãy cho phép phát âm thanh trên trang thi rồi thử lại.'
          : 'Không thể phát tệp âm thanh từ bộ nhớ đệm. Hãy bấm "Tải lại tệp nghe" để làm mới liên kết.',
      )
    }
  }

  const renderTurnPanel = (item: KioskQuestionItemDto | null, scaledPoint: number | null) => {
    const itemId = item?.id ?? null
    const st = getTurnState(itemId)
    const turnLabel = item ? `Ý ${item.orderIndex}` : `Câu ${displayNumber}`
    const isTextareaLocked =
      isTurnLocked ||
      isVoiceOnly ||
      !isExamSessionActive ||
      isSubmitted ||
      st.isSaved ||
      !st.baselineTranscript.trim() ||
      st.bufferRemainingSeconds <= 0

    return (
      <div
        key={item ? item.id : `main-${question.questionId}`}
        className="rounded-xl border border-[#bcd6ef] bg-white p-3.5"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="inline-flex h-6 min-w-6 items-center justify-center rounded-md bg-[#1C4D8D] px-1.5 text-xs font-bold text-white">
              {item ? `Ý ${item.orderIndex}` : `Câu ${displayNumber}`}
            </span>
            {scaledPoint !== null && (
              <span className="rounded-full border border-[#b7e4cf] bg-[#eaf8f1] px-2 py-0.5 font-mono text-[11px] font-bold text-[#14765e]">
                {scaledPoint.toFixed(2)} đ
              </span>
            )}
            {st.isSaved && (
              <span className="inline-flex items-center gap-1 rounded-full bg-[#eaf8f1] px-2 py-0.5 text-[11px] font-bold text-[#14765e]">
                <CheckCircle2 className="size-3" aria-hidden="true" />
                Đã lưu bản ghi âm
              </span>
            )}
          </div>

          {isExamSessionActive &&
            !isSubmitted &&
            (!isTurnLocked || isInGraceWindow) && (
              <div className="flex flex-wrap gap-2">
                {!st.isSaved && (!isTurnLocked || recordingTurnKey === st.turnKey) && (
                  <button
                    type="button"
                    disabled={
                      busy ||
                      completingScope ||
                      Boolean(submittingTurnKey) ||
                      Boolean(transcribingTurnKey) ||
                      Boolean(retryingFollowUpKey) ||
                      effectiveIsAudioPlaying
                    }
                    onClick={() =>
                      onToggleTurnVoice(
                        question.questionId,
                        displayNumber,
                        0,
                        itemId,
                        item?.orderIndex ?? null,
                      )
                    }
                    className={cn(
                      'inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-bold text-white transition disabled:opacity-50',
                      st.isRecording ? 'bg-[#b33d52] enabled:hover:bg-[#922D41]' : 'bg-[#1C4D8D] enabled:hover:bg-[#0F2854]',
                    )}
                  >
                    <Mic2 className="size-3.5" aria-hidden="true" />
                    {st.isTranscribing
                      ? 'Đang bóc băng...'
                      : st.isRecording
                        ? `Dừng & Bóc băng ${turnLabel}`
                        : `Thu âm trả lời ${turnLabel}`}
                  </button>
                )}

                {st.isSttFailed && (
                  <button
                    type="button"
                    disabled={busy || completingScope || isAnyTurnBusy}
                    onClick={() =>
                      onRetrySttTurn(
                        question.questionId,
                        displayNumber,
                        0,
                        itemId,
                        item?.orderIndex ?? null,
                      )
                    }
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[#d97706] bg-[#fffbeb] px-3 py-1.5 text-xs font-bold text-[#92400e] transition enabled:hover:bg-[#fef3c7] disabled:opacity-50"
                  >
                    <RefreshCw className="size-3.5" aria-hidden="true" />
                    Thử bóc băng lại
                  </button>
                )}

                {!st.isSaved && st.baselineTranscript.trim() && st.hasLocalAudio && (
                  <button
                    type="button"
                    disabled={
                      busy || completingScope || isAnyTurnBusy || Boolean(st.revisionError)
                    }
                    onClick={() =>
                      onSubmitTurnAnswer(
                        question.questionId,
                        displayNumber,
                        0,
                        null,
                        itemId,
                        item?.orderIndex ?? null,
                      )
                    }
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#16836a] px-3 py-1.5 text-xs font-bold text-white transition enabled:hover:bg-[#106c55] disabled:opacity-50"
                  >
                    {st.isSubmitting ? (
                      <LoaderCircle className="size-3.5 animate-spin motion-reduce:animate-none" />
                    ) : (
                      <Send className="size-3.5" aria-hidden="true" />
                    )}
                    {!item && hasFollowUp
                      ? 'Lưu câu trả lời & Kiểm tra câu phụ'
                      : `Lưu ${turnLabel}`}
                  </button>
                )}
              </div>
            )}
        </div>

        {item && (
          <p className="mt-2 select-none text-sm font-semibold leading-relaxed text-[#0F2854]">
            {renderTtsFormattedPrompt(item.promptText)}
          </p>
        )}

        {st.isDraftMissingAudio && (
          <p
            role="alert"
            className="mt-2 rounded-lg border border-[#efd092] bg-[#fff8eb] px-3 py-1.5 text-xs font-semibold text-[#855209]"
          >
            Tệp ghi âm chưa lưu máy chủ đã mất sau khi tải lại trang. Vui lòng thu âm lại{' '}
            {turnLabel} trước khi lưu.
          </p>
        )}

        {!isVoiceOnly && !isSubmitted && (
          <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-xs">
            {!st.baselineTranscript.trim() ? (
              <span className="font-medium text-[#1E3A5F]">
                Thu âm giọng nói trước để mở khóa hiệu đính thuật ngữ (≤ 35%).
              </span>
            ) : st.bufferRemainingSeconds > 0 ? (
              <span className="font-semibold text-[#16785f]">
                Thời gian đệm hiệu đính còn lại: {st.bufferRemainingSeconds}s · Mức sửa:{' '}
                {st.editPercent}% / 35%
              </span>
            ) : (
              <span className="font-semibold text-[#b33d52]">
                Đã hết thời gian đệm hiệu đính ({transcriptBufferSeconds}s) — bản trả lời đã khóa.
              </span>
            )}
          </div>
        )}

        <textarea
          aria-label={
            item
              ? `Nội dung trả lời câu ${displayNumber} ý ${item.orderIndex}`
              : `Nội dung trả lời câu ${displayNumber}`
          }
          value={st.answerText}
          readOnly={isTextareaLocked}
          disabled={isTextareaLocked}
          onChange={(event) => {
            if (isTextareaLocked) return
            onChangeTranscript(st.storageKey, st.baselineTranscript, event.target.value)
          }}
          placeholder={
            isVoiceOnly
              ? 'Chế độ chỉ thu âm giọng nói: không cho phép chỉnh sửa thủ công.'
              : !st.baselineTranscript.trim()
                ? `Thu âm câu trả lời ${turnLabel} trước khi hiệu đính...`
                : 'Kiểm tra và hiệu đính thuật ngữ chuyên ngành (≤ 35%)...'
          }
          className="mt-2 min-h-20 w-full resize-y rounded-lg border border-[#7290B0] bg-[#F8FBFD] p-2.5 text-xs text-[#0F2854] placeholder:text-[#27476E] outline-none focus:border-[#1C4D8D] disabled:bg-[#f0f3f7]"
        />

        {st.revisionError && (
          <p role="alert" className="mt-1 text-xs font-semibold text-[#b33d52]">
            {st.revisionError}
          </p>
        )}
      </div>
    )
  }

  return (
    <article className="rounded-2xl border border-[#9EB7D2] bg-[#F4FBFD] p-4">
      <div className="flex items-start gap-3">
        <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-[#1C4D8D] text-sm font-bold text-white">
          {displayNumber}
        </span>
        <div className="min-w-0 flex-1 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <p className="select-none text-xs font-bold text-[#1C4D8D]">
                {question.title || `Câu hỏi ${displayNumber}`}
                {difficultyLabel ? ` · ${difficultyLabel}` : ''}
              </p>
              {question.questionTypeName && (
                <span className={ds.infoChip}>{question.questionTypeName}</span>
              )}
              <span className="rounded-full border border-[#bcd6ef] bg-[#E7F3FB] px-2 py-0.5 text-[11px] font-bold text-[#1C4D8D]">
                Ngữ liệu · Đa câu
              </span>
              {typeof question.maxPoints === 'number' && (
                <span className={ds.successChip}>{question.maxPoints.toFixed(2)} đ</span>
              )}
            </div>
            <span className="rounded-full border border-[#CBD8E6] bg-white px-2.5 py-0.5 text-xs font-bold text-[#0F2854] tabular-nums">
              Đã lưu {savedSubItemCount}/{totalTurnCount} {hasSubItems ? 'ý' : 'câu'}
            </span>
          </div>

          {isInPrepPhase && (
            <div
              role="status"
              className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#bcd6ef] bg-[#E7F3FB] px-3.5 py-2.5 text-xs font-semibold text-[#1C4D8D]"
            >
              <span className="inline-flex items-center gap-1.5 tabular-nums">
                <Timer className="size-4 shrink-0" aria-hidden="true" />
                Thời gian chuẩn bị đọc ngữ liệu: {formatDuration(prepRemainingSeconds)}
              </span>
              <button
                type="button"
                onClick={() => {
                  setPrepSkipped(true)
                  setPrepRemainingSeconds(0)
                }}
                className="rounded-lg border border-[#1C4D8D] bg-white px-2.5 py-1 text-xs font-bold text-[#1C4D8D] transition hover:bg-[#F4FBFD]"
              >
                Bắt đầu trả lời ngay
              </button>
            </div>
          )}

          {hideStimulusNow ? (
            <div
              role="status"
              className="flex items-center gap-2 rounded-xl border border-dashed border-[#9EB7D2] bg-white px-3.5 py-3 text-xs font-semibold text-[#1E3A5F]"
            >
              <EyeOff className="size-4 shrink-0 text-[#1C4D8D]" aria-hidden="true" />
              Ngữ liệu bài đọc đã được ẩn sau giai đoạn đọc chuẩn bị theo cấu hình đề thi.
            </div>
          ) : (
            <div className="space-y-2 rounded-xl border border-[#CBD8E6] bg-white p-3.5">
              <h3 className="select-none text-sm font-bold leading-relaxed whitespace-pre-line text-[#0F2854]">
                {renderTtsFormattedPrompt(question.content)}
              </h3>
              {imageUrl && (
                <img
                  src={imageUrl}
                  alt={question.imageDescription || question.title || 'Hình ảnh ngữ liệu'}
                  draggable={false}
                  className="max-h-72 w-full select-none rounded-xl border border-[#9EB7D2] bg-white object-contain"
                />
              )}
              {question.imageDescription && (
                <p className="select-none text-xs italic text-[#1E3A5F]">
                  {question.imageDescription}
                </p>
              )}
            </div>
          )}

          {hasStimulusAudio && (
            <div className="space-y-2 rounded-xl border border-[#bcd6ef] bg-white p-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <Headphones className="size-4 text-[#1C4D8D]" aria-hidden="true" />
                  <span className="text-xs font-bold text-[#0F2854]">Đoạn âm thanh bài nghe</span>
                  <span
                    className={cn(
                      'rounded-full border px-2 py-0.5 text-[11px] font-bold tabular-nums',
                      isAudioQuotaExhausted
                        ? 'border-[#f3bdc9] bg-[#fff1f3] text-[#9f1239]'
                        : 'border-[#b7e4cf] bg-[#eaf8f1] text-[#14765e]',
                    )}
                  >
                    {maxAudioPlays !== null
                      ? `Đã nghe ${audioPlayCount}/${maxAudioPlays} lượt`
                      : `Đã nghe ${audioPlayCount} lượt`}
                  </span>
                  <span className="rounded-full bg-[#F4FBFD] px-2 py-0.5 text-[11px] font-semibold text-[#1E3A5F]">
                    {safeCachedAudioUrl
                      ? 'Đã tải sẵn cục bộ'
                      : resolvedAudioSrc
                        ? 'Dùng liên kết tạm'
                        : 'Chưa có tệp nghe hợp lệ'}
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={
                      !resolvedAudioSrc ||
                      isRefreshingMedia ||
                      effectiveIsAudioPlaying ||
                      isConsumingAudioPlay ||
                      isAudioQuotaExhausted ||
                      isTurnLocked ||
                      isSubmitted ||
                      busy ||
                      completingScope
                    }
                    onClick={() => void handlePlayAudio()}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#1C4D8D] px-3 py-1.5 text-xs font-bold text-white transition enabled:hover:bg-[#0F2854] disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {isConsumingAudioPlay ? (
                      <LoaderCircle className="size-3.5 animate-spin motion-reduce:animate-none" />
                    ) : effectiveIsAudioPlaying ? (
                      <Volume2 className="size-3.5" aria-hidden="true" />
                    ) : (
                      <Play className="size-3.5" aria-hidden="true" />
                    )}
                    {isConsumingAudioPlay
                      ? 'Đang xác nhận lượt nghe...'
                      : effectiveIsAudioPlaying
                        ? 'Đang phát âm thanh...'
                        : isAudioQuotaExhausted
                          ? 'Đã hết lượt nghe'
                          : remainingAudioPlays !== null
                            ? `Phát âm thanh (còn ${remainingAudioPlays} lượt)`
                            : 'Phát âm thanh'}
                  </button>

                  {(!safeCachedAudioUrl || audioPlaybackError || hasBlockedUnsafeAudioUrl) &&
                    !isSubmitted && (
                      <button
                        type="button"
                        disabled={isRefreshingMedia || busy}
                        onClick={() => void onRefreshMediaUrls()}
                        className="inline-flex items-center gap-1 rounded-lg border border-[#7290B0] bg-[#F4FBFD] px-2.5 py-1.5 text-xs font-bold text-[#1C4D8D] transition enabled:hover:border-[#1C4D8D] disabled:opacity-50"
                      >
                        <RefreshCw
                          className={cn(
                            'size-3.5',
                            isRefreshingMedia && 'animate-spin motion-reduce:animate-none',
                          )}
                          aria-hidden="true"
                        />
                        Tải lại tệp nghe
                      </button>
                    )}
                </div>
              </div>

              <audio
                ref={audioRef}
                src={resolvedAudioSrc ?? undefined}
                preload="auto"
                onEnded={() => setIsAudioPlaying(false)}
                onPause={() => setIsAudioPlaying(false)}
                onAbort={() => setIsAudioPlaying(false)}
                onError={() => {
                  setIsAudioPlaying(false)
                  setAudioPlaybackError(
                    'Không giải mã được tệp âm thanh. Hãy bấm "Tải lại tệp nghe".',
                  )
                }}
                className="hidden"
              />

              {(audioPlaybackError || hasBlockedUnsafeAudioUrl) && (
                <p role="alert" className="text-xs font-semibold text-[#b33d52]">
                  {audioPlaybackError ||
                    'Liên kết âm thanh không hợp lệ và đã bị chặn vì lý do bảo mật. Hãy bấm "Tải lại tệp nghe".'}
                </p>
              )}
            </div>
          )}

          {question.allowNotepad && !isSubmitted && (
            <div className="rounded-xl border border-[#CBD8E6] bg-white p-3.5">
              <label
                htmlFor={`kiosk-notepad-${question.questionId}`}
                className="flex items-center justify-between gap-2 text-xs font-bold text-[#0F2854]"
              >
                <span className="inline-flex items-center gap-1.5">
                  <FileText className="size-3.5 text-[#1C4D8D]" aria-hidden="true" />
                  Bảng nháp (Notepad)
                </span>
                <span className="text-[11px] font-medium text-[#1E3A5F]">
                  Chỉ lưu tạm trên máy để ghi chú · Không gửi chấm điểm
                </span>
              </label>
              <textarea
                id={`kiosk-notepad-${question.questionId}`}
                aria-label={`Bảng nháp câu ${displayNumber}`}
                value={notepadValue}
                disabled={isTurnLocked || isSubmitted}
                onChange={(event) => onChangeNotepad(event.target.value)}
                placeholder="Ghi nhanh ý chính, từ khóa khi đọc hoặc nghe bài..."
                className="mt-2 min-h-20 w-full resize-y rounded-lg border border-[#9EB7D2] bg-[#FFFDF7] p-2.5 text-xs text-[#0F2854] placeholder:text-[#27476E] outline-none focus:border-[#1C4D8D] disabled:bg-[#f0f3f7]"
              />
            </div>
          )}

          <div className="space-y-3">
            {hasSubItems
              ? sortedItems.map((item, idx) =>
                  renderTurnPanel(item, scaledSubItemPoints[idx] ?? null),
                )
              : renderTurnPanel(null, null)}
            {!hasSubItems && followUpSection}
          </div>
        </div>
      </div>
    </article>
  )
}
