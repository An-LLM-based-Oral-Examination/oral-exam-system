import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Clock3,
  Copy,
  Eye,
  History,
  Layers,
  Plus,
  RefreshCw,
  Save,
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
  getArchetypeMeta,
  getDefaultGradingMode,
  getGradingModeMeta,
  isGradingModeAllowed,
  normalizeQuestionArchetype,
  normalizeSlotGradingMode,
} from '@/lib/mf04V4Archetypes'
import { userMessage } from '@/lib/userMessage'
import { cn } from '@/lib/utils'
import { courseCloService } from '@/services/courseClo.service'
import { courseQuestionTypeService } from '@/services/courseQuestionType.service'
import { officialBlueprintService } from '@/services/officialBlueprint.service'
import type { CourseClo } from '@/types/courseClo.types'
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
  onOpenQuestionTypesTab?: () => void
  onChanged?: () => void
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
  minSubItems: string
  maxSubItems: string
  contextSourceLocalId: string
  gradingMode: SlotGradingMode
  useAudioStimulus: boolean
  maxAudioPlays: string
  allowNotepad: boolean
  keepStimulusVisible: boolean
}

interface EditableSection {
  localId: string
  title: string
  description: string
  durationMinutes: string
  hasStrictSlotTimers: boolean
  allowSlotCarryOver: boolean
  slots: EditableSlot[]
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
): EditableSlot {
  const meta = getArchetypeMeta(archetype)
  return {
    localId: makeId('slot'),
    questionTypeId: defaultQuestionTypeId,
    cloId: '',
    difficulty: 'medium',
    bloomLevel: 'Apply',
    maxPoints: maxPoints.toFixed(2),
    inputMode: 'VoiceOnly',
    transcriptBufferSeconds: '60',
    hasFollowUp: false,
    maxFollowUpQuestions: meta.forbidsFollowUp ? '0' : '2',
    durationSeconds: '',
    prepSeconds: '',
    minSubItems: String(meta.defaultMinSubItems),
    maxSubItems: String(meta.defaultMaxSubItems),
    contextSourceLocalId: '',
    gradingMode: meta.defaultGradingMode,
    useAudioStimulus: false,
    maxAudioPlays: '2',
    allowNotepad: false,
    keepStimulusVisible: true,
  }
}

