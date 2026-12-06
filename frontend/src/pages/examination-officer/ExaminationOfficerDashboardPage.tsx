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
  RotateCcw,
  ScanSearch,
  TicketCheck,
  type LucideIcon,
} from 'lucide-react'
import { useAuth } from '@/hooks/useAuth'
import { officialExamService } from '@/services/officialExam.service'
import { appealsService } from '@/services/appeals.service'
import { deadLetterQueueService } from '@/services/deadLetterQueue.service'
import type { OfficialExamSession, ExamShift } from '@/types/officialExam.types'
import type { Appeal } from '@/types/appeal.types'
import type { DeadLetterQueueTask } from '@/types/deadLetterQueue.types'
import { PageBanner, BannerFact } from '@/design/ui'
import { ds } from '@/design/system'
import { cn } from '@/lib/utils'
import { EmptyState } from '@/components/common/EmptyState'
import { toast } from '@/components/common/toastStore'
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
  tone: string
}

function MetricCard({ to, label, value, helper, icon: Icon, tone }: MetricCardProps) {
  return (
    <Link
      to={to}
      className={cn(
        'group flex items-center gap-4 rounded-2xl border px-4 py-4 shadow-[0_10px_24px_rgba(15,40,84,0.08)] transition duration-200 hover:-translate-y-0.5 hover:shadow-[0_14px_28px_rgba(15,40,84,0.14)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1C4D8D] motion-reduce:transform-none',
        tone,
      )}
    >
      <span className="flex size-12 shrink-0 items-center justify-center rounded-2xl bg-[#1C4D8D] text-white transition group-hover:bg-[#0F2854]">
        <Icon className="size-5" aria-hidden="true" />
      </span>
      <div className="min-w-0">
        <p className="truncate text-[11px] font-bold tracking-[0.06em] text-[#1E3A5F] uppercase">
          {label}
        </p>
        <strong className="mt-0.5 block text-[1.65rem] leading-none font-black tracking-[-0.04em] text-[#0F2854]">
          {value}
        </strong>
        <p className="mt-1 truncate text-xs font-semibold text-[#1E3A5F]">{helper}</p>
      </div>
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
      toast.error('Không tải đầy đủ dữ liệu tổng quan Khảo thí.')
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
    <div className={ds.page}>
      <PageBanner
        icon={TicketCheck}
        eyebrow="CỔNG KHẢO THÍ"
        title={
          <>
            Điều hành kỳ thi chính thức,{' '}
            <span className="text-[#BDE8F5]">{user?.fullName ?? 'Cán bộ Khảo thí'}</span>
          </>
        }
        description="Quản lý đợt thi, chia phòng thi, giám sát ca thi trực tiếp, công bố điểm và điều phối phúc khảo."
        extras={
          <>
            <BannerFact icon={CalendarDays}>Điều phối ca thi</BannerFact>
            <BannerFact icon={ScanSearch} tone="green">
              Giám sát phòng thi
            </BannerFact>
            <BannerFact icon={RotateCcw} tone="violet">
              Bài chấm cần xử lý
            </BannerFact>
          </>
        }
      />

      {error ? (
        <div
          role="alert"
          className="flex items-center justify-between gap-3 rounded-xl border border-[#f3c2c8] bg-[#fdecec] px-4 py-3 text-sm font-semibold text-[#a43d4b]"
        >
          <span>{error}</span>
          <button type="button" onClick={() => void loadDashboard()} className={ds.outlineButton}>
            <RefreshCw className="size-4" /> Thử lại
          </button>
        </div>
      ) : null}

      <section aria-label="Tổng quan Khảo thí" className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <MetricCard
          to="/examination-officer/exams"
          label="Đợt thi"
          value={sessions.length}
          helper="Kỳ thi chính thức"
          icon={CalendarDays}
          tone="border-[#88b2de]/55 bg-[linear-gradient(145deg,#e9f5fc_0%,#cae3f5_100%)]"
        />
        <MetricCard
          to="/examination-officer/monitor"
          label="Ca thi hôm nay"
          value={todayShifts.length}
          helper={`Tổng ${shifts.length} ca thi`}
          icon={ScanSearch}
          tone="border-[#edca8c]/55 bg-[linear-gradient(145deg,#fff4e2_0%,#f9dcac_100%)]"
        />
        <MetricCard
          to="/examination-officer/appeals"
          label="Phúc khảo chờ xử lý"
          value={pendingAppeals.length}
          helper={`${pendingAssignments.length} đơn chưa phân công`}
          icon={ClipboardCheck}
          tone="border-[#c4afe8]/55 bg-[linear-gradient(145deg,#f2eafc_0%,#ddcef7_100%)]"
        />
        <MetricCard
          to="/examination-officer/dlq"
          label="Bài chấm cần xử lý"
          value={dlqTasks.length}
          helper="Bài thi chờ chấm lại"
          icon={AlertTriangle}
          tone="border-[#f3c2c8]/55 bg-[linear-gradient(145deg,#fff1f2_0%,#fde1e5_100%)]"
        />
      </section>

      <section aria-label="Lối tắt nghiệp vụ" className="grid gap-2.5 sm:grid-cols-2 xl:grid-cols-4">
        {[
          {
            to: '/examination-officer/exams',
            title: 'Kỳ thi & Mở ca',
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
            className="group flex min-w-0 items-center justify-between gap-3 rounded-2xl border border-[#7290B0] bg-white px-4 py-3.5 transition hover:border-[#4988C4] hover:bg-[#F8FBFD]"
          >
            <div className="flex min-w-0 items-center gap-3">
              <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-[#E7F3FB] text-[#1C4D8D] transition group-hover:bg-[#1C4D8D] group-hover:text-white">
                <Icon className="size-4" aria-hidden="true" />
              </span>
              <div className="min-w-0">
                <strong className="block text-sm leading-snug text-[#0F2854]">{title}</strong>
                <span className="mt-0.5 block text-xs leading-snug font-medium text-[#1E3A5F]">
                  {desc}
                </span>
              </div>
            </div>
            <ArrowRight className="size-4 shrink-0 text-[#1C4D8D] transition group-hover:translate-x-0.5" />
          </Link>
        ))}
      </section>

      <section aria-label="Cần xử lý ngay" className={ds.section}>
        <div
          className={cn(
            ds.sectionHeader,
            'flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between',
          )}
        >
          <div className="min-w-0">
            <div className={ds.sectionTitleRow}>
              <span className={ds.sectionIconWrap}>
                <AlertTriangle className={ds.sectionIcon} aria-hidden="true" />
              </span>
              <h2 className={ds.sectionTitle}>Cần xử lý ngay</h2>
              <span className={ds.sectionBadge}>
                {isLoading ? '…' : `${totalUrgentActions} việc`}
              </span>
            </div>
            <p className={ds.sectionHint}>
              Ca thi đã kết thúc chờ công bố điểm và đơn phúc khảo chờ Khảo thí phân công hoặc duyệt.
            </p>
          </div>
        </div>
        {isLoading && totalUrgentActions === 0 ? (
          <div className="flex items-center justify-center gap-2 p-6 text-sm font-semibold text-[#1E3A5F]">
            <LoaderCircle className="size-4 animate-spin" aria-hidden="true" />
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
                <h3 className="text-xs font-bold tracking-[0.06em] text-[#1C4D8D] uppercase">
                  Ca chờ công bố điểm ({shiftsAwaitingPublish.length})
                </h3>
                {shiftsAwaitingPublish.length > 5 ? (
                  <Link
                    to="/examination-officer/grades"
                    className="text-xs font-bold text-[#1C4D8D] hover:underline"
                  >
                    Xem tất cả
                  </Link>
                ) : null}
              </div>
              {shiftsAwaitingPublish.length === 0 ? (
                <p className="rounded-xl border border-dashed border-[#CBD8E6] bg-[#F8FBFD] px-3.5 py-3 text-xs font-medium text-[#1E3A5F]">
                  Không có ca thi nào đang chờ công bố điểm.
                </p>
              ) : (
                <ul className="space-y-2">
                  {shiftsAwaitingPublish.slice(0, 5).map((shift) => {
                    const sessionTitle = sessionsById.get(shift.sessionId)?.title
                    return (
                      <li
                        key={shift.id}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#edca8c] bg-[#fffbf2] px-3.5 py-2.5"
                      >
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-bold text-[#0F2854]">
                            {shift.shiftName || shift.id}
                          </p>
                          <p className="mt-0.5 truncate text-xs font-medium text-[#1E3A5F]">
                            {sessionTitle ? `${sessionTitle} · ` : ''}Phòng {shift.roomLab}
                          </p>
                        </div>
                        <Link
                          to={`/examination-officer/grades/${shift.id}`}
                          className={cn(ds.primaryButton, 'h-9 shrink-0 px-3 text-xs')}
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
                <h3 className="text-xs font-bold tracking-[0.06em] text-[#1C4D8D] uppercase">
                  Phúc khảo chờ Khảo thí ({appealsAwaitingOfficer.length})
                </h3>
                {appealsAwaitingOfficer.length > 5 ? (
                  <Link
                    to="/examination-officer/appeals"
                    className="text-xs font-bold text-[#1C4D8D] hover:underline"
                  >
                    Xem tất cả
                  </Link>
                ) : null}
              </div>
              {appealsAwaitingOfficer.length === 0 ? (
                <p className="rounded-xl border border-dashed border-[#CBD8E6] bg-[#F8FBFD] px-3.5 py-3 text-xs font-medium text-[#1E3A5F]">
                  Không có đơn phúc khảo nào chờ phân công hoặc phê duyệt.
                </p>
              ) : (
                <ul className="space-y-2">
                  {appealsAwaitingOfficer.slice(0, 5).map((appeal) => {
                    const isReadyForApproval = appeal.status.toUpperCase() === 'REGRADED_BY_LECTURER'
                    return (
                      <li
                        key={appeal.id}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#c4afe8] bg-[#f9f6ff] px-3.5 py-2.5"
                      >
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-bold text-[#0F2854]">
                            {appeal.studentCode || appeal.studentName}
                            {appeal.sessionTitle ? ` · ${appeal.sessionTitle}` : ''}
                          </p>
                          <p className="mt-0.5 truncate text-xs font-semibold text-[#5a3b8c]">
                            {isReadyForApproval ? 'Chờ duyệt kết quả phúc khảo' : 'Cần phân công giảng viên'}
                          </p>
                        </div>
                        <Link
                          to={`/examination-officer/appeals/${appeal.id}`}
                          className={cn(ds.outlineButton, 'h-9 shrink-0 px-3 text-xs')}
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

      <section className={ds.section}>
        <div
          className={cn(
            ds.sectionHeader,
            'flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between',
          )}
        >
          <div>
            <div className={ds.sectionTitleRow}>
              <span className={ds.sectionIconWrap}>
                <CalendarDays className={ds.sectionIcon} aria-hidden="true" />
              </span>
              <h2 className={ds.sectionTitle}>Ca thi cần theo dõi</h2>
              <span className={ds.sectionBadge}>
                {isLoading ? '…' : `${todayShifts.length} ca hôm nay`}
              </span>
            </div>
            <p className={ds.sectionHint}>
              Ưu tiên ca đang diễn ra, ca đã kết thúc chờ công bố điểm và ca sắp tới.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void loadDashboard()}
            disabled={isRefreshing}
            className={ds.outlineButton}
          >
            <RefreshCw className={cn('size-4', isRefreshing && 'animate-spin')} /> Làm mới
          </button>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[760px] text-left text-sm">
            <thead className="bg-[#F4FBFD] text-xs font-bold tracking-[0.06em] text-[#1E3A5F] uppercase">
              <tr>
                <th className="px-5 py-3">Ca thi</th>
                <th className="px-5 py-3">Phòng & Sĩ số</th>
                <th className="px-5 py-3">Thời gian</th>
                <th className="px-5 py-3">Trạng thái</th>
                <th className="px-5 py-3 text-right">Thao tác</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#CBD8E6]">
              {prioritizedShifts.map((shift) => {
                const statusMeta = getShiftStatusMeta(shift.status)
                const sessionTitle = sessionsById.get(shift.sessionId)?.title
                return (
                  <tr key={shift.id} className="hover:bg-[#F8FBFD]">
                    <td className="px-5 py-3">
                      <strong className="block font-bold text-[#0F2854]">
                        {shift.shiftName || shift.id}
                      </strong>
                      {sessionTitle ? (
                        <span className="text-xs font-medium text-[#1E3A5F]">{sessionTitle}</span>
                      ) : null}
                    </td>
                    <td className="px-5 py-3 text-[#1E3A5F]">
                      <span className="font-semibold text-[#0F2854]">
                        {shift.roomLab || 'Chưa cập nhật'}
                      </span>
                      <span className="ml-2 text-xs font-medium">
                        ({shift.assignedTicketsCount ?? 0}/{shift.maxSeats ?? 24} SV)
                      </span>
                    </td>
                    <td className="px-5 py-3 whitespace-nowrap font-medium text-[#1E3A5F]">
                      {formatEoTimeRange(shift.startTime, shift.endTime)}
                    </td>
                    <td className="px-5 py-3">
                      <span className={statusMeta.chipClass}>{statusMeta.label}</span>
                    </td>
                    <td className="px-5 py-3">
                      <div className="flex justify-end gap-2">
                        <Link
                          to={`/examination-officer/monitor/${shift.id}`}
                          className={ds.outlineButton}
                        >
                          Giám sát <ArrowRight className="size-3.5" />
                        </Link>
                        {shift.status.toLowerCase() === 'completed' ? (
                          <Link
                            to={`/examination-officer/grades/${shift.id}`}
                            className={shift.isGradesPublished ? ds.outlineButton : ds.primaryButton}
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
          <div className="flex items-center justify-center gap-2 p-6 text-sm font-semibold text-[#1E3A5F]">
            <LoaderCircle className="size-4 animate-spin" aria-hidden="true" />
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
        <section className={ds.section}>
          <div className={ds.sectionHeader}>
            <div className={ds.sectionTitleRow}>
              <span className={ds.sectionIconWrap}>
                <ClipboardCheck className={ds.sectionIcon} aria-hidden="true" />
              </span>
              <h2 className={ds.sectionTitle}>Phúc khảo cần xử lý</h2>
            </div>
            <p className={ds.sectionHint}>Đơn phúc khảo đang chờ phân công hoặc phê duyệt.</p>
          </div>
          <div className="space-y-3 p-5">
            {isLoading && pendingAppeals.length === 0 ? (
              <div className="flex items-center justify-center gap-2 py-6 text-sm font-semibold text-[#1E3A5F]">
                <LoaderCircle className="size-4 animate-spin" aria-hidden="true" />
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
                      className="flex items-center justify-between gap-3 rounded-xl border border-[#7290B0] bg-[#F8FBFD] px-3 py-3 transition hover:-translate-y-0.5 hover:border-[#4988C4]"
                    >
                      <span className="min-w-0">
                        <strong className="block truncate text-sm text-[#0F2854]">
                          {appeal.studentCode || appeal.studentName}
                        </strong>
                        <span className="mt-1 block truncate text-xs font-medium text-[#1E3A5F]">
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
        <section className={ds.section}>
          <div className={ds.sectionHeader}>
            <div className={ds.sectionTitleRow}>
              <span className={ds.sectionIconWrap}>
                <AlertTriangle className={ds.sectionIcon} aria-hidden="true" />
              </span>
              <h2 className={ds.sectionTitle}>Bài chấm cần xử lý</h2>
            </div>
            <p className={ds.sectionHint}>
              Các bài thi chính thức gặp gián đoạn khi chấm tự động cần Khảo thí kiểm tra.
            </p>
          </div>
          <div className="space-y-3 p-5">
            {isLoading && dlqTasks.length === 0 ? (
              <div className="flex items-center justify-center gap-2 py-6 text-sm font-semibold text-[#1E3A5F]">
                <LoaderCircle className="size-4 animate-spin" aria-hidden="true" />
                Đang tải bài chấm cần xử lý…
              </div>
            ) : (
              <>
                {dlqTasks.slice(0, 4).map((task) => (
                  <Link
                    key={task.id}
                    to="/examination-officer/dlq"
                    className="flex items-center justify-between gap-3 rounded-xl border border-rose-500 bg-[#fff7f7] px-3 py-3 transition hover:-translate-y-0.5"
                  >
                    <span className="min-w-0">
                      <strong className="block truncate text-sm text-[#0F2854]">
                        {formatDlqTaskTypeLabel(task.taskType)}
                      </strong>
                      <span className="mt-1 block truncate text-xs font-semibold text-[#a43d4b]">
                        Đã thử {task.retryCount} lần · {formatDlqStatusLabel(task.status)}
                      </span>
                    </span>
                    <ArrowRight className="size-4 shrink-0 text-[#b8344b]" />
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
