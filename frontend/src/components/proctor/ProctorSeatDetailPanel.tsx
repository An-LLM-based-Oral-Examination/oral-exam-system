import {
  Camera,
  Clock3,
  FileText,
  Laptop,
  ShieldAlert,
  UserCheck,
  UserX,
} from 'lucide-react'
import { Button } from '@/components/common/Button'
import { eoUi } from '@/components/examination-officer/eoUi'
import { cn } from '@/lib/utils'
import type { ExamAntiCheatLog } from '@/types/officialExam.types'
import type { ProctorSeatItem } from '@/types/proctor.types'
import {
  NON_EDITABLE_ATTENDANCE_STATUSES,
  attendanceStatusMeta,
  formatClock,
  formatDeviceShort,
  formatEventTypeLabel,
  formatSeverityLabel,
  severityChipClass,
} from './proctorUi'

export function SeatIdentity({
  seat,
  heading = false,
}: {
  seat: ProctorSeatItem
  heading?: boolean
}) {
  const Name = heading ? 'h2' : 'p'

  return (
    <div className="flex min-w-0 items-center gap-3">
      <span
        aria-label={`Ghế số ${seat.seatNumber}`}
        className="grid size-10 shrink-0 place-items-center rounded-xl border border-[#B8CDE3] bg-[#EDF5FD] font-mono text-xs font-semibold text-[#154580] tabular-nums"
      >
        #{String(seat.seatNumber).padStart(2, '0')}
      </span>
      <div className="min-w-0">
        <Name className="text-[15px] leading-snug font-bold break-words text-[#0F2854]">
          {seat.fullName || seat.studentCode || 'Thí sinh'}
        </Name>
        {seat.studentCode && seat.studentCode !== seat.fullName ? (
          <p className="mt-0.5 font-mono text-xs font-semibold break-all text-[#1C4D8D]">
            {seat.studentCode}
          </p>
        ) : null}
      </div>
    </div>
  )
}

interface ProctorSeatDetailPanelProps {
  seat: ProctorSeatItem
  inSheet: boolean
  canRecordAttendance: boolean
  busy: boolean
  violationCount: number
  alerts: ExamAntiCheatLog[]
  onMarkAttendance: (seat: ProctorSeatItem, present: boolean) => void
  onOpenViolation: () => void
  onOpenDirectVerification: (seat: ProctorSeatItem) => void
  onOpenPhoto: (seat: ProctorSeatItem) => void
}

