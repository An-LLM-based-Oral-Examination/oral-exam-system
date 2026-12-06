import { useEffect, useMemo, useRef, useState } from 'react'
import {
  BookOpenCheck,
  Check,
  FileCheck2,
  PenSquare,
  Trash2,
} from 'lucide-react'
import { FormDialog, DialogFooter } from '@/design/overlays'
import { ds } from '@/design/system'
import { cn } from '@/lib/utils'
import { FilterDropMenu } from '@/components/common/FilterDropMenu'
import { SearchField } from '@/components/common/SearchField'
import { LoadingState } from '@/components/common/LoadingState'
import { EmptyState } from '@/components/common/EmptyState'
import { fieldLabelClass } from '@/components/common/formFieldClasses'
import { QuestionDetailContent } from '@/components/question/QuestionDetailContent'
import { toast } from '@/components/common/toastStore'
import { courseQuestionTypeService } from '@/services/courseQuestionType.service'
import { questionService } from '@/services/question.service'
import { examPreparationService as service } from '@/services/examPreparation.service'
import {
  DIFFICULTY_LABELS,
  PAPER_LABELS,
  preparationDate,
  preparationError,
} from '@/lib/examPreparation'
import type { CourseClo } from '@/types/courseClo.types'
import type { ExamPaper, PaperQuestion } from '@/types/examPreparation.types'
import type { CourseQuestionTypeDto } from '@/types/mf04V3.types'
import type { QuestionSummary } from '@/types/rubric.types'
import { ExamLoadError } from './ExamPreparationShared'
import { QuestionDifficultyBadge } from './QuestionDifficultyBadge'

const difficultyFilterOptions = [
  { value: '', label: 'Tất cả độ khó' },
  { value: 'easy', label: DIFFICULTY_LABELS.easy },
  { value: 'medium', label: DIFFICULTY_LABELS.medium },
  { value: 'hard', label: DIFFICULTY_LABELS.hard },
]

function normalizeDifficulty(value: string) {
  return value.trim().toLowerCase()
}

function toDetailContentQuestion(q: PaperQuestion) {
  return {
    content: q.content,
    imageUrl: q.imageUrl,
    imageAlt: q.imageDescription,
    sampleAnswer: q.sampleAnswer,
    rubric: {
      name: q.rubricName ?? 'Thang điểm câu hỏi',
      totalMaxScore: q.totalMaxScore,
      criteria: q.criteria.map((c, idx) => ({
        id: `${q.questionId}-criterion-${idx}`,
        criterionName: c.name,
        description: c.description,
        maxScore: c.maxScore,
      })),
    },
  }
}

interface SelectableSampleQuestion {
  id: string
  title: string
  difficulty: string
  cloId?: string | null
  bloomLevel?: string | null
  questionTypeId?: string | null
  questionTypeName?: string | null
  isExistingInSample?: boolean
}

