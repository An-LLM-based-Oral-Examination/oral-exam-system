import { classService } from '@/services/class.service'
import type { SemesterOption } from '@/types/class.types'
import { ShiftKioskPolicyFields } from '@/components/examination-officer/ShiftKioskPolicyFields'
import { DialogScope } from '@/design/DialogContext'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import {
  AlertTriangle,
  ArrowLeft,
  Ban,
  Building2,
  Ellipsis,
  Info,
  CalendarDays,
  CheckCircle2,
  Copy,
  ChevronDown,
  History,
  FileBarChart2,
  FileCheck2,
  GitFork,
  LoaderCircle,
  Merge,
  Pencil,
  Play,
  RefreshCw,
  RotateCcw,
  ScanSearch,
  Send,
  Shuffle,
  TicketCheck,
  Trash2,
  UserCog,
  UserPlus,
  UsersRound,
} from 'lucide-react'
import { deadLetterQueueService } from '@/services/deadLetterQueue.service'
import { officialExamService } from '@/services/officialExam.service'
import { proctorService } from '@/services/proctor.service'
import {
  getShiftCloseBlockReason,
  readRecovery,
  type RecoveryTicket,
} from '@/services/examRecovery.service'
import { examPreparationService } from '@/services/examPreparation.service'
import type { DeadLetterQueueTask } from '@/types/deadLetterQueue.types'
import type { ExamPreparation } from '@/types/examPreparation.types'
import type { ShiftStaffCandidate } from '@/services/course.service'
import type {
  ExamAttemptType,
  ExamSet,
  BusyScheduleShift,
  ExamShift,
  OfficialExamEnrollmentEstimate,
  OfficialExamSession,
  OfficialShiftStatusValue,
  ReorganizeShiftOperation,
} from '@/types/officialExam.types'
import { ConfirmDialog } from '@/design/ConfirmDialog'
import { DialogFooter, FormDialog } from '@/design/overlays'
import { useGlidingPill } from '@/components/examination-officer/useGlidingPill'
import { eoUi } from '@/components/examination-officer/eoUi'
import { OverdueSlaBadge } from '@/components/examination-officer/OverdueSlaBadge'
import { shouldIgnoreRowClick } from '@/lib/interactiveRow'
import { cn } from '@/lib/utils'
import { EmptyState } from '@/components/common/EmptyState'
import { FilterDropMenu } from '@/components/common/FilterDropMenu'
import { extractMf04ErrorCode } from '@/lib/examPreparation'
import { userMessage } from '@/lib/userMessage'
import { toast } from '@/components/common/toastStore'
import {
  DEFAULT_SHIFT_CAPACITY,
  MAX_SHIFT_CAPACITY,
  MIN_SHIFT_CAPACITY,
  getShiftCapacityMetrics,
  validateShiftCapacityInput,
} from '@/lib/shiftCapacity'
import { CandidateRosterImportPanel } from '@/components/examination-officer/CandidateRosterImportPanel'
import { RequestExamPreparationDialog } from '@/components/examination-officer/RequestExamPreparationDialog'
import { BatchShiftCreatorModal } from '@/components/examination-officer/BatchShiftCreatorModal'
import { ReorganizeShiftDialog } from '@/components/examination-officer/ReorganizeShiftDialog'
import {
  getShiftGroupName,
  getShiftGroupKey,
  getShiftGroupLabels,
  groupExamShifts,
} from '@/components/examination-officer/shiftGroups'
import { AutoAllocateWizardDialog } from '@/components/examination-officer/AutoAllocateWizardDialog'
import { RoomStudentsModal } from '@/components/examination-officer/RoomStudentsModal'
import {
  ReassignShiftStaffDialog,
  type ReassignShiftStaffTarget,
} from '@/components/examination-officer/ReassignShiftStaffDialog'
import {
  collectBusyScheduleForWindow,
  getBlueprintDurationError,
  isShiftWindowInsideSemester,
  mergeBusyScheduleSources,
  normalizeRoomKey,
  resolveShiftStaffPools,
  toDateTimeLocalValue,
} from '@/components/examination-officer/shiftStaffHelpers'
import { ExamRoomSelect } from '@/components/examination-officer/ExamRoomSelect'
import { ShiftTimeRangePicker } from '@/components/examination-officer/ShiftTimeRangePicker'
import {
  computeDefaultRequiredExamSets,
  computeMaxAllowedExamSets,
  formatAttemptTypeLabel,
  formatEoDate,
  formatEoDateTime,
  formatEoTimeRange,
  formatPreparationStatusLabel,
  formatRoomLabLabel,
  getExamSetStatusLabel,
  getSessionStatusMeta,
  getOperationalStageMeta,
  getShiftStatusMeta,
  isSemesterOpenForSetup,
  RECOMMENDED_MAX_ROOMS_PER_SHIFT,
} from '@/components/examination-officer/eoFormatters'

const SHIFT_STATUS_OPTIONS_BY_CURRENT: Record<
  string,
  Array<{ value: OfficialShiftStatusValue; label: string }>
> = {
  scheduled: [
    { value: 'in_progress', label: 'Đang diễn ra' },
    { value: 'cancelled', label: 'Đã hủy' },
  ],
  in_progress: [
    { value: 'completed', label: 'Đã kết thúc' },
    { value: 'cancelled', label: 'Đã hủy' },
  ],
}

function getAllowedNextShiftStatuses(
  shift?: Pick<ExamShift, 'status' | 'isExamPublished' | 'assignedTicketsCount' | 'endTime'> | null,
  nowMs?: number,
): Array<{ value: OfficialShiftStatusValue; label: string }> {
  const normalized = (shift?.status ?? '').trim().toLowerCase()
  const baseOptions = SHIFT_STATUS_OPTIONS_BY_CURRENT[normalized] ?? []
  if (normalized === 'scheduled') {
    const shiftEndMs = shift?.endTime ? Date.parse(shift.endTime) : Number.NaN
    const hasShiftEnded =
      typeof nowMs === 'number' && Number.isFinite(shiftEndMs) && shiftEndMs <= nowMs
    const canStartFromScheduled =
      !hasShiftEnded &&
      (Boolean(shift?.isExamPublished) || (shift?.assignedTicketsCount ?? 0) > 0)
    if (!canStartFromScheduled) {
      return baseOptions.filter((option) => option.value !== 'in_progress')
    }
  }
  return baseOptions
}

type DetailStepId = 1 | 2 | 3 | 4 | 5
type SemesterSetupStatus = 'open' | 'closed' | 'unavailable'
type SemesterSetupBounds = Pick<SemesterOption, 'startDate' | 'endDate' | 'name' | 'code'>

function getCurrentTimeMilliseconds() {
  return Date.now()
}

function parseDetailStepParam(raw: string | null): DetailStepId {
  if (raw === '2') return 2
  if (raw === '3') return 3
  if (raw === '4') return 4
  if (raw === '5') return 5
  return 1
}

function getShiftDurationMinutes(shift: ExamShift): number | null {
  const startMs = Date.parse(shift.startTime)
  const endMs = Date.parse(shift.endTime)
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) return null
  return Math.floor((endMs - startMs) / 60000)
}

const MAX_EARLY_START_MINUTES = 30
const CANCEL_ROOM_CUTOFF_MS = 15 * 60 * 1000

function countPendingKioskSyncTickets(rows: readonly RecoveryTicket[]): {
  ticketCount: number
  pendingAnswersCount: number
} {
  let ticketCount = 0
  let pendingAnswersCount = 0
  for (const row of rows) {
    const isSyncPending =
      row.pendingCount > 0 ||
      row.resumeState === 'SYNC_ONLY' ||
      row.resumeState === 'SEALED_SYNC'
    if (isSyncPending) {
      ticketCount += 1
      pendingAnswersCount += row.pendingCount
    }
  }
  return { ticketCount, pendingAnswersCount }
}

function formatLocalHHmm(ms: number): string {
  const date = new Date(ms)
  const hh = String(date.getHours()).padStart(2, '0')
  const mm = String(date.getMinutes()).padStart(2, '0')
  return `${hh}:${mm}`
}

function RoomCardHeading({ shift, onView }: { shift: ExamShift; onView: (id: string) => void }) {
  const groupName = getShiftGroupName(shift)
  const roomLabel = formatRoomLabLabel(shift.roomLab)
  const title = [roomLabel, groupName !== roomLabel && groupName].filter(Boolean).join(' · ')
  return (
    <div className="min-w-0">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <h3 className="line-clamp-2 break-words font-semibold text-[#0F2854]">{title}</h3>
        <button
          type="button"
          className="inline-flex items-center gap-1 py-1 text-xs font-semibold text-[#1C4D8D] hover:underline"
          aria-label={`Xem thông tin ${title}`}
          onClick={event => {
            event.stopPropagation()
            onView(shift.id)
          }}
        >
          <Info className="size-4" aria-hidden="true" />
          Xem thông tin
        </button>
      </div>
      <p className="mt-1 flex items-center gap-1.5 text-xs text-[#526D8F] tabular-nums">
        <CalendarDays className="size-3.5 shrink-0" aria-hidden="true" />
        {formatEoTimeRange(shift.startTime, shift.endTime)}
      </p>
    </div>
  )
}

function RoomPaperCodes({ shiftId }: { shiftId: string }) {
  const [codes, setCodes] = useState<string[]>([])
  const [message, setMessage] = useState('Đang tải mã bộ đề…')
  useEffect(() => {
    let active = true
    proctorService.getShiftAttendance(shiftId).then(({ seats }) => {
      if (!active) return
      const assigned = seats.filter(seat => seat.examSetId || seat.setCode)
      const unique = new Set(assigned.flatMap(seat => seat.setCode?.trim() ? [seat.setCode.trim()] : []))
      setCodes([...unique])
      setMessage(!assigned.length ? 'Chưa phát đề' :
        assigned.some(seat => !seat.setCode?.trim()) ? 'Một số vé đã phát chưa có mã bộ đề.' : '')
    }).catch(() => {
      if (active) setMessage('Không tải được mã bộ đề. Vui lòng mở lại thông tin phòng.')
    })
    return () => { active = false }
  }, [shiftId])

  async function copyCode(code: string) {
    try {
      await navigator.clipboard.writeText(code)
      toast.success('Đã sao chép mã bộ đề.')
    } catch {
      toast.warning('Không thể sao chép tự động. Vui lòng chọn mã và sao chép thủ công.')
    }
  }

  const list = codes.map(code => (
    <div key={code} className="flex items-center justify-between gap-2 py-1 text-sm">
      <code className="select-all break-all">{code}</code>
      <button
        type="button"
        className="shrink-0 rounded-md p-1 hover:bg-blue-50"
        aria-label="Sao chép mã bộ đề"
        title="Sao chép mã bộ đề"
        onClick={() => copyCode(code)}
      >
        <Copy className="size-4" aria-hidden="true" />
      </button>
    </div>
  ))
  return (
    <section aria-live="polite">
      <h4 className="font-semibold">Mã bộ đề</h4>
      {codes.length > 1 ? (
        <details className="text-sm">
          <summary className="cursor-pointer">Xem {codes.length} mã bộ đề</summary>
          {list}
        </details>
      ) : list}
      {message && <p className="text-sm">{message}</p>}
    </section>
  )
}

function RoomInfoDialog({ shift, course, groupLabel, showPaperCodes, onClose }: {
  showPaperCodes: boolean
  shift: ExamShift
  course: string
  groupLabel: string
  onClose: () => void
}) {
  const capacity = getShiftCapacityMetrics(shift)
  const statusMeta = getShiftStatusMeta(shift.status)
  const shiftDur = getShiftDurationMinutes(shift)
  const maxSeats = capacity.maxSeats ?? DEFAULT_SHIFT_CAPACITY
  const fillRatio = Math.min(100, Math.round((capacity.assignedTicketsCount / Math.max(1, maxSeats)) * 100))
  return (
    <FormDialog
      open
      align="center"
      size="md"
      variant="calm"
      icon={Building2}
      title="Thông tin phòng thi"
      onClose={onClose}
      footer={
        <DialogFooter variant="calm" className="justify-end">
          <button type="button" className={eoUi.btnOutline} onClick={onClose}>
            Đóng
          </button>
        </DialogFooter>
      }
    >
      <div className="space-y-4 text-sm text-[#0F2854]">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0 break-words">
            <h3 className="text-lg font-bold">{formatRoomLabLabel(shift.roomLab)}</h3>
            <p className="text-xs text-[#526D8F]">
              {course}
            </p>
          </div>
          <div className="flex shrink-0 flex-col items-end gap-1">
              <span className={statusMeta.chipClass}>{statusMeta.label}</span>
              {shift.isExamPublished && <span className={eoUi.pillSuccess}>Đề đã mở</span>}
            </div>
        </div>
        <section className="rounded-xl border border-[#DCEBF7] bg-[#F4F9FD] p-3">
          <h4 className="mb-2 font-semibold">Lịch thi</h4>
          <dl className="grid grid-cols-2 gap-3 text-xs [&_dd]:mt-1 [&_dd]:font-semibold [&_dt]:text-[#526D8F]">
            <div><dt>Ca thi</dt><dd className="break-words">{groupLabel}</dd></div>
            <div><dt>Thời lượng</dt><dd>{shiftDur !== null ? `${shiftDur} phút` : '—'}</dd></div>
            <div className="col-span-2">
              <dt>Ngày và giờ thi</dt>
              <dd>{formatEoTimeRange(shift.startTime, shift.endTime)}</dd>
            </div>
          </dl>
        </section>
        {showPaperCodes && <RoomPaperCodes key={shift.id} shiftId={shift.id} />}
        <section>
          <h4 className="mb-2 font-semibold">Nhân sự phụ trách</h4>
          <dl className="grid gap-3 text-xs sm:grid-cols-2">
            {[
              { label: 'Giám thị', name: shift.proctorName, id: shift.proctorUserId },
              { label: 'Giám khảo', name: shift.examinerName, id: shift.examinerUserId },
            ].map(member => (
              <div key={member.label} className="min-w-0">
                <dt className="text-[#526D8F]">{member.label}</dt>
                <dd className={cn('mt-1 break-words font-semibold', !member.name && 'text-amber-800')}>
                  {member.name || (member.id ? 'Chưa cập nhật' : 'Chưa phân công')}
                </dd>
              </div>
            ))}
          </dl>
        </section>
        <div className="mt-3">
          <div className="flex items-center justify-between text-xs font-medium text-[#223E66] tabular-nums">
            <span>
              Sức chứa: {capacity.assignedTicketsCount}/{maxSeats} ghế
            </span>
            <span className="text-[#526D8F]">
              Còn trống {capacity.remainingSeats ?? 0}
            </span>
          </div>
          <div className="mt-1.5 overflow-hidden rounded-full progress-track">
            <div
              role="progressbar"
              aria-label={`Đã xếp ${formatRoomLabLabel(shift.roomLab)}`}
              aria-valuemin={0}
              aria-valuemax={maxSeats}
              aria-valuenow={Math.min(maxSeats, capacity.assignedTicketsCount)}
              className="h-full rounded-full bg-[#1C4D8D] transition-all"
              style={{ width: `${fillRatio}%` }}
            />
          </div>
        </div>
      </div>
    </FormDialog>
  )
}

function getEarlyStartBlockReason(shift: ExamShift, nowMs: number): string | undefined {
  const startMs = Date.parse(shift.startTime)
  if (!Number.isFinite(startMs)) return undefined
  const earliestStartMs = startMs - MAX_EARLY_START_MINUTES * 60 * 1000
  if (nowMs >= earliestStartMs) return undefined
  return `Chỉ được bắt đầu ca trước giờ thi tối đa ${MAX_EARLY_START_MINUTES} phút (từ ${formatLocalHHmm(earliestStartMs)}).`
}

function getAutoStartScheduleHint(shift: ExamShift): string | undefined {
  const startMs = Date.parse(shift.startTime)
  if (!Number.isFinite(startMs)) return undefined
  const earliestStartMs = startMs - MAX_EARLY_START_MINUTES * 60 * 1000
  return `Tự động bắt đầu lúc ${formatLocalHHmm(startMs)} sau khi đã mở đề (hoặc bấm "Bắt đầu ca" sớm từ ${formatLocalHHmm(earliestStartMs)}).`
}

