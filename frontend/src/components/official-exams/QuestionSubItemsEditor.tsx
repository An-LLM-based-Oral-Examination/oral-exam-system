import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import {
  ChevronDown,
  Headphones,
  ListChecks,
  LoaderCircle,
  Lock,
  Plus,
  RefreshCw,
  Square,
  Trash2,
  Upload,
  Volume2,
} from 'lucide-react'
import { groupRows } from '@/lib/paperPresentation'
import type { ItemGroupRule } from '@/types/mf04V3.types'
import { FieldError } from '@/components/common/formField'
import { fieldInvalidClass, fieldLabelClass } from '@/components/common/formFieldClasses'
import { isLanguageCourse } from '@/lib/courseLanguage'
import { computeSubItemScaledPoints, sanitizeSafeMediaUrl } from '@/lib/mf04V4Archetypes'
import { userMessage } from '@/lib/userMessage'
import { cn } from '@/lib/utils'
import { questionService } from '@/services/question.service'
import * as speechModule from '@/services/speech.service'

const MAX_ITEM_AUDIO_SIZE_BYTES = 25 * 1024 * 1024
const ALLOWED_ITEM_AUDIO_MIME_TYPES = new Set([
  'audio/webm',
  'audio/mpeg',
  'audio/mp3',
  'audio/wav',
  'audio/x-wav',
  'audio/wave',
  'audio/ogg',
  'audio/mp4',
  'audio/x-m4a',
  'audio/m4a',
  'audio/flac',
  'audio/x-flac',
  'video/webm',
])
const ALLOWED_ITEM_AUDIO_EXTENSIONS = ['.webm', '.mp3', '.wav', '.ogg', '.mp4', '.m4a', '.flac']
const ITEM_AUDIO_ACCEPT_ATTR = '.webm,.mp3,.wav,.ogg,.mp4,.m4a,.flac,audio/*'
const INVALID_ITEM_AUDIO_URL_MESSAGE =
  'Liên kết nghe trước âm thanh câu con không hợp lệ hoặc không an toàn.'

function isAllowedItemAudioFile(file: File): boolean {
  const mime = (file.type || '').trim().toLowerCase()
  if (mime && (ALLOWED_ITEM_AUDIO_MIME_TYPES.has(mime) || mime.startsWith('audio/'))) return true
  const lowerName = (file.name || '').trim().toLowerCase()
  return ALLOWED_ITEM_AUDIO_EXTENSIONS.some((ext) => lowerName.endsWith(ext))
}

function formatItemAudioKeyLabel(objectKey: string): string {
  const trimmed = objectKey.trim()
  const segments = trimmed.split('/')
  const tail = segments[segments.length - 1]
  return tail && tail.length <= 52 ? tail : trimmed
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

export interface ExamQuestionItemDraft {
  id?: string
  localId?: string
  orderIndex: number
  promptText: string
  expectedAnswer: string
  scoringNotes: string
  internalWeight: number
  internalWeightInput?: string
  promptTtsAudioKey?: string | null
}

export interface QuestionSubItemsEditorProps {
  groups?: ItemGroupRule[] | null
  itemAudio?: boolean
  items: ExamQuestionItemDraft[]
  minItems?: number
  maxItems?: number
  slotMaxPoints?: number | null
  readOnly?: boolean
  disabled?: boolean
  errors?: Record<string, string>
  supportsItemAudio?: boolean
  courseId?: string
  courseCode?: string | null
  academicProgramCode?: string | null
  questionId?: string | null
  onUploading?: (uploading: boolean) => void
  onChange: (nextItems: ExamQuestionItemDraft[]) => void
}

function createSubItemKey(index: number): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID()
  }
  return `sub-item-${Date.now()}-${index}`
}

function getRowIdentity(item: ExamQuestionItemDraft, index: number): string {
  return item.id ?? item.localId ?? `sub-item-row-${index}`
}

function reindexItems(items: ExamQuestionItemDraft[]): ExamQuestionItemDraft[] {
  return items.map((item, idx) => ({
    ...item,
    orderIndex: idx + 1,
  }))
}

interface RowAudioPreviewEntry {
  objectKey: string
  url: string
}

