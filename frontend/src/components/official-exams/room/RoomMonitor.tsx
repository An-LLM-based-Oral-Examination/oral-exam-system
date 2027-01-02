import { useState, useEffect, type ReactNode } from 'react'
import { CalendarDays, MapPin, WifiOff } from 'lucide-react'
import { ds } from '@/design/system'
import { cn } from '@/lib/utils'
function formatShiftStatusLabel(status?: string | null) {
  const normalized = (status ?? '').trim().toUpperCase()
  if (normalized === 'ENDING') return 'Đang kết thúc'
  if (normalized === 'SCHEDULED') return 'Chưa bắt đầu'
  if (normalized === 'IN_PROGRESS' || normalized === 'ACTIVE') return 'Đang diễn ra'
  if (normalized === 'COMPLETED' || normalized === 'CLOSED') return 'Đã kết thúc'
  if (normalized === 'CANCELLED') return 'Đã hủy'
  if (normalized === 'PUBLISHED') return 'Đã công bố điểm'
  return 'Chưa xác định'
}
export function RoomCountdown({ end, readable = false }: { end: string; readable?: boolean }) {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(id)
  }, [])
  const seconds = Math.ceil((Date.parse(end) - now) / 1000)
  if (!Number.isFinite(seconds)) return null
  if (seconds <= 0) return <span>Đã hết giờ</span>
  if (!readable) {
    return (
      <span className="rounded-lg border border-blue-200 bg-white px-2 py-1 text-sm font-bold text-blue-950 tabular-nums">
        Còn {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, '0')}
      </span>
    )
  }
  const days = Math.floor(seconds / 86_400)
  const hours = Math.floor((seconds % 86_400) / 3_600)
  const minutes = Math.floor((seconds % 3_600) / 60)
  const remainingSeconds = seconds % 60
  const countdownLabel =
    days > 0
      ? 'Còn ' + days + ' ngày ' + hours + ' giờ ' + minutes + ' phút'
      : hours > 0
        ? 'Còn ' + hours + ' giờ ' + minutes + ' phút'
        : 'Còn ' + minutes + ' phút ' + remainingSeconds + ' giây'
  return (
    <span className="rounded-lg border border-blue-200 bg-white px-2 py-1 text-sm font-bold text-blue-950 tabular-nums">
      {countdownLabel}
    </span>
  )
}
export function RoomMonitorHeader({
  title,
  room,
  start,
  end,
  status: shiftHeaderStatus,
  back,
  actions,
  children,
  interrupted,
  id,
  staff,
  expandStaff = false,
  readableCountdown = false,
  sectionClassName,
  headerClassName,
}: {
  title: string
  room: string
  start?: string
  end?: string
  status: string
  back: ReactNode
  actions: ReactNode
  children?: ReactNode
  interrupted: boolean
  id: string
  staff?: ReactNode
  expandStaff?: boolean
  readableCountdown?: boolean
  sectionClassName?: string
  headerClassName?: string
}) {
  const shiftHeaderStatusUpper = shiftHeaderStatus.trim().toUpperCase()

  const statusBadge = ['IN_PROGRESS', 'ACTIVE', 'ENDING'].includes(shiftHeaderStatusUpper) ? (
    <span className="inline-flex items-center gap-1 rounded-full border border-[#ead9ae] bg-[#fff9ec] px-2.5 py-1 text-xs font-bold text-[#8a5d17]">
      <span className="size-1.5 rounded-full bg-[#d4a017]" aria-hidden="true" />
      {formatShiftStatusLabel(shiftHeaderStatus)}
    </span>
  ) : shiftHeaderStatusUpper === 'SCHEDULED' ? (
    <span className={ds.infoChip}>{formatShiftStatusLabel(shiftHeaderStatus)}</span>
  ) : shiftHeaderStatusUpper === 'CANCELLED' ? (
    <span className={ds.dangerChip}>{formatShiftStatusLabel(shiftHeaderStatus)}</span>
  ) : shiftHeaderStatus ? (
    <span className={ds.successChip}>{formatShiftStatusLabel(shiftHeaderStatus)}</span>
  ) : null

  const formatHeaderTime = (iso: string) =>
    new Date(iso).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })
  const formatHeaderDate = (iso: string) => new Date(iso).toLocaleDateString('vi-VN')

  return (
    <section className={cn(ds.section, 'overflow-hidden', sectionClassName)} aria-labelledby={id}>
      <div
        className={cn(
          'flex flex-wrap items-center justify-between gap-x-5 gap-y-3 border-b border-[#CBD8E6] bg-[#F4FBFD] px-4 py-3 sm:px-5',
          headerClassName,
        )}
      >
        <div className="min-w-0 flex-[1_1_24rem] space-y-2">
          <div className="flex flex-wrap items-center gap-3">
            {back}
            <h1 id={id} className="text-lg font-bold [overflow-wrap:anywhere] text-[#0F2854]">
              {title}
            </h1>
            {statusBadge}
          </div>
          <div className="flex flex-wrap items-center gap-2 text-sm font-medium text-blue-950">
            {room && (
              <span className="inline-flex items-center gap-1.5 font-semibold">
                <MapPin className="size-4 text-[#1C4D8D]" aria-hidden="true" />
                {room}
              </span>
            )}
            {start && end && (
              <>
                <span className="inline-flex items-center gap-1.5 text-[#416084] tabular-nums">
                  <CalendarDays className="size-4" aria-hidden="true" />
                  {formatHeaderDate(start)} · {formatHeaderTime(start)}
                  {readableCountdown && formatHeaderDate(start) !== formatHeaderDate(end) ? (
                    <>
                      {' '}
                      – {formatHeaderDate(end)} {formatHeaderTime(end)}
                    </>
                  ) : (
                    <> – {formatHeaderTime(end)}</>
                  )}
                </span>
                {['ACTIVE', 'IN_PROGRESS'].includes(shiftHeaderStatusUpper) && (
                  <RoomCountdown end={end} readable={readableCountdown} />
                )}
              </>
            )}
            {!expandStaff && staff && <span className="min-w-0 flex-1 truncate">{staff}</span>}
          </div>
          {expandStaff && staff && (
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs font-medium text-[#416084] empty:hidden">
              {staff}
            </div>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {interrupted && (
            <span
              role="alert"
              className="inline-flex items-center gap-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm font-semibold text-amber-900"
            >
              <WifiOff className="size-4" aria-hidden="true" />
              Giám sát trực tiếp gián đoạn
            </span>
          )}
          {actions}
        </div>
      </div>
      {children}
    </section>
  )
}
export function RoomStatusFilter<K extends string>({
  items,
  value,
  onChange,
}: {
  items: readonly (readonly [K, string, string | number])[]
  value: K | 'all'
  onChange: (next: K | 'all') => void
}) {
  return (
    <div className="flex flex-wrap gap-1.5 px-3 py-2">
      {items.map(([key, label, count]) => (
        <button
          type="button"
          key={key}
          aria-pressed={value === key}
          onClick={() => onChange(value === key ? 'all' : key)}
          className={cn(
            'flex min-h-9 flex-auto items-center justify-center gap-1.5 rounded-lg border px-2 py-1 text-xs font-semibold xl:text-sm',
            value === key
              ? 'border-blue-800 bg-blue-800 text-white'
              : Number(count) > 0 && ['review', 'alerts'].includes(key)
                ? 'border-red-200 bg-rose-50 text-red-800'
                : Number(count) > 0 && ['support', 'locked', 'flagged'].includes(key)
                  ? 'border-amber-200 bg-amber-50 text-amber-900'
                  : 'border-slate-200 bg-white text-blue-950 hover:bg-sky-50',
          )}
        >
          {label} <strong className="rounded-md bg-current/5 px-1.5 tabular-nums">{count}</strong>
        </button>
      ))}
    </div>
  )
}
