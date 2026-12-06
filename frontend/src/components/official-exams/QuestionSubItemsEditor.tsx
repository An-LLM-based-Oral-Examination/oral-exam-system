import { Check, ListChecks, Lock, Plus, Trash2 } from 'lucide-react'
import { FieldError } from '@/components/common/formField'
import { fieldInvalidClass, fieldLabelClass } from '@/components/common/formFieldClasses'
import { ds } from '@/design/system'
import { computeSubItemScaledPoints } from '@/lib/mf04V4Archetypes'
import { cn } from '@/lib/utils'

export interface ExamQuestionItemDraft {
  id?: string
  localId?: string
  orderIndex: number
  promptText: string
  expectedAnswer: string
  scoringNotes: string
  internalWeight: number
  internalWeightInput?: string
  promptTtsAudioKey?: string | null
}

export interface QuestionSubItemsEditorProps {
  items: ExamQuestionItemDraft[]
  minItems?: number
  maxItems?: number
  slotMaxPoints?: number | null
  readOnly?: boolean
  disabled?: boolean
  errors?: Record<string, string>
  onChange: (nextItems: ExamQuestionItemDraft[]) => void
}

function createSubItemKey(index: number): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID()
  }
  return `sub-item-${Date.now()}-${index}`
}

function reindexItems(items: ExamQuestionItemDraft[]): ExamQuestionItemDraft[] {
  return items.map((item, idx) => ({
    ...item,
    orderIndex: idx + 1,
  }))
}

