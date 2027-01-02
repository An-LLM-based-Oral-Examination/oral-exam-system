import { groupRows, paperConfig, roleError } from './paperPresentation'
import { blueprintRubricToDraft } from './speakingRubricTemplates'
import type { BlueprintRubricDto, ItemGroupRule, RoleplayRules } from '@/types/mf04V3.types'
import type { ExamQuestionItemDraft } from '@/components/official-exams/QuestionSubItemsEditor'
import { isEnglishCourseCode, normalizeQuestionArchetype } from '@/lib/mf04V4Archetypes'
import {
  hasValidScorePrecision,
  isSafeQuestionImageUrl,
  MAX_IMAGE_DESCRIPTION_LENGTH,
  MAX_IMAGE_URL_LENGTH,
  MAX_QUESTION_TITLE_LENGTH,
  MAX_RUBRIC_NAME_LENGTH,
  roundScore,
} from '@/lib/questionValidation'
import type { CourseClo } from '@/types/courseClo.types'
import type { ExamBlueprint, ExamPaper, PaperQuestion } from '@/types/examPreparation.types'
import type {
  BlueprintInputMode,
  ExamQuestionItemDto,
  ExamQuestionItemInput,
  OfficialBlueprintDto,
  QuestionArchetype,
  SlotGradingMode,
} from '@/types/mf04V3.types'
import type {
  BloomLevel,
  GeneratedQuestionDraft,
  QuestionDetail,
  QuestionDifficulty,
  RubricDraft,
} from '@/types/rubric.types'

export type { ExamQuestionItemDraft }
export type DraftOrigin = 'manual' | 'ai' | 'bank'

interface PresentationConstraints {
  questionTypeCode?: string | null
  itemGroups?: ItemGroupRule[] | null
  roleplayRules?: RoleplayRules | null
}
export interface SlotQuestionConstraints extends PresentationConstraints {
  archetypeCode?: QuestionArchetype
  gradingMode?: SlotGradingMode | null
  minSubItems?: number
  maxSubItems?: number
  maxAudioPlays?: number | null
  maxReRecordings?: number
  allowRecordingPlayback?: boolean
  durationSeconds?: number | null
  blueprintRubric?: BlueprintRubricDto | null
}

export interface PaperQuestionDraft {
  id?: string
  originId?: string
  persisted?: boolean
  origin: DraftOrigin
  title: string
  content: string
  sampleAnswer: string
  imageUrl: string
  imageDescription: string
  keyPoints: string[]
  cloId: string
  questionTypeId?: string | null
  archetypeCode?: QuestionArchetype
  audioObjectKey?: string | null
  audioPreviewUrl?: string | null
  hasAudio?: boolean
  authoringConfigJson?: string | null
  items?: ExamQuestionItemDraft[]
  bloomLevel: BloomLevel
  rubric: RubricDraft
  hasBlueprintRubric?: boolean
}
export interface QuestionSlot extends PresentationConstraints {
  difficulty: QuestionDifficulty
  question: PaperQuestionDraft
  step: 1 | 2
  structureSlotId?: string
  hasSlotRubric?: boolean
  sectionId?: string
  sectionOrderIndex?: number
  sectionTitle?: string
  slotOrderInSection?: number
  questionTypeId?: string
  questionTypeName?: string
  archetypeCode?: QuestionArchetype
  gradingMode?: SlotGradingMode | null
  targetCloId?: string | null
  targetCloCode?: string | null
  bloomLevel?: BloomLevel | null
  maxPoints?: number
  inputMode?: BlueprintInputMode
  hasFollowUp?: boolean
  maxFollowUpQuestions?: number
  durationSeconds?: number | null
  minSubItems?: number
  maxSubItems?: number
  maxAudioPlays?: number | null
  maxReRecordings?: number
  allowRecordingPlayback?: boolean
  allowNotepad?: boolean
  keepStimulusVisible?: boolean
  contextSourceSlotId?: string | null
  contextSourceGlobalOrderIndex?: number | null
  sectionScoringRuleNotes?: string | null
  sectionAuthoringGuidelineNotes?: string | null
  slotScoringRuleNotes?: string | null
  slotAuthoringGuidelineNotes?: string | null
  blueprintRubric?: BlueprintRubricDto | null
}
export const difficulties: QuestionDifficulty[] = ['easy', 'medium', 'hard']
export const bloomOptions: BloomLevel[] = [
  'Remember',
  'Understand',
  'Apply',
  'Analyze',
  'Evaluate',
  'Create',
]
export { formatSectionHeading } from '@/lib/formatSectionHeading'

export function resolveSlotBloomLevel(bloomLevel?: BloomLevel | null): BloomLevel {
  return bloomLevel && bloomOptions.includes(bloomLevel) ? bloomLevel : 'Apply'
}
export function resolveBlueprintActiveClos(
  clos: CourseClo[],
  blueprint: Pick<ExamBlueprint, 'cloIds'>,
  officialBlueprint?: OfficialBlueprintDto | null,
): CourseClo[] {
  const activeCourseClos = clos.filter((c) => c.isActive)
  if (officialBlueprint?.sections && officialBlueprint.sections.length > 0) {
    const allSlots = officialBlueprint.sections.flatMap((sec) => sec.slots)
    if (allSlots.length === 0 || allSlots.some((slot) => !slot.cloId)) {
      return activeCourseClos
    }
    const pinnedCloIds = new Set(
      allSlots.map((slot) => slot.cloId).filter((id): id is string => Boolean(id)),
    )
    const matched = activeCourseClos.filter((c) => pinnedCloIds.has(c.id))
    return matched.length > 0 ? matched : activeCourseClos
  }
  return blueprint.cloIds.length > 0
    ? activeCourseClos.filter((c) => blueprint.cloIds.includes(c.id))
    : activeCourseClos
}
const MAX_AUTHORING_CONFIG_BYTES = 8192

export function createEmptySubItems(count: number): ExamQuestionItemDraft[] {
  const safeCount = Math.max(0, Math.min(20, Math.trunc(count)))
  return Array.from({ length: safeCount }, (_, idx) => ({
    localId: `seed-item-${idx + 1}`,
    orderIndex: idx + 1,
    promptText: '',
    expectedAnswer: '',
    scoringNotes: '',
    internalWeight: 1,
    internalWeightInput: '1',
    promptTtsAudioKey: null,
  }))
}

export function initialSlotItems(slot: Pick<QuestionSlot, 'minSubItems' | 'itemGroups'>) {
  const rows = groupRows(slot.itemGroups)
  return createEmptySubItems(slot.minSubItems ?? 0).map((item, i) =>
    rows[i]
      ? { ...item, internalWeight: rows[i].weight, internalWeightInput: String(rows[i].weight) }
      : item,
  )
}

export function mapDtoItemsToDraft(
  items?: readonly ExamQuestionItemDto[] | null,
): ExamQuestionItemDraft[] {
  if (!Array.isArray(items) || items.length === 0) return []
  return [...items]
    .sort((left, right) => left.orderIndex - right.orderIndex)
    .map((item, idx) => ({
      id: item.id,
      localId: item.id || `dto-item-${idx + 1}`,
      orderIndex: idx + 1,
      promptText: item.promptText ?? '',
      expectedAnswer: item.expectedAnswer ?? '',
      scoringNotes: item.scoringNotes ?? '',
      internalWeight:
        typeof item.internalWeight === 'number' && Number.isFinite(item.internalWeight)
          ? item.internalWeight
          : 1,
      internalWeightInput:
        typeof item.internalWeight === 'number' && Number.isFinite(item.internalWeight)
          ? String(item.internalWeight)
          : '1',
      promptTtsAudioKey: item.promptTtsAudioKey ?? null,
    }))
}

