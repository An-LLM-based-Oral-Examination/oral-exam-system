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
  RefreshCw,
  RotateCcw,
  ScanSearch,
  ShieldAlert,
  UserX,
} from 'lucide-react'
import { Link, useParams } from 'react-router-dom'
import { proctorService } from '@/services/proctor.service'
import { officialExamService } from '@/services/officialExam.service'
import { useAntiCheatHub } from '@/hooks/useAntiCheatHub'
import type { ShiftAttendanceMonitor } from '@/types/proctor.types'
import type {
  AuditEvidenceItem,
  ExamAntiCheatLog,
  OfficialShiftStatusValue,
  ShiftOverview,
} from '@/types/officialExam.types'
import { PageBanner, SectionHeader } from '@/design/ui'
import { ConfirmDialog } from '@/design/ConfirmDialog'
import { ds } from '@/design/system'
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

const NON_SUSPENDABLE_TICKET_STATUSES = new Set(['SUBMITTED', 'AI_GRADED', 'AUDITED', 'PUBLISHED'])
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
  const [confirmShiftAction, setConfirmShiftAction] = useState<OfficialShiftStatusValue | null>(null)
  const [statusBusy, setStatusBusy] = useState(false)
  const [allowMultipleDisplays, setAllowMultipleDisplays] = useState(false)
  const [environmentPolicyBusy, setEnvironmentPolicyBusy] = useState(false)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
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
      : Promise.resolve({ shiftId, allowMultipleDisplays: false })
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
      setAllowMultipleDisplays(environmentPolicyResult.value.allowMultipleDisplays)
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

    if (
      attendanceResult.status === 'rejected' &&
      antiCheatResult.status === 'rejected' &&
      evidenceRejected
    ) {
      setError(userMessage(attendanceResult.reason, 'Không tải được dữ liệu giám sát.'))
    }
    setLoading(false)
  }, [shiftId])

  useEffect(() => {
    const timer = window.setTimeout(() => {
      if (prevShiftIdRef.current !== shiftId) {
        prevShiftIdRef.current = shiftId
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
        return seat.isSuspended || liveViolations > 0
      }
      if (seatFilter === 'byod') {
        return Boolean(seat.deviceId)
      }
      return true
    })
  }, [liveViolationCountByTicket, seatFilter, seats])

  const normalizedShiftStatus = (attendance?.shiftStatus ?? '').trim().toLowerCase()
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
      toast.error(message)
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
  const startShiftDisabledReason = !attendance
    ? 'Đang tải dữ liệu ca thi.'
    : assignedTicketsCount === 0
      ? 'Ca thi chưa có thí sinh nào được phân bổ vé. Vui lòng phân bổ thí sinh ở Bước 4 trước khi bắt đầu ca.'
      : occupiedSeatsWithoutExamSetCount > 0
        ? `Còn ${occupiedSeatsWithoutExamSetCount} thí sinh chưa được phát bộ đề. Vui lòng phát bộ đề ở Bước 4 trước khi bắt đầu ca.`
        : undefined

  const executeShiftStatusChange = async () => {
    if (
      !confirmShiftAction ||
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
      toast.error(message)
      setConfirmShiftAction(null)
    } finally {
      statusBusyRef.current = false
      setStatusBusy(false)
    }
  }

  const updateMultipleDisplayPolicy = async (nextValue: boolean) => {
    if (!shiftId || environmentPolicyBusy) return
    setEnvironmentPolicyBusy(true)
    setError('')
    try {
      const updated = await officialExamService.updateKioskEnvironmentPolicy(shiftId, nextValue)
      setAllowMultipleDisplays(updated.allowMultipleDisplays)
      toast.success(
        updated.allowMultipleDisplays
          ? 'Đã cho phép nhiều màn hình cho ca thi này.'
          : 'Đã khôi phục yêu cầu chỉ dùng một màn hình.',
      )
    } catch (policyError) {
      const message = userMessage(policyError, 'Không thể cập nhật chính sách màn hình.')
      setError(message)
      toast.error(message)
    } finally {
      setEnvironmentPolicyBusy(false)
    }
  }

  return (
    <DialogScope name={attendance?.shiftName}>
      <div className={ds.page}>
      <PageBanner
        compact
        icon={ScanSearch}
        eyebrow="GIÁM SÁT PHÒNG THI"
        title={attendance?.shiftName || 'Giám sát phòng thi'}
        description={
          attendance
            ? `${attendance.roomLab} · ${formatEoTimeRange(attendance.startTime, attendance.endTime)} · ${shiftStatusMeta.label}`
            : 'Theo dõi điểm danh, thiết bị dự thi và cảnh báo quy chế trực tiếp.'
        }
      />

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <Link to="/examination-officer/monitor" className={ds.outlineButton}>
            <ArrowLeft className="size-4" /> Danh sách ca
          </Link>
          <button
            type="button"
            onClick={() => void load()}
            disabled={loading}
            className={ds.outlineButton}
          >
            <RefreshCw className={loading ? 'size-4 animate-spin' : 'size-4'} /> Làm mới
          </button>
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
              ? 'Đang kết nối trực tiếp'
              : antiCheatHub.status === 'reconnecting'
                ? 'Đang kết nối lại…'
                : 'Đang đồng bộ định kỳ'}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {canUpdateShiftStatus && normalizedShiftStatus === 'scheduled' ? (
            <button
              type="button"
              onClick={() => setConfirmShiftAction('in_progress')}
              disabled={statusBusy || Boolean(startShiftDisabledReason)}
              title={startShiftDisabledReason}
              className={ds.primaryButton}
            >
              <Play className="size-4" /> Bắt đầu ca thi
            </button>
          ) : null}
          {canUpdateShiftStatus && normalizedShiftStatus === 'in_progress' ? (
            <button
              type="button"
              onClick={() => setConfirmShiftAction('completed')}
              disabled={statusBusy}
              className={ds.outlineButton}
            >
              <CheckCircle2 className="size-4" /> Kết thúc ca thi
            </button>
          ) : null}
          {canMarkAbsent ? (
            <button
              type="button"
              onClick={() => setConfirmMarkAbsentOpen(true)}
              disabled={markAbsentBusy}
              className={ds.outlineButton}
            >
              <UserX className="size-4" /> Chốt vắng thi (0đ) ({scheduledAbsentSeatsCount})
            </button>
          ) : null}
          <Link to={`/examination-officer/grades/${shiftId}`} className={ds.outlineButton}>
            <FileBarChart2 className="size-4" /> Công bố điểm
          </Link>
        </div>
      </div>

      {error ? (
        <div
          role="alert"
          className="rounded-xl border border-[#f3c2c8] bg-[#fdecec] px-4 py-3 text-sm font-semibold text-[#a43d4b]"
        >
          {error}
        </div>
      ) : null}

      <section className="rounded-2xl border border-[#9EB7D2] bg-white px-4 py-4 shadow-[0_6px_16px_rgba(15,40,84,0.06)]">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="font-bold text-[#0F2854]">Cho phép nhiều màn hình</p>
            <p className="mt-1 text-sm text-[#526781]">
              Chỉ áp dụng cho ca thi này. Mặc định tắt; dùng khi trình diễn hoặc phòng thi đã được phê duyệt.
            </p>
          </div>
          <label className="flex cursor-pointer items-center gap-2 font-semibold text-[#0F2854]">
            <input
              type="checkbox"
              checked={allowMultipleDisplays}
              disabled={environmentPolicyBusy || loading}
              onChange={(event) => void updateMultipleDisplayPolicy(event.target.checked)}
              className="size-5 accent-[#1C4D8D]"
            />
            {allowMultipleDisplays ? 'Đang cho phép' : 'Chỉ một màn hình'}
          </label>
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
          onReassignStaff={() =>
            setReassignTarget({
              shiftId: overview.shiftId,
              shiftName: overview.shiftName,
              roomLab: overview.roomLab,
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

      <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
        {[
          ['Tổng vé', attendance?.assignedTicketsCount ?? 0, 'text-[#0F2854]'],
          ['Đã điểm danh', attendance?.checkedInCount ?? 0, 'text-[#146c54]'],
          ['Đang thi', attendance?.inProgressCount ?? 0, 'text-[#1C4D8D]'],
          ['Đã nộp', attendance?.submittedCount ?? 0, 'text-[#0F2854]'],
          ['Đình chỉ', attendance?.suspendedCount ?? 0, 'text-[#9f1239]'],
        ].map(([label, value, colorClass]) => (
          <article
            key={String(label)}
            className="rounded-2xl border border-[#9EB7D2] bg-white px-4 py-4 shadow-[0_6px_16px_rgba(15,40,84,0.06)]"
          >
            <p className="text-[11px] font-bold tracking-[0.06em] text-[#1E3A5F] uppercase">
              {label}
            </p>
            <strong className={cn('mt-1 block text-2xl font-black', colorClass)}>{value}</strong>
          </article>
        ))}
      </section>

      <section className={ds.section}>
        <SectionHeader
          icon={ShieldAlert}
          title={`Sơ đồ ghế (${attendance?.totalSeats ?? 24} chỗ)`}
          badge={filteredSeats.length}
          hint="Theo dõi điểm danh, thiết bị dự thi, mở khóa máy khi sự cố hoặc đình chỉ thi khi vi phạm quy chế."
          action={
            <div className="flex flex-wrap gap-1.5" role="group" aria-label="Lọc sơ đồ ghế">
              {(
                [
                  ['all', 'Tất cả'],
                  ['in_progress', 'Đang thi'],
                  ['flagged', 'Vi phạm / Đình chỉ'],
                  ['byod', 'Đã gắn máy'],
                ] as Array<[SeatFilter, string]>
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setSeatFilter(key)}
                  className={cn(
                    'rounded-lg px-2.5 py-1.5 text-xs font-bold transition',
                    seatFilter === key
                      ? 'bg-[#1C4D8D] text-white'
                      : 'border border-[#7290B0] bg-white text-[#1E3A5F] hover:bg-[#F4FBFD]',
                  )}
                >
                  {label}
                </button>
              ))}
            </div>
          }
        />
        <div className="grid gap-2.5 p-5 sm:grid-cols-2 md:grid-cols-4 lg:grid-cols-6">
          {filteredSeats.map((seat) => {
            const liveViolations = Math.max(
              seat.violationCount ?? 0,
              seat.ticketId ? (liveViolationCountByTicket.get(seat.ticketId) ?? 0) : 0,
            )
            const statusUpper = (seat.status || 'SCHEDULED').toUpperCase()
            const ticketStatusMeta = getTicketStatusMeta(seat.status)
            const isShiftActive = normalizedShiftStatus === 'in_progress'
            const seatHardLocked = isSeatHardLocked(seat)
            const canUnlock = Boolean(
              isShiftActive &&
                seat.ticketId &&
                seat.deviceId &&
                !seat.isSuspended &&
                !seatHardLocked &&
                !NON_UNLOCKABLE_TICKET_STATUSES.has(statusUpper),
            )
            const canSuspend = Boolean(
              (isShiftActive ||
                (normalizedShiftStatus === 'completed' && statusUpper === 'LOCKED')) &&
                !overview?.isGradesPublished &&
                canSuspendTickets &&
                seat.ticketId &&
                !seat.isSuspended &&
                !seatHardLocked &&
                !NON_SUSPENDABLE_TICKET_STATUSES.has(statusUpper),
            )
            const canIssueEmergencyExit = Boolean(
              isShiftActive &&
                seat.ticketId &&
                seat.deviceId &&
                !seatHardLocked &&
                !NON_UNLOCKABLE_TICKET_STATUSES.has(statusUpper),
            )
            const canUnsuspendSeat = Boolean(
              canUnsuspendTickets &&
                seat.ticketId &&
                seat.isSuspended &&
                !seatHardLocked &&
                !overview?.isGradesPublished,
            )
            const canViewCheckInPhoto = Boolean(seat.ticketId && seat.hasCheckInPhoto)
            const formattedSuspensionReason = formatSuspensionReason(seat.suspensionReason)

            return (
              <article
                key={seat.seatNumber}
                className={cn(
                  'flex flex-col justify-between rounded-xl border p-3',
                  seat.isSuspended || liveViolations > 0
                    ? 'border-[#f3c2c8] bg-[#fff4f5]'
                    : seat.isCheckedIn
                      ? 'border-[#b7e4cf] bg-[#effaf6]'
                      : 'border-[#CBD8E6] bg-[#F8FBFD]',
                )}
              >
                <div>
                  <div className="flex items-center justify-between gap-1">
                    <strong className="text-base text-[#0F2854]">
                      #{String(seat.seatNumber).padStart(2, '0')}
                    </strong>
                    <div className="flex items-center gap-1">
                      {liveViolations > 0 ? (
                        <span className="rounded-full bg-[#fdecec] px-1.5 py-0.5 font-mono text-[10px] font-bold text-[#a43d4b]">
                          VP: {liveViolations}
                        </span>
                      ) : null}
                      <span className="text-[11px] font-bold text-[#1E3A5F]">
                        {ticketStatusMeta.label}
                      </span>
                    </div>
                  </div>
                  <p className="mt-2 truncate text-xs font-semibold text-[#0F2854]">
                    {seat.studentCode || seat.studentId || 'Chưa cấp vé'}
                  </p>
                  <p className="mt-0.5 truncate text-xs font-medium text-[#1E3A5F]">
                    {seat.fullName || '—'}
                  </p>
                  <p
                    className="mt-1 truncate text-[11px] font-semibold text-[#1C4D8D]"
                    title={seat.examCode ?? undefined}
                  >
                    Mã đề: {seat.examCode || '—'}
                  </p>
                  <p
                    className="mt-1 flex items-center gap-1 truncate font-mono text-[11px] font-medium text-[#1E3A5F]"
                    title={seat.deviceId ?? undefined}
                  >
                    <Laptop className="size-3 shrink-0" />
                    {formatDeviceShort(seat.deviceId)}
                  </p>
                  {seat.isOccupied && seat.ticketId ? (
                    <div className="mt-1.5">
                      <span
                        className={cn(
                          'inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-bold',
                          seat.hasCheckInPhoto
                            ? 'border border-[#a9dfc7] bg-[#eaf8f1] text-[#14765e]'
                            : 'border border-[#CBD8E6] bg-white text-[#536B87]',
                        )}
                      >
                        <Camera className="size-2.5 shrink-0" aria-hidden="true" />
                        {seat.hasCheckInPhoto ? 'Đã chụp ảnh' : 'Chưa có ảnh'}
                      </span>
                    </div>
                  ) : null}
                  {seat.isSuspended && formattedSuspensionReason ? (
                    <p
                      className="mt-1.5 line-clamp-2 rounded-lg bg-[#fdecec] px-2 py-1 text-[11px] font-medium text-[#a43d4b]"
                      title={formattedSuspensionReason}
                    >
                      {formattedSuspensionReason}
                    </p>
                  ) : null}
                </div>

                {canViewCheckInPhoto ||
                canUnlock ||
                canIssueEmergencyExit ||
                canSuspend ||
                canUnsuspendSeat ? (
                  <div className="mt-2.5 flex flex-col gap-1.5">
                    {canViewCheckInPhoto ? (
                      <button
                        type="button"
                        onClick={() =>
                          setPhotoTarget({
                            ticketId: seat.ticketId!,
                            studentCode: seat.studentCode || seat.studentId,
                            fullName: seat.fullName,
                            seatNumber: seat.seatNumber,
                            capturedAtUtc: seat.checkInPhotoCapturedAtUtc ?? null,
                          })
                        }
                        className="inline-flex w-full items-center justify-center gap-1 rounded-lg border border-[#a9dfc7] bg-white px-2 py-1 text-[11px] font-bold text-[#14765e] transition hover:border-[#14765e] hover:bg-[#eaf8f1]"
                      >
                        <Camera className="size-3" /> Xem ảnh
                      </button>
                    ) : null}
                    {canUnlock ? (
                      <button
                        type="button"
                        onClick={() =>
                          setUnlockTarget({
                            ticketId: seat.ticketId!,
                            studentCode: seat.studentCode || seat.studentId || 'Thí sinh',
                            fullName: seat.fullName,
                            seatNumber: seat.seatNumber,
                            deviceId: seat.deviceId,
                            deviceUnlockCount: seat.deviceUnlockCount,
                          })
                        }
                        className="inline-flex w-full items-center justify-center gap-1 rounded-lg border border-[#7290B0] bg-white px-2 py-1 text-[11px] font-bold text-[#1C4D8D] transition hover:border-[#1C4D8D] hover:bg-[#e9f4fc]"
                      >
                        <KeyRound className="size-3" /> Mở khóa máy
                      </button>
                    ) : null}
                    {canIssueEmergencyExit ? (
                      <button
                        type="button"
                        onClick={() =>
                          setEmergencyExitTarget({
                            ticketId: seat.ticketId!,
                            studentCode: seat.studentCode || seat.studentId || 'Thí sinh',
                            fullName: seat.fullName,
                            seatNumber: seat.seatNumber,
                            deviceId: seat.deviceId,
                          })
                        }
                        className="inline-flex w-full items-center justify-center gap-1 rounded-lg border border-[#d69e2e] bg-white px-2 py-1 text-[11px] font-bold text-[#946200] transition hover:border-[#b7791f] hover:bg-[#fff8e7]"
                      >
                        <LogOut className="size-3" /> Cấp mã thoát khẩn cấp
                      </button>
                    ) : null}
                    {canSuspend ? (
                      <button
                        type="button"
                        onClick={() =>
                          setSuspendTarget({
                            ticketId: seat.ticketId!,
                            studentCode: seat.studentCode || seat.studentId || 'Thí sinh',
                            fullName: seat.fullName,
                            seatNumber: seat.seatNumber,
                            violationCount: liveViolations,
                          })
                        }
                        className="inline-flex w-full items-center justify-center gap-1 rounded-lg border border-rose-600 bg-white px-2 py-1 text-[11px] font-bold text-[#9f1239] transition hover:border-rose-700 hover:bg-[#fdecec]"
                      >
                        <Ban className="size-3" /> Đình chỉ thi
                      </button>
                    ) : null}
                    {canUnsuspendSeat ? (
                      <button
                        type="button"
                        onClick={() =>
                          setUnsuspendTarget({
                            ticketId: seat.ticketId!,
                            studentCode: seat.studentCode || seat.studentId || 'Thí sinh',
                            fullName: seat.fullName,
                            seatNumber: seat.seatNumber,
                            suspensionReason: seat.suspensionReason,
                            canReopenForExam: isShiftActive,
                          })
                        }
                        className="inline-flex w-full items-center justify-center gap-1 rounded-lg border border-[#1C4D8D] bg-white px-2 py-1 text-[11px] font-bold text-[#1C4D8D] transition hover:bg-[#e9f4fc]"
                      >
                        <RotateCcw className="size-3" /> Gỡ đình chỉ
                      </button>
                    ) : null}
                  </div>
                ) : null}
              </article>
            )
          })}
          {loading && filteredSeats.length === 0 ? (
            <div className="col-span-full flex items-center justify-center gap-2 py-8 text-sm font-semibold text-[#1E3A5F]">
              <LoaderCircle className="size-4 animate-spin" aria-hidden="true" />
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
      </section>

      <section className={ds.section}>
        <SectionHeader
          icon={ShieldAlert}
          title="Nhật ký cảnh báo quy chế"
          badge={mergedLogs.length}
          hint="Tự động cập nhật trực tiếp mọi cảnh báo vi phạm phát sinh trong ca thi."
        />
        <div className="overflow-x-auto">
          <table className="w-full min-w-[760px] text-left text-sm">
            <thead className="bg-[#F4FBFD] text-xs font-bold text-[#1E3A5F] uppercase">
              <tr>
                <th className="px-5 py-3">Sinh viên</th>
                <th className="px-5 py-3">Sự kiện</th>
                <th className="px-5 py-3">Mức độ</th>
                <th className="px-5 py-3">Lần vi phạm</th>
                <th className="px-5 py-3">Chi tiết</th>
                <th className="px-5 py-3">Thời điểm</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#CBD8E6]">
              {mergedLogs.map((log) => {
                const severityUpper = log.severity.toUpperCase()
                const isSevere = severityUpper === 'HIGH' || severityUpper === 'CRITICAL'
                return (
                  <tr
                    key={log.clientEventId || log.id}
                    className={isSevere ? 'bg-[#fff8f8]' : undefined}
                  >
                    <td className="px-5 py-3 font-semibold text-[#0F2854]">
                      {log.studentCode} · {log.studentName}
                    </td>
                    <td className="px-5 py-3 text-xs font-semibold text-[#1E3A5F]">
                      {formatAntiCheatEventLabel(log.eventType)}
                    </td>
                    <td className="px-5 py-3">
                      <span className={isSevere ? ds.dangerChip : ds.infoChip}>
                        {formatSeverityLabel(log.severity)}
                      </span>
                    </td>
                    <td className="px-5 py-3 font-mono text-xs font-bold text-[#0F2854]">
                      {log.violationCount}
                    </td>
                    <td
                      className="max-w-[320px] truncate px-5 py-3 font-medium text-[#1E3A5F]"
                      title={log.details ?? ''}
                    >
                      {log.details || '—'}
                    </td>
                    <td className="px-5 py-3 whitespace-nowrap font-medium text-[#1E3A5F]">
                      {new Date(log.occurredAt).toLocaleString('vi-VN')}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
        {loading && mergedLogs.length === 0 ? (
          <div className="flex items-center justify-center gap-2 p-6 text-sm font-semibold text-[#1E3A5F]">
            <LoaderCircle className="size-4 animate-spin" aria-hidden="true" />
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

      <section className={ds.section}>
        <SectionHeader
          icon={FileBarChart2}
          title="Kết quả chấm & hậu kiểm"
          badge={evidence.length}
          hint="Chế độ chỉ đọc dành cho Cán bộ Khảo thí."
        />
        <div className="overflow-x-auto">
          <table className="w-full min-w-[760px] text-left text-sm">
            <thead className="bg-[#F4FBFD] text-xs font-bold text-[#1E3A5F] uppercase">
              <tr>
                <th className="px-5 py-3">Sinh viên</th>
                <th className="px-5 py-3">Ghế</th>
                <th className="px-5 py-3">Điểm AI</th>
                <th className="px-5 py-3">Độ tin cậy</th>
                <th className="px-5 py-3">Trạng thái</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#CBD8E6]">
              {evidence.map((item) => {
                const displayedAiScore = item.ticketTotalAiScore ?? item.aiScore
                return (
                  <tr key={`${item.ticketId}-${item.questionId ?? 'summary'}`}>
                    <td className="px-5 py-3 font-semibold text-[#0F2854]">
                      {item.studentCode} · {item.fullName}
                    </td>
                    <td className="px-5 py-3 font-medium text-[#1E3A5F]">#{item.seatNumber}</td>
                    <td className="px-5 py-3 font-mono font-medium text-[#1E3A5F] tabular-nums">
                      {formatScoreDisplay(displayedAiScore)}
                    </td>
                    <td className="px-5 py-3 font-mono font-medium text-[#1E3A5F] tabular-nums">
                      {formatConfidencePercent(item.confidenceScore)}
                    </td>
                    <td className="px-5 py-3">
                      {item.isSuspicious ? (
                        <span className={ds.dangerChip}>Nghi ngờ</span>
                      ) : (
                        <span className={ds.successChip}>Bình thường</span>
                      )}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
        {loading && evidence.length === 0 ? (
          <div className="flex items-center justify-center gap-2 p-6 text-sm font-semibold text-[#1E3A5F]">
            <LoaderCircle className="size-4 animate-spin" aria-hidden="true" />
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

      {confirmShiftAction ? (
        <ConfirmDialog
          variant="calm"
          tone={confirmShiftAction === 'completed' ? 'warning' : 'info'}
          eyebrow="ĐIỀU KHIỂN CA THI"
          title={
            confirmShiftAction === 'in_progress'
              ? 'Bắt đầu ca thi phòng thi này?'
              : 'Kết thúc ca thi hiện tại?'
          }
          message={
            confirmShiftAction === 'in_progress'
              ? 'Ca thi sẽ chuyển sang trạng thái Đang diễn ra và mở đề thi cho các thí sinh đã điểm danh.'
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
      ) : null}
    </div>
    </DialogScope>
  )
}
