import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  AlertTriangle,
  ArrowRight,
  CalendarDays,
  CheckCircle2,
  ClipboardCheck,
  FileBarChart2,
  LoaderCircle,
  RefreshCw,
  ScanSearch,
  type LucideIcon,
} from 'lucide-react'
import { useAuth } from '@/hooks/useAuth'
import { officialExamService } from '@/services/officialExam.service'
import { appealsService } from '@/services/appeals.service'
import { deadLetterQueueService } from '@/services/deadLetterQueue.service'
import type { OfficialExamSession, ExamShift } from '@/types/officialExam.types'
import type { Appeal } from '@/types/appeal.types'
import type { DeadLetterQueueTask } from '@/types/deadLetterQueue.types'
import { eoUi } from '@/components/examination-officer/eoUi'
import { cn } from '@/lib/utils'
import { EmptyState } from '@/components/common/EmptyState'
import {
  formatDlqStatusLabel,
  formatDlqTaskTypeLabel,
  formatEoTimeRange,
  getShiftStatusMeta,
} from '@/components/examination-officer/eoFormatters'

interface MetricCardProps {
  to: string
  label: string
  value: number
  helper: string
  icon: LucideIcon
  signal?: 'live' | 'ready' | 'alert'
  valueClassName?: string
}

function MetricCard({
  to,
  label,
  value,
  helper,
  icon: Icon,
  signal,
  valueClassName,
}: MetricCardProps) {
  return (
    <Link to={to} className={eoUi.statCard}>
      <div className="flex items-center justify-between gap-2">
        <span className="truncate text-[13px] font-medium text-[#526D8F]">{label}</span>
        <span className="flex items-center gap-2">
          {signal ? (
            <span
              aria-hidden="true"
              className={cn(
                'size-2 rounded-full',
                signal === 'live' &&
                  'bg-[#149674] shadow-[0_0_0_3px_rgba(20,150,116,0.16)] motion-safe:animate-pulse',
                signal === 'ready' && 'bg-[#126E57] shadow-[0_0_0_3px_rgba(20,118,94,0.14)]',
                signal === 'alert' && 'bg-[#B8344B] shadow-[0_0_0_3px_rgba(184,52,75,0.14)]',
              )}
            />
          ) : null}
          <Icon className="size-4 shrink-0 text-[#526D8F] transition-colors group-hover:text-[#1C4D8D]" aria-hidden="true" />
        </span>
      </div>
      <strong
        className={cn(
          'mt-2 block text-[28px] leading-tight font-semibold tracking-[-0.025em] text-[#0F2854] tabular-nums',
          valueClassName,
        )}
      >
        {value}
      </strong>
      <p className="mt-1 truncate text-xs font-normal text-[#526D8F]">{helper}</p>
    </Link>
  )
}

function isToday(value: string) {
  const date = new Date(value)
  const now = new Date()
  return !Number.isNaN(date.getTime()) && date.toDateString() === now.toDateString()
}

