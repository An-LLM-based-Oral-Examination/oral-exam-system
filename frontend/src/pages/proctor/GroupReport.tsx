import { reportGroup } from '@/services/incidentCenter.service'
import { useState } from 'react'
import { Users } from 'lucide-react'
import { Button } from '@/components/common/Button'
import { TextareaField } from '@/components/common/TextareaField'
import { FormDialog, DialogFooter } from '@/design/overlays'
import { userMessage } from '@/lib/userMessage'
import type { RecoveryTicket } from '@/services/examRecovery.service'
import type { ProctorSeatItem } from '@/types/proctor.types'
import { canReportIssue } from './canReportIssue'

type Participant = ProctorSeatItem & { ticketId: string }
type Props = {
  shiftId: string
  room: string
  seats: ProctorSeatItem[]
  tickets?: Map<string, RecoveryTicket>
  onSent: () => void
}
export function GroupReport({ shiftId, room, seats, tickets, onSent }: Props) {
  const [open, setOpen] = useState(false)
  const [selection, setSelection] = useState<string[]>([])
  const [reason, setReason] = useState('')
  const [error, setError] = useState('')
  const [pending, setPending] = useState(false)
  const [results, setResults] = useState<{ seat: Participant; message: string; ok: boolean }[]>()
  const eligible = seats.filter(
    (s): s is Participant =>
      !!s.ticketId && !!s.examStartedAt && canReportIssue(s, tickets?.get(s.ticketId)),
  )
  const selected = eligible.filter((s) => selection.includes(s.ticketId))
  const changed = selected.length !== selection.length
  const disabled = pending || changed || selected.length < 2 || !reason.trim()
  function close() {
    if (pending) return
    setOpen(false)
    setSelection([])
    setResults(undefined)
    setReason('')
    setError('')
  }
  async function submit() {
    if (disabled || results) return
    setPending(true)
    setError('')
    try {
      const data = await reportGroup(
        shiftId,
        selected.map((s) => s.ticketId),
        reason.trim(),
      )
      const byTicket = new Map(data.map((result) => [result.id, result]))
      setResults(
        selected.map((seat) => {
          const result = byTicket.get(seat.ticketId)
          const message = result?.ok
            ? 'Đã chuyển Khảo thí'
            : !result
              ? 'Chưa rõ kết quả'
              : result.error === 'FORBIDDEN'
                ? 'Không có quyền báo cáo'
                : result.error === 'INCIDENT_NOT_OPEN'
                  ? 'Phiên đã thay đổi'
                  : 'Chưa chuyển được. Kiểm tra lại ghế.'
          return { seat, message, ok: !!result?.ok }
        }),
      )
      onSent()
    } catch (e) {
      setError(
        userMessage(
          e,
          'Chưa xác nhận được kết quả. Hãy làm mới và kiểm tra từng ghế trước khi gửi lại.',
        ),
      )
      onSent()
    } finally {
      setPending(false)
    }
  }
  return (
    <>
      <Button variant="outline" type="button" onClick={() => setOpen(true)}>
        <Users className="size-4" />
        Báo cáo sự cố chung
      </Button>
      <FormDialog
        open={open}
        title="Báo cáo sự cố chung"
        icon={Users}
        size="xl"
        variant="calm"
        onClose={close}
        busy={pending}
        footer={
          <DialogFooter variant="calm">
            <Button type="button" variant="outline" disabled={pending} onClick={close}>
              {results ? 'Đóng' : 'Hủy'}
            </Button>
            {!results && (
              <Button type="button" disabled={disabled} onClick={() => void submit()}>
                {pending ? 'Đang gửi…' : 'Chuyển Khảo thí (' + selected.length + ')'}
              </Button>
            )}
          </DialogFooter>
        }
      >
        <div className="space-y-3 text-sm text-blue-950">
          <h3 className="font-bold">{room}</h3>
          {results ? (
            <div role="status">
              <p className="font-semibold">
                Đã chuyển {results.filter((r) => r.ok).length}/{results.length} yêu cầu
              </p>
              <ul className="mt-2 divide-y divide-slate-200">
                {results.map(({ seat, message, ok }) => (
                  <li key={seat.ticketId} className="flex justify-between gap-3 py-2">
                    <span>
                      #{seat.seatNumber} · {seat.fullName}
                    </span>
                    <span className={ok ? 'text-emerald-800' : 'text-rose-800'}>{message}</span>
                  </li>
                ))}
              </ul>
            </div>
          ) : (
            <>
              <p className="rounded-lg bg-amber-50 p-3 text-amber-900">
                Chỉ chọn sinh viên đã xác minh gặp cùng sự cố. Các phiên được chuyển thành công sẽ
                tạm khóa để chờ Khảo thí duyệt.
              </p>
              {!tickets ? (
                <p>Chưa có thông tin phiên thi. Hãy làm mới phòng thi.</p>
              ) : eligible.length < 2 ? (
                <p className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-slate-700">
                  Báo cáo sự cố chung yêu cầu ít nhất 2 sinh viên đủ điều kiện. Nếu chỉ có 1 sinh
                  viên gặp sự cố, hãy báo cáo riêng tại từng ghế.
                </p>
              ) : (
                <>
                  <div className="flex items-center justify-between">
                    <strong>
                      Đã chọn {selected.length}/{eligible.length} ghế đủ điều kiện
                    </strong>
                    <button
                      className="font-semibold text-blue-800 underline"
                      type="button"
                      disabled={pending}
                      onClick={() =>
                        setSelection(
                          selected.length === eligible.length
                            ? []
                            : eligible.map((s) => s.ticketId),
                        )
                      }
                    >
                      {selected.length === eligible.length ? 'Bỏ chọn tất cả' : 'Chọn tất cả'}
                    </button>
                  </div>
                  <div className="grid max-h-[33dvh] gap-1 overflow-y-auto sm:grid-cols-2">
                    {eligible.map((seat) => (
                      <label
                        key={seat.ticketId}
                        className="flex cursor-pointer items-center gap-2 rounded-lg border border-slate-200 p-2 has-checked:border-blue-600 has-checked:bg-blue-50"
                      >
                        <input
                          type="checkbox"
                          disabled={pending}
                          checked={selection.includes(seat.ticketId)}
                          onChange={(e) =>
                            setSelection(
                              e.target.checked
                                ? [...selection, seat.ticketId]
                                : selection.filter((t) => t !== seat.ticketId),
                            )
                          }
                        />
                        <span className="font-semibold">#{seat.seatNumber}</span>
                        <span className="min-w-0">
                          <span className="block truncate">{seat.fullName}</span>
                          <span className="text-xs text-slate-600">{seat.studentCode}</span>
                        </span>
                      </label>
                    ))}
                  </div>
                  {selected.length < 2 && (
                    <p className="text-xs text-slate-600">
                      Báo cáo sự cố chung cần chọn ít nhất 2 sinh viên. Nếu chỉ có 1 sinh viên gặp
                      sự cố, hãy báo cáo riêng tại từng ghế.
                    </p>
                  )}
                  {changed && (
                    <p role="alert">
                      Danh sách ghế đã thay đổi.{' '}
                      <button
                        className="underline"
                        disabled={pending}
                        type="button"
                        onClick={() => setSelection([])}
                      >
                        Chọn lại
                      </button>
                    </p>
                  )}
                  <TextareaField
                    label="Nội dung xác minh chung"
                    required
                    rows={2}
                    maxLength={500}
                    disabled={pending}
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                  />
                </>
              )}
              {error && (
                <p role="alert" className="text-rose-800">
                  {error}
                </p>
              )}
            </>
          )}
        </div>
      </FormDialog>
    </>
  )
}
