import { useRef, useState, type FormEvent } from 'react'
import { KeyRound, Laptop, LoaderCircle, ShieldAlert } from 'lucide-react'
import { officialExamService } from '@/services/officialExam.service'
import type { UnlockTicketDeviceResponse } from '@/types/officialExam.types'
import { DialogFooter, FormDialog } from '@/design/overlays'
import { cn } from '@/lib/utils'
import { eoUi } from './eoUi'
import { toast } from '@/components/common/toastStore'
import { userMessage } from '@/lib/userMessage'

const MIN_UNLOCK_REASON_LENGTH = 10
const MAX_UNLOCK_REASON_LENGTH = 500

export interface UnlockDeviceTarget {
  ticketId: string
  studentCode: string
  fullName?: string | null
  seatNumber: number
  deviceId?: string | null
  deviceUnlockCount?: number
}

interface UnlockDeviceDialogProps {
  open: boolean
  target: UnlockDeviceTarget | null
  onClose: () => void
  onUnlocked: (result: UnlockTicketDeviceResponse) => Promise<void> | void
}

export function UnlockDeviceDialog(props: UnlockDeviceDialogProps) {
  if (!props.open || !props.target) return null
  return (
    <UnlockDeviceDialogContent
      key={props.target.ticketId}
      open={props.open}
      target={props.target}
      onClose={props.onClose}
      onUnlocked={props.onUnlocked}
    />
  )
}

function UnlockDeviceDialogContent({
  open,
  target,
  onClose,
  onUnlocked,
}: Omit<UnlockDeviceDialogProps, 'target'> & { target: UnlockDeviceTarget }) {
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const pendingRef = useRef(false)

  const trimmedLength = reason.trim().length
  const isLengthInvalid =
    trimmedLength < MIN_UNLOCK_REASON_LENGTH || trimmedLength > MAX_UNLOCK_REASON_LENGTH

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
    if (trimmed.length < MIN_UNLOCK_REASON_LENGTH) {
      setError(`Lý do mở khóa thiết bị cần ít nhất ${MIN_UNLOCK_REASON_LENGTH} ký tự.`)
      return
    }
    if (trimmed.length > MAX_UNLOCK_REASON_LENGTH) {
      setError(`Lý do mở khóa thiết bị không được vượt quá ${MAX_UNLOCK_REASON_LENGTH} ký tự.`)
      return
    }

    pendingRef.current = true
    setBusy(true)
    setError('')
    try {
      const result = await officialExamService.unlockTicketDevice(target.ticketId, trimmed)
      toast.success(
        `Đã mở khóa thiết bị cho ${result.studentCode || target.studentCode} (lần mở khóa #${result.deviceUnlockCount}).`,
      )
      setReason('')
      await Promise.resolve(onUnlocked(result))
      onClose()
    } catch (submitError) {
      const message = userMessage(
        submitError,
        'Không thể mở khóa thiết bị dự thi cho vé thi này.',
      )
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
      icon={KeyRound}
      eyebrow="MỞ KHÓA THIẾT BỊ DỰ THI"
      title="Mở khóa đổi thiết bị cho thí sinh"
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
            form="eo-unlock-device-form"
            disabled={busy}
            className={eoUi.btnPrimary}
          >
            {busy ? <LoaderCircle className="size-4 animate-spin" /> : <KeyRound className="size-4" />}
            {busy ? 'Đang mở khóa…' : 'Xác nhận mở khóa thiết bị'}
          </button>
        </DialogFooter>
      }
    >
      <form id="eo-unlock-device-form" onSubmit={handleSubmit} className="space-y-3.5">
        <div className={cn(eoUi.insetBox, 'p-3.5 text-xs text-[#1E3A5F]')}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <strong className="text-sm font-semibold text-[#0F2854]">
              Ghế #{String(target.seatNumber).padStart(2, '0')} · {target.studentCode}
              {target.fullName ? ` — ${target.fullName}` : ''}
            </strong>
            <span className={eoUi.pillBrand}>
              Đã mở khóa: {target.deviceUnlockCount ?? 0} lần
            </span>
          </div>
          <p className="mt-2 flex items-center gap-1.5 font-mono text-[11px] text-[#1C4D8D]">
            <Laptop className="size-3.5 shrink-0" aria-hidden="true" />
            Thiết bị hiện tại: {target.deviceId || 'Chưa gắn thiết bị'}
          </p>
          <p className="mt-2 flex items-start gap-1.5 text-[11px] text-[#475569]">
            <ShieldAlert className="mt-0.5 size-3.5 shrink-0 text-[#1C4D8D]" aria-hidden="true" />
            Thao tác chỉ áp dụng khi vé chưa nộp bài và chưa khóa điểm. Phiên trên máy cũ sẽ được
            ngắt tức thì và lưu lại trong lịch sử thao tác.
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

        <label className="grid gap-1.5 text-xs font-semibold text-[#334155]" htmlFor="unlock-device-reason">
          <span className="flex items-center justify-between gap-2">
            <span>Lý do mở khóa thiết bị *</span>
            <span
              className={cn(
                'font-mono text-[11px]',
                trimmedLength > 0 && isLengthInvalid ? 'text-rose-700' : 'text-[#64748B]',
              )}
            >
              {trimmedLength}/{MAX_UNLOCK_REASON_LENGTH}
            </span>
          </span>
          <textarea
            id="unlock-device-reason"
            rows={4}
            maxLength={550}
            className={cn(
              eoUi.textareaField,
              'min-h-24 py-2',
              error && 'border-rose-400 focus:border-rose-600',
            )}
            placeholder="Ví dụ: Laptop cá nhân của thí sinh bị treo nguồn, Giám thị xác nhận chuyển sang máy dự phòng Lab 301."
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
