import { paperConfig } from '@/lib/paperPresentation'
import { QuestionDifficultyBadge } from './QuestionDifficultyBadge'
import { DialogScope } from '@/design/DialogContext'
import { Fragment, useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  Circle,
  CircleAlert,
  FilePenLine,
  Save,
  Replace,
  Sparkles,
  Trash2,
} from 'lucide-react'
import { FormDialog, DialogFooter } from '@/design/overlays'
import { ds } from '@/design/system'
import { cn } from '@/lib/utils'
import { TextareaField } from '@/components/common/TextareaField'
import { FilterDropMenu } from '@/components/common/FilterDropMenu'
import { FieldError } from '@/components/common/formField'
import { fieldLabelClass } from '@/components/common/formFieldClasses'
import { toast } from '@/components/common/toastStore'
import { questionService } from '@/services/question.service'
import { examPreparationService as service } from '@/services/examPreparation.service'
import { DIFFICULTY_LABELS, preparationError } from '@/lib/examPreparation'
import { isEnglishCourseCode, normalizeQuestionArchetype } from '@/lib/mf04V4Archetypes'
import { roundScore, roundWeight } from '@/lib/questionValidation'
import { blueprintRubricToDraft } from '@/lib/speakingRubricTemplates'
import {
  bloomOptions,
  buildDefaultEnglishRubric,
  initialSlotItems,
  difficulties,
  emptyQuestion,
  formatSectionHeading,
  generatedQuestion,
  initialSlots,
  isStepOneErrorKey,
  placementPlan,
  questionErrors,
  resolveBlueprintActiveClos,
  resolveSlotBloomLevel,
  serializeQuestionItems,
  slotMatchesAudio,
  slotMatchesSubItems,
  slotRequiresAudio,
  slotToConstraints,
  synthesizeClozeSampleAnswer,
  touched,
  type PaperQuestionDraft,
  type QuestionSlot,
} from '@/lib/examPaperAuthoring'
import type { CourseClo } from '@/types/courseClo.types'
import type { BloomLevel } from '@/types/rubric.types'
import type {
  AvailablePaperQuestion,
  ExamAuthoringAssignment,
  ExamBlueprint,
  ExamPaper,
  ExamPaperSlotAssignmentInput,
  ExamPreparation,
} from '@/types/examPreparation.types'
import type { CourseQuestionTypeDto, OfficialBlueprintDto } from '@/types/mf04V3.types'
import { ExamLoadError } from './ExamPreparationShared'
import { PaperQuestionFields } from './PaperQuestionFields'
import { PaperBankDialog, type IncomingQuestion } from './PaperBankDialog'

const AI_INELIGIBLE_ARCHETYPES = new Set([
  'ORAL_REPRODUCTION',
  'ORAL_CLOZE_READ_ALOUD',
  'AI_ROLEPLAY',
  'AUDIO_PROMPT_ORAL',
])

function readErrorStatus(failure: unknown): number | undefined {
  if (typeof failure !== 'object' || failure === null) return undefined
  const record = failure as { status?: unknown; response?: { status?: unknown } }
  if (typeof record.status === 'number') return record.status
  if (typeof record.response?.status === 'number') return record.response.status
  return undefined
}

function isAudioRequiredForSlot(
  slot: Pick<QuestionSlot, 'maxAudioPlays' | 'archetypeCode' | 'questionTypeCode'>,
  question?: Pick<PaperQuestionDraft, 'archetypeCode'>,
): boolean {
  const archetype = normalizeQuestionArchetype(slot.archetypeCode ?? question?.archetypeCode)
  if (slot.questionTypeCode === 'AUDIO_QA' || archetype === 'AUDIO_PROMPT_ORAL') return false
  return slotRequiresAudio(slot)
}

function validateSlotQuestion(
  slot: QuestionSlot,
  activeClos: CourseClo[],
  isEnglishCourse = false,
): Record<string, string> {
  const found = questionErrors(
    slot.question,
    activeClos,
    slot.targetCloId,
    isEnglishCourse ? null : slot.bloomLevel,
    slotToConstraints(slot),
    { isEnglishCourse },
  )
  if (
    isAudioRequiredForSlot(slot, slot.question) &&
    !slot.question.audioObjectKey?.trim() &&
    !slot.question.hasAudio &&
    !found.audioObjectKey
  ) {
    found.audioObjectKey = 'Vị trí này yêu cầu đính kèm tệp âm thanh bài nghe (Audio R2).'
  }
  return found
}