export function SamplePaperCreateDialog({
  courseId,
  courseCode,
  structureId,
  sessionId,
  clos,
  questionTypes,
  excludedQuestionIds = [],
  initialPaper,
  onClose,
  onSaved,
}: {
  courseId: string
  courseCode: string
  structureId: string
  sessionId: string
  clos: CourseClo[]
  questionTypes?: CourseQuestionTypeDto[]
  excludedQuestionIds?: readonly string[]
  initialPaper?: ExamPaper
  onClose: () => void
  onSaved: () => void
}) {
  const isEditing = Boolean(initialPaper)
  const initialQuestionIds = useMemo(
    () => new Set(initialPaper?.questions.map((q) => q.questionId) ?? []),
    [initialPaper],
  )
  const excludedSet = useMemo(
    () => new Set(excludedQuestionIds.filter((id) => !initialQuestionIds.has(id))),
    [excludedQuestionIds, initialQuestionIds],
  )
  const [setCode, setSetCode] = useState(() => initialPaper?.setCode ?? `MAU-${courseCode}`)
  const [difficulty, setDifficulty] = useState('')
  const [cloId, setCloId] = useState('')
  const [questionTypeFilter, setQuestionTypeFilter] = useState('')
  const [searchText, setSearchText] = useState('')
  const [questionsState, setQuestionsState] = useState<{
    key: string
    items?: QuestionSummary[]
    error?: string
  }>()
  const [selectedIds, setSelectedIds] = useState<string[]>(
    () =>
      initialPaper
        ? [...initialPaper.questions]
            .sort((a, b) => a.orderIndex - b.orderIndex)
            .map((q) => q.questionId)
        : [],
  )
  const [retryCount, setRetryCount] = useState(0)
  const [questionTypesState, setQuestionTypesState] = useState<{
    key: string
    items?: CourseQuestionTypeDto[]
  }>()
  const [busy, setBusy] = useState(false)
  const [submitError, setSubmitError] = useState('')
  const pending = useRef(false)
  const requestKey = `${courseId}:${retryCount}`
  const qtRequestKey = courseId
  const loading = questionsState?.key !== requestKey
  const loadError = questionsState?.key === requestKey ? (questionsState.error ?? '') : ''

  useEffect(() => {
    if (questionTypes) return
    const controller = new AbortController()
    void courseQuestionTypeService
      .list(courseId, false, controller.signal)
      .then((rows) => {
        if (!controller.signal.aborted) {
          setQuestionTypesState({ key: qtRequestKey, items: rows })
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setQuestionTypesState({ key: qtRequestKey, items: [] })
        }
      })
    return () => {
      controller.abort()
    }
  }, [courseId, qtRequestKey, questionTypes])

  useEffect(() => {
    const controller = new AbortController()
    async function loadBank() {
      const first = await questionService.getQuestions(
        {
          courseId,
          usageScope: 'exam',
          approvalStatus: 'APPROVED',
          bankReadyOnly: true,
          excludeRealExamSets: true,
          pageNumber: 1,
          pageSize: 100,
        },
        controller.signal,
      )
      const rows = [...first.items]
      for (let next = 2; next <= first.totalPages; next += 4) {
        if (controller.signal.aborted) return rows
        const pages = await Promise.all(
          Array.from({ length: Math.min(4, first.totalPages - next + 1) }, (_, offset) =>
            questionService.getQuestions(
              {
                courseId,
                usageScope: 'exam',
                approvalStatus: 'APPROVED',
                bankReadyOnly: true,
                excludeRealExamSets: true,
                pageNumber: next + offset,
                pageSize: 100,
              },
              controller.signal,
            ),
          ),
        )
        for (const page of pages) rows.push(...page.items)
      }
      return rows
    }
    void loadBank()
      .then((rows) => {
        if (!controller.signal.aborted) setQuestionsState({ key: requestKey, items: rows })
      })
      .catch((failure) => {
        if (!controller.signal.aborted) {
          setQuestionsState({ key: requestKey, error: preparationError(failure) })
        }
      })
    return () => {
      controller.abort()
    }
  }, [courseId, requestKey])

  const bankEligibleQuestions = useMemo<SelectableSampleQuestion[]>(() => {
    const questions = questionsState?.items ?? []
    const existingRows: SelectableSampleQuestion[] = initialPaper
      ? [...initialPaper.questions]
          .sort((a, b) => a.orderIndex - b.orderIndex)
          .map((q) => ({
            id: q.questionId,
            title: q.title,
            difficulty: q.difficulty,
            cloId: q.cloId ?? null,
            bloomLevel: q.bloomLevel ?? null,
            questionTypeId: q.questionTypeId ?? null,
            questionTypeName: q.questionTypeName ?? null,
            isExistingInSample: true,
          }))
      : []
    const seenIds = new Set(existingRows.map((item) => item.id))
    const filteredBank: SelectableSampleQuestion[] = questions
      .filter((q) => {
        if (seenIds.has(q.id)) return false
        if (q.isActive === false) return false
        if (excludedSet.has(q.id)) return false
        if (
          q.bankCurationStatus &&
          q.bankCurationStatus !== 'BANK_READY' &&
          q.bankCurationStatus !== 'CURATED_INTO_BANK'
        ) {
          return false
        }
        return true
      })
      .map((q) => ({
        id: q.id,
        title: q.title,
        difficulty: q.difficulty,
        cloId: q.cloId ?? null,
        bloomLevel: q.bloomLevel ?? null,
        questionTypeId: q.questionTypeId ?? null,
        questionTypeName: q.questionTypeName ?? null,
      }))
    return [...existingRows, ...filteredBank]
  }, [questionsState?.items, excludedSet, initialPaper])

  const totalAvailableCount = bankEligibleQuestions.length

  const filteredQuestions = useMemo(() => {
    const query = searchText.trim().toLocaleLowerCase('vi-VN')
    return bankEligibleQuestions.filter((q) => {
      if (difficulty && normalizeDifficulty(q.difficulty) !== difficulty) return false
      if (cloId && q.cloId !== cloId) return false
      if (questionTypeFilter && q.questionTypeId !== questionTypeFilter) return false
      if (!query) return true
      const matchedClo = clos.find((item) => item.id === q.cloId)?.cloCode ?? ''
      return `${q.title} ${q.bloomLevel} ${matchedClo} ${q.questionTypeName ?? ''}`
        .toLocaleLowerCase('vi-VN')
        .includes(query)
    })
  }, [bankEligibleQuestions, difficulty, cloId, questionTypeFilter, searchText, clos])

  const activeQuestionTypes = useMemo(() => {
    const source =
      questionTypes ??
      (questionTypesState?.key === qtRequestKey ? (questionTypesState.items ?? []) : [])
    return source.filter((item) => item.isActive)
  }, [questionTypes, questionTypesState, qtRequestKey])

  function toggleQuestion(id: string) {
    setSelectedIds((current) =>
      current.includes(id) ? current.filter((item) => item !== id) : [...current, id],
    )
  }

  const totalSelectedCount = selectedIds.length

  async function save() {
    if (pending.current) return
    const trimmedCode = setCode.trim().toUpperCase()
    if (!trimmedCode) {
      setSubmitError('Vui lòng nhập mã đề mẫu.')
      return
    }
    if (totalSelectedCount === 0) {
      setSubmitError('Vui lòng chọn ít nhất 1 câu hỏi đã duyệt từ ngân hàng để tạo đề mẫu.')
      return
    }
    pending.current = true
    setBusy(true)
    setSubmitError('')
    try {
      if (initialPaper) {
        await service.updateSamplePaper(initialPaper.id, {
          setCode: trimmedCode,
          questionIds: selectedIds,
        })
        toast.success(`Đã cập nhật đề mẫu ${trimmedCode}.`)
      } else {
        await service.createSamplePaper({
          structureId,
          courseId,
          sessionId,
          setCode: trimmedCode,
          questionIds: selectedIds,
        })
        toast.success(`Đã tạo đề mẫu ${trimmedCode}.`)
      }
      onSaved()
      onClose()
    } catch (failure) {
      setSubmitError(preparationError(failure))
    } finally {
      pending.current = false
      setBusy(false)
    }
  }

  const cloFilterOptions = [
    { value: '', label: 'Tất cả CLO' },
    ...clos.map((c) => ({ value: c.id, label: c.cloCode })),
  ]
  const questionTypeFilterOptions = useMemo(() => {
    const entries = new Map<string, string>()
    for (const qt of activeQuestionTypes) {
      entries.set(qt.id, qt.code ? `${qt.name} (${qt.code})` : qt.name)
    }
    for (const q of bankEligibleQuestions) {
      if (q.questionTypeId && !entries.has(q.questionTypeId)) {
        entries.set(q.questionTypeId, q.questionTypeName ?? 'Loại câu hỏi')
      }
    }
    return [
      { value: '', label: 'Tất cả loại câu hỏi' },
      ...Array.from(entries, ([value, label]) => ({ value, label })),
    ]
  }, [activeQuestionTypes, bankEligibleQuestions])

  return (
    <FormDialog
      title={isEditing ? 'Chỉnh sửa đề mẫu tham khảo' : 'Tạo đề mẫu tham khảo'}
      eyebrow={courseCode}
      icon={FileCheck2}
      size="3xl"
      maxHeight="max-h-[min(92dvh,900px)]"
      spacing="custom"
      busy={busy}
      onClose={() => {
        if (!pending.current) onClose()
      }}
      footer={
        <DialogFooter>
          <span className="mr-auto text-sm font-semibold text-[#1C4D8D]">
            Đã chọn {totalSelectedCount} câu hỏi
          </span>
          <button type="button" className={ds.outlineButton} disabled={busy} onClick={onClose}>
            Hủy
          </button>
          <button
            type="button"
            className={ds.primaryButton}
            disabled={busy || (loading && !isEditing) || !setCode.trim() || totalSelectedCount === 0}
            onClick={() => void save()}
          >
            <Check className="size-4" aria-hidden="true" />
            {busy ? 'Đang lưu…' : isEditing ? 'Lưu thay đổi' : 'Lưu đề mẫu'}
          </button>
        </DialogFooter>
      }
    >
      <div className="space-y-4">
        <section
          className={cn(
            'rounded-2xl border border-[#9EB7D2] bg-white p-4',
            ds.panelShadow,
          )}
        >
          <div className="grid gap-3 sm:grid-cols-[minmax(0,220px)_minmax(0,1fr)] sm:items-center">
            <div>
              <label htmlFor="sample-set-code" className={fieldLabelClass()}>
                Mã đề mẫu
              </label>
              <input
                id="sample-set-code"
                type="text"
                maxLength={50}
                className={cn(ds.field, 'mt-1.5 uppercase')}
                placeholder="VD: MAU-PRN231-01"
                value={setCode}
                disabled={busy}
                onChange={(e) => {
                  setSetCode(e.target.value)
                  if (submitError) setSubmitError('')
                }}
              />
            </div>
            <div className="rounded-xl border border-[#CBD8E6] bg-[#F4FBFD] px-3.5 py-2.5 text-xs leading-relaxed text-[#1E3A5F]">
              <p>
                Đề mẫu giúp giảng viên tham khảo chuẩn ra đề. Câu hỏi thuộc đề mẫu tự động ẩn khỏi
                đề thi thật và không tính vào số lượng bộ đề cần bàn giao.
              </p>
              {!loading && !loadError && (
                <p className="mt-1 font-bold text-[#0F2854]">
                  Ngân hàng thi thật khả dụng: {totalAvailableCount} câu đã duyệt
                </p>
              )}
            </div>
          </div>

        </section>

        <section
          className={cn(
            'space-y-3 rounded-2xl border border-[#9EB7D2] bg-white p-4',
            ds.panelShadow,
          )}
        >
          {loading && !isEditing ? (
            <LoadingState label="Đang tải câu hỏi đã duyệt trong ngân hàng…" />
          ) : loadError && totalAvailableCount === 0 ? (
            <ExamLoadError
              message={loadError}
              onRetry={() => setRetryCount((current) => current + 1)}
            />
          ) : totalAvailableCount === 0 ? (
            <EmptyState
              compact
              icon={BookOpenCheck}
              title="Chưa có câu hỏi đã duyệt trong ngân hàng"
              description="Cần Giảng viên soạn và gửi duyệt câu hỏi trước khi tạo đề mẫu. Đề mẫu tham khảo chỉ sử dụng câu hỏi thi thật đã được duyệt trong ngân hàng môn học."
            />
          ) : (
              <>
                {loadError && (
                  <ExamLoadError
                    message={loadError}
                    onRetry={() => setRetryCount((current) => current + 1)}
                  />
                )}
                <div className="flex flex-wrap items-center gap-2">
                  <div className="min-w-52 flex-1">
                    <SearchField
                      aria-label="Tìm câu hỏi đề mẫu"
                      placeholder="Tìm theo tiêu đề hoặc CLO"
                      value={searchText}
                      onChange={(e) => setSearchText(e.target.value)}
                    />
                  </div>
                  <FilterDropMenu
                    label="Tất cả độ khó"
                    value={difficulty}
                    options={difficultyFilterOptions}
                    onChange={setDifficulty}
                    className={ds.filterRole}
                    menuMinWidth={0}
                  />
                  <FilterDropMenu
                    label="Tất cả CLO"
                    value={cloId}
                    options={cloFilterOptions}
                    onChange={setCloId}
                    className={ds.filterRole}
                    wrapOptions
                    menuMinWidth={0}
                  />
                  {questionTypeFilterOptions.length > 1 && (
                    <FilterDropMenu
                      label="Tất cả loại câu hỏi"
                      value={questionTypeFilter}
                      options={questionTypeFilterOptions}
                      onChange={setQuestionTypeFilter}
                      className={ds.filterRole}
                      wrapOptions
                      menuMinWidth={0}
                    />
                  )}
                </div>

                {filteredQuestions.length === 0 ? (
                  <EmptyState
                    compact
                    icon={BookOpenCheck}
                    title="Chưa có câu hỏi phù hợp"
                    description="Chưa tìm thấy câu hỏi thi thật đã duyệt theo bộ lọc hiện tại."
                  />
                ) : (
                  <div className="max-h-72 divide-y divide-[#CBD8E6] overflow-y-auto rounded-xl border border-[#CBD8E6] bg-white">
                    {filteredQuestions.map((q) => {
                      const checked = selectedIds.includes(q.id)
                      const questionClo = clos.find((item) => item.id === q.cloId)
                      return (
                        <label
                          key={q.id}
                          className={cn(
                            'flex cursor-pointer items-start gap-3 px-3.5 py-3 transition-colors',
                            checked ? 'bg-[#E7F3FB]' : 'hover:bg-[#F4FBFD]',
                            busy && 'cursor-wait',
                          )}
                        >
                          <input
                            type="checkbox"
                            className="mt-0.5 size-4 shrink-0 accent-[#1C4D8D]"
                            checked={checked}
                            disabled={busy}
                            onChange={() => toggleQuestion(q.id)}
                          />
                          <div className="min-w-0 flex-1">
                            <p className="text-sm font-bold wrap-anywhere text-[#0F2854]">
                              {q.title}
                            </p>
                            <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                              <QuestionDifficultyBadge difficulty={q.difficulty} />
                              {q.isExistingInSample && (
                                <span className={ds.successChip}>Đang trong đề mẫu</span>
                              )}
                              {q.questionTypeName && (
                                <span className={ds.mutedChip}>{q.questionTypeName}</span>
                              )}
                              {questionClo && (
                                <span className={ds.infoChip}>{questionClo.cloCode}</span>
                              )}
                              {q.bloomLevel && <span className={ds.infoChip}>{q.bloomLevel}</span>}
                            </div>
                          </div>
                        </label>
                      )
                    })}
                  </div>
                )}
              </>
            )}
          </section>

        {submitError && <ExamLoadError message={submitError} />}
      </div>
    </FormDialog>
  )
}

