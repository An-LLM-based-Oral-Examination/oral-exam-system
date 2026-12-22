import { ReviewScoreFields } from '@/components/rubric/ReviewScoreFields'
import { eoUi } from '@/components/examination-officer/eoUi'
import { useState, type FormEvent } from 'react'
import { AlertCircle, CheckCircle2, LockKeyhole, Save } from 'lucide-react'
import { FieldError } from '@/components/common/formField'
import { fieldInvalidClass, fieldLabelClass } from '@/components/common/formFieldClasses'
import { cn } from '@/lib/utils'

interface ScoreOverrideFormProps {
  dialogFormId?: string
  weightedScore?: number | null
  initialScore?: number | null
  maxPoints?: number | null
  sectionLabel?: string | null
  questionTypeName?: string | null
  isLocked: boolean
  isSaving?: boolean
  persistenceAvailable?: boolean
  onSaveOverride?: (newScore: number, reason: string) => Promise<void> | void
}

export function ScoreOverrideForm({
  dialogFormId,
  weightedScore,
  initialScore,
  maxPoints = null,
  sectionLabel = null,
  questionTypeName = null,
  isLocked,
  isSaving = false,
  persistenceAvailable = true,
  onSaveOverride,
}: ScoreOverrideFormProps) {
  const maximum = dialogFormId && maxPoints != null && maxPoints > 0 ? maxPoints : 10
  const initialPoints = !dialogFormId ? initialScore : weightedScore ??
    (initialScore == null ? null : Math.round(initialScore * maximum * 10) / 100)
  const [scoreInput, setScoreInput] = useState(() =>
    initialPoints === null || initialPoints === undefined ? '' : String(initialPoints),
  )
  const [reason, setReason] = useState('')
  const [scoreError, setScoreError] = useState('')
  const [reasonError, setReasonError] = useState('')

  const parsedScore = scoreInput.trim() === '' ? Number.NaN : Number(scoreInput)
  const isReadOnly = isLocked || !persistenceAvailable || !onSaveOverride
  const isScoreInRange = Number.isFinite(parsedScore) && parsedScore >= 0 && parsedScore <= 10
  const convertedWeightedScore =
    typeof maxPoints === 'number' &&
    Number.isFinite(maxPoints) &&
    maxPoints > 0 &&
    isScoreInRange
      ? Math.round(((parsedScore * maxPoints) / 10) * 100) / 100
      : null

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (isReadOnly || !onSaveOverride) return

    const nextScoreError =
      scoreInput.trim() === ''
        ? 'Vui lòng nhập điểm từ 0 đến ' + maximum + '.'
        : !Number.isFinite(parsedScore) || parsedScore < 0 || parsedScore > maximum
          ? 'Điểm phải từ 0 đến ' + maximum + '.'
          : ''
    const nextReasonError =
      reason.trim().length < 10 ? 'Bắt buộc nhập lý do giải trình khi điều chỉnh điểm (tối thiểu 10 ký tự).' : ''
    setScoreError(nextScoreError)
    setReasonError(nextReasonError)
    if (nextScoreError || nextReasonError) return

    // The API expects a score out of ten. Preserve the original if the displayed value was rounded.
    const rawScore = !dialogFormId ? parsedScore : parsedScore === initialPoints && initialScore != null
      ? initialScore
      : (parsedScore * 10) / maximum
    await onSaveOverride(rawScore, reason.trim())
  }

  return (
    <form
      id={dialogFormId}
      noValidate
      onSubmit={handleSubmit}
      className={dialogFormId ? undefined : 'overflow-hidden rounded-2xl border border-[#9EB7D2] bg-white shadow-[0_8px_22px_rgba(31,61,105,0.06)]'}
      aria-labelledby={dialogFormId ? undefined : 'score-review-title'}
    >
      {!dialogFormId && <div className="flex flex-col gap-3 border-b border-[#CBD8E6] px-4 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-5">
        <div>
          <h3 id="score-review-title" className="text-sm font-bold text-[#0F2854]">
            Điểm hậu kiểm của giảng viên
          </h3>
          <p className="mt-1 text-xs text-[#1E3A5F]">
            Mọi thay đổi phải có giải trình trước khi công bố điểm toàn ca.
          </p>
        </div>
        <span
          className={`inline-flex w-fit items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-bold ${
            isLocked
              ? 'border border-[#f0c5c9] bg-[#fff1f2] text-[#ad3541]'
              : 'border border-[#9EB7D2] bg-[#4988C4]/16 text-[#1C4D8D]'
          }`}
        >
          {isLocked ? (
            <LockKeyhole className="size-3.5" aria-hidden="true" />
          ) : (
            <CheckCircle2 className="size-3.5" aria-hidden="true" />
          )}
          {isLocked ? 'Đã khóa điểm chính thức' : 'Đang hậu kiểm'}
        </span>
      </div>}

      <div className={dialogFormId ? "space-y-3" : "space-y-3 p-4 sm:p-5"}>
        {!persistenceAvailable && !isLocked && (
          <div className="flex gap-2 rounded-xl border border-[#f0deb9] bg-[#fff9ec] p-3 text-xs leading-relaxed text-[#80591d]">
            <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            <p>
              Chức năng lưu điểm hậu kiểm chưa được kích hoạt trên hệ thống. Biểu mẫu được khóa để
              tránh hiển thị kết quả chưa được ghi nhận.
            </p>
          </div>
        )}

        <div className={cn("grid gap-3", !dialogFormId && "sm:grid-cols-[150px_minmax(0,1fr)]")}>
          {dialogFormId ? (
            <div>
            <ReviewScoreFields inputId="audit-score" originalLabel="Điểm hiện tại" originalScore={initialPoints}
              maximum={maximum} scoreLabel="Điểm sau hậu kiểm" score={scoreInput} scoreError={scoreError}
              busy={isReadOnly || isSaving} onChange={value => { setScoreInput(value); setScoreError('') }} />
            {(!maxPoints || maxPoints < 0) && (
              <p className="mt-2 text-xs text-amber-800">Chưa có trọng số câu hỏi. Nhập điểm gốc trên thang 10.</p>
            )}
            </div>
          ) : (
          <label className="block">
            <span className={fieldLabelClass(Boolean(scoreError))}>
              Điểm chính thức
            </span>
            <div
              className={cn(
                'mt-1.5 flex items-baseline gap-1 rounded-xl border border-[#7290B0] bg-white px-3 py-2.5 focus-within:border-[#6991ee] focus-within:ring-2 focus-within:ring-[#BDE8F5]',
                scoreError && fieldInvalidClass,
              )}
            >
              <input
                type="number"
                min="0"
                max="10"
                step="0.1"
                value={scoreInput}
                aria-invalid={Boolean(scoreError)}
                onChange={(event) => {
                  setScoreInput(event.target.value)
                  setScoreError('')
                }}
                disabled={isReadOnly || isSaving}
                className="min-w-0 flex-1 bg-transparent font-mono text-lg font-black text-[#0F2854] outline-none disabled:cursor-not-allowed disabled:opacity-60"
              />
              <span className="text-xs font-bold text-[#1E3A5F]">/10</span>
            </div>
            {convertedWeightedScore !== null && typeof maxPoints === 'number' && (
              <div className="mt-2 rounded-lg border border-[#9EB7D2] bg-[#E7F3FB] px-2.5 py-1.5 text-xs font-bold text-[#1C4D8D] tabular-nums">
                Quy đổi: {convertedWeightedScore.toFixed(2)} / {maxPoints.toFixed(2)} đ
                {sectionLabel || questionTypeName ? (
                  <span className="mt-0.5 block font-medium text-[#1E3A5F]">
                    {[sectionLabel, questionTypeName].filter(Boolean).join(' · ')}
                  </span>
                ) : null}
              </div>
            )}
            <FieldError message={scoreError} />
          </label>
          )}

          <label className="block">
            {dialogFormId ? (
              <span className="mb-1 block text-sm font-bold text-[#0F2854]">Lý do điều chỉnh</span>
            ) : <span className={cn(fieldLabelClass(Boolean(reasonError)), 'flex items-center justify-between gap-2')}>
              Lý do điều chỉnh
              <span className="text-[#b33c48] normal-case">Bắt buộc khi điều chỉnh</span>
            </span>}
            <textarea
              rows={dialogFormId ? 3 : undefined}
              value={reason}
              onChange={(event) => {
                setReason(event.target.value)
                setReasonError('')
              }}
              disabled={isReadOnly || isSaving}
              minLength={10}
              maxLength={2000}
              aria-invalid={Boolean(reasonError)}
              placeholder={dialogFormId ? 'Nêu căn cứ điều chỉnh điểm…' : 'Đối chiếu bản ghi âm, nội dung trả lời và từng tiêu chí chấm điểm trước khi giải trình...'}
              className={cn(
                dialogFormId ? eoUi.inputField : 'mt-1.5 min-h-24 w-full resize-y rounded-xl border border-[#4988C4] bg-white px-3 py-2.5 text-xs leading-relaxed text-[#0F2854] transition outline-none placeholder:text-[#27476E] focus:border-[#6991ee] focus:ring-2 focus:ring-[#4988C4]/30 disabled:cursor-not-allowed disabled:opacity-60',
                dialogFormId && 'h-auto resize-none overflow-y-auto py-2.5',
                reasonError && fieldInvalidClass,
              )}
            />
            {dialogFormId && !reasonError ? <span className="mt-1 block text-xs text-[#526D8F]">Tối thiểu 10 ký tự</span> : <FieldError message={reasonError} />}
          </label>
        </div>
      </div>

      {!dialogFormId && <div className="flex justify-end border-t border-[#CBD8E6] bg-white px-4 py-3 sm:px-5">
        <button
          type="submit"
          disabled={isReadOnly || isSaving}
          className="inline-flex min-h-10 items-center justify-center gap-2 rounded-xl bg-[#1C4D8D] px-4 text-xs font-bold text-white shadow-[0_8px_20px_rgba(36,94,234,0.2)] transition duration-200 enabled:hover:-translate-y-0.5 enabled:hover:bg-[#0F2854] enabled:hover:shadow-[0_12px_22px_rgba(15,40,84,0.28)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1C4D8D] disabled:cursor-not-allowed disabled:bg-[#aab8cb] disabled:shadow-none motion-reduce:transform-none"
        >
          <Save className="size-4" aria-hidden="true" />
          {isSaving ? 'Đang lưu...' : 'Lưu điểm hậu kiểm'}
        </button>
      </div>}
    </form>
  )
}