export function ExamPaperAuthoringDialog({
  preparation,
  assignment,
  blueprint,
  officialBlueprint = null,
  questionTypes = [],
  clos,
  paper,
  onClose,
  onSaved,
}: {
  preparation: Pick<ExamPreparation, 'courseId' | 'courseCode' | 'title'> & {
    sessionId?: string | null
    academicProgramCode?: string | null
  }
  assignment: ExamAuthoringAssignment | null
  blueprint: ExamBlueprint
  officialBlueprint?: OfficialBlueprintDto | null
  questionTypes?: CourseQuestionTypeDto[]
  clos: CourseClo[]
  paper?: ExamPaper
  onClose: () => void
  onSaved: () => void
}) {
  const effectiveAcademicProgramCode =
    officialBlueprint?.academicProgramCode ??
    preparation.academicProgramCode ??
    paper?.academicProgramCode ??
    null
  const isEnglishCourse = isEnglishCourseCode(
    preparation.courseCode,
    effectiveAcademicProgramCode,
  )
  const activeClos = resolveBlueprintActiveClos(clos, blueprint, officialBlueprint)
  const [slots, setSlots] = useState<QuestionSlot[]>(() =>
    initialSlots(blueprint, activeClos, paper, officialBlueprint),
  )
  const hasOpenCloSlot = slots.some((s) => Boolean(s.structureSlotId))
    ? slots.some((s) => !s.targetCloId)
    : blueprint.cloIds.length === 0
  const [index, setIndex] = useState(0)
  const [paperCode, setPaperCode] = useState(paper?.setCode ?? '')
  const [draftId, setDraftId] = useState(paper?.id)
  const [dirty, setDirty] = useState(false)
  const [busy, setBusy] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [error, setError] = useState('')
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [bank, setBank] = useState(false)
  const [ai, setAi] = useState(false)
  const [aiNotes, setAiNotes] = useState('')
  const [aiError, setAiError] = useState('')
  const [confirmClose, setConfirmClose] = useState(false)
  const [clearIndex, setClearIndex] = useState<number>()
  const [slotVersions, setSlotVersions] = useState<Record<number, number>>({})
  const [replacement, setReplacement] = useState<ReturnType<typeof placementPlan>>()
  const [availableUsage, setAvailableUsage] = useState<AvailablePaperQuestion[]>([])
  const pending = useRef(false)
  const questionPanelRef = useRef<HTMLDivElement>(null)
  const slot = slots[index]
  const blocked = busy || uploading
  useEffect(() => {
    if (typeof questionPanelRef.current?.scrollTo === 'function') {
      questionPanelRef.current.scrollTo({ top: 0 })
    }
  }, [index])
  useEffect(() => {
    if (typeof service.availableQuestions !== 'function') return
    let active = true
    void service
      .availableQuestions(
        blueprint.id,
        preparation.sessionId ?? undefined,
        undefined,
        draftId ?? paper?.id,
      )
      .then((rows) => {
        if (active && Array.isArray(rows)) setAvailableUsage(rows)
      })
      .catch(() => {
        // Bỏ qua nếu endpoint kiểm tra lượt dùng tạm thời không khả dụng khi soạn nháp
      })
    return () => {
      active = false
    }
  }, [blueprint.id, draftId, paper?.id, preparation.sessionId])

  const yellowUsageMap = useMemo(() => {
    const map = new Map<string, AvailablePaperQuestion>()
    for (const row of availableUsage) {
      map.set(row.questionId, row)
      if (row.sourceQuestionId) map.set(row.sourceQuestionId, row)
    }
    return map
  }, [availableUsage])

  const yellowOverlap = useMemo(() => {
    const filled = slots.filter((s) => touched(s.question))
    const yellowCount = filled.filter((s) => {
      const originKey = s.question.originId ?? s.question.id
      const idKey = s.question.id
      return Boolean(
        (originKey && yellowUsageMap.get(originKey)?.isYellowPendingByOtherLecturer) ||
        (idKey && yellowUsageMap.get(idKey)?.isYellowPendingByOtherLecturer),
      )
    }).length
    const total = blueprint.totalQuestions > 0 ? blueprint.totalQuestions : filled.length
    const ratio = total > 0 ? yellowCount / total : 0
    return {
      yellowCount,
      total,
      ratio,
      percent: Math.round(ratio * 100),
    }
  }, [blueprint.totalQuestions, slots, yellowUsageMap])
  const completed = slots.filter(
    (s) =>
      touched(s.question) &&
      !Object.keys(validateSlotQuestion(s, activeClos, isEnglishCourse)).length,
  ).length
  const remaining = slots.filter((s) => !touched(s.question))
  const aiEligibleRemaining = remaining.filter(
    (s) =>
      (s.minSubItems ?? 0) === 0 &&
      !isAudioRequiredForSlot(s) &&
      (!s.archetypeCode || !AI_INELIGIBLE_ARCHETYPES.has(s.archetypeCode)),
  )
  const aiDisabledReason = !isEnglishCourse && !activeClos.length
    ? 'Chưa có CLO hoạt động trong cấu trúc bộ đề nên chưa thể tạo câu bằng AI.'
    : remaining.length === 0
      ? 'Tất cả vị trí trong bộ đề đã có câu hỏi.'
      : aiEligibleRemaining.length === 0
        ? 'Các vị trí trống hiện yêu cầu câu hỏi con, tệp âm thanh hoặc kiểu bài đặc thù không hỗ trợ sinh tự động — hãy chọn từ Ngân hàng câu hỏi hoặc soạn thủ công.'
        : undefined
  const close = () => {
    if (pending.current || uploading) return
    if (dirty) {
      setConfirmClose(true)
    } else {
      if (draftId && !paper?.id) onSaved()
      onClose()
    }
  }
  function changeQuestion(question: PaperQuestionDraft) {
    setSlots((current) => current.map((s, i) => (i === index ? { ...s, question } : s)))
    setDirty(true)
    setErrors({})
  }
  function selectStep(step: 1 | 2) {
    if (!slot) return
    if (step === 2 && slot.step === 1 && slot.question.origin !== 'bank') {
      const validation = validateSlotQuestion(slot, activeClos, isEnglishCourse)
      const contentErrors = Object.fromEntries(
        Object.entries(validation).filter(([key]) => isStepOneErrorKey(key)),
      )
      setErrors(contentErrors)
      if (Object.keys(contentErrors).length) return
    }
    setErrors({})
    setSlots((current) => current.map((s, i) => (i === index ? { ...s, step } : s)))
  }
  function applyPlan(plan: ReturnType<typeof placementPlan>) {
    setSlots((current) =>
      current.map((s, i) => {
        const item = plan.find((p) => p.target === i)
        if (!item) return s
        const nextQuestion =
          item.question.origin === 'ai'
            ? {
                ...item.question,
                questionTypeId: s.questionTypeId ?? item.question.questionTypeId ?? null,
                archetypeCode: s.archetypeCode ?? item.question.archetypeCode,
                cloId: isEnglishCourse ? '' : s.targetCloId ?? item.question.cloId,
                bloomLevel: s.bloomLevel ?? item.question.bloomLevel,
                imageUrl: '',
                imageDescription: '',
              }
            : item.question
        return { ...s, question: nextQuestion, step: 1 }
      }),
    )
    setSlotVersions((current) => {
      const next = { ...current }
      for (const item of plan) {
        next[item.target] = (next[item.target] ?? 0) + 1
      }
      return next
    })
    setIndex(plan[0]?.target ?? index)
    setDirty(true)
    setErrors({})
    setReplacement(undefined)
  }
  function fromBank(incoming: IncomingQuestion[], emptyOnly: boolean) {
    const plan = placementPlan(slots, incoming, {
      emptyOnly,
      ignoreDifficulty: isEnglishCourse,
      ignoreBloom: isEnglishCourse,
    })
    setBank(false)
    if (plan.some((p) => touched(slots[p.target].question))) setReplacement(plan)
    else applyPlan(plan)
  }
  async function generate() {
    if (pending.current || !aiEligibleRemaining.length) return
    pending.current = true
    setBusy(true)
    setAiError('')
    const counts = Object.fromEntries(
      difficulties.map((d) => [d, aiEligibleRemaining.filter((s) => s.difficulty === d).length]),
    ) as Record<'easy' | 'medium' | 'hard', number>
    const allRemainingPinned =
      aiEligibleRemaining.length > 0 && aiEligibleRemaining.every((s) => Boolean(s.targetCloId))
    const targetClosForAi = allRemainingPinned
      ? activeClos.filter((c) => aiEligibleRemaining.some((s) => s.targetCloId === c.id))
      : activeClos
    const effectiveClosForAi = targetClosForAi.length > 0 ? targetClosForAi : activeClos
    const allRemainingBloomPinned =
      aiEligibleRemaining.length > 0 && aiEligibleRemaining.every((s) => Boolean(s.bloomLevel))
    const pinnedBloomsForAi = allRemainingBloomPinned
      ? bloomOptions.filter((level) => aiEligibleRemaining.some((s) => s.bloomLevel === level))
      : []
    const effectiveBloomsForAi: BloomLevel[] =
      pinnedBloomsForAi.length > 0 ? pinnedBloomsForAi : bloomOptions
    try {
      const result = await questionService.generateFromClo({
        courseId: preparation.courseId,
        usageScope: 'exam',
        selectedCloCodes: effectiveClosForAi.map((c) => c.cloCode),
        topics: aiNotes.trim() ? [aiNotes.trim()] : [],
        numberOfQuestions: aiEligibleRemaining.length,
        targetBloomLevels: effectiveBloomsForAi,
        difficultyDistribution: counts,
      })
      const incoming = result.questions.map((q) => ({
        difficulty: q.difficulty,
        question: generatedQuestion(q, activeClos),
      }))
      if (
        result.courseId !== preparation.courseId ||
        incoming.length !== aiEligibleRemaining.length ||
        difficulties.some((d) => incoming.filter((q) => q.difficulty === d).length !== counts[d]) ||
        incoming.some((q) => !activeClos.some((c) => c.id === q.question.cloId))
      )
        throw new Error('AI trả về chưa đúng số câu, độ khó hoặc phạm vi CLO. Hãy thử lại.')
      applyPlan(
        placementPlan(slots, incoming, {
          emptyOnly: true,
          ignoreDifficulty: isEnglishCourse,
          ignoreBloom: isEnglishCourse,
        }),
      )
      setAi(false)
      toast.success('Đã thêm đề xuất AI. Hãy rà soát trước khi lưu.')
    } catch (failure) {
      setAiError(preparationError(failure))
    } finally {
      pending.current = false
      setBusy(false)
    }
  }
  async function save() {
    if (pending.current || uploading) return
    const invalid = slots.findIndex(
      (s) =>
        touched(s.question) &&
        Object.keys(validateSlotQuestion(s, activeClos, isEnglishCourse)).length,
    )
    if (invalid >= 0) {
      const found = validateSlotQuestion(slots[invalid], activeClos, isEnglishCourse)
      setIndex(invalid)
      setErrors(found)
      setSlots((current) =>
        current.map((s, i) =>
          i === invalid
            ? {
                ...s,
                step: Object.keys(found).some((key) => isStepOneErrorKey(key)) ? 1 : 2,
              }
            : s,
        ),
      )
      setError(
        'Hoàn thiện câu đang soạn hoặc bỏ câu đó trước khi lưu. Các vị trí trống vẫn được lưu trong bản nháp.',
      )
      return
    }
    pending.current = true
    setBusy(true)
    setError('')
    let resolvedDraftId = draftId
    let resolvedPaperCode = paperCode
    try {
      if (!resolvedDraftId) {
        const created = await service.createPaper({
          assignmentId: assignment?.id ?? null,
          structureId: assignment?.structureId ?? blueprint.id,
          courseId: preparation.courseId,
          sessionId: preparation.sessionId ?? null,
          setCode: '',
          questionIds: [],
        })
        resolvedDraftId = created.id
        resolvedPaperCode = created.setCode
        setDraftId(resolvedDraftId)
        setPaperCode(resolvedPaperCode)
      }
      const ids: string[] = []
      const slotAssignments: ExamPaperSlotAssignmentInput[] = []
      for (let i = 0; i < slots.length; i++) {
        const q = slots[i].question
        if (!touched(q)) continue
        let resolvedQuestionId = q.id
        if (q.id && q.persisted) {
          ids.push(q.id)
        } else {
          const safeImageUrl = q.origin === 'manual' && q.imageUrl.trim() ? q.imageUrl.trim() : null
          const safeImageDescription =
            safeImageUrl && q.imageDescription.trim() ? q.imageDescription.trim() : null
          const resolvedQuestionTypeId =
            slots[i].questionTypeId ?? q.questionTypeId ?? questionTypes[0]?.id
          const serializedItems = serializeQuestionItems(q.items)
          const resolvedArchetype = normalizeQuestionArchetype(
            slots[i].archetypeCode ?? q.archetypeCode,
          )
          const slotAllowsAudio =
            resolvedArchetype !== 'AUDIO_PROMPT_ORAL' &&
            slots[i].questionTypeCode !== 'AUDIO_QA' &&
            (isAudioRequiredForSlot(slots[i], q) ||
              resolvedArchetype === 'STIMULUS_MULTI_ORAL' ||
              resolvedArchetype === 'ORAL_STANDARD' ||
              Boolean(q.audioObjectKey?.trim() || q.hasAudio))
          const safeAudioObjectKey = slotAllowsAudio ? q.audioObjectKey?.trim() || null : null
          const safeAuthoringConfigJson = paperConfig(q.authoringConfigJson,slots[i].itemGroups)
          const effectiveSampleAnswer =
            resolvedArchetype === 'ORAL_CLOZE_READ_ALOUD'
              ? synthesizeClozeSampleAnswer(q.sampleAnswer, q.items)
              : q.sampleAnswer.trim()
          const effectiveRubricSource =
            resolvedArchetype !== 'ORAL_CLOZE_READ_ALOUD' &&
            slots[i].blueprintRubric &&
            slots[i].blueprintRubric!.criteria.length >= 2
              ? blueprintRubricToDraft(slots[i].blueprintRubric!, q.bloomLevel || 'Apply')
              : resolvedArchetype === 'ORAL_CLOZE_READ_ALOUD' &&
                  (!q.rubric.name.trim() || q.rubric.criteria.length < 2)
                ? buildDefaultEnglishRubric('ORAL_CLOZE_READ_ALOUD')
                : q.rubric
          const resolvedCloId = isEnglishCourse
            ? null
            : q.cloId || activeClos[0]?.id || clos[0]?.id || null
          const normalizedRubric = {
            ...effectiveRubricSource,
            name: effectiveRubricSource.name.trim(),
            description: effectiveRubricSource.description?.trim() || null,
            totalMaxScore: 10,
            criteria: effectiveRubricSource.criteria.map((c, n) => ({
              ...c,
              criterionName: c.criterionName.trim(),
              description: c.description.trim(),
              maxScore: roundScore(c.maxScore),
              weight: roundWeight(c.maxScore),
              orderIndex: n + 1,
              ...(c.bandDescriptorsJson ? { bandDescriptorsJson: c.bandDescriptorsJson } : {}),
            })),
          }
          let savedQuestionId: string | undefined
          if (q.id && q.origin !== 'bank' && typeof questionService.updateDraft === 'function') {
            try {
              const updated = await questionService.updateDraft(q.id, {
                title: q.title.trim(),
                content: q.content.trim(),
                sampleAnswer: effectiveSampleAnswer,
                keyPoints: q.keyPoints,
                difficulty: slots[i].difficulty,
                bloomLevel: q.bloomLevel || 'Apply',
                cloId: resolvedCloId,
                ...(resolvedQuestionTypeId ? { questionTypeId: resolvedQuestionTypeId } : {}),
                imageUrl: safeImageUrl,
                imageDescription: safeImageDescription,
                clearImage: !safeImageUrl,
                audioObjectKey: safeAudioObjectKey,
                clearAudio: !safeAudioObjectKey,
                authoringConfigJson: safeAuthoringConfigJson,
                items: serializedItems.length > 0 ? serializedItems : null,
                rubric: normalizedRubric,
              })
              savedQuestionId = updated.questionId || q.id
            } catch (updateError) {
              const updateStatus = readErrorStatus(updateError)
              if (updateStatus !== 404 && updateStatus !== 409) {
                throw updateError
              }
            }
          }
          if (!savedQuestionId) {
            const created = await service.createQuestion({
              courseId: preparation.courseId,
              title: q.title.trim(),
              content: q.content.trim(),
              sampleAnswer: effectiveSampleAnswer,
              keyPoints: q.keyPoints,
              difficulty: slots[i].difficulty,
              bloomLevel: q.bloomLevel || 'Apply',
              source: q.origin === 'ai' ? 'flm_api' : 'manual',
              usageScope: 'exam',
              isPaperPrivate: true,
              hasFollowUp: false,
              cloId: resolvedCloId,
              ...(resolvedQuestionTypeId ? { questionTypeId: resolvedQuestionTypeId } : {}),
              imageUrl: safeImageUrl,
              imageDescription: safeImageDescription,
              ...(safeAudioObjectKey ? { audioObjectKey: safeAudioObjectKey } : {}),
              ...(safeAuthoringConfigJson ? { authoringConfigJson: safeAuthoringConfigJson } : {}),
              ...(serializedItems.length > 0 ? { items: serializedItems } : {}),
              rubric: normalizedRubric,
            })
            savedQuestionId = created.questionId
          }
          resolvedQuestionId = savedQuestionId
          ids.push(savedQuestionId)
          setSlots((current) =>
            current.map((s, n) =>
              n === i
                ? {
                    ...s,
                    question: {
                      ...s.question,
                      id: savedQuestionId,
                      originId: s.question.originId ?? savedQuestionId,
                      persisted: true,
                    },
                  }
                : s,
            ),
          )
        }
        if (resolvedQuestionId && slots[i].structureSlotId) {
          slotAssignments.push({
            structureSlotId: slots[i].structureSlotId!,
            questionId: resolvedQuestionId,
          })
        }
      }
      if (slotAssignments.length > 0) {
        await service.savePaper(resolvedDraftId, ids, slotAssignments)
      } else {
        await service.savePaper(resolvedDraftId, ids)
      }
      toast.success('Đã lưu bản nháp bộ đề.')
      onSaved()
      onClose()
    } catch (failure) {
      setError(
        resolvedDraftId && !paper?.id
          ? `${preparationError(failure)} Bản nháp bộ đề${resolvedPaperCode ? ` "${resolvedPaperCode}"` : ''} đã được khởi tạo; bạn có thể sửa lỗi và bấm Lưu bản nháp lại để hoàn tất.`
          : preparationError(failure),
      )
    } finally {
      pending.current = false
      setBusy(false)
    }
  }
  return (
    <>
      <FormDialog
        spacing="custom"
        title={paper ? 'Chỉnh sửa bộ đề' : 'Soạn bộ đề'}
        eyebrow={`${preparation.courseCode} · ${preparation.title}`}
        icon={FilePenLine}
        size="6xl"
        maxHeight="h-[min(94dvh,960px)] max-h-[94dvh]"
        busy={blocked}
        onClose={close}
        beforeBody={
          <div className="min-w-0 shrink-0 border-b border-[#CBD8E6] bg-[#F8FBFD] px-4 py-2.5 sm:px-6">
            <div className="flex min-w-0 flex-col gap-2.5 lg:flex-row lg:items-center lg:justify-between lg:gap-3">
              <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5 lg:flex-1">
                <div className="flex min-w-0 items-center gap-1.5 text-xs">
                  <span className="shrink-0 font-medium text-[#4A6788]">Mã đề:</span>
                  <span
                    aria-label="Mã bộ đề nội bộ"
                    className="truncate font-semibold text-[#0F2854] tabular-nums"
                  >
                    {paperCode || 'Hệ thống cấp mã khi lưu bản nháp'}
                  </span>
                </div>
                <span className="hidden h-4 w-px bg-[#CBD8E6] sm:inline-block" aria-hidden="true" />
                <div
                  className="flex min-w-0 flex-wrap items-center gap-1.5 text-xs"
                  aria-label="Cấu trúc bộ đề"
                >
                  <span className="font-bold whitespace-nowrap text-[#1C4D8D]">
                    {blueprint.totalQuestions} câu · {blueprint.durationMinutes} phút
                  </span>
                  {!isEnglishCourse && (
                    <>
                      <span className="rounded-full border border-[#a9dfc7] bg-[#eaf8f1] px-2 py-0.5 text-[11px] font-semibold whitespace-nowrap text-[#14765e]">
                        Dễ {blueprint.easyCount}
                      </span>
                      <span className="rounded-full border border-[#eed39a] bg-[#fff4df] px-2 py-0.5 text-[11px] font-semibold whitespace-nowrap text-[#855209]">
                        TB {blueprint.mediumCount}
                      </span>
                      <span className="rounded-full border border-[#efbdc6] bg-[#fdf0f2] px-2 py-0.5 text-[11px] font-semibold whitespace-nowrap text-[#b8344b]">
                        Khó {blueprint.hardCount}
                      </span>
                      <span className="text-[11px] font-medium whitespace-nowrap text-[#4A6788]">
                        ·{' '}
                        {hasOpenCloSlot ? 'Tất cả CLO hoạt động' : `${blueprint.cloIds.length} CLO`}
                      </span>
                    </>
                  )}
                </div>
              </div>
              <div
                role="group"
                aria-label="Thêm câu hỏi vào đề"
                className="inline-flex max-w-full min-w-0 items-stretch rounded-2xl border border-[#1C4D8D] bg-[#1C4D8D] shadow-sm"
              >
                <button
                  type="button"
                  className={cn(
                    ds.primaryButton,
                    isEnglishCourse
                      ? 'relative min-h-9 min-w-0 rounded-2xl border border-transparent px-2.5 py-1.5 text-xs shadow-none enabled:hover:z-10 enabled:hover:translate-y-0 enabled:hover:scale-[1.02] enabled:hover:border-[#0F2854] enabled:hover:bg-[#1C4D8D] enabled:hover:shadow-[0_2px_6px_rgba(15,40,84,0.2)] sm:px-3.5 sm:text-sm'
                      : 'relative min-h-9 min-w-0 rounded-none rounded-l-2xl border border-transparent px-2.5 py-1.5 text-xs shadow-none enabled:hover:z-10 enabled:hover:translate-y-0 enabled:hover:scale-[1.02] enabled:hover:border-[#0F2854] enabled:hover:bg-[#1C4D8D] enabled:hover:shadow-[0_2px_6px_rgba(15,40,84,0.2)] sm:px-3.5 sm:text-sm',
                  )}
                  disabled={blocked || !slots.length}
                  onClick={() => setBank(true)}
                >
                  <BookOpen className="size-4 shrink-0" />
                  Ngân hàng câu hỏi
                </button>
                {!isEnglishCourse && (
                <button
                  type="button"
                  className={cn(
                    ds.primaryButton,
                    'relative min-h-9 min-w-0 rounded-none rounded-r-2xl border border-transparent border-l-white/30 px-2.5 py-1.5 text-xs shadow-none enabled:hover:z-10 enabled:hover:translate-y-0 enabled:hover:scale-[1.02] enabled:hover:border-[#0F2854] enabled:hover:bg-[#1C4D8D] enabled:hover:shadow-[0_2px_6px_rgba(15,40,84,0.2)] sm:px-3.5 sm:text-sm',
                  )}
                  disabled={blocked || !aiEligibleRemaining.length || !activeClos.length}
                  title={aiDisabledReason}
                  aria-describedby={
                    aiDisabledReason && (!activeClos.length || (remaining.length > 0 && aiEligibleRemaining.length === 0))
                      ? 'authoring-ai-disabled-hint'
                      : undefined
                  }
                  onClick={() => {
                    setAi(true)
                    setAiError('')
                  }}
                >
                  <Sparkles className="size-4 shrink-0" />
                  Tạo bằng AI ({aiEligibleRemaining.length})
                </button>
                )}
              </div>
            </div>
            {!isEnglishCourse && aiDisabledReason && (!activeClos.length || (remaining.length > 0 && aiEligibleRemaining.length === 0)) && (
              <p
                id="authoring-ai-disabled-hint"
                className="mt-1.5 text-xs font-medium text-[#1E3A5F]"
              >
                {aiDisabledReason}
              </p>
            )}
          </div>
        }
        bodyClassName="flex min-h-0 flex-1 flex-col overflow-y-auto p-0 sm:p-0 md:overflow-hidden"
        footer={
          <DialogFooter className="grid grid-cols-2 items-center gap-2 sm:flex sm:flex-row sm:flex-wrap">
            <div className="col-span-2 mr-auto min-w-0">
              <p className="text-sm font-bold text-[#1C4D8D]">
                {completed}/{slots.length} câu hoàn chỉnh
              </p>
              {!isEnglishCourse && (
                <p className="mt-1 text-xs text-[#1E3A5F]">
                  {difficulties
                    .map(
                      (d) =>
                        `${DIFFICULTY_LABELS[d]} ${slots.filter((s) => s.difficulty === d && touched(s.question)).length}/${slots.filter((s) => s.difficulty === d).length}`,
                    )
                    .join(' · ')}
                </p>
              )}
            </div>
            <button type="button" className={ds.outlineButton} disabled={blocked} onClick={close}>
              Hủy
            </button>
            <button
              type="button"
              className={ds.primaryButton}
              disabled={blocked || (!isEnglishCourse && !activeClos.length) || !slots.length}
              onClick={() => void save()}
            >
              <Save className="size-4" />
              {busy ? 'Đang lưu…' : 'Lưu bản nháp'}
            </button>
          </DialogFooter>
        }
      >
        {error && (
          <div className="shrink-0 p-4 pb-0">
            <ExamLoadError message={error} />
          </div>
        )}
        {!isEnglishCourse && !activeClos.length && (
          <div className="shrink-0 p-4 pb-0">
            <ExamLoadError message="Không còn CLO đang hoạt động trong cấu trúc. Liên hệ Trưởng bộ môn để kiểm tra phân công." />
          </div>
        )}
        {yellowOverlap.yellowCount > 0 &&
          (yellowOverlap.ratio > 0.7 || yellowOverlap.ratio >= 0.5) && (
            <div
              role={yellowOverlap.ratio > 0.7 ? 'alert' : 'status'}
              className={cn(
                'mx-4 mt-3 flex shrink-0 items-start gap-2.5 rounded-xl border px-4 py-3 text-xs leading-relaxed',
                yellowOverlap.ratio > 0.7
                  ? 'border-[#e7b45c] bg-[#fff4df] font-semibold text-[#8c5206]'
                  : 'border-[#efd092] bg-[#fff7e6] text-[#94600e]',
              )}
            >
              <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
              <div>
                {yellowOverlap.ratio > 0.7 ? (
                  <>
                    <strong>Vượt ngưỡng trùng chờ duyệt (&gt; 70%):</strong> Bộ đề đang chọn{' '}
                    {yellowOverlap.yellowCount}/{yellowOverlap.total} câu ({yellowOverlap.percent}%)
                    đang được giảng viên khác chọn chờ duyệt. Khi gửi duyệt, hệ thống sẽ từ chối —
                    hãy thay thế bớt bằng câu khác hoặc soạn câu mới.
                  </>
                ) : (
                  <>
                    <strong>Lưu ý trùng chờ duyệt:</strong> Bộ đề hiện có{' '}
                    {yellowOverlap.yellowCount}/{yellowOverlap.total} câu ({yellowOverlap.percent}%)
                    đang được giảng viên khác chọn chờ duyệt (ngưỡng tối đa 70%).
                  </>
                )}
              </div>
            </div>
          )}
        {paper?.reviewNotes && ['NEEDS_REVISION', 'REJECTED'].includes(paper.status) && (
          <section className="mx-4 mt-3 shrink-0 rounded-xl border border-[#f3d19a] bg-[#fff8eb] p-4">
            <h3 className="text-sm font-bold text-[#92600c]">Phản hồi trưởng bộ môn</h3>
            <p className="mt-1 text-sm wrap-anywhere whitespace-pre-wrap text-[#1E3A5F]">
              {paper.reviewNotes}
            </p>
          </section>
        )}
        <div className="grid min-h-0 min-w-0 flex-1 grid-cols-1 md:grid-cols-[288px_minmax(0,1fr)] lg:grid-cols-[312px_minmax(0,1fr)]">
          <nav
            role="tablist"
            aria-label="Các câu đang soạn"
            aria-orientation="vertical"
            className="flex min-w-0 flex-col gap-2 border-b border-[#CBD8E6] bg-[#F4F8FC] p-3.5 sm:p-4 md:h-full md:overflow-y-auto md:overscroll-contain md:border-r md:border-b-0"
          >
            {slots.map((s, i) => {
              const filled = touched(s.question)
              const validation = validateSlotQuestion(s, activeClos, isEnglishCourse)
              const complete = filled && !Object.keys(validation).length
              const missingContent = Object.keys(validation).some((key) => isStepOneErrorKey(key))
              const state = !filled
                ? {
                    label: 'Chưa soạn',
                    tone: 'border-[#CBD8E6] bg-[#EEF3F8] text-[#4A6788]',
                    icon: Circle,
                  }
                : complete
                  ? {
                      label: 'Hoàn chỉnh',
                      tone: 'border-[#a9dfc7] bg-[#eaf8f1] text-[#14765e]',
                      icon: CheckCircle2,
                    }
                  : {
                      label: missingContent ? 'Thiếu nội dung' : 'Thiếu barem',
                      tone: 'border-[#eed39a] bg-[#fff4df] text-[#855209]',
                      icon: CircleAlert,
                    }
              const prevSectionId = i > 0 ? slots[i - 1]?.sectionId : undefined
              const showSectionHeader = Boolean(s.sectionId && s.sectionId !== prevSectionId)
              const sectionSlots = showSectionHeader
                ? slots.filter((item) => item.sectionId === s.sectionId)
                : []
              const sectionPoints = sectionSlots.reduce(
                (sum, item) => sum + (typeof item.maxPoints === 'number' ? item.maxPoints : 0),
                0,
              )
              const active = index === i
              return (
                <Fragment key={s.structureSlotId ?? i}>
                  {showSectionHeader && (
                    <div
                      role="presentation"
                      className={cn(
                        'shrink-0 px-1',
                        i > 0 ? 'mt-2 border-t border-[#B8D1EA] pt-3' : 'pt-0.5',
                      )}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <p className="min-w-0 text-sm leading-snug font-bold break-words text-[#0F2854]">
                          {formatSectionHeading(s.sectionOrderIndex, s.sectionTitle)}
                        </p>
                        {sectionPoints > 0 && (
                          <span className="shrink-0 rounded-md bg-[#D5EAFB] px-2 py-0.5 text-xs font-bold text-[#17457F] tabular-nums">
                            {sectionPoints.toFixed(2).replace(/0$/, '')}đ
                          </span>
                        )}
                      </div>
                    </div>
                  )}
                  <button
                    type="button"
                    id={`author-tab-${i}`}
                    role="tab"
                    aria-selected={active}
                    aria-controls="author-question-panel"
                    tabIndex={active ? 0 : -1}
                    disabled={blocked}
                    onClick={() => {
                      setIndex(i)
                      setErrors({})
                    }}
                    onKeyDown={(e) => {
                      if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) {
                        e.preventDefault()
                        const next =
                          e.key === 'Home'
                            ? 0
                            : e.key === 'End'
                              ? slots.length - 1
                              : (i + (e.key === 'ArrowDown' ? 1 : -1) + slots.length) % slots.length
                        setIndex(next)
                        setErrors({})
                        document.getElementById(`author-tab-${next}`)?.focus()
                      }
                    }}
                    className={cn(
                      'w-full max-w-full min-w-0 shrink-0 overflow-hidden rounded-xl border p-3 text-left transition-all focus-visible:outline-2 focus-visible:outline-[#1C4D8D]',
                      active
                        ? 'border-l-4 border-[#1C4D8D] border-l-[#1C4D8D] bg-white shadow-[0_2px_10px_rgba(28,77,141,0.14)] ring-1 ring-[#1C4D8D]/20'
                        : 'border-[#CBD8E6] bg-white/85 enabled:hover:border-[#7CA7CF] enabled:hover:bg-white',
                    )}
                  >
                    <span className="flex min-w-0 flex-wrap items-center justify-between gap-2">
                      <span className="flex min-w-0 items-center gap-1.5">
                        <strong className="text-sm font-bold text-[#0F2854]">Câu {i + 1}</strong>
                        {typeof s.maxPoints === 'number' && (
                          <span className="rounded-md bg-[#E7F3FB] px-1.5 py-0.5 text-[11px] font-bold text-[#1C4D8D] tabular-nums">
                            {s.maxPoints.toFixed(1)}đ
                          </span>
                        )}
                      </span>
                      <span
                        className={cn(
                          'inline-flex shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-semibold',
                          state.tone,
                        )}
                      >
                        <state.icon className="size-3 shrink-0" aria-hidden="true" />
                        {state.label}
                      </span>
                    </span>
                    {s.questionTypeName && (
                      <span className="mt-1.5 block max-w-full truncate text-[11px] font-semibold text-[#1C4D8D]">
                        {s.questionTypeName}
                      </span>
                    )}
                    <span
                      className={cn(
                        'mt-0.5 block max-w-full truncate text-xs',
                        s.question.title ? 'font-medium text-[#0F2854]' : 'text-[#5D7591] italic',
                      )}
                    >
                      {s.question.title || 'Chưa có câu hỏi'}
                    </span>
                    {(!isEnglishCourse || Boolean(s.targetCloCode) || Boolean(s.bloomLevel)) && (
                      <span className="mt-2 flex flex-wrap items-center gap-1.5">
                        {!isEnglishCourse && <QuestionDifficultyBadge difficulty={s.difficulty} />}
                        {!isEnglishCourse && s.targetCloCode && (
                          <span className="rounded-md border border-[#D3E1EE] bg-[#F4F8FC] px-1.5 py-0.5 text-[11px] font-medium text-[#33547A]">
                            {s.targetCloCode}
                          </span>
                        )}
                        {!isEnglishCourse && s.bloomLevel && (
                          <span className="rounded-md border border-[#D3E1EE] bg-[#F4F8FC] px-1.5 py-0.5 text-[11px] font-medium text-[#33547A]">
                            {s.bloomLevel}
                          </span>
                        )}
                      </span>
                    )}
                  </button>
                </Fragment>
              )
            })}
          </nav>
          <div
            ref={questionPanelRef}
            role="tabpanel"
            id="author-question-panel"
            aria-labelledby={`author-tab-${index}`}
            className="w-full min-w-0 space-y-3 p-3.5 sm:p-5 md:h-full md:overflow-y-auto md:overscroll-contain"
          >
            {slot ? (
              <PaperQuestionFields
                key={`${index}-${slotVersions[index] ?? 0}`}
                courseId={preparation.courseId}
                courseCode={preparation.courseCode}
                academicProgramCode={effectiveAcademicProgramCode}
                slot={slot}
                index={index}
                clos={activeClos}
                errors={errors}
                busy={blocked}
                onChange={changeQuestion}
                onStep={selectStep}
                onUploading={setUploading}
                onPickFromBank={() => setBank(true)}
                onClear={touched(slot.question) ? () => setClearIndex(index) : undefined}
              />
            ) : (
              <ExamLoadError message="Cấu trúc bộ đề hiện có 0 câu hỏi. Liên hệ Trưởng bộ môn để kiểm tra cấu hình." />
            )}
          </div>
        </div>
      </FormDialog>
      {bank && (
        <DialogScope name={paperCode.trim() || 'Bộ đề đang soạn'}>
          <PaperBankDialog
            courseId={preparation.courseId}
            courseCode={preparation.courseCode}
            paperId={draftId ?? paper?.id}
            sessionId={preparation.sessionId}
            blueprint={blueprint}
            clos={activeClos}
            slots={slots}
            activeSlot={slot}
            questionTypes={questionTypes}
            onClose={() => setBank(false)}
            onApply={fromBank}
          />
        </DialogScope>
      )}
      {replacement && (
        <DialogScope name={paperCode.trim() || 'Bộ đề đang soạn'}>
          <FormDialog
            title="Xác nhận thay câu hỏi"
            spacing="custom"
            eyebrow={paperCode.trim() || 'Bộ đề đang soạn'}
            icon={Replace}
            size="md"
            nested
            onClose={() => setReplacement(undefined)}
            footer={
              <DialogFooter>
                <button
                  type="button"
                  className={ds.outlineButton}
                  onClick={() => setReplacement(undefined)}
                >
                  Giữ câu hiện tại
                </button>
                <button
                  type="button"
                  className={ds.primaryButton}
                  disabled={new Set(replacement.map((p) => p.target)).size !== replacement.length}
                  onClick={() => applyPlan(replacement)}
                >
                  <Replace className="size-4" />
                  Xác nhận thay
                </button>
              </DialogFooter>
            }
          >
            <p className="mb-2 text-sm text-[#1E3A5F]">
              Chọn vị trí cho câu mới. Câu hiện tại chỉ được thay khi bạn xác nhận.
            </p>
            <div className="space-y-2">
              {replacement.map((p, i) => (
                <div
                  key={i}
                  className="min-w-0 rounded-2xl border border-[#9EB7D2] bg-white p-4 shadow-sm"
                >
                  <div className="mb-1 flex items-center justify-between gap-2">
                    <span className={fieldLabelClass()}>Câu hỏi mới</span>
                    {!isEnglishCourse && <QuestionDifficultyBadge difficulty={p.difficulty} />}
                  </div>
                  <p className="mb-[10px] text-sm font-bold wrap-anywhere text-[#0F2854]">
                    {p.question.title}
                  </p>
                  <div className="space-y-1.5">
                    <p className={fieldLabelClass()}>Vị trí trong đề</p>
                    <FilterDropMenu
                      label={`Vị trí nhận câu ${i + 1}`}
                      className="w-full"
                      wrapOptions
                      value={String(p.target)}
                      onChange={(value) =>
                        setReplacement((current) =>
                          current?.map((x, n) => (n === i ? { ...x, target: Number(value) } : x)),
                        )
                      }
                      options={slots.flatMap((s, n) =>
                        (isEnglishCourse || s.difficulty === p.difficulty) &&
                        (!s.questionTypeId ||
                          s.questionTypeId === (p.question.questionTypeId ?? null)) &&
                        (!s.targetCloId || s.targetCloId === (p.question.cloId || null)) &&
                        (isEnglishCourse ||
                          !s.bloomLevel ||
                          s.bloomLevel === p.question.bloomLevel) &&
                        slotMatchesAudio(
                          s,
                          Boolean(p.question.hasAudio || p.question.audioObjectKey),
                        ) &&
                        slotMatchesSubItems(s, p.question.items?.length ?? 0)
                          ? [
                              {
                                value: String(n),
                                label: `Câu ${n + 1}${s.questionTypeName ? ` · ${s.questionTypeName}` : ''}${!isEnglishCourse ? ` · ${DIFFICULTY_LABELS[s.difficulty]}` : ''} · ${touched(s.question) ? 'Đã có nội dung' : 'Trống'}`,
                              },
                            ]
                          : [],
                      )}
                    />
                  </div>
                  {touched(slots[p.target].question) && (
                    <p className="mt-2 rounded-xl border border-[#f3d19a] bg-[#fff8eb] px-3 py-2 text-sm wrap-anywhere text-[#92600c]">
                      Sẽ thay: {slots[p.target].question.title || 'Nội dung đang soạn'}
                    </p>
                  )}
                </div>
              ))}
            </div>
            {new Set(replacement.map((p) => p.target)).size !== replacement.length && (
              <FieldError message="Mỗi câu cần một vị trí khác nhau." />
            )}
          </FormDialog>
        </DialogScope>
      )}
      {ai && (
        <DialogScope name={paperCode.trim() || 'Bộ đề đang soạn'}>
          <FormDialog
            title="AI tạo câu còn thiếu"
            eyebrow={preparation.courseCode}
            icon={Sparkles}
            size="md"
            nested
            busy={busy}
            onClose={() => setAi(false)}
            footer={
              <DialogFooter>
                <button
                  type="button"
                  className={ds.outlineButton}
                  disabled={busy}
                  onClick={() => setAi(false)}
                >
                  Hủy
                </button>
                <button
                  type="button"
                  className={ds.primaryButton}
                  disabled={busy || !aiEligibleRemaining.length}
                  onClick={() => void generate()}
                >
                  <Sparkles className="size-4" />
                  {busy ? 'Đang tạo…' : `Tạo ${aiEligibleRemaining.length} câu hỏi`}
                </button>
              </DialogFooter>
            }
          >
            <section className="mb-3 space-y-3 rounded-2xl border border-[#9EB7D2] bg-white p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-bold text-[#0F2854]">Câu hỏi cần tạo</h3>
                  <p className="mt-1 text-xs text-[#1E3A5F]">
                    {isEnglishCourse
                      ? 'Sinh tự động cho các vị trí trống đủ điều kiện trong khung đề.'
                      : 'Theo độ khó và phạm vi CLO được giao.'}
                  </p>
                </div>
                <span className={ds.infoChip}>{aiEligibleRemaining.length} câu</span>
              </div>
              {!isEnglishCourse && (
                <div className="grid grid-cols-3 gap-2">
                  {difficulties.map((difficulty) => (
                    <div
                      key={difficulty}
                      className={cn(
                        'min-w-0 rounded-xl border px-3 py-2',
                        difficulty === 'easy'
                          ? 'border-[#a9dfc7] bg-[#eaf8f1]'
                          : difficulty === 'medium'
                            ? 'border-[#eed39a] bg-[#fff4df]'
                            : 'border-[#efbdc6] bg-[#fdf0f2]',
                      )}
                    >
                      <QuestionDifficultyBadge difficulty={difficulty} />
                      <p className="mt-1 text-base font-bold text-[#0F2854] tabular-nums">
                        {aiEligibleRemaining.filter((s) => s.difficulty === difficulty).length}{' '}
                        <span className="text-xs font-medium text-[#1E3A5F]">câu</span>
                      </p>
                    </div>
                  ))}
                </div>
              )}
              <p className="border-t border-[#CBD8E6] pt-3 text-xs leading-relaxed text-[#1E3A5F]">
                AI chỉ điền các câu còn trống. Câu đã soạn được giữ nguyên.
                {remaining.length > aiEligibleRemaining.length
                  ? ` (${remaining.length - aiEligibleRemaining.length} vị trí yêu cầu Audio hoặc nhiều câu hỏi con cần soạn thủ công hoặc chọn từ Ngân hàng câu hỏi.)`
                  : ''}
              </p>
            </section>
            <TextareaField
              label="Yêu cầu bổ sung (không bắt buộc)"
              placeholder="Ví dụ: Ưu tiên tình huống thực tế và khả năng giải thích"
              value={aiNotes}
              onChange={(e) => setAiNotes(e.target.value)}
              maxLength={2000}
              disabled={busy}
              rows={2}
              className="min-h-[calc(2lh+1.25rem+2px)]"
            />
            <p className="mt-2 text-xs leading-relaxed text-[#1E3A5F]">
              Rà soát nội dung, đáp án mẫu và barem sau khi AI tạo xong.
            </p>
            {aiError && (
              <div className="mt-3">
                <ExamLoadError message={aiError} />
              </div>
            )}
          </FormDialog>
        </DialogScope>
      )}
      {(confirmClose || clearIndex !== undefined) && (
        <FormDialog
          title={confirmClose ? 'Bỏ thay đổi chưa lưu?' : 'Xóa nội dung câu hỏi?'}
          icon={Trash2}
          size="sm"
          nested
          onClose={() => {
            setConfirmClose(false)
            setClearIndex(undefined)
          }}
          footer={
            <DialogFooter>
              <button
                type="button"
                className={ds.outlineButton}
                onClick={() => {
                  setConfirmClose(false)
                  setClearIndex(undefined)
                }}
              >
                Tiếp tục soạn
              </button>
              <button
                type="button"
                className={ds.dangerButton}
                onClick={() => {
                  if (confirmClose) {
                    if (draftId && !paper?.id) onSaved()
                    onClose()
                  } else if (clearIndex !== undefined) {
                    const clearedTarget = clearIndex
                    setSlots((current) =>
                      current.map((s, i) =>
                        i === clearedTarget
                          ? {
                              ...s,
                              question: {
                                ...emptyQuestion(
                                  isEnglishCourse ? '' : s.targetCloId ?? activeClos[0]?.id ?? '',
                                  {
                                    isEnglishCourse,
                                    archetypeCode: s.archetypeCode,
                                  },
                                ),
                                questionTypeId: s.questionTypeId ?? null,
                                archetypeCode: s.archetypeCode,
                                items:
                                  (s.minSubItems ?? 0) > 0
                                    ? initialSlotItems(s)
                                    : [],
                                bloomLevel: isEnglishCourse
                                  ? 'Understand'
                                  : resolveSlotBloomLevel(s.bloomLevel),
                              },
                              step: 1,
                            }
                          : s,
                      ),
                    )
                    setSlotVersions((current) => ({
                      ...current,
                      [clearedTarget]: (current[clearedTarget] ?? 0) + 1,
                    }))
                    setDirty(true)
                    setClearIndex(undefined)
                    setErrors({})
                  }
                }}
              >
                {confirmClose ? 'Bỏ thay đổi' : 'Xóa nội dung'}
              </button>
            </DialogFooter>
          }
        >
          <p className="text-sm text-[#1E3A5F]">
            {confirmClose
              ? 'Nội dung vừa chỉnh sửa sẽ không được lưu.'
              : 'Toàn bộ nội dung bạn đã soạn cho câu này sẽ bị xóa, bao gồm cả đáp án, tiêu chí chấm và tệp đính kèm. Vị trí và độ khó của câu trong đề vẫn được giữ nguyên.'}
          </p>
        </FormDialog>
      )}
    </>
  )
}
