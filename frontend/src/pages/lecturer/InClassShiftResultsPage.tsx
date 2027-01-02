import { InClassReviewAnswer, InClassReviewTabs } from './InClassReview'
import { ErrorState } from '@/components/common/ErrorState'
import { formatViDateTime } from '@/lib/formatViDateTime'
import { drawerButtons } from '@/design/drawerButtons'
import { ViewSubmissionButton } from './ViewSubmissionButton'
import { DialogScope } from '@/design/DialogContext'
import { StatusTabs } from '@/components/common/StatusTabs'
import { SearchField } from '@/components/common/SearchField'
import { BackLink } from '@/components/common/BackLink'
import { useSearchInput } from '@/hooks/useSearchInput'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useParams } from 'react-router-dom'
import {
  ArrowLeft,
  ArrowRight,
  CalendarClock,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  CircleDashed,
  CircleStop,
  ClipboardList,
  Download,
  GraduationCap,
  LoaderCircle,
  Lock,
  LockOpen,
  Pencil,
  Presentation,
  Save,
  ShieldAlert,
  Timer,
  UsersRound,
  UserX,
  X,
} from 'lucide-react'
import { EmptyState } from '@/components/common/EmptyState'
import { FieldError } from '@/components/common/formField'
import { fieldInvalidClass, fieldLabelClass } from '@/components/common/formFieldClasses'
import { toast } from '@/components/common/toastStore'
import { lockBodyScroll } from '@/design/bodyScrollLock'
import { ConfirmDialog } from '@/design/ConfirmDialog'
import { DialogFooter, FormDialog } from '@/design/overlays'
import { ds, overlay, SECTION_LIST_PAGE_SIZE } from '@/design/system'
import { RowListPagination } from '@/components/common/ListPagination'
import { SectionListError, SectionListLoading } from '@/components/common/SectionListState'
import { scheduleUi } from '@/lib/scheduleUi'
import { cn } from '@/lib/utils'
import { userMessage } from '@/lib/userMessage'
import { HubConnectionState } from '@microsoft/signalr'
import { InClassShiftProjectorDialog } from '@/pages/lecturer/InClassShiftProjectorDialog'
import { classService } from '@/services/class.service'
import { inClassShiftService } from '@/services/inClassShift.service'
import { ensureFreshAccessToken } from '@/services/api.client'
import { createInClassShiftHubConnection } from '@/services/signalr.service'
import type { ClassStudent } from '@/types/class.types'
import type {
  InClassParticipantHoldState,
  InClassQuestionAnswer,
  InClassSecurityAlert,
  InClassSecurityAlertType,
  InClassShift,
  InClassSubmission,
} from '@/types/inClassShift.types'

const QUICK_HOLD_REASONS = [
  'Kiểm tra trao đổi tại lớp',
  'Kiểm tra đổi thiết bị làm bài',
  'Rời màn hình làm bài nhiều lần',
] as const

function parseRealtimeSecurityAlert(
  raw: unknown,
  expectedShiftId: string,
): InClassSecurityAlert | null {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null
  const record = raw as Record<string, unknown>
  const pickStr = (...keys: string[]) => {
    for (const key of keys) {
      const val = record[key]
      if (typeof val === 'string' && val.trim()) return val.trim()
    }
    return ''
  }
  const pickNum = (...keys: string[]) => {
    for (const key of keys) {
      const val = record[key]
      if (typeof val === 'number' && Number.isFinite(val)) return val
      if (typeof val === 'string' && val.trim() && !Number.isNaN(Number(val))) return Number(val)
    }
    return null
  }
  const rawType = pickStr('alertType', 'AlertType', 'eventType', 'EventType').toUpperCase()
  let alertType: InClassSecurityAlertType | null = null
  if (rawType === 'FOCUS_LOSS' || rawType === 'TAB_SWITCH') alertType = 'FOCUS_LOSS'
  else if (rawType === 'OTP_BRUTE_FORCE') alertType = 'OTP_BRUTE_FORCE'
  else if (rawType === 'RESUME_DEVICE_MISMATCH') alertType = 'RESUME_DEVICE_MISMATCH'
  if (!alertType) return null

  const shiftId = pickStr('shiftId', 'ShiftId') || expectedShiftId
  if (shiftId !== expectedShiftId) return null
  const studentId = pickStr('studentId', 'StudentId')
  const occurredAtUtc =
    pickStr('occurredAtUtc', 'OccurredAtUtc', 'createdAt', 'CreatedAt') ||
    new Date().toISOString()
  const alertId =
    pickStr('alertId', 'AlertId', 'id', 'Id') ||
    `${shiftId}:${studentId}:${alertType}:${occurredAtUtc}`
  const rawSeverity = pickStr('severity', 'Severity').toLowerCase()
  const severity: 'warning' | 'high' =
    rawSeverity === 'high'
      ? 'high'
      : rawSeverity === 'warning'
        ? 'warning'
        : alertType === 'FOCUS_LOSS'
          ? 'warning'
          : 'high'
  const occurrenceCount = Math.max(
    1,
    pickNum('occurrenceCount', 'OccurrenceCount', 'focusLossCount', 'FocusLossCount') ?? 1,
  )
  const awayDurationSeconds = pickNum('awayDurationSeconds', 'AwayDurationSeconds')
  const fallbackMsg =
    alertType === 'OTP_BRUTE_FORCE'
      ? `Nhập sai mã vào phòng ${occurrenceCount} lần liên tiếp.`
      : alertType === 'RESUME_DEVICE_MISMATCH'
        ? 'Vào lại bài làm từ thiết bị khác.'
        : awayDurationSeconds != null && awayDurationSeconds > 10
          ? `Rời màn hình làm bài ${awayDurationSeconds} giây (${occurrenceCount} lần).`
          : `Rời màn hình làm bài ${occurrenceCount} lần.`
  return {
    alertId,
    shiftId,
    studentId,
    studentCode: pickStr('studentCode', 'StudentCode') || null,
    studentName: pickStr('studentName', 'StudentName', 'fullName', 'FullName') || null,
    alertType,
    severity,
    message: pickStr('message', 'Message') || fallbackMsg,
    occurrenceCount,
    awayDurationSeconds,
    deviceId: pickStr('deviceId', 'DeviceId') || null,
    ipAddress: pickStr('ipAddress', 'IpAddress') || null,
    occurredAtUtc,
  }
}

function parseRealtimeHoldChanged(
  raw: unknown,
  expectedShiftId: string,
): InClassParticipantHoldState | null {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null
  const record = raw as Record<string, unknown>
  const shiftId =
    typeof record.shiftId === 'string' && record.shiftId.trim()
      ? record.shiftId.trim()
      : typeof record.ShiftId === 'string' && record.ShiftId.trim()
        ? record.ShiftId.trim()
        : expectedShiftId
  if (shiftId !== expectedShiftId) return null
  const studentId =
    typeof record.studentId === 'string' && record.studentId.trim()
      ? record.studentId.trim()
      : typeof record.StudentId === 'string' && record.StudentId.trim()
        ? record.StudentId.trim()
        : ''
  if (!studentId) return null
  const isOnHold =
    typeof record.isOnHold === 'boolean'
      ? record.isOnHold
      : typeof record.IsOnHold === 'boolean'
        ? record.IsOnHold
        : null
  if (isOnHold === null) return null
  const rawReason = record.reason ?? record.Reason ?? record.holdReason ?? record.HoldReason ?? null
  return {
    shiftId,
    studentId,
    isOnHold,
    reason: typeof rawReason === 'string' && rawReason.trim() ? rawReason.trim() : null,
  }
}

function securityAlertTypeLabel(alertType: InClassSecurityAlertType): string {
  if (alertType === 'OTP_BRUTE_FORCE') return 'Nhập sai mã vào phòng ≥ 5 lần'
  if (alertType === 'RESUME_DEVICE_MISMATCH') return 'Vào lại từ thiết bị khác'
  return 'Rời màn hình'
}

function formatAlertStudentLabel(alert: InClassSecurityAlert): string {
  const name = alert.studentName?.trim()
  const code = alert.studentCode?.trim()
  if (code && name) return `${code} · ${name}`
  if (name) return name
  if (code) return code
  return 'Sinh viên chưa xác định'
}

type SubmissionFilter = 'ALL' | 'PENDING' | 'GRADING' | 'AI' | 'OVERRIDE' | 'ABSENT'

const SUBMISSION_TABS: Array<{
  value: SubmissionFilter
  label: string
  dotClass: string
}> = [
  {
    value: 'PENDING',
    label: 'Đang làm',
    dotClass: 'bg-[#d99a10]',
  },
  {
    value: 'GRADING',
    label: 'Đang chấm',
    dotClass: 'bg-[#4988C4]',
  },
  {
    value: 'AI',
    label: 'Đã chấm AI',
    dotClass: 'bg-[#16836a]',
  },
  {
    value: 'OVERRIDE',
    label: 'Đã hậu kiểm',
    dotClass: 'bg-[#16836a]',
  },
  {
    value: 'ABSENT',
    label: 'Vắng / Đình chỉ',
    dotClass: 'bg-[#c2415b]',
  },
  {
    value: 'ALL',
    label: 'Tất cả',
    dotClass: 'bg-[#4988C4]',
  },
]

function getErrorMessage(error: unknown) {
  return userMessage(error, 'Không tải được bảng điểm. Vui lòng thử lại.')
}

function isInProgress(status: InClassSubmission['status']) {
  return status === 'JOINED' || status === 'IN_PROGRESS'
}

function isAbsent(status: InClassSubmission['status']) {
  return status === 'ABSENT'
}

function isAllAnswersGraded(item: InClassSubmission): boolean {
  if (Array.isArray(item.answers) && item.answers.length > 0) {
    return item.answers.every((answer) => answer.status === 'GRADED' || answer.status === 'AUDITED')
  }
  return item.status === 'GRADED' || item.status === 'AUDITED' || item.status === 'FINALIZED'
}


function formatAnswerTabLabel(answer: InClassQuestionAnswer, index: number): string {
  const mainNo = answer.mainOrderIndex ?? index + 1
  if (answer.isFollowUp) {
    return `Câu ${mainNo} · Phụ #${answer.followUpIndex || 1}`
  }
  if (answer.questionItemOrderIndex != null) {
    return `Câu ${mainNo}.${answer.questionItemOrderIndex}`
  }
  return `Câu ${mainNo}`
}

function answerStatusMeta(
  status: InClassQuestionAnswer['status'],
  isShiftClosed = false,
): { label: string; className: string } {
  if (status === 'AUDITED') {
    return {
      label: 'Đã hậu kiểm',
      className: 'border-[#b7e4cf] bg-[#e8f8f1] text-[#14765e]',
    }
  }
  if (status === 'GRADED') {
    return {
      label: 'Đã chấm AI',
      className: 'border-[#b7e4cf] bg-[#e8f8f1] text-[#14765e]',
    }
  }
  if (status === 'GRADING' || status === 'ANSWERED') {
    if (isShiftClosed) {
      return {
        label: 'Chờ chấm / cần rà soát',
        className: 'border-[#e3a93e] bg-[#fff8e6] text-[#8b4b03]',
      }
    }
    return {
      label: 'Đang chấm AI',
      className: 'border-[#9EB7D2] bg-[#F4FBFD] text-[#1C4D8D]',
    }
  }
  return {
    label: 'Chưa nộp',
    className: 'border-[#f3e0bf] bg-[#fff6e8] text-[#8d6118]',
  }
}

