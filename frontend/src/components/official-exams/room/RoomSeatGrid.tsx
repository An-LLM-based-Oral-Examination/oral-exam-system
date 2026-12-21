import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'
import { SearchField } from '@/components/common/SearchField'
import type { ProctorSeatItem } from '@/types/proctor.types'
import type { RecoveryBlock } from '../ExamRecoveryPanel'
import { isAssignedSeat, resolveSeatStatus, searchable } from './roomStatus'
type Indicator = { level?: number; pending?: boolean; title?: string; icons?: ReactNode }
type Props = {
  seats: ProctorSeatItem[]
  recovery?: RecoveryBlock
  selected?: number
  matches: Set<number>
  query: string
  onQuery: (s: string) => void
  filtered: boolean
  reset: () => void
  onSelect: (seat: ProctorSeatItem) => void
  indicator: (seat: ProctorSeatItem) => Indicator
}
export function RoomSeatGrid({
  seats,
  recovery,
  selected,
  matches,
  query,
  onQuery,
  filtered,
  reset,
  onSelect,
  indicator,
}: Props) {
  const total = seats.filter(isAssignedSeat).length
  return (
    <section className="@container/seats min-w-0 space-y-1.5" aria-label="Sơ đồ phòng thi">
      <div className="flex min-h-9 items-center justify-between gap-2">
        <div className="relative min-w-36 flex-1 sm:max-w-xs">
          <SearchField
            aria-label="Tìm ghế hoặc thí sinh"
            value={query}
            onChange={(event) => onQuery(event.target.value)}
            placeholder="Tìm số ghế, MSSV hoặc họ tên…"
            className="h-9 min-h-9 w-full rounded-xl border border-[#9EB7D2] bg-white pr-3 pl-9 text-xs text-[#0F2854] sm:max-w-xs"
          />
        </div>
        {(searchable(query) || filtered) && (
          <div role="status" className="text-xs font-medium text-blue-950">
            {matches.size
              ? matches.size + '/' + total + ' ghế phù hợp'
              : 'Không tìm thấy ghế phù hợp'}{' '}
            <button
              type="button"
              className="ml-2 font-bold text-blue-800 underline"
              onClick={reset}
            >
              Xóa lọc
            </button>
          </div>
        )}
      </div>
      <div
        role="group"
        aria-label="Sơ đồ ghế"
        className="grid grid-cols-2 gap-1.5 @min-[24rem]/seats:grid-cols-3 @min-[28rem]/seats:grid-cols-4"
      >
        {seats.map((seat) => (
          <StudentSeatCard
            key={seat.seatNumber}
            seat={seat}
            recovery={recovery}
            matched={matches.has(seat.seatNumber)}
            selected={selected === seat.seatNumber}
            indicator={isAssignedSeat(seat) ? indicator(seat) : {}}
            onSelect={onSelect}
          />
        ))}
      </div>
    </section>
  )
}
function StudentSeatCard({
  seat,
  recovery,
  selected,
  matched,
  indicator,
  onSelect,
}: {
  seat: ProctorSeatItem
  recovery?: RecoveryBlock
  selected: boolean
  matched: boolean
  indicator: Indicator
  onSelect: Props['onSelect']
}) {
  const seatLabel = '#' + String(seat.seatNumber).padStart(2, '0')
  if (!isAssignedSeat(seat)) {
    return (
      <div
        key={seat.seatNumber}
        aria-label={`Ghế trống ${seatLabel}`}
        className="flex min-h-16 w-full items-center justify-center rounded-xl border border-dashed border-[#9EB7D2] bg-white/40 p-3 text-[#496482]"
      >
        <span className="font-mono text-xs font-bold tracking-wide">{seatLabel}</span>
      </div>
    )
  }
  const meta = resolveSeatStatus(seat, recovery)
  const { level = 0, pending, title, icons } = indicator
  return (
    <button
      type="button"
      aria-pressed={selected}
      title={[seat.fullName, seat.studentCode, meta.label, title].filter(Boolean).join(' · ')}
      data-match={matched}
      data-pending={!!pending}
      onClick={() => onSelect(seat)}
      className={cn(
        'relative flex min-h-16 min-w-0 flex-col justify-between rounded-xl border bg-white px-1.5 py-1 text-left text-blue-950 transition-colors hover:bg-blue-50 focus-visible:outline-2 focus-visible:outline-blue-700 lg:h-[clamp(4rem,calc((100dvh-20.5rem)/6),5.25rem)] @min-[36rem]/seats:px-2',
        level >= 2 ? 'border-rose-500' : level === 1 ? 'border-amber-500' : 'border-slate-300',
        selected && 'bg-sky-100 ring-2 ring-blue-800',
        !matched && 'opacity-35 hover:opacity-100 focus:opacity-100',
        pending && 'eo-pending-seat border-rose-600 ring-0',
      )}
    >
      <span className="flex w-full items-center justify-between gap-0.5 font-mono text-[10px] font-semibold @min-[38rem]/seats:gap-1 @min-[38rem]/seats:text-xs">
        <span className="shrink-0">{seatLabel}</span>
        <span className="mr-auto truncate text-slate-600">{seat.studentCode}</span>
        {icons}
      </span>
      <span className="w-full truncate text-[13px] leading-4 font-bold @min-[48rem]/seats:text-sm">
        {seat.fullName}
      </span>
      <span
        className={cn(
          'max-w-full truncate rounded-full border px-1.5 text-[11px] leading-4 font-semibold',
          meta.chip,
        )}
      >
        {meta.label}
      </span>
    </button>
  )
}
