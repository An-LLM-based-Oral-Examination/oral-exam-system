import { decideIncident } from '@/services/examRecovery.service'
import { useState } from 'react'
import { ArrowLeft, ChevronRight, ClipboardCheck } from 'lucide-react'
import { DialogFooter, FormDialog } from '@/design/overlays'
import { officialExamService } from '@/services/officialExam.service'
import type { ShiftOverviewStudent } from '@/types/officialExam.types'
import { eoUi } from './eoUi'

type Props = { students: ShiftOverviewStudent[]; room: string; reload: () => Promise<void> }

export function OfficerReconciliation({ students, room, reload }: Props) {
  const [selected, select] = useState('')
  const pending = students.filter((s) => s.reconciliation)
  const student = pending.find((s) => s.ticketId === selected)
  if (!pending.length) return null
  return (
    <>
      <details className="exam-enter rounded-2xl border border-[#9EB7D2] bg-white text-sm text-[#0F2854] shadow-sm">
        <summary className="flex items-center rounded-2xl bg-[#F4FBFD] px-4 py-3 font-bold text-[#1C4D8D]">
          Cần đối soát ({pending.length})
        </summary>
        <div className="divide-y divide-slate-200 px-3">
          {pending.map((s) => (
            <button
              key={s.ticketId}
              type="button"
              className="flex w-full items-center gap-3 px-1 py-3 text-left hover:bg-sky-50"
              aria-haspopup="dialog"
              onClick={() => select(s.ticketId)}
            >
              <span className="shrink-0 rounded-lg bg-blue-50 px-2 py-1 font-bold text-[#1C4D8D]">
                #{String(s.seatNumber).padStart(2, '0')}
              </span>
              <span className="flex min-w-0 flex-1 flex-wrap items-center justify-between gap-x-3 gap-y-1">
                <span>
                  <strong>{s.fullName}</strong>{' '}
                  <span className="text-xs text-slate-600">{s.studentCode}</span>
                </span>
                <span className="text-xs font-medium text-slate-700">
                  {s.reconciliation?.cause}
                </span>
              </span>
              <ChevronRight className="size-4 shrink-0 text-[#1C4D8D]" aria-hidden="true" />
            </button>
          ))}
        </div>
      </details>
      {student && student.reconciliation && (
        <Review
          key={JSON.stringify([selected, student.reconciliation])}
          student={student}
          room={room}
          reload={reload}
          close={() => select('')}
        />
      )}
    </>
  )
}

