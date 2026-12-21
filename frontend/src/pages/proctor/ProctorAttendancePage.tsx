import { RoomFilters, RoomClock } from '@/components/official-exams/RoomFilters'
import { matchesRoomFilter, type RoomFilter } from '@/components/official-exams/roomFilter'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertTriangle,
  Armchair,
  CalendarClock,
  Camera,
  CheckCircle2,
  Clock3,
  DoorOpen,
  FileText,
  Laptop,
  LoaderCircle,
  Radio,
  RefreshCw,
  ShieldAlert,
  UserCheck,
  UserX,
} from 'lucide-react'
import { proctorService } from '@/services/proctor.service'
import {
  ExamRecoveryPanel,
  type RecoveryBlock,
} from '@/components/official-exams/ExamRecoveryPanel'
import { officialExamService } from '@/services/officialExam.service'
import { useAuth } from '@/hooks/useAuth'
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
import { SearchField } from '@/components/common/SearchField'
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
import {
  formatAntiCheatEventLabel,
  formatSuspensionReason,
} from '@/components/examination-officer/eoFormatters'
import { attendanceRoles } from '@/lib/task09Permissions'
import { userMessage } from '@/lib/userMessage'

type ExtendedAntiCheatLog = ExamAntiCheatLog & {
  isLocked?: boolean
  remainingStrikes?: number
}

function SeatIdentity({ seat, heading = false }: { seat: ProctorSeatItem; heading?: boolean }) {
  const Name = heading ? 'h2' : 'p'

  return (
    <div className="flex max-w-full min-w-0 items-start gap-3">
      <span
        aria-label={`Ghế số ${seat.seatNumber}`}
        className="grid min-h-10 min-w-11 shrink-0 place-items-center rounded-xl border border-[#9EB7D2] bg-[#E7F3FC] px-2 font-mono text-sm font-bold text-[#1C4D8D]"
      >
        #{String(seat.seatNumber).padStart(2, '0')}
      </span>
      <div className="min-w-0">
        <Name className="text-base leading-snug font-bold break-words text-[#0F2854]">
          {seat.fullName || seat.studentCode || 'Thí sinh'}
        </Name>
        {seat.studentCode && seat.studentCode !== seat.fullName ? (
          <p className="mt-0.5 font-mono text-xs font-semibold break-all text-[#1E3A5F]">
            {seat.studentCode}
          </p>
        ) : null}
      </div>
    </div>
  )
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

function formatDeviceShort(deviceId?: string | null) {
  if (!deviceId) return 'Chưa gắn thiết bị'
  return deviceId.length > 14 ? `${deviceId.slice(0, 12)}…` : deviceId
}

function formatShiftStatusLabel(status?: string | null) {
  const normalized = (status ?? '').trim().toUpperCase()
  if (normalized === 'SCHEDULED') return 'Chưa bắt đầu'
  if (normalized === 'IN_PROGRESS' || normalized === 'ACTIVE') return 'Đang diễn ra'
  if (normalized === 'COMPLETED' || normalized === 'CLOSED') return 'Đã kết thúc'
  if (normalized === 'CANCELLED') return 'Đã hủy'
  if (normalized === 'PUBLISHED') return 'Đã công bố điểm'
  return status || 'Chưa xác định'
}

function formatTicketStatusLabel(status?: string | null) {
  const normalized = (status ?? '').trim().toUpperCase()
  if (!normalized || normalized === 'SCHEDULED') return 'Chưa vào thi'
  if (normalized === 'IN_PROGRESS') return 'Đang thi'
  if (normalized === 'SUBMITTED') return 'Đã nộp bài'
  if (normalized === 'AI_GRADED') return 'Đã chấm sơ bộ'
  if (normalized === 'AUDITED') return 'Đã hậu kiểm'
  if (normalized === 'PUBLISHED') return 'Đã công bố'
  if (normalized === 'LOCKED') return 'Đã khóa'
  return status || 'Chưa vào thi'
}

function formatSeverityLabel(severity?: string | null) {
  const normalized = (severity ?? '').trim().toUpperCase()
  if (normalized === 'LOW') return 'Thấp'
  if (normalized === 'MEDIUM') return 'Trung bình'
  if (normalized === 'HIGH') return 'Cao'
  if (normalized === 'CRITICAL') return 'Nghiêm trọng'
  return severity || 'Trung bình'
}

function formatEventTypeLabel(eventType?: string | null) {
  return formatAntiCheatEventLabel(eventType)
}

function alertKey(alert: ExamAntiCheatLog) {
  return alert.clientEventId || alert.id
}

function formatClock(iso?: string | null) {
  if (!iso) return '—'
  const ms = Date.parse(iso)
  if (!Number.isFinite(ms)) return '—'
  return new Date(ms).toLocaleTimeString('vi-VN', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  })
}