function createEmptySection(
  orderIndex: number,
  defaultQuestionTypeId = '',
  archetype: QuestionArchetype = 'ORAL_STANDARD',
): EditableSection {
  return {
    localId: makeId('sec'),
    title: 'Nội dung đánh giá',
    description: '',
    durationMinutes: '10',
    hasStrictSlotTimers: false,
    allowSlotCarryOver: false,
    slots: [createEmptySlot(defaultQuestionTypeId, orderIndex === 1 ? 5 : 2.5, archetype)],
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
      const hasStrictSlotTimers = Boolean(sec.hasStrictSlotTimers)
      return {
        localId: sec.id || makeId('sec'),
        title: sec.title,
        description: sec.description ?? '',
        durationMinutes: String(sec.durationMinutes),
        hasStrictSlotTimers,
        allowSlotCarryOver: hasStrictSlotTimers && Boolean(sec.allowSlotCarryOver),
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
            return {
              localId: assignedLocalIds.get(slot) ?? makeId('slot'),
              questionTypeId: slot.questionTypeId,
              cloId: slot.cloId ?? '',
              difficulty: slot.difficulty,
              bloomLevel: slot.bloomLevel ?? '',
              maxPoints: Number(slot.maxPoints).toFixed(2),
              inputMode: meta.forbidsFollowUp ? 'VoiceOnly' : slot.inputMode,
              transcriptBufferSeconds:
                !meta.forbidsFollowUp && slot.inputMode === 'VoiceWithTranscriptEdit'
                  ? String(slot.transcriptBufferSeconds ?? 60)
                  : '60',
              hasFollowUp: meta.forbidsFollowUp ? false : slot.hasFollowUp,
              maxFollowUpQuestions: meta.forbidsFollowUp
                ? '0'
                : slot.hasFollowUp
                  ? String(slot.maxFollowUpQuestions || 2)
                  : '2',
              durationSeconds:
                hasStrictSlotTimers && slot.durationSeconds != null
                  ? String(slot.durationSeconds)
                  : '',
              prepSeconds: slot.prepSeconds != null ? String(slot.prepSeconds) : '',
              minSubItems: String(minSub),
              maxSubItems: String(maxSub),
              contextSourceLocalId: meta.requiresContextSource ? resolvedSourceLocalId : '',
              gradingMode: isGradingModeAllowed(archetype, gradingMode)
                ? gradingMode
                : getDefaultGradingMode(archetype),
              useAudioStimulus: meta.supportsAudioStimulus && slot.maxAudioPlays != null,
              maxAudioPlays: slot.maxAudioPlays != null ? String(slot.maxAudioPlays) : '2',
              allowNotepad: meta.supportsNotepad && Boolean(slot.allowNotepad),
              keepStimulusVisible: slot.keepStimulusVisible !== false,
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
  onOpenQuestionTypesTab,
  onChanged,
}: OfficialBlueprintEditorPanelProps) {
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [activeBlueprint, setActiveBlueprint] = useState<OfficialBlueprintDto | null>(null)
  const [versions, setVersions] = useState<OfficialBlueprintVersionSummaryDto[]>([])
  const [questionTypes, setQuestionTypes] = useState<CourseQuestionTypeDto[]>([])
  const [clos, setClos] = useState<CourseClo[]>([])

  const [name, setName] = useState(`Khung đề thi vấn đáp chính thức ${courseCode}`)
  const [requiredSetCount, setRequiredSetCount] = useState('10')
  const [sections, setSections] = useState<EditableSection[]>([])
  const [showPercent, setShowPercent] = useState(false)
  const [percentDrafts, setPercentDrafts] = useState<Record<string, string>>({})
  const [validationError, setValidationError] = useState('')
  const [saveNotice, setSaveNotice] = useState('')
  const [saving, setSaving] = useState(false)
  const savePendingRef = useRef(false)

  const [historyOpen, setHistoryOpen] = useState(false)
  const [previewVersion, setPreviewVersion] = useState<OfficialBlueprintDto | null>(null)
  const [previewLoading, setPreviewLoading] = useState(false)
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
        const [bpRes, versionList, qtList, cloList] = await Promise.all([
          officialBlueprintService.getActive(courseId, controller.signal),
          officialBlueprintService.listVersions(courseId, controller.signal),
          courseQuestionTypeService.list(courseId, true, controller.signal),
          courseCloService.list(courseId),
        ])
        if (!isMountedRef.current || controller.signal.aborted || epoch !== loadEpochRef.current) return

        const activeQts = qtList.filter((item) => item.isActive)
        const activeClos = cloList.filter((item) => item.isActive)
        setAllQuestionTypes(qtList)
        setAllClos(cloList)
        setQuestionTypes(activeQts)
        setClos(activeClos)
        setVersions(versionList)
        setActiveBlueprint(bpRes.hasBlueprint ? bpRes.blueprint : null)
        setPercentDrafts({})

        if (bpRes.hasBlueprint && bpRes.blueprint) {
          const qtLookup = new Map(qtList.map((item) => [item.id, item]))
          setName(bpRes.blueprint.name)
          setRequiredSetCount(String(bpRes.blueprint.requiredSetCount || 10))
          setSections(mapBlueprintToSections(bpRes.blueprint, qtLookup))
        } else {
          const defaultQt = activeQts[0]?.id ?? ''
          const defaultArch = normalizeQuestionArchetype(activeQts[0]?.archetypeCode)
          setName(`Khung đề thi vấn đáp chính thức ${courseCode}`)
          setRequiredSetCount('10')
          setSections([
            {
              localId: makeId('sec'),
              title: 'Lý thuyết nền tảng',
              description: '',
              durationMinutes: '10',
              hasStrictSlotTimers: false,
              allowSlotCarryOver: false,
              slots: [
                {
                  ...createEmptySlot(defaultQt, 5, defaultArch),
                  difficulty: 'easy',
                  bloomLevel: 'Understand',
                },
                {
                  ...createEmptySlot(defaultQt, 5, defaultArch),
                  difficulty: 'medium',
                  bloomLevel: 'Apply',
                },
              ],
            },
          ])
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
    const isPointsExact = totalQuestions > 0 && allSlotsPositive && totalCents === 1000
    const isQuestionsValid = totalQuestions >= 1 && totalQuestions <= 20
    const isDurationValid = totalDuration >= 1 && totalDuration <= 180
    return {
      totalPoints: roundedPoints,
      isPointsExact,
      totalQuestions,
      totalDuration,
      isQuestionsValid,
      isDurationValid,
    }
  }, [sections])

  function updateSection(secId: string, updater: (section: EditableSection) => EditableSection) {
    setValidationError('')
    setSaveNotice('')
    setSections((current) =>
      pruneInvalidContextSources(
        current.map((sec) => (sec.localId === secId ? updater(sec) : sec)),
      ),
    )
  }

  function addSection() {
    if (summary.totalQuestions >= 20) return
    setValidationError('')
    setSaveNotice('')
    const defaultQt = questionTypes[0]?.id ?? ''
    const defaultArch = normalizeQuestionArchetype(questionTypes[0]?.archetypeCode)
    setSections((current) => [
      ...current,
      createEmptySection(current.length + 1, defaultQt, defaultArch),
    ])
  }

  function removeSection(secId: string) {
    setValidationError('')
    setSaveNotice('')
    setSections((current) =>
      current.length <= 1
        ? current
        : pruneInvalidContextSources(current.filter((sec) => sec.localId !== secId)),
    )
  }

  function addSlot(secId: string) {
    if (summary.totalQuestions >= 20) return
    setValidationError('')
    setSaveNotice('')
    const defaultQt = questionTypes[0]?.id ?? ''
    const defaultArch = normalizeQuestionArchetype(questionTypes[0]?.archetypeCode)
    updateSection(secId, (sec) => {
      const newSlot = createEmptySlot(defaultQt, 2, defaultArch)
      if (sec.hasStrictSlotTimers) {
        newSlot.durationSeconds = '60'
      }
      return {
        ...sec,
        slots: [...sec.slots, newSlot],
      }
    })
  }

  function duplicateSlot(secId: string, slotId: string) {
    if (summary.totalQuestions >= 20) return
    setValidationError('')
    setSaveNotice('')
    updateSection(secId, (sec) => {
      const idx = sec.slots.findIndex((s) => s.localId === slotId)
      if (idx < 0) return sec
      const clone: EditableSlot = { ...sec.slots[idx], localId: makeId('slot') }
      const nextSlots = [...sec.slots]
      nextSlots.splice(idx + 1, 0, clone)
      return { ...sec, slots: nextSlots }
    })
  }

  function removeSlot(secId: string, slotId: string) {
    setValidationError('')
    setSaveNotice('')
    setPercentDrafts((prev) => {
      if (!(slotId in prev)) return prev
      const next = { ...prev }
      delete next[slotId]
      return next
    })
    updateSection(secId, (sec) => ({
      ...sec,
      slots: sec.slots.length <= 1 ? sec.slots : sec.slots.filter((s) => s.localId !== slotId),
    }))
  }

  function toggleSectionStrictTimers(secId: string, enabled: boolean) {
    updateSection(secId, (sec) => {
      if (!enabled) {
        return {
          ...sec,
          hasStrictSlotTimers: false,
          allowSlotCarryOver: false,
          slots: sec.slots.map((slot) => ({ ...slot, durationSeconds: '' })),
        }
      }
      const secMinutes = Number(sec.durationMinutes)
      const budgetSeconds = Number.isInteger(secMinutes) && secMinutes > 0 ? secMinutes * 60 : 600
      const suggestedPerSlot = Math.max(15, Math.floor(budgetSeconds / Math.max(1, sec.slots.length)))
      return {
        ...sec,
        hasStrictSlotTimers: true,
        slots: sec.slots.map((slot) => ({
          ...slot,
          durationSeconds: slot.durationSeconds.trim() ? slot.durationSeconds : String(suggestedPerSlot),
        })),
      }
    })
  }

  function updateSlot<K extends keyof EditableSlot>(
    secId: string,
    slotId: string,
    key: K,
    value: EditableSlot[K],
  ) {
    setValidationError('')
    setSaveNotice('')
    updateSection(secId, (sec) => ({
      ...sec,
      slots: sec.slots.map((slot) => {
        if (slot.localId !== slotId) return slot
        const next: EditableSlot = { ...slot, [key]: value }
        if (key === 'questionTypeId') {
          const prevQt = allQuestionTypesMap.get(slot.questionTypeId)
          const prevArchetype = normalizeQuestionArchetype(prevQt?.archetypeCode)
          const qt = allQuestionTypesMap.get(String(value))
          const archetype = normalizeQuestionArchetype(qt?.archetypeCode)
          const meta = getArchetypeMeta(archetype)
          next.gradingMode = meta.defaultGradingMode
          if (archetype !== prevArchetype) {
            next.prepSeconds = ''
          }
          if (!meta.requiresContextSource) {
            next.contextSourceLocalId = ''
          }
          if (meta.forbidsFollowUp) {
            next.hasFollowUp = false
            next.maxFollowUpQuestions = '0'
            next.inputMode = 'VoiceOnly'
          }
          next.minSubItems = String(meta.defaultMinSubItems)
          next.maxSubItems = String(meta.defaultMaxSubItems)
          if (!meta.supportsAudioStimulus) {
            next.useAudioStimulus = false
            next.maxAudioPlays = '2'
          }
          if (!meta.supportsNotepad) {
            next.allowNotepad = false
          }
          if (!meta.supportsKeepStimulusVisible) {
            next.keepStimulusVisible = true
          }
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
    }))
  }

  async function handleSave(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (savePendingRef.current) return

    const trimmedName = name.trim()
    if (!trimmedName || trimmedName.length > 200) {
      setValidationError('Vui lòng nhập tên Khung đề thi thật (tối đa 200 ký tự).')
      return
    }
    const parsedRequiredSets = Number(requiredSetCount)
    if (!Number.isInteger(parsedRequiredSets) || parsedRequiredSets < 1 || parsedRequiredSets > 20) {
      setValidationError('Số bộ đề mục tiêu phải là số nguyên từ 1 đến 20.')
      return
    }
    if (sections.length === 0) {
      setValidationError('Khung đề phải có ít nhất 1 Phần.')
      return
    }

    const activeQtIds = new Set(questionTypes.map((qt) => qt.id))
    const activeCloIds = new Set(clos.map((clo) => clo.id))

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
        setValidationError(`Phần ${sIdx + 1}: Vui lòng nhập tiêu đề Phần (tối đa 150 ký tự).`)
        return
      }
      if (secDesc.length > 1000) {
        setValidationError(`Phần ${sIdx + 1}: Mô tả Phần tối đa 1000 ký tự.`)
        return
      }
      if (!Number.isInteger(secDur) || secDur < 1 || secDur > 180) {
        setValidationError(`Phần ${sIdx + 1}: Thời lượng phải là số nguyên từ 1 đến 180 phút.`)
        return
      }
      if (sec.slots.length === 0) {
        setValidationError(`Phần ${sIdx + 1}: Phải có ít nhất 1 câu hỏi.`)
        return
      }
      const hasStrictSlotTimers = Boolean(sec.hasStrictSlotTimers)
      const allowSlotCarryOver = hasStrictSlotTimers && Boolean(sec.allowSlotCarryOver)
      const sectionBudgetSeconds = secDur * 60
      let sectionSlotSecondsSum = 0

      totalDuration += secDur
      totalSlots += sec.slots.length

      const payloadSlots: OfficialBlueprintSlotInput[] = []
      for (let qIdx = 0; qIdx < sec.slots.length; qIdx += 1) {
        runningGlobalOrder += 1
        const slot = sec.slots[qIdx]
        if (!slot.questionTypeId || !activeQtIds.has(slot.questionTypeId)) {
          setValidationError(
            `Phần ${sIdx + 1} · Câu ${qIdx + 1}: Vui lòng chọn Loại câu hỏi đang hoạt động.`,
          )
          return
        }
        if (slot.cloId && !activeCloIds.has(slot.cloId)) {
          setValidationError(
            `Phần ${sIdx + 1} · Câu ${qIdx + 1}: CLO đã chọn không còn hoạt động.`,
          )
          return
        }
        const qt = allQuestionTypesMap.get(slot.questionTypeId)
        const archetype = normalizeQuestionArchetype(qt?.archetypeCode)
        const meta = getArchetypeMeta(archetype)

        const rawPts = Number(slot.maxPoints)
        const ptsCents = Number.isFinite(rawPts) ? Math.round(rawPts * 100) : NaN
        const pts = ptsCents / 100
        if (!Number.isFinite(ptsCents) || ptsCents <= 0 || ptsCents > 1000) {
          setValidationError(
            `Phần ${sIdx + 1} · Câu ${qIdx + 1}: Trọng số điểm phải lớn hơn 0 và không vượt quá 10.00.`,
          )
          return
        }
        sumPoints += ptsCents

        let durationSeconds: number | null = null
        if (hasStrictSlotTimers) {
          const parsedSlotDuration = Number(slot.durationSeconds.trim())
          if (
            !slot.durationSeconds.trim() ||
            !Number.isInteger(parsedSlotDuration) ||
            parsedSlotDuration < 15
          ) {
            setValidationError(
              `Phần ${sIdx + 1} · Câu ${qIdx + 1}: Phần thi đang bật đồng hồ cứng theo vị trí nên thời lượng vị trí phải là số nguyên từ 15 giây trở lên.`,
            )
            return
          }
          durationSeconds = parsedSlotDuration
          sectionSlotSecondsSum += parsedSlotDuration
        }

        let prepSeconds: number | null = null
        if (slot.prepSeconds.trim() !== '') {
          const parsedPrep = Number(slot.prepSeconds.trim())
          if (!Number.isInteger(parsedPrep) || parsedPrep < 0 || parsedPrep > 600) {
            setValidationError(
              `Phần ${sIdx + 1} · Câu ${qIdx + 1}: Thời gian chuẩn bị đọc ngữ liệu phải là số nguyên từ 0 đến 600 giây.`,
            )
            return
          }
          prepSeconds = parsedPrep
        }

        const effectiveGradingMode = meta.allowedGradingModes.length === 1
          ? meta.defaultGradingMode
          : slot.gradingMode
        if (!isGradingModeAllowed(archetype, effectiveGradingMode)) {
          setValidationError(
            `Phần ${sIdx + 1} · Câu ${qIdx + 1}: Cách chấm điểm không tương thích với kiểu bài "${meta.label}".`,
          )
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
          setValidationError(
            meta.minSubItemsFloor >= 1
              ? `Phần ${sIdx + 1} · Câu ${qIdx + 1}: Kiểu bài "${meta.label}" bắt buộc hành lang câu hỏi con từ ${meta.minSubItemsFloor} đến ${meta.maxSubItemsCeiling} (tối thiểu ≤ tối đa).`
              : `Phần ${sIdx + 1} · Câu ${qIdx + 1}: Hành lang câu hỏi con phải là số nguyên từ 0 đến ${meta.maxSubItemsCeiling} (tối thiểu ≤ tối đa).`,
          )
          return
        }

        let maxAudioPlays: number | null = null
        if (meta.supportsAudioStimulus && slot.useAudioStimulus) {
          const parsedAudio = Number(slot.maxAudioPlays.trim())
          if (!Number.isInteger(parsedAudio) || parsedAudio < 1 || parsedAudio > 5) {
            setValidationError(
              `Phần ${sIdx + 1} · Câu ${qIdx + 1}: Số lượt nghe tệp âm thanh tối đa phải là số nguyên từ 1 đến 5 lần.`,
            )
            return
          }
          maxAudioPlays = parsedAudio
        }

        let contextSourceGlobalOrderIndex: number | null = null
        if (meta.requiresContextSource || effectiveGradingMode === 'CROSS_BLOCK_CHECK') {
          if (!slot.contextSourceLocalId) {
            setValidationError(
              `Phần ${sIdx + 1} · Câu ${qIdx + 1}: Kiểu bài "${meta.label}" bắt buộc chọn Vị trí nguồn đứng trước để đối chiếu.`,
            )
            return
          }
          const resolvedGlobal = slotGlobalOrderMap.get(slot.contextSourceLocalId)
          if (
            resolvedGlobal == null ||
            resolvedGlobal < 1 ||
            resolvedGlobal >= runningGlobalOrder
          ) {
            setValidationError(
              `Phần ${sIdx + 1} · Câu ${qIdx + 1}: Vị trí nguồn đối chiếu phải đứng trước vị trí hiện tại (không được tự trỏ hoặc tạo vòng lặp).`,
            )
            return
          }
          contextSourceGlobalOrderIndex = resolvedGlobal
        }

        const effectiveInputMode: BlueprintInputMode = meta.forbidsFollowUp
          ? 'VoiceOnly'
          : slot.inputMode
        let bufferSeconds: number | null = null
        if (!meta.forbidsFollowUp && effectiveInputMode === 'VoiceWithTranscriptEdit') {
          const parsedBuf = Number(slot.transcriptBufferSeconds)
          if (!Number.isInteger(parsedBuf) || parsedBuf < 10 || parsedBuf > 300) {
            setValidationError(
              `Phần ${sIdx + 1} · Câu ${qIdx + 1}: Thời gian chỉnh sửa văn bản nhận diện phải từ 10 đến 300 giây.`,
            )
            return
          }
          bufferSeconds = parsedBuf
        }

        const effectiveHasFollowUp = meta.forbidsFollowUp ? false : slot.hasFollowUp
        let maxFollowUp = 0
        if (effectiveHasFollowUp) {
          const parsedFollowUp = Number(slot.maxFollowUpQuestions)
          if (!Number.isInteger(parsedFollowUp) || parsedFollowUp < 1 || parsedFollowUp > 5) {
            setValidationError(
              `Phần ${sIdx + 1} · Câu ${qIdx + 1}: Số câu hỏi phụ tối đa phải từ 1 đến 5.`,
            )
            return
          }
          maxFollowUp = parsedFollowUp
        }

        payloadSlots.push({
          slotOrderInSection: qIdx + 1,
          questionTypeId: slot.questionTypeId,
          cloId: slot.cloId || null,
          difficulty: slot.difficulty,
          bloomLevel: slot.bloomLevel || null,
          maxPoints: pts,
          inputMode: effectiveInputMode,
          transcriptBufferSeconds: bufferSeconds,
          hasFollowUp: effectiveHasFollowUp,
          maxFollowUpQuestions: maxFollowUp,
          durationSeconds,
          prepSeconds,
          minSubItems: parsedMinSub,
          maxSubItems: parsedMaxSub,
          contextSourceSlotId: null,
          contextSourceGlobalOrderIndex,
          gradingMode: effectiveGradingMode,
          maxAudioPlays,
          allowNotepad: meta.supportsNotepad ? slot.allowNotepad : false,
          keepStimulusVisible: meta.supportsKeepStimulusVisible ? slot.keepStimulusVisible : true,
        })
      }

      if (hasStrictSlotTimers && sectionSlotSecondsSum > sectionBudgetSeconds) {
        setValidationError(
          `Phần ${sIdx + 1}: Tổng thời lượng các vị trí (${sectionSlotSecondsSum} giây) vượt quá giới hạn thời lượng của Phần (${sectionBudgetSeconds} giây / ${secDur} phút).`,
        )
        return
      }

      payloadSections.push({
        orderIndex: sIdx + 1,
        title: secTitle,
        description: sec.description.trim() || null,
        durationMinutes: secDur,
        hasStrictSlotTimers,
        allowSlotCarryOver,
        slots: payloadSlots,
      })
    }

    if (totalSlots < 1 || totalSlots > 20) {
      setValidationError(
        `Tổng số câu hỏi toàn Khung đề phải từ 1 đến 20 câu (hiện tại: ${totalSlots} câu).`,
      )
      return
    }

    if (totalDuration < 1 || totalDuration > 180) {
      setValidationError(
        `Tổng thời lượng tất cả các Phần phải từ 1 đến 180 phút (hiện tại: ${totalDuration} phút).`,
      )
      return
    }

    if (sumPoints !== 1000) {
      setValidationError(
        `Tổng trọng số điểm toàn Khung đề bắt buộc bằng đúng 10.00 điểm (hiện tại: ${(sumPoints / 100).toFixed(2)} điểm).`,
      )
      return
    }

    savePendingRef.current = true
    setSaving(true)
    setValidationError('')
    setSaveNotice('')
    try {
      const response = await officialBlueprintService.save(courseId, {
        name: trimmedName,
        requiredSetCount: parsedRequiredSets,
        sections: payloadSections,
      })
      const message = response.createdNewVersion
        ? `Đã nâng cấp Khung đề thi thật lên phiên bản v${response.blueprint.version} (bản cũ vẫn giữ nguyên cho các bộ đề trước đó).`
        : `Đã lưu Khung đề thi thật phiên bản v${response.blueprint.version}.`
      toast.success(message)
      if (!isMountedRef.current) return
      setSaveNotice(message)
      await load()
      if (!isMountedRef.current) return
      onChanged?.()
    } catch (err) {
      if (isMountedRef.current) {
        setValidationError(preparationError(err))
      }
    } finally {
      savePendingRef.current = false
      if (isMountedRef.current) {
        setSaving(false)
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

  return (
    <section className={ds.section}>
      <SectionHeader
        icon={Layers}
        title="Khung đề thi thật"
        badge={activeBlueprint ? `Phiên bản v${activeBlueprint.version}` : 'Chưa cấu hình'}
        hint="Thiết kế nhiều Phần thi và từng vị trí câu hỏi kèm trọng số (tổng = 10.00 điểm), chế độ trả lời và câu hỏi phụ cho kỳ thi chính thức."
        action={
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              className={ds.outlineButton}
              onClick={() => setHistoryOpen((open) => !open)}
            >
              <History className="size-4" aria-hidden="true" />
              Lịch sử phiên bản ({versions.length})
            </button>
            <button
              type="button"
              className={ds.outlineButton}
              disabled={loading}
              onClick={() => void load()}
            >
              <RefreshCw className={cn('size-4', loading && 'animate-spin')} aria-hidden="true" />
              Làm mới
            </button>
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
          <div className="rounded-2xl border border-[#9EB7D2] bg-white p-4">
            <div className="mb-3 flex items-center justify-between gap-2">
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
                    className="flex flex-wrap items-center justify-between gap-3 py-2.5 text-sm"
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
                        phút · Tạo lúc {preparationDate(ver.createdAt)}
                      </p>
                    </div>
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
            description={`Môn ${courseCode} chưa có Loại câu hỏi nào đang hoạt động. Mỗi vị trí trong Khung đề thi thật bắt buộc gắn 1 Loại câu hỏi.`}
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
        <form onSubmit={(e) => void handleSave(e)} className="space-y-5 p-4 sm:p-5" noValidate>
          {activeBlueprint && (!activeBlueprint.sections || activeBlueprint.sections.length === 0) && (
            <div className="flex items-start gap-2.5 rounded-xl border border-[#efd092] bg-[#fff8eb] px-4 py-3 text-sm text-[#855209]">
              <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
              <p>
                Khung đề cũ chưa có cấu trúc Phần/Slot v3 — hãy cấu hình các Phần, trọng số điểm và
                bấm <strong>Lưu Khung đề thi thật</strong> để nâng cấp.
              </p>
            </div>
          )}

          {activeBlueprint?.isReferenced && (
            <div className="flex items-start gap-2.5 rounded-xl border border-[#efd092] bg-[#fff8eb] px-4 py-3 text-sm text-[#855209]">
              <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
              <p>
                Phiên bản hiện tại <strong>v{activeBlueprint.version}</strong> đã được bộ đề hoặc kỳ
                thi tham chiếu. Khi bạn lưu thay đổi, hệ thống sẽ tự động giữ nguyên{' '}
                <strong>v{activeBlueprint.version}</strong> và nâng cấp lên{' '}
                <strong>v{activeBlueprint.version + 1}</strong>.
              </p>
            </div>
          )}

          {saveNotice && (
            <div
              role="status"
              className="flex items-center gap-2 rounded-xl border border-[#a9dfc7] bg-[#eaf8f1] px-4 py-3 text-sm font-semibold text-[#14765e]"
            >
              <CheckCircle2 className="size-4 shrink-0" aria-hidden="true" />
              {saveNotice}
            </div>
          )}

          <div className="grid gap-4 rounded-2xl border border-[#CBD8E6] bg-[#F8FBFD] p-4 sm:grid-cols-[minmax(0,1fr)_200px]">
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
                  setValidationError('')
                  setSaveNotice('')
                }}
                className={cn(ds.field, 'mt-1.5')}
              />
            </div>
            <div className="min-w-0">
              <label htmlFor="bp-required-sets" className={fieldLabelClass()}>
                Số bộ đề mục tiêu (1–20)
              </label>
              <input
                id="bp-required-sets"
                type="number"
                min={1}
                max={20}
                value={requiredSetCount}
                onChange={(e) => {
                  setRequiredSetCount(e.target.value)
                  setValidationError('')
                  setSaveNotice('')
                }}
                className={cn(ds.field, 'mt-1.5 tabular-nums')}
              />
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#DDE8F2] pt-3 sm:col-span-2">
              <div className="flex flex-wrap items-center gap-2">
                <div
                  className={cn(
                    'rounded-xl border px-3.5 py-2 text-xs font-bold tabular-nums',
                    summary.isPointsExact
                      ? 'border-[#a9dfc7] bg-[#eaf8f1] text-[#14765e]'
                      : 'border-[#f3bdc9] bg-[#fff1f3] text-[#9f1239]',
                  )}
                >
                  {showPercent
                    ? `Tổng tỷ trọng: ${(summary.totalPoints * 10).toFixed(1)}% / 100.0%`
                    : `Tổng trọng số: ${summary.totalPoints.toFixed(2)} / 10.00 đ`}
                </div>
                <div
                  className={cn(
                    'rounded-xl border px-3.5 py-2 text-xs font-bold tabular-nums',
                    summary.isQuestionsValid && summary.isDurationValid
                      ? 'border-[#9EB7D2] bg-[#E7F3FB] text-[#1C4D8D]'
                      : 'border-[#f3bdc9] bg-[#fff1f3] text-[#9f1239]',
                  )}
                >
                  {sections.length} Phần · {summary.totalQuestions}/20 câu · {summary.totalDuration}
                  /180 phút
                </div>
              </div>
              <button
                type="button"
                className={cn(ds.outlineButton, 'h-9 shrink-0 px-3 text-xs whitespace-nowrap')}
                onClick={() => {
                  setPercentDrafts({})
                  setShowPercent((current) => !current)
                }}
              >
                {showPercent ? 'Đang hiện: Tỷ trọng (%)' : 'Đang hiện: Điểm (10đ)'}
              </button>
            </div>
          </div>

          <div className="space-y-4">
            {sections.map((section, sectionIndex) => {
              const sectionDurationNum = Number(section.durationMinutes)
              const sectionBudgetSeconds =
                Number.isInteger(sectionDurationNum) && sectionDurationNum > 0
                  ? sectionDurationNum * 60
                  : 0
              const sectionSlotSecondsSum = section.hasStrictSlotTimers
                ? section.slots.reduce((acc, s) => {
                    const parsed = Number(s.durationSeconds.trim())
                    return acc + (Number.isInteger(parsed) && parsed > 0 ? parsed : 0)
                  }, 0)
                : 0
              const sectionSlotTimerInvalid =
                section.hasStrictSlotTimers &&
                (sectionSlotSecondsSum > sectionBudgetSeconds ||
                  section.slots.some((s) => {
                    const parsed = Number(s.durationSeconds.trim())
                    return !s.durationSeconds.trim() || !Number.isInteger(parsed) || parsed < 15
                  }))

              return (
              <div
                key={section.localId}
                className="rounded-2xl border border-[#9EB7D2] bg-white p-4 shadow-sm"
              >
                <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#E2ECF5] pb-3">
                  <div className="grid min-w-0 flex-1 gap-3 md:grid-cols-[minmax(0,1fr)_160px]">
                    <div>
                      <label
                        htmlFor={`sec-title-${section.localId}`}
                        className={fieldLabelClass()}
                      >
                        Tiêu đề Phần {sectionIndex + 1} <span className="text-[#c2415b]">*</span>
                      </label>
                      <input
                        id={`sec-title-${section.localId}`}
                        type="text"
                        maxLength={150}
                        value={section.title}
                        onChange={(e) =>
                          updateSection(section.localId, (prev) => ({
                            ...prev,
                            title: e.target.value,
                          }))
                        }
                        className={cn(ds.field, 'mt-1')}
                      />
                    </div>
                    <div>
                      <label
                        htmlFor={`sec-duration-${section.localId}`}
                        className={fieldLabelClass()}
                      >
                        Thời lượng (phút) <span className="text-[#c2415b]">*</span>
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
                        className={cn(ds.field, 'mt-1 tabular-nums')}
                      />
                    </div>
                    <div className="md:col-span-2">
                      <label
                        htmlFor={`sec-desc-${section.localId}`}
                        className={fieldLabelClass()}
                      >
                        Mô tả Phần (không bắt buộc)
                      </label>
                      <input
                        id={`sec-desc-${section.localId}`}
                        type="text"
                        maxLength={1000}
                        value={section.description}
                        placeholder="Hướng dẫn ngắn cho sinh viên khi bước vào Phần này"
                        onChange={(e) =>
                          updateSection(section.localId, (prev) => ({
                            ...prev,
                            description: e.target.value,
                          }))
                        }
                        className={cn(ds.field, 'mt-1')}
                      />
                    </div>
                    <div className="flex flex-wrap items-center gap-3 rounded-xl border border-[#CBD8E6] bg-[#F8FBFD] px-3 py-2.5 text-xs md:col-span-2">
                      <span className="inline-flex items-center gap-1.5 font-semibold text-[#1E3A5F]">
                        <Clock3 className="size-3.5 text-[#1C4D8D]" aria-hidden="true" />
                        Phần thi là đồng hồ cứng tuyệt đối — không chuyển giờ dư sang Phần sau.
                      </span>
                      <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-[#CBD8E6] bg-white px-2.5 py-1.5 font-semibold text-[#0F2854]">
                        <input
                          type="checkbox"
                          aria-label={`Đồng hồ cứng theo từng Vị trí — Phần ${sectionIndex + 1}`}
                          checked={section.hasStrictSlotTimers}
                          onChange={(e) =>
                            toggleSectionStrictTimers(section.localId, e.target.checked)
                          }
                          className="size-4 accent-[#1C4D8D]"
                        />
                        Đồng hồ cứng theo từng Vị trí
                      </label>
                      {section.hasStrictSlotTimers && (
                        <>
                          <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-[#CBD8E6] bg-white px-2.5 py-1.5 font-semibold text-[#0F2854]">
                            <input
                              type="checkbox"
                              aria-label={`Chuyển giờ dư sang Vị trí tiếp theo trong Phần ${sectionIndex + 1}`}
                              checked={section.allowSlotCarryOver}
                              onChange={(e) =>
                                updateSection(section.localId, (prev) => ({
                                  ...prev,
                                  allowSlotCarryOver: e.target.checked,
                                }))
                              }
                              className="size-4 accent-[#1C4D8D]"
                            />
                            Chuyển giờ dư sang Vị trí tiếp theo trong cùng Phần
                          </label>
                          <span
                            className={cn(
                              'ml-auto rounded-full border px-2.5 py-1 font-bold tabular-nums',
                              sectionSlotTimerInvalid
                                ? 'border-[#f3bdc9] bg-[#fff1f3] text-[#9f1239]'
                                : 'border-[#a9dfc7] bg-[#eaf8f1] text-[#14765e]',
                            )}
                          >
                            Tổng giờ vị trí: {sectionSlotSecondsSum}s / {sectionBudgetSeconds}s
                          </span>
                        </>
                      )}
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={sections.length <= 1}
                    aria-label={`Xóa Phần ${sectionIndex + 1}`}
                    onClick={() => removeSection(section.localId)}
                    className={cn(
                      ds.outlineButton,
                      'h-9 border-[#c2415b] px-3 text-xs text-[#9f1239] disabled:opacity-40',
                    )}
                  >
                    <Trash2 className="size-3.5" aria-hidden="true" />
                    Xóa Phần
                  </button>
                </div>

                <div className="mt-3 space-y-3">
                  {section.slots.map((slot, slotIndex) => {
                    const qt = allQuestionTypesMap.get(slot.questionTypeId)
                    const archetype = normalizeQuestionArchetype(qt?.archetypeCode)
                    const archMeta = getArchetypeMeta(archetype)
                    const currentGlobalOrder = slotGlobalOrderMap.get(slot.localId) ?? 1
                    const priorSlotOptions = flatSlots.filter(
                      (candidate) => candidate.globalOrderIndex < currentGlobalOrder,
                    )
                    const isTextWriting = archetype === 'TEXT_WRITING'
                    const showSubItemsCorridor =
                      archMeta.minSubItemsFloor >= 1 ||
                      isTextWriting ||
                      Number(slot.maxSubItems) > 0 ||
                      Number(slot.minSubItems) > 0
                    const showGradingModeSelect =
                      !archMeta.isSimpleStandard || slot.gradingMode !== 'TRANSCRIPT_RUBRIC'
                    const showPrepField = !archMeta.isSimpleStandard || slot.prepSeconds.trim() !== ''
                    const formattedPercent =
                      slot.maxPoints.trim() && Number.isFinite(Number(slot.maxPoints))
                        ? String(Number((Number(slot.maxPoints) * 10).toFixed(2)))
                        : ''
                    const pointsDisplayValue = showPercent
                      ? (percentDrafts[slot.localId] ?? formattedPercent)
                      : slot.maxPoints

                    return (
                    <div
                      key={slot.localId}
                      className="rounded-xl border border-[#CBD8E6] bg-[#F8FBFD] p-3.5"
                    >
                      <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-xs font-bold uppercase tracking-wide text-[#1C4D8D]">
                            Phần {sectionIndex + 1} · Slot {slotIndex + 1}
                          </span>
                          {!archMeta.isSimpleStandard && (
                            <span className={ds.infoChip}>{archMeta.shortLabel}</span>
                          )}
                        </div>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            disabled={summary.totalQuestions >= 20}
                            aria-label={`Nhân bản Slot ${slotIndex + 1} của Phần ${sectionIndex + 1}`}
                            title={
                              summary.totalQuestions >= 20
                                ? 'Khung đề thi thật tối đa 20 câu hỏi.'
                                : 'Nhân bản vị trí câu hỏi'
                            }
                            onClick={() => duplicateSlot(section.localId, slot.localId)}
                            className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-semibold text-[#1C4D8D] hover:bg-[#E7F3FB] disabled:opacity-40"
                          >
                            <Copy className="size-3.5" aria-hidden="true" />
                            Nhân bản
                          </button>
                          <button
                            type="button"
                            disabled={section.slots.length <= 1}
                            aria-label={`Xóa Slot ${slotIndex + 1} của Phần ${sectionIndex + 1}`}
                            onClick={() => removeSlot(section.localId, slot.localId)}
                            className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-semibold text-[#9f1239] hover:bg-[#fff1f3] disabled:opacity-40"
                          >
                            <Trash2 className="size-3.5" aria-hidden="true" />
                            Gỡ Slot
                          </button>
                        </div>
                      </div>

                      <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
                        <div>
                          <label
                            htmlFor={`slot-qt-${slot.localId}`}
                            className="text-xs font-semibold text-[#1E3A5F]"
                          >
                            Loại câu hỏi *
                          </label>
                          <select
                            id={`slot-qt-${slot.localId}`}
                            value={slot.questionTypeId}
                            onChange={(e) =>
                              updateSlot(section.localId, slot.localId, 'questionTypeId', e.target.value)
                            }
                            className={cn(ds.field, 'mt-1 h-10 text-xs')}
                          >
                            <option value="">-- Chọn loại --</option>
                            {slot.questionTypeId &&
                              !questionTypes.some((qtItem) => qtItem.id === slot.questionTypeId) && (
                                <option value={slot.questionTypeId}>
                                  {allQuestionTypes.find((qtItem) => qtItem.id === slot.questionTypeId)
                                    ?.name ?? 'Loại câu hỏi cũ'}{' '}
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

                        <div>
                          <label
                            htmlFor={`slot-clo-${slot.localId}`}
                            className="text-xs font-semibold text-[#1E3A5F]"
                          >
                            CLO mục tiêu
                          </label>
                          <select
                            id={`slot-clo-${slot.localId}`}
                            value={slot.cloId}
                            onChange={(e) =>
                              updateSlot(section.localId, slot.localId, 'cloId', e.target.value)
                            }
                            className={cn(ds.field, 'mt-1 h-10 text-xs')}
                          >
                            <option value="">Bất kỳ CLO hoạt động</option>
                            {slot.cloId && !clos.some((clo) => clo.id === slot.cloId) && (
                              <option value={slot.cloId}>
                                {allClos.find((clo) => clo.id === slot.cloId)?.cloCode ?? 'CLO cũ'}{' '}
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
                            className="text-xs font-semibold text-[#1E3A5F]"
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
                            className={cn(ds.field, 'mt-1 h-10 text-xs')}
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
                            className="text-xs font-semibold text-[#1E3A5F]"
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
                            className={cn(ds.field, 'mt-1 h-10 text-xs')}
                          >
                            <option value="">Không cố định</option>
                            {BLOOM_LEVELS.map((level) => (
                              <option key={level} value={level}>
                                {level}
                              </option>
                            ))}
                          </select>
                        </div>

                        <div>
                          <label
                            htmlFor={`slot-pts-${slot.localId}`}
                            className="text-xs font-semibold text-[#1E3A5F]"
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
                            value={pointsDisplayValue}
                            onChange={(e) => {
                              const raw = e.target.value
                              if (!showPercent) {
                                updateSlot(section.localId, slot.localId, 'maxPoints', raw)
                                return
                              }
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
                            className={cn(ds.field, 'mt-1 h-10 text-xs tabular-nums')}
                          />
                        </div>
                      </div>

                      {!isTextWriting && (
                        <div className="mt-3 grid gap-3 border-t border-[#E2ECF5] pt-3 md:grid-cols-3">
                          <div>
                            <label
                              htmlFor={`slot-mode-${slot.localId}`}
                              className="text-xs font-semibold text-[#1E3A5F]"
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
                              className={cn(ds.field, 'mt-1 h-10 text-xs')}
                            >
                              <option value="VoiceOnly">Chỉ ghi âm</option>
                              <option value="VoiceWithTranscriptEdit">
                                Ghi âm + Sửa văn bản nhận diện
                              </option>
                            </select>
                          </div>

                          <div>
                            <label
                              htmlFor={`slot-buffer-${slot.localId}`}
                              className="text-xs font-semibold text-[#1E3A5F]"
                            >
                              Thời gian sửa văn bản nhận diện (giây)
                            </label>
                            <input
                              id={`slot-buffer-${slot.localId}`}
                              type="number"
                              min={10}
                              max={300}
                              step={5}
                              disabled={slot.inputMode === 'VoiceOnly'}
                              value={
                                slot.inputMode === 'VoiceOnly' ? '' : slot.transcriptBufferSeconds
                              }
                              placeholder={
                                slot.inputMode === 'VoiceOnly' ? 'Không áp dụng' : '10–300'
                              }
                              onChange={(e) =>
                                updateSlot(
                                  section.localId,
                                  slot.localId,
                                  'transcriptBufferSeconds',
                                  e.target.value,
                                )
                              }
                              className={cn(
                                ds.field,
                                'mt-1 h-10 text-xs tabular-nums disabled:bg-[#EEF3F8]',
                              )}
                            />
                          </div>

                          <div className="flex flex-wrap items-end gap-3">
                            <label className="inline-flex h-10 cursor-pointer items-center gap-2 rounded-xl border border-[#CBD8E6] bg-white px-3 text-xs font-semibold text-[#0F2854]">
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
                                className="size-4 accent-[#1C4D8D]"
                              />
                              Bật câu hỏi phụ
                            </label>
                            {slot.hasFollowUp && (
                              <div className="w-28">
                                <label
                                  htmlFor={`slot-fu-${slot.localId}`}
                                  className="text-xs font-semibold text-[#1E3A5F]"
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
                                  className={cn(ds.field, 'mt-1 h-10 text-xs tabular-nums')}
                                />
                              </div>
                            )}
                          </div>
                        </div>
                      )}

                      {(section.hasStrictSlotTimers ||
                        !archMeta.isSimpleStandard ||
                        showPrepField ||
                        showSubItemsCorridor ||
                        showGradingModeSelect) && (
                        <div className="mt-3 space-y-3 rounded-xl border border-[#CBD8E6] bg-white p-3">
                          {isTextWriting && (
                            <div className="flex flex-wrap items-center gap-2 text-xs text-[#14765e]">
                              <span className={ds.successChip}>
                                Cách chấm khóa: {getGradingModeMeta('TEXT_RUBRIC').label}
                              </span>
                              <span className="font-medium text-[#1E3A5F]">
                                Bài viết luận văn bản không sử dụng ghi âm giọng nói và không có
                                câu hỏi phụ.
                              </span>
                            </div>
                          )}

                          <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-4">
                            {section.hasStrictSlotTimers && (
                              <div>
                                <label
                                  htmlFor={`slot-duration-${slot.localId}`}
                                  className="text-xs font-semibold text-[#1E3A5F]"
                                >
                                  Thời lượng cứng vị trí (giây) *
                                </label>
                                <input
                                  id={`slot-duration-${slot.localId}`}
                                  type="number"
                                  min={15}
                                  max={Math.max(15, sectionBudgetSeconds || 10800)}
                                  step={5}
                                  value={slot.durationSeconds}
                                  placeholder="Tối thiểu 15s"
                                  onChange={(e) =>
                                    updateSlot(
                                      section.localId,
                                      slot.localId,
                                      'durationSeconds',
                                      e.target.value,
                                    )
                                  }
                                  className={cn(ds.field, 'mt-1 h-10 text-xs tabular-nums')}
                                />
                              </div>
                            )}

                            {showPrepField && (
                              <div>
                                <label
                                  htmlFor={`slot-prep-${slot.localId}`}
                                  className="text-xs font-semibold text-[#1E3A5F]"
                                >
                                  Thời gian chuẩn bị (giây, 0–600)
                                </label>
                                <input
                                  id={`slot-prep-${slot.localId}`}
                                  type="number"
                                  min={0}
                                  max={600}
                                  step={5}
                                  value={slot.prepSeconds}
                                  placeholder="Không bắt buộc"
                                  onChange={(e) =>
                                    updateSlot(
                                      section.localId,
                                      slot.localId,
                                      'prepSeconds',
                                      e.target.value,
                                    )
                                  }
                                  className={cn(ds.field, 'mt-1 h-10 text-xs tabular-nums')}
                                />
                              </div>
                            )}

                            {showGradingModeSelect && (
                              <div>
                                <label
                                  htmlFor={`slot-grading-${slot.localId}`}
                                  className="text-xs font-semibold text-[#1E3A5F]"
                                >
                                  Cách chấm điểm
                                </label>
                                <select
                                  id={`slot-grading-${slot.localId}`}
                                  disabled={archMeta.allowedGradingModes.length === 1}
                                  value={
                                    archMeta.allowedGradingModes.length === 1
                                      ? archMeta.defaultGradingMode
                                      : slot.gradingMode
                                  }
                                  onChange={(e) =>
                                    updateSlot(
                                      section.localId,
                                      slot.localId,
                                      'gradingMode',
                                      e.target.value as SlotGradingMode,
                                    )
                                  }
                                  className={cn(
                                    ds.field,
                                    'mt-1 h-10 text-xs disabled:bg-[#EEF3F8]',
                                  )}
                                >
                                  {archMeta.allowedGradingModes.map((mode) => (
                                    <option key={mode} value={mode}>
                                      {getGradingModeMeta(mode).label}
                                    </option>
                                  ))}
                                </select>
                              </div>
                            )}

                            {showSubItemsCorridor && (
                              <div className="grid grid-cols-2 gap-2">
                                <div>
                                  <label
                                    htmlFor={`slot-min-sub-${slot.localId}`}
                                    className="text-xs font-semibold text-[#1E3A5F]"
                                  >
                                    Câu con tối thiểu{archMeta.minSubItemsFloor >= 1 ? ' *' : ''}
                                  </label>
                                  <input
                                    id={`slot-min-sub-${slot.localId}`}
                                    type="number"
                                    min={archMeta.minSubItemsFloor}
                                    max={archMeta.maxSubItemsCeiling}
                                    step={1}
                                    value={slot.minSubItems}
                                    onChange={(e) =>
                                      updateSlot(
                                        section.localId,
                                        slot.localId,
                                        'minSubItems',
                                        e.target.value,
                                      )
                                    }
                                    className={cn(ds.field, 'mt-1 h-10 text-xs tabular-nums')}
                                  />
                                </div>
                                <div>
                                  <label
                                    htmlFor={`slot-max-sub-${slot.localId}`}
                                    className="text-xs font-semibold text-[#1E3A5F]"
                                  >
                                    Câu con tối đa{archMeta.minSubItemsFloor >= 1 ? ' *' : ''}
                                  </label>
                                  <input
                                    id={`slot-max-sub-${slot.localId}`}
                                    type="number"
                                    min={archMeta.minSubItemsFloor}
                                    max={archMeta.maxSubItemsCeiling}
                                    step={1}
                                    value={slot.maxSubItems}
                                    onChange={(e) =>
                                      updateSlot(
                                        section.localId,
                                        slot.localId,
                                        'maxSubItems',
                                        e.target.value,
                                      )
                                    }
                                    className={cn(ds.field, 'mt-1 h-10 text-xs tabular-nums')}
                                  />
                                </div>
                              </div>
                            )}
                          </div>

                          {(archMeta.supportsAudioStimulus ||
                            archMeta.supportsNotepad ||
                            archMeta.supportsKeepStimulusVisible) && (
                            <div className="flex flex-wrap items-center gap-3 border-t border-[#E2ECF5] pt-2.5 text-xs">
                              {archMeta.supportsAudioStimulus && (
                                <div className="flex flex-wrap items-center gap-2">
                                  <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-[#CBD8E6] bg-[#F8FBFD] px-2.5 py-1.5 font-semibold text-[#0F2854]">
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
                                      className="size-4 accent-[#1C4D8D]"
                                    />
                                    Kèm tệp âm thanh ngữ liệu (Audio R2)
                                  </label>
                                  {slot.useAudioStimulus && (
                                    <div className="flex items-center gap-1.5">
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
                                        className={cn(ds.field, 'h-8 w-16 px-2 text-center tabular-nums')}
                                      />
                                      <span className="text-[11px] font-medium text-[#1C4D8D]">
                                        (Bật Audio yêu cầu câu chọn từ Ngân hàng phải có file nghe R2)
                                      </span>
                                    </div>
                                  )}
                                </div>
                              )}
                              {archMeta.supportsNotepad && (
                                <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-[#CBD8E6] bg-[#F8FBFD] px-2.5 py-1.5 font-semibold text-[#0F2854]">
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
                                    className="size-4 accent-[#1C4D8D]"
                                  />
                                  Bật bảng nháp (Notepad)
                                </label>
                              )}
                              {archMeta.supportsKeepStimulusVisible && (
                                <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-[#CBD8E6] bg-[#F8FBFD] px-2.5 py-1.5 font-semibold text-[#0F2854]">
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
                                    className="size-4 accent-[#1C4D8D]"
                                  />
                                  Giữ ngữ liệu hiển thị khi trả lời
                                </label>
                              )}
                            </div>
                          )}

                          {archMeta.requiresContextSource && (
                            <div className="border-t border-[#E2ECF5] pt-2.5">
                              <label
                                htmlFor={`slot-source-${slot.localId}`}
                                className="text-xs font-semibold text-[#1E3A5F]"
                              >
                                Vị trí nguồn đối chiếu (phải đứng trước vị trí này) *
                              </label>
                              {priorSlotOptions.length === 0 ? (
                                <p className="mt-1 rounded-lg border border-[#efd092] bg-[#fff8eb] px-3 py-2 text-xs font-medium text-[#855209]">
                                  Cần có ít nhất 1 vị trí đứng trước để chọn làm nguồn đối chiếu chéo.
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
                                  className={cn(ds.field, 'mt-1 h-10 text-xs')}
                                >
                                  <option value="">-- Chọn vị trí nguồn đứng trước --</option>
                                  {priorSlotOptions.map((candidate) => (
                                    <option key={candidate.localId} value={candidate.localId}>
                                      Phần {candidate.sectionIndex + 1} · Vị trí{' '}
                                      {candidate.sectionIndex + 1}.{candidate.slotIndex + 1} (Câu{' '}
                                      {candidate.globalOrderIndex} · {candidate.questionTypeName})
                                    </option>
                                  ))}
                                </select>
                              )}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                    )
                  })}
                </div>

                <div className="mt-3">
                  <button
                    type="button"
                    disabled={summary.totalQuestions >= 20}
                    title={
                      summary.totalQuestions >= 20
                        ? 'Khung đề thi thật tối đa 20 câu hỏi.'
                        : undefined
                    }
                    className={cn(ds.outlineButton, 'h-9 px-3 text-xs')}
                    onClick={() => addSlot(section.localId)}
                  >
                    <Plus className="size-3.5" aria-hidden="true" />
                    Thêm Slot vào Phần {sectionIndex + 1}
                  </button>
                </div>
              </div>
              )
            })}
          </div>

          {validationError && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-xl border border-[#f3bdc9] bg-[#fff1f3] px-4 py-3 text-sm text-[#9f1239]"
            >
              <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
              <span>{validationError}</span>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#CBD8E6] pt-4">
            <button
              type="button"
              disabled={summary.totalQuestions >= 20}
              title={
                summary.totalQuestions >= 20
                  ? 'Khung đề thi thật tối đa 20 câu hỏi.'
                  : undefined
              }
              className={ds.outlineButton}
              onClick={addSection}
            >
              <Plus className="size-4" aria-hidden="true" />
              Thêm Phần thi mới
            </button>
            <div className="flex flex-wrap items-center justify-end gap-3">
              {!summary.isPointsExact && (
                <span className="text-xs font-semibold text-[#9f1239]">
                  Cần tổng trọng số bằng đúng 10.00 đ để lưu (hiện tại:{' '}
                  {summary.totalPoints.toFixed(2)} đ)
                </span>
              )}
              <button
                type="submit"
                disabled={saving || !summary.isPointsExact}
                className={ds.primaryButton}
              >
                <Save className="size-4" aria-hidden="true" />
                {saving ? 'Đang lưu Khung đề…' : 'Lưu Khung đề thi thật'}
              </button>
            </div>
          </div>
        </form>
      )}

      {previewVersion && (
        <FormDialog
          title={`Khung đề v${previewVersion.version}: ${previewVersion.name}`}
          eyebrow={previewVersion.courseCode}
          icon={History}
          size="lg"
          onClose={() => setPreviewVersion(null)}
          footer={
            <div className="flex justify-end">
              <button
                type="button"
                className={ds.outlineButton}
                onClick={() => setPreviewVersion(null)}
              >
                Đóng
              </button>
            </div>
          }
        >
          <div className="space-y-4">
            <div className="flex flex-wrap gap-2">
              <span className={ds.infoChip}>
                <Clock3 className="size-3.5" aria-hidden="true" />
                {previewVersion.durationMinutes} phút
              </span>
              <span className={ds.infoChip}>{previewVersion.totalQuestions} câu hỏi</span>
              <span className={ds.infoChip}>
                Dễ {previewVersion.easyCount} / TB {previewVersion.mediumCount} / Khó{' '}
                {previewVersion.hardCount}
              </span>
            </div>
            {previewVersion.sections.map((sec) => (
              <div key={sec.id} className="rounded-xl border border-[#CBD8E6] bg-[#F8FBFD] p-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h4 className="font-bold text-[#0F2854]">
                    {formatSectionHeading(sec.orderIndex, sec.title)}
                  </h4>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className={ds.infoChip}>{sec.durationMinutes} phút</span>
                    {sec.hasStrictSlotTimers && (
                      <span className={ds.infoChip}>
                        Đồng hồ cứng vị trí ·{' '}
                        {sec.allowSlotCarryOver ? 'Chuyển giờ dư trong Phần' : 'Không chuyển giờ dư'}
                      </span>
                    )}
                  </div>
                </div>
                {sec.description && (
                  <p className="mt-1 text-xs text-[#1E3A5F]">{sec.description}</p>
                )}
                <div className="mt-2.5 divide-y divide-[#E2ECF5]">
                  {sec.slots.map((slot) => {
                    const slotArch = normalizeQuestionArchetype(slot.archetypeCode)
                    const slotMeta = getArchetypeMeta(slotArch)
                    const sourceRef = resolveContextSourceLabel(previewVersion, slot)
                    const minSub = slot.minSubItems ?? 0
                    const maxSub = slot.maxSubItems ?? 0
                    return (
                    <div
                      key={slot.id}
                      className="flex flex-wrap items-center justify-between gap-2 py-2 text-xs text-[#1E3A5F]"
                    >
                      <div>
                        <strong className="text-[#0F2854]">Câu {slot.globalOrderIndex}:</strong>{' '}
                        {slot.questionTypeName} ·{' '}
                        {DIFFICULTY_LABELS[slot.difficulty] ?? slot.difficulty} ·{' '}
                        {slot.bloomLevel ?? 'Mức Bloom linh hoạt'} · {slot.cloCode ?? 'Bất kỳ CLO'}
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className={ds.successChip}>{slot.maxPoints.toFixed(2)} đ</span>
                        {!slotMeta.isSimpleStandard && (
                          <span className={ds.infoChip}>{slotMeta.shortLabel}</span>
                        )}
                        {slot.durationSeconds != null && (
                          <span className={ds.infoChip}>Giờ cứng {slot.durationSeconds}s</span>
                        )}
                        {slot.prepSeconds != null && slot.prepSeconds > 0 && (
                          <span className={ds.mutedChip}>Chuẩn bị {slot.prepSeconds}s</span>
                        )}
                        {maxSub > 0 && (
                          <span className={ds.infoChip}>
                            {minSub === maxSub ? `${minSub} câu con` : `${minSub}–${maxSub} câu con`}
                          </span>
                        )}
                        {slot.maxAudioPlays != null && (
                          <span className={ds.infoChip}>Audio tối đa {slot.maxAudioPlays} lần</span>
                        )}
                        {slot.allowNotepad && <span className={ds.mutedChip}>Bảng nháp</span>}
                        {!slotMeta.isSimpleStandard && slot.keepStimulusVisible === false && (
                          <span className={ds.mutedChip}>Ẩn ngữ liệu khi trả lời</span>
                        )}
                        {sourceRef && (
                          <span className={ds.infoChip}>Đối chiếu từ {sourceRef}</span>
                        )}
                        {slot.gradingMode &&
                          (!slotMeta.isSimpleStandard || slot.gradingMode !== 'TRANSCRIPT_RUBRIC') && (
                            <span className={ds.mutedChip}>
                              {getGradingModeMeta(slot.gradingMode).shortLabel}
                            </span>
                          )}
                        {slotArch !== 'TEXT_WRITING' && (
                          <>
                            <span className={ds.mutedChip}>
                              {slot.inputMode === 'VoiceOnly'
                                ? 'Chỉ ghi âm'
                                : `Sửa nhận diện ${slot.transcriptBufferSeconds ?? 60}s`}
                            </span>
                            <span className={ds.mutedChip}>
                              {slot.hasFollowUp
                                ? `Câu hỏi phụ tối đa ${slot.maxFollowUpQuestions}`
                                : 'Không có câu hỏi phụ'}
                            </span>
                          </>
                        )}
                      </div>
                    </div>
                    )
                  })}
                </div>
              </div>
            ))}
          </div>
        </FormDialog>
      )}
    </section>
  )
}