export function serializeQuestionItems(
  items?: readonly ExamQuestionItemDraft[] | null,
): ExamQuestionItemInput[] {
  if (!Array.isArray(items) || items.length === 0) return []
  return items.map((item, idx) => ({
    orderIndex: idx + 1,
    promptText: item.promptText.trim(),
    expectedAnswer: item.expectedAnswer.trim() || null,
    scoringNotes: item.scoringNotes.trim() || null,
    internalWeight: roundScore(item.internalWeight),
    promptTtsAudioKey: item.promptTtsAudioKey?.trim() || null,
  }))
}

export function validateAuthoringConfigJson(raw?: string | null): string | null {
  if (!raw || !raw.trim()) return null
  if (new TextEncoder().encode(raw).length > MAX_AUTHORING_CONFIG_BYTES) {
    return 'Cấu hình authoringConfigJson không được vượt quá 8 KB.'
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return 'Cấu hình bài viết không phải JSON hợp lệ.'
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    return 'Cấu hình bài viết phải là đối tượng JSON.'
  }
  const record = parsed as Record<string, unknown>
  const rawMin = record.minWords ?? record.MinWords
  const rawMax = record.maxWords ?? record.MaxWords
  let minWords: number | null = null
  let maxWords: number | null = null
  if (rawMin !== undefined && rawMin !== null && rawMin !== '') {
    const num = Number(rawMin)
    if (!Number.isInteger(num) || num < 1 || num > 100_000) {
      return 'Số từ tối thiểu phải là số nguyên dương (từ 1 trở lên).'
    }
    minWords = num
  }
  if (rawMax !== undefined && rawMax !== null && rawMax !== '') {
    const num = Number(rawMax)
    if (!Number.isInteger(num) || num < 1 || num > 100_000) {
      return 'Số từ tối đa phải là số nguyên dương (từ 1 trở lên).'
    }
    maxWords = num
  }
  if (minWords !== null && maxWords !== null && minWords > maxWords) {
    return 'Số từ tối thiểu không được lớn hơn số từ tối đa.'
  }
  return null
}

export function slotToConstraints(
  slot?: Pick<
    QuestionSlot,
    | keyof PresentationConstraints
    | 'archetypeCode'
    | 'gradingMode'
    | 'minSubItems'
    | 'maxSubItems'
    | 'maxAudioPlays'
    | 'durationSeconds'
    | 'blueprintRubric'
  > | null,
): SlotQuestionConstraints | undefined {
  if (!slot) return undefined
  if (
    !slot.questionTypeCode &&
    !slot.roleplayRules &&
    !slot.itemGroups &&
    slot.archetypeCode === undefined &&
    slot.gradingMode == null &&
    slot.minSubItems === undefined &&
    slot.maxSubItems === undefined &&
    slot.maxAudioPlays == null &&
    slot.durationSeconds == null &&
    slot.blueprintRubric == null
  ) {
    return undefined
  }
  return {
    questionTypeCode: slot.questionTypeCode,
    itemGroups: slot.itemGroups,
    roleplayRules: slot.roleplayRules,
    archetypeCode: slot.archetypeCode,
    gradingMode: slot.gradingMode,
    minSubItems: slot.minSubItems,
    maxSubItems: slot.maxSubItems,
    maxAudioPlays: slot.maxAudioPlays,
    durationSeconds: slot.durationSeconds ?? null,
    blueprintRubric: slot.blueprintRubric ?? null,
  }
}

export function isStepOneErrorKey(key: string): boolean {
  return (
    [
      'title',
      'content',
      'sampleAnswer',
      'cloId',
      'bloomLevel',
      'imageUrl',
      'imageDescription',
      'audioObjectKey',
      'authoringConfig',
      'items',
    ].includes(key) || key.startsWith('item-')
  )
}

export function slotRequiresAudio(
  slot?: Pick<QuestionSlot, 'maxAudioPlays' | 'questionTypeCode' | 'archetypeCode'> | null,
): boolean {
  if (
    slot?.questionTypeCode === 'AUDIO_QA' ||
    (slot?.archetypeCode && normalizeQuestionArchetype(slot.archetypeCode) === 'AUDIO_PROMPT_ORAL')
  ) {
    return false
  }
  if (slot?.questionTypeCode === 'LISTENING_SPEAKING') return true
  return typeof slot?.maxAudioPlays === 'number' && slot.maxAudioPlays > 0
}

export function slotHasSubItemBounds(
  slot?: Pick<QuestionSlot, 'minSubItems' | 'maxSubItems'> | null,
): boolean {
  return slot?.minSubItems !== undefined || slot?.maxSubItems !== undefined
}

export function slotMatchesAudio(
  slot: Pick<QuestionSlot, 'maxAudioPlays' | 'questionTypeCode' | 'archetypeCode'>,
  hasAudio?: boolean,
): boolean {
  if (!slotRequiresAudio(slot)) return true
  return Boolean(hasAudio)
}

export function isUnconfiguredLegacyClozeSlot(
  slot?: Pick<QuestionSlot, 'minSubItems' | 'maxSubItems' | 'itemGroups' | 'archetypeCode' | 'questionTypeCode'> | null,
): boolean {
  if (!slot) return false
  const isCloze =
    slot.archetypeCode === 'ORAL_CLOZE_READ_ALOUD' || slot.questionTypeCode === 'READ_ALOUD_CLOZE'
  return (
    isCloze &&
    (slot.minSubItems ?? 0) === 0 &&
    (slot.maxSubItems ?? 0) === 0 &&
    (!slot.itemGroups || slot.itemGroups.length === 0)
  )
}

const CLOZE_AUTO_PREFIX = 'Part 1 Cloze read-aloud target words answer key:'
const CLOZE_AUTO_PADDING = ' (Target word pronunciation evaluated per blank item.)'
const CLOZE_KEY_BLOCK_REGEX = /\[\s*(?:[A-Za-z0-9_-]+\s+)?Keys?\s*:[^\]]*\]/gi

