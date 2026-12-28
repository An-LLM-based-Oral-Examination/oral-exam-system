import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Award,
  Clock3,
  LoaderCircle,
  LockKeyhole,
  Mic,
  Settings,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react'
import { ENGLISH_STT_HINT } from '@/lib/speechCourseLanguage'
import { shouldIgnoreSpaceShortcut } from '@/lib/keyboardShortcuts'
import {
  classifySegmentError,
  summarizeSegmentOutcomes,
  type SttSegmentOutcome,
} from '@/lib/sttSegments'
import { cn } from '@/lib/utils'
import {
  isVoiceOnlyModeError,
  normalizeExamInputMode,
  VOICE_ONLY_MODE_ERROR_MESSAGE,
} from '@/lib/examInputMode'
import { renderTtsFormattedPrompt } from '@/lib/ttsPromptFormat'
import {
  checkTranscriptRevision,
  isLikelySilentOrInvalidTranscript,
  looksLikeQuestionEcho,
} from '@/lib/transcriptGuards'
import { lockBodyScroll } from '@/design/bodyScrollLock'
import { DialogFooter, FormDialog } from '@/design/overlays'
import { ds } from '@/design/system'
import { EmptyState } from '@/components/common/EmptyState'
import { ConfirmDialog } from '@/design/ConfirmDialog'
import { toast } from '@/components/common/toastStore'
import { MockExamScorecard } from '@/components/mock-exam/MockExamScorecard'
import { AutoFitQuestionText } from '@/components/question/AutoFitQuestionText'
import { QuestionImage } from '@/components/question/QuestionImage'
import { useAudioRecorder } from '@/hooks/useAudioRecorder'
import { MicrophoneRecoveryBanner } from '@/components/audio/MicrophoneRecoveryBanner'
import { RecordingMicButton } from '@/components/audio/RecordingMicButton'
import {
  getMockExamErrorDetail,
  getMockExamErrorStatus,
  mockExamService,
} from '@/services/mockExam.service'
import {
  getTtsVoiceForCourse,
  isSpeechPlaybackCancellation,
  playNaturalSpeech,
  stopSpeechPlayback,
  transcribeSpeech,
  type SpeechTranscriptionResponse,
} from '@/services/speech.service'
import type {
  MockExamActiveFollowUp,
  MockExamScorecard as MockExamScorecardData,
  StoredMockExamAnswer,
  StoredMockExamSession,
} from '@/types/mockExam.types'
import {
  clearMockExamSession,
  getMockExamMonotonicNowMs,
  readMockExamQueuedFollowUp,
  readMockExamSessionById,
  saveMockExamQueuedFollowUp,
  resolveInitialMockExamSeconds,
  saveMockExamAnswer,
  saveMockExamSession,
} from '@/utils/mockExamSessionStorage'
import { readDevicePreferences, updateDevicePreferences } from '@/utils/devicePreferences'

type RoomPhase = 'exam' | 'submitting-exam' | 'scorecard'

/** Đang ghi âm lại đáp án nào khi xem lại (null = lần ghi đầu / chưa mở mic). */
type ReRecordTarget =
  { kind: 'main'; questionId: string } | { kind: 'followUp'; answerId: string; questionId: string }

interface ExamWarning {
  title: string
  message: string
  confirmLabel: string
  cancelLabel?: string
  tone: 'warning' | 'danger'
}

interface ExamRuntime {
  phase: RoomPhase
  questionId: string
  audioBlob: Blob | null
  recordedSeconds: number
  answers: Record<string, StoredMockExamAnswer>
}

