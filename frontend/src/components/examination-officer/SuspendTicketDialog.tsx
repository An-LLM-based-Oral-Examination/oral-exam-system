import { useRef, useState, type FormEvent } from 'react'
import { Ban, LoaderCircle, ShieldAlert } from 'lucide-react'
import { proctorService } from '@/services/proctor.service'
import type { TicketProctorActionResponse } from '@/types/proctor.types'
import { DialogFooter, FormDialog } from '@/design/overlays'
import { cn } from '@/lib/utils'
import { eoUi } from './eoUi'
import { toast } from '@/components/common/toastStore'
import { userMessage } from '@/lib/userMessage'

const MIN_SUSPEND_REASON_LENGTH = 10
const MAX_SUSPEND_REASON_LENGTH = 500

export interface SuspendTicketTarget {
  ticketId: string
  studentCode: string
  fullName?: string | null
  seatNumber: number
  violationCount?: number
}

interface SuspendTicketDialogProps {
  open: boolean
  target: SuspendTicketTarget | null
  onClose: () => void
  onSuspended: (result: TicketProctorActionResponse) => Promise<void> | void
}

export function SuspendTicketDialog(props: SuspendTicketDialogProps) {
  if (!props.open || !props.target) return null
  return (
    <SuspendTicketDialogContent
      key={props.target.ticketId}
      open={props.open}
      target={props.target}
      onClose={props.onClose}
      onSuspended={props.onSuspended}
    />
  )
}

function SuspendTicketDialogContent({
  open,
  target,
  onClose,
  onSuspended,
}: Omit<SuspendTicketDialogProps, 'target'> & { target: SuspendTicketTarget }) {
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const pendingRef = useRef(false)

  const trimmedLength = reason.trim().length
  const isLengthInvalid =
    trimmedLength < MIN_SUSPEND_REASON_LENGTH || trimmedLength > MAX_SUSPEND_REASON_LENGTH

  const handleClose = () => {
    if (pendingRef.current || busy) return
    setReason('')
    setError('')
    onClose()
  }

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (pendingRef.current || busy) return
    const trimmed = reason.trim()
    if (trimmed.length < MIN_SUSPEND_REASON_LENGTH) {
      setError(`Lý do đình chỉ thi cần ít nhất ${MIN_SUSPEND_REASON_LENGTH} ký tự.`)
      return
    }
    if (trimmed.length > MAX_SUSPEND_REASON_LENGTH) {
      setError(`Lý do đình chỉ thi không được vượt quá ${MAX_SUSPEND_REASON_LENGTH} ký tự.`)
      return
    }

    pendingRef.current = true
    setBusy(true)
    setError('')
    try {
      const result = await proctorService.suspendTicket(target.ticketId, {
        reason: trimmed,
        blurViolationCount: target.violationCount ?? 0,
      })
      toast.success(`Đã đình chỉ thi đối với ${result.studentCode || target.studentCode}.`)
      setReason('')
      await Promise.resolve(onSuspended(result))
      onClose()
    } catch (submitError) {
      const message = userMessage(submitError, 'Không thể đình chỉ vé thi này.')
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
      icon={Ban}
      eyebrow="ĐÌNH CHỈ THI · KHẢO THÍ"
      title="Xác nhận đình chỉ thi thí sinh"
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
            form="eo-suspend-ticket-form"
            disabled={busy}
            className={eoUi.btnDanger}
          >
            {busy ? <LoaderCircle className="size-4 animate-spin" /> : <Ban className="size-4" />}
            {busy ? 'Đang đình chỉ…' : 'Xác nhận đình chỉ thi'}
          </button>
        </DialogFooter>
      }
    >
      <form id="eo-suspend-ticket-form" onSubmit={handleSubmit} className="space-y-4">
        <div className="rounded-xl border border-rose-200 bg-rose-50/70 p-3.5 text-xs text-rose-800">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <strong className="text-sm font-semibold text-[#0F2854]">
              Ghế #{String(target.seatNumber).padStart(2, '0')} · {target.studentCode}
              {target.fullName ? ` — ${target.fullName}` : ''}
            </strong>
            <span className={eoUi.pillDanger}>Vi phạm: {target.violationCount ?? 0}</span>
          </div>
          <p className="mt-2 flex items-start gap-1.5 text-[11px] font-medium text-rose-800">
            <ShieldAlert className="mt-0.5 size-3.5 shrink-0 text-rose-700" aria-hidden="true" />
            Vé thi sẽ chuyển sang trạng thái đình chỉ, thí sinh không thể tiếp tục làm bài và hệ
            thống sẽ lưu biên bản sự việc.
          </p>
        </div>

        {error ? (
          <div
            role="alert"
            className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-medium text-rose-700"
          >
            {error}
          </div>
        ) : null}

        <label className="grid gap-1.5 text-xs font-semibold text-[#334155]" htmlFor="suspend-ticket-reason">
          <span className="flex items-center justify-between gap-2">
            <span>Lý do đình chỉ thi *</span>
            <span
              className={cn(
                'font-mono text-[11px]',
                trimmedLength > 0 && isLengthInvalid ? 'text-rose-700' : 'text-[#64748B]',
              )}
            >
              {trimmedLength}/{MAX_SUSPEND_REASON_LENGTH}
            </span>
          </span>
          <textarea
            id="suspend-ticket-reason"
            rows={4}
            maxLength={550}
            className={cn(
              eoUi.textareaField,
              'min-h-24 py-2',
              error && 'border-rose-400 focus:border-rose-600',
            )}
            placeholder="Ví dụ: Thí sinh cố tình rời màn hình thi nhiều lần và sử dụng tài liệu trái phép theo biên bản của Giám thị."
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
