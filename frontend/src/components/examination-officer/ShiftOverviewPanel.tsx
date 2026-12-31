import { Fragment, useMemo, useState } from 'react'
import {
  AlertTriangle,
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
  formatShiftAuditDetail,
  formatSuspensionReason,
  getShiftAuditTone,
  getShiftStatusMeta,
  getTicketStatusMeta,
} from './eoFormatters'
import { OverdueSlaBadge } from './OverdueSlaBadge'

type OverviewStudentFilter =
  'all' | 'no-answer' | 'suspended' | 'absent' | 'violation' | 'unfinalized'

export interface ShiftOverviewPanelProps {
  overview: ShiftOverview | null
  loading?: boolean
  error?: string
  canReassignStaff?: boolean
  monitorOnly?: boolean
  showOfficerDetails?: boolean
  defaultShowStudentTable?: boolean
  onReassignStaff?: () => void
  onUnsuspendStudent?: (student: ShiftOverviewStudent) => void
  onSuspendStudent?: (student: ShiftOverviewStudent) => void
  onRetry?: () => void
}

function formatScore(value: number | null | undefined): string {
  return typeof value === 'number' && Number.isFinite(value) ? value.toFixed(2) : '—'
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
  monitorOnly = false,
  showOfficerDetails = true,
  defaultShowStudentTable = true,
  onReassignStaff,
  onUnsuspendStudent,
  onSuspendStudent,
  onRetry,
}: ShiftOverviewPanelProps) {
  const [studentsOpen, setStudentsOpen] = useState(defaultShowStudentTable)
  const [logsOpen, setLogsOpen] = useState(false)
  const [expandedTicket, setExpandedTicket] = useState<string | null>(null)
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
      <div
        className={cn(
          eoUi.cardHeader,
          'flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between',
        )}
      >
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className={eoUi.cardTitle}>Hồ sơ Tổng hợp Ca thi</h2>
            {courseAttemptBadge ? (
              <span className={eoUi.pillBrand}>{courseAttemptBadge}</span>
            ) : null}
          </div>
          <p className={cn(eoUi.cardHint, 'whitespace-normal tabular-nums')}>
            {overview.semesterCode ? `${overview.semesterCode} · ` : ''}
            {overview.courseName || overview.shiftName} · {formatRoomLabLabel(overview.roomLab)} ·{' '}
            <span className="inline-block">
              {formatEoTimeRange(overview.startTime, overview.endTime)}
            </span>
          </p>
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          <span className={shiftStatusMeta.chipClass}>{shiftStatusMeta.label}</span>
          {overview.isGradesPublished ? (
            <span className={eoUi.pillSuccess}>Đã công bố điểm</span>
          ) : overview.isExamPublished ? (
            <span className={eoUi.pillBrand}>Đã mở đề thi</span>
          ) : null}
          <OverdueSlaBadge isOverdue={overview.isOverdueSla} pendingHours={overview.pendingHours} />
          {showReassignButton ? (
            <button
              type="button"
              onClick={onReassignStaff}
              className={cn(eoUi.btnOutline, 'h-8 px-3 text-xs enabled:hover:translate-y-0')}
            >
              <UserCog className="size-3.5" /> Đổi Giám thị / Giám khảo
            </button>
          ) : null}
        </div>
      </div>

      <div
        className={cn(
          'grid divide-y divide-[#9ABCE0] border-b-[1.5px] border-[#78A5D4] bg-white sm:divide-x sm:divide-y-0',
          showOfficerDetails ? 'sm:grid-cols-3' : 'sm:grid-cols-2',
        )}
      >
        {[
          {
            role: 'Giám thị',
            label: 'Giám thị coi thi',
            name: overview.proctorName,
            email: overview.proctorEmail,
            teachingOverlapCount: 0,
          },
          {
            role: 'Giám khảo',
            label: 'Giám khảo hậu kiểm',
            name: overview.examinerName,
            email: overview.examinerEmail,
            teachingOverlapCount: overview.examinerTeachingOverlapCount ?? 0,
          },
        ].map(({ role, label, name, email, teachingOverlapCount }) => (
          <div
            key={role}
            className={cn(
              'min-w-0 px-5 py-3',
              monitorOnly && 'grid grid-cols-[auto_minmax(0,1fr)] items-baseline gap-x-2',
            )}
          >
            <p
              className={cn(
                'text-xs font-medium text-[#416084]',
                monitorOnly && 'row-span-2 text-sm',
              )}
            >
              {monitorOnly ? role + ':' : label}
            </p>
            <p
              className={cn(
                'truncate text-sm font-semibold text-[#0F2854]',
                !monitorOnly && 'mt-0.5',
              )}
              title={name || undefined}
            >
              {name || 'Chưa phân công'}
            </p>
            <p className="truncate text-xs text-[#314D70]" title={email || undefined}>
              {email || '—'}
            </p>
            {role === 'Giám khảo' && teachingOverlapCount > 0 ? (
              <p className="mt-1 flex items-start gap-1.5 text-xs font-medium text-amber-800">
                <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
                Đang dạy {teachingOverlapCount} sinh viên trong phòng này; nên ưu tiên người chấm chéo lớp.
              </p>
            ) : null}
          </div>
        ))}
        {showOfficerDetails && (
          <div className="min-w-0 px-5 py-3">
            <p className="text-xs font-medium text-[#416084]">Cán bộ Khảo thí</p>
            <p className="mt-0.5 truncate text-sm font-semibold text-[#0F2854]">
              {overview.examOfficerName || 'Phòng Khảo thí'}
            </p>
            <p className="truncate text-xs text-[#314D70] tabular-nums">
              Sức chứa: {summary.totalTickets}/{overview.maxSeats} ghế
            </p>
          </div>
        )}
      </div>

      {!monitorOnly && (
        <div className="flex flex-wrap gap-px border-b border-[#9ABCE0] bg-[#CBDFF3]">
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
            <div
              key={metric.label}
              className="flex flex-auto items-center justify-between gap-2 bg-[#E8F2FC] px-3 py-2 whitespace-nowrap"
            >
              <p className="truncate text-xs font-medium text-[#416084]">{metric.label}</p>
              <strong className={cn('text-sm font-bold tabular-nums', metric.tone)}>
                {metric.value}
              </strong>
            </div>
          ))}
        </div>
      )}
      <div className="px-5 py-3">
        <div className="flex flex-wrap items-center gap-2">
          {!monitorOnly && (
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
          )}
          <button
            type="button"
            aria-expanded={logsOpen}
            onClick={() => setLogsOpen((prev) => !prev)}
            className={cn(eoUi.btnOutline, 'h-8 px-3 text-xs enabled:hover:translate-y-0')}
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

        {!monitorOnly && studentsOpen ? (
          <div className="eo-step-enter mt-4 space-y-3">
            <div
              className="flex flex-wrap gap-1.5"
              role="group"
              aria-label="Lọc danh sách sinh viên ca thi"
            >
              {(
                [
                  ['all', `Tất cả (${students.length})`],
                  ['unfinalized', `Chưa chốt (${students.filter((s) => !s.isLocked).length})`],
                  [
                    'no-answer',
                    `Không làm câu nào (${students.filter((s) => Boolean(s.hasNoAnswers)).length})`,
                  ],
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
                  aria-pressed={studentFilter === key}
                  onClick={() => {
                    setStudentFilter(key)
                    setExpandedTicket(null)
                  }}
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

            <div className={cn(eoUi.innerCard, 'max-h-[min(52dvh,34rem)] overflow-auto')}>
              <table
                aria-label="Danh sách sinh viên ca thi"
                className="w-full min-w-[760px] table-auto text-left text-xs"
              >
                <thead
                  className={cn(eoUi.tableHead, 'sticky top-0 z-10 whitespace-nowrap shadow-sm')}
                >
                  <tr>
                    <th className="w-16 px-3 py-3">Ghế</th>
                    <th className="px-3 py-3">Sinh viên</th>
                    <th className="px-3 py-3">Trạng thái</th>
                    <th className="px-3 py-3 text-center">Cảnh báo</th>
                    <th className="px-3 py-3 text-right">Điểm AI</th>
                    <th className="px-3 py-3 text-right">Điểm cuối</th>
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
                    const expanded = expandedTicket === student.ticketId
                    return (
                      <Fragment key={student.ticketId}>
                        <tr className={cn(eoUi.tableRow, expanded && 'bg-sky-50')}>
                          <td className="px-3 py-2.5 font-mono font-semibold text-[#0F2854] tabular-nums">
                            #{String(student.seatNumber).padStart(2, '0')}
                          </td>
                          <td className="px-3 py-2">
                            <button
                              type="button"
                              aria-expanded={expanded}
                              aria-label={
                                'Chi tiết ' + student.fullName + ' ' + student.studentCode
                              }
                              onClick={() => setExpandedTicket(expanded ? null : student.ticketId)}
                              className="flex w-full items-center gap-2 rounded-md text-left text-[#0F2854] hover:text-blue-700 focus-visible:outline-2 focus-visible:outline-blue-700"
                            >
                              <ChevronDown
                                aria-hidden="true"
                                className={cn(
                                  'size-4 shrink-0 text-[#245997] motion-safe:transition-transform',
                                  !expanded && '-rotate-90',
                                )}
                              />
                              <span>
                                <span className="block text-sm font-semibold">
                                  {student.fullName}
                                </span>
                                <span className="block font-mono whitespace-nowrap text-slate-600">
                                  {student.studentCode}
                                </span>
                              </span>
                            </button>
                          </td>
                          <td className="px-3 py-2.5 whitespace-nowrap">
                            {renderStudentStatusChip(student)}
                          </td>
                          <td className="px-3 py-2 text-center whitespace-nowrap">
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
                        {expanded && (
                          <tr className="bg-slate-50">
                            <td
                              colSpan={onUnsuspendStudent || onSuspendStudent ? 7 : 6}
                              className="px-4 py-3"
                            >
                              <dl className="eo-step-enter grid grid-cols-[1fr_1fr_1.5fr] gap-4 text-slate-700">
                                <div>
                                  <dt className="mb-1 font-semibold">Bộ đề</dt>
                                  <dd className="font-mono break-all">
                                    {student.examSetCode || '—'}
                                  </dd>
                                </div>
                                <div>
                                  <dt className="mb-1 flex items-center gap-1 font-semibold">
                                    <Laptop className="size-3.5" />
                                    Thiết bị BYOD
                                  </dt>
                                  <dd className="break-all">
                                    {student.deviceId || 'Chưa gắn máy'}
                                  </dd>
                                  {student.deviceUnlockCount > 0 && (
                                    <dd>Mở khóa {student.deviceUnlockCount} lần</dd>
                                  )}
                                </div>
                                <div>
                                  <dt className="mb-1 font-semibold">Lý do / Ghi chú</dt>
                                  <dd className="break-words whitespace-pre-wrap">{note}</dd>
                                </div>
                              </dl>
                            </td>
                          </tr>
                        )}
                      </Fragment>
                    )
                  })}
                  {filteredStudents.length === 0 ? (
                    <tr>
                      <td
                        colSpan={onUnsuspendStudent || onSuspendStudent ? 7 : 6}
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
                {auditLogs.map((log) => {
                  const tone = getShiftAuditTone(log.action)
                  const detail = formatShiftAuditDetail(log.action, log.detail)
                  const toneClass =
                    tone === 'danger'
                      ? 'bg-rose-500 ring-rose-100'
                      : tone === 'success'
                        ? 'bg-emerald-500 ring-emerald-100'
                        : tone === 'warning'
                          ? 'bg-amber-500 ring-amber-100'
                          : 'bg-[#4C83B4] ring-[#EAF5FC]'
                  return (
                    <li
                      key={log.id}
                      className="flex flex-col gap-1 py-2.5 sm:flex-row sm:items-start sm:justify-between sm:gap-4"
                    >
                      <div className="flex min-w-0 gap-3">
                        <span
                          aria-hidden="true"
                          className={cn('mt-1.5 size-2.5 shrink-0 rounded-full ring-4', toneClass)}
                        />
                        <div className="min-w-0">
                          <p className="text-xs font-semibold text-[#0F2854]">
                            {formatShiftAuditActionLabel(log.action)}{' '}
                            <span className="font-medium text-[#1C4D8D]">
                              · {log.actorName || 'Hệ thống tự động'}
                            </span>
                          </p>
                          {detail ? (
                            <p className="mt-1 text-xs leading-5 text-[#475569]">{detail}</p>
                          ) : null}
                        </div>
                      </div>
                      <span className="shrink-0 pl-[22px] font-mono text-[11px] font-medium text-[#64748B] tabular-nums sm:pl-0">
                        {formatEoDateTime(log.createdAt)}
                      </span>
                    </li>
                  )
                })}
              </ul>
            )}
          </div>
        ) : null}
      </div>
    </section>
  )
}
