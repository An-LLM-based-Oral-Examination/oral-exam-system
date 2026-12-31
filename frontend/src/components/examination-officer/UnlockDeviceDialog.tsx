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
const RECONCILIATION_REQUIRED_ERROR =
  'Vui lòng xác nhận đã đối soát dữ liệu trên máy cũ trước khi mở khóa đổi thiết bị.'

export interface UnlockDeviceTarget {
  ticketId: string
  studentCode: string
  fullName?: string | null
  seatNumber: number
  deviceId?: string | null
  deviceUnlockCount?: number
  hasStartedExam?: boolean
  examStartedAt?: string | null
  ticketStatus?: string | null
  resumeState?: string | null
}

function resolveDefaultRequireDeviceChange(target: UnlockDeviceTarget): boolean {
  const normalizedStatus = (target.ticketStatus ?? '').trim().toUpperCase()
  const normalizedResumeState = (target.resumeState ?? '').trim().toUpperCase()
  return !(normalizedStatus === 'LOCKED' && normalizedResumeState !== 'BLOCKED')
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
  const [requireDeviceChange, setRequireDeviceChange] = useState<boolean>(() =>
    resolveDefaultRequireDeviceChange(target),
  )
  const [reason, setReason] = useState('')
  const [reconciliationConfirmed, setReconciliationConfirmed] = useState(false)
  const [deadDeviceReplacementConfirmed, setDeadDeviceReplacementConfirmed] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const pendingRef = useRef(false)

  const trimmedLength = reason.trim().length
  const minimumReasonLength = deadDeviceReplacementConfirmed ? 15 : MIN_UNLOCK_REASON_LENGTH
  const isLengthInvalid = trimmedLength < minimumReasonLength || trimmedLength > MAX_UNLOCK_REASON_LENGTH
  const requiresReconciliation = Boolean(
    target.hasStartedExam || target.examStartedAt?.trim(),
  )
  const isReconciliationError = error === RECONCILIATION_REQUIRED_ERROR

  const handleClose = () => {
    if (pendingRef.current || busy) return
    setRequireDeviceChange(resolveDefaultRequireDeviceChange(target))
    setReason('')
    setReconciliationConfirmed(false)
    setDeadDeviceReplacementConfirmed(false)
    setError('')
    onClose()
  }

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (pendingRef.current || busy) return
    const trimmed = reason.trim()
    if (trimmed.length < minimumReasonLength) {
      setError(`Lý do mở khóa thiết bị cần ít nhất ${minimumReasonLength} ký tự.`)
      return
    }
    if (trimmed.length > MAX_UNLOCK_REASON_LENGTH) {
      setError(`Lý do mở khóa thiết bị không được vượt quá ${MAX_UNLOCK_REASON_LENGTH} ký tự.`)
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
      const unlockRequest = [
        target.ticketId,
        trimmed,
        requiresReconciliation ? reconciliationConfirmed : false,
        requireDeviceChange,
      ] as const
      const result = deadDeviceReplacementConfirmed
        ? await officialExamService.unlockTicketDevice(...unlockRequest, true)
        : await officialExamService.unlockTicketDevice(...unlockRequest)
      const effects = [
        `Đã mở khóa thiết bị cho ${result.studentCode || target.studentCode} (lần mở khóa #${result.deviceUnlockCount}).`,
      ]
      if (result.deadDeviceReplaced) effects.push('Đã ghi nhận thay máy cũ hỏng hoàn toàn.')
      if (result.freezeApplied) effects.push('Đồng hồ thi đã được đóng băng theo sự cố.')
      if (result.reconciliation05ARequired) {
        effects.push('Hồ sơ 05-A cần được đối soát trước khi công bố điểm.')
      }
      toast.success(effects.join(' '))
      setReason('')
      setReconciliationConfirmed(false)
      setDeadDeviceReplacementConfirmed(false)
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
      title="Mở khóa thiết bị cho thí sinh"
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
            {requireDeviceChange
              ? 'Thao tác chỉ áp dụng khi vé chưa nộp bài và chưa khóa điểm. Phiên trên máy cũ sẽ bị ngắt tức thì, chặn kết nối lại và lưu vào lịch sử thao tác.'
              : 'Thao tác chỉ áp dụng khi vé chưa nộp bài và chưa khóa điểm. Hệ thống gỡ khóa để thí sinh tiếp tục bài thi trên thiết bị hiện tại và lưu vào lịch sử thao tác.'}
          </p>
        </div>

        <fieldset className="space-y-2" disabled={busy}>
          <legend className="text-xs font-semibold text-[#334155]">
            Chế độ mở khóa thiết bị *
          </legend>
          <div className="grid gap-2">
            <div
              className={cn(
                'flex items-start gap-2.5 rounded-xl border p-3 text-xs transition-colors',
                requireDeviceChange
                  ? 'border-[#1C4D8D] bg-[#EAF5FC] text-[#0F2854] ring-1 ring-[#4988C4]/30'
                  : 'border-[#CBD8E6] bg-white text-[#1E3A5F] hover:border-[#4988C4] hover:bg-[#F8FBFD]',
                busy && 'opacity-60',
              )}
            >
              <input
                id="unlock-mode-change-device"
                type="radio"
                name="unlock-device-mode"
                checked={requireDeviceChange}
                disabled={busy}
                aria-describedby="unlock-mode-change-device-hint"
                onChange={() => {
                  setRequireDeviceChange(true)
                  if (error) setError('')
                }}
                className="mt-0.5 size-4 shrink-0 cursor-pointer accent-[#1C4D8D] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1C4D8D] disabled:cursor-not-allowed"
              />
              <div className="min-w-0 space-y-0.5">
                <label
                  htmlFor="unlock-mode-change-device"
                  className="block cursor-pointer font-semibold leading-snug text-[#0F2854]"
                >
                  Đổi sang thiết bị mới (chặn thiết bị cũ kết nối lại)
                </label>
                <p
                  id="unlock-mode-change-device-hint"
                  className="text-[11px] leading-relaxed text-[#475569]"
                >
                  Dùng khi thiết bị cũ gặp sự cố cần chuyển thí sinh sang máy dự phòng khác.
                </p>
              </div>
            </div>

            <div
              className={cn(
                'flex items-start gap-2.5 rounded-xl border p-3 text-xs transition-colors',
                !requireDeviceChange
                  ? 'border-[#1C4D8D] bg-[#EAF5FC] text-[#0F2854] ring-1 ring-[#4988C4]/30'
                  : 'border-[#CBD8E6] bg-white text-[#1E3A5F] hover:border-[#4988C4] hover:bg-[#F8FBFD]',
                busy && 'opacity-60',
              )}
            >
              <input
                id="unlock-mode-same-device"
                type="radio"
                name="unlock-device-mode"
                checked={!requireDeviceChange}
                disabled={busy}
                aria-describedby="unlock-mode-same-device-hint"
                onChange={() => {
                  setRequireDeviceChange(false)
                  if (error) setError('')
                }}
                className="mt-0.5 size-4 shrink-0 cursor-pointer accent-[#1C4D8D] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1C4D8D] disabled:cursor-not-allowed"
              />
              <div className="min-w-0 space-y-0.5">
                <label
                  htmlFor="unlock-mode-same-device"
                  className="block cursor-pointer font-semibold leading-snug text-[#0F2854]"
                >
                  Mở khóa tiếp tục thi trên thiết bị hiện tại
                </label>
                <p
                  id="unlock-mode-same-device-hint"
                  className="text-[11px] leading-relaxed text-[#475569]"
                >
                  Dùng khi máy bị Kiosk tự khóa và cho phép thí sinh tiếp tục trên chính máy này.
                </p>
              </div>
            </div>
          </div>
        </fieldset>

        {requireDeviceChange ? (
          <label
            htmlFor="unlock-device-dead-replacement"
            className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-950"
          >
            <input
              id="unlock-device-dead-replacement"
              type="checkbox"
              checked={deadDeviceReplacementConfirmed}
              disabled={busy}
              onChange={(event) => {
                setDeadDeviceReplacementConfirmed(event.target.checked)
                if (error) setError('')
              }}
              className="mt-0.5 size-4 shrink-0 accent-[#1C4D8D]"
            />
            <span>
              <strong className="block">Máy cũ hỏng hoàn toàn, không thể truy cập</strong>
              <span className="mt-1 block leading-relaxed">
                Chỉ xác nhận khi máy cũ đã chết nguồn và không thể đối chiếu trực tiếp. Hệ thống sẽ ghi nhận thay máy, áp dụng đóng băng theo sự cố và có thể yêu cầu đối soát hồ sơ 05-A trước khi công bố.
              </span>
            </span>
          </label>
        ) : null}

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
              Boolean(error) && !isReconciliationError && 'border-rose-400 focus:border-rose-600',
            )}
            placeholder="Ví dụ: Laptop cá nhân của thí sinh bị treo nguồn, Giám thị xác nhận chuyển sang máy dự phòng Lab 301."
            value={reason}
            onChange={(event) => {
              setReason(event.target.value)
              if (error) setError('')
            }}
            aria-invalid={Boolean(error) && !isReconciliationError}
          />
        </label>
        <p className="text-[11px] text-[#526D8F]">
          Lý do cần tối thiểu {minimumReasonLength} ký tự.
        </p>

        {requiresReconciliation ? (
          <div
            className={cn(
              'rounded-xl border p-3.5 text-xs',
              isReconciliationError ? eoUi.focusDanger : eoUi.focusWarn,
            )}
          >
            <div className="flex items-start gap-2.5">
              <input
                id="unlock-device-reconciliation"
                type="checkbox"
                checked={reconciliationConfirmed}
                disabled={busy}
                onChange={(event) => {
                  setReconciliationConfirmed(event.target.checked)
                  if (error) setError('')
                }}
                aria-invalid={isReconciliationError}
                aria-describedby="unlock-device-reconciliation-hint"
                className="mt-0.5 size-4 shrink-0 cursor-pointer rounded border-[#9EB7D2] accent-[#1C4D8D] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1C4D8D] disabled:cursor-not-allowed disabled:opacity-60"
              />
              <div className="space-y-1.5">
                <label
                  htmlFor="unlock-device-reconciliation"
                  className="block cursor-pointer font-semibold leading-snug text-[#0F2854]"
                >
                  Tôi xác nhận đã đối soát dữ liệu bài làm trên thiết bị cũ cùng Giám thị trước khi mở khóa đổi máy.
                </label>
                <p
                  id="unlock-device-reconciliation-hint"
                  className="leading-relaxed text-[#7A4F0B]"
                >
                  Lưu ý: Số câu chờ đồng bộ bằng 0 có thể là báo cáo cũ trước lúc máy mất mạng; cần đối chiếu trực tiếp với Giám thị và máy cũ trước khi xác nhận.
                </p>
              </div>
            </div>
          </div>
        ) : null}
      </form>
    </FormDialog>
  )
}
