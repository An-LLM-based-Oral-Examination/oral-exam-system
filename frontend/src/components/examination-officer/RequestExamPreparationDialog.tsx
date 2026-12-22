import type { ExamPreparation } from '@/types/examPreparation.types'
import type { ExamDistributionMode } from '@/types/officialExam.types'
import { useMemo, useRef, useState, type FormEvent } from 'react'
import { FileCheck2, LoaderCircle, Send } from 'lucide-react'
import { DialogFooter, FormDialog } from '@/design/overlays'
import { cn } from '@/lib/utils'
import { eoUi } from './eoUi'
import { FieldError } from '@/components/common/formField'
import { fieldInvalidClass, fieldLabelClass } from '@/components/common/formFieldClasses'
import { toast } from '@/components/common/toastStore'
import { examPreparationService } from '@/services/examPreparation.service'
import { extractMf04ErrorCode, preparationError } from '@/lib/examPreparation'
import { MIN_REQUIRED_EXAM_SETS } from './eoFormatters'

interface RequestExamPreparationDialogProps {
  open: boolean
  sessionId: string
  sessionTitle: string
  examDate?: string
  existing?: Pick<ExamPreparation, 'sessionId' | 'notes' | 'deadline' | 'requiredSetCount'> | null
  defaultRequiredSetCount?: number
  suggestedRequiredSetCount?: number
  minRequiredSetCount?: number | null
  maxRequiredSetCount?: number | null
  distributionMode?: ExamDistributionMode
  activeShiftCount?: number
  onGoToCreateShifts?: () => void
  onClose: () => void
  onRequested: () => Promise<void> | void
}

function isShiftsRequiredError(error: unknown): boolean {
  if (extractMf04ErrorCode(error) === 'SHIFTS_REQUIRED_BEFORE_PREPARATION') {
    return true
  }
  if (typeof error === 'object' && error !== null) {
    const rec = error as Record<string, unknown>
    const response =
      typeof rec.response === 'object' && rec.response !== null
        ? (rec.response as Record<string, unknown>)
        : undefined
    const data =
      response && typeof response.data === 'object' && response.data !== null
        ? (response.data as Record<string, unknown>)
        : rec
    const extensions =
      typeof data.extensions === 'object' && data.extensions !== null
        ? (data.extensions as Record<string, unknown>)
        : undefined
    const status =
      typeof response?.status === 'number'
        ? response.status
        : typeof rec.status === 'number'
          ? rec.status
          : undefined
    const haystack = [
      data.detail,
      data.type,
      data.errorCode,
      data.code,
      extensions?.errorCode,
      extensions?.code,
    ]
      .filter((value): value is string => typeof value === 'string' && value.trim().length > 0)
      .join(' ')
    return (
      status === 422 &&
      /SHIFTS_REQUIRED_BEFORE_PREPARATION|shifts-required-before-preparation|chưa có ca thi/i.test(
        haystack,
      )
    )
  }
  return false
}