function formatClock(totalSeconds: number) {
  const minutes = Math.floor(totalSeconds / 60)
  const seconds = totalSeconds % 60
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`
}

/** Cao theo nội dung: tối thiểu 4 dòng (~112px), tự giãn tối đa 9 dòng; vượt thì scroll. */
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

function difficultyLabel(difficulty: string) {
  if (difficulty === 'easy') return 'Dễ'
  if (difficulty === 'medium') return 'Trung bình'
  if (difficulty === 'hard') return 'Khó'
  return difficulty
}

function bloomLevelLabel(level?: string | null) {
  const normalized = level?.trim().toLowerCase()
  if (normalized === 'remember') return 'Nhớ'
  if (normalized === 'understand') return 'Hiểu'
  if (normalized === 'apply') return 'Vận dụng'
  if (normalized === 'analyze') return 'Phân tích'
  if (normalized === 'evaluate') return 'Đánh giá'
  if (normalized === 'create') return 'Sáng tạo'
  return level?.trim() || ''
}


function buildVocabularyHint(
  _question?: { title?: string; content?: string } | null,
  courseCode?: string | null,
  courseName?: string | null,
  englishStt?: boolean,
): string | undefined {
  if (englishStt) return ENGLISH_STT_HINT
  void _question
  const parts = [courseCode?.trim(), courseName?.trim()].filter((part): part is string =>
    Boolean(part),
  )
  return parts.length > 0 ? parts.join(' - ').slice(0, 160).trim() : undefined
}

function initialQuestionIndex(session: StoredMockExamSession) {
  if (session?.activeFollowUp?.questionId) {
    const activeIdx = session.questions.findIndex(
      (q) => q.id === session.activeFollowUp!.questionId,
    )
    if (activeIdx >= 0) return activeIdx
  }
  const queuedQuestionId = readMockExamQueuedFollowUp(session.sessionId)?.questionId
  if (queuedQuestionId) {
    const queuedIdx = session.questions.findIndex((q) => q.id === queuedQuestionId)
    if (queuedIdx >= 0) return queuedIdx
  }
  const answeredIds = new Set(session.answers.map((answer) => answer.questionId))
  const firstUnanswered = session.questions.findIndex((question) => !answeredIds.has(question.id))
  if (firstUnanswered >= 0) return firstUnanswered
  return Math.max(0, session.questions.length - 1)
}

function initialFurthestIndex(session: StoredMockExamSession) {
  const start = initialQuestionIndex(session)
  let maxAnswered = -1
  for (let index = 0; index < session.questions.length; index += 1) {
    const question = session.questions[index]
    if (session.answers.some((answer) => answer.questionId === question.id)) {
      maxAnswered = index
    }
  }
  const stored =
    typeof session.furthestQuestionIndex === 'number' &&
    Number.isFinite(session.furthestQuestionIndex)
      ? Math.max(
          0,
          Math.min(session.questions.length - 1, Math.floor(session.furthestQuestionIndex)),
        )
      : -1
  return Math.max(0, start, maxAnswered, stored)
}

export function MockExamSessionPage() {
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const sessionId = searchParams.get('session')
  const [session, setSession] = useState<StoredMockExamSession | null>(() =>
    sessionId ? readMockExamSessionById(sessionId) : null,
  )
  const [isRestoring, setIsRestoring] = useState(() => Boolean(sessionId))
  const [restoreError, setRestoreError] = useState('')

  useEffect(() => {
    if (!sessionId) return

    let cancelled = false
    // isRestoring đã true từ initial state — chỉ gọi API, cập nhật state trong callback.
    void mockExamService
      .resumeSession(sessionId)
      .then((resumed) => {
        if (cancelled) return
        const existingLocal = readMockExamSessionById(sessionId)
        const existingByAnswerId = new Map(
          (existingLocal?.answers ?? []).map((item) => [item.answerId, item]),
        )
        const existingMainByQuestionId = new Map(
          (existingLocal?.answers ?? [])
            .filter((item) => !item.isFollowUp)
            .map((item) => [item.questionId, item]),
        )
        const mergedAnswers = resumed.answers.map((answer) => {
          const prev =
            existingByAnswerId.get(answer.answerId) ??
            (!answer.isFollowUp ? existingMainByQuestionId.get(answer.questionId) : undefined)
          const preservedInitial = prev?.initialTranscript?.trim()
          return preservedInitial && !answer.initialTranscript
            ? { ...answer, initialTranscript: preservedInitial }
            : answer
        })
        const stored: StoredMockExamSession = {
          ...resumed,
          examInputMode: normalizeExamInputMode(
            resumed.examInputMode ?? existingLocal?.examInputMode,
          ),
          answers: mergedAnswers,
          activeFollowUp: resumed.activeFollowUp ?? null,
          ...(typeof existingLocal?.furthestQuestionIndex === 'number'
            ? { furthestQuestionIndex: existingLocal.furthestQuestionIndex }
            : {}),
        }
        saveMockExamSession(stored)
        setSession(stored)
      })
      .catch((error: unknown) => {
        if (cancelled) return
        const errStatus = getMockExamErrorStatus(error)
        const detail = getMockExamErrorDetail(error, '')
        if (errStatus === 410 || (errStatus === 409 && /ca thi này đã kết thúc/i.test(detail))) {
          clearMockExamSession(sessionId)
          toast.info('Ca thi thử đã kết thúc. Bạn có thể theo dõi kết quả trong lịch sử.')
          navigate('/mock-exam', { replace: true })
          return
        }
        if (errStatus === 404 || errStatus === 409 || errStatus === 410) {
          clearMockExamSession(sessionId)
        }
        setSession(null)
        setRestoreError(
          getMockExamErrorDetail(
            error,
            'Không thể khôi phục ca thi. Ca có thể đã hết hạn hoặc đã nộp.',
          ),
        )
      })
      .finally(() => {
        if (!cancelled) setIsRestoring(false)
      })

    return () => {
      cancelled = true
    }
  }, [navigate, sessionId])

  if (!sessionId) return <MissingSession message="Thiếu mã ca thi trên đường dẫn." />
  if (isRestoring) {
    return (
      <div className="flex min-h-dvh items-center justify-center bg-white px-4 text-[#0F2854]">
        <div className="flex items-center gap-2 text-sm font-semibold text-[#1E3A5F]">
          <LoaderCircle className="size-4 animate-spin" />
          Đang khôi phục ca thi…
        </div>
      </div>
    )
  }
  if (!session) {
    return (
      <MissingSession
        message={
          restoreError ||
          'Không tìm thấy ca thi đang mở. Hãy quay lại phòng chờ để tiếp tục hoặc tạo ca mới.'
        }
      />
    )
  }
  return <MockExamRoom session={session} />
}

function MissingSession({ message }: { message?: string }) {
  return (
    <div className="flex min-h-dvh items-center justify-center bg-white px-4 text-[#0F2854]">
      <EmptyState className="w-full max-w-md" icon={Clock3} title="Không tìm thấy ca thi đang mở"
        description={message || 'Ca thi chỉ được khôi phục trên trình duyệt đã bắt đầu bài. Hãy quay lại phòng chờ để tạo ca mới.'}
        action={
        <Link
          to="/mock-exam"
          className={ds.primaryButton}
        >
          <ArrowLeft className="size-4" /> Về phòng chờ
        </Link>
        }
      />
    </div>
  )
}

function MockExamRoom({ session }: { session: StoredMockExamSession }) {
  const navigate = useNavigate()
  const segmentPromisesRef = useRef<Array<Promise<SttSegmentOutcome>>>([])
  const lastSegmentBlobRef = useRef<Blob | null>(null)
  const vocabularyHintRef = useRef<string | undefined>(undefined)
  const handleRecorderSegment = useCallback((segmentBlob: Blob) => {
    lastSegmentBlobRef.current = segmentBlob
    const promise: Promise<SttSegmentOutcome> = transcribeSpeech(segmentBlob, {
      vocabularyHint: vocabularyHintRef.current,
    })
      .then((result): SttSegmentOutcome => ({
        transcript: result.transcript,
        confidenceScore: result.confidenceScore,
        provider: result.provider,
        usedFallback: result.usedFallback,
        isSilence: false,
        failed: false,
      }))
      .catch(classifySegmentError)
    segmentPromisesRef.current.push(promise)
  }, [])
  const {
    isRecording,
    inputLevel,
    inputSpectrum,
    startRecording,
    stopRecording,
    getLastTailBlob,
    error: recorderError,
    micIssue: recorderMicIssue,
    connectionState: recorderConnectionState,
    activeDeviceLabel: recorderDeviceLabel,
    reconnectMicrophone,
  } = useAudioRecorder({
    segmentDurationMs: 20_000,
    onSegment: handleRecorderSegment,
    monitorInputLevel: true,
    preserveFullTurnAudio: true,
  })
  const [phase, setPhase] = useState<RoomPhase>('exam')
  const [forcedVoiceOnly, setForcedVoiceOnly] = useState(false)
  const isVoiceOnly =
    forcedVoiceOnly || normalizeExamInputMode(session.examInputMode) === 'VoiceOnly'
  const isVoiceOnlyRef = useRef(isVoiceOnly)
  useEffect(() => {
    isVoiceOnlyRef.current = isVoiceOnly
  }, [isVoiceOnly])
  const [questionIndex, setQuestionIndex] = useState(() => initialQuestionIndex(session))
  const [furthestIndex, setFurthestIndex] = useState(() => initialFurthestIndex(session))
  const clockAnchorRef = useRef<{
    sessionKey: string
    remainingSeconds: number
    perfMs: number
    wallMs: number | null
  }>({
    sessionKey: `${session.sessionId}:${session.expiresAt}`,
    remainingSeconds: resolveInitialMockExamSeconds(session),
    perfMs: getMockExamMonotonicNowMs(),
    wallMs: null,
  })
  const [secondsLeft, setSecondsLeft] = useState(() => resolveInitialMockExamSeconds(session))
  const [activeFollowUp, setActiveFollowUp] = useState<MockExamActiveFollowUp | null>(
    () => session.activeFollowUp ?? null,
  )
  /** Câu phụ tiếp theo (đã tạo phía BE) — chỉ mở sau khi SV chỉnh transcript câu phụ hiện tại. */
  const [queuedFollowUp, setQueuedFollowUp] = useState<MockExamActiveFollowUp | null>(() => {
    const storedQueued = readMockExamQueuedFollowUp(session.sessionId)
    if (
      storedQueued &&
      session.activeFollowUp?.answerId &&
      storedQueued.answerId === session.activeFollowUp.answerId
    ) {
      saveMockExamQueuedFollowUp(session.sessionId, null)
      return null
    }
    return storedQueued
  })
  const queuedFollowUpRef = useRef<MockExamActiveFollowUp | null>(queuedFollowUp)
  /** Xem lại: mic chỉ mở dưới đúng câu (chính / phụ) được chọn ghi lại. */
  const [reRecordTarget, setReRecordTarget] = useState<ReRecordTarget | null>(null)
  const reRecordTargetRef = useRef<ReRecordTarget | null>(null)
  const [answers, setAnswers] = useState<Record<string, StoredMockExamAnswer>>(() =>
    Object.fromEntries(
      session.answers
        .filter((answer) => !answer.isFollowUp)
        .map((answer) => [answer.questionId, answer]),
    ),
  )
  const [drafts, setDrafts] = useState<Record<string, string>>(() =>
    Object.fromEntries(
      session.answers
        .filter((answer) => !answer.isFollowUp)
        .map((answer) => [answer.questionId, answer.transcript]),
    ),
  )
  const [followUpAnswers, setFollowUpAnswers] = useState<Record<string, StoredMockExamAnswer>>(() =>
    Object.fromEntries(
      session.answers
        .filter((answer) => answer.isFollowUp && answer.answerId)
        .map((answer) => [answer.answerId, answer]),
    ),
  )
  const [followUpDrafts, setFollowUpDrafts] = useState<Record<string, string>>(() =>
    Object.fromEntries(
      session.answers
        .filter((answer) => answer.isFollowUp && answer.answerId)
        .map((answer) => [answer.answerId, answer.transcript]),
    ),
  )
  const draftsRef = useRef(drafts)
  const answersRef = useRef<Record<string, StoredMockExamAnswer>>(
    Object.fromEntries(
      session.answers
        .filter((answer) => !answer.isFollowUp)
        .map((answer) => [answer.questionId, answer]),
    ),
  )
  const followUpDraftsRef = useRef(followUpDrafts)
  const followUpAnswersRef = useRef(followUpAnswers)
  const activeFollowUpRef = useRef(activeFollowUp)
  /** Cache đề câu phụ theo answerId — tránh mất promptText khi xem lại. */
  const [followUpPromptByAnswerId, setFollowUpPromptByAnswerId] = useState<Record<string, string>>(
    () => {
      const init: Record<string, string> = Object.fromEntries(
        session.answers
          .filter((answer) => answer.isFollowUp && answer.answerId && answer.promptText?.trim())
          .map((answer) => [answer.answerId, answer.promptText!.trim()]),
      )
      if (session.activeFollowUp?.answerId && session.activeFollowUp.prompt?.trim()) {
        init[session.activeFollowUp.answerId] = session.activeFollowUp.prompt.trim()
      }
      const storedQueued = queuedFollowUp ?? readMockExamQueuedFollowUp(session.sessionId)
      if (storedQueued?.answerId && storedQueued.prompt?.trim()) {
        init[storedQueued.answerId] = storedQueued.prompt.trim()
      }
      return init
    },
  )
  const followUpPromptByAnswerIdRef = useRef(followUpPromptByAnswerId)
  const draftSaveTimerRef = useRef<number | null>(null)
  const draftPersistChainRef = useRef<Promise<unknown>>(Promise.resolve())
  const enqueueDraftPersist = useCallback(<T,>(task: () => Promise<T>): Promise<T> => {
    const next = draftPersistChainRef.current.then(task, task)
    draftPersistChainRef.current = next.catch(() => undefined)
    return next
  }, [])
  const transcriptAreaRef = useRef<HTMLTextAreaElement | null>(null)
  const transcriptFitRootRef = useRef<HTMLElement | null>(null)
  const [audioBlob, setAudioBlob] = useState<Blob | null>(null)
  const [recordedSeconds, setRecordedSeconds] = useState(0)
  const [recordingSeconds, setRecordingSeconds] = useState(0)
  const [isSendingAnswer, setIsSendingAnswer] = useState(false)
  const [isLeaving, setIsLeaving] = useState(false)
  const [answerError, setAnswerError] = useState('')
  const [segmentWarning, setSegmentWarning] = useState('')
  const [submitError, setSubmitError] = useState('')
  const [scorecard, setScorecard] = useState<MockExamScorecardData | null>(null)
  const [autoRead, setAutoRead] = useState(() => readDevicePreferences().autoReadQuestions)
  const [isReadingQuestion, setIsReadingQuestion] = useState(false)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [warning, setWarning] = useState<ExamWarning | null>(null)
  const warningResolveRef = useRef<((confirmed: boolean) => void) | null>(null)
  const warningOpenRef = useRef(false)
  const urgentWarnedRef = useRef(false)
  const speechRequestRef = useRef(0)
  const playbackUrlRef = useRef<string | null>(null)
  const recordingSecondsRef = useRef(0)
  const finalizeLock = useRef(false)
  const pendingFinalizeReasonRef = useRef<'manual' | 'timeout' | null>(null)
  const didAutoSubmit = useRef(false)
  const stopPromiseRef = useRef<Promise<Blob> | null>(null)
  const holdWantedRef = useRef(false)
  const recorderLiveRef = useRef(false)
  const inHoldChain = useRef(false)
  const sendingRef = useRef(false)
  const forceSubmitRef = useRef(false)
  const closingRef = useRef(false)
  const holdChainRef = useRef(Promise.resolve())
  const applyHoldRef = useRef<() => Promise<void>>(async () => {})
  const finalizeExamRef = useRef<(reason: 'manual' | 'timeout') => Promise<void>>(async () => {})
  const settingsRef = useRef<HTMLDivElement>(null)
  const runtimeRef = useRef<ExamRuntime>({
    phase: 'exam',
    questionId:
      session.questions[initialQuestionIndex(session)]?.id ?? session.questions[0]?.id ?? '',
    audioBlob: null,
    recordedSeconds: 0,
    answers: Object.fromEntries(
      session.answers
        .filter((answer) => !answer.isFollowUp)
        .map((answer) => [answer.questionId, answer]),
    ),
  })

  const rememberFollowUpPrompt = useCallback((answerId: string, prompt: string) => {
    const trimmed = prompt.trim()
    if (!answerId || !trimmed) return
    setFollowUpPromptByAnswerId((current) => {
      if (current[answerId] === trimmed) return current
      const next = { ...current, [answerId]: trimmed }
      followUpPromptByAnswerIdRef.current = next
      return next
    })
  }, [])

  const updateQueuedFollowUp = useCallback(
    (next: MockExamActiveFollowUp | null) => {
      if (next?.answerId && next.prompt) {
        rememberFollowUpPrompt(next.answerId, next.prompt)
      }
      queuedFollowUpRef.current = next
      setQueuedFollowUp(next)
      saveMockExamQueuedFollowUp(session.sessionId, next)
    },
    [rememberFollowUpPrompt, session.sessionId],
  )

  const persistActiveFollowUp = useCallback(
    (next: MockExamActiveFollowUp | null) => {
      if (next?.answerId && next.prompt) {
        rememberFollowUpPrompt(next.answerId, next.prompt)
      }
      activeFollowUpRef.current = next
      setActiveFollowUp(next)
      const stored = readMockExamSessionById(session.sessionId)
      if (stored) {
        saveMockExamSession({ ...stored, activeFollowUp: next })
      }
    },
    [rememberFollowUpPrompt, session.sessionId],
  )

  const configuredBufferSeconds = useMemo(() => {
    const raw = session.transcriptBufferSeconds
    return typeof raw === 'number' && Number.isFinite(raw) && raw > 0
      ? Math.min(300, Math.max(10, Math.round(raw)))
      : 60
  }, [session.transcriptBufferSeconds])
  const [transcriptBuffer, setTranscriptBuffer] = useState<{
    questionId: string
    deadlineMs: number
  } | null>(null)
  const [bufferRemainingSeconds, setBufferRemainingSeconds] = useState<number>(0)
  const question = session.questions[questionIndex] ?? null
  const activeBufferDeadlineMs =
    !isRecording && question && transcriptBuffer?.questionId === question.id
      ? transcriptBuffer.deadlineMs
      : null
  const savedAnswer = question ? answers[question.id] : undefined
  const savedFollowUpAnswer = activeFollowUp ? followUpAnswers[activeFollowUp.answerId] : undefined
  /** Câu phụ đã trả lời của câu chính đang xem (để hiện khi quay lại). */
  const reviewedFollowUps = question
    ? Object.values(followUpAnswers)
        .filter(
          (item) =>
            item.isFollowUp &&
            item.questionId === question.id &&
            (item.transcript.trim().length > 0 ||
              (reRecordTarget?.kind === 'followUp' && reRecordTarget.answerId === item.answerId)) &&
            (!activeFollowUp || item.answerId !== activeFollowUp.answerId),
        )
        .map((item) => ({
          ...item,
          promptText: item.promptText?.trim() || followUpPromptByAnswerId[item.answerId] || null,
        }))
        .sort((left, right) => left.answeredAt.localeCompare(right.answeredAt))
    : []
  const isReviewingAnsweredMain =
    !activeFollowUp &&
    (Boolean(savedAnswer) ||
      reviewedFollowUps.length > 0 ||
      (reRecordTarget?.kind === 'main' && reRecordTarget.questionId === question?.id))
  const draft = activeFollowUp
    ? (followUpDrafts[activeFollowUp.answerId] ?? '')
    : question
      ? (drafts[question.id] ?? '')
      : ''
  const isUrgent = secondsLeft <= 60
  /** Lần ghi đầu (chưa có đáp án) — mic dùng chung phía dưới câu hỏi. */
  const isFirstRecordingPass = activeFollowUp
    ? !savedFollowUpAnswer && !isSendingAnswer
    : !savedAnswer && reviewedFollowUps.length === 0 && !isSendingAnswer
  const showFirstPassMic =
    isFirstRecordingPass ||
    (Boolean(activeFollowUp) && isSendingAnswer && !savedFollowUpAnswer) ||
    (!activeFollowUp && isSendingAnswer && !savedAnswer && !isReviewingAnsweredMain)
  const micAllowed =
    showFirstPassMic ||
    reRecordTarget !== null ||
    isRecording ||
    (isSendingAnswer && reRecordTarget !== null)
  const showMicSectionRef = useRef(micAllowed)
  const isMicOpenForMain = Boolean(
    question && reRecordTarget?.kind === 'main' && reRecordTarget.questionId === question.id,
  )
  const isMicOpenForFollowUp = (answerId: string) =>
    Boolean(reRecordTarget?.kind === 'followUp' && reRecordTarget.answerId === answerId)

  const reviewContextKey = `${question?.id ?? ''}:${activeFollowUp?.answerId ?? ''}`
  const [reviewContextSeen, setReviewContextSeen] = useState(reviewContextKey)
  if (reviewContextSeen !== reviewContextKey) {
    setReviewContextSeen(reviewContextKey)
    setReRecordTarget(null)
  }

  useEffect(() => {
    draftsRef.current = drafts
  }, [drafts])

  useEffect(() => {
    answersRef.current = answers
  }, [answers])

  useEffect(() => {
    followUpDraftsRef.current = followUpDrafts
  }, [followUpDrafts])

  useEffect(() => {
    followUpAnswersRef.current = followUpAnswers
  }, [followUpAnswers])

  useEffect(() => {
    activeFollowUpRef.current = activeFollowUp
  }, [activeFollowUp])

  useEffect(() => {
    queuedFollowUpRef.current = queuedFollowUp
  }, [queuedFollowUp])

  useEffect(() => {
    reRecordTargetRef.current = reRecordTarget
  }, [reRecordTarget])

  useEffect(() => {
    showMicSectionRef.current = micAllowed
  }, [micAllowed])

  useEffect(() => {
    followUpPromptByAnswerIdRef.current = followUpPromptByAnswerId
  }, [followUpPromptByAnswerId])

  useLayoutEffect(() => {
    const root = transcriptFitRootRef.current
    if (!root) return
    root
      .querySelectorAll<HTMLTextAreaElement>('[data-transcript-fit]')
      .forEach(fitTranscriptTextarea)
  }, [
    drafts,
    followUpDrafts,
    draft,
    isRecording,
    isSendingAnswer,
    isReviewingAnsweredMain,
    activeFollowUp?.answerId,
    question?.id,
    reviewedFollowUps.length,
    reRecordTarget,
  ])

  const replacePlayback = useCallback((blob: Blob | null) => {
    if (playbackUrlRef.current) URL.revokeObjectURL(playbackUrlRef.current)
    playbackUrlRef.current = blob ? URL.createObjectURL(blob) : null
    setAudioBlob(blob)
    runtimeRef.current.audioBlob = blob
  }, [])

  const stopReadingQuestion = useCallback(() => {
    speechRequestRef.current += 1
    stopSpeechPlayback()
    setIsReadingQuestion(false)
  }, [])

  const startReadingQuestion = useCallback(
    (content: string) => {
      const text = content.trim()
      if (!text) return

      const requestId = ++speechRequestRef.current
      setIsReadingQuestion(true)
      void playNaturalSpeech(
        text,
        getTtsVoiceForCourse(session?.courseCode, session?.courseName, text),
        0.96,
      )
        .catch((error: unknown) => {
          if (speechRequestRef.current !== requestId || isSpeechPlaybackCancellation(error)) return
          toast.warning(
            'Không thể phát giọng đọc câu hỏi lúc này. Bạn vẫn có thể đọc đề trực tiếp trên màn hình.',
          )
        })
        .finally(() => {
          if (speechRequestRef.current === requestId) setIsReadingQuestion(false)
        })
    },
    [session.courseCode, session.courseName],
  )

  const displayPrompt = activeFollowUp?.prompt ?? question?.content ?? ''
  useEffect(() => {
    vocabularyHintRef.current = question
      ? buildVocabularyHint(
          { title: question.title, content: displayPrompt || question.content },
          session.courseCode,
          session.courseName,
          session.englishStt,
        )
      : undefined
  }, [displayPrompt, question, session.courseCode, session.courseName, session.englishStt])

  const toggleReadQuestion = useCallback(() => {
    if (!displayPrompt.trim()) return
    if (isReadingQuestion) {
      stopReadingQuestion()
      return
    }
    startReadingQuestion(displayPrompt)
  }, [displayPrompt, isReadingQuestion, startReadingQuestion, stopReadingQuestion])

  const uploadAnswer = useCallback(
    async (
      questionId: string,
      file: Blob | null,
      timeTakenSeconds: number,
      transcript?: string,
      answerId?: string | null,
      isDraftOnly = false,
    ) => {
      // Luôn gắn AnswerId khi đang trả lời câu phụ — thiếu thì BE ghi đè transcript câu chính.
      // Khi chỉ lưu nháp (isDraftOnly = true), tuyệt đối không fallback sang reRecord hay activeFu.
      const activeFu = activeFollowUpRef.current
      const reRecord = reRecordTargetRef.current
      const resolvedAnswerId = isDraftOnly
        ? answerId?.trim() || null
        : answerId?.trim() ||
          (reRecord?.kind === 'followUp' && reRecord.questionId === questionId
            ? reRecord.answerId
            : null) ||
          (activeFu && activeFu.questionId === questionId ? activeFu.answerId : null) ||
          null
      const submittingFollowUp = Boolean(resolvedAnswerId)

      const response = await mockExamService.submitAnswer(session.sessionId, {
        questionId,
        answerId: resolvedAnswerId,
        file,
        timeTakenSeconds,
        transcript,
      })

      // Nếu FE đang nộp câu phụ mà BE trả về không phải follow-up → coi như lỗi binding;
      // vẫn lưu vào follow-up local, không ghi đè câu chính trên UI.
      const treatAsFollowUp = response.isFollowUp || submittingFollowUp

      if (!treatAsFollowUp) {
        const existingMain = answersRef.current[response.questionId]
        const stored: StoredMockExamAnswer = {
          questionId: response.questionId,
          transcript: response.transcript,
          initialTranscript: file
            ? response.transcript
            : (existingMain?.initialTranscript ?? existingMain?.transcript ?? response.transcript),
          timeTakenSeconds,
          answerId: response.answerId,
          answeredAt: response.answeredAt,
          isFollowUp: false,
        }
        setAnswers((current) => {
          const next = { ...current, [stored.questionId]: stored }
          runtimeRef.current.answers = next
          answersRef.current = next
          return next
        })
        setDrafts((current) => {
          if (
            isDraftOnly &&
            transcript !== undefined &&
            (current[stored.questionId] ?? '').trim() !== transcript.trim()
          ) {
            return current
          }
          const next = { ...current, [stored.questionId]: stored.transcript }
          draftsRef.current = next
          return next
        })
        saveMockExamAnswer(stored, session.sessionId)

        replacePlayback(null)
        // Xếp hàng câu phụ — chỉ mở sau khi SV chỉnh xong transcript câu chính.
        // Không ghi đè câu phụ đang mở hoặc đang xếp hàng khi response đến từ auto-save bản nháp.
        if (
          !isDraftOnly &&
          response.needsFollowUp &&
          response.followUpAnswerId &&
          response.followUpPrompt?.trim()
        ) {
          const alreadyOpen = activeFollowUpRef.current?.answerId === response.followUpAnswerId
          const alreadyAnswered = Boolean(followUpAnswersRef.current[response.followUpAnswerId])
          rememberFollowUpPrompt(response.followUpAnswerId, response.followUpPrompt)
          if (!alreadyOpen && !alreadyAnswered) {
            updateQueuedFollowUp({
              answerId: response.followUpAnswerId,
              questionId: response.questionId,
              parentAnswerId: response.answerId,
              prompt: response.followUpPrompt.trim(),
              followUpIndex: response.followUpIndex > 0 ? response.followUpIndex : 1,
              maxFollowUps:
                response.maxFollowUps > 0
                  ? response.maxFollowUps
                  : session.maxFollowUps && session.maxFollowUps > 0
                    ? session.maxFollowUps
                    : 1,
            })
          }
        }
        setReRecordTarget(null)
        return response
      }

      const followUpAnswerId = resolvedAnswerId ?? response.answerId
      const promptForAnswer =
        followUpPromptByAnswerIdRef.current[followUpAnswerId] ??
        (activeFu?.answerId === followUpAnswerId ? activeFu.prompt : null) ??
        followUpAnswersRef.current[followUpAnswerId]?.promptText ??
        null
      if (promptForAnswer) {
        rememberFollowUpPrompt(followUpAnswerId, promptForAnswer)
      }
      const existingFollowUp = followUpAnswersRef.current[followUpAnswerId]
      const storedFollowUp: StoredMockExamAnswer = {
        questionId: response.questionId,
        transcript: response.transcript,
        initialTranscript: file
          ? response.transcript
          : (existingFollowUp?.initialTranscript ??
            existingFollowUp?.transcript ??
            response.transcript),
        timeTakenSeconds,
        answerId: followUpAnswerId,
        answeredAt: response.answeredAt,
        isFollowUp: true,
        parentAnswerId: response.parentAnswerId ?? activeFu?.parentAnswerId ?? null,
        promptText: promptForAnswer,
      }
      setFollowUpAnswers((current) => {
        const next = { ...current, [storedFollowUp.answerId]: storedFollowUp }
        followUpAnswersRef.current = next
        return next
      })
      setFollowUpDrafts((current) => {
        if (
          isDraftOnly &&
          transcript !== undefined &&
          (current[storedFollowUp.answerId] ?? '').trim() !== transcript.trim()
        ) {
          return current
        }
        const next = { ...current, [storedFollowUp.answerId]: storedFollowUp.transcript }
        followUpDraftsRef.current = next
        return next
      })
      saveMockExamAnswer(storedFollowUp, session.sessionId)
      replacePlayback(null)

      if (
        !isDraftOnly &&
        response.needsFollowUp &&
        response.followUpAnswerId &&
        response.followUpPrompt?.trim()
      ) {
        // Giữ câu phụ vừa trả lời để SV chỉnh transcript; câu phụ tiếp xếp hàng.
        const alreadyOpen = activeFollowUpRef.current?.answerId === response.followUpAnswerId
        const alreadyAnswered = Boolean(followUpAnswersRef.current[response.followUpAnswerId])
        rememberFollowUpPrompt(response.followUpAnswerId, response.followUpPrompt)
        if (!alreadyOpen && !alreadyAnswered) {
          updateQueuedFollowUp({
            answerId: response.followUpAnswerId,
            questionId: response.questionId,
            parentAnswerId: response.parentAnswerId ?? response.answerId,
            prompt: response.followUpPrompt.trim(),
            followUpIndex: response.followUpIndex > 0 ? response.followUpIndex : 1,
            maxFollowUps:
              response.maxFollowUps > 0
                ? response.maxFollowUps
                : session.maxFollowUps && session.maxFollowUps > 0
                  ? session.maxFollowUps
                  : 1,
          })
        }
      } else if (!isDraftOnly) {
        if (
          !queuedFollowUpRef.current ||
          queuedFollowUpRef.current.answerId === followUpAnswerId
        ) {
          updateQueuedFollowUp(null)
        }
      }

      setReRecordTarget(null)
      return response
    },
    [rememberFollowUpPrompt, replacePlayback, session.maxFollowUps, session.sessionId, updateQueuedFollowUp],
  )

  const handleVoiceOnlyRejection = useCallback(
    (error: unknown) => {
      isVoiceOnlyRef.current = true
      setForcedVoiceOnly(true)
      const stored = readMockExamSessionById(session.sessionId)
      if (stored) {
        saveMockExamSession({ ...stored, examInputMode: 'VoiceOnly' })
      }
      setDrafts(() => {
        const next = Object.fromEntries(
          Object.entries(answersRef.current).map(([qId, ans]) => [qId, ans.transcript]),
        )
        draftsRef.current = next
        return next
      })
      setFollowUpDrafts(() => {
        const next = Object.fromEntries(
          Object.entries(followUpAnswersRef.current).map(([aId, ans]) => [aId, ans.transcript]),
        )
        followUpDraftsRef.current = next
        return next
      })
      setAnswerError(getMockExamErrorDetail(error, VOICE_ONLY_MODE_ERROR_MESSAGE))
    },
    [session.sessionId],
  )

  const persistQuestionTranscript = useCallback(
    (questionId: string) =>
      enqueueDraftPersist(async () => {
        if (isVoiceOnlyRef.current) return true
        const answer = answersRef.current[questionId]
        const nextTranscript = (draftsRef.current[questionId] ?? '').trim()
        if (!answer) return true
        if (!nextTranscript) return false
        if (nextTranscript === answer.transcript.trim()) return true
        const baseline = answer.initialTranscript ?? answer.transcript
        const revision = checkTranscriptRevision(baseline, nextTranscript)
        if (!revision.isAllowed) {
          setAnswerError(
            revision.reason ??
              'Chỉ được chỉnh sửa thuật ngữ trên nội dung đã nhận diện từ giọng nói.',
          )
          return false
        }
        try {
          await uploadAnswer(questionId, null, answer.timeTakenSeconds, nextTranscript, null, true)
        } catch (error) {
          if (isVoiceOnlyModeError(error)) {
            handleVoiceOnlyRejection(error)
            return false
          }
          throw error
        }
        return true
      }),
    [enqueueDraftPersist, handleVoiceOnlyRejection, uploadAnswer],
  )

  const persistFollowUpTranscript = useCallback(
    (answerId: string) =>
      enqueueDraftPersist(async () => {
        if (isVoiceOnlyRef.current) return true
        const answer = followUpAnswersRef.current[answerId]
        const nextTranscript = (followUpDraftsRef.current[answerId] ?? '').trim()
        if (!answer) return true
        if (!nextTranscript) return false
        if (nextTranscript === answer.transcript.trim()) return true
        const baseline = answer.initialTranscript ?? answer.transcript
        const revision = checkTranscriptRevision(baseline, nextTranscript)
        if (!revision.isAllowed) {
          setAnswerError(
            revision.reason ??
              'Chỉ được chỉnh sửa thuật ngữ trên nội dung đã nhận diện từ giọng nói.',
          )
          return false
        }
        try {
          await uploadAnswer(
            answer.questionId,
            null,
            answer.timeTakenSeconds,
            nextTranscript,
            answerId,
            true,
          )
        } catch (error) {
          if (isVoiceOnlyModeError(error)) {
            handleVoiceOnlyRejection(error)
            return false
          }
          throw error
        }
        return true
      }),
    [enqueueDraftPersist, handleVoiceOnlyRejection, uploadAnswer],
  )

  const flushDirtyTranscripts = useCallback(
    () =>
      enqueueDraftPersist(async () => {
        if (draftSaveTimerRef.current !== null) {
          window.clearTimeout(draftSaveTimerRef.current)
          draftSaveTimerRef.current = null
        }
        if (isVoiceOnlyRef.current) return
        for (const item of session.questions) {
          const answer = answersRef.current[item.id]
          const nextTranscript = (draftsRef.current[item.id] ?? '').trim()
          if (!answer || !nextTranscript || nextTranscript === answer.transcript.trim()) continue
          const baseline = answer.initialTranscript ?? answer.transcript
          const revision = checkTranscriptRevision(baseline, nextTranscript)
          if (!revision.isAllowed) {
            throw new Error(
              revision.reason ??
                'Chỉ được chỉnh sửa thuật ngữ trên nội dung đã nhận diện từ giọng nói.',
            )
          }
          try {
            await uploadAnswer(item.id, null, answer.timeTakenSeconds, nextTranscript, null, true)
          } catch (error) {
            if (isVoiceOnlyModeError(error)) {
              handleVoiceOnlyRejection(error)
            }
            throw error
          }
        }
        for (const [answerId, answer] of Object.entries(followUpAnswersRef.current)) {
          const nextTranscript = (followUpDraftsRef.current[answerId] ?? '').trim()
          if (!answer || !nextTranscript || nextTranscript === answer.transcript.trim()) continue
          const baseline = answer.initialTranscript ?? answer.transcript
          const revision = checkTranscriptRevision(baseline, nextTranscript)
          if (!revision.isAllowed) {
            throw new Error(
              revision.reason ??
                'Chỉ được chỉnh sửa thuật ngữ trên nội dung đã nhận diện từ giọng nói.',
            )
          }
          try {
            await uploadAnswer(
              answer.questionId,
              null,
              answer.timeTakenSeconds,
              nextTranscript,
              answerId,
              true,
            )
          } catch (error) {
            if (isVoiceOnlyModeError(error)) {
              handleVoiceOnlyRejection(error)
            }
            throw error
          }
        }
      }),
    [enqueueDraftPersist, handleVoiceOnlyRejection, session.questions, uploadAnswer],
  )

  const scheduleDraftPersist = useCallback(
    (questionId: string) => {
      if (isVoiceOnlyRef.current) return
      if (draftSaveTimerRef.current !== null) {
        window.clearTimeout(draftSaveTimerRef.current)
      }
      draftSaveTimerRef.current = window.setTimeout(() => {
        draftSaveTimerRef.current = null
        void persistQuestionTranscript(questionId).catch((error: unknown) => {
          if (getMockExamErrorStatus(error) === 410) {
            void finalizeExamRef.current('timeout')
            return
          }
          setAnswerError(getMockExamErrorDetail(error, 'Không thể lưu nội dung trả lời đã chỉnh sửa.'))
        })
      }, 450)
    },
    [persistQuestionTranscript],
  )

  const scheduleFollowUpDraftPersist = useCallback(
    (answerId: string) => {
      if (isVoiceOnlyRef.current) return
      if (draftSaveTimerRef.current !== null) {
        window.clearTimeout(draftSaveTimerRef.current)
      }
      draftSaveTimerRef.current = window.setTimeout(() => {
        draftSaveTimerRef.current = null
        void persistFollowUpTranscript(answerId).catch((error: unknown) => {
          if (getMockExamErrorStatus(error) === 410) {
            void finalizeExamRef.current('timeout')
            return
          }
          setAnswerError(getMockExamErrorDetail(error, 'Không thể lưu nội dung trả lời đã chỉnh sửa.'))
        })
      }, 450)
    },
    [persistFollowUpTranscript],
  )

  const finishRecording = useCallback(() => {
    if (stopPromiseRef.current) return stopPromiseRef.current
    const stopping = (async () => {
      const blob = await stopRecording()
      const seconds = Math.max(1, recordingSecondsRef.current)
      setRecordedSeconds(seconds)
      runtimeRef.current.recordedSeconds = seconds
      replacePlayback(blob)
      return blob
    })().finally(() => {
      stopPromiseRef.current = null
    })
    stopPromiseRef.current = stopping
    return stopping
  }, [replacePlayback, stopRecording])

  const transcribeAudioWithSegments = useCallback(
    async (
      fullTurnOrTailBlob: Blob,
      vocabularyHint?: string,
    ): Promise<{
      speech: SpeechTranscriptionResponse
      uploadBlob: Blob
      failedChunkCount: number
    }> => {
      const preTranscribedPromises = [...segmentPromisesRef.current]
      const fallbackSegmentBlob = lastSegmentBlobRef.current
      segmentPromisesRef.current = []
      lastSegmentBlobRef.current = null

      // Tôn trọng giá trị null từ getLastTailBlob() khi đã có phân đoạn 20s (bấm Dừng ngay sau lúc cắt đoạn)
      // để tuyệt đối không bóc băng lặp lại toàn bộ fullTurnBlob.
      const tailBlob = getLastTailBlob ? getLastTailBlob() : fullTurnOrTailBlob
      const uploadBlob =
        fullTurnOrTailBlob.size >= 1_024
          ? fullTurnOrTailBlob
          : (fallbackSegmentBlob ?? fullTurnOrTailBlob)
      let preFailedCount = 0
      let firstSegmentErrorDetail: string | undefined

      if (preTranscribedPromises.length > 0) {
        const tailPromise: Promise<SttSegmentOutcome> =
          tailBlob && tailBlob.size >= 2_048
            ? transcribeSpeech(tailBlob, {
                vocabularyHint,
              }).then(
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
            uploadBlob,
            failedChunkCount: allSummary.failedCount,
          }
        }
      }

      try {
        const singleSpeech = await transcribeSpeech(uploadBlob, {
          vocabularyHint,
        })
        return { speech: singleSpeech, uploadBlob, failedChunkCount: preFailedCount }
      } catch (fallbackError) {
        if (preFailedCount > 0 && getMockExamErrorStatus(fallbackError) === 422) {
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
    [getLastTailBlob],
  )

  const transcribeReleased = useCallback(
    async (blob: Blob) => {
      const questionId = runtimeRef.current.questionId
      if (!questionId) return
      const currentQuestion = session.questions.find((item) => item.id === questionId) ?? null
      const recordedSeconds = Math.max(1, recordingSecondsRef.current)
      sendingRef.current = true
      setIsSendingAnswer(true)
      setAnswerError('')
      setSegmentWarning('')
      try {
        // Bóc băng cuốn chiếu kết hợp phân đoạn 20s ngầm + phần đuôi để hỗ trợ trả lời dài > 2-5 phút tức thì
        const { speech, uploadBlob, failedChunkCount } = await transcribeAudioWithSegments(
          blob,
          currentQuestion
            ? buildVocabularyHint(currentQuestion, session.courseCode, session.courseName, session.englishStt)
            : undefined,
        )

        const transcript = speech.transcript.trim()
        if (
          isLikelySilentOrInvalidTranscript(transcript, recordedSeconds) ||
          (typeof speech.confidenceScore === 'number' &&
            speech.confidenceScore > 0 &&
            speech.confidenceScore < 0.25) ||
          (() => {
            const reRecord = reRecordTargetRef.current
            const followUp = activeFollowUpRef.current
            const activeFollowUpForRecording =
              reRecord?.kind === 'followUp' && reRecord.questionId === questionId
                ? {
                    prompt:
                      followUpPromptByAnswerIdRef.current[reRecord.answerId] ??
                      followUpAnswersRef.current[reRecord.answerId]?.promptText ??
                      '',
                  }
                : followUp && followUp.questionId === questionId
                  ? followUp
                  : null
            const echoTarget = activeFollowUpForRecording?.prompt
              ? { title: currentQuestion?.title ?? '', content: activeFollowUpForRecording.prompt }
              : currentQuestion
            return echoTarget != null && looksLikeQuestionEcho(transcript, echoTarget)
          })()
        ) {
          replacePlayback(null)
          setAnswerError(
            'Không nhận diện được giọng nói rõ ràng. Hãy nói gần micro hơn và ghi âm lại.',
          )
          return
        }

        const reRecord = reRecordTargetRef.current
        const followUp = activeFollowUpRef.current
        const answerIdForUpload =
          reRecord?.kind === 'followUp' && reRecord.questionId === questionId
            ? reRecord.answerId
            : followUp && followUp.questionId === questionId
              ? followUp.answerId
              : null
        await uploadAnswer(questionId, uploadBlob, recordedSeconds, transcript, answerIdForUpload)
        if (!isVoiceOnlyRef.current) {
          setTranscriptBuffer({
            questionId,
            deadlineMs: Date.now() + configuredBufferSeconds * 1000,
          })
          setBufferRemainingSeconds(configuredBufferSeconds)
        }
        if (failedChunkCount > 0) {
          const chunkWarning = isVoiceOnlyRef.current
            ? `Có ${failedChunkCount} đoạn ghi âm (20 giây) gặp lỗi kết nối khi nhận diện giọng nói nên nội dung ghi nhận có thể chưa đầy đủ. Phần đã nhận diện vẫn được giữ — vui lòng kiểm tra hoặc ghi âm lại.`
            : `Có ${failedChunkCount} đoạn ghi âm (20 giây) gặp lỗi kết nối khi nhận diện giọng nói nên nội dung ghi nhận có thể chưa đầy đủ. Phần đã nhận diện vẫn được giữ — vui lòng kiểm tra/chỉnh sửa lại hoặc ghi âm lại.`
          setSegmentWarning(chunkWarning)
        }
      } catch (error) {
        if (getMockExamErrorStatus(error) === 410) {
          holdWantedRef.current = false
          forceSubmitRef.current = true
          return
        }
        replacePlayback(null)
        setAnswerError(
          getMockExamErrorDetail(
            error,
            'Không nhận diện được giọng nói rõ ràng. Hãy nói gần micro hơn và ghi âm lại.',
          ),
        )
      } finally {
        sendingRef.current = false
        setIsSendingAnswer(false)
      }
    },
    [
      configuredBufferSeconds,
      replacePlayback,
      session.courseCode,
      session.courseName,
      session.englishStt,
      session.questions,
      transcribeAudioWithSegments,
      uploadAnswer,
    ],
  )

  const applyHold = useCallback(async () => {
    while (holdWantedRef.current !== recorderLiveRef.current) {
      if (holdWantedRef.current) {
        while (sendingRef.current && holdWantedRef.current) {
          await new Promise((resolve) => window.setTimeout(resolve, 80))
        }
        if (!holdWantedRef.current || runtimeRef.current.phase !== 'exam') continue
        try {
          speechRequestRef.current += 1
          stopSpeechPlayback()
          setIsReadingQuestion(false)
          setAnswerError('')
          setSegmentWarning('')
          recordingSecondsRef.current = 0
          setRecordingSeconds(0)
          // Giữ nguyên transcript cũ hiển thị cho đến khi lượt ghi âm mới nhận diện STT thành công.
          replacePlayback(null)
          segmentPromisesRef.current = []
          lastSegmentBlobRef.current = null
          await startRecording()
          recorderLiveRef.current = true
        } catch (error) {
          holdWantedRef.current = false
          recorderLiveRef.current = false
          setAnswerError(
            error instanceof Error
              ? error.message
              : 'Không thể bắt đầu ghi âm. Hãy kiểm tra micro.',
          )
        }
      } else {
        try {
          const blob = await finishRecording()
          recorderLiveRef.current = false
          if (!closingRef.current && blob) await transcribeReleased(blob)
        } catch (error) {
          recorderLiveRef.current = false
          setAnswerError(error instanceof Error ? error.message : 'Không thể dừng bản ghi âm.')
        }
      }
    }
  }, [
    finishRecording,
    replacePlayback,
    startRecording,
    transcribeReleased,
  ])

  const requestHold = useCallback((wanted: boolean) => {
    if (wanted && (sendingRef.current || runtimeRef.current.phase !== 'exam'))
      return Promise.resolve()
    holdWantedRef.current = wanted
    const run = holdChainRef.current.then(async () => {
      inHoldChain.current = true
      try {
        await applyHoldRef.current()
      } finally {
        inHoldChain.current = false
      }
      if (forceSubmitRef.current) {
        forceSubmitRef.current = false
        await finalizeExamRef.current('timeout')
      }
    })
    holdChainRef.current = run.catch(() => undefined)
    return run
  }, [])

  const finalizeExam = useCallback(
    async (reason: 'manual' | 'timeout') => {
      if (finalizeLock.current || runtimeRef.current.phase !== 'exam') return
      if (inHoldChain.current) {
        holdWantedRef.current = false
        forceSubmitRef.current = true
        return
      }

      finalizeLock.current = true
      closingRef.current = true
      holdWantedRef.current = false
      setPhase('submitting-exam')
      runtimeRef.current.phase = 'submitting-exam'
      setSubmitError('')

      const submitPendingAudio = async (blob: Blob, questionId: string, seconds: number) => {
        const currentQuestion = session.questions.find((item) => item.id === questionId) ?? null
        const { speech, uploadBlob } = await transcribeAudioWithSegments(
          blob,
          currentQuestion
            ? buildVocabularyHint(currentQuestion, session.courseCode, session.courseName, session.englishStt)
            : undefined,
        )
        const transcript = speech.transcript.trim()
        if (
          isLikelySilentOrInvalidTranscript(transcript, seconds) ||
          (typeof speech.confidenceScore === 'number' &&
            speech.confidenceScore > 0 &&
            speech.confidenceScore < 0.25) ||
          (() => {
            const reRecord = reRecordTargetRef.current
            const followUp = activeFollowUpRef.current
            const activeFollowUpForRecording =
              reRecord?.kind === 'followUp' && reRecord.questionId === questionId
                ? {
                    prompt:
                      followUpPromptByAnswerIdRef.current[reRecord.answerId] ??
                      followUpAnswersRef.current[reRecord.answerId]?.promptText ??
                      '',
                  }
                : followUp && followUp.questionId === questionId
                  ? followUp
                  : null
            const echoTarget = activeFollowUpForRecording?.prompt
              ? { title: currentQuestion?.title ?? '', content: activeFollowUpForRecording.prompt }
              : currentQuestion
            return echoTarget != null && looksLikeQuestionEcho(transcript, echoTarget)
          })()
        ) {
          return
        }
        const reRecord = reRecordTargetRef.current
        const followUp = activeFollowUpRef.current
        const targetAnswerId =
          reRecord?.kind === 'followUp' && reRecord.questionId === questionId
            ? reRecord.answerId
            : followUp && followUp.questionId === questionId
              ? followUp.answerId
              : null
        await uploadAnswer(questionId, uploadBlob, seconds, transcript, targetAnswerId)
      }

      try {
        if (recorderLiveRef.current) {
          try {
            const blob = await finishRecording()
            recorderLiveRef.current = false
            if (blob && runtimeRef.current.questionId) {
              try {
                await submitPendingAudio(
                  blob,
                  runtimeRef.current.questionId,
                  runtimeRef.current.recordedSeconds,
                )
              } catch (error) {
                if (reason === 'manual' && getMockExamErrorStatus(error) !== 410) throw error
              }
            }
          } catch {
            recorderLiveRef.current = false
          }
        } else if (runtimeRef.current.audioBlob && runtimeRef.current.questionId) {
          try {
            await submitPendingAudio(
              runtimeRef.current.audioBlob,
              runtimeRef.current.questionId,
              runtimeRef.current.recordedSeconds,
            )
          } catch (error) {
            if (reason === 'manual' && getMockExamErrorStatus(error) !== 410) throw error
          }
        }

        // Luôn đẩy transcript đã chỉnh sửa lên server trước khi nộp bài.
        try {
          await flushDirtyTranscripts()
        } catch (error) {
          if (reason === 'manual' && getMockExamErrorStatus(error) !== 410) throw error
        }

        const result = await mockExamService.submitSession(session.sessionId)
        pendingFinalizeReasonRef.current = null
        clearMockExamSession(session.sessionId)
        stopSpeechPlayback()
        setScorecard(result)
        setPhase('scorecard')
        runtimeRef.current.phase = 'scorecard'
      } catch (error) {
        const status = getMockExamErrorStatus(error)
        if (status === 409 && typeof mockExamService.getHistoryDetail === 'function') {
          try {
            const existingScorecard = await mockExamService.getHistoryDetail(session.sessionId)
            if (existingScorecard) {
              pendingFinalizeReasonRef.current = null
              clearMockExamSession(session.sessionId)
              stopSpeechPlayback()
              setScorecard(existingScorecard)
              setPhase('scorecard')
              runtimeRef.current.phase = 'scorecard'
              return
            }
          } catch {
            // Fall back to standard error dialog when scorecard cannot be fetched
          }
        }
        if (status === 404 || status === 409) {
          pendingFinalizeReasonRef.current = null
          clearMockExamSession(session.sessionId)
        } else {
          pendingFinalizeReasonRef.current = reason
        }
        finalizeLock.current = false
        closingRef.current = false
        didAutoSubmit.current = false
        setPhase('exam')
        runtimeRef.current.phase = 'exam'
        const message = getMockExamErrorDetail(
          error,
          'Không thể nộp bài thi thử ngay lúc này (hệ thống đã lưu các câu trả lời đã thu âm và sẽ tự động chấm bù). Bạn có thể ở lại thử nộp lại hoặc thoát về phòng chờ.',
        )
        setSubmitError(message)
        warningOpenRef.current = true
        warningResolveRef.current = (shouldExit) => {
          if (shouldExit) {
            pendingFinalizeReasonRef.current = null
            clearMockExamSession(session.sessionId)
            stopSpeechPlayback()
            navigate('/mock-exam', { replace: true })
          }
        }
        setWarning({
          title: 'Chưa thể hoàn tất chấm điểm ngay lúc này',
          message,
          confirmLabel: 'Thoát về phòng chờ',
          cancelLabel: 'Ở lại thử lại',
          tone: 'danger',
        })
      }
    },
    [
      finishRecording,
      flushDirtyTranscripts,
      navigate,
      session.courseCode,
      session.courseName,
      session.englishStt,
      session.questions,
      session.sessionId,
      transcribeAudioWithSegments,
      uploadAnswer,
    ],
  )

  useEffect(() => {
    const onOnline = () => {
      const pendingReason = pendingFinalizeReasonRef.current
      if (pendingReason && runtimeRef.current.phase === 'exam' && !finalizeLock.current) {
        void finalizeExamRef.current(pendingReason)
      }
    }
    window.addEventListener('online', onOnline)
    return () => window.removeEventListener('online', onOnline)
  }, [])

  useLayoutEffect(() => {
    applyHoldRef.current = applyHold
  }, [applyHold])

  useLayoutEffect(() => {
    finalizeExamRef.current = finalizeExam
  }, [finalizeExam])

  useEffect(() => {
    runtimeRef.current = {
      phase,
      questionId: question?.id ?? '',
      audioBlob,
      recordedSeconds,
      answers,
    }
  }, [answers, audioBlob, phase, question?.id, recordedSeconds])

  useEffect(() => {
    const unlock = lockBodyScroll()
    return () => {
      unlock()
      if (playbackUrlRef.current) URL.revokeObjectURL(playbackUrlRef.current)
      if (draftSaveTimerRef.current !== null) {
        window.clearTimeout(draftSaveTimerRef.current)
        draftSaveTimerRef.current = null
      }
      stopSpeechPlayback()
    }
  }, [])

  useEffect(() => {
    if (phase !== 'exam' || activeBufferDeadlineMs === null) return
    const syncRemaining = () => {
      const remaining = Math.max(0, Math.ceil((activeBufferDeadlineMs - Date.now()) / 1000))
      setBufferRemainingSeconds(remaining)
      if (remaining === 0) {
        setTranscriptBuffer(null)
        void flushDirtyTranscripts().catch(() => {})
      }
    }
    const timer = window.setTimeout(syncRemaining, 0)
    const interval = window.setInterval(syncRemaining, 1000)
    return () => {
      window.clearTimeout(timer)
      window.clearInterval(interval)
    }
  }, [activeBufferDeadlineMs, flushDirtyTranscripts, phase])

  useEffect(() => {
    const nextKey = `${session.sessionId}:${session.expiresAt}`
    if (clockAnchorRef.current.sessionKey !== nextKey) {
      clockAnchorRef.current = {
        sessionKey: nextKey,
        remainingSeconds: resolveInitialMockExamSeconds(session),
        perfMs: getMockExamMonotonicNowMs(),
        wallMs: Date.now(),
      }
    } else if (clockAnchorRef.current.wallMs === null) {
      clockAnchorRef.current.wallMs = Date.now()
    }
  }, [session])

  useEffect(() => {
    if (phase !== 'exam') return
    if (clockAnchorRef.current.wallMs === null) {
      clockAnchorRef.current.wallMs = Date.now()
    }
    const tick = () => {
      const anchor = clockAnchorRef.current
      const perfElapsed = Math.max(0, Math.floor((getMockExamMonotonicNowMs() - anchor.perfMs) / 1000))
      const next = Math.max(0, anchor.remainingSeconds - perfElapsed)
      setSecondsLeft(next)
      if (next > 0 && next <= 60 && !urgentWarnedRef.current && !warningOpenRef.current) {
        urgentWarnedRef.current = true
        warningOpenRef.current = true
        setWarning({
          title: 'Sắp hết giờ',
          message:
            'Còn dưới 1 phút. Hết giờ hệ thống tự nộp bài và câu chưa trả lời được tính 0 điểm.',
          confirmLabel: 'Tiếp tục làm bài',
          tone: 'warning',
        })
      }
      if (next === 0 && !didAutoSubmit.current) {
        didAutoSubmit.current = true
        void finalizeExam('timeout')
      }
    }
    const handleWakeResync = () => {
      if (document.visibilityState === 'hidden') return
      const anchor = clockAnchorRef.current
      if (anchor.wallMs !== null) {
        const perfNow = getMockExamMonotonicNowMs()
        const wallNow = Date.now()
        const perfElapsed = Math.max(0, Math.floor((perfNow - anchor.perfMs) / 1000))
        const wallElapsed = Math.max(0, Math.floor((wallNow - anchor.wallMs) / 1000))
        if (wallElapsed > perfElapsed) {
          clockAnchorRef.current = {
            ...anchor,
            remainingSeconds: Math.max(0, anchor.remainingSeconds - wallElapsed),
            perfMs: perfNow,
            wallMs: wallNow,
          }
        }
      }
      tick()
    }
    const timer = window.setTimeout(tick, 0)
    const interval = window.setInterval(tick, 1000)
    document.addEventListener('visibilitychange', handleWakeResync)
    window.addEventListener('focus', handleWakeResync)
    return () => {
      window.clearTimeout(timer)
      window.clearInterval(interval)
      document.removeEventListener('visibilitychange', handleWakeResync)
      window.removeEventListener('focus', handleWakeResync)
    }
  }, [finalizeExam, phase, session.expiresAt])

  useEffect(() => {
    if (!isRecording) return
    const startedAt = Date.now()
    let stopped = false
    const interval = window.setInterval(() => {
      const elapsed = Math.floor((Date.now() - startedAt) / 1000)
      recordingSecondsRef.current = elapsed
      setRecordingSeconds(elapsed)
      if (elapsed >= 180 && !stopped) {
        stopped = true
        void requestHold(false)
      }
    }, 250)
    return () => window.clearInterval(interval)
  }, [isRecording, requestHold])

  const toggleRecording = useCallback(() => {
    if (sendingRef.current || runtimeRef.current.phase !== 'exam') return
    if (isRecording || holdWantedRef.current) {
      void requestHold(false)
      return
    }
    // Không cho Space/ghi âm khi đang xem lại (mic đang ẩn).
    if (!showMicSectionRef.current) return
    void requestHold(true)
  }, [isRecording, requestHold])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (phase !== 'exam') return
      if (warningOpenRef.current || settingsOpen || shouldIgnoreSpaceShortcut(event)) return
      event.preventDefault()
      toggleRecording()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [phase, settingsOpen, toggleRecording])

  useEffect(() => {
    if (!autoRead || !question || phase !== 'exam') return
    const prompt = activeFollowUp?.prompt ?? question.content
    const timer = window.setTimeout(() => {
      startReadingQuestion(prompt)
    }, 0)
    return () => {
      window.clearTimeout(timer)
      stopReadingQuestion()
    }
  }, [activeFollowUp?.prompt, autoRead, phase, question, startReadingQuestion, stopReadingQuestion])

  useEffect(() => {
    if (!settingsOpen) return
    const onPointerDown = (event: PointerEvent) => {
      if (!settingsRef.current?.contains(event.target as Node)) setSettingsOpen(false)
    }
    window.addEventListener('pointerdown', onPointerDown)
    return () => window.removeEventListener('pointerdown', onPointerDown)
  }, [settingsOpen])

  const closeWarning = useCallback((confirmed: boolean) => {
    warningOpenRef.current = false
    const resolve = warningResolveRef.current
    warningResolveRef.current = null
    setWarning(null)
    resolve?.(confirmed)
  }, [])

  const askWarning = useCallback((nextWarning: ExamWarning) => {
    if (warningOpenRef.current) return Promise.resolve(false)
    warningOpenRef.current = true
    return new Promise<boolean>((resolve) => {
      warningResolveRef.current = resolve
      setWarning(nextWarning)
    })
  }, [])

  useEffect(() => {
    if (!warning) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      closeWarning(false)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [closeWarning, warning])

  const canNavigateTo = (targetIndex: number) => {
    if (targetIndex < 0 || targetIndex >= session.questions.length) return false
    // Đã xem (làm / bỏ qua) → được quay lại
    if (targetIndex <= furthestIndex) return true
    // Chỉ được tiến đúng 1 câu kế tiếp từ câu đang mở xa nhất
    return targetIndex === questionIndex + 1 && questionIndex === furthestIndex
  }

  const moveToQuestion = async (nextIndex: number, options?: { skipFollowUpWarning?: boolean }) => {
    if (isRecording || isSendingAnswer || nextIndex === questionIndex) return
    if (!canNavigateTo(nextIndex)) return
    if (activeFollowUp) {
      if (savedFollowUpAnswer) {
        const nextTranscript = draft.trim()
        if (!nextTranscript) {
          setAnswerError('Nội dung trả lời không được để trống. Hãy giữ nội dung hoặc nói lại.')
          return
        }
        if (nextTranscript !== savedFollowUpAnswer.transcript.trim()) {
          setIsSendingAnswer(true)
          try {
            const savedOk = await persistFollowUpTranscript(activeFollowUp.answerId)
            if (!savedOk) return
          } catch (error) {
            if (getMockExamErrorStatus(error) === 410) {
              void finalizeExam('timeout')
              return
            }
            setAnswerError(
              getMockExamErrorDetail(error, 'Không thể lưu nội dung trả lời trước khi chuyển câu.'),
            )
            return
          } finally {
            setIsSendingAnswer(false)
          }
        }
      } else if (!options?.skipFollowUpWarning) {
        const confirmed = await askWarning({
          title: 'Bỏ qua câu hỏi phụ?',
          message:
            'Bạn đang có câu hỏi phụ chưa trả lời. Chuyển câu sẽ bỏ qua câu phụ này (tính chưa trả lời).',
          confirmLabel: 'Bỏ qua câu phụ',
          cancelLabel: 'Ở lại',
          tone: 'warning',
        })
        if (!confirmed) return
      }
    }
    if (question && savedAnswer) {
      const mainDraft = (draftsRef.current[question.id] ?? '').trim()
      if (!mainDraft) {
        setAnswerError('Nội dung trả lời không được để trống. Hãy giữ nội dung hoặc nói lại.')
        return
      }
      if (mainDraft !== savedAnswer.transcript.trim()) {
        setIsSendingAnswer(true)
        try {
          const savedOk = await persistQuestionTranscript(question.id)
          if (!savedOk) return
        } catch (error) {
          if (getMockExamErrorStatus(error) === 410) {
            void finalizeExam('timeout')
            return
          }
          setAnswerError(
            getMockExamErrorDetail(error, 'Không thể lưu nội dung trả lời trước khi chuyển câu.'),
          )
          return
        } finally {
          setIsSendingAnswer(false)
        }
      }
    } else if (audioBlob && !savedAnswer) {
      // Chỉ cảnh báo khi còn blob local mà câu chưa có transcript đã nộp.
      const confirmed = await askWarning({
        title: 'Bỏ bản ghi chưa gửi?',
        message:
          'Bản ghi này chưa nhận diện được nội dung. Chuyển câu sẽ bỏ bản ghi và không chấm câu hiện tại.',
        confirmLabel: 'Vẫn chuyển câu',
        cancelLabel: 'Ở lại',
        tone: 'warning',
      })
      if (!confirmed) return
    }
    if (activeFollowUp) {
      persistActiveFollowUp(null)
      updateQueuedFollowUp(null)
    }
    const nextQuestion = session.questions[nextIndex]
    if (nextQuestion) runtimeRef.current.questionId = nextQuestion.id
    if (queuedFollowUpRef.current && queuedFollowUpRef.current.questionId !== nextQuestion?.id) {
      updateQueuedFollowUp(null)
    }
    replacePlayback(null)
    setAnswerError('')
    setSegmentWarning('')
    setRecordedSeconds(0)
    setQuestionIndex(nextIndex)
    setFurthestIndex((current) => {
      const nextFurthest = Math.max(current, nextIndex)
      if (nextFurthest !== current) {
        const stored = readMockExamSessionById(session.sessionId)
        if (stored) {
          saveMockExamSession({ ...stored, furthestQuestionIndex: nextFurthest })
        }
      }
      return nextFurthest
    })
  }

  const advanceToNextMainQuestion = async () => {
    if (question && savedAnswer) {
      const mainDraft = (draftsRef.current[question.id] ?? '').trim()
      if (!mainDraft) {
        setAnswerError('Nội dung trả lời không được để trống. Hãy giữ nội dung hoặc nói lại.')
        return
      }
      if (mainDraft !== savedAnswer.transcript.trim()) {
        setIsSendingAnswer(true)
        try {
          const savedOk = await persistQuestionTranscript(question.id)
          if (!savedOk) return
        } catch (error) {
          if (getMockExamErrorStatus(error) === 410) {
            void finalizeExam('timeout')
            return
          }
          setAnswerError(
            getMockExamErrorDetail(error, 'Không thể lưu nội dung trả lời trước khi chuyển câu.'),
          )
          return
        } finally {
          setIsSendingAnswer(false)
        }
      }
    }
    if (!isLastQuestion) {
      await moveToQuestion(questionIndex + 1, { skipFollowUpWarning: true })
      return
    }
    persistActiveFollowUp(null)
    updateQueuedFollowUp(null)
    replacePlayback(null)
    setAnswerError('')
    setSegmentWarning('')
    setRecordedSeconds(0)
  }

  /** Sau khi chỉnh transcript câu chính → mở câu phụ đang xếp hàng. */
  const openQueuedFollowUp = async () => {
    if (isRecording || isSendingAnswer || !queuedFollowUp || !question) return
    if (savedAnswer) {
      const mainDraft = (draftsRef.current[question.id] ?? '').trim()
      if (!mainDraft) {
        setAnswerError('Nội dung trả lời không được để trống. Hãy giữ nội dung hoặc nói lại.')
        return
      }
      if (mainDraft !== savedAnswer.transcript.trim()) {
        setIsSendingAnswer(true)
        try {
          const savedOk = await persistQuestionTranscript(question.id)
          if (!savedOk) return
        } catch (error) {
          if (getMockExamErrorStatus(error) === 410) {
            void finalizeExam('timeout')
            return
          }
          setAnswerError(
            getMockExamErrorDetail(error, 'Không thể lưu nội dung trả lời trước khi sang câu phụ.'),
          )
          return
        } finally {
          setIsSendingAnswer(false)
        }
      }
    }
    const next = queuedFollowUpRef.current ?? queuedFollowUp
    if (!next) return
    updateQueuedFollowUp(null)
    persistActiveFollowUp(next)
    replacePlayback(null)
    setAnswerError('')
    setSegmentWarning('')
    setRecordedSeconds(0)
  }

  const continueAfterFollowUp = async () => {
    if (isRecording || isSendingAnswer || !activeFollowUp) return
    if (savedFollowUpAnswer) {
      const nextTranscript = draft.trim()
      if (!nextTranscript) {
        setAnswerError('Nội dung trả lời không được để trống. Hãy giữ nội dung hoặc nói lại.')
        return
      }
      if (nextTranscript !== savedFollowUpAnswer.transcript.trim()) {
        setIsSendingAnswer(true)
        try {
          const savedOk = await persistFollowUpTranscript(activeFollowUp.answerId)
          if (!savedOk) return
        } catch (error) {
          if (getMockExamErrorStatus(error) === 410) {
            void finalizeExam('timeout')
            return
          }
          setAnswerError(
            getMockExamErrorDetail(error, 'Không thể lưu nội dung trả lời trước khi tiếp tục.'),
          )
          return
        } finally {
          setIsSendingAnswer(false)
        }
      }
    }

    const nextQueued = queuedFollowUpRef.current ?? queuedFollowUp
    if (nextQueued) {
      if (question && savedAnswer) {
        const mainDraft = (draftsRef.current[question.id] ?? '').trim()
        if (!mainDraft) {
          setAnswerError('Nội dung trả lời không được để trống. Hãy giữ nội dung hoặc nói lại.')
          return
        }
        if (mainDraft !== savedAnswer.transcript.trim()) {
          setIsSendingAnswer(true)
          try {
            const savedOk = await persistQuestionTranscript(question.id)
            if (!savedOk) return
          } catch (error) {
            if (getMockExamErrorStatus(error) === 410) {
              void finalizeExam('timeout')
              return
            }
            setAnswerError(
              getMockExamErrorDetail(error, 'Không thể lưu nội dung trả lời trước khi tiếp tục.'),
            )
            return
          } finally {
            setIsSendingAnswer(false)
          }
        }
      }
      persistActiveFollowUp(nextQueued)
      updateQueuedFollowUp(null)
      replacePlayback(null)
      setAnswerError('')
      setSegmentWarning('')
      setRecordedSeconds(0)
      return
    }

    await advanceToNextMainQuestion()
  }

  const handleSubmit = async () => {
    if (isRecording || isSendingAnswer) return
    const savedCount = session.questions.filter((item) => answers[item.id]).length
    const unanswered = session.questions.length - savedCount
    const hasPendingFollowUp =
      Boolean(activeFollowUp && !savedFollowUpAnswer) || Boolean(queuedFollowUp)
    if (unanswered > 0 || hasPendingFollowUp) {
      const warningMessage =
        unanswered > 0
          ? `Còn ${unanswered} câu chưa trả lời${hasPendingFollowUp ? ' (kèm câu hỏi phụ hiện tại chưa hoàn thành)' : ''}. Những câu chính chưa trả lời sẽ được tính 0 điểm.`
          : 'Câu hỏi phụ hiện tại chưa trả lời và sẽ bị bỏ qua khi nộp bài.'
      const confirmed = await askWarning({
        title: unanswered > 0 ? 'Nộp khi còn câu chưa làm?' : 'Bỏ qua câu phụ và nộp bài?',
        message: warningMessage,
        confirmLabel: 'Vẫn nộp bài',
        cancelLabel: 'Quay lại',
        tone: 'danger',
      })
      if (!confirmed) return
    }
    setIsSendingAnswer(true)
    try {
      await flushDirtyTranscripts()
    } catch (error) {
      if (getMockExamErrorStatus(error) === 410) {
        void finalizeExam('timeout')
        return
      }
      setAnswerError(
        getMockExamErrorDetail(error, 'Không thể lưu nội dung trả lời đã chỉnh sửa trước khi nộp.'),
      )
      return
    } finally {
      setIsSendingAnswer(false)
    }
    persistActiveFollowUp(null)
    updateQueuedFollowUp(null)
    void finalizeExam('manual')
  }

  const leaveRoom = async () => {
    if (isLeaving) return
    const isExpiredOrFatal = secondsLeft <= 0 || Boolean(submitError)
    const confirmed = readDevicePreferences().confirmBeforeLeavingMockExam
      ? await askWarning({
          title: 'Rời phòng thi?',
          message: isExpiredOrFatal
            ? 'Các câu trả lời đã thu âm trên máy chủ đã được lưu an toàn để chấm bù. Bạn có muốn đóng phiên này trên trình duyệt và quay về phòng chờ không?'
            : 'Thời gian làm bài sẽ được tạm dừng và bảo lưu. Bạn có thể tiếp tục từ thời gian còn lại khi quay lại phòng thi.',
          confirmLabel: isExpiredOrFatal ? 'Đóng & Về phòng chờ' : 'Tạm dừng & Rời phòng',
          cancelLabel: 'Tiếp tục thi',
          tone: 'warning',
        })
      : true
    if (!confirmed) return

    let shouldClearLocalSession = isExpiredOrFatal
    if (!isExpiredOrFatal) {
      setIsLeaving(true)
      try {
        await flushDirtyTranscripts()
      } catch (flushError) {
        if (getMockExamErrorStatus(flushError) === 410) {
          shouldClearLocalSession = true
        } else {
          const detail = getMockExamErrorDetail(
            flushError,
            'Không thể lưu nội dung trả lời trước khi tạm dừng phiên thi thử.',
          )
          setAnswerError(detail)
          toast.error(detail)
          setIsLeaving(false)
          return
        }
      }
      if (!shouldClearLocalSession) {
        try {
          const pausedRemainingSeconds = await mockExamService.pauseSession(session.sessionId)
          const latestStoredSession = readMockExamSessionById(session.sessionId) ?? session
          saveMockExamSession({ ...latestStoredSession, pausedRemainingSeconds })
        } catch (error) {
          const pauseStatus = getMockExamErrorStatus(error)
          const pauseDetail = getMockExamErrorDetail(
            error,
            'Bạn đã dùng hết giới hạn tạm dừng 15 phút cho phiên thi thử này. Vui lòng tiếp tục làm bài.',
          )
          const isSessionEnded =
            pauseStatus === 404 ||
            pauseStatus === 410 ||
            (pauseStatus === 409 &&
              /(đã kết thúc|đã nộp|đã hoàn thành|hết giờ|already submitted|expired)/i.test(
                pauseDetail,
              ))
          if (pauseStatus === 409 && !isSessionEnded) {
            toast.warning(pauseDetail)
            setIsLeaving(false)
            return
          }
          if (isSessionEnded) {
            shouldClearLocalSession = true
            toast.warning(
              getMockExamErrorDetail(
                error,
                'Phiên thi thử đã kết thúc — đang quay về phòng chờ.',
              ),
            )
          } else {
            toast.error(
              getMockExamErrorDetail(
                error,
                'Không thể tạm dừng thời gian làm bài. Vui lòng thử lại trước khi rời phòng.',
              ),
            )
            setIsLeaving(false)
            return
          }
        }
      }
    }
    if (shouldClearLocalSession) {
      pendingFinalizeReasonRef.current = null
      clearMockExamSession(session.sessionId)
    }
    stopSpeechPlayback()
    navigate('/mock-exam', { replace: true })
  }

  const warningDialog = warning ? (
    <ConfirmDialog
      title={warning.title}
      message={warning.message}
      tone={warning.tone}
      confirmLabel={warning.confirmLabel}
      cancelLabel={warning.cancelLabel}
      onConfirm={() => closeWarning(true)}
      onCancel={() => closeWarning(false)}
    />
  ) : null

  if (phase === 'submitting-exam') {
    return (
      <div className="fixed inset-0 z-[80] flex items-center justify-center bg-[#0F2854]/45 px-4">
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="mock-grading-title"
          className="w-full max-w-md rounded-2xl border border-[#9EB7D2] bg-white px-6 py-8 text-center text-[#0F2854] shadow-[0_24px_60px_rgba(16,32,61,0.22)]"
        >
          <LoaderCircle className="mx-auto size-8 animate-spin text-[#1C4D8D]" />
          <h1 id="mock-grading-title" className="mt-4 text-xl font-bold">
            AI đang chấm bài thi thử
          </h1>
          <p className="mx-auto mt-2 max-w-md text-sm leading-relaxed text-[#1E3A5F]">
            Bảng điểm theo tiêu chí thường trả về trong vài giây. Vui lòng giữ trang này mở.
          </p>
        </div>
      </div>
    )
  }

  if (phase === 'scorecard' && scorecard) {
    const returnToLobby = () => navigate('/mock-exam', { replace: true })
    return (
      <FormDialog
        titleId="mock-scorecard-title"
        eyebrow="Thi thử"
        title={scorecard.isGradingPending ? 'Bài nộp chờ chấm điểm' : 'Bảng điểm'}
        icon={Award}
        onClose={returnToLobby}
        size="xl-wide"
        maxHeight="max-h-[min(90dvh,820px)]"
        footer={
          <DialogFooter>
            <button type="button" onClick={returnToLobby} className={ds.primaryButton}>
              Về phòng chờ <ArrowRight className="size-4" aria-hidden="true" />
            </button>
          </DialogFooter>
        }
      >
        <MockExamScorecard scorecard={scorecard} />
      </FormDialog>
    )
  }

  const isLastQuestion = questionIndex >= session.questions.length - 1
  const answeredMainCount = session.questions.filter((item) => Boolean(answers[item.id])).length
  const allMainQuestionsAnswered =
    session.questions.length > 0 && answeredMainCount >= session.questions.length
  const isSubmitPrimary =
    (isLastQuestion || allMainQuestionsAnswered) && !activeFollowUp && !queuedFollowUp
  const primaryFooterActionClass =
    'inline-flex min-h-10 items-center justify-center gap-2 rounded-xl bg-[#1C4D8D] px-5 text-sm font-bold text-white shadow-[0_8px_16px_rgba(28,77,141,0.22)] transition duration-200 hover:-translate-y-0.5 hover:bg-[#0F2854] hover:shadow-[0_12px_22px_rgba(15,40,84,0.28)] disabled:opacity-40 motion-reduce:transform-none'
  const secondaryFooterActionClass =
    'inline-flex min-h-10 items-center justify-center gap-2 rounded-xl border border-[#9EB7D2] bg-white px-4 text-sm font-bold text-[#1E3A5F] shadow-[0_3px_8px_rgba(23,48,96,0.05)] transition hover:-translate-y-0.5 hover:border-[#1C4D8D] hover:bg-[#F4FBFD] hover:text-[#0F2854] disabled:opacity-40 motion-reduce:transform-none'

  return (
    <div className="fixed inset-0 z-[80] flex items-center justify-center bg-[#0F2854]/45 p-3 text-[#0F2854] sm:p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="mock-session-title"
        className="flex max-h-[calc(100dvh-1.5rem)] w-full max-w-5xl flex-col overflow-y-auto rounded-[22px] border border-[#9EB7D2] bg-white shadow-[0_24px_60px_rgba(16,32,61,0.22)] sm:max-h-[calc(100dvh-2rem)]"
      >
        <header className="relative z-20 shrink-0 bg-[linear-gradient(118deg,#0F2854_0%,#163E74_58%,#1C4D8D_100%)] text-white">
          <div className="flex items-center justify-between gap-2.5 px-4 py-3.5 sm:px-5">
            <div className="min-w-0">
              <p className="text-xs font-bold tracking-[0.08em] text-[#E2F1FA] uppercase">
                {session.courseCode}
              </p>
              <h1 id="mock-session-title" className="truncate text-base font-bold sm:text-lg">
                {session.courseName}
              </h1>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <div
                role="timer"
                aria-live="off"
                aria-label={`Thời gian còn lại ${formatClock(secondsLeft)}`}
                className={cn(
                  'inline-flex min-h-10 items-center gap-2 rounded-full px-3.5 text-sm font-bold',
                  isUrgent
                    ? 'animate-pulse bg-[#c2415b] text-white motion-reduce:animate-none'
                    : 'bg-white text-[#0F2854]',
                )}
              >
                <Clock3 className="size-4" />
                {formatClock(secondsLeft)}
              </div>
              <div className="relative" ref={settingsRef}>
                <button
                  type="button"
                  data-space-ignore="true"
                  aria-label="Cài đặt phòng thi"
                  aria-expanded={settingsOpen}
                  onClick={() => setSettingsOpen((current) => !current)}
                  className="flex size-10 items-center justify-center rounded-full border border-white/60 bg-white/10 text-white transition hover:bg-white/20"
                >
                  <Settings className="size-5" />
                </button>
              {settingsOpen && (
                <div
                  data-space-ignore="true"
                  className="absolute top-12 right-0 z-30 w-72 rounded-2xl border border-[#9EB7D2] bg-white p-3 text-left text-[#0F2854] shadow-[0_18px_50px_rgba(15,40,84,0.18)]"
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
            <button
              type="button"
              data-space-ignore="true"
              aria-label="Rời phòng thi"
              onClick={leaveRoom}
              disabled={isLeaving}
              className="flex size-10 items-center justify-center rounded-full border border-white/60 bg-white/10 text-white transition enabled:hover:bg-white/20 disabled:cursor-wait disabled:opacity-60"
            >
              {isLeaving ? <LoaderCircle className="size-5 animate-spin" /> : <X className="size-5" />}
            </button>
          </div>
          </div>
          <div className="flex items-center gap-2.5 border-t border-white/15 px-4 py-2.5 sm:px-5">
            <span className="text-xs font-bold text-white">
              Câu {session.questions.length === 0 ? 0 : questionIndex + 1}/
              {session.questions.length}
            </span>
            <div className="flex h-2.5 min-w-0 flex-1 gap-1.5">
              {session.questions.map((item, index) => {
                const unlocked = index <= furthestIndex
                return (
                  <button
                    key={item.id}
                    type="button"
                    data-space-ignore="true"
                    aria-label={
                      unlocked ? `Chuyển tới câu ${index + 1}` : `Câu ${index + 1} chưa mở`
                    }
                    aria-current={index === questionIndex ? 'step' : undefined}
                    disabled={!unlocked || isRecording || isSendingAnswer || secondsLeft <= 0}
                    onClick={() => void moveToQuestion(index)}
                    className={cn(
                      'h-full min-w-0 flex-1 rounded-full transition enabled:hover:opacity-90 disabled:cursor-not-allowed',
                      !unlocked
                        ? 'bg-white/10'
                        : answers[item.id]
                          ? 'bg-white'
                          : index === questionIndex
                            ? 'bg-[#BDE8F5]'
                            : 'bg-white/25',
                    )}
                  />
                )
              })}
            </div>
          </div>
        </header>

        {question ? (
          <section ref={transcriptFitRootRef} className="flex flex-col gap-3 px-4 py-4 sm:px-5">
            <div className="flex flex-wrap items-center justify-between gap-2.5">
              <p className="text-sm font-semibold text-[#1E3A5F]">
                {activeFollowUp
                  ? `Câu hỏi phụ ${activeFollowUp.followUpIndex}/${activeFollowUp.maxFollowUps}`
                  : [
                      question.cloCode?.trim(),
                      bloomLevelLabel(question.bloomLevel),
                      difficultyLabel(question.difficulty),
                    ]
                      .filter(Boolean)
                      .join(' · ')}
              </p>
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
                {isReadingQuestion ? (
                  <VolumeX className="size-4" />
                ) : (
                  <Volume2 className="size-4" />
                )}
                {isReadingQuestion ? 'Tắt đọc' : 'Đọc câu hỏi'}
              </button>
            </div>
            {isVoiceOnly && (
              <div
                role="status"
                aria-live="polite"
                className="flex items-start gap-2.5 rounded-xl border border-[#9EB7D2] bg-[#E7F3FB] px-3.5 py-2.5 text-xs font-semibold leading-relaxed text-[#0F2854]"
              >
                <LockKeyhole className="mt-0.5 size-4 shrink-0 text-[#1C4D8D]" aria-hidden="true" />
                <span>
                  Môn học áp dụng chế độ chỉ thu giọng nói — không cho phép chỉnh sửa văn bản bóc
                  băng, vui lòng ghi âm lại nếu cần.
                </span>
              </div>
            )}
            {activeFollowUp && (
              <p className="rounded-xl border border-[#9EB7D2] bg-[#F4FBFD] px-3.5 py-2.5 text-sm leading-relaxed text-[#1C4D8D]">
                AI yêu cầu làm rõ thêm trước khi sang câu chính tiếp theo.
              </p>
            )}
            {!activeFollowUp && savedAnswer && queuedFollowUp && (
              <p className="rounded-xl border border-[#9EB7D2] bg-[#F4FBFD] px-3.5 py-2.5 text-sm leading-relaxed text-[#1C4D8D]">
                {isVoiceOnly ? (
                  <>
                    Hãy kiểm tra câu trả lời chính (hoặc ghi âm lại nếu cần), rồi chọn{' '}
                    <span className="font-bold">Câu hỏi phụ</span> hoặc bỏ qua để sang câu kế.
                  </>
                ) : (
                  <>
                    Hãy kiểm tra và chỉnh sửa câu trả lời chính, rồi chọn{' '}
                    <span className="font-bold">Câu hỏi phụ</span> hoặc bỏ qua để sang câu kế.
                  </>
                )}
              </p>
            )}
            <div className="overflow-hidden rounded-2xl border border-[#9EB7D2] bg-white">
              {!activeFollowUp && question.imageUrl?.trim() ? (
                <div data-question-panel className="grid grid-cols-1 md:grid-cols-2">
                  {/* Text absolute on md: row height = image; font auto-fits that height */}
                  <div className="relative p-3.5 md:p-0">
                    <h2 className="text-[18px] leading-snug font-semibold whitespace-pre-line text-[#0F2854] md:hidden">
                      <span className="font-semibold">Câu {question.orderIndex}. </span>
                      {renderTtsFormattedPrompt(question.content)}
                    </h2>
                    <div className="hidden md:absolute md:inset-0 md:block md:p-3.5">
                      <AutoFitQuestionText
                        orderIndex={question.orderIndex}
                        content={question.content}
                        minPx={12}
                        maxPx={24}
                      />
                    </div>
                  </div>
                  <div className="p-3.5">
                    <QuestionImage
                      imageUrl={question.imageUrl}
                      framed={false}
                      showCaption={false}
                      className="w-full overflow-hidden rounded-xl"
                    />
                  </div>
                </div>
              ) : (
                <div className="p-3.5">
                  <h2 className="text-[18px] leading-snug font-semibold whitespace-pre-line text-[#0F2854]">
                    <span className="font-semibold">
                      {activeFollowUp
                        ? `Câu hỏi phụ ${activeFollowUp.followUpIndex}. `
                        : `Câu ${question.orderIndex}. `}
                    </span>
                    {renderTtsFormattedPrompt(activeFollowUp ? activeFollowUp.prompt : question.content)}
                  </h2>
                </div>
              )}
            </div>

            {/* Xem lại: mỗi câu (chính/phụ) = input + nút ghi lại gọn trên hàng tiêu đề; mic chỉ dưới đúng câu đó */}
            {isReviewingAnsweredMain && (
              <div className="flex flex-col gap-4">
                <div className="flex flex-col gap-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label
                      htmlFor="mock-transcript-main"
                      className="text-sm font-semibold text-[#0F2854]"
                    >
                      Câu trả lời chính
                    </label>
                    {savedAnswer && !isMicOpenForMain && !isRecording && !isSendingAnswer && (
                      <button
                        type="button"
                        data-space-ignore="true"
                        onClick={() => setReRecordTarget({ kind: 'main', questionId: question.id })}
                        className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-[#4988C4] bg-white px-3 text-xs font-bold text-[#1C4D8D] transition hover:border-[#1C4D8D] hover:bg-[#E7F3FB]"
                      >
                        <Mic className="size-3.5" aria-hidden="true" />
                        Ghi âm lại
                      </button>
                    )}
                  </div>
                  <p className="text-xs leading-relaxed text-[#1E3A5F]">
                    {isVoiceOnly ? (
                      'Văn bản bóc băng chỉ để xem — không thể chỉnh sửa thủ công. Hãy bấm Ghi âm lại nếu cần điều chỉnh.'
                    ) : (
                      <>
                        Nội dung chỉnh sửa được lưu tự động và dùng khi nộp bài.{' '}
                        {activeBufferDeadlineMs !== null && bufferRemainingSeconds > 0
                          ? `· Thời gian hiệu đính: còn ${bufferRemainingSeconds}s (tối đa ${configuredBufferSeconds}s).`
                          : `· Thời gian hiệu đính: ${configuredBufferSeconds}s.`}
                      </>
                    )}
                  </p>
                  {savedAnswer || isMicOpenForMain ? (
                    <textarea
                      id="mock-transcript-main"
                      data-transcript-fit
                      rows={4}
                      value={drafts[question.id] ?? ''}
                      data-space-ignore="true"
                      readOnly={isVoiceOnly}
                      aria-readonly={isVoiceOnly ? 'true' : undefined}
                      disabled={isRecording && isMicOpenForMain}
                      onChange={(event) => {
                        if (isVoiceOnly) return
                        fitTranscriptTextarea(event.currentTarget)
                        const value = event.target.value
                        setDrafts((current) => {
                          const next = { ...current, [question.id]: value }
                          draftsRef.current = next
                          return next
                        })
                        scheduleDraftPersist(question.id)
                      }}
                      onBlur={() => {
                        if (isVoiceOnly) return
                        if (draftSaveTimerRef.current !== null) {
                          window.clearTimeout(draftSaveTimerRef.current)
                          draftSaveTimerRef.current = null
                        }
                        void persistQuestionTranscript(question.id).catch((error: unknown) => {
                          if (getMockExamErrorStatus(error) === 410) {
                            void finalizeExam('timeout')
                            return
                          }
                          setAnswerError(
                            getMockExamErrorDetail(error, 'Không thể lưu nội dung trả lời đã chỉnh sửa.'),
                          )
                        })
                      }}
                      className={cn(
                        'min-h-[112px] w-full resize-y rounded-2xl border px-4 py-3 text-[15px] leading-7 font-medium outline-none disabled:opacity-60',
                        isVoiceOnly
                          ? 'cursor-default border-[#9EB7D2] bg-[#f4f7fb] text-[#1E3A5F]'
                          : 'border-[#4988C4] bg-white text-[#0F2854] focus:ring-2 focus:ring-[#4988C4]/30',
                      )}
                    />
                  ) : (
                    <p className="rounded-2xl border border-[#9EB7D2] bg-[#F4FBFD] px-3.5 py-3 text-sm text-[#1E3A5F]">
                      Chưa có nội dung trả lời câu chính trên máy này. Hãy ghi âm lại hoặc tiếp tục câu
                      khác.
                    </p>
                  )}
                  {isMicOpenForMain && (
                    <div className="flex flex-col items-center gap-2 pt-1">
                      <RecordingMicButton
                        recording={isRecording}
                        processing={isSendingAnswer}
                        elapsedLabel={formatClock(recordingSeconds)}
                        level={inputLevel}
                        spectrum={inputSpectrum}
                        onClick={toggleRecording}
                      />
                      {!isSendingAnswer && (
                        <p className="text-center text-sm font-bold text-[#0F2854]">
                          {isRecording ? 'Nhấn để dừng ghi âm' : 'Ghi âm lại câu trả lời chính'}
                        </p>
                      )}
                      {!isRecording && !isSendingAnswer && (
                        <button
                          type="button"
                          data-space-ignore="true"
                          onClick={() => setReRecordTarget(null)}
                          className="text-sm font-bold text-[#1C4D8D] hover:underline"
                        >
                          Hủy ghi âm lại
                        </button>
                      )}
                    </div>
                  )}
                </div>

                {reviewedFollowUps.length > 0 && (
                  <div className="space-y-3">
                    <p className="text-sm font-semibold text-[#0F2854]">Câu hỏi phụ đã trả lời</p>
                    {reviewedFollowUps.map((item, index) => {
                      const micOpen = isMicOpenForFollowUp(item.answerId)
                      const fuDraft = followUpDrafts[item.answerId] ?? item.transcript
                      return (
                        <div
                          key={item.answerId}
                          className="space-y-2 rounded-2xl border border-[#9EB7D2] bg-[#F4FBFD] px-3.5 py-3"
                        >
                          <p className="text-xs font-bold text-[#1C4D8D]">
                            Câu hỏi phụ {index + 1}
                          </p>
                          <p className="text-sm leading-relaxed font-semibold whitespace-pre-line text-[#0F2854]">
                            {item.promptText?.trim() || 'Không có nội dung câu hỏi phụ.'}
                          </p>
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <label
                              htmlFor={`mock-transcript-fu-${item.answerId}`}
                              className="text-xs font-bold text-[#1E3A5F]"
                            >
                              Câu trả lời phụ
                            </label>
                            {!micOpen && !isRecording && !isSendingAnswer && (
                              <button
                                type="button"
                                data-space-ignore="true"
                                onClick={() =>
                                  setReRecordTarget({
                                    kind: 'followUp',
                                    answerId: item.answerId,
                                    questionId: question.id,
                                  })
                                }
                                className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-[#4988C4] bg-white px-3 text-xs font-bold text-[#1C4D8D] transition hover:border-[#1C4D8D] hover:bg-[#E7F3FB]"
                              >
                                <Mic className="size-3.5" aria-hidden="true" />
                                Ghi âm lại
                              </button>
                            )}
                          </div>
                          <textarea
                            id={`mock-transcript-fu-${item.answerId}`}
                            data-transcript-fit
                            rows={4}
                            value={fuDraft}
                            data-space-ignore="true"
                            readOnly={isVoiceOnly}
                            aria-readonly={isVoiceOnly ? 'true' : undefined}
                            disabled={isRecording && micOpen}
                            onChange={(event) => {
                              if (isVoiceOnly) return
                              fitTranscriptTextarea(event.currentTarget)
                              const value = event.target.value
                              setFollowUpDrafts((current) => {
                                const next = { ...current, [item.answerId]: value }
                                followUpDraftsRef.current = next
                                return next
                              })
                              scheduleFollowUpDraftPersist(item.answerId)
                            }}
                            onBlur={() => {
                              if (isVoiceOnly) return
                              if (draftSaveTimerRef.current !== null) {
                                window.clearTimeout(draftSaveTimerRef.current)
                                draftSaveTimerRef.current = null
                              }
                              void persistFollowUpTranscript(item.answerId).catch(
                                (error: unknown) => {
                                  if (getMockExamErrorStatus(error) === 410) {
                                    void finalizeExam('timeout')
                                    return
                                  }
                                  setAnswerError(
                                    getMockExamErrorDetail(
                                      error,
                                      'Không thể lưu nội dung trả lời đã chỉnh sửa.',
                                    ),
                                  )
                                },
                              )
                            }}
                            className={cn(
                              'min-h-[112px] w-full resize-y rounded-xl border px-4 py-3 text-[15px] leading-7 font-medium outline-none disabled:opacity-60',
                              isVoiceOnly
                                ? 'cursor-default border-[#9EB7D2] bg-[#f4f7fb] text-[#1E3A5F]'
                                : 'border-[#4988C4] bg-white text-[#0F2854] focus:ring-2 focus:ring-[#4988C4]/30',
                            )}
                          />
                          {micOpen && (
                            <div className="flex flex-col items-center gap-2 pt-1">
                              <RecordingMicButton
                                recording={isRecording}
                                processing={isSendingAnswer}
                                elapsedLabel={formatClock(recordingSeconds)}
                                level={inputLevel}
                                spectrum={inputSpectrum}
                                onClick={toggleRecording}
                              />
                              {!isSendingAnswer && (
                                <p className="text-center text-sm font-bold text-[#0F2854]">
                                  {isRecording ? 'Nhấn để dừng ghi âm' : 'Ghi âm lại câu trả lời phụ'}
                                </p>
                              )}
                              {!isRecording && !isSendingAnswer && (
                                <button
                                  type="button"
                                  data-space-ignore="true"
                                  onClick={() => setReRecordTarget(null)}
                                  className="text-sm font-bold text-[#1C4D8D] hover:underline"
                                >
                                  Hủy ghi âm lại
                                </button>
                              )}
                            </div>
                          )}
                        </div>
                      )
                    })}
                  </div>
                )}
              </div>
            )}

            {/* Đang làm câu phụ: sau khi có đáp án — input + nút ghi lại gọn trên hàng tiêu đề + mic dưới câu đó */}
            {activeFollowUp && Boolean(savedFollowUpAnswer) && (
              <div className="flex flex-col gap-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label
                    htmlFor="mock-transcript-active-fu"
                    className="text-sm font-semibold text-[#0F2854]"
                  >
                    Câu trả lời phụ
                  </label>
                  {!isMicOpenForFollowUp(activeFollowUp.answerId) &&
                    !isRecording &&
                    !isSendingAnswer && (
                      <button
                        type="button"
                        data-space-ignore="true"
                        onClick={() =>
                          setReRecordTarget({
                            kind: 'followUp',
                            answerId: activeFollowUp.answerId,
                            questionId: question.id,
                          })
                        }
                        className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-[#4988C4] bg-white px-3 text-xs font-bold text-[#1C4D8D] transition hover:border-[#1C4D8D] hover:bg-[#E7F3FB]"
                      >
                        <Mic className="size-3.5" aria-hidden="true" />
                        Ghi âm lại
                      </button>
                    )}
                </div>
                <p className="text-xs leading-relaxed text-[#1E3A5F]">
                  {isVoiceOnly ? (
                    'Văn bản bóc băng chỉ để xem — không thể chỉnh sửa thủ công. Hãy bấm Ghi âm lại nếu cần điều chỉnh.'
                  ) : (
                    <>
                      Nội dung chỉnh sửa được lưu tự động và dùng khi nộp bài.{' '}
                      {activeBufferDeadlineMs !== null && bufferRemainingSeconds > 0
                        ? `· Thời gian hiệu đính: còn ${bufferRemainingSeconds}s (tối đa ${configuredBufferSeconds}s).`
                        : `· Thời gian hiệu đính: ${configuredBufferSeconds}s.`}
                    </>
                  )}
                </p>
                <textarea
                  id="mock-transcript-active-fu"
                  data-transcript-fit
                  ref={transcriptAreaRef}
                  rows={4}
                  value={draft}
                  data-space-ignore="true"
                  readOnly={isVoiceOnly}
                  aria-readonly={isVoiceOnly ? 'true' : undefined}
                  disabled={isRecording && isMicOpenForFollowUp(activeFollowUp.answerId)}
                  onChange={(event) => {
                    if (isVoiceOnly) return
                    fitTranscriptTextarea(event.currentTarget)
                    const value = event.target.value
                    const answerId = activeFollowUp.answerId
                    setFollowUpDrafts((current) => {
                      const next = { ...current, [answerId]: value }
                      followUpDraftsRef.current = next
                      return next
                    })
                    scheduleFollowUpDraftPersist(answerId)
                  }}
                  onBlur={() => {
                    if (isVoiceOnly) return
                    if (draftSaveTimerRef.current !== null) {
                      window.clearTimeout(draftSaveTimerRef.current)
                      draftSaveTimerRef.current = null
                    }
                    void persistFollowUpTranscript(activeFollowUp.answerId).catch(
                      (error: unknown) => {
                        if (getMockExamErrorStatus(error) === 410) {
                          void finalizeExam('timeout')
                          return
                        }
                        setAnswerError(
                          getMockExamErrorDetail(
                            error,
                            'Không thể lưu nội dung trả lời đã chỉnh sửa.',
                          ),
                        )
                      },
                    )
                  }}
                  className={cn(
                    'min-h-[112px] w-full resize-y rounded-2xl border px-4 py-3 text-[15px] leading-7 font-medium outline-none disabled:opacity-60',
                    isVoiceOnly
                      ? 'cursor-default border-[#9EB7D2] bg-[#f4f7fb] text-[#1E3A5F]'
                      : 'border-[#4988C4] bg-white text-[#0F2854] focus:ring-2 focus:ring-[#4988C4]/30',
                  )}
                />
                {isMicOpenForFollowUp(activeFollowUp.answerId) && (
                  <div className="flex flex-col items-center gap-2 pt-1">
                    <RecordingMicButton
                      recording={isRecording}
                      processing={isSendingAnswer}
                      elapsedLabel={formatClock(recordingSeconds)}
                      level={inputLevel}
                      spectrum={inputSpectrum}
                      onClick={toggleRecording}
                    />
                    <p className="flex items-center justify-center gap-2 text-center text-sm font-bold text-[#0F2854]">
                      {isSendingAnswer && !isRecording && (
                        <LoaderCircle className="size-4 animate-spin text-[#1C4D8D]" aria-hidden="true" />
                      )}
                      {isRecording
                        ? 'Nhấn để dừng ghi âm'
                        : isSendingAnswer
                          ? 'Đang nhận diện câu trả lời phụ…'
                          : 'Ghi âm lại câu trả lời phụ'}
                    </p>
                    {!isRecording && !isSendingAnswer && (
                      <button
                        type="button"
                        data-space-ignore="true"
                        onClick={() => setReRecordTarget(null)}
                        className="text-sm font-bold text-[#1C4D8D] hover:underline"
                      >
                        Hủy ghi âm lại
                      </button>
                    )}
                  </div>
                )}
              </div>
            )}

            {/* Lần ghi đầu (chưa có đáp án): mic dưới câu hỏi */}
            {showFirstPassMic && (
              <div className="flex flex-col items-center gap-2">
                <RecordingMicButton
                  recording={isRecording}
                  processing={isSendingAnswer}
                  elapsedLabel={formatClock(recordingSeconds)}
                  level={inputLevel}
                  spectrum={inputSpectrum}
                  onClick={toggleRecording}
                />
                {!isSendingAnswer && (
                  <p className="text-center text-sm font-bold text-[#0F2854]">
                    {isRecording ? 'Nhấn để dừng ghi âm' : 'Nhấn để bắt đầu ghi âm'}
                  </p>
                )}
                <p className="text-center text-xs leading-relaxed text-[#1E3A5F]">
                  Nhấn nút hoặc phím{' '}
                  <kbd className="rounded bg-[#F4FBFD] px-1.5 py-0.5 font-bold text-[#0F2854]">
                    Space
                  </kbd>{' '}
                  để bật/tắt. Dừng để xem nội dung đã ghi.
                </p>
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
              issue={recorderMicIssue}
              connectionState={recorderConnectionState}
              deviceLabel={recorderDeviceLabel}
              preserveWorkNotice
              onRetry={reconnectMicrophone}
            />
            {(answerError || recorderError) && (
              <p className="text-sm leading-relaxed text-[#b8344b]">
                {answerError || recorderError}
              </p>
            )}
            {submitError && <p className="text-sm leading-relaxed text-[#9f1239]">{submitError}</p>}

            <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
              <button
                type="button"
                data-space-ignore="true"
                onClick={() => void moveToQuestion(questionIndex - 1)}
                disabled={questionIndex <= 0 || isRecording || isSendingAnswer || secondsLeft <= 0}
                className="inline-flex min-h-10 items-center gap-2 rounded-xl border border-[#4988C4] bg-white px-4 text-sm font-bold text-[#0F2854] shadow-[0_3px_8px_rgba(23,48,96,0.05)] enabled:hover:-translate-y-0.5 enabled:hover:border-[#4988C4] disabled:opacity-40 motion-reduce:transform-none"
              >
                <ArrowLeft className="size-4" />
                Câu trước
              </button>
              <div className="flex flex-wrap items-center justify-end gap-2">
                {activeFollowUp && !savedFollowUpAnswer && (
                  <button
                    type="button"
                    data-space-ignore="true"
                    onClick={() => void advanceToNextMainQuestion()}
                    disabled={isRecording || isSendingAnswer || secondsLeft <= 0}
                    className="inline-flex min-h-10 items-center gap-2 rounded-xl border border-[#4988C4] bg-white px-4 text-sm font-bold text-[#0F2854] shadow-[0_3px_8px_rgba(23,48,96,0.05)] enabled:hover:-translate-y-0.5 enabled:hover:border-[#4988C4] disabled:opacity-40 motion-reduce:transform-none"
                  >
                    Bỏ qua câu phụ
                    <ArrowRight className="size-4" />
                  </button>
                )}
                {activeFollowUp && savedFollowUpAnswer && (
                  <button
                    type="button"
                    data-space-ignore="true"
                    onClick={() => void continueAfterFollowUp()}
                    disabled={isRecording || isSendingAnswer || secondsLeft <= 0}
                    className={primaryFooterActionClass}
                  >
                    {queuedFollowUp ? 'Câu phụ tiếp' : isLastQuestion ? 'Xong câu phụ' : 'Câu tiếp'}
                    <ArrowRight className="size-4" />
                  </button>
                )}
                {!activeFollowUp && !isLastQuestion && !savedAnswer && (
                  <button
                    type="button"
                    data-space-ignore="true"
                    onClick={() => void moveToQuestion(questionIndex + 1)}
                    disabled={isRecording || isSendingAnswer || secondsLeft <= 0}
                    className="inline-flex min-h-10 items-center gap-2 rounded-xl border border-[#4988C4] bg-white px-4 text-sm font-bold text-[#0F2854] shadow-[0_3px_8px_rgba(23,48,96,0.05)] enabled:hover:-translate-y-0.5 enabled:hover:border-[#4988C4] disabled:opacity-40 motion-reduce:transform-none"
                  >
                    Bỏ qua
                    <ArrowRight className="size-4" />
                  </button>
                )}
                {!activeFollowUp && savedAnswer && queuedFollowUp && (
                  <>
                    <button
                      type="button"
                      data-space-ignore="true"
                      onClick={() => void advanceToNextMainQuestion()}
                      disabled={isRecording || isSendingAnswer || secondsLeft <= 0}
                      className="inline-flex min-h-10 items-center gap-2 rounded-xl border border-[#4988C4] bg-white px-4 text-sm font-bold text-[#0F2854] shadow-[0_3px_8px_rgba(23,48,96,0.05)] enabled:hover:-translate-y-0.5 enabled:hover:border-[#4988C4] disabled:opacity-40 motion-reduce:transform-none"
                    >
                      Bỏ qua câu phụ
                      <ArrowRight className="size-4" />
                    </button>
                    <button
                      type="button"
                      data-space-ignore="true"
                      onClick={() => void openQueuedFollowUp()}
                      disabled={isRecording || isSendingAnswer || secondsLeft <= 0}
                      className={primaryFooterActionClass}
                    >
                      Câu hỏi phụ
                      <ArrowRight className="size-4" />
                    </button>
                  </>
                )}
                {!activeFollowUp && savedAnswer && !queuedFollowUp && !isLastQuestion && (
                  <button
                    type="button"
                    data-space-ignore="true"
                    onClick={() => void moveToQuestion(questionIndex + 1)}
                    disabled={isRecording || isSendingAnswer || secondsLeft <= 0}
                    className={
                      isSubmitPrimary ? secondaryFooterActionClass : primaryFooterActionClass
                    }
                  >
                    Câu tiếp
                    <ArrowRight className="size-4" />
                  </button>
                )}
                <button
                  type="button"
                  data-space-ignore="true"
                  onClick={() => void handleSubmit()}
                  disabled={isRecording || isSendingAnswer}
                  className={isSubmitPrimary ? primaryFooterActionClass : secondaryFooterActionClass}
                >
                  Nộp bài
                </button>
              </div>
            </div>
          </section>
        ) : (
          <section className="flex w-full flex-1 flex-col items-center justify-center rounded-2xl border border-[#9EB7D2] bg-white px-6 py-8 text-center shadow-[0_16px_40px_rgba(31,61,105,0.06)]">
            <p className="text-sm text-[#1E3A5F]">
              Ca thi không có câu hỏi. Bạn có thể nộp để đóng phiên.
            </p>
            <button
              type="button"
              data-space-ignore="true"
              onClick={handleSubmit}
              className="mt-5 inline-flex h-10 items-center rounded-full bg-[#f5c518] px-5 text-sm font-bold text-[#1b1600] transition-colors enabled:hover:bg-[#e5b40f]"
            >
              Nộp bài
            </button>
          </section>
        )}
      </div>
      {warningDialog}
    </div>
  )
}
