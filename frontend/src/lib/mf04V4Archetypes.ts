import type { QuestionArchetype, SlotGradingMode } from '@/types/mf04V3.types'

export type ArchetypeBadgeTone = 'slate' | 'blue' | 'emerald' | 'amber' | 'violet' | 'cyan' | 'rose'

export interface QuestionArchetypeMeta {
  code: QuestionArchetype
  label: string
  shortLabel: string
  description: string
  badgeTone: ArchetypeBadgeTone
  allowedGradingModes: readonly SlotGradingMode[]
  defaultGradingMode: SlotGradingMode
  minSubItemsFloor: number
  defaultMinSubItems: number
  defaultMaxSubItems: number
  maxSubItemsCeiling: number
  requiresContextSource: boolean
  forbidsFollowUp: boolean
  supportsAudioStimulus: boolean
  supportsNotepad: boolean
  supportsKeepStimulusVisible: boolean
  isSimpleStandard: boolean
}

export interface SlotGradingModeMeta {
  code: SlotGradingMode
  label: string
  shortLabel: string
  description: string
  badgeTone: ArchetypeBadgeTone
}

export interface ParsedAuthoringConfig {
  minWords?: number | null
  maxWords?: number | null
}

export const QUESTION_ARCHETYPE_CODES: readonly QuestionArchetype[] = [
  'ORAL_STANDARD',
  'STIMULUS_MULTI_ORAL',
  'TEXT_WRITING',
  'ORAL_CLOZE_READ_ALOUD',
  'ORAL_REPRODUCTION',
  'AUDIO_PROMPT_ORAL',
  'AI_ROLEPLAY',
] as const

export const SLOT_GRADING_MODE_CODES: readonly SlotGradingMode[] = [
  'TRANSCRIPT_RUBRIC',
  'AUDIO_NATIVE_RUBRIC',
  'TEXT_RUBRIC',
  'CROSS_BLOCK_CHECK',
] as const

