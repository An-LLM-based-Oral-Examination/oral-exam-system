import { useEffectEvent } from 'react'
import { ExamAccess } from '@/components/student/ExamAccess'
import { useClassWritingDrafts } from '@/hooks/useClassWritingDrafts'
import { ExamSubmissionProgress } from '@/components/student/ExamSubmissionProgress'
import { ExamActionDialog } from '@/components/student/ExamActionDialog'
import { readProgress, saveProgress } from '@/utils/examProgress'
import { questionButtonClass } from '@/components/student/questionButtonClass'
import { ExamTitle, ExamQuestionNav, ExamReaderControls } from '@/components/student/ExamNavigation'
import { useWordDrafts, wordRecordingError } from '@/hooks/useWordDrafts'
import { ClozePassage, WordAnswer } from '@/components/common/ClozeWord'
import { advancePart, retryUpload } from '@/services/examParts'
import { ExamWorkspace } from '@/components/student/ExamWorkspace'
import { WritingWordCounter } from '@/components/WritingWordCounter'
import { writingWordLimit } from '@/lib/writingWordLimit'
import { HubConnectionState } from '@microsoft/signalr'
import { EmptyState } from '@/components/common/EmptyState'
import { ConfirmDialog } from '@/design/ConfirmDialog'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useBlocker, useNavigate, useSearchParams } from 'react-router-dom'
import { readDevicePreferences, updateDevicePreferences } from '@/utils/devicePreferences'
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Clock3,
  LoaderCircle,
  LogOut,
  Lock,
  MessageSquarePlus,
  Mic,
  RefreshCw,
  Settings,
  ShieldAlert,
  Volume2,
  VolumeX,
  WifiOff,
  X,
} from 'lucide-react'
import { toast } from '@/components/common/toastStore'
import { QuestionImage } from '@/components/question/QuestionImage'
import { ExamPrompt } from '@/components/question/ExamPrompt'
import { useAudioRecorder } from '@/hooks/useAudioRecorder'
import { MicrophoneRecoveryBanner } from '@/components/audio/MicrophoneRecoveryBanner'
import { AnswerItems } from '@/components/student/AnswerItems'
import { RecordingMicButton } from '@/components/audio/RecordingMicButton'
import {
  getArchetypeMeta,
  inferQuestionArchetype,
  isEnglishCourseCode,
  sanitizeSafeMediaUrl,
} from '@/lib/mf04V4Archetypes'
import { ENGLISH_STT_HINT } from '@/lib/speechCourseLanguage'
import { shouldIgnoreSpaceShortcut } from '@/lib/keyboardShortcuts'
import { isFollowUpCompatibleWithArchetype } from '@/utils/inClassShiftPool'
import { scheduleUi } from '@/lib/scheduleUi'
import {
  classifySegmentError,
  summarizeSegmentOutcomes,
  type SttSegmentOutcome,
} from '@/lib/sttSegments'
import { isLikelySilentOrInvalidTranscript, looksLikeQuestionEcho } from '@/lib/transcriptGuards'
import { cn } from '@/lib/utils'
import { renderTtsFormattedPrompt } from '@/lib/ttsPromptFormat'
import { extractProblemErrorCode, userMessage } from '@/lib/userMessage'
import { ensureFreshAccessToken } from '@/services/api.client'
import { inClassShiftService } from '@/services/inClassShift.service'
import { createInClassShiftHubConnection } from '@/services/signalr.service'
import {
  getTtsVoiceForCourse,
  isSpeechPlaybackCancellation,
  playNaturalSpeech,
  stopSpeechPlayback,
  transcribeSpeech,
  type SpeechTranscriptionResponse,
} from '@/services/speech.service'
import type {
  InClassParticipantHoldState,
  InClassShift,
  InputModality,
  StudentExamQuestion,
} from '@/types/inClassShift.types'
import {
  clearInClassExamDrafts,
  clearInClassExamSession,
  loadActiveInClassShiftId,
  loadInClassExamDrafts,
  loadInClassExamSession,
  markInClassShiftCompleted,
  saveInClassExamDrafts,
  saveInClassExamSession,
} from '@/utils/inClassExamSessionStorage'

interface FollowUpTurnState {
  followUpIndex: number
  parentSubmissionId: string | null
  followUpPrompt: string | null
}

interface PendingAnswer {
  turnKey: string
  questionId: string
  questionItemId?: string | null
  inputModality?: InputModality | null
  transcript: string
  isFollowUp: boolean
  parentSubmissionId: string | null
  followUpIndex: number
}

function getTurnKey(questionId: string, followUpIndex: number) {
  return followUpIndex > 0 ? `${questionId}:fu:${followUpIndex}` : questionId
}

function getItemTurnKey(questionId: string, itemId: string) {
  return `${questionId}:item:${itemId}`
}

function isMultiItemOralQuestion(question?: StudentExamQuestion | null): boolean {
  if (!question || !question.items || question.items.length === 0) return false
  const arch = inferQuestionArchetype({
    archetypeCode: question.archetypeCode,
    questionTypeCode: question.questionTypeCode,
  })
  return arch === 'STIMULUS_MULTI_ORAL' || arch === 'ORAL_CLOZE_READ_ALOUD'
}

function sanitizePrivateAudioPreviewUrl(rawUrl?: string | null): string | null {
  const safe = sanitizeSafeMediaUrl(rawUrl)
  if (!safe) return null
  if (/^https?:\/\//i.test(safe)) {
    try {
      const parsed = new URL(safe)
      const host = parsed.hostname.toLowerCase()
      if (host === 'r2.dev' || host.endsWith('.r2.dev')) {
        let hasSignature = false
        parsed.searchParams.forEach((value, key) => {
          const lower = key.toLowerCase()
          if ((lower === 'x-amz-signature' || lower === 'signature') && value.trim().length > 0) {
            hasSignature = true
          }
        })
        if (!hasSignature) return null
      }
    } catch {
      return null
    }
  }
  return safe
}

function resolveQuestionModality(
  question: StudentExamQuestion,
  clozeModalities: Record<string, InputModality>,
): InputModality | undefined {
  const arch = inferQuestionArchetype({
    archetypeCode: question.archetypeCode,
    questionTypeCode: question.questionTypeCode,
  })
  if (arch === 'TEXT_WRITING') return 'TEXT'
  if (arch === 'ORAL_CLOZE_READ_ALOUD' && question.items?.length) return 'VOICE'
  if (arch === 'ORAL_CLOZE_READ_ALOUD') return clozeModalities[question.questionId] ?? 'TEXT'
  if (arch === 'STIMULUS_MULTI_ORAL') return 'VOICE'
  return undefined
}