function submissionBucket(item: InClassSubmission): SubmissionFilter {
  if (isAbsent(item.status) || item.status === 'SUSPENDED') return 'ABSENT'
  if (isInProgress(item.status)) return 'PENDING'
  if (item.status === 'FINALIZED') return item.overridden ? 'OVERRIDE' : 'AI'
  if (item.status === 'GRADING' || item.status === 'SUBMITTED' || !isAllAnswersGraded(item)) {
    return 'GRADING'
  }
  if (item.overridden || item.status === 'AUDITED') return 'OVERRIDE'
  if (item.status === 'GRADED' || item.aiScore != null) return 'AI'
  return 'GRADING'
}

function submissionStatusBadge(
  item: InClassSubmission,
  isShiftClosed = false,
): { label: string; className: string } {
  const bucket = submissionBucket(item)
  if (item.status === 'SUSPENDED') {
    return { label: 'Đình chỉ', className: 'border-rose-300 bg-rose-100 text-rose-900' }
  }
  if (bucket === 'ABSENT') {
    return {
      label: 'Vắng mặt',
      className: 'border-[#f0c5c9] bg-[#fff5f6] text-[#a43c47]',
    }
  }
  if (bucket === 'PENDING') {
    return {
      label: 'Đang làm bài',
      className: 'border-[#f3e0bf] bg-[#fff6e8] text-[#8d6118]',
    }
  }
  if (bucket === 'GRADING') {
    if (isShiftClosed) {
      return {
        label: 'Chờ chấm / cần rà soát',
        className: 'border-[#e3a93e] bg-[#fff8e6] text-[#8b4b03]',
      }
    }
    return {
      label: 'Đang chấm AI',
      className: 'border-[#82aedb]/60 bg-[#F4FBFD] text-[#1C4D8D]',
    }
  }
  if (item.status === 'FINALIZED') {
    return {
      label: 'Đã khóa · Chốt điểm',
      className: 'border-[#c5d0e0] bg-[#eef3f8] text-[#42556f]',
    }
  }
  if (bucket === 'OVERRIDE') {
    return {
      label: 'Đã hậu kiểm',
      className: 'border-[#b7e4cf] bg-[#e8f8f1] text-[#16836a]',
    }
  }
  return {
    label: 'Đã chấm AI',
    className: 'border-[#b7e4cf] bg-[#e8f8f1] text-[#16836a]',
  }
}

function shiftStatusLabel(status: InClassShift['status']) {
  if (status === 'SCHEDULED') return 'Chờ kích hoạt'
  if (status === 'ACTIVE') return 'Đang mở'
  if (status === 'FINALIZED') return 'Đã chốt điểm'
  return 'Đã kết thúc'
}

function formatStamp(value?: string | null) {
  if (!value) return ''
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  return formatViDateTime(date, {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
}

function formatClock(value?: string | null) {
  if (!value) return ''
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  return date.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })
}

function shiftWindow(shift: InClassShift) {
  const start = shift.startTime ? new Date(shift.startTime) : null
  const end = shift.endTime ? new Date(shift.endTime) : null
  const validStart = start && !Number.isNaN(start.getTime()) ? start : null
  const validEnd = end && !Number.isNaN(end.getTime()) ? end : null
  if (!validStart) return 'Chưa có giờ'
  const date = validStart.toLocaleDateString('vi-VN')
  const startClock = formatClock(shift.startTime)
  if (!validEnd) return `${date} · ${startClock}`
  const endClock = formatClock(shift.endTime)
  const sameDay = validEnd.toDateString() === validStart.toDateString()
  return sameDay
    ? `${date} · ${startClock} – ${endClock}`
    : `${date} · ${startClock} – ${validEnd.toLocaleDateString('vi-VN')} · ${endClock}`
}

function formatExamDuration(minutes: number) {
  if (minutes <= 0) return '0 phút'
  const hours = Math.floor(minutes / 60)
  const rest = minutes % 60
  if (hours === 0) return `${rest} phút`
  if (rest === 0) return `${hours} giờ`
  return `${hours} giờ ${rest} phút`
}


