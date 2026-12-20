import { useMemo, useState } from 'react'
import {
  Ban,
  ChevronDown,
  History,
  Laptop,
  LoaderCircle,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  UserCog,
  UsersRound,
} from 'lucide-react'
import type { ShiftOverview, ShiftOverviewStudent } from '@/types/officialExam.types'
import { cn } from '@/lib/utils'
import { eoUi } from './eoUi'
import {
  formatAbsentReason,
  formatAttemptTypeLabel,
  formatEoDateTime,
  formatEoTimeRange,
  formatRoomLabLabel,
  formatShiftAuditActionLabel,
  formatSuspensionReason,
  getShiftStatusMeta,
  getTicketStatusMeta,
} from './eoFormatters'

type OverviewStudentFilter =
  | 'all'
  | 'no-answer'
  | 'suspended'
  | 'absent'
  | 'violation'
  | 'unfinalized'

export interface ShiftOverviewPanelProps {
  overview: ShiftOverview | null
  loading?: boolean
  error?: string
  canReassignStaff?: boolean
  defaultShowStudentTable?: boolean
  onReassignStaff?: () => void
  onUnsuspendStudent?: (student: ShiftOverviewStudent) => void
  onSuspendStudent?: (student: ShiftOverviewStudent) => void
  onRetry?: () => void
}

function formatScore(value: number | null | undefined): string {
  return typeof value === 'number' && Number.isFinite(value) ? value.toFixed(2) : '—'
}

function formatDeviceShort(deviceId?: string | null): string {
  if (!deviceId) return 'Chưa gắn máy'
  return deviceId.length > 14 ? `${deviceId.slice(0, 12)}…` : deviceId
}

function renderStudentStatusChip(student: ShiftOverviewStudent) {
  if (student.isSuspended) {
    return <span className={eoUi.pillDanger}>Đình chỉ (0.00đ)</span>
  }
  if (student.isAbsent) {
    return <span className={eoUi.pillNeutral}>Vắng thi (0.00đ)</span>
  }
  if (student.isViolationLocked) {
    return <span className={eoUi.pillDanger}>Kiosk tự khóa</span>
  }
  if (student.hasNoAnswers) {
    return <span className={eoUi.pillWarning}>Không làm câu nào (0.00đ)</span>
  }
  if (student.isLocked && student.status.trim().toUpperCase() === 'LOCKED') {
    return <span className={eoUi.pillSuccess}>Đã chốt điểm</span>
  }
  const meta = getTicketStatusMeta(student.status)
  return <span className={meta.chipClass}>{meta.label}</span>
}

function formatStudentNote(student: ShiftOverviewStudent): string {
  if (student.isSuspended) {
    return formatSuspensionReason(student.overrideReason) || 'Đã đình chỉ thi (0.00đ)'
  }
  if (student.isAbsent) {
    return formatAbsentReason(student.overrideReason)
  }
  if (student.overrideReason?.trim()) {
    return student.overrideReason.trim()
  }
  if (student.hasNoAnswers) {
    return 'Đã vào thi nhưng không trả lời câu hỏi nào (0.00đ)'
  }
  if (student.auditedByName?.trim()) {
    return `Hậu kiểm: ${student.auditedByName.trim()}`
  }
  return '—'
}