function severityChipClass(severity?: string | null) {
  const normalized = (severity ?? '').trim().toUpperCase()
  if (normalized === 'CRITICAL') return 'border-[#e9a8b4] bg-[#fde4e9] text-[#9f1239]'
  if (normalized === 'HIGH') return 'border-[#e8bd68] bg-[#ffedc4] text-[#764600]'
  if (normalized === 'MEDIUM') return 'border-[#ead9ae] bg-[#fff9ec] text-[#805400]'
  return 'border-[#CBD8E6] bg-[#EFF4F9] text-[#1E3A5F]'
}

/** Chip theo trạng thái; nền thẻ thống nhất — cảnh báo chỉ hiện qua border đỏ khi chưa xem. */
const SEAT_CARD_SURFACE = 'border-[#9EB7D2] bg-white'

function attendanceStatusMeta(seat: ProctorSeatItem, recovery?: RecoveryBlock) {
  if (seat.isSuspended) {
    return {
      label: 'Đình chỉ',
      chip: 'border-[#f3c2c8] bg-[#fdecec] text-[#b8344b]',
      card: SEAT_CARD_SURFACE,
    }
  }

  const status = (seat.status ?? '').trim().toUpperCase()

  if (status === 'LOCKED') {
    return {
      label: 'Đã khóa',
      chip: 'border-[#c4ced9] bg-[#eef2f6] text-[#475569]',
      card: SEAT_CARD_SURFACE,
    }
  }

  const delivery = seat.ticketId && recovery?.delivery?.get(seat.ticketId)
  if (delivery && (status === 'IN_PROGRESS' || status === 'SUBMITTED')) {
    return {
      label: delivery,
      card: SEAT_CARD_SURFACE,
      chip:
        delivery === 'Đã nhận bài'
          ? 'border-teal-200 bg-teal-50 text-teal-800'
          : 'border-amber-200 bg-amber-50 text-amber-800',
    }
  }
  if (status === 'SUBMITTED' && !delivery) {
    return {
      label: 'Chờ đối soát',
      chip: 'border-amber-200 bg-amber-50 text-amber-800',
      card: SEAT_CARD_SURFACE,
    }
  }

  if (
    status === 'SUBMITTED' ||
    status === 'AI_GRADED' ||
    status === 'AUDITED' ||
    status === 'PUBLISHED'
  ) {
    return {
      label: formatTicketStatusLabel(seat.status),
      chip: 'border-[#a8d7c2] bg-[#e3f6ee] text-[#0f766e]',
      card: SEAT_CARD_SURFACE,
    }
  }

  if (status === 'IN_PROGRESS') {
    if (!seat.examStartedAt) {
      return {
        label: 'Chờ vào thi',
        chip: 'border-[#b3e8c8] bg-[#ecfbf3] text-[#0f7a55]',
        card: SEAT_CARD_SURFACE,
      }
    }

    return {
      label: 'Đang làm bài',
      chip: 'border-[#9db8d8] bg-[#e8f2ff] text-[#1d4f91]',
      card: SEAT_CARD_SURFACE,
    }
  }

  if (seat.isCheckedIn) {
    return {
      label: 'Đã điểm danh',
      chip: 'border-[#b3e8c8] bg-[#ecfbf3] text-[#0f7a55]',
      card: SEAT_CARD_SURFACE,
    }
  }

  return {
    label: status === 'ABSENT' ? 'Vắng' : 'Chưa điểm danh',
    chip: 'border-[#f0d48f] bg-[#fff6df] text-[#8c5a00]',
    card: SEAT_CARD_SURFACE,
  }
}

const NON_EDITABLE_ATTENDANCE_STATUSES = new Set([
  'SUBMITTED',
  'AI_GRADED',
  'AUDITED',
  'PUBLISHED',
  'LOCKED',
])

function createEmptySeat(seatNumber: number): ProctorSeatItem {
  return {
    seatNumber,
    isOccupied: false,
    ticketId: null,
    studentId: null,
    studentCode: null,
    fullName: null,
    ipAddress: null,
    deviceId: null,
    violationCount: 0,
    setCode: null,
    examCode: null,
    status: null,
    isCheckedIn: false,
    isSuspended: false,
    suspensionReason: null,
    checkedInAt: null,
    examStartedAt: null,
    submittedAt: null,
  }
}

function isAssignedSeat(seat: ProctorSeatItem) {
  return Boolean(seat.ticketId) || seat.isOccupied
}

function buildRoomSeats(monitor: ShiftAttendanceMonitor): ProctorSeatItem[] {
  const byNumber = new Map(monitor.seats.map((seat) => [seat.seatNumber, seat]))
  const maxFromData = monitor.seats.reduce((max, seat) => Math.max(max, seat.seatNumber), 0)
  const total = Math.max(monitor.totalSeats || 0, maxFromData)
  if (total <= 0) return []
  return Array.from({ length: total }, (_, index) => {
    const seatNumber = index + 1
    return byNumber.get(seatNumber) ?? createEmptySeat(seatNumber)
  })
}

