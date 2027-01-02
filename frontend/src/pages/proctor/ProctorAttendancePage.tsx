import { revealLog } from '@/components/official-exams/room/revealLog'
import '@/components/official-exams/room/examMotion.css'
import { SectionLoadError } from '@/components/common/ErrorState'
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { Link, useLocation } from 'react-router-dom'
import {
  AlertTriangle,
  Armchair,
  LifeBuoy,
  Camera,
  LoaderCircle,
  RefreshCw,
  ShieldAlert,
  UserCheck,
  UserX,
} from 'lucide-react'
import { proctorService } from '@/services/proctor.service'
import {
  DeliveryCheck,
  ExamRecoveryPanel,
  type RecoveryBlock,
} from '@/components/official-exams/ExamRecoveryPanel'
import { officialExamService } from '@/services/officialExam.service'
import { useAuth } from '@/hooks/useAuth'
import { canonicalRole } from '@/routes/routeAccess'
import { useAntiCheatHub } from '@/hooks/useAntiCheatHub'
import type { ExamAntiCheatLog, ExamShift } from '@/types/officialExam.types'
import type {
  ProctorSeatItem,
  RecordProctorViolationRequest,
  ShiftAttendanceMonitor,
} from '@/types/proctor.types'
import { cn } from '@/lib/utils'
import { BackLink } from '@/components/common/BackLink'
import { Button } from '@/components/common/Button'
import { FilterDropMenu } from '@/components/common/FilterDropMenu'
import { EmptyState } from '@/components/common/EmptyState'
import { fieldLabelClass } from '@/components/common/formFieldClasses'
import { LoadingState } from '@/components/common/LoadingState'
import { TextareaField } from '@/components/common/TextareaField'
import { toast } from '@/components/common/toastStore'
import { DialogFooter, FormDialog } from '@/design/overlays'
import {
  TicketCheckInPhotoDialog,
  type TicketCheckInPhotoTarget,
} from '@/components/official-exams/TicketCheckInPhotoDialog'
import { ds } from '@/design/system'
import { formatSuspensionReason } from '@/components/examination-officer/eoFormatters'
import { canSuspendTicket, useDisciplineWindow } from '@/hooks/useDisciplineWindow'
import { attendanceRoles } from '@/lib/task09Permissions'
import { userMessage } from '@/lib/userMessage'
import { RoomMonitorHeader, RoomStatusFilter } from '@/components/official-exams/room/RoomMonitor'
import { RoomSeatGrid } from '@/components/official-exams/room/RoomSeatGrid'
import {
  priority,
  resolveSeatStatus as seatState,
  searchable,
  matchesSeat,
  isAssignedSeat,
  buildRoomSeats,
  formatClock,
  alertKey,
  formatEventTypeLabel,
  formatSeverityLabel,
} from '@/components/official-exams/room/roomStatus'
import {
  StudentInspector,
  StudentHeader,
  StudentTimes,
  SeatIdentity,
  MonitoringEventList,
} from '@/components/official-exams/room/StudentInspector'
import { ReportIssue } from './RoomActions'
import { GroupReport } from './GroupReport'
import { useRoomReviews } from './useRoomReviews'
import { RoomReviews } from './RoomReviews'
function useShiftEndReached(endTime?: string) {
  const end = Date.parse(endTime ?? '')
  const subscribe = useCallback((notify: () => void) => {
    const delay = end - Date.now()
    if (!(delay > 0 && delay <= 2_147_483_647)) return () => {}
    const timer = window.setTimeout(notify, delay)
    return () => window.clearTimeout(timer)
  }, [end])
  return useSyncExternalStore(subscribe, () => Date.now() >= end)
}

type ExtendedAntiCheatLog = ExamAntiCheatLog & {
  isLocked?: boolean
  remainingStrikes?: number
}

const WIDE_ROOM_QUERY = '(min-width: 64rem)'
const proctorDetailHeader = cn(ds.sectionHeader, 'px-3.5')
const violationTypeOptions = [
  { value: 'PROCTOR_REPORTED_VIOLATION', label: 'Vi phạm quy chế' },
  { value: 'TAB_SWITCH_OR_BLUR', label: 'Chuyển cửa sổ' },
  { value: 'UNAUTHORIZED_DEVICE', label: 'Thiết bị cấm' },
  { value: 'IDENTITY_MISMATCH', label: 'Sai giấy tờ' },
]
const violationSeverityOptions = ['MEDIUM', 'HIGH', 'CRITICAL'].map((value) => ({
  value,
  label: formatSeverityLabel(value),
}))

// Follow only a user-opened log. Realtime updates must not move the inspector.
function isLockTriggeringAlert(alert: ExamAntiCheatLog): boolean {
  const extended = alert as ExtendedAntiCheatLog
  if (extended.isLocked === true) return true
  if (typeof extended.remainingStrikes === 'number' && extended.remainingStrikes === 0) {
    return true
  }
  return alert.severity.trim().toUpperCase() === 'CRITICAL' && alert.violationCount >= 4
}

