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
import { classService } from '@/services/class.service'
import { FilterDropMenu, type FilterDropMenuOption } from '@/components/common/FilterDropMenu'
import { StatusTabs } from '@/components/common/StatusTabs'
import { officialExamService } from '@/services/officialExam.service'
import { appealsService } from '@/services/appeals.service'
import { deadLetterQueueService } from '@/services/deadLetterQueue.service'
import type { OfficialExamSession, ExamShift } from '@/types/officialExam.types'
import type { Appeal } from '@/types/appeal.types'
import type { DeadLetterQueueTask } from '@/types/deadLetterQueue.types'
import type { SemesterOption } from '@/types/class.types'
import { eoUi } from '@/components/examination-officer/eoUi'
import { OverdueSlaBadge } from '@/components/examination-officer/OverdueSlaBadge'
import { coloredCardTones } from '@/design/coloredCardTones'
import { BannerFact, PageBanner } from '@/design/ui'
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
  formatRoomLabLabel,
  getShiftStatusMeta,
} from '@/components/examination-officer/eoFormatters'

interface MetricCardProps {
  to: string
  label: string
  value: number | string
  helper: string
  icon: LucideIcon
  iconTone?: 'brand' | 'emerald' | 'amber' | 'rose'
  signal?: 'live' | 'ready' | 'alert'
  valueClassName?: string
}

const METRIC_ICON_TONES: Record<NonNullable<MetricCardProps['iconTone']>, string> = {
  brand: 'bg-[#1C4D8D] text-white',
  emerald: 'bg-[#16836a] text-white',
  amber: 'bg-[#c26a12] text-white',
  rose: 'bg-[#c2415b] text-white',
}

const METRIC_SURFACE_TONES: Record<NonNullable<MetricCardProps['iconTone']>, string> = {
  brand: coloredCardTones.blue,
  emerald: coloredCardTones.green,
  amber: coloredCardTones.amber,
  rose: coloredCardTones.rose,
}

/** Ngày học kỳ là ngày lịch, đọc thẳng chuỗi để không lệch theo múi giờ. */
function formatSemesterRange({ startDate, endDate }: SemesterOption) {
  return [startDate, endDate].map((value) => value.slice(0, 10).split('-').reverse().join('/')).join(' – ')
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
        'relative isolate flex-row items-center gap-4 overflow-hidden rounded-[22px] px-4 py-4',
      )}
    >
      <span className={eoUi.softCardAccentWrap} aria-hidden="true">
        <span className={eoUi.softCardAccentGlow} />
        <span className={eoUi.softCardAccentLine} />
      </span>
      <span
        className={cn(
          'relative z-10 grid size-12 shrink-0 place-items-center rounded-2xl',
          METRIC_ICON_TONES[iconTone],
        )}
      >
        <Icon className="size-5" strokeWidth={2} aria-hidden="true" />
      </span>
      <div className="relative z-10 min-w-0 flex-1">
        <div className="flex items-center gap-1.5">
          <span className="truncate text-[11px] font-bold tracking-[0.06em] text-[#1E3A5F] uppercase">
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
        <div className="mt-0.5">
          <strong
            className={cn(
              'block text-[1.65rem] leading-none font-black tracking-[-0.04em] text-[#0F2854] tabular-nums',
              valueClassName,
            )}
          >
            {typeof value === 'number' ? <AnimatedNumber value={value} /> : value}
          </strong>
          <span className="mt-1 block truncate text-xs font-semibold text-[#1E3A5F]">{helper}</span>
        </div>
      </div>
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

