import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  AlertTriangle,
  ArrowRight,
  CalendarDays,
  CheckCircle2,
  ChevronDown,
  ClipboardCheck,
  FileBarChart2,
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
import {
  AnimatedNumber,
  TableRowsSkeleton,
  UrgentListSkeleton,
} from '@/components/examination-officer/PortalVipPrimitives'
import { cn } from '@/lib/utils'
import { EmptyState } from '@/components/common/EmptyState'
import {
  formatDlqStatusLabel,
  formatDlqTaskTypeLabel,
  formatEoTimeRange,
  formatRoomLabLabel,
  getShiftStatusMeta,
} from '@/components/examination-officer/eoFormatters'

interface MetricCardProps {
  to: string
  label: string
  value: number
  helper: string
  icon: LucideIcon
  iconTone?: 'brand' | 'emerald' | 'amber' | 'rose'
  signal?: 'live' | 'ready' | 'alert'
  valueClassName?: string
}

const METRIC_ICON_TONES: Record<NonNullable<MetricCardProps['iconTone']>, string> = {
  brand: 'bg-[#E7F3FB] text-[#1C4D8D]',
  emerald: 'bg-[#e8f8f1] text-[#14765e]',
  amber: 'bg-[#FFF5DE] text-[#885008]',
  rose: 'bg-[#fdecec] text-[#b8344b]',
}

const METRIC_SURFACE_TONES: Record<NonNullable<MetricCardProps['iconTone']>, string> = {
  brand: '',
  emerald: 'border-emerald-500 bg-emerald-50/80',
  amber: 'border-amber-500 bg-amber-50/85',
  rose: 'border-rose-500 bg-rose-50/85',
}

function MetricCard({
  to,
  label,
  value,
  helper,
  icon: Icon,
  iconTone = 'brand',
  signal,
  valueClassName,
}: MetricCardProps) {
  return (
    <Link
      to={to}
      className={cn(
        eoUi.statCard,
        METRIC_SURFACE_TONES[iconTone],
        'flex-row items-center justify-between gap-3 px-4 py-3.5',
      )}
    >
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1.5">
          <span className="truncate text-xs font-bold tracking-[0.02em] text-[#153661] uppercase">
            {label}
          </span>
          {signal ? (
            <span
              aria-hidden="true"
              className={cn(
                'size-2 shrink-0 rounded-full',
                signal === 'live' && 'eo-live-ring bg-emerald-600 text-emerald-600 ring-3 ring-emerald-500/20',
                signal === 'ready' && 'bg-[#0B664C] ring-3 ring-emerald-500/15',
                signal === 'alert' && 'bg-[#BE123C] ring-3 ring-rose-500/25',
              )}
            />
          ) : null}
        </div>
        <div className="mt-2 flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
          <strong
            className={cn(
              'text-[28px] leading-none font-extrabold tracking-[-0.03em] text-[#0F2854] tabular-nums',
              valueClassName,
            )}
          >
            <AnimatedNumber value={value} />
          </strong>
          <span className="truncate text-xs font-semibold text-[#1E3A5F]">{helper}</span>
        </div>
      </div>
      <span
        className={cn(
          'grid size-10 shrink-0 place-items-center rounded-xl',
          METRIC_ICON_TONES[iconTone],
        )}
      >
        <Icon className="size-4.5" strokeWidth={2} aria-hidden="true" />
      </span>
    </Link>
  )
}

const DEFAULT_VISIBLE_SHIFTS = 3
const DEFAULT_VISIBLE_URGENT = 3

function isToday(value: string) {
  const date = new Date(value)
  const now = new Date()
  return !Number.isNaN(date.getTime()) && date.toDateString() === now.toDateString()
}

