import { useRef, useState } from 'react'
import {
  AlertCircle,
  Check,
  FileSpreadsheet,
  LoaderCircle,
  Plus,
  Scale,
  Sparkles,
  Trash2,
} from 'lucide-react'
import { toast } from '@/components/common/toastStore'
import { ds } from '@/design/system'
import { roundWeight } from '@/lib/questionValidation'
import {
  buildInteractiveSpeakingBlueprintRubric,
  buildMonologueSpeakingBlueprintRubric,
  buildPenWritingBlueprintRubric,
} from '@/lib/speakingRubricTemplates'
import { userMessage } from '@/lib/userMessage'
import { cn } from '@/lib/utils'
import { officialBlueprintService } from '@/services/officialBlueprint.service'
import type { BlueprintRubricDto, RubricBandDescriptor } from '@/types/mf04V3.types'

interface BlueprintSectionRubricEditorProps {
  courseId: string
  sectionLocalId: string
  sectionTitle: string
  isEnglishCourse: boolean
  rubric: BlueprintRubricDto | null
  disabled?: boolean
  scope?: 'section' | 'slot'
  onChange: (rubric: BlueprintRubricDto | null) => void
}

const DEFAULT_BANDS: RubricBandDescriptor[] = [
  { band: '10', descriptor: '' },
  { band: '8', descriptor: '' },
  { band: '6', descriptor: '' },
  { band: '4', descriptor: '' },
  { band: '2', descriptor: '' },
  { band: '<2', descriptor: '' },
]

