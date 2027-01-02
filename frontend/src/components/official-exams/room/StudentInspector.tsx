import type { ReactNode } from 'react'
import type { ProctorSeatItem } from '@/types/proctor.types'
import type { ExamAntiCheatLog } from '@/types/officialExam.types'
import { cn } from '@/lib/utils'
import { ds } from '@/design/system'
import {
  alertKey,
  alertSource,
  priority,
  groupAlerts,
  formatClock,
  formatEventTypeLabel,
  formatSeverityLabel,
  type resolveSeatStatus,
} from './roomStatus'
export function SeatIdentity({
  seat,
  heading = false,
}: {
  seat: ProctorSeatItem
  heading?: boolean
}) {
  const Name = heading ? 'h2' : 'p'

  return (
    <div className="flex max-w-full min-w-0 items-start gap-3">
      <span
        aria-label={`Ghế số ${seat.seatNumber}`}
        className="grid min-h-10 min-w-11 shrink-0 place-items-center rounded-xl border border-[#9EB7D2] bg-[#E7F3FC] px-2 font-mono text-sm font-bold text-[#1C4D8D]"
      >
        #{String(seat.seatNumber).padStart(2, '0')}
      </span>
      <div className="min-w-0">
        <Name className="text-base leading-snug font-bold break-words text-[#0F2854]">
          {seat.fullName || seat.studentCode || 'Thí sinh'}
        </Name>
        {seat.studentCode && seat.fullName && seat.studentCode !== seat.fullName ? (
          <p className="mt-0.5 font-mono text-xs font-semibold break-all text-[#1E3A5F]">
            {seat.studentCode}
          </p>
        ) : null}
      </div>
    </div>
  )
}
function severityChipClass(severity?: string | null) {
  const normalized = (severity ?? '').trim().toUpperCase()
  if (normalized === 'CRITICAL') return 'border-[#e9a8b4] bg-[#fde4e9] text-[#9f1239]'
  if (normalized === 'HIGH') return 'border-rose-200 bg-rose-50 text-rose-800'
  if (normalized === 'MEDIUM') return 'border-[#ead9ae] bg-[#fff9ec] text-[#805400]'
  return 'border-[#CBD8E6] bg-[#EFF4F9] text-[#1E3A5F]'
}
export function StudentInspector({
  children,
  label,
  desktopOnly = false,
  fitContent = false,
}: {
  children: ReactNode
  label: string
  desktopOnly?: boolean
  fitContent?: boolean
}) {
  return (
    <aside
      aria-label={label}
      tabIndex={fitContent ? -1 : undefined}
      className={cn(
        ds.section,
        'exam-scroll scroll-mt-20 focus-visible:outline-2 focus-visible:outline-[#1C4D8D]',
        fitContent
          ? 'overflow-hidden lg:sticky lg:top-20 lg:max-h-[calc(100dvh-6rem)] lg:self-start lg:overflow-y-auto'
          : 'overflow-hidden lg:sticky lg:top-20 lg:flex lg:max-h-[calc(100dvh-6rem)] lg:flex-col',
        desktopOnly && 'hidden',
      )}
    >
      {children}
    </aside>
  )
}
export function StudentHeader({
  selectedSeat,
  statusMeta,
  showSeatSheet = false,
}: {
  selectedSeat: ProctorSeatItem
  statusMeta: ReturnType<typeof resolveSeatStatus>
  showSeatSheet?: boolean
}) {
  const proctorDetailHeader = cn(ds.sectionHeader, 'px-3.5')
  return (
    <div
      className={cn(
        'exam-enter flex shrink-0 flex-wrap items-center justify-between gap-2',
        showSeatSheet ? 'border-b border-[#CBD8E6] bg-[#F4FBFD] p-3.5' : proctorDetailHeader,
      )}
    >
      <SeatIdentity seat={selectedSeat} heading />
      <div className="flex shrink-0 flex-nowrap items-center gap-1 whitespace-nowrap">
        <span
          className={cn(
            'inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs font-bold',
            statusMeta.chip,
          )}
        >
          {statusMeta.label}
        </span>
      </div>
    </div>
  )
}
export function StudentTimes({
  selectedSeat,
  received,
}: {
  selectedSeat: ProctorSeatItem
  received: boolean
}) {
  if (
    !selectedSeat.checkedInAt &&
    !selectedSeat.examStartedAt &&
    !(received && selectedSeat.submittedAt)
  )
    return null
  return (
    <dl className="grid grid-cols-3 divide-x divide-slate-200 rounded-xl border border-slate-200 bg-slate-50 py-2 text-center text-xs text-slate-600">
      {[
        ['Điểm danh', selectedSeat.checkedInAt],
        ['Bắt đầu', selectedSeat.examStartedAt],
        ['Nộp bài', received ? selectedSeat.submittedAt : null],
      ].map(([label, time]) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd className="mt-1 font-bold text-blue-950 tabular-nums">{formatClock(time)}</dd>
        </div>
      ))}
    </dl>
  )
}
export function MonitoringEventList({ logs }: { logs: ExamAntiCheatLog[] }) {
  const groups = groupAlerts(logs)
  return (
    <section aria-label="Nhật ký giám sát" className="space-y-2 empty:hidden">
      <h3 className="text-sm font-bold text-blue-950">Nhật ký giám sát</h3>
      {!groups.length && <p className="text-sm text-slate-500">Chưa có cảnh báo hoặc biên bản.</p>}
      {groups.map((group) => {
        const first = group[0]
        return (
          <details
            key={alertKey(first)}
            className="rounded-xl border border-slate-200 bg-white px-3 text-xs leading-5"
            open={priority(first) >= 2}
          >
            <summary className="cursor-pointer py-2 font-semibold text-blue-950">
              {alertSource(first)} · {formatEventTypeLabel(first.eventType)}{' '}
              {group.length > 1 ? '× ' + group.length : ''}{' '}
              <span
                className={cn(
                  'inline-block rounded-full border px-1.5',
                  severityChipClass(first.severity),
                )}
              >
                {formatSeverityLabel(first.severity)}
              </span>{' '}
              {group.length === 1 && (
                <time className="font-medium text-slate-600 tabular-nums">
                  {formatClock(first.occurredAt)}
                </time>
              )}
            </summary>
            <ul className="divide-y divide-slate-200 border-t border-slate-200 pb-1">
              {group.map((alert) => (
                <li
                  data-severity={alert.severity}
                  key={alertKey(alert)}
                  className="py-1.5 break-words text-slate-700"
                >
                  {group.length > 1 && (
                    <time className="mr-1.5 font-semibold text-[#1C4D8D] tabular-nums">
                      {formatClock(alert.occurredAt)}
                    </time>
                  )}{' '}
                  {alert.details}
                </li>
              ))}
            </ul>
          </details>
        )
      })}
    </section>
  )
}
