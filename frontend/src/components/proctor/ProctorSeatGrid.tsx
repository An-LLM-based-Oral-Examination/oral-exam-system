import { useMemo } from 'react'
import {
  AlertTriangle,
  Armchair,
  CheckCircle2,
  Search,
  ShieldAlert,
  UserCheck,
  UserX,
  X,
} from 'lucide-react'
import { EmptyState } from '@/components/common/EmptyState'
import { StatusTabs } from '@/components/common/StatusTabs'
import { cn } from '@/lib/utils'
import type { ExamAntiCheatLog } from '@/types/officialExam.types'
import type { ProctorSeatItem } from '@/types/proctor.types'
import {
  type SeatFilterMode,
  alertKey,
  attendanceStatusMeta,
  formatEventTypeLabel,
  formatSeverityLabel,
  isAssignedSeat,
} from './proctorUi'

interface ProctorSeatGridProps {
  seats: ProctorSeatItem[]
  seatFilter: SeatFilterMode
  onSeatFilterChange: (next: SeatFilterMode) => void
  searchQuery: string
  onSearchQueryChange: (next: string) => void
  selectedSeatNumber: number | null
  isWideRoom: boolean
  seatSheetOpen: boolean
  liveViolationCountByTicket: Map<string, number>
  latestAlertByTicket: Map<string, ExamAntiCheatLog>
  acknowledgedAlertByTicket: Record<string, string>
  onSelectSeat: (seat: ProctorSeatItem) => void
}