export function ExaminationOfficerDashboardPage() {
  const { user } = useAuth()
  const [sessions, setSessions] = useState<OfficialExamSession[]>([])
  const [shifts, setShifts] = useState<ExamShift[]>([])
  const [appeals, setAppeals] = useState<Appeal[]>([])
  const [dlqTasks, setDlqTasks] = useState<DeadLetterQueueTask[]>([])
  const [isLoading, setIsLoading] = useState(true)
  const [isRefreshing, setIsRefreshing] = useState(false)
  const [error, setError] = useState('')
  const loadEpochRef = useRef(0)

  const loadDashboard = useCallback(async () => {
    const epoch = ++loadEpochRef.current
    setIsRefreshing(true)
    setError('')
    const [sessionResult, shiftResult, appealResult, dlqResult] = await Promise.allSettled([
      officialExamService.getSessions(),
      officialExamService.getShifts(),
      appealsService.list(),
      deadLetterQueueService.listForExaminationOfficer('pending'),
    ])
    if (epoch !== loadEpochRef.current) return
    const failed = [sessionResult, shiftResult, appealResult, dlqResult].some(
      (result) => result.status === 'rejected',
    )
    if (sessionResult.status === 'fulfilled') setSessions(sessionResult.value)
    if (shiftResult.status === 'fulfilled') setShifts(shiftResult.value)
    if (appealResult.status === 'fulfilled') setAppeals(appealResult.value)
    if (dlqResult.status === 'fulfilled') setDlqTasks(dlqResult.value)
    if (failed) {
      setError('Một số dữ liệu tổng quan chưa tải được. Bạn có thể thử làm mới.')
    }
    setIsLoading(false)
    setIsRefreshing(false)
  }, [])

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadDashboard()
    }, 0)
    return () => {
      window.clearTimeout(timer)
      loadEpochRef.current += 1
    }
  }, [loadDashboard])

  const sessionsById = useMemo(
    () => new Map(sessions.map((item) => [item.id, item])),
    [sessions],
  )

  const todayShifts = useMemo(() => shifts.filter((shift) => isToday(shift.startTime)), [shifts])

  const prioritizedShifts = useMemo(() => {
    const rank = (shift: ExamShift) => {
      const st = shift.status.toLowerCase()
      if (st === 'in_progress') return 0
      if (st === 'completed' && !shift.isGradesPublished) return 1
      if (isToday(shift.startTime) && st === 'scheduled') return 2
      if (st === 'scheduled') return 3
      return 4
    }
    return [...shifts]
      .sort((a, b) => {
        const diff = rank(a) - rank(b)
        if (diff !== 0) return diff
        return (Date.parse(a.startTime) || 0) - (Date.parse(b.startTime) || 0)
      })
      .slice(0, 8)
  }, [shifts])

  const shiftsAwaitingPublish = useMemo(
    () =>
      shifts
        .filter((shift) => shift.status.toLowerCase() === 'completed' && !shift.isGradesPublished)
        .sort(
          (a, b) =>
            (Date.parse(b.endTime || b.startTime) || 0) -
            (Date.parse(a.endTime || a.startTime) || 0),
        ),
    [shifts],
  )

  const pendingAppeals = useMemo(
    () =>
      appeals.filter(
        (appeal) => !['APPROVED', 'REJECTED', 'CANCELLED'].includes(appeal.status.toUpperCase()),
      ),
    [appeals],
  )
  const pendingAssignments = useMemo(
    () =>
      pendingAppeals.filter(
        (appeal) => appeal.status.toUpperCase() === 'SUBMITTED_TO_EXAM_OFFICE' || !appeal.assignedTo,
      ),
    [pendingAppeals],
  )
  const appealsAwaitingOfficer = useMemo(
    () =>
      pendingAppeals.filter((appeal) => {
        const statusUpper = appeal.status.toUpperCase()
        return (
          statusUpper === 'SUBMITTED_TO_EXAM_OFFICE' ||
          statusUpper === 'REGRADED_BY_LECTURER' ||
          !appeal.assignedTo
        )
      }),
    [pendingAppeals],
  )
  const totalUrgentActions = shiftsAwaitingPublish.length + appealsAwaitingOfficer.length

  return (
    <div className={eoUi.page}>
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-lg font-semibold tracking-[-0.015em] text-[#0F2854] sm:text-xl">
            Xin chào, {user?.fullName ?? 'Cán bộ Khảo thí'}
          </h2>
          <p className="mt-0.5 text-sm text-[#526D8F]">
            Theo dõi đợt thi, phòng thi đang mở, tiến độ công bố điểm và phúc khảo trong học kỳ.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadDashboard()}
          disabled={isRefreshing}
          className={eoUi.btnOutline}
        >
          <RefreshCw className={cn('size-4', isRefreshing && 'animate-spin')} /> Làm mới
        </button>
      </header>

      {error ? (
        <div
          role="alert"
          className="flex items-center justify-between gap-3 rounded-2xl border border-rose-500/30 bg-[#FDF0F2] px-4 py-3 text-sm font-medium text-[#B8344B]"
        >
          <span>{error}</span>
          <button type="button" onClick={() => void loadDashboard()} className={eoUi.btnOutline}>
            <RefreshCw className="size-4" /> Thử lại
          </button>
        </div>
      ) : null}

      <section aria-label="Tổng quan Khảo thí" className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <MetricCard
          to="/examination-officer/exams"
          label="Đợt thi"
          value={sessions.length}
          helper="Kỳ thi chính thức"
          icon={CalendarDays}
        />
        <MetricCard
          to="/examination-officer/monitor"
          label="Ca thi hôm nay"
          value={todayShifts.length}
          helper={`Tổng ${shifts.length} ca thi`}
          icon={ScanSearch}
          signal={todayShifts.length > 0 ? 'live' : undefined}
        />
        <MetricCard
          to="/examination-officer/appeals"
          label="Phúc khảo chờ xử lý"
          value={pendingAppeals.length}
          helper={`${pendingAssignments.length} đơn chưa phân công`}
          icon={ClipboardCheck}
        />
        <MetricCard
          to="/examination-officer/dlq"
          label="Bài chấm cần xử lý"
          value={dlqTasks.length}
          helper="Bài thi chờ chấm lại"
          icon={AlertTriangle}
          signal={dlqTasks.length > 0 ? 'alert' : undefined}
          valueClassName={dlqTasks.length > 0 ? 'text-[#B8344B]' : undefined}
        />
      </section>

      <section aria-label="Lối tắt nghiệp vụ" className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {[
          {
            to: '/examination-officer/exams',
            title: 'Kỳ thi chính thức',
            desc: 'Yêu cầu đề, xếp phòng tự động hoặc thêm tay',
            icon: CalendarDays,
          },
          {
            to: '/examination-officer/monitor',
            title: 'Giám sát phòng thi',
            desc: 'Theo dõi ghế, mở khóa máy, đình chỉ',
            icon: ScanSearch,
          },
          {
            to: '/examination-officer/grades',
            title: 'Công bố điểm',
            desc: 'Khóa điểm chính thức & xuất biên bản',
            icon: FileBarChart2,
          },
          {
            to: '/examination-officer/appeals',
            title: 'Phúc khảo',
            desc: 'Phân công giảng viên & quyết định phúc khảo',
            icon: ClipboardCheck,
          },
        ].map(({ to, title, desc, icon: Icon }) => (
          <Link
            key={to}
            to={to}
            className={cn(
              eoUi.subCardInteractive,
              'group flex min-w-0 items-center justify-between gap-3 px-4 py-3.5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1C4D8D]',
            )}
          >
            <div className="flex min-w-0 items-center gap-3">
              <span className="flex size-10 shrink-0 items-center justify-center rounded-xl border border-[#4988C4]/22 bg-[#EEF6FE] text-[#1C4D8D] transition-colors group-hover:border-[#1C4D8D] group-hover:bg-[#1C4D8D] group-hover:text-white">
                <Icon className="size-4" aria-hidden="true" />
              </span>
              <div className="min-w-0">
                <strong className="block text-sm leading-snug font-semibold text-[#0F2854]">
                  {title}
                </strong>
                <span className="mt-0.5 block text-xs leading-snug text-[#526D8F]">{desc}</span>
              </div>
            </div>
            <ArrowRight className="size-4 shrink-0 text-[#526D8F] transition group-hover:translate-x-0.5 group-hover:text-[#1C4D8D]" />
          </Link>
        ))}
      </section>

      <section aria-label="Cần xử lý ngay" className={eoUi.card}>
        <div
          className={cn(
            eoUi.cardHeader,
            'flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between',
          )}
        >
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className={eoUi.cardTitle}>Cần xử lý ngay</h2>
              <span className={totalUrgentActions > 0 ? eoUi.pillBrand : eoUi.pillNeutral}>
                {isLoading ? '…' : `${totalUrgentActions} việc`}
              </span>
            </div>
            <p className={eoUi.cardHint}>
              Ca thi đã kết thúc chờ công bố điểm và đơn phúc khảo chờ Khảo thí phân công hoặc duyệt.
            </p>
          </div>
        </div>
        {isLoading && totalUrgentActions === 0 ? (
          <div className="flex items-center justify-center gap-2 p-6 text-sm font-medium text-[#526D8F]">
            <LoaderCircle className="size-4 animate-spin text-[#1C4D8D]" aria-hidden="true" />
            Đang kiểm tra đầu việc cần xử lý…
          </div>
        ) : totalUrgentActions === 0 ? (
          <div className="p-5">
            <EmptyState
              compact
              icon={CheckCircle2}
              title="Không có đầu việc khẩn cần xử lý"
              description="Các ca thi chờ công bố điểm và đơn phúc khảo chờ Khảo thí đều đã được xử lý."
            />
          </div>
        ) : (
          <div className="grid gap-4 p-5 lg:grid-cols-2">
            <div className="min-w-0 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-xs font-semibold text-[#526D8F]">
                  Ca chờ công bố điểm ({shiftsAwaitingPublish.length})
                </h3>
                {shiftsAwaitingPublish.length > 5 ? (
                  <Link
                    to="/examination-officer/grades"
                    className="text-xs font-semibold text-[#1C4D8D] hover:underline"
                  >
                    Xem tất cả
                  </Link>
                ) : null}
              </div>
              {shiftsAwaitingPublish.length === 0 ? (
                <p className="rounded-xl border border-dashed border-[#4988C4]/30 bg-[#F6FAFE] px-3.5 py-3 text-xs text-[#526D8F]">
                  Không có ca thi nào đang chờ công bố điểm.
                </p>
              ) : (
                <ul className="space-y-2">
                  {shiftsAwaitingPublish.slice(0, 5).map((shift) => {
                    const sessionTitle = sessionsById.get(shift.sessionId)?.title
                    return (
                      <li
                        key={shift.id}
                        className={cn(
                          eoUi.subCard,
                          'flex flex-wrap items-center justify-between gap-2 px-3.5 py-3 hover:border-[#1C4D8D]/45',
                        )}
                      >
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-semibold text-[#0F2854]">
                            {shift.shiftName || shift.id}
                          </p>
                          <p className="mt-0.5 truncate text-xs text-[#526D8F]">
                            {sessionTitle ? `${sessionTitle} · ` : ''}Phòng {shift.roomLab}
                          </p>
                        </div>
                        <Link
                          to={`/examination-officer/grades/${shift.id}`}
                          className={cn(eoUi.btnPrimary, 'h-9 shrink-0 px-3 text-xs')}
                        >
                          Mở công bố điểm <ArrowRight className="size-3.5" />
                        </Link>
                      </li>
                    )
                  })}
                </ul>
              )}
            </div>

            <div className="min-w-0 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-xs font-semibold text-[#526D8F]">
                  Phúc khảo chờ Khảo thí ({appealsAwaitingOfficer.length})
                </h3>
                {appealsAwaitingOfficer.length > 5 ? (
                  <Link
                    to="/examination-officer/appeals"
                    className="text-xs font-semibold text-[#1C4D8D] hover:underline"
                  >
                    Xem tất cả
                  </Link>
                ) : null}
              </div>
              {appealsAwaitingOfficer.length === 0 ? (
                <p className="rounded-xl border border-dashed border-[#4988C4]/30 bg-[#F6FAFE] px-3.5 py-3 text-xs text-[#526D8F]">
                  Không có đơn phúc khảo nào chờ phân công hoặc phê duyệt.
                </p>
              ) : (
                <ul className="space-y-2">
                  {appealsAwaitingOfficer.slice(0, 5).map((appeal) => {
                    const isReadyForApproval = appeal.status.toUpperCase() === 'REGRADED_BY_LECTURER'
                    return (
                      <li
                        key={appeal.id}
                        className={cn(
                          eoUi.subCard,
                          'flex flex-wrap items-center justify-between gap-2 px-3.5 py-3 hover:border-[#1C4D8D]/45',
                        )}
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <p className="truncate text-sm font-semibold text-[#0F2854]">
                              {appeal.studentCode || appeal.studentName}
                              {appeal.sessionTitle ? ` · ${appeal.sessionTitle}` : ''}
                            </p>
                            <span className={isReadyForApproval ? eoUi.pillBrand : eoUi.pillWarning}>
                              {isReadyForApproval ? 'Chờ duyệt' : 'Chờ gán GV'}
                            </span>
                          </div>
                          <p className="mt-0.5 truncate text-xs text-[#526D8F]">
                            {isReadyForApproval
                              ? 'Chờ duyệt kết quả phúc khảo'
                              : 'Cần phân công giảng viên'}
                          </p>
                        </div>
                        <Link
                          to={`/examination-officer/appeals/${appeal.id}`}
                          className={cn(eoUi.btnOutline, 'h-9 shrink-0 px-3 text-xs')}
                        >
                          Xử lý đơn <ArrowRight className="size-3.5" />
                        </Link>
                      </li>
                    )
                  })}
                </ul>
              )}
            </div>
          </div>
        )}
      </section>

      <section className={eoUi.card}>
        <div
          className={cn(
            eoUi.cardHeader,
            'flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between',
          )}
        >
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className={eoUi.cardTitle}>Ca thi cần theo dõi</h2>
              <span className={eoUi.pillNeutral}>
                {isLoading ? '…' : `${todayShifts.length} ca hôm nay`}
              </span>
            </div>
            <p className={eoUi.cardHint}>
              Ưu tiên ca đang diễn ra, ca đã kết thúc chờ công bố điểm và ca sắp tới.
            </p>
          </div>
          <Link to="/examination-officer/monitor" className={cn(eoUi.btnOutline, 'h-9 px-3 text-xs')}>
            Tất cả phòng
          </Link>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[760px] text-left text-sm">
            <thead className={eoUi.tableHead}>
              <tr>
                <th className="px-5 py-3">Ca thi</th>
                <th className="px-5 py-3">Phòng &amp; sĩ số</th>
                <th className="px-5 py-3">Thời gian</th>
                <th className="px-5 py-3">Trạng thái</th>
                <th className="px-5 py-3 text-right">Thao tác</th>
              </tr>
            </thead>
            <tbody className={eoUi.tableBody}>
              {prioritizedShifts.map((shift) => {
                const statusMeta = getShiftStatusMeta(shift.status)
                const sessionTitle = sessionsById.get(shift.sessionId)?.title
                return (
                  <tr key={shift.id} className={eoUi.tableRow}>
                    <td className="px-5 py-3.5">
                      <strong className="block font-semibold text-[#0F2854]">
                        {shift.shiftName || shift.id}
                      </strong>
                      {sessionTitle ? (
                        <span className="text-xs text-[#526D8F]">{sessionTitle}</span>
                      ) : null}
                    </td>
                    <td className="px-5 py-3.5 text-[#223E66] tabular-nums">
                      <span className="font-medium text-[#0F2854]">
                        {shift.roomLab || 'Chưa cập nhật'}
                      </span>
                      <span className="ml-2 text-xs text-[#526D8F]">
                        ({shift.assignedTicketsCount ?? 0}/{shift.maxSeats ?? 24} SV)
                      </span>
                    </td>
                    <td className="px-5 py-3.5 whitespace-nowrap text-xs font-medium text-[#223E66] tabular-nums">
                      {formatEoTimeRange(shift.startTime, shift.endTime)}
                    </td>
                    <td className="px-5 py-3.5">
                      <span className={statusMeta.chipClass}>{statusMeta.label}</span>
                    </td>
                    <td className="px-5 py-3.5">
                      <div className="flex justify-end gap-2">
                        <Link
                          to={`/examination-officer/monitor/${shift.id}`}
                          className={cn(eoUi.btnOutline, 'h-9 px-3 text-xs')}
                        >
                          Giám sát <ArrowRight className="size-3.5" />
                        </Link>
                        {shift.status.toLowerCase() === 'completed' ? (
                          <Link
                            to={`/examination-officer/grades/${shift.id}`}
                            className={cn(
                              shift.isGradesPublished ? eoUi.btnOutline : eoUi.btnPrimary,
                              'h-9 px-3 text-xs',
                            )}
                          >
                            {shift.isGradesPublished ? 'Xem bảng điểm' : 'Công bố điểm'}
                          </Link>
                        ) : null}
                      </div>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
        {isLoading && prioritizedShifts.length === 0 ? (
          <div className="flex items-center justify-center gap-2 p-6 text-sm font-medium text-[#526D8F]">
            <LoaderCircle className="size-4 animate-spin text-[#1C4D8D]" aria-hidden="true" />
            Đang tải danh sách ca thi…
          </div>
        ) : !isLoading && prioritizedShifts.length === 0 ? (
          <div className="p-5">
            <EmptyState
              compact
              icon={CalendarDays}
              title="Chưa có ca thi nào"
              description="Vào mục Kỳ thi chính thức để tạo ca thi và mở phòng thi."
            />
          </div>
        ) : null}
      </section>

      <section className="grid gap-4 lg:grid-cols-2">
        <section className={eoUi.card}>
          <div className={eoUi.cardHeader}>
            <div className="flex items-center justify-between gap-2">
              <h2 className={eoUi.cardTitle}>Phúc khảo cần xử lý</h2>
              <span className={eoUi.pillNeutral}>{pendingAppeals.length} đơn</span>
            </div>
            <p className={eoUi.cardHint}>Đơn phúc khảo đang chờ phân công hoặc phê duyệt.</p>
          </div>
          <div className="space-y-2.5 p-5">
            {isLoading && pendingAppeals.length === 0 ? (
              <div className="flex items-center justify-center gap-2 py-6 text-sm font-medium text-[#526D8F]">
                <LoaderCircle className="size-4 animate-spin text-[#1C4D8D]" aria-hidden="true" />
                Đang tải đơn phúc khảo…
              </div>
            ) : (
              <>
                {pendingAppeals.slice(0, 4).map((appeal) => {
                  const statusUpper = appeal.status.toUpperCase()
                  const appealStageLabel =
                    statusUpper === 'SUBMITTED_TO_EXAM_OFFICE' || !appeal.assignedTo
                      ? 'Chưa phân công'
                      : statusUpper === 'REGRADED_BY_LECTURER'
                        ? 'Chờ Khảo thí duyệt'
                        : 'Đã phân công'
                  return (
                    <Link
                      key={appeal.id}
                      to={`/examination-officer/appeals/${appeal.id}`}
                      className={cn(
                        eoUi.subCard,
                        'flex items-center justify-between gap-3 px-3.5 py-3 hover:-translate-y-0.5 hover:border-[#1C4D8D]/45',
                      )}
                    >
                      <span className="min-w-0">
                        <strong className="block truncate text-sm font-semibold text-[#0F2854]">
                          {appeal.studentCode || appeal.studentName}
                        </strong>
                        <span className="mt-0.5 block truncate text-xs text-[#526D8F]">
                          {appeal.reason || 'Đơn phúc khảo'} · {appealStageLabel}
                        </span>
                      </span>
                      <ArrowRight className="size-4 shrink-0 text-[#1C4D8D]" />
                    </Link>
                  )
                })}
                {!isLoading && pendingAppeals.length === 0 ? (
                  <EmptyState
                    compact
                    icon={ClipboardCheck}
                    title="Không có đơn tồn đọng"
                    description="Các đơn phúc khảo đang ở trạng thái ổn định."
                  />
                ) : null}
              </>
            )}
          </div>
        </section>
        <section className={eoUi.card}>
          <div className={eoUi.cardHeader}>
            <div className="flex items-center justify-between gap-2">
              <h2 className={eoUi.cardTitle}>Bài chấm cần xử lý</h2>
              <span className={dlqTasks.length > 0 ? eoUi.pillDanger : eoUi.pillNeutral}>
                {dlqTasks.length} bài
              </span>
            </div>
            <p className={eoUi.cardHint}>
              Các bài thi chính thức gặp gián đoạn khi chấm tự động cần Khảo thí kiểm tra.
            </p>
          </div>
          <div className="space-y-2.5 p-5">
            {isLoading && dlqTasks.length === 0 ? (
              <div className="flex items-center justify-center gap-2 py-6 text-sm font-medium text-[#526D8F]">
                <LoaderCircle className="size-4 animate-spin text-[#1C4D8D]" aria-hidden="true" />
                Đang tải bài chấm cần xử lý…
              </div>
            ) : (
              <>
                {dlqTasks.slice(0, 4).map((task) => (
                  <Link
                    key={task.id}
                    to="/examination-officer/dlq"
                    className={cn(
                      eoUi.subCard,
                      eoUi.focusDanger,
                      'flex items-center justify-between gap-3 px-3.5 py-3 hover:-translate-y-0.5',
                    )}
                  >
                    <span className="min-w-0">
                      <strong className="block truncate text-sm font-semibold text-[#0F2854]">
                        {formatDlqTaskTypeLabel(task.taskType)}
                      </strong>
                      <span className="mt-0.5 block truncate text-xs font-medium text-[#B8344B]">
                        Đã thử {task.retryCount} lần · {formatDlqStatusLabel(task.status)}
                      </span>
                    </span>
                    <ArrowRight className="size-4 shrink-0 text-[#B8344B]" />
                  </Link>
                ))}
                {!isLoading && dlqTasks.length === 0 ? (
                  <EmptyState
                    compact
                    icon={CheckCircle2}
                    title="Không có bài chấm tồn đọng"
                    description="Tất cả bài thi chính thức đang được chấm ổn định."
                  />
                ) : null}
              </>
            )}
          </div>
        </section>
      </section>
    </div>
  )
}