export const QUESTION_ARCHETYPE_META: Readonly<Record<QuestionArchetype, QuestionArchetypeMeta>> = {
  ORAL_STANDARD: {
    code: 'ORAL_STANDARD',
    label: 'Vấn đáp chuẩn',
    shortLabel: 'Vấn đáp chuẩn',
    description: 'Câu hỏi vấn đáp đơn chuẩn, ghi âm câu trả lời miệng và chấm theo Rubric.',
    badgeTone: 'slate',
    allowedGradingModes: ['TRANSCRIPT_RUBRIC', 'AUDIO_NATIVE_RUBRIC'],
    defaultGradingMode: 'TRANSCRIPT_RUBRIC',
    minSubItemsFloor: 0,
    defaultMinSubItems: 0,
    defaultMaxSubItems: 0,
    maxSubItemsCeiling: 20,
    requiresContextSource: false,
    forbidsFollowUp: false,
    supportsAudioStimulus: false,
    supportsNotepad: false,
    supportsKeepStimulusVisible: false,
    isSimpleStandard: true,
  },
  STIMULUS_MULTI_ORAL: {
    code: 'STIMULUS_MULTI_ORAL',
    label: 'Ngữ liệu & Nhiều câu con',
    shortLabel: 'Ngữ liệu · Đa câu',
    description:
      'Bài đọc, tình huống hoặc file nghe R2 đi kèm bảng nháp và danh sách câu hỏi con trả lời miệng.',
    badgeTone: 'blue',
    allowedGradingModes: ['TRANSCRIPT_RUBRIC', 'AUDIO_NATIVE_RUBRIC'],
    defaultGradingMode: 'TRANSCRIPT_RUBRIC',
    minSubItemsFloor: 1,
    defaultMinSubItems: 1,
    defaultMaxSubItems: 5,
    maxSubItemsCeiling: 20,
    requiresContextSource: false,
    forbidsFollowUp: false,
    supportsAudioStimulus: true,
    supportsNotepad: true,
    supportsKeepStimulusVisible: true,
    isSimpleStandard: false,
  },
  TEXT_WRITING: {
    code: 'TEXT_WRITING',
    label: 'Viết bài luận văn bản',
    shortLabel: 'Viết luận',
    description:
      'Thí sinh gõ bài viết trực tiếp (không cần ghi âm hay lưu audio R2), chấm trực tiếp văn bản theo Rubric.',
    badgeTone: 'emerald',
    allowedGradingModes: ['TEXT_RUBRIC'],
    defaultGradingMode: 'TEXT_RUBRIC',
    minSubItemsFloor: 0,
    defaultMinSubItems: 0,
    defaultMaxSubItems: 0,
    maxSubItemsCeiling: 20,
    requiresContextSource: false,
    forbidsFollowUp: true,
    supportsAudioStimulus: false,
    supportsNotepad: false,
    supportsKeepStimulusVisible: false,
    isSimpleStandard: false,
  },
  ORAL_CLOZE_READ_ALOUD: {
    code: 'ORAL_CLOZE_READ_ALOUD',
    label: 'Đọc to điền khuyết',
    shortLabel: 'Đọc điền khuyết',
    description:
      'Thí sinh đọc to đoạn văn bản có từ khuyết, chấm phát âm và độ chính xác trực tiếp từ âm thanh.',
    badgeTone: 'amber',
    allowedGradingModes: ['AUDIO_NATIVE_RUBRIC', 'TRANSCRIPT_RUBRIC'],
    defaultGradingMode: 'AUDIO_NATIVE_RUBRIC',
    minSubItemsFloor: 0,
    defaultMinSubItems: 0,
    defaultMaxSubItems: 0,
    maxSubItemsCeiling: 20,
    requiresContextSource: false,
    forbidsFollowUp: false,
    supportsAudioStimulus: false,
    supportsNotepad: false,
    supportsKeepStimulusVisible: true,
    isSimpleStandard: false,
  },
  ORAL_REPRODUCTION: {
    code: 'ORAL_REPRODUCTION',
    label: 'Trình bày lại & Đối chiếu',
    shortLabel: 'Đối chiếu chéo',
    description:
      'Ẩn bài làm ở vị trí nguồn phía trước và yêu cầu thí sinh trình bày miệng để AI đối chiếu chéo.',
    badgeTone: 'violet',
    allowedGradingModes: ['CROSS_BLOCK_CHECK'],
    defaultGradingMode: 'CROSS_BLOCK_CHECK',
    minSubItemsFloor: 0,
    defaultMinSubItems: 0,
    defaultMaxSubItems: 0,
    maxSubItemsCeiling: 20,
    requiresContextSource: true,
    forbidsFollowUp: false,
    supportsAudioStimulus: false,
    supportsNotepad: false,
    supportsKeepStimulusVisible: false,
    isSimpleStandard: false,
  },
  AUDIO_PROMPT_ORAL: {
    code: 'AUDIO_PROMPT_ORAL',
    label: 'Nghe câu hỏi & Trả lời miệng',
    shortLabel: 'Nghe hỏi · Trả lời',
    description:
      'Thí sinh nghe từng câu hỏi phát sẵn từ audio TTS và trả lời miệng lần lượt theo từng câu con.',
    badgeTone: 'cyan',
    allowedGradingModes: ['TRANSCRIPT_RUBRIC', 'AUDIO_NATIVE_RUBRIC'],
    defaultGradingMode: 'TRANSCRIPT_RUBRIC',
    minSubItemsFloor: 1,
    defaultMinSubItems: 1,
    defaultMaxSubItems: 5,
    maxSubItemsCeiling: 20,
    requiresContextSource: false,
    forbidsFollowUp: false,
    supportsAudioStimulus: false,
    supportsNotepad: true,
    supportsKeepStimulusVisible: false,
    isSimpleStandard: false,
  },
  AI_ROLEPLAY: {
    code: 'AI_ROLEPLAY',
    label: 'Nhập vai đối thoại AI',
    shortLabel: 'Nhập vai AI',
    description: 'Thí sinh hội thoại nhiều lượt cùng AI theo tình huống đóng vai (Cue Card).',
    badgeTone: 'rose',
    allowedGradingModes: ['TRANSCRIPT_RUBRIC', 'AUDIO_NATIVE_RUBRIC'],
    defaultGradingMode: 'TRANSCRIPT_RUBRIC',
    minSubItemsFloor: 0,
    defaultMinSubItems: 0,
    defaultMaxSubItems: 0,
    maxSubItemsCeiling: 20,
    requiresContextSource: false,
    forbidsFollowUp: false,
    supportsAudioStimulus: false,
    supportsNotepad: false,
    supportsKeepStimulusVisible: true,
    isSimpleStandard: false,
  },
} as const

