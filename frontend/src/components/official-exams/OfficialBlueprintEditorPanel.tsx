import {
  buildInteractiveSpeakingBlueprintRubric,
  buildMonologueSpeakingBlueprintRubric,
  buildPenWritingBlueprintRubric,
} from '@/lib/speakingRubricTemplates'
import { rulesError } from '@/lib/paperPresentation'
import { BlueprintSectionRubricEditor } from './BlueprintSectionRubricEditor'
import { SlotRulesEditor } from './SlotRulesEditor'
import type { BlueprintRubricDto, ItemGroupRule, RoleplayRules } from '@/types/mf04V3.types'
import { RefreshButton } from '@/components/common/RefreshButton'
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react'
import {
  AlertCircle,
  AlertTriangle,
  ArrowDownRight,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock3,
  Copy,
  Eye,
  FileCheck2,
  History,
  Layers,
  Lock,
  Mic,
  PenLine,
  Plus,
  Save,
  Sparkles,
  Trash2,
} from 'lucide-react'
import { EmptyState } from '@/components/common/EmptyState'
import { fieldLabelClass } from '@/components/common/formFieldClasses'
import { LoadingState } from '@/components/common/LoadingState'
import { toast } from '@/components/common/toastStore'
import { FormDialog } from '@/design/overlays'
import { ds } from '@/design/system'
import { SectionHeader } from '@/design/ui'
import {
  DIFFICULTY_LABELS,
  formatSectionHeading,
  preparationDate,
  preparationError,
} from '@/lib/examPreparation'
import {
  ARCHETYPE_ACCENT_BORDER_CLASSES,
  ARCHETYPE_BADGE_CLASSES,
  ARCHETYPE_DOT_CLASSES,
  getArchetypeMeta,
  getDefaultGradingMode,
  getDefaultGradingModeForQuestionType,
  getGradingModeMeta,
  isEnglishCourseCode,
  isGradingModeAllowed,
  normalizeQuestionArchetype,
  normalizeSlotGradingMode,
  requiresMandatoryVoiceOnly,
} from '@/lib/mf04V4Archetypes'
import { userMessage } from '@/lib/userMessage'
import { cn } from '@/lib/utils'
import { courseCloService } from '@/services/courseClo.service'
import { courseQuestionTypeService } from '@/services/courseQuestionType.service'
import { examPreparationService } from '@/services/examPreparation.service'
import { officialBlueprintService } from '@/services/officialBlueprint.service'
import {
  SamplePaperCreateDialog,
  SamplePaperViewerDialog,
} from '@/components/official-exams/SamplePaperDialogs'
import type { CourseClo } from '@/types/courseClo.types'
import type { ExamPaper } from '@/types/examPreparation.types'
import type {
  BlueprintInputMode,
  CourseQuestionTypeDto,
  OfficialBlueprintDto,
  OfficialBlueprintSectionInput,
  OfficialBlueprintSlotDto,
  OfficialBlueprintSlotInput,
  OfficialBlueprintVersionSummaryDto,
  QuestionArchetype,
  SlotGradingMode,
} from '@/types/mf04V3.types'
import type { BloomLevel, QuestionDifficulty } from '@/types/rubric.types'

interface OfficialBlueprintEditorPanelProps {
  courseId: string
  courseCode: string
  academicProgramCode?: string | null
  onOpenQuestionTypesTab?: () => void
  onChanged?: () => void
  onDirtyChange?: (dirty: boolean) => void
}

interface EditableSlot {
  localId: string
  questionTypeId: string
  cloId: string
  difficulty: QuestionDifficulty
  bloomLevel: BloomLevel | ''
  maxPoints: string
  inputMode: BlueprintInputMode
  transcriptBufferSeconds: string
  hasFollowUp: boolean
  maxFollowUpQuestions: string
  durationSeconds: string
  prepSeconds: string
  itemGroups?: ItemGroupRule[]
  roleplayRules?: RoleplayRules | null
  minSubItems: string
  maxSubItems: string
  contextSourceLocalId: string
  gradingMode: SlotGradingMode
  useAudioStimulus: boolean
  maxReRecordings: string
  allowRecordingPlayback: boolean
  maxAudioPlays: string
  allowNotepad: boolean
  keepStimulusVisible: boolean
  scoringRuleNotes: string
  authoringGuidelineNotes: string
  rubric: BlueprintRubricDto | null
}

interface EditableSection {
  localId: string
  title: string
  description: string
  scoringRuleNotes: string
  authoringGuidelineNotes: string
  rubric: BlueprintRubricDto | null
  durationMinutes: string
  hasStrictSlotTimers: boolean
  allowSlotCarryOver: boolean
  slots: EditableSlot[]
}

interface BlueprintValidationIssue {
  message: string
  sectionId?: string
  slotId?: string
  fieldId?: string
}

const BLOOM_LEVELS: BloomLevel[] = [
  'Remember',
  'Understand',
  'Apply',
  'Analyze',
  'Evaluate',
  'Create',
]

const DIFFICULTIES: Array<{ value: QuestionDifficulty; label: string }> = [
  { value: 'easy', label: 'Dễ' },
  { value: 'medium', label: 'Trung bình' },
  { value: 'hard', label: 'Khó' },
]

function CollapsibleDetails({
  defaultOpen,
  className,
  children,
}: {
  defaultOpen: boolean
  className?: string
  children: ReactNode
}) {
  const [open, setOpen] = useState(defaultOpen)
  const [prevDefaultOpen, setPrevDefaultOpen] = useState(defaultOpen)
  if (defaultOpen !== prevDefaultOpen) {
    setPrevDefaultOpen(defaultOpen)
    if (defaultOpen) setOpen(true)
  }
  return (
    <details
      className={className}
      open={open}
      onToggle={(event) => {
        setOpen(event.currentTarget.open)
      }}
    >
      {children}
    </details>
  )
}

