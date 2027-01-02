import { FilterDropMenu } from '@/components/common/FilterDropMenu'
import { createPortal } from 'react-dom'
import { isEnglishCourseCode } from '@/lib/mf04V4Archetypes'
import { useEffect, useState } from 'react'
import {
  BookOpenCheck,
  Plus,
  Trash2,
  Save,
  LoaderCircle,
  Clock3,
  Layers3,
  Info,
  CheckCircle2,
  AlertCircle,
} from 'lucide-react'
import api from '@/services/api.client'
import { courseQuestionTypeService } from '@/services/courseQuestionType.service'
import { preparationError } from '@/lib/examPreparation'
import { ds } from '@/design/system'
import { FormDialog, DialogFooter } from '@/design/overlays'
import { toast } from '@/components/common/toastStore'

const codes = ['READ_ALOUD_CLOZE', 'READING_MULTI_ORAL', 'LISTENING_SPEAKING', 'ENGLISH_WRITING']
const names: Record<string, string> = {
  MOCK_STD: 'Vấn đáp thi thử',
  STANDARD: 'Vấn đáp chuẩn',
  THEORY: 'Lý thuyết',
  SCENARIO: 'Tình huống',
  CASE_MULTI_ORAL: 'Tình huống nhiều ý',
  TEXT_WRITING: 'Viết luận',
  READ_ALOUD_CLOZE: 'Đọc điền khuyết',
  READING_MULTI_ORAL: 'Đọc hiểu',
  LISTENING_SPEAKING: 'Nghe hiểu',
  ENGLISH_WRITING: 'Viết luận',
}

type Choice = { id: string; code: string; label: string; multi: boolean }

function switchType(previous: Slot, choice: Choice): Slot {
  const listening = choice.code === 'LISTENING_SPEAKING'
  return {
    questionTypeId: choice.id,
    questionTypeCode: choice.code,
    difficulty: previous.difficulty,
    maxPoints: previous.maxPoints,
    minSubItems: choice.multi ? 1 : 0,
    maxSubItems: choice.multi ? 20 : 0,
    maxAudioPlays: listening ? 2 : null,
    allowNotepad: listening,
    keepStimulusVisible: true,
  }
}

type Slot = {
  questionTypeId: string
  questionTypeCode: string
  difficulty: string
  maxPoints: number
  minSubItems: number
  maxSubItems: number
  maxAudioPlays?: number | null
  allowNotepad: boolean
  keepStimulusVisible: boolean
  cloId?: string | null
  bloomLevel?: string | null
  itemGroups?: unknown[]
  gradingMode?: string
  questionTypeName?: string
  inputMode?: string
  transcriptBufferSeconds?: number | null
  hasFollowUp?: boolean
  maxFollowUpQuestions?: number
}
type Part = { title: string; description?: string; durationMinutes: number; slots: Slot[] }
type LegacyConfig = {
  mockExamDurationMinutes?: number | null
  mockExamTotalQuestions?: number | null
  mockExamDifficultyDistribution?: string | null
}
type Blueprint = {
  id?: string
  version?: number
  name: string
  totalQuestions?: number
  durationMinutes?: number
  easyCount?: number
  mediumCount?: number
  hardCount?: number
  createdAt?: string
  sections: Part[]
}
const input =
  'h-9 w-full min-w-0 rounded-lg border border-[#A9BED7] bg-white px-2.5 text-sm font-medium text-[#0F2854] transition focus:border-[#1C4D8D] focus:outline-none focus:ring-2 focus:ring-[#BDE8F5]'
const formatPoints = (value: number) => value.toLocaleString('vi-VN', { maximumFractionDigits: 2 })

function template(courseCode: string, types: { code: string | null; id: string }[]): Blueprint {
  function slot(i: number, maxPoints: number, items: number): Slot {
    return {
      questionTypeCode: codes[i],
      questionTypeId: types.find((t) => t.code === codes[i])?.id ?? '',
      difficulty: ['easy', 'medium', 'medium', 'hard'][i],
      maxPoints,
      minSubItems: items,
      maxSubItems: items,
      allowNotepad: i === 2,
      keepStimulusVisible: true,
      maxAudioPlays: i === 2 ? 2 : null,
    }
  }
  return {
    name: 'Thi thử ' + courseCode,
    sections: [
      { title: 'Part 1 · Cloze', durationMinutes: 6, slots: [slot(0, 1, 5), slot(0, 1, 5)] },
      {
        title: 'Part 2 · Reading & Listening',
        durationMinutes: 7,
        slots: [slot(1, 2, 3), slot(2, 2.5, 5)],
      },
      { title: 'Part 3 · Writing', durationMinutes: 7, slots: [slot(3, 3.5, 0)] },
    ],
  }
}

