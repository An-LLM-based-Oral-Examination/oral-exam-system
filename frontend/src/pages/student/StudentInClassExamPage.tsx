import { StudentCriteriaTable } from '@/components/common/StudentCriteriaTable'
import { ScorecardTotal } from '@/components/common/ScorecardTotal'
import { ResultQuestion, ResultQuestions } from '@/components/common/ResultQuestions'
import { ExamPrompt } from '@/components/question/ExamPrompt'
import { participationDone, canJoinStudentShift } from '@/lib/studentExamSchedule'
import { RefreshButton } from '@/components/common/RefreshButton'
import { HubConnectionState } from '@microsoft/signalr'
import { DialogScope } from '@/design/DialogContext'
import { normalizeMicrophoneLevel, readMicrophoneLevel } from '@/utils/microphoneDiagnostics'
import { StatusTabs } from '@/components/common/StatusTabs'
import { ListPagination } from '@/components/common/ListPagination'
import { SectionListError, SectionListLoading } from '@/components/common/SectionListState'
import { BackLink } from '@/components/common/BackLink'
import { classService } from '@/services/class.service'
import type { StudentClassItem } from '@/types/class.types'
import { useCallback, useEffect, useRef, useState, type ClipboardEvent, type KeyboardEvent } from 'react'
import { useLocation, useNavigate, useParams } from 'react-router-dom'
import { Clock3, ClipboardCheck, KeyRound, LoaderCircle, Lock, MessageSquareText, Mic2, TimerReset, Trophy, UserRound, Users, UsersRound } from 'lucide-react'
import { EmptyState } from '@/components/common/EmptyState'
import { MicrophoneRecoveryBanner } from '@/components/audio/MicrophoneRecoveryBanner'
import { FieldError } from '@/components/common/formField'
import { fieldInvalidClass } from '@/components/common/formFieldClasses'
import { StatusToast } from '@/components/common/toast'
import { DialogFooter, FormDialog } from '@/design/overlays'
import { BannerFact, PageBanner } from '@/design/ui'
import { ds, SECTION_LIST_PAGE_SIZE } from '@/design/system'
import { scheduleUi } from '@/lib/scheduleUi'
import { shouldIgnoreRowClick } from '@/lib/interactiveRow'
import { cn } from '@/lib/utils'
import { userMessage } from '@/lib/userMessage'
import { inClassShiftService } from '@/services/inClassShift.service'
import { ensureFreshAccessToken } from '@/services/api.client'
import { createInClassShiftHubConnection } from '@/services/signalr.service'
import type { EnterInClassExamResult, InClassShift, InClassShiftStatus, StudentExamResult } from '@/types/inClassShift.types'
import {
  applyCompletedInClassShifts,
  loadInClassExamSession,
  markInClassShiftCompleted,
  reconcileCompletedInClassShifts,
  saveInClassExamSession,
} from '@/utils/inClassExamSessionStorage'

type MicState = 'idle' | 'checking' | 'testing' | 'ready' | 'error' | 'unsupported'
type MicIssue = '' | 'permission' | 'silent'

const MIC_VOICE_THRESHOLD = 0.012
const MIC_TEST_LIMIT_MS = 10000
const MIC_VOICE_HOLD_MS = 1500
const OTP_LENGTH = 6

function sanitizeOtp(value: string) {
  return value.replace(/\D/g, '').slice(0, OTP_LENGTH)
}

const MIC_STATUS: Record<MicState, { title: string; helper: string; color: string; dot: string }> = {
  idle: {
    title: 'Chưa kiểm tra micro',
    helper: 'Nói thử một câu trước khi vào ca.',
    color: 'text-[#1E3A5F]',
    dot: 'bg-[#9aa9bc]',
  },
  checking: {
    title: 'Đang kết nối micro…',
    helper: 'Vui lòng cho phép trình duyệt sử dụng micro.',
    color: 'text-[#1C4D8D]',
    dot: 'bg-[#1C4D8D] animate-pulse motion-reduce:animate-none',
  },
  testing: {
    title: 'Hãy nói thử một câu',
    helper: 'Thanh mức nhích lên khi micro thu được giọng.',
    color: 'text-[#1C4D8D]',
    dot: 'bg-[#1C4D8D] animate-pulse motion-reduce:animate-none',
  },
  ready: {
    title: 'Micro đã sẵn sàng',
    helper: 'Đã thu được giọng nói.',
    color: 'text-[#14765e]',
    dot: 'bg-[#33c391] shadow-[0_0_8px_rgba(51,195,145,0.65)]',
  },
  error: {
    title: 'Không thể truy cập micro',
    helper: 'Hãy cấp quyền micro rồi kiểm tra lại.',
    color: 'text-[#b8344b]',
    dot: 'bg-[#ed6075]',
  },
  unsupported: {
    title: 'Trình duyệt chưa hỗ trợ kiểm tra',
    helper: 'Thử Chrome hoặc Edge phiên bản mới.',
    color: 'text-[#855209]',
    dot: 'bg-[#e1a13f]',
  },
}

/** Thời lượng làm bài của SV (phút). Không lấy khung giờ mở/đóng ca. */
function examDurationMinutesOf(shift: InClassShift) {
  const minutes = shift.examDurationMinutes
  if (typeof minutes === 'number' && Number.isFinite(minutes) && minutes > 0) {
    return Math.min(60, Math.max(1, Math.round(minutes)))
  }
  return 20
}

const SHIFT_STATUS = {
  SCHEDULED: { label: 'Ca chưa mở', chip: 'border-[#e6d3ad] bg-[#fdf7ea] text-[#8d6118]' },
  ACTIVE: { label: 'Đang mở', chip: 'border-[#b7e4cf] bg-[#e8f8f1] text-[#14765e]' },
  FINALIZED: { label: 'Đã khóa · Chốt điểm', chip: 'border-[#9EB7D2] bg-[#eef5fb] text-[#0F2854]' },
  CLOSED: { label: 'Hết giờ · Đã đóng ca', chip: 'border-[#cbd6e4] bg-[#f3f6fa] text-[#1E3A5F]' },
} as const

const MY_PARTICIPATION_STATUS: Record<string, { label: string; chip: string }> = {
  JOINED: { label: 'Đang làm bài', chip: 'border-[#9EB7D2] bg-[#F4FBFD] text-[#1C4D8D]' },
  IN_PROGRESS: { label: 'Đang làm bài', chip: 'border-[#9EB7D2] bg-[#F4FBFD] text-[#1C4D8D]' },
  SUBMITTED: { label: 'Đang chấm AI', chip: 'border-[#9EB7D2] bg-[#F4FBFD] text-[#1C4D8D]' },
  GRADING: { label: 'Đang chấm AI', chip: 'border-[#9EB7D2] bg-[#F4FBFD] text-[#1C4D8D]' },
  AI_GRADED: { label: 'Đã chấm AI', chip: 'border-[#b7e4cf] bg-[#e8f8f1] text-[#14765e]' },
  GRADED: { label: 'Đã chấm AI', chip: 'border-[#b7e4cf] bg-[#e8f8f1] text-[#14765e]' },
  AUDITED: { label: 'Đã hậu kiểm', chip: 'border-[#b7e4cf] bg-[#e8f8f1] text-[#14765e]' },
  FINALIZED: { label: 'Đã khóa · Chốt điểm', chip: 'border-[#9EB7D2] bg-[#eef5fb] text-[#0F2854]' },
  COMPLETED: { label: 'Đã nộp bài', chip: 'border-[#b7e4cf] bg-[#e8f8f1] text-[#14765e]' },
  ABSENT: { label: 'Vắng mặt', chip: 'border-[#f0c5c9] bg-[#fff5f6] text-[#a43c47]' },
}

