import { useRef, useState, type FormEvent } from 'react'
import { KeyRound, Laptop, LoaderCircle } from 'lucide-react'
import { officialExamService } from '@/services/officialExam.service'
import type { UnlockTicketDeviceResponse } from '@/types/officialExam.types'
import { DialogFooter, FormDialog } from '@/design/overlays'
import { cn } from '@/lib/utils'
import { eoUi } from './eoUi'
import { toast } from '@/components/common/toastStore'
import { userMessage } from '@/lib/userMessage'

const MIN_UNLOCK_REASON_LENGTH = 10
const MAX_UNLOCK_REASON_LENGTH = 500
const RECONCILIATION_REQUIRED_ERROR = 'Vui lòng xác nhận đã đối soát bài làm trên máy cũ.'

export interface UnlockDeviceTarget {
  ticketId: string
  studentCode: string
  fullName?: string | null
  seatNumber: number
  deviceId: string
  requireDeviceChange: boolean
  hasStartedExam: boolean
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
      key={props.target.ticketId + (props.target.requireDeviceChange ? '-change' : '-unlock')}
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
  const { requireDeviceChange } = target
  const action = requireDeviceChange ? 'Đổi máy thi' : 'Mở khóa máy'
  const reasonLabel = requireDeviceChange ? 'Lý do đổi máy' : 'Lý do mở khóa'
  const Icon = requireDeviceChange ? Laptop : KeyRound
  const [reason, setReason] = useState('')
  const [reconciliationConfirmed, setReconciliationConfirmed] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const pendingRef = useRef(false)

  const [dead, setDead] = useState(false)
  const minimum = dead ? 15 : MIN_UNLOCK_REASON_LENGTH
  const trimmedLength = reason.trim().length
  const isLengthInvalid =
    trimmedLength < minimum || trimmedLength > MAX_UNLOCK_REASON_LENGTH
  const requiresReconciliation = requireDeviceChange && !dead && target.hasStartedExam
  const isReconciliationError = error === RECONCILIATION_REQUIRED_ERROR

  const handleClose = () => {
    if (pendingRef.current || busy) return
    onClose()
  }

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (pendingRef.current || busy) return
    const trimmed = reason.trim()
    if (trimmed.length < minimum) {
      setError(`${reasonLabel} cần ít nhất ${minimum} ký tự.`)
      return
    }
    if (trimmed.length > MAX_UNLOCK_REASON_LENGTH) {
      setError(`${reasonLabel} không được vượt quá ${MAX_UNLOCK_REASON_LENGTH} ký tự.`)
      return
    }
    if (requiresReconciliation && !reconciliationConfirmed) {
      setError(RECONCILIATION_REQUIRED_ERROR)
      return
    }

    pendingRef.current = true
    setBusy(true)
    setError('')
    try {
      const args = [
        target.ticketId,
        trimmed,
        requiresReconciliation ? reconciliationConfirmed : false,
        requireDeviceChange,
      ] as const
      const result = dead
        ? await officialExamService.unlockTicketDevice(...args, true)
        : await officialExamService.unlockTicketDevice(...args)
      toast.success(requireDeviceChange ? 'Đã cho phép đổi máy thi.' : 'Đã mở khóa máy.')
      await Promise.resolve(onUnlocked(result))
      onClose()
    } catch (submitError) {
      const message = userMessage(
        submitError,
        requireDeviceChange ? 'Không thể đổi máy thi.' : 'Không thể mở khóa máy.',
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
      icon={Icon}
      title={action}
      busy={busy}
      onClose={handleClose}
      footer={
        <DialogFooter variant="calm">
          <button type="button" className={eoUi.btnOutline} onClick={handleClose} disabled={busy}>
            Hủy
          </button>
          <button
            type="submit"
            form="eo-unlock-device-form"
            disabled={busy}
            className={eoUi.btnPrimary}
          >
            {busy ? <LoaderCircle className="size-4 animate-spin" /> : <Icon className="size-4" />}
            {action}
          </button>
        </DialogFooter>
      }
    >
      <form id="eo-unlock-device-form" onSubmit={handleSubmit} className="space-y-3.5">
        <div className="flex items-center gap-3 rounded-xl border border-slate-200 bg-slate-50 p-3 text-sm text-[#0F2854]">
          <span className={cn(eoUi.pillBrand, 'shrink-0')}>
            Ghế {String(target.seatNumber).padStart(2, '0')}
          </span>
          <div className="min-w-0 break-words">
            {target.fullName && <strong className="block">{target.fullName}</strong>}
            <span className="text-xs text-slate-600">{target.studentCode}</span>
          </div>
        </div>

        {error ? (
          <div
            role="alert"
            className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-medium text-rose-700"
          >
            {error}
          </div>
        ) : null}

        <label
          className="grid gap-1.5 text-xs font-semibold text-[#334155]"
          htmlFor="unlock-device-reason"
        >
          <span className="flex items-center justify-between gap-2">
            <span>{reasonLabel} *</span>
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
            rows={3}
            disabled={busy}
            maxLength={MAX_UNLOCK_REASON_LENGTH}
            className={cn(
              eoUi.textareaField,
              'min-h-20 py-2',
              Boolean(error) && !isReconciliationError && 'border-rose-400 focus:border-rose-600',
            )}
            value={reason}
            onChange={(event) => {
              setReason(event.target.value)
              if (error) setError('')
            }}
            aria-invalid={Boolean(error) && !isReconciliationError}
          />
        </label>

        {requireDeviceChange && (
          <label className="flex items-start gap-2 rounded-xl border border-slate-200 p-3 text-sm">
            <input
              type="checkbox"
              disabled={busy}
              checked={dead}
              className="mt-1"
              onChange={(event) => {
                setDead(event.target.checked)
                setReconciliationConfirmed(false)
                setError('')
              }}
            />
            <span>
              Máy cũ hỏng hoàn toàn, không thể truy cập
              {dead && (
                <span className="block text-xs text-amber-800">
                  Lý do cần tối thiểu 15 ký tự. Bài chưa đồng bộ có thể bị mất.
                </span>
              )}
            </span>
          </label>
        )}
        {requiresReconciliation && (
          <label className="flex cursor-pointer items-start gap-2.5 text-sm text-[#0F2854]">
            <input
              type="checkbox"
              checked={reconciliationConfirmed}
              disabled={busy}
              onChange={(event) => {
                setReconciliationConfirmed(event.target.checked)
                if (error) setError('')
              }}
              aria-invalid={isReconciliationError}
              className="mt-0.5 size-4 shrink-0 cursor-pointer accent-[#1C4D8D]"
            />
            Đã đối soát bài làm trên máy cũ với Giám thị.
          </label>
        )}
      </form>
    </FormDialog>
  )
}