export function synthesizeClozeSampleAnswer(
  rawSampleAnswer: string,
  items?: readonly ExamQuestionItemDraft[] | null,
): string {
  const trimmed = rawSampleAnswer.trim()
  const words = (items ?? [])
    .map((item) => item.expectedAnswer.trim() || item.promptText.trim())
    .filter(Boolean)
  if (words.length === 0) {
    if (!trimmed) return ''
    const withoutPadding = trimmed.endsWith(CLOZE_AUTO_PADDING)
      ? trimmed.slice(0, -CLOZE_AUTO_PADDING.length).trimEnd()
      : trimmed
    CLOZE_KEY_BLOCK_REGEX.lastIndex = 0
    const stripped = withoutPadding
      .replace(CLOZE_KEY_BLOCK_REGEX, '')
      .replace(/[ \t]{2,}/g, ' ')
      .trim()
    CLOZE_KEY_BLOCK_REGEX.lastIndex = 0
    if (!stripped || stripped.toLowerCase() === CLOZE_AUTO_PREFIX.toLowerCase()) {
      return ''
    }
    return stripped
  }

  const numbered = words.map((w, i) => `(${i + 1}) ${w}`).join(', ')
  const keyBlock = `[Key: ${numbered}]`

  const trimmedCore = trimmed.endsWith(CLOZE_AUTO_PADDING)
    ? trimmed.slice(0, -CLOZE_AUTO_PADDING.length).trimEnd()
    : trimmed

  let candidate: string
  if (!trimmedCore || trimmedCore.toLowerCase().startsWith(CLOZE_AUTO_PREFIX.toLowerCase())) {
    candidate = `${CLOZE_AUTO_PREFIX} ${keyBlock}`
  } else if (CLOZE_KEY_BLOCK_REGEX.test(trimmedCore)) {
    CLOZE_KEY_BLOCK_REGEX.lastIndex = 0
    let replacedFirst = false
    candidate = trimmedCore
      .replace(CLOZE_KEY_BLOCK_REGEX, () => {
        if (!replacedFirst) {
          replacedFirst = true
          return keyBlock
        }
        return ''
      })
      .replace(/[ \t]{2,}/g, ' ')
      .trim()
  } else {
    candidate = `${trimmedCore} ${keyBlock}`
  }
  CLOZE_KEY_BLOCK_REGEX.lastIndex = 0

  if (candidate.length < 50) {
    candidate = `${candidate}${CLOZE_AUTO_PADDING}`
  }
  return candidate
}

export function slotMatchesSubItems(
  slot: Pick<QuestionSlot, 'minSubItems' | 'maxSubItems' | 'itemGroups' | 'archetypeCode' | 'questionTypeCode'>,
  itemCount?: number,
): boolean {
  if (!slotHasSubItemBounds(slot) && !isUnconfiguredLegacyClozeSlot(slot)) return true
  const count = typeof itemCount === 'number' && Number.isFinite(itemCount) ? itemCount : 0
  const legacy = isUnconfiguredLegacyClozeSlot(slot)
  const min = legacy ? 1 : (slot.minSubItems ?? 0)
  const max = legacy ? 20 : (slot.maxSubItems ?? 0)
  return count >= min && count <= max
}

export function buildDefaultEnglishRubric(archetype?: QuestionArchetype): RubricDraft {
  if (archetype === 'ORAL_CLOZE_READ_ALOUD') {
    return {
      name: 'Part 1 Cloze Speaking Rubric (PEN)',
      description: 'Chấm độ chính xác 5 từ mục tiêu (gồm âm cuối -s/-es/-ed) và phát âm.',
      totalMaxScore: 10,
      criteria: [
        {
          criterionName: 'Word Accuracy & Grammar Endings (-s/-es/-ed)',
          description:
            '1.0 điểm cho mỗi từ đọc đúng & rõ; 0.5 điểm nếu thiếu âm cuối -s/-es/-ed; 0 điểm nếu sai từ/bỏ trống.',
          maxScore: 6,
          weight: 0.6,
          bloomLevel: 'Remember',
          orderIndex: 1,
        },
        {
          criterionName: 'Pronunciation',
          description: 'Độ chuẩn âm vị, trọng âm từ và khả năng nghe rõ trên 5 từ mục tiêu.',
          maxScore: 4,
          weight: 0.4,
          bloomLevel: 'Remember',
          orderIndex: 2,
        },
      ],
    }
  }
  if (archetype === 'STIMULUS_MULTI_ORAL') {
    return {
      name: 'Part 2 Comprehension & Speaking Rubric (PEN)',
      description: 'Chấm mức độ hiểu nội dung câu hỏi và phát âm rõ ràng.',
      totalMaxScore: 10,
      criteria: [
        {
          criterionName: 'Comprehension & Answer Accuracy',
          description: 'Trả lời đúng trọng tâm nội dung bài đọc / bài nghe theo từng câu hỏi.',
          maxScore: 7,
          weight: 0.7,
          bloomLevel: 'Understand',
          orderIndex: 1,
        },
        {
          criterionName: 'Pronunciation & Intelligibility',
          description: 'Phát âm dễ hiểu, trọng âm và ngữ điệu rõ ràng.',
          maxScore: 3,
          weight: 0.3,
          bloomLevel: 'Apply',
          orderIndex: 2,
        },
      ],
    }
  }
  if (archetype === 'TEXT_WRITING') {
    return {
      name: 'Part 3 Writing Rubric (PEN)',
      description: '4 tiêu chí chấm bài viết Tiếng Anh theo chuẩn PEN.',
      totalMaxScore: 10,
      criteria: [
        {
          criterionName: 'Task Achievement',
          description: 'Đáp ứng đầy đủ yêu cầu đề bài, số từ và ý chính.',
          maxScore: 2.5,
          weight: 0.25,
          bloomLevel: 'Apply',
          orderIndex: 1,
        },
        {
          criterionName: 'Coherence & Cohesion',
          description: 'Bố cục mạch lạc, liên kết câu và đoạn tự nhiên.',
          maxScore: 2.5,
          weight: 0.25,
          bloomLevel: 'Apply',
          orderIndex: 2,
        },
        {
          criterionName: 'Lexical Resource',
          description: 'Vốn từ phù hợp chủ đề, dùng từ và chính tả chính xác.',
          maxScore: 2.5,
          weight: 0.25,
          bloomLevel: 'Apply',
          orderIndex: 3,
        },
        {
          criterionName: 'Grammatical Range & Accuracy',
          description: 'Cấu trúc ngữ pháp đa dạng, chia thì và dấu câu chính xác.',
          maxScore: 2.5,
          weight: 0.25,
          bloomLevel: 'Apply',
          orderIndex: 4,
        },
      ],
    }
  }
  return {
    name: 'Part 4 Speaking Rubric (PEN)',
    description: '5 tiêu chí chấm nói Tiếng Anh theo chuẩn PEN (mỗi tiêu chí 2.0 điểm).',
    totalMaxScore: 10,
    criteria: [
      {
        criterionName: 'Pronunciation',
        description: 'Âm vị, trọng âm, ngữ điệu và độ rõ ràng.',
        maxScore: 2,
        weight: 0.2,
        bloomLevel: 'Apply',
        orderIndex: 1,
      },
      {
        criterionName: 'Grammar',
        description: 'Độ chính xác và đa dạng cấu trúc ngữ pháp.',
        maxScore: 2,
        weight: 0.2,
        bloomLevel: 'Apply',
        orderIndex: 2,
      },
      {
        criterionName: 'Vocabulary',
        description: 'Độ phong phú và phù hợp của từ vựng theo ngữ cảnh.',
        maxScore: 2,
        weight: 0.2,
        bloomLevel: 'Apply',
        orderIndex: 3,
      },
      {
        criterionName: 'Fluency',
        description: 'Độ trôi chảy, tốc độ nói tự nhiên và ít ngập ngừng.',
        maxScore: 2,
        weight: 0.2,
        bloomLevel: 'Apply',
        orderIndex: 4,
      },
      {
        criterionName: 'Content / Task Completion',
        description: 'Mức độ hoàn thành yêu cầu đề bài và triển khai ý.',
        maxScore: 2,
        weight: 0.2,
        bloomLevel: 'Apply',
        orderIndex: 5,
      },
    ],
  }
}