function createClientEventId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `proctor-${crypto.randomUUID()}`
  }
  return `proctor-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
}

function getErrorMessage(error: unknown) {
  return userMessage(error, 'Không thể hoàn tất yêu cầu. Vui lòng thử lại.')
}

const NON_EDITABLE_ATTENDANCE_STATUSES = new Set([
  'SUBMITTED',
  'AI_GRADED',
  'AUDITED',
  'PUBLISHED',
  'LOCKED',
])

function getProctorShiftPriorityRank(shift: ExamShift): number {
  const normalized = (shift.status ?? '').trim().toUpperCase()
  if (isActiveProctorShift(shift)) return 0
  if (normalized === 'SCHEDULED') return 1
  if (normalized === 'COMPLETED' || normalized === 'CLOSED') return 2
  return 3
}

function isActiveProctorShift(shift: ExamShift): boolean {
  const normalizedStatus = (shift.status ?? '').trim().toUpperCase()
  return normalizedStatus === 'IN_PROGRESS' || normalizedStatus === 'ACTIVE'
}

function sortProctorShiftsByPriority(
  shifts: readonly ExamShift[],
  nowMs: number = Date.now(),
): ExamShift[] {
  return [...shifts].sort((a, b) => {
    const rankA = getProctorShiftPriorityRank(a)
    const rankB = getProctorShiftPriorityRank(b)
    if (rankA !== rankB) return rankA - rankB
    const startA = Date.parse(a.startTime)
    const startB = Date.parse(b.startTime)
    const validA = Number.isFinite(startA)
    const validB = Number.isFinite(startB)
    if (!validA && !validB) return 0
    if (!validA) return 1
    if (!validB) return -1
    if (rankA === 1) {
      return Math.abs(startA - nowMs) - Math.abs(startB - nowMs)
    }
    if (rankA === 0) {
      return startA - startB
    }
    return startB - startA
  })
}

export function ProctorAttendancePage() {
  const { user } = useAuth()
  const location = useLocation()
  const [availableShifts, setAvailableShifts] = useState<ExamShift[]>([])
  const [loadingShifts, setLoadingShifts] = useState(false)
  const [shiftsError, setShiftsError] = useState('')
  const [shiftId, setShiftId] = useState(() => new URLSearchParams(location.search).get('shiftId')?.trim() ?? '')
  const [sync, setSync] = useState<RecoveryBlock>()
  const recovery = sync?.shiftId === shiftId ? sync : undefined
  const [monitor, setMonitor] = useState<ShiftAttendanceMonitor | null>(null)
  const [historicalLogs, setHistoricalLogs] = useState<ExamAntiCheatLog[]>([])
  const [selectedSeatNumber, setSelectedSeatNumber] = useState<number | null>(null)
  const [seatSheetOpen, setSeatSheetOpen] = useState(false)
  const [seatQuery, setSeatQuery] = useState('')
  const [filter, setFilter] = useState<
    'all' | 'attendance' | 'unchecked' | 'active' | 'done' | 'alerts' | 'support'
  >('all')
  const [reload, setReload] = useState(0)
  const [notice, setNotice] = useState<ExamAntiCheatLog | null>(null)
  const [acknowledgedAlertByTicket, setAcknowledgedAlertByTicket] = useState<
    Record<string, string>
  >({})
  const [photoTarget, setPhotoTarget] = useState<TicketCheckInPhotoTarget | null>(null)
  const [violationEventType, setViolationEventType] = useState('PROCTOR_REPORTED_VIOLATION')
  const [violationSeverity, setViolationSeverity] = useState('HIGH')
  const [violationDetails, setViolationDetails] = useState('')
  const [violationDetailsError, setViolationDetailsError] = useState('')
  const [violationDialogOpen, setViolationDialogOpen] = useState(false)
  const [requestSuspension, setRequestSuspension] = useState(false)
  const [violationTarget, setViolationTarget] = useState<string>()
  const violationRequestId = useRef('')
  const [directVerificationTarget, setDirectVerificationTarget] = useState<ProctorSeatItem | null>(
    null,
  )
  const [directVerificationNote, setDirectVerificationNote] = useState('')
  const [loading, setLoading] = useState(Boolean(shiftId))
  const [busy, setBusy] = useState(false)
  const loadEpochRef = useRef(0)
  const shiftsEpochRef = useRef(0)
  const loadingShiftIdRef = useRef<string | null>(null)
  const monitorShiftIdRef = useRef<string | null>(null)
  const actionPendingRef = useRef(false)
  const attendanceRefreshInFlightRef = useRef(false)

  const userId = user?.id
  const userRole = user?.role
  const normalizedRole = userRole ? canonicalRole(userRole) : null
  const canView = Boolean(normalizedRole && attendanceRoles.includes(normalizedRole))
  const canRecordAttendance = normalizedRole === 'Proctor' || normalizedRole === 'Instructor'

  const resetViolationDraft = useCallback(() => {
    setRequestSuspension(false)
    setViolationTarget(undefined)
    setViolationEventType('PROCTOR_REPORTED_VIOLATION')
    setViolationSeverity('HIGH')
    setViolationDetails('')
    setViolationDetailsError('')
  }, [])

  const loadAttendanceFor = useCallback(
    async (targetShiftId: string, options?: { force?: boolean }) => {
      if (!canView) return
      const trimmed = targetShiftId.trim()
      if (!trimmed) return
      if (!options?.force && loadingShiftIdRef.current === trimmed) return
      const epoch = ++loadEpochRef.current
      loadingShiftIdRef.current = trimmed
      setLoading(true)
      try {
        const logsPromise =
          typeof officialExamService.getAntiCheatLogs === 'function'
            ? officialExamService.getAntiCheatLogs(trimmed)
            : Promise.resolve([] as ExamAntiCheatLog[])
        const [attendanceResult, logsResult] = await Promise.allSettled([
          proctorService.getShiftAttendance(trimmed),
          logsPromise,
        ])
        if (epoch !== loadEpochRef.current) return
        if (attendanceResult.status === 'fulfilled' && attendanceResult.value) {
          if (monitorShiftIdRef.current !== attendanceResult.value.shiftId) {
            setAcknowledgedAlertByTicket({})
            setSelectedSeatNumber(null)
            setSeatSheetOpen(false)
            setSeatQuery('')
            setFilter('all')
            setNotice(null)
            setPhotoTarget(null)
            setViolationDialogOpen(false)
            resetViolationDraft()
          }
          setMonitor(attendanceResult.value)
          monitorShiftIdRef.current = attendanceResult.value.shiftId
          setHistoricalLogs(logsResult.status === 'fulfilled' ? logsResult.value : [])
        } else if (attendanceResult.status === 'rejected') {
          setMonitor(null)
          monitorShiftIdRef.current = null
          setHistoricalLogs([])
          toast.error(getErrorMessage(attendanceResult.reason))
        }
      } finally {
        if (epoch === loadEpochRef.current) {
          loadingShiftIdRef.current = null
          setLoading(false)
        }
      }
    },
    [canView, resetViolationDraft],
  )

  const refreshAttendanceQuietly = useCallback(async (targetShiftId: string) => {
    if (!targetShiftId || attendanceRefreshInFlightRef.current) return
    attendanceRefreshInFlightRef.current = true
    try {
      const latest = await proctorService.getShiftAttendance(targetShiftId)
      if (monitorShiftIdRef.current === targetShiftId) {
        setMonitor(latest)
      }
    } catch {
      // Giữ dữ liệu hiện tại; chu kỳ làm mới kế tiếp sẽ đồng bộ lại.
    } finally {
      attendanceRefreshInFlightRef.current = false
    }
  }, [])

  const activeMonitorStatusUpper = (monitor?.shiftStatus ?? '').trim().toUpperCase()
  const endReached = useShiftEndReached(monitor?.endTime)
  const receiptUnavailable = recovery?.blockedDevices === null
  const atClose = ['ENDING', 'CLOSED', 'COMPLETED'].includes(activeMonitorStatusUpper) ||
    (endReached && ['IN_PROGRESS', 'ACTIVE'].includes(activeMonitorStatusUpper))
  const disciplineOpen = useDisciplineWindow(activeMonitorStatusUpper, monitor?.startTime, monitor?.endTime)
  const isShiftReviewPollingActive =
    activeMonitorStatusUpper === 'IN_PROGRESS' ||
    activeMonitorStatusUpper === 'COMPLETED' ||
    activeMonitorStatusUpper === 'CLOSED'
  const reviews = useRoomReviews(
    canRecordAttendance && monitor?.shiftId === shiftId ? shiftId : '',
    isShiftReviewPollingActive,
    reload,
  )
  const isMonitorShiftClosed =
    activeMonitorStatusUpper === 'COMPLETED' ||
    activeMonitorStatusUpper === 'CLOSED' ||
    activeMonitorStatusUpper === 'CANCELLED' ||
    activeMonitorStatusUpper === 'PUBLISHED'

  useEffect(() => {
    const activeShiftId = monitor?.shiftId
    if (!canView || !activeShiftId || isMonitorShiftClosed) return
    const timer = window.setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return
      void refreshAttendanceQuietly(activeShiftId)
    }, 5_000)
    return () => window.clearInterval(timer)
  }, [canView, isMonitorShiftClosed, monitor?.shiftId, refreshAttendanceQuietly])

  const antiCheatHub = useAntiCheatHub(monitor?.shiftId ?? null, {
    enabled: Boolean(canView && monitor?.shiftId),
    onAlert: (alert) => {
      const activeId = monitorShiftIdRef.current
      if (activeId === alert.shiftId && priority(alert) > 0) {
        setNotice(alert)
      }
      if (activeId && isLockTriggeringAlert(alert)) {
        void refreshAttendanceQuietly(activeId)
      }
    },
    onFallbackSync: (logs) => {
      if (logs.length > 0) {
        setHistoricalLogs(logs)
      }
    },
  })

  const loadAvailableShifts = useCallback(
    async (initialShiftId?: string) => {
      if (typeof officialExamService.getShifts !== 'function') return
      const epoch = ++shiftsEpochRef.current
      setLoadingShifts(true)
      setShiftsError('')
      try {
        const query =
          (normalizedRole === 'Proctor' || normalizedRole === 'Instructor') && userId
            ? { proctorUserId: userId }
            : undefined
        const list = await officialExamService.getShifts(query)
        if (epoch !== shiftsEpochRef.current) return
        const normalizedList = Array.isArray(list) ? sortProctorShiftsByPriority(list) : []
        setAvailableShifts(normalizedList)
        if (!initialShiftId) {
          const activeShifts = normalizedList.filter(isActiveProctorShift)
          if (activeShifts.length === 1) {
            setShiftId(activeShifts[0].id)
            void loadAttendanceFor(activeShifts[0].id)
          }
        }
      } catch (loadShiftsError) {
        if (epoch !== shiftsEpochRef.current) return
        setAvailableShifts([])
        setShiftsError(
          userMessage(
            loadShiftsError,
            'Không thể tải danh sách ca thi được phân công. Vui lòng thử lại.',
          ),
        )
      } finally {
        if (epoch === shiftsEpochRef.current) {
          setLoadingShifts(false)
        }
      }
    },
    [loadAttendanceFor, normalizedRole, userId],
  )

  useEffect(() => {
    if (!canView) return
    const timer = window.setTimeout(() => {
      const params = new URLSearchParams(location.search)
      const initialShiftId = params.get('shiftId')?.trim() ?? ''
      setShiftId(initialShiftId)
      if (initialShiftId) {
        void loadAttendanceFor(initialShiftId)
      }
      void loadAvailableShifts(initialShiftId)
    }, 0)
    return () => {
      window.clearTimeout(timer)
      loadEpochRef.current += 1
      shiftsEpochRef.current += 1
      loadingShiftIdRef.current = null
    }
  }, [canView, loadAttendanceFor, loadAvailableShifts, location.search])

  const mergedAlerts = useMemo(() => {
    const seen = new Map<string, ExamAntiCheatLog>()
    for (const item of [...antiCheatHub.alerts, ...historicalLogs]) {
      if (item.shiftId !== shiftId) continue
      const key = item.clientEventId || item.id
      if (!seen.has(key)) seen.set(key, item)
    }
    return Array.from(seen.values()).sort(
      (left, right) => Date.parse(right.occurredAt) - Date.parse(left.occurredAt),
    )
  }, [antiCheatHub.alerts, historicalLogs, shiftId])
  const priorities = new Map<string, number>()
  for (const a of mergedAlerts)
    priorities.set(a.ticketId, Math.max(priority(a), priorities.get(a.ticketId) ?? 0))
  const latestAlertByTicket = useMemo(() => {
    const map = new Map<string, ExamAntiCheatLog>()
    for (const alert of mergedAlerts) {
      if (!alert.ticketId || !priority(alert) || map.has(alert.ticketId)) continue
      map.set(alert.ticketId, alert)
    }
    return map
  }, [mergedAlerts])

  useEffect(() => {
    const media = window.matchMedia?.(WIDE_ROOM_QUERY)
    if (!media) return
    const closeSheetOnWideScreen = () => {
      if (media.matches) setSeatSheetOpen(false)
    }
    media.addEventListener('change', closeSheetOnWideScreen)
    return () => media.removeEventListener('change', closeSheetOnWideScreen)
  }, [])

  const acknowledgeSeatAlerts = useCallback(
    (ticketId: string | null | undefined) => {
      if (!ticketId) return
      const latest = latestAlertByTicket.get(ticketId)
      if (!latest) return
      const key = alertKey(latest)
      setAcknowledgedAlertByTicket((prev) =>
        prev[ticketId] === key ? prev : { ...prev, [ticketId]: key },
      )
    },
    [latestAlertByTicket],
  )

  const renderedSeats: ProctorSeatItem[] = useMemo(
    () => (monitor ? buildRoomSeats(monitor) : []),
    [monitor],
  )
  const term = searchable(seatQuery)
  const room = renderedSeats.filter(isAssignedSeat).map((seat) => {
    const meta = seatState(seat, recovery)
    const latest = latestAlertByTicket.get(seat.ticketId ?? '')
    const unread = !!latest && acknowledgedAlertByTicket[latest.ticketId] !== alertKey(latest)
    return {
      seat,
      meta,
      unread,
      flags: {
        attendance: seat.isCheckedIn,
        unchecked: !seat.isCheckedIn,
        active: meta.active && !!seat.examStartedAt,
        done: meta.received,
        alerts: unread,
        support: meta.help,
      },
    }
  })
  const results = room.filter(({ seat }) => matchesSeat(seat, term))
  const showReceiptWarning = atClose && room.some(({ seat, meta }) =>
    meta.waitingForReceipt ||
    (receiptUnavailable && !meta.suspended && seat.status !== 'ABSENT' && !!seat.examStartedAt),
  )
  const filters = [
    [
      'attendance',
      'Đã điểm danh',
      results.filter((r) => r.flags.attendance).length + '/' + results.length,
    ],
    ['unchecked', 'Chưa điểm danh', results.filter((r) => r.flags.unchecked).length],
    ['active', 'Đang thi', results.filter((r) => r.flags.active).length],
    ['done', 'Đã nộp bài', recovery?.confirmed ? results.filter((r) => r.flags.done).length : '—'],
    ['alerts', 'Cảnh báo mới', results.filter((r) => r.flags.alerts).length],
    ['support', 'Cần hỗ trợ', results.filter((r) => r.flags.support).length],
  ] as const
  const matches = new Set(
    results
      .filter(({ flags }) => filter === 'all' || flags[filter])
      .map(({ seat }) => seat.seatNumber),
  )
  const noticeSeat = notice && renderedSeats.find((s) => s.ticketId === notice.ticketId)
  function chooseSeat(seat: ProctorSeatItem) {
    if (!matches.has(seat.seatNumber)) {
      setFilter('all')
      setSeatQuery('')
    }
    if (selectedSeatNumber !== seat.seatNumber) resetViolationDraft()
    setSelectedSeatNumber(seat.seatNumber)
    setViolationDetailsError('')
    acknowledgeSeatAlerts(seat.ticketId)
    if (notice?.ticketId === seat.ticketId) setNotice(null)
    setSeatSheetOpen(!(window.matchMedia?.(WIDE_ROOM_QUERY).matches ?? window.innerWidth >= 1024))
  }

  const selectedSeat =
    renderedSeats.find((seat) => seat.seatNumber === selectedSeatNumber && isAssignedSeat(seat)) ??
    renderedSeats.find((seat) => matches.has(seat.seatNumber)) ??
    null
  // Pin the first match until the next explicit search or filter change.
  // Live attendance updates must not move the action buttons to another student.
  if (selectedSeat && selectedSeatNumber == null) setSelectedSeatNumber(selectedSeat.seatNumber)
  const showSeatSheet = seatSheetOpen && selectedSeat?.seatNumber === selectedSeatNumber
  const selectedSeatAlerts = useMemo(() => {
    if (!selectedSeat?.ticketId) return []
    return mergedAlerts.filter((alert) => alert.ticketId === selectedSeat.ticketId)
  }, [mergedAlerts, selectedSeat])

  const attendanceRestriction = monitor?.isAttendanceLocked
    ? 'Sổ điểm danh đã khóa.'
    : monitor?.isAttendanceWindowOpen === false ? 'Chưa đến giờ điểm danh.' : ''

  const updateSeat = async (seat: ProctorSeatItem, present: boolean) => {
    if (attendanceRestriction || (!present && seat.examStartedAt)) return
    if (!seat.ticketId || !canRecordAttendance || actionPendingRef.current || busy) return
    actionPendingRef.current = true
    setBusy(true)
    try {
      await proctorService.updateTicketAttendance(seat.ticketId, {
        isPresent: present,
      })
      toast.success(
        present
          ? `Đã điểm danh ghế ${seat.seatNumber}.`
          : `Đã ghi nhận ghế ${seat.seatNumber} vắng.`,
      )
      await loadAttendanceFor(monitor?.shiftId || shiftId, { force: true })
    } catch (actionError) {
      toast.error(getErrorMessage(actionError))
      void refreshAttendanceQuietly(shiftId)
    } finally {
      actionPendingRef.current = false
      setBusy(false)
    }
  }

  const openDirectVerificationDialog = (seat: ProctorSeatItem) => {
    if (!seat.ticketId || !canRecordAttendance || busy) return
    setDirectVerificationTarget(seat)
    setDirectVerificationNote('')
  }

  const closeDirectVerificationDialog = () => {
    if (actionPendingRef.current || busy) return
    setDirectVerificationTarget(null)
    setDirectVerificationNote('')
  }

  const confirmDirectVerification = async () => {
    const seat = directVerificationTarget
    if (!seat?.ticketId || !canRecordAttendance || actionPendingRef.current || busy) return
    actionPendingRef.current = true
    setBusy(true)
    try {
      await proctorService.confirmDirectCheckInVerification(
        seat.ticketId,
        directVerificationNote.trim(),
      )
      toast.success(`Đã xác nhận đối chiếu trực tiếp cho ghế ${seat.seatNumber}.`)
      await loadAttendanceFor(monitor?.shiftId || shiftId, { force: true })
      setDirectVerificationTarget(null)
      setDirectVerificationNote('')
    } catch (actionError) {
      toast.error(getErrorMessage(actionError))
    } finally {
      actionPendingRef.current = false
      setBusy(false)
    }
  }

  const reportViolation = async () => {
    if (
      !monitor?.shiftId ||
      !selectedSeat?.ticketId ||
      selectedSeat.ticketId !== violationTarget ||
      (requestSuspension && !canRequestSuspension) ||
      !canRecordAttendance ||
      actionPendingRef.current ||
      busy
    ) {
      return
    }
    if (violationDetails.trim().length < 5) {
      setViolationDetailsError('Chi tiết biên bản vi phạm cần ít nhất 5 ký tự.')
      return
    }
    actionPendingRef.current = true
    setViolationDetailsError('')
    setBusy(true)
    try {
      const payload: RecordProctorViolationRequest & { clientEventId: string } = {
        ticketId: selectedSeat.ticketId,
        eventType: violationEventType,
        severity: violationSeverity,
        details: violationDetails.trim(),
        clientEventId: violationRequestId.current,
        requestSuspension,
      }
      await proctorService.recordViolation(monitor.shiftId, payload)
      toast.success(
        requestSuspension
          ? 'Đã chuyển đề nghị đình chỉ đến Khảo thí.'
          : `Đã ghi nhận biên bản vi phạm tại ghế #${selectedSeat.seatNumber} vào nhật ký giám sát phòng thi.`,
      )
      if (requestSuspension) setReload((n) => n + 1)
      resetViolationDraft()
      setViolationDialogOpen(false)
      await loadAttendanceFor(monitor.shiftId || shiftId, { force: true })
    } catch (actionError) {
      toast.error(getErrorMessage(actionError))
    } finally {
      actionPendingRef.current = false
      setBusy(false)
    }
  }

  const openViolationDialog = () => {
    setViolationTarget(selectedSeat?.ticketId ?? undefined)
    violationRequestId.current = createClientEventId()
    setViolationDetailsError('')
    setViolationDialogOpen(true)
  }

  const closeViolationDialog = () => {
    if (busy) return
    setViolationDialogOpen(false)
    resetViolationDraft()
  }

  if (!canView) {
    return <div role="alert">Chỉ Giám thị được phân công và Khảo thí được truy cập ca thi.</div>
  }

  const currentShift = availableShifts.find((item) => item.id === shiftId) ?? null
  const activeShifts = availableShifts.filter(isActiveProctorShift)
  const shiftHeaderName =
    monitor?.shiftName ??
    currentShift?.shiftName ??
    (shiftId ? 'Đang tải thông tin ca…' : 'Phòng thi')
  const shiftHeaderRoom = monitor?.roomLab ?? currentShift?.roomLab ?? ''
  const shiftHeaderStart = monitor?.startTime ?? currentShift?.startTime ?? ''
  const shiftHeaderEnd = monitor?.endTime ?? currentShift?.endTime ?? ''
  const shiftHeaderStatus = monitor?.shiftStatus ?? currentShift?.status ?? ''
  const shiftHeaderStatusUpper = shiftHeaderStatus.trim().toUpperCase()
  const seatReviews =
    reviews?.data
      .filter((review) => review.ticketId === selectedSeat?.ticketId && review.status !== 'OPEN')
      .sort((a, b) => Date.parse(b.queuedAt) - Date.parse(a.queuedAt)) ?? []
  const pendingDisciplineTicketIds = new Set(
    (reviews?.data ?? [])
      .filter((review) => review.kind === 'DISCIPLINE' && review.status === 'FORWARDED')
      .map((review) => review.ticketId),
  )
  const hasPendingDisciplineReview = seatReviews.some(
    (r) => r.kind === 'DISCIPLINE' && r.status === 'FORWARDED',
  )
  const canRequestSuspension =
    disciplineOpen &&
    selectedSeat?.status?.toUpperCase() === 'IN_PROGRESS' &&
    canSuspendTicket(selectedSeat ?? undefined) &&
    !hasPendingDisciplineReview

  function afterIssue() {
    setReload((x) => x + 1)
    void refreshAttendanceQuietly(shiftId)
  }
  const seatDetails =
    selectedSeat && isAssignedSeat(selectedSeat)
      ? (() => {
          const seatStatusUpper = (selectedSeat.status ?? '').trim().toUpperCase()
          const isShiftAttendanceClosed =
            shiftHeaderStatusUpper === 'COMPLETED' ||
            shiftHeaderStatusUpper === 'CLOSED' ||
            shiftHeaderStatusUpper === 'CANCELLED' ||
            shiftHeaderStatusUpper === 'PUBLISHED'
          const isSeatHardLocked = Boolean((selectedSeat as { isLocked?: boolean }).isLocked)
          const isViolationActionLocked =
            isSeatHardLocked ||
            seatStatusUpper === 'LOCKED' ||
            seatStatusUpper === 'PUBLISHED' ||
            shiftHeaderStatusUpper === 'CANCELLED' ||
            shiftHeaderStatusUpper === 'PUBLISHED'
          const isDirectVerificationLocked =
            isShiftAttendanceClosed ||
            selectedSeat.isSuspended ||
            isSeatHardLocked ||
            seatStatusUpper === 'LOCKED' ||
            seatStatusUpper === 'SUBMITTED' ||
            seatStatusUpper === 'AI_GRADED' ||
            seatStatusUpper === 'AUDITED' ||
            seatStatusUpper === 'PUBLISHED'
          const isSeatAttendanceLocked =
            Boolean(attendanceRestriction) ||
            isShiftAttendanceClosed ||
            selectedSeat.isSuspended ||
            NON_EDITABLE_ATTENDANCE_STATUSES.has(seatStatusUpper)
          const canMarkPresent = !busy && !selectedSeat.isCheckedIn && !isSeatAttendanceLocked
          const canUndoCheckIn = Boolean(
            canRecordAttendance &&
            selectedSeat.ticketId &&
            selectedSeat.isCheckedIn &&
            seatStatusUpper === 'IN_PROGRESS' &&
            !selectedSeat.examStartedAt &&
            !selectedSeat.submittedAt &&
            !selectedSeat.deviceId &&
            !(selectedSeat.deviceUnlockCount && selectedSeat.deviceUnlockCount > 0) &&
            !selectedSeat.isSuspended &&
            !attendanceRestriction && !isShiftAttendanceClosed,
          )
          const statusMeta = seatState(selectedSeat, recovery)
          const row = recovery?.tickets?.get(selectedSeat.ticketId ?? '')

          return (
            <>
              <StudentHeader
                key={'header-' + selectedSeat.ticketId}
                selectedSeat={selectedSeat}
                statusMeta={statusMeta}
                showSeatSheet={showSeatSheet}
              />

              <div
                key={selectedSeat.ticketId}
                onClick={event => revealLog(event.currentTarget, event.target)}
                className="proctor-seat-detail min-h-0 space-y-3 overflow-y-auto p-3 motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-right-1 motion-safe:duration-200 lg:flex-1"
              >
                {selectedSeat.directCheckInVerificationStatus === 'PENDING' ? (
                  <div className="rounded-xl border border-[#e8c781] bg-[#fff9eb] p-3 text-sm text-[#744900]">
                    <strong>Cần đối chiếu trực tiếp</strong>
                    <p className="mt-1">
                      Lý do:{' '}
                      {selectedSeat.directCheckInVerificationReason || 'Camera không khả dụng'}
                    </p>
                    <Button
                      type="button"
                      className="mt-3 min-h-10"
                      disabled={!canRecordAttendance || busy || isDirectVerificationLocked}
                      title={
                        isDirectVerificationLocked
                          ? 'Vé thi đã nộp/khóa hoặc ca thi đã đóng, không thể xác nhận đối chiếu.'
                          : undefined
                      }
                      onClick={() => openDirectVerificationDialog(selectedSeat)}
                    >
                      Xác nhận đã đối chiếu
                    </Button>
                  </div>
                ) : null}
                {selectedSeat.directCheckInVerificationStatus === 'CONFIRMED' ? (
                  <p className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm font-semibold text-emerald-800">
                    Đã xác nhận đối chiếu trực tiếp lúc{' '}
                    {formatClock(selectedSeat.directCheckInVerificationConfirmedAtUtc ?? null)}.
                  </p>
                ) : null}
                {selectedSeat.hasCheckInPhoto && selectedSeat.ticketId && (
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => {
                      if (!selectedSeat.ticketId) return
                      setPhotoTarget({
                        ticketId: selectedSeat.ticketId,
                        studentCode: selectedSeat.studentCode,
                        fullName: selectedSeat.fullName,
                        seatNumber: selectedSeat.seatNumber,
                        capturedAtUtc: selectedSeat.checkInPhotoCapturedAtUtc ?? null,
                      })
                    }}
                  >
                    <Camera className="size-4" aria-hidden="true" />
                    Xem ảnh điểm danh
                  </Button>
                )}
                <StudentTimes selectedSeat={selectedSeat} received={statusMeta.received} />
                {statusMeta.received && statusMeta.suspended ? (
                  <p className="text-sm font-semibold">Đã nộp bài.</p>
                ) : statusMeta.waitingForReceipt ? (
                  <p className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
                    Chưa xác nhận nộp bài. Sinh viên cần ở lại phòng.
                  </p>
                ) : !seatReviews.some(
                    (review) =>
                      review.kind === 'SESSION_INTERRUPTED' &&
                      ['FORWARDED', 'APPROVED', 'DENIED'].includes(review.status),
                  ) &&
                  (statusMeta.help || row?.resumeState === 'BLOCKED') &&
                  selectedSeat.directCheckInVerificationStatus !== 'PENDING' ? (
                  <p className="rounded-lg bg-amber-50 p-2 text-sm text-amber-900">
                    {row?.resumeState === 'HOLD'
                      ? statusMeta.forwarded
                        ? 'Đã chuyển sự cố đến Khảo thí.'
                        : 'Xác minh sự cố tại ghế trước khi báo cáo.'
                      : row?.resumeState === 'RESUME_READY'
                        ? 'Khảo thí đã cho phép thi tiếp.'
                        : row?.resumeState === 'BLOCKED'
                          ? 'Khảo thí đã từ chối cho thi tiếp.'
                          : 'Kiểm tra tình trạng máy thi tại ghế.'}
                  </p>
                ) : null}

                {selectedSeat.suspensionReason
                  ? (() => {
                      const formattedSuspension = formatSuspensionReason(
                        selectedSeat.suspensionReason,
                      )
                      return (
                        <p className="shrink-0 rounded-xl border border-[#f3c2c8] bg-[#fdecec] px-2.5 py-2 text-xs font-semibold text-[#a43c47]">
                          {formattedSuspension.startsWith('Đình chỉ') ||
                          formattedSuspension.startsWith('Đã đình chỉ')
                            ? formattedSuspension
                            : `Đình chỉ: ${formattedSuspension}`}
                        </p>
                      )
                    })()
                  : null}
                {hasPendingDisciplineReview && !selectedSeat.isSuspended && !seatReviews.some(item => item.kind === 'DISCIPLINE' && item.status === 'FORWARDED') ? (
                  <p
                    role="status"
                    className="shrink-0 rounded-xl border border-amber-300 bg-amber-50 px-2.5 py-2 text-xs font-semibold text-amber-900"
                  >
                    Đang chờ Khảo thí xem xét đề nghị đình chỉ.
                  </p>
                ) : null}
                {canRecordAttendance &&
                  row?.incidents.map((item) => (
                    <DeliveryCheck
                      key={item.id}
                      item={item}
                      disabled={
                        busy ||
                        shiftHeaderStatusUpper !== 'IN_PROGRESS' ||
                        isSeatHardLocked ||
                        !!selectedSeat.isSuspended
                      }
                      refresh={afterIssue}
                    />
                  ))}
                <RoomReviews items={seatReviews} />
                {selectedSeatAlerts.length > 0 && <MonitoringEventList logs={selectedSeatAlerts} />}
              </div>
              <div className="shrink-0 border-t border-slate-200 bg-slate-50 p-3 empty:hidden">
                {canRecordAttendance && selectedSeat.ticketId && !selectedSeat.isCheckedIn ? (
                  <div className="shrink-0 space-y-1.5">
                    <div className="grid grid-cols-2 gap-2">
                      <Button
                        type="button"
                        disabled={!canMarkPresent}
                        title={
                          isShiftAttendanceClosed
                            ? 'Ca thi đã kết thúc hoặc bị hủy — không thể cập nhật điểm danh.'
                            : isSeatAttendanceLocked
                              ? 'Vé thi đã nộp bài hoặc bị khóa, không thể điểm danh.'
                              : undefined
                        }
                        onClick={() => void updateSeat(selectedSeat, true)}
                        className="min-h-11 px-2.5 sm:px-4"
                      >
                        <UserCheck className="size-4 shrink-0" aria-hidden="true" /> Có mặt
                      </Button>
                      <Button
                        type="button"
                        variant="danger"
                        disabled={!canMarkPresent}
                        title={
                          isShiftAttendanceClosed
                            ? 'Ca thi đã kết thúc hoặc bị hủy — không thể cập nhật điểm danh.'
                            : isSeatAttendanceLocked
                              ? 'Vé thi đã nộp bài hoặc bị khóa, không thể báo vắng.'
                              : undefined
                        }
                        onClick={() => void updateSeat(selectedSeat, false)}
                        className="min-h-11 px-2.5 sm:px-4"
                      >
                        <UserX className="size-4 shrink-0" aria-hidden="true" /> Báo vắng
                      </Button>
                    </div>
                    {isSeatAttendanceLocked ? (
                      <p className="rounded-xl border border-[#f2d091] bg-[#fff9eb] px-2.5 py-2 text-xs font-semibold text-[#8c5a00]">
                        {attendanceRestriction || (isShiftAttendanceClosed
                          ? 'Ca thi đã kết thúc hoặc bị hủy — không thể cập nhật điểm danh.'
                          : 'Vé đã nộp/khóa — không thể điểm danh.')}
                      </p>
                    ) : null}
                  </div>
                ) : null}

                {canRecordAttendance && selectedSeat.ticketId && selectedSeat.isCheckedIn ? (
                  <div className="shrink-0 space-y-2">
                    {canUndoCheckIn ? (
                      <Button
                        type="button"
                        variant="outline"
                        disabled={busy}
                        onClick={() => void updateSeat(selectedSeat, false)}
                        className="min-h-10 w-full"
                      >
                        <UserX className="size-4 shrink-0" aria-hidden="true" />
                        Hoàn tác điểm danh
                      </Button>
                    ) : null}
                    <div className="flex flex-wrap gap-2 [&>button]:min-h-10 [&>button]:flex-1 [&>button]:px-2 [&>button]:text-xs [&>button]:whitespace-nowrap">
                      {row && !isShiftAttendanceClosed && (
                        <ReportIssue
                          key={row.ticketId + row.incidents.length + row.resumeState}
                          row={row}
                          seat={selectedSeat}
                          shiftId={shiftId}
                          nested={showSeatSheet}
                          onSent={afterIssue}
                        />
                      )}
                      <Button
                        type="button"
                        variant="danger"
                        disabled={busy || isViolationActionLocked}
                        title={
                          isViolationActionLocked
                            ? 'Vé thi đã khóa/công bố hoặc ca thi đã hủy, không thể ghi nhận thêm vi phạm.'
                            : undefined
                        }
                        onClick={openViolationDialog}
                      >
                        <ShieldAlert className="size-4 shrink-0" aria-hidden="true" />
                        Lập biên bản
                      </Button>
                    </div>
                  </div>
                ) : null}
              </div>
            </>
          )
        })()
      : null

  // Show the complete room once, without flashing the empty shift selector or a partial header.
  if (shiftId && loading && !monitor) {
    return (
      <div key="room-loading" className="motion-safe:animate-in motion-safe:fade-in motion-safe:duration-200" role="status">
        <span className="sr-only">Đang tải sơ đồ phòng thi…</span>
        <div aria-hidden="true" className="space-y-2">
          <div className="h-36 rounded-2xl border border-[#C6DCF6] bg-[#F4FAFF]" />
          <div className="grid gap-3 lg:grid-cols-[minmax(0,1fr)_minmax(20rem,31%)]">
            <div className="h-10 max-w-80 rounded-xl bg-white" />
            <div className="hidden h-96 rounded-2xl bg-white lg:block" />
          </div>
        </div>
      </div>
    )
  }

  return (
    <div lang="vi" className="exam-motion space-y-3 pb-1 motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-bottom-2 motion-safe:duration-200">
      <RoomMonitorHeader
        id="proctor-shift-title"
        title={shiftHeaderName}
        room={shiftHeaderRoom}
        start={shiftHeaderStart}
        end={shiftHeaderEnd}
        status={shiftHeaderStatus}
        interrupted={['offline', 'reconnecting'].includes(antiCheatHub.status)}
        back={<BackLink to="/proctor">Ca coi thi</BackLink>}
        sectionClassName="shadow-md"
        headerClassName="border-b border-[#CBD8E6] bg-none bg-[#F4FBFD] px-4 py-3 sm:px-5 sm:py-4"
        actions={
          <>
            {canRecordAttendance &&
              monitor?.shiftId === shiftId &&
              activeMonitorStatusUpper === 'IN_PROGRESS' && (
                <GroupReport
                  key={shiftId}
                  shiftId={shiftId}
                  room={shiftHeaderRoom}
                  seats={renderedSeats}
                  tickets={recovery?.tickets}
                  onSent={afterIssue}
                />
              )}
            {receiptUnavailable && !showReceiptWarning && !isMonitorShiftClosed && (
              <span role="status" title="Chưa cập nhật được trạng thái nộp bài. Hãy làm mới.">
                <AlertTriangle aria-hidden="true" className="size-5 text-amber-700" />
                <span className="sr-only">Chưa cập nhật được trạng thái nộp bài. Hãy làm mới.</span>
              </span>
            )}
            <Button
              variant="outline"
              disabled={loading || !shiftId}
              onClick={() => {
                setReload((x) => x + 1)
                void loadAttendanceFor(shiftId, { force: true })
              }}
            >
              <RefreshCw className={cn('size-4', loading && 'animate-spin motion-reduce:animate-none')} />
              Làm mới
            </Button>
          </>
        }
      >
        {monitor && <RoomStatusFilter items={filters} value={filter} onChange={(next) => { setFilter(next); setSelectedSeatNumber(null) }} />}
      </RoomMonitorHeader>
      {monitor?.attendanceOpensAtUtc && monitor.attendanceClosesAtUtc && (
        <p role="status" className="rounded-xl border bg-white px-3 py-2 text-sm">
          Điểm danh từ {formatClock(monitor.attendanceOpensAtUtc)} đến {formatClock(monitor.attendanceClosesAtUtc)}.
          {attendanceRestriction && <strong> {attendanceRestriction}</strong>}
        </p>
      )}
      {pendingDisciplineTicketIds.size > 0 && (
        <p
          role="status"
          className="rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-sm font-medium text-amber-950"
        >
          Có {pendingDisciplineTicketIds.size} đề nghị đình chỉ đang chờ Khảo thí xem xét.
        </p>
      )}
      {reviews?.stale && (
        <p role="status" className="text-sm text-amber-900">
          Chưa cập nhật được trạng thái yêu cầu. Vui lòng làm mới phòng thi.
        </p>
      )}
      {showReceiptWarning && (
        <p role="status" className="rounded-xl bg-amber-50 px-3 py-2 text-sm text-amber-900">
          Chỉ giữ lại sinh viên chưa được xác nhận nộp bài để kiểm tra.
        </p>
      )}
      {noticeSeat && notice && (
        <div
          role="status"
          className="fixed right-5 bottom-5 z-40 max-w-[90vw] motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-bottom-2 motion-safe:duration-200 rounded-xl border border-amber-300 bg-white p-3 text-sm shadow-lg"
        >
          <strong>Ghế {noticeSeat.seatNumber}</strong> · {formatEventTypeLabel(notice.eventType)}{' '}
          <button
            className="ml-2 font-semibold text-blue-800 underline"
            onClick={() => {
              setFilter('all')
              setSeatQuery('')
              chooseSeat(noticeSeat)
            }}
          >
            Xem ngay
          </button>
        </div>
      )}

      {shiftsError ? (
        <SectionLoadError heading="Danh sách ca coi thi" title={shiftsError} onRetry={() => void loadAvailableShifts(shiftId)} disabled={loadingShifts} />
      ) : null}

      {monitor && monitor.shiftId === shiftId && (
        <ExamRecoveryPanel
          key={shiftId}
          shiftId={shiftId}
          shiftEndTimeUtc={monitor.endTime}
          snapshotOnly
          reloadKey={reload + (antiCheatHub.incidentRevision ?? 0)}
          seats={monitor.seats}
          onBlock={setSync}
          onMutated={() => void loadAttendanceFor(shiftId, { force: true })}
          officer={normalizedRole === 'ExaminationOfficer'}
          live={monitor.shiftStatus.toLowerCase() === 'in_progress'}
        />
      )}
      {(loading || loadingShifts) && !monitor && !shiftId ? (
        <LoadingState label="Đang tải ca coi thi…" className="min-h-48" />

      ) : !shiftId && activeShifts.length > 1 ? (
        <EmptyState
          icon={Armchair}
          title="Chọn ca đang diễn ra"
          description="Bạn có nhiều ca đang diễn ra. Chọn đúng ca để mở sơ đồ phòng thi."
          action={activeShifts.map((shift) => (
            <Link
              key={shift.id}
              to={`/proctor/attendance?shiftId=${encodeURIComponent(shift.id)}`}
              className={cn(ds.outlineButton, 'min-h-11 max-w-full no-underline')}
            >
              {shift.shiftName} · {shift.roomLab}
            </Link>
          ))}
        />
      ) : !shiftId ? (
        <EmptyState
          icon={Armchair}
          title="Không có ca đang diễn ra"
          description="Xem Lịch phân công để tìm ca sắp tới, hoặc Lịch sử coi thi để xem lại ca đã kết thúc."
          action={
            <>
              <BackLink
                to="/proctor"
                className={cn(ds.primaryButton, 'no-underline hover:no-underline')}
              >
                Về danh sách ca
              </BackLink>
              <Link to="/proctor/history" className={cn(ds.outlineButton, 'min-h-10 no-underline')}>
                Xem lịch sử coi thi
              </Link>
            </>
          }
        />
      ) : !monitor ? (
        <SectionLoadError heading="Sơ đồ phòng thi" title="Không tải được sơ đồ ca" onRetry={() => void loadAttendanceFor(shiftId, { force: true })} />
      ) : (
        <div className="grid gap-3 lg:grid-cols-[minmax(0,1fr)_minmax(20rem,31%)] lg:items-start">
          {renderedSeats.length === 0 ? (
            <EmptyState
              icon={Armchair}
              title="Chưa có thí sinh được xếp ghế"
              description="Ca này chưa có vé/ghế được phân cho sinh viên."
              compact
            />
          ) : (
            <RoomSeatGrid
              seats={renderedSeats}
              selected={selectedSeat?.seatNumber}
              recovery={recovery}
              matches={matches}
              query={seatQuery}
              onQuery={(next) => { setSeatQuery(next); setSelectedSeatNumber(null) }}
              filtered={filter !== 'all'}
              reset={() => {
                setSeatQuery('')
                setFilter('all')
              }}
              onSelect={chooseSeat}
              indicator={(seat) => {
                const level = priorities.get(seat.ticketId ?? '') ?? 0
                const latestAlert = seat.ticketId
                  ? (latestAlertByTicket.get(seat.ticketId) ?? null)
                  : null
                const latestKey = latestAlert ? alertKey(latestAlert) : null
                const hasUnreadAlert = Boolean(
                  seat.ticketId &&
                  latestKey &&
                  acknowledgedAlertByTicket[seat.ticketId] !== latestKey,
                )
                const statusMeta = seatState(seat, recovery)
                const alertTitle = latestAlert
                  ? `${formatSeverityLabel(latestAlert.severity)} · ${formatEventTypeLabel(latestAlert.eventType)}`
                  : undefined
                return {
                  level,
                  title: alertTitle,
                  icons: (
                    <>
                      {' '}
                      {seat.ticketId && pendingDisciplineTicketIds.has(seat.ticketId) && (
                        <ShieldAlert
                          className="size-4 shrink-0 text-rose-700"
                          aria-label="Chờ xem xét đình chỉ"
                        />
                      )}
                      {statusMeta.help && (
                        <LifeBuoy
                          className="size-4 shrink-0 text-amber-700"
                          aria-label="Cần hỗ trợ"
                        />
                      )}
                      {!!level && (
                        <AlertTriangle
                          aria-label={hasUnreadAlert ? 'Cảnh báo mới' : 'Đã xem cảnh báo'}
                          className={cn(
                            'size-4 shrink-0',
                            level >= 2 ? 'text-red-700' : 'text-amber-700',
                            hasUnreadAlert && 'fill-amber-200',
                          )}
                        />
                      )}
                    </>
                  ),
                }
              }}
            />
          )}

          {!showSeatSheet && renderedSeats.some(isAssignedSeat) ? (
            <StudentInspector label="Chi tiết thí sinh" desktopOnly>
              {seatDetails ?? <p className="p-4 text-sm font-medium text-slate-600">Không có thí sinh được chọn</p>}
            </StudentInspector>
          ) : null}
        </div>
      )}

      <FormDialog
        open={showSeatSheet && Boolean(seatDetails)}
        title="Chi tiết thí sinh"
        icon={Armchair}
        size="md"
        variant="calm"
        headerClassName={proctorDetailHeader}
        spacing="custom"
        bodyClassName="p-0 pb-[env(safe-area-inset-bottom)]"
        busy={busy}
        onClose={() => setSeatSheetOpen(false)}
      >
        {seatDetails}
      </FormDialog>

      <FormDialog
        open={Boolean(directVerificationTarget?.ticketId)}
        title="Xác nhận đối chiếu trực tiếp"
        eyebrow="ĐIỂM DANH · GIÁM THỊ"
        icon={UserCheck}
        size="sm"
        variant="calm"
        nested={showSeatSheet}
        busy={busy}
        onClose={closeDirectVerificationDialog}
        footer={
          <DialogFooter variant="calm">
            <Button
              type="button"
              variant="outline"
              onClick={closeDirectVerificationDialog}
              disabled={busy}
            >
              Hủy
            </Button>
            <Button
              type="button"
              onClick={() => void confirmDirectVerification()}
              disabled={busy || !directVerificationTarget?.ticketId}
            >
              {busy ? (
                <LoaderCircle className="size-4 animate-spin" aria-hidden="true" />
              ) : (
                <UserCheck className="size-4" aria-hidden="true" />
              )}
              {busy ? 'Đang xác nhận…' : 'Xác nhận đã đối chiếu'}
            </Button>
          </DialogFooter>
        }
      >
        <div className="space-y-4">
          <div className="rounded-xl border border-[#d8c28b] bg-[#fff9eb] p-3.5 text-sm text-[#744900]">
            <strong>
              Ghế #{String(directVerificationTarget?.seatNumber ?? 0).padStart(2, '0')} ·{' '}
              {directVerificationTarget?.studentCode}
            </strong>
            <p className="mt-1.5">
              Chỉ xác nhận sau khi đã đối chiếu đúng sinh viên. Hành động này được lưu vào nhật ký
              kiểm toán.
            </p>
          </div>
          <TextareaField
            id="direct-verification-note"
            label="Ghi chú đối chiếu (không bắt buộc)"
            rows={3}
            maxLength={500}
            value={directVerificationNote}
            onChange={(event) => setDirectVerificationNote(event.target.value)}
            placeholder="Ví dụ: Đã đối chiếu thẻ sinh viên trực tiếp."
            disabled={busy}
          />
        </div>
      </FormDialog>

      <FormDialog
        open={
          violationDialogOpen && !!violationTarget && selectedSeat?.ticketId === violationTarget
        }
        titleId="proctor-violation-title"
        title="Lập biên bản"
        icon={ShieldAlert}
        size="sm"
        variant="calm"
        headerClassName={proctorDetailHeader}
        nested={showSeatSheet}
        busy={busy}
        onClose={closeViolationDialog}
        footer={
          <DialogFooter variant="calm">
            <Button
              type="button"
              variant="outline"
              onClick={closeViolationDialog}
              disabled={busy}
              className="min-h-11"
            >
              Hủy
            </Button>
            <Button
              type="submit"
              form="proctor-violation-form"
              disabled={
                busy || !selectedSeat?.ticketId || (requestSuspension && !canRequestSuspension)
              }
              className="min-h-11"
            >
              {busy ? (
                <LoaderCircle
                  className="size-4 shrink-0 animate-spin motion-reduce:animate-none"
                  aria-hidden="true"
                />
              ) : (
                <ShieldAlert className="size-4 shrink-0" aria-hidden="true" />
              )}
              {busy ? 'Đang gửi…' : 'Gửi biên bản'}
            </Button>
          </DialogFooter>
        }
      >
        <form
          id="proctor-violation-form"
          className="grid gap-4"
          noValidate
          onSubmit={(event) => {
            event.preventDefault()
            void reportViolation()
          }}
        >
          {selectedSeat ? (
            <div className="rounded-xl border border-[#CBD8E6] bg-[#F8FBFD] p-3">
              <SeatIdentity seat={selectedSeat} />
            </div>
          ) : null}

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="grid min-w-0 gap-1.5">
              <span className={fieldLabelClass()}>Loại vi phạm</span>
              <FilterDropMenu
                label="Loại vi phạm"
                disabled={busy}
                value={violationEventType}
                options={violationTypeOptions}
                onChange={setViolationEventType}
                menuMinWidth={ds.filterMenuMinWidth}
                buttonClassName="min-h-11 rounded-xl focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1C4D8D]"
              />
            </div>
            <div className="grid min-w-0 gap-1.5">
              <span className={fieldLabelClass()}>Mức độ</span>
              <FilterDropMenu
                label="Mức độ"
                disabled={busy}
                value={violationSeverity}
                options={violationSeverityOptions}
                onChange={setViolationSeverity}
                menuMinWidth={ds.filterMenuMinWidth}
                buttonClassName="min-h-11 rounded-xl focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1C4D8D]"
              />
            </div>
          </div>

          <TextareaField
            label="Nội dung biên bản"
            rows={4}
            required
            disabled={busy}
            error={violationDetailsError}
            className="text-base sm:text-sm"
            value={violationDetails}
            onChange={(event) => {
              setViolationDetails(event.target.value)
              if (violationDetailsError) setViolationDetailsError('')
            }}
            placeholder="Mô tả hành vi vi phạm trong phòng thi..."
          />
          {hasPendingDisciplineReview ? (
            <p role="status" className="rounded-lg border border-amber-200 bg-amber-50 p-2.5 text-xs font-medium text-amber-900">
              Thí sinh này đã có đề nghị đình chỉ đang chờ Khảo thí xem xét.
            </p>
          ) : (canRequestSuspension || requestSuspension) && (
            <fieldset className="space-y-2 rounded-xl border border-slate-200 bg-slate-50 px-3 pb-3 text-sm text-blue-950" disabled={busy}>
              <legend className="font-semibold">Hình thức xử lý</legend>
              <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-slate-200 bg-white p-2.5 has-checked:border-blue-700 has-checked:bg-blue-50">
                <input
                  type="radio"
                  name="discipline"
                  checked={!requestSuspension}
                  onChange={() => setRequestSuspension(false)}
                />
                Chỉ ghi nhận biên bản
              </label>
              <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-slate-200 bg-white p-2.5 has-checked:border-blue-700 has-checked:bg-blue-50">
                <input
                  type="radio"
                  name="discipline"
                  disabled={!canRequestSuspension}
                  checked={requestSuspension}
                  onChange={() => setRequestSuspension(true)}
                />
                Đề nghị Khảo thí xem xét đình chỉ
              </label>
              {requestSuspension && (
                <p className="rounded-lg bg-amber-50 p-2 text-xs text-amber-900">
                  {canRequestSuspension
                    ? 'Đề nghị này không tạm khóa bài thi. Khảo thí sẽ xem xét và quyết định.'
                    : 'Trạng thái vé đã thay đổi. Không thể gửi đề nghị đình chỉ.'}
                </p>
              )}
            </fieldset>
          )}
        </form>
      </FormDialog>
      <TicketCheckInPhotoDialog
        key={photoTarget?.ticketId ?? 'proctor-photo-closed'}
        showTechnicalDetails={false}
        open={Boolean(photoTarget)}
        target={photoTarget}
        onClose={() => setPhotoTarget(null)}
      />
    </div>
  )
}