export const SLOT_GRADING_MODE_META: Readonly<Record<SlotGradingMode, SlotGradingModeMeta>> = {
  TRANSCRIPT_RUBRIC: {
    code: 'TRANSCRIPT_RUBRIC',
    label: 'Bóc băng giọng nói + Rubric',
    shortLabel: 'STT + Rubric',
    description: 'Chuyển giọng nói sang văn bản bằng Whisper rồi chấm theo Barem Rubric 10 điểm.',
    badgeTone: 'blue',
  },
  AUDIO_NATIVE_RUBRIC: {
    code: 'AUDIO_NATIVE_RUBRIC',
    label: 'Nghe trực tiếp âm thanh + Rubric',
    shortLabel: 'Audio trực tiếp',
    description:
      'Chấm trực tiếp tệp ghi âm bằng AI đa phương thức (có dự phòng Whisper nếu quá tải).',
    badgeTone: 'amber',
  },
  TEXT_RUBRIC: {
    code: 'TEXT_RUBRIC',
    label: 'Chấm bài viết trực tiếp + Rubric',
    shortLabel: 'Bài viết + Rubric',
    description: 'Chấm thẳng nội dung bài luận văn bản theo Barem Rubric, không cần Whisper/Audio.',
    badgeTone: 'emerald',
  },
  CROSS_BLOCK_CHECK: {
    code: 'CROSS_BLOCK_CHECK',
    label: 'Đối chiếu chéo với vị trí nguồn',
    shortLabel: 'Đối chiếu chéo',
    description: 'Nạp bài làm của thí sinh tại vị trí nguồn phía trước để AI đối chiếu khi chấm.',
    badgeTone: 'violet',
  },
} as const

export const QUESTION_ARCHETYPE_OPTIONS: readonly QuestionArchetypeMeta[] =
  QUESTION_ARCHETYPE_CODES.map((code) => QUESTION_ARCHETYPE_META[code])

export const SLOT_GRADING_MODE_OPTIONS: readonly SlotGradingModeMeta[] =
  SLOT_GRADING_MODE_CODES.map((code) => SLOT_GRADING_MODE_META[code])

const ARCHETYPE_LOOKUP: Readonly<Record<string, QuestionArchetype>> = {
  ORAL_STANDARD: 'ORAL_STANDARD',
  STIMULUS_MULTI_ORAL: 'STIMULUS_MULTI_ORAL',
  ORAL_CLOZE_READ_ALOUD: 'ORAL_CLOZE_READ_ALOUD',
  TEXT_WRITING: 'TEXT_WRITING',
  ORAL_REPRODUCTION: 'ORAL_REPRODUCTION',
  AI_ROLEPLAY: 'AI_ROLEPLAY',
  AUDIO_PROMPT_ORAL: 'AUDIO_PROMPT_ORAL',
}