function getStatusModalStartBlockReason(shift: ExamShift, nowMs: number): string | undefined {
  const normalized = (shift.status ?? '').trim().toLowerCase()
  if (normalized !== 'scheduled') return undefined
  if (!shift.isExamPublished) {
    return (shift.assignedTicketsCount ?? 0) === 0
      ? 'Ca thi chưa có thí sinh và chưa mở đề — chỉ có thể hủy ca hoặc quay lại Bước 4 để phân bổ thí sinh và mở đề trước khi bắt đầu ca.'
      : 'Ca thi chưa bấm “Mở đề thi” ở Bước 4. Vui lòng quay lại Bước 4 để mở đề thi trước khi chuyển sang Đang diễn ra.'
  }
  return getEarlyStartBlockReason(shift, nowMs)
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

function resolveEffectiveSessionStatus(
  sessionStatus: string | null | undefined,
  activeShifts: ReadonlyArray<Pick<ExamShift, 'status'>>,
): string {
  const normalized = (sessionStatus ?? '').trim().toLowerCase()
  if (normalized === 'scheduled' && activeShifts.length > 0) {
    if (activeShifts.some((shift) => (shift.status ?? '').trim().toLowerCase() === 'in_progress')) {
      return 'in_progress'
    }
    if (activeShifts.every((shift) => (shift.status ?? '').trim().toLowerCase() === 'completed')) {
      return 'completed'
    }
  }
  return sessionStatus || 'scheduled'
}

function resolveInitialWorkflowStep(params: {
  candidateCount: number
  allocatedCount: number
  totalCapacity: number
  activeShifts: ReadonlyArray<Pick<ExamShift, 'status' | 'isExamPublished'>>
  handedOverCount: number
  requiredSetCount?: number | null
  effectiveSessionStatus?: string | null
}): DetailStepId {
  const {
    candidateCount,
    allocatedCount,
    totalCapacity,
    activeShifts,
    handedOverCount,
    requiredSetCount,
    effectiveSessionStatus,
  } = params

  const normalizedSession = (effectiveSessionStatus ?? '').trim().toLowerCase()
  const hasActiveOrFinishedShift = activeShifts.some((shift) => {
    const status = (shift.status ?? '').trim().toLowerCase()
    return status === 'in_progress' || status === 'completed'
  })
  const publishedCount = activeShifts.filter((shift) => Boolean(shift.isExamPublished)).length

  if (
    normalizedSession === 'in_progress' ||
    normalizedSession === 'completed' ||
    hasActiveOrFinishedShift ||
    (activeShifts.length > 0 && allocatedCount > 0 && publishedCount === activeShifts.length)
  ) {
    return 5
  }

  if (candidateCount <= 0 && allocatedCount <= 0) {
    return 1
  }
  if (activeShifts.length === 0 || (candidateCount > 0 && totalCapacity < candidateCount)) {
    return 2
  }
  const minSetsNeeded = requiredSetCount && requiredSetCount > 0 ? requiredSetCount : 1
  if (handedOverCount < minSetsNeeded) {
    return 3
  }
  return 4
}

function CancelledRoomHistory({
  cancelledShifts,
  showDetails = false,
}: {
  cancelledShifts: readonly ExamShift[]
  showDetails?: boolean
}) {
  if (!cancelledShifts.length) return null
  return (
    <details className="group col-span-full overflow-hidden rounded-xl border border-[#CBD8E6] bg-white">
      <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-4 py-3 text-sm font-semibold text-[#314C70] marker:hidden">
        <span className="inline-flex min-w-0 items-center gap-2">
          <History className="size-4 shrink-0 text-[#64748B]" aria-hidden="true" />
          <span>Phòng thi đã hủy</span>
          <span className={eoUi.pillNeutral}>{cancelledShifts.length}</span>
        </span>
        <span className="inline-flex shrink-0 items-center gap-1 text-xs font-medium text-[#526D8F]">
          Xem lịch sử
          <ChevronDown className="size-4 transition-transform group-open:rotate-180" aria-hidden="true" />
        </span>
      </summary>
      <div className="overflow-x-auto border-t border-[#E2EEF7]">
        <table className="w-full min-w-[620px] text-left text-xs">
          <thead className={eoUi.tableHead}>
            <tr>
              <th className="px-4 py-2">Phòng thi</th>
              <th className="px-4 py-2">Ca thi</th>
              <th className="px-4 py-2">Ngày và giờ</th>
              <th className="px-4 py-2 text-right">Trạng thái</th>
              {showDetails && <th className="w-px whitespace-nowrap px-4 py-2 text-left">Thao tác</th>}
            </tr>
          </thead>
          <tbody className={eoUi.tableBody}>
            {cancelledShifts.map((shift) => (
              <tr key={shift.id} className={eoUi.tableRow}>
                <td className="px-4 py-2 font-semibold text-[#314C70]">
                  {formatRoomLabLabel(shift.roomLab)}
                </td>
                <td className="px-4 py-2 text-[#526D8F]">
                  {getShiftGroupName(shift) || shift.shiftName || shift.id}
                </td>
                <td className="px-4 py-2 tabular-nums text-[#526D8F]">
                  {formatEoTimeRange(shift.startTime, shift.endTime)}
                </td>
                <td className="px-4 py-2 text-right">
                  <span className={eoUi.pillDanger}>Đã hủy</span>
                </td>
                {showDetails && (
                  <td className="w-px whitespace-nowrap px-4 py-2 text-right">
                    <Link
                      to={`/examination-officer/monitor/${shift.id}`}
                      className={cn(eoUi.btnOutline, 'h-9 whitespace-nowrap px-3 text-xs')}
                    >
                      <ScanSearch className="size-4" aria-hidden="true" />
                      Xem chi tiết phòng thi
                    </Link>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  )
}

function RoomActions({ label, children }: { label: string; children: ReactNode }) {
  const [open, setOpen] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null)
  const panel = useRef<HTMLDivElement>(null)

  useLayoutEffect(() => {
    const button = trigger.current
    const menu = panel.current
    if (!open || !button || !menu) return
    const position = () => {
      const rect = button.getBoundingClientRect()
      const gap = 8
      const below = window.innerHeight - rect.bottom - gap
      const above = rect.top - gap
      const upwards = below < menu.scrollHeight + gap && above > below
      menu.style.maxHeight = Math.max(0, (upwards ? above : below) - gap) + 'px'
      menu.style.left = Math.max(gap, Math.min(rect.right, window.innerWidth - gap) - menu.offsetWidth) + 'px'
      menu.style.top = (upwards ? above - menu.offsetHeight : rect.bottom + gap) + 'px'
    }
    const dismissOutside = (event: Event) => {
      if (event.target instanceof Node && !menu.contains(event.target) && !button.contains(event.target)) setOpen(false)
    }
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      setOpen(false)
      button.focus({ preventScroll: true })
    }
    position()
    menu.focus({ preventScroll: true })
    window.addEventListener('resize', position)
    window.addEventListener('scroll', position, true)
    document.addEventListener('pointerdown', dismissOutside)
    document.addEventListener('focusin', dismissOutside)
    document.addEventListener('keydown', escape)
    return () => {
      window.removeEventListener('resize', position)
      window.removeEventListener('scroll', position, true)
      document.removeEventListener('pointerdown', dismissOutside)
      document.removeEventListener('focusin', dismissOutside)
      document.removeEventListener('keydown', escape)
    }
  }, [open])

  return (
    <>
      <button ref={trigger} type="button" aria-label={`Thao tác khác tại ${label}`} title="Thao tác khác"
        aria-expanded={open} className={cn(eoUi.btnOutline, 'size-9')}
        onClick={() => setOpen((current) => !current)}>
        <Ellipsis className="size-5" aria-hidden="true" />
      </button>
      {open && createPortal(
        <div ref={panel} tabIndex={-1} role="group" aria-label={`Thao tác tại ${label}`}
          className="fixed z-50 grid max-w-[calc(100vw-1rem)] gap-1 overflow-y-auto rounded-xl border border-blue-200 bg-white p-1.5 shadow-lg outline-none [&>button]:justify-start [&>button]:border-transparent [&>button]:shadow-none"
          onClick={(event) => {
            if (event.target instanceof Element && event.target.closest('button:enabled')) {
              trigger.current?.focus({ preventScroll: true })
              setOpen(false)
            }
          }}>
          {children}
        </div>, document.body,
      )}
    </>
  )
}

export function ExaminationOfficerExamDetailPage() {
  const { sessionId = '' } = useParams<{ sessionId: string }>()
  return <ExaminationOfficerExamDetailContent key={sessionId} sessionId={sessionId} />
}

function ExaminationOfficerExamDetailContent({ sessionId }: { sessionId: string }) {
  const navigate = useNavigate()
  const [searchParams, setSearchParams] = useSearchParams()
  const getExamListUrl = () => {
    const listSearchParams = new URLSearchParams(searchParams)
    listSearchParams.delete('step')
    const query = listSearchParams.toString()
    return `/examination-officer/exams${query ? `?${query}` : ''}`
  }
  const hasExplicitStepParamOnMountRef = useRef(searchParams.has('step'))
  const userChangedStepRef = useRef(false)
  const hasAutoSelectedStepRef = useRef(false)
  const activeStep: DetailStepId = parseDetailStepParam(searchParams.get('step'))
  const [clearedTicketCount, setClearedTicketCount] = useState(0)
  const setActiveStep = useCallback(
    (next: DetailStepId | ((prev: DetailStepId) => DetailStepId)) => {
      userChangedStepRef.current = true
      if (next === 4) setClearedTicketCount(0)
      setSearchParams(
        (prevParams) => {
          const current = parseDetailStepParam(prevParams.get('step'))
          const resolved = typeof next === 'function' ? next(current) : next
          const nextParams = new URLSearchParams(prevParams)
          if (resolved === 1) {
            nextParams.delete('step')
          } else {
            nextParams.set('step', String(resolved))
          }
          return nextParams
        },
        { replace: true },
      )
    },
    [setSearchParams],
  )
  const [session, setSession] = useState<OfficialExamSession | null>(null)
  const [shifts, setShifts] = useState<ExamShift[]>([])
  const [examSets, setExamSets] = useState<ExamSet[]>([])
  const [estimate, setEstimate] = useState<OfficialExamEnrollmentEstimate | null>(null)
  const [preparation, setPreparation] = useState<ExamPreparation | null>(null)
  const [showRequestPrepModal, setShowRequestPrepModal] = useState(false)
  const [proctors, setProctors] = useState<ShiftStaffCandidate[]>([])
  const [examiners, setExaminers] = useState<ShiftStaffCandidate[]>([])
  const [busySchedules, setBusySchedules] = useState<BusyScheduleShift[]>([])
  const [semesterBounds, setSemesterBounds] = useState<SemesterSetupBounds | undefined>()
  const [semesterSetupResult, setSemesterSetupResult] = useState<{
    semesterId: string
    status: SemesterSetupStatus
  } | null>(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)

  const [showBatchShiftModal, setShowBatchShiftModal] = useState(false)
  const [reorganizeTarget, setReorganizeTarget] = useState<{
    operation: ReorganizeShiftOperation
    sourceShiftIds: string[]
  } | null>(null)
  const [roomTargetGroupKey, setRoomTargetGroupKey] = useState<string | null>(null)
  const [selectedGroupKey, setSelectedGroupKey] = useState<string | null>(null)
  const movedRoomRef = useRef<string | undefined>(undefined)
  const previousGroupActiveStatesRef = useRef(new Map<string, boolean>())
  const [unresolvedDlqTasks, setUnresolvedDlqTasks] = useState<DeadLetterQueueTask[]>([])
  const dlqEpochRef = useRef(0)
  const [showAutoAllocateModal, setShowAutoAllocateModal] = useState(false)
  const [roomInfoId, setRoomInfoId] = useState<string | null>(null)
  const [roomStudentsShiftId, setRoomStudentsShiftId] = useState<string | null>(null)
  const [reassignStaffTarget, setReassignStaffTarget] = useState<ReassignShiftStaffTarget | null>(
    null,
  )

  const [editingShift, setEditingShift] = useState<ExamShift | null>(null)
  const [editMaxSeats, setEditMaxSeats] = useState(String(DEFAULT_SHIFT_CAPACITY))
  const [editEvictOverflow, setEditEvictOverflow] = useState(false)
  const [editRoomLab, setEditRoomLab] = useState('')
  const [editStartTime, setEditStartTime] = useState('')
  const [editEndTime, setEditEndTime] = useState('')
  const [editProctorUserId, setEditProctorUserId] = useState('')
  const [editExaminerUserId, setEditExaminerUserId] = useState('')
  const [editCheckInPhotoPolicy, setEditCheckInPhotoPolicy] = useState<
    NonNullable<ExamShift['checkInPhotoPolicy']>
  >('REQUIRED_WITH_PROCTOR_FALLBACK')
  const [editAllowMultipleDisplays, setEditAllowMultipleDisplays] = useState(false)
  const [editEnforceUniqueDevice, setEditEnforceUniqueDevice] = useState(true)
  const [editEnableKeyboardLockdown, setEditEnableKeyboardLockdown] = useState(true)
  const [editEnableFocusMonitoring, setEditEnableFocusMonitoring] = useState(true)
  const [editBusy, setEditBusy] = useState(false)
  const [editError, setEditError] = useState('')
  const [editHasPapers, setEditHasPapers] = useState(false)
  const editErrorRef = useRef<HTMLDivElement>(null)
  const editPapersCheckEpochRef = useRef(0)

  useEffect(() => {
    if (!editError) return
    editErrorRef.current?.scrollIntoView?.({ block: 'nearest' })
    editErrorRef.current?.focus?.({ preventScroll: true })
  }, [editError])

  const [confirmPublishShift, setConfirmPublishShift] = useState<ExamShift | null>(null)
  const [publishBusy, setPublishBusy] = useState(false)
  const [unpublishShiftTarget, setUnpublishShiftTarget] = useState<ExamShift | null>(null)
  const [unpublishBusy, setUnpublishBusy] = useState(false)
  const [confirmDeleteShift, setConfirmDeleteShift] = useState<ExamShift | null>(null)
  const [deleteBusy, setDeleteBusy] = useState(false)
  const [cancelRoomTarget, setCancelRoomTarget] = useState<ExamShift | null>(null)
  const [cancelRoomMode, setCancelRoomMode] = useState<'standard' | 'system-fault'>('standard')
  const [cancelRoomReason, setCancelRoomReason] = useState('')
  const [cancelRoomError, setCancelRoomError] = useState('')
  const [editingSessionOpen, setEditingSessionOpen] = useState(false)
  const [editSessionTitle, setEditSessionTitle] = useState('')
  const [editSessionDate, setEditSessionDate] = useState('')
  const [editSessionBusy, setEditSessionBusy] = useState(false)
  const [editSessionError, setEditSessionError] = useState('')
  const [confirmDeleteSession, setConfirmDeleteSession] = useState(false)
  const [deleteSessionBusy, setDeleteSessionBusy] = useState(false)
  const [distributingShiftId, setDistributingShiftId] = useState<string | null>(null)
  const [shiftPaperStatusById, setShiftPaperStatusById] = useState<
    Record<string, { assignedPapers: number; totalSeats: number }>
  >({})
  const paperStatusEpochRef = useRef(0)
  const [shiftCloseBlockById, setShiftCloseBlockById] = useState<Record<string, string>>({})
  const [shiftPendingSyncById, setShiftPendingSyncById] = useState<
    Record<string, { ticketCount: number; pendingAnswersCount: number }>
  >({})
  const closeBlockEpochRef = useRef(0)
  const [statusShift, setStatusShift] = useState<ExamShift | null>(null)
  const [nextShiftStatus, setNextShiftStatus] = useState<OfficialShiftStatusValue>('in_progress')
  const [statusCancelReason, setStatusCancelReason] = useState('')
  const [statusModalError, setStatusModalError] = useState('')
  const [quickStatusTarget, setQuickStatusTarget] = useState<{
    shift: ExamShift
    nextStatus: 'in_progress' | 'completed'
  } | null>(null)
  const [statusBusy, setStatusBusy] = useState(false)
  const [preparationLoadError, setPreparationLoadError] = useState('')
  const [rosterRefreshKey, setRosterRefreshKey] = useState(0)
  const [referenceNowMs, setReferenceNowMs] = useState(() => new Date().getTime())

  useEffect(() => {
    const timer = window.setInterval(() => {
      setReferenceNowMs(new Date().getTime())
    }, 30_000)
    return () => window.clearInterval(timer)
  }, [])

  const loadEpochRef = useRef(0)
  const stepTablistRef = useRef<HTMLElement | null>(null)
  const editSubmitPendingRef = useRef(false)
  const publishPendingRef = useRef(false)
  const distributePendingRef = useRef(false)
  const statusPendingRef = useRef(false)
  const deletePendingRef = useRef(false)
  const sessionMutationPendingRef = useRef(false)

  const load = useCallback(async (): Promise<ExamShift[] | null> => {
    const epoch = ++loadEpochRef.current
    setLoading(true)
    setError('')
    setPreparationLoadError('')
    try {
      const estimatePromise =
        typeof officialExamService.getEnrollmentEstimate === 'function'
          ? Promise.resolve(officialExamService.getEnrollmentEstimate(sessionId)).catch(() => null)
          : Promise.resolve(null)
      const preparationPromise: Promise<{ ok: boolean; items: ExamPreparation[]; message: string }> =
        typeof examPreparationService.list === 'function'
          ? Promise.resolve(examPreparationService.list(sessionId))
              .then((items) => ({ ok: true, items, message: '' }))
              .catch((prepErr) => ({
                ok: false,
                items: [] as ExamPreparation[],
                message: userMessage(
                  prepErr,
                  'Không tải được trạng thái yêu cầu chuẩn bị đề. Vui lòng thử làm mới.',
                ),
              }))
          : Promise.resolve({ ok: true, items: [] as ExamPreparation[], message: '' })

      const [sessions, shiftResult, estimateResult, prepOutcome] = await Promise.all([
        officialExamService.getSessions(),
        officialExamService.getShifts({ sessionId }),
        estimatePromise,
        preparationPromise,
      ])
      if (epoch !== loadEpochRef.current) return null
      const currentSession = sessions.find((item) => item.id === sessionId) ?? null
      setSession(currentSession)
      if (!currentSession?.semesterId) setSemesterBounds(undefined)
      setShifts(shiftResult)
      if (movedRoomRef.current) {
        const movedRoom = shiftResult.find(room => room.id === movedRoomRef.current)
        movedRoomRef.current = undefined
        if (movedRoom) {
          setSelectedGroupKey(
            getShiftGroupKey(
              movedRoom.originalStartTime ?? movedRoom.startTime,
              movedRoom.originalEndTime ?? movedRoom.endTime,
            ),
          )
        }
      }
      setEstimate(estimateResult)
      if (prepOutcome.ok) {
        setPreparation(prepOutcome.items.find((item) => item.sessionId === sessionId) ?? null)
      } else {
        setPreparation(null)
        setPreparationLoadError(prepOutcome.message)
      }
      const setsResult = currentSession
        ? await officialExamService.getExamSets({
            courseId: currentSession.courseId,
            sessionId,
            status: 'HANDED_OVER',
          })
        : []
      if (epoch !== loadEpochRef.current) return null
      setExamSets(setsResult)
      if (currentSession?.courseId) {
        const pools = await resolveShiftStaffPools(
          currentSession.courseId,
          currentSession.semesterId ?? '',
          shiftResult,
        )
        if (epoch !== loadEpochRef.current) return null
        setProctors(pools.proctors)
        setExaminers(pools.examiners)
      }
      return shiftResult
    } catch (loadError) {
      if (epoch !== loadEpochRef.current) return null
      setError(userMessage(loadError, 'Không tải được chi tiết đợt thi.'))
      return null
    } finally {
      if (epoch === loadEpochRef.current) {
        setLoading(false)
      }
    }
  }, [sessionId])

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void load()
    }, 0)
    return () => {
      window.clearTimeout(timer)
      loadEpochRef.current += 1
    }
  }, [load])

  useEffect(() => {
    if (!session) return
    const controller = new AbortController()
    if (typeof officialExamService.getBusySchedules === 'function') {
      void Promise.resolve(
        officialExamService.getBusySchedules(
          {
            semesterId: session.semesterId ?? undefined,
            excludeSessionId: sessionId,
          },
          controller.signal,
        ),
      )
        .then((items) => {
          if (controller.signal.aborted) return
          setBusySchedules(Array.isArray(items) ? items : [])
        })
        .catch(() => {
          if (!controller.signal.aborted) setBusySchedules([])
        })
    }
    const semesterId = session.semesterId
    if (semesterId && typeof classService.listSemesters === 'function') {
      void Promise.resolve(classService.listSemesters())
        .then((semesters) => {
          if (controller.signal.aborted || !Array.isArray(semesters)) return
          const matchedSem = semesters.find((item) => item.id === session.semesterId)
          setSemesterSetupResult({
            semesterId: session.semesterId!,
            status: matchedSem
              ? isSemesterOpenForSetup(matchedSem)
                ? 'open'
                : 'closed'
              : 'unavailable',
          })
          setSemesterBounds(
            matchedSem
              ? {
                  startDate: matchedSem.startDate,
                  endDate: matchedSem.endDate,
                  name: matchedSem.name,
                  code: matchedSem.code,
                }
              : undefined,
          )
        })
        .catch(() => {
          if (!controller.signal.aborted) {
            setSemesterBounds(undefined)
            setSemesterSetupResult({ semesterId: session.semesterId!, status: 'unavailable' })
          }
        })
    }
    return () => {
      controller.abort()
    }
  }, [session, sessionId])

  const normalizedSessionStatus = (session?.status ?? '').trim().toLowerCase()
  const isSessionConcludedOrCancelled =
    normalizedSessionStatus === 'concluded' || normalizedSessionStatus === 'cancelled'
  const semesterSetupState = !session?.semesterId
    ? 'open'
    : semesterSetupResult?.semesterId === session.semesterId
      ? semesterSetupResult.status
      : 'checking'
  const isSemesterClosedForSetup = Boolean(session?.semesterId) && semesterSetupState !== 'open'
  const isSetupReadOnly = isSessionConcludedOrCancelled || isSemesterClosedForSetup
  const setupReadOnlyMessage = isSessionConcludedOrCancelled
    ? `Đợt thi đã ${normalizedSessionStatus === 'cancelled' ? 'bị hủy' : 'kết thúc'}. Bước 1–4 chỉ xem; các thao tác hậu kiểm và công bố ở Bước 5 vẫn khả dụng.`
    : semesterSetupState === 'closed'
      ? 'Học kỳ đã đóng. Bước 1–4 chỉ xem; các thao tác hậu kiểm và công bố ở Bước 5 vẫn khả dụng.'
      : semesterSetupState === 'checking'
        ? 'Đang xác minh trạng thái học kỳ. Các thao tác thiết lập ở Bước 1–4 đang tạm khóa.'
        : 'Không xác minh được học kỳ của đợt thi. Hãy làm mới trang trước khi tiếp tục thiết lập.'

  const canMutateActiveSetup = !isSetupReadOnly || activeStep > 4

  useEffect(() => {
    if (activeStep !== 4 || typeof proctorService.getShiftAttendance !== 'function') {
      return
    }
    const targetShifts = shifts.filter((item) => {
      const status = (item.status ?? '').trim().toLowerCase()
      return status === 'scheduled' && !item.isExamPublished && (item.assignedTicketsCount ?? 0) > 0
    })
    if (targetShifts.length === 0) {
      return
    }
    const epoch = ++paperStatusEpochRef.current
    void Promise.allSettled(
      targetShifts.map(async (item) => {
        const attendance = await proctorService.getShiftAttendance(item.id)
        if (!attendance || !Array.isArray(attendance.seats)) return null
        const totalSeats = attendance.seats.length
        const assignedPapers = attendance.seats.filter((seat) =>
          Boolean(seat.examSetId || seat.setCode),
        ).length
        return { shiftId: item.id, assignedPapers, totalSeats }
      }),
    ).then((results) => {
      if (epoch !== paperStatusEpochRef.current) return
      const nextMap: Record<string, { assignedPapers: number; totalSeats: number }> = {}
      for (const result of results) {
        if (result.status === 'fulfilled' && result.value) {
          nextMap[result.value.shiftId] = {
            assignedPapers: result.value.assignedPapers,
            totalSeats: result.value.totalSeats,
          }
        }
      }
      setShiftPaperStatusById(nextMap)
    })
  }, [activeStep, shifts])

  useEffect(() => {
    if ((activeStep !== 2 && activeStep !== 5 && !statusShift) || typeof readRecovery !== 'function') {
      return
    }
    const targetRecoveryShifts = shifts.filter((item) => {
      const normalized = (item.status ?? '').trim().toLowerCase()
      return normalized === 'in_progress' || normalized === 'completed'
    })
    const controller = new AbortController()
    const epoch = ++closeBlockEpochRef.current
    void Promise.allSettled(
      targetRecoveryShifts.map(async (item) => {
        const rows = await readRecovery(item.id, controller.signal)
        if (!Array.isArray(rows)) return null
        const normalized = (item.status ?? '').trim().toLowerCase()
        return {
          shiftId: item.id,
          reason:
            normalized === 'in_progress'
              ? getShiftCloseBlockReason(rows, item.extendedEndTime ?? item.endTime)
              : '',
          pendingSync: countPendingKioskSyncTickets(rows),
        }
      }),
    ).then((results) => {
      if (epoch !== closeBlockEpochRef.current || controller.signal.aborted) return
      const nextMap: Record<string, string> = {}
      const nextSyncMap: Record<string, { ticketCount: number; pendingAnswersCount: number }> = {}
      for (const result of results) {
        if (result.status === 'fulfilled' && result.value) {
          if (result.value.reason) {
            nextMap[result.value.shiftId] = result.value.reason
          }
          nextSyncMap[result.value.shiftId] = result.value.pendingSync
        }
      }
      setShiftCloseBlockById(nextMap)
      setShiftPendingSyncById(nextSyncMap)
    })
    return () => {
      controller.abort()
    }
  }, [activeStep, shifts, statusShift])

  const executeCancelRoomWithReason = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!cancelRoomTarget || statusPendingRef.current || statusBusy) return
    const trimmedReason = cancelRoomReason.trim()
    const isSystemFaultCancellation = cancelRoomMode === 'system-fault'
    if (!trimmedReason) {
      setCancelRoomError('Vui lòng nhập lý do hủy phòng để lưu vết kiểm toán.')
      return
    }
    if (isSystemFaultCancellation && trimmedReason.length < 15) {
      setCancelRoomError('Biên bản sự cố phải có ít nhất 15 ký tự.')
      return
    }
    const targetShift = cancelRoomTarget
    statusPendingRef.current = true
    setStatusBusy(true)
    setCancelRoomError('')
    try {
      if (isSystemFaultCancellation) {
        await officialExamService.cancelShiftForSystemFault(targetShift.id, trimmedReason)
      } else {
        await officialExamService.updateShiftStatus(targetShift.id, 'cancelled', trimmedReason)
      }
      setCancelRoomTarget(null)
      setCancelRoomReason('')
      toast.success(
        isSystemFaultCancellation
          ? `Đã hủy phòng ${formatRoomLabLabel(targetShift.roomLab)} do sự cố hệ thống. Thí sinh đã được trả về danh sách chờ; bộ đề đã lộ bị khóa.`
          : `Đã hủy phòng thi ${formatRoomLabLabel(targetShift.roomLab)} thuộc ${targetShift.shiftName || targetShift.id} và lưu vết kiểm toán.`,
      )
      setRosterRefreshKey((current) => current + 1)
      await load()
    } catch (cancelError) {
      setCancelRoomError(userMessage(cancelError, 'Không thể hủy phòng thi.'))
    } finally {
      statusPendingRef.current = false
      setStatusBusy(false)
    }
  }

  const executePublishShift = async () => {
    if (!confirmPublishShift || publishPendingRef.current || publishBusy) return
    const shiftId = confirmPublishShift.id
    publishPendingRef.current = true
    setPublishBusy(true)
    setError('')
    try {
      const result = await officialExamService.publishShift(shiftId)
      setConfirmPublishShift(null)
      toast.success(result.message || 'Đã mở đề cho ca thi.')
      await load()
    } catch (publishError) {
      const message = isShiftDurationShorterError(publishError)
        ? 'Thời lượng ca thi đang ngắn hơn thời lượng tối thiểu của Khung đề thi thật. Vui lòng quay lại Bước 2 · Tạo Ca để tăng khung giờ ca thi trước khi mở đề.'
        : userMessage(publishError, 'Không thể mở đề cho ca thi.')
      setError(message)
      setConfirmPublishShift(null)
    } finally {
      publishPendingRef.current = false
      setPublishBusy(false)
    }
  }

  const executeUnpublishShift = async () => {
    if (
      !unpublishShiftTarget ||
      unpublishBusy ||
      isSetupReadOnly ||
      typeof officialExamService.unpublishShift !== 'function'
    ) {
      return
    }
    const targetShift = unpublishShiftTarget
    setUnpublishBusy(true)
    setError('')
    try {
      const result = await officialExamService.unpublishShift(targetShift.id)
      if (!result.success || result.isExamPublished) {
        throw new Error(result.message || 'Không thể thu hồi trạng thái mở đề.')
      }
      setUnpublishShiftTarget(null)
      toast.success(result.message || `Đã thu hồi mở đề cho ${formatRoomLabLabel(targetShift.roomLab)}.`)
      await load()
    } catch (unpublishError) {
      setError(userMessage(unpublishError, 'Không thể thu hồi trạng thái mở đề.'))
      setUnpublishShiftTarget(null)
    } finally {
      setUnpublishBusy(false)
    }
  }

  const executeDistributeTickets = async (shift: ExamShift) => {
    if (
      distributePendingRef.current ||
      distributingShiftId ||
      typeof officialExamService.distributeShiftTickets !== 'function'
    ) {
      return
    }
    distributePendingRef.current = true
    setDistributingShiftId(shift.id)
    setError('')
    try {
      const result = await officialExamService.distributeShiftTickets(shift.id)
      toast.success(
        result.message || `Đã phát đề cho ${result.totalDistributed} thí sinh.`,
      )
      await load()
    } catch (distributeError) {
      const message = userMessage(distributeError, 'Không thể phát bộ đề cho ca thi.')
      setError(message)
    } finally {
      distributePendingRef.current = false
      setDistributingShiftId(null)
    }
  }

  const executeUpdateShiftStatus = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (
      !statusShift ||
      statusPendingRef.current ||
      statusBusy ||
      typeof officialExamService.updateShiftStatus !== 'function'
    ) {
      return
    }
    const allowedOptions = getAllowedNextShiftStatuses(statusShift, referenceNowMs)
    if (!allowedOptions.some((option) => option.value === nextShiftStatus)) {
      setStatusModalError(
        'Trạng thái chuyển đổi không hợp lệ theo quy trình ca thi. Vui lòng chọn trạng thái hợp lệ.',
      )
      return
    }
    const trimmedCancelReason = statusCancelReason.trim()
    if (nextShiftStatus === 'cancelled' && !trimmedCancelReason) {
      setStatusModalError('Vui lòng nhập lý do hủy phòng để lưu vết kiểm toán.')
      return
    }
    statusPendingRef.current = true
    setStatusBusy(true)
    setStatusModalError('')
    setError('')
    try {
      const updated = await officialExamService.updateShiftStatus(
        statusShift.id,
        nextShiftStatus,
        nextShiftStatus === 'cancelled' ? trimmedCancelReason : undefined,
      )
      setStatusShift(null)
      setStatusCancelReason('')
      setStatusModalError('')
      toast.success(`Đã chuyển trạng thái ca thi sang "${getShiftStatusMeta(updated.status).label}".`)
      setRosterRefreshKey((current) => current + 1)
      await load()
    } catch (statusError) {
      const message = isShiftDurationShorterError(statusError)
        ? 'Thời lượng ca thi đang ngắn hơn thời lượng tối thiểu của Khung đề thi thật. Vui lòng quay lại Bước 2 · Tạo Ca để tăng khung giờ ca thi trước khi bắt đầu ca.'
        : userMessage(statusError, 'Không thể cập nhật trạng thái ca thi.')
      setStatusModalError(message)
    } finally {
      statusPendingRef.current = false
      setStatusBusy(false)
    }
  }

  const executeQuickShiftStatus = async () => {
    if (
      !quickStatusTarget ||
      statusPendingRef.current ||
      statusBusy ||
      typeof officialExamService.updateShiftStatus !== 'function'
    ) {
      return
    }
    const { shift, nextStatus } = quickStatusTarget
    statusPendingRef.current = true
    setStatusBusy(true)
    setError('')
    try {
      const updated = await officialExamService.updateShiftStatus(shift.id, nextStatus)
      setQuickStatusTarget(null)
      toast.success(
        nextStatus === 'in_progress'
          ? `Đã bắt đầu ca thi "${shift.shiftName || shift.id}".`
          : `Đã chuyển trạng thái ca thi sang "${getShiftStatusMeta(updated.status).label}".`,
      )
      setRosterRefreshKey((current) => current + 1)
      await load()
    } catch (statusError) {
      const message = isShiftDurationShorterError(statusError)
        ? 'Thời lượng ca thi đang ngắn hơn thời lượng tối thiểu của Khung đề thi thật. Vui lòng quay lại Bước 2 · Tạo Ca để tăng khung giờ ca thi trước khi bắt đầu ca.'
        : userMessage(statusError, 'Không thể cập nhật trạng thái ca thi.')
      setError(message)
      setQuickStatusTarget(null)
    } finally {
      statusPendingRef.current = false
      setStatusBusy(false)
    }
  }

  const executeDeleteShift = async () => {
    if (
      !confirmDeleteShift ||
      deletePendingRef.current ||
      deleteBusy ||
      typeof officialExamService.deleteShift !== 'function'
    ) {
      return
    }
    const targetShift = confirmDeleteShift
    const assignedCount = targetShift.assignedTicketsCount ?? 0
    deletePendingRef.current = true
    setDeleteBusy(true)
    setError('')
    try {
      if (assignedCount > 0) {
        await officialExamService.deleteShift(targetShift.id, {
          revokeUnusedTickets: true,
        })
      } else {
        await officialExamService.deleteShift(targetShift.id)
      }
      setConfirmDeleteShift(null)
      toast.success(
        assignedCount > 0
          ? `Đã xóa phòng thi và thu hồi ${assignedCount} ghế chưa sử dụng về danh sách chờ.`
          : 'Đã xóa phòng thi thành công.',
      )
      setRosterRefreshKey((current) => current + 1)
      await load()
    } catch (deleteError) {
      const message = userMessage(deleteError, 'Không thể xóa phòng thi. Vui lòng thử lại sau.')
      setError(message)
      setConfirmDeleteShift(null)
    } finally {
      deletePendingRef.current = false
      setDeleteBusy(false)
    }
  }

  const openEditSessionDialog = () => {
    if (!session) return
    setEditSessionTitle(session.title || '')
    setEditSessionDate((session.examDate || '').slice(0, 10))
    setEditSessionError('')
    setEditingSessionOpen(true)
  }

  const submitEditSession = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (
      !session ||
      editSessionBusy ||
      sessionMutationPendingRef.current ||
      typeof officialExamService.updateSession !== 'function'
    ) {
      return
    }
    const trimmedTitle = editSessionTitle.trim()
    if (!trimmedTitle) {
      setEditSessionError('Vui lòng nhập tên đợt thi.')
      return
    }
    if (trimmedTitle.length > 255) {
      setEditSessionError('Tên đợt thi không được dài quá 255 ký tự.')
      return
    }
    if (!editSessionDate.trim()) {
      setEditSessionError('Vui lòng chọn ngày thi.')
      return
    }
    sessionMutationPendingRef.current = true
    setEditSessionBusy(true)
    setEditSessionError('')
    try {
      await officialExamService.updateSession(session.id, {
        title: trimmedTitle,
        examDate: editSessionDate.trim(),
        examStructureId: session.examStructureId ?? null,
      })
      setEditingSessionOpen(false)
      toast.success('Đã cập nhật thông tin đợt thi.')
      await load()
    } catch (updateError) {
      setEditSessionError(userMessage(updateError, 'Không cập nhật được thông tin đợt thi.'))
    } finally {
      sessionMutationPendingRef.current = false
      setEditSessionBusy(false)
    }
  }

  const executeDeleteSession = async () => {
    if (
      !session ||
      deleteSessionBusy ||
      sessionMutationPendingRef.current ||
      typeof officialExamService.deleteSession !== 'function'
    ) {
      return
    }
    sessionMutationPendingRef.current = true
    setDeleteSessionBusy(true)
    setError('')
    try {
      const currentImportedCandidates =
        estimate?.importedCandidateCount ?? session.candidateCount ?? 0
      const shouldClearUnallocated = currentImportedCandidates > 0
      if (shouldClearUnallocated) {
        await officialExamService.deleteSession(session.id, {
          clearUnallocatedCandidates: true,
        })
      } else {
        await officialExamService.deleteSession(session.id)
      }
      setConfirmDeleteSession(false)
      toast.success(
        shouldClearUnallocated
          ? `Đã xóa đợt thi và dọn ${currentImportedCandidates} thí sinh chưa xếp phòng.`
          : 'Đã xóa đợt thi.',
      )
      navigate(getExamListUrl())
    } catch (deleteError) {
      setError(userMessage(deleteError, 'Không thể xóa đợt thi.'))
      setConfirmDeleteSession(false)
    } finally {
      sessionMutationPendingRef.current = false
      setDeleteSessionBusy(false)
    }
  }

  const openEditShift = (shift: ExamShift) => {
    const epoch = ++editPapersCheckEpochRef.current
    setEditingShift(shift)
    setEditEvictOverflow(false)
    setEditRoomLab(shift.roomLab || '')
    setEditStartTime(toDateTimeLocalValue(shift.startTime))
    setEditEndTime(toDateTimeLocalValue(shift.endTime))
    setEditProctorUserId(shift.proctorUserId ?? '')
    setEditExaminerUserId(shift.examinerUserId ?? '')
    setEditCheckInPhotoPolicy(shift.checkInPhotoPolicy ?? 'REQUIRED_WITH_PROCTOR_FALLBACK')
    setEditAllowMultipleDisplays(shift.allowMultipleDisplays ?? false)
    setEditEnforceUniqueDevice(shift.enforceUniqueDevice ?? true)
    setEditEnableKeyboardLockdown(shift.enableKeyboardLockdown ?? true)
    setEditEnableFocusMonitoring(shift.enableFocusMonitoring ?? true)
    setEditMaxSeats(String(shift.maxSeats ?? DEFAULT_SHIFT_CAPACITY))
    setEditError('')
    setEditHasPapers(false)
    if (
      (shift.assignedTicketsCount ?? 0) > 0 &&
      typeof proctorService.getShiftAttendance === 'function'
    ) {
      void Promise.resolve(proctorService.getShiftAttendance(shift.id))
        .then((attendance) => {
          if (epoch !== editPapersCheckEpochRef.current) return
          const hasAnyPaper = (attendance?.seats ?? []).some((seat) =>
            Boolean(seat.examSetId || seat.setCode),
          )
          setEditHasPapers(hasAnyPaper)
        })
        .catch(() => {
          // Giữ false nếu không tải được trạng thái vé; BE vẫn kiểm soát nguyên tử khi lưu.
        })
    }
  }

  const editProctorOptions = useMemo(() => {
    if (
      editingShift?.proctorUserId &&
      !proctors.some((candidate) => candidate.userId === editingShift.proctorUserId)
    ) {
      return [
        {
          userId: editingShift.proctorUserId,
          fullName: editingShift.proctorName || 'Giám thị hiện tại',
          detail: 'Giám thị hiện tại',
        },
        ...proctors,
      ]
    }
    return proctors
  }, [editingShift, proctors])

  const editExaminerOptions = useMemo(() => {
    if (
      editingShift?.examinerUserId &&
      !examiners.some((candidate) => candidate.userId === editingShift.examinerUserId)
    ) {
      return [
        {
          userId: editingShift.examinerUserId,
          fullName: editingShift.examinerName || 'Giám khảo hiện tại',
          detail: 'Giám khảo hiện tại',
        },
        ...examiners,
      ]
    }
    return examiners
  }, [editingShift, examiners])

  const existingRoomNames = useMemo(
    () =>
      shifts
        .map((item) => item.roomLab)
        .filter((room): room is string => Boolean(room && room.trim())),
    [shifts],
  )

  const mergedBusyShiftSources = useMemo(
    () => mergeBusyScheduleSources(shifts, busySchedules),
    [busySchedules, shifts],
  )

  const editBusySchedule = useMemo(
    () =>
      editingShift
        ? collectBusyScheduleForWindow(
            mergedBusyShiftSources,
            editStartTime,
            editEndTime,
            editingShift.id,
          )
        : null,
    [editEndTime, editStartTime, editingShift, mergedBusyShiftSources],
  )

  const submitEditShift = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!editingShift || editBusy || editSubmitPendingRef.current) return
    const trimmedRoomLab = editRoomLab.trim()
    if (!trimmedRoomLab) {
      const message = 'Vui lòng nhập tên phòng thi.'
      setEditError(message)
      return
    }
    const capacityCheck = validateShiftCapacityInput(editMaxSeats, {
      defaultWhenEmpty: editingShift.maxSeats ?? DEFAULT_SHIFT_CAPACITY,
    })
    if (capacityCheck.error || capacityCheck.value === null) {
      setEditError(capacityCheck.error)
      return
    }
    const proctorId = editProctorUserId.trim()
    if (!proctorId) {
      const message = 'Vui lòng chọn Giám thị cho ca thi trước khi lưu.'
      setEditError(message)
      return
    }
    const examinerId = editExaminerUserId.trim()
    if (!examinerId) {
      const message = 'Vui lòng chọn Giám khảo cho ca thi trước khi lưu.'
      setEditError(message)
      return
    }
    if (proctorId === examinerId) {
      const message = 'Giám thị và Giám khảo trong cùng một phòng thi phải là hai người khác nhau.'
      setEditError(message)
      return
    }
    if (!editStartTime.trim() || !editEndTime.trim()) {
      const message = 'Vui lòng nhập đầy đủ thời gian bắt đầu và kết thúc ca thi.'
      setEditError(message)
      return
    }
    const originalStartLocal = toDateTimeLocalValue(editingShift.startTime)
    const originalEndLocal = toDateTimeLocalValue(editingShift.endTime)
    const startDate =
      editStartTime === originalStartLocal ? new Date(editingShift.startTime) : new Date(editStartTime)
    const endDate =
      editEndTime === originalEndLocal ? new Date(editingShift.endTime) : new Date(editEndTime)
    if (Number.isNaN(startDate.getTime()) || Number.isNaN(endDate.getTime()) || endDate <= startDate) {
      const message = 'Thời gian kết thúc phải lớn hơn thời gian bắt đầu ca thi.'
      setEditError(message)
      return
    }
    const blueprintDurationError = getBlueprintDurationError(
      startDate.toISOString(),
      endDate.toISOString(),
      requiredBlueprintDurationMinutes,
    )
    if (blueprintDurationError) {
      setEditError(blueprintDurationError)
      return
    }
    const nowMs = getCurrentTimeMilliseconds()
    if (endDate.getTime() <= nowMs) {
      setEditError('Giờ kết thúc ca thi phải ở trong tương lai.')
      return
    }
    const startChanged = editStartTime !== originalStartLocal
    const endChanged = editEndTime !== originalEndLocal
    const scheduleChanged = startChanged || endChanged
    if (!startChanged && startDate.getTime() <= nowMs) {
      setEditError('Phòng đã qua giờ bắt đầu dự kiến. Hãy dời sang một khung giờ mới trong tương lai rồi lưu.')
      return
    }
    if (startChanged && startDate.getTime() <= nowMs) {
      setEditError('Giờ bắt đầu mới phải ở trong tương lai. Hãy chọn khung giờ sau thời điểm hiện tại.')
      return
    }
    if (editHasPapers && scheduleChanged) {
      const originalEndMs = new Date(editingShift.endTime).getTime()
      if (startChanged || endDate.getTime() < originalEndMs) {
        setEditError(
          'Phòng đã cấp đề: chỉ có thể giữ nguyên giờ bắt đầu và gia hạn giờ kết thúc về sau.',
        )
        return
      }
    }
    if (scheduleChanged) {
      const shiftDurationMinutes = Math.floor((endDate.getTime() - startDate.getTime()) / 60_000)
      if (shiftDurationMinutes < 45) {
        setEditError(`Độ dài ca thi (${shiftDurationMinutes} phút) phải tối thiểu 45 phút.`)
        return
      }
    }
    const semCheck = isShiftWindowInsideSemester(editStartTime, editEndTime, semesterBounds)
    if (!semCheck.valid) {
      setEditError(
        semCheck.reason === 'end'
          ? 'Ngày kết thúc phòng thi phải nằm trong thời gian của học kỳ đã chọn.'
          : 'Ngày bắt đầu phòng thi phải nằm trong thời gian của học kỳ đã chọn.',
      )
      return
    }
    const roomChanged =
      normalizeRoomKey(trimmedRoomLab) !== normalizeRoomKey(editingShift.roomLab)
    const proctorChanged = proctorId !== (editingShift.proctorUserId ?? '')
    if (editBusySchedule) {
      if (scheduleChanged || roomChanged) {
        const busyRoomLabel = editBusySchedule.busyRoomLabels.get(normalizeRoomKey(trimmedRoomLab))
        if (busyRoomLabel) {
          setEditError(
            `Phòng "${trimmedRoomLab}" đang trùng hoặc chưa đủ 15 phút chuyển ca với ${busyRoomLabel}.`,
          )
          return
        }
      }
      if (scheduleChanged || proctorChanged) {
        const busyProctorLabel = editBusySchedule.busyProctorLabels.get(proctorId)
        if (busyProctorLabel) {
          setEditError(
            `Giám thị đang bận hoặc chưa đủ 15 phút chuyển ca (${busyProctorLabel}).`,
          )
          return
        }
      }
    }
    const currentAssignedCount = editingShift.assignedTicketsCount ?? 0
    const overflowCount = Math.max(0, currentAssignedCount - capacityCheck.value)
    if (overflowCount > 0 && !editEvictOverflow) {
      setEditError(
        `Phòng đang có ${currentAssignedCount} thí sinh, lớn hơn sức chứa mới (${capacityCheck.value}). Hãy tích chọn trả ${overflowCount} sinh viên dư về danh sách chờ hoặc tăng sức chứa.`,
      )
      return
    }
    editSubmitPendingRef.current = true
    setEditBusy(true)
    setEditError('')
    try {
      await officialExamService.updateShift(editingShift.id, {
        shiftName: getShiftGroupName(editingShift),
        ...(overflowCount > 0 && editEvictOverflow ? { evictOverflowToWaitingList: true } : {}),
        roomLab: trimmedRoomLab,
        startTime: editStartTime === originalStartLocal ? editingShift.startTime : startDate.toISOString(),
        endTime: editEndTime === originalEndLocal ? editingShift.endTime : endDate.toISOString(),
        proctorUserId: proctorId,
        examinerUserId: examinerId,
        maxSeats: capacityCheck.value,
        checkInPhotoPolicy: editCheckInPhotoPolicy,
        allowMultipleDisplays: editAllowMultipleDisplays,
        enforceUniqueDevice: editEnforceUniqueDevice,
        enableKeyboardLockdown: editEnableKeyboardLockdown,
        enableFocusMonitoring: editEnableFocusMonitoring,
      })
      if (scheduleChanged) {
        setSelectedGroupKey(getShiftGroupKey(startDate.toISOString(), endDate.toISOString()))
      }
      toast.success('Đã cập nhật phòng thi thành công.')
      setEditingShift(null)
      const refreshedShifts = await load()
      if (scheduleChanged) {
        const refreshedEditingShift = refreshedShifts?.find(
          (shift) => shift.id === editingShift.id,
        )
        if (refreshedEditingShift) {
          setSelectedGroupKey(
            getShiftGroupKey(
              refreshedEditingShift.originalStartTime ?? refreshedEditingShift.startTime,
              refreshedEditingShift.originalEndTime ?? refreshedEditingShift.endTime,
            ),
          )
        }
      }
    } catch (updateError) {
      const message = userMessage(updateError, 'Không cập nhật được ca thi.')
      setEditError(message)
    } finally {
      editSubmitPendingRef.current = false
      setEditBusy(false)
    }
  }

  const editCapacityValidation = validateShiftCapacityInput(editMaxSeats, {
    defaultWhenEmpty: editingShift?.maxSeats ?? DEFAULT_SHIFT_CAPACITY,
  })

  const sessionTitle = useMemo(
    () => session?.title || sessionId || 'Kỳ thi chính thức',
    [session, sessionId],
  )
  const activeAttemptType: ExamAttemptType = session?.examAttemptType === 'RE' ? 'RE' : 'FE'
  const activeAttemptLabel = formatAttemptTypeLabel(activeAttemptType)
  const activeSemesterLabel = (() => {
    if (session?.semesterId && semesterSetupResult?.semesterId !== session.semesterId) {
      return 'Đang tải học kỳ…'
    }
    const name = semesterBounds?.name?.trim()
    const code = semesterBounds?.code?.trim()
    if (name && code && name !== code) return `${name} (${code})`
    return name || code || 'Chưa xác định học kỳ'
  })()

  const activeShifts = useMemo(
    () => shifts.filter((shift) => shift.status.trim().toLowerCase() !== 'cancelled'),
    [shifts],
  )
  const cancelledShifts = useMemo(
    () => shifts.filter((shift) => shift.status.trim().toLowerCase() === 'cancelled'),
    [shifts],
  )
  const shiftGroups = useMemo(() => groupExamShifts(shifts), [shifts])
  const shiftGroupLabels = useMemo(() => getShiftGroupLabels(shiftGroups), [shiftGroups])
  const infoRoom = activeShifts.find(room => room.id === roomInfoId)
  const selectedShiftGroup =
    shiftGroups.find((group) => group.key === selectedGroupKey) ??
    shiftGroups.find((group) =>
      group.shifts.some((shift) => shift.status.trim().toLowerCase() !== 'cancelled'),
    ) ??
    shiftGroups[0]
  const selectedShiftGroupIndex = shiftGroups.findIndex(
    (group) => group.key === selectedShiftGroup?.key,
  )
  const selectedShiftGroupLabel = selectedShiftGroup
    ? shiftGroupLabels[selectedShiftGroupIndex]
    : ''
  useEffect(() => {
    if (selectedGroupKey) {
      const wasActive = previousGroupActiveStatesRef.current.get(selectedGroupKey)
      const remainsActive = shiftGroups
        .find((group) => group.key === selectedGroupKey)
        ?.shifts.some((shift) => shift.status.trim().toLowerCase() !== 'cancelled')

      if (wasActive && !remainsActive) {
        const nextActiveGroup = shiftGroups.find((group) =>
          group.shifts.some((shift) => shift.status.trim().toLowerCase() !== 'cancelled'),
        )
        setSelectedGroupKey(nextActiveGroup?.key ?? null)
      }
    }

    previousGroupActiveStatesRef.current = new Map(
      shiftGroups.map((group) => [
        group.key,
        group.shifts.some((shift) => shift.status.trim().toLowerCase() !== 'cancelled'),
      ]),
    )
  }, [selectedGroupKey, shiftGroups])
  const selectedGroupActiveRooms =
    selectedShiftGroup?.shifts.filter(
      (shift) => shift.status.trim().toLowerCase() !== 'cancelled',
    ) ?? []
  const selectedGroupCancelledRoomCount =
    (selectedShiftGroup?.shifts.length ?? 0) - selectedGroupActiveRooms.length
  const selectedGroupCancelledRooms =
    selectedShiftGroup?.shifts.filter((shift) => shift.status.trim().toLowerCase() === 'cancelled') ??
    []
  const selectedGroupSeats = selectedGroupActiveRooms.reduce(
    (total, shift) => total + (shift.maxSeats ?? DEFAULT_SHIFT_CAPACITY),
    0,
  )
  const selectedGroupAssignedStudents = selectedGroupActiveRooms.reduce(
    (total, shift) => total + (shift.assignedTicketsCount ?? 0),
    0,
  )
  const canAddRoomToSelectedGroup = Boolean(
    selectedShiftGroup &&
      !selectedShiftGroup.hasMixedSchedule &&
      selectedGroupActiveRooms.length > 0 &&
      selectedGroupActiveRooms.every((shift) => {
        const startTimeMs = Date.parse(shift.startTime)
        return (
          shift.status.trim().toLowerCase() === 'scheduled' &&
          !shift.isExamPublished &&
          Number.isFinite(startTimeMs) &&
          startTimeMs > referenceNowMs
        )
      }),
  )

  const stepStats = useMemo(() => {
    const candidateCount = estimate?.eligibleStudentCount ?? session?.candidateCount ?? 0
    const importedCandidateCount =
      estimate?.importedCandidateCount ?? session?.candidateCount ?? candidateCount
    const allocatedCount =
      estimate?.allocatedStudentCount ??
      activeShifts.reduce((sum, item) => sum + (item.assignedTicketsCount ?? 0), 0)
    const totalCapacity = activeShifts.reduce(
      (sum, item) => sum + (item.maxSeats ?? DEFAULT_SHIFT_CAPACITY),
      0,
    )
    const publishedCount = activeShifts.filter((item) => Boolean(item.isExamPublished)).length
    const gradesPublishedCount = activeShifts.filter((item) => Boolean(item.isGradesPublished)).length
    return {
      candidateCount,
      importedCandidateCount,
      allocatedCount,
      totalCapacity,
      publishedCount,
      gradesPublishedCount,
    }
  }, [activeShifts, estimate, session?.candidateCount])

  const blueprintDurationMinutes =
    session?.blueprintDurationMinutes ?? preparation?.blueprintDurationMinutes ?? null
  const isBlueprintDurationRequired = Boolean(
    session?.examStructureId || preparation?.examStructureId || examSets.length > 0,
  )
  const requiredBlueprintDurationMinutes = isBlueprintDurationRequired
    ? blueprintDurationMinutes
    : null

  const shortShifts = useMemo(() => {
    if (!blueprintDurationMinutes || blueprintDurationMinutes <= 0) return []
    return activeShifts.filter((shift) => {
      const dur = getShiftDurationMinutes(shift)
      return dur !== null && dur < blueprintDurationMinutes
    })
  }, [activeShifts, blueprintDurationMinutes])

  const hasShiftDurationMismatch = Boolean(
    session?.hasShiftDurationMismatch ||
      preparation?.hasShiftDurationMismatch ||
      shortShifts.length > 0,
  )

  const distributionMode = session?.examDistributionMode ?? preparation?.examDistributionMode
  const editingShiftGroup = editingShift
    ? shiftGroups.find((group) => group.shifts.some((shift) => shift.id === editingShift.id))
    : undefined
  const editingShiftGroupRoomCount =
    editingShiftGroup?.shifts.filter((shift) => shift.status.trim().toLowerCase() !== 'cancelled')
      .length ?? 0
  const editingShiftGroupRoomLabels =
    editingShiftGroup?.shifts
      .filter((shift) => shift.status.trim().toLowerCase() !== 'cancelled')
      .map((shift) => shift.roomLab.trim())
      .filter(Boolean) ?? []
  const isSharedGroupEndTimeExtension = Boolean(
    editingShift &&
      distributionMode === 'SHARED_PER_SHIFT' &&
      editingShift.status.trim().toLowerCase() === 'scheduled' &&
      editingShiftGroupRoomCount > 1 &&
      editStartTime === toDateTimeLocalValue(editingShift.startTime) &&
      Number.isFinite(new Date(editEndTime).getTime()) &&
      new Date(editEndTime).getTime() > new Date(editingShift.endTime).getTime(),
  )
  const unallocatedCount = Math.max(
    0,
    estimate?.unallocatedStudentCount ?? stepStats.candidateCount - stepStats.allocatedCount,
  )

  useEffect(() => {
    if (
      (activeStep !== 2 && activeStep !== 5) ||
      typeof deadLetterQueueService?.listForExaminationOfficer !== 'function'
    ) {
      return
    }
    const controller = new AbortController()
    const epoch = ++dlqEpochRef.current
    const shiftIdsLower = shifts.map((item) => item.id.toLowerCase()).filter(Boolean)
    const sessionIdLower = sessionId.toLowerCase()

    void Promise.resolve(
      deadLetterQueueService.listForExaminationOfficer('pending', controller.signal),
    )
      .then((tasks) => {
        if (epoch !== dlqEpochRef.current || controller.signal.aborted) return
        const matched = (Array.isArray(tasks) ? tasks : []).filter((task) => {
          const flow = (task.flowType ?? '').trim().toUpperCase()
          const taskType = (task.taskType ?? '').trim()
          const isOfficial = flow === 'OFFICIAL_EXAM' || taskType === 'OfficialExamGrading'
          if (!isOfficial) return false
          const taskShiftLower = (task.shiftId ?? '').trim().toLowerCase()
          if (taskShiftLower && shiftIdsLower.includes(taskShiftLower)) return true
          const payloadLower = (task.payloadJson ?? '').toLowerCase()
          if (sessionIdLower && payloadLower.includes(sessionIdLower)) return true
          return shiftIdsLower.some((id) => payloadLower.includes(id))
        })
        setUnresolvedDlqTasks(matched)
      })
      .catch(() => {
        if (epoch !== dlqEpochRef.current || controller.signal.aborted) return
        setUnresolvedDlqTasks([])
      })
    return () => {
      controller.abort()
    }
  }, [activeStep, sessionId, shifts])

  const shiftDlqCountById = useMemo(() => {
    const counts: Record<string, number> = {}
    if (unresolvedDlqTasks.length === 0 || shifts.length === 0) return counts
    const shiftByLowerId = new Map(shifts.map((item) => [item.id.toLowerCase(), item.id]))
    for (const task of unresolvedDlqTasks) {
      const directShiftId = (task.shiftId ?? '').trim().toLowerCase()
      const matchedDirect = directShiftId ? shiftByLowerId.get(directShiftId) : undefined
      if (matchedDirect) {
        counts[matchedDirect] = (counts[matchedDirect] ?? 0) + 1
        continue
      }
      const payloadLower = (task.payloadJson ?? '').toLowerCase()
      if (!payloadLower) continue
      for (const [lowerId, originalId] of shiftByLowerId.entries()) {
        if (payloadLower.includes(lowerId)) {
          counts[originalId] = (counts[originalId] ?? 0) + 1
          break
        }
      }
    }
    return counts
  }, [shifts, unresolvedDlqTasks])

  const pendingSyncSummary = useMemo(() => {
    let shiftCount = 0
    let ticketCount = 0
    let pendingAnswersCount = 0
    for (const entry of Object.values(shiftPendingSyncById)) {
      if (entry.ticketCount > 0) {
        shiftCount += 1
        ticketCount += entry.ticketCount
        pendingAnswersCount += entry.pendingAnswersCount
      }
    }
    return { shiftCount, ticketCount, pendingAnswersCount }
  }, [shiftPendingSyncById])

  const requiredSetsAcrossShifts = useMemo(() => {
    const slotDemandByKey = new Map<string, number>()
    for (const activeShift of activeShifts) {
      const assigned = getShiftCapacityMetrics(activeShift).assignedTicketsCount
      if (assigned <= 0) continue
      const start = activeShift.originalStartTime ?? activeShift.startTime
      const end = activeShift.originalEndTime ?? activeShift.endTime
      const slotKey =
        distributionMode && distributionMode !== 'LEGACY' && start && end
          ? [start, end].map((t) => Date.parse(t) || t).join('/')
          : 'shared'
      slotDemandByKey.set(
        slotKey,
        distributionMode === 'SHARED_PER_SHIFT'
          ? 1
          : Math.max(slotDemandByKey.get(slotKey) ?? 0, assigned),
      )
    }
    return [...slotDemandByKey.values()].reduce((sum, count) => sum + count, 0)
  }, [activeShifts, distributionMode])
  const suggestedRequiredSetCount = useMemo(() => {
    if (
      typeof preparation?.suggestedRequiredSetCount === 'number' &&
      preparation.suggestedRequiredSetCount > 0
    ) {
      return preparation.suggestedRequiredSetCount
    }
    const effectiveStudentCount =
      (session?.candidateCount ?? 0) > 0
        ? session!.candidateCount
        : stepStats.candidateCount > 0
          ? stepStats.candidateCount
          : estimate?.eligibleStudentCount
    return computeDefaultRequiredExamSets({
      mode: distributionMode,
      shifts: activeShifts,
      eligibleStudentCount: effectiveStudentCount,
      maxStudentsPerRoom: estimate?.maxStudentsPerRoom,
      recommendedRoomCount: estimate?.recommendedTotalRooms,
    })
  }, [activeShifts, estimate, preparation, distributionMode, session, stepStats.candidateCount])

  const importedOrSessionCandidateCount =
    session?.candidateCount && session.candidateCount > 0
      ? session.candidateCount
      : (estimate?.importedCandidateCount ?? 0)

  const minRequiredSetCount = useMemo(() => {
    if (typeof preparation?.minimumRequiredSetCount === 'number') {
      return preparation.minimumRequiredSetCount
    }
    if (activeShifts.length === 0) return null
    if (distributionMode === 'SHARED_PER_SHIFT') {
      return computeDefaultRequiredExamSets({
        mode: distributionMode,
        shifts: activeShifts,
      })
    }
    if (distributionMode === 'UNIQUE_PER_STUDENT') {
      if (importedOrSessionCandidateCount > 0) {
        const demandSuggested = computeDefaultRequiredExamSets({
          mode: distributionMode,
          shifts: activeShifts,
          eligibleStudentCount: importedOrSessionCandidateCount,
          maxStudentsPerRoom: estimate?.maxStudentsPerRoom,
          recommendedRoomCount: estimate?.recommendedTotalRooms,
        })
        return Math.max(requiredSetsAcrossShifts, demandSuggested)
      }
      return requiredSetsAcrossShifts
    }
    return requiredSetsAcrossShifts > 0 ? requiredSetsAcrossShifts : null
  }, [
    activeShifts,
    distributionMode,
    estimate?.maxStudentsPerRoom,
    estimate?.recommendedTotalRooms,
    importedOrSessionCandidateCount,
    preparation,
    requiredSetsAcrossShifts,
  ])

  const maxAllowedSetCount = useMemo(() => {
    if (
      typeof preparation?.maximumRequiredSetCount === 'number' &&
      preparation.maximumRequiredSetCount > 0
    ) {
      return preparation.maximumRequiredSetCount
    }
    return computeMaxAllowedExamSets({
      mode: distributionMode,
      shifts: activeShifts,
      eligibleStudentCount: importedOrSessionCandidateCount,
    })
  }, [
    activeShifts,
    distributionMode,
    importedOrSessionCandidateCount,
    preparation,
  ])

  const handedOverCount = Math.max(
    examSets.length,
    preparation?.handedOverSets?.length ?? 0,
    preparation?.handedOverSetCount ?? 0,
    session?.handedOverSetCount ?? 0,
  )

  const scheduleDemand = distributionMode === 'SHARED_PER_SHIFT' && requiredSetsAcrossShifts > 0
    ? `Dự kiến dùng ${requiredSetsAcrossShifts} bộ theo lịch đã xếp` +
      (handedOverCount > requiredSetsAcrossShifts
        ? ` · Dư ${handedOverCount - requiredSetsAcrossShifts} bộ so với lịch`
        : '')
    : null
  const targetRequiredSetCount =
    preparation?.requiredSetCount && preparation.requiredSetCount > 0
      ? preparation.requiredSetCount
      : session?.requiredSetCount && session.requiredSetCount > 0
        ? session.requiredSetCount
        : 0

  const detailSteps: Array<{
    id: DetailStepId
    title: string
    done: boolean
  }> = [
    {
      id: 1,
      title: 'DSSV dự thi',
      done: stepStats.candidateCount > 0,
    },
    {
      id: 2,
      title: 'Tạo Ca & Phòng',
      done: activeShifts.length > 0,
    },
    {
      id: 3,
      title: 'Yêu cầu & Nhận đề',
      done:
        handedOverCount > 0 &&
        (targetRequiredSetCount <= 0 || handedOverCount >= targetRequiredSetCount),
    },
    {
      id: 4,
      title: 'Phân bổ & Phát đề',
      done:
        activeShifts.length > 0 &&
        stepStats.allocatedCount > 0 &&
        stepStats.publishedCount === activeShifts.length,
    },
    {
      id: 5,
      title: 'Giám sát & Công bố',
      done: activeShifts.length > 0 && stepStats.gradesPublishedCount === activeShifts.length,
    },
  ]

  const effectiveSessionStatus = useMemo(
    () => (session ? resolveEffectiveSessionStatus(session.status, activeShifts) : null),
    [activeShifts, session],
  )

  const {
    activePillRef: activeStepPillRef,
    hoverPillRef: hoverStepPillRef,
    handleItemPointerEnter: handleStepPointerEnter,
    handleContainerPointerLeave: handleStepPointerLeave,
  } = useGlidingPill({
    containerRef: stepTablistRef,
    activeKey: `${activeStep}|${loading ? '1' : '0'}`,
    activeSelector: 'button[role="tab"][aria-selected="true"]',
    disabled: loading || !session,
    activeDurationMs: 280,
    hoverDurationMs: 190,
  })

  useEffect(() => {
    if (
      loading ||
      !session ||
      hasExplicitStepParamOnMountRef.current ||
      userChangedStepRef.current ||
      hasAutoSelectedStepRef.current
    ) {
      return
    }
    hasAutoSelectedStepRef.current = true
    const recommendedStep = resolveInitialWorkflowStep({
      candidateCount: stepStats.candidateCount,
      allocatedCount: stepStats.allocatedCount,
      totalCapacity: stepStats.totalCapacity,
      activeShifts,
      handedOverCount,
      requiredSetCount: preparation?.requiredSetCount,
      effectiveSessionStatus,
    })
    if (recommendedStep !== activeStep) {
      setSearchParams(
        (prevParams) => {
          const nextParams = new URLSearchParams(prevParams)
          if (recommendedStep === 1) {
            nextParams.delete('step')
          } else {
            nextParams.set('step', String(recommendedStep))
          }
          return nextParams
        },
        { replace: true },
      )
    }
  }, [
    activeShifts,
    activeStep,
    effectiveSessionStatus,
    handedOverCount,
    loading,
    preparation?.requiredSetCount,
    session,
    setSearchParams,
    stepStats.allocatedCount,
    stepStats.candidateCount,
    stepStats.totalCapacity,
  ])

  const sessionStatusHint = session
    ? [
        formatEoDate(session.examDate),
        getSessionStatusMeta(effectiveSessionStatus).label,
        session.operationalStage
          ? getOperationalStageMeta(session.operationalStage).label
          : null,
        blueprintDurationMinutes ? `Khung đề ${blueprintDurationMinutes} phút` : null,
      ]
        .filter(Boolean)
        .join(' · ')
    : 'Đang tải thông tin đợt thi'

  return (
    <DialogScope name={sessionTitle}>
      <div className={eoUi.page}>
        <header className={eoUi.card}>
          <div className={cn(eoUi.cardHeader, 'flex flex-wrap items-center justify-between gap-2.5')}>
            <div className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)] items-start gap-x-3 gap-y-1">
              <Link
                to={getExamListUrl()}
                aria-label="Quay lại danh sách kỳ thi"
                className={cn(eoUi.contentPageActionOutline, 'row-span-2 size-9 shrink-0 p-0')}
              >
                <ArrowLeft className="size-4" />
              </Link>
              <div className="flex min-w-0 items-center gap-2.5">
                <span className={eoUi.contentPageIconWrap}>
                  <CalendarDays className={eoUi.contentPageIcon} aria-hidden="true" />
                </span>
                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className={
                      activeAttemptType === 'RE' ? eoUi.pillWarning : eoUi.pillBrand
                    }
                  >
                    {activeAttemptLabel}
                  </span>
                  <h1 className={cn(eoUi.contentPageTitle, 'truncate')}>
                    {sessionTitle}
                  </h1>
                </div>
              </div>
              <p className={cn(eoUi.contentPageSubtitle, 'col-start-2 truncate')}>
                {sessionStatusHint}
                {session?.isOverdueSla && (session.pendingHours ?? 0) > 0
                  ? ` · Quá hạn xử lý (> 48h), đã chờ ${session.pendingHours} giờ`
                  : ''}
              </p>
            </div>

            <div className="flex shrink-0 flex-wrap items-center gap-2">
              {(() => {
                const nonCancelledShifts = shifts.filter(
                  (shiftItem) => (shiftItem.status ?? '').trim().toLowerCase() !== 'cancelled',
                )
                const hasAnyTickets = shifts.some(
                  (shiftItem) => (shiftItem.assignedTicketsCount ?? 0) > 0,
                )
                const hasPublishedOrOpenedShift = nonCancelledShifts.some((shiftItem) => {
                  const shiftStatus = (shiftItem.status ?? '').trim().toLowerCase()
                  return Boolean(shiftItem.isExamPublished) || shiftStatus !== 'scheduled'
                })
                const isScheduledSession =
                  Boolean(session) &&
                  (session?.status ?? '').trim().toLowerCase() === 'scheduled'
                const canEditSession =
                  !isSetupReadOnly &&
                  isScheduledSession &&
                  nonCancelledShifts.length === 0 &&
                  !hasAnyTickets
                const canDeleteSession =
                  !isSetupReadOnly &&
                  isScheduledSession &&
                  !hasPublishedOrOpenedShift &&
                  !hasAnyTickets
                if ((!canEditSession && !canDeleteSession) || !session) return null
                const importedCandidateCount =
                  estimate?.importedCandidateCount ?? session.candidateCount ?? 0
                const hasAuthoringAssignments = (preparation?.assignments?.length ?? 0) > 0
                const deleteBlockedReason = preparationLoadError
                  ? 'Chưa tải được trạng thái yêu cầu chuẩn bị đề. Vui lòng bấm Làm mới trước khi xóa đợt thi.'
                  : handedOverCount > 0
                    ? 'Đợt thi đã có bộ đề bàn giao, không thể xóa.'
                    : hasAuthoringAssignments
                      ? 'Trưởng Bộ môn đã phân công giảng viên soạn đề cho đợt thi này, không thể xóa.'
                      : undefined
                return (
                  <>
                    {canEditSession && typeof officialExamService.updateSession === 'function' ? (
                      <button
                        type="button"
                        onClick={openEditSessionDialog}
                        disabled={loading}
                        className={eoUi.contentPageActionOutline}
                      >
                        <Pencil className="size-3.5" /> Sửa đợt thi
                      </button>
                    ) : null}
                    {canDeleteSession && typeof officialExamService.deleteSession === 'function' ? (
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteSession(true)}
                        disabled={loading || Boolean(deleteBlockedReason)}
                        title={
                          deleteBlockedReason ??
                          (nonCancelledShifts.length > 0
                            ? `Xóa đợt thi cùng ${nonCancelledShifts.length} ca thi chưa mở đề`
                            : importedCandidateCount > 0
                              ? `Xóa đợt thi trống và gỡ ${importedCandidateCount} thí sinh chưa xếp phòng`
                              : 'Xóa đợt thi trống chưa có ca thi')
                        }
                        className={cn(eoUi.btnDangerSoft, 'h-9 px-3 text-xs')}
                      >
                        <Trash2 className="size-3.5" /> Xóa đợt thi
                      </button>
                    ) : null}
                  </>
                )
              })()}
              <button
                type="button"
                onClick={() => void load()}
                disabled={loading}
                className={eoUi.contentPageActionOutline}
              >
                <RefreshCw className={loading ? 'size-4 animate-spin' : 'size-4'} /> Làm mới
              </button>
            </div>
          </div>

          <nav
            ref={stepTablistRef}
            role="tablist"
            aria-label="Thanh tác vụ đợt thi"
            onPointerLeave={handleStepPointerLeave}
            className="group/glide relative flex gap-2 overflow-x-auto bg-white px-4 py-3 [scrollbar-width:thin] sm:px-5 lg:grid lg:grid-cols-5 lg:overflow-visible"
          >
            <span
              ref={hoverStepPillRef}
              aria-hidden="true"
              style={{ opacity: 0, transformOrigin: '0 0' }}
              className="pointer-events-none absolute top-0 left-0 z-0 rounded-xl bg-[#E8F3FD]/85 shadow-[0_4px_12px_-4px_rgba(28,77,141,0.16)] transition-opacity duration-150 ease-out will-change-transform motion-reduce:transition-none"
            />
            <span
              ref={activeStepPillRef}
              aria-hidden="true"
              style={{ opacity: 0, transformOrigin: '0 0' }}
              className="pointer-events-none absolute top-0 left-0 z-20 rounded-xl border-2 border-[#1C4D8D] bg-[#2463C9]/[0.05] shadow-[0_8px_20px_-8px_rgba(28,77,141,0.34)] ring-2 ring-[#2463C9]/22 transition-opacity duration-150 ease-out will-change-transform motion-reduce:transition-none"
            />
            {detailSteps.map((stepItem, stepIndex) => {
              const isSelected = activeStep === stepItem.id
              return (
                <button
                  key={stepItem.id}
                  type="button"
                  role="tab"
                  tabIndex={isSelected ? 0 : -1}
                  aria-selected={isSelected}
                  onClick={() => setActiveStep(stepItem.id)}
                  onPointerEnter={handleStepPointerEnter}
                  onKeyDown={(event) => {
                    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
                    event.preventDefault()
                    const nextIdx =
                      event.key === 'Home'
                        ? 0
                        : event.key === 'End'
                          ? detailSteps.length - 1
                          : event.key === 'ArrowRight'
                            ? (stepIndex + 1) % detailSteps.length
                            : (stepIndex - 1 + detailSteps.length) % detailSteps.length
                    const targetStep = detailSteps[nextIdx]
                    if (targetStep) {
                      setActiveStep(targetStep.id)
                      const tablist = event.currentTarget.closest('[role="tablist"]')
                      const tabs = tablist?.querySelectorAll<HTMLButtonElement>('[role="tab"]')
                      tabs?.[nextIdx]?.focus()
                    }
                  }}
                  className={cn(
                    'relative z-10 flex min-h-14 min-w-[168px] shrink-0 items-center rounded-xl border-[1.5px] px-3.5 py-2.5 text-left text-xs font-medium transition-[border-color,background-color,color,transform] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] active:scale-[0.985] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1C4D8D] motion-reduce:transform-none motion-reduce:transition-none lg:min-w-0 lg:shrink',
                    isSelected
                      ? 'border-[#1C4D8D] bg-[#E3F1FD] text-[#0F2854] shadow-[0_2px_8px_rgba(15,40,84,0.1)] ring-2 ring-[#2463C9]/22 group-data-[gliding-ready=true]/glide:border-transparent group-data-[gliding-ready=true]/glide:shadow-none group-data-[gliding-ready=true]/glide:ring-0'
                      : stepItem.done
                        ? 'border-emerald-400 bg-emerald-50/60 text-[#0F2854] hover:border-emerald-500 hover:bg-emerald-50/90'
                        : 'border-[#7BA7D4] bg-white text-[#0F2854] hover:border-[#1C4D8D] hover:bg-[#F4F9FD] group-data-[gliding-ready=true]/glide:hover:bg-transparent',
                  )}
                >
                  <span className="flex min-w-0 items-center gap-2">
                    {stepItem.done ? (
                      <CheckCircle2
                        className={cn('size-4 shrink-0', isSelected ? 'text-[#1C4D8D]' : 'text-emerald-600')}
                        aria-hidden="true"
                      />
                    ) : (
                      <span
                        className={cn(
                          'grid size-5 shrink-0 place-items-center rounded-md text-[11px] font-semibold',
                          isSelected
                            ? 'bg-[#1C4D8D] text-white'
                            : 'bg-[#EAF4FC] text-[#314C70]',
                        )}
                      >
                        {stepItem.id}
                      </span>
                    )}
                    <span className="min-w-0">
                      <span className="block font-semibold leading-snug">{stepItem.title}</span>
                      <span
                        className={cn(
                          'mt-0.5 block text-[10px] font-medium',
                          stepItem.done
                            ? 'text-emerald-700'
                            : isSelected
                              ? 'text-[#1C4D8D]'
                              : 'text-[#607894]',
                        )}
                      >
                        {stepItem.done
                          ? 'Đạt điều kiện'
                          : isSelected
                            ? 'Đang thực hiện'
                            : 'Chưa hoàn tất'}
                      </span>
                    </span>
                  </span>
                </button>
              )
            })}
          </nav>
        </header>

        {error ? (
          <div
            role="alert"
            className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm font-medium text-rose-700"
          >
            {error}
          </div>
        ) : null}

        {hasShiftDurationMismatch ? (
          <div
            role={isBlueprintDurationRequired ? 'alert' : 'status'}
            className={cn(
              eoUi.focusWarn,
              'flex flex-wrap items-start justify-between gap-3 rounded-xl border px-4 py-3 text-sm text-amber-800',
            )}
          >
            <div className="flex min-w-0 flex-1 items-start gap-2">
              <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
              <div>
                <strong>
                  {isBlueprintDurationRequired
                    ? 'Cảnh báo lệch thời lượng ca thi:'
                    : 'Khuyến nghị thời lượng ca thi:'}
                </strong>{' '}
                Có ca thi ngắn hơn thời lượng Khung đề thi thật
                {blueprintDurationMinutes ? ` (${blueprintDurationMinutes} phút)` : ''}
                {shortShifts.length > 0
                  ? `: ${shortShifts.map((s) => `${s.shiftName} (${getShiftDurationMinutes(s)} phút)`).join(', ')}`
                  : ''}
                {isBlueprintDurationRequired
                  ? '. Hệ thống sẽ chặn mở đề cho đến khi điều chỉnh giờ ca thi đủ thời lượng tối thiểu theo Khung đề thi thật.'
                  : '. Đây là khung đề tham chiếu ở bước thiết lập; cần khớp thời lượng trước khi gắn đề.'}
              </div>
            </div>
            {activeStep !== 2 && !isSetupReadOnly && (
              <button
                type="button"
                className={cn(eoUi.btnOutline, 'h-8 shrink-0 px-3 text-xs whitespace-nowrap')}
                onClick={() => setActiveStep(2)}
              >
                Chỉnh giờ ở Bước 2
              </button>
            )}
          </div>
        ) : null}

        {!hasShiftDurationMismatch && preparation?.bufferWarning ? (
          <div
            role="status"
            className="flex items-start gap-2.5 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm font-medium text-amber-800"
          >
            <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            <span>{preparation.bufferWarning}</span>
          </div>
        ) : null}

        {isSetupReadOnly && activeStep <= 4 ? (
          <div
            role="status"
            className="flex items-start gap-2.5 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm font-medium text-amber-900"
          >
            <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            <span>{setupReadOnlyMessage}</span>
          </div>
        ) : null}

        <fieldset
          disabled={isSetupReadOnly && activeStep <= 4}
          className="min-w-0 border-0 p-0"
        >
        <div key={activeStep} className="eo-step-enter">
        {activeStep === 1 ? (
          <CandidateRosterImportPanel
            key={sessionId}
            sessionId={sessionId}
            examAttemptType={activeAttemptType}
            onRosterChanged={async () => {
              await load()
            }}
            refreshTrigger={rosterRefreshKey}
          />
        ) : null}

        {activeStep === 2 ? (
          <section className={eoUi.card}>
            <div
              className={cn(
                eoUi.cardHeader,
                'flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between',
              )}
            >
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className={eoUi.cardTitle}>Bước 2 · Ca &amp; Phòng thi</h2>
                </div>
              </div>
              <div className="flex shrink-0 flex-wrap items-center justify-end gap-2">
                {typeof officialExamService.batchOpenShifts === 'function' ? (
                  <button
                    type="button"
                    onClick={() => {
                      setRoomTargetGroupKey(null)
                      setShowBatchShiftModal(true)
                    }}
                    className={cn(eoUi.btnPrimary, 'whitespace-nowrap')}
                  >
                    <Building2 className="size-4 shrink-0" /> + Thêm ca
                  </button>
                ) : null}
                {typeof officialExamService.autoAllocateStudents === 'function' &&
                activeShifts.length > 0 &&
                Math.max(0, stepStats.candidateCount - stepStats.allocatedCount) > 0 ? (
                  <button
                    type="button"
                    onClick={() => setShowAutoAllocateModal(true)}
                    className={cn(eoUi.btnOutline, 'whitespace-nowrap')}
                  >
                    <Shuffle className="size-4 shrink-0" /> Chia phòng ngẫu nhiên (
                    {Math.max(0, stepStats.candidateCount - stepStats.allocatedCount)} SV)
                  </button>
                ) : null}
                {activeShifts.length > 0 ? (
                  <button
                    type="button"
                    onClick={() => setActiveStep(3)}
                    className={cn(eoUi.btnOutline, 'whitespace-nowrap')}
                  >
                    Sang Bước 3 · Yêu cầu đề
                  </button>
                ) : null}
              </div>
            </div>

            {clearedTicketCount > 0 && (
              <div role="status" className="flex flex-wrap items-center justify-between gap-3 border-b border-amber-200 bg-amber-50 px-5 py-3 text-sm text-amber-900">
                <span>Lần chuyển ca vừa rồi đã gỡ đề nháp trên {clearedTicketCount} vé. Hãy phát lại đề trước khi mở thi.</span>
                <button type="button" className={eoUi.btnOutline} onClick={() => setActiveStep(4)}>
                  Đến Bước 4 · Phát lại đề
                </button>
              </div>
            )}
            <div className="grid gap-3 border-b-[1.5px] border-[#8AB4DC] bg-[#F4F9FD] p-4 sm:grid-cols-2 xl:grid-cols-4">
              <article className="min-w-0 rounded-xl border border-[#BBD3EC] bg-white px-4 py-3 shadow-sm">
                <p className="text-xs font-semibold text-[#526D8F]">Thí sinh đã import</p>
                <p className="mt-1 text-2xl font-bold leading-none text-[#0F2854] tabular-nums">
                  {stepStats.importedCandidateCount}
                  <span className="ml-1 text-sm font-semibold">SV</span>
                </p>
                <p className="mt-1.5 text-xs text-[#526D8F]">Trong đợt thi này</p>
              </article>
              <article className="min-w-0 rounded-xl border border-[#BBD3EC] bg-white px-4 py-3 shadow-sm">
                <p className="text-xs font-semibold text-[#526D8F]">Đã xếp phòng</p>
                <p className="mt-1 text-2xl font-bold leading-none text-[#0F2854] tabular-nums">
                  {stepStats.allocatedCount}
                  <span className="ml-1 text-sm font-semibold">SV</span>
                </p>
                <p className="mt-1.5 text-xs text-[#526D8F]">
                  Còn {Math.max(0, stepStats.candidateCount - stepStats.allocatedCount)} SV chưa xếp
                </p>
              </article>
              <article className="min-w-0 rounded-xl border border-[#BBD3EC] bg-white px-4 py-3 shadow-sm">
                <p className="text-xs font-semibold text-[#526D8F]">Tổng sức chứa</p>
                <p className="mt-1 text-2xl font-bold leading-none text-[#0F2854] tabular-nums">
                  {stepStats.totalCapacity}
                  <span className="ml-1 text-sm font-semibold">ghế</span>
                </p>
                <p className="mt-1.5 text-xs text-[#526D8F]">
                  {stepStats.candidateCount <= 0
                    ? `${activeShifts.length} phòng đang hoạt động`
                    : stepStats.totalCapacity < stepStats.candidateCount
                      ? `Thiếu ${stepStats.candidateCount - stepStats.totalCapacity} ghế theo sĩ số đủ điều kiện`
                      : `Còn ${stepStats.totalCapacity - stepStats.candidateCount} ghế theo sĩ số đủ điều kiện`}
                </p>
              </article>
              <article className="min-w-0 rounded-xl border border-[#BBD3EC] bg-white px-4 py-3 shadow-sm">
                <p className="text-xs font-semibold text-[#526D8F]">Khung đề &amp; đề xuất</p>
                <p className="mt-1 text-2xl font-bold leading-none text-[#0F2854] tabular-nums">
                  {blueprintDurationMinutes ? `${blueprintDurationMinutes} phút` : '—'}
                </p>
                <p className="mt-1.5 text-xs text-[#526D8F]">
                  {estimate?.recommendedTotalRooms
                    ? `${estimate.recommendedTotalRooms} phòng được đề xuất`
                    : 'Chưa có số phòng đề xuất'}
                </p>
              </article>
            </div>

            {stepStats.candidateCount > 0 && stepStats.totalCapacity < stepStats.candidateCount ? (
              <div
                role="status"
                className="mx-5 mt-4 rounded-xl border border-[#E9C67A] bg-[#FFF8E8] px-4 py-3 text-sm text-[#7A4A05]"
              >
                Sức chứa đang thiếu{' '}
                <strong>{stepStats.candidateCount - stepStats.totalCapacity} ghế</strong> so với số
                sinh viên đủ điều kiện. Hãy thêm phòng hoặc tăng sức chứa trước khi phân bổ.
              </div>
            ) : null}

            {stepStats.candidateCount > stepStats.allocatedCount &&
            stepStats.totalCapacity >= stepStats.candidateCount &&
            activeShifts.length > 0 &&
            typeof officialExamService.autoAllocateStudents === 'function' ? (
              <div
                role="status"
                className="mx-5 mt-4 rounded-xl border border-[#BBD3EC] bg-[#F4F9FD] px-4 py-3 text-sm text-[#314C70]"
              >
                Còn{' '}
                <strong>{stepStats.candidateCount - stepStats.allocatedCount} thí sinh</strong> chưa
                được xếp phòng. Có thể dùng “Chia phòng ngẫu nhiên” để phân bổ số còn lại.
              </div>
            ) : null}

            {selectedShiftGroup ? (() => {
              const preOpenRoomsInGroup = selectedGroupActiveRooms.filter(
                (room) =>
                  (room.status ?? '').trim().toLowerCase() === 'scheduled' &&
                  !room.isExamPublished,
              )
              const hasPreOpenRoom = preOpenRoomsInGroup.length > 0
              const canReorganize =
                hasPreOpenRoom &&
                typeof officialExamService.reorganizeSessionShifts === 'function'
              const overflowPreOpenIds = selectedGroupActiveRooms
                .slice(RECOMMENDED_MAX_ROOMS_PER_SHIFT)
                .filter(
                  (room) =>
                    (room.status ?? '').trim().toLowerCase() === 'scheduled' &&
                    !room.isExamPublished,
                )
                .map((room) => room.id)
              const defaultSplitIds =
                overflowPreOpenIds.length > 0
                  ? overflowPreOpenIds
                  : preOpenRoomsInGroup.length > 1
                    ? preOpenRoomsInGroup.slice(-1).map((room) => room.id)
                    : preOpenRoomsInGroup.map((room) => room.id)
              const preOpenGroupCount = shiftGroups.filter((g) =>
                g.shifts.some(
                  (s) =>
                    (s.status ?? '').trim().toLowerCase() === 'scheduled' && !s.isExamPublished,
                ),
              ).length
              return (
              <>
              <div className="border-b border-[#BBD3EC] bg-[#F4F9FD] px-5 py-3">
                <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
                  <div className="min-w-0">
                    <h3 className="font-semibold text-[#0F2854]">
                      {selectedShiftGroupLabel} · {selectedGroupActiveRooms.length} phòng ·{' '}
                      {selectedGroupAssignedStudents}/{selectedGroupSeats} ghế
                    </h3>
                    <p className="mt-1 text-xs text-[#526D8F]">
                      {selectedShiftGroup.hasMixedSchedule
                        ? 'Các phòng trong ca đang có giờ khác nhau. Hãy chỉnh lịch từng phòng trước khi thêm phòng.'
                        : `${formatEoTimeRange(selectedShiftGroup.startTime, selectedShiftGroup.endTime)} · ${selectedGroupAssignedStudents} thí sinh${
                            selectedGroupCancelledRoomCount > 0
                              ? ` · ${selectedGroupCancelledRoomCount} phòng đã hủy`
                              : ''
                          }`}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-end gap-2">
                    {shiftGroups.length > 1 ? (
                      <div className="grid min-w-32 gap-1 text-xs font-semibold text-[#416084]">
                        <span>Ca thi cần xem</span>
                        <FilterDropMenu
                          id="exam-detail-shift-group-filter"
                          label="Ca thi cần xem"
                          value={selectedShiftGroup.key}
                          options={shiftGroups.map((group, index) => ({
                            value: group.key,
                            label: shiftGroupLabels[index],
                          }))}
                          onChange={setSelectedGroupKey}
                          buttonClassName="h-10 py-2"
                          wrapOptions
                        />
                      </div>
                    ) : null}
                    {canReorganize ? (
                      <>
                        <button
                          type="button"
                          onClick={() =>
                            setReorganizeTarget({
                              operation: 'SPLIT_TO_NEW_SHIFT',
                              sourceShiftIds: defaultSplitIds,
                            })
                          }
                          className={cn(eoUi.btnOutline, 'h-10 px-3 text-xs whitespace-nowrap')}
                        >
                          <GitFork className="size-3.5" aria-hidden="true" /> Tách sang ca mới
                        </button>
                        <button
                          type="button"
                          disabled={preOpenGroupCount < 2}
                          title={
                            preOpenGroupCount < 2
                              ? 'Cần ít nhất 2 ca chưa mở đề để dồn phòng sang ca khác.'
                              : undefined
                          }
                          onClick={() =>
                            setReorganizeTarget({
                              operation: 'MERGE_INTO_SHIFT',
                              sourceShiftIds: preOpenRoomsInGroup.map((room) => room.id),
                            })
                          }
                          className={cn(eoUi.btnOutline, 'h-10 px-3 text-xs whitespace-nowrap')}
                        >
                          <Merge className="size-3.5" aria-hidden="true" /> Dồn về ca khác
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setReorganizeTarget({
                              operation: 'DISSOLVE_SHIFTS',
                              sourceShiftIds: preOpenRoomsInGroup.map((room) => room.id),
                            })
                          }
                          className={cn(eoUi.btnDangerSoft, 'h-10 shrink-0 px-3 text-xs whitespace-nowrap')}
                        >
                          <Trash2 className="size-3.5" aria-hidden="true" /> Giải tán / Xóa ca
                        </button>
                      </>
                    ) : null}
                    <button
                      type="button"
                      aria-label={`Thêm phòng vào ${selectedShiftGroupLabel}`}
                      disabled={!canAddRoomToSelectedGroup}
                      title={
                        selectedShiftGroup.hasMixedSchedule
                          ? 'Lịch các phòng chưa thống nhất. Hãy chỉnh lịch trước khi thêm phòng.'
                          : !canAddRoomToSelectedGroup
                            ? 'Chỉ thêm phòng vào ca đã lên lịch, chưa mở đề và chưa đến giờ bắt đầu.'
                            : undefined
                      }
                      onClick={() => {
                        setRoomTargetGroupKey(selectedShiftGroup.key)
                        setShowBatchShiftModal(true)
                      }}
                      className={cn(eoUi.btnPrimary, 'h-10 whitespace-nowrap')}
                    >
                      <Building2 className="size-4" /> Thêm phòng
                    </button>
                  </div>
                </div>
              </div>
              {hasPreOpenRoom && selectedGroupActiveRooms.length > RECOMMENDED_MAX_ROOMS_PER_SHIFT ? (
                <div
                  role="status"
                  className="flex flex-wrap items-center justify-between gap-2.5 border-b border-amber-300/70 bg-[#FFF7E6] px-5 py-2.5 text-xs font-medium text-[#8A5307]"
                >
                  <span className="inline-flex items-start gap-2">
                    <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                    <span>
                      {selectedShiftGroupLabel} đang có{' '}
                      <strong>{selectedGroupActiveRooms.length} phòng</strong> (khuyến nghị tối đa{' '}
                      {RECOMMENDED_MAX_ROOMS_PER_SHIFT} phòng/ca). Gợi ý tách phần vượt{' '}
                      {RECOMMENDED_MAX_ROOMS_PER_SHIFT} phòng sang Ca kế tiếp để dễ điều phối Giám
                      thị.
                    </span>
                  </span>
                  {canReorganize && overflowPreOpenIds.length > 0 ? (
                    <button
                      type="button"
                      onClick={() =>
                        setReorganizeTarget({
                          operation: 'SPLIT_TO_NEW_SHIFT',
                          sourceShiftIds: overflowPreOpenIds,
                        })
                      }
                      className={cn(eoUi.btnOutline, 'h-8 shrink-0 px-3 text-xs')}
                    >
                      <GitFork className="size-3.5" aria-hidden="true" />
                      Tách phần vượt {RECOMMENDED_MAX_ROOMS_PER_SHIFT} phòng sang Ca kế tiếp
                    </button>
                  ) : null}
                </div>
              ) : null}
              </>
              )
            })() : null}

            <div
              className="grid grid-cols-1 gap-3 bg-[#DFECF9]/80 p-5 xl:grid-cols-2"
            >
              {selectedGroupActiveRooms.map((shift) => {
                const capacity = getShiftCapacityMetrics(shift)
                const isPublished = Boolean(shift.isExamPublished)
                const statusMeta = getShiftStatusMeta(shift.status)
                const normalizedShiftStatusForDelete = (shift.status ?? '').trim().toLowerCase()
                const isCancelled = normalizedShiftStatusForDelete === 'cancelled'
                const shiftDur = getShiftDurationMinutes(shift)
                const isTooShort = Boolean(
                  !isCancelled &&
                    blueprintDurationMinutes &&
                    shiftDur !== null &&
                    shiftDur < blueprintDurationMinutes,
                )
                const shiftStartMs = Date.parse(shift.startTime)
                const isWithinCancelCutoff =
                  Number.isFinite(shiftStartMs) &&
                  shiftStartMs - referenceNowMs <= CANCEL_ROOM_CUTOFF_MS
                const canShowDeleteShift =
                  typeof officialExamService.deleteShift === 'function' &&
                  normalizedShiftStatusForDelete === 'scheduled' &&
                  !isPublished
                const canDeleteShiftNow = canShowDeleteShift && !isWithinCancelCutoff
                const canCancelRoomWithTrace =
                  typeof officialExamService.updateShiftStatus === 'function' &&
                  normalizedShiftStatusForDelete === 'scheduled' &&
                  !isPublished &&
                  isWithinCancelCutoff
                  const canCancelForSystemFault =
                    typeof officialExamService.cancelShiftForSystemFault === 'function' &&
                    !isSetupReadOnly &&
                    ['scheduled', 'in_progress'].includes(normalizedShiftStatusForDelete) &&
                    (shift.assignedTicketsCount ?? 0) > 0 &&
                    !shift.isGradesPublished
                return (
                  <article
                    key={shift.id}
                    className={cn(
                      eoUi.subCard,
                      'flex flex-col justify-between p-4',
                      isTooShort && eoUi.focusWarn,
                    )}
                  >
                    <div>
                      <div className="flex items-start justify-between gap-3">
                        <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
                          <h3 className="break-words font-semibold text-[#0F2854]">
                            {formatRoomLabLabel(shift.roomLab)}
                          </h3>
                          <button
                            type="button"
                            className="inline-flex items-center gap-1 py-1 text-xs font-semibold text-[#1C4D8D] hover:underline"
                            aria-label={`Xem thông tin ${formatRoomLabLabel(shift.roomLab)}`}
                            onClick={() => setRoomInfoId(shift.id)}
                          >
                            <Info className="size-4" aria-hidden="true" />
                            Xem thông tin
                          </button>
                        </div>
                        <div className="flex shrink-0 flex-col items-end gap-1">
                          <span className={statusMeta.chipClass}>{statusMeta.label}</span>
                          {isPublished ? <span className={eoUi.pillSuccess}>Đề đã mở</span> : null}
                          {shiftPendingSyncById[shift.id]?.ticketCount ? (
                            <span className={eoUi.pillWarning}>
                              {shiftPendingSyncById[shift.id].ticketCount} SV chờ đồng bộ Kiosk
                            </span>
                          ) : null}
                          {shiftDlqCountById[shift.id] ? (
                            <span className={eoUi.pillDanger}>
                              {shiftDlqCountById[shift.id]} lỗi chấm DLQ
                            </span>
                          ) : null}
                          {normalizedShiftStatusForDelete === 'completed' ? (
                            <span
                              className={
                                shift.isGradesPublished ? eoUi.pillSuccess : eoUi.pillNeutral
                              }
                            >
                              {shift.isGradesPublished ? 'Đã công bố điểm' : 'Chưa công bố điểm'}
                            </span>
                          ) : null}
                          {isTooShort && (
                            <span className={eoUi.pillDanger}>
                              Ngắn hơn Khung ({blueprintDurationMinutes}p)
                            </span>
                          )}
                          <OverdueSlaBadge isOverdue={shift.isOverdueSla} pendingHours={shift.pendingHours} />
                        </div>
                      </div>
                      {shift.bufferWarning && !isTooShort ? (
                        <p className="mt-2 flex items-start gap-1.5 text-xs font-medium text-amber-800">
                          <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
                          {shift.bufferWarning}
                        </p>
                      ) : null}

                    </div>

                    <div
                      className="mt-4 flex flex-wrap items-center gap-1.5 border-t border-[#E2EEF7] pt-3 pb-1 [&>button]:gap-1 [&>button]:px-2 [&>button]:whitespace-nowrap"
                    >
                      <button
                        type="button"
                        aria-label={`Danh sách thí sinh (${capacity.assignedTicketsCount}) tại ${formatRoomLabLabel(shift.roomLab)}`}
                        onClick={() => setRoomStudentsShiftId(shift.id)}
                        className={cn(eoUi.btnOutline, 'h-9 px-3 text-xs')}
                      >
                        <UsersRound className="size-4" /> Danh sách thí sinh (
                        {capacity.assignedTicketsCount})
                      </button>
                      {(() => {
                        const normalizedShiftStatus = (shift.status ?? '').trim().toLowerCase()
                        const isPreOpenEditable =
                          normalizedShiftStatus === 'scheduled' && !shift.isExamPublished
                        const shiftStartMs = Date.parse(shift.startTime)
                        const canUnpublishShift =
                          normalizedShiftStatus === 'scheduled' &&
                          Boolean(shift.isExamPublished) &&
                          !shift.isGradesPublished &&
                          Number.isFinite(shiftStartMs) &&
                          shiftStartMs > referenceNowMs &&
                          typeof officialExamService.unpublishShift === 'function' &&
                          !isSetupReadOnly
                        const canReassignStaff =
                          normalizedShiftStatus !== 'cancelled' &&
                          !shift.isGradesPublished &&
                          typeof officialExamService.reassignShiftStaff === 'function'
                        const editBlockedTitle = shift.isExamPublished
                          ? 'Phòng đã mở đề, không thể chỉnh sửa thông tin phòng.'
                          : normalizedShiftStatus !== 'scheduled'
                            ? 'Chỉ có thể chỉnh sửa phòng thuộc ca Đã lên lịch trước khi mở đề.'
                            : undefined
                        return (
                          <>
                            <button
                              type="button"
                              disabled={!isPreOpenEditable}
                              title={editBlockedTitle}
                              onClick={() => openEditShift(shift)}
                              className={cn(eoUi.btnOutline, 'h-9 px-3 text-xs')}
                            >
                              Chỉnh sửa phòng và lịch
                            </button>
                            {((canReassignStaff && !isPreOpenEditable) || canUnpublishShift ||
                              canCancelRoomWithTrace || canCancelForSystemFault || canShowDeleteShift) && (
                              <RoomActions label={formatRoomLabLabel(shift.roomLab)}>
                                {canReassignStaff && !isPreOpenEditable ? (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setReassignStaffTarget({
                                        shiftId: shift.id,
                                        shiftName: shift.shiftName,
                                        roomLab: shift.roomLab,
                                        shiftStatus: shift.status,
                                        courseId: session?.courseId,
                                        semesterId: session?.semesterId,
                                        startTime: shift.startTime,
                                        endTime: shift.endTime,
                                        proctorUserId: shift.proctorUserId,
                                        proctorName: shift.proctorName,
                                        examinerUserId: shift.examinerUserId,
                                        examinerName: shift.examinerName,
                                      })
                                    }
                                    className={cn(eoUi.btnOutline, 'h-9 px-3 text-xs')}
                                  >
                                    <UserCog className="size-4" />{' '}
                                    {normalizedShiftStatus === 'completed'
                                      ? 'Đổi giám khảo hậu kiểm'
                                      : 'Đổi Giám thị / Giám khảo'}
                                  </button>
                                ) : null}
                                {canUnpublishShift ? (
                                  <button
                                    type="button"
                                    disabled={unpublishBusy}
                                    onClick={() => setUnpublishShiftTarget(shift)}
                                    className={cn(eoUi.btnOutline, 'h-9 px-3 text-xs')}
                                  >
                                    <RotateCcw className="size-3.5" /> Thu hồi mở đề
                                  </button>
                                ) : null}
                                {canCancelRoomWithTrace ? (
                                  <button
                                    type="button"
                                    disabled={statusBusy}
                                    onClick={() => {
                                      setCancelRoomMode('standard')
                                      setCancelRoomTarget(shift)
                                      setCancelRoomReason('')
                                      setCancelRoomError('')
                                    }}
                                    title="Phòng còn dưới 15 phút tới giờ thi hoặc đã quá giờ bắt đầu nên không thể xóa cứng — dùng Hủy phòng thi để lưu vết và nhập lý do."
                                    className={cn(eoUi.btnDangerSoft, 'h-9 px-3 text-xs')}
                                  >
                                    <Ban className="size-3.5" /> Hủy phòng thi
                                  </button>
                                ) : null}
                                {canCancelForSystemFault ? (
                                  <button
                                    type="button"
                                    disabled={statusBusy}
                                    onClick={() => {
                                      setCancelRoomMode('system-fault')
                                      setCancelRoomTarget(shift)
                                      setCancelRoomReason('')
                                      setCancelRoomError('')
                                    }}
                                    title="Hủy cả phòng do sự cố diện rộng; thí sinh trở về danh sách chờ và bộ đề đã lộ sẽ bị khóa."
                                    className={cn(eoUi.btnDangerSoft, 'h-9 px-3 text-xs')}
                                  >
                                    <AlertTriangle className="size-3.5" /> Hủy do sự cố hệ thống
                                  </button>
                                ) : null}
                                {canShowDeleteShift ? (
                                  <button
                                    type="button"
                                    disabled={!canDeleteShiftNow}
                                    title={
                                      isWithinCancelCutoff
                                        ? 'Phòng thi còn dưới 15 phút tới giờ bắt đầu hoặc đã quá giờ nên không thể xóa cứng. Hãy chỉnh lịch phòng sang tương lai hoặc bấm "Hủy phòng thi" để hủy và lưu vết.'
                                        : undefined
                                    }
                                    onClick={() => setConfirmDeleteShift(shift)}
                                    className={cn(eoUi.btnDangerSoft, 'h-9 px-3 text-xs')}
                                  >
                                    <Trash2 className="size-3.5" /> Xóa phòng thi
                                  </button>
                                ) : null}
                              </RoomActions>
                            )}
                          </>
                        )
                      })()}
                    </div>
                  </article>
                )
              })}
              {selectedGroupCancelledRooms.length > 0 ? (
                <details className="group col-span-full overflow-hidden rounded-xl border border-[#CBD8E6] bg-white">
                  <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-4 py-3 text-sm font-semibold text-[#314C70] marker:hidden">
                    <span className="inline-flex min-w-0 items-center gap-2">
                      <History className="size-4 shrink-0 text-[#64748B]" aria-hidden="true" />
                      <span>Phòng thi đã hủy</span>
                      <span className={eoUi.pillNeutral}>{selectedGroupCancelledRoomCount}</span>
                    </span>
                    <span className="inline-flex shrink-0 items-center gap-1 text-xs font-medium text-[#526D8F]">
                      Xem lịch sử
                      <ChevronDown className="size-4 transition-transform group-open:rotate-180" aria-hidden="true" />
                    </span>
                  </summary>
                  <div className="overflow-x-auto border-t border-[#E2EEF7]">
                    <table className="w-full min-w-[620px] text-left text-xs">
                      <thead className={eoUi.tableHead}>
                        <tr>
                          <th className="px-4 py-2">Phòng thi</th>
                          <th className="px-4 py-2">Ca thi</th>
                          <th className="px-4 py-2">Ngày và giờ</th>
                          <th className="px-4 py-2 text-right">Trạng thái</th>
                        </tr>
                      </thead>
                      <tbody className={eoUi.tableBody}>
                        {selectedGroupCancelledRooms.map((shift) => (
                          <tr key={shift.id} className={eoUi.tableRow}>
                            <td className="px-4 py-2 font-semibold text-[#314C70]">
                              {formatRoomLabLabel(shift.roomLab)}
                            </td>
                            <td className="px-4 py-2 text-[#526D8F]">{shift.shiftName}</td>
                            <td className="px-4 py-2 tabular-nums text-[#526D8F]">
                              {formatEoTimeRange(shift.startTime, shift.endTime)}
                            </td>
                            <td className="px-4 py-2 text-right">
                              <span className={eoUi.pillDanger}>Đã hủy</span>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </details>
              ) : null}
              {loading && shiftGroups.length === 0 ? (
                <div className="col-span-full flex items-center justify-center gap-2 py-8 text-sm font-medium text-[#314C70]">
                  <LoaderCircle className="size-4 animate-spin text-[#1C4D8D]" aria-hidden="true" />
                  Đang tải danh sách ca thi &amp; phòng thi…
                </div>
              ) : !loading && shiftGroups.length === 0 ? (
                <div className="col-span-full">
                  <EmptyState
                    compact
                    icon={CalendarDays}
                    title="Chưa có ca thi / phòng thi nào"
                    description="Nhấn “+ Thêm ca” để tạo ca với ít nhất 1 phòng thi trước khi chuyển sang Bước 3 yêu cầu Trưởng Bộ môn chuẩn bị đề."
                  />
                </div>
              ) : !loading && selectedGroupActiveRooms.length === 0 ? (
                <div className="col-span-full">
                  <EmptyState
                    compact
                    icon={CalendarDays}
                    title="Ca này không còn phòng đang hoạt động"
                    description="Các phòng đã hủy được lưu trong mục lịch sử ở trên."
                  />
                </div>
              ) : null}
            </div>
          </section>
        ) : null}

        {activeStep === 3 ? (
          <section className={eoUi.card}>
            <div
              className={cn(
                eoUi.cardHeader,
                'flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between',
              )}
            >
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className={eoUi.cardTitle}>Bước 3 · Yêu cầu &amp; Nhận bàn giao Bộ đề</h2>
                  <span className={eoUi.pillBrand}>
                    {handedOverCount} bộ đề bàn giao
                    {scheduleDemand && preparation?.requiredSetCount
                      ? ` · Đã yêu cầu ${preparation.requiredSetCount} bộ`
                      : ` · ${preparation?.isSetCountEstimate === false ? 'Gợi ý' : 'Dự kiến'} ${suggestedRequiredSetCount} bộ`}
                    {preparation?.minimumRequiredSetCount != null && ` · Tối thiểu ${preparation.minimumRequiredSetCount} bộ`}
                  </span>
                </div>
              </div>
              <div className="flex shrink-0 flex-wrap items-center justify-end gap-2">
                {session &&
                session.status.toLowerCase() === 'scheduled' &&
                !preparationLoadError ? (
                  <button
                    type="button"
                    onClick={() => setShowRequestPrepModal(true)}
                    className={cn(eoUi.btnPrimary, 'whitespace-nowrap')}
                  >
                    <Send className="size-4 shrink-0" /> {preparation ? 'Điều chỉnh số bộ đề' : 'Yêu cầu chuẩn bị đề'}
                  </button>
                ) : null}
                {handedOverCount > 0 ? (
                  <button
                    type="button"
                    onClick={() => setActiveStep(4)}
                    className={cn(eoUi.btnOutline, 'whitespace-nowrap')}
                  >
                    Sang Bước 4 · Phân bổ &amp; Phát đề
                  </button>
                ) : null}
              </div>
            </div>
            {preparationLoadError ? (
              <div
                role="alert"
                className={cn(
                  eoUi.focusDanger,
                  'mx-5 mt-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border px-4 py-3 text-xs font-medium text-rose-700',
                )}
              >
                <span>{preparationLoadError}</span>
                <button
                  type="button"
                  onClick={() => void load()}
                  className={cn(eoUi.btnOutline, 'h-8 px-3 text-xs')}
                >
                  Thử lại
                </button>
              </div>
            ) : null}
            {activeShifts.length === 0 ? (
              <div
                role="status"
                className="mx-5 mt-4 flex flex-col gap-3 rounded-xl border border-blue-200/80 bg-blue-50/60 px-4 py-3 text-xs font-medium text-[#1E3A5F] sm:flex-row sm:items-center sm:justify-between"
              >
                <span className="inline-flex min-w-0 flex-1 items-start gap-2">
                  <AlertTriangle className="mt-0.5 size-4 shrink-0 text-[#1C4D8D]" aria-hidden="true" />
                  <span>
                    Đợt thi chưa có ca thi hoạt động nào. Bạn vẫn có thể gửi yêu cầu chuẩn bị đề sớm
                    cho Trưởng Bộ môn và tạo ca thi sau ở Bước 2 trước khi phân bổ thí sinh.
                  </span>
                </span>
                <button
                  type="button"
                  onClick={() => setActiveStep(2)}
                  className={cn(eoUi.btnOutline, 'h-8 shrink-0 px-3 text-xs whitespace-nowrap')}
                >
                  Sang Bước 2 · Tạo Ca
                </button>
              </div>
            ) : (
              <div className={cn(eoUi.insetBox, 'mx-5 mt-4 flex flex-wrap items-center gap-3 px-4 py-2.5 text-xs text-[#1E3A5F]')}>
                <span>
                  Số phòng đang mở:{' '}
                  <strong className="font-semibold text-[#0F2854]">{activeShifts.length} phòng</strong>
                </span>
                <span>
                  Gợi ý số bộ đề cần chuẩn bị:{' '}
                  <strong className="font-semibold text-[#1C4D8D]">
                    {suggestedRequiredSetCount} bộ đề
                  </strong>
                </span>
              </div>
            )}
            {preparation ? (
              <div
                className={cn(
                  eoUi.subCard,
                  'mx-5 mt-4 flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-xs text-[#0F2854]',
                )}
              >
                <div className="flex flex-wrap items-center gap-2">
                  <FileCheck2 className="size-4 shrink-0 text-[#1C4D8D]" aria-hidden="true" />
                  <strong className="font-semibold text-[#0F2854]">
                    Đã gửi yêu cầu chuẩn bị đề cho Trưởng BM
                  </strong>
                  <span className={eoUi.pillBrand}>
                    {formatPreparationStatusLabel(preparation.status)}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-3 font-medium text-[#526D8F]">
                  <span>
                    Yêu cầu:{' '}
                    <strong className="font-semibold text-[#0F2854]">
                      {preparation.requiredSetCount} bộ đề
                    </strong>
                  </span>
                  <span>
                    Đã bàn giao:{' '}
                    <strong className="font-semibold text-[#126E57]">
                      {Math.max(
                        examSets.length,
                        preparation.handedOverSets?.length ?? 0,
                        preparation.handedOverSetCount,
                      )}
                      /{preparation.requiredSetCount}
                    </strong>
                  </span>
                  <span>Hạn: {formatEoDateTime(preparation.deadline)}</span>
                </div>
              </div>
            ) : null}
            <div className="grid gap-3 bg-[#DFECF9]/80 p-5 md:grid-cols-2 xl:grid-cols-3">
              {examSets.map((examSet) => (
                <article key={examSet.id} className={cn(eoUi.subCard, 'min-w-0 p-3.5')}>
                  <div className="flex items-center justify-between gap-2.5">
                    <strong
                      className="min-w-0 truncate font-mono text-xs font-bold text-[#0F2854]"
                      title={examSet.setCode}
                    >
                      {examSet.setCode}
                    </strong>
                    <span className={cn(eoUi.pillSuccess, 'shrink-0 whitespace-nowrap')}>
                      {getExamSetStatusLabel(examSet.status)}
                    </span>
                  </div>
                  <p className="mt-1.5 text-xs text-[#526D8F]">
                    {examSet.questions.length} câu ·{' '}
                    {examSet.handedOverAt
                      ? `Bàn giao ${formatEoDateTime(examSet.handedOverAt)}`
                      : 'Đã bàn giao'}
                  </p>
                </article>
              ))}
              {loading && examSets.length === 0 ? (
                <div className="col-span-full flex items-center justify-center gap-2 py-8 text-sm font-medium text-[#314C70]">
                  <LoaderCircle className="size-4 animate-spin text-[#1C4D8D]" aria-hidden="true" />
                  Đang tải bộ đề đã bàn giao…
                </div>
              ) : !loading && examSets.length === 0 ? (
                <div className="col-span-full">
                  <EmptyState
                    compact
                    icon={TicketCheck}
                    title="Chưa có bộ đề bàn giao"
                    description={
                      preparation
                        ? 'Yêu cầu đã được gửi và thông báo cho Trưởng Bộ môn. Bộ đề sẽ xuất hiện ngay sau khi Trưởng Bộ môn chọn bàn giao từ kho.'
                        : 'Nhấn “Yêu cầu chuẩn bị đề” để gửi yêu cầu tới Trưởng Bộ môn.'
                    }
                  />
                </div>
              ) : null}
            </div>
          </section>
        ) : null}

        {activeStep === 4 ? (
          <section className={eoUi.card}>
            <div
              className={cn(
                eoUi.cardHeader,
                'flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between',
              )}
            >
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className={eoUi.cardTitle}>Bước 4 · Phân bổ thí sinh &amp; Phát đề</h2>
                  <span className={eoUi.pillBrand}>
                    {stepStats.allocatedCount}/{Math.max(stepStats.candidateCount, stepStats.allocatedCount)} SV · {stepStats.publishedCount}/{activeShifts.length} đã mở đề
                  </span>
                </div>
              </div>
              <div className="flex shrink-0 flex-wrap items-center justify-end gap-2">
                {typeof officialExamService.autoAllocateStudents === 'function' ? (
                  <button
                    type="button"
                    onClick={() => setShowAutoAllocateModal(true)}
                    disabled={activeShifts.length === 0}
                    className={cn(eoUi.btnPrimary, 'whitespace-nowrap')}
                  >
                    <Shuffle className="size-4 shrink-0" /> Chia phòng ngẫu nhiên
                  </button>
                ) : null}
                {activeShifts.length > 0 && stepStats.allocatedCount > 0 ? (
                  <button
                    type="button"
                    onClick={() => setActiveStep(5)}
                    className={cn(eoUi.btnOutline, 'whitespace-nowrap')}
                  >
                    Sang Bước 5 · Giám sát &amp; Công bố
                  </button>
                ) : null}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-x-5 gap-y-2 border-b-[1.5px] border-[#8AB4DC] bg-[#F4F9FD] px-5 py-2.5 text-xs font-medium text-[#416084]">
              <span>
                Đã xếp:{' '}
                <strong className="font-semibold text-[#0F2854]">
                  {stepStats.allocatedCount}/
                  {Math.max(stepStats.candidateCount, stepStats.allocatedCount)} SV
                </strong>
              </span>
              <span>
                Tổng sức chứa:{' '}
                <strong className="font-semibold text-[#0F2854]">{stepStats.totalCapacity} ghế</strong>
              </span>
              <span>
                Bộ đề bàn giao:{' '}
                <strong className={handedOverCount > 0 ? 'font-semibold text-emerald-700' : 'font-semibold text-rose-700'}>
                  {handedOverCount} bộ đề
                </strong>
              </span>
              {scheduleDemand && <span>{scheduleDemand}</span>}
            </div>

            {!loading && handedOverCount === 0 ? (
              <div
                role="alert"
                className={cn(
                  eoUi.focusWarn,
                  'mx-5 mt-4 flex flex-col gap-3 rounded-xl border px-4 py-3 text-xs font-medium text-amber-800 sm:flex-row sm:flex-nowrap sm:items-center sm:justify-between',
                )}
              >
                <span className="inline-flex min-w-0 flex-1 items-start gap-2">
                  <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                  <span>
                    Đang chờ Trưởng Bộ môn bàn giao bộ đề cho đợt thi này. Bạn vẫn có thể xếp thí
                    sinh vào phòng trước, nhưng cần đủ bộ đề bàn giao mới có thể phát bộ đề và mở đề
                    thi.
                  </span>
                </span>
                <button
                  type="button"
                  onClick={() => setActiveStep(3)}
                  className={cn(eoUi.btnOutline, 'h-8 shrink-0 self-start px-3 text-xs whitespace-nowrap sm:self-center')}
                >
                  Về Bước 3 · Nhận đề
                </button>
              </div>
            ) : null}

            <div className="grid gap-3 bg-[#DFECF9]/80 p-5 md:grid-cols-2">
              {activeShifts.map((shift) => {
                const capacity = getShiftCapacityMetrics(shift)
                const isPublished = Boolean(shift.isExamPublished)
                const statusMeta = getShiftStatusMeta(shift.status)
                const normalizedStatus = (shift.status || 'scheduled').trim().toLowerCase()
                const shiftDur = getShiftDurationMinutes(shift)
                const isTooShort = Boolean(
                  normalizedStatus !== 'cancelled' &&
                    blueprintDurationMinutes &&
                    shiftDur !== null &&
                    shiftDur < blueprintDurationMinutes,
                )
                const shiftEndMs = Date.parse(shift.endTime)
                const hasShiftEnded = Number.isFinite(shiftEndMs) && shiftEndMs <= referenceNowMs
                const canAddMoreStudents =
                  normalizedStatus === 'scheduled' &&
                  !isPublished &&
                  !hasShiftEnded &&
                  (capacity.remainingSeats ?? 0) > 0
                const canDistribute =
                  typeof officialExamService.distributeShiftTickets === 'function' &&
                  normalizedStatus === 'scheduled' &&
                  !isPublished &&
                  !hasShiftEnded
                const requiredSetsForUnique = Math.max(
                  capacity.assignedTicketsCount,
                  requiredSetsAcrossShifts,
                )
                const distributeDisabledReason =
                  capacity.assignedTicketsCount === 0
                    ? 'Phòng thi chưa có thí sinh nào được xếp ghế.'
                    : handedOverCount === 0
                      ? 'Đang chờ Trưởng Bộ môn bàn giao bộ đề (xem Bước 3).'
                      : distributionMode === 'SHARED_PER_SHIFT' &&
                          requiredSetsAcrossShifts > 0 &&
                          handedOverCount < requiredSetsAcrossShifts
                        ? `Chưa đủ bộ đề bàn giao (${handedOverCount}/${requiredSetsAcrossShifts} bộ) cho ${requiredSetsAcrossShifts} khung giờ thi khác nhau.`
                        : distributionMode === 'UNIQUE_PER_STUDENT' &&
                            handedOverCount < requiredSetsForUnique
                          ? `Chưa đủ bộ đề bàn giao (${handedOverCount}/${requiredSetsForUnique} bộ) để phát không trùng trong phòng và giữa các ca khác giờ.`
                          : distributionMode !== 'SHARED_PER_SHIFT' &&
                              handedOverCount < capacity.assignedTicketsCount
                            ? `Chưa đủ bộ đề bàn giao (${handedOverCount}/${capacity.assignedTicketsCount} bộ) để phát không trùng trong phòng.`
                            : undefined
                const canPublish = !isPublished && normalizedStatus === 'scheduled'
                const paperStatus = shiftPaperStatusById[shift.id]
                const hasUnassignedPapers = Boolean(
                  paperStatus &&
                    paperStatus.totalSeats > 0 &&
                    paperStatus.assignedPapers < paperStatus.totalSeats,
                )
                const hasAllPapersDistributed = Boolean(
                  paperStatus &&
                    paperStatus.totalSeats > 0 &&
                    paperStatus.assignedPapers >= paperStatus.totalSeats,
                )
                const missingPapersReason = hasUnassignedPapers
                  ? paperStatus!.assignedPapers === 0
                    ? 'Phòng thi chưa được phát bộ đề. Vui lòng bấm "Phát bộ đề" trước khi mở đề thi.'
                    : `Mới phát bộ đề cho ${paperStatus!.assignedPapers}/${paperStatus!.totalSeats} thí sinh. Vui lòng bấm "Phát bộ đề" trước khi mở đề thi.`
                  : undefined
                const publishDisabledReason =
                  hasShiftEnded
                    ? 'Ca thi đã quá giờ kết thúc dự kiến nên không thể mở đề thi. Hãy về Bước 2 cập nhật lại khung giờ hoặc hủy ca.'
                    : capacity.assignedTicketsCount === 0
                      ? 'Cần phân bổ ít nhất 1 thí sinh vào phòng trước khi mở đề.'
                      : handedOverCount === 0
                        ? 'Đang chờ Trưởng Bộ môn bàn giao bộ đề (xem Bước 3).'
                        : isTooShort
                          ? `Thời lượng ca thi (${shiftDur} phút) ngắn hơn Khung đề (${blueprintDurationMinutes} phút). Hãy chỉnh giờ ở Bước 2.`
                          : (distributeDisabledReason ?? missingPapersReason)
                const cardBlockerNote = canPublish
                  ? (publishDisabledReason ?? distributeDisabledReason)
                  : canDistribute
                    ? distributeDisabledReason
                    : undefined
                return (
                  <article
                    key={shift.id}
                    className={cn(
                      eoUi.subCard,
                      'flex flex-col justify-between p-4',
                      isTooShort
                        ? eoUi.focusDanger
                        : canPublish && !publishDisabledReason
                          ? eoUi.focusReady
                          : undefined,
                    )}
                  >
                    <div>
                      <div className="flex items-start justify-between gap-3">
                        <RoomCardHeading shift={shift} onView={setRoomInfoId} />
                        <div className="flex shrink-0 flex-col items-end gap-1">
                          <span className={statusMeta.chipClass}>{statusMeta.label}</span>
                          {isPublished ? <span className={eoUi.pillSuccess}>Đề đã mở</span> : null}
                          {shiftPendingSyncById[shift.id]?.ticketCount ? (
                            <span className={eoUi.pillWarning}>
                              {shiftPendingSyncById[shift.id].ticketCount} SV chờ đồng bộ Kiosk
                            </span>
                          ) : null}
                          {shiftDlqCountById[shift.id] ? (
                            <span className={eoUi.pillDanger}>
                              {shiftDlqCountById[shift.id]} lỗi chấm DLQ
                            </span>
                          ) : null}
                          {normalizedStatus === 'completed' ? (
                            <span
                              className={
                                shift.isGradesPublished ? eoUi.pillSuccess : eoUi.pillNeutral
                              }
                            >
                              {shift.isGradesPublished ? 'Đã công bố điểm' : 'Chưa công bố điểm'}
                            </span>
                          ) : null}
                          {!isPublished && hasAllPapersDistributed && paperStatus ? (
                            <span className={eoUi.pillSuccess}>
                              Đã phát đủ đề ({paperStatus.assignedPapers}/{paperStatus.totalSeats})
                            </span>
                          ) : !isPublished && hasUnassignedPapers && paperStatus ? (
                            <span className={eoUi.pillWarning}>
                              Chưa phát đủ đề ({paperStatus.assignedPapers}/{paperStatus.totalSeats})
                            </span>
                          ) : null}
                          {isTooShort ? (
                            <span className={eoUi.pillDanger}>
                              Ngắn hơn Khung ({blueprintDurationMinutes}p)
                            </span>
                          ) : null}
                        </div>
                      </div>
                    </div>

                    <div
                      data-row-click-ignore="true"
                      className="mt-4 space-y-2 border-t border-[#E2EEF7] pt-3"
                    >
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          onClick={() => setRoomStudentsShiftId(shift.id)}
                          className={cn(eoUi.btnOutline, 'h-9 px-3 text-xs')}
                        >
                          {canAddMoreStudents ? (
                            <UserPlus className="size-3.5" />
                          ) : (
                            <UsersRound className="size-3.5" />
                          )}
                          {canAddMoreStudents
                            ? `+ Thêm SV (${capacity.assignedTicketsCount})`
                            : `Danh sách SV (${capacity.assignedTicketsCount})`}
                        </button>
                        {canDistribute ? (
                          <button
                            type="button"
                            disabled={
                              distributingShiftId === shift.id || Boolean(distributeDisabledReason)
                            }
                            title={distributeDisabledReason}
                            onClick={() => void executeDistributeTickets(shift)}
                            className={cn(
                              hasUnassignedPapers && !distributeDisabledReason
                                ? eoUi.btnPrimary
                                : eoUi.btnOutline,
                              'h-9 px-3 text-xs',
                            )}
                          >
                            {distributingShiftId === shift.id ? (
                              <LoaderCircle className="size-3.5 animate-spin" />
                            ) : (
                              <Shuffle className="size-3.5" />
                            )}
                            Phát bộ đề
                          </button>
                        ) : null}
                        {canPublish ? (
                          <button
                            type="button"
                            onClick={() => setConfirmPublishShift(shift)}
                            disabled={
                              publishBusy ||
                              distributingShiftId === shift.id ||
                              Boolean(publishDisabledReason)
                            }
                            title={publishDisabledReason}
                            className={cn(eoUi.btnPrimary, 'h-9 px-3 text-xs')}
                          >
                            <CheckCircle2 className="size-3.5" /> Mở đề thi
                          </button>
                        ) : null}
                        {normalizedStatus !== 'cancelled' &&
                        !shift.isGradesPublished &&
                        typeof officialExamService.reassignShiftStaff === 'function' ? (
                          <button
                            type="button"
                            onClick={() =>
                              setReassignStaffTarget({
                                shiftId: shift.id,
                                shiftName: shift.shiftName,
                                roomLab: shift.roomLab,
                                shiftStatus: shift.status,
                                courseId: session?.courseId,
                                semesterId: session?.semesterId,
                                startTime: shift.startTime,
                                endTime: shift.endTime,
                                proctorUserId: shift.proctorUserId,
                                proctorName: shift.proctorName,
                                examinerUserId: shift.examinerUserId,
                                examinerName: shift.examinerName,
                              })
                            }
                            className={cn(eoUi.btnOutline, 'h-9 px-3 text-xs')}
                          >
                            <UserCog className="size-4" />{' '}
                            {normalizedStatus === 'completed'
                              ? 'Đổi giám khảo hậu kiểm'
                              : 'Đổi Giám thị / Giám khảo'}
                          </button>
                        ) : null}
                      </div>
                      {cardBlockerNote ? (
                        <p className="rounded-xl border border-amber-500/30 bg-[#FFF7E6] px-3 py-1.5 text-[11px] font-medium text-[#8A5307]">
                          {cardBlockerNote}
                        </p>
                      ) : null}
                    </div>
                  </article>
                )
              })}
              <CancelledRoomHistory cancelledShifts={cancelledShifts} />
              {loading && shifts.length === 0 ? (
                <div className="col-span-full flex items-center justify-center gap-2 py-8 text-sm font-medium text-[#314C70]">
                  <LoaderCircle className="size-4 animate-spin text-[#1C4D8D]" aria-hidden="true" />
                  Đang tải danh sách phòng thi…
                </div>
              ) : !loading && activeShifts.length === 0 ? (
                <div className="col-span-full">
                  <EmptyState
                    compact
                    icon={Shuffle}
                    title={cancelledShifts.length > 0 ? 'Không còn phòng đang hoạt động' : 'Chưa có phòng thi để phân bổ'}
                    description={
                      cancelledShifts.length > 0
                        ? 'Các phòng đã hủy được lưu trong mục lịch sử ở trên.'
                        : 'Hãy tạo ca và phòng thi ở Bước 2 trước khi phân bổ sinh viên và phát đề.'
                    }
                  />
                </div>
              ) : null}
            </div>
          </section>
        ) : null}

        {activeStep === 5 ? (
          <div className="space-y-5">
            {unallocatedCount > 0 ? (
              <div
                role="status"
                className={cn(
                  eoUi.focusWarn,
                  'flex flex-wrap items-center justify-between gap-3 rounded-2xl border px-4 py-3 text-xs font-medium text-[#8A5307]',
                )}
              >
                <span className="inline-flex min-w-0 flex-1 items-start gap-2">
                  <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                  <span>
                    Còn <strong>{unallocatedCount} thí sinh chưa được xếp phòng</strong> — đợt thi
                    sẽ giữ trạng thái mở cho đến khi xếp phòng bổ sung ở Bước 4 hoặc gỡ khỏi danh
                    sách chờ ở Bước 1.
                  </span>
                </span>
                <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setActiveStep(4)}
                    className={cn(eoUi.btnOutline, 'h-8 px-3 text-xs')}
                  >
                    Về Bước 4 · Phân bổ
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveStep(1)}
                    className={cn(eoUi.btnOutline, 'h-8 px-3 text-xs')}
                  >
                    Về Bước 1 · DSSV
                  </button>
                </div>
              </div>
            ) : null}

            {pendingSyncSummary.ticketCount > 0 ? (
              <div
                role="status"
                className={cn(
                  eoUi.focusWarn,
                  'flex flex-wrap items-center justify-between gap-3 rounded-2xl border px-4 py-3 text-xs font-medium text-[#8A5307]',
                )}
              >
                <span className="inline-flex min-w-0 flex-1 items-start gap-2">
                  <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                  <span>
                    Có <strong>{pendingSyncSummary.ticketCount} thí sinh</strong> tại{' '}
                    <strong>{pendingSyncSummary.shiftCount} phòng</strong> đang còn bài thi chưa
                    đồng bộ xong từ Kiosk
                    {pendingSyncSummary.pendingAnswersCount > 0
                      ? ` (${pendingSyncSummary.pendingAnswersCount} câu chờ tải lên)`
                      : ''}
                    . Vui lòng kiểm tra màn Giám sát trước khi chốt và công bố điểm.
                  </span>
                </span>
              </div>
            ) : null}

            {unresolvedDlqTasks.length > 0 ? (
              <div
                role="alert"
                className={cn(
                  eoUi.focusDanger,
                  'flex flex-wrap items-center justify-between gap-3 rounded-2xl border px-4 py-3 text-xs font-medium text-[#B8344B]',
                )}
              >
                <span className="inline-flex min-w-0 flex-1 items-start gap-2">
                  <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                  <span>
                    Phát hiện{' '}
                    <strong>
                      {unresolvedDlqTasks.length} tác vụ chấm điểm lỗi (DLQ · OFFICIAL_EXAM)
                    </strong>{' '}
                    chưa được xử lý trong đợt thi này — cần chạy lại hoặc xử lý tại hàng đợi DLQ
                    trước khi công bố điểm.
                  </span>
                </span>
                <Link
                  to="/examination-officer/dlq"
                  className={cn(eoUi.btnDangerSoft, 'h-8 shrink-0 px-3 text-xs')}
                >
                  Mở hàng đợi DLQ
                </Link>
              </div>
            ) : null}

            <section className={eoUi.card}>
              <div className={eoUi.cardHeader}>
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className={eoUi.cardTitle}>Bước 5 · Điều khiển &amp; Giám sát trực tiếp</h2>
                  <span className={eoUi.pillBrand}>
                    {stepStats.publishedCount}/{activeShifts.length} đã mở đề
                  </span>
                </div>
              </div>
              <div className="grid gap-3.5 p-5 md:grid-cols-2">
                {activeShifts.map((shift) => {
                  const isPublished = Boolean(shift.isExamPublished)
                  const statusMeta = getShiftStatusMeta(shift.status)
                  const normalizedStatus = (shift.status || 'scheduled').trim().toLowerCase()
                  const shiftEndMs = Date.parse(shift.endTime)
                  const hasShiftEnded = Number.isFinite(shiftEndMs) && shiftEndMs <= referenceNowMs
                  const canQuickStart =
                    typeof officialExamService.updateShiftStatus === 'function' &&
                    isPublished &&
                    normalizedStatus === 'scheduled'
                  const canQuickComplete =
                    typeof officialExamService.updateShiftStatus === 'function' &&
                    normalizedStatus === 'in_progress'
                  const canChangeStatus =
                    typeof officialExamService.updateShiftStatus === 'function' &&
                    (normalizedStatus === 'scheduled' || normalizedStatus === 'in_progress')
                  const earlyStartReason = canQuickStart
                    ? getEarlyStartBlockReason(shift, referenceNowMs)
                    : undefined
                  const quickStartDisabledReason = hasShiftEnded
                    ? 'Ca thi đã quá giờ kết thúc dự kiến nên không thể bắt đầu.'
                    : earlyStartReason
                  const closeBlockReason = canQuickComplete
                    ? shiftCloseBlockById[shift.id] || undefined
                    : undefined
                  const autoStartHint =
                    isPublished && normalizedStatus === 'scheduled' && !hasShiftEnded
                      ? getAutoStartScheduleHint(shift)
                      : undefined
                  const step5BlockerNote = canQuickStart
                    ? quickStartDisabledReason
                    : canQuickComplete
                      ? closeBlockReason
                      : undefined
                  return (
                    <article
                      key={shift.id}
                      onClick={(event) => {
                        if (shouldIgnoreRowClick(event)) return
                        navigate(`/examination-officer/monitor/${shift.id}`)
                      }}
                      className={cn(
                        eoUi.subCardInteractive,
                        'flex cursor-pointer flex-col justify-between p-4',
                        normalizedStatus === 'in_progress' && eoUi.focusReady,
                      )}
                    >
                      <div className="flex items-start justify-between gap-3">
                        <RoomCardHeading shift={shift} onView={setRoomInfoId} />
                        <div className="flex shrink-0 flex-col items-end gap-1">
                          <span className={statusMeta.chipClass}>{statusMeta.label}</span>
                          {isPublished ? <span className={eoUi.pillSuccess}>Đề đã mở</span> : null}
                          {shiftPendingSyncById[shift.id]?.ticketCount ? (
                            <span className={eoUi.pillWarning}>
                              {shiftPendingSyncById[shift.id].ticketCount} SV chờ đồng bộ Kiosk
                            </span>
                          ) : null}
                          {shiftDlqCountById[shift.id] ? (
                            <span className={eoUi.pillDanger}>
                              {shiftDlqCountById[shift.id]} lỗi chấm DLQ
                            </span>
                          ) : null}
                          {normalizedStatus === 'completed' ? (
                            <span
                              className={
                                shift.isGradesPublished ? eoUi.pillSuccess : eoUi.pillNeutral
                              }
                            >
                              {shift.isGradesPublished ? 'Đã công bố điểm' : 'Chưa công bố điểm'}
                            </span>
                          ) : null}
                        </div>
                      </div>

                      <div
                        data-row-click-ignore="true"
                        className="mt-4 space-y-2 border-t border-[#4988C4]/15 pt-3"
                      >
                        <div className="flex flex-wrap gap-2">
                        {canQuickStart ? (
                          <button
                            type="button"
                            onClick={() =>
                              setQuickStatusTarget({ shift, nextStatus: 'in_progress' })
                            }
                            disabled={statusBusy || Boolean(quickStartDisabledReason)}
                            title={quickStartDisabledReason}
                            className={cn(eoUi.btnPrimary, 'h-9 px-3 text-xs')}
                          >
                            <Play className="size-4" /> Bắt đầu ca
                          </button>
                        ) : null}
                        {canQuickComplete ? (
                          <button
                            type="button"
                            onClick={() =>
                              setQuickStatusTarget({ shift, nextStatus: 'completed' })
                            }
                            disabled={statusBusy || Boolean(closeBlockReason)}
                            title={closeBlockReason}
                            className={cn(eoUi.btnOutline, 'h-9 px-3 text-xs')}
                          >
                            <CheckCircle2 className="size-4" /> Kết thúc ca
                          </button>
                        ) : null}
                        {canChangeStatus ? (
                          <button
                            type="button"
                            onClick={() => {
                              const allowed = getAllowedNextShiftStatuses(shift, referenceNowMs)
                              const startBlocked = Boolean(
                                getStatusModalStartBlockReason(shift, referenceNowMs),
                              )
                              const preferred: OfficialShiftStatusValue =
                                normalizedStatus === 'in_progress' && closeBlockReason
                                  ? 'cancelled'
                                  : normalizedStatus === 'scheduled' && startBlocked
                                    ? 'cancelled'
                                    : isPublished
                                      ? 'cancelled'
                                      : 'in_progress'
                              setStatusShift(shift)
                              setStatusModalError('')
                              setNextShiftStatus(
                                allowed.some((opt) => opt.value === preferred)
                                  ? preferred
                                  : (allowed[0]?.value ?? 'cancelled'),
                              )
                            }}
                            className={cn(eoUi.btnOutline, 'h-9 px-3 text-xs')}
                          >
                            Đổi trạng thái
                          </button>
                        ) : null}
                        {normalizedStatus !== 'cancelled' &&
                        !shift.isGradesPublished &&
                        typeof officialExamService.reassignShiftStaff === 'function' ? (
                          <button
                            type="button"
                            onClick={() =>
                              setReassignStaffTarget({
                                shiftId: shift.id,
                                shiftName: shift.shiftName,
                                roomLab: shift.roomLab,
                                shiftStatus: shift.status,
                                courseId: session?.courseId,
                                semesterId: session?.semesterId,
                                startTime: shift.startTime,
                                endTime: shift.endTime,
                                proctorUserId: shift.proctorUserId,
                                proctorName: shift.proctorName,
                                examinerUserId: shift.examinerUserId,
                                examinerName: shift.examinerName,
                              })
                            }
                            className={cn(eoUi.btnOutline, 'h-9 px-3 text-xs')}
                          >
                            <UserCog className="size-4" />{' '}
                            {normalizedStatus === 'completed'
                              ? 'Đổi giám khảo hậu kiểm'
                              : 'Đổi Giám thị / Giám khảo'}
                          </button>
                        ) : null}
                        <Link
                          to={`/examination-officer/monitor/${shift.id}`}
                          className={cn(
                            normalizedStatus === 'in_progress' ? eoUi.btnPrimary : eoUi.btnOutline,
                            'h-9 px-3 text-xs',
                          )}
                        >
                          <ScanSearch className="size-4" />{' '}
                          {normalizedStatus === 'in_progress'
                            ? 'Giám sát trực tiếp'
                            : normalizedStatus === 'scheduled'
                              ? 'Xem phòng thi'
                              : 'Xem chi tiết phòng thi'}
                        </Link>
                        </div>
                        {autoStartHint ? (
                          <p className="rounded-xl border border-sky-200/80 bg-[#F0F7FF] px-3 py-1.5 text-[11px] font-medium text-[#1E3A5F]">
                            {autoStartHint}
                          </p>
                        ) : null}
                        {step5BlockerNote && !autoStartHint ? (
                          <p className="rounded-xl border border-amber-500/30 bg-[#FFF7E6] px-3 py-1.5 text-[11px] font-medium text-[#8A5307]">
                            {step5BlockerNote}
                          </p>
                        ) : null}
                      </div>
                    </article>
                  )
                })}
                {loading && shifts.length === 0 ? (
                  <div className="col-span-full flex items-center justify-center gap-2 py-8 text-sm font-medium text-[#314C70]">
                    <LoaderCircle className="size-4 animate-spin text-[#1C4D8D]" aria-hidden="true" />
                    Đang tải danh sách ca thi…
                  </div>
                ) : !loading && activeShifts.length === 0 ? (
                  <div className="col-span-full">
                    <EmptyState
                      compact
                      icon={ScanSearch}
                      title={cancelledShifts.length ? 'Không còn phòng thi để giám sát' : 'Chưa có ca thi nào để giám sát'}
                      description={cancelledShifts.length
                        ? 'Mở lịch sử bên dưới để xem chi tiết từng phòng đã hủy.'
                        : 'Hoàn thành Bước 2 → Bước 4 để bắt đầu và giám sát ca thi.'}
                    />
                  </div>
                ) : null}
                <CancelledRoomHistory cancelledShifts={cancelledShifts} showDetails />
              </div>
            </section>

            <section className={eoUi.card}>
              <div className={eoUi.cardHeader}>
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className={eoUi.cardTitle}>Công bố điểm &amp; Xuất biên bản</h2>
                  <span className={eoUi.pillBrand}>
                    {stepStats.gradesPublishedCount}/{activeShifts.length} đã công bố
                  </span>
                </div>
                <p className={eoUi.cardHint}>
                  Theo dõi tiến độ từng ca thi và mở màn hình công bố điểm chính thức (khóa điểm một chiều).
                </p>
              </div>
              {loading && shifts.length === 0 ? (
                <div className="flex items-center justify-center gap-2 p-6 text-sm font-medium text-[#314C70]">
                  <LoaderCircle className="size-4 animate-spin text-[#1C4D8D]" aria-hidden="true" />
                  Đang tải trạng thái công bố điểm…
                </div>
              ) : activeShifts.length === 0 && !loading ? (
                <div className="p-5">
                  <EmptyState
                    compact
                    icon={FileBarChart2}
                    title={cancelledShifts.length ? 'Không còn phòng thi để công bố điểm' : 'Chưa có ca thi nào'}
                    description="Tạo phòng thi và hoàn thành ca thi trước khi công bố điểm."
                  />
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[740px] text-left text-sm">
                    <thead className={eoUi.tableHead}>
                      <tr>
                        <th className="px-4 py-3">Ca thi &amp; Phòng</th>
                        <th className="px-4 py-3 whitespace-nowrap">Thời gian</th>
                        <th className="px-4 py-3 whitespace-nowrap">Sĩ số</th>
                        <th className="px-4 py-3 whitespace-nowrap">Trạng thái ca</th>
                        <th className="px-4 py-3 whitespace-nowrap">Công bố điểm</th>
                        <th className="w-px px-4 py-3 text-left whitespace-nowrap">Thao tác</th>
                      </tr>
                    </thead>
                    <tbody className={eoUi.tableBody}>
                      {activeShifts.map((shift) => {
                        const statusMeta = getShiftStatusMeta(shift.status)
                        const normalizedStatus = (shift.status || 'scheduled').trim().toLowerCase()
                        const isGradesPublished = Boolean(shift.isGradesPublished)
                        const canOpenGradePublication =
                          isGradesPublished || normalizedStatus === 'completed'
                        const gradeActionDisabledReason =
                          normalizedStatus === 'in_progress'
                            ? 'Cần kết thúc ca thi trước khi công bố điểm.'
                            : 'Ca thi chưa bắt đầu hoặc chưa kết thúc.'
                        return (
                          <tr
                            key={shift.id}
                            onClick={(event) => {
                              if (!canOpenGradePublication || shouldIgnoreRowClick(event)) return
                              navigate(`/examination-officer/grades/${shift.id}`)
                            }}
                            className={cn(
                              eoUi.tableRow,
                              canOpenGradePublication && 'cursor-pointer',
                            )}
                          >
                            <td className="px-4 py-3">
                              <strong className="block font-semibold text-[#0F2854]">
                                {shift.shiftName || shift.id}
                              </strong>
                              <span className="text-xs text-[#526D8F]">
                                {formatRoomLabLabel(shift.roomLab)}
                              </span>
                            </td>
                            <td className="px-4 py-3 whitespace-nowrap text-xs text-[#314C70] tabular-nums">
                              {formatEoTimeRange(shift.startTime, shift.endTime)}
                            </td>
                            <td className="px-4 py-3 whitespace-nowrap font-semibold text-[#0F2854] tabular-nums">
                              {shift.assignedTicketsCount ?? 0}/{shift.maxSeats ?? 24} SV
                            </td>
                            <td className="px-4 py-3 whitespace-nowrap">
                              <span className={statusMeta.chipClass}>{statusMeta.label}</span>
                            </td>
                            <td className="px-4 py-3 whitespace-nowrap">
                              {isGradesPublished ? (
                                <div>
                                  <span className={eoUi.pillSuccess}>Đã công bố</span>
                                  {shift.gradesPublishedAt ? (
                                    <span className="mt-1 block text-[11px] text-[#526D8F] tabular-nums">
                                      {formatEoDateTime(shift.gradesPublishedAt)}
                                    </span>
                                  ) : null}
                                </div>
                              ) : (
                                <span className={eoUi.pillNeutral}>Chưa công bố</span>
                              )}
                            </td>
                            <td data-row-click-ignore="true" className="px-4 py-3 text-right whitespace-nowrap">
                              {canOpenGradePublication ? (
                                <Link
                                  to={`/examination-officer/grades/${shift.id}`}
                                  className={cn(
                                    isGradesPublished ? eoUi.btnOutline : eoUi.btnPrimary,
                                    'h-9 shrink-0 px-3 text-xs whitespace-nowrap',
                                  )}
                                >
                                  <FileBarChart2 className="size-4 shrink-0" />
                                  {isGradesPublished ? 'Xem bảng điểm' : shift.gradingFinalizedAt ? 'Công bố điểm' : 'Xem tiến độ'}
                                </Link>
                              ) : (
                                <button
                                  type="button"
                                  disabled
                                  title={gradeActionDisabledReason}
                                  className={cn(eoUi.btnOutline, 'h-9 shrink-0 px-3 text-xs whitespace-nowrap')}
                                >
                                  <FileBarChart2 className="size-4 shrink-0" />
                                  Công bố điểm
                                </button>
                              )}
                            </td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          </div>
        ) : null}
        </div>
        </fieldset>

        {reorganizeTarget && !isSetupReadOnly ? (
          <ReorganizeShiftDialog
            key={`${reorganizeTarget.operation}-${reorganizeTarget.sourceShiftIds.join(',')}`}
            open
            sessionId={sessionId}
            shifts={shifts}
            initialOperation={reorganizeTarget.operation}
            initialSourceShiftIds={reorganizeTarget.sourceShiftIds}
            blueprintDurationMinutes={blueprintDurationMinutes}
            requiredBlueprintDurationMinutes={requiredBlueprintDurationMinutes}
            semesterBounds={semesterBounds}
            proctors={proctors}
            examiners={examiners}
            busySchedules={busySchedules}
            onClose={() => setReorganizeTarget(null)}
            onCompleted={async (result, movedRoomId) => {
              movedRoomRef.current = movedRoomId
              setClearedTicketCount(result.clearedDraftPaperTicketCount)
              setRosterRefreshKey((current) => current + 1)
              await load()
            }}
          />
        ) : null}

        {infoRoom && (
          <RoomInfoDialog
            showPaperCodes={activeStep === 4}
            shift={infoRoom}
            course={[session?.courseCode, session?.courseName].filter(Boolean).join(' · ') || session?.title || ''}
            groupLabel={getShiftGroupName(infoRoom) || infoRoom.shiftName || '—'}
            onClose={() => setRoomInfoId(null)}
          />
        )}
        <RoomStudentsModal
          open={Boolean(roomStudentsShiftId && shifts.some((s) => s.id === roomStudentsShiftId))}
          sessionId={sessionId}
          shift={shifts.find((s) => s.id === roomStudentsShiftId) ?? null}
          shifts={shifts}
          onClose={() => setRoomStudentsShiftId(null)}
          onChanged={async () => {
            setRosterRefreshKey((current) => current + 1)
            await load()
          }}
        />

        {showBatchShiftModal && !isSetupReadOnly ? (
          <BatchShiftCreatorModal
            open
            sessionId={sessionId}
            contextLabel={
              [
                session?.courseCode || session?.courseName || session?.title,
                activeSemesterLabel,
                `${activeAttemptLabel} (${activeAttemptType})`,
              ]
                .filter(Boolean)
                .join(' · ')
            }
            defaultExamDate={session?.examDate}
            recommendedRooms={
              estimate?.recommendedAdditionalRooms || estimate?.recommendedTotalRooms || 1
            }
            blueprintDurationMinutes={blueprintDurationMinutes}
            requiredBlueprintDurationMinutes={requiredBlueprintDurationMinutes}
            unallocatedStudentCount={Math.max(
              0,
              estimate?.unallocatedStudentCount ??
                stepStats.candidateCount - stepStats.allocatedCount,
            )}
            proctors={proctors}
            examiners={examiners}
            existingShifts={shifts}
            handedOverExamSetCount={handedOverCount}
            semesterBounds={semesterBounds}
            busySchedules={busySchedules}
            selectedGroup={roomTargetGroupKey && selectedShiftGroup?.key === roomTargetGroupKey
              ? {
                  key: selectedShiftGroup.key,
                  name: selectedShiftGroup.name,
                  startTime: selectedShiftGroup.startTime,
                  endTime: selectedShiftGroup.endTime,
                }
              : undefined}
            onClose={() => {
              setShowBatchShiftModal(false)
              setRoomTargetGroupKey(null)
            }}
            onCreated={async (groupName, createdShifts) => {
              const createdGroupKey = groupExamShifts(createdShifts).find(
                (group) => group.name === groupName,
              )?.key
              if (createdGroupKey) setSelectedGroupKey(createdGroupKey)
              setRosterRefreshKey((current) => current + 1)
              await load()
            }}
          />
        ) : null}

        {showAutoAllocateModal && !isSetupReadOnly ? (
          <AutoAllocateWizardDialog
            open
            sessionId={sessionId}
            mode={distributionMode}
            shifts={shifts}
            estimate={estimate}
            onClose={() => setShowAutoAllocateModal(false)}
            onAllocated={async () => {
              setRosterRefreshKey((current) => current + 1)
              await load()
            }}
          />
        ) : null}

        {confirmPublishShift && !isSetupReadOnly ? (
          <ConfirmDialog
            variant="calm"
            tone="warning"
            eyebrow="MỞ ĐỀ THI CHO PHÒNG"
            title="Mở đề thi cho ca thi này?"
            message={`Sau khi mở đề cho ${confirmPublishShift.shiftName || confirmPublishShift.id} (${formatRoomLabLabel(confirmPublishShift.roomLab)}), thí sinh sẽ tải được đề thi khi ca thi chuyển sang trạng thái đang diễn ra.`}
            confirmLabel="Xác nhận mở đề"
            cancelLabel="Hủy"
            pending={publishBusy}
            onConfirm={() => void executePublishShift()}
            onCancel={() => !publishBusy && setConfirmPublishShift(null)}
          />
        ) : null}

        {unpublishShiftTarget && !isSetupReadOnly ? (
          <ConfirmDialog
            variant="calm"
            tone="warning"
            eyebrow="THU HỒI MỞ ĐỀ · CA CHƯA BẮT ĐẦU"
            title={`Thu hồi mở đề tại ${formatRoomLabLabel(unpublishShiftTarget.roomLab)}?`}
            message="Thao tác chỉ thành công khi ca vẫn ở trạng thái Đã lên lịch và chưa có vé nào điểm danh, gắn thiết bị hoặc tải gói đề. Hệ thống sẽ kiểm tra lại điều kiện trước khi lưu."
            confirmLabel="Thu hồi mở đề"
            cancelLabel="Giữ nguyên"
            pending={unpublishBusy}
            onConfirm={() => void executeUnpublishShift()}
            onCancel={() => !unpublishBusy && setUnpublishShiftTarget(null)}
          />
        ) : null}

        {quickStatusTarget && canMutateActiveSetup ? (() => {
          const endMs = quickStatusTarget.shift.endTime
            ? Date.parse(quickStatusTarget.shift.endTime)
            : Number.NaN
          const remainingMinutes =
            quickStatusTarget.nextStatus === 'completed' &&
            Number.isFinite(endMs) &&
            endMs > referenceNowMs
              ? Math.ceil((endMs - referenceNowMs) / 60_000)
              : 0
          const isEarlyClose = remainingMinutes > 0
          return (
            <ConfirmDialog
              variant="calm"
              tone={
                quickStatusTarget.nextStatus === 'in_progress'
                  ? 'info'
                  : isEarlyClose
                    ? 'danger'
                    : 'warning'
              }
              eyebrow={
                quickStatusTarget.nextStatus === 'in_progress'
                  ? 'BẮT ĐẦU CA THI'
                  : isEarlyClose
                    ? 'CẢNH BÁO KẾT THÚC CA SỚM'
                    : 'KẾT THÚC CA THI'
              }
              title={
                quickStatusTarget.nextStatus === 'in_progress'
                  ? 'Bắt đầu ca thi ngay bây giờ?'
                  : isEarlyClose
                    ? 'Kết thúc ca thi trước giờ quy định?'
                    : 'Kết thúc ca thi này?'
              }
              message={
                quickStatusTarget.nextStatus === 'in_progress'
                  ? `Chuyển ${quickStatusTarget.shift.shiftName || quickStatusTarget.shift.id} (${formatRoomLabLabel(quickStatusTarget.shift.roomLab)}) sang trạng thái Đang diễn ra để thí sinh có thể bắt đầu làm bài.`
                  : isEarlyClose
                    ? `${quickStatusTarget.shift.shiftName || quickStatusTarget.shift.id} (${formatRoomLabLabel(quickStatusTarget.shift.roomLab)}) vẫn còn khoảng ${remainingMinutes} phút mới hết giờ thi. Thao tác này sẽ lập tức ép nộp bài toàn bộ thí sinh đang thi (các câu chưa trả lời sẽ tính 0 điểm) và không thể mở lại ca thi.`
                    : `Chuyển ${quickStatusTarget.shift.shiftName || quickStatusTarget.shift.id} (${formatRoomLabLabel(quickStatusTarget.shift.roomLab)}) sang trạng thái Đã kết thúc. Sau khi kết thúc sẽ không thể mở lại ca thi.`
              }
              confirmLabel={
                quickStatusTarget.nextStatus === 'in_progress'
                  ? 'Xác nhận bắt đầu ca'
                  : 'Xác nhận kết thúc ca'
              }
              cancelLabel="Hủy"
              pending={statusBusy}
              onConfirm={() => void executeQuickShiftStatus()}
              onCancel={() => !statusBusy && setQuickStatusTarget(null)}
            />
          )
        })() : null}

        {cancelRoomTarget && !isSetupReadOnly ? (
          <FormDialog
            open
            align="center"
            size="sm"
            variant="calm"
            icon={Ban}
            eyebrow={cancelRoomMode === 'system-fault' ? 'HỦY PHÒNG DO SỰ CỐ HỆ THỐNG' : 'HỦY PHÒNG THI & LƯU VẾT'}
            title={`Hủy phòng ${formatRoomLabLabel(cancelRoomTarget.roomLab)} · ${cancelRoomTarget.shiftName || cancelRoomTarget.id}?`}
            busy={statusBusy}
            onClose={() => {
              if (!statusBusy) {
                setCancelRoomTarget(null)
                setCancelRoomReason('')
                setCancelRoomError('')
              }
            }}
            footer={
              <DialogFooter variant="calm">
                <button
                  type="button"
                  disabled={statusBusy}
                  onClick={() => {
                    setCancelRoomTarget(null)
                    setCancelRoomReason('')
                    setCancelRoomError('')
                  }}
                  className={eoUi.btnOutline}
                >
                  Đóng
                </button>
                <button
                  type="submit"
                  form="detail-cancel-room-reason-form"
                  disabled={
                    statusBusy ||
                    !cancelRoomReason.trim() ||
                    (cancelRoomMode === 'system-fault' && cancelRoomReason.trim().length < 15)
                  }
                  className={eoUi.btnDanger}
                >
                  {statusBusy ? <LoaderCircle className="size-4 animate-spin" /> : null}
                  {cancelRoomMode === 'system-fault' ? 'Xác nhận hủy do sự cố' : 'Xác nhận hủy phòng thi'}
                </button>
              </DialogFooter>
            }
          >
            <form
              id="detail-cancel-room-reason-form"
              onSubmit={(event) => void executeCancelRoomWithReason(event)}
              className="space-y-3"
            >
              <p className="text-xs leading-5 text-[#416084]">
                {cancelRoomMode === 'system-fault' ? (
                  <>
                    Hệ thống sẽ hủy toàn bộ phòng, trả thí sinh về danh sách chờ và khóa bộ đề đã lộ
                    để không cấp lại. Thao tác bị từ chối nếu phòng đã có vé khóa điểm, đã công bố
                    điểm hoặc đã phát sinh đơn phúc khảo. Biên bản cần từ 15 đến 500 ký tự.
                  </>
                ) : (
                  <>
                    Phòng thi còn dưới 15 phút tới giờ bắt đầu (hoặc đã quá giờ dự kiến) nên hệ thống
                    sẽ chuyển sang trạng thái <strong>Đã hủy</strong> để lưu vết kiểm toán và thu hồi
                    các vé chưa sử dụng của phòng này.
                  </>
                )}
              </p>
              {cancelRoomError ? (
                <div
                  role="alert"
                  className={cn(
                    eoUi.focusDanger,
                    'flex items-start gap-2 rounded-xl border px-3.5 py-2.5 text-xs font-medium text-[#B8344B]',
                  )}
                >
                  <AlertTriangle className="mt-0.5 size-4 shrink-0" />
                  <span>{cancelRoomError}</span>
                </div>
              ) : null}
              <label
                htmlFor="detail-cancel-room-reason"
                className="grid gap-1.5 text-xs font-semibold text-[#223E66]"
              >
                {cancelRoomMode === 'system-fault' ? 'Biên bản sự cố *' : 'Lý do hủy phòng *'}
                <textarea
                  id="detail-cancel-room-reason"
                  rows={3}
                  minLength={cancelRoomMode === 'system-fault' ? 15 : undefined}
                  maxLength={500}
                  required
                  disabled={statusBusy}
                  placeholder={
                    cancelRoomMode === 'system-fault'
                      ? 'Mô tả sự cố diện rộng (tối thiểu 15 ký tự)…'
                      : 'Ví dụ: Sự cố phòng Lab sát giờ thi, chuyển dồn sang phòng dự phòng…'
                  }
                  className={eoUi.textareaField}
                  value={cancelRoomReason}
                  onChange={(event) => {
                    setCancelRoomReason(event.target.value)
                    if (cancelRoomError) setCancelRoomError('')
                  }}
                />
              </label>
            </form>
          </FormDialog>
        ) : null}

        {confirmDeleteShift && !isSetupReadOnly ? (
          <ConfirmDialog
            variant="calm"
            tone="danger"
            eyebrow={
              (confirmDeleteShift.assignedTicketsCount ?? 0) > 0
                ? 'XÓA PHÒNG THI & THU HỒI GHẾ'
                : 'XÓA PHÒNG THI CHƯA MỞ'
            }
            title={
              (confirmDeleteShift.assignedTicketsCount ?? 0) > 0
                ? 'Xóa phòng thi và thu hồi ghế đã xếp?'
                : 'Xóa phòng thi chưa mở?'
            }
            message={
              (confirmDeleteShift.assignedTicketsCount ?? 0) > 0
                ? `${formatRoomLabLabel(confirmDeleteShift.roomLab)} thuộc ${confirmDeleteShift.shiftName || confirmDeleteShift.id} đang có ${confirmDeleteShift.assignedTicketsCount} thí sinh được xếp ghế nhưng chưa mở đề. Xác nhận xóa phòng sẽ thu hồi toàn bộ ghế chưa sử dụng này về danh sách thí sinh chờ phân bổ lại (nếu có thí sinh đã điểm danh hoặc phát sinh bài làm, hệ thống sẽ tự chặn).`
                : `Bạn chắc chắn muốn xóa ${formatRoomLabLabel(confirmDeleteShift.roomLab)} thuộc ${confirmDeleteShift.shiftName || confirmDeleteShift.id}? Thao tác không thể hoàn tác.`
            }
            confirmLabel={
              (confirmDeleteShift.assignedTicketsCount ?? 0) > 0
                ? 'Thu hồi ghế & Xóa phòng'
                : 'Xác nhận xóa phòng'
            }
            cancelLabel="Hủy"
            pending={deleteBusy}
            onConfirm={() => void executeDeleteShift()}
            onCancel={() => !deleteBusy && setConfirmDeleteShift(null)}
          />
        ) : null}

        {confirmDeleteSession && session && !isSetupReadOnly ? (
          (() => {
            const importedCandidateCount =
              estimate?.importedCandidateCount ?? session.candidateCount ?? 0
            const draftShiftCount = activeShifts.length
            const deleteScopeSummary =
              draftShiftCount > 0 && importedCandidateCount > 0
                ? `Đợt thi đang có ${draftShiftCount} ca thi chưa mở đề và ${importedCandidateCount} thí sinh chưa xếp phòng (chưa có vé thi, bộ đề bàn giao hay phân công soạn đề). Xác nhận xóa vĩnh viễn đợt thi cùng các ca thi nháp và danh sách thí sinh này?`
                : draftShiftCount > 0
                  ? `Đợt thi đang có ${draftShiftCount} ca thi chưa mở đề (chưa có vé thi, bộ đề bàn giao hay phân công soạn đề). Xác nhận xóa vĩnh viễn đợt thi cùng các ca thi nháp này?`
                  : importedCandidateCount > 0
                    ? `Đợt thi chưa có ca thi, bộ đề bàn giao hay phân công soạn đề (hiện có ${importedCandidateCount} thí sinh chưa xếp phòng). Xác nhận xóa vĩnh viễn đợt thi và gỡ toàn bộ danh sách thí sinh này?`
                    : preparation
                      ? 'Đợt thi chưa có ca thi, thí sinh, bộ đề bàn giao hay phân công soạn đề (yêu cầu chuẩn bị đề chưa phân công sẽ được hủy theo). Xác nhận xóa vĩnh viễn đợt thi này?'
                      : 'Đợt thi chưa có ca thi, thí sinh hay bộ đề bàn giao. Xác nhận xóa vĩnh viễn đợt thi này?'
            return (
              <ConfirmDialog
                variant="calm"
                tone="danger"
                eyebrow="XÓA ĐỢT THI CHÍNH THỨC"
                title={`Xóa đợt thi “${sessionTitle}”?`}
                message={deleteScopeSummary}
                confirmLabel={
                  importedCandidateCount > 0
                    ? 'Xóa đợt thi & Dọn DSSV'
                    : 'Xác nhận xóa đợt thi'
                }
                cancelLabel="Hủy"
                pending={deleteSessionBusy}
                onConfirm={() => void executeDeleteSession()}
                onCancel={() => !deleteSessionBusy && setConfirmDeleteSession(false)}
              />
            )
          })()
        ) : null}

        {editingSessionOpen && session && !isSetupReadOnly ? (
          <FormDialog
            open
            align="center"
            size="sm"
            variant="calm"
            icon={Pencil}
            eyebrow="CẬP NHẬT ĐỢT THI"
            title="Chỉnh sửa thông tin đợt thi"
            busy={editSessionBusy}
            onClose={() => {
              if (!editSessionBusy) {
                setEditingSessionOpen(false)
                setEditSessionError('')
              }
            }}
            footer={
              <DialogFooter variant="calm" className="justify-end bg-white">
                <button
                  type="button"
                  className={eoUi.btnOutline}
                  disabled={editSessionBusy}
                  onClick={() => {
                    setEditingSessionOpen(false)
                    setEditSessionError('')
                  }}
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  form="edit-official-session-form"
                  disabled={editSessionBusy}
                  className={eoUi.btnPrimary}
                >
                  {editSessionBusy ? <LoaderCircle className="size-4 animate-spin" /> : null}
                  Lưu thay đổi
                </button>
              </DialogFooter>
            }
          >
            <form
              id="edit-official-session-form"
              onSubmit={(event) => void submitEditSession(event)}
              className="grid gap-3.5"
            >
              {editSessionError ? (
                <div
                  role="alert"
                  className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-700"
                >
                  {editSessionError}
                </div>
              ) : null}
              <label
                htmlFor="edit-session-title"
                className="grid gap-1.5 text-xs font-semibold text-[#223E66]"
              >
                Tên đợt thi *
                <input
                  id="edit-session-title"
                  type="text"
                  required
                  maxLength={255}
                  disabled={editSessionBusy}
                  className={eoUi.inputField}
                  value={editSessionTitle}
                  onChange={(event) => {
                    setEditSessionTitle(event.target.value)
                    if (editSessionError) setEditSessionError('')
                  }}
                />
              </label>
              <label
                htmlFor="edit-session-date"
                className="grid gap-1.5 text-xs font-semibold text-[#223E66]"
              >
                Ngày thi dự kiến *
                <input
                  id="edit-session-date"
                  type="date"
                  required
                  disabled={editSessionBusy}
                  className={eoUi.inputField}
                  value={editSessionDate}
                  onChange={(event) => {
                    setEditSessionDate(event.target.value)
                    if (editSessionError) setEditSessionError('')
                  }}
                />
              </label>
            </form>
          </FormDialog>
        ) : null}

        {statusShift && canMutateActiveSetup ? (
          <FormDialog
            open
            align="center"
            size="sm"
            variant="calm"
            icon={CalendarDays}
            eyebrow="TRẠNG THÁI CA THI"
            title="Chuyển trạng thái ca thi"
            busy={statusBusy}
            onClose={() => {
              if (!statusBusy) {
                setStatusShift(null)
                setStatusCancelReason('')
                setStatusModalError('')
              }
            }}
            footer={
              <DialogFooter variant="calm" className="justify-end bg-white">
                <button
                  type="button"
                  className={eoUi.btnOutline}
                  onClick={() => {
                    setStatusShift(null)
                    setStatusCancelReason('')
                    setStatusModalError('')
                  }}
                  disabled={statusBusy}
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  form="detail-shift-status-form"
                  disabled={
                    statusBusy ||
                    getAllowedNextShiftStatuses(statusShift, referenceNowMs).length === 0 ||
                    (nextShiftStatus === 'in_progress' &&
                      Boolean(getStatusModalStartBlockReason(statusShift, referenceNowMs))) ||
                    (nextShiftStatus === 'completed' &&
                      (statusShift.status ?? '').trim().toLowerCase() === 'in_progress' &&
                      Boolean(shiftCloseBlockById[statusShift.id])) ||
                    (nextShiftStatus === 'cancelled' && !statusCancelReason.trim())
                  }
                  className={eoUi.btnPrimary}
                >
                  {statusBusy ? <LoaderCircle className="size-4 animate-spin" /> : null}
                  Cập nhật trạng thái
                </button>
              </DialogFooter>
            }
          >
            <form
              id="detail-shift-status-form"
              onSubmit={executeUpdateShiftStatus}
              className="grid gap-3"
            >
              {statusModalError ? (
                <div
                  role="alert"
                  className={cn(
                    eoUi.focusDanger,
                    'rounded-xl border px-3.5 py-2.5 text-xs font-medium text-[#B8344B]',
                  )}
                >
                  {statusModalError}
                </div>
              ) : null}
              <p className="text-xs font-medium text-[#416084]">
                Ca thi: <strong className="font-semibold text-[#0F2854]">{statusShift.shiftName}</strong> (
                {formatRoomLabLabel(statusShift.roomLab)}) · Hiện tại:{' '}
                <strong className="font-semibold text-[#0F2854]">
                  {getShiftStatusMeta(statusShift.status).label}
                </strong>
              </p>
              {getStatusModalStartBlockReason(statusShift, referenceNowMs) ? (
                <div
                  role="status"
                  className={cn(
                    eoUi.focusWarn,
                    'rounded-xl border px-3.5 py-2.5 text-xs font-medium text-[#8A5307]',
                  )}
                >
                  {getStatusModalStartBlockReason(statusShift, referenceNowMs)}
                </div>
              ) : null}
              {(statusShift.status ?? '').trim().toLowerCase() === 'in_progress' &&
              shiftCloseBlockById[statusShift.id] ? (
                <div
                  role="status"
                  className={cn(
                    eoUi.focusWarn,
                    'rounded-xl border px-3.5 py-2.5 text-xs font-medium text-[#8A5307]',
                  )}
                >
                  {shiftCloseBlockById[statusShift.id]}
                </div>
              ) : null}
              <div className="grid gap-1.5 text-xs font-semibold text-[#223E66]">
                <span>Trạng thái mới *</span>
                <FilterDropMenu
                  id="next-shift-status"
                  label="Trạng thái mới"
                  value={nextShiftStatus}
                  disabled={statusBusy}
                  options={getAllowedNextShiftStatuses(statusShift, referenceNowMs).map((option) => ({
                    value: option.value,
                    label: option.label,
                    disabled:
                      (option.value === 'in_progress' &&
                        Boolean(getStatusModalStartBlockReason(statusShift, referenceNowMs))) ||
                      (option.value === 'completed' &&
                        (statusShift.status ?? '').trim().toLowerCase() === 'in_progress' &&
                        Boolean(shiftCloseBlockById[statusShift.id])),
                  }))}
                  onChange={(nextStatus) => {
                    setNextShiftStatus(nextStatus as OfficialShiftStatusValue)
                    if (statusModalError) setStatusModalError('')
                  }}
                  buttonClassName="h-10"
                  wrapOptions
                />
              </div>
              {nextShiftStatus === 'cancelled' ? (
                <label
                  className="grid gap-1.5 text-xs font-semibold text-[#223E66]"
                  htmlFor="status-modal-cancel-reason"
                >
                  Lý do hủy phòng *
                  <textarea
                    id="status-modal-cancel-reason"
                    rows={3}
                    maxLength={500}
                    required
                    disabled={statusBusy}
                    placeholder="Ví dụ: Sự cố phòng Lab sát giờ thi, chuyển dồn sang phòng dự phòng…"
                    className={eoUi.textareaField}
                    value={statusCancelReason}
                    onChange={(event) => {
                      setStatusCancelReason(event.target.value)
                      if (statusModalError) setStatusModalError('')
                    }}
                  />
                </label>
              ) : null}
            </form>
          </FormDialog>
        ) : null}

        {editingShift && !isSetupReadOnly ? (
          <FormDialog
            open
            align="center"
            size="md"
            variant="calm"
            eyebrow="CẬP NHẬT PHÒNG THI"
            title="Chỉnh sửa phòng và lịch"
            icon={CalendarDays}
            busy={editBusy}
            onClose={() => !editBusy && setEditingShift(null)}
            footer={
              <DialogFooter variant="calm" className="justify-end bg-white">
                <button
                  type="button"
                  className={eoUi.btnOutline}
                  onClick={() => setEditingShift(null)}
                  disabled={editBusy}
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  form="detail-update-shift-form"
                  disabled={editBusy}
                  className={eoUi.btnPrimary}
                >
                  {editBusy ? <LoaderCircle className="size-4 animate-spin" /> : null}
                  {editBusy ? 'Đang lưu…' : 'Lưu cập nhật phòng'}
                </button>
              </DialogFooter>
            }
          >
            <form
              id="detail-update-shift-form"
              noValidate
              onSubmit={submitEditShift}
              className="grid gap-3"
            >
              {editError ? (
                <div
                  ref={editErrorRef}
                  role="alert"
                  tabIndex={-1}
                  className={cn(
                    eoUi.focusDanger,
                    'rounded-xl border px-4 py-3 text-sm font-medium text-[#B8344B]',
                  )}
                >
                  {editError}
                </div>
              ) : null}
              <label
                className="grid gap-1.5 text-xs font-semibold text-[#223E66]"
                htmlFor="detail-edit-shift-room"
              >
                Tên phòng *
                <ExamRoomSelect
                  id="detail-edit-shift-room"
                  required
                  disabled={editBusy}
                  value={editRoomLab}
                  onChange={(nextRoom) => {
                    setEditRoomLab(nextRoom)
                    if (editError) setEditError('')
                  }}
                  existingRooms={existingRoomNames}
                  busyRoomKeys={editBusySchedule?.busyRoomKeys}
                  busyRoomLabels={editBusySchedule?.busyRoomLabels}
                />
              </label>
              <ShiftTimeRangePicker
                startId="detail-edit-start"
                endId="detail-edit-end"
                startLabel="Bắt đầu *"
                endLabel="Kết thúc *"
                startTime={editStartTime}
                endTime={editEndTime}
                originalStartTime={editingShift.startTime}
                originalEndTime={editingShift.endTime}
                semesterBounds={semesterBounds}
                mode="edit"
                hasPapers={editHasPapers}
                minDurationMinutes={45}
                recommendedDurationMinutes={blueprintDurationMinutes}
                requiredDurationMinutes={requiredBlueprintDurationMinutes}
                disabled={editBusy}
                onChange={(nextStart, nextEnd) => {
                  setEditStartTime(nextStart)
                  setEditEndTime(nextEnd)
                  if (editError) setEditError('')
                }}
              />
              {isSharedGroupEndTimeExtension ? (
                <div className="rounded-xl border border-sky-200 bg-sky-50 px-3 py-2.5 text-xs leading-5 text-[#24486E]">
                  Gia hạn giờ kết thúc sẽ đồng bộ cho {editingShiftGroupRoomCount} phòng cùng ca
                  {editingShiftGroupRoomLabels.length > 0
                    ? ` (${editingShiftGroupRoomLabels.join(', ')})`
                    : ''}
                  . Hệ thống sẽ kiểm tra lịch của từng phòng trước khi lưu.
                </div>
              ) : null}
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="grid min-w-0 gap-1.5 text-xs font-semibold text-[#223E66]">
                  <span>Giám thị *</span>
                  <FilterDropMenu
                    id="detail-edit-proctor"
                    label="Giám thị"
                    value={editProctorUserId}
                    options={[
                      { value: '', label: 'Chọn Giám thị' },
                      ...editProctorOptions.map((candidate) => ({
                        value: candidate.userId,
                        label: `${candidate.fullName}${candidate.detail ? ` · ${candidate.detail}` : ''}`,
                        description: editBusySchedule?.busyProctorIds.has(candidate.userId)
                          ? 'Bận ca khác hoặc cách dưới 15 phút'
                          : undefined,
                        disabled: candidate.userId === editExaminerUserId,
                      })),
                    ]}
                    onChange={(nextUserId) => {
                      setEditProctorUserId(nextUserId)
                      if (editError) setEditError('')
                    }}
                    buttonClassName="h-10"
                    wrapOptions
                  />
                  {editProctorUserId &&
                  editBusySchedule?.busyProctorLabels.get(editProctorUserId) ? (
                    <span className="flex items-center gap-1 text-[11px] font-semibold text-amber-800">
                      <AlertTriangle className="size-3 shrink-0" aria-hidden="true" />
                      Đang bận ca khác hoặc cách &lt; 15p (
                      {editBusySchedule.busyProctorLabels.get(editProctorUserId)})
                    </span>
                  ) : null}
                </div>
                <div className="grid min-w-0 gap-1.5 text-xs font-semibold text-[#223E66]">
                  <span>Giám khảo *</span>
                  <FilterDropMenu
                    id="detail-edit-examiner"
                    label="Giám khảo"
                    value={editExaminerUserId}
                    options={[
                      { value: '', label: 'Chọn Giám khảo' },
                      ...editExaminerOptions.map((candidate) => ({
                        value: candidate.userId,
                        label: `${candidate.fullName}${candidate.detail ? ` · ${candidate.detail}` : ''}`,
                        disabled: candidate.userId === editProctorUserId,
                      })),
                    ]}
                    onChange={(nextUserId) => {
                      setEditExaminerUserId(nextUserId)
                      if (editError) setEditError('')
                    }}
                    buttonClassName="h-10"
                    wrapOptions
                  />
                </div>
              </div>
              <label
                className="grid gap-1.5 text-xs font-semibold text-[#223E66]"
                htmlFor="detail-edit-max-seats"
              >
                Sức chứa tối đa *
                <input
                  id="detail-edit-max-seats"
                  type="number"
                  min={MIN_SHIFT_CAPACITY}
                  max={MAX_SHIFT_CAPACITY}
                  step={1}
                  className={eoUi.inputField}
                  value={editMaxSeats}
                  onChange={(event) => {
                    setEditMaxSeats(event.target.value)
                    if (editError) setEditError('')
                  }}
                />
                {editMaxSeats.trim() !== '' && editCapacityValidation.error ? (
                  <span role="alert" className="text-[11px] font-semibold text-[#B8344B]">
                    {editCapacityValidation.error}
                  </span>
                ) : editCapacityValidation.value !== null &&
                  editCapacityValidation.value > DEFAULT_SHIFT_CAPACITY ? (
                  <span className="flex items-center gap-1 text-[11px] font-medium text-amber-800">
                    <AlertTriangle className="size-3 shrink-0" aria-hidden="true" />
                    Vượt chuẩn {DEFAULT_SHIFT_CAPACITY} SV/phòng — kiểm tra lại số ghế thực tế
                    {distributionMode === 'SHARED_PER_SHIFT'
                      ? '.'
                      : distributionMode === 'UNIQUE_PER_STUDENT'
                        ? ' và nhu cầu bộ đề SE.'
                        : ' và nhu cầu bộ đề.'}
                  </span>
                ) : null}
              </label>
              {editCapacityValidation.value !== null &&
              (editingShift.assignedTicketsCount ?? 0) > editCapacityValidation.value ? (
                <label className="flex cursor-pointer items-start gap-2 rounded-xl border border-amber-300 bg-[#FFF7E6] px-3 py-2.5 text-xs font-semibold text-[#8A5307]">
                  <input
                    type="checkbox"
                    checked={editEvictOverflow}
                    disabled={editBusy}
                    onChange={(event) => {
                      setEditEvictOverflow(event.target.checked)
                      if (editError) setEditError('')
                    }}
                    className="mt-0.5 size-4 rounded border-amber-500 text-[#1C4D8D]"
                  />
                  <span>
                    Trả{' '}
                    {(editingShift.assignedTicketsCount ?? 0) - editCapacityValidation.value} sinh
                    viên dư về danh sách chờ khi giảm sức chứa
                  </span>
                </label>
              ) : null}
              <div className="grid gap-1.5 text-xs font-bold text-[#1E3A5F]">
                <span>Chính sách ảnh điểm danh</span>
                <FilterDropMenu
                  id="detail-edit-check-in-photo-policy"
                  label="Chính sách ảnh điểm danh"
                  value={editCheckInPhotoPolicy}
                  disabled={editBusy}
                  options={[
                    {
                      value: 'REQUIRED_WITH_PROCTOR_FALLBACK',
                      label: 'Bắt buộc ảnh, cho phép Giám thị đối chiếu trực tiếp',
                    },
                    {
                      value: 'REQUIRED_PHOTO_ONLY',
                      label: 'Bắt buộc ảnh, không cho phép bỏ qua',
                    },
                    { value: 'DISABLED', label: 'Tắt kiểm tra ảnh' },
                  ]}
                  onChange={(nextPolicy) => {
                    setEditCheckInPhotoPolicy(
                      nextPolicy as NonNullable<ExamShift['checkInPhotoPolicy']>,
                    )
                    if (editError) setEditError('')
                  }}
                  buttonClassName="h-10"
                  wrapOptions
                />
              </div>
              <ShiftKioskPolicyFields
                value={{ allowMultipleDisplays: editAllowMultipleDisplays, enforceUniqueDevice: editEnforceUniqueDevice, enableKeyboardLockdown: editEnableKeyboardLockdown, enableFocusMonitoring: editEnableFocusMonitoring }}
                disabled={editBusy}
                onChange={(key, value) => {
                  if (key === 'allowMultipleDisplays') setEditAllowMultipleDisplays(value as boolean)
                  if (key === 'enforceUniqueDevice') setEditEnforceUniqueDevice(value as boolean)
                  if (key === 'enableKeyboardLockdown') setEditEnableKeyboardLockdown(value as boolean)
                  if (key === 'enableFocusMonitoring') setEditEnableFocusMonitoring(value as boolean)
                }}
              />
            </form>
          </FormDialog>
        ) : null}

        <ReassignShiftStaffDialog
          open={Boolean(reassignStaffTarget && canMutateActiveSetup)}
          target={canMutateActiveSetup ? reassignStaffTarget : null}
          existingShifts={mergedBusyShiftSources}
          initialProctors={proctors}
          initialExaminers={examiners}
          onClose={() => setReassignStaffTarget(null)}
          onReassigned={async () => {
            await load()
          }}
        />

        {showRequestPrepModal && !isSetupReadOnly ? (
          <RequestExamPreparationDialog
            open
            sessionId={sessionId}
            sessionTitle={sessionTitle}
            examDate={session?.examDate}
            existing={preparation}
            defaultRequiredSetCount={suggestedRequiredSetCount}
            suggestedRequiredSetCount={suggestedRequiredSetCount}
            minRequiredSetCount={minRequiredSetCount}
            maxRequiredSetCount={maxAllowedSetCount}
            distributionMode={distributionMode}
            activeShiftCount={activeShifts.length}
            onGoToCreateShifts={() => setActiveStep(2)}
            onClose={() => setShowRequestPrepModal(false)}
            onRequested={async () => {
              await load()
            }}
          />
        ) : null}
      </div>
    </DialogScope>
  )
}
