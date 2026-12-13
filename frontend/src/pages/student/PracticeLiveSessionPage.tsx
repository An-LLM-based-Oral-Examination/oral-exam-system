import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Award,
  CheckCircle2,
  ChevronDown,
  Clock3,
  Headphones,
  LoaderCircle,
  MessageSquareText,
  Mic,
  Mic2,
  MicOff,
  Radio,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Volume2,
  WifiOff,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import { userMessage } from '@/lib/userMessage'
import { ds } from '@/design/system'
import { FilterDropMenu } from '@/components/common/FilterDropMenu'
import { LoadingState } from '@/components/common/LoadingState'
import { fieldLabelClass } from '@/components/common/formFieldClasses'
import { useAuth } from '@/hooks/useAuth'
import { courseService } from '@/services/course.service'
import { practiceService } from '@/services/practice.service'
import {
  GeminiLiveSessionController,
  coalesceTurns,
  getAudioContextConstructor,
  getDefaultPersonaForCourse,
  getLivePersonaLabel,
  getLiveTerminationReasonLabel,
  validateAudioWorkletSupport,
  type GuardToolEvent,
  type PreflightMicHandle,
} from '@/services/geminiLiveAudio'
import {
  clearLiveDraft,
  findRecoverableLiveDraft,
  saveLiveDraft,
  type LivePracticeDraft,
} from '@/utils/livePracticeStorage'
import type {
  CompleteLivePracticeSessionRequest,
  CompleteLivePracticeSessionResponse,
  CourseDto,
  CreateLivePracticeTokenResponse,
  LivePracticePersona,
  LivePracticeTerminationReason,
  LivePracticeTurn,
  PracticeDifficulty,
  PracticeRuntimeConfigDto,
} from '@/types/practice.types'

export type LiveSessionState =
  | 'IDLE'
  | 'PREFLIGHT_MIC'
  | 'REQUESTING_TOKEN'
  | 'CONNECTING_WS'
  | 'INTERVIEWING'
  | 'WARNING_OFF_TOPIC'
  | 'RECOVERABLE_DISCONNECT'
  | 'FINALIZING'
  | 'COMPLETED'
  | 'ERROR_FALLBACK'

export interface PracticeLiveSessionPageProps {
  createLiveController?: () => GeminiLiveSessionController
}

interface LiveRouteLocationState {
  courseId?: string
  courseCode?: string
  courseName?: string
  persona?: LivePracticePersona
  difficulty?: PracticeDifficulty | ''
}

interface LiveErrorFallback {
  status?: number
  title: string
  detail: string
  reassureQuotaNotDeducted?: boolean
  canRetryComplete?: boolean
  canRetryPreflight?: boolean
}

const PERSONA_OPTIONS: Array<{
  value: LivePracticePersona
  label: string
  helper: string
}> = [
  {
    value: 'se_tech_lead',
    label: 'Tech Lead chuyên ngành (SE)',
    helper: 'Phản biện kỹ thuật, trade-off và tình huống thực tế bằng Tiếng Việt.',
  },
  {
    value: 'se_client',
    label: 'Khách hàng dự án (BA / SWR)',
    helper: 'Khai thác yêu cầu nghiệp vụ, phạm vi và xử lý ngoại lệ.',
  },
  {
    value: 'ent_examiner',
    label: 'Giám khảo Speaking (Tiếng Anh)',
    helper: 'Giao tiếp 100% Tiếng Anh cho các học phần ENT/ENG.',
  },
]

const DIFFICULTY_CHOICES: Array<{ value: '' | PracticeDifficulty; label: string }> = [
  { value: '', label: 'Tự động theo ngân hàng đề' },
  { value: 'easy', label: 'Dễ' },
  { value: 'medium', label: 'Trung bình' },
  { value: 'hard', label: 'Khó' },
]

const TURN_WATCHDOG_MS = 8_000
const WRAP_UP_WARNING_SECONDS = 45
const EARLY_ABORT_MAX_SECONDS = 15
const VOICE_ACTIVITY_RMS_THRESHOLD = 0.015

