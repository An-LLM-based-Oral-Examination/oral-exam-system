import { useRef, useState, type FormEvent } from 'react'
import { LoaderCircle, RotateCcw, ShieldCheck } from 'lucide-react'
import { officialExamService } from '@/services/officialExam.service'
import type { UnsuspendExamTicketResponse } from '@/types/officialExam.types'
import { DialogFooter, FormDialog } from '@/design/overlays'
import { cn } from '@/lib/utils'
import { eoUi } from './eoUi'
import { toast } from '@/components/common/toastStore'
import { userMessage } from '@/lib/userMessage'
import { formatSuspensionReason } from './eoFormatters'

const MIN_UNSUSPEND_REASON_LENGTH = 10
const MAX_UNSUSPEND_REASON_LENGTH = 500

export interface UnsuspendTicketTarget {
  ticketId: string
  studentCode: string
  fullName?: string | null
  seatNumber: number
  suspensionReason?: string | null
  canReopenForExam?: boolean
}

export interface UnsuspendTicketDialogProps {
  open: boolean
  target: UnsuspendTicketTarget | null
  onClose: () => void
  onUnsuspended: (result: UnsuspendExamTicketResponse) => Promise<void> | void
}

export function UnsuspendTicketDialog(props: UnsuspendTicketDialogProps) {
  if (!props.open || !props.target) return null
  return (
    <UnsuspendTicketDialogContent
      key={props.target.ticketId}
      open={props.open}
      target={props.target}
      onClose={props.onClose}
      onUnsuspended={props.onUnsuspended}
    />
  )
}

