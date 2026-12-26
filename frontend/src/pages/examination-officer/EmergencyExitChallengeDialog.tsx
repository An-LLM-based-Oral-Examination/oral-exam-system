import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Check, Clock3, Copy, Laptop, LoaderCircle, LogOut, ShieldAlert } from 'lucide-react'
import { officialExamService } from '@/services/officialExam.service'
import type { IssueKioskEmergencyExitChallengeResponse } from '@/types/officialExam.types'
import { DialogFooter, FormDialog } from '@/design/overlays'
import { eoUi } from '@/components/examination-officer/eoUi'
import { cn } from '@/lib/utils'
import { toast } from '@/components/common/toastStore'
import { userMessage } from '@/lib/userMessage'

const MIN_REASON_LENGTH = 10
const MAX_REASON_LENGTH = 500
const DEFAULT_TTL_SECONDS = 120

export interface EmergencyExitTarget {
  ticketId: string
  studentCode: string
  fullName?: string | null
  seatNumber: number
  deviceId?: string | null
}

interface EmergencyExitChallengeDialogProps {
  open: boolean
  target: EmergencyExitTarget | null
  onClose: () => void
}

function computeRemainingSeconds(expiresAtUtc: string, nowMs: number): number {
  const expiresMs = Date.parse(expiresAtUtc)
  if (!Number.isFinite(expiresMs)) return 0
  return Math.max(0, Math.ceil((expiresMs - nowMs) / 1000))
}