const GRADING_MODE_LOOKUP: Readonly<Record<string, SlotGradingMode>> = {
  TRANSCRIPT_RUBRIC: 'TRANSCRIPT_RUBRIC',
  AUDIO_NATIVE_RUBRIC: 'AUDIO_NATIVE_RUBRIC',
  TEXT_RUBRIC: 'TEXT_RUBRIC',
  CROSS_BLOCK_CHECK: 'CROSS_BLOCK_CHECK',
}

export function normalizeQuestionArchetype(
  value: unknown,
  fallback: QuestionArchetype = 'ORAL_STANDARD',
): QuestionArchetype {
  if (typeof value !== 'string') return fallback
  const key = value.trim().toUpperCase()
  return ARCHETYPE_LOOKUP[key] ?? fallback
}

export function normalizeNullableQuestionArchetype(value: unknown): QuestionArchetype | null {
  if (typeof value !== 'string' || !value.trim()) return null
  const key = value.trim().toUpperCase()
  return ARCHETYPE_LOOKUP[key] ?? null
}

export function normalizeSlotGradingMode(
  value: unknown,
  fallbackArchetype: QuestionArchetype = 'ORAL_STANDARD',
): SlotGradingMode {
  if (typeof value === 'string' && value.trim()) {
    const matched = GRADING_MODE_LOOKUP[value.trim().toUpperCase()]
    if (matched) return matched
  }
  return getDefaultGradingMode(fallbackArchetype)
}

export function normalizeNullableSlotGradingMode(value: unknown): SlotGradingMode | null {
  if (typeof value !== 'string' || !value.trim()) return null
  return GRADING_MODE_LOOKUP[value.trim().toUpperCase()] ?? null
}

export function getArchetypeMeta(archetype?: QuestionArchetype | null): QuestionArchetypeMeta {
  return QUESTION_ARCHETYPE_META[archetype ?? 'ORAL_STANDARD'] ?? QUESTION_ARCHETYPE_META.ORAL_STANDARD
}

export function getGradingModeMeta(mode?: SlotGradingMode | null): SlotGradingModeMeta {
  return SLOT_GRADING_MODE_META[mode ?? 'TRANSCRIPT_RUBRIC'] ?? SLOT_GRADING_MODE_META.TRANSCRIPT_RUBRIC
}

export function getDefaultGradingMode(archetype: QuestionArchetype): SlotGradingMode {
  return getArchetypeMeta(archetype).defaultGradingMode
}

export function isGradingModeAllowed(
  archetype: QuestionArchetype,
  mode: SlotGradingMode,
): boolean {
  return getArchetypeMeta(archetype).allowedGradingModes.includes(mode)
}

function roundHalfAwayFromZero2(value: number): number {
  if (!Number.isFinite(value)) return 0
  const sign = value < 0 ? -1 : 1
  const scaled = Math.abs(value) * 100
  return (sign * Math.floor(scaled + 0.5 + 1e-9)) / 100
}

/**
 * Quy đổi trọng số nội bộ (internalWeight) của các câu hỏi con về điểm tối đa của Slot (slotMaxPoints)
 * với độ chính xác 2 chữ số thập phân (MidpointRounding.AwayFromZero).
 */
export function computeSubItemScaledPoints(
  items: ReadonlyArray<{ internalWeight: number }>,
  slotMaxPoints: number,
): number[] {
  if (items.length === 0) return []
  if (!Number.isFinite(slotMaxPoints) || slotMaxPoints <= 0) {
    return items.map(() => 0)
  }

  const weights = items.map((item) =>
    Number.isFinite(item.internalWeight) && item.internalWeight > 0 ? item.internalWeight : 0,
  )
  const totalWeight = weights.reduce((sum, weight) => sum + weight, 0)
  if (totalWeight <= 0) {
    return items.map(() => 0)
  }

  return weights.map((weight) => roundHalfAwayFromZero2((slotMaxPoints * weight) / totalWeight))
}

