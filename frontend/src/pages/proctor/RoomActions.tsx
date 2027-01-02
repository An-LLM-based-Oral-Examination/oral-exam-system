import { canReportIssue } from './canReportIssue'
import { useState } from 'react'
import { Button } from '@/components/common/Button'
import { TextareaField } from '@/components/common/TextareaField'
import { toast } from '@/components/common/toastStore'
import { FormDialog, DialogFooter } from '@/design/overlays'
import { userMessage } from '@/lib/userMessage'
import {
  decideIncident,
  reportInterruption,
  type RecoveryTicket,
} from '@/services/examRecovery.service'
import type { ProctorSeatItem } from '@/types/proctor.types'
import { LifeBuoy } from 'lucide-react'

const categories = [
  'Ứng dụng bị đóng',
  'Mất kết nối',
  'Sự cố micro',
  'Sự cố camera',
  'Sự cố máy tính',
  'Sự cố khác',
]
export function ReportIssue({
  row,
  seat,
  shiftId,
  nested,
  onSent,
}: {
  row: RecoveryTicket
  seat: ProctorSeatItem
  shiftId: string
  nested: boolean
  onSent: () => void
}) {
  const [open, setOpen] = useState(false)
  const [category, setCategory] = useState(categories[0])
  const [note, setNote] = useState('')
  const [pending, setPending] = useState(false)
  const [sent, setSent] = useState(false)
  const detected = row.incidents.find(
    (i) => i.kind === 'SESSION_INTERRUPTED' && i.status === 'OPEN',
  )
  if (!canReportIssue(seat, row)) return null
  const close = () => {
    setOpen(false)
    setNote('')
    setCategory(categories[0])
  }
  async function send() {
    if (pending || sent || !note.trim()) return
    setPending(true)
    const reason = category + ': ' + note.trim()
    try {
      if (detected) await decideIncident(detected.id, 'FORWARD', reason)
      else await reportInterruption(shiftId, row.ticketId, reason)
      setSent(true)
      close()
      toast.success('Đã chuyển sự cố đến Khảo thí.')
      onSent()
    } catch (error) {
      toast.error(userMessage(error, 'Chưa gửi được báo cáo. Vui lòng thử lại.'))
    } finally {
      setPending(false)
    }
  }
  return (
    <>
      <Button
        type="button"
        variant="outline"
        disabled={pending || sent}
        onClick={() => setOpen(true)}
      >
        <LifeBuoy className="size-4" />
        Báo cáo sự cố
      </Button>
      <FormDialog
        open={open}
        title="Báo cáo sự cố"
        variant="calm"
        icon={LifeBuoy}
        size="sm"
        nested={nested}
        busy={pending}
        onClose={close}
        footer={
          <DialogFooter variant="calm">
            <Button variant="outline" disabled={pending} onClick={close}>
              Hủy
            </Button>
            <Button disabled={pending || !note.trim()} onClick={() => void send()}>
              Chuyển Khảo thí
            </Button>
          </DialogFooter>
        }
      >
        <div className="space-y-4 text-sm">
          <strong className="block rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-[#0F2854]">
            Ghế {seat.seatNumber} · {seat.fullName} · {seat.studentCode}
          </strong>
          <p className="rounded-lg bg-amber-50 p-3 text-amber-900">
            Sau khi chuyển, phiên thi sẽ tạm khóa để chờ Khảo thí xử lý.
          </p>
          <label className="block">
            Loại sự cố
            <select
              className="mt-1 block w-full rounded-lg border p-2"
              value={category}
              onChange={(e) => setCategory(e.target.value)}
            >
              {categories.map((c) => (
                <option key={c}>{c}</option>
              ))}
            </select>
          </label>
          <TextareaField
            label="Ghi nhận tại ghế (bắt buộc)"
            value={note}
            required
            maxLength={498 - category.length}
            onChange={(e) => setNote(e.target.value)}
          />
        </div>
      </FormDialog>
    </>
  )
}
