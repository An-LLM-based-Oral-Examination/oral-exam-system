import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useBlocker, useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  AudioLines,
  BookOpen,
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
  WifiOff,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import { userMessage } from '@/lib/userMessage'
import { ds } from '@/design/system'
import { ConfirmDialog } from '@/design/ConfirmDialog'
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
  LivePracticeTerminationReason,
  LivePracticeTurn,
  PracticeRuntimeConfigDto,
} from '@/types/practice.types'

export type LiveSessionState =
  | 'IDLE'
  | 'PREFLIGHT_MIC'
  | 'REQUESTING_TOKEN'
  | 'CONNECTING_WS'
  | 'DISCUSSING'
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
}

interface LiveErrorFallback {
  status?: number
  title: string
  detail: string
  reassureQuotaNotDeducted?: boolean
  canRetryComplete?: boolean
  canRetryPreflight?: boolean
}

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

function isEnglishCourseCode(code?: string, name?: string): boolean {
  const upper = (code ?? '').trim().toUpperCase()
  const lowerName = (name ?? '').trim().toLowerCase()
  return upper.startsWith('ENT') || upper.startsWith('PEN') || upper.startsWith('ENG') || lowerName.includes('english')
}

function readErrorStatus(error: unknown): number | undefined {
  if (typeof error === 'object' && error !== null && 'status' in error) {
    const status = (error as { status?: unknown }).status
    if (typeof status === 'number' && Number.isFinite(status)) return status
  }
  return undefined
}

const LIVE_COURSE_CODE_TONES = [
  'border border-[#7CB0E0] bg-[#4988C4]/16 text-[#1C4D8D]',
  'border border-[#14765e]/30 bg-[#e8f8f3] text-[#14765e]',
  'border border-[#9a530d]/30 bg-[#fff4e8] text-[#9a530d]',
  'border border-[#1C4D8D]/30 bg-[#f3eefe] text-[#1C4D8D]',
  'border border-[#0e7490]/30 bg-[#e7f6fb] text-[#0e7490]',
  'border border-[#b8344b]/30 bg-[#fdecef] text-[#b8344b]',
  'border border-[#3d7a2a]/30 bg-[#eef8e8] text-[#3d7a2a]',
]

function liveCourseCodeTone(code?: string): string {
  if (!code) return LIVE_COURSE_CODE_TONES[0]
  const hash = Array.from(code).reduce((sum, char) => sum + char.charCodeAt(0), 0)
  return LIVE_COURSE_CODE_TONES[hash % LIVE_COURSE_CODE_TONES.length]
}

interface StructuredSummaryPoint {
  index: string
  title: string
  body: string
}

function parseStructuredSummaryPoints(rawText?: string | null): StructuredSummaryPoint[] {
  const trimmed = (rawText ?? '').trim()
  if (!trimmed) return []

  // Pattern A: blank-line separated sections with a heading line ending in ":"
  const paragraphs = trimmed
    .split(/\r?\n\s*\r?\n/)
    .map((block) => block.trim())
    .filter(Boolean)

  if (paragraphs.length >= 2 && paragraphs.length <= 6) {
    const parsedBlocks: StructuredSummaryPoint[] = []
    let allMatched = true
    for (let i = 0; i < paragraphs.length; i += 1) {
      const lines = paragraphs[i]
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean)
      if (lines.length >= 2) {
        const cleanHeader = lines[0]
          .replace(/^\*{1,2}|\*{1,2}$/g, '')
          .replace(/^\d+[.)]\s*/, '')
          .trim()
        if (cleanHeader.endsWith(':') && cleanHeader.length <= 72) {
          parsedBlocks.push({
            index: String(i + 1),
            title: cleanHeader.slice(0, -1).trim(),
            body: lines.slice(1).join('\n'),
          })
          continue
        }
      }
      allMatched = false
      break
    }
    if (allMatched && parsedBlocks.length >= 2) {
      return parsedBlocks
    }
  }

  // Pattern B: numbered single-line items like "1. Tiêu đề: nội dung"
  const lines = trimmed
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)

  if (lines.length >= 2 && lines.length <= 6) {
    const numbered: StructuredSummaryPoint[] = []
    let allNumbered = true
    for (const line of lines) {
      const match = line.match(/^(\d+)[.)]\s*\*{0,2}([^:\n]{2,64})\*{0,2}:\s*(.+)$/)
      if (match) {
        numbered.push({
          index: match[1],
          title: match[2].trim(),
          body: match[3].trim(),
        })
      } else {
        allNumbered = false
        break
      }
    }
    if (allNumbered && numbered.length >= 2) {
      return numbered
    }
  }

  return []
}

const SUMMARY_CARD_ACCENTS = [
  {
    card: 'border-[#9EB7D2] bg-[#F8FBFE]',
    badge: 'bg-[#1C4D8D] text-white',
    title: 'text-[#0F2854]',
  },
  {
    card: 'border-[#b7e4cf] bg-[#f4fbf8]',
    badge: 'bg-[#14765e] text-white',
    title: 'text-[#0f5140]',
  },
  {
    card: 'border-[#f0cf95] bg-[#fffaf0]',
    badge: 'bg-[#9a530d] text-white',
    title: 'text-[#7c430b]',
  },
  {
    card: 'border-[#96cbe2] bg-[#f2fafe]',
    badge: 'bg-[#0e7490] text-white',
    title: 'text-[#0c4a6e]',
  },
] as const