function readOptionalPositiveInt(value: unknown): number | null | undefined {
  if (value === undefined) return undefined
  if (value === null || value === '') return null
  const num = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(num) || num < 0) return null
  return Math.trunc(num)
}

export function parseAuthoringConfig(json?: string | null): ParsedAuthoringConfig {
  if (!json || !json.trim()) return {}
  try {
    const parsed: unknown = JSON.parse(json)
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      return {}
    }
    const record = parsed as Record<string, unknown>
    const minWords = readOptionalPositiveInt(record.minWords ?? record.MinWords)
    const maxWords = readOptionalPositiveInt(record.maxWords ?? record.MaxWords)
    const result: ParsedAuthoringConfig = {}
    if (minWords !== undefined) result.minWords = minWords
    if (maxWords !== undefined) result.maxWords = maxWords
    return result
  } catch {
    return {}
  }
}

export function countWords(text: string): number {
  const trimmed = text.trim()
  if (!trimmed) return 0
  return trimmed.split(/\s+/).filter(Boolean).length
}

function hasControlCharacters(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i)
    if (code <= 0x1f || (code >= 0x7f && code <= 0x9f)) return true
  }
  return false
}

/**
 * Kiểm duyệt đường dẫn media (audio/image) an toàn cho <audio>/<img>/fetch:
 * - Chặn ký tự điều khiển C0/DEL/C1, backslash, protocol-relative (`//...`), `javascript:`, `data:`, `file:`, `vbscript:`, `ftp:`, `about:`, và credentials nhúng trong URL.
 * - Cho phép đường dẫn cùng origin bắt đầu bằng một dấu `/` đơn khác `'/'` (VD `/api/...`, `/uploads/...`).
 * - Cho phép URL tuyệt đối `https://` / `http://` (giữ nguyên chuỗi ký R2 SigV4).
 * - Cho phép `blob:` CHỈ KHI `options?.allowBlob === true`, phần bên trong là URL `http:`/`https:` hợp lệ cùng origin trang hiện tại.
 */
