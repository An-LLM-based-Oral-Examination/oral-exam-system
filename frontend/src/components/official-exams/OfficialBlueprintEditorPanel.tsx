import { ErrorState } from '@/components/common/ErrorState'
import { drawerButtons } from '@/design/drawerButtons'
import { FieldError } from '@/components/common/formField'
import { FilterSwitch } from '@/components/common/FilterSwitch'
import { FilterDropMenu } from '@/components/common/FilterDropMenu'
import { ConfirmDialog } from '@/design/ConfirmDialog'
import {
  buildInteractiveSpeakingBlueprintRubric,
  buildMonologueSpeakingBlueprintRubric,
  buildPenWritingBlueprintRubric,
} from '@/lib/speakingRubricTemplates'
import { rulesError } from '@/lib/paperPresentation'
import { BlueprintSectionRubricEditor } from './BlueprintSectionRubricEditor'
import { SlotRulesEditor } from './SlotRulesEditor'
import type { BlueprintRubricDto, ItemGroupRule, RoleplayRules } from '@/types/mf04V3.types'
import { roleplayResponseLabels } from '@/lib/roleplayResponse'
import { RefreshButton } from '@/components/common/RefreshButton'
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { BlueprintSections } from './BlueprintSections'
import { useCourseList } from './useCourseList'
import {
  ArrowLeft,
  ArrowRight,
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  FilePenLine,
  ChevronUp,
  Clock3,
  ListChecks,
  Copy,
  Eye,
  History,
  Layers,
  Info,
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
import { FormDialog, SideDrawer } from '@/design/overlays'
import { ds } from '@/design/system'
import { SectionHeader } from '@/design/ui'
import { formatSectionHeading, preparationDate, preparationError } from '@/lib/examPreparation'
import {
  ARCHETYPE_BADGE_CLASSES,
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
  selectedVersion?: string | null
  onDismiss?: () => void
  onSavingChange?: (saving: boolean) => void
  courseId: string
  courseCode: string
  academicProgramCode?: string | null
  startInOverview?: boolean
  onOpenClosTab?: () => void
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

const editorLink =
  'inline-flex min-h-8 items-center gap-1.5 rounded-lg text-sm font-bold text-[#1C4D8D] underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1C4D8D]'

function EditorNavigation({
  section,
  sectionIndex,
  selectedSlotId,
  orderMap,
  canAdd,
  onSelect,
  onAdd,
}: {
  section: EditableSection
  sectionIndex: number
  selectedSlotId?: string
  orderMap: ReadonlyMap<string, number>
  canAdd: boolean
  onSelect: (id?: string) => void
  onAdd: () => void
}) {
  const index = section.slots.findIndex((slot) => slot.localId === selectedSlotId)
  const prev = section.slots[index - 1]
  const next = section.slots[index + 1]
  const currentNumber = selectedSlotId ? orderMap.get(selectedSlotId) : undefined
  return (
    <div className="mt-2.5 flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
      {selectedSlotId && (
        <button type="button" className={editorLink} onClick={() => onSelect(prev?.localId)}>
          <ArrowLeft size={16} aria-hidden />
          {prev ? 'Câu ' + orderMap.get(prev.localId) : 'Về phần ' + (sectionIndex + 1)}
        </button>
      )}
      <div className="ml-auto flex flex-wrap items-center gap-4">
        {next ? (
          <button type="button" className={editorLink} onClick={() => onSelect(next.localId)}>
            {selectedSlotId ? 'Câu ' + orderMap.get(next.localId) : 'Tiếp tục'}
            <ArrowRight size={16} aria-hidden />
          </button>
        ) : (
          canAdd && (
            <button type="button" className={editorLink} onClick={onAdd}>
              <Plus size={16} aria-hidden />
              {currentNumber ? 'Thêm câu ' + (currentNumber + 1) : 'Thêm câu'}
            </button>
          )
        )}
      </div>
    </div>
  )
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
const optionalHint = (
  <span className="text-xs font-normal tracking-normal text-[#526982] normal-case">(Tùy chọn)</span>
)
const scoreBadge =
  'shrink-0 rounded-md bg-[#E7F3FB] px-1.5 py-0.5 text-[11px] font-bold text-[#1C4D8D] tabular-nums'
function formatBlueprintPoints(points: number, percent: boolean, unit = 'đ') {
  if (!Number.isFinite(points)) return '—'
  return percent
    ? (points * 10).toFixed(1) + '%'
    : (Math.round(points * 100) / 100).toFixed(2).replace(/0$/, '') + unit
}

const optionBorder =
  '[&[aria-expanded=false]:not([aria-invalid=true]):not(:hover)]:border-[#4988C4] enabled:hover:border-[#1C4D8D]'
const compactNumberClass =
  'h-10 w-16 shrink-0 px-2 text-center text-sm tabular-nums read-only:bg-slate-100 read-only:text-slate-500 disabled:cursor-not-allowed transition-colors disabled:border-slate-300 disabled:bg-slate-100 disabled:text-slate-500'

function GuidancePanel({ title, guidanceError, hasGuidance, children }: {
  title: string
  guidanceError?: boolean
  hasGuidance: boolean
  children: ReactNode
}) {
  return (
    <CollapsibleDetails
      defaultOpen={Boolean(guidanceError || hasGuidance)}
      className="group/notes min-w-0 overflow-hidden rounded-2xl border border-[#9EB7D2] bg-white"
    >
      <summary className="flex min-h-10 cursor-pointer list-none items-center gap-2.5 bg-[#F4FBFD] px-3 py-2 text-sm font-bold text-[#0F2854] hover:bg-[#E7F3FB] [&::-webkit-details-marker]:hidden">
        <FilePenLine
          className="size-4 shrink-0 text-[#1C4D8D]"
          aria-hidden="true"
        />
        <span className="flex-1">{title}</span>
        {hasGuidance && <span className={ds.infoChip}>Đã nhập</span>}
        <ChevronDown
          className="size-4 shrink-0 -rotate-90 text-[#1C4D8D] transition-transform group-open/notes:rotate-0"
          aria-hidden="true"
        />
      </summary>
      <div className="border-t border-[#c4d8ec] p-3">
        {children}
      </div>
    </CollapsibleDetails>
  )
}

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

function newConversationRules(): RoleplayRules {
  return { minCues: 0, maxCues: 5, responseMode: 'AUDIO_AND_TEXT' }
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
      archetype === 'ORAL_CLOZE_READ_ALOUD'
        ? [clozeGroup(1, defaultMinSub)]
        : normalizedCode === 'LISTENING_SPEAKING'
          ? [
              { code: 'LISTEN', label: 'Listening', count: 3, weight: 1 },
              { code: 'BOTH', label: 'Reading and Listening', count: 2, weight: 2 },
            ]
          : [],
    roleplayRules: archetype === 'AI_ROLEPLAY' ? newConversationRules() : null,
    minSubItems: String(defaultMinSub),
    maxSubItems: String(archetype === 'ORAL_CLOZE_READ_ALOUD' ? defaultMinSub : defaultMaxSub),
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
              itemGroups: slot.itemGroups ?? [],
              roleplayRules: slot.roleplayRules,
              minSubItems: String(minSub),
              maxSubItems: String(maxSub),
              contextSourceLocalId: meta.requiresContextSource ? resolvedSourceLocalId : '',
              gradingMode: resolvedGradingMode,
              useAudioStimulus: meta.supportsAudioStimulus && slot.maxAudioPlays != null,
              maxReRecordings:
                archetype === 'TEXT_WRITING'
                  ? '0'
                  : String(slot.maxReRecordings ?? (archetype === 'AI_ROLEPLAY' ? 0 : 1)),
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

function BlueprintQuestionDetail({
  slot,
  metadata,
  blueprint,
}: {
  slot: OfficialBlueprintSlotDto
  metadata: string[]
  blueprint: OfficialBlueprintDto
}) {
  const type = normalizeQuestionArchetype(slot.archetypeCode)
  const meta = getArchetypeMeta(type)
  const grading = slot.gradingMode ?? meta.defaultGradingMode
  const source = resolveContextSourceLabel(blueprint, slot)
  const writing = type === 'TEXT_WRITING'
  const response = writing
    ? 'Bài viết văn bản · Không ghi âm'
    : slot.roleplayRules?.responseMode ? 'Hội thoại tự động bằng giọng nói' : [
        requiresMandatoryVoiceOnly(type, grading)
          ? 'Bắt buộc ghi âm'
          : slot.inputMode === 'VoiceWithTranscriptEdit'
            ? 'Sửa nhận diện trong ' + (slot.transcriptBufferSeconds ?? 60) + ' giây'
            : 'Chỉ ghi âm',
        slot.maxReRecordings === 0
          ? 'Không ghi lại'
          : 'Ghi lại tối đa ' + (slot.maxReRecordings ?? 1) + ' lần',
        slot.allowRecordingPlayback === false ? 'Không nghe lại' : 'Được nghe lại',
      ].join(' · ')
  const tools = [
    slot.allowNotepad && 'Bảng nháp',
    meta.supportsKeepStimulusVisible &&
      ((slot.keepStimulusVisible ?? meta.defaultKeepStimulusVisible)
        ? 'Giữ ngữ liệu khi trả lời'
        : 'Ẩn ngữ liệu khi trả lời'),
    type === 'ORAL_REPRODUCTION' && 'Ẩn bài viết nguồn khi trình bày',
    type === 'AUDIO_PROMPT_ORAL' && 'Chỉ phát âm thanh câu hỏi',
    slot.roleplayRules?.responseMode && 'AI · ' + roleplayResponseLabels[slot.roleplayRules.responseMode],
    !writing && !slot.roleplayRules?.responseMode &&
      slot.hasFollowUp &&
      (slot.maxFollowUpQuestions
        ? 'Tối đa ' + slot.maxFollowUpQuestions + ' câu hỏi phụ'
        : 'Có câu hỏi phụ'),
  ]
    .filter(Boolean)
    .join(' · ')
  const rows = [
    ['Nhóm câu', slot.itemGroups?.map((g) => groupSummary(g)).join('\n')],
    [
      'Nhập vai',
      slot.roleplayRules &&
        'Hai vai · ' + slot.roleplayRules.minCues + '–' + slot.roleplayRules.maxCues + ' gợi ý',
    ],
    ['Đối chiếu', source],
    ['Trả lời', response],
    ['Tùy chọn', tools],
    ['Phương thức chấm', getGradingModeMeta(grading).shortLabel],
    ['Soạn đề', slot.authoringGuidelineNotes?.trim()],
    ['Hướng dẫn chấm', slot.scoringRuleNotes?.trim()],
  ] as const
  return (
    <div className="min-w-0 space-y-2 wrap-anywhere text-[#0F2854]">
      <div className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-start gap-2">
        <span className="rounded-lg bg-[#E7F3FB] px-2 py-1 text-xs font-bold text-[#1C4D8D]">
          Câu {slot.globalOrderIndex}
        </span>
        <h5 className="pt-0.5 text-sm font-bold">{slot.questionTypeName || meta.shortLabel}</h5>
        <span className="pt-0.5 text-sm font-bold text-[#14765E] tabular-nums">
          {slot.maxPoints.toFixed(2)} đ
        </span>
      </div>
      {(metadata.length > 0 ||
        (slot.questionTypeName && slot.questionTypeName !== meta.shortLabel)) && (
        <p className="text-xs leading-5 font-semibold text-[#365579]">
          {[
            slot.questionTypeName && slot.questionTypeName !== meta.shortLabel && meta.shortLabel,
            ...metadata,
          ]
            .filter(Boolean)
            .join(' · ')}
        </p>
      )}
      <dl className="grid grid-cols-[minmax(0,26%)_minmax(0,1fr)] gap-x-3 gap-y-1.5 text-sm leading-5 sm:grid-cols-[7.5rem_minmax(0,1fr)]">
        {rows.map(([label, value]) =>
          value ? (
            <div key={label} className="contents">
              <dt className="font-semibold text-[#486281]">{label}</dt>
              <dd className="whitespace-pre-wrap">{value}</dd>
            </div>
          ) : null,
        )}
      </dl>
    </div>
  )
}
function BlueprintSummary({
  previewVersion,
  inDrawer = false,
}: {
  previewVersion: OfficialBlueprintDto
  inDrawer?: boolean
}) {
  return (
    <div className="space-y-3">
      {!inDrawer && (
        <>
          {' '}
          <div className="flex flex-wrap items-center gap-2 rounded-xl border border-[#CBD8E6] bg-white px-3.5 py-2 text-xs font-semibold text-[#1E3A5F]">
            <span className="inline-flex items-center gap-1 font-bold text-[#0F2854]">
              <Clock3 className="size-3.5 text-[#1C4D8D]" aria-hidden="true" />
              {previewVersion.durationMinutes} phút
            </span>
            <span className="text-[#9EB7D2]">·</span>
            <span className="font-bold text-[#0F2854]">
              {previewVersion.sections.length} Phần · {previewVersion.totalQuestions} câu hỏi
            </span>
            {!isEnglishCourseCode(previewVersion.courseCode, previewVersion.academicProgramCode) && (
              <>
                <span className="text-[#9EB7D2]">·</span>
                <span>
                  Dễ {previewVersion.easyCount} / TB {previewVersion.mediumCount} / Khó{' '}
                  {previewVersion.hardCount}
                </span>
              </>
            )}
          </div>
        </>
      )}
      <BlueprintSections
        blueprint={previewVersion}
        collapsible={false}
        showSectionPoints
        renderDrawerQuestion={
          inDrawer
            ? (slot, metadata) => (
                <BlueprintQuestionDetail
                  slot={slot}
                  metadata={metadata}
                  blueprint={previewVersion}
                />
              )
            : undefined
        }
        renderRules={(slot) => {
          const slotArch = normalizeQuestionArchetype(slot.archetypeCode)
          const slotMeta = getArchetypeMeta(slotArch)
          const sourceRef = resolveContextSourceLabel(previewVersion, slot)
          return (
            <div className="pt-1">
              <p className="font-semibold text-[#1C4D8D]">Quy định chi tiết</p>
              <div className="mt-2 flex flex-wrap gap-1.5">
                {slot.itemGroups?.map((group) => (
                  <span key={group.code} className={ds.infoChip}>
                    {groupSummary(group)}
                  </span>
                ))}
                {slot.roleplayRules && (
                  <span className={ds.infoChip}>
                    Hai vai · {slot.roleplayRules.minCues}–{slot.roleplayRules.maxCues} gợi ý
                  </span>
                )}
                <span className={ARCHETYPE_BADGE_CLASSES[slotMeta.badgeTone]}>
                  {slotMeta.shortLabel}
                </span>
                {slotArch !== 'TEXT_WRITING' && !slot.roleplayRules?.responseMode && (
                  <span className={ds.mutedChip}>
                    Ghi lại {slot.maxReRecordings ?? 1} lần ·{' '}
                    {slot.allowRecordingPlayback === false ? 'Không nghe lại' : 'Được nghe lại'}
                  </span>
                )}
                {slot.allowNotepad && <span className={ds.mutedChip}>Bảng nháp</span>}
                {!slotMeta.isSimpleStandard && slot.keepStimulusVisible === false && (
                  <span className={ds.mutedChip}>Ẩn ngữ liệu khi trả lời</span>
                )}
                {sourceRef && <span className={ds.infoChip}>Đối chiếu từ {sourceRef}</span>}
                {slot.gradingMode &&
                  (!slotMeta.isSimpleStandard || slot.gradingMode !== 'TRANSCRIPT_RUBRIC') && (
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
                {slot.roleplayRules?.responseMode && (
                  <span className={ds.infoChip}>AI · {roleplayResponseLabels[slot.roleplayRules.responseMode]}</span>
                )}
                {slotArch !== 'TEXT_WRITING' && !slot.roleplayRules?.responseMode && slot.hasFollowUp && (
                  <span className={ds.infoChip}>
                    Câu hỏi phụ tối đa {slot.maxFollowUpQuestions}
                  </span>
                )}
              </div>
            </div>
          )
        }}
      />
    </div>
  )
}
export function OfficialBlueprintEditorPanel({
  courseId,
  courseCode,
  academicProgramCode,
  selectedVersion,
  onDismiss,
  onSavingChange,
  startInOverview = false,
  onOpenClosTab,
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

  const [validationIssue, setValidationIssue] = useState<BlueprintValidationIssue | null>(null)
  const [activeSectionId, setActiveSectionId] = useState('')
  const [focusedSlot, setFocusedSlot] = useState('')
  const [expandedSection, setExpandedSection] = useState<string | null>(null)
  const [confirmation, setConfirmation] = useState<{
    title: string
    message: string
    label: string
    tone?: 'warning' | 'danger'
    run: () => void
  }>()
  function revealSlot(sectionId: string, slotId: string) {
    selectSection(sectionId)
    setFocusedSlot(slotId)
  }
  const [saveNotice, setSaveNotice] = useState('')
  const [saving, setSaving] = useState(false)
  useEffect(() => {
    onSavingChange?.(saving)
  }, [saving, onSavingChange])
  const [pendingDiscardAction, setPendingDiscardAction] = useState<(() => void) | null>(null)
  const [clozeDrafts, setClozeDrafts] = useState<
    Record<string, { passageCount?: string; count?: string }>
  >({})
  const savePendingRef = useRef(false)
  const sectionNodeRefs = useRef<Record<string, HTMLDivElement | null>>({})
  const focusTimerRef = useRef<number | null>(null)

  const [editing, setEditing] = useState(false)
  const [discard, setDiscard] = useState(false)
  const [baseline, setBaseline] = useState<{ name: string; sections: EditableSection[] }>()
  const dirty = Boolean(
    baseline &&
    (name !== baseline.name || sections !== baseline.sections || Object.keys(percentDrafts).length),
  )
  useEffect(() => {
    onDirtyChange?.(dirty)
    if (!dirty) return
    const warn = (event: BeforeUnloadEvent) => event.preventDefault()
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [dirty, onDirtyChange])
  const [historyOpen, setHistoryOpen] = useState(false)
  const [previewVersion, setPreviewVersion] = useState<OfficialBlueprintDto | null>(null)
  const [previewLoading, setPreviewLoading] = useState(false)
  const [activatingVersionId, setActivatingVersionId] = useState<string | null>(null)
  const [loadingIntoEditorId, setLoadingIntoEditorId] = useState<string | null>(null)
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
          selectedVersion === undefined
            ? officialBlueprintService.getActive(courseId, controller.signal)
            : selectedVersion
              ? officialBlueprintService
                  .getVersion(courseId, selectedVersion, controller.signal)
                  .then((blueprint) => ({ hasBlueprint: true, blueprint }))
              : Promise.resolve({ hasBlueprint: false, blueprint: null }),
          officialBlueprintService.listVersions(courseId, controller.signal),
          courseQuestionTypeService.list(courseId, true, controller.signal),
          courseCloService.list(courseId),
        ])
        if (!isMountedRef.current || controller.signal.aborted || epoch !== loadEpochRef.current)
          return

        const activeQts = qtList.filter((item) => item.isActive)
        const activeClos = cloList.filter((item) => item.isActive)
        setAllQuestionTypes(qtList)
        setAllClos(cloList)
        setQuestionTypes(activeQts)
        setClos(activeClos)
        const group = versionList.find((v) => v.id === selectedVersion)?.blueprintGroupId
        setVersions(
          selectedVersion === null
            ? []
            : versionList.filter((v) => !group || v.blueprintGroupId === group),
        )
        setEditing(false)
        setHistoryOpen(false)
        setActiveBlueprint(bpRes.hasBlueprint ? bpRes.blueprint : null)
        setPercentDrafts({})
        setClozeDrafts({})
        setHasEditedPoints(false)

        setValidationIssue(null)

        if (bpRes.hasBlueprint && bpRes.blueprint) {
          const qtLookup = new Map(qtList.map((item) => [item.id, item]))
          const mappedSections = mapBlueprintToSections(bpRes.blueprint, qtLookup)
          setBaseline({ name: bpRes.blueprint.name, sections: mappedSections })
          setName(bpRes.blueprint.name)
          setSections(mappedSections)
          setFocusedSlot('')
          setExpandedSection(null)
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
          setName(`Khung đề thi vấn đáp chính thức ${courseCode}`)
          const initialSections = [initialSec]
          setBaseline({
            name: 'Khung đề thi vấn đáp chính thức ' + courseCode,
            sections: initialSections,
          })
          setSections(initialSections)
          setActiveSectionId(initialSec.localId)
          setFocusedSlot('')
          setExpandedSection(null)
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
    [courseCode, courseId, selectedVersion],
  )

  function runWithDirtyGuard(action: () => void) {
    if (!dirty) {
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

  function clearValidation() {
    setValidationIssue(null)
  }

  function renderFieldError(id: string) {
    if (validationIssue?.fieldId !== id) return null
    return (
      <div role="alert" id={id + '-error'} className="mt-1 basis-full">
        <FieldError message={validationIssue.message} />
      </div>
    )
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
      setFocusedSlot(issue.slotId ?? '')
      setExpandedSection(null)
    }
    if (focusTimerRef.current !== null) {
      window.clearTimeout(focusTimerRef.current)
    }
    focusTimerRef.current = window.setTimeout(() => {
      focusTimerRef.current = null
      const targetEl =
        (issue.fieldId ? document.getElementById(issue.fieldId) : null) ??
        (issue.slotId ? document.getElementById('bp-question-' + issue.slotId) : null) ??
        sectionNodeRefs.current[issue.sectionId ?? '']
      if (!targetEl) return
      for (let node = targetEl.parentElement; node; node = node.parentElement) {
        if (node instanceof HTMLDetailsElement) node.open = true
      }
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

    setValidationIssue(normalizedIssue)
    focusIssueTarget(normalizedIssue)
  }

  const resolvedActiveSectionId = sections.some((s) => s.localId === activeSectionId)
    ? activeSectionId
    : (sections[0]?.localId ?? '')

  const selectedSection = sections.find((sec) => sec.localId === resolvedActiveSectionId)
  const selectedSlotId = selectedSection?.slots.find(
    (slot) => slot.localId === focusedSlot,
  )?.localId

  function navigateEditor(action: () => void) {
    const issue = validateName()
    if (issue) return reportValidationIssue(issue)
    if (selectedSection) {
      if (selectedSlotId) {
        const index = selectedSection.slots.findIndex((item) => item.localId === selectedSlotId)
        const result = readSlot(selectedSection, index)
        if ('message' in result) return reportValidationIssue(result)
      } else {
        const partIssue = validateSection(selectedSection)
        if (partIssue) return reportValidationIssue(partIssue)
      }
    }
    clearValidation()
    action()
  }

  function selectSection(secId: string) {
    setActiveSectionId(secId)
    setExpandedSection(null)
    if (focusTimerRef.current !== null) window.clearTimeout(focusTimerRef.current)
    setFocusedSlot('')
    if (window.innerWidth < 1024) {
      window.requestAnimationFrame(() =>
        sectionNodeRefs.current[secId]?.scrollIntoView?.({ block: 'start' }),
      )
    } else {
      sectionNodeRefs.current[secId]?.parentElement?.scrollTo?.({ top: 0 })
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
    selectSection(created.localId)
  }

  function removeSection(secId: string) {
    clearValidation()
    setSaveNotice('')
    if (sections.length <= 1) return
    const idx = sections.findIndex((sec) => sec.localId === secId)
    const filtered = sections.filter((sec) => sec.localId !== secId)
    if (secId === resolvedActiveSectionId)
      selectSection(filtered[Math.min(idx, filtered.length - 1)].localId)
    setSections(rebalanceNewDraftPoints(pruneInvalidContextSources(filtered)))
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
    const newSlot = createEmptySlot(
      defaultQt,
      suggestedPoints,
      defaultArch,
      questionTypes[0]?.code,
      courseCode,
    )
    revealSlot(secId, newSlot.localId)
    setSections((current) => {
      const currentSlots = current.reduce((acc, sec) => acc + sec.slots.length, 0)
      if (currentSlots >= 20) return current
      return rebalanceNewDraftPoints(
        current.map((sec) => {
          if (sec.localId !== secId) return sec

          return { ...sec, slots: [...sec.slots, newSlot] }
        }),
      )
    })
  }

  function duplicateSlot(secId: string, slotId: string) {
    if (summary.totalQuestions >= 20) return
    clearValidation()
    setSaveNotice('')
    const cloneId = makeId('slot')
    revealSlot(secId, cloneId)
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
            localId: cloneId,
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
    if (selectedSection?.localId === secId && selectedSlotId === slotId) {
      const index = selectedSection.slots.findIndex((s) => s.localId === slotId)
      const neighbor = selectedSection.slots[index + 1] ?? selectedSection.slots[index - 1]
      if (neighbor) revealSlot(secId, neighbor.localId)
      else selectSection(secId)
    }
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
            next.minSubItems = next.maxSubItems = String(
              next.itemGroups.reduce((sum, g) => sum + g.count, 0),
            )
          }
          if (key === 'questionTypeId') {
            next.itemGroups = []
            next.roleplayRules = null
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
              next.roleplayRules = newConversationRules()
            }

            if (archetype === 'ORAL_CLOZE_READ_ALOUD') {
              const count = Math.max(1, meta.defaultMinSubItems)
              next.minSubItems = next.maxSubItems = String(count)
              next.itemGroups = [clozeGroup(1, count)]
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
            const prevArchetype = normalizeQuestionArchetype(allQuestionTypesMap.get(slot.questionTypeId)?.archetypeCode)
            if (archetype === 'TEXT_WRITING') {
              next.maxReRecordings = '0'
              next.allowRecordingPlayback = false
            } else if (archetype === 'AI_ROLEPLAY') {
              if (prevArchetype !== 'AI_ROLEPLAY') next.maxReRecordings = '0'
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

  function validateName(): BlueprintValidationIssue | undefined {
    const trimmedName = name.trim()
    if (!trimmedName || trimmedName.length > 200) {
      return {
        message: 'Nhập tên khung đề, tối đa 200 ký tự.',
        fieldId: 'bp-name',
      }
    }
  }
  function validateSection(sec: EditableSection): BlueprintValidationIssue | undefined {
    const secTitle = sec.title.trim()
    const secDesc = sec.description.trim()
    const secDur = Number(sec.durationMinutes)
    if (!secTitle || secTitle.length > 150) {
      return {
        message: 'Nhập tên phần, tối đa 150 ký tự.',
        sectionId: sec.localId,
        fieldId: `sec-title-${sec.localId}`,
      }
    }
    if (secDesc.length > 1000) {
      return {
        message: `Mô tả Phần tối đa 1000 ký tự.`,
        sectionId: sec.localId,
        fieldId: `sec-desc-${sec.localId}`,
      }
    }
    if (!Number.isInteger(secDur) || secDur < 1 || secDur > 180) {
      return {
        message: `Thời lượng phải là số nguyên từ 1 đến 180 phút.`,
        sectionId: sec.localId,
        fieldId: `sec-duration-${sec.localId}`,
      }
    }
    if (sec.scoringRuleNotes.trim().length > 2000) {
      return {
        message: `Quy chế chấm điểm chung không được vượt quá 2.000 ký tự.`,
        sectionId: sec.localId,
        fieldId: `sec-scoring-rule-${sec.localId}`,
      }
    }
    if (sec.authoringGuidelineNotes.trim().length > 2000) {
      return {
        message: `Quy chuẩn soạn đề không được vượt quá 2.000 ký tự.`,
        sectionId: sec.localId,
        fieldId: `sec-authoring-guide-${sec.localId}`,
      }
    }
  }
  function readSlot(
    sec: EditableSection,
    qIdx: number,
  ): OfficialBlueprintSlotInput | BlueprintValidationIssue {
    const slot = sec.slots[qIdx]
    if (!slot.questionTypeId || !questionTypes.some((q) => q.id === slot.questionTypeId)) {
      return {
        message: `Vui lòng chọn Loại câu hỏi đang hoạt động.`,
        sectionId: sec.localId,
        slotId: slot.localId,
        fieldId: `slot-qt-${slot.localId}`,
      }
    }
    if (!isEnglishCourse && slot.cloId && !clos.some((c) => c.id === slot.cloId)) {
      return {
        message: `CLO đã chọn không còn hoạt động.`,
        sectionId: sec.localId,
        slotId: slot.localId,
        fieldId: `slot-clo-${slot.localId}`,
      }
    }
    const qt = allQuestionTypesMap.get(slot.questionTypeId)
    const archetype = normalizeQuestionArchetype(qt?.archetypeCode)
    const meta = getArchetypeMeta(archetype)

    const rawPts = Number(slot.maxPoints)
    const ptsCents = Number.isFinite(rawPts) ? Math.round(rawPts * 100) : NaN
    const pts = ptsCents / 100
    if (!Number.isFinite(ptsCents) || ptsCents <= 0 || ptsCents > 1000) {
      return {
        message: showPercent
          ? 'Nhập tỷ trọng lớn hơn 0 và tối đa 100%.'
          : 'Nhập từ 0.01 đến 10 điểm.',
        sectionId: sec.localId,
        slotId: slot.localId,
        fieldId: `slot-pts-${slot.localId}`,
      }
    }

    const durationSeconds: number | null = null
    const prepSeconds: number | null = null
    if (slot.scoringRuleNotes.trim().length > 2000) {
      return {
        message: `Quy chế chấm riêng của vị trí không được vượt quá 2.000 ký tự.`,
        sectionId: sec.localId,
        slotId: slot.localId,
        fieldId: `slot-scoring-rule-${slot.localId}`,
      }
    }
    if (slot.authoringGuidelineNotes.trim().length > 2000) {
      return {
        message: `Quy chuẩn soạn đề riêng của vị trí không được vượt quá 2.000 ký tự.`,
        sectionId: sec.localId,
        slotId: slot.localId,
        fieldId: `slot-authoring-guide-${slot.localId}`,
      }
    }

    const effectiveGradingMode =
      meta.allowedGradingModes.length === 1 ? meta.defaultGradingMode : slot.gradingMode
    if (!isGradingModeAllowed(archetype, effectiveGradingMode)) {
      return {
        message: `Phương thức chấm không tương thích với kiểu bài "${meta.label}".`,
        sectionId: sec.localId,
        slotId: slot.localId,
        fieldId: `slot-grading-${slot.localId}`,
      }
    }

    const ruleError = rulesError(slot.itemGroups ?? [], slot.roleplayRules)
    if (ruleError) {
      return {
        message: ruleError,
        sectionId: sec.localId,
        slotId: slot.localId,
        fieldId:
          archetype === 'ORAL_CLOZE_READ_ALOUD'
            ? 'slot-cloze-passageCount-' + slot.localId
            : 'slot-rules-' + slot.localId,
      }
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
      return {
        message:
          meta.minSubItemsFloor >= 1
            ? `Kiểu bài "${meta.label}" bắt buộc hành lang câu hỏi con từ ${meta.minSubItemsFloor} đến ${meta.maxSubItemsCeiling} (tối thiểu ≤ tối đa).`
            : `Hành lang câu hỏi con phải là số nguyên từ 0 đến ${meta.maxSubItemsCeiling} (tối thiểu ≤ tối đa).`,
        sectionId: sec.localId,
        slotId: slot.localId,
        fieldId: `slot-min-sub-${slot.localId}`,
      }
    }

    const fixedRecording = archetype === 'TEXT_WRITING' || (archetype === 'AI_ROLEPLAY' && !!slot.roleplayRules?.responseMode)
    const maxReRecordings = fixedRecording ? 0 : Number(slot.maxReRecordings)
    if (
      !fixedRecording &&
      (!slot.maxReRecordings.trim() ||
        !Number.isInteger(maxReRecordings) ||
        maxReRecordings < 0 ||
        maxReRecordings > 2)
    ) {
      return {
        message: 'Số lần ghi âm lại phải là số nguyên từ 0 đến 2.',
        sectionId: sec.localId,
        slotId: slot.localId,
        fieldId: 'slot-re-recordings-' + slot.localId,
      }
    }
    let maxAudioPlays: number | null = null
    if (meta.supportsAudioStimulus && slot.useAudioStimulus) {
      const parsedAudio = Number(slot.maxAudioPlays.trim())
      if (!Number.isInteger(parsedAudio) || parsedAudio < 1 || parsedAudio > 5) {
        return {
          message: `Số lượt nghe tệp âm thanh tối đa phải là số nguyên từ 1 đến 5 lần.`,
          sectionId: sec.localId,
          slotId: slot.localId,
          fieldId: `slot-audio-plays-${slot.localId}`,
        }
      }
      maxAudioPlays = parsedAudio
    }

    let contextSourceGlobalOrderIndex: number | null = null
    if (meta.requiresContextSource || effectiveGradingMode === 'CROSS_BLOCK_CHECK') {
      if (!slot.contextSourceLocalId) {
        return {
          message: `Kiểu bài "${meta.label}" bắt buộc chọn Vị trí nguồn đứng trước để đối chiếu.`,
          sectionId: sec.localId,
          slotId: slot.localId,
          fieldId: `slot-source-${slot.localId}`,
        }
      }
      const resolvedGlobal = slotGlobalOrderMap.get(slot.contextSourceLocalId)
      if (
        resolvedGlobal == null ||
        resolvedGlobal < 1 ||
        resolvedGlobal >= (slotGlobalOrderMap.get(slot.localId) ?? 0)
      ) {
        return {
          message: `Vị trí nguồn đối chiếu phải đứng trước vị trí hiện tại (không được tự trỏ hoặc tạo vòng lặp).`,
          sectionId: sec.localId,
          slotId: slot.localId,
          fieldId: `slot-source-${slot.localId}`,
        }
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
        return {
          message: `Thời gian chỉnh sửa văn bản nhận diện phải từ 10 đến 300 giây.`,
          sectionId: sec.localId,
          slotId: slot.localId,
          fieldId: `slot-buffer-${slot.localId}`,
        }
      }
      bufferSeconds = parsedBuf
    }

    const freeConversation = archetype === 'AI_ROLEPLAY' && !!slot.roleplayRules?.responseMode
    const effectiveHasFollowUp = freeConversation || (!meta.forbidsFollowUp && slot.hasFollowUp)
    let maxFollowUp = 0
    if (effectiveHasFollowUp) {
      // The legacy slot schema retains a bounded value. New conversations use responseMode.
      const parsedFollowUp = freeConversation ? 2 : Number(slot.maxFollowUpQuestions)
      if (!Number.isInteger(parsedFollowUp) || parsedFollowUp < 1 || parsedFollowUp > 5) {
        return {
          message: `Số câu hỏi phụ tối đa phải từ 1 đến 5.`,
          sectionId: sec.localId,
          slotId: slot.localId,
          fieldId: `slot-fu-${slot.localId}`,
        }
      }
      maxFollowUp = parsedFollowUp
    }
    return {
      slotOrderInSection: qIdx + 1,
      questionTypeId: slot.questionTypeId,
      cloId: isEnglishCourse ? null : slot.cloId || null,
      difficulty: slot.difficulty || 'medium',
      bloomLevel: isEnglishCourse ? null : slot.bloomLevel || null,
      maxPoints: pts,
      inputMode: effectiveInputMode,
      transcriptBufferSeconds: bufferSeconds,
      hasFollowUp: effectiveHasFollowUp,
      maxFollowUpQuestions: maxFollowUp,
      durationSeconds,
      prepSeconds,
      itemGroups: slot.itemGroups?.length
        ? slot.itemGroups.map((g) => ({ ...g, label: g.label.trim() }))
        : undefined,
      roleplayRules: slot.roleplayRules ?? undefined,
      minSubItems: meta.supportsSubItems || parsedMaxSub > 0 ? parsedMinSub : 0,
      maxSubItems: meta.supportsSubItems || parsedMaxSub > 0 ? parsedMaxSub : 0,
      contextSourceSlotId: null,
      contextSourceGlobalOrderIndex,
      gradingMode: effectiveGradingMode,
      maxReRecordings,
      allowRecordingPlayback: !fixedRecording && slot.allowRecordingPlayback,
      maxAudioPlays,
      allowNotepad: meta.supportsNotepad ? slot.allowNotepad : false,
      keepStimulusVisible: meta.supportsKeepStimulusVisible
        ? slot.keepStimulusVisible
        : meta.defaultKeepStimulusVisible,
      scoringRuleNotes: slot.scoringRuleNotes.trim() || null,
      authoringGuidelineNotes: slot.authoringGuidelineNotes.trim() || null,
    }
  }
  async function handleSave(confirmed = false) {
    if (savePendingRef.current) return
    const nameIssue = validateName()
    if (nameIssue) return reportValidationIssue(nameIssue)
    const trimmedName = name.trim()
    if (sections.length === 0) {
      reportValidationIssue({ message: 'Khung đề phải có ít nhất 1 Phần.' })
      return
    }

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

    for (let sIdx = 0; sIdx < sections.length; sIdx += 1) {
      const sec = sections[sIdx]
      const sectionIssue = validateSection(sec)
      if (sectionIssue) return reportValidationIssue(sectionIssue)
      const secTitle = sec.title.trim()
      const secDur = Number(sec.durationMinutes)
      if (sec.slots.length === 0) {
        reportValidationIssue({
          message: `Phải có ít nhất 1 câu hỏi.`,
          sectionId: sec.localId,
        })
        return
      }

      const hasStrictSlotTimers = false
      const allowSlotCarryOver = false

      totalDuration += secDur
      totalSlots += sec.slots.length

      const payloadSlots: OfficialBlueprintSlotInput[] = []
      for (let qIdx = 0; qIdx < sec.slots.length; qIdx += 1) {
        const result = readSlot(sec, qIdx)
        if ('message' in result) return reportValidationIssue(result)
        sumPoints += Math.round(result.maxPoints * 100)
        const slot = sec.slots[qIdx]
 const archetype=normalizeQuestionArchetype(allQuestionTypesMap.get(slot.questionTypeId)?.archetypeCode)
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
payloadSlots.push({...result,...(sanitizedSlotRubric ? {rubric:sanitizedSlotRubric}: {})})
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

    if (activeBlueprint?.isReferenced && selectedVersion !== null && !confirmed) {
      setConfirmation({
        tone: 'warning',
        title: 'Tạo phiên bản mới?',
        message:
          'Khung đề này đã được sử dụng. Hệ thống sẽ lưu thay đổi thành phiên bản mới và giữ nguyên các bộ đề hiện có.',
        label: 'Lưu phiên bản mới',
        run: () => void handleSave(true),
      })
      return
    }
    savePendingRef.current = true
    setSaving(true)
    clearValidation()
    setSaveNotice('')
    try {
      const response = await officialBlueprintService.save(courseId, {
        ...(selectedVersion === null
          ? { createIndependent: true }
          : activeBlueprint
            ? { structureId: activeBlueprint.id }
            : {}),
        name: trimmedName,
        sections: payloadSections,
      })
      const message = response.createdNewVersion
        ? `Đã nâng cấp Khung đề thi thật lên phiên bản v${response.blueprint.version} và kích hoạt làm bản hoạt động (bản cũ vẫn được giữ nguyên cho bộ đề trước đó). Với các đợt thi chưa bàn giao đề, bạn có thể vào mục Chuẩn bị đề thi để chọn áp dụng v${response.blueprint.version}.`
        : `Đã lưu Khung đề thi thật phiên bản v${response.blueprint.version}.`
      if (!isMountedRef.current) return
      if (onDismiss)
        toast.success(
          response.createdNewVersion
            ? 'Đã tạo phiên bản ' + response.blueprint.version + ' của khung đề.'
            : 'Đã lưu khung đề.',
        )
      else setSaveNotice(message)
      if (selectedVersion === undefined) await load()
      if (!isMountedRef.current) return
      onChanged?.()
    } catch (err) {
      if (isMountedRef.current) {
        const rawErr = preparationError(err)
        const matchedSection = sections.find((sec, index) => {
          const title = sec.title.trim()
          return (title && rawErr.includes(`"${title}"`)) || rawErr.includes(`Phần ${index + 1}`)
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
    setEditing(true)
    const mappedSections = mapBlueprintToSections(detail, allQuestionTypesMap)
    setName(detail.name)
    setSections(mappedSections)
    setActiveSectionId(mappedSections[0]?.localId ?? '')
    setFocusedSlot('')
    setExpandedSection(null)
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
      if (selectedVersion === undefined) await load()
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
            roleplayRules: newConversationRules(),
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
    setFocusedSlot('')
    setExpandedSection(null)
    toast.success('Đã nạp mẫu Khung đề PEN chuẩn (4 Phần · 8 Vị trí · 60 phút · 10.00đ).')
  }

  const overview =
    startInOverview && activeBlueprint?.sections.length && !editing ? activeBlueprint : null
  function cancelEditing() {
    if (baseline) {
      setName(baseline.name)
      setSections(baseline.sections)
      setActiveSectionId(baseline.sections[0]?.localId ?? '')
      setFocusedSlot('')
      setExpandedSection(null)
    }
    setPercentDrafts({})
    setHasEditedPoints(false)
    setSaveNotice('')
    clearValidation()
    setDiscard(false)
    setEditing(false)
  }
  return (
    <section

      className={onDismiss ? 'flex min-h-0 flex-1 flex-col' : cn(ds.section, 'overflow-clip')}
    >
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
      {!onDismiss && (
        <SectionHeader
          icon={Layers}
          title="Khung đề thi"
          hint="Quản lý cấu trúc, trọng số và thời lượng của đề thi chính thức."
          badge={activeBlueprint ? `Phiên bản v${activeBlueprint.version}` : 'Chưa cấu hình'}
          action={
            <div className="flex shrink-0 flex-wrap items-center justify-end gap-2">
              {!editing && (
                <>
                  <button
                    type="button"
                    className={cn(ds.outlineButton, 'whitespace-nowrap')}
                    onClick={() => setHistoryOpen((open) => !open)}
                  >
                    <History className="size-4 shrink-0" aria-hidden="true" />
                    Lịch sử phiên bản ({versions.length})
                  </button>
                  {!dirty && <RefreshButton onClick={() => void load()} busy={loading} />}
                </>
              )}
            </div>
          }
        />
      )}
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

      {historyOpen && !editing && (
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
              <div className={ds.rowList}>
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
                          {activatingVersionId === ver.id ? 'Đang chọn…' : 'Chọn làm bản hoạt động'}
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
      {confirmation && (
        <ConfirmDialog
          tone={confirmation.tone ?? 'danger'}
          title={confirmation.title}
          message={confirmation.message}
          confirmLabel={confirmation.label}
          cancelLabel="Hủy"
          onCancel={() => setConfirmation(undefined)}
          onConfirm={() => {
            confirmation.run()
            setConfirmation(undefined)
          }}
        />
      )}
      {discard && (
        <ConfirmDialog
          title="Bỏ thay đổi khung đề?"
          message="Các chỉnh sửa chưa lưu sẽ bị mất."
          confirmLabel="Bỏ thay đổi"
          cancelLabel="Tiếp tục sửa"
          onCancel={() => setDiscard(false)}
          onConfirm={cancelEditing}
        />
      )}
      {loading ? (
        <LoadingState />
      ) : overview ? (
        <div className="space-y-3 p-4 sm:p-5">
          {saveNotice && (
            <p role="status" className="text-sm font-semibold text-emerald-800">
              {saveNotice}
            </p>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="min-w-0 flex-1 basis-52 text-base font-bold [overflow-wrap:anywhere] text-[#0F2854]">
              {overview.name}
            </h3>
            {versions.length > 1 && (
              <FilterDropMenu
                label="Xem phiên bản"
                className="w-52"
                value={overview.id}
                disabled={previewLoading || Boolean(activatingVersionId)}
                options={versions.map((v) => ({
                  value: v.id,
                  label: 'v' + v.version + (v.isActive ? ' · Đang dùng' : ''),
                }))}
                onChange={(id) => {
                  if (id !== overview.id) void openVersionPreview(id)
                }}
              />
            )}
            <button
              type="button"
              className={ds.primaryButton}
              disabled={Boolean(activatingVersionId || loadingIntoEditorId || previewLoading)}
              onClick={() => setEditing(true)}
            >
              <PenLine className="size-4" /> Chỉnh sửa
            </button>
          </div>
          <BlueprintSummary key={overview.id} previewVersion={overview} />
        </div>
      ) : error && !activeBlueprint && questionTypes.length === 0 ? null : questionTypes.length ===
        0 ? (
        <div className="p-6">
          <EmptyState
            icon={Layers}
            title="Cần tạo Loại câu hỏi trước khi thiết lập Khung đề thi thật"
            description={`Môn ${courseCode} chưa có Loại câu hỏi đang hoạt động.`}
            action={
              onOpenQuestionTypesTab ? (
                <button type="button" className={ds.primaryButton} onClick={onOpenQuestionTypesTab}>
                  Chuyển sang tab Loại câu hỏi
                </button>
              ) : undefined
            }
          />
        </div>
      ) : (
        <form
          onSubmit={(e) => {
            e.preventDefault()
            void handleSave()
          }}
          className={cn(
            'flex min-h-0 flex-col',
            '[&_[placeholder]]:placeholder:font-normal [&_[placeholder]]:placeholder:text-slate-500',
            onDismiss
              ? 'flex-1 overflow-y-auto lg:overflow-hidden [@media(max-height:560px)]:overflow-y-auto'
              : 'max-h-[90dvh]',
          )}
          noValidate
        >
          <div className="shrink-0 space-y-2 border-b border-[#B8D1EA] bg-[#F8FBFD] px-4 py-3">
            {activeBlueprint &&
              (!activeBlueprint.sections || activeBlueprint.sections.length === 0) && (
                <div className="flex items-center gap-2 rounded-xl border border-[#efd092] bg-[#fff8eb] px-3.5 py-2 text-xs font-medium text-[#855209]">
                  <AlertTriangle className="size-4 shrink-0" aria-hidden="true" />
                  <span>
                    Khung đề cũ chưa có cấu trúc theo từng Phần — cấu hình Phần & bấm{' '}
                    <strong>Lưu khung đề</strong> để nâng cấp.
                  </span>
                </div>
              )}

            {!isEnglishCourse && !clos.length && onOpenClosTab && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-amber-50 px-3 py-2 text-sm text-amber-900">
                Chưa có chuẩn đầu ra đang hoạt động.
                <button type="button" className={ds.outlineButton} onClick={onOpenClosTab}>
                  Mở chuẩn đầu ra
                </button>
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

            <div className="min-w-0">
              <label
                htmlFor="bp-name"
                className={fieldLabelClass(validationIssue?.fieldId === 'bp-name')}
              >
                Tên khung đề <span className="text-[#c2415b]">*</span>
              </label>

              <div className="mt-1.5 grid items-center gap-3 sm:grid-cols-[minmax(0,1fr)_auto]">
                <input
                  id="bp-name"
                  spellCheck={false}
                  aria-invalid={validationIssue?.fieldId === 'bp-name'}
                  placeholder="Ví dụ: Khung đề vấn đáp cuối kỳ"
                  aria-describedby={
                    validationIssue?.fieldId === 'bp-name'
                      ? validationIssue.fieldId + '-error'
                      : undefined
                  }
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
                    'h-10 text-sm',
                    validationIssue?.fieldId === 'bp-name' &&
                      'border-[#c2415b] ring-2 ring-[#f3bdc9]',
                  )}
                />
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm font-semibold text-[#1E3A5F] tabular-nums">
                  <span className="inline-flex items-center gap-1.5">
                    <Layers aria-hidden className="size-4 text-[#1C4D8D]" />
                    {sections.length} phần
                  </span>
                  <span
                    className={cn(
                      'inline-flex items-center gap-1.5 border-l border-[#B5D0EA] pl-3',
                      !summary.isQuestionsValid && 'text-rose-700',
                    )}
                  >
                    <ListChecks aria-hidden className="size-4" />
                    {summary.totalQuestions}
                    {summary.totalQuestions >= 18 ? '/20' : ''} câu
                  </span>
                  <span
                    className={cn(
                      'inline-flex items-center gap-1.5 border-l border-[#B5D0EA] pl-3',
                      !summary.isDurationValid && 'text-rose-700',
                    )}
                  >
                    <Clock3 aria-hidden className="size-4" />
                    {summary.totalDuration}
                    {summary.totalDuration >= 165 ? '/180' : ''} phút
                  </span>
                </div>
              </div>
              {renderFieldError('bp-name')}
            </div>

            {validationIssue && !validationIssue.fieldId && !validationIssue.sectionId && (
              <div role="alert">
                <FieldError message={validationIssue.message} />
              </div>
            )}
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
          </div>
          <div className="grid flex-1 bg-white lg:min-h-0 lg:grid-cols-[minmax(264px,25%)_minmax(0,1fr)] lg:grid-rows-[minmax(0,1fr)] [@media(max-height:560px)]:min-h-[360px]">
            <aside className="min-w-0 space-y-3 border-b border-[#CBD8E6] bg-[#F4F8FC] p-3.5 lg:overflow-y-auto lg:overscroll-contain lg:border-r lg:border-b-0">
              <div className="flex flex-wrap items-center justify-between gap-1">
                <div className={cn(fieldLabelClass(), 'flex items-center gap-1.5')}>
                  <Layers className="size-4" aria-hidden />
                  Cấu trúc đề
                </div>{' '}
                <button
                  type="button"
                  disabled={summary.totalQuestions >= 20}
                  title={
                    summary.totalQuestions >= 20
                      ? 'Khung đề thi thật tối đa 20 câu hỏi.'
                      : undefined
                  }
                  className="inline-flex h-8 items-center justify-center gap-1 rounded-lg bg-[#1C4D8D] px-2.5 text-xs font-bold text-white shadow-sm transition-colors enabled:hover:bg-[#123B72] disabled:cursor-not-allowed disabled:opacity-50"
                  onClick={() => navigateEditor(addSection)}
                >
                  <Plus className="size-3.5" aria-hidden="true" />
                  Thêm phần
                </button>
              </div>
              <div className="space-y-2">
                {sections.map((sec, idx) => {
                  const isSelected = sec.localId === resolvedActiveSectionId
                  const expanded = (expandedSection ?? resolvedActiveSectionId) === sec.localId
                  const editingInfo = isSelected && !selectedSlotId
                  const secTitleInvalid = !sec.title.trim() || hasTitleError(sec)
                  const secDurNum = Number(sec.durationMinutes)
                  const secDurInvalid =
                    !Number.isInteger(secDurNum) || secDurNum < 1 || secDurNum > 180
                  const slotIssues = sec.slots.map((_, index) => 'message' in readSlot(sec, index))
                  const secSlotInvalid = slotIssues.some(Boolean)

                  const secHasIssue =
                    secTitleInvalid ||
                    secDurInvalid ||
                    secSlotInvalid ||
                    validationIssue?.sectionId === sec.localId
                  const secPoints = sec.slots.reduce((acc, s) => {
                    const n = Number(s.maxPoints)
                    return acc + (Number.isFinite(n) ? n : 0)
                  }, 0)

                  return (
                    <div
                      key={sec.localId}
                      className={cn(idx > 0 && 'border-t border-[#D3E1EE] pt-3')}
                    >
                      <div
                        className={cn(
                          'flex w-full items-stretch rounded-xl border transition-colors',
                          editingInfo
                            ? 'border-[#4988C4] bg-[#DCEFFA] shadow-sm'
                            : 'border-[#B8D1EA] bg-[#EAF3FC] hover:bg-[#E1EFFA]',
                        )}
                      >
                        <button
                          type="button"
                          aria-label={(expanded ? 'Thu gọn' : 'Mở rộng') + ' phần ' + (idx + 1)}
                          aria-expanded={expanded}
                          onClick={() => setExpandedSection(expanded ? '' : sec.localId)}
                          className="grid w-8 shrink-0 place-items-center rounded-l-xl text-[#1C4D8D] transition-colors hover:bg-[#C7E1F7] hover:text-[#0F2854] focus-visible:ring-2 focus-visible:ring-[#4988C4] focus-visible:ring-inset"
                        >
                          <ChevronDown
                            className={cn('size-4 transition-transform', !expanded && '-rotate-90')}
                          />
                        </button>
                        <button
                          type="button"
                          onClick={() => navigateEditor(() => selectSection(sec.localId))}
                          aria-current={editingInfo ? 'true' : undefined}

                          className="min-w-0 flex-1 rounded-r-xl py-2 pr-3 pl-0.5 text-left hover:bg-transparent"
                        >
                          <span className="flex items-start gap-1.5 text-sm leading-snug font-bold text-[#1C4D8D]">
                            <span className="min-w-0 flex-1 break-words">
                              <span className="sr-only">Thông tin phần </span>
                              {formatSectionHeading(idx + 1, sec.title)}
                            </span>
                            {secHasIssue && (
                              <AlertCircle
                                aria-label="Thiếu thông tin"
                                className="size-4 shrink-0 text-amber-700"
                              />
                            )}
                          </span>

                          <span className="mt-1 flex flex-wrap items-center gap-1 text-xs text-[#365579]">
                            <PenLine size={12} aria-hidden />
                            {sec.slots.length} câu · {sec.durationMinutes || 0} phút
                            <span className={cn(scoreBadge, 'ml-auto bg-white text-[#1C4D8D]')}>
                              {formatBlueprintPoints(secPoints, showPercent)}
                            </span>
                          </span>
                        </button>
                      </div>
                      {expanded && (
                        <div className="mt-2 space-y-2">
                          <div className="space-y-2">
                            {sec.slots.map((slot, index) => {
                              const gOrder = slotGlobalOrderMap.get(slot.localId) ?? 1
                              const qtObj = allQuestionTypesMap.get(slot.questionTypeId)
                              const qtName = qtObj?.name ?? 'Chưa chọn'
                              const isFocused = slot.localId === selectedSlotId
                              const incomplete = slotIssues[index]

                              const ptsVal = Number(slot.maxPoints)
                              return (
                                <button
                                  key={slot.localId}
                                  type="button"
                                  onClick={() =>
                                    navigateEditor(() => revealSlot(sec.localId, slot.localId))
                                  }
                                  aria-current={isFocused ? 'true' : undefined}
                                  className={cn(
                                    'grid w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-x-1 gap-y-1.5 rounded-xl border p-3 text-left text-sm text-[#0F2854] transition-colors',
                                    isFocused
                                      ? 'border-l-4 border-[#1C4D8D] bg-white pl-[9px] shadow-[0_2px_10px_rgba(28,77,141,0.14)] ring-1 ring-[#1C4D8D]/20'
                                      : 'border-[#CBD8E6] bg-white/85 hover:border-[#7CA7CF] hover:bg-white',
                                  )}
                                >
                                  <span className="flex flex-wrap items-center gap-1.5 font-bold">
                                    Câu {gOrder}
                                    <span className={scoreBadge}>
                                      {slot.maxPoints.trim()
                                        ? formatBlueprintPoints(ptsVal, showPercent)
                                        : '—'}
                                    </span>
                                  </span>
                                  <span
                                    className={cn(
                                      'inline-flex items-center gap-1 rounded-full border px-1.5 py-0.5 text-[11px] font-semibold',
                                      incomplete
                                        ? 'border-[#eed39a] bg-[#fff4df] text-[#855209]'
                                        : 'border-[#a9dfc7] bg-[#eaf8f1] text-[#14765e]',
                                    )}
                                  >
                                    {incomplete ? (
                                      <AlertCircle className="size-3" aria-hidden />
                                    ) : (
                                      <CheckCircle2 className="size-3" aria-hidden />
                                    )}
                                    {incomplete ? 'Thiếu thông tin' : 'Đã đủ'}
                                  </span>

                                  <span
                                    className="col-span-2 line-clamp-2 text-xs font-semibold break-words text-[#1C4D8D]"
                                    title={qtName}
                                  >
                                    {qtName}
                                  </span>
                                </button>
                              )
                            })}
                          </div>
                          <button
                            type="button"
                            disabled={summary.totalQuestions >= 20}
                            aria-label={`Thêm vị trí câu hỏi vào Phần ${idx + 1}`}
                            onClick={() => navigateEditor(() => addSlot(sec.localId))}
                            className="inline-flex min-h-9 w-full items-center justify-center gap-1.5 rounded-xl border border-dashed border-[#82A9D2] bg-white text-sm font-semibold text-[#1C4D8D] transition-colors enabled:hover:border-[#1C4D8D] enabled:hover:bg-[#E7F3FB] disabled:cursor-not-allowed disabled:opacity-50"
                          >
                            <Plus className="size-3.5" aria-hidden="true" />
                            Thêm câu
                          </button>
                        </div>
                      )}
                    </div>
                  )
                })}
              </div>
            </aside>

            {/* Right Column: Focused Section Inspector */}
            <div className="min-w-0 p-4 sm:px-5 lg:overflow-y-auto lg:overscroll-contain">
              {sections.map((section, sectionIndex) => {
                const isVisible = section.localId === resolvedActiveSectionId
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

                return (
                  <div
                    key={section.localId}
                    ref={(node) => {
                      sectionNodeRefs.current[section.localId] = node
                    }}
                    hidden={!isVisible}
                    className="min-w-0 scroll-mt-4"
                  >
                    {validationIssue?.sectionId === section.localId && !validationIssue.fieldId && (
                      <div role="alert" className="mb-2">
                        <FieldError message={validationIssue.message} />
                      </div>
                    )}

                    <div hidden={Boolean(selectedSlotId)} className="space-y-3.5">
                      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#C6D9ED] pb-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="text-lg font-bold text-[#0F2854]">
                            Phần {sectionIndex + 1}
                          </h3>

                          <span className={ds.successChip}>
                            {formatBlueprintPoints(sectionPointsSum, showPercent)}
                          </span>
                          <span className="text-sm font-semibold text-[#365579]">
                            {section.slots.length} câu
                          </span>
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5">
                          {sections.length > 1 && (
                            <>
                              <button
                                type="button"
                                className={cn(ds.outlineButton, 'size-9 p-0')}
                                aria-label={'Đưa Phần ' + (sectionIndex + 1) + ' lên'}
                                disabled={sectionIndex === 0}
                                onClick={() => moveSection(section.localId, -1)}
                              >
                                <ChevronUp size={14} />
                              </button>
                              <button
                                type="button"
                                className={cn(ds.outlineButton, 'size-9 p-0')}
                                aria-label={'Đưa Phần ' + (sectionIndex + 1) + ' xuống'}
                                disabled={sectionIndex === sections.length - 1}
                                onClick={() => moveSection(section.localId, 1)}
                              >
                                <ChevronDown size={14} />
                              </button>
                            </>
                          )}

                          <button
                            type="button"
                            disabled={sections.length <= 1}
                            aria-label={`Xóa Phần ${sectionIndex + 1}`}
                            onClick={() =>
                              setConfirmation({
                                title: 'Xóa phần thi?',
                                message:
                                  formatSectionHeading(sectionIndex + 1, section.title) +
                                  ' và ' +
                                  section.slots.length +
                                  ' câu thuộc phần này sẽ bị xóa khỏi khung đề.',
                                label: 'Xóa phần',
                                run: () => removeSection(section.localId),
                              })
                            }
                            className={cn(ds.dangerOutlineButton, ds.listRowAction)}
                          >
                            <Trash2 className="size-3.5" aria-hidden="true" />
                            Xóa phần
                          </button>
                        </div>
                      </div>

                      <div className="grid min-w-0 items-start gap-x-3 gap-y-1 sm:grid-cols-[minmax(0,1fr)_14rem] sm:gap-y-0">
                        <div className="min-w-0 sm:row-span-3 sm:grid sm:grid-rows-subgrid sm:items-start sm:gap-y-0">
                          <label
                            htmlFor={`sec-title-${section.localId}`}
                            className={fieldLabelClass(sectionTitleInvalid)}
                          >
                            Tên phần <span className="text-[#c2415b]">*</span>
                          </label>
                          <input
                            id={`sec-title-${section.localId}`}
                            aria-describedby={
                              validationIssue?.fieldId === `sec-title-${section.localId}`
                                ? validationIssue.fieldId + '-error'
                                : undefined
                            }
                            aria-label={'Tên Phần ' + (sectionIndex + 1)}
                            type="text"
                            maxLength={150}
                            placeholder={
                              isEnglishCourse ? 'Ví dụ: Speaking' : 'Ví dụ: Kiến thức nền tảng'
                            }
                            aria-required="true"
                            value={section.title}
                            onChange={(event) =>
                              renameSection(section.localId, event.currentTarget.value)
                            }
                            aria-invalid={sectionTitleInvalid}
                            className={cn(
                              ds.field,
                              'mt-1.5 h-10 text-sm',
                              sectionTitleInvalid &&
                                'border-[#c2415b] bg-[#fff1f3] text-[#9f1239] ring-2 ring-[#f3bdc9]',
                            )}
                          />
                          {renderFieldError(`sec-title-${section.localId}`)}
                        </div>
                        <div
                          className="min-w-0 sm:col-start-2 sm:row-span-2 sm:row-start-2 sm:mt-1.5 sm:grid sm:grid-rows-subgrid sm:items-start"
                          title="Thời gian dư không được chuyển sang phần sau."
                        >
                          <div className="flex items-center justify-between gap-2">
                            {' '}
                            <label
                              htmlFor={`sec-duration-${section.localId}`}
                              className={fieldLabelClass(sectionDurationInvalid)}
                            >
                              Thời lượng (phút) <span className="text-[#c2415b]">*</span>
                            </label>
                            <input
                              id={`sec-duration-${section.localId}`}
                              aria-describedby={
                                validationIssue?.fieldId === `sec-duration-${section.localId}`
                                  ? validationIssue.fieldId + '-error'
                                  : undefined
                              }
                              placeholder="1–180"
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
                                compactNumberClass,
                                (sectionDurationInvalid ||
                                  validationIssue?.fieldId === `sec-duration-${section.localId}`) &&
                                  'border-[#c2415b] bg-[#fff1f3] text-[#9f1239] ring-2 ring-[#f3bdc9]',
                              )}
                            />
                          </div>{' '}
                          {renderFieldError(`sec-duration-${section.localId}`)}
                        </div>
                        <p className={cn(
                          'flex items-start gap-1.5 text-xs leading-5 sm:col-span-2 sm:mt-1',
                          section.hasStrictSlotTimers ? 'text-amber-800' : 'text-[#49698C]',
                        )}>
                          <Info className="mt-0.5 size-4 shrink-0" aria-hidden />
                          {section.hasStrictSlotTimers
                            ? 'Các lượt thi mới dùng chung thời gian của phần. Khi lưu, hệ thống sẽ bỏ cấu hình tính giờ riêng từng câu.'
                            : 'Các câu dùng chung thời gian của phần. Sinh viên có thể chuyển câu và trả lời ngay.'}
                        </p>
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
                          {renderFieldError('sec-rubric-name-' + section.localId)}
                        </div>
                      )}
                      <div>
                        <label
                          htmlFor={`sec-desc-${section.localId}`}
                          className={fieldLabelClass()}
                        >
                          Mô tả {optionalHint}
                        </label>
                        <textarea
                          rows={3}
                          id={`sec-desc-${section.localId}`}
                          aria-invalid={validationIssue?.fieldId === `sec-desc-${section.localId}`}
                          aria-describedby={
                            validationIssue?.fieldId === `sec-desc-${section.localId}`
                              ? validationIssue.fieldId + '-error'
                              : undefined
                          }
                          maxLength={1000}
                          value={section.description}
                          placeholder="Sinh viên cần làm gì trong phần này?"
                          onChange={(e) =>
                            updateSection(section.localId, (prev) => ({
                              ...prev,
                              description: e.target.value,
                            }))
                          }
                          className={cn(
                            ds.field,
                            'mt-1.5 block h-auto resize-none overflow-y-auto py-2 text-sm leading-5',
                            validationIssue?.fieldId === `sec-desc-${section.localId}` &&
                              'border-[#c2415b] ring-2 ring-[#f3bdc9]',
                          )}
                        />
                        {renderFieldError(`sec-desc-${section.localId}`)}
                      </div>

                      <GuidancePanel
                        title="Hướng dẫn chung của phần"
                        guidanceError={
                          validationIssue?.fieldId === 'sec-authoring-guide-' + section.localId ||
                          validationIssue?.fieldId === 'sec-scoring-rule-' + section.localId
                        }
                        hasGuidance={Boolean(
                          section.authoringGuidelineNotes.trim() || section.scoringRuleNotes.trim(),
                        )}
                      >
                        <div className="grid gap-3 sm:grid-cols-2">
                          <div className="min-w-0 sm:row-span-3 sm:grid sm:grid-rows-subgrid sm:items-start sm:gap-y-0">
                            <div className="flex items-center justify-between gap-2">
                              <label
                                htmlFor={`sec-authoring-guide-${section.localId}`}
                                className={fieldLabelClass()}
                              >
                                Hướng dẫn soạn đề {optionalHint}
                              </label>
                              <span className="shrink-0 text-xs text-[#49698C] tabular-nums">
                                {section.authoringGuidelineNotes.length}/2000
                              </span>
                            </div>
                            <textarea
                              id={`sec-authoring-guide-${section.localId}`}
                              aria-invalid={
                                validationIssue?.fieldId === `sec-authoring-guide-${section.localId}`
                              }
                              aria-describedby={
                                validationIssue?.fieldId === `sec-authoring-guide-${section.localId}`
                                  ? validationIssue.fieldId + '-error'
                                  : undefined
                              }
                              rows={3}
                              maxLength={2000}
                              value={section.authoringGuidelineNotes}
                              placeholder="Chủ đề, độ khó và yêu cầu chung"
                              onChange={(e) =>
                                updateSection(section.localId, (prev) => ({
                                  ...prev,
                                  authoringGuidelineNotes: e.target.value,
                                }))
                              }
                              className={cn(
                                ds.field,
                                'mt-1.5 block h-auto resize-none overflow-y-auto py-2 text-sm leading-5',
                                validationIssue?.fieldId === `sec-authoring-guide-${section.localId}` &&
                                  'border-[#c2415b] bg-[#fff1f3]',
                              )}
                            />
                            {renderFieldError(`sec-authoring-guide-${section.localId}`)}
                          </div>
                          <div className="min-w-0 sm:row-span-3 sm:grid sm:grid-rows-subgrid sm:items-start sm:gap-y-0">
                            <div className="flex items-center justify-between gap-2">
                              <label
                                htmlFor={`sec-scoring-rule-${section.localId}`}
                                className={fieldLabelClass()}
                              >
                                Hướng dẫn chấm điểm {optionalHint}
                              </label>
                              <span className="shrink-0 text-xs text-[#49698C] tabular-nums">
                                {section.scoringRuleNotes.length}/2000
                              </span>
                            </div>
                            <textarea
                              id={`sec-scoring-rule-${section.localId}`}
                              aria-invalid={
                                validationIssue?.fieldId === `sec-scoring-rule-${section.localId}`
                              }
                              aria-describedby={
                                validationIssue?.fieldId === `sec-scoring-rule-${section.localId}`
                                  ? validationIssue.fieldId + '-error'
                                  : undefined
                              }
                              rows={3}
                              maxLength={2000}
                              value={section.scoringRuleNotes}
                              placeholder="Tiêu chí và cách chia điểm"
                              onChange={(e) =>
                                updateSection(section.localId, (prev) => ({
                                  ...prev,
                                  scoringRuleNotes: e.target.value,
                                }))
                              }
                              className={cn(
                                ds.field,
                                'mt-1.5 block h-auto resize-none overflow-y-auto py-2 text-sm leading-5',
                                validationIssue?.fieldId === `sec-scoring-rule-${section.localId}` &&
                                  'border-[#c2415b] bg-[#fff1f3]',
                              )}
                            />
                            {renderFieldError(`sec-scoring-rule-${section.localId}`)}
                          </div>
                        </div>
                      </GuidancePanel>

                    </div>

                    {/* Slots inside active Section */}
                    <div hidden={!selectedSlotId}>
                      {section.slots.map((slot, slotIndex) => {
                        const qt = allQuestionTypesMap.get(slot.questionTypeId)
                        const archetype = normalizeQuestionArchetype(qt?.archetypeCode)
                        const archMeta = getArchetypeMeta(archetype)
                        const examples = {
                          ORAL_STANDARD: ['Chủ đề và phạm vi trả lời', 'Các ý chính cần đạt'],
                          STIMULUS_MULTI_ORAL: [
                            'Ngữ liệu và yêu cầu từng ý',
                            'Cách chia điểm cho từng ý',
                          ],
                          TEXT_WRITING: ['Chủ đề và số từ cần viết', 'Bố cục, từ vựng và ngữ pháp'],
                          ORAL_CLOZE_READ_ALOUD: [
                            'Đoạn văn và các từ cần đọc',
                            'Phát âm và trọng âm từng từ',
                          ],
                          ORAL_REPRODUCTION: [
                            'Nội dung cần trình bày lại',
                            'Các ý cần khớp với bài viết',
                          ],
                          AUDIO_PROMPT_ORAL: [
                            'Chủ đề và độ dài đoạn nghe',
                            'Thông tin cần nghe và trả lời',
                          ],
                          AI_ROLEPLAY: [
                            'Tình huống và vai của mỗi bên',
                            'Khả năng tương tác và phản hồi',
                          ],
                        }[archetype]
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
                        const freeConversation = archetype === 'AI_ROLEPLAY' && !!slot.roleplayRules?.responseMode
                        const showFollowUpControl =
                          !freeConversation &&
                          !archMeta.forbidsFollowUp &&
                          (archMeta.supportsFollowUp || slot.hasFollowUp)
                        const showGradingModeSelect =
                          !isTextWriting && archMeta.allowedGradingModes.length > 1
                        const canEditTranscript =
                          !isMandatoryVoiceOnly && slot.inputMode === 'VoiceWithTranscriptEdit'
                        const hasTools =
                          archMeta.supportsNotepad ||
                          archMeta.supportsKeepStimulusVisible ||
                          (!isTextWriting && showFollowUpControl)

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
                        const guidanceError =
                          validationIssue?.slotId === slot.localId &&
                          (validationIssue.fieldId === 'sec-rubric-name-' + slot.localId || validationIssue.fieldId === 'slot-scoring-rule-' + slot.localId ||
                            validationIssue.fieldId === 'slot-authoring-guide-' + slot.localId)
                        const hasGuidance = Boolean(
                          slot.scoringRuleNotes.trim() || slot.authoringGuidelineNotes.trim(),
                        )

                        return (
                          <div
                            key={slot.localId}
                            id={'bp-question-' + slot.localId}
                            hidden={selectedSlotId !== slot.localId}
                            className="min-w-0"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="min-w-0 flex-1">
                                <h3 className="text-lg font-bold text-[#0F2854]">
                                  Câu {currentGlobalOrder}
                                </h3>
                                <p
                                  className="truncate text-xs font-medium text-[#486281]"
                                  title={section.title}
                                >
                                  {formatSectionHeading(sectionIndex + 1, section.title)}
                                </p>
                              </div>

                              <div className="flex items-center gap-2">
                                <button
                                  type="button"
                                  disabled={summary.totalQuestions >= 20}
                                  aria-label={`Nhân bản vị trí ${slotIndex + 1} của Phần ${sectionIndex + 1}`}
                                  onClick={() =>
                                    navigateEditor(() =>
                                      duplicateSlot(section.localId, slot.localId),
                                    )
                                  }
                                  className={cn(ds.outlineButton, ds.listRowAction)}
                                >
                                  <Copy className="size-3.5" aria-hidden="true" />
                                  Nhân bản
                                </button>
                                {section.slots.length > 1 && (
                                  <button
                                    type="button"
                                    disabled={section.slots.length <= 1}
                                    aria-label={`Xóa vị trí ${slotIndex + 1} của Phần ${sectionIndex + 1}`}
                                    onClick={() =>
                                      setConfirmation({
                                        title: 'Xóa câu khỏi khung đề?',
                                        message:
                                          'Câu ' +
                                          currentGlobalOrder +
                                          ' sẽ bị xóa. Các câu còn lại sẽ được đánh số lại.',
                                        label: 'Xóa câu',
                                        run: () => removeSlot(section.localId, slot.localId),
                                      })
                                    }
                                    className={cn(ds.dangerOutlineButton, ds.listRowAction)}
                                  >
                                    <Trash2 className="size-3.5" aria-hidden="true" />
                                    Xóa
                                  </button>
                                )}
                              </div>
                            </div>
                            <div className="mt-3 space-y-3">
                              <section
                                aria-label="Thiết lập câu hỏi"
                                className="min-w-0 rounded-2xl border border-[#9EB7D2] bg-white p-3"
                              >
                                <div className="grid gap-x-3 gap-y-3 sm:grid-cols-12">
                                  <div className="min-w-0 sm:col-span-9 sm:row-span-3 sm:grid sm:grid-rows-subgrid sm:items-start sm:gap-y-0">
                                    <label
                                      htmlFor={`slot-qt-${slot.localId}`}
                                      className={fieldLabelClass(
                                        slotQtInvalid ||
                                          validationIssue?.fieldId === 'slot-qt-' + slot.localId,
                                      )}
                                    >
                                      Loại câu hỏi <span className="text-[#c2415b]">*</span>
                                    </label>
                                    <FilterDropMenu
                                      id={'slot-qt-' + slot.localId}

                                      wrapOptions
                                      className="mt-1.5 w-full"
                                      buttonClassName={cn(
                                        'h-10 w-full font-semibold',
                                        optionBorder,
                                        !slot.questionTypeId && 'font-normal text-slate-500',
                                      )}
                                      label="Loại câu hỏi"
                                      value={slot.questionTypeId}
                                      invalid={
                                        slotQtInvalid ||
                                        validationIssue?.fieldId === 'slot-qt-' + slot.localId
                                      }
                                      options={[
                                        { value: '', label: 'Chọn loại câu hỏi' },
                                        ...(slot.questionTypeId && slotQtInvalid
                                          ? [
                                              {
                                                value: slot.questionTypeId,
                                                label:
                                                  (qt?.name ?? 'Loại câu hỏi cũ') + ' (Đã ngừng)',
                                                disabled: true,
                                              },
                                            ]
                                          : []),
                                        ...questionTypes.map((t) => ({
                                          value: t.id,
                                          label: t.name,
                                          description: t.code || undefined,
                                        })),
                                      ]}
                                      onChange={(v) =>
                                        updateSlot(
                                          section.localId,
                                          slot.localId,
                                          'questionTypeId',
                                          v as EditableSlot['questionTypeId'],
                                        )
                                      }
                                    />
                                    {renderFieldError('slot-qt-' + slot.localId)}
                                  </div>
                                  <div className="min-w-0 sm:col-span-3 sm:row-span-3 sm:grid sm:grid-rows-subgrid sm:items-start sm:gap-y-0">
                                    <label
                                      htmlFor={`slot-pts-${slot.localId}`}
                                      className={fieldLabelClass(slotPointsHighlighted)}
                                    >
                                      {showPercent ? 'Tỷ trọng (%)' : 'Điểm'}{' '}
                                      <span className="text-[#c2415b]">*</span>
                                    </label>
                                    <input
                                      id={`slot-pts-${slot.localId}`}
                                      aria-describedby={
                                        validationIssue?.fieldId === `slot-pts-${slot.localId}`
                                          ? validationIssue.fieldId + '-error'
                                          : undefined
                                      }
                                      placeholder={showPercent ? 'Ví dụ: 25' : 'Ví dụ: 2.5'}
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
                                          updateSlot(
                                            section.localId,
                                            slot.localId,
                                            'maxPoints',
                                            raw,
                                          )
                                          return
                                        }
                                        setHasEditedPoints(true)
                                        setPercentDrafts((prev) => ({
                                          ...prev,
                                          [slot.localId]: raw,
                                        }))
                                        const normalized = raw.trim().replace(',', '.')
                                        if (normalized === '') {
                                          updateSlot(section.localId, slot.localId, 'maxPoints', '')
                                          return
                                        }
                                        const parsedPct = Number(normalized)
                                        const nextPts = Number.isFinite(parsedPct)
                                          ? (Math.round(parsedPct * 10) / 100).toFixed(2)
                                          : raw
                                        updateSlot(
                                          section.localId,
                                          slot.localId,
                                          'maxPoints',
                                          nextPts,
                                        )
                                      }}
                                      onBlur={() => {
                                        if (!showPercent) return
                                        const draft = percentDrafts[slot.localId]
                                        if (draft === undefined) return
                                        const normalized = draft.trim().replace(',', '.')
                                        if (
                                          normalized === '' ||
                                          Number.isFinite(Number(normalized))
                                        ) {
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
                                        'mt-1.5 h-10 text-sm tabular-nums',
                                        slotPointsHighlighted &&
                                          'border-[#c2415b] bg-[#fff1f3] font-bold text-[#9f1239] ring-2 ring-[#f3bdc9]',
                                      )}
                                    />
                                    {renderFieldError(`slot-pts-${slot.localId}`)}
                                    {slotPointsInvalid &&
                                      validationIssue?.fieldId !== 'slot-pts-' + slot.localId && (
                                        <FieldError
                                          className="mt-1"
                                          message={
                                            showPercent
                                              ? 'Nhập tỷ trọng lớn hơn 0 và tối đa 100%.'
                                              : 'Nhập từ 0.01 đến 10 điểm.'
                                          }
                                        />
                                      )}
                                  </div>
                                  {!isEnglishCourse && (
                                    <>
                                      <div className="min-w-0 sm:col-span-3 sm:row-span-3 sm:grid sm:grid-rows-subgrid sm:items-start sm:gap-y-0">
                                        <label
                                          htmlFor={`slot-diff-${slot.localId}`}
                                          className={fieldLabelClass()}
                                        >
                                          Độ khó
                                        </label>
                                        <FilterDropMenu
                                          id={'slot-diff-' + slot.localId}

                                          wrapOptions
                                          className="mt-1.5 w-full"
                                          buttonClassName={cn(
                                            'h-10 w-full font-semibold',
                                            optionBorder,
                                          )}
                                          label="Độ khó"
                                          value={slot.difficulty}
                                          invalid={
                                            validationIssue?.fieldId === 'slot-diff-' + slot.localId
                                          }
                                          options={DIFFICULTIES}
                                          onChange={(v) =>
                                            updateSlot(
                                              section.localId,
                                              slot.localId,
                                              'difficulty',
                                              v as EditableSlot['difficulty'],
                                            )
                                          }
                                        />
                                      </div>

                                      <div className="min-w-0 sm:col-span-4 sm:row-span-3 sm:grid sm:grid-rows-subgrid sm:items-start sm:gap-y-0">
                                        <label
                                          htmlFor={`slot-bloom-${slot.localId}`}
                                          className={fieldLabelClass()}
                                        >
                                          Mức Bloom {optionalHint}
                                        </label>
                                        <FilterDropMenu
                                          id={'slot-bloom-' + slot.localId}

                                          wrapOptions
                                          className="mt-1.5 w-full"
                                          buttonClassName={cn(
                                            'h-10 w-full font-semibold',
                                            optionBorder,
                                          )}
                                          label="Mức Bloom"
                                          value={slot.bloomLevel}
                                          invalid={
                                            validationIssue?.fieldId ===
                                            'slot-bloom-' + slot.localId
                                          }
                                          options={[
                                            { value: '', label: 'Không cố định' },
                                            ...BLOOM_LEVELS.map((level) => ({
                                              value: level,
                                              label: level,
                                            })),
                                          ]}
                                          onChange={(v) =>
                                            updateSlot(
                                              section.localId,
                                              slot.localId,
                                              'bloomLevel',
                                              v as EditableSlot['bloomLevel'],
                                            )
                                          }
                                        />
                                      </div>
                                      <div className="min-w-0 sm:col-span-5 sm:row-span-3 sm:grid sm:grid-rows-subgrid sm:items-start sm:gap-y-0">
                                        <label
                                          htmlFor={`slot-clo-${slot.localId}`}
                                          className={fieldLabelClass()}
                                        >
                                          CLO mục tiêu {optionalHint}
                                        </label>
                                        <FilterDropMenu
                                          id={'slot-clo-' + slot.localId}

                                          wrapOptions
                                          className="mt-1.5 w-full"
                                          buttonClassName={cn(
                                            'h-10 w-full font-semibold',
                                            optionBorder,
                                          )}
                                          label="CLO mục tiêu"
                                          value={slot.cloId}
                                          invalid={
                                            validationIssue?.fieldId === 'slot-clo-' + slot.localId
                                          }
                                          options={[
                                            { value: '', label: 'Không giới hạn CLO' },
                                            ...(slot.cloId && !clos.some((c) => c.id === slot.cloId)
                                              ? [
                                                  {
                                                    value: slot.cloId,
                                                    label:
                                                      (allClos.find((c) => c.id === slot.cloId)
                                                        ?.cloCode ?? 'CLO cũ') + ' (Đã ngừng)',
                                                    disabled: true,
                                                  },
                                                ]
                                              : []),
                                            ...clos.map((c) => ({
                                              value: c.id,
                                              label: c.cloCode,
                                              description: c.description ?? undefined,
                                            })),
                                          ]}
                                          onChange={(v) =>
                                            updateSlot(
                                              section.localId,
                                              slot.localId,
                                              'cloId',
                                              v as EditableSlot['cloId'],
                                            )
                                          }
                                        />
                                        {renderFieldError('slot-clo-' + slot.localId)}
                                      </div>
                                    </>
                                  )}
                                </div>
                                {(isTextWriting || archetype === 'AUDIO_PROMPT_ORAL') && (
                                  <span className="mt-1 flex items-center gap-2 text-xs leading-4 font-medium text-[#365579]">
                                    <Info
                                      className="size-4 shrink-0 text-[#1C4D8D]"
                                      aria-hidden="true"
                                    />
                                    {isTextWriting
                                      ? 'Sinh viên nhập câu trả lời bằng văn bản, không cần ghi âm.'
                                      : 'Sinh viên chỉ nghe câu hỏi, không xem nội dung văn bản.'}
                                  </span>
                                )}{' '}
                                {archetype === 'ORAL_CLOZE_READ_ALOUD' && (
                                  <div className="mt-3 space-y-3 border-t border-[#DCE8F2] pt-3">
                                    <div className="grid min-w-0 gap-3 sm:grid-cols-2">
                                      {(['passageCount', 'count'] as const).map((key) => {
                                        const currentGroup = slot.itemGroups?.[0]
                                        const currentPassages = Math.max(
                                          1,
                                          currentGroup?.passageCount ?? 1,
                                        )
                                        const currentCount = Math.max(
                                          currentPassages,
                                          currentGroup?.count ??
                                            (Number(slot.minSubItems) || currentPassages),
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
                                            className="flex min-w-0 items-center justify-between gap-2"
                                          >
                                            <span className={fieldLabelClass()}>
                                              {key === 'count'
                                                ? 'Tổng số từ khuyết'
                                                : 'Số đoạn văn'}
                                            </span>
                                            <input
                                              id={`slot-cloze-${key}-${slot.localId}`}
                                              type="number"
                                              min={key === 'count' ? currentPassages : 1}
                                              max={20}
                                              className={cn(ds.field, compactNumberClass)}
                                              value={inputValue}
                                              placeholder="Đề cũ"
                                              onChange={(event) => {
                                                const raw = event.target.value
                                                setClozeDrafts((prev) => ({
                                                  ...prev,
                                                  [slot.localId]: {
                                                    ...prev[slot.localId],
                                                    [key]: raw,
                                                  },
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
                                                  updateSlot(
                                                    section.localId,
                                                    slot.localId,
                                                    'itemGroups',
                                                    [clozeGroup(parsed, nextCount, currentGroup)],
                                                  )
                                                } else {
                                                  if (parsed < currentPassages || parsed > 20)
                                                    return
                                                  updateSlot(
                                                    section.localId,
                                                    slot.localId,
                                                    'itemGroups',
                                                    [
                                                      clozeGroup(
                                                        currentPassages,
                                                        parsed,
                                                        currentGroup,
                                                      ),
                                                    ],
                                                  )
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
                                                      Number.isFinite(parsed) && parsed > 0
                                                        ? parsed
                                                        : 1,
                                                    ),
                                                  )
                                                  const nextCount = Math.max(
                                                    nextPassageCount,
                                                    Math.min(20, currentCount),
                                                  )
                                                  updateSlot(
                                                    section.localId,
                                                    slot.localId,
                                                    'itemGroups',
                                                    [
                                                      clozeGroup(
                                                        nextPassageCount,
                                                        nextCount,
                                                        currentGroup,
                                                      ),
                                                    ],
                                                  )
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
                                                  updateSlot(
                                                    section.localId,
                                                    slot.localId,
                                                    'itemGroups',
                                                    [
                                                      clozeGroup(
                                                        currentPassages,
                                                        nextCount,
                                                        currentGroup,
                                                      ),
                                                    ],
                                                  )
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
                                            updateSlot(
                                              section.localId,
                                              slot.localId,
                                              'itemGroups',
                                              [clozeGroup(1, 5)],
                                            )
                                          }}
                                          className={cn(
                                            ds.outlineButton,
                                            ds.listRowAction,
                                            'sm:col-span-2',
                                          )}
                                        >
                                          Dùng mẫu 1 đoạn · 5 từ khuyết
                                        </button>
                                      )}
                                    </div>
                                    {slot.itemGroups?.[0]?.passageCount != null &&
                                      (() => {
                                        const cg = slot.itemGroups[0]
                                        return (
                                          <div className="grid min-w-0 gap-3 sm:grid-cols-2">
                                            <div className="min-w-0">
                                              <label
                                                htmlFor={'slot-ending-' + slot.localId}
                                                className={fieldLabelClass()}
                                              >
                                                Điểm khi thiếu âm cuối (-s/-es/-ed)
                                              </label>
                                              <FilterDropMenu
                                                id={'slot-ending-' + slot.localId}
                                                label="Điểm khi thiếu âm cuối (-s/-es/-ed)"
                                                className="mt-1.5 w-full"
                                                buttonClassName={cn(
                                                  'h-10 w-full font-semibold',
                                                  optionBorder,
                                                )}
                                                menuMinWidth={0}
                                                value={String(cg.missingEndingScorePercent ?? 50)}
                                                options={[0, 25, 50, 75].map((n) => ({
                                                  value: String(n),
                                                  label: n + '%' + (n === 50 ? ' (mặc định)' : ''),
                                                }))}
                                                onChange={(value) =>
                                                  updateSlot(
                                                    section.localId,
                                                    slot.localId,
                                                    'itemGroups',
                                                    [
                                                      {
                                                        ...cg,
                                                        missingEndingScorePercent: Number(value),
                                                      },
                                                    ],
                                                  )
                                                }
                                              />
                                            </div>
                                            <div className="min-w-0">
                                              <label
                                                htmlFor={'slot-accuracy-' + slot.localId}
                                                className={fieldLabelClass()}
                                              >
                                                Ngưỡng phát âm rõ
                                              </label>
                                              <FilterDropMenu
                                                id={'slot-accuracy-' + slot.localId}
                                                label="Ngưỡng phát âm rõ"
                                                className="mt-1.5 w-full"
                                                buttonClassName={cn(
                                                  'h-10 w-full font-semibold',
                                                  optionBorder,
                                                )}
                                                menuMinWidth={0}
                                                value={String(cg.fullCreditAccuracyThreshold ?? 70)}
                                                options={[60, 70, 80].map((n) => ({
                                                  value: String(n),
                                                  label:
                                                    '≥ ' +
                                                    n +
                                                    '/100' +
                                                    (n === 70 ? ' (mặc định)' : ''),
                                                }))}
                                                onChange={(value) =>
                                                  updateSlot(
                                                    section.localId,
                                                    slot.localId,
                                                    'itemGroups',
                                                    [
                                                      {
                                                        ...cg,
                                                        fullCreditAccuracyThreshold: Number(value),
                                                      },
                                                    ],
                                                  )
                                                }
                                              />
                                            </div>
                                            <div className="grid min-w-0">
                                              <FilterSwitch
                                                formField
                                                label="Tự duyệt từ đọc đúng"
                                                title="Chỉ tự duyệt khi sinh viên đọc đúng từ, phát âm đạt ngưỡng và không có dấu hiệu thiếu âm cuối."
                                                checked={Boolean(cg.autoApproveClearMatches)}
                                                onChange={(checked) =>
                                                  updateSlot(
                                                    section.localId,
                                                    slot.localId,
                                                    'itemGroups',
                                                    [{ ...cg, autoApproveClearMatches: checked }],
                                                  )
                                                }
                                              />
                                            </div>
                                          </div>
                                        )
                                      })()}
                                  </div>
                                )}
                                {renderFieldError('slot-cloze-passageCount-' + slot.localId)}
                                <SlotRulesEditor
                                  showRequiredErrors={
                                    validationIssue?.fieldId === 'slot-rules-' + slot.localId
                                  }
                                  code={qt?.code}
                                  archetypeCode={qt?.archetypeCode}
                                  groups={slot.itemGroups ?? []}
                                  roles={slot.roleplayRules}
                                  onGroups={(v) =>
                                    updateSlot(section.localId, slot.localId, 'itemGroups', v)
                                  }
                                  onRoles={(v) =>
                                    updateSlot(section.localId, slot.localId, 'roleplayRules', v)
                                  }
                                  limits={
                                    showSubItemsBox &&
                                    archetype !== 'ORAL_CLOZE_READ_ALOUD' &&
                                    (!slot.itemGroups?.length ||
                                      slotSubItemsInvalid ||
                                      validationIssue?.fieldId ===
                                        'slot-min-sub-' + slot.localId) && (
                                      <fieldset className="min-w-0">
                                        {slot.itemGroups?.length ? (
                                          <div id={`slot-min-sub-${slot.localId}`} tabIndex={-1} />
                                        ) : (
                                          <>
                                            <legend className="sr-only">Giới hạn số lượng</legend>
                                            <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                                              <span
                                                className={cn(
                                                  fieldLabelClass(slotSubItemsInvalid),
                                                  'mr-auto',
                                                )}
                                              >
                                                Số câu con
                                              </span>
                                              <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                                                <div className="flex min-w-0 items-center justify-between gap-2">
                                                  <label
                                                    htmlFor={`slot-min-sub-${slot.localId}`}
                                                    className={cn(
                                                      'text-sm font-medium',
                                                      slotSubItemsInvalid
                                                        ? 'text-rose-700'
                                                        : 'text-[#365579]',
                                                    )}
                                                  >
                                                    Tối thiểu
                                                  </label>
                                                  <input
                                                    id={`slot-min-sub-${slot.localId}`}
                                                    aria-describedby={
                                                      validationIssue?.fieldId ===
                                                      `slot-min-sub-${slot.localId}`
                                                        ? validationIssue.fieldId + '-error'
                                                        : undefined
                                                    }
                                                    type="number"
                                                    min={archMeta.minSubItemsFloor}
                                                    max={archMeta.maxSubItemsCeiling}
                                                    step={1}
                                                    aria-invalid={slotSubItemsInvalid}

                                                    value={slot.minSubItems}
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
                                                      compactNumberClass,
                                                      slotSubItemsInvalid &&
                                                        'border-[#c2415b] bg-[#fff1f3] text-[#9f1239]',
                                                    )}
                                                  />
                                                </div>
                                                <div className="flex min-w-0 items-center justify-between gap-2">
                                                  <label
                                                    htmlFor={`slot-max-sub-${slot.localId}`}
                                                    className={cn(
                                                      'text-sm font-medium',
                                                      slotSubItemsInvalid
                                                        ? 'text-rose-700'
                                                        : 'text-[#365579]',
                                                    )}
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

                                                    value={slot.maxSubItems}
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
                                                      compactNumberClass,
                                                      slotSubItemsInvalid &&
                                                        'border-[#c2415b] bg-[#fff1f3] text-[#9f1239]',
                                                    )}
                                                  />
                                                </div>
                                              </div>
                                            </div>
                                          </>
                                        )}
                                        {slotSubItemsInvalid &&
                                          validationIssue?.fieldId !==
                                            'slot-min-sub-' + slot.localId && (
                                            <FieldError
                                              className="basis-full"
                                              message={
                                                'Nhập từ ' +
                                                archMeta.minSubItemsFloor +
                                                ' đến ' +
                                                archMeta.maxSubItemsCeiling +
                                                '. Mức tối thiểu không được vượt mức tối đa.'
                                              }
                                            />
                                          )}
                                        {renderFieldError('slot-min-sub-' + slot.localId)}
                                      </fieldset>
                                    )
                                  }
                                />
                                {archMeta.supportsAudioStimulus && (
                                  <div className="mt-3 grid items-start gap-3 border-t border-[#DCE8F2] pt-3 sm:grid-cols-2">
                                    <FilterSwitch
                                      formField
                                      checked={slot.useAudioStimulus}
                                      label="Yêu cầu âm thanh"
                                      title="Yêu cầu âm thanh"
                                      onChange={(checked) =>
                                        updateSlot(
                                          section.localId,
                                          slot.localId,
                                          'useAudioStimulus',
                                          checked,
                                        )
                                      }
                                    />

                                    <div>
                                      <div className="flex min-w-0 items-center justify-between gap-2">
                                        <label
                                          htmlFor={`slot-audio-plays-${slot.localId}`}
                                          className={fieldLabelClass(false, !slot.useAudioStimulus)}
                                        >
                                          Số lượt nghe tối đa (1–5)
                                        </label>
                                        <input
                                          id={`slot-audio-plays-${slot.localId}`}
                                          aria-invalid={
                                            validationIssue?.fieldId ===
                                            `slot-audio-plays-${slot.localId}`
                                          }
                                          aria-describedby={
                                            validationIssue?.fieldId ===
                                            `slot-audio-plays-${slot.localId}`
                                              ? validationIssue.fieldId + '-error'
                                              : undefined
                                          }
                                          type="number"
                                          disabled={!slot.useAudioStimulus}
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
                                          className={cn(ds.field, compactNumberClass)}
                                        />
                                      </div>

                                      {renderFieldError(`slot-audio-plays-${slot.localId}`)}
                                    </div>
                                  </div>
                                )}
                                {archMeta.requiresContextSource && (
                                  <div className="mt-3 border-t border-[#DCE8F2] pt-3">
                                    <label
                                      htmlFor={`slot-source-${slot.localId}`}
                                      className={fieldLabelClass()}
                                    >
                                      Câu nguồn đối chiếu <span className="text-[#c2415b]">*</span>
                                    </label>
                                    {priorSlotOptions.length === 0 ? (
                                      <p className="mt-1 rounded-lg border border-[#efd092] bg-[#fff8eb] px-3 py-1.5 text-xs font-medium text-[#855209]">
                                        Cần ít nhất 1 vị trí đứng trước để đối chiếu.
                                      </p>
                                    ) : (
                                      <FilterDropMenu
                                        id={'slot-source-' + slot.localId}

                                        wrapOptions
                                        className="mt-1.5 w-full"
                                        buttonClassName={cn(
                                          'h-10 w-full font-semibold',
                                          optionBorder,
                                          !slot.contextSourceLocalId &&
                                            'font-normal text-slate-500',
                                        )}
                                        label="Vị trí nguồn đối chiếu"
                                        value={slot.contextSourceLocalId}
                                        invalid={
                                          validationIssue?.fieldId === 'slot-source-' + slot.localId
                                        }
                                        options={[
                                          { value: '', label: 'Chọn câu nguồn' },
                                          ...priorSlotOptions.map((c) => ({
                                            value: c.localId,
                                            label:
                                              'Phần ' +
                                              (c.sectionIndex + 1) +
                                              ' · Câu ' +
                                              c.globalOrderIndex +
                                              ' · ' +
                                              c.questionTypeName,
                                          })),
                                        ]}
                                        onChange={(v) =>
                                          updateSlot(
                                            section.localId,
                                            slot.localId,
                                            'contextSourceLocalId',
                                            v as EditableSlot['contextSourceLocalId'],
                                          )
                                        }
                                      />
                                    )}
                                    {renderFieldError('slot-source-' + slot.localId)}
                                    {archetype === 'ORAL_REPRODUCTION' && (
                                      <span className="mt-2 flex items-center gap-2 text-xs leading-5 font-medium text-[#365579]">
                                        <Info
                                          className="size-4 shrink-0 text-[#1C4D8D]"
                                          aria-hidden="true"
                                        />
                                        Tự động ẩn bài viết nguồn khi thí sinh trình bày
                                      </span>
                                    )}
                                  </div>
                                )}
                              </section>
                              {(!isTextWriting || hasTools) && (
                                <section
                                  aria-label={
                                    isTextWriting ? 'Công cụ làm bài' : 'Trả lời và chấm điểm'
                                  }
                                  className="min-w-0 space-y-3 rounded-2xl border border-[#9EB7D2] bg-white p-3"
                                >
                                  {!isTextWriting && (
                                    <>
                                      <div className="grid items-start gap-3 sm:grid-cols-2 [&>*]:min-w-0">
                                        {showGradingModeSelect ? (
                                          <div>
                                            <label
                                              htmlFor={`slot-grading-${slot.localId}`}
                                              className={fieldLabelClass()}
                                            >
                                              Phương thức chấm
                                            </label>
                                            <FilterDropMenu
                                              id={'slot-grading-' + slot.localId}

                                              wrapOptions
                                              className="mt-1.5 w-full"
                                              buttonClassName={cn(
                                                'h-10 w-full font-semibold',
                                                optionBorder,
                                              )}
                                              label="Phương thức chấm"
                                              descriptionClassName="whitespace-normal break-words text-sm leading-5"
                                              value={effectiveSlotGradingMode}
                                              invalid={
                                                validationIssue?.fieldId ===
                                                'slot-grading-' + slot.localId
                                              }
                                              options={archMeta.allowedGradingModes.map((mode) => ({
                                                value: mode,
                                                label: getGradingModeMeta(mode).label,
                                                description: getGradingModeMeta(mode).description,
                                              }))}
                                              onChange={(v) =>
                                                updateSlot(
                                                  section.localId,
                                                  slot.localId,
                                                  'gradingMode',
                                                  v as EditableSlot['gradingMode'],
                                                )
                                              }
                                            />
                                            {renderFieldError('slot-grading-' + slot.localId)}
                                          </div>
                                        ) : (
                                          <div>
                                            <span className={fieldLabelClass(false, true)}>
                                              Phương thức chấm
                                            </span>
                                            <div className="mt-1.5 flex min-h-10 cursor-not-allowed items-center gap-2 rounded-xl border border-slate-300 bg-slate-100 px-3 text-sm font-semibold text-slate-500">
                                              {
                                                getGradingModeMeta(effectiveSlotGradingMode)
                                                  .shortLabel
                                              }
                                            </div>
                                          </div>
                                        )}
                                        {!freeConversation && <>
                                        {!isMandatoryVoiceOnly ? (
                                          <div>
                                            <label
                                              htmlFor={`slot-mode-${slot.localId}`}
                                              className={fieldLabelClass()}
                                            >
                                              Chế độ trả lời
                                            </label>
                                            <FilterDropMenu
                                              id={'slot-mode-' + slot.localId}

                                              wrapOptions
                                              className="mt-1.5 w-full"
                                              buttonClassName={cn(
                                                'h-10 w-full font-semibold',
                                                optionBorder,
                                              )}
                                              label="Chế độ trả lời"
                                              value={slot.inputMode}
                                              invalid={
                                                validationIssue?.fieldId ===
                                                'slot-mode-' + slot.localId
                                              }
                                              options={[
                                                { value: 'VoiceOnly', label: 'Chỉ ghi âm' },
                                                {
                                                  value: 'VoiceWithTranscriptEdit',
                                                  label: 'Ghi âm và sửa bản chép',
                                                },
                                              ]}
                                              onChange={(v) =>
                                                updateSlot(
                                                  section.localId,
                                                  slot.localId,
                                                  'inputMode',
                                                  v as EditableSlot['inputMode'],
                                                )
                                              }
                                            />
                                          </div>
                                        ) : (
                                          <div>
                                            <span className={fieldLabelClass(false, true)}>
                                              Chế độ trả lời
                                            </span>
                                            <div className="mt-1.5 flex min-h-10 cursor-not-allowed items-center gap-2 rounded-xl border border-slate-300 bg-slate-100 px-3 text-sm font-semibold text-slate-500">
                                              Chỉ ghi âm
                                            </div>
                                          </div>
                                        )}
                                        <div className="min-w-0 sm:self-start">
                                          <div className="flex items-center justify-between gap-2">
                                            {' '}
                                            <label
                                              htmlFor={`slot-re-recordings-${slot.localId}`}
                                              className={fieldLabelClass(
                                                validationIssue?.fieldId ===
                                                  'slot-re-recordings-' + slot.localId,
                                              )}
                                            >
                                              {'Số lần ghi âm lại mỗi '}
                                              {archetype === 'ORAL_CLOZE_READ_ALOUD' ? 'từ' : archetype === 'AI_ROLEPLAY' ? 'lượt hội thoại' : 'câu'}
                                            </label>
                                            <input
                                              id={`slot-re-recordings-${slot.localId}`}
                                              aria-invalid={
                                                validationIssue?.fieldId ===
                                                `slot-re-recordings-${slot.localId}`
                                              }
                                              aria-describedby={
                                                validationIssue?.fieldId ===
                                                `slot-re-recordings-${slot.localId}`
                                                  ? validationIssue.fieldId + '-error'
                                                  : undefined
                                              }
                                              className={cn(ds.field, compactNumberClass)}
                                              title={
                                                slot.maxReRecordings === '0'
                                                  ? 'Chỉ ghi âm một lần, tự gửi khi dừng.'
                                                  : 'Không tính lần ghi âm đầu tiên.'
                                              }
                                              type="number"
                                              min={0}
                                              step={1}
                                              max={2}
                                              value={slot.maxReRecordings}
                                              onChange={(event) =>
                                                updateSlot(
                                                  section.localId,
                                                  slot.localId,
                                                  'maxReRecordings',
                                                  event.target.value,
                                                )
                                              }
                                            />
                                          </div>{' '}
                                          {archetype === 'AI_ROLEPLAY' && (
                                            <p className="text-xs text-slate-600">
                                              Mỗi lượt hội thoại được ghi tối đa {Number(slot.maxReRecordings || 0) + 1} lần, kể cả câu hỏi tiếp theo.
                                            </p>
                                          )}
                                          {renderFieldError(`slot-re-recordings-${slot.localId}`)}
                                        </div>

                                        <div className="sm:self-start">
                                          <div className="flex items-center justify-between gap-2">
                                            {' '}
                                            <label
                                              htmlFor={`slot-buffer-${slot.localId}`}
                                              className={fieldLabelClass(
                                                validationIssue?.fieldId ===
                                                  'slot-buffer-' + slot.localId,
                                                !canEditTranscript,
                                              )}
                                            >
                                              Thời gian sửa (giây)
                                            </label>
                                            <input
                                              id={`slot-buffer-${slot.localId}`}
                                              aria-invalid={
                                                validationIssue?.fieldId ===
                                                `slot-buffer-${slot.localId}`
                                              }
                                              disabled={!canEditTranscript}
                                              title={
                                                !canEditTranscript
                                                  ? 'Chỉ áp dụng khi cho phép sửa bản chép lời'
                                                  : undefined
                                              }
                                              aria-describedby={
                                                validationIssue?.fieldId ===
                                                `slot-buffer-${slot.localId}`
                                                  ? validationIssue.fieldId + '-error'
                                                  : undefined
                                              }
                                              type="number"
                                              min={10}
                                              max={300}
                                              step={5}
                                              value={
                                                canEditTranscript
                                                  ? slot.transcriptBufferSeconds
                                                  : slot.transcriptBufferSeconds || '60'
                                              }
                                              placeholder="10–300"
                                              onChange={(e) =>
                                                updateSlot(
                                                  section.localId,
                                                  slot.localId,
                                                  'transcriptBufferSeconds',
                                                  e.target.value,
                                                )
                                              }
                                              className={cn(ds.field, compactNumberClass)}
                                            />
                                          </div>{' '}
                                          {renderFieldError(`slot-buffer-${slot.localId}`)}
                                        </div>
                                        </>}
                                      </div>
                                      {showFollowUpControl && (
                                        <div className="grid grid-cols-2 items-start gap-3 border-t border-[#D6E4F0] pt-3">
                                          {' '}
                                          <FilterSwitch
                                            formField
                                            checked={slot.hasFollowUp}
                                            label="Câu hỏi phụ"
                                            title="Câu hỏi phụ"
                                            onChange={(checked) =>
                                              updateSlot(
                                                section.localId,
                                                slot.localId,
                                                'hasFollowUp',
                                                checked,
                                              )
                                            }
                                          />
                                          <div className="min-w-0">
                                            <div className="flex items-center justify-between gap-2">
                                              {' '}
                                              <label
                                                htmlFor={`slot-fu-${slot.localId}`}
                                                className={fieldLabelClass(
                                                  validationIssue?.fieldId ===
                                                    'slot-fu-' + slot.localId,
                                                  !slot.hasFollowUp,
                                                )}
                                              >
                                                Số câu phụ tối đa
                                              </label>
                                              <input
                                                id={`slot-fu-${slot.localId}`}
                                                aria-describedby={
                                                  validationIssue?.fieldId ===
                                                  `slot-fu-${slot.localId}`
                                                    ? validationIssue.fieldId + '-error'
                                                    : undefined
                                                }
                                                type="number"
                                                min={1}
                                                max={5}
                                                step={1}
                                                disabled={!slot.hasFollowUp}
                                                value={
                                                  slot.hasFollowUp
                                                    ? slot.maxFollowUpQuestions
                                                    : Number(slot.maxFollowUpQuestions) > 0
                                                      ? slot.maxFollowUpQuestions
                                                      : '2'
                                                }
                                                onChange={(e) =>
                                                  updateSlot(
                                                    section.localId,
                                                    slot.localId,
                                                    'maxFollowUpQuestions',
                                                    e.target.value,
                                                  )
                                                }
                                                aria-invalid={
                                                  validationIssue?.fieldId ===
                                                  `slot-fu-${slot.localId}`
                                                }
                                                className={cn(
                                                  ds.field,
                                                  compactNumberClass,
                                                  validationIssue?.fieldId ===
                                                    `slot-fu-${slot.localId}` &&
                                                    'border-[#c2415b] bg-[#fff1f3] text-[#9f1239]',
                                                )}
                                              />
                                            </div>{' '}
                                            {renderFieldError(`slot-fu-${slot.localId}`)}
                                          </div>
                                        </div>
                                      )}
                                    </>
                                  )}
                                  <div
                                    className={cn(
                                      'grid gap-3 sm:grid-cols-2',
                                      !isTextWriting &&
                                        !showFollowUpControl &&
                                        'border-t border-[#D6E4F0] pt-3',
                                    )}
                                  >
                                    {!isTextWriting && !freeConversation && (
                                      <FilterSwitch
                                        formField
                                        checked={slot.allowRecordingPlayback}
                                        label="Nghe lại bản ghi"
                                        title="Cho phép nghe lại bản ghi của mình"
                                        onChange={(checked) =>
                                          updateSlot(
                                            section.localId,
                                            slot.localId,
                                            'allowRecordingPlayback',
                                            checked,
                                          )
                                        }
                                      />
                                    )}
                                    {hasTools && (
                                      <>
                                        {archMeta.supportsNotepad && (
                                          <FilterSwitch
                                            formField
                                            checked={slot.allowNotepad}
                                            label="Dùng bảng nháp"
                                            title="Cho phép dùng bảng nháp"
                                            onChange={(checked) =>
                                              updateSlot(
                                                section.localId,
                                                slot.localId,
                                                'allowNotepad',
                                                checked,
                                              )
                                            }
                                          />
                                        )}
                                        {archMeta.supportsKeepStimulusVisible && (
                                          <FilterSwitch
                                            formField
                                            checked={slot.keepStimulusVisible}
                                            label="Hiện tài liệu khi trả lời"
                                            title="Cho phép sinh viên tiếp tục xem đoạn văn, hình ảnh hoặc nội dung tham khảo trong khi ghi âm."
                                            onChange={(checked) =>
                                              updateSlot(
                                                section.localId,
                                                slot.localId,
                                                'keepStimulusVisible',
                                                checked,
                                              )
                                            }
                                          />
                                        )}{' '}
                                      </>
                                    )}
                                  </div>
                                </section>
                              )}
                              <GuidancePanel
                                title="Hướng dẫn riêng của câu"
                                guidanceError={guidanceError}
                                hasGuidance={hasGuidance}
                              >
                                <p className="mb-2 flex items-center gap-2 text-xs leading-4 font-medium text-[#365579]">
                                  <Info className="size-4 shrink-0 text-[#1C4D8D]" aria-hidden="true" />
                                  Nếu để trống, câu này sẽ dùng hướng dẫn chung của phần (nếu có).
                                </p>
                                {renderFieldError('sec-rubric-name-' + slot.localId)}
                                <div className="grid gap-3 sm:grid-cols-2">
                                  {' '}
                                  <div className="min-w-0 sm:row-span-3 sm:grid sm:grid-rows-subgrid sm:items-start sm:gap-y-0">
                                    <div className="flex items-center justify-between gap-2">
                                      <label
                                        htmlFor={`slot-authoring-guide-${slot.localId}`}
                                        className={fieldLabelClass()}
                                      >
                                        Yêu cầu soạn câu {optionalHint}
                                      </label>
                                      <span className="shrink-0 text-xs text-[#49698C] tabular-nums">
                                        {slot.authoringGuidelineNotes.length}/2000
                                      </span>
                                    </div>
                                    <textarea
                                      id={`slot-authoring-guide-${slot.localId}`}
                                      aria-invalid={
                                        validationIssue?.fieldId ===
                                        `slot-authoring-guide-${slot.localId}`
                                      }
                                      aria-describedby={
                                        validationIssue?.fieldId ===
                                        `slot-authoring-guide-${slot.localId}`
                                          ? validationIssue.fieldId + '-error'
                                          : undefined
                                      }
                                      rows={3}
                                      maxLength={2000}
                                      value={slot.authoringGuidelineNotes}
                                      placeholder={examples[0]}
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
                                        'mt-1.5 block h-auto resize-none overflow-y-auto py-2 text-sm leading-5',
                                        validationIssue?.fieldId ===
                                          `slot-authoring-guide-${slot.localId}` &&
                                          'border-[#c2415b] bg-[#fff1f3]',
                                      )}
                                    />
                                    {renderFieldError(`slot-authoring-guide-${slot.localId}`)}
                                  </div>{' '}
                                  <div className="min-w-0 sm:row-span-3 sm:grid sm:grid-rows-subgrid sm:items-start sm:gap-y-0">
                                    <div className="flex items-center justify-between gap-2">
                                      <label
                                        htmlFor={`slot-scoring-rule-${slot.localId}`}
                                        className={fieldLabelClass()}
                                      >
                                        Hướng dẫn chấm {optionalHint}
                                      </label>
                                      <span className="shrink-0 text-xs text-[#49698C] tabular-nums">
                                        {slot.scoringRuleNotes.length}/2000
                                      </span>
                                    </div>
                                    <textarea
                                      id={`slot-scoring-rule-${slot.localId}`}
                                      aria-invalid={
                                        validationIssue?.fieldId ===
                                        `slot-scoring-rule-${slot.localId}`
                                      }
                                      aria-describedby={
                                        validationIssue?.fieldId ===
                                        `slot-scoring-rule-${slot.localId}`
                                          ? validationIssue.fieldId + '-error'
                                          : undefined
                                      }
                                      rows={3}
                                      maxLength={2000}
                                      value={slot.scoringRuleNotes}
                                      placeholder={examples[1]}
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
                                        'mt-1.5 block h-auto resize-none overflow-y-auto py-2 text-sm leading-5',
                                        validationIssue?.fieldId ===
                                          `slot-scoring-rule-${slot.localId}` &&
                                          'border-[#c2415b] bg-[#fff1f3]',
                                      )}
                                    />
                                    {renderFieldError(`slot-scoring-rule-${slot.localId}`)}
                                  </div>
                                </div>
                              </GuidancePanel>
                            </div>
                          </div>
                        )
                      })}
                    </div>
                    {isVisible && (
                      <EditorNavigation
                        section={section}
                        sectionIndex={sectionIndex}
                        selectedSlotId={selectedSlotId}
                        orderMap={slotGlobalOrderMap}
                        canAdd={summary.totalQuestions < 20}
                        onSelect={(id) =>
                          navigateEditor(() =>
                            id ? revealSlot(section.localId, id) : selectSection(section.localId),
                          )
                        }
                        onAdd={() => navigateEditor(() => addSlot(section.localId))}
                      />
                    )}
                  </div>
                )
              })}
            </div>
          </div>
          <div className="sticky bottom-0 z-10 flex shrink-0 flex-wrap items-center justify-end gap-2 border-t border-[#9EB7D2] bg-[#F4FBFD] px-4 py-3">
            <div className="mr-auto flex flex-wrap items-center gap-2">
              <div
                className={cn(
                  'inline-flex min-h-10 flex-wrap items-center gap-1.5 rounded-xl border px-3 py-1.5 text-sm font-bold tabular-nums',
                  summary.isPointsExact
                    ? 'border-[#a9dfc7] bg-[#eaf8f1] text-[#14765e]'
                    : summary.pointsDiffCents < 0
                      ? 'border-amber-300 bg-amber-50 text-amber-800'
                      : 'border-[#c2415b] bg-[#fff1f3] text-[#9f1239]',
                )}
              >
                {hasPointsMismatch ? (
                  <AlertCircle className="size-3.5 shrink-0" aria-hidden="true" />
                ) : (
                  <CheckCircle2 className="size-4" aria-hidden />
                )}
                {showPercent
                  ? `Tổng tỷ trọng: ${(summary.totalPoints * 10).toFixed(1)}% / 100%`
                  : `Tổng điểm: ${formatBlueprintPoints(summary.totalPoints, false, '')} / 10đ`}
                {hasPointsMismatch && (
                  <span className="border-l border-current pl-2 text-xs font-extrabold">
                    {pointsDeltaText}
                  </span>
                )}
              </div>
              <FilterDropMenu
                buttonClassName={optionBorder}
                label="Đơn vị điểm"
                className="w-32"
                value={showPercent ? 'percent' : 'points'}
                options={[
                  { value: 'points', label: 'Điểm' },
                  { value: 'percent', label: 'Phần trăm' },
                ]}
                onChange={(value) => {
                  if ((value === 'percent') !== showPercent) {
                    setPercentDrafts({})
                    setShowPercent(value === 'percent')
                  }
                }}
              />
              <button
                type="button"
                className={cn(ds.outlineButton, ds.listRowAction)}
                disabled={!summary.totalQuestions}
                onClick={() => {
                  if (hasEditedPoints || activeBlueprint)
                    setConfirmation({
                      title: 'Chia lại điểm các câu?',
                      message:
                        'Điểm đã thiết lập sẽ được thay bằng điểm chia đều cho tất cả câu trên tổng 10 điểm.',
                      label: 'Chia đều',
                      tone: 'warning',
                      run: distributePointsEvenly,
                    })
                  else distributePointsEvenly()
                }}
              >
                Chia đều điểm
              </button>
            </div>
            <button
              type="button"
              className={ds.outlineButton}
              disabled={saving}
              onClick={() => (onDismiss ? onDismiss() : dirty ? setDiscard(true) : cancelEditing())}
            >
              Hủy
            </button>
            <button type="submit" disabled={saving} className={ds.primaryButton}>
              <Save size={16} />
              {saving ? 'Đang lưu…' : 'Lưu khung đề'}
            </button>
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
          <BlueprintSummary previewVersion={previewVersion} />
        </FormDialog>
      )}
    </section>
  )
}
function BlueprintDrawerBody({
  courseId,
  view,
}: {
  courseId: string
  view: OfficialBlueprintVersionSummaryDto
}) {
  const [detail, setDetail] = useState<OfficialBlueprintDto>()
  const [detailRetry, setDetailRetry] = useState(0)
  const [detailError, setDetailError] = useState('')
  useEffect(() => {
    const controller = new AbortController()
    void officialBlueprintService
      .getVersion(courseId, view.id, controller.signal)
      .then((data) => {
        if (!controller.signal.aborted) setDetail(data)
      })
      .catch((err) => {
        if (!controller.signal.aborted) setDetailError(userMessage(err, 'Không tải được khung đề.'))
      })
    return () => controller.abort()
  }, [courseId, view, detailRetry])
  return (
    <>
      {detail?.id === view.id ? (
        detail.sections.length ? (
          <BlueprintSummary previewVersion={detail} inDrawer />
        ) : (
          <EmptyState compact icon={Layers} title="Khung đề chưa có phần thi" />
        )
      ) : detailError ? (
        <ErrorState compact title="Không tải được khung đề" description={detailError} onRetry={() => { setDetailError(''); setDetailRetry((n) => n + 1) }} />
      ) : (
        <LoadingState />
      )}
    </>
  )
}
export function CourseBlueprintList(props: OfficialBlueprintEditorPanelProps) {
  const { courseId, courseCode, onDirtyChange } = props
  const [versions, setVersions] = useState<OfficialBlueprintVersionSummaryDto[]>([])
  const [revision, refresh] = useState(0)
  const [changingStatus, setChangingStatus] = useState(false)
  const [completed, setCompleted] = useState<{
    courseId: string
    revision: number
    error?: string
  }>()
  const loading = completed?.courseId !== courseId || completed.revision !== revision
  const busy = loading || changingStatus
  const error = loading ? undefined : completed.error
  const [editor, setEditor] = useState<string | null>()
  const [dirty, setDirty] = useState(false)
  const [discard, setDiscard] = useState(false)
  const [toggle, setToggle] = useState<OfficialBlueprintVersionSummaryDto>()
  const [view, setView] = useState<OfficialBlueprintVersionSummaryDto>()

  useEffect(() => {
    const controller = new AbortController()

    void officialBlueprintService
      .listVersions(courseId, controller.signal)
      .then((list) => {
        if (controller.signal.aborted) return
        setVersions(list)
        setCompleted({ courseId, revision })
      })
      .catch((err) => {
        if (!controller.signal.aborted)
          setCompleted({
            courseId,
            revision,
            error: userMessage(err, 'Không tải được danh sách khung đề.'),
          })
      })
    return () => controller.abort()
  }, [courseId, revision])

  const groupOf = (v: OfficialBlueprintVersionSummaryDto) => v.blueprintGroupId ?? courseId
  const groups = new Map<string, OfficialBlueprintVersionSummaryDto>()
  for (const v of versions) {
    const current = groups.get(groupOf(v))
    if (!current || v.isActive || (!current.isActive && v.version > current.version))
      groups.set(groupOf(v), v)
  }

  const blueprints = [...groups.values()].sort((a, b) => a.name.localeCompare(b.name, 'vi'))
  const activeCount = blueprints.filter((v) => v.isActive).length
  const catalog = useCourseList(
    blueprints,
    'Tìm tên khung đề...',
    (v) => v.name,
    (v) => v.isActive,
    () => setView(undefined),
  )
  const rows = catalog.filtered
  const track = useCallback(
    (value: boolean) => {
      setDirty(value)
      onDirtyChange?.(value)
    },
    [onDirtyChange],
  )
  function close() {
    setEditor(undefined)
    track(false)
    setDiscard(false)
  }
  async function changeStatus(v: OfficialBlueprintVersionSummaryDto) {
    setChangingStatus(true)
    try {
      if (v.isActive) await officialBlueprintService.deactivateVersion(courseId, v.id)
      else await officialBlueprintService.activateVersion(courseId, v.id)
      setView(undefined)
      refresh((n) => n + 1)
    } catch (err) {
      toast.error(userMessage(err, 'Không thể cập nhật khung đề.'))
    } finally {
      setToggle(undefined)
      setChangingStatus(false)
    }
  }
  const selectedIndex = view ? rows.findIndex((r) => groupOf(r) === groupOf(view)) : -1
  const history = view
    ? versions.filter((v) => groupOf(v) === groupOf(view)).sort((a, b) => b.version - a.version)
    : []
  const [saving, setSaving] = useState(false)
  function dismiss() {
    if (!saving) {
      if (dirty) setDiscard(true)
      else close()
    }
  }
  function edit(id: string | null) {
    setView(undefined)
    setEditor(id)
  }
  function navigate(index: number) {
    if (rows[index]) {
      setView(rows[index])
      catalog.goToItem(index)
    }
  }
  const action = cn(ds.outlineButton, ds.listRowAction, 'gap-1.5')
  const status = (v: OfficialBlueprintVersionSummaryDto) => (
    <span className={v.isActive ? ds.successChip : ds.mutedChip}>
      {v.isActive ? 'Đang sử dụng' : 'Đã ngừng'}
    </span>
  )
  return (
    <section className={cn(ds.section, 'overflow-hidden')}>
      <SectionHeader
        icon={Layers}
        title="Khung đề thi"
        badge={
          error || !versions.length
            ? undefined
            : activeCount + '/' + blueprints.length + ' đang dùng'
        }
        hint="Thiết lập cấu trúc, thời lượng và phân bổ điểm cho đề thi."
        action={
          <div className="flex flex-wrap items-center gap-2">
            {catalog.visibilitySwitch}
            {catalog.search}
            <RefreshButton
              busy={busy}
              onClick={() => {
                setView(undefined)
                refresh((n) => n + 1)
              }}
            />
            <button
              className={ds.primaryButton}
              onClick={() => {
                setView(undefined)
                setEditor(null)
              }}
            >
              <Plus size={16} />
              Tạo khung đề
            </button>
          </div>
        }
      />

      {loading ? (
        <LoadingState />
      ) : error ? (
        <div className={ds.listState}><ErrorState title="Không tải được khung đề" description={error} onRetry={() => refresh((n) => n + 1)} /></div>
      ) : !catalog.rows.length ? (
        <div className={ds.sectionBody}>
          <EmptyState
            icon={Layers}
            title={
              catalog.hasQuery
                  ? 'Không tìm thấy khung đề phù hợp'
                  : blueprints.length
                    ? 'Chưa có khung đề đang sử dụng'
                    : 'Chưa có khung đề nào'
            }
            description={
              (!catalog.showInactive && blueprints.length > activeCount
                ? 'Bật “Hiện mục đã ngừng” để tìm trong cả các khung đã ngừng sử dụng.'
                : catalog.hasQuery
                  ? 'Thử tìm theo tên khác.'
                  : 'Chọn “Tạo khung đề” để thiết lập cấu trúc đề thi đầu tiên.')
            }
          />
        </div>
      ) : (
        <ul aria-label="Danh sách khung đề" className={ds.rowList}>
          {catalog.rows.map((v) => {
            const selected = view && groupOf(view) === groupOf(v)
            return (
              <li
                key={v.id}
                className={cn(
                  ds.dividedListRow,
                  'relative flex flex-wrap items-center gap-3 transition-colors lg:grid lg:grid-cols-[minmax(0,1fr)_auto]',
                  selected ? ds.listRowViewing : 'hover:bg-[#EBF5FC]',
                )}
              >
                <button
                  type="button"
                  aria-current={selected || undefined}
                  onClick={() => setView(v)}
                  className="grid w-full min-w-0 grid-cols-2 items-center gap-3 text-left text-sm text-[#0F2854] after:absolute after:inset-0 hover:bg-transparent focus-visible:outline-2 focus-visible:outline-[#1C4D8D] sm:grid-cols-[minmax(0,1fr)_minmax(7rem,18%)_minmax(9rem,22%)]"
                >
                  <span className="col-span-2 min-w-0 sm:col-span-1">
                    <span className="flex flex-wrap items-center gap-2">
                      <span className="rounded-lg border border-[#9EB7D2] bg-[#E7F3FB] px-2.5 py-1 text-xs font-bold text-[#1C4D8D]">
                        Phiên bản {v.version}
                      </span>
                      {status(v)}
                    </span>
                    <strong className="mt-2 block text-base leading-snug wrap-anywhere">
                      {v.name}
                    </strong>
                  </span>
                  <span className="space-y-1">
                    <span className="flex items-center gap-1.5 text-xs font-semibold text-[#1E3A5F]">
                      <Clock3 size={14} aria-hidden="true" />
                      Thời lượng
                    </span>
                    <strong className="block tabular-nums">{v.durationMinutes} phút</strong>
                  </span>
                  <span className="space-y-1">
                    <span className="flex items-center gap-1.5 text-xs font-semibold text-[#1E3A5F]">
                      <Layers size={14} aria-hidden="true" />
                      Cấu trúc
                    </span>
                    <strong className="block tabular-nums">
                      {v.sectionCount} phần · {v.totalQuestions} câu
                    </strong>
                  </span>
                </button>
                <div className="relative ml-auto flex flex-wrap items-center justify-end gap-2">
                  {v.isActive ? (
                    <button type="button" className={action} onClick={() => edit(v.id)}>
                      <PenLine size={14} aria-hidden="true" />
                      Chỉnh sửa
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={busy}
                      className={action}
                      onClick={() => setToggle(v)}
                    >
                      <CheckCircle2 size={14} aria-hidden="true" />
                      Kích hoạt
                    </button>
                  )}
                  <button type="button" className={action} onClick={() => setView(v)}>
                    <Eye size={14} aria-hidden="true" />
                    Xem chi tiết
                  </button>
                </div>
              </li>
            )
          })}
        </ul>
      )}
      {!loading && !error && catalog.pagination}
      {view && (
        <SideDrawer
          nonModal
          size="2xl"
          bodyClassName="bg-white px-0 pt-0 pb-4"
          title={view.name}
          eyebrow={
            <span className="flex flex-wrap items-center gap-2">
              <span className={ds.infoChip}>{courseCode}</span>Khung đề thi
              {selectedIndex >= 0 && rows.length > 1
                ? ' · ' + (selectedIndex + 1) + '/' + rows.length
                : ''}
            </span>
          }
          onClose={() => setView(undefined)}
          actions={
            <>
              <button
                aria-label="Khung đề trước"
                className={drawerButtons.icon}
                disabled={selectedIndex <= 0}
                onClick={() => navigate(selectedIndex - 1)}
              >
                <ArrowLeft size={16} />
              </button>
              <button
                aria-label="Khung đề sau"
                className={drawerButtons.icon}
                disabled={selectedIndex < 0 || selectedIndex >= rows.length - 1}
                onClick={() => navigate(selectedIndex + 1)}
              >
                <ArrowRight size={16} />
              </button>
            </>
          }
          meta={
            <div className="mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-2 text-sm font-semibold text-[#1E3A5F]">
              <div className="flex flex-wrap items-center gap-2">
                {history.length > 1 ? (
                  <FilterDropMenu
                    compact
                    className="w-40 max-w-full"
                    buttonClassName="h-9 text-sm"
                    label="Xem phiên bản"
                    value={view.id}
                    options={history.map((v) => ({
                      value: v.id,
                      label: 'Phiên bản ' + v.version,
                      description: v.isActive ? 'Đang sử dụng' : undefined,
                    }))}
                    onChange={(id) => setView(history.find((v) => v.id === id))}
                  />
                ) : (
                  <span>Phiên bản {view.version}</span>
                )}
                {status(view)}
              </div>
              <span className="flex flex-wrap items-center gap-1.5 tabular-nums">
                <Layers size={15} aria-hidden="true" />
                {view.sectionCount} phần · {view.totalQuestions} câu
                <span className="mx-1 h-4 border-l border-[#9EB7D2]" aria-hidden="true" />
                <Clock3 size={15} aria-hidden="true" />
                {view.durationMinutes} phút
              </span>
            </div>
          }
          footer={
            <div className={drawerButtons.footer}>
              <button
                disabled={busy}
                className={view.isActive ? drawerButtons.danger : drawerButtons.primary}
                onClick={() => setToggle(view)}
              >
                {view.isActive ? 'Ngừng sử dụng' : 'Kích hoạt'}
              </button>
              {view.isActive && (
                <button className={drawerButtons.primary} onClick={() => edit(view.id)}>
                  <PenLine size={16} />
                  Chỉnh sửa
                </button>
              )}
            </div>
          }
        >
          <BlueprintDrawerBody key={view.id} courseId={courseId} view={view} />
        </SideDrawer>
      )}
      {editor !== undefined && (
        <FormDialog
          title={editor ? 'Chỉnh sửa khung đề' : 'Tạo khung đề'}
          eyebrow={
            courseCode +
            (editor
              ? ' · Phiên bản ' + versions.find((v) => v.id === editor)?.version
              : ' · Khung đề thi')
          }
          icon={Layers}
          size="2xl"
          spacing="custom"
          maxHeight="h-[92dvh] max-h-[92dvh]"
          bodyClassName="flex flex-col overflow-hidden p-0"
          busy={saving}
          onClose={dismiss}
        >
          <OfficialBlueprintEditorPanel
            {...props}
            startInOverview={false}
            selectedVersion={editor}
            onDismiss={dismiss}
            onSavingChange={setSaving}
            onDirtyChange={track}
            onChanged={() => {
              setSaving(false)
              close()
              refresh((n) => n + 1)
              props.onChanged?.()
            }}
          />
        </FormDialog>
      )}
      {discard && (
        <ConfirmDialog
          title="Bỏ thay đổi chưa lưu?"
          message="Nội dung khung đề vừa chỉnh sửa sẽ bị mất."
          confirmLabel="Bỏ thay đổi"
          cancelLabel="Tiếp tục sửa"
          onCancel={() => setDiscard(false)}
          onConfirm={close}
        />
      )}
      {toggle && (
        <ConfirmDialog
          tone={toggle.isActive ? 'danger' : 'info'}
          title={
            toggle.isActive
              ? 'Ngừng sử dụng khung đề?'
              : versions.some((v) => v.isActive && v.id !== toggle.id)
                ? 'Kích hoạt phiên bản này?'
                : 'Kích hoạt khung đề?'
          }
          message={
            toggle.name +
            ' · Phiên bản ' +
            toggle.version +
            '. ' +
            (!toggle.isActive && versions.some((v) => v.isActive && v.id !== toggle.id)
              ? 'Phiên bản này sẽ thay khung đề đang sử dụng của môn học. '
              : '') +
            'Các bộ đề đã tạo vẫn giữ nguyên phiên bản.'
          }
          confirmLabel={toggle.isActive ? 'Ngừng sử dụng' : 'Kích hoạt'}
          pending={busy}
          onCancel={() => setToggle(undefined)}
          onConfirm={() => void changeStatus(toggle)}
        />
      )}
    </section>
  )
}

function groupSummary(g: ItemGroupRule) {
  return g.passageCount != null
    ? g.label + ' · ' + g.passageCount + ' đoạn · ' + g.count + ' từ'
    : g.label + ' · ' + g.count + ' câu × ' + g.weight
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