function formatExamWindow(shift: InClassShift) {
  const start = new Date(shift.startTime)
  if (!Number.isFinite(start.getTime())) return 'Chưa xếp giờ'
  const startDate = start.toLocaleDateString('vi-VN')
  const startClock = start.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })
  const end = shift.endTime ? new Date(shift.endTime) : null
  if (!end || !Number.isFinite(end.getTime())) return `${startDate} · ${startClock}`
  const endDate = end.toLocaleDateString('vi-VN')
  const endClock = end.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })
  if (startDate === endDate) return `${startDate} · ${startClock}–${endClock}`
  return `${startDate} · ${startClock} – ${endDate} · ${endClock}`
}

function questionLabel(shift: InClassShift) {
  const followUp = shift.hasFollowUp && shift.maxFollowUpQuestions > 0 ? ` · phụ ${shift.maxFollowUpQuestions}` : ''
  return `${shift.questionCount} câu/SV${followUp}`
}

function getErrorMessage(error: unknown) {
  return userMessage(error, 'Không xử lý được ca thi trên lớp. Vui lòng thử lại.')
}

function canViewPublishedResults(shift: InClassShift) {
  return shift.status === 'FINALIZED' || Boolean(shift.isLocked)
}

type StatusFilter = 'ALL' | InClassShiftStatus

const STATUS_FILTERS: Array<{
  value: StatusFilter
  label: string
  dotClass: string
}> = [
  {
    value: 'ALL',
    label: 'Tất cả',
    dotClass: 'bg-[#4988C4]',
  },
  {
    value: 'SCHEDULED',
    label: 'Sắp mở',
    dotClass: 'bg-[#d99a10]',
  },
  {
    value: 'ACTIVE',
    label: 'Đang mở',
    dotClass: 'bg-[#4988C4]',
  },
  {
    value: 'CLOSED',
    label: 'Đã kết thúc',
    dotClass: 'bg-[#7a8aa0]',
  },
  {
    value: 'FINALIZED',
    label: 'Đã có kết quả',
    dotClass: 'bg-[#16836a]',
  },
]

function resolveInClassSessionTiming(
  result: { examEndsAt: string; joinedAt: string; remainingSeconds?: number | null },
  durationMs: number,
) {
  const nowMs = Date.now()
  const endsMs = Date.parse(result.examEndsAt)
  const joinedMs = Date.parse(result.joinedAt)
  const hasServerRemaining =
    typeof result.remainingSeconds === 'number' &&
    Number.isFinite(result.remainingSeconds) &&
    result.remainingSeconds >= 0
  const remainingSeconds = hasServerRemaining ? Math.floor(result.remainingSeconds as number) : null
  const examEndsAt =
    remainingSeconds !== null
      ? nowMs + remainingSeconds * 1000
      : Number.isFinite(endsMs)
        ? endsMs
        : Number.isFinite(joinedMs)
          ? joinedMs + durationMs
          : nowMs + durationMs
  const startedAt = Number.isFinite(joinedMs) ? joinedMs : examEndsAt - durationMs
  return { examEndsAt, startedAt, remainingSeconds }
}