function formatCountdown(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds))
  const mins = Math.floor(safe / 60)
  const secs = safe % 60
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`
}

export function EmergencyExitChallengeDialog(props: EmergencyExitChallengeDialogProps) {
  if (!props.open || !props.target) return null
  return (
    <EmergencyExitChallengeDialogContent
      key={props.target.ticketId}
      open={props.open}
      target={props.target}
      onClose={props.onClose}
    />
  )
}

function EmergencyExitChallengeDialogContent({
  open,
  target,
  onClose,
}: Omit<EmergencyExitChallengeDialogProps, 'target'> & { target: EmergencyExitTarget }) {
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [issued, setIssued] = useState<IssueKioskEmergencyExitChallengeResponse | null>(null)
  const [remainingSeconds, setRemainingSeconds] = useState(DEFAULT_TTL_SECONDS)
  const [copied, setCopied] = useState(false)
  const pendingRef = useRef(false)

  useEffect(() => {
    if (!issued) return
    const updateCountdown = () => {
      setRemainingSeconds(computeRemainingSeconds(issued.expiresAtUtc, Date.now()))
    }
    updateCountdown()
    const timer = window.setInterval(updateCountdown, 1000)
    return () => {
      window.clearInterval(timer)
    }
  }, [issued])

  const trimmedLength = reason.trim().length
  const isLengthInvalid = trimmedLength < MIN_REASON_LENGTH || trimmedLength > MAX_REASON_LENGTH
  const isExpired = Boolean(issued && remainingSeconds <= 0)

  const handleClose = () => {
    if (pendingRef.current || busy) return
    setReason('')
    setError('')
    setIssued(null)
    setCopied(false)
    onClose()
  }

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (pendingRef.current || busy) return
    const trimmed = reason.trim()
    if (trimmed.length < MIN_REASON_LENGTH) {
      setError(`Lý do cấp mã thoát khẩn cấp cần ít nhất ${MIN_REASON_LENGTH} ký tự.`)
      return
    }
    if (trimmed.length > MAX_REASON_LENGTH) {
      setError(`Lý do cấp mã thoát khẩn cấp không được vượt quá ${MAX_REASON_LENGTH} ký tự.`)
      return
    }
    if (typeof officialExamService.issueEmergencyExitChallenge !== 'function') {
      setError('Dịch vụ cấp mã thoát khẩn cấp chưa sẵn sàng.')
      return
    }

    pendingRef.current = true
    setBusy(true)
    setError('')
    setCopied(false)
    try {
      const response = await officialExamService.issueEmergencyExitChallenge(
        target.ticketId,
        trimmed,
      )
      setIssued(response)
      setRemainingSeconds(computeRemainingSeconds(response.expiresAtUtc, Date.now()))
      toast.success(
        `Đã cấp mã thoát khẩn cấp 1 lần cho ${target.studentCode} (hiệu lực 120 giây).`,
      )
    } catch (submitError) {
      const message = userMessage(
        submitError,
        'Không thể cấp mã thoát khẩn cấp cho phiên thi này.',
      )
      setError(message)
    } finally {
      pendingRef.current = false
      setBusy(false)
    }
  }

  const handleCopyChallenge = async () => {
    if (!issued?.challenge) return
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        await navigator.clipboard.writeText(issued.challenge)
      } else {
        const tempInput = document.createElement('textarea')
        tempInput.value = issued.challenge
        tempInput.setAttribute('readonly', 'true')
        tempInput.style.position = 'fixed'
        tempInput.style.opacity = '0'
        document.body.appendChild(tempInput)
        tempInput.select()
        document.execCommand('copy')
        document.body.removeChild(tempInput)
      }
      setCopied(true)
      toast.success('Đã sao chép mã thoát khẩn cấp.')
    } catch {
      toast.error('Không thể tự động sao chép. Vui lòng chọn và sao chép mã thủ công.')
    }
  }

  return (
    <FormDialog
      open={open}
      align="center"
      size="md"
      variant="calm"
      icon={LogOut}
      eyebrow="THOÁT KHẨN CẤP DESKTOP KIOSK"
      title={issued ? 'Mã thoát khẩn cấp (hiển thị 1 lần)' : 'Cấp mã thoát khẩn cấp Kiosk'}
      busy={busy}
      onClose={handleClose}
      footer={
        issued ? (
          <DialogFooter variant="calm">
            <button
              type="button"
              className={eoUi.btnOutline}
              onClick={() => {
                setIssued(null)
                setCopied(false)
                setError('')
              }}
            >
              Cấp mã mới
            </button>
            <button
              type="button"
              className={eoUi.btnPrimary}
              onClick={handleClose}
            >
              Đóng
            </button>
          </DialogFooter>
        ) : (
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
              form="eo-emergency-exit-form"
              disabled={busy}
              className={eoUi.btnPrimary}
            >
              {busy ? (
                <LoaderCircle className="size-4 animate-spin" />
              ) : (
                <LogOut className="size-4" />
              )}
              {busy ? 'Đang tạo mã…' : 'Cấp mã thoát khẩn cấp'}
            </button>
          </DialogFooter>
        )
      }
    >
      <div className="space-y-3.5">
        <div className={cn(eoUi.insetBox, 'p-3.5 text-xs text-[#1E3A5F]')}>
          <strong className="block text-sm font-semibold text-[#0F2854]">
            Ghế #{String(target.seatNumber).padStart(2, '0')} · {target.studentCode}
            {target.fullName ? ` — ${target.fullName}` : ''}
          </strong>
          <p className="mt-1.5 flex items-center gap-1.5 font-mono text-[11px] text-[#1C4D8D]">
            <Laptop className="size-3.5 shrink-0" aria-hidden="true" />
            Thiết bị hiện tại: {target.deviceId || 'Chưa gắn thiết bị'}
          </p>
          <p className="mt-1.5 flex items-start gap-1.5 text-[11px] text-[#475569]">
            <ShieldAlert className="mt-0.5 size-3.5 shrink-0 text-[#1C4D8D]" aria-hidden="true" />
            Mã chỉ có hiệu lực 1 lần trong 120 giây cho đúng phiên Desktop Kiosk hiện tại và tự động
            thu hồi các mã chưa dùng trước đó.
          </p>
        </div>

        {issued ? (
          <div className="eo-step-enter space-y-3">
            <div
              className={cn(
                'rounded-xl border-[1.5px] p-4',
                isExpired
                  ? 'border-rose-300 bg-rose-50/85'
                  : 'border-[#729FCD] bg-[#E6F1FC]',
              )}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-semibold text-[#475569]">
                  Mã xác thực 1 lần
                </span>
                <span
                  role="timer"
                  aria-live="polite"
                  className={cn(
                    'inline-flex items-center gap-1 rounded-md border px-2.5 py-0.5 font-mono text-xs font-semibold tabular-nums',
                    isExpired
                      ? 'border-rose-200 bg-rose-50 text-rose-700'
                      : remainingSeconds <= 30
                        ? 'border-amber-200 bg-amber-50 text-amber-800'
                        : 'border-emerald-200 bg-emerald-50 text-emerald-800',
                  )}
                >
                  <Clock3 className="size-3.5" aria-hidden="true" />
                  {isExpired ? 'Đã hết hạn' : `Còn ${formatCountdown(remainingSeconds)}`}
                </span>
              </div>

              <div className={cn(eoUi.innerCard, 'mt-3 flex flex-wrap items-center justify-between gap-2 px-3.5 py-3')}>
                <code
                  data-testid="emergency-exit-challenge-code"
                  className="min-w-0 flex-1 font-mono text-base font-bold tracking-wider break-all text-[#0F2854]"
                >
                  {issued.challenge}
                </code>
                <button
                  type="button"
                  onClick={() => void handleCopyChallenge()}
                  className={cn(eoUi.btnOutline, 'h-9 shrink-0 px-3 text-xs whitespace-nowrap')}
                >
                  {copied ? (
                    <>
                      <Check className="size-3.5 text-emerald-700" /> Đã sao chép
                    </>
                  ) : (
                    <>
                      <Copy className="size-3.5" /> Sao chép mã
                    </>
                  )}
                </button>
              </div>

              {isExpired ? (
                <p role="alert" className="mt-2.5 text-xs font-medium text-rose-700">
                  Mã thoát khẩn cấp đã hết thời hạn 120 giây. Hãy nhấn &ldquo;Cấp mã mới&rdquo; nếu
                  thí sinh vẫn cần thoát ứng dụng Kiosk.
                </p>
              ) : (
                <p className="mt-2.5 text-xs text-[#475569]">
                  Đọc hoặc nhập mã này tại hộp thoại <strong>Thoát khẩn cấp</strong> trên Desktop
                  Kiosk của thí sinh. Sau khi đóng cửa sổ này, mã sẽ không thể xem lại.
                </p>
              )}
            </div>
          </div>
        ) : (
          <form id="eo-emergency-exit-form" onSubmit={handleSubmit} className="space-y-3">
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
              htmlFor="emergency-exit-reason"
            >
              <span className="flex items-center justify-between gap-2">
                <span>Lý do cấp mã thoát khẩn cấp *</span>
                <span
                  className={cn(
                    'font-mono text-[11px]',
                    trimmedLength > 0 && isLengthInvalid ? 'text-rose-700' : 'text-[#64748B]',
                  )}
                >
                  {trimmedLength}/{MAX_REASON_LENGTH}
                </span>
              </span>
              <textarea
                id="emergency-exit-reason"
                rows={4}
                maxLength={550}
                className={cn(
                  eoUi.textareaField,
                  'min-h-24 py-2',
                  error && 'border-rose-400 focus:border-rose-600',
                )}
                placeholder="Ví dụ: Thiết bị thí sinh gặp sự cố micro không thu tiếng, cần thoát Kiosk để xử lý phần cứng dưới giám sát."
                value={reason}
                onChange={(event) => {
                  setReason(event.target.value)
                  if (error) setError('')
                }}
                aria-invalid={Boolean(error)}
              />
            </label>
          </form>
        )}
      </div>
    </FormDialog>
  )
}
