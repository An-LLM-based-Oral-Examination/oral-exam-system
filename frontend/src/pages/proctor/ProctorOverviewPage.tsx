import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  ArrowRight,
  CalendarDays,
  Clock3,
  DoorOpen,
  LayoutDashboard,
  RefreshCw,
  ScanSearch,
  Ticket,
} from 'lucide-react'
import { EmptyState } from '@/components/common/EmptyState'
import { ErrorState } from '@/components/common/ErrorState'
import { LoadingState } from '@/components/common/LoadingState'
import { useAuth } from '@/hooks/useAuth'
import { cn } from '@/lib/utils'
import { officialExamService } from '@/services/officialExam.service'
import { ds } from '@/design/system'
import { ROUTE_PATHS } from '@/routes/routePaths'
import type { ExamShift } from '@/types/officialExam.types'
import { userMessage } from '@/lib/userMessage'

function normalizedStatus(status?: string | null) {
  return (status ?? '').trim().toUpperCase()
}

function isActiveShift(shift: ExamShift) {
  return ['ACTIVE', 'IN_PROGRESS'].includes(normalizedStatus(shift.status))
}

function isScheduledShift(shift: ExamShift) {
  return normalizedStatus(shift.status) === 'SCHEDULED'
}

function isCompletedShift(shift: ExamShift) {
  return ['COMPLETED', 'CLOSED', 'PUBLISHED'].includes(normalizedStatus(shift.status))
}

function shiftStatusLabel(shift: ExamShift) {
  if (isActiveShift(shift)) return 'Đang diễn ra'
  if (isScheduledShift(shift)) return 'Sắp tới'
  if (isCompletedShift(shift)) return 'Đã kết thúc'
  if (normalizedStatus(shift.status) === 'CANCELLED') return 'Đã hủy'
  return 'Chưa xác định'
}

function shiftStatusClass(shift: ExamShift) {
  if (isActiveShift(shift)) return 'border-amber-200 bg-amber-50 text-amber-900'
  if (isScheduledShift(shift)) return ds.infoChip
  if (isCompletedShift(shift)) return ds.successChip
  if (normalizedStatus(shift.status) === 'CANCELLED') return ds.dangerChip
  return ds.mutedChip
}

function formatShiftDate(isoDate: string) {
  return new Date(isoDate).toLocaleDateString('vi-VN', {
    weekday: 'short',
    day: '2-digit',
    month: '2-digit',
  })
}

function formatShiftTime(startTime: string, endTime: string) {
  const formatTime = (value: string) =>
    new Date(value).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })
  return `${formatTime(startTime)} – ${formatTime(endTime)}`
}