function getProctorShiftPriorityRank(shift: ExamShift): number {
  const normalized = (shift.status ?? '').trim().toUpperCase()
  if (normalized === 'IN_PROGRESS' || normalized === 'ACTIVE') return 0
  if (normalized === 'SCHEDULED') return 1
  if (normalized === 'COMPLETED' || normalized === 'CLOSED') return 2
  return 3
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
  const [availableShifts, setAvailableShifts] = useState<ExamShift[]>([])
  const [loadingShifts, setLoadingShifts] = useState(false)
  const [shiftsError, setShiftsError] = useState('')
  const [shiftId, setShiftId] = useState('')
  const [sync, setSync] = useState<RecoveryBlock>()
  const recovery = sync?.shiftId === shiftId ? sync : undefined
  const [monitor, setMonitor] = useState<ShiftAttendanceMonitor | null>(null)
  const [historicalLogs, setHistoricalLogs] = useState<ExamAntiCheatLog[]>([])
  const [selectedSeatNumber, setSelectedSeatNumber] = useState<number | null>(null)
  const [seatSheetOpen, setSeatSheetOpen] = useState(false)
  const [roomFilter, setRoomFilter] = useState<RoomFilter>('all')
  const [target, setTarget] = useState<HTMLDivElement | null>(null)
  const [seatQuery, setSeatQuery] = useState('')
  /** ticketId → alert key đã xem; cảnh báo mới hơn sẽ hiện lại trên thẻ. */
  const [acknowledgedAlertByTicket, setAcknowledgedAlertByTicket] = useState<
    Record<string, string>
  >({})
  const [photoTarget, setPhotoTarget] = useState<TicketCheckInPhotoTarget | null>(null)
  const [violationEventType, setViolationEventType] = useState('PROCTOR_REPORTED_VIOLATION')
  const [violationSeverity, setViolationSeverity] = useState('HIGH')
  const [violationDetails, setViolationDetails] = useState('')
  const [violationDetailsError, setViolationDetailsError] = useState('')
  const [violationDialogOpen, setViolationDialogOpen] = useState(false)
  const [directVerificationTarget, setDirectVerificationTarget] = useState<ProctorSeatItem | null>(
    null,
  )
  const [directVerificationNote, setDirectVerificationNote] = useState('')
  const [loading, setLoading] = useState(false)
  const [busy, setBusy] = useState(false)
  const loadEpochRef = useRef(0)
  const shiftsEpochRef = useRef(0)
  const loadingShiftIdRef = useRef<string | null>(null)
  const monitorShiftIdRef = useRef<string | null>(null)
  const actionPendingRef = useRef(false)
  const attendanceRefreshInFlightRef = useRef(false)

  const userId = user?.id
  const userRole = user?.role
  const canView = Boolean(user && attendanceRoles.includes(user.role))
  const canRecordAttendance = userRole === 'Proctor'

  const resetViolationDraft = useCallback(() => {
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
            setRoomFilter('all')
            setSeatQuery('')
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
        const query = userRole === 'Proctor' && userId ? { proctorUserId: userId } : undefined
        const list = await officialExamService.getShifts(query)
        if (epoch !== shiftsEpochRef.current) return
        const normalizedList = Array.isArray(list) ? sortProctorShiftsByPriority(list) : []
        setAvailableShifts(normalizedList)
        if (!initialShiftId && normalizedList.length > 0) {
          const priorityShiftId = normalizedList[0].id
          setShiftId(priorityShiftId)
          void loadAttendanceFor(priorityShiftId)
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
    [loadAttendanceFor, userId, userRole],
  )

  useEffect(() => {
    if (!canView) return
    const timer = window.setTimeout(() => {
      const params = new URLSearchParams(window.location.search)
      const initialShiftId = params.get('shiftId') ?? ''
      if (initialShiftId) {
        setShiftId(initialShiftId)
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
  }, [canView, loadAttendanceFor, loadAvailableShifts])

  const mergedAlerts = useMemo(() => {
    const seen = new Map<string, ExamAntiCheatLog>()
    for (const item of [...antiCheatHub.alerts, ...historicalLogs]) {
      const key = item.clientEventId || item.id
      if (!seen.has(key)) seen.set(key, item)
    }
    return Array.from(seen.values()).sort(
      (left, right) => Date.parse(right.occurredAt) - Date.parse(left.occurredAt),
    )
  }, [antiCheatHub.alerts, historicalLogs])

  const liveViolationCountByTicket = useMemo(() => {
    const map = new Map<string, number>()
    for (const alert of mergedAlerts) {
      if (!alert.ticketId) continue
      if (alert.eventType?.toUpperCase() === 'CAMERA_UNAVAILABLE_AT_CHECKIN') continue
      const prev = map.get(alert.ticketId) ?? 0
      map.set(alert.ticketId, Math.max(prev, alert.violationCount))
    }
    return map
  }, [mergedAlerts])

  const latestAlertByTicket = useMemo(() => {
    const map = new Map<string, ExamAntiCheatLog>()
    for (const alert of mergedAlerts) {
      if (!alert.ticketId || map.has(alert.ticketId)) continue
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
  const unread = (id: string) => {
    const a = latestAlertByTicket.get(id)
    return !!a && acknowledgedAlertByTicket[id] !== alertKey(a)
  }
  const filteredRenderedSeats = (() => {
    const term = seatQuery.trim().toLowerCase()

    const normalizedSeatTerm = term.replace(/^#/, '')
    return renderedSeats.filter((seat) => {
      if (!matchesRoomFilter(seat, roomFilter, recovery, !!seat.ticketId && unread(seat.ticketId)))
        return false
      if (!term) return true
      const seatLabel = String(seat.seatNumber).padStart(2, '0')
      return [seatLabel, String(seat.seatNumber), seat.studentCode, seat.fullName].some((val) =>
        String(val ?? '')
          .toLowerCase()
          .includes(normalizedSeatTerm),
      )
    })
  })()

  const selectedSeat =
    renderedSeats.find((seat) => seat.seatNumber === selectedSeatNumber && isAssignedSeat(seat)) ??
    renderedSeats.find(isAssignedSeat) ??
    null
  const showSeatSheet = seatSheetOpen && selectedSeat?.seatNumber === selectedSeatNumber
  const selectedSeatAlerts = useMemo(() => {
    if (!selectedSeat?.ticketId) return []
    return mergedAlerts.filter((alert) => alert.ticketId === selectedSeat.ticketId)
  }, [mergedAlerts, selectedSeat])

  const updateSeat = async (seat: ProctorSeatItem, present: boolean) => {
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
        clientEventId: createClientEventId(),
      }
      await proctorService.recordViolation(monitor.shiftId, payload)
      toast.success(
        `Đã ghi nhận biên bản vi phạm tại ghế #${selectedSeat.seatNumber} vào nhật ký giám sát phòng thi.`,
      )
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
  const shiftHeaderName =
    monitor?.shiftName ??
    currentShift?.shiftName ??
    (shiftId ? 'Đang tải thông tin ca…' : 'Phòng thi')
  const shiftHeaderRoom = monitor?.roomLab ?? currentShift?.roomLab ?? ''
  const shiftHeaderStart = monitor?.startTime ?? currentShift?.startTime ?? ''
  const shiftHeaderEnd = monitor?.endTime ?? currentShift?.endTime ?? ''
  const shiftHeaderStatus = monitor?.shiftStatus ?? currentShift?.status ?? ''
  const shiftHeaderStatusUpper = shiftHeaderStatus.trim().toUpperCase()

  const statusBadge =
    shiftHeaderStatusUpper === 'IN_PROGRESS' || shiftHeaderStatusUpper === 'ACTIVE' ? (
      <span className="inline-flex items-center gap-1 rounded-full border border-[#ead9ae] bg-[#fff9ec] px-2.5 py-1 text-xs font-bold text-[#8a5d17]">
        <span className="size-1.5 rounded-full bg-[#d4a017]" aria-hidden="true" />
        {formatShiftStatusLabel(shiftHeaderStatus)}
      </span>
    ) : shiftHeaderStatusUpper === 'SCHEDULED' ? (
      <span className={ds.infoChip}>{formatShiftStatusLabel(shiftHeaderStatus)}</span>
    ) : shiftHeaderStatusUpper === 'CANCELLED' ? (
      <span className={ds.dangerChip}>{formatShiftStatusLabel(shiftHeaderStatus)}</span>
    ) : shiftHeaderStatus ? (
      <span className={ds.successChip}>{formatShiftStatusLabel(shiftHeaderStatus)}</span>
    ) : null

  const formatHeaderTime = (iso: string) =>
    new Date(iso).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })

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
            !isShiftAttendanceClosed,
          )
          const violationCount = Math.max(
            selectedSeat.violationCount ?? 0,
            selectedSeat.ticketId
              ? (liveViolationCountByTicket.get(selectedSeat.ticketId) ?? 0)
              : 0,
          )
          const statusMeta = attendanceStatusMeta(selectedSeat, recovery)

          return (
            <>
              <div
                className={cn(
                  'flex shrink-0 flex-wrap items-center justify-between gap-3',
                  showSeatSheet
                    ? 'border-b border-[#CBD8E6] bg-[#F4FBFD] p-3.5'
                    : proctorDetailHeader,
                )}
              >
                <SeatIdentity seat={selectedSeat} heading />
                <div className="flex shrink-0 flex-nowrap items-center gap-1 whitespace-nowrap">
                  <span
                    className={cn(
                      'inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs font-bold',
                      statusMeta.chip,
                    )}
                  >
                    {statusMeta.label}
                  </span>
                  {violationCount > 0 ? (
                    <span className={ds.dangerChip}>
                      <ShieldAlert className="size-3.5" aria-hidden="true" />
                      {violationCount} cảnh báo
                    </span>
                  ) : null}
                </div>
              </div>

              <div ref={setTarget} className="empty:hidden" />
              <div className="flex flex-col gap-3 p-3.5 lg:min-h-80 lg:flex-1">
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
                <details>
                  <summary className="cursor-pointer text-sm font-semibold text-blue-900">
                    Vé, thiết bị và thời gian
                  </summary>
                  <dl className="grid shrink-0 grid-cols-2 gap-3 rounded-xl border border-[#CBD8E6] bg-[#F8FBFD] p-3">
                    <div className="min-w-0">
                      <dt className="text-xs font-medium">Mã vé</dt>
                      <dd className="mt-1 flex items-start gap-1.5 text-sm font-semibold text-[#0F2854]">
                        <FileText className="size-3.5 shrink-0 text-[#245997]" aria-hidden="true" />
                        <span className="[overflow-wrap:anywhere]">
                          {selectedSeat.examCode || '—'}
                        </span>
                      </dd>
                    </div>
                    <div className="min-w-0">
                      <dt className="text-xs font-medium text-[#1E3A5F]">Thiết bị</dt>
                      <dd
                        className="mt-1 flex items-start gap-1.5 text-sm font-semibold text-[#0F2854]"
                        title={selectedSeat.deviceId ?? undefined}
                      >
                        <Laptop className="size-3.5 shrink-0 text-[#245997]" aria-hidden="true" />
                        <span
                          className={cn(
                            '[overflow-wrap:anywhere]',
                            selectedSeat.deviceId && 'font-mono',
                          )}
                        >
                          {formatDeviceShort(selectedSeat.deviceId)}
                        </span>
                      </dd>
                    </div>
                    <div className="min-w-0">
                      <dt className="text-xs font-medium text-[#1E3A5F]">Điểm danh</dt>
                      <dd className="mt-1 flex items-center gap-1.5 text-sm font-semibold text-[#0F2854]">
                        <Clock3 className="size-3.5 shrink-0 text-[#245997]" aria-hidden="true" />
                        {formatClock(selectedSeat.checkedInAt)}
                      </dd>
                    </div>
                    <div className="min-w-0">
                      <dt className="text-xs font-medium text-[#1E3A5F]">Nộp bài</dt>
                      <dd className="mt-1 flex items-center gap-1.5 text-sm font-semibold text-[#0F2854]">
                        <Clock3 className="size-3.5 shrink-0 text-[#245997]" aria-hidden="true" />
                        {formatClock(selectedSeat.submittedAt)}
                      </dd>
                    </div>
                  </dl>
                </details>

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
                        {isShiftAttendanceClosed
                          ? 'Ca thi đã kết thúc hoặc bị hủy — không thể cập nhật điểm danh.'
                          : 'Vé đã nộp/khóa — không thể điểm danh.'}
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
                      className="min-h-11 w-full shrink-0"
                    >
                      <ShieldAlert className="size-4 shrink-0" aria-hidden="true" />
                      Báo cáo vi phạm
                    </Button>
                  </div>
                ) : null}

                <section
                  className={cn(
                    'flex flex-col overflow-hidden rounded-xl border',
                    selectedSeatAlerts.length > 0
                      ? 'border-[#e8c781] lg:min-h-24 lg:flex-1'
                      : 'shrink-0 border-[#CBD8E6]',
                  )}
                  aria-label="Cảnh báo của thí sinh"
                >
                  <div
                    className={cn(
                      'flex shrink-0 items-center justify-between gap-2 px-3 py-2',
                      selectedSeatAlerts.length > 0
                        ? 'border-b border-[#e8c781] bg-[#fff2d5] text-[#744900]'
                        : 'bg-[#F8FBFD] text-[#0F2854]',
                    )}
                  >
                    <h3 className="flex items-center gap-2 text-sm font-bold">
                      <ShieldAlert className="size-[18px] shrink-0" aria-hidden="true" />
                      Cảnh báo giám sát
                    </h3>
                    <span className={selectedSeatAlerts.length > 0 ? ds.dangerChip : ds.mutedChip}>
                      {selectedSeatAlerts.length}
                    </span>
                  </div>
                  {selectedSeatAlerts.length > 0 ? (
                    <ul
                      key={selectedSeat.ticketId}
                      aria-label="Danh sách cảnh báo"
                      tabIndex={0}
                      className="divide-y divide-[#eadaba] bg-white focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[#1C4D8D] lg:min-h-0 lg:flex-1 lg:overflow-y-auto"
                    >
                      {selectedSeatAlerts.map((alert) => (
                        <li
                          key={alert.clientEventId || alert.id}
                          data-severity={alert.severity?.trim().toUpperCase()}
                          className="space-y-1 px-3 py-1.5 data-[severity=CRITICAL]:bg-[#fff3f5] data-[severity=HIGH]:bg-[#fffbf0]"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <p className="min-w-0 text-xs font-bold break-words text-[#0F2854]">
                              {formatEventTypeLabel(alert.eventType)}
                            </p>
                            <span
                              className={cn(
                                'inline-flex shrink-0 items-center rounded-full border px-1.5 text-[11px] font-semibold',
                                severityChipClass(alert.severity),
                              )}
                            >
                              {formatSeverityLabel(alert.severity)}
                            </span>
                          </div>
                          <div className="flex items-baseline justify-between gap-2">
                            {alert.details ? (
                              <p className="min-w-0 text-xs leading-snug break-words text-[#1E3A5F]">
                                {alert.details}
                              </p>
                            ) : null}
                            <time
                              dateTime={alert.occurredAt}
                              className="ml-auto shrink-0 text-[11px] text-[#1E3A5F] tabular-nums"
                            >
                              {formatClock(alert.occurredAt)}
                            </time>
                          </div>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="bg-[#F8FBFD] px-3 pb-2 text-xs text-[#1E3A5F]">
                      Chưa có cảnh báo cho thí sinh này.
                    </p>
                  )}
                </section>
              </div>
            </>
          )
        })()
      : null

  return (
    <div lang="vi" className="space-y-3 pb-4 sm:space-y-4">
      <BackLink to="/proctor">Ca coi thi</BackLink>

      <section className={cn(ds.section, 'overflow-hidden')} aria-labelledby="proctor-shift-title">
        <div className={cn(ds.sectionHeader, 'space-y-3 border-b-0 px-3.5 sm:px-5')}>
          <div className="flex flex-wrap items-start justify-between gap-2 sm:gap-3">
            <div className={cn(ds.sectionHeading, 'min-w-0')}>
              <div className="flex items-start gap-2.5">
                <span className={ds.sectionIconWrap}>
                  <UserCheck className={ds.sectionIcon} aria-hidden="true" />
                </span>
                <h1
                  id="proctor-shift-title"
                  className={cn(ds.sectionTitle, 'min-w-0 self-center break-words')}
                >
                  {shiftHeaderName}
                </h1>
              </div>
              <p
                className={cn(
                  ds.sectionHint,
                  'flex flex-wrap items-center gap-x-2 gap-y-1 tabular-nums',
                )}
              >
                {shiftHeaderRoom ? (
                  <span className="inline-flex items-center gap-1.5">
                    <DoorOpen className="size-3.5 shrink-0 text-[#1C4D8D]" aria-hidden="true" />
                    <span className="font-bold text-[#1C4D8D]">{shiftHeaderRoom}</span>
                  </span>
                ) : null}
                {shiftHeaderRoom && shiftHeaderStart && shiftHeaderEnd ? (
                  <span className="text-[#82aedb]" aria-hidden="true">
                    ·
                  </span>
                ) : null}
                {shiftHeaderStart && shiftHeaderEnd ? (
                  <span className="inline-flex items-center gap-1.5">
                    <CalendarClock
                      className="size-3.5 shrink-0 text-[#1C4D8D]"
                      aria-hidden="true"
                    />
                    <span className="font-bold text-[#1C4D8D]">
                      {formatHeaderTime(shiftHeaderStart)} – {formatHeaderTime(shiftHeaderEnd)}
                    </span>
                  </span>
                ) : null}
              </p>
            </div>

            <Button
              type="button"
              variant="outline"
              className="min-h-11 shrink-0"
              disabled={loading || !shiftId}
              onClick={() => void loadAttendanceFor(monitor?.shiftId || shiftId, { force: true })}
            >
              <RefreshCw
                className={cn(
                  'size-4 shrink-0',
                  loading && 'animate-spin motion-reduce:animate-none',
                )}
                aria-hidden="true"
              />
              Làm mới
            </Button>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {statusBadge}
            <span
              className={
                antiCheatHub.status === 'connected'
                  ? ds.successChip
                  : antiCheatHub.status === 'reconnecting'
                    ? 'inline-flex items-center gap-1 rounded-full border border-[#ead9ae] bg-[#fff9ec] px-2.5 py-1 text-xs font-bold text-[#8a5d17]'
                    : ds.infoChip
              }
            >
              <Radio className="size-3.5 shrink-0" aria-hidden="true" />
              {antiCheatHub.status === 'connected'
                ? 'Giám sát trực tiếp'
                : antiCheatHub.status === 'reconnecting'
                  ? 'Đang kết nối lại'
                  : 'Đồng bộ dự phòng'}
            </span>
          </div>
        </div>
        {monitor ? (
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-[#9EB7D2] px-3.5 py-2.5 text-xs font-medium text-[#1E3A5F] tabular-nums sm:px-5 sm:text-sm">
            <RoomFilters
              seats={monitor.seats}
              filter={roomFilter}
              onFilter={(value) => {
                setRoomFilter(value)
                setSeatQuery('')
              }}
              recovery={recovery}
              alert={unread}
            />
            {monitor.shiftStatus.toLowerCase() === 'in_progress' && (
              <RoomClock end={shiftHeaderEnd} />
            )}
          </div>
        ) : null}
      </section>

      {shiftsError ? (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-rose-500 bg-[#fdecec] px-4 py-3 text-sm font-semibold text-[#b8344b]"
        >
          <span>{shiftsError}</span>
          <Button
            type="button"
            variant="outline"
            disabled={loadingShifts}
            onClick={() => void loadAvailableShifts(shiftId)}
            className="min-h-11"
          >
            <RefreshCw
              className={cn(
                'size-4 shrink-0',
                loadingShifts && 'animate-spin motion-reduce:animate-none',
              )}
              aria-hidden="true"
            />
            Thử lại
          </Button>
        </div>
      ) : null}

      {monitor && monitor.shiftId === shiftId && (
        <ExamRecoveryPanel
          focus={{ ticketId: selectedSeat?.ticketId, target }}
          key={shiftId}
          shiftId={shiftId}
          seats={monitor.seats}
          onBlock={setSync}
          onMutated={() => void loadAttendanceFor(shiftId, { force: true })}
          officer={userRole === 'ExaminationOfficer'}
          live={monitor.shiftStatus.toLowerCase() === 'in_progress'}
        />
      )}
      {loading && !monitor ? (
        <LoadingState label="Đang tải sơ đồ phòng thi…" className="min-h-48" />
      ) : !shiftId ? (
        <EmptyState
          icon={Armchair}
          title="Chưa chọn ca thi"
          description="Quay lại danh sách ca của tôi và chọn một ca để mở sơ đồ ghế phòng thi."
          action={
            <BackLink
              to="/proctor"
              className={cn(ds.primaryButton, 'no-underline hover:no-underline')}
            >
              Về danh sách ca
            </BackLink>
          }
        />
      ) : !monitor ? (
        <EmptyState
          icon={Armchair}
          title="Không tải được sơ đồ ca"
          description="Thử làm mới trang hoặc quay lại danh sách ca để chọn lại."
        />
      ) : (
        <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(19rem,30%)] lg:items-start">
          {renderedSeats.length === 0 ? (
            <EmptyState
              icon={Armchair}
              title="Chưa có thí sinh được xếp ghế"
              description="Ca này chưa có vé/ghế được phân cho sinh viên."
              compact
            />
          ) : (
            <section className="@container/seats min-w-0 space-y-2.5" aria-label="Sơ đồ phòng thi">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <SearchField
                  aria-label="Tìm ghế hoặc thí sinh"
                  value={seatQuery}
                  onChange={(event) => setSeatQuery(event.target.value)}
                  placeholder="Tìm số ghế, MSSV hoặc họ tên…"
                  className="h-9 min-h-9 w-full rounded-xl border border-[#9EB7D2] bg-white pr-3 pl-9 text-xs text-[#0F2854] sm:max-w-xs"
                />
                {seatQuery.trim() ? (
                  <span className="text-xs font-medium text-[#1E3A5F] tabular-nums">
                    Hiển thị {filteredRenderedSeats.length}/{renderedSeats.length} ghế
                  </span>
                ) : null}
              </div>
              {filteredRenderedSeats.length === 0 ? (
                <EmptyState
                  compact
                  icon={Armchair}
                  title="Không tìm thấy ghế phù hợp"
                  description="Thử tìm theo số ghế, MSSV hoặc họ tên khác."
                />
              ) : (
                <div className="grid grid-cols-2 gap-2 @min-[27rem]/seats:grid-cols-3 @min-[38rem]/seats:grid-cols-4 @min-[54rem]/seats:grid-cols-6">
                  {filteredRenderedSeats.map((seat) => {
                    const seatLabel = `#${String(seat.seatNumber).padStart(2, '0')}`
                    if (!isAssignedSeat(seat)) {
                      return (
                        <div
                          key={seat.seatNumber}
                          aria-label={`Ghế trống ${seatLabel}`}
                          className="flex min-h-20 w-full items-center justify-center rounded-xl border border-dashed border-[#9EB7D2] bg-white/40 p-3 text-[#496482]"
                        >
                          <span className="font-mono text-xs font-bold tracking-wide">
                            {seatLabel}
                          </span>
                        </div>
                      )
                    }

                    const latestAlert = seat.ticketId
                      ? (latestAlertByTicket.get(seat.ticketId) ?? null)
                      : null
                    const latestKey = latestAlert ? alertKey(latestAlert) : null
                    const hasUnreadAlert = Boolean(
                      seat.ticketId &&
                      latestKey &&
                      acknowledgedAlertByTicket[seat.ticketId] !== latestKey,
                    )
                    const isSelected = selectedSeat?.seatNumber === seat.seatNumber
                    const statusMeta = attendanceStatusMeta(seat, recovery)
                    const alertTitle = latestAlert
                      ? `${formatSeverityLabel(latestAlert.severity)} · ${formatEventTypeLabel(latestAlert.eventType)}`
                      : undefined
                    return (
                      <button
                        key={seat.seatNumber}
                        type="button"
                        title={hasUnreadAlert ? alertTitle : (seat.fullName ?? undefined)}
                        aria-pressed={isSelected}
                        onClick={() => {
                          if (selectedSeatNumber !== seat.seatNumber) {
                            resetViolationDraft()
                          }
                          setSelectedSeatNumber(seat.seatNumber)
                          setViolationDetailsError('')
                          acknowledgeSeatAlerts(seat.ticketId)
                          const wideScreen =
                            window.matchMedia?.(WIDE_ROOM_QUERY).matches ??
                            window.innerWidth >= 1024
                          setSeatSheetOpen(!wideScreen)
                        }}
                        className={cn(
                          'relative flex min-h-20 w-full min-w-0 flex-col justify-center gap-1.5 rounded-xl border p-2.5 text-left transition-[border-color,background-color,box-shadow] duration-150 sm:p-3',
                          'focus-visible:z-[2] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1C4D8D] motion-reduce:transition-none',
                          statusMeta.card,
                          hasUnreadAlert
                            ? 'border-[#e35d6a] shadow-[inset_0_0_0_1px_rgba(227,93,106,0.35)]'
                            : isSelected
                              ? 'border-[#1C4D8D] bg-[#D7ECFA] shadow-[0_8px_20px_rgba(28,77,141,0.22)] ring-1 ring-[#1C4D8D]'
                              : 'hover:border-[#1C4D8D] hover:bg-[#E7F3FB]',
                          isSelected && 'z-[1]',
                        )}
                      >
                        <div className="flex min-w-0 items-start justify-between gap-1.5">
                          <div className="min-w-0">
                            <p className="truncate text-[13px] leading-tight font-bold text-[#0F2854]">
                              {seat.fullName || 'Thí sinh'}
                            </p>
                            <p className="mt-0.5 font-mono text-[11px] font-semibold break-all text-[#1C4D8D]">
                              {seat.studentCode || '—'}
                            </p>
                          </div>
                          <div className="flex shrink-0 items-center gap-1">
                            {hasUnreadAlert ? (
                              <span className="inline-flex size-5 items-center justify-center rounded-full border border-[#f3c2c8] bg-[#fdecec] text-[#b8344b]">
                                <AlertTriangle className="size-3" aria-hidden="true" />
                                <span className="sr-only">Cảnh báo chưa xem</span>
                              </span>
                            ) : null}
                            <span className="font-mono text-xs font-black text-[#1C4D8D]">
                              {seatLabel}
                            </span>
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-1">
                          <span
                            className={cn(
                              'inline-flex max-w-full items-center gap-1 rounded-full border px-1.5 py-0.5 text-[11px] font-bold',
                              statusMeta.chip,
                            )}
                          >
                            {seat.isSuspended ? (
                              <AlertTriangle className="size-3 shrink-0" aria-hidden="true" />
                            ) : seat.isCheckedIn ? (
                              <CheckCircle2 className="size-3 shrink-0" aria-hidden="true" />
                            ) : (
                              <UserX className="size-3 shrink-0" aria-hidden="true" />
                            )}
                            <span>{statusMeta.label}</span>
                          </span>

                          {seat.directCheckInVerificationStatus === 'PENDING' ? (
                            <span className="inline-flex items-center gap-1 rounded-full border border-amber-300 bg-amber-50 px-2 py-0.5 text-[10px] font-bold text-amber-800">
                              <UserCheck className="size-3 shrink-0" aria-hidden="true" />
                              Cần đối chiếu
                            </span>
                          ) : null}
                        </div>
                      </button>
                    )
                  })}
                </div>
              )}
            </section>
          )}

          {seatDetails && !showSeatSheet ? (
            <div className="relative hidden min-h-[min(58vh,32rem)] self-stretch lg:block">
              <aside
                aria-label="Chi tiết thí sinh"
                className={cn(ds.section, 'absolute inset-0 flex flex-col overflow-y-auto')}
              >
                {seatDetails}
              </aside>
            </div>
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
        open={violationDialogOpen && Boolean(selectedSeat?.ticketId)}
        titleId="proctor-violation-title"
        title="Báo cáo vi phạm"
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
              disabled={busy || !selectedSeat?.ticketId}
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
        </form>
      </FormDialog>
      <TicketCheckInPhotoDialog
        key={photoTarget?.ticketId ?? 'proctor-photo-closed'}
        open={Boolean(photoTarget)}
        target={photoTarget}
        onClose={() => setPhotoTarget(null)}
      />
    </div>
  )
}