export function ShiftOverviewPanel({
  overview,
  loading = false,
  error = '',
  canReassignStaff = false,
  defaultShowStudentTable = true,
  onReassignStaff,
  onUnsuspendStudent,
  onSuspendStudent,
  onRetry,
}: ShiftOverviewPanelProps) {
  const [studentsOpen, setStudentsOpen] = useState(defaultShowStudentTable)
  const [logsOpen, setLogsOpen] = useState(false)
  const [studentFilter, setStudentFilter] = useState<OverviewStudentFilter>('all')

  const students = useMemo(() => overview?.students ?? [], [overview?.students])
  const auditLogs = useMemo(() => overview?.recentAuditLogs ?? [], [overview?.recentAuditLogs])

  const filteredStudents = useMemo(() => {
    switch (studentFilter) {
      case 'no-answer':
        return students.filter((s) => Boolean(s.hasNoAnswers))
      case 'suspended':
        return students.filter((s) => s.isSuspended)
      case 'absent':
        return students.filter((s) => s.isAbsent)
      case 'violation':
        return students.filter((s) => s.isViolationLocked || s.violationCount > 0)
      case 'unfinalized':
        return students.filter((s) => !s.isLocked)
      case 'all':
      default:
        return students
    }
  }, [studentFilter, students])

  if (loading && !overview) {
    return (
      <section className={eoUi.card} aria-label="Hồ sơ Tổng hợp Ca thi">
        <div className="flex items-center justify-center gap-2 p-6 text-sm font-medium text-[#314D70]">
          <LoaderCircle className="size-4 animate-spin text-[#1C4D8D]" aria-hidden="true" />
          Đang tải hồ sơ tổng hợp ca thi…
        </div>
      </section>
    )
  }

  if (!overview) {
    if (!error) return null
    return (
      <div
        role="alert"
        className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-medium text-[#B8344B]"
      >
        <span>{error}</span>
        {onRetry ? (
          <button
            type="button"
            onClick={onRetry}
            className={cn(eoUi.btnOutline, 'h-8 px-3 text-xs')}
          >
            <RefreshCw className="size-3.5" /> Thử lại
          </button>
        ) : null}
      </div>
    )
  }

  const shiftStatusMeta = getShiftStatusMeta(overview.status)
  const { summary } = overview
  const gradedAndAuditedCount =
    summary.aiGradedCount + summary.auditedCount + summary.finalizedCount
  const showReassignButton = Boolean(
    canReassignStaff && summary.canReassignStaff && onReassignStaff,
  )
  const courseAttemptBadge = [overview.courseCode, formatAttemptTypeLabel(overview.examAttemptType)]
    .filter(Boolean)
    .join(' · ')

  return (
    <section className={eoUi.card} aria-label="Hồ sơ Tổng hợp Ca thi">
      <div className={cn(eoUi.cardHeader, 'flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between')}>
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className={eoUi.cardTitle}>Hồ sơ Tổng hợp Ca thi</h2>
            {courseAttemptBadge ? (
              <span className={eoUi.pillBrand}>{courseAttemptBadge}</span>
            ) : null}
          </div>
          <p className={cn(eoUi.cardHint, 'truncate tabular-nums')}>
            {overview.semesterCode ? `${overview.semesterCode} · ` : ''}
            {overview.courseName || overview.shiftName} · {formatRoomLabLabel(overview.roomLab)} ·{' '}
            {formatEoTimeRange(overview.startTime, overview.endTime)}
          </p>
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          <span className={shiftStatusMeta.chipClass}>{shiftStatusMeta.label}</span>
          {overview.isGradesPublished ? (
            <span className={eoUi.pillSuccess}>Đã công bố điểm</span>
          ) : overview.isExamPublished ? (
            <span className={eoUi.pillBrand}>Đã mở đề thi</span>
          ) : null}
          {showReassignButton ? (
            <button
              type="button"
              onClick={onReassignStaff}
              className={cn(eoUi.btnOutline, 'h-8 px-3 text-xs')}
            >
              <UserCog className="size-3.5" /> Đổi Giám thị / Giám khảo
            </button>
          ) : null}
        </div>
      </div>

      <div className="grid divide-y divide-[#9ABCE0] border-b-[1.5px] border-[#78A5D4] bg-white sm:grid-cols-3 sm:divide-x sm:divide-y-0">
        <div className="min-w-0 px-5 py-3">
          <p className="text-xs font-medium text-[#416084]">Giám thị coi thi</p>
          <p className="mt-0.5 truncate text-sm font-semibold text-[#0F2854]">
            {overview.proctorName || 'Chưa phân công'}
          </p>
          <p className="truncate text-xs text-[#314D70]">{overview.proctorEmail || '—'}</p>
        </div>
        <div className="min-w-0 px-5 py-3">
          <p className="text-xs font-medium text-[#416084]">Giám khảo hậu kiểm</p>
          <p className="mt-0.5 truncate text-sm font-semibold text-[#0F2854]">
            {overview.examinerName || 'Chưa phân công'}
          </p>
          <p className="truncate text-xs text-[#314D70]">{overview.examinerEmail || '—'}</p>
        </div>
        <div className="min-w-0 px-5 py-3">
          <p className="text-xs font-medium text-[#416084]">Cán bộ Khảo thí</p>
          <p className="mt-0.5 truncate text-sm font-semibold text-[#0F2854]">
            {overview.examOfficerName || 'Phòng Khảo thí'}
          </p>
          <p className="truncate text-xs text-[#314D70] tabular-nums">
            Sức chứa: {summary.totalTickets}/{overview.maxSeats} ghế
          </p>
        </div>
      </div>

      <div className="grid grid-cols-3 divide-y divide-[#9ABCE0] border-b-[1.5px] border-[#78A5D4] bg-[#E8F2FC] xl:grid-cols-6 xl:divide-x xl:divide-y-0">
        {[
          { label: 'Tổng SV', value: String(summary.totalTickets), tone: 'text-[#0F2854]' },
          {
            label: 'Đã chấm / Hậu kiểm',
            value: String(gradedAndAuditedCount),
            tone: gradedAndAuditedCount > 0 ? 'text-[#1C4D8D]' : 'text-[#0F2854]',
          },
          {
            label: 'Đã chốt điểm',
            value: `${summary.finalizedCount}/${summary.totalTickets}`,
            tone: summary.finalizedCount > 0 ? 'text-emerald-700' : 'text-[#0F2854]',
          },
          { label: 'Vắng thi', value: String(summary.absentCount), tone: 'text-[#314C70]' },
          {
            label: 'Đình chỉ',
            value: String(summary.suspendedCount),
            tone: summary.suspendedCount > 0 ? 'text-[#B8344B]' : 'text-[#314C70]',
          },
          {
            label: 'Kiosk bị khóa',
            value: String(summary.violationLockedCount),
            tone: summary.violationLockedCount > 0 ? 'text-amber-700' : 'text-[#314C70]',
          },
        ].map((metric) => (
          <div key={metric.label} className="px-4 py-2.5">
            <p className="truncate text-xs font-medium text-[#416084]">{metric.label}</p>
            <strong className={cn('mt-0.5 block text-base font-semibold tabular-nums', metric.tone)}>
              {metric.value}
            </strong>
          </div>
        ))}
      </div>

      <div className="px-5 py-3">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            aria-expanded={studentsOpen}
            onClick={() => setStudentsOpen((prev) => !prev)}
            className={cn(eoUi.btnOutline, 'h-8 px-3 text-xs')}
          >
            <UsersRound className="size-3.5" />
            {studentsOpen
              ? `Ẩn danh sách sinh viên (${students.length})`
              : `Xem danh sách sinh viên (${students.length})`}
            <ChevronDown
              className={cn(
                'size-3.5 transition-transform duration-200 motion-reduce:transition-none',
                studentsOpen && 'rotate-180',
              )}
              aria-hidden="true"
            />
          </button>
          <button
            type="button"
            aria-expanded={logsOpen}
            onClick={() => setLogsOpen((prev) => !prev)}
            className={cn(eoUi.btnOutline, 'h-8 px-3 text-xs')}
          >
            <History className="size-3.5" />
            Nhật ký tác động ca thi ({auditLogs.length})
            <ChevronDown
              className={cn(
                'size-3.5 transition-transform duration-200 motion-reduce:transition-none',
                logsOpen && 'rotate-180',
              )}
              aria-hidden="true"
            />
          </button>
        </div>

        {studentsOpen ? (
          <div className="eo-step-enter mt-4 space-y-3">
            <div className="flex flex-wrap gap-1.5" role="group" aria-label="Lọc danh sách sinh viên ca thi">
              {(
                [
                  ['all', `Tất cả (${students.length})`],
                  ['unfinalized', `Chưa chốt (${students.filter((s) => !s.isLocked).length})`],
                  ['no-answer', `Không làm câu nào (${students.filter((s) => Boolean(s.hasNoAnswers)).length})`],
                  ['suspended', `Đình chỉ (${students.filter((s) => s.isSuspended).length})`],
                  ['absent', `Vắng thi (${students.filter((s) => s.isAbsent).length})`],
                  [
                    'violation',
                    `Vi phạm / Khóa Kiosk (${students.filter((s) => s.isViolationLocked || s.violationCount > 0).length})`,
                  ],
                ] as Array<[OverviewStudentFilter, string]>
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setStudentFilter(key)}
                  className={cn(
                    'rounded-lg px-2.5 py-1 text-xs font-medium transition-colors duration-150',
                    studentFilter === key
                      ? 'bg-[#1C4D8D] text-white'
                      : 'border-[1.5px] border-[#7AA5D2] bg-white text-[#1E3A5F] hover:border-[#1C4D8D] hover:bg-[#E4F2FC] hover:text-[#0F2854]',
                  )}
                >
                  {label}
                </button>
              ))}
            </div>

            <div className={cn(eoUi.innerCard, 'overflow-x-auto')}>
              <table className="w-full min-w-[900px] text-left text-xs">
                <thead className={eoUi.tableHead}>
                  <tr>
                    <th className="px-3 py-2.5">STT</th>
                    <th className="px-3 py-2.5">MSSV</th>
                    <th className="px-3 py-2.5">Họ tên</th>
                    <th className="px-3 py-2.5">Bộ đề</th>
                    <th className="px-3 py-2.5">Trạng thái</th>
                    <th className="px-3 py-2.5">Thiết bị BYOD</th>
                    <th className="px-3 py-2.5">Vi phạm</th>
                    <th className="px-3 py-2.5 text-right">Điểm AI</th>
                    <th className="px-3 py-2.5 text-right">Điểm cuối</th>
                    <th className="px-3 py-2.5">Lý do / Ghi chú</th>
                    {onUnsuspendStudent || onSuspendStudent ? (
                      <th className="px-3 py-2.5 text-right">Thao tác</th>
                    ) : null}
                  </tr>
                </thead>
                <tbody className={eoUi.tableBody}>
                  {filteredStudents.map((student) => {
                    const note = formatStudentNote(student)
                    const canUnsuspend = Boolean(
                      onUnsuspendStudent &&
                        student.isSuspended &&
                        !student.isLocked &&
                        !overview.isGradesPublished,
                    )
                    const normalizedStudentStatus = student.status.trim().toUpperCase()
                    const canSuspend = Boolean(
                      onSuspendStudent &&
                        !student.isSuspended &&
                        !student.isAbsent &&
                        !student.isLocked &&
                        !overview.isGradesPublished &&
                        normalizedStudentStatus !== 'SCHEDULED' &&
                        overview.status.trim().toLowerCase() !== 'cancelled' &&
                        (student.isViolationLocked ||
                          (overview.status.trim().toLowerCase() === 'in_progress' &&
                            normalizedStudentStatus !== 'PUBLISHED')),
                    )
                    return (
                      <tr key={student.ticketId} className={eoUi.tableRow}>
                        <td className="px-3 py-2.5 font-mono font-semibold text-[#0F2854] tabular-nums">
                          #{String(student.seatNumber).padStart(2, '0')}
                        </td>
                        <td className="px-3 py-2.5 font-mono font-medium text-[#0F2854]">
                          {student.studentCode}
                        </td>
                        <td className="px-3 py-2.5 font-medium text-[#0F2854]">
                          {student.fullName}
                        </td>
                        <td className="px-3 py-2.5 font-mono font-medium text-[#1C4D8D]">
                          {student.examSetCode || '—'}
                        </td>
                        <td className="px-3 py-2.5 whitespace-nowrap">
                          {renderStudentStatusChip(student)}
                        </td>
                        <td
                          className="px-3 py-2.5 font-mono text-[#314C70]"
                          title={student.deviceId ?? undefined}
                        >
                          <span className="inline-flex items-center gap-1">
                            <Laptop className="size-3 shrink-0" aria-hidden="true" />
                            {formatDeviceShort(student.deviceId)}
                          </span>
                          {student.deviceUnlockCount > 0 ? (
                            <span className="mt-0.5 block text-[10px] font-medium text-amber-700">
                              Mở khóa: {student.deviceUnlockCount} lần
                            </span>
                          ) : null}
                        </td>
                        <td className="px-3 py-2.5 whitespace-nowrap">
                          {student.violationCount > 0 ? (
                            <span className={cn(eoUi.pillDanger, 'font-mono')}>
                              <ShieldAlert className="size-3" aria-hidden="true" />
                              {student.violationCount}
                            </span>
                          ) : (
                            <span className="text-[#526D8F]">0</span>
                          )}
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono font-medium text-[#314C70] tabular-nums">
                          {formatScore(student.aiScore)}
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono font-semibold text-[#0F2854] tabular-nums">
                          {formatScore(student.finalScore)}
                        </td>
                        <td className="max-w-[240px] truncate px-3 py-2.5 text-[#314C70]" title={note}>
                          {note}
                        </td>
                        {onUnsuspendStudent || onSuspendStudent ? (
                          <td className="px-3 py-2.5 text-right whitespace-nowrap">
                            {canUnsuspend ? (
                              <button
                                type="button"
                                onClick={() => onUnsuspendStudent?.(student)}
                                className={cn(eoUi.btnOutline, 'h-7 px-2.5 text-[11px]')}
                              >
                                <RotateCcw className="size-3" /> Gỡ đình chỉ
                              </button>
                            ) : canSuspend ? (
                              <button
                                type="button"
                                onClick={() => onSuspendStudent?.(student)}
                                className={cn(eoUi.btnDangerSoft, 'h-7 px-2.5 text-[11px]')}
                              >
                                <Ban className="size-3" /> Đình chỉ thi
                              </button>
                            ) : (
                              <span className="text-[#8DA6C2]">—</span>
                            )}
                          </td>
                        ) : null}
                      </tr>
                    )
                  })}
                  {filteredStudents.length === 0 ? (
                    <tr>
                      <td
                        colSpan={onUnsuspendStudent || onSuspendStudent ? 11 : 10}
                        className="px-4 py-6 text-center font-medium text-[#1E3A5F]"
                      >
                        Không có thí sinh nào trong bộ lọc này.
                      </td>
                    </tr>
                  ) : null}
                </tbody>
              </table>
            </div>
          </div>
        ) : null}

        {logsOpen ? (
          <div className={cn(eoUi.insetBox, 'eo-step-enter mt-3 space-y-2.5 p-4')}>
            <h3 className="text-xs font-semibold text-[#0F2854]">
              Nhật ký tác động ca thi gần đây ({auditLogs.length})
            </h3>
            {auditLogs.length === 0 ? (
              <p className="text-xs text-[#3A5A80]">
                Chưa ghi nhận tác động vận hành nào trên ca thi này.
              </p>
            ) : (
              <ul className="divide-y divide-[#9ABCE0]">
                {auditLogs.map((log) => (
                  <li key={log.id} className="flex flex-col gap-1 py-2 sm:flex-row sm:items-start sm:justify-between">
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-[#0F2854]">
                        {formatShiftAuditActionLabel(log.action)}{' '}
                        <span className="font-medium text-[#1C4D8D]">
                          · {log.actorName || 'Hệ thống tự động'}
                        </span>
                      </p>
                      {log.detail ? (
                        <p className="mt-0.5 text-xs text-[#475569]">{log.detail}</p>
                      ) : null}
                    </div>
                    <span className="shrink-0 font-mono text-[11px] font-medium text-[#64748B] tabular-nums">
                      {formatEoDateTime(log.createdAt)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        ) : null}
      </div>
    </section>
  )
}