function oralTemplate(
  code: string,
  typeId: string,
  current?: Blueprint,
  legacy?: LegacyConfig,
): Blueprint {
  const count = current?.totalQuestions || legacy?.mockExamTotalQuestions || 5
  const duration = current?.durationMinutes || legacy?.mockExamDurationMinutes || 30
  const split = count > 1 && duration > 1 ? Math.ceil(count / 2) : count
  let distribution: Record<string, number> = {}
  try {
    distribution = JSON.parse(legacy?.mockExamDifficultyDistribution || '{}') ?? {}
  } catch {
    /* Legacy course without a distribution */
  }
  const easy = current?.easyCount || distribution.easy || 0
  const hard = current?.hardCount || distribution.hard || 0
  const slots = Array.from({ length: count }, (_, i): Slot => ({
    questionTypeId: typeId,
    questionTypeCode: 'MOCK_STD',
    difficulty: i < easy ? 'easy' : i >= count - hard ? 'hard' : 'medium',
    maxPoints: (Math.floor(1000 / count) + (i < 1000 % count ? 1 : 0)) / 100,
    minSubItems: 0,
    maxSubItems: 0,
    allowNotepad: false,
    keepStimulusVisible: true,
  }))
  const minutes = split === count ? duration : Math.floor(duration / 2)
  return {
    id: current?.id,
    name: current?.name || 'Thi thử vấn đáp · ' + code,
    sections: [
      { title: 'Phần 1', slots: slots.slice(0, split), durationMinutes: minutes },
      ...(split < count
        ? [{ title: 'Phần 2', slots: slots.slice(split), durationMinutes: duration - minutes }]
        : []),
    ],
  }
}

function mockPayload(courseId: string, draft: Blueprint) {
  const sections = draft.sections.map((part, i) => ({
    orderIndex: i + 1,
    title: part.title.trim(),
    description: part.description,
    durationMinutes: part.durationMinutes,
    slots: part.slots.map((s, j) => ({
      slotOrderInSection: j + 1,
      questionTypeId: s.questionTypeId,
      difficulty: s.difficulty,
      cloId: s.cloId,
      bloomLevel: s.bloomLevel,
      itemGroups: s.itemGroups,
      gradingMode: s.gradingMode,
      maxPoints: s.maxPoints,
      // Writing uses TEXT at exam time. The blueprint must disable transcript editing.
      inputMode: s.inputMode ?? 'VoiceOnly',
      transcriptBufferSeconds: s.transcriptBufferSeconds ?? null,
      hasFollowUp: s.hasFollowUp ?? false,
      maxFollowUpQuestions: s.maxFollowUpQuestions ?? 0,
      minSubItems: s.minSubItems,
      maxSubItems: s.maxSubItems,
      maxAudioPlays: s.maxAudioPlays,
      allowNotepad: s.allowNotepad,
      keepStimulusVisible: s.keepStimulusVisible,
    })),
  }))
  const slots = sections.flatMap((p) => p.slots)
  return {
    courseId,
    name: draft.name.trim(),
    isActive: true,
    sections,
    totalQuestions: slots.length,
    durationMinutes: sections.reduce((n, p) => n + p.durationMinutes, 0),
  }
}

