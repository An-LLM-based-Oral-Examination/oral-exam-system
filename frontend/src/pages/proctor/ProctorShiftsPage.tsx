import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { ArrowRight, CalendarDays, Clock3, DoorOpen, RefreshCw, Ticket } from 'lucide-react'
import { useAuth } from '@/hooks/useAuth'
import { canonicalRole } from '@/routes/routeAccess'
import { officialExamService } from '@/services/officialExam.service'
import type { ExamShift } from '@/types/officialExam.types'
import { cn } from '@/lib/utils'
import { EmptyState } from '@/components/common/EmptyState'
import { LoadingState } from '@/components/common/LoadingState'
import { StatusTabs } from '@/components/common/StatusTabs'
import { ds } from '@/design/system'
import { userMessage } from '@/lib/userMessage'
import { ROUTE_PATHS } from '@/routes/routePaths'

type StatusFilter = 'all' | 'active' | 'scheduled' | 'done' | 'cancelled'

function normalizeStatus(status?: string | null) {
  return (status ?? '').trim().toUpperCase()
}

function formatShiftStatusLabel(status?: string | null) {
  const normalized = normalizeStatus(status)
  if (normalized === 'SCHEDULED') return 'Sắp tới'
  if (normalized === 'IN_PROGRESS' || normalized === 'ACTIVE') return 'Đang diễn ra'
  if (normalized === 'COMPLETED' || normalized === 'CLOSED') return 'Đã kết thúc'
  if (normalized === 'CANCELLED') return 'Đã hủy'
  if (normalized === 'PUBLISHED') return 'Đã công bố điểm'
  return 'Chưa xác định'
}

function isActiveStatus(status?: string | null) {
  const normalized = normalizeStatus(status)
  return normalized === 'IN_PROGRESS' || normalized === 'ACTIVE'
}

function isScheduledStatus(status?: string | null) {
  return normalizeStatus(status) === 'SCHEDULED'
}

function isDoneStatus(status?: string | null) {
  const normalized = normalizeStatus(status)
  return normalized === 'COMPLETED' || normalized === 'CLOSED' || normalized === 'PUBLISHED'
}

function isCancelledStatus(status?: string | null) {
  return normalizeStatus(status) === 'CANCELLED'
}

function isHistoryStatus(status?: string | null) {
  return isDoneStatus(status) || isCancelledStatus(status)
}

function shiftPriorityRank(shift: ExamShift): number {
  if (isActiveStatus(shift.status)) return 0
  if (isScheduledStatus(shift.status)) return 1
  if (isDoneStatus(shift.status)) return 2
  if (isCancelledStatus(shift.status)) return 3
  return 4
}

function sortShifts(shifts: ExamShift[]): ExamShift[] {
  const now = Date.now()
  return [...shifts].sort((a, b) => {
    const ra = shiftPriorityRank(a)
    const rb = shiftPriorityRank(b)
    if (ra !== rb) return ra - rb
    const sa = Date.parse(a.startTime)
    const sb = Date.parse(b.startTime)
    if (ra === 1) return Math.abs(sa - now) - Math.abs(sb - now)
    if (ra === 0) return sa - sb
    return sb - sa
  })
}

function formatDateLabel(iso: string) {
  return new Date(iso).toLocaleDateString('vi-VN', {
    weekday: 'short',
    day: '2-digit',
    month: '2-digit',
  })
}

function formatTimeRange(start: string, end: string) {
  const fmt = (iso: string) =>
    new Date(iso).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })
  return `${fmt(start)} – ${fmt(end)}`
}

function statusChip(status?: string | null) {
  if (isActiveStatus(status)) {
    return (
      <span className="inline-flex items-center gap-1 rounded-full border border-[#ead9ae] bg-[#fff9ec] px-2.5 py-1 text-xs font-bold text-[#8a5d17]">
        <span className="size-1.5 rounded-full bg-[#d4a017]" aria-hidden="true" />
        {formatShiftStatusLabel(status)}
      </span>
    )
  }
  if (isScheduledStatus(status)) {
    return (
      <span className={ds.infoChip}>
        <Clock3 className="size-3" aria-hidden="true" />
        {formatShiftStatusLabel(status)}
      </span>
    )
  }
  if (isDoneStatus(status)) {
    return <span className={ds.successChip}>{formatShiftStatusLabel(status)}</span>
  }
  if (normalizeStatus(status) === 'CANCELLED') {
    return <span className={ds.dangerChip}>{formatShiftStatusLabel(status)}</span>
  }
  return <span className={ds.mutedChip}>{formatShiftStatusLabel(status)}</span>
}

function preloadRoom() {
  void import('./ProctorAttendancePage').catch(() => undefined)
}

function ctaLabel(status?: string | null) {
  if (isActiveStatus(status)) return 'Vào phòng thi'
  if (isScheduledStatus(status)) return 'Vào điểm danh'
  return 'Xem lại'
}