export function ProctorSeatDetailPanel({
  seat,
  inSheet,
  canRecordAttendance,
  busy,
  violationCount,
  alerts,
  onMarkAttendance,
  onOpenViolation,
  onOpenDirectVerification,
  onOpenPhoto,
}: ProctorSeatDetailPanelProps) {
  const seatStatusUpper = (seat.status ?? '').trim().toUpperCase()
  const isSeatAttendanceLocked =
    seat.isSuspended || NON_EDITABLE_ATTENDANCE_STATUSES.has(seatStatusUpper)
  const canMarkPresent = !busy && !seat.isCheckedIn && !isSeatAttendanceLocked
  const canUndoCheckIn =
    !busy &&
    seat.isCheckedIn &&
    !seat.isSuspended &&
    seatStatusUpper === 'IN_PROGRESS' &&
    !seat.examStartedAt &&
    !seat.submittedAt &&
    !seat.deviceId &&
    !(seat.deviceUnlockCount && seat.deviceUnlockCount > 0)
  const statusMeta = attendanceStatusMeta(seat)

  return (
    <>
      {!inSheet ? (
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2.5 border-b border-[#D5E1EE] bg-[#F8FAFD] px-4 py-3.5">
          <SeatIdentity seat={seat} heading />
          <div className="flex flex-wrap items-center gap-1.5">
            <span className={statusMeta.chip}>{statusMeta.label}</span>
            {violationCount > 0 ? (
              <span className={eoUi.pillDanger}>
                <ShieldAlert className="size-3.5 shrink-0" aria-hidden="true" />
                {violationCount} vi phạm
              </span>
            ) : null}
          </div>
        </div>
      ) : null}

      <div
        className={cn(
          'flex min-h-0 flex-1 flex-col gap-3',
          inSheet ? 'p-3.5' : 'overflow-y-auto p-4',
        )}
      >
        {inSheet ? (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#C2D3E6] bg-[#F8FAFD] px-3 py-2.5">
            <SeatIdentity seat={seat} />
            <div className="flex flex-wrap items-center gap-1.5">
              <span className={statusMeta.chip}>{statusMeta.label}</span>
              {violationCount > 0 ? (
                <span className={eoUi.pillDanger}>
                  <ShieldAlert className="size-3.5 shrink-0" aria-hidden="true" />
                  {violationCount} vi phạm
                </span>
              ) : null}
            </div>
          </div>
        ) : null}

        {seat.directCheckInVerificationStatus === 'PENDING' ? (
          <div className="shrink-0 rounded-xl border border-[#E3A93E] bg-[#FFFBF0] p-3 text-xs text-[#7A4400]">
            <p className="font-semibold text-[#7A4400]">Cần đối chiếu trực tiếp</p>
            <p className="mt-1 text-[#8B4B03]">
              Lý do: {seat.directCheckInVerificationReason || 'Camera không khả dụng'}
            </p>
            <Button
              type="button"
              className="mt-2.5 min-h-10 bg-[#1C4D8D] shadow-none hover:bg-[#143B6E] hover:shadow-none"
              disabled={!canRecordAttendance || busy}
              onClick={() => onOpenDirectVerification(seat)}
            >
              <UserCheck className="size-4 shrink-0" aria-hidden="true" />
              Xác nhận đã đối chiếu
            </Button>
          </div>
        ) : null}

        {seat.directCheckInVerificationStatus === 'CONFIRMED' ? (
          <div className="shrink-0 rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-800">
            <p className="font-semibold">
              Đã xác nhận đối chiếu trực tiếp lúc{' '}
              {formatClock(seat.directCheckInVerificationConfirmedAtUtc ?? null)}.
            </p>
            {seat.directCheckInVerificationNote ? (
              <p className="mt-1 text-emerald-900">
                Ghi chú: {seat.directCheckInVerificationNote}
              </p>
            ) : null}
          </div>
        ) : null}

        {seat.hasCheckInPhoto && seat.ticketId ? (
          <Button
            type="button"
            variant="outline"
            onClick={() => onOpenPhoto(seat)}
            className="min-h-10 w-full shrink-0 border-[1.5px] border-[#5C8CC0]"
          >
            <Camera className="size-4 shrink-0" aria-hidden="true" />
            Xem ảnh điểm danh
          </Button>
        ) : null}

        <dl className="grid shrink-0 grid-cols-2 gap-2.5 rounded-xl border border-[#C8D8E8] bg-[#F8FAFD] p-3">
          <div className="col-span-2 min-w-0">
            <dt className="text-[11px] font-semibold text-[#3A5A80]">Mã đề</dt>
            <dd className="mt-1 flex items-start gap-2 rounded-lg border border-[#B5CFE8] bg-white px-2.5 py-1.5 text-xs font-semibold text-[#0F2854]">
              <FileText className="mt-0.5 size-3.5 shrink-0 text-[#1C4D8D]" aria-hidden="true" />
              <span className="min-w-0 font-mono leading-relaxed break-words [overflow-wrap:break-word]">
                {seat.examCode || seat.setCode || '—'}
              </span>
            </dd>
          </div>

          <div className="col-span-2 min-w-0">
            <dt className="text-[11px] font-semibold text-[#3A5A80]">Thiết bị</dt>
            <dd
              className="mt-1 flex items-center gap-2 rounded-lg border border-[#C6DAEE] bg-white/90 px-2.5 py-1.5 text-xs font-semibold text-[#0F2854]"
              title={seat.deviceId ?? undefined}
            >
              <Laptop className="size-3.5 shrink-0 text-[#1C4D8D]" aria-hidden="true" />
              <span
                className={cn(
                  'min-w-0 truncate',
                  seat.deviceId ? 'font-mono text-[#0F2854]' : 'font-medium text-[#3A5A80]',
                )}
              >
                {formatDeviceShort(seat.deviceId)}
              </span>
            </dd>
          </div>

          <div className="min-w-0 rounded-lg border border-[#C6DAEE] bg-white/90 px-2.5 py-2">
            <dt className="text-[11px] font-semibold text-[#3A5A80]">Điểm danh</dt>
            <dd className="mt-0.5 flex items-center gap-1.5 text-xs font-bold text-[#0F2854] tabular-nums">
              <Clock3 className="size-3.5 shrink-0 text-[#1C4D8D]" aria-hidden="true" />
              {formatClock(seat.checkedInAt)}
            </dd>
          </div>

          <div className="min-w-0 rounded-lg border border-[#C6DAEE] bg-white/90 px-2.5 py-2">
            <dt className="text-[11px] font-semibold text-[#3A5A80]">Nộp bài</dt>
            <dd className="mt-0.5 flex items-center gap-1.5 text-xs font-bold text-[#0F2854] tabular-nums">
              <Clock3 className="size-3.5 shrink-0 text-[#1C4D8D]" aria-hidden="true" />
              {formatClock(seat.submittedAt)}
            </dd>
          </div>
        </dl>

        {seat.suspensionReason ? (
          <p className="shrink-0 rounded-xl border-[1.5px] border-rose-300 bg-rose-50 px-3 py-2 text-xs font-semibold text-[#A61C34]">
            Đình chỉ thi (0đ): {seat.suspensionReason}
          </p>
        ) : null}

        {canRecordAttendance && seat.ticketId && !seat.isCheckedIn ? (
          <div className="shrink-0 space-y-2">
            <div className="grid grid-cols-2 gap-2.5">
              <Button
                type="button"
                disabled={!canMarkPresent}
                title={
                  isSeatAttendanceLocked
                    ? 'Vé thi đã nộp bài hoặc bị khóa, không thể điểm danh.'
                    : undefined
                }
                onClick={() => onMarkAttendance(seat, true)}
                className="min-h-11 bg-[#1C4D8D] px-3 shadow-none hover:bg-[#143B6E] hover:shadow-none"
              >
                <UserCheck className="size-4 shrink-0" aria-hidden="true" />
                Có mặt
              </Button>
              <Button
                type="button"
                variant="danger"
                disabled={!canMarkPresent}
                title={
                  isSeatAttendanceLocked
                    ? 'Vé thi đã nộp bài hoặc bị khóa, không thể báo vắng.'
                    : undefined
                }
                onClick={() => onMarkAttendance(seat, false)}
                className="min-h-11 border-[1.5px] px-3"
              >
                <UserX className="size-4 shrink-0" aria-hidden="true" />
                Báo vắng
              </Button>
            </div>
            {isSeatAttendanceLocked ? (
              <p className="rounded-xl border border-[#E3A93E] bg-[#FFF8E6] px-3 py-2 text-xs font-semibold text-[#8B4B03]">
                Vé đã nộp/khóa — không thể điểm danh.
              </p>
            ) : null}
          </div>
        ) : null}

        {canRecordAttendance && seat.ticketId && seat.isCheckedIn ? (
          <div className="shrink-0 space-y-2">
            {canUndoCheckIn ? (
              <Button
                type="button"
                variant="outline"
                disabled={busy}
                onClick={() => onMarkAttendance(seat, false)}
                className="min-h-10 w-full border-[1.5px] text-xs"
              >
                <UserX className="size-4 shrink-0" aria-hidden="true" />
                Hoàn tác điểm danh (chuyển về chưa vào phòng)
              </Button>
            ) : null}
            <Button
              type="button"
              variant="danger"
              disabled={busy}
              onClick={onOpenViolation}
              className="min-h-11 w-full shrink-0 border-[1.5px]"
            >
              <ShieldAlert className="size-4 shrink-0" aria-hidden="true" />
              Báo cáo vi phạm
            </Button>
          </div>
        ) : null}

        <section
          className={cn(
            'flex flex-col overflow-hidden rounded-xl border',
            alerts.length > 0 ? 'border-[#E3A93E] bg-white' : 'shrink-0 border-[#C8D8E8] bg-[#F8FAFD]',
          )}
          aria-label="Cảnh báo của thí sinh"
        >
          <div
            className={cn(
              'flex shrink-0 items-center justify-between gap-2 px-3 py-2',
              alerts.length > 0
                ? 'border-b border-[#E3A93E]/75 bg-[#FDEEC9] text-[#7A4400]'
                : 'text-[#0F2854]',
            )}
          >
            <h3 className="flex items-center gap-2 text-xs font-bold sm:text-sm">
              <ShieldAlert className="size-4 shrink-0" aria-hidden="true" />
              Cảnh báo giám sát
            </h3>
            <span className={alerts.length > 0 ? eoUi.pillDanger : eoUi.pillNeutral}>
              {alerts.length}
            </span>
          </div>

          {alerts.length > 0 ? (
            <ul
              key={seat.ticketId ?? seat.seatNumber}
              aria-label="Danh sách cảnh báo"
              tabIndex={0}
              className="max-h-60 divide-y divide-[#EADABA] overflow-y-auto bg-white focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[#1C4D8D]"
            >
              {alerts.map((alert) => (
                <li
                  key={alert.clientEventId || alert.id}
                  data-severity={alert.severity?.trim().toUpperCase()}
                  className="space-y-1 px-3 py-2 data-[severity=CRITICAL]:bg-[#FFF2F5] data-[severity=HIGH]:bg-[#FFFBF0]"
                >
                  <div className="flex items-start justify-between gap-2">
                    <p className="min-w-0 text-xs font-bold break-words text-[#0F2854]">
                      {formatEventTypeLabel(alert.eventType)}
                    </p>
                    <span
                      className={cn(
                        'inline-flex shrink-0 items-center rounded-full border px-2 py-0.5 text-[10.5px] font-semibold',
                        severityChipClass(alert.severity),
                      )}
                    >
                      {formatSeverityLabel(alert.severity)}
                    </span>
                  </div>
                  <div className="flex items-baseline justify-between gap-2">
                    {alert.details ? (
                      <p className="min-w-0 text-xs leading-snug break-words text-[#1E3A5F]">
                        {alert.details}
                      </p>
                    ) : null}
                    <time
                      dateTime={alert.occurredAt}
                      className="ml-auto shrink-0 text-[11px] font-medium text-[#3A5A80] tabular-nums"
                    >
                      {formatClock(alert.occurredAt)}
                    </time>
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <p className="px-3 pb-2.5 text-xs text-[#3A5A80]">
              Chưa có cảnh báo cho thí sinh này.
            </p>
          )}
        </section>
      </div>
    </>
  )
}
