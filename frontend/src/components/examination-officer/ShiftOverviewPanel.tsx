import { useMemo, useState } from 'react'
import {
  Ban,
  ChevronDown,
  ChevronUp,
  ClipboardList,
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
import { SectionHeader } from '@/design/ui'
import { ds } from '@/design/system'
import { cn } from '@/lib/utils'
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

type OverviewStudentFilter = 'all' | 'suspended' | 'absent' | 'violation' | 'unfinalized'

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
    return <span className={ds.dangerChip}>Đình chỉ (0.00đ)</span>
  }
  if (student.isAbsent) {
    return <span className={ds.mutedChip}>Vắng thi (0.00đ)</span>
  }
  if (student.isViolationLocked) {
    return <span className={ds.dangerChip}>Kiosk tự khóa</span>
  }
  if (student.isLocked && student.status.trim().toUpperCase() === 'LOCKED') {
    return <span className={ds.successChip}>Đã chốt điểm</span>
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
      <section className={ds.section} aria-label="Hồ sơ Tổng hợp Ca thi">
        <div className="flex items-center justify-center gap-2 p-6 text-sm font-semibold text-[#1E3A5F]">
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
        className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#f3c2c8] bg-[#fdecec] px-4 py-3 text-xs font-semibold text-[#a43d4b]"
      >
        <span>{error}</span>
        {onRetry ? (
          <button
            type="button"
            onClick={onRetry}
            className={cn(ds.outlineButton, 'h-8 px-3 text-xs')}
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

  return (
    <section className={ds.section} aria-label="Hồ sơ Tổng hợp Ca thi">
      <SectionHeader
        icon={ClipboardList}
        title="Hồ sơ Tổng hợp Ca thi"
        badge={
          [overview.courseCode, formatAttemptTypeLabel(overview.examAttemptType)]
            .filter(Boolean)
            .join(' · ') || undefined
        }
        hint={`${overview.semesterCode ? `${overview.semesterCode} · ` : ''}${overview.courseName || overview.shiftName} · ${formatRoomLabLabel(overview.roomLab)} · ${formatEoTimeRange(overview.startTime, overview.endTime)}`}
        action={
          <div className="flex flex-wrap items-center gap-2">
            <span className={shiftStatusMeta.chipClass}>{shiftStatusMeta.label}</span>
            {overview.isGradesPublished ? (
              <span className={ds.successChip}>Đã công bố điểm</span>
            ) : overview.isExamPublished ? (
              <span className={ds.infoChip}>Đã mở đề thi</span>
            ) : null}
            {showReassignButton ? (
              <button
                type="button"
                onClick={onReassignStaff}
                className={cn(ds.outlineButton, 'h-9 px-3 text-xs')}
              >
                <UserCog className="size-3.5" /> Đổi Giám thị / Giám khảo
              </button>
            ) : null}
          </div>
        }
      />

      <div className="space-y-4 p-4 sm:p-5">
        <div className="grid gap-3 sm:grid-cols-3">
          <article className="rounded-xl border border-[#CBD8E6] bg-[#F8FBFD] p-3">
            <p className="text-[11px] font-bold tracking-[0.05em] text-[#1E3A5F] uppercase">
              Giám thị coi thi
            </p>
            <p className="mt-1 truncate text-sm font-bold text-[#0F2854]">
              {overview.proctorName || 'Chưa phân công'}
            </p>
            <p className="mt-0.5 truncate text-xs font-medium text-[#1E3A5F]">
              {overview.proctorEmail || '—'}
            </p>
          </article>

          <article className="rounded-xl border border-[#CBD8E6] bg-[#F8FBFD] p-3">
            <p className="text-[11px] font-bold tracking-[0.05em] text-[#1E3A5F] uppercase">
              Giám khảo hậu kiểm
            </p>
            <p className="mt-1 truncate text-sm font-bold text-[#0F2854]">
              {overview.examinerName || 'Chưa phân công'}
            </p>
            <p className="mt-0.5 truncate text-xs font-medium text-[#1E3A5F]">
              {overview.examinerEmail || '—'}
            </p>
          </article>

          <article className="rounded-xl border border-[#CBD8E6] bg-[#F8FBFD] p-3">
            <p className="text-[11px] font-bold tracking-[0.05em] text-[#1E3A5F] uppercase">
              Cán bộ Khảo thí
            </p>
            <p className="mt-1 truncate text-sm font-bold text-[#0F2854]">
              {overview.examOfficerName || 'Phòng Khảo thí'}
            </p>
            <p className="mt-0.5 truncate text-xs font-medium text-[#1E3A5F]">
              Sức chứa: {summary.totalTickets}/{overview.maxSeats} ghế
            </p>
          </article>
        </div>

        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 xl:grid-cols-6">
          <div className="rounded-xl border border-[#CBD8E6] bg-white px-3 py-2.5">
            <p className="text-[11px] font-bold text-[#1E3A5F] uppercase">Tổng SV</p>
            <strong className="mt-0.5 block font-mono text-lg font-black text-[#0F2854] tabular-nums">
              {summary.totalTickets}
            </strong>
          </div>
          <div className="rounded-xl border border-[#CBD8E6] bg-white px-3 py-2.5">
            <p className="text-[11px] font-bold text-[#1E3A5F] uppercase">Đã chấm / Hậu kiểm</p>
            <strong className="mt-0.5 block font-mono text-lg font-black text-[#1C4D8D] tabular-nums">
              {gradedAndAuditedCount}
            </strong>
          </div>
          <div className="rounded-xl border border-[#b7e4cf] bg-[#effaf6] px-3 py-2.5">
            <p className="text-[11px] font-bold text-[#146c54] uppercase">Đã chốt điểm</p>
            <strong className="mt-0.5 block font-mono text-lg font-black text-[#146c54] tabular-nums">
              {summary.finalizedCount}/{summary.totalTickets}
            </strong>
          </div>
          <div className="rounded-xl border border-[#CBD8E6] bg-[#F8FBFD] px-3 py-2.5">
            <p className="text-[11px] font-bold text-[#1E3A5F] uppercase">Vắng thi</p>
            <strong className="mt-0.5 block font-mono text-lg font-black text-[#1E3A5F] tabular-nums">
              {summary.absentCount}
            </strong>
          </div>
          <div className="rounded-xl border border-[#f3c2c8] bg-[#fff5f6] px-3 py-2.5">
            <p className="text-[11px] font-bold text-[#a43d4b] uppercase">Đình chỉ</p>
            <strong className="mt-0.5 block font-mono text-lg font-black text-[#a43d4b] tabular-nums">
              {summary.suspendedCount}
            </strong>
          </div>
          <div className="rounded-xl border border-[#f3d19a] bg-[#fff8ed] px-3 py-2.5">
            <p className="text-[11px] font-bold text-[#8a5511] uppercase">Kiosk bị khóa</p>
            <strong className="mt-0.5 block font-mono text-lg font-black text-[#8a5511] tabular-nums">
              {summary.violationLockedCount}
            </strong>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#E2ECF5] pt-3">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              aria-expanded={studentsOpen}
              onClick={() => setStudentsOpen((prev) => !prev)}
              className={cn(ds.outlineButton, 'h-9 px-3 text-xs')}
            >
              <UsersRound className="size-3.5" />
              {studentsOpen
                ? `Ẩn danh sách sinh viên (${students.length})`
                : `Xem danh sách sinh viên (${students.length})`}
              {studentsOpen ? (
                <ChevronUp className="size-3.5" />
              ) : (
                <ChevronDown className="size-3.5" />
              )}
            </button>
            <button
              type="button"
              aria-expanded={logsOpen}
              onClick={() => setLogsOpen((prev) => !prev)}
              className={cn(ds.outlineButton, 'h-9 px-3 text-xs')}
            >
              <History className="size-3.5" />
              Nhật ký tác động ca thi ({auditLogs.length})
              {logsOpen ? (
                <ChevronUp className="size-3.5" />
              ) : (
                <ChevronDown className="size-3.5" />
              )}
            </button>
          </div>
        </div>

        {studentsOpen ? (
          <div className="space-y-3">
            <div className="flex flex-wrap gap-1.5" role="group" aria-label="Lọc danh sách sinh viên ca thi">
              {(
                [
                  ['all', `Tất cả (${students.length})`],
                  ['unfinalized', `Chưa chốt (${students.filter((s) => !s.isLocked).length})`],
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
                    'rounded-lg px-2.5 py-1 text-xs font-bold transition',
                    studentFilter === key
                      ? 'bg-[#1C4D8D] text-white'
                      : 'border border-[#9EB7D2] bg-white text-[#1E3A5F] hover:bg-[#F4FBFD]',
                  )}
                >
                  {label}
                </button>
              ))}
            </div>

            <div className="overflow-x-auto rounded-xl border border-[#CBD8E6]">
              <table className="w-full min-w-[980px] text-left text-xs">
                <thead className="bg-[#F4FBFD] font-bold text-[#1E3A5F] uppercase">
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
                <tbody className="divide-y divide-[#E2ECF5] bg-white">
                  {filteredStudents.map((student) => {
                    const note = formatStudentNote(student)
                    const canUnsuspend = Boolean(
                      onUnsuspendStudent &&
                        student.isSuspended &&
                        !student.isLocked &&
                        !overview.isGradesPublished,
                    )
                    const canSuspend = Boolean(
                      onSuspendStudent &&
                        !student.isSuspended &&
                        !student.isAbsent &&
                        !student.isLocked &&
                        !overview.isGradesPublished &&
                        overview.status.trim().toLowerCase() !== 'cancelled' &&
                        (student.isViolationLocked ||
                          (overview.status.trim().toLowerCase() === 'in_progress' &&
                            student.status.trim().toUpperCase() !== 'PUBLISHED')),
                    )
                    return (
                      <tr key={student.ticketId}>
                        <td className="px-3 py-2.5 font-mono font-bold text-[#0F2854]">
                          #{String(student.seatNumber).padStart(2, '0')}
                        </td>
                        <td className="px-3 py-2.5 font-mono font-semibold text-[#0F2854]">
                          {student.studentCode}
                        </td>
                        <td className="px-3 py-2.5 font-semibold text-[#0F2854]">
                          {student.fullName}
                        </td>
                        <td className="px-3 py-2.5 font-mono font-semibold text-[#1C4D8D]">
                          {student.examSetCode || '—'}
                        </td>
                        <td className="px-3 py-2.5 whitespace-nowrap">
                          {renderStudentStatusChip(student)}
                        </td>
                        <td
                          className="px-3 py-2.5 font-mono text-[#1E3A5F]"
                          title={student.deviceId ?? undefined}
                        >
                          <span className="inline-flex items-center gap-1">
                            <Laptop className="size-3 shrink-0" aria-hidden="true" />
                            {formatDeviceShort(student.deviceId)}
                          </span>
                          {student.deviceUnlockCount > 0 ? (
                            <span className="mt-0.5 block text-[10px] font-semibold text-[#8a5511]">
                              Mở khóa: {student.deviceUnlockCount} lần
                            </span>
                          ) : null}
                        </td>
                        <td className="px-3 py-2.5 whitespace-nowrap">
                          {student.violationCount > 0 ? (
                            <span className="inline-flex items-center gap-1 rounded-full bg-[#fdecec] px-2 py-0.5 font-mono font-bold text-[#a43d4b]">
                              <ShieldAlert className="size-3" aria-hidden="true" />
                              {student.violationCount}
                            </span>
                          ) : (
                            <span className="text-[#1E3A5F]">0</span>
                          )}
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono font-medium text-[#1E3A5F] tabular-nums">
                          {formatScore(student.aiScore)}
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono font-bold text-[#0F2854] tabular-nums">
                          {formatScore(student.finalScore)}
                        </td>
                        <td className="max-w-[240px] truncate px-3 py-2.5 text-[#1E3A5F]" title={note}>
                          {note}
                        </td>
                        {onUnsuspendStudent || onSuspendStudent ? (
                          <td className="px-3 py-2.5 text-right whitespace-nowrap">
                            {canUnsuspend ? (
                              <button
                                type="button"
                                onClick={() => onUnsuspendStudent?.(student)}
                                className="inline-flex items-center gap-1 rounded-lg border border-[#1C4D8D] bg-white px-2.5 py-1 text-[11px] font-bold text-[#1C4D8D] transition hover:bg-[#E7F3FB]"
                              >
                                <RotateCcw className="size-3" /> Gỡ đình chỉ
                              </button>
                            ) : canSuspend ? (
                              <button
                                type="button"
                                onClick={() => onSuspendStudent?.(student)}
                                className="inline-flex items-center gap-1 rounded-lg border border-[#f3c2c8] bg-[#fff4f5] px-2.5 py-1 text-[11px] font-bold text-[#a43d4b] transition hover:bg-[#fdecec]"
                              >
                                <Ban className="size-3" /> Đình chỉ thi
                              </button>
                            ) : (
                              <span className="text-[#7290B0]">—</span>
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
          <div className="space-y-2 rounded-xl border border-[#CBD8E6] bg-[#F8FBFD] p-3.5">
            <h3 className="text-xs font-bold text-[#0F2854]">
              Nhật ký tác động ca thi gần đây ({auditLogs.length})
            </h3>
            {auditLogs.length === 0 ? (
              <p className="text-xs font-medium text-[#1E3A5F]">
                Chưa ghi nhận tác động vận hành nào trên ca thi này.
              </p>
            ) : (
              <ul className="divide-y divide-[#E2ECF5]">
                {auditLogs.map((log) => (
                  <li key={log.id} className="flex flex-col gap-1 py-2 sm:flex-row sm:items-start sm:justify-between">
                    <div className="min-w-0">
                      <p className="text-xs font-bold text-[#0F2854]">
                        {formatShiftAuditActionLabel(log.action)}{' '}
                        <span className="font-semibold text-[#1C4D8D]">· {log.actorName}</span>
                      </p>
                      {log.detail ? (
                        <p className="mt-0.5 text-xs font-medium text-[#1E3A5F]">{log.detail}</p>
                      ) : null}
                    </div>
                    <span className="shrink-0 font-mono text-[11px] font-medium text-[#1E3A5F]">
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
