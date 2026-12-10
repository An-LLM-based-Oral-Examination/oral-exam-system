import { LoaderCircle, UserCheck } from 'lucide-react'
import { Button } from '@/components/common/Button'
import { TextareaField } from '@/components/common/TextareaField'
import { DialogFooter, FormDialog } from '@/design/overlays'
import type { ProctorSeatItem } from '@/types/proctor.types'

interface ProctorDirectVerificationDialogProps {
  seat: ProctorSeatItem | null
  nested: boolean
  busy: boolean
  note: string
  onNoteChange: (value: string) => void
  onClose: () => void
  onConfirm: () => void
}

export function ProctorDirectVerificationDialog({
  seat,
  nested,
  busy,
  note,
  onNoteChange,
  onClose,
  onConfirm,
}: ProctorDirectVerificationDialogProps) {
  return (
    <FormDialog
      open={Boolean(seat?.ticketId)}
      title="Xác nhận đối chiếu trực tiếp"
      eyebrow="ĐIỂM DANH · GIÁM THỊ"
      icon={UserCheck}
      size="sm"
      variant="calm"
      headerClassName="border-b border-[#D5E1EE] bg-[#F8FAFD] px-4 py-3.5"
      nested={nested}
      busy={busy}
      onClose={onClose}
      footer={
        <DialogFooter variant="calm">
          <Button
            type="button"
            variant="outline"
            onClick={onClose}
            disabled={busy}
            className="min-h-11 border-[#B8CDE3] shadow-none hover:shadow-none"
          >
            Hủy
          </Button>
          <Button
            type="button"
            onClick={onConfirm}
            disabled={busy || !seat?.ticketId}
            className="min-h-11 bg-[#1C4D8D] shadow-none hover:bg-[#143B6E] hover:shadow-none"
          >
            {busy ? (
              <LoaderCircle
                className="size-4 shrink-0 animate-spin motion-reduce:animate-none"
                aria-hidden="true"
              />
            ) : (
              <UserCheck className="size-4 shrink-0" aria-hidden="true" />
            )}
            {busy ? 'Đang xác nhận…' : 'Xác nhận đã đối chiếu'}
          </Button>
        </DialogFooter>
      }
    >
      <div className="space-y-4">
        <div className="rounded-xl border border-[#E3A93E] bg-[#FFFBF0] p-3.5 text-sm text-[#7A4400]">
          <strong>
            Ghế #{String(seat?.seatNumber ?? 0).padStart(2, '0')} ·{' '}
            {seat?.studentCode || seat?.fullName || 'Thí sinh'}
          </strong>
          <p className="mt-1.5">
            Chỉ xác nhận sau khi đã đối chiếu đúng sinh viên. Hành động này được lưu vào nhật ký
            kiểm toán.
          </p>
        </div>

        <TextareaField
          id="direct-verification-note"
          label="Ghi chú đối chiếu (không bắt buộc)"
          rows={3}
          maxLength={500}
          className="border-[#B8CDE3] text-base sm:text-sm"
          value={note}
          onChange={(event) => onNoteChange(event.target.value)}
          placeholder="Ví dụ: Đã đối chiếu thẻ sinh viên trực tiếp."
          disabled={busy}
        />
      </div>
    </FormDialog>
  )
}