function buildDefaultDeadlineLocal(examDate?: string): string {
  const now = new Date()
  let target = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000)
  if (examDate) {
    const parsedExam = new Date(`${examDate.slice(0, 10)}T17:00:00`)
    if (!Number.isNaN(parsedExam.getTime())) {
      const oneDayBefore = new Date(parsedExam.getTime() - 24 * 60 * 60 * 1000)
      if (oneDayBefore.getTime() > now.getTime() + 60 * 60 * 1000) {
        target = oneDayBefore
      }
    }
  }
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${target.getFullYear()}-${pad(target.getMonth() + 1)}-${pad(target.getDate())}T${pad(target.getHours())}:${pad(target.getMinutes())}`
}

export function RequestExamPreparationDialog(props: RequestExamPreparationDialogProps) {
  if (!props.open) return null
  const positiveSuggested =
    typeof props.suggestedRequiredSetCount === 'number' && props.suggestedRequiredSetCount > 0
      ? props.suggestedRequiredSetCount
      : undefined
  const effectiveSuggestedCount = Math.max(
    MIN_REQUIRED_EXAM_SETS,
    positiveSuggested ?? props.defaultRequiredSetCount ?? 2,
  )
  return (
    <RequestExamPreparationDialogContent
      key={props.sessionId}
      sessionId={props.sessionId}
      sessionTitle={props.sessionTitle}
      existing={props.existing}
      examDate={props.examDate}
      effectiveSuggestedCount={effectiveSuggestedCount}
      minRequiredSetCount={props.minRequiredSetCount}
      maxRequiredSetCount={props.maxRequiredSetCount}
      distributionMode={props.distributionMode}
      activeShiftCount={props.activeShiftCount}
      onGoToCreateShifts={props.onGoToCreateShifts}
      onClose={props.onClose}
      onRequested={props.onRequested}
    />
  )
}

function RequestExamPreparationDialogContent({
  sessionId,
  sessionTitle,
  examDate,
  existing,
  effectiveSuggestedCount,
  minRequiredSetCount,
  maxRequiredSetCount,
  distributionMode,
  activeShiftCount,
  onGoToCreateShifts,
  onClose,
  onRequested,
}: {
  sessionId: string
  sessionTitle: string
  examDate?: string
  existing?: Pick<ExamPreparation, 'sessionId' | 'notes' | 'deadline' | 'requiredSetCount'> | null
  effectiveSuggestedCount: number
  minRequiredSetCount?: number | null
  maxRequiredSetCount?: number | null
  distributionMode?: ExamDistributionMode
  activeShiftCount?: number
  onGoToCreateShifts?: () => void
  onClose: () => void
  onRequested: () => Promise<void> | void
}) {
  const [requiredSetCountDraft, setRequiredSetCountDraft] = useState<string | null>(null)
  const [deadlineDraft, setDeadlineDraft] = useState<string | null>(null)
  const [notes, setNotes] = useState('')
  const [countError, setCountError] = useState('')
  const [deadlineError, setDeadlineError] = useState('')
  const [notesError, setNotesError] = useState('')
  const [apiError, setApiError] = useState('')
  const [shiftsRequiredError, setShiftsRequiredError] = useState(false)
  const [busy, setBusy] = useState(false)
  const pendingRef = useRef(false)

  const isSharedCountLocked =
    distributionMode === 'SHARED_PER_SHIFT' &&
    typeof maxRequiredSetCount === 'number' &&
    maxRequiredSetCount > 0 &&
    (activeShiftCount ?? 0) > 0
  const effectiveMinCount = Math.max(
    MIN_REQUIRED_EXAM_SETS,
    isSharedCountLocked
      ? maxRequiredSetCount
      : typeof minRequiredSetCount === 'number' && minRequiredSetCount > 0
        ? minRequiredSetCount
        : MIN_REQUIRED_EXAM_SETS,
  )
  const effectiveMaxCount =
    typeof maxRequiredSetCount === 'number' && maxRequiredSetCount > 0
      ? Math.max(effectiveMinCount, maxRequiredSetCount)
      : undefined
  const defaultDeadline = useMemo(() => buildDefaultDeadlineLocal(examDate), [examDate])
  const requiredSetCount = isSharedCountLocked
    ? String(maxRequiredSetCount)
    : (requiredSetCountDraft ?? String(existing?.requiredSetCount ?? effectiveSuggestedCount))
  const deadline = deadlineDraft ?? defaultDeadline

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (pendingRef.current) return

    const parsedCount = isSharedCountLocked ? maxRequiredSetCount : Number(requiredSetCount)
    const parsedDeadline = new Date(deadline)
    const trimmedNotes = notes.trim()

    let hasError = false
    if (!Number.isInteger(parsedCount) || parsedCount < effectiveMinCount) {
      setCountError(
        effectiveMinCount > 1
          ? `Số bộ đề cần chuẩn bị phải tối thiểu ${effectiveMinCount} bộ theo các ca và thí sinh hiện tại.`
          : 'Số bộ đề cần chuẩn bị phải là số nguyên lớn hơn 0.',
      )
      hasError = true
    } else if (effectiveMaxCount !== undefined && parsedCount > effectiveMaxCount) {
      setCountError(
        distributionMode === 'SHARED_PER_SHIFT'
          ? `Môn Tiếng Anh chỉ dùng đúng ${effectiveMaxCount} bộ đề cho ${effectiveMaxCount} ca thi (muốn thêm bộ đề hãy tạo thêm ca thi khác khung giờ).`
          : `Số bộ đề không được vượt trần ${effectiveMaxCount} bộ theo sức chứa các ca thi hiện tại.`,
      )
      hasError = true
    } else {
      setCountError('')
    }

    if (!existing && (!deadline || Number.isNaN(parsedDeadline.getTime()) || parsedDeadline.getTime() <= Date.now())) {
      setDeadlineError('Hạn bàn giao bộ đề phải nằm ở thời điểm tương lai.')
      hasError = true
    } else {
      setDeadlineError('')
    }

    if (trimmedNotes.length > 2000) {
      setNotesError('Ghi chú không được vượt quá 2000 ký tự.')
      hasError = true
    } else {
      setNotesError('')
    }

    if (hasError) return

    pendingRef.current = true
    setBusy(true)
    setApiError('')
    setShiftsRequiredError(false)
    try {
      if (existing) {
        await examPreparationService.updateCount(existing, parsedCount)
        toast.success('Đã cập nhật số bộ đề yêu cầu.')
      } else {
        await examPreparationService.request(sessionId, {
          requiredSetCount: parsedCount,
          deadline: parsedDeadline.toISOString(),
          notes: trimmedNotes || null,
        })
        toast.success('Đã gửi yêu cầu chuẩn bị đề thi cho Trưởng Bộ môn.')
      }
      await Promise.resolve(onRequested())
      onClose()
    } catch (requestError) {
      if (isShiftsRequiredError(requestError)) {
        const message =
          'Chưa thể gửi yêu cầu chuẩn bị đề vì đợt thi chưa có ca thi nào. Vui lòng quay lại Bước 2 để tạo ít nhất 1 ca thi trước.'
        setShiftsRequiredError(true)
        setApiError(message)
      } else {
        const message = preparationError(requestError)
        setApiError(message)
      }
    } finally {
      pendingRef.current = false
      setBusy(false)
    }
  }

  return (
    <FormDialog
      open
      align="center"
      size="md"
      variant="calm"
      icon={FileCheck2}
      eyebrow="CHUẨN BỊ ĐỀ THI"
      title={existing ? 'Điều chỉnh số bộ đề' : 'Gửi yêu cầu chuẩn bị đề thi'}
      busy={busy}
      onClose={() => !busy && onClose()}
      footer={
        <DialogFooter variant="calm">
          <button
            type="button"
            className={eoUi.btnOutline}
            onClick={onClose}
            disabled={busy}
          >
            Hủy
          </button>
          <button
            type="submit"
            form="eo-request-preparation-form"
            className={eoUi.btnPrimary}
            disabled={busy}
          >
            {busy ? <LoaderCircle className="size-4 animate-spin" /> : <Send className="size-4" />}
            {busy ? 'Đang gửi…' : existing ? 'Lưu số bộ đề' : 'Gửi yêu cầu cho Trưởng BM'}
          </button>
        </DialogFooter>
      }
    >
      <form
        id="eo-request-preparation-form"
        noValidate
        onSubmit={(event) => void handleSubmit(event)}
        className="grid gap-3.5"
      >
        <p className={cn(eoUi.insetBox, 'px-3.5 py-2.5 text-xs text-[#1E3A5F]')}>
          Đợt thi: <strong className="font-semibold text-[#0F2854]">{sessionTitle}</strong>.{' '}
          {activeShiftCount === 0 ? (
            <>
              Mức đề xuất mặc định khi chưa xếp ca:{' '}
              <strong className="font-semibold text-[#1C4D8D]">{effectiveSuggestedCount} bộ đề</strong>
            </>
          ) : (
            <>
              Gợi ý theo cấu hình ca thi hiện tại:{' '}
              <strong className="font-semibold text-[#1C4D8D]">{effectiveSuggestedCount} bộ đề</strong>
              {typeof activeShiftCount === 'number' ? ` (${activeShiftCount} phòng thi đang mở)` : ''}
            </>
          )}
          . Sau khi gửi, yêu cầu sẽ hiển thị trên cổng Trưởng Bộ môn để chọn từ Ngân hàng Bộ Đề
          hoặc phân công soạn bổ sung.
        </p>

        {activeShiftCount === 0 && !apiError ? (
          <div
            role="status"
            className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-blue-200/80 bg-blue-50/60 px-3.5 py-2.5 text-xs font-medium text-[#1E3A5F]"
          >
            <span>
              Đợt thi hiện chưa có ca thi — bạn vẫn có thể đặt đề sớm cho Trưởng Bộ môn và tạo ca
              thi sau ở Bước 2 trước khi phân bổ thí sinh.
            </span>
            {onGoToCreateShifts ? (
              <button
                type="button"
                className={cn(eoUi.btnOutline, 'h-8 px-3 text-xs')}
                onClick={() => {
                  onClose()
                  onGoToCreateShifts()
                }}
              >
                Sang Bước 2 · Tạo Ca
              </button>
            ) : null}
          </div>
        ) : null}

        {apiError ? (
          <div
            role="alert"
            className="space-y-2 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-medium text-rose-700"
          >
            <p>{apiError}</p>
            {shiftsRequiredError && onGoToCreateShifts ? (
              <button
                type="button"
                className={cn(eoUi.btnOutline, 'h-8 px-3 text-xs')}
                onClick={() => {
                  onClose()
                  onGoToCreateShifts()
                }}
              >
                Chuyển về Bước 2 · Tạo Ca thi
              </button>
            ) : null}
          </div>
        ) : null}

        <div className="grid gap-3 sm:grid-cols-2">
          <label
            htmlFor="prep-required-sets"
            className={cn('grid gap-1.5', fieldLabelClass(Boolean(countError)))}
          >
            <span>
              Số bộ đề cần chuẩn bị <span className="text-red-600" aria-hidden="true">*</span>
            </span>
            <input
              id="prep-required-sets"
              type="number"
              min={effectiveMinCount}
              max={effectiveMaxCount}
              step={1}
              readOnly={isSharedCountLocked}
              disabled={busy || isSharedCountLocked}
              aria-invalid={Boolean(countError)}
              className={cn(
                eoUi.inputField,
                isSharedCountLocked && 'cursor-not-allowed bg-slate-100 text-[#0F2854]',
                countError && fieldInvalidClass,
              )}
              value={requiredSetCount}
              onChange={(event) => {
                if (isSharedCountLocked) return
                setRequiredSetCountDraft(event.target.value)
                if (countError) setCountError('')
              }}
            />
            {isSharedCountLocked ? (
              <span className="text-[11px] font-medium text-[#526781]">
                {existing && existing.requiredSetCount !== maxRequiredSetCount
                  ? `Hiện đang lưu ${existing.requiredSetCount} bộ đề — bấm "Lưu số bộ đề" để đồng bộ về đúng ${maxRequiredSetCount} bộ theo số ca hiện tại (1 ca = 1 bộ đề).`
                  : 'Môn Tiếng Anh (SHARED_PER_SHIFT) dùng chung đúng 1 bộ đề cho mỗi ca thi — muốn tăng số bộ đề hãy tạo thêm ca thi ở khung giờ khác.'}
              </span>
            ) : effectiveMaxCount !== undefined ? (
              <span className="text-[11px] font-medium text-[#526781]">
                Phạm vi hợp lệ theo các ca hiện tại: {effectiveMinCount}–{effectiveMaxCount} bộ đề.
              </span>
            ) : null}
            <FieldError message={countError} />
          </label>

          {!existing && (
          <label
            htmlFor="prep-deadline"
            className={cn('grid gap-1.5', fieldLabelClass(Boolean(deadlineError)))}
          >
            <span>
              Hạn bàn giao bộ đề <span className="text-red-600" aria-hidden="true">*</span>
            </span>
            <input
              id="prep-deadline"
              type="datetime-local"
              disabled={busy}
              aria-invalid={Boolean(deadlineError)}
              className={cn(eoUi.inputField, deadlineError && fieldInvalidClass)}
              value={deadline}
              onChange={(event) => {
                setDeadlineDraft(event.target.value)
                if (deadlineError) setDeadlineError('')
              }}
            />
            <FieldError message={deadlineError} />
          </label>
          )}
        </div>

        {!existing && (
        <label
          htmlFor="prep-notes"
          className={cn('grid gap-1.5', fieldLabelClass(Boolean(notesError)))}
        >
          Ghi chú cho Trưởng Bộ môn (tùy chọn)
          <textarea
            id="prep-notes"
            rows={3}
            maxLength={2000}
            disabled={busy}
            aria-invalid={Boolean(notesError)}
            className={cn(eoUi.textareaField, 'min-h-24 resize-none py-2', notesError && fieldInvalidClass)}
            placeholder="Ví dụ: Cần bàn giao trước ngày thi 2 ngày, bao gồm các bộ đề dự phòng…"
            value={notes}
            onChange={(event) => {
              setNotes(event.target.value)
              if (notesError) setNotesError('')
            }}
          />
          <FieldError message={notesError} />
        </label>
        )}
      </form>
    </FormDialog>
  )
}