function Review({
  student,
  room,
  reload,
  close,
}: Omit<Props, 'students'> & { student: ShiftOverviewStudent; close: () => void }) {
  const [reason, setReason] = useState('')
  const [checked, setChecked] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(false)
  const info = student.reconciliation!
  const [action, choose] = useState<'ALLOW_LATE' | 'REJECT' | null>(null)
  async function decide() {
    if (busy || !action || !info.deliveryIncidentId || !reason.trim()) return
    setBusy(true)
    try {
      await decideIncident(info.deliveryIncidentId, action, reason.trim())
      close()
    } catch {
      setError(true)
    } finally {
      await reload()
      setBusy(false)
    }
  }
  const empty = info.decision === 'CONFIRM_NO_DATA'
  const allowed =
    info.decision === 'GRADE_AS_IS' || (empty && checked && reason.trim().length >= 15)
  async function resolve() {
    if (busy || !allowed || !info.decision) return
    setBusy(true)
    try {
      await officialExamService.resolveOfficerReconciliation(
        student.ticketId,
        info.decision,
        reason.trim(),
        checked,
      )
      close()
    } catch {
      setError(true)
    } finally {
      await reload()
      setBusy(false)
    }
  }
  return (
    <FormDialog
      open
      align="center"
      variant="calm"
      size="md"
      icon={ClipboardCheck}
      title="Đối soát bài thi"
      busy={busy}
      onClose={close}
      footer={
        <DialogFooter variant="calm">
          <button
            type="button"
            className={eoUi.btnOutline}
            disabled={busy}
            onClick={
              action
                ? () => {
                    choose(null)
                    setReason('')
                    setError(false)
                  }
                : close
            }
          >
            {action ? (
              <>
                <ArrowLeft aria-hidden="true" className="size-4" /> Quay lại
              </>
            ) : (
              'Đóng'
            )}
          </button>
          {info.deliveryStatus &&
            info.deliveryIncidentId &&
            (action ? (
              <button
                type="button"
                className={action === 'REJECT' ? eoUi.btnDangerSoft : eoUi.btnPrimary}
                disabled={busy || !reason.trim()}
                onClick={decide}
              >
                Xác nhận
              </button>
            ) : (
              <>
                <button type="button" className={eoUi.btnOutline} onClick={() => choose('REJECT')}>
                  Kết thúc yêu cầu
                </button>
                {info.deliveryStatus === 'PENDING' && (
                  <button
                    type="button"
                    className={eoUi.btnPrimary}
                    onClick={() => choose('ALLOW_LATE')}
                  >
                    Cho phép gửi bản đã khóa
                  </button>
                )}
              </>
            ))}
          {!info.deliveryStatus && info.decision && (
            <button
              type="button"
              className={empty ? eoUi.btnDangerSoft : eoUi.btnPrimary}
              disabled={busy || !allowed}
              onClick={resolve}
            >
              {empty ? 'Xác nhận 0 điểm toàn bài' : 'Chấm theo dữ liệu hiện có'}
            </button>
          )}
        </DialogFooter>
      }
    >
      <div className="space-y-3 text-sm text-[#0F2854]">
        <div className="overflow-hidden rounded-xl border border-slate-200">
          <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
            <div>
              <strong className="text-base">{student.fullName}</strong>
              <p className="text-xs text-slate-600">
                {student.studentCode} · {room} · Ghế {student.seatNumber}
              </p>
            </div>
            {info.deliveryStatus && (
              <span className={eoUi.pillBrand}>
                {info.deliveryStatus === 'APPROVED'
                  ? 'Đang chờ đồng bộ'
                  : 'Có bản đã khóa trên thiết bị'}
              </span>
            )}
          </div>
          <p className="border-t border-slate-200 bg-slate-50 px-4 py-2.5 font-semibold">
            {info.cause}
          </p>
        </div>
        {info.verification && info.verification.trim() !== info.cause?.trim() && (
          <div className="space-y-1 rounded-xl border border-slate-200 px-4 py-3">
            <strong>Xác minh của Giám thị</strong>
            <p className="break-words">{info.verification}</p>
          </div>
        )}
        {(info.reportedAt.length > 0 || info.received != null || info.missing != null) && (
          <details className="rounded-xl border border-slate-200 px-4 text-xs leading-6 text-slate-600 open:pb-2">
            <summary className="py-2 text-sm font-semibold text-[#1C4D8D]">
              Nhật ký hệ thống
            </summary>
            <p>
              Đã nhận {info.received ?? '—'} · Còn thiếu {info.missing ?? '—'}
            </p>
            {Array.from(new Set(info.reportedAt)).map((at, i) => (
              <p key={i}>Ghi nhận lúc {new Date(at).toLocaleTimeString('vi-VN')}</p>
            ))}
          </details>
        )}
        {info.deliveryStatus ? (
          action && (
            <label className="exam-enter grid gap-2 font-semibold">
              {action === 'REJECT' ? 'Lý do kết thúc yêu cầu' : 'Lý do cho phép gửi bản đã khóa'}
              <textarea
                rows={3}
                className="w-full resize-none rounded-xl border border-[#9EB7D2] bg-white p-3 font-normal focus:border-blue-700"
                maxLength={500}
                value={reason}
                onChange={(event) => setReason(event.target.value)}
              />
            </label>
          )
        ) : info.decision ? (
          <>
            {empty && (
              <label className="flex cursor-pointer items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 p-3 text-rose-900">
                <input
                  type="checkbox"
                  checked={checked}
                  onChange={(event) => setChecked(event.target.checked)}
                />
                Đã kiểm tra khả năng khôi phục và xác nhận không còn dữ liệu để chấm.
              </label>
            )}
            <label className="grid gap-1">
              {empty ? 'Lý do (15–500 ký tự)' : 'Ghi chú (tùy chọn)'}
              <textarea
                rows={3}
                className="w-full resize-none rounded-xl border border-[#9EB7D2] bg-white p-3 font-normal focus:border-blue-700"
                maxLength={500}
                required={empty}
                value={reason}
                onChange={(event) => setReason(event.target.value)}
              />
            </label>
          </>
        ) : (
          <p>Chưa đủ điều kiện xác nhận đối soát.</p>
        )}
        {error && <p role="alert">Chưa xác nhận được kết quả. Vui lòng kiểm tra lại hồ sơ.</p>}
      </div>
    </FormDialog>
  )
}