function formatDashboardShiftSchedule(startTime: string, endTime: string) {
  const start = new Date(startTime)
  if (Number.isNaN(start.getTime())) {
    return { dateLabel: 'Chưa có lịch', timeLabel: '' }
  }

  const dateFormatter = new Intl.DateTimeFormat('vi-VN', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  })
  const timeFormatter = new Intl.DateTimeFormat('vi-VN', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  })
  const startDateLabel = dateFormatter.format(start)
  const startTimeLabel = timeFormatter.format(start)
  const end = new Date(endTime)
  if (Number.isNaN(end.getTime())) {
    return { dateLabel: startDateLabel, timeLabel: startTimeLabel }
  }

  const endDateLabel = dateFormatter.format(end)
  return {
    dateLabel:
      endDateLabel === startDateLabel ? startDateLabel : `${startDateLabel} – ${endDateLabel}`,
    timeLabel: `${startTimeLabel} – ${timeFormatter.format(end)}`,
  }
}

export function ExaminationOfficerDashboardPage() {
  const { user } = useAuth()
  const [sessions, setSessions] = useState<OfficialExamSession[]>([])
  const [shifts, setShifts] = useState<ExamShift[]>([])
  const [appeals, setAppeals] = useState<Appeal[]>([])
  const [dlqTasks, setDlqTasks] = useState<DeadLetterQueueTask[]>([])
  const [semesters, setSemesters] = useState<SemesterOption[]>([])
  const [semesterFilter, setSemesterFilter] = useState('ALL')
  const [isSemesterOptionsLoading, setIsSemesterOptionsLoading] = useState(true)
  const [semesterOptionsError, setSemesterOptionsError] = useState('')
  const [isLoading, setIsLoading] = useState(true)
  const [isRefreshing, setIsRefreshing] = useState(false)
  const [error, setError] = useState('')
  const [sourceLoadErrors, setSourceLoadErrors] = useState({
    shifts: false,
    appeals: false,
    dlq: false,
  })
  const [shiftTab, setShiftTab] = useState('all')
  const [appealTab, setAppealTab] = useState('all')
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
    const semesterId = semesterFilter === 'ALL' ? undefined : semesterFilter
    const [sessionResult, shiftResult, appealResult, dlqResult] = await Promise.allSettled([
      officialExamService.getSessions({ semesterId }),
      officialExamService.getShifts({ semesterId }),
      appealsService.list({ semesterId }),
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
    setSourceLoadErrors({
      shifts: shiftResult.status === 'rejected',
      appeals: appealResult.status === 'rejected',
      dlq: dlqResult.status === 'rejected',
    })
    if (failed) {
      setError('Một số dữ liệu tổng quan chưa tải được. Bạn có thể thử làm mới.')
    }
    setReferenceNowMs(Date.now())
    setIsLoading(false)
    setIsRefreshing(false)
  }, [semesterFilter])

  useEffect(() => {
    let isActive = true
    void classService.listSemesters().then(
      (items) => {
        if (!isActive) return
        const ordered = [...items].sort(
          (left, right) => Date.parse(right.startDate) - Date.parse(left.startDate),
        )
        setSemesters(ordered)
        const activeSemester = ordered.find((semester) => semester.isActive)
        setSemesterFilter(activeSemester?.id ?? 'ALL')
        setIsSemesterOptionsLoading(false)
      },
      () => {
        if (!isActive) return
        setSemesterOptionsError('Không tải được danh sách học kỳ. Dashboard đang hiển thị tất cả học kỳ.')
        setSemesterFilter('ALL')
        setIsSemesterOptionsLoading(false)
      },
    )
    return () => {
      isActive = false
    }
  }, [])

  useEffect(() => {
    if (isSemesterOptionsLoading) return
    const timer = window.setTimeout(() => {
      void loadDashboard()
    }, 0)
    return () => {
      window.clearTimeout(timer)
      loadEpochRef.current += 1
    }
  }, [isSemesterOptionsLoading, loadDashboard])

  const semesterOptions = useMemo<FilterDropMenuOption[]>(
    () => [
      { value: 'ALL', label: 'Tất cả học kỳ' },
      ...[...semesters]
        .sort((left, right) => Number(right.isActive) - Number(left.isActive))
        .map((semester) => ({
          value: semester.id,
          label: `${semester.name} (${semester.code})`,
          description: `${semester.isActive ? 'Đang mở · ' : ''}${formatSemesterRange(semester)}`,
        })),
    ],
    [semesters],
  )
  const selectedSemester = semesters.find((semester) => semester.id === semesterFilter)
  const semesterSummary = isSemesterOptionsLoading
    ? 'Đang tải học kỳ…'
    : selectedSemester
      ? `Đang xem học kỳ ${selectedSemester.name} · ${formatSemesterRange(selectedSemester)}`
      : 'Đang xem số liệu gộp của tất cả học kỳ'

  const sessionsById = useMemo(
    () => new Map(sessions.map((item) => [item.id, item])),
    [sessions],
  )

  const trackableShifts = useMemo(
    () =>
      shifts.filter((shift) => {
        const status = shift.status.trim().toLowerCase()
        return status !== 'cancelled' && !(status === 'completed' && shift.isGradesPublished)
      }),
    [shifts],
  )
  const todayShifts = useMemo(
    () => trackableShifts.filter((shift) => isToday(shift.startTime)),
    [trackableShifts],
  )

  const prioritizedShifts = useMemo(() => {
    const rank = (shift: ExamShift) => {
      const st = shift.status.trim().toLowerCase()
      if (st === 'in_progress') return 0
      if (st === 'completed') return 1
      if (isToday(shift.startTime) && st === 'scheduled') return 2
      if (st === 'scheduled') return 3
      return 4
    }
    return [...trackableShifts]
      .sort((a, b) => {
        const diff = rank(a) - rank(b)
        if (diff !== 0) return diff
        return (Date.parse(a.startTime) || 0) - (Date.parse(b.startTime) || 0)
      })
  }, [trackableShifts])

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
          if (Boolean(a.isOverdueSla) !== Boolean(b.isOverdueSla)) return a.isOverdueSla ? -1 : 1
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
  const appealsAwaitingOfficer = useMemo(
    () =>
      pendingAppeals.filter((appeal) => {
        const statusUpper = appeal.status.toUpperCase()
        return (
          statusUpper === 'SUBMITTED_TO_EXAM_OFFICE' ||
          statusUpper === 'REGRADED_BY_LECTURER' ||
          !appeal.assignedTo
        )
      }).sort((first, second) => Number(!!second.isOverdueSla) - Number(!!first.isOverdueSla)),
    [pendingAppeals],
  )
  const appealsForFollowUp = useMemo(
    () =>
      pendingAppeals.filter((appeal) => {
        const statusUpper = appeal.status.toUpperCase()
        return (
          Boolean(appeal.assignedTo) &&
          statusUpper !== 'SUBMITTED_TO_EXAM_OFFICE' &&
          statusUpper !== 'REGRADED_BY_LECTURER'
        )
      }),
    [pendingAppeals],
  )
  const overdueShifts = prioritizedShifts.filter((shift) => shift.isOverdueSla)
  const overdueAppeals = pendingAppeals.filter((appeal) => appeal.isOverdueSla)
  const overdueCount = overdueShifts.length + overdueAppeals.length
  const checkingActions = isLoading || isRefreshing
  const incompleteActions = sourceLoadErrors.shifts || sourceLoadErrors.appeals
  const totalUrgentActions = shiftsAwaitingPublish.length + appealsAwaitingOfficer.length
  const shiftList = shiftTab === 'overdue' ? overdueShifts : prioritizedShifts.slice(0, 8)
  const visibleShifts = showAllShifts ? shiftList : shiftList.slice(0, DEFAULT_VISIBLE_SHIFTS)
  const hiddenShiftCount = Math.max(0, shiftList.length - DEFAULT_VISIBLE_SHIFTS)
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
  const appealList = appealTab === 'overdue' ? overdueAppeals : appealsForFollowUp.slice(0, 6)
  const visibleBottomAppeals = showAllBottomAppeals ? appealList : appealList.slice(0, DEFAULT_VISIBLE_SHIFTS)
  const hiddenBottomAppealCount = Math.max(0, appealList.length - DEFAULT_VISIBLE_SHIFTS)
  const followUpOptions = (count: number) => [
    { value: 'all', label: 'Tất cả' },
    { value: 'overdue', label: 'Quá hạn', count, dotClass: 'bg-rose-600' },
  ]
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
      <PageBanner
        compact
        className="lg:max-xl:[&>div]:flex-col lg:max-xl:[&>div]:items-start lg:max-xl:[&>div>div]:justify-start"
        title={
          <>
            Xin chào, <span className="text-[#BDE8F5]">{user?.fullName ?? 'Cán bộ Khảo thí'}</span>
          </>
        }
        description={<span aria-live="polite">{semesterSummary}</span>}
        extras={
          <>
            {!isLoading && todayShifts.length > 0 ? (
              <BannerFact icon={CalendarDays} tone="green">
                {todayShifts.length} ca hôm nay
              </BannerFact>
            ) : null}
            {!isLoading && totalUrgentActions > 0 ? (
              <BannerFact icon={AlertTriangle} tone="amber">
                {totalUrgentActions} việc cần xử lý ngay
              </BannerFact>
            ) : null}
            <div className="flex w-full items-center gap-2 sm:w-auto">
              <CalendarDays className="size-5 shrink-0 text-white" aria-hidden="true" />
              <FilterDropMenu
                label="Chọn học kỳ"
                value={semesterFilter}
                options={semesterOptions}
                onChange={(semesterId) => {
                  setSemesterFilter(semesterId)
                  setShiftTab('all')
                  setAppealTab('all')
                  setShowAllShifts(false)
                  setShowAllBottomAppeals(false)
                }}
                disabled={isSemesterOptionsLoading || semesters.length === 0}
                className="min-w-0 flex-1 sm:w-80 sm:flex-none"
                matchTriggerWidth
                followTrigger
                wrapOptions
                buttonClassName={cn(eoUi.filterButton, 'h-9 min-h-9')}
              />
            </div>
          </>
        }
      />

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

      {semesterOptionsError ? (
        <p role="status" className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-2 text-sm text-amber-900">
          {semesterOptionsError}
        </p>
      ) : null}
      {!isSemesterOptionsLoading && !semesterOptionsError && !semesters.some((semester) => semester.isActive) ? (
        <p role="status" className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-2 text-sm text-amber-900">
          Hiện không có học kỳ đang mở. Hãy chọn học kỳ cần xem trong danh sách.
        </p>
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
          value={isLoading || sourceLoadErrors.shifts ? '—' : todayShifts.length}
          helper={
            isLoading
              ? 'Đang tải…'
              : sourceLoadErrors.shifts
                ? 'Chưa tải được'
                : `Tổng ${trackableShifts.length} ca thi`
          }
          icon={ScanSearch}
          iconTone={!isLoading && !sourceLoadErrors.shifts && todayShifts.length > 0 ? 'emerald' : 'brand'}
          signal={!isLoading && !sourceLoadErrors.shifts && todayShifts.length > 0 ? 'live' : undefined}
          valueClassName={
            !isLoading && !sourceLoadErrors.shifts && todayShifts.length > 0
              ? 'text-[#065F46]'
              : undefined
          }
        />
        <MetricCard
          to="/examination-officer/appeals"
          label="Phúc khảo đang xử lý"
          value={isLoading || sourceLoadErrors.appeals ? '—' : pendingAppeals.length}
          helper={
            isLoading
              ? 'Đang tải…'
              : sourceLoadErrors.appeals
                ? 'Chưa tải được'
                : `${appealsAwaitingOfficer.length} đơn cần bạn xử lý`
          }
          icon={ClipboardCheck}
          iconTone={!isLoading && !sourceLoadErrors.appeals && appealsAwaitingOfficer.length > 0 ? 'amber' : 'brand'}
          valueClassName={
            !isLoading && !sourceLoadErrors.appeals && appealsAwaitingOfficer.length > 0
              ? 'text-[#92400E]'
              : undefined
          }
        />
        <MetricCard
          to="/examination-officer/dlq"
          label="Bài chấm cần xử lý"
          value={isLoading || sourceLoadErrors.dlq ? '—' : dlqTasks.length}
          helper={
            isLoading
              ? 'Đang tải…'
              : sourceLoadErrors.dlq
                ? 'Chưa tải được'
                : 'Bài thi chờ chấm lại'
          }
          icon={AlertTriangle}
          iconTone={!isLoading && !sourceLoadErrors.dlq && dlqTasks.length > 0 ? 'rose' : 'brand'}
          signal={!isLoading && !sourceLoadErrors.dlq && dlqTasks.length > 0 ? 'alert' : undefined}
          valueClassName={
            !isLoading && !sourceLoadErrors.dlq && dlqTasks.length > 0
              ? 'text-[#9F1239]'
              : undefined
          }
        />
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
              {checkingActions ? (
                <span className={eoUi.pillNeutral}>Đang kiểm tra…</span>
              ) : incompleteActions ? (
                <span className={eoUi.pillWarning}>Chưa đủ dữ liệu</span>
              ) : totalUrgentActions > 0 ? (
                <span className={eoUi.pillBrand}>{totalUrgentActions} việc cần xử lý</span>
              ) : overdueCount === 0 ? (
                <span className={eoUi.pillSuccess}>Ổn định</span>
              ) : null}
              {!checkingActions && overdueCount > 0 && (
                <span className={eoUi.pillDanger}>{overdueCount} mục quá hạn (&gt; 48 giờ)</span>
              )}
            </div>
            <p className={eoUi.cardHint}>
              Ca thi chờ chốt/công bố điểm và đơn phúc khảo chờ Khảo thí thao tác.
            </p>
          </div>
        </div>
        {!checkingActions && overdueCount > 0 && (
          <div className="flex flex-wrap items-center gap-2 bg-amber-50 px-5 py-3.5 text-sm font-semibold text-amber-900">
            <AlertTriangle className="size-5" aria-hidden="true" />
            {overdueShifts.length > 0 && (
              <a href="#follow-up-shifts" className="underline underline-offset-4"
                onClick={() => { setShiftTab('overdue'); setShowAllShifts(true) }}>
                {overdueShifts.length} ca thi quá hạn
              </a>
            )}
            {overdueShifts.length > 0 && overdueAppeals.length > 0 && <span>và</span>}
            {overdueAppeals.length > 0 && (
              <a href="#follow-up-appeals" className="underline underline-offset-4"
                onClick={() => { setAppealTab('overdue'); setShowAllBottomAppeals(true) }}>
                {overdueAppeals.length} đơn phúc khảo quá hạn
              </a>
            )}
          </div>
        )}
        {checkingActions && totalUrgentActions === 0 ? (
          <UrgentListSkeleton label="Đang kiểm tra đầu việc cần xử lý…" />
        ) : totalUrgentActions === 0 && (sourceLoadErrors.shifts || sourceLoadErrors.appeals) ? (
          <div role="alert" className="flex items-center justify-between gap-3 bg-amber-50 px-5 py-3.5 text-sm font-semibold text-[#78350F]">
            <span>Chưa tải được danh sách ca thi hoặc phúc khảo, nên số liệu có thể chưa đầy đủ.</span>
            <button type="button" onClick={() => void loadDashboard()} disabled={isRefreshing} className={cn(eoUi.btnOutline, 'h-8 shrink-0 px-3 text-xs')}>
              Thử lại
            </button>
          </div>
        ) : totalUrgentActions === 0 && overdueCount > 0 ? null : totalUrgentActions === 0 ? (
          <div className="flex items-center gap-3 bg-[linear-gradient(135deg,#ECFDF5_0%,#E2F8EE_100%)] px-5 py-3.5 text-sm font-semibold text-[#065F46]">
            <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-emerald-600 text-white shadow-[0_4px_10px_-2px_rgba(5,150,105,0.45)]">
              <CheckCircle2 className="size-4.5" strokeWidth={2.1} aria-hidden="true" />
            </span>
            <p className="min-w-0">
              Không có công việc cần xử lý hoặc quá hạn{selectedSemester ? ' trong học kỳ này' : ''}.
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
                            <OverdueSlaBadge isOverdue={shift.isOverdueSla} pendingHours={shift.pendingHours} />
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
                      Phúc khảo cần bạn xử lý ({appealsAwaitingOfficer.length})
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
                    const statusUpper = appeal.status.toUpperCase()
                    const isReadyForApproval = statusUpper === 'REGRADED_BY_LECTURER'
                    const isUnassigned =
                      statusUpper === 'SUBMITTED_TO_EXAM_OFFICE' || !appeal.assignedTo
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
                              {isReadyForApproval
                                ? 'Chờ cập nhật điểm'
                                : isUnassigned
                                  ? 'Chờ phân công'
                                  : 'Cần xử lý'}
                            </span>
                            <OverdueSlaBadge isOverdue={appeal.isOverdueSla} pendingHours={appeal.pendingHours} />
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

      <section id="follow-up-shifts" tabIndex={-1} className={cn(eoUi.card, 'scroll-mt-24')}>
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
                <span
                  title="Số ca trong danh sách theo dõi"
                  className={prioritizedShifts.length > 0 ? eoUi.pillBrand : eoUi.pillNeutral}
                >
                  {isLoading
                    ? '…'
                    : sourceLoadErrors.shifts
                      ? 'Chưa tải được'
                      : `${visibleShifts.length} ca đang xem`}
                </span>
              </div>
              <p className={eoUi.cardHint}>
                Ưu tiên ca đang diễn ra, ca đã kết thúc chờ công bố điểm và ca sắp tới.
              </p>
            </div>
          </div>
          <Link to="/examination-officer/monitor" className={cn(eoUi.btnOutline, 'h-9 shrink-0 px-3 text-xs')}>
            Xem tất cả ca thi
          </Link>
        </div>
        {!isLoading && !sourceLoadErrors.shifts && (
          <StatusTabs label="Lọc ca thi cần theo dõi" className="mx-5 mt-3" value={shiftTab}
            options={followUpOptions(overdueShifts.length)}
            onChange={(tab) => { setShiftTab(tab); setShowAllShifts(tab === 'overdue') }} />
        )}
        {sourceLoadErrors.shifts ? (
          <div role="alert" className="flex items-center justify-between gap-3 border-b border-amber-300 bg-amber-50 px-5 py-2.5 text-sm font-semibold text-[#78350F]">
            <span>Không tải được danh sách ca thi mới nhất.</span>
            <button type="button" onClick={() => void loadDashboard()} disabled={isRefreshing} className={cn(eoUi.btnOutline, 'h-8 px-3 text-xs')}>
              Thử lại
            </button>
          </div>
        ) : null}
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
                    <td className="px-5 py-3.5 text-xs font-semibold text-[#1E3A5F] tabular-nums">
                      {(() => {
                        const schedule = formatDashboardShiftSchedule(shift.startTime, shift.endTime)
                        return (
                          <>
                            <span className="block whitespace-nowrap">{schedule.dateLabel}</span>
                            {schedule.timeLabel ? (
                              <span className="mt-0.5 block whitespace-nowrap">{schedule.timeLabel}</span>
                            ) : null}
                          </>
                        )
                      })()}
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
                      <OverdueSlaBadge isOverdue={shift.isOverdueSla} pendingHours={shift.pendingHours} className="ml-1.5" />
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
              Đang hiển thị {visibleShifts.length}/{shiftList.length} ca thi {shiftTab === 'overdue' ? 'quá hạn' : 'ưu tiên'}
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
        ) : !isLoading && !sourceLoadErrors.shifts && shiftList.length === 0 ? (
          <div className="p-5">
            <EmptyState
              compact
              icon={CalendarDays}
              title={shiftTab === 'overdue' ? 'Không có ca thi quá hạn' : 'Chưa có ca thi nào'}
              description={shiftTab === 'overdue' ? 'Chọn Tất cả để xem các ca thi ưu tiên.' : 'Vào mục Kỳ thi chính thức để tạo ca thi và mở phòng thi.'}
            />
          </div>
        ) : null}
      </section>

      <section className="grid gap-4 lg:grid-cols-2">
        <section id="follow-up-appeals" tabIndex={-1} className={cn(eoUi.card, 'flex scroll-mt-24 flex-col')}>
          <div className="border-b border-[#6E9AC8] bg-[linear-gradient(180deg,#C7E1F8_0%,#E2F0FC_100%)] px-5 py-3.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <span className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-[#1C4D8D] text-white shadow-xs">
                  <ClipboardCheck className="size-4" aria-hidden="true" />
                </span>
                <h2 className={eoUi.cardTitle}>Theo dõi phúc khảo</h2>
                <span className={eoUi.pillNeutral}>
                  {isLoading || sourceLoadErrors.appeals ? '—' : appealTab === 'overdue' ? overdueAppeals.length : appealsForFollowUp.length} {appealTab === 'overdue' ? 'đơn quá hạn' : 'đơn đã phân công'}
                </span>
              </div>
              <Link
                to="/examination-officer/appeals"
                className="shrink-0 text-xs font-bold text-[#1C4D8D] hover:underline"
              >
                Xem tất cả
              </Link>
            </div>
            <p className="mt-1 text-xs font-medium text-[#2B476B]">
              {appealTab === 'overdue' ? 'Các đơn phúc khảo đã quá hạn xử lý.' : 'Các đơn đã giao giảng viên, theo dõi tiến độ tại đây.'}
            </p>
          </div>
          {!isLoading && !sourceLoadErrors.appeals && (
            <StatusTabs label="Lọc đơn phúc khảo" className="mx-5 mt-3" value={appealTab}
              options={followUpOptions(overdueAppeals.length)}
              onChange={(tab) => { setAppealTab(tab); setShowAllBottomAppeals(tab === 'overdue') }} />
          )}
          <div className={cn(eoUi.cardGridWell, 'flex-1 space-y-2.5')}>
            {isLoading && appeals.length === 0 ? (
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
            ) : sourceLoadErrors.appeals ? (
              <div role="alert" className="flex items-center justify-between gap-3 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-xs font-semibold text-[#78350F]">
                <span>Không tải được danh sách phúc khảo.</span>
                <button type="button" onClick={() => void loadDashboard()} disabled={isRefreshing} className={cn(eoUi.btnOutline, 'h-8 shrink-0 px-3 text-xs')}>
                  Thử lại
                </button>
              </div>
            ) : (
              <>
                {visibleBottomAppeals.map((appeal) => {
                  const statusLabel =
                    appeal.status.toUpperCase() === 'ASSIGNED_TO_LECTURER'
                      ? 'Đã phân công'
                      : 'Đang xử lý'
                  const courseLabel = appeal.courseCode || appeal.courseName || appeal.sessionTitle
                  return (
                    <Link
                      key={appeal.id}
                      to={`/examination-officer/appeals/${appeal.id}`}
                      className={cn(
                        eoUi.subCardInteractive,
                        'group flex min-w-0 items-center justify-between gap-3 px-3.5 py-3',
                      )}
                    >
                      <span className="min-w-0 flex-1">
                        <span className="flex min-w-0 items-center justify-between gap-3">
                          <strong className="truncate text-sm font-bold text-[#0F2854] group-hover:text-[#1C4D8D]">
                            {appeal.studentCode || appeal.studentName || 'Thí sinh'}
                          </strong>
                          <span className={cn(eoUi.pillBrand, 'shrink-0')}>{statusLabel}</span>
                        </span>
                        <span className="mt-1 flex min-w-0 gap-2 text-xs font-medium text-[#2B476B]">
                          {courseLabel ? <span className="truncate">{courseLabel}</span> : null}
                          {appeal.studentCode && appeal.studentName ? (
                            <span className="truncate">{appeal.studentName}</span>
                          ) : null}
                        </span>
                        <OverdueSlaBadge isOverdue={appeal.isOverdueSla} pendingHours={appeal.pendingHours} className="mt-1.5" />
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
                {!isLoading && appealList.length === 0 ? (
                  <div className="flex items-center gap-3 rounded-xl border border-[#AFC7DE] bg-white px-4 py-3 text-xs font-semibold text-[#1E3A5F]">
                    <CheckCircle2 className="size-4.5 shrink-0 text-[#1C4D8D]" aria-hidden="true" />
                    <span>{appealTab === 'overdue' ? 'Không có đơn phúc khảo quá hạn.' : 'Không có đơn đã phân công đang chờ giảng viên xử lý.'}</span>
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
              sourceLoadErrors.dlq
                ? 'border-[#6E9AC8] bg-[linear-gradient(180deg,#C7E1F8_0%,#E2F0FC_100%)]'
                : dlqTasks.length > 0
                  ? 'border-[#CC3B5B] bg-[linear-gradient(180deg,#FCD9E1_0%,#FFF1F4_100%)]'
                  : 'border-[#158A67] bg-[linear-gradient(180deg,#D5F5E7_0%,#ECFDF5_100%)]',
            )}
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <span
                  className={cn(
                    'flex size-7 shrink-0 items-center justify-center rounded-lg text-white shadow-xs',
                    sourceLoadErrors.dlq ? 'bg-[#1C4D8D]' : dlqTasks.length > 0 ? 'bg-[#BE123C]' : 'bg-emerald-600',
                  )}
                >
                  {sourceLoadErrors.dlq ? (
                    <AlertTriangle className="size-4" aria-hidden="true" />
                  ) : dlqTasks.length > 0 ? (
                    <AlertTriangle className="size-4" aria-hidden="true" />
                  ) : (
                    <CheckCircle2 className="size-4" aria-hidden="true" />
                  )}
                </span>
                <h2 className={eoUi.cardTitle}>Bài chấm cần xử lý</h2>
                <span
                  className={
                    isLoading || sourceLoadErrors.dlq
                      ? eoUi.pillNeutral
                      : dlqTasks.length > 0
                        ? eoUi.pillDanger
                        : eoUi.pillSuccess
                  }
                >
                  {isLoading || sourceLoadErrors.dlq ? '—' : dlqTasks.length} bài
                </span>
              </div>
              <Link
                to="/examination-officer/dlq"
                className="shrink-0 text-xs font-bold text-[#1C4D8D] hover:underline"
              >
                Xem tất cả
              </Link>
            </div>
            <p className="mt-1 text-xs font-medium text-[#2B476B]">
              Bài thi gặp lỗi khi chấm tự động cần Khảo thí kiểm tra.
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
            ) : sourceLoadErrors.dlq ? (
              <div role="alert" className="flex items-center justify-between gap-3 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-xs font-semibold text-[#78350F]">
                <span>Không tải được danh sách bài chấm.</span>
                <button type="button" onClick={() => void loadDashboard()} disabled={isRefreshing} className={cn(eoUi.btnOutline, 'h-8 shrink-0 px-3 text-xs')}>
                  Thử lại
                </button>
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
                    <span>Không có bài chấm cần xử lý.</span>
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
