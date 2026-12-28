import { FormDialog } from '@/design/overlays'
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
  LogOut,
  Play,
  RotateCcw,
  ScanSearch,
  FolderOpen,
  RefreshCw,
  ShieldAlert,
  UserX,
} from 'lucide-react'
import { Link, useParams } from 'react-router-dom'
import { proctorService } from '@/services/proctor.service'
import {
  ExamRecoveryPanel,
  type RecoveryBlock,
} from '@/components/official-exams/ExamRecoveryPanel'
import { officialExamService } from '@/services/officialExam.service'
import { useAntiCheatHub } from '@/hooks/useAntiCheatHub'
import type { ShiftAttendanceMonitor } from '@/types/proctor.types'
import type {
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
  formatRoomLabLabel,
  formatSuspensionReason,
} from '@/components/examination-officer/eoFormatters'
import { extractMf04ErrorCode } from '@/lib/examPreparation'
import { userMessage } from '@/lib/userMessage'

const NON_UNLOCKABLE_TICKET_STATUSES = new Set(['SUBMITTED', 'AI_GRADED', 'AUDITED', 'PUBLISHED'])

const NON_SUSPENDABLE_TICKET_STATUSES = new Set([
  'SCHEDULED',
  'SUBMITTED',
  'AI_GRADED',
  'AUDITED',
  'PUBLISHED',
])
// Trạng thái vé có thể chuyển sang SUBMITTED ngay sau khi Desktop nộp bài.
// Poll ngắn giữ bộ đếm và sơ đồ ghế của Khảo thí đồng bộ với Backend mà
// không phụ thuộc vào lần người dùng bấm "Làm mới".
const EO_MONITOR_POLL_INTERVAL_MS = 3_000
const filters = {
  all: 'Tất cả',
  not_checked_in: 'Chưa điểm danh',
  in_progress: 'Đang thi',
  received: 'Đã nộp bài',
  review: 'Sự cố chờ xử lý',
  flagged: 'SV có cảnh báo',
  locked: 'Máy tự khóa',
  suspended: 'Đình chỉ',
} as const
type SeatFilter = keyof typeof filters
import { RoomMonitorHeader, RoomStatusFilter } from '@/components/official-exams/room/RoomMonitor'
import { RoomSeatGrid } from '@/components/official-exams/room/RoomSeatGrid'
import {
  resolveSeatStatus,
  searchable,
  matchesSeat,
  isAssignedSeat,
  buildRoomSeats,
} from '@/components/official-exams/room/roomStatus'
import {
  StudentInspector,
  StudentHeader,
  MonitoringEventList,
} from '@/components/official-exams/room/StudentInspector'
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

function formatDeviceShort(deviceId?: string | null) {
  if (!deviceId) return 'Chưa gắn thiết bị'
  return deviceId.length > 14 ? `${deviceId.slice(0, 12)}…` : deviceId
}