export function QuestionSubItemsEditor({
  items,
  minItems = 0,
  maxItems = 20,
  slotMaxPoints = null,
  readOnly = false,
  disabled = false,
  errors = {},
  onChange,
}: QuestionSubItemsEditorProps) {
  const effectiveMin = Math.max(0, minItems)
  const effectiveMax = Math.max(effectiveMin, Math.min(20, maxItems))
  const isInCorridor = items.length >= effectiveMin && items.length <= effectiveMax
  const hasSlotMaxPoints =
    typeof slotMaxPoints === 'number' && Number.isFinite(slotMaxPoints) && slotMaxPoints > 0

  const scaledPoints = hasSlotMaxPoints ? computeSubItemScaledPoints(items, slotMaxPoints) : []
  const totalInternalWeight = items.reduce(
    (sum, item) => sum + (Number.isFinite(item.internalWeight) && item.internalWeight > 0 ? item.internalWeight : 0),
    0,
  )
  const totalScaledPoints = scaledPoints.reduce((sum, pts) => sum + pts, 0)

  const addItem = () => {
    if (readOnly || disabled || items.length >= effectiveMax) return
    const nextItem: ExamQuestionItemDraft = {
      localId: createSubItemKey(items.length + 1),
      orderIndex: items.length + 1,
      promptText: '',
      expectedAnswer: '',
      scoringNotes: '',
      internalWeight: 1,
      internalWeightInput: '1',
      promptTtsAudioKey: null,
    }
    onChange(reindexItems([...items, nextItem]))
  }

  const removeItem = (removeIndex: number) => {
    if (readOnly || disabled || items.length <= effectiveMin) return
    onChange(reindexItems(items.filter((_, idx) => idx !== removeIndex)))
  }

  const updateItem = (targetIndex: number, patch: Partial<ExamQuestionItemDraft>) => {
    if (readOnly || disabled) return
    onChange(
      reindexItems(
        items.map((item, idx) => (idx === targetIndex ? { ...item, ...patch } : item)),
      ),
    )
  }

  const updateWeight = (targetIndex: number, rawValue: string) => {
    if (readOnly || disabled) return
    const trimmed = rawValue.trim()
    const parsed = trimmed === '' ? Number.NaN : Number(trimmed)
    updateItem(targetIndex, {
      internalWeightInput: rawValue,
      internalWeight: parsed,
    })
  }

  return (
    <div className="space-y-3 rounded-xl border border-[#9EB7D2] bg-[#F8FBFE] p-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-1.5">
            <ListChecks className="size-4 shrink-0 text-[#1C4D8D]" aria-hidden="true" />
            <h4 className="text-xs font-bold tracking-[0.06em] text-[#0F2854] uppercase">
              Câu con do giảng viên soạn ({items.length}/{effectiveMax})
            </h4>
          </div>
          <p className="mt-0.5 text-xs text-[#1E3A5F]">
            Trưởng bộ môn đặt khoảng số câu và điểm tối đa của phần. Bạn chọn số câu thực tế,
            viết nội dung, đáp án và chia trọng số; hệ thống quy đổi về điểm của phần. Các câu con
            dùng chung thời gian của phần.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {effectiveMax > 0 && (
            <span
              className={cn(
                'inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-bold tabular-nums',
                isInCorridor
                  ? 'border-[#a9dfc7] bg-[#eaf8f1] text-[#14765e]'
                  : 'border-[#efbdc6] bg-[#fff0f1] text-[#b8344b]',
              )}
            >
              {isInCorridor && <Check className="size-3" aria-hidden="true" />}
              Cho phép {effectiveMin}–{effectiveMax} câu con
            </span>
          )}
          {readOnly ? (
            <span className="inline-flex items-center gap-1 rounded-full border border-[#CBD8E6] bg-white px-2.5 py-0.5 text-[11px] font-bold text-[#1E3A5F]">
              <Lock className="size-3" aria-hidden="true" />
              Từ ngân hàng · Khóa cứng
            </span>
          ) : (
            <button
              type="button"
              disabled={disabled || items.length >= effectiveMax}
              onClick={addItem}
              className="inline-flex min-h-8 items-center gap-1 rounded-xl border border-[#4988C4] bg-white px-2.5 text-xs font-bold text-[#1C4D8D] transition hover:bg-[#E7F3FB] disabled:cursor-not-allowed disabled:opacity-45"
            >
              <Plus className="size-3.5" aria-hidden="true" />
              Thêm câu con ({items.length}/{effectiveMax})
            </button>
          )}
        </div>
      </div>

      {!readOnly && items.length < effectiveMin && (
        <p className="rounded-lg border border-[#eed39a] bg-[#fff4df] px-3 py-2 text-xs font-semibold text-[#855209]" role="status">
          Cần thêm {effectiveMin - items.length} câu con để đạt mức tối thiểu của phần.
        </p>
      )}

      {items.length === 0 ? (
        <p className="rounded-xl border border-dashed border-[#9EB7D2] bg-white px-3 py-3 text-xs text-[#1E3A5F]">
          {readOnly
            ? 'Câu hỏi này không có câu hỏi con.'
            : 'Chưa có câu hỏi con nào. Nhấn “Thêm câu con” để bổ sung trong khung cho phép.'}
        </p>
      ) : (
        <div className="space-y-2.5">
          {items.map((item, idx) => {
            const promptErr = errors[`item-${idx}-prompt`]
            const expectedErr = errors[`item-${idx}-expected`]
            const notesErr = errors[`item-${idx}-notes`]
            const weightErr = errors[`item-${idx}-weight`]
            const weightDisplay =
              item.internalWeightInput !== undefined
                ? item.internalWeightInput
                : Number.isFinite(item.internalWeight)
                  ? String(item.internalWeight)
                  : ''
            const scaled = scaledPoints[idx]
            return (
              <div
                key={item.id ?? item.localId ?? `sub-item-row-${idx}`}
                className="space-y-2.5 rounded-xl border border-[#CBD8E6] bg-white p-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs font-bold text-[#0F2854]">
                      Câu hỏi con #{idx + 1}
                    </span>
                    {hasSlotMaxPoints && typeof scaled === 'number' && (
                      <span className="inline-flex items-center rounded-full border border-[#9EB7D2] bg-[#E7F3FB] px-2 py-0.5 font-mono text-[11px] font-bold text-[#1C4D8D] tabular-nums">
                        → {scaled.toFixed(2)} đ
                      </span>
                    )}
                  </div>
                  {!readOnly && (
                    <button
                      type="button"
                      disabled={disabled || items.length <= effectiveMin}
                      aria-label={`Xóa câu con ${idx + 1}`}
                      onClick={() => removeItem(idx)}
                      className="inline-flex size-7 items-center justify-center rounded-lg border border-rose-500 bg-red-50 text-red-700 transition hover:bg-red-100 disabled:cursor-not-allowed disabled:opacity-35"
                    >
                      <Trash2 className="size-3.5" aria-hidden="true" />
                    </button>
                  )}
                </div>

                <label className="block min-w-0">
                  <span className={fieldLabelClass(Boolean(promptErr))}>
                    Nội dung câu hỏi con #{idx + 1} <span className="text-[#c2415b]">*</span>
                  </span>
                  <textarea
                    rows={2}
                    value={item.promptText}
                    readOnly={readOnly}
                    disabled={disabled || readOnly}
                    aria-label={`Câu hỏi con #${idx + 1}`}
                    aria-invalid={Boolean(promptErr)}
                    placeholder="Nhập yêu cầu cụ thể mà thí sinh cần trả lời cho ý này..."
                    onChange={(event) => updateItem(idx, { promptText: event.target.value })}
                    className={cn(
                      'mt-1 w-full resize-y rounded-xl border border-[#4988C4] bg-white px-3 py-2 text-xs leading-relaxed text-[#0F2854] outline-none focus:ring-2 focus:ring-[#4988C4]/30 disabled:bg-[#F4F8FC] disabled:text-[#1E3A5F]',
                      promptErr && fieldInvalidClass,
                    )}
                  />
                  <FieldError message={promptErr} />
                </label>

                <label className="block min-w-0">
                  <span className={fieldLabelClass(Boolean(expectedErr))}>
                    Đáp án chuẩn #{idx + 1} <span className="text-[#c2415b]">*</span>
                  </span>
                  <textarea
                    rows={2}
                    value={item.expectedAnswer}
                    readOnly={readOnly}
                    disabled={disabled || readOnly}
                    aria-label={`Đáp án chuẩn câu con #${idx + 1}`}
                    aria-invalid={Boolean(expectedErr)}
                    placeholder="Đáp án chuẩn hoặc các ý bắt buộc cần nêu cho câu con này..."
                    onChange={(event) => updateItem(idx, { expectedAnswer: event.target.value })}
                    className={cn(
                      'mt-1 w-full resize-y rounded-xl border border-[#4988C4] bg-white px-3 py-2 text-xs leading-relaxed text-[#0F2854] outline-none focus:ring-2 focus:ring-[#4988C4]/30 disabled:bg-[#F4F8FC] disabled:text-[#1E3A5F]',
                      expectedErr && fieldInvalidClass,
                    )}
                  />
                  <FieldError message={expectedErr} />
                </label>

                <div className="grid min-w-0 gap-2.5 sm:grid-cols-[minmax(0,1fr)_136px]">
                  <label className="block min-w-0">
                    <span className={fieldLabelClass(Boolean(notesErr))}>
                      Tiêu chí / điểm bán phần (1 dòng)
                    </span>
                    <input
                      type="text"
                      value={item.scoringNotes}
                      readOnly={readOnly}
                      disabled={disabled || readOnly}
                      maxLength={500}
                      aria-label={`Tiêu chí câu con #${idx + 1}`}
                      aria-invalid={Boolean(notesErr)}
                      placeholder="Ví dụ: Nêu đúng nguyên nhân được 50%, có ví dụ đủ 100%"
                      onChange={(event) => updateItem(idx, { scoringNotes: event.target.value })}
                      className={cn(
                        'mt-1 min-h-9 w-full rounded-xl border border-[#4988C4] bg-white px-3 text-xs text-[#0F2854] outline-none focus:ring-2 focus:ring-[#4988C4]/30 disabled:bg-[#F4F8FC] disabled:text-[#1E3A5F]',
                        notesErr && fieldInvalidClass,
                      )}
                    />
                    <FieldError message={notesErr} />
                  </label>

                  <label className="block min-w-0">
                    <span className={fieldLabelClass(Boolean(weightErr))}>
                      Trọng số câu con <span className="text-[#c2415b]">*</span>
                    </span>
                    <input
                      type="number"
                      min="0.01"
                      step="0.5"
                      value={weightDisplay}
                      readOnly={readOnly}
                      disabled={disabled || readOnly}
                      aria-label={`Trọng số câu con #${idx + 1}`}
                      aria-invalid={Boolean(weightErr)}
                      onChange={(event) => updateWeight(idx, event.target.value)}
                      className={cn(
                        'mt-1 min-h-9 w-full rounded-xl border border-[#4988C4] bg-white px-2 text-center font-mono text-xs font-black text-[#0F2854] outline-none focus:ring-2 focus:ring-[#4988C4]/30 disabled:bg-[#F4F8FC] disabled:text-[#1E3A5F]',
                        weightErr && fieldInvalidClass,
                      )}
                    />
                    <FieldError message={weightErr} />
                  </label>
                </div>
              </div>
            )
          })}
        </div>
      )}

      {items.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#CBD8E6] bg-white px-3 py-2 text-xs font-semibold text-[#1E3A5F] tabular-nums">
          <span>
            Tổng trọng số:{' '}
            <strong className="font-mono text-[#0F2854]">{totalInternalWeight.toFixed(2)}</strong>
          </span>
          {hasSlotMaxPoints ? (
            <span className={ds.successChip}>
              Điểm phần sau quy đổi: {totalScaledPoints.toFixed(2)} / {slotMaxPoints.toFixed(2)} đ
            </span>
          ) : (
            <span className="text-[11px] text-[#1E3A5F]">
              Sẽ tự quy đổi theo trọng số vị trí khi ghép vào Khung đề thi thật.
            </span>
          )}
        </div>
      )}

      <FieldError message={errors.items} />
    </div>
  )
}