export function emptyQuestion(
  cloId = '',
  options?: { isEnglishCourse?: boolean; archetypeCode?: QuestionArchetype },
): PaperQuestionDraft {
  const defaultRubric = options?.isEnglishCourse
    ? buildDefaultEnglishRubric(options.archetypeCode)
    : {
        name: '',
        description: '',
        totalMaxScore: 10,
        criteria: [1, 2].map((i) => ({
          criterionName: '',
          description: '',
          maxScore: 5,
          weight: 0.5,
          bloomLevel: 'Apply' as BloomLevel,
          orderIndex: i,
        })),
      }
  return {
    origin: 'manual',
    title: '',
    content: '',
    sampleAnswer: '',
    imageUrl: '',
    imageDescription: '',
    keyPoints: [],
    cloId,
    archetypeCode: options?.archetypeCode,
    audioObjectKey: null,
    audioPreviewUrl: null,
    hasAudio: false,
    authoringConfigJson: null,
    items: [],
    bloomLevel: 'Apply',
    rubric: defaultRubric,
  }
}
function isPristineDefaultEnglishRubric(
  rubric: RubricDraft,
  archetypeCode?: QuestionArchetype,
): boolean {
  const candidates: RubricDraft[] = archetypeCode
    ? [buildDefaultEnglishRubric(archetypeCode)]
    : [
        buildDefaultEnglishRubric('ORAL_CLOZE_READ_ALOUD'),
        buildDefaultEnglishRubric('STIMULUS_MULTI_ORAL'),
        buildDefaultEnglishRubric('TEXT_WRITING'),
        buildDefaultEnglishRubric('AI_ROLEPLAY'),
      ]
  return candidates.some(
    (tpl) =>
      rubric.name === tpl.name &&
      rubric.description === tpl.description &&
      rubric.criteria.length === tpl.criteria.length &&
      rubric.criteria.every((c, idx) => {
        const expected = tpl.criteria[idx]
        return (
          c.criterionName === expected.criterionName &&
          c.description === expected.description &&
          Math.abs(c.maxScore - expected.maxScore) < 0.001 &&
          Math.abs(c.weight - expected.weight) < 0.001
        )
      }),
  )
}

