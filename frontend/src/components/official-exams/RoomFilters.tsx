import { useEffect, useState } from 'react'
import type { RecoveryBlock } from './ExamRecoveryPanel'
import { matchesRoomFilter, type Seat, type RoomFilter } from './roomFilter'
export function RoomClock({ end }: { end: string }) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [])
  const total = Math.ceil((Date.parse(end) - now) / 1000)
  if (!Number.isFinite(total)) return null
  return (
    <span className="rounded-lg bg-blue-50 px-3 py-1 font-bold text-blue-900 tabular-nums">
      {total > 0
        ? 'Còn ' + Math.floor(total / 60) + ':' + String(total % 60).padStart(2, '0')
        : 'Đã đến giờ kết thúc ca'}
    </span>
  )
}
export function RoomFilters({
  seats,
  filter,
  onFilter,
  recovery,
  officer,
  alert,
}: {
  seats: Seat[]
  filter: RoomFilter
  onFilter: (v: RoomFilter) => void
  recovery?: RecoveryBlock
  officer?: boolean
  alert: (id: string) => boolean
}) {
  const secondary: RoomFilter[] = officer ? ['waiting', 'flagged', 'byod', 'unmarked'] : []
  const labels: Record<RoomFilter, string> = {
    all: 'Tất cả',
    present: 'Đã điểm danh',
    unmarked: 'Chưa điểm danh',
    waiting: 'Đang chờ',
    active: officer ? 'Đang thi' : 'Đang làm bài',
    received: 'Đã nhận',
    pending: 'Chờ đồng bộ',
    attention: 'Cần chú ý',
    forwarded: 'Chờ duyệt',
    flagged: officer ? 'Cảnh báo / Đình chỉ' : 'Cảnh báo mới',
    byod: 'Đã gắn máy',
  }
  return (
    <div
      role="group"
      aria-label="Lọc sinh viên"
      className="flex flex-wrap items-center gap-1.5 text-xs font-semibold"
    >
      {(Object.keys(labels) as RoomFilter[])
        .filter((k) => !secondary.includes(k))
        .filter((k) => officer || !['byod', 'forwarded'].includes(k))
        .map((k) => {
          const n = seats.filter(
            (s) => s.ticketId && matchesRoomFilter(s, k, recovery, alert(s.ticketId)),
          ).length
          const unknown =
            ['received', 'pending', 'attention', 'forwarded'].includes(k) && !recovery?.delivery
          const highlight =
            !unknown && n > 0 && ['attention', 'forwarded', 'pending', 'flagged'].includes(k)
          return (
            <button
              key={k}
              type="button"
              aria-pressed={filter === k}
              onClick={() => onFilter(filter === k ? 'all' : k)}
              className={
                'inline-flex items-center gap-2 rounded-lg border px-2.5 py-2 transition-colors ' +
                (filter === k
                  ? 'border-blue-900 bg-blue-900 text-white'
                  : highlight
                    ? 'border-amber-300 bg-amber-50 text-amber-900 hover:bg-amber-100'
                    : 'border-slate-200 bg-white text-slate-700 hover:bg-blue-50')
              }
            >
              {labels[k]} <strong className="tabular-nums">{unknown ? '—' : n}</strong>
            </button>
          )
        })}
      {officer && (
        <select
          aria-label="Bộ lọc khác"
          className="rounded-lg border border-slate-200 bg-white p-2"
          value={secondary.includes(filter) ? filter : ''}
          onChange={(e) => onFilter((e.target.value || 'all') as RoomFilter)}
        >
          <option value="">Lọc thêm</option>
          {secondary.map((k) => (
            <option key={k} value={k}>
              {labels[k]} (
              {
                seats.filter(
                  (s) => s.ticketId && matchesRoomFilter(s, k, recovery, alert(s.ticketId)),
                ).length
              }
              )
            </option>
          ))}
        </select>
      )}
    </div>
  )
}
