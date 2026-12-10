import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  ArrowRight,
  CalendarDays,
  CheckCircle2,
  Clock3,
  DoorOpen,
  RefreshCw,
  Search,
  Ticket,
  UserRound,
  X,
} from 'lucide-react'
import { useAuth } from '@/hooks/useAuth'
import { officialExamService } from '@/services/officialExam.service'
import type { ExamShift } from '@/types/officialExam.types'
import { cn } from '@/lib/utils'
import { EmptyState } from '@/components/common/EmptyState'
import { LoadingState } from '@/components/common/LoadingState'
import { StatusTabs } from '@/components/common/StatusTabs'
import { eoUi } from '@/components/examination-officer/eoUi'
import {
  formatShiftDateLabel,
  formatShiftListStatusLabel,
  formatShiftTimeRange,
  isShiftActiveStatus,
  isShiftDoneStatus,
  isShiftScheduledStatus,
  sortProctorShiftsByPriority,
} from '@/components/proctor/proctorUi'
import { canonicalRole } from '@/routes/routeAccess'
import { userMessage } from '@/lib/userMessage'

type StatusFilter = 'all' | 'active' | 'scheduled' | 'done'

function statusChip(status?: string | null) {
  if (isShiftActiveStatus(status)) {
    return (
      <span className={eoUi.pillSuccess}>
        <span className="size-1.5 rounded-full bg-[#10B981]" aria-hidden="true" />
        {formatShiftListStatusLabel(status)}
      </span>
    )
  }
  if (isShiftScheduledStatus(status)) {
    return (
      <span className={eoUi.pillBrand}>
        <Clock3 className="size-3 shrink-0" aria-hidden="true" />
        {formatShiftListStatusLabel(status)}
      </span>
    )
  }
  if (isShiftDoneStatus(status)) {
    return (
      <span className={eoUi.pillTeal}>
        <CheckCircle2 className="size-3 shrink-0" aria-hidden="true" />
        {formatShiftListStatusLabel(status)}
      </span>
    )
  }
  return <span className={eoUi.pillNeutral}>{formatShiftListStatusLabel(status)}</span>
}

function ctaLabel(status?: string | null) {
  if (isShiftActiveStatus(status)) return 'Vào phòng thi'
  if (isShiftScheduledStatus(status)) return 'Vào điểm danh'
  return 'Xem lại'
}

