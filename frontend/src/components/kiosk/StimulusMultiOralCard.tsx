import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import {
  AlertTriangle,
  CheckCircle2,
  Eye,
  EyeOff,
  FileText,
  Headphones,
  LoaderCircle,
  Mic2,
  Play,
  RefreshCw,
  Send,
  Square,
  Volume2,
} from 'lucide-react'
import {
  computeSubItemScaledPoints,
  normalizeQuestionArchetype,
  sanitizeSafeMediaUrl,
} from '@/lib/mf04V4Archetypes'
import { renderTtsFormattedPrompt } from '@/lib/ttsPromptFormat'
import { cn } from '@/lib/utils'
import { ds } from '@/design/system'
import * as speechModule from '@/services/speech.service'
import type { QuestionArchetype } from '@/types/mf04V3.types'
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
  canRecordMore?: boolean
  canReRecordAfterSave?: boolean
  allowRecordingPlayback?: boolean
  totalTakesUsed?: number
  maxTakes?: number
  localTakeNumbers?: number[]
  serverTakeNumbers?: number[]
  canSelectServerTakes?: boolean
  canFinalizeServerTake?: boolean
  isFinalizedRecording?: boolean
  hasPendingLocalAfterServer?: boolean
  isSelectingTake?: boolean
  selectedTakeNumber?: number
  playbackUrl?: string | null
}

export interface StimulusMultiOralCardProps {
  question: WorkstationExamQuestion
  displayNumber: number
  difficultyLabel: string
  imageUrl: string | null
  slotState: KioskSlotStateDto | null
  slotStartedAt?: string | null
  sectionStartedAt?: string | null
  serverUtcNow?: string | null
  serverNowMs?: number | null
  cachedAudioUrl: string | null
  itemAudioUrls?: Record<string, string>
  archetype?: QuestionArchetype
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
  selectingTakeTurnKey?: string | null
  activeAudioCardKey?: string | null
  onAudioPlaybackChange?: (cardKey: string | null) => void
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
  onSelectLocalTake?: (turnKey: string, takeNumber: number) => void
  onSelectServerTake?: (
    questionId: string,
    questionItemId: string | null,
    takeNumber: number,
    finalize: boolean,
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

function resolveSpeechHelpers() {
  const keys = Object.keys(speechModule)
  const svc = keys.includes('speechService') ? speechModule.speechService : undefined
  const speakFn =
    typeof svc?.speak === 'function'
      ? svc.speak
      : keys.includes('speak') && typeof speechModule.speak === 'function'
        ? speechModule.speak
        : undefined
  const stopFn =
    typeof svc?.stopSpeechPlayback === 'function'
      ? svc.stopSpeechPlayback
      : keys.includes('stopSpeechPlayback') && typeof speechModule.stopSpeechPlayback === 'function'
        ? speechModule.stopSpeechPlayback
        : undefined
  const isCancelledFn = keys.includes('isSpeechPlaybackCancellation')
    ? speechModule.isSpeechPlaybackCancellation
    : undefined
  return { speakFn, stopFn, isCancelledFn }
}

function speakWithBrowserSynthesis(text: string, lang: string): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    if (
      typeof window === 'undefined' ||
      typeof window.speechSynthesis === 'undefined' ||
      typeof SpeechSynthesisUtterance === 'undefined'
    ) {
      reject(new Error('Trình duyệt không hỗ trợ đọc giọng nói dự phòng.'))
      return
    }
    try {
      window.speechSynthesis.cancel()
      const utterance = new SpeechSynthesisUtterance(text)
      utterance.lang = lang
      utterance.onend = () => resolve()
      utterance.onerror = () =>
        reject(new Error('Không thể phát giọng đọc dự phòng trên trình duyệt.'))
      window.speechSynthesis.speak(utterance)
    } catch (err) {
      reject(err instanceof Error ? err : new Error('Không thể khởi tạo giọng đọc dự phòng.'))
    }
  })
}