export function ProctorSeatGrid({
  seats,
  seatFilter,
  onSeatFilterChange,
  searchQuery,
  onSearchQueryChange,
  selectedSeatNumber,
  isWideRoom,
  seatSheetOpen,
  liveViolationCountByTicket,
  latestAlertByTicket,
  acknowledgedAlertByTicket,
  onSelectSeat,
}: ProctorSeatGridProps) {
  const seatCounts = useMemo(() => {
    let assigned = 0
    let pending = 0
    let checkedIn = 0
    let alerts = 0

    for (const seat of seats) {
      if (!isAssignedSeat(seat)) continue
      assigned += 1
      if (seat.isCheckedIn) {
        checkedIn += 1
      } else {
        pending += 1
      }
      const liveViolations = Math.max(
        seat.violationCount ?? 0,
        seat.ticketId ? (liveViolationCountByTicket.get(seat.ticketId) ?? 0) : 0,
      )
      const hasAlert = Boolean(
        liveViolations > 0 || (seat.ticketId && latestAlertByTicket.has(seat.ticketId)),
      )
      if (hasAlert) alerts += 1
    }

    return {
      all: seats.length,
      assigned,
      pending,
      checkedIn,
      alerts,
    }
  }, [latestAlertByTicket, liveViolationCountByTicket, seats])

  const normalizedQuery = searchQuery.trim().toLowerCase()

  const visibleSeats = useMemo(() => {
    return seats.filter((seat) => {
      const assigned = isAssignedSeat(seat)
      const liveViolations = Math.max(
        seat.violationCount ?? 0,
        seat.ticketId ? (liveViolationCountByTicket.get(seat.ticketId) ?? 0) : 0,
      )
      const hasAlert = Boolean(
        liveViolations > 0 || (seat.ticketId && latestAlertByTicket.has(seat.ticketId)),
      )

      if (seatFilter === 'assigned' && !assigned) return false
      if (seatFilter === 'pending' && (!assigned || seat.isCheckedIn)) return false
      if (seatFilter === 'checked_in' && (!assigned || !seat.isCheckedIn)) return false
      if (seatFilter === 'alerts' && (!assigned || !hasAlert)) return false

      if (!normalizedQuery) return true
      const seatTag = `#${String(seat.seatNumber).padStart(2, '0')}`
      const haystack = [
        seatTag,
        String(seat.seatNumber),
        seat.studentCode ?? '',
        seat.fullName ?? '',
      ]
        .join(' ')
        .toLowerCase()
      return haystack.includes(normalizedQuery)
    })
  }, [latestAlertByTicket, liveViolationCountByTicket, normalizedQuery, seatFilter, seats])

  const hasActiveFilter = seatFilter !== 'all' || normalizedQuery.length > 0

  return (
    <div className="min-w-0 overflow-hidden rounded-2xl border border-[#C2D3E6] bg-white shadow-[0_1px_3px_rgba(15,40,84,0.05)]">
      <div className="flex flex-col gap-2.5 border-b border-[#D5E1EE] bg-[#F8FAFD] px-3.5 py-3 xl:flex-row xl:items-center xl:justify-between sm:px-4">
        <StatusTabs
          variant="pills"
          label="Lọc sơ đồ ghế"
          value={seatFilter}
          onChange={onSeatFilterChange}
          options={[
            { value: 'all', label: 'Tất cả', count: seatCounts.all },
            {
              value: 'assigned',
              label: 'Có thí sinh',
              count: seatCounts.assigned,
              dotClass: 'bg-[#2463C9]',
            },
            {
              value: 'pending',
              label: 'Chưa điểm danh',
              count: seatCounts.pending,
              dotClass: 'bg-[#D97706]',
              countIdleClass: 'border border-[#E3A93E]/70 bg-[#FFF8E5] text-[#8B4B03]',
            },
            {
              value: 'checked_in',
              label: 'Đã điểm danh',
              count: seatCounts.checkedIn,
              dotClass: 'bg-[#10B981]',
              countIdleClass: 'border border-[#52BD95]/70 bg-[#E6F8F0] text-[#0A5E44]',
            },
            {
              value: 'alerts',
              label: 'Cảnh báo',
              count: seatCounts.alerts,
              dotClass: 'bg-[#D12E4B]',
              countIdleClass: 'border border-[#E68A9C]/80 bg-[#FDECEF] text-[#A61C34]',
            },
          ]}
        />

        <div className="relative w-full xl:w-56 xl:shrink-0">
          <Search
            className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-[#526D8F]"
            strokeWidth={1.75}
            aria-hidden="true"
          />
          <input
            type="search"
            value={searchQuery}
            onChange={(event) => onSearchQueryChange(event.target.value)}
            aria-label="Tìm ghế, MSSV hoặc họ tên"
            placeholder="Tìm ghế, MSSV, họ tên…"
            className="h-9 w-full rounded-xl border border-[#B8CDE3] bg-white pr-8 pl-9 text-xs font-medium text-[#0F2854] outline-none placeholder:font-normal placeholder:text-[#607B9C] transition-colors duration-150 hover:border-[#7BA3CC] focus:border-[#1C4D8D] focus:ring-2 focus:ring-[#1C4D8D]/15 sm:text-sm"
          />
          {searchQuery ? (
            <button
              type="button"
              aria-label="Xóa từ khóa tìm kiếm ghế"
              onClick={() => onSearchQueryChange('')}
              className="absolute top-1/2 right-2 flex size-6 cursor-pointer -translate-y-1/2 items-center justify-center rounded-md text-[#526D8F] transition-colors hover:bg-[#EAF2FB] hover:text-[#0F2854]"
            >
              <X className="size-3.5" aria-hidden="true" />
            </button>
          ) : null}
        </div>
      </div>

      <section
        className="@container/seats min-w-0 bg-[#F4F7FB] p-3 sm:p-4"
        aria-label="Sơ đồ phòng thi"
      >
        {visibleSeats.length === 0 ? (
          <EmptyState
            icon={Armchair}
            title="Không có ghế phù hợp bộ lọc"
            description="Thử xóa từ khóa tìm kiếm hoặc chuyển về chế độ xem tất cả ghế trong phòng."
            compact
            action={
              hasActiveFilter ? (
                <button
                  type="button"
                  onClick={() => {
                    onSeatFilterChange('all')
                    onSearchQueryChange('')
                  }}
                  className="inline-flex h-10 cursor-pointer items-center justify-center rounded-xl border border-[#B8CDE3] bg-white px-4 text-sm font-semibold text-[#154580] transition-colors hover:border-[#1C4D8D] hover:bg-[#F3F8FE]"
                >
                  Đặt lại bộ lọc
                </button>
              ) : undefined
            }
          />
        ) : (
          <div className="grid auto-rows-fr grid-cols-2 gap-2.5 lg:grid-cols-4 @min-[27rem]/seats:grid-cols-3 @min-[38rem]/seats:grid-cols-4">
            {visibleSeats.map((seat) => {
              const seatLabel = `#${String(seat.seatNumber).padStart(2, '0')}`
              if (!isAssignedSeat(seat)) {
                return (
                  <div
                    key={seat.seatNumber}
                    aria-label={`Ghế trống ${seatLabel}`}
                    className="flex h-full min-h-[96px] w-full flex-col items-center justify-center gap-0.5 rounded-xl border border-dashed border-[#C2D3E6] bg-white/70 p-3 text-[#6B84A3]"
                  >
                    <span className="font-mono text-xs font-semibold tracking-wide tabular-nums">
                      {seatLabel}
                    </span>
                    <span className="text-[11px] font-normal text-[#7E95B1]">Trống</span>
                  </div>
                )
              }

              const liveViolations = Math.max(
                seat.violationCount ?? 0,
                seat.ticketId ? (liveViolationCountByTicket.get(seat.ticketId) ?? 0) : 0,
              )
              const latestAlert = seat.ticketId
                ? (latestAlertByTicket.get(seat.ticketId) ?? null)
                : null
              const latestKey = latestAlert ? alertKey(latestAlert) : null
              const hasUnreadAlert = Boolean(
                seat.ticketId &&
                  latestKey &&
                  acknowledgedAlertByTicket[seat.ticketId] !== latestKey,
              )
              const isPendingDirectVerification =
                seat.directCheckInVerificationStatus === 'PENDING'
              const isSelected = isWideRoom
                ? selectedSeatNumber === seat.seatNumber
                : seatSheetOpen && selectedSeatNumber === seat.seatNumber
              const statusMeta = attendanceStatusMeta(seat)
              const alertTitle = latestAlert
                ? `${formatSeverityLabel(latestAlert.severity)} · ${formatEventTypeLabel(latestAlert.eventType)}`
                : undefined

              return (
                <button
                  key={seat.seatNumber}
                  type="button"
                  title={hasUnreadAlert ? alertTitle : undefined}
                  aria-pressed={isSelected}
                  onClick={() => onSelectSeat(seat)}
                  className={cn(
                    'group relative flex h-full min-h-[96px] w-full min-w-0 cursor-pointer flex-col justify-between gap-2 rounded-xl border bg-white p-2.5 text-left transition-[border-color,background-color,box-shadow] duration-150 sm:p-3',
                    'focus-visible:z-[2] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1C4D8D] motion-reduce:transition-none',
                    hasUnreadAlert
                      ? 'border-[1.5px] border-[#C8233F] bg-[#FFF6F7]'
                      : isSelected
                        ? 'z-[1] border-[1.5px] border-[#1C4D8D] bg-[#EAF3FC] ring-2 ring-[#1C4D8D]/15'
                        : isPendingDirectVerification
                          ? 'border-[1.5px] border-[#D97706] bg-[#FFFDF7] hover:border-[#B45309]'
                          : 'border-[#C2D3E6] hover:border-[#1C4D8D] hover:bg-[#F7FBFF]',
                  )}
                >
                  <div className="flex min-w-0 items-start justify-between gap-1.5">
                    <div className="min-w-0">
                      <p className="truncate text-[13px] leading-tight font-semibold text-[#0F2854]">
                        {seat.fullName || 'Thí sinh'}
                      </p>
                      <p className="mt-0.5 font-mono text-[11px] font-medium break-all text-[#3A5A80]">
                        {seat.studentCode || '—'}
                      </p>
                    </div>
                    <div className="flex shrink-0 items-center gap-1">
                      {hasUnreadAlert ? (
                        <span className="inline-flex size-5 items-center justify-center rounded-full border border-[#E68A9C] bg-[#FCDDE3] text-[#A61C34]">
                          <AlertTriangle className="size-3" aria-hidden="true" />
                          <span className="sr-only">Cảnh báo chưa xem</span>
                        </span>
                      ) : null}
                      <span
                        className={cn(
                          'rounded-md px-1.5 py-0.5 font-mono text-[11px] font-semibold tabular-nums',
                          isSelected
                            ? 'bg-[#1C4D8D] text-white'
                            : 'bg-[#EEF4FA] text-[#1E3A5F]',
                        )}
                      >
                        {seatLabel}
                      </span>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-1">
                    <span
                      className={cn(
                        statusMeta.chip,
                        'max-w-full px-1.5 py-0.5 text-[10.5px] leading-tight',
                      )}
                    >
                      {seat.isSuspended ? (
                        <AlertTriangle className="size-3 shrink-0" aria-hidden="true" />
                      ) : seat.isCheckedIn ? (
                        <CheckCircle2 className="size-3 shrink-0" aria-hidden="true" />
                      ) : (
                        <UserX className="size-3 shrink-0" aria-hidden="true" />
                      )}
                      <span>{statusMeta.label}</span>
                    </span>
                    {liveViolations > 0 ? (
                      <span className="inline-flex items-center gap-1 rounded-full border border-[#E68A9C] bg-[#FCDDE3] px-1.5 py-0.5 text-[10px] font-semibold text-[#A61C34] tabular-nums">
                        <ShieldAlert className="size-3 shrink-0" aria-hidden="true" />
                        VP: {liveViolations}
                      </span>
                    ) : null}
                    {isPendingDirectVerification ? (
                      <span className="inline-flex items-center gap-1 rounded-full border border-[#E3A93E] bg-[#FFF8E5] px-1.5 py-0.5 text-[10px] font-semibold text-[#8B4B03]">
                        <UserCheck className="size-3 shrink-0" aria-hidden="true" />
                        Cần đối chiếu
                      </span>
                    ) : null}
                  </div>
                </button>
              )
            })}
          </div>
        )}
      </section>
    </div>
  )
}