export function ProctorShiftsPage() {
  const { user } = useAuth()
  const userId = user?.id
  const normalizedRole = user ? canonicalRole(user.role) : null
  const [shifts, setShifts] = useState<ExamShift[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all')
  const [searchQuery, setSearchQuery] = useState('')
  const epochRef = useRef(0)

  const load = useCallback(async () => {
    if (!userId) {
      setLoading(false)
      return
    }
    const epoch = ++epochRef.current
    setLoading(true)
    setError('')
    try {
      const query = normalizedRole === 'Proctor' ? { proctorUserId: userId } : undefined
      const list = await officialExamService.getShifts(query)
      if (epoch !== epochRef.current) return
      setShifts(sortProctorShiftsByPriority(Array.isArray(list) ? list : []))
    } catch (err) {
      if (epoch !== epochRef.current) return
      setError(userMessage(err, 'Không thể tải danh sách ca thi. Vui lòng thử lại.'))
    } finally {
      if (epoch === epochRef.current) setLoading(false)
    }
  }, [normalizedRole, userId])

  useEffect(() => {
    const timer = window.setTimeout(() => void load(), 0)
    return () => {
      window.clearTimeout(timer)
      epochRef.current += 1
    }
  }, [load])

  const counts = useMemo(
    () => ({
      all: shifts.length,
      active: shifts.filter((s) => isShiftActiveStatus(s.status)).length,
      scheduled: shifts.filter((s) => isShiftScheduledStatus(s.status)).length,
      done: shifts.filter((s) => isShiftDoneStatus(s.status)).length,
    }),
    [shifts],
  )

  const normalizedQuery = searchQuery.trim().toLowerCase()

  const filtered = useMemo(() => {
    return shifts.filter((shift) => {
      if (statusFilter === 'active' && !isShiftActiveStatus(shift.status)) return false
      if (statusFilter === 'scheduled' && !isShiftScheduledStatus(shift.status)) return false
      if (statusFilter === 'done' && !isShiftDoneStatus(shift.status)) return false
      if (!normalizedQuery) return true
      const haystack = `${shift.shiftName} ${shift.roomLab}`.toLowerCase()
      return haystack.includes(normalizedQuery)
    })
  }, [normalizedQuery, shifts, statusFilter])

  const hasActiveFilter = statusFilter !== 'all' || normalizedQuery.length > 0

  return (
    <div lang="vi" className="space-y-4 pb-6">
      <section
        className="flex flex-col gap-3 rounded-2xl border border-[#C2D3E6] bg-white px-4 py-3.5 shadow-[0_1px_3px_rgba(15,40,84,0.05)] sm:flex-row sm:items-center sm:justify-between sm:px-5"
        aria-labelledby="proctor-shifts-title"
      >
        <div className="flex min-w-0 items-center gap-3">
          <span className="flex size-10 shrink-0 items-center justify-center rounded-xl border border-[#C6DAEE] bg-[#EDF5FD] text-[#1C4D8D]">
            <CalendarDays className="size-5" strokeWidth={1.75} aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <h1
              id="proctor-shifts-title"
              className="text-base leading-snug font-semibold tracking-[-0.015em] text-[#0F2854] sm:text-lg"
            >
              Ca coi thi của tôi
            </h1>
            <p className="mt-0.5 text-xs text-[#486588]">
              Chọn một ca để mở sơ đồ ghế, điểm danh và theo dõi phòng thi
            </p>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <Link
            to="/profile"
            className="inline-flex h-10 items-center justify-center gap-1.5 rounded-xl border border-[#B8CDE3] bg-white px-3.5 text-xs font-semibold text-[#154580] no-underline transition-colors duration-150 hover:border-[#1C4D8D] hover:bg-[#F3F8FE] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1C4D8D]"
          >
            <UserRound className="size-3.5 shrink-0" strokeWidth={1.8} aria-hidden="true" />
            Hồ sơ
          </Link>
          <button
            type="button"
            onClick={() => void load()}
            disabled={loading}
            className="inline-flex h-10 cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-[#B8CDE3] bg-white px-3.5 text-xs font-semibold text-[#154580] transition-colors duration-150 hover:border-[#1C4D8D] hover:bg-[#F3F8FE] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1C4D8D] disabled:cursor-not-allowed disabled:opacity-50"
          >
            <RefreshCw
              className={cn('size-3.5 shrink-0', loading && 'animate-spin motion-reduce:animate-none')}
              strokeWidth={1.8}
              aria-hidden="true"
            />
            Làm mới
          </button>
        </div>
      </section>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {(
          [
            {
              key: 'all' as const,
              label: 'Tổng ca được giao',
              value: counts.all,
              hint: 'Toàn bộ lịch coi thi',
              valueClass: 'text-[#0F2854]',
            },
            {
              key: 'active' as const,
              label: 'Đang diễn ra',
              value: counts.active,
              hint: 'Ưu tiên giám sát ngay',
              valueClass: counts.active > 0 ? 'text-[#0A6C4F]' : 'text-[#0F2854]',
            },
            {
              key: 'scheduled' as const,
              label: 'Sắp tới',
              value: counts.scheduled,
              hint: 'Sẵn sàng mở điểm danh',
              valueClass: 'text-[#1C4D8D]',
            },
            {
              key: 'done' as const,
              label: 'Đã kết thúc',
              value: counts.done,
              hint: 'Tra cứu lịch sử phòng',
              valueClass: 'text-[#3B5575]',
            },
          ] as const
        ).map((item) => {
          const isSelected = statusFilter === item.key
          return (
            <button
              key={item.key}
              type="button"
              aria-pressed={isSelected}
              onClick={() => setStatusFilter(item.key)}
              className={cn(
                'flex cursor-pointer flex-col justify-between rounded-xl border bg-white px-4 py-3 text-left transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1C4D8D]',
                isSelected
                  ? 'border-[#1C4D8D] bg-[#F4F9FE] ring-1 ring-[#1C4D8D]/20'
                  : 'border-[#C2D3E6] hover:border-[#7BA3CC]',
              )}
            >
              <span className="text-xs font-medium text-[#486588]">{item.label}</span>
              <div className="mt-2 flex items-center gap-2">
                <span
                  className={cn(
                    'text-2xl font-semibold tracking-[-0.02em] tabular-nums',
                    item.valueClass,
                  )}
                >
                  {item.value}
                </span>
                {item.key === 'active' && counts.active > 0 ? (
                  <span className="size-2 rounded-full bg-[#10B981]" aria-hidden="true" />
                ) : null}
              </div>
              <span className="mt-0.5 text-[11px] text-[#5B7596]">{item.hint}</span>
            </button>
          )
        })}
      </div>

      <section
        className="overflow-hidden rounded-2xl border border-[#C2D3E6] bg-white shadow-[0_1px_3px_rgba(15,40,84,0.05)]"
        aria-label="Danh sách ca coi thi"
      >
        <div className="flex flex-col gap-3 border-b border-[#D5E1EE] bg-[#F8FAFD] px-4 py-3 lg:flex-row lg:items-center lg:justify-between sm:px-5">
          <StatusTabs
            variant="pills"
            label="Lọc theo trạng thái ca"
            value={statusFilter}
            onChange={setStatusFilter}
            options={[
              { value: 'all', label: 'Tất cả', count: counts.all },
              {
                value: 'active',
                label: 'Đang diễn ra',
                count: counts.active,
                dotClass: 'bg-[#10B981]',
                countIdleClass: 'border border-[#52BD95]/70 bg-[#E6F8F0] text-[#0A5E44]',
              },
              {
                value: 'scheduled',
                label: 'Sắp tới',
                count: counts.scheduled,
                dotClass: 'bg-[#2463C9]',
                countIdleClass: 'border border-[#6DA3DC]/80 bg-[#E4F1FD] text-[#113D75]',
              },
              {
                value: 'done',
                label: 'Đã kết thúc',
                count: counts.done,
                dotClass: 'bg-[#0E7490]',
                countIdleClass: 'border border-[#62BAD2]/80 bg-[#E2F5FA] text-[#0B5A70]',
              },
            ]}
          />

          <div className="relative w-full lg:w-64 lg:shrink-0">
            <Search
              className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-[#526D8F]"
              strokeWidth={1.75}
              aria-hidden="true"
            />
            <input
              type="search"
              value={searchQuery}
              onChange={(event) => setSearchQuery(event.target.value)}
              aria-label="Tìm theo tên ca hoặc phòng thi"
              placeholder="Tìm tên ca, phòng thi…"
              className="h-9 w-full rounded-xl border border-[#B8CDE3] bg-white pr-8 pl-9 text-xs font-medium text-[#0F2854] outline-none placeholder:font-normal placeholder:text-[#607B9C] transition-colors duration-150 hover:border-[#7BA3CC] focus:border-[#1C4D8D] focus:ring-2 focus:ring-[#1C4D8D]/15 sm:text-sm"
            />
            {searchQuery ? (
              <button
                type="button"
                aria-label="Xóa từ khóa tìm kiếm ca"
                onClick={() => setSearchQuery('')}
                className="absolute top-1/2 right-2 flex size-6 cursor-pointer -translate-y-1/2 items-center justify-center rounded-md text-[#526D8F] transition-colors hover:bg-[#EAF2FB] hover:text-[#0F2854]"
              >
                <X className="size-3.5" aria-hidden="true" />
              </button>
            ) : null}
          </div>
        </div>

        <div className="bg-[#F4F7FB] p-4 sm:p-5">
          {error ? (
            <div
              role="alert"
              className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-rose-300 bg-[#FFF5F6] px-4 py-3 text-sm font-medium text-[#A61C34]"
            >
              <span>{error}</span>
              <button
                type="button"
                onClick={() => void load()}
                disabled={loading}
                className="inline-flex min-h-9 cursor-pointer items-center gap-1.5 rounded-lg border border-rose-300 bg-white px-3 text-xs font-semibold text-[#A61C34] transition-colors hover:bg-rose-50 disabled:opacity-50"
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
                hasActiveFilter
                  ? 'Không có ca phù hợp bộ lọc'
                  : 'Chưa có ca thi được phân công'
              }
              description={
                hasActiveFilter
                  ? 'Thử đổi trạng thái lọc hoặc xóa từ khóa tìm kiếm để xem toàn bộ ca.'
                  : 'Liên hệ Cán bộ Khảo thí nếu bạn được phân công coi thi nhưng chưa thấy ca nào.'
              }
              action={
                hasActiveFilter ? (
                  <button
                    type="button"
                    onClick={() => {
                      setStatusFilter('all')
                      setSearchQuery('')
                    }}
                    className="inline-flex h-10 cursor-pointer items-center justify-center rounded-xl border border-[#B8CDE3] bg-white px-4 text-sm font-semibold text-[#154580] transition-colors hover:border-[#1C4D8D] hover:bg-[#F3F8FE]"
                  >
                    Đặt lại bộ lọc
                  </button>
                ) : undefined
              }
            />
          ) : (
            <ul className="space-y-2.5">
              {filtered.map((shift) => {
                const active = isShiftActiveStatus(shift.status)
                return (
                  <li
                    key={shift.id}
                    className={cn(
                      'group relative cursor-pointer rounded-xl border bg-white p-4 transition-[border-color,background-color,box-shadow] duration-150 has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-[#1C4D8D]',
                      active
                        ? 'border-[#1C4D8D] bg-[#F7FBFF] hover:bg-[#EEF6FE]'
                        : 'border-[#C2D3E6] hover:border-[#1C4D8D] hover:bg-[#F9FCFF]',
                    )}
                  >
                    <div className="grid grid-cols-1 items-center gap-3 sm:grid-cols-[minmax(0,1fr)_auto]">
                      <div className="min-w-0 space-y-1.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <h2 className="text-[15.5px] leading-snug font-semibold break-words text-[#0F2854] transition-colors group-hover:text-[#1C4D8D] sm:text-base">
                            {shift.shiftName}
                          </h2>
                          {statusChip(shift.status)}
                        </div>
                        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs font-medium text-[#435F82] sm:text-[13px]">
                          <span className="inline-flex min-w-0 items-center gap-1.5 text-[#1E3A5F]">
                            <DoorOpen className="size-3.5 shrink-0 text-[#4988C4]" strokeWidth={1.75} aria-hidden="true" />
                            <span className="break-words">{shift.roomLab}</span>
                          </span>
                          <span className="text-[#B8CDE3]" aria-hidden="true">
                            ·
                          </span>
                          <span className="inline-flex items-center gap-1.5 tabular-nums">
                            <Clock3 className="size-3.5 shrink-0 text-[#4988C4]" strokeWidth={1.75} aria-hidden="true" />
                            {formatShiftDateLabel(shift.startTime)} ·{' '}
                            {formatShiftTimeRange(shift.startTime, shift.endTime)}
                          </span>
                          {shift.assignedTicketsCount != null ? (
                            <>
                              <span className="text-[#B8CDE3]" aria-hidden="true">
                                ·
                              </span>
                              <span className="inline-flex items-center gap-1.5 tabular-nums">
                                <Ticket className="size-3.5 shrink-0 text-[#4988C4]" strokeWidth={1.75} aria-hidden="true" />
                                {shift.assignedTicketsCount} vé
                              </span>
                            </>
                          ) : null}
                        </div>
                      </div>

                      <div className="flex items-center justify-end">
                        <Link
                          to={`/proctor/attendance?shiftId=${encodeURIComponent(shift.id)}`}
                          aria-label={`${ctaLabel(shift.status)}: ${shift.shiftName}`}
                          className={cn(
                            'inline-flex min-h-10 w-full items-center justify-center gap-1.5 rounded-xl px-4 text-xs font-semibold whitespace-nowrap no-underline transition-colors duration-150 after:absolute after:inset-0 after:content-[""] focus-visible:outline-none sm:w-auto sm:min-w-[136px]',
                            active
                              ? 'bg-[#1C4D8D] text-white group-hover:bg-[#143B6E]'
                              : 'border border-[#B8CDE3] bg-white text-[#154580] group-hover:border-[#1C4D8D] group-hover:bg-[#EDF5FD] group-hover:text-[#0F2854]',
                          )}
                        >
                          {ctaLabel(shift.status)}
                          <ArrowRight
                            className="size-3.5 shrink-0 transition-transform duration-150 group-hover:translate-x-0.5 motion-reduce:transform-none"
                            aria-hidden="true"
                          />
                        </Link>
                      </div>
                    </div>
                  </li>
                )
              })}
            </ul>
          )}
        </div>
      </section>
    </div>
  )
}