function formatTimer(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds))
  const mins = Math.floor(safe / 60)
  const secs = safe % 60
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`
}

function classifyLiveScore(score: number): { label: string; className: string } {
  if (score >= 9.0) return { label: 'Xuất sắc', className: 'bg-[#edfbf6] text-[#0f765b]' }
  if (score >= 8.0) return { label: 'Giỏi', className: 'bg-[#eefbf4] text-[#14765e]' }
  if (score >= 6.5) return { label: 'Khá', className: 'bg-[#4988C4]/16 text-[#1C4D8D]' }
  if (score >= 5.0) return { label: 'Trung bình', className: 'bg-[#fff8eb] text-[#8a5511]' }
  return { label: 'Yếu', className: 'bg-[#fff1f3] text-[#b8344b]' }
}

function readErrorStatus(error: unknown): number | undefined {
  if (typeof error === 'object' && error !== null && 'status' in error) {
    const status = (error as { status?: unknown }).status
    if (typeof status === 'number' && Number.isFinite(status)) return status
  }
  return undefined
}

function parsePersonaParam(raw: string | null | undefined): LivePracticePersona | null {
  if (raw === 'se_tech_lead' || raw === 'se_client' || raw === 'ent_examiner') return raw
  return null
}

function parseDifficultyParam(raw: string | null | undefined): '' | PracticeDifficulty {
  if (raw === 'easy' || raw === 'medium' || raw === 'hard') return raw
  return ''
}

export function PracticeLiveSessionPage({
  createLiveController,
}: PracticeLiveSessionPageProps = {}) {
  const navigate = useNavigate()
  const location = useLocation()
  const [searchParams] = useSearchParams()
  const { user } = useAuth()
  const userId = user?.id ?? ''
  const locationState = (location.state as LiveRouteLocationState | null) ?? null

  const [courses, setCourses] = useState<CourseDto[]>([])
  const [selectedCourseId, setSelectedCourseId] = useState(
    () => searchParams.get('courseId') ?? searchParams.get('course') ?? locationState?.courseId ?? '',
  )
  const [personaOverride, setPersonaOverride] = useState<LivePracticePersona | null>(
    () => parsePersonaParam(searchParams.get('persona')) ?? locationState?.persona ?? null,
  )
  const [difficulty, setDifficulty] = useState<'' | PracticeDifficulty>(
    () =>
      parseDifficultyParam(searchParams.get('difficulty')) ||
      parseDifficultyParam(locationState?.difficulty),
  )

  const [runtimeConfig, setRuntimeConfig] = useState<PracticeRuntimeConfigDto | null>(null)
  const [isLoadingSetup, setIsLoadingSetup] = useState(true)
  const [setupError, setSetupError] = useState('')

  // 9-state deterministic FSM
  const [fsmState, setFsmState] = useState<LiveSessionState>('IDLE')
  const [errorFallback, setErrorFallback] = useState<LiveErrorFallback | null>(null)
  const [statusNotice, setStatusNotice] = useState('')

  // Pre-flight mic state
  const [micLevel, setMicLevel] = useState(0)
  const [micDeviceLabel, setMicDeviceLabel] = useState('')
  const [headphoneConfirmed, setHeadphoneConfirmed] = useState(false)
  const [micDisconnected, setMicDisconnected] = useState(false)
  const [isReconnectingMic, setIsReconnectingMic] = useState(false)

  // Active session state
  const [tokenSession, setTokenSession] = useState<CreateLivePracticeTokenResponse | null>(null)
  const [turns, setTurns] = useState<LivePracticeTurn[]>([])
  const [studentPartial, setStudentPartial] = useState('')
  const [examinerPartial, setExaminerPartial] = useState('')
  const [aiSpeaking, setAiSpeaking] = useState(false)
  const [pushToTalkMode, setPushToTalkMode] = useState(false)
  const [pushToTalkTalking, setPushToTalkTalking] = useState(false)
  const [elapsedSeconds, setElapsedSeconds] = useState(0)
  const [offTopicStrikes, setOffTopicStrikes] = useState(0)
  const [warningReason, setWarningReason] = useState('')
  const [idleWarningRemainingSec, setIdleWarningRemainingSec] = useState<number | null>(null)
  const [showStuckTurnNudge, setShowStuckTurnNudge] = useState(false)
  const [nudgeCooldownNotice, setNudgeCooldownNotice] = useState('')

  // Completion / Scorecard state
  const [scorecard, setScorecard] = useState<CompleteLivePracticeSessionResponse | null>(null)
  const [showTranscriptInScorecard, setShowTranscriptInScorecard] = useState(false)
  const [pendingCompletePayload, setPendingCompletePayload] = useState<{
    sessionId: string
    payload: CompleteLivePracticeSessionRequest
  } | null>(null)
  const [recoverableDraft, setRecoverableDraft] = useState<LivePracticeDraft | null>(null)

  // Refs for race-free lifecycle & timer logic
  const controllerRef = useRef<GeminiLiveSessionController | null>(null)
  const preflightRef = useRef<PreflightMicHandle | null>(null)
  const fsmStateRef = useRef<LiveSessionState>('IDLE')
  const tokenSessionRef = useRef<CreateLivePracticeTokenResponse | null>(null)
  const turnsRef = useRef<LivePracticeTurn[]>([])
  const studentPartialRef = useRef('')
  const examinerPartialRef = useRef('')
  const offTopicStrikesRef = useRef(0)
  const startedAtMsRef = useRef(0)
  const lastStudentActivityMsRef = useRef(0)
  const waitingForExaminerSinceMsRef = useRef<number | null>(null)
  const aiSpeakingRef = useRef(false)
  const pushToTalkModeRef = useRef(false)
  const busyActionRef = useRef(false)
  const finalizingRef = useRef(false)
  const finalizedOrAbortedRef = useRef(false)
  const mountedRef = useRef(true)
  const transcriptEndRef = useRef<HTMLDivElement>(null)

  const setFsmStateSync = useCallback((next: LiveSessionState) => {
    fsmStateRef.current = next
    setFsmState(next)
  }, [])

  const setStudentPartialSync = useCallback((text: string) => {
    studentPartialRef.current = text
    setStudentPartial(text)
  }, [])

  const setExaminerPartialSync = useCallback((text: string) => {
    examinerPartialRef.current = text
    setExaminerPartial(text)
  }, [])

  useEffect(() => {
    fsmStateRef.current = fsmState
  }, [fsmState])

  useEffect(() => {
    tokenSessionRef.current = tokenSession
  }, [tokenSession])

  useEffect(() => {
    turnsRef.current = turns
  }, [turns])

  useEffect(() => {
    studentPartialRef.current = studentPartial
  }, [studentPartial])

  useEffect(() => {
    examinerPartialRef.current = examinerPartial
  }, [examinerPartial])

  useEffect(() => {
    offTopicStrikesRef.current = offTopicStrikes
  }, [offTopicStrikes])

  useEffect(() => {
    aiSpeakingRef.current = aiSpeaking
  }, [aiSpeaking])

  useEffect(() => {
    pushToTalkModeRef.current = pushToTalkMode
  }, [pushToTalkMode])

  const selectedCourse = useMemo(
    () => courses.find((course) => course.id === selectedCourseId) ?? null,
    [courses, selectedCourseId],
  )
  const persona = useMemo<LivePracticePersona>(
    () =>
      personaOverride ??
      getDefaultPersonaForCourse(
        selectedCourse?.code ?? locationState?.courseCode,
        selectedCourse?.name ?? locationState?.courseName,
      ),
    [
      locationState?.courseCode,
      locationState?.courseName,
      personaOverride,
      selectedCourse?.code,
      selectedCourse?.name,
    ],
  )

  const liveEnabled = runtimeConfig?.liveEnabled ?? true
  const maxSessionsPerDay = runtimeConfig?.liveMaxSessionsPerCoursePerDay ?? 3
  const remainingToday = runtimeConfig?.liveRemainingSessionsTodayForCourse ?? null
  const configuredMaxDurationSec = runtimeConfig?.liveMaxDurationSeconds ?? 300
  const maxDurationSeconds = tokenSession?.maxDurationSeconds ?? configuredMaxDurationSec
  const idleTimeoutSeconds =
    tokenSession?.idleTimeoutSeconds ?? runtimeConfig?.liveIdleTimeoutSeconds ?? 45
  const maxOffTopicStrikes =
    tokenSession?.maxOffTopicStrikes ?? runtimeConfig?.liveMaxOffTopicStrikes ?? 2

  const remainingSeconds = Math.max(0, maxDurationSeconds - elapsedSeconds)
  const hadAnyUserTurn = useMemo(
    () =>
      turns.some((turn) => turn.role === 'student' && turn.text.trim().length > 0) ||
      studentPartial.trim().length > 0,
    [studentPartial, turns],
  )
  const canEarlyAbort =
    (fsmState === 'INTERVIEWING' ||
      fsmState === 'WARNING_OFF_TOPIC' ||
      fsmState === 'RECOVERABLE_DISCONNECT') &&
    elapsedSeconds <= EARLY_ABORT_MAX_SECONDS &&
    !hadAnyUserTurn

  const buildSnapshotTurns = useCallback((): LivePracticeTurn[] => {
    const list: LivePracticeTurn[] = [...turnsRef.current]
    const nowElapsedMs = Math.max(0, Date.now() - startedAtMsRef.current)
    if (studentPartialRef.current.trim()) {
      list.push({
        role: 'student',
        text: studentPartialRef.current.trim(),
        timestampMs: nowElapsedMs,
      })
    }
    if (examinerPartialRef.current.trim()) {
      list.push({
        role: 'examiner',
        text: examinerPartialRef.current.trim(),
        timestampMs: nowElapsedMs,
      })
    }
    return coalesceTurns(list)
  }, [])

  const persistCurrentDraft = useCallback(
    (nextTurns: LivePracticeTurn[], nextStrikes: number) => {
      const active = tokenSessionRef.current
      if (!active) return
      saveLiveDraft({
        sessionId: active.sessionId,
        courseId: selectedCourseId,
        courseCode: active.courseCode,
        questionTitle: active.questionTitle,
        questionContent: active.questionContent,
        cloCode: active.cloCode ?? null,
        persona: active.persona,
        startedAtMs: startedAtMsRef.current,
        durationSeconds: Math.max(0, Math.floor((Date.now() - startedAtMsRef.current) / 1000)),
        offTopicStrikes: nextStrikes,
        turns: nextTurns,
      })
    },
    [selectedCourseId],
  )

  const cleanupMediaAndSocket = useCallback(() => {
    controllerRef.current?.dispose()
    controllerRef.current = null
    preflightRef.current?.dispose()
    preflightRef.current = null
    setAiSpeaking(false)
    setPushToTalkTalking(false)
    setMicLevel(0)
  }, [])

  // Load enrolled courses
  const loadCourses = useCallback(async () => {
    if (!userId) return
    setIsLoadingSetup(true)
    setSetupError('')
    try {
      const enrolled = await courseService.getEnrolledCourses()
      if (!mountedRef.current) return
      setCourses(enrolled)
      setSelectedCourseId((current) => {
        if (current && enrolled.some((item) => item.id === current)) return current
        const matchByCode = current
          ? enrolled.find((item) => item.code.trim().toLowerCase() === current.trim().toLowerCase())
          : undefined
        return matchByCode?.id ?? enrolled[0]?.id ?? ''
      })
    } catch (error) {
      if (!mountedRef.current) return
      setSetupError(userMessage(error, 'Không tải được danh sách môn học đã tham gia.'))
    } finally {
      if (mountedRef.current) setIsLoadingSetup(false)
    }
  }, [userId])

  useEffect(() => {
    mountedRef.current = true
    const timer = window.setTimeout(() => {
      void loadCourses()
    }, 0)
    return () => {
      window.clearTimeout(timer)
      mountedRef.current = false
    }
  }, [loadCourses])

  // Load runtime config when selectedCourseId changes
  useEffect(() => {
    if (!userId || !selectedCourseId) return
    let cancelled = false
    const timer = window.setTimeout(() => {
      if (!cancelled) {
        setRecoverableDraft(findRecoverableLiveDraft(selectedCourseId))
      }
    }, 0)
    void practiceService
      .getRuntimeConfig(selectedCourseId)
      .then((cfg) => {
        if (!cancelled) setRuntimeConfig(cfg)
      })
      .catch(() => {
        if (!cancelled) setRuntimeConfig(null)
      })
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [selectedCourseId, userId])

  // Auto-scroll live subtitles
  useEffect(() => {
    transcriptEndRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'nearest' })
  }, [turns.length, studentPartial, examinerPartial])

  // Finalize and submit transcript to BE /complete
  const submitCompletePayload = useCallback(
    async (sessionId: string, payload: CompleteLivePracticeSessionRequest) => {
      setFsmStateSync('FINALIZING')
      setErrorFallback(null)
      setPendingCompletePayload({ sessionId, payload })

      try {
        const result = await practiceService.completeLiveSession(sessionId, payload)
        if (!mountedRef.current) return
        finalizedOrAbortedRef.current = true
        clearLiveDraft(sessionId)
        setRecoverableDraft(null)
        setPendingCompletePayload(null)
        setScorecard(result)
        setFsmStateSync('COMPLETED')
        if (selectedCourseId) {
          void practiceService
            .getRuntimeConfig(selectedCourseId)
            .then((cfg) => {
              if (mountedRef.current) setRuntimeConfig(cfg)
            })
            .catch(() => undefined)
        }
      } catch (error) {
        if (!mountedRef.current) return
        setFsmStateSync('ERROR_FALLBACK')
        setErrorFallback({
          status: readErrorStatus(error),
          title: 'Chưa thể gửi bài chấm điểm',
          detail: userMessage(
            error,
            'Kết nối tới máy chủ chấm điểm bị gián đoạn. Toàn bộ hội thoại của bạn vẫn được giữ nguyên — hãy bấm Thử nộp lại.',
          ),
          canRetryComplete: true,
        })
      } finally {
        finalizingRef.current = false
      }
    },
    [selectedCourseId, setFsmStateSync],
  )

  const finalizeSession = useCallback(
    async (reason: LivePracticeTerminationReason) => {
      const active = tokenSessionRef.current
      if (!active || finalizingRef.current || finalizedOrAbortedRef.current) return
      finalizingRef.current = true

      // Flush transcripts & stop WS/mic before calling /complete
      controllerRef.current?.flushPendingTranscripts()
      const finalTurns = buildSnapshotTurns()
      const durationSec = Math.max(
        0,
        Math.min(
          active.maxDurationSeconds + 60,
          Math.round((Date.now() - startedAtMsRef.current) / 1000),
        ),
      )
      const strikes = Math.max(0, Math.min(10, offTopicStrikesRef.current))
      turnsRef.current = finalTurns
      setTurns(finalTurns)
      setStudentPartialSync('')
      setExaminerPartialSync('')
      persistCurrentDraft(finalTurns, strikes)
      cleanupMediaAndSocket()

      await submitCompletePayload(active.sessionId, {
        turns: finalTurns,
        durationSeconds: durationSec,
        offTopicStrikes: strikes,
        terminationReason: reason,
      })
    },
    [
      buildSnapshotTurns,
      cleanupMediaAndSocket,
      persistCurrentDraft,
      setExaminerPartialSync,
      setStudentPartialSync,
      submitCompletePayload,
    ],
  )

  const handleSubmitRecoveredDraft = async () => {
    if (!recoverableDraft || finalizingRef.current) return
    finalizingRef.current = true
    const recoveredTurns = coalesceTurns(recoverableDraft.turns)
    turnsRef.current = recoveredTurns
    setTurns(recoveredTurns)
    await submitCompletePayload(recoverableDraft.sessionId, {
      turns: recoveredTurns,
      durationSeconds: Math.max(10, recoverableDraft.durationSeconds),
      offTopicStrikes: Math.max(0, Math.min(10, recoverableDraft.offTopicStrikes)),
      terminationReason: 'connection_lost',
    })
  }

  const handleDiscardRecoveredDraft = () => {
    if (!recoverableDraft) return
    clearLiveDraft(recoverableDraft.sessionId)
    setRecoverableDraft(null)
  }

  // Step 1: Pre-Flight Mic check inside user click gesture (ZERO quota burned on failure)
  const handleRunPreflight = async () => {
    if (busyActionRef.current) return
    if (!selectedCourseId) {
      setSetupError('Vui lòng chọn môn học trước khi bắt đầu.')
      return
    }

    busyActionRef.current = true
    setErrorFallback(null)
    setStatusNotice('')

    try {
      const support = validateAudioWorkletSupport()
      if (!support.supported) {
        setFsmStateSync('ERROR_FALLBACK')
        setErrorFallback({
          title: 'Trình duyệt chưa sẵn sàng cho Phỏng vấn trực tiếp',
          detail:
            support.reason ??
            'Trình duyệt hiện tại không hỗ trợ AudioWorklet hoặc kết nối bảo mật HTTPS.',
          reassureQuotaNotDeducted: true,
        })
        return
      }

      const AudioCtx = getAudioContextConstructor()
      if (!AudioCtx) {
        setFsmStateSync('ERROR_FALLBACK')
        setErrorFallback({
          title: 'Không hỗ trợ Web Audio API',
          detail: 'Vui lòng dùng Chrome, Edge hoặc Safari bản mới để phỏng vấn trực tiếp.',
          reassureQuotaNotDeducted: true,
        })
        return
      }

      cleanupMediaAndSocket()
      // Gọi audioContext.resume() trực tiếp trong user click handler (chính sách autoplay Chrome/Safari/Edge)
      const audioContext = new AudioCtx()
      try {
        if (audioContext.state === 'suspended') {
          await audioContext.resume()
        }
      } catch (resumeErr) {
        if (audioContext.state !== 'closed') {
          void audioContext.close().catch(() => undefined)
        }
        throw resumeErr
      }

      const controller = createLiveController
        ? createLiveController()
        : new GeminiLiveSessionController()
      controllerRef.current = controller

      let handle: PreflightMicHandle
      try {
        handle = await controller.runPreflightMic(audioContext)
      } catch (preflightErr) {
        if (audioContext.state !== 'closed') {
          void audioContext.close().catch(() => undefined)
        }
        throw preflightErr
      }
      if (!mountedRef.current) {
        handle.dispose()
        controller.dispose()
        return
      }

      preflightRef.current = handle
      setMicDeviceLabel(handle.deviceLabel)
      setMicDisconnected(false)
      handle.setOnLevel((rms) => {
        if (!mountedRef.current) return
        setMicLevel(Math.min(1, rms * 3.5))
        if (rms > VOICE_ACTIVITY_RMS_THRESHOLD) {
          lastStudentActivityMsRef.current = Date.now()
          setIdleWarningRemainingSec(null)
        }
      })
      handle.setOnTrackEnded(() => {
        if (!mountedRef.current) return
        if (
          fsmStateRef.current === 'INTERVIEWING' ||
          fsmStateRef.current === 'WARNING_OFF_TOPIC'
        ) {
          setMicDisconnected(true)
        }
      })

      setFsmStateSync('PREFLIGHT_MIC')
    } catch (error) {
      cleanupMediaAndSocket()
      if (!mountedRef.current) return
      const errName = error instanceof Error ? error.name : ''
      const detail =
        errName === 'NotAllowedError' || errName === 'PermissionDeniedError'
          ? 'Bạn đã từ chối quyền truy cập micro. Hãy cấp quyền micro trên thanh địa chỉ trình duyệt rồi thử lại.'
          : errName === 'NotFoundError'
            ? 'Không tìm thấy thiết bị micro nào trên máy. Hãy cắm micro/tai nghe rồi thử lại.'
            : userMessage(
                error,
                'Không thể khởi tạo micro. Hãy kiểm tra quyền trình duyệt hoặc chuyển về luyện tập từng câu.',
              )
      setFsmStateSync('ERROR_FALLBACK')
      setErrorFallback({
        title: 'Chưa thể mở micro',
        detail,
        reassureQuotaNotDeducted: true,
        canRetryPreflight: true,
      })
    } finally {
      busyActionRef.current = false
    }
  }

  // Step 2: Request Ephemeral Token -> Connect WebSocket
  const handleStartLiveInterview = async () => {
    const preflight = preflightRef.current
    const controller = controllerRef.current
    if (busyActionRef.current || !preflight || !controller || !selectedCourseId) return

    busyActionRef.current = true
    finalizingRef.current = false
    finalizedOrAbortedRef.current = false
    setErrorFallback(null)
    setStatusNotice('')
    setWarningReason('')
    offTopicStrikesRef.current = 0
    setOffTopicStrikes(0)
    turnsRef.current = []
    setTurns([])
    setStudentPartialSync('')
    setExaminerPartialSync('')
    setElapsedSeconds(0)
    setIdleWarningRemainingSec(null)
    setShowStuckTurnNudge(false)
    setNudgeCooldownNotice('')
    setScorecard(null)
    setPendingCompletePayload(null)
    setFsmStateSync('REQUESTING_TOKEN')

    let issuedSession: CreateLivePracticeTokenResponse | null = null
    let wsOpened = false

    try {
      issuedSession = await practiceService.createLiveSessionToken({
        courseId: selectedCourseId,
        persona,
        ...(difficulty ? { difficulty } : {}),
      })
      if (!mountedRef.current) {
        practiceService.sendLiveAbortKeepalive(issuedSession.sessionId, {
          reason: 'spa_navigation',
          hadAnyUserTurn: false,
        })
        cleanupMediaAndSocket()
        return
      }

      setTokenSession(issuedSession)
      tokenSessionRef.current = issuedSession
      startedAtMsRef.current = Date.now()
      lastStudentActivityMsRef.current = Date.now()
      waitingForExaminerSinceMsRef.current = null
      setFsmStateSync('CONNECTING_WS')

      const openingPrompt =
        issuedSession.persona === 'ent_examiner'
          ? 'Start the oral interview now with a brief greeting and the main question.'
          : 'Bắt đầu buổi phỏng vấn ngay bây giờ bằng lời chào ngắn và đặt câu hỏi chính.'

      await controller.connect({
        ephemeralToken: issuedSession.ephemeralToken,
        model: issuedSession.model,
        preflight,
        openingPrompt,
        persona: issuedSession.persona,
        callbacks: {
          onOpen: () => {
            if (!mountedRef.current) return
            wsOpened = true
            startedAtMsRef.current = Date.now()
            lastStudentActivityMsRef.current = Date.now()
            setFsmStateSync('INTERVIEWING')
          },
          onStudentPartialTranscript: (text) => {
            if (!mountedRef.current) return
            setStudentPartialSync(text)
            if (text.trim()) {
              lastStudentActivityMsRef.current = Date.now()
              setIdleWarningRemainingSec(null)
              if (fsmStateRef.current === 'WARNING_OFF_TOPIC') {
                setFsmStateSync('INTERVIEWING')
              }
            }
          },
          onExaminerPartialTranscript: (text) => {
            if (!mountedRef.current) return
            setExaminerPartialSync(text)
            if (text.trim()) {
              waitingForExaminerSinceMsRef.current = null
              setShowStuckTurnNudge(false)
            }
          },
          onTurnCommitted: (turn) => {
            if (!mountedRef.current) return
            const nextTurns = coalesceTurns([...turnsRef.current, turn])
            turnsRef.current = nextTurns
            setTurns(nextTurns)
            persistCurrentDraft(nextTurns, offTopicStrikesRef.current)
            if (turn.role === 'student') {
              lastStudentActivityMsRef.current = Date.now()
              setIdleWarningRemainingSec(null)
              waitingForExaminerSinceMsRef.current = Date.now()
            } else {
              waitingForExaminerSinceMsRef.current = null
              setShowStuckTurnNudge(false)
            }
          },
          onTurnComplete: () => {
            if (!mountedRef.current) return
            waitingForExaminerSinceMsRef.current = null
            setShowStuckTurnNudge(false)
          },
          onInterrupted: () => {
            if (!mountedRef.current) return
            setAiSpeaking(false)
          },
          onPlaybackStateChange: (playing) => {
            if (!mountedRef.current) return
            setAiSpeaking(playing)
            if (playing) {
              waitingForExaminerSinceMsRef.current = null
              setShowStuckTurnNudge(false)
              lastStudentActivityMsRef.current = Date.now()
              setIdleWarningRemainingSec(null)
            }
          },
          onGuardEvent: (event: GuardToolEvent) => {
            if (!mountedRef.current) return
            const active = tokenSessionRef.current
            const strikeLimit = active?.maxOffTopicStrikes ?? 2

            if (event.eventType === 'PROMPT_INJECTION') {
              const nextStrikes = Math.max(offTopicStrikesRef.current + 1, event.strikeCount, 1)
              offTopicStrikesRef.current = nextStrikes
              setOffTopicStrikes(nextStrikes)
              setWarningReason(event.reason)
              void finalizeSession('prompt_injection_terminated')
              return
            }

            if (event.eventType === 'OFF_TOPIC_WARNING') {
              const nextStrikes = Math.max(offTopicStrikesRef.current + 1, event.strikeCount)
              offTopicStrikesRef.current = nextStrikes
              setOffTopicStrikes(nextStrikes)
              setWarningReason(event.reason)
              persistCurrentDraft(turnsRef.current, nextStrikes)

              if (nextStrikes >= strikeLimit) {
                void finalizeSession('off_topic_terminated')
              } else {
                setFsmStateSync('WARNING_OFF_TOPIC')
              }
              return
            }

            if (event.eventType === 'INTERVIEW_COMPLETE') {
              setStatusNotice('Giám khảo đã kết thúc câu hỏi cuối cùng. Đang tổng hợp bảng điểm...')
              void finalizeSession('completed_by_student')
            }
          },
          onGoAway: () => {
            if (!mountedRef.current) return
            setStatusNotice(
              'Máy chủ phỏng vấn sắp đóng phiên. Hệ thống đang lưu và chấm điểm phần bạn đã trả lời...',
            )
            const elapsed = Math.floor((Date.now() - startedAtMsRef.current) / 1000)
            const maxSec = tokenSessionRef.current?.maxDurationSeconds ?? 300
            const reason: LivePracticeTerminationReason =
              maxSec - elapsed <= 5 ? 'time_limit_reached' : 'connection_lost'
            void finalizeSession(reason)
          },
          onError: (msg) => {
            if (!mountedRef.current) return
            if (
              fsmStateRef.current === 'INTERVIEWING' ||
              fsmStateRef.current === 'WARNING_OFF_TOPIC'
            ) {
              setStatusNotice(msg)
            }
          },
          onClose: ({ wasIntentional }) => {
            if (!mountedRef.current) return
            if (wasIntentional || finalizingRef.current || finalizedOrAbortedRef.current) return
            const state = fsmStateRef.current
            if (state === 'INTERVIEWING' || state === 'WARNING_OFF_TOPIC') {
              const preserved = buildSnapshotTurns()
              turnsRef.current = preserved
              setTurns(preserved)
              setStudentPartialSync('')
              setExaminerPartialSync('')
              persistCurrentDraft(preserved, offTopicStrikesRef.current)
              cleanupMediaAndSocket()
              setFsmStateSync('RECOVERABLE_DISCONNECT')
            }
          },
        },
      })
    } catch (error) {
      cleanupMediaAndSocket()
      if (!mountedRef.current) return

      // Nếu đã cấp token nhưng WS lỗi trước khi vào INTERVIEWING -> gọi /abort để hoàn quota
      if (issuedSession && !wsOpened) {
        finalizedOrAbortedRef.current = true
        void practiceService
          .abortLiveSession(issuedSession.sessionId, {
            reason: 'ws_connect_failed',
            hadAnyUserTurn: false,
          })
          .catch(() => undefined)
        setFsmStateSync('ERROR_FALLBACK')
        setErrorFallback({
          status: 503,
          title: 'Không thể kết nối phòng phỏng vấn trực tiếp',
          detail:
            'Kết nối âm thanh thời gian thực gặp sự cố trước khi bắt đầu. Hệ thống đã gửi yêu cầu hoàn lượt trong ngày cho bạn.',
          reassureQuotaNotDeducted: true,
        })
        return
      }

      const status = readErrorStatus(error)
      const fallbackDetail =
        status === 503
          ? 'Dịch vụ Phỏng vấn trực tiếp tạm thời gián đoạn. Lượt luyện tập trong ngày của bạn KHÔNG bị trừ — bạn có thể chuyển ngay sang Luyện tập từng câu.'
          : status === 429
            ? 'Bạn đã dùng hết hạn ngạch Phỏng vấn trực tiếp hôm nay cho môn học này (làm mới lúc 00:00 GMT+7). Bạn vẫn có thể luyện tập từng câu không giới hạn.'
            : status === 409
              ? 'Bạn đang có một phiên phỏng vấn trực tiếp khác chưa đóng. Vui lòng hoàn tất hoặc chờ phiên trước tự đóng rồi thử lại.'
              : status === 404
                ? 'Môn học này hiện chưa có câu hỏi đã duyệt phù hợp để bắt đầu phỏng vấn trực tiếp.'
                : status === 403
                  ? userMessage(
                      error,
                      'Tính năng Phỏng vấn trực tiếp đang tạm tắt hoặc bạn chưa tham gia lớp của môn học này.',
                    )
                  : userMessage(error, 'Không thể khởi tạo phiên phỏng vấn trực tiếp lúc này.')

      setFsmStateSync('ERROR_FALLBACK')
      setErrorFallback({
        status,
        title:
          status === 429
            ? 'Đã hết lượt phỏng vấn trực tiếp hôm nay'
            : status === 503
              ? 'Phỏng vấn trực tiếp tạm thời gián đoạn'
              : 'Không thể bắt đầu phiên phỏng vấn',
        detail: fallbackDetail,
        reassureQuotaNotDeducted: status === 503,
      })
    } finally {
      busyActionRef.current = false
    }
  }

  // Active 1s timer: countdown, wrap-up warning, idle silence guard, turn watchdog
  useEffect(() => {
    if (fsmState !== 'INTERVIEWING' && fsmState !== 'WARNING_OFF_TOPIC') return

    const timer = window.setInterval(() => {
      const now = Date.now()
      const active = tokenSessionRef.current
      if (!active || finalizingRef.current) return

      const nextElapsed = Math.max(0, Math.floor((now - startedAtMsRef.current) / 1000))
      setElapsedSeconds(nextElapsed)

      if (nextElapsed >= active.maxDurationSeconds) {
        void finalizeSession('time_limit_reached')
        return
      }

      // Idle Silence Guard (chỉ tính im lặng khi AI không đang nói)
      const idleLimitSec = active.idleTimeoutSeconds || 45
      const idleWarnSec = Math.max(5, idleLimitSec - 15)
      if (!aiSpeakingRef.current) {
        const silentSec = Math.floor((now - lastStudentActivityMsRef.current) / 1000)
        if (silentSec >= idleLimitSec) {
          void finalizeSession('idle_timeout')
          return
        }
        if (silentSec >= idleWarnSec) {
          setIdleWarningRemainingSec(Math.max(1, idleLimitSec - silentSec))
        } else {
          setIdleWarningRemainingSec(null)
        }
      } else {
        setIdleWarningRemainingSec(null)
      }

      // Turn Watchdog (8s sau khi sinh viên nói xong mà AI chưa phản hồi)
      const waitingSince = waitingForExaminerSinceMsRef.current
      if (waitingSince !== null && !aiSpeakingRef.current && now - waitingSince >= TURN_WATCHDOG_MS) {
        setShowStuckTurnNudge(true)
      }
    }, 1000)

    return () => window.clearInterval(timer)
  }, [finalizeSession, fsmState])

  // Push-to-Talk Spacebar keyboard support
  useEffect(() => {
    if (
      !pushToTalkMode ||
      (fsmState !== 'INTERVIEWING' && fsmState !== 'WARNING_OFF_TOPIC')
    ) {
      return
    }

    const isInteractiveElement = (target: EventTarget | null) => {
      if (!(target instanceof HTMLElement)) return false
      const tag = target.tagName
      return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || tag === 'BUTTON' || tag === 'A'
    }

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.code !== 'Space' || event.repeat || isInteractiveElement(event.target)) return
      event.preventDefault()
      setPushToTalkTalking(true)
      controllerRef.current?.setPushToTalkTalking(true)
      lastStudentActivityMsRef.current = Date.now()
      setIdleWarningRemainingSec(null)
    }

    const handleKeyUp = (event: KeyboardEvent) => {
      if (event.code !== 'Space' || isInteractiveElement(event.target)) return
      event.preventDefault()
      setPushToTalkTalking(false)
      controllerRef.current?.setPushToTalkTalking(false)
      waitingForExaminerSinceMsRef.current = Date.now()
    }

    window.addEventListener('keydown', handleKeyDown)
    window.addEventListener('keyup', handleKeyUp)
    return () => {
      window.removeEventListener('keydown', handleKeyDown)
      window.removeEventListener('keyup', handleKeyUp)
    }
  }, [fsmState, pushToTalkMode])

  // Tab close (pagehide) AND SPA unmount (React Router navigation) keepalive abort + resource cleanup
  useEffect(() => {
    const abortActiveSessionOnLeave = (reason: 'page_unload' | 'spa_navigation') => {
      const state = fsmStateRef.current
      const active = tokenSessionRef.current
      const isLiveActive =
        state === 'CONNECTING_WS' || state === 'INTERVIEWING' || state === 'WARNING_OFF_TOPIC'
      if (active && isLiveActive && !finalizedOrAbortedRef.current && !finalizingRef.current) {
        finalizedOrAbortedRef.current = true
        const hasStudentSpeech =
          turnsRef.current.some((turn) => turn.role === 'student' && turn.text.trim().length > 0) ||
          studentPartialRef.current.trim().length > 0
        practiceService.sendLiveAbortKeepalive(active.sessionId, {
          reason,
          hadAnyUserTurn: hasStudentSpeech,
        })
      }
      controllerRef.current?.dispose()
      controllerRef.current = null
      preflightRef.current?.dispose()
      preflightRef.current = null
    }

    const handlePageHide = () => {
      abortActiveSessionOnLeave('page_unload')
    }

    window.addEventListener('pagehide', handlePageHide)
    return () => {
      window.removeEventListener('pagehide', handlePageHide)
      abortActiveSessionOnLeave('spa_navigation')
    }
  }, [])

  const handleTogglePushToTalk = (nextEnabled: boolean) => {
    setPushToTalkMode(nextEnabled)
    setPushToTalkTalking(false)
    controllerRef.current?.setPushToTalkMode(nextEnabled)
  }

  const handlePttPointerStart = () => {
    if (!pushToTalkModeRef.current) return
    setPushToTalkTalking(true)
    controllerRef.current?.setPushToTalkTalking(true)
    lastStudentActivityMsRef.current = Date.now()
    setIdleWarningRemainingSec(null)
  }

  const handlePttPointerEnd = () => {
    if (!pushToTalkModeRef.current) return
    setPushToTalkTalking(false)
    controllerRef.current?.setPushToTalkTalking(false)
    waitingForExaminerSinceMsRef.current = Date.now()
  }

  const handleNudgeExaminer = () => {
    const activePersona = tokenSessionRef.current?.persona ?? persona
    const sent = controllerRef.current?.nudgeExaminer(activePersona) ?? false
    if (sent) {
      waitingForExaminerSinceMsRef.current = Date.now()
      setShowStuckTurnNudge(false)
      setNudgeCooldownNotice('Đã nhắc giám khảo tiếp tục câu hỏi.')
    } else {
      setNudgeCooldownNotice('Vui lòng chờ tối thiểu 10 giây trước khi nhắc lại.')
    }
  }

  const handleReconnectMic = async () => {
    const controller = controllerRef.current
    if (!controller || isReconnectingMic) return
    setIsReconnectingMic(true)
    try {
      const AudioCtx = getAudioContextConstructor()
      if (!AudioCtx) throw new Error('Trình duyệt không hỗ trợ Web Audio API.')
      const nextCtx = new AudioCtx()
      let nextPreflight: PreflightMicHandle
      try {
        if (nextCtx.state === 'suspended') {
          await nextCtx.resume()
        }
        nextPreflight = await controller.runPreflightMic(nextCtx)
      } catch (err) {
        if (nextCtx.state !== 'closed') {
          void nextCtx.close().catch(() => undefined)
        }
        throw err
      }
      if (!mountedRef.current) {
        nextPreflight.dispose()
        return
      }
      nextPreflight.setOnLevel((rms) => {
        if (!mountedRef.current) return
        setMicLevel(Math.min(1, rms * 3.5))
        if (rms > VOICE_ACTIVITY_RMS_THRESHOLD) {
          lastStudentActivityMsRef.current = Date.now()
          setIdleWarningRemainingSec(null)
        }
      })
      nextPreflight.setOnTrackEnded(() => {
        if (mountedRef.current) setMicDisconnected(true)
      })
      controller.replacePreflightMic(nextPreflight)
      preflightRef.current = nextPreflight
      setMicDeviceLabel(nextPreflight.deviceLabel)
      setMicDisconnected(false)
      setStatusNotice('Đã kết nối lại micro thành công.')
    } catch (error) {
      if (mountedRef.current) {
        setStatusNotice(userMessage(error, 'Chưa thể kết nối lại micro. Bạn có thể bấm Chấm điểm phần đã trả lời.'))
      }
    } finally {
      if (mountedRef.current) setIsReconnectingMic(false)
    }
  }

  const handleEarlyAbort = async () => {
    const active = tokenSessionRef.current
    if (!active || busyActionRef.current || finalizedOrAbortedRef.current) return
    busyActionRef.current = true
    finalizedOrAbortedRef.current = true
    cleanupMediaAndSocket()
    clearLiveDraft(active.sessionId)
    try {
      const result = await practiceService.abortLiveSession(active.sessionId, {
        reason: 'student_cancelled_early',
        hadAnyUserTurn,
      })
      if (!mountedRef.current) return
      setRuntimeConfig((prev) =>
        prev
          ? {
              ...prev,
              liveRemainingSessionsTodayForCourse: result.remainingSessionsTodayForCourse,
            }
          : prev,
      )
      setStatusNotice(
        result.quotaRefunded
          ? `Đã hủy phiên sớm và hoàn lại lượt trong ngày (còn ${result.remainingSessionsTodayForCourse} lượt).`
          : 'Đã hủy phiên phỏng vấn.',
      )
      setTokenSession(null)
      tokenSessionRef.current = null
      setFsmStateSync('IDLE')
    } catch (error) {
      if (!mountedRef.current) return
      setStatusNotice(userMessage(error, 'Đã đóng phiên phỏng vấn trên trình duyệt.'))
      setTokenSession(null)
      tokenSessionRef.current = null
      setFsmStateSync('IDLE')
    } finally {
      busyActionRef.current = false
    }
  }

  const handleRetryComplete = async () => {
    if (!pendingCompletePayload || finalizingRef.current) return
    finalizingRef.current = true
    await submitCompletePayload(pendingCompletePayload.sessionId, pendingCompletePayload.payload)
  }

  const handleResetToIdle = () => {
    cleanupMediaAndSocket()
    setTokenSession(null)
    tokenSessionRef.current = null
    setScorecard(null)
    setErrorFallback(null)
    setWarningReason('')
    turnsRef.current = []
    setTurns([])
    setStudentPartialSync('')
    setExaminerPartialSync('')
    setElapsedSeconds(0)
    offTopicStrikesRef.current = 0
    setOffTopicStrikes(0)
    setMicDisconnected(false)
    setShowTranscriptInScorecard(false)
    setPendingCompletePayload(null)
    setFsmStateSync('IDLE')
  }

  const fallbackPracticePath = selectedCourseId
    ? `/practice?course=${encodeURIComponent(selectedCourseId)}`
    : '/practice'

  const isLiveRunning = fsmState === 'INTERVIEWING' || fsmState === 'WARNING_OFF_TOPIC'
  const showWrapUpBanner = isLiveRunning && remainingSeconds > 0 && remainingSeconds <= WRAP_UP_WARNING_SECONDS
  const isQuotaExhausted = remainingToday !== null && remainingToday <= 0

  return (
    <div className={ds.page}>
      <section className={cn(ds.section, 'overflow-hidden')}>
        <div className="bg-[linear-gradient(118deg,#0F2854_0%,#163E74_58%,#1C4D8D_100%)] px-5 py-5 text-white">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <Link
                  to={fallbackPracticePath}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-white/25 bg-white/10 px-2.5 py-1 text-xs font-semibold text-white transition hover:bg-white/20"
                >
                  <ArrowLeft className="size-3.5" aria-hidden="true" />
                  Về phòng luyện tập
                </Link>
                <span className="inline-flex items-center gap-1 rounded-full border border-white/30 bg-[#BDE8F5]/20 px-2.5 py-0.5 text-xs font-semibold text-[#E7F3FB]">
                  <Radio className="size-3" aria-hidden="true" />
                  Phỏng vấn trực tiếp · Audio-Only
                </span>
              </div>
              <h1 className="mt-2.5 text-xl font-bold tracking-tight sm:text-2xl">
                Phòng Phỏng vấn Phản biện Thời gian thực
              </h1>
              <p className="mt-1 text-sm text-[#d5e2f7]">
                Đối thoại trực tiếp 2 chiều bằng giọng nói, nhận phụ đề tức thì và bảng điểm Rubric sau khi kết thúc.
              </p>
            </div>

            {isLiveRunning && tokenSession ? (
              <div className="flex shrink-0 items-center gap-3 self-start rounded-2xl border border-white/20 bg-white/10 px-4 py-2.5 sm:self-center">
                <div className="text-right">
                  <p className="text-[11px] font-semibold tracking-wide text-[#BDE8F5] uppercase">
                    Thời gian còn lại
                  </p>
                  <p
                    className={cn(
                      'font-mono text-2xl font-black tracking-tight tabular-nums',
                      remainingSeconds <= WRAP_UP_WARNING_SECONDS ? 'text-[#ffd894]' : 'text-white',
                    )}
                    aria-live="off"
                  >
                    {formatTimer(remainingSeconds)}
                  </p>
                </div>
                <div className="h-9 w-px bg-white/20" aria-hidden="true" />
                <div>
                  <p className="text-[11px] font-semibold tracking-wide text-[#BDE8F5] uppercase">
                    Cảnh báo lạc đề
                  </p>
                  <p className="font-mono text-lg font-bold tabular-nums">
                    {offTopicStrikes}/{maxOffTopicStrikes}
                  </p>
                </div>
              </div>
            ) : null}
          </div>
        </div>

        <div className="space-y-4 p-5">
          {statusNotice ? (
            <div
              role="status"
              className="flex items-start gap-2.5 rounded-xl border border-[#9EB7D2] bg-[#E7F3FB] px-4 py-3 text-sm font-medium text-[#0F2854]"
            >
              <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-[#1C4D8D]" aria-hidden="true" />
              <span>{statusNotice}</span>
            </div>
          ) : null}

          {/* STATE 1: IDLE — Course, Persona, Difficulty, Quota & Start Pre-Flight */}
          {fsmState === 'IDLE' ? (
            <div className="space-y-5">
              {isLoadingSetup ? (
                <LoadingState label="Đang tải cấu hình phỏng vấn trực tiếp…" className="min-h-40" />
              ) : setupError ? (
                <div
                  role="alert"
                  className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#f0c5c9] bg-[#fff5f6] px-4 py-3 text-sm text-[#a43c47]"
                >
                  <span>{setupError}</span>
                  <button
                    type="button"
                    onClick={() => void loadCourses()}
                    className={cn(ds.outlineButton, 'h-8 min-h-8 px-3 text-xs')}
                  >
                    <RefreshCw className="size-3.5" aria-hidden="true" />
                    Thử lại
                  </button>
                </div>
              ) : courses.length === 0 ? (
                <div
                  role="status"
                  className="rounded-xl border border-[#f3ddb0] bg-[#fff8eb] px-4 py-4 text-sm text-[#8a641e]"
                >
                  <p className="font-bold">Bạn chưa tham gia lớp học phần nào.</p>
                  <p className="mt-1">
                    Hãy tham gia lớp tại{' '}
                    <Link to="/classes" className="font-bold text-[#1C4D8D] underline">
                      Quản lý lớp học
                    </Link>{' '}
                    trước khi vào phòng phỏng vấn trực tiếp.
                  </p>
                </div>
              ) : (
                <>
                  {recoverableDraft ? (
                    <div
                      role="status"
                      className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#7CB0E0] bg-[#E7F3FB] px-4 py-3 text-sm text-[#0F2854]"
                    >
                      <span className="font-medium">
                        Phát hiện bản nháp phỏng vấn chưa nộp ({recoverableDraft.turns.length} lượt —{' '}
                        <strong>{recoverableDraft.courseCode}</strong>). Bạn có thể nộp chấm điểm ngay hoặc bỏ qua.
                      </span>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={handleDiscardRecoveredDraft}
                          className={cn(ds.outlineButton, 'h-8 min-h-8 px-3 text-xs')}
                        >
                          Bỏ bản nháp
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleSubmitRecoveredDraft()}
                          className={cn(ds.primaryButton, 'h-8 min-h-8 px-3 text-xs')}
                        >
                          Nộp chấm điểm bản nháp
                        </button>
                      </div>
                    </div>
                  ) : null}

                  {!liveEnabled ? (
                    <div
                      role="alert"
                      className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#f3ddb0] bg-[#fff8eb] px-4 py-3 text-sm text-[#8a5511]"
                    >
                      <span className="flex items-start gap-2 font-medium">
                        <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                        Chế độ Phỏng vấn trực tiếp hiện đang được Quản trị viên tạm tắt. Bạn vẫn có thể luyện tập từng câu hoặc trọn gói.
                      </span>
                      <Link to={fallbackPracticePath} className={cn(ds.outlineButton, 'h-8 min-h-8 px-3 text-xs')}>
                        Về Luyện tập từng câu
                      </Link>
                    </div>
                  ) : isQuotaExhausted ? (
                    <div
                      role="alert"
                      className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#f0c5c9] bg-[#fff5f6] px-4 py-3 text-sm text-[#a43c47]"
                    >
                      <span className="flex items-start gap-2 font-medium">
                        <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                        Bạn đã sử dụng hết hạn ngạch Phỏng vấn trực tiếp hôm nay ({maxSessionsPerDay} lượt/ngày GMT+7) cho môn này.
                      </span>
                      <Link to={fallbackPracticePath} className={cn(ds.outlineButton, 'h-8 min-h-8 px-3 text-xs')}>
                        Chuyển sang Luyện tập từng câu
                      </Link>
                    </div>
                  ) : null}

                  <div className="grid gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
                    <div className="space-y-4 rounded-2xl border border-[#9EB7D2] bg-[#F8FBFE] p-4">
                      <div>
                        <span className={fieldLabelClass()}>Môn học phỏng vấn</span>
                        <div className="mt-1.5">
                          <FilterDropMenu
                            label="Chọn môn học phỏng vấn"
                            value={selectedCourseId}
                            onChange={(nextId) => {
                              setSelectedCourseId(nextId)
                              setPersonaOverride(null)
                            }}
                            options={courses.map((course) => ({
                              value: course.id,
                              label: `${course.code} · ${course.name}`,
                            }))}
                            wrapOptions
                            className="w-full"
                          />
                        </div>
                      </div>

                      <fieldset>
                        <legend className={fieldLabelClass()}>Vai diễn giám khảo</legend>
                        <div className="mt-2 grid gap-2.5 sm:grid-cols-3">
                          {PERSONA_OPTIONS.map((opt) => {
                            const active = persona === opt.value
                            return (
                              <label
                                key={opt.value}
                                className={cn(
                                  'cursor-pointer rounded-xl border p-3 transition focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-[#1C4D8D]',
                                  active
                                    ? 'border-[#1C4D8D] bg-[#E7F3FB] shadow-xs'
                                    : 'border-[#CBD8E6] bg-white hover:border-[#4988C4]',
                                )}
                              >
                                <input
                                  type="radio"
                                  name="live-persona"
                                  value={opt.value}
                                  checked={active}
                                  onChange={() => {
                                    setPersonaOverride(opt.value)
                                  }}
                                  className="sr-only"
                                />
                                <p className="text-sm font-bold text-[#0F2854]">{opt.label}</p>
                                <p className="mt-1 text-xs leading-relaxed text-[#1E3A5F]">
                                  {opt.helper}
                                </p>
                              </label>
                            )
                          })}
                        </div>
                      </fieldset>

                      <div>
                        <label htmlFor="live-difficulty-select" className={fieldLabelClass()}>
                          Mức độ câu hỏi mở đầu (tùy chọn)
                        </label>
                        <select
                          id="live-difficulty-select"
                          value={difficulty}
                          onChange={(event) =>
                            setDifficulty(parseDifficultyParam(event.target.value))
                          }
                          className={cn(ds.field, 'mt-1.5 w-full sm:max-w-xs')}
                        >
                          {DIFFICULTY_CHOICES.map((choice) => (
                            <option key={choice.value || 'auto'} value={choice.value}>
                              {choice.label}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>

                    <aside className="flex flex-col justify-between gap-4 rounded-2xl border border-[#9EB7D2] bg-white p-4">
                      <div className="space-y-3">
                        <h2 className="text-sm font-bold text-[#0F2854]">Quy định phiên phỏng vấn</h2>
                        <dl className="space-y-2 text-xs text-[#1E3A5F]">
                          <div className="flex items-center justify-between border-b border-[#E5EEF7] pb-2">
                            <dt>Lượt còn lại hôm nay (môn này)</dt>
                            <dd className="font-mono text-sm font-bold text-[#1C4D8D] tabular-nums">
                              {remainingToday !== null
                                ? `${remainingToday}/${maxSessionsPerDay}`
                                : `Tối đa ${maxSessionsPerDay}/ngày`}
                            </dd>
                          </div>
                          <div className="flex items-center justify-between border-b border-[#E5EEF7] pb-2">
                            <dt>Thời lượng tối đa</dt>
                            <dd className="font-mono font-bold text-[#0F2854] tabular-nums">
                              {Math.round(configuredMaxDurationSec / 60)} phút ({formatTimer(configuredMaxDurationSec)})
                            </dd>
                          </div>
                          <div className="flex items-center justify-between border-b border-[#E5EEF7] pb-2">
                            <dt>Tự đóng khi im lặng</dt>
                            <dd className="font-mono font-bold text-[#0F2854] tabular-nums">
                              {idleTimeoutSeconds} giây
                            </dd>
                          </div>
                          <div className="flex items-center justify-between">
                            <dt>Cảnh báo lạc đề tối đa</dt>
                            <dd className="font-mono font-bold text-[#0F2854] tabular-nums">
                              {maxOffTopicStrikes} lần
                            </dd>
                          </div>
                        </dl>
                        <p className="rounded-xl bg-[#F4FBFD] p-3 text-xs leading-relaxed text-[#1E3A5F]">
                          Âm thanh được truyền trực tiếp để đối thoại và <strong>không lưu file ghi âm</strong>. Chỉ bản ghi hội thoại và bảng điểm Rubric được lưu vào lịch sử luyện tập.
                        </p>
                      </div>

                      <button
                        type="button"
                        onClick={() => void handleRunPreflight()}
                        disabled={!liveEnabled || isQuotaExhausted || !selectedCourseId}
                        className={cn(ds.primaryButton, 'w-full justify-center')}
                      >
                        <Mic2 className="size-4" aria-hidden="true" />
                        Kiểm tra micro &amp; chuẩn bị
                        <ArrowRight className="size-4" aria-hidden="true" />
                      </button>
                    </aside>
                  </div>
                </>
              )}
            </div>
          ) : null}

          {/* STATE 2: PREFLIGHT_MIC — Verify Mic RMS + Headphone Confirmation BEFORE /token */}
          {fsmState === 'PREFLIGHT_MIC' ? (
            <div className="mx-auto max-w-2xl space-y-4 rounded-2xl border border-[#9EB7D2] bg-[#F8FBFE] p-5">
              <div className="flex items-start gap-3">
                <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-[#14765e] text-white">
                  <Mic className="size-5" aria-hidden="true" />
                </span>
                <div>
                  <h2 className="text-base font-bold text-[#0F2854]">
                    Bước kiểm tra micro đã sẵn sàng
                  </h2>
                  <p className="mt-0.5 text-sm text-[#1E3A5F]">
                    Thiết bị đang dùng: <strong className="text-[#0F2854]">{micDeviceLabel}</strong>. Lượt trong ngày chỉ được tính khi bạn bấm bắt đầu bên dưới.
                  </p>
                </div>
              </div>

              <div className="rounded-xl border border-[#CBD8E6] bg-white p-4">
                <div className="flex items-center justify-between text-xs font-semibold text-[#1E3A5F]">
                  <span>Mức tín hiệu micro thời gian thực</span>
                  <span className="font-mono tabular-nums">{Math.round(micLevel * 100)}%</span>
                </div>
                <div
                  className="mt-2 h-2.5 overflow-hidden rounded-full bg-[#E7F3FB]"
                  role="progressbar"
                  aria-label="Mức tín hiệu micro"
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={Math.round(micLevel * 100)}
                >
                  <div
                    className="h-full rounded-full bg-[#14765e] transition-[width] duration-100 motion-reduce:transition-none"
                    style={{ width: `${Math.max(4, Math.round(micLevel * 100))}%` }}
                  />
                </div>
                <p className="mt-2 text-xs text-[#1E3A5F]">
                  Hãy thử nói vài từ để kiểm tra thanh tín hiệu chuyển động ổn định.
                </p>
              </div>

              <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-[#9EB7D2] bg-white p-3.5 text-sm text-[#0F2854]">
                <input
                  type="checkbox"
                  checked={headphoneConfirmed}
                  onChange={(event) => setHeadphoneConfirmed(event.target.checked)}
                  className="mt-0.5 size-4 rounded border-[#7290B0] text-[#1C4D8D] focus:ring-[#4988C4]"
                />
                <span className="flex items-start gap-2">
                  <Headphones className="mt-0.5 size-4 shrink-0 text-[#1C4D8D]" aria-hidden="true" />
                  <span>
                    Tôi đã đeo tai nghe hoặc giảm âm lượng loa ngoài để tránh vọng âm (có thể chuyển sang chế độ <strong>Nhấn để nói / Space</strong> bất cứ lúc nào).
                  </span>
                </span>
              </label>

              <div className="flex flex-wrap items-center justify-end gap-3 pt-1">
                <button
                  type="button"
                  onClick={handleResetToIdle}
                  className={ds.outlineButton}
                >
                  Hủy &amp; quay lại
                </button>
                <button
                  type="button"
                  disabled={!headphoneConfirmed}
                  onClick={() => void handleStartLiveInterview()}
                  className={ds.primaryButton}
                >
                  <Radio className="size-4" aria-hidden="true" />
                  Bắt đầu phỏng vấn ngay
                </button>
              </div>
            </div>
          ) : null}

          {/* STATE 3 & 4: REQUESTING_TOKEN / CONNECTING_WS */}
          {fsmState === 'REQUESTING_TOKEN' || fsmState === 'CONNECTING_WS' ? (
            <div className="mx-auto max-w-xl rounded-2xl border border-[#9EB7D2] bg-[#F8FBFE] px-6 py-10 text-center">
              <LoaderCircle
                className="mx-auto size-9 animate-spin text-[#1C4D8D] motion-reduce:animate-none"
                aria-hidden="true"
              />
              <h2 className="mt-4 text-base font-bold text-[#0F2854]">
                {fsmState === 'REQUESTING_TOKEN'
                  ? 'Đang khởi tạo phiên phỏng vấn và chọn câu hỏi mở đầu…'
                  : 'Đang kết nối luồng âm thanh 2 chiều với Giám khảo AI…'}
              </h2>
              <p className="mt-1.5 text-sm text-[#1E3A5F]">
                Vui lòng giữ nguyên trang này trong vài giây.
              </p>
            </div>
          ) : null}

          {/* STATE 5 & 6: INTERVIEWING & WARNING_OFF_TOPIC */}
          {isLiveRunning && tokenSession ? (
            <div className="space-y-4">
              {fsmState === 'WARNING_OFF_TOPIC' ? (
                <div
                  role="alert"
                  className="flex items-start gap-3 rounded-xl border border-[#e7b96b] bg-[#fff8eb] px-4 py-3 text-sm text-[#8a5511]"
                >
                  <ShieldAlert className="mt-0.5 size-5 shrink-0" aria-hidden="true" />
                  <div>
                    <p className="font-bold">
                      Cảnh báo lạc đề ({offTopicStrikes}/{maxOffTopicStrikes})
                    </p>
                    <p className="mt-0.5">
                      {warningReason || 'Hãy quay lại trọng tâm kiến thức của môn học. Nếu tiếp tục lạc đề, phiên phỏng vấn sẽ tự động đóng và chấm điểm.'}
                    </p>
                  </div>
                </div>
              ) : null}

              {showWrapUpBanner ? (
                <div
                  role="status"
                  className="flex items-center gap-2.5 rounded-xl border border-[#e7b96b] bg-[#fff8eb] px-4 py-2.5 text-sm font-semibold text-[#8a5511]"
                >
                  <Clock3 className="size-4 shrink-0" aria-hidden="true" />
                  Sắp hết thời gian ({formatTimer(remainingSeconds)}) — hãy chốt nhanh các ý chính còn lại.
                </div>
              ) : null}

              {idleWarningRemainingSec !== null ? (
                <div
                  role="alert"
                  className="flex items-center gap-2.5 rounded-xl border border-[#e7b96b] bg-[#fff8eb] px-4 py-2.5 text-sm font-semibold text-[#8a5511]"
                >
                  <MicOff className="size-4 shrink-0" aria-hidden="true" />
                  Hệ thống không ghi nhận giọng nói — phiên sẽ tự đóng sau{' '}
                  <span className="font-mono tabular-nums">{idleWarningRemainingSec}s</span> nếu bạn tiếp tục im lặng.
                </div>
              ) : null}

              {micDisconnected ? (
                <div
                  role="alert"
                  className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#f0c5c9] bg-[#fff5f6] px-4 py-3 text-sm text-[#a43c47]"
                >
                  <span className="flex items-center gap-2 font-semibold">
                    <MicOff className="size-4 shrink-0" aria-hidden="true" />
                    Micro hoặc tai nghe vừa bị ngắt kết nối. Bạn có thể cắm lại micro hoặc chấm điểm phần đã trả lời.
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={isReconnectingMic}
                      onClick={() => void handleReconnectMic()}
                      className={cn(ds.outlineButton, 'h-8 min-h-8 px-3 text-xs')}
                    >
                      {isReconnectingMic ? 'Đang kết nối lại…' : 'Kết nối lại micro'}
                    </button>
                    <button
                      type="button"
                      onClick={() => void finalizeSession('completed_by_student')}
                      className={cn(ds.primaryButton, 'h-8 min-h-8 px-3 text-xs')}
                    >
                      Chấm điểm phần đã trả lời
                    </button>
                  </div>
                </div>
              ) : null}

              <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)]">
                {/* Left column: Question Prompt + Voice Controls */}
                <div className="space-y-4">
                  <article className="rounded-2xl border border-[#9EB7D2] bg-[#F8FBFE] p-4">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="rounded-md border border-[#7CB0E0] bg-[#E7F3FB] px-2 py-0.5 font-mono text-xs font-bold text-[#1C4D8D]">
                        {tokenSession.courseCode}
                      </span>
                      {tokenSession.cloCode ? (
                        <span className="rounded-md border border-[#b7e4cf] bg-[#e8f8f3] px-2 py-0.5 font-mono text-xs font-bold text-[#14765e]">
                          {tokenSession.cloCode}
                        </span>
                      ) : null}
                      <span className="rounded-md border border-[#CBD8E6] bg-white px-2 py-0.5 text-xs font-semibold text-[#1E3A5F]">
                        {getLivePersonaLabel(tokenSession.persona)}
                      </span>
                    </div>
                    <h2 className="mt-2.5 text-sm font-bold text-[#0F2854]">
                      {tokenSession.questionTitle || 'Câu hỏi trọng tâm của phiên'}
                    </h2>
                    <p className="mt-1.5 text-sm leading-relaxed whitespace-pre-line text-[#1E3A5F]">
                      {tokenSession.questionContent}
                    </p>
                  </article>

                  {/* Voice & Push-to-Talk Control Card */}
                  <section className="space-y-3 rounded-2xl border border-[#9EB7D2] bg-white p-4">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2.5">
                        <span
                          className={cn(
                            'flex size-10 items-center justify-center rounded-xl transition-colors',
                            aiSpeaking
                              ? 'bg-[#1C4D8D] text-white'
                              : pushToTalkMode && !pushToTalkTalking
                                ? 'bg-[#EFF4F9] text-[#475569]'
                                : 'bg-[#14765e] text-white',
                          )}
                        >
                          {aiSpeaking ? (
                            <Volume2 className="size-5" aria-hidden="true" />
                          ) : pushToTalkMode && !pushToTalkTalking ? (
                            <MicOff className="size-5" aria-hidden="true" />
                          ) : (
                            <Mic className="size-5" aria-hidden="true" />
                          )}
                        </span>
                        <div>
                          <p className="text-sm font-bold text-[#0F2854]">
                            {aiSpeaking
                              ? 'Giám khảo AI đang nói'
                              : pushToTalkMode
                                ? pushToTalkTalking
                                  ? 'Đang thu giọng của bạn…'
                                  : 'Đang tạm tắt micro (Push-to-Talk)'
                                : 'Đang lắng nghe tự do (VAD)'}
                          </p>
                          <p className="text-xs text-[#1E3A5F]">
                            {aiSpeaking
                              ? 'Bạn có thể ngắt lời tự nhiên bất kỳ lúc nào.'
                              : pushToTalkMode
                                ? 'Giữ nút bên dưới hoặc giữ phím Space khi nói.'
                                : 'Nói tự nhiên hoặc chuyển sang Nhấn để nói nếu xung quanh ồn.'}
                          </p>
                        </div>
                      </div>
                    </div>

                    {/* Clean CSS audio meter (0 Three.js) */}
                    <div className="h-2 overflow-hidden rounded-full bg-[#E7F3FB]">
                      <div
                        className={cn(
                          'h-full rounded-full transition-[width] duration-100 motion-reduce:transition-none',
                          aiSpeaking ? 'bg-[#1C4D8D]' : 'bg-[#14765e]',
                        )}
                        style={{
                          width: `${
                            aiSpeaking
                              ? 65
                              : pushToTalkMode && !pushToTalkTalking
                                ? 0
                                : Math.max(4, Math.round(micLevel * 100))
                          }%`,
                        }}
                      />
                    </div>

                    {/* VAD vs Push-to-Talk Toggle */}
                    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#E5EEF7] pt-3">
                      <span className="text-xs font-semibold text-[#1E3A5F]">Chế độ micro</span>
                      <div className="inline-flex rounded-xl border border-[#9EB7D2] bg-[#F4FBFD] p-0.5">
                        <button
                          type="button"
                          onClick={() => handleTogglePushToTalk(false)}
                          aria-pressed={!pushToTalkMode}
                          className={cn(
                            'rounded-lg px-2.5 py-1 text-xs font-bold transition',
                            !pushToTalkMode
                              ? 'bg-[#1C4D8D] text-white'
                              : 'text-[#1E3A5F] hover:text-[#0F2854]',
                          )}
                        >
                          Rảnh tay (VAD)
                        </button>
                        <button
                          type="button"
                          onClick={() => handleTogglePushToTalk(true)}
                          aria-pressed={pushToTalkMode}
                          className={cn(
                            'rounded-lg px-2.5 py-1 text-xs font-bold transition',
                            pushToTalkMode
                              ? 'bg-[#1C4D8D] text-white'
                              : 'text-[#1E3A5F] hover:text-[#0F2854]',
                          )}
                        >
                          Nhấn để nói (Space)
                        </button>
                      </div>
                    </div>

                    {pushToTalkMode ? (
                      <button
                        type="button"
                        onPointerDown={handlePttPointerStart}
                        onPointerUp={handlePttPointerEnd}
                        onPointerLeave={handlePttPointerEnd}
                        onPointerCancel={handlePttPointerEnd}
                        className={cn(
                          'flex w-full items-center justify-center gap-2 rounded-xl border px-4 py-3 text-sm font-bold transition select-none',
                          pushToTalkTalking
                            ? 'border-[#14765e] bg-[#14765e] text-white'
                            : 'border-[#1C4D8D] bg-[#E7F3FB] text-[#0F2854] hover:bg-[#d8ecfa]',
                        )}
                      >
                        <Mic className="size-4" aria-hidden="true" />
                        {pushToTalkTalking
                          ? 'Đang nói… (Nhả nút hoặc thả Space khi nói xong)'
                          : 'Giữ để nói (hoặc giữ phím Space)'}
                      </button>
                    ) : null}

                    {showStuckTurnNudge ? (
                      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#CBD8E6] bg-[#F8FBFE] px-3 py-2 text-xs text-[#1E3A5F]">
                        <span>Giám khảo chưa phản hồi sau lượt của bạn?</span>
                        <button
                          type="button"
                          onClick={handleNudgeExaminer}
                          className={cn(ds.outlineButton, 'h-7 min-h-7 px-2.5 text-xs')}
                        >
                          Nhắc giám khảo tiếp tục
                        </button>
                      </div>
                    ) : null}

                    {nudgeCooldownNotice ? (
                      <p className="text-xs text-[#1E3A5F]">{nudgeCooldownNotice}</p>
                    ) : null}
                  </section>
                </div>

                {/* Right column: Live 2-way Subtitles */}
                <section className="flex min-h-[340px] flex-col rounded-2xl border border-[#9EB7D2] bg-white">
                  <div className="flex items-center justify-between border-b border-[#CBD8E6] px-4 py-3">
                    <div className="flex items-center gap-2">
                      <MessageSquareText className="size-4 text-[#1C4D8D]" aria-hidden="true" />
                      <h2 className="text-sm font-bold text-[#0F2854]">Phụ đề hội thoại trực tiếp</h2>
                    </div>
                    <span className="font-mono text-xs font-semibold text-[#1E3A5F] tabular-nums">
                      {turns.length} lượt
                    </span>
                  </div>

                  <div
                    className="flex-1 space-y-3 overflow-y-auto p-4 max-h-[420px]"
                    aria-live="polite"
                  >
                    {turns.length === 0 && !studentPartial && !examinerPartial ? (
                      <p className="py-12 text-center text-sm text-[#475569]">
                        Đang chờ giám khảo mở lời giới thiệu câu hỏi…
                      </p>
                    ) : null}

                    {turns.map((turn, idx) => (
                      <div
                        key={`${turn.role}-${turn.timestampMs}-${idx}`}
                        className={cn(
                          'max-w-[90%] rounded-2xl px-3.5 py-2.5 text-sm leading-relaxed',
                          turn.role === 'student'
                            ? 'ml-auto border border-[#7CB0E0] bg-[#E7F3FB] text-[#0F2854]'
                            : 'mr-auto border border-[#CBD8E6] bg-[#F8FBFE] text-[#0F2854]',
                        )}
                      >
                        <p className="text-[11px] font-bold tracking-wide text-[#1C4D8D] uppercase">
                          {turn.role === 'student' ? 'Bạn' : 'Giám khảo AI'}
                        </p>
                        <p className="mt-1 whitespace-pre-line">{turn.text}</p>
                      </div>
                    ))}

                    {examinerPartial ? (
                      <div className="mr-auto max-w-[90%] rounded-2xl border border-dashed border-[#9EB7D2] bg-[#F8FBFE] px-3.5 py-2.5 text-sm text-[#1E3A5F]">
                        <p className="text-[11px] font-bold tracking-wide text-[#1C4D8D] uppercase">
                          Giám khảo AI (đang nói…)
                        </p>
                        <p className="mt-1 whitespace-pre-line">{examinerPartial}</p>
                      </div>
                    ) : null}

                    {studentPartial ? (
                      <div className="ml-auto max-w-[90%] rounded-2xl border border-dashed border-[#7CB0E0] bg-[#E7F3FB]/80 px-3.5 py-2.5 text-sm text-[#0F2854]">
                        <p className="text-[11px] font-bold tracking-wide text-[#1C4D8D] uppercase">
                          Bạn (đang nói…)
                        </p>
                        <p className="mt-1 whitespace-pre-line">{studentPartial}</p>
                      </div>
                    ) : null}

                    <div ref={transcriptEndRef} />
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#CBD8E6] bg-[#F8FBFE] px-4 py-3">
                    {canEarlyAbort ? (
                      <button
                        type="button"
                        onClick={() => void handleEarlyAbort()}
                        className={cn(ds.outlineButton, 'h-9 min-h-9 px-3 text-xs')}
                      >
                        Hủy sớm (hoàn lượt)
                      </button>
                    ) : (
                      <span className="text-xs text-[#475569]">
                        Bấm Kết thúc bất cứ lúc nào để hệ thống chấm Rubric.
                      </span>
                    )}
                    <button
                      type="button"
                      onClick={() => void finalizeSession('completed_by_student')}
                      className={cn(ds.primaryButton, 'h-9 min-h-9 px-4 text-xs')}
                    >
                      <ShieldCheck className="size-4" aria-hidden="true" />
                      Kết thúc &amp; Chấm điểm
                    </button>
                  </div>
                </section>
              </div>
            </div>
          ) : null}

          {/* STATE 7: RECOVERABLE_DISCONNECT — Preserve turns[] & allow grading */}
          {fsmState === 'RECOVERABLE_DISCONNECT' ? (
            <div className="mx-auto max-w-2xl space-y-4 rounded-2xl border border-[#e7b96b] bg-[#fff8eb] p-5">
              <div className="flex items-start gap-3">
                <WifiOff className="mt-0.5 size-6 shrink-0 text-[#8a5511]" aria-hidden="true" />
                <div>
                  <h2 className="text-base font-bold text-[#0F2854]">
                    Mất kết nối trong quá trình phỏng vấn
                  </h2>
                  <p className="mt-1 text-sm text-[#1E3A5F]">
                    Kết nối âm thanh đã bị gián đoạn, nhưng toàn bộ{' '}
                    <strong>{turns.length} lượt hội thoại</strong> đã được giữ nguyên trên trình duyệt. Bạn có thể nộp chấm điểm ngay cho phần đã trả lời.
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-end gap-2.5">
                {canEarlyAbort ? (
                  <button
                    type="button"
                    onClick={() => void handleEarlyAbort()}
                    className={ds.outlineButton}
                  >
                    Hủy phiên &amp; hoàn lượt
                  </button>
                ) : null}
                <button
                  type="button"
                  onClick={() => void finalizeSession('connection_lost')}
                  className={ds.primaryButton}
                >
                  <ShieldCheck className="size-4" aria-hidden="true" />
                  Chấm điểm phần đã trả lời
                </button>
              </div>
            </div>
          ) : null}

          {/* STATE 8: FINALIZING */}
          {fsmState === 'FINALIZING' ? (
            <div className="mx-auto max-w-xl rounded-2xl border border-[#9EB7D2] bg-[#F8FBFE] px-6 py-10 text-center">
              <LoaderCircle
                className="mx-auto size-9 animate-spin text-[#1C4D8D] motion-reduce:animate-none"
                aria-hidden="true"
              />
              <h2 className="mt-4 text-base font-bold text-[#0F2854]">
                Đang chấm điểm Rubric chi tiết cho buổi phỏng vấn…
              </h2>
              <p className="mt-1.5 text-sm text-[#1E3A5F]">
                Quá trình phân tích hội thoại và chấm theo từng tiêu chí thường mất 10–30 giây. Vui lòng không đóng trang.
              </p>
            </div>
          ) : null}

          {/* STATE 9: COMPLETED — Rubric Scorecard & Collapsible 2-way Transcript */}
          {fsmState === 'COMPLETED' && scorecard ? (
            <div className="space-y-4">
              {(() => {
                const badge = classifyLiveScore(scorecard.score)
                return (
                  <section className="overflow-hidden rounded-2xl border border-[#9EB7D2] bg-white">
                    <div className="flex flex-col gap-4 border-b border-[#CBD8E6] bg-[#F4FBFD] p-5 sm:flex-row sm:items-center sm:justify-between">
                      <div>
                        <p className="flex items-center gap-1.5 text-xs font-bold tracking-wide text-[#1C4D8D] uppercase">
                          <Award className="size-4" aria-hidden="true" />
                          Kết quả phỏng vấn trực tiếp
                        </p>
                        <h2 className="mt-1 text-lg font-bold text-[#0F2854]">
                          {[
                            tokenSession?.courseCode ?? selectedCourse?.code,
                            tokenSession?.questionTitle || 'Phiên phỏng vấn vấn đáp',
                          ]
                            .filter(Boolean)
                            .join(' — ')}
                        </h2>
                        <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-[#1E3A5F]">
                          <span className="rounded-full border border-[#CBD8E6] bg-white px-2.5 py-0.5 font-semibold">
                            {getLiveTerminationReasonLabel(scorecard.terminationReason)}
                          </span>
                          <span className="rounded-full border border-[#CBD8E6] bg-white px-2.5 py-0.5 font-mono font-semibold tabular-nums">
                            Thời lượng: {formatTimer(scorecard.durationSeconds)}
                          </span>
                          <span className="rounded-full border border-[#CBD8E6] bg-white px-2.5 py-0.5 font-mono font-semibold tabular-nums">
                            Độ tin cậy: {Math.round(scorecard.confidenceScore * 100)}%
                          </span>
                        </div>
                      </div>

                      <div className="flex items-center gap-3 self-start rounded-2xl border border-[#9EB7D2] bg-white px-4 py-3 sm:self-center">
                        <div>
                          <p className="text-xs font-semibold text-[#1E3A5F]">Tổng điểm</p>
                          <p className="font-mono text-3xl font-black text-[#0F2854] tabular-nums">
                            {scorecard.score.toFixed(2)}
                            <span className="ml-0.5 text-sm font-semibold text-[#1C4D8D]">/10</span>
                          </p>
                        </div>
                        <span className={cn('rounded-full px-3 py-1 text-xs font-bold', badge.className)}>
                          {badge.label}
                        </span>
                      </div>
                    </div>

                    <div className="space-y-4 p-5">
                      {scorecard.isSuspicious ? (
                        <div
                          role="alert"
                          className="flex items-start gap-2.5 rounded-xl border border-[#f0c5c9] bg-[#fff5f6] px-4 py-3 text-sm text-[#a43c47]"
                        >
                          <ShieldAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                          <span>
                            <strong>Cảnh báo bất thường:</strong>{' '}
                            {scorecard.suspiciousReason || 'Phiên phỏng vấn có dấu hiệu vi phạm quy tắc hoặc nội dung không hợp lệ.'}
                          </span>
                        </div>
                      ) : null}

                      <div className="rounded-xl border border-[#d9f3ea] bg-[#f4fbf8] p-4">
                        <p className="text-xs font-bold text-[#14765e] uppercase">
                          Nhận xét tổng thể
                        </p>
                        <p className="mt-1.5 text-sm leading-relaxed whitespace-pre-line text-[#0F2854]">
                          {scorecard.feedback || 'Chưa có nhận xét bổ sung.'}
                        </p>
                      </div>

                      {scorecard.details.length > 0 ? (
                        <div className="space-y-2.5">
                          <h3 className="text-xs font-bold tracking-wide text-[#1C4D8D] uppercase">
                            Điểm chi tiết theo tiêu chí Rubric
                          </h3>
                          {scorecard.details.map((detail, idx) => {
                            const maxScore = detail.maxScore > 0 ? detail.maxScore : 10
                            const percent = Math.min(100, Math.max(0, (detail.score / maxScore) * 100))
                            return (
                              <div
                                key={`${detail.criterionId}-${idx}`}
                                className="rounded-xl border border-[#CBD8E6] bg-white p-3.5"
                              >
                                <div className="flex items-start justify-between gap-3">
                                  <p className="text-sm font-bold text-[#0F2854]">
                                    {detail.criterionName}
                                  </p>
                                  <p className="shrink-0 font-mono text-sm font-bold text-[#1C4D8D] tabular-nums">
                                    {detail.score.toFixed(1)}/{maxScore.toFixed(1)} điểm
                                  </p>
                                </div>
                                <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-[#E7F3FB]">
                                  <div
                                    className="h-full rounded-full bg-[#1C4D8D]"
                                    style={{ width: `${percent}%` }}
                                  />
                                </div>
                                {detail.comment ? (
                                  <p className="mt-2 text-sm leading-relaxed text-[#1E3A5F]">
                                    {detail.comment}
                                  </p>
                                ) : null}
                              </div>
                            )
                          })}
                        </div>
                      ) : null}

                      {turns.length > 0 ? (
                        <div className="rounded-xl border border-[#CBD8E6] bg-[#F8FBFE]">
                          <button
                            type="button"
                            onClick={() => setShowTranscriptInScorecard((prev) => !prev)}
                            aria-expanded={showTranscriptInScorecard}
                            className="flex w-full items-center justify-between px-4 py-3 text-left text-sm font-bold text-[#0F2854]"
                          >
                            <span>Xem lại hội thoại 2 chiều ({turns.length} lượt)</span>
                            <ChevronDown
                              className={cn(
                                'size-4 text-[#1C4D8D] transition-transform',
                                showTranscriptInScorecard && 'rotate-180',
                              )}
                              aria-hidden="true"
                            />
                          </button>
                          {showTranscriptInScorecard ? (
                            <div className="space-y-2 border-t border-[#CBD8E6] p-4">
                              {turns.map((turn, idx) => (
                                <div
                                  key={`${turn.role}-${idx}`}
                                  className="rounded-lg border border-[#E5EEF7] bg-white px-3 py-2 text-sm"
                                >
                                  <span className="text-xs font-bold text-[#1C4D8D]">
                                    {turn.role === 'student' ? 'Sinh viên' : 'Giám khảo AI'}:
                                  </span>{' '}
                                  <span className="text-[#0F2854]">{turn.text}</span>
                                </div>
                              ))}
                            </div>
                          ) : null}
                        </div>
                      ) : null}

                      <div className="flex flex-wrap items-center justify-end gap-2.5 pt-2">
                        <button
                          type="button"
                          onClick={() => navigate(fallbackPracticePath)}
                          className={ds.outlineButton}
                        >
                          Quay về Luyện tập
                        </button>
                        <button
                          type="button"
                          onClick={handleResetToIdle}
                          className={ds.primaryButton}
                        >
                          Phỏng vấn phiên mới
                        </button>
                      </div>
                    </div>
                  </section>
                )
              })()}
            </div>
          ) : null}

          {/* STATE 10 (Fallback branch): ERROR_FALLBACK */}
          {fsmState === 'ERROR_FALLBACK' && errorFallback ? (
            <div
              role="alert"
              className="mx-auto max-w-2xl space-y-4 rounded-2xl border border-[#f0c5c9] bg-[#fff5f6] p-5 text-[#7f1d1d]"
            >
              <div className="flex items-start gap-3">
                <AlertTriangle className="mt-0.5 size-5 shrink-0 text-[#b8344b]" aria-hidden="true" />
                <div>
                  <h2 className="text-base font-bold text-[#7f1d1d]">{errorFallback.title}</h2>
                  <p className="mt-1 text-sm leading-relaxed text-[#881337]">
                    {errorFallback.detail}
                  </p>
                  {errorFallback.reassureQuotaNotDeducted ? (
                    <p className="mt-2 inline-flex items-center gap-1.5 rounded-lg border border-[#b7e4cf] bg-[#e8f8f3] px-2.5 py-1 text-xs font-bold text-[#14765e]">
                      <CheckCircle2 className="size-3.5" aria-hidden="true" />
                      Lượt luyện tập trong ngày KHÔNG bị trừ
                    </p>
                  ) : null}
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-end gap-2.5">
                {errorFallback.canRetryComplete && pendingCompletePayload ? (
                  <button
                    type="button"
                    onClick={() => void handleRetryComplete()}
                    className={ds.primaryButton}
                  >
                    <RefreshCw className="size-4" aria-hidden="true" />
                    Thử nộp lại
                  </button>
                ) : null}

                {errorFallback.canRetryPreflight ? (
                  <button
                    type="button"
                    onClick={() => void handleRunPreflight()}
                    className={ds.primaryButton}
                  >
                    <RefreshCw className="size-4" aria-hidden="true" />
                    Kiểm tra micro lại
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={handleResetToIdle}
                    className={ds.outlineButton}
                  >
                    Thử lại
                  </button>
                )}

                <Link to={fallbackPracticePath} className={ds.outlineButton}>
                  Chuyển sang Luyện tập từng câu
                  <ArrowRight className="size-4" aria-hidden="true" />
                </Link>
              </div>
            </div>
          ) : null}
        </div>
      </section>
    </div>
  )
}
