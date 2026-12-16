import {groupRows} from '@/lib/paperPresentation'
import type {ItemGroupRule} from '@/types/mf04V3.types'
import {QuestionAudioStimulusField} from './QuestionAudioStimulusField'
import { ChevronDown, ListChecks, Lock, Plus, Trash2 } from 'lucide-react'
import { FieldError } from '@/components/common/formField'
import { fieldInvalidClass, fieldLabelClass } from '@/components/common/formFieldClasses'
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
  groups?:ItemGroupRule[]|null
  questionId?:string
  itemAudio?:boolean
  courseId?:string
  onUploading?:(busy:boolean)=>void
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
  groups,itemAudio,questionId,courseId,onUploading, minItems = 0,
  maxItems = 20,
  slotMaxPoints = null,
  readOnly = false,
  disabled = false,
  errors = {},
  onChange,
}: QuestionSubItemsEditorProps) {
  const rows=groupRows(groups)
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
    <div className="space-y-[10px] rounded-xl border border-[#9EB7D2] bg-[#F8FBFE] p-[12px]">
      <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <ListChecks className="size-4 shrink-0 text-[#1C4D8D]" aria-hidden="true" />
            <h4 className="text-xs font-bold tracking-[0.06em] text-[#0F2854] uppercase">
              Câu hỏi con
            </h4>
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
              {effectiveMin === effectiveMax ? effectiveMax : `${effectiveMin}–${effectiveMax}`} câu
            </span>
          )}
          {readOnly ? (
            <span className="inline-flex items-center gap-1 rounded-full border border-[#CBD8E6] bg-white px-2.5 py-0.5 text-[11px] font-bold text-[#1E3A5F]">
              <Lock className="size-3" aria-hidden="true" />
              Chỉ đọc
            </span>
          ) : (
            <button
              type="button"
              disabled={disabled || items.length >= effectiveMax}
              onClick={addItem}
              className="inline-flex min-h-8 items-center gap-1 rounded-xl border border-[#4988C4] bg-white px-2.5 text-xs font-bold text-[#1C4D8D] transition duration-200 enabled:hover:-translate-y-0.5 enabled:hover:border-[#1C4D8D] enabled:hover:bg-[#E7F3FB] enabled:hover:shadow-[0_4px_10px_rgba(15,40,84,0.12)] focus-visible:outline-2 focus-visible:outline-[#1C4D8D] disabled:cursor-not-allowed disabled:opacity-45 motion-reduce:transform-none"
            >
              <Plus className="size-3.5" aria-hidden="true" />
              Thêm câu con ({items.length}/{effectiveMax})
            </button>
          )}
        </div>
      </div>

      {!readOnly && items.length < effectiveMin && (
        <p className="rounded-lg border border-[#eed39a] bg-[#fff4df] px-3 py-2 text-xs font-semibold text-[#855209]" role="status">
          Cần thêm {effectiveMin - items.length} câu con.
        </p>
      )}

      {items.length === 0 && (readOnly || effectiveMin === 0) && (
        <p className="text-xs text-[#1E3A5F]">Chưa có câu con.</p>
      )}
      {items.length > 0 && (
        <div className="space-y-[10px]">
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
                className="relative rounded-xl border border-[#CBD8E6] bg-white px-2.5 py-2"
              >
                  {!readOnly && (
                    <button
                      type="button"
                      disabled={disabled || items.length <= effectiveMin}
                      aria-label={`Xóa câu con ${idx + 1}`}
                      onClick={() => removeItem(idx)}
                      className="absolute top-2 right-2.5 inline-flex size-7 items-center justify-center rounded-lg border border-rose-500 bg-red-50 text-red-700 transition enabled:hover:bg-red-100 disabled:cursor-not-allowed disabled:opacity-35"
                    >
                      <Trash2 className="size-3.5" aria-hidden="true" />
                    </button>
                  )}
                <details className="group" open={promptErr || expectedErr || notesErr || weightErr ? true : undefined}>
                  <summary className={cn('flex min-h-7 cursor-pointer list-none flex-wrap items-center gap-2 [&::-webkit-details-marker]:hidden', !readOnly && 'mr-9')}>
                    <ChevronDown className="size-4 shrink-0 text-[#1C4D8D] group-open:rotate-180" aria-hidden="true" />
                    <span className="text-sm font-bold text-[#0F2854]">
                      {rows[idx] && rows[idx].label+' · '}Câu con {idx + 1}
                    </span>
                    {hasSlotMaxPoints && typeof scaled === 'number' && (
                      <span className="inline-flex items-center rounded-full border border-[#83ABD1] bg-[#DCECF8] px-2 py-0.5 text-xs font-bold text-[#174678] tabular-nums">
                        → {scaled.toFixed(2)} đ
                      </span>
                    )}
                  </summary>
                {itemAudio && <QuestionAudioStimulusField questionId={item.id ? questionId : undefined} itemId={item.id} courseId={courseId} audioObjectKey={item.promptTtsAudioKey??null} required readOnly={readOnly} disabled={disabled} onUploading={onUploading}
                  onChange={({audioObjectKey})=>onChange(items.map((x,j)=>j===idx?{...x,promptTtsAudioKey:audioObjectKey}:x))}/>}

                <div className="mt-1 space-y-1">
                <div className="grid min-w-0 gap-x-2 gap-y-1.5 lg:grid-cols-2">
                <label className="block min-w-0">
                  <span className={fieldLabelClass(Boolean(promptErr))}>
                    Nội dung <span className="text-[#c2415b]">*</span>
                  </span>
                  <textarea
                    rows={2}
                    value={item.promptText}
                    readOnly={readOnly}
                    disabled={disabled || readOnly}
                    aria-label={`Câu hỏi con #${idx + 1}`}
                    aria-invalid={Boolean(promptErr)}
                    placeholder="Nhập nội dung câu con"
                    onChange={(event) => updateItem(idx, { promptText: event.target.value })}
                    className={cn(
                      'mt-1 block w-full resize-y rounded-xl border border-[#4988C4] bg-white px-3 py-2 text-xs leading-relaxed text-[#0F2854] outline-none focus:ring-2 focus:ring-[#4988C4]/30 disabled:bg-[#F4F8FC] disabled:text-[#1E3A5F]',
                      promptErr && fieldInvalidClass,
                    )}
                  />
                  <FieldError message={promptErr} />
                </label>

                <label className="block min-w-0">
                  <span className={fieldLabelClass(Boolean(expectedErr))}>
                    Đáp án chuẩn <span className="text-[#c2415b]">*</span>
                  </span>
                  <textarea
                    rows={2}
                    value={item.expectedAnswer}
                    readOnly={readOnly}
                    disabled={disabled || readOnly}
                    aria-label={`Đáp án chuẩn câu con #${idx + 1}`}
                    aria-invalid={Boolean(expectedErr)}
                    placeholder="Nhập đáp án hoặc các ý bắt buộc"
                    onChange={(event) => updateItem(idx, { expectedAnswer: event.target.value })}
                    className={cn(
                      'mt-1 block w-full resize-y rounded-xl border border-[#4988C4] bg-white px-3 py-2 text-xs leading-relaxed text-[#0F2854] outline-none focus:ring-2 focus:ring-[#4988C4]/30 disabled:bg-[#F4F8FC] disabled:text-[#1E3A5F]',
                      expectedErr && fieldInvalidClass,
                    )}
                  />
                  <FieldError message={expectedErr} />
                </label>

                </div>
                <div className="grid min-w-0 gap-x-2 gap-y-1.5 sm:grid-cols-[minmax(0,1fr)_minmax(0,7rem)]">
                  <label className="block min-w-0">
                    <span className={fieldLabelClass(Boolean(notesErr))}>
                      Ghi chú chấm điểm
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
                      Trọng số <span className="text-[#c2415b]">*</span>
                    </span>
                    <input
                      type="number"
                      min="0.01"
                      step="0.5"
                      value={weightDisplay}
                      readOnly={readOnly || !!rows[idx]}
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
                </details>
              </div>
            )
          })}
        </div>
      )}

      {items.length > 0 && (
        <dl className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 rounded-lg border border-[#CBD8E6] bg-[#EFF6FB] px-3 py-1.5 text-xs text-[#1E3A5F] tabular-nums">
          {hasSlotMaxPoints ? (
            <div className="flex items-baseline gap-1.5">
              <dt>Điểm quy đổi</dt>
              <dd className="text-sm font-bold text-[#14765e]">
                {totalScaledPoints.toFixed(2)} / {slotMaxPoints.toFixed(2)} đ
              </dd>
            </div>
          ) : (
            <div className="flex items-baseline gap-1.5">
              <dt>Tổng trọng số</dt>
              <dd className="text-sm font-bold text-[#0F2854]">{totalInternalWeight.toFixed(2)}</dd>
            </div>
          )}
        </dl>
      )}

      <FieldError message={errors.items} />
    </div>
  )
}