export function QuestionSubItemsEditor({
  items,
  groups,
  itemAudio = false,
  minItems = 0,
  maxItems = 20,
  slotMaxPoints = null,
  readOnly = false,
  disabled = false,
  errors = {},
  supportsItemAudio = false,
  courseId,
  courseCode,
  academicProgramCode,
  questionId = null,
  onUploading,
  onChange,
}: QuestionSubItemsEditorProps) {
  const rows = groupRows(groups)
  const showItemAudioControls = Boolean(supportsItemAudio || itemAudio)
  const effectiveMin = Math.max(0, minItems)
  const effectiveMax = Math.max(effectiveMin, Math.min(20, maxItems))
  const isInCorridor = items.length >= effectiveMin && items.length <= effectiveMax
  const hasSlotMaxPoints =
    typeof slotMaxPoints === 'number' && Number.isFinite(slotMaxPoints) && slotMaxPoints > 0

  const scaledPoints = hasSlotMaxPoints ? computeSubItemScaledPoints(items, slotMaxPoints) : []
  const totalInternalWeight = items.reduce(
    (sum, item) => sum + (Number.isFinite(item.internalWeight) && item.internalWeight > 0 ? item.internalWeight : 0),
    0,
  )
  const totalScaledPoints = scaledPoints.reduce((sum, pts) => sum + pts, 0)

  const itemsRef = useRef(items)
  const onChangeRef = useRef(onChange)
  const onUploadingRef = useRef(onUploading)
  useLayoutEffect(() => {
    itemsRef.current = items
    onChangeRef.current = onChange
    onUploadingRef.current = onUploading
  })

  const fileInputRefs = useRef<Map<string, HTMLInputElement>>(new Map())
  const activeUploadsRef = useRef<Set<string>>(new Set())
  const previewControllersRef = useRef<Map<string, AbortController>>(new Map())
  const playingTtsRowRef = useRef<string | null>(null)
  const mountedRef = useRef(true)

  const [uploadingRows, setUploadingRows] = useState<Record<string, boolean>>({})
  const [loadingPreviewRows, setLoadingPreviewRows] = useState<Record<string, boolean>>({})
  const [previewByRow, setPreviewByRow] = useState<Record<string, RowAudioPreviewEntry>>({})
  const [audioErrorByRow, setAudioErrorByRow] = useState<Record<string, string>>({})
  const [playingTtsRow, setPlayingTtsRow] = useState<string | null>(null)

  useEffect(() => {
    mountedRef.current = true
    const previewControllers = previewControllersRef.current
    const activeUploads = activeUploadsRef.current
    return () => {
      mountedRef.current = false
      for (const controller of previewControllers.values()) {
        controller.abort()
      }
      previewControllers.clear()
      if (activeUploads.size > 0) {
        activeUploads.clear()
        onUploadingRef.current?.(false)
      }
      if (playingTtsRowRef.current) {
        playingTtsRowRef.current = null
        const { stopFn } = resolveSpeechHelpers()
        stopFn?.()
      }
    }
  }, [])

  const trimmedCourseId = courseId?.trim() || ''
  const trimmedQuestionId = questionId?.trim() || ''
  const canUploadAudio =
    !readOnly &&
    !disabled &&
    Boolean(trimmedCourseId) &&
    typeof questionService.uploadQuestionAudio === 'function'
  const canFetchAudioPreview =
    Boolean(trimmedQuestionId) && typeof questionService.getQuestionAudioPreviewUrl === 'function'

  const addItem = () => {
    if (readOnly || disabled || items.length >= effectiveMax) return
    const nextItem: ExamQuestionItemDraft = {
      localId: createSubItemKey(items.length + 1),
      orderIndex: items.length + 1,
      promptText: '',
      expectedAnswer: '',
      scoringNotes: '',
      internalWeight: 1,
      internalWeightInput: '1',
      promptTtsAudioKey: null,
    }
    onChange(reindexItems([...items, nextItem]))
  }

  const removeItem = (removeIndex: number) => {
    if (readOnly || disabled || items.length <= effectiveMin) return
    const target = items[removeIndex]
    if (target) {
      const rowKey = getRowIdentity(target, removeIndex)
      previewControllersRef.current.get(rowKey)?.abort()
      previewControllersRef.current.delete(rowKey)
      if (playingTtsRowRef.current === rowKey) {
        playingTtsRowRef.current = null
        setPlayingTtsRow(null)
        const { stopFn } = resolveSpeechHelpers()
        stopFn?.()
      }
    }
    onChange(reindexItems(items.filter((_, idx) => idx !== removeIndex)))
  }

  const updateItem = (targetIndex: number, patch: Partial<ExamQuestionItemDraft>) => {
    if (readOnly || disabled) return
    onChange(
      reindexItems(
        items.map((item, idx) => (idx === targetIndex ? { ...item, ...patch } : item)),
      ),
    )
  }

  const patchItemByRowIdentity = (
    rowKey: string,
    patch: Partial<ExamQuestionItemDraft>,
  ): boolean => {
    const latest = itemsRef.current
    const targetIndex = latest.findIndex((entry, idx) => getRowIdentity(entry, idx) === rowKey)
    if (targetIndex < 0) return false
    onChangeRef.current(
      reindexItems(
        latest.map((entry, idx) => (idx === targetIndex ? { ...entry, ...patch } : entry)),
      ),
    )
    return true
  }

  const updateWeight = (targetIndex: number, rawValue: string) => {
    if (readOnly || disabled) return
    const trimmed = rawValue.trim()
    const parsed = trimmed === '' ? Number.NaN : Number(trimmed)
    updateItem(targetIndex, {
      internalWeightInput: rawValue,
      internalWeight: parsed,
    })
  }

  const handleUploadItemAudio = async (rowKey: string, file?: File) => {
    const inputEl = fileInputRefs.current.get(rowKey)
    if (!file || readOnly || disabled || activeUploadsRef.current.has(rowKey)) return
    if (!trimmedCourseId) {
      setAudioErrorByRow((current) => ({
        ...current,
        [rowKey]: 'Vui lòng chọn môn học trước khi tải âm thanh câu con.',
      }))
      if (inputEl) inputEl.value = ''
      return
    }
    if (!isAllowedItemAudioFile(file)) {
      setAudioErrorByRow((current) => ({
        ...current,
        [rowKey]:
          'Định dạng âm thanh không được hỗ trợ. Chỉ chấp nhận WebM, MP3, WAV, OGG, MP4, M4A hoặc FLAC.',
      }))
      if (inputEl) inputEl.value = ''
      return
    }
    if (file.size > MAX_ITEM_AUDIO_SIZE_BYTES) {
      setAudioErrorByRow((current) => ({
        ...current,
        [rowKey]: 'Tệp âm thanh câu con vượt quá giới hạn 25 MB. Vui lòng chọn tệp nhỏ hơn.',
      }))
      if (inputEl) inputEl.value = ''
      return
    }
    if (typeof questionService.uploadQuestionAudio !== 'function') {
      setAudioErrorByRow((current) => ({
        ...current,
        [rowKey]: 'Dịch vụ tải tệp âm thanh hiện chưa khả dụng.',
      }))
      if (inputEl) inputEl.value = ''
      return
    }

    activeUploadsRef.current.add(rowKey)
    onUploadingRef.current?.(true)
    setUploadingRows((current) => ({ ...current, [rowKey]: true }))
    setAudioErrorByRow((current) => ({ ...current, [rowKey]: '' }))
    try {
      const result = await questionService.uploadQuestionAudio(file, trimmedCourseId)
      if (!mountedRef.current) return
      const patched = patchItemByRowIdentity(rowKey, { promptTtsAudioKey: result.audioObjectKey })
      if (!patched) return
      const rawPreviewUrl = typeof result.previewUrl === 'string' ? result.previewUrl.trim() : ''
      if (rawPreviewUrl) {
        const safePreviewUrl = sanitizeSafeMediaUrl(rawPreviewUrl, { allowBlob: false })
        if (safePreviewUrl) {
          setPreviewByRow((current) => ({
            ...current,
            [rowKey]: { objectKey: result.audioObjectKey, url: safePreviewUrl },
          }))
        } else {
          setAudioErrorByRow((current) => ({
            ...current,
            [rowKey]: INVALID_ITEM_AUDIO_URL_MESSAGE,
          }))
        }
      } else {
        setPreviewByRow((current) => {
          if (!(rowKey in current)) return current
          const next = { ...current }
          delete next[rowKey]
          return next
        })
      }
    } catch (uploadError) {
      if (!mountedRef.current) return
      setAudioErrorByRow((current) => ({
        ...current,
        [rowKey]: userMessage(
          uploadError,
          'Không thể tải tệp âm thanh câu con lên hệ thống. Vui lòng thử lại.',
        ),
      }))
    } finally {
      activeUploadsRef.current.delete(rowKey)
      if (activeUploadsRef.current.size === 0) {
        onUploadingRef.current?.(false)
      }
      if (mountedRef.current) {
        setUploadingRows((current) => {
          const next = { ...current }
          delete next[rowKey]
          return next
        })
      }
      if (inputEl) inputEl.value = ''
    }
  }

  const handleLoadItemPreview = async (rowKey: string, itemId: string, audioKey: string) => {
    if (!trimmedQuestionId || !itemId || !audioKey || !canFetchAudioPreview || disabled) return
    previewControllersRef.current.get(rowKey)?.abort()
    const controller = new AbortController()
    previewControllersRef.current.set(rowKey, controller)
    setLoadingPreviewRows((current) => ({ ...current, [rowKey]: true }))
    setAudioErrorByRow((current) => ({ ...current, [rowKey]: '' }))
    try {
      const result = await questionService.getQuestionAudioPreviewUrl(
        trimmedQuestionId,
        itemId,
        controller.signal,
      )
      if (controller.signal.aborted || !mountedRef.current) return
      const safeUrl = sanitizeSafeMediaUrl(result.downloadUrl, { allowBlob: false })
      if (!safeUrl) {
        setAudioErrorByRow((current) => ({
          ...current,
          [rowKey]: INVALID_ITEM_AUDIO_URL_MESSAGE,
        }))
        return
      }
      setPreviewByRow((current) => ({
        ...current,
        [rowKey]: { objectKey: audioKey, url: safeUrl },
      }))
    } catch (previewError) {
      if (controller.signal.aborted || !mountedRef.current) return
      setAudioErrorByRow((current) => ({
        ...current,
        [rowKey]: userMessage(
          previewError,
          'Không lấy được liên kết nghe trước cho câu con. Vui lòng thử lại.',
        ),
      }))
    } finally {
      if (previewControllersRef.current.get(rowKey) === controller) {
        previewControllersRef.current.delete(rowKey)
      }
      if (!controller.signal.aborted && mountedRef.current) {
        setLoadingPreviewRows((current) => ({ ...current, [rowKey]: false }))
      }
    }
  }

  const handleRemoveItemAudio = (rowKey: string, idx: number) => {
    if (readOnly || disabled || uploadingRows[rowKey]) return
    previewControllersRef.current.get(rowKey)?.abort()
    previewControllersRef.current.delete(rowKey)
    setPreviewByRow((current) => {
      const next = { ...current }
      delete next[rowKey]
      return next
    })
    setAudioErrorByRow((current) => ({ ...current, [rowKey]: '' }))
    const inputEl = fileInputRefs.current.get(rowKey)
    if (inputEl) inputEl.value = ''
    updateItem(idx, { promptTtsAudioKey: null })
  }

  const handlePreviewItemTts = async (rowKey: string, promptText: string) => {
    const { speakFn, stopFn, isCancelledFn } = resolveSpeechHelpers()
    if (playingTtsRowRef.current === rowKey) {
      playingTtsRowRef.current = null
      setPlayingTtsRow(null)
      stopFn?.()
      return
    }
    const text = promptText.trim()
    if (!text) return
    if (typeof speakFn !== 'function') {
      setAudioErrorByRow((current) => ({
        ...current,
        [rowKey]: 'Dịch vụ nghe thử TTS hiện chưa khả dụng.',
      }))
      return
    }
    playingTtsRowRef.current = rowKey
    setPlayingTtsRow(rowKey)
    setAudioErrorByRow((current) => ({ ...current, [rowKey]: '' }))
    const trimmedCourseCode = courseCode?.trim() || ''
    const trimmedProgramCode = academicProgramCode?.trim() || ''
    const hasCourseContext = Boolean(trimmedCourseCode || trimmedProgramCode)
    const speakOptions = hasCourseContext
      ? {
          ...(trimmedCourseCode ? { courseCode: trimmedCourseCode } : {}),
          ...(trimmedProgramCode ? { academicProgramCode: trimmedProgramCode } : {}),
          ...(isLanguageCourse(trimmedCourseCode, trimmedProgramCode)
            ? { stylePrompt: 'ent_natural_stress', preferExpressive: true }
            : {}),
        }
      : undefined
    try {
      if (speakOptions) {
        await speakFn(text, speakOptions)
      } else {
        await speakFn(text)
      }
    } catch (ttsError) {
      const isCancelled = isCancelledFn?.(ttsError) ?? false
      if (!isCancelled && mountedRef.current && playingTtsRowRef.current === rowKey) {
        setAudioErrorByRow((current) => ({
          ...current,
          [rowKey]: userMessage(ttsError, 'Không thể phát thử giọng đọc TTS. Vui lòng thử lại.'),
        }))
      }
    } finally {
      if (playingTtsRowRef.current === rowKey) {
        playingTtsRowRef.current = null
        if (mountedRef.current) setPlayingTtsRow(null)
      }
    }
  }

  return (
    <div className="space-y-[10px] rounded-xl border border-[#9EB7D2] bg-[#F8FBFE] p-[12px]">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <ListChecks className="size-4 shrink-0 text-[#1C4D8D]" aria-hidden="true" />
          <h4 className="text-xs font-bold tracking-[0.06em] text-[#0F2854] uppercase">
            Câu hỏi con
          </h4>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {effectiveMax > 0 && (
            <span
              className={cn(
                'inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-bold tabular-nums',
                isInCorridor
                  ? 'border-[#a9dfc7] bg-[#eaf8f1] text-[#14765e]'
                  : 'border-[#efbdc6] bg-[#fff0f1] text-[#b8344b]',
              )}
            >
              {effectiveMin === effectiveMax ? effectiveMax : `${effectiveMin}–${effectiveMax}`} câu
            </span>
          )}
          {readOnly ? (
            <span className="inline-flex items-center gap-1 rounded-full border border-[#CBD8E6] bg-white px-2.5 py-0.5 text-[11px] font-bold text-[#1E3A5F]">
              <Lock className="size-3" aria-hidden="true" />
              Chỉ đọc
            </span>
          ) : (
            <button
              type="button"
              disabled={disabled || items.length >= effectiveMax}
              onClick={addItem}
              className="inline-flex min-h-8 items-center gap-1 rounded-xl border border-[#4988C4] bg-white px-2.5 text-xs font-bold text-[#1C4D8D] transition duration-200 enabled:hover:-translate-y-0.5 enabled:hover:border-[#1C4D8D] enabled:hover:bg-[#E7F3FB] enabled:hover:shadow-[0_4px_10px_rgba(15,40,84,0.12)] focus-visible:outline-2 focus-visible:outline-[#1C4D8D] disabled:cursor-not-allowed disabled:opacity-45 motion-reduce:transform-none"
            >
              <Plus className="size-3.5" aria-hidden="true" />
              Thêm câu con ({items.length}/{effectiveMax})
            </button>
          )}
        </div>
      </div>

      {!readOnly && items.length < effectiveMin && (
        <p
          className="rounded-lg border border-[#eed39a] bg-[#fff4df] px-3 py-2 text-xs font-semibold text-[#855209]"
          role="status"
        >
          Cần thêm {effectiveMin - items.length} câu con.
        </p>
      )}

      {items.length === 0 && (readOnly || effectiveMin === 0) && (
        <p className="text-xs text-[#1E3A5F]">Chưa có câu con.</p>
      )}
      {items.length > 0 && (
        <div className="space-y-[10px]">
          {items.map((item, idx) => {
            const rowKey = getRowIdentity(item, idx)
            const promptErr = errors[`item-${idx}-prompt`]
            const expectedErr = errors[`item-${idx}-expected`]
            const notesErr = errors[`item-${idx}-notes`]
            const weightErr = errors[`item-${idx}-weight`]
            const weightDisplay =
              item.internalWeightInput !== undefined
                ? item.internalWeightInput
                : Number.isFinite(item.internalWeight)
                  ? String(item.internalWeight)
                  : ''
            const scaled = scaledPoints[idx]
            const itemAudioKey = item.promptTtsAudioKey?.trim() || null
            const cachedPreview =
              itemAudioKey && previewByRow[rowKey]?.objectKey === itemAudioKey
                ? previewByRow[rowKey].url
                : null
            const isRowUploading = Boolean(uploadingRows[rowKey])
            const isRowLoadingPreview = Boolean(loadingPreviewRows[rowKey])
            const isRowPlayingTts = playingTtsRow === rowKey
            const rowAudioError = audioErrorByRow[rowKey] ?? ''

            return (
              <div
                key={rowKey}
                className="relative rounded-xl border border-[#CBD8E6] bg-white px-2.5 py-2"
              >
                {!readOnly && (
                  <button
                    type="button"
                    disabled={disabled || items.length <= effectiveMin}
                    aria-label={`Xóa câu con ${idx + 1}`}
                    onClick={() => removeItem(idx)}
                    className="absolute top-2 right-2.5 inline-flex size-7 items-center justify-center rounded-lg border border-rose-500 bg-red-50 text-red-700 transition enabled:hover:bg-red-100 disabled:cursor-not-allowed disabled:opacity-35"
                  >
                    <Trash2 className="size-3.5" aria-hidden="true" />
                  </button>
                )}
                <details
                  className="group"
                  open={
                    promptErr || expectedErr || notesErr || weightErr || Boolean(rowAudioError)
                      ? true
                      : undefined
                  }
                >
                  <summary
                    className={cn(
                      'flex min-h-7 cursor-pointer list-none flex-wrap items-center gap-2 [&::-webkit-details-marker]:hidden',
                      !readOnly && 'mr-9',
                    )}
                  >
                    <ChevronDown
                      className="size-4 shrink-0 text-[#1C4D8D] group-open:rotate-180"
                      aria-hidden="true"
                    />
                    <span className="text-sm font-bold text-[#0F2854]">
                      {rows[idx] ? `${rows[idx].label} · ` : ''}Câu con {idx + 1}
                    </span>
                    {item.promptText.trim() && (
                      <span className="max-w-[260px] truncate text-xs font-normal text-[#486281]">
                        — {item.promptText.trim()}
                      </span>
                    )}
                    {hasSlotMaxPoints && typeof scaled === 'number' && (
                      <span className="inline-flex items-center rounded-full border border-[#83ABD1] bg-[#DCECF8] px-2 py-0.5 text-xs font-bold text-[#174678] tabular-nums">
                        → {scaled.toFixed(2)} đ
                      </span>
                    )}
                    {showItemAudioControls && itemAudioKey && (
                      <span className="inline-flex items-center gap-1 rounded-full border border-[#b7e4cf] bg-[#eaf8f1] px-2 py-0.5 text-[11px] font-bold text-[#14765e]">
                        <Headphones className="size-3" aria-hidden="true" />
                        Audio R2
                      </span>
                    )}
                  </summary>
                  <div className="mt-1 space-y-1">
                    <div className="grid min-w-0 gap-x-2 gap-y-1.5 lg:grid-cols-2">
                      <label className="block min-w-0">
                        <span className={fieldLabelClass(Boolean(promptErr))}>
                          Nội dung <span className="text-[#c2415b]">*</span>
                        </span>
                        <textarea
                          rows={2}
                          value={item.promptText}
                          readOnly={readOnly}
                          disabled={disabled || readOnly}
                          aria-label={`Câu hỏi con #${idx + 1}`}
                          aria-invalid={Boolean(promptErr)}
                          placeholder="Nhập nội dung câu con"
                          onChange={(event) => updateItem(idx, { promptText: event.target.value })}
                          className={cn(
                            'mt-1 block w-full resize-y rounded-xl border border-[#4988C4] bg-white px-3 py-2 text-xs leading-relaxed text-[#0F2854] outline-none focus:ring-2 focus:ring-[#4988C4]/30 disabled:bg-[#F4F8FC] disabled:text-[#1E3A5F]',
                            promptErr && fieldInvalidClass,
                          )}
                        />
                        <FieldError message={promptErr} />
                      </label>

                      <label className="block min-w-0">
                        <span className={fieldLabelClass(Boolean(expectedErr))}>
                          Đáp án chuẩn <span className="text-[#c2415b]">*</span>
                        </span>
                        <textarea
                          rows={2}
                          value={item.expectedAnswer}
                          readOnly={readOnly}
                          disabled={disabled || readOnly}
                          aria-label={`Đáp án chuẩn câu con #${idx + 1}`}
                          aria-invalid={Boolean(expectedErr)}
                          placeholder="Nhập đáp án hoặc các ý bắt buộc"
                          onChange={(event) =>
                            updateItem(idx, { expectedAnswer: event.target.value })
                          }
                          className={cn(
                            'mt-1 block w-full resize-y rounded-xl border border-[#4988C4] bg-white px-3 py-2 text-xs leading-relaxed text-[#0F2854] outline-none focus:ring-2 focus:ring-[#4988C4]/30 disabled:bg-[#F4F8FC] disabled:text-[#1E3A5F]',
                            expectedErr && fieldInvalidClass,
                          )}
                        />
                        <FieldError message={expectedErr} />
                      </label>
                    </div>
                    <div className="grid min-w-0 gap-x-2 gap-y-1.5 sm:grid-cols-[minmax(0,1fr)_minmax(0,7rem)]">
                      <label className="block min-w-0">
                        <span className={fieldLabelClass(Boolean(notesErr))}>
                          Ghi chú chấm điểm
                        </span>
                        <input
                          type="text"
                          value={item.scoringNotes}
                          readOnly={readOnly}
                          disabled={disabled || readOnly}
                          maxLength={500}
                          aria-label={`Tiêu chí câu con #${idx + 1}`}
                          aria-invalid={Boolean(notesErr)}
                          placeholder="Ví dụ: Nêu đúng nguyên nhân được 50%, có ví dụ đủ 100%"
                          onChange={(event) =>
                            updateItem(idx, { scoringNotes: event.target.value })
                          }
                          className={cn(
                            'mt-1 min-h-9 w-full rounded-xl border border-[#4988C4] bg-white px-3 text-xs text-[#0F2854] outline-none focus:ring-2 focus:ring-[#4988C4]/30 disabled:bg-[#F4F8FC] disabled:text-[#1E3A5F]',
                            notesErr && fieldInvalidClass,
                          )}
                        />
                        <FieldError message={notesErr} />
                      </label>

                      <label className="block min-w-0">
                        <span className={fieldLabelClass(Boolean(weightErr))}>
                          Trọng số <span className="text-[#c2415b]">*</span>
                        </span>
                        <input
                          type="number"
                          min="0.01"
                          step="0.01"
                          value={weightDisplay}
                          readOnly={readOnly || Boolean(rows[idx])}
                          disabled={disabled || readOnly}
                          aria-label={`Trọng số câu con #${idx + 1}`}
                          aria-invalid={Boolean(weightErr)}
                          onChange={(event) => updateWeight(idx, event.target.value)}
                          className={cn(
                            'mt-1 min-h-9 w-full rounded-xl border border-[#4988C4] bg-white px-2 text-center font-mono text-xs font-black text-[#0F2854] outline-none focus:ring-2 focus:ring-[#4988C4]/30 disabled:bg-[#F4F8FC] disabled:text-[#1E3A5F]',
                            weightErr && fieldInvalidClass,
                          )}
                        />
                        <FieldError message={weightErr} />
                      </label>
                    </div>

                    {showItemAudioControls && (
                      <div className="mt-2 space-y-1.5 rounded-lg border border-[#DCE8F2] bg-[#F8FBFE] p-2.5">
                        {!readOnly && (
                          <input
                            ref={(el) => {
                              if (el) fileInputRefs.current.set(rowKey, el)
                              else fileInputRefs.current.delete(rowKey)
                            }}
                            type="file"
                            accept={ITEM_AUDIO_ACCEPT_ATTR}
                            disabled={!canUploadAudio || isRowUploading}
                            className="hidden"
                            aria-label={`Tải âm thanh câu con #${idx + 1}`}
                            onChange={(event) =>
                              void handleUploadItemAudio(rowKey, event.target.files?.[0])
                            }
                          />
                        )}
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                            <Headphones
                              className="size-3.5 shrink-0 text-[#1C4D8D]"
                              aria-hidden="true"
                            />
                            <span className="text-[11px] font-bold text-[#0F2854]">
                              Âm thanh câu con (R2 Private)
                              {itemAudio && <span className="ml-0.5 text-[#c2415b]">*</span>}
                            </span>
                            {itemAudioKey && (
                              <span
                                className="inline-flex max-w-48 items-center gap-1 truncate rounded-md border border-[#CBD8E6] bg-white px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[#1C4D8D]"
                                title={`Khóa R2: ${itemAudioKey}`}
                              >
                                <Lock className="size-2.5 shrink-0 text-[#14765e]" aria-hidden="true" />
                                <span className="truncate">
                                  {formatItemAudioKeyLabel(itemAudioKey)}
                                </span>
                              </span>
                            )}
                          </div>

                          <div className="flex flex-wrap items-center gap-1.5">
                            {!readOnly && (
                              <button
                                type="button"
                                disabled={!canUploadAudio || isRowUploading}
                                onClick={() => fileInputRefs.current.get(rowKey)?.click()}
                                className="inline-flex min-h-7 items-center gap-1 rounded-lg border border-[#4988C4] bg-white px-2 text-[11px] font-bold text-[#1C4D8D] transition enabled:hover:border-[#1C4D8D] enabled:hover:bg-[#E7F3FB] disabled:cursor-not-allowed disabled:opacity-45"
                              >
                                {isRowUploading ? (
                                  <LoaderCircle
                                    className="size-3 animate-spin motion-reduce:animate-none"
                                    aria-hidden="true"
                                  />
                                ) : (
                                  <Upload className="size-3" aria-hidden="true" />
                                )}
                                {isRowUploading
                                  ? 'Đang tải…'
                                  : itemAudioKey
                                    ? 'Đổi audio R2'
                                    : 'Tải audio R2'}
                              </button>
                            )}

                            {itemAudioKey &&
                              !cachedPreview &&
                              canFetchAudioPreview &&
                              Boolean(item.id) && (
                                <button
                                  type="button"
                                  disabled={disabled || isRowLoadingPreview || isRowUploading}
                                  onClick={() =>
                                    void handleLoadItemPreview(rowKey, item.id!, itemAudioKey)
                                  }
                                  className="inline-flex min-h-7 items-center gap-1 rounded-lg border border-[#4988C4] bg-[#F4FBFD] px-2 text-[11px] font-bold text-[#1C4D8D] transition enabled:hover:bg-[#E7F3FB] disabled:opacity-45"
                                >
                                  {isRowLoadingPreview ? (
                                    <LoaderCircle
                                      className="size-3 animate-spin motion-reduce:animate-none"
                                      aria-hidden="true"
                                    />
                                  ) : (
                                    <Volume2 className="size-3" aria-hidden="true" />
                                  )}
                                  Nghe trước (R2)
                                </button>
                              )}

                            {itemAudioKey &&
                              cachedPreview &&
                              canFetchAudioPreview &&
                              Boolean(item.id) && (
                                <button
                                  type="button"
                                  disabled={disabled || isRowLoadingPreview || isRowUploading}
                                  onClick={() =>
                                    void handleLoadItemPreview(rowKey, item.id!, itemAudioKey)
                                  }
                                  className="inline-flex min-h-7 items-center gap-1 rounded-lg border border-[#CBD8E6] bg-white px-2 text-[11px] font-bold text-[#1E3A5F] transition enabled:hover:border-[#1C4D8D] disabled:opacity-45"
                                >
                                  <RefreshCw
                                    className={cn(
                                      'size-3',
                                      isRowLoadingPreview &&
                                        'animate-spin motion-reduce:animate-none',
                                    )}
                                    aria-hidden="true"
                                  />
                                  Làm mới
                                </button>
                              )}

                            {!readOnly && itemAudioKey && (
                              <button
                                type="button"
                                disabled={disabled || isRowUploading}
                                aria-label={`Xóa âm thanh câu con #${idx + 1}`}
                                onClick={() => handleRemoveItemAudio(rowKey, idx)}
                                className="inline-flex min-h-7 items-center gap-1 rounded-lg border border-rose-400 bg-rose-50 px-2 text-[11px] font-bold text-rose-700 transition enabled:hover:bg-rose-100 disabled:opacity-45"
                              >
                                <Trash2 className="size-3" aria-hidden="true" />
                                Xóa audio
                              </button>
                            )}

                            <button
                              type="button"
                              disabled={
                                !isRowPlayingTts && (!item.promptText.trim() || disabled)
                              }
                              title="Phát thử giọng đọc trực tiếp trên trình duyệt — không lưu tệp lên R2"
                              onClick={() => void handlePreviewItemTts(rowKey, item.promptText)}
                              className="inline-flex min-h-7 items-center gap-1 rounded-lg border border-[#9EB7D2] bg-white px-2 text-[11px] font-bold text-[#1E3A5F] transition enabled:hover:border-[#1C4D8D] enabled:hover:bg-[#E7F3FB] disabled:cursor-not-allowed disabled:opacity-45"
                            >
                              {isRowPlayingTts ? (
                                <Square className="size-3 fill-current" aria-hidden="true" />
                              ) : (
                                <Volume2 className="size-3" aria-hidden="true" />
                              )}
                              {isRowPlayingTts ? 'Dừng TTS' : 'Nghe thử TTS'}
                            </button>
                          </div>
                        </div>

                        <p className="text-[11px] text-[#4A6788]">
                          Tải tệp MP3/WAV/M4A/WebM (≤ 25 MB) lên R2 Private cho từng câu con; nút{' '}
                          <strong>Nghe thử TTS</strong> chỉ phát trực tiếp trên trình duyệt (không
                          lưu R2).
                        </p>

                        {cachedPreview && (
                          <audio
                            controls
                            preload="metadata"
                            src={cachedPreview}
                            aria-label={`Trình phát âm thanh câu con #${idx + 1}`}
                            className="h-8 w-full max-w-md"
                          />
                        )}

                        {!readOnly && !trimmedCourseId && !rowAudioError && (
                          <p className="text-[11px] font-medium text-[#855209]">
                            Chọn môn học để bật tải tệp âm thanh R2 cho câu con.
                          </p>
                        )}

                        {rowAudioError && (
                          <p
                            role="alert"
                            className="rounded-md border border-[#f3bdc9] bg-[#fff1f3] px-2.5 py-1 text-[11px] font-semibold text-[#9f1239]"
                          >
                            {rowAudioError}
                          </p>
                        )}
                      </div>
                    )}
                  </div>
                </details>
              </div>
            )
          })}
        </div>
      )}

      {items.length > 0 && (
        <dl className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 rounded-lg border border-[#CBD8E6] bg-[#EFF6FB] px-3 py-1.5 text-xs text-[#1E3A5F] tabular-nums">
          {hasSlotMaxPoints ? (
            <div className="flex items-baseline gap-1.5">
              <dt>Điểm quy đổi</dt>
              <dd className="text-sm font-bold text-[#14765e]">
                {totalScaledPoints.toFixed(2)} / {slotMaxPoints.toFixed(2)} đ
              </dd>
            </div>
          ) : (
            <div className="flex items-baseline gap-1.5">
              <dt>Tổng trọng số</dt>
              <dd className="text-sm font-bold text-[#0F2854]">{totalInternalWeight.toFixed(2)}</dd>
            </div>
          )}
        </dl>
      )}

      <FieldError message={errors.items} />
    </div>
  )
}