export function InClassShiftResultsPage() {
  const { classId = '', shiftId = '' } = useParams()
  const [shift, setShift] = useState<InClassShift | null>(null)
  const [submissions, setSubmissions] = useState<InClassSubmission[]>([])
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [filter, setFilter] = useState<SubmissionFilter>('ALL')
  const [page, setPage] = useState(1)
  const searchInput = useSearchInput(() => setPage(1))
  const search = searchInput.query
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [busy, setBusy] = useState(false)
  const [exporting, setExporting] = useState(false)
  const [gradeMode, setGradeMode] = useState<'answer' | 'exam'>('answer')
  const [examScore, setExamScore] = useState('')
  const [examScoreError, setExamScoreError] = useState('')
  const [examComment, setExamComment] = useState('')
  const [examCommentError, setExamCommentError] = useState('')
  const [confirmFinalize, setConfirmFinalize] = useState(false)
  const [confirmCloseShift, setConfirmCloseShift] = useState(false)
  const [violationId, setViolationId] = useState<string | null>(null)
  const [violationAction, setViolationAction] = useState<'hold' | 'suspend'>('hold')
  const [violationReason, setViolationReason] = useState('')
  const [absentTarget, setAbsentTarget] = useState<{
    studentId: string
    studentName: string
    studentCode: string
  } | null>(null)
  const [absentPickerOpen, setAbsentPickerOpen] = useState(false)
  const [classRoster, setClassRoster] = useState<ClassStudent[]>([])
  const [rosterLoading, setRosterLoading] = useState(false)
  const [rosterError, setRosterError] = useState('')
  const [gradeDialogOpen, setGradeDialogOpen] = useState(false)
  const [projectorOpen, setProjectorOpen] = useState(false)
  const [reviewOpen, setReviewOpen] = useState(false)
  const [answerCursor, setAnswerCursor] = useState(0)
  const [securityAlerts, setSecurityAlerts] = useState<InClassSecurityAlert[]>([])
  const [alertsExpanded, setAlertsExpanded] = useState(true)
  const [holdActionStudentId, setHoldActionStudentId] = useState<string | null>(null)
  const closeReviewButtonRef = useRef<HTMLButtonElement>(null)
  const gradePendingRef = useRef(false)
  const finalizePendingRef = useRef(false)
  const shiftActionPendingRef = useRef(false)
  const absentPendingRef = useRef(false)
  const exportPendingRef = useRef(false)
  const holdPendingRef = useRef(false)

  const locked = shift?.status === 'FINALIZED' || Boolean(shift?.isLocked)
  const effectiveClassId = classId || shift?.classId || ''
  const canMutateAttendance = Boolean(
    shift && !locked && (shift.status === 'ACTIVE' || shift.status === 'CLOSED'),
  )

  const load = useCallback(async (showLoading = true) => {
    if (!shiftId) {
      const missingMsg = 'Thiếu mã ca thi. Hãy mở lại từ danh sách ca.'
      setLoadError(missingMsg)
      setLoading(false)
      return
    }
    if (showLoading) {
      setLoading(true)
      setLoadError('')
    }
    try {
      const alertsPromise: Promise<InClassSecurityAlert[] | null> =
        typeof inClassShiftService.listSecurityAlerts === 'function'
          ? Promise.resolve(inClassShiftService.listSecurityAlerts(shiftId)).catch(() => null)
          : Promise.resolve([])
      const [shiftResult, submissionResult, alertResult] = await Promise.all([
        inClassShiftService.getShift(shiftId),
        inClassShiftService.listSubmissions(shiftId),
        alertsPromise,
      ])
      setShift(shiftResult)
      setSubmissions(submissionResult)
      if (alertResult !== null) {
        setSecurityAlerts(alertResult)
      }
      setLoadError('')
      setSelectedId((current) => {
        if (current && submissionResult.some((item) => item.id === current)) return current
        const firstReady = submissionResult.find(
          (item) => !isInProgress(item.status) && !isAbsent(item.status),
        )
        return firstReady?.id ?? submissionResult[0]?.id ?? null
      })
    } catch (err) {
      if (showLoading) {
        const message = getErrorMessage(err)
        setLoadError(message)
      }
    } finally {
      if (showLoading) setLoading(false)
    }
  }, [shiftId])

  useEffect(() => {
    return scheduleUi(() => {
      void load()
    })
  }, [load])

  useEffect(() => {
    if (!shiftId) return

    let disposed = false
    let reconnectTimer: number | undefined
    let reconnectAttempt = 0
    const hubUrl = import.meta.env.VITE_IN_CLASS_SIGNALR_HUB_URL || '/hubs/in-class-shift'
    const connection = createInClassShiftHubConnection(
      hubUrl,
      () => ensureFreshAccessToken(90),
    )
    const refresh = () => {
      if (!disposed) void load(false)
    }

    const scheduleReconnect = () => {
      if (disposed || reconnectTimer !== undefined) return
      const delayMs = Math.min(30_000, 2_000 * 2 ** Math.min(reconnectAttempt, 4))
      reconnectAttempt += 1
      reconnectTimer = window.setTimeout(() => {
        reconnectTimer = undefined
        void startHub()
      }, delayMs)
    }

    const startHub = async () => {
      if (disposed || connection.state !== HubConnectionState.Disconnected) return
      try {
        const token = await ensureFreshAccessToken(90)
        if (disposed || !token) {
          scheduleReconnect()
          return
        }
        await connection.start()
        if (disposed) return
        reconnectAttempt = 0
        await connection.invoke('JoinShift', shiftId)
      } catch {
        scheduleReconnect()
      }
    }

    const handleSecurityAlert = (rawPayload: unknown) => {
      if (disposed) return
      const alert = parseRealtimeSecurityAlert(rawPayload, shiftId)
      if (!alert) return
      setSecurityAlerts((current) => {
        const remaining = current.filter((item) => item.alertId !== alert.alertId)
        return [alert, ...remaining]
      })
      toast.warning(`Cảnh báo an ninh · ${formatAlertStudentLabel(alert)}: ${alert.message}`)
    }

    const handleParticipantHoldChanged = (rawPayload: unknown) => {
      if (disposed) return
      const holdUpdate = parseRealtimeHoldChanged(rawPayload, shiftId)
      if (!holdUpdate) return
      setSubmissions((current) =>
        current.map((item) =>
          item.studentId === holdUpdate.studentId
            ? {
                ...item,
                isOnHold: holdUpdate.isOnHold,
                holdReason: holdUpdate.isOnHold ? (holdUpdate.reason ?? null) : null,
              }
            : item,
        ),
      )
    }

    connection.on('InClassSubmissionGraded', refresh)
    connection.on('ReceiveGradingResult', refresh)
    connection.on('InClassShiftGradesFinalized', refresh)
    connection.on('InClassShiftClosed', refresh)
    connection.on('InClassSecurityAlert', handleSecurityAlert)
    connection.on('InClassParticipantHoldChanged', handleParticipantHoldChanged)
    connection.onreconnected(() => {
      reconnectAttempt = 0
      if (!disposed) {
        void connection.invoke('JoinShift', shiftId).catch(() => undefined)
        refresh()
      }
    })
    connection.onclose?.(() => {
      scheduleReconnect()
    })

    void startHub()

    const pollTimer = window.setInterval(() => {
      if (!disposed && connection.state !== HubConnectionState.Connected) {
        refresh()
      }
    }, 10_000)

    return () => {
      disposed = true
      if (reconnectTimer !== undefined) window.clearTimeout(reconnectTimer)
      window.clearInterval(pollTimer)
      connection.off('InClassSubmissionGraded', refresh)
      connection.off('ReceiveGradingResult', refresh)
      connection.off('InClassShiftGradesFinalized', refresh)
      connection.off('InClassShiftClosed', refresh)
      connection.off('InClassSecurityAlert', handleSecurityAlert)
      connection.off('InClassParticipantHoldChanged', handleParticipantHoldChanged)
      void connection.stop().catch(() => undefined)
    }
  }, [load, shiftId])

  const selected = useMemo(() => {
    const found = submissions.find((item) => item.id === selectedId) ?? null
    if (!found) return null
    return {
      ...found,
      answers: Array.isArray(found.answers) ? found.answers : [],
    }
  }, [submissions, selectedId])

  const answers = selected?.answers ?? []
  const answerIndex = answers.length === 0 ? 0 : Math.min(answerCursor, answers.length - 1)
  const activeAnswer = answers[answerIndex] ?? null
  const review = activeAnswer
    ? { active: activeAnswer, answers, select: setAnswerCursor }
    : null

  useEffect(() => {
    return scheduleUi(() => {
      setAnswerCursor(0)
      setGradeDialogOpen(false)
    })
  }, [selected?.id])

  const viewingInProgress = selected ? isInProgress(selected.status) : false
  const viewingSuspended = selected?.status === 'SUSPENDED'
  const viewingAbsent = selected ? isAbsent(selected.status) : false

  const submissionByStudentId = useMemo(() => {
    const map = new Map<string, InClassSubmission>()
    for (const item of submissions) {
      map.set(item.studentId, item)
    }
    return map
  }, [submissions])

  const alertCountByStudentId = useMemo(() => {
    const counts = new Map<string, number>()
    for (const alert of securityAlerts) {
      if (!alert.studentId) continue
      counts.set(alert.studentId, (counts.get(alert.studentId) ?? 0) + 1)
    }
    return counts
  }, [securityAlerts])

  const securityAlertStats = useMemo(() => {
    let focusLoss = 0
    let otpBruteForce = 0
    let deviceMismatch = 0
    for (const alert of securityAlerts) {
      if (alert.alertType === 'OTP_BRUTE_FORCE') otpBruteForce += 1
      else if (alert.alertType === 'RESUME_DEVICE_MISMATCH') deviceMismatch += 1
      else focusLoss += 1
    }
    return { focusLoss, otpBruteForce, deviceMismatch }
  }, [securityAlerts])

  const heldStudentsCount = useMemo(
    () => submissions.filter((item) => Boolean(item.isOnHold)).length,
    [submissions],
  )

  const selectedStudentAlerts = useMemo(() => {
    if (!selected) return []
    return securityAlerts.filter((alert) => alert.studentId === selected.studentId)
  }, [securityAlerts, selected])

  const showSecurityPanel = securityAlerts.length > 0 || heldStudentsCount > 0

  const filtered = useMemo(() => {
    const query = search.trim().toLocaleLowerCase('vi-VN')
    return submissions.filter((item) => {
      if (filter !== 'ALL' && submissionBucket(item) !== filter) return false
      if (!query) return true
      return (
        item.studentCode.toLocaleLowerCase('vi-VN').includes(query) ||
        item.studentName.toLocaleLowerCase('vi-VN').includes(query) ||
        (item.studentEmail ?? '').toLocaleLowerCase('vi-VN').includes(query)
      )
    })
  }, [submissions, filter, search])
  const pageCount = Math.max(1, Math.ceil(filtered.length / SECTION_LIST_PAGE_SIZE))
  const currentPage = Math.min(page, pageCount)
  const start = (currentPage - 1) * SECTION_LIST_PAGE_SIZE
  const visibleSubmissions = filtered.slice(start, start + SECTION_LIST_PAGE_SIZE)

  const stats = useMemo(() => {
    const activeParticipants = submissions.filter((item) => !isAbsent(item.status))
    const ready = activeParticipants.filter((item) => !isInProgress(item.status))
    const graded = ready.filter((item) => {
      const bucket = submissionBucket(item)
      if (item.status === 'SUSPENDED') return true
      return (bucket === 'AI' || bucket === 'OVERRIDE') && item.finalScore != null
    })
    const avg =
      graded.length === 0
        ? null
        : graded.reduce((sum, item) => sum + (item.finalScore ?? 0), 0) / graded.length
    const inProgressCount = activeParticipants.length - ready.length
    const absentCount = submissions.length - activeParticipants.length
    return {
      graded: graded.length,
      total: ready.length,
      avg,
      inProgressCount,
      absentCount,
    }
  }, [submissions])

  const canFinalize =
    shift?.status === 'CLOSED' &&
    stats.total > 0 &&
    stats.inProgressCount === 0 &&
    stats.graded === stats.total

  const finalizeBlockedReason = useMemo(() => {
    if (!shift || locked || canFinalize) return ''
    if (shift.status === 'SCHEDULED') {
      return 'Cần kích hoạt và đóng ca trước khi chốt bảng điểm.'
    }
    if (shift.status === 'ACTIVE') {
      return 'Cần đóng ca trước khi chốt bảng điểm.'
    }
    if (stats.inProgressCount > 0) {
      return `Còn ${stats.inProgressCount} SV đang làm bài (hoặc chưa đánh dấu vắng mặt).`
    }
    if (stats.total === 0) {
      return 'Chưa có bài nộp hoàn tất để chốt bảng điểm.'
    }
    if (stats.graded < stats.total) {
      return `Còn ${stats.total - stats.graded} bài chưa có điểm AI (đang chấm hoặc đang chờ xử lý sự cố hàng đợi). Bạn có thể mở từng bài để chấm tay trực tiếp hoặc liên hệ Quản trị viên kiểm tra hàng đợi chấm lại.`
    }
    return ''
  }, [canFinalize, locked, shift, stats.graded, stats.inProgressCount, stats.total])

  const rosterAbsentCandidates = useMemo(() => {
    const registered = new Set(submissions.map((item) => item.studentId))
    return classRoster.filter((student) => !registered.has(student.studentId))
  }, [classRoster, submissions])

  const filterCounts = useMemo(() => {
    const counts: Record<SubmissionFilter, number> = {
      ALL: submissions.length,
      PENDING: 0,
      GRADING: 0,
      AI: 0,
      OVERRIDE: 0,
      ABSENT: 0,
    }
    for (const item of submissions) {
      counts[submissionBucket(item)] += 1
    }
    return counts
  }, [submissions])

  const reviewIndex = filtered.findIndex((item) => item.id === selectedId)
  const hasPrevReview = reviewIndex > 0
  const hasNextReview = reviewIndex >= 0 && reviewIndex < filtered.length - 1

  const openReview = (studentId: string) => {
    setSelectedId(studentId)
    setReviewOpen(true)
  }

  const closeReview = () => {
    if (gradeDialogOpen) return
    setReviewOpen(false)
  }

  const openAdjacentReview = useCallback((direction: -1 | 1) => {
    const next = filtered[reviewIndex + direction]
    if (next) setSelectedId(next.id)
  }, [filtered, reviewIndex])

  useEffect(() => {
    if (!reviewOpen) return

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        if (gradeDialogOpen) {
          if (!busy) setGradeDialogOpen(false)
          return
        }
        setReviewOpen(false)
        return
      }
      const target = event.target
      if (
        event.defaultPrevented ||
        (target instanceof HTMLElement && target.closest('[role="tablist"]')) ||
        target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement ||
        target instanceof HTMLSelectElement
      ) {
        return
      }
      if (gradeDialogOpen) return
      if (event.key === 'ArrowLeft' && hasPrevReview) {
        event.preventDefault()
        openAdjacentReview(-1)
      }
      if (event.key === 'ArrowRight' && hasNextReview) {
        event.preventDefault()
        openAdjacentReview(1)
      }
    }

    const isDesktop =
      typeof window.matchMedia === 'function'
        ? window.matchMedia('(min-width: 1024px)').matches
        : true
    const unlock = isDesktop ? undefined : lockBodyScroll()
    document.addEventListener('keydown', handleKeyDown)
    if (!gradeDialogOpen) closeReviewButtonRef.current?.focus()

    return () => {
      unlock?.()
      document.removeEventListener('keydown', handleKeyDown)
    }
  }, [reviewOpen, gradeDialogOpen, busy, hasPrevReview, hasNextReview, openAdjacentReview])

  const openGradeDialog = (mode: 'answer' | 'exam') => {
    if (!selected || locked || viewingSuspended || viewingInProgress || viewingAbsent) return
    if (mode === 'answer') {
      if (!activeAnswer || activeAnswer.status === 'PENDING' || activeAnswer.answerId.startsWith('pending-')) {
        return
      }
      const score = activeAnswer.lecturerScore ?? activeAnswer.aiScore
      setGradeMode('answer')
      setExamScore(score != null ? String(score) : '')
      setExamComment(activeAnswer.lecturerComment ?? '')
    } else {
      const score = selected.finalScore ?? selected.aiScore
      setGradeMode('exam')
      setExamScore(score != null ? String(score) : '')
      setExamComment(selected.overrideReason ?? '')
    }
    setExamScoreError('')
    setExamCommentError('')
    setGradeDialogOpen(true)
  }

  const closeGradeDialog = () => {
    if (busy) return
    setGradeDialogOpen(false)
    setExamScoreError('')
    setExamCommentError('')
  }

  const saveExamGrade = async () => {
    if (
      !shiftId ||
      !selected ||
      locked || viewingSuspended ||
      busy ||
      gradePendingRef.current ||
      viewingInProgress ||
      viewingAbsent
    ) {
      return
    }
    const score = Number(examScore)
    if (!examScore.trim() || !Number.isFinite(score) || score < 0 || score > 10) {
      setExamScoreError(
        gradeMode === 'answer'
          ? 'Điểm câu hỏi phải trong khoảng 0–10.'
          : 'Điểm cả bài phải trong khoảng 0–10.',
      )
      return
    }
    const comment = examComment.trim()
    if (!comment) {
      setExamCommentError('Vui lòng nhập nhận xét hoặc lý do hậu kiểm trước khi lưu điểm.')
      return
    }

    if (gradeMode === 'answer') {
      if (!activeAnswer || activeAnswer.status === 'PENDING' || activeAnswer.answerId.startsWith('pending-')) {
        setExamScoreError('Câu hỏi này chưa có bài nộp để chấm.')
        return
      }
      setExamScoreError('')
      setExamCommentError('')
      gradePendingRef.current = true
      setBusy(true)
      try {
        const updated = await inClassShiftService.gradeAnswer(
          shiftId,
          selected.id,
          activeAnswer.answerId,
          {
            lecturerScore: score,
            lecturerComment: comment,
          },
        )
        setSubmissions((current) =>
          current.map((item) => (item.id === updated.id ? updated : item)),
        )
        const who = updated.studentCode !== '—' ? updated.studentCode : updated.studentName
        const qLabel = formatAnswerTabLabel(activeAnswer, answerIndex)
        toast.success(`Đã lưu điểm ${qLabel} cho ${who} (${score.toFixed(1)}).`)
        setGradeDialogOpen(false)
      } catch (gradeError) {
        toast.error(userMessage(gradeError, 'Không lưu được điểm câu hỏi. Vui lòng thử lại.'))
      } finally {
        gradePendingRef.current = false
        setBusy(false)
      }
      return
    }

    const answerIds = answers
      .filter((answer) => answer.status !== 'PENDING' && !answer.answerId.startsWith('pending-'))
      .map((answer) => answer.answerId)
    if (answerIds.length === 0) {
      setExamScoreError('Chưa có bài nộp để chấm.')
      return
    }
    setExamScoreError('')
    setExamCommentError('')
    gradePendingRef.current = true
    setBusy(true)
    try {
      const updated = await inClassShiftService.gradeExam(shiftId, selected.id, answerIds, {
        lecturerScore: score,
        lecturerComment: comment,
      })
      setSubmissions((current) =>
        current.map((item) => (item.id === updated.id ? updated : item)),
      )
      const who = updated.studentCode !== '—' ? updated.studentCode : updated.studentName
      toast.success(`Đã lưu điểm cả bài cho ${who} (${score.toFixed(1)}).`)
      setGradeDialogOpen(false)
    } catch (gradeError) {
      toast.error(userMessage(gradeError, 'Không lưu được điểm. Vui lòng thử lại.'))
    } finally {
      gradePendingRef.current = false
      setBusy(false)
    }
  }

  const activateShift = async () => {
    if (!shiftId || !shift || shift.status !== 'SCHEDULED' || busy || shiftActionPendingRef.current) {
      return
    }
    shiftActionPendingRef.current = true
    setBusy(true)
    try {
      await inClassShiftService.activateShift(shiftId)
      toast.success(`Đã kích hoạt ca “${shift.title}”. Có thể chiếu mã vào phòng cho sinh viên.`)
      await load(false)
    } catch (activateError) {
      toast.error(userMessage(activateError, 'Không kích hoạt được ca thi. Vui lòng thử lại.'))
    } finally {
      shiftActionPendingRef.current = false
      setBusy(false)
    }
  }

  const closeShift = async () => {
    if (!shiftId || !shift || locked || busy || shiftActionPendingRef.current) return
    shiftActionPendingRef.current = true
    setBusy(true)
    try {
      await inClassShiftService.closeShift(shiftId)
      setConfirmCloseShift(false)
      setProjectorOpen(false)
      toast.success(`Đã đóng ca “${shift.title}”. Bạn có thể hoàn tất hậu kiểm và chốt bảng điểm.`)
      await load(false)
    } catch (closeError) {
      toast.error(userMessage(closeError, 'Không đóng được ca thi. Vui lòng thử lại.'))
    } finally {
      shiftActionPendingRef.current = false
      setBusy(false)
    }
  }

  const exportExcel = async () => {
    if (!shiftId || exporting || exportPendingRef.current) return
    exportPendingRef.current = true
    setExporting(true)
    try {
      const file = await inClassShiftService.exportShiftGrades(shiftId)
      const url = URL.createObjectURL(file.blob)
      const anchor = document.createElement('a')
      anchor.href = url
      anchor.download = file.fileName
      anchor.click()
      window.setTimeout(() => URL.revokeObjectURL(url), 1000)
      toast.success(`Đã tải bảng điểm Excel (${file.fileName}).`)
    } catch (exportError) {
      toast.error(userMessage(exportError, 'Không xuất được bảng điểm Excel. Vui lòng thử lại.'))
    } finally {
      exportPendingRef.current = false
      setExporting(false)
    }
  }

  const openAbsentPicker = async () => {
    if (!effectiveClassId || !shiftId || !canMutateAttendance) return
    setAbsentPickerOpen(true)
    setRosterLoading(true)
    setRosterError('')
    try {
      const [detail, current] = await Promise.all([
        classService.getClassDetail(effectiveClassId),
        inClassShiftService.listSubmissions(shiftId),
      ])
      setSubmissions(current)
      setClassRoster(detail.students)
    } catch (err) {
      setClassRoster([])
      setRosterError(userMessage(err, 'Không tải được danh sách sinh viên trong lớp.'))
    } finally {
      setRosterLoading(false)
    }
  }

  const canHold = (student: InClassSubmission) =>
    shift?.status === 'ACTIVE' && isInProgress(student.status) && !student.isOnHold && !locked
  const violationTarget = violationId ? submissionByStudentId.get(violationId) : undefined
  const violationBusy = busy || holdActionStudentId !== null
  const suspending = violationAction === 'suspend'

  const confirmSuspension = async () => {
    const reason = violationReason.trim()
    if (!shiftId || !violationTarget || !reason || !canMutateAttendance || violationBusy || absentPendingRef.current || holdPendingRef.current) return
    absentPendingRef.current = true
    setBusy(true)
    try {
      await inClassShiftService.suspendParticipant(shiftId, violationTarget.studentId, reason)
      toast.success('Đã đình chỉ sinh viên và ghi nhận 0 điểm.')
      setViolationId(null)
      await load(false)
    } catch (error) {
      toast.error(userMessage(error, 'Không thể đình chỉ sinh viên.'))
    } finally {
      absentPendingRef.current = false
      setBusy(false)
    }
  }

  const confirmMarkAbsent = async () => {
    if (!shiftId || !absentTarget || busy || absentPendingRef.current) return
    absentPendingRef.current = true
    setBusy(true)
    try {
      await inClassShiftService.markParticipantAbsent(shiftId, absentTarget.studentId)
      toast.success(`Đã đánh dấu vắng mặt cho ${absentTarget.studentName}.`)
      setAbsentTarget(null)
      await load(false)
    } catch (absentError) {
      toast.error(userMessage(absentError, 'Không đánh dấu vắng mặt được. Vui lòng thử lại.'))
    } finally {
      absentPendingRef.current = false
      setBusy(false)
    }
  }

  const violationButton = (student: InClassSubmission) => (
    <button
      type="button"
      disabled={violationBusy}
      onClick={(event) => {
        event.stopPropagation()
        setViolationId(student.studentId)
        setViolationAction(canHold(student) ? 'hold' : 'suspend')
        setViolationReason('')
      }}
      className="inline-flex min-h-9 shrink-0 items-center justify-center gap-1.5 rounded-xl border border-[#f0c5c9] bg-[#fff5f6] px-3 text-xs font-bold text-[#a43c47] transition enabled:hover:bg-[#ffe9ed] disabled:opacity-50"
    >
      <UserX className="size-3.5" aria-hidden="true" />
      {student.isOnHold ? 'Đình chỉ' : 'Xử lý vi phạm'}
    </button>
  )

  const applyParticipantHoldMutation = async (
    target: { studentId: string; studentName: string; studentCode: string },
    nextIsOnHold: boolean,
    reason?: string,
  ) => {
    if (!shiftId || locked || holdPendingRef.current) return
    if (typeof inClassShiftService.setParticipantHold !== 'function') return
    holdPendingRef.current = true
    setHoldActionStudentId(target.studentId)
    try {
      const updated = await inClassShiftService.setParticipantHold(shiftId, target.studentId, {
        isOnHold: nextIsOnHold,
        reason,
      })
      setSubmissions((current) =>
        current.map((item) =>
          item.studentId === target.studentId
            ? {
                ...item,
                isOnHold: updated.isOnHold,
                holdReason: updated.isOnHold ? (updated.reason ?? null) : null,
              }
            : item,
        ),
      )
      const who =
        target.studentCode && target.studentCode !== '—'
          ? `${target.studentName} (${target.studentCode})`
          : target.studentName
      if (updated.isOnHold) {
        toast.success(`Đã tạm khóa bài làm của ${who}.`)
        setViolationId(null)
      } else {
        toast.success(`Đã mở khóa bài làm cho ${who}.`)
      }
    } catch (holdError) {
      toast.error(
        userMessage(
          holdError,
          nextIsOnHold
            ? 'Không tạm khóa được bài làm. Vui lòng thử lại.'
            : 'Không mở khóa được bài làm. Vui lòng thử lại.',
        ),
      )
    } finally {
      holdPendingRef.current = false
      setHoldActionStudentId(null)
    }
  }

  const finalize = async () => {
    if (!shiftId || locked || busy || finalizePendingRef.current) return
    finalizePendingRef.current = true
    setBusy(true)
    try {
      const result = await inClassShiftService.finalizeGrades(shiftId)
      setShift((current) =>
        current
          ? { ...current, status: 'FINALIZED', isLocked: true, finalizedAt: result.finalizedAt }
          : current,
      )
      setSubmissions((current) =>
        current.map((item) =>
          isAbsent(item.status) || item.status === 'SUSPENDED'
            ? item
            : {
                ...item,
                overridden: item.overridden || item.status === 'AUDITED',
                status: 'FINALIZED',
                finalScore: item.finalScore ?? item.aiScore,
              },
        ),
      )
      setConfirmFinalize(false)
      toast.success(userMessage(result.message, 'Đã chốt điểm ca thi.'))
    } catch (finalizeError) {
      toast.error(userMessage(finalizeError, 'Không chốt được điểm. Vui lòng thử lại.'))
    } finally {
      finalizePendingRef.current = false
      setBusy(false)
    }
  }


  const title = shift?.title ?? 'Đang tải thông tin ca...'
  const separator = shift?.courseCode ? `${shift.courseCode} - ` : ''
  const courseName = shift?.courseName?.trim() ||
    (separator && title.includes(separator) ? title.slice(title.indexOf(separator) + separator.length).trim() : '')
  const shortTitle = courseName && title.endsWith(courseName)
    ? title.slice(0, -courseName.length).replace(/\s*[-–—·:]?\s*$/, '')
    : ''

  return (
    <DialogScope name={shift?.title}>
      <div lang="vi" className={cn(ds.page, 'pb-28')}>
      <div className="space-y-3">
        <BackLink
          to={classId ? `/lecturer/classes/${classId}?tab=shifts` : shift?.classId ? `/lecturer/classes/${shift.classId}?tab=shifts` : '/lecturer/classes'}>Về lớp</BackLink>

        <section className={cn(ds.section, 'overflow-hidden')} aria-labelledby="shift-results-title">
        <div className={cn(ds.sectionHeader, 'grid gap-x-4 gap-y-3 xl:grid-cols-[minmax(0,1fr)_auto] xl:items-start')}>
          <div className={ds.sectionHeading}>
            <div className="flex items-start gap-2.5">
              <span className={cn(ds.sectionIconWrap, 'shrink-0')}><ClipboardList className={ds.sectionIcon} aria-hidden="true" /></span>
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <h1 id="shift-results-title" className={cn(ds.sectionTitle, 'min-w-0 wrap-anywhere')}>{shortTitle || title}</h1>
                  {shift && (
                    <span className={cn(shift.status === 'ACTIVE' && !locked ? ds.successChip : ds.infoChip, 'shrink-0')}>{shiftStatusLabel(shift.status)}</span>
                  )}
                </div>
                {shortTitle && <p className={cn(ds.sectionHint, 'wrap-anywhere')}>{courseName}</p>}
              </div>
            </div>
          </div>
            {shift && (
              <ul className="flex flex-wrap items-center gap-x-5 gap-y-1.5 text-sm text-[#1E3A5F] tabular-nums xl:col-span-2">
                {(shift.className || (shift.courseCode && !shift.title.includes(shift.courseCode))) && (
                  <li className="inline-flex items-start gap-1.5">
                    <GraduationCap className="mt-0.5 size-4 shrink-0 text-[#1C4D8D]" aria-hidden="true" />
                    <span className="font-semibold">{[shift.className, shift.courseCode && !shift.title.includes(shift.courseCode) ? shift.courseCode : null].filter(Boolean).join(' · ')}</span>
                  </li>
                )}
                <li className="inline-flex items-start gap-1.5">
                  <CalendarClock className="mt-0.5 size-4 shrink-0 text-[#1C4D8D]" aria-hidden="true" />
                  <span>{shiftWindow(shift)}</span>
                </li>
                {shift.examDurationMinutes != null && (
                  <li className="inline-flex items-start gap-1.5">
                    <Timer className="mt-0.5 size-4 shrink-0 text-[#1C4D8D]" aria-hidden="true" />
                    <span>Làm bài <strong className="font-semibold">{formatExamDuration(shift.examDurationMinutes)}</strong></span>
                  </li>
                )}
                <li className="inline-flex items-start gap-1.5">
                  <UsersRound className="mt-0.5 size-4 shrink-0 text-[#1C4D8D]" aria-hidden="true" />
                  <span><strong className="font-semibold">{shift.joinedCount}</strong> vào ca · <strong className="font-semibold">{shift.submittedCount}</strong> đã nộp</span>
                </li>
                {locked && shift.finalizedAt && (
                  <li className="inline-flex items-start gap-1.5">
                    <Lock className="mt-0.5 size-4 shrink-0 text-[#1C4D8D]" aria-hidden="true" />
                    <span>Chốt lúc {formatStamp(shift.finalizedAt)}</span>
                  </li>
                )}
              </ul>
            )}
            {shift?.description ? (
              <p className={cn(ds.sectionHint, 'line-clamp-1 xl:col-span-2')}>{shift.description}</p>
            ) : null}
          <div className="flex flex-wrap items-center gap-2 xl:col-start-2 xl:row-start-1 xl:justify-end [&>button]:px-3">
                    {shift?.status === 'SCHEDULED' && !locked && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void activateShift()}
                        className={ds.primaryButton}
                      >
                        <CheckCircle2 className="size-3.5" />
                        Kích hoạt ca
                      </button>
                    )}
                    {shift?.status === 'ACTIVE' && !locked && (
                        <button
                          type="button"
                          onClick={() => setProjectorOpen(true)}
                          className={ds.primaryButton}
                        >
                          <Presentation className="size-3.5" />
                          Chiếu mã
                        </button>
                    )}
                    {canMutateAttendance && effectiveClassId && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void openAbsentPicker()}
                        className={ds.dangerOutlineButton}
                      >
                        <UserX className="size-3.5" />
                        Đánh vắng
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={exporting || loading}
                      onClick={() => void exportExcel()}
                      className={ds.outlineButton}
                    >
                      {exporting ? (
                        <LoaderCircle className="size-3.5 animate-spin motion-reduce:animate-none" />
                      ) : (
                        <Download className="size-3.5" />
                      )}
                      {exporting ? 'Đang xuất Excel...' : 'Xuất Excel'}
                    </button>
          </div>
        </div>
        <div className={cn(ds.listFilters, '@container')}>
          <div className="flex flex-col gap-x-3 @min-[68rem]:flex-row @min-[68rem]:items-end">
          <StatusTabs
            label="Lọc trạng thái bài làm"
            className="order-last w-full flex-nowrap overflow-x-auto @min-[68rem]:order-none @min-[68rem]:w-auto @min-[68rem]:flex-1 [&>button]:shrink-0 [&>button]:px-2.5"
            value={filter}
            options={SUBMISSION_TABS.map((tab) => ({ ...tab, count: filterCounts[tab.value] }))}
            onChange={(status) => {
              setFilter(status)
              setPage(1)
            }}
          />
          <div className="relative mb-2 ml-auto w-full shrink-0 sm:w-52">
            <SearchField
              value={searchInput.draft}
              onChange={(event) => searchInput.change(event.target.value)}
              onKeyDown={searchInput.onKeyDown}
              placeholder="MSSV hoặc họ tên..."
              aria-label="Tìm sinh viên"
              className="h-10 w-full rounded-full border border-[#4988C4] bg-white pr-3 pl-9 text-sm font-semibold outline-none focus:ring-2 focus:ring-[#4988C4]/30"
            />
          </div>
          </div>
        </div>
        {showSecurityPanel && (
          <div className="border-t border-[#CBD8E6] bg-[#F8FBFD] px-4 py-3 sm:px-5">
            <div className="overflow-hidden rounded-2xl border border-[#E5C99B] bg-white shadow-[0_2px_10px_rgba(15,40,84,0.06)]">
              <button
                type="button"
                aria-expanded={alertsExpanded}
                onClick={() => setAlertsExpanded((current) => !current)}
                className="flex w-full flex-wrap items-center justify-between gap-2.5 bg-[linear-gradient(180deg,#FFF8EB_0%,#FFFDF8_100%)] px-4 py-3 text-left transition hover:bg-[#FFF5E0]"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <span className="flex size-8 shrink-0 items-center justify-center rounded-xl border border-[#E5C99B] bg-[#FFF0D4] text-[#9A5B13]">
                    <ShieldAlert className="size-4" aria-hidden="true" />
                  </span>
                  <div>
                    <p className="text-sm font-bold text-[#0F2854]">
                      Giám sát an ninh ca kiểm tra
                    </p>
                    <p className="text-xs text-[#5B6B84]">
                      Cảnh báo chỉ ghi nhận để Giảng viên theo dõi tại lớp, không tự động khóa bài sinh viên.
                    </p>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  {securityAlertStats.focusLoss > 0 && (
                    <span className="inline-flex items-center rounded-full border border-[#F1CE87] bg-[#FFF5DE] px-2.5 py-0.5 text-xs font-bold text-[#885008]">
                      Rời màn hình: {securityAlertStats.focusLoss}
                    </span>
                  )}
                  {securityAlertStats.otpBruteForce > 0 && (
                    <span className="inline-flex items-center rounded-full border border-[#f3c2c8] bg-[#fdecec] px-2.5 py-0.5 text-xs font-bold text-[#b8344b]">
                      Nhập sai mã vào phòng ≥ 5 lần: {securityAlertStats.otpBruteForce}
                    </span>
                  )}
                  {securityAlertStats.deviceMismatch > 0 && (
                    <span className="inline-flex items-center rounded-full border border-[#f3c2c8] bg-[#fdecec] px-2.5 py-0.5 text-xs font-bold text-[#b8344b]">
                      Vào lại từ thiết bị khác: {securityAlertStats.deviceMismatch}
                    </span>
                  )}
                  {heldStudentsCount > 0 && (
                    <span className="inline-flex items-center gap-1 rounded-full border border-[#E2A86F] bg-[#FFF0DE] px-2.5 py-0.5 text-xs font-bold text-[#8A4409]">
                      <Lock className="size-3" aria-hidden="true" />
                      Đang tạm khóa: {heldStudentsCount}
                    </span>
                  )}
                  <span className="ml-1 inline-flex items-center gap-1 text-xs font-bold text-[#1C4D8D]">
                    {alertsExpanded ? 'Thu gọn' : 'Mở rộng'}
                    {alertsExpanded ? (
                      <ChevronUp className="size-4" aria-hidden="true" />
                    ) : (
                      <ChevronDown className="size-4" aria-hidden="true" />
                    )}
                  </span>
                </div>
              </button>
              {alertsExpanded && (
                <div className="divide-y divide-[#E6EEF6] border-t border-[#EED9B7]">
                  {securityAlerts.length === 0 ? (
                    <p className="px-4 py-3 text-xs font-medium text-[#5B6B84]">
                      Hiện có {heldStudentsCount} sinh viên đang được tạm khóa thủ công. Bạn có thể mở khóa trực tiếp trên dòng sinh viên bên dưới.
                    </p>
                  ) : (
                    <ul className="max-h-60 divide-y divide-[#E6EEF6] overflow-y-auto">
                      {securityAlerts.map((alert) => {
                        const participant = alert.studentId
                          ? submissionByStudentId.get(alert.studentId)
                          : undefined
                        const canHoldFromAlert = Boolean(
                          participant &&
                            !participant.isOnHold &&
                            isInProgress(participant.status) &&
                            !locked &&
                            shift?.status === 'ACTIVE',
                        )
                        const canReleaseFromAlert = Boolean(
                          participant && participant.isOnHold && !locked,
                        )
                        const isMutatingThisStudent =
                          Boolean(participant) && holdActionStudentId === participant?.studentId
                        const timeLabel =
                          formatClock(alert.occurredAtUtc) || formatStamp(alert.occurredAtUtc)
                        return (
                          <li
                            key={alert.alertId}
                            className="flex flex-wrap items-center justify-between gap-2.5 px-4 py-2.5 text-xs"
                          >
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-2">
                                <span
                                  className={cn(
                                    'inline-flex rounded-full border px-2 py-0.5 text-[11px] font-bold',
                                    alert.severity === 'high'
                                      ? 'border-[#f3c2c8] bg-[#fdecec] text-[#b8344b]'
                                      : 'border-[#F1CE87] bg-[#FFF5DE] text-[#885008]',
                                  )}
                                >
                                  {securityAlertTypeLabel(alert.alertType)}
                                </span>
                                <span className="font-bold text-[#0F2854]">
                                  {formatAlertStudentLabel(alert)}
                                </span>
                                {timeLabel && (
                                  <span className="font-mono text-[11px] text-[#5B6B84]">
                                    {timeLabel}
                                  </span>
                                )}
                              </div>
                              <p className="mt-1 text-xs leading-relaxed text-[#24364F]">
                                {alert.message}
                              </p>
                            </div>
                            {participant && (canHoldFromAlert || canReleaseFromAlert) && (
                              <div className="flex flex-wrap items-center gap-2">
                                {canReleaseFromAlert && (
                                  <button
                                    type="button"
                                    disabled={busy || isMutatingThisStudent}
                                    onClick={() =>
                                      void applyParticipantHoldMutation(
                                        {
                                          studentId: participant.studentId,
                                          studentName: participant.studentName,
                                          studentCode: participant.studentCode,
                                        },
                                        false,
                                      )
                                    }
                                    className="inline-flex min-h-8 items-center gap-1.5 rounded-xl border border-[#4988C4] bg-white px-3 text-xs font-bold text-[#1C4D8D] transition enabled:hover:border-[#1C4D8D] enabled:hover:bg-[#E7F3FB] disabled:opacity-50"
                                  >
                                    <LockOpen className="size-3.5" aria-hidden="true" />
                                    {isMutatingThisStudent ? 'Đang mở...' : 'Mở khóa'}
                                  </button>
                                )}
                                {violationButton(participant)}
                              </div>
                            )}
                          </li>
                        )
                      })}
                    </ul>
                  )}
                </div>
              )}
            </div>
          </div>
        )}
        {!loading && loadError && <SectionListError title="Không tải được kết quả kiểm tra" onRetry={() => void load()} />}
        {loading ? (
          <SectionListLoading label="Đang tải bài nộp..." />
        ) : loadError && filtered.length === 0 ? null : filtered.length === 0 ? (
          <div className={ds.listState}>
            <EmptyState
              icon={CircleDashed}
              title="Chưa có bài làm phù hợp"
              description="Thay đổi bộ lọc hoặc từ khóa tìm sinh viên."
            />
          </div>
        ) : (
          <div className={ds.rowList}>
            {visibleSubmissions.map((item) => {
              const viewing = reviewOpen && item.id === selectedId
              const inProgress = isInProgress(item.status)
              const absent = isAbsent(item.status)
              const bucket = submissionBucket(item)
              const grading = bucket === 'GRADING'
              const aiLabel =
                inProgress || absent || grading || item.aiScore == null ? '—' : item.aiScore.toFixed(1)
              const finalLabel =
                inProgress || absent || grading || item.finalScore == null ? '—' : item.finalScore.toFixed(1)
              const badge = submissionStatusBadge(item, shift?.status === 'CLOSED')
              const eligibleSuspension = canMutateAttendance && !absent && item.status !== 'SUSPENDED' && item.status !== 'FINALIZED'
              const studentAlertCount = alertCountByStudentId.get(item.studentId) ?? 0
              const canUnholdRow = Boolean(item.isOnHold) && item.status !== 'SUSPENDED' && !locked
              const isHoldingRow = holdActionStudentId === item.studentId
              return (
                <article
                  key={item.id}
                  role="button"
                  tabIndex={0}
                  aria-selected={viewing}
                  onClick={() => openReview(item.id)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' || event.key === ' ') {
                      event.preventDefault()
                      openReview(item.id)
                    }
                  }}
                  className={cn(
                    ds.dividedListRow,
                    'relative grid cursor-pointer gap-3 transition xl:grid-cols-[minmax(0,1fr)_7rem_minmax(8rem,1fr)_6rem_6rem_auto] xl:items-center xl:gap-6',
                    viewing
                      ? 'bg-[#D7F1F8] shadow-[inset_4px_0_0_0_#1C4D8D] ring-1 ring-inset ring-[#4988C4]/55'
                      : ds.listRowHover,
                  )}
                >
                  {viewing && (
                    <span className="pointer-events-none absolute top-3 right-3 rounded-full border border-[#0F2854] bg-[#1C4D8D] px-2 py-0.5 text-[10px] font-bold tracking-wide text-white uppercase">
                      Đang xem
                    </span>
                  )}
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="line-clamp-2 text-base leading-snug font-bold text-[#0F2854]">
                        {item.studentName}
                      </h3>
                      <span
                        className={cn(
                          'inline-flex rounded-full border px-2 py-0.5 text-[11px] font-bold',
                          badge.className,
                        )}
                      >
                        {badge.label}
                      </span>
                      {item.isOnHold && (
                        <span className="inline-flex items-center gap-1 rounded-full border border-[#E2A86F] bg-[#FFF0DE] px-2 py-0.5 text-[11px] font-bold text-[#8A4409]">
                          <Lock className="size-3" aria-hidden="true" />
                          Đang tạm khóa
                        </span>
                      )}
                      {studentAlertCount > 0 && (
                        <span className="inline-flex items-center gap-1 rounded-full border border-[#F1CE87] bg-[#FFF5DE] px-2 py-0.5 text-[11px] font-bold text-[#885008]">
                          <ShieldAlert className="size-3" aria-hidden="true" />
                          {studentAlertCount} cảnh báo an ninh
                        </span>
                      )}
                    </div>
                    <p className="mt-1 wrap-anywhere text-sm text-[#526D89]">
                      {item.status === 'SUSPENDED' ? 'Đình chỉ · ' + (item.suspensionReason || '0 điểm') : absent
                        ? 'Vắng mặt · Không dự thi'
                        : item.isOnHold
                          ? item.holdReason
                            ? `Đang tạm khóa · ${item.holdReason}`
                            : 'Đang tạm khóa bài làm'
                          : inProgress
                            ? 'Đang làm bài'
                            : item.submittedAt
                              ? `Nộp ${formatStamp(item.submittedAt)}`
                              : 'Chưa có giờ nộp'}
                    </p>
                  </div>

                  <div className="flex items-center gap-2 lg:block">
                    <span className="text-sm font-semibold text-[#8995a6] lg:block">MSSV</span>
                    <p className="mt-0.5 font-mono text-sm font-bold text-[#1C4D8D]">
                      {item.studentCode !== '—' ? item.studentCode : 'Chưa có'}
                    </p>
                  </div>

                  <div className="flex min-w-0 items-center gap-2 lg:block">
                    <span className="text-sm font-semibold text-[#8995a6] lg:block">Email</span>
                    <p className="mt-0.5 truncate text-sm font-semibold text-[#1C4D8D]">
                      {item.studentEmail || '—'}
                    </p>
                  </div>

                  <div className="flex items-center gap-2 lg:block">
                    <span className="text-sm font-semibold text-[#8995a6] lg:block">AI cả bài</span>
                    <span className="mt-0.5 inline-flex rounded-lg bg-[#4988C4]/16 px-2.5 py-1 text-sm font-bold text-[#1C4D8D]">
                      {aiLabel}
                    </span>
                  </div>

                  <div className="flex items-center gap-2 lg:block">
                    <span className="text-sm font-semibold text-[#8995a6] lg:block">Điểm cuối</span>
                    <span className="mt-0.5 text-base font-black text-[#0F2854]">{finalLabel}</span>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {canUnholdRow && (
                      <button
                        type="button"
                        disabled={busy || isHoldingRow}
                        onClick={(event) => {
                          event.stopPropagation()
                          void applyParticipantHoldMutation(
                            {
                              studentId: item.studentId,
                              studentName: item.studentName,
                              studentCode: item.studentCode,
                            },
                            false,
                          )
                        }}
                        className="inline-flex min-h-10 items-center justify-center gap-1.5 rounded-xl border border-[#4988C4] bg-white px-3 text-xs font-bold text-[#1C4D8D] transition enabled:hover:border-[#1C4D8D] enabled:hover:bg-[#E7F3FB] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1C4D8D] disabled:opacity-50"
                      >
                        <LockOpen className="size-3.5" aria-hidden="true" />
                        {isHoldingRow ? 'Đang mở...' : 'Mở khóa bài'}
                      </button>
                    )}
                    {eligibleSuspension && violationButton(item)}
                    <ViewSubmissionButton viewing={viewing} onOpen={() => openReview(item.id)} />
                  </div>
                </article>
              )
            })}
          </div>
        )}
        {!loading && filtered.length > 0 && pageCount > 1 && (
          <RowListPagination label="Phân trang bài làm" page={currentPage} pageCount={pageCount} onPageChange={setPage} />
        )}
      </section>
      </div>

      {reviewOpen && selected && (
            <>
              <button
                type="button"
                className={cn(overlay.scrimDrawer, overlay.z.drawer)}
                onClick={closeReview}
                aria-label="Đóng bài làm"
              />
              <aside
                className={cn(overlay.drawer, overlay.z.modal, 'max-w-2xl bg-[#F4FBFD]')}
                aria-label="Bài làm sinh viên"
                role="dialog"
                aria-modal="true"
              >
                <div className={cn(overlay.header, 'bg-white !px-4 !py-3')}>
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className={overlay.eyebrow}>
                        Xem bài
                        {reviewIndex >= 0 ? ` · ${reviewIndex + 1}/${filtered.length}` : ''}
                      </p>
                      <h2 className={cn(overlay.title, 'truncate')}>
                        {selected.studentCode !== '—'
                          ? `${selected.studentCode} - ${selected.studentName}`
                          : selected.studentName}
                      </h2>
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5">
                      <button
                        type="button"
                        disabled={!hasPrevReview}
                        onClick={() => openAdjacentReview(-1)}
                        className={drawerButtons.icon}
                        aria-label="Sinh viên trước"
                        title="Sinh viên trước (←)"
                      >
                        <ArrowLeft className="size-4" />
                      </button>
                      <button
                        type="button"
                        disabled={!hasNextReview}
                        onClick={() => openAdjacentReview(1)}
                        className={drawerButtons.icon}
                        aria-label="Sinh viên tiếp"
                        title="Sinh viên tiếp (→)"
                      >
                        <ArrowRight className="size-4" />
                      </button>
                      <button
                        ref={closeReviewButtonRef}
                        type="button"
                        onClick={closeReview}
                        className={drawerButtons.icon}
                        aria-label="Đóng bảng chi tiết"
                      >
                        <X className="size-4" />
                      </button>
                    </div>
                  </div>
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {selected.studentEmail ? (
                        <span className="max-w-full truncate rounded-full border border-[#9EB7D2] bg-[#D7F1F8] px-2 py-0.5 text-[11px] font-semibold text-[#1C4D8D]">
                        {selected.studentEmail}
                      </span>
                    ) : null}
                    <span className="rounded-full border border-[#CBD8E6] bg-[#eef3f8] px-2 py-0.5 text-[11px] font-semibold text-[#5b6b84]">
                      {viewingSuspended ? 'Đình chỉ · ' + (selected.suspensionReason || '0 điểm') : viewingAbsent
                        ? 'Vắng mặt'
                        : viewingInProgress
                          ? 'Đang làm bài'
                          : selected.submittedAt
                            ? `Nộp ${formatStamp(selected.submittedAt)}`
                            : 'Chưa có giờ nộp'}
                    </span>
                    {selected.isOnHold && (
                      <span className="inline-flex items-center gap-1 rounded-full border border-[#E2A86F] bg-[#FFF0DE] px-2 py-0.5 text-[11px] font-bold text-[#8A4409]">
                        <Lock className="size-3" aria-hidden="true" />
                        Đang tạm khóa
                      </span>
                    )}
                    {selectedStudentAlerts.length > 0 && (
                      <span className="inline-flex items-center gap-1 rounded-full border border-[#F1CE87] bg-[#FFF5DE] px-2 py-0.5 text-[11px] font-bold text-[#885008]">
                        <ShieldAlert className="size-3" aria-hidden="true" />
                        {selectedStudentAlerts.length} cảnh báo an ninh
                      </span>
                    )}
                  </div>
                  {(selected.isOnHold ||
                    (!selected.isOnHold &&
                      viewingInProgress &&
                      !locked &&
                      shift?.status === 'ACTIVE')) && (
                    <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#E5C99B] bg-[#FFF8EC] px-3 py-2">
                      <p className="text-xs font-medium text-[#754815]">
                        {selected.isOnHold
                          ? selected.holdReason
                            ? `Đang tạm khóa: ${selected.holdReason}`
                            : 'Bài làm của sinh viên đang ở trạng thái tạm khóa.'
                          : 'Có thể tạm khóa để xác minh hoặc đình chỉ nếu đã xác nhận vi phạm.'}
                      </p>
                      {!locked && (
                        <div className="flex flex-wrap gap-2">
                          {selected.isOnHold && (
                            <button
                              type="button"
                              disabled={busy || holdActionStudentId === selected.studentId}
                              onClick={() =>
                                void applyParticipantHoldMutation(
                                  {
                                    studentId: selected.studentId,
                                    studentName: selected.studentName,
                                    studentCode: selected.studentCode,
                                  },
                                  false,
                                )
                              }
                              className="inline-flex min-h-8 shrink-0 items-center gap-1.5 rounded-lg border border-[#4988C4] bg-white px-2.5 text-xs font-bold text-[#1C4D8D] transition enabled:hover:border-[#1C4D8D] enabled:hover:bg-[#E7F3FB] disabled:opacity-50"
                            >
                              <LockOpen className="size-3.5" aria-hidden="true" />
                              {holdActionStudentId === selected.studentId ? 'Đang mở...' : 'Mở khóa bài'}
                            </button>
                          )}
                          {violationButton(selected)}
                        </div>
                      )}
                    </div>
                  )}
                  {!viewingInProgress && !viewingAbsent && (
                    <div className="mt-2 grid grid-cols-2 gap-2">
                      <div className="rounded-xl bg-[#D7F1F8] px-3 py-2 transition hover:bg-[#BDE8F5]">
                        <p className="text-[11px] font-bold text-[#1E3A5F] uppercase">Điểm AI cả bài</p>
                        <p className="mt-0.5 font-mono text-xl font-black text-[#1C4D8D]">
                          {submissionBucket(selected) !== 'GRADING' && selected.aiScore != null
                            ? selected.aiScore.toFixed(1)
                            : '—'}
                        </p>
                      </div>
                      <div className="rounded-xl bg-[#D7F1F8] px-3 py-2 transition hover:bg-[#BDE8F5]">
                        <p className="text-[11px] font-bold text-[#1E3A5F] uppercase">Điểm cuối cả bài</p>
                        <p className="mt-0.5 font-mono text-xl font-black text-[#0F2854]">
                          {submissionBucket(selected) !== 'GRADING' && selected.finalScore != null
                            ? selected.finalScore.toFixed(1)
                            : '—'}
                        </p>
                      </div>
                    </div>
                  )}
                  {selected.overrideReason?.trim() ? (
                    <p className="mt-3 rounded-xl border border-[#ecd9ab] bg-[#fff9ec] px-3 py-2.5 text-sm leading-relaxed text-[#755826]">
                      <span className="font-bold text-[#8a5e17]">Nhận xét giảng viên. </span>
                      {selected.overrideReason}
                    </p>
                  ) : null}
                </div>

                {!viewingInProgress && !viewingAbsent && review && <InClassReviewTabs {...review} />}

                <div key={review?.active.questionId} className="min-h-0 flex-1 overflow-y-auto overscroll-contain bg-white">
                  <div className="space-y-4 px-5 pt-5 pb-6">
                    {selectedStudentAlerts.length > 0 && (
                      <section className="rounded-2xl border border-[#E5C99B] bg-[#FFFDF8] p-3.5">
                        <p className="text-xs font-bold text-[#885008]">
                          Nhật ký cảnh báo an ninh ({selectedStudentAlerts.length})
                        </p>
                        <ul className="mt-2 space-y-1.5 text-xs text-[#24364F]">
                          {selectedStudentAlerts.map((alert) => (
                            <li
                              key={alert.alertId}
                              className="rounded-xl border border-[#F1E0BE] bg-white px-3 py-2"
                            >
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <span className="font-bold text-[#885008]">
                                  {securityAlertTypeLabel(alert.alertType)}
                                </span>
                                <span className="font-mono text-[11px] text-[#5B6B84]">
                                  {formatClock(alert.occurredAtUtc) || formatStamp(alert.occurredAtUtc)}
                                </span>
                              </div>
                              <p className="mt-0.5 leading-relaxed">{alert.message}</p>
                            </li>
                          ))}
                        </ul>
                      </section>
                    )}
                    {viewingAbsent ? (
                      <section className="rounded-2xl border border-[#f0c5c9] bg-[#fff5f6] p-4">
                        <p className="text-xs font-bold text-[#a43c47]">Sinh viên vắng mặt</p>
                        <p className="mt-2 text-sm leading-relaxed text-[#7f2d36]">
                          Sinh viên được đánh dấu vắng mặt trong ca kiểm tra này nên không có bài
                          nộp và không áp dụng chấm điểm.
                        </p>
                      </section>
                    ) : viewingInProgress ? (
                      <section className="rounded-2xl bg-[#fff9ec] p-4">
                        <p className="text-xs font-bold text-[#8a5e17]">Sinh viên đang làm bài</p>
                        <p className="mt-2 text-sm leading-relaxed text-[#755826]">
                          Chưa nộp xong nên chưa mở bảng điểm. Không hiển thị nội dung câu hỏi, câu
                          trả lời, nhận xét AI hay điểm cho đến khi sinh viên hoàn tất bài.
                        </p>
                      </section>
                    ) : !review ? (
                      <EmptyState
                        compact
                        icon={ClipboardList}
                        title="Chưa có danh sách câu hỏi"
                        description="Bài nộp này chưa có dữ liệu câu hỏi để xem."
                      />
                    ) : (
                      <>
                        {!locked && !viewingSuspended && shift?.status === 'CLOSED' &&
                          (review.active.status === 'GRADING' || review.active.status === 'ANSWERED') && (
                          <div
                            role="status"
                            className="rounded-xl border border-[#e3a93e] bg-[#fff8e6] px-3.5 py-2.5 text-xs font-medium text-[#8b4b03]"
                          >
                            Câu trả lời đang chờ chấm AI hoặc gặp sự cố trong hàng đợi xử lý. Bạn
                            có thể bấm <strong>Chỉnh điểm câu này</strong> ở bên dưới để chấm tay
                            trực tiếp, hoặc liên hệ Quản trị viên kiểm tra hàng đợi chấm lại.
                          </div>
                        )}
                        <InClassReviewAnswer
                          {...review}
                          status={answerStatusMeta(review.active.status, shift?.status === 'CLOSED')}
                          label={formatAnswerTabLabel(review.active, answerIndex)}
                        />
                      </>
                    )}
                  </div>
                </div>

                {!viewingInProgress && !viewingAbsent && (
                  <div className={drawerButtons.footer}>
                    {!locked && !viewingSuspended ? (
                      <div className="flex w-full flex-wrap items-center justify-end gap-2">
                        <button
                          type="button"
                          disabled={
                            !activeAnswer ||
                            activeAnswer.status === 'PENDING' ||
                            activeAnswer.answerId.startsWith('pending-')
                          }
                          onClick={() => openGradeDialog('answer')}
                          className={drawerButtons.primary}
                        >
                          <Pencil className="size-3.5" />
                          Chỉnh điểm câu này
                        </button>
                        <button
                          type="button"
                          onClick={() => openGradeDialog('exam')}
                          className={drawerButtons.secondary}
                        >
                          <Pencil className="size-3.5" />
                          Chỉnh điểm cả bài
                        </button>
                      </div>
                    ) : (
                      <p className="w-full rounded-xl border border-[#82aedb]/55 bg-[#f3f6fa] px-3 py-2.5 text-center text-xs text-[#5b6b84]">
                        {viewingSuspended ? 'Bài đã bị đình chỉ. Không thể chỉnh điểm.' : 'Ca đã chốt. Không thể chỉnh điểm.'}
                      </p>
                    )}
                  </div>
                )}
              </aside>
            </>
          )}

      {!locked && (
        <footer className={cn('fixed right-0 bottom-0 left-0 z-40 border-t border-[#9EB7D2] bg-white px-4 py-3 md:left-[220px] xl:left-[240px]', reviewOpen && 'lg:right-[42rem]')}>
          <div className="mx-auto flex max-w-[1380px] flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0">
              <p className="text-sm text-[#1E3A5F]">
                Đã chấm đủ <strong className="text-[#0F2854]">{stats.graded}/{stats.total}</strong>
                {stats.inProgressCount > 0 && (
                  <> · {stats.inProgressCount} SV đang làm (chưa mở điểm)</>
                )}
                {stats.absentCount > 0 && <> · {stats.absentCount} SV vắng mặt</>}
                {stats.avg != null && (
                  <>
                    {' '}
                    · TB{' '}
                    <strong className="font-mono text-[#0F2854]">{stats.avg.toFixed(1)}</strong>
                  </>
                )}
              </p>
              {finalizeBlockedReason ? (
                <p className="mt-0.5 text-xs font-medium text-[#8d6118]">
                  {finalizeBlockedReason}
                </p>
              ) : null}
            </div>
            <div className="flex shrink-0 flex-wrap items-center gap-2">
              {shift?.status === 'ACTIVE' && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setConfirmCloseShift(true)}
                  className={ds.dangerOutlineButton}
                >
                  <CircleStop className="size-4" />
                  Đóng ca
                </button>
              )}
              <button
                type="button"
                disabled={busy || !canFinalize}
                title={finalizeBlockedReason || undefined}
                onClick={() => setConfirmFinalize(true)}
                className="inline-flex h-10 items-center justify-center gap-2 rounded-xl bg-[#16836a] px-4 text-sm font-bold text-white shadow-[0_8px_18px_rgba(22,131,106,0.22)] transition duration-200 enabled:hover:-translate-y-0.5 enabled:hover:bg-[#136f5a] disabled:cursor-not-allowed disabled:opacity-50 motion-reduce:transform-none"
              >
                <Lock className="size-4" />
                Chốt bảng điểm thành phần
              </button>
            </div>
          </div>
        </footer>
      )}

      {gradeDialogOpen && selected && !viewingSuspended && !locked && !viewingInProgress && !viewingAbsent && (
        <FormDialog
          titleId="grade-exam-dialog-title"
          eyebrow={
            gradeMode === 'answer' && activeAnswer
              ? `Hậu kiểm riêng · ${formatAnswerTabLabel(activeAnswer, answerIndex)}`
              : 'Hậu kiểm toàn bài · Kết quả ca kiểm tra'
          }
          title={selected.studentName}
          icon={Pencil}
          onClose={closeGradeDialog}
          busy={busy}
          size="sm"
          align="center"
          nested
          maxHeight="max-h-[min(92dvh,640px)]"
          footer={(
            <DialogFooter>
              <button type="button" disabled={busy} onClick={closeGradeDialog} className={ds.outlineButton}>
                Hủy
              </button>
              <button type="button" disabled={busy} onClick={() => void saveExamGrade()} className={ds.primaryButton}>
                {busy ? <LoaderCircle className="size-4 animate-spin" /> : <Save className="size-4" />}
                {gradeMode === 'answer' ? 'Lưu điểm câu này' : 'Lưu điểm cả bài'}
              </button>
            </DialogFooter>
          )}
        >
          <div className="grid grid-cols-2 gap-2">
            <div className="rounded-xl border border-[#9EB7D2] bg-white px-3 py-2.5">
              <p className="text-[11px] font-bold text-[#1E3A5F] uppercase">
                {gradeMode === 'answer' ? 'Điểm AI câu này' : 'Điểm AI cả bài'}
              </p>
              <p className="mt-1 font-mono text-lg font-black text-[#1C4D8D]">
                {gradeMode === 'answer'
                  ? activeAnswer?.aiScore != null
                    ? activeAnswer.aiScore.toFixed(1)
                    : '—'
                  : selected.aiScore != null
                    ? selected.aiScore.toFixed(1)
                    : '—'}
              </p>
            </div>
            <div className="rounded-xl border border-[#9EB7D2] bg-white px-3 py-2.5">
              <p className="text-[11px] font-bold text-[#1E3A5F] uppercase">
                {gradeMode === 'answer' ? 'Điểm hiện tại câu này' : 'Điểm cuối hiện tại'}
              </p>
              <p className="mt-1 font-mono text-lg font-black text-[#0F2854]">
                {gradeMode === 'answer'
                  ? (activeAnswer?.lecturerScore ?? activeAnswer?.aiScore) != null
                    ? (activeAnswer?.lecturerScore ?? activeAnswer?.aiScore ?? 0).toFixed(1)
                    : '—'
                  : selected.finalScore != null
                    ? selected.finalScore.toFixed(1)
                    : '—'}
              </p>
            </div>
          </div>
          {gradeMode === 'exam' && answers.length > 1 && (
            <p className="mt-2.5 rounded-xl border border-[#ecd9ab] bg-[#fff9ec] px-3 py-2 text-xs text-[#755826]">
              Thao tác này áp dụng cùng một mức điểm cho tất cả các câu đã nộp của sinh viên. Nếu
              chỉ muốn chỉnh riêng từng câu, hãy dùng “Chỉnh điểm câu này”.
            </p>
          )}
          <div className="mt-3 space-y-3">
            <div>
              <label htmlFor="exam-grade-score" className={fieldLabelClass(Boolean(examScoreError))}>
                {gradeMode === 'answer' ? 'Điểm câu này (0–10)' : 'Điểm cả bài (0–10)'}
              </label>
              <input
                id="exam-grade-score"
                type="number"
                min={0}
                max={10}
                step={0.1}
                value={examScore}
                onChange={(event) => {
                  setExamScore(event.target.value)
                  setExamScoreError('')
                }}
                aria-invalid={examScoreError ? true : undefined}
                className={cn(ds.field, 'mt-1', examScoreError && fieldInvalidClass)}
                autoFocus
              />
              <FieldError message={examScoreError} />
            </div>
            <label className="block" htmlFor="exam-grade-comment">
              <span className={fieldLabelClass(Boolean(examCommentError))}>
                Nhận xét / lý do hậu kiểm
              </span>
              <textarea
                id="exam-grade-comment"
                value={examComment}
                onChange={(event) => {
                  setExamComment(event.target.value)
                  setExamCommentError('')
                }}
                aria-invalid={examCommentError ? true : undefined}
                rows={3}
                placeholder="Nhập lý do điều chỉnh điểm hoặc nhận xét hậu kiểm..."
                className={cn(
                  'mt-1 min-h-20 w-full resize-y rounded-xl border border-[#4988C4] bg-white px-3 py-2.5 text-sm outline-none focus:ring-2 focus:ring-[#4988C4]/30',
                  examCommentError && fieldInvalidClass,
                )}
              />
              <FieldError message={examCommentError} />
            </label>
          </div>
        </FormDialog>
      )}

      {absentPickerOpen && canMutateAttendance && (
        <FormDialog
          titleId="mark-absent-picker-title"
          eyebrow={shift?.className || 'Danh sách lớp'}
          title="Đánh dấu sinh viên vắng mặt"
          icon={UserX}
          size="md"
          busy={busy}
          onClose={() => {
            if (!busy) setAbsentPickerOpen(false)
          }}
        >
          <p className="text-xs leading-relaxed text-[#1E3A5F]">
            Chọn sinh viên thuộc lớp chưa vào ca để đánh dấu{' '}
            <strong className="text-[#0F2854]">Vắng mặt (ABSENT)</strong>.
          </p>
          {rosterLoading ? (
            <div className="mt-4 flex items-center justify-center gap-2 py-8 text-xs font-semibold text-[#1E3A5F]">
              <LoaderCircle className="size-5 animate-spin text-[#1C4D8D] motion-reduce:animate-none" />
              Đang tải danh sách sinh viên lớp...
            </div>
          ) : rosterError ? (
            <ErrorState title={rosterError} onRetry={() => void openAbsentPicker()} />
          ) : rosterAbsentCandidates.length === 0 ? (
            <div className="mt-3">
              <EmptyState
                compact
                icon={UsersRound}
                title="Không có sinh viên đủ điều kiện đánh dấu vắng"
                description="Tất cả sinh viên trong lớp đã vào ca hoặc đã được đánh dấu vắng mặt."
              />
            </div>
          ) : (
            <ul className={cn(ds.dividedRows, 'mt-3 max-h-80 overflow-y-auto rounded-xl border border-[#9EB7D2] bg-white')}>
              {rosterAbsentCandidates.map((student) => (
                <li
                  key={student.studentId}
                  className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5"
                >
                  <div className="min-w-0">
                    <p className="truncate text-sm font-bold text-[#0F2854]">{student.fullName}</p>
                    <p className="truncate font-mono text-xs text-[#1E3A5F]">
                      {student.studentCode || 'Chưa có MSSV'} · {student.email}
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      setAbsentPickerOpen(false)
                      setAbsentTarget({
                        studentId: student.studentId,
                        studentName: student.fullName,
                        studentCode: student.studentCode || '—',
                      })
                    }}
                    className="inline-flex min-h-8 shrink-0 items-center gap-1 rounded-lg border border-[#f0c5c9] bg-[#fff5f6] px-2.5 text-xs font-bold text-[#a43c47] transition enabled:hover:bg-[#ffe9ed] disabled:opacity-50"
                  >
                    <UserX className="size-3.5" />
                    Đánh dấu vắng
                  </button>
                </li>
              ))}
            </ul>
          )}
        </FormDialog>
      )}

      {violationTarget && canMutateAttendance && !['SUSPENDED', 'ABSENT', 'FINALIZED'].includes(violationTarget.status) && (
        <FormDialog
          titleId="violation-title"
          title={canHold(violationTarget) ? 'Xử lý vi phạm' : 'Đình chỉ sinh viên'}
          icon={UserX}
          nested
          size="md"
          busy={violationBusy}
          onClose={() => { if (!violationBusy) setViolationId(null) }}
          footer={
            <DialogFooter>
              <button type="button" className={ds.outlineButton} disabled={violationBusy} onClick={() => setViolationId(null)}>Hủy</button>
              <button
                type="button"
                className={suspending ? ds.dangerOutlineButton : ds.primaryButton}
                disabled={violationBusy || (suspending ? !violationReason.trim() : !canHold(violationTarget))}
                onClick={() => suspending
                  ? void confirmSuspension()
                  : void applyParticipantHoldMutation(violationTarget, true, violationReason.trim())}
              >
                {suspending ? 'Xác nhận đình chỉ' : 'Xác nhận tạm khóa'}
              </button>
            </DialogFooter>
          }
        >
          <p className="font-bold text-[#0F2854]">{violationTarget.studentName} · {violationTarget.studentCode}</p>
          {canHold(violationTarget) ? (
            <fieldset disabled={violationBusy} className="mt-3 grid grid-cols-2 gap-2">
              <legend className="sr-only">Hình thức xử lý</legend>
              {(['hold', 'suspend'] as const).map(action => (
                <label key={action} className="flex cursor-pointer items-center gap-2 rounded-xl border border-blue-200 p-3 text-sm font-bold has-checked:border-blue-600 has-checked:bg-blue-50">
                  <input type="radio" name="violationAction" checked={action === violationAction}
                    onChange={() => setViolationAction(action)} />
                  {action === 'hold' ? 'Tạm khóa bài' : 'Đình chỉ'}
                </label>
              ))}
            </fieldset>
          ) : !suspending ? (
            <p className="mt-3">Trạng thái bài làm đã thay đổi. Hãy đóng hộp thoại và kiểm tra lại.</p>
          ) : violationTarget.isOnHold && (
            <p className="mt-2 text-sm">Đang tạm khóa · {violationTarget.holdReason || 'Chưa ghi lý do'}</p>
          )}
          {suspending ? (
            <p className="my-3 rounded-xl bg-rose-50 p-3 text-sm text-rose-900">
              Sinh viên sẽ nhận 0 điểm và không thể vào lại. Câu trả lời đã gửi được giữ làm minh chứng. Không thể hoàn tác.
            </p>
          ) : (
            <p className="my-3 rounded-xl bg-amber-50 p-3 text-sm text-amber-900">
              Sinh viên không thể ghi âm, sửa hoặc nộp bài. Bản nháp được giữ lại. Thời gian làm bài vẫn chạy.
            </p>
          )}
          <label className="block text-sm font-semibold">
            {suspending ? 'Lý do đình chỉ (bắt buộc)' : 'Lý do tạm khóa (tùy chọn)'}
            <textarea required={suspending} disabled={violationBusy} maxLength={500} rows={3}
              className="mt-2 block w-full rounded-xl border border-[#7290B0] p-3 font-normal"
              value={violationReason} onChange={event => setViolationReason(event.target.value)} />
          </label>
          {!suspending && (
            <div className="mt-2 flex flex-wrap gap-1.5">
              {QUICK_HOLD_REASONS.map(suggestion => (
                <button key={suggestion} type="button" disabled={violationBusy}
                  onClick={() => setViolationReason(suggestion)}
                  className="rounded-full border border-[#CBD8E6] bg-[#F4FBFD] px-2.5 py-1 text-xs font-semibold text-[#1C4D8D]">
                  {suggestion}
                </button>
              ))}
            </div>
          )}
        </FormDialog>
      )}

      {absentTarget && (
        <ConfirmDialog
          tone="danger"
          icon={UserX}
          title="Đánh dấu sinh viên vắng mặt?"
          message={`Đánh dấu ${absentTarget.studentName}${absentTarget.studentCode !== '—' ? ` (${absentTarget.studentCode})` : ''} vắng mặt trong ca này. Sinh viên sẽ không có điểm và không thể vào làm bài nữa.`}
          confirmLabel="Xác nhận vắng mặt"
          cancelLabel="Hủy"
          pending={busy}
          onConfirm={() => void confirmMarkAbsent()}
          onCancel={() => {
            if (!busy) setAbsentTarget(null)
          }}
        />
      )}

      {confirmCloseShift && shift && (
        <ConfirmDialog
          tone="danger"
          title="Đóng ca kiểm tra?"
          message={`Đóng “${shift.title}” ngay. Sinh viên không vào ca hoặc nộp bài được nữa, sau đó bạn có thể hoàn tất hậu kiểm và chốt bảng điểm.`}
          confirmLabel="Đóng ca"
          cancelLabel="Hủy"
          pending={busy}
          onConfirm={() => void closeShift()}
          onCancel={() => {
            if (!busy) setConfirmCloseShift(false)
          }}
        />
      )}

      {confirmFinalize && (
        <ConfirmDialog
          tone="warning"
          icon={Lock}
          title="Khóa bảng điểm vĩnh viễn?"
          message="Sau khi chốt, bảng điểm thành phần của ca này không thể chỉnh sửa. Hành động không hoàn tác."
          confirmLabel="Xác nhận chốt"
          cancelLabel="Hủy"
          pending={busy}
          onConfirm={() => void finalize()}
          onCancel={() => {
            if (!busy) setConfirmFinalize(false)
          }}
        />
      )}

      <InClassShiftProjectorDialog
        open={projectorOpen}
        shiftId={shift?.id ?? null}
        onClose={() => setProjectorOpen(false)}
      />

    </div>
    </DialogScope>
  )
}
