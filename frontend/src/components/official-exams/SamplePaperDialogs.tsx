import { useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertTriangle,
  BookOpenCheck,
  Check,
  CheckCircle2,
  Clock3,
  FileCheck2,
  Headphones,
  Layers,
  ListChecks,
  PenSquare,
  Sparkles,
  Trash2,
  X,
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
import { officialBlueprintService } from '@/services/officialBlueprint.service'
import { questionService } from '@/services/question.service'
import { examPreparationService as service } from '@/services/examPreparation.service'
import {
  DIFFICULTY_LABELS,
  formatSectionHeading,
  PAPER_LABELS,
  preparationDate,
  preparationError,
} from '@/lib/examPreparation'
import { isUnconfiguredLegacyClozeSlot, slotRequiresAudio } from '@/lib/examPaperAuthoring'
import {
  getArchetypeMeta,
  isEnglishCourseCode,
  normalizeQuestionArchetype,
} from '@/lib/mf04V4Archetypes'
import type { CourseClo } from '@/types/courseClo.types'
import type {
  ExamPaper,
  ExamPaperSlotAssignmentInput,
  PaperQuestion,
} from '@/types/examPreparation.types'
import type {
  CourseQuestionTypeDto,
  OfficialBlueprintDto,
  OfficialBlueprintSlotDto,
  QuestionArchetype,
} from '@/types/mf04V3.types'
import type { QuestionSummary } from '@/types/rubric.types'
import { ExamLoadError } from './ExamPreparationShared'
import { QuestionDifficultyBadge } from './QuestionDifficultyBadge'

const difficultyFilterOptions = [
  { value: '', label: 'Tất cả độ khó' },
  { value: 'easy', label: DIFFICULTY_LABELS.easy },
  { value: 'medium', label: DIFFICULTY_LABELS.medium },
  { value: 'hard', label: DIFFICULTY_LABELS.hard },
]

function normalizeToken(value?: string | null) {
  return (value ?? '').trim().toLowerCase()
}

function toDetailContentQuestion(q: PaperQuestion) {
  return {
    id: q.questionId,
    audioObjectKey: q.audioObjectKey ?? null,
    items: q.items ?? null,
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
  sourceQuestionId?: string | null
  title: string
  difficulty: string
  cloId?: string | null
  bloomLevel?: string | null
  questionTypeId?: string | null
  questionTypeName?: string | null
  archetypeCode?: QuestionArchetype
  itemCount: number
  hasAudio: boolean
  isExistingInSample?: boolean
  existingSlotId?: string | null
}

function checkBlueprintSlotConstraints(
  q: SelectableSampleQuestion,
  slot: OfficialBlueprintSlotDto,
  isEnglishCourse = false,
): string[] {
  const reasons: string[] = []
  if (slot.questionTypeId && q.questionTypeId && q.questionTypeId !== slot.questionTypeId) {
    reasons.push(`Khác loại câu hỏi (cần: ${slot.questionTypeName})`)
  } else if (slot.questionTypeId && !q.questionTypeId) {
    reasons.push(`Thiếu loại câu hỏi (cần: ${slot.questionTypeName})`)
  }
  if (!isEnglishCourse && slot.difficulty && normalizeToken(q.difficulty) !== normalizeToken(slot.difficulty)) {
    reasons.push(`Cần độ khó ${DIFFICULTY_LABELS[slot.difficulty] ?? slot.difficulty}`)
  }
  if (slot.cloId && q.cloId !== slot.cloId) {
    reasons.push(`Cần ${slot.cloCode ?? 'đúng CLO'}`)
  }
  if (!isEnglishCourse && slot.bloomLevel && normalizeToken(q.bloomLevel) !== normalizeToken(slot.bloomLevel)) {
    reasons.push(`Cần mức Bloom ${slot.bloomLevel}`)
  }
  const minSub = slot.minSubItems ?? 0
  const maxSub = slot.maxSubItems ?? 0
  if (isUnconfiguredLegacyClozeSlot(slot)) {
    if (q.itemCount <= 0) {
      reasons.push('Cần câu hỏi Cloze có ít nhất 1 từ khuyết')
    } else if (q.itemCount > 20) {
      reasons.push(`Vị trí Cloze chỉ hỗ trợ tối đa 20 từ khuyết (hiện có ${q.itemCount})`)
    }
  } else if (maxSub > 0 && (q.itemCount < minSub || q.itemCount > maxSub)) {
    reasons.push(
      minSub === maxSub
        ? `Cần đúng ${minSub} câu con (hiện có ${q.itemCount})`
        : `Cần ${minSub}–${maxSub} câu con (hiện có ${q.itemCount})`,
    )
  } else if (maxSub === 0 && q.itemCount > 0) {
    reasons.push('Vị trí không dùng câu hỏi con')
  }
  if (slotRequiresAudio(slot) && !q.hasAudio) {
    reasons.push('Cần câu hỏi có tệp âm thanh R2')
  }
  return reasons
}

function matchesBlueprintSlot(
  q: SelectableSampleQuestion,
  slot: OfficialBlueprintSlotDto,
  isEnglishCourse = false,
): { ok: boolean; reasons: string[]; isLegacyMismatch: boolean } {
  const reasons = checkBlueprintSlotConstraints(q, slot, isEnglishCourse)
  // Câu đang gắn sẵn tại đúng Slot này trong đề mẫu hiện tại vẫn hiển thị để xem/đổi, nhưng giữ lại danh sách lý do lệch để cảnh báo sớm.
  if (q.isExistingInSample && q.existingSlotId && q.existingSlotId === slot.id) {
    return { ok: true, reasons, isLegacyMismatch: reasons.length > 0 }
  }
  return { ok: reasons.length === 0, reasons, isLegacyMismatch: false }
}

type OrderedBlueprintSlotEntry = {
  section: OfficialBlueprintDto['sections'][number]
  slot: OfficialBlueprintSlotDto
}

function collectOrderedBlueprintSlots(
  blueprint: OfficialBlueprintDto | null | undefined,
): OrderedBlueprintSlotEntry[] {
  if (!blueprint || !blueprint.sections || blueprint.sections.length === 0) {
    return []
  }
  const list: OrderedBlueprintSlotEntry[] = []
  for (const section of [...blueprint.sections].sort((a, b) => a.orderIndex - b.orderIndex)) {
    for (const slot of [...section.slots].sort(
      (a, b) => a.slotOrderInSection - b.slotOrderInSection,
    )) {
      list.push({ section, slot })
    }
  }
  return list
}

function buildInitialSlotSelection(
  orderedSlots: readonly OrderedBlueprintSlotEntry[],
  initialPaper?: ExamPaper,
): Record<string, string> {
  const nextMap: Record<string, string> = {}
  if (initialPaper && initialPaper.questions.length > 0) {
    const sortedExisting = [...initialPaper.questions].sort((a, b) => a.orderIndex - b.orderIndex)
    for (const { slot } of orderedSlots) {
      const directMatch = sortedExisting.find((q) => q.structureSlotId === slot.id)
      if (directMatch) {
        nextMap[slot.id] = directMatch.questionId
      }
    }
    if (Object.keys(nextMap).length === 0) {
      sortedExisting.forEach((q, idx) => {
        const fallbackEntry = orderedSlots[idx]
        if (fallbackEntry) {
          nextMap[fallbackEntry.slot.id] = q.questionId
        }
      })
    }
  }
  return nextMap
}

export function SamplePaperCreateDialog({
  courseId,
  courseCode,
  structureId,
  sessionId,
  blueprint: initialBlueprint,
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
  sessionId?: string | null
  blueprint?: OfficialBlueprintDto | null
  clos: CourseClo[]
  questionTypes?: CourseQuestionTypeDto[]
  excludedQuestionIds?: readonly string[]
  initialPaper?: ExamPaper
  onClose: () => void
  onSaved: () => void
}) {
  const isEnglishCourse = isEnglishCourseCode(
    courseCode,
    initialBlueprint?.academicProgramCode,
  )
  const isEditing = Boolean(initialPaper)
  const initialQuestionIds = useMemo(
    () =>
      new Set(
        (initialPaper?.questions ?? []).flatMap((q) =>
          [q.questionId, q.sourceQuestionId].filter((id): id is string => Boolean(id)),
        ),
      ),
    [initialPaper],
  )
  const excludedSet = useMemo(
    () => new Set(excludedQuestionIds.filter((id) => !initialQuestionIds.has(id))),
    [excludedQuestionIds, initialQuestionIds],
  )

  const [editedCode, setSetCode] = useState<string | null>(initialPaper?.setCode ?? null)
  const [difficulty, setDifficulty] = useState('')
  const [cloId, setCloId] = useState('')
  const [questionTypeFilter, setQuestionTypeFilter] = useState('')
  const [searchText, setSearchText] = useState('')
  const [questionsState, setQuestionsState] = useState<{
    key: string
    items?: QuestionSummary[]
    error?: string
  }>()
  const [blueprintState, setBlueprintState] = useState<{
    key: string
    blueprint?: OfficialBlueprintDto | null
    error?: string
  }>()
  const [selectedIds, setSelectedIds] = useState<string[]>(() =>
    initialPaper
      ? [...initialPaper.questions]
          .sort((a, b) => a.orderIndex - b.orderIndex)
          .map((q) => q.questionId)
      : [],
  )
  const initialOrderedSlots = useMemo(
    () =>
      initialBlueprint && initialBlueprint.id === structureId
        ? collectOrderedBlueprintSlots(initialBlueprint)
        : [],
    [initialBlueprint, structureId],
  )
  const [slotSelectionMap, setSlotSelectionMap] = useState<Record<string, string>>(() =>
    initialOrderedSlots.length > 0
      ? buildInitialSlotSelection(initialOrderedSlots, initialPaper)
      : {},
  )
  const [activeSlotId, setActiveSlotId] = useState<string>(() => {
    if (initialOrderedSlots.length === 0) return ''
    const initialMap = buildInitialSlotSelection(initialOrderedSlots, initialPaper)
    const firstEmpty = initialOrderedSlots.find(({ slot }) => !initialMap[slot.id])?.slot.id
    return firstEmpty ?? initialOrderedSlots[0]?.slot.id ?? ''
  })
  const [retryCount, setRetryCount] = useState(0)
  const [questionTypesState, setQuestionTypesState] = useState<{
    key: string
    items?: CourseQuestionTypeDto[]
  }>()
  const [busy, setBusy] = useState(false)
  const [submitError, setSubmitError] = useState('')
  const pending = useRef(false)
  const initializedSlotsKeyRef = useRef(
    initialOrderedSlots.length > 0 && initialBlueprint
      ? `${initialBlueprint.id}:${initialPaper?.id ?? 'new'}`
      : '',
  )

  const requestKey = `${courseId}:${retryCount}`
  const bpRequestKey = `${courseId}:${structureId}:${retryCount}`
  const qtRequestKey = courseId
  const questionsLoading = questionsState?.key !== requestKey
  const blueprintError =
    !(initialBlueprint && initialBlueprint.id === structureId) &&
    blueprintState?.key === bpRequestKey
      ? (blueprintState.error ?? '')
      : ''
  const loadError =
    (questionsState?.key === requestKey ? (questionsState.error ?? '') : '') || blueprintError

  useEffect(() => {
    if (initialBlueprint && initialBlueprint.id === structureId) return
    if (!courseId || !structureId) return
    const controller = new AbortController()
    void Promise.resolve(
      officialBlueprintService.getVersion?.(courseId, structureId, controller.signal),
    )
      .then((detail) => {
        if (!controller.signal.aborted) {
          setBlueprintState({ key: bpRequestKey, blueprint: detail ?? null })
        }
      })
      .catch((failure) => {
        if (!controller.signal.aborted) {
          setBlueprintState({
            key: bpRequestKey,
            blueprint: null,
            error: preparationError(failure),
          })
        }
      })
    return () => {
      controller.abort()
    }
  }, [courseId, structureId, bpRequestKey, initialBlueprint])

  const resolvedBlueprint =
    initialBlueprint && initialBlueprint.id === structureId
      ? initialBlueprint
      : blueprintState?.key === bpRequestKey
        ? (blueprintState.blueprint ?? null)
        : null
  const setCode = editedCode ?? `MAU-${courseCode}${resolvedBlueprint?.version ? `-V${resolvedBlueprint.version}` : ''}`
  const blueprintLoading =
    !(initialBlueprint && initialBlueprint.id === structureId) &&
    blueprintState?.key !== bpRequestKey

  const orderedBlueprintSlots = useMemo(
    () => collectOrderedBlueprintSlots(resolvedBlueprint),
    [resolvedBlueprint],
  )

  const isSlottedMode = orderedBlueprintSlots.length > 0

  useEffect(() => {
    if (!isSlottedMode) return
    const initKey = `${resolvedBlueprint?.id ?? ''}:${initialPaper?.id ?? 'new'}`
    if (initializedSlotsKeyRef.current === initKey) return
    initializedSlotsKeyRef.current = initKey

    const nextMap = buildInitialSlotSelection(orderedBlueprintSlots, initialPaper)
    setSlotSelectionMap(nextMap)
    const firstEmpty = orderedBlueprintSlots.find(({ slot }) => !nextMap[slot.id])?.slot.id
    setActiveSlotId(firstEmpty ?? orderedBlueprintSlots[0]?.slot.id ?? '')
  }, [isSlottedMode, resolvedBlueprint?.id, initialPaper, orderedBlueprintSlots])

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
          .map((q, idx) => ({
            id: q.questionId,
            sourceQuestionId: q.sourceQuestionId ?? q.questionId,
            title: q.title,
            difficulty: q.difficulty,
            cloId: q.cloId ?? null,
            bloomLevel: q.bloomLevel ?? null,
            questionTypeId: q.questionTypeId ?? null,
            questionTypeName: q.questionTypeName ?? null,
            archetypeCode: q.archetypeCode,
            itemCount: q.itemCount ?? q.items?.length ?? 0,
            hasAudio: Boolean(q.hasAudio || q.audioObjectKey),
            isExistingInSample: true,
            existingSlotId: q.structureSlotId ?? orderedBlueprintSlots[idx]?.slot.id ?? null,
          }))
      : []
    const seenIds = new Set(existingRows.map((item) => item.id))
    const seenSourceIds = new Set(
      existingRows.map((item) => item.sourceQuestionId).filter((id): id is string => Boolean(id)),
    )
    const filteredBank: SelectableSampleQuestion[] = questions
      .filter((q) => {
        if (seenIds.has(q.id) || seenSourceIds.has(q.id)) return false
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
        sourceQuestionId: q.id,
        title: q.title,
        difficulty: q.difficulty,
        cloId: q.cloId ?? null,
        bloomLevel: q.bloomLevel ?? null,
        questionTypeId: q.questionTypeId ?? null,
        questionTypeName: q.questionTypeName ?? null,
        archetypeCode: q.archetypeCode,
        itemCount: q.itemCount ?? q.items?.length ?? 0,
        hasAudio: Boolean(q.hasAudio || q.audioObjectKey),
      }))
    return [...existingRows, ...filteredBank]
  }, [questionsState?.items, excludedSet, initialPaper, orderedBlueprintSlots])

  const questionById = useMemo(
    () => new Map(bankEligibleQuestions.map((q) => [q.id, q])),
    [bankEligibleQuestions],
  )

  const totalAvailableCount = bankEligibleQuestions.length

  const activeSlotEntry = useMemo(
    () =>
      orderedBlueprintSlots.find(({ slot }) => slot.id === activeSlotId) ??
      orderedBlueprintSlots[0] ??
      null,
    [orderedBlueprintSlots, activeSlotId],
  )

  const usedQuestionIdsByOtherSlots = useMemo(() => {
    const used = new Set<string>()
    for (const [slotId, qId] of Object.entries(slotSelectionMap)) {
      if (slotId !== activeSlotEntry?.slot.id && qId) {
        used.add(qId)
      }
    }
    return used
  }, [slotSelectionMap, activeSlotEntry?.slot.id])

  const activeSlotCandidates = useMemo(() => {
    if (!activeSlotEntry) return []
    const query = searchText.trim().toLocaleLowerCase('vi-VN')
    return bankEligibleQuestions.filter((q) => {
      if (usedQuestionIdsByOtherSlots.has(q.id)) return false
      if (!matchesBlueprintSlot(q, activeSlotEntry.slot, isEnglishCourse).ok) return false
      if (!query) return true
      const matchedClo = clos.find((item) => item.id === q.cloId)?.cloCode ?? ''
      return `${q.title} ${q.bloomLevel ?? ''} ${matchedClo} ${q.questionTypeName ?? ''}`
        .toLocaleLowerCase('vi-VN')
        .includes(query)
    })
  }, [activeSlotEntry, bankEligibleQuestions, usedQuestionIdsByOtherSlots, searchText, clos, isEnglishCourse])

  const filteredFlatQuestions = useMemo(() => {
    const query = searchText.trim().toLocaleLowerCase('vi-VN')
    return bankEligibleQuestions.filter((q) => {
      if (difficulty && normalizeToken(q.difficulty) !== difficulty) return false
      if (cloId && q.cloId !== cloId) return false
      if (questionTypeFilter && q.questionTypeId !== questionTypeFilter) return false
      if (!query) return true
      const matchedClo = clos.find((item) => item.id === q.cloId)?.cloCode ?? ''
      return `${q.title} ${q.bloomLevel ?? ''} ${matchedClo} ${q.questionTypeName ?? ''}`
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

  function toggleFlatQuestion(id: string) {
    setSelectedIds((current) =>
      current.includes(id) ? current.filter((item) => item !== id) : [...current, id],
    )
  }

  function selectQuestionForSlot(slotId: string, questionId: string) {
    setSubmitError('')
    const next = { ...slotSelectionMap, [slotId]: questionId }
    setSlotSelectionMap(next)
    // Tự động chuyển sang vị trí trống tiếp theo để TBM chọn đề mẫu cực nhanh
    const currentIdx = orderedBlueprintSlots.findIndex(({ slot }) => slot.id === slotId)
    const nextEmpty = [
      ...orderedBlueprintSlots.slice(currentIdx + 1),
      ...orderedBlueprintSlots.slice(0, currentIdx),
    ].find(({ slot }) => !next[slot.id])
    if (nextEmpty) {
      setActiveSlotId(nextEmpty.slot.id)
    }
  }

  function clearSlotSelection(slotId: string) {
    setSubmitError('')
    setSlotSelectionMap((current) => {
      const next = { ...current }
      delete next[slotId]
      return next
    })
  }

  function handleAutoFillSlots() {
    if (!isSlottedMode) return
    setSubmitError('')
    const nextMap: Record<string, string> = { ...slotSelectionMap }
    const usedIds = new Set(Object.values(nextMap).filter(Boolean))
    let filledCount = 0
    for (const { slot } of orderedBlueprintSlots) {
      if (nextMap[slot.id]) continue
      const candidate = bankEligibleQuestions.find((q) => {
        if (usedIds.has(q.id)) return false
        const match = matchesBlueprintSlot(q, slot, isEnglishCourse)
        return match.ok && !match.isLegacyMismatch
      })
      if (candidate) {
        nextMap[slot.id] = candidate.id
        usedIds.add(candidate.id)
        filledCount += 1
      }
    }
    setSlotSelectionMap(nextMap)
    if (filledCount > 0) {
      toast.success(`Đã tự động chọn nhanh ${filledCount} vị trí phù hợp với Khung đề.`)
    } else {
      toast.info('Không còn vị trí trống nào có câu hỏi khớp trong Ngân hàng.')
    }
  }

  const assignedSlotCount = useMemo(
    () => orderedBlueprintSlots.filter(({ slot }) => Boolean(slotSelectionMap[slot.id])).length,
    [orderedBlueprintSlots, slotSelectionMap],
  )
  const totalSelectedCount = isSlottedMode ? assignedSlotCount : selectedIds.length
  const requiredSlotCount = orderedBlueprintSlots.length
  const canSave = isSlottedMode
    ? assignedSlotCount === requiredSlotCount && requiredSlotCount > 0
    : totalSelectedCount > 0

  async function save() {
    if (pending.current) return
    const trimmedCode = setCode.trim().toUpperCase()
    if (!trimmedCode) {
      setSubmitError('Vui lòng nhập mã đề mẫu.')
      return
    }

    let payloadQuestionIds: string[]
    let payloadSlotAssignments: ExamPaperSlotAssignmentInput[] | undefined

    if (isSlottedMode) {
      const missingSlots = orderedBlueprintSlots.filter(({ slot }) => !slotSelectionMap[slot.id])
      if (missingSlots.length > 0) {
        const firstMissing = missingSlots[0].slot
        setActiveSlotId(firstMissing.id)
        setSubmitError(
          `Vui lòng chọn đủ câu hỏi cho tất cả ${requiredSlotCount} vị trí theo Khung đề (còn thiếu Câu ${firstMissing.globalOrderIndex}).`,
        )
        return
      }
      payloadSlotAssignments = orderedBlueprintSlots.map(({ slot }) => ({
        structureSlotId: slot.id,
        questionId: slotSelectionMap[slot.id],
      }))
      payloadQuestionIds = payloadSlotAssignments.map((entry) => entry.questionId)
    } else {
      if (selectedIds.length === 0) {
        setSubmitError('Vui lòng chọn ít nhất 1 câu hỏi đã duyệt từ ngân hàng để tạo đề mẫu.')
        return
      }
      payloadQuestionIds = selectedIds
    }

    pending.current = true
    setBusy(true)
    setSubmitError('')
    try {
      if (initialPaper) {
        await service.updateSamplePaper(initialPaper.id, {
          setCode: trimmedCode,
          questionIds: payloadQuestionIds,
          ...(payloadSlotAssignments ? { slotAssignments: payloadSlotAssignments } : {}),
        })
        toast.success(`Đã cập nhật đề mẫu ${trimmedCode}.`)
      } else {
        await service.createSamplePaper({
          structureId,
          courseId,
          ...(sessionId ? { sessionId } : {}),
          setCode: trimmedCode,
          questionIds: payloadQuestionIds,
          ...(payloadSlotAssignments ? { slotAssignments: payloadSlotAssignments } : {}),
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

  const loading = questionsLoading || blueprintLoading

  return (
    <FormDialog
      title={isEditing ? 'Chỉnh sửa đề mẫu tham khảo' : 'Tạo đề mẫu tham khảo'}
      eyebrow={
        resolvedBlueprint
          ? `${courseCode} · Khung đề v${resolvedBlueprint.version}`
          : courseCode
      }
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
          <span className="mr-auto text-sm font-semibold text-[#1C4D8D] tabular-nums">
            {isSlottedMode
              ? `Đã gán ${assignedSlotCount}/${requiredSlotCount} vị trí theo Khung đề`
              : `Đã chọn ${totalSelectedCount} câu hỏi`}
          </span>
          <button type="button" className={ds.outlineButton} disabled={busy} onClick={onClose}>
            Hủy
          </button>
          <button
            type="button"
            className={ds.primaryButton}
            disabled={busy || (loading && !isEditing) || !setCode.trim() || !canSave}
            onClick={() => void save()}
          >
            <Check className="size-4" aria-hidden="true" />
            {busy ? 'Đang lưu…' : isEditing ? 'Lưu thay đổi' : 'Lưu đề mẫu'}
          </button>
        </DialogFooter>
      }
    >
      <div className="space-y-4">
        <section className={cn('rounded-2xl border border-[#9EB7D2] bg-white p-4', ds.panelShadow)}>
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
                placeholder="VD: MAU-PRN231-V1"
                value={setCode}
                disabled={busy}
                onChange={(e) => {
                  setSetCode(e.target.value)
                  if (submitError) setSubmitError('')
                }}
              />
            </div>
            <div className="rounded-xl border border-[#CBD8E6] bg-[#F4FBFD] px-3.5 py-2.5 text-xs leading-relaxed text-[#1E3A5F]">
              {resolvedBlueprint ? (
                <div className="mb-1 flex flex-wrap items-center gap-1.5">
                  <span className={ds.infoChip}>
                    <Layers className="size-3" aria-hidden="true" />
                    Khung đề v{resolvedBlueprint.version}: {resolvedBlueprint.name}
                  </span>
                  <span className={ds.mutedChip}>
                    {resolvedBlueprint.sections.length} Phần · {resolvedBlueprint.totalQuestions}{' '}
                    câu · {resolvedBlueprint.durationMinutes} phút
                  </span>
                </div>
              ) : null}
              <p>
                Đề mẫu bám sát từng Phần và Vị trí (Slot) của Khung đề thi thật để giảng viên tham
                khảo chuẩn ra đề. Câu hỏi thuộc đề mẫu tự động ẩn khỏi đề thi thật.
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
          className={cn('space-y-3 rounded-2xl border border-[#9EB7D2] bg-white p-4', ds.panelShadow)}
        >
          {loading && !isEditing ? (
            <LoadingState label="Đang tải Khung đề và câu hỏi đã duyệt trong ngân hàng…" />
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
          ) : isSlottedMode && resolvedBlueprint ? (
            <div className="space-y-3">
              {loadError && (
                <ExamLoadError
                  message={loadError}
                  onRetry={() => setRetryCount((current) => current + 1)}
                />
              )}
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#CBD8E6] bg-[#F8FBFD] px-3.5 py-2">
                <p className="text-xs font-semibold text-[#1E3A5F]">
                  Chọn từng Vị trí (Slot) bên trái rồi chọn đúng 1 câu hỏi khớp tiêu chí bên phải.
                </p>
                <button
                  type="button"
                  disabled={busy || assignedSlotCount >= requiredSlotCount}
                  onClick={handleAutoFillSlots}
                  className={cn(ds.outlineButton, 'h-8 min-h-8 px-3 text-xs')}
                >
                  <Sparkles className="size-3.5" aria-hidden="true" />
                  Tự động chọn nhanh
                </button>
              </div>

              <div className="grid gap-3.5 lg:grid-cols-[minmax(0,320px)_minmax(0,1fr)]">
                {/* Cột trái: Danh sách Phần -> Slot */}
                <div className="max-h-[420px] space-y-2.5 overflow-y-auto pr-1">
                  {[...resolvedBlueprint.sections]
                    .sort((a, b) => a.orderIndex - b.orderIndex)
                    .map((sec) => (
                      <div
                        key={sec.id}
                        className="overflow-hidden rounded-xl border border-[#CBD8E6] bg-[#F8FBFD]"
                      >
                        <div className="flex items-center justify-between gap-2 border-b border-[#DCE7F2] bg-[#EDF5FC] px-3 py-2">
                          <span className="truncate text-xs font-bold text-[#0F2854]">
                            {formatSectionHeading(sec.orderIndex, sec.title)}
                          </span>
                          <span className="shrink-0 text-[11px] font-semibold text-[#1C4D8D] tabular-nums">
                            {sec.durationMinutes}p
                          </span>
                        </div>
                        <div className="divide-y divide-[#E2ECF5]">
                          {[...sec.slots]
                            .sort((a, b) => a.slotOrderInSection - b.slotOrderInSection)
                            .map((slot) => {
                              const pickedId = slotSelectionMap[slot.id]
                              const pickedQ = pickedId ? questionById.get(pickedId) : undefined
                              const pickedMismatchReasons = pickedQ
                                ? checkBlueprintSlotConstraints(pickedQ, slot, isEnglishCourse)
                                : []
                              const isCurrent = activeSlotEntry?.slot.id === slot.id
                              return (
                                <button
                                  key={slot.id}
                                  type="button"
                                  onClick={() => {
                                    setActiveSlotId(slot.id)
                                    setSearchText('')
                                  }}
                                  className={cn(
                                    'flex w-full flex-col gap-1 px-3 py-2.5 text-left transition-colors',
                                    isCurrent
                                      ? 'bg-[#E7F3FB] ring-1 ring-inset ring-[#1C4D8D]'
                                      : pickedMismatchReasons.length > 0
                                        ? 'bg-[#fff8eb] hover:bg-[#fef2d8]'
                                        : pickedQ
                                          ? 'bg-[#F4FBF8] hover:bg-[#EAF7F1]'
                                          : 'bg-white hover:bg-[#F4FBFD]',
                                  )}
                                >
                                  <div className="flex items-center justify-between gap-2">
                                    <span className="text-xs font-bold text-[#0F2854]">
                                      Câu {slot.globalOrderIndex} · {slot.questionTypeName}
                                    </span>
                                    <span className="shrink-0 text-[11px] font-bold text-[#14765e] tabular-nums">
                                      {slot.maxPoints.toFixed(2)} đ
                                    </span>
                                  </div>
                                  {!isEnglishCourse && (
                                    <div className="flex flex-wrap items-center gap-1 text-[11px] text-[#1E3A5F]">
                                      <span>
                                        {DIFFICULTY_LABELS[slot.difficulty] ?? slot.difficulty}
                                      </span>
                                      <span>·</span>
                                      <span>{slot.cloCode ?? 'Bất kỳ CLO'}</span>
                                      {slot.bloomLevel && (
                                        <>
                                          <span>·</span>
                                          <span>{slot.bloomLevel}</span>
                                        </>
                                      )}
                                    </div>
                                  )}
                                  {pickedQ ? (
                                    <div
                                      className={cn(
                                        'mt-0.5 flex items-center gap-1.5 text-[11px] font-semibold',
                                        pickedMismatchReasons.length > 0
                                          ? 'text-[#855209]'
                                          : 'text-[#14765e]',
                                      )}
                                    >
                                      {pickedMismatchReasons.length > 0 ? (
                                        <AlertTriangle className="size-3.5 shrink-0" aria-hidden="true" />
                                      ) : (
                                        <CheckCircle2 className="size-3.5 shrink-0" aria-hidden="true" />
                                      )}
                                      <span className="truncate">
                                        {pickedMismatchReasons.length > 0
                                          ? `Lệch tiêu chí: ${pickedQ.title}`
                                          : pickedQ.title}
                                      </span>
                                    </div>
                                  ) : (
                                    <span className="mt-0.5 text-[11px] font-semibold text-[#9f1239]">
                                      Chưa chọn câu hỏi
                                    </span>
                                  )}
                                </button>
                              )
                            })}
                        </div>
                      </div>
                    ))}
                </div>

                {/* Cột phải: Chọn câu hỏi khớp Slot đang chọn */}
                {activeSlotEntry && (
                  <div className="flex min-w-0 flex-col space-y-3 rounded-xl border border-[#CBD8E6] bg-white p-3.5">
                    <div className="space-y-2 border-b border-[#E2ECF5] pb-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <h4 className="text-sm font-bold text-[#0F2854]">
                          Câu {activeSlotEntry.slot.globalOrderIndex} —{' '}
                          {formatSectionHeading(
                            activeSlotEntry.section.orderIndex,
                            activeSlotEntry.section.title,
                          )}
                        </h4>
                        <span className={cn(ds.successChip, 'tabular-nums')}>
                          {activeSlotEntry.slot.maxPoints.toFixed(2)} đ
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5 text-xs">
                        <span className={ds.infoChip}>{activeSlotEntry.slot.questionTypeName}</span>
                        {!isEnglishCourse && (
                          <>
                            <QuestionDifficultyBadge difficulty={activeSlotEntry.slot.difficulty} />
                            <span className={ds.mutedChip}>
                              {activeSlotEntry.slot.cloCode ?? 'Bất kỳ CLO'}
                            </span>
                            {activeSlotEntry.slot.bloomLevel && (
                              <span className={ds.mutedChip}>
                                Bloom: {activeSlotEntry.slot.bloomLevel}
                              </span>
                            )}
                          </>
                        )}
                        {(activeSlotEntry.slot.maxSubItems ?? 0) > 0 && (
                          <span className={ds.infoChip}>
                            <ListChecks className="size-3" aria-hidden="true" />
                            {activeSlotEntry.slot.minSubItems === activeSlotEntry.slot.maxSubItems
                              ? `${activeSlotEntry.slot.minSubItems} câu con`
                              : `${activeSlotEntry.slot.minSubItems ?? 0}–${activeSlotEntry.slot.maxSubItems} câu con`}
                          </span>
                        )}
                        {slotRequiresAudio(activeSlotEntry.slot) && (
                          <span className={ds.infoChip}>
                            <Headphones className="size-3" aria-hidden="true" />
                            Bắt buộc có Audio R2
                          </span>
                        )}
                      </div>

                      {slotSelectionMap[activeSlotEntry.slot.id] && (() => {
                        const selectedQ = questionById.get(slotSelectionMap[activeSlotEntry.slot.id])
                        const selectedMismatches = selectedQ
                          ? checkBlueprintSlotConstraints(selectedQ, activeSlotEntry.slot, isEnglishCourse)
                          : []
                        return (
                          <div className="space-y-1.5">
                            <div
                              className={cn(
                                'flex items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 text-xs',
                                selectedMismatches.length > 0
                                  ? 'border-[#efd092] bg-[#fff8eb] text-[#855209]'
                                  : 'border-[#a9dfc7] bg-[#eaf8f1] text-[#14765e]',
                              )}
                            >
                              <span className="truncate font-semibold">
                                Đang chọn: {selectedQ?.title ?? 'Câu hỏi đã gán'}
                              </span>
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => clearSlotSelection(activeSlotEntry.slot.id)}
                                className="inline-flex shrink-0 items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-bold text-[#9f1239] hover:bg-[#fff1f3]"
                              >
                                <X className="size-3" aria-hidden="true" />
                                Bỏ chọn
                              </button>
                            </div>
                            {selectedMismatches.length > 0 && (
                              <div
                                role="status"
                                className="flex items-start gap-1.5 rounded-lg border border-[#efd092] bg-[#fff8eb] px-2.5 py-1.5 text-[11px] font-medium text-[#855209]"
                              >
                                <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
                                <span>
                                  Câu hỏi cũ không còn khớp tiêu chí Khung đề mới ({selectedMismatches.join(' · ')}).
                                  Hãy chọn câu hỏi thay thế trước khi lưu.
                                </span>
                              </div>
                            )}
                          </div>
                        )
                      })()}
                    </div>

                    <SearchField
                      aria-label={`Tìm câu hỏi cho Câu ${activeSlotEntry.slot.globalOrderIndex}`}
                      placeholder="Tìm tiêu đề câu hỏi khớp vị trí này…"
                      value={searchText}
                      onChange={(e) => setSearchText(e.target.value)}
                    />

                    {activeSlotCandidates.length === 0 ? (
                      <div className="rounded-xl border border-[#efd092] bg-[#fff8eb] p-4 text-xs leading-relaxed text-[#855209]">
                        <p className="flex items-center gap-1.5 font-bold">
                          <AlertTriangle className="size-4 shrink-0" aria-hidden="true" />
                          Không có câu hỏi khả dụng khớp Vị trí Câu{' '}
                          {activeSlotEntry.slot.globalOrderIndex}
                        </p>
                        <p className="mt-1">
                          Yêu cầu: Loại <strong>{activeSlotEntry.slot.questionTypeName}</strong>
                          {!isEnglishCourse && (
                            <>
                              {' '}
                              · Độ khó{' '}
                              <strong>
                                {DIFFICULTY_LABELS[activeSlotEntry.slot.difficulty] ??
                                  activeSlotEntry.slot.difficulty}
                              </strong>
                            </>
                          )}
                          {!isEnglishCourse && activeSlotEntry.slot.cloCode ? (
                            <>
                              {' '}
                              · CLO <strong>{activeSlotEntry.slot.cloCode}</strong>
                            </>
                          ) : null}
                          {!isEnglishCourse && activeSlotEntry.slot.bloomLevel ? (
                            <>
                              {' '}
                              · Bloom <strong>{activeSlotEntry.slot.bloomLevel}</strong>
                            </>
                          ) : null}
                          {slotRequiresAudio(activeSlotEntry.slot) ? (
                            <>
                              {' '}
                              · <strong>có tệp âm thanh R2</strong>
                            </>
                          ) : null}
                          . Hãy duyệt thêm câu hỏi phù hợp trong Ngân hàng câu hỏi của môn.
                        </p>
                      </div>
                    ) : (
                      <div className="max-h-64 divide-y divide-[#CBD8E6] overflow-y-auto rounded-xl border border-[#CBD8E6]">
                        {activeSlotCandidates.map((q) => {
                          const isPicked = slotSelectionMap[activeSlotEntry.slot.id] === q.id
                          const questionClo = clos.find((item) => item.id === q.cloId)
                          const candidateMatch = matchesBlueprintSlot(q, activeSlotEntry.slot, isEnglishCourse)
                          return (
                            <label
                              key={q.id}
                              className={cn(
                                'flex cursor-pointer items-start gap-3 px-3.5 py-2.5 transition-colors',
                                isPicked ? 'bg-[#E7F3FB]' : 'hover:bg-[#F4FBFD]',
                                busy && 'cursor-wait',
                              )}
                            >
                              <input
                                type="radio"
                                name={`sample-slot-${activeSlotEntry.slot.id}`}
                                className="mt-0.5 size-4 shrink-0 accent-[#1C4D8D]"
                                checked={isPicked}
                                disabled={busy}
                                onChange={() =>
                                  selectQuestionForSlot(activeSlotEntry.slot.id, q.id)
                                }
                              />
                              <div className="min-w-0 flex-1">
                                <p className="text-sm font-bold wrap-anywhere text-[#0F2854]">
                                  {q.title}
                                </p>
                                <div className="mt-1 flex flex-wrap items-center gap-1.5">
                                  {!isEnglishCourse && <QuestionDifficultyBadge difficulty={q.difficulty} />}
                                  {q.isExistingInSample && (
                                    <span className={ds.successChip}>Đang trong đề mẫu</span>
                                  )}
                                  {candidateMatch.isLegacyMismatch && (
                                    <span
                                      className="inline-flex items-center gap-1 rounded-full border border-[#efd092] bg-[#fff8eb] px-2 py-0.5 text-[11px] font-semibold text-[#855209]"
                                      title={candidateMatch.reasons.join(' · ')}
                                    >
                                      Lệch tiêu chí mới
                                    </span>
                                  )}
                                  {!isEnglishCourse && questionClo && (
                                    <span className={ds.infoChip}>{questionClo.cloCode}</span>
                                  )}
                                  {!isEnglishCourse && q.bloomLevel && (
                                    <span className={ds.mutedChip}>{q.bloomLevel}</span>
                                  )}
                                  {q.itemCount > 0 && (
                                    <span className={ds.mutedChip}>{q.itemCount} câu con</span>
                                  )}
                                  {q.hasAudio && <span className={ds.infoChip}>Có Audio R2</span>}
                                </div>
                              </div>
                            </label>
                          )
                        })}
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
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
                {!isEnglishCourse && (
                  <>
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
                  </>
                )}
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

              {filteredFlatQuestions.length === 0 ? (
                <EmptyState
                  compact
                  icon={BookOpenCheck}
                  title="Chưa có câu hỏi phù hợp"
                  description="Chưa tìm thấy câu hỏi thi thật đã duyệt theo bộ lọc hiện tại."
                />
              ) : (
                <div className="max-h-72 divide-y divide-[#CBD8E6] overflow-y-auto rounded-xl border border-[#CBD8E6] bg-white">
                  {filteredFlatQuestions.map((q) => {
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
                          onChange={() => toggleFlatQuestion(q.id)}
                        />
                        <div className="min-w-0 flex-1">
                          <p className="text-sm font-bold wrap-anywhere text-[#0F2854]">
                            {q.title}
                          </p>
                          <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                            {!isEnglishCourse && <QuestionDifficultyBadge difficulty={q.difficulty} />}
                            {q.isExistingInSample && (
                              <span className={ds.successChip}>Đang trong đề mẫu</span>
                            )}
                            {q.questionTypeName && (
                              <span className={ds.mutedChip}>{q.questionTypeName}</span>
                            )}
                            {!isEnglishCourse && questionClo && (
                              <span className={ds.infoChip}>{questionClo.cloCode}</span>
                            )}
                            {!isEnglishCourse && q.bloomLevel && (
                              <span className={ds.infoChip}>{q.bloomLevel}</span>
                            )}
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
  blueprint,
  courseCode,
  academicProgramCode,
  clos,
  canEdit = false,
  canDelete = false,
  onEdit,
  onClose,
  onDeleted,
}: {
  paper: ExamPaper
  blueprint?: OfficialBlueprintDto | null
  courseCode?: string | null
  academicProgramCode?: string | null
  clos: CourseClo[]
  canEdit?: boolean
  canDelete?: boolean
  onEdit?: () => void
  onClose: () => void
  onDeleted?: () => void
}) {
  const isEnglishCourse = isEnglishCourseCode(
    blueprint?.courseCode ?? courseCode,
    blueprint?.academicProgramCode ?? academicProgramCode ?? paper.academicProgramCode,
  )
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
  const currentArchetype = currentQuestion?.archetypeCode
    ? getArchetypeMeta(normalizeQuestionArchetype(currentQuestion.archetypeCode))
    : null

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
      eyebrow={`Tham khảo · ${orderedQuestions.length} câu hỏi${blueprint ? ` · Khung đề v${blueprint.version}` : ''}`}
      icon={FileCheck2}
      size="lg"
      spacing="custom"
      busy={busy}
      onClose={() => {
        if (!pending.current) onClose()
      }}
      footer={
        confirmingDelete || (canEdit && onEdit) || canDelete ? (
          <DialogFooter>
            {canDelete && !confirmingDelete && (
              <button
                type="button"
                className={cn(ds.dangerOutlineButton, 'mr-auto')}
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
                  className={ds.dangerButton}
                  disabled={busy}
                  onClick={() => void handleDelete()}
                >
                  <Trash2 className="size-4" aria-hidden="true" />
                  {busy ? 'Đang xóa…' : 'Xác nhận xóa'}
                </button>
              </div>
            )}
            {canEdit && onEdit && !confirmingDelete && (
              <button type="button" className={ds.primaryButton} disabled={busy} onClick={onEdit}>
                <PenSquare className="size-4" aria-hidden="true" />
                Chỉnh sửa đề mẫu
              </button>
            )}
          </DialogFooter>
        ) : undefined
      }
    >
      <div className="space-y-4">
        <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-[#9EB7D2] bg-white px-4 py-3 text-sm text-[#1E3A5F]">
          <span className={ds.infoChip}>Đề mẫu tham khảo</span>
          <span className={ds.infoChip}>{PAPER_LABELS[paper.status] ?? paper.status}</span>
          {(blueprint?.version ?? paper.structureVersion) != null && (
            <span className={ds.mutedChip}>
              Khung đề v{blueprint?.version ?? paper.structureVersion}
            </span>
          )}
          {blueprint && (
            <span className="inline-flex items-center gap-1 text-xs font-semibold text-[#0F2854]">
              <Clock3 className="size-3.5 text-[#1C4D8D]" aria-hidden="true" />
              {blueprint.sections.length} Phần · {blueprint.durationMinutes} phút
            </span>
          )}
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
                    <span>
                      {question.sectionOrderIndex != null ? `P${question.sectionOrderIndex} · ` : ''}
                      Câu {idx + 1}
                    </span>
                    {question.maxPoints != null && (
                      <span className="opacity-80 tabular-nums">
                        ({question.maxPoints.toFixed(1)}đ)
                      </span>
                    )}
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
                {currentQuestion.sectionTitle && currentQuestion.sectionOrderIndex != null && (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#DCE7F2] bg-[#F4F9FD] px-3 py-1.5 text-xs font-bold text-[#1C4D8D]">
                    <span>
                      {formatSectionHeading(
                        currentQuestion.sectionOrderIndex,
                        currentQuestion.sectionTitle,
                      )}
                      {currentQuestion.slotOrderInSection != null
                        ? ` · Vị trí ${currentQuestion.slotOrderInSection}`
                        : ''}
                    </span>
                    {currentQuestion.maxPoints != null && (
                      <span className={cn(ds.successChip, 'tabular-nums')}>
                        Trọng số {currentQuestion.maxPoints.toFixed(2)} đ
                      </span>
                    )}
                  </div>
                )}
                <div className="flex flex-wrap items-center gap-2 border-b border-[#E2ECF5] pb-3">
                  <span className="text-base font-bold text-[#0F2854]">
                    Câu {activeIndex + 1}: {currentQuestion.title}
                  </span>
                  {!isEnglishCourse && (
                    <QuestionDifficultyBadge difficulty={currentQuestion.difficulty} />
                  )}
                  {currentQuestion.questionTypeName && (
                    <span className={ds.mutedChip}>{currentQuestion.questionTypeName}</span>
                  )}
                  {currentArchetype && !currentArchetype.isSimpleStandard && (
                    <span className={ds.infoChip}>{currentArchetype.shortLabel}</span>
                  )}
                  {!isEnglishCourse && currentClo && (
                    <span className={ds.infoChip}>{currentClo.cloCode}</span>
                  )}
                  {!isEnglishCourse && currentQuestion.bloomLevel && (
                    <span className={ds.infoChip}>{currentQuestion.bloomLevel}</span>
                  )}
                  {(currentQuestion.hasAudio || currentQuestion.audioObjectKey) && (
                    <span className={ds.infoChip}>
                      <Headphones className="size-3" aria-hidden="true" />
                      Kèm Audio R2
                    </span>
                  )}
                </div>
                <QuestionDetailContent
                  questionId={currentQuestion.questionId}
                  audioObjectKey={currentQuestion.audioObjectKey}
                  question={toDetailContentQuestion(currentQuestion)}
                />
              </article>
            )}
          </div>
        )}
      </div>
    </FormDialog>
  )
}
