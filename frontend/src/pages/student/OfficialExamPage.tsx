import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Clock3,
  Headphones,
  Info,
  Laptop,
  LoaderCircle,
  LockKeyhole,
  MessageSquarePlus,
  Mic2,
  RefreshCw,
  Send,
  ShieldAlert,
  UploadCloud,
  Volume2,
} from 'lucide-react'
import { Link } from 'react-router-dom'
import { useAuth } from '@/hooks/useAuth'
import { useKioskLockdown, type KioskViolationEvent } from '@/hooks/useKioskLockdown'
import { useAudioRecorder } from '@/hooks/useAudioRecorder'
import { MicrophoneRecoveryBanner } from '@/components/audio/MicrophoneRecoveryBanner'
import {
  ArchetypeBadge,
  ArchetypePromptBlock,
  RoleplayDialogueTracker,
} from '@/components/kiosk/ArchetypeExamGuidance'
import { isGuidedSpecialOralArchetype } from '@/lib/archetypeExamFormatting'
import { CheckInPhotoPreCheckCard } from '@/components/kiosk/CheckInPhotoPreCheckCard'
import { KioskClockStepperBar } from '@/components/kiosk/KioskClockStepperBar'
import { TicketCheckInPhotoDialog } from '@/components/official-exams/TicketCheckInPhotoDialog'
import {
  StimulusMultiOralCard,
  type StimulusTurnRuntimeState,
} from '@/components/kiosk/StimulusMultiOralCard'
import {
  TextWritingCard,
  type WritingAutoSaveStatus,
} from '@/components/kiosk/TextWritingCard'
import { isCameraApiAvailable } from '@/lib/checkInPhotoCapture'
import {
  KioskMediaCache,
  collectTicketMediaDescriptors,
  descriptorsFromMediaPreCache,
} from '@/lib/kioskMediaCache'
import { getActiveKioskBridge, watchKioskDuplicateTab } from '@/lib/kioskNativeBridge'
import {
  checkTranscriptRevision,
  isLikelySilentOrInvalidTranscript,
  looksLikeQuestionEcho,
} from '@/lib/transcriptGuards'
import {
  clearDraftsForOtherUsers,
  clearWritingDraftsForTicketLocal,
  computeWritingContentHash,
  listWritingDraftsForTicketLocal,
  saveWritingDraftLocal,
} from '@/lib/writingDraftStore'
import { extractMf04ErrorCode, mapMf04ErrorMessage } from '@/lib/examPreparation'
import { cn } from '@/lib/utils'
import { renderTtsFormattedPrompt } from '@/lib/ttsPromptFormat'
import { userMessage } from '@/lib/userMessage'
import { EmptyState } from '@/components/common/EmptyState'
import { ConfirmDialog } from '@/design/ConfirmDialog'
import { BannerFact, PageBanner } from '@/design/ui'
import { ds } from '@/design/system'
import { kioskExamService } from '@/services/kioskExam.service'
import { ENGLISH_STT_HINT } from '@/lib/speechCourseLanguage'
import { transcribeSpeech } from '@/services/speech.service'
import type { KioskRecordingTakeDto } from '@/types/officialExam.types'
import type {
  KioskRequestHeaders,
  KioskSlotStateDto,
  KioskWorkstationTicket,
  KioskWritingDraftStateDto,
  TicketCheckInPhotoResponse,
  WorkstationExamQuestion,
  WorkstationFollowUpItem,
} from '@/types/kiosk.types'

interface FollowUpTurnState {
  followUpIndex: number
  parentSubmissionId: string
  prompt: string
  submissionId: string | null
  recorded: boolean
}

const GENERIC_ERROR_CODES = new Set([
  'ERR_BAD_REQUEST',
  'ERR_NETWORK',
  'CONFLICT',
  'BAD_REQUEST',
  'UNPROCESSABLE',
  'UNPROCESSABLE_ENTITY',
  'FORBIDDEN',
])

function extractErrorCode(error: unknown): string {
  const mf04V4Code = extractMf04ErrorCode(error)
  if (mf04V4Code) {
    return mf04V4Code
  }
  if (typeof error === 'object' && error !== null) {
    const rec = error as {
      code?: unknown
      errorCode?: unknown
      detail?: unknown
      type?: unknown
      extensions?: { errorCode?: unknown; code?: unknown }
      response?: {
        data?: {
          detail?: unknown
          type?: unknown
          code?: unknown
          errorCode?: unknown
          extensions?: { errorCode?: unknown; code?: unknown }
        }
      }
    }
    const rawCandidates = [
      rec.response?.data?.extensions?.errorCode,
      rec.response?.data?.extensions?.code,
      rec.extensions?.errorCode,
      rec.extensions?.code,
      rec.errorCode,
      rec.code,
      rec.response?.data?.errorCode,
      rec.response?.data?.code,
    ]
    let rawCode = ''
    for (const candidate of rawCandidates) {
      if (typeof candidate === 'string' && candidate.trim()) {
        rawCode = candidate.trim().toUpperCase()
        break
      }
    }
    if (rawCode && !GENERIC_ERROR_CODES.has(rawCode)) {
      return rawCode
    }
    const combinedText = [
      typeof rec.detail === 'string' ? rec.detail : '',
      typeof rec.type === 'string' ? rec.type : '',
      typeof rec.response?.data?.detail === 'string' ? rec.response.data.detail : '',
      typeof rec.response?.data?.type === 'string' ? rec.response.data.type : '',
    ].join(' ')
    if (combinedText) {
      if (/SLOT_LOCKED|slot-locked/i.test(combinedText)) return 'SLOT_LOCKED'
      if (/SECTION_LOCKED|section-locked/i.test(combinedText)) return 'SECTION_LOCKED'
      if (/AUDIO_PLAY_LIMIT_EXCEEDED|audio-play-limit-exceeded/i.test(combinedText)) {
        return 'AUDIO_PLAY_LIMIT_EXCEEDED'
      }
      if (/STALE_DRAFT_VERSION|stale-draft-version/i.test(combinedText)) {
        return 'STALE_DRAFT_VERSION'
      }
      if (/WRITING_NOT_ALLOWED_FOR_SLOT|writing-not-allowed/i.test(combinedText)) {
        return 'WRITING_NOT_ALLOWED_FOR_SLOT'
      }
      if (/SLOT_AUDIO_NOT_CONFIGURED|slot-audio-not-configured/i.test(combinedText)) {
        return 'SLOT_AUDIO_NOT_CONFIGURED'
      }
      if (/UNANSWERED_QUESTIONS_IN_SLOT/i.test(combinedText)) return 'UNANSWERED_QUESTIONS_IN_SLOT'
      if (/UNANSWERED_QUESTIONS_IN_SECTION/i.test(combinedText)) {
        return 'UNANSWERED_QUESTIONS_IN_SECTION'
      }
      if (/SLOT_NOT_STARTED/i.test(combinedText)) return 'SLOT_NOT_STARTED'
      if (/SLOT_PREPARING|slot-preparing/i.test(combinedText)) return 'SLOT_PREPARING'
      if (/SLOT_NOT_TIMED_OUT|slot-not-timed-out/i.test(combinedText)) return 'SLOT_NOT_TIMED_OUT'
      if (/SECTION_NOT_TIMED_OUT|section-not-timed-out/i.test(combinedText)) {
        return 'SECTION_NOT_TIMED_OUT'
      }
      if (/TICKET_LOCKED/i.test(combinedText)) return 'TICKET_LOCKED'
      if (/DEVICE_IN_USE_OTHER_TICKET/i.test(combinedText)) return 'DEVICE_IN_USE_OTHER_TICKET'
      if (/DEVICE_MISMATCH/i.test(combinedText)) return 'DEVICE_MISMATCH'
      if (/ACTIVE_SESSION_CONFLICT/i.test(combinedText)) return 'ACTIVE_SESSION_CONFLICT'
      if (
        /AUDIO_ALREADY_SEALED|AudioAlreadySealed|Audio của bài thi đã được niêm phong/i.test(
          combinedText,
        )
      ) {
        return 'AUDIO_ALREADY_SEALED'
      }
      if (
        /TICKET_NOT_IN_PROGRESS|TicketNotInProgress|Vé thi không ở trạng thái đang thi/i.test(
          combinedText,
        )
      ) {
        return 'TICKET_NOT_IN_PROGRESS'
      }
      if (
        /SUBMISSION_ALREADY_EXISTS|SubmissionAlreadyExists|Bài thi đã được nộp trước đó/i.test(
          combinedText,
        )
      ) {
        return 'SUBMISSION_ALREADY_EXISTS'
      }
      if (
        /TranscriptEditLimitExceeded|Tỷ lệ chỉnh sửa bản transcript vượt quá/i.test(combinedText)
      ) {
        return 'TRANSCRIPT_EDIT_LIMIT_EXCEEDED'
      }
      if (
        /TranscriptEditNotAllowedInVoiceOnlyMode|chế độ VoiceOnly.*không cho phép chỉnh sửa/i.test(
          combinedText,
        )
      ) {
        return 'VOICE_ONLY_EDIT_FORBIDDEN'
      }
    }
    if (rawCode) return rawCode
  }
  return ''
}

function extractCurrentDraftVersion(error: unknown): number | null {
  if (typeof error !== 'object' || error === null) return null
  const rec = error as {
    currentDraftVersion?: unknown
    extensions?: { currentDraftVersion?: unknown }
    response?: {
      data?: {
        currentDraftVersion?: unknown
        extensions?: { currentDraftVersion?: unknown }
      }
    }
  }
  const candidate =
    rec.currentDraftVersion ??
    rec.extensions?.currentDraftVersion ??
    rec.response?.data?.currentDraftVersion ??
    rec.response?.data?.extensions?.currentDraftVersion
  if (typeof candidate === 'number' && Number.isFinite(candidate) && candidate >= 0) {
    return Math.trunc(candidate)
  }
  return null
}

function extractErrorHttpStatus(error: unknown): number | null {
  if (typeof error !== 'object' || error === null) return null
  const rec = error as {
    status?: unknown
    response?: { status?: unknown; data?: { status?: unknown } }
  }
  const candidate = rec.response?.status ?? rec.response?.data?.status ?? rec.status
  return typeof candidate === 'number' && Number.isFinite(candidate) ? candidate : null
}

function extractServerDetail(error: unknown): string | null {
  if (typeof error !== 'object' || error === null) return null
  const rec = error as {
    detail?: unknown
    response?: { data?: { detail?: unknown } }
  }
  const candidate = rec.response?.data?.detail ?? rec.detail
  if (typeof candidate !== 'string') return null
  const trimmed = candidate.trim()
  return trimmed.length > 0 ? trimmed : null
}

function mf04ErrorMessage(error: unknown, context: 'api' | 'audio_upload' = 'api') {
  const code = extractErrorCode(error)
  if (code === 'SLOT_LOCKED') {
    return 'Vị trí câu hỏi này đã kết thúc hoặc bị khóa trên máy chủ (409 SLOT_LOCKED). Hệ thống đã đồng bộ sang vị trí đang hoạt động.'
  }
  if (code === 'SECTION_LOCKED') {
    return 'Phần thi này đã kết thúc hoặc bị khóa trên máy chủ (409 SECTION_LOCKED). Hệ thống đã đồng bộ sang Phần thi đang hoạt động.'
  }
  if (code === 'AUDIO_PLAY_LIMIT_EXCEEDED') {
    return 'Bạn đã sử dụng hết số lần phát âm thanh cho phép ở vị trí này.'
  }
  if (code === 'STALE_DRAFT_VERSION') {
    return 'Phiên bản bản nháp bài viết cũ hơn máy chủ. Hệ thống đang đồng bộ lại phiên bản mới nhất.'
  }
  if (code === 'WRITING_NOT_ALLOWED_FOR_SLOT') {
    return 'Vị trí câu hỏi này không áp dụng hình thức nộp bài viết luận.'
  }
  if (
    code === 'SLOT_AUDIO_NOT_CONFIGURED' ||
    code === 'SLOT_NOT_STARTED' ||
    code === 'SLOT_NOT_TIMED_OUT' ||
    code === 'SLOT_PREPARING' ||
    code === 'UNANSWERED_QUESTIONS_IN_SLOT'
  ) {
    return mapMf04ErrorMessage(code)
  }
  if (code === 'SECTION_NOT_TIMED_OUT') {
    return 'Phần thi này chưa hết thời gian theo đồng hồ máy chủ. Hệ thống đang đồng bộ lại thời gian.'
  }
  if (code === 'TICKET_LOCKED') {
    return 'Vé thi đã bị khóa. Bạn không thể tiếp tục ghi âm hoặc nộp bài. Vui lòng liên hệ Giám thị hoặc Cán bộ Khảo thí.'
  }
  if (code === 'DEVICE_MISMATCH') {
    return 'Vé thi này đã được khóa với một máy tính dự thi khác. Vui lòng liên hệ Giám thị hoặc Cán bộ Khảo thí để mở khóa chuyển máy.'
  }
  if (code === 'ACTIVE_SESSION_CONFLICT') {
    return 'Vé thi đang có một phiên hoạt động trên thiết bị hoặc cửa sổ khác. Vui lòng đóng phiên cũ hoặc liên hệ Giám thị.'
  }
  if (code === 'DEVICE_IN_USE_OTHER_TICKET') {
    return 'Máy tính dự thi này đang được gắn với một vé thi khác trong cùng ca thi. Vui lòng dùng đúng máy tính cá nhân của bạn hoặc báo Giám thị.'
  }
  if (code === 'VOICE_ONLY_EDIT_FORBIDDEN') {
    return 'Kỳ thi đang ở chế độ chỉ thu âm giọng nói, không cho phép chỉnh sửa thủ công nội dung trả lời.'
  }
  if (code === 'TRANSCRIPT_EDIT_LIMIT_EXCEEDED') {
    return 'Tỷ lệ chỉnh sửa nội dung vượt quá ngưỡng tối đa 35%. Vui lòng giữ nguyên hoặc chỉnh sửa nhỏ thuật ngữ.'
  }
  if (code === 'CHECK_IN_PHOTO_REQUIRED') {
    const serverDetail = extractServerDetail(error)
    return (
      serverDetail ||
      'Vé thi chưa có ảnh xác thực khuôn mặt. Vui lòng chụp ảnh ở bước Pre-Check trước khi tiếp tục.'
    )
  }
  if (code === 'TICKET_CHECK_IN_PHOTO_LOCKED') {
    return 'Vé thi đã nộp bài hoặc đã bị khóa nên không thể cập nhật ảnh xác thực.'
  }
  if (code === 'PAYLOAD_TOO_LARGE') {
    return 'Ảnh xác thực vượt quá dung lượng tối đa 1 MB. Vui lòng chụp lại.'
  }
  if (code === 'UNSUPPORTED_IMAGE_MEDIA_TYPE') {
    return 'Định dạng ảnh không hợp lệ (chỉ chấp nhận JPEG hoặc WebP). Vui lòng chụp lại.'
  }
  if (code === 'KIOSK_UPGRADE_REQUIRED') {
    return 'Phiên bản ứng dụng Kiosk đã cũ. Vui lòng cập nhật phiên bản mới nhất.'
  }
  if (context === 'audio_upload') {
    const rawMessage =
      error instanceof Error
        ? error.message
        : typeof error === 'object' &&
            error !== null &&
            'message' in error &&
            typeof (error as { message?: unknown }).message === 'string'
          ? (error as { message: string }).message
          : ''
    if (
      code === 'ERR_NETWORK' ||
      /network error|failed to fetch|load failed/i.test(rawMessage)
    ) {
      return 'Không thể tải tệp âm thanh lên máy chủ lưu trữ từ trình duyệt (lỗi mạng hoặc CORS). Vui lòng kiểm tra kết nối hoặc sử dụng Ứng dụng Desktop Kiosk.'
    }
  }
  return userMessage(error, 'Không hoàn tất được thao tác phòng thi. Vui lòng thử lại.')
}

function formatRoomLabel(roomLab?: string | null) {
  const trimmed = (roomLab ?? '').trim()
  if (!trimmed) return 'Chưa xếp phòng'
  return /^phòng\b/i.test(trimmed) ? trimmed : `Phòng ${trimmed}`
}

function formatSectionHeading(orderIndex: number, title?: string | null) {
  const trimmed = (title ?? '').trim()
  if (!trimmed) return `Phần ${orderIndex}`
  return /^phần\s+\d+\s*[:.-]?/i.test(trimmed) ? trimmed : `Phần ${orderIndex}: ${trimmed}`
}

function deriveServerBlurCount(result: {
  eventType?: string
  violationCount: number
  lockThreshold: number
  remainingStrikes: number
}) {
  const safeThreshold = Math.max(2, result.lockThreshold || 4)
  const safeRemaining = Math.max(0, result.remainingStrikes)
  const fromStrikes = Math.max(0, safeThreshold - safeRemaining)
  if (safeRemaining === 0 && result.eventType === 'WINDOW_BLUR') {
    return Math.max(fromStrikes, Math.max(0, result.violationCount))
  }
  return fromStrikes
}

function formatDifficultyLabel(difficulty?: string | null) {
  const normalized = (difficulty ?? '').trim().toLowerCase()
  if (normalized === 'easy') return 'Dễ'
  if (normalized === 'medium') return 'Trung bình'
  if (normalized === 'hard') return 'Khó'
  return difficulty || ''
}

function formatSubmissionStatusLabel(status?: string | null) {
  const normalized = (status ?? '').trim().toUpperCase()
  if (normalized === 'SUBMITTED') return 'Đã nộp bài'
  if (normalized === 'AI_GRADED') return 'Đã chấm sơ bộ'
  if (normalized === 'AUDITED') return 'Đã hậu kiểm'
  if (normalized === 'PUBLISHED') return 'Đã công bố'
  if (normalized === 'IN_PROGRESS') return 'Đang thi'
  if (normalized === 'LOCKED') return 'Đã khóa'
  return status || 'Đang xử lý'
}

const SUBMITTED_TICKET_STATUSES = new Set(['SUBMITTED', 'AI_GRADED', 'PUBLISHED'])

function isSubmittedTicketStatus(
  status?: string | null,
  isSuspended?: boolean | null,
  isKioskLocked?: boolean | null,
): boolean {
  if (!status || isSuspended) return false
  const normalized = status.trim().toUpperCase()
  if (normalized === 'AUDITED') {
    return !isKioskLocked
  }
  return SUBMITTED_TICKET_STATUSES.has(normalized)
}

function isTerminalTicketStatus(
  status?: string | null,
  isSuspended?: boolean | null,
  isKioskLocked?: boolean | null,
): boolean {
  if (!status) return false
  const normalized = status.trim().toUpperCase()
  return (
    normalized === 'LOCKED' ||
    Boolean(isSuspended) ||
    isSubmittedTicketStatus(normalized, isSuspended, isKioskLocked)
  )
}

function isDisciplinaryLockedTicket(
  status?: string | null,
  isKioskLocked?: boolean | null,
  isSuspended?: boolean | null,
): boolean {
  if (isSuspended) return true
  const normalized = (status ?? '').trim().toUpperCase()
  if (normalized === 'LOCKED') return true
  if (SUBMITTED_TICKET_STATUSES.has(normalized)) return false
  if (normalized === 'AUDITED') return Boolean(isKioskLocked || isSuspended)
  return Boolean(isKioskLocked)
}

async function calculateSha256Hashes(blob: Blob): Promise<{ hex: string; base64: string }> {
  if (typeof crypto === 'undefined' || !crypto.subtle || typeof crypto.subtle.digest !== 'function') {
    throw new Error(
      'Trình duyệt cần kết nối bảo mật HTTPS để tính mã kiểm toàn vẹn âm thanh (SHA-256). Vui lòng mở đúng địa chỉ HTTPS của phòng thi.',
    )
  }
  const buffer = await blob.arrayBuffer()
  const digest = await crypto.subtle.digest('SHA-256', buffer)
  const bytes = new Uint8Array(digest)
  const hex = Array.from(bytes)
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('')
  let binary = ''
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i])
  }
  const base64 = typeof btoa === 'function' ? btoa(binary) : ''
  return { hex, base64 }
}

function formatRecordingDuration(seconds: number) {
  const safeSeconds = Math.max(0, Math.floor(seconds))
  return `${Math.floor(safeSeconds / 60).toString().padStart(2, '0')}:${(safeSeconds % 60).toString().padStart(2, '0')}`
}

function getExamQuestionImageUrl(url: string | null | undefined) {
  const trimmed = url?.trim()
  if (!trimmed || trimmed.startsWith('//')) return null
  if (/^https?:\/\//i.test(trimmed)) return trimmed
  if (/^[a-z][a-z0-9+.-]*:/i.test(trimmed)) return null
  return trimmed.startsWith('/') ? trimmed : `/${trimmed}`
}

function getCurrentTimestampMs() {
  return Date.now()
}

function getMonotonicNowMs() {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now()
}

interface ServerClockAnchor {
  serverMs: number
  perfMs: number
}

function officialExamSessionDraftKey(userId: string, ticketId: string) {
  return `mf04_kiosk_session_draft_${userId}_${ticketId}`
}

function officialExamNotepadDraftKey(userId: string, ticketId: string) {
  return `mf04_kiosk_notepad_draft_${userId}_${ticketId}`
}

function turnKey(
  questionId: string,
  followUpIndex: number,
  questionItemId?: string | null,
) {
  const normalizedItemId = questionItemId?.trim()
  if (normalizedItemId) {
    return `${questionId}::${normalizedItemId}::${followUpIndex}`
  }
  return `${questionId}::${followUpIndex}`
}

function parseTurnKey(key: string): {
  questionId: string
  questionItemId: string | null
  followUpIndex: number
} {
  const parts = key.split('::')
  if (parts.length >= 3) {
    return {
      questionId: parts[0] ?? '',
      questionItemId: parts[1]?.trim() || null,
      followUpIndex: Number(parts[2]) || 0,
    }
  }
  return {
    questionId: parts[0] ?? '',
    questionItemId: null,
    followUpIndex: Number(parts[1]) || 0,
  }
}

function turnStorageKey(
  questionId: string,
  followUpIndex: number,
  questionItemId?: string | null,
) {
  const normalizedItemId = questionItemId?.trim()
  if (!normalizedItemId && followUpIndex === 0) {
    return questionId
  }
  return turnKey(questionId, followUpIndex, normalizedItemId)
}

function generateSafeUuidV4(): string | undefined {
  if (typeof crypto === 'undefined') return undefined
  if (typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID()
  }
  if (typeof crypto.getRandomValues === 'function') {
    const bytes = new Uint8Array(16)
    crypto.getRandomValues(bytes)
    bytes[6] = (bytes[6] & 0x0f) | 0x40
    bytes[8] = (bytes[8] & 0x3f) | 0x80
    const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
  }
  return undefined
}

function isWritingDraftFinalized(draft: KioskWritingDraftStateDto | null | undefined): boolean {
  if (!draft) return false
  const extended = draft as KioskWritingDraftStateDto & { isSubmitted?: boolean }
  return Boolean(extended.isFinalized || extended.isSubmitted)
}

function isTextWritingQuestion(question: WorkstationExamQuestion | undefined): boolean {
  if (!question) return false
  return question.archetypeCode === 'TEXT_WRITING' || question.gradingMode === 'TEXT_RUBRIC'
}

function isStimulusMultiOralQuestion(question: WorkstationExamQuestion | undefined): boolean {
  if (!question || isTextWritingQuestion(question)) return false
  return Boolean(
    question.archetypeCode === 'STIMULUS_MULTI_ORAL' ||
      question.archetypeCode === 'AUDIO_PROMPT_ORAL' ||
      (question.items && question.items.length > 0) ||
      question.audioObjectKey ||
      question.audioPresignedUrl ||
      question.allowNotepad,
  )
}

const DEFAULT_WRITING_SAVE_STATUS: WritingAutoSaveStatus = {
  localSavedAt: null,
  serverSavedAt: null,
  serverVersion: 0,
  isDirtyForServer: false,
  isSyncing: false,
  syncError: null,
}

const WRITING_LOCAL_DEBOUNCE_MS = 3_000
const WRITING_SERVER_SYNC_INTERVAL_MS = 45_000

interface LocalRecordingTake {
  takeNumber: number
  storageKey: string
  blob: Blob
  durationSeconds: number
  objectUrl: string
  baselineTranscript: string
  editedTranscript: string
  timestampsJson: string | null
}

function resolveQuestionRuntimeConfig(
  question: WorkstationExamQuestion | undefined,
  ticket: KioskWorkstationTicket | null,
) {
  const isVoiceOnly = question?.inputMode
    ? question.inputMode === 'VoiceOnly'
    : ticket?.examInputMode === 'VoiceOnly'
  const rawBuffer =
    question?.transcriptBufferSeconds ?? ticket?.transcriptBufferSeconds ?? 60
  const transcriptBufferSeconds = isVoiceOnly
    ? 0
    : Math.min(300, Math.max(10, rawBuffer || 60))
  const hasFollowUp =
    typeof question?.hasFollowUp === 'boolean'
      ? question.hasFollowUp
      : Boolean(ticket?.hasFollowUp)
  const maxFollowUpQuestions =
    typeof question?.maxFollowUpQuestions === 'number'
      ? question.maxFollowUpQuestions
      : (ticket?.maxFollowUpQuestions ?? 2)
  const isRoleplay = question?.archetypeCode === 'AI_ROLEPLAY'
  const maxReRecordings = isRoleplay ? 0 : Math.max(0, question?.maxReRecordings ?? 1)
  const allowRecordingPlayback = question?.allowRecordingPlayback !== false
  return {
    isVoiceOnly,
    transcriptBufferSeconds,
    hasFollowUp,
    maxFollowUpQuestions,
    maxReRecordings,
    allowRecordingPlayback,
    isRoleplay,
  }
}

function computeSignedRemainingSeconds(
  deadlineUtc: string | null | undefined,
  fallbackSeconds: number | null | undefined,
  clockAnchor: ServerClockAnchor | null,
  monotonicNowMs: number,
  wallNowMs: number,
): number | null {
  if (deadlineUtc) {
    const deadlineMs = Date.parse(deadlineUtc)
    if (Number.isFinite(deadlineMs)) {
      const serverNowMs = clockAnchor
        ? clockAnchor.serverMs + Math.max(0, monotonicNowMs - clockAnchor.perfMs)
        : wallNowMs
      return Math.ceil((deadlineMs - serverNowMs) / 1000)
    }
  }
  if (typeof fallbackSeconds === 'number' && Number.isFinite(fallbackSeconds)) {
    return Math.floor(fallbackSeconds)
  }
  return null
}

function computeRemainingFromDeadline(
  deadlineUtc: string | null | undefined,
  fallbackSeconds: number | null | undefined,
  clockAnchor: ServerClockAnchor | null,
  monotonicNowMs: number,
  wallNowMs: number,
): number | null {
  const signed = computeSignedRemainingSeconds(
    deadlineUtc,
    fallbackSeconds,
    clockAnchor,
    monotonicNowMs,
    wallNowMs,
  )
  return signed === null ? null : Math.max(0, signed)
}

function getBrowserAudioContextCtor(): typeof AudioContext | undefined {
  if (typeof window === 'undefined') return undefined
  return (
    window.AudioContext ??
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
  )
}

function OfficialExamLivePage() {
  const { user } = useAuth()
  const currentUserId = user?.id ?? null
  const bridge = useMemo(() => getActiveKioskBridge(), [])
  const [ticket, setTicket] = useState<KioskWorkstationTicket | null>(null)
  const [answers, setAnswers] = useState<Record<string, string>>({})
  const [voiceBaselinesByQuestion, setVoiceBaselinesByQuestion] = useState<Record<string, string>>(
    {},
  )
  const [bufferDeadlinesByQuestion, setBufferDeadlinesByQuestion] = useState<
    Record<string, number>
  >({})
  const [revisionErrorsByQuestion, setRevisionErrorsByQuestion] = useState<
    Record<string, string | null>
  >({})
  const [revisionPercentByQuestion, setRevisionPercentByQuestion] = useState<
    Record<string, number>
  >({})
  const [nowTimestamp, setNowTimestamp] = useState<number>(() => Date.now())
  const [timestampsByQuestion, setTimestampsByQuestion] = useState<Record<string, string | null>>(
    {},
  )
  const [turnDurationsByKey, setTurnDurationsByKey] = useState<Record<string, number>>({})
  const [recordedTurnKeys, setRecordedTurnKeys] = useState<Record<string, boolean>>({})
  const [mainSubmissionIdsByQuestion, setMainSubmissionIdsByQuestion] = useState<
    Record<string, string>
  >({})
  const [followUpsByQuestion, setFollowUpsByQuestion] = useState<
    Record<string, FollowUpTurnState[]>
  >({})
  const [submittingTurnKey, setSubmittingTurnKey] = useState<string | null>(null)
  const [transcribingTurnKey, setTranscribingTurnKey] = useState<string | null>(null)
  const [recordingTurnKey, setRecordingTurnKey] = useState<string | null>(null)

  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [ticketLoadErrorStatus, setTicketLoadErrorStatus] = useState<number | null>(null)
  const [securityWarning, setSecurityWarning] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [recordingSeconds, setRecordingSeconds] = useState(0)
  const [sealed, setSealed] = useState(false)
  const [submission, setSubmission] = useState<{
    ticketId: string
    status: string
    submittedAt: string | null
    totalSubmissions: number
    pendingSubmissions: number
    gradedSubmissions: number
    failedSubmissions: number
  } | null>(null)
  const [isSuspended, setIsSuspended] = useState(false)
  const [needsSessionRebind, setNeedsSessionRebind] = useState(false)
  const [examTerminatedByServer, setExamTerminatedByServer] = useState(false)
  const [duplicateTabDetected, setDuplicateTabDetected] = useState(false)
  const [examSessionStarted, setExamSessionStarted] = useState(false)
  const [micTested, setMicTested] = useState(false)
  const [micPeakDb, setMicPeakDb] = useState(0)
  const [isTestingMic, setIsTestingMic] = useState(false)
  const [cameraFallbackTicketId, setCameraFallbackTicketId] = useState<string | null>(null)
  const [checkInPhotoDialogOpen, setCheckInPhotoDialogOpen] = useState(false)
  const [serverClockAnchor, setServerClockAnchor] = useState<ServerClockAnchor | null>(null)
  const [monotonicNowMs, setMonotonicNowMs] = useState<number>(() => getMonotonicNowMs())
  const [completingSection, setCompletingSection] = useState(false)
  const [sectionSyncFailed, setSectionSyncFailed] = useState(false)
  const [confirmEarlyNextOpen, setConfirmEarlyNextOpen] = useState(false)
  const [completingSlot, setCompletingSlot] = useState(false)
  const [slotSyncFailed, setSlotSyncFailed] = useState(false)
  const [confirmEarlySlotNextOpen, setConfirmEarlySlotNextOpen] = useState(false)
  const [confirmSubmitOpen, setConfirmSubmitOpen] = useState(false)
  const [hasLocalAudioByKey, setHasLocalAudioByKey] = useState<Record<string, boolean>>({})
  const [localTakesByKey, setLocalTakesByKey] = useState<Record<string, LocalRecordingTake[]>>({})
  const [serverTakesByKey, setServerTakesByKey] = useState<Record<string, KioskRecordingTakeDto[]>>(
    {},
  )
  const [selectedTakeByKey, setSelectedTakeByKey] = useState<Record<string, number>>({})
  const [serverRecordingCountByKey, setServerRecordingCountByKey] = useState<
    Record<string, number>
  >({})
  const [recordingFinalizedByKey, setRecordingFinalizedByKey] = useState<Record<string, boolean>>(
    {},
  )
  const [serverPlaybackUrlByKey, setServerPlaybackUrlByKey] = useState<
    Record<string, string | null>
  >({})
  const [selectingTakeTurnKey, setSelectingTakeTurnKey] = useState<string | null>(null)
  const localTakesByKeyRef = useRef<Record<string, LocalRecordingTake[]>>({})
  const serverTakesByKeyRef = useRef<Record<string, KioskRecordingTakeDto[]>>({})
  const selectedTakeByKeyRef = useRef<Record<string, number>>({})
  const serverRecordingCountByKeyRef = useRef<Record<string, number>>({})
  const hydratedTicketIdRef = useRef<string | null>(null)
  const localTakeObjectUrlsRef = useRef<Set<string>>(new Set())

  const clearLocalTakesForKey = useCallback((key: string) => {
    const existing = localTakesByKeyRef.current[key]
    if (existing?.length) {
      for (const take of existing) {
        if (take.objectUrl && typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
          URL.revokeObjectURL(take.objectUrl)
        }
        localTakeObjectUrlsRef.current.delete(take.objectUrl)
      }
    }
    const next = { ...localTakesByKeyRef.current }
    delete next[key]
    localTakesByKeyRef.current = next
    setLocalTakesByKey(next)
  }, [])

  const clearAllLocalTakes = useCallback(() => {
    for (const url of localTakeObjectUrlsRef.current) {
      if (url && typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
        URL.revokeObjectURL(url)
      }
    }
    localTakeObjectUrlsRef.current.clear()
    localTakesByKeyRef.current = {}
    setLocalTakesByKey({})
  }, [])

  useEffect(() => {
    const urlsRef = localTakeObjectUrlsRef
    return () => {
      for (const url of urlsRef.current) {
        if (url && typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
          URL.revokeObjectURL(url)
        }
      }
      urlsRef.current.clear()
    }
  }, [])
  const [sttFailedTurnKeys, setSttFailedTurnKeys] = useState<Record<string, boolean>>({})
  const [followUpCheckFailedByKey, setFollowUpCheckFailedByKey] = useState<
    Record<string, { submissionId: string; questionId: string; questionNumber: number }>
  >({})
  const [retryingFollowUpKey, setRetryingFollowUpKey] = useState<string | null>(null)
  const [cachedMediaUrlByKey, setCachedMediaUrlByKey] = useState<Record<string, string>>({})
  const [mediaPreloadState, setMediaPreloadState] = useState<{
    status: 'idle' | 'loading' | 'ready' | 'error'
    total: number
    loaded: number
    failedCount: number
  }>({ status: 'idle', total: 0, loaded: 0, failedCount: 0 })
  const [isRefreshingMedia, setIsRefreshingMedia] = useState(false)
  const [consumingAudioSlotId, setConsumingAudioSlotId] = useState<string | null>(null)
  const [activeAudioCardKey, setActiveAudioCardKey] = useState<string | null>(null)
  const [pendingAutoSubmit, setPendingAutoSubmit] = useState(false)
  const [notepadsByQuestion, setNotepadsByQuestion] = useState<Record<string, string>>({})
  const [writingTextsByQuestion, setWritingTextsByQuestion] = useState<Record<string, string>>({})
  const [writingSaveStatusByQuestion, setWritingSaveStatusByQuestion] = useState<
    Record<string, WritingAutoSaveStatus>
  >({})

  const timedOutSectionsRef = useRef<Set<string>>(new Set())
  const completingSectionRef = useRef(false)
  const sectionLockedErrorActiveRef = useRef(false)
  const timedOutSlotsRef = useRef<Set<string>>(new Set())
  const completingSlotRef = useRef(false)
  const slotLockedErrorActiveRef = useRef(false)
  const terminatingExamRef = useRef(false)
  const examTimeoutHandledTicketIdRef = useRef<string | null>(null)
  const flushActiveWorkBeforeTerminationRef = useRef<
    | ((
        targetTicket: KioskWorkstationTicket,
        reasonNotice: string,
        options?: { autoSubmit?: boolean },
      ) => Promise<void>)
    | null
  >(null)
  const consumingAudioSlotRef = useRef<string | null>(null)
  const audioAttemptIdsBySlotRef = useRef<Map<string, string>>(new Map())
  const recordingLeaseTokensRef = useRef<Map<string, string>>(new Map())
  const recordedTurnKeysRef = useRef<Record<string, boolean>>({})
  const skipNextMediaPreloadKeyRef = useRef<string | null>(null)
  const completeCurrentSectionRef = useRef<
    | ((
        reason: 'MANUAL_NEXT' | 'SECTION_TIMEOUT',
        confirmUnanswered: boolean,
        options?: { preserveError?: boolean },
      ) => Promise<void>)
    | null
  >(null)
  const mediaCacheRef = useRef<KioskMediaCache | null>(null)
  const getMediaCache = useCallback(() => {
    mediaCacheRef.current ??= new KioskMediaCache()
    return mediaCacheRef.current
  }, [])
  const writingTextsRef = useRef<Record<string, string>>({})
  const writingVersionRef = useRef<Record<string, number>>({})
  const writingSyncedHashRef = useRef<Record<string, string>>({})
  const writingLocalTimersRef = useRef<Map<string, number>>(new Map())
  const writingSyncingKeysRef = useRef<Set<string>>(new Set())
  const writingSyncPromisesRef = useRef<Map<string, Promise<boolean>>>(new Map())
  const writingStartedAtRef = useRef<Record<string, number>>({})
  const pendingSubmitRetryRef = useRef(false)
  const cancelRecordersRef = useRef<() => void>(() => undefined)
  const refreshTicketRef = useRef<
    ((options?: { preserveError?: boolean }) => Promise<boolean>) | null
  >(null)

  const micTestTimerRef = useRef<number | null>(null)
  const micTestStreamRef = useRef<MediaStream | null>(null)
  const micTestContextRef = useRef<AudioContext | null>(null)
  const recordingStartedAtRef = useRef<number | null>(null)
  const questionRecordingStartedAtRef = useRef<number | null>(null)
  const recordedExamAudioRef = useRef<Blob | null>(null)
  const recordedTurnBlobsRef = useRef<Map<string, Blob>>(new Map())
  const [hasRecordedAudioBlob, setHasRecordedAudioBlob] = useState(false)
  const mountedRef = useRef(true)
  const questionSegmentPromisesRef = useRef<Array<Promise<string>>>([])
  const questionSegmentHadErrorRef = useRef(false)
  const recordingVocabularyHintRef = useRef<string | undefined>(undefined)
  const saveDraftTimerRef = useRef<number | null>(null)
  const lastDraftScopeKeyRef = useRef<string | null>(null)
  const draftFlushPayloadRef = useRef<{
    key: string
    payload: {
      answers: Record<string, string>
      timestamps: Record<string, string | null>
      voiceBaselines: Record<string, string>
      bufferDeadlines: Record<string, number>
    }
  } | null>(null)

  const syncServerClock = useCallback((serverIsoUtc: string | null | undefined) => {
    if (!serverIsoUtc) return
    const parsed = Date.parse(serverIsoUtc)
    if (!Number.isFinite(parsed)) return
    const perfNow = getMonotonicNowMs()
    setServerClockAnchor({ serverMs: parsed, perfMs: perfNow })
    setMonotonicNowMs(perfNow)
    setNowTimestamp(Date.now())
  }, [])

  const stopMicTest = useCallback(() => {
    if (micTestTimerRef.current !== null) {
      window.clearInterval(micTestTimerRef.current)
      micTestTimerRef.current = null
    }
    if (micTestContextRef.current) {
      const ctx = micTestContextRef.current
      micTestContextRef.current = null
      void ctx.close().catch(() => undefined)
    }
    if (micTestStreamRef.current) {
      micTestStreamRef.current.getTracks().forEach((track) => track.stop())
      micTestStreamRef.current = null
    }
    setIsTestingMic(false)
  }, [])

  const handleQuestionSegment = useCallback((segmentBlob: Blob) => {
    const segmentPromise = transcribeSpeech(segmentBlob, {
      fileName: `question-segment-${Date.now()}.webm`,
      vocabularyHint: recordingVocabularyHintRef.current,
    })
      .then((res) => res.transcript.trim())
      .catch(() => {
        questionSegmentHadErrorRef.current = true
        return ''
      })
    questionSegmentPromisesRef.current.push(segmentPromise)
  }, [])

  const audioRecorder = useAudioRecorder({ requireWebm: true })
  const questionRecorder = useAudioRecorder({
    segmentDurationMs: 20_000,
    onSegment: handleQuestionSegment,
    preserveFullTurnAudio: true,
    requireWebm: true,
  })

  const ticketRef = useRef<KioskWorkstationTicket | null>(null)
  useLayoutEffect(() => {
    ticketRef.current = ticket
  }, [ticket])
  useLayoutEffect(() => {
    recordedTurnKeysRef.current = recordedTurnKeys
  }, [recordedTurnKeys])
  const ticketId = ticket?.id ?? null

  const isInProgress = ticket?.status?.trim().toUpperCase() === 'IN_PROGRESS'
  const isSubmitted = isSubmittedTicketStatus(
    ticket?.status,
    ticket?.isSuspended || isSuspended,
    ticket?.isKioskLocked,
  )
  const isDisciplinaryLockedServer = Boolean(
    ticket &&
      (isDisciplinaryLockedTicket(ticket.status, ticket.isKioskLocked, ticket.isSuspended) ||
        isSuspended),
  )
  const isExamSessionActive = Boolean(audioRecorder.isRecording || examSessionStarted)
  const isTurnBusy = Boolean(
    transcribingTurnKey || submittingTurnKey || retryingFollowUpKey || selectingTakeTurnKey,
  )
  const isRecordingQuestionTurn = Boolean(recordingTurnKey) && questionRecorder.isRecording
  const isWebmUnsupportedBrowser = useMemo(() => {
    if (
      typeof MediaRecorder === 'undefined' ||
      typeof MediaRecorder.isTypeSupported !== 'function'
    ) {
      return false
    }
    return (
      !MediaRecorder.isTypeSupported('audio/webm;codecs=opus') &&
      !MediaRecorder.isTypeSupported('audio/webm')
    )
  }, [])
  const isVoiceOnly = ticket?.examInputMode === 'VoiceOnly'
  const questions = useMemo(() => ticket?.questions ?? [], [ticket?.questions])
  const hasPerTurnFollowUp = Boolean(
    ticket?.hasFollowUp || questions.some((q) => Boolean(q.hasFollowUp)),
  )
  const effectiveMaxFollowUpQuestions = useMemo(() => {
    const slotMax = questions.reduce(
      (max, q) =>
        q.hasFollowUp && typeof q.maxFollowUpQuestions === 'number'
          ? Math.max(max, q.maxFollowUpQuestions)
          : max,
      0,
    )
    if (slotMax > 0) return slotMax
    return ticket?.maxFollowUpQuestions ?? 0
  }, [questions, ticket?.maxFollowUpQuestions])
  const hasMixedSlotInputModes = useMemo(() => {
    if (questions.length === 0) return false
    const modes = new Set(
      questions.map((q) => (resolveQuestionRuntimeConfig(q, ticket).isVoiceOnly ? 'voice' : 'edit')),
    )
    return modes.size > 1
  }, [questions, ticket])
  const sections = useMemo(() => ticket?.sections ?? [], [ticket?.sections])
  const sectionStates = useMemo(() => ticket?.sectionStates ?? [], [ticket?.sectionStates])
  const slotStates = useMemo(() => ticket?.slotStates ?? [], [ticket?.slotStates])
  const hasSections = sections.length > 0
  const hasAnyOralQuestion = useMemo(
    () => questions.length === 0 || questions.some((q) => !isTextWritingQuestion(q)),
    [questions],
  )
  const hasV4Features = useMemo(
    () =>
      slotStates.length > 0 ||
      sections.some((sec) => Boolean(sec.hasStrictSlotTimers)) ||
      questions.some(
        (q) =>
          isTextWritingQuestion(q) ||
          isStimulusMultiOralQuestion(q) ||
          isGuidedSpecialOralArchetype(q.archetypeCode),
      ),
    [questions, sections, slotStates.length],
  )
  const slotStateBySlotId = useMemo(() => {
    const map = new Map<string, KioskSlotStateDto>()
    for (const st of slotStates) {
      map.set(st.slotId, st)
    }
    return map
  }, [slotStates])
  const ticketActiveSectionId = ticket?.activeSectionId ?? null
  const activeSectionState = useMemo(() => {
    if (!hasSections) return null
    if (ticketActiveSectionId) {
      const matched = sectionStates.find((state) => state.sectionId === ticketActiveSectionId)
      if (matched) return matched
    }
    return sectionStates.find((state) => state.status === 'IN_PROGRESS') ?? null
  }, [hasSections, sectionStates, ticketActiveSectionId])
  const activeSection = useMemo(() => {
    if (!hasSections) return null
    const targetId = activeSectionState?.sectionId ?? ticketActiveSectionId
    if (targetId) {
      return sections.find((sec) => sec.sectionId === targetId) ?? null
    }
    return null
  }, [activeSectionState?.sectionId, hasSections, sections, ticketActiveSectionId])
  const hasStrictSlotTimers = Boolean(activeSection?.hasStrictSlotTimers)
  const activeSectionSlots = useMemo(() => {
    if (!hasSections || !activeSection) return []
    return slotStates
      .filter((st) => st.sectionId === activeSection.sectionId && st.allocatedSeconds !== null)
      .sort((a, b) => a.slotOrderInSection - b.slotOrderInSection)
  }, [activeSection, hasSections, slotStates])
  const ticketActiveSlotId = ticket?.activeSlotId ?? null
  const activeSlotState = useMemo(() => {
    if (!hasStrictSlotTimers || activeSectionSlots.length === 0) return null
    if (ticketActiveSlotId) {
      const matched = activeSectionSlots.find((st) => st.slotId === ticketActiveSlotId)
      if (matched) return matched
    }
    return activeSectionSlots.find((st) => st.status === 'IN_PROGRESS') ?? null
  }, [activeSectionSlots, hasStrictSlotTimers, ticketActiveSlotId])
  const isLastTimedSlotInSection = Boolean(
    hasStrictSlotTimers &&
      activeSlotState &&
      activeSectionSlots[activeSectionSlots.length - 1]?.slotId === activeSlotState.slotId,
  )
  const allSlotsInActiveSectionFinished = useMemo(
    () =>
      Boolean(
        hasStrictSlotTimers &&
          activeSectionSlots.length > 0 &&
          activeSectionSlots.every(
            (st) => st.status === 'COMPLETED' || st.status === 'TIMED_OUT',
          ),
      ),
    [activeSectionSlots, hasStrictSlotTimers],
  )
  const allSectionsFinished = useMemo(() => {
    if (!hasSections) return false
    if (sectionStates.length === 0) return false
    return sectionStates.every((st) => st.status === 'COMPLETED' || st.status === 'TIMED_OUT')
  }, [hasSections, sectionStates])
  const activeSectionQuestions = useMemo(() => {
    if (!hasSections) return questions
    if (!activeSection) return []
    const idSet = new Set(activeSection.questionIds)
    return questions.filter(
      (q) =>
        (idSet.size > 0 && idSet.has(q.questionId)) || q.sectionId === activeSection.sectionId,
    )
  }, [activeSection, hasSections, questions])
  const visibleQuestions = useMemo(() => {
    if (!hasSections) return questions
    if (!activeSection) return []
    if (hasStrictSlotTimers && allSlotsInActiveSectionFinished) return []
    const sectionQuestions = activeSectionQuestions
    if (hasStrictSlotTimers && activeSlotState) {
      const slotFiltered = sectionQuestions.filter(
        (q) =>
          q.structureSlotId === activeSlotState.slotId ||
          (q.structureSlotId == null &&
            q.slotOrderInSection === activeSlotState.slotOrderInSection),
      )
      if (slotFiltered.length > 0) return slotFiltered
    }
    return sectionQuestions
  }, [
    activeSection,
    activeSectionQuestions,
    activeSlotState,
    allSlotsInActiveSectionFinished,
    hasSections,
    hasStrictSlotTimers,
    questions,
  ])
  const rawActiveSectionRemainingSeconds = useMemo(() => {
    if (!hasSections || !activeSectionState) return null
    if (activeSectionState.status !== 'IN_PROGRESS') return 0
    return computeSignedRemainingSeconds(
      activeSectionState.deadlineUtc,
      activeSectionState.remainingSeconds,
      serverClockAnchor,
      monotonicNowMs,
      nowTimestamp,
    )
  }, [activeSectionState, hasSections, monotonicNowMs, nowTimestamp, serverClockAnchor])
  const activeSectionRemainingSeconds =
    rawActiveSectionRemainingSeconds === null
      ? null
      : Math.max(0, rawActiveSectionRemainingSeconds)
  const rawActiveSlotRemainingSeconds = useMemo(() => {
    if (!hasStrictSlotTimers || !activeSlotState) return null
    if (activeSlotState.status !== 'IN_PROGRESS') return 0
    return computeSignedRemainingSeconds(
      activeSlotState.deadlineUtc,
      activeSlotState.remainingSeconds,
      serverClockAnchor,
      monotonicNowMs,
      nowTimestamp,
    )
  }, [activeSlotState, hasStrictSlotTimers, monotonicNowMs, nowTimestamp, serverClockAnchor])
  const activeSlotRemainingSeconds =
    rawActiveSlotRemainingSeconds === null ? null : Math.max(0, rawActiveSlotRemainingSeconds)
  const parsedTicketServerNowMs = ticket?.serverNowUtc ? Date.parse(ticket.serverNowUtc) : Number.NaN
  const currentServerNowMs = serverClockAnchor
    ? serverClockAnchor.serverMs + Math.max(0, monotonicNowMs - serverClockAnchor.perfMs)
    : Number.isFinite(parsedTicketServerNowMs)
      ? parsedTicketServerNowMs
      : nowTimestamp
  const totalExamRemainingSeconds = useMemo(() => {
    if (!ticket) return null
    return computeRemainingFromDeadline(
      ticket.examDeadlineUtc,
      ticket.remainingExamSeconds ?? ticket.remainingShiftSeconds,
      serverClockAnchor,
      monotonicNowMs,
      nowTimestamp,
    )
  }, [monotonicNowMs, nowTimestamp, serverClockAnchor, ticket])
  const isInSectionGraceWindow = Boolean(
    hasSections &&
      activeSectionState?.status === 'IN_PROGRESS' &&
      rawActiveSectionRemainingSeconds !== null &&
      rawActiveSectionRemainingSeconds <= 0 &&
      rawActiveSectionRemainingSeconds > -5,
  )
  const isInSlotGraceWindow = Boolean(
    hasStrictSlotTimers &&
      activeSlotState?.status === 'IN_PROGRESS' &&
      rawActiveSlotRemainingSeconds !== null &&
      rawActiveSlotRemainingSeconds <= 0 &&
      rawActiveSlotRemainingSeconds > -5,
  )
  const isActiveSectionLocked = Boolean(
    hasSections &&
      (!activeSectionState ||
        activeSectionState.status !== 'IN_PROGRESS' ||
        (activeSectionRemainingSeconds !== null && activeSectionRemainingSeconds <= 0)),
  )
  const isActiveSlotLocked = Boolean(
    hasStrictSlotTimers &&
      (!activeSlotState ||
        activeSlotState.status !== 'IN_PROGRESS' ||
        (activeSlotRemainingSeconds !== null && activeSlotRemainingSeconds <= 0)),
  )
  const isEffectiveTurnLocked = isActiveSectionLocked || isActiveSlotLocked
  const isInEffectiveGraceWindow = isInSlotGraceWindow || isInSectionGraceWindow
  const isInEffectiveGraceWindowRef = useRef(isInEffectiveGraceWindow)
  useLayoutEffect(() => {
    isInEffectiveGraceWindowRef.current = isInEffectiveGraceWindow
  }, [isInEffectiveGraceWindow])
  const hasDirtyUnfinalizedWritingInView = useMemo(
    () =>
      visibleQuestions.some((q) => {
        if (!isTextWritingQuestion(q)) return false
        const itemIds = q.items && q.items.length > 0 ? q.items.map((item) => item.id) : [null]
        return itemIds.some((itemId) => {
          const tKey = turnKey(q.questionId, 0, itemId)
          const sKey = turnStorageKey(q.questionId, 0, itemId)
          if (recordedTurnKeys[tKey]) return false
          const text = (writingTextsByQuestion[sKey] ?? '').trim()
          if (!text) return false
          return Boolean(writingSaveStatusByQuestion[sKey]?.isDirtyForServer)
        })
      }),
    [recordedTurnKeys, visibleQuestions, writingSaveStatusByQuestion, writingTextsByQuestion],
  )
  const countUnansweredMainForQuestions = useCallback(
    (targetQuestions: WorkstationExamQuestion[]) =>
      targetQuestions.reduce((total, q) => {
        if (isTextWritingQuestion(q)) {
          const itemIds = q.items && q.items.length > 0 ? q.items.map((item) => item.id) : [null]
          const pending = itemIds.filter((itemId) => {
            const tKey = turnKey(q.questionId, 0, itemId)
            const sKey = turnStorageKey(q.questionId, 0, itemId)
            return !recordedTurnKeys[tKey] && !(writingTextsByQuestion[sKey] ?? '').trim()
          }).length
          return total + pending
        }
        if (q.items && q.items.length > 0) {
          const pendingSubItems = q.items.filter(
            (item) => !recordedTurnKeys[turnKey(q.questionId, 0, item.id)],
          ).length
          return total + pendingSubItems
        }
        return total + (recordedTurnKeys[turnKey(q.questionId, 0)] ? 0 : 1)
      }, 0),
    [recordedTurnKeys, writingTextsByQuestion],
  )
  const countUnansweredFollowUpsForQuestions = useCallback(
    (targetQuestions: WorkstationExamQuestion[]) =>
      targetQuestions.reduce((total, q) => {
        const pendingFollowUps = (followUpsByQuestion[q.questionId] ?? []).filter(
          (fu) => !fu.recorded && !recordedTurnKeys[turnKey(q.questionId, fu.followUpIndex)],
        )
        return total + pendingFollowUps.length
      }, 0),
    [followUpsByQuestion, recordedTurnKeys],
  )
  const activeSectionOpenQuestions = useMemo(() => {
    if (!hasSections || !activeSection) return []
    if (!hasStrictSlotTimers) return activeSectionQuestions
    if (allSlotsInActiveSectionFinished) return []
    const finishedSlotIds = new Set(
      activeSectionSlots
        .filter((st) => st.status === 'COMPLETED' || st.status === 'TIMED_OUT')
        .map((st) => st.slotId),
    )
    const finishedSlotOrders = new Set(
      activeSectionSlots
        .filter((st) => st.status === 'COMPLETED' || st.status === 'TIMED_OUT')
        .map((st) => st.slotOrderInSection),
    )
    return activeSectionQuestions.filter((q) => {
      if (q.structureSlotId && finishedSlotIds.has(q.structureSlotId)) return false
      if (
        q.structureSlotId == null &&
        typeof q.slotOrderInSection === 'number' &&
        finishedSlotOrders.has(q.slotOrderInSection)
      ) {
        return false
      }
      return true
    })
  }, [
    activeSection,
    activeSectionQuestions,
    activeSectionSlots,
    allSlotsInActiveSectionFinished,
    hasSections,
    hasStrictSlotTimers,
  ])
  const unansweredMainCountInActiveSection = useMemo(() => {
    if (!hasSections || !activeSection) return 0
    return countUnansweredMainForQuestions(activeSectionOpenQuestions)
  }, [activeSection, activeSectionOpenQuestions, countUnansweredMainForQuestions, hasSections])
  const unansweredFollowUpCountInActiveSection = useMemo(() => {
    if (!hasSections || !activeSection) return 0
    return countUnansweredFollowUpsForQuestions(activeSectionOpenQuestions)
  }, [activeSection, activeSectionOpenQuestions, countUnansweredFollowUpsForQuestions, hasSections])
  const unansweredCountInActiveSection =
    unansweredMainCountInActiveSection + unansweredFollowUpCountInActiveSection
  const unansweredCountInActiveSlot = useMemo(() => {
    if (!hasSections || !activeSection) return 0
    return (
      countUnansweredMainForQuestions(visibleQuestions) +
      countUnansweredFollowUpsForQuestions(visibleQuestions)
    )
  }, [
    activeSection,
    countUnansweredFollowUpsForQuestions,
    countUnansweredMainForQuestions,
    hasSections,
    visibleQuestions,
  ])
  const isLastSection = Boolean(
    hasSections &&
      activeSection &&
      sections[sections.length - 1]?.sectionId === activeSection.sectionId,
  )

  const syncFromServerRef = useRef<
    | ((
        state: {
          violationCount: number
          maxViolations?: number
          lockThreshold?: number
          remainingStrikes?: number
          isLocked: boolean
          eventType?: string
        },
        options?: { allowUnlockReset?: boolean },
      ) => void)
    | null
  >(null)
  const violationRequestSeqRef = useRef(0)
  const appliedViolationSeqRef = useRef(0)
  const ticketLockedLocallyRef = useRef(false)

  const handleKioskViolation = useCallback(
    async (event: KioskViolationEvent) => {
      const activeTicket = ticketRef.current
      if (!activeTicket || ticketLockedLocallyRef.current) return
      const requestSeq = ++violationRequestSeqRef.current
      try {
        const result = await kioskExamService.logAntiCheat(
          {
            ticketId: activeTicket.id,
            shiftId: activeTicket.shiftId,
            eventType: event.eventType,
            severity: event.severity,
            details: event.details,
            clientEventId: event.clientEventId,
          },
          bridge.getKioskHeaders(activeTicket.id),
        )
        const blurCount = deriveServerBlurCount({
          eventType: result.eventType || event.eventType,
          violationCount: result.violationCount,
          lockThreshold: result.lockThreshold,
          remainingStrikes: result.remainingStrikes,
        })
        syncFromServerRef.current?.({
          violationCount: result.violationCount,
          maxViolations: result.maxViolations,
          lockThreshold: result.lockThreshold,
          remainingStrikes: result.remainingStrikes,
          isLocked: result.isLocked,
          eventType: result.eventType || event.eventType,
        })
        if (result.isLocked) {
          ticketLockedLocallyRef.current = true
          appliedViolationSeqRef.current = Math.max(appliedViolationSeqRef.current, requestSeq)
          cancelRecordersRef.current()
          setExamSessionStarted(false)
          setRecordingTurnKey(null)
          stopMicTest()
          mediaCacheRef.current?.revokeAll()
          setCachedMediaUrlByKey({})
          setConfirmEarlyNextOpen(false)
          setConfirmEarlySlotNextOpen(false)
          setConfirmSubmitOpen(false)
          setIsSuspended(true)
          setSecurityWarning(null)
          setTicket((current) =>
            current
              ? {
                  ...current,
                  status: 'LOCKED',
                  isKioskLocked: true,
                  violationCount: Math.max(current.violationCount, blurCount),
                  maxViolations: result.maxViolations,
                  lockThreshold: result.lockThreshold,
                  remainingStrikes: 0,
                }
              : current,
          )
          setError(
            `Vé thi đã bị khóa tự động do vượt quá giới hạn vi phạm quy chế làm bài (${blurCount}/${result.lockThreshold}). Vui lòng liên hệ Giám thị hoặc Cán bộ Khảo thí.`,
          )
        } else {
          if (ticketLockedLocallyRef.current || requestSeq < appliedViolationSeqRef.current) {
            return
          }
          appliedViolationSeqRef.current = requestSeq
          setTicket((current) =>
            current
              ? {
                  ...current,
                  violationCount: Math.max(current.violationCount, blurCount),
                  maxViolations: result.maxViolations,
                  lockThreshold: result.lockThreshold,
                  remainingStrikes: Math.min(current.remainingStrikes, result.remainingStrikes),
                }
              : current,
          )
          if ((result.eventType || event.eventType) === 'WINDOW_BLUR') {
            setSecurityWarning(
              result.remainingStrikes <= 1
                ? `Cảnh báo mất tiêu điểm cuối cùng (${blurCount}/${result.maxViolations}): ${event.details} Rời cửa sổ thêm 1 lần nữa hệ thống sẽ tự động khóa vé.`
                : `Cảnh báo mất tiêu điểm (${blurCount}/${result.maxViolations}): ${event.details} Còn ${result.remainingStrikes} lần nữa (chạm lần thứ ${result.lockThreshold}) hệ thống sẽ tự động khóa vé.`,
            )
          } else {
            setSecurityWarning(
              `Cảnh báo quy chế phòng thi: ${event.details} Hành vi này đã được ghi nhận vào nhật ký giám sát (mất tiêu điểm: ${blurCount}/${result.maxViolations}, còn ${result.remainingStrikes} lần trước khi khóa vé).`,
            )
          }
        }
      } catch (requestError) {
        const code = extractErrorCode(requestError)
        if (code === 'ACTIVE_SESSION_CONFLICT' || code === 'DEVICE_MISMATCH') {
          setNeedsSessionRebind(true)
        }
        setError(`Không thể ghi nhận sự kiện chống gian lận: ${mf04ErrorMessage(requestError)}`)
      }
    },
    [bridge, stopMicTest],
  )

  const kiosk = useKioskLockdown({
    enabled: Boolean(
      isInProgress &&
        !isSuspended &&
        !examTerminatedByServer &&
        !duplicateTabDetected &&
        (isExamSessionActive || hasRecordedAudioBlob),
    ),
    onViolation: handleKioskViolation,
  })

  const isDisciplinaryLocked = isDisciplinaryLockedServer || kiosk.isLocked
  const isTicketLocked = isDisciplinaryLocked
  const hasCheckInPhoto = Boolean(ticket?.hasCheckInPhoto)
  const requireCheckInPhoto = Boolean(ticket?.requireCheckInPhoto)
  const checkInPhotoPolicy =
    ticket?.checkInPhotoPolicy ??
    (requireCheckInPhoto ? 'REQUIRED_PHOTO_ONLY' : 'DISABLED')
  const directCheckInVerificationStatus = ticket?.directCheckInVerificationStatus ?? 'NONE'
  const hasExamStarted = Boolean(ticket?.examStartedAt)
  const cameraUnavailableConfirmed = Boolean(ticketId && cameraFallbackTicketId === ticketId)
  const cameraApiAvailable = isCameraApiAvailable()
  const canProceedCheckInPhoto =
    hasCheckInPhoto ||
    directCheckInVerificationStatus === 'CONFIRMED' ||
    (checkInPhotoPolicy === 'DISABLED' &&
      !requireCheckInPhoto &&
      (cameraUnavailableConfirmed || !cameraApiAvailable))
  const requiresByodCheckIn = Boolean(
    ticket &&
      !isSubmitted &&
      !isDisciplinaryLocked &&
      (!isInProgress ||
        !ticket.deviceId ||
        (ticket.isExamPublished && questions.length === 0) ||
        needsSessionRebind),
  )
  const canViewQuestions = Boolean(
    !requiresByodCheckIn &&
      !isDisciplinaryLocked &&
      !isSubmitted &&
      !examTerminatedByServer &&
      !duplicateTabDetected &&
      (isExamSessionActive || hasRecordedAudioBlob),
  )

  useLayoutEffect(() => {
    syncFromServerRef.current = kiosk.syncFromServer
  }, [kiosk.syncFromServer])

  const transcribeQuestionAudio = useCallback(
    async (
      fullTurnAudio: Blob,
      fileName: string,
      vocabularyHint?: string,
      tailAudio?: Blob | null,
    ) => {
      await new Promise<void>((resolve) => window.setTimeout(resolve, 50))
      const preTranscribedPromises = [...questionSegmentPromisesRef.current]
      questionSegmentPromisesRef.current = []
      const segmentHadErrorBeforeStop = questionSegmentHadErrorRef.current
      questionSegmentHadErrorRef.current = false

      let text = ''
      let timestampsJson: string | null = null
      let hadSegmentDegradation = segmentHadErrorBeforeStop
      if (preTranscribedPromises.length > 0 && !segmentHadErrorBeforeStop) {
        const effectiveTail = tailAudio === undefined ? fullTurnAudio : tailAudio
        let tailFailed = false
        const tailPromise =
          effectiveTail && effectiveTail.size >= 2_048
            ? transcribeSpeech(effectiveTail, { fileName, vocabularyHint })
                .then((res) => {
                  timestampsJson = res.timestampsJson ?? null
                  return res.transcript.trim()
                })
                .catch(() => {
                  tailFailed = true
                  return ''
                })
            : Promise.resolve('')
        const allParts = await Promise.all([...preTranscribedPromises, tailPromise])
        const anySegmentFailed = questionSegmentHadErrorRef.current || tailFailed
        questionSegmentHadErrorRef.current = false
        if (anySegmentFailed) {
          hadSegmentDegradation = true
        } else {
          text = allParts.filter((part) => part.length > 0).join(' ').trim()
        }
      } else if (preTranscribedPromises.length > 0) {
        await Promise.allSettled(preTranscribedPromises)
        questionSegmentHadErrorRef.current = false
      }

      if ((!text || hadSegmentDegradation) && fullTurnAudio.size > 0) {
        const sttResponse = await transcribeSpeech(fullTurnAudio, { fileName, vocabularyHint })
        text = sttResponse.transcript.trim()
        timestampsJson = sttResponse.timestampsJson ?? null
      }

      return { text, timestampsJson, recoveredFromSegmentError: hadSegmentDegradation }
    },
    [],
  )

  const buildQuestionVocabularyHint = useCallback(
    (questionId?: string | null): string | undefined => {
      const targetQuestion = questionId
        ? questions.find((q) => q.questionId === questionId)
        : questions[0]
      if (targetQuestion?.englishStt) return ENGLISH_STT_HINT

      const parts = [
        ticket?.sessionTitle?.trim(),
        targetQuestion?.title?.trim(),
        targetQuestion?.content?.trim(),
      ].filter((part): part is string => Boolean(part))
      return parts.length > 0 ? parts.join(' - ').slice(0, 320) : undefined
    },
    [questions, ticket?.sessionTitle],
  )

  const { syncFromServer } = kiosk

  const hydrateTicketWithServerState = useCallback(
    async (baseTicket: KioskWorkstationTicket): Promise<KioskWorkstationTicket> => {
      let hydrated = baseTicket
      if (typeof kioskExamService.getTicketState === 'function') {
        try {
          const state = await kioskExamService.getTicketState(
            baseTicket.id,
            bridge.getKioskHeaders(baseTicket.id),
          )
          hydrated = {
            ...baseTicket,
            status: state.status,
            isExamPublished: state.isExamPublished ?? baseTicket.isExamPublished,
            isKioskLocked: state.isKioskLocked,
            violationCount: state.violationCount,
            maxViolations: state.maxViolations,
            lockThreshold: state.lockThreshold,
            remainingStrikes: state.remainingStrikes,
            serverNowUtc: state.serverNowUtc,
            deviceId: state.deviceId ?? baseTicket.deviceId,
            deviceLockedAt: state.deviceLockedAt ?? baseTicket.deviceLockedAt,
            deviceUnlockCount: state.deviceUnlockCount,
            followUps: state.followUps.length > 0 ? state.followUps : baseTicket.followUps,
            examDeadlineUtc: state.examDeadlineUtc ?? baseTicket.examDeadlineUtc,
            remainingExamSeconds: state.remainingExamSeconds ?? baseTicket.remainingExamSeconds,
            activeSectionId:
              state.activeSectionId !== undefined
                ? state.activeSectionId
                : baseTicket.activeSectionId,
            sectionStates:
              state.sectionStates && state.sectionStates.length > 0
                ? state.sectionStates
                : baseTicket.sectionStates,
            activeSlotId:
              state.activeSlotId !== undefined ? state.activeSlotId : baseTicket.activeSlotId,
            activeSlotDeadlineUtc:
              state.activeSlotDeadlineUtc !== undefined
                ? state.activeSlotDeadlineUtc
                : baseTicket.activeSlotDeadlineUtc,
            activeSlotRemainingSeconds:
              state.activeSlotRemainingSeconds !== undefined
                ? state.activeSlotRemainingSeconds
                : baseTicket.activeSlotRemainingSeconds,
            slotStates:
              state.slotStates && state.slotStates.length > 0
                ? state.slotStates
                : baseTicket.slotStates,
            submittedQuestionItemIds:
              state.submittedQuestionItemIds && state.submittedQuestionItemIds.length > 0
                ? state.submittedQuestionItemIds
                : baseTicket.submittedQuestionItemIds,
            hasCheckInPhoto: state.hasCheckInPhoto ?? baseTicket.hasCheckInPhoto,
            checkInPhotoCapturedAtUtc:
              state.checkInPhotoCapturedAtUtc !== undefined
                ? state.checkInPhotoCapturedAtUtc
                : baseTicket.checkInPhotoCapturedAtUtc,
            requireCheckInPhoto: state.requireCheckInPhoto ?? baseTicket.requireCheckInPhoto,
            checkInPhotoPolicy: state.checkInPhotoPolicy ?? baseTicket.checkInPhotoPolicy,
            directCheckInVerificationStatus:
              state.directCheckInVerificationStatus ?? baseTicket.directCheckInVerificationStatus,
            directCheckInVerificationRequestedAtUtc:
              state.directCheckInVerificationRequestedAtUtc !== undefined
                ? state.directCheckInVerificationRequestedAtUtc
                : baseTicket.directCheckInVerificationRequestedAtUtc,
            directCheckInVerificationConfirmedAtUtc:
              state.directCheckInVerificationConfirmedAtUtc !== undefined
                ? state.directCheckInVerificationConfirmedAtUtc
                : baseTicket.directCheckInVerificationConfirmedAtUtc,
            examStartedAt:
              state.examStartedAt !== undefined ? state.examStartedAt : baseTicket.examStartedAt,
            isSuspended: state.isSuspended ?? baseTicket.isSuspended,
          }
        } catch {
          // Giữ dữ liệu đã có từ getCurrentTicket nếu endpoint state chưa sẵn sàng.
        }
      }

      syncServerClock(hydrated.serverNowUtc)

      const submittedFromServer = isSubmittedTicketStatus(
        hydrated.status,
        hydrated.isSuspended,
        hydrated.isKioskLocked,
      )
      const lockedFromServer = isDisciplinaryLockedTicket(
        hydrated.status,
        hydrated.isKioskLocked,
        hydrated.isSuspended,
      )
      ticketLockedLocallyRef.current = lockedFromServer
      if (!lockedFromServer) {
        appliedViolationSeqRef.current = violationRequestSeqRef.current
      } else {
        mediaCacheRef.current?.revokeAll()
        setCachedMediaUrlByKey({})
      }
      syncFromServer(
        {
          violationCount: hydrated.violationCount,
          maxViolations: hydrated.maxViolations,
          lockThreshold: hydrated.lockThreshold,
          remainingStrikes: hydrated.remainingStrikes,
          isLocked: lockedFromServer,
        },
        { allowUnlockReset: true },
      )
      setIsSuspended(lockedFromServer)
      if (submittedFromServer) {
        setExamSessionStarted(false)
        setExamTerminatedByServer(false)
        setConfirmEarlyNextOpen(false)
        setConfirmEarlySlotNextOpen(false)
        setConfirmSubmitOpen(false)
        pendingSubmitRetryRef.current = false
        if (currentUserId) {
          bridge.clearDraft(officialExamSessionDraftKey(currentUserId, hydrated.id))
          bridge.clearDraft(officialExamNotepadDraftKey(currentUserId, hydrated.id))
        }
        void clearWritingDraftsForTicketLocal(hydrated.id)
        mediaCacheRef.current?.revokeAll()
        setCachedMediaUrlByKey({})
        bridge.clearSessionToken(hydrated.id)
      } else if (hydrated.questions.some(isTextWritingQuestion)) {
        const localDrafts = await listWritingDraftsForTicketLocal(
          hydrated.id,
          currentUserId ?? undefined,
        ).catch(() => [])
        const localByStorageKey = new Map(
          localDrafts.map((item) => [
            turnStorageKey(item.questionId, 0, item.questionItemId ?? null),
            item,
          ]),
        )
        const nextWritingTexts: Record<string, string> = {}
        const nextWritingStatuses: Record<string, WritingAutoSaveStatus> = {}
        const nextFinalizedWritingKeys: Record<string, boolean> = {}

        for (const q of hydrated.questions) {
          if (!isTextWritingQuestion(q)) continue
          const writingTargets =
            q.items && q.items.length > 0
              ? q.items.map((item) => ({
                  itemId: item.id as string | null,
                  serverDraft: item.savedWritingDraft ?? null,
                }))
              : [{ itemId: null as string | null, serverDraft: q.savedWritingDraft ?? null }]

          for (const target of writingTargets) {
            const sKey = turnStorageKey(q.questionId, 0, target.itemId)
            const tKey = turnKey(q.questionId, 0, target.itemId)
            const serverDraft = target.serverDraft
            const serverIsFinalized = isWritingDraftFinalized(serverDraft)
            const localDraft = localByStorageKey.get(sKey) ?? null
            const serverVer = serverDraft?.draftVersion ?? 0
            const localVer = localDraft?.draftVersion ?? 0
            const serverText = serverDraft?.writtenAnswerText ?? ''
            const serverHash = serverText ? computeWritingContentHash(serverText) : ''

            if (serverIsFinalized) {
              nextFinalizedWritingKeys[tKey] = true
            }

            const localHasUnsyncedChanges = Boolean(
              !serverIsFinalized &&
                localDraft &&
                (localVer > serverVer ||
                  (localVer === serverVer &&
                    localDraft.contentHash !== serverHash &&
                    (localDraft.syncedToServerVersion === undefined ||
                      localDraft.syncedToServerVersion === null ||
                      localDraft.syncedToServerVersion < localVer))),
            )

            if (localDraft && localHasUnsyncedChanges) {
              nextWritingTexts[sKey] = localDraft.writtenAnswerText
              writingTextsRef.current[sKey] = localDraft.writtenAnswerText
              writingVersionRef.current[sKey] = Math.max(serverVer, localVer)
              writingSyncedHashRef.current[sKey] = serverHash
              nextWritingStatuses[sKey] = {
                localSavedAt: localDraft.updatedAt,
                serverSavedAt: serverDraft?.savedAt ?? null,
                serverVersion: serverVer,
                isDirtyForServer: localDraft.contentHash !== serverHash,
                isSyncing: false,
                syncError: null,
              }
            } else if (serverDraft) {
              nextWritingTexts[sKey] = serverText
              writingTextsRef.current[sKey] = serverText
              writingVersionRef.current[sKey] = serverVer
              writingSyncedHashRef.current[sKey] = serverHash
              nextWritingStatuses[sKey] = {
                localSavedAt: localDraft?.updatedAt ?? serverDraft.savedAt,
                serverSavedAt: serverDraft.savedAt,
                serverVersion: serverVer,
                isDirtyForServer: false,
                isSyncing: false,
                syncError: null,
              }
            } else if (localDraft) {
              nextWritingTexts[sKey] = localDraft.writtenAnswerText
              writingTextsRef.current[sKey] = localDraft.writtenAnswerText
              writingVersionRef.current[sKey] = localVer
              writingSyncedHashRef.current[sKey] = ''
              nextWritingStatuses[sKey] = {
                localSavedAt: localDraft.updatedAt,
                serverSavedAt: null,
                serverVersion: 0,
                isDirtyForServer: Boolean(localDraft.writtenAnswerText.trim()),
                isSyncing: false,
                syncError: null,
              }
            }
          }
        }

        if (Object.keys(nextWritingTexts).length > 0) {
          setWritingTextsByQuestion((current) => ({ ...current, ...nextWritingTexts }))
        }
        if (Object.keys(nextWritingStatuses).length > 0) {
          setWritingSaveStatusByQuestion((current) => ({ ...current, ...nextWritingStatuses }))
        }
        if (Object.keys(nextFinalizedWritingKeys).length > 0) {
          recordedTurnKeysRef.current = {
            ...recordedTurnKeysRef.current,
            ...nextFinalizedWritingKeys,
          }
          setRecordedTurnKeys((current) => ({ ...current, ...nextFinalizedWritingKeys }))
        }
      }

      if (hydrated.followUps.length > 0) {
        const nextRecordedKeys: Record<string, boolean> = {}
        const nextMainSubmissionIds: Record<string, string> = {}
        const nextHydratedTranscripts: Record<string, string> = {}
        const byQuestion = new Map<string, WorkstationFollowUpItem[]>()

        for (const item of hydrated.followUps) {
          const list = byQuestion.get(item.examQuestionId) ?? []
          list.push(item)
          byQuestion.set(item.examQuestionId, list)
        }

        const groupedFollowUps: Record<string, FollowUpTurnState[]> = {}
        for (const [questionId, items] of byQuestion.entries()) {
          const sortedItems = [...items].sort((a, b) => a.followUpIndex - b.followUpIndex)
          const recordedIndices = new Set<number>()
          const turns: FollowUpTurnState[] = []

          for (const item of sortedItems) {
            const isSaved = Boolean(
              item.audioObjectKey ||
                item.audioR2Url ||
                item.audioHashSha256 ||
                item.transcriptWhisper ||
                item.submissionId,
            )
            const itemId = item.questionItemId ?? null
            const savedTranscript = item.transcriptWhisper?.trim() ?? ''
            if (item.followUpIndex === 0) {
              if (isSaved) {
                nextRecordedKeys[turnKey(questionId, 0, itemId)] = true
                if (!itemId) {
                  nextMainSubmissionIds[questionId] = item.submissionId
                  recordedIndices.add(0)
                }
                if (savedTranscript) {
                  nextHydratedTranscripts[turnStorageKey(questionId, 0, itemId)] = savedTranscript
                }
              }
            } else if (item.followUpIndex > 0) {
              if (isSaved) {
                nextRecordedKeys[turnKey(questionId, item.followUpIndex)] = true
                recordedIndices.add(item.followUpIndex)
                if (savedTranscript) {
                  nextHydratedTranscripts[turnKey(questionId, item.followUpIndex)] = savedTranscript
                }
              }
              turns.push({
                followUpIndex: item.followUpIndex,
                parentSubmissionId:
                  item.parentSubmissionId ?? nextMainSubmissionIds[questionId] ?? '',
                prompt: item.followUpPrompt ?? '',
                submissionId: item.submissionId,
                recorded: isSaved,
              })
            }
          }

          for (const item of sortedItems) {
            const generatedPrompt = item.generatedFollowUpPrompt?.trim()
            if (!generatedPrompt) continue
            const nextIndex = item.followUpIndex + 1
            if (recordedIndices.has(nextIndex)) continue
            if (turns.some((turn) => turn.followUpIndex === nextIndex)) continue
            turns.push({
              followUpIndex: nextIndex,
              parentSubmissionId: item.submissionId,
              prompt: generatedPrompt,
              submissionId: null,
              recorded: false,
            })
          }

          if (turns.length > 0) {
            groupedFollowUps[questionId] = turns.sort(
              (a, b) => a.followUpIndex - b.followUpIndex,
            )
          }
        }

        if (Object.keys(nextRecordedKeys).length > 0) {
          setRecordedTurnKeys((current) => ({ ...current, ...nextRecordedKeys }))
        }
        if (Object.keys(nextMainSubmissionIds).length > 0) {
          setMainSubmissionIdsByQuestion((current) => ({ ...current, ...nextMainSubmissionIds }))
        }
        if (Object.keys(groupedFollowUps).length > 0) {
          setFollowUpsByQuestion((current) => ({ ...current, ...groupedFollowUps }))
        }
        if (Object.keys(nextHydratedTranscripts).length > 0) {
          setAnswers((current) => {
            const merged = { ...current }
            for (const [k, v] of Object.entries(nextHydratedTranscripts)) {
              if (!merged[k]?.trim()) merged[k] = v
            }
            return merged
          })
          setVoiceBaselinesByQuestion((current) => {
            const merged = { ...current }
            for (const [k, v] of Object.entries(nextHydratedTranscripts)) {
              if (!merged[k]?.trim()) merged[k] = v
            }
            return merged
          })
        }
      }

      const submittedItemIdSet = new Set(
        (hydrated.submittedQuestionItemIds ?? []).filter(
          (id): id is string => typeof id === 'string' && id.trim().length > 0,
        ),
      )
      if (submittedItemIdSet.size > 0) {
        const nextSubItemKeys: Record<string, boolean> = {}
        for (const q of hydrated.questions) {
          for (const subItem of q.items ?? []) {
            if (submittedItemIdSet.has(subItem.id)) {
              nextSubItemKeys[turnKey(q.questionId, 0, subItem.id)] = true
            }
          }
        }
        if (Object.keys(nextSubItemKeys).length > 0) {
          setRecordedTurnKeys((current) => ({ ...current, ...nextSubItemKeys }))
        }
      }

      const ticketChanged =
        hydratedTicketIdRef.current !== null && hydratedTicketIdRef.current !== hydrated.id
      hydratedTicketIdRef.current = hydrated.id
      if (ticketChanged) {
        clearAllLocalTakes()
      }

      const nextServerCounts: Record<string, number> = {}
      const nextFinalized: Record<string, boolean> = {}
      const nextSelectedTakes: Record<string, number> = {}
      const nextPlaybackUrls: Record<string, string | null> = {}
      const nextServerTakes: Record<string, KioskRecordingTakeDto[]> = {}
      const nextRecordedFromStates: Record<string, boolean> = {}
      for (const q of hydrated.questions) {
        for (const rs of q.recordingStates ?? []) {
          const k = turnKey(q.questionId, 0, rs.questionItemId ?? null)
          nextServerCounts[k] = rs.recordingCount
          nextFinalized[k] = Boolean(rs.isFinalized)
          nextSelectedTakes[k] = rs.selectedTakeNumber || rs.recordingCount || 1
          nextPlaybackUrls[k] = rs.playbackUrl ?? null
          const normalizedTakes = Array.isArray(rs.takes)
            ? rs.takes
                .filter((take) => typeof take.takeNumber === 'number' && take.takeNumber >= 1)
                .map((take) => ({
                  takeNumber: take.takeNumber,
                  playbackUrl: take.playbackUrl ?? null,
                }))
                .sort((left, right) => left.takeNumber - right.takeNumber)
            : []
          if (normalizedTakes.length > 0) {
            nextServerTakes[k] = normalizedTakes
          } else if (rs.recordingCount > 0) {
            nextServerTakes[k] = Array.from({ length: rs.recordingCount }, (_, idx) => {
              const takeNumber = idx + 1
              return {
                takeNumber,
                playbackUrl: takeNumber === nextSelectedTakes[k] ? (rs.playbackUrl ?? null) : null,
              }
            })
          }
          if (rs.recordingCount > 0) nextRecordedFromStates[k] = true
        }
      }
      serverRecordingCountByKeyRef.current = nextServerCounts
      setServerRecordingCountByKey(nextServerCounts)
      setRecordingFinalizedByKey(nextFinalized)
      serverTakesByKeyRef.current = nextServerTakes
      setServerTakesByKey(nextServerTakes)
      setServerPlaybackUrlByKey(nextPlaybackUrls)
      const mergedSelectedTakes: Record<string, number> = { ...nextSelectedTakes }
      if (!ticketChanged) {
        for (const [k, takes] of Object.entries(localTakesByKeyRef.current)) {
          if (takes.length > 0 && selectedTakeByKeyRef.current[k] != null) {
            mergedSelectedTakes[k] = selectedTakeByKeyRef.current[k]
          }
        }
      }
      selectedTakeByKeyRef.current = mergedSelectedTakes
      setSelectedTakeByKey(mergedSelectedTakes)
      if (Object.keys(nextRecordedFromStates).length > 0) {
        setRecordedTurnKeys((current) => ({ ...current, ...nextRecordedFromStates }))
      }

      return hydrated
    },
    [bridge, clearAllLocalTakes, currentUserId, syncFromServer, syncServerClock],
  )

  useEffect(() => {
    void clearDraftsForOtherUsers(currentUserId)
  }, [currentUserId])

  useEffect(() => {
    mountedRef.current = true
    const timer = window.setTimeout(() => {
      void (async () => {
        setLoading(true)
        setError(null)
        setTicketLoadErrorStatus(null)
        try {
          const currentTicket = await kioskExamService.getCurrentTicket(bridge.getKioskHeaders())
          const hydrated = await hydrateTicketWithServerState(currentTicket)
          if (!mountedRef.current) return
          setTicket(hydrated)
          setTicketLoadErrorStatus(null)

          if (hydrated.status === 'IN_PROGRESS' && user?.id) {
            const parsedDraft = bridge.loadDraft<{
              answers?: Record<string, string>
              timestamps?: Record<string, string | null>
              voiceBaselines?: Record<string, string>
              bufferDeadlines?: Record<string, number>
            }>(officialExamSessionDraftKey(user.id, hydrated.id))
            if (parsedDraft) {
              if (parsedDraft.answers && typeof parsedDraft.answers === 'object') {
                const draftAnswers = parsedDraft.answers
                setAnswers((current) => {
                  const merged: Record<string, string> = { ...draftAnswers }
                  for (const [k, v] of Object.entries(current)) {
                    if (v.trim()) merged[k] = v
                  }
                  return merged
                })
              }
              if (parsedDraft.timestamps && typeof parsedDraft.timestamps === 'object') {
                const draftTimestamps = parsedDraft.timestamps
                setTimestampsByQuestion((current) => ({ ...draftTimestamps, ...current }))
              }
              if (parsedDraft.voiceBaselines && typeof parsedDraft.voiceBaselines === 'object') {
                const draftBaselines = parsedDraft.voiceBaselines
                setVoiceBaselinesByQuestion((current) => {
                  const merged: Record<string, string> = { ...draftBaselines }
                  for (const [k, v] of Object.entries(current)) {
                    if (v.trim()) merged[k] = v
                  }
                  return merged
                })
              }
              if (parsedDraft.bufferDeadlines && typeof parsedDraft.bufferDeadlines === 'object') {
                const draftDeadlines = parsedDraft.bufferDeadlines
                setBufferDeadlinesByQuestion((current) => ({ ...draftDeadlines, ...current }))
              }
            }
            const parsedNotepads = bridge.loadDraft<Record<string, string>>(
              officialExamNotepadDraftKey(user.id, hydrated.id),
            )
            if (parsedNotepads && typeof parsedNotepads === 'object') {
              setNotepadsByQuestion(parsedNotepads)
            }
          }
        } catch (requestError) {
          if (mountedRef.current) {
            setTicketLoadErrorStatus(extractErrorHttpStatus(requestError))
            setError(mf04ErrorMessage(requestError))
          }
        } finally {
          if (mountedRef.current) setLoading(false)
        }
      })()
    }, 0)

    const turnBlobsMap = recordedTurnBlobsRef.current
    const writingTimersMap = writingLocalTimersRef.current
    const writingTextsMap = writingTextsRef.current
    const writingStartedAtMap = writingStartedAtRef.current
    const writingVersionMap = writingVersionRef.current
    return () => {
      window.clearTimeout(timer)
      if (saveDraftTimerRef.current !== null) {
        window.clearTimeout(saveDraftTimerRef.current)
        saveDraftTimerRef.current = null
        const pendingDraft = draftFlushPayloadRef.current
        if (pendingDraft) {
          bridge.saveDraft(pendingDraft.key, pendingDraft.payload)
        }
      }
      const activeTicketOnUnmount = ticketRef.current
      for (const [sKey, timerId] of writingTimersMap.entries()) {
        window.clearTimeout(timerId)
        const pendingText = writingTextsMap[sKey] ?? ''
        if (activeTicketOnUnmount && pendingText.trim()) {
          const parsed = sKey.includes('::')
            ? parseTurnKey(sKey)
            : { questionId: sKey, questionItemId: null as string | null }
          const startedAt = writingStartedAtMap[sKey] ?? recordingStartedAtRef.current
          const elapsedSec = startedAt ? Math.max(1, Math.round((Date.now() - startedAt) / 1000)) : 1
          void saveWritingDraftLocal({
            userId: currentUserId,
            ticketId: activeTicketOnUnmount.id,
            questionId: parsed.questionId,
            questionItemId: parsed.questionItemId,
            writtenAnswerText: pendingText,
            draftVersion: writingVersionMap[sKey] ?? 0,
            contentHash: computeWritingContentHash(pendingText),
            timeSpentSeconds: elapsedSec,
          })
        }
      }
      writingTimersMap.clear()
      mediaCacheRef.current?.revokeAll()
      mountedRef.current = false
      stopMicTest()
      turnBlobsMap.clear()
      recordedExamAudioRef.current = null
    }
  }, [bridge, currentUserId, hydrateTicketWithServerState, stopMicTest, user?.id])

  const mediaDescriptors = useMemo(() => collectTicketMediaDescriptors(ticket), [ticket])
  const mediaDescriptorsRef = useRef(mediaDescriptors)
  useLayoutEffect(() => {
    mediaDescriptorsRef.current = mediaDescriptors
  }, [mediaDescriptors])
  const mediaDescriptorsKey = useMemo(
    () => mediaDescriptors.map((item) => `${item.objectKey}::${item.downloadUrl}`).join('|'),
    [mediaDescriptors],
  )

  useEffect(() => {
    const descriptors = mediaDescriptorsRef.current
    if (!ticketId || isSubmitted || isDisciplinaryLocked || !mediaDescriptorsKey || descriptors.length === 0) {
      return
    }
    if (skipNextMediaPreloadKeyRef.current === mediaDescriptorsKey) {
      skipNextMediaPreloadKeyRef.current = null
      return
    }
    const controller = new AbortController()
    const cache = getMediaCache()
    setMediaPreloadState((prev) => ({
      status: 'loading',
      total: descriptors.length,
      loaded: prev.loaded,
      failedCount: 0,
    }))
    void cache.preloadDescriptors(descriptors, controller.signal).then((summary) => {
      if (controller.signal.aborted || !mountedRef.current) return
      setCachedMediaUrlByKey(summary.urlByObjectKey)
      setMediaPreloadState({
        status: summary.failedKeys.length > 0 ? 'error' : 'ready',
        total: summary.total,
        loaded: summary.loaded,
        failedCount: summary.failedKeys.length,
      })
    })
    return () => {
      controller.abort()
    }
  }, [getMediaCache, isDisciplinaryLocked, isSubmitted, mediaDescriptorsKey, ticketId])

  const handleRefreshMediaUrls = useCallback(async () => {
    const activeTicket = ticketRef.current
    if (!activeTicket || typeof kioskExamService.refreshMediaUrls !== 'function') return
    setIsRefreshingMedia(true)
    try {
      const refreshed = await kioskExamService.refreshMediaUrls(
        activeTicket.id,
        bridge.getKioskHeaders(activeTicket.id),
      )
      syncServerClock(refreshed.serverUtcNow)
      const nextDescriptors = descriptorsFromMediaPreCache(refreshed.mediaPreCache)
      const stagingCache = new KioskMediaCache()
      const summary = await stagingCache.preloadDescriptors(nextDescriptors, { force: true })
      if (!mountedRef.current) {
        stagingCache.revokeAll()
        return
      }
      const updatedTicketPreview: KioskWorkstationTicket = {
        ...activeTicket,
        mediaPreCache: refreshed.mediaPreCache,
      }
      skipNextMediaPreloadKeyRef.current = collectTicketMediaDescriptors(updatedTicketPreview)
        .map((item) => `${item.objectKey}::${item.downloadUrl}`)
        .join('|')
      const previousCache = mediaCacheRef.current
      mediaCacheRef.current = stagingCache
      const rejectedUnsafeCount = Math.max(0, refreshed.mediaPreCache.length - nextDescriptors.length)
      const effectiveTotal = Math.max(summary.total, refreshed.mediaPreCache.length)
      const effectiveFailedCount = summary.failedKeys.length + rejectedUnsafeCount
      setTicket((prev) =>
        prev && prev.id === activeTicket.id
          ? {
              ...prev,
              mediaPreCache: refreshed.mediaPreCache,
            }
          : prev,
      )
      setCachedMediaUrlByKey(summary.urlByObjectKey)
      setMediaPreloadState({
        status: effectiveFailedCount > 0 ? 'error' : 'ready',
        total: effectiveTotal,
        loaded: summary.loaded,
        failedCount: effectiveFailedCount,
      })
      previousCache?.revokeAll()
      if (effectiveFailedCount === 0 && summary.total > 0) {
        setNotice(`Đã tải lại và lưu sẵn ${summary.loaded}/${summary.total} tệp nghe cục bộ.`)
      }
    } catch (refreshError) {
      if (mountedRef.current) {
        setError(mf04ErrorMessage(refreshError))
      }
    } finally {
      if (mountedRef.current) {
        setIsRefreshingMedia(false)
      }
    }
  }, [bridge, syncServerClock])

  const handleConsumeAudioPlay = useCallback(
    async (slotId: string): Promise<boolean> => {
      const activeTicket = ticketRef.current
      if (
        !activeTicket ||
        !slotId ||
        consumingAudioSlotRef.current === slotId ||
        typeof kioskExamService.consumeAudioPlay !== 'function'
      ) {
        return false
      }
      consumingAudioSlotRef.current = slotId
      setConsumingAudioSlotId(slotId)
      setError(null)
      const buildLazySlotState = (
        prev: KioskWorkstationTicket,
        targetSlotId: string,
        patch: Pick<
          KioskSlotStateDto,
          'audioPlayCount' | 'maxAudioPlays' | 'remainingAudioPlays' | 'lastAudioPlayedAt'
        >,
      ): KioskSlotStateDto => {
        const matchedQuestion = prev.questions.find((q) => q.structureSlotId === targetSlotId)
        const sectionId = matchedQuestion?.sectionId ?? prev.activeSectionId ?? ''
        const matchedSectionState = (prev.sectionStates ?? []).find(
          (st) => st.sectionId === sectionId,
        )
        return {
          slotStateId: `lazy-${targetSlotId}`,
          sectionStateId: matchedSectionState?.sectionStateId ?? '',
          slotId: targetSlotId,
          sectionId,
          slotOrderInSection: matchedQuestion?.slotOrderInSection ?? 1,
          status: 'IN_PROGRESS',
          allocatedSeconds: matchedQuestion?.durationSeconds ?? null,
          carryOverSeconds: 0,
          startedAt: prev.serverNowUtc,
          deadlineUtc: null,
          completedAt: null,
          completionReason: null,
          unusedSecondsCarriedOut: 0,
          remainingSeconds: 0,
          audioPlayCount: patch.audioPlayCount,
          maxAudioPlays: patch.maxAudioPlays,
          remainingAudioPlays: patch.remainingAudioPlays,
          lastAudioPlayedAt: patch.lastAudioPlayedAt,
        }
      }
      try {
        const existingAttemptId = audioAttemptIdsBySlotRef.current.get(slotId)
        const clientAttemptId = existingAttemptId ?? generateSafeUuidV4()
        if (clientAttemptId && !existingAttemptId) {
          audioAttemptIdsBySlotRef.current.set(slotId, clientAttemptId)
        }
        const res = await kioskExamService.consumeAudioPlay(
          activeTicket.id,
          slotId,
          clientAttemptId ? { clientAttemptId } : {},
          bridge.getKioskHeaders(activeTicket.id),
        )
        audioAttemptIdsBySlotRef.current.delete(slotId)
        setTicket((prev) => {
          if (!prev || prev.id !== activeTicket.id) return prev
          const existing = prev.slotStates ?? []
          const exists = existing.some((st) => st.slotId === res.slotId)
          const updatedSlots = exists
            ? existing.map((st) =>
                st.slotId === res.slotId
                  ? {
                      ...st,
                      audioPlayCount: res.audioPlayCount,
                      maxAudioPlays: res.maxAudioPlays,
                      remainingAudioPlays: res.remainingAudioPlays,
                      lastAudioPlayedAt: res.lastAudioPlayedAt,
                    }
                  : st,
              )
            : [
                ...existing,
                buildLazySlotState(prev, res.slotId, {
                  audioPlayCount: res.audioPlayCount,
                  maxAudioPlays: res.maxAudioPlays,
                  remainingAudioPlays: res.remainingAudioPlays,
                  lastAudioPlayedAt: res.lastAudioPlayedAt,
                }),
              ]
          return { ...prev, slotStates: updatedSlots }
        })
        return true
      } catch (playError) {
        const code = extractErrorCode(playError)
        const httpStatus = extractErrorHttpStatus(playError)
        const isDeterministic4xx =
          httpStatus !== null &&
          httpStatus >= 400 &&
          httpStatus < 500 &&
          httpStatus !== 408 &&
          httpStatus !== 429
        if (
          isDeterministic4xx ||
          code === 'AUDIO_PLAY_LIMIT_EXCEEDED' ||
          code === 'SLOT_LOCKED' ||
          code === 'SECTION_LOCKED'
        ) {
          audioAttemptIdsBySlotRef.current.delete(slotId)
        }
        if (code === 'AUDIO_PLAY_LIMIT_EXCEEDED') {
          setTicket((prev) => {
            if (!prev || prev.id !== activeTicket.id) return prev
            const existing = prev.slotStates ?? []
            const exists = existing.some((st) => st.slotId === slotId)
            const matchedQuestion = prev.questions.find((q) => q.structureSlotId === slotId)
            const fallbackMaxPlays = matchedQuestion?.maxAudioPlays ?? 1
            const updatedSlots = exists
              ? existing.map((st) =>
                  st.slotId === slotId
                    ? {
                        ...st,
                        audioPlayCount: st.maxAudioPlays ?? fallbackMaxPlays,
                        maxAudioPlays: st.maxAudioPlays ?? fallbackMaxPlays,
                        remainingAudioPlays: 0,
                      }
                    : st,
                )
              : [
                  ...existing,
                  buildLazySlotState(prev, slotId, {
                    audioPlayCount: fallbackMaxPlays,
                    maxAudioPlays: fallbackMaxPlays,
                    remainingAudioPlays: 0,
                    lastAudioPlayedAt: new Date().toISOString(),
                  }),
                ]
            return {
              ...prev,
              slotStates: updatedSlots,
            }
          })
        } else if (code === 'SLOT_LOCKED' || code === 'SECTION_LOCKED') {
          if (code === 'SLOT_LOCKED') slotLockedErrorActiveRef.current = true
          else sectionLockedErrorActiveRef.current = true
          setError(mf04ErrorMessage(playError))
          void refreshTicketRef.current?.({ preserveError: true })
          return false
        }
        setError(mf04ErrorMessage(playError))
        return false
      } finally {
        consumingAudioSlotRef.current = null
        setConsumingAudioSlotId(null)
      }
    },
    [bridge],
  )

  const handleChangeNotepad = useCallback(
    (questionId: string, nextValue: string) => {
      setNotepadsByQuestion((current) => {
        const updated = { ...current, [questionId]: nextValue }
        const activeTicket = ticketRef.current
        if (currentUserId && activeTicket) {
          bridge.saveDraft(officialExamNotepadDraftKey(currentUserId, activeTicket.id), updated)
        }
        return updated
      })
    },
    [bridge, currentUserId],
  )

  const draftTicketId = ticket?.id ?? null
  const draftTicketStatus = ticket?.status ?? null

  useEffect(() => {
    if (!draftTicketId || draftTicketStatus !== 'IN_PROGRESS' || !currentUserId) {
      draftFlushPayloadRef.current = null
      lastDraftScopeKeyRef.current = null
      return
    }
    const scopeKey = officialExamSessionDraftKey(currentUserId, draftTicketId)
    const payload = {
      answers,
      timestamps: timestampsByQuestion,
      voiceBaselines: voiceBaselinesByQuestion,
      bufferDeadlines: bufferDeadlinesByQuestion,
    }
    draftFlushPayloadRef.current = { key: scopeKey, payload }
    if (saveDraftTimerRef.current !== null) {
      window.clearTimeout(saveDraftTimerRef.current)
      saveDraftTimerRef.current = null
    }
    if (lastDraftScopeKeyRef.current !== scopeKey) {
      lastDraftScopeKeyRef.current = scopeKey
      bridge.saveDraft(scopeKey, payload)
      return
    }
    saveDraftTimerRef.current = window.setTimeout(() => {
      saveDraftTimerRef.current = null
      bridge.saveDraft(scopeKey, payload)
    }, 300)
    return () => {
      if (saveDraftTimerRef.current !== null) {
        window.clearTimeout(saveDraftTimerRef.current)
        saveDraftTimerRef.current = null
      }
    }
  }, [
    answers,
    bridge,
    bufferDeadlinesByQuestion,
    currentUserId,
    draftTicketId,
    draftTicketStatus,
    timestampsByQuestion,
    voiceBaselinesByQuestion,
  ])

  const getWritingElapsedSeconds = useCallback((storageKey: string) => {
    const startedAt = writingStartedAtRef.current[storageKey] ?? recordingStartedAtRef.current
    if (!startedAt) return 1
    return Math.max(1, Math.round((Date.now() - startedAt) / 1000))
  }, [])

  const persistWritingDraftLocally = useCallback(
    async (
      questionId: string,
      text: string,
      syncedVersion?: number,
      questionItemId: string | null = null,
    ) => {
      const activeTicket = ticketRef.current
      if (!activeTicket) return
      const sKey = turnStorageKey(questionId, 0, questionItemId)
      const contentHash = computeWritingContentHash(text)
      const currentVersion = writingVersionRef.current[sKey] ?? 0
      const saved = await saveWritingDraftLocal({
        userId: currentUserId,
        ticketId: activeTicket.id,
        questionId,
        questionItemId,
        writtenAnswerText: text,
        draftVersion: currentVersion,
        contentHash,
        timeSpentSeconds: getWritingElapsedSeconds(sKey),
        ...(syncedVersion !== undefined ? { syncedToServerVersion: syncedVersion } : {}),
      })
      if (!mountedRef.current) return
      setWritingSaveStatusByQuestion((current) => {
        const prev = current[sKey] ?? DEFAULT_WRITING_SAVE_STATUS
        return {
          ...current,
          [sKey]: {
            ...prev,
            localSavedAt: saved.updatedAt,
          },
        }
      })
    },
    [currentUserId, getWritingElapsedSeconds],
  )

  const waitForInFlightWritingSync = useCallback(async (storageKey: string): Promise<void> => {
    const inFlight = writingSyncPromisesRef.current.get(storageKey)
    if (!inFlight) return
    await inFlight.catch(() => false)
  }, [])

  const handleWritingTextChange = useCallback(
    (questionId: string, nextText: string, questionItemId: string | null = null) => {
      const sKey = turnStorageKey(questionId, 0, questionItemId)
      if (!writingStartedAtRef.current[sKey]) {
        writingStartedAtRef.current[sKey] = Date.now()
      }
      writingTextsRef.current[sKey] = nextText
      setWritingTextsByQuestion((current) => ({ ...current, [sKey]: nextText }))

      const nextHash = nextText ? computeWritingContentHash(nextText) : ''
      const isDirty = Boolean(nextText.trim()) && nextHash !== (writingSyncedHashRef.current[sKey] ?? '')
      setWritingSaveStatusByQuestion((current) => {
        const prev = current[sKey] ?? DEFAULT_WRITING_SAVE_STATUS
        return {
          ...current,
          [sKey]: {
            ...prev,
            isDirtyForServer: isDirty,
            syncError: null,
          },
        }
      })

      const existingTimer = writingLocalTimersRef.current.get(sKey)
      if (existingTimer !== undefined) {
        window.clearTimeout(existingTimer)
      }
      const nextTimer = window.setTimeout(() => {
        writingLocalTimersRef.current.delete(sKey)
        void persistWritingDraftLocally(
          questionId,
          writingTextsRef.current[sKey] ?? '',
          undefined,
          questionItemId,
        )
      }, WRITING_LOCAL_DEBOUNCE_MS)
      writingLocalTimersRef.current.set(sKey, nextTimer)
    },
    [persistWritingDraftLocally],
  )

  const syncWritingDraftToServer = useCallback(
    async (
      questionId: string,
      options?: { force?: boolean; questionItemId?: string | null },
    ): Promise<boolean> => {
      const activeTicket = ticketRef.current
      const questionItemId = options?.questionItemId ?? null
      const sKey = turnStorageKey(questionId, 0, questionItemId)
      const mainKey = turnKey(questionId, 0, questionItemId)
      if (
        !activeTicket ||
        !isInProgress ||
        isSubmitted ||
        isDisciplinaryLocked ||
        recordedTurnKeysRef.current[mainKey] ||
        writingSyncingKeysRef.current.has(sKey) ||
        writingSyncPromisesRef.current.has(sKey) ||
        typeof kioskExamService.saveWritingDraft !== 'function'
      ) {
        return false
      }
      const text = writingTextsRef.current[sKey] ?? ''
      if (!text.trim()) return false

      const contentHash = computeWritingContentHash(text)
      if (!options?.force && contentHash === (writingSyncedHashRef.current[sKey] ?? '')) {
        return false
      }

      const nextVersion = Math.max(1, (writingVersionRef.current[sKey] ?? 0) + 1)
      writingSyncingKeysRef.current.add(sKey)
      setWritingSaveStatusByQuestion((current) => ({
        ...current,
        [sKey]: {
          ...(current[sKey] ?? DEFAULT_WRITING_SAVE_STATUS),
          isSyncing: true,
          syncError: null,
        },
      }))

      let syncTask: Promise<boolean> | null = null
      syncTask = (async (): Promise<boolean> => {
        try {
          const res = await kioskExamService.saveWritingDraft(
            activeTicket.id,
            questionId,
            {
              questionItemId,
              writtenAnswerText: text,
              draftVersion: nextVersion,
              timeSpentSeconds: getWritingElapsedSeconds(sKey),
              contentHash,
            },
            bridge.getKioskHeaders(activeTicket.id),
          )
          const resolvedVersion = Math.max(nextVersion, res.draftVersion)
          writingVersionRef.current[sKey] = resolvedVersion
          writingSyncedHashRef.current[sKey] = contentHash
          await persistWritingDraftLocally(questionId, text, resolvedVersion, questionItemId)
          if (!mountedRef.current) return true
          setWritingSaveStatusByQuestion((current) => {
            const prev = current[sKey] ?? DEFAULT_WRITING_SAVE_STATUS
            const latestText = writingTextsRef.current[sKey] ?? ''
            const latestHash = latestText ? computeWritingContentHash(latestText) : ''
            return {
              ...current,
              [sKey]: {
                ...prev,
                serverSavedAt: res.savedAt,
                serverVersion: resolvedVersion,
                isDirtyForServer: Boolean(latestText.trim()) && latestHash !== contentHash,
                isSyncing: false,
                syncError: null,
              },
            }
          })
          return true
        } catch (syncError) {
          const code = extractErrorCode(syncError)
          if (code === 'STALE_DRAFT_VERSION') {
            const serverVer = extractCurrentDraftVersion(syncError)
            if (serverVer !== null) {
              writingVersionRef.current[sKey] = Math.max(
                writingVersionRef.current[sKey] ?? 0,
                serverVer,
              )
            }
            const message = mf04ErrorMessage(syncError)
            if (mountedRef.current) {
              setWritingSaveStatusByQuestion((current) => ({
                ...current,
                [sKey]: {
                  ...(current[sKey] ?? DEFAULT_WRITING_SAVE_STATUS),
                  serverVersion: serverVer ?? (current[sKey]?.serverVersion ?? 0),
                  isSyncing: false,
                  syncError: message,
                },
              }))
              setError(message)
            }
            void refreshTicketRef.current?.({ preserveError: true })
            return false
          }
          if (code === 'SUBMISSION_ALREADY_EXISTS') {
            recordedTurnKeysRef.current = { ...recordedTurnKeysRef.current, [mainKey]: true }
            const message =
              'Bài viết của câu này đã được chốt trên máy chủ nên không thể lưu nháp đè thêm. Hệ thống đang đồng bộ lại trạng thái đã chốt.'
            if (mountedRef.current) {
              setRecordedTurnKeys((current) => ({ ...current, [mainKey]: true }))
              setWritingSaveStatusByQuestion((current) => ({
                ...current,
                [sKey]: {
                  ...(current[sKey] ?? DEFAULT_WRITING_SAVE_STATUS),
                  isDirtyForServer: false,
                  isSyncing: false,
                  syncError: message,
                },
              }))
              setError(message)
            }
            void refreshTicketRef.current?.({ preserveError: true })
            return false
          }
          if (code === 'SLOT_LOCKED' || code === 'SECTION_LOCKED') {
            writingSyncedHashRef.current[sKey] = contentHash
            if (code === 'SLOT_LOCKED') slotLockedErrorActiveRef.current = true
            else sectionLockedErrorActiveRef.current = true
            const message = mf04ErrorMessage(syncError)
            if (mountedRef.current) {
              setWritingSaveStatusByQuestion((current) => ({
                ...current,
                [sKey]: {
                  ...(current[sKey] ?? DEFAULT_WRITING_SAVE_STATUS),
                  isDirtyForServer: false,
                  isSyncing: false,
                  syncError: message,
                },
              }))
              setError(message)
            }
            void refreshTicketRef.current?.({ preserveError: true })
            return false
          }
          if (mountedRef.current) {
            setWritingSaveStatusByQuestion((current) => ({
              ...current,
              [sKey]: {
                ...(current[sKey] ?? DEFAULT_WRITING_SAVE_STATUS),
                isSyncing: false,
                syncError: mf04ErrorMessage(syncError),
              },
            }))
          }
          return false
        } finally {
          writingSyncingKeysRef.current.delete(sKey)
          if (syncTask && writingSyncPromisesRef.current.get(sKey) === syncTask) {
            writingSyncPromisesRef.current.delete(sKey)
          }
        }
      })()

      writingSyncPromisesRef.current.set(sKey, syncTask)
      return syncTask
    },
    [
      bridge,
      getWritingElapsedSeconds,
      isDisciplinaryLocked,
      isInProgress,
      isSubmitted,
      persistWritingDraftLocally,
    ],
  )

  const hasVisibleWritingQuestion = useMemo(
    () => visibleQuestions.some(isTextWritingQuestion),
    [visibleQuestions],
  )
  const visibleQuestionsRef = useRef(visibleQuestions)
  useLayoutEffect(() => {
    visibleQuestionsRef.current = visibleQuestions
  }, [visibleQuestions])

  useEffect(() => {
    if (
      !ticketId ||
      !isInProgress ||
      !isExamSessionActive ||
      isSubmitted ||
      isDisciplinaryLocked ||
      !hasVisibleWritingQuestion
    ) {
      return
    }
    const timer = window.setInterval(() => {
      for (const q of visibleQuestionsRef.current) {
        if (!isTextWritingQuestion(q)) continue
        const itemIds = q.items && q.items.length > 0 ? q.items.map((item) => item.id) : [null]
        for (const itemId of itemIds) {
          if (recordedTurnKeysRef.current[turnKey(q.questionId, 0, itemId)]) continue
          void syncWritingDraftToServer(q.questionId, { questionItemId: itemId })
        }
      }
    }, WRITING_SERVER_SYNC_INTERVAL_MS)
    return () => window.clearInterval(timer)
  }, [
    hasVisibleWritingQuestion,
    isDisciplinaryLocked,
    isExamSessionActive,
    isInProgress,
    isSubmitted,
    syncWritingDraftToServer,
    ticketId,
  ])

  const hasUnsavedOrActiveExam = Boolean(
    ticket &&
      isInProgress &&
      !isSubmitted &&
      !isDisciplinaryLocked &&
      !duplicateTabDetected &&
      (isExamSessionActive ||
        questionRecorder.isRecording ||
        hasRecordedAudioBlob ||
        Object.values(hasLocalAudioByKey).some(Boolean) ||
        Object.values(writingTextsByQuestion).some((val) => val.trim().length > 0)),
  )

  useEffect(() => {
    if (!hasUnsavedOrActiveExam) return
    const handleBeforeUnload = (event: BeforeUnloadEvent) => {
      const pendingDraft = draftFlushPayloadRef.current
      if (pendingDraft) {
        bridge.saveDraft(pendingDraft.key, pendingDraft.payload)
      }
      const activeTicket = ticketRef.current
      if (activeTicket) {
        for (const [storageKey, text] of Object.entries(writingTextsRef.current)) {
          if (!text.trim()) continue
          const parsed = storageKey.includes('::')
            ? parseTurnKey(storageKey)
            : { questionId: storageKey, questionItemId: null as string | null }
          void saveWritingDraftLocal({
            userId: currentUserId,
            ticketId: activeTicket.id,
            questionId: parsed.questionId,
            questionItemId: parsed.questionItemId,
            writtenAnswerText: text,
            draftVersion: writingVersionRef.current[storageKey] ?? 0,
            contentHash: computeWritingContentHash(text),
            timeSpentSeconds: getWritingElapsedSeconds(storageKey),
          })
        }
      }
      event.preventDefault()
      event.returnValue =
        'Bài thi chính thức đang diễn ra. Đóng tab hoặc tải lại trang có thể làm mất bản ghi âm chưa lưu.'
    }
    window.addEventListener('beforeunload', handleBeforeUnload)
    return () => window.removeEventListener('beforeunload', handleBeforeUnload)
  }, [bridge, currentUserId, getWritingElapsedSeconds, hasUnsavedOrActiveExam])

  const hasActiveTranscriptBuffer = useMemo(
    () => Object.values(bufferDeadlinesByQuestion).some((deadline) => deadline > nowTimestamp),
    [bufferDeadlinesByQuestion, nowTimestamp],
  )
  const shouldTickClock = Boolean(
    isExamSessionActive ||
      (isInProgress &&
        !isSubmitted &&
        (hasSections || hasActiveTranscriptBuffer || Boolean(ticket?.examDeadlineUtc))),
  )

  useEffect(() => {
    if (isExamSessionActive) {
      recordingStartedAtRef.current ??= Date.now()
    }
    if (!shouldTickClock) return
    const timer = window.setInterval(() => {
      const now = Date.now()
      setNowTimestamp(now)
      setMonotonicNowMs(getMonotonicNowMs())
      if (isExamSessionActive && recordingStartedAtRef.current) {
        setRecordingSeconds(Math.floor((now - recordingStartedAtRef.current) / 1000))
      }
    }, 1000)
    return () => window.clearInterval(timer)
  }, [isExamSessionActive, shouldTickClock])

  useLayoutEffect(() => {
    cancelRecordersRef.current = () => {
      if (audioRecorder.isRecording) audioRecorder.cancelRecording()
      if (questionRecorder.isRecording) questionRecorder.cancelRecording()
    }
  }, [audioRecorder, questionRecorder])

  useEffect(() => {
    if (!ticketId || !isInProgress || isSubmitted || isDisciplinaryLocked) {
      return
    }
    return watchKioskDuplicateTab(ticketId, () => {
      cancelRecordersRef.current()
      setExamSessionStarted(false)
      setRecordingTurnKey(null)
      stopMicTest()
      setConfirmEarlyNextOpen(false)
      setConfirmEarlySlotNextOpen(false)
      setConfirmSubmitOpen(false)
      setDuplicateTabDetected(true)
      setError(
        'Phát hiện vé thi này đang được mở ở một tab trình duyệt khác. Vui lòng đóng tab trùng lặp và tiếp tục làm bài trên tab gốc duy nhất.',
      )
    })
  }, [isDisciplinaryLocked, isInProgress, isSubmitted, stopMicTest, ticketId])

  useEffect(() => {
    if (
      !ticketId ||
      !isInProgress ||
      isSubmitted ||
      isDisciplinaryLocked ||
      requiresByodCheckIn ||
      examTerminatedByServer ||
      duplicateTabDetected ||
      typeof kioskExamService.heartbeat !== 'function'
    ) {
      return
    }
    let disposed = false
    const abortController = new AbortController()
    const timer = window.setInterval(() => {
      const currentTicket = ticketRef.current
      if (
        disposed ||
        !currentTicket ||
        ticketLockedLocallyRef.current ||
        isTerminalTicketStatus(
          currentTicket.status,
          currentTicket.isSuspended || isSuspended,
          currentTicket.isKioskLocked,
        )
      ) {
        return
      }
      void kioskExamService
        .heartbeat(
          currentTicket.id,
          {
            deviceId: bridge.getDeviceId(),
            kioskVersion: bridge.getKioskVersion(),
          },
          bridge.getKioskHeaders(currentTicket.id),
          abortController.signal,
        )
        .then((hb) => {
          if (disposed || !mountedRef.current) return
          const latestTicket = ticketRef.current
          if (
            !latestTicket ||
            latestTicket.id !== currentTicket.id ||
            isTerminalTicketStatus(
              latestTicket.status,
              latestTicket.isSuspended || isSuspended,
              latestTicket.isKioskLocked,
            )
          ) {
            return
          }
          const parsedHbServerNow = Date.parse(hb.serverNowUtc)
          const parsedLatestServerNow = Date.parse(latestTicket.serverNowUtc)
          if (
            Number.isFinite(parsedHbServerNow) &&
            Number.isFinite(parsedLatestServerNow) &&
            parsedHbServerNow < parsedLatestServerNow
          ) {
            return
          }
          if (Number.isFinite(parsedHbServerNow)) {
            syncServerClock(hb.serverNowUtc)
          }

          const hbSubmitted = isSubmittedTicketStatus(hb.status, hb.isSuspended, hb.isLocked)
          const lockedNow = isDisciplinaryLockedTicket(hb.status, hb.isLocked, hb.isSuspended)
          if (lockedNow) {
            cancelRecordersRef.current()
            setExamSessionStarted(false)
            setRecordingTurnKey(null)
            stopMicTest()
            mediaCacheRef.current?.revokeAll()
            setCachedMediaUrlByKey({})
            ticketLockedLocallyRef.current = true
            setIsSuspended(true)
            setSecurityWarning(null)
            setConfirmEarlyNextOpen(false)
            setConfirmEarlySlotNextOpen(false)
            setConfirmSubmitOpen(false)
            if (hb.notice) {
              setError(hb.notice)
            }
            syncFromServerRef.current?.({
              violationCount: latestTicket.violationCount,
              maxViolations: latestTicket.maxViolations,
              lockThreshold: latestTicket.lockThreshold,
              remainingStrikes: 0,
              isLocked: true,
            })
          } else if (hbSubmitted) {
            cancelRecordersRef.current()
            setExamSessionStarted(false)
            setRecordingTurnKey(null)
            stopMicTest()
            setSecurityWarning(null)
            setConfirmEarlyNextOpen(false)
            setConfirmEarlySlotNextOpen(false)
            setConfirmSubmitOpen(false)
            setExamTerminatedByServer(false)
            pendingSubmitRetryRef.current = false
            if (currentUserId) {
              bridge.clearDraft(officialExamSessionDraftKey(currentUserId, latestTicket.id))
              bridge.clearDraft(officialExamNotepadDraftKey(currentUserId, latestTicket.id))
            }
            void clearWritingDraftsForTicketLocal(latestTicket.id)
            mediaCacheRef.current?.revokeAll()
            setCachedMediaUrlByKey({})
            bridge.clearSessionToken(latestTicket.id)
            setNotice(hb.notice || 'Bài thi của bạn đã được chốt và nộp an toàn trên máy chủ.')
          } else if (hb.deviceUnlockRequired) {
            cancelRecordersRef.current()
            setExamSessionStarted(false)
            setRecordingTurnKey(null)
            stopMicTest()
            setNeedsSessionRebind(true)
            setConfirmEarlyNextOpen(false)
            setConfirmEarlySlotNextOpen(false)
            setConfirmSubmitOpen(false)
            setError(
              hb.notice ||
                'Thiết bị dự thi cần được gắn lại phiên hoạt động. Vui lòng bấm "Khôi phục phiên / Gắn lại máy tính dự thi" hoặc liên hệ Giám thị.',
            )
          } else if (hb.shouldTerminateExam) {
            if (!isInEffectiveGraceWindowRef.current) {
              void flushActiveWorkBeforeTerminationRef.current?.(
                currentTicket,
                hb.notice ||
                  'Ca thi đã kết thúc hoặc thời gian làm bài đã hết. Phiên ghi âm đã dừng; vui lòng chốt nộp bài hoặc liên hệ Giám thị.',
              )
            }
          }

          setTicket((prev) => {
            if (!prev || prev.id !== currentTicket.id || isTerminalTicketStatus(prev.status)) {
              return prev
            }
            const prevServerMs = Date.parse(prev.serverNowUtc)
            if (
              Number.isFinite(parsedHbServerNow) &&
              Number.isFinite(prevServerMs) &&
              parsedHbServerNow < prevServerMs
            ) {
              return prev
            }
            const nextStatus = lockedNow ? 'LOCKED' : hb.status
            return {
              ...prev,
              status: nextStatus,
              shiftStatus: hb.shiftStatus ?? prev.shiftStatus,
              isKioskLocked: lockedNow || hbSubmitted || prev.isKioskLocked,
              remainingStrikes: lockedNow ? 0 : prev.remainingStrikes,
              serverNowUtc: hb.serverNowUtc,
              examDeadlineUtc: hb.examDeadlineUtc ?? prev.examDeadlineUtc,
              remainingExamSeconds: hb.remainingExamSeconds ?? prev.remainingExamSeconds,
              remainingShiftSeconds: hb.remainingShiftSeconds ?? prev.remainingShiftSeconds,
              activeSectionId:
                hb.activeSectionId !== undefined ? hb.activeSectionId : prev.activeSectionId,
              sectionStates:
                hb.sectionStates && hb.sectionStates.length > 0
                  ? hb.sectionStates
                  : prev.sectionStates,
              activeSlotId:
                hb.activeSlotId !== undefined ? hb.activeSlotId : prev.activeSlotId,
              activeSlotDeadlineUtc:
                hb.activeSlotDeadlineUtc !== undefined
                  ? hb.activeSlotDeadlineUtc
                  : prev.activeSlotDeadlineUtc,
              activeSlotRemainingSeconds:
                hb.activeSlotRemainingSeconds !== undefined
                  ? hb.activeSlotRemainingSeconds
                  : prev.activeSlotRemainingSeconds,
              slotStates:
                hb.slotStates && hb.slotStates.length > 0 ? hb.slotStates : prev.slotStates,
            }
          })
        })
        .catch((hbError: unknown) => {
          if (disposed || !mountedRef.current) return
          const code = extractErrorCode(hbError)
          if (code === 'TICKET_LOCKED') {
            cancelRecordersRef.current()
            setExamSessionStarted(false)
            setRecordingTurnKey(null)
            stopMicTest()
            mediaCacheRef.current?.revokeAll()
            setCachedMediaUrlByKey({})
            ticketLockedLocallyRef.current = true
            setIsSuspended(true)
            setSecurityWarning(null)
            setConfirmEarlyNextOpen(false)
            setConfirmEarlySlotNextOpen(false)
            setConfirmSubmitOpen(false)
            setTicket((prev) =>
              prev && !isSubmittedTicketStatus(prev.status)
                ? {
                    ...prev,
                    status: 'LOCKED',
                    isKioskLocked: true,
                    remainingStrikes: 0,
                  }
                : prev,
            )
            setError(mf04ErrorMessage(hbError))
            return
          }
          if (code === 'ACTIVE_SESSION_CONFLICT' || code === 'DEVICE_MISMATCH') {
            cancelRecordersRef.current()
            setExamSessionStarted(false)
            setRecordingTurnKey(null)
            stopMicTest()
            setNeedsSessionRebind(true)
            setConfirmEarlyNextOpen(false)
            setConfirmEarlySlotNextOpen(false)
            setConfirmSubmitOpen(false)
            setError(mf04ErrorMessage(hbError))
          }
          // Heartbeat tạm thời thất bại sẽ tự đồng bộ lại ở chu kỳ tiếp theo.
        })
    }, 15_000)
    return () => {
      disposed = true
      abortController.abort()
      window.clearInterval(timer)
    }
  }, [
    bridge,
    currentUserId,
    duplicateTabDetected,
    examTerminatedByServer,
    isDisciplinaryLocked,
    isInProgress,
    isSubmitted,
    isSuspended,
    requiresByodCheckIn,
    stopMicTest,
    syncServerClock,
    ticketId,
  ])

  const flushUnsavedPerTurnAnswers = useCallback(
    async (
      targetTicket: KioskWorkstationTicket,
      targetQuestions: WorkstationExamQuestion[],
      headers: KioskRequestHeaders,
      overrides?: {
        answersMap?: Record<string, string>
        baselinesMap?: Record<string, string>
        timestampsMap?: Record<string, string | null>
        durationsMap?: Record<string, number>
      },
    ): Promise<number> => {
      let savedCount = 0
      let lockedFlushCode: 'SECTION_LOCKED' | 'SLOT_LOCKED' | null = null
      const recordLockedFlushError = (code: 'SECTION_LOCKED' | 'SLOT_LOCKED') => {
        if (code === 'SECTION_LOCKED') {
          sectionLockedErrorActiveRef.current = true
          lockedFlushCode = 'SECTION_LOCKED'
        } else {
          slotLockedErrorActiveRef.current = true
          if (!lockedFlushCode) {
            lockedFlushCode = 'SLOT_LOCKED'
          }
        }
      }
      const emitLockedFlushWarningIfNeeded = () => {
        if (lockedFlushCode === 'SECTION_LOCKED') {
          setError(
            'Phần thi đã vượt cửa sổ ân hạn 5 giây nên lượt trả lời cuối chưa kịp lưu lên máy chủ (409 SECTION_LOCKED). Vui lòng báo Giám thị nếu cần hỗ trợ.',
          )
        } else if (lockedFlushCode === 'SLOT_LOCKED') {
          setError(
            'Vị trí câu hỏi đã vượt cửa sổ ân hạn 5 giây nên lượt trả lời cuối chưa kịp lưu lên máy chủ (409 SLOT_LOCKED). Vui lòng báo Giám thị nếu cần hỗ trợ.',
          )
        }
      }
      const effectiveAnswersMap = overrides?.answersMap ?? answers
      const effectiveBaselinesMap = overrides?.baselinesMap ?? voiceBaselinesByQuestion
      const effectiveTimestampsMap = overrides?.timestampsMap ?? timestampsByQuestion
      const effectiveDurationsMap = overrides?.durationsMap ?? turnDurationsByKey
      for (const q of targetQuestions) {
        if (isTextWritingQuestion(q)) {
          const itemIds = q.items && q.items.length > 0 ? q.items.map((item) => item.id) : [null]
          for (const itemId of itemIds) {
            const mainKey = turnKey(q.questionId, 0, itemId)
            const sKey = turnStorageKey(q.questionId, 0, itemId)
            if (recordedTurnKeys[mainKey] || recordedTurnKeysRef.current[mainKey]) {
              continue
            }
            while (writingSyncPromisesRef.current.has(sKey)) {
              await waitForInFlightWritingSync(sKey)
            }
            if (
              recordedTurnKeys[mainKey] ||
              recordedTurnKeysRef.current[mainKey] ||
              writingSyncingKeysRef.current.has(sKey)
            ) {
              continue
            }
            writingSyncingKeysRef.current.add(sKey)
            try {
              const rawText = writingTextsRef.current[sKey] ?? ''
              const contentHash = rawText ? computeWritingContentHash(rawText) : ''
              const needsFlush = Boolean(rawText.trim())
              if (needsFlush) {
                await persistWritingDraftLocally(q.questionId, rawText, undefined, itemId)
                for (let attempt = 0; attempt < 2; attempt += 1) {
                  const nextVersion = Math.max(1, (writingVersionRef.current[sKey] ?? 0) + 1)
                  try {
                    const saved = await kioskExamService.submitQuestionAnswer(
                      targetTicket.id,
                      q.questionId,
                      {
                        followUpIndex: 0,
                        parentSubmissionId: null,
                        questionItemId: itemId,
                        audioObjectKey: null,
                        audioHashSha256: null,
                        writtenAnswerText: rawText,
                        draftVersion: nextVersion,
                        timeSpentSeconds: getWritingElapsedSeconds(sKey),
                        isManuallyEdited: false,
                      },
                      headers,
                    )
                    savedCount += 1
                    writingVersionRef.current[sKey] = nextVersion
                    writingSyncedHashRef.current[sKey] = contentHash
                    await persistWritingDraftLocally(q.questionId, rawText, nextVersion, itemId)
                    recordedTurnKeysRef.current = { ...recordedTurnKeysRef.current, [mainKey]: true }
                    setRecordedTurnKeys((current) => ({ ...current, [mainKey]: true }))
                    if (!itemId) {
                      setMainSubmissionIdsByQuestion((current) => ({
                        ...current,
                        [q.questionId]: saved.submissionId,
                      }))
                    }
                    setWritingSaveStatusByQuestion((current) => ({
                      ...current,
                      [sKey]: {
                        ...(current[sKey] ?? DEFAULT_WRITING_SAVE_STATUS),
                        serverVersion: nextVersion,
                        serverSavedAt: new Date().toISOString(),
                        isDirtyForServer: false,
                        isSyncing: false,
                        syncError: null,
                      },
                    }))
                    break
                  } catch (flushError) {
                    const flushCode = extractErrorCode(flushError)
                    if (flushCode === 'STALE_DRAFT_VERSION' && attempt === 0) {
                      const serverVer = extractCurrentDraftVersion(flushError)
                      writingVersionRef.current[sKey] = Math.max(
                        writingVersionRef.current[sKey] ?? 0,
                        nextVersion,
                        serverVer ?? 0,
                      )
                      continue
                    }
                    if (flushCode === 'SUBMISSION_ALREADY_EXISTS') {
                      const hasUnsavedLocalDiff =
                        Boolean(rawText.trim()) &&
                        contentHash !== (writingSyncedHashRef.current[sKey] ?? '')
                      recordedTurnKeysRef.current = {
                        ...recordedTurnKeysRef.current,
                        [mainKey]: true,
                      }
                      setRecordedTurnKeys((current) => ({ ...current, [mainKey]: true }))
                      if (hasUnsavedLocalDiff) {
                        const conflictMessage =
                          'Bài viết câu này đã được chốt trên máy chủ trước đó nên các thay đổi mới chưa thể ghi đè. Hệ thống đang đồng bộ lại trạng thái đã chốt.'
                        setWritingSaveStatusByQuestion((current) => ({
                          ...current,
                          [sKey]: {
                            ...(current[sKey] ?? DEFAULT_WRITING_SAVE_STATUS),
                            isDirtyForServer: false,
                            isSyncing: false,
                            syncError: conflictMessage,
                          },
                        }))
                        setError(conflictMessage)
                        void refreshTicketRef.current?.({ preserveError: true })
                      } else {
                        setWritingSaveStatusByQuestion((current) => ({
                          ...current,
                          [sKey]: {
                            ...(current[sKey] ?? DEFAULT_WRITING_SAVE_STATUS),
                            isDirtyForServer: false,
                            isSyncing: false,
                            syncError: null,
                          },
                        }))
                        savedCount += 1
                      }
                      break
                    }
                    if (flushCode === 'AUDIO_ALREADY_SEALED') {
                      recordedTurnKeysRef.current = {
                        ...recordedTurnKeysRef.current,
                        [mainKey]: true,
                      }
                      setRecordedTurnKeys((current) => ({ ...current, [mainKey]: true }))
                      savedCount += 1
                      break
                    }
                    if (flushCode === 'TICKET_NOT_IN_PROGRESS') {
                      emitLockedFlushWarningIfNeeded()
                      return savedCount
                    }
                    if (flushCode === 'SLOT_LOCKED' || flushCode === 'SECTION_LOCKED') {
                      writingSyncedHashRef.current[sKey] = contentHash
                      recordLockedFlushError(flushCode)
                      break
                    }
                    throw flushError
                  }
                }
              }
            } finally {
              writingSyncingKeysRef.current.delete(sKey)
            }
          }
          continue
        }

        if (q.items && q.items.length > 0) {
          const qCfg = resolveQuestionRuntimeConfig(q, targetTicket)
          for (const subItem of q.items) {
            const itemKey = turnKey(q.questionId, 0, subItem.id)
            if (recordedTurnKeys[itemKey]) continue
            const itemAudio = recordedTurnBlobsRef.current.get(itemKey)
            if (!itemAudio) continue
            const baseline = (effectiveBaselinesMap[itemKey] ?? '').trim()
            const candidateText = (effectiveAnswersMap[itemKey] ?? baseline).trim()
            const finalTranscript = qCfg.isVoiceOnly
              ? baseline || candidateText
              : baseline
                ? checkTranscriptRevision(baseline, candidateText).isAllowed
                  ? candidateText
                  : baseline
                : ''
            const isManuallyEdited =
              !qCfg.isVoiceOnly && Boolean(baseline && finalTranscript !== baseline)
            try {
              const { hex, base64 } = await calculateSha256Hashes(itemAudio)
              const authorization = await kioskExamService.authorizeQuestionAudioUpload(
                targetTicket.id,
                q.questionId,
                {
                  followUpIndex: 0,
                  questionItemId: subItem.id,
                  expectedSha256Base64: base64 || null,
                },
                headers,
              )
              if (authorization.recordingLeaseToken) {
                recordingLeaseTokensRef.current.set(itemKey, authorization.recordingLeaseToken)
              }
              await kioskExamService.uploadAudio(authorization, itemAudio)
              const leaseToken =
                authorization.recordingLeaseToken ?? recordingLeaseTokensRef.current.get(itemKey)
              await kioskExamService.submitQuestionAnswer(
                targetTicket.id,
                q.questionId,
                {
                  followUpIndex: 0,
                  parentSubmissionId: null,
                  questionItemId: subItem.id,
                  audioObjectKey: authorization.objectKey,
                  audioHashSha256: hex,
                  ...(leaseToken ? { recordingLeaseToken: leaseToken } : {}),
                  initialVoiceTranscript: baseline || null,
                  transcriptWhisper: finalTranscript,
                  timestampsWhisper: effectiveTimestampsMap[itemKey] ?? null,
                  timeSpentSeconds: effectiveDurationsMap[itemKey] ?? 1,
                  isManuallyEdited,
                },
                headers,
              )
              recordingLeaseTokensRef.current.delete(itemKey)
              savedCount += 1
              recordedTurnBlobsRef.current.delete(itemKey)
              setHasLocalAudioByKey((current) => ({ ...current, [itemKey]: false }))
              setSttFailedTurnKeys((current) => ({ ...current, [itemKey]: false }))
              setRecordedTurnKeys((current) => ({ ...current, [itemKey]: true }))
            } catch (flushError) {
              const flushCode = extractErrorCode(flushError)
              if (flushCode === 'AUDIO_ALREADY_SEALED' || flushCode === 'SUBMISSION_ALREADY_EXISTS') {
                recordingLeaseTokensRef.current.delete(itemKey)
                recordedTurnBlobsRef.current.delete(itemKey)
                setHasLocalAudioByKey((current) => ({ ...current, [itemKey]: false }))
                setRecordedTurnKeys((current) => ({ ...current, [itemKey]: true }))
                savedCount += 1
                continue
              }
              if (flushCode === 'TICKET_NOT_IN_PROGRESS') {
                emitLockedFlushWarningIfNeeded()
                return savedCount
              }
              if (flushCode === 'SLOT_LOCKED' || flushCode === 'SECTION_LOCKED') {
                recordLockedFlushError(flushCode)
                continue
              }
              throw flushError
            }
          }
          continue
        }

        const key = turnKey(q.questionId, 0)
        if (!recordedTurnKeys[key]) {
          const turnAudio = recordedTurnBlobsRef.current.get(key)
          if (turnAudio) {
            const qCfg = resolveQuestionRuntimeConfig(q, targetTicket)
            const baseline = (effectiveBaselinesMap[q.questionId] ?? '').trim()
            const candidateText = (effectiveAnswersMap[q.questionId] ?? baseline).trim()
            const finalTranscript = qCfg.isVoiceOnly
              ? baseline || candidateText
              : baseline
                ? checkTranscriptRevision(baseline, candidateText).isAllowed
                  ? candidateText
                  : baseline
                : ''
            const isManuallyEdited =
              !qCfg.isVoiceOnly && Boolean(baseline && finalTranscript !== baseline)
            try {
              const { hex, base64 } = await calculateSha256Hashes(turnAudio)
              const authorization = await kioskExamService.authorizeQuestionAudioUpload(
                targetTicket.id,
                q.questionId,
                { followUpIndex: 0, expectedSha256Base64: base64 || null },
                headers,
              )
              if (authorization.recordingLeaseToken) {
                recordingLeaseTokensRef.current.set(key, authorization.recordingLeaseToken)
              }
              await kioskExamService.uploadAudio(authorization, turnAudio)
              const leaseToken =
                authorization.recordingLeaseToken ?? recordingLeaseTokensRef.current.get(key)
              const saved = await kioskExamService.submitQuestionAnswer(
                targetTicket.id,
                q.questionId,
                {
                  followUpIndex: 0,
                  parentSubmissionId: null,
                  audioObjectKey: authorization.objectKey,
                  audioHashSha256: hex,
                  ...(leaseToken ? { recordingLeaseToken: leaseToken } : {}),
                  initialVoiceTranscript: baseline || null,
                  transcriptWhisper: finalTranscript,
                  timestampsWhisper: effectiveTimestampsMap[q.questionId] ?? null,
                  timeSpentSeconds: effectiveDurationsMap[key] ?? 1,
                  isManuallyEdited,
                },
                headers,
              )
              recordingLeaseTokensRef.current.delete(key)
              savedCount += 1
              recordedTurnBlobsRef.current.delete(key)
              setHasLocalAudioByKey((current) => ({ ...current, [key]: false }))
              setSttFailedTurnKeys((current) => ({ ...current, [key]: false }))
              setRecordedTurnKeys((current) => ({ ...current, [key]: true }))
              setMainSubmissionIdsByQuestion((current) => ({
                ...current,
                [q.questionId]: saved.submissionId,
              }))
            } catch (flushError) {
              const flushCode = extractErrorCode(flushError)
              if (flushCode === 'AUDIO_ALREADY_SEALED' || flushCode === 'SUBMISSION_ALREADY_EXISTS') {
                recordingLeaseTokensRef.current.delete(key)
                recordedTurnBlobsRef.current.delete(key)
                setHasLocalAudioByKey((current) => ({ ...current, [key]: false }))
                setRecordedTurnKeys((current) => ({ ...current, [key]: true }))
                savedCount += 1
                continue
              }
              if (flushCode === 'TICKET_NOT_IN_PROGRESS') {
                emitLockedFlushWarningIfNeeded()
                return savedCount
              }
              if (flushCode === 'SLOT_LOCKED' || flushCode === 'SECTION_LOCKED') {
                recordLockedFlushError(flushCode)
                continue
              }
              throw flushError
            }
          }
        }

        // Cũng tự động lưu các lượt câu hỏi phụ (followUpIndex >= 1) đã thu âm cục bộ nhưng chưa bấm Lưu
        const followUps = followUpsByQuestion[q.questionId] ?? []
        const qCfg = resolveQuestionRuntimeConfig(q, targetTicket)
        for (const followUp of followUps) {
          const fuKey = turnKey(q.questionId, followUp.followUpIndex)
          if (followUp.recorded || recordedTurnKeys[fuKey]) continue
          const fuAudio = recordedTurnBlobsRef.current.get(fuKey)
          if (!fuAudio) continue
          const fuBaseline = (effectiveBaselinesMap[fuKey] ?? '').trim()
          const fuCandidate = (effectiveAnswersMap[fuKey] ?? fuBaseline).trim()
          const fuTranscript = qCfg.isVoiceOnly
            ? fuBaseline || fuCandidate
            : fuBaseline
              ? checkTranscriptRevision(fuBaseline, fuCandidate).isAllowed
                ? fuCandidate
                : fuBaseline
              : ''
          const fuEdited = !qCfg.isVoiceOnly && Boolean(fuBaseline && fuTranscript !== fuBaseline)
          try {
            const { hex, base64 } = await calculateSha256Hashes(fuAudio)
            const authorization = await kioskExamService.authorizeQuestionAudioUpload(
              targetTicket.id,
              q.questionId,
              { followUpIndex: followUp.followUpIndex, expectedSha256Base64: base64 || null },
              headers,
            )
            if (authorization.recordingLeaseToken) {
              recordingLeaseTokensRef.current.set(fuKey, authorization.recordingLeaseToken)
            }
            await kioskExamService.uploadAudio(authorization, fuAudio)
            const leaseToken =
              authorization.recordingLeaseToken ?? recordingLeaseTokensRef.current.get(fuKey)
            const saved = await kioskExamService.submitQuestionAnswer(
              targetTicket.id,
              q.questionId,
              {
                followUpIndex: followUp.followUpIndex,
                parentSubmissionId:
                  followUp.parentSubmissionId || mainSubmissionIdsByQuestion[q.questionId] || null,
                audioObjectKey: authorization.objectKey,
                audioHashSha256: hex,
                ...(leaseToken ? { recordingLeaseToken: leaseToken } : {}),
                initialVoiceTranscript: fuBaseline || null,
                transcriptWhisper: fuTranscript,
                timestampsWhisper: effectiveTimestampsMap[fuKey] ?? null,
                timeSpentSeconds: effectiveDurationsMap[fuKey] ?? 1,
                isManuallyEdited: fuEdited,
              },
              headers,
            )
            recordingLeaseTokensRef.current.delete(fuKey)
            savedCount += 1
            recordedTurnBlobsRef.current.delete(fuKey)
            setHasLocalAudioByKey((current) => ({ ...current, [fuKey]: false }))
            setSttFailedTurnKeys((current) => ({ ...current, [fuKey]: false }))
            setRecordedTurnKeys((current) => ({ ...current, [fuKey]: true }))
            setFollowUpsByQuestion((current) => ({
              ...current,
              [q.questionId]: (current[q.questionId] ?? []).map((item) =>
                item.followUpIndex === followUp.followUpIndex
                  ? { ...item, submissionId: saved.submissionId, recorded: true }
                  : item,
              ),
            }))
          } catch (flushError) {
            const flushCode = extractErrorCode(flushError)
            if (flushCode === 'AUDIO_ALREADY_SEALED' || flushCode === 'SUBMISSION_ALREADY_EXISTS') {
              recordingLeaseTokensRef.current.delete(fuKey)
              recordedTurnBlobsRef.current.delete(fuKey)
              setHasLocalAudioByKey((current) => ({ ...current, [fuKey]: false }))
              setRecordedTurnKeys((current) => ({ ...current, [fuKey]: true }))
              setFollowUpsByQuestion((current) => ({
                ...current,
                [q.questionId]: (current[q.questionId] ?? []).map((item) =>
                  item.followUpIndex === followUp.followUpIndex
                    ? { ...item, recorded: true }
                    : item,
                ),
              }))
              savedCount += 1
              continue
            }
            if (flushCode === 'TICKET_NOT_IN_PROGRESS') {
              emitLockedFlushWarningIfNeeded()
              return savedCount
            }
            if (flushCode === 'SLOT_LOCKED' || flushCode === 'SECTION_LOCKED') {
              recordLockedFlushError(flushCode)
              continue
            }
            throw flushError
          }
        }
      }
      emitLockedFlushWarningIfNeeded()
      return savedCount
    },
    [
      answers,
      followUpsByQuestion,
      getWritingElapsedSeconds,
      mainSubmissionIdsByQuestion,
      persistWritingDraftLocally,
      recordedTurnKeys,
      timestampsByQuestion,
      turnDurationsByKey,
      voiceBaselinesByQuestion,
      waitForInFlightWritingSync,
    ],
  )

  const completeCurrentSection = useCallback(
    async (
      reason: 'MANUAL_NEXT' | 'SECTION_TIMEOUT',
      confirmUnanswered: boolean,
      options?: { preserveError?: boolean },
    ) => {
      const currentTicket = ticketRef.current
      if (
        !currentTicket ||
        !activeSectionState ||
        completingSectionRef.current ||
        completingSlotRef.current ||
        Boolean(transcribingTurnKey) ||
        Boolean(submittingTurnKey) ||
        Boolean(retryingFollowUpKey) ||
        typeof kioskExamService.completeSection !== 'function'
      ) {
        return
      }
      if (reason === 'MANUAL_NEXT' && isRecordingQuestionTurn) {
        setError(
          'Bạn đang thu âm câu trả lời. Vui lòng bấm "Dừng & Bóc băng" trước khi chuyển sang Phần tiếp theo.',
        )
        setConfirmEarlyNextOpen(false)
        return
      }
      completingSectionRef.current = true
      setCompletingSection(true)
      setSectionSyncFailed(false)
      const shouldPreserveError =
        options?.preserveError === true ||
        (reason === 'SECTION_TIMEOUT' && sectionLockedErrorActiveRef.current)
      if (!shouldPreserveError) {
        sectionLockedErrorActiveRef.current = false
        setError(null)
      }
      const headers = bridge.getKioskHeaders(currentTicket.id)
      try {
        const flushedOverrides: {
          answersMap?: Record<string, string>
          baselinesMap?: Record<string, string>
          timestampsMap?: Record<string, string | null>
          durationsMap?: Record<string, number>
        } = {}
        if (reason === 'SECTION_TIMEOUT' && recordingTurnKey && questionRecorder.isRecording) {
          const activeKey = recordingTurnKey
          const {
            questionId: activeQId,
            questionItemId: activeItemId,
            followUpIndex: activeFuIndex,
          } = parseTurnKey(activeKey)
          const storageKey = turnStorageKey(activeQId, activeFuIndex, activeItemId)
          const startedAtMs = questionRecordingStartedAtRef.current
          questionRecordingStartedAtRef.current = null
          const stoppedAtMs = getCurrentTimestampMs()
          const questionRecSeconds = startedAtMs
            ? Math.max(1, Math.round((stoppedAtMs - startedAtMs) / 1000))
            : 1
          try {
            const questionAudio = await questionRecorder.stopRecording()
            const tailAudio = questionRecorder.getLastTailBlob?.() ?? null
            setRecordingTurnKey(null)
            recordedTurnBlobsRef.current.set(activeKey, questionAudio)
            setHasLocalAudioByKey((current) => ({ ...current, [activeKey]: true }))
            const nextDurations = { ...turnDurationsByKey, [activeKey]: questionRecSeconds }
            flushedOverrides.durationsMap = nextDurations
            setTurnDurationsByKey(nextDurations)
            try {
              const { text, timestampsJson } = await transcribeQuestionAudio(
                questionAudio,
                `question-${activeQId}.webm`,
                recordingVocabularyHintRef.current,
                tailAudio,
              )
              const trimmedText = text.trim()
              if (trimmedText) {
                const nextBaselines = { ...voiceBaselinesByQuestion, [storageKey]: trimmedText }
                const nextAnswers = { ...answers, [storageKey]: trimmedText }
                const nextTimestamps = { ...timestampsByQuestion, [storageKey]: timestampsJson }
                flushedOverrides.baselinesMap = nextBaselines
                flushedOverrides.answersMap = nextAnswers
                flushedOverrides.timestampsMap = nextTimestamps
                setVoiceBaselinesByQuestion(nextBaselines)
                setAnswers(nextAnswers)
                setTimestampsByQuestion(nextTimestamps)
              }
            } catch {
              // Giữ blob ghi âm cục bộ để tải lên R2 & lưu trong cửa sổ ân hạn 5s dù STT tạm gián đoạn.
            }
          } catch {
            questionRecorder.cancelRecording()
            setRecordingTurnKey(null)
          }
        }
        await flushUnsavedPerTurnAnswers(currentTicket, visibleQuestions, headers, flushedOverrides)
        const res = await kioskExamService.completeSection(
          currentTicket.id,
          activeSectionState.sectionId,
          { reason, confirmUnanswered },
          headers,
        )
        syncServerClock(res.serverUtcNow)
        setConfirmEarlyNextOpen(false)
        setConfirmEarlySlotNextOpen(false)
        setSectionSyncFailed(false)
        setSlotSyncFailed(false)
        setTicket((prev) =>
          prev
            ? {
                ...prev,
                serverNowUtc: res.serverUtcNow,
                activeSectionId: res.activeSectionId,
                sectionStates: res.sectionStates,
                activeSlotId:
                  res.activeSlotId !== undefined ? res.activeSlotId : prev.activeSlotId,
                activeSlotDeadlineUtc:
                  res.activeSlotDeadlineUtc !== undefined
                    ? res.activeSlotDeadlineUtc
                    : prev.activeSlotDeadlineUtc,
                activeSlotRemainingSeconds:
                  res.activeSlotRemainingSeconds !== undefined
                    ? res.activeSlotRemainingSeconds
                    : prev.activeSlotRemainingSeconds,
                slotStates:
                  res.slotStates && res.slotStates.length > 0 ? res.slotStates : prev.slotStates,
              }
            : prev,
        )
        if (res.allSectionsFinished) {
          setActiveAudioCardKey(null)
          setPendingAutoSubmit(true)
          setNotice(
            'Bạn đã hoàn thành toàn bộ các Phần thi. Đang tự động chốt và niêm phong bài thi...',
          )
        } else if (reason === 'SECTION_TIMEOUT') {
          setActiveAudioCardKey(null)
          setNotice(
            `Hết thời gian Phần ${res.completedSection.sectionOrderIndex} — Phần đã được khóa và chuyển tự động sang Phần tiếp theo.`,
          )
        } else {
          setActiveAudioCardKey(null)
          setNotice(
            `Đã hoàn thành Phần ${res.completedSection.sectionOrderIndex} (khóa cứng theo phần, không cộng dồn sang phần khác) và chuyển sang Phần tiếp theo.`,
          )
        }
      } catch (sectionError) {
        const sectionCode = extractErrorCode(sectionError)
        if (
          sectionCode === 'UNANSWERED_QUESTIONS_IN_SECTION' &&
          reason === 'MANUAL_NEXT' &&
          !confirmUnanswered
        ) {
          setConfirmEarlyNextOpen(true)
          return
        }
        setConfirmEarlyNextOpen(false)
        if (sectionCode === 'SECTION_NOT_TIMED_OUT' || sectionCode === 'SLOT_NOT_TIMED_OUT') {
          timedOutSectionsRef.current.delete(activeSectionState.sectionId)
          setSectionSyncFailed(false)
          void refreshTicketRef.current?.({ preserveError: false })
          return
        }
        if (reason === 'SECTION_TIMEOUT') {
          timedOutSectionsRef.current.delete(activeSectionState.sectionId)
          setSectionSyncFailed(true)
        }
        if (sectionCode === 'TICKET_NOT_IN_PROGRESS' || sectionCode === 'SUBMISSION_ALREADY_EXISTS') {
          void refreshTicketRef.current?.({ preserveError: false })
        }
        setError(mf04ErrorMessage(sectionError))
      } finally {
        completingSectionRef.current = false
        setCompletingSection(false)
      }
    },
    [
      activeSectionState,
      answers,
      bridge,
      flushUnsavedPerTurnAnswers,
      isRecordingQuestionTurn,
      questionRecorder,
      recordingTurnKey,
      retryingFollowUpKey,
      submittingTurnKey,
      syncServerClock,
      timestampsByQuestion,
      transcribeQuestionAudio,
      transcribingTurnKey,
      turnDurationsByKey,
      visibleQuestions,
      voiceBaselinesByQuestion,
    ],
  )

  useLayoutEffect(() => {
    completeCurrentSectionRef.current = completeCurrentSection
  }, [completeCurrentSection])

  const completeCurrentSlot = useCallback(
    async (
      reason: 'MANUAL_NEXT' | 'SLOT_TIMEOUT',
      confirmUnanswered: boolean,
      options?: { preserveError?: boolean },
    ) => {
      const currentTicket = ticketRef.current
      if (
        !currentTicket ||
        !activeSlotState ||
        completingSlotRef.current ||
        completingSectionRef.current ||
        Boolean(transcribingTurnKey) ||
        Boolean(submittingTurnKey) ||
        Boolean(retryingFollowUpKey) ||
        typeof kioskExamService.completeSlot !== 'function'
      ) {
        return
      }
      if (reason === 'MANUAL_NEXT' && isRecordingQuestionTurn) {
        setError(
          'Bạn đang thu âm câu trả lời. Vui lòng bấm "Dừng & Bóc băng" trước khi chuyển sang Vị trí tiếp theo.',
        )
        setConfirmEarlySlotNextOpen(false)
        return
      }
      completingSlotRef.current = true
      setCompletingSlot(true)
      setSlotSyncFailed(false)
      const shouldPreserveError =
        options?.preserveError === true ||
        (reason === 'SLOT_TIMEOUT' && slotLockedErrorActiveRef.current)
      if (!shouldPreserveError) {
        slotLockedErrorActiveRef.current = false
        setError(null)
      }
      const headers = bridge.getKioskHeaders(currentTicket.id)
      let shouldAutoAdvanceSection = false
      try {
        const flushedOverrides: {
          answersMap?: Record<string, string>
          baselinesMap?: Record<string, string>
          timestampsMap?: Record<string, string | null>
          durationsMap?: Record<string, number>
        } = {}
        if (reason === 'SLOT_TIMEOUT' && recordingTurnKey && questionRecorder.isRecording) {
          const activeKey = recordingTurnKey
          const {
            questionId: activeQId,
            questionItemId: activeItemId,
            followUpIndex: activeFuIndex,
          } = parseTurnKey(activeKey)
          const storageKey = turnStorageKey(activeQId, activeFuIndex, activeItemId)
          const startedAtMs = questionRecordingStartedAtRef.current
          questionRecordingStartedAtRef.current = null
          const stoppedAtMs = getCurrentTimestampMs()
          const questionRecSeconds = startedAtMs
            ? Math.max(1, Math.round((stoppedAtMs - startedAtMs) / 1000))
            : 1
          try {
            const questionAudio = await questionRecorder.stopRecording()
            const tailAudio = questionRecorder.getLastTailBlob?.() ?? null
            setRecordingTurnKey(null)
            recordedTurnBlobsRef.current.set(activeKey, questionAudio)
            setHasLocalAudioByKey((current) => ({ ...current, [activeKey]: true }))
            const nextDurations = { ...turnDurationsByKey, [activeKey]: questionRecSeconds }
            flushedOverrides.durationsMap = nextDurations
            setTurnDurationsByKey(nextDurations)
            try {
              const { text, timestampsJson } = await transcribeQuestionAudio(
                questionAudio,
                `question-${activeQId}.webm`,
                recordingVocabularyHintRef.current,
                tailAudio,
              )
              const trimmedText = text.trim()
              if (trimmedText) {
                const nextBaselines = { ...voiceBaselinesByQuestion, [storageKey]: trimmedText }
                const nextAnswers = { ...answers, [storageKey]: trimmedText }
                const nextTimestamps = { ...timestampsByQuestion, [storageKey]: timestampsJson }
                flushedOverrides.baselinesMap = nextBaselines
                flushedOverrides.answersMap = nextAnswers
                flushedOverrides.timestampsMap = nextTimestamps
                setVoiceBaselinesByQuestion(nextBaselines)
                setAnswers(nextAnswers)
                setTimestampsByQuestion(nextTimestamps)
              }
            } catch {
              // Giữ blob cục bộ để tải lên R2 trong cửa sổ ân hạn 5s dù STT gián đoạn.
            }
          } catch {
            questionRecorder.cancelRecording()
            setRecordingTurnKey(null)
          }
        }
        await flushUnsavedPerTurnAnswers(currentTicket, visibleQuestions, headers, flushedOverrides)
        const res = await kioskExamService.completeSlot(
          currentTicket.id,
          activeSlotState.slotId,
          { reason, confirmUnanswered },
          headers,
        )
        syncServerClock(res.serverUtcNow)
        setConfirmEarlySlotNextOpen(false)
        setSlotSyncFailed(false)
        setActiveAudioCardKey(null)
        setTicket((prev) =>
          prev
            ? {
                ...prev,
                serverNowUtc: res.serverUtcNow,
                activeSlotId: res.activeSlotId,
                activeSectionId:
                  res.activeSectionId !== undefined ? res.activeSectionId : prev.activeSectionId,
                sectionStates:
                  res.sectionStates && res.sectionStates.length > 0
                    ? res.sectionStates
                    : prev.sectionStates,
                slotStates:
                  res.slotStates && res.slotStates.length > 0 ? res.slotStates : prev.slotStates,
              }
            : prev,
        )
        if (reason === 'SLOT_TIMEOUT') {
          setNotice(
            `Hết thời gian Vị trí ${res.completedSlot.slotOrderInSection} — vị trí đã được khóa và chuyển sang bước tiếp theo.`,
          )
          const sameSectionStillActive =
            res.activeSectionId === undefined ||
            res.activeSectionId === currentTicket.activeSectionId
          const hasAnyPendingLocalWork =
            recordedTurnBlobsRef.current.size > 0 || hasDirtyUnfinalizedWritingInView
          if (
            res.allSlotsInSectionFinished &&
            sameSectionStillActive &&
            !hasAnyPendingLocalWork &&
            typeof kioskExamService.completeSection === 'function'
          ) {
            shouldAutoAdvanceSection = true
          }
        } else if (res.unusedSecondsCarriedOver > 0) {
          setNotice(
            `Đã hoàn thành Vị trí ${res.completedSlot.slotOrderInSection} và cộng dồn +${formatRecordingDuration(res.unusedSecondsCarriedOver)} sang vị trí tiếp theo trong Phần.`,
          )
        } else {
          setNotice(
            `Đã hoàn thành Vị trí ${res.completedSlot.slotOrderInSection} và chuyển sang bước tiếp theo.`,
          )
        }
      } catch (slotError) {
        setConfirmEarlySlotNextOpen(false)
        const slotCode = extractErrorCode(slotError)
        if (slotCode === 'SLOT_NOT_TIMED_OUT' || slotCode === 'SECTION_NOT_TIMED_OUT') {
          timedOutSlotsRef.current.delete(activeSlotState.slotId)
          setSlotSyncFailed(false)
          void refreshTicketRef.current?.({ preserveError: false })
          return
        }
        if (reason === 'SLOT_TIMEOUT') {
          timedOutSlotsRef.current.delete(activeSlotState.slotId)
          setSlotSyncFailed(true)
        }
        if (
          slotCode === 'SLOT_LOCKED' ||
          slotCode === 'SECTION_LOCKED' ||
          slotCode === 'TICKET_NOT_IN_PROGRESS' ||
          slotCode === 'SUBMISSION_ALREADY_EXISTS'
        ) {
          if (slotCode === 'SLOT_LOCKED') slotLockedErrorActiveRef.current = true
          if (slotCode === 'SECTION_LOCKED') sectionLockedErrorActiveRef.current = true
          void refreshTicketRef.current?.({
            preserveError: slotCode === 'SLOT_LOCKED' || slotCode === 'SECTION_LOCKED',
          })
        }
        setError(mf04ErrorMessage(slotError))
      } finally {
        completingSlotRef.current = false
        setCompletingSlot(false)
      }
      if (shouldAutoAdvanceSection && mountedRef.current) {
        window.setTimeout(() => {
          void completeCurrentSectionRef.current?.('MANUAL_NEXT', true)
        }, 0)
      }
    },
    [
      activeSlotState,
      answers,
      bridge,
      flushUnsavedPerTurnAnswers,
      hasDirtyUnfinalizedWritingInView,
      isRecordingQuestionTurn,
      questionRecorder,
      recordingTurnKey,
      retryingFollowUpKey,
      submittingTurnKey,
      syncServerClock,
      timestampsByQuestion,
      transcribeQuestionAudio,
      transcribingTurnKey,
      turnDurationsByKey,
      visibleQuestions,
      voiceBaselinesByQuestion,
    ],
  )

  useEffect(() => {
    if (
      !hasStrictSlotTimers ||
      !isInProgress ||
      !canViewQuestions ||
      isSubmitted ||
      isDisciplinaryLocked ||
      requiresByodCheckIn ||
      examTerminatedByServer ||
      duplicateTabDetected ||
      slotSyncFailed ||
      !activeSlotState ||
      activeSlotState.status !== 'IN_PROGRESS' ||
      !activeSlotState.deadlineUtc ||
      rawActiveSlotRemainingSeconds === null ||
      rawActiveSlotRemainingSeconds > 0 ||
      (rawActiveSectionRemainingSeconds !== null && rawActiveSectionRemainingSeconds <= 0) ||
      completingSlot ||
      completingSection ||
      Boolean(submittingTurnKey) ||
      Boolean(transcribingTurnKey) ||
      Boolean(retryingFollowUpKey)
    ) {
      return
    }
    if (timedOutSlotsRef.current.has(activeSlotState.slotId)) return
    timedOutSlotsRef.current.add(activeSlotState.slotId)
    void completeCurrentSlot('SLOT_TIMEOUT', true, {
      preserveError: slotLockedErrorActiveRef.current,
    })
  }, [
    activeSlotState,
    canViewQuestions,
    completeCurrentSlot,
    completingSection,
    completingSlot,
    duplicateTabDetected,
    examTerminatedByServer,
    hasStrictSlotTimers,
    isDisciplinaryLocked,
    isInProgress,
    isSubmitted,
    rawActiveSectionRemainingSeconds,
    rawActiveSlotRemainingSeconds,
    requiresByodCheckIn,
    retryingFollowUpKey,
    slotSyncFailed,
    submittingTurnKey,
    transcribingTurnKey,
  ])

  const flushActiveWorkBeforeTermination = useCallback(
    async (
      targetTicket: KioskWorkstationTicket,
      reasonNotice: string,
      options?: { autoSubmit?: boolean },
    ) => {
      if (terminatingExamRef.current) return
      terminatingExamRef.current = true
      try {
        const headers = bridge.getKioskHeaders(targetTicket.id)
        const flushedOverrides: {
          answersMap?: Record<string, string>
          baselinesMap?: Record<string, string>
          timestampsMap?: Record<string, string | null>
          durationsMap?: Record<string, number>
        } = {}

        if (recordingTurnKey && questionRecorder.isRecording) {
          const activeKey = recordingTurnKey
          const {
            questionId: activeQId,
            questionItemId: activeItemId,
            followUpIndex: activeFuIndex,
          } = parseTurnKey(activeKey)
          const storageKey = turnStorageKey(activeQId, activeFuIndex, activeItemId)
          const startedAtMs = questionRecordingStartedAtRef.current
          questionRecordingStartedAtRef.current = null
          const stoppedAtMs = getCurrentTimestampMs()
          const questionRecSeconds = startedAtMs
            ? Math.max(1, Math.round((stoppedAtMs - startedAtMs) / 1000))
            : 1
          try {
            const questionAudio = await questionRecorder.stopRecording()
            const tailAudio = questionRecorder.getLastTailBlob?.() ?? null
            setRecordingTurnKey(null)
            recordedTurnBlobsRef.current.set(activeKey, questionAudio)
            setHasLocalAudioByKey((current) => ({ ...current, [activeKey]: true }))
            const nextDurations = { ...turnDurationsByKey, [activeKey]: questionRecSeconds }
            flushedOverrides.durationsMap = nextDurations
            setTurnDurationsByKey(nextDurations)
            try {
              const { text, timestampsJson } = await transcribeQuestionAudio(
                questionAudio,
                `question-${activeQId}.webm`,
                recordingVocabularyHintRef.current,
                tailAudio,
              )
              const trimmedText = text.trim()
              if (trimmedText) {
                const nextBaselines = { ...voiceBaselinesByQuestion, [storageKey]: trimmedText }
                const nextAnswers = { ...answers, [storageKey]: trimmedText }
                const nextTimestamps = { ...timestampsByQuestion, [storageKey]: timestampsJson }
                flushedOverrides.baselinesMap = nextBaselines
                flushedOverrides.answersMap = nextAnswers
                flushedOverrides.timestampsMap = nextTimestamps
                setVoiceBaselinesByQuestion(nextBaselines)
                setAnswers(nextAnswers)
                setTimestampsByQuestion(nextTimestamps)
              }
            } catch {
              // Giữ blob ghi âm cục bộ để tải lên R2 dù STT tạm gián đoạn khi hết giờ ca thi.
            }
          } catch {
            questionRecorder.cancelRecording()
            setRecordingTurnKey(null)
          }
        } else if (questionRecorder.isRecording) {
          questionRecorder.cancelRecording()
        }

        const requiresPerTurn =
          hasSections || hasPerTurnFollowUp || hasV4Features || !hasAnyOralQuestion
        if (audioRecorder.isRecording) {
          if (!requiresPerTurn) {
            try {
              const wholeAudio = await audioRecorder.stopRecording()
              recordedExamAudioRef.current = wholeAudio
              setHasRecordedAudioBlob(true)
            } catch {
              audioRecorder.cancelRecording()
            }
          } else {
            audioRecorder.cancelRecording()
          }
        }

        const candidateQuestions = hasSections ? visibleQuestions : questions
        const hasPendingAudio = recordedTurnBlobsRef.current.size > 0
        const hasPendingWriting = candidateQuestions.some((q) => {
          if (!isTextWritingQuestion(q)) return false
          const itemIds = q.items && q.items.length > 0 ? q.items.map((item) => item.id) : [null]
          return itemIds.some((itemId) => {
            const tKey = turnKey(q.questionId, 0, itemId)
            const sKey = turnStorageKey(q.questionId, 0, itemId)
            return (
              !recordedTurnKeysRef.current[tKey] &&
              !recordedTurnKeys[tKey] &&
              Boolean((writingTextsRef.current[sKey] ?? '').trim())
            )
          })
        })
        if (hasPendingAudio || hasPendingWriting) {
          try {
            await flushUnsavedPerTurnAnswers(
              targetTicket,
              candidateQuestions,
              headers,
              flushedOverrides,
            )
          } catch {
            // Không chặn bước đóng phiên nếu máy chủ đã khóa ca thi.
          }
        }

        if (!mountedRef.current) return
        setActiveAudioCardKey(null)
        setExamSessionStarted(false)
        setRecordingTurnKey(null)
        stopMicTest()
        setConfirmEarlyNextOpen(false)
        setConfirmEarlySlotNextOpen(false)
        setConfirmSubmitOpen(false)
        setExamTerminatedByServer(true)
        if (!sectionLockedErrorActiveRef.current && !slotLockedErrorActiveRef.current) {
          setError(reasonNotice)
        }
        if (options?.autoSubmit) {
          setPendingAutoSubmit(true)
        }
      } finally {
        terminatingExamRef.current = false
      }
    },
    [
      answers,
      audioRecorder,
      bridge,
      flushUnsavedPerTurnAnswers,
      hasAnyOralQuestion,
      hasPerTurnFollowUp,
      hasSections,
      hasV4Features,
      questionRecorder,
      questions,
      recordedTurnKeys,
      recordingTurnKey,
      stopMicTest,
      timestampsByQuestion,
      transcribeQuestionAudio,
      turnDurationsByKey,
      visibleQuestions,
      voiceBaselinesByQuestion,
    ],
  )

  useLayoutEffect(() => {
    flushActiveWorkBeforeTerminationRef.current = flushActiveWorkBeforeTermination
  }, [flushActiveWorkBeforeTermination])

  useEffect(() => {
    if (
      !hasSections ||
      !isInProgress ||
      !canViewQuestions ||
      isSubmitted ||
      isDisciplinaryLocked ||
      requiresByodCheckIn ||
      examTerminatedByServer ||
      duplicateTabDetected ||
      sectionSyncFailed ||
      !activeSectionState ||
      activeSectionState.status !== 'IN_PROGRESS' ||
      !activeSectionState.deadlineUtc ||
      rawActiveSectionRemainingSeconds === null ||
      rawActiveSectionRemainingSeconds > 0 ||
      completingSection ||
      completingSlot ||
      Boolean(submittingTurnKey) ||
      Boolean(transcribingTurnKey) ||
      Boolean(retryingFollowUpKey)
    ) {
      return
    }
    if (timedOutSectionsRef.current.has(activeSectionState.sectionId)) return
    timedOutSectionsRef.current.add(activeSectionState.sectionId)
    void completeCurrentSection('SECTION_TIMEOUT', true, {
      preserveError: sectionLockedErrorActiveRef.current,
    })
  }, [
    activeSectionState,
    canViewQuestions,
    completeCurrentSection,
    completingSection,
    completingSlot,
    duplicateTabDetected,
    examTerminatedByServer,
    hasSections,
    isDisciplinaryLocked,
    isInProgress,
    isSubmitted,
    rawActiveSectionRemainingSeconds,
    requiresByodCheckIn,
    retryingFollowUpKey,
    sectionSyncFailed,
    submittingTurnKey,
    transcribingTurnKey,
  ])

  useEffect(() => {
    const currentTicket = ticketRef.current
    if (
      !currentTicket ||
      !isInProgress ||
      !canViewQuestions ||
      isSubmitted ||
      isDisciplinaryLocked ||
      requiresByodCheckIn ||
      examTerminatedByServer ||
      duplicateTabDetected ||
      totalExamRemainingSeconds === null ||
      totalExamRemainingSeconds > 0 ||
      completingSection ||
      completingSlot ||
      busy ||
      Boolean(submittingTurnKey) ||
      Boolean(transcribingTurnKey) ||
      Boolean(retryingFollowUpKey)
    ) {
      return
    }
    // Nếu Phần hiện tại cũng đang hết giờ, nhường luồng SECTION_TIMEOUT đóng Phần và tự chốt bài ở Phần cuối.
    if (
      hasSections &&
      activeSectionState?.status === 'IN_PROGRESS' &&
      activeSectionState.deadlineUtc &&
      rawActiveSectionRemainingSeconds !== null &&
      rawActiveSectionRemainingSeconds <= 0
    ) {
      return
    }
    if (examTimeoutHandledTicketIdRef.current === currentTicket.id) return
    examTimeoutHandledTicketIdRef.current = currentTicket.id
    void flushActiveWorkBeforeTermination(
      currentTicket,
      'Đã hết thời gian làm bài theo đồng hồ máy chủ. Hệ thống đang lưu bài làm và tự động nộp bài...',
      { autoSubmit: true },
    )
  }, [
    activeSectionState,
    busy,
    canViewQuestions,
    completingSection,
    completingSlot,
    duplicateTabDetected,
    examTerminatedByServer,
    flushActiveWorkBeforeTermination,
    hasSections,
    isDisciplinaryLocked,
    isInProgress,
    isSubmitted,
    rawActiveSectionRemainingSeconds,
    requiresByodCheckIn,
    retryingFollowUpKey,
    submittingTurnKey,
    totalExamRemainingSeconds,
    transcribingTurnKey,
  ])

  const refreshTicket = async (options?: { preserveError?: boolean }): Promise<boolean> => {
    setBusy(true)
    if (!options?.preserveError) {
      sectionLockedErrorActiveRef.current = false
      slotLockedErrorActiveRef.current = false
      setError(null)
    }
    try {
      const headers = bridge.getKioskHeaders(ticketRef.current?.id)
      const currentTicket = await kioskExamService.getCurrentTicket(headers)
      const hydrated = await hydrateTicketWithServerState(currentTicket)
      ticketRef.current = hydrated
      setTicket(hydrated)
      setTicketLoadErrorStatus(null)
      setSectionSyncFailed(false)
      setSlotSyncFailed(false)
      if (hydrated.status.trim().toUpperCase() === 'IN_PROGRESS' && !hydrated.isKioskLocked) {
        setExamTerminatedByServer(false)
      }
      if (hydrated.status.trim().toUpperCase() !== 'IN_PROGRESS') {
        setRecordingSeconds(0)
        setExamSessionStarted(false)
      }
      return true
    } catch (requestError) {
      const code = extractErrorCode(requestError)
      if (code === 'ACTIVE_SESSION_CONFLICT' || code === 'DEVICE_MISMATCH') {
        cancelRecordersRef.current()
        setExamSessionStarted(false)
        setRecordingTurnKey(null)
        stopMicTest()
        setConfirmEarlyNextOpen(false)
        setConfirmEarlySlotNextOpen(false)
        setConfirmSubmitOpen(false)
        setNeedsSessionRebind(true)
      }
      setTicketLoadErrorStatus(extractErrorHttpStatus(requestError))
      setError(mf04ErrorMessage(requestError))
      return false
    } finally {
      setBusy(false)
    }
  }

  useLayoutEffect(() => {
    refreshTicketRef.current = refreshTicket
  })

  const handleCheckIn = async () => {
    if (!ticket) return
    setBusy(true)
    sectionLockedErrorActiveRef.current = false
    slotLockedErrorActiveRef.current = false
    setError(null)
    try {
      const checkInRes = await kioskExamService.checkInTicket(
        ticket.id,
        {
          deviceId: bridge.getDeviceId(),
          kioskVersion: bridge.getKioskVersion(),
        },
        bridge.getKioskHeaders(ticket.id),
      )
      if (checkInRes.autoSubmittedOnTimeout) {
        if (user?.id) {
          bridge.clearDraft(officialExamSessionDraftKey(user.id, ticket.id))
          bridge.clearDraft(officialExamNotepadDraftKey(user.id, ticket.id))
        }
        void clearWritingDraftsForTicketLocal(ticket.id)
        mediaCacheRef.current?.revokeAll()
        setCachedMediaUrlByKey({})
        bridge.clearSessionToken(ticket.id)
        setSealed(true)
      } else if (checkInRes.activeSessionToken) {
        bridge.setSessionToken(ticket.id, checkInRes.activeSessionToken)
      }
      setNeedsSessionRebind(false)
      setSecurityWarning(null)
      setExamTerminatedByServer(false)
      const refreshed = await refreshTicket({ preserveError: Boolean(checkInRes.autoSubmittedOnTimeout) })
      if (checkInRes.autoSubmittedOnTimeout && !refreshed) {
        setError(null)
        setIsSuspended(false)
        ticketLockedLocallyRef.current = false
        setTicket((prev) =>
          prev
            ? {
                ...prev,
                status: isSubmittedTicketStatus(checkInRes.status)
                  ? checkInRes.status
                  : 'SUBMITTED',
                isKioskLocked: true,
                activeSectionId: null,
                activeSlotId: null,
                sectionStates: checkInRes.sectionStates ?? prev.sectionStates,
                slotStates: checkInRes.slotStates ?? prev.slotStates,
              }
            : prev,
        )
      }
      if (refreshed || checkInRes.autoSubmittedOnTimeout) {
        const latestQuestions = ticketRef.current?.questions ?? ticket.questions
        const hasOralAfterCheckIn =
          latestQuestions.length === 0 || latestQuestions.some((q) => !isTextWritingQuestion(q))
        setNotice(
          checkInRes.autoSubmittedOnTimeout
            ? 'Thời gian thi đã kết thúc trong quá trình khôi phục thiết bị — hệ thống đã tự động chốt và nộp bài của bạn.'
            : !hasOralAfterCheckIn
              ? 'Điểm danh nhận máy thành công. Đề thi viết luận không yêu cầu kiểm tra micro — bạn có thể bắt đầu làm bài ngay.'
              : 'Điểm danh nhận máy thành công. Hãy kiểm tra microphone (≥ 60dB) và bắt đầu ghi âm bài thi.',
        )
      }
    } catch (requestError) {
      const code = extractErrorCode(requestError)
      if (code === 'ACTIVE_SESSION_CONFLICT' || code === 'DEVICE_MISMATCH') {
        setNeedsSessionRebind(true)
      }
      setError(mf04ErrorMessage(requestError))
    } finally {
      setBusy(false)
    }
  }

  const handleTestMicrophone = async () => {
    if (!ticket || !isInProgress || isSubmitted || busy) return
    if (isTestingMic) {
      stopMicTest()
      return
    }
    setError(null)
    const AudioContextCtor = getBrowserAudioContextCtor()

    if (!AudioContextCtor || !navigator.mediaDevices?.getUserMedia) {
      setMicTested(false)
      setMicPeakDb(0)
      setError(
        'Trình duyệt chưa hỗ trợ hoặc chưa cấp quyền truy cập micro. Không thể bỏ qua bước kiểm tra micro ≥ 60dB — vui lòng kiểm tra quyền micro hoặc liên hệ Giám thị.',
      )
      return
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          channelCount: 1,
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      })
      if (!mountedRef.current) {
        stream.getTracks().forEach((track) => track.stop())
        return
      }
      micTestStreamRef.current = stream
      const context = new AudioContextCtor()
      micTestContextRef.current = context
      if (context.state === 'suspended') {
        await context.resume().catch(() => undefined)
      }
      if (!mountedRef.current) {
        stopMicTest()
        return
      }
      const source = context.createMediaStreamSource(stream)
      const analyser = context.createAnalyser()
      analyser.fftSize = 1024
      analyser.smoothingTimeConstant = 0.25
      source.connect(analyser)
      const buffer = new Float32Array(
        new ArrayBuffer(analyser.fftSize * Float32Array.BYTES_PER_ELEMENT),
      )

      setIsTestingMic(true)
      setNotice('Hãy nói thử vào microphone trong 30 giây để kiểm tra ngưỡng âm thanh ≥ 60dB...')
      const startedAt = Date.now()

      micTestTimerRef.current = window.setInterval(() => {
        if (!mountedRef.current) {
          stopMicTest()
          return
        }
        analyser.getFloatTimeDomainData(buffer)
        let sumSquares = 0
        for (let i = 0; i < buffer.length; i += 1) {
          const sample = buffer[i]
          sumSquares += sample * sample
        }
        const rms = Math.sqrt(sumSquares / buffer.length)
        const estimatedDb =
          rms > 0.0001
            ? Math.min(100, Math.max(30, Math.round(94 + 20 * Math.log10(rms / 0.25))))
            : 30
        setMicPeakDb((prev) => Math.max(prev, estimatedDb))

        if (estimatedDb >= 60) {
          setMicTested(true)
          stopMicTest()
          setNotice(
            `Kiểm tra Microphone đạt chuẩn (${estimatedDb}dB ≥ 60dB). Hãy bấm "Bắt đầu ghi âm & Vào chế độ làm bài toàn màn hình" để mở đề thi.`,
          )
          return
        }

        if (Date.now() - startedAt >= 30_000) {
          stopMicTest()
          setError(
            'Hết 30 giây kiểm tra nhưng cường độ âm thanh chưa đạt 60dB. Vui lòng kiểm tra lại microphone và nói rõ hơn.',
          )
        }
      }, 100)
    } catch (micError) {
      stopMicTest()
      if (mountedRef.current) {
        setError(mf04ErrorMessage(micError))
      }
    }
  }

  const handleCheckInPhotoUploaded = useCallback((response: TicketCheckInPhotoResponse) => {
    setError(null)
    setTicket((prev) => {
      if (!prev) return prev
      const next = {
        ...prev,
        hasCheckInPhoto: response.hasCheckInPhoto,
        checkInPhotoCapturedAtUtc: response.capturedAtUtc,
      }
      ticketRef.current = next
      return next
    })
    setNotice('Đã chụp và lưu ảnh xác thực khuôn mặt thành công.')
  }, [])

  const handleConfirmCameraUnavailable = useCallback(
    async (details: string) => {
      const current = ticketRef.current
      if (!current || current.requireCheckInPhoto) return
      try {
        if (typeof kioskExamService.logAntiCheat === 'function') {
          await kioskExamService.logAntiCheat(
            {
              ticketId: current.id,
              shiftId: current.shiftId,
              studentId: current.studentId,
              eventType: 'CAMERA_UNAVAILABLE_AT_CHECKIN',
              severity: 'low',
              details,
            },
            bridge.getKioskHeaders(current.id),
          )
        }
      } catch {
        // Ghi log thiếu camera là best-effort (severity=low), không chặn thí sinh khi requireCheckInPhoto=false.
      }
      if (!mountedRef.current) return
      setCameraFallbackTicketId(current.id)
      setError(null)
      setNotice(
        'Đã ghi nhận thiếu camera cho Giám thị đối chiếu thẻ SV trực tiếp. Bạn có thể tiếp tục bắt đầu làm bài.',
      )
    },
    [bridge],
  )

  const handleRequestDirectCheckInVerification = useCallback(
    async (reason: string) => {
      const current = ticketRef.current
      if (!current || typeof kioskExamService.requestDirectCheckInVerification !== 'function') {
        return
      }
      setError(null)
      try {
        const res = await kioskExamService.requestDirectCheckInVerification(
          current.id,
          reason,
          bridge.getKioskHeaders(current.id),
        )
        if (!mountedRef.current) return
        setTicket((prev) => {
          if (!prev || prev.id !== current.id) return prev
          const next: KioskWorkstationTicket = {
            ...prev,
            directCheckInVerificationStatus: res.status,
            directCheckInVerificationRequestedAtUtc: res.requestedAtUtc,
            directCheckInVerificationConfirmedAtUtc: res.confirmedAtUtc,
          }
          ticketRef.current = next
          return next
        })
        setNotice(
          res.status === 'CONFIRMED'
            ? 'Giám thị đã xác nhận đối chiếu trực tiếp. Bạn có thể bắt đầu làm bài.'
            : 'Đã gửi yêu cầu Giám thị xác minh trực tiếp. Vui lòng xuất trình thẻ SV/CCCD tại phòng thi.',
        )
      } catch (reqError) {
        if (!mountedRef.current) return
        setError(mf04ErrorMessage(reqError))
      }
    },
    [bridge],
  )

  const handleStartRecording = async () => {
    if (!ticket || !isInProgress || isSubmitted || busy || kiosk.isLocked) return
    if (!canProceedCheckInPhoto) {
      setError(
        requireCheckInPhoto
          ? checkInPhotoPolicy === 'REQUIRED_WITH_PROCTOR_FALLBACK'
            ? 'Vui lòng chụp ảnh xác thực khuôn mặt hoặc gửi yêu cầu Giám thị đối chiếu trực tiếp trước khi vào làm bài.'
            : 'Kỳ thi này bắt buộc chụp ảnh xác thực khuôn mặt trước khi vào làm bài. Vui lòng cấp quyền camera hoặc báo Giám thị.'
          : 'Vui lòng hoàn tất bước "Chụp ảnh xác thực khuôn mặt" (hoặc xác nhận thiếu camera để Giám thị kiểm tra trực tiếp) trước khi bắt đầu làm bài.',
      )
      return
    }
    if (!hasCheckInPhoto && !requireCheckInPhoto && !cameraApiAvailable && !cameraUnavailableConfirmed) {
      void handleConfirmCameraUnavailable(
        'CameraUnavailable: Trình duyệt không hỗ trợ API camera tại bước Pre-Check Web Fallback.',
      )
    }
    if (hasAnyOralQuestion) {
      if (isWebmUnsupportedBrowser) {
        setError(
          'Trình duyệt hiện tại không hỗ trợ ghi âm định dạng WebM (audio/webm) bắt buộc cho phòng thi thật. Vui lòng mở lại bằng Desktop Kiosk hoặc Chrome/Edge.',
        )
        return
      }
      const AudioContextCtor = getBrowserAudioContextCtor()
      if (!AudioContextCtor || !navigator.mediaDevices?.getUserMedia) {
        setError(
          'Trình duyệt chưa hỗ trợ hoặc chưa cấp quyền truy cập micro. Vui lòng kiểm tra quyền micro hoặc liên hệ Giám thị.',
        )
        return
      }
      if (!micTested) {
        setError(
          'Vui lòng bấm "Kiểm tra Microphone (≥ 60dB)" và đạt ngưỡng âm thanh trước khi bắt đầu ghi âm bài thi.',
        )
        return
      }
    }
    stopMicTest()
    setError(null)
    try {
      const hasActiveStartedSection = (ticket.sectionStates ?? []).some(
        (st) => st.status === 'IN_PROGRESS' && Boolean(st.startedAt),
      )
      if (
        !ticket.examStartedAt &&
        !hasActiveStartedSection &&
        typeof kioskExamService.startExam === 'function'
      ) {
        const started = await kioskExamService.startExam(
          ticket.id,
          bridge.getKioskHeaders(ticket.id),
        )
        if (started.autoSubmittedOnTimeout) {
          await refreshTicket({ preserveError: false })
          return
        }
        setTicket((prev) =>
          prev && prev.id === ticket.id
            ? {
                ...prev,
                examStartedAt: started.examStartedAt,
                examDeadlineUtc: started.examDeadlineUtc ?? prev.examDeadlineUtc,
                activeSectionId:
                  started.activeSectionId !== undefined
                    ? started.activeSectionId
                    : prev.activeSectionId,
                activeSlotId:
                  started.activeSlotId !== undefined ? started.activeSlotId : prev.activeSlotId,
                activeSlotDeadlineUtc:
                  started.activeSlotDeadlineUtc !== undefined
                    ? started.activeSlotDeadlineUtc
                    : prev.activeSlotDeadlineUtc,
              }
            : prev,
        )
        await refreshTicket({ preserveError: false })
      }
      await bridge.enterFullscreen()
      if (hasSections || hasPerTurnFollowUp || hasV4Features || !hasAnyOralQuestion) {
        setExamSessionStarted(true)
      } else {
        await audioRecorder.startRecording()
      }
      recordingStartedAtRef.current = Date.now()
      setRecordingSeconds(0)
      setNotice(
        !hasAnyOralQuestion
          ? 'Đã vào chế độ làm bài viết luận toàn màn hình. Bài viết tự động lưu cục bộ mỗi 3 giây và đồng bộ máy chủ định kỳ.'
          : hasSections || hasPerTurnFollowUp || hasV4Features
            ? 'Đã vào chế độ làm bài toàn màn hình. Hãy thực hiện ghi âm hoặc soạn thảo theo từng câu hỏi và lưu lên hệ thống.'
            : 'Đang ghi âm toàn bộ bài thi trong chế độ làm bài toàn màn hình. Không rời khỏi màn hình phòng thi.',
      )
    } catch (recordingError) {
      setError(mf04ErrorMessage(recordingError))
    }
  }

  const applyTranscribedTurnResult = (
    questionId: string,
    questionNumber: number,
    followUpIndex: number,
    text: string,
    timestampsJson: string | null,
    questionRecSeconds: number,
    recoveredFromSegmentError: boolean,
    questionItemId: string | null = null,
    subItemOrderIndex: number | null = null,
  ) => {
    if (!ticket) return
    const key = turnKey(questionId, followUpIndex, questionItemId)
    const label = questionItemId
      ? `Câu ${questionNumber} · Ý ${subItemOrderIndex ?? 1}`
      : followUpIndex === 0
        ? `Câu ${questionNumber}`
        : `Câu ${questionNumber} (Câu phụ #${followUpIndex})`
    const targetQuestion = questions.find((q) => q.questionId === questionId)
    const qConfig = resolveQuestionRuntimeConfig(targetQuestion, ticket)
    if (isLikelySilentOrInvalidTranscript(text, questionRecSeconds)) {
      recordedTurnBlobsRef.current.delete(key)
      setHasLocalAudioByKey((current) => ({ ...current, [key]: false }))
      setSttFailedTurnKeys((current) => ({ ...current, [key]: false }))
      setError(
        `Không nhận diện được giọng nói hợp lệ cho ${label}. Vui lòng nói rõ vào microphone và thu âm lại.`,
      )
      return
    }
    if (
      followUpIndex === 0 &&
      !questionItemId &&
      targetQuestion?.archetypeCode !== 'ORAL_CLOZE_READ_ALOUD' &&
      looksLikeQuestionEcho(text, {
        title: targetQuestion?.title || '',
        content: targetQuestion?.content || '',
      })
    ) {
      recordedTurnBlobsRef.current.delete(key)
      setHasLocalAudioByKey((current) => ({ ...current, [key]: false }))
      setSttFailedTurnKeys((current) => ({ ...current, [key]: false }))
      setError(
        `Bản thu âm ${label} chỉ lặp lại nội dung đề thi hoặc tiếng vọng. Vui lòng thu âm lại câu trả lời của bạn.`,
      )
      return
    }

    setSttFailedTurnKeys((current) => ({ ...current, [key]: false }))
    const storageKey = turnStorageKey(questionId, followUpIndex, questionItemId)
    const currentTakes = localTakesByKeyRef.current[key]
    if (currentTakes?.length) {
      const activeTakeNumber =
        selectedTakeByKeyRef.current[key] ?? currentTakes[currentTakes.length - 1].takeNumber
      const updatedTakes = currentTakes.map((take) =>
        take.takeNumber === activeTakeNumber
          ? {
              ...take,
              storageKey,
              baselineTranscript: text,
              editedTranscript: text,
              timestampsJson,
            }
          : take,
      )
      localTakesByKeyRef.current = { ...localTakesByKeyRef.current, [key]: updatedTakes }
      setLocalTakesByKey(localTakesByKeyRef.current)
    }
    setVoiceBaselinesByQuestion((current) => ({ ...current, [storageKey]: text }))
    setAnswers((current) => ({ ...current, [storageKey]: text }))
    setRevisionErrorsByQuestion((current) => ({ ...current, [storageKey]: null }))
    setRevisionPercentByQuestion((current) => ({ ...current, [storageKey]: 0 }))
    setTimestampsByQuestion((current) => ({
      ...current,
      [storageKey]: timestampsJson,
    }))
    if (!qConfig.isVoiceOnly) {
      const bufferSeconds = qConfig.transcriptBufferSeconds
      const currentNow = getCurrentTimestampMs()
      const deadline = currentNow + bufferSeconds * 1000
      setBufferDeadlinesByQuestion((current) => ({ ...current, [storageKey]: deadline }))
      setNowTimestamp(currentNow)
    }
    setNotice(
      recoveredFromSegmentError
        ? `Đã bóc băng lại toàn bộ bản ghi âm cho ${label} (khôi phục sau gián đoạn mạng tạm thời).`
        : `Đã ghi nhận bản bóc băng giọng nói cho ${label}.`,
    )
  }

  const handleRetrySttTurn = async (
    questionId: string,
    questionNumber: number,
    followUpIndex: number,
    questionItemId: string | null = null,
    subItemOrderIndex: number | null = null,
  ) => {
    if (
      !ticket ||
      !isInProgress ||
      !isExamSessionActive ||
      isSubmitted ||
      busy ||
      completingSection ||
      completingSectionRef.current ||
      completingSlot ||
      completingSlotRef.current ||
      isTurnBusy
    ) {
      return
    }
    const key = turnKey(questionId, followUpIndex, questionItemId)
    const cachedAudio = recordedTurnBlobsRef.current.get(key)
    if (!cachedAudio) {
      setSttFailedTurnKeys((current) => ({ ...current, [key]: false }))
      setError('Không còn tệp ghi âm trong bộ nhớ tạm. Vui lòng bấm thu âm lại câu trả lời.')
      return
    }
    const label = questionItemId
      ? `Câu ${questionNumber} · Ý ${subItemOrderIndex ?? 1}`
      : followUpIndex === 0
        ? `Câu ${questionNumber}`
        : `Câu ${questionNumber} (Câu phụ #${followUpIndex})`
    setTranscribingTurnKey(key)
    setError(null)
    setNotice(`Đang thử bóc băng lại giọng nói ${label}...`)
    try {
      const { text, timestampsJson, recoveredFromSegmentError } = await transcribeQuestionAudio(
        cachedAudio,
        `question-${questionNumber}${subItemOrderIndex ? `-i${subItemOrderIndex}` : ''}-fu${followUpIndex}-${questionId}.webm`,
        buildQuestionVocabularyHint(questionId),
      )
      applyTranscribedTurnResult(
        questionId,
        questionNumber,
        followUpIndex,
        text,
        timestampsJson,
        turnDurationsByKey[key] ?? 2,
        recoveredFromSegmentError,
        questionItemId,
        subItemOrderIndex,
      )
    } catch (sttError) {
      setSttFailedTurnKeys((current) => ({ ...current, [key]: true }))
      setError(
        `${mf04ErrorMessage(sttError)} (Bản ghi âm vẫn được giữ an toàn — hãy bấm "Thử bóc băng lại").`,
      )
    } finally {
      setTranscribingTurnKey(null)
    }
  }

  const getTurnRecordingPolicy = (
    questionId: string,
    followUpIndex: number,
    key: string,
  ) => {
    const targetQ = questions.find((q) => q.questionId === questionId)
    const cfg = resolveQuestionRuntimeConfig(targetQ, ticket)
    const maxReRecordings = followUpIndex > 0 ? 0 : cfg.maxReRecordings
    const maxTakes = 1 + maxReRecordings
    const serverCount = serverRecordingCountByKey[key] ?? 0
    const localTakes = localTakesByKey[key] ?? []
    const serverTakes = serverTakesByKey[key] ?? []
    const totalTakesUsed = serverCount + localTakes.length
    const isFinalized = Boolean(recordingFinalizedByKey[key])
    const hasPendingLocalAfterServer = serverCount > 0 && localTakes.length > 0
    const canRecordMore = !isFinalized && totalTakesUsed < maxTakes && !hasPendingLocalAfterServer
    const canReRecordAfterSave =
      Boolean(recordedTurnKeys[key]) &&
      !isFinalized &&
      followUpIndex === 0 &&
      !cfg.isRoleplay &&
      !cfg.hasFollowUp &&
      hasSections &&
      totalTakesUsed < maxTakes &&
      !hasPendingLocalAfterServer
    const canSelectServerTakes =
      !isFinalized &&
      localTakes.length === 0 &&
      serverCount > 0 &&
      serverTakes.length > 1 &&
      followUpIndex === 0 &&
      hasSections &&
      !cfg.isRoleplay &&
      !cfg.hasFollowUp
    const canFinalizeServerTake =
      !isFinalized &&
      localTakes.length === 0 &&
      serverCount > 0 &&
      maxTakes > 1 &&
      followUpIndex === 0 &&
      hasSections &&
      !cfg.isRoleplay &&
      !cfg.hasFollowUp
    const selectedTakeNumber =
      selectedTakeByKey[key] ??
      localTakes[localTakes.length - 1]?.takeNumber ??
      serverTakes[serverTakes.length - 1]?.takeNumber ??
      (serverCount > 0 ? serverCount : 1)
    const selectedLocalTake =
      localTakes.find((take) => take.takeNumber === selectedTakeNumber) ?? null
    const selectedServerTake =
      serverTakes.find((take) => take.takeNumber === selectedTakeNumber) ?? null
    const playbackUrl = cfg.allowRecordingPlayback
      ? (selectedLocalTake?.objectUrl ||
          selectedServerTake?.playbackUrl ||
          (localTakes.length > 0 ? localTakes[localTakes.length - 1]?.objectUrl : null) ||
          serverPlaybackUrlByKey[key] ||
          null)
      : null
    return {
      maxReRecordings,
      maxTakes,
      serverCount,
      localTakes,
      serverTakes,
      totalTakesUsed,
      isFinalized,
      hasPendingLocalAfterServer,
      canRecordMore,
      canReRecordAfterSave,
      canSelectServerTakes,
      canFinalizeServerTake,
      allowRecordingPlayback: cfg.allowRecordingPlayback,
      selectedTakeNumber,
      playbackUrl,
    }
  }

  const syncEditedTranscriptOnActiveTake = (key: string, nextValue: string) => {
    const takes = localTakesByKeyRef.current[key]
    if (!takes?.length) return
    const activeTakeNumber =
      selectedTakeByKeyRef.current[key] ?? takes[takes.length - 1].takeNumber
    const updatedTakes = takes.map((take) =>
      take.takeNumber === activeTakeNumber ? { ...take, editedTranscript: nextValue } : take,
    )
    localTakesByKeyRef.current = { ...localTakesByKeyRef.current, [key]: updatedTakes }
    setLocalTakesByKey(localTakesByKeyRef.current)
  }

  const handleSelectLocalTake = (key: string, takeNumber: number) => {
    if (
      Boolean(recordingTurnKey) ||
      Boolean(transcribingTurnKey) ||
      Boolean(submittingTurnKey) ||
      Boolean(selectingTakeTurnKey)
    ) {
      return
    }
    const takes = localTakesByKeyRef.current[key] ?? []
    const matched = takes.find((take) => take.takeNumber === takeNumber)
    if (!matched) return
    selectedTakeByKeyRef.current = { ...selectedTakeByKeyRef.current, [key]: takeNumber }
    setSelectedTakeByKey(selectedTakeByKeyRef.current)
    recordedTurnBlobsRef.current.set(key, matched.blob)
    setTurnDurationsByKey((current) => ({ ...current, [key]: matched.durationSeconds }))
    setVoiceBaselinesByQuestion((current) => ({
      ...current,
      [matched.storageKey]: matched.baselineTranscript,
    }))
    setAnswers((current) => ({
      ...current,
      [matched.storageKey]: matched.editedTranscript,
    }))
    setTimestampsByQuestion((current) => ({
      ...current,
      [matched.storageKey]: matched.timestampsJson,
    }))
    const check = matched.baselineTranscript.trim()
      ? checkTranscriptRevision(matched.baselineTranscript, matched.editedTranscript)
      : { isAllowed: true, wordChangeRatio: 0, reason: null }
    setRevisionPercentByQuestion((current) => ({
      ...current,
      [matched.storageKey]: Math.round(check.wordChangeRatio * 100),
    }))
    setRevisionErrorsByQuestion((current) => ({
      ...current,
      [matched.storageKey]: check.isAllowed ? null : check.reason,
    }))
  }

  const handleSelectServerTake = async (
    questionId: string,
    questionItemId: string | null,
    takeNumber: number,
    finalize: boolean,
  ) => {
    if (
      !ticket ||
      !isInProgress ||
      !isExamSessionActive ||
      isSubmitted ||
      busy ||
      completingSection ||
      completingSectionRef.current ||
      completingSlot ||
      completingSlotRef.current ||
      Boolean(recordingTurnKey) ||
      Boolean(transcribingTurnKey) ||
      Boolean(submittingTurnKey) ||
      Boolean(selectingTakeTurnKey)
    ) {
      return
    }
    const key = turnKey(questionId, 0, questionItemId)
    const expectedRecordingCount = serverRecordingCountByKeyRef.current[key] ?? 0
    if (expectedRecordingCount <= 0 || recordingFinalizedByKey[key]) {
      return
    }

    setSelectingTakeTurnKey(key)
    setError(null)
    try {
      const result = await kioskExamService.selectRecording(
        ticket.id,
        {
          questionId,
          ...(questionItemId ? { questionItemId } : {}),
          expectedRecordingCount,
          takeNumber,
          finalize,
        },
        bridge.getKioskHeaders(ticket.id),
      )
      serverRecordingCountByKeyRef.current = {
        ...serverRecordingCountByKeyRef.current,
        [key]: result.recordingCount,
      }
      setServerRecordingCountByKey(serverRecordingCountByKeyRef.current)
      selectedTakeByKeyRef.current = {
        ...selectedTakeByKeyRef.current,
        [key]: result.selectedTakeNumber,
      }
      setSelectedTakeByKey(selectedTakeByKeyRef.current)
      const matchedServerTake = (serverTakesByKeyRef.current[key] ?? []).find(
        (take) => take.takeNumber === result.selectedTakeNumber,
      )
      if (matchedServerTake) {
        setServerPlaybackUrlByKey((current) => ({
          ...current,
          [key]: matchedServerTake.playbackUrl ?? null,
        }))
      }
      if (result.isFinalized) {
        setRecordingFinalizedByKey((current) => ({ ...current, [key]: true }))
        setNotice(`Đã chốt Lượt ${result.selectedTakeNumber} để gửi chấm điểm.`)
      } else {
        setNotice(`Đã chọn Lượt ${result.selectedTakeNumber} làm bản ghi âm hiện tại.`)
      }
    } catch (selectError) {
      const code = extractErrorCode(selectError)
      if (code === 'AUDIO_ALREADY_SEALED') {
        setRecordingFinalizedByKey((current) => ({ ...current, [key]: true }))
        void refreshTicket({ preserveError: false })
      } else if (code === 'SLOT_LOCKED' || code === 'SECTION_LOCKED' || code === 'CONFLICT') {
        void refreshTicket({ preserveError: true })
      }
      setError(mf04ErrorMessage(selectError))
    } finally {
      setSelectingTakeTurnKey(null)
    }
  }

  const handleToggleTurnVoice = async (
    questionId: string,
    questionNumber: number,
    followUpIndex: number,
    questionItemId: string | null = null,
    subItemOrderIndex: number | null = null,
  ) => {
    if (
      !ticket ||
      !isInProgress ||
      !isExamSessionActive ||
      isSubmitted ||
      busy ||
      completingSection ||
      completingSectionRef.current ||
      completingSlot ||
      completingSlotRef.current ||
      Boolean(submittingTurnKey) ||
      Boolean(retryingFollowUpKey) ||
      Boolean(selectingTakeTurnKey)
    ) {
      return
    }
    const key = turnKey(questionId, followUpIndex, questionItemId)
    const label = questionItemId
      ? `Câu ${questionNumber} · Ý ${subItemOrderIndex ?? 1}`
      : followUpIndex === 0
        ? `Câu ${questionNumber}`
        : `Câu ${questionNumber} (Câu phụ #${followUpIndex})`
    sectionLockedErrorActiveRef.current = false
    slotLockedErrorActiveRef.current = false
    setError(null)

    if (recordingTurnKey === key && questionRecorder.isRecording) {
      setTranscribingTurnKey(key)
      const startedAtMs = questionRecordingStartedAtRef.current
      questionRecordingStartedAtRef.current = null
      try {
        const questionAudio = await questionRecorder.stopRecording()
        const tailAudio = questionRecorder.getLastTailBlob?.() ?? null
        const stoppedAtMs = getCurrentTimestampMs()
        const questionRecSeconds = startedAtMs
          ? Math.max(1, Math.round((stoppedAtMs - startedAtMs) / 1000))
          : 1
        setRecordingTurnKey(null)
        recordedTurnBlobsRef.current.set(key, questionAudio)
        const prevLocalTakes = localTakesByKeyRef.current[key] ?? []
        const baseServerCount = serverRecordingCountByKeyRef.current[key] ?? 0
        const nextTakeNumber = baseServerCount + prevLocalTakes.length + 1
        const objectUrl =
          typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function'
            ? URL.createObjectURL(questionAudio)
            : ''
        if (objectUrl) localTakeObjectUrlsRef.current.add(objectUrl)
        const updatedTakes: LocalRecordingTake[] = [
          ...prevLocalTakes,
          {
            takeNumber: nextTakeNumber,
            storageKey: turnStorageKey(questionId, followUpIndex, questionItemId),
            blob: questionAudio,
            durationSeconds: questionRecSeconds,
            objectUrl,
            baselineTranscript: '',
            editedTranscript: '',
            timestampsJson: null,
          },
        ]
        localTakesByKeyRef.current = { ...localTakesByKeyRef.current, [key]: updatedTakes }
        setLocalTakesByKey(localTakesByKeyRef.current)
        selectedTakeByKeyRef.current = { ...selectedTakeByKeyRef.current, [key]: nextTakeNumber }
        setSelectedTakeByKey(selectedTakeByKeyRef.current)
        setHasLocalAudioByKey((current) => ({ ...current, [key]: true }))
        setTurnDurationsByKey((current) => ({ ...current, [key]: questionRecSeconds }))

        setNotice(`Đang bóc băng giọng nói ${label}...`)
        const { text, timestampsJson, recoveredFromSegmentError } = await transcribeQuestionAudio(
          questionAudio,
          `question-${questionNumber}${subItemOrderIndex ? `-i${subItemOrderIndex}` : ''}-fu${followUpIndex}-${questionId}.webm`,
          buildQuestionVocabularyHint(questionId),
          tailAudio,
        )
        applyTranscribedTurnResult(
          questionId,
          questionNumber,
          followUpIndex,
          text,
          timestampsJson,
          questionRecSeconds,
          recoveredFromSegmentError,
          questionItemId,
          subItemOrderIndex,
        )
      } catch (sttError) {
        setRecordingTurnKey(null)
        if (recordedTurnBlobsRef.current.has(key)) {
          setSttFailedTurnKeys((current) => ({ ...current, [key]: true }))
          setError(
            `${mf04ErrorMessage(sttError)} (Bản ghi âm đã được giữ lại trong bộ nhớ tạm — bấm "Thử bóc băng lại" để không phải nói lại).`,
          )
        } else {
          setError(mf04ErrorMessage(sttError))
        }
      } finally {
        setTranscribingTurnKey(null)
      }
      return
    }

    if (isEffectiveTurnLocked || Boolean(transcribingTurnKey)) {
      return
    }
    if (recordingTurnKey && recordingTurnKey !== key) {
      setError('Đang ghi âm ở câu khác — vui lòng dừng và lưu câu hiện tại trước.')
      return
    }
    const recPolicy = getTurnRecordingPolicy(questionId, followUpIndex, key)
    if (!recPolicy.canRecordMore) {
      setError(
        recPolicy.hasPendingLocalAfterServer
          ? `Vui lòng lưu lượt ghi âm hiện tại cho ${label} trước khi thu thêm lượt mới.`
          : `Bạn đã dùng hết số lượt ghi âm cho phép (${recPolicy.totalTakesUsed}/${recPolicy.maxTakes}) cho ${label}.`,
      )
      return
    }
    questionSegmentPromisesRef.current = []
    questionSegmentHadErrorRef.current = false
    recordingVocabularyHintRef.current = buildQuestionVocabularyHint(questionId)
    try {
      await questionRecorder.startRecording()
      questionRecordingStartedAtRef.current = getCurrentTimestampMs()
      setRecordingTurnKey(key)
      setSttFailedTurnKeys((current) => ({ ...current, [key]: false }))
      setNotice(`Đang thu âm trả lời cho ${label}...`)
    } catch (recError) {
      setRecordingTurnKey(null)
      setError(mf04ErrorMessage(recError))
    }
  }

  const handleSubmitPerTurnAnswer = async (
    questionId: string,
    questionNumber: number,
    followUpIndex: number,
    parentSubmissionId: string | null,
    questionItemId: string | null = null,
    subItemOrderIndex: number | null = null,
  ) => {
    if (
      !ticket ||
      !isInProgress ||
      isSubmitted ||
      busy ||
      completingSection ||
      completingSectionRef.current ||
      completingSlot ||
      completingSlotRef.current ||
      Boolean(submittingTurnKey) ||
      Boolean(transcribingTurnKey) ||
      Boolean(selectingTakeTurnKey)
    ) {
      return
    }
    const key = turnKey(questionId, followUpIndex, questionItemId)
    const storageKey = turnStorageKey(questionId, followUpIndex, questionItemId)
    const label = questionItemId
      ? `Câu ${questionNumber} · Ý ${subItemOrderIndex ?? 1}`
      : `Câu ${questionNumber}`
    const targetQuestion = questions.find((q) => q.questionId === questionId)
    const qConfig = resolveQuestionRuntimeConfig(targetQuestion, ticket)
    const turnAudio = recordedTurnBlobsRef.current.get(key)
    const baseline = (voiceBaselinesByQuestion[storageKey] ?? '').trim()
    const currentText = (answers[storageKey] ?? baseline).trim()

    if (!turnAudio) {
      setError('Vui lòng thu âm câu trả lời trước khi tải lên hệ thống và lưu lượt trả lời.')
      return
    }

    const isManuallyEdited = !qConfig.isVoiceOnly && Boolean(baseline && currentText !== baseline)
    if (!qConfig.isVoiceOnly && baseline) {
      const check = checkTranscriptRevision(baseline, currentText)
      if (!check.isAllowed) {
        const pct = Math.round(check.wordChangeRatio * 100)
        setRevisionErrorsByQuestion((current) => ({
          ...current,
          [storageKey]: `Tỷ lệ chỉnh sửa (${pct}%) vượt giới hạn tối đa 35%. Vui lòng giảm mức chỉnh sửa trước khi lưu.`,
        }))
        setError(
          `Tỷ lệ chỉnh sửa nội dung (${pct}%) vượt quá ngưỡng tối đa 35%. Không thể lưu lượt trả lời.`,
        )
        return
      }
    }

    setSubmittingTurnKey(key)
    sectionLockedErrorActiveRef.current = false
    slotLockedErrorActiveRef.current = false
    setError(null)
    const headers = bridge.getKioskHeaders(ticket.id)
    let isUploadingAudioToStorage = false
    const serverCountBeforeSubmit = serverRecordingCountByKeyRef.current[key] ?? 0
    const localTakesForSubmit = localTakesByKeyRef.current[key] ?? []
    const maxTakesForTurn = 1 + (followUpIndex > 0 ? 0 : qConfig.maxReRecordings)
    const useServerTakeSelection =
      followUpIndex === 0 &&
      hasSections &&
      !qConfig.isRoleplay &&
      !qConfig.hasFollowUp &&
      qConfig.maxReRecordings > 0 &&
      localTakesForSubmit.length <= 1 &&
      (serverCountBeforeSubmit > 0 || localTakesForSubmit.length < maxTakesForTurn)
    const clampedLocalCount = Math.min(
      Math.max(1, localTakesForSubmit.length),
      maxTakesForTurn,
    )
    const rawSelectedTake = selectedTakeByKeyRef.current[key] ?? clampedLocalCount
    const confirmedTakeNumber = Math.max(1, Math.min(clampedLocalCount, rawSelectedTake))
    const sendLocalSelection =
      !useServerTakeSelection &&
      followUpIndex === 0 &&
      !qConfig.isRoleplay &&
      serverCountBeforeSubmit === 0 &&
      localTakesForSubmit.length > 0

    try {
      const { hex, base64 } = await calculateSha256Hashes(turnAudio)
      const authorization = await kioskExamService.authorizeQuestionAudioUpload(
        ticket.id,
        questionId,
        {
          followUpIndex,
          ...(questionItemId ? { questionItemId } : {}),
          expectedSha256Base64: base64 || null,
          ...(serverCountBeforeSubmit > 0
            ? { expectedRecordingCount: serverCountBeforeSubmit }
            : {}),
        },
        headers,
      )
      if (authorization.recordingLeaseToken) {
        recordingLeaseTokensRef.current.set(key, authorization.recordingLeaseToken)
      }
      isUploadingAudioToStorage = true
      await kioskExamService.uploadAudio(authorization, turnAudio)
      isUploadingAudioToStorage = false

      const leaseToken =
        authorization.recordingLeaseToken ?? recordingLeaseTokensRef.current.get(key)
      const saved = await kioskExamService.submitQuestionAnswer(
        ticket.id,
        questionId,
        {
          followUpIndex,
          parentSubmissionId,
          ...(questionItemId ? { questionItemId } : {}),
          audioObjectKey: authorization.objectKey,
          audioHashSha256: hex,
          ...(leaseToken ? { recordingLeaseToken: leaseToken } : {}),
          initialVoiceTranscript: baseline || null,
          transcriptWhisper: qConfig.isVoiceOnly ? baseline : currentText,
          timestampsWhisper: timestampsByQuestion[storageKey] ?? null,
          timeSpentSeconds: turnDurationsByKey[key] ?? 1,
          isManuallyEdited,
          ...(useServerTakeSelection ? { enableTakeSelection: true } : {}),
          ...(sendLocalSelection
            ? {
                localRecordingCount: clampedLocalCount,
                confirmedTakeNumber,
              }
            : {}),
        },
        headers,
      )
      recordingLeaseTokensRef.current.delete(key)

      recordedTurnBlobsRef.current.delete(key)
      clearLocalTakesForKey(key)
      const monotonicMinCount = serverCountBeforeSubmit + Math.max(1, localTakesForSubmit.length)
      const nextServerCount =
        typeof saved.recordingCount === 'number' && saved.recordingCount > 0
          ? Math.max(saved.recordingCount, monotonicMinCount)
          : monotonicMinCount
      serverRecordingCountByKeyRef.current = {
        ...serverRecordingCountByKeyRef.current,
        [key]: nextServerCount,
      }
      setServerRecordingCountByKey(serverRecordingCountByKeyRef.current)
      if (saved.playbackUrl !== undefined) {
        setServerPlaybackUrlByKey((current) => ({ ...current, [key]: saved.playbackUrl ?? null }))
      }
      if (useServerTakeSelection) {
        const prevServerTakes = serverTakesByKeyRef.current[key] ?? []
        const takeMap = new Map<number, KioskRecordingTakeDto>()
        for (const existingTake of prevServerTakes) {
          takeMap.set(existingTake.takeNumber, existingTake)
        }
        takeMap.set(nextServerCount, {
          takeNumber: nextServerCount,
          playbackUrl: saved.playbackUrl ?? null,
        })
        const updatedServerTakes = Array.from(takeMap.values()).sort(
          (left, right) => left.takeNumber - right.takeNumber,
        )
        serverTakesByKeyRef.current = {
          ...serverTakesByKeyRef.current,
          [key]: updatedServerTakes,
        }
        setServerTakesByKey(serverTakesByKeyRef.current)
        selectedTakeByKeyRef.current = {
          ...selectedTakeByKeyRef.current,
          [key]: nextServerCount,
        }
        setSelectedTakeByKey(selectedTakeByKeyRef.current)
      } else {
        setRecordingFinalizedByKey((current) => ({ ...current, [key]: true }))
        const finalizedTakeNumber = sendLocalSelection ? confirmedTakeNumber : nextServerCount
        serverTakesByKeyRef.current = {
          ...serverTakesByKeyRef.current,
          [key]: [
            {
              takeNumber: finalizedTakeNumber,
              playbackUrl: saved.playbackUrl ?? null,
            },
          ],
        }
        setServerTakesByKey(serverTakesByKeyRef.current)
        selectedTakeByKeyRef.current = {
          ...selectedTakeByKeyRef.current,
          [key]: finalizedTakeNumber,
        }
        setSelectedTakeByKey(selectedTakeByKeyRef.current)
      }
      setHasLocalAudioByKey((current) => ({ ...current, [key]: false }))
      setSttFailedTurnKeys((current) => ({ ...current, [key]: false }))
      setRecordedTurnKeys((current) => ({ ...current, [key]: true }))
      if (!questionItemId && followUpIndex === 0) {
        setMainSubmissionIdsByQuestion((current) => ({
          ...current,
          [questionId]: saved.submissionId,
        }))
      } else if (!questionItemId && followUpIndex > 0) {
        setFollowUpsByQuestion((current) => ({
          ...current,
          [questionId]: (current[questionId] ?? []).map((item) =>
            item.followUpIndex === followUpIndex
              ? { ...item, submissionId: saved.submissionId, recorded: true }
              : item,
          ),
        }))
      }

      const hasSubItemsOnQuestion = Boolean(targetQuestion?.items && targetQuestion.items.length > 0)
      if (!questionItemId && !hasSubItemsOnQuestion && saved.canRequestFollowUp && qConfig.hasFollowUp) {
        try {
          const nextFollowUp = await kioskExamService.requestNextFollowUp(
            ticket.id,
            saved.submissionId,
            headers,
          )
          setFollowUpCheckFailedByKey((current) => {
            if (!current[key]) return current
            const next = { ...current }
            delete next[key]
            return next
          })
          if (nextFollowUp.hasMoreFollowUp && nextFollowUp.followUpPrompt) {
            setFollowUpsByQuestion((current) => {
              const existing = current[questionId] ?? []
              if (existing.some((item) => item.followUpIndex === nextFollowUp.followUpIndex)) {
                return current
              }
              return {
                ...current,
                [questionId]: [
                  ...existing,
                  {
                    followUpIndex: nextFollowUp.followUpIndex,
                    parentSubmissionId: nextFollowUp.parentSubmissionId || saved.submissionId,
                    prompt: nextFollowUp.followUpPrompt!,
                    submissionId: null,
                    recorded: false,
                  },
                ],
              }
            })
            setNotice(
              `Đã lưu bản ghi âm ${label} và sinh câu hỏi phụ #${nextFollowUp.followUpIndex}. Hãy trả lời câu hỏi phụ ngay bên dưới.`,
            )
          } else {
            setNotice(
              `Đã lưu bản ghi âm ${label}. Không có câu hỏi phụ bổ sung — bạn có thể chuyển sang câu tiếp theo.`,
            )
          }
        } catch (followUpError) {
          setFollowUpCheckFailedByKey((current) => ({
            ...current,
            [key]: { submissionId: saved.submissionId, questionId, questionNumber },
          }))
          setNotice(
            `Đã lưu an toàn bản ghi âm ${label}, nhưng kiểm tra câu hỏi phụ tạm gián đoạn do lỗi mạng.`,
          )
          setError(
            `${mf04ErrorMessage(followUpError)} Hãy bấm "Kiểm tra lại câu hỏi phụ" ngay tại ${label}.`,
          )
        }
      } else {
        setNotice(`Đã lưu bản ghi âm lượt trả lời ${label}.`)
      }
    } catch (submitError) {
      const code = extractErrorCode(submitError)
      if (code === 'TICKET_LOCKED') {
        if (audioRecorder.isRecording) audioRecorder.cancelRecording()
        if (questionRecorder.isRecording) questionRecorder.cancelRecording()
        mediaCacheRef.current?.revokeAll()
        setCachedMediaUrlByKey({})
        setExamSessionStarted(false)
        setRecordingTurnKey(null)
        setConfirmEarlyNextOpen(false)
        setConfirmEarlySlotNextOpen(false)
        setConfirmSubmitOpen(false)
        setIsSuspended(true)
        setSecurityWarning(null)
        ticketLockedLocallyRef.current = true
        setTicket((current) =>
          current
            ? {
                ...current,
                status: 'LOCKED',
                isKioskLocked: true,
                remainingStrikes: 0,
              }
            : current,
        )
      } else if (code === 'SLOT_LOCKED' || code === 'SECTION_LOCKED') {
        if (code === 'SLOT_LOCKED') slotLockedErrorActiveRef.current = true
        else sectionLockedErrorActiveRef.current = true
        setError(mf04ErrorMessage(submitError, isUploadingAudioToStorage ? 'audio_upload' : 'api'))
        void refreshTicket({ preserveError: true })
        return
      } else if (code === 'AUDIO_ALREADY_SEALED' || code === 'SUBMISSION_ALREADY_EXISTS') {
        recordingLeaseTokensRef.current.delete(key)
        recordedTurnBlobsRef.current.delete(key)
        clearLocalTakesForKey(key)
        setRecordingFinalizedByKey((current) => ({ ...current, [key]: true }))
        setHasLocalAudioByKey((current) => ({ ...current, [key]: false }))
        setSttFailedTurnKeys((current) => ({ ...current, [key]: false }))
        setRecordedTurnKeys((current) => ({ ...current, [key]: true }))
        setNotice(
          `Lượt trả lời ${label} đã được lưu an toàn trên máy chủ trước đó. Đang đồng bộ lại trạng thái vé...`,
        )
        void refreshTicket({ preserveError: false })
        return
      } else if (code === 'TICKET_NOT_IN_PROGRESS') {
        void refreshTicket({ preserveError: false })
        return
      } else if (code === 'ACTIVE_SESSION_CONFLICT' || code === 'DEVICE_MISMATCH') {
        setNeedsSessionRebind(true)
      }
      setError(mf04ErrorMessage(submitError, isUploadingAudioToStorage ? 'audio_upload' : 'api'))
    } finally {
      setSubmittingTurnKey(null)
    }
  }

  const handleSubmitWritingAnswer = async (
    questionId: string,
    questionNumber: number,
    questionItemId: string | null = null,
    itemOrderIndex?: number | null,
  ) => {
    const key = turnKey(questionId, 0, questionItemId)
    const sKey = turnStorageKey(questionId, 0, questionItemId)
    const label =
      questionItemId && itemOrderIndex
        ? `Câu ${questionNumber} · Ý ${itemOrderIndex}`
        : `Câu ${questionNumber}`
    if (
      !ticket ||
      !isInProgress ||
      isSubmitted ||
      busy ||
      completingSection ||
      completingSectionRef.current ||
      completingSlot ||
      completingSlotRef.current ||
      Boolean(submittingTurnKey) ||
      recordedTurnKeys[key] ||
      recordedTurnKeysRef.current[key]
    ) {
      return
    }
    const initialText = writingTextsRef.current[sKey] ?? ''
    if (!initialText.trim()) {
      setError(`Vui lòng nhập nội dung bài viết cho ${label} trước khi chốt.`)
      return
    }

    setSubmittingTurnKey(key)
    sectionLockedErrorActiveRef.current = false
    slotLockedErrorActiveRef.current = false
    setError(null)
    let submittedHash = computeWritingContentHash(initialText)
    let lockedWritingSync = false
    try {
      while (writingSyncPromisesRef.current.has(sKey)) {
        await waitForInFlightWritingSync(sKey)
      }
      if (recordedTurnKeysRef.current[key] || writingSyncingKeysRef.current.has(sKey)) {
        return
      }
      writingSyncingKeysRef.current.add(sKey)
      lockedWritingSync = true
      const text = writingTextsRef.current[sKey] ?? ''
      if (!text.trim()) {
        setError(`Vui lòng nhập nội dung bài viết cho ${label} trước khi chốt.`)
        return
      }
      const contentHash = computeWritingContentHash(text)
      submittedHash = contentHash
      await persistWritingDraftLocally(questionId, text, undefined, questionItemId)

      let savedVersion = 1
      let savedResult: Awaited<ReturnType<typeof kioskExamService.submitQuestionAnswer>> | null =
        null
      for (let attempt = 0; attempt < 2; attempt += 1) {
        const nextVersion = Math.max(1, (writingVersionRef.current[sKey] ?? 0) + 1)
        try {
          savedResult = await kioskExamService.submitQuestionAnswer(
            ticket.id,
            questionId,
            {
              followUpIndex: 0,
              parentSubmissionId: null,
              questionItemId,
              audioObjectKey: null,
              audioHashSha256: null,
              writtenAnswerText: text,
              draftVersion: nextVersion,
              timeSpentSeconds: getWritingElapsedSeconds(sKey),
              isManuallyEdited: false,
            },
            bridge.getKioskHeaders(ticket.id),
          )
          savedVersion = nextVersion
          break
        } catch (attemptError) {
          const attemptCode = extractErrorCode(attemptError)
          if (attemptCode === 'STALE_DRAFT_VERSION' && attempt === 0) {
            const serverVer = extractCurrentDraftVersion(attemptError)
            writingVersionRef.current[sKey] = Math.max(
              writingVersionRef.current[sKey] ?? 0,
              nextVersion,
              serverVer ?? 0,
            )
            continue
          }
          throw attemptError
        }
      }
      if (!savedResult) {
        return
      }
      writingVersionRef.current[sKey] = savedVersion
      writingSyncedHashRef.current[sKey] = contentHash
      await persistWritingDraftLocally(questionId, text, savedVersion, questionItemId)
      recordedTurnKeysRef.current = { ...recordedTurnKeysRef.current, [key]: true }
      setRecordedTurnKeys((current) => ({ ...current, [key]: true }))
      if (!questionItemId) {
        setMainSubmissionIdsByQuestion((current) => ({
          ...current,
          [questionId]: savedResult!.submissionId,
        }))
      }
      setWritingSaveStatusByQuestion((current) => ({
        ...current,
        [sKey]: {
          ...(current[sKey] ?? DEFAULT_WRITING_SAVE_STATUS),
          serverVersion: savedVersion,
          serverSavedAt: new Date().toISOString(),
          isDirtyForServer: false,
          isSyncing: false,
          syncError: null,
        },
      }))
      setNotice(`Đã chốt an toàn bài viết luận cho ${label}.`)
    } catch (submitError) {
      const code = extractErrorCode(submitError)
      if (code === 'SUBMISSION_ALREADY_EXISTS') {
        const hasUnsavedLocalDiff =
          submittedHash !== (writingSyncedHashRef.current[sKey] ?? '')
        recordedTurnKeysRef.current = { ...recordedTurnKeysRef.current, [key]: true }
        setRecordedTurnKeys((current) => ({ ...current, [key]: true }))
        const conflictMessage = hasUnsavedLocalDiff
          ? `Bài viết ${label} đã được chốt trước đó trên máy chủ nên các chỉnh sửa mới chưa thể ghi đè. Hệ thống đang đồng bộ lại bản đã chốt.`
          : `Bài viết ${label} đã được chốt an toàn trên máy chủ.`
        setWritingSaveStatusByQuestion((current) => ({
          ...current,
          [sKey]: {
            ...(current[sKey] ?? DEFAULT_WRITING_SAVE_STATUS),
            isDirtyForServer: false,
            isSyncing: false,
            syncError: hasUnsavedLocalDiff ? conflictMessage : null,
          },
        }))
        if (hasUnsavedLocalDiff) {
          setError(conflictMessage)
          void refreshTicket({ preserveError: true })
        } else {
          setNotice(conflictMessage)
          void refreshTicket({ preserveError: false })
        }
        return
      }
      if (code === 'SLOT_LOCKED' || code === 'SECTION_LOCKED') {
        writingSyncedHashRef.current[sKey] = submittedHash
        if (code === 'SLOT_LOCKED') slotLockedErrorActiveRef.current = true
        else sectionLockedErrorActiveRef.current = true
        setError(mf04ErrorMessage(submitError))
        void refreshTicket({ preserveError: true })
        return
      }
      if (code === 'STALE_DRAFT_VERSION') {
        const serverVer = extractCurrentDraftVersion(submitError)
        if (serverVer !== null) {
          writingVersionRef.current[sKey] = Math.max(
            writingVersionRef.current[sKey] ?? 0,
            serverVer,
          )
        }
        setError(mf04ErrorMessage(submitError))
        void refreshTicket({ preserveError: true })
        return
      }
      setError(mf04ErrorMessage(submitError))
    } finally {
      if (lockedWritingSync) {
        writingSyncingKeysRef.current.delete(sKey)
      }
      setSubmittingTurnKey(null)
    }
  }

  const handleRetryFollowUpCheck = async (key: string) => {
    const meta = followUpCheckFailedByKey[key]
    if (
      !meta ||
      !ticket ||
      !isInProgress ||
      isSubmitted ||
      busy ||
      completingSection ||
      completingSectionRef.current ||
      completingSlot ||
      completingSlotRef.current ||
      isTurnBusy
    ) {
      return
    }
    setRetryingFollowUpKey(key)
    setError(null)
    try {
      const headers = bridge.getKioskHeaders(ticket.id)
      const nextFollowUp = await kioskExamService.requestNextFollowUp(
        ticket.id,
        meta.submissionId,
        headers,
      )
      setFollowUpCheckFailedByKey((current) => {
        const next = { ...current }
        delete next[key]
        return next
      })
      if (nextFollowUp.hasMoreFollowUp && nextFollowUp.followUpPrompt) {
        setFollowUpsByQuestion((current) => {
          const existing = current[meta.questionId] ?? []
          if (existing.some((item) => item.followUpIndex === nextFollowUp.followUpIndex)) {
            return current
          }
          return {
            ...current,
            [meta.questionId]: [
              ...existing,
              {
                followUpIndex: nextFollowUp.followUpIndex,
                parentSubmissionId: nextFollowUp.parentSubmissionId || meta.submissionId,
                prompt: nextFollowUp.followUpPrompt!,
                submissionId: null,
                recorded: false,
              },
            ],
          }
        })
        setNotice(
          `Đã sinh câu hỏi phụ #${nextFollowUp.followUpIndex} cho Câu ${meta.questionNumber}. Hãy trả lời câu hỏi phụ ngay bên dưới.`,
        )
      } else {
        setNotice(
          `Không có câu hỏi phụ bổ sung cho Câu ${meta.questionNumber} — bạn có thể chuyển sang câu tiếp theo.`,
        )
      }
    } catch (retryError) {
      const code = extractErrorCode(retryError)
      if (
        code === 'TICKET_NOT_IN_PROGRESS' ||
        code === 'SECTION_LOCKED' ||
        code === 'SLOT_LOCKED'
      ) {
        void refreshTicket({ preserveError: true })
      }
      setError(
        `${mf04ErrorMessage(retryError)} Không thể kiểm tra câu hỏi phụ — vui lòng thử bấm lại.`,
      )
    } finally {
      setRetryingFollowUpKey(null)
    }
  }

  const handleSubmit = useCallback(
    async (options?: { preserveError?: boolean; allowWhenExamEnded?: boolean }) => {
      const requiresPerTurnFinalize =
        hasSections || hasPerTurnFollowUp || hasV4Features || !hasAnyOralQuestion
      const existingPerTurnRecords = Object.values(recordedTurnKeys).some(Boolean)
      const canFinalizeWithoutMasterAudio =
        requiresPerTurnFinalize || existingPerTurnRecords
      if (
        !ticket ||
        !isInProgress ||
        (!isExamSessionActive &&
          !recordedExamAudioRef.current &&
          !(
            canFinalizeWithoutMasterAudio &&
            (examTerminatedByServer || options?.allowWhenExamEnded)
          )) ||
        busy ||
        completingSection ||
        completingSectionRef.current ||
        completingSlot ||
        completingSlotRef.current ||
        Boolean(transcribingTurnKey) ||
        Boolean(submittingTurnKey) ||
        Boolean(retryingFollowUpKey)
      ) {
        return
      }
      setBusy(true)
      setActiveAudioCardKey(null)
      if (!options?.preserveError) {
        sectionLockedErrorActiveRef.current = false
        slotLockedErrorActiveRef.current = false
        setError(null)
      }
    const headers = bridge.getKioskHeaders(ticket.id)
    let isUploadingAudioToStorage = false
    try {
      const effectiveAnswers = { ...answers }
      const effectiveBaselines = { ...voiceBaselinesByQuestion }
      const effectiveTimestamps = { ...timestampsByQuestion }
      const effectiveDurations = { ...turnDurationsByKey }

      if (recordingTurnKey && questionRecorder.isRecording) {
        const {
          questionId: activeQId,
          questionItemId: activeItemId,
          followUpIndex: activeFuIndex,
        } = parseTurnKey(recordingTurnKey)
        const storageKey = turnStorageKey(activeQId, activeFuIndex, activeItemId)
        const questionRecSeconds = questionRecordingStartedAtRef.current
          ? Math.max(1, Math.round((Date.now() - questionRecordingStartedAtRef.current) / 1000))
          : 1
        questionRecordingStartedAtRef.current = null
        const questionAudio = await questionRecorder.stopRecording()
        const tailAudio = questionRecorder.getLastTailBlob?.() ?? null
        setRecordingTurnKey(null)
        recordedTurnBlobsRef.current.set(recordingTurnKey, questionAudio)
        setHasLocalAudioByKey((current) => ({ ...current, [recordingTurnKey]: true }))
        const { text, timestampsJson } = await transcribeQuestionAudio(
          questionAudio,
          `question-${activeQId}.webm`,
          buildQuestionVocabularyHint(activeQId),
          tailAudio,
        )
        const targetQuestion = questions.find((q) => q.questionId === activeQId)
        const isEcho =
          activeFuIndex === 0 &&
          !activeItemId &&
          targetQuestion?.archetypeCode !== 'ORAL_CLOZE_READ_ALOUD' &&
          looksLikeQuestionEcho(text, {
            title: targetQuestion?.title || '',
            content: targetQuestion?.content || '',
          })
        const isValidVoice =
          !isLikelySilentOrInvalidTranscript(text, questionRecSeconds) && !isEcho
        if (isValidVoice) {
          effectiveDurations[recordingTurnKey] = questionRecSeconds
          effectiveBaselines[storageKey] = text
          effectiveAnswers[storageKey] = text
          effectiveTimestamps[storageKey] = timestampsJson
          setTurnDurationsByKey((current) => ({
            ...current,
            [recordingTurnKey]: questionRecSeconds,
          }))
          setVoiceBaselinesByQuestion((current) => ({ ...current, [storageKey]: text }))
          setAnswers((current) => ({ ...current, [storageKey]: text }))
          setTimestampsByQuestion((current) => ({
            ...current,
            [storageKey]: timestampsJson,
          }))
        } else {
          recordedTurnBlobsRef.current.delete(recordingTurnKey)
          setHasLocalAudioByKey((current) => ({ ...current, [recordingTurnKey]: false }))
        }
      }

      const manuallyEditedMap: Record<string, boolean> = {}
      for (const question of questions) {
        const qId = question.questionId
        const qCfg = resolveQuestionRuntimeConfig(question, ticket)
        const baseline = effectiveBaselines[qId]?.trim() ?? ''
        const candidateText = effectiveAnswers[qId]?.trim() ?? ''
        if (qCfg.isVoiceOnly) {
          effectiveAnswers[qId] = baseline || candidateText
          manuallyEditedMap[qId] = false
        } else if (!baseline) {
          effectiveAnswers[qId] = ''
          manuallyEditedMap[qId] = false
        } else {
          const revisionCheck = checkTranscriptRevision(baseline, candidateText)
          effectiveAnswers[qId] = revisionCheck.isAllowed ? candidateText : baseline
          manuallyEditedMap[qId] = revisionCheck.isAllowed && candidateText !== baseline
        }
      }

      let newlyFlushedCount = 0
      if (requiresPerTurnFinalize || existingPerTurnRecords) {
        const candidateQuestions = hasSections ? visibleQuestions : questions
        newlyFlushedCount = await flushUnsavedPerTurnAnswers(ticket, candidateQuestions, headers, {
          answersMap: effectiveAnswers,
          baselinesMap: effectiveBaselines,
          timestampsMap: effectiveTimestamps,
          durationsMap: effectiveDurations,
        })
      }

      const usePerTurnFinalize =
        requiresPerTurnFinalize || existingPerTurnRecords || newlyFlushedCount > 0
      if (!usePerTurnFinalize) {
        const audio = audioRecorder.isRecording
          ? await audioRecorder.stopRecording()
          : recordedExamAudioRef.current
        if (audio) {
          recordedExamAudioRef.current = audio
          setHasRecordedAudioBlob(true)
        }
        if (!audio) {
          throw new Error('Chưa có bản ghi âm bài thi để tải lên và niêm phong.')
        }
        const { hex, base64 } = await calculateSha256Hashes(audio)
        const authorization = await kioskExamService.createAudioUploadAuthorization(
          ticket.id,
          base64 || null,
          headers,
        )
        if (authorization.recordingLeaseToken) {
          recordingLeaseTokensRef.current.set('__WHOLE_EXAM__', authorization.recordingLeaseToken)
        }
        isUploadingAudioToStorage = true
        await kioskExamService.uploadAudio(authorization, audio)
        isUploadingAudioToStorage = false
        const wholeLeaseToken =
          authorization.recordingLeaseToken ??
          recordingLeaseTokensRef.current.get('__WHOLE_EXAM__')
        await kioskExamService.sealAudio(
          ticket.id,
          {
            objectKey: authorization.objectKey,
            sha256: hex,
            ...(wholeLeaseToken ? { recordingLeaseToken: wholeLeaseToken } : {}),
          },
          headers,
        )

        const hasAnyQuestionTranscript = questions.some((question) =>
          Boolean(effectiveAnswers[question.questionId]?.trim()),
        )
        let sttTranscript: string | null = null
        let sttTimestamps: string | null = null
        if (!hasAnyQuestionTranscript && questions.length > 0) {
          setNotice('Đang bóc băng giọng nói trước khi niêm phong nộp bài...')
          const fileName = authorization.objectKey.split('/').pop() || 'exam-audio.webm'
          const sttResponse = await transcribeSpeech(audio, {
            fileName,
            vocabularyHint: buildQuestionVocabularyHint(),
          })
          sttTranscript = sttResponse.transcript.trim()
          sttTimestamps = sttResponse.timestampsJson ?? null
          const firstQuestionId = questions[0]?.questionId
          if (firstQuestionId) {
            setVoiceBaselinesByQuestion((current) => ({
              ...current,
              [firstQuestionId]: sttTranscript ?? '',
            }))
            setAnswers((current) => ({
              ...current,
              [firstQuestionId]: sttTranscript ?? '',
            }))
          }
        }

        const payload = questions.map((question, index) => ({
          examQuestionId: question.questionId,
          initialVoiceTranscript:
            effectiveBaselines[question.questionId]?.trim() ||
            (!hasAnyQuestionTranscript && index === 0 ? sttTranscript : null) ||
            null,
          transcriptWhisper:
            effectiveAnswers[question.questionId]?.trim() ||
            (!hasAnyQuestionTranscript && index === 0 ? sttTranscript : null) ||
            '',
          timestampsWhisper:
            effectiveTimestamps[question.questionId] ??
            (!hasAnyQuestionTranscript && index === 0 ? sttTimestamps : null),
          timeSpentSeconds: recordingSeconds,
          isManuallyEdited: Boolean(manuallyEditedMap[question.questionId]),
        }))
        const submitted = await kioskExamService.submitExam(ticket.id, payload, headers, {
          ...(recordingLeaseTokensRef.current.get('__WHOLE_EXAM__')
            ? { recordingLeaseToken: recordingLeaseTokensRef.current.get('__WHOLE_EXAM__') }
            : {}),
        })
        recordingLeaseTokensRef.current.delete('__WHOLE_EXAM__')
        pendingSubmitRetryRef.current = false
        setSealed(true)
        setExamSessionStarted(false)
        setExamTerminatedByServer(false)
        setConfirmEarlyNextOpen(false)
        setConfirmEarlySlotNextOpen(false)
        setConfirmSubmitOpen(false)
        recordedExamAudioRef.current = null
        setHasRecordedAudioBlob(false)
        if (currentUserId) {
          bridge.clearDraft(officialExamSessionDraftKey(currentUserId, ticket.id))
        }
        bridge.clearSessionToken(ticket.id)
        setSubmission({
          ticketId: submitted.ticketId,
          status: submitted.status,
          submittedAt: submitted.submittedAt,
          totalSubmissions: submitted.submissionCount,
          pendingSubmissions: submitted.submissionCount,
          gradedSubmissions: 0,
          failedSubmissions: 0,
        })
        setTicket((current) => (current ? { ...current, status: submitted.status } : current))
        setSecurityWarning(null)
        setNotice('Bài thi đã được lưu an toàn và chuyển vào hệ thống chấm điểm.')
      } else {
        const submitted = await kioskExamService.submitExam(ticket.id, [], headers, {
          finalizePerTurn: true,
        })
        if (audioRecorder.isRecording) {
          audioRecorder.cancelRecording()
        }
        pendingSubmitRetryRef.current = false
        setSealed(true)
        setExamSessionStarted(false)
        setExamTerminatedByServer(false)
        setConfirmEarlyNextOpen(false)
        setConfirmEarlySlotNextOpen(false)
        setConfirmSubmitOpen(false)
        recordedExamAudioRef.current = null
        recordedTurnBlobsRef.current.clear()
        clearAllLocalTakes()
        setHasLocalAudioByKey({})
        setHasRecordedAudioBlob(false)
        if (currentUserId) {
          bridge.clearDraft(officialExamSessionDraftKey(currentUserId, ticket.id))
          bridge.clearDraft(officialExamNotepadDraftKey(currentUserId, ticket.id))
        }
        void clearWritingDraftsForTicketLocal(ticket.id)
        mediaCacheRef.current?.revokeAll()
        setCachedMediaUrlByKey({})
        bridge.clearSessionToken(ticket.id)
        setSubmission({
          ticketId: submitted.ticketId,
          status: submitted.status,
          submittedAt: submitted.submittedAt,
          totalSubmissions: submitted.submissionCount,
          pendingSubmissions: submitted.submissionCount,
          gradedSubmissions: 0,
          failedSubmissions: 0,
        })
        setTicket((current) => (current ? { ...current, status: submitted.status } : current))
        setSecurityWarning(null)
        setNotice('Toàn bộ các lượt trả lời & câu phụ đã được chốt sổ và niêm phong an toàn.')
      }
    } catch (requestError) {
      setConfirmSubmitOpen(false)
      const code = extractErrorCode(requestError)
      if (code === 'TICKET_LOCKED') {
        pendingSubmitRetryRef.current = false
        if (audioRecorder.isRecording) audioRecorder.cancelRecording()
        if (questionRecorder.isRecording) questionRecorder.cancelRecording()
        mediaCacheRef.current?.revokeAll()
        setCachedMediaUrlByKey({})
        setExamSessionStarted(false)
        setRecordingTurnKey(null)
        setConfirmEarlyNextOpen(false)
        setConfirmEarlySlotNextOpen(false)
        setIsSuspended(true)
        setSecurityWarning(null)
        ticketLockedLocallyRef.current = true
        setTicket((current) =>
          current
            ? {
                ...current,
                status: 'LOCKED',
                isKioskLocked: true,
                remainingStrikes: 0,
              }
            : current,
        )
        setError(mf04ErrorMessage(requestError))
      } else if (code === 'TICKET_NOT_IN_PROGRESS' || code === 'SUBMISSION_ALREADY_EXISTS') {
        pendingSubmitRetryRef.current = false
        if (audioRecorder.isRecording) audioRecorder.cancelRecording()
        setExamSessionStarted(false)
        void refreshTicketRef.current?.({ preserveError: false })
      } else {
        if (code === 'ACTIVE_SESSION_CONFLICT' || code === 'DEVICE_MISMATCH') {
          pendingSubmitRetryRef.current = false
          setNeedsSessionRebind(true)
        } else {
          pendingSubmitRetryRef.current = true
        }
        setError(
          `${mf04ErrorMessage(requestError, isUploadingAudioToStorage ? 'audio_upload' : 'api')} (Bản ghi âm và bài làm đã được giữ tạm trong phiên trình duyệt; hệ thống sẽ tự động nộp lại ngay khi có mạng hoặc khi bấm Nộp bài).`,
        )
      }
    } finally {
      setBusy(false)
    }
  }, [
    answers,
    audioRecorder,
    bridge,
    buildQuestionVocabularyHint,
    busy,
    clearAllLocalTakes,
    completingSection,
    completingSlot,
    currentUserId,
    examTerminatedByServer,
    flushUnsavedPerTurnAnswers,
    hasAnyOralQuestion,
    hasPerTurnFollowUp,
    hasSections,
    hasV4Features,
    isExamSessionActive,
    isInProgress,
    questionRecorder,
    questions,
    recordedTurnKeys,
    recordingSeconds,
    recordingTurnKey,
    retryingFollowUpKey,
    submittingTurnKey,
    ticket,
    timestampsByQuestion,
    transcribeQuestionAudio,
    transcribingTurnKey,
    turnDurationsByKey,
    visibleQuestions,
    voiceBaselinesByQuestion,
  ])

  useEffect(() => {
    if (
      !pendingAutoSubmit ||
      completingSection ||
      completingSlot ||
      busy ||
      isSubmitted ||
      isDisciplinaryLocked ||
      Boolean(transcribingTurnKey) ||
      Boolean(submittingTurnKey) ||
      Boolean(retryingFollowUpKey) ||
      Boolean(selectingTakeTurnKey)
    ) {
      return
    }
    setPendingAutoSubmit(false)
    void handleSubmit({
      preserveError: sectionLockedErrorActiveRef.current || slotLockedErrorActiveRef.current,
      allowWhenExamEnded: true,
    })
  }, [
    busy,
    completingSection,
    completingSlot,
    handleSubmit,
    isDisciplinaryLocked,
    isSubmitted,
    pendingAutoSubmit,
    retryingFollowUpKey,
    selectingTakeTurnKey,
    submittingTurnKey,
    transcribingTurnKey,
  ])

  useEffect(() => {
    const onOnline = () => {
      if (
        (recordedExamAudioRef.current || pendingSubmitRetryRef.current) &&
        ticket?.status?.trim().toUpperCase() === 'IN_PROGRESS' &&
        !isDisciplinaryLocked &&
        !isSubmitted &&
        !busy &&
        !completingSection &&
        !isTurnBusy
      ) {
        setNotice('Đã kết nối mạng trở lại. Đang tự động nộp bản ghi âm đã lưu...')
        void handleSubmit()
      }
    }
    window.addEventListener('online', onOnline)
    return () => window.removeEventListener('online', onOnline)
  }, [busy, completingSection, handleSubmit, isDisciplinaryLocked, isSubmitted, isTurnBusy, ticket?.status])

  const refreshSubmission = async () => {
    if (!ticket) return
    setBusy(true)
    try {
      setSubmission(
        await kioskExamService.getSubmissionStatus(ticket.id, bridge.getKioskHeaders(ticket.id)),
      )
    } catch (requestError) {
      setError(mf04ErrorMessage(requestError))
    } finally {
      setBusy(false)
    }
  }

  if (loading) {
    return (
      <div
        role="status"
        aria-label="Đang tải vé thi chính thức"
        className={cn(ds.page, 'flex min-h-[420px] items-center justify-center')}
      >
        <LoaderCircle className="size-7 animate-spin text-[#1C4D8D] motion-reduce:animate-none" />
      </div>
    )
  }

  if (!ticket) {
    const isShiftWindowConflict = ticketLoadErrorStatus === 409
    const emptyTitle = isShiftWindowConflict
      ? error && /chưa mở đề|chưa được mở/i.test(error)
        ? 'Đề thi chưa được mở'
        : error && /khóa|đình chỉ/i.test(error)
          ? 'Vé thi đang tạm khóa'
          : 'Ca thi chưa mở hoặc đã kết thúc'
      : 'Chưa có vé thi trên máy tính này'
    const emptyDescription = isShiftWindowConflict
      ? 'Trạng thái ca thi hiện tại chưa cho phép vào làm bài. Vui lòng kiểm tra khung giờ ca thi hoặc liên hệ Giám thị / Cán bộ Khảo thí, sau đó thử tải lại.'
      : 'Kiểm tra đúng ca thi được phân bổ, máy tính dự thi đã điểm danh nhận máy và thời gian mở đề, sau đó thử tải lại vé thi.'
    return (
      <div className={cn(ds.page, 'pb-8')}>
        <div
          role="note"
          className="flex items-start gap-2.5 rounded-2xl border border-[#9EB7D2] bg-[#F4FBFD] px-4 py-3 text-xs text-[#245997]"
        >
          <Info className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          <p>
            <strong>Chế độ thi trên trình duyệt (dự phòng):</strong> Màn hình này là cổng Web Kiosk
            dự phòng cho kiểm thử hoặc xử lý sự cố. Kỳ thi chính thức trên máy tính dự thi ưu tiên
            sử dụng <strong>Ứng dụng Desktop Kiosk chính thức</strong> có Giám thị trực tiếp giám
            sát.
          </p>
        </div>
        <EmptyState
          icon={ShieldAlert}
          title={emptyTitle}
          description={emptyDescription}
          action={
            <div className="flex flex-col items-center gap-3">
              {error ? (
                <div
                  role="alert"
                  className="rounded-xl border border-[#f3c8cf] bg-[#fff5f6] px-4 py-2.5 text-sm font-medium text-[#b33d52]"
                >
                  {error}
                </div>
              ) : null}
              <div className="flex flex-wrap items-center justify-center gap-3">
                <button
                  type="button"
                  onClick={() => void refreshTicket()}
                  className={ds.primaryButton}
                >
                  Tải lại vé thi
                </button>
                <Link to="/exam" className={ds.outlineButton}>
                  Quay lại Lịch thi chính thức
                </Link>
              </div>
            </div>
          }
        />
      </div>
    )
  }

  const statusLabel = isTicketLocked
    ? 'Vé đã bị khóa'
    : isSubmitted
      ? 'Đã nộp bài'
      : isInProgress
        ? 'Ca thi đang diễn ra'
        : 'Chờ nhận máy'
  const studentName = user?.fullName ?? 'Sinh viên'
  const inputModeLabel = isVoiceOnly
    ? 'Chỉ thu âm giọng nói'
    : 'Thu âm kèm hiệu đính thuật ngữ (≤ 35%)'
  const examAttemptLabel =
    ticket.examAttemptType?.toUpperCase() === 'RE'
      ? 'Thi lại'
      : ticket.examAttemptType?.toUpperCase() === 'FE'
        ? 'Thi lần 1'
        : ticket.examAttemptType || 'Chính thức'

  return (
    <div className={cn(ds.page, 'pb-8')}>
      <div
        role="note"
        className="flex flex-wrap items-center justify-between gap-2.5 rounded-2xl border border-[#9EB7D2] bg-[#F4FBFD] px-4 py-3 text-xs text-[#245997]"
      >
        <div className="flex items-start gap-2.5">
          <Laptop className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          <p>
            <strong>Chế độ thi trên trình duyệt (dự phòng):</strong> Màn hình Web Kiosk dự phòng.
            Kỳ thi chính thức ưu tiên sử dụng <strong>Ứng dụng Desktop Kiosk</strong> (khóa 1 thiết
            bị · 1 phiên hoạt động). Nếu cần đổi máy, vui lòng báo Giám thị hoặc Cán bộ Khảo thí.
          </p>
        </div>
        {!isInProgress && !isSubmitted ? (
          <Link to="/exam" className={cn(ds.outlineButton, 'h-8 min-h-8 shrink-0 px-3 text-xs')}>
            Quay lại Lịch thi chính thức
          </Link>
        ) : null}
      </div>

      <PageBanner
        icon={Mic2}
        eyebrow={`Kỳ thi vấn đáp chính thức · ${examAttemptLabel} · ${statusLabel}`}
        title={ticket.sessionTitle || ticket.shiftName}
        description={`${formatRoomLabel(ticket.roomLab)} · Ghế #${ticket.seatNumber} · ${studentName}`}
        extras={
          <>
            {ticket.examCode && <BannerFact icon={Info}>Mã đề: {ticket.examCode}</BannerFact>}
            <BannerFact icon={Clock3}>Theo giờ ca thi</BannerFact>
            <BannerFact icon={Mic2} tone="green">
              {hasPerTurnFollowUp
                ? effectiveMaxFollowUpQuestions > 0
                  ? `Có Câu hỏi phụ (tối đa ${effectiveMaxFollowUpQuestions} câu/lượt)`
                  : 'Có Câu hỏi phụ theo từng câu'
                : 'Ghi âm toàn bộ phiên'}
            </BannerFact>
            <BannerFact icon={LockKeyhole} tone="violet">
              Vi phạm quy chế: {kiosk.violations}/{kiosk.maxViolations} (khóa ở lần{' '}
              {kiosk.lockThreshold})
            </BannerFact>
          </>
        }
      />

      {securityWarning && !isDisciplinaryLocked && (
        <div
          role="alert"
          className="flex items-start gap-3 rounded-2xl border border-[#f2d08b] bg-[#fffaf0] p-4 text-sm font-medium text-[#9a5b00]"
        >
          <AlertTriangle className="mt-0.5 size-5 shrink-0" />
          <span>{securityWarning}</span>
        </div>
      )}

      {notice && (
        <div
          role="status"
          className="flex items-start gap-3 rounded-2xl border border-[#bcebdc] bg-[#effbf6] p-4 text-sm font-medium text-[#16785f]"
        >
          <CheckCircle2 className="mt-0.5 size-5 shrink-0" />
          <span>{notice}</span>
        </div>
      )}

      {error && !isDisciplinaryLocked && (
        <div
          role="alert"
          className="flex items-start gap-3 rounded-2xl border border-[#f3c8cf] bg-[#fff5f6] p-4 text-sm font-medium text-[#b33d52]"
        >
          <AlertTriangle className="mt-0.5 size-5 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {(isDisciplinaryLocked || audioRecorder.error) && (
        <div
          role="alert"
          className="flex items-start gap-3 rounded-2xl border border-[#f3c8cf] bg-[#fff5f6] p-4 text-sm text-[#b33d52]"
        >
          <AlertTriangle className="mt-0.5 size-5 shrink-0" />
          <div>
            <strong>
              {isDisciplinaryLocked
                ? 'Vé thi đã bị khóa do vi phạm quy chế phòng thi.'
                : 'Lỗi microphone.'}
            </strong>
            <p className="mt-1">
              {isDisciplinaryLocked
                ? error ||
                  `Số lần vi phạm đã đạt ngưỡng máy chủ (${kiosk.violations}/${kiosk.lockThreshold}). Vui lòng liên hệ Giám thị hoặc Cán bộ Khảo thí.`
                : audioRecorder.error}
            </p>
          </div>
        </div>
      )}

      {isWebmUnsupportedBrowser && hasAnyOralQuestion && !isSubmitted && !isDisciplinaryLocked && (
        <div
          role="alert"
          className="flex items-start gap-3 rounded-2xl border border-[#f2d08b] bg-[#fffaf0] p-4 text-sm text-[#855209]"
        >
          <AlertTriangle className="mt-0.5 size-5 shrink-0" />
          <div>
            <strong>Trình duyệt hiện tại không hỗ trợ định dạng ghi âm chuẩn (audio/webm).</strong>
            <p className="mt-1 text-xs leading-relaxed">
              Hệ thống chấm thi chính thức yêu cầu tệp âm thanh <code>audio/webm</code>. Vui lòng
              chuyển sang <strong>Google Chrome</strong>, <strong>Microsoft Edge</strong> hoặc{' '}
              <strong>Ứng dụng thi chính thức trên máy tính (Desktop Kiosk)</strong> trước khi bắt
              đầu làm bài.
            </p>
          </div>
        </div>
      )}

      {mediaPreloadState.total > 0 && !isSubmitted && !isDisciplinaryLocked && (
        <div
          role="status"
          className={cn(
            'flex flex-wrap items-center justify-between gap-3 rounded-2xl border px-4 py-3 text-xs font-semibold',
            mediaPreloadState.status === 'error'
              ? 'border-[#efd092] bg-[#fff8eb] text-[#855209]'
              : 'border-[#bcd6ef] bg-[#F4FBFD] text-[#1C4D8D]',
          )}
        >
          <span className="inline-flex items-center gap-2">
            <Headphones className="size-4 shrink-0" aria-hidden="true" />
            {mediaPreloadState.status === 'loading'
              ? `Đang tải sẵn tệp nghe cục bộ (${mediaPreloadState.loaded}/${mediaPreloadState.total})...`
              : mediaPreloadState.status === 'error'
                ? `Đã tải sẵn ${mediaPreloadState.loaded}/${mediaPreloadState.total} tệp nghe (${mediaPreloadState.failedCount} tệp lỗi — hãy tải lại trước khi vào thi).`
                : `Đã tải sẵn ${mediaPreloadState.loaded}/${mediaPreloadState.total} tệp âm thanh đề thi cục bộ (phát không phụ thuộc Wi-Fi).`}
          </span>
          {(mediaPreloadState.status === 'error' || !isExamSessionActive) && (
            <button
              type="button"
              disabled={isRefreshingMedia || busy}
              onClick={() => void handleRefreshMediaUrls()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#7290B0] bg-white px-2.5 py-1 text-xs font-bold text-[#1C4D8D] transition enabled:hover:border-[#1C4D8D] disabled:opacity-50"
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
      )}

      <MicrophoneRecoveryBanner
        issue={questionRecorder.micIssue ?? audioRecorder.micIssue}
        connectionState={
          questionRecorder.connectionState !== 'idle'
            ? questionRecorder.connectionState
            : audioRecorder.connectionState
        }
        deviceLabel={questionRecorder.activeDeviceLabel || audioRecorder.activeDeviceLabel}
        preserveWorkNotice
        onRetry={async () => {
          const reconnectTasks: Array<Promise<boolean>> = []
          const needQuestionReconnect =
            questionRecorder.isRecording ||
            questionRecorder.connectionState === 'disconnected' ||
            Boolean(questionRecorder.micIssue)
          const needMasterReconnect =
            audioRecorder.isRecording ||
            audioRecorder.connectionState === 'disconnected' ||
            Boolean(audioRecorder.micIssue)
          if (needQuestionReconnect) {
            reconnectTasks.push(questionRecorder.reconnectMicrophone())
          }
          if (needMasterReconnect) {
            reconnectTasks.push(audioRecorder.reconnectMicrophone())
          }
          if (reconnectTasks.length === 0) {
            return audioRecorder.reconnectMicrophone()
          }
          const results = await Promise.all(reconnectTasks)
          return results.every(Boolean)
        }}
      />

      <section className={cn(ds.section, 'overflow-hidden')}>
        <div className={cn(ds.sectionHeader, 'flex flex-wrap items-center justify-between gap-3')}>
          <div className={ds.sectionHeading}>
            <div className={ds.sectionTitleRow}>
              <span className={ds.sectionIconWrap}>
                <Mic2 className={ds.sectionIcon} />
              </span>
              <h2 className={ds.sectionTitle}>Bài thi vấn đáp chính thức</h2>
            </div>
            <p className={ds.sectionHint}>
              {hasMixedSlotInputModes
                ? 'Chế độ thu âm & hiệu đính áp dụng theo cấu hình từng câu hỏi'
                : isVoiceOnly
                  ? `Chế độ ${inputModeLabel}`
                  : `Chế độ ${inputModeLabel} · đệm hiệu đính ${ticket.transcriptBufferSeconds} giây`}
              {ticket.examDistributionMode === 'SHARED_PER_SHIFT'
                ? ' · Đề dùng chung theo ca'
                : ticket.examDistributionMode === 'UNIQUE_PER_STUDENT'
                  ? ' · Đề riêng từng thí sinh'
                  : ''}
            </p>
          </div>
          {!isSubmitted && !isDisciplinaryLocked && (
            <div className="flex flex-wrap gap-2">
              {requiresByodCheckIn ? (
                <button
                  type="button"
                  disabled={
                    busy ||
                    isDisciplinaryLocked ||
                    (requireCheckInPhoto &&
                      checkInPhotoPolicy !== 'REQUIRED_WITH_PROCTOR_FALLBACK' &&
                      !hasExamStarted &&
                      !hasCheckInPhoto &&
                      directCheckInVerificationStatus !== 'CONFIRMED')
                  }
                  title={
                    requireCheckInPhoto && !hasExamStarted && !hasCheckInPhoto
                      ? 'Bắt buộc chụp ảnh xác thực khuôn mặt trước khi xác nhận nhận máy.'
                      : undefined
                  }
                  onClick={() => void handleCheckIn()}
                  className="inline-flex h-10 items-center gap-2 rounded-xl bg-[#1C4D8D] px-4 text-sm font-bold text-white transition duration-200 enabled:hover:-translate-y-0.5 enabled:hover:bg-[#0F2854] enabled:hover:shadow-[0_12px_22px_rgba(15,40,84,0.28)] disabled:opacity-50 motion-reduce:transform-none"
                >
                  <CheckCircle2 className="size-4" />
                  {!isInProgress
                    ? 'Xác nhận nhận máy'
                    : 'Khôi phục phiên / Gắn lại máy tính dự thi'}
                </button>
              ) : duplicateTabDetected ? null : examTerminatedByServer ? (
                <>
                  {(hasSections ||
                    hasPerTurnFollowUp ||
                    hasV4Features ||
                    !hasAnyOralQuestion ||
                    hasRecordedAudioBlob ||
                    Object.values(recordedTurnKeys).some(Boolean)) && (
                    <button
                      type="button"
                      disabled={
                        busy ||
                        completingSection ||
                        completingSlot ||
                        isTurnBusy ||
                        isDisciplinaryLocked
                      }
                      onClick={() => setConfirmSubmitOpen(true)}
                      className="inline-flex h-10 items-center gap-2 rounded-xl bg-[#b33d52] px-4 text-sm font-bold text-white transition duration-200 enabled:hover:-translate-y-0.5 enabled:hover:bg-[#932c3f] disabled:opacity-50 motion-reduce:transform-none"
                    >
                      <UploadCloud className="size-4" />
                      {busy ? 'Đang lưu...' : 'Nộp bài và niêm phong'}
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void refreshTicket()}
                    className="inline-flex h-10 items-center gap-2 rounded-xl border border-[#7290B0] bg-[#F4FBFD] px-4 text-sm font-bold text-[#1C4D8D] transition enabled:hover:border-[#1C4D8D] enabled:hover:bg-[#4988C4]/16 disabled:opacity-50"
                  >
                    <RefreshCw className="size-4" />
                    Tải lại trạng thái vé
                  </button>
                </>
              ) : !isExamSessionActive && !hasRecordedAudioBlob ? (
                <>
                  {hasAnyOralQuestion && (
                    <button
                      type="button"
                      disabled={busy || isDisciplinaryLocked}
                      onClick={() => void handleTestMicrophone()}
                      className={cn(
                        'inline-flex h-10 items-center gap-2 rounded-xl border px-4 text-sm font-bold transition disabled:opacity-50',
                        micTested
                          ? 'border-[#16836a] bg-[#effbf6] text-[#16785f] enabled:hover:bg-[#d9f3e7]'
                          : 'border-[#7290B0] bg-[#F4FBFD] text-[#1C4D8D] enabled:hover:border-[#1C4D8D] enabled:hover:bg-[#4988C4]/16',
                      )}
                    >
                      <Volume2 className="size-4" />
                      {isTestingMic
                        ? `Đang đo âm lượng (${micPeakDb}dB)...`
                        : micTested
                          ? `Mic đạt chuẩn (${micPeakDb}dB ≥ 60dB)`
                          : 'Kiểm tra Microphone (≥ 60dB)'}
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={
                      busy ||
                      isDisciplinaryLocked ||
                      !canProceedCheckInPhoto ||
                      (hasAnyOralQuestion && isWebmUnsupportedBrowser)
                    }
                    title={
                      !canProceedCheckInPhoto
                        ? requireCheckInPhoto
                          ? 'Bắt buộc chụp ảnh xác thực khuôn mặt trước khi vào làm bài.'
                          : 'Hoàn tất chụp ảnh xác thực khuôn mặt hoặc xác nhận thiếu camera trước khi vào làm bài.'
                        : undefined
                    }
                    onClick={() => void handleStartRecording()}
                    className="inline-flex h-10 items-center gap-2 rounded-xl bg-[#1C4D8D] px-4 text-sm font-bold text-white transition duration-200 enabled:hover:-translate-y-0.5 enabled:hover:bg-[#0F2854] enabled:hover:shadow-[0_12px_22px_rgba(15,40,84,0.28)] disabled:opacity-50 motion-reduce:transform-none"
                  >
                    <Mic2 className="size-4" />
                    {hasAnyOralQuestion
                      ? 'Bắt đầu ghi âm & Vào chế độ làm bài toàn màn hình'
                      : 'Bắt đầu làm bài & Vào chế độ toàn màn hình'}
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  disabled={
                    busy || completingSection || completingSlot || isTurnBusy || isDisciplinaryLocked
                  }
                  onClick={() => setConfirmSubmitOpen(true)}
                  className="inline-flex h-10 items-center gap-2 rounded-xl bg-[#b33d52] px-4 text-sm font-bold text-white transition duration-200 enabled:hover:-translate-y-0.5 enabled:hover:bg-[#932c3f] disabled:opacity-50 motion-reduce:transform-none"
                >
                  <UploadCloud className="size-4" />
                  {busy ? 'Đang lưu...' : 'Nộp bài và niêm phong'}
                </button>
              )}
            </div>
          )}
        </div>

        <div className="p-5 sm:p-6">
          {isSubmitted && !isDisciplinaryLocked && (
            <div className="mb-4 rounded-2xl border border-[#bcebdc] bg-[#effbf6] p-4 text-sm text-[#16785f]">
              <strong>Bài thi đã được tiếp nhận và niêm phong an toàn.</strong> Bạn có thể ký biên
              bản phòng thi và theo dõi kết quả sau khi Cán bộ Khảo thí công bố điểm.{' '}
              {submission && `Trạng thái: ${formatSubmissionStatusLabel(submission.status)}.`}
            </div>
          )}
          {isExamSessionActive && (
            <div className="mb-4 flex items-center gap-2 rounded-xl bg-[#fff4f5] px-3.5 py-2.5 text-sm font-semibold text-[#b33d52]">
              <span className="size-2 animate-pulse rounded-full bg-[#d9455d] motion-reduce:animate-none" />
              {hasAnyOralQuestion ? 'Đang ghi âm' : 'Đang làm bài thi viết'} ·{' '}
              {formatRecordingDuration(recordingSeconds)} · Mất tiêu điểm: {kiosk.violations}/
              {kiosk.maxViolations} · Còn {kiosk.remainingStrikes} lần trước khi khóa
            </div>
          )}
          {!canViewQuestions ? (
            isSubmitted && !isDisciplinaryLocked ? (
              <div className="rounded-2xl border border-dashed border-[#9EB7D2] bg-[#F4FBFD] p-6 text-center">
                <LockKeyhole className="mx-auto size-8 text-[#16785f]" />
                <h3 className="mt-2.5 text-base font-bold text-[#0F2854]">
                  Nội dung đề thi đã được ẩn sau khi nộp bài
                </h3>
                <p className="mx-auto mt-1.5 max-w-xl text-sm leading-relaxed text-[#1E3A5F]">
                  Bài thi của bạn đã được nộp và niêm phong an toàn. Đề thi được ẩn để đảm bảo bảo
                  mật kỳ thi.
                </p>
              </div>
            ) : (
              <div className="rounded-2xl border border-dashed border-[#9EB7D2] bg-[#F4FBFD] p-8 text-center">
                <LockKeyhole className="mx-auto size-10 text-[#1C4D8D]" />
                <h3 className="mt-3 text-base font-bold text-[#0F2854]">
                  {isDisciplinaryLocked
                    ? 'Phiên thi đang bị khóa trên máy tính dự thi'
                    : duplicateTabDetected
                      ? 'Phát hiện tab làm bài trùng lặp'
                      : examTerminatedByServer
                        ? 'Phiên làm bài đã dừng theo đồng hồ ca thi'
                        : 'Nội dung đề thi đang được niêm phong bảo mật'}
                </h3>
                <p className="mx-auto mt-2 max-w-xl text-sm leading-relaxed text-[#1E3A5F]">
                  {isDisciplinaryLocked
                    ? 'Phiên làm bài đã dừng do trạng thái khóa từ hệ thống. Vui lòng liên hệ Giám thị hoặc Cán bộ Khảo thí để được hướng dẫn.'
                    : duplicateTabDetected
                      ? 'Vé thi này đã được mở ở một tab khác trên cùng trình duyệt. Vui lòng đóng tab này và chỉ làm bài trên một tab duy nhất.'
                      : examTerminatedByServer
                        ? 'Ca thi đã kết thúc hoặc thời gian làm bài đã hết. Vui lòng bấm "Nộp bài và niêm phong" để chốt bài hoặc tải lại trạng thái vé.'
                        : !isInProgress
                          ? 'Vui lòng bấm "Xác nhận nhận máy" để đối chiếu máy tính dự thi trước khi bước vào ca thi.'
                          : requiresByodCheckIn
                            ? 'Máy tính dự thi vừa được Khảo thí mở khóa hoặc phiên thi cần khôi phục sau sự cố. Vui lòng bấm "Khôi phục phiên / Gắn lại máy tính dự thi" để nhận lại mã phiên mới và tiếp tục thi.'
                            : hasAnyOralQuestion
                              ? 'Để mở đề thi, vui lòng thực hiện bước Kiểm tra Microphone (≥ 60dB), sau đó bấm "Bắt đầu ghi âm & Vào chế độ làm bài toàn màn hình".'
                              : 'Đề thi viết luận không yêu cầu kiểm tra micro. Vui lòng bấm "Bắt đầu làm bài & Vào chế độ toàn màn hình" để mở đề thi.'}
                </p>
                {isInProgress &&
                  !requiresByodCheckIn &&
                  !isDisciplinaryLocked &&
                  !examTerminatedByServer &&
                  !duplicateTabDetected &&
                  hasAnyOralQuestion && (
                    <div className="mt-4 inline-flex items-center gap-2 rounded-full bg-white px-4 py-1.5 text-xs font-semibold text-[#1C4D8D] shadow-xs">
                      <Volume2 className="size-3.5" />
                      Trạng thái Microphone:{' '}
                      {micTested
                        ? `Đạt chuẩn (${micPeakDb}dB ≥ 60dB)`
                        : `Chưa kiểm tra hoặc chưa đạt 60dB (cực đại: ${micPeakDb}dB)`}
                    </div>
                  )}
                {!isDisciplinaryLocked &&
                  !examTerminatedByServer &&
                  !duplicateTabDetected &&
                  (!requiresByodCheckIn || !hasExamStarted) && (
                    <CheckInPhotoPreCheckCard
                      key={`checkin-photo-${ticket.id}`}
                      ticketId={ticket.id}
                      hasCheckInPhoto={hasCheckInPhoto}
                      capturedAtUtc={ticket.checkInPhotoCapturedAtUtc}
                      requireCheckInPhoto={requireCheckInPhoto}
                      checkInPhotoPolicy={checkInPhotoPolicy}
                      directCheckInVerificationStatus={directCheckInVerificationStatus}
                      autoStartCamera={Boolean(
                        (isInProgress && !requiresByodCheckIn) ||
                          (requireCheckInPhoto && !hasExamStarted && !hasCheckInPhoto),
                      )}
                      disabled={busy || isDisciplinaryLocked}
                      fallbackConfirmed={cameraUnavailableConfirmed}
                      headers={bridge.getKioskHeaders(ticket.id)}
                      onPhotoUploaded={handleCheckInPhotoUploaded}
                      onConfirmCameraUnavailable={handleConfirmCameraUnavailable}
                      onRequestDirectCheckInVerification={handleRequestDirectCheckInVerification}
                      onRefreshDirectVerification={async () => {
                        await refreshTicket({ preserveError: false })
                      }}
                      onOpenSavedPhoto={() => setCheckInPhotoDialogOpen(true)}
                    />
                  )}
              </div>
            )
          ) : (
            <div className="space-y-4">
              {hasSections && (
                <KioskClockStepperBar
                  sections={sections}
                  sectionStates={sectionStates}
                  activeSection={activeSection}
                  activeSectionRemainingSeconds={activeSectionRemainingSeconds}
                  totalExamRemainingSeconds={totalExamRemainingSeconds}
                  hasStrictSlotTimers={hasStrictSlotTimers}
                  activeSlot={activeSlotState}
                  activeSectionSlots={activeSectionSlots}
                  activeSlotRemainingSeconds={activeSlotRemainingSeconds}
                  formatSectionHeading={formatSectionHeading}
                  formatDuration={formatRecordingDuration}
                />
              )}

              {hasSections && allSectionsFinished ? (
                <div className="rounded-2xl border border-[#a9dfc7] bg-[#eaf8f1] p-5 text-center">
                  <CheckCircle2 className="mx-auto size-8 text-[#14765e]" aria-hidden="true" />
                  <h3 className="mt-2 text-base font-bold text-[#0F2854]">
                    Đã hoàn thành tất cả các Phần thi
                  </h3>
                  <p className="mx-auto mt-1 max-w-lg text-sm text-[#14765e]">
                    Toàn bộ các Phần đã được khóa. Vui lòng bấm &ldquo;Nộp bài và niêm phong&rdquo;
                    ở góc trên để hoàn tất bài thi.
                  </p>
                </div>
              ) : (
                <>
                  {hasSections &&
                  activeSection &&
                  allSlotsInActiveSectionFinished &&
                  !isActiveSectionLocked ? (
                    <div className="rounded-2xl border border-[#a9dfc7] bg-[#eaf8f1] p-5 text-center">
                      <CheckCircle2 className="mx-auto size-8 text-[#14765e]" aria-hidden="true" />
                      <h3 className="mt-2 text-base font-bold text-[#0F2854]">
                        Đã hoàn thành toàn bộ vị trí trong Phần này — hãy chuyển sang Phần tiếp theo
                      </h3>
                      <p className="mx-auto mt-1 max-w-lg text-sm text-[#14765e]">
                        Tất cả các vị trí câu hỏi trong{' '}
                        {formatSectionHeading(activeSection.orderIndex, activeSection.title)} đã kết
                        thúc. Bấm nút bên dưới để hoàn thành Phần và chuyển tiếp.
                      </p>
                    </div>
                  ) : visibleQuestions.length === 0 ? (
                    <EmptyState
                      icon={Mic2}
                      title="Ca thi chưa được gán bộ câu hỏi"
                      description="Hãy liên hệ giám thị phòng thi."
                    />
                  ) : (
                    <>
                      {!hasStrictSlotTimers && visibleQuestions.length > 1 && (
                        <nav
                          aria-label="Chuyển nhanh giữa các câu trong phần thi"
                          className="mb-3 flex flex-wrap items-center gap-1.5 rounded-xl border border-[#CBD8E6] bg-[#F8FBFE] px-3 py-2"
                        >
                          <span className="mr-1 text-[11px] font-bold text-[#1E3A5F]">
                            Di chuyển trong phần:
                          </span>
                          {visibleQuestions.map((navQ, navIdx) => {
                            const navNum = navQ.orderIndex || navIdx + 1
                            const isNavMainSaved = isTextWritingQuestion(navQ)
                              ? (navQ.items && navQ.items.length > 0
                                  ? navQ.items.map((item) => item.id)
                                  : [null]
                                ).every((itemId) =>
                                  Boolean(recordedTurnKeys[turnKey(navQ.questionId, 0, itemId)]),
                                )
                              : countUnansweredMainForQuestions([navQ]) === 0
                            const navDone =
                              isNavMainSaved && countUnansweredFollowUpsForQuestions([navQ]) === 0
                            return (
                              <button
                                key={`part-nav-${navQ.questionId}`}
                                type="button"
                                onClick={() => {
                                  document
                                    .getElementById(`exam-question-card-${navQ.questionId}`)
                                    ?.scrollIntoView({ behavior: 'smooth', block: 'start' })
                                }}
                                className={cn(
                                  'inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-xs font-bold transition-colors',
                                  navDone
                                    ? 'border-[#b7e4cf] bg-[#eaf8f1] text-[#14765e] hover:bg-[#d8f3e5]'
                                    : 'border-[#9EB7D2] bg-white text-[#0F2854] hover:border-[#1C4D8D] hover:bg-[#E7F3FB]',
                                )}
                              >
                                Câu {navNum}
                                {navDone && <CheckCircle2 className="size-3" aria-hidden="true" />}
                              </button>
                            )
                          })}
                        </nav>
                      )}
                      {visibleQuestions.map((question, index) => {
                    const qConfig = resolveQuestionRuntimeConfig(question, ticket)
                    const qVoiceOnly = qConfig.isVoiceOnly
                    const qHasFollowUp = qConfig.hasFollowUp
                    const qBufferSeconds = qConfig.transcriptBufferSeconds
                    const displayNumber = question.orderIndex || index + 1

                    const mainTurnKey = turnKey(question.questionId, 0)
                    const followUps = followUpsByQuestion[question.questionId] ?? []
                    const hasMainFollowUpRetry = Boolean(followUpCheckFailedByKey[mainTurnKey])

                    const renderFollowUpsSection = (showMainRetryButton: boolean) => {
                      if (followUps.length === 0 && !(showMainRetryButton && hasMainFollowUpRetry)) {
                        return null
                      }
                      return (
                        <div className="mt-4 space-y-3 border-t border-[#CBD8E6] pt-3">
                          {showMainRetryButton &&
                            Boolean(recordedTurnKeys[mainTurnKey]) &&
                            hasMainFollowUpRetry &&
                            isExamSessionActive &&
                            !isSubmitted && (
                              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#bcd6ef] bg-[#F4FBFD] px-3 py-2 text-xs">
                                <span className="font-semibold text-[#1C4D8D]">
                                  Kiểm tra câu hỏi phụ tạm gián đoạn do lỗi mạng.
                                </span>
                                <button
                                  type="button"
                                  disabled={busy || completingSection || completingSlot || isTurnBusy}
                                  onClick={() => void handleRetryFollowUpCheck(mainTurnKey)}
                                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#1C4D8D] bg-white px-3 py-1 text-xs font-bold text-[#1C4D8D] transition enabled:hover:bg-[#E7F3FB] disabled:opacity-50"
                                >
                                  {retryingFollowUpKey === mainTurnKey ? (
                                    <LoaderCircle className="size-3.5 animate-spin" />
                                  ) : (
                                    <RefreshCw className="size-3.5" />
                                  )}
                                  Kiểm tra lại câu hỏi phụ
                                </button>
                              </div>
                            )}
                          {followUps.map((followUp) => {
                            const fuKey = turnKey(question.questionId, followUp.followUpIndex)
                            const fuBaseline = voiceBaselinesByQuestion[fuKey] ?? ''
                            const fuHasBaseline = Boolean(fuBaseline.trim())
                            const fuDeadline = bufferDeadlinesByQuestion[fuKey] ?? 0
                            const fuRemaining =
                              !qVoiceOnly && fuHasBaseline && fuDeadline > nowTimestamp
                                ? Math.ceil((fuDeadline - nowTimestamp) / 1000)
                                : 0
                            const fuHasLocalAudio = Boolean(hasLocalAudioByKey[fuKey])
                            const fuDraftMissingAudio = Boolean(
                              !followUp.recorded &&
                                !fuHasLocalAudio &&
                                (fuHasBaseline || Boolean((answers[fuKey] ?? '').trim())),
                            )
                            const fuSttFailed = Boolean(
                              sttFailedTurnKeys[fuKey] && fuHasLocalAudio && !followUp.recorded,
                            )
                            const hasFuFollowUpRetry = Boolean(followUpCheckFailedByKey[fuKey])
                            const fuLocked =
                              isEffectiveTurnLocked ||
                              qVoiceOnly ||
                              !isExamSessionActive ||
                              isSubmitted ||
                              followUp.recorded ||
                              !fuHasBaseline ||
                              fuRemaining <= 0
                            const fuRevError = revisionErrorsByQuestion[fuKey]
                            const isRecordingAnotherFuTurn =
                              Boolean(recordingTurnKey) && recordingTurnKey !== fuKey

                            return (
                              <div
                                key={fuKey}
                                className="rounded-xl border border-[#bcd6ef] bg-white p-3.5"
                              >
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                  <p className="flex items-center gap-1.5 text-xs font-bold text-[#1C4D8D]">
                                    <MessageSquarePlus className="size-3.5" />
                                    {question.archetypeCode === 'AI_ROLEPLAY'
                                      ? `Lượt đối thoại AI #${followUp.followUpIndex} · Giám khảo AI`
                                      : `Câu hỏi phụ #${followUp.followUpIndex}`}
                                    {followUp.recorded ? ' · Đã lưu bản ghi âm' : ''}
                                  </p>
                                  {isExamSessionActive &&
                                    !isSubmitted &&
                                    (!isEffectiveTurnLocked || isInEffectiveGraceWindow) && (
                                      <div className="flex flex-wrap gap-2">
                                        {!followUp.recorded &&
                                          (!isEffectiveTurnLocked ||
                                            recordingTurnKey === fuKey) && (
                                            <button
                                              type="button"
                                              disabled={
                                                busy ||
                                                completingSection ||
                                                completingSlot ||
                                                Boolean(submittingTurnKey) ||
                                                Boolean(transcribingTurnKey) ||
                                                Boolean(retryingFollowUpKey) ||
                                                isRecordingAnotherFuTurn ||
                                                Boolean(activeAudioCardKey)
                                              }
                                              title={
                                                isRecordingAnotherFuTurn
                                                  ? 'Đang ghi âm ở câu khác — vui lòng dừng và lưu câu hiện tại trước'
                                                  : undefined
                                              }
                                              onClick={() =>
                                                void handleToggleTurnVoice(
                                                  question.questionId,
                                                  displayNumber,
                                                  followUp.followUpIndex,
                                                )
                                              }
                                              className={cn(
                                                'inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-bold text-white transition disabled:cursor-not-allowed disabled:opacity-50',
                                                recordingTurnKey === fuKey
                                                  ? 'bg-[#b33d52] enabled:hover:bg-[#942e41]'
                                                  : 'bg-[#1C4D8D] enabled:hover:bg-[#0F2854]',
                                              )}
                                            >
                                              <Mic2 className="size-3" />
                                              {transcribingTurnKey === fuKey
                                                ? 'Đang bóc băng...'
                                                : recordingTurnKey === fuKey
                                                  ? 'Dừng & Bóc băng câu phụ'
                                                  : `Thu âm câu phụ #${followUp.followUpIndex}`}
                                            </button>
                                          )}
                                        {fuSttFailed && (
                                          <button
                                            type="button"
                                            disabled={
                                              busy ||
                                              completingSection ||
                                              completingSlot ||
                                              isTurnBusy
                                            }
                                            onClick={() =>
                                              void handleRetrySttTurn(
                                                question.questionId,
                                                displayNumber,
                                                followUp.followUpIndex,
                                              )
                                            }
                                            className="inline-flex items-center gap-1 rounded-lg border border-[#d97706] bg-[#fffbeb] px-2.5 py-1 text-xs font-bold text-[#92400e] transition enabled:hover:bg-[#fef3c7] disabled:opacity-50"
                                          >
                                            <RefreshCw className="size-3" />
                                            Thử bóc băng lại
                                          </button>
                                        )}
                                        {!followUp.recorded &&
                                          fuHasBaseline &&
                                          fuHasLocalAudio && (
                                            <button
                                              type="button"
                                              disabled={
                                                busy ||
                                                completingSection ||
                                                completingSlot ||
                                                isTurnBusy ||
                                                Boolean(fuRevError)
                                              }
                                              onClick={() =>
                                                void handleSubmitPerTurnAnswer(
                                                  question.questionId,
                                                  displayNumber,
                                                  followUp.followUpIndex,
                                                  followUp.parentSubmissionId ||
                                                    mainSubmissionIdsByQuestion[
                                                      question.questionId
                                                    ] ||
                                                    null,
                                                )
                                              }
                                              className="inline-flex items-center gap-1 rounded-lg bg-[#16836a] px-2.5 py-1 text-xs font-bold text-white transition enabled:hover:bg-[#106c55] disabled:opacity-50"
                                            >
                                              <Send className="size-3" /> Lưu câu phụ #
                                              {followUp.followUpIndex}
                                            </button>
                                          )}
                                        {followUp.recorded && hasFuFollowUpRetry && (
                                          <button
                                            type="button"
                                            disabled={
                                              busy ||
                                              completingSection ||
                                              completingSlot ||
                                              isTurnBusy
                                            }
                                            onClick={() => void handleRetryFollowUpCheck(fuKey)}
                                            className="inline-flex items-center gap-1 rounded-lg border border-[#1C4D8D] bg-white px-2.5 py-1 text-xs font-bold text-[#1C4D8D] transition enabled:hover:bg-[#E7F3FB] disabled:opacity-50"
                                          >
                                            <RefreshCw className="size-3" />
                                            Kiểm tra lại câu hỏi phụ
                                          </button>
                                        )}
                                      </div>
                                    )}
                                </div>
                                {isRecordingAnotherFuTurn &&
                                  !followUp.recorded &&
                                  isExamSessionActive &&
                                  !isSubmitted && (
                                    <p className="mt-1.5 text-[11px] font-medium text-[#855209]">
                                      Đang ghi âm ở câu khác — vui lòng dừng và lưu câu hiện tại trước.
                                    </p>
                                  )}
                                {fuDraftMissingAudio && (
                                  <p
                                    role="alert"
                                    className="mt-1.5 rounded-lg border border-[#efd092] bg-[#fff8eb] px-2.5 py-1.5 text-xs font-semibold text-[#855209]"
                                  >
                                    Tệp ghi âm câu phụ này đã mất sau khi tải lại trang. Vui lòng
                                    thu âm lại trước khi lưu.
                                  </p>
                                )}
                                <p className="mt-1.5 select-none text-sm font-semibold text-[#0F2854]">
                                  {followUp.prompt}
                                </p>
                                <textarea
                                  aria-label={`Nội dung trả lời câu ${displayNumber} phụ ${followUp.followUpIndex}`}
                                  value={answers[fuKey] ?? ''}
                                  readOnly={fuLocked}
                                  disabled={fuLocked}
                                  onChange={(event) => {
                                    if (fuLocked) return
                                    const nextVal = event.target.value
                                    setAnswers((current) => ({ ...current, [fuKey]: nextVal }))
                                    const check = checkTranscriptRevision(fuBaseline, nextVal)
                                    setRevisionErrorsByQuestion((current) => ({
                                      ...current,
                                      [fuKey]: check.isAllowed ? null : check.reason,
                                    }))
                                  }}
                                  placeholder={
                                    qVoiceOnly
                                      ? 'Chế độ chỉ thu âm giọng nói.'
                                      : 'Thu âm câu trả lời phụ trước để mở khóa hiệu đính (≤ 35%)...'
                                  }
                                  className="mt-2 min-h-20 w-full resize-y rounded-lg border border-[#7290B0] bg-[#F8FBFD] p-2.5 text-xs text-[#0F2854] placeholder:text-[#27476E] outline-none disabled:border-[#4988C4] disabled:bg-[#f0f3f7]"
                                />
                                {fuRevError && (
                                  <p
                                    role="alert"
                                    className="mt-1 text-xs font-semibold text-[#b33d52]"
                                  >
                                    {fuRevError}
                                  </p>
                                )}
                              </div>
                            )
                          })}
                        </div>
                      )
                    }

                    if (isTextWritingQuestion(question)) {
                      return (
                        <div
                          key={question.questionId}
                          id={`exam-question-card-${question.questionId}`}
                          className="scroll-mt-4"
                        >
                        <TextWritingCard
                          question={question}
                          displayNumber={displayNumber}
                          difficultyLabel={formatDifficultyLabel(question.difficulty)}
                          imageUrl={getExamQuestionImageUrl(question.imageUrl)}
                          value={writingTextsByQuestion[question.questionId] ?? ''}
                          isSavedFinal={Boolean(recordedTurnKeys[mainTurnKey])}
                          isExamSessionActive={isExamSessionActive}
                          isSubmitted={isSubmitted}
                          isTurnLocked={isEffectiveTurnLocked}
                          isInGraceWindow={isInEffectiveGraceWindow}
                          busy={busy}
                          completingScope={completingSection || completingSlot}
                          isSubmittingAnswer={submittingTurnKey === mainTurnKey}
                          saveStatus={
                            writingSaveStatusByQuestion[question.questionId] ??
                            DEFAULT_WRITING_SAVE_STATUS
                          }
                          onChangeText={(nextText) =>
                            handleWritingTextChange(question.questionId, nextText)
                          }
                          onSyncDraftNow={() =>
                            void syncWritingDraftToServer(question.questionId, { force: true })
                          }
                          onSubmitWritingAnswer={() =>
                            void handleSubmitWritingAnswer(question.questionId, displayNumber)
                          }
                          getItemState={(itemId) => {
                            const sKey = turnStorageKey(question.questionId, 0, itemId)
                            const tKey = turnKey(question.questionId, 0, itemId)
                            return {
                              value: writingTextsByQuestion[sKey] ?? '',
                              isSavedFinal: Boolean(recordedTurnKeys[tKey]),
                              isSubmittingAnswer: submittingTurnKey === tKey,
                              saveStatus:
                                writingSaveStatusByQuestion[sKey] ?? DEFAULT_WRITING_SAVE_STATUS,
                            }
                          }}
                          onChangeItemText={(itemId, nextText) =>
                            handleWritingTextChange(question.questionId, nextText, itemId)
                          }
                          onSyncItemDraftNow={(itemId) =>
                            void syncWritingDraftToServer(question.questionId, {
                              force: true,
                              questionItemId: itemId,
                            })
                          }
                          onSubmitItemWritingAnswer={(itemId, itemOrder) =>
                            void handleSubmitWritingAnswer(
                              question.questionId,
                              displayNumber,
                              itemId,
                              itemOrder,
                            )
                          }
                        />
                        </div>
                      )
                    }

                    if (isStimulusMultiOralQuestion(question)) {
                      const questionSlotState = question.structureSlotId
                        ? (slotStateBySlotId.get(question.structureSlotId) ?? activeSlotState)
                        : activeSlotState
                      const questionSectionState = question.sectionId
                        ? (sectionStates.find((st) => st.sectionId === question.sectionId) ??
                          activeSectionState)
                        : activeSectionState
                      const cachedUrl = question.audioObjectKey
                        ? (cachedMediaUrlByKey[question.audioObjectKey] ?? null)
                        : null
                      const hasSubItems = Boolean(question.items && question.items.length > 0)
                      const getStimulusTurnState = (
                        itemId: string | null,
                      ): StimulusTurnRuntimeState => {
                        const tKey = turnKey(question.questionId, 0, itemId)
                        const sKey = turnStorageKey(question.questionId, 0, itemId)
                        const baseline = voiceBaselinesByQuestion[sKey] ?? ''
                        const hasBaseline = Boolean(baseline.trim())
                        const deadline = bufferDeadlinesByQuestion[sKey] ?? 0
                        const remaining =
                          !qVoiceOnly && hasBaseline && deadline > nowTimestamp
                            ? Math.ceil((deadline - nowTimestamp) / 1000)
                            : 0
                        const isSaved = Boolean(recordedTurnKeys[tKey])
                        const hasLocal = Boolean(hasLocalAudioByKey[tKey])
                        const recPolicy = getTurnRecordingPolicy(question.questionId, 0, tKey)
                        return {
                          turnKey: tKey,
                          storageKey: sKey,
                          isSaved,
                          isRecording: recordingTurnKey === tKey && questionRecorder.isRecording,
                          isTranscribing: transcribingTurnKey === tKey,
                          isSubmitting: submittingTurnKey === tKey,
                          hasLocalAudio: hasLocal,
                          isSttFailed: Boolean(sttFailedTurnKeys[tKey] && hasLocal && !isSaved),
                          isDraftMissingAudio: Boolean(
                            !isSaved &&
                              !hasLocal &&
                              (hasBaseline || Boolean((answers[sKey] ?? '').trim())),
                          ),
                          baselineTranscript: baseline,
                          answerText: answers[sKey] ?? '',
                          bufferRemainingSeconds: remaining,
                          revisionError: revisionErrorsByQuestion[sKey] ?? null,
                          editPercent: revisionPercentByQuestion[sKey] ?? 0,
                          canRecordMore: recPolicy.canRecordMore,
                          canReRecordAfterSave: recPolicy.canReRecordAfterSave,
                          allowRecordingPlayback: recPolicy.allowRecordingPlayback,
                          totalTakesUsed: recPolicy.totalTakesUsed,
                          maxTakes: recPolicy.maxTakes,
                          localTakeNumbers: recPolicy.localTakes.map((take) => take.takeNumber),
                          serverTakeNumbers: recPolicy.serverTakes.map((take) => take.takeNumber),
                          canSelectServerTakes: recPolicy.canSelectServerTakes,
                          canFinalizeServerTake: recPolicy.canFinalizeServerTake,
                          isFinalizedRecording: recPolicy.isFinalized,
                          hasPendingLocalAfterServer: recPolicy.hasPendingLocalAfterServer,
                          isSelectingTake: selectingTakeTurnKey === tKey,
                          selectedTakeNumber: recPolicy.selectedTakeNumber,
                          playbackUrl: recPolicy.playbackUrl,
                        }
                      }

                      return (
                        <div
                          key={question.questionId}
                          id={`exam-question-card-${question.questionId}`}
                          className="scroll-mt-4"
                        >
                        <StimulusMultiOralCard
                          question={question}
                          displayNumber={displayNumber}
                          difficultyLabel={formatDifficultyLabel(question.difficulty)}
                          imageUrl={getExamQuestionImageUrl(question.imageUrl)}
                          slotState={questionSlotState}
                          slotStartedAt={questionSlotState?.startedAt ?? null}
                          sectionStartedAt={questionSectionState?.startedAt ?? null}
                          serverUtcNow={ticket?.serverNowUtc ?? null}
                          serverNowMs={currentServerNowMs}
                          cachedAudioUrl={cachedUrl}
                          itemAudioUrls={cachedMediaUrlByKey}
                          archetype={question.archetypeCode}
                          isVoiceOnly={qVoiceOnly}
                          transcriptBufferSeconds={qBufferSeconds}
                          isExamSessionActive={isExamSessionActive}
                          isSubmitted={isSubmitted}
                          isTurnLocked={isEffectiveTurnLocked}
                          isInGraceWindow={isInEffectiveGraceWindow}
                          busy={busy}
                          completingScope={completingSection || completingSlot}
                          isAnyTurnBusy={isTurnBusy}
                          submittingTurnKey={submittingTurnKey}
                          transcribingTurnKey={transcribingTurnKey}
                          retryingFollowUpKey={retryingFollowUpKey}
                          recordingTurnKey={recordingTurnKey}
                          selectingTakeTurnKey={selectingTakeTurnKey}
                          activeAudioCardKey={activeAudioCardKey}
                          onAudioPlaybackChange={(nextCardKey) =>
                            setActiveAudioCardKey((current) => {
                              if (nextCardKey !== null) return nextCardKey
                              return current === question.questionId ? null : current
                            })
                          }
                          isConsumingAudioPlay={Boolean(
                            consumingAudioSlotId &&
                              consumingAudioSlotId ===
                                (questionSlotState?.slotId ?? question.structureSlotId),
                          )}
                          isRefreshingMedia={isRefreshingMedia}
                          notepadValue={notepadsByQuestion[question.questionId] ?? ''}
                          onChangeNotepad={(nextVal) =>
                            handleChangeNotepad(question.questionId, nextVal)
                          }
                          onConsumeAndAuthorizeAudioPlay={handleConsumeAudioPlay}
                          onRefreshMediaUrls={handleRefreshMediaUrls}
                          getTurnState={getStimulusTurnState}
                          onToggleTurnVoice={(qId, num, fuIdx, itemId, itemOrder) =>
                            void handleToggleTurnVoice(qId, num, fuIdx, itemId, itemOrder)
                          }
                          onSelectLocalTake={handleSelectLocalTake}
                          onSelectServerTake={(qId, itemId, takeNumber, finalize) =>
                            void handleSelectServerTake(qId, itemId, takeNumber, finalize)
                          }
                          onRetrySttTurn={(qId, num, fuIdx, itemId, itemOrder) =>
                            void handleRetrySttTurn(qId, num, fuIdx, itemId, itemOrder)
                          }
                          onSubmitTurnAnswer={(qId, num, fuIdx, parentId, itemId, itemOrder) =>
                            void handleSubmitPerTurnAnswer(
                              qId,
                              num,
                              fuIdx,
                              parentId,
                              itemId,
                              itemOrder,
                            )
                          }
                          onChangeTranscript={(sKey, baseline, nextVal) => {
                            setAnswers((current) => ({ ...current, [sKey]: nextVal }))
                            const matchedTurnKey =
                              sKey === question.questionId
                                ? turnKey(question.questionId, 0, null)
                                : sKey
                            syncEditedTranscriptOnActiveTake(matchedTurnKey, nextVal)
                            const check = checkTranscriptRevision(baseline, nextVal)
                            setRevisionPercentByQuestion((current) => ({
                              ...current,
                              [sKey]: Math.round(check.wordChangeRatio * 100),
                            }))
                            setRevisionErrorsByQuestion((current) => ({
                              ...current,
                              [sKey]: check.isAllowed ? null : check.reason,
                            }))
                          }}
                          formatDuration={formatRecordingDuration}
                          hasFollowUp={Boolean(qHasFollowUp && !hasSubItems)}
                          followUpSection={!hasSubItems ? renderFollowUpsSection(true) : null}
                        />
                        </div>
                      )
                    }

                    const baselineTranscript = voiceBaselinesByQuestion[question.questionId] ?? ''
                    const hasVoiceBaseline = Boolean(baselineTranscript.trim())
                    const bufferDeadline = bufferDeadlinesByQuestion[question.questionId] ?? 0
                    const bufferRemainingSeconds =
                      !qVoiceOnly && hasVoiceBaseline && bufferDeadline > nowTimestamp
                        ? Math.ceil((bufferDeadline - nowTimestamp) / 1000)
                        : 0
                    const isMainSaved = Boolean(recordedTurnKeys[mainTurnKey])
                    const hasMainLocalAudio = Boolean(hasLocalAudioByKey[mainTurnKey])
                    const mainRecPolicy = getTurnRecordingPolicy(question.questionId, 0, mainTurnKey)
                    const showMainRecordButton =
                      (!isMainSaved ||
                        mainRecPolicy.canReRecordAfterSave ||
                        recordingTurnKey === mainTurnKey) &&
                      (!isEffectiveTurnLocked || recordingTurnKey === mainTurnKey)
                    const isMainDraftMissingAudio = Boolean(
                      (qHasFollowUp || hasSections) &&
                        !isMainSaved &&
                        !hasMainLocalAudio &&
                        (hasVoiceBaseline || Boolean((answers[question.questionId] ?? '').trim())),
                    )
                    const isMainSttFailed = Boolean(
                      sttFailedTurnKeys[mainTurnKey] && hasMainLocalAudio && !isMainSaved,
                    )
                    const isTextareaLocked =
                      isEffectiveTurnLocked ||
                      qVoiceOnly ||
                      !isExamSessionActive ||
                      isSubmitted ||
                      isMainSaved ||
                      !hasVoiceBaseline ||
                      bufferRemainingSeconds <= 0
                    const revisionError = revisionErrorsByQuestion[question.questionId]
                    const editPercent = revisionPercentByQuestion[question.questionId] ?? 0
                    const isRecordingAnotherMainTurn =
                      Boolean(recordingTurnKey) && recordingTurnKey !== mainTurnKey

                    return (
                      <article
                        key={question.questionId}
                        id={`exam-question-card-${question.questionId}`}
                        className="scroll-mt-4 rounded-2xl border border-[#9EB7D2] bg-[#F4FBFD] p-4"
                      >
                        <div className="flex items-start gap-3">
                          <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-[#1C4D8D] text-sm font-bold text-white">
                            {displayNumber}
                          </span>
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <p className="select-none text-xs font-bold text-[#1C4D8D]">
                                  {question.title || `Câu hỏi ${displayNumber}`} ·{' '}
                                  {formatDifficultyLabel(question.difficulty)}
                                  {isMainSaved ? ' · Đã lưu bản ghi âm' : ''}
                                </p>
                                {question.questionTypeName && (
                                  <span className={ds.infoChip}>{question.questionTypeName}</span>
                                )}
                                <ArchetypeBadge archetype={question.archetypeCode} />
                                {typeof question.maxPoints === 'number' && (
                                  <span className={ds.successChip}>
                                    {question.maxPoints.toFixed(2)} đ
                                  </span>
                                )}
                              </div>
                              {isExamSessionActive &&
                                !isSubmitted &&
                                (!isEffectiveTurnLocked || isInEffectiveGraceWindow) && (
                                  <div className="flex flex-wrap gap-2">
                                    {showMainRecordButton && (
                                        <button
                                          type="button"
                                          disabled={
                                            busy ||
                                            completingSection ||
                                            completingSlot ||
                                            Boolean(submittingTurnKey) ||
                                            Boolean(transcribingTurnKey) ||
                                            Boolean(retryingFollowUpKey) ||
                                            Boolean(selectingTakeTurnKey) ||
                                            isRecordingAnotherMainTurn ||
                                            Boolean(activeAudioCardKey) ||
                                            (recordingTurnKey !== mainTurnKey &&
                                              !mainRecPolicy.canRecordMore)
                                          }
                                          title={
                                            isRecordingAnotherMainTurn
                                              ? 'Đang ghi âm ở câu khác — vui lòng dừng và lưu câu hiện tại trước'
                                              : !mainRecPolicy.canRecordMore
                                                ? mainRecPolicy.hasPendingLocalAfterServer
                                                  ? 'Vui lòng lưu lượt ghi âm hiện tại trước khi thu thêm lượt mới'
                                                  : `Đã dùng hết ${mainRecPolicy.totalTakesUsed}/${mainRecPolicy.maxTakes} lượt ghi âm`
                                                : undefined
                                          }
                                          onClick={() =>
                                            void handleToggleTurnVoice(
                                              question.questionId,
                                              displayNumber,
                                              0,
                                            )
                                          }
                                          className={cn(
                                            'inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-bold transition disabled:cursor-not-allowed disabled:opacity-50',
                                            recordingTurnKey === mainTurnKey
                                              ? 'bg-[#b33d52] text-white enabled:hover:bg-[#942e41]'
                                              : 'bg-[#1C4D8D] text-white enabled:hover:bg-[#0F2854]',
                                          )}
                                        >
                                          <Mic2 className="size-3.5" />
                                          {transcribingTurnKey === mainTurnKey
                                            ? 'Đang bóc băng...'
                                            : recordingTurnKey === mainTurnKey
                                              ? 'Dừng & Bóc băng câu này'
                                              : isMainSaved && mainRecPolicy.canReRecordAfterSave
                                                ? 'Thu âm lại câu này'
                                                : 'Thu âm trả lời câu này'}
                                        </button>
                                      )}
                                    {isMainSttFailed && (
                                      <button
                                        type="button"
                                        disabled={
                                          busy || completingSection || completingSlot || isTurnBusy
                                        }
                                        onClick={() =>
                                          void handleRetrySttTurn(
                                            question.questionId,
                                            displayNumber,
                                            0,
                                          )
                                        }
                                        className="inline-flex items-center gap-1.5 rounded-lg border border-[#d97706] bg-[#fffbeb] px-3 py-1.5 text-xs font-bold text-[#92400e] transition enabled:hover:bg-[#fef3c7] disabled:opacity-50"
                                      >
                                        <RefreshCw className="size-3.5" />
                                        Thử bóc băng lại
                                      </button>
                                    )}
                                    {(!isMainSaved || hasMainLocalAudio) &&
                                      (qHasFollowUp || hasSections) &&
                                      hasVoiceBaseline &&
                                      hasMainLocalAudio && (
                                        <button
                                          type="button"
                                          disabled={
                                            busy ||
                                            completingSection ||
                                            completingSlot ||
                                            isTurnBusy ||
                                            Boolean(revisionError)
                                          }
                                          onClick={() =>
                                            void handleSubmitPerTurnAnswer(
                                              question.questionId,
                                              displayNumber,
                                              0,
                                              null,
                                            )
                                          }
                                          className="inline-flex items-center gap-1.5 rounded-lg bg-[#16836a] px-3 py-1.5 text-xs font-bold text-white transition enabled:hover:bg-[#106c55] disabled:opacity-50"
                                        >
                                          {submittingTurnKey === mainTurnKey ? (
                                            <LoaderCircle className="size-3.5 animate-spin" />
                                          ) : (
                                            <Send className="size-3.5" />
                                          )}
                                          {qHasFollowUp
                                            ? 'Lưu câu trả lời & Kiểm tra câu phụ'
                                            : 'Lưu câu trả lời'}
                                        </button>
                                      )}
                                    {isMainSaved && hasMainFollowUpRetry && (
                                      <button
                                        type="button"
                                        disabled={
                                          busy || completingSection || completingSlot || isTurnBusy
                                        }
                                        onClick={() => void handleRetryFollowUpCheck(mainTurnKey)}
                                        className="inline-flex items-center gap-1.5 rounded-lg border border-[#1C4D8D] bg-white px-3 py-1.5 text-xs font-bold text-[#1C4D8D] transition enabled:hover:bg-[#E7F3FB] disabled:opacity-50"
                                      >
                                        {retryingFollowUpKey === mainTurnKey ? (
                                          <LoaderCircle className="size-3.5 animate-spin" />
                                        ) : (
                                          <RefreshCw className="size-3.5" />
                                        )}
                                        Kiểm tra lại câu hỏi phụ
                                      </button>
                                    )}
                                  </div>
                                )}
                            </div>
                            {mainRecPolicy.totalTakesUsed > 0 && isExamSessionActive && !isSubmitted && (
                              <div className="mt-2 flex flex-wrap items-center gap-2 rounded-xl border border-[#CBD8E6] bg-white px-3 py-2 text-xs text-[#1E3A5F]">
                                <span className="font-semibold tabular-nums">
                                  Lượt ghi âm: {mainRecPolicy.totalTakesUsed}/{mainRecPolicy.maxTakes}
                                </span>
                                {mainRecPolicy.localTakes.length > 1 && (
                                  <div className="flex flex-wrap items-center gap-1">
                                    {mainRecPolicy.localTakes.map((take) => (
                                      <button
                                        key={take.takeNumber}
                                        type="button"
                                        disabled={
                                          busy ||
                                          completingSection ||
                                          completingSlot ||
                                          Boolean(recordingTurnKey) ||
                                          Boolean(transcribingTurnKey) ||
                                          Boolean(submittingTurnKey) ||
                                          Boolean(selectingTakeTurnKey)
                                        }
                                        aria-pressed={
                                          mainRecPolicy.selectedTakeNumber === take.takeNumber
                                        }
                                        onClick={() =>
                                          handleSelectLocalTake(mainTurnKey, take.takeNumber)
                                        }
                                        className={cn(
                                          'rounded-md border px-2 py-0.5 text-[11px] font-bold transition disabled:cursor-not-allowed disabled:opacity-50',
                                          mainRecPolicy.selectedTakeNumber === take.takeNumber
                                            ? 'border-[#1C4D8D] bg-[#1C4D8D] text-white'
                                            : 'border-[#9EB7D2] bg-[#F4FBFD] text-[#1C4D8D] enabled:hover:bg-[#E7F3FB]',
                                        )}
                                      >
                                        Lượt {take.takeNumber}
                                      </button>
                                    ))}
                                  </div>
                                )}
                                {mainRecPolicy.canSelectServerTakes && (
                                  <div className="flex flex-wrap items-center gap-1">
                                    {mainRecPolicy.serverTakes.map((take) => (
                                      <button
                                        key={take.takeNumber}
                                        type="button"
                                        disabled={
                                          busy ||
                                          completingSection ||
                                          completingSlot ||
                                          isEffectiveTurnLocked ||
                                          Boolean(recordingTurnKey) ||
                                          Boolean(transcribingTurnKey) ||
                                          Boolean(submittingTurnKey) ||
                                          Boolean(selectingTakeTurnKey)
                                        }
                                        aria-pressed={
                                          mainRecPolicy.selectedTakeNumber === take.takeNumber
                                        }
                                        onClick={() =>
                                          void handleSelectServerTake(
                                            question.questionId,
                                            null,
                                            take.takeNumber,
                                            false,
                                          )
                                        }
                                        className={cn(
                                          'rounded-md border px-2 py-0.5 text-[11px] font-bold transition disabled:cursor-not-allowed disabled:opacity-50',
                                          mainRecPolicy.selectedTakeNumber === take.takeNumber
                                            ? 'border-[#1C4D8D] bg-[#1C4D8D] text-white'
                                            : 'border-[#9EB7D2] bg-[#F4FBFD] text-[#1C4D8D] enabled:hover:bg-[#E7F3FB]',
                                        )}
                                      >
                                        Lượt {take.takeNumber}
                                      </button>
                                    ))}
                                  </div>
                                )}
                                {mainRecPolicy.canFinalizeServerTake && (
                                  <button
                                    type="button"
                                    disabled={
                                      busy ||
                                      completingSection ||
                                      completingSlot ||
                                      isEffectiveTurnLocked ||
                                      Boolean(recordingTurnKey) ||
                                      Boolean(transcribingTurnKey) ||
                                      Boolean(submittingTurnKey) ||
                                      Boolean(selectingTakeTurnKey)
                                    }
                                    onClick={() =>
                                      void handleSelectServerTake(
                                        question.questionId,
                                        null,
                                        mainRecPolicy.selectedTakeNumber,
                                        true,
                                      )
                                    }
                                    className="rounded-md border border-[#16836a] bg-[#eaf8f1] px-2 py-0.5 text-[11px] font-bold text-[#14765e] transition enabled:hover:bg-[#d8f3e5] disabled:cursor-not-allowed disabled:opacity-50"
                                  >
                                    {selectingTakeTurnKey === mainTurnKey
                                      ? 'Đang chốt...'
                                      : `Chốt Lượt ${mainRecPolicy.selectedTakeNumber}`}
                                  </button>
                                )}
                                {mainRecPolicy.isFinalized && mainRecPolicy.maxTakes > 1 && (
                                  <span className="rounded-full bg-[#eaf8f1] px-2 py-0.5 text-[11px] font-bold text-[#14765e]">
                                    Đã chốt Lượt {mainRecPolicy.selectedTakeNumber}
                                  </span>
                                )}
                                {mainRecPolicy.allowRecordingPlayback && mainRecPolicy.playbackUrl ? (
                                  <audio
                                    controls
                                    src={mainRecPolicy.playbackUrl}
                                    aria-label={`Nghe lại bản ghi âm Câu ${displayNumber}`}
                                    className="h-8 max-w-full"
                                  />
                                ) : !mainRecPolicy.allowRecordingPlayback ? (
                                  <span className="text-[11px] text-[#526D8F]">
                                    Không cho phép nghe lại bản ghi âm.
                                  </span>
                                ) : null}
                              </div>
                            )}
                            {isRecordingAnotherMainTurn &&
                              !isMainSaved &&
                              isExamSessionActive &&
                              !isSubmitted && (
                                <p className="mt-1.5 text-[11px] font-medium text-[#855209]">
                                  Đang ghi âm ở câu khác — vui lòng dừng và lưu câu hiện tại trước.
                                </p>
                              )}
                            {isMainDraftMissingAudio && (
                              <p
                                role="alert"
                                className="mt-2 rounded-xl border border-[#efd092] bg-[#fff8eb] px-3 py-2 text-xs font-semibold text-[#855209]"
                              >
                                Bản nháp văn bản được khôi phục sau khi tải lại trang nhưng tệp ghi
                                âm chưa lưu máy chủ đã mất khỏi bộ nhớ tạm. Vui lòng bấm &ldquo;Thu
                                âm trả lời câu này&rdquo; để ghi âm lại trước khi lưu hoặc chuyển
                                Phần (tránh bị tính 0đ).
                              </p>
                            )}
                            {isGuidedSpecialOralArchetype(question.archetypeCode) ? (
                              <ArchetypePromptBlock
                                archetype={question.archetypeCode}
                                content={question.content}
                              />
                            ) : (
                              <h3 className="mt-1 select-none text-sm font-bold leading-relaxed text-[#0F2854]">
                                {renderTtsFormattedPrompt(question.content)}
                              </h3>
                            )}
                            {getExamQuestionImageUrl(question.imageUrl) && (
                              <img
                                src={getExamQuestionImageUrl(question.imageUrl) ?? undefined}
                                alt={
                                  question.imageDescription || question.title || 'Hình ảnh câu hỏi'
                                }
                                draggable={false}
                                className="mt-3 max-h-72 w-full select-none rounded-xl border border-[#9EB7D2] bg-white object-contain"
                              />
                            )}
                            {question.imageDescription && (
                              <p className="mt-2 select-none text-xs italic text-[#1E3A5F]">
                                {question.imageDescription}
                              </p>
                            )}

                            {qVoiceOnly ? (
                              <p className="mt-3 text-xs font-semibold text-[#1E3A5F]">
                                Chế độ chỉ thu âm giọng nói: khóa hoàn toàn chỉnh sửa thủ công nội
                                dung trả lời.
                              </p>
                            ) : !isSubmitted ? (
                              <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs">
                                {!hasVoiceBaseline ? (
                                  <span className="font-semibold text-[#1E3A5F]">
                                    Hãy thu âm giọng nói trước để mở khóa hiệu đính thuật ngữ.
                                  </span>
                                ) : bufferRemainingSeconds > 0 ? (
                                  <span className="font-semibold text-[#16785f]">
                                    Thời gian đệm hiệu đính còn lại: {bufferRemainingSeconds}s · Mức
                                    sửa hiện tại: {editPercent}% / 35%
                                  </span>
                                ) : (
                                  <span className="font-semibold text-[#b33d52]">
                                    Đã hết thời gian đệm hiệu đính ({qBufferSeconds}s) — bản trả lời
                                    đã khóa.
                                  </span>
                                )}
                              </div>
                            ) : null}

                            <textarea
                              aria-label={`Nội dung trả lời câu ${displayNumber}`}
                              value={answers[question.questionId] ?? ''}
                              readOnly={isTextareaLocked}
                              disabled={isTextareaLocked}
                              onChange={(event) => {
                                if (isTextareaLocked) return
                                const nextValue = event.target.value
                                setAnswers((current) => ({
                                  ...current,
                                  [question.questionId]: nextValue,
                                }))
                                syncEditedTranscriptOnActiveTake(mainTurnKey, nextValue)
                                const check = checkTranscriptRevision(baselineTranscript, nextValue)
                                setRevisionPercentByQuestion((current) => ({
                                  ...current,
                                  [question.questionId]: Math.round(check.wordChangeRatio * 100),
                                }))
                                setRevisionErrorsByQuestion((current) => ({
                                  ...current,
                                  [question.questionId]: check.isAllowed ? null : check.reason,
                                }))
                              }}
                              placeholder={
                                qVoiceOnly
                                  ? 'Chế độ chỉ thu âm giọng nói: Hệ thống tự động nhận diện từ giọng nói, không cho phép gõ phím.'
                                  : !hasVoiceBaseline
                                    ? 'Bắt buộc thu âm giọng nói trước khi hiệu đính thuật ngữ chuyên ngành...'
                                    : 'Kiểm tra và hiệu đính các thuật ngữ chuyên ngành trong thời gian đệm (≤ 35%)...'
                              }
                              className="mt-2 min-h-24 w-full resize-y rounded-xl border border-[#4988C4] bg-white p-3 text-sm text-[#0F2854] placeholder:text-[#27476E] outline-none focus:border-[#1C4D8D] disabled:bg-[#f0f3f7]"
                            />
                            {revisionError && (
                              <p role="alert" className="mt-1.5 text-xs font-semibold text-[#b33d52]">
                                {revisionError}
                              </p>
                            )}

                            {question.archetypeCode === 'AI_ROLEPLAY' && (
                              <RoleplayDialogueTracker
                                mainRecorded={isMainSaved}
                                followUps={followUps}
                                maxFollowUpQuestions={qConfig.maxFollowUpQuestions}
                              />
                            )}
                            {renderFollowUpsSection(false)}
                          </div>
                        </div>
                      </article>
                    )
                  })}
                    </>
                  )}

                  {hasStrictSlotTimers &&
                    activeSection &&
                    activeSlotState &&
                    !isLastTimedSlotInSection &&
                    !isEffectiveTurnLocked && (
                      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#9EB7D2] bg-white p-4">
                        <div className="text-xs text-[#1E3A5F]">
                          <p className="font-bold text-[#0F2854]">
                            Đang ở Vị trí {activeSlotState.slotOrderInSection} ·{' '}
                            {formatSectionHeading(activeSection.orderIndex, activeSection.title)}
                          </p>
                          <p className="mt-0.5">
                            {isRecordingQuestionTurn
                              ? 'Đang thu âm câu trả lời — vui lòng bấm "Dừng & Bóc băng" trước khi chuyển Vị trí.'
                              : isTurnBusy
                                ? 'Đang xử lý bóc băng hoặc lưu lượt trả lời — vui lòng đợi hoàn tất trước khi chuyển Vị trí.'
                                : unansweredCountInActiveSlot > 0
                                  ? `Còn ${unansweredCountInActiveSlot} lượt câu hỏi chưa lưu trong Vị trí này (chuyển sớm sẽ tính 0đ cho câu trống).`
                                  : activeSection.allowSlotCarryOver
                                    ? 'Đã hoàn thành Vị trí này. Bạn có thể chuyển sớm để cộng dồn giây dư sang Vị trí tiếp theo trong cùng Phần.'
                                    : 'Đã hoàn thành Vị trí này. Bạn có thể chuyển ngay sang Vị trí tiếp theo trong Phần.'}
                          </p>
                        </div>
                        <button
                          type="button"
                          disabled={
                            completingSlot ||
                            completingSection ||
                            busy ||
                            isTurnBusy ||
                            isRecordingQuestionTurn
                          }
                          onClick={() => {
                            if (unansweredCountInActiveSlot > 0) {
                              setConfirmEarlySlotNextOpen(true)
                            } else {
                              void completeCurrentSlot('MANUAL_NEXT', false)
                            }
                          }}
                          className={ds.primaryButton}
                        >
                          {completingSlot ? (
                            <LoaderCircle className="size-4 animate-spin" aria-hidden="true" />
                          ) : (
                            <ArrowRight className="size-4" aria-hidden="true" />
                          )}
                          Hoàn thành Vị trí &amp; Sang Vị trí tiếp theo
                        </button>
                      </div>
                    )}

                  {hasSections &&
                    activeSection &&
                    !isActiveSectionLocked &&
                    (!hasStrictSlotTimers ||
                      !activeSlotState ||
                      isLastTimedSlotInSection ||
                      allSlotsInActiveSectionFinished) && (
                      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#9EB7D2] bg-white p-4">
                        <div className="text-xs text-[#1E3A5F]">
                          <p className="font-bold text-[#0F2854]">
                            Đang ở {formatSectionHeading(activeSection.orderIndex, activeSection.title)}
                          </p>
                          <p className="mt-0.5">
                            {isRecordingQuestionTurn
                              ? 'Đang thu âm câu trả lời — vui lòng bấm "Dừng & Bóc băng" trước khi chuyển Phần.'
                              : isTurnBusy
                                ? 'Đang xử lý bóc băng hoặc lưu lượt trả lời — vui lòng đợi hoàn tất trước khi chuyển Phần.'
                                : unansweredCountInActiveSection > 0
                                  ? `Còn ${unansweredCountInActiveSection} lượt câu hỏi (${
                                      unansweredMainCountInActiveSection > 0 &&
                                      unansweredFollowUpCountInActiveSection > 0
                                        ? `${unansweredMainCountInActiveSection} câu chính và ${unansweredFollowUpCountInActiveSection} câu phụ`
                                        : unansweredFollowUpCountInActiveSection > 0
                                          ? `${unansweredFollowUpCountInActiveSection} câu phụ`
                                          : `${unansweredMainCountInActiveSection} câu chính`
                                    }) chưa lưu lên hệ thống trong Phần này (chuyển sớm sẽ tính 0đ cho câu trống).`
                                  : 'Đã lưu đủ câu trong Phần này. Bạn có thể chuyển sang Phần tiếp theo (thời gian Phần là giới hạn cứng, không cộng dồn sang Phần sau).'}
                          </p>
                        </div>
                        <button
                          type="button"
                          disabled={
                            completingSection ||
                            completingSlot ||
                            busy ||
                            isTurnBusy ||
                            isRecordingQuestionTurn
                          }
                          onClick={() => {
                            if (unansweredCountInActiveSection > 0) {
                              setConfirmEarlyNextOpen(true)
                            } else {
                              void completeCurrentSection('MANUAL_NEXT', false)
                            }
                          }}
                          className={ds.primaryButton}
                        >
                          {completingSection ? (
                            <LoaderCircle className="size-4 animate-spin" aria-hidden="true" />
                          ) : (
                            <ArrowRight className="size-4" aria-hidden="true" />
                          )}
                          {isLastSection
                            ? 'Hoàn thành Phần cuối'
                            : 'Hoàn thành Phần & Sang Phần tiếp theo'}
                        </button>
                      </div>
                    )}

                  {hasStrictSlotTimers &&
                    activeSection &&
                    activeSlotState &&
                    isInSlotGraceWindow &&
                    !isActiveSectionLocked &&
                    !sectionSyncFailed &&
                    !slotSyncFailed &&
                    !isSubmitted && (
                      <div
                        role="status"
                        className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#efd092] bg-[#fff8eb] p-4"
                      >
                        <div className="text-xs text-[#855209]">
                          <p className="font-bold">
                            Hết thời gian Vị trí {activeSlotState.slotOrderInSection} — cửa sổ ân
                            hạn 5 giây cuối Vị trí.
                          </p>
                          <p className="mt-0.5">
                            Bạn không thể bắt đầu lượt ghi âm mới, nhưng vẫn có thể bấm dừng ghi âm
                            đang chạy và lưu lượt trả lời cuối cùng trước khi Vị trí tự động khóa.
                          </p>
                        </div>
                      </div>
                    )}

                  {hasStrictSlotTimers &&
                    activeSection &&
                    activeSlotState &&
                    !isSubmitted &&
                    !isActiveSectionLocked &&
                    !sectionSyncFailed &&
                    ((isActiveSlotLocked && !isInSlotGraceWindow) || slotSyncFailed) && (
                      <div
                        role="alert"
                        className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#efd092] bg-[#fff8eb] p-4"
                      >
                        <div className="text-xs text-[#855209]">
                          <p className="font-bold">
                            Vị trí {activeSlotState.slotOrderInSection} đã hết thời gian hoặc đã bị
                            khóa.
                          </p>
                          <p className="mt-0.5">
                            {slotSyncFailed
                              ? 'Kết nối mạng tạm gián đoạn khi tự động chuyển Vị trí. Nhấn nút bên cạnh để đồng bộ lại với máy chủ.'
                              : 'Đang đồng bộ trạng thái Vị trí với máy chủ...'}
                          </p>
                        </div>
                        <button
                          type="button"
                          disabled={completingSlot || completingSection || busy || isTurnBusy}
                          onClick={() => void completeCurrentSlot('SLOT_TIMEOUT', true)}
                          className={ds.primaryButton}
                        >
                          {completingSlot ? (
                            <LoaderCircle className="size-4 animate-spin" aria-hidden="true" />
                          ) : (
                            <RefreshCw className="size-4" aria-hidden="true" />
                          )}
                          Đồng bộ &amp; Chuyển Vị trí
                        </button>
                      </div>
                    )}

                  {hasSections &&
                    activeSection &&
                    isInSectionGraceWindow &&
                    !sectionSyncFailed &&
                    !isSubmitted && (
                      <div
                        role="status"
                        className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#efd092] bg-[#fff8eb] p-4"
                      >
                        <div className="text-xs text-[#855209]">
                          <p className="font-bold">
                            Hết thời gian Phần {activeSection.orderIndex} — cửa sổ ân hạn 5 giây
                            cuối Phần.
                          </p>
                          <p className="mt-0.5">
                            Bạn không thể bắt đầu lượt ghi âm mới, nhưng vẫn có thể bấm dừng ghi âm
                            đang chạy và lưu lượt trả lời cuối cùng trước khi Phần tự động khóa.
                          </p>
                        </div>
                      </div>
                    )}

                  {hasSections &&
                    activeSection &&
                    !isSubmitted &&
                    ((isActiveSectionLocked && !isInSectionGraceWindow) || sectionSyncFailed) && (
                      <div
                        role="alert"
                        className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#efd092] bg-[#fff8eb] p-4"
                      >
                        <div className="text-xs text-[#855209]">
                          <p className="font-bold">
                            Phần {activeSection.orderIndex} đã hết thời gian hoặc đã bị khóa.
                          </p>
                          <p className="mt-0.5">
                            {sectionSyncFailed
                              ? 'Kết nối mạng tạm gián đoạn khi tự động chuyển Phần. Nhấn nút bên cạnh để đồng bộ lại với máy chủ.'
                              : 'Đang đồng bộ trạng thái Phần thi với máy chủ...'}
                          </p>
                        </div>
                        <button
                          type="button"
                          disabled={completingSection || completingSlot || busy || isTurnBusy}
                          onClick={() => void completeCurrentSection('SECTION_TIMEOUT', true)}
                          className={ds.primaryButton}
                        >
                          {completingSection ? (
                            <LoaderCircle className="size-4 animate-spin" aria-hidden="true" />
                          ) : (
                            <RefreshCw className="size-4" aria-hidden="true" />
                          )}
                          Đồng bộ &amp; Chuyển Phần
                        </button>
                      </div>
                    )}
                </>
              )}
            </div>
          )}
        </div>
      </section>

      {sealed && !isDisciplinaryLocked && (
        <p className="flex items-center gap-2 text-xs font-semibold text-[#0f765b]">
          <CheckCircle2 className="size-4" />
          Bản ghi âm đã được tải lên và niêm phong an toàn.
        </p>
      )}

      {isSubmitted && !isDisciplinaryLocked && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#9EB7D2] bg-white p-4">
          <p className="text-xs font-medium text-[#0F2854]">
            Theo dõi trạng thái xử lý bài thi sau khi nộp.
          </p>
          <button
            type="button"
            disabled={busy}
            onClick={() => void refreshSubmission()}
            className="rounded-xl border border-[#7290B0] bg-[#F4FBFD] px-3.5 py-2 text-xs font-bold text-[#1C4D8D] transition enabled:hover:border-[#1C4D8D] enabled:hover:bg-[#4988C4]/16"
          >
            Cập nhật trạng thái
          </button>
        </div>
      )}

      {confirmEarlySlotNextOpen &&
        activeSlotState &&
        activeSection &&
        !isDisciplinaryLocked &&
        !isSubmitted && (
          <ConfirmDialog
            variant="calm"
            tone="warning"
            eyebrow={`PHẦN ${activeSection.orderIndex} · VỊ TRÍ ${activeSlotState.slotOrderInSection}`}
            title="Cảnh báo chuyển Vị trí sớm khi còn câu chưa trả lời"
            message={`Vị trí ${activeSlotState.slotOrderInSection} (Phần ${activeSection.orderIndex}) vẫn còn ${unansweredCountInActiveSlot} lượt câu hỏi chưa lưu. Nếu xác nhận chuyển Vị trí ngay, các câu bỏ trống sẽ bị tính 0 điểm (= 0đ) và bạn KHÔNG thể quay lại Vị trí này.${
              activeSection.allowSlotCarryOver &&
              activeSlotRemainingSeconds &&
              activeSlotRemainingSeconds > 0 &&
              !isLastTimedSlotInSection
                ? ` Thời gian còn dư (${formatRecordingDuration(activeSlotRemainingSeconds)}) sẽ được cộng dồn sang Vị trí tiếp theo trong cùng Phần.`
                : ''
            }`}
            confirmLabel="Xác nhận chuyển Vị trí"
            cancelLabel="Ở lại làm tiếp"
            pending={completingSlot || completingSection || isTurnBusy}
            onConfirm={() => void completeCurrentSlot('MANUAL_NEXT', true)}
            onCancel={() => !completingSlot && setConfirmEarlySlotNextOpen(false)}
          />
        )}

      {confirmEarlyNextOpen && activeSection && !isDisciplinaryLocked && !isSubmitted && (
        <ConfirmDialog
          variant="calm"
          tone="warning"
          eyebrow={`PHẦN ${activeSection.orderIndex}`}
          title="Cảnh báo chuyển Phần sớm khi còn câu chưa trả lời"
          message={`Phần ${activeSection.orderIndex} (${activeSection.title}) vẫn còn ${
            unansweredMainCountInActiveSection > 0 && unansweredFollowUpCountInActiveSection > 0
              ? `${unansweredMainCountInActiveSection} câu hỏi chính và ${unansweredFollowUpCountInActiveSection} câu hỏi phụ`
              : unansweredFollowUpCountInActiveSection > 0
                ? `${unansweredFollowUpCountInActiveSection} câu hỏi phụ`
                : `${unansweredCountInActiveSection} câu hỏi`
          } chưa trả lời. Nếu xác nhận chuyển Phần ngay, các câu bỏ trống sẽ bị tính 0 điểm (= 0đ) và bạn KHÔNG thể quay lại Phần này.`}
          confirmLabel={isLastSection ? 'Xác nhận hoàn thành Phần cuối' : 'Xác nhận chuyển Phần'}
          cancelLabel="Ở lại làm tiếp"
          pending={completingSection || completingSlot || isTurnBusy}
          onConfirm={() => void completeCurrentSection('MANUAL_NEXT', true)}
          onCancel={() => !completingSection && setConfirmEarlyNextOpen(false)}
        />
      )}

      {confirmSubmitOpen && !isDisciplinaryLocked && !isSubmitted && (
        <ConfirmDialog
          variant="calm"
          tone="danger"
          eyebrow="NIÊM PHONG BÀI THI"
          title="Xác nhận nộp bài và niêm phong"
          message={
            hasSections && !allSectionsFinished
              ? `Bạn vẫn còn Phần thi chưa hoàn thành${
                  unansweredCountInActiveSection > 0
                    ? ` và ${unansweredCountInActiveSection} lượt câu hỏi chưa lưu trong Phần hiện tại`
                    : ''
                }. Sau khi nộp bài và niêm phong, toàn bộ bài thi sẽ bị khóa vĩnh viễn và các câu chưa trả lời sẽ tính 0 điểm (= 0đ). Bạn có chắc chắn muốn nộp bài ngay bây giờ không?`
              : 'Sau khi xác nhận nộp bài và niêm phong, bạn sẽ không thể ghi âm lại hay chỉnh sửa bất kỳ câu trả lời nào. Bạn có chắc chắn muốn chốt bài thi ngay bây giờ không?'
          }
          confirmLabel="Xác nhận nộp bài"
          cancelLabel="Quay lại làm bài"
          pending={busy || completingSection || completingSlot || isTurnBusy}
          onConfirm={() => {
            setConfirmSubmitOpen(false)
            void handleSubmit()
          }}
          onCancel={() => !busy && setConfirmSubmitOpen(false)}
        />
      )}

      <TicketCheckInPhotoDialog
        open={checkInPhotoDialogOpen}
        target={
          checkInPhotoDialogOpen && ticket
            ? {
                ticketId: ticket.id,
                studentCode: user?.studentCode ?? null,
                fullName: studentName,
                seatNumber: ticket.seatNumber,
                capturedAtUtc: ticket.checkInPhotoCapturedAtUtc ?? null,
              }
            : null
        }
        onClose={() => setCheckInPhotoDialogOpen(false)}
        fetchPhotoUrl={(id, signal) =>
          kioskExamService.getCheckInPhotoUrl(id, bridge.getKioskHeaders(id), signal)
        }
      />

      <p className="flex items-start gap-2 text-xs leading-relaxed text-[#1E3A5F]">
        <ShieldAlert className="mt-0.5 size-4 shrink-0 text-[#1C4D8D]" />
        Bản thu âm ca thi chính thức được niêm phong bảo mật. Kết quả điểm thi sẽ hiển thị tại mục
        Kết quả sau khi Cán bộ Khảo thí công bố điểm.
      </p>
    </div>
  )
}

export function OfficialExamPage() {
  return <OfficialExamLivePage />
}