export function ProctorShiftsPage() {
  const { user } = useAuth()
  const location = useLocation()
  const isHistoryPage = location.pathname === ROUTE_PATHS.proctor.history
  const userId = user?.id
  const userRole = user?.role
  const [shifts, setShifts] = useState<ExamShift[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all')
  const epochRef = useRef(0)

  const load = useCallback(async () => {
    if (!userId) return
    const epoch = ++epochRef.current
    setLoading(true)
    setError('')
    try {
      const normalizedRole = canonicalRole(userRole)
      const query =
        normalizedRole === 'Proctor' || normalizedRole === 'Instructor'
          ? { proctorUserId: userId }
          : undefined
      const list = await officialExamService.getShifts(query)
      if (epoch !== epochRef.current) return
      setShifts(sortShifts(Array.isArray(list) ? list : []))
    } catch (err) {
      if (epoch !== epochRef.current) return
      setError(userMessage(err, 'Không thể tải danh sách ca thi. Vui lòng thử lại.'))
    } finally {
      if (epoch === epochRef.current) setLoading(false)
    }
  }, [userId, userRole])

  useEffect(() => {
    const timer = window.setTimeout(() => void load(), 0)
    return () => {
      window.clearTimeout(timer)
      epochRef.current += 1
    }
  }, [load])

  const pageShifts = useMemo(
    () => shifts.filter((shift) => isHistoryStatus(shift.status) === isHistoryPage),
    [shifts, isHistoryPage],
  )

  const counts = useMemo(
    () => ({
      all: pageShifts.length,
      active: pageShifts.filter((shift) => isActiveStatus(shift.status)).length,
      scheduled: pageShifts.filter((shift) => isScheduledStatus(shift.status)).length,
      done: pageShifts.filter((shift) => isDoneStatus(shift.status)).length,
      cancelled: pageShifts.filter((shift) => isCancelledStatus(shift.status)).length,
    }),
    [pageShifts],
  )

  const statusOptions: {
    value: StatusFilter
    label: string
    count: number
    dotClass: string
    countIdleClass?: string
  }[] = [
    { value: 'all', label: 'Tất cả', count: counts.all, dotClass: 'bg-[#9EB7D2]' },
    ...(isHistoryPage
      ? [
          {
            value: 'done' as const,
            label: 'Đã kết thúc',
            count: counts.done,
            dotClass: 'bg-[#1a9a72]',
            countIdleClass: 'bg-[#e8f7f1] text-[#197158]',
          },
          {
            value: 'cancelled' as const,
            label: 'Đã hủy',
            count: counts.cancelled,
            dotClass: 'bg-[#c2415b]',
            countIdleClass: 'bg-[#ffe9ed] text-[#a43c47]',
          },
        ]
      : [
          {
            value: 'active' as const,
            label: 'Đang diễn ra',
            count: counts.active,
            dotClass: 'bg-[#d4a017]',
            countIdleClass: 'bg-[#fff4df] text-[#8d6118]',
          },
          {
            value: 'scheduled' as const,
            label: 'Sắp tới',
            count: counts.scheduled,
            dotClass: 'bg-[#4988C4]',
            countIdleClass: 'bg-[#e8eef6] text-[#1C4D8D]',
          },
        ]),
  ]

  const filtered = useMemo(() => {
    if (statusFilter === 'active') return pageShifts.filter((shift) => isActiveStatus(shift.status))
    if (statusFilter === 'scheduled') return pageShifts.filter((shift) => isScheduledStatus(shift.status))
    if (statusFilter === 'done') return pageShifts.filter((shift) => isDoneStatus(shift.status))
    if (statusFilter === 'cancelled') return pageShifts.filter((shift) => isCancelledStatus(shift.status))
    return pageShifts
  }, [pageShifts, statusFilter])

  return (
    <div lang="vi" className={ds.page}>
      <section className={ds.section} aria-labelledby="proctor-shifts-title">
        <div
          className={cn(
            ds.sectionHeader,
            'flex flex-wrap items-center justify-between gap-3 px-4 sm:px-5',
          )}
        >
          <div className={ds.sectionHeading}>
            <div className={ds.sectionTitleRow}>
              <span className={ds.sectionIconWrap}>
                <CalendarDays className={ds.sectionIcon} aria-hidden="true" />
              </span>
              <h1 id="proctor-shifts-title" className={ds.sectionTitle}>
                {isHistoryPage
                  ? 'Lịch sử coi thi'
                  : 'Lịch phân công'}
              </h1>
            </div>
            <p className={ds.sectionHint}>
              {isHistoryPage
                ? 'Các ca đã kết thúc hoặc bị hủy trong lịch phân công của bạn'
                : 'Các ca đang diễn ra và sắp tới bạn được phân công coi thi'}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void load()}
              className={cn(ds.outlineButton, 'min-h-10')}
              disabled={loading}
            >
              <RefreshCw
                className={cn('size-3.5', loading && 'animate-spin motion-reduce:animate-none')}
                aria-hidden="true"
              />
              Làm mới
            </button>
          </div>
        </div>

        <div className="bg-white px-3 pt-3 sm:px-5">
          <StatusTabs
            label="Lọc theo trạng thái ca"
            value={statusFilter}
            onChange={setStatusFilter}
            options={statusOptions}
          />
        </div>

        <div className={cn(ds.sectionBody, 'p-3 sm:p-5 sm:pt-3')}>
          {error ? (
            <div
              role="alert"
              className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#f0c5c9] bg-[#fff5f6] px-4 py-3 text-sm font-semibold text-[#a43c47]"
            >
              <span>{error}</span>
              <button
                type="button"
                onClick={() => void load()}
                disabled={loading}
                className="inline-flex min-h-8 items-center gap-1.5 rounded-lg border border-[#c2415b] bg-white px-3 text-xs font-bold text-[#a43c47] transition hover:bg-[#ffe9ed] disabled:opacity-50"
              >
                <RefreshCw
                  className={cn('size-3.5', loading && 'animate-spin motion-reduce:animate-none')}
                  aria-hidden="true"
                />
                Thử lại
              </button>
            </div>
          ) : null}

          {loading ? (
            <LoadingState label="Đang tải ca coi thi…" />
          ) : error && shifts.length === 0 ? null : filtered.length === 0 ? (
            <EmptyState
              icon={CalendarDays}
              title={
                statusFilter === 'all'
                  ? isHistoryPage ? 'Chưa có ca trong lịch sử coi thi' : 'Chưa có ca coi thi hiện tại'
                  : 'Không có ca trong bộ lọc này'
              }
              description={
                statusFilter === 'all'
                  ? isHistoryPage
                    ? 'Các ca đã kết thúc hoặc bị hủy sẽ xuất hiện tại đây.'
                    : 'Ca đang diễn ra hoặc sắp tới sẽ xuất hiện tại đây. Xem Lịch sử coi thi để tìm ca đã kết thúc.'
                  : 'Thử chọn trạng thái khác hoặc làm mới danh sách.'
              }
              action={
                statusFilter === 'all' && !isHistoryPage ? (
                  <Link to={ROUTE_PATHS.proctor.history} className={cn(ds.outlineButton, 'min-h-10 no-underline')}>
                    Xem lịch sử coi thi
                    <ArrowRight className="size-3.5" aria-hidden="true" />
                  </Link>
                ) : null
              }
            />
          ) : (
            <ul className="grid grid-cols-1 gap-3 md:grid-cols-2">
              {filtered.map((shift) => (
                <li
                  key={shift.id}
                  className={cn(
                    'flex min-w-0 flex-col rounded-2xl border border-[#CBD8E6] bg-white p-4 shadow-sm transition duration-200 hover:-translate-y-0.5 hover:border-[#9EB7D2] hover:shadow-md motion-reduce:transform-none',
                    isActiveStatus(shift.status) && 'border-[#4988C4] bg-[#F4FAFE] shadow-[0_4px_14px_rgba(28,77,141,0.12)]',
                  )}
                >
                  <div className="flex min-w-0 flex-wrap items-start justify-between gap-2">
                    <h3 className="min-w-0 flex-1 text-base leading-snug font-bold break-words text-[#0F2854] sm:text-lg">
                      {shift.shiftName}
                    </h3>
                    <div className="shrink-0">{statusChip(shift.status)}</div>
                  </div>
                  <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-2 text-xs font-semibold text-[#1E3A5F] sm:text-sm">
                    <span className="inline-flex min-w-0 items-center gap-1.5">
                      <DoorOpen className="size-3.5 shrink-0 text-[#1C4D8D]" aria-hidden="true" />
                      <span className="break-words">{shift.roomLab}</span>
                    </span>
                    <span className="inline-flex items-center gap-1.5 tabular-nums">
                      <Clock3 className="size-3.5 shrink-0 text-[#1C4D8D]" aria-hidden="true" />
                      {formatDateLabel(shift.startTime)} ·{' '}
                      {formatTimeRange(shift.startTime, shift.endTime)}
                    </span>
                    {shift.assignedTicketsCount != null ? (
                      <span className="inline-flex items-center gap-1.5 tabular-nums">
                        <Ticket className="size-3.5 shrink-0 text-[#1C4D8D]" aria-hidden="true" />
                        {shift.assignedTicketsCount} vé
                      </span>
                    ) : null}
                  </div>
                  <Link
                    onPointerEnter={preloadRoom}
                    onFocus={preloadRoom}
                    onPointerDown={preloadRoom}
                    to={`/proctor/attendance?shiftId=${encodeURIComponent(shift.id)}`}
                    aria-label={`${ctaLabel(shift.status)}: ${shift.shiftName}`}
                    className={cn(
                      isActiveStatus(shift.status) ? ds.primaryButton : ds.outlineButton,
                      'group mt-4 min-h-11 w-full px-3 text-sm whitespace-nowrap no-underline',
                    )}
                  >
                    {ctaLabel(shift.status)}
                    <ArrowRight className="size-3.5 shrink-0 motion-safe:transition-transform motion-safe:group-hover:translate-x-0.5" aria-hidden="true" />
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>
    </div>
  )
}