export function SamplePaperViewerDialog({
  paper,
  clos,
  canEdit = false,
  canDelete = false,
  onEdit,
  onClose,
  onDeleted,
}: {
  paper: ExamPaper
  clos: CourseClo[]
  canEdit?: boolean
  canDelete?: boolean
  onEdit?: () => void
  onClose: () => void
  onDeleted?: () => void
}) {
  const [confirmingDelete, setConfirmingDelete] = useState(false)
  const [busy, setBusy] = useState(false)
  const [deleteError, setDeleteError] = useState('')
  const [activeIndex, setActiveIndex] = useState(0)
  const pending = useRef(false)
  const orderedQuestions = useMemo(
    () => [...paper.questions].sort((a, b) => a.orderIndex - b.orderIndex),
    [paper.questions],
  )
  const currentQuestion = orderedQuestions[activeIndex] ?? orderedQuestions[0]
  const currentClo = currentQuestion
    ? clos.find((item) => item.id === currentQuestion.cloId)
    : undefined

  async function handleDelete() {
    if (pending.current) return
    pending.current = true
    setBusy(true)
    setDeleteError('')
    try {
      await service.deleteSamplePaper(paper.id)
      toast.success(`Đã xóa đề mẫu ${paper.setCode}.`)
      onDeleted?.()
      onClose()
    } catch (failure) {
      setDeleteError(preparationError(failure))
    } finally {
      pending.current = false
      setBusy(false)
    }
  }

  return (
    <FormDialog
      title={`Đề mẫu: ${paper.setCode}`}
      eyebrow={`Tham khảo · ${orderedQuestions.length} câu hỏi`}
      icon={FileCheck2}
      size="lg"
      spacing="custom"
      busy={busy}
      onClose={() => {
        if (!pending.current) onClose()
      }}
      footer={
        <DialogFooter>
          {canDelete && !confirmingDelete && (
            <button
              type="button"
              className={cn(
                ds.outlineButton,
                'mr-auto border-[#c2415b] text-[#9f1239] enabled:hover:border-[#9f1239] enabled:hover:bg-[#fff1f3]',
              )}
              disabled={busy}
              onClick={() => {
                setConfirmingDelete(true)
                setDeleteError('')
              }}
            >
              <Trash2 className="size-4" aria-hidden="true" />
              Xóa đề mẫu
            </button>
          )}
          {canDelete && confirmingDelete && (
            <div className="mr-auto flex flex-wrap items-center gap-2">
              <span className="text-sm font-semibold text-[#9f1239]">
                Xác nhận xóa đề mẫu này?
              </span>
              <button
                type="button"
                className={ds.outlineButton}
                disabled={busy}
                onClick={() => setConfirmingDelete(false)}
              >
                Hủy
              </button>
              <button
                type="button"
                className={cn(
                  ds.primaryButton,
                  'bg-[#c2415b] enabled:hover:bg-[#a83249]',
                )}
                disabled={busy}
                onClick={() => void handleDelete()}
              >
                <Trash2 className="size-4" aria-hidden="true" />
                {busy ? 'Đang xóa…' : 'Xác nhận xóa'}
              </button>
            </div>
          )}
          <button type="button" className={ds.outlineButton} disabled={busy} onClick={onClose}>
            Đóng
          </button>
          {canEdit && onEdit && !confirmingDelete && (
            <button type="button" className={ds.primaryButton} disabled={busy} onClick={onEdit}>
              <PenSquare className="size-4" aria-hidden="true" />
              Chỉnh sửa đề mẫu
            </button>
          )}
        </DialogFooter>
      }
    >
      <div className="space-y-4">
        <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-[#9EB7D2] bg-white px-4 py-3 text-sm text-[#1E3A5F]">
          <span className={ds.infoChip}>Đề mẫu tham khảo</span>
          <span className={ds.infoChip}>{PAPER_LABELS[paper.status] ?? paper.status}</span>
          <span className="text-xs font-medium">Tạo lúc {preparationDate(paper.generatedAt)}</span>
        </div>

        {deleteError && <ExamLoadError message={deleteError} />}

        {orderedQuestions.length === 0 ? (
          <EmptyState
            icon={FileCheck2}
            title="Đề mẫu chưa có câu hỏi"
            description="Không có câu hỏi nào trong bộ đề mẫu này."
          />
        ) : (
          <div className="space-y-3">
            {orderedQuestions.length > 1 && (
              <div
                role="tablist"
                aria-label="Danh sách câu hỏi đề mẫu"
                className="flex flex-wrap gap-1.5"
              >
                {orderedQuestions.map((question, idx) => (
                  <button
                    key={question.questionId}
                    id={`sample-viewer-tab-${idx}`}
                    type="button"
                    role="tab"
                    tabIndex={activeIndex === idx ? 0 : -1}
                    aria-selected={activeIndex === idx}
                    onClick={() => setActiveIndex(idx)}
                    onKeyDown={(event) => {
                      let nextIndex: number | null = null
                      if (event.key === 'ArrowRight')
                        nextIndex = (idx + 1) % orderedQuestions.length
                      else if (event.key === 'ArrowLeft')
                        nextIndex = (idx - 1 + orderedQuestions.length) % orderedQuestions.length
                      else if (event.key === 'Home') nextIndex = 0
                      else if (event.key === 'End') nextIndex = orderedQuestions.length - 1
                      if (nextIndex === null) return
                      event.preventDefault()
                      setActiveIndex(nextIndex)
                      document.getElementById(`sample-viewer-tab-${nextIndex}`)?.focus()
                    }}
                    className={cn(
                      'inline-flex h-9 items-center gap-1.5 rounded-xl border px-3 text-xs font-bold transition',
                      activeIndex === idx
                        ? 'border-[#1C4D8D] bg-[#1C4D8D] text-white shadow-[0_4px_10px_rgba(28,77,141,0.22)]'
                        : 'border-[#9EB7D2] bg-white text-[#1E3A5F] hover:bg-[#F4FBFD]',
                    )}
                  >
                    Câu {idx + 1}
                  </button>
                ))}
              </div>
            )}

            {currentQuestion && (
              <article
                className={cn(
                  'space-y-3 rounded-2xl border border-[#9EB7D2] bg-white p-4',
                  ds.panelShadow,
                )}
              >
                <div className="flex flex-wrap items-center gap-2 border-b border-[#E2ECF5] pb-3">
                  <span className="text-base font-bold text-[#0F2854]">
                    Câu {activeIndex + 1}: {currentQuestion.title}
                  </span>
                  <QuestionDifficultyBadge difficulty={currentQuestion.difficulty} />
                  {currentQuestion.questionTypeName && (
                    <span className={ds.mutedChip}>{currentQuestion.questionTypeName}</span>
                  )}
                  {currentClo && <span className={ds.infoChip}>{currentClo.cloCode}</span>}
                  {currentQuestion.bloomLevel && (
                    <span className={ds.infoChip}>{currentQuestion.bloomLevel}</span>
                  )}
                </div>
                <QuestionDetailContent question={toDetailContentQuestion(currentQuestion)} />
              </article>
            )}
          </div>
        )}
      </div>
    </FormDialog>
  )
}