export function BlueprintSectionRubricEditor({
  courseId,
  sectionLocalId,
  sectionTitle,
  isEnglishCourse,
  rubric,
  disabled = false,
  scope = 'section',
  onChange,
}: BlueprintSectionRubricEditorProps) {
  const isSlotScope = scope === 'slot'
  const fileInputRef = useRef<HTMLInputElement>(null)
  const [importing, setImporting] = useState(false)
  const [importError, setImportError] = useState('')

  const totalScore = rubric
    ? rubric.criteria.reduce((sum, c) => sum + (Number.isFinite(c.maxScore) ? c.maxScore : 0), 0)
    : 0
  const isTotalExact = rubric !== null && Math.abs(totalScore - 10) < 0.001
  const allScoresValid =
    rubric !== null &&
    rubric.criteria.length >= 2 &&
    rubric.criteria.every((c) => Number.isFinite(c.maxScore) && c.maxScore >= 0.01 && c.maxScore <= 10)

  const handleImportXlsx = async (file?: File) => {
    if (!file || disabled || importing) return
    if (!file.name.toLowerCase().endsWith('.xlsx')) {
      setImportError('Chỉ hỗ trợ tệp Excel định dạng .xlsx.')
      return
    }
    if (file.size > 2 * 1024 * 1024) {
      setImportError('Tệp Excel Rubric tối đa 2 MB.')
      return
    }
    setImporting(true)
    setImportError('')
    try {
      const parsed = await officialBlueprintService.parseRubricXlsx(courseId, file)
      onChange(parsed)
      toast.success(
        `Đã nhập Barem Rubric "${parsed.name}" (${parsed.criteria.length} tiêu chí).`,
      )
    } catch (err) {
      setImportError(userMessage(err, 'Không đọc được bảng Rubric từ tệp Excel.'))
    } finally {
      setImporting(false)
      if (fileInputRef.current) fileInputRef.current.value = ''
    }
  }

  const distributeEvenly = () => {
    if (!rubric || rubric.criteria.length === 0) return
    const count = rubric.criteria.length
    const baseCents = Math.floor(1000 / count)
    const remainder = 1000 % count
    onChange({
      ...rubric,
      criteria: rubric.criteria.map((c, idx) => {
        const score = (baseCents + (idx < remainder ? 1 : 0)) / 100
        return { ...c, maxScore: score, weight: roundWeight(score) }
      }),
    })
  }

  const updateCriterion = (
    idx: number,
    patch: Partial<BlueprintRubricDto['criteria'][number]>,
  ) => {
    if (!rubric) return
    onChange({
      ...rubric,
      criteria: rubric.criteria.map((item, i) => (i === idx ? { ...item, ...patch } : item)),
    })
  }

  const updateBandDescriptor = (critIdx: number, bandIdx: number, descriptor: string) => {
    if (!rubric) return
    const currentBands = rubric.criteria[critIdx]?.bandDescriptors ?? []
    const nextBands = currentBands.map((b, i) => (i === bandIdx ? { ...b, descriptor } : b))
    updateCriterion(critIdx, { bandDescriptors: nextBands })
  }

  const removeBandDescriptor = (critIdx: number, bandIdx: number) => {
    if (!rubric) return
    const currentBands = rubric.criteria[critIdx]?.bandDescriptors ?? []
    const nextBands = currentBands.filter((_, i) => i !== bandIdx)
    updateCriterion(critIdx, { bandDescriptors: nextBands.length > 0 ? nextBands : null })
  }

  const initCustomRubric = () => {
    onChange({
      id: null,
      name: sectionTitle.trim()
        ? `Rubric — ${sectionTitle.trim()}`
        : isSlotScope
          ? 'Rubric riêng của vị trí'
          : 'Rubric chung của Phần',
      description: '',
      totalMaxScore: 10,
      criteria: [
        {
          id: null,
          criterionName: 'Tiêu chí 1',
          description: '',
          maxScore: 5,
          weight: 0.5,
          bloomLevel: null,
          orderIndex: 1,
          bandDescriptors: null,
        },
        {
          id: null,
          criterionName: 'Tiêu chí 2',
          description: '',
          maxScore: 5,
          weight: 0.5,
          bloomLevel: null,
          orderIndex: 2,
          bandDescriptors: null,
        },
      ],
    })
  }

  return (
    <div className="space-y-2.5 rounded-xl border border-[#BFD4E8] bg-[#F8FBFE] p-3">
      <input
        ref={fileInputRef}
        type="file"
        accept=".xlsx"
        className="hidden"
        aria-label={`Nhập tệp Excel Rubric cho phần ${sectionTitle || sectionLocalId}`}
        onChange={(e) => void handleImportXlsx(e.target.files?.[0])}
      />
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-1.5">
            <Scale className="size-4 shrink-0 text-[#1C4D8D]" aria-hidden="true" />
            <h5 className="text-xs font-bold text-[#0F2854]">
              {isSlotScope
                ? 'Barem chấm riêng cho vị trí này (tùy chọn — để trống = kế thừa Barem của Phần)'
                : 'Barem Rubric chung của Phần (Khóa tự động cho Giảng viên)'}
            </h5>
            {rubric && (
              <span
                className={cn(
                  'inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-bold tabular-nums',
                  isTotalExact && allScoresValid
                    ? 'border-[#8bd6bd] bg-[#eaf9f4] text-[#14765c]'
                    : 'border-[#c2415b] bg-[#fff0f1] text-[#9f1239]',
                )}
              >
                {isTotalExact && allScoresValid ? (
                  <Check className="size-3" aria-hidden="true" />
                ) : (
                  <AlertCircle className="size-3" aria-hidden="true" />
                )}
                {totalScore.toFixed(2)} / 10.00 đ · {rubric.criteria.length} tiêu chí
              </span>
            )}
          </div>
          <p className="mt-0.5 text-[11px] text-[#49698C]">
            {isSlotScope
              ? rubric
                ? 'Vị trí này dùng Barem riêng bên dưới thay cho Barem chung của Phần (ví dụ Part 4B Role-play dùng 5 tiêu chí có Interaction).'
                : 'Đang kế thừa Barem chung của Phần. Chỉ gắn Barem riêng khi vị trí này có bộ tiêu chí khác các vị trí cùng Phần.'
              : rubric
                ? 'Mọi câu hỏi (trừ đọc từ khuyết) trong Phần này sẽ tự động áp dụng Barem & bảng Band này khi GV soạn đề và khi AI chấm điểm.'
                : 'Chưa gắn Barem chung. Bạn có thể chọn mẫu Speaking chuẩn CEFR, nhập file Excel (.xlsx) hoặc tự cấu hình để GV không phải nhập lại Rubric từng câu.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {isEnglishCourse && (
            <>
              <button
                type="button"
                disabled={disabled || importing}
                onClick={() => {
                  setImportError('')
                  onChange(buildMonologueSpeakingBlueprintRubric())
                }}
                className={cn(ds.outlineButton, 'h-8 min-h-8 rounded-lg px-2.5 text-xs')}
              >
                <Sparkles className="size-3.5" aria-hidden="true" />
                Mẫu Speaking 4 tiêu chí
              </button>
              <button
                type="button"
                disabled={disabled || importing}
                onClick={() => {
                  setImportError('')
                  onChange(buildInteractiveSpeakingBlueprintRubric())
                }}
                className={cn(ds.outlineButton, 'h-8 min-h-8 rounded-lg px-2.5 text-xs')}
              >
                <Sparkles className="size-3.5" aria-hidden="true" />
                Mẫu Speaking 5 tiêu chí
              </button>
              <button
                type="button"
                disabled={disabled || importing}
                onClick={() => {
                  setImportError('')
                  onChange(buildPenWritingBlueprintRubric())
                }}
                className={cn(ds.outlineButton, 'h-8 min-h-8 rounded-lg px-2.5 text-xs')}
              >
                <Sparkles className="size-3.5" aria-hidden="true" />
                Mẫu Writing 4 tiêu chí
              </button>
            </>
          )}
          <button
            type="button"
            disabled={disabled || importing}
            onClick={() => fileInputRef.current?.click()}
            className={cn(ds.outlineButton, 'h-8 min-h-8 rounded-lg px-2.5 text-xs')}
          >
            {importing ? (
              <LoaderCircle className="size-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <FileSpreadsheet className="size-3.5" aria-hidden="true" />
            )}
            {importing ? 'Đang đọc Excel…' : 'Nhập Excel (.xlsx)'}
          </button>
          {!rubric ? (
            <button
              type="button"
              disabled={disabled || importing}
              onClick={initCustomRubric}
              className={cn(ds.outlineButton, 'h-8 min-h-8 rounded-lg px-2.5 text-xs')}
            >
              <Plus className="size-3.5" aria-hidden="true" />
              Tạo Rubric tùy chỉnh
            </button>
          ) : (
            <button
              type="button"
              disabled={disabled || importing}
              onClick={() => {
                setImportError('')
                onChange(null)
              }}
              className={cn(ds.dangerOutlineButton, 'h-8 min-h-8 rounded-lg px-2.5 text-xs')}
            >
              <Trash2 className="size-3.5" aria-hidden="true" />
              Gỡ Rubric chung
            </button>
          )}
        </div>
      </div>

      {importError && (
        <p role="alert" className="text-xs font-semibold text-[#9f1239]">
          {importError}
        </p>
      )}

      {rubric && (
        <div className="space-y-2.5 border-t border-[#DCE8F2] pt-2.5">
          <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_auto]">
            <label className="block min-w-0">
              <span className="text-[11px] font-semibold text-[#1E3A5F]">Tên Barem Rubric *</span>
              <input
                id={`sec-rubric-name-${sectionLocalId}`}
                type="text"
                maxLength={200}
                disabled={disabled}
                value={rubric.name}
                onChange={(e) => onChange({ ...rubric, name: e.target.value })}
                placeholder="VD: Speaking Rubric - Monologue (4 tiêu chí)"
                className={cn(ds.field, 'mt-1 h-9 text-xs')}
              />
            </label>
            <div className="flex items-end gap-1.5">
              {!isTotalExact && (
                <button
                  type="button"
                  disabled={disabled}
                  onClick={distributeEvenly}
                  className="inline-flex h-9 items-center rounded-lg border border-[#c2415b] bg-[#fff1f3] px-2.5 text-xs font-bold text-[#9f1239] hover:bg-[#fdecec]"
                >
                  Chia đều 10.00đ
                </button>
              )}
              <button
                type="button"
                disabled={disabled || rubric.criteria.length >= 10}
                onClick={() =>
                  onChange({
                    ...rubric,
                    criteria: [
                      ...rubric.criteria,
                      {
                        id: null,
                        criterionName: '',
                        description: '',
                        maxScore: 0,
                        weight: 0,
                        bloomLevel: null,
                        orderIndex: rubric.criteria.length + 1,
                        bandDescriptors: null,
                      },
                    ],
                  })
                }
                className={cn(ds.outlineButton, 'h-9 min-h-9 rounded-lg px-2.5 text-xs')}
              >
                <Plus className="size-3.5" aria-hidden="true" />
                Thêm tiêu chí
              </button>
            </div>
          </div>

          <div className="space-y-2">
            {rubric.criteria.map((criterion, idx) => {
              const bands = criterion.bandDescriptors ?? []
              return (
                <div
                  key={criterion.id ?? `crit-${criterion.orderIndex}-${idx}`}
                  className="rounded-lg border border-[#D4E2F0] bg-white p-2.5 space-y-2"
                >
                  <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_96px_auto]">
                    <input
                      type="text"
                      maxLength={200}
                      disabled={disabled}
                      aria-label={`Tên tiêu chí ${idx + 1}`}
                      value={criterion.criterionName}
                      placeholder={`Tên tiêu chí ${idx + 1} (VD: Range, Accuracy...)`}
                      onChange={(e) =>
                        updateCriterion(idx, { criterionName: e.target.value })
                      }
                      className={cn(ds.field, 'h-8 text-xs font-semibold')}
                    />
                    <input
                      type="number"
                      min={0.01}
                      max={10}
                      step={0.01}
                      disabled={disabled}
                      aria-label={`Điểm tiêu chí ${idx + 1}`}
                      value={Number.isFinite(criterion.maxScore) ? criterion.maxScore : ''}
                      onChange={(e) => {
                        const parsed = Number(e.target.value)
                        updateCriterion(idx, {
                          maxScore: Number.isFinite(parsed) ? parsed : 0,
                          weight: Number.isFinite(parsed) ? roundWeight(parsed) : 0,
                        })
                      }}
                      className={cn(ds.field, 'h-8 text-center font-mono text-xs font-bold')}
                    />
                    <button
                      type="button"
                      disabled={disabled || rubric.criteria.length <= 2}
                      aria-label={`Xóa tiêu chí ${idx + 1}`}
                      onClick={() =>
                        onChange({
                          ...rubric,
                          criteria: rubric.criteria
                            .filter((_, i) => i !== idx)
                            .map((item, nextIdx) => ({ ...item, orderIndex: nextIdx + 1 })),
                        })
                      }
                      className="inline-flex size-8 items-center justify-center rounded-lg border border-rose-300 bg-rose-50 text-rose-700 hover:bg-rose-100 disabled:opacity-40"
                    >
                      <Trash2 className="size-3.5" aria-hidden="true" />
                    </button>
                  </div>
                  <input
                    type="text"
                    maxLength={500}
                    disabled={disabled}
                    aria-label={`Mô tả ngắn tiêu chí ${idx + 1}`}
                    value={criterion.description ?? ''}
                    placeholder="Mô tả ngắn yêu cầu đạt điểm của tiêu chí..."
                    onChange={(e) => updateCriterion(idx, { description: e.target.value })}
                    className={cn(ds.field, 'h-8 text-xs')}
                  />
                  <details className="rounded-lg border border-[#E2ECF5] bg-[#F8FBFF] px-2.5 py-1.5">
                    <summary className="flex cursor-pointer list-none items-center justify-between text-[11px] font-semibold text-[#1C4D8D]">
                      <span>
                        Bảng mô tả mức Band ({bands.length > 0 ? `${bands.length} mức` : 'Chưa thiết lập'})
                      </span>
                      {!disabled &&
                        (bands.length === 0 ? (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.preventDefault()
                              updateCriterion(idx, {
                                bandDescriptors: DEFAULT_BANDS.map((b) => ({ ...b })),
                              })
                            }}
                            className="rounded border border-[#9EB7D2] bg-white px-2 py-0.5 text-[10px] font-bold text-[#1C4D8D] hover:bg-[#E7F3FB]"
                          >
                            + Khởi tạo mức Band
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.preventDefault()
                              updateCriterion(idx, { bandDescriptors: null })
                            }}
                            className="rounded border border-rose-200 bg-rose-50 px-2 py-0.5 text-[10px] font-bold text-rose-700 hover:bg-rose-100"
                          >
                            Xóa bảng Band
                          </button>
                        ))}
                    </summary>
                    {bands.length > 0 && (
                      <div className="mt-2 space-y-1.5 border-t border-[#E2ECF5] pt-2">
                        {bands.map((b, bIdx) => (
                          <div key={`${b.band}-${bIdx}`} className="grid grid-cols-[54px_minmax(0,1fr)_auto] items-start gap-2">
                            <span className="mt-1 inline-flex justify-center rounded bg-[#E7F3FB] px-1.5 py-0.5 font-mono text-[11px] font-bold text-[#0F2854]">
                              {b.band}
                            </span>
                            <textarea
                              rows={2}
                              disabled={disabled}
                              maxLength={1500}
                              aria-label={`Mô tả Band ${b.band} cho ${criterion.criterionName || `Tiêu chí ${idx + 1}`}`}
                              value={b.descriptor}
                              onChange={(e) => updateBandDescriptor(idx, bIdx, e.target.value)}
                              className="w-full rounded-lg border border-[#CBD8E6] bg-white px-2 py-1 text-[11px] leading-relaxed text-[#0F2854] outline-none focus:border-[#4988C4]"
                            />
                            {!disabled && (
                              <button
                                type="button"
                                aria-label={`Xóa Band ${b.band} của ${criterion.criterionName || `Tiêu chí ${idx + 1}`}`}
                                title="Xóa mức Band này"
                                onClick={() => removeBandDescriptor(idx, bIdx)}
                                className="mt-1 inline-flex size-6 items-center justify-center rounded border border-rose-200 bg-white text-xs font-bold text-rose-600 hover:bg-rose-50"
                              >
                                ×
                              </button>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </details>
                </div>
              )
            })}
          </div>
        </div>
      )}
    </div>
  )
}
