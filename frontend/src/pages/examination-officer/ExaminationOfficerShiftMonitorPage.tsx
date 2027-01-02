import '@/components/official-exams/room/examMotion.css'
import { FormDialog } from '@/design/overlays'
import { canSuspendTicket, useDisciplineWindow } from '@/hooks/useDisciplineWindow'
import { DialogScope } from '@/design/DialogContext'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowLeft,
  Ban,
  CheckCircle2,
  FileBarChart2,
  Play,
  ScanSearch,
  FolderOpen,
  RefreshCw,
  ShieldAlert,
  TriangleAlert,
  UserX,
} from 'lucide-react'
import { Link, useParams } from 'react-router-dom'
import { proctorService } from '@/services/proctor.service'
import { listIncidents, type IncidentRow } from '@/services/incidentCenter.service'
import { IncidentReview } from '@/components/examination-officer/IncidentReview'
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
import { formatRoomLabLabel } from '@/components/examination-officer/eoFormatters'
import { extractMf04ErrorCode } from '@/lib/examPreparation'
import { userMessage } from '@/lib/userMessage'

const NON_UNLOCKABLE_TICKET_STATUSES = new Set(['SUBMITTED', 'AI_GRADED', 'AUDITED', 'PUBLISHED'])

// Trạng thái vé có thể chuyển sang SUBMITTED ngay sau khi Desktop nộp bài.
// Poll ngắn giữ bộ đếm và sơ đồ ghế của Khảo thí đồng bộ với Backend mà
// không phụ thuộc vào lần người dùng bấm "Làm mới".
const EO_MONITOR_POLL_INTERVAL_MS = 3_000
import { usePendingIncidents } from '@/hooks/useIncidentCenter'
import { FilterDropMenu } from '@/components/common/FilterDropMenu'
import {
  officerDeviceActions,
  officerSeatStatus,
  pendingBySeat,
  mainFilters,
  extraFilters,
  type SeatFilter,
} from '@/components/examination-officer/officerSeatStatus'
import { OfficerReconciliation } from '@/components/examination-officer/OfficerReconciliation'
import { RoomMonitorHeader } from '@/components/official-exams/room/RoomMonitor'
import { RoomSeatGrid } from '@/components/official-exams/room/RoomSeatGrid'
import {
  alertSource,
  searchable,
  matchesSeat,
  isAssignedSeat,
  buildRoomSeats,
} from '@/components/official-exams/room/roomStatus'
import { StudentInspector } from '@/components/official-exams/room/StudentInspector'
import { OfficerSeatDetail } from '@/components/examination-officer/OfficerSeatDetail'
const seatIcons = {
  technical: { Icon: TriangleAlert, label: 'Sự cố kỹ thuật', color: 'text-amber-700' },
  proposal: { Icon: ShieldAlert, label: 'Chờ quyết định', color: 'text-rose-700' },
  suspended: { Icon: Ban, label: 'Đình chỉ', color: 'text-rose-700' },
  alert: { Icon: ShieldAlert, label: 'Cảnh báo hệ thống', color: 'text-amber-700' },
  received: { Icon: CheckCircle2, label: 'Đã nhận bài', color: 'text-emerald-700' },
}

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

