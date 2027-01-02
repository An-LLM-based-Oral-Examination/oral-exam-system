import { useEffect, useRef, useState } from 'react'
import { LoaderCircle, Lock, Trash2, Upload, Volume2 } from 'lucide-react'
import { RefreshButton } from '@/components/common/RefreshButton'
import { FieldError } from '@/components/common/formField'
import { RequiredMark } from '@/components/common/RequiredMark'
import { fieldInvalidClass, fieldLabelClass } from '@/components/common/formFieldClasses'
import { ds } from '@/design/system'
import { sanitizeSafeMediaUrl } from '@/lib/mf04V4Archetypes'
import { cn } from '@/lib/utils'
import { userMessage } from '@/lib/userMessage'
import { questionService } from '@/services/question.service'

const INVALID_PREVIEW_URL_MESSAGE =
  'Liên kết nghe thử âm thanh không hợp lệ hoặc không an toàn.'

const MAX_AUDIO_SIZE_BYTES = 25 * 1024 * 1024
const ALLOWED_AUDIO_MIME_TYPES = new Set([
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
const ALLOWED_AUDIO_EXTENSIONS = ['.webm', '.mp3', '.wav', '.ogg', '.mp4', '.m4a', '.flac']
const AUDIO_ACCEPT_ATTR =
  '.webm,.mp3,.wav,.ogg,.mp4,.m4a,.flac,audio/webm,audio/mpeg,audio/wav,audio/ogg,audio/mp4,audio/flac'

function isAllowedAudioFile(file: File): boolean {
  const mime = (file.type || '').trim().toLowerCase()
  if (mime && ALLOWED_AUDIO_MIME_TYPES.has(mime)) return true
  const lowerName = (file.name || '').trim().toLowerCase()
  return ALLOWED_AUDIO_EXTENSIONS.some((ext) => lowerName.endsWith(ext))
}

function formatAudioKeyLabel(objectKey: string): string {
  const trimmed = objectKey.trim()
  const segments = trimmed.split('/')
  const tail = segments[segments.length - 1]
  return tail && tail.length <= 64 ? tail : trimmed
}

export interface QuestionAudioStimulusFieldProps {
  courseId?: string
  questionId?: string
  itemId?: string
  audioObjectKey: string | null
  initialPreviewUrl?: string | null
  required?: boolean
  maxAudioPlays?: number | null
  compact?: boolean
  previewLabel?: string
  readOnly?: boolean
  disabled?: boolean
  error?: string
  onChange?: (next: { audioObjectKey: string | null; previewUrl?: string | null }) => void
  onUploading?: (uploading: boolean) => void
}

export function QuestionAudioStimulusField({
  courseId,
  questionId,
  itemId,
  audioObjectKey,
  initialPreviewUrl = null,
  required = false,
  maxAudioPlays = null,
  compact = false,
  previewLabel = 'Nghe âm thanh',
  readOnly = false,
  disabled = false,
  error,
  onChange,
  onUploading,
}: QuestionAudioStimulusFieldProps) {
  const fileInputRef = useRef<HTMLInputElement>(null)
  const uploadingRef = useRef(false)
  const previewAbortRef = useRef<AbortController | null>(null)
  const [isUploading, setIsUploading] = useState(false)
  const [isLoadingPreview, setIsLoadingPreview] = useState(false)
  const [localError, setLocalError] = useState('')
  const [previewState, setPreviewState] = useState<{
    objectKey: string | null
    url: string | null
    expiresAt: string | null
  }>({ objectKey: null, url: null, expiresAt: null })

  useEffect(() => {
    return () => {
      previewAbortRef.current?.abort()
    }
  }, [])

  const previewById = compact && readOnly && Boolean(questionId)
  const rawPreviewUrl =
    (audioObjectKey || previewById) && previewState.objectKey === audioObjectKey && previewState.url
      ? previewState.url
      : audioObjectKey && initialPreviewUrl
        ? initialPreviewUrl
        : null
  const effectivePreviewUrl = rawPreviewUrl
    ? sanitizeSafeMediaUrl(rawPreviewUrl, { allowBlob: false })
    : null
  const hasUnsafePreviewUrl = Boolean(rawPreviewUrl && !effectivePreviewUrl)

  const hasValidCourseId = Boolean(courseId?.trim())
  const uploadDisabled = disabled || isUploading || !hasValidCourseId
  const canFetchPreview =
    Boolean((audioObjectKey || previewById) && questionId) &&
    typeof questionService.getQuestionAudioPreviewUrl === 'function'

  const handleUpload = async (file?: File) => {
    if (!file || readOnly || disabled || uploadingRef.current) return
    if (!hasValidCourseId) {
      setLocalError('Vui lòng chọn môn học trước khi tải tệp âm thanh.')
      if (fileInputRef.current) fileInputRef.current.value = ''
      return
    }
    if (!isAllowedAudioFile(file)) {
      setLocalError(
        'Định dạng âm thanh không được hỗ trợ. Chỉ chấp nhận WebM, MP3, WAV, OGG, MP4, M4A hoặc FLAC.',
      )
      if (fileInputRef.current) fileInputRef.current.value = ''
      return
    }
    if (file.size > MAX_AUDIO_SIZE_BYTES) {
      setLocalError('Tệp âm thanh vượt quá giới hạn 25 MB. Vui lòng chọn tệp nhỏ hơn.')
      if (fileInputRef.current) fileInputRef.current.value = ''
      return
    }
    if (typeof questionService.uploadQuestionAudio !== 'function') {
      setLocalError('Dịch vụ tải tệp âm thanh hiện chưa khả dụng.')
      if (fileInputRef.current) fileInputRef.current.value = ''
      return
    }

    uploadingRef.current = true
    setIsUploading(true)
    onUploading?.(true)
    setLocalError('')
    try {
      const result = await questionService.uploadQuestionAudio(file, courseId)
      const safePreviewUrl = sanitizeSafeMediaUrl(result.previewUrl, { allowBlob: false })
      setPreviewState({
        objectKey: result.audioObjectKey,
        url: safePreviewUrl,
        expiresAt: safePreviewUrl ? result.expiresAt || null : null,
      })
      if (!safePreviewUrl) {
        setLocalError(INVALID_PREVIEW_URL_MESSAGE)
      }
      onChange?.({
        audioObjectKey: result.audioObjectKey,
        previewUrl: safePreviewUrl,
      })
    } catch (uploadError) {
      setLocalError(
        userMessage(uploadError, 'Không thể tải tệp âm thanh câu hỏi lên hệ thống. Vui lòng thử lại.'),
      )
    } finally {
      uploadingRef.current = false
      setIsUploading(false)
      onUploading?.(false)
      if (fileInputRef.current) fileInputRef.current.value = ''
    }
  }

  const handleLoadPreview = async () => {
    if (!questionId || !canFetchPreview || disabled || isLoadingPreview || isUploading) {
      return
    }
    previewAbortRef.current?.abort()
    const controller = new AbortController()
    previewAbortRef.current = controller
    setIsLoadingPreview(true)
    setLocalError('')
    try {
      const result = await questionService.getQuestionAudioPreviewUrl(
        questionId,
        itemId ?? null,
        controller.signal,
      )
      if (controller.signal.aborted) return
      const safeDownloadUrl = sanitizeSafeMediaUrl(result.downloadUrl, { allowBlob: false })
      if (!safeDownloadUrl) {
        setPreviewState({ objectKey: audioObjectKey, url: null, expiresAt: null })
        setLocalError(INVALID_PREVIEW_URL_MESSAGE)
        return
      }
      setPreviewState({
        objectKey: audioObjectKey,
        url: safeDownloadUrl,
        expiresAt: result.expiresAt || null,
      })
    } catch (previewError) {
      if (controller.signal.aborted) return
      setLocalError(
        userMessage(
          previewError,
          'Không lấy được liên kết nghe thử tạm thời cho tệp âm thanh. Vui lòng thử lại.',
        ),
      )
    } finally {
      if (!controller.signal.aborted) {
        setIsLoadingPreview(false)
      }
    }
  }

  const handleRemove = () => {
    if (readOnly || disabled || isUploading) return
    setLocalError('')
    setPreviewState({ objectKey: null, url: null, expiresAt: null })
    if (fileInputRef.current) fileInputRef.current.value = ''
    onChange?.({ audioObjectKey: null, previewUrl: null })
  }

  const displayError =
    localError || (hasUnsafePreviewUrl ? INVALID_PREVIEW_URL_MESSAGE : '') || error

  if (compact && readOnly) {
    return (
      <div className="mt-2 flex flex-wrap items-center gap-2">
        {effectivePreviewUrl && (
          <audio controls preload="metadata" src={effectivePreviewUrl}
            onError={() => setLocalError('Không tải được âm thanh.')}
            aria-label="Âm thanh câu hỏi" className="h-9 min-w-0 flex-1 basis-48" />
        )}
        {canFetchPreview ? (
          <button type="button" className={cn(ds.outlineButton, ds.listRowAction)}
            disabled={isLoadingPreview || disabled} onClick={() => void handleLoadPreview()}>
            <Volume2 className="size-3.5" aria-hidden="true" />
            {isLoadingPreview ? 'Đang tải…' : effectivePreviewUrl || displayError ? 'Tải lại' : previewLabel}
          </button>
        ) : !effectivePreviewUrl && <span className="text-sm">Chưa có âm thanh để nghe.</span>}
        <FieldError message={displayError} />
      </div>
    )
  }

  return (
    <div
      className={cn(
        'space-y-[10px] rounded-xl border border-[#9EB7D2] bg-[#F8FBFE] p-3.5',
        displayError && fieldInvalidClass,
      )}
    >
      <div className="flex min-h-7 flex-wrap items-center justify-between gap-2 border-b border-[#DCE8F2] pb-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <Volume2 className="size-4 shrink-0 text-[#1C4D8D]" aria-hidden="true" />
          <span className={fieldLabelClass(Boolean(displayError))}>
            Tệp âm thanh{required && <RequiredMark />}
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {typeof maxAudioPlays === 'number' && maxAudioPlays > 0 ? (
            <span className="inline-flex items-center rounded-full border border-[#9EB7D2] bg-[#E7F3FB] px-2 py-0.5 text-[11px] font-bold text-[#1C4D8D]">
              Bắt buộc · Tối đa {maxAudioPlays} lượt nghe
            </span>
          ) : (
            !readOnly && <span className={ds.mutedChip}>{required ? 'Bắt buộc' : 'Tùy chọn'}</span>
          )}
          {readOnly && (
            <span className="inline-flex items-center gap-1 rounded-full border border-[#CBD8E6] bg-white px-2 py-0.5 text-[11px] font-bold text-[#1E3A5F]">
              <Lock className="size-3" aria-hidden="true" />
              Chỉ nghe thử
            </span>
          )}
        </div>
      </div>

      {!readOnly && (
        <input
          ref={fileInputRef}
          type="file"
          accept={AUDIO_ACCEPT_ATTR}
          disabled={uploadDisabled}
          className="hidden"
          aria-label="Chọn tệp âm thanh bài nghe"
          onChange={(event) => void handleUpload(event.target.files?.[0])}
        />
      )}

      {audioObjectKey ? (
        <div className="space-y-[10px] rounded-xl border border-[#CBD8E6] bg-white p-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span
              className="inline-flex min-w-0 items-center gap-1.5 font-mono text-[11px] font-semibold text-[#1C4D8D]"
              title={`Khóa R2 riêng tư: ${audioObjectKey}`}
            >
              <Lock className="size-3.5 shrink-0 text-[#14765e]" aria-hidden="true" />
              <span className="truncate">{formatAudioKeyLabel(audioObjectKey)}</span>
            </span>
            <div className="flex flex-wrap items-center gap-1.5">
              {canFetchPreview && (effectivePreviewUrl ? (
                <RefreshButton
                  label="Làm mới liên kết"
                  busy={isLoadingPreview}
                  disabled={disabled || isUploading}
                  onClick={() => void handleLoadPreview()}
                  className="size-8"
                />
              ) : (
                <button
                  type="button"
                  disabled={disabled || isLoadingPreview || isUploading}
                  onClick={() => void handleLoadPreview()}
                  className="inline-flex min-h-8 items-center gap-1 rounded-lg border border-[#4988C4] bg-[#F4FBFD] px-2.5 text-xs font-bold text-[#1C4D8D] transition enabled:hover:bg-[#E7F3FB] disabled:opacity-45"
                >
                  {isLoadingPreview ? (
                    <LoaderCircle className="size-3.5 animate-spin" aria-hidden="true" />
                  ) : (
                    <Volume2 className="size-3.5" aria-hidden="true" />
                  )}
                  Nghe thử âm thanh
                </button>
              ))}
              {!readOnly && (
                <>
                  <button
                    type="button"
                    disabled={uploadDisabled}
                    onClick={() => fileInputRef.current?.click()}
                    className={cn(ds.outlineButton, 'h-8 rounded-lg px-2.5 text-xs')}
                  >
                    {isUploading ? (
                      <LoaderCircle className="size-3.5 animate-spin" aria-hidden="true" />
                    ) : (
                      <Upload className="size-3.5" aria-hidden="true" />
                    )}
                    {isUploading ? 'Đang tải…' : 'Thay tệp nghe'}
                  </button>
                  <button
                    type="button"
                    disabled={disabled || isUploading}
                    onClick={handleRemove}
                    aria-label="Xóa tệp âm thanh bài nghe"
                    className={cn(ds.dangerOutlineButton, 'h-8 rounded-lg px-2.5 text-xs')}
                  >
                    <Trash2 className="size-3.5" aria-hidden="true" />
                    Xóa
                  </button>
                </>
              )}
            </div>
          </div>

          {effectivePreviewUrl ? (
            <div className="space-y-1">
              <audio
                controls
                preload="metadata"
                src={effectivePreviewUrl}
                aria-label="Trình phát nghe thử âm thanh câu hỏi"
                className="h-9 w-full"
              />
              <p className="text-[11px] text-[#1E3A5F]">
                Liên kết nghe thử có hiệu lực trong 5 phút.
              </p>
            </div>
          ) : (
            <p className="text-xs text-[#1E3A5F]">
              {canFetchPreview
                ? 'Bấm “Nghe thử âm thanh” để mở trình phát.'
                : 'Đã đính kèm âm thanh.'}
            </p>
          )}
        </div>
      ) : readOnly ? (
        <p className="text-xs text-[#1E3A5F]">Câu hỏi này không đính kèm tệp âm thanh bài nghe.</p>
      ) : (
        <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2">
          <span className="break-words text-xs text-[#1E3A5F]">
            MP3, WAV, M4A, WebM… · Tối đa 25 MB
          </span>
          <button
            type="button"
            disabled={uploadDisabled}
            onClick={() => fileInputRef.current?.click()}
            className={cn(ds.outlineButton, 'order-first h-8 shrink-0 rounded-lg px-2.5 text-xs')}
          >
            {isUploading ? (
              <LoaderCircle className="size-4 animate-spin" aria-hidden="true" />
            ) : (
              <Upload className="size-4" aria-hidden="true" />
            )}
            {isUploading ? 'Đang tải…' : 'Tải âm thanh'}
          </button>
        </div>
      )}

      {!readOnly && !hasValidCourseId && !displayError && (
        <p className="text-xs font-medium text-[#855209]">
          Vui lòng chọn môn học trước khi tải tệp âm thanh.
        </p>
      )}

      <FieldError message={displayError} />
    </div>
  )
}