const PREFLIGHT_EQ_WEIGHTS = [
  0.34, 0.48, 0.62, 0.78, 0.9, 1.0, 0.88, 0.96, 1.0, 0.92, 0.8, 0.68, 0.56, 0.46, 0.38, 0.3,
] as const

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

  const [runtimeConfig, setRuntimeConfig] = useState<PracticeRuntimeConfigDto | null>(null)
  const [isLoadingSetup, setIsLoadingSetup] = useState(true)
  const [setupError, setSetupError] = useState('')

  // Deterministic FSM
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
  const [aiSpeaking, setAiSpeaking] = useState(false)
  const [pushToTalkMode, setPushToTalkMode] = useState(false)
  const [pushToTalkTalking, setPushToTalkTalking] = useState(false)
  const [elapsedSeconds, setElapsedSeconds] = useState(0)
  const [offTopicStrikes, setOffTopicStrikes] = useState(0)
  const [warningReason, setWarningReason] = useState('')
  const [idleWarningRemainingSec, setIdleWarningRemainingSec] = useState<number | null>(null)
  const [showStuckTurnNudge, setShowStuckTurnNudge] = useState(false)
  const [nudgeCooldownNotice, setNudgeCooldownNotice] = useState('')

  // Completion / Study Summary state
  const [summaryResult, setSummaryResult] = useState<CompleteLivePracticeSessionResponse | null>(null)
  const [showTranscriptInSummary, setShowTranscriptInSummary] = useState(false)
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
  const tutorPartialRef = useRef('')
  const offTopicStrikesRef = useRef(0)
  const startedAtMsRef = useRef(0)
  const lastStudentActivityMsRef = useRef(0)
  const waitingForTutorSinceMsRef = useRef<number | null>(null)
  const aiSpeakingRef = useRef(false)
  const pushToTalkModeRef = useRef(false)
  const busyActionRef = useRef(false)
  const finalizingRef = useRef(false)
  const finalizedOrAbortedRef = useRef(false)
  const mountedRef = useRef(true)

  const setFsmStateSync = useCallback((next: LiveSessionState) => {
    fsmStateRef.current = next
    setFsmState(next)
  }, [])

  const setStudentPartialSync = useCallback((text: string) => {
    studentPartialRef.current = text
    setStudentPartial(text)
  }, [])

  const setTutorPartialSync = useCallback((text: string) => {
    tutorPartialRef.current = text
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

  const selectedCourseIsEnglish = useMemo(
    () =>
      isEnglishCourseCode(
        selectedCourse?.code ?? locationState?.courseCode,
        selectedCourse?.name ?? locationState?.courseName,
      ),
    [locationState?.courseCode, locationState?.courseName, selectedCourse?.code, selectedCourse?.name],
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
    (fsmState === 'DISCUSSING' ||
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
    if (tutorPartialRef.current.trim()) {
      list.push({
        role: 'examiner',
        text: tutorPartialRef.current.trim(),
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
        courseName: active.courseName,
        isEnglishCourse: active.isEnglishCourse,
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

  // Finalize and submit transcript to BE /complete to generate 4-point study summary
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
        setSummaryResult(result)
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
        const status = readErrorStatus(error)
        const isTerminalDraftError = status === 403 || status === 404 || status === 409
        if (isTerminalDraftError) {
          clearLiveDraft(sessionId)
          setRecoverableDraft(null)
          setPendingCompletePayload(null)
        }
        setFsmStateSync('ERROR_FALLBACK')
        setErrorFallback({
          status,
          title: 'Chưa thể lưu bản tổng kết buổi học',
          detail: userMessage(
            error,
            isTerminalDraftError
              ? 'Phiên trò chuyện này đã đóng hoặc không còn hợp lệ để tổng kết. Bản nháp cũ đã được dọn dẹp.'
              : 'Chưa thể lưu bản tổng kết lúc này. Toàn bộ hội thoại của bạn vẫn được giữ nguyên — bạn có thể bấm Thử lưu lại hoặc Hủy phiên hiện tại.',
          ),
          canRetryComplete: !isTerminalDraftError,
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
      setTutorPartialSync('')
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
      setTutorPartialSync,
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
    const draftToDiscard = recoverableDraft
    clearLiveDraft(draftToDiscard.sessionId)
    setRecoverableDraft(null)
    const hadAnyUserTurn = draftToDiscard.turns.some(
      (turn) => turn.role === 'student' && turn.text.trim().length > 0,
    )
    void practiceService
      .abortLiveSession(draftToDiscard.sessionId, {
        reason: 'draft_discarded_by_student',
        hadAnyUserTurn,
      })
      .catch(() => {
        // Best-effort abort so backend clears the active live session lock
      })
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
          title: 'Trình duyệt chưa sẵn sàng cho Trợ giảng AI Live',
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
          detail: 'Vui lòng dùng Chrome, Edge hoặc Safari bản mới để trò chuyện giọng nói trực tiếp.',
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
          fsmStateRef.current === 'DISCUSSING' ||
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
  const handleStartLiveDiscussion = async () => {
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
    setTutorPartialSync('')
    setElapsedSeconds(0)
    setIdleWarningRemainingSec(null)
    setShowStuckTurnNudge(false)
    setNudgeCooldownNotice('')
    setSummaryResult(null)
    setPendingCompletePayload(null)
    setFsmStateSync('REQUESTING_TOKEN')

    let issuedSession: CreateLivePracticeTokenResponse | null = null
    let connectCompleted = false

    try {
      issuedSession = await practiceService.createLiveSessionToken({
        courseId: selectedCourseId,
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
      waitingForTutorSinceMsRef.current = null
      setFsmStateSync('CONNECTING_WS')

      const openingPrompt = issuedSession.isEnglishCourse
        ? 'Start our live study conversation now in 100% natural English only (never switching to any other language) with a warm, friendly peer greeting mentioning the course and ask what topic or question I would like to explore today.'
        : 'Hãy bắt đầu buổi trò chuyện học tập ngay bây giờ hoàn toàn bằng 100% Tiếng Việt tự nhiên (tuyệt đối không chuyển sang ngoại ngữ khác), với lời chào thân thiện ngang hàng (xưng mình hoặc tôi, gọi người học là bạn — tuyệt đối không xưng thầy/cô/em), nhắc ngắn tên môn học và hỏi hôm nay bạn ấy muốn cùng tìm hiểu hay làm rõ phần nào.'

      await controller.connect({
        ephemeralToken: issuedSession.ephemeralToken,
        model: issuedSession.model,
        preflight,
        openingPrompt,
        isEnglishCourse: issuedSession.isEnglishCourse,
        callbacks: {
          onOpen: () => {
            if (!mountedRef.current) return
            startedAtMsRef.current = Date.now()
            lastStudentActivityMsRef.current = Date.now()
            setFsmStateSync('DISCUSSING')
          },
          onStudentPartialTranscript: (text) => {
            if (!mountedRef.current) return
            setStudentPartialSync(text)
            if (text.trim()) {
              lastStudentActivityMsRef.current = Date.now()
              setIdleWarningRemainingSec(null)
              if (fsmStateRef.current === 'WARNING_OFF_TOPIC') {
                setFsmStateSync('DISCUSSING')
              }
            }
          },
          onExaminerPartialTranscript: (text) => {
            if (!mountedRef.current) return
            setTutorPartialSync(text)
            if (text.trim()) {
              waitingForTutorSinceMsRef.current = null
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
              waitingForTutorSinceMsRef.current = Date.now()
            } else {
              waitingForTutorSinceMsRef.current = null
              setShowStuckTurnNudge(false)
            }
          },
          onTurnComplete: () => {
            if (!mountedRef.current) return
            waitingForTutorSinceMsRef.current = null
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
              waitingForTutorSinceMsRef.current = null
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
              setStatusNotice('Trợ giảng AI đã khép lại buổi trao đổi. Đang tạo bản tổng kết buổi học...')
              void finalizeSession('completed_by_student')
            }
          },
          onGoAway: () => {
            if (!mountedRef.current) return
            setStatusNotice(
              'Máy chủ thoại sắp đóng phiên. Hệ thống đang lưu hội thoại và tạo bản tổng kết cho bạn...',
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
              fsmStateRef.current === 'DISCUSSING' ||
              fsmStateRef.current === 'WARNING_OFF_TOPIC'
            ) {
              setStatusNotice(msg)
            }
          },
          onClose: ({ wasIntentional }) => {
            if (!mountedRef.current) return
            if (wasIntentional || finalizingRef.current || finalizedOrAbortedRef.current) return
            const state = fsmStateRef.current
            if (state === 'DISCUSSING' || state === 'WARNING_OFF_TOPIC') {
              const preserved = buildSnapshotTurns()
              turnsRef.current = preserved
              setTurns(preserved)
              setStudentPartialSync('')
              setTutorPartialSync('')
              persistCurrentDraft(preserved, offTopicStrikesRef.current)
              cleanupMediaAndSocket()
              setFsmStateSync('RECOVERABLE_DISCONNECT')
            }
          },
        },
      })
      connectCompleted = true
    } catch (error) {
      cleanupMediaAndSocket()
      if (!mountedRef.current) return

      // Nếu đã cấp token nhưng kết nối / khởi tạo WS lỗi trước khi hoàn tất -> gọi /abort để hoàn quota
      if (issuedSession && !connectCompleted) {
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
          title: 'Không thể kết nối phòng Trợ giảng AI Live',
          detail:
            'Kết nối âm thanh thời gian thực gặp sự cố trước khi bắt đầu. Hệ thống đã gửi yêu cầu hoàn lượt trong ngày cho bạn.',
          reassureQuotaNotDeducted: true,
        })
        return
      }

      const status = readErrorStatus(error)
      const fallbackDetail =
        status === 503
          ? 'Dịch vụ Trợ giảng AI Live tạm thời gián đoạn. Lượt trò chuyện trong ngày của bạn KHÔNG bị trừ — bạn có thể chuyển ngay sang Luyện tập từng câu.'
          : status === 429
            ? 'Bạn đã dùng hết hạn ngạch Trợ giảng AI Live hôm nay cho môn học này (làm mới lúc 00:00 GMT+7). Bạn vẫn có thể luyện tập từng câu không giới hạn.'
            : status === 409
              ? 'Bạn đang có một phiên Trợ giảng AI Live khác chưa đóng. Vui lòng hoàn tất hoặc chờ phiên trước tự đóng rồi thử lại.'
              : status === 404
                ? 'Môn học không tồn tại hoặc đã bị vô hiệu hóa.'
                : status === 403
                  ? userMessage(
                      error,
                      'Tính năng Trợ giảng AI Live đang tạm tắt hoặc bạn chưa tham gia lớp của môn học này.',
                    )
                  : userMessage(error, 'Không thể khởi tạo phiên Trợ giảng AI Live lúc này.')

      setFsmStateSync('ERROR_FALLBACK')
      setErrorFallback({
        status,
        title:
          status === 429
            ? 'Đã hết lượt Trợ giảng AI Live hôm nay'
            : status === 503
              ? 'Trợ giảng AI Live tạm thời gián đoạn'
              : 'Không thể bắt đầu buổi trò chuyện',
        detail: fallbackDetail,
        reassureQuotaNotDeducted: status === 503,
      })
    } finally {
      busyActionRef.current = false
    }
  }

  // Active 1s timer: countdown, wrap-up warning, idle silence guard, turn watchdog
  useEffect(() => {
    if (fsmState !== 'DISCUSSING' && fsmState !== 'WARNING_OFF_TOPIC') return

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

      // Turn Watchdog (8s sau khi sinh viên nói xong mà Trợ giảng AI chưa phản hồi)
      const waitingSince = waitingForTutorSinceMsRef.current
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
      (fsmState !== 'DISCUSSING' && fsmState !== 'WARNING_OFF_TOPIC')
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
      waitingForTutorSinceMsRef.current = Date.now()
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
        state === 'CONNECTING_WS' || state === 'DISCUSSING' || state === 'WARNING_OFF_TOPIC'
      if (active && isLiveActive && !finalizedOrAbortedRef.current && !finalizingRef.current) {
        finalizedOrAbortedRef.current = true
        clearLiveDraft(active.sessionId)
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

  const isLivePhase =
    Boolean(tokenSession) &&
    (fsmState === 'CONNECTING_WS' || fsmState === 'DISCUSSING' || fsmState === 'WARNING_OFF_TOPIC')

  const blocker = useBlocker(() => {
    const state = fsmStateRef.current
    const active = tokenSessionRef.current
    const isLiveActive =
      Boolean(active) &&
      (state === 'CONNECTING_WS' || state === 'DISCUSSING' || state === 'WARNING_OFF_TOPIC')
    return isLiveActive && !finalizedOrAbortedRef.current && !finalizingRef.current
  })

  useEffect(() => {
    if (!isLivePhase) return
    const handleBeforeUnload = (event: BeforeUnloadEvent) => {
      const state = fsmStateRef.current
      const active = tokenSessionRef.current
      const isLiveActive =
        Boolean(active) &&
        (state === 'CONNECTING_WS' || state === 'DISCUSSING' || state === 'WARNING_OFF_TOPIC')
      if (!isLiveActive || finalizedOrAbortedRef.current || finalizingRef.current) return
      event.preventDefault()
      event.returnValue = ''
    }
    window.addEventListener('beforeunload', handleBeforeUnload)
    return () => window.removeEventListener('beforeunload', handleBeforeUnload)
  }, [isLivePhase])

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
    waitingForTutorSinceMsRef.current = Date.now()
  }

  const handleNudgeTutor = () => {
    const isEnglish = tokenSessionRef.current?.isEnglishCourse ?? selectedCourseIsEnglish
    const sent = controllerRef.current?.nudgeExaminer(isEnglish) ?? false
    if (sent) {
      waitingForTutorSinceMsRef.current = Date.now()
      setShowStuckTurnNudge(false)
      setNudgeCooldownNotice('Đã nhắc Trợ giảng AI tiếp tục trao đổi.')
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
        setStatusNotice(
          userMessage(
            error,
            'Chưa thể kết nối lại micro. Bạn có thể bấm Tạo tổng kết phần đã trao đổi.',
          ),
        )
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
          : 'Đã hủy buổi trò chuyện.',
      )
      setTokenSession(null)
      tokenSessionRef.current = null
      setFsmStateSync('IDLE')
    } catch (error) {
      if (!mountedRef.current) return
      setStatusNotice(userMessage(error, 'Đã đóng buổi trò chuyện trên trình duyệt.'))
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

  const handleAbortStuckPendingSession = async () => {
    const pending = pendingCompletePayload
    if (!pending || busyActionRef.current) return
    busyActionRef.current = true
    finalizedOrAbortedRef.current = true
    cleanupMediaAndSocket()
    clearLiveDraft(pending.sessionId)
    setRecoverableDraft(null)
    setPendingCompletePayload(null)
    try {
      const result = await practiceService.abortLiveSession(pending.sessionId, {
        reason: 'complete_aborted_by_student',
        hadAnyUserTurn: pending.payload.turns.some(
          (turn) => turn.role === 'student' && turn.text.trim().length > 0,
        ),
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
          ? `Đã hủy phiên và hoàn lại lượt trong ngày (còn ${result.remainingSessionsTodayForCourse} lượt).`
          : 'Đã đóng phiên trò chuyện hiện tại. Bạn có thể bắt đầu phiên mới.',
      )
    } catch {
      if (!mountedRef.current) return
      setStatusNotice('Đã dọn dẹp phiên trò chuyện hiện tại trên trình duyệt.')
    } finally {
      if (mountedRef.current) {
        setTokenSession(null)
        tokenSessionRef.current = null
        setErrorFallback(null)
        setFsmStateSync('IDLE')
      }
      busyActionRef.current = false
    }
  }

  const handleResetToIdle = () => {
    const pendingSessionId =
      pendingCompletePayload?.sessionId ?? tokenSessionRef.current?.sessionId ?? null
    const pendingTurns = pendingCompletePayload?.payload.turns ?? turnsRef.current
    const shouldBestEffortAbort =
      Boolean(pendingSessionId) &&
      (Boolean(pendingCompletePayload) || !finalizedOrAbortedRef.current)
    if (pendingSessionId && shouldBestEffortAbort) {
      finalizedOrAbortedRef.current = true
      clearLiveDraft(pendingSessionId)
      const hadAnyUserTurn = pendingTurns.some(
        (turn) => turn.role === 'student' && turn.text.trim().length > 0,
      )
      void practiceService
        .abortLiveSession(pendingSessionId, {
          reason: 'complete_retry_aborted_by_student',
          hadAnyUserTurn,
        })
        .catch(() => {
          // Best-effort abort so failed /complete retries do not hit 7-minute 409 lockouts
        })
    }
    cleanupMediaAndSocket()
    setTokenSession(null)
    tokenSessionRef.current = null
    setSummaryResult(null)
    setErrorFallback(null)
    setWarningReason('')
    turnsRef.current = []
    setTurns([])
    setStudentPartialSync('')
    setTutorPartialSync('')
    setElapsedSeconds(0)
    offTopicStrikesRef.current = 0
    setOffTopicStrikes(0)
    setMicDisconnected(false)
    setShowTranscriptInSummary(false)
    setPendingCompletePayload(null)
    setFsmStateSync('IDLE')
  }

  const fallbackPracticePath = selectedCourseId
    ? `/practice?course=${encodeURIComponent(selectedCourseId)}`
    : '/practice'

  const isLiveRunning = fsmState === 'DISCUSSING' || fsmState === 'WARNING_OFF_TOPIC'
  const showWrapUpBanner =
    isLiveRunning && remainingSeconds > 0 && remainingSeconds <= WRAP_UP_WARNING_SECONDS
  const isQuotaExhausted = remainingToday !== null && remainingToday <= 0

  const structuredSummaryPoints = useMemo(
    () =>
      summaryResult && !summaryResult.isSuspicious
        ? parseStructuredSummaryPoints(summaryResult.summaryText)
        : [],
    [summaryResult],
  )

  return (
    <div className={ds.page}>
      {/* Compact Page Header Strip (Calm Academic Depth — blends cleanly on #EFF4F9 canvas) */}
      <header className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <Link
              to={fallbackPracticePath}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#9EB7D2] bg-white px-2.5 py-1 text-xs font-semibold text-[#1C4D8D] transition hover:border-[#1C4D8D] hover:bg-[#E7F3FB]"
            >
              <ArrowLeft className="size-3.5" aria-hidden="true" />
              Về phòng luyện tập
            </Link>
            <span className={ds.infoChip}>
              <AudioLines className="size-3" aria-hidden="true" />
              Audio-Only · Không tính điểm
            </span>
          </div>
          <div className="mt-2.5 flex items-center gap-3">
            <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-[#1C4D8D] text-white shadow-[0_6px_16px_rgba(28,77,141,0.22)]">
              <AudioLines className="size-5" aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <h1 className="text-xl font-bold tracking-[-0.025em] text-[#0F2854] sm:text-2xl">
                Trợ giảng AI Live
              </h1>
              <p className="mt-0.5 text-sm text-[#1E3A5F]">
                Trò chuyện theo môn học bằng giọng nói tự nhiên — phân tích sâu kiến thức, nhận bản tổng kết 4 ý sau buổi học.
              </p>
            </div>
          </div>
        </div>

        {isLiveRunning && tokenSession ? (
          <div
            className={cn(
              'flex shrink-0 items-center gap-4 self-start rounded-2xl border border-[#9EB7D2] bg-white px-4 py-2.5 sm:self-center',
              ds.panelShadow,
            )}
          >
            <div className="text-right">
              <p className="text-[11px] font-semibold tracking-wide text-[#475569] uppercase">
                Thời gian còn lại
              </p>
              <p
                className={cn(
                  'font-mono text-2xl font-black tracking-tight tabular-nums',
                  remainingSeconds <= WRAP_UP_WARNING_SECONDS ? 'text-[#b45309]' : 'text-[#0F2854]',
                )}
                aria-live="off"
              >
                {formatTimer(remainingSeconds)}
              </p>
            </div>
            <div className="h-9 w-px bg-[#CBD8E6]" aria-hidden="true" />
            <div>
              <p className="text-[11px] font-semibold tracking-wide text-[#475569] uppercase">
                Cảnh báo lạc đề
              </p>
              <p
                className={cn(
                  'font-mono text-lg font-bold tabular-nums',
                  offTopicStrikes > 0 ? 'text-[#b8344b]' : 'text-[#1C4D8D]',
                )}
              >
                {offTopicStrikes}/{maxOffTopicStrikes}
              </p>
            </div>
          </div>
        ) : fsmState === 'IDLE' && !isLoadingSetup && courses.length > 0 ? (
          <div className="self-start sm:self-center">
            {!liveEnabled ? (
              <span className="inline-flex items-center gap-1.5 rounded-full border border-[#e7b96b] bg-[#fff8eb] px-3 py-1.5 text-xs font-bold text-[#8a5511]">
                <AlertTriangle className="size-3.5" aria-hidden="true" />
                Tạm bảo trì
              </span>
            ) : isQuotaExhausted ? (
              <span className={cn(ds.dangerChip, 'px-3 py-1.5')}>
                <AlertTriangle className="size-3.5" aria-hidden="true" />
                Hết lượt hôm nay
              </span>
            ) : (
              <span className={cn(ds.successChip, 'px-3 py-1.5')}>
                <span className="size-1.5 rounded-full bg-[#14765e]" aria-hidden="true" />
                Sẵn sàng trò chuyện
              </span>
            )}
          </div>
        ) : null}
      </header>

      {statusNotice ? (
        <div
          role="status"
          className="flex items-start gap-2.5 rounded-xl border border-[#9EB7D2] bg-[#E7F3FB] px-4 py-3 text-sm font-medium text-[#0F2854]"
        >
          <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-[#1C4D8D]" aria-hidden="true" />
          <span>{statusNotice}</span>
        </div>
      ) : null}

      {/* STATE 1: IDLE — Two-column balanced Calm Academic Depth lobby */}
      {fsmState === 'IDLE' ? (
        <div className="space-y-4">
          {isLoadingSetup ? (
            <section className={cn(ds.section, 'p-6')}>
              <LoadingState label="Đang tải cấu hình Trợ giảng AI Live…" className="min-h-44" />
            </section>
          ) : setupError ? (
            <div
              role="alert"
              className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#f0c5c9] bg-[#fff5f6] px-5 py-4 text-sm text-[#a43c47]"
            >
              <span className="font-medium">{setupError}</span>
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
            <section className={cn(ds.section, 'p-6')}>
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
                  trước khi trò chuyện cùng Trợ giảng AI Live.
                </p>
              </div>
            </section>
          ) : (
            <>
              {recoverableDraft ? (
                <div
                  role="status"
                  className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#7CB0E0] bg-[#E7F3FB] px-4 py-3 text-sm text-[#0F2854]"
                >
                  <span className="font-medium">
                    Phát hiện bản nháp trò chuyện chưa lưu ({recoverableDraft.turns.length} lượt —{' '}
                    <strong>{recoverableDraft.courseCode}</strong>). Bạn có thể tạo bản tổng kết ngay hoặc bỏ qua.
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
                      Tạo tổng kết từ bản nháp
                    </button>
                  </div>
                </div>
              ) : null}

              {!liveEnabled ? (
                <div
                  role="alert"
                  className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#f3ddb0] bg-[#fff8eb] px-4 py-3 text-sm text-[#8a5511]"
                >
                  <span className="flex items-start gap-2 font-medium">
                    <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                    Tính năng Trợ giảng AI Live hiện đang được Quản trị viên tạm tắt. Bạn vẫn có thể luyện tập từng câu hoặc trọn gói.
                  </span>
                  <Link to={fallbackPracticePath} className={cn(ds.outlineButton, 'h-8 min-h-8 px-3 text-xs')}>
                    Về Luyện tập từng câu
                  </Link>
                </div>
              ) : isQuotaExhausted ? (
                <div
                  role="alert"
                  className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#f0c5c9] bg-[#fff5f6] px-4 py-3 text-sm text-[#a43c47]"
                >
                  <span className="flex items-start gap-2 font-medium">
                    <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                    Bạn đã sử dụng hết hạn ngạch Trợ giảng AI Live hôm nay ({maxSessionsPerDay} lượt/ngày GMT+7) cho môn này.
                  </span>
                  <Link to={fallbackPracticePath} className={cn(ds.outlineButton, 'h-8 min-h-8 px-3 text-xs')}>
                    Chuyển sang Luyện tập từng câu
                  </Link>
                </div>
              ) : null}

              <div className="grid gap-5 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
                {/* Left Section: Subject Picker & Course Overview */}
                <section className={ds.section}>
                  <div className={ds.sectionHeader}>
                    <div className={ds.sectionTitleRow}>
                      <span className={ds.sectionIconWrap}>
                        <BookOpen className={ds.sectionIcon} aria-hidden="true" />
                      </span>
                      <div className={ds.sectionHeading}>
                        <h2 className="text-base font-bold tracking-[-0.015em] text-[#0F2854] sm:text-lg">
                          Chọn môn học muốn trò chuyện
                        </h2>
                        <p className="text-xs text-[#1E3A5F]">
                          Nội dung trao đổi bám sát chuẩn đầu ra và kiến thức thực hành của môn đã chọn.
                        </p>
                      </div>
                    </div>
                  </div>

                  <div className={cn(ds.sectionBody, 'space-y-4')}>
                    <div>
                      <span className={fieldLabelClass()}>Môn học muốn trò chuyện</span>
                      <div className="mt-1.5">
                        <FilterDropMenu
                          label="Chọn môn học muốn trò chuyện"
                          value={selectedCourseId}
                          onChange={(nextId) => {
                            setSelectedCourseId(nextId)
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

                    {selectedCourse ? (
                      <div className={ds.softCard}>
                        <div className={ds.softCardAccentWrap} aria-hidden="true">
                          <div className={ds.softCardAccentGlow} />
                          <div className={ds.softCardAccentLine} />
                        </div>
                        <div className="relative p-4">
                          <div className="flex flex-wrap items-center gap-2">
                            <span
                              className={cn(
                                'inline-flex items-center gap-1 rounded-md px-2 py-0.5 font-mono text-xs font-bold',
                                liveCourseCodeTone(selectedCourse.code),
                              )}
                            >
                              <BookOpen className="size-3.5" aria-hidden="true" />
                              {selectedCourse.code}
                            </span>
                            <span className="rounded-md border border-[#b7e4cf] bg-[#e8f8f3] px-2 py-0.5 text-xs font-semibold text-[#14765e]">
                              {selectedCourseIsEnglish
                                ? 'Gia sư Speaking · 100% Tiếng Anh'
                                : 'Trợ giảng chuyên ngành · Tiếng Việt tự nhiên'}
                            </span>
                            <span className="rounded-md border border-[#CBD8E6] bg-white px-2 py-0.5 text-xs font-semibold text-[#1E3A5F]">
                              Không tính điểm số
                            </span>
                          </div>

                          <h3 className="mt-3 text-base font-bold leading-snug text-[#0F2854]">
                            {selectedCourse.name}
                          </h3>

                          <div className="mt-4 grid gap-2.5 sm:grid-cols-3">
                            <div className="rounded-xl border border-[#CBD8E6] bg-white p-3">
                              <div className="flex items-center gap-1.5 text-xs font-bold text-[#0F2854]">
                                <MessageSquareText className="size-3.5 shrink-0 text-[#1C4D8D]" aria-hidden="true" />
                                Hỏi đáp tự do
                              </div>
                              <p className="mt-1 text-xs leading-relaxed text-[#1E3A5F]">
                                Hỏi mọi khái niệm, bài học hoặc tình huống thuộc môn{' '}
                                <strong>{selectedCourse.code}</strong>.
                              </p>
                            </div>
                            <div className="rounded-xl border border-[#CBD8E6] bg-white p-3">
                              <div className="flex items-center gap-1.5 text-xs font-bold text-[#0F2854]">
                                <AudioLines className="size-3.5 shrink-0 text-[#14765e]" aria-hidden="true" />
                                Phân tích sâu
                              </div>
                              <p className="mt-1 text-xs leading-relaxed text-[#1E3A5F]">
                                Giải thích cặn kẽ, chỉ chỗ dễ nhầm và trò chuyện thoải mái như bạn học.
                              </p>
                            </div>
                            <div className="rounded-xl border border-[#CBD8E6] bg-white p-3">
                              <div className="flex items-center gap-1.5 text-xs font-bold text-[#0F2854]">
                                <CheckCircle2 className="size-3.5 shrink-0 text-[#0e7490]" aria-hidden="true" />
                                Tổng kết 4 ý
                              </div>
                              <p className="mt-1 text-xs leading-relaxed text-[#1E3A5F]">
                                Lưu tóm tắt ôn tập sau phiên, không ảnh hưởng Điểm TB luyện tập.
                              </p>
                            </div>
                          </div>
                        </div>
                      </div>
                    ) : null}
                  </div>
                </section>

                {/* Right Section: KPI Metrics & Launch CTA */}
                <aside className={cn(ds.section, 'flex flex-col')}>
                  <div className={ds.sectionHeader}>
                    <div className={ds.sectionTitleRow}>
                      <span className={ds.sectionIconWrap}>
                        <ShieldCheck className={ds.sectionIcon} aria-hidden="true" />
                      </span>
                      <div className={ds.sectionHeading}>
                        <h2 className="text-base font-bold tracking-[-0.015em] text-[#0F2854] sm:text-lg">
                          Quy định buổi trò chuyện
                        </h2>
                        <p className="text-xs text-[#1E3A5F]">
                          Kiểm tra micro trước — lượt chỉ trừ khi bắt đầu kết nối.
                        </p>
                      </div>
                    </div>
                  </div>

                  <div className={cn(ds.sectionBody, 'flex flex-1 flex-col justify-between gap-4')}>
                    <div className="space-y-3.5">
                      <dl className="grid grid-cols-2 gap-3">
                        <div className="rounded-xl border border-[#7CB0E0] bg-[#F4FBFD] p-3.5">
                          <dt className="text-[11px] font-semibold leading-snug text-[#1E3A5F]">
                            Lượt còn lại hôm nay (môn này)
                          </dt>
                          <dd className="mt-1.5 font-mono text-2xl font-black tracking-tight text-[#1C4D8D] tabular-nums">
                            {remainingToday !== null
                              ? `${remainingToday}/${maxSessionsPerDay}`
                              : `Tối đa ${maxSessionsPerDay}/ngày`}
                          </dd>
                        </div>

                        <div className="rounded-xl border border-[#CBD8E6] bg-[#F8FBFE] p-3.5">
                          <dt className="text-[11px] font-semibold leading-snug text-[#1E3A5F]">
                            Thời lượng tối đa
                          </dt>
                          <dd className="mt-1.5 font-mono text-lg font-bold text-[#0F2854] tabular-nums">
                            {Math.round(configuredMaxDurationSec / 60)} phút
                          </dd>
                          <p className="font-mono text-[11px] text-[#475569] tabular-nums">
                            ({formatTimer(configuredMaxDurationSec)})
                          </p>
                        </div>

                        <div className="rounded-xl border border-[#CBD8E6] bg-[#F8FBFE] p-3.5">
                          <dt className="text-[11px] font-semibold leading-snug text-[#1E3A5F]">
                            Tự đóng khi im lặng
                          </dt>
                          <dd className="mt-1.5 font-mono text-lg font-bold text-[#0F2854] tabular-nums">
                            {idleTimeoutSeconds} giây
                          </dd>
                        </div>

                        <div className="rounded-xl border border-[#CBD8E6] bg-[#F8FBFE] p-3.5">
                          <dt className="text-[11px] font-semibold leading-snug text-[#1E3A5F]">
                            Cảnh báo lạc đề tối đa
                          </dt>
                          <dd className="mt-1.5 font-mono text-lg font-bold text-[#0F2854] tabular-nums">
                            {maxOffTopicStrikes} lần
                          </dd>
                        </div>
                      </dl>

                      <p className="rounded-xl border border-[#CBD8E6] bg-[#F8FBFE] px-3.5 py-2.5 text-xs leading-relaxed text-[#1E3A5F]">
                        Âm thanh chỉ dùng để đối thoại trực tiếp và <strong>không lưu file ghi âm</strong>. Sau buổi học chỉ lưu bản ghi chữ và bản tổng kết vào lịch sử.
                      </p>
                    </div>

                    <button
                      type="button"
                      onClick={() => void handleRunPreflight()}
                      disabled={!liveEnabled || isQuotaExhausted || !selectedCourseId}
                      className={cn(ds.primaryButton, 'h-11 w-full justify-center')}
                    >
                      <Mic2 className="size-4" aria-hidden="true" />
                      Kiểm tra micro &amp; vào trò chuyện
                      <ArrowRight className="size-4" aria-hidden="true" />
                    </button>
                  </div>
                </aside>
              </div>
            </>
          )}
        </div>
      ) : null}

      {/* STATE 2: PREFLIGHT_MIC — Focused Acoustic Check Card */}
      {fsmState === 'PREFLIGHT_MIC' ? (
        <section className={cn(ds.section, 'mx-auto max-w-xl')}>
          <div className={ds.sectionHeader}>
            <div className="flex items-start gap-3">
              <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-[#14765e] text-white shadow-[0_6px_14px_rgba(20,118,94,0.24)]">
                <Mic className="size-5" aria-hidden="true" />
              </span>
              <div className="min-w-0">
                <h2 className="text-base font-bold text-[#0F2854] sm:text-lg">
                  Bước kiểm tra micro đã sẵn sàng
                </h2>
                <p className="mt-0.5 text-xs text-[#1E3A5F] sm:text-sm">
                  Thiết bị đang dùng: <strong className="text-[#0F2854]">{micDeviceLabel}</strong>. Lượt trong ngày chỉ được tính khi bạn bấm bắt đầu bên dưới.
                </p>
              </div>
            </div>
          </div>

          <div className={cn(ds.sectionBody, 'space-y-4')}>
            <div className="rounded-xl border border-[#CBD8E6] bg-[#F8FBFE] p-4">
              <div className="flex items-center justify-between text-xs font-semibold text-[#1E3A5F]">
                <span>Mức tín hiệu micro thời gian thực</span>
                <span className="font-mono text-sm font-bold text-[#14765e] tabular-nums">
                  {Math.round(micLevel * 100)}%
                </span>
              </div>

              {/* 16-bar acoustic level visualizer */}
              <div className="mt-3 flex h-12 items-end justify-between gap-1.5 px-1" aria-hidden="true">
                {PREFLIGHT_EQ_WEIGHTS.map((weight, idx) => {
                  const pct = Math.min(100, Math.round(micLevel * 100 * weight * 1.45))
                  const isActive = pct >= 12
                  return (
                    <span
                      key={idx}
                      className={cn(
                        'flex-1 rounded-full transition-[height,background-color] duration-100 motion-reduce:transition-none',
                        isActive ? 'bg-[#14765e]' : 'bg-[#CBD8E6]',
                      )}
                      style={{ height: `${Math.max(14, pct)}%` }}
                    />
                  )
                })}
              </div>

              <div
                className="mt-3 h-2 overflow-hidden rounded-full bg-[#E7F3FB]"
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

              <p className="mt-2.5 text-xs text-[#1E3A5F]">
                Hãy thử nói vài từ để kiểm tra dải tín hiệu chuyển động ổn định.
              </p>
            </div>

            <label
              className={cn(
                'flex cursor-pointer items-start gap-3 rounded-xl border p-3.5 text-sm text-[#0F2854] transition',
                headphoneConfirmed
                  ? 'border-[#1C4D8D] bg-[#F4FBFD]'
                  : 'border-[#9EB7D2] bg-white hover:border-[#4988C4]',
              )}
            >
              <input
                type="checkbox"
                checked={headphoneConfirmed}
                onChange={(event) => setHeadphoneConfirmed(event.target.checked)}
                className="mt-0.5 size-4 rounded border-[#7290B0] text-[#1C4D8D] focus:ring-[#4988C4]"
              />
              <span className="flex items-start gap-2">
                <Headphones className="mt-0.5 size-4 shrink-0 text-[#1C4D8D]" aria-hidden="true" />
                <span>
                  Tôi đã đeo tai nghe hoặc giảm âm lượng loa ngoài để tránh vọng âm (có thể chuyển sang chế độ{' '}
                  <strong>Nhấn để nói / Space</strong> bất cứ lúc nào).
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
                onClick={() => void handleStartLiveDiscussion()}
                className={ds.primaryButton}
              >
                <Radio className="size-4" aria-hidden="true" />
                Bắt đầu trò chuyện ngay
              </button>
            </div>
          </div>
        </section>
      ) : null}

      {/* STATE 3 & 4: REQUESTING_TOKEN / CONNECTING_WS */}
      {fsmState === 'REQUESTING_TOKEN' || fsmState === 'CONNECTING_WS' ? (
        <section className={cn(ds.section, 'mx-auto max-w-xl px-6 py-12 text-center')}>
          <span className="mx-auto flex size-14 items-center justify-center rounded-2xl border border-[#9EB7D2] bg-[#F4FBFD]">
            <LoaderCircle
              className="size-7 animate-spin text-[#1C4D8D] motion-reduce:animate-none"
              aria-hidden="true"
            />
          </span>
          <h2 className="mt-4 text-base font-bold text-[#0F2854]">
            {fsmState === 'REQUESTING_TOKEN'
              ? 'Đang khởi tạo phòng trò chuyện với Trợ giảng AI…'
              : 'Đang kết nối luồng âm thanh 2 chiều với Trợ giảng AI…'}
          </h2>
          <p className="mt-1.5 text-sm text-[#1E3A5F]">
            Vui lòng giữ nguyên trang này trong vài giây.
          </p>
        </section>
      ) : null}

      {/* STATE 5 & 6: DISCUSSING & WARNING_OFF_TOPIC — Focused Centered Voice Studio */}
      {isLiveRunning && tokenSession ? (
        <div className="mx-auto max-w-4xl space-y-4">
          {fsmState === 'WARNING_OFF_TOPIC' ? (
            <div
              role="alert"
              className="flex items-start gap-3 rounded-2xl border border-[#e7b96b] bg-[#fff8eb] px-4 py-3 text-sm text-[#8a5511]"
            >
              <ShieldAlert className="mt-0.5 size-5 shrink-0" aria-hidden="true" />
              <div>
                <p className="font-bold">
                  Cảnh báo lạc đề ({offTopicStrikes}/{maxOffTopicStrikes})
                </p>
                <p className="mt-0.5">
                  {warningReason ||
                    'Hãy quay lại nội dung kiến thức của môn học. Nếu tiếp tục lạc đề, buổi trò chuyện sẽ tự động kết thúc.'}
                </p>
              </div>
            </div>
          ) : null}

          {showWrapUpBanner ? (
            <div
              role="status"
              className="flex items-center gap-2.5 rounded-2xl border border-[#e7b96b] bg-[#fff8eb] px-4 py-2.5 text-sm font-semibold text-[#8a5511]"
            >
              <Clock3 className="size-4 shrink-0" aria-hidden="true" />
              Sắp hết thời lượng ({formatTimer(remainingSeconds)}) — hãy chốt nhanh câu hỏi hoặc ý cuối cùng.
            </div>
          ) : null}

          {idleWarningRemainingSec !== null ? (
            <div
              role="alert"
              className="flex items-center gap-2.5 rounded-2xl border border-[#e7b96b] bg-[#fff8eb] px-4 py-2.5 text-sm font-semibold text-[#8a5511]"
            >
              <MicOff className="size-4 shrink-0" aria-hidden="true" />
              Hệ thống không ghi nhận giọng nói — phiên sẽ tự đóng sau{' '}
              <span className="font-mono tabular-nums">{idleWarningRemainingSec}s</span> nếu bạn tiếp tục im lặng.
            </div>
          ) : null}

          {micDisconnected ? (
            <div
              role="alert"
              className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#f0c5c9] bg-[#fff5f6] px-4 py-3 text-sm text-[#a43c47]"
            >
              <span className="flex items-center gap-2 font-semibold">
                <MicOff className="size-4 shrink-0" aria-hidden="true" />
                Micro hoặc tai nghe vừa bị ngắt kết nối. Bạn có thể cắm lại micro hoặc tạo bản tổng kết cho phần đã trao đổi.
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
                  Tạo tổng kết phần đã trao đổi
                </button>
              </div>
            </div>
          ) : null}

          {(() => {
            const isStudentSpeaking = pushToTalkMode
              ? pushToTalkTalking
              : !aiSpeaking && micLevel > 0.06
            const voiceBridgeDelays = [0, 0.09, 0.18, 0.27, 0.36, 0.27, 0.18, 0.09, 0]
            const voiceBridgeHeights = [14, 24, 36, 46, 54, 46, 36, 24, 14]
            const studentHaloScale =
              pushToTalkMode && !pushToTalkTalking ? 1 : Math.min(1.26, 1 + micLevel * 0.34)

            return (
              <section
                data-testid="live-voice-stage"
                aria-label="Không gian trò chuyện giọng nói trực tiếp"
                className={cn(ds.section, 'flex flex-col')}
              >
                {/* Studio Header Strip: Subject Scope + Live Connection Status */}
                <div className={cn(ds.sectionHeader, 'flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between')}>
                  <div className="min-w-0">
                    <p className="text-[11px] font-bold tracking-[0.06em] text-[#1C4D8D] uppercase">
                      Phạm vi môn học đang trò chuyện
                    </p>
                    <h2 className="mt-1 text-base font-bold text-[#0F2854] sm:text-lg">
                      {tokenSession.courseCode} — {tokenSession.courseName || selectedCourse?.name || tokenSession.courseCode}
                    </h2>
                    <div className="mt-1.5 flex flex-wrap items-center gap-2">
                      <span
                        className={cn(
                          'rounded-md px-2 py-0.5 font-mono text-xs font-bold',
                          liveCourseCodeTone(tokenSession.courseCode),
                        )}
                      >
                        {tokenSession.courseCode}
                      </span>
                      <span className="rounded-md border border-[#b7e4cf] bg-[#e8f8f3] px-2 py-0.5 text-xs font-semibold text-[#14765e]">
                        {tokenSession.isEnglishCourse ? 'English Speaking Tutor' : 'Trợ giảng AI'}
                      </span>
                      {tokenSession.activeClosCount > 0 ? (
                        <span className="rounded-md border border-[#CBD8E6] bg-white px-2 py-0.5 font-mono text-xs font-semibold text-[#1E3A5F]">
                          {tokenSession.activeClosCount} CLO tham chiếu
                        </span>
                      ) : null}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 self-start sm:flex-col sm:items-end sm:self-center">
                    <span className="inline-flex items-center gap-1.5 text-xs font-bold text-[#0F2854]">
                      <AudioLines className="size-3.5 text-[#1C4D8D]" aria-hidden="true" />
                      Trò chuyện trực tiếp bằng giọng nói
                    </span>
                    <div className="flex items-center gap-2">
                      <span className="inline-flex items-center gap-1.5 rounded-full border border-[#b7e4cf] bg-[#e8f8f1] px-2.5 py-0.5 text-[11px] font-bold text-[#14765e]">
                        <span className="size-1.5 rounded-full bg-[#14765e]" aria-hidden="true" />
                        Đang kết nối
                      </span>
                      <span className="rounded-full border border-[#9EB7D2] bg-white px-2.5 py-0.5 font-mono text-xs font-semibold text-[#1E3A5F] tabular-nums">
                        {turns.length} lượt đã ghi nhận
                      </span>
                    </div>
                  </div>
                </div>

                {/* Spacious Centered Animated Voice Stage (0 live text subtitles) */}
                <div className="flex min-h-[340px] flex-1 flex-col items-center justify-center bg-[radial-gradient(ellipse_at_50%_38%,#EBF6FC_0%,#F8FBFE_48%,#FFFFFF_82%)] px-6 py-10 sm:min-h-[380px]">
                  <div className="flex w-full max-w-xl items-center justify-between gap-4 sm:gap-8">
                    {/* AI Tutor Presence Orb */}
                    <div className="flex flex-col items-center gap-3">
                      <div className="relative flex size-28 items-center justify-center sm:size-32">
                        {aiSpeaking ? (
                          <>
                            <span
                              className="live-orb-ripple pointer-events-none absolute inset-0 rounded-full border-2 border-[#4988C4]/65"
                              aria-hidden="true"
                            />
                            <span
                              className="live-orb-ripple pointer-events-none absolute inset-0 rounded-full border-2 border-[#1C4D8D]/45"
                              style={{ animationDelay: '0.85s' }}
                              aria-hidden="true"
                            />
                          </>
                        ) : null}
                        <div
                          className={cn(
                            'relative flex size-22 items-center justify-center rounded-full shadow-[0_14px_32px_rgba(15,40,84,0.22)] transition-transform duration-300 motion-reduce:transition-none sm:size-24',
                            aiSpeaking
                              ? 'scale-105 bg-[radial-gradient(circle_at_30%_25%,#4988C4_0%,#1C4D8D_58%,#0F2854_100%)]'
                              : 'live-orb-breathe bg-[radial-gradient(circle_at_30%_25%,#3B73B5_0%,#163E74_65%,#0F2854_100%)] opacity-90',
                          )}
                        >
                          <div className="flex items-end gap-1" aria-hidden="true">
                            {[14, 24, 34, 24, 14].map((barH, idx) => (
                              <span
                                key={idx}
                                className={cn(
                                  'w-1 rounded-full bg-white/95 transition-all duration-200',
                                  aiSpeaking && 'live-bar-wave',
                                )}
                                style={{
                                  height: `${aiSpeaking ? barH : Math.max(8, Math.round(barH * 0.44))}px`,
                                  animationDelay: `${idx * 0.11}s`,
                                }}
                              />
                            ))}
                          </div>
                        </div>
                      </div>
                      <div className="text-center">
                        <p className="text-sm font-bold text-[#0F2854]">Trợ giảng AI</p>
                        <span
                          className={cn(
                            'mt-1 inline-block rounded-full border px-2.5 py-0.5 text-[11px] font-semibold',
                            aiSpeaking
                              ? 'border-[#7CB0E0] bg-[#E7F3FB] text-[#1C4D8D]'
                              : 'border-[#CBD8E6] bg-[#EFF4F9] text-[#475569]',
                          )}
                        >
                          {aiSpeaking ? 'Đang chia sẻ' : 'Đang lắng nghe'}
                        </span>
                      </div>
                    </div>

                    {/* Center 9-Bar Directional Soundwave Bridge */}
                    <div
                      className="flex flex-1 items-center justify-center gap-1.5 sm:gap-2"
                      aria-hidden="true"
                    >
                      {voiceBridgeHeights.map((height, idx) => {
                        const reverseIdx = voiceBridgeHeights.length - 1 - idx
                        const delay = aiSpeaking
                          ? voiceBridgeDelays[idx]
                          : isStudentSpeaking
                            ? voiceBridgeDelays[reverseIdx]
                            : idx * 0.12
                        const barHeight = aiSpeaking
                          ? height
                          : isStudentSpeaking
                            ? Math.max(14, Math.round(height * Math.min(1, 0.52 + micLevel * 0.95)))
                            : 10
                        return (
                          <span
                            key={idx}
                            className={cn(
                              'w-1.5 rounded-full transition-all duration-200 motion-reduce:transition-none',
                              aiSpeaking
                                ? 'live-bar-wave bg-[#1C4D8D]'
                                : isStudentSpeaking
                                  ? 'live-bar-wave bg-[#14765e]'
                                  : 'bg-[#CBD8E6]',
                            )}
                            style={{
                              height: `${barHeight}px`,
                              animationDelay: `${delay}s`,
                            }}
                          />
                        )
                      })}
                    </div>

                    {/* Student Voice Presence Orb */}
                    <div className="flex flex-col items-center gap-3">
                      <div className="relative flex size-28 items-center justify-center sm:size-32">
                        <span
                          className={cn(
                            'pointer-events-none absolute inset-1.5 rounded-full transition-transform duration-150 motion-reduce:transition-none',
                            isStudentSpeaking
                              ? 'bg-[#14765e]/20'
                              : pushToTalkMode && !pushToTalkTalking
                                ? 'bg-[#94a3b8]/10'
                                : 'bg-[#14765e]/10',
                          )}
                          style={{ transform: `scale(${studentHaloScale})` }}
                          aria-hidden="true"
                        />
                        {isStudentSpeaking ? (
                          <span
                            className="live-orb-ripple pointer-events-none absolute inset-0 rounded-full border-2 border-[#14765e]/55"
                            aria-hidden="true"
                          />
                        ) : null}
                        <div
                          className={cn(
                            'relative flex size-22 items-center justify-center rounded-full shadow-[0_14px_32px_rgba(15,40,84,0.16)] transition-all duration-200 motion-reduce:transition-none sm:size-24',
                            pushToTalkMode && !pushToTalkTalking
                              ? 'bg-[radial-gradient(circle_at_30%_25%,#94a3b8_0%,#64748b_100%)] text-white'
                              : isStudentSpeaking
                                ? 'scale-105 bg-[radial-gradient(circle_at_30%_25%,#2ca58d_0%,#14765e_62%,#0d5342_100%)] text-white'
                                : 'bg-[radial-gradient(circle_at_30%_25%,#24927a_0%,#14765e_70%,#0f5f4c_100%)] text-white opacity-92',
                          )}
                        >
                          {pushToTalkMode && !pushToTalkTalking ? (
                            <MicOff className="size-8" aria-hidden="true" />
                          ) : (
                            <Mic className="size-8" aria-hidden="true" />
                          )}
                        </div>
                      </div>
                      <div className="text-center">
                        <p className="text-sm font-bold text-[#0F2854]">Bạn</p>
                        <span
                          className={cn(
                            'mt-1 inline-block rounded-full border px-2.5 py-0.5 text-[11px] font-semibold',
                            pushToTalkMode && !pushToTalkTalking
                              ? 'border-[#CBD8E6] bg-[#EFF4F9] text-[#475569]'
                              : isStudentSpeaking
                                ? 'border-[#b7e4cf] bg-[#e8f8f1] text-[#14765e]'
                                : 'border-[#9EB7D2] bg-[#F4FBFD] text-[#1E3A5F]',
                          )}
                        >
                          {pushToTalkMode && !pushToTalkTalking
                            ? 'Tạm tắt mic'
                            : isStudentSpeaking
                              ? 'Đang nói'
                              : 'Sẵn sàng'}
                        </span>
                      </div>
                    </div>
                  </div>

                  {/* Single Live Caption */}
                  <div className="mt-8 max-w-md text-center" aria-live="polite">
                    <p className="text-sm font-bold text-[#0F2854]">
                      {aiSpeaking
                        ? 'Trợ giảng AI đang phân tích và chia sẻ…'
                        : isStudentSpeaking
                          ? 'Mình đang nghe bạn nói…'
                          : pushToTalkMode
                            ? 'Giữ nút micro bên dưới hoặc giữ phím Space khi muốn nói'
                            : turns.length === 0
                              ? 'Đã kết nối giọng nói — Trợ giảng AI sắp mở lời…'
                              : 'Đến lượt bạn — cứ hỏi hoặc trao đổi tự nhiên bất kỳ ý nào trong môn học'}
                    </p>
                    <p className="mt-1.5 text-xs leading-relaxed text-[#475569]">
                      {aiSpeaking
                        ? 'Bạn có thể nói chen bất cứ lúc nào để hỏi thêm hoặc chuyển ý.'
                        : 'Hội thoại được ghi nhận ẩn để tạo bản tổng kết 4 ý sau khi bạn kết thúc phiên.'}
                    </p>
                  </div>

                  {showStuckTurnNudge ? (
                    <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5 rounded-xl border border-[#CBD8E6] bg-white px-3.5 py-2 text-xs text-[#1E3A5F]">
                      <span>Trợ giảng chưa phản hồi sau lượt của bạn?</span>
                      <button
                        type="button"
                        onClick={handleNudgeTutor}
                        className={cn(ds.outlineButton, 'h-7 min-h-7 px-2.5 text-xs')}
                      >
                        Nhắc trợ giảng tiếp tục
                      </button>
                    </div>
                  ) : null}

                  {nudgeCooldownNotice ? (
                    <p className="mt-2 text-xs text-[#475569]">{nudgeCooldownNotice}</p>
                  ) : null}
                </div>

                {/* Unified Bottom Control Dock */}
                <div className="border-t border-[#CBD8E6] bg-[#F4FBFD] px-5 py-3.5">
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                    <div className="flex flex-wrap items-center gap-2.5">
                      <div className="inline-flex rounded-xl border border-[#9EB7D2] bg-white p-0.5">
                        <button
                          type="button"
                          onClick={() => handleTogglePushToTalk(false)}
                          aria-pressed={!pushToTalkMode}
                          className={cn(
                            'rounded-lg px-2.5 py-1.5 text-xs font-bold transition',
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
                            'rounded-lg px-2.5 py-1.5 text-xs font-bold transition',
                            pushToTalkMode
                              ? 'bg-[#1C4D8D] text-white'
                              : 'text-[#1E3A5F] hover:text-[#0F2854]',
                          )}
                        >
                          Nhấn để nói (Space)
                        </button>
                      </div>

                      {pushToTalkMode ? (
                        <button
                          type="button"
                          onPointerDown={handlePttPointerStart}
                          onPointerUp={handlePttPointerEnd}
                          onPointerLeave={handlePttPointerEnd}
                          onPointerCancel={handlePttPointerEnd}
                          className={cn(
                            'inline-flex h-9 items-center justify-center gap-2 rounded-xl border px-3.5 text-xs font-bold transition select-none',
                            pushToTalkTalking
                              ? 'border-[#14765e] bg-[#14765e] text-white'
                              : 'border-[#1C4D8D] bg-white text-[#0F2854] hover:bg-[#E7F3FB]',
                          )}
                        >
                          <Mic className="size-3.5" aria-hidden="true" />
                          {pushToTalkTalking
                            ? 'Đang nói… (Nhả nút hoặc thả Space)'
                            : 'Giữ để nói (hoặc giữ phím Space)'}
                        </button>
                      ) : null}
                    </div>

                    <div className="flex flex-wrap items-center justify-end gap-2">
                      {canEarlyAbort ? (
                        <button
                          type="button"
                          onClick={() => void handleEarlyAbort()}
                          className={cn(ds.outlineButton, 'h-9 min-h-9 px-3 text-xs')}
                        >
                          Hủy sớm (hoàn lượt)
                        </button>
                      ) : null}
                      <button
                        type="button"
                        onClick={() => void finalizeSession('completed_by_student')}
                        className={cn(ds.primaryButton, 'h-9 min-h-9 px-4 text-xs')}
                      >
                        <ShieldCheck className="size-4" aria-hidden="true" />
                        Kết thúc &amp; Tổng kết buổi học
                      </button>
                    </div>
                  </div>
                </div>
              </section>
            )
          })()}
        </div>
      ) : null}

      {/* STATE 7: RECOVERABLE_DISCONNECT — Preserve turns[] & allow summary */}
      {fsmState === 'RECOVERABLE_DISCONNECT' ? (
        <section className={cn(ds.section, 'mx-auto max-w-2xl border-[#e7b96b]')}>
          <div className="border-b border-[#f0cf95] bg-[#fff8eb] px-5 py-4">
            <div className="flex items-start gap-3">
              <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-[#9a530d] text-white">
                <WifiOff className="size-5" aria-hidden="true" />
              </span>
              <div>
                <h2 className="text-base font-bold text-[#0F2854]">
                  Mất kết nối trong quá trình trò chuyện
                </h2>
                <p className="mt-1 text-sm text-[#1E3A5F]">
                  Kết nối âm thanh đã bị gián đoạn, nhưng toàn bộ{' '}
                  <strong>{turns.length} lượt hội thoại</strong> đã được giữ nguyên trên trình duyệt. Bạn có thể tạo bản tổng kết ngay cho phần đã trao đổi.
                </p>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-end gap-2.5 bg-white px-5 py-4">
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
              Tạo tổng kết phần đã trao đổi
            </button>
          </div>
        </section>
      ) : null}

      {/* STATE 8: FINALIZING */}
      {fsmState === 'FINALIZING' ? (
        <section className={cn(ds.section, 'mx-auto max-w-xl px-6 py-12 text-center')}>
          <span className="mx-auto flex size-14 items-center justify-center rounded-2xl border border-[#9EB7D2] bg-[#F4FBFD]">
            <LoaderCircle
              className="size-7 animate-spin text-[#1C4D8D] motion-reduce:animate-none"
              aria-hidden="true"
            />
          </span>
          <h2 className="mt-4 text-base font-bold text-[#0F2854]">
            Đang tạo bản tổng kết buổi học từ hội thoại…
          </h2>
          <p className="mt-1.5 text-sm text-[#1E3A5F]">
            Hệ thống đang tổng hợp 4 ý chính giúp bạn ôn tập hiệu quả. Vui lòng không đóng trang.
          </p>
        </section>
      ) : null}

      {/* STATE 9: COMPLETED — Structured 2x2 Study Summary & Collapsible 2-way Transcript */}
      {fsmState === 'COMPLETED' && summaryResult ? (
        <section className={cn(ds.section, 'mx-auto max-w-4xl')}>
          <div className={cn(ds.sectionHeader, 'flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between')}>
            <div className="min-w-0">
              <p className="flex items-center gap-1.5 text-xs font-bold tracking-[0.06em] text-[#1C4D8D] uppercase">
                <BookOpen className="size-3.5" aria-hidden="true" />
                Tổng kết buổi trò chuyện · Trợ giảng AI Live
              </p>
              <h2 className="mt-1 text-lg font-bold text-[#0F2854]">
                {[
                  tokenSession?.courseCode ?? selectedCourse?.code,
                  tokenSession?.courseName ?? selectedCourse?.name ?? 'Phiên trò chuyện theo môn',
                ]
                  .filter(Boolean)
                  .join(' — ')}
              </h2>
              <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-[#1E3A5F]">
                <span className="rounded-full border border-[#9EB7D2] bg-white px-2.5 py-0.5 font-semibold">
                  {getLiveTerminationReasonLabel(summaryResult.terminationReason)}
                </span>
                <span className="rounded-full border border-[#9EB7D2] bg-white px-2.5 py-0.5 font-mono font-semibold tabular-nums">
                  Thời lượng: {formatTimer(summaryResult.durationSeconds)}
                </span>
                <span className="rounded-full border border-[#9EB7D2] bg-white px-2.5 py-0.5 font-semibold">
                  Không tính điểm số
                </span>
              </div>
            </div>

            <span
              className={cn(
                'inline-flex shrink-0 items-center gap-1.5 self-start rounded-full border px-3.5 py-1.5 text-xs font-bold sm:self-center',
                summaryResult.isSuspicious
                  ? 'border-[#f3c2c8] bg-[#fdecec] text-[#b8344b]'
                  : 'border-[#b7e4cf] bg-[#e8f8f1] text-[#14765e]',
              )}
            >
              {summaryResult.isSuspicious ? (
                <ShieldAlert className="size-3.5" aria-hidden="true" />
              ) : (
                <CheckCircle2 className="size-3.5" aria-hidden="true" />
              )}
              {summaryResult.isSuspicious ? 'Đã kết thúc sớm' : 'Đã tổng kết'}
            </span>
          </div>

          <div className={cn(ds.sectionBody, 'space-y-5')}>
            {summaryResult.isSuspicious ? (
              <div
                role="alert"
                className="rounded-2xl border border-[#f0c5c9] bg-[#fff5f6] p-4 sm:p-5"
              >
                <div className="flex items-start gap-3">
                  <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-[#b8344b] text-white">
                    <ShieldAlert className="size-4" aria-hidden="true" />
                  </span>
                  <div className="min-w-0 space-y-2">
                    <p className="text-xs font-bold tracking-[0.06em] text-[#a43c47] uppercase">
                      Thông báo kết thúc phiên
                    </p>
                    {summaryResult.suspiciousReason ? (
                      <p className="text-sm font-semibold text-[#7f1d1d]">
                        {summaryResult.suspiciousReason}
                      </p>
                    ) : null}
                    <p className="text-sm leading-relaxed whitespace-pre-line text-[#881337]">
                      {summaryResult.summaryText ||
                        'Buổi trò chuyện bị dừng do vi phạm phạm vi môn học hoặc không có nội dung trao đổi hợp lệ.'}
                    </p>
                  </div>
                </div>
              </div>
            ) : (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-xs font-bold tracking-[0.06em] text-[#14765e] uppercase">
                    Bản tổng kết buổi học
                  </p>
                  {structuredSummaryPoints.length >= 2 ? (
                    <span className={ds.mutedChip}>
                      {structuredSummaryPoints.length} ý chính ôn tập
                    </span>
                  ) : null}
                </div>

                {structuredSummaryPoints.length >= 2 ? (
                  <div className="grid gap-3 sm:grid-cols-2">
                    {structuredSummaryPoints.map((point, idx) => {
                      const accent = SUMMARY_CARD_ACCENTS[idx % SUMMARY_CARD_ACCENTS.length]
                      return (
                        <article
                          key={`${point.index}-${point.title}`}
                          className={cn('rounded-xl border p-4', accent.card)}
                        >
                          <div className="flex items-center gap-2.5">
                            <span
                              className={cn(
                                'flex size-6 shrink-0 items-center justify-center rounded-full font-mono text-xs font-bold',
                                accent.badge,
                              )}
                            >
                              {point.index}
                            </span>
                            <h3 className={cn('text-sm font-bold', accent.title)}>
                              {point.title}
                            </h3>
                          </div>
                          <p className="mt-2.5 text-sm leading-relaxed whitespace-pre-line text-[#0F2854]">
                            {point.body}
                          </p>
                        </article>
                      )
                    })}
                  </div>
                ) : (
                  <div className="rounded-xl border border-[#b7e4cf] bg-[#f4fbf8] p-4">
                    <p className="text-sm leading-relaxed whitespace-pre-line text-[#0F2854]">
                      {summaryResult.summaryText || 'Chưa có nội dung tổng kết bổ sung.'}
                    </p>
                  </div>
                )}
              </div>
            )}

            {turns.length > 0 ? (
              <div className="overflow-hidden rounded-xl border border-[#CBD8E6] bg-[#F8FBFE]">
                <button
                  type="button"
                  onClick={() => setShowTranscriptInSummary((prev) => !prev)}
                  aria-expanded={showTranscriptInSummary}
                  className="flex w-full items-center justify-between px-4 py-3 text-left text-sm font-bold text-[#0F2854] transition hover:bg-[#EFF6FC]"
                >
                  <span className="flex items-center gap-2">
                    <MessageSquareText className="size-4 text-[#1C4D8D]" aria-hidden="true" />
                    Xem lại hội thoại 2 chiều ({turns.length} lượt)
                  </span>
                  <ChevronDown
                    className={cn(
                      'size-4 text-[#1C4D8D] transition-transform duration-200',
                      showTranscriptInSummary && 'rotate-180',
                    )}
                    aria-hidden="true"
                  />
                </button>
                {showTranscriptInSummary ? (
                  <div className="max-h-96 space-y-2.5 overflow-y-auto border-t border-[#CBD8E6] bg-white p-4">
                    {turns.map((turn, idx) => (
                      <div
                        key={`${turn.role}-${idx}`}
                        className={cn(
                          'rounded-xl border px-3.5 py-2.5 text-sm',
                          turn.role === 'student'
                            ? 'border-[#b7e4cf] bg-[#f4fbf8]'
                            : 'border-[#CBD8E6] bg-[#F8FBFE]',
                        )}
                      >
                        <span
                          className={cn(
                            'text-xs font-bold',
                            turn.role === 'student' ? 'text-[#14765e]' : 'text-[#1C4D8D]',
                          )}
                        >
                          {turn.role === 'student' ? 'Bạn' : 'Trợ giảng AI'}:
                        </span>{' '}
                        <span className="text-[#0F2854]">{turn.text}</span>
                      </div>
                    ))}
                  </div>
                ) : null}
              </div>
            ) : null}

            <div className="flex flex-wrap items-center justify-end gap-2.5 border-t border-[#E5EEF7] pt-4">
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
                Trò chuyện phiên mới
              </button>
            </div>
          </div>
        </section>
      ) : null}

      {/* STATE 10 (Fallback branch): ERROR_FALLBACK */}
      {fsmState === 'ERROR_FALLBACK' && errorFallback ? (
        <section
          role="alert"
          className={cn(ds.section, 'mx-auto max-w-2xl border-[#f0c5c9]')}
        >
          <div className="border-b border-[#f0c5c9] bg-[#fff5f6] px-5 py-4">
            <div className="flex items-start gap-3">
              <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-[#b8344b] text-white">
                <AlertTriangle className="size-5" aria-hidden="true" />
              </span>
              <div className="min-w-0">
                <h2 className="text-base font-bold text-[#7f1d1d]">{errorFallback.title}</h2>
                <p className="mt-1 text-sm leading-relaxed text-[#881337]">
                  {errorFallback.detail}
                </p>
                {errorFallback.reassureQuotaNotDeducted ? (
                  <p className="mt-2.5 inline-flex items-center gap-1.5 rounded-lg border border-[#b7e4cf] bg-[#e8f8f3] px-2.5 py-1 text-xs font-bold text-[#14765e]">
                    <CheckCircle2 className="size-3.5" aria-hidden="true" />
                    Lượt trò chuyện trong ngày KHÔNG bị trừ
                  </p>
                ) : null}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-end gap-2.5 bg-white px-5 py-4">
            {errorFallback.canRetryComplete && pendingCompletePayload ? (
              <>
                <button
                  type="button"
                  onClick={() => void handleRetryComplete()}
                  className={ds.primaryButton}
                >
                  <RefreshCw className="size-4" aria-hidden="true" />
                  Thử lưu lại
                </button>
                <button
                  type="button"
                  onClick={() => void handleAbortStuckPendingSession()}
                  className={ds.outlineButton}
                >
                  Hủy phiên hiện tại
                </button>
              </>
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
        </section>
      ) : null}

      {blocker.state === 'blocked' ? (
        <ConfirmDialog
          tone="warning"
          icon={AlertTriangle}
          title="Rời phiên luyện nói trực tiếp?"
          message="Phiên luyện nói Live đang diễn ra. Nếu rời trang lúc này, cuộc hội thoại hiện tại sẽ bị hủy."
          confirmLabel="Rời trang & Hủy phiên"
          cancelLabel="Tiếp tục luyện tập"
          onCancel={() => blocker.reset()}
          onConfirm={() => blocker.proceed()}
        />
      ) : null}
    </div>
  )
}