function UnsuspendTicketDialogContent({
  open,
  target,
  onClose,
  onUnsuspended,
}: Omit<UnsuspendTicketDialogProps, 'target'> & { target: UnsuspendTicketTarget }) {
  const canReopen = Boolean(target.canReopenForExam)
  const [reopenForExam, setReopenForExam] = useState(canReopen)
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const pendingRef = useRef(false)

  const trimmedLength = reason.trim().length
  const isLengthInvalid =
    trimmedLength < MIN_UNSUSPEND_REASON_LENGTH || trimmedLength > MAX_UNSUSPEND_REASON_LENGTH
  const previousReason = formatSuspensionReason(target.suspensionReason)

  const handleClose = () => {
    if (pendingRef.current || busy) return
    onClose()
  }

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (pendingRef.current || busy) return

    const trimmed = reason.trim()
    if (trimmed.length < MIN_UNSUSPEND_REASON_LENGTH) {
      setError(`Lý do gỡ đình chỉ cần ít nhất ${MIN_UNSUSPEND_REASON_LENGTH} ký tự.`)
      return
    }
    if (trimmed.length > MAX_UNSUSPEND_REASON_LENGTH) {
      setError(`Lý do gỡ đình chỉ không được vượt quá ${MAX_UNSUSPEND_REASON_LENGTH} ký tự.`)
      return
    }

    pendingRef.current = true
    setBusy(true)
    setError('')
    try {
      const result = await officialExamService.unsuspendTicket(target.ticketId, {
        reason: trimmed,
        reopenForExam: canReopen ? reopenForExam : false,
      })
      toast.success(
        result.message || `Đã gỡ đình chỉ cho thí sinh ${result.studentCode || target.studentCode}.`,
      )
      await Promise.resolve(onUnsuspended(result))
      onClose()
    } catch (submitError) {
      const message = userMessage(submitError, 'Không thể gỡ đình chỉ vé thi này.')
      setError(message)
    } finally {
      pendingRef.current = false
      setBusy(false)
    }
  }

  return (
    <FormDialog
      open={open}
      align="center"
      size="md"
      variant="calm"
      icon={RotateCcw}
      eyebrow="GỠ ĐÌNH CHỈ · KHẢO THÍ"
      title="Xác nhận gỡ đình chỉ thí sinh"
      busy={busy}
      onClose={handleClose}
      footer={
        <DialogFooter variant="calm">
          <button
            type="button"
            className={eoUi.btnOutline}
            onClick={handleClose}
            disabled={busy}
          >
            Hủy
          </button>
          <button
            type="submit"
            form="eo-unsuspend-ticket-form"
            disabled={busy}
            className={eoUi.btnPrimary}
          >
            {busy ? (
              <LoaderCircle className="size-4 animate-spin" />
            ) : (
              <RotateCcw className="size-4" />
            )}
            {busy ? 'Đang xử lý…' : 'Xác nhận gỡ đình chỉ'}
          </button>
        </DialogFooter>
      }
    >
      <form id="eo-unsuspend-ticket-form" onSubmit={handleSubmit} className="space-y-4">
        <div className={cn(eoUi.insetBox, 'p-3.5 text-xs text-[#1E3A5F]')}>
          <strong className="block text-sm font-semibold text-[#0F2854]">
            Ghế #{String(target.seatNumber).padStart(2, '0')} · {target.studentCode}
            {target.fullName ? ` — ${target.fullName}` : ''}
          </strong>
          {previousReason ? (
            <p className="mt-1.5 rounded-lg border border-rose-200 bg-rose-50/70 px-2.5 py-1.5 text-[11px] font-medium text-rose-800">
              Lý do đình chỉ trước đó: {previousReason}
            </p>
          ) : null}
        </div>

        {error ? (
          <div
            role="alert"
            className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-medium text-rose-700"
          >
            {error}
          </div>
        ) : null}

        {canReopen ? (
          <fieldset className="space-y-2">
            <legend className="text-xs font-semibold text-[#334155]">
              Chế độ khôi phục sau khi gỡ đình chỉ
            </legend>
            <label
              className={cn(
                'flex cursor-pointer items-start gap-2.5 rounded-xl border-[1.5px] p-3 text-xs transition-colors duration-150',
                reopenForExam
                  ? 'border-[#1C4D8D] bg-[#E2F0FC] text-[#0F2854] shadow-2xs'
                  : 'border-[#7AA5D2] bg-white text-[#1E3A5F] hover:border-[#1C4D8D] hover:bg-[#F5FAFE]',
              )}
            >
              <input
                type="radio"
                name="unsuspend-mode"
                checked={reopenForExam}
                disabled={busy}
                onChange={() => setReopenForExam(true)}
                className="mt-0.5 accent-[#1C4D8D]"
              />
              <span>
                <strong className="block font-semibold text-[#0F2854]">
                  Mở lại phòng thi cho thí sinh làm tiếp
                </strong>
                <span className="mt-0.5 block text-[11px] text-[#64748B]">
                  Ca thi vẫn đang mở trong khung giờ — khôi phục vé sang trạng thái đang thi để thí
                  sinh tiếp tục làm bài.
                </span>
              </span>
            </label>
            <label
              className={cn(
                'flex cursor-pointer items-start gap-2.5 rounded-xl border-[1.5px] p-3 text-xs transition-colors duration-150',
                !reopenForExam
                  ? 'border-[#1C4D8D] bg-[#E2F0FC] text-[#0F2854] shadow-2xs'
                  : 'border-[#7AA5D2] bg-white text-[#1E3A5F] hover:border-[#1C4D8D] hover:bg-[#F5FAFE]',
              )}
            >
              <input
                type="radio"
                name="unsuspend-mode"
                checked={!reopenForExam}
                disabled={busy}
                onChange={() => setReopenForExam(false)}
                className="mt-0.5 accent-[#1C4D8D]"
              />
              <span>
                <strong className="block font-semibold text-[#0F2854]">
                  Khôi phục bài nộp để chấm lại
                </strong>
                <span className="mt-0.5 block text-[11px] text-[#64748B]">
                  Không mở lại phòng thi; đưa bài đã nộp vào hàng đợi chấm AI / Giám khảo hậu kiểm.
                </span>
              </span>
            </label>
          </fieldset>
        ) : (
          <div className="flex items-start gap-2 rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-xs font-medium text-emerald-800">
            <ShieldCheck className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            <span>
              Chế độ mặc định (ca thi đã kết thúc):{' '}
              <strong>Khôi phục điểm AI / đẩy chấm lại để Giám khảo hậu kiểm</strong>.
            </span>
          </div>
        )}

        <label
          className="grid gap-1.5 text-xs font-semibold text-[#334155]"
          htmlFor="unsuspend-ticket-reason"
        >
          <span className="flex items-center justify-between gap-2">
            <span>Lý do gỡ đình chỉ *</span>
            <span
              className={cn(
                'font-mono text-[11px]',
                trimmedLength > 0 && isLengthInvalid ? 'text-rose-700' : 'text-[#64748B]',
              )}
            >
              {trimmedLength}/{MAX_UNSUSPEND_REASON_LENGTH}
            </span>
          </span>
          <textarea
            id="unsuspend-ticket-reason"
            rows={4}
            maxLength={550}
            disabled={busy}
            className={cn(
              eoUi.textareaField,
              'min-h-24 py-2',
              error && 'border-rose-400 focus:border-rose-600',
            )}
            placeholder="Ví dụ: Xác minh lại biên bản giám thị cho thấy thí sinh bị cửa sổ hệ thống bật lên ngoài ý muốn, không có hành vi gian lận."
            value={reason}
            onChange={(event) => {
              setReason(event.target.value)
              if (error) setError('')
            }}
            aria-invalid={Boolean(error)}
          />
        </label>
      </form>
    </FormDialog>
  )
}
