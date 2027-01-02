import { QuestionDifficultyBadge } from './QuestionDifficultyBadge'
import { useEffect, useRef, useState } from 'react'
import { BookOpen, Check, Search } from 'lucide-react'
import { FormDialog, DialogFooter } from '@/design/overlays'
import { ds } from '@/design/system'
import { cn } from '@/lib/utils'
import { FilterDropMenu } from '@/components/common/FilterDropMenu'
import { LoadingState } from '@/components/common/LoadingState'
import { EmptyState } from '@/components/common/EmptyState'
import { ListPagination } from '@/components/common/ListPagination'
import { questionService } from '@/services/question.service'
import { examPreparationService as service } from '@/services/examPreparation.service'
import {
  bankQuestion,
  bloomOptions,
  canFitBankSelection,
  slotHasSubItemBounds,
  slotMatchesAudio,
  slotMatchesSubItems,
  slotRequiresAudio,
  touched,
  type PaperQuestionDraft,
  type QuestionSlot,
} from '@/lib/examPaperAuthoring'
import {
  getArchetypeMeta,
  isEnglishCourseCode,
  normalizeQuestionArchetype,
} from '@/lib/mf04V4Archetypes'
import { preparationError, DIFFICULTY_LABELS } from '@/lib/examPreparation'
import { ExamLoadError } from './ExamPreparationShared'
import type { ExamBlueprint, AvailablePaperQuestion } from '@/types/examPreparation.types'
import type { CourseQuestionTypeDto } from '@/types/mf04V3.types'
import type { CourseClo } from '@/types/courseClo.types'
import type { QuestionDifficulty, QuestionSummary } from '@/types/rubric.types'
export interface IncomingQuestion {
  difficulty: QuestionDifficulty
  question: PaperQuestionDraft
}
export function PaperBankDialog({
  courseId,
  courseCode,
  academicProgramCode,
  sessionId,
  paperId,
  blueprint,
  clos,
  slots,
  activeSlot,
  questionTypes = [],
  onClose,
  onApply,
}: {
  courseId: string
  academicProgramCode?: string | null
  courseCode?: string
  sessionId?: string | null
  paperId?: string
  blueprint: ExamBlueprint
  clos: CourseClo[]
  slots: QuestionSlot[]
  activeSlot?: QuestionSlot
  questionTypes?: CourseQuestionTypeDto[]
  onClose: () => void
  onApply: (questions: IncomingQuestion[], emptyOnly: boolean) => void
}) {
  const isEnglishCourse = isEnglishCourseCode(courseCode, academicProgramCode)
  const questionTypeOptions = (() => {
    const opts = questionTypes.map((qt) => ({ value: qt.id, label: qt.name }))
    if (
      activeSlot?.questionTypeId &&
      !opts.some((opt) => opt.value === activeSlot.questionTypeId)
    ) {
      opts.unshift({
        value: activeSlot.questionTypeId,
        label: activeSlot.questionTypeName || 'Loại câu của vị trí hiện tại',
      })
    }
    return opts
  })()
  const showQuestionTypeFilter = questionTypeOptions.length > 0
  const allSlotsPinBloom = slots.length > 0 && slots.every((s) => Boolean(s.bloomLevel))
  const pinnedSlotBlooms = allSlotsPinBloom
    ? bloomOptions.filter((level) => slots.some((s) => s.bloomLevel === level))
    : []
  const singlePinnedBloom =
    !isEnglishCourse && pinnedSlotBlooms.length === 1 ? pinnedSlotBlooms[0] : null
  const bloomFilterOptions =
    pinnedSlotBlooms.length > 0 ? pinnedSlotBlooms : bloomOptions
  const [searchQuery, setSearchQuery] = useState('')
  const [difficulty, setDifficulty] = useState('')
  const [questionTypeId, setQuestionTypeId] = useState(() => activeSlot?.questionTypeId ?? '')
  const [bloom, setBloom] = useState(() => singlePinnedBloom ?? '')
  const [cloId, setCloId] = useState('')
  const [page, setPage] = useState(1)
  const [result, setResult] = useState<QuestionSummary[]>()
  const [usage, setUsage] = useState<AvailablePaperQuestion[]>()
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [retry, setRetry] = useState(0)
  const [selected, setSelected] = useState<QuestionSummary[]>([])
  const [busy, setBusy] = useState(false)
  const pending = useRef(false)
  const emptySlots = slots.filter((slot) => !touched(slot.question))
  const [allowReplacement, setAllowReplacement] = useState(() =>
    activeSlot ? touched(activeSlot.question) : emptySlots.length === 0,
  )
  const targetSlots = allowReplacement ? slots : emptySlots
  useEffect(() => {
    let active = true
    async function load() {
      const first = await questionService.getQuestions({
        courseId,
        usageScope: 'exam',
        approvalStatus: 'APPROVED',
        bankReadyOnly: true,
        pageNumber: 1,
        pageSize: 100,
      })
      const rows = [...first.items]
      for (let next = 2; next <= first.totalPages; next += 4) {
        if (!active) return rows
        const pages = await Promise.all(
          Array.from({ length: Math.min(4, first.totalPages - next + 1) }, (_, offset) =>
            questionService.getQuestions({
              courseId,
              usageScope: 'exam',
              approvalStatus: 'APPROVED',
              bankReadyOnly: true,
              pageNumber: next + offset,
              pageSize: 100,
            }),
          ),
        )
        rows.push(...pages.flatMap((p) => p.items))
      }
      return rows
    }
    void Promise.all([
      load(),
      typeof service.availableQuestions === 'function'
        ? service.availableQuestions(blueprint.id, sessionId ?? undefined, undefined, paperId)
        : Promise.resolve(undefined),
    ])
      .then(([data, counts]) => {
        if (active) {
          setResult(data)
          setUsage(counts)
          setError('')
          setLoading(false)
        }
      })
      .catch((failure) => {
        if (active) {
          setError(preparationError(failure))
          setLoading(false)
        }
      })
    return () => {
      active = false
    }
  }, [courseId, blueprint.id, sessionId, paperId, retry])
  const hasOpenCloSlot = slots.some((s) => Boolean(s.structureSlotId))
    ? targetSlots.some((s) => !s.targetCloId)
    : blueprint.cloIds.length === 0
  function reason(q: QuestionSummary) {
    const quota = usage?.find((row) => row.questionId === q.id)
    const resolvedTypeId = q.questionTypeId ?? quota?.questionTypeId ?? null
    const qItemCount =
      q.itemCount ?? quota?.itemCount ?? q.items?.length ?? quota?.items?.length ?? 0
    const qHasAudio = Boolean(
      q.hasAudio || q.audioObjectKey || quota?.hasAudio || quota?.audioObjectKey,
    )
    const qSourceId = quota?.sourceQuestionId?.trim() || null
    if (
      slots.some(
        (s) =>
          s.question.originId === q.id ||
          Boolean(qSourceId && s.question.originId === qSourceId),
      )
    )
      return 'Đã có trong đề'
    if (
      !selected.some((item) => item.id === q.id) &&
      selected.some((item) => {
        const itemQuota = usage?.find((row) => row.questionId === item.id)
        const itemSourceId = itemQuota?.sourceQuestionId?.trim() || null
        return (
          (qSourceId !== null && (item.id === qSourceId || itemSourceId === qSourceId)) ||
          (itemSourceId !== null && itemSourceId === q.id)
        )
      })
    )
      return 'Câu hỏi trùng nguồn với câu đã chọn trong lần chọn này'
    if (usage && !quota) return 'Câu hỏi không còn khả dụng trong phạm vi cấu trúc'
    if (quota && !quota.canSelect) return quota.disabledReason ?? 'Câu hỏi đã hết lượt sử dụng'
    if (q.courseId !== courseId) return 'Ngoài phạm vi môn học'
    if (!isEnglishCourse && (q.cloId ? !clos.some((c) => c.id === q.cloId) : !hasOpenCloSlot)) {
      return 'Ngoài phạm vi CLO'
    }
    const capacity = blueprint[`${q.difficulty}Count`]
    if (!isEnglishCourse && !capacity) return 'Cấu trúc không có mức độ khó này'
    const matchingSlots = targetSlots.filter(
      (s) =>
        (isEnglishCourse || s.difficulty === q.difficulty) &&
        (!s.questionTypeId || s.questionTypeId === resolvedTypeId) &&
        (!s.targetCloId || s.targetCloId === q.cloId) &&
        (isEnglishCourse || !s.bloomLevel || s.bloomLevel === q.bloomLevel),
    )
    if (matchingSlots.length === 0) {
      return isEnglishCourse
        ? 'Không khớp Loại câu hỏi của các vị trí trong Khung đề'
        : 'Không khớp Loại câu hỏi / CLO / Bloom của các vị trí trong Khung đề'
    }
    const audioMatchedSlots = matchingSlots.filter((s) => slotMatchesAudio(s, qHasAudio))
    if (audioMatchedSlots.length === 0) {
      return 'Vị trí yêu cầu file Audio bài nghe nhưng câu hỏi chưa đính kèm Audio'
    }
    const subItemMatchedSlots = audioMatchedSlots.filter((s) => slotMatchesSubItems(s, qItemCount))
    if (subItemMatchedSlots.length === 0) {
      const boundedSlots = audioMatchedSlots.filter((s) => slotHasSubItemBounds(s))
      const allZero = boundedSlots.every((s) => (s.maxSubItems ?? 0) === 0)
      if (allZero) {
        return `Vị trí này không hỗ trợ câu hỏi con (câu hỏi đang có ${qItemCount} câu con)`
      }
      const ranges = [
        ...new Set(boundedSlots.map((s) => `${s.minSubItems ?? 0}–${s.maxSubItems ?? 0}`)),
      ]
      return `Số câu con (${qItemCount}) ngoài khung TBM (${ranges.join(', ')} câu)`
    }
    if (!selected.some((s) => s.id === q.id)) {
      if (!isEnglishCourse && selected.filter((s) => s.difficulty === q.difficulty).length >= capacity) {
        return 'Đã chọn đủ số câu cho vị trí phù hợp trong Khung đề'
      }
      const nextSelection = [...selected, q].map((item) => {
        const itemQuota = usage?.find((row) => row.questionId === item.id)
        return {
          difficulty: item.difficulty,
          questionTypeId: item.questionTypeId ?? itemQuota?.questionTypeId ?? null,
          cloId: item.cloId ?? null,
          bloomLevel: item.bloomLevel,
          itemCount:
            item.itemCount ??
            itemQuota?.itemCount ??
            item.items?.length ??
            itemQuota?.items?.length ??
            0,
          hasAudio: Boolean(
            item.hasAudio ||
              item.audioObjectKey ||
              itemQuota?.hasAudio ||
              itemQuota?.audioObjectKey,
          ),
        }
      })
      if (
        !canFitBankSelection(targetSlots, nextSelection, {
          ignoreDifficulty: isEnglishCourse,
          ignoreBloom: isEnglishCourse,
        })
      ) {
        return 'Đã chọn đủ số câu cho vị trí phù hợp trong Khung đề'
      }
    }
    return ''
  }
  async function apply() {
    if (pending.current) return
    pending.current = true
    setBusy(true)
    setError('')
    try {
      if (typeof service.availableQuestions === 'function') {
        const latest = await service.availableQuestions(
          blueprint.id,
          sessionId ?? undefined,
          undefined,
          paperId,
        )
        setUsage(latest)
        if (selected.some((q) => !latest.some((row) => row.questionId === q.id && row.canSelect)))
          throw new Error('Có câu hỏi đã hết lượt sử dụng. Vui lòng chọn câu khác.')
      }
      const details = await Promise.all(selected.map((q) => questionService.getQuestionById(q.id)))
      if (
        details.some(
          (q) =>
            q.courseId !== courseId ||
            !q.isActive ||
            q.approvalStatus !== 'APPROVED' ||
            (!isEnglishCourse && (q.cloId ? !clos.some((c) => c.id === q.cloId) : !hasOpenCloSlot)),
        ) ||
        !canFitBankSelection(
          targetSlots,
          details.map((q) => ({
            difficulty: q.difficulty,
            questionTypeId: q.questionTypeId ?? null,
            cloId: q.cloId ?? null,
            bloomLevel: q.bloomLevel,
            itemCount: q.itemCount ?? q.items?.length ?? 0,
            hasAudio: Boolean(q.hasAudio || q.audioObjectKey),
          })),
          { ignoreDifficulty: isEnglishCourse, ignoreBloom: isEnglishCourse },
        )
      )
        throw new Error('Có câu hỏi đã thay đổi hoặc không còn phù hợp. Vui lòng chọn lại.')
      onApply(details.map((q) => ({ difficulty: q.difficulty, question: bankQuestion(q) })), !allowReplacement)
    } catch (failure) {
      setError(preparationError(failure))
    } finally {
      pending.current = false
      setBusy(false)
    }
  }
  const searchNeedle = searchQuery.trim().toLowerCase()
  const matching = (result ?? []).filter((q) => {
    const usageRow = usage?.find((row) => row.questionId === q.id)
    const resolvedTypeId = q.questionTypeId ?? usageRow?.questionTypeId ?? null
    return (
      q.isActive !== false &&
      (!q.bankCurationStatus ||
        q.bankCurationStatus === 'BANK_READY' ||
        q.bankCurationStatus === 'CURATED_INTO_BANK') &&
      (!usage || Boolean(usageRow)) &&
      (!questionTypeId || resolvedTypeId === questionTypeId) &&
      (!cloId || isEnglishCourse || q.cloId === cloId) &&
      (!difficulty || isEnglishCourse || q.difficulty === difficulty) &&
      (!bloom || isEnglishCourse || q.bloomLevel === bloom) &&
      (!searchNeedle ||
        q.title.toLowerCase().includes(searchNeedle) ||
        (q.cloCode ?? '').toLowerCase().includes(searchNeedle) ||
        (q.questionTypeName ?? '').toLowerCase().includes(searchNeedle) ||
        Boolean(q.items?.some((it) => it.promptText.toLowerCase().includes(searchNeedle))))
    )
  })
  const pageCount = Math.max(1, Math.ceil(matching.length / 8))
  const currentPage = Math.min(page, pageCount)
  const visible = matching.slice((currentPage - 1) * 8, currentPage * 8)
  return (
    <FormDialog
      title="Chọn câu từ ngân hàng"
      eyebrow="Ngân hàng câu hỏi chính thức"
      icon={BookOpen}
      size="2xl"
      maxHeight="max-h-[88dvh]"
      bodyClassName="pb-0 sm:pb-0"
      nested
      busy={busy}
      onClose={onClose}
      footer={
        <DialogFooter>
          <span className="mr-auto text-sm font-semibold text-[#1C4D8D]">
            Đã chọn {selected.length}/{targetSlots.length} câu
          </span>
          <button type="button" className={ds.outlineButton} disabled={busy} onClick={onClose}>
            Hủy
          </button>
          <button
            type="button"
            className={ds.primaryButton}
            disabled={busy || !selected.length}
            onClick={() => void apply()}
          >
            <Check className="size-4" />
            {busy ? 'Đang tải câu…' : 'Đưa vào đề'}
          </button>
        </DialogFooter>
      }
    >
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2 text-sm text-[#1E3A5F]">
        <p><strong>{emptySlots.length}/{slots.length}</strong> vị trí còn trống. Câu đã chọn sẽ được xếp vào vị trí phù hợp.</p>
        {emptySlots.length < slots.length && (
          <label className="inline-flex items-center gap-2 text-xs font-semibold">
            <input type="checkbox" className="size-4 accent-[#1C4D8D]" checked={allowReplacement}
              disabled={busy} onChange={(event) => {
                const next = event.target.checked
                setAllowReplacement(next)
                if (!next) setSelected([])
              }} />
            Cho phép thay câu đã soạn
          </label>
        )}
      </div>
      {emptySlots.length > 0 && (
        <details className="mb-3 text-xs text-[#1E3A5F]">
          <summary className="w-fit cursor-pointer font-semibold text-[#1C4D8D] hover:text-[#0F2854]">
            Xem yêu cầu các câu còn thiếu
          </summary>
          <ul className="mt-1.5 grid gap-1.5 sm:grid-cols-2">
            {emptySlots.map((slot) => {
              const index = slots.indexOf(slot)
              const details = [
                slot.questionTypeName ?? questionTypes.find((type) => type.id === slot.questionTypeId)?.name,
                slot.targetCloCode ?? clos.find((clo) => clo.id === slot.targetCloId)?.cloCode,
                slotRequiresAudio(slot) ? 'Cần audio' : null,
                (slot.minSubItems ?? 0) > 0 || (slot.maxSubItems ?? 0) > 0
                  ? slot.minSubItems === slot.maxSubItems
                    ? `${slot.minSubItems} câu con`
                    : `${slot.minSubItems ?? 0}–${slot.maxSubItems ?? 'không giới hạn'} câu con`
                  : null,
              ].filter(Boolean)
              return (
                <li key={index} className="min-w-0 rounded-lg border border-[#D6E6F2] bg-white px-2.5 py-1.5">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="font-bold text-[#0F2854]">Câu {index + 1}</span>
                    {!isEnglishCourse && <QuestionDifficultyBadge difficulty={slot.difficulty} compact />}
                    {!isEnglishCourse && slot.bloomLevel && (
                      <span className={cn(ds.infoChip, 'h-[17px] justify-center px-1.5 py-0 text-[11px] leading-none')}>
                        {slot.bloomLevel}
                      </span>
                    )}
                  </div>
                  {details.length > 0 && (
                    <p className="mt-0.5 break-words leading-snug">{details.join(' · ')}</p>
                  )}
                </li>
              )
            })}
          </ul>
        </details>
      )}
      <div className="relative mb-2.5">
        <Search
          className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-[#4988C4]"
          aria-hidden="true"
        />
        <input
          type="search"
          value={searchQuery}
          onChange={(e) => {
            setSearchQuery(e.target.value)
            setPage(1)
          }}
          placeholder="Tìm nhanh theo tiêu đề, CLO, loại câu hỏi hoặc câu con..."
          aria-label="Tìm câu hỏi trong ngân hàng"
          className="w-full rounded-xl border border-[#9EB7D2] bg-white py-2 pr-3 pl-9 text-sm text-[#0F2854] placeholder:text-[#6B87A6] focus:border-[#4988C4] focus:ring-2 focus:ring-[#4988C4]/25 focus:outline-none"
        />
      </div>
      <div
        className={cn(
          'mb-3 grid min-w-0 items-start gap-2',
          isEnglishCourse
            ? 'grid-cols-1'
            : showQuestionTypeFilter
              ? 'grid-cols-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)_minmax(0,9rem)_minmax(0,8.5rem)]'
              : 'grid-cols-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,9rem)_minmax(0,8.5rem)]',
        )}
      >
        {showQuestionTypeFilter && (
          <FilterDropMenu
            label="Loại câu hỏi"
            value={questionTypeId}
            options={[
              { value: '', label: 'Tất cả loại câu hỏi' },
              ...questionTypeOptions,
            ]}
            onChange={(v) => {
              setQuestionTypeId(v)
              setPage(1)
            }}
            className="w-full"
            menuMinWidth={0}
            wrapOptions
          />
        )}
        {!isEnglishCourse && (
          <>
            <FilterDropMenu
              label="Lọc CLO"
              value={cloId}
              options={[
                { value: '', label: 'Tất cả CLO' },
                ...clos.map((c) => ({ value: c.id, label: `${c.cloCode} — ${c.description}` })),
              ]}
              wrapOptions
              onChange={(v) => {
                setCloId(v)
                setPage(1)
              }}
              className="w-full"
              menuMinWidth={0}
            />
            <FilterDropMenu
              label="Độ khó"
              value={difficulty}
              options={[
                { value: '', label: 'Tất cả độ khó' },
                ...(['easy', 'medium', 'hard'] as const).map((value) => ({
                  value,
                  label: DIFFICULTY_LABELS[value],
                })),
              ]}
              onChange={(v) => {
                setDifficulty(v)
                setPage(1)
              }}
              className="w-full max-w-[9rem]"
              menuMinWidth={0}
              wrapOptions
            />
            <FilterDropMenu
              label="Bloom"
              value={bloom}
              disabled={Boolean(singlePinnedBloom)}
              options={
                singlePinnedBloom
                  ? [{ value: singlePinnedBloom, label: singlePinnedBloom }]
                  : [
                      { value: '', label: 'Tất cả Bloom' },
                      ...bloomFilterOptions.map((value) => ({ value, label: value })),
                    ]
              }
              onChange={(v) => {
                setBloom(v)
                setPage(1)
              }}
              className="w-full max-w-[8.5rem]"
              menuMinWidth={0}
              wrapOptions
            />
          </>
        )}
      </div>
      {error && (
        <ExamLoadError
          message={error}
          onRetry={() => {
            setRetry((n) => n + 1)
            setLoading(true)
          }}
        />
      )}
      {loading ? (
        <LoadingState />
      ) : !visible.length ? (
        <EmptyState
          className="mb-3"
          icon={BookOpen}
          title="Chưa có câu hỏi phù hợp"
          description="Thử điều chỉnh bộ lọc hoặc tạo câu hỏi mới."
        />
      ) : (
        <div className="space-y-2 pb-3">
          {visible.map((q) => {
            const why = reason(q)
            const checked = selected.some((s) => s.id === q.id)
            return (
              <label
                key={q.id}
                className={cn(
                  'flex min-w-0 items-start gap-3 rounded-xl border px-3 py-2 transition-colors',
                  why
                    ? 'cursor-not-allowed border-[#DDE8F2] bg-[#F8FBFD] opacity-55'
                    : checked
                      ? 'cursor-pointer border-[#1C4D8D] bg-[#EAF3FC] ring-1 ring-[#9EB7D2]'
                      : 'cursor-pointer border-[#CBD8E6] bg-white hover:border-[#4988C4] hover:bg-[#F4F9FD]',
                )}
              >
                <input
                  type="checkbox"
                  aria-label={`Chọn ${q.title}`}
                  className="mt-1 size-4 shrink-0 accent-[#1C4D8D]"
                  checked={checked}
                  disabled={busy || (Boolean(why) && !checked)}
                  onChange={(e) =>
                    setSelected((s) =>
                      e.target.checked ? [...s, q] : s.filter((x) => x.id !== q.id),
                    )
                  }
                />
                <div className="min-w-0">
                  {(() => {
                    const usageRow = usage?.find((row) => row.questionId === q.id)
                    const resolvedTypeName =
                      q.questionTypeName ??
                      usageRow?.questionTypeName ??
                      questionTypes.find((qt) => qt.id === (q.questionTypeId ?? usageRow?.questionTypeId))
                        ?.name
                    const resolvedArchetype = normalizeQuestionArchetype(
                      q.archetypeCode ?? usageRow?.archetypeCode,
                    )
                    const rowItemCount =
                      q.itemCount ?? usageRow?.itemCount ?? q.items?.length ?? usageRow?.items?.length ?? 0
                    const rowHasAudio = Boolean(
                      q.hasAudio || q.audioObjectKey || usageRow?.hasAudio || usageRow?.audioObjectKey,
                    )
                    return (
                      <>
                        <div className="mb-1 flex flex-wrap gap-2">
                          {!isEnglishCourse && <QuestionDifficultyBadge difficulty={q.difficulty} />}
                          {resolvedTypeName && (
                            <span className="inline-flex items-center rounded-full border border-[#9EB7D2] bg-[#E7F3FB] px-2.5 py-0.5 text-xs font-bold text-[#1C4D8D]">
                              {resolvedTypeName}
                            </span>
                          )}
                          {!resolvedTypeName && resolvedArchetype !== 'ORAL_STANDARD' && (
                            <span className={ds.infoChip}>
                              {getArchetypeMeta(resolvedArchetype).shortLabel}
                            </span>
                          )}
                          {rowItemCount > 0 && (
                            <span className={ds.infoChip}>{rowItemCount} câu con</span>
                          )}
                          {rowHasAudio && <span className={ds.successChip}>Có Audio</span>}
                          {!isEnglishCourse && (
                            <>
                              <span className={ds.infoChip}>
                                {clos.find((c) => c.id === q.cloId)?.cloCode ?? 'Chưa gắn CLO'}
                              </span>
                              <span className={ds.infoChip}>{q.bloomLevel}</span>
                            </>
                          )}
                          {typeof usageRow?.bankUsageCount === 'number' && (
                            <span className={ds.mutedChip}>
                              Đang dùng trong {usageRow.bankUsageCount} bộ đề
                            </span>
                          )}
                        </div>
                        <p className="text-sm font-bold wrap-anywhere text-[#0F2854]">{q.title}</p>
                        {usageRow &&
                          ((Boolean(sessionId) && usageRow.maxUses > 0) ||
                            usageRow.isYellowPendingByOtherLecturer) && (
                          <div className="mt-1 flex flex-wrap items-center gap-2">
                            {Boolean(sessionId) && usageRow.maxUses > 0 && (
                              <p className="text-xs text-[#1E3A5F]">
                                Đã dùng {usageRow.usedCount}/{usageRow.maxUses} đề trong kỳ thi
                              </p>
                            )}
                            {usageRow.isYellowPendingByOtherLecturer && (
                              <span className="inline-flex items-center rounded-full border border-[#efd092] bg-[#fff7e6] px-2 py-0.5 text-xs font-bold text-[#94600e]">
                                {usageRow.yellowWarningLabel ?? 'Đã có người chọn, đang chờ duyệt'}
                              </span>
                            )}
                          </div>
                        )}
                      </>
                    )
                  })()}
                  {why && <p className="mt-1 text-xs text-[#1E3A5F]">{why}</p>}
                </div>
              </label>
            )
          })}
        </div>
      )}
      {!loading && !error && pageCount > 1 && (
        <ListPagination compact
          label="Phân trang ngân hàng"
          page={currentPage}
          pageCount={pageCount}
          onPageChange={(n) => {
            setPage(n)
          }}
        />
      )}
    </FormDialog>
  )
}