function formatClock(totalSeconds: number) {
  const safe = Math.max(0, totalSeconds)
  const minutes = Math.floor(safe / 60)
  const seconds = safe % 60
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`
}

/** Cao theo nội dung: tối thiểu 4 dòng (~112px), tự giãn tối đa 9 dòng; vượt thì scroll (đồng bộ MF-02). */
function fitTranscriptTextarea(el: HTMLTextAreaElement | null) {
  if (!el) return
  el.style.height = 'auto'
  const styles = window.getComputedStyle(el)
  const lineHeight = Number.parseFloat(styles.lineHeight) || 28
  const paddingY =
    (Number.parseFloat(styles.paddingTop) || 0) + (Number.parseFloat(styles.paddingBottom) || 0)
  const minHeight = Math.max(112, lineHeight * 4 + paddingY)
  const maxHeight = lineHeight * 9 + paddingY
  const contentHeight = el.scrollHeight
  el.style.height = `${Math.min(Math.max(contentHeight, minHeight), maxHeight)}px`
  el.style.overflowY = contentHeight > maxHeight + 1 ? 'auto' : 'hidden'
}

const VOCABULARY_HINT_MAX_LENGTH = 160

/** Gợi ý từ vựng cho Server STT: chỉ gửi mã môn + tên môn (tối đa 160 ký tự), tuyệt đối không gửi nội dung đề bài. */
function buildInClassVocabularyHint(courseCode?: string | null, courseName?: string | null) {
  const parts = [courseCode?.trim(), courseName?.trim()].filter((part): part is string =>
    Boolean(part),
  )
  return parts.join(' - ').slice(0, VOCABULARY_HINT_MAX_LENGTH).trim()
}

/** `GET /student/in-class-shifts/{id}` có thể chưa trả `courseName`; giữ tên môn đã biết từ danh sách ca. */
function keepKnownCourseName(latest: InClassShift, previous: InClassShift | null): InClassShift {
  if (latest.courseName?.trim() || !previous?.courseName?.trim()) return latest
  return { ...latest, courseName: previous.courseName }
}

function getMonotonicNowMs() {
  if (typeof performance !== 'undefined' && typeof performance.now === 'function') {
    return performance.now()
  }
  return Date.now()
}

function resolveBootRemainingSeconds(
  boot: ReturnType<typeof loadInClassExamSession>,
  fallbackEndsAt: number,
) {
  const fromShift = boot?.shift?.myRemainingSeconds
  if (typeof fromShift === 'number' && Number.isFinite(fromShift) && fromShift >= 0) {
    return Math.floor(fromShift)
  }
  const durationSeconds = Math.max(60, (boot?.shift?.examDurationMinutes || 20) * 60)
  const wallRemaining = Math.floor((fallbackEndsAt - Date.now()) / 1000)
  if (!Number.isFinite(wallRemaining) || wallRemaining < 0 || wallRemaining > durationSeconds + 60) {
    return durationSeconds
  }
  return wallRemaining
}

function getErrorMessage(error: unknown) {
  return userMessage(error, 'Không thể xử lý ca thi trên lớp.')
}

function getErrorStatus(error: unknown): number | undefined {
  if (typeof error !== 'object' || error === null) return undefined
  const candidate = error as { status?: unknown; response?: { status?: unknown } }
  if (typeof candidate.status === 'number') return candidate.status
  if (typeof candidate.response?.status === 'number') return candidate.response.status
  return undefined
}

function isDuplicateSubmissionError(error: unknown): boolean {
  const status = getErrorStatus(error)
  const message = getErrorMessage(error)
  const rawCode =
    typeof error === 'object' && error !== null
      ? String(
          (error as { errorCode?: unknown; code?: unknown }).errorCode ??
            (error as { code?: unknown }).code ??
            '',
        )
      : ''
  const combined = `${rawCode} ${message}`
  if (status === 409) {
    if (/(đã đóng|hết giờ|closed|ended|finalized)/i.test(combined)) {
      return false
    }
    return true
  }
  return /duplicate_submission|duplicat|trùng lặp/i.test(combined)
}

function getRecorderErrorMessage(error: unknown) {
  if (error instanceof DOMException) {
    if (error.name === 'NotAllowedError' || error.name === 'PermissionDeniedError') {
      return 'Trình duyệt chưa được cấp quyền micro. Vui lòng cấp quyền micro cho trình duyệt rồi bấm Ghi âm để trả lời.'
    }
    if (error.name === 'NotFoundError') {
      return 'Không tìm thấy micro trên thiết bị. Vui lòng kiểm tra kết nối micro rồi bấm Ghi âm lại để trả lời.'
    }
  }
  return getErrorMessage(error)
}

function isParticipationCompleted(status?: string | null) {
  const normalized = (status ?? '').trim().toUpperCase()
  return (
    normalized === 'SUBMITTED' ||
    normalized === 'GRADING' ||
    normalized === 'AI_GRADED' ||
    normalized === 'GRADED' ||
    normalized === 'AUDITED' ||
    normalized === 'FINALIZED' ||
    normalized === 'COMPLETED'
  )
}

function readCurrentSessionUserId(): string | null {
  if (typeof sessionStorage === 'undefined') return null
  try {
    const rawProfile = sessionStorage.getItem('user_profile')
    if (!rawProfile) return null
    const parsed: unknown = JSON.parse(rawProfile)
    if (typeof parsed !== 'object' || parsed === null) return null
    const idValue = (parsed as { id?: unknown }).id
    return typeof idValue === 'string' && idValue.trim() ? idValue.trim() : null
  } catch {
    return null
  }
}

function parseParticipantHoldPayload(
  raw: unknown,
  expectedShiftId: string,
): InClassParticipantHoldState | null {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null
  const record = raw as Record<string, unknown>
  const shiftIdRaw =
    typeof record.shiftId === 'string'
      ? record.shiftId.trim()
      : typeof record.ShiftId === 'string'
        ? record.ShiftId.trim()
        : ''
  if (shiftIdRaw && shiftIdRaw !== expectedShiftId) return null
  const studentIdRaw =
    typeof record.studentId === 'string'
      ? record.studentId.trim()
      : typeof record.StudentId === 'string'
        ? record.StudentId.trim()
        : ''
  const isOnHold =
    typeof record.isOnHold === 'boolean'
      ? record.isOnHold
      : typeof record.IsOnHold === 'boolean'
        ? record.IsOnHold
        : null
  if (isOnHold === null) return null
  const reasonValue =
    record.reason ?? record.Reason ?? record.holdReason ?? record.HoldReason ?? null
  const reason =
    typeof reasonValue === 'string' && reasonValue.trim() ? reasonValue.trim() : null
  return {
    shiftId: shiftIdRaw || expectedShiftId,
    studentId: studentIdRaw,
    isOnHold,
    reason,
  }
}

function extractParticipantHoldError(error: unknown): {
  isHoldError: boolean
  reason: string | null
} {
  const status = getErrorStatus(error)
  const extractedCode = (extractProblemErrorCode(error) ?? '').trim().toUpperCase()
  const message = getErrorMessage(error)
  let rawCombined = `${extractedCode} ${message}`
  if (typeof error === 'object' && error !== null) {
    const candidate = error as {
      errorCode?: unknown
      ErrorCode?: unknown
      code?: unknown
      Code?: unknown
      detail?: unknown
      Detail?: unknown
      title?: unknown
      Title?: unknown
    }
    rawCombined = [
      extractedCode,
      candidate.errorCode,
      candidate.ErrorCode,
      candidate.code,
      candidate.Code,
      candidate.title,
      candidate.Title,
      candidate.detail,
      candidate.Detail,
      message,
    ]
      .filter((part): part is string => typeof part === 'string' && part.trim().length > 0)
      .join(' ')
  }
  const hasHoldCode = /PARTICIPANT_ON_HOLD/i.test(rawCombined)
  const hasHoldPhrase = status === 403 && /tạm khóa/i.test(rawCombined)
  if (extractedCode === 'PARTICIPANT_ON_HOLD' || hasHoldCode || hasHoldPhrase) {
    const cleanReason =
      message && !/Không thể xử lý ca thi trên lớp/i.test(message) ? message : null
    return { isHoldError: true, reason: cleanReason }
  }
  return { isHoldError: false, reason: null }
}

const STOP_RECORDING_TIMEOUT_MS = 5_000
const FOCUS_STATE_STORAGE_PREFIX = 'oes_in_class_focus_state:'

function loadPersistedFocusState(shiftId: string): { count: number; warned: boolean } {
  if (!shiftId || typeof sessionStorage === 'undefined') {
    return { count: 0, warned: false }
  }
  try {
    const raw = sessionStorage.getItem(`${FOCUS_STATE_STORAGE_PREFIX}${shiftId}`)
    if (!raw) return { count: 0, warned: false }
    const parsed: unknown = JSON.parse(raw)
    if (typeof parsed !== 'object' || parsed === null) return { count: 0, warned: false }
    const rawCount = (parsed as { count?: unknown }).count
    const count =
      typeof rawCount === 'number' && Number.isFinite(rawCount) && rawCount > 0
        ? Math.min(999, Math.floor(rawCount))
        : 0
    const warned = (parsed as { warned?: unknown }).warned === true
    return { count, warned }
  } catch {
    return { count: 0, warned: false }
  }
}

function savePersistedFocusState(shiftId: string, count: number, warned: boolean) {
  if (!shiftId || typeof sessionStorage === 'undefined') return
  try {
    sessionStorage.setItem(
      `${FOCUS_STATE_STORAGE_PREFIX}${shiftId}`,
      JSON.stringify({
        count: Math.max(0, Math.min(999, Math.floor(count))),
        warned,
      }),
    )
  } catch {
    // Bỏ qua nếu trình duyệt chặn ghi sessionStorage
  }
}

function clearPersistedFocusState(shiftId: string) {
  if (!shiftId || typeof sessionStorage === 'undefined') return
  try {
    sessionStorage.removeItem(`${FOCUS_STATE_STORAGE_PREFIX}${shiftId}`)
  } catch {
    // Bỏ qua nếu trình duyệt chặn xóa sessionStorage
  }
}

export function InClassExamSessionPage() {
  const [params] = useSearchParams()
  const id = params.get('shiftId')?.trim() || loadInClassExamSession()?.shift.id || loadActiveInClassShiftId() || ''
  return <ExamAccess key={id} name={'class:' + id}><SessionContent /></ExamAccess>
}

function SessionContent() {
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const boot = loadInClassExamSession()
  const targetShiftId =
    searchParams.get('shiftId')?.trim() || boot?.shift.id || loadActiveInClassShiftId() || ''
  const matchingBoot = boot && (!targetShiftId || boot.shift.id === targetShiftId) ? boot : null
  const draftBoot = targetShiftId ? loadInClassExamDrafts(targetShiftId) : null

  const [shift, setShift] = useState<InClassShift | null>(matchingBoot?.shift ?? null)
  const [questions, setQuestions] = useState<StudentExamQuestion[]>(matchingBoot?.questions ?? [])
  const [startedAt, setStartedAt] = useState(() => matchingBoot?.startedAt ?? Date.now())
  const [examEndsAt, setExamEndsAt] = useState(() => matchingBoot?.examEndsAt ?? Date.now() + 20 * 60_000)
  const [hydrating, setHydrating] = useState(
    () => Boolean(targetShiftId) && (!matchingBoot || matchingBoot.questions.length === 0),
  )
  const [isOffline, setIsOffline] = useState(
    () => typeof navigator !== 'undefined' && navigator.onLine === false,
  )
  const [questionIndex, setQuestionIndex] = useState(() => {
    if (!draftBoot) return 0
    if (matchingBoot && matchingBoot.questions.length > 0) {
      return Math.max(0, Math.min(matchingBoot.questions.length - 1, draftBoot.questionIndex))
    }
    return Math.max(0, draftBoot.questionIndex)
  })
  const [drafts, setDrafts] = useState<Record<string, string>>(() =>
    // A reload drops unsent in-memory recordings. Never submit their display labels as answers.
    Object.fromEntries(Object.entries(draftBoot?.drafts ?? {}).filter(([key, text]) =>
      draftBoot?.submittedKeys?.[key] || !/^Đã ghi âm ô \d+$/.test(text),
    )),
  )
  const [sendingExam, setSendingExam] = useState(false)
  const [leaving, setLeaving] = useState(false)
  const [confirmSubmit, setConfirmSubmit] = useState(false)
  const [submitted, setSubmitted] = useState<Record<string, boolean>>(
    () => draftBoot?.submittedKeys ?? {},
  )
  const [followUpTurns, setFollowUpTurns] = useState<Record<string, FollowUpTurnState>>({})
  const positionKey = 'class:' + targetShiftId + ':' + (readCurrentSessionUserId() ?? 'anonymous')
  const [selectedItemIdByQuestion, setSelectedItemIdByQuestion] = useState<Record<string, string>>(
    () => draftBoot ? readProgress(positionKey, {}) : {},
  )
  const [skipTarget, setSkipTarget] = useState<number | null>(null)
  const [clozeModalityByQuestion, setClozeModalityByQuestion] = useState<Record<string, InputModality>>({})
  const [busy, setBusy] = useState(false)
  const [isReadingQuestion, setIsReadingQuestion] = useState(false)
  const [autoRead, setAutoRead] = useState(() => readDevicePreferences().autoReadQuestions)
  const [readerScale, setReaderScale] = useState(100)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [reRecording, setReRecording] = useState(false)
  const [recordingSeconds, setRecordingSeconds] = useState(0)
  const initialRemainingSeconds = resolveBootRemainingSeconds(matchingBoot, examEndsAt)
  const clockAnchorRef = useRef<{ remainingSeconds: number; perfMs: number }>({
    remainingSeconds: initialRemainingSeconds,
    perfMs: getMonotonicNowMs(),
  })
  const [secondsLeft, setSecondsLeft] = useState(() => initialRemainingSeconds)
  const [answerError, setAnswerError] = useState('')
  const [segmentWarning, setSegmentWarning] = useState('')
  const [remoteCloseWarning, setRemoteCloseWarning] = useState<{
    title: string
    message: string
    failedQuestions: string[]
  } | null>(null)
  const [pendingFollowUpByQuestion, setPendingFollowUpByQuestion] = useState<
    Record<string, { submissionId: string; followUpIndex: number; retryable: boolean }>
  >({})
  const pendingFollowUpRef = useRef(pendingFollowUpByQuestion)
  const [isRetryingFollowUp, setIsRetryingFollowUp] = useState(false)
  const [isTranscribing, setIsTranscribing] = useState(false)
  const [isStartingRecording, setIsStartingRecording] = useState(false)
  const [holdState, setHoldState] = useState<{ isOnHold: boolean; reason: string | null }>({
    isOnHold: false,
    reason: null,
  })
  const holdStateRef = useRef(holdState)
  const [isCheckingHoldStatus, setIsCheckingHoldStatus] = useState(false)
  const [focusLossCount, setFocusLossCount] = useState(
    () => loadPersistedFocusState(targetShiftId).count,
  )
  const [focusWarningVisible, setFocusWarningVisible] = useState(() => {
    const persisted = loadPersistedFocusState(targetShiftId)
    return persisted.warned || persisted.count >= 3
  })
  const focusLossCountRef = useRef(0)
  const isCurrentlyAwayRef = useRef(false)
  const awayStartedAtMsRef = useRef<number | null>(null)
  const awayLongTimerRef = useRef<number | null>(null)
  const reportedCurrentEpisodeRef = useRef(false)
  const segmentPromisesRef = useRef<Array<Promise<SttSegmentOutcome>>>([])
  const lastSegmentBlobRef = useRef<Blob | null>(null)
  const vocabularyHintRef = useRef('')
  const recordingSecondsRef = useRef(0)
  const recordingActionInFlightRef = useRef(false)
  const stopTranscribePromiseRef = useRef<Promise<boolean> | null>(null)
  const recorderStartAttemptRef = useRef(0)
  const recordingGenerationRef = useRef(0)
  const isMountedRef = useRef(true)
  const remoteCloseHandledRef = useRef(false)
  const handleRecorderSegment = useCallback((segmentBlob: Blob) => {
    const segmentGeneration = recordingGenerationRef.current
    lastSegmentBlobRef.current = segmentBlob
    const segmentPromise: Promise<SttSegmentOutcome> = transcribeSpeech(segmentBlob, {
      vocabularyHint: vocabularyHintRef.current,
    })
      .then((result): SttSegmentOutcome => {
        if (recordingGenerationRef.current !== segmentGeneration) {
          return { transcript: null, isSilence: true, failed: false }
        }
        return {
          transcript: result.transcript,
          confidenceScore: result.confidenceScore,
          provider: result.provider,
          usedFallback: result.usedFallback,
          isSilence: false,
          failed: false,
        }
      })
      .catch((error: unknown): SttSegmentOutcome => {
        if (recordingGenerationRef.current !== segmentGeneration) {
          return { transcript: null, isSilence: true, failed: false }
        }
        return classifySegmentError(error)
      })
    if (recordingGenerationRef.current === segmentGeneration) {
      segmentPromisesRef.current.push(segmentPromise)
    }
  }, [])
  const wordClips = useRef<Record<string, Blob>>({})
  const isWordQuestion = useCallback((q: (typeof questions)[number]) => Boolean(q.items?.length && inferQuestionArchetype(q) === 'ORAL_CLOZE_READ_ALOUD'), [])
  const words = useWordDrafts(positionKey, questions.some(isWordQuestion))
  const { clips: restoredClips, remove: removeClip, ready: clipsReady, save: saveClip } = words
  const recorder = useAudioRecorder({ preserveFullTurnAudio: true, segmentDurationMs: questions[questionIndex] && isWordQuestion(questions[questionIndex]) ? 0 : 20_000, onSegment: handleRecorderSegment, monitorInputLevel: true })
  const transcriptAreaRef = useRef<HTMLTextAreaElement | null>(null)
  const settingsRef = useRef<HTMLDivElement | null>(null)
  const endedRef = useRef(false)
  const [ended, setEnded] = useState(false)
  const markEnded = useCallback((value: boolean) => {
    endedRef.current = value
    setEnded(value)
  }, [])
  const shiftRef = useRef(shift)
  const startedAtRef = useRef(startedAt)
  const recorderRef = useRef(recorder)
  const draftsRef = useRef(drafts)
  const submittedRef = useRef(submitted)
  const questionsRef = useRef(questions)
  const questionIndexRef = useRef(questionIndex)
  const followUpTurnsRef = useRef(followUpTurns)
  const selectedItemIdByQuestionRef = useRef(selectedItemIdByQuestion)
  const clozeModalityByQuestionRef = useRef(clozeModalityByQuestion)
  const readingGenerationRef = useRef(0)

  useEffect(() => {
    isMountedRef.current = true
    return () => {
      isMountedRef.current = false
      recorderStartAttemptRef.current += 1
      recordingGenerationRef.current += 1
    }
  }, [])

  const question = questions[questionIndex]
  const [windowSeconds, setWindowSeconds] = useState(0)
  const elapsed = Math.max(0, windowSeconds - secondsLeft)
  const timed = questions[0]?.partOrder != null && windowSeconds > 0
  const activeIndex = timed ? questions.findIndex(q => (q.startSeconds ?? 0) <= elapsed && elapsed < (q.endSeconds ?? 0)) : -1
  const activePart = questions[activeIndex]
  const partLeft = Math.max(0, Math.min(secondsLeft, (activePart?.endSeconds ?? 0) - elapsed))
  const outsidePart = (index: number) => timed && (!activePart || questions[index]?.partOrder !== activePart.partOrder)
  const movingPart = outsidePart(questionIndex)
  const movingRef = useRef(false)
  const [partNotice, setPartNotice] = useState('')
  const [partBusy, setPartBusy] = useState(false)
  const currentArchetype = question
    ? inferQuestionArchetype({
        archetypeCode: question.archetypeCode,
        questionTypeCode: question.questionTypeCode,
      })
    : 'ORAL_STANDARD'
  const isClozeQuestion = currentArchetype === 'ORAL_CLOZE_READ_ALOUD'
  const isWritingQuestion = currentArchetype === 'TEXT_WRITING'
  const isMultiItemOral = isMultiItemOralQuestion(question)
  const subItems = isMultiItemOral ? question?.items ?? [] : []
  const activeSubItemIndex = isMultiItemOral
    ? Math.max(
        0,
        subItems.findIndex(
          (item) => item.id === (question ? selectedItemIdByQuestion[question.questionId] : undefined),
        ),
      )
    : -1
  const activeSubItem = isMultiItemOral && activeSubItemIndex >= 0 ? subItems[activeSubItemIndex] : null
  const activeItemId = activeSubItem?.id ?? null
  const activeModality = question
    ? resolveQuestionModality(question, clozeModalityByQuestion)
    : undefined
  const isTextInputMode = isWritingQuestion || (isClozeQuestion && activeModality === 'TEXT')
  const questionAllowsFollowUp =
    isFollowUpCompatibleWithArchetype(currentArchetype) && !isMultiItemOral

  const currentTurn: FollowUpTurnState = question
    ? followUpTurns[question.questionId] ?? {
        followUpIndex: 0,
        parentSubmissionId: null,
        followUpPrompt: null,
      }
    : { followUpIndex: 0, parentSubmissionId: null, followUpPrompt: null }
  const turnKey = question
    ? activeItemId
      ? getItemTurnKey(question.questionId, activeItemId)
      : getTurnKey(question.questionId, currentTurn.followUpIndex)
    : ''
  const editKey = positionKey + ':edit:' + turnKey
  const [clockMs, setClockMs] = useState(Date.now)
  const editUntil = readProgress<number>(editKey, 0)
  const transcriptLocked = (isClozeQuestion && isMultiItemOral) ||
    question?.examInputMode === 'VoiceOnly' ||
    (question?.transcriptBufferSeconds != null && clockMs >= editUntil)
  const draft = turnKey ? drafts[turnKey] ?? '' : ''
  const isLast = questionIndex >= questions.length - 1 || outsidePart(questionIndex + 1)
  const maxFollowUps =
    shift?.hasFollowUp && questionAllowsFollowUp ? Math.max(0, shift.maxFollowUpQuestions || 0) : 0
  const hasPendingFollowUpTurns = maxFollowUps > 0 && currentTurn.followUpIndex < maxFollowUps
  const activePromptText =
    activeSubItem
      ? activeSubItem.promptText
      : currentTurn.followUpIndex > 0 && currentTurn.followUpPrompt
        ? currentTurn.followUpPrompt
        : question?.content || question?.title || ''
  const isUrgent = secondsLeft <= 60
  const isHeldByLecturer = holdState.isOnHold
  const { states: essayStates, schedule: scheduleEssay, save: saveEssay, prepare: prepareEssays } =
    useClassWritingDrafts(targetShiftId, !isHeldByLecturer && !hydrating && secondsLeft > 0)
  const essayState = essayStates[turnKey]
  const prepareWriting = useCallback(async (order?: number | null) => {
    const keys = questionsRef.current.filter(q => inferQuestionArchetype(q) === 'TEXT_WRITING' &&
      !submittedRef.current[q.questionId] && (q.partOrder == null || q.partOrder === order))
      .map(q => q.questionId)
    if (keys.length) await prepareEssays(keys, draftsRef.current)
  }, [prepareEssays])
  // MF-05 đồng bộ MF-01/02/04: MediaRecorder phân đoạn 20s → POST /api/v1/speech/stt là nguồn STT duy nhất trên mọi trình duyệt.
  const isRecordingNow = recorder.isRecording
  const wordMode = isClozeQuestion && !!activeSubItem
  const cells = subItems.map((sub, i) => {
    const key = getItemTurnKey(question!.questionId, sub.id)
    return { order: sub.orderIndex ?? i + 1, saved: !!submitted[key], draft: !!words.clips[key], failed: !!words.failed[key] }
  })
  function selectWord(order: number) {
    const sub = subItems[cells.findIndex(c => c.order === order)]
    if (!question || !sub) return
    setAnswerError('')
    setSegmentWarning('')
    setReRecording(false)
    setSelectedItemIdByQuestion(old => ({ ...old, [question.questionId]: sub.id }))
  }
  async function sendWord() {
    if (!wordClips.current[turnKey] || submittedRef.current[turnKey]) return
    if (await submitCurrent() !== 'DONE') { words.markFailed(turnKey); return }
    const next = [...cells.slice(activeSubItemIndex + 1), ...cells.slice(0, activeSubItemIndex)].find(c => !c.saved)
    if (next) selectWord(next.order)
  }
  useEffect(() => {
    if (hydrating || !clipsReady) return
    wordClips.current = { ...restoredClips }
    const restored = { ...draftsRef.current }
    let changed = false
    for (const q of questions.filter(isWordQuestion)) {
      for (const sub of q.items ?? []) {
        const key = getItemTurnKey(q.questionId, sub.id)
        if (submitted[key]) {
          if (restoredClips[key]) removeClip(key)
          continue
        }
        if (restoredClips[key] && !restored[key]) {
          restored[key] = 'Đã ghi âm ô ' + sub.orderIndex
          changed = true
        } else if (!restoredClips[key] && restored[key]) {
          delete restored[key]
          changed = true
        }
      }
    }
    if (changed) { draftsRef.current = restored; setDrafts(restored) }
  }, [hydrating, isWordQuestion, questions, submitted, restoredClips, clipsReady, removeClip])
  const isInteractionLocked = !words.ready ||
    movingPart || partBusy || isRecordingNow || isStartingRecording || isTranscribing || busy || isHeldByLecturer
  const hasTranscript = Boolean(
    turnKey && (Boolean((drafts[turnKey] ?? '').trim()) || submitted[turnKey]),
  )
  const showTranscript =
    !isTextInputMode && hasTranscript && !isRecordingNow && !isTranscribing && !reRecording
  const showFirstMic =
    Boolean(question) &&
    !isTextInputMode &&
    !submitted[turnKey] &&
    !reRecording &&
    (isRecordingNow || isTranscribing || !hasTranscript)
  const safeListeningAudioUrl = sanitizePrivateAudioPreviewUrl(question?.audioPreviewUrl)


  const leaveWithMessage = useCallback(
    (message: string, finishedShiftId?: string) => {
      if (finishedShiftId) {
        markInClassShiftCompleted(finishedShiftId)
        clearInClassExamDrafts(finishedShiftId)
        clearPersistedFocusState(finishedShiftId)
      }
      clearInClassExamSession()
      navigate('/in-class-exam', {
        replace: true,
        state: { notice: message, finishedShiftId },
      })
    },
    [navigate],
  )

  useEffect(() => {
    if (!targetShiftId) {
      navigate('/in-class-exam', { replace: true })
    }
  }, [navigate, targetShiftId])

  useEffect(() => {
    if (!shift || hydrating) return
    const tick = () => {
      setClockMs(Date.now())
      const anchor = clockAnchorRef.current
      const elapsedSeconds = Math.max(
        0,
        Math.floor((getMonotonicNowMs() - anchor.perfMs) / 1000),
      )
      setSecondsLeft(Math.max(0, anchor.remainingSeconds - elapsedSeconds))
    }
    tick()
    const timer = window.setInterval(tick, 1000)
    return () => window.clearInterval(timer)
  }, [examEndsAt, hydrating, shift])

  useEffect(() => {
    fitTranscriptTextarea(transcriptAreaRef.current)
  }, [draft, showTranscript, turnKey])

  const stopReadingQuestion = useCallback(() => {
    readingGenerationRef.current += 1
    stopSpeechPlayback()
    setIsReadingQuestion(false)
  }, [])

  const startReadingQuestion = useCallback(
    (text: string) => {
      if (!shift || !text.trim()) return
      const generation = ++readingGenerationRef.current
      setIsReadingQuestion(true)
      void playNaturalSpeech(
        text,
        getTtsVoiceForCourse(shift.courseCode, shift.courseName, text),
        0.96,
      )
        .catch((error: unknown) => {
          const isCancelled =
            typeof isSpeechPlaybackCancellation === 'function'
              ? isSpeechPlaybackCancellation(error)
              : error instanceof Error && error.name === 'AbortError'
          if (generation === readingGenerationRef.current && !isCancelled) {
            toast.warning(
              'Không thể phát giọng đọc câu hỏi lúc này. Bạn vẫn có thể đọc đề trực tiếp trên màn hình.',
            )
          }
        })
        .finally(() => {
          if (generation === readingGenerationRef.current) setIsReadingQuestion(false)
        })
    },
    [shift],
  )

  const collectPendingAnswers = useCallback(() => {
    const pendingDrafts = { ...draftsRef.current }
    draftsRef.current = pendingDrafts

    const pendingMainAnswers: PendingAnswer[] = []
    for (const item of questionsRef.current) {
      if (isMultiItemOralQuestion(item) && item.items) {
        for (const sub of item.items) {
          const itemKey = getItemTurnKey(item.questionId, sub.id)
          const itemText = (pendingDrafts[itemKey] ?? '').trim()
          if (itemText && (!isWordQuestion(item) || wordClips.current[itemKey]) && !submittedRef.current[itemKey]) {
            pendingMainAnswers.push({
              turnKey: itemKey,
              questionId: item.questionId,
              questionItemId: sub.id,
              inputModality: 'VOICE',
              transcript: itemText,
              isFollowUp: false,
              parentSubmissionId: null,
              followUpIndex: 0,
            })
          }
        }
        continue
      }
      if (!submittedRef.current[item.questionId]) {
        const text = (pendingDrafts[item.questionId] ?? '').trim()
        if (text.length > 0) {
          const modality = resolveQuestionModality(item, clozeModalityByQuestionRef.current)
          pendingMainAnswers.push({
            turnKey: item.questionId,
            questionId: item.questionId,
            ...(modality ? { inputModality: modality } : {}),
            transcript: text,
            isFollowUp: false,
            parentSubmissionId: null,
            followUpIndex: 0,
          })
        }
      }
    }

    for (const [questionId, turn] of Object.entries(followUpTurnsRef.current)) {
      if (!turn || turn.followUpIndex <= 0) continue
      for (let idx = 1; idx <= turn.followUpIndex; idx += 1) {
        const turnKey = getTurnKey(questionId, idx)
        const turnTranscript = (pendingDrafts[turnKey] ?? '').trim()
        if (turnTranscript && !submittedRef.current[turnKey]) {
          pendingMainAnswers.push({
            turnKey,
            questionId,
            transcript: turnTranscript,
            isFollowUp: true,
            parentSubmissionId: idx === turn.followUpIndex ? turn.parentSubmissionId : null,
            followUpIndex: idx,
          })
        }
      }
    }

    return pendingMainAnswers
  }, [isWordQuestion])

  const persistDrafts = useCallback(() => {
    if (!shift || endedRef.current) return
    const pendingDrafts = { ...draftsRef.current }
    saveInClassExamDrafts(shift.id, {
      drafts: pendingDrafts,
      submittedKeys: submittedRef.current,
      questionIndex: questionIndexRef.current,
    })
    saveInClassExamSession({
      shift,
      questions: questionsRef.current,
      startedAt,
      examEndsAt,
      joinedAt: matchingBoot?.joinedAt,
    })
  }, [examEndsAt, matchingBoot?.joinedAt, shift, startedAt])

  useEffect(() => {
    if (!shift || hydrating || endedRef.current || !question) return
    saveProgress(positionKey, selectedItemIdByQuestion)
    saveInClassExamDrafts(shift.id, { drafts, submittedKeys: submitted, questionIndex })
  }, [drafts, submitted, questionIndex, selectedItemIdByQuestion, shift, hydrating, positionKey, question])

  const transcribeAudioWithSegments = useCallback(
    async (
      stoppedBlob: Blob,
      vocabularyHint?: string,
    ): Promise<{ speech: SpeechTranscriptionResponse; failedChunkCount: number }> => {
      const segmentGeneration = recordingGenerationRef.current
      const preTranscribedPromises = [...segmentPromisesRef.current]
      const fallbackSegmentBlob = lastSegmentBlobRef.current
      segmentPromisesRef.current = []
      lastSegmentBlobRef.current = null

      // Tôn trọng giá trị null từ getLastTailBlob() khi đã có phân đoạn 20s (bấm Dừng ngay sau mốc cắt):
      // khi đó stopRecording() trả lại phân đoạn cuối đã gửi qua onSegment, nên tuyệt đối không bóc băng lần 2.
      const getLastTailBlob = recorderRef.current.getLastTailBlob
      const tailBlob = getLastTailBlob ? getLastTailBlob() : stoppedBlob
      const uploadBlob = stoppedBlob.size >= 1_024 ? stoppedBlob : (fallbackSegmentBlob ?? stoppedBlob)
      let preFailedCount = 0
      let firstSegmentErrorDetail: string | undefined

      if (preTranscribedPromises.length > 0) {
        const tailPromise: Promise<SttSegmentOutcome> =
          tailBlob && tailBlob.size >= 2_048
            ? transcribeSpeech(tailBlob, { vocabularyHint }).then(
                (result): SttSegmentOutcome => ({
                  transcript: result.transcript,
                  confidenceScore: result.confidenceScore,
                  provider: result.provider,
                  usedFallback: result.usedFallback,
                  isSilence: false,
                  failed: false,
                }),
                classifySegmentError,
              )
            : Promise.resolve({ transcript: null, isSilence: true, failed: false })

        const preResults = await Promise.all(preTranscribedPromises)
        const tailResult = await tailPromise
        if (recordingGenerationRef.current !== segmentGeneration) {
          throw new Error('Đã hủy bản ghi âm.')
        }

        const preSummary = summarizeSegmentOutcomes(preResults)
        preFailedCount = preSummary.failedCount
        const allSummary = summarizeSegmentOutcomes([...preResults, tailResult])
        firstSegmentErrorDetail = allSummary.firstErrorDetail ?? preSummary.firstErrorDetail

        if (allSummary.validOutcomes.length > 0) {
          const joinedTranscript = allSummary.validOutcomes
            .map((item) => (item.transcript ?? '').trim())
            .join(' ')
            .trim()
          const confidences = allSummary.validOutcomes
            .map((item) => item.confidenceScore)
            .filter((score): score is number => typeof score === 'number' && score > 0)
          const avgConfidence =
            confidences.length > 0
              ? confidences.reduce((sum, val) => sum + val, 0) / confidences.length
              : 0.9

          return {
            speech: {
              transcript: joinedTranscript,
              rawText: joinedTranscript,
              provider: allSummary.validOutcomes[0].provider ?? 'CloudflareWhisper',
              usedFallback: allSummary.validOutcomes.some((item) => item.usedFallback),
              confidenceScore: avgConfidence,
            },
            failedChunkCount: allSummary.failedCount,
          }
        }
      }

      if (recordingGenerationRef.current !== segmentGeneration) {
        throw new Error('Đã hủy bản ghi âm.')
      }

      try {
        const singleSpeech = await transcribeSpeech(uploadBlob, { vocabularyHint })
        return { speech: singleSpeech, failedChunkCount: preFailedCount }
      } catch (fallbackError) {
        const fallbackStatus =
          typeof fallbackError === 'object' &&
          fallbackError !== null &&
          'status' in fallbackError &&
          typeof (fallbackError as { status?: unknown }).status === 'number'
            ? (fallbackError as { status: number }).status
            : 500
        if (preFailedCount > 0 && fallbackStatus === 422) {
          throw {
            status: 502,
            detail:
              firstSegmentErrorDetail ||
              'Một số đoạn ghi âm (20 giây) gặp lỗi kết nối khi nhận diện giọng nói. Vui lòng thử ghi âm lại.',
          }
        }
        throw fallbackError
      }
    },
    [],
  )

  const startAnswerRecording = useCallback(async () => {
    if (recordingActionInFlightRef.current) return
    const attemptId = ++recorderStartAttemptRef.current
    const generation = ++recordingGenerationRef.current
    recordingActionInFlightRef.current = true
    setIsStartingRecording(true)
    setAnswerError('')
    setSegmentWarning('')
    recorderRef.current.clearError()
    segmentPromisesRef.current = []
    lastSegmentBlobRef.current = null
    recordingSecondsRef.current = 0
    try {
      await recorderRef.current.startRecording()
      if (!isMountedRef.current || recorderStartAttemptRef.current !== attemptId) {
        recorderRef.current.cancelRecording()
      }
    } catch (recordError) {
      if (recordingGenerationRef.current === generation) {
        segmentPromisesRef.current = []
        lastSegmentBlobRef.current = null
      }
      if (isMountedRef.current && recorderStartAttemptRef.current === attemptId) {
        setAnswerError(getRecorderErrorMessage(recordError))
      }
    } finally {
      recordingActionInFlightRef.current = false
      if (isMountedRef.current) {
        setIsStartingRecording(false)
      }
    }
  }, [])

  const stopAndTranscribeRecording = useCallback(() => {
    if (stopTranscribePromiseRef.current) return stopTranscribePromiseRef.current
    if (recordingActionInFlightRef.current) return Promise.resolve(false)
    const targetShift = shiftRef.current
    const targetQuestion = questionsRef.current[questionIndexRef.current]
    if (!targetShift || !targetQuestion) return Promise.resolve(false)
    const targetMultiItem = isMultiItemOralQuestion(targetQuestion)
    const targetSubItems = targetMultiItem ? targetQuestion.items ?? [] : []
    const targetSubItem = targetMultiItem
      ? targetSubItems.find(
          (item) => item.id === selectedItemIdByQuestionRef.current[targetQuestion.questionId],
        ) ?? targetSubItems[0]
      : null
    const targetTurn = followUpTurnsRef.current[targetQuestion.questionId]
    const targetFollowUpIndex = targetSubItem ? 0 : targetTurn?.followUpIndex ?? 0
    const targetTurnKey = targetSubItem
      ? getItemTurnKey(targetQuestion.questionId, targetSubItem.id)
      : getTurnKey(targetQuestion.questionId, targetFollowUpIndex)
    const targetPrompt = targetSubItem
      ? targetSubItem.promptText
      : targetFollowUpIndex > 0 && targetTurn?.followUpPrompt
        ? targetTurn.followUpPrompt
        : targetQuestion.content || targetQuestion.title || ''
    const recordedSec = Math.max(1, recordingSecondsRef.current)
    const vocabularyHint = vocabularyHintRef.current || undefined

    recordingActionInFlightRef.current = true
    setIsTranscribing(true)
    setAnswerError('')
    setSegmentWarning('')

    const task = (async (): Promise<boolean> => {
      let stopTimerId: number | undefined
      try {
        const stats = recorderRef.current.getCaptureStats?.()
        const tailBlob = await Promise.race([
          recorderRef.current.stopRecording(),
          new Promise<never>((_, reject) => {
            stopTimerId = window.setTimeout(() => {
              recordingGenerationRef.current += 1
              segmentPromisesRef.current = []
              lastSegmentBlobRef.current = null
              recorderRef.current.cancelRecording()
              reject(new Error('Hết thời gian chờ xử lý bản ghi âm.'))
            }, STOP_RECORDING_TIMEOUT_MS)
          }),
        ]).finally(() => {
          if (stopTimerId !== undefined) window.clearTimeout(stopTimerId)
        })
        const isWord = targetSubItem && inferQuestionArchetype({
          archetypeCode: targetQuestion.archetypeCode, questionTypeCode: targetQuestion.questionTypeCode,
        }) === 'ORAL_CLOZE_READ_ALOUD'
        if (isWord) {
          const problem = wordRecordingError(tailBlob, stats)
          if (problem) {
            setAnswerError(problem)
            return false
          }
          wordClips.current[targetTurnKey] = tailBlob
          saveClip(targetTurnKey, tailBlob)
          draftsRef.current = { ...draftsRef.current, [targetTurnKey]: 'Đã ghi âm ô ' + targetSubItem.orderIndex }
          setDrafts(draftsRef.current)
          setReRecording(false)
          return true
        }
        const { speech: sttResult, failedChunkCount } = await transcribeAudioWithSegments(
          tailBlob,
          vocabularyHint,
        )
        const transcript = sttResult.transcript.trim()
        const echoTarget =
          targetSubItem || targetFollowUpIndex > 0
            ? { title: targetQuestion.title, content: targetPrompt }
            : targetQuestion
        if (
          isLikelySilentOrInvalidTranscript(transcript, recordedSec) ||
          (typeof sttResult.confidenceScore === 'number' &&
            sttResult.confidenceScore > 0 &&
            sttResult.confidenceScore < 0.25) ||
          looksLikeQuestionEcho(transcript, echoTarget)
        ) {
          if (isMountedRef.current) {
            setAnswerError(
              'Không nhận diện được giọng nói rõ ràng. Hãy nói gần micro hơn hoặc bấm Ghi âm lại để trả lời.',
            )
            setReRecording(false)
          }
          return false
        }

        const buffer = targetQuestion.transcriptBufferSeconds
        if (buffer != null) {
          saveProgress(positionKey + ':edit:' + targetTurnKey, Date.now() + Math.min(300, Math.max(10, buffer)) * 1000)
        }
        const nextDrafts = { ...draftsRef.current, [targetTurnKey]: transcript }
        draftsRef.current = nextDrafts
        if (isMountedRef.current) {
          setDrafts(nextDrafts)
          setReRecording(false)
          if (failedChunkCount > 0) {
            const chunkWarning = `Có ${failedChunkCount} đoạn ghi âm (20 giây) gặp lỗi kết nối khi nhận diện giọng nói nên nội dung ghi nhận có thể chưa đầy đủ. Phần đã nhận diện vẫn được giữ — vui lòng kiểm tra/chỉnh sửa lại hoặc ghi âm lại.`
            setSegmentWarning(chunkWarning)
          }
        }
        saveInClassExamDrafts(targetShift.id, {
          drafts: nextDrafts,
          submittedKeys: submittedRef.current,
          questionIndex: questionIndexRef.current,
        })
        return true
      } catch (sttError) {
        if (isMountedRef.current) {
          setAnswerError(getErrorMessage(sttError))
          setReRecording(false)
        }
        return false
      } finally {
        recordingActionInFlightRef.current = false
        if (isMountedRef.current) {
          setIsTranscribing(false)
        }
      }
    })()

    stopTranscribePromiseRef.current = task
    const clearTask = () => {
      if (stopTranscribePromiseRef.current === task) stopTranscribePromiseRef.current = null
    }
    void task.then(clearTask, clearTask)
    return task
  }, [positionKey, saveClip, transcribeAudioWithSegments])

  const cancelActiveRecorder = useCallback(() => {
    recorderStartAttemptRef.current += 1
    recordingGenerationRef.current += 1
    if (recorderRef.current.isRecording) {
      recorderRef.current.cancelRecording()
    }
    segmentPromisesRef.current = []
    lastSegmentBlobRef.current = null
    setIsStartingRecording(false)
  }, [])

  const applyParticipantHoldState = useCallback(
    (
      nextIsOnHold: boolean,
      nextReason?: string | null,
      options?: { notifyUnlock?: boolean },
    ) => {
      const wasOnHold = holdStateRef.current.isOnHold
      const normalizedReason = nextIsOnHold ? (nextReason?.trim() || null) : null
      const nextState = { isOnHold: nextIsOnHold, reason: normalizedReason }
      holdStateRef.current = nextState
      setHoldState(nextState)
      if (nextIsOnHold) {
        cancelActiveRecorder()
        stopReadingQuestion()
        setReRecording(false)
        setConfirmSubmit(false)
      } else if (wasOnHold) {
        setAnswerError('')
        if (options?.notifyUnlock) {
          toast.info('Giảng viên đã mở khóa bài làm. Bạn có thể tiếp tục trả lời.')
        }
      }
    },
    [cancelActiveRecorder, stopReadingQuestion],
  )
  const applyParticipantHoldStateRef = useRef(applyParticipantHoldState)

  /** Dừng bản ghi đang chạy (hoặc chờ lượt bóc băng đang bay) trước khi gom bài nộp; lỗi STT không chặn nộp bài. */
  async function stopForAnswer() {
    const ok = await stopAndTranscribeRecording()
    if (ok && wordMode && isMountedRef.current && !endedRef.current) await sendWord()
  }

  const settleActiveRecordingBeforeSubmit = useCallback(async () => {
    if (stopTranscribePromiseRef.current) {
      try {
        await stopTranscribePromiseRef.current
      } catch {
        // Không chặn nộp bài khi bóc băng cuối ca gặp lỗi; bản nháp đã có vẫn được gửi.
      }
      return
    }
    if (recorderRef.current.isRecording) {
      try {
        await stopAndTranscribeRecording()
      } catch {
        // Không chặn nộp bài khi bóc băng cuối ca gặp lỗi; bản nháp đã có vẫn được gửi.
      }
      return
    }
    cancelActiveRecorder()
  }, [cancelActiveRecorder, stopAndTranscribeRecording])

  // At the shift cutoff a late entrant can still be in an earlier part.
  const lastOpenPart = useRef<number | null | undefined>(undefined)
  useEffect(() => {
    if (activePart) lastOpenPart.current = activePart.partOrder
  }, [activePart])

  const submitExamForGrading = useCallback(async () => {
    const activeShift = shiftRef.current
    if (!activeShift) return false
    stopReadingQuestion()
    await settleActiveRecordingBeforeSubmit()
    try {
      await prepareWriting(lastOpenPart.current ?? questionsRef.current.at(-1)?.partOrder)
    } catch (error) {
      setAnswerError(getErrorMessage(error))
      return false
    }
    const answers = collectPendingAnswers().filter(item => {
        const q = questionsRef.current.find(x => x.questionId === item.questionId)
        return q?.partOrder == null || q.partOrder === (lastOpenPart.current ?? questionsRef.current.at(-1)?.partOrder)
      })
    let firstErrorMessage = ''
    for (const item of answers) {
      try {
        await inClassShiftService.submitStudentAnswer(
          activeShift.id,
          item.questionId,
          item.transcript,
          {
            isFollowUp: item.isFollowUp,
            parentSubmissionId: item.parentSubmissionId,
            followUpIndex: item.followUpIndex,
            ...(item.questionItemId ? { questionItemId: item.questionItemId, clozeAudio: wordClips.current[item.turnKey] } : {}),
            ...(item.inputModality ? { inputModality: item.inputModality } : {}),
          },
        )
        submittedRef.current = {
          ...submittedRef.current,
          [item.turnKey]: true,
          ...(!item.isFollowUp && !item.questionItemId ? { [item.questionId]: true } : {}),
        }
        setSubmitted(submittedRef.current)
      } catch (submitError) {
        if (isDuplicateSubmissionError(submitError) && item.inputModality !== 'TEXT') {
          submittedRef.current = {
            ...submittedRef.current,
            [item.turnKey]: true,
            ...(!item.isFollowUp && !item.questionItemId ? { [item.questionId]: true } : {}),
          }
          setSubmitted(submittedRef.current)
          continue
        }
        const holdErr = extractParticipantHoldError(submitError)
        if (holdErr.isHoldError) {
          applyParticipantHoldState(true, holdErr.reason)
        }
        if (!firstErrorMessage) {
          firstErrorMessage = getErrorMessage(submitError)
        }
      }
    }
    if (firstErrorMessage) {
      saveInClassExamDrafts(activeShift.id, {
        drafts: draftsRef.current,
        questionIndex: questionIndexRef.current,
        submittedKeys: submittedRef.current,
      })
      setAnswerError(firstErrorMessage)
      return false
    }
    try {
      setSendingExam(true)
      await inClassShiftService.finishStudentExam(activeShift.id)
      markInClassShiftCompleted(activeShift.id)
      clearInClassExamDrafts(activeShift.id)
      clearPersistedFocusState(activeShift.id)
      clearInClassExamSession()
      return true
    } catch (finishError) {
      setSendingExam(false)
      const finishStatus = getErrorStatus(finishError)
      const finishMessage = getErrorMessage(finishError)
      if (finishStatus === 409 && /(đã nộp|already|hoàn tất|submitted)/i.test(finishMessage)) {
        markInClassShiftCompleted(activeShift.id)
        clearInClassExamDrafts(activeShift.id)
        clearPersistedFocusState(activeShift.id)
        clearInClassExamSession()
        return true
      }
      const holdErr = extractParticipantHoldError(finishError)
      if (holdErr.isHoldError) {
        applyParticipantHoldState(true, holdErr.reason)
      }
      saveInClassExamDrafts(activeShift.id, {
        drafts: draftsRef.current,
        questionIndex: questionIndexRef.current,
        submittedKeys: submittedRef.current,
      })
      setAnswerError(finishMessage)
      return false
    }
  }, [
    applyParticipantHoldState,
    prepareWriting,
    collectPendingAnswers,
    settleActiveRecordingBeforeSubmit,
    stopReadingQuestion,
  ])

  const flushPendingDraftsBestEffort = useCallback(
    async (
      targetShift: InClassShift,
      baseQuestions: StudentExamQuestion[],
      existingServerRows?: Array<{
        questionId: string
        questionItemId?: string | null
        isFollowUp?: boolean
        followUpIndex?: number
        transcript?: string | null
      }>,
      closingPart?: number,
    ): Promise<{ unsubmitted: PendingAnswer[]; lastError: string }> => {
      if (questionsRef.current.length === 0 && baseQuestions.length > 0) {
        questionsRef.current = baseQuestions
      }
      if (existingServerRows && existingServerRows.length > 0) {
        const nextSubmitted = { ...submittedRef.current }
        for (const row of existingServerRows) {
          if (!row.transcript?.trim()) continue
          const key = row.questionItemId
            ? getItemTurnKey(row.questionId, row.questionItemId)
            : getTurnKey(row.questionId, row.isFollowUp ? row.followUpIndex || 1 : 0)
          nextSubmitted[key] = true
          if (!row.isFollowUp && !row.questionItemId) {
            nextSubmitted[row.questionId] = true
          }
        }
        submittedRef.current = nextSubmitted
        setSubmitted(nextSubmitted)
      }

      stopReadingQuestion()
      await settleActiveRecordingBeforeSubmit()

      try {
        await prepareWriting(closingPart ?? lastOpenPart.current ?? baseQuestions.at(-1)?.partOrder)
      } catch (error) {
        return { unsubmitted: [], lastError: getErrorMessage(error) }
      }
      const pending = collectPendingAnswers().filter(item => baseQuestions.some(q =>
        q.questionId === item.questionId && (q.partOrder == null ||
          q.partOrder === (closingPart ?? lastOpenPart.current ?? baseQuestions.at(-1)?.partOrder))))
      const confirmFinish = async () => {
        try {
          await inClassShiftService.finishStudentExam(targetShift.id)
          return ''
        } catch (error) {
          if (getErrorStatus(error) === 409 && /đã nộp|already|hoàn tất|submitted/i.test(getErrorMessage(error))) return ''
          return 'Chưa xác nhận được việc nộp bài. Hãy kiểm tra lại trạng thái ca thi.'
        }
      }
      if (pending.length === 0) {
        if (closingPart == null && !targetShift.isLocked && targetShift.status !== 'FINALIZED') {
          return { unsubmitted: [], lastError: await confirmFinish() }
        }
        return { unsubmitted: [], lastError: '' }
      }

      if (targetShift.isLocked || targetShift.status === 'FINALIZED') {
        return {
          unsubmitted: pending,
          lastError: 'Ca thi đã chốt sổ điểm nên không thể tiếp nhận thêm bài nộp.',
        }
      }

      const unsubmitted: PendingAnswer[] = []
      let lastError = ''
      for (const item of pending) {
        try {
          await retryUpload(() => inClassShiftService.submitStudentAnswer(
            targetShift.id,
            item.questionId,
            item.transcript,
            {
              isFollowUp: item.isFollowUp,
              parentSubmissionId: item.parentSubmissionId,
              followUpIndex: item.followUpIndex,
              ...(item.questionItemId ? { questionItemId: item.questionItemId, clozeAudio: wordClips.current[item.turnKey] } : {}),
              ...(item.inputModality ? { inputModality: item.inputModality } : {}),
            },
          ))
          submittedRef.current = {
            ...submittedRef.current,
            [item.turnKey]: true,
            ...(!item.isFollowUp && !item.questionItemId ? { [item.questionId]: true } : {}),
          }
          setSubmitted(submittedRef.current)
        } catch (submitError) {
          const message = getErrorMessage(submitError)
          if (item.inputModality !== 'TEXT' && /trùng lặp|duplicate/i.test(message)) {
            submittedRef.current = {
              ...submittedRef.current,
              [item.turnKey]: true,
              ...(!item.isFollowUp && !item.questionItemId ? { [item.questionId]: true } : {}),
            }
            setSubmitted(submittedRef.current)
          } else {
            unsubmitted.push(item)
            if (!lastError) lastError = message
          }
        }
      }

      if (closingPart == null && unsubmitted.length === 0) {
        lastError = await confirmFinish()
      }
      return { unsubmitted, lastError }
    },
    [collectPendingAnswers, prepareWriting, settleActiveRecordingBeforeSubmit, stopReadingQuestion],
  )

  useEffect(() => {
    if (!movingPart || movingRef.current || !shift || !secondsLeft || hydrating || busy ||
        isHeldByLecturer || activeIndex < 0 || endedRef.current || isStartingRecording) return
    let cancelled = false
    queueMicrotask(() => {
      if (cancelled || movingRef.current || endedRef.current) return
      movingRef.current = true
      setPartBusy(true)
      setConfirmSubmit(false)
      const advance = async () => {
        try {
          if (question?.partOrder != null && (question.endSeconds ?? 0) <= elapsed) {
            const result = await flushPendingDraftsBestEffort(shift, questions, undefined, question.partOrder)
            if (result.unsubmitted.length || result.lastError) setPartNotice('Có câu trả lời ở phần trước chưa gửi được.')
            else toast.info('Đã chuyển sang phần tiếp theo.')
          }
        } catch {
          setPartNotice('Chưa gửi được bài của phần trước.')
        } finally {
          setQuestionIndex(activeIndex)
          setReRecording(false)
          setPartBusy(false)
          movingRef.current = false
        }
      }
      void advance()
    })
    return () => { cancelled = true }
  }, [movingPart, shift, secondsLeft, hydrating, busy, isHeldByLecturer, activeIndex, isStartingRecording,
    question, elapsed, flushPendingDraftsBestEffort, questions])

  const syncSessionFromServer = useCallback(async () => {
    if (!targetShiftId || endedRef.current) return
    try {
      const [fetchedShift, resumeRes, mySubmissions] = await Promise.all([
        inClassShiftService.getStudentShift(targetShiftId),
        inClassShiftService.resumeStudentShift(targetShiftId),
        inClassShiftService.listStudentResults(targetShiftId).catch(() => []),
      ])
      if (endedRef.current) return
      setIsOffline(false)
      const latestShift = keepKnownCourseName(fetchedShift, shiftRef.current)

      if (
        resumeRes.timedOut ||
        isParticipationCompleted(resumeRes.status) ||
        latestShift.status === 'CLOSED' ||
        latestShift.status === 'FINALIZED'
      ) {
        if (remoteCloseHandledRef.current || endedRef.current) return
        remoteCloseHandledRef.current = true
        markEnded(true)

        const resolvedQuestions =
          resumeRes.questions.length > 0 ? resumeRes.questions : questionsRef.current
        shiftRef.current = latestShift
        questionsRef.current = resolvedQuestions
        setShift(latestShift)
        if (resolvedQuestions.length > 0) {
          setQuestions(resolvedQuestions)
        }

        const normalMessage = resumeRes.timedOut
          ? 'Đã hết thời gian làm bài. Bài làm đã được nộp tự động để AI chấm.'
          : 'Phiên làm bài đã kết thúc và bài nộp đã được ghi nhận trên hệ thống.'

        const { unsubmitted, lastError } = await flushPendingDraftsBestEffort(
          latestShift,
          resolvedQuestions,
          mySubmissions,
        )
        if (unsubmitted.length === 0) {
          leaveWithMessage(lastError || normalMessage, lastError ? undefined : targetShiftId)
          return
        }

        saveInClassExamDrafts(targetShiftId, {
          drafts: draftsRef.current,
          submittedKeys: submittedRef.current,
          questionIndex: questionIndexRef.current,
        })
        const failedQuestions = unsubmitted.map((item) => {
          const idx = resolvedQuestions.findIndex((q) => q.questionId === item.questionId)
          const label = idx >= 0 ? `Câu ${idx + 1}` : 'Câu hỏi'
          return item.isFollowUp ? `${label} (câu phụ #${item.followUpIndex})` : label
        })
        setRemoteCloseWarning({
          title:
            latestShift.isLocked || latestShift.status === 'FINALIZED'
              ? 'Ca thi đã chốt sổ điểm'
              : 'Ca thi đã đóng',
          message:
            lastError ||
            'Một số câu trả lời chưa kịp gửi lên máy chủ. Bản nháp vẫn được giữ an toàn trên trình duyệt này.',
          failedQuestions,
        })
        return
      }

      const joinedMs = Date.parse(resumeRes.joinedAt)
      const endsMs = Date.parse(resumeRes.examEndsAt)
      const hasServerRemaining =
        typeof resumeRes.remainingSeconds === 'number' &&
        Number.isFinite(resumeRes.remainingSeconds) &&
        resumeRes.remainingSeconds >= 0
      const resolvedRemainingSeconds = hasServerRemaining
        ? Math.floor(resumeRes.remainingSeconds)
        : Number.isFinite(endsMs)
          ? Math.max(0, Math.floor((endsMs - Date.now()) / 1000))
          : Math.max(60, (latestShift.examDurationMinutes || 20) * 60)
      const resolvedEndsAt = hasServerRemaining
        ? Date.now() + resolvedRemainingSeconds * 1000
        : Number.isFinite(endsMs)
          ? endsMs
          : Date.now() + resolvedRemainingSeconds * 1000
      const partStart = resumeRes.partClockStart ? Date.parse(resumeRes.partClockStart) : joinedMs
      setWindowSeconds(Number.isFinite(endsMs) && Number.isFinite(partStart)
        ? Math.ceil((endsMs - partStart) / 1000)
        : (latestShift.examDurationMinutes || 20) * 60)
      const resolvedStartedAt = Number.isFinite(joinedMs) ? joinedMs : startedAtRef.current

      const nextSubmitted: Record<string, boolean> = { ...submittedRef.current }
      const serverTranscripts: Record<string, string> = { ...resumeRes.writingDrafts }
      const restoredModalities: Record<string, InputModality> = {}
      const latestRowByQuestion = new Map<
        string,
        (typeof mySubmissions)[number] & { turnIndex: number }
      >()
      const submittedTurnSet = new Map<string, Set<number>>()

      for (const row of mySubmissions) {
        const turnIndex = row.isFollowUp ? row.followUpIndex || 1 : 0
        const key = row.questionItemId
          ? getItemTurnKey(row.questionId, row.questionItemId)
          : getTurnKey(row.questionId, turnIndex)
        if (row.transcript?.trim()) {
          nextSubmitted[key] = true
          if (!row.isFollowUp && !row.questionItemId) {
            nextSubmitted[row.questionId] = true
          }
          serverTranscripts[key] = row.transcript
        }
        if (row.inputModality && !row.questionItemId && !row.isFollowUp) {
          restoredModalities[row.questionId] = row.inputModality
        }
        if (row.questionItemId) continue
        const turns = submittedTurnSet.get(row.questionId) ?? new Set<number>()
        turns.add(turnIndex)
        submittedTurnSet.set(row.questionId, turns)

        const prev = latestRowByQuestion.get(row.questionId)
        if (
          !prev ||
          turnIndex > prev.turnIndex ||
          (turnIndex === prev.turnIndex && Boolean(row.nextFollowUpPrompt?.trim()))
        ) {
          latestRowByQuestion.set(row.questionId, { ...row, turnIndex })
        }
      }

      const maxFollowUpsForShift = latestShift.hasFollowUp
        ? Math.max(0, latestShift.maxFollowUpQuestions || 0)
        : 0
      const reconstructedFollowUps: Record<string, FollowUpTurnState> = {}
      const reconstructedPendingFollowUps: Record<
        string,
        { submissionId: string; followUpIndex: number; retryable: boolean }
      > = {}
      for (const [qId, latest] of latestRowByQuestion.entries()) {
        const turns = submittedTurnSet.get(qId)
        const pendingPrompt = latest.nextFollowUpPrompt?.trim()
        const nextIndex = latest.turnIndex + 1
        const latestStatus = (latest.status ?? '').trim().toUpperCase()
        if (
          pendingPrompt &&
          maxFollowUpsForShift > 0 &&
          nextIndex <= maxFollowUpsForShift &&
          !turns?.has(nextIndex)
        ) {
          reconstructedFollowUps[qId] = {
            followUpIndex: nextIndex,
            parentSubmissionId: latest.submissionId,
            followUpPrompt: pendingPrompt,
          }
        } else {
          if (latest.turnIndex > 0) {
            reconstructedFollowUps[qId] = {
              followUpIndex: latest.turnIndex,
              parentSubmissionId: latest.parentSubmissionId ?? null,
              followUpPrompt: latest.followUpPrompt ?? null,
            }
          }
          if (
            maxFollowUpsForShift > 0 &&
            nextIndex <= maxFollowUpsForShift &&
            !turns?.has(nextIndex) &&
            latest.submissionId &&
            (latestStatus === 'SUBMITTED' ||
              latestStatus === 'GRADING' ||
              latestStatus === 'PENDING' ||
              latestStatus === '')
          ) {
            reconstructedPendingFollowUps[qId] = {
              submissionId: latest.submissionId,
              followUpIndex: nextIndex,
              retryable: true,
            }
          }
        }
      }

      shiftRef.current = latestShift
      startedAtRef.current = resolvedStartedAt
      setShift(latestShift)
      if (resumeRes.questions.length > 0) {
        setQuestions(resumeRes.questions)
        setQuestionIndex((current) =>
          Math.max(0, Math.min(resumeRes.questions.length - 1, current)),
        )
      }
      setStartedAt(resolvedStartedAt)
      clockAnchorRef.current = {
        remainingSeconds: resolvedRemainingSeconds,
        perfMs: getMonotonicNowMs(),
      }
      setExamEndsAt(resolvedEndsAt)
      setSecondsLeft(resolvedRemainingSeconds)
      setSubmitted(nextSubmitted)
      if (Object.keys(restoredModalities).length > 0) {
        setClozeModalityByQuestion((current) => ({ ...restoredModalities, ...current }))
      }
      if (Object.keys(reconstructedFollowUps).length > 0) {
        setFollowUpTurns((current) => {
          const merged = { ...current }
          for (const [qId, restored] of Object.entries(reconstructedFollowUps)) {
            const existing = merged[qId]
            if (!existing || restored.followUpIndex >= existing.followUpIndex) {
              merged[qId] = restored
            }
          }
          return merged
        })
      }
      setPendingFollowUpByQuestion((current) => {
        const next = { ...current }
        for (const qId of Object.keys(reconstructedFollowUps)) {
          if (reconstructedFollowUps[qId].followUpPrompt) {
            delete next[qId]
          }
        }
        for (const [qId, pending] of Object.entries(reconstructedPendingFollowUps)) {
          if (!next[qId]) {
            next[qId] = pending
          }
        }
        pendingFollowUpRef.current = next
        return next
      })
      setDrafts((current) => {
        const merged = { ...serverTranscripts }
        for (const [k, v] of Object.entries(current)) {
          if (!nextSubmitted[k] && (v.trim() || !(k in merged) || k in (resumeRes.writingDrafts ?? {}))) {
            merged[k] = v
          }
        }
        return merged
      })

      const serverIsOnHold = Boolean(resumeRes.isOnHold)
      applyParticipantHoldState(serverIsOnHold, resumeRes.holdReason ?? null, {
        notifyUnlock: holdStateRef.current.isOnHold && !serverIsOnHold,
      })

      const effectiveQuestions =
        resumeRes.questions.length > 0 ? resumeRes.questions : questionsRef.current
      saveInClassExamSession({
        shift: latestShift,
        questions: effectiveQuestions,
        startedAt: resolvedStartedAt,
        examEndsAt: resolvedEndsAt,
        joinedAt: resumeRes.joinedAt,
      })
      saveInClassExamDrafts(targetShiftId, {
        drafts: { ...serverTranscripts, ...draftsRef.current },
        submittedKeys: nextSubmitted,
        questionIndex: questionIndexRef.current,
      })
    } catch (syncErr) {
      const offlineNow = typeof navigator !== 'undefined' && navigator.onLine === false
      if (offlineNow) {
        setIsOffline(true)
        return
      }
      if (!shiftRef.current || questionsRef.current.length === 0) {
        leaveWithMessage(getErrorMessage(syncErr))
      }
    } finally {
      setHydrating(false)
    }
  }, [
    markEnded,
    applyParticipantHoldState,
    flushPendingDraftsBestEffort,
    leaveWithMessage,
    targetShiftId,
  ])

  const refreshHoldStatusFromServer = useCallback(async () => {
    const activeShift = shiftRef.current
    if (!activeShift || isCheckingHoldStatus || endedRef.current) return
    setIsCheckingHoldStatus(true)
    try {
      const latestResume = await inClassShiftService.resumeStudentShift(
        activeShift.id,
        activeShift.examDurationMinutes ?? 20,
      )
      if (endedRef.current) return
      if (latestResume.timedOut || isParticipationCompleted(latestResume.status)) {
        await syncSessionFromServer()
        return
      }
      const stillHeld = Boolean(latestResume.isOnHold)
      applyParticipantHoldState(stillHeld, latestResume.holdReason ?? null, {
        notifyUnlock: true,
      })
      if (stillHeld) {
        toast.info('Bài làm vẫn đang ở trạng thái tạm khóa. Vui lòng chờ Giảng viên mở khóa.')
      }
    } catch (checkError) {
      toast.error(getErrorMessage(checkError))
    } finally {
      if (isMountedRef.current) {
        setIsCheckingHoldStatus(false)
      }
    }
  }, [applyParticipantHoldState, isCheckingHoldStatus, syncSessionFromServer])

  useEffect(() => {
    if (!targetShiftId) return
    const cancelSync = scheduleUi(() => {
      void syncSessionFromServer()
    })
    const handleOnline = () => {
      setIsOffline(false)
      void syncSessionFromServer()
    }
    const handleOffline = () => {
      setIsOffline(true)
    }
    window.addEventListener('online', handleOnline)
    window.addEventListener('offline', handleOffline)
    return () => {
      cancelSync()
      window.removeEventListener('online', handleOnline)
      window.removeEventListener('offline', handleOffline)
    }
  }, [syncSessionFromServer, targetShiftId])

  const endExam = useCallback(
    (message: string) => {
      if (!shift || endedRef.current) return
      markEnded(true)
      setBusy(true)
      void (async () => {
        const finishedOk = await submitExamForGrading()
        if (finishedOk) {
          leaveWithMessage(message, shift.id)
          return
        }
        markEnded(false)
        toast.error('Không nộp được bài lên máy chủ. Hãy thử nộp lại.')
        setBusy(false)
      })()
    },
    [markEnded, leaveWithMessage, shift, submitExamForGrading],
  )
  const endExamRef = useRef(endExam)
  const submitExamForGradingRef = useRef(submitExamForGrading)
  const persistDraftsRef = useRef(persistDrafts)

  useEffect(() => {
    shiftRef.current = shift
    startedAtRef.current = startedAt
    recorderRef.current = recorder
    draftsRef.current = drafts
    submittedRef.current = submitted
    questionsRef.current = questions
    questionIndexRef.current = questionIndex
    followUpTurnsRef.current = followUpTurns
    selectedItemIdByQuestionRef.current = selectedItemIdByQuestion
    clozeModalityByQuestionRef.current = clozeModalityByQuestion
    holdStateRef.current = holdState
    applyParticipantHoldStateRef.current = applyParticipantHoldState
    endExamRef.current = endExam
    submitExamForGradingRef.current = submitExamForGrading
    persistDraftsRef.current = persistDrafts
    vocabularyHintRef.current =
      shift?.englishStt ||
      shift?.questionPoolMode === 'QUESTION_TYPES' ||
      isEnglishCourseCode(shift?.courseCode)
        ? ENGLISH_STT_HINT
        : buildInClassVocabularyHint(shift?.courseCode, shift?.courseName)
  })

  const shiftId = shift?.id

  const reportSecurityEventBestEffort = useCallback(
    (
      activeShiftId: string,
      payload: {
        eventType: 'FOCUS_LOSS' | 'TAB_SWITCH'
        focusLossCount: number
        awayDurationSeconds: number
      },
    ) => {
      if (typeof inClassShiftService.reportSecurityEvent !== 'function') return
      void Promise.resolve(
        inClassShiftService.reportSecurityEvent(activeShiftId, payload),
      ).catch(() => undefined)
    },
    [],
  )

  useEffect(() => {
    if (!shiftId || hydrating) return

    const clearAwayTimer = () => {
      if (awayLongTimerRef.current !== null) {
        window.clearTimeout(awayLongTimerRef.current)
        awayLongTimerRef.current = null
      }
    }

    const markScreenLeft = () => {
      if (endedRef.current || remoteCloseHandledRef.current || !shiftRef.current) return
      if (isCurrentlyAwayRef.current) return
      isCurrentlyAwayRef.current = true
      const leftAtMs = Date.now()
      awayStartedAtMsRef.current = leftAtMs
      reportedCurrentEpisodeRef.current = false
      const persisted = loadPersistedFocusState(shiftRef.current.id)
      const nextCount = Math.max(focusLossCountRef.current, persisted.count) + 1
      focusLossCountRef.current = nextCount
      setFocusLossCount(nextCount)
      const reachedThreshold = persisted.warned || nextCount >= 3
      if (reachedThreshold) {
        setFocusWarningVisible(true)
      }
      savePersistedFocusState(shiftRef.current.id, nextCount, reachedThreshold)

      clearAwayTimer()
      awayLongTimerRef.current = window.setTimeout(() => {
        awayLongTimerRef.current = null
        if (!isCurrentlyAwayRef.current || endedRef.current || remoteCloseHandledRef.current) {
          return
        }
        const activeShift = shiftRef.current
        if (!activeShift) return
        const startedMs = awayStartedAtMsRef.current ?? leftAtMs
        const awaySeconds = Math.max(11, Math.round((Date.now() - startedMs) / 1000))
        reportedCurrentEpisodeRef.current = true
        setFocusWarningVisible(true)
        savePersistedFocusState(activeShift.id, focusLossCountRef.current, true)
        reportSecurityEventBestEffort(activeShift.id, {
          eventType: 'FOCUS_LOSS',
          focusLossCount: focusLossCountRef.current,
          awayDurationSeconds: awaySeconds,
        })
      }, 10_500)
    }

    const markScreenReturned = () => {
      if (!isCurrentlyAwayRef.current) return
      clearAwayTimer()
      const startedMs = awayStartedAtMsRef.current
      isCurrentlyAwayRef.current = false
      awayStartedAtMsRef.current = null
      if (endedRef.current || remoteCloseHandledRef.current) return
      const activeShift = shiftRef.current
      if (!activeShift) return
      const awaySeconds =
        startedMs !== null ? Math.max(0, Math.round((Date.now() - startedMs) / 1000)) : 0
      const persisted = loadPersistedFocusState(activeShift.id)
      const currentCount = Math.max(focusLossCountRef.current, persisted.count)
      focusLossCountRef.current = currentCount
      if (!reportedCurrentEpisodeRef.current) {
        reportedCurrentEpisodeRef.current = true
        const reachedAlertThreshold = currentCount >= 3 || awaySeconds > 10
        if (reachedAlertThreshold) {
          setFocusWarningVisible(true)
        }
        savePersistedFocusState(
          activeShift.id,
          currentCount,
          persisted.warned || reachedAlertThreshold,
        )
        reportSecurityEventBestEffort(activeShift.id, {
          eventType: 'FOCUS_LOSS',
          focusLossCount: currentCount,
          awayDurationSeconds: awaySeconds,
        })
      }
    }

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        markScreenLeft()
      } else if (document.visibilityState === 'visible') {
        markScreenReturned()
      }
    }

    const handleWindowBlur = () => {
      markScreenLeft()
    }

    const handleWindowFocus = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
        return
      }
      markScreenReturned()
    }

    document.addEventListener('visibilitychange', handleVisibilityChange)
    window.addEventListener('blur', handleWindowBlur)
    window.addEventListener('focus', handleWindowFocus)

    return () => {
      clearAwayTimer()
      isCurrentlyAwayRef.current = false
      awayStartedAtMsRef.current = null
      document.removeEventListener('visibilitychange', handleVisibilityChange)
      window.removeEventListener('blur', handleWindowBlur)
      window.removeEventListener('focus', handleWindowFocus)
    }
  }, [hydrating, reportSecurityEventBestEffort, shiftId])

  useEffect(() => {
    if (!shiftId) return
    const timer = window.setInterval(() => persistDraftsRef.current(), 5000)
    return () => window.clearInterval(timer)
  }, [shiftId])

  useEffect(() => {
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      persistDraftsRef.current()
      event.preventDefault()
      event.returnValue = 'Thời gian vẫn chạy. Bạn có thể vào lại để làm tiếp trước khi hết giờ.'
    }
    const onPageHide = (event: PageTransitionEvent) => {
      if (event.persisted) return
      persistDraftsRef.current()
    }
    window.addEventListener('beforeunload', onBeforeUnload)
    window.addEventListener('pagehide', onPageHide)
    return () => {
      window.removeEventListener('beforeunload', onBeforeUnload)
      window.removeEventListener('pagehide', onPageHide)
    }
  }, [])

  const blocker = useBlocker(
    ({ currentLocation, nextLocation }) =>
      Boolean(shift) &&
      !endedRef.current &&
      currentLocation.pathname !== nextLocation.pathname,
  )

  const leaveSubmitInFlightRef = useRef(false)

  useEffect(() => {
    if (blocker.state !== 'blocked') return
    if (timed && secondsLeft > 0 && activePart?.partOrder !== questions.at(-1)?.partOrder) {
      blocker.reset()
      toast.warning('Chỉ được nộp bài và thoát ở phần cuối.')
      return
    }
    if (!shift) {
      blocker.proceed?.()
      return
    }
    if (leaveSubmitInFlightRef.current) return
    if (endedRef.current) {
      blocker.proceed?.()
      return
    }

  }, [blocker, shift, timed, activePart, questions, secondsLeft])

  const submitAndLeave = () => {
    if (blocker.state !== 'blocked' || !shift || leaveSubmitInFlightRef.current || endedRef.current) return
    leaveSubmitInFlightRef.current = true
    setLeaving(true)
    markEnded(true)
    void (async () => {
      const finishedOk = await submitExamForGradingRef.current()
      leaveSubmitInFlightRef.current = false
      setLeaving(false)
      if (finishedOk) {
        toast.success('Đã nộp bài. AI đang chấm nền.')
        blocker.reset?.()
        navigate('/in-class-exam', {
          replace: true,
          state: {
            notice: 'Đã nộp bài. AI đang chấm nền; điểm hiện sau khi giảng viên chốt.',
            finishedShiftId: shift.id,
          },
        })
        return
      }
      markEnded(false)
      toast.error('Không nộp được bài lên máy chủ. Hãy ở lại phòng và thử nộp lại.')
      blocker.reset?.()
    })()
  }

  useEffect(() => {
    if (hydrating || !shift || secondsLeft !== 0) return
    endExamRef.current('Hết thời gian làm bài. Bài chưa nộp được gửi để AI chấm.')
  }, [hydrating, secondsLeft, shift])

  useEffect(() => {
    if (!shiftId) return
    let cancelled = false
    let reconnectTimer: number | null = null
    const rawHubUrl = import.meta.env.VITE_IN_CLASS_SIGNALR_HUB_URL || '/hubs/in-class-shift'
    const hubUrl =
      rawHubUrl.startsWith('/') &&
      typeof window !== 'undefined' &&
      window.location?.origin &&
      window.location.origin !== 'null'
        ? `${window.location.origin}${rawHubUrl}`
        : rawHubUrl
    let connection: ReturnType<typeof createInClassShiftHubConnection> | null = null
    try {
      connection = createInClassShiftHubConnection(hubUrl, () => ensureFreshAccessToken(90))
    } catch {
      connection = null
    }
    const leaveSuspended = () => {
      if (cancelled || remoteCloseHandledRef.current) return
      remoteCloseHandledRef.current = true
      markEnded(true)
      cancelActiveRecorder()
      clearInClassExamDrafts(shiftId)
      leaveWithMessage('Bạn đã bị đình chỉ trong ca kiểm tra này. Vui lòng liên hệ giảng viên.')
    }
    const watch = async () => {
      if (remoteCloseHandledRef.current || endedRef.current) return
      try {
        const latest = await inClassShiftService.getStudentShift(shiftId)
        if (latest.myParticipationStatus === 'SUSPENDED') {
          leaveSuspended()
          return
        }
        if (
          !cancelled &&
          !remoteCloseHandledRef.current &&
          !endedRef.current &&
          (latest.status === 'CLOSED' || latest.status === 'FINALIZED')
        ) {
          remoteCloseHandledRef.current = true
          markEnded(true)
          window.clearInterval(timer)
          shiftRef.current = latest
          setShift(latest)
          const resolvedQuestions = questionsRef.current
          const { unsubmitted, lastError } = await flushPendingDraftsBestEffort(
            latest,
            resolvedQuestions,
          )
          if (cancelled) return
          if (unsubmitted.length === 0) {
            leaveWithMessage(lastError || 'Ca đã được đóng. Bài làm được nộp tự động để AI chấm.', lastError ? undefined : latest.id)
            return
          }
          saveInClassExamDrafts(latest.id, {
            drafts: draftsRef.current,
            submittedKeys: submittedRef.current,
            questionIndex: questionIndexRef.current,
          })
          const failedQuestions = unsubmitted.map((item) => {
            const idx = resolvedQuestions.findIndex((q) => q.questionId === item.questionId)
            const label = idx >= 0 ? `Câu ${idx + 1}` : 'Câu hỏi'
            return item.isFollowUp ? `${label} (câu phụ #${item.followUpIndex})` : label
          })
          setRemoteCloseWarning({
            title:
              latest.isLocked || latest.status === 'FINALIZED'
                ? 'Ca thi đã chốt sổ điểm'
                : 'Ca thi đã đóng',
            message:
              lastError ||
              'Một số câu trả lời chưa kịp gửi lên máy chủ. Bản nháp vẫn được giữ an toàn trên trình duyệt này.',
            failedQuestions,
          })
        }
      } catch {
        // Giữ phòng làm bài nếu lần kiểm tra trạng thái bị lỗi mạng.
      }
    }

    const startConnection = async () => {
      if (!connection || cancelled || remoteCloseHandledRef.current || endedRef.current) return
      const token = await ensureFreshAccessToken(90).catch(() => null)
      if (cancelled || !token) return
      try {
        await connection.start()
        if (cancelled) return
        await Promise.resolve(connection.invoke('JoinShift', shiftId)).catch(() => undefined)
      } catch {
        // Fallback polling 3s sẽ tự chạy khi hub chưa kết nối được.
      }
    }

    const handleRemoteStateEvent = () => {
      void watch()
    }
    const handleSubmissionGradedEvent = () => {
      if (cancelled || endedRef.current || remoteCloseHandledRef.current) return
      const activeShift = shiftRef.current
      if (!activeShift?.hasFollowUp) return
      const maxFu = Math.max(0, activeShift.maxFollowUpQuestions || 0)
      if (maxFu <= 0) return
      void inClassShiftService
        .listStudentResults(shiftId)
        .then((rows) => {
          if (cancelled || endedRef.current) return
          const submittedTurnsByQ = new Map<string, Set<number>>()
          for (const row of rows) {
            const turnIdx = row.isFollowUp ? row.followUpIndex || 1 : 0
            const set = submittedTurnsByQ.get(row.questionId) ?? new Set<number>()
            set.add(turnIdx)
            submittedTurnsByQ.set(row.questionId, set)
          }
          for (const row of rows) {
            const prompt = row.nextFollowUpPrompt?.trim()
            const nextIndex = (row.isFollowUp ? row.followUpIndex || 1 : 0) + 1
            if (
              prompt &&
              nextIndex <= maxFu &&
              !submittedTurnsByQ.get(row.questionId)?.has(nextIndex)
            ) {
              setFollowUpTurns((current) => {
                const existing = current[row.questionId]
                if (existing && existing.followUpIndex >= nextIndex && existing.followUpPrompt) {
                  return current
                }
                return {
                  ...current,
                  [row.questionId]: {
                    followUpIndex: nextIndex,
                    parentSubmissionId: row.submissionId,
                    followUpPrompt: prompt,
                  },
                }
              })
              setPendingFollowUpByQuestion((current) => {
                if (!current[row.questionId]) return current
                const next = { ...current }
                delete next[row.questionId]
                pendingFollowUpRef.current = next
                return next
              })
            }
          }
        })
        .catch(() => undefined)
    }
    const handleParticipantHoldEvent = (rawPayload: unknown) => {
      if (cancelled || endedRef.current || remoteCloseHandledRef.current) return
      const parsed = parseParticipantHoldPayload(rawPayload, shiftId)
      if (!parsed) return
      const currentUserId = readCurrentSessionUserId()
      if (
        currentUserId &&
        parsed.studentId &&
        currentUserId.toLowerCase() !== parsed.studentId.toLowerCase()
      ) {
        return
      }
      applyParticipantHoldStateRef.current(parsed.isOnHold, parsed.reason, {
        notifyUnlock: true,
      })
    }
    if (connection) {
      connection.on('InClassShiftGradesFinalized', handleRemoteStateEvent)
      connection.on('InClassParticipantSuspended', leaveSuspended)
      connection.on('InClassShiftClosed', handleRemoteStateEvent)
      connection.on('ShiftClosed', handleRemoteStateEvent)
      connection.on('InClassSubmissionGraded', handleSubmissionGradedEvent)
      connection.on('ReceiveGradingResult', handleSubmissionGradedEvent)
      connection.on('InClassParticipantHoldChanged', handleParticipantHoldEvent)
      connection.onreconnected(() => {
        if (cancelled || !connection) return
        void Promise.resolve(connection.invoke('JoinShift', shiftId))
          .then(() => watch())
          .catch(() => undefined)
      })
      connection.onclose?.(() => {
        if (cancelled || remoteCloseHandledRef.current || endedRef.current) return
        if (reconnectTimer !== null) {
          window.clearTimeout(reconnectTimer)
        }
        reconnectTimer = window.setTimeout(() => {
          reconnectTimer = null
          void startConnection()
        }, 5000)
      })
    }

    const onSessionExpired = () => {
      cancelled = true
      window.clearInterval(timer)
      if (reconnectTimer !== null) {
        window.clearTimeout(reconnectTimer)
        reconnectTimer = null
      }
      if (connection) {
        void Promise.resolve(connection.stop()).catch(() => undefined)
      }
    }
    window.addEventListener('auth:session-expired', onSessionExpired)

    void startConnection()
    let checks = 0
    const timer = window.setInterval(() => {
      // Reconcile even on a connected hub in case an event was missed during group registration.
      if (!connection || connection.state !== HubConnectionState.Connected || ++checks >= 5) {
        checks = 0
        void watch()
      }
    }, 3000)
    void watch()
    return () => {
      cancelled = true
      window.removeEventListener('auth:session-expired', onSessionExpired)
      window.clearInterval(timer)
      if (reconnectTimer !== null) {
        window.clearTimeout(reconnectTimer)
        reconnectTimer = null
      }
      if (connection) {
        connection.off('InClassShiftGradesFinalized', handleRemoteStateEvent)
        connection.off('InClassParticipantSuspended', leaveSuspended)
        connection.off('InClassShiftClosed', handleRemoteStateEvent)
        connection.off('ShiftClosed', handleRemoteStateEvent)
        connection.off('InClassSubmissionGraded', handleSubmissionGradedEvent)
        connection.off('ReceiveGradingResult', handleSubmissionGradedEvent)
        connection.off('InClassParticipantHoldChanged', handleParticipantHoldEvent)
        void Promise.resolve(connection.invoke('LeaveShift', shiftId))
          .catch(() => undefined)
          .finally(() => {
            void Promise.resolve(connection?.stop()).catch(() => undefined)
          })
      }
    }
  }, [markEnded, cancelActiveRecorder, flushPendingDraftsBestEffort, leaveWithMessage, shiftId])

  useEffect(() => {
    if (!isRecordingNow) {
      recordingSecondsRef.current = 0
      return scheduleUi(() => setRecordingSeconds(0))
    }
    const timer = window.setInterval(() => {
      recordingSecondsRef.current += 1
      setRecordingSeconds((current) => current + 1)
    }, 1000)
    return () => {
      window.clearInterval(timer)
      recordingSecondsRef.current = 0
      setRecordingSeconds(0)
    }
  }, [isRecordingNow])

  useEffect(() => {
    if (!question || !autoRead || isWritingQuestion || Boolean(safeListeningAudioUrl)) return
    const text = activePromptText
    const timer = window.setTimeout(() => startReadingQuestion(text), 0)
    return () => {
      window.clearTimeout(timer)
      stopReadingQuestion()
    }
  }, [activePromptText, autoRead, isWritingQuestion, question, safeListeningAudioUrl, startReadingQuestion, stopReadingQuestion, turnKey])

  useEffect(() => {
    if (!settingsOpen) return
    const onPointerDown = (event: PointerEvent) => {
      if (!settingsRef.current?.contains(event.target as Node)) setSettingsOpen(false)
    }
    window.addEventListener('pointerdown', onPointerDown)
    return () => window.removeEventListener('pointerdown', onPointerDown)
  }, [settingsOpen])

  const stopFromKeyboard = useEffectEvent(stopForAnswer)
  useEffect(() => {
    if (!shift) return
    const onKeyDown = (event: KeyboardEvent) => {
      const targetTag = (event.target as HTMLElement | null)?.tagName?.toLowerCase()
      if (
        targetTag === 'audio' ||
        confirmSubmit ||
        blocker.state === 'blocked' ||
        Boolean(remoteCloseWarning) ||
        settingsOpen ||
        shouldIgnoreSpaceShortcut(event)
      ) {
        return
      }
      event.preventDefault()
      if (
        busy ||
        isHeldByLecturer ||
        isStartingRecording ||
        isTranscribing ||
        isTextInputMode ||
        !question ||
        submitted[turnKey]
      ) {
        return
      }
      if (isRecordingNow) {
        void stopFromKeyboard()
        return
      }
      if (wordMode && !words.ready) return
      if (!wordMode && !showFirstMic && hasTranscript && !reRecording) {
        setReRecording(true)
        return
      }
      void startAnswerRecording()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [
    blocker.state,
    wordMode,
    words.ready,
    busy,
    confirmSubmit,
    hasTranscript,
    isHeldByLecturer,
    isRecordingNow,
    isStartingRecording,
    isTextInputMode,
    isTranscribing,
    question,
    reRecording,
    remoteCloseWarning,
    settingsOpen,
    shift,
    showFirstMic,
    startAnswerRecording,
    submitted,
    turnKey,
  ])

  const toggleReadQuestion = () => {
    if (!question) return
    if (isReadingQuestion) {
      stopReadingQuestion()
      return
    }
    startReadingQuestion(activePromptText)
  }

  const toggleRecording = () => {
    if (
      !shift ||
      !question ||
      submitted[turnKey] ||
      busy ||
      isHeldByLecturer ||
      isStartingRecording ||
      isTranscribing
    ) {
      return
    }
    setAnswerError('')
    setSegmentWarning('')
    if (recorder.isRecording) {
      void stopForAnswer()
    } else {
      void startAnswerRecording()
    }
  }

  const beginReRecord = () => {
    if (
      !question ||
      submitted[turnKey] ||
      busy ||
      isHeldByLecturer ||
      isStartingRecording ||
      isTranscribing ||
      secondsLeft <= 0
    ) {
      return
    }
    cancelActiveRecorder()
    stopReadingQuestion()
    setAnswerError('')
    setSegmentWarning('')
    setReRecording(true)
  }

  const cancelReRecord = () => {
    cancelActiveRecorder()
    setReRecording(false)
  }

  async function submitCurrent(): Promise<'DONE' | 'FOLLOW_UP_READY' | 'FAILED'> {
    if (!shift || !question || submitted[turnKey]) return 'DONE'
    if (holdStateRef.current.isOnHold) return 'FAILED'
    cancelActiveRecorder()
    const transcript = (draftsRef.current[turnKey] ?? drafts[turnKey] ?? '').trim()
    if (!transcript) return 'FAILED'
    setBusy(true)
    setAnswerError('')
    try {
      const response = await inClassShiftService.submitStudentAnswer(
        shift.id,
        question.questionId,
        transcript,
        {
          isFollowUp: activeItemId ? false : currentTurn.followUpIndex > 0,
          parentSubmissionId: activeItemId ? null : currentTurn.parentSubmissionId,
          followUpIndex: activeItemId ? 0 : currentTurn.followUpIndex,
          ...(activeItemId ? { questionItemId: activeItemId, clozeAudio: wordClips.current[turnKey] } : {}),
          ...(activeModality ? { inputModality: activeModality } : {}),
        },
      )
      const nextSubmittedMap = {
        ...submittedRef.current,
        [turnKey]: true,
        ...(!activeItemId ? { [question.questionId]: true } : {}),
      }
      submittedRef.current = nextSubmittedMap
      setSubmitted(nextSubmittedMap)
      saveInClassExamDrafts(shift.id, {
        drafts: draftsRef.current,
        submittedKeys: nextSubmittedMap,
        questionIndex: questionIndexRef.current,
      })

      if (hasPendingFollowUpTurns && response.submissionId) {
        try {
          const nextFu = await inClassShiftService.requestNextFollowUp(shift.id, response.submissionId)
          setPendingFollowUpByQuestion((current) => {
            if (!current[question.questionId]) return current
            const next = { ...current }
            delete next[question.questionId]
            pendingFollowUpRef.current = next
            return next
          })
          if (nextFu.hasMoreFollowUp && nextFu.followUpPrompt) {
            recordingGenerationRef.current += 1
            setFollowUpTurns((current) => ({
              ...current,
              [question.questionId]: {
                followUpIndex: nextFu.followUpIndex,
                parentSubmissionId: nextFu.parentSubmissionId,
                followUpPrompt: nextFu.followUpPrompt,
              },
            }))
            setReRecording(false)
            setSegmentWarning('')
            return 'FOLLOW_UP_READY'
          }
        } catch (followUpError) {
          const holdErr = extractParticipantHoldError(followUpError)
          if (holdErr.isHoldError) {
            applyParticipantHoldState(true, holdErr.reason)
          }
          const message = getErrorMessage(followUpError)
          setPendingFollowUpByQuestion((current) => {
            const next = {
              ...current,
              [question.questionId]: {
                submissionId: response.submissionId,
                followUpIndex: currentTurn.followUpIndex + 1,
                retryable: true,
              },
            }
            pendingFollowUpRef.current = next
            return next
          })
          setAnswerError(
            `Đã lưu câu trả lời chính, nhưng tạm chưa tải được câu hỏi phụ: ${message}`,
          )
          return 'FAILED'
        }
      }

      return 'DONE'
    } catch (submitError) {
      const holdErr = extractParticipantHoldError(submitError)
      if (holdErr.isHoldError) {
        applyParticipantHoldState(true, holdErr.reason)
      }
      setAnswerError(getErrorMessage(submitError))
      return 'FAILED'
    } finally {
      setBusy(false)
    }
  }

  const retryPendingFollowUp = async () => {
    if (!shift || !question || isRetryingFollowUp || busy || holdStateRef.current.isOnHold) return
    const pending = pendingFollowUpByQuestion[question.questionId]
    if (!pending?.submissionId) return
    setIsRetryingFollowUp(true)
    setAnswerError('')
    try {
      const nextFu = await inClassShiftService.requestNextFollowUp(shift.id, pending.submissionId)
      setPendingFollowUpByQuestion((current) => {
        if (!current[question.questionId]) return current
        const next = { ...current }
        delete next[question.questionId]
        pendingFollowUpRef.current = next
        return next
      })
      if (nextFu.hasMoreFollowUp && nextFu.followUpPrompt) {
        recordingGenerationRef.current += 1
        setFollowUpTurns((current) => ({
          ...current,
          [question.questionId]: {
            followUpIndex: nextFu.followUpIndex,
            parentSubmissionId: nextFu.parentSubmissionId,
            followUpPrompt: nextFu.followUpPrompt,
          },
        }))
        setReRecording(false)
        setSegmentWarning('')
      }
    } catch (retryError) {
      const holdErr = extractParticipantHoldError(retryError)
      if (holdErr.isHoldError) {
        applyParticipantHoldState(true, holdErr.reason)
      }
      setAnswerError(
        `Đã lưu câu trả lời chính, nhưng tạm chưa tải được câu hỏi phụ: ${getErrorMessage(retryError)}`,
      )
    } finally {
      setIsRetryingFollowUp(false)
    }
  }

  const shouldRequestFollowUp = hasPendingFollowUpTurns && Boolean(draft.trim()) && !submitted[turnKey]

  const hasNextSubItem = !wordMode && isMultiItemOral && activeSubItemIndex >= 0 && activeSubItemIndex < subItems.length - 1

  const goNext = async () => {
    if (isInteractionLocked) return
    const hasText = Boolean((drafts[turnKey] ?? '').trim())
    if (!isWritingQuestion && !wordMode && hasText && !submitted[turnKey]) {
      const status = await submitCurrent()
      if (status === 'FAILED' || status === 'FOLLOW_UP_READY') return
    }
    cancelActiveRecorder()
    setReRecording(false)
    setSegmentWarning('')
    if (hasNextSubItem && question) {
      const nextItem = subItems[activeSubItemIndex + 1]
      if (nextItem) {
        setSelectedItemIdByQuestion((current) => ({
          ...current,
          [question.questionId]: nextItem.id,
        }))
        return
      }
    }
    setQuestionIndex((current) => Math.min(questions.length - 1, current + 1))
  }

  function selectQuestion(index: number, confirmed = false) {
    if (index === questionIndex || !questions[index] || outsidePart(index) || isInteractionLocked || secondsLeft <= 0) return
    if (!confirmed && currentTurn.followUpIndex > 0 && !submitted[turnKey] && !draft.trim()) {
      setSkipTarget(index)
      return
    }
    persistDrafts()
    cancelActiveRecorder()
    setReRecording(false)
    setSegmentWarning('')
    setQuestionIndex(index)
  }

  const isQuestionSaved = (item: StudentExamQuestion) =>
    isMultiItemOralQuestion(item) && item.items
      ? item.items.every(sub => Boolean(submitted[getItemTurnKey(item.questionId, sub.id)]))
      : Boolean(submitted[item.questionId])

  const isQuestionAnsweredOrDrafted = (item: StudentExamQuestion, partial = false) => {
    if (isMultiItemOralQuestion(item) && item.items) {
      return item.items[partial ? "some" : "every"](
        (sub) =>
          Boolean(submitted[getItemTurnKey(item.questionId, sub.id)]) ||
          Boolean((drafts[getItemTurnKey(item.questionId, sub.id)] ?? '').trim()),
      )
    }
    return Boolean(submitted[item.questionId] || (drafts[item.questionId] ?? '').trim())
  }

  const unanswered = questions.filter((item) => !isQuestionAnsweredOrDrafted(item)).length
  const unansweredFollowUp = currentTurn.followUpIndex > 0 && !draft.trim() && !submitted[turnKey]
  const warnings = [
      ...questions.flatMap((item, index) => {
        if (inferQuestionArchetype(item) !== 'TEXT_WRITING' || (timed && item.partOrder !== activePart?.partOrder)) return []
        const value = drafts[item.questionId] ?? ''
        if (!value.trim()) return []
        const { warning, count, target } = writingWordLimit(value, item.authoringConfigJson)
        return warning ? [`Writing câu ${index + 1} có ${count}/${target} từ. ${warning}`] : []
      }),
      !timed && unanswered > 0 ? `Bạn còn ${unanswered} câu chính chưa trả lời.` : '',
      unansweredFollowUp ? 'Bạn chưa trả lời câu hỏi phụ hiện tại.' : '',
    ].filter(Boolean)
  // `Nộp bài` chỉ nổi chính ở câu cuối hoặc khi đã trả lời hết câu chính và không còn câu phụ chờ xử lý;
  // ngược lại `Câu tiếp` / `Câu hỏi phụ` là hành động chính để sinh viên không bấm nộp sớm.
  const beforeLastPart = timed && secondsLeft > 0 && activePart?.partOrder !== questions.at(-1)?.partOrder
  const currentItems = questions.filter(q => q.partOrder === activePart?.partOrder)
  const visibleQuestions = questions.map((item, index) => ({ item, index }))
    .filter(({ item }) => item.partOrder === (timed ? activePart : question)?.partOrder)
  const missingWords = (timed ? currentItems : questions).filter(isWordQuestion).flatMap(q =>
    (q.items ?? []).filter(sub => {
      const key = getItemTurnKey(q.questionId, sub.id)
      return !submitted[key] && !words.clips[key]
    })).length
  const advance = async () => {
    if (!activePart?.partOrder || !shift || isInteractionLocked || movingRef.current) return
    setConfirmSubmit(false)
    movingRef.current = true
    setPartBusy(true)
    try {
      const result = await flushPendingDraftsBestEffort(shift, questions, undefined, activePart.partOrder)
      if (result.unsubmitted.length || result.lastError) {
        setAnswerError(result.lastError || 'Chưa lưu được hết câu trả lời. Vui lòng thử lại.')
        return
      }
      const remaining = await advancePart('class', shift.id, activePart.partOrder)
      clockAnchorRef.current = { remainingSeconds: remaining, perfMs: getMonotonicNowMs() }
      setSecondsLeft(remaining)
      const next = questions.findIndex(q => q.startSeconds === activePart.endSeconds)
      setWindowSeconds(remaining + (activePart.endSeconds ?? 0))
      if (next >= 0) setQuestionIndex(next)
      setReRecording(false)
      toast.info('Đã chuyển sang phần tiếp theo.')
    } catch (error) {
      setAnswerError(getErrorMessage(error))
      await syncSessionFromServer()
    } finally {
      movingRef.current = false
      setPartBusy(false)
    }
  }
  const isSubmitPrimary =
    ((questionIndex === questions.length - 1 && !hasNextSubItem) || (questions.length > 0 && unanswered === 0)) &&
    !unansweredFollowUp &&
    !shouldRequestFollowUp
  const finish = () => {
    setConfirmSubmit(false)
    if (endedRef.current || beforeLastPart || (secondsLeft > 0 && isInteractionLocked)) return
    endExam('Đã nộp bài. Điểm số và nhận xét sẽ hiển thị sau khi giảng viên chốt bảng điểm ca thi.')
  }

  function updateTextDraft(nextValue: string) {
    if (isWritingQuestion) scheduleEssay(turnKey, nextValue)
    const nextDrafts = { ...draftsRef.current, [turnKey]: nextValue }
    draftsRef.current = nextDrafts
    setDrafts(nextDrafts)
  }

  if (leaving || (busy && ended)) return <ExamSubmissionProgress inClass sending={sendingExam} />

  if (!shift || hydrating) {
    return (
      <div className="flex min-h-dvh flex-col items-center justify-center gap-3 bg-[#F4FBFD] text-[#0F2854]">
        <LoaderCircle className="size-8 animate-spin text-[#1C4D8D] motion-reduce:animate-none" />
        <p className="text-sm font-semibold text-[#1E3A5F]">
          Đang đồng bộ bộ câu hỏi và thời gian làm bài từ máy chủ...
        </p>
      </div>
    )
  }

  return (
    <>
      <main data-reader-scale={readerScale} aria-labelledby="in-class-session-title" className="exam-session bg-white text-[#0f2854]">
        <header className="relative z-20 shrink-0 bg-linear-to-r from-[#184682] to-[#2463c9] text-white">
          <div className="flex items-center justify-between gap-2 px-3 py-3 md:px-7">
            <ExamTitle id="in-class-session-title" title={[shift.courseCode || shift.className, shift.title].filter(Boolean).join(' · ')}>
              Kiểm tra trên lớp / Câu {questions.length ? questionIndex + 1 : 0} trên {questions.length}
              {currentTurn.followUpIndex > 0 && ` · Phụ ${currentTurn.followUpIndex}/${maxFollowUps}`}
            </ExamTitle>
            <div className="flex shrink-0 items-center gap-2">
              <div
                role="timer"
                aria-label={`Thời gian làm bài còn lại ${formatClock(secondsLeft)}`}
                className={cn(
                  'inline-flex min-h-10 items-center gap-2 rounded-xl px-3.5 font-mono text-sm font-bold tabular-nums',
                  isUrgent
                    ? 'bg-[#b4233c] text-white'
                    : 'bg-[#102f62]/45 text-white',
                )}
              >
                <Clock3 className="size-4" />
                <span className="hidden text-xs font-medium lg:inline">Còn lại</span>
                <strong className="text-base font-bold tabular-nums sm:text-2xl">{formatClock(secondsLeft)}</strong>
              </div>
              <ExamReaderControls scale={readerScale} onChange={setReaderScale} />
              {!beforeLastPart && <button type="button" data-space-ignore="true" aria-label="Rời phòng kiểm tra"
                title="Nộp bài và thoát phòng" disabled={isInteractionLocked || leaving || !secondsLeft}
                onClick={() => navigate('/in-class-exam')}
                className="grid size-10 place-items-center rounded-xl border border-white/30 bg-white/10 hover:bg-white/20 disabled:opacity-50">
                <LogOut size={18} />
              </button>}
              <div className="relative" ref={settingsRef}>
                <button
                  type="button"
                  data-space-ignore="true"
                  aria-label="Cài đặt phòng thi"
                  aria-expanded={settingsOpen}
                  onClick={() => setSettingsOpen((current) => !current)}
                  className="flex size-10 items-center justify-center rounded-xl border border-white/30 bg-white/10 text-white transition hover:bg-white/20"
                >
                  <Settings className="size-5" />
                </button>
                {settingsOpen && (
                  <div
                    data-space-ignore="true"
                    className="absolute top-12 right-0 z-30 w-72 max-w-[calc(100vw-6rem)] rounded-2xl border border-[#9EB7D2] bg-white p-3 text-left text-[#0F2854] shadow-[0_18px_50px_rgba(15,40,84,0.18)]"
                  >
                    <button
                      type="button"
                      data-space-ignore="true"
                      aria-pressed={autoRead}
                      onClick={() => setAutoRead((current) => {
                        const next = !current
                        updateDevicePreferences({ autoReadQuestions: next })
                        return next
                      })}
                      className="flex w-full items-center justify-between gap-3 rounded-xl px-2 py-2 text-left transition-colors enabled:hover:bg-[#E7F3FB]"
                    >
                      <span>
                        <span className="block text-sm font-semibold">Tự động đọc câu</span>
                        <span className="mt-1 block text-xs leading-relaxed text-[#1E3A5F]">
                          Đọc câu hỏi khi chuyển câu. Tắt thì không phát giọng nói.
                        </span>
                      </span>
                      <span
                        className={cn(
                          'relative h-6 w-11 shrink-0 rounded-full transition',
                          autoRead ? 'bg-[#16836a]' : 'bg-[#64748b]',
                        )}
                      >
                        <span
                          className={cn(
                            'absolute top-0.5 size-5 rounded-full bg-white transition',
                            autoRead ? 'left-5' : 'left-0.5',
                          )}
                        />
                      </span>
                    </button>
                  </div>
                )}
              </div>
            </div>
          </div>
          {activePart && (
            <div className="flex flex-wrap items-center gap-2 border-t border-white/15 px-5 py-2 text-sm text-white">
              {questions.filter((q, j) => !j || q.partOrder !== questions[j - 1].partOrder).map(q => (
                <span key={q.partOrder} aria-current={q.partOrder === activePart.partOrder ? 'step' : undefined}
                  className={cn('rounded-lg px-3 py-1.5', q.partOrder === activePart.partOrder ? 'bg-white font-bold text-[#143866]' : 'bg-white/10')}>
                  {q.partTitle}
                </span>
              ))}
              <strong role="timer" aria-label="Thời gian còn lại của phần" className={cn('ml-auto rounded-lg px-3 py-1.5 text-lg tabular-nums',
                partLeft <= 30 ? 'bg-red-700' : partLeft <= 60 ? 'bg-amber-700' : 'bg-[#102f62]')}>
                {formatClock(partLeft)}
              </strong>
              {partNotice && <span role="alert" className="w-full text-amber-100">{partNotice}</span>}
            </div>
          )}
        </header>
        <ExamQuestionNav count={visibleQuestions.filter(q => isQuestionSaved(q.item)).length} total={visibleQuestions.length} current={questionIndex}>
              {visibleQuestions.map(({ item, index }) => (
                <button
                  key={item.questionId}
                  type="button"
                  data-space-ignore="true"
                  aria-label={`Chuyển tới câu ${index + 1}`}
                  aria-current={index === questionIndex ? 'step' : undefined}
                  disabled={isInteractionLocked || secondsLeft <= 0 || outsidePart(index)}
                  onClick={() => selectQuestion(index)}
                  className={questionButtonClass(index === questionIndex, isQuestionSaved(item), isQuestionAnsweredOrDrafted(item, true))}
                    title={isQuestionSaved(item) ? 'Đã lưu' : isQuestionAnsweredOrDrafted(item, true) ? 'Bản nháp' : 'Chưa lưu'}
                  >
                    {index + 1}
                  </button>
              ))}
        </ExamQuestionNav>

        {questions.length === 0 ? (
          <div className="p-5">
            <EmptyState icon={Mic} title="Ca chưa phân câu hỏi" description="Báo giảng viên kiểm tra ngân hàng câu đã duyệt." />
          </div>
        ) : (
          question && (
            <section className="exam-session-body">
              <ExamWorkspace writing={isWritingQuestion} turn={isMultiItemOral ? question.questionId : turnKey}>
                <div aria-label="Đề bài" role="group" className="space-y-3">
                  {isOffline && (
                    <div
                      role="status"
                      className="flex items-center gap-2.5 rounded-xl border border-[#e6d3ad] bg-[#fdf7ea] px-3.5 py-2.5 text-xs font-semibold text-[#8d6118]"
                    >
                      <WifiOff className="size-4 shrink-0" aria-hidden="true" />
                      <span>
                        Mất kết nối mạng tạm thời — bản nháp vẫn được lưu trên thiết bị và sẽ tự đồng bộ lại khi có mạng.
                      </span>
                    </div>
                  )}
                  {focusWarningVisible && focusLossCount > 0 && (
                    <div
                      role="status"
                      aria-live="polite"
                      className="flex items-start justify-between gap-3 rounded-xl border border-[#F1CE87] bg-[#FFF8E8] px-3.5 py-2.5 text-xs leading-relaxed font-semibold text-[#885008]"
                    >
                      <div className="flex items-start gap-2.5">
                        <ShieldAlert className="mt-0.5 size-4 shrink-0 text-[#b7740c]" aria-hidden="true" />
                        <span>
                          Hệ thống ghi nhận bạn vừa rời màn hình làm bài ({focusLossCount} lần). Cảnh báo đã gửi tới Giảng viên — bài làm của bạn không bị tự khóa, hãy tập trung hoàn thành bài.
                        </span>
                      </div>
                      <button
                        type="button"
                        data-space-ignore="true"
                        aria-label="Đóng thông báo rời màn hình"
                        onClick={() => {
                          setFocusWarningVisible(false)
                          savePersistedFocusState(shift.id, focusLossCount, false)
                        }}
                        className="inline-flex size-7 shrink-0 items-center justify-center rounded-lg text-[#885008] transition hover:bg-[#F5E4BC]/60 focus-visible:outline-2 focus-visible:outline-[#885008]"
                      >
                        <X className="size-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  )}
                  {isHeldByLecturer && (
                    <div
                      role="alert"
                      className="rounded-2xl border border-[#E5B887] bg-[linear-gradient(180deg,#FFF8EE_0%,#FFFDF9_100%)] p-3.5 text-[#5F370E] shadow-[0_6px_18px_rgba(136,80,8,0.08)]"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div className="flex min-w-0 flex-1 items-start gap-2.5">
                          <span className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-xl border border-[#E5B887] bg-[#FFF0D6] text-[#9A5B13]">
                            <Lock className="size-4" aria-hidden="true" />
                          </span>
                          <div className="min-w-0 space-y-1">
                            <p className="text-sm font-bold text-[#6E3E0B]">
                              Bài làm đang được Giảng viên tạm khóa
                            </p>
                            <p className="text-xs leading-relaxed text-[#7A4A16]">
                              Thao tác ghi âm, chỉnh sửa và nộp bài đang tạm dừng để Giảng viên kiểm tra tại lớp. Toàn bộ nội dung nháp đã làm vẫn được giữ an toàn trên trình duyệt này.
                            </p>
                            {holdState.reason && (
                              <p className="rounded-xl border border-[#ECCD9E] bg-white/85 px-3 py-1.5 text-xs font-semibold text-[#6E3E0B]">
                                Ghi chú từ Giảng viên: {holdState.reason}
                              </p>
                            )}
                          </div>
                        </div>
                        <button
                          type="button"
                          data-space-ignore="true"
                          disabled={isCheckingHoldStatus}
                          onClick={() => void refreshHoldStatusFromServer()}
                          className="inline-flex min-h-9 shrink-0 items-center gap-1.5 rounded-xl border border-[#C98A3B] bg-white px-3 text-xs font-bold text-[#7A4409] transition enabled:hover:border-[#9A5B13] enabled:hover:bg-[#FFF5E4] disabled:opacity-55"
                        >
                          <RefreshCw
                            className={cn(
                              'size-3.5',
                              isCheckingHoldStatus && 'animate-spin motion-reduce:animate-none',
                            )}
                            aria-hidden="true"
                          />
                          {isCheckingHoldStatus ? 'Đang kiểm tra...' : 'Kiểm tra lại trạng thái'}
                        </button>
                      </div>
                    </div>
                  )}
                  <div className="flex flex-wrap items-center justify-between gap-2.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="text-sm font-semibold text-[#1E3A5F]">{question.title}</p>
                      {question.questionTypeName && (
                        <span className="inline-flex items-center rounded-full border border-[#9EB7D2] bg-[#F4FBFD] px-2.5 py-0.5 text-xs font-bold text-[#1C4D8D]">
                          {question.questionTypeName}
                        </span>
                      )}
                      {currentArchetype !== 'ORAL_STANDARD' && !question.questionTypeName && (
                        <span className="inline-flex items-center rounded-full border border-[#9EB7D2] bg-[#F4FBFD] px-2.5 py-0.5 text-xs font-bold text-[#1C4D8D]">
                          {getArchetypeMeta(currentArchetype).shortLabel}
                        </span>
                      )}
                      {maxFollowUps > 0 && (
                        <span className="inline-flex items-center gap-1 rounded-full border border-[#9EB7D2] bg-[#F4FBFD] px-2.5 py-0.5 text-xs font-bold text-[#1C4D8D]">
                          <MessageSquarePlus className="size-3.5" />
                          {currentTurn.followUpIndex > 0
                            ? `Câu hỏi phụ ${currentTurn.followUpIndex}/${maxFollowUps}`
                            : `Có tới ${maxFollowUps} câu phụ`}
                        </span>
                      )}
                    </div>
                    {!isWritingQuestion && (
                      <button
                        type="button"
                        data-space-ignore="true"
                        aria-pressed={isReadingQuestion}
                        onClick={toggleReadQuestion}
                        className={cn(
                          'inline-flex min-h-10 items-center gap-2 rounded-xl border px-3 text-sm font-bold transition',
                          isReadingQuestion
                            ? 'border-rose-600 bg-[#fff1f3] text-[#9f1239] hover:border-rose-700 hover:bg-[#ffe4e9]'
                            : 'border-[#4988C4] bg-white text-[#1C4D8D] hover:border-[#1C4D8D] hover:bg-[#F4FBFD]',
                        )}
                      >
                        {isReadingQuestion ? <VolumeX className="size-4" /> : <Volume2 className="size-4" />}
                        {isReadingQuestion ? 'Tắt đọc' : 'Đọc câu hỏi'}
                      </button>
                    )}
                  </div>

                  {currentTurn.followUpIndex > 0 && currentTurn.followUpPrompt ? (
                    <div className="rounded-2xl border border-[#1C4D8D]/40 bg-[#F4FBFD] p-3.5">
                      <p className="text-xs font-bold tracking-[0.06em] text-[#1C4D8D] uppercase">
                        Câu hỏi phụ #{currentTurn.followUpIndex}/{maxFollowUps} · Phát vấn theo ngữ cảnh
                      </p>
                      <p className="mt-1.5 text-base leading-snug font-semibold text-[#0F2854]">
                        {renderTtsFormattedPrompt(currentTurn.followUpPrompt)}
                      </p>
                    </div>
                  ) : (
                    <div className="overflow-hidden rounded-2xl border border-[#9EB7D2] bg-white">
                      <div className="p-3.5">
                        <h2 className="text-[18px] leading-snug font-semibold whitespace-pre-line text-[#0F2854]">
                          <span className="font-semibold">Câu {questionIndex + 1}. </span>
                          {isClozeQuestion && activeSubItem ? (
                            <ClozePassage text={question.content || question.title} current={activeSubItem.orderIndex ?? activeSubItemIndex + 1} cells={cells} onSelect={selectWord} locked={isInteractionLocked || secondsLeft <= 0} />
                          ) : currentArchetype === 'ORAL_STANDARD' ? (
                            renderTtsFormattedPrompt(question.content || question.title)
                          ) : (
                            <ExamPrompt
                              type={currentArchetype}
                              text={question.content || question.title}
                              config={question.authoringConfigJson}
                            />
                          )}
                        </h2>
                        {safeListeningAudioUrl && (
                          <div className="mt-3 rounded-xl border border-[#9EB7D2] bg-[#F4FBFD] p-3">
                            <p className="mb-1.5 text-xs font-bold text-[#1C4D8D]">
                              Audio ngữ liệu
                            </p>
                            <audio
                              controls
                              controlsList="nodownload"
                              preload="metadata"
                              data-space-ignore="true"
                              src={safeListeningAudioUrl}
                              className="w-full"
                            />
                          </div>
                        )}
                        {question.imageUrl?.trim() && (
                          <QuestionImage
                            imageUrl={question.imageUrl}
                            imageAlt={question.imageDescription}
                            showCaption={Boolean(question.imageDescription?.trim())}
                            className="mt-3"
                          />
                        )}
                      </div>
                    </div>
                  )}

                  {isClozeQuestion && !isMultiItemOral && (
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[#9EB7D2] bg-[#F4FBFD] px-3.5 py-2.5">
                      <span className="text-xs font-bold text-[#0F2854]">
                        Hình thức trả lời Part 1 (Điền khuyết)
                      </span>
                      <div role="group" aria-label="Chọn hình thức trả lời điền khuyết" className="inline-flex rounded-xl border border-[#9EB7D2] bg-white p-1">
                        <button
                          type="button"
                          data-space-ignore="true"
                          aria-pressed={activeModality === 'TEXT'}
                          disabled={Boolean(submitted[turnKey]) || isInteractionLocked}
                          onClick={() => {
                            cancelActiveRecorder()
                            setReRecording(false)
                            setClozeModalityByQuestion((current) => ({
                              ...current,
                              [question.questionId]: 'TEXT',
                            }))
                          }}
                          className={cn(
                            'rounded-lg px-3 py-1.5 text-xs font-bold transition',
                            activeModality === 'TEXT'
                              ? 'bg-[#1C4D8D] text-white'
                              : 'text-[#1E3A5F] hover:bg-[#E7F3FB]',
                          )}
                        >
                          Nhập văn bản (Text)
                        </button>
                        <button
                          type="button"
                          data-space-ignore="true"
                          aria-pressed={activeModality === 'VOICE'}
                          disabled={Boolean(submitted[turnKey]) || isInteractionLocked}
                          onClick={() => {
                            cancelActiveRecorder()
                            setReRecording(Boolean(draft.trim()))
                            setClozeModalityByQuestion((current) => ({
                              ...current,
                              [question.questionId]: 'VOICE',
                            }))
                          }}
                          className={cn(
                            'rounded-lg px-3 py-1.5 text-xs font-bold transition',
                            activeModality === 'VOICE'
                              ? 'bg-[#1C4D8D] text-white'
                              : 'text-[#1E3A5F] hover:bg-[#E7F3FB]',
                          )}
                        >
                          Ghi âm đọc to (Voice)
                        </button>
                      </div>
                    </div>
                  )}


                </div>
                <div aria-label="Trả lời" role="group" className="space-y-2">
                  {!wordMode && isMultiItemOral && activeSubItem && (
                    <AnswerItems locked={isInteractionLocked} scale={readerScale} items={subItems.map((sub, i) => {
                      const key = getItemTurnKey(question.questionId, sub.id)
                      return {
                        id: sub.id, order: sub.orderIndex || i + 1, prompt: sub.promptText ?? '',
                        selected: sub.id === activeSubItem.id, saved: !!submitted[key], draft: !!drafts[key]?.trim(),
                        select: () => {
                          cancelActiveRecorder()
                          setReRecording(false)
                          setSegmentWarning('')
                          setSelectedItemIdByQuestion(current => ({ ...current, [question.questionId]: sub.id }))
                        },
                      }
                    })} />
                  )}
                  {wordMode && <WordAnswer current={cells[activeSubItemIndex].order} cells={cells} onSelect={selectWord}
                    recording={isRecordingNow} level={recorder.inputLevel} spectrum={recorder.inputSpectrum} clip={words.clips[turnKey]}
                    locked={movingPart || partBusy || isStartingRecording || isTranscribing || busy || isHeldByLecturer || secondsLeft <= 0 || !words.ready}
                    toggle={toggleRecording} retry={() => void sendWord()} warning={words.warning} />}

                  {isTextInputMode && (() => {
                    return (
                      <div className="flex grow flex-col gap-2">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <label htmlFor="in-class-text-answer" className="text-sm font-semibold text-[#0F2854]">
                            {isWritingQuestion
                              ? 'Bài viết trả lời (Text)'
                              : 'Điền từ khuyết theo thứ tự (1)–(5)'}
                          </label>
                          {isWritingQuestion && (
                            <WritingWordCounter text={draft} config={question.authoringConfigJson} />
                          )}
                        </div>
                        <textarea
                          id="in-class-text-answer"
                          data-space-ignore="true"
                          rows={isWritingQuestion ? 7 : 4}
                          value={draft}
                          placeholder={
                            isWritingQuestion
                              ? 'Nhập bài viết tiếng Anh của bạn tại đây...'
                              : 'Nhập đáp án các chỗ trống theo thứ tự (1), (2), ... (cách nhau bởi dấu phẩy hoặc xuống dòng)'
                          }
                          disabled={isHeldByLecturer || Boolean(submitted[turnKey]) || busy || partBusy || movingPart || leaving || secondsLeft <= 0}
                          onChange={(event) => {
                            const nextValue = event.target.value
                            updateTextDraft(nextValue)
                          }}
                          className="min-h-32 w-full grow resize-y rounded-xl border border-[#c1d7eb] bg-white px-3 py-2 text-base leading-relaxed text-[#0F2854] outline-none focus:ring-2 focus:ring-[#4988C4]/30 disabled:opacity-60"
                        />
                        {isWritingQuestion ? (
                          <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-slate-600">
                            <span role="status">{submitted[turnKey] ? 'Đã nộp câu trả lời' :
                              essayState?.text !== draft ? (draft ? 'Bản nháp có thể chỉnh sửa' : 'Tự động lưu khi nhập') :
                              essayState.status === 'saving' ? 'Đang lưu…' : essayState.status === 'failed'
                                ? 'Chưa lưu được lên máy chủ. Hãy thử lại.' : 'Đã lưu bản nháp'}</span>
                            {!submitted[turnKey] && <button type="button" data-space-ignore="true"
                              className="rounded-lg border border-blue-300 bg-white px-3 py-2 font-semibold text-[#1C4D8D] disabled:opacity-50"
                              disabled={isInteractionLocked || leaving || !secondsLeft || !draft.trim() || essayState?.status === 'saving'}
                              onClick={() => saveEssay(turnKey, draft)}>Lưu bài luận</button>}
                          </div>
                        ) : <p className="text-xs text-[#1E3A5F]">Đáp án tự động lưu nháp khi bạn chuyển câu hoặc nộp bài.</p>}
                      </div>
                    )
                  })()}

                  {!wordMode && showFirstMic && (
                    <div className="flex grow flex-col items-center justify-center gap-2 py-1">
                      <RecordingMicButton
                        recording={isRecordingNow}
                        processing={isTranscribing}
                        elapsedLabel={formatClock(recordingSeconds)}
                        level={recorder.inputLevel}
                        spectrum={recorder.inputSpectrum}
                        disabled={
                          busy ||
                          isHeldByLecturer ||
                          isStartingRecording ||
                          isTranscribing ||
                          (!isRecordingNow && secondsLeft <= 0)
                        }
                        onClick={toggleRecording}
                      />
                      {!isTranscribing && (
                        <p className="text-center text-sm font-bold text-[#0F2854]">
                          {isRecordingNow
                            ? 'Nhấn để dừng ghi âm'
                            : currentTurn.followUpIndex > 0
                              ? `Nhấn để ghi âm câu trả lời phụ #${currentTurn.followUpIndex}`
                              : 'Nhấn để bắt đầu ghi âm'}
                        </p>
                      )}
                      {!isRecordingNow && !isTranscribing && (
                        <p className="text-center text-xs leading-relaxed text-[#1E3A5F]">
                          Nhấn nút hoặc phím{' '}
                          <kbd className="rounded bg-[#F4FBFD] px-1.5 py-0.5 font-bold text-[#0F2854]">Space</kbd>{' '}
                          để bật/tắt. Dừng ghi âm để hệ thống nhận diện giọng nói.
                        </p>
                      )}
                    </div>
                  )}

                  <span role="status" className="sr-only">
                    {isTranscribing ? 'Đang nhận diện giọng nói' : ''}
                  </span>

                  {!wordMode && showTranscript && (
                    <div className="flex grow flex-col gap-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <label htmlFor="in-class-transcript" className="text-sm font-semibold text-[#0F2854]">
                          {currentTurn.followUpIndex > 0
                            ? `Nội dung câu trả lời phụ #${currentTurn.followUpIndex}`
                            : 'Nội dung trả lời để kiểm tra và chỉnh sửa'}
                        </label>
                        {!submitted[turnKey] &&
                          secondsLeft > 0 && (
                            <button
                              type="button"
                              data-space-ignore="true"
                              onClick={beginReRecord}
                              disabled={busy || isHeldByLecturer || isStartingRecording || isTranscribing}
                              className="ml-auto inline-flex min-h-10 w-fit shrink-0 items-center gap-2 rounded-xl border border-[#4988C4] bg-white px-3.5 text-sm font-bold text-[#1C4D8D] transition enabled:hover:-translate-y-0.5 enabled:hover:border-[#1C4D8D] enabled:hover:bg-[#E7F3FB] enabled:hover:shadow-[0_8px_16px_rgba(15,40,84,0.14)] disabled:opacity-50 motion-reduce:transform-none"
                            >
                              <Mic className="size-4" aria-hidden="true" />
                              Ghi âm lại
                            </button>
                          )}
                      </div>
                        <textarea
                          id="in-class-transcript"
                          readOnly={transcriptLocked}
                          aria-describedby="in-class-transcript-hint"
                          ref={transcriptAreaRef}
                          data-transcript-fit
                          data-space-ignore="true"
                          rows={4}
                          value={draft}
                          disabled={
                            isRecordingNow ||
                            isStartingRecording ||
                            isTranscribing ||
                            isHeldByLecturer ||
                            submitted[turnKey] ||
                            busy ||
                            secondsLeft <= 0 ||
                            reRecording
                          }
                          onChange={(event) => {
                            if (transcriptLocked || (question.transcriptBufferSeconds != null && Date.now() >= editUntil)) return
                            fitTranscriptTextarea(event.currentTarget)
                            const nextValue = event.target.value
                            const nextDrafts = { ...draftsRef.current, [turnKey]: nextValue }
                            draftsRef.current = nextDrafts
                            setDrafts(nextDrafts)
                          }}
                          className="min-h-[112px] w-full grow resize-y rounded-2xl border border-[#4988C4] bg-white px-3.5 py-3 text-[15px] leading-7 text-[#0F2854] outline-none focus:ring-2 focus:ring-[#4988C4]/30 disabled:opacity-60"
                        />

                      <p id="in-class-transcript-hint" className="text-xs leading-relaxed text-[#1E3A5F]">
                        {transcriptLocked ? 'Chỉ đọc. Bạn có thể ghi âm lại trước khi gửi.'
                            : 'Nội dung chỉnh sửa được lưu khi chuyển câu hoặc nộp bài.'}
                      </p>
                    </div>
                  )}

                      {reRecording && (
                        <div className="flex grow flex-col items-center justify-center gap-2 pt-1">
                          <RecordingMicButton
                            recording={isRecordingNow}
                            processing={isTranscribing}
                            elapsedLabel={formatClock(recordingSeconds)}
                            level={recorder.inputLevel}
                            spectrum={recorder.inputSpectrum}
                            disabled={
                              busy ||
                              isHeldByLecturer ||
                              isStartingRecording ||
                              isTranscribing ||
                              (!isRecordingNow && secondsLeft <= 0)
                            }
                            onClick={toggleRecording}
                          />
                          {!isTranscribing && (
                            <p className="text-center text-sm font-bold text-[#0F2854]">
                              {isRecordingNow ? 'Nhấn để dừng ghi âm' : 'Ghi âm lại câu trả lời'}
                            </p>
                          )}
                          {!isRecordingNow && !isTranscribing && (
                            <button
                              type="button"
                              data-space-ignore="true"
                              onClick={cancelReRecord}
                              className="text-sm font-bold text-[#1C4D8D] hover:underline"
                            >
                              Hủy ghi âm lại
                            </button>
                          )}
                        </div>
                      )}

                  {segmentWarning && (
                    <div
                      role="status"
                      aria-live="polite"
                      className="flex items-start gap-2.5 rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-2.5 text-xs font-semibold leading-relaxed text-amber-900"
                    >
                      <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-700" aria-hidden="true" />
                      <span>{segmentWarning}</span>
                    </div>
                  )}
                  <MicrophoneRecoveryBanner
                    issue={recorder.micIssue}
                    connectionState={recorder.connectionState}
                    deviceLabel={recorder.activeDeviceLabel}
                    preserveWorkNotice
                    onRetry={recorder.reconnectMicrophone}
                  />
                  {(answerError || recorder.error) && (
                    <p className="text-sm leading-relaxed text-[#9f1239]">
                      {answerError || recorder.error}
                    </p>
                  )}
                  {question && pendingFollowUpByQuestion[question.questionId] && (
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-2.5 text-xs font-semibold text-amber-900">
                      <span>Câu trả lời đã được lưu. Hệ thống đang chờ câu hỏi phụ cho câu này.</span>
                      <button
                        type="button"
                        data-space-ignore="true"
                        disabled={isRetryingFollowUp || busy || isHeldByLecturer}
                        onClick={() => void retryPendingFollowUp()}
                        className="inline-flex min-h-8 items-center gap-1.5 rounded-lg border border-amber-600 bg-white px-3 text-xs font-bold text-amber-800 hover:bg-amber-100 disabled:opacity-50"
                      >
                        {isRetryingFollowUp ? 'Đang tải câu hỏi phụ...' : 'Thử tải lại câu hỏi phụ'}
                      </button>
                    </div>
                  )}

                </div>
              </ExamWorkspace>
              <div className="exam-session-actions flex flex-wrap items-center justify-between gap-2">
                <button
                  type="button"
                  data-space-ignore="true"
                  onClick={() => selectQuestion(questionIndex - 1)}
                  disabled={questionIndex <= 0 || outsidePart(questionIndex - 1) || isInteractionLocked || secondsLeft <= 0}
                  className="inline-flex min-h-10 items-center gap-2 rounded-xl border border-[#4988C4] bg-white px-4 text-sm font-bold text-[#0F2854] shadow-[0_3px_8px_rgba(23,48,96,0.05)] enabled:hover:-translate-y-0.5 enabled:hover:border-[#4988C4] disabled:opacity-40 motion-reduce:transform-none"
                >
                  <ArrowLeft className="size-4" />
                  Câu trước
                </button>
                <div className="flex flex-wrap items-center justify-end gap-2">
                  {!isLast && currentTurn.followUpIndex > 0 && !draft.trim() && !submitted[turnKey] && (
                    <button
                      type="button"
                      data-space-ignore="true"
                      onClick={() => selectQuestion(questionIndex + 1)}
                      disabled={isInteractionLocked || secondsLeft <= 0}
                      className="inline-flex min-h-10 items-center gap-2 rounded-xl border border-[#4988C4] bg-white px-4 text-sm font-bold text-[#0F2854] shadow-[0_3px_8px_rgba(23,48,96,0.05)] enabled:hover:-translate-y-0.5 enabled:hover:border-[#4988C4] disabled:opacity-40 motion-reduce:transform-none"
                    >
                      Bỏ qua câu phụ
                      <ArrowRight className="size-4" />
                    </button>
                  )}
                  {(!isLast || hasNextSubItem) && currentTurn.followUpIndex === 0 && !draft.trim() && !submitted[turnKey] && (
                    <button
                      type="button"
                      data-space-ignore="true"
                      onClick={() => {
                        cancelActiveRecorder()
                        setReRecording(false)
                        setSegmentWarning('')
                        if (hasNextSubItem && question) {
                          const nextItem = subItems[activeSubItemIndex + 1]
                          if (nextItem) {
                            setSelectedItemIdByQuestion((current) => ({
                              ...current,
                              [question.questionId]: nextItem.id,
                            }))
                            return
                          }
                        }
                        setQuestionIndex((current) => current + 1)
                      }}
                      disabled={isInteractionLocked || secondsLeft <= 0}
                      className="inline-flex min-h-10 items-center gap-2 rounded-xl border border-[#4988C4] bg-white px-4 text-sm font-bold text-[#0F2854] shadow-[0_3px_8px_rgba(23,48,96,0.05)] enabled:hover:-translate-y-0.5 enabled:hover:border-[#4988C4] disabled:opacity-40 motion-reduce:transform-none"
                    >
                      {hasNextSubItem ? 'Bỏ qua ý' : 'Bỏ qua'}
                      <ArrowRight className="size-4" />
                    </button>
                  )}
                  {(!isLast || hasNextSubItem) && (Boolean(draft.trim()) || submitted[turnKey]) && (
                    <button
                      type="button"
                      data-space-ignore="true"
                      onClick={() => void goNext()}
                      disabled={isInteractionLocked || secondsLeft <= 0}
                      className="inline-flex min-h-10 items-center gap-2 rounded-xl bg-[#1C4D8D] px-5 text-sm font-bold text-white shadow-[0_8px_16px_rgba(36,94,234,0.22)] transition duration-200 enabled:hover:-translate-y-0.5 enabled:hover:bg-[#0F2854] enabled:hover:shadow-[0_12px_22px_rgba(15,40,84,0.28)] disabled:opacity-40 motion-reduce:transform-none"
                    >
                      {busy
                        ? 'Đang lưu...'
                        : hasNextSubItem
                          ? 'Ý tiếp theo'
                          : hasPendingFollowUpTurns && !submitted[turnKey]
                            ? `Gửi & Câu phụ (${currentTurn.followUpIndex + 1}/${maxFollowUps})`
                            : 'Câu tiếp'}
                      <ArrowRight className="size-4" />
                    </button>
                  )}
                  {isLast && !hasNextSubItem && shouldRequestFollowUp && (
                    <button
                      type="button"
                      data-space-ignore="true"
                      onClick={() => void submitCurrent()}
                      disabled={isInteractionLocked || secondsLeft <= 0}
                      className="inline-flex min-h-10 items-center gap-2 rounded-xl bg-[#1C4D8D] px-5 text-sm font-bold text-white shadow-[0_8px_16px_rgba(36,94,234,0.22)] transition duration-200 enabled:hover:-translate-y-0.5 enabled:hover:bg-[#0F2854] enabled:hover:shadow-[0_12px_22px_rgba(15,40,84,0.28)] disabled:opacity-40 motion-reduce:transform-none"
                    >
                      Gửi & Câu phụ
                    </button>
                  )}
                  <button
                    type="button"
                    data-space-ignore="true"
                    onClick={() => setConfirmSubmit(true)}
                    disabled={leaving || (secondsLeft > 0 ? isInteractionLocked : busy || partBusy || isHeldByLecturer)}
                    className={
                      isSubmitPrimary
                        ? 'inline-flex min-h-10 items-center justify-center rounded-xl bg-[#1C4D8D] px-5 text-sm font-bold text-white shadow-[0_8px_16px_rgba(36,94,234,0.22)] transition duration-200 enabled:hover:-translate-y-0.5 enabled:hover:bg-[#0F2854] enabled:hover:shadow-[0_12px_22px_rgba(15,40,84,0.28)] disabled:opacity-40 motion-reduce:transform-none'
                        : 'inline-flex min-h-10 items-center justify-center rounded-xl border border-[#4988C4] bg-white px-5 text-sm font-bold text-[#0F2854] shadow-[0_3px_8px_rgba(23,48,96,0.05)] transition duration-200 enabled:hover:-translate-y-0.5 enabled:hover:border-[#1C4D8D] enabled:hover:bg-[#F4FBFD] disabled:opacity-40 motion-reduce:transform-none'
                    }
                  >
                    {beforeLastPart ? 'Chuyển phần' : secondsLeft === 0 ? 'Thử nộp lại' : 'Nộp bài'}
                  </button>
                </div>
              </div>
            </section>
          )
        )}
      </main>
      {skipTarget !== null && !isInteractionLocked && secondsLeft > 0 && !outsidePart(skipTarget) && (
        <ConfirmDialog
          title="Bỏ qua câu hỏi phụ?"
          compact
          tone="warning"
          confirmLabel="Bỏ qua câu phụ"
          cancelLabel="Ở lại"
          onCancel={() => setSkipTarget(null)}
          onConfirm={() => { setSkipTarget(null); selectQuestion(skipTarget, true) }}
          message="Câu phụ chưa trả lời sẽ không được tính điểm nếu bạn nộp bài ngay."
        />
      )}
      {(confirmSubmit || (!beforeLastPart && blocker.state === 'blocked')) && (
        <ExamActionDialog
          mode={beforeLastPart ? 'advance' : blocker.state === 'blocked' ? 'submitLeave' : 'submit'}
          title={beforeLastPart ? 'Chuyển sang phần tiếp theo?' : blocker.state === 'blocked' ? 'Nộp bài và thoát phòng?' : 'Xác nhận nộp bài'}
          confirmLabel={beforeLastPart ? 'Chuyển phần' : blocker.state === 'blocked' ? 'Nộp và thoát' : 'Nộp bài'}
          scope={beforeLastPart ? 'Phần ' + activePart?.partOrder : 'Toàn bài'}
          busy={busy || leaving || partBusy}
          items={questions.flatMap((q, i) => beforeLastPart && outsidePart(i) ? [] : [{
            number: i + 1, section: q.partTitle || (q.partOrder ? 'Phần ' + q.partOrder : 'Câu chưa lưu'),
            state: isQuestionSaved(q) ? 'saved' as const : !outsidePart(i) && isQuestionAnsweredOrDrafted(q) ? 'draft' as const : 'missing' as const,
            jump: outsidePart(i) || isInteractionLocked || !secondsLeft ? undefined : () => selectQuestion(i, true),
          }])}
          warnings={[
            ...warnings,
            ...(missingWords ? ['Còn ' + missingWords + ' ô chưa ghi âm.'] : []),
            ...(Object.keys(words.clips).length ? ['Các ô đã ghi âm sẽ được gửi và khóa khi tiếp tục.'] : []),
          ]}
          onConfirm={beforeLastPart ? advance : blocker.state === 'blocked' ? submitAndLeave : finish}
          onCancel={() => {
            setConfirmSubmit(false)
            if (blocker.state === 'blocked') {
              persistDraftsRef.current()
              blocker.reset()
            }
          }}
        />
      )}
      {remoteCloseWarning && (
        <ConfirmDialog
          title={remoteCloseWarning.title}
          compact
          tone="warning"
          confirmLabel="Đã hiểu, về danh sách ca"
          onConfirm={() => {
            const remainingCount = remoteCloseWarning.failedQuestions.length
            setRemoteCloseWarning(null)
            clearInClassExamSession()
            navigate('/in-class-exam', {
              replace: true,
              state: {
                notice: `${remainingCount} câu trả lời chưa kịp gửi lên máy chủ do ca thi đã kết thúc. Bản nháp vẫn được giữ cục bộ trên trình duyệt này.`,
              },
            })
          }}
        >
          <div className="space-y-2 text-sm leading-5 text-[#1E3A5F]">
            <p className="wrap-anywhere">{remoteCloseWarning.message}</p>
            <div className="rounded-xl bg-amber-50 px-3 py-2 text-amber-950">
              <p className="font-semibold">Chưa gửi được {remoteCloseWarning.failedQuestions.length} câu</p>
              <ul className="mt-1 flex flex-wrap gap-1.5">
                {remoteCloseWarning.failedQuestions.map((label) => (
                  <li key={label} className="wrap-anywhere rounded-md border border-amber-200 bg-white px-2 py-0.5 text-xs">{label}</li>
                ))}
              </ul>
            </div>
            <p className="text-xs leading-relaxed text-[#1E3A5F]">
              Bản nháp vẫn còn trên trình duyệt này để bạn đối chiếu hoặc báo giảng viên.
            </p>
          </div>
        </ConfirmDialog>
      )}
    </>
  )
}