/**
 * Thẻ câu hỏi MF-04 v4.1 cho dạng STIMULUS_MULTI_ORAL và AUDIO_PROMPT_ORAL (Part 4C):
 * - Phát Audio R2 private đã tải sẵn cục bộ, gọi nguyên tử `consumeAudioPlay` trước khi phát, khóa nút khi hết lượt.
 * - Với AUDIO_PROMPT_ORAL: phát âm thanh từng câu con từ R2 Pre-Cache/Presigned URL, dự phòng TTS (`/api/v1/speech/tts` -> Web Speech),
 *   ẩn nghiêm ngặt `item.promptText` khi `keepStimulusVisible === false` và chỉ mở nút văn bản dự phòng nếu cả R2 và TTS cùng lỗi.
 * - Hỗ trợ ẩn ngữ liệu (`keepStimulusVisible === false`) khi bắt đầu trả lời,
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
  itemAudioUrls,
  archetype,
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
  selectingTakeTurnKey = null,
  activeAudioCardKey = null,
  onAudioPlaybackChange,
  isConsumingAudioPlay,
  isRefreshingMedia,
  notepadValue,
  onChangeNotepad,
  onConsumeAndAuthorizeAudioPlay,
  onRefreshMediaUrls,
  getTurnState,
  onToggleTurnVoice,
  onSelectLocalTake,
  onSelectServerTake,
  onRetrySttTurn,
  onSubmitTurnAnswer,
  onChangeTranscript,
  hasFollowUp = false,
  followUpSection = null,
}: StimulusMultiOralCardProps) {
  const effectiveArchetype = normalizeQuestionArchetype(archetype ?? question.archetypeCode)
  const isAudioPromptOral = effectiveArchetype === 'AUDIO_PROMPT_ORAL'

  const audioRef = useRef<HTMLAudioElement | null>(null)
  const audioPlayInFlightRef = useRef(false)
  const itemAudioRefs = useRef<Map<string, HTMLAudioElement>>(new Map())
  const itemPlaybackGenRef = useRef(0)
  const ttsTriggeredForGenRef = useRef<number | null>(null)
  const playingItemIdRef = useRef<string | null>(null)
  const isItemTtsActiveRef = useRef(false)
  const mountedRef = useRef(true)

  const [isAudioPlaying, setIsAudioPlaying] = useState(false)
  const [audioPlaybackError, setAudioPlaybackError] = useState<string | null>(null)
  const [playingItemId, setPlayingItemId] = useState<string | null>(null)
  const [itemAudioErrorById, setItemAudioErrorById] = useState<Record<string, string | null>>({})
  const [revealedFallbackTextById, setRevealedFallbackTextById] = useState<
    Record<string, boolean>
  >({})

  const cardAudioKey = question.questionId
  const isAnotherCardPlayingAudio = Boolean(activeAudioCardKey && activeAudioCardKey !== cardAudioKey)
  const onAudioPlaybackChangeRef = useRef(onAudioPlaybackChange)
  useEffect(() => {
    onAudioPlaybackChangeRef.current = onAudioPlaybackChange
  }, [onAudioPlaybackChange])

  const notifyAudioStopped = useCallback(() => {
    onAudioPlaybackChangeRef.current?.(null)
  }, [])

  const effectiveIsAudioPlaying =
    isAudioPlaying && !isTurnLocked && !isSubmitted && !completingScope
  const effectivePlayingItemId =
    !isTurnLocked && !isSubmitted && !completingScope ? playingItemId : null

  const stopItemAudioPlayback = useCallback(() => {
    const hadActiveItemPlayback =
      playingItemIdRef.current !== null || isItemTtsActiveRef.current
    itemPlaybackGenRef.current += 1
    ttsTriggeredForGenRef.current = null
    playingItemIdRef.current = null
    for (const el of itemAudioRefs.current.values()) {
      if (typeof el.pause === 'function') {
        el.pause()
      }
    }
    if (isItemTtsActiveRef.current) {
      isItemTtsActiveRef.current = false
      const { stopFn } = resolveSpeechHelpers()
      if (typeof stopFn === 'function') {
        stopFn()
      } else if (typeof window !== 'undefined') {
        window.speechSynthesis?.cancel?.()
      }
    }
    if (mountedRef.current) {
      setPlayingItemId(null)
    }
    if (hadActiveItemPlayback) {
      notifyAudioStopped()
    }
  }, [notifyAudioStopped])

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
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      stopItemAudioPlayback()
      notifyAudioStopped()
    }
  }, [notifyAudioStopped, stopItemAudioPlayback])

  useEffect(() => {
    if (!isTurnLocked && !isSubmitted && !completingScope) return
    const audioEl = audioRef.current
    if (audioEl && typeof audioEl.pause === 'function') {
      audioEl.pause()
    }
    stopItemAudioPlayback()
    notifyAudioStopped()
    const timer = window.setTimeout(() => setIsAudioPlaying(false), 0)
    return () => window.clearTimeout(timer)
  }, [completingScope, isSubmitted, isTurnLocked, notifyAudioStopped, stopItemAudioPlayback])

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
    !isAudioPromptOral &&
    question.keepStimulusVisible === false &&
    anySubItemRecordedOrActive

  const savedSubItemCount = hasSubItems
    ? sortedItems.filter((item) => getTurnState(item.id).isSaved).length
    : getTurnState(null).isSaved
      ? 1
      : 0
  const totalTurnCount = hasSubItems ? sortedItems.length : 1

  const playItemWithTts = useCallback(
    async (item: KioskQuestionItemDto, gen: number): Promise<boolean> => {
      const promptText = item.promptText.trim()
      if (!promptText) {
        if (gen === itemPlaybackGenRef.current && mountedRef.current) {
          setItemAudioErrorById((current) => ({
            ...current,
            [item.id]: 'Câu hỏi âm thanh không có nội dung để phát.',
          }))
        }
        return false
      }

      const { speakFn, isCancelledFn } = resolveSpeechHelpers()
      const stylePrompt = question.englishStt ? 'ent_natural_stress' : 'examiner_clear'

      if (typeof speakFn === 'function') {
        isItemTtsActiveRef.current = true
        try {
          await speakFn(promptText, {
            preferExpressive: true,
            stylePrompt,
          })
          isItemTtsActiveRef.current = false
          return gen === itemPlaybackGenRef.current
        } catch (ttsError) {
          isItemTtsActiveRef.current = false
          if (gen !== itemPlaybackGenRef.current || isCancelledFn?.(ttsError)) {
            return false
          }
          // Chuyển sang Web Speech API dự phòng của trình duyệt nếu /api/v1/speech/tts thất bại.
        }
      }

      if (gen !== itemPlaybackGenRef.current) {
        return false
      }

      isItemTtsActiveRef.current = true
      try {
        await speakWithBrowserSynthesis(promptText, question.englishStt ? 'en-US' : 'vi-VN')
        isItemTtsActiveRef.current = false
        return gen === itemPlaybackGenRef.current
      } catch {
        isItemTtsActiveRef.current = false
        if (gen === itemPlaybackGenRef.current && mountedRef.current) {
          setItemAudioErrorById((current) => ({
            ...current,
            [item.id]:
              'Không thể phát âm thanh câu hỏi qua tệp R2 lẫn giọng đọc dự phòng. Bạn có thể mở văn bản dự phòng để tiếp tục trả lời.',
          }))
        }
        return false
      }
    },
    [question.englishStt],
  )

  const triggerItemTtsFallback = useCallback(
    async (item: KioskQuestionItemDto, gen: number, alreadyAuthorized = false) => {
      if (gen !== itemPlaybackGenRef.current) return
      if (ttsTriggeredForGenRef.current === gen) return
      ttsTriggeredForGenRef.current = gen

      if (!item.promptText.trim()) {
        if (gen === itemPlaybackGenRef.current && mountedRef.current) {
          setItemAudioErrorById((current) => ({
            ...current,
            [item.id]:
              'Không thể phát tệp âm thanh câu hỏi từ R2. Vui lòng bấm "Tải lại tệp nghe" để làm mới liên kết.',
          }))
          playingItemIdRef.current = null
          setPlayingItemId(null)
          notifyAudioStopped()
        }
        return
      }

      if (!alreadyAuthorized && audioSlotId && maxAudioPlays !== null) {
        audioPlayInFlightRef.current = true
        let authorized: boolean
        try {
          authorized = await onConsumeAndAuthorizeAudioPlay(audioSlotId)
        } finally {
          audioPlayInFlightRef.current = false
        }
        if (!authorized || gen !== itemPlaybackGenRef.current || !mountedRef.current) {
          if (gen === itemPlaybackGenRef.current && mountedRef.current) {
            playingItemIdRef.current = null
            setPlayingItemId(null)
          }
          notifyAudioStopped()
          return
        }
      }

      await playItemWithTts(item, gen)
      if (gen === itemPlaybackGenRef.current && mountedRef.current) {
        playingItemIdRef.current = null
        setPlayingItemId(null)
        notifyAudioStopped()
      }
    },
    [audioSlotId, maxAudioPlays, notifyAudioStopped, onConsumeAndAuthorizeAudioPlay, playItemWithTts],
  )

  const handlePlayItemPrompt = async (
    item: KioskQuestionItemDto,
    resolvedItemAudioUrl: string | null,
  ) => {
    if (playingItemIdRef.current === item.id) {
      stopItemAudioPlayback()
      return
    }
    if (
      audioPlayInFlightRef.current ||
      isConsumingAudioPlay ||
      isAudioQuotaExhausted ||
      isTurnLocked ||
      isSubmitted ||
      busy ||
      completingScope ||
      effectiveIsAudioPlaying ||
      isAnotherCardPlayingAudio
    ) {
      return
    }

    stopItemAudioPlayback()
    const gen = itemPlaybackGenRef.current
    playingItemIdRef.current = item.id
    setPlayingItemId(item.id)
    onAudioPlaybackChangeRef.current?.(cardAudioKey)
    setItemAudioErrorById((current) => ({ ...current, [item.id]: null }))

    let consumedBeforePlay = false
    if (resolvedItemAudioUrl) {
      const itemAudioEl = itemAudioRefs.current.get(item.id)
      if (itemAudioEl) {
        audioPlayInFlightRef.current = true
        try {
          if (audioSlotId && maxAudioPlays !== null) {
            const authorized = await onConsumeAndAuthorizeAudioPlay(audioSlotId)
            if (!authorized || gen !== itemPlaybackGenRef.current || !mountedRef.current) {
              stopItemAudioPlayback()
              return
            }
            consumedBeforePlay = true
          }
          itemAudioEl.currentTime = 0
          await itemAudioEl.play()
          return
        } catch {
          if (gen !== itemPlaybackGenRef.current || !mountedRef.current) return
          // Fallback sang TTS nếu tệp R2 không phát được trên trình duyệt.
        } finally {
          audioPlayInFlightRef.current = false
        }
      }
    }

    await triggerItemTtsFallback(item, gen, consumedBeforePlay)
  }

  const handleItemAudioError = async (item: KioskQuestionItemDto) => {
    if (playingItemIdRef.current !== item.id) return
    const gen = itemPlaybackGenRef.current
    await triggerItemTtsFallback(item, gen, true)
  }

  const handlePlayAudio = async () => {
    if (
      audioPlayInFlightRef.current ||
      !resolvedAudioSrc ||
      isRefreshingMedia ||
      effectiveIsAudioPlaying ||
      effectivePlayingItemId !== null ||
      isAnotherCardPlayingAudio ||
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
    audioPlayInFlightRef.current = true
    onAudioPlaybackChangeRef.current?.(cardAudioKey)
    setAudioPlaybackError(null)
    let startedPlayback = false
    try {
      if (audioSlotId && maxAudioPlays !== null) {
        // Kiểm tra quyền autoplay ở trạng thái tắt tiếng (0ms âm thanh lọt ra ngoài) để không trừ lượt nếu trình duyệt chặn NotAllowedError.
        const previousMuted = audioEl.muted
        try {
          audioEl.muted = true
          audioEl.currentTime = 0
          await audioEl.play()
          if (typeof audioEl.pause === 'function') {
            audioEl.pause()
          }
          audioEl.currentTime = 0
        } catch (playError) {
          audioEl.muted = previousMuted
          if (mountedRef.current) {
            setIsAudioPlaying(false)
            const errorName =
              playError instanceof DOMException || playError instanceof Error ? playError.name : ''
            setAudioPlaybackError(
              errorName === 'NotAllowedError'
                ? 'Trình duyệt đang chặn tự động phát âm thanh (NotAllowedError). Hãy cho phép phát âm thanh trên trang thi rồi thử lại.'
                : 'Không thể phát tệp âm thanh từ bộ nhớ đệm. Hãy bấm "Tải lại tệp nghe" để làm mới liên kết.',
            )
          }
          return
        } finally {
          audioEl.muted = previousMuted
        }

        const authorized = await onConsumeAndAuthorizeAudioPlay(audioSlotId)
        if (!authorized || !mountedRef.current) {
          if (mountedRef.current) {
            setIsAudioPlaying(false)
          }
          return
        }
      }

      try {
        audioEl.currentTime = 0
        setIsAudioPlaying(true)
        await audioEl.play()
        startedPlayback = true
      } catch (playError) {
        if (mountedRef.current) {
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
    } finally {
      audioPlayInFlightRef.current = false
      if (!startedPlayback) {
        notifyAudioStopped()
      }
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

    const rawCachedItemUrl = item
      ? (item.promptTtsAudioKey ? itemAudioUrls?.[item.promptTtsAudioKey] : undefined) ??
        itemAudioUrls?.[item.id] ??
        null
      : null
    const safeCachedItemUrl = sanitizeSafeMediaUrl(rawCachedItemUrl, { allowBlob: true })
    const safePresignedItemUrl = sanitizeSafeMediaUrl(item?.promptTtsPresignedUrl, {
      allowBlob: false,
    })
    const resolvedItemAudioUrl = safeCachedItemUrl ?? safePresignedItemUrl
    const showItemAudioPromptCard = Boolean(item && (isAudioPromptOral || resolvedItemAudioUrl))
    const shouldHideItemPromptText = Boolean(
      item && isAudioPromptOral && question.keepStimulusVisible === false,
    )
    const isThisItemPlaying = Boolean(item && effectivePlayingItemId === item.id)
    const itemPlaybackError = item ? (itemAudioErrorById[item.id] ?? null) : null
    const isFallbackTextRevealed = Boolean(item && revealedFallbackTextById[item.id])
    const isRecordingAnotherTurn = Boolean(recordingTurnKey) && recordingTurnKey !== st.turnKey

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
                {(!st.isSaved || st.canReRecordAfterSave || st.isRecording) &&
                  (!isTurnLocked || recordingTurnKey === st.turnKey) && (
                  <button
                    type="button"
                    disabled={
                      busy ||
                      completingScope ||
                      Boolean(submittingTurnKey) ||
                      Boolean(transcribingTurnKey) ||
                      Boolean(retryingFollowUpKey) ||
                      Boolean(selectingTakeTurnKey) ||
                      isRecordingAnotherTurn ||
                      effectiveIsAudioPlaying ||
                      effectivePlayingItemId !== null ||
                      isAnotherCardPlayingAudio ||
                      (!st.isRecording && st.canRecordMore === false)
                    }
                    title={
                      isRecordingAnotherTurn
                        ? 'Đang ghi âm ở câu khác — vui lòng dừng và lưu câu hiện tại trước'
                        : st.canRecordMore === false
                          ? st.hasPendingLocalAfterServer
                            ? 'Vui lòng lưu lượt ghi âm hiện tại trước khi thu thêm lượt mới'
                            : `Đã dùng hết ${st.totalTakesUsed ?? 1}/${st.maxTakes ?? 1} lượt ghi âm`
                          : undefined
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
                      'inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-bold text-white transition disabled:cursor-not-allowed disabled:opacity-50',
                      st.isRecording
                        ? 'bg-[#b33d52] enabled:hover:bg-[#922D41]'
                        : 'bg-[#1C4D8D] enabled:hover:bg-[#0F2854]',
                    )}
                  >
                    <Mic2 className="size-3.5" aria-hidden="true" />
                    {st.isTranscribing
                      ? 'Đang bóc băng...'
                      : st.isRecording
                        ? `Dừng & Bóc băng ${turnLabel}`
                        : st.isSaved && st.canReRecordAfterSave
                          ? `Thu âm lại ${turnLabel}`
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

                {(!st.isSaved || st.hasLocalAudio) &&
                  st.baselineTranscript.trim() &&
                  st.hasLocalAudio && (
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

        {(st.totalTakesUsed ?? 0) > 0 && isExamSessionActive && !isSubmitted && (
          <div className="mt-2 flex flex-wrap items-center gap-2 rounded-lg border border-[#CBD8E6] bg-white px-2.5 py-1.5 text-xs text-[#1E3A5F]">
            <span className="font-semibold tabular-nums">
              Lượt ghi âm: {st.totalTakesUsed}/{st.maxTakes ?? st.totalTakesUsed}
            </span>
            {st.localTakeNumbers && st.localTakeNumbers.length > 1 && onSelectLocalTake && (
              <div className="flex flex-wrap items-center gap-1">
                {st.localTakeNumbers.map((takeNumber) => (
                  <button
                    key={takeNumber}
                    type="button"
                    disabled={
                      busy ||
                      completingScope ||
                      Boolean(recordingTurnKey) ||
                      Boolean(transcribingTurnKey) ||
                      Boolean(submittingTurnKey) ||
                      Boolean(selectingTakeTurnKey) ||
                      Boolean(st.isSelectingTake)
                    }
                    aria-pressed={st.selectedTakeNumber === takeNumber}
                    onClick={() => onSelectLocalTake(st.turnKey, takeNumber)}
                    className={cn(
                      'rounded-md border px-2 py-0.5 text-[11px] font-bold transition disabled:cursor-not-allowed disabled:opacity-50',
                      st.selectedTakeNumber === takeNumber
                        ? 'border-[#1C4D8D] bg-[#1C4D8D] text-white'
                        : 'border-[#9EB7D2] bg-[#F4FBFD] text-[#1C4D8D] enabled:hover:bg-[#E7F3FB]',
                    )}
                  >
                    Lượt {takeNumber}
                  </button>
                ))}
              </div>
            )}
            {st.canSelectServerTakes &&
              st.serverTakeNumbers &&
              st.serverTakeNumbers.length > 1 &&
              onSelectServerTake && (
                <div className="flex flex-wrap items-center gap-1">
                  {st.serverTakeNumbers.map((takeNumber) => (
                    <button
                      key={takeNumber}
                      type="button"
                      disabled={
                        busy ||
                        completingScope ||
                        isTurnLocked ||
                        Boolean(recordingTurnKey) ||
                        Boolean(transcribingTurnKey) ||
                        Boolean(submittingTurnKey) ||
                        Boolean(selectingTakeTurnKey) ||
                        Boolean(st.isSelectingTake)
                      }
                      aria-pressed={st.selectedTakeNumber === takeNumber}
                      onClick={() =>
                        onSelectServerTake(question.questionId, itemId, takeNumber, false)
                      }
                      className={cn(
                        'rounded-md border px-2 py-0.5 text-[11px] font-bold transition disabled:cursor-not-allowed disabled:opacity-50',
                        st.selectedTakeNumber === takeNumber
                          ? 'border-[#1C4D8D] bg-[#1C4D8D] text-white'
                          : 'border-[#9EB7D2] bg-[#F4FBFD] text-[#1C4D8D] enabled:hover:bg-[#E7F3FB]',
                      )}
                    >
                      Lượt {takeNumber}
                    </button>
                  ))}
                </div>
              )}
            {st.canFinalizeServerTake && onSelectServerTake && (
              <button
                type="button"
                disabled={
                  busy ||
                  completingScope ||
                  isTurnLocked ||
                  Boolean(recordingTurnKey) ||
                  Boolean(transcribingTurnKey) ||
                  Boolean(submittingTurnKey) ||
                  Boolean(selectingTakeTurnKey) ||
                  Boolean(st.isSelectingTake)
                }
                onClick={() =>
                  onSelectServerTake(
                    question.questionId,
                    itemId,
                    st.selectedTakeNumber ?? 1,
                    true,
                  )
                }
                className="rounded-md border border-[#16836a] bg-[#eaf8f1] px-2 py-0.5 text-[11px] font-bold text-[#14765e] transition enabled:hover:bg-[#d8f3e5] disabled:cursor-not-allowed disabled:opacity-50"
              >
                {st.isSelectingTake
                  ? 'Đang chốt...'
                  : `Chốt Lượt ${st.selectedTakeNumber ?? 1}`}
              </button>
            )}
            {st.isFinalizedRecording && (st.maxTakes ?? 1) > 1 && (
              <span className="rounded-full bg-[#eaf8f1] px-2 py-0.5 text-[11px] font-bold text-[#14765e]">
                Đã chốt Lượt {st.selectedTakeNumber ?? 1}
              </span>
            )}
            {st.allowRecordingPlayback !== false && st.playbackUrl ? (
              <audio
                controls
                src={st.playbackUrl}
                aria-label={`Nghe lại bản ghi âm ${turnLabel}`}
                className="h-8 max-w-full"
              />
            ) : st.allowRecordingPlayback === false ? (
              <span className="text-[11px] text-[#526D8F]">
                Không cho phép nghe lại bản ghi âm.
              </span>
            ) : null}
          </div>
        )}

        {isRecordingAnotherTurn && !st.isSaved && isExamSessionActive && !isSubmitted && (
          <p className="mt-1.5 text-[11px] font-medium text-[#855209]">
            Đang ghi âm ở câu khác — vui lòng dừng và lưu câu hiện tại trước.
          </p>
        )}

        {showItemAudioPromptCard && item && (
          <div className="mt-2.5 space-y-2 rounded-xl border border-[#bcd6ef] bg-[#F4FBFD] p-3">
            {resolvedItemAudioUrl && (
              <audio
                ref={(el) => {
                  if (el) itemAudioRefs.current.set(item.id, el)
                  else itemAudioRefs.current.delete(item.id)
                }}
                src={resolvedItemAudioUrl}
                preload="auto"
                onEnded={() => {
                  if (playingItemIdRef.current === item.id) {
                    playingItemIdRef.current = null
                    setPlayingItemId(null)
                    notifyAudioStopped()
                  }
                }}
                onError={() => void handleItemAudioError(item)}
                className="hidden"
              />
            )}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5">
                <Headphones className="size-4 shrink-0 text-[#1C4D8D]" aria-hidden="true" />
                <span className="text-xs font-bold text-[#0F2854]">
                  {isThisItemPlaying
                    ? 'Đang phát câu hỏi âm thanh...'
                    : 'Câu hỏi âm thanh — Bấm để nghe câu hỏi'}
                </span>
                <span className="rounded-full border border-[#CBD8E6] bg-white px-2 py-0.5 text-[11px] font-semibold text-[#1E3A5F]">
                  {safeCachedItemUrl
                    ? 'Âm thanh R2 (đã tải sẵn)'
                    : resolvedItemAudioUrl
                      ? 'Âm thanh R2'
                      : 'Giọng đọc AI (TTS)'}
                </span>
                {maxAudioPlays !== null && (
                  <span
                    className={cn(
                      'rounded-full border px-2 py-0.5 text-[11px] font-bold tabular-nums',
                      isAudioQuotaExhausted
                        ? 'border-[#f0c5c9] bg-[#fff5f6] text-[#a43c47]'
                        : 'border-[#b7e4cf] bg-[#eaf8f1] text-[#14765e]',
                    )}
                  >
                    Đã nghe {audioPlayCount}/{maxAudioPlays} lượt
                  </span>
                )}
              </div>

              <button
                type="button"
                disabled={
                  !isThisItemPlaying &&
                  (isTurnLocked ||
                    isSubmitted ||
                    busy ||
                    completingScope ||
                    effectiveIsAudioPlaying ||
                    isAnotherCardPlayingAudio ||
                    isConsumingAudioPlay ||
                    isAudioQuotaExhausted)
                }
                title={
                  !isThisItemPlaying && isAnotherCardPlayingAudio
                    ? 'Đang phát âm thanh ở câu khác trong Phần — vui lòng chờ phát xong'
                    : undefined
                }
                aria-label={
                  isThisItemPlaying
                    ? `Dừng phát câu hỏi ý ${item.orderIndex}`
                    : isAudioQuotaExhausted
                      ? `Đã hết lượt nghe ý ${item.orderIndex}`
                      : `Nghe câu hỏi ý ${item.orderIndex}`
                }
                onClick={() => void handlePlayItemPrompt(item, resolvedItemAudioUrl)}
                className={cn(
                  'inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-bold text-white transition disabled:cursor-not-allowed disabled:opacity-50',
                  isThisItemPlaying
                    ? 'bg-[#b33d52] enabled:hover:bg-[#922D41]'
                    : 'bg-[#1C4D8D] enabled:hover:bg-[#0F2854]',
                )}
              >
                {isThisItemPlaying ? (
                  <Square className="size-3.5 fill-current" aria-hidden="true" />
                ) : (
                  <Play className="size-3.5" aria-hidden="true" />
                )}
                {isThisItemPlaying
                  ? 'Dừng phát'
                  : isAudioQuotaExhausted
                    ? 'Đã hết lượt nghe'
                    : audioPlayCount > 0 && maxAudioPlays !== null
                      ? `Nghe lại (còn ${remainingAudioPlays ?? 0} lượt)`
                      : 'Nghe câu hỏi'}
              </button>
            </div>

            {itemPlaybackError && (
              <div
                role="alert"
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#efd092] bg-[#fff8eb] px-3 py-2 text-xs text-[#855209]"
              >
                <span className="flex min-w-0 flex-1 items-start gap-1.5 font-semibold">
                  <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
                  <span>{itemPlaybackError}</span>
                </span>
                {!item.promptText.trim() && !isSubmitted ? (
                  <button
                    type="button"
                    disabled={isRefreshingMedia || busy}
                    onClick={() => void onRefreshMediaUrls()}
                    className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-[#7290B0] bg-white px-2.5 py-1 text-xs font-bold text-[#1C4D8D] transition enabled:hover:border-[#1C4D8D] disabled:opacity-50"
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
                ) : shouldHideItemPromptText && !isFallbackTextRevealed ? (
                  <button
                    type="button"
                    onClick={() =>
                      setRevealedFallbackTextById((current) => ({
                        ...current,
                        [item.id]: true,
                      }))
                    }
                    className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-[#c98b1e] bg-white px-2.5 py-1 text-xs font-bold text-[#855209] transition hover:bg-[#fff3d6]"
                  >
                    <Eye className="size-3.5" aria-hidden="true" />
                    Không phát được âm thanh — hiện văn bản dự phòng
                  </button>
                ) : null}
              </div>
            )}
          </div>
        )}

        {item && !shouldHideItemPromptText && (
          <p className="mt-2 select-none text-sm font-semibold leading-relaxed text-[#0F2854]">
            {renderTtsFormattedPrompt(item.promptText)}
          </p>
        )}

        {item && shouldHideItemPromptText && isFallbackTextRevealed && (
          <div className="mt-2 rounded-lg border border-dashed border-[#d6b36a] bg-[#fffdf7] px-3 py-2">
            <p className="text-[11px] font-bold text-[#855209] uppercase">
              Văn bản dự phòng (khi âm thanh gặp sự cố)
            </p>
            <p className="mt-1 select-none text-sm font-semibold leading-relaxed text-[#0F2854]">
              {renderTtsFormattedPrompt(item.promptText)}
            </p>
          </div>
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
                {isAudioPromptOral ? 'Nghe hỏi · Trả lời' : 'Ngữ liệu · Đa câu'}
              </span>
              {typeof question.maxPoints === 'number' && (
                <span className={ds.successChip}>{question.maxPoints.toFixed(2)} đ</span>
              )}
            </div>
            <span className="rounded-full border border-[#CBD8E6] bg-white px-2.5 py-0.5 text-xs font-bold text-[#0F2854] tabular-nums">
              Đã lưu {savedSubItemCount}/{totalTurnCount} {hasSubItems ? 'ý' : 'câu'}
            </span>
          </div>

          {hideStimulusNow ? (
            <div
              role="status"
              className="flex items-center gap-2 rounded-xl border border-dashed border-[#9EB7D2] bg-white px-3.5 py-3 text-xs font-semibold text-[#1E3A5F]"
            >
              <EyeOff className="size-4 shrink-0 text-[#1C4D8D]" aria-hidden="true" />
              Ngữ liệu bài đọc đã được ẩn khi bắt đầu trả lời theo cấu hình đề thi.
            </div>
          ) : question.content.trim() || imageUrl || question.imageDescription ? (
            <div className="space-y-2 rounded-xl border border-[#CBD8E6] bg-white p-3.5">
              {question.content.trim() && (
                <h3 className="select-none text-sm font-bold leading-relaxed whitespace-pre-line text-[#0F2854]">
                  {renderTtsFormattedPrompt(question.content)}
                </h3>
              )}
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
          ) : null}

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
                      effectivePlayingItemId !== null ||
                      isAnotherCardPlayingAudio ||
                      isConsumingAudioPlay ||
                      isAudioQuotaExhausted ||
                      isTurnLocked ||
                      isSubmitted ||
                      busy ||
                      completingScope
                    }
                    title={
                      isAnotherCardPlayingAudio
                        ? 'Đang phát âm thanh ở câu khác trong Phần — vui lòng chờ phát xong'
                        : undefined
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
                onEnded={() => {
                  setIsAudioPlaying(false)
                  notifyAudioStopped()
                }}
                onPause={() => {
                  setIsAudioPlaying(false)
                  if (!audioPlayInFlightRef.current) {
                    notifyAudioStopped()
                  }
                }}
                onAbort={() => {
                  setIsAudioPlaying(false)
                  notifyAudioStopped()
                }}
                onError={() => {
                  setIsAudioPlaying(false)
                  notifyAudioStopped()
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