function isExpiredInProgressShift(shift: ExamShift, nowMs: number) {
  if (shift.status.toLowerCase() !== 'in_progress') return false
  const endMs = Date.parse(shift.endTime)
  return Number.isFinite(endMs) && endMs <= nowMs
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
  const [showAllShifts, setShowAllShifts] = useState(false)
  const [showAllUrgentShifts, setShowAllUrgentShifts] = useState(false)
  const [showAllUrgentAppeals, setShowAllUrgentAppeals] = useState(false)
  const [showAllBottomAppeals, setShowAllBottomAppeals] = useState(false)
  const [showAllBottomDlq, setShowAllBottomDlq] = useState(false)
  const [referenceNowMs, setReferenceNowMs] = useState(() => Date.now())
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
    setReferenceNowMs(Date.now())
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
        .filter(
          (shift) =>
            (shift.status.trim().toLowerCase() === 'completed' &&
              Boolean(shift.gradingFinalizedAt) &&
              !shift.isGradesPublished) ||
            isExpiredInProgressShift(shift, referenceNowMs),
        )
        .sort((a, b) => {
          const aExpired = isExpiredInProgressShift(a, referenceNowMs) ? 0 : 1
          const bExpired = isExpiredInProgressShift(b, referenceNowMs) ? 0 : 1
          if (aExpired !== bExpired) return aExpired - bExpired
          return (
            (Date.parse(b.endTime || b.startTime) || 0) -
            (Date.parse(a.endTime || a.startTime) || 0)
          )
        }),
    [referenceNowMs, shifts],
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
  const visibleShifts = showAllShifts
    ? prioritizedShifts
    : prioritizedShifts.slice(0, DEFAULT_VISIBLE_SHIFTS)
  const hiddenShiftCount = Math.max(0, prioritizedShifts.length - DEFAULT_VISIBLE_SHIFTS)
  const visibleUrgentShifts = shiftsAwaitingPublish.slice(
    0,
    showAllUrgentShifts ? 5 : DEFAULT_VISIBLE_URGENT,
  )
  const hiddenUrgentShiftCount = Math.max(
    0,
    Math.min(shiftsAwaitingPublish.length, 5) - DEFAULT_VISIBLE_URGENT,
  )
  const visibleUrgentAppeals = appealsAwaitingOfficer.slice(
    0,
    showAllUrgentAppeals ? 5 : DEFAULT_VISIBLE_URGENT,
  )
  const hiddenUrgentAppealCount = Math.max(
    0,
    Math.min(appealsAwaitingOfficer.length, 5) - DEFAULT_VISIBLE_URGENT,
  )
  const visibleBottomAppeals = pendingAppeals.slice(
    0,
    showAllBottomAppeals ? 6 : DEFAULT_VISIBLE_SHIFTS,
  )
  const hiddenBottomAppealCount = Math.max(
    0,
    Math.min(pendingAppeals.length, 6) - DEFAULT_VISIBLE_SHIFTS,
  )
  const visibleBottomDlq = dlqTasks.slice(
    0,
    showAllBottomDlq ? 6 : DEFAULT_VISIBLE_SHIFTS,
  )
  const hiddenBottomDlqCount = Math.max(
    0,
    Math.min(dlqTasks.length, 6) - DEFAULT_VISIBLE_SHIFTS,
  )

  return (
    <div className={eoUi.page}>
      <header className={eoUi.pageHeader}>
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className={eoUi.pageTitle}>
              Xin chào, {user?.fullName ?? 'Cán bộ Khảo thí'}
            </h2>
            {!isLoading && todayShifts.length > 0 ? (
              <span className={eoUi.bannerPill}>
                <span aria-hidden="true" className="eo-live-ring size-1.5 rounded-full bg-emerald-300 text-emerald-300" />
                {todayShifts.length} ca hôm nay
              </span>
            ) : null}
            {!isLoading && totalUrgentActions > 0 ? (
              <span className="inline-flex items-center gap-1 rounded-full border border-amber-300 bg-[#FEF3C7] px-2.5 py-0.5 text-xs font-bold text-[#78350F] shadow-2xs tabular-nums">
                {totalUrgentActions} việc cần xử lý
              </span>
            ) : null}
          </div>
          <p className={eoUi.pageSubtitle}>
            Điều phối đợt thi, giám sát phòng thi, công bố điểm và phân công phúc khảo.
          </p>
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void loadDashboard()}
            disabled={isRefreshing}
            className={eoUi.bannerBtnOutline}
          >
            <RefreshCw className={cn('size-4', isRefreshing && 'animate-spin')} /> Làm mới
          </button>
          <Link to="/examination-officer/exams" className={cn(eoUi.bannerBtnPrimary, 'group')}>
            Tổ chức kỳ thi <ArrowRight className={cn('size-4', eoUi.arrowGlide)} />
          </Link>
        </div>
      </header>

      {error ? (
        <div
          role="alert"
          className="flex items-center justify-between gap-3 rounded-xl border border-rose-300 bg-rose-50 px-4 py-3 text-sm font-semibold text-[#9F1239]"
        >
          <span>{error}</span>
          <button type="button" onClick={() => void loadDashboard()} className={eoUi.btnOutline}>
            <RefreshCw className="size-4" /> Thử lại
          </button>
        </div>
      ) : null}

      <section aria-label="Tổng quan Khảo thí" className="grid gap-3.5 sm:grid-cols-2 xl:grid-cols-4">
        <MetricCard
          to="/examination-officer/exams"
          label="Đợt thi"
          value={sessions.length}
          helper="Kỳ thi chính thức"
          icon={CalendarDays}
          iconTone="brand"
        />
        <MetricCard
          to="/examination-officer/monitor"
          label="Ca thi hôm nay"
          value={todayShifts.length}
          helper={`Tổng ${shifts.length} ca thi`}
          icon={ScanSearch}
          iconTone={todayShifts.length > 0 ? 'emerald' : 'brand'}
          signal={todayShifts.length > 0 ? 'live' : undefined}
          valueClassName={todayShifts.length > 0 ? 'text-[#065F46]' : undefined}
        />
        <MetricCard
          to="/examination-officer/appeals"
          label="Phúc khảo chờ xử lý"
          value={pendingAppeals.length}
          helper={`${pendingAssignments.length} đơn chưa phân công`}
          icon={ClipboardCheck}
          iconTone={pendingAppeals.length > 0 ? 'amber' : 'brand'}
          valueClassName={pendingAppeals.length > 0 ? 'text-[#92400E]' : undefined}
        />
        <MetricCard
          to="/examination-officer/dlq"
          label="Bài chấm cần xử lý"
          value={dlqTasks.length}
          helper="Bài thi chờ chấm lại"
          icon={AlertTriangle}
          iconTone={dlqTasks.length > 0 ? 'rose' : 'brand'}
          signal={dlqTasks.length > 0 ? 'alert' : undefined}
          valueClassName={dlqTasks.length > 0 ? 'text-[#9F1239]' : undefined}
        />
      </section>

      <section
        aria-label="Lối tắt nghiệp vụ"
        className="rounded-2xl border border-[#4F80B5] bg-[linear-gradient(180deg,#D2E5F6_0%,#E3F0FB_100%)] p-2.5 shadow-[inset_0_1px_3px_rgba(15,40,84,0.06)]"
      >
        <div className="grid gap-2.5 sm:grid-cols-2 xl:grid-cols-4">
          {[
            {
              to: '/examination-officer/exams',
              title: 'Kỳ thi chính thức',
              desc: 'Tổ chức kỳ thi, nhập DSSV & xếp ca',
              icon: CalendarDays,
              iconClass: 'bg-[#E7F3FB] text-[#1C4D8D]',
            },
            {
              to: '/examination-officer/monitor',
              title: 'Giám sát phòng thi',
              desc: 'Điểm danh, mở khóa BYOD & cảnh báo',
              icon: ScanSearch,
              iconClass: 'bg-[#E7F3FB] text-[#1C4D8D]',
            },
            {
              to: '/examination-officer/grades',
              title: 'Công bố điểm',
              desc: 'Khóa điểm chính thức & xuất biên bản',
              icon: FileBarChart2,
              iconClass: 'bg-[#e8f8f1] text-[#14765e]',
            },
            {
              to: '/examination-officer/appeals',
              title: 'Phúc khảo',
              desc: 'Phân công giảng viên & theo dõi chấm lại',
              icon: ClipboardCheck,
              iconClass:
                'bg-[linear-gradient(135deg,#D97706_0%,#F59E0B_100%)] text-white shadow-[0_4px_10px_-3px_rgba(217,119,6,0.36)]',
            },
          ].map(({ to, title, desc, icon: Icon, iconClass }) => (
            <Link
              key={to}
              to={to}
              className={cn(
                eoUi.subCardInteractive,
                'group flex min-w-0 items-center justify-between gap-2.5 px-3.5 py-2.5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1C4D8D]',
              )}
            >
              <div className="flex min-w-0 items-center gap-2.5">
                <span
                  className={cn(
                    'flex size-8 shrink-0 items-center justify-center rounded-lg',
                    iconClass,
                  )}
                >
                  <Icon className="size-4" strokeWidth={2} aria-hidden="true" />
                </span>
                <div className="min-w-0">
                  <strong className="block truncate text-[13.5px] font-bold text-[#0F2854] group-hover:text-[#1C4D8D]">
                    {title}
                  </strong>
                  <span className="mt-0.5 block truncate text-xs font-medium text-[#2B476B]">{desc}</span>
                </div>
              </div>
              <ArrowRight
                className={cn('size-4 shrink-0 text-[#1C4D8D]', eoUi.arrowGlide)}
              />
            </Link>
          ))}
        </div>
      </section>

      <section
        aria-label="Cần xử lý ngay"
        className={cn(
          eoUi.card,
          totalUrgentActions > 0 && eoUi.focusReady,
        )}
      >
        <div
          className={cn(
            eoUi.cardHeader,
            'flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between',
          )}
        >
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className={eoUi.cardTitle}>Cần xử lý ngay</h2>
              <span
                className={
                  isLoading
                    ? eoUi.pillNeutral
                    : totalUrgentActions > 0
                      ? eoUi.pillBrand
                      : eoUi.pillSuccess
                }
              >
                {isLoading ? '…' : totalUrgentActions > 0 ? `${totalUrgentActions} việc` : 'Ổn định'}
              </span>
            </div>
            <p className={eoUi.cardHint}>
              Ca thi chờ chốt/công bố điểm và đơn phúc khảo chờ Khảo thí thao tác.
            </p>
          </div>
        </div>
        {isLoading && totalUrgentActions === 0 ? (
          <UrgentListSkeleton label="Đang kiểm tra đầu việc cần xử lý…" />
        ) : totalUrgentActions === 0 ? (
          <div className="flex items-center gap-3 bg-[linear-gradient(135deg,#ECFDF5_0%,#E2F8EE_100%)] px-5 py-3.5 text-sm font-semibold text-[#065F46]">
            <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-emerald-600 text-white shadow-[0_4px_10px_-2px_rgba(5,150,105,0.45)]">
              <CheckCircle2 className="size-4.5" strokeWidth={2.1} aria-hidden="true" />
            </span>
            <p className="min-w-0">
              Không có đầu việc khẩn cần xử lý — mọi ca thi và đơn phúc khảo đang ổn định.
            </p>
          </div>
        ) : (
          <div
            className={cn(
              eoUi.cardGridWell,
              'grid gap-4',
              shiftsAwaitingPublish.length > 0 && appealsAwaitingOfficer.length > 0
                ? 'lg:grid-cols-2'
                : 'grid-cols-1',
            )}
          >
            {shiftsAwaitingPublish.length > 0 ? (
              <div className="min-w-0 space-y-2.5 rounded-xl border border-[#4F80B5] bg-[linear-gradient(180deg,#DFEEFC_0%,#F4F9FE_100%)] p-3.5 shadow-[0_5px_14px_-6px_rgba(15,40,84,0.14)]">
                <div className="flex items-center justify-between gap-2 border-b border-[#8FB4DA] pb-2">
                  <div className="flex min-w-0 items-center gap-2">
                    <span className="flex size-6 shrink-0 items-center justify-center rounded-md bg-[#1C4D8D] text-white">
                      <FileBarChart2 className="size-3.5" aria-hidden="true" />
                    </span>
                    <h3 className="truncate text-xs font-bold tracking-[0.02em] text-[#0F2854] uppercase">
                      {shiftsAwaitingPublish.some((s) => isExpiredInProgressShift(s, referenceNowMs))
                        ? `Ca chờ chốt / công bố điểm (${shiftsAwaitingPublish.length})`
                        : `Ca chờ công bố điểm (${shiftsAwaitingPublish.length})`}
                    </h3>
                  </div>
                  {shiftsAwaitingPublish.length > 5 ? (
                    <Link
                      to="/examination-officer/grades"
                      className="shrink-0 text-xs font-bold text-[#1C4D8D] hover:underline"
                    >
                      Xem tất cả
                    </Link>
                  ) : null}
                </div>
                <ul className="space-y-2">
                  {visibleUrgentShifts.map((shift) => {
                    const sessionTitle = sessionsById.get(shift.sessionId)?.title
                    const isExpiredOpen = isExpiredInProgressShift(shift, referenceNowMs)
                    return (
                      <li
                        key={shift.id}
                        className={cn(
                          eoUi.subCard,
                          'flex flex-wrap items-center justify-between gap-2 px-3.5 py-3',
                        )}
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span
                              aria-hidden="true"
                              className={cn(
                                'size-2 shrink-0 rounded-full',
                                isExpiredOpen ? 'bg-amber-500' : 'bg-[#1C4D8D]',
                              )}
                            />
                            <p className="truncate text-sm font-bold text-[#0F2854]">
                              {shift.shiftName || shift.id}
                            </p>
                            {isExpiredOpen ? (
                              <span className={eoUi.pillWarning}>Hết giờ · Chờ chốt ca</span>
                            ) : null}
                          </div>
                          <p className="mt-0.5 truncate text-xs font-semibold text-[#2B476B]">
                            {sessionTitle ? `${sessionTitle} · ` : ''}
                            {formatRoomLabLabel(shift.roomLab)}
                          </p>
                        </div>
                        <Link
                          to={
                            isExpiredOpen
                              ? `/examination-officer/monitor/${shift.id}`
                              : `/examination-officer/grades/${shift.id}`
                          }
                          className={cn(eoUi.btnPrimary, 'h-9 shrink-0 px-3 text-xs whitespace-nowrap')}
                        >
                          {isExpiredOpen ? 'Chốt ca ngay' : 'Mở công bố điểm'}{' '}
                          <ArrowRight className="size-3.5" />
                        </Link>
                      </li>
                    )
                  })}
                </ul>
                {hiddenUrgentShiftCount > 0 ? (
                  <button
                    type="button"
                    aria-expanded={showAllUrgentShifts}
                    onClick={() => setShowAllUrgentShifts((prev) => !prev)}
                    className={cn(eoUi.btnOutline, 'h-8 px-3 text-xs')}
                  >
                    <span>
                      {showAllUrgentShifts
                        ? 'Thu gọn'
                        : `Xem thêm ${hiddenUrgentShiftCount} ca`}
                    </span>
                    <ChevronDown
                      className={cn(
                        'size-3.5 transition-transform duration-200 motion-reduce:transition-none',
                        showAllUrgentShifts && 'rotate-180',
                      )}
                      aria-hidden="true"
                    />
                  </button>
                ) : null}
              </div>
            ) : null}

            {appealsAwaitingOfficer.length > 0 ? (
              <div className="min-w-0 space-y-2.5 rounded-xl border border-[#D98A1A] bg-[linear-gradient(180deg,#FEF0C7_0%,#FFFBF0_100%)] p-3.5 shadow-[0_5px_14px_-6px_rgba(180,83,9,0.14)]">
                <div className="flex items-center justify-between gap-2 border-b border-amber-300 pb-2">
                  <div className="flex min-w-0 items-center gap-2">
                    <span className="flex size-6 shrink-0 items-center justify-center rounded-md bg-amber-600 text-white">
                      <ClipboardCheck className="size-3.5" aria-hidden="true" />
                    </span>
                    <h3 className="truncate text-xs font-bold tracking-[0.02em] text-[#78350F] uppercase">
                      Phúc khảo cần thao tác ({appealsAwaitingOfficer.length})
                    </h3>
                  </div>
                  {appealsAwaitingOfficer.length > 5 ? (
                    <Link
                      to="/examination-officer/appeals"
                      className="shrink-0 text-xs font-bold text-[#92400E] hover:underline"
                    >
                      Xem tất cả
                    </Link>
                  ) : null}
                </div>
                <ul className="space-y-2">
                  {visibleUrgentAppeals.map((appeal) => {
                    const isReadyForApproval = appeal.status.toUpperCase() === 'REGRADED_BY_LECTURER'
                    return (
                      <li
                        key={appeal.id}
                        className={cn(
                          eoUi.subCard,
                          'flex flex-wrap items-center justify-between gap-2 px-3.5 py-3',
                        )}
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span
                              aria-hidden="true"
                              className={cn(
                                'size-2 shrink-0 rounded-full',
                                isReadyForApproval ? 'bg-[#1C4D8D]' : 'bg-amber-500',
                              )}
                            />
                            <p className="truncate text-sm font-bold text-[#0F2854]">
                              {appeal.studentCode || appeal.studentName}
                              {appeal.sessionTitle ? ` · ${appeal.sessionTitle}` : ''}
                            </p>
                            <span className={isReadyForApproval ? eoUi.pillBrand : eoUi.pillWarning}>
                              {isReadyForApproval ? 'Chờ cập nhật điểm' : 'Chờ phân công GV'}
                            </span>
                          </div>
                          <p className="mt-0.5 truncate text-xs font-semibold text-[#2B476B]">
                            {isReadyForApproval
                              ? 'Giảng viên đã chấm lại; cần cập nhật điểm theo kết quả.'
                              : 'Cần phân công giảng viên chấm lại'}
                          </p>
                        </div>
                        <Link
                          to={`/examination-officer/appeals/${appeal.id}`}
                          className={cn(eoUi.btnOutline, 'h-9 shrink-0 px-3 text-xs whitespace-nowrap')}
                        >
                          {isReadyForApproval ? 'Cập nhật điểm' : 'Phân công GV'} <ArrowRight className="size-3.5" />
                        </Link>
                      </li>
                    )
                  })}
                </ul>
                {hiddenUrgentAppealCount > 0 ? (
                  <button
                    type="button"
                    aria-expanded={showAllUrgentAppeals}
                    onClick={() => setShowAllUrgentAppeals((prev) => !prev)}
                    className={cn(eoUi.btnOutline, 'h-8 px-3 text-xs')}
                  >
                    <span>
                      {showAllUrgentAppeals
                        ? 'Thu gọn'
                        : `Xem thêm ${hiddenUrgentAppealCount} đơn`}
                    </span>
                    <ChevronDown
                      className={cn(
                        'size-3.5 transition-transform duration-200 motion-reduce:transition-none',
                        showAllUrgentAppeals && 'rotate-180',
                      )}
                      aria-hidden="true"
                    />
                  </button>
                ) : null}
              </div>
            ) : null}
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
          <div className="flex items-start gap-2.5">
            <span className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-lg bg-[#4988C4]/22 text-[#1C4D8D]">
              <CalendarDays className="size-4" strokeWidth={2} aria-hidden="true" />
            </span>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className={eoUi.cardTitle}>Ca thi cần theo dõi</h2>
                <span className={todayShifts.length > 0 ? eoUi.pillSuccess : eoUi.pillNeutral}>
                  {isLoading ? '…' : `${todayShifts.length} ca hôm nay`}
                </span>
              </div>
              <p className={eoUi.cardHint}>
                Ưu tiên ca đang diễn ra, ca đã kết thúc chờ công bố điểm và ca sắp tới.
              </p>
            </div>
          </div>
          <Link to="/examination-officer/monitor" className={cn(eoUi.btnOutline, 'h-9 shrink-0 px-3 text-xs')}>
            Tất cả phòng
          </Link>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[760px] text-left text-sm">
            <thead className={eoUi.tableHead}>
              <tr>
                <th className="px-5 py-3 font-bold">Ca thi</th>
                <th className="px-5 py-3 font-bold">Phòng &amp; sĩ số</th>
                <th className="px-5 py-3 font-bold">Thời gian</th>
                <th className="px-5 py-3 font-bold">Trạng thái</th>
                <th className="px-5 py-3 text-right font-bold">Thao tác</th>
              </tr>
            </thead>
            <tbody className={eoUi.tableBody}>
              {visibleShifts.map((shift) => {
                const statusMeta = getShiftStatusMeta(shift.status)
                const sessionTitle = sessionsById.get(shift.sessionId)?.title
                return (
                  <tr
                    key={shift.id}
                    className={eoUi.tableRow}
                  >
                    <td className="px-5 py-3.5">
                      <strong className="block font-bold text-[#0F2854]">
                        {shift.shiftName || shift.id}
                      </strong>
                      {sessionTitle ? (
                        <span className="text-xs font-medium text-[#2B476B]">{sessionTitle}</span>
                      ) : null}
                    </td>
                    <td className="px-5 py-3.5 whitespace-nowrap tabular-nums">
                      <span className="font-bold text-[#1C4D8D]">
                        {shift.roomLab ? formatRoomLabLabel(shift.roomLab) : 'Chưa cập nhật'}
                      </span>
                      <span className="ml-2 text-xs font-semibold text-[#2B476B]">
                        ({shift.assignedTicketsCount ?? 0}/{shift.maxSeats ?? 24} SV)
                      </span>
                    </td>
                    <td className="px-5 py-3.5 whitespace-nowrap text-xs font-semibold text-[#1E3A5F] tabular-nums">
                      {formatEoTimeRange(shift.startTime, shift.endTime)}
                    </td>
                    <td className="px-5 py-3.5 whitespace-nowrap">
                      {isExpiredInProgressShift(shift, referenceNowMs) ? (
                        <span className={cn(eoUi.pillWarning, 'whitespace-nowrap')}>
                          Hết giờ · Chờ chốt
                        </span>
                      ) : (
                        <span className={cn(statusMeta.chipClass, 'whitespace-nowrap')}>
                          {statusMeta.label}
                        </span>
                      )}
                    </td>
                    <td className="px-5 py-3.5 whitespace-nowrap">
                      <div className="flex justify-end gap-2">
                        <Link
                          to={`/examination-officer/monitor/${shift.id}`}
                          className={cn(eoUi.btnOutline, 'h-9 px-3 text-xs whitespace-nowrap')}
                        >
                          Giám sát <ArrowRight className="size-3.5" />
                        </Link>
                        {shift.status.toLowerCase() === 'completed' ? (
                          <Link
                            to={`/examination-officer/grades/${shift.id}`}
                            className={cn(
                              shift.isGradesPublished ? eoUi.btnOutline : eoUi.btnPrimary,
                              'h-9 px-3 text-xs whitespace-nowrap',
                            )}
                          >
                            {shift.isGradesPublished ? 'Xem bảng điểm' : shift.gradingFinalizedAt ? 'Công bố điểm' : 'Xem tiến độ'}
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
        {!isLoading && hiddenShiftCount > 0 ? (
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#CEDDED] bg-[#EEF6FC] px-5 py-2.5">
            <span className="text-xs font-semibold text-[#1E3A5F] tabular-nums">
              Đang hiển thị {visibleShifts.length}/{prioritizedShifts.length} ca thi ưu tiên
            </span>
            <button
              type="button"
              aria-expanded={showAllShifts}
              onClick={() => setShowAllShifts((prev) => !prev)}
              className={cn(eoUi.btnOutline, 'h-8 px-3 text-xs')}
            >
              <span>
                {showAllShifts ? 'Thu gọn lại' : `Xem thêm ${hiddenShiftCount} ca thi`}
              </span>
              <ChevronDown
                className={cn(
                  'size-3.5 transition-transform duration-200 motion-reduce:transition-none',
                  showAllShifts && 'rotate-180',
                )}
                aria-hidden="true"
              />
            </button>
          </div>
        ) : null}
        {isLoading && prioritizedShifts.length === 0 ? (
          <TableRowsSkeleton rows={4} label="Đang tải danh sách ca thi…" />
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
        <section className={cn(eoUi.card, 'flex flex-col')}>
          <div
            className={cn(
              'border-b px-5 py-3.5',
              pendingAppeals.length > 0
                ? 'border-[#D98A1A] bg-[linear-gradient(180deg,#FDECC2_0%,#FFF9EA_100%)]'
                : 'border-[#6E9AC8] bg-[linear-gradient(180deg,#C7E1F8_0%,#E2F0FC_100%)]',
            )}
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <span
                  className={cn(
                    'flex size-7 shrink-0 items-center justify-center rounded-lg text-white shadow-xs',
                    pendingAppeals.length > 0 ? 'bg-amber-600' : 'bg-[#1C4D8D]',
                  )}
                >
                  <ClipboardCheck className="size-4" aria-hidden="true" />
                </span>
                <h2 className={eoUi.cardTitle}>Phúc khảo cần xử lý</h2>
                <span className={pendingAppeals.length > 0 ? eoUi.pillWarning : eoUi.pillNeutral}>
                  {pendingAppeals.length} đơn
                </span>
              </div>
              {pendingAppeals.length > 0 ? (
                <Link
                  to="/examination-officer/appeals"
                  className="text-xs font-bold text-[#1C4D8D] hover:underline"
                >
                  Xem tất cả
                </Link>
              ) : null}
            </div>
            <p className="mt-1 text-xs font-medium text-[#2B476B]">
              Đơn phúc khảo đang chờ phân công hoặc đang chấm lại.
            </p>
          </div>
          <div className={cn(eoUi.cardGridWell, 'flex-1 space-y-2.5')}>
            {isLoading && pendingAppeals.length === 0 ? (
              <div role="status" aria-live="polite" className="space-y-2.5">
                <span className="sr-only">Đang tải đơn phúc khảo…</span>
                {[0, 1, 2].map((row) => (
                  <div
                    key={row}
                    aria-hidden="true"
                    className="flex items-center justify-between gap-3 rounded-xl border border-[#C5D7EA] bg-white px-3.5 py-3"
                  >
                    <div className="min-w-0 flex-1 space-y-1.5">
                      <div className="h-4 w-36 animate-pulse rounded-md bg-[#DCEBF7]" />
                      <div className="h-3.5 w-52 max-w-full animate-pulse rounded-md bg-[#DCEBF7]" />
                    </div>
                    <div className="size-4 shrink-0 animate-pulse rounded bg-[#DCEBF7]" />
                  </div>
                ))}
              </div>
            ) : (
              <>
                {visibleBottomAppeals.map((appeal) => {
                  const statusUpper = appeal.status.toUpperCase()
                  const isUnassigned =
                    statusUpper === 'SUBMITTED_TO_EXAM_OFFICE' || !appeal.assignedTo
                  const appealStageLabel = isUnassigned
                    ? 'Chưa phân công'
                    : statusUpper === 'REGRADED_BY_LECTURER'
                      ? 'Chờ cập nhật điểm'
                      : 'Đã phân công'
                  return (
                    <Link
                      key={appeal.id}
                      to={`/examination-officer/appeals/${appeal.id}`}
                      className={cn(
                        eoUi.subCardInteractive,
                        'group flex items-center justify-between gap-3 px-3.5 py-3',
                      )}
                    >
                      <span className="min-w-0">
                        <strong className="flex items-center gap-2 truncate text-sm font-bold text-[#0F2854] group-hover:text-[#1C4D8D]">
                          <span
                            aria-hidden="true"
                            className={cn(
                              'size-2 shrink-0 rounded-full',
                              isUnassigned ? 'bg-amber-500' : 'bg-[#1C4D8D]',
                            )}
                          />
                          <span className="truncate">{appeal.studentCode || appeal.studentName}</span>
                        </strong>
                        <span className="mt-0.5 block truncate text-xs font-medium text-[#2B476B]">
                          {appeal.reason || 'Đơn phúc khảo'} · {appealStageLabel}
                        </span>
                      </span>
                      <ArrowRight className={cn('size-4 shrink-0 text-[#1C4D8D]', eoUi.arrowGlide)} />
                    </Link>
                  )
                })}
                {hiddenBottomAppealCount > 0 ? (
                  <button
                    type="button"
                    aria-expanded={showAllBottomAppeals}
                    onClick={() => setShowAllBottomAppeals((prev) => !prev)}
                    className={cn(eoUi.btnOutline, 'h-8 px-3 text-xs')}
                  >
                    <span>
                      {showAllBottomAppeals
                        ? 'Thu gọn'
                        : `Xem thêm ${hiddenBottomAppealCount} đơn`}
                    </span>
                    <ChevronDown
                      className={cn(
                        'size-3.5 transition-transform duration-200 motion-reduce:transition-none',
                        showAllBottomAppeals && 'rotate-180',
                      )}
                      aria-hidden="true"
                    />
                  </button>
                ) : null}
                {!isLoading && pendingAppeals.length === 0 ? (
                  <div className="flex items-center gap-3 rounded-xl border border-emerald-300 bg-emerald-50/85 px-4 py-3 text-xs font-semibold text-[#065F46]">
                    <CheckCircle2 className="size-4.5 shrink-0 text-emerald-600" aria-hidden="true" />
                    <span>Không có đơn phúc khảo tồn đọng.</span>
                  </div>
                ) : null}
              </>
            )}
          </div>
        </section>

        <section className={cn(eoUi.card, 'flex flex-col')}>
          <div
            className={cn(
              'border-b px-5 py-3.5',
              dlqTasks.length > 0
                ? 'border-[#CC3B5B] bg-[linear-gradient(180deg,#FCD9E1_0%,#FFF1F4_100%)]'
                : 'border-[#158A67] bg-[linear-gradient(180deg,#D5F5E7_0%,#ECFDF5_100%)]',
            )}
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <span
                  className={cn(
                    'flex size-7 shrink-0 items-center justify-center rounded-lg text-white shadow-xs',
                    dlqTasks.length > 0 ? 'bg-[#BE123C]' : 'bg-emerald-600',
                  )}
                >
                  {dlqTasks.length > 0 ? (
                    <AlertTriangle className="size-4" aria-hidden="true" />
                  ) : (
                    <CheckCircle2 className="size-4" aria-hidden="true" />
                  )}
                </span>
                <h2 className={eoUi.cardTitle}>Bài chấm cần xử lý</h2>
                <span className={dlqTasks.length > 0 ? eoUi.pillDanger : eoUi.pillSuccess}>
                  {dlqTasks.length} bài
                </span>
              </div>
              {dlqTasks.length > 0 ? (
                <Link
                  to="/examination-officer/dlq"
                  className="text-xs font-bold text-[#9F1239] hover:underline"
                >
                  Xem tất cả
                </Link>
              ) : null}
            </div>
            <p className="mt-1 text-xs font-medium text-[#2B476B]">
              Bài thi chính thức gặp gián đoạn khi chấm tự động cần Khảo thí kiểm tra.
            </p>
          </div>
          <div className={cn(eoUi.cardGridWell, 'flex-1 space-y-2.5')}>
            {isLoading && dlqTasks.length === 0 ? (
              <div role="status" aria-live="polite" className="space-y-2.5">
                <span className="sr-only">Đang tải bài chấm cần xử lý…</span>
                {[0, 1, 2].map((row) => (
                  <div
                    key={row}
                    aria-hidden="true"
                    className="flex items-center justify-between gap-3 rounded-xl border border-[#C5D7EA] bg-white px-3.5 py-3"
                  >
                    <div className="min-w-0 flex-1 space-y-1.5">
                      <div className="h-4 w-40 animate-pulse rounded-md bg-[#DCEBF7]" />
                      <div className="h-3.5 w-48 max-w-full animate-pulse rounded-md bg-[#DCEBF7]" />
                    </div>
                    <div className="size-4 shrink-0 animate-pulse rounded bg-[#DCEBF7]" />
                  </div>
                ))}
              </div>
            ) : (
              <>
                {visibleBottomDlq.map((task) => (
                  <Link
                    key={task.id}
                    to="/examination-officer/dlq"
                    className={cn(
                      eoUi.subCardInteractive,
                      eoUi.focusDanger,
                      'group flex items-center justify-between gap-3 px-3.5 py-3',
                    )}
                  >
                    <span className="min-w-0">
                      <strong className="flex items-center gap-2 truncate text-sm font-bold text-[#0F2854]">
                        <span aria-hidden="true" className="size-2 shrink-0 rounded-full bg-[#BE123C]" />
                        <span className="truncate">{formatDlqTaskTypeLabel(task.taskType)}</span>
                      </strong>
                      <span className="mt-0.5 block truncate text-xs font-semibold text-[#9F1239]">
                        Đã thử {task.retryCount} lần · {formatDlqStatusLabel(task.status)}
                      </span>
                    </span>
                    <ArrowRight className={cn('size-4 shrink-0 text-[#9F1239]', eoUi.arrowGlide)} />
                  </Link>
                ))}
                {hiddenBottomDlqCount > 0 ? (
                  <button
                    type="button"
                    aria-expanded={showAllBottomDlq}
                    onClick={() => setShowAllBottomDlq((prev) => !prev)}
                    className={cn(eoUi.btnOutline, 'h-8 px-3 text-xs')}
                  >
                    <span>
                      {showAllBottomDlq
                        ? 'Thu gọn'
                        : `Xem thêm ${hiddenBottomDlqCount} bài`}
                    </span>
                    <ChevronDown
                      className={cn(
                        'size-3.5 transition-transform duration-200 motion-reduce:transition-none',
                        showAllBottomDlq && 'rotate-180',
                      )}
                      aria-hidden="true"
                    />
                  </button>
                ) : null}
                {!isLoading && dlqTasks.length === 0 ? (
                  <div className="flex items-center gap-3 rounded-xl border border-emerald-300 bg-emerald-50/85 px-4 py-3 text-xs font-semibold text-[#065F46]">
                    <CheckCircle2 className="size-4.5 shrink-0 text-emerald-600" aria-hidden="true" />
                    <span>Không có bài chấm tồn đọng — tất cả bài thi chính thức đang chấm ổn định.</span>
                  </div>
                ) : null}
              </>
            )}
          </div>
        </section>
      </section>
    </div>
  )
}
