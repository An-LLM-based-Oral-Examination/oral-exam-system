import { useEffect, useMemo, useRef, useState } from 'react'
import {
  BookOpenCheck,
  Check,
  ChevronDown,
  FileCheck2,
  PenSquare,
  Plus,
  Trash2,
} from 'lucide-react'
import { FormDialog, DialogFooter } from '@/design/overlays'
import { ds } from '@/design/system'
import { cn } from '@/lib/utils'
import { FilterDropMenu } from '@/components/common/FilterDropMenu'
import { SearchField } from '@/components/common/SearchField'
import { LoadingState } from '@/components/common/LoadingState'
import { EmptyState } from '@/components/common/EmptyState'
import { FieldError } from '@/components/common/formField'
import { fieldInvalidClass, fieldLabelClass } from '@/components/common/formFieldClasses'
import { TextareaField } from '@/components/common/TextareaField'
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
import { CLO_BLOOM_LEVELS, type CloBloomLevel, type CourseClo } from '@/types/courseClo.types'
import type {
  ExamPaper,
  InlineExamQuestionInput,
  PaperQuestion,
} from '@/types/examPreparation.types'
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

const selectClass = cn(ds.field, 'mt-1.5 appearance-none pr-9')

interface ManualCriterionDraft {
  id: string
  criterionName: string
  description: string
  maxScore: string
}

function createDefaultManualCriteria(): ManualCriterionDraft[] {
  return [
    {
      id: 'c-1',
      criterionName: 'Độ chính xác và đầy đủ kiến thức',
      description: 'Trả lời đúng trọng tâm và đầy đủ nội dung theo chuẩn đầu ra.',
      maxScore: '6',
    },
    {
      id: 'c-2',
      criterionName: 'Phân tích, ví dụ và trình bày',
      description: 'Lập luận logic, có ví dụ minh họa hoặc liên hệ thực tế.',
      maxScore: '4',
    },
  ]
}

