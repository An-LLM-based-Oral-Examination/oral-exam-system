import { QuestionDifficultyBadge } from './QuestionDifficultyBadge'
import { useEffect, useRef, useState } from 'react'
import { BookOpen, Check } from 'lucide-react'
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
  type PaperQuestionDraft,
  type QuestionSlot,
} from '@/lib/examPaperAuthoring'
import { getArchetypeMeta, normalizeQuestionArchetype } from '@/lib/mf04V4Archetypes'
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
  sessionId?: string | null
  paperId?: string
  blueprint: ExamBlueprint
  clos: CourseClo[]
  slots: QuestionSlot[]
  activeSlot?: QuestionSlot
  questionTypes?: CourseQuestionTypeDto[]
  onClose: () => void
  onApply: (questions: IncomingQuestion[]) => void
}) {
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
  const singlePinnedBloom = pinnedSlotBlooms.length === 1 ? pinnedSlotBlooms[0] : null
  const bloomFilterOptions =
    pinnedSlotBlooms.length > 0 ? pinnedSlotBlooms : bloomOptions
  const [difficulty, setDifficulty] = useState('')
  const [questionTypeId, setQuestionTypeId] = useState(() =>
    showQuestionTypeFilter ? (activeSlot?.questionTypeId ?? '') : '',
  )
  const [bloom, setBloom] = useState(() => singlePinnedBloom ?? activeSlot?.bloomLevel ?? '')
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
    ? slots.some((s) => !s.targetCloId)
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
    if (q.cloId ? !clos.some((c) => c.id === q.cloId) : !hasOpenCloSlot) return 'Ngoài phạm vi CLO'
    const capacity = blueprint[`${q.difficulty}Count`]
    if (!capacity) return 'Cấu trúc không có mức độ khó này'
    const matchingSlots = slots.filter(
      (s) =>
        s.difficulty === q.difficulty &&
        (!s.questionTypeId || s.questionTypeId === resolvedTypeId) &&
        (!s.targetCloId || s.targetCloId === q.cloId) &&
        (!s.bloomLevel || s.bloomLevel === q.bloomLevel),
    )
    if (matchingSlots.length === 0) {
      return 'Không khớp Loại câu hỏi / CLO / Bloom của các vị trí trong Khung đề'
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
      if (selected.filter((s) => s.difficulty === q.difficulty).length >= capacity) {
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
      if (!canFitBankSelection(slots, nextSelection)) {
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
            (q.cloId ? !clos.some((c) => c.id === q.cloId) : !hasOpenCloSlot),
        ) ||
        !canFitBankSelection(
          slots,
          details.map((q) => ({
            difficulty: q.difficulty,
            questionTypeId: q.questionTypeId ?? null,
            cloId: q.cloId ?? null,
            bloomLevel: q.bloomLevel,
            itemCount: q.itemCount ?? q.items?.length ?? 0,
            hasAudio: Boolean(q.hasAudio || q.audioObjectKey),
          })),
        )
      )
        throw new Error('Có câu hỏi đã thay đổi hoặc không còn phù hợp. Vui lòng chọn lại.')
      onApply(details.map((q) => ({ difficulty: q.difficulty, question: bankQuestion(q) })))
    } catch (failure) {
      setError(preparationError(failure))
    } finally {
      pending.current = false
      setBusy(false)
    }
  }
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
      (!cloId || q.cloId === cloId) &&
      (!difficulty || q.difficulty === difficulty) &&
      (!bloom || q.bloomLevel === bloom)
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
      size="6xl"
      maxHeight="h-[min(92dvh,900px)] max-h-[92dvh]"
      bodyClassName="pb-0 sm:pb-0"
      nested
      busy={busy}
      onClose={onClose}
      footer={
        <DialogFooter>
          <span className="mr-auto text-sm font-semibold text-[#1C4D8D]">
            Đã chọn {selected.length} câu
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
      {activeSlot &&
        (activeSlot.questionTypeName ||
          activeSlot.targetCloCode ||
          activeSlot.bloomLevel ||
          (activeSlot.maxSubItems ?? 0) > 0 ||
          slotRequiresAudio(activeSlot)) && (
          <div className="mb-3 flex flex-wrap items-center gap-1.5 rounded-xl border border-[#CBD8E6] bg-[#F8FBFD] px-3 py-2 text-xs text-[#1E3A5F]">
            <span className="font-semibold text-[#0F2854]">Yêu cầu vị trí đang chọn:</span>
            {activeSlot.questionTypeName && (
              <span className={ds.infoChip}>{activeSlot.questionTypeName}</span>
            )}
            {activeSlot.archetypeCode && activeSlot.archetypeCode !== 'ORAL_STANDARD' && (
              <span className={ds.infoChip}>
                {getArchetypeMeta(activeSlot.archetypeCode).shortLabel}
              </span>
            )}
            {activeSlot.targetCloCode && (
              <span className={ds.infoChip}>CLO bắt buộc: {activeSlot.targetCloCode}</span>
            )}
            {activeSlot.bloomLevel && (
              <span className={ds.infoChip}>Bloom bắt buộc: {activeSlot.bloomLevel}</span>
            )}
            {(activeSlot.maxSubItems ?? 0) > 0 && (
              <span className={ds.infoChip}>
                Khung câu con: {activeSlot.minSubItems ?? 0}–{activeSlot.maxSubItems} câu
              </span>
            )}
            {slotRequiresAudio(activeSlot) && (
              <span className="inline-flex items-center rounded-full border border-[#9EB7D2] bg-[#E7F3FB] px-2.5 py-0.5 text-xs font-bold text-[#1C4D8D]">
                Bắt buộc Audio · tối đa {activeSlot.maxAudioPlays} lượt nghe
              </span>
            )}
            <span className="w-full text-[11px] font-medium text-[#1E3A5F]">
              Mẹo: Có thể tích chọn nhiều câu một lúc để điền nhanh cho nhiều vị trí trong bộ đề (đổi bộ lọc Loại câu hỏi sang &ldquo;Tất cả&rdquo; nếu muốn chọn nhiều loại cùng lượt).
            </span>
          </div>
        )}
      <div
        className={cn(
          'mb-3 grid min-w-0 gap-2',
          showQuestionTypeFilter
            ? 'sm:grid-cols-2 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,0.9fr)_minmax(0,0.9fr)_minmax(0,1.2fr)]'
            : 'sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,2fr)]',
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
          />
        )}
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
          className="w-full"
          menuMinWidth={0}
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
          className="w-full"
          menuMinWidth={0}
        />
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
        <div className="space-y-2.5 pb-3">
          {visible.map((q) => {
            const why = reason(q)
            const checked = selected.some((s) => s.id === q.id)
            return (
              <label
                key={q.id}
                className={cn(
                  'flex min-w-0 items-start gap-3 rounded-xl border px-4 py-3.5 transition-colors',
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
                          <QuestionDifficultyBadge difficulty={q.difficulty} />
                          {resolvedTypeName && (
                            <span className="inline-flex items-center rounded-full border border-[#9EB7D2] bg-[#E7F3FB] px-2.5 py-0.5 text-xs font-bold text-[#1C4D8D]">
                              {resolvedTypeName}
                            </span>
                          )}
                          {resolvedArchetype !== 'ORAL_STANDARD' && (
                            <span className={ds.infoChip}>
                              {getArchetypeMeta(resolvedArchetype).shortLabel}
                            </span>
                          )}
                          {rowItemCount > 0 && (
                            <span className={ds.infoChip}>{rowItemCount} câu con</span>
                          )}
                          {rowHasAudio && <span className={ds.successChip}>Có Audio</span>}
                          <span className={ds.infoChip}>
                            {clos.find((c) => c.id === q.cloId)?.cloCode ?? 'Chưa gắn CLO'}
                          </span>
                          <span className={ds.infoChip}>{q.bloomLevel}</span>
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
      {!loading && !error && matching.length > 0 && (
        <ListPagination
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