export function StudentInClassExamPage() {
  const navigate = useNavigate()
  const location = useLocation()
  const { classId: routeClassId } = useParams()
  const [classDetails, setClassDetails] = useState<StudentClassItem[] | null>(null)

  useEffect(() => {
    if (!routeClassId) return
    let active = true
    void classService.listMyClasses()
      .then((items) => { if (active) setClassDetails(items) })
      .catch(() => { if (active) setClassDetails([]) })
    return () => { active = false }
  }, [routeClassId])

  const [shifts, setShifts] = useState<InClassShift[]>([])
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('ALL')
  const [shiftPage, setShiftPage] = useState(1)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [shiftLoadError, setShiftLoadError] = useState('')
  const [notice, setNotice] = useState('')
  const [joinTarget, setJoinTarget] = useState<InClassShift | null>(null)
  const [joinMode, setJoinMode] = useState<'enter' | 'resume'>('enter')
  const [otp, setOtp] = useState('')
  const [otpError, setOtpError] = useState('')
  const [micError, setMicError] = useState('')
  const [entering, setEntering] = useState(false)
  const [micState, setMicState] = useState<MicState>('idle')
  const [micIssue, setMicIssue] = useState<MicIssue>('')
  const [micName, setMicName] = useState('')
  const [micLevel, setMicLevel] = useState(0)
  const micTestRef = useRef<{ cancelled: boolean; stop: () => void } | null>(null)
  const otpInputRefs = useRef<Array<HTMLInputElement | null>>([])
  const [resultsShift, setResultsShift] = useState<InClassShift | null>(null)
  const [results, setResults] = useState<StudentExamResult[]>([])
  const [resultsLoading, setResultsLoading] = useState(false)
  const hubConnectedRef = useRef(false)
  const micStatus = MIC_STATUS[micState]

  const load = useCallback(async () => {
    setLoading(true)
    setShiftLoadError('')
    try {
      const list = await inClassShiftService.listStudentShifts()
      let reconciledAny = false
      await reconcileCompletedInClassShifts(list, async (shiftId) => {
        await inClassShiftService.finishStudentExam(shiftId)
        reconciledAny = true
      })
      const latest = reconciledAny ? await inClassShiftService.listStudentShifts() : list
      setShifts(applyCompletedInClassShifts(latest))
    } catch (loadError) {
      setShiftLoadError(getErrorMessage(loadError))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    const activeSession = loadInClassExamSession()
    if (activeSession?.shift?.id) {
      navigate(`/in-class-exam/session?shiftId=${encodeURIComponent(activeSession.shift.id)}`, {
        replace: true,
      })
      return
    }
    const cancelLoad = scheduleUi(() => {
      void load()
    })
    let expired = false
    const timer = window.setInterval(() => {
      if (expired || hubConnectedRef.current) return
      void inClassShiftService
        .listStudentShifts()
        .then((list) => setShifts(applyCompletedInClassShifts(list)))
        .catch(() => undefined)
    }, 15000)
    const onSessionExpired = () => {
      expired = true
      window.clearInterval(timer)
    }
    window.addEventListener('auth:session-expired', onSessionExpired)
    return () => {
      cancelLoad()
      window.clearInterval(timer)
      window.removeEventListener('auth:session-expired', onSessionExpired)
    }
  }, [load, navigate])

  useEffect(() => {
    const state = location.state as { notice?: string; finishedShiftId?: string } | null
    if (!state?.notice && !state?.finishedShiftId) return
    return scheduleUi(() => {
      if (state.notice) setNotice(state.notice)
      if (state.finishedShiftId) {
        markInClassShiftCompleted(state.finishedShiftId)
        setShifts((current) =>
          applyCompletedInClassShifts(
            current.map((item) =>
              item.id === state.finishedShiftId ? { ...item, myParticipationStatus: 'SUBMITTED' } : item,
            ),
          ),
        )
      }
      navigate(location.pathname, { replace: true, state: null })
      void load()
    })
  }, [load, location.pathname, location.state, navigate])

  const stopMicTest = useCallback(() => {
    micTestRef.current?.stop()
    micTestRef.current = null
  }, [])

  const closeJoin = useCallback(() => {
    if (entering) return
    stopMicTest()
    setMicLevel(0)
    setMicState('idle')
    setMicIssue('')
    setMicName('')
    setOtp('')
    setOtpError('')
    setMicError('')
    setJoinTarget(null)
  }, [entering, stopMicTest])

  useEffect(() => {
    if (!joinTarget) return
    const timer = window.setTimeout(() => otpInputRefs.current[0]?.focus(), 40)
    return () => window.clearTimeout(timer)
  }, [joinTarget])

  const otpDigits = Array.from({ length: OTP_LENGTH }, (_, index) => otp[index] ?? '')
  const otpComplete = otp.length === OTP_LENGTH

  const focusOtpAt = (index: number) => {
    const clamped = Math.max(0, Math.min(OTP_LENGTH - 1, index))
    otpInputRefs.current[clamped]?.focus()
    otpInputRefs.current[clamped]?.select()
  }

  const writeOtp = (next: string) => {
    setOtp(sanitizeOtp(next))
    setOtpError('')
  }

  const handleOtpDigitChange = (index: number, value: string) => {
    const cleaned = sanitizeOtp(value)
    if (cleaned.length > 1) {
      writeOtp(cleaned)
      focusOtpAt(Math.min(cleaned.length, OTP_LENGTH - 1))
      return
    }
    const chars = otpDigits.map((digit, digitIndex) => (digitIndex === index ? cleaned : digit))
    writeOtp(chars.join(''))
    if (cleaned) focusOtpAt(index + 1)
  }

  const handleOtpKeyDown = (index: number, event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Backspace') {
      event.preventDefault()
      if (otpDigits[index]) {
        const chars = [...otpDigits]
        chars[index] = ''
        writeOtp(chars.join(''))
        return
      }
      if (index > 0) {
        const chars = [...otpDigits]
        chars[index - 1] = ''
        writeOtp(chars.join(''))
        focusOtpAt(index - 1)
      }
      return
    }
    if (event.key === 'ArrowLeft') {
      event.preventDefault()
      focusOtpAt(index - 1)
      return
    }
    if (event.key === 'ArrowRight') {
      event.preventDefault()
      focusOtpAt(index + 1)
      return
    }
  }

  const handleOtpPaste = (event: ClipboardEvent<HTMLInputElement>) => {
    event.preventDefault()
    const pasted = sanitizeOtp(event.clipboardData.getData('text'))
    if (!pasted) return
    writeOtp(pasted)
    focusOtpAt(Math.min(pasted.length, OTP_LENGTH) - 1)
  }

  useEffect(
    () => () => {
      micTestRef.current?.stop()
    },
    [],
  )

  const openJoin = useCallback((shift: InClassShift, mode: 'enter' | 'resume' = 'enter') => {
    if ((shift.myParticipationStatus ?? '').toUpperCase() === 'ABSENT') {
      setError('Bạn đã được đánh dấu vắng mặt trong ca này và không thể tham gia.')
      return
    }
    if (participationDone(shift.myParticipationStatus)) {
      setError('Bạn đã hoàn thành ca này và không thể tham gia lại.')
      return
    }
    stopMicTest()
    setJoinMode(mode)
    setJoinTarget(shift)
    setOtp('')
    setOtpError('')
    setMicError('')
    setError('')
    setNotice('')
    setMicState('idle')
    setMicIssue('')
    setMicName('')
    setMicLevel(0)
  }, [stopMicTest])

  const beginSessionFromResult = (shift: InClassShift, result: EnterInClassExamResult) => {
    if (result.timedOut || participationDone(result.status)) {
      markInClassShiftCompleted(shift.id)
      setShifts((current) =>
        applyCompletedInClassShifts(
          current.map((item) =>
            item.id === shift.id ? { ...item, myParticipationStatus: 'SUBMITTED' } : item,
          ),
        ),
      )
      setJoinTarget(null)
      setNotice(
        result.timedOut
          ? 'Hết thời gian làm bài khi bạn vắng mặt. Bài đã được nộp tự động để AI chấm.'
          : 'Bạn đã nộp bài ca này và không thể tham gia lại.',
      )
      return false
    }

    const durationMs = examDurationMinutesOf(shift) * 60 * 1000
    const { examEndsAt, startedAt, remainingSeconds } = resolveInClassSessionTiming(
      result,
      durationMs,
    )

    saveInClassExamSession({
      shift: {
        ...shift,
        ...(remainingSeconds !== null ? { myRemainingSeconds: remainingSeconds } : {}),
      },
      questions: result.questions,
      startedAt,
      examEndsAt,
      joinedAt: result.joinedAt,
    })
    setResultsShift(null)
    setResults([])
    setJoinTarget(null)
    setOtp('')
    setMicState('idle')
    setMicIssue('')
    setMicName('')
    setMicLevel(0)
    navigate(`/in-class-exam/session?shiftId=${encodeURIComponent(shift.id)}`)
    return true
  }

  const handleMicCheck = async () => {
    const AudioContextConstructor =
      window.AudioContext ??
      (window as typeof window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext

    if (!navigator.mediaDevices?.getUserMedia || !AudioContextConstructor) {
      setMicIssue('')
      setMicState('unsupported')
      return
    }

    stopMicTest()
    setMicError('')
    setMicLevel(0)
    setMicIssue('')
    setMicName('')
    setMicState('checking')

    const session = {
      cancelled: false,
      stop: () => undefined as void,
    }
    micTestRef.current = session

    let stream: MediaStream | null = null
    let audioContext: AudioContext | null = null
    let sourceNode: MediaStreamAudioSourceNode | null = null

    session.stop = () => {
      session.cancelled = true
      sourceNode?.disconnect()
      sourceNode = null
      if (audioContext) void audioContext.close().catch(() => undefined)
      audioContext = null
      stream?.getTracks().forEach((track) => track.stop())
      stream = null
    }

    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      })
      if (session.cancelled) return

      const audioTrack = stream.getAudioTracks()[0]
      if (!audioTrack || audioTrack.readyState !== 'live') {
        throw new Error('Microphone is unavailable.')
      }

      audioContext = new AudioContextConstructor()
      if (audioContext.state === 'suspended') await audioContext.resume()
      if (session.cancelled) return

      const analyser = audioContext.createAnalyser()
      analyser.fftSize = 2048
      analyser.smoothingTimeConstant = 0.35
      sourceNode = audioContext.createMediaStreamSource(stream)
      sourceNode.connect(analyser)

      setMicName(audioTrack.label || 'Microphone mặc định')
      setMicState('testing')

      const samples = new Uint8Array(analyser.fftSize)
      const startedAt = performance.now()
      let peak = 0
      let heardAt = 0

      while (!session.cancelled && performance.now() - startedAt < MIC_TEST_LIMIT_MS) {
        analyser.getByteTimeDomainData(samples)
        const level = readMicrophoneLevel(samples)
        peak = Math.max(peak, level)
        setMicLevel(normalizeMicrophoneLevel(level))
        if (level >= MIC_VOICE_THRESHOLD && heardAt === 0) heardAt = performance.now()
        if (heardAt > 0 && performance.now() - heardAt >= MIC_VOICE_HOLD_MS) break
        await new Promise((resolve) => window.setTimeout(resolve, 80))
      }

      if (session.cancelled) return

      const heardVoice = !audioTrack.muted && (heardAt > 0 || peak >= MIC_VOICE_THRESHOLD)
      if (!heardVoice) {
        setMicLevel(0)
        setMicIssue('silent')
        setMicState('error')
        return
      }

      setMicLevel(0)
      setMicIssue('')
      setMicState('ready')
    } catch {
      if (session.cancelled) return
      setMicLevel(0)
      setMicIssue('permission')
      setMicState('error')
    } finally {
      session.stop()
      if (micTestRef.current === session) micTestRef.current = null
    }
  }

  const enter = async () => {
    if (!joinTarget || entering) return
    const code = sanitizeOtp(otp)
    const nextOtpError =
      joinMode === 'enter' && code.length !== OTP_LENGTH
        ? `Nhập đủ ${OTP_LENGTH} số mã đang chiếu trên lớp.`
        : ''
    const nextMicError = micState !== 'ready' ? 'Hãy kiểm tra micro trước khi vào làm bài.' : ''
    setOtpError(nextOtpError)
    setMicError(nextMicError)
    if (nextOtpError) {
      focusOtpAt(Math.min(code.length, OTP_LENGTH - 1))
      return
    }
    if (nextMicError) return
    setEntering(true)
    setError('')
    setNotice('')
    try {
      const duration = examDurationMinutesOf(joinTarget)
      const result =
        joinMode === 'resume'
          ? await inClassShiftService.resumeStudentShift(joinTarget.id, duration)
          : await inClassShiftService.enterStudentShift(joinTarget.id, code, duration)
      stopMicTest()
      beginSessionFromResult(joinTarget, result)
    } catch (enterError) {
      const message = getErrorMessage(enterError)
      setOtpError(message)
      if (/hoàn thành|không thể tham gia lại|đã nộp|hết thời gian làm bài/i.test(message)) {
        markInClassShiftCompleted(joinTarget.id)
        setShifts((current) =>
          applyCompletedInClassShifts(
            current.map((item) =>
              item.id === joinTarget.id ? { ...item, myParticipationStatus: 'SUBMITTED' } : item,
            ),
          ),
        )
        setJoinTarget(null)
        setNotice(
          /hết thời gian làm bài/i.test(message)
            ? 'Hết thời gian làm bài. Bài đã được nộp tự động để AI chấm.'
            : 'Bạn đã nộp bài ca này và không thể tham gia lại.',
        )
      }
    } finally {
      setEntering(false)
    }
  }

  const openResults = useCallback(async (shift: InClassShift) => {
    if (!canViewPublishedResults(shift)) return
    setResultsLoading(true)
    setError('')
    setResultsShift(shift)
    try {
      setResults(await inClassShiftService.listStudentResults(shift.id))
    } catch (resultError) {
      setResults([])
      setError(getErrorMessage(resultError))
    } finally {
      setResultsLoading(false)
    }
  }, [])

  useEffect(() => {
    const params = new URLSearchParams(location.search)
    const resultId = params.get('result')
    const shiftId = params.get('shift')
    const target = shifts.find((shift) => shift.id === (resultId ?? shiftId) && (!routeClassId || shift.classId === routeClassId))
    if (!target) return

    const timer = window.setTimeout(() => {
      const isAbsent = target.myParticipationStatus?.toUpperCase() === 'ABSENT'
      if (resultId && target.status === 'FINALIZED' && participationDone(target.myParticipationStatus)) {
        void openResults(target)
      } else if (
        shiftId &&
        target.status === 'ACTIVE' &&
        !participationDone(target.myParticipationStatus) &&
        !isAbsent
      ) {
        const status = target.myParticipationStatus?.toUpperCase()
        openJoin(target, status === 'JOINED' || status === 'IN_PROGRESS' ? 'resume' : 'enter')
      }
      navigate(location.pathname, { replace: true, state: location.state })
    }, 0)
    return () => window.clearTimeout(timer)
  }, [location.search, location.pathname, location.state, navigate, openJoin, openResults, routeClassId, shifts])

  const resultsShiftId = resultsShift?.id ?? null
  const watchedShiftIdsKey = Array.from(
    new Set([
      ...(resultsShiftId ? [resultsShiftId] : []),
      ...shifts
        .filter((item) => participationDone(item.myParticipationStatus) && !canViewPublishedResults(item))
        .map((item) => item.id),
    ]),
  )
    .sort()
    .join(',')

  useEffect(() => {
    if (!watchedShiftIdsKey) {
      hubConnectedRef.current = false
      return
    }
    const targetShiftIds = watchedShiftIdsKey.split(',').filter(Boolean)
    const activeResultsShiftId = resultsShiftId
    let disposed = false
    let reconnectTimer: number | null = null
    let signalRRefreshTimer: number | null = null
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

    const refreshResults = async () => {
      if (!activeResultsShiftId) return
      try {
        const latest = await inClassShiftService.listStudentResults(activeResultsShiftId)
        if (!disposed) {
          setResults(latest)
        }
      } catch {
        // Không làm gián đoạn cửa sổ kết quả nếu một lượt đồng bộ thất bại
      }
    }

    const joinWatchedShifts = async () => {
      if (!connection) return
      await Promise.all(
        targetShiftIds.map((id) =>
          Promise.resolve(connection?.invoke('JoinShift', id)).catch(() => undefined),
        ),
      )
    }

    const startConnection = async () => {
      if (!connection || disposed) return
      const token = await ensureFreshAccessToken(90).catch(() => null)
      if (disposed || !token) {
        hubConnectedRef.current = false
        return
      }
      try {
        await connection.start()
        if (disposed) return
        await joinWatchedShifts()
        hubConnectedRef.current = true
      } catch {
        hubConnectedRef.current = false
        // Fallback polling sẽ tiếp quản cho tới chu kỳ nối lại tiếp theo.
      }
    }

    const scheduleSignalRRefresh = () => {
      if (disposed) return
      if (signalRRefreshTimer !== null) {
        window.clearTimeout(signalRRefreshTimer)
      }
      signalRRefreshTimer = window.setTimeout(() => {
        signalRRefreshTimer = null
        if (disposed) return
        void refreshResults()
        void load()
      }, 800)
    }

    if (connection) {
      connection.on('InClassSubmissionGraded', scheduleSignalRRefresh)
      connection.on('ReceiveGradingResult', scheduleSignalRRefresh)
      connection.on('InClassShiftGradesFinalized', scheduleSignalRRefresh)
      connection.onreconnected(() => {
        if (disposed) return
        hubConnectedRef.current = true
        void joinWatchedShifts()
          .then(() => scheduleSignalRRefresh())
          .catch(() => undefined)
      })
      connection.onclose?.(() => {
        hubConnectedRef.current = false
        if (disposed) return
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
      disposed = true
      hubConnectedRef.current = false
      window.clearInterval(pollTimer)
      if (signalRRefreshTimer !== null) {
        window.clearTimeout(signalRRefreshTimer)
        signalRRefreshTimer = null
      }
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

    const pollTimer = window.setInterval(() => {
      if (disposed) return
      if (!connection || connection.state !== HubConnectionState.Connected) {
        hubConnectedRef.current = false
        if (activeResultsShiftId) {
          void refreshResults()
        }
      }
    }, 4000)

    return () => {
      disposed = true
      hubConnectedRef.current = false
      window.removeEventListener('auth:session-expired', onSessionExpired)
      window.clearInterval(pollTimer)
      if (signalRRefreshTimer !== null) {
        window.clearTimeout(signalRRefreshTimer)
        signalRRefreshTimer = null
      }
      if (reconnectTimer !== null) {
        window.clearTimeout(reconnectTimer)
        reconnectTimer = null
      }
      if (connection) {
        connection.off('InClassSubmissionGraded')
        connection.off('ReceiveGradingResult')
        connection.off('InClassShiftGradesFinalized')
        void Promise.all(
          targetShiftIds.map((id) =>
            Promise.resolve(connection?.invoke('LeaveShift', id)).catch(() => undefined),
          ),
        ).finally(() => {
          void Promise.resolve(connection?.stop()).catch(() => undefined)
        })
      }
    }
  }, [load, resultsShiftId, watchedShiftIdsKey])

  const classId = routeClassId ?? new URLSearchParams(location.search).get('classId')
  const classDetail = classDetails?.find((item) => item.classId === classId)
  const orderedShifts = shifts.filter((shift) => !classId || shift.classId === classId).sort((left, right) => {
    const rank = { ACTIVE: 0, SCHEDULED: 1, FINALIZED: 2, CLOSED: 3 }
    return rank[left.status] - rank[right.status]
  })
  const filteredShifts = statusFilter === 'ALL'
    ? orderedShifts
    : orderedShifts.filter((shift) => shift.status === statusFilter)
  const pageSize = SECTION_LIST_PAGE_SIZE
  const pageCount = Math.max(1, Math.ceil(filteredShifts.length / pageSize))
  const currentPage = Math.min(shiftPage, pageCount)
  const pageStart = (currentPage - 1) * pageSize
  const visibleShifts = filteredShifts.slice(pageStart, pageStart + pageSize)
  const computeQuestionGroupScore = (group: StudentExamResult[]): number | null => {
    const mainRows = group.filter((row) => !row.isFollowUp)
    const followUpRows = group.filter((row) => row.isFollowUp)
    const hasMultiItemRows = mainRows.some((row) => Boolean(row.questionItemId))

    let baseScore: number | null = null
    if (hasMultiItemRows) {
      let weightedSum = 0
      let totalWeight = 0
      for (const row of mainRows) {
        const score = row.finalScore ?? row.aiScore
        if (score == null) continue
        const weight =
          typeof row.questionItemWeight === 'number' && row.questionItemWeight > 0
            ? row.questionItemWeight
            : 1
        weightedSum += score * weight
        totalWeight += weight
      }
      if (totalWeight > 0) {
        baseScore = Math.round((weightedSum / totalWeight) * 100) / 100
      }
    } else {
      const mainScores = mainRows
        .map((row) => row.finalScore ?? row.aiScore)
        .filter((score): score is number => score != null)
      if (mainScores.length > 0) {
        baseScore = Math.max(...mainScores)
      }
    }

    const followUpScores = followUpRows
      .map((row) => row.finalScore ?? row.aiScore)
      .filter((score): score is number => score != null)
    if (baseScore == null) {
      return followUpScores.length > 0 ? Math.max(...followUpScores) : null
    }
    return followUpScores.length > 0 ? Math.max(baseScore, ...followUpScores) : baseScore
  }

  const effectiveQuestionScores: number[] = []
  const questionGroups = new Map<string, StudentExamResult[]>()
  for (const result of results) {
    const key = result.questionId || result.submissionId
    const group = questionGroups.get(key) ?? []
    group.push(result)
    questionGroups.set(key, group)
  }
  questionGroups.forEach((group, key) => {
    const sorted = [...group].sort((left, right) => {
      const leftIsFu = left.isFollowUp ? 1 : 0
      const rightIsFu = right.isFollowUp ? 1 : 0
      if (leftIsFu !== rightIsFu) return leftIsFu - rightIsFu
      const leftItem = left.questionItemOrderIndex ?? 0
      const rightItem = right.questionItemOrderIndex ?? 0
      if (leftItem !== rightItem) return leftItem - rightItem
      return (left.followUpIndex ?? 0) - (right.followUpIndex ?? 0)
    })
    questionGroups.set(key, sorted)
    const groupScore = computeQuestionGroupScore(sorted)
    if (groupScore != null) {
      effectiveQuestionScores.push(groupScore)
    }
  })
  const examScore =
    typeof resultsShift?.myFinalScore === 'number' && Number.isFinite(resultsShift.myFinalScore)
      ? resultsShift.myFinalScore
      : effectiveQuestionScores.length === 0
        ? null
        : (
            effectiveQuestionScores.reduce((sum, score) => sum + score, 0) /
            Math.max(resultsShift?.questionCount || 1, effectiveQuestionScores.length)
          )
  const isResultFinalized = resultsShift?.status === 'FINALIZED' || resultsShift?.isLocked
  const examLecturerNote = [
    ...new Set(results.map((item) => item.lecturerNotes?.trim()).filter((note): note is string => Boolean(note))),
  ].join(' ')

  return (
    <DialogScope name={classDetail?.className || orderedShifts[0]?.className || 'Làm kiểm tra'}>
      <div lang="vi" className={cn(ds.page, routeClassId && 'pb-8 [&>a:first-child]:mb-3')}>
      {classId ? (
        <BackLink
          to="/classes">Về danh sách</BackLink>
      ) : (
        <PageBanner
          icon={ClipboardCheck}
          eyebrow="Làm kiểm tra"
          title="Kiểm tra trên lớp"
          description="Nhấn Tham gia trên ca đang mở, nhập mã đang chiếu và kiểm tra micro trước khi vào làm bài."
          extras={
            <>
              <BannerFact icon={KeyRound}>
                Nhập mã vào phòng 6 chữ số
              </BannerFact>
              <BannerFact icon={Mic2}>
                Kiểm tra micro trước khi vào
              </BannerFact>
              <BannerFact icon={TimerReset}>
                Hết giờ hệ thống tự nộp bài
              </BannerFact>
            </>
          }
        />
      )}

      {routeClassId && (
        <section className={cn(ds.section, 'overflow-hidden')}>
          <div className={cn(ds.sectionHeader, 'space-y-3')}>
            <div className={ds.sectionHeading}>
              <div className={ds.sectionTitleRow}>
                <span className={ds.sectionIconWrap}>
                  <UsersRound className={ds.sectionIcon} aria-hidden="true" />
                </span>
                <h1 className={ds.sectionTitle}>{classDetail?.className || orderedShifts[0]?.className || 'Chi tiết lớp học'}</h1>
              </div>
              {classDetail && (
                <p className={cn(ds.sectionHint, 'flex flex-wrap items-center gap-x-2 gap-y-1')}>
                  <span>{classDetail.courseName || classDetail.classCode}</span>
                  {[classDetail.courseCode, classDetail.semesterCode].filter(Boolean).map((value) => (
                    <span key={value} className="inline-flex items-center gap-2 font-bold text-[#1C4D8D]">
                      <span className="text-[#82aedb]" aria-hidden="true">·</span>
                      {value}
                    </span>
                  ))}
                </p>
              )}
            </div>
            {classDetail ? (
              <div className="flex flex-wrap items-center gap-2">
                <span className={ds.infoChip}>
                  <UserRound className="size-3.5 shrink-0" aria-hidden="true" />
                  <span>Giảng viên · {classDetail.lecturerName || 'Chưa phân công'}</span>
                </span>
                {classDetail.enrolledCount != null && (
                  <span className={ds.infoChip}>
                    <Users className="size-3.5 shrink-0" aria-hidden="true" />
                    {classDetail.enrolledCount}{classDetail.maxStudents != null ? `/${classDetail.maxStudents}` : ''} SV
                  </span>
                )}
              </div>
            ) : (
              <p role="status" className={ds.sectionHint}>
                {classDetails === null ? 'Đang tải thông tin lớp…' : 'Không tìm thấy thông tin lớp.'}
              </p>
            )}
          </div>
        </section>
      )}

      <StatusToast
        notice={notice}
        error={error}
        onDismiss={() => {
          setError('')
          setNotice('')
        }}
      />

      <section className={ds.section}>
        <div className={cn(ds.sectionHeader, 'flex flex-wrap items-center justify-between gap-3')}>
          <div className={ds.sectionHeading}>
            <div className={ds.sectionTitleRow}>
              <span className={ds.sectionIconWrap}>
                <ClipboardCheck className={ds.sectionIcon} aria-hidden="true" />
              </span>
              <h2 className={ds.sectionTitle}>{classId ? 'Danh sách ca' : 'Ca kiểm tra của tôi'}</h2>
              <span className={ds.sectionBadge}>{loading ? '…' : `${filteredShifts.length} ca`}</span>
            </div>
            <p className={ds.sectionHint}>Chọn ca đang mở để nhập mã và vào làm bài</p>
          </div>
          <RefreshButton onClick={() => void load()} busy={loading} />
        </div>

        <div className={ds.listFilters}>
            <StatusTabs label="Lọc trạng thái ca" value={statusFilter} options={STATUS_FILTERS.map(tab => ({ ...tab, count: tab.value === 'ALL' ? orderedShifts.length : orderedShifts.filter(shift => shift.status === tab.value).length }))} onChange={(status) => {
              setStatusFilter(status)
              setShiftPage(1)
            }} />
        </div>
          {!loading && shiftLoadError && <SectionListError title="Không tải được danh sách ca kiểm tra" onRetry={() => void load()} />}
          {loading ? (
            <SectionListLoading label="Đang tải ca kiểm tra…" />
          ) : filteredShifts.length === 0 ? (
            !shiftLoadError && <div className={ds.listState}>
              <EmptyState
                icon={ClipboardCheck}
                title={orderedShifts.length ? 'Chưa có ca phù hợp' : 'Chưa có ca kiểm tra'}
                description={orderedShifts.length ? "Chọn trạng thái khác để xem danh sách ca." : classId ? "Các ca do giảng viên tạo cho lớp sẽ hiển thị tại đây." : "Tham gia lớp học phần để xem các ca kiểm tra."}
              />
            </div>
          ) : (
            <ul className={ds.dividedList}>
              {visibleShifts.map((shift) => {
                const alreadyDone = participationDone(shift.myParticipationStatus)
                const myStatusKey = (shift.myParticipationStatus ?? '').toUpperCase()
                const myStatus = MY_PARTICIPATION_STATUS[myStatusKey]
                const status =
                  shift.status === 'FINALIZED' || shift.isLocked
                    ? SHIFT_STATUS.FINALIZED
                    : myStatus ?? SHIFT_STATUS[shift.status]
                const inProgress = myStatusKey === 'JOINED' || myStatusKey === 'IN_PROGRESS'
                const canSeeScores = canViewPublishedResults(shift)
                const canOpenResults = alreadyDone && canSeeScores
                const canOpenJoin = canJoinStudentShift(shift)
                const isInteractive = canOpenResults || canOpenJoin
                const factClass = 'inline-flex items-center gap-1.5 text-xs font-medium text-[#1E3A5F]'
                return (
                  <li
                    key={shift.id}
                    onClick={(event) => {
                      if (!isInteractive || shouldIgnoreRowClick(event)) return
                      if (canOpenResults) {
                        void openResults(shift)
                      } else if (canOpenJoin) {
                        openJoin(shift, inProgress ? 'resume' : 'enter')
                      }
                    }}
                    className={cn(
                      ds.dividedListRow,
                      'grid grid-cols-[auto_minmax(0,1fr)] items-start gap-3 xl:grid-cols-[auto_minmax(0,1fr)_auto] xl:items-center xl:gap-6',
                      isInteractive && 'cursor-pointer',
                    )}
                  >
                    <span className={ds.listRowIcon} aria-hidden="true"><ClipboardCheck className="size-5" /></span>
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className={cn('inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-bold', status.chip)}>
                          <TimerReset className="size-3 shrink-0" aria-hidden="true" />
                          {status.label}
                        </span>
                        {!classId && <span className={ds.infoChip}>{shift.className}</span>}
                      </div>
                      <h3 className="mt-1.5 text-base leading-snug font-bold wrap-anywhere text-[#0F2854]">{shift.title}</h3>
                      <div className="mt-2 flex flex-wrap items-center gap-1.5 tabular-nums">
                        <span className={factClass}><Clock3 className="size-3.5 shrink-0" aria-hidden="true" />{formatExamWindow(shift)}</span>
                        <span className={factClass}>Làm bài {examDurationMinutesOf(shift)} phút</span>
                        <span className={factClass}>{questionLabel(shift)}</span>
                      </div>
                    </div>
                    <div
                      data-row-click-ignore="true"
                      className="col-start-2 flex flex-wrap items-center gap-2 xl:col-start-3 xl:justify-end"
                    >
                    {alreadyDone ? (
                      <div className="flex flex-wrap gap-2">
                        {canSeeScores ? (
                          <button type="button" onClick={() => void openResults(shift)} className={cn(ds.outlineButton, ds.listRowAction)}>
                            <Lock className="size-3.5" />
                            Xem kết quả
                          </button>
                        ) : (
                          <div className="inline-flex min-h-10 w-full items-center justify-center gap-2 rounded-xl border border-[#e6d3ad] bg-[#fdf7ea] px-4 text-sm font-bold text-[#8d6118]">
                            <Clock3 className="size-3.5 shrink-0" />
                            Đang chấm · Chờ công bố
                          </div>
                        )}
                      </div>
                    ) : myStatusKey === 'ABSENT' ? (
                      <div className="inline-flex min-h-10 w-full items-center justify-center gap-2 rounded-xl border border-[#f0c5c9] bg-[#fff5f6] px-4 text-sm font-bold text-[#a43c47]">
                        Vắng mặt · Không thể tham gia
                      </div>
                    ) : shift.status === 'ACTIVE' ? (
                      <div>
                        <button
                          type="button"
                          onClick={() => openJoin(shift, inProgress ? 'resume' : 'enter')}
                          className={cn(ds.outlineButton, ds.listRowAction)}
                        >
                          <KeyRound className="size-3.5" />
                          {inProgress ? 'Tiếp tục làm bài' : 'Tham gia'}
                        </button>
                      </div>
                    ) : shift.status === 'FINALIZED' ? (
                      <p className="text-xs font-semibold text-[#1E3A5F]">
                        Đã khóa sổ điểm · Chưa tham gia
                      </p>
                    ) : (
                      <p className="text-xs font-semibold text-[#1E3A5F]">
                        {shift.status === 'SCHEDULED' ? 'Ca chưa mở' : 'Hết giờ · Ca đã đóng'}
                      </p>
                    )}
                    </div>
                  </li>
                )
              })}
            </ul>
          )}
          {!loading && filteredShifts.length > 0 && (
            <ListPagination compact
              label="Phân trang ca kiểm tra"
              page={currentPage}
              pageCount={pageCount}
              onPageChange={setShiftPage}
            />
          )}
      </section>

      {joinTarget && (
        <FormDialog
          titleId="join-inclass-title"
          eyebrow="Chi tiết lớp học"
          title={joinMode === 'resume' ? 'Tiếp tục làm bài' : 'Vào ca kiểm tra'}
          icon={KeyRound}
          onClose={closeJoin}
          busy={entering}
          size="md"
          align="center"
          footer={(
            <DialogFooter className="bg-white">
              <button type="button" disabled={entering} onClick={closeJoin} className={ds.outlineButton}>
                Hủy
              </button>
              <button
                type="button"
                disabled={entering}
                onClick={() => void enter()}
                className={ds.primaryButton}
              >
                {entering ? <LoaderCircle className="size-4 animate-spin" /> : <ClipboardCheck className="size-4" />}
                {entering
                  ? joinMode === 'resume'
                    ? 'Đang vào lại...'
                    : 'Đang vào...'
                  : micState === 'ready'
                    ? joinMode === 'resume'
                      ? 'Làm tiếp'
                      : 'Vào làm bài'
                    : 'Kiểm tra micro để tiếp tục'}
              </button>
            </DialogFooter>
          )}
        >
          <div className="space-y-3">
            {joinMode === 'enter' && (
            <div
              className={cn(
                'rounded-2xl border px-4 py-4',
                otpError
                  ? 'border-[#c2415b] bg-[#fff7f8]'
                  : otpComplete
                  ? 'border-[#b7e4cf] bg-[linear-gradient(180deg,#f3fbf7_0%,#e8f8f1_100%)]'
                  : 'border-[#9EB7D2] bg-[linear-gradient(180deg,#f7fbfe_0%,#eef5fb_100%)]',
              )}
            >
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-[11px] font-bold tracking-[0.12em] text-[#1C4D8D] uppercase">
                    Mã vào phòng · {OTP_LENGTH} chữ số
                  </p>
                  <p className="mt-1 text-sm font-semibold text-[#1E3A5F]">
                    Nhập đúng mã vào phòng đang chiếu trên màn hình giảng viên.
                  </p>
                </div>
                <span
                  className={cn(
                    'inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-bold',
                    otpComplete
                      ? 'border-[#b7e4cf] bg-white text-[#0f765b]'
                      : 'border-[#9EB7D2] bg-white text-[#1C4D8D]',
                  )}
                >
                  <KeyRound className="size-3" aria-hidden="true" />
                  {otp.length}/{OTP_LENGTH}
                </span>
              </div>

              <div
                className="mt-3 flex items-center justify-center gap-2 sm:gap-2.5"
                role="group"
                aria-label={`Nhập mã vào phòng ${OTP_LENGTH} chữ số`}
              >
                {otpDigits.map((digit, index) => (
                  <input
                    key={`otp-${index}`}
                    ref={(node) => {
                      otpInputRefs.current[index] = node
                    }}
                    value={digit}
                    onChange={(event) => handleOtpDigitChange(index, event.target.value)}
                    onKeyDown={(event) => handleOtpKeyDown(index, event)}
                    onPaste={handleOtpPaste}
                    onFocus={(event) => event.currentTarget.select()}
                    inputMode="numeric"
                    autoComplete={index === 0 ? 'one-time-code' : 'off'}
                    aria-label={`Chữ số ${index + 1}`}
                    aria-invalid={otpError ? true : undefined}
                    maxLength={1}
                    disabled={entering}
                    className={cn(
                      'size-11 rounded-xl border bg-white text-center font-mono text-xl font-black tracking-wide text-[#0F2854] outline-none transition sm:size-12 sm:text-2xl',
                      'shadow-[0_1px_0_#fff_inset,0_4px_10px_rgba(15,40,84,0.06)]',
                      'focus:border-[#1C4D8D] focus:ring-2 focus:ring-[#4988C4]/25',
                      digit
                        ? 'border-[#4988C4] bg-[#f4f9fd]'
                        : 'border-[#7290B0]',
                      otpError && fieldInvalidClass,
                      entering && 'opacity-60',
                    )}
                  />
                ))}
              </div>
              <FieldError message={otpError} className="text-center" />
            </div>
            )}

            {joinMode === 'resume' && otpError && (
              <div
                role="alert"
                className="rounded-xl border border-[#c2415b] bg-[#fff7f8] px-3.5 py-2.5 text-sm font-semibold text-[#a43c47]"
              >
                {otpError}
              </div>
            )}

            <div
              className={cn(
                'rounded-2xl border p-3.5',
                micState === 'ready'
                  ? 'border-[#b7e4cf] bg-[#e8f8f1]'
                  : micError
                    ? 'border-[#c2415b] bg-[#fff7f8]'
                    : micState === 'error'
                    ? 'border-[#f3c2c8] bg-[#fdecec]'
                    : 'border-[#9EB7D2] bg-[#F4FBFD]',
              )}
            >
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0">
                  <p className={cn('flex items-center gap-2 text-sm font-bold', micStatus.color)}>
                    <span className={cn('size-2 shrink-0 rounded-full', micStatus.dot)} />
                    {micState === 'error' && micIssue === 'silent'
                      ? 'Chưa nghe thấy giọng nói'
                      : micStatus.title}
                  </p>
                  <p className="mt-1 text-xs leading-relaxed text-[#1E3A5F]">
                    {micState === 'error' && micIssue === 'silent'
                      ? 'Hãy nói gần micro một câu ngắn rồi thử lại.'
                      : micState === 'ready' && micName
                        ? `${micName}. ${micStatus.helper}`
                        : micStatus.helper}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => void handleMicCheck()}
                  disabled={entering || micState === 'checking' || micState === 'testing'}
                  className="inline-flex min-h-10 shrink-0 items-center justify-center gap-1.5 rounded-xl border border-[#4988C4] bg-white px-3 text-xs font-bold text-[#0F2854] shadow-[0_3px_8px_rgba(23,48,96,0.05)] transition duration-200 enabled:hover:-translate-y-0.5 enabled:hover:border-[#1C4D8D] enabled:hover:bg-[#E7F3FB] disabled:cursor-wait disabled:opacity-60 motion-reduce:transform-none"
                >
                  {micState === 'checking' || micState === 'testing' ? (
                    <LoaderCircle className="size-3.5 animate-spin" />
                  ) : (
                    <Mic2 className="size-3.5" />
                  )}
                  {micState === 'testing'
                    ? 'Đang nghe…'
                    : micState === 'ready'
                      ? 'Kiểm tra lại'
                      : 'Kiểm tra micro'}
                </button>
              </div>
              {micState === 'testing' && (
                <div className="mt-3 flex h-8 items-end gap-1" aria-hidden="true">
                  {Array.from({ length: 16 }, (_, index) => (
                    <span
                      key={index}
                      className={cn(
                        'w-1.5 flex-1 rounded-full transition-colors',
                        micLevel > index / 16 ? 'bg-[#1C4D8D]' : 'bg-[#e4ebf5]',
                      )}
                      style={{ height: `${10 + index}px` }}
                    />
                  ))}
                </div>
              )}
              <FieldError message={micError} />
              {(micState === 'error' || micState === 'unsupported') && (
                <MicrophoneRecoveryBanner
                  className="mt-3"
                  issue={
                    micState === 'unsupported'
                      ? 'unsupported'
                      : micIssue === 'silent'
                        ? 'device_missing'
                        : 'permission_denied'
                  }
                  onRetry={async () => {
                    await handleMicCheck()
                  }}
                />
              )}
            </div>
          </div>
        </FormDialog>
      )}

      {resultsShift && (
        <FormDialog
          titleId="in-class-results-title"
          eyebrow="Kiểm tra trên lớp"
          title="Bảng điểm"
          icon={ClipboardCheck}
          onClose={() => setResultsShift(null)}
          size="2xl-wide"
          bodyClassName="pt-0"
          align="center"
          maxHeight="max-h-[92dvh]"
        >
          {resultsLoading ? (
            <p className="flex items-center gap-2 text-sm text-[#1E3A5F]"><LoaderCircle className="size-4 animate-spin text-[#1C4D8D]" /> Đang tải kết quả...</p>
          ) : results.length === 0 ? (
            <EmptyState compact icon={ClipboardCheck} title="Chưa có bài nộp trong ca này" />
          ) : (
            <div className="min-w-0 space-y-3 pt-3.5 wrap-anywhere">
              <section className="overflow-hidden rounded-2xl border border-[#9EB7D2] bg-white shadow-sm">
                <div className="flex flex-col gap-4 bg-[linear-gradient(118deg,#0F2854_0%,#163E74_58%,#1C4D8D_100%)] p-5 text-white sm:flex-row sm:items-start sm:justify-between">
                  <div className="min-w-0">
                    <p className="flex items-center gap-1.5 text-xs font-bold tracking-[0.08em] text-[#BDE8F5] uppercase">
                      <Trophy className="size-3.5" />
                      Bảng điểm kiểm tra trên lớp
                    </p>
                    <div className="mt-3 flex flex-wrap gap-2 text-xs font-bold">
                      <span className="rounded-full border border-white/40 bg-white/15 px-2.5 py-1">{resultsShift.courseCode}</span>
                      <span className="rounded-full border border-white/40 bg-white/15 px-2.5 py-1">{resultsShift.className}</span>
                    </div>
                    <div className="mt-2 flex flex-wrap items-center gap-2">
                      <h2 className="min-w-0 text-xl leading-snug font-bold">{resultsShift.title}</h2>
                      <span className={cn(
                        'inline-flex shrink-0 items-center gap-1 rounded-full border px-2.5 py-1 text-xs font-bold',
                        isResultFinalized
                          ? 'border-[#80C9AF] bg-[#E1F8EE] text-[#086047]'
                          : 'border-[#F3DDB0] bg-[#FFF8EB] text-[#8A5511]',
                      )}>
                        {isResultFinalized ? <Lock className="size-3" aria-hidden /> : <Clock3 className="size-3" aria-hidden />}
                        {isResultFinalized ? 'Đã khóa · Chốt điểm' : 'Chờ giảng viên chốt sổ'}
                      </span>
                    </div>
                    <p className="mt-2 text-sm text-[#d5e2f7]">
                      {resultsShift.questionCount} câu chính · {resultsShift.examDurationMinutes ?? resultsShift.durationMinutes} phút
                    </p>
                  </div>
                  <ScorecardTotal score={examScore} />
                </div>
                <div className="flex flex-col gap-1 px-5 py-3 text-sm text-[#1E3A5F] sm:flex-row sm:items-baseline sm:gap-5">
                  <p className="sm:shrink-0"><strong>Thời gian:</strong> {formatExamWindow(resultsShift)}</p>
                  {examLecturerNote && (
                    <p className="min-w-0 sm:border-l sm:border-[#CBD8E6] sm:pl-5">
                      <strong>Nhận xét của giảng viên:</strong> {examLecturerNote}
                    </p>
                  )}
                </div>
              </section>
              <ResultQuestions
                items={Array.from(questionGroups)}
                questionCount={resultsShift?.questionCount}
                getScore={([, rows]) => computeQuestionGroupScore(rows)}
                getKey={([key]) => key}
                getSection={([, rows]) => rows[0]}
              >
                {([, rows], index, first, points) => {
                  const main = rows[0]
                  const mainNo = main.mainOrderIndex ?? index + 1
                  const hasSubItems = rows.some((row) => !row.isFollowUp && Boolean(row.questionItemId))
                  return (
                    <ResultQuestion first={first} summary={(
                      <>
                        <span className="min-w-0 flex-1 break-words text-base font-bold text-[#0F2854]">
                          Câu {mainNo}{main.title && main.title !== main.content ? ' · ' + main.title : ''}
                        </span>
                        {points}
                      </>
                    )}>
                      {hasSubItems && main.content?.trim() && (
                        <div className="border-t border-[#CBD8E6] bg-[#F8FBFF] px-4 py-3">
                          <p className="w-full text-base leading-relaxed font-semibold whitespace-pre-wrap wrap-anywhere text-[#0F2854]">
                            <ExamPrompt text={main.content} />
                          </p>
                        </div>
                      )}
                      {rows.map((item, rowIdx) => (
                        <article key={item.submissionId} className="space-y-3 border-t border-[#CBD8E6] p-4">
                          {item.isFollowUp && (
                            <div className="flex items-center justify-between text-sm font-bold text-[#1C4D8D]">
                              <span>Câu {mainNo} · Phụ #{item.followUpIndex || 1}</span>
                              {(item.finalScore ?? item.aiScore) != null && (
                                <span>{(item.finalScore ?? item.aiScore)?.toFixed(1)}/10</span>
                              )}
                            </div>
                          )}
                          {!item.isFollowUp && hasSubItems && (
                            <div className="flex items-center justify-between gap-2 text-sm font-bold text-[#1C4D8D]">
                              <span>Ý #{item.questionItemOrderIndex ?? rowIdx + 1}</span>
                              {(item.finalScore ?? item.aiScore) != null && (
                                <span>{(item.finalScore ?? item.aiScore)?.toFixed(1)}/10</span>
                              )}
                            </div>
                          )}
                          {!item.isFollowUp && hasSubItems && item.questionItemPromptText?.trim() && (
                            <p className="w-full text-base leading-relaxed font-semibold whitespace-pre-wrap wrap-anywhere text-[#0F2854]">
                              <ExamPrompt text={item.questionItemPromptText} />
                            </p>
                          )}
                          {!item.isFollowUp && !hasSubItems && item.content?.trim() && (
                            <p className="w-full text-base leading-relaxed font-semibold whitespace-pre-wrap wrap-anywhere text-[#0F2854]">
                              <ExamPrompt text={item.content} />
                            </p>
                          )}
                          {item.isFollowUp && item.followUpPrompt && (
                            <p className="w-full rounded-xl bg-[#F4FBFD] px-3 py-2 text-base leading-relaxed font-semibold text-[#1C4D8D]">
                              Câu hỏi phụ AI: {item.followUpPrompt}
                            </p>
                          )}
                          <div className="rounded-xl bg-[#EAF3FF] px-3 py-2.5">
                            <p className="text-sm font-bold text-[#164981]">Câu trả lời của bạn</p>
                            <p className="mt-1.5 text-base font-medium leading-relaxed whitespace-pre-wrap text-[#162D48]">
                              {item.transcript?.trim() || 'Chưa có nội dung trả lời dạng văn bản.'}
                            </p>
                          </div>
                          <div className="mt-3 border-t border-[#B8CEE5] pt-3">
                            <p className="flex items-center gap-1.5 text-[15px] font-bold text-[#086047]">
                              <MessageSquareText className="size-3.5" />
                              Nhận xét
                            </p>
                            <p className="mt-1.5 text-sm leading-relaxed whitespace-pre-line text-[#1E3A5F]">
                              {item.aiFeedback?.trim() || 'Chưa có nhận xét cho câu này.'}
                            </p>
                          </div>
                          <StudentCriteriaTable rows={item.criteriaScores ?? []} />
                        </article>
                      ))}
                    </ResultQuestion>
                  )
                }}
              </ResultQuestions>
            </div>
          )}
        </FormDialog>
      )}
    </div>
    </DialogScope>
  )
}