export function sanitizeSafeMediaUrl(
  rawUrl: string | null | undefined,
  options?: { allowBlob?: boolean },
): string | null {
  if (typeof rawUrl !== 'string') return null
  const trimmed = rawUrl.trim()
  if (!trimmed || hasControlCharacters(trimmed)) return null

  if (trimmed.startsWith('//') || trimmed.startsWith('\\')) return null
  if (trimmed.startsWith('/')) {
    if (trimmed === '/' || trimmed.includes('\\')) {
      return null
    }
    return trimmed
  }

  if (trimmed.includes('\\')) return null

  let parsed: URL
  try {
    parsed = new URL(trimmed)
  } catch {
    return null
  }

  const protocol = parsed.protocol.toLowerCase()
  if (protocol === 'https:' || protocol === 'http:') {
    if (!/^https?:\/\//i.test(trimmed)) return null
    if (!parsed.hostname || parsed.username || parsed.password) return null
    return trimmed
  }
  if (protocol === 'blob:' && options?.allowBlob === true) {
    const innerRaw = trimmed.slice('blob:'.length)
    if (!innerRaw || innerRaw.includes('\\') || !/^https?:\/\//i.test(innerRaw)) {
      return null
    }
    let innerParsed: URL
    try {
      innerParsed = new URL(innerRaw)
    } catch {
      return null
    }
    const innerProtocol = innerParsed.protocol.toLowerCase()
    if (
      (innerProtocol !== 'https:' && innerProtocol !== 'http:') ||
      !innerParsed.hostname ||
      innerParsed.username ||
      innerParsed.password
    ) {
      return null
    }
    if (
      typeof window !== 'undefined' &&
      window.location?.origin &&
      window.location.origin !== 'null' &&
      innerParsed.origin !== window.location.origin
    ) {
      return null
    }
    return trimmed
  }
  return null
}

export interface ResolveEffectiveSubMaxPointsOptions {
  itemWeight?: number | null
  siblingWeights?: ReadonlyArray<number | null | undefined>
  itemIndex?: number
  rawScore?: number | null
  weightedScore?: number | null
  skipScoreHeuristic?: boolean
}

/**
 * Guard dùng chung cho Evidence Panel, Phúc khảo & Lịch sử điểm:
 * Tránh cộng nhân đôi `parentMaxPoints` khi backend/DTO gắn cùng `maxPoints` của Slot cha
 * lên từng câu hỏi con (`itemCount > 1`).
 */
export function resolveEffectiveSubMaxPoints(
  parentMaxPoints: number | null | undefined,
  itemMaxPoints: number | null | undefined,
  itemCount: number,
  options?: ResolveEffectiveSubMaxPointsOptions,
): number | null {
  const validParent =
    typeof parentMaxPoints === 'number' && Number.isFinite(parentMaxPoints) && parentMaxPoints > 0
      ? parentMaxPoints
      : null
  const validItem =
    typeof itemMaxPoints === 'number' && Number.isFinite(itemMaxPoints) && itemMaxPoints > 0
      ? itemMaxPoints
      : null

  if (validParent === null && validItem === null) return null

  const normalizedCount = Number.isFinite(itemCount) ? Math.max(0, Math.trunc(itemCount)) : 0
  if (normalizedCount <= 1) {
    return validItem ?? validParent
  }

  const baseParent = validParent ?? validItem
  if (baseParent === null) return null

  let candidateScaled: number
  if (
    options?.siblingWeights &&
    options.siblingWeights.length === normalizedCount &&
    typeof options.itemIndex === 'number' &&
    options.itemIndex >= 0 &&
    options.itemIndex < normalizedCount
  ) {
    const scaledList = computeSubItemScaledPoints(
      options.siblingWeights.map((weight) => ({
        internalWeight:
          typeof weight === 'number' && Number.isFinite(weight) && weight > 0 ? weight : 1,
      })),
      baseParent,
    )
    candidateScaled = scaledList[options.itemIndex]
  } else {
    candidateScaled = roundHalfAwayFromZero2(baseParent / normalizedCount)
  }

  if (validItem === null) return candidateScaled
  if (validParent === null) return validItem

  const echoedParentMax = Math.abs(validItem - validParent) < 0.001

  if (
    !options?.skipScoreHeuristic &&
    typeof options?.rawScore === 'number' &&
    Number.isFinite(options.rawScore) &&
    options.rawScore > 0 &&
    typeof options?.weightedScore === 'number' &&
    Number.isFinite(options.weightedScore) &&
    options.weightedScore >= 0
  ) {
    const directDiff = Math.abs((options.rawScore * validItem) / 10 - options.weightedScore)
    const scaledDiff = Math.abs((options.rawScore * candidateScaled) / 10 - options.weightedScore)
    if (echoedParentMax) {
      return scaledDiff <= directDiff + 0.0001 ? candidateScaled : validItem
    }
    return scaledDiff + 0.0001 < directDiff ? candidateScaled : validItem
  }

  if (echoedParentMax || validItem > validParent) {
    return candidateScaled
  }
  return validItem
}

export interface SubItemMaxPointsLike {
  examQuestionId?: string
  questionId?: string
  submissionId?: string
  questionItemId?: string | null
  questionItemWeight?: number | null
  maxPoints?: number | null
  effectiveMaxPoints?: number | null
  finalScore?: number | null
  aiScore?: number | null
  score?: number | null
  weightedFinalScore?: number | null
  weightedAiScore?: number | null
  weightedScore?: number | null
  hasFollowUp?: boolean | null
  followUps?: readonly unknown[] | null
}

export type SubItemMaxPointsGroupItem = SubItemMaxPointsLike

function pickMatchedScorePair(item: SubItemMaxPointsLike): {
  rawScore: number | null
  weightedScore: number | null
} {
  const isFiniteNum = (value: unknown): value is number =>
    typeof value === 'number' && Number.isFinite(value)
  if (isFiniteNum(item.finalScore) && isFiniteNum(item.weightedFinalScore)) {
    return { rawScore: item.finalScore, weightedScore: item.weightedFinalScore }
  }
  if (isFiniteNum(item.aiScore) && isFiniteNum(item.weightedAiScore)) {
    return { rawScore: item.aiScore, weightedScore: item.weightedAiScore }
  }
  if (isFiniteNum(item.score) && isFiniteNum(item.weightedScore)) {
    return { rawScore: item.score, weightedScore: item.weightedScore }
  }
  return { rawScore: null, weightedScore: null }
}

function itemHasFollowUps(item: SubItemMaxPointsLike): boolean {
  return (
    item.hasFollowUp === true || (Array.isArray(item.followUps) && item.followUps.length > 0)
  )
}

export function resolveSubItemMaxPointsFromGroup<T extends SubItemMaxPointsLike>(
  item: T | null,
  allItems: readonly T[],
): number | null {
  if (!item) return null
  if (
    typeof item.effectiveMaxPoints === 'number' &&
    Number.isFinite(item.effectiveMaxPoints) &&
    item.effectiveMaxPoints > 0
  ) {
    return roundHalfAwayFromZero2(item.effectiveMaxPoints)
  }
  const itemMax =
    typeof item.maxPoints === 'number' && Number.isFinite(item.maxPoints) && item.maxPoints > 0
      ? item.maxPoints
      : null
  if (itemMax === null) return null
  if (!item.questionItemId) return itemMax

  const groupQuestionId =
    (typeof item.examQuestionId === 'string' && item.examQuestionId.trim()) ||
    (typeof item.questionId === 'string' && item.questionId.trim()) ||
    ''
  if (!groupQuestionId) return itemMax

  const siblings = allItems.filter((candidate) => {
    const candidateGroupId =
      (typeof candidate.examQuestionId === 'string' && candidate.examQuestionId.trim()) ||
      (typeof candidate.questionId === 'string' && candidate.questionId.trim()) ||
      ''
    return candidateGroupId === groupQuestionId && Boolean(candidate.questionItemId)
  })

  const { rawScore, weightedScore } = pickMatchedScorePair(item)
  const hasFollowUp = itemHasFollowUps(item)

  if (siblings.length <= 1) {
    if (
      !hasFollowUp &&
      rawScore !== null &&
      rawScore > 0 &&
      weightedScore !== null &&
      weightedScore >= 0
    ) {
      const inferredMax = roundHalfAwayFromZero2((weightedScore * 10) / rawScore)
      if (inferredMax > 0 && inferredMax < itemMax - 0.05) {
        return inferredMax
      }
    }
    return itemMax
  }

  const itemIndex = siblings.findIndex((candidate) =>
    item.submissionId && candidate.submissionId
      ? candidate.submissionId === item.submissionId
      : candidate.questionItemId === item.questionItemId,
  )
  if (itemIndex < 0) return itemMax

  const sameMaxAcrossSiblings = siblings.every(
    (candidate) => candidate.maxPoints != null && Math.abs(candidate.maxPoints - itemMax) < 0.001,
  )
  const anyFollowUp = hasFollowUp || siblings.some(itemHasFollowUps)
  const parentMax = sameMaxAcrossSiblings
    ? itemMax
    : siblings.reduce(
        (sum, candidate) =>
          sum + (typeof candidate.maxPoints === 'number' ? candidate.maxPoints : 0),
        0,
      )

  return resolveEffectiveSubMaxPoints(parentMax, itemMax, siblings.length, {
    itemWeight: item.questionItemWeight,
    siblingWeights: siblings.map((candidate) => candidate.questionItemWeight ?? 1),
    itemIndex,
    rawScore,
    weightedScore,
    skipScoreHeuristic: sameMaxAcrossSiblings && anyFollowUp,
  })
}
