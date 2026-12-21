import { RefreshCw } from 'lucide-react'
import { DialogScope } from '@/design/DialogContext'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowLeft,
  Ban,
  Camera,
  CheckCircle2,
  FileBarChart2,
  KeyRound,
  Laptop,
  LoaderCircle,
  LogOut,
  Play,
  Radio,
  RotateCcw,
  ScanSearch,
  ShieldAlert,
  UserX,
} from 'lucide-react'
import { Link, useParams } from 'react-router-dom'
import { proctorService } from '@/services/proctor.service'
import { ExamRecoveryPanel, type RecoveryBlock } from '@/components/official-exams/ExamRecoveryPanel'
import { officialExamService } from '@/services/officialExam.service'
import { useAntiCheatHub } from '@/hooks/useAntiCheatHub'
import type { ShiftAttendanceMonitor } from '@/types/proctor.types'
import type {
  AuditEvidenceItem,
  ExamAntiCheatLog,
  OfficialShiftStatusValue,
  ShiftOverview,
  KioskEnvironmentPolicy,
} from '@/types/officialExam.types'
import { ConfirmDialog } from '@/design/ConfirmDialog'
import { eoUi } from '@/components/examination-officer/eoUi'
import { cn } from '@/lib/utils'
import { EmptyState } from '@/components/common/EmptyState'
import { toast } from '@/components/common/toastStore'
import {
  UnlockDeviceDialog,
  type UnlockDeviceTarget,
} from '@/components/examination-officer/UnlockDeviceDialog'
import {
  SuspendTicketDialog,
  type SuspendTicketTarget,
} from '@/components/examination-officer/SuspendTicketDialog'
import {
  UnsuspendTicketDialog,
  type UnsuspendTicketTarget,
} from '@/components/examination-officer/UnsuspendTicketDialog'
import {
  ReassignShiftStaffDialog,
  type ReassignShiftStaffTarget,
} from '@/components/examination-officer/ReassignShiftStaffDialog'
import { ShiftOverviewPanel } from '@/components/examination-officer/ShiftOverviewPanel'
import {
  EmergencyExitChallengeDialog,
  type EmergencyExitTarget,
} from './EmergencyExitChallengeDialog'
import {
  TicketCheckInPhotoDialog,
  type TicketCheckInPhotoTarget,
} from '@/components/official-exams/TicketCheckInPhotoDialog'
import {
  formatAntiCheatEventLabel,
  formatEoTimeRange,
  formatRoomLabLabel,
  formatSeverityLabel,
  formatSuspensionReason,
  getShiftStatusMeta,
  getTicketStatusMeta,
} from '@/components/examination-officer/eoFormatters'
import { extractMf04ErrorCode } from '@/lib/examPreparation'
import { userMessage } from '@/lib/userMessage'

const NON_UNLOCKABLE_TICKET_STATUSES = new Set([
  'SUBMITTED',
  'AI_GRADED',
  'AUDITED',
  'PUBLISHED',
])

const NON_SUSPENDABLE_TICKET_STATUSES = new Set([
  'SCHEDULED',
  'SUBMITTED',
  'AI_GRADED',
  'AUDITED',
  'PUBLISHED',
])
const EO_MONITOR_POLL_INTERVAL_MS = 15_000
const ACTIVE_SHIFT_EVIDENCE_SKIP_STATUSES = new Set(['scheduled', 'in_progress'])

type SeatFilter = 'all' | 'in_progress' | 'flagged' | 'byod'
type ExtendedAntiCheatLog = ExamAntiCheatLog & {
  isLocked?: boolean
  remainingStrikes?: number
}
type SeatWithLockFlag = ShiftAttendanceMonitor['seats'][number] & {
  isLocked?: boolean
}

function isSeatHardLocked(seat: ShiftAttendanceMonitor['seats'][number]): boolean {
  return (seat as SeatWithLockFlag).isLocked === true
}

function getSeatDisplayStatusMeta(
  seat: ShiftAttendanceMonitor['seats'][number],
  hasNoAnswers = false,
  recovery?: RecoveryBlock,
): {
  label: string
  chipClass: string
} {
  const statusUpper = (seat.status || 'SCHEDULED').trim().toUpperCase()
  if (seat.isSuspended) {
    return { label: 'Đình chỉ', chipClass: eoUi.pillDanger }
  }
  if (statusUpper === 'LOCKED' && !isSeatHardLocked(seat)) {
    return { label: 'Kiosk tự khóa', chipClass: eoUi.pillWarning }
  }
  const delivery = seat.ticketId && recovery?.delivery?.get(seat.ticketId)
  if (delivery && (statusUpper === 'IN_PROGRESS' || (statusUpper === 'SUBMITTED' && !hasNoAnswers))) {
    return { label: delivery, chipClass: delivery === 'Đã nhận bài' ? eoUi.pillBrand : eoUi.pillWarning }
  }
  if (statusUpper === 'SUBMITTED' && !delivery) {
    return { label: 'Chờ đối soát', chipClass: eoUi.pillWarning }
  }
  if (hasNoAnswers) {
    return { label: 'Không làm câu nào (0.00đ)', chipClass: eoUi.pillWarning }
  }
  if (statusUpper === 'LOCKED') {
    return { label: 'Đã chốt điểm', chipClass: eoUi.pillBrand }
  }
  return getTicketStatusMeta(seat.status)
}

function isLockTriggeringAlert(alert: ExamAntiCheatLog): boolean {
  const extended = alert as ExtendedAntiCheatLog
  if (extended.isLocked === true) return true
  if (typeof extended.remainingStrikes === 'number' && extended.remainingStrikes === 0) {
    return true
  }
  return alert.severity.trim().toUpperCase() === 'CRITICAL' && alert.violationCount >= 4
}

function isShiftDurationShorterError(error: unknown): boolean {
  if (extractMf04ErrorCode(error) === 'SHIFT_DURATION_SHORTER_THAN_BLUEPRINT') {
    return true
  }
  if (typeof error === 'object' && error !== null) {
    const rec = error as Record<string, unknown>
    const response =
      typeof rec.response === 'object' && rec.response !== null
        ? (rec.response as Record<string, unknown>)
        : undefined
    const data =
      response && typeof response.data === 'object' && response.data !== null
        ? (response.data as Record<string, unknown>)
        : rec
    const extensions =
      typeof data.extensions === 'object' && data.extensions !== null
        ? (data.extensions as Record<string, unknown>)
        : undefined
    const status =
      typeof response?.status === 'number'
        ? response.status
        : typeof rec.status === 'number'
          ? rec.status
          : undefined
    const haystack = [
      data.detail,
      data.type,
      data.errorCode,
      data.code,
      extensions?.errorCode,
      extensions?.code,
    ]
      .filter((value): value is string => typeof value === 'string' && value.trim().length > 0)
      .join(' ')
    return (
      status === 422 &&
      /SHIFT_DURATION_SHORTER_THAN_BLUEPRINT|shift-duration-shorter-than-blueprint|ngắn hơn thời lượng khung đề/i.test(
        haystack,
      )
    )
  }
  return false
}

function formatScoreDisplay(value: number | null | undefined): string {
  return typeof value === 'number' && Number.isFinite(value) ? value.toFixed(2) : '—'
}

function formatConfidencePercent(value: number | null | undefined): string {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '—'
  const percent = value <= 1 ? Math.round(value * 100) : Math.round(value)
  return `${percent}%`
}

function formatDeviceShort(deviceId?: string | null) {
  if (!deviceId) return 'Chưa gắn thiết bị'
  return deviceId.length > 14 ? `${deviceId.slice(0, 12)}…` : deviceId
}

