import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertTriangle,
  Armchair,
  Camera,
  CheckCircle2,
  Laptop,
  LoaderCircle,
  MonitorCheck,
  Radio,
  RefreshCw,
  ShieldAlert,
  UserCheck,
  UserX,
} from 'lucide-react'
import { proctorService } from '@/services/proctor.service'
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
import { EmptyState } from '@/components/common/EmptyState'
import { FieldError } from '@/components/common/formField'
import { fieldInvalidClass, fieldLabelClass } from '@/components/common/formFieldClasses'
import {
  TicketCheckInPhotoDialog,
  type TicketCheckInPhotoTarget,
} from '@/components/official-exams/TicketCheckInPhotoDialog'
import { BannerFact, LecturerPageBanner, SectionHeader } from '@/design/ui'
import { ds } from '@/design/system'
import { attendanceRoles } from '@/lib/task09Permissions'
import { userMessage } from '@/lib/userMessage'

type ExtendedAntiCheatLog = ExamAntiCheatLog & {
  isLocked?: boolean
  remainingStrikes?: number
}

const ANTI_CHEAT_EVENT_LABELS: Record<string, string> = {
  TAB_SWITCH: 'Chuyển tab trình duyệt',
  WINDOW_BLUR: 'Rời màn hình thi',
  FULLSCREEN_EXIT: 'Thoát toàn màn hình',
  MULTIPLE_FACES: 'Phát hiện nhiều khuôn mặt',
  VOICE_DETECTED: 'Phát hiện giọng nói lạ',
  DEVICE_DISCONNECTION: 'Ngắt kết nối thiết bị',
  DISALLOWED_PROCESS: 'Phát hiện ứng dụng bị cấm',
  MULTI_MONITOR: 'Phát hiện nhiều màn hình',
  VM_DETECTED: 'Phát hiện máy ảo',
  REMOTE_CONTROL: 'Phát hiện điều khiển từ xa',
  AUDIO_TAMPER: 'Nghi vấn can thiệp âm thanh',
  HEARTBEAT_TIMEOUT: 'Mất tín hiệu kết nối thiết bị',
  PROCTOR_REPORTED_VIOLATION: 'Vi phạm quy chế',
  TAB_SWITCH_OR_BLUR: 'Chuyển cửa sổ / rời màn hình',
  UNAUTHORIZED_DEVICE: 'Thiết bị / tài liệu cấm',
  IDENTITY_MISMATCH: 'Sai lệch giấy tờ',
  CAMERA_UNAVAILABLE_AT_CHECKIN: 'Thiếu camera khi vào thi (cần đối chiếu thẻ SV)',
}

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
  const normalized = (eventType ?? '').trim().toUpperCase()
  return ANTI_CHEAT_EVENT_LABELS[normalized] ?? (eventType || 'Cảnh báo giám sát')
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

const DEFAULT_VISIBLE_ALERTS = 12