export function MockBlueprint({
  courseId,
  courseCode,
  academicProgramCode,
  embedded = false,
  footerTarget,
  onSaving,
  onClose,
  legacy,
}: {
  courseId: string
  courseCode: string
  academicProgramCode?: string | null
  embedded?: boolean
  footerTarget?: HTMLDivElement | null
  onSaving?: (saving: boolean) => void
  onClose?: () => void
  legacy?: LegacyConfig
}) {
  const oral = !isEnglishCourseCode(courseCode, academicProgramCode)
  const [open, setOpen] = useState(embedded)
  const [choices, setChoices] = useState<Choice[]>([])
  const [draft, setDraft] = useState<Blueprint>()
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const [retry, setRetry] = useState(0)
  useEffect(() => {
    if (!open) return
    const controller = new AbortController()
    queueMicrotask(() => {
      if (controller.signal.aborted) return
      setDraft(undefined)
      setError('')
    })
    const signal = controller.signal
    Promise.all([
      api.get<Blueprint[]>('/exam-structures', {
        params: { courseId, mockOnly: true, isActive: true },
        signal,
      }),
      courseQuestionTypeService.list(courseId, true, signal),
    ])
      .then(([res, types]) => {
        if (signal.aborted) return
        const current = res.data.sort((a, b) =>
          (b.createdAt ?? '').localeCompare(a.createdAt ?? ''),
        )[0]
        const next = current?.sections?.length
          ? structuredClone(current)
          : oral
            ? oralTemplate(
                courseCode,
                types.find((t) => t.code === 'MOCK_STD')?.id ?? '',
                current,
                legacy,
              )
            : { ...template(courseCode, types), id: current?.id }
        const options: Choice[] = []
        for (const type of types) {
          const code = type.code
          if (
            !code ||
            !type.isActive ||
            !Object.hasOwn(names, code) ||
            codes.includes(code) === oral
          )
            continue
          if (
            ['AI_ROLEPLAY', 'AUDIO_PROMPT_ORAL', 'ORAL_REPRODUCTION'].includes(
              type.archetypeCode ?? '',
            )
          )
            continue
          options.push({
            id: type.id,
            code,
            label: names[code],
            multi: [
              'CASE_MULTI_ORAL',
              'READ_ALOUD_CLOZE',
              'READING_MULTI_ORAL',
              'LISTENING_SPEAKING',
            ].includes(code),
          })
        }
        if (oral && !options.some((t) => t.code === 'MOCK_STD')) {
          options.unshift({ id: '', code: 'MOCK_STD', label: names.MOCK_STD, multi: false })
        }
        if (!options.length) {
          setError('Môn học chưa có loại câu hỏi phù hợp để thi thử.')
          return
        }
        setChoices(options)
        for (const part of next.sections) {
          part.slots = part.slots.map((s) => {
            const option = options.find(
              (t) => t.id === s.questionTypeId && t.code === s.questionTypeCode,
            )
            if (!option) return { ...s, questionTypeCode: '' }
            // Without explicit item groups, use all items of the selected bank question.
            return option.multi && !s.itemGroups?.length
              ? {
                  ...s,
                  minSubItems: 1,
                  maxSubItems: 20,
                  maxAudioPlays:
                    option.code === 'LISTENING_SPEAKING' ? (s.maxAudioPlays ?? 2) : null,
                }
              : s
          })
        }
        setDraft(next)
      })
      .catch((e) => {
        if (!signal.aborted) setError(preparationError(e))
      })
    return () => controller.abort()
  }, [courseCode, courseId, open, retry, oral, legacy])
  const payload = draft && mockPayload(courseId, draft)
  const total =
    payload?.sections
      .flatMap((p) => p.slots)
      .reduce((n, s) => n + Math.round(s.maxPoints * 100), 0) ?? 0
  const invalid =
    !payload ||
    !payload.name ||
    draft?.sections.some((p) => p.slots.some((s) => !s.questionTypeCode)) ||
    total !== 1000 ||
    payload.totalQuestions > 100 ||
    payload.durationMinutes > 180 ||
    payload.sections.some((p) => !p.title || !p.slots.length)
  function change(fn: (copy: Blueprint) => void) {
    if (!draft) return
    const copy = structuredClone(draft)
    fn(copy)
    setDraft(copy)
    setError('')
  }
  async function save() {
    if (saving || invalid || !payload || !draft) return
    onSaving?.(true)
    setSaving(true)
    try {
      if (oral && payload.sections.some((p) => p.slots.some((s) => !s.questionTypeId))) {
        const types = await courseQuestionTypeService.list(courseId, true)
        const standard =
          types.find((t) => t.code === 'MOCK_STD') ??
          (await courseQuestionTypeService.create(courseId, {
            code: 'MOCK_STD',
            name: 'Vấn đáp thi thử',
            displayOrder: types.length + 1,
            archetypeCode: 'ORAL_STANDARD',
          }))
        payload.sections.forEach((p) =>
          p.slots.forEach((s) => {
            if (!s.questionTypeId) s.questionTypeId = standard.id
          }),
        )
      }
      const res = draft.id
        ? await api.put('/exam-structures/' + draft.id, payload)
        : await api.post('/exam-structures', payload)
      toast.success(
        'Đã lưu khung thi thử ' + courseCode + (res.data?.version ? ' · v' + res.data.version : ''),
      )
      if (embedded) {
        setDraft(undefined)
        setRetry((value) => value + 1)
      } else setOpen(false)
    } catch (e) {
      setError(preparationError(e).replace(/^MOCK_BANK_INSUFFICIENT:\s*/, ''))
    } finally {
      onSaving?.(false)
      setSaving(false)
    }
  }
  const dropdown = {
    disabled: saving,
    expandBeyondDialogBody: true,
    matchTriggerWidth: true,
    wrapOptions: true,
    buttonClassName: 'h-9 rounded-lg border-[#A9BED7] pl-2.5 pr-8 shadow-none',
  }
  const typeOptions = choices.map(({ code, label }) => ({ value: code, label }))
  const rowGrid = oral
    ? 'sm:grid-cols-[3rem_minmax(0,1fr)_8.5rem_5rem_5rem]'
    : 'sm:grid-cols-[3rem_minmax(0,1fr)_5rem_5rem]'
  const actions = (
    <DialogFooter className="flex-row flex-wrap items-center justify-end bg-white sm:px-5">
      {draft && error && (
        <div
          role="alert"
          className="max-h-24 w-full overflow-y-auto rounded-xl bg-rose-50 p-3 text-sm font-medium text-rose-800"
        >
          {error}
        </div>
      )}
      {draft && (
        <div
          className="mr-auto flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1.5 text-sm font-semibold tabular-nums max-sm:w-full"
          aria-live="polite"
        >
          <span className="inline-flex items-center gap-1.5 text-[#26476B]">
            <Layers3 className="size-4" aria-hidden />
            {draft.sections.length} phần · {payload?.totalQuestions} câu ·{' '}
            {payload?.durationMinutes} phút
          </span>
          <span className={total === 1000 ? 'text-[#086047]' : 'text-[#A83A21]'}>
            <span className="flex items-center gap-1.5">
              {total === 1000 ? (
                <CheckCircle2 className="size-4" aria-hidden />
              ) : (
                <AlertCircle className="size-4" aria-hidden />
              )}
              {formatPoints(total / 100)}/10 điểm
              {total !== 1000 && (
                <span>
                  · {total > 1000 ? 'Vượt' : 'Thiếu'} {formatPoints(Math.abs(1000 - total) / 100)}{' '}
                  điểm
                </span>
              )}
            </span>
          </span>
        </div>
      )}
      <button
        className={ds.outlineButton}
        disabled={saving}
        onClick={() => (embedded ? onClose?.() : setOpen(false))}
      >
        {embedded ? 'Đóng' : 'Hủy'}
      </button>
      <button
        className={ds.primaryButton}
        type="submit"
        form="mock-config"
        disabled={saving || invalid}
      >
        {saving ? (
          <LoaderCircle className="size-4 animate-spin" aria-hidden />
        ) : (
          <Save className="size-4" aria-hidden />
        )}{' '}
        {saving ? 'Đang kiểm tra và lưu…' : 'Lưu khung đề'}
      </button>
    </DialogFooter>
  )
  const editor = (
    <>
      {error && (!draft || (embedded && !footerTarget)) && (
        <div role="alert" className="mb-3 rounded-xl bg-rose-50 p-3 text-rose-800">
          {error}
          {!draft && (
            <button
              className={ds.outlineButton}
              onClick={() => {
                setRetry(retry + 1)
                setError('')
              }}
            >
              Thử lại
            </button>
          )}
        </div>
      )}
      {!draft && !error && (
        <div
          role="status"
          className="flex min-h-48 items-center justify-center gap-2 text-sm font-semibold text-[#1C4D8D]"
        >
          <LoaderCircle className="size-5 animate-spin" aria-hidden />
          Đang tải khung đề…
        </div>
      )}
      {draft && (
        <form
          id="mock-config"
          className="space-y-4 text-sm font-semibold text-[#0F2854]"
          onSubmit={(e) => {
            e.preventDefault()
            void save()
          }}
        >
          <div className="flex items-start gap-2 text-sm leading-5 font-medium text-[#365778]">
            <Info className="mt-0.5 size-4 shrink-0 text-[#1C4D8D]" aria-hidden />
            <p>
              Thời gian tính theo từng phần. Hệ thống kiểm tra ngân hàng câu hỏi trước khi lưu.
              {oral && (
                <span className="block">
                  Chọn “Vấn đáp thi thử” để dùng cả câu hỏi chưa phân loại.
                </span>
              )}
            </p>
          </div>
          {draft.sections.map((part, i) => (
            <fieldset
              key={i}
              disabled={saving}
              aria-label={'Phần ' + (i + 1)}
              className="min-w-0 overflow-hidden rounded-2xl border border-[#A9C5E2] bg-white shadow-sm"
            >
              <div className="flex flex-wrap items-center gap-2 border-b border-[#C6DBF1] bg-gradient-to-r sm:grid sm:grid-cols-[5.25rem_minmax(0,1fr)_8rem_9.5rem_2.25rem] from-[#DCF1FC] to-[#EFF8FE] px-3 py-2.5 sm:px-4">
                <span className="rounded-lg bg-[#1C4D8D] px-2 py-1.5 text-center text-sm font-bold whitespace-nowrap text-white tabular-nums">
                  Phần {i + 1}
                </span>
                <label className="order-last w-full min-w-0 sm:order-none">
                  <span className="sr-only">Tên phần {i + 1}</span>
                  <input
                    className={input + ' font-semibold'}
                    placeholder="Tên phần"
                    maxLength={150}
                    required
                    value={part.title}
                    onChange={(e) => change((d) => (d.sections[i].title = e.target.value))}
                  />
                </label>
                <label className="relative flex w-32 items-center">
                  <Clock3
                    className="pointer-events-none absolute left-2.5 size-4 text-[#42648B]"
                    aria-hidden
                  />
                  <input
                    className={input + ' pr-10 pl-8 tabular-nums'}
                    type="number"
                    min="1"
                    max="180"
                    required
                    value={part.durationMinutes || ''}
                    onChange={(e) =>
                      change((d) => (d.sections[i].durationMinutes = +e.target.value))
                    }
                  />
                  <span className="pointer-events-none absolute right-2 text-xs text-[#365778]">
                    Phút
                  </span>
                </label>
                <span className="ml-auto text-sm font-bold whitespace-nowrap text-[#164981] tabular-nums sm:mx-auto">
                  {part.slots.length} câu ·{' '}
                  {formatPoints(part.slots.reduce((sum, slot) => sum + slot.maxPoints, 0))} điểm
                </span>
                {draft.sections.length > 1 && (
                  <button
                    type="button"
                    title="Xóa phần"
                    aria-label={'Xóa phần ' + (i + 1)}
                    className="grid size-9 place-items-center rounded-lg text-rose-700 hover:bg-rose-100"
                    onClick={() => change((d) => d.sections.splice(i, 1))}
                  >
                    <Trash2 className="size-4" aria-hidden />
                  </button>
                )}
              </div>
              <div
                className={
                  'hidden items-center gap-3 bg-[#F6FAFF] px-4 py-2 text-xs font-bold text-[#365778] sm:grid ' +
                  rowGrid
                }
                aria-hidden
              >
                <span>Câu</span>
                <span>Loại câu hỏi</span>
                {oral && <span>Độ khó</span>}
                <span className="text-center">Điểm</span>
                <span className="text-center">Thao tác</span>
              </div>
              <div className="divide-y divide-[#DAE6F2] border-t border-[#DAE6F2]">
                {part.slots.map((s, j) => (
                  <div
                    key={j}
                    className={
                      'flex flex-wrap items-center gap-2 px-3 py-2 hover:bg-[#F8FBFF] sm:grid sm:gap-3 sm:px-4 ' +
                      rowGrid
                    }
                  >
                    <span className="inline-flex h-8 w-fit min-w-8 items-center justify-center rounded-lg bg-[#EDF4FC] px-2 font-bold text-[#164981] tabular-nums">
                      {j + 1}
                    </span>
                    <FilterDropMenu
                      {...dropdown}
                      className="min-w-[10rem] flex-1 sm:min-w-0"
                      label={`Loại câu hỏi ${i + 1}.${j + 1}`}
                      options={typeOptions}
                      value={s.questionTypeCode}
                      invalid={!s.questionTypeCode}
                      onChange={(code) => {
                        const option = choices.find((t) => t.code === code)
                        if (option && code !== s.questionTypeCode)
                          change((d) => {
                            d.sections[i].slots[j] = switchType(s, option)
                          })
                      }}
                    />
                    {oral && (
                      <FilterDropMenu
                        {...dropdown}
                        className="w-[8.5rem]"
                        label={`Độ khó ${i + 1}.${j + 1}`}
                        value={s.difficulty.toLowerCase()}
                        options={[
                          { value: 'easy', label: 'Dễ' },
                          { value: 'medium', label: 'Trung bình' },
                          { value: 'hard', label: 'Khó' },
                        ]}
                        onChange={(value) =>
                          change((d) => {
                            d.sections[i].slots[j].difficulty = value
                          })
                        }
                      />
                    )}
                    <label className="flex items-center gap-2">
                      <span className="sm:sr-only">Điểm</span>
                      <input
                        required
                        type="number"
                        min="0.01"
                        max="10"
                        step="0.01"
                        className={input + ' max-w-20 text-center tabular-nums'}
                        value={s.maxPoints || ''}
                        onChange={(e) =>
                          change((d) => {
                            d.sections[i].slots[j].maxPoints = +e.target.value
                          })
                        }
                      />
                    </label>
                    <div className="ml-auto flex items-center justify-end gap-1">
                      <button
                        type="button"
                        className="grid size-9 place-items-center rounded-lg text-[#1C4D8D] hover:bg-[#E7F3FB]"
                        title="Thêm câu cùng loại"
                        aria-label={`Thêm câu sau câu ${i + 1}.${j + 1}`}
                        onClick={() =>
                          change((d) => d.sections[i].slots.splice(j + 1, 0, structuredClone(s)))
                        }
                      >
                        <Plus className="size-4" />
                      </button>
                      <button
                        type="button"
                        className="grid size-9 place-items-center rounded-lg text-rose-700 hover:bg-rose-50 disabled:opacity-30"
                        title="Xóa câu"
                        disabled={part.slots.length === 1}
                        aria-label={`Xóa câu ${i + 1}.${j + 1}`}
                        onClick={() => change((d) => d.sections[i].slots.splice(j, 1))}
                      >
                        <Trash2 className="size-4" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </fieldset>
          ))}
          <button
            type="button"
            className="flex min-h-11 w-full items-center justify-center gap-2 rounded-xl border border-dashed border-[#7399C1] bg-white font-bold text-[#1C4D8D] hover:bg-[#EBF5FF]"
            disabled={saving}
            onClick={() =>
              change((d) =>
                d.sections.push({
                  title: 'Phần ' + (d.sections.length + 1),
                  durationMinutes: 5,
                  slots: [structuredClone(d.sections[d.sections.length - 1].slots[0])],
                }),
              )
            }
          >
            <Plus className="size-4" aria-hidden /> Thêm phần
          </button>
          {payload && (payload.totalQuestions > 100 || payload.durationMinutes > 180) && (
            <p role="alert" className="text-rose-700">
              Khung đề tối đa 100 câu và 180 phút.
            </p>
          )}
        </form>
      )}
    </>
  )
  if (embedded)
    return (
      <>
        {editor}
        {footerTarget && createPortal(actions, footerTarget)}
      </>
    )
  return (
    <>
      <button
        type="button"
        className={ds.outlineButton}
        onClick={() => {
          setDraft(undefined)
          setError('')
          setOpen(true)
        }}
      >
        <BookOpenCheck className="size-4" />
        {oral ? 'Khung đề thi thử vấn đáp' : 'Khung đề thi thử tiếng Anh'}
      </button>
      {open && (
        <FormDialog
          titleId="mock-structure"
          title={'Khung đề thi thử · ' + courseCode}
          size="xl-wide"
          align="center"
          maxHeight="max-h-[92dvh]"
          bodyClassName="bg-[#F5F9FD]"
          icon={BookOpenCheck}
          busy={saving}
          onClose={() => setOpen(false)}
          footer={actions}
        >
          {editor}
        </FormDialog>
      )}
    </>
  )
}