export function ExaminationOfficerShiftMonitorPage() {
  const { shiftId = '' } = useParams<{ shiftId: string }>()
  const [attendance, setAttendance] = useState<ShiftAttendanceMonitor | null>(null)
  const [overview, setOverview] = useState<ShiftOverview | null>(null)
  const [evidence, setEvidence] = useState<AuditEvidenceItem[]>([])
  const [antiCheatLogs, setAntiCheatLogs] = useState<ExamAntiCheatLog[]>([])
  const [unlockTarget, setUnlockTarget] = useState<UnlockDeviceTarget | null>(null)
  const [suspendTarget, setSuspendTarget] = useState<SuspendTicketTarget | null>(null)
  const [unsuspendTarget, setUnsuspendTarget] = useState<UnsuspendTicketTarget | null>(null)
  const [reassignTarget, setReassignTarget] = useState<ReassignShiftStaffTarget | null>(null)
  const [emergencyExitTarget, setEmergencyExitTarget] = useState<EmergencyExitTarget | null>(null)
  const [photoTarget, setPhotoTarget] = useState<TicketCheckInPhotoTarget | null>(null)
  const [confirmMarkAbsentOpen, setConfirmMarkAbsentOpen] = useState(false)
  const [markAbsentBusy, setMarkAbsentBusy] = useState(false)
  const [seatFilter, setSeatFilter] = useState<SeatFilter>('all')
  const [selectedSeatNumber, setSelectedSeatNumber] = useState<number | null>(null)
  const [inspectorMode, setInspectorMode] = useState<'seat' | 'alerts'>('seat')
  const [showOverviewPanel, setShowOverviewPanel] = useState(false)
  const [confirmShiftAction, setConfirmShiftAction] = useState<OfficialShiftStatusValue | null>(null)
  const [earlyCloseRemainingMinutes, setEarlyCloseRemainingMinutes] = useState(0)
  const [statusBusy, setStatusBusy] = useState(false)
  const [environmentPolicyDetails, setEnvironmentPolicyDetails] = useState<KioskEnvironmentPolicy | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [referenceNowMs, setReferenceNowMs] = useState(() => Date.now())

  useEffect(() => {
    const timer = window.setInterval(() => {
      setReferenceNowMs(Date.now())
    }, 30_000)
    return () => window.clearInterval(timer)
  }, [])
  const loadEpochRef = useRef(0)
  const prevShiftIdRef = useRef(shiftId)
  const activeShiftIdRef = useRef(shiftId)
  const abortControllerRef = useRef<AbortController | null>(null)
  const statusBusyRef = useRef(false)
  const markAbsentPendingRef = useRef(false)
  const attendanceRefreshInFlightRef = useRef(false)

  useEffect(() => {
    activeShiftIdRef.current = shiftId
  }, [shiftId])

  const refreshAttendanceQuietly = useCallback(async (targetShiftId: string) => {
    if (!targetShiftId || attendanceRefreshInFlightRef.current) return
    attendanceRefreshInFlightRef.current = true
    try {
      const latest = await proctorService.getShiftAttendance(targetShiftId)
      if (activeShiftIdRef.current === targetShiftId) {
        setAttendance(latest)
      }
    } catch {
      // Giữ trạng thái hiện tại; lần làm mới kế tiếp sẽ đồng bộ lại.
    } finally {
      attendanceRefreshInFlightRef.current = false
    }
  }, [])

  const load = useCallback(async () => {
    abortControllerRef.current?.abort()
    const controller = new AbortController()
    abortControllerRef.current = controller
    const epoch = ++loadEpochRef.current
    if (!shiftId) {
      setLoading(false)
      return
    }
    setLoading(true)
    setError('')
    const environmentPolicyRequest = typeof officialExamService.getKioskEnvironmentPolicy === 'function'
      ? officialExamService.getKioskEnvironmentPolicy(shiftId)
      : Promise.reject(new Error('Không thể tải chính sách ca thi.'))
    const [attendanceResult, antiCheatResult, environmentPolicyResult, overviewResult] = await Promise.allSettled([
      proctorService.getShiftAttendance(shiftId),
      officialExamService.getAntiCheatLogs(shiftId, undefined, controller.signal),
      environmentPolicyRequest,
      typeof officialExamService.getShiftOverview === 'function'
        ? officialExamService.getShiftOverview(shiftId, controller.signal)
        : Promise.resolve(null as ShiftOverview | null),
    ])
    if (epoch !== loadEpochRef.current || controller.signal.aborted) return

    let normalizedStatus = ''
    if (attendanceResult.status === 'fulfilled') {
      setAttendance(attendanceResult.value)
      normalizedStatus = (attendanceResult.value.shiftStatus ?? '').trim().toLowerCase()
    }
    if (antiCheatResult.status === 'fulfilled') {
      setAntiCheatLogs(antiCheatResult.value)
    }
    if (environmentPolicyResult.status === 'fulfilled') {
      setEnvironmentPolicyDetails(environmentPolicyResult.value)
    } else {
      setEnvironmentPolicyDetails(null)
    }
    if (overviewResult.status === 'fulfilled') {
      setOverview(overviewResult.value)
    }

    const shouldSkipEvidence =
      attendanceResult.status === 'fulfilled' &&
      ACTIVE_SHIFT_EVIDENCE_SKIP_STATUSES.has(normalizedStatus)

    let evidenceRejected = false
    if (shouldSkipEvidence) {
      setEvidence([])
    } else {
      try {
        const evidenceItems = await officialExamService.getAuditEvidence(shiftId, controller.signal)
        if (epoch !== loadEpochRef.current || controller.signal.aborted) return
        setEvidence(evidenceItems)
      } catch {
        if (epoch !== loadEpochRef.current || controller.signal.aborted) return
        evidenceRejected = true
      }
    }

    if (attendanceResult.status === 'rejected') {
      setError(userMessage(attendanceResult.reason, 'Không tải được dữ liệu giám sát.'))
    } else if (antiCheatResult.status === 'rejected' && evidenceRejected) {
      setError(userMessage(antiCheatResult.reason, 'Không tải được nhật ký chống gian lận.'))
    }
    setLoading(false)
  }, [shiftId])

  useEffect(() => {
    const timer = window.setTimeout(() => {
      if (prevShiftIdRef.current !== shiftId) {
        prevShiftIdRef.current = shiftId
        setEnvironmentPolicyDetails(null)
        setAttendance(null)
        setOverview(null)
        setEvidence([])
        setAntiCheatLogs([])
        setUnlockTarget(null)
        setSuspendTarget(null)
        setUnsuspendTarget(null)
        setReassignTarget(null)
        setEmergencyExitTarget(null)
        setPhotoTarget(null)
        setConfirmMarkAbsentOpen(false)
        setConfirmShiftAction(null)
        setSeatFilter('all')
        setSelectedSeatNumber(null)
        setInspectorMode('seat')
        setShowOverviewPanel(false)
        setError('')
      }
      void load()
    }, 0)
    return () => {
      window.clearTimeout(timer)
      loadEpochRef.current += 1
      abortControllerRef.current?.abort()
    }
  }, [load, shiftId])

  const antiCheatHub = useAntiCheatHub(shiftId || null, {
    enabled: Boolean(shiftId),
    onAlert: (alert) => {
      const currentShiftId = activeShiftIdRef.current
      if (currentShiftId && isLockTriggeringAlert(alert)) {
        void refreshAttendanceQuietly(currentShiftId)
      }
    },
    onFallbackSync: (logs) => {
      if (logs.length > 0) setAntiCheatLogs(logs)
    },
  })

  const mergedLogs = useMemo(() => {
    const seen = new Map<string, ExamAntiCheatLog>()
    for (const item of [...antiCheatHub.alerts, ...antiCheatLogs]) {
      const key = item.clientEventId || item.id
      if (!seen.has(key)) seen.set(key, item)
    }
    return Array.from(seen.values()).sort(
      (left, right) => Date.parse(right.occurredAt) - Date.parse(left.occurredAt),
    )
  }, [antiCheatHub.alerts, antiCheatLogs])

  const liveViolationCountByTicket = useMemo(() => {
    const map = new Map<string, number>()
    for (const item of mergedLogs) {
      if (!item.ticketId) continue
      if (item.eventType?.toUpperCase() === 'CAMERA_UNAVAILABLE_AT_CHECKIN') continue
      const prev = map.get(item.ticketId) ?? 0
      map.set(item.ticketId, Math.max(prev, item.violationCount))
    }
    return map
  }, [mergedLogs])

  const seats = useMemo(() => attendance?.seats ?? [], [attendance])
  const noAnswerTicketIds = useMemo(
    () =>
      new Set(
        (overview?.students ?? [])
          .filter((student) => Boolean(student.hasNoAnswers))
          .map((student) => student.ticketId),
      ),
    [overview],
  )

  const filteredSeats = useMemo(() => {
    return seats.filter((seat) => {
      const liveViolations = Math.max(
        seat.violationCount ?? 0,
        seat.ticketId ? (liveViolationCountByTicket.get(seat.ticketId) ?? 0) : 0,
      )
      if (seatFilter === 'in_progress') {
        return (seat.status ?? '').toUpperCase() === 'IN_PROGRESS'
      }
      if (seatFilter === 'flagged') {
        const statusUpper = (seat.status ?? '').trim().toUpperCase()
        return (
          seat.isSuspended ||
          liveViolations > 0 ||
          (statusUpper === 'LOCKED' && !isSeatHardLocked(seat))
        )
      }
      if (seatFilter === 'byod') {
        return Boolean(seat.deviceId)
      }
      return true
    })
  }, [liveViolationCountByTicket, seatFilter, seats])

  const selectedSeat = useMemo(() => {
    const pool = filteredSeats
    if (pool.length === 0) return null
    if (selectedSeatNumber !== null) {
      const explicit = pool.find((seat) => seat.seatNumber === selectedSeatNumber)
      if (explicit) return explicit
    }
    const autoLockedPriority = pool.find(
      (seat) =>
        (seat.status ?? '').trim().toUpperCase() === 'LOCKED' &&
        !seat.isSuspended &&
        !isSeatHardLocked(seat),
    )
    if (autoLockedPriority) return autoLockedPriority
    const flaggedPriority = pool.find((seat) => {
      const liveViolations = Math.max(
        seat.violationCount ?? 0,
        seat.ticketId ? (liveViolationCountByTicket.get(seat.ticketId) ?? 0) : 0,
      )
      return seat.isSuspended || liveViolations > 0
    })
    if (flaggedPriority) return flaggedPriority
    return pool.find((seat) => seat.isOccupied) ?? pool[0]
  }, [filteredSeats, liveViolationCountByTicket, selectedSeatNumber])

  const selectedSeatLogs = useMemo(() => {
    if (!selectedSeat?.ticketId) return []
    return mergedLogs.filter((item) => item.ticketId === selectedSeat.ticketId).slice(0, 5)
  }, [mergedLogs, selectedSeat])

  const normalizedShiftStatus = (attendance?.shiftStatus ?? '').trim().toLowerCase()
  const [recovery, setRecovery] = useState<RecoveryBlock>()
  const deliverySnapshot = recovery?.shiftId === shiftId ? recovery : undefined
  const closeBlock = recovery?.shiftId === shiftId ? recovery.reason : 'Đang đối soát bài nộp…'

  const handleRecovery = useCallback((snapshot: RecoveryBlock) => {
    if (snapshot.shiftId !== activeShiftIdRef.current) return
    setRecovery(snapshot)
    if (snapshot.reason) setConfirmShiftAction(action => action === 'completed' ? null : action)
    setUnlockTarget((target) => {
      if (!target) return null
      if (!snapshot.blockedDevices) return target
      return snapshot.blockedDevices.has(target.ticketId) ? null : target
    })
  }, [])

  useEffect(() => {
    if (!shiftId || normalizedShiftStatus !== 'in_progress') return
    const intervalId = window.setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return
      const currentShiftId = activeShiftIdRef.current
      if (currentShiftId) {
        void refreshAttendanceQuietly(currentShiftId)
      }
    }, EO_MONITOR_POLL_INTERVAL_MS)
    return () => window.clearInterval(intervalId)
  }, [normalizedShiftStatus, refreshAttendanceQuietly, shiftId])
  const shiftStatusMeta = getShiftStatusMeta(attendance?.shiftStatus)
  const canSuspendTickets = typeof proctorService.suspendTicket === 'function'
  const canUnsuspendTickets = typeof officialExamService.unsuspendTicket === 'function'
  const canUpdateShiftStatus = typeof officialExamService.updateShiftStatus === 'function'
  const assignedTicketsCount = attendance?.assignedTicketsCount ?? 0
  const scheduledAbsentSeatsCount = useMemo(
    () =>
      seats.filter(
        (seat) => seat.isOccupied && (seat.status ?? '').trim().toUpperCase() === 'SCHEDULED',
      ).length,
    [seats],
  )
  const canMarkAbsent = Boolean(
    !overview?.isGradesPublished &&
      scheduledAbsentSeatsCount > 0 &&
      (normalizedShiftStatus === 'completed' || overview?.summary.canMarkAbsent) &&
      typeof officialExamService.markAbsentTickets === 'function',
  )

  const executeMarkAbsent = async () => {
    if (
      !shiftId ||
      !canMarkAbsent ||
      markAbsentPendingRef.current ||
      markAbsentBusy ||
      typeof officialExamService.markAbsentTickets !== 'function'
    ) {
      return
    }
    markAbsentPendingRef.current = true
    setMarkAbsentBusy(true)
    setError('')
    try {
      const result = await officialExamService.markAbsentTickets(shiftId)
      setConfirmMarkAbsentOpen(false)
      toast.success(
        result.message || `Đã chốt vắng thi (0đ) cho ${result.markedCount} thí sinh.`,
      )
      await load()
    } catch (absentError) {
      const message = userMessage(absentError, 'Không thể chốt vắng thi cho ca này.')
      setError(message)
      setConfirmMarkAbsentOpen(false)
    } finally {
      markAbsentPendingRef.current = false
      setMarkAbsentBusy(false)
    }
  }
  const occupiedSeatsWithoutExamSetCount = useMemo(
    () => seats.filter((seat) => seat.isOccupied && !seat.setCode?.trim()).length,
    [seats],
  )
  const shiftEndMs = attendance?.endTime ? Date.parse(attendance.endTime) : Number.NaN
  const hasShiftEnded = Number.isFinite(shiftEndMs) && shiftEndMs <= referenceNowMs
  const startShiftDisabledReason = !attendance
    ? 'Đang tải dữ liệu ca thi.'
    : hasShiftEnded
      ? 'Ca thi đã quá giờ kết thúc dự kiến nên không thể bắt đầu. Vui lòng cập nhật lại khung giờ ca thi ở Bước 2.'
      : assignedTicketsCount === 0
        ? 'Ca thi chưa có thí sinh nào được phân bổ vé. Vui lòng phân bổ thí sinh ở Bước 4 trước khi bắt đầu ca.'
        : occupiedSeatsWithoutExamSetCount > 0
          ? `Còn ${occupiedSeatsWithoutExamSetCount} thí sinh chưa được phát bộ đề. Vui lòng phát bộ đề ở Bước 4 trước khi bắt đầu ca.`
          : undefined

  const executeShiftStatusChange = async () => {
    if (
      !confirmShiftAction ||
      (confirmShiftAction === 'completed' && Boolean(closeBlock)) ||
      !shiftId ||
      statusBusyRef.current ||
      statusBusy ||
      !canUpdateShiftStatus
    ) {
      return
    }
    statusBusyRef.current = true
    setStatusBusy(true)
    setError('')
    try {
      await officialExamService.updateShiftStatus(shiftId, confirmShiftAction)
      toast.success(
        confirmShiftAction === 'in_progress'
          ? 'Đã bắt đầu ca thi.'
          : 'Đã kết thúc ca thi. Bạn có thể chuyển sang công bố điểm.',
      )
      setConfirmShiftAction(null)
      await load()
    } catch (statusError) {
      const message = isShiftDurationShorterError(statusError)
        ? 'Thời lượng ca thi đang ngắn hơn thời lượng tối thiểu của Khung đề thi thật. Vui lòng quay lại Bước 2 · Tạo Ca ở chi tiết đợt thi để tăng khung giờ ca thi trước khi bắt đầu ca.'
        : userMessage(statusError, 'Không thể chuyển trạng thái ca thi.')
      setError(message)
      setConfirmShiftAction(null)
    } finally {
      statusBusyRef.current = false
      setStatusBusy(false)
    }
  }

  return (
    <DialogScope name={attendance?.shiftName}>
      <div className="space-y-3.5">
      <header className={eoUi.pageHeader}>
        <div className="flex min-w-0 items-center gap-3">
          <Link
            to="/examination-officer/monitor"
            className={cn(eoUi.bannerBtnOutline, 'size-9 shrink-0 p-0')}
            aria-label="Danh sách ca"
          >
            <ArrowLeft className="size-4" />
          </Link>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className={cn(eoUi.pageTitle, 'truncate')}>
                {attendance?.shiftName || 'Giám sát phòng thi'}
              </h2>
              <span className={shiftStatusMeta.chipClass}>{shiftStatusMeta.label}</span>
              <span
                className={cn(
                  antiCheatHub.status === 'connected'
                    ? eoUi.pillSuccess
                    : antiCheatHub.status === 'reconnecting'
                      ? eoUi.pillWarning
                      : eoUi.pillNeutral,
                )}
              >
                {antiCheatHub.status === 'connected' ? (
                  <span
                    aria-hidden="true"
                    className="eo-live-ring size-1.5 rounded-full bg-emerald-600 text-emerald-600"
                  />
                ) : null}
                <Radio className="size-3" aria-hidden="true" />
                {antiCheatHub.status === 'connected'
                  ? 'Trực tiếp'
                  : antiCheatHub.status === 'reconnecting'
                    ? 'Đang kết nối lại…'
                    : 'Đồng bộ định kỳ'}
              </span>
            </div>
            <p className={cn(eoUi.pageSubtitle, 'truncate tabular-nums')}>
              {attendance
                ? [
                    formatRoomLabLabel(attendance.roomLab),
                    formatEoTimeRange(attendance.startTime, attendance.endTime),
                    overview?.proctorName ? `GT: ${overview.proctorName}` : null,
                    overview?.examinerName ? `GK: ${overview.examinerName}` : null,
                  ]
                    .filter(Boolean)
                    .join(' · ')
                : 'Theo dõi điểm danh, thiết bị dự thi và cảnh báo quy chế trực tiếp.'}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {overview ? (
            <button
              type="button"
              onClick={() => setShowOverviewPanel((current) => !current)}
              aria-expanded={showOverviewPanel}
              className={cn(
                eoUi.bannerBtnOutline,
                showOverviewPanel && 'border-[#1C4D8D] bg-[#DCEEFD] text-[#0F2854]',
              )}
            >
              {showOverviewPanel ? 'Ẩn hồ sơ ca' : 'Hồ sơ & Nhật ký ca'}
            </button>
          ) : null}
          <button
            type="button"
            onClick={() => void load()}
            disabled={loading}
            className={cn(eoUi.bannerBtnOutline, 'h-9 px-3 text-xs')}
          >
            <RefreshCw className={loading ? 'size-3.5 animate-spin' : 'size-3.5'} /> Làm mới
          </button>
          {canUpdateShiftStatus && normalizedShiftStatus === 'scheduled' ? (
            <button
              type="button"
              onClick={() => setConfirmShiftAction('in_progress')}
              disabled={statusBusy || Boolean(startShiftDisabledReason)}
              title={startShiftDisabledReason}
              className={cn(eoUi.bannerBtnPrimary, 'h-9 px-3 text-xs')}
            >
              <Play className="size-3.5" /> Bắt đầu ca thi
            </button>
          ) : null}
          {canUpdateShiftStatus && normalizedShiftStatus === 'in_progress' ? (
            <button
              type="button"
              onClick={() => {
                const rawEnd = attendance?.endTime ?? overview?.endTime
                const endMs = rawEnd ? Date.parse(rawEnd) : Number.NaN
                const remaining =
                  Number.isFinite(endMs) && endMs > Date.now()
                    ? Math.ceil((endMs - Date.now()) / 60_000)
                    : 0
                setEarlyCloseRemainingMinutes(remaining)
                setConfirmShiftAction('completed')
              }}
              disabled={statusBusy || Boolean(closeBlock)}
              title={closeBlock || undefined}
              className={cn(eoUi.bannerBtnPrimary, 'h-9 px-3 text-xs')}
            >
              <CheckCircle2 className="size-3.5" /> Kết thúc ca thi
            </button>
          ) : null}
          {canMarkAbsent ? (
            <button
              type="button"
              onClick={() => setConfirmMarkAbsentOpen(true)}
              disabled={markAbsentBusy}
              className={cn(eoUi.bannerBtnOutline, 'h-9 px-3 text-xs')}
            >
              <UserX className="size-3.5" /> Chốt vắng ({scheduledAbsentSeatsCount})
            </button>
          ) : null}
          <Link to={`/examination-officer/grades/${shiftId}`} className={cn(eoUi.bannerBtnOutline, 'h-9 px-3 text-xs')}>
            <FileBarChart2 className="size-3.5" /> Công bố điểm
          </Link>
        </div>
      </header>

      {attendance && attendance.shiftId === shiftId && (
        <ExamRecoveryPanel
          key={shiftId}
          shiftId={shiftId}
          seats={attendance.seats}
          officer
          live={normalizedShiftStatus === 'in_progress'}
          onBlock={handleRecovery}
          onMutated={() => void load()}
        />
      )}
      {normalizedShiftStatus === 'in_progress' && closeBlock && (
        <p role="status" className="text-sm font-medium text-amber-800">{closeBlock}</p>
      )}

      {error ? (
        <div
          role="alert"
          className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-sm font-medium text-rose-700"
        >
          {error}
        </div>
      ) : null}

      <section className={eoUi.card} aria-label="Cấu hình chung phòng thi">
        <div
          className={cn(
            eoUi.cardHeader,
            'flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between',
          )}
        >
          <div className="min-w-0">
            <h2 className={eoUi.cardTitle}>Cấu hình chung</h2>
            <p className={eoUi.cardHint}>
              Chỉ xem tại đây. Thay đổi tại Bước 2 · Tạo Ca trong chi tiết kỳ thi.
            </p>
          </div>
          {environmentPolicyDetails?.shiftId === shiftId ? (
            <div className="flex flex-wrap items-center gap-2">
              <span className={eoUi.pillBrand}>
                {environmentPolicyDetails.allowMultipleDisplays ? 'Cho phép nhiều màn hình' : 'Chỉ một màn hình'}
              </span>
              <span className={eoUi.pillNeutral}>
                Phiên bản cấu hình: {environmentPolicyDetails.policyVersion}
              </span>
            </div>
          ) : null}
        </div>
        <div className="p-4 sm:px-5">
          {environmentPolicyDetails?.shiftId === shiftId ? (
            <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
              <div className="rounded-xl border-[1.5px] border-[#649ACE] bg-[#EAF5FC] px-3.5 py-2.5 shadow-[0_2px_6px_rgba(15,40,84,0.08)]">
                <p className="text-xs font-semibold text-[#1E3E68]">Giám sát mất focus</p>
                <p className="mt-1 text-sm font-bold text-[#0F2854]">
                  {(environmentPolicyDetails.enableFocusMonitoring ?? true) ? 'Đang bật' : 'Đang tắt'}
                </p>
              </div>
              <div className="rounded-xl border-[1.5px] border-[#649ACE] bg-[#EAF5FC] px-3.5 py-2.5 shadow-[0_2px_6px_rgba(15,40,84,0.08)]">
                <p className="text-xs font-semibold text-[#1E3E68]">Khóa bàn phím và tổ hợp phím</p>
                <p className="mt-1 text-sm font-bold text-[#0F2854]">
                  {environmentPolicyDetails.enableKeyboardLockdown ? 'Đang bật' : 'Đang tắt'}
                </p>
              </div>
              <div className="rounded-xl border-[1.5px] border-[#649ACE] bg-[#EAF5FC] px-3.5 py-2.5 shadow-[0_2px_6px_rgba(15,40,84,0.08)]">
                <p className="text-xs font-semibold text-[#1E3E68]">Kiểm tra trùng thiết bị trong ca</p>
                <p className="mt-1 text-sm font-bold text-[#0F2854]">
                  {environmentPolicyDetails.enforceUniqueDevice ? 'Đang bật' : 'Đang tắt'}
                </p>
              </div>
              <div className="rounded-xl border-[1.5px] border-[#649ACE] bg-[#EAF5FC] px-3.5 py-2.5 shadow-[0_2px_6px_rgba(15,40,84,0.08)]">
                <p className="text-xs font-semibold text-[#1E3E68]">Ảnh điểm danh</p>
                <p className="mt-1 text-sm font-bold text-[#0F2854]">
                  {environmentPolicyDetails.checkInPhotoPolicy === 'DISABLED'
                    ? 'Không yêu cầu ảnh'
                    : environmentPolicyDetails.checkInPhotoPolicy === 'REQUIRED_PHOTO_ONLY'
                      ? 'Bắt buộc ảnh, không đối chiếu thay thế'
                      : 'Bắt buộc ảnh, cho phép Giám thị đối chiếu khi camera lỗi'}
                </p>
              </div>
            </div>
          ) : (
            <p
              role="status"
              className={cn(
                'text-sm font-medium',
                loading ? 'text-[#314D70]' : 'text-amber-800',
              )}
            >
              {loading
                ? 'Đang tải cấu hình chung…'
                : 'Chưa tải được cấu hình chung. Vui lòng làm mới để kiểm tra.'}
            </p>
          )}
        </div>
      </section>

      {overview && showOverviewPanel ? (
        <ShiftOverviewPanel
          overview={overview}
          defaultShowStudentTable={false}
          canReassignStaff={
            overview.summary.canReassignStaff &&
            typeof officialExamService.reassignShiftStaff === 'function'
          }
          onReassignStaff={() =>
            setReassignTarget({
              shiftId: overview.shiftId,
              shiftName: overview.shiftName,
              roomLab: overview.roomLab,
              shiftStatus: overview.status,
              courseId: overview.courseId,
              semesterId: overview.semesterId ?? undefined,
              startTime: overview.startTime,
              endTime: overview.endTime,
              proctorUserId: overview.proctorUserId,
              proctorName: overview.proctorName,
              examinerUserId: overview.examinerUserId,
              examinerName: overview.examinerName,
            })
          }
          onUnsuspendStudent={
            canUnsuspendTickets && !overview.isGradesPublished
              ? (student) =>
                  setUnsuspendTarget({
                    ticketId: student.ticketId,
                    studentCode: student.studentCode,
                    fullName: student.fullName,
                    seatNumber: student.seatNumber,
                    suspensionReason: student.overrideReason,
                    canReopenForExam: normalizedShiftStatus === 'in_progress',
                  })
              : undefined
          }
          onSuspendStudent={
            canSuspendTickets &&
            !overview.isGradesPublished &&
            (normalizedShiftStatus === 'in_progress' || normalizedShiftStatus === 'completed')
              ? (student) =>
                  setSuspendTarget({
                    ticketId: student.ticketId,
                    studentCode: student.studentCode,
                    fullName: student.fullName,
                    seatNumber: student.seatNumber,
                    violationCount: student.violationCount,
                  })
              : undefined
          }
        />
      ) : null}

      <section className={cn(eoUi.card, 'flex flex-col gap-3 px-4 py-3 lg:flex-row lg:items-center lg:justify-between')}>
        <div className="flex flex-wrap items-center gap-2 text-xs">
          {(
            [
              ['Tổng vé', attendance?.assignedTicketsCount ?? 0, 'text-[#0F2854]', 'bg-[#4988C4]'],
              [
                'Điểm danh',
                attendance?.checkedInCount ?? 0,
                (attendance?.checkedInCount ?? 0) > 0 ? 'text-teal-700' : 'text-[#0F2854]',
                'bg-teal-600',
              ],
              [
                'Đang thi',
                attendance?.inProgressCount ?? 0,
                (attendance?.inProgressCount ?? 0) > 0 ? 'text-emerald-700' : 'text-[#0F2854]',
                'bg-emerald-600',
              ],
              ['Đã nhận', deliverySnapshot?.receivedCount ?? '—', 'text-[#1C4D8D]', 'bg-[#1C4D8D]'],
              [
                'Đình chỉ',
                attendance?.suspendedCount ?? 0,
                (attendance?.suspendedCount ?? 0) > 0 ? 'text-rose-700' : 'text-[#0F2854]',
                'bg-rose-600',
              ],
            ] as const
          ).map(([label, value, colorClass, dotClass]) => (
            <span
              key={label}
              className="inline-flex items-center gap-1.5 rounded-xl border-[1.5px] border-[#76A3D0] bg-[#F4F9FD] px-2.5 py-1.5"
            >
              <span className={cn('size-2 rounded-full', dotClass)} aria-hidden="true" />
              <span className="font-medium text-[#416084]">{label}</span>
              <strong className={cn('text-sm font-bold tabular-nums', colorClass)}>{value}</strong>
            </span>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div
            role="group"
            aria-label="Lọc sơ đồ ghế"
            className="inline-flex min-w-0 flex-wrap items-center gap-1 rounded-xl border-[1.5px] border-[#76A3D0] bg-[#DFEEFC] p-1"
          >
            {(
              [
                ['all', 'Tất cả'],
                ['in_progress', 'Đang thi'],
                ['flagged', 'Vi phạm / Đình chỉ'],
                ['byod', 'Đã gắn máy'],
              ] as const
            ).map(([filterKey, filterLabel]) => {
              const active = seatFilter === filterKey
              return (
                <button
                  key={filterKey}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setSeatFilter(filterKey)}
                  className={cn(
                    'inline-flex items-center gap-1 rounded-lg px-3 py-1 text-xs whitespace-nowrap transition-[background-color,color,box-shadow,transform] duration-150 active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1C4D8D] motion-reduce:transform-none motion-reduce:transition-none',
                    active
                      ? 'bg-[#1C4D8D] font-semibold text-white shadow-xs'
                      : 'font-medium text-[#314C70] hover:bg-white hover:text-[#0F2854]',
                  )}
                >
                  {filterLabel}
                </button>
              )
            })}
          </div>
        </div>
      </section>

      <section className="grid items-start gap-4 xl:grid-cols-[minmax(0,1.68fr)_minmax(0,1fr)]">
        <div className={eoUi.card}>
          <div className={cn(eoUi.cardHeader, 'flex min-h-[52px] items-center justify-between gap-2 px-4 py-2.5')}>
            <div className="flex min-w-0 items-center gap-2">
              <h2 className="text-sm font-bold text-[#0F2854]">Sơ đồ ghế ({attendance?.totalSeats ?? 24} chỗ)</h2>
              <span className="hidden text-xs text-[#314D70] sm:inline">
                · Chọn ghế để xem ảnh, mở khóa BYOD hoặc xử lý kỷ luật
              </span>
            </div>
            <span className={eoUi.pillBrand}>{filteredSeats.length} ghế</span>
          </div>
          <div
            key={seatFilter}
            className="eo-panel-swap grid gap-2.5 bg-[#DFECF9]/80 p-3.5 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-4 2xl:grid-cols-6"
          >
            {filteredSeats.map((seat) => {
              const liveViolations = Math.max(
                seat.violationCount ?? 0,
                seat.ticketId ? (liveViolationCountByTicket.get(seat.ticketId) ?? 0) : 0,
              )
              const statusUpper = (seat.status || 'SCHEDULED').trim().toUpperCase()
              const hardLocked = isSeatHardLocked(seat)
              const hasNoAnswers = Boolean(seat.ticketId && noAnswerTicketIds.has(seat.ticketId))
              const ticketStatusMeta = getSeatDisplayStatusMeta(seat, hasNoAnswers, deliverySnapshot)
              const isFlagged =
                seat.isSuspended || liveViolations > 0 || (statusUpper === 'LOCKED' && !hardLocked)
              const isSelected = selectedSeat?.seatNumber === seat.seatNumber
              const isAbsent = !seat.isOccupied || statusUpper === 'SCHEDULED'
              const dotClass = isFlagged
                ? 'bg-rose-600'
                : statusUpper === 'IN_PROGRESS'
                  ? 'eo-live-ring bg-emerald-600 text-emerald-600'
                  : statusUpper === 'SUBMITTED' ||
                      statusUpper === 'AI_GRADED' ||
                      statusUpper === 'AUDITED' ||
                      statusUpper === 'PUBLISHED' ||
                      (statusUpper === 'LOCKED' && hardLocked)
                    ? 'bg-[#1C4D8D]'
                    : 'bg-[#8DA6C2]'

              return (
                <button
                  key={seat.seatNumber}
                  type="button"
                  aria-pressed={isSelected}
                  onClick={() => {
                    setSelectedSeatNumber(seat.seatNumber)
                    setInspectorMode('seat')
                  }}
                  className={cn(
                    'flex min-w-0 flex-col justify-between gap-1 rounded-xl border-[1.5px] p-2.5 text-left transition-[border-color,background-color,box-shadow,transform] duration-150 active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1C4D8D] motion-reduce:transform-none motion-reduce:transition-none',
                    isFlagged
                      ? 'border-rose-400 bg-rose-50/85 hover:border-rose-500'
                      : isAbsent
                        ? 'border-dashed border-[#74A0CB] bg-[#F4F9FD]/95 opacity-90 hover:border-[#1C4D8D]'
                        : 'border-[#6897C8] bg-white shadow-[0_2px_6px_rgba(15,40,84,0.06)] hover:border-[#1C4D8D] hover:shadow-[0_6px_14px_-4px_rgba(28,77,141,0.18)]',
                    isSelected &&
                      (isFlagged
                        ? 'border-[#1C4D8D] bg-rose-50 ring-2 ring-[#1C4D8D]/28'
                        : 'border-[#1C4D8D] bg-[#E3F1FD] ring-2 ring-[#1C4D8D]/28'),
                  )}
                >
                  <div className="flex w-full items-center justify-between gap-1">
                    <span className="text-xs font-semibold text-[#0F2854] tabular-nums">
                      #{String(seat.seatNumber).padStart(2, '0')}
                    </span>
                    {liveViolations > 0 ? (
                      <span className="rounded-md bg-rose-600 px-1.5 py-0.5 font-mono text-[10px] leading-none font-semibold text-white">
                        VP:{liveViolations}
                      </span>
                    ) : (
                      <span className={cn('size-2 rounded-full', dotClass)} aria-hidden="true" />
                    )}
                  </div>
                  <p className="truncate font-mono text-[11.5px] font-medium text-[#0F2854]">
                    {seat.studentCode || seat.studentId || 'Trống'}
                  </p>
                  <p className="truncate text-[11px] font-medium text-[#2B476B]">{seat.fullName || '—'}</p>
                  <div className="mt-1 flex w-full min-w-0 items-center justify-between gap-1.5 border-t border-[#8AB4DC] pt-1.5 text-[11px]">
                    <span
                      title={ticketStatusMeta.label}
                      className={cn(
                        'min-w-0 truncate',
                        isFlagged ? 'font-semibold text-rose-700' : 'font-medium text-[#314D70]',
                      )}
                    >
                      {ticketStatusMeta.label}
                    </span>
                    <span className="inline-flex shrink-0 items-center gap-1.5 text-[#314D70]">
                      {seat.isOccupied ? (
                        <span
                          title={
                            seat.hasCheckInPhoto
                              ? 'Đã chụp ảnh đối chiếu'
                              : 'Chưa có ảnh đối chiếu'
                          }
                          aria-label={
                            seat.hasCheckInPhoto
                              ? 'Đã chụp ảnh đối chiếu'
                              : 'Chưa có ảnh đối chiếu'
                          }
                          className={cn(
                            'inline-flex items-center gap-0.5 text-[11px] font-medium',
                            seat.hasCheckInPhoto ? 'text-[#126E57]' : 'text-[#314D70]',
                          )}
                        >
                          <Camera className="size-3 shrink-0" aria-hidden="true" />
                          <span className="sr-only">
                            {seat.hasCheckInPhoto ? 'Đã chụp ảnh' : 'Chưa có ảnh'}
                          </span>
                        </span>
                      ) : null}
                      <span
                        title={seat.deviceId ? 'Thiết bị BYOD đã gắn' : 'Chưa gắn thiết bị'}
                        className="inline-flex items-center"
                      >
                        <Laptop
                          className={cn(
                            'size-3',
                            seat.deviceId ? 'text-[#1C4D8D]' : 'text-[#8AB4DC]',
                          )}
                          aria-hidden="true"
                        />
                        <span className="sr-only">
                          {seat.deviceId ? 'Đã gắn thiết bị' : 'Chưa gắn thiết bị'}
                        </span>
                      </span>
                    </span>
                  </div>
                </button>
              )
            })}
            {loading && filteredSeats.length === 0 ? (
              <div className="col-span-full flex items-center justify-center gap-2 py-8 text-sm font-medium text-[#314D70]">
                <LoaderCircle className="size-4 animate-spin text-[#1C4D8D]" aria-hidden="true" />
                Đang tải sơ đồ ghế phòng thi…
              </div>
            ) : !loading && filteredSeats.length === 0 ? (
              <div className="col-span-full">
                <EmptyState
                  compact
                  icon={ScanSearch}
                  title={seats.length === 0 ? 'Chưa có dữ liệu ghế' : 'Không có ghế phù hợp bộ lọc'}
                  description={
                    seats.length === 0
                      ? 'Ca thi chưa có dữ liệu điểm danh.'
                      : 'Thử chuyển về bộ lọc "Tất cả" để xem toàn bộ sơ đồ ghế.'
                  }
                />
              </div>
            ) : null}
          </div>
        </div>

        <aside aria-label="Chi tiết ghế đang chọn" className={cn(eoUi.card, 'xl:sticky xl:top-20')}>
          <div className={cn(eoUi.cardHeader, 'flex min-h-[52px] items-center justify-between gap-2 px-4 py-2.5')}>
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <h3 className="truncate text-sm font-semibold text-[#0F2854]">
                {inspectorMode === 'alerts'
                  ? 'Cảnh báo toàn phòng'
                  : selectedSeat
                    ? `Ghế #${String(selectedSeat.seatNumber).padStart(2, '0')} · ${selectedSeat.studentCode || selectedSeat.studentId || 'Chưa cấp vé'}`
                    : 'Chi tiết ghế'}
              </h3>
              {inspectorMode === 'seat' && selectedSeat ? (
                <span
                  className={
                    getSeatDisplayStatusMeta(
                      selectedSeat,
                      Boolean(selectedSeat.ticketId && noAnswerTicketIds.has(selectedSeat.ticketId)),
                      deliverySnapshot,
                    ).chipClass
                  }
                >
                  {
                    getSeatDisplayStatusMeta(
                      selectedSeat,
                      Boolean(selectedSeat.ticketId && noAnswerTicketIds.has(selectedSeat.ticketId)),
                      deliverySnapshot,
                    ).label
                  }
                </span>
              ) : inspectorMode === 'alerts' ? (
                <span className={mergedLogs.length > 0 ? eoUi.pillDanger : eoUi.pillNeutral}>
                  {mergedLogs.length} sự kiện
                </span>
              ) : null}
            </div>
            <button
              type="button"
              onClick={() => setInspectorMode((mode) => (mode === 'seat' ? 'alerts' : 'seat'))}
              className={cn(eoUi.btnOutline, 'h-8 shrink-0 px-2.5 text-xs')}
            >
              {inspectorMode === 'seat'
                ? `Cảnh báo phòng (${mergedLogs.length})`
                : 'Về chi tiết ghế'}
            </button>
          </div>

          <div
            key={inspectorMode === 'alerts' ? 'alerts' : `seat-${selectedSeat?.seatNumber ?? 'none'}`}
            className="eo-step-enter"
          >
            {inspectorMode === 'alerts' ? (
            <div className="divide-y divide-[#E2EEF7] p-1">
              {mergedLogs.length === 0 ? (
                <div className="p-5">
                  <EmptyState
                    compact
                    icon={ShieldAlert}
                    title="Chưa có cảnh báo"
                    description="Phòng thi chưa ghi nhận vi phạm nào."
                  />
                </div>
              ) : (
                mergedLogs.slice(0, 8).map((log) => (
                  <div
                    key={log.clientEventId || log.id}
                    className="flex items-center justify-between gap-2 px-3.5 py-2.5"
                  >
                    <div className="min-w-0">
                      <p className="truncate text-xs font-semibold text-[#0F2854]">
                        {log.studentCode} · {formatAntiCheatEventLabel(log.eventType)}
                      </p>
                      <p className="mt-0.5 text-xs text-[#314D70] tabular-nums">
                        Lần {log.violationCount} · {new Date(log.occurredAt).toLocaleTimeString('vi-VN')}
                      </p>
                    </div>
                    <span
                      className={
                        log.severity.toUpperCase() === 'HIGH' || log.severity.toUpperCase() === 'CRITICAL'
                          ? eoUi.pillDanger
                          : eoUi.pillWarning
                      }
                    >
                      {formatSeverityLabel(log.severity)}
                    </span>
                  </div>
                ))
              )}
            </div>
          ) : selectedSeat ? (
            (() => {
              const liveViolations = Math.max(
                selectedSeat.violationCount ?? 0,
                selectedSeat.ticketId
                  ? (liveViolationCountByTicket.get(selectedSeat.ticketId) ?? 0)
                  : 0,
              )
              const statusUpper = (selectedSeat.status || 'SCHEDULED').toUpperCase()
              const isShiftActive = normalizedShiftStatus === 'in_progress'
              const seatHardLocked = isSeatHardLocked(selectedSeat)
              const deviceBlock = recovery?.shiftId !== shiftId || !recovery.blockedDevices
                ? 'Chưa xác minh được dữ liệu trên máy thi.'
                : selectedSeat.ticketId && recovery.blockedDevices.has(selectedSeat.ticketId)
                  ? 'Chưa thể đổi máy. Cần đối soát dữ liệu hoặc lượt ghi âm trên máy cũ.'
                  : ''
              const canUnlock = Boolean(
                isShiftActive &&
                  selectedSeat.ticketId &&
                  selectedSeat.deviceId &&
                  !selectedSeat.isSuspended &&
                  !seatHardLocked &&
                  !NON_UNLOCKABLE_TICKET_STATUSES.has(statusUpper),
              )
              const canSuspend = Boolean(
                (isShiftActive ||
                  (normalizedShiftStatus === 'completed' && statusUpper === 'LOCKED')) &&
                  !overview?.isGradesPublished &&
                  canSuspendTickets &&
                  selectedSeat.ticketId &&
                  !selectedSeat.isSuspended &&
                  !seatHardLocked &&
                  !NON_SUSPENDABLE_TICKET_STATUSES.has(statusUpper),
              )
              const canIssueEmergencyExit = Boolean(
                normalizedShiftStatus !== 'cancelled' &&
                  selectedSeat.ticketId &&
                  selectedSeat.deviceId &&
                  !seatHardLocked &&
                  !NON_UNLOCKABLE_TICKET_STATUSES.has(statusUpper),
              )
              const canUnsuspendSeat = Boolean(
                canUnsuspendTickets &&
                  selectedSeat.ticketId &&
                  selectedSeat.isSuspended &&
                  !seatHardLocked &&
                  !overview?.isGradesPublished,
              )
              const canViewCheckInPhoto = Boolean(
                selectedSeat.ticketId && selectedSeat.hasCheckInPhoto,
              )
              const formattedSuspensionReason = formatSuspensionReason(selectedSeat.suspensionReason)

              return (
                <div className="space-y-4 p-4">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex min-w-0 items-center gap-3">
                      <div className="flex size-11 shrink-0 items-center justify-center rounded-xl border border-[#4988C4]/25 bg-[#F5F9FE] text-[#314D70]">
                        <Camera
                          className={cn(
                            'size-5',
                            selectedSeat.hasCheckInPhoto ? 'text-[#126E57]' : 'text-[#3A5A80]',
                          )}
                          aria-hidden="true"
                        />
                      </div>
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <p className="truncate text-sm font-semibold text-[#0F2854]">
                            {selectedSeat.fullName || 'Chưa gán thí sinh'}
                          </p>
                          <span
                            className={
                              selectedSeat.hasCheckInPhoto ? eoUi.pillSuccess : eoUi.pillNeutral
                            }
                          >
                            {selectedSeat.hasCheckInPhoto ? 'Đã xác thực ảnh' : 'Chưa chụp ảnh đối chiếu'}
                          </span>
                        </div>
                        <p className="mt-0.5 truncate text-xs text-[#314D70]">
                          Mã đề:{' '}
                          <span className="font-mono font-medium text-[#0F2854]">
                            {selectedSeat.examCode || '—'}
                          </span>
                        </p>
                        <p
                          className="mt-0.5 flex items-center gap-1 truncate font-mono text-[11px] text-[#314D70]"
                          title={selectedSeat.deviceId ?? undefined}
                        >
                          <Laptop className="size-3 shrink-0 text-[#1C4D8D]" />
                          {formatDeviceShort(selectedSeat.deviceId)}
                        </p>
                      </div>
                    </div>
                    {canViewCheckInPhoto ? (
                      <button
                        type="button"
                        onClick={() =>
                          setPhotoTarget({
                            ticketId: selectedSeat.ticketId!,
                            studentCode: selectedSeat.studentCode || selectedSeat.studentId,
                            fullName: selectedSeat.fullName,
                            seatNumber: selectedSeat.seatNumber,
                            capturedAtUtc: selectedSeat.checkInPhotoCapturedAtUtc ?? null,
                          })
                        }
                        className={cn(eoUi.btnOutline, 'h-8 shrink-0 px-2.5 text-xs')}
                      >
                        <Camera className="size-3.5" /> Xem ảnh
                      </button>
                    ) : null}
                  </div>

                  {selectedSeat.isSuspended && formattedSuspensionReason ? (
                    <div className="rounded-xl border border-rose-500/30 bg-[#FDF0F2] px-3 py-2.5 text-xs font-medium text-[#B8344B]">
                      {formattedSuspensionReason}
                    </div>
                  ) : null}

                  <div className="rounded-xl border-[1.5px] border-[#7EAAD6] bg-[#F4F9FD] p-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-[#0F2854]">
                        Cảnh báo của ghế này
                      </span>
                      <span className={liveViolations > 0 ? eoUi.pillDanger : eoUi.pillNeutral}>
                        VP: {liveViolations}
                      </span>
                    </div>
                    {selectedSeatLogs.length > 0 ? (
                      <ul className="mt-2 space-y-1.5">
                        {selectedSeatLogs.map((log) => (
                          <li
                            key={log.clientEventId || log.id}
                            className="flex items-center justify-between gap-2 text-xs"
                          >
                            <span className="truncate text-[#223E66]">
                              <span className="font-mono font-semibold text-[#B8344B]">
                                {new Date(log.occurredAt).toLocaleTimeString('vi-VN', {
                                  hour: '2-digit',
                                  minute: '2-digit',
                                })}
                              </span>{' '}
                              · {formatAntiCheatEventLabel(log.eventType)}
                            </span>
                            <span className="shrink-0 text-[11px] font-medium text-[#314D70]">
                              {formatSeverityLabel(log.severity)}
                            </span>
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p className="mt-1.5 text-xs text-[#314D70]">
                        Chưa ghi nhận cảnh báo vi phạm trên ghế này.
                      </p>
                    )}
                  </div>

                  {canUnlock || canIssueEmergencyExit ? (
                    <div className="space-y-2">
                      <p className="text-xs font-medium text-[#314D70]">Hỗ trợ thiết bị BYOD</p>
                      {canUnlock && deviceBlock && (
                        <p className="text-xs text-amber-800">{deviceBlock}</p>
                      )}
                      {canUnlock ? (
                        <button
                          type="button"
                          disabled={Boolean(deviceBlock)}
                          onClick={() =>
                            setUnlockTarget({
                              ticketId: selectedSeat.ticketId!,
                              studentCode:
                                selectedSeat.studentCode || selectedSeat.studentId || 'Thí sinh',
                              fullName: selectedSeat.fullName,
                              seatNumber: selectedSeat.seatNumber,
                              deviceId: selectedSeat.deviceId,
                              deviceUnlockCount: selectedSeat.deviceUnlockCount,
                            })
                          }
                          className={cn(eoUi.btnOutline, 'w-full justify-start text-xs')}
                        >
                          <KeyRound className="size-3.5 text-[#1C4D8D]" /> Mở khóa máy
                        </button>
                      ) : null}
                      {canIssueEmergencyExit ? (
                        <button
                          type="button"
                          onClick={() =>
                            setEmergencyExitTarget({
                              ticketId: selectedSeat.ticketId!,
                              studentCode:
                                selectedSeat.studentCode || selectedSeat.studentId || 'Thí sinh',
                              fullName: selectedSeat.fullName,
                              seatNumber: selectedSeat.seatNumber,
                              deviceId: selectedSeat.deviceId,
                            })
                          }
                          className={cn(eoUi.btnOutline, 'w-full justify-start text-xs')}
                        >
                          <LogOut className="size-3.5 text-[#8A5307]" /> Cấp mã thoát khẩn cấp
                        </button>
                      ) : null}
                    </div>
                  ) : null}

                  {canSuspend || canUnsuspendSeat ? (
                    <div className="space-y-2 border-t-[1.5px] border-[#8AB4DC] pt-3">
                      <p className="text-xs font-medium text-rose-700">Kỷ luật phòng thi</p>
                      {canSuspend ? (
                        <button
                          type="button"
                          onClick={() =>
                            setSuspendTarget({
                              ticketId: selectedSeat.ticketId!,
                              studentCode:
                                selectedSeat.studentCode || selectedSeat.studentId || 'Thí sinh',
                              fullName: selectedSeat.fullName,
                              seatNumber: selectedSeat.seatNumber,
                              violationCount: liveViolations,
                            })
                          }
                          className={cn(eoUi.btnDangerSoft, 'w-full text-xs')}
                        >
                          <Ban className="size-3.5" /> Đình chỉ thi
                        </button>
                      ) : null}
                      {canUnsuspendSeat ? (
                        <button
                          type="button"
                          onClick={() =>
                            setUnsuspendTarget({
                              ticketId: selectedSeat.ticketId!,
                              studentCode:
                                selectedSeat.studentCode || selectedSeat.studentId || 'Thí sinh',
                              fullName: selectedSeat.fullName,
                              seatNumber: selectedSeat.seatNumber,
                              suspensionReason: selectedSeat.suspensionReason,
                              canReopenForExam: isShiftActive,
                            })
                          }
                          className={cn(eoUi.btnOutline, 'w-full text-xs')}
                        >
                          <RotateCcw className="size-3.5" /> Gỡ đình chỉ
                        </button>
                      ) : null}
                    </div>
                  ) : null}
                </div>
              )
            })()
          ) : (
            <div className="p-5">
              <EmptyState
                compact
                icon={ScanSearch}
                title="Chưa chọn ghế"
                description="Chọn một ghế trên sơ đồ bên trái để xem chi tiết."
              />
            </div>
          )}
          </div>
        </aside>
      </section>

      <section className={eoUi.card}>
        <div className={cn(eoUi.cardHeader, 'flex items-center justify-between gap-2')}>
          <div>
            <h2 className={eoUi.cardTitle}>Nhật ký cảnh báo quy chế</h2>
            <p className={eoUi.cardHint}>
              Tự động cập nhật trực tiếp mọi cảnh báo vi phạm phát sinh trong ca thi.
            </p>
          </div>
          <span className={mergedLogs.length > 0 ? eoUi.pillDanger : eoUi.pillNeutral}>
            {mergedLogs.length} sự kiện
          </span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[760px] text-left text-sm">
            <thead className={eoUi.tableHead}>
              <tr>
                <th className="px-5 py-3">Sinh viên</th>
                <th className="px-5 py-3">Sự kiện</th>
                <th className="px-5 py-3">Mức độ</th>
                <th className="px-5 py-3">Lần vi phạm</th>
                <th className="px-5 py-3">Chi tiết</th>
                <th className="px-5 py-3">Thời điểm</th>
              </tr>
            </thead>
            <tbody className={eoUi.tableBody}>
              {mergedLogs.map((log) => {
                const severityUpper = log.severity.toUpperCase()
                const isSevere = severityUpper === 'HIGH' || severityUpper === 'CRITICAL'
                return (
                  <tr
                    key={log.clientEventId || log.id}
                    className={cn(eoUi.tableRow, isSevere && 'bg-[#FFF5F6]')}
                  >
                    <td className="px-5 py-3 font-semibold text-[#0F2854]">
                      {log.studentCode} · {log.studentName}
                    </td>
                    <td className="px-5 py-3 text-xs font-medium text-[#314C70]">
                      {formatAntiCheatEventLabel(log.eventType)}
                    </td>
                    <td className="px-5 py-3">
                      <span className={isSevere ? eoUi.pillDanger : eoUi.pillBrand}>
                        {formatSeverityLabel(log.severity)}
                      </span>
                    </td>
                    <td className="px-5 py-3 font-mono text-xs font-semibold text-[#0F2854] tabular-nums">
                      {log.violationCount}
                    </td>
                    <td
                      className="max-w-[320px] truncate px-5 py-3 text-xs text-[#314C70]"
                      title={log.details ?? ''}
                    >
                      {log.details || '—'}
                    </td>
                    <td className="px-5 py-3 whitespace-nowrap text-xs text-[#314D70] tabular-nums">
                      {new Date(log.occurredAt).toLocaleString('vi-VN')}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
        {loading && mergedLogs.length === 0 ? (
          <div className="flex items-center justify-center gap-2 p-6 text-sm font-medium text-[#314C70]">
            <LoaderCircle className="size-4 animate-spin text-[#1C4D8D]" aria-hidden="true" />
            Đang tải nhật ký cảnh báo quy chế…
          </div>
        ) : !loading && mergedLogs.length === 0 ? (
          <div className="p-5">
            <EmptyState
              compact
              icon={ShieldAlert}
              title="Chưa có cảnh báo vi phạm"
              description="Ca thi chưa ghi nhận sự kiện vi phạm quy chế nào."
            />
          </div>
        ) : null}
      </section>

      <section className={eoUi.card}>
        <div className={cn(eoUi.cardHeader, 'flex items-center justify-between gap-2')}>
          <div>
            <h2 className={eoUi.cardTitle}>Kết quả chấm &amp; hậu kiểm</h2>
            <p className={eoUi.cardHint}>Chế độ chỉ đọc dành cho Cán bộ Khảo thí.</p>
          </div>
          <span className={eoUi.pillNeutral}>{evidence.length} bài</span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[760px] text-left text-sm">
            <thead className={eoUi.tableHead}>
              <tr>
                <th className="px-5 py-3">Sinh viên</th>
                <th className="px-5 py-3">Ghế</th>
                <th className="px-5 py-3">Điểm AI</th>
                <th className="px-5 py-3">Độ tin cậy</th>
                <th className="px-5 py-3">Trạng thái</th>
              </tr>
            </thead>
            <tbody className={eoUi.tableBody}>
              {evidence.map((item) => {
                const displayedAiScore = item.ticketTotalAiScore ?? item.aiScore
                return (
                  <tr key={`${item.ticketId}-${item.questionId ?? 'summary'}`} className={eoUi.tableRow}>
                    <td className="px-5 py-3 font-semibold text-[#0F2854]">
                      {item.studentCode} · {item.fullName}
                    </td>
                    <td className="px-5 py-3 font-medium text-[#314C70] tabular-nums">
                      #{item.seatNumber}
                    </td>
                    <td className="px-5 py-3 font-mono font-medium text-[#314C70] tabular-nums">
                      {formatScoreDisplay(displayedAiScore)}
                    </td>
                    <td className="px-5 py-3 font-mono font-medium text-[#314C70] tabular-nums">
                      {formatConfidencePercent(item.confidenceScore)}
                    </td>
                    <td className="px-5 py-3">
                      {item.isSuspicious ? (
                        <span className={eoUi.pillDanger}>Nghi ngờ</span>
                      ) : (
                        <span className={eoUi.pillSuccess}>Bình thường</span>
                      )}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
        {loading && evidence.length === 0 ? (
          <div className="flex items-center justify-center gap-2 p-6 text-sm font-medium text-[#314C70]">
            <LoaderCircle className="size-4 animate-spin text-[#1C4D8D]" aria-hidden="true" />
            Đang tải kết quả chấm &amp; hậu kiểm…
          </div>
        ) : !loading && evidence.length === 0 ? (
          <div className="p-5">
            <EmptyState
              compact
              icon={FileBarChart2}
              title="Chưa có dữ liệu hậu kiểm"
              description={
                ACTIVE_SHIFT_EVIDENCE_SKIP_STATUSES.has(normalizedShiftStatus)
                  ? 'Kết quả chấm và hậu kiểm sẽ được tải sau khi ca thi kết thúc.'
                  : 'Chưa có kết quả chấm bài cho ca thi này.'
              }
            />
          </div>
        ) : null}
      </section>

      <UnlockDeviceDialog
        key={unlockTarget?.ticketId ?? 'unlock-closed'}
        open={Boolean(unlockTarget)}
        target={unlockTarget}
        onClose={() => setUnlockTarget(null)}
        onUnlocked={() => void load()}
      />

      <SuspendTicketDialog
        key={suspendTarget?.ticketId ?? 'suspend-closed'}
        open={Boolean(suspendTarget)}
        target={suspendTarget}
        onClose={() => setSuspendTarget(null)}
        onSuspended={() => void load()}
      />

      <EmergencyExitChallengeDialog
        key={emergencyExitTarget?.ticketId ?? 'emergency-exit-closed'}
        open={Boolean(emergencyExitTarget)}
        target={emergencyExitTarget}
        onClose={() => setEmergencyExitTarget(null)}
      />

      <UnsuspendTicketDialog
        open={Boolean(unsuspendTarget)}
        target={unsuspendTarget}
        onClose={() => setUnsuspendTarget(null)}
        onUnsuspended={() => void load()}
      />

      <ReassignShiftStaffDialog
        open={Boolean(reassignTarget)}
        target={reassignTarget}
        onClose={() => setReassignTarget(null)}
        onReassigned={() => void load()}
      />

      <TicketCheckInPhotoDialog
        key={photoTarget?.ticketId ?? 'eo-photo-closed'}
        open={Boolean(photoTarget)}
        target={photoTarget}
        onClose={() => setPhotoTarget(null)}
      />

      {confirmMarkAbsentOpen ? (
        <ConfirmDialog
          variant="calm"
          tone="warning"
          icon={UserX}
          eyebrow="CHỐT VẮNG THI (0.00Đ)"
          title={`Chốt vắng thi (0đ) cho ${scheduledAbsentSeatsCount} thí sinh?`}
          message={`Hệ thống sẽ ghi nhận 0.00 điểm vắng thi cho ${scheduledAbsentSeatsCount} thí sinh chưa vào phòng sau khi ca thi kết thúc.`}
          confirmLabel="Xác nhận chốt vắng thi"
          cancelLabel="Hủy"
          pending={markAbsentBusy}
          onConfirm={() => void executeMarkAbsent()}
          onCancel={() => !markAbsentBusy && setConfirmMarkAbsentOpen(false)}
        />
      ) : null}

      {confirmShiftAction ? (() => {
        const activeInProgressCount = attendance?.inProgressCount ?? 0
        const isEarlyClose =
          confirmShiftAction === 'completed' &&
          (earlyCloseRemainingMinutes > 0 || activeInProgressCount > 0)
        return (
          <ConfirmDialog
            variant="calm"
            tone={
              confirmShiftAction === 'in_progress'
                ? 'info'
                : isEarlyClose
                  ? 'danger'
                  : 'warning'
            }
            eyebrow={isEarlyClose ? 'CẢNH BÁO KẾT THÚC CA SỚM' : 'ĐIỀU KHIỂN CA THI'}
            title={
              confirmShiftAction === 'in_progress'
                ? 'Bắt đầu ca thi phòng thi này?'
                : isEarlyClose
                  ? 'Kết thúc ca thi khi vẫn còn thí sinh hoặc thời gian?'
                  : 'Kết thúc ca thi hiện tại?'
            }
            message={
              confirmShiftAction === 'in_progress'
                ? 'Ca thi sẽ chuyển sang trạng thái Đang diễn ra và mở đề thi cho các thí sinh đã điểm danh.'
                : isEarlyClose
                  ? `${earlyCloseRemainingMinutes > 0 ? `Ca thi vẫn còn khoảng ${earlyCloseRemainingMinutes} phút mới hết giờ` : 'Ca thi đã đến giờ kết thúc'}${activeInProgressCount > 0 ? ` và đang có ${activeInProgressCount} thí sinh đang làm bài` : ''}. Kết thúc ca sẽ buộc nộp các bài còn lại nếu máy chủ cho phép. Câu chưa trả lời được tính 0 điểm. Không thể mở lại ca thi.`
                  : 'Ca thi sẽ chuyển sang trạng thái Đã kết thúc để chuyển sang bước hậu kiểm và công bố điểm.'
            }
            confirmLabel={
              confirmShiftAction === 'in_progress' ? 'Xác nhận bắt đầu' : 'Xác nhận kết thúc'
            }
            cancelLabel="Hủy"
            pending={statusBusy}
            onConfirm={() => void executeShiftStatusChange()}
            onCancel={() => !statusBusy && setConfirmShiftAction(null)}
          />
        )
      })() : null}
    </div>
    </DialogScope>
  )
}