export function ProctorAttendancePage() {
  const { user } = useAuth()
  const [availableShifts, setAvailableShifts] = useState<ExamShift[]>([])
  const [loadingShifts, setLoadingShifts] = useState(false)
  const [shiftsError, setShiftsError] = useState('')
  const [showAllAlerts, setShowAllAlerts] = useState(false)
  const [shiftId, setShiftId] = useState('')
  const [monitor, setMonitor] = useState<ShiftAttendanceMonitor | null>(null)
  const [historicalLogs, setHistoricalLogs] = useState<ExamAntiCheatLog[]>([])
  const [selectedSeatNumber, setSelectedSeatNumber] = useState<number | null>(null)
  const [photoTarget, setPhotoTarget] = useState<TicketCheckInPhotoTarget | null>(null)
  const [violationEventType, setViolationEventType] = useState('PROCTOR_REPORTED_VIOLATION')
  const [violationSeverity, setViolationSeverity] = useState('HIGH')
  const [violationDetails, setViolationDetails] = useState('')
  const [violationDetailsError, setViolationDetailsError] = useState('')
  const [shiftIdError, setShiftIdError] = useState('')
  const [targetSeatInput, setTargetSeatInput] = useState('')
  const [seatChangeError, setSeatChangeError] = useState('')
  const [loading, setLoading] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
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

  const loadAttendanceFor = useCallback(
    async (targetShiftId: string, options?: { force?: boolean }) => {
      if (!canView) return
      const trimmed = targetShiftId.trim()
      if (!trimmed) {
        setShiftIdError('Vui lòng chọn ca thi cần điểm danh.')
        return
      }
      if (!options?.force && loadingShiftIdRef.current === trimmed) return
      const epoch = ++loadEpochRef.current
      loadingShiftIdRef.current = trimmed
      setShiftIdError('')
      setLoading(true)
      setError('')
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
          setMonitor(attendanceResult.value)
          monitorShiftIdRef.current = attendanceResult.value.shiftId
          setSelectedSeatNumber(null)
          setHistoricalLogs(logsResult.status === 'fulfilled' ? logsResult.value : [])
        } else if (attendanceResult.status === 'rejected') {
          setMonitor(null)
          monitorShiftIdRef.current = null
          setHistoricalLogs([])
          setError(getErrorMessage(attendanceResult.reason))
        }
      } finally {
        if (epoch === loadEpochRef.current) {
          loadingShiftIdRef.current = null
          setLoading(false)
        }
      }
    },
    [canView],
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

  const seatCapacity =
    typeof monitor?.totalSeats === 'number' && monitor.totalSeats > 0
      ? monitor.totalSeats
      : monitor?.seats.length

  const renderedSeats: ProctorSeatItem[] = useMemo(
    () =>
      monitor
        ? Array.from({ length: seatCapacity ?? 0 }, (_, index) => {
            const seatNumber = index + 1
            const found = monitor.seats.find((item) => item.seatNumber === seatNumber)
            return (
              found ?? {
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
                submittedAt: null,
              }
            )
          })
        : [],
    [monitor, seatCapacity],
  )

  const selectedSeat = useMemo(
    () =>
      selectedSeatNumber !== null
        ? (renderedSeats.find((item) => item.seatNumber === selectedSeatNumber) ?? null)
        : null,
    [renderedSeats, selectedSeatNumber],
  )

  const updateSeat = async (seat: ProctorSeatItem, present: boolean) => {
    if (!seat.ticketId || !canRecordAttendance || actionPendingRef.current || busy) return
    actionPendingRef.current = true
    setBusy(true)
    setError('')
    setNotice('')
    try {
      await proctorService.updateTicketAttendance(seat.ticketId, {
        isPresent: present,
      })
      setNotice(
        present
          ? `Đã điểm danh ghế ${seat.seatNumber}.`
          : `Đã ghi nhận ghế ${seat.seatNumber} vắng.`,
      )
      await loadAttendanceFor(monitor?.shiftId || shiftId, { force: true })
    } catch (actionError) {
      setError(getErrorMessage(actionError))
    } finally {
      actionPendingRef.current = false
      setBusy(false)
    }
  }

  const changeSeat = async () => {
    if (!monitor || !selectedSeat?.ticketId || !canRecordAttendance || actionPendingRef.current || busy) {
      return
    }
    const trimmed = targetSeatInput.trim()
    const parsedSeat = Number(trimmed)
    if (!trimmed || !Number.isInteger(parsedSeat) || /[.,]/.test(trimmed)) {
      setSeatChangeError(`Số ghế mới phải là số nguyên từ 1 đến ${monitor.totalSeats}.`)
      return
    }
    if (parsedSeat < 1 || parsedSeat > monitor.totalSeats) {
      setSeatChangeError(
        `Không thể đổi vé sang ghế ngoài phạm vi 1–${monitor.totalSeats} của ca thi.`,
      )
      return
    }
    if (parsedSeat === selectedSeat.seatNumber) {
      setSeatChangeError('Vui lòng chọn số ghế khác với ghế hiện tại.')
      return
    }
    const existingAtTarget = monitor.seats.find(
      (item) =>
        item.seatNumber === parsedSeat &&
        item.isOccupied &&
        item.ticketId !== selectedSeat.ticketId,
    )
    if (existingAtTarget) {
      setSeatChangeError(`Ghế #${parsedSeat} đã được phân cho sinh viên khác.`)
      return
    }

    actionPendingRef.current = true
    setSeatChangeError('')
    setBusy(true)
    setError('')
    setNotice('')
    try {
      await proctorService.updateTicketAttendance(selectedSeat.ticketId, {
        isPresent: selectedSeat.isCheckedIn,
        seatNumber: parsedSeat,
      })
      setNotice(`Đã chuyển vé từ ghế #${selectedSeat.seatNumber} sang ghế #${parsedSeat}.`)
      setTargetSeatInput('')
      await loadAttendanceFor(monitor.shiftId || shiftId, { force: true })
    } catch (actionError) {
      setError(getErrorMessage(actionError))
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
    setError('')
    setNotice('')
    try {
      const payload: RecordProctorViolationRequest & { clientEventId: string } = {
        ticketId: selectedSeat.ticketId,
        eventType: violationEventType,
        severity: violationSeverity,
        details: violationDetails.trim(),
        clientEventId: createClientEventId(),
      }
      await proctorService.recordViolation(monitor.shiftId, payload)
      setNotice(
        `Đã ghi nhận biên bản vi phạm tại ghế #${selectedSeat.seatNumber} vào nhật ký giám sát phòng thi.`,
      )
      setViolationDetails('')
      await loadAttendanceFor(monitor.shiftId || shiftId, { force: true })
    } catch (actionError) {
      setError(getErrorMessage(actionError))
    } finally {
      actionPendingRef.current = false
      setBusy(false)
    }
  }

  const handleSelectShift = useCallback(
    (nextId: string) => {
      setShiftId(nextId)
      if (shiftIdError) setShiftIdError('')
      setMonitor(null)
      monitorShiftIdRef.current = null
      setHistoricalLogs([])
      setSelectedSeatNumber(null)
      setPhotoTarget(null)
      setShowAllAlerts(false)
      setError('')
      setNotice('')
      const url = new URL(window.location.href)
      if (nextId) {
        url.searchParams.set('shiftId', nextId)
        window.history.replaceState({}, '', `${url.pathname}${url.search}`)
        void loadAttendanceFor(nextId)
      } else {
        loadEpochRef.current += 1
        loadingShiftIdRef.current = null
        url.searchParams.delete('shiftId')
        window.history.replaceState({}, '', `${url.pathname}${url.search}`)
      }
    },
    [loadAttendanceFor, shiftIdError],
  )

  if (!canView) {
    return (
      <div role="alert">Chỉ Giám thị được phân công và Khảo thí được truy cập ca thi.</div>
    )
  }

  const hasCurrentShiftInList = availableShifts.some((item) => item.id === shiftId)

  return (
    <div className={ds.page}>
      <LecturerPageBanner
        compact
        icon={MonitorCheck}
        eyebrow={
          seatCapacity ? `Giám thị phòng thi · ${seatCapacity} ghế` : 'Giám thị phòng thi'
        }
        title="Điểm danh & Báo cáo vi phạm phòng thi"
        description={
          seatCapacity
            ? `Đối chiếu thẻ SV/CCCD điểm danh theo ghế (1–${seatCapacity}) và ghi nhận vi phạm.`
            : 'Chọn ca thi để điểm danh theo sơ đồ ghế và theo dõi cảnh báo trực tiếp.'
        }
        extras={
          <>
            <BannerFact icon={Armchair}>
              {seatCapacity ? `Sơ đồ ${seatCapacity} ghế thi` : 'Sơ đồ ghế phòng thi'}
            </BannerFact>
            <BannerFact icon={UserCheck} tone="green">
              Điểm danh thẻ SV/CCCD
            </BannerFact>
            <BannerFact icon={ShieldAlert} tone="violet">
              Cảnh báo giám sát trực tiếp
            </BannerFact>
          </>
        }
      />

      <form
        className={cn(ds.section, 'flex flex-col gap-3 p-4')}
        onSubmit={(event) => {
          event.preventDefault()
          void loadAttendanceFor(shiftId)
        }}
      >
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start">
          <div className="min-w-0 flex-1 sm:max-w-lg">
            <label className="sr-only" htmlFor="proctor-shift-select">
              Chọn ca thi
            </label>
            <select
              id="proctor-shift-select"
              aria-label="Chọn ca thi"
              className={cn(ds.field, shiftIdError && fieldInvalidClass)}
              value={shiftId}
              disabled={loadingShifts}
              onChange={(event) => handleSelectShift(event.target.value)}
              aria-invalid={Boolean(shiftIdError)}
            >
              <option value="">
                {loadingShifts
                  ? 'Đang tải danh sách ca thi được phân công…'
                  : 'Chọn ca thi phòng thi'}
              </option>
              {shiftId && !hasCurrentShiftInList ? (
                <option value={shiftId}>
                  {monitor?.shiftName ? `${monitor.shiftName} · ${monitor.roomLab}` : `Ca thi (${shiftId})`}
                </option>
              ) : null}
              {availableShifts.map((shift) => (
                <option key={shift.id} value={shift.id}>
                  {shift.shiftName} · {shift.roomLab} · {formatShiftStatusLabel(shift.status)}
                </option>
              ))}
            </select>
            <FieldError message={shiftIdError} />
          </div>
          <button type="submit" disabled={loading} className={cn(ds.primaryButton, 'shrink-0')}>
            Tải sơ đồ ca thi
          </button>
        </div>

        {availableShifts.length >= 2 ? (
          <div
            role="group"
            aria-label="Chuyển nhanh ca thi"
            className="flex min-w-0 flex-wrap items-center gap-2 border-t border-[#E2ECF5] pt-3"
          >
            <span className="text-xs font-bold text-[#1E3A5F]">Chuyển nhanh:</span>
            {availableShifts.map((shift) => {
              const isSelected = shift.id === shiftId
              const statusUpper = (shift.status ?? '').trim().toUpperCase()
              const dotClass =
                statusUpper === 'IN_PROGRESS' || statusUpper === 'ACTIVE'
                  ? 'bg-amber-400'
                  : statusUpper === 'SCHEDULED'
                    ? 'bg-[#4988C4]'
                    : 'bg-emerald-500'
              return (
                <button
                  key={shift.id}
                  type="button"
                  aria-pressed={isSelected}
                  disabled={loadingShifts}
                  onClick={() => {
                    if (shift.id === shiftId) return
                    handleSelectShift(shift.id)
                  }}
                  className={cn(
                    'inline-flex min-w-0 max-w-full items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-bold transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1C4D8D]',
                    isSelected
                      ? 'border-[#1C4D8D] bg-[#1C4D8D] text-white'
                      : 'border-[#9EB7D2] bg-[#F8FBFD] text-[#0F2854] hover:border-[#4988C4] hover:bg-[#E7F3FB]',
                  )}
                >
                  <span
                    className={cn('size-1.5 shrink-0 rounded-full', isSelected ? 'bg-[#BDE8F5]' : dotClass)}
                    aria-hidden="true"
                  />
                  <span className="truncate">
                    {shift.shiftName} · {shift.roomLab}
                  </span>
                </button>
              )
            })}
          </div>
        ) : null}
      </form>

      {shiftsError ? (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#f0c5c9] bg-[#fff5f6] px-4 py-3 text-sm font-semibold text-[#a43c47]"
        >
          <span>{shiftsError}</span>
          <button
            type="button"
            disabled={loadingShifts}
            onClick={() => void loadAvailableShifts(shiftId)}
            className={ds.outlineButton}
          >
            <RefreshCw className={cn('size-4', loadingShifts && 'animate-spin')} /> Thử lại
          </button>
        </div>
      ) : null}

      {(error || notice) && (
        <div
          role={error ? 'alert' : 'status'}
          className={cn(
            'rounded-xl border px-4 py-3 text-sm font-semibold',
            error
              ? 'border-[#f0c5c9] bg-[#fff5f6] text-[#a43c47]'
              : 'border-[#b7e4cf] bg-[#effaf6] text-[#176f58]',
          )}
        >
          {error || notice}
        </div>
      )}

      {loading ? (
        <div className="flex min-h-[300px] items-center justify-center rounded-2xl bg-white">
          <LoaderCircle className="size-8 animate-spin text-[#1C4D8D]" />
        </div>
      ) : monitor ? (
        <>
          <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-6">
            {[
              ['Sức chứa ca', monitor.totalSeats],
              ['Đã cấp vé', monitor.assignedTicketsCount],
              ['Đã điểm danh', monitor.checkedInCount],
              ['Đang thi', monitor.inProgressCount],
              ['Đã nộp', monitor.submittedCount],
              ['Đình chỉ', monitor.suspendedCount],
            ].map(([label, value]) => (
              <div
                key={String(label)}
                className="rounded-2xl border border-[#9EB7D2] bg-white p-4"
              >
                <p className="text-xs font-bold text-[#1E3A5F]">{label}</p>
                <p className="mt-2 font-mono text-2xl font-black text-[#0F2854]">{value}</p>
              </div>
            ))}
          </section>

          <section className={ds.section}>
            <SectionHeader
              icon={UserCheck}
              title={`${monitor.shiftName} · ${monitor.roomLab}`}
              badge={`${monitor.assignedTicketsCount}/${monitor.totalSeats} ghế`}
              hint={`Điểm danh số ghế 1–${monitor.totalSeats} · Còn trống ${Math.max(0, monitor.totalSeats - monitor.assignedTicketsCount)} ghế · Trạng thái: ${formatShiftStatusLabel(monitor.shiftStatus)}`}
              action={
                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className={
                      antiCheatHub.status === 'connected'
                        ? ds.successChip
                        : antiCheatHub.status === 'reconnecting'
                          ? 'rounded-full border border-[#ead9ae] bg-[#fff9ec] px-2.5 py-1 text-xs font-bold text-[#8a5d17]'
                          : ds.infoChip
                    }
                  >
                    <Radio className="mr-1 inline size-3" />
                    {antiCheatHub.status === 'connected'
                      ? 'Giám sát trực tiếp'
                      : antiCheatHub.status === 'reconnecting'
                        ? 'Đang kết nối lại'
                        : 'Đồng bộ dự phòng'}
                  </span>
                  <button
                    type="button"
                    className={ds.outlineButton}
                    onClick={() => void loadAttendanceFor(monitor.shiftId || shiftId, { force: true })}
                  >
                    <RefreshCw className="size-4" /> Làm mới
                  </button>
                </div>
              }
            />
            <div className="grid grid-cols-2 gap-3 p-4 sm:grid-cols-4 lg:grid-cols-6">
              {renderedSeats.map((seat) => {
                const liveViolations = Math.max(
                  seat.violationCount ?? 0,
                  seat.ticketId ? (liveViolationCountByTicket.get(seat.ticketId) ?? 0) : 0,
                )
                const hasAlert = liveViolations > 0
                return (
                  <article
                    key={seat.seatNumber}
                    className={cn(
                      'flex min-h-32 flex-col justify-between rounded-2xl border p-3 text-left transition hover:-translate-y-0.5',
                      seat.isSuspended
                        ? 'border-rose-500 bg-[#fff5f6]'
                        : hasAlert
                          ? 'border-rose-500 bg-[#fff5f6]'
                          : seat.isCheckedIn
                            ? 'border-emerald-600 bg-[#effaf6]'
                            : seat.isOccupied
                              ? 'border-amber-600 bg-[#fff9ec]'
                              : 'border-[#7290B0] bg-white',
                    )}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedSeatNumber(seat.seatNumber)
                        setTargetSeatInput(String(seat.seatNumber))
                        setSeatChangeError('')
                        setViolationDetailsError('')
                      }}
                      className="w-full text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1C4D8D]"
                    >
                      <div className="flex items-center justify-between gap-1">
                        <span className="font-mono text-sm font-black text-[#1C4D8D]">
                          #{String(seat.seatNumber).padStart(2, '0')}
                        </span>
                        <div className="flex items-center gap-1">
                          {liveViolations > 0 ? (
                            <span className="rounded-full bg-[#fdecec] px-1.5 py-0.5 font-mono text-[10px] font-bold text-[#a43d4b]">
                              VP: {liveViolations}
                            </span>
                          ) : null}
                          {seat.isSuspended ? (
                            <AlertTriangle className="size-4 text-[#b8404b]" />
                          ) : seat.isCheckedIn ? (
                            <CheckCircle2 className="size-4 text-[#0f765b]" />
                          ) : (
                            <UserX className="size-4 text-[#1E3A5F]" />
                          )}
                        </div>
                      </div>
                      <p className="mt-2.5 truncate text-xs font-bold text-[#0F2854]">
                        {seat.fullName || 'Ghế trống'}
                      </p>
                      <p className="mt-1 truncate font-mono text-[10px] text-[#1E3A5F]">
                        {seat.studentCode || 'Chưa cấp vé'}
                      </p>
                      {seat.isOccupied ? (
                        <>
                          <p
                            className="mt-1 truncate text-[10px] font-semibold text-[#245997]"
                            title={seat.examCode ?? undefined}
                          >
                            Mã đề: {seat.examCode || '—'} · {formatTicketStatusLabel(seat.status)}
                          </p>
                          <p
                            className="mt-1 flex items-center gap-1 truncate font-mono text-[10px] text-[#1E3A5F]"
                            title={seat.deviceId ?? undefined}
                          >
                            <Laptop className="size-3 shrink-0" />
                            {formatDeviceShort(seat.deviceId)}
                          </p>
                        </>
                      ) : null}
                    </button>

                    {seat.isOccupied && seat.ticketId ? (
                      <div className="mt-2 flex flex-wrap items-center justify-between gap-1.5 border-t border-[#CBD8E6]/70 pt-2">
                        <span
                          className={cn(
                            'inline-flex items-center gap-1 rounded-full px-1.5 py-0.5 text-[10px] font-bold',
                            seat.hasCheckInPhoto
                              ? 'border border-[#a9dfc7] bg-[#eaf8f1] text-[#14765e]'
                              : 'border border-[#CBD8E6] bg-white text-[#536B87]',
                          )}
                        >
                          <Camera className="size-2.5 shrink-0" aria-hidden="true" />
                          {seat.hasCheckInPhoto ? 'Đã chụp ảnh' : 'Chưa có ảnh'}
                        </span>
                        {seat.hasCheckInPhoto ? (
                          <button
                            type="button"
                            onClick={() =>
                              setPhotoTarget({
                                ticketId: seat.ticketId!,
                                studentCode: seat.studentCode,
                                fullName: seat.fullName,
                                seatNumber: seat.seatNumber,
                                capturedAtUtc: seat.checkInPhotoCapturedAtUtc ?? null,
                              })
                            }
                            aria-label={`Xem ảnh ghế #${String(seat.seatNumber).padStart(2, '0')}`}
                            className="inline-flex items-center gap-1 rounded-lg border border-[#7290B0] bg-white px-2 py-0.5 text-[10px] font-bold text-[#1C4D8D] transition hover:border-[#1C4D8D] hover:bg-[#e9f4fc]"
                          >
                            Xem ảnh
                          </button>
                        ) : null}
                      </div>
                    ) : null}
                  </article>
                )
              })}
            </div>
          </section>

          <section className={ds.section} aria-label="Cảnh báo giám sát phòng thi trực tiếp">
            <SectionHeader
              icon={ShieldAlert}
              title="Cảnh báo giám sát trực tiếp"
              badge={mergedAlerts.length}
              hint={
                mergedAlerts.length > DEFAULT_VISIBLE_ALERTS && !showAllAlerts
                  ? `Đang hiển thị ${DEFAULT_VISIBLE_ALERTS}/${mergedAlerts.length} cảnh báo mới nhất.`
                  : 'Nhận cảnh báo trực tiếp khi thí sinh thoát toàn màn hình hoặc vi phạm quy chế làm bài.'
              }
              action={
                mergedAlerts.length > DEFAULT_VISIBLE_ALERTS ? (
                  <button
                    type="button"
                    onClick={() => setShowAllAlerts((current) => !current)}
                    className={ds.outlineButton}
                  >
                    {showAllAlerts
                      ? `Thu gọn (${DEFAULT_VISIBLE_ALERTS} mới nhất)`
                      : `Xem tất cả (${mergedAlerts.length})`}
                  </button>
                ) : null
              }
            />
            {mergedAlerts.length === 0 ? (
              <div className="p-4 text-xs font-medium text-[#1E3A5F]">
                Chưa có cảnh báo vi phạm trực tiếp trong ca thi này.
              </div>
            ) : (
              <ul className="divide-y divide-[#CBD8E6] px-4 py-2">
                {(showAllAlerts ? mergedAlerts : mergedAlerts.slice(0, DEFAULT_VISIBLE_ALERTS)).map((alert) => (
                  <li
                    key={alert.clientEventId || alert.id}
                    className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-xs"
                  >
                    <div className="min-w-0">
                      <strong className="text-[#0F2854]">
                        {alert.studentCode || alert.studentId} · {alert.studentName || 'Thí sinh'}
                      </strong>{' '}
                      <span className="font-semibold text-[#1E3A5F]">
                        [{formatEventTypeLabel(alert.eventType)}]
                      </span>
                      {alert.details ? (
                        <span className="ml-2 text-[#1E3A5F]">— {alert.details}</span>
                      ) : null}
                    </div>
                    <div className="flex items-center gap-2">
                      <span
                        className={
                          alert.severity.toUpperCase() === 'CRITICAL' ||
                          alert.severity.toUpperCase() === 'HIGH'
                            ? ds.dangerChip
                            : 'rounded-full border border-[#ead9ae] bg-[#fff9ec] px-2.5 py-1 text-xs font-bold text-[#8a5d17]'
                        }
                      >
                        {formatSeverityLabel(alert.severity)} · Lần {alert.violationCount}
                      </span>
                      <span className="font-mono text-[11px] text-[#1E3A5F]">
                        {new Date(alert.occurredAt).toLocaleTimeString('vi-VN')}
                      </span>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>

          {selectedSeat?.ticketId && (() => {
            const seatStatusUpper = (selectedSeat.status ?? '').trim().toUpperCase()
            const isSeatAttendanceLocked =
              selectedSeat.isSuspended || NON_EDITABLE_ATTENDANCE_STATUSES.has(seatStatusUpper)
            const hasBoundDevice = Boolean(selectedSeat.deviceId)
            const canMarkPresent = !busy && !selectedSeat.isCheckedIn && !isSeatAttendanceLocked
            const canMarkAbsent =
              !busy && selectedSeat.isCheckedIn && !isSeatAttendanceLocked && !hasBoundDevice
            const canChangeSeatForTicket =
              !busy && !isSeatAttendanceLocked && !selectedSeat.isCheckedIn

            return (
            <section className="space-y-4 rounded-2xl border border-[#9EB7D2] bg-white p-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="font-bold text-[#0F2854]">
                    Ghế #{selectedSeat.seatNumber} ·{' '}
                    {selectedSeat.fullName || selectedSeat.studentCode}
                  </h2>
                  <p className="mt-1 text-xs text-[#1E3A5F]">
                    MSSV: {selectedSeat.studentCode || '—'} · Trạng thái:{' '}
                    {formatTicketStatusLabel(selectedSeat.status)} · Thiết bị:{' '}
                    {selectedSeat.deviceId || 'Chưa gắn'} · Vi phạm:{' '}
                    {Math.max(
                      selectedSeat.violationCount ?? 0,
                      liveViolationCountByTicket.get(selectedSeat.ticketId) ?? 0,
                    )}{' '}
                    · Mã đề: {selectedSeat.examCode || '—'}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {selectedSeat.hasCheckInPhoto ? (
                    <button
                      type="button"
                      onClick={() =>
                        setPhotoTarget({
                          ticketId: selectedSeat.ticketId!,
                          studentCode: selectedSeat.studentCode,
                          fullName: selectedSeat.fullName,
                          seatNumber: selectedSeat.seatNumber,
                          capturedAtUtc: selectedSeat.checkInPhotoCapturedAtUtc ?? null,
                        })
                      }
                      className={ds.outlineButton}
                    >
                      <Camera className="size-4" /> Xem ảnh xác thực
                    </button>
                  ) : (
                    <span className={ds.mutedChip}>Chưa có ảnh xác thực</span>
                  )}
                  {canRecordAttendance && (
                    <>
                      <button
                        type="button"
                        disabled={!canMarkPresent}
                        title={
                          isSeatAttendanceLocked
                            ? 'Vé thi đã nộp bài hoặc bị khóa, không thể điểm danh.'
                            : undefined
                        }
                        onClick={() => void updateSeat(selectedSeat, true)}
                        className={ds.primaryButton}
                      >
                        <UserCheck className="size-4" /> Điểm danh có mặt
                      </button>
                      <button
                        type="button"
                        disabled={!canMarkAbsent}
                        title={
                          isSeatAttendanceLocked
                            ? 'Vé thi đã nộp bài hoặc bị khóa, không thể ghi vắng.'
                            : hasBoundDevice
                              ? 'Vé đã gắn thiết bị BYOD, không thể hoàn tác về vắng mặt.'
                              : undefined
                        }
                        onClick={() => void updateSeat(selectedSeat, false)}
                        className={ds.outlineButton}
                      >
                        <UserX className="size-4" /> Ghi vắng
                      </button>
                    </>
                  )}
                </div>
              </div>

              {canRecordAttendance && (isSeatAttendanceLocked || selectedSeat.isCheckedIn) ? (
                <p className="rounded-xl border border-[#f2d091] bg-[#fff9eb] px-3.5 py-2 text-xs font-semibold text-[#8c5a00]">
                  {isSeatAttendanceLocked
                    ? 'Vé thi đã nộp bài hoặc đang bị khóa — thao tác điểm danh và đổi ghế đã được khóa để bảo toàn dữ liệu.'
                    : hasBoundDevice
                      ? 'Thí sinh đã điểm danh và gắn thiết bị BYOD — không thể ghi vắng hoặc đổi số ghế trực tiếp.'
                      : 'Thí sinh đã điểm danh có mặt — không thể đổi số ghế trực tiếp.'}
                </p>
              ) : null}

              {canRecordAttendance && (
                <div className="rounded-xl border border-[#d6e4f2] bg-[#f8fbfd] p-4">
                  <h3 className="text-xs font-bold tracking-wider text-[#1C4D8D] uppercase">
                    Đổi số ghế trong ca thi · 1–{monitor.totalSeats}
                  </h3>
                  <div className="mt-3 flex flex-wrap items-start gap-3">
                    <label
                      className={cn(fieldLabelClass(Boolean(seatChangeError)), 'min-w-[200px]')}
                    >
                      Số ghế mới (1–{monitor.totalSeats})
                      <input
                        type="number"
                        min={1}
                        max={monitor.totalSeats}
                        step={1}
                        disabled={!canChangeSeatForTicket}
                        aria-label="Số ghế mới"
                        className={cn(ds.field, 'mt-1', seatChangeError && fieldInvalidClass)}
                        value={targetSeatInput}
                        onChange={(event) => {
                          setTargetSeatInput(event.target.value)
                          if (seatChangeError) setSeatChangeError('')
                        }}
                      />
                      <FieldError message={seatChangeError} />
                    </label>
                    <button
                      type="button"
                      disabled={!canChangeSeatForTicket}
                      title={
                        isSeatAttendanceLocked
                          ? 'Vé thi đã nộp bài hoặc bị khóa, không thể đổi ghế.'
                          : selectedSeat.isCheckedIn
                            ? 'Thí sinh đã điểm danh có mặt, không thể đổi số ghế trực tiếp.'
                            : undefined
                      }
                      onClick={() => void changeSeat()}
                      className={cn(ds.outlineButton, 'mt-5')}
                    >
                      <Armchair className="size-4" /> Đổi ghế
                    </button>
                  </div>
                </div>
              )}

              {canRecordAttendance && (
                <div className="rounded-xl border border-[#d6e4f2] bg-[#f8fbfd] p-4">
                  <h3 className="text-xs font-bold tracking-wider text-[#1C4D8D] uppercase">
                    Báo cáo vi phạm quy chế phòng thi
                  </h3>
                  <div className="mt-3 grid gap-3 sm:grid-cols-[180px_140px_1fr_auto] sm:items-start">
                    <label className="text-xs font-bold text-[#1E3A5F]">
                      Loại vi phạm
                      <select
                        className={cn(ds.field, 'mt-1')}
                        value={violationEventType}
                        onChange={(event) => setViolationEventType(event.target.value)}
                      >
                        <option value="PROCTOR_REPORTED_VIOLATION">
                          Vi phạm quy chế phòng thi
                        </option>
                        <option value="TAB_SWITCH_OR_BLUR">Chuyển cửa sổ / rời màn hình thi</option>
                        <option value="UNAUTHORIZED_DEVICE">
                          Sử dụng tài liệu / thiết bị cấm
                        </option>
                        <option value="IDENTITY_MISMATCH">Sai lệch thẻ SV / CCCD</option>
                      </select>
                    </label>
                    <label className="text-xs font-bold text-[#1E3A5F]">
                      Mức độ
                      <select
                        className={cn(ds.field, 'mt-1')}
                        value={violationSeverity}
                        onChange={(event) => setViolationSeverity(event.target.value)}
                      >
                        <option value="MEDIUM">Trung bình</option>
                        <option value="HIGH">Cao</option>
                        <option value="CRITICAL">Nghiêm trọng</option>
                      </select>
                    </label>
                    <label className={fieldLabelClass(Boolean(violationDetailsError))}>
                      Nội dung biên bản vi phạm
                      <input
                        className={cn(
                          ds.field,
                          'mt-1',
                          violationDetailsError && fieldInvalidClass,
                        )}
                        value={violationDetails}
                        onChange={(event) => {
                          setViolationDetails(event.target.value)
                          if (violationDetailsError) setViolationDetailsError('')
                        }}
                        placeholder="Mô tả hành vi vi phạm trong phòng thi..."
                        aria-invalid={Boolean(violationDetailsError)}
                      />
                      <FieldError message={violationDetailsError} />
                    </label>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void reportViolation()}
                      className={cn(ds.primaryButton, 'bg-[#b8404b] hover:bg-[#953943] sm:mt-5')}
                    >
                      <ShieldAlert className="size-4" /> Báo cáo vi phạm
                    </button>
                  </div>
                </div>
              )}
            </section>
            )
          })()}
        </>
      ) : (
        <EmptyState
          icon={Armchair}
          title="Chưa mở ca điểm danh"
          description="Chọn ca thi được phân công ở thanh phía trên để xem sơ đồ ghế phòng thi và điểm danh."
        />
      )}
      <TicketCheckInPhotoDialog
        key={photoTarget?.ticketId ?? 'proctor-photo-closed'}
        open={Boolean(photoTarget)}
        target={photoTarget}
        onClose={() => setPhotoTarget(null)}
      />
    </div>
  )
}