export function touched(q: PaperQuestionDraft) {
  const hasCustomRubric =
    !q.hasBlueprintRubric &&
    !isPristineDefaultEnglishRubric(q.rubric, q.archetypeCode) &&
    Boolean(q.rubric.name || q.rubric.criteria.some((c) => c.criterionName || c.description))
  return Boolean(
    q.id ||
      q.title ||
      q.content ||
      q.sampleAnswer ||
      q.imageUrl ||
      q.audioObjectKey ||
      q.authoringConfigJson ||
      (q.items ?? []).some(
        (item) =>
          item.promptText.trim() ||
          item.expectedAnswer.trim() ||
          item.scoringNotes.trim() ||
          item.promptTtsAudioKey?.trim(),
      ) ||
      hasCustomRubric,
  )
}
export function questionErrors(
  q: PaperQuestionDraft,
  clos: CourseClo[],
  targetCloId?: string | null,
  targetBloomLevel?: BloomLevel | null,
  slotRules?: SlotQuestionConstraints,
  options?: { isEnglishCourse?: boolean },
) {
  const errors: Record<string, string> = {}
  const isReadOnlyBankQuestion = q.origin === 'bank' && Boolean(q.id || q.originId)
  const trimmedTitle = q.title.trim()
  if (!trimmedTitle || trimmedTitle.length > MAX_QUESTION_TITLE_LENGTH)
    errors.title = 'Nhập tiêu đề, tối đa 300 ký tự.'
  if (!q.content.trim()) errors.content = 'Vui lòng nhập nội dung câu hỏi.'
  const isClozeArchetype = slotRules?.archetypeCode === 'ORAL_CLOZE_READ_ALOUD'
  const clozeHasItems = isClozeArchetype && (q.items?.length ?? 0) > 0
  if (!isReadOnlyBankQuestion && !clozeHasItems && !q.sampleAnswer.trim())
    errors.sampleAnswer = 'Đáp án mẫu không được để trống.'
  const trimmedCloId = q.cloId.trim()
  if (targetCloId) {
    if (trimmedCloId !== targetCloId) {
      const requiredClo = clos.find((c) => c.id === targetCloId)
      errors.cloId = requiredClo
        ? `Vị trí này yêu cầu chọn đúng ${requiredClo.cloCode}.`
        : 'Vị trí này yêu cầu chọn đúng CLO mục tiêu của Khung đề.'
    } else if (!clos.some((c) => c.id === trimmedCloId && c.isActive)) {
      errors.cloId = 'Chọn CLO đang hoạt động trong phạm vi được giao.'
    }
  } else if (trimmedCloId) {
    if (!options?.isEnglishCourse && !clos.some((c) => c.id === trimmedCloId && c.isActive)) {
      errors.cloId = 'Chọn CLO đang hoạt động trong phạm vi được giao.'
    }
  } else if (!isReadOnlyBankQuestion && !options?.isEnglishCourse) {
    errors.cloId = 'Chọn CLO đang hoạt động trong phạm vi được giao.'
  }
  if (!bloomOptions.includes(q.bloomLevel)) errors.bloomLevel = 'Chọn bậc Bloom hợp lệ.'
  else if (targetBloomLevel && q.bloomLevel !== targetBloomLevel) {
    errors.bloomLevel = `Vị trí này yêu cầu bậc Bloom ${targetBloomLevel}.`
  }
  if (q.origin === 'ai' && (q.imageUrl.trim() || q.imageDescription.trim())) {
    errors.imageUrl =
      'Câu hỏi nguồn AI không hỗ trợ đính kèm hình ảnh. Vui lòng bấm "Bỏ ảnh" trước khi tiếp tục.'
  } else if (q.origin === 'manual') {
    const trimmedImageUrl = q.imageUrl.trim()
    if (
      trimmedImageUrl &&
      (trimmedImageUrl.length > MAX_IMAGE_URL_LENGTH || !isSafeQuestionImageUrl(trimmedImageUrl))
    ) {
      errors.imageUrl =
        'Đường dẫn hình ảnh không hợp lệ (tối đa 500 ký tự, chỉ chấp nhận /uploads/questions/... hoặc HTTPS công khai an toàn).'
    }
    if (q.imageDescription.trim().length > MAX_IMAGE_DESCRIPTION_LENGTH) {
      errors.imageDescription = 'Mô tả ảnh không được vượt quá 2000 ký tự.'
    }
  }
  if (slotRequiresAudio(slotRules) && !q.audioObjectKey?.trim() && !q.hasAudio) {
    errors.audioObjectKey = 'Vị trí này yêu cầu đính kèm tệp âm thanh bài nghe (Audio R2).'
  }
  const items = q.items ?? []
  const hasExplicitBounds = slotHasSubItemBounds(slotRules)
  const minSubItems = slotRules?.minSubItems ?? 0
  const maxSubItems = isUnconfiguredLegacyClozeSlot(slotRules)
    ? 20
    : (slotRules?.maxSubItems ?? (hasExplicitBounds ? 0 : 20))
  if (hasExplicitBounds) {
    if (maxSubItems === 0 && items.length > 0) {
      errors.items = 'Vị trí này không hỗ trợ câu hỏi con.'
    } else if (items.length < minSubItems || items.length > maxSubItems) {
      errors.items = `Số câu hỏi con (${items.length}) phải nằm trong khung TBM (${minSubItems}–${maxSubItems} câu).`
    }
  } else if (items.length > 20) {
    errors.items = 'Một câu hỏi chỉ được tối đa 20 câu hỏi con.'
  }
  if (q.origin !== 'bank' && items.length > 0) {
    items.forEach((item, idx) => {
      if (!item.promptText.trim()) {
        errors[`item-${idx}-prompt`] = 'Vui lòng nhập nội dung câu hỏi con.'
      }
      if (slotRules?.archetypeCode === 'ORAL_CLOZE_READ_ALOUD' && /\s/u.test(item.promptText.trim())) {
        errors[`item-${idx}-prompt`] = 'Mỗi mục chỉ chứa một từ.'
      }
      if (!item.expectedAnswer.trim()) {
        errors[`item-${idx}-expected`] = 'Vui lòng nhập đáp án chuẩn cho câu hỏi con.'
      }
      if (item.scoringNotes.trim().length > 500) {
        errors[`item-${idx}-notes`] = 'Tiêu chí/điểm bán phần tối đa 500 ký tự.'
      }
      if (!Number.isFinite(item.internalWeight) || item.internalWeight <= 0) {
        errors[`item-${idx}-weight`] = 'Điểm nội bộ phải lớn hơn 0.'
      } else if (!hasValidScorePrecision(item.internalWeight)) {
        errors[`item-${idx}-weight`] = 'Điểm nội bộ tối đa 2 chữ số thập phân.'
      }
    })
  }
  if (
    (slotRules?.questionTypeCode === 'AUDIO_QA' ||
      (slotRules?.archetypeCode &&
        normalizeQuestionArchetype(slotRules.archetypeCode) === 'AUDIO_PROMPT_ORAL')) &&
    q.origin !== 'bank'
  ) {
    const clips = items.map((i) => i.promptTtsAudioKey?.trim())
    if (!clips.length || clips.some((key) => !key) || new Set(clips).size !== clips.length)
      errors.items = 'Mỗi câu cần một tệp âm thanh riêng.'
  }
  const cloze = slotRules?.itemGroups?.[0]
  if (cloze && cloze.passageCount != null) {
    const blankPattern = /\[([1-9]\d?):([A-Za-z'-]*_+)\]/
    const parts = q.content.trim().split(/\r?\n[ \t]*\r?\n/)
    const blanks = [...q.content.matchAll(/\[([1-9]\d?):([A-Za-z'-]*_+)\]/g)]
    if (
      cloze.passageCount < 1 ||
      cloze.count < cloze.passageCount ||
      parts.length !== cloze.passageCount ||
      parts.some((p) => !blankPattern.test(p)) ||
      items.length !== cloze.count ||
      blanks.length !== cloze.count ||
      blanks.some(([, number, hint], i) => {
        const target = items[i]?.promptText.trim()
        const expectedAnswer = items[i]?.expectedAnswer.trim() ?? ''
        const hintPrefix = hint.replace(/_+$/, '')
        return (
          Number(number) !== i + 1 ||
          !target ||
          !/^[A-Za-z'-]+$/.test(target) ||
          !target.toLowerCase().startsWith(hintPrefix.toLowerCase()) ||
          target.length !== hint.length ||
          target.toLowerCase() !== expectedAnswer.toLowerCase()
        )
      })
    ) {
      errors.content = 'Mỗi đoạn cần ít nhất một chỗ khuyết. Kiểm tra tổng số từ và thứ tự gợi ý.'
    }
  }
  const configError =
    validateAuthoringConfigJson(paperConfig(q.authoringConfigJson, slotRules?.itemGroups)) ??
    roleError(q.authoringConfigJson, slotRules?.roleplayRules)
  if (configError) {
    errors.authoringConfig = configError
  }
  const skipManualRubricValidation =
    isClozeArchetype || Boolean(slotRules?.blueprintRubric && slotRules.blueprintRubric.criteria.length >= 2)
  if (!skipManualRubricValidation) {
    const trimmedRubricName = q.rubric.name.trim()
    if (!trimmedRubricName) errors.rubricName = 'Vui lòng nhập tên rubric.'
    else if (trimmedRubricName.length > MAX_RUBRIC_NAME_LENGTH)
      errors.rubricName = 'Tên rubric tối đa 200 ký tự.'
    if (q.rubric.criteria.length < 2) errors.criteria = 'Barem Rubric phải có ít nhất hai tiêu chí.'
    q.rubric.criteria.forEach((c, i) => {
      const trimmedCriterionName = c.criterionName.trim()
      if (!trimmedCriterionName) errors[`criterion-${i}-name`] = 'Nhập tên tiêu chí.'
      else if (trimmedCriterionName.length > MAX_RUBRIC_NAME_LENGTH)
        errors[`criterion-${i}-name`] = 'Tên tiêu chí tối đa 200 ký tự.'
      if (!Number.isFinite(c.maxScore) || c.maxScore < 0.01 || c.maxScore > 10)
        errors[`criterion-${i}-score`] = 'Điểm phải từ 0.01 đến 10.'
      else if (!hasValidScorePrecision(c.maxScore))
        errors[`criterion-${i}-score`] = 'Điểm chỉ hỗ trợ tối đa 2 chữ số thập phân.'
    })
    const total = q.rubric.criteria.reduce((sum, c) => sum + c.maxScore, 0)
    if (!Number.isFinite(total) || Math.abs(total - 10) > 0.001)
      errors.rubricTotal = 'Tổng điểm các tiêu chí phải bằng chính xác 10.0.'
  }
  return errors
}
export function parsePaperKeyPoints(raw?: string) {
  try {
    const result: unknown = JSON.parse(raw ?? '[]')
    return Array.isArray(result) ? result.filter((v): v is string => typeof v === 'string') : []
  } catch {
    return []
  }
}
export function savedQuestion(q: PaperQuestion): PaperQuestionDraft {
  return {
    id: q.isBankQuestion ? q.questionId : (q.sourceQuestionId ?? q.questionId),
    originId: q.sourceQuestionId ?? q.questionId,
    persisted: true,
    origin: q.isBankQuestion ? 'bank' : q.source === 'flm_api' ? 'ai' : 'manual',
    title: q.title,
    content: q.content,
    sampleAnswer: q.sampleAnswer ?? '',
    imageUrl: q.imageUrl ?? '',
    imageDescription: q.imageDescription ?? '',
    keyPoints: parsePaperKeyPoints(q.keyPoints),
    cloId: q.cloId ?? '',
    questionTypeId: q.questionTypeId ?? null,
    archetypeCode: q.archetypeCode ? normalizeQuestionArchetype(q.archetypeCode) : undefined,
    audioObjectKey: q.audioObjectKey ?? null,
    audioPreviewUrl: null,
    hasAudio: Boolean(q.hasAudio || q.audioObjectKey),
    authoringConfigJson: q.authoringConfigJson ?? null,
    items: mapDtoItemsToDraft(q.items),
    bloomLevel: q.bloomLevel as BloomLevel,
    rubric: {
      name: q.rubricName ?? '',
      description: q.rubricDescription ?? '',
      totalMaxScore: q.totalMaxScore,
      criteria: q.criteria.map((c) => {
        const bandDescriptors = c.bandDescriptors?.length ? c.bandDescriptors : undefined
        const bandDescriptorsJson =
          c.bandDescriptorsJson?.trim() ||
          (bandDescriptors ? JSON.stringify(bandDescriptors) : null)
        return {
          criterionName: c.name,
          description: c.description ?? '',
          maxScore: c.maxScore,
          weight: c.weight,
          bloomLevel: (c.bloomLevel ?? q.bloomLevel) as BloomLevel,
          orderIndex: c.orderIndex,
          ...(bandDescriptors ? { bandDescriptors } : {}),
          ...(bandDescriptorsJson ? { bandDescriptorsJson } : {}),
        }
      }),
    },
  }
}
export function bankQuestion(q: QuestionDetail): PaperQuestionDraft {
  return {
    id: q.id,
    originId: q.id,
    persisted: true,
    origin: 'bank',
    title: q.title,
    content: q.content,
    sampleAnswer: q.sampleAnswer ?? '',
    imageUrl: q.imageUrl ?? '',
    imageDescription: q.imageDescription ?? '',
    keyPoints: q.keyPoints,
    cloId: q.cloId ?? '',
    questionTypeId: q.questionTypeId ?? null,
    archetypeCode: q.archetypeCode ? normalizeQuestionArchetype(q.archetypeCode) : undefined,
    audioObjectKey: q.audioObjectKey ?? null,
    audioPreviewUrl: null,
    hasAudio: Boolean(q.hasAudio || q.audioObjectKey),
    authoringConfigJson: q.authoringConfigJson ?? null,
    items: mapDtoItemsToDraft(q.items),
    bloomLevel: q.bloomLevel,
    rubric: {
      name: q.rubric.name,
      description: q.rubric.description,
      totalMaxScore: q.rubric.totalMaxScore,
      criteria: q.rubric.criteria.map((c) => {
        const bandDescriptors = c.bandDescriptors?.length ? c.bandDescriptors : undefined
        const bandDescriptorsJson =
          c.bandDescriptorsJson?.trim() ||
          (bandDescriptors ? JSON.stringify(bandDescriptors) : null)
        return {
          ...c,
          description: c.description ?? '',
          bloomLevel: c.bloomLevel ?? q.bloomLevel,
          ...(bandDescriptors ? { bandDescriptors } : {}),
          ...(bandDescriptorsJson ? { bandDescriptorsJson } : {}),
        }
      }),
    },
  }
}
export function generatedQuestion(
  q: GeneratedQuestionDraft,
  clos: CourseClo[],
): PaperQuestionDraft {
  return {
    ...emptyQuestion(),
    origin: 'ai',
    title: q.title,
    content: q.content,
    sampleAnswer: q.modelAnswer,
    imageUrl: '',
    imageDescription: '',
    keyPoints: q.keyPoints,
    cloId:
      (q.cloId ? clos.find((c) => c.id === q.cloId)?.id : undefined) ??
      (q.cloCode?.trim()
        ? clos.find(
            (c) => (c.cloCode ?? '').trim().toLowerCase() === q.cloCode!.trim().toLowerCase(),
          )?.id
        : undefined) ??
      '',
    bloomLevel: q.bloomLevel,
    rubric: structuredClone(q.rubric),
  }
}
export function initialSlots(
  blueprint: ExamBlueprint,
  clos: CourseClo[],
  paper?: ExamPaper,
  officialBlueprint?: OfficialBlueprintDto | null,
): QuestionSlot[] {
  const pool = [...(paper?.questions ?? [])].sort((a, b) => a.orderIndex - b.orderIndex)
  if (officialBlueprint?.sections && officialBlueprint.sections.length > 0) {
    const orderedSections = [...officialBlueprint.sections].sort(
      (a, b) => a.orderIndex - b.orderIndex,
    )
    const slotEntries = orderedSections.flatMap((section) =>
      [...section.slots]
        .sort((a, b) => a.slotOrderInSection - b.slotOrderInSection)
        .map((bpSlot) => ({ section, bpSlot })),
    )
    const validSlotIds = new Set(slotEntries.map((entry) => entry.bpSlot.id))
    const matchedByIndex: Array<PaperQuestion | undefined> = Array.from(
      { length: slotEntries.length },
      () => undefined,
    )

    // Phase 1: Match exact structureSlotId first so an empty earlier slot never steals a later slot's saved question
    slotEntries.forEach(({ bpSlot }, entryIndex) => {
      const exactIndex = pool.findIndex((q) => q.structureSlotId === bpSlot.id)
      if (exactIndex >= 0) {
        matchedByIndex[entryIndex] = pool.splice(exactIndex, 1)[0]
      }
    })

    // Phase 2: Fallback only for legacy/unassigned questions whose structureSlotId does not belong to any blueprint slot
    slotEntries.forEach(({ bpSlot }, entryIndex) => {
      if (matchedByIndex[entryIndex]) return
      const isEligibleLegacy = (q: PaperQuestion) =>
        !q.structureSlotId || !validSlotIds.has(q.structureSlotId)

      let matchIndex = pool.findIndex(
        (q) =>
          isEligibleLegacy(q) &&
          q.difficulty === bpSlot.difficulty &&
          (!q.questionTypeId || q.questionTypeId === bpSlot.questionTypeId) &&
          (!bpSlot.cloId || !q.cloId || q.cloId === bpSlot.cloId) &&
          (!bpSlot.bloomLevel || q.bloomLevel === bpSlot.bloomLevel),
      )
      if (matchIndex < 0) {
        matchIndex = pool.findIndex(
          (q) =>
            isEligibleLegacy(q) &&
            q.difficulty === bpSlot.difficulty &&
            (!q.questionTypeId || q.questionTypeId === bpSlot.questionTypeId) &&
            (!bpSlot.cloId || !q.cloId || q.cloId === bpSlot.cloId),
        )
      }
      if (matchIndex < 0) {
        matchIndex = pool.findIndex(
          (q) =>
            isEligibleLegacy(q) &&
            q.difficulty === bpSlot.difficulty &&
            (!q.questionTypeId || q.questionTypeId === bpSlot.questionTypeId),
        )
      }
      if (matchIndex < 0) {
        matchIndex = pool.findIndex(
          (q) => isEligibleLegacy(q) && q.difficulty === bpSlot.difficulty,
        )
      }
      if (matchIndex >= 0) {
        matchedByIndex[entryIndex] = pool.splice(matchIndex, 1)[0]
      }
    })

    const isEnglish = isEnglishCourseCode(
      officialBlueprint.courseCode,
      officialBlueprint.academicProgramCode,
    )
    return slotEntries.map(({ section, bpSlot }, entryIndex) => {
      const matched = matchedByIndex[entryIndex]
      const fallbackCloId = bpSlot.cloId ?? clos[0]?.id ?? ''
      const slotBloomLevel = bpSlot.bloomLevel ?? null
      const slotArchetype = bpSlot.archetypeCode
        ? normalizeQuestionArchetype(bpSlot.archetypeCode)
        : undefined
      const seededItems = (bpSlot.minSubItems ?? 0) > 0 ? initialSlotItems(bpSlot) : []
      const effectiveBlueprintRubric =
        slotArchetype !== 'ORAL_CLOZE_READ_ALOUD'
          ? (bpSlot.rubric ?? section.rubric ?? null)
          : null
      const seededEmpty = emptyQuestion(fallbackCloId, {
        isEnglishCourse: isEnglish,
        archetypeCode: slotArchetype,
      })
      return {
        difficulty: bpSlot.difficulty,
        question: matched
          ? savedQuestion(matched)
          : {
              ...seededEmpty,
              bloomLevel: resolveSlotBloomLevel(slotBloomLevel),
              questionTypeId: bpSlot.questionTypeId,
              archetypeCode: slotArchetype,
              items: seededItems,
              ...(effectiveBlueprintRubric
                ? {
                    rubric: blueprintRubricToDraft(effectiveBlueprintRubric, resolveSlotBloomLevel(slotBloomLevel)),
                    hasBlueprintRubric: true,
                  }
                : {}),
            },
        step: 1 as const,
        structureSlotId: bpSlot.id,
        sectionId: section.id,
        sectionOrderIndex: section.orderIndex,
        sectionTitle: section.title,
        slotOrderInSection: bpSlot.slotOrderInSection,
        questionTypeId: bpSlot.questionTypeId,
        questionTypeName: bpSlot.questionTypeName,
        archetypeCode: slotArchetype,
        gradingMode: bpSlot.gradingMode ?? null,
        targetCloId: bpSlot.cloId,
        targetCloCode: bpSlot.cloCode,
        bloomLevel: slotBloomLevel,
        maxPoints: bpSlot.maxPoints,
        inputMode: bpSlot.inputMode,
        hasFollowUp: bpSlot.hasFollowUp,
        maxFollowUpQuestions: bpSlot.maxFollowUpQuestions,
        durationSeconds: bpSlot.durationSeconds ?? null,
        questionTypeCode: bpSlot.questionTypeCode,
        itemGroups: bpSlot.itemGroups,
        roleplayRules: bpSlot.roleplayRules,
        minSubItems: bpSlot.minSubItems,
        maxSubItems: bpSlot.maxSubItems,
        maxReRecordings: bpSlot.maxReRecordings,
        allowRecordingPlayback: bpSlot.allowRecordingPlayback,
        maxAudioPlays: bpSlot.maxAudioPlays ?? null,
        allowNotepad: bpSlot.allowNotepad,
        keepStimulusVisible: bpSlot.keepStimulusVisible,
        contextSourceSlotId: bpSlot.contextSourceSlotId ?? null,
        contextSourceGlobalOrderIndex: bpSlot.contextSourceGlobalOrderIndex ?? null,
        sectionScoringRuleNotes: section.scoringRuleNotes ?? null,
        sectionAuthoringGuidelineNotes: section.authoringGuidelineNotes ?? null,
        slotScoringRuleNotes: bpSlot.scoringRuleNotes ?? null,
        slotAuthoringGuidelineNotes: bpSlot.authoringGuidelineNotes ?? null,
        hasSlotRubric: Boolean(bpSlot.rubric),
        blueprintRubric: effectiveBlueprintRubric,
      }
    })
  }
  return difficulties.flatMap((d) =>
    Array.from({ length: blueprint[`${d === 'medium' ? 'medium' : d}Count`] }, () => {
      const index = pool.findIndex((q) => q.difficulty === d)
      const matched = index < 0 ? undefined : pool.splice(index, 1)[0]
      const saved = matched ? savedQuestion(matched) : undefined
      return {
        difficulty: d,
        question: saved ?? emptyQuestion(clos[0]?.id),
        step: 1 as const,
        ...(saved?.archetypeCode ? { archetypeCode: saved.archetypeCode } : {}),
        ...(saved?.questionTypeId ? { questionTypeId: saved.questionTypeId } : {}),
        ...(matched?.questionTypeName ? { questionTypeName: matched.questionTypeName } : {}),
      }
    }),
  )
}
export function paperReady(
  paper: ExamPaper,
  blueprint: ExamBlueprint,
  clos: CourseClo[],
  officialBlueprint?: OfficialBlueprintDto | null,
  courseCode?: string | null,
) {
  const isEnglish = isEnglishCourseCode(
    officialBlueprint?.courseCode ?? courseCode,
    officialBlueprint?.academicProgramCode ?? paper.academicProgramCode,
  )
  const effectiveClos = resolveBlueprintActiveClos(clos, blueprint, officialBlueprint)
  const bpSlots =
    officialBlueprint?.sections && officialBlueprint.sections.length > 0
      ? officialBlueprint.sections.flatMap((sec) =>
          sec.slots.map((slot) => ({
            ...slot,
            blueprintRubric:
              slot.archetypeCode !== 'ORAL_CLOZE_READ_ALOUD'
                ? (slot.rubric ?? sec.rubric ?? null)
                : null,
          })),
        )
      : []
  const expectedTotal = bpSlots.length > 0 ? bpSlots.length : blueprint.totalQuestions
  if (
    paper.questions.length !== expectedTotal ||
    new Set(paper.questions.map((q) => q.sourceQuestionId ?? q.questionId)).size !==
      paper.questions.length ||
    (!isEnglish &&
      !difficulties.every(
        (d) => paper.questions.filter((q) => q.difficulty === d).length === blueprint[`${d}Count`],
      ))
  ) {
    return false
  }
  if (bpSlots.length > 0) {
    const slotById = new Map(bpSlots.map((slot) => [slot.id, slot]))
    const coveredSlotIds = new Set<string>()
    return paper.questions.every((q) => {
      const matchedSlot = q.structureSlotId ? slotById.get(q.structureSlotId) : undefined
      if (q.structureSlotId) {
        if (!matchedSlot || coveredSlotIds.has(matchedSlot.id)) return false
        coveredSlotIds.add(matchedSlot.id)
        if (!isEnglish && matchedSlot.difficulty !== q.difficulty) return false
        if (q.questionTypeId && matchedSlot.questionTypeId !== q.questionTypeId) return false
      }
      return (
        Object.keys(
          questionErrors(
            savedQuestion(q),
            effectiveClos,
            matchedSlot?.cloId,
            isEnglish ? null : matchedSlot?.bloomLevel,
            slotToConstraints(matchedSlot),
            { isEnglishCourse: isEnglish },
          ),
        ).length === 0
      )
    })
  }
  return paper.questions.every(
    (q) =>
      Object.keys(
        questionErrors(savedQuestion(q), effectiveClos, undefined, undefined, undefined, {
          isEnglishCourse: isEnglish,
        }),
      ).length === 0,
  )
}
export function slotMatchesQuestion(
  slot: QuestionSlot,
  difficulty: QuestionDifficulty,
  questionTypeId?: string | null,
  cloId?: string | null,
  options?: {
    requireQuestionType?: boolean
    requireClo?: boolean
    requireBloom?: boolean
    requireV4Constraints?: boolean
    ignoreDifficulty?: boolean
  },
  bloomLevel?: BloomLevel | null,
  v4Meta?: {
    itemCount?: number
    hasAudio?: boolean
  },
): boolean {
  const requireQuestionType = options?.requireQuestionType ?? true
  const requireClo = options?.requireClo ?? true
  const requireBloom = options?.requireBloom ?? true
  const requireV4Constraints = options?.requireV4Constraints ?? true
  if (!options?.ignoreDifficulty && slot.difficulty !== difficulty) return false
  if (
    requireQuestionType &&
    slot.questionTypeId &&
    slot.questionTypeId !== (questionTypeId ?? null)
  ) {
    return false
  }
  if (requireClo && slot.targetCloId && slot.targetCloId !== (cloId ?? null)) return false
  if (requireBloom && slot.bloomLevel && slot.bloomLevel !== (bloomLevel ?? null)) return false
  if (requireV4Constraints) {
    if (!slotMatchesAudio(slot, v4Meta?.hasAudio)) return false
    if (!slotMatchesSubItems(slot, v4Meta?.itemCount)) return false
  }
  return true
}

function sortCandidateSlotIndices(
  slots: QuestionSlot[],
  indices: number[],
  itemCloId?: string | null,
  itemBloomLevel?: BloomLevel | null,
): number[] {
  return [...indices].sort((a, b) => {
    const slotA = slots[a]
    const slotB = slots[b]
    const aEmpty = !touched(slotA.question) ? 0 : 1
    const bEmpty = !touched(slotB.question) ? 0 : 1
    if (aEmpty !== bEmpty) return aEmpty - bEmpty
    const aExactClo = slotA.targetCloId && slotA.targetCloId === (itemCloId ?? null) ? 0 : 1
    const bExactClo = slotB.targetCloId && slotB.targetCloId === (itemCloId ?? null) ? 0 : 1
    if (aExactClo !== bExactClo) return aExactClo - bExactClo
    const aExactBloom = slotA.bloomLevel && slotA.bloomLevel === (itemBloomLevel ?? null) ? 0 : 1
    const bExactBloom = slotB.bloomLevel && slotB.bloomLevel === (itemBloomLevel ?? null) ? 0 : 1
    if (aExactBloom !== bExactBloom) return aExactBloom - bExactBloom
    const aPinned = slotA.targetCloId || slotA.bloomLevel ? 0 : 1
    const bPinned = slotB.targetCloId || slotB.bloomLevel ? 0 : 1
    if (aPinned !== bPinned) return aPinned - bPinned
    return a - b
  })
}

function matchBipartite(candidateLists: number[][], slotCount: number): number[] | null {
  const slotOwner = Array<number>(slotCount).fill(-1)
  const itemOrder = candidateLists
    .map((candidates, itemIndex) => ({ itemIndex, degree: candidates.length }))
    .sort((a, b) => a.degree - b.degree || a.itemIndex - b.itemIndex)
    .map((entry) => entry.itemIndex)

  function tryAugment(itemIndex: number, visitedSlots: Set<number>): boolean {
    for (const slotIndex of candidateLists[itemIndex]) {
      if (visitedSlots.has(slotIndex)) continue
      visitedSlots.add(slotIndex)
      const currentOwner = slotOwner[slotIndex]
      if (currentOwner === -1 || tryAugment(currentOwner, visitedSlots)) {
        slotOwner[slotIndex] = itemIndex
        return true
      }
    }
    return false
  }

  for (const itemIndex of itemOrder) {
    if (!tryAugment(itemIndex, new Set<number>())) {
      return null
    }
  }

  const assignment = Array<number>(candidateLists.length).fill(-1)
  slotOwner.forEach((owner, slotIndex) => {
    if (owner >= 0) assignment[owner] = slotIndex
  })
  return assignment
}

export function canFitBankSelection(
  slots: QuestionSlot[],
  items: ReadonlyArray<{
    difficulty: QuestionDifficulty
    questionTypeId?: string | null
    cloId?: string | null
    bloomLevel?: BloomLevel | null
    itemCount?: number
    hasAudio?: boolean
  }>,
  options?: { ignoreDifficulty?: boolean; ignoreBloom?: boolean },
): boolean {
  if (items.length === 0) return true
  if (items.length > slots.length) return false
  const candidateLists = items.map((item) =>
    sortCandidateSlotIndices(
      slots,
      slots
        .map((slot, slotIndex) =>
          slotMatchesQuestion(
            slot,
            item.difficulty,
            item.questionTypeId,
            item.cloId,
            {
              requireQuestionType: true,
              requireClo: true,
              requireBloom: !options?.ignoreBloom,
              requireV4Constraints: true,
              ignoreDifficulty: options?.ignoreDifficulty,
            },
            item.bloomLevel,
            {
              itemCount: item.itemCount,
              hasAudio: item.hasAudio,
            },
          )
            ? slotIndex
            : -1,
        )
        .filter((slotIndex) => slotIndex >= 0),
      item.cloId,
      item.bloomLevel,
    ),
  )
  return matchBipartite(candidateLists, slots.length) !== null
}

export function placementPlan(
  slots: QuestionSlot[],
  incoming: { difficulty: QuestionDifficulty; question: PaperQuestionDraft }[],
  options?: { emptyOnly?: boolean; ignoreDifficulty?: boolean; ignoreBloom?: boolean },
) {
  const emptyOnly = options?.emptyOnly ?? false
  const ignoreDifficulty = options?.ignoreDifficulty ?? false
  const ignoreBloom = options?.ignoreBloom ?? false
  const aiIneligibleArchetypes = new Set([
    'ORAL_REPRODUCTION',
    'ORAL_CLOZE_READ_ALOUD',
    'AI_ROLEPLAY',
    'AUDIO_PROMPT_ORAL',
  ])
  const getCandidates = (
    item: { difficulty: QuestionDifficulty; question: PaperQuestionDraft },
    requireClo: boolean,
    requireBloom: boolean,
  ) => {
    const isAiDraft = item.question.origin === 'ai' && !item.question.questionTypeId
    const itemCount = item.question.items?.length ?? 0
    const hasAudio = Boolean(item.question.hasAudio || item.question.audioObjectKey)
    const matchingIndices = slots
      .map((slot, index) =>
        (!emptyOnly || !touched(slot.question)) &&
        (!isAiDraft || !slot.archetypeCode || !aiIneligibleArchetypes.has(slot.archetypeCode)) &&
        slotMatchesQuestion(
          slot,
          item.difficulty,
          item.question.questionTypeId,
          item.question.cloId,
          {
            requireQuestionType: !isAiDraft,
            requireClo,
            requireBloom,
            requireV4Constraints: true,
            ignoreDifficulty,
          },
          item.question.bloomLevel,
          { itemCount, hasAudio },
        )
          ? index
          : -1,
      )
      .filter((index) => index >= 0)
    return sortCandidateSlotIndices(
      slots,
      matchingIndices,
      item.question.cloId,
      item.question.bloomLevel,
    )
  }

  const strictLists = incoming.map((item) => getCandidates(item, true, !ignoreBloom))
  let assignment = matchBipartite(strictLists, slots.length)

  if (
    !assignment &&
    incoming.some((item) => item.question.origin === 'ai' && !item.question.questionTypeId)
  ) {
    const relaxedLists = incoming.map((item, idx) => {
      const isAiDraft = item.question.origin === 'ai' && !item.question.questionTypeId
      if (!isAiDraft) return strictLists[idx]
      const strict = strictLists[idx]
      const relaxBloom = getCandidates(item, true, false)
      const relaxBoth = getCandidates(item, false, false)
      return [
        ...strict,
        ...relaxBloom.filter((slotIdx) => !strict.includes(slotIdx)),
        ...relaxBoth.filter(
          (slotIdx) => !strict.includes(slotIdx) && !relaxBloom.includes(slotIdx),
        ),
      ]
    })
    assignment = matchBipartite(relaxedLists, slots.length)
  }

  if (!assignment || assignment.some((target) => target < 0)) {
    throw new Error(
      'Số câu đã chọn vượt phân bổ Loại câu hỏi / CLO / Bloom / Độ khó / Số câu con / Audio của Khung đề thi thật.',
    )
  }

  return incoming.map((item, idx) => ({ ...item, target: assignment[idx] }))
}
