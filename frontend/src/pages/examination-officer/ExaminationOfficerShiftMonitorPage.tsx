import { FormDialog, SideDrawer } from '@/design/overlays'
import { RoomFilters, RoomClock } from '@/components/official-exams/RoomFilters'
import { matchesRoomFilter, type RoomFilter } from '@/components/official-exams/roomFilter'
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

const NON_UNLOCKABLE_TICKET_STATUSES = new Set(['SUBMITTED', 'AI_GRADED', 'AUDITED', 'PUBLISHED'])

const NON_SUSPENDABLE_TICKET_STATUSES = new Set([
  'SCHEDULED',
  'SUBMITTED',
  'AI_GRADED',
  'AUDITED',
  'PUBLISHED',
])
const EO_MONITOR_POLL_INTERVAL_MS = 15_000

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
  if (
    delivery &&
    (statusUpper === 'IN_PROGRESS' || (statusUpper === 'SUBMITTED' && !hasNoAnswers))
  ) {
    return {
      label: delivery,
      chipClass: delivery === 'Đã nhận bài' ? eoUi.pillBrand : eoUi.pillWarning,
    }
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

export function ExaminationOfficerShiftMonitorPage() {
  const { shiftId = '' } = useParams<{ shiftId: string }>()
  const [attendance, setAttendance] = useState<ShiftAttendanceMonitor | null>(null)
  const [overview, setOverview] = useState<ShiftOverview | null>(null)
  const [view, setView] = useState<'list' | 'map' | 'logs'>('list')
  const [query, setQuery] = useState('')
  const [target, setTarget] = useState<HTMLDivElement | null>(null)
  const [decisionTarget, setDecisionTarget] = useState<HTMLDivElement | null>(null)
  const [antiCheatLogs, setAntiCheatLogs] = useState<ExamAntiCheatLog[]>([])
  const [unlockTarget, setUnlockTarget] = useState<UnlockDeviceTarget | null>(null)
  const [suspendTarget, setSuspendTarget] = useState<SuspendTicketTarget | null>(null)
  const [unsuspendTarget, setUnsuspendTarget] = useState<UnsuspendTicketTarget | null>(null)
  const [reassignTarget, setReassignTarget] = useState<ReassignShiftStaffTarget | null>(null)
  const [emergencyExitTarget, setEmergencyExitTarget] = useState<EmergencyExitTarget | null>(null)
  const [photoTarget, setPhotoTarget] = useState<TicketCheckInPhotoTarget | null>(null)
  const [confirmMarkAbsentOpen, setConfirmMarkAbsentOpen] = useState(false)
  const [markAbsentBusy, setMarkAbsentBusy] = useState(false)
  const [seatFilter, setSeatFilter] = useState<RoomFilter>('all')
  const [seenAlerts, setSeenAlerts] = useState<Record<string, string>>({})
  const [selectedSeatNumber, setSelectedSeatNumber] = useState<number | null>(null)
  const [inspectorMode, setInspectorMode] = useState<'seat' | 'alerts' | 'history'>('seat')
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
        setQuery('')
        setView('list')
        setSeenAlerts({})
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

  const [recovery, setRecovery] = useState<RecoveryBlock>()
  const deliverySnapshot = recovery?.shiftId === shiftId ? recovery : undefined
  const alertIds = new Map<string, string>()
  for (const log of mergedLogs)
    if (log.ticketId && !alertIds.has(log.ticketId))
      alertIds.set(log.ticketId, log.clientEventId || log.id)
  for (const seat of seats)
    if (seat.ticketId && !alertIds.has(seat.ticketId) && seat.violationCount)
      alertIds.set(seat.ticketId, String(seat.violationCount))
  const flagged = (id: string) => alertIds.has(id) && seenAlerts[id] !== alertIds.get(id)
  const filteredSeats = seats.filter((s) => {
    if (view === 'list' && !s.ticketId) return false
    if (
      !matchesRoomFilter(
        s,
        seatFilter,
        deliverySnapshot,
        !!s.ticketId &&
          (flagged(s.ticketId) ||
            ((s.status ?? '').toUpperCase() === 'LOCKED' && !isSeatHardLocked(s))),
      )
    )
      return false
    return [s.fullName, s.studentCode, String(s.seatNumber).padStart(2, '0')].some((x) =>
      x?.toLowerCase().includes(query.trim().toLowerCase()),
    )
  })
  if (view === 'list')
    filteredSeats.sort(
      (a, b) =>
        (deliverySnapshot?.forwarded?.get(b.ticketId ?? '') ?? 0) -
          (deliverySnapshot?.forwarded?.get(a.ticketId ?? '') ?? 0) || a.seatNumber - b.seatNumber,
    )
  const selectedSeat = seats.find((s) => s.seatNumber === selectedSeatNumber)
  function inspect(n: number) {
    const id = seats.find((s) => s.seatNumber === n)?.ticketId
    const latest = id && alertIds.get(id)
    if (id && latest) setSeenAlerts((prev) => ({ ...prev, [id]: latest }))
    setSelectedSeatNumber(n)
    setInspectorMode('seat')
  }

  const selectedSeatLogs = useMemo(() => {
    if (!selectedSeat?.ticketId) return []
    return mergedLogs.filter((item) => item.ticketId === selectedSeat.ticketId)
  }, [mergedLogs, selectedSeat])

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
      <div className="@container space-y-3.5">
        <header
          className={cn(eoUi.pageHeader, '@max-[58rem]:flex-col! @max-[58rem]:items-stretch!')}
        >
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

          <div
            role="group"
            aria-label="Thao tác ca thi"
            className="flex shrink-0 flex-nowrap items-center gap-1.5 whitespace-nowrap @max-[40rem]:[&>*]:px-2 @max-[23rem]:[&>*]:px-1.5"
          >
            <button
              type="button"
              onClick={() => setShowOverviewPanel(true)}
              aria-haspopup="dialog"
              aria-expanded={showOverviewPanel}
              className={eoUi.bannerBtnOutline}
              aria-label="Hồ sơ & Nhật ký ca"
            >
              <span className="@max-[40rem]:hidden">Hồ sơ & Nhật ký ca</span>
              <span className="@min-[40rem]:hidden">Hồ sơ ca</span>
            </button>
            <button
              aria-label="Làm mới"
              title="Làm mới"
              type="button"
              onClick={() => void load()}
              disabled={loading}
              className={cn(eoUi.bannerBtnOutline, 'h-9 px-3 text-xs')}
            >
              <RefreshCw className={loading ? 'size-3.5 animate-spin' : 'size-3.5'} />{' '}
              <span className="@max-[40rem]:sr-only">Làm mới</span>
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
                aria-label={`Chốt vắng (${scheduledAbsentSeatsCount})`}
                title="Chốt vắng"
                type="button"
                onClick={() => setConfirmMarkAbsentOpen(true)}
                disabled={markAbsentBusy}
                className={cn(eoUi.bannerBtnOutline, 'h-9 px-3 text-xs')}
              >
                <UserX className="size-3.5" />{' '}
                <span className="@max-[40rem]:sr-only">
                  Chốt vắng ({scheduledAbsentSeatsCount})
                </span>
              </button>
            ) : null}
            <Link
              aria-label="Công bố điểm"
              title="Công bố điểm"
              to={`/examination-officer/grades/${shiftId}`}
              className={cn(eoUi.bannerBtnOutline, 'h-9 px-3 text-xs')}
            >
              <FileBarChart2 className="size-3.5" />{' '}
              <span className="@max-[40rem]:sr-only">Công bố điểm</span>
            </Link>
          </div>
        </header>

        {attendance && attendance.shiftId === shiftId && (
          <ExamRecoveryPanel
            focus={{
              ticketId: selectedSeat?.ticketId,
              target,
              mode: inspectorMode,
              decisionTarget,
            }}
            key={shiftId}
            shiftId={shiftId}
            seats={attendance.seats}
            officer
            live={normalizedShiftStatus === 'in_progress'}
            onBlock={handleRecovery}
            onMutated={() => void load()}
          />
        )}
        {error ? (
          <div
            role="alert"
            className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-sm font-medium text-rose-700"
          >
            {error}
          </div>
        ) : null}

        <FormDialog
          open={showOverviewPanel}
          title="Hồ sơ & Nhật ký ca"
          size="6xl"
          onClose={() => setShowOverviewPanel(false)}
          bodyClassName="space-y-4"
        >
          {normalizedShiftStatus === 'in_progress' && closeBlock && (
            <p
              role="status"
              className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm font-medium text-amber-900"
            >
              {closeBlock}
            </p>
          )}
          <section className={eoUi.card} aria-label="Cấu hình chung phòng thi">
            <div
              className={cn(
                eoUi.cardHeader,
                'flex flex-col gap-2 md:flex-row md:items-center md:justify-between',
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
          {overview ? (
            <ShiftOverviewPanel
              overview={overview}
              defaultShowStudentTable={false}
              canReassignStaff={
                overview.summary.canReassignStaff &&
                typeof officialExamService.reassignShiftStaff === 'function'
              }
              onReassignStaff={() => {
                setShowOverviewPanel(false)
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
              }}
              onUnsuspendStudent={
                canUnsuspendTickets && !overview.isGradesPublished
                  ? (student) => {
                      setShowOverviewPanel(false)
                      setUnsuspendTarget({
                        ticketId: student.ticketId,
                        studentCode: student.studentCode,
                        fullName: student.fullName,
                        seatNumber: student.seatNumber,
                        suspensionReason: student.overrideReason,
                        canReopenForExam: normalizedShiftStatus === 'in_progress',
                      })
                    }
                  : undefined
              }
              onSuspendStudent={
                canSuspendTickets &&
                !overview.isGradesPublished &&
                (normalizedShiftStatus === 'in_progress' || normalizedShiftStatus === 'completed')
                  ? (student) => {
                      setShowOverviewPanel(false)
                      setSuspendTarget({
                        ticketId: student.ticketId,
                        studentCode: student.studentCode,
                        fullName: student.fullName,
                        seatNumber: student.seatNumber,
                        violationCount: student.violationCount,
                      })
                    }
                  : undefined
              }
            />
          ) : (
            <p role="status">{loading ? 'Đang tải hồ sơ ca…' : 'Chưa tải được hồ sơ ca.'}</p>
          )}
        </FormDialog>

        <section className={cn(eoUi.card, 'space-y-3 p-3')}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <RoomFilters
              seats={seats}
              filter={seatFilter}
              onFilter={(k) => {
                setSeatFilter(k)
                if (view === 'logs' || k === 'forwarded') setView('list')
                setQuery('')
              }}
              recovery={deliverySnapshot}
              officer
              alert={flagged}
            />
            {normalizedShiftStatus === 'in_progress' && attendance && (
              <RoomClock end={attendance.endTime} />
            )}
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-3">
            <div className="flex flex-wrap gap-1 rounded-xl bg-slate-100 p-1">
              {(
                [
                  ['list', 'Danh sách'],
                  ['map', 'Sơ đồ ghế'],
                  ['logs', 'Nhật ký cảnh báo'],
                ] as const
              ).map(([v, label]) => (
                <button
                  key={v}
                  type="button"
                  aria-pressed={view === v}
                  onClick={() => setView(v)}
                  className={cn(
                    'rounded-lg px-3 py-2 text-sm font-semibold',
                    view === v
                      ? 'bg-white text-blue-900 shadow-sm'
                      : 'text-slate-600 hover:bg-white/70',
                  )}
                >
                  {label}
                </button>
              ))}
            </div>
            {view !== 'logs' && (
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                aria-label="Tìm sinh viên"
                placeholder="Tìm ghế, MSSV hoặc họ tên…"
                className="min-w-0 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm sm:w-72"
              />
            )}
          </div>
        </section>
        {view === 'list' && (
          <section className={cn(eoUi.card, 'overflow-x-auto')}>
            <table className="w-full min-w-[740px] text-left text-sm">
              <thead className="bg-slate-50 text-xs text-slate-600">
                <tr>
                  {['Ghế', 'Sinh viên', 'Điểm danh', 'Trạng thái', 'Nhận bài', ''].map((k) => (
                    <th key={k} className="px-4 py-3">
                      {k}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredSeats.map((s) => {
                  const id = s.ticketId!
                  const state = getSeatDisplayStatusMeta(
                    s,
                    noAnswerTicketIds.has(id),
                    deliverySnapshot,
                  )
                  const receipt = deliverySnapshot?.delivery?.get(id)
                  const delivery =
                    receipt === 'Đã nhận bài'
                      ? receipt
                      : deliverySnapshot?.pending?.has(id)
                        ? 'Chờ đồng bộ'
                        : undefined
                  const status = s.status?.toUpperCase()
                  const label =
                    receipt === 'Đã từ chối vào lại'
                      ? receipt
                      : s.isSuspended
                        ? 'Đình chỉ'
                        : deliverySnapshot?.attention?.has(id)
                          ? (receipt ?? state.label)
                          : status === 'IN_PROGRESS'
                            ? s.examStartedAt
                              ? 'Đang thi'
                              : 'Chờ vào thi'
                            : status === 'SUBMITTED'
                              ? 'Đã nộp'
                              : state.label
                  const urgent = deliverySnapshot?.forwarded?.has(id)
                  return (
                    <tr
                      key={id}
                      onClick={() => inspect(s.seatNumber)}
                      className={cn('cursor-pointer hover:bg-blue-50', urgent && 'bg-amber-50')}
                    >
                      <td className="px-4 py-3 font-semibold">
                        {String(s.seatNumber).padStart(2, '0')}
                      </td>
                      <td className="px-4 py-2">
                        <strong>{s.fullName}</strong>{' '}
                        {flagged(id) && <span className="text-amber-800">⚠ Cảnh báo</span>}
                        <div className="text-xs text-slate-500">{s.studentCode}</div>
                      </td>
                      <td className="px-4">
                        {s.isCheckedIn
                          ? 'Có mặt'
                          : s.status?.toUpperCase() === 'ABSENT'
                            ? 'Vắng'
                            : 'Chưa xác nhận'}
                      </td>
                      <td className="px-4">
                        <span
                          className={cn(
                            'rounded-full px-2 py-1 text-xs font-semibold',
                            s.isSuspended
                              ? 'bg-rose-50 text-rose-800'
                              : deliverySnapshot?.attention?.has(id)
                                ? 'bg-amber-50 text-amber-900'
                                : status === 'IN_PROGRESS'
                                  ? 'bg-blue-50 text-blue-900'
                                  : 'bg-slate-100 text-slate-700',
                          )}
                        >
                          {label}
                        </span>
                      </td>
                      <td
                        className={cn(
                          'px-4 font-medium',
                          delivery === 'Đã nhận bài'
                            ? 'text-emerald-700'
                            : delivery
                              ? 'text-amber-800'
                              : 'text-slate-500',
                        )}
                      >
                        {delivery ?? (deliverySnapshot?.delivery ? '—' : 'Chưa xác minh')}
                      </td>
                      <td className="px-4 text-right">
                        <button
                          type="button"
                          aria-label={'Xem ghế ' + s.seatNumber}
                          className="rounded-lg border border-blue-200 bg-white px-3 py-1.5 font-semibold text-blue-900 hover:bg-blue-100"
                        >
                          {urgent ? 'Xem xét' : 'Chi tiết'}
                        </button>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
            {!filteredSeats.length && (
              <p className="p-6 text-center">
                {loading ? 'Đang tải…' : 'Không tìm thấy sinh viên phù hợp'}
              </p>
            )}
          </section>
        )}
        {view === 'map' && (
          <div className={eoUi.card}>
            <div
              key={seatFilter}
              className="eo-panel-swap grid gap-2.5 bg-[#DFECF9]/80 p-3.5 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-4 2xl:grid-cols-6"
            >
              {filteredSeats.map((seat) => {
                const unread = !!seat.ticketId && flagged(seat.ticketId)
                const statusUpper = (seat.status || 'SCHEDULED').trim().toUpperCase()
                const hardLocked = isSeatHardLocked(seat)
                const hasNoAnswers = Boolean(seat.ticketId && noAnswerTicketIds.has(seat.ticketId))
                const ticketStatusMeta = getSeatDisplayStatusMeta(
                  seat,
                  hasNoAnswers,
                  deliverySnapshot,
                )
                const isFlagged =
                  seat.isSuspended || unread || (statusUpper === 'LOCKED' && !hardLocked)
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
                      inspect(seat.seatNumber)
                    }}
                    className={cn(
                      'flex min-w-0 flex-col justify-between gap-1 rounded-xl border-[1.5px] p-2.5 text-left transition-[border-color,background-color,box-shadow,transform] duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1C4D8D] active:scale-[0.98] motion-reduce:transform-none motion-reduce:transition-none',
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
                      {unread ? (
                        <span className="rounded-md bg-rose-600 px-1.5 py-0.5 font-mono text-[10px] leading-none font-semibold text-white">
                          Cảnh báo
                        </span>
                      ) : (
                        <span className={cn('size-2 rounded-full', dotClass)} aria-hidden="true" />
                      )}
                    </div>
                    <p className="truncate font-mono text-[11.5px] font-medium text-[#0F2854]">
                      {seat.studentCode || seat.studentId || 'Trống'}
                    </p>
                    <p className="truncate text-[11px] font-medium text-[#2B476B]">
                      {seat.fullName || '—'}
                    </p>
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
                    title={
                      seats.length === 0 ? 'Chưa có dữ liệu ghế' : 'Không có ghế phù hợp bộ lọc'
                    }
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
        )}
        <SideDrawer
          title="Thông tin sinh viên"
          open={!!selectedSeat}
          onClose={() => setSelectedSeatNumber(null)}
          size="xl"
          bodyClassName="p-0"
          footer={
            <div
              hidden={inspectorMode !== 'seat'}
              ref={setDecisionTarget}
              className="max-h-[45dvh] shrink-0 overflow-y-auto border-t border-blue-100 bg-white px-5 py-4 empty:hidden"
            />
          }
        >
          <aside aria-label="Chi tiết ghế đang chọn">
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
                const formattedSuspensionReason = formatSuspensionReason(
                  selectedSeat.suspensionReason,
                )
                const status = getSeatDisplayStatusMeta(
                  selectedSeat,
                  Boolean(selectedSeat.ticketId && noAnswerTicketIds.has(selectedSeat.ticketId)),
                  deliverySnapshot,
                )
                const groups = new Map<string, typeof selectedSeatLogs>()
                for (const log of selectedSeatLogs) {
                  const group = groups.get(log.eventType)
                  if (group) group.push(log)
                  else groups.set(log.eventType, [log])
                }
                return (
                  <div
                    key={selectedSeat.ticketId ?? selectedSeat.seatNumber}
                    className="text-sm text-[#0F2854]"
                  >
                    <div className="sticky top-0 z-10 border-b border-slate-200 bg-white px-4 pt-4">
                      <div className="flex items-start justify-between gap-3">
                        <div className="flex min-w-0 items-center gap-3">
                          <span className="rounded-xl bg-blue-50 px-3 py-2 text-center text-xs font-medium text-blue-900">
                            Ghế
                            <strong className="block text-lg">
                              {String(selectedSeat.seatNumber).padStart(2, '0')}
                            </strong>
                          </span>
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <p className="text-base font-semibold break-words">
                                {selectedSeat.fullName || 'Chưa gán thí sinh'}
                              </p>
                              <span className={status.chipClass}>{status.label}</span>
                            </div>
                            <p className="mt-1 text-xs text-slate-600">
                              {selectedSeat.studentCode || '—'} ·{' '}
                              {selectedSeat.isCheckedIn ? 'Đã điểm danh' : 'Chưa điểm danh'}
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
                        ) : (
                          <span className="text-xs text-slate-500">Chưa có ảnh</span>
                        )}
                      </div>
                      <div className="mt-4 flex gap-4" role="group" aria-label="Thông tin theo ghế">
                        {(['seat', 'alerts', 'history'] as const).map((mode) => (
                          <button
                            key={mode}
                            type="button"
                            aria-pressed={mode === inspectorMode}
                            className={cn(
                              'border-b-2 pb-2.5 text-sm font-semibold',
                              mode === inspectorMode
                                ? 'border-blue-700 text-blue-800'
                                : 'border-transparent text-slate-600 hover:text-blue-700',
                            )}
                            onClick={(e) => {
                              setInspectorMode(mode)
                              e.currentTarget
                                .closest('aside[aria-label]')
                                ?.parentElement?.scrollTo?.(0, 0)
                            }}
                          >
                            {mode === 'seat'
                              ? 'Tổng quan'
                              : mode === 'history'
                                ? 'Lịch sử'
                                : 'Cảnh báo'}
                            {mode === 'alerts' && liveViolations > 0 && (
                              <span className="ml-1 rounded-full bg-orange-100 px-1.5 text-xs text-orange-900">
                                {liveViolations}
                              </span>
                            )}
                          </button>
                        ))}
                      </div>
                    </div>
                    <div className="space-y-4 p-4">
                      <div
                        ref={setTarget}
                        hidden={inspectorMode === 'alerts'}
                        className="empty:hidden"
                      />
                      {inspectorMode === 'seat' && (
                        <>
                          {selectedSeat.isSuspended && formattedSuspensionReason ? (
                            <div className="rounded-xl border border-rose-500/30 bg-[#FDF0F2] px-3 py-2.5 text-xs font-medium text-[#B8344B]">
                              {formattedSuspensionReason}
                            </div>
                          ) : null}

                          <details className="rounded-lg border border-slate-200 p-3">
                            <summary className="cursor-pointer font-medium">
                              Thông tin kỹ thuật
                            </summary>
                            <div className="mt-3 space-y-2 text-xs break-all">
                              <p>Mã vé · {selectedSeat.examCode || '—'}</p>
                              <p>Thiết bị · {selectedSeat.deviceId || 'Chưa gắn thiết bị'}</p>
                            </div>
                          </details>
                          {canUnlock || canIssueEmergencyExit ? (
                            <div className="space-y-2">
                              <p className="text-xs font-medium text-[#314D70]">
                                Hỗ trợ thiết bị BYOD
                              </p>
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
                                  <LogOut className="size-3.5 text-[#8A5307]" /> Cấp mã thoát khẩn
                                  cấp
                                </button>
                              ) : null}
                            </div>
                          ) : null}

                          {canSuspend || canUnsuspendSeat ? (
                            <details className="space-y-2 border-t border-slate-200 pt-3">
                              <summary className="cursor-pointer text-sm font-medium">
                                Thao tác kỷ luật
                              </summary>
                              {canSuspend ? (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setSuspendTarget({
                                      ticketId: selectedSeat.ticketId!,
                                      studentCode:
                                        selectedSeat.studentCode ||
                                        selectedSeat.studentId ||
                                        'Thí sinh',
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
                                        selectedSeat.studentCode ||
                                        selectedSeat.studentId ||
                                        'Thí sinh',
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
                            </details>
                          ) : null}
                        </>
                      )}
                      {inspectorMode === 'alerts' &&
                        (groups.size ? (
                          Array.from(groups, ([type, logs]) => (
                            <details key={type} className="rounded-xl border border-slate-200 p-3">
                              <summary className="cursor-pointer font-semibold">
                                {formatAntiCheatEventLabel(type)} · {logs.length} lần
                              </summary>
                              {logs.map((log) => (
                                <div
                                  key={log.clientEventId || log.id}
                                  className="mt-3 border-t border-slate-100 pt-2 text-xs"
                                >
                                  <p className="font-medium">
                                    {new Date(log.occurredAt).toLocaleString('vi-VN')} ·{' '}
                                    {formatSeverityLabel(log.severity)}
                                  </p>
                                  {log.details && (
                                    <p className="mt-1 break-words text-slate-600">{log.details}</p>
                                  )}
                                </div>
                              ))}
                            </details>
                          ))
                        ) : (
                          <p className="text-slate-600">
                            {liveViolations
                              ? 'Chưa tải được chi tiết cảnh báo.'
                              : 'Chưa ghi nhận cảnh báo tại ghế này.'}
                          </p>
                        ))}
                      {inspectorMode === 'history' && !selectedSeat.ticketId && (
                        <p>Chưa cấp vé thi.</p>
                      )}
                    </div>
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
          </aside>
        </SideDrawer>

        {view === 'logs' && (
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
                        <td className="px-5 py-3 text-xs whitespace-nowrap text-[#314D70] tabular-nums">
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
        )}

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

        {confirmShiftAction
          ? (() => {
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
            })()
          : null}
      </div>
    </DialogScope>
  )
}