export function ExaminationOfficerShiftMonitorPage() {
  const { shiftId = '' } = useParams<{ shiftId: string }>()
  const [attendance, setAttendance] = useState<ShiftAttendanceMonitor | null>(null)
  const [overview, setOverview] = useState<ShiftOverview | null>(null)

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
  const [issueTicket, setIssueTicket] = useState<string>()
  const [query, setQuery] = useState('')
  const [showOverviewPanel, setShowOverviewPanel] = useState(false)
  const [confirmShiftAction, setConfirmShiftAction] = useState<OfficialShiftStatusValue | null>(
    null,
  )
  const [earlyCloseRemainingMinutes, setEarlyCloseRemainingMinutes] = useState(0)
  const [statusBusy, setStatusBusy] = useState(false)
  const [environmentPolicyDetails, setEnvironmentPolicyDetails] =
    useState<KioskEnvironmentPolicy | null>(null)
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
    const environmentPolicyRequest =
      typeof officialExamService.getKioskEnvironmentPolicy === 'function'
        ? officialExamService.getKioskEnvironmentPolicy(shiftId)
        : Promise.reject(new Error('Không thể tải chính sách ca thi.'))
    const [attendanceResult, antiCheatResult, environmentPolicyResult, overviewResult] =
      await Promise.allSettled([
        proctorService.getShiftAttendance(shiftId),
        officialExamService.getAntiCheatLogs(shiftId, undefined, controller.signal),
        environmentPolicyRequest,
        typeof officialExamService.getShiftOverview === 'function'
          ? officialExamService.getShiftOverview(shiftId, controller.signal)
          : Promise.resolve(null as ShiftOverview | null),
      ])
    if (epoch !== loadEpochRef.current || controller.signal.aborted) return

    if (attendanceResult.status === 'fulfilled') {
      setAttendance(attendanceResult.value)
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

    if (attendanceResult.status === 'rejected') {
      setError(userMessage(attendanceResult.reason, 'Không tải được dữ liệu giám sát.'))
    } else if (antiCheatResult.status === 'rejected') {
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
        setIssueTicket(undefined)
        setQuery('')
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
  const [recovery, setRecovery] = useState<RecoveryBlock>()
  const deliverySnapshot = recovery?.shiftId === shiftId ? recovery : undefined
  const alertTickets = new Map<string, number>()
  for (const log of mergedLogs)
    if (log.ticketId) alertTickets.set(log.ticketId, (alertTickets.get(log.ticketId) ?? 0) + 1)
  const renderedSeats = useMemo(() => (attendance ? buildRoomSeats(attendance) : []), [attendance])
  const term = searchable(query)
  const seatRows = seats
    .filter(isAssignedSeat)
    .filter((seat) => matchesSeat(seat, term))
    .map((seat) => {
      const id = seat.ticketId
      const meta = resolveSeatStatus(seat, deliverySnapshot)
      const flags: Record<SeatFilter, boolean> = {
        all: true,
        not_checked_in: meta.label === 'Chưa điểm danh',
        in_progress: Boolean(meta.active),
        received: meta.received,
        review: Boolean(id && deliverySnapshot?.forwarded?.has(id)),
        flagged: Boolean((seat.violationCount ?? 0) > 0 || (id && alertTickets.has(id))),
        locked:
          seat.status?.toUpperCase() === 'LOCKED' && !isSeatHardLocked(seat) && !seat.isSuspended,
        suspended: meta.suspended,
      }
      return { seat, flags }
    })
  const filteredSeats = seatRows.filter((row) => row.flags[seatFilter]).map((row) => row.seat)
  const matches = new Set(filteredSeats.map((seat) => seat.seatNumber))
  const selectedSeat = (() => {
    const pool = filteredSeats
    if (pool.length === 0) return null
    if (selectedSeatNumber !== null) {
      const explicit = pool.find((seat) => seat.seatNumber === selectedSeatNumber)
      if (explicit) return explicit
    }
    const waiting = pool.find(
      (seat) => seat.ticketId && deliverySnapshot?.forwarded?.has(seat.ticketId),
    )
    if (waiting) return waiting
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
  })()

  const selectedSeatLogs = selectedSeat?.ticketId
    ? mergedLogs.filter((log) => log.ticketId === selectedSeat.ticketId)
    : []

  const normalizedShiftStatus = (attendance?.shiftStatus ?? '').trim().toLowerCase()

  const closeBlock = recovery?.shiftId === shiftId ? recovery.reason : 'Đang đối soát bài nộp…'

  const handleRecovery = useCallback((snapshot: RecoveryBlock) => {
    if (snapshot.shiftId !== activeShiftIdRef.current) return
    setRecovery(snapshot)
    if (snapshot.reason) setConfirmShiftAction((action) => (action === 'completed' ? null : action))
    setUnlockTarget((target) => {
      if (!target) return null
      if (!snapshot.blockedDevices) return target
      return snapshot.blockedDevices.has(target.ticketId) ? null : target
    })
  }, [])

  useEffect(() => {
    if (!shiftId || normalizedShiftStatus !== 'in_progress') return
    const refreshIfVisible = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return
      const currentShiftId = activeShiftIdRef.current
      if (currentShiftId) {
        void refreshAttendanceQuietly(currentShiftId)
      }
    }
    const intervalId = window.setInterval(refreshIfVisible, EO_MONITOR_POLL_INTERVAL_MS)
    window.addEventListener('focus', refreshIfVisible)
    window.addEventListener('online', refreshIfVisible)
    document.addEventListener('visibilitychange', refreshIfVisible)
    return () => {
      window.clearInterval(intervalId)
      window.removeEventListener('focus', refreshIfVisible)
      window.removeEventListener('online', refreshIfVisible)
      document.removeEventListener('visibilitychange', refreshIfVisible)
    }
  }, [normalizedShiftStatus, refreshAttendanceQuietly, shiftId])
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
      toast.success(result.message || `Đã chốt vắng thi (0đ) cho ${result.markedCount} thí sinh.`)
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
      <div className="space-y-2">
        <RoomMonitorHeader
          id="officer-shift-title"
          title={attendance?.shiftName || 'Giám sát phòng thi'}
          room={attendance ? formatRoomLabLabel(attendance.roomLab) : ''}
          start={attendance?.startTime}
          end={attendance?.endTime}
          status={normalizedShiftStatus}
          interrupted={['offline', 'reconnecting'].includes(antiCheatHub.status)}
          expandStaff
          readableCountdown
          back={
            <Link
              to="/examination-officer/monitor"
              className={cn(eoUi.btnOutline, 'size-9 shrink-0 p-0')}
              aria-label="Danh sách ca"
            >
              <ArrowLeft className="size-4" />
            </Link>
          }
          actions={
            <>
              <button
                type="button"
                aria-haspopup="dialog"
                onClick={() => setShowOverviewPanel(true)}
                className={eoUi.btnOutline}
              >
                <FolderOpen className="size-3.5" aria-hidden="true" /> Hồ sơ ca thi
              </button>
              <button
                type="button"
                onClick={() => void load()}
                disabled={loading}
                className={cn(eoUi.btnOutline, 'h-9 px-3 text-xs')}
              >
                <RefreshCw className={loading ? 'size-3.5 animate-spin' : 'size-3.5'} /> Làm mới
              </button>
              {canUpdateShiftStatus && normalizedShiftStatus === 'scheduled' ? (
                <button
                  type="button"
                  onClick={() => setConfirmShiftAction('in_progress')}
                  disabled={statusBusy || Boolean(startShiftDisabledReason)}
                  title={startShiftDisabledReason}
                  className={cn(eoUi.btnPrimary, 'h-9 px-3 text-xs')}
                >
                  <Play className="size-3.5" /> Bắt đầu ca thi
                </button>
              ) : null}
              {canUpdateShiftStatus && normalizedShiftStatus === 'in_progress' ? (
                <span className="ml-1 border-l border-slate-300 pl-2">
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
                    className={cn(eoUi.btnDangerSoft, 'h-9 px-3 text-xs')}
                  >
                    <CheckCircle2 className="size-3.5" /> Kết thúc ca thi
                  </button>
                </span>
              ) : null}
              {canMarkAbsent ? (
                <button
                  type="button"
                  onClick={() => setConfirmMarkAbsentOpen(true)}
                  disabled={markAbsentBusy}
                  className={cn(eoUi.btnOutline, 'h-9 px-3 text-xs')}
                >
                  <UserX className="size-3.5" /> Chốt vắng ({scheduledAbsentSeatsCount})
                </button>
              ) : null}
              {['completed', 'published'].includes(normalizedShiftStatus) && (
                <Link
                  to={`/examination-officer/grades/${shiftId}`}
                  className={cn(eoUi.btnOutline, 'h-9 px-3 text-xs')}
                >
                  <FileBarChart2 className="size-3.5" /> Công bố điểm
                </Link>
              )}
            </>
          }
          staff={
            <>
              {overview?.proctorName && (
                <span>Giám thị: <strong>{overview.proctorName}</strong></span>
              )}
              {overview?.examinerName && (
                <span>Giám khảo: <strong>{overview.examinerName}</strong></span>
              )}
            </>
          }
        >
          <RoomStatusFilter
            items={(Object.keys(filters) as SeatFilter[]).map(
              (key) =>
                [
                  key,
                  filters[key],
                  (key === 'received' || key === 'review') && !deliverySnapshot?.confirmed
                    ? '—'
                    : seatRows.filter((row) => row.flags[key]).length,
                ] as const,
            )}
            value={seatFilter}
            onChange={setSeatFilter}
          />
        </RoomMonitorHeader>

        {error ? (
          <div
            role="alert"
            className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-sm font-medium text-rose-700"
          >
            {error}
          </div>
        ) : null}

        <FormDialog
          open={showOverviewPanel && !suspendTarget && !unsuspendTarget}
          title="Hồ sơ ca thi"
          icon={FolderOpen}
          variant="calm"
          align="center"
          size="6xl"
          maxHeight="h-[min(86dvh,700px)] max-h-[calc(100dvh-3rem)]"
          bodyClassName="space-y-4 bg-slate-50 [scrollbar-gutter:stable] [overflow-anchor:none]"
          onClose={() => setShowOverviewPanel(false)}
        >
          {overview && overview.shiftId === shiftId ? (
            <ShiftOverviewPanel
              overview={overview}
              showOfficerDetails={false}
              monitorOnly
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
            />
          ) : (
            <p role="status" className="text-sm text-slate-600">
              {loading
                ? 'Đang tải hồ sơ ca thi…'
                : 'Chưa tải được hồ sơ ca thi. Vui lòng làm mới để thử lại.'}
            </p>
          )}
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
                    {environmentPolicyDetails.allowMultipleDisplays
                      ? 'Cho phép nhiều màn hình'
                      : 'Chỉ một màn hình'}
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
                      {(environmentPolicyDetails.enableFocusMonitoring ?? true)
                        ? 'Đang bật'
                        : 'Đang tắt'}
                    </p>
                  </div>
                  <div className="rounded-xl border-[1.5px] border-[#649ACE] bg-[#EAF5FC] px-3.5 py-2.5 shadow-[0_2px_6px_rgba(15,40,84,0.08)]">
                    <p className="text-xs font-semibold text-[#1E3E68]">
                      Khóa bàn phím và tổ hợp phím
                    </p>
                    <p className="mt-1 text-sm font-bold text-[#0F2854]">
                      {environmentPolicyDetails.enableKeyboardLockdown ? 'Đang bật' : 'Đang tắt'}
                    </p>
                  </div>
                  <div className="rounded-xl border-[1.5px] border-[#649ACE] bg-[#EAF5FC] px-3.5 py-2.5 shadow-[0_2px_6px_rgba(15,40,84,0.08)]">
                    <p className="text-xs font-semibold text-[#1E3E68]">
                      Kiểm tra trùng thiết bị trong ca
                    </p>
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
        </FormDialog>

        {attendance && attendance.shiftId === shiftId && (
          <ExamRecoveryPanel
            key={shiftId}
            shiftId={shiftId}
            shiftEndTimeUtc={attendance.endTime}
          reloadKey={antiCheatHub.incidentRevision}
            seats={attendance.seats}
            officer
            issueMode
            logs={mergedLogs}
            proctor={{ id: overview?.proctorUserId, name: overview?.proctorName }}
            focusTicket={issueTicket}
            onCloseIssue={() => setIssueTicket(undefined)}
            live={normalizedShiftStatus === 'in_progress'}
            onBlock={handleRecovery}
            onMutated={() => {
              setIssueTicket(undefined)
              window.dispatchEvent(new Event('oes:refresh-incidents'))
              void load()
            }}
          />
        )}
        <section className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(20rem,31%)] lg:items-start">
          <RoomSeatGrid
            seats={renderedSeats}
            selected={selectedSeat?.seatNumber}
            recovery={deliverySnapshot}
            matches={matches}
            query={query}
            onQuery={setQuery}
            filtered={seatFilter !== 'all'}
            reset={() => {
              setSeatFilter('all')
              setQuery('')
            }}
            onSelect={(seat) => {
              if (!matches.has(seat.seatNumber)) {
                setSeatFilter('all')
                setQuery('')
              }
              setSelectedSeatNumber(seat.seatNumber)
            }}

            indicator={(seat) => {
              const n = alertTickets.get(seat.ticketId ?? '') ?? 0
              return {
                pending: deliverySnapshot?.forwarded?.has(seat.ticketId ?? ''),
                icons: n ? (
                  <span className="inline-flex shrink-0 items-center gap-0.5 rounded-full bg-rose-50 px-1 text-rose-700">
                    <ShieldAlert className="size-3" />
                    {n}
                  </span>
                ) : null,
              }
            }}
          />
          <StudentInspector label="Chi tiết ghế đang chọn" fitContent>
            {selectedSeat ? (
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
                const deviceBlock =
                  recovery?.shiftId !== shiftId || !recovery.blockedDevices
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
                const student = overview?.students.find(
                  (item) => item.ticketId === selectedSeat.ticketId,
                )
                const canSuspendFromProfile =
                  student &&
                  !student.isSuspended &&
                  !student.isAbsent &&
                  !student.isLocked &&
                  student.status.toUpperCase() !== 'SCHEDULED' &&
                  overview?.status.toLowerCase() !== 'cancelled' &&
                  (student.isViolationLocked ||
                    (overview?.status.toLowerCase() === 'in_progress' &&
                      student.status.toUpperCase() !== 'PUBLISHED'))
                const canSuspend = Boolean(
                  (isShiftActive ||
                    (normalizedShiftStatus === 'completed' &&
                      (statusUpper === 'LOCKED' || canSuspendFromProfile))) &&
                  !overview?.isGradesPublished &&
                  canSuspendTickets &&
                  selectedSeat.ticketId &&
                  !selectedSeat.isSuspended &&
                  !seatHardLocked &&
                  (!NON_SUSPENDABLE_TICKET_STATUSES.has(statusUpper) || canSuspendFromProfile),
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
                const formattedSuspensionReason = formatSuspensionReason(
                  selectedSeat.suspensionReason,
                )

                const meta = resolveSeatStatus(selectedSeat, deliverySnapshot)
                return (
                  <>
                    {' '}
                    <StudentHeader selectedSeat={selectedSeat} statusMeta={meta} />
                    <div
                      key={selectedSeat.ticketId}
                      className="min-h-0 space-y-3 overflow-y-auto p-3 lg:flex-1"
                    >
                      <div className="flex items-center justify-between">
                        <div className="min-w-0">
                          {!canViewCheckInPhoto && (
                            <span className="text-xs">Chưa chụp ảnh đối chiếu</span>
                          )}
                          <p
                            className="mt-0.5 flex items-center gap-1 truncate font-mono text-[11px] text-[#314D70]"
                            title={selectedSeat.deviceId ?? undefined}
                          >
                            <Laptop className="size-3 shrink-0 text-[#1C4D8D]" />
                            {formatDeviceShort(selectedSeat.deviceId)}
                          </p>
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
                      {meta.received && meta.suspended && (
                        <p className="text-sm font-semibold text-emerald-800">Đã nộp bài.</p>
                      )}
                      {selectedSeat.ticketId &&
                      (deliverySnapshot?.tickets?.get(selectedSeat.ticketId)?.incidents.length ||
                        deliverySnapshot?.attention?.has(selectedSeat.ticketId) ||
                        deliverySnapshot?.pending?.has(selectedSeat.ticketId) ||
                        deliverySnapshot?.forwarded?.has(selectedSeat.ticketId)) ? (
                        <button
                          type="button"
                          className={cn(eoUi.btnOutline, 'w-full')}
                          onClick={() => {
                            setIssueTicket(selectedSeat.ticketId ?? undefined)
                          }}
                        >
                          {deliverySnapshot?.forwarded?.has(selectedSeat.ticketId)
                            ? 'Xem yêu cầu chờ duyệt'
                            : 'Xem sự cố và đối soát'}
                        </button>
                      ) : null}
                      {selectedSeat.isSuspended && formattedSuspensionReason ? (
                        <div className="rounded-xl border border-rose-500/30 bg-[#FDF0F2] px-3 py-2.5 text-xs font-medium text-[#B8344B]">
                          {formattedSuspensionReason}
                        </div>
                      ) : null}
                      <span className={liveViolations > 0 ? eoUi.pillDanger : eoUi.pillNeutral}>
                        Vi phạm: {liveViolations} lần
                      </span>
                      <MonitoringEventList logs={selectedSeatLogs} />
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
                                    selectedSeat.studentCode ||
                                    selectedSeat.studentId ||
                                    'Thí sinh',
                                  fullName: selectedSeat.fullName,
                                  seatNumber: selectedSeat.seatNumber,
                                  deviceId: selectedSeat.deviceId,
                                  deviceUnlockCount: selectedSeat.deviceUnlockCount,
                                  hasStartedExam: Boolean(selectedSeat.examStartedAt),
                                  examStartedAt: selectedSeat.examStartedAt ?? null,
                                  ticketStatus: selectedSeat.status ?? null,
                                  resumeState:
                                    deliverySnapshot?.tickets?.get(selectedSeat.ticketId!)
                                      ?.resumeState ?? null,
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
                                    selectedSeat.studentCode ||
                                    selectedSeat.studentId ||
                                    'Thí sinh',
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
                    </div>
                    {canSuspend || canUnsuspendSeat ? (
                      <div className="shrink-0 space-y-2 border-t border-slate-200 p-3">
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
                  </>
                )
              })()
            ) : (
              <div className="p-5">
                <EmptyState
                  compact
                  icon={ScanSearch}
                  title="Không có ghế phù hợp"
                  description="Thử đổi bộ lọc hoặc từ khóa tìm kiếm."
                />
              </div>
            )}
          </StudentInspector>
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
          showTechnicalDetails={false}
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

        {confirmShiftAction
          ? (() => {
              const activeInProgressCount = attendance?.inProgressCount ?? 0
              const isEarlyClose =
                confirmShiftAction === 'completed' &&
                (earlyCloseRemainingMinutes > 0 || activeInProgressCount > 0)
              return (
                <ConfirmDialog
                  variant="calm"
                  tone={confirmShiftAction === 'in_progress' ? 'info' : 'danger'}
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
            })()
          : null}
      </div>
    </DialogScope>
  )
}