export function ExaminationOfficerShiftMonitorPage() {
  const { shiftId = '' } = useParams<{ shiftId: string }>()
  const [attendance, setAttendance] = useState<ShiftAttendanceMonitor | null>(null)
  const [overview, setOverview] = useState<ShiftOverview | null>(null)

  const [antiCheatLogs, setAntiCheatLogs] = useState<ExamAntiCheatLog[]>([])
  const [unlockTarget, setUnlockTarget] = useState<UnlockDeviceTarget | null>(null)
  const [suspendTarget, setSuspendTarget] = useState<SuspendTicketTarget | null>(null)
  const [proposal, setProposal] = useState<IncidentRow | null>(null)
  const [checkingProposal, setCheckingProposal] = useState(false)
  const [unsuspendTarget, setUnsuspendTarget] = useState<UnsuspendTicketTarget | null>(null)
  const [reassignTarget, setReassignTarget] = useState<ReassignShiftStaffTarget | null>(null)
  const [emergencyExitTarget, setEmergencyExitTarget] = useState<EmergencyExitTarget | null>(null)
  const [photoTarget, setPhotoTarget] = useState<TicketCheckInPhotoTarget | null>(null)
  const [confirmMarkAbsentOpen, setConfirmMarkAbsentOpen] = useState(false)
  const [markAbsentBusy, setMarkAbsentBusy] = useState(false)
  const [seatFilter, setSeatFilter] = useState<SeatFilter>('all')
  const [selectedTicketId, setSelectedTicketId] = useState<string | null>(null)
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
    }, 1_000)
    return () => window.clearInterval(timer)
  }, [])
  const loadEpochRef = useRef(0)
  const prevShiftIdRef = useRef(shiftId)
  const roomRef = useRef<HTMLElement>(null)
  const activeShiftIdRef = useRef(shiftId)
  function focusRoomElement(selector: string) {
    requestAnimationFrame(() => {
      const target = roomRef.current?.querySelector<HTMLElement>(selector)
      if (!target || window.matchMedia?.('(min-width: 64rem)').matches) return
      target.focus({ preventScroll: true })
      target.scrollIntoView?.({
        block: 'center',
        behavior: window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth',
      })
    })
  }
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
        setProposal(null)
        setUnsuspendTarget(null)
        setReassignTarget(null)
        setEmergencyExitTarget(null)
        setPhotoTarget(null)
        setConfirmMarkAbsentOpen(false)
        setConfirmShiftAction(null)
        setSeatFilter('all')
        setSelectedTicketId(null)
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
  const normalizedShiftStatus = (attendance?.shiftStatus ?? '').trim().toLowerCase()
  const disciplineOpen = useDisciplineWindow(normalizedShiftStatus, attendance?.startTime, attendance?.endTime)
  const canUseDiscipline = disciplineOpen && !overview?.isGradesPublished && !overview?.gradingFinalizedAt && overview?.isExamPublished !== false
  const pending = usePendingIncidents()
  const queue = useMemo(() => pendingBySeat(pending, shiftId), [pending, shiftId])
  const loggedTickets = new Set(mergedLogs.map((log) => log.ticketId))
  const alertTickets = new Set(
    mergedLogs.filter((log) => alertSource(log) === 'Hệ thống').map((log) => log.ticketId),
  )
  const absentTickets = new Set(overview?.students?.filter((s) => s.isAbsent).map((s) => s.ticketId))
  const renderedSeats = useMemo(() => attendance ? buildRoomSeats(attendance) : [], [attendance])
  const term = searchable(query)
  const statuses = new Map(seats.filter(isAssignedSeat).map((seat) => [
    seat.seatNumber,
    officerSeatStatus(
      seat, deliverySnapshot, queue, canUseDiscipline,
      absentTickets.has(seat.ticketId ?? ''),
      alertTickets.has(seat.ticketId ?? '') ||
        (!loggedTickets.has(seat.ticketId ?? '') && (seat.violationCount ?? 0) > 0),
    ),
  ]))
  const seatRows = seats.filter((seat) => isAssignedSeat(seat) && matchesSeat(seat, term))
  const filterCount = (key: SeatFilter) => {
    if (key === 'received' && !deliverySnapshot?.confirmed) return '—'
    if (key === 'review' && !queue) return '—'
    return seatRows.filter((seat) => statuses.get(seat.seatNumber)?.flags[key]).length
  }
  const filteredSeats = seatRows.filter((seat) => statuses.get(seat.seatNumber)?.flags[seatFilter])
  const matches = new Set(filteredSeats.map((seat) => seat.seatNumber))
  const selectFilter = (next: SeatFilter) => {
    setSeatFilter(next === seatFilter ? 'all' : next)
    setSelectedTicketId(null)
  }
  // Only explicit filtering changes the selection. A live update may dim a selected seat.
  const selectedSeat = (selectedTicketId && seats.find((seat) => seat.ticketId === selectedTicketId)) ||
    filteredSeats.find((seat) => statuses.get(seat.seatNumber)?.flags.review) ||
    filteredSeats.find((seat) => statuses.get(seat.seatNumber)?.flags.locked) ||
    filteredSeats.find((seat) => statuses.get(seat.seatNumber)?.flags.flagged) ||
    filteredSeats[0]
  if (!loading && selectedSeat?.ticketId && selectedSeat.ticketId !== selectedTicketId) {
    setSelectedTicketId(selectedSeat.ticketId)
  }

  const selectedSeatLogs = selectedSeat?.ticketId
    ? mergedLogs.filter((log) => log.ticketId === selectedSeat.ticketId)
    : []

  const selectedView = selectedSeat && statuses.get(selectedSeat.seatNumber)
  const deviceActions = selectedSeat?.ticketId && selectedSeat.deviceId && selectedView &&
    disciplineOpen && !overview?.isGradesPublished && !overview?.gradingFinalizedAt &&
    !selectedSeat.isLocked && !selectedSeat.submittedAt &&
    !selectedView.flags.absent && !selectedView.flags.suspended && !selectedView.flags.received &&
    !NON_UNLOCKABLE_TICKET_STATUSES.has(selectedSeat.status?.toUpperCase() ?? '')
    ? officerDeviceActions(selectedSeat, selectedView, deliverySnapshot)
    : undefined
  // A background refresh may change the device, the required confirmation or the action itself.
  if (unlockTarget && (
    !deviceActions ||
    selectedSeat?.ticketId !== unlockTarget.ticketId ||
    selectedSeat.deviceId !== unlockTarget.deviceId ||
    Boolean(selectedSeat.examStartedAt) !== unlockTarget.hasStartedExam ||
    (unlockTarget.requireDeviceChange
      ? deviceActions.changeDisabled
      : !deviceActions.canShowUnlock || deviceActions.unlockDisabled)
  )) {
    setUnlockTarget(null)
  }

  const ending = normalizedShiftStatus === 'in_progress' && referenceNowMs >= Date.parse(attendance?.endTime ?? '')
  const pastAttendance = referenceNowMs > Date.parse(attendance?.startTime ?? '') + 600_000
  const unfinished = seats.some(seat => {
    if (!isAssignedSeat(seat)) return false
    const status = seat.status?.trim().toUpperCase() ?? ''
    if (['SUBMITTED', 'AI_GRADED', 'AUDITED', 'PUBLISHED', 'ABSENT'].includes(status)) return false
    return !(pastAttendance && status === 'SCHEDULED' && !seat.isCheckedIn && !seat.checkedInAt && !seat.examStartedAt && !seat.isLocked)
  })
  const closeBlock = ending ? 'Hệ thống đang kết thúc ca thi.'
    : unfinished ? 'Còn thí sinh chưa hoàn tất ca thi.'
    : recovery?.shiftId === shiftId ? recovery.reason : 'Đang đối soát bài nộp…'

  const handleRecovery = useCallback((snapshot: RecoveryBlock) => {
    if (snapshot.shiftId !== activeShiftIdRef.current) return
    setRecovery(snapshot)
    if (snapshot.reason) setConfirmShiftAction((action) => (action === 'completed' ? null : action))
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
  function reviewSelectedDiscipline() {
    if (!selectedSeat?.ticketId) return
    const { ticketId, fullName, studentCode, studentId, seatNumber, violationCount } = selectedSeat
    void openDiscipline(
      {
        ticketId,
        studentCode: studentCode || studentId || 'Thí sinh',
        fullName,
        seatNumber,
        violationCount: Math.max(violationCount ?? 0, liveViolationCountByTicket.get(ticketId) ?? 0),
      },
      statuses.get(seatNumber)?.icon === 'proposal',
    )
  }
  async function openDiscipline(target: SuspendTicketTarget, proposalOnly = false) {
    if (checkingProposal) return
    setCheckingProposal(true)
    try {
      const rows = await listIncidents()
      if (activeShiftIdRef.current !== shiftId) return
      const pending = rows.find((row) =>
        row.shiftId === shiftId && row.ticketId === target.ticketId &&
        row.kind === 'DISCIPLINE' && row.status === 'FORWARDED' && row.canSuspend,
      )
      if (pending) setProposal(pending)
      else if (proposalOnly) {
        window.dispatchEvent(new Event('oes:refresh-incidents'))
        toast.error('Đề nghị đình chỉ không còn chờ xử lý.')
      } else setSuspendTarget(target)
    } catch (error) {
      toast.error(userMessage(error, 'Chưa kiểm tra được đề nghị đình chỉ. Vui lòng thử lại.'))
    } finally {
      setCheckingProposal(false)
    }
  }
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
      <div className="exam-motion exam-enter space-y-3">
        <RoomMonitorHeader
          id="officer-shift-title"
          title={attendance?.shiftName || 'Giám sát phòng thi'}
          room={attendance ? formatRoomLabLabel(attendance.roomLab) : ''}
          start={attendance?.startTime}
          end={attendance?.endTime}
          status={ending ? 'ending' : normalizedShiftStatus}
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
              {canUpdateShiftStatus && normalizedShiftStatus === 'in_progress' && !ending ? (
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
          <div className="flex flex-wrap items-stretch gap-1.5 px-3 py-2">
            {Object.entries(mainFilters).map(([key, label]) => {
              const filter = key as SeatFilter
              return (
                <button
                  type="button"
                  key={key}
                  aria-pressed={seatFilter === key}
                  onClick={() => selectFilter(filter)}
                  className={cn(
                    'flex min-h-9 flex-auto items-center justify-center gap-2 rounded-lg border px-2 text-xs font-semibold xl:text-sm',
                    seatFilter === key
                      ? 'border-blue-800 bg-blue-800 text-white'
                      : 'border-slate-200 bg-white text-blue-950 hover:bg-sky-50',
                  )}
                >
                  {label} <strong className="rounded-md bg-current/5 px-1.5 tabular-nums">{filterCount(filter)}</strong>
                </button>
              )
            })}
            <FilterDropMenu
              label="Lọc thêm"
              value={seatFilter in extraFilters ? seatFilter : ''}
              options={Object.entries(extraFilters).map(([value, label]) => ({
                value, label: label + ' · ' + filterCount(value as SeatFilter),
              }))}
              onChange={(value) => selectFilter(value as SeatFilter)}
              buttonClassName={cn(
                'h-full min-h-9 rounded-lg border text-xs font-semibold',
                seatFilter in extraFilters && 'border-blue-800 bg-blue-50 text-blue-900',
              )}
              compact
              wrapOptions
              menuMinWidth={222}
            />
          </div>
        </RoomMonitorHeader>
        <OfficerReconciliation key={`reconcile-${shiftId}`} students={overview?.students ?? []} room={overview ? formatRoomLabLabel(overview.roomLab) : ''} reload={load} />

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
                    <p className="text-xs font-semibold text-[#1E3E68]">Giám sát chuyển cửa sổ</p>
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
        <section ref={roomRef} className="grid gap-3 lg:grid-cols-[minmax(0,1fr)_minmax(20rem,31%)] lg:items-start">
          <RoomSeatGrid
            seats={renderedSeats}
            selected={selectedSeat?.seatNumber}
            recovery={deliverySnapshot}
            matches={matches}
            query={query}
            onQuery={(value) => {
              setQuery(value)
              setSelectedTicketId(null)
            }}
            filtered={seatFilter !== 'all'}
            reset={() => {
              setSeatFilter('all')
              setQuery('')
              setSelectedTicketId(null)
            }}
            onSelect={(seat) => {
              if (!matches.has(seat.seatNumber)) {
                setSeatFilter('all')
                setQuery('')
              }
              setSelectedTicketId(seat.ticketId)
              focusRoomElement('aside')
            }}
            indicator={(seat) => {
              const view = statuses.get(seat.seatNumber)
              if (!view) return {}
              const icon = view.icon && seatIcons[view.icon]
              return {
                status: view.meta,
                pending: view.flags.review,
                cardClass: view.cardClass,
                title: icon?.label,
                icons: icon && <icon.Icon aria-label={icon.label} className={cn('size-3.5 shrink-0', icon.color)} />,
              }
            }}
          />
          <StudentInspector label="Chi tiết ghế đang chọn" fitContent>
            {selectedSeat && <button type="button" className="flex items-center gap-2 px-4 py-2.5 text-sm font-semibold text-[#1C4D8D] lg:hidden"
              onClick={() => focusRoomElement('[aria-label="Sơ đồ ghế"] button[aria-pressed="true"]')}>
              <ArrowLeft className="size-4" aria-hidden="true" /> Sơ đồ ghế
            </button>}
            {selectedSeat ? (
              (() => {
                const statusUpper = (selectedSeat.status || 'SCHEDULED').toUpperCase()
                const seatHardLocked = isSeatHardLocked(selectedSeat)
                const canSuspend = Boolean(
                  canUseDiscipline &&
                  canSuspendTickets &&
                  selectedSeat.ticketId &&
                  canSuspendTicket(selectedSeat),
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
                  normalizedShiftStatus !== 'cancelled' &&
                  !overview?.gradingFinalizedAt &&
                  !overview?.isGradesPublished,
                )
                const canViewCheckInPhoto = Boolean(
                  selectedSeat.ticketId && selectedSeat.hasCheckInPhoto,
                )
                const view = statuses.get(selectedSeat.seatNumber)!
                const student = {
                  ticketId: selectedSeat.ticketId!,
                  studentCode: selectedSeat.studentCode || selectedSeat.studentId || 'Thí sinh',
                  fullName: selectedSeat.fullName,
                  seatNumber: selectedSeat.seatNumber,
                }
                return (
                  <OfficerSeatDetail
                    key={student.ticketId}
                    seat={selectedSeat}
                    view={view}
                    logs={selectedSeatLogs}
                    recovery={deliverySnapshot}
                    actions={deviceActions}
                    checkingProposal={checkingProposal}
                    onIssue={() => setIssueTicket(student.ticketId)}
                    onPhoto={canViewCheckInPhoto ? () => setPhotoTarget({
                      ...student,
                      capturedAtUtc: selectedSeat.checkInPhotoCapturedAtUtc ?? null,
                    }) : undefined}
                    onUnlock={(requireDeviceChange) => setUnlockTarget({
                      ...student,
                      deviceId: selectedSeat.deviceId!,
                      hasStartedExam: Boolean(selectedSeat.examStartedAt),
                      requireDeviceChange,
                    })}
                    onEmergencyExit={canIssueEmergencyExit ? () => setEmergencyExitTarget({
                      ...student,
                      deviceId: selectedSeat.deviceId,
                    }) : undefined}
                    onDiscipline={canSuspend ? reviewSelectedDiscipline : undefined}
                    onUnsuspend={canUnsuspendSeat ? () => setUnsuspendTarget({
                      ...student,
                      suspensionReason: selectedSeat.suspensionReason,
                      canReopenForExam: canUseDiscipline,
                    }) : undefined}
                  />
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

        {proposal && (
          <IncidentReview
            key={proposal.id}
            row={proposal}
            close={() => setProposal(null)}
            complete={() => {
              setProposal(null)
              window.dispatchEvent(new Event('oes:refresh-incidents'))
              void load()
            }}
          />
        )}
        <SuspendTicketDialog
          key={suspendTarget?.ticketId ?? 'suspend-closed'}
          open={Boolean(suspendTarget && canUseDiscipline && canSuspendTicket(seats.find((seat) => seat.ticketId === suspendTarget.ticketId)))}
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
          open={Boolean(unsuspendTarget && (!unsuspendTarget.canReopenForExam || canUseDiscipline))}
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
            eyebrow={attendance?.shiftName}
            title={`Chốt vắng thi (0đ) cho ${scheduledAbsentSeatsCount} thí sinh?`}
            message="Áp dụng cho thí sinh chưa điểm danh sau khi ca thi kết thúc."
            confirmLabel="Xác nhận chốt vắng thi"
            cancelLabel="Hủy"
            pending={markAbsentBusy}
            onConfirm={() => void executeMarkAbsent()}
            onCancel={() => !markAbsentBusy && setConfirmMarkAbsentOpen(false)}
          />
        ) : null}

        {confirmShiftAction && !(confirmShiftAction === 'completed' && closeBlock)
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
                      ? 'Bắt đầu ca thi?'
                      : isEarlyClose
                        ? 'Kết thúc ca thi trước giờ?'
                        : 'Kết thúc ca thi hiện tại?'
                  }
                  message={
                    confirmShiftAction === 'in_progress'
                      ? 'Ca thi sẽ chuyển sang trạng thái Đang diễn ra và mở đề thi cho các thí sinh đã điểm danh.'
                      : isEarlyClose
                        ? `Ca thi còn khoảng ${earlyCloseRemainingMinutes} phút. Sau khi kết thúc, bạn không thể mở lại ca thi.`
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