function makeId(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}-${crypto.randomUUID()}`
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
}

function createEmptySlot(
  defaultQuestionTypeId = '',
  maxPoints = 2.5,
  archetype: QuestionArchetype = 'ORAL_STANDARD',
  questionTypeCode?: string | null,
  courseCode?: string | null,
): EditableSlot {
  const isEnglish = isEnglishCourseCode(courseCode)
  const meta = getArchetypeMeta(archetype)
  const gradingMode = getDefaultGradingModeForQuestionType(archetype, questionTypeCode, courseCode)
  const normalizedCode = questionTypeCode?.trim().toUpperCase() ?? ''
  const defaultMinSub =
    normalizedCode === 'READING_MULTI_ORAL'
      ? 3
      : normalizedCode === 'LISTENING_SPEAKING'
        ? 5
        : normalizedCode === 'AUDIO_QA'
          ? 2
          : meta.defaultMinSubItems
  const defaultMaxSub =
    normalizedCode === 'READING_MULTI_ORAL'
      ? 3
      : normalizedCode === 'LISTENING_SPEAKING'
        ? 5
        : normalizedCode === 'AUDIO_QA'
          ? 2
          : meta.defaultMaxSubItems
  const defaultHasFollowUp = archetype === 'AI_ROLEPLAY'
  return {
    localId: makeId('slot'),
    questionTypeId: defaultQuestionTypeId,
    cloId: '',
    difficulty: 'medium',
    bloomLevel: isEnglish ? '' : 'Apply',
    maxPoints: maxPoints.toFixed(2),
    inputMode: 'VoiceOnly',
    transcriptBufferSeconds: '60',
    hasFollowUp: defaultHasFollowUp,
    maxFollowUpQuestions: meta.forbidsFollowUp ? '0' : '2',
    durationSeconds: '',
    prepSeconds: '',
    itemGroups:
      archetype === 'ORAL_CLOZE_READ_ALOUD' ? [clozeGroup(1, defaultMinSub)] : normalizedCode === 'LISTENING_SPEAKING'
        ? [
            { code: 'LISTEN', label: 'Listening', count: 3, weight: 1 },
            { code: 'BOTH', label: 'Reading and Listening', count: 2, weight: 2 },
          ]
        : [],
    roleplayRules: archetype === 'AI_ROLEPLAY' ? { minCues: 2, maxCues: 5 } : null,
    minSubItems: String(defaultMinSub),
    maxSubItems: String(defaultMaxSub),
    contextSourceLocalId: '',
    gradingMode,
    useAudioStimulus: normalizedCode === 'LISTENING_SPEAKING',
    maxReRecordings: archetype === 'TEXT_WRITING' || archetype === 'AI_ROLEPLAY' ? '0' : '1',
    allowRecordingPlayback: archetype !== 'TEXT_WRITING',
    maxAudioPlays: '2',
    allowNotepad: normalizedCode === 'LISTENING_SPEAKING',
    keepStimulusVisible: meta.defaultKeepStimulusVisible,
    scoringRuleNotes: '',
    authoringGuidelineNotes: '',
    rubric: null,
  }
}

function createEmptySection(
  orderIndex: number,
  defaultQuestionTypeId = '',
  archetype: QuestionArchetype = 'ORAL_STANDARD',
  questionTypeCode?: string | null,
  courseCode?: string | null,
): EditableSection {
  return {
    localId: makeId('sec'),
    title: '',
    description: '',
    scoringRuleNotes: '',
    authoringGuidelineNotes: '',
    rubric: null,
    durationMinutes: '10',
    hasStrictSlotTimers: false,
    allowSlotCarryOver: false,
    slots: [
      createEmptySlot(
        defaultQuestionTypeId,
        orderIndex === 1 ? 10 : 2.5,
        archetype,
        questionTypeCode,
        courseCode,
      ),
    ],
  }
}

function pruneInvalidContextSources(sections: EditableSection[]): EditableSection[] {
  const seenIds = new Set<string>()
  return sections.map((sec) => ({
    ...sec,
    slots: sec.slots.map((slot) => {
      const validSource =
        slot.contextSourceLocalId && seenIds.has(slot.contextSourceLocalId)
          ? slot.contextSourceLocalId
          : ''
      seenIds.add(slot.localId)
      return validSource === slot.contextSourceLocalId
        ? slot
        : { ...slot, contextSourceLocalId: validSource }
    }),
  }))
}

function mapBlueprintToSections(
  blueprint: OfficialBlueprintDto,
  qtLookup: ReadonlyMap<string, CourseQuestionTypeDto>,
): EditableSection[] {
  if (!blueprint.sections || blueprint.sections.length === 0) {
    return [createEmptySection(1)]
  }
  const sortedSections = [...blueprint.sections].sort((a, b) => a.orderIndex - b.orderIndex)
  const idToLocalId = new Map<string, string>()
  const globalIdxToLocalId = new Map<number, string>()
  const assignedLocalIds = new Map<OfficialBlueprintSlotDto, string>()

  for (const sec of sortedSections) {
    const sortedSlots = [...sec.slots].sort((a, b) => a.slotOrderInSection - b.slotOrderInSection)
    for (const slot of sortedSlots) {
      const localId = slot.id || makeId('slot')
      assignedLocalIds.set(slot, localId)
      if (slot.id) idToLocalId.set(slot.id, localId)
      if (slot.globalOrderIndex > 0) globalIdxToLocalId.set(slot.globalOrderIndex, localId)
    }
  }

  return pruneInvalidContextSources(
    sortedSections.map((sec) => {
      return {
        localId: sec.id || makeId('sec'),
        title: sec.title,
        description: sec.description ?? '',
        scoringRuleNotes: sec.scoringRuleNotes ?? '',
        authoringGuidelineNotes: sec.authoringGuidelineNotes ?? '',
        rubric: sec.rubric ? structuredClone(sec.rubric) : null,
        durationMinutes: String(sec.durationMinutes),
        hasStrictSlotTimers: Boolean(sec.hasStrictSlotTimers),
        allowSlotCarryOver: Boolean(sec.hasStrictSlotTimers && sec.allowSlotCarryOver),
        slots: [...sec.slots]
          .sort((a, b) => a.slotOrderInSection - b.slotOrderInSection)
          .map((slot) => {
            const qt = qtLookup.get(slot.questionTypeId)
            const archetype = normalizeQuestionArchetype(slot.archetypeCode ?? qt?.archetypeCode)
            const meta = getArchetypeMeta(archetype)
            const gradingMode = normalizeSlotGradingMode(slot.gradingMode, archetype)
            const resolvedSourceLocalId =
              (slot.contextSourceSlotId ? idToLocalId.get(slot.contextSourceSlotId) : undefined) ??
              (slot.contextSourceGlobalOrderIndex != null
                ? globalIdxToLocalId.get(slot.contextSourceGlobalOrderIndex)
                : undefined) ??
              ''
            const minSub = slot.minSubItems ?? meta.defaultMinSubItems
            const maxSub = Math.max(minSub, slot.maxSubItems ?? meta.defaultMaxSubItems)
            const resolvedGradingMode = isGradingModeAllowed(archetype, gradingMode)
              ? gradingMode
              : getDefaultGradingMode(archetype)
            const forceVoiceOnly =
              archetype === 'TEXT_WRITING' ||
              requiresMandatoryVoiceOnly(archetype, resolvedGradingMode)
            return {
              localId: assignedLocalIds.get(slot) ?? makeId('slot'),
              questionTypeId: slot.questionTypeId,
              cloId: slot.cloId ?? '',
              difficulty: slot.difficulty,
              bloomLevel: slot.bloomLevel ?? '',
              maxPoints: Number(slot.maxPoints).toFixed(2),
              inputMode: forceVoiceOnly ? 'VoiceOnly' : slot.inputMode,
              transcriptBufferSeconds:
                !forceVoiceOnly && slot.inputMode === 'VoiceWithTranscriptEdit'
                  ? String(slot.transcriptBufferSeconds ?? 60)
                  : '60',
              hasFollowUp: meta.forbidsFollowUp ? false : slot.hasFollowUp,
              maxFollowUpQuestions: meta.forbidsFollowUp
                ? '0'
                : slot.hasFollowUp
                  ? String(slot.maxFollowUpQuestions || 2)
                  : '2',
              durationSeconds:
                sec.hasStrictSlotTimers && slot.durationSeconds != null
                  ? String(slot.durationSeconds)
                  : '',
              prepSeconds: '',
              itemGroups: slot.itemGroups ?? [], roleplayRules: slot.roleplayRules,
              minSubItems: String(minSub),
              maxSubItems: String(maxSub),
              contextSourceLocalId: meta.requiresContextSource ? resolvedSourceLocalId : '',
              gradingMode: resolvedGradingMode,
              useAudioStimulus: meta.supportsAudioStimulus && slot.maxAudioPlays != null,
              maxReRecordings:
                archetype === 'TEXT_WRITING' || archetype === 'AI_ROLEPLAY'
                  ? '0'
                  : String(slot.maxReRecordings ?? 1),
              allowRecordingPlayback:
                archetype === 'TEXT_WRITING' ? false : (slot.allowRecordingPlayback ?? true),
              maxAudioPlays: slot.maxAudioPlays != null ? String(slot.maxAudioPlays) : '2',
              allowNotepad: meta.supportsNotepad && Boolean(slot.allowNotepad),
              keepStimulusVisible: meta.supportsKeepStimulusVisible
                ? slot.keepStimulusVisible !== false
                : meta.defaultKeepStimulusVisible,
              scoringRuleNotes: slot.scoringRuleNotes ?? '',
              authoringGuidelineNotes: slot.authoringGuidelineNotes ?? '',
              rubric: slot.rubric ? structuredClone(slot.rubric) : null,
            }
          }),
      }
    }),
  )
}

function resolveContextSourceLabel(
  blueprint: OfficialBlueprintDto,
  slot: OfficialBlueprintSlotDto,
): string | null {
  if (slot.contextSourceGlobalOrderIndex == null && !slot.contextSourceSlotId) return null
  for (const sec of blueprint.sections) {
    for (const candidate of sec.slots) {
      if (
        (slot.contextSourceSlotId && candidate.id === slot.contextSourceSlotId) ||
        (slot.contextSourceGlobalOrderIndex != null &&
          candidate.globalOrderIndex === slot.contextSourceGlobalOrderIndex)
      ) {
        return `Phần ${sec.orderIndex} · Vị trí ${candidate.slotOrderInSection}`
      }
    }
  }
  return slot.contextSourceGlobalOrderIndex != null
    ? `Câu ${slot.contextSourceGlobalOrderIndex}`
    : null
}

export function OfficialBlueprintEditorPanel({
  courseId,
  courseCode,
  academicProgramCode,
  onOpenQuestionTypesTab,
  onChanged,
  onDirtyChange,
}: OfficialBlueprintEditorPanelProps) {
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [activeBlueprint, setActiveBlueprint] = useState<OfficialBlueprintDto | null>(null)
  const isEnglishCourse = isEnglishCourseCode(
    courseCode,
    activeBlueprint?.academicProgramCode ?? academicProgramCode,
  )
  const [versions, setVersions] = useState<OfficialBlueprintVersionSummaryDto[]>([])
  const [questionTypes, setQuestionTypes] = useState<CourseQuestionTypeDto[]>([])
  const [clos, setClos] = useState<CourseClo[]>([])

  const [name, setName] = useState(`Khung đề thi vấn đáp chính thức ${courseCode}`)
  const [sections, setSections] = useState<EditableSection[]>([])
  const [hasEditedPoints, setHasEditedPoints] = useState(false)
  const [showPercent, setShowPercent] = useState(false)
  const [percentDrafts, setPercentDrafts] = useState<Record<string, string>>({})
  const [validationError, setValidationError] = useState('')
  const [validationIssue, setValidationIssue] = useState<BlueprintValidationIssue | null>(null)
  const [activeSectionId, setActiveSectionId] = useState('')
  const [showAllSections, setShowAllSections] = useState(false)
  const [saveNotice, setSaveNotice] = useState('')
  const [saving, setSaving] = useState(false)
  const [baselineSnapshot, setBaselineSnapshot] = useState('')
  const [pendingDiscardAction, setPendingDiscardAction] = useState<(() => void) | null>(null)
  const [clozeDrafts, setClozeDrafts] = useState<
    Record<string, { passageCount?: string; count?: string }>
  >({})
  const savePendingRef = useRef(false)
  const sectionNodeRefs = useRef<Record<string, HTMLDivElement | null>>({})
  const focusTimerRef = useRef<number | null>(null)

  const [historyOpen, setHistoryOpen] = useState(false)
  const [previewVersion, setPreviewVersion] = useState<OfficialBlueprintDto | null>(null)
  const [previewLoading, setPreviewLoading] = useState(false)
  const [activatingVersionId, setActivatingVersionId] = useState<string | null>(null)
  const [loadingIntoEditorId, setLoadingIntoEditorId] = useState<string | null>(null)
  const [coursePapers, setCoursePapers] = useState<ExamPaper[]>([])
  const [sampleDialog, setSampleDialog] = useState<'create' | 'view' | 'edit' | null>(null)
  const [allQuestionTypes, setAllQuestionTypes] = useState<CourseQuestionTypeDto[]>([])
  const [allClos, setAllClos] = useState<CourseClo[]>([])
  const isMountedRef = useRef(true)
  const loadEpochRef = useRef(0)
  const loadControllerRef = useRef<AbortController | null>(null)
  const previewEpochRef = useRef(0)
  const previewControllerRef = useRef<AbortController | null>(null)

  const load = useCallback(
    async (externalSignal?: AbortSignal) => {
      if (!isMountedRef.current) return
      loadControllerRef.current?.abort()
      const controller = new AbortController()
      loadControllerRef.current = controller
      const onExternalAbort = () => controller.abort()
      if (externalSignal) {
        if (externalSignal.aborted) {
          controller.abort()
          return
        }
        externalSignal.addEventListener('abort', onExternalAbort, { once: true })
      }
      const epoch = ++loadEpochRef.current
      setLoading(true)
      setError('')
      try {
        const [bpRes, versionList, qtList, cloList, paperList] = await Promise.all([
          officialBlueprintService.getActive(courseId, controller.signal),
          officialBlueprintService.listVersions(courseId, controller.signal),
          courseQuestionTypeService.list(courseId, true, controller.signal),
          courseCloService.list(courseId),
          Promise.resolve(
            examPreparationService.papers?.(courseId, undefined, controller.signal),
          ).catch(() => [] as ExamPaper[]),
        ])
        if (!isMountedRef.current || controller.signal.aborted || epoch !== loadEpochRef.current) return

        const activeQts = qtList.filter((item) => item.isActive)
        const activeClos = cloList.filter((item) => item.isActive)
        setCoursePapers(Array.isArray(paperList) ? paperList : [])
        setAllQuestionTypes(qtList)
        setAllClos(cloList)
        setQuestionTypes(activeQts)
        setClos(activeClos)
        setVersions(versionList)
        setActiveBlueprint(bpRes.hasBlueprint ? bpRes.blueprint : null)
        setPercentDrafts({})
        setClozeDrafts({})
        setHasEditedPoints(false)
        setValidationError('')
        setValidationIssue(null)

        if (bpRes.hasBlueprint && bpRes.blueprint) {
          const qtLookup = new Map(qtList.map((item) => [item.id, item]))
          const mappedSections = mapBlueprintToSections(bpRes.blueprint, qtLookup)
          setName(bpRes.blueprint.name)
          setSections(mappedSections)
          setBaselineSnapshot(
            JSON.stringify({ name: bpRes.blueprint.name, sections: mappedSections }),
          )
          setActiveSectionId((prev) =>
            mappedSections.some((sec) => sec.localId === prev)
              ? prev
              : (mappedSections[0]?.localId ?? ''),
          )
        } else {
          const defaultQt = activeQts[0]?.id ?? ''
          const defaultArch = normalizeQuestionArchetype(activeQts[0]?.archetypeCode)
          const initialSec = createEmptySection(
            1,
            defaultQt,
            defaultArch,
            activeQts[0]?.code,
            courseCode,
          )
          const defaultName = `Khung đề thi vấn đáp chính thức ${courseCode}`
          setName(defaultName)
          setSections([initialSec])
          setBaselineSnapshot(JSON.stringify({ name: defaultName, sections: [initialSec] }))
          setActiveSectionId(initialSec.localId)
        }
      } catch (err) {
        if (isMountedRef.current && !controller.signal.aborted && epoch === loadEpochRef.current) {
          setError(userMessage(err, 'Không tải được Khung đề thi thật của môn học.'))
        }
      } finally {
        externalSignal?.removeEventListener('abort', onExternalAbort)
        if (isMountedRef.current && !controller.signal.aborted && epoch === loadEpochRef.current) {
          setLoading(false)
        }
      }
    },
    [courseCode, courseId],
  )

  const currentSnapshot = useMemo(() => JSON.stringify({ name, sections }), [name, sections])
  const isDirty = Boolean(baselineSnapshot) && currentSnapshot !== baselineSnapshot

  useEffect(() => {
    onDirtyChange?.(isDirty)
  }, [isDirty, onDirtyChange])

  useEffect(
    () => () => {
      onDirtyChange?.(false)
    },
    [onDirtyChange],
  )

  useEffect(() => {
    if (!isDirty) return
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault()
      event.returnValue = ''
    }
    window.addEventListener('beforeunload', onBeforeUnload)
    return () => window.removeEventListener('beforeunload', onBeforeUnload)
  }, [isDirty])

  function runWithDirtyGuard(action: () => void) {
    if (!isDirty) {
      action()
      return
    }
    setPendingDiscardAction(() => action)
  }

  useEffect(() => {
    isMountedRef.current = true
    const controller = new AbortController()
    const timer = window.setTimeout(() => {
      void load(controller.signal)
    }, 0)
    return () => {
      isMountedRef.current = false
      window.clearTimeout(timer)
      controller.abort()
      loadControllerRef.current?.abort()
      previewControllerRef.current?.abort()
    }
  }, [load])

  const allQuestionTypesMap = useMemo(
    () => new Map(allQuestionTypes.map((qt) => [qt.id, qt])),
    [allQuestionTypes],
  )

  const flatSlots = useMemo(() => {
    const rows: Array<{
      localId: string
      sectionIndex: number
      slotIndex: number
      globalOrderIndex: number
      questionTypeName: string
      archetype: QuestionArchetype
    }> = []
    let globalOrderIndex = 0
    sections.forEach((sec, sectionIndex) => {
      sec.slots.forEach((slot, slotIndex) => {
        globalOrderIndex += 1
        const qt = allQuestionTypesMap.get(slot.questionTypeId)
        rows.push({
          localId: slot.localId,
          sectionIndex,
          slotIndex,
          globalOrderIndex,
          questionTypeName: qt?.name ?? 'Chưa chọn loại',
          archetype: normalizeQuestionArchetype(qt?.archetypeCode),
        })
      })
    })
    return rows
  }, [sections, allQuestionTypesMap])

  const slotGlobalOrderMap = useMemo(
    () => new Map(flatSlots.map((item) => [item.localId, item.globalOrderIndex])),
    [flatSlots],
  )

  const summary = useMemo(() => {
    let totalCents = 0
    let allSlotsPositive = true
    let totalQuestions = 0
    let totalDuration = 0
    for (const sec of sections) {
      const dur = Number(sec.durationMinutes)
      if (Number.isFinite(dur) && dur > 0) totalDuration += dur
      for (const slot of sec.slots) {
        totalQuestions += 1
        const pts = Number(slot.maxPoints)
        const cents = Number.isFinite(pts) ? Math.round(pts * 100) : NaN
        if (!Number.isFinite(cents) || cents <= 0 || cents > 1000) {
          allSlotsPositive = false
        }
        if (Number.isFinite(cents)) totalCents += cents
      }
    }
    const roundedPoints = totalCents / 100
    const pointsDiffCents = totalCents - 1000
    const isPointsExact = totalQuestions > 0 && allSlotsPositive && totalCents === 1000
    const isQuestionsValid = totalQuestions >= 1 && totalQuestions <= 20
    const isDurationValid = totalDuration >= 1 && totalDuration <= 180
    return {
      totalPoints: roundedPoints,
      totalCents,
      pointsDiffCents,
      isPointsExact,
      totalQuestions,
      totalDuration,
      isQuestionsValid,
      isDurationValid,
    }
  }, [sections])

  const hasPointsMismatch = !summary.isPointsExact
  const pointsDeltaAbs = Math.abs(summary.pointsDiffCents) / 100
  const pointsDeltaText =
    summary.pointsDiffCents > 0
      ? showPercent
        ? `Dư ${(pointsDeltaAbs * 10).toFixed(1)}%`
        : `Dư ${pointsDeltaAbs.toFixed(2)} đ`
      : showPercent
        ? `Thiếu ${(pointsDeltaAbs * 10).toFixed(1)}%`
        : `Thiếu ${pointsDeltaAbs.toFixed(2)} đ`

  function distributePointsEvenly() {
    if (sections.reduce((acc, sec) => acc + sec.slots.length, 0) <= 0) return
    clearValidation()
    setSaveNotice('')
    setPercentDrafts({})
    setHasEditedPoints(true)
    setSections((current) => {
      const totalSlots = current.reduce((acc, sec) => acc + sec.slots.length, 0)
      if (totalSlots <= 0) return current
      const baseCents = Math.floor(1000 / totalSlots)
      const remainder = 1000 % totalSlots
      let cursor = 0
      return current.map((sec) => ({
        ...sec,
        slots: sec.slots.map((slot) => {
          const cents = baseCents + (cursor < remainder ? 1 : 0)
          cursor += 1
          return { ...slot, maxPoints: (cents / 100).toFixed(2) }
        }),
      }))
    })
    toast.success('Đã chia đều trọng số điểm toàn Khung đề về đúng 10.00 điểm.')
  }

  function focusFirstPointField() {
    const invalidSlot = sections
      .flatMap((sec) => sec.slots.map((slot) => ({ sec, slot })))
      .find(({ slot }) => {
        const parsed = Number(slot.maxPoints)
        const cents = Number.isFinite(parsed) ? Math.round(parsed * 100) : NaN
        return !Number.isFinite(cents) || cents <= 0 || cents > 1000
      })
    const targetSec = invalidSlot?.sec ?? sections[0]
    const targetSlot = invalidSlot?.slot ?? targetSec?.slots[0]
    if (!targetSec || !targetSlot) return
    focusIssueTarget({
      message: '',
      sectionId: targetSec.localId,
      slotId: targetSlot.localId,
      fieldId: `slot-pts-${targetSlot.localId}`,
    })
  }

  function clearValidation() {
    setValidationError('')
    setValidationIssue(null)
  }

  useEffect(
    () => () => {
      if (focusTimerRef.current !== null) {
        window.clearTimeout(focusTimerRef.current)
        focusTimerRef.current = null
      }
    },
    [],
  )

  function focusIssueTarget(issue: BlueprintValidationIssue) {
    if (issue.sectionId) {
      setActiveSectionId(issue.sectionId)
    }
    if (focusTimerRef.current !== null) {
      window.clearTimeout(focusTimerRef.current)
    }
    focusTimerRef.current = window.setTimeout(() => {
      focusTimerRef.current = null
      const targetEl =
        (issue.fieldId ? document.getElementById(issue.fieldId) : null) ??
        (issue.sectionId ? sectionNodeRefs.current[issue.sectionId] : null)
      if (!targetEl) return
      if (typeof targetEl.scrollIntoView === 'function') {
        targetEl.scrollIntoView({ behavior: 'smooth', block: 'center' })
      }
      if (
        targetEl instanceof HTMLInputElement ||
        targetEl instanceof HTMLSelectElement ||
        targetEl instanceof HTMLTextAreaElement ||
        targetEl instanceof HTMLButtonElement
      ) {
        targetEl.focus({ preventScroll: true })
      }
    }, 40)
  }

  function reportValidationIssue(issue: BlueprintValidationIssue) {
    const cleanMessage = issue.message.replace(/\s*\(Slot\)/gi, '')
    const normalizedIssue: BlueprintValidationIssue = { ...issue, message: cleanMessage }
    setValidationError(cleanMessage)
    setValidationIssue(normalizedIssue)
    focusIssueTarget(normalizedIssue)
  }

  const resolvedActiveSectionId = sections.some((s) => s.localId === activeSectionId)
    ? activeSectionId
    : (sections[0]?.localId ?? '')

  function selectSection(secId: string) {
    setActiveSectionId(secId)
    if (showAllSections) {
      window.setTimeout(() => {
        const el = sectionNodeRefs.current[secId]
        if (el && typeof el.scrollIntoView === 'function') {
          el.scrollIntoView({ behavior: 'smooth', block: 'start' })
        }
      }, 30)
    }
  }

  function moveSection(secId: string, direction: -1 | 1) {
    clearValidation()
    setSaveNotice('')
    setSections((current) => {
      const idx = current.findIndex((sec) => sec.localId === secId)
      const target = idx + direction
      if (idx < 0 || target < 0 || target >= current.length) return current
      const next = [...current]
      const [moved] = next.splice(idx, 1)
      next.splice(target, 0, moved)
      return pruneInvalidContextSources(next)
    })
  }

  function rebalanceNewDraftPoints(nextSections: EditableSection[]): EditableSection[] {
    if (activeBlueprint || hasEditedPoints) return nextSections
    const totalSlots = nextSections.reduce((acc, sec) => acc + sec.slots.length, 0)
    if (totalSlots <= 0) return nextSections
    const baseCents = Math.floor(1000 / totalSlots)
    const remainder = 1000 % totalSlots
    let cursor = 0
    return nextSections.map((sec) => ({
      ...sec,
      slots: sec.slots.map((slot) => {
        const cents = baseCents + (cursor < remainder ? 1 : 0)
        cursor += 1
        return { ...slot, maxPoints: (cents / 100).toFixed(2) }
      }),
    }))
  }

  function updateSection(secId: string, updater: (section: EditableSection) => EditableSection) {
    clearValidation()
    setSaveNotice('')
    setSections((current) =>
      pruneInvalidContextSources(
        current.map((sec) => (sec.localId === secId ? updater(sec) : sec)),
      ),
    )
  }

  function hasTitleError(section: EditableSection) {
    return (
      (section.title.length > 0 && !section.title.trim()) ||
      section.title.trim().length > 150 ||
      validationIssue?.fieldId === `sec-title-${section.localId}`
    )
  }

  function renameSection(secId: string, title: string) {
    updateSection(secId, (section) => ({ ...section, title }))
  }

  function addSection() {
    if (summary.totalQuestions >= 20) return
    clearValidation()
    setSaveNotice('')
    const defaultQt = questionTypes[0]?.id ?? ''
    const defaultArch = normalizeQuestionArchetype(questionTypes[0]?.archetypeCode)
    const remainingCents = 1000 - summary.totalCents
    const suggestedPoints =
      remainingCents >= 1 && remainingCents <= 1000 ? remainingCents / 100 : 2.5
    const created = createEmptySection(
      sections.length + 1,
      defaultQt,
      defaultArch,
      questionTypes[0]?.code,
      courseCode,
    )
    created.slots[0].maxPoints = suggestedPoints.toFixed(2)
    setSections((current) => {
      const currentSlots = current.reduce((acc, sec) => acc + sec.slots.length, 0)
      if (currentSlots >= 20) return current
      return rebalanceNewDraftPoints([...current, created])
    })
    setActiveSectionId(created.localId)
  }

  function removeSection(secId: string) {
    clearValidation()
    setSaveNotice('')
    if (sections.length <= 1) return
    const idx = sections.findIndex((sec) => sec.localId === secId)
    const filtered = sections.filter((sec) => sec.localId !== secId)
    const nextActive =
      secId === resolvedActiveSectionId && filtered.length > 0
        ? filtered[Math.min(idx, filtered.length - 1)].localId
        : null
    setSections(rebalanceNewDraftPoints(pruneInvalidContextSources(filtered)))
    if (nextActive) {
      setActiveSectionId(nextActive)
    }
  }

  function addSlot(secId: string) {
    if (summary.totalQuestions >= 20) return
    clearValidation()
    setSaveNotice('')
    const defaultQt = questionTypes[0]?.id ?? ''
    const defaultArch = normalizeQuestionArchetype(questionTypes[0]?.archetypeCode)
    const remainingCents = 1000 - summary.totalCents
    const suggestedPoints =
      remainingCents >= 1 && remainingCents <= 1000 ? remainingCents / 100 : 2.0
    setSections((current) => {
      const currentSlots = current.reduce((acc, sec) => acc + sec.slots.length, 0)
      if (currentSlots >= 20) return current
      return rebalanceNewDraftPoints(
        current.map((sec) => {
          if (sec.localId !== secId) return sec
          const newSlot = createEmptySlot(
            defaultQt,
            suggestedPoints,
            defaultArch,
            questionTypes[0]?.code,
            courseCode,
          )
          return { ...sec, slots: [...sec.slots, newSlot] }
        }),
      )
    })
  }

  function duplicateSlot(secId: string, slotId: string) {
    if (summary.totalQuestions >= 20) return
    clearValidation()
    setSaveNotice('')
    setSections((current) => {
      const currentSlots = current.reduce((acc, sec) => acc + sec.slots.length, 0)
      if (currentSlots >= 20) return current
      return rebalanceNewDraftPoints(
        current.map((sec) => {
          if (sec.localId !== secId) return sec
          const idx = sec.slots.findIndex((s) => s.localId === slotId)
          if (idx < 0) return sec
          const source = sec.slots[idx]
          const cloned: EditableSlot = {
            ...source,
            localId: makeId('slot'),
            rubric: source.rubric ? structuredClone(source.rubric) : null,
          }
          const nextSlots = [...sec.slots.slice(0, idx + 1), cloned, ...sec.slots.slice(idx + 1)]
          return { ...sec, slots: nextSlots }
        }),
      )
    })
  }

  function removeSlot(secId: string, slotId: string) {
    clearValidation()
    setSaveNotice('')
    setPercentDrafts((prev) => {
      if (!(slotId in prev)) return prev
      const next = { ...prev }
      delete next[slotId]
      return next
    })
    setSections((current) =>
      rebalanceNewDraftPoints(
        pruneInvalidContextSources(
          current.map((sec) => {
            if (sec.localId !== secId || sec.slots.length <= 1) return sec
            const nextSlots = sec.slots.filter((s) => s.localId !== slotId)
            return {
              ...sec,
              allowSlotCarryOver: false,
              slots: nextSlots,
            }
          }),
        ),
      ),
    )
  }

  function updateSlot<K extends keyof EditableSlot>(
    secId: string,
    slotId: string,
    key: K,
    value: EditableSlot[K],
  ) {
    clearValidation()
    setSaveNotice('')
    updateSection(secId, (sec) => {
      return {
      ...sec,
      slots: sec.slots.map((slot) => {
        if (slot.localId !== slotId) return slot
        const next: EditableSlot = { ...slot, [key]: value }
        if (key === 'itemGroups' && next.itemGroups?.length) {
          next.minSubItems = next.maxSubItems = String(next.itemGroups.reduce((sum,g)=>sum+g.count,0))
        }
        if (key === 'questionTypeId') {
          next.itemGroups = []
          next.roleplayRules = null
          const prevQt = allQuestionTypesMap.get(slot.questionTypeId)
          const prevArchetype = normalizeQuestionArchetype(prevQt?.archetypeCode)
          const qt = allQuestionTypesMap.get(String(value))
          const archetype = normalizeQuestionArchetype(qt?.archetypeCode)
          const meta = getArchetypeMeta(archetype)
          const qtCode = qt?.code?.trim().toUpperCase() ?? ''
          const nextGradingMode = getDefaultGradingModeForQuestionType(
            archetype,
            qt?.code,
            courseCode,
          )
          next.gradingMode = nextGradingMode
          next.prepSeconds = ''

          if (meta.requiresContextSource) {
            const currentOrder = slotGlobalOrderMap.get(slotId) ?? Number.MAX_SAFE_INTEGER
            const priorWriting = [...flatSlots]
              .reverse()
              .find(
                (candidate) =>
                  candidate.globalOrderIndex < currentOrder &&
                  candidate.archetype === 'TEXT_WRITING',
              )
            if (!next.contextSourceLocalId && priorWriting) {
              next.contextSourceLocalId = priorWriting.localId
            }
          } else {
            next.contextSourceLocalId = ''
          }

          if (
            archetype === 'TEXT_WRITING' ||
            requiresMandatoryVoiceOnly(archetype, nextGradingMode)
          ) {
            next.inputMode = 'VoiceOnly'
          }

          if (meta.forbidsFollowUp || !meta.supportsFollowUp) {
            next.hasFollowUp = false
            next.maxFollowUpQuestions = '0'
          } else if (archetype === 'AI_ROLEPLAY') {
            next.hasFollowUp = true
            next.maxFollowUpQuestions = '2'
            next.roleplayRules = { minCues: 2, maxCues: 5 }
          }

          if (archetype === 'ORAL_CLOZE_READ_ALOUD') {
            const defaultCount = Math.max(1, meta.defaultMinSubItems)
            next.minSubItems = next.maxSubItems = String(defaultCount)
            next.itemGroups = [clozeGroup(1, defaultCount)]
          } else if (qtCode === 'READING_MULTI_ORAL') {
            next.minSubItems = '3'
            next.maxSubItems = '3'
            next.useAudioStimulus = false
            next.allowNotepad = false
          } else if (qtCode === 'LISTENING_SPEAKING') {
            next.minSubItems = '5'
            next.maxSubItems = '5'
            next.useAudioStimulus = true
            next.maxAudioPlays = '2'
            next.allowNotepad = true
            next.itemGroups = [
              { code: 'LISTEN', label: 'Listening', count: 3, weight: 1 },
              { code: 'BOTH', label: 'Reading and Listening', count: 2, weight: 2 },
            ]
          } else if (qtCode === 'AUDIO_QA') {
            next.minSubItems = '2'
            next.maxSubItems = '2'
          } else {
            next.minSubItems = String(meta.defaultMinSubItems)
            next.maxSubItems = String(meta.defaultMaxSubItems)
          }

          if (!meta.supportsAudioStimulus) {
            next.useAudioStimulus = false
            next.maxAudioPlays = '2'
          }
          if (!meta.supportsNotepad) {
            next.allowNotepad = false
          }
          if (archetype === 'TEXT_WRITING') {
            next.maxReRecordings = '0'
            next.allowRecordingPlayback = false
          } else if (archetype === 'AI_ROLEPLAY') {
            next.maxReRecordings = '0'
            if (prevArchetype === 'TEXT_WRITING') {
              next.allowRecordingPlayback = true
            }
          } else {
            if (prevArchetype === 'TEXT_WRITING' || prevArchetype === 'AI_ROLEPLAY') {
              next.maxReRecordings = '1'
            }
            if (prevArchetype === 'TEXT_WRITING') {
              next.allowRecordingPlayback = true
            }
          }
          if (archetype === 'ORAL_CLOZE_READ_ALOUD') {
            next.rubric = null
          }
          next.keepStimulusVisible = meta.defaultKeepStimulusVisible
        }
        if (key === 'gradingMode' && value === 'AUDIO_NATIVE_RUBRIC') {
          next.inputMode = 'VoiceOnly'
        }
        if (key === 'inputMode' && value === 'VoiceWithTranscriptEdit') {
          const parsed = Number(next.transcriptBufferSeconds)
          if (!Number.isInteger(parsed) || parsed < 10 || parsed > 300) {
            next.transcriptBufferSeconds = '60'
          }
        }
        if (key === 'hasFollowUp' && value === true) {
          const parsed = Number(next.maxFollowUpQuestions)
          if (!Number.isInteger(parsed) || parsed < 1 || parsed > 5) {
            next.maxFollowUpQuestions = '2'
          }
        }
        if (key === 'useAudioStimulus' && value === true) {
          const parsed = Number(next.maxAudioPlays)
          if (!Number.isInteger(parsed) || parsed < 1 || parsed > 5) {
            next.maxAudioPlays = '2'
          }
        }
        return next
      }),
    }
    })
  }

  async function handleSave(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (savePendingRef.current) return

    const trimmedName = name.trim()
    if (!trimmedName || trimmedName.length > 200) {
      reportValidationIssue({
        message: 'Vui lòng nhập tên Khung đề thi thật (tối đa 200 ký tự).',
        fieldId: 'bp-name',
      })
      return
    }
    if (sections.length === 0) {
      reportValidationIssue({ message: 'Khung đề phải có ít nhất 1 Phần.' })
      return
    }

    const activeQtIds = new Set(questionTypes.map((qt) => qt.id))
    const activeCloIds = new Set(clos.map((clo) => clo.id))

    function validateAndSanitizeBlueprintRubric(
      rubric: BlueprintRubricDto,
      scopeLabel: string,
      sectionId: string,
      fieldId: string,
      slotId?: string,
    ): BlueprintRubricDto | null {
      const trimmedRubricName = rubric.name.trim()
      if (!trimmedRubricName || trimmedRubricName.length > 200) {
        reportValidationIssue({
          message: `${scopeLabel}: Tên Barem Rubric không được trống và tối đa 200 ký tự.`,
          sectionId,
          slotId,
          fieldId,
        })
        return null
      }
      const trimmedRubricDescription = rubric.description?.trim() || ''
      if (trimmedRubricDescription.length > 500) {
        reportValidationIssue({
          message: `${scopeLabel}: Mô tả Barem Rubric tối đa 500 ký tự.`,
          sectionId,
          slotId,
          fieldId,
        })
        return null
      }
      if (rubric.criteria.length < 2 || rubric.criteria.length > 10) {
        reportValidationIssue({
          message: `${scopeLabel}: Barem Rubric phải có từ 2 đến 10 tiêu chí.`,
          sectionId,
          slotId,
          fieldId,
        })
        return null
      }
      let rubricCents = 0
      const sanitizedCriteria: BlueprintRubricDto['criteria'] = []
      for (let cIdx = 0; cIdx < rubric.criteria.length; cIdx += 1) {
        const c = rubric.criteria[cIdx]
        const trimmedCritName = c.criterionName.trim()
        if (!trimmedCritName || trimmedCritName.length > 200) {
          reportValidationIssue({
            message: `${scopeLabel}: Tiêu chí Rubric #${cIdx + 1} chưa có tên hợp lệ.`,
            sectionId,
            slotId,
            fieldId,
          })
          return null
        }
        const trimmedCritDesc = c.description?.trim() || ''
        if (trimmedCritDesc.length > 500) {
          reportValidationIssue({
            message: `${scopeLabel}: Mô tả tiêu chí "${trimmedCritName}" tối đa 500 ký tự.`,
            sectionId,
            slotId,
            fieldId,
          })
          return null
        }
        const scoreCents = Math.round(Number(c.maxScore) * 100)
        if (!Number.isFinite(scoreCents) || scoreCents <= 0 || scoreCents > 1000) {
          reportValidationIssue({
            message: `${scopeLabel}: Điểm tối đa tiêu chí "${trimmedCritName}" phải lớn hơn 0 và ≤ 10.00.`,
            sectionId,
            slotId,
            fieldId,
          })
          return null
        }

        const rawBands = c.bandDescriptors ?? []
        const cleanedBands: Array<{ band: string; descriptor: string }> = []
        const seenBandLabels = new Set<string>()
        for (let bIdx = 0; bIdx < rawBands.length; bIdx += 1) {
          const bandLabel = rawBands[bIdx].band.trim()
          const bandDesc = rawBands[bIdx].descriptor.trim()
          if (!bandLabel && !bandDesc) {
            continue
          }
          if (!bandLabel || !bandDesc) {
            reportValidationIssue({
              message: `${scopeLabel}: Tiêu chí "${trimmedCritName}" có dòng Band #${bIdx + 1} chưa nhập đủ nhãn Band và mô tả.`,
              sectionId,
              slotId,
              fieldId,
            })
            return null
          }
          if (bandLabel.length > 20) {
            reportValidationIssue({
              message: `${scopeLabel}: Nhãn Band "${bandLabel}" của tiêu chí "${trimmedCritName}" tối đa 20 ký tự.`,
              sectionId,
              slotId,
              fieldId,
            })
            return null
          }
          if (bandDesc.length > 1500) {
            reportValidationIssue({
              message: `${scopeLabel}: Mô tả Band "${bandLabel}" của tiêu chí "${trimmedCritName}" tối đa 1500 ký tự.`,
              sectionId,
              slotId,
              fieldId,
            })
            return null
          }
          const normalizedLabelKey = bandLabel.toLowerCase()
          if (seenBandLabels.has(normalizedLabelKey)) {
            reportValidationIssue({
              message: `${scopeLabel}: Tiêu chí "${trimmedCritName}" bị trùng nhãn Band "${bandLabel}".`,
              sectionId,
              slotId,
              fieldId,
            })
            return null
          }
          seenBandLabels.add(normalizedLabelKey)
          cleanedBands.push({ band: bandLabel, descriptor: bandDesc })
        }
        if (cleanedBands.length > 15) {
          reportValidationIssue({
            message: `${scopeLabel}: Tiêu chí "${trimmedCritName}" chỉ hỗ trợ tối đa 15 mức Band.`,
            sectionId,
            slotId,
            fieldId,
          })
          return null
        }

        rubricCents += scoreCents
        sanitizedCriteria.push({
          id: null,
          criterionName: trimmedCritName,
          description: trimmedCritDesc || null,
          maxScore: Math.round(Number(c.maxScore) * 100) / 100,
          weight: Math.round((Number(c.maxScore) / 10) * 10000) / 10000,
          bloomLevel: c.bloomLevel ?? null,
          orderIndex: cIdx + 1,
          bandDescriptors: cleanedBands.length > 0 ? cleanedBands : null,
        })
      }
      if (rubricCents !== 1000) {
        reportValidationIssue({
          message: `${scopeLabel}: Tổng điểm các tiêu chí Barem Rubric hiện là ${(rubricCents / 100).toFixed(2)}, phải bằng đúng 10.00.`,
          sectionId,
          slotId,
          fieldId,
        })
        return null
      }
      return {
        id: null,
        name: trimmedRubricName,
        description: trimmedRubricDescription || null,
        totalMaxScore: 10,
        criteria: sanitizedCriteria,
      }
    }

    const payloadSections: OfficialBlueprintSectionInput[] = []
    let sumPoints = 0
    let totalSlots = 0
    let totalDuration = 0
    let runningGlobalOrder = 0

    for (let sIdx = 0; sIdx < sections.length; sIdx += 1) {
      const sec = sections[sIdx]
      const secTitle = sec.title.trim()
      const secDesc = sec.description.trim()
      const secDur = Number(sec.durationMinutes)
      if (!secTitle || secTitle.length > 150) {
        reportValidationIssue({
          message: `Phần ${sIdx + 1}: Vui lòng nhập tiêu đề Phần (tối đa 150 ký tự).`,
          sectionId: sec.localId,
          fieldId: `sec-title-${sec.localId}`,
        })
        return
      }
      if (secDesc.length > 1000) {
        reportValidationIssue({
          message: `Phần ${sIdx + 1}: Mô tả Phần tối đa 1000 ký tự.`,
          sectionId: sec.localId,
          fieldId: `sec-desc-${sec.localId}`,
        })
        return
      }
      if (!Number.isInteger(secDur) || secDur < 1 || secDur > 180) {
        reportValidationIssue({
          message: `Phần ${sIdx + 1}: Thời lượng phải là số nguyên từ 1 đến 180 phút.`,
          sectionId: sec.localId,
          fieldId: `sec-duration-${sec.localId}`,
        })
        return
      }
      if (sec.slots.length === 0) {
        reportValidationIssue({
          message: `Phần ${sIdx + 1}: Phải có ít nhất 1 câu hỏi.`,
          sectionId: sec.localId,
        })
        return
      }
      if (sec.scoringRuleNotes.trim().length > 2000) {
        reportValidationIssue({
          message: `Phần ${sIdx + 1}: Quy chế chấm điểm chung không được vượt quá 2.000 ký tự.`,
          sectionId: sec.localId,
          fieldId: `sec-scoring-rule-${sec.localId}`,
        })
        return
      }
      if (sec.authoringGuidelineNotes.trim().length > 2000) {
        reportValidationIssue({
          message: `Phần ${sIdx + 1}: Quy chuẩn soạn đề không được vượt quá 2.000 ký tự.`,
          sectionId: sec.localId,
          fieldId: `sec-authoring-guide-${sec.localId}`,
        })
        return
      }
      const hasStrictSlotTimers = false
      const allowSlotCarryOver = false

      totalDuration += secDur
      totalSlots += sec.slots.length

      const payloadSlots: OfficialBlueprintSlotInput[] = []
      for (let qIdx = 0; qIdx < sec.slots.length; qIdx += 1) {
        runningGlobalOrder += 1
        const slot = sec.slots[qIdx]
        if (!slot.questionTypeId || !activeQtIds.has(slot.questionTypeId)) {
          reportValidationIssue({
            message: `Phần ${sIdx + 1} · Câu ${qIdx + 1}: Vui lòng chọn Loại câu hỏi đang hoạt động.`,
            sectionId: sec.localId,
            slotId: slot.localId,
            fieldId: `slot-qt-${slot.localId}`,
          })
          return
        }
        if (!isEnglishCourse && slot.cloId && !activeCloIds.has(slot.cloId)) {
          reportValidationIssue({
            message: `Phần ${sIdx + 1} · Câu ${qIdx + 1}: CLO đã chọn không còn hoạt động.`,
            sectionId: sec.localId,
            slotId: slot.localId,
            fieldId: `slot-clo-${slot.localId}`,
          })
          return
        }
        const qt = allQuestionTypesMap.get(slot.questionTypeId)
        const archetype = normalizeQuestionArchetype(qt?.archetypeCode)
        const meta = getArchetypeMeta(archetype)

        const rawPts = Number(slot.maxPoints)
        const ptsCents = Number.isFinite(rawPts) ? Math.round(rawPts * 100) : NaN
        const pts = ptsCents / 100
        if (!Number.isFinite(ptsCents) || ptsCents <= 0 || ptsCents > 1000) {
          reportValidationIssue({
            message: `Phần ${sIdx + 1} · Câu ${qIdx + 1}: Trọng số điểm phải lớn hơn 0 và không vượt quá 10.00.`,
            sectionId: sec.localId,
            slotId: slot.localId,
            fieldId: `slot-pts-${slot.localId}`,
          })
          return
        }
        sumPoints += ptsCents

        const durationSeconds: number | null = null
        const prepSeconds: number | null = null
        if (slot.scoringRuleNotes.trim().length > 2000) {
          reportValidationIssue({
            message: `Phần ${sIdx + 1} · Câu ${qIdx + 1}: Quy chế chấm riêng của vị trí không được vượt quá 2.000 ký tự.`,
            sectionId: sec.localId,
            slotId: slot.localId,
            fieldId: `slot-scoring-rule-${slot.localId}`,
          })
          return
        }
        if (slot.authoringGuidelineNotes.trim().length > 2000) {
          reportValidationIssue({
            message: `Phần ${sIdx + 1} · Câu ${qIdx + 1}: Quy chuẩn soạn đề riêng của vị trí không được vượt quá 2.000 ký tự.`,
            sectionId: sec.localId,
            slotId: slot.localId,
            fieldId: `slot-authoring-guide-${slot.localId}`,
          })
          return
        }

        const effectiveGradingMode = meta.allowedGradingModes.length === 1
          ? meta.defaultGradingMode
          : slot.gradingMode
        if (!isGradingModeAllowed(archetype, effectiveGradingMode)) {
          reportValidationIssue({
            message: `Phần ${sIdx + 1} · Câu ${qIdx + 1}: Cách chấm điểm không tương thích với kiểu bài "${meta.label}".`,
            sectionId: sec.localId,
            slotId: slot.localId,
            fieldId: `slot-grading-${slot.localId}`,
          })
          return
        }

        const ruleError = rulesError(slot.itemGroups??[],slot.roleplayRules)
        if(ruleError) {
          reportValidationIssue({
            message: ruleError,
            sectionId: sec.localId,
            slotId: slot.localId,
            fieldId:
              archetype === 'ORAL_CLOZE_READ_ALOUD'
                ? `slot-cloze-passageCount-${slot.localId}`
                : `slot-min-sub-${slot.localId}`,
          })
          return
        }
        const parsedMinSub = Number(slot.minSubItems.trim() || '0')
        const parsedMaxSub = Number(slot.maxSubItems.trim() || '0')
        if (
          !Number.isInteger(parsedMinSub) ||
          !Number.isInteger(parsedMaxSub) ||
          parsedMinSub < meta.minSubItemsFloor ||
          parsedMaxSub < parsedMinSub ||
          parsedMaxSub > meta.maxSubItemsCeiling
        ) {
          reportValidationIssue({
            message:
              meta.minSubItemsFloor >= 1
                ? `Phần ${sIdx + 1} · Câu ${qIdx + 1}: Kiểu bài "${meta.label}" bắt buộc hành lang câu hỏi con từ ${meta.minSubItemsFloor} đến ${meta.maxSubItemsCeiling} (tối thiểu ≤ tối đa).`
                : `Phần ${sIdx + 1} · Câu ${qIdx + 1}: Hành lang câu hỏi con phải là số nguyên từ 0 đến ${meta.maxSubItemsCeiling} (tối thiểu ≤ tối đa).`,
            sectionId: sec.localId,
            slotId: slot.localId,
            fieldId: `slot-min-sub-${slot.localId}`,
          })
          return
        }

        const locksReRecordingsToZero = archetype === 'TEXT_WRITING' || archetype === 'AI_ROLEPLAY'
        const maxReRecordings = locksReRecordingsToZero ? 0 : Number(slot.maxReRecordings)
        if (!locksReRecordingsToZero && (!slot.maxReRecordings.trim() ||
          !Number.isInteger(maxReRecordings) || maxReRecordings < 0 || maxReRecordings > 2)) {
          reportValidationIssue({
            message: `Phần ${sIdx + 1} · Câu ${qIdx + 1}: Số lần ghi âm lại phải là số nguyên từ 0 đến 2.`,
            sectionId: sec.localId,
            slotId: slot.localId,
            fieldId: 'slot-re-recordings-' + slot.localId,
          })
          return
        }
        let maxAudioPlays: number | null = null
        if (meta.supportsAudioStimulus && slot.useAudioStimulus) {
          const parsedAudio = Number(slot.maxAudioPlays.trim())
          if (!Number.isInteger(parsedAudio) || parsedAudio < 1 || parsedAudio > 5) {
            reportValidationIssue({
              message: `Phần ${sIdx + 1} · Câu ${qIdx + 1}: Số lượt nghe tệp âm thanh tối đa phải là số nguyên từ 1 đến 5 lần.`,
              sectionId: sec.localId,
              slotId: slot.localId,
              fieldId: `slot-audio-plays-${slot.localId}`,
            })
            return
          }
          maxAudioPlays = parsedAudio
        }

        let contextSourceGlobalOrderIndex: number | null = null
        if (meta.requiresContextSource || effectiveGradingMode === 'CROSS_BLOCK_CHECK') {
          if (!slot.contextSourceLocalId) {
            reportValidationIssue({
              message: `Phần ${sIdx + 1} · Câu ${qIdx + 1}: Kiểu bài "${meta.label}" bắt buộc chọn Vị trí nguồn đứng trước để đối chiếu.`,
              sectionId: sec.localId,
              slotId: slot.localId,
              fieldId: `slot-source-${slot.localId}`,
            })
            return
          }
          const resolvedGlobal = slotGlobalOrderMap.get(slot.contextSourceLocalId)
          if (
            resolvedGlobal == null ||
            resolvedGlobal < 1 ||
            resolvedGlobal >= runningGlobalOrder
          ) {
            reportValidationIssue({
              message: `Phần ${sIdx + 1} · Câu ${qIdx + 1}: Vị trí nguồn đối chiếu phải đứng trước vị trí hiện tại (không được tự trỏ hoặc tạo vòng lặp).`,
              sectionId: sec.localId,
              slotId: slot.localId,
              fieldId: `slot-source-${slot.localId}`,
            })
            return
          }
          contextSourceGlobalOrderIndex = resolvedGlobal
        }

        const slotMustBeVoiceOnly =
          archetype === 'TEXT_WRITING' || requiresMandatoryVoiceOnly(archetype, effectiveGradingMode)
        const effectiveInputMode: BlueprintInputMode = slotMustBeVoiceOnly
          ? 'VoiceOnly'
          : slot.inputMode
        let bufferSeconds: number | null = null
        if (!slotMustBeVoiceOnly && effectiveInputMode === 'VoiceWithTranscriptEdit') {
          const parsedBuf = Number(slot.transcriptBufferSeconds)
          if (!Number.isInteger(parsedBuf) || parsedBuf < 10 || parsedBuf > 300) {
            reportValidationIssue({
              message: `Phần ${sIdx + 1} · Câu ${qIdx + 1}: Thời gian chỉnh sửa văn bản nhận diện phải từ 10 đến 300 giây.`,
              sectionId: sec.localId,
              slotId: slot.localId,
              fieldId: `slot-buffer-${slot.localId}`,
            })
            return
          }
          bufferSeconds = parsedBuf
        }

        const effectiveHasFollowUp = meta.forbidsFollowUp ? false : slot.hasFollowUp
        let maxFollowUp = 0
        if (effectiveHasFollowUp) {
          const parsedFollowUp = Number(slot.maxFollowUpQuestions)
          if (!Number.isInteger(parsedFollowUp) || parsedFollowUp < 1 || parsedFollowUp > 5) {
            reportValidationIssue({
              message: `Phần ${sIdx + 1} · Câu ${qIdx + 1}: Số câu hỏi phụ tối đa phải từ 1 đến 5.`,
              sectionId: sec.localId,
              slotId: slot.localId,
              fieldId: `slot-fu-${slot.localId}`,
            })
            return
          }
          maxFollowUp = parsedFollowUp
        }

        let sanitizedSlotRubric: BlueprintRubricDto | null = null
        if (archetype !== 'ORAL_CLOZE_READ_ALOUD' && slot.rubric) {
          sanitizedSlotRubric = validateAndSanitizeBlueprintRubric(
            slot.rubric,
            `Phần ${sIdx + 1} · Câu ${qIdx + 1}`,
            sec.localId,
            `sec-rubric-name-${slot.localId}`,
            slot.localId,
          )
          if (!sanitizedSlotRubric) return
        }

        payloadSlots.push({
          slotOrderInSection: qIdx + 1,
          questionTypeId: slot.questionTypeId,
          cloId: isEnglishCourse ? null : (slot.cloId || null),
          difficulty: slot.difficulty || 'medium',
          bloomLevel: isEnglishCourse ? null : (slot.bloomLevel || null),
          maxPoints: pts,
          inputMode: effectiveInputMode,
          transcriptBufferSeconds: bufferSeconds,
          hasFollowUp: effectiveHasFollowUp,
          maxFollowUpQuestions: maxFollowUp,
          durationSeconds,
          prepSeconds,
          itemGroups: slot.itemGroups?.length ? slot.itemGroups.map(g=>({...g,label:g.label.trim()})) : undefined,
          roleplayRules: slot.roleplayRules ?? undefined,
          minSubItems: meta.supportsSubItems || parsedMaxSub > 0 ? parsedMinSub : 0,
          maxSubItems: meta.supportsSubItems || parsedMaxSub > 0 ? parsedMaxSub : 0,
          contextSourceSlotId: null,
          contextSourceGlobalOrderIndex,
          gradingMode: effectiveGradingMode,
          maxReRecordings,
          allowRecordingPlayback: archetype !== 'TEXT_WRITING' && slot.allowRecordingPlayback,
          maxAudioPlays,
          allowNotepad: meta.supportsNotepad ? slot.allowNotepad : false,
          keepStimulusVisible: meta.supportsKeepStimulusVisible
            ? slot.keepStimulusVisible
            : meta.defaultKeepStimulusVisible,
          scoringRuleNotes: slot.scoringRuleNotes.trim() || null,
          authoringGuidelineNotes: slot.authoringGuidelineNotes.trim() || null,
          ...(sanitizedSlotRubric ? { rubric: sanitizedSlotRubric } : {}),
        })
      }

      const sectionHasNonClozeSlot = sec.slots.some(
        (s) =>
          normalizeQuestionArchetype(allQuestionTypesMap.get(s.questionTypeId)?.archetypeCode) !==
          'ORAL_CLOZE_READ_ALOUD',
      )

      let sanitizedSectionRubric: BlueprintRubricDto | null = null
      if (sectionHasNonClozeSlot && sec.rubric) {
        sanitizedSectionRubric = validateAndSanitizeBlueprintRubric(
          sec.rubric,
          `Phần ${sIdx + 1}`,
          sec.localId,
          `sec-rubric-name-${sec.localId}`,
        )
        if (!sanitizedSectionRubric) return
      }

      payloadSections.push({
        orderIndex: sIdx + 1,
        title: secTitle,
        description: sec.description.trim() || null,
        scoringRuleNotes: sec.scoringRuleNotes.trim() || null,
        authoringGuidelineNotes: sec.authoringGuidelineNotes.trim() || null,
        rubric: sanitizedSectionRubric,
        durationMinutes: secDur,
        hasStrictSlotTimers,
        allowSlotCarryOver,
        slots: payloadSlots,
      })
    }

    if (totalSlots < 1 || totalSlots > 20) {
      reportValidationIssue({
        message: `Tổng số câu hỏi toàn Khung đề phải từ 1 đến 20 câu (hiện tại: ${totalSlots} câu).`,
      })
      return
    }

    if (totalDuration < 1 || totalDuration > 180) {
      reportValidationIssue({
        message: `Tổng thời lượng tất cả các Phần phải từ 1 đến 180 phút (hiện tại: ${totalDuration} phút).`,
      })
      return
    }

    if (sumPoints !== 1000) {
      const firstSlot = sections[0]?.slots[0]
      reportValidationIssue({
        message: `Tổng trọng số điểm toàn Khung đề bắt buộc bằng đúng 10.00 điểm (hiện tại: ${(sumPoints / 100).toFixed(2)} điểm).`,
        sectionId: sections[0]?.localId,
        slotId: firstSlot?.localId,
        fieldId: firstSlot ? `slot-pts-${firstSlot.localId}` : undefined,
      })
      return
    }

    savePendingRef.current = true
    setSaving(true)
    clearValidation()
    setSaveNotice('')
    try {
      const response = await officialBlueprintService.save(courseId, {
        name: trimmedName,
        sections: payloadSections,
      })
      const message = response.createdNewVersion
        ? `Đã nâng cấp Khung đề thi thật lên phiên bản v${response.blueprint.version} và kích hoạt làm bản hoạt động (bản cũ vẫn được giữ nguyên cho bộ đề trước đó). Với các đợt thi chưa bàn giao đề, bạn có thể vào mục Chuẩn bị đề thi để chọn áp dụng v${response.blueprint.version}.`
        : `Đã lưu Khung đề thi thật phiên bản v${response.blueprint.version}.`
      if (!isMountedRef.current) return
      setSaveNotice(message)
      await load()
      if (!isMountedRef.current) return
      onChanged?.()
    } catch (err) {
      if (isMountedRef.current) {
        const rawErr = preparationError(err)
        const matchedSection = sections.find((sec, index) => {
          const title = sec.title.trim()
          return (
            (title && rawErr.includes(`"${title}"`)) ||
            rawErr.includes(`Phần ${index + 1}`)
          )
        })
        reportValidationIssue({
          message: rawErr,
          sectionId: matchedSection?.localId,
          fieldId: matchedSection ? `sec-title-${matchedSection.localId}` : undefined,
        })
      }
    } finally {
      savePendingRef.current = false
      if (isMountedRef.current) {
        setSaving(false)
      }
    }
  }

  function applyVersionToEditor(detail: OfficialBlueprintDto) {
    const mappedSections = mapBlueprintToSections(detail, allQuestionTypesMap)
    setName(detail.name)
    setSections(mappedSections)
    setActiveSectionId(mappedSections[0]?.localId ?? '')
    setPercentDrafts({})
    setClozeDrafts({})
    setHasEditedPoints(false)
    clearValidation()
    setPreviewVersion(null)
    setHistoryOpen(false)
    setSaveNotice(
      `Đã nạp nội dung Khung đề v${detail.version} vào trình chỉnh sửa. Kiểm tra lại và bấm "Lưu Khung đề thi thật" để áp dụng.`,
    )
    toast.success(`Đã nạp Khung đề v${detail.version} vào trình chỉnh sửa.`)
  }

  async function handleLoadVersionIntoEditor(structureId: string) {
    if (loadingIntoEditorId || activatingVersionId) return
    setLoadingIntoEditorId(structureId)
    try {
      const detail = await officialBlueprintService.getVersion(courseId, structureId)
      if (!isMountedRef.current) return
      applyVersionToEditor(detail)
    } catch (err) {
      if (isMountedRef.current) {
        toast.error(userMessage(err, 'Không nạp được phiên bản Khung đề vào trình chỉnh sửa.'))
      }
    } finally {
      if (isMountedRef.current) {
        setLoadingIntoEditorId(null)
      }
    }
  }

  async function handleActivateVersion(structureId: string, versionNumber: number) {
    if (activatingVersionId || saving) return
    setActivatingVersionId(structureId)
    try {
      const activated = await officialBlueprintService.activateVersion(courseId, structureId)
      if (!isMountedRef.current) return
      setPreviewVersion(null)
      setSaveNotice(
        `Đã kích hoạt Khung đề v${activated.version} (${activated.name}) làm phiên bản hoạt động của môn ${courseCode}.`,
      )
      toast.success(`Đã chọn Khung đề v${versionNumber} làm bản hoạt động.`)
      await load()
      if (!isMountedRef.current) return
      onChanged?.()
    } catch (err) {
      if (isMountedRef.current) {
        toast.error(userMessage(err, 'Không kích hoạt được phiên bản Khung đề.'))
      }
    } finally {
      if (isMountedRef.current) {
        setActivatingVersionId(null)
      }
    }
  }

  async function openVersionPreview(structureId: string) {
    previewControllerRef.current?.abort()
    const controller = new AbortController()
    previewControllerRef.current = controller
    const epoch = ++previewEpochRef.current
    setPreviewLoading(true)
    try {
      const detail = await officialBlueprintService.getVersion(
        courseId,
        structureId,
        controller.signal,
      )
      if (isMountedRef.current && !controller.signal.aborted && epoch === previewEpochRef.current) {
        setPreviewVersion(detail)
      }
    } catch (err) {
      if (isMountedRef.current && !controller.signal.aborted && epoch === previewEpochRef.current) {
        toast.error(userMessage(err, 'Không tải được chi tiết phiên bản Khung đề.'))
      }
    } finally {
      if (isMountedRef.current && !controller.signal.aborted && epoch === previewEpochRef.current) {
        setPreviewLoading(false)
      }
    }
  }

  const activeSamplePaper = useMemo(
    () =>
      activeBlueprint
        ? coursePapers.find(
            (p) =>
              Boolean(p.isSampleSet) &&
              p.structureId === activeBlueprint.id &&
              p.isActive &&
              p.status !== 'REJECTED',
          )
        : undefined,
    [coursePapers, activeBlueprint],
  )

  const excludedSampleQuestionIds = useMemo(
    () =>
      coursePapers
        .filter((p) => !p.isSampleSet && p.isActive && p.status !== 'REJECTED')
        .flatMap((p) =>
          p.questions.flatMap((q) =>
            [q.questionId, q.sourceQuestionId].filter((id): id is string => Boolean(id)),
          ),
        ),
    [coursePapers],
  )

  const penQuestionTypeMap = useMemo(() => {
    const byCode = new Map<string, CourseQuestionTypeDto>()
    for (const qt of questionTypes) {
      if (!qt.isActive) continue
      const code = qt.code?.trim().toUpperCase()
      if (code) byCode.set(code, qt)
    }
    const requiredCodes = [
      'READ_ALOUD_CLOZE',
      'READING_MULTI_ORAL',
      'LISTENING_SPEAKING',
      'ENGLISH_WRITING',
      'ORAL_REPRODUCTION',
      'AI_ROLEPLAY',
      'AUDIO_QA',
    ] as const
    if (!isEnglishCourse || requiredCodes.some((code) => !byCode.has(code))) {
      return null
    }
    return {
      cloze: byCode.get('READ_ALOUD_CLOZE')!,
      reading: byCode.get('READING_MULTI_ORAL')!,
      listening: byCode.get('LISTENING_SPEAKING')!,
      writing: byCode.get('ENGLISH_WRITING')!,
      repro: byCode.get('ORAL_REPRODUCTION')!,
      roleplay: byCode.get('AI_ROLEPLAY')!,
      audioQa: byCode.get('AUDIO_QA')!,
    }
  }, [isEnglishCourse, questionTypes])

  function applyStandardPenBlueprintPreset() {
    if (!penQuestionTypeMap) return
    const writingSlotId = makeId('slot')
    const presetSections: EditableSection[] = [
      {
        localId: makeId('sec'),
        title: 'Part 1: Vocabulary and Grammar (Cloze Read Aloud)',
        description:
          'Chọn lần lượt từng từ khuyết (1)–(5) trong mỗi đoạn văn (2 đoạn) và bấm Micro đọc to từng từ hoàn chỉnh. Tổng trọng số 20% (2.00đ).',
        scoringRuleNotes:
          'Chấm phát âm từng từ khuyết độc lập theo ngưỡng rõ >= 70/100: 100% khi đọc đúng nguyên từ và rõ âm cuối; 50% khi đúng gốc từ nhưng thiếu âm cuối -s/-es/-ed; 0% khi sai từ hoặc không có giọng nói.',
        authoringGuidelineNotes:
          'Mỗi đoạn văn có đúng 5 từ khuyết [1:gợi_ý]...[5:gợi_ý] (trọng số bằng nhau), gồm danh từ số nhiều/động từ chia thì để kiểm tra âm cuối.',
        rubric: null,
        durationMinutes: '5',
        hasStrictSlotTimers: false,
        allowSlotCarryOver: false,
        slots: [
          {
            ...createEmptySlot(
              penQuestionTypeMap.cloze.id,
              1.0,
              'ORAL_CLOZE_READ_ALOUD',
              penQuestionTypeMap.cloze.code,
              courseCode,
            ),
            difficulty: 'easy',
            minSubItems: '5',
            maxSubItems: '5',
            itemGroups: [clozeGroup(1, 5)],
            maxReRecordings: '1',
            allowRecordingPlayback: true,
          },
          {
            ...createEmptySlot(
              penQuestionTypeMap.cloze.id,
              1.0,
              'ORAL_CLOZE_READ_ALOUD',
              penQuestionTypeMap.cloze.code,
              courseCode,
            ),
            difficulty: 'medium',
            minSubItems: '5',
            maxSubItems: '5',
            itemGroups: [clozeGroup(1, 5)],
            maxReRecordings: '1',
            allowRecordingPlayback: true,
          },
        ],
      },
      {
        localId: makeId('sec'),
        title: 'Part 2: Read, Listen and Answer',
        description:
          'Bài 2.1: Đọc hiểu và trả lời miệng 3 câu hỏi (1.20đ). Bài 2.2: Đọc thông báo, nghe hội thoại tối đa 2 lượt kèm bảng nháp và trả lời miệng 5 câu hỏi (2.80đ). Tổng trọng số 40% (4.00đ).',
        scoringRuleNotes:
          'Chấm theo Barem Speaking độc thoại 4 tiêu chí chuẩn CEFR (Range, Accuracy, Fluency, Coherence — 2.50đ/tiêu chí) kết hợp độ chính xác thông tin từ bài đọc/bài nghe.',
        authoringGuidelineNotes:
          'Bài 2.1 gồm 3 câu hỏi đọc hiểu (trọng số đều); Bài 2.2 gồm file nghe R2 private (tối đa 2 lượt) + 3 câu Listening (trọng số 1) + 2 câu Reading & Listening (trọng số 2).',
        rubric: buildMonologueSpeakingBlueprintRubric(),
        durationMinutes: '17',
        hasStrictSlotTimers: false,
        allowSlotCarryOver: false,
        slots: [
          {
            ...createEmptySlot(
              penQuestionTypeMap.reading.id,
              1.2,
              'STIMULUS_MULTI_ORAL',
              penQuestionTypeMap.reading.code,
              courseCode,
            ),
            difficulty: 'medium',
            minSubItems: '3',
            maxSubItems: '3',
            maxReRecordings: '1',
            allowRecordingPlayback: true,
          },
          {
            ...createEmptySlot(
              penQuestionTypeMap.listening.id,
              2.8,
              'STIMULUS_MULTI_ORAL',
              penQuestionTypeMap.listening.code,
              courseCode,
            ),
            difficulty: 'medium',
            minSubItems: '5',
            maxSubItems: '5',
            useAudioStimulus: true,
            maxAudioPlays: '2',
            allowNotepad: true,
            maxReRecordings: '1',
            allowRecordingPlayback: true,
            itemGroups: [
              { code: 'LISTEN', label: 'Listening', count: 3, weight: 1 },
              { code: 'BOTH', label: 'Reading and Listening', count: 2, weight: 2 },
            ],
          },
        ],
      },
      {
        localId: makeId('sec'),
        title: 'Part 3: Writing (2 Paragraphs — Advantages & Disadvantages)',
        description:
          'Viết 2 đoạn văn khoảng 150–180 từ phân tích ưu điểm và nhược điểm theo chủ đề bài đọc, chấm trực tiếp theo PEN Writing Rubric (không ghi âm). Tổng trọng số 20% (2.00đ).',
        scoringRuleNotes:
          'Chấm theo PEN Writing Rubric 4 tiêu chí (Task Response, Coherence & Cohesion, Lexical Resource, Grammatical Range & Accuracy — 2.50đ/tiêu chí). Không chấm phát âm.',
        authoringGuidelineNotes:
          'Yêu cầu rõ 2 đoạn phân tích ưu và nhược điểm, dải từ khuyến nghị 150–220 từ.',
        rubric: buildPenWritingBlueprintRubric(),
        durationMinutes: '30',
        hasStrictSlotTimers: false,
        allowSlotCarryOver: false,
        slots: [
          {
            ...createEmptySlot(
              penQuestionTypeMap.writing.id,
              2.0,
              'TEXT_WRITING',
              penQuestionTypeMap.writing.code,
              courseCode,
            ),
            localId: writingSlotId,
            difficulty: 'medium',
            maxReRecordings: '0',
            allowRecordingPlayback: false,
          },
        ],
      },
      {
        localId: makeId('sec'),
        title: 'Part 4: Speaking (Reproduction, Role-play & Follow-up)',
        description:
          'Bài 4A (0.40đ): Ẩn bài viết Part 3 và trình bày miệng 1 ý đã viết. Bài 4B (0.80đ): Đóng vai theo Cue Card với AI Follow-up. Bài 4C (0.80đ): Trả lời miệng 2 câu hỏi mở rộng. Tổng trọng số 20% (2.00đ).',
        scoringRuleNotes:
          'Bài 4A & 4C chấm theo Barem Speaking độc thoại 4 tiêu chí CEFR (Range, Accuracy, Fluency, Coherence — 2.50đ/tiêu chí; riêng 4A đối chiếu chéo nội dung Part 3). Bài 4B chấm theo Barem Speaking tương tác 5 tiêu chí CEFR có Interaction (2.00đ/tiêu chí).',
        authoringGuidelineNotes:
          '4A tự động ẩn bài viết nguồn Part 3; 4B bắt buộc ghi rõ vai sinh viên, vai giám khảo AI và 2–5 gợi ý; 4C gồm 2 câu hỏi mở rộng chỉ phát âm thanh.',
        rubric: buildMonologueSpeakingBlueprintRubric(),
        durationMinutes: '8',
        hasStrictSlotTimers: false,
        allowSlotCarryOver: false,
        slots: [
          {
            ...createEmptySlot(
              penQuestionTypeMap.repro.id,
              0.4,
              'ORAL_REPRODUCTION',
              penQuestionTypeMap.repro.code,
              courseCode,
            ),
            difficulty: 'medium',
            contextSourceLocalId: writingSlotId,
            gradingMode: 'CROSS_BLOCK_CHECK',
            keepStimulusVisible: false,
            maxReRecordings: '1',
            allowRecordingPlayback: true,
          },
          {
            ...createEmptySlot(
              penQuestionTypeMap.roleplay.id,
              0.8,
              'AI_ROLEPLAY',
              penQuestionTypeMap.roleplay.code,
              courseCode,
            ),
            difficulty: 'hard',
            hasFollowUp: true,
            maxFollowUpQuestions: '2',
            roleplayRules: { minCues: 2, maxCues: 5 },
            maxReRecordings: '0',
            allowRecordingPlayback: true,
            rubric: buildInteractiveSpeakingBlueprintRubric(),
          },
          {
            ...createEmptySlot(
              penQuestionTypeMap.audioQa.id,
              0.8,
              'AUDIO_PROMPT_ORAL',
              penQuestionTypeMap.audioQa.code,
              courseCode,
            ),
            difficulty: 'hard',
            minSubItems: '2',
            maxSubItems: '2',
            keepStimulusVisible: false,
            maxReRecordings: '1',
            allowRecordingPlayback: true,
          },
        ],
      },
    ]
    clearValidation()
    setSaveNotice('')
    setPercentDrafts({})
    setClozeDrafts({})
    setHasEditedPoints(true)
    setName(`Khung đề PEN Chuẩn Tích Hợp (4 Phần · 8 Vị trí) — ${courseCode}`)
    setSections(presetSections)
    setActiveSectionId(presetSections[0].localId)
    toast.success('Đã nạp mẫu Khung đề PEN chuẩn (4 Phần · 8 Vị trí · 60 phút · 10.00đ).')
  }

  return (
    <section className={cn(ds.section, 'overflow-clip')}>
      <SectionHeader
        icon={Layers}
        title="Khung đề thi thật"
        badge={activeBlueprint ? `Phiên bản v${activeBlueprint.version}` : 'Chưa cấu hình'}
        action={
          <div className="flex shrink-0 flex-wrap items-center justify-end gap-2">
            {isDirty && (
              <span className="inline-flex items-center rounded-full border border-[#e7c48a] bg-[#fff8eb] px-2.5 py-1 text-xs font-semibold text-[#8d5712]">
                Có thay đổi chưa lưu
              </span>
            )}
            {activeBlueprint && activeBlueprint.sections.length > 0 && (
              activeSamplePaper ? (
                <button
                  type="button"
                  className={cn(ds.outlineButton, 'whitespace-nowrap')}
                  onClick={() => setSampleDialog('view')}
                >
                  <Eye className="size-4 shrink-0" aria-hidden="true" />
                  Xem đề mẫu (v{activeBlueprint.version})
                </button>
              ) : (
                <button
                  type="button"
                  className={cn(ds.outlineButton, 'whitespace-nowrap')}
                  onClick={() => setSampleDialog('create')}
                >
                  <FileCheck2 className="size-4 shrink-0" aria-hidden="true" />
                  Tạo đề mẫu (v{activeBlueprint.version})
                </button>
              )
            )}
            <button
              type="button"
              className={cn(ds.outlineButton, 'whitespace-nowrap')}
              onClick={() => setHistoryOpen((open) => !open)}
            >
              <History className="size-4 shrink-0" aria-hidden="true" />
              Lịch sử phiên bản ({versions.length})
            </button>
            <RefreshButton onClick={() => runWithDirtyGuard(() => void load())} busy={loading} />
          </div>
        }
      />

      {error && (
        <div
          role="alert"
          className="m-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#f3bdc9] bg-[#fff1f3] px-4 py-3 text-sm text-[#9f1239]"
        >
          <span className="inline-flex items-center gap-2">
            <AlertCircle className="size-4 shrink-0" aria-hidden="true" />
            {error}
          </span>
          <button type="button" className={ds.outlineButton} onClick={() => void load()}>
            Thử lại
          </button>
        </div>
      )}

      {historyOpen && (
        <div className="px-4 pt-4 sm:px-5">
          <div className="rounded-2xl border border-[#9EB7D2] bg-white p-3.5">
            <div className="mb-2.5 flex items-center justify-between gap-2">
              <h3 className="text-sm font-bold text-[#0F2854]">
                Lịch sử phiên bản Khung đề ({versions.length})
              </h3>
              <button
                type="button"
                className={cn(ds.outlineButton, 'h-8 px-2.5 text-xs')}
                onClick={() => setHistoryOpen(false)}
              >
                Ẩn lịch sử
              </button>
            </div>
            {versions.length === 0 ? (
              <p className="text-sm text-[#1E3A5F]">Chưa có phiên bản nào được lưu.</p>
            ) : (
              <div className="divide-y divide-[#E2ECF5]">
                {versions.map((ver) => (
                  <div
                    key={ver.id}
                    className="flex flex-wrap items-center justify-between gap-3 py-2 text-sm"
                  >
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-bold text-[#0F2854]">
                          v{ver.version} · {ver.name}
                        </span>
                        {ver.isActive ? (
                          <span className={ds.successChip}>Đang hoạt động</span>
                        ) : (
                          <span className={ds.mutedChip}>Bản cũ</span>
                        )}
                        {ver.isReferenced && <span className={ds.infoChip}>Đã tham chiếu</span>}
                      </div>
                      <p className="mt-0.5 text-xs text-[#1E3A5F]">
                        {ver.sectionCount} Phần · {ver.totalQuestions} câu · {ver.durationMinutes}{' '}
                        phút · {preparationDate(ver.createdAt)}
                      </p>
                    </div>
                    <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                      {!ver.isActive && (
                        <button
                          type="button"
                          disabled={activatingVersionId !== null || saving}
                          className={cn(ds.primaryButton, 'h-8 px-3 text-xs')}
                          onClick={() =>
                            runWithDirtyGuard(() => void handleActivateVersion(ver.id, ver.version))
                          }
                        >
                          <CheckCircle2 className="size-3.5" aria-hidden="true" />
                          {activatingVersionId === ver.id
                            ? 'Đang chọn…'
                            : 'Chọn làm bản hoạt động'}
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={loadingIntoEditorId !== null || activatingVersionId !== null}
                        className={cn(ds.outlineButton, 'h-8 px-3 text-xs')}
                        onClick={() => runWithDirtyGuard(() => void handleLoadVersionIntoEditor(ver.id))}
                      >
                        <Copy className="size-3.5" aria-hidden="true" />
                        {loadingIntoEditorId === ver.id ? 'Đang nạp…' : 'Nạp vào trình sửa'}
                      </button>
                      <button
                        type="button"
                        disabled={previewLoading}
                        className={cn(ds.outlineButton, 'h-8 px-3 text-xs')}
                        onClick={() => void openVersionPreview(ver.id)}
                      >
                        <Eye className="size-3.5" aria-hidden="true" />
                        Xem chi tiết
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {loading ? (
        <LoadingState />
      ) : error && !activeBlueprint && questionTypes.length === 0 ? null : questionTypes.length ===
        0 ? (
        <div className="p-6">
          <EmptyState
            icon={Layers}
            title="Cần tạo Loại câu hỏi trước khi thiết lập Khung đề thi thật"
            description={`Môn ${courseCode} chưa có Loại câu hỏi đang hoạt động.`}
            action={
              onOpenQuestionTypesTab ? (
                <button
                  type="button"
                  className={ds.primaryButton}
                  onClick={onOpenQuestionTypesTab}
                >
                  Chuyển sang tab Loại câu hỏi
                </button>
              ) : undefined
            }
          />
        </div>
      ) : (
        <form onSubmit={(e) => void handleSave(e)} className="space-y-4 p-4 sm:p-5" noValidate>
          {(activeBlueprint && (!activeBlueprint.sections || activeBlueprint.sections.length === 0)) && (
            <div className="flex items-center gap-2 rounded-xl border border-[#efd092] bg-[#fff8eb] px-3.5 py-2 text-xs font-medium text-[#855209]">
              <AlertTriangle className="size-4 shrink-0" aria-hidden="true" />
              <span>
                Khung đề cũ chưa có cấu trúc theo từng Phần — cấu hình Phần & bấm{' '}
                <strong>Lưu Khung đề thi thật</strong> để nâng cấp.
              </span>
            </div>
          )}

          {activeBlueprint?.isReferenced && (
            <div className="flex items-center gap-2 rounded-xl border border-[#efd092] bg-[#fff8eb] px-3.5 py-2 text-xs font-medium text-[#855209]">
              <AlertTriangle className="size-4 shrink-0" aria-hidden="true" />
              <span>
                <strong>v{activeBlueprint.version}</strong> đã được tham chiếu — lưu thay đổi sẽ
                tự động tạo{' '}
                <strong>
                  v{Math.max(activeBlueprint.version, ...versions.map((v) => v.version)) + 1}
                </strong>
                .
              </span>
            </div>
          )}

          {saveNotice && (
            <div
              role="status"
              className="flex items-center gap-2 rounded-xl border border-[#a9dfc7] bg-[#eaf8f1] px-3.5 py-2.5 text-xs font-semibold text-[#14765e]"
            >
              <CheckCircle2 className="size-4 shrink-0" aria-hidden="true" />
              {saveNotice}
            </div>
          )}

          {/* Compact Top Toolbar */}
          <div className="space-y-2.5 rounded-2xl border border-[#9EB7D2] bg-white/95 p-3.5 shadow-[0_6px_18px_rgba(15,40,84,0.08)]">
            <div className="grid gap-3 md:grid-cols-[minmax(0,1fr)_auto] md:items-end">
              <div className="min-w-0">
                <label htmlFor="bp-name" className={fieldLabelClass()}>
                  Tên Khung đề thi thật <span className="text-[#c2415b]">*</span>
                </label>
                <input
                  id="bp-name"
                  type="text"
                  maxLength={200}
                  value={name}
                  onChange={(e) => {
                    setName(e.target.value)
                    clearValidation()
                    setSaveNotice('')
                  }}
                  className={cn(
                    ds.field,
                    'mt-1 h-9 text-sm',
                    validationIssue?.fieldId === 'bp-name' &&
                      'border-[#c2415b] ring-2 ring-[#f3bdc9]',
                  )}
                />
              </div>
              <button
                type="submit"
                disabled={saving}
                className={cn(ds.primaryButton, 'h-9 whitespace-nowrap px-4')}
              >
                <Save className="size-4" aria-hidden="true" />
                {saving ? 'Đang lưu…' : 'Lưu Khung đề thi thật'}
              </button>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#E2ECF5] pt-2.5">
              <div className="flex flex-wrap items-center gap-2">
                <div
                  className={cn(
                    'inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-bold tabular-nums',
                    summary.isPointsExact
                      ? 'border-[#a9dfc7] bg-[#eaf8f1] text-[#14765e]'
                      : 'border-[#c2415b] bg-[#fff1f3] text-[#9f1239]',
                  )}
                >
                  {hasPointsMismatch && (
                    <AlertCircle className="size-3.5 shrink-0" aria-hidden="true" />
                  )}
                  {showPercent
                    ? `Tổng tỷ trọng: ${(summary.totalPoints * 10).toFixed(1)}% / 100.0%`
                    : `Tổng trọng số: ${summary.totalPoints.toFixed(2)} / 10.00 đ`}
                  {hasPointsMismatch && (
                    <span className="rounded bg-[#c2415b] px-1.5 py-0.5 text-[11px] font-extrabold text-white">
                      {pointsDeltaText}
                    </span>
                  )}
                </div>
                <div
                  className={cn(
                    'rounded-lg border px-2.5 py-1 text-xs font-bold tabular-nums',
                    summary.isQuestionsValid && summary.isDurationValid
                      ? 'border-[#9EB7D2] bg-[#E7F3FB] text-[#1C4D8D]'
                      : 'border-[#f3bdc9] bg-[#fff1f3] text-[#9f1239]',
                  )}
                >
                  {sections.length} Phần · {summary.totalQuestions}/20 câu · {summary.totalDuration}
                  /180 phút
                </div>
                {hasPointsMismatch && (
                  <>
                    <button
                      type="button"
                      onClick={distributePointsEvenly}
                      className="inline-flex h-7 items-center gap-1 rounded-lg border border-[#c2415b] bg-white px-2.5 text-xs font-bold text-[#9f1239] transition-colors hover:bg-[#fff1f3]"
                    >
                      {showPercent ? 'Chia đều 100%' : 'Chia đều 10.00 đ'}
                    </button>
                    <button
                      type="button"
                      onClick={focusFirstPointField}
                      className="inline-flex h-7 items-center gap-1 rounded-lg border border-[#f3bdc9] bg-[#fff1f3] px-2 text-xs font-semibold text-[#9f1239] transition-colors hover:bg-[#fdecec]"
                    >
                      <ArrowDownRight className="size-3.5" aria-hidden="true" />
                      Ô điểm
                    </button>
                    <span className="text-xs font-semibold text-[#9f1239]">
                      Cần tổng trọng số bằng đúng 10.00 đ để lưu
                    </span>
                  </>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {penQuestionTypeMap && (
                  <button
                    type="button"
                    disabled={saving}
                    className={cn(ds.outlineButton, 'h-7 shrink-0 px-2.5 text-xs whitespace-nowrap')}
                    onClick={() => runWithDirtyGuard(applyStandardPenBlueprintPreset)}
                  >
                    <Sparkles className="size-3.5" aria-hidden="true" />
                    Áp mẫu PEN chuẩn (4 Phần · 8 Vị trí · 60p)
                  </button>
                )}
                <button
                  type="button"
                  className={cn(ds.outlineButton, 'h-7 shrink-0 px-2.5 text-xs whitespace-nowrap')}
                  onClick={() => {
                    setPercentDrafts({})
                    setShowPercent((current) => !current)
                  }}
                >
                  {showPercent ? 'Đang hiện: Tỷ trọng (%)' : 'Đang hiện: Điểm (10đ)'}
                </button>
              </div>
            </div>
          </div>

          {validationError && !validationIssue?.sectionId && (
            <div
              role="alert"
              className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#f3bdc9] bg-[#fff1f3] px-3.5 py-2.5 text-xs font-semibold text-[#9f1239]"
            >
              <span className="inline-flex items-start gap-2">
                <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                <span>{validationError}</span>
              </span>
              {validationIssue?.fieldId && (
                <button
                  type="button"
                  onClick={() => validationIssue && focusIssueTarget(validationIssue)}
                  className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-[#c2415b] bg-white px-2.5 py-1 text-xs font-bold text-[#9f1239] hover:bg-[#fdecec]"
                >
                  <ArrowDownRight className="size-3.5" aria-hidden="true" />
                  Đi tới lỗi
                </button>
              )}
            </div>
          )}

          {/* 2-Column Master-Detail Workspace */}
          <div className="grid items-start gap-4 lg:grid-cols-[296px_minmax(0,1fr)]">
            {/* Left Column: Outline Navigator */}
            <aside className="space-y-2.5 rounded-2xl border border-[#CBD8E6] bg-[#F8FBFD] p-3 lg:sticky lg:top-[89px] lg:max-h-[calc(100vh-105px)] lg:overflow-y-auto lg:overscroll-contain">
              <div className="flex items-center justify-between gap-2 px-0.5">
                <span className="text-[11px] font-bold uppercase tracking-wider text-[#1C4D8D]">
                  Mục lục Phần ({sections.length})
                </span>
                {sections.length > 1 && (
                  <button
                    type="button"
                    onClick={() => setShowAllSections((current) => !current)}
                    className="rounded-md border border-[#CBD8E6] bg-white px-2 py-0.5 text-[11px] font-semibold text-[#1C4D8D] hover:bg-[#E7F3FB]"
                  >
                    {showAllSections ? 'Chỉ hiện Phần chọn' : 'Hiện tất cả'}
                  </button>
                )}
              </div>

              <div className="space-y-2">
                {sections.map((sec, idx) => {
                  const isActive = showAllSections || sec.localId === resolvedActiveSectionId
                  const isSelected = sec.localId === resolvedActiveSectionId
                  const secTitleInvalid = hasTitleError(sec)
                  const secDurNum = Number(sec.durationMinutes)
                  const secDurInvalid =
                    !Number.isInteger(secDurNum) || secDurNum < 1 || secDurNum > 180
                  const secSlotPointsInvalid = sec.slots.some((s) => {
                    const n = Number(s.maxPoints)
                    const cents = Number.isFinite(n) ? Math.round(n * 100) : NaN
                    return !Number.isFinite(cents) || cents <= 0 || cents > 1000
                  })
                  const secHasIssue =
                    secTitleInvalid ||
                    secDurInvalid ||
                    secSlotPointsInvalid ||
                    validationIssue?.sectionId === sec.localId
                  const secPoints = sec.slots.reduce((acc, s) => {
                    const n = Number(s.maxPoints)
                    return acc + (Number.isFinite(n) ? n : 0)
                  }, 0)

                  return (
                    <div
                      key={sec.localId}
                      className={cn(
                        'rounded-xl border transition-colors',
                        secHasIssue
                          ? 'border-[#c2415b] bg-[#fff1f3]'
                          : isSelected
                            ? 'border-[#1C4D8D] bg-white shadow-[0_4px_12px_rgba(28,77,141,0.12)] ring-1 ring-[#1C4D8D]/20'
                            : isActive
                              ? 'border-[#9EB7D2] bg-white'
                              : 'border-[#D5E3F0] bg-white/80 hover:border-[#4988C4]',
                      )}
                    >
                      <div className="flex items-start gap-1.5 p-2.5">
                        <button
                          type="button"
                          aria-pressed={isSelected}
                          onClick={() => selectSection(sec.localId)}
                          className="min-w-0 flex-1 rounded-lg text-left transition-colors enabled:hover:bg-[#E7F3FB]"
                        >
                          <div className="flex items-center justify-between gap-1.5">
                            <span
                              className={cn(
                                'inline-flex items-center rounded px-1.5 py-0.5 text-[10px] font-extrabold uppercase tracking-wider text-white',
                                secHasIssue
                                  ? 'bg-[#be123c]'
                                  : isSelected
                                    ? 'bg-[#1C4D8D]'
                                    : 'bg-[#49698C]',
                              )}
                            >
                              Phần {idx + 1}
                            </span>
                            <span
                              className={cn(
                                'text-[11px] font-bold tabular-nums',
                                hasPointsMismatch || secSlotPointsInvalid
                                  ? 'text-[#9f1239]'
                                  : 'text-[#14765e]',
                              )}
                            >
                              {showPercent
                                ? `${(secPoints * 10).toFixed(0)}%`
                                : `${secPoints.toFixed(2)} đ`}
                            </span>
                          </div>
                          <span className="sr-only">{sec.title.trim()}</span>
                          <p className="mt-0.5 text-[11px] text-[#1E3A5F] tabular-nums">
                            {sec.durationMinutes || '0'} phút · {sec.slots.length} câu
                          </p>
                        </button>

                        {sections.length > 1 && (
                          <div className="flex shrink-0 flex-col gap-0.5">
                            <button
                              type="button"
                              disabled={idx === 0}
                              aria-label={`Đưa Phần ${idx + 1} lên`}
                              onClick={() => moveSection(sec.localId, -1)}
                              className="rounded p-0.5 text-[#1E3A5F] enabled:hover:bg-[#E7F3FB] disabled:opacity-30"
                            >
                              <ChevronUp className="size-3.5" aria-hidden="true" />
                            </button>
                            <button
                              type="button"
                              disabled={idx === sections.length - 1}
                              aria-label={`Đưa Phần ${idx + 1} xuống`}
                              onClick={() => moveSection(sec.localId, 1)}
                              className="rounded p-0.5 text-[#1E3A5F] enabled:hover:bg-[#E7F3FB] disabled:opacity-30"
                            >
                              <ChevronDown className="size-3.5" aria-hidden="true" />
                            </button>
                          </div>
                        )}
                      </div>

                      <div className="px-2.5 pb-2.5">
                        <input
                          type="text"
                          aria-label={`Tên Phần ${idx + 1}`}
                          aria-required="true"
                          aria-invalid={secTitleInvalid}
                          placeholder="Nhập tên phần thi"
                          maxLength={150}
                          value={sec.title}
                          onFocus={() => setActiveSectionId(sec.localId)}
                          onChange={(event) => renameSection(sec.localId, event.currentTarget.value)}
                          onKeyDown={(event) => {
                            if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
                              event.preventDefault()
                              event.currentTarget.blur()
                            }
                          }}
                          className={cn(ds.field, 'h-9 w-full min-w-0 text-xs font-semibold')}
                        />
                      </div>

                      {sec.slots.length > 0 && (
                        <div className="border-t border-[#EEF3F8] px-2.5 py-1.5">
                          <div className="space-y-1">
                            {sec.slots.map((slot) => {
                              const gOrder = slotGlobalOrderMap.get(slot.localId) ?? 1
                              const qtObj = allQuestionTypesMap.get(slot.questionTypeId)
                              const qtName = qtObj?.name ?? 'Chưa chọn'
                              const slotArchMeta = getArchetypeMeta(
                                normalizeQuestionArchetype(qtObj?.archetypeCode),
                              )
                              const ptsVal = Number(slot.maxPoints)
                              return (
                                <button
                                  key={slot.localId}
                                  type="button"
                                  onClick={() => selectSection(sec.localId)}
                                  className="flex w-full items-center justify-between gap-1.5 rounded px-1.5 py-0.5 text-left text-[11px] text-[#1E3A5F] hover:bg-[#F4FBFD]"
                                >
                                  <span className="inline-flex min-w-0 items-center gap-1.5 truncate">
                                    <span
                                      className={cn(
                                        'size-1.5 shrink-0 rounded-full',
                                        ARCHETYPE_DOT_CLASSES[slotArchMeta.badgeTone],
                                      )}
                                      aria-hidden="true"
                                    />
                                    <span className="truncate">
                                      <strong className="text-[#0F2854]">C{gOrder}</strong> · {qtName}
                                    </span>
                                  </span>
                                  <span className="shrink-0 font-semibold text-[#1C4D8D] tabular-nums">
                                    {Number.isFinite(ptsVal)
                                      ? showPercent
                                        ? `${(ptsVal * 10).toFixed(0)}%`
                                        : `${ptsVal.toFixed(1)}đ`
                                      : '—'}
                                  </span>
                                </button>
                              )
                            })}
                          </div>
                        </div>
                      )}
                    </div>
                  )
                })}
              </div>

              <button
                type="button"
                disabled={summary.totalQuestions >= 20}
                title={
                  summary.totalQuestions >= 20
                    ? 'Khung đề thi thật tối đa 20 câu hỏi.'
                    : undefined
                }
                className={cn(ds.outlineButton, 'h-9 w-full text-xs')}
                onClick={addSection}
              >
                <Plus className="size-3.5" aria-hidden="true" />
                Thêm Phần thi mới
              </button>
            </aside>

            {/* Right Column: Focused Section Inspector */}
            <div className="min-w-0 space-y-4">
              <div className="flex items-center gap-1.5 rounded-xl border border-[#CBD8E6] bg-[#F8FBFD] px-3 py-1.5 text-xs font-medium text-[#1E3A5F]">
                <Clock3 className="size-3.5 shrink-0 text-[#1C4D8D]" aria-hidden="true" />
                <span>Phần thi là đồng hồ cứng tuyệt đối — không chuyển giờ dư sang Phần sau.</span>
              </div>

              {sections.map((section, sectionIndex) => {
                const isVisible = showAllSections || section.localId === resolvedActiveSectionId
                const sectionDurationNum = Number(section.durationMinutes)
                const sectionPointsSum = section.slots.reduce((acc, s) => {
                  const n = Number(s.maxPoints)
                  return acc + (Number.isFinite(n) ? n : 0)
                }, 0)
                const sectionTitleInvalid = hasTitleError(section)
                const sectionDurationInvalid =
                  !Number.isInteger(sectionDurationNum) ||
                  sectionDurationNum < 1 ||
                  sectionDurationNum > 180
                const sectionHasSlotPointError = section.slots.some((s) => {
                  const n = Number(s.maxPoints)
                  const cents = Number.isFinite(n) ? Math.round(n * 100) : NaN
                  return !Number.isFinite(cents) || cents <= 0 || cents > 1000
                })
                const sectionHasError =
                  sectionTitleInvalid ||
                  sectionDurationInvalid ||
                  sectionHasSlotPointError ||
                  validationIssue?.sectionId === section.localId
                const sectionHighlightRed = sectionHasError || hasPointsMismatch

                return (
                  <div
                    key={section.localId}
                    ref={(node) => {
                      sectionNodeRefs.current[section.localId] = node
                    }}
                    className={cn(
                      'scroll-mt-24 overflow-hidden rounded-2xl border bg-white shadow-sm transition-colors',
                      !isVisible && 'hidden',
                      sectionHighlightRed
                        ? 'border-[#e58fa1] ring-1 ring-[#f3bdc9]'
                        : 'border-[#9EB7D2]',
                    )}
                  >
                    {/* Section Compact Header & Metadata */}
                    <div
                      className={cn(
                        'space-y-3 border-b p-3.5',
                        sectionHighlightRed
                          ? 'border-[#f3bdc9] bg-[#fff6f8]'
                          : 'border-[#D5E3F0] bg-[#F4F9FD]',
                      )}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <span
                            className={cn(
                              'inline-flex shrink-0 items-center rounded-lg px-2.5 py-1 text-xs font-extrabold uppercase tracking-wider text-white',
                              sectionHighlightRed ? 'bg-[#be123c]' : 'bg-[#0F2854]',
                            )}
                          >
                            Phần {sectionIndex + 1}
                          </span>
                          <span className="text-xs font-bold text-[#1C4D8D] tabular-nums">
                            {showPercent
                              ? `${(sectionPointsSum * 10).toFixed(1)}%`
                              : `${sectionPointsSum.toFixed(2)} đ`}{' '}
                            · {section.slots.length} câu
                          </span>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            disabled={summary.totalQuestions >= 20}
                            aria-label={`Thêm vị trí câu hỏi vào Phần ${sectionIndex + 1}`}
                            onClick={() => addSlot(section.localId)}
                            className="inline-flex h-8 items-center gap-1 rounded-lg border border-[#1C4D8D] bg-white px-2.5 text-xs font-bold text-[#1C4D8D] transition-colors enabled:hover:bg-[#E7F3FB] disabled:cursor-not-allowed disabled:opacity-40"
                          >
                            <Plus className="size-3.5" aria-hidden="true" />
                            Thêm câu
                          </button>
                          <button
                            type="button"
                            disabled={sections.length <= 1}
                            aria-label={`Xóa Phần ${sectionIndex + 1}`}
                            onClick={() => removeSection(section.localId)}
                            className="inline-flex h-8 items-center gap-1 rounded-lg border border-[#c2415b] bg-white px-2.5 text-xs font-bold text-[#9f1239] enabled:hover:bg-[#fff1f3] disabled:opacity-40"
                          >
                            <Trash2 className="size-3.5" aria-hidden="true" />
                            Xóa
                          </button>
                        </div>
                      </div>

                      {validationIssue?.sectionId === section.localId && (
                        <div
                          role="alert"
                          className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#f3bdc9] bg-[#fff1f3] px-3 py-2 text-xs font-semibold text-[#9f1239]"
                        >
                          <span className="inline-flex items-start gap-2">
                            <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                            <span>{validationIssue.message}</span>
                          </span>
                          {validationIssue.fieldId && (
                            <button
                              type="button"
                              onClick={() => focusIssueTarget(validationIssue)}
                              className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-[#c2415b] bg-white px-2 py-1 text-[11px] font-bold text-[#9f1239] hover:bg-[#fdecec]"
                            >
                              <ArrowDownRight className="size-3" aria-hidden="true" />
                              Sửa ngay
                            </button>
                          )}
                        </div>
                      )}

                      <div className="grid min-w-0 gap-2.5 md:grid-cols-12">
                        <div className="md:col-span-5">
                          <label
                            htmlFor={`sec-title-${section.localId}`}
                            className="text-xs font-semibold text-[#1E3A5F]"
                          >
                            Tiêu đề Phần {sectionIndex + 1} <span className="text-[#c2415b]">*</span>
                          </label>
                          <input
                            id={`sec-title-${section.localId}`}
                            type="text"
                            maxLength={150}
                            placeholder="Nhập tên phần thi"
                            aria-required="true"
                            value={section.title}
                            onChange={(event) =>
                              renameSection(section.localId, event.currentTarget.value)
                            }
                            aria-invalid={sectionTitleInvalid}
                            className={cn(
                              ds.field,
                              'mt-1 h-9 text-xs',
                              sectionTitleInvalid &&
                                'border-[#c2415b] bg-[#fff1f3] text-[#9f1239] ring-2 ring-[#f3bdc9]',
                            )}
                          />
                        </div>
                        <div className="md:col-span-2">
                          <label
                            htmlFor={`sec-duration-${section.localId}`}
                            className={cn(
                              'text-xs font-semibold',
                              sectionDurationInvalid
                                ? 'font-bold text-[#9f1239]'
                                : 'text-[#1E3A5F]',
                            )}
                          >
                            Phút <span className="text-[#c2415b]">*</span>
                          </label>
                          <input
                            id={`sec-duration-${section.localId}`}
                            type="number"
                            min={1}
                            max={180}
                            value={section.durationMinutes}
                            onChange={(e) =>
                              updateSection(section.localId, (prev) => ({
                                ...prev,
                                durationMinutes: e.target.value,
                              }))
                            }
                            aria-invalid={
                              sectionDurationInvalid ||
                              validationIssue?.fieldId === `sec-duration-${section.localId}`
                            }
                            className={cn(
                              ds.field,
                              'mt-1 h-9 text-xs tabular-nums',
                              (sectionDurationInvalid ||
                                validationIssue?.fieldId === `sec-duration-${section.localId}`) &&
                                'border-[#c2415b] bg-[#fff1f3] text-[#9f1239] ring-2 ring-[#f3bdc9]',
                            )}
                          />
                        </div>
                        <div className="md:col-span-5">
                          <label
                            htmlFor={`sec-desc-${section.localId}`}
                            className="text-xs font-semibold text-[#1E3A5F]"
                          >
                            Mô tả (không bắt buộc)
                          </label>
                          <input
                            id={`sec-desc-${section.localId}`}
                            type="text"
                            maxLength={1000}
                            value={section.description}
                            placeholder="Hướng dẫn ngắn cho sinh viên"
                            onChange={(e) =>
                              updateSection(section.localId, (prev) => ({
                                ...prev,
                                description: e.target.value,
                              }))
                            }
                            className={cn(
                              ds.field,
                              'mt-1 h-9 text-xs',
                              validationIssue?.fieldId === `sec-desc-${section.localId}` &&
                                'border-[#c2415b] ring-2 ring-[#f3bdc9]',
                            )}
                          />
                        </div>
                      </div>

                      {isVisible && section.slots.some(
                        (s) =>
                          normalizeQuestionArchetype(allQuestionTypesMap.get(s.questionTypeId)?.archetypeCode) !==
                          'ORAL_CLOZE_READ_ALOUD',
                      ) && (
                        <div className="border-t border-[#DCE8F2] pt-2.5">
                          <BlueprintSectionRubricEditor
                            courseId={courseId}
                            sectionLocalId={section.localId}
                            sectionTitle={section.title}
                            isEnglishCourse={isEnglishCourse}
                            rubric={section.rubric}
                            disabled={saving}
                            onChange={(nextRubric) =>
                              updateSection(section.localId, (prev) => ({
                                ...prev,
                                rubric: nextRubric,
                              }))
                            }
                          />
                        </div>
                      )}

                      <div className="grid gap-2.5 border-t border-[#DCE8F2] pt-2.5 md:grid-cols-2">
                        {isEnglishCourse && section.rubric && !section.scoringRuleNotes.trim() ? (
                          <details className="rounded-lg border border-[#DCE8F2] bg-white px-3 py-2">
                            <summary className="cursor-pointer text-xs font-semibold text-[#1C4D8D]">
                              Ghi chú quy chế chấm bổ sung (tùy chọn)
                            </summary>
                            <div className="mt-2">
                              <div className="flex items-center justify-between gap-2">
                                <label
                                  htmlFor={`sec-scoring-rule-${section.localId}`}
                                  className="text-xs font-semibold text-[#1E3A5F]"
                                >
                                  Quy chế chấm điểm chung của Phần
                                </label>
                                <span className="text-[11px] text-[#49698C] tabular-nums">
                                  {section.scoringRuleNotes.length}/2000
                                </span>
                              </div>
                              <textarea
                                id={`sec-scoring-rule-${section.localId}`}
                                rows={3}
                                maxLength={2000}
                                value={section.scoringRuleNotes}
                                placeholder="Ghi chú thêm ngoài Barem Rubric nếu cần..."
                                onChange={(e) =>
                                  updateSection(section.localId, (prev) => ({
                                    ...prev,
                                    scoringRuleNotes: e.target.value,
                                  }))
                                }
                                className={cn(
                                  ds.field,
                                  'mt-1 h-24 resize-none py-2 text-xs leading-relaxed',
                                  validationIssue?.fieldId === `sec-scoring-rule-${section.localId}` &&
                                    'border-[#c2415b] ring-2 ring-[#f3bdc9]',
                                )}
                              />
                            </div>
                          </details>
                        ) : (
                        <div>
                          <div className="flex items-center justify-between gap-2">
                            <label
                              htmlFor={`sec-scoring-rule-${section.localId}`}
                              className="text-xs font-semibold text-[#1E3A5F]"
                            >
                              Quy chế chấm điểm chung của Phần
                            </label>
                            <span className="text-[11px] text-[#49698C] tabular-nums">
                              {section.scoringRuleNotes.length}/2000
                            </span>
                          </div>
                          <textarea
                            id={`sec-scoring-rule-${section.localId}`}
                            rows={4}
                            maxLength={2000}
                            value={section.scoringRuleNotes}
                            placeholder="VD: 1.0 điểm khi đọc đúng từ & rõ; 0.5 điểm khi thiếu âm cuối -s/-es/-ed; còn lại 0..."
                            onChange={(e) =>
                              updateSection(section.localId, (prev) => ({
                                ...prev,
                                scoringRuleNotes: e.target.value,
                              }))
                            }
                            className={cn(
                              ds.field,
                              'mt-1 h-28 resize-none py-2 text-xs leading-relaxed',
                              validationIssue?.fieldId === `sec-scoring-rule-${section.localId}` &&
                                'border-[#c2415b] ring-2 ring-[#f3bdc9]',
                            )}
                          />
                        </div>
                        )}
                        <div>
                          <div className="flex items-center justify-between gap-2">
                            <label
                              htmlFor={`sec-authoring-guide-${section.localId}`}
                              className="text-xs font-semibold text-[#1E3A5F]"
                            >
                              Quy chuẩn soạn đề / Phân bổ độ khó
                            </label>
                            <span className="text-[11px] text-[#49698C] tabular-nums">
                              {section.authoringGuidelineNotes.length}/2000
                            </span>
                          </div>
                          <textarea
                            id={`sec-authoring-guide-${section.localId}`}
                            rows={4}
                            maxLength={2000}
                            value={section.authoringGuidelineNotes}
                            placeholder="VD: Difficulty mix: 3 easy, 4 average, 3 challenging; từ vựng chủ đề học thuật..."
                            onChange={(e) =>
                              updateSection(section.localId, (prev) => ({
                                ...prev,
                                authoringGuidelineNotes: e.target.value,
                              }))
                            }
                            className={cn(
                              ds.field,
                              'mt-1 h-28 resize-none py-2 text-xs leading-relaxed',
                              validationIssue?.fieldId === `sec-authoring-guide-${section.localId}` &&
                                'border-[#c2415b] ring-2 ring-[#f3bdc9]',
                            )}
                          />
                        </div>
                      </div>
                      {section.hasStrictSlotTimers ? (
                        <div className="rounded-lg border border-[#E5C989] bg-[#FFFBEB] px-3 py-2 text-[11px] text-[#7A4F01]">
                          Phần này trước đây có cấu hình <strong>đồng hồ riêng từng câu</strong> (từ khung đề cũ). Theo quy chế mới tính giờ chung theo Phần ({section.durationMinutes || '—'} phút), khi bấm Lưu hệ thống sẽ chuẩn hóa sang đồng hồ chung theo Phần để sinh viên tự do chuyển qua lại giữa các câu trong Phần.
                        </div>
                      ) : (
                        <p className="text-[11px] text-[#49698C]">
                          Thời lượng tính chung theo Phần ({section.durationMinutes || '—'} phút): sinh
                          viên được tự do chuyển qua lại giữa các câu trong Phần này và bắt đầu ghi âm
                          ngay, không khóa thời gian chuẩn bị.
                        </p>
                      )}
                    </div>

                    {/* Slots inside active Section */}
                    <div className="space-y-3 p-3.5">
                      {section.slots.map((slot, slotIndex) => {
                        const qt = allQuestionTypesMap.get(slot.questionTypeId)
                        const archetype = normalizeQuestionArchetype(qt?.archetypeCode)
                        const archMeta = getArchetypeMeta(archetype)
                        const currentGlobalOrder = slotGlobalOrderMap.get(slot.localId) ?? 1
                        const priorSlotOptions = flatSlots.filter(
                          (candidate) => candidate.globalOrderIndex < currentGlobalOrder,
                        )
                        const isTextWriting = archetype === 'TEXT_WRITING'
                        const effectiveSlotGradingMode: SlotGradingMode =
                          archMeta.allowedGradingModes.length === 1
                            ? archMeta.defaultGradingMode
                            : slot.gradingMode
                        const isMandatoryVoiceOnly =
                          !isTextWriting &&
                          requiresMandatoryVoiceOnly(archetype, effectiveSlotGradingMode)
                        const showFollowUpControl =
                          !archMeta.forbidsFollowUp &&
                          (archMeta.supportsFollowUp || slot.hasFollowUp)
                        const showGradingModeSelect =
                          !isTextWriting && archMeta.allowedGradingModes.length > 1
                        const hasSecondRuleRow =
                          archMeta.supportsAudioStimulus ||
                          archMeta.supportsNotepad ||
                          archMeta.supportsKeepStimulusVisible ||
                          archMeta.requiresContextSource ||
                          archetype === 'ORAL_REPRODUCTION' ||
                          archetype === 'AUDIO_PROMPT_ORAL'
                        const formattedPercent =
                          slot.maxPoints.trim() && Number.isFinite(Number(slot.maxPoints))
                            ? String(Number((Number(slot.maxPoints) * 10).toFixed(2)))
                            : ''
                        const pointsDisplayValue = showPercent
                          ? (percentDrafts[slot.localId] ?? formattedPercent)
                          : slot.maxPoints
                        const rawSlotPts = Number(slot.maxPoints)
                        const slotPtsCents = Number.isFinite(rawSlotPts)
                          ? Math.round(rawSlotPts * 100)
                          : NaN
                        const slotPointsInvalid =
                          !Number.isFinite(slotPtsCents) || slotPtsCents <= 0 || slotPtsCents > 1000
                        const slotPointsHighlighted =
                          slotPointsInvalid ||
                          hasPointsMismatch ||
                          validationIssue?.fieldId === `slot-pts-${slot.localId}`
                        const slotQtInvalid =
                          !slot.questionTypeId ||
                          !questionTypes.some((qtItem) => qtItem.id === slot.questionTypeId)
                        const parsedMinSubLive = Number(slot.minSubItems.trim() || '0')
                        const parsedMaxSubLive = Number(slot.maxSubItems.trim() || '0')
                        const slotSubItemsInvalid =
                          !Number.isInteger(parsedMinSubLive) ||
                          !Number.isInteger(parsedMaxSubLive) ||
                          parsedMinSubLive < archMeta.minSubItemsFloor ||
                          parsedMaxSubLive < parsedMinSubLive ||
                          parsedMaxSubLive > archMeta.maxSubItemsCeiling
                        const showSubItemsBox =
                          archMeta.supportsSubItems || parsedMaxSubLive > 0 || slotSubItemsInvalid
                        const slotHasAdvancedIssue =
                          validationIssue?.slotId === slot.localId &&
                          Boolean(
                            validationIssue.fieldId &&
                              [
                                `slot-grading-${slot.localId}`,
                                `slot-buffer-${slot.localId}`,
                                `slot-fu-${slot.localId}`,
                                `slot-re-recordings-${slot.localId}`,
                                `slot-audio-plays-${slot.localId}`,
                                `slot-source-${slot.localId}`,
                                `slot-scoring-rule-${slot.localId}`,
                                `slot-authoring-guide-${slot.localId}`,
                                `sec-rubric-name-${slot.localId}`,
                              ].includes(validationIssue.fieldId),
                          )

                        return (
                          <div
                            key={slot.localId}
                            className={cn(
                              'rounded-xl border border-l-[3px] bg-[#FCFDFE] p-3',
                              validationIssue?.slotId === slot.localId ||
                                slotPointsInvalid ||
                                slotQtInvalid ||
                                slotSubItemsInvalid
                                ? 'border-[#c2415b] border-l-[#c2415b] ring-2 ring-[#f3bdc9]'
                                : hasPointsMismatch
                                  ? 'border-[#e58fa1] border-l-[#c2415b]'
                                  : cn('border-[#CBD8E6]', ARCHETYPE_ACCENT_BORDER_CLASSES[archMeta.badgeTone]),
                            )}
                          >
                            <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="inline-flex items-center rounded-md bg-[#1C4D8D] px-2 py-0.5 text-[11px] font-bold text-white tabular-nums">
                                  Câu {currentGlobalOrder}
                                </span>
                                <span className="text-xs font-semibold text-[#49698C]">
                                  Vị trí {slotIndex + 1}
                                </span>
                                <span className={ARCHETYPE_BADGE_CLASSES[archMeta.badgeTone]}>
                                  {archMeta.shortLabel}
                                </span>
                                {isTextWriting ? (
                                  <span className="inline-flex items-center gap-1 rounded-full border border-[#a9dfc7] bg-[#eaf8f1] px-2 py-0.5 text-[11px] font-semibold text-[#14765e]">
                                    <PenLine className="size-3" aria-hidden="true" />
                                    Không ghi âm
                                  </span>
                                ) : isMandatoryVoiceOnly ? (
                                  <span className="inline-flex items-center gap-1 rounded-full border border-[#efd092] bg-[#fff7e6] px-2 py-0.5 text-[11px] font-semibold text-[#94600e]">
                                    <Mic className="size-3" aria-hidden="true" />
                                    Bắt buộc ghi âm
                                  </span>
                                ) : null}
                              </div>
                              <div className="flex items-center gap-1">
                                <button
                                  type="button"
                                  disabled={summary.totalQuestions >= 20}
                                  aria-label={`Nhân bản vị trí ${slotIndex + 1} của Phần ${sectionIndex + 1}`}
                                  onClick={() => duplicateSlot(section.localId, slot.localId)}
                                  className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-semibold text-[#1C4D8D] enabled:hover:bg-[#E7F3FB] disabled:opacity-40"
                                >
                                  <Copy className="size-3.5" aria-hidden="true" />
                                  Nhân bản
                                </button>
                                {section.slots.length > 1 && (
                                  <button
                                    type="button"
                                    disabled={section.slots.length <= 1}
                                    aria-label={`Xóa vị trí ${slotIndex + 1} của Phần ${sectionIndex + 1}`}
                                    onClick={() => removeSlot(section.localId, slot.localId)}
                                    className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-semibold text-[#9f1239] enabled:hover:bg-[#fff1f3] disabled:opacity-40"
                                  >
                                    <Trash2 className="size-3.5" aria-hidden="true" />
                                    Xóa
                                  </button>
                                )}
                              </div>
                            </div>
                            <p className="mb-2.5 text-[11px] leading-relaxed text-[#49698C]">
                              {archMeta.kioskBehaviorSummary}
                            </p>

                            <div
                              className={cn(
                                'grid gap-2.5',
                                isEnglishCourse
                                  ? 'sm:grid-cols-[minmax(0,1fr)_180px]'
                                  : 'sm:grid-cols-2 lg:grid-cols-5',
                              )}
                            >
                              <div>
                                <label
                                  htmlFor={`slot-qt-${slot.localId}`}
                                  className={cn(
                                    'text-[11px] font-semibold',
                                    slotQtInvalid ||
                                      validationIssue?.fieldId === `slot-qt-${slot.localId}`
                                      ? 'font-bold text-[#9f1239]'
                                      : 'text-[#1E3A5F]',
                                  )}
                                >
                                  Loại câu hỏi *
                                </label>
                                <select
                                  id={`slot-qt-${slot.localId}`}
                                  value={slot.questionTypeId}
                                  aria-invalid={
                                    slotQtInvalid ||
                                    validationIssue?.fieldId === `slot-qt-${slot.localId}`
                                  }
                                  onChange={(e) =>
                                    updateSlot(
                                      section.localId,
                                      slot.localId,
                                      'questionTypeId',
                                      e.target.value,
                                    )
                                  }
                                  className={cn(
                                    ds.field,
                                    'mt-1 h-9 text-xs',
                                    (slotQtInvalid ||
                                      validationIssue?.fieldId === `slot-qt-${slot.localId}`) &&
                                      'border-[#c2415b] bg-[#fff1f3] text-[#9f1239] ring-2 ring-[#f3bdc9]',
                                  )}
                                >
                                  <option value="">-- Chọn loại --</option>
                                  {slot.questionTypeId &&
                                    !questionTypes.some(
                                      (qtItem) => qtItem.id === slot.questionTypeId,
                                    ) && (
                                      <option value={slot.questionTypeId}>
                                        {allQuestionTypes.find(
                                          (qtItem) => qtItem.id === slot.questionTypeId,
                                        )?.name ?? 'Loại câu hỏi cũ'}{' '}
                                        (Ngừng hoạt động)
                                      </option>
                                    )}
                                  {questionTypes.map((qtItem) => (
                                    <option key={qtItem.id} value={qtItem.id}>
                                      {qtItem.code ? `${qtItem.name} (${qtItem.code})` : qtItem.name}
                                    </option>
                                  ))}
                                </select>
                              </div>

                              {!isEnglishCourse && (
                                <>
                                  <div>
                                    <label
                                      htmlFor={`slot-clo-${slot.localId}`}
                                      className="text-[11px] font-semibold text-[#1E3A5F]"
                                    >
                                      CLO mục tiêu
                                    </label>
                                    <select
                                      id={`slot-clo-${slot.localId}`}
                                      value={slot.cloId}
                                      onChange={(e) =>
                                        updateSlot(
                                          section.localId,
                                          slot.localId,
                                          'cloId',
                                          e.target.value,
                                        )
                                      }
                                      className={cn(ds.field, 'mt-1 h-9 text-xs')}
                                    >
                                      <option value="">Bất kỳ CLO</option>
                                      {slot.cloId && !clos.some((clo) => clo.id === slot.cloId) && (
                                        <option value={slot.cloId}>
                                          {allClos.find((clo) => clo.id === slot.cloId)?.cloCode ??
                                            'CLO cũ'}{' '}
                                          (Ngừng hoạt động)
                                        </option>
                                      )}
                                      {clos.map((clo) => (
                                        <option key={clo.id} value={clo.id}>
                                          {clo.cloCode} · {clo.description}
                                        </option>
                                      ))}
                                    </select>
                                  </div>

                                  <div>
                                    <label
                                      htmlFor={`slot-diff-${slot.localId}`}
                                      className="text-[11px] font-semibold text-[#1E3A5F]"
                                    >
                                      Độ khó
                                    </label>
                                    <select
                                      id={`slot-diff-${slot.localId}`}
                                      value={slot.difficulty}
                                      onChange={(e) =>
                                        updateSlot(
                                          section.localId,
                                          slot.localId,
                                          'difficulty',
                                          e.target.value as QuestionDifficulty,
                                        )
                                      }
                                      className={cn(ds.field, 'mt-1 h-9 text-xs')}
                                    >
                                      {DIFFICULTIES.map((d) => (
                                        <option key={d.value} value={d.value}>
                                          {d.label}
                                        </option>
                                      ))}
                                    </select>
                                  </div>

                                  <div>
                                    <label
                                      htmlFor={`slot-bloom-${slot.localId}`}
                                      className="text-[11px] font-semibold text-[#1E3A5F]"
                                    >
                                      Mức Bloom
                                    </label>
                                    <select
                                      id={`slot-bloom-${slot.localId}`}
                                      value={slot.bloomLevel}
                                      onChange={(e) =>
                                        updateSlot(
                                          section.localId,
                                          slot.localId,
                                          'bloomLevel',
                                          e.target.value as BloomLevel | '',
                                        )
                                      }
                                      className={cn(ds.field, 'mt-1 h-9 text-xs')}
                                    >
                                      <option value="">Không cố định</option>
                                      {BLOOM_LEVELS.map((level) => (
                                        <option key={level} value={level}>
                                          {level}
                                        </option>
                                      ))}
                                    </select>
                                  </div>
                                </>
                              )}

                              <div>
                                <label
                                  htmlFor={`slot-pts-${slot.localId}`}
                                  className={cn(
                                    'text-[11px]',
                                    slotPointsHighlighted
                                      ? 'font-bold text-[#9f1239]'
                                      : 'font-semibold text-[#1E3A5F]',
                                  )}
                                >
                                  {showPercent ? 'Tỷ trọng (%) *' : 'Trọng số điểm *'}
                                </label>
                                <input
                                  id={`slot-pts-${slot.localId}`}
                                  type={showPercent ? 'text' : 'number'}
                                  inputMode="decimal"
                                  min={showPercent ? undefined : 0.01}
                                  max={showPercent ? undefined : 10}
                                  step={showPercent ? undefined : 0.01}
                                  aria-invalid={slotPointsHighlighted}
                                  value={pointsDisplayValue}
                                  onChange={(e) => {
                                    const raw = e.target.value
                                    if (!showPercent) {
                                      setHasEditedPoints(true)
                                      updateSlot(section.localId, slot.localId, 'maxPoints', raw)
                                      return
                                    }
                                    setHasEditedPoints(true)
                                    setPercentDrafts((prev) => ({ ...prev, [slot.localId]: raw }))
                                    const normalized = raw.trim().replace(',', '.')
                                    if (normalized === '') {
                                      updateSlot(section.localId, slot.localId, 'maxPoints', '')
                                      return
                                    }
                                    const parsedPct = Number(normalized)
                                    const nextPts = Number.isFinite(parsedPct)
                                      ? (Math.round(parsedPct * 10) / 100).toFixed(2)
                                      : raw
                                    updateSlot(section.localId, slot.localId, 'maxPoints', nextPts)
                                  }}
                                  onBlur={() => {
                                    if (!showPercent) return
                                    const draft = percentDrafts[slot.localId]
                                    if (draft === undefined) return
                                    const normalized = draft.trim().replace(',', '.')
                                    if (normalized === '' || Number.isFinite(Number(normalized))) {
                                      setPercentDrafts((prev) => {
                                        if (!(slot.localId in prev)) return prev
                                        const next = { ...prev }
                                        delete next[slot.localId]
                                        return next
                                      })
                                    }
                                  }}
                                  className={cn(
                                    ds.field,
                                    'mt-1 h-9 text-xs tabular-nums',
                                    slotPointsHighlighted &&
                                      'border-[#c2415b] bg-[#fff1f3] font-bold text-[#9f1239] ring-2 ring-[#f3bdc9]',
                                  )}
                                />
                                {slotPointsInvalid && (
                                  <p className="mt-0.5 text-[11px] font-semibold text-[#9f1239]">
                                    {showPercent ? '0% < x ≤ 100%' : '0.01 – 10.00'}
                                  </p>
                                )}
                              </div>
                            </div>

                            {!isTextWriting && (
                              <div className="mt-2.5 flex flex-wrap items-center gap-4 rounded-lg border border-[#CBD8E6] bg-white px-3 py-2 text-xs font-semibold text-[#0F2854]">
                                {archetype === 'AI_ROLEPLAY' ? (
                                  <span className="inline-flex items-center gap-1.5 rounded-lg border border-[#CBD8E6] bg-[#F4F8FC] px-2.5 py-1 text-xs font-semibold text-[#0F2854]">
                                    <Lock className="size-3.5 shrink-0 text-[#1C4D8D]" aria-hidden="true" />
                                    Số lần ghi âm lại: 0 lần (hội thoại trực tiếp)
                                  </span>
                                ) : (
                                  <label className="flex items-center gap-2">
                                    Số lần ghi âm lại mỗi {archetype === 'ORAL_CLOZE_READ_ALOUD' ? 'từ' : 'câu'}
                                    <input
                                      id={`slot-re-recordings-${slot.localId}`}
                                      className="w-20 rounded-lg border border-[#9EB7D2] px-2 py-1.5"
                                      type="number" min={0} max={2} step={1} value={slot.maxReRecordings}
                                      onChange={event => updateSlot(section.localId, slot.localId, 'maxReRecordings', event.target.value)}
                                    />
                                  </label>
                                )}
                                <label className="flex items-center gap-2">
                                  <input type="checkbox" checked={slot.allowRecordingPlayback}
                                    onChange={event => updateSlot(section.localId, slot.localId, 'allowRecordingPlayback', event.target.checked)} />
                                  Cho phép nghe lại bản ghi của mình
                                </label>
                                <span className="font-normal text-[#486281]">
                                  {archetype === 'AI_ROLEPLAY'
                                    ? 'Đóng vai tương tác trực tiếp với AI, không ghi đè lượt trả lời.'
                                    : slot.maxReRecordings === '0'
                                      ? 'Chỉ ghi âm một lần, tự gửi khi dừng.'
                                      : 'Không tính lần ghi âm đầu tiên.'}
                                </span>
                              </div>
                            )}
                            <SlotRulesEditor code={qt?.code} archetypeCode={qt?.archetypeCode} groups={slot.itemGroups??[]} roles={slot.roleplayRules}
                              onGroups={v=>updateSlot(section.localId,slot.localId,'itemGroups',v)}
                              onRoles={v=>updateSlot(section.localId,slot.localId,'roleplayRules',v)} />
                            {archetype === 'ORAL_CLOZE_READ_ALOUD' && (
                              <div className="mt-3 space-y-3 rounded-xl bg-blue-50 p-3">
                                <div className="flex flex-wrap items-end gap-4">
                                {(['passageCount', 'count'] as const).map((key) => {
                                  const currentGroup = slot.itemGroups?.[0]
                                  const currentPassages = Math.max(1, currentGroup?.passageCount ?? 1)
                                  const currentCount = Math.max(
                                    currentPassages,
                                    currentGroup?.count ?? (Number(slot.minSubItems) || currentPassages),
                                  )
                                  const draftValue = clozeDrafts[slot.localId]?.[key]
                                  const inputValue =
                                    draftValue !== undefined
                                      ? draftValue
                                      : String(
                                          currentGroup?.[key] ??
                                            (key === 'count' ? slot.minSubItems : ''),
                                        )
                                  return (
                                    <label
                                      key={key}
                                      className="grid gap-1 text-xs font-semibold text-blue-950"
                                    >
                                      {key === 'count' ? 'Tổng số từ khuyết' : 'Số đoạn văn'}
                                      <input
                                        id={`slot-cloze-${key}-${slot.localId}`}
                                        type="number"
                                        min={key === 'count' ? currentPassages : 1}
                                        max={20}
                                        className="w-32 rounded-lg border bg-white p-2"
                                        value={inputValue}
                                        placeholder="Đề cũ"
                                        onChange={(event) => {
                                          const raw = event.target.value
                                          setClozeDrafts((prev) => ({
                                            ...prev,
                                            [slot.localId]: { ...prev[slot.localId], [key]: raw },
                                          }))
                                          if (!raw.trim()) return
                                          const parsed = Number(raw)
                                          if (!Number.isInteger(parsed)) return
                                          if (key === 'passageCount') {
                                            if (parsed < 1 || parsed > 20) return
                                            const nextCount = Math.max(
                                              parsed,
                                              Math.min(20, currentCount),
                                            )
                                            updateSlot(section.localId, slot.localId, 'itemGroups', [
                                              clozeGroup(parsed, nextCount, currentGroup),
                                            ])
                                          } else {
                                            if (parsed < currentPassages || parsed > 20) return
                                            updateSlot(section.localId, slot.localId, 'itemGroups', [
                                              clozeGroup(currentPassages, parsed, currentGroup),
                                            ])
                                          }
                                        }}
                                        onBlur={() => {
                                          const raw = clozeDrafts[slot.localId]?.[key]
                                          setClozeDrafts((prev) => {
                                            const nextSlot = { ...prev[slot.localId] }
                                            delete nextSlot[key]
                                            return { ...prev, [slot.localId]: nextSlot }
                                          })
                                          if (raw === undefined) return
                                          const parsed = Math.trunc(Number(raw))
                                          if (key === 'passageCount') {
                                            const nextPassageCount = Math.max(
                                              1,
                                              Math.min(
                                                20,
                                                Number.isFinite(parsed) && parsed > 0 ? parsed : 1,
                                              ),
                                            )
                                            const nextCount = Math.max(
                                              nextPassageCount,
                                              Math.min(20, currentCount),
                                            )
                                            updateSlot(section.localId, slot.localId, 'itemGroups', [
                                              clozeGroup(nextPassageCount, nextCount, currentGroup),
                                            ])
                                          } else {
                                            const nextCount = Math.max(
                                              currentPassages,
                                              Math.min(
                                                20,
                                                Number.isFinite(parsed) && parsed > 0
                                                  ? parsed
                                                  : currentPassages,
                                              ),
                                            )
                                            updateSlot(section.localId, slot.localId, 'itemGroups', [
                                              clozeGroup(currentPassages, nextCount, currentGroup),
                                            ])
                                          }
                                        }}
                                      />
                                    </label>
                                  )
                                })}
                                {!slot.itemGroups?.length && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      updateSlot(section.localId, slot.localId, 'itemGroups', [
                                        clozeGroup(1, 5),
                                      ])
                                    }}
                                    className="inline-flex h-10 items-center rounded-lg border border-[#4988C4] bg-white px-3 text-xs font-bold text-[#1C4D8D] hover:bg-[#E7F3FB]"
                                  >
                                    Bật tách từ khuyết chuẩn (1 đoạn · 5 từ)
                                  </button>
                                )}
                                </div>
                                {slot.itemGroups?.[0]?.passageCount != null && (() => {
                                  const cg = slot.itemGroups[0]
                                  return (
                                    <div className="flex flex-wrap items-center gap-3 border-t border-blue-200/80 pt-2.5 text-xs">
                                      <label className="flex items-center gap-1.5 font-semibold text-blue-950">
                                        Thiếu âm cuối (-s/-es/-ed)
                                        <select
                                          aria-label="Tỷ lệ điểm khi thiếu âm cuối"
                                          value={String(cg.missingEndingScorePercent ?? 50)}
                                          onChange={(e) =>
                                            updateSlot(section.localId, slot.localId, 'itemGroups', [
                                              {
                                                ...cg,
                                                missingEndingScorePercent: Number(e.target.value),
                                              },
                                            ])
                                          }
                                          className="h-8 rounded-lg border border-[#9EB7D2] bg-white px-2 text-xs font-bold text-[#0F2854]"
                                        >
                                          <option value="50">50% điểm (mặc định)</option>
                                          <option value="0">0% điểm</option>
                                          <option value="25">25% điểm</option>
                                          <option value="75">75% điểm</option>
                                        </select>
                                      </label>
                                      <label className="flex items-center gap-1.5 font-semibold text-blue-950">
                                        Ngưỡng phát âm rõ
                                        <select
                                          aria-label="Ngưỡng phát âm đạt điểm tối đa"
                                          value={String(cg.fullCreditAccuracyThreshold ?? 70)}
                                          onChange={(e) =>
                                            updateSlot(section.localId, slot.localId, 'itemGroups', [
                                              {
                                                ...cg,
                                                fullCreditAccuracyThreshold: Number(e.target.value),
                                              },
                                            ])
                                          }
                                          className="h-8 rounded-lg border border-[#9EB7D2] bg-white px-2 text-xs font-bold text-[#0F2854]"
                                        >
                                          <option value="60">≥ 60/100</option>
                                          <option value="70">≥ 70/100 (mặc định)</option>
                                          <option value="80">≥ 80/100</option>
                                        </select>
                                      </label>
                                      <label className="inline-flex cursor-pointer items-center gap-1.5 font-semibold text-blue-950">
                                        <input
                                          type="checkbox"
                                          checked={Boolean(cg.autoApproveClearMatches)}
                                          onChange={(e) =>
                                            updateSlot(section.localId, slot.localId, 'itemGroups', [
                                              {
                                                ...cg,
                                                autoApproveClearMatches: e.target.checked,
                                              },
                                            ])
                                          }
                                          className="size-4 rounded border-[#4988C4] accent-[#1C4D8D]"
                                        />
                                        Tự duyệt từ đọc rõ khớp ngưỡng
                                      </label>
                                    </div>
                                  )
                                })()}
                              </div>
                            )}
                            {showSubItemsBox && archetype !== 'ORAL_CLOZE_READ_ALOUD' && (
                              <div
                                className={cn(
                                  'mt-2.5 flex flex-wrap items-end gap-3 rounded-lg border bg-white px-3 py-2',
                                  slotSubItemsInvalid
                                    ? 'border-[#c2415b] ring-1 ring-[#f3bdc9]'
                                    : 'border-[#CBD8E6]',
                                )}
                              >
                                <span
                                  className={cn(
                                    'text-xs font-semibold',
                                    slotSubItemsInvalid ? 'text-[#9f1239]' : 'text-[#0F2854]',
                                  )}
                                >
                                  Số câu con:
                                </span>
                                <div className="flex items-center gap-1.5">
                                  <label
                                    htmlFor={`slot-min-sub-${slot.localId}`}
                                    className="text-xs font-medium text-[#1E3A5F]"
                                  >
                                    Tối thiểu
                                  </label>
                                  <input
                                    id={`slot-min-sub-${slot.localId}`}
                                    type="number"
                                    min={archMeta.minSubItemsFloor}
                                    max={archMeta.maxSubItemsCeiling}
                                    step={1}
                                    aria-invalid={slotSubItemsInvalid}
                                    readOnly={!!slot.itemGroups?.length} value={slot.minSubItems}
                                    onChange={(event) =>
                                      updateSlot(
                                        section.localId,
                                        slot.localId,
                                        'minSubItems',
                                        event.target.value,
                                      )
                                    }
                                    className={cn(
                                      ds.field,
                                      'h-8 w-20 text-xs tabular-nums',
                                      slotSubItemsInvalid &&
                                        'border-[#c2415b] bg-[#fff1f3] text-[#9f1239]',
                                    )}
                                  />
                                </div>
                                <div className="flex items-center gap-1.5">
                                  <label
                                    htmlFor={`slot-max-sub-${slot.localId}`}
                                    className="text-xs font-medium text-[#1E3A5F]"
                                  >
                                    Tối đa
                                  </label>
                                  <input
                                    id={`slot-max-sub-${slot.localId}`}
                                    type="number"
                                    min={archMeta.minSubItemsFloor}
                                    max={archMeta.maxSubItemsCeiling}
                                    step={1}
                                    aria-invalid={slotSubItemsInvalid}
                                    readOnly={!!slot.itemGroups?.length} value={slot.maxSubItems}
                                    onChange={(event) =>
                                      updateSlot(
                                        section.localId,
                                        slot.localId,
                                        'maxSubItems',
                                        event.target.value,
                                      )
                                    }
                                    className={cn(
                                      ds.field,
                                      'h-8 w-20 text-xs tabular-nums',
                                      slotSubItemsInvalid &&
                                        'border-[#c2415b] bg-[#fff1f3] text-[#9f1239]',
                                    )}
                                  />
                                </div>
                                {slotSubItemsInvalid && (
                                  <span className="text-[11px] font-semibold text-[#9f1239]">
                                    {archMeta.minSubItemsFloor}–{archMeta.maxSubItemsCeiling} (Tối
                                    thiểu ≤ Tối đa)
                                  </span>
                                )}
                              </div>
                            )}

                            <CollapsibleDetails
                              className={cn(
                                'mt-2.5 rounded-lg border bg-white px-3 py-2',
                                slotHasAdvancedIssue
                                  ? 'border-[#c2415b] ring-1 ring-[#f3bdc9]'
                                  : 'border-[#DCE6F2]',
                              )}
                              defaultOpen={
                                slotHasAdvancedIssue ||
                                (!(
                                  archetype === 'ORAL_CLOZE_READ_ALOUD' ||
                                  archetype === 'TEXT_WRITING' ||
                                  archetype === 'ORAL_REPRODUCTION'
                                ) &&
                                  (!archMeta.isSimpleStandard ||
                                    slot.gradingMode !== 'TRANSCRIPT_RUBRIC' ||
                                    slot.inputMode !== 'VoiceOnly' ||
                                    slot.hasFollowUp))
                              }
                            >
                              <summary className="flex cursor-pointer list-none items-center justify-between gap-2 text-xs font-semibold text-[#1C4D8D]">
                                <span>Quy chế làm bài &amp; Chấm điểm</span>
                                <span className="flex flex-wrap items-center gap-1 font-normal text-[#49698C]">
                                  {isTextWriting ? (
                                    <span>Bài viết văn bản · Không ghi âm</span>
                                  ) : isMandatoryVoiceOnly ? (
                                    <span>Bắt buộc ghi âm</span>
                                  ) : (
                                    <span>
                                      {slot.inputMode === 'VoiceOnly'
                                        ? 'Chỉ ghi âm'
                                        : `Sửa ${slot.transcriptBufferSeconds || 60}s`}
                                    </span>
                                  )}
                                  <span>· {getGradingModeMeta(effectiveSlotGradingMode).shortLabel}</span>
                                  {showFollowUpControl && slot.hasFollowUp && (
                                    <span>· Phụ ≤ {slot.maxFollowUpQuestions}</span>
                                  )}
                                </span>
                              </summary>

                              <div className="mt-2.5 space-y-2.5 border-t border-[#EEF3F8] pt-2.5">
                                {isTextWriting ? (
                                  <div className="flex flex-wrap items-center gap-2 text-xs">
                                    <span className="inline-flex items-center gap-1 rounded-full border border-[#a9dfc7] bg-[#eaf8f1] px-2.5 py-0.5 font-semibold text-[#14765e]">
                                      <PenLine className="size-3" aria-hidden="true" />
                                      Hình thức: Bài viết văn bản (Không ghi âm)
                                    </span>
                                    <span className={ds.successChip}>
                                      Cách chấm khóa: {getGradingModeMeta('TEXT_RUBRIC').label}
                                    </span>
                                  </div>
                                ) : (
                                  <div className="grid gap-2.5 md:grid-cols-3">
                                    <div>
                                      {isMandatoryVoiceOnly ? (
                                        <div>
                                          <span className="text-[11px] font-semibold text-[#1E3A5F]">
                                            Hình thức trả lời
                                          </span>
                                          <div className="mt-1 flex h-9 items-center gap-1.5 rounded-lg border border-[#efd092] bg-[#fffaf0] px-2.5 text-xs font-semibold text-[#94600e]">
                                            <Lock className="size-3.5 shrink-0" aria-hidden="true" />
                                            <span className="truncate">Bắt buộc ghi âm (VoiceOnly)</span>
                                          </div>
                                        </div>
                                      ) : (
                                        <div>
                                          <label
                                            htmlFor={`slot-mode-${slot.localId}`}
                                            className="text-[11px] font-semibold text-[#1E3A5F]"
                                          >
                                            Chế độ trả lời
                                          </label>
                                          <select
                                            id={`slot-mode-${slot.localId}`}
                                            value={slot.inputMode}
                                            onChange={(e) =>
                                              updateSlot(
                                                section.localId,
                                                slot.localId,
                                                'inputMode',
                                                e.target.value as BlueprintInputMode,
                                              )
                                            }
                                            className={cn(ds.field, 'mt-1 h-9 text-xs')}
                                          >
                                            <option value="VoiceOnly">Chỉ ghi âm (mặc định)</option>
                                            <option value="VoiceWithTranscriptEdit">
                                              Ghi âm + Sửa văn bản nhận diện
                                            </option>
                                          </select>
                                        </div>
                                      )}
                                    </div>

                                    {!isMandatoryVoiceOnly &&
                                      slot.inputMode === 'VoiceWithTranscriptEdit' && (
                                        <div>
                                          <label
                                            htmlFor={`slot-buffer-${slot.localId}`}
                                            className="text-[11px] font-semibold text-[#1E3A5F]"
                                          >
                                            Sửa nhận diện (giây)
                                          </label>
                                          <input
                                            id={`slot-buffer-${slot.localId}`}
                                            type="number"
                                            min={10}
                                            max={300}
                                            step={5}
                                            value={slot.transcriptBufferSeconds}
                                            placeholder="10–300"
                                            onChange={(e) =>
                                              updateSlot(
                                                section.localId,
                                                slot.localId,
                                                'transcriptBufferSeconds',
                                                e.target.value,
                                              )
                                            }
                                            className={cn(ds.field, 'mt-1 h-9 text-xs tabular-nums')}
                                          />
                                        </div>
                                      )}

                                    <div>
                                      {showGradingModeSelect ? (
                                        <div>
                                          <label
                                            htmlFor={`slot-grading-${slot.localId}`}
                                            className="text-[11px] font-semibold text-[#1E3A5F]"
                                          >
                                            Cách chấm điểm
                                          </label>
                                          <select
                                            id={`slot-grading-${slot.localId}`}
                                            value={effectiveSlotGradingMode}
                                            onChange={(e) =>
                                              updateSlot(
                                                section.localId,
                                                slot.localId,
                                                'gradingMode',
                                                e.target.value as SlotGradingMode,
                                              )
                                            }
                                            className={cn(ds.field, 'mt-1 h-9 text-xs')}
                                          >
                                            {archMeta.allowedGradingModes.map((mode) => (
                                              <option key={mode} value={mode}>
                                                {getGradingModeMeta(mode).label}
                                              </option>
                                            ))}
                                          </select>
                                        </div>
                                      ) : (
                                        <div>
                                          <span className="text-[11px] font-semibold text-[#1E3A5F]">
                                            Cách chấm điểm
                                          </span>
                                          <div className="mt-1 flex h-9 items-center gap-1.5 rounded-lg border border-[#CBD8E6] bg-[#F4F8FC] px-2.5 text-xs font-semibold text-[#0F2854]">
                                            <Lock
                                              className="size-3.5 shrink-0 text-[#1C4D8D]"
                                              aria-hidden="true"
                                            />
                                            <span className="truncate">
                                              {getGradingModeMeta(effectiveSlotGradingMode).label}
                                            </span>
                                          </div>
                                        </div>
                                      )}
                                    </div>

                                    {showFollowUpControl && (
                                      <div className="flex flex-wrap items-end gap-2">
                                        <label className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-lg border border-[#CBD8E6] bg-[#F8FBFD] px-2.5 text-xs font-semibold text-[#0F2854]">
                                          <input
                                            type="checkbox"
                                            checked={slot.hasFollowUp}
                                            onChange={(e) =>
                                              updateSlot(
                                                section.localId,
                                                slot.localId,
                                                'hasFollowUp',
                                                e.target.checked,
                                              )
                                            }
                                            className="size-3.5 accent-[#1C4D8D]"
                                          />
                                          Câu hỏi phụ
                                        </label>
                                        {slot.hasFollowUp && (
                                          <div className="w-24">
                                            <label
                                              htmlFor={`slot-fu-${slot.localId}`}
                                              className="text-[11px] font-semibold text-[#1E3A5F]"
                                            >
                                              Tối đa (1–5)
                                            </label>
                                            <input
                                              id={`slot-fu-${slot.localId}`}
                                              type="number"
                                              min={1}
                                              max={5}
                                              step={1}
                                              value={slot.maxFollowUpQuestions}
                                              onChange={(e) =>
                                                updateSlot(
                                                  section.localId,
                                                  slot.localId,
                                                  'maxFollowUpQuestions',
                                                  e.target.value,
                                                )
                                              }
                                              aria-invalid={
                                                validationIssue?.fieldId === `slot-fu-${slot.localId}`
                                              }
                                              className={cn(
                                                ds.field,
                                                'mt-1 h-9 text-xs tabular-nums',
                                                validationIssue?.fieldId ===
                                                  `slot-fu-${slot.localId}` &&
                                                  'border-[#c2415b] bg-[#fff1f3] text-[#9f1239]',
                                              )}
                                            />
                                          </div>
                                        )}
                                      </div>
                                    )}
                                  </div>
                                )}

                                {hasSecondRuleRow && (
                                  <div className="space-y-2.5 border-t border-[#EEF3F8] pt-2.5">
                                    {(archMeta.supportsAudioStimulus ||
                                      archMeta.supportsNotepad ||
                                      archMeta.supportsKeepStimulusVisible ||
                                      archetype === 'ORAL_REPRODUCTION' ||
                                      archetype === 'AUDIO_PROMPT_ORAL') && (
                                      <div className="flex flex-wrap items-center gap-2 text-xs">
                                        {archMeta.supportsAudioStimulus && (
                                          <div className="flex flex-wrap items-center gap-2">
                                            <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-[#CBD8E6] bg-[#F8FBFD] px-2.5 py-1 font-semibold text-[#0F2854]">
                                              <input
                                                type="checkbox"
                                                checked={slot.useAudioStimulus}
                                                onChange={(e) =>
                                                  updateSlot(
                                                    section.localId,
                                                    slot.localId,
                                                    'useAudioStimulus',
                                                    e.target.checked,
                                                  )
                                                }
                                                className="size-3.5 accent-[#1C4D8D]"
                                              />
                                              Kèm tệp âm thanh ngữ liệu (Audio R2)
                                            </label>
                                            {slot.useAudioStimulus && (
                                              <div className="flex flex-wrap items-center gap-1.5">
                                                <label
                                                  htmlFor={`slot-audio-plays-${slot.localId}`}
                                                  className="font-semibold text-[#1E3A5F]"
                                                >
                                                  Số lượt nghe tối đa (1–5)
                                                </label>
                                                <input
                                                  id={`slot-audio-plays-${slot.localId}`}
                                                  type="number"
                                                  min={1}
                                                  max={5}
                                                  step={1}
                                                  value={slot.maxAudioPlays}
                                                  onChange={(e) =>
                                                    updateSlot(
                                                      section.localId,
                                                      slot.localId,
                                                      'maxAudioPlays',
                                                      e.target.value,
                                                    )
                                                  }
                                                  className={cn(
                                                    ds.field,
                                                    'h-8 w-16 px-2 text-center tabular-nums',
                                                  )}
                                                />
                                                <span className="text-[11px] font-medium text-[#1C4D8D]">
                                                  (Bật Audio yêu cầu câu chọn từ Ngân hàng phải có file nghe R2)
                                                </span>
                                              </div>
                                            )}
                                          </div>
                                        )}
                                        {archMeta.supportsNotepad && (
                                          <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-[#CBD8E6] bg-[#F8FBFD] px-2.5 py-1 font-semibold text-[#0F2854]">
                                            <input
                                              type="checkbox"
                                              checked={slot.allowNotepad}
                                              onChange={(e) =>
                                                updateSlot(
                                                  section.localId,
                                                  slot.localId,
                                                  'allowNotepad',
                                                  e.target.checked,
                                                )
                                              }
                                              className="size-3.5 accent-[#1C4D8D]"
                                            />
                                            Bật bảng nháp (Notepad)
                                          </label>
                                        )}
                                        {archMeta.supportsKeepStimulusVisible && (
                                          <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-[#CBD8E6] bg-[#F8FBFD] px-2.5 py-1 font-semibold text-[#0F2854]">
                                            <input
                                              type="checkbox"
                                              checked={slot.keepStimulusVisible}
                                              onChange={(e) =>
                                                updateSlot(
                                                  section.localId,
                                                  slot.localId,
                                                  'keepStimulusVisible',
                                                  e.target.checked,
                                                )
                                              }
                                              className="size-3.5 accent-[#1C4D8D]"
                                            />
                                            Giữ ngữ liệu khi trả lời
                                          </label>
                                        )}
                                        {archetype === 'ORAL_REPRODUCTION' && (
                                          <span className="inline-flex items-center gap-1 rounded-full border border-[#cfc0ef] bg-[#f2edfc] px-2.5 py-0.5 text-[11px] font-semibold text-[#5b34a6]">
                                            <Lock className="size-3" aria-hidden="true" />
                                            Tự động ẩn bài viết nguồn khi thí sinh trình bày
                                          </span>
                                        )}
                                        {archetype === 'AUDIO_PROMPT_ORAL' && (
                                          <span className="inline-flex items-center gap-1 rounded-full border border-[#99d8e6] bg-[#ebf9fc] px-2.5 py-0.5 text-[11px] font-semibold text-[#0e6b7e]">
                                            <Lock className="size-3" aria-hidden="true" />
                                            Ẩn đề chữ · Chỉ phát clip âm thanh câu hỏi
                                          </span>
                                        )}
                                      </div>
                                    )}

                                    {archMeta.requiresContextSource && (
                                      <div>
                                        <label
                                          htmlFor={`slot-source-${slot.localId}`}
                                          className="text-[11px] font-semibold text-[#1E3A5F]"
                                        >
                                          Vị trí nguồn đối chiếu (đứng trước) *
                                        </label>
                                        {priorSlotOptions.length === 0 ? (
                                          <p className="mt-1 rounded-lg border border-[#efd092] bg-[#fff8eb] px-3 py-1.5 text-xs font-medium text-[#855209]">
                                            Cần ít nhất 1 vị trí đứng trước để đối chiếu.
                                          </p>
                                        ) : (
                                          <select
                                            id={`slot-source-${slot.localId}`}
                                            value={slot.contextSourceLocalId}
                                            onChange={(e) =>
                                              updateSlot(
                                                section.localId,
                                                slot.localId,
                                                'contextSourceLocalId',
                                                e.target.value,
                                              )
                                            }
                                            aria-invalid={
                                              validationIssue?.fieldId ===
                                              `slot-source-${slot.localId}`
                                            }
                                            className={cn(
                                              ds.field,
                                              'mt-1 h-9 text-xs',
                                              validationIssue?.fieldId ===
                                                `slot-source-${slot.localId}` &&
                                                'border-[#c2415b] bg-[#fff1f3] text-[#9f1239]',
                                            )}
                                          >
                                            <option value="">-- Chọn vị trí nguồn --</option>
                                            {priorSlotOptions.map((candidate) => (
                                              <option
                                                key={candidate.localId}
                                                value={candidate.localId}
                                              >
                                                Phần {candidate.sectionIndex + 1} · Vị trí{' '}
                                                {candidate.sectionIndex + 1}.{candidate.slotIndex + 1}{' '}
                                                (Câu {candidate.globalOrderIndex} ·{' '}
                                                {candidate.questionTypeName})
                                              </option>
                                            ))}
                                          </select>
                                        )}
                                      </div>
                                    )}
                                  </div>
                                )}
                                <CollapsibleDetails
                                  defaultOpen={Boolean(
                                    slot.rubric ||
                                      slot.scoringRuleNotes.trim() ||
                                      slot.authoringGuidelineNotes.trim(),
                                  )}
                                  className="rounded-lg border border-[#DCE8F2] bg-[#F8FBFD] px-3 py-2"
                                >
                                  <summary className="cursor-pointer text-[11px] font-semibold text-[#1C4D8D]">
                                    Barem riêng &amp; ghi chú quy chế cho vị trí này (để trống = kế thừa từ Phần)
                                  </summary>
                                  {isVisible && archetype !== 'ORAL_CLOZE_READ_ALOUD' && (
                                    <div className="mt-2">
                                      <BlueprintSectionRubricEditor
                                        courseId={courseId}
                                        sectionLocalId={slot.localId}
                                        sectionTitle={qt?.name ?? `Vị trí ${slotIndex + 1}`}
                                        isEnglishCourse={isEnglishCourse}
                                        rubric={slot.rubric}
                                        disabled={saving}
                                        scope="slot"
                                        onChange={(nextRubric) =>
                                          updateSlot(section.localId, slot.localId, 'rubric', nextRubric)
                                        }
                                      />
                                    </div>
                                  )}
                                  <div className="mt-2 grid gap-2 md:grid-cols-2">
                                    <div>
                                      <div className="flex items-center justify-between gap-2">
                                        <label
                                          htmlFor={`slot-scoring-rule-${slot.localId}`}
                                          className="text-[11px] font-semibold text-[#1E3A5F]"
                                        >
                                          Quy chế chấm riêng (bổ sung)
                                        </label>
                                        <span className="text-[10px] text-[#49698C] tabular-nums">
                                          {slot.scoringRuleNotes.length}/2000
                                        </span>
                                      </div>
                                      <textarea
                                        id={`slot-scoring-rule-${slot.localId}`}
                                        rows={2}
                                        maxLength={2000}
                                        value={slot.scoringRuleNotes}
                                        placeholder="Để trống để dùng chung quy chế chấm của Phần..."
                                        onChange={(e) =>
                                          updateSlot(
                                            section.localId,
                                            slot.localId,
                                            'scoringRuleNotes',
                                            e.target.value,
                                          )
                                        }
                                        className={cn(
                                          ds.field,
                                          'mt-1 min-h-14 resize-y py-1.5 text-xs',
                                          validationIssue?.fieldId ===
                                            `slot-scoring-rule-${slot.localId}` &&
                                            'border-[#c2415b] bg-[#fff1f3]',
                                        )}
                                      />
                                    </div>
                                    <div>
                                      <div className="flex items-center justify-between gap-2">
                                        <label
                                          htmlFor={`slot-authoring-guide-${slot.localId}`}
                                          className="text-[11px] font-semibold text-[#1E3A5F]"
                                        >
                                          Quy chuẩn soạn đề riêng (bổ sung)
                                        </label>
                                        <span className="text-[10px] text-[#49698C] tabular-nums">
                                          {slot.authoringGuidelineNotes.length}/2000
                                        </span>
                                      </div>
                                      <textarea
                                        id={`slot-authoring-guide-${slot.localId}`}
                                        rows={2}
                                        maxLength={2000}
                                        value={slot.authoringGuidelineNotes}
                                        placeholder="Để trống để dùng chung quy chuẩn soạn đề của Phần..."
                                        onChange={(e) =>
                                          updateSlot(
                                            section.localId,
                                            slot.localId,
                                            'authoringGuidelineNotes',
                                            e.target.value,
                                          )
                                        }
                                        className={cn(
                                          ds.field,
                                          'mt-1 min-h-14 resize-y py-1.5 text-xs',
                                          validationIssue?.fieldId ===
                                            `slot-authoring-guide-${slot.localId}` &&
                                            'border-[#c2415b] bg-[#fff1f3]',
                                        )}
                                      />
                                    </div>
                                  </div>
                                </CollapsibleDetails>
                              </div>
                            </CollapsibleDetails>
                          </div>
                        )
                      })}
                    </div>
                  </div>
                )
              })}
            </div>
          </div>
        </form>
      )}

      {previewVersion && (
        <FormDialog
          title={`Khung đề v${previewVersion.version}: ${previewVersion.name}`}
          eyebrow={previewVersion.courseCode}
          icon={History}
          size="3xl"
          maxHeight="max-h-[min(92dvh,840px)]"
          onClose={() => setPreviewVersion(null)}
          footer={
            <div className="flex flex-wrap items-center justify-end gap-2">
              <button
                type="button"
                className={ds.outlineButton}
                onClick={() => runWithDirtyGuard(() => applyVersionToEditor(previewVersion))}
              >
                <Copy className="size-4" aria-hidden="true" />
                Nạp vào trình sửa
              </button>
              {!previewVersion.isActive && (
                <button
                  type="button"
                  disabled={activatingVersionId !== null || saving}
                  className={ds.primaryButton}
                  onClick={() =>
                    runWithDirtyGuard(
                      () => void handleActivateVersion(previewVersion.id, previewVersion.version),
                    )
                  }
                >
                  <CheckCircle2 className="size-4" aria-hidden="true" />
                  {activatingVersionId === previewVersion.id
                    ? 'Đang kích hoạt…'
                    : `Chọn v${previewVersion.version} làm bản hoạt động`}
                </button>
              )}
            </div>
          }
        >
          <div className="space-y-3.5">
            <div className="flex flex-wrap items-center gap-2 rounded-xl border border-[#CBD8E6] bg-white px-3.5 py-2 text-xs font-semibold text-[#1E3A5F]">
              <span className="inline-flex items-center gap-1 font-bold text-[#0F2854]">
                <Clock3 className="size-3.5 text-[#1C4D8D]" aria-hidden="true" />
                {previewVersion.durationMinutes} phút
              </span>
              <span className="text-[#9EB7D2]">·</span>
              <span className="font-bold text-[#0F2854]">
                {previewVersion.sections.length} Phần · {previewVersion.totalQuestions} câu hỏi
              </span>
              {!isEnglishCourseCode(
                previewVersion.courseCode,
                previewVersion.academicProgramCode ?? academicProgramCode,
              ) && (
                <>
                  <span className="text-[#9EB7D2]">·</span>
                  <span>
                    Dễ {previewVersion.easyCount} / TB {previewVersion.mediumCount} / Khó{' '}
                    {previewVersion.hardCount}
                  </span>
                </>
              )}
            </div>
            <div
              className={cn(
                'grid gap-3.5',
                previewVersion.sections.length >= 2 && 'lg:grid-cols-2',
              )}
            >
              {previewVersion.sections.map((sec) => (
                <div key={sec.id} className="rounded-xl border border-[#CBD8E6] bg-white p-3.5">
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E2ECF5] pb-2">
                    <h4 className="text-sm font-bold text-[#0F2854]">
                      {formatSectionHeading(sec.orderIndex, sec.title)}
                    </h4>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className={ds.infoChip}>{sec.durationMinutes} phút</span>
                    </div>
                  </div>
                  {sec.description && (
                    <p className="mt-1.5 text-xs text-[#1E3A5F]">{sec.description}</p>
                  )}
                  {sec.scoringRuleNotes && (
                    <p className="mt-1.5 rounded-lg border border-[#DCE8F2] bg-[#F8FBFD] px-2.5 py-1.5 text-[11px] whitespace-pre-wrap text-[#1E3A5F]">
                      <strong className="text-[#0F2854]">Quy chế chấm: </strong>
                      {sec.scoringRuleNotes}
                    </p>
                  )}
                  {sec.authoringGuidelineNotes && (
                    <p className="mt-1.5 rounded-lg border border-[#DCE8F2] bg-[#F8FBFD] px-2.5 py-1.5 text-[11px] whitespace-pre-wrap text-[#1E3A5F]">
                      <strong className="text-[#0F2854]">Quy chuẩn soạn đề: </strong>
                      {sec.authoringGuidelineNotes}
                    </p>
                  )}
                  <div className="mt-2 divide-y divide-[#EEF3F8]">
                    {sec.slots.map((slot) => {
                      const slotArch = normalizeQuestionArchetype(slot.archetypeCode)
                      const slotMeta = getArchetypeMeta(slotArch)
                      const sourceRef = resolveContextSourceLabel(previewVersion, slot)
                      const minSub = slot.minSubItems ?? 0
                      const maxSub = slot.maxSubItems ?? 0
                      return (
                        <div key={slot.id} className="space-y-1.5 py-2 text-xs text-[#1E3A5F]">
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <strong className="text-[#0F2854]">
                                Câu {slot.globalOrderIndex}:
                              </strong>{' '}
                              {slot.questionTypeName}
                              {!isEnglishCourseCode(
                                previewVersion.courseCode,
                                previewVersion.academicProgramCode ?? academicProgramCode,
                              ) && (
                                <>
                                  {' · '}
                                  {DIFFICULTY_LABELS[slot.difficulty] ?? slot.difficulty} ·{' '}
                                  {slot.bloomLevel ?? 'Mức Bloom linh hoạt'} ·{' '}
                                  {slot.cloCode ?? 'Bất kỳ CLO'}
                                </>
                              )}
                            </div>
                            <span className={cn(ds.successChip, 'shrink-0 tabular-nums')}>
                              {slot.maxPoints.toFixed(2)} đ
                            </span>
                          </div>
                          <div className="flex flex-wrap items-center gap-1">
                            <span className={ARCHETYPE_BADGE_CLASSES[slotMeta.badgeTone]}>
                              {slotMeta.shortLabel}
                            </span>
                            {slot.itemGroups?.map(group => (
                              <span key={group.code} className={ds.infoChip}>
                                {group.passageCount != null
                                  ? `${group.label} · ${group.passageCount} đoạn · ${group.count} từ`
                                  : `${group.label} · ${group.count} câu × ${group.weight}`}
                              </span>
                            ))}
                            {slot.roleplayRules && <span className={ds.infoChip}>Hai vai · {slot.roleplayRules.minCues}–{slot.roleplayRules.maxCues} gợi ý</span>}
                            {maxSub > 0 && (
                              <span className={ds.infoChip}>
                                {minSub === maxSub
                                  ? `${minSub} câu con`
                                  : `${minSub}–${maxSub} câu con`}
                              </span>
                            )}
                            {slotArch !== 'TEXT_WRITING' && (
                              <span className={ds.mutedChip}>
                                Ghi lại {slot.maxReRecordings ?? 1} lần · {slot.allowRecordingPlayback === false ? 'Không nghe lại' : 'Được nghe lại'}
                              </span>
                            )}
                            {slot.maxAudioPlays != null && (
                              <span className={ds.infoChip}>
                                Audio tối đa {slot.maxAudioPlays} lần
                              </span>
                            )}
                            {slot.allowNotepad && <span className={ds.mutedChip}>Bảng nháp</span>}
                            {!slotMeta.isSimpleStandard && slot.keepStimulusVisible === false && (
                              <span className={ds.mutedChip}>Ẩn ngữ liệu khi trả lời</span>
                            )}
                            {sourceRef && (
                              <span className={ds.infoChip}>Đối chiếu từ {sourceRef}</span>
                            )}
                            {slot.gradingMode &&
                              (!slotMeta.isSimpleStandard ||
                                slot.gradingMode !== 'TRANSCRIPT_RUBRIC') && (
                                <span className={ds.mutedChip}>
                                  {getGradingModeMeta(slot.gradingMode).shortLabel}
                                </span>
                              )}
                            {slotArch === 'TEXT_WRITING' ? (
                              <span className={ds.successChip}>Bài viết văn bản · Không ghi âm</span>
                            ) : (
                              <span className={ds.mutedChip}>
                                {requiresMandatoryVoiceOnly(
                                  slotArch,
                                  slot.gradingMode ?? slotMeta.defaultGradingMode,
                                )
                                  ? 'Bắt buộc ghi âm'
                                  : slot.inputMode === 'VoiceOnly'
                                    ? 'Chỉ ghi âm'
                                    : `Sửa nhận diện ${slot.transcriptBufferSeconds ?? 60}s`}
                              </span>
                            )}
                            {slotArch !== 'TEXT_WRITING' && slot.hasFollowUp && (
                              <span className={ds.infoChip}>
                                Câu hỏi phụ tối đa {slot.maxFollowUpQuestions}
                              </span>
                            )}
                          </div>
                          {slot.scoringRuleNotes?.trim() && (
                            <p className="rounded-lg border border-[#DCE8F2] bg-[#F8FBFD] px-2.5 py-1.5 text-[11px] whitespace-pre-wrap text-[#1E3A5F]">
                              <strong className="text-[#0F2854]">Quy chế chấm riêng: </strong>
                              {slot.scoringRuleNotes}
                            </p>
                          )}
                          {slot.authoringGuidelineNotes?.trim() && (
                            <p className="rounded-lg border border-[#DCE8F2] bg-[#F8FBFD] px-2.5 py-1.5 text-[11px] whitespace-pre-wrap text-[#1E3A5F]">
                              <strong className="text-[#0F2854]">Quy chuẩn soạn đề riêng: </strong>
                              {slot.authoringGuidelineNotes}
                            </p>
                          )}
                        </div>
                      )
                    })}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </FormDialog>
      )}
      {sampleDialog && activeBlueprint && (sampleDialog === 'create' || (sampleDialog === 'edit' && activeSamplePaper)) && (
        <SamplePaperCreateDialog
          key={sampleDialog === 'edit' ? `bp-edit-${activeSamplePaper?.id}` : `bp-create-${activeBlueprint.id}`}
          courseId={courseId}
          courseCode={courseCode}
          structureId={activeBlueprint.id}
          blueprint={activeBlueprint}
          clos={clos.length > 0 ? clos : allClos}
          questionTypes={questionTypes}
          excludedQuestionIds={excludedSampleQuestionIds}
          initialPaper={sampleDialog === 'edit' ? activeSamplePaper : undefined}
          onClose={() => setSampleDialog(null)}
          onSaved={() => {
            void load()
            onChanged?.()
          }}
        />
      )}

      {sampleDialog === 'view' && activeSamplePaper && activeBlueprint && (
        <SamplePaperViewerDialog
          paper={activeSamplePaper}
          blueprint={activeBlueprint}
          clos={allClos.length > 0 ? allClos : clos}
          canEdit
          canDelete
          onEdit={() => setSampleDialog('edit')}
          onClose={() => setSampleDialog(null)}
          onDeleted={() => {
            void load()
            onChanged?.()
          }}
        />
      )}
      {pendingDiscardAction && (
        <FormDialog
          title="Bỏ các thay đổi chưa lưu?"
          eyebrow="Cảnh báo mất dữ liệu"
          icon={AlertTriangle}
          size="md"
          nested={Boolean(previewVersion)}
          onClose={() => setPendingDiscardAction(null)}
          footer={
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                className={ds.outlineButton}
                onClick={() => setPendingDiscardAction(null)}
              >
                Tiếp tục chỉnh sửa
              </button>
              <button
                type="button"
                className={ds.primaryButton}
                onClick={() => {
                  const action = pendingDiscardAction
                  setPendingDiscardAction(null)
                  action()
                }}
              >
                Bỏ thay đổi
              </button>
            </div>
          }
        >
          <p className="text-sm text-[#1E3A5F]">
            Khung đề hiện tại đang có chỉnh sửa chưa lưu. Nếu tiếp tục, các thay đổi vừa nhập sẽ bị
            xóa.
          </p>
        </FormDialog>
      )}
    </section>
  )
}

function clozeGroup(
  passageCount: number,
  count: number,
  existing?: ItemGroupRule,
): ItemGroupRule {
  return {
    code: 'CLOZE',
    label: 'Đọc từ khuyết',
    passageCount,
    count,
    weight: 1,
    missingEndingScorePercent: existing?.missingEndingScorePercent ?? 50,
    fullCreditAccuracyThreshold: existing?.fullCreditAccuracyThreshold ?? 70,
    autoApproveClearMatches: existing?.autoApproveClearMatches ?? false,
  }
}