export function ProctorOverviewPage() {
  const { user } = useAuth()
  const userId = user?.id
  const [shifts, setShifts] = useState<ExamShift[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [refreshVersion, setRefreshVersion] = useState(0)

  const loadShifts = useCallback(async (signal: AbortSignal) => {
    if (!userId) {
      setShifts([])
      setError('')
      setLoading(false)
      return
    }

    setLoading(true)
    setError('')
    try {
      const assignedShifts = await officialExamService.getShifts(
        { proctorUserId: userId },
        signal,
      )
      if (!signal.aborted) setShifts(Array.isArray(assignedShifts) ? assignedShifts : [])
    } catch (loadError) {
      if (!signal.aborted) {
        setError(userMessage(loadError, 'Không thể tải danh sách ca coi thi. Vui lòng thử lại.'))
      }
    } finally {
      if (!signal.aborted) setLoading(false)
    }
  }, [userId])

  useEffect(() => {
    const controller = new AbortController()
    const timer = window.setTimeout(() => void loadShifts(controller.signal), 0)
    return () => {
      window.clearTimeout(timer)
      controller.abort()
    }
  }, [loadShifts, refreshVersion])

  const counts = useMemo(
    () => ({
      total: shifts.length,
      active: shifts.filter(isActiveShift).length,
      scheduled: shifts.filter(isScheduledShift).length,
      completed: shifts.filter(isCompletedShift).length,
    }),
    [shifts],
  )

  const priorityShifts = useMemo(
    () =>
      shifts
        .filter((shift) => isActiveShift(shift) || isScheduledShift(shift))
        .sort((left, right) => {
          if (isActiveShift(left) && !isActiveShift(right)) return -1
          if (!isActiveShift(left) && isActiveShift(right)) return 1
          return Date.parse(left.startTime) - Date.parse(right.startTime)
        }),
    [shifts],
  )

  const statCards = [
    { label: 'Tổng số ca', value: counts.total, icon: CalendarDays },
    { label: 'Đang diễn ra', value: counts.active, icon: ScanSearch },
    { label: 'Sắp tới', value: counts.scheduled, icon: Clock3 },
    { label: 'Đã kết thúc', value: counts.completed, icon: Ticket },
  ]

  return (
    <div lang="vi" className={cn(ds.page, 'space-y-4')}>
      <section className={ds.section} aria-labelledby="proctor-overview-title">
        <div className={cn(ds.sectionHeader, 'flex flex-wrap items-center justify-between gap-3')}>
          <div className={ds.sectionHeading}>
            <div className={ds.sectionTitleRow}>
              <span className={ds.sectionIconWrap}>
                <LayoutDashboard className={ds.sectionIcon} aria-hidden="true" />
              </span>
              <h1 id="proctor-overview-title" className={ds.sectionTitle}>Tổng quan</h1>
            </div>
            <p className={ds.sectionHint}>Tình hình các ca coi thi được phân công cho bạn</p>
          </div>
          <button
            type="button"
            onClick={() => setRefreshVersion((version) => version + 1)}
            disabled={loading}
            className={cn(ds.outlineButton, 'min-h-10')}
          >
            <RefreshCw className={cn('size-3.5', loading && 'animate-spin motion-reduce:animate-none')} aria-hidden="true" />
            Làm mới
          </button>
        </div>

        <div className="grid grid-cols-2 gap-3 bg-white p-3 sm:grid-cols-4 sm:p-4">
          {statCards.map(({ label, value, icon: Icon }) => (
            <div key={label} className="rounded-xl border border-[#CBD8E6] bg-[#F8FBFD] p-3 sm:p-4">
              <div className="flex items-center gap-2 text-xs font-semibold text-[#496482] sm:text-sm">
                <Icon className="size-4 shrink-0 text-[#1C4D8D]" aria-hidden="true" />
                {label}
              </div>
              <p className="mt-2 text-2xl font-bold leading-none text-[#0F2854] tabular-nums">{value}</p>
            </div>
          ))}
        </div>
      </section>

      <section className={ds.section} aria-labelledby="proctor-priority-shifts-title">
        <div className={cn(ds.sectionHeader, 'flex flex-wrap items-center justify-between gap-3')}>
          <div>
            <h2 id="proctor-priority-shifts-title" className={ds.sectionTitle}>Ca cần chú ý</h2>
            <p className={ds.sectionHint}>Ca đang diễn ra và các ca sắp tới của bạn</p>
          </div>
          <Link to={ROUTE_PATHS.proctor.shifts} className={cn(ds.outlineButton, 'min-h-10 no-underline')}>
            Tất cả ca <ArrowRight className="size-3.5" aria-hidden="true" />
          </Link>
        </div>
        <div className={cn(ds.sectionBody, 'p-3 sm:p-4')}>
          {loading ? (
            <LoadingState label="Đang tải ca coi thi…" />
          ) : error ? (
            <ErrorState title="Không tải được tổng quan ca thi" description={error} onRetry={() => setRefreshVersion((version) => version + 1)} />
          ) : priorityShifts.length === 0 ? (
            <EmptyState
              icon={CalendarDays}
              title="Hiện không có ca cần chú ý"
              description="Các ca sắp tới hoặc đang diễn ra sẽ xuất hiện tại đây. Bạn vẫn có thể xem toàn bộ phân công của mình."
              action={
                <Link to={ROUTE_PATHS.proctor.shifts} className={cn(ds.primaryButton, 'no-underline')}>
                  Xem lịch phân công <ArrowRight className="size-4" aria-hidden="true" />
                </Link>
              }
              compact
            />
          ) : (
            <ul className="grid grid-cols-1 gap-3 md:grid-cols-2">
              {priorityShifts.map((shift) => (
                <li key={shift.id} className="rounded-xl border border-[#CBD8E6] bg-white p-3 sm:p-4">
                  <div className="flex min-w-0 flex-wrap items-start justify-between gap-2">
                    <h3 className="min-w-0 flex-1 text-base font-bold leading-snug text-[#0F2854]">{shift.shiftName}</h3>
                    <span className={cn('inline-flex shrink-0 items-center rounded-full border px-2.5 py-1 text-xs font-bold', shiftStatusClass(shift))}>
                      {shiftStatusLabel(shift)}
                    </span>
                  </div>
                  <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1.5 text-xs font-semibold text-[#1E3A5F] sm:text-sm">
                    <span className="inline-flex items-center gap-1.5"><DoorOpen className="size-3.5 text-[#1C4D8D]" aria-hidden="true" />{shift.roomLab}</span>
                    <span className="inline-flex items-center gap-1.5 tabular-nums"><Clock3 className="size-3.5 text-[#1C4D8D]" aria-hidden="true" />{formatShiftDate(shift.startTime)} · {formatShiftTime(shift.startTime, shift.endTime)}</span>
                  </div>
                  <Link
                    to={`${ROUTE_PATHS.proctor.attendance}?shiftId=${encodeURIComponent(shift.id)}`}
                    className={cn(isActiveShift(shift) ? ds.primaryButton : ds.outlineButton, 'mt-3 min-h-10 w-full no-underline')}
                  >
                    {isActiveShift(shift) ? 'Vào phòng thi' : 'Vào điểm danh'}
                    <ArrowRight className="size-3.5" aria-hidden="true" />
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