function parseRubricScore(raw: string): number | null {
  const trimmed = raw.trim()
  if (!trimmed || !/^\d+(\.\d{1,2})?$/.test(trimmed)) return null
  const value = Number(trimmed)
  if (!Number.isFinite(value) || value <= 0 || value > 10) return null
  return value
}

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
  const activeClos = useMemo(() => clos.filter((c) => c.isActive), [clos])
  const [mode, setMode] = useState<'bank' | 'manual'>('bank')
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
  const [manualQuestions, setManualQuestions] = useState<InlineExamQuestionInput[]>([])
  const [draftTitle, setDraftTitle] = useState('')
  const [draftContent, setDraftContent] = useState('')
  const [draftDifficulty, setDraftDifficulty] = useState<'easy' | 'medium' | 'hard'>('medium')
  const [draftCloId, setDraftCloId] = useState(() => clos.find((c) => c.isActive)?.id ?? '')
  const [draftQuestionTypeId, setDraftQuestionTypeId] = useState(
    () => questionTypes?.find((qt) => qt.isActive)?.id ?? '',
  )
  const [draftBloom, setDraftBloom] = useState<CloBloomLevel>(
    () => clos.find((c) => c.isActive)?.bloomLevel ?? 'Understand',
  )
  const [draftSampleAnswer, setDraftSampleAnswer] = useState('')
  const [draftCriteria, setDraftCriteria] = useState<ManualCriterionDraft[]>(
    createDefaultManualCriteria,
  )
  const [manualErrors, setManualErrors] = useState<Record<string, string>>({})
  const [retryCount, setRetryCount] = useState(0)
  const [qtRetryCount, setQtRetryCount] = useState(0)
  const [questionTypesState, setQuestionTypesState] = useState<{
    key: string
    items?: CourseQuestionTypeDto[]
    error?: string
  }>()
  const [busy, setBusy] = useState(false)
  const [submitError, setSubmitError] = useState('')
  const pending = useRef(false)
  const nextCriterionId = useRef(3)
  const requestKey = `${courseId}:${retryCount}`
  const qtRequestKey = `${courseId}:${qtRetryCount}`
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
      .catch((failure) => {
        if (!controller.signal.aborted) {
          setQuestionTypesState({ key: qtRequestKey, error: preparationError(failure) })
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
  const questionTypesLoading = !questionTypes && questionTypesState?.key !== qtRequestKey
  const questionTypesError =
    !questionTypes && questionTypesState?.key === qtRequestKey
      ? (questionTypesState.error ?? '')
      : ''
  const effectiveDraftQuestionTypeId = activeQuestionTypes.some(
    (qt) => qt.id === draftQuestionTypeId,
  )
    ? draftQuestionTypeId
    : (activeQuestionTypes[0]?.id ?? '')

  const effectiveDraftCloId = activeClos.some((c) => c.id === draftCloId)
    ? draftCloId
    : (activeClos[0]?.id ?? '')
  const selectedDraftClo = activeClos.find((c) => c.id === effectiveDraftCloId)

  const rubricTotalCents = draftCriteria.reduce((sum, criterion) => {
    const parsed = parseRubricScore(criterion.maxScore)
    return sum + (parsed !== null ? Math.round(parsed * 100) : 0)
  }, 0)
  const rubricTotal = rubricTotalCents / 100
  const rubricDeltaCents = 1000 - rubricTotalCents
  const rubricExactTen =
    draftCriteria.length >= 2 &&
    draftCriteria.every((c) => parseRubricScore(c.maxScore) !== null) &&
    rubricTotalCents === 1000

  function toggleQuestion(id: string) {
    setSelectedIds((current) =>
      current.includes(id) ? current.filter((item) => item !== id) : [...current, id],
    )
  }

  function updateCriterion(id: string, patch: Partial<Omit<ManualCriterionDraft, 'id'>>) {
    setDraftCriteria((current) =>
      current.map((item) => (item.id === id ? { ...item, ...patch } : item)),
    )
    setManualErrors((old) => ({ ...old, rubric: '' }))
  }

  function addManualQuestion() {
    const next: Record<string, string> = {}
    const trimmedTitle = draftTitle.trim()
    const trimmedContent = draftContent.trim()
    const trimmedAnswer = draftSampleAnswer.trim()

    if (!trimmedTitle || trimmedTitle.length > 300) {
      next.title = 'Nhập tiêu đề câu hỏi (tối đa 300 ký tự).'
    }
    if (!trimmedContent) {
      next.content = 'Nhập nội dung câu hỏi mẫu.'
    }
    if (!effectiveDraftCloId) {
      next.cloId = 'Môn học cần có ít nhất một CLO đang hoạt động.'
    }
    if (!effectiveDraftQuestionTypeId) {
      next.questionTypeId = questionTypesLoading
        ? 'Đang tải danh sách loại câu hỏi của môn học.'
        : 'Môn học cần có ít nhất một Loại câu hỏi đang hoạt động.'
    }
    if (trimmedAnswer.length < 50) {
      next.sampleAnswer = 'Đáp án mẫu cần tối thiểu 50 ký tự.'
    }
    if (draftCriteria.length < 2) {
      next.rubric = 'Thang điểm cần tối thiểu 2 tiêu chí.'
    } else if (
      draftCriteria.some(
        (c) => !c.criterionName.trim() || c.criterionName.trim().length > 200,
      )
    ) {
      next.rubric = 'Mỗi tiêu chí chấm điểm cần có tên hợp lệ (tối đa 200 ký tự).'
    } else if (draftCriteria.some((c) => parseRubricScore(c.maxScore) === null)) {
      next.rubric = 'Điểm từng tiêu chí phải lớn hơn 0 và tối đa 2 chữ số thập phân.'
    } else if (rubricTotalCents !== 1000) {
      next.rubric = `Tổng điểm các tiêu chí phải bằng chính xác 10.00 (hiện tại ${rubricTotal.toFixed(2)}).`
    }

    setManualErrors(next)
    if (Object.keys(next).length > 0) return

    const built: InlineExamQuestionInput = {
      title: trimmedTitle,
      content: trimmedContent,
      sampleAnswer: trimmedAnswer,
      keyPoints: [],
      difficulty: draftDifficulty,
      bloomLevel: draftBloom,
      cloId: effectiveDraftCloId,
      questionTypeId: effectiveDraftQuestionTypeId,
      rubric: {
        name: `Rubric - ${trimmedTitle}`.slice(0, 200),
        description: null,
        totalMaxScore: 10,
        criteria: draftCriteria.map((criterion, index) => {
          const score = parseRubricScore(criterion.maxScore) ?? 0
          return {
            criterionName: criterion.criterionName.trim(),
            description: criterion.description.trim(),
            maxScore: score,
            weight: Number((score / 10).toFixed(4)),
            bloomLevel: draftBloom,
            orderIndex: index + 1,
          }
        }),
      },
    }

    setManualQuestions((current) => [...current, built])
    setDraftTitle('')
    setDraftContent('')
    setDraftSampleAnswer('')
    setDraftCriteria(createDefaultManualCriteria())
    setManualErrors({})
    setSubmitError('')
  }

  const totalSelectedCount = selectedIds.length + manualQuestions.length
  const hasUnsavedManualDraft = Boolean(
    draftTitle.trim() || draftContent.trim() || draftSampleAnswer.trim(),
  )

  async function save() {
    if (pending.current) return
    const trimmedCode = setCode.trim().toUpperCase()
    if (!trimmedCode) {
      setSubmitError('Vui lòng nhập mã đề mẫu.')
      return
    }
    if (hasUnsavedManualDraft) {
      setSubmitError(
        'Bạn đang nhập dở một câu mẫu trực tiếp chưa thêm vào danh sách. Vui lòng bấm "Thêm câu mẫu vào danh sách" hoặc xóa nội dung đang nhập trước khi lưu đề mẫu.',
      )
      return
    }
    if (totalSelectedCount === 0) {
      setSubmitError('Vui lòng chọn câu hỏi từ ngân hàng hoặc thêm ít nhất 1 câu mẫu trực tiếp.')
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
          ...(manualQuestions.length > 0 ? { inlineManualQuestions: manualQuestions } : {}),
        })
        toast.success(`Đã cập nhật đề mẫu ${trimmedCode}.`)
      } else {
        await service.createSamplePaper({
          structureId,
          courseId,
          sessionId,
          setCode: trimmedCode,
          questionIds: selectedIds,
          ...(manualQuestions.length > 0 ? { inlineManualQuestions: manualQuestions } : {}),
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
      size="lg"
      spacing="custom"
      busy={busy}
      onClose={() => {
        if (!pending.current) onClose()
      }}
      footer={
        <DialogFooter>
          <span className="mr-auto text-sm font-semibold text-[#1C4D8D]">
            Đã chọn {totalSelectedCount} câu hỏi
            {manualQuestions.length > 0 && (
              <span className="ml-1.5 text-xs font-medium text-[#1E3A5F]">
                ({selectedIds.length} ngân hàng · {manualQuestions.length} soạn trực tiếp)
              </span>
            )}
          </span>
          <button type="button" className={ds.outlineButton} disabled={busy} onClick={onClose}>
            Hủy
          </button>
          <button
            type="button"
            className={ds.primaryButton}
            disabled={
              busy ||
              (loading && !isEditing && manualQuestions.length === 0 && !hasUnsavedManualDraft) ||
              !setCode.trim() ||
              (totalSelectedCount === 0 && !hasUnsavedManualDraft)
            }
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

          <div
            role="tablist"
            aria-label="Nguồn câu hỏi đề mẫu"
            className="mt-3.5 grid grid-cols-2 gap-1 rounded-[16px] border border-[#82aedb]/55 bg-[#F4FBFD] p-1"
          >
            {(
              [
                {
                  id: 'bank' as const,
                  label: `Chọn từ ngân hàng (${loading ? '…' : totalAvailableCount})`,
                  icon: BookOpenCheck,
                },
                {
                  id: 'manual' as const,
                  label: `Soạn câu mẫu trực tiếp (${manualQuestions.length})`,
                  icon: PenSquare,
                },
              ] as const
            ).map((tabItem, tabIndex, tabList) => (
              <button
                key={tabItem.id}
                id={`sample-mode-tab-${tabItem.id}`}
                type="button"
                role="tab"
                tabIndex={mode === tabItem.id ? 0 : -1}
                aria-selected={mode === tabItem.id}
                onClick={() => setMode(tabItem.id)}
                onKeyDown={(event) => {
                  let nextIndex: number | null = null
                  if (event.key === 'ArrowRight') nextIndex = (tabIndex + 1) % tabList.length
                  else if (event.key === 'ArrowLeft')
                    nextIndex = (tabIndex - 1 + tabList.length) % tabList.length
                  else if (event.key === 'Home') nextIndex = 0
                  else if (event.key === 'End') nextIndex = tabList.length - 1
                  if (nextIndex === null) return
                  event.preventDefault()
                  const nextId = tabList[nextIndex].id
                  setMode(nextId)
                  document.getElementById(`sample-mode-tab-${nextId}`)?.focus()
                }}
                className={cn(
                  'flex min-h-10 items-center justify-center gap-2 rounded-[12px] px-3 py-2 text-sm font-bold transition',
                  mode === tabItem.id
                    ? 'bg-[#1C4D8D] text-white shadow-[0_6px_14px_rgba(28,77,141,0.24)]'
                    : 'text-[#1E3A5F] hover:bg-white hover:text-[#0F2854]',
                )}
              >
                <tabItem.icon className="size-4 shrink-0" aria-hidden="true" />
                <span>{tabItem.label}</span>
              </button>
            ))}
          </div>
        </section>

        {mode === 'bank' ? (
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
                description="Ngân hàng câu hỏi thi thật của môn này hiện chưa có câu nào đã duyệt. Bạn có thể chuyển sang mục 'Soạn câu mẫu trực tiếp' để tạo ngay đề mẫu."
                action={
                  <button
                    type="button"
                    className={ds.primaryButton}
                    onClick={() => setMode('manual')}
                  >
                    <PenSquare className="size-4" aria-hidden="true" />
                    Soạn câu mẫu trực tiếp
                  </button>
                }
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
        ) : (
          <div className="space-y-4">
            {manualQuestions.length > 0 && (
              <section
                className={cn(
                  'space-y-2.5 rounded-2xl border border-[#9EB7D2] bg-white p-4',
                  ds.panelShadow,
                )}
              >
                <div className="flex items-center justify-between gap-2">
                  <p className="text-xs font-bold tracking-[0.05em] text-[#0F2854] uppercase">
                    Câu mẫu đã thêm ({manualQuestions.length} câu)
                  </p>
                  <span className={ds.successChip}>Sẵn sàng lưu</span>
                </div>
                <ul className="divide-y divide-[#CBD8E6] rounded-xl border border-[#CBD8E6]">
                  {manualQuestions.map((item, idx) => {
                    const matchedClo = clos.find((c) => c.id === item.cloId)
                    const matchedQt = activeQuestionTypes.find((qt) => qt.id === item.questionTypeId)
                    return (
                      <li
                        key={`${item.title}-${idx}`}
                        className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5"
                      >
                        <div className="min-w-0 flex-1">
                          <p className="text-sm font-bold wrap-anywhere text-[#0F2854]">
                            Câu {idx + 1}: {item.title}
                          </p>
                          <div className="mt-1 flex flex-wrap items-center gap-1.5">
                            <QuestionDifficultyBadge difficulty={item.difficulty} />
                            {matchedQt && (
                              <span className={ds.mutedChip}>{matchedQt.name}</span>
                            )}
                            {matchedClo && (
                              <span className={ds.infoChip}>{matchedClo.cloCode}</span>
                            )}
                            <span className={ds.infoChip}>{item.bloomLevel}</span>
                            <span className={ds.successChip}>
                              {item.rubric.criteria.length} tiêu chí · 10.0đ
                            </span>
                          </div>
                        </div>
                        <button
                          type="button"
                          aria-label={`Xóa câu mẫu ${item.title}`}
                          disabled={busy}
                          onClick={() =>
                            setManualQuestions((current) =>
                              current.filter((_, itemIdx) => itemIdx !== idx),
                            )
                          }
                          className="inline-flex h-8 items-center gap-1 rounded-lg border border-[#f3c2c8] bg-[#fff7f8] px-2.5 text-xs font-bold text-[#9f1239] hover:bg-[#ffe9ed] disabled:opacity-45"
                        >
                          <Trash2 className="size-3.5" aria-hidden="true" />
                          Xóa
                        </button>
                      </li>
                    )
                  })}
                </ul>
              </section>
            )}

            <section
              className={cn(
                'space-y-4 rounded-2xl border border-[#9EB7D2] bg-white p-4',
                ds.panelShadow,
              )}
            >
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E2ECF5] pb-3">
                <h3 className="text-sm font-bold text-[#0F2854]">Soạn câu hỏi mẫu mới</h3>
                <span className="text-xs font-medium text-[#1E3A5F]">
                  Điền đủ nội dung &amp; thang điểm 10.0 rồi thêm vào danh sách
                </span>
              </div>

              {questionTypesError && (
                <ExamLoadError
                  message={questionTypesError}
                  onRetry={() => setQtRetryCount((current) => current + 1)}
                />
              )}

              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <div>
                  <label
                    htmlFor="manual-sample-question-type"
                    className={fieldLabelClass(Boolean(manualErrors.questionTypeId))}
                  >
                    Loại câu hỏi
                  </label>
                  <div className="relative">
                    <select
                      id="manual-sample-question-type"
                      disabled={busy || questionTypesLoading || activeQuestionTypes.length === 0}
                      value={effectiveDraftQuestionTypeId}
                      onChange={(e) => {
                        setDraftQuestionTypeId(e.target.value)
                        setManualErrors((old) => ({ ...old, questionTypeId: '' }))
                      }}
                      className={cn(
                        selectClass,
                        manualErrors.questionTypeId && fieldInvalidClass,
                      )}
                    >
                      {questionTypesLoading ? (
                        <option value="">Đang tải loại câu hỏi…</option>
                      ) : activeQuestionTypes.length === 0 ? (
                        <option value="">Chưa có loại câu hỏi hoạt động</option>
                      ) : (
                        activeQuestionTypes.map((qt) => (
                          <option key={qt.id} value={qt.id}>
                            {qt.code ? `${qt.name} (${qt.code})` : qt.name}
                          </option>
                        ))
                      )}
                    </select>
                    <ChevronDown
                      className="pointer-events-none absolute top-1/2 right-3 size-4 -translate-y-1/2 text-[#1C4D8D]"
                      aria-hidden="true"
                    />
                  </div>
                  <FieldError message={manualErrors.questionTypeId} />
                </div>

                <div>
                  <label htmlFor="manual-sample-difficulty" className={fieldLabelClass()}>
                    Độ khó
                  </label>
                  <div className="relative">
                    <select
                      id="manual-sample-difficulty"
                      disabled={busy}
                      value={draftDifficulty}
                      onChange={(e) =>
                        setDraftDifficulty(e.target.value as 'easy' | 'medium' | 'hard')
                      }
                      className={selectClass}
                    >
                      <option value="easy">{DIFFICULTY_LABELS.easy}</option>
                      <option value="medium">{DIFFICULTY_LABELS.medium}</option>
                      <option value="hard">{DIFFICULTY_LABELS.hard}</option>
                    </select>
                    <ChevronDown
                      className="pointer-events-none absolute top-1/2 right-3 size-4 -translate-y-1/2 text-[#1C4D8D]"
                      aria-hidden="true"
                    />
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="manual-sample-clo"
                    className={fieldLabelClass(Boolean(manualErrors.cloId))}
                  >
                    Chuẩn đầu ra (CLO)
                  </label>
                  <div className="relative">
                    <select
                      id="manual-sample-clo"
                      disabled={busy || activeClos.length === 0}
                      value={effectiveDraftCloId}
                      onChange={(e) => {
                        const nextId = e.target.value
                        setDraftCloId(nextId)
                        const matched = activeClos.find((c) => c.id === nextId)
                        if (matched) setDraftBloom(matched.bloomLevel)
                        setManualErrors((old) => ({ ...old, cloId: '' }))
                      }}
                      className={cn(selectClass, manualErrors.cloId && fieldInvalidClass)}
                    >
                      {activeClos.length === 0 ? (
                        <option value="">Chưa có CLO hoạt động</option>
                      ) : (
                        activeClos.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.cloCode}
                          </option>
                        ))
                      )}
                    </select>
                    <ChevronDown
                      className="pointer-events-none absolute top-1/2 right-3 size-4 -translate-y-1/2 text-[#1C4D8D]"
                      aria-hidden="true"
                    />
                  </div>
                  <FieldError message={manualErrors.cloId} />
                </div>

                <div>
                  <label htmlFor="manual-sample-bloom" className={fieldLabelClass()}>
                    Mức độ Bloom
                  </label>
                  <div className="relative">
                    <select
                      id="manual-sample-bloom"
                      disabled={busy}
                      value={draftBloom}
                      onChange={(e) => setDraftBloom(e.target.value as CloBloomLevel)}
                      className={selectClass}
                    >
                      {CLO_BLOOM_LEVELS.map((level) => (
                        <option key={level} value={level}>
                          {level}
                        </option>
                      ))}
                    </select>
                    <ChevronDown
                      className="pointer-events-none absolute top-1/2 right-3 size-4 -translate-y-1/2 text-[#1C4D8D]"
                      aria-hidden="true"
                    />
                  </div>
                </div>
              </div>

              {selectedDraftClo && (
                <p className="rounded-xl border border-[#CBD8E6] bg-[#F4FBFD] px-3 py-2 text-xs leading-relaxed text-[#1E3A5F]">
                  <strong className="text-[#0F2854]">{selectedDraftClo.cloCode}:</strong>{' '}
                  {selectedDraftClo.description}
                </p>
              )}

              <div>
                <label
                  htmlFor="manual-sample-title"
                  className={fieldLabelClass(Boolean(manualErrors.title))}
                >
                  Tiêu đề câu hỏi
                </label>
                <input
                  id="manual-sample-title"
                  type="text"
                  maxLength={300}
                  disabled={busy}
                  value={draftTitle}
                  onChange={(e) => {
                    setDraftTitle(e.target.value)
                    setManualErrors((old) => ({ ...old, title: '' }))
                  }}
                  placeholder="VD: Phân tích cơ chế Dependency Injection trong .NET"
                  className={cn(ds.field, 'mt-1.5', manualErrors.title && fieldInvalidClass)}
                />
                <FieldError message={manualErrors.title} />
              </div>

              <TextareaField
                id="manual-sample-content"
                label="Nội dung câu hỏi"
                rows={3}
                disabled={busy}
                value={draftContent}
                onChange={(e) => {
                  setDraftContent(e.target.value)
                  setManualErrors((old) => ({ ...old, content: '' }))
                }}
                placeholder="Nhập đề bài chi tiết cho câu hỏi mẫu"
                error={manualErrors.content}
              />

              <div className="space-y-1">
                <div className="flex items-center justify-end">
                  <span
                    className={cn(
                      'text-xs font-bold tabular-nums',
                      draftSampleAnswer.trim().length >= 50
                        ? 'text-[#14765e]'
                        : 'text-[#1E3A5F]',
                    )}
                  >
                    {draftSampleAnswer.trim().length}/50 ký tự
                  </span>
                </div>
                <TextareaField
                  id="manual-sample-answer"
                  label="Đáp án mẫu (tối thiểu 50 ký tự)"
                  rows={3}
                  disabled={busy}
                  value={draftSampleAnswer}
                  onChange={(e) => {
                    setDraftSampleAnswer(e.target.value)
                    setManualErrors((old) => ({ ...old, sampleAnswer: '' }))
                  }}
                  placeholder="Nhập câu trả lời chuẩn đầy đủ ý chính (tối thiểu 50 ký tự)"
                  error={manualErrors.sampleAnswer}
                />
              </div>

              <div className="space-y-3 rounded-xl border border-[#CBD8E6] bg-[#F8FBFD] p-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="text-xs font-bold text-[#0F2854]">
                      Thang điểm chấm (tối thiểu 2 tiêu chí, tổng = 10.0)
                    </p>
                    {!rubricExactTen && (
                      <p className="mt-0.5 text-xs font-medium text-[#9f1239]">
                        {rubricDeltaCents > 0
                          ? `Còn thiếu ${(rubricDeltaCents / 100).toFixed(2)} điểm để đạt 10.00`
                          : rubricDeltaCents < 0
                            ? `Đang vượt ${(-rubricDeltaCents / 100).toFixed(2)} điểm so với 10.00`
                            : 'Kiểm tra lại điểm hợp lệ cho từng tiêu chí (> 0)'}
                      </p>
                    )}
                  </div>
                  <span className={rubricExactTen ? ds.successChip : ds.dangerChip}>
                    Tổng điểm: {rubricTotal.toFixed(2)} / 10.00
                  </span>
                </div>

                <div className="space-y-2">
                  {draftCriteria.map((criterion, index) => (
                    <div
                      key={criterion.id}
                      className="grid gap-2 rounded-xl border border-[#CBD8E6] bg-white p-3 sm:grid-cols-[minmax(0,1fr)_88px_auto]"
                    >
                      <div className="space-y-1.5">
                        <input
                          type="text"
                          aria-label={`Tên tiêu chí ${index + 1}`}
                          disabled={busy}
                          maxLength={200}
                          value={criterion.criterionName}
                          onChange={(e) =>
                            updateCriterion(criterion.id, { criterionName: e.target.value })
                          }
                          placeholder={`Tên tiêu chí ${index + 1}`}
                          className={cn(ds.field, 'min-h-9 py-1 text-xs')}
                        />
                        <input
                          type="text"
                          aria-label={`Mô tả tiêu chí ${index + 1}`}
                          disabled={busy}
                          value={criterion.description}
                          onChange={(e) =>
                            updateCriterion(criterion.id, { description: e.target.value })
                          }
                          placeholder="Mô tả tiêu chí đánh giá (tùy chọn)"
                          className={cn(ds.field, 'min-h-9 py-1 text-xs font-normal')}
                        />
                      </div>
                      <div>
                        <label className="block">
                          <span className="mb-1 block text-[11px] font-bold text-[#1E3A5F]">
                            Điểm
                          </span>
                          <input
                            type="number"
                            aria-label={`Điểm tiêu chí ${index + 1}`}
                            min={0.25}
                            max={10}
                            step={0.25}
                            disabled={busy}
                            value={criterion.maxScore}
                            onChange={(e) =>
                              updateCriterion(criterion.id, { maxScore: e.target.value })
                            }
                            className={cn(ds.field, 'min-h-9 py-1 text-center text-xs tabular-nums')}
                          />
                        </label>
                      </div>
                      <div className="flex items-end justify-end">
                        {draftCriteria.length > 2 && (
                          <button
                            type="button"
                            aria-label={`Xóa tiêu chí ${index + 1}`}
                            disabled={busy}
                            onClick={() =>
                              setDraftCriteria((current) =>
                                current.filter((item) => item.id !== criterion.id),
                              )
                            }
                            className="inline-flex size-9 items-center justify-center rounded-lg border border-[#f3c2c8] bg-[#fff7f8] text-[#9f1239] hover:bg-[#ffe9ed]"
                          >
                            <Trash2 className="size-3.5" aria-hidden="true" />
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>

                <div className="flex items-center justify-between gap-2">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      const nextId = `c-${nextCriterionId.current++}`
                      const suggestedScore =
                        rubricDeltaCents > 0 ? String(Number((rubricDeltaCents / 100).toFixed(2))) : '1'
                      setDraftCriteria((current) => [
                        ...current,
                        { id: nextId, criterionName: '', description: '', maxScore: suggestedScore },
                      ])
                    }}
                    className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-[#4988C4] bg-white px-3 text-xs font-bold text-[#1C4D8D] hover:bg-[#E7F3FB] disabled:opacity-45"
                  >
                    <Plus className="size-3.5" aria-hidden="true" />
                    Thêm tiêu chí
                  </button>
                </div>
                <FieldError message={manualErrors.rubric} />
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#CBD8E6] pt-3">
                <p className="text-xs font-medium text-[#1E3A5F]">
                  Có thể thêm nhiều câu liên tiếp trước khi bấm &ldquo;Lưu đề mẫu&rdquo;.
                </p>
                <button
                  type="button"
                  disabled={busy}
                  onClick={addManualQuestion}
                  className={ds.primaryButton}
                >
                  <Plus className="size-4" aria-hidden="true" />
                  Thêm câu mẫu vào danh sách
                </button>
              </div>
            </section>
          </div>
        )}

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
