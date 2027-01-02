import { revealLog } from '@/components/official-exams/room/revealLog'
import {
  Ban,
  Camera,
  CheckCircle2,
  KeyRound,
  Laptop,
  ArrowLeftRight,
  LogOut,
  RotateCcw,
  ShieldAlert,
} from 'lucide-react'
import type { ProctorSeatItem } from '@/types/proctor.types'
import type { ExamAntiCheatLog } from '@/types/officialExam.types'
import type { RecoveryBlock } from '@/components/official-exams/ExamRecoveryPanel'
import {
  StudentHeader,
  MonitoringEventList,
} from '@/components/official-exams/room/StudentInspector'
import { cn } from '@/lib/utils'
import { requiresOfficerReview } from '@/lib/examRecoveryRules'
import { eoUi } from './eoUi'
import { formatSuspensionReason } from './eoFormatters'
import type { officerDeviceActions, officerSeatStatus } from './officerSeatStatus'

type Props = {
  seat: ProctorSeatItem
  view: ReturnType<typeof officerSeatStatus>
  logs: ExamAntiCheatLog[]
  recovery?: RecoveryBlock
  actions?: ReturnType<typeof officerDeviceActions>
  checkingProposal: boolean
  onIssue: () => void
  onPhoto?: () => void
  onUnlock: (requireDeviceChange: boolean) => void
  onEmergencyExit?: () => void
  onDiscipline?: () => void
  onUnsuspend?: () => void
}

export function OfficerSeatDetail({
  seat,
  view,
  logs,
  recovery,
  actions,
  checkingProposal,
  onIssue,
  onPhoto,
  onUnlock,
  onEmergencyExit,
  onDiscipline,
  onUnsuspend,
}: Props) {
  const id = seat.ticketId ?? ''
  const row = recovery?.tickets?.get(id)
  const proposal = view.icon === 'proposal'
  const requests = row?.incidents.filter((item) => requiresOfficerReview(item.status)) ?? []
  const interruption = requests.length === 1 && requests[0].kind === 'SESSION_INTERRUPTED'
  const forwarded = view.icon === 'technical' || !!recovery?.forwarded?.has(id)
  const hasHistory =
    !!row?.incidents.length || recovery?.attention?.has(id) || recovery?.pending?.has(id)
  const reason = seat.isSuspended && formatSuspensionReason(seat.suspensionReason)
  const showCheckIn = seat.isCheckedIn && !view.flags.absent && view.meta.label !== 'Đã điểm danh'
  const summary = 'cursor-pointer py-3 text-sm font-semibold text-[#1C4D8D] hover:text-blue-950'
  const secondary = cn(eoUi.btnOutline, 'w-full justify-start text-xs')
  const showRisk =
    row?.hasUnresolvedRisk && !view.flags.suspended && !view.flags.received && !view.flags.absent

  return (
    <div className="exam-enter flex flex-col lg:max-h-[calc(100dvh-6.5rem)]">
      <StudentHeader selectedSeat={seat} statusMeta={view.meta} />
      <div onClick={event => revealLog(event.currentTarget, event.target)} className="proctor-seat-detail min-h-0 space-y-3 overflow-y-auto p-3 text-sm text-blue-950 empty:hidden">
        {(showCheckIn || onPhoto) && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50 p-2.5">
            {showCheckIn && (
              <span className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-700">
                <CheckCircle2 className="size-4 text-emerald-700" /> Đã điểm danh
              </span>
            )}
            {onPhoto && (
              <button
                type="button"
                className={cn(eoUi.btnOutline, 'h-8 px-2.5 text-xs')}
                onClick={onPhoto}
              >
                <Camera className="size-3.5" /> Xem ảnh điểm danh
              </button>
            )}
          </div>
        )}
        {reason && (
          <p className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm break-words text-rose-900">
            {reason}
          </p>
        )}
        {showRisk && (
          <p
            role="alert"
            className="rounded-lg bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-900"
          >
            Có cảnh báo nghiêm trọng chưa xử lý
          </p>
        )}
        {proposal && onDiscipline && (
          <button
            type="button"
            className={cn(eoUi.btnPrimary, 'w-full text-sm')}
            onClick={onDiscipline}
            disabled={checkingProposal}
          >
            <ShieldAlert className="size-4" /> Xem đề nghị đình chỉ
          </button>
        )}
        {forwarded && (
          <button
            type="button"
            className={cn(proposal ? eoUi.btnOutline : eoUi.btnPrimary, 'w-full text-sm')}
            onClick={onIssue}
          >
            {interruption ? 'Xem yêu cầu thi tiếp' : 'Xem yêu cầu chờ duyệt'}
          </button>
        )}
        {onUnsuspend && (
          <button
            type="button"
            className={cn(eoUi.btnOutline, 'w-full text-sm')}
            onClick={onUnsuspend}
          >
            <RotateCcw className="size-4" /> Gỡ đình chỉ
          </button>
        )}
        <div className="divide-y divide-slate-200 overflow-hidden rounded-xl border border-slate-200 empty:hidden [&>details]:px-3 [&>details[open]]:pb-3">
          {logs.length > 0 && (
            <details>
              <summary className={summary}>Nhật ký giám sát</summary>
              <div className="[&_h3]:sr-only">
                <MonitoringEventList logs={logs} />
              </div>
            </details>
          )}
          {!forwarded && hasHistory && (
            <button
              type="button"
              className="w-full px-3 py-3 text-left text-sm font-semibold text-blue-800 hover:bg-sky-50"
              onClick={onIssue}
            >
              Xem sự cố và đối soát
            </button>
          )}
          {seat.deviceId && (
            <details>
              <summary className={summary}>Thiết bị</summary>
              <div className="grid gap-2">
                <p className="flex items-center gap-1.5 font-mono text-xs break-all text-slate-600">
                  <Laptop className="size-4 shrink-0" />
                  {seat.deviceId}
                </p>
                {actions?.message && <p className="rounded-lg bg-amber-50 px-2 py-1.5 text-xs text-amber-900">{actions.message}</p>}
                {actions?.canShowUnlock && (
                  <button
                    type="button"
                    disabled={actions.unlockDisabled}
                    onClick={() => onUnlock(false)}
                    className={secondary}
                  >
                    <KeyRound className="size-3.5" /> Mở khóa máy
                  </button>
                )}
                {actions && (
                  <button
                    type="button"
                    disabled={actions.changeDisabled}
                    onClick={() => onUnlock(true)}
                    className={secondary}
                  >
                    <ArrowLeftRight className="size-3.5" /> Đổi máy thi
                  </button>
                )}
                {onEmergencyExit && (
                  <button type="button" onClick={onEmergencyExit} className={secondary}>
                    <LogOut className="size-3.5" /> Cấp mã thoát khẩn cấp
                  </button>
                )}
              </div>
            </details>
          )}
          {onDiscipline && !proposal && (
            <details>
              <summary className={summary}>Kỷ luật phòng thi</summary>
              <button
                type="button"
                className={cn(eoUi.btnDangerSoft, 'w-full text-xs')}
                onClick={onDiscipline}
                disabled={checkingProposal}
              >
                <Ban className="size-3.5" /> Đình chỉ thi
              </button>
            </details>
          )}
        </div>
      </div>
    </div>
  )
}
