import { useRef, useState } from 'react'
import { Eye, ShieldCheck } from 'lucide-react'
import { DialogFooter, FormDialog } from '@/design/overlays'
import { ds } from '@/design/system'
import { cn } from '@/lib/utils'
import { userMessage } from '@/lib/userMessage'
import { officialExamService } from '@/services/officialExam.service'
import type {
  ShiftOverviewStudent,
  TicketReconciliationDecision,
} from '@/types/officialExam.types'

interface DepartmentHeadReconciliationPanelProps {
  students: ShiftOverviewStudent[]
  alreadyPublished: boolean
  gradingFinalized?: boolean
  shiftBlocksAudit?: boolean
  canInspectTicket?: (ticketId: string) => boolean
  onInspectTicket?: (ticketId: string) => void
  onResolved: (noticeMessage: string) => void
}

export function DepartmentHeadReconciliationPanel({
  students,
  alreadyPublished,
  gradingFinalized = false,
  shiftBlocksAudit = false,
  canInspectTicket,
  onInspectTicket,
  onResolved,
}: DepartmentHeadReconciliationPanelProps) {
  const [target, setTarget] = useState<ShiftOverviewStudent | null>(null)
  const [decision, setDecision] = useState<TicketReconciliationDecision | ''>('')
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [errorMessage, setErrorMessage] = useState('')
  const pendingRef = useRef(false)

  const pendingStudents = students.filter(
    (student) =>
      Boolean(student.hasPending05AReconciliation || student.reconciliation) &&
      !student.isLocked &&
      !student.gradesPublishedAt,
  )

  if (alreadyPublished || gradingFinalized || pendingStudents.length === 0) {
    return null
  }

  const closeDialog = () => {
    if (pendingRef.current) return
    setTarget(null)
    setDecision('')
    setReason('')
    setErrorMessage('')
  }

  const targetRequiresZeroOnly = Boolean(target?.isSuspended || target?.isAbsent)
  const trimmedLength = reason.trim().length
  const isReasonValid = trimmedLength >= 15 && trimmedLength <= 500
  const canSubmit =
    Boolean(target) &&
    Boolean(decision) &&
    (!targetRequiresZeroOnly || decision === 'FORCE_ZERO') &&
    !shiftBlocksAudit &&
    isReasonValid &&
    !busy &&
    typeof officialExamService.resolveTicketReconciliation === 'function'

  const handleSubmit = async () => {
    if (!target || !decision || !canSubmit || pendingRef.current) return
    pendingRef.current = true
    setBusy(true)
    setErrorMessage('')
    try {
      const result = await officialExamService.resolveTicketReconciliation(target.ticketId, {
        resolutionDecision: decision,
        reason: reason.trim(),
      })
      const summary =
        result.resolutionDecision === 'FORCE_ZERO'
          ? `Đã đối soát 05-A vé ${target.studentCode} và ghi nhận 0.00 điểm.`
          : `Đã đối soát 05-A vé ${target.studentCode}: chấm theo bằng chứng hiện có.`
      setTarget(null)
      setDecision('')
      setReason('')
      onResolved(summary)
    } catch (resolveError) {
      setErrorMessage(
        userMessage(resolveError, 'Không thể hoàn tất đối soát hồ sơ 05-A. Vui lòng kiểm tra lại.'),
      )
    } finally {
      pendingRef.current = false
      setBusy(false)
    }
  }

  return (
    <>
      <section
        aria-labelledby="dh-05a-reconciliation-heading"
        className="space-y-3 rounded-2xl border border-[#E5B8C0] bg-[#FFF8F9] p-4 text-sm text-[#6E1A2C]"
      >
        <div className="space-y-1">
          <h2 id="dh-05a-reconciliation-heading" className="font-bold text-[#0F2854]">
            Đối soát hồ sơ bất thường 05-A · {pendingStudents.length} vé cần Giám khảo xử lý
          </h2>
          <p className="text-xs leading-relaxed text-[#526D8F]">
            {shiftBlocksAudit
              ? 'Ca thi đang diễn ra hoặc còn trong 2 phút ân hạn nộp bài cuối ca. Chỉ được chốt đối soát 05-A sau khi hết thời gian ân hạn.'
              : 'Kiểm tra bằng chứng bài làm trước khi quyết định chấm theo dữ liệu đã nhận hoặc ghi nhận 0.00 điểm. Ca thi chỉ có thể khóa sổ và công bố điểm sau khi xử lý hết các vé dưới đây.'}
          </p>
        </div>

        <ul className="divide-y divide-[#EBD1D6] overflow-hidden rounded-xl border border-[#E5B8C0] bg-white">
          {pendingStudents.map((student) => {
            const causeText = student.reconciliation?.cause || 'Cần đối soát bằng chứng bài thi'
            const countsText =
              student.reconciliation?.received != null || student.reconciliation?.missing != null
                ? `Đã nhận ${student.reconciliation?.received ?? 0} · Thiếu ${student.reconciliation?.missing ?? 0}`
                : null
            const awaitingPostShiftDelivery = Boolean(student.reconciliation?.deliveryStatus)
            const disableResolveAction = shiftBlocksAudit || awaitingPostShiftDelivery
            return (
              <li
                key={student.ticketId}
                className="flex flex-wrap items-center justify-between gap-3 px-3.5 py-2.5"
              >
                <div className="min-w-0 space-y-0.5">
                  <p className="font-semibold text-[#0F2854]">
                    Ghế #{String(student.seatNumber).padStart(2, '0')} · {student.studentCode} ·{' '}
                    {student.fullName}
                  </p>
                  <p className="text-xs text-[#526D8F]">
                    {causeText}
                    {countsText ? ` (${countsText})` : ''}
                    {awaitingPostShiftDelivery ? ' · Đang chờ đồng bộ gói khóa sau ca' : ''}
                  </p>
                </div>
                <div className="flex shrink-0 flex-wrap items-center gap-2">
                  {onInspectTicket ? (
                    canInspectTicket && !canInspectTicket(student.ticketId) ? (
                      <span className="inline-flex h-8 items-center rounded-lg border border-slate-200 bg-slate-50 px-2.5 text-xs font-medium text-slate-600">
                        Chưa có bài nộp
                      </span>
                    ) : (
                      <button
                        type="button"
                        className={cn(ds.outlineButton, 'h-8 px-3 text-xs')}
                        onClick={() => onInspectTicket(student.ticketId)}
                      >
                        <Eye className="size-3.5" aria-hidden="true" /> Xem bài làm
                      </button>
                    )
                  ) : null}
                  <button
                    type="button"
                    disabled={disableResolveAction}
                    title={
                      shiftBlocksAudit
                        ? 'Chờ kết thúc ca thi và 2 phút ân hạn đồng bộ'
                        : awaitingPostShiftDelivery
                          ? 'Đang chờ đồng bộ gói bài đã khóa sau ca thi'
                          : undefined
                    }
                    className={cn(ds.primaryButton, 'h-8 px-3 text-xs')}
                    onClick={() => {
                      setTarget(student)
                      setDecision(student.isSuspended || student.isAbsent ? 'FORCE_ZERO' : '')
                      setReason('')
                      setErrorMessage('')
                    }}
                  >
                    <ShieldCheck className="size-3.5" aria-hidden="true" /> Đối soát 05-A
                  </button>
                </div>
              </li>
            )
          })}
        </ul>
      </section>

      <FormDialog
        open={Boolean(target)}
        title="Quyết định đối soát hồ sơ 05-A"
        icon={ShieldCheck}
        variant="calm"
        align="center"
        size="md"
        busy={busy}
        onClose={closeDialog}
        footer={
          <DialogFooter variant="calm">
            <button
              type="button"
              className={ds.outlineButton}
              onClick={closeDialog}
              disabled={busy}
            >
              Hủy
            </button>
            <button
              type="submit"
              form="dh-resolve-05a-form"
              className={ds.primaryButton}
              disabled={!canSubmit}
            >
              {busy ? 'Đang lưu…' : 'Xác nhận đối soát'}
            </button>
          </DialogFooter>
        }
      >
        {target ? (
          <form
            id="dh-resolve-05a-form"
            noValidate
            onSubmit={(event) => {
              event.preventDefault()
              void handleSubmit()
            }}
            className="space-y-4"
          >
            <div className="rounded-xl border border-[#BBD3EC] bg-[#F4F9FD] px-3 py-2.5 text-sm text-[#0F2854]">
              <strong>{target.studentCode}</strong> · {target.fullName} · Ghế #
              {String(target.seatNumber).padStart(2, '0')}
              {target.reconciliation?.cause ? (
                <span className="mt-0.5 block text-xs text-[#526D8F]">
                  Nguyên nhân ghi nhận: {target.reconciliation.cause}
                </span>
              ) : null}
            </div>

            <fieldset className="space-y-2" disabled={busy}>
              <legend className="mb-2 text-sm font-semibold text-[#0F2854]">
                Quyết định đối soát bài thi *
              </legend>
              <label
                className={cn(
                  'flex items-start gap-2.5 rounded-xl border border-[#BBD3EC] bg-white p-3 text-sm text-[#1E3A5F]',
                  targetRequiresZeroOnly ? 'cursor-not-allowed opacity-60' : 'cursor-pointer',
                )}
              >
                <input
                  type="radio"
                  name="dh-ticket-reconciliation-decision"
                  value="GRADE_AS_IS"
                  disabled={targetRequiresZeroOnly}
                  checked={decision === 'GRADE_AS_IS'}
                  onChange={() => {
                    setDecision('GRADE_AS_IS')
                    setErrorMessage('')
                  }}
                  className="mt-0.5 size-4 accent-[#1C4D8D]"
                />
                <span>
                  <strong>Chấm theo bằng chứng hiện có</strong>
                  <span className="mt-0.5 block text-xs text-[#526D8F]">
                    {targetRequiresZeroOnly
                      ? 'Vé đã bị đình chỉ hoặc vắng thi chỉ được chốt ở mức 0.00 điểm.'
                      : 'Giải tỏa cờ đối soát để giữ nguyên kết quả chấm các câu đã nhận hợp lệ.'}
                  </span>
                </span>
              </label>
              <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-[#7F1D1D]">
                <input
                  type="radio"
                  name="dh-ticket-reconciliation-decision"
                  value="FORCE_ZERO"
                  checked={decision === 'FORCE_ZERO'}
                  onChange={() => {
                    setDecision('FORCE_ZERO')
                    setErrorMessage('')
                  }}
                  className="mt-0.5 size-4 accent-rose-700"
                />
                <span>
                  <strong>Ghi nhận 0.00 điểm</strong>
                  <span className="mt-0.5 block text-xs">
                    Áp dụng khi hồ sơ không đủ căn cứ công nhận bài thi sau khi đã kiểm tra bằng chứng.
                  </span>
                </span>
              </label>
            </fieldset>

            <label htmlFor="dh-05a-reason" className="grid gap-1.5 text-sm font-semibold text-[#0F2854]">
              <span className="flex items-center justify-between gap-2">
                <span>Căn cứ đối soát (15–500 ký tự) *</span>
                <span className="font-mono text-xs text-[#526D8F]">{trimmedLength}/500</span>
              </span>
              <textarea
                id="dh-05a-reason"
                rows={4}
                maxLength={500}
                value={reason}
                disabled={busy}
                onChange={(event) => {
                  setReason(event.target.value)
                  setErrorMessage('')
                }}
                className={cn(ds.field, 'min-h-24 resize-y py-2')}
                placeholder="Ghi rõ tình trạng bằng chứng đã đối chiếu và căn cứ ra quyết định."
              />
            </label>

            {errorMessage ? (
              <p role="alert" className="text-sm font-semibold text-rose-700">
                {errorMessage}
              </p>
            ) : null}
          </form>
        ) : null}
      </FormDialog>
    </>
  )
}
