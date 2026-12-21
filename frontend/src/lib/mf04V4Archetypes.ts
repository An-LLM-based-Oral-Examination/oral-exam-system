import type { QuestionArchetype, SlotGradingMode } from '@/types/mf04V3.types'

export type ArchetypeBadgeTone = 'slate' | 'blue' | 'emerald' | 'amber' | 'violet' | 'cyan' | 'rose'

export interface QuestionArchetypeMeta {
  code: QuestionArchetype
  label: string
  shortLabel: string
  description: string
  kioskBehaviorSummary: string
  badgeTone: ArchetypeBadgeTone
  allowedGradingModes: readonly SlotGradingMode[]
  defaultGradingMode: SlotGradingMode
  minSubItemsFloor: number
  defaultMinSubItems: number
  defaultMaxSubItems: number
  maxSubItemsCeiling: number
  supportsSubItems: boolean
  supportsFollowUp: boolean
  requiresContextSource: boolean
  forbidsFollowUp: boolean
  mandatoryVoiceOnly: boolean
  supportsAudioStimulus: boolean
  supportsNotepad: boolean
  supportsKeepStimulusVisible: boolean
  defaultKeepStimulusVisible: boolean
  isSimpleStandard: boolean
}

export const ARCHETYPE_BADGE_CLASSES: Readonly<Record<ArchetypeBadgeTone, string>> = {
  slate:
    'inline-flex items-center rounded-full border border-[#CBD8E6] bg-[#F4F7FA] px-2.5 py-0.5 text-xs font-semibold text-[#1E3A5F]',
  blue:
    'inline-flex items-center rounded-full border border-[#9EB7D2] bg-[#E7F3FB] px-2.5 py-0.5 text-xs font-semibold text-[#1C4D8D]',
  emerald:
    'inline-flex items-center rounded-full border border-[#a9dfc7] bg-[#eaf8f1] px-2.5 py-0.5 text-xs font-semibold text-[#14765e]',
  amber:
    'inline-flex items-center rounded-full border border-[#efd092] bg-[#fff7e6] px-2.5 py-0.5 text-xs font-semibold text-[#94600e]',
  violet:
    'inline-flex items-center rounded-full border border-[#cfc0ef] bg-[#f2edfc] px-2.5 py-0.5 text-xs font-semibold text-[#5b34a6]',
  cyan:
    'inline-flex items-center rounded-full border border-[#99d8e6] bg-[#ebf9fc] px-2.5 py-0.5 text-xs font-semibold text-[#0e6b7e]',
  rose:
    'inline-flex items-center rounded-full border border-[#f3bdc9] bg-[#fff1f3] px-2.5 py-0.5 text-xs font-semibold text-[#9f1239]',
}

export const ARCHETYPE_ACCENT_BORDER_CLASSES: Readonly<Record<ArchetypeBadgeTone, string>> = {
  slate: 'border-l-[#64748B]',
  blue: 'border-l-[#1C4D8D]',
  emerald: 'border-l-[#14765e]',
  amber: 'border-l-[#d97706]',
  violet: 'border-l-[#6d28d9]',
  cyan: 'border-l-[#0e7490]',
  rose: 'border-l-[#be123c]',
}

export const ARCHETYPE_DOT_CLASSES: Readonly<Record<ArchetypeBadgeTone, string>> = {
  slate: 'bg-[#64748B]',
  blue: 'bg-[#1C4D8D]',
  emerald: 'bg-[#14765e]',
  amber: 'bg-[#d97706]',
  violet: 'bg-[#6d28d9]',
  cyan: 'bg-[#0e7490]',
  rose: 'bg-[#be123c]',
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
  prepSeconds?: number | null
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
    kioskBehaviorSummary:
      'Ghi âm vấn đáp trực tiếp · Hỏi đáp đơn lẻ theo Rubric 10 điểm (hỗ trợ câu hỏi phụ nếu bật).',
    badgeTone: 'slate',
    allowedGradingModes: ['TRANSCRIPT_RUBRIC', 'AUDIO_NATIVE_RUBRIC'],
    defaultGradingMode: 'TRANSCRIPT_RUBRIC',
    minSubItemsFloor: 0,
    defaultMinSubItems: 0,
    defaultMaxSubItems: 0,
    maxSubItemsCeiling: 20,
    supportsSubItems: false,
    supportsFollowUp: true,
    requiresContextSource: false,
    forbidsFollowUp: false,
    mandatoryVoiceOnly: false,
    supportsAudioStimulus: false,
    supportsNotepad: false,
    supportsKeepStimulusVisible: false,
    defaultKeepStimulusVisible: true,
    isSimpleStandard: true,
  },
  STIMULUS_MULTI_ORAL: {
    code: 'STIMULUS_MULTI_ORAL',
    label: 'Ngữ liệu & Nhiều câu con',
    shortLabel: 'Ngữ liệu · Đa câu',
    description:
      'Bài đọc, tình huống hoặc file nghe R2 đi kèm bảng nháp và danh sách câu hỏi con trả lời miệng.',
    kioskBehaviorSummary:
      'Hiển thị ngữ liệu chung (bài đọc / file nghe R2) kèm chuỗi câu con trả lời miệng; khóa chế độ Chỉ ghi âm (không sửa transcript) khi chấm Audio trực tiếp.',
    badgeTone: 'blue',
    allowedGradingModes: ['AUDIO_NATIVE_RUBRIC', 'TRANSCRIPT_RUBRIC'],
    defaultGradingMode: 'TRANSCRIPT_RUBRIC',
    minSubItemsFloor: 1,
    defaultMinSubItems: 1,
    defaultMaxSubItems: 5,
    maxSubItemsCeiling: 20,
    supportsSubItems: true,
    supportsFollowUp: false,
    requiresContextSource: false,
    forbidsFollowUp: false,
    mandatoryVoiceOnly: false,
    supportsAudioStimulus: true,
    supportsNotepad: true,
    supportsKeepStimulusVisible: true,
    defaultKeepStimulusVisible: true,
    isSimpleStandard: false,
  },
  TEXT_WRITING: {
    code: 'TEXT_WRITING',
    label: 'Viết bài luận văn bản',
    shortLabel: 'Viết luận',
    description:
      'Thí sinh gõ bài viết trực tiếp (không cần ghi âm hay lưu audio R2), chấm trực tiếp văn bản theo Rubric.',
    kioskBehaviorSummary:
      'Gõ bài viết văn bản (không ghi âm, không câu hỏi phụ) · Tự động lưu nháp · Chấm thẳng theo Rubric Writing.',
    badgeTone: 'emerald',
    allowedGradingModes: ['TEXT_RUBRIC'],
    defaultGradingMode: 'TEXT_RUBRIC',
    minSubItemsFloor: 0,
    defaultMinSubItems: 0,
    defaultMaxSubItems: 0,
    maxSubItemsCeiling: 20,
    supportsSubItems: false,
    supportsFollowUp: false,
    requiresContextSource: false,
    forbidsFollowUp: true,
    mandatoryVoiceOnly: false,
    supportsAudioStimulus: false,
    supportsNotepad: false,
    supportsKeepStimulusVisible: false,
    defaultKeepStimulusVisible: true,
    isSimpleStandard: false,
  },
  ORAL_CLOZE_READ_ALOUD: {
    code: 'ORAL_CLOZE_READ_ALOUD',
    label: 'Đọc to điền khuyết',
    shortLabel: 'Đọc điền khuyết',
    description:
      'Thí sinh đọc từng từ và ghi âm riêng. Đề cũ không có từ riêng vẫn dùng đoạn văn điền khuyết.',
    kioskBehaviorSummary:
      'Mỗi từ có một bản ghi riêng. Không sửa bản nhận dạng hoặc sinh câu hỏi phụ.',
    badgeTone: 'amber',
    allowedGradingModes: ['AUDIO_NATIVE_RUBRIC'],
    defaultGradingMode: 'AUDIO_NATIVE_RUBRIC',
    minSubItemsFloor: 0,
    defaultMinSubItems: 1,
    defaultMaxSubItems: 1,
    maxSubItemsCeiling: 20,
    supportsSubItems: true,
    supportsFollowUp: false,
    requiresContextSource: false,
    forbidsFollowUp: true,
    mandatoryVoiceOnly: true,
    supportsAudioStimulus: false,
    supportsNotepad: false,
    supportsKeepStimulusVisible: false,
    defaultKeepStimulusVisible: true,
    isSimpleStandard: false,
  },
  ORAL_REPRODUCTION: {
    code: 'ORAL_REPRODUCTION',
    label: 'Trình bày lại & Đối chiếu',
    shortLabel: 'Đối chiếu chéo',
    description:
      'Ẩn bài làm ở vị trí nguồn phía trước và yêu cầu thí sinh trình bày miệng để AI đối chiếu chéo.',
    kioskBehaviorSummary:
      'Bắt buộc ghi âm trực tiếp (không sửa transcript, không câu hỏi phụ) · Tự động ẩn bài viết nguồn · AI đối chiếu liên phần kèm âm thanh gốc.',
    badgeTone: 'violet',
    allowedGradingModes: ['CROSS_BLOCK_CHECK'],
    defaultGradingMode: 'CROSS_BLOCK_CHECK',
    minSubItemsFloor: 0,
    defaultMinSubItems: 0,
    defaultMaxSubItems: 0,
    maxSubItemsCeiling: 20,
    supportsSubItems: false,
    supportsFollowUp: false,
    requiresContextSource: true,
    forbidsFollowUp: true,
    mandatoryVoiceOnly: true,
    supportsAudioStimulus: false,
    supportsNotepad: false,
    supportsKeepStimulusVisible: false,
    defaultKeepStimulusVisible: false,
    isSimpleStandard: false,
  },
  AUDIO_PROMPT_ORAL: {
    code: 'AUDIO_PROMPT_ORAL',
    label: 'Nghe câu hỏi & Trả lời miệng',
    shortLabel: 'Nghe hỏi · Trả lời',
    description:
      'Thí sinh nghe từng câu hỏi phát sẵn từ audio TTS và trả lời miệng lần lượt theo từng câu con.',
    kioskBehaviorSummary:
      'Bắt buộc ghi âm trực tiếp (không sửa transcript, không câu hỏi phụ) · Ẩn đề chữ, chỉ phát từng clip câu hỏi · Mặc định chấm âm thanh trực tiếp.',
    badgeTone: 'cyan',
    allowedGradingModes: ['AUDIO_NATIVE_RUBRIC', 'TRANSCRIPT_RUBRIC'],
    defaultGradingMode: 'AUDIO_NATIVE_RUBRIC',
    minSubItemsFloor: 1,
    defaultMinSubItems: 1,
    defaultMaxSubItems: 5,
    maxSubItemsCeiling: 20,
    supportsSubItems: true,
    supportsFollowUp: false,
    requiresContextSource: false,
    forbidsFollowUp: true,
    mandatoryVoiceOnly: true,
    supportsAudioStimulus: false,
    supportsNotepad: true,
    supportsKeepStimulusVisible: false,
    defaultKeepStimulusVisible: false,
    isSimpleStandard: false,
  },
  AI_ROLEPLAY: {
    code: 'AI_ROLEPLAY',
    label: 'Nhập vai đối thoại AI',
    shortLabel: 'Nhập vai AI',
    description: 'Thí sinh hội thoại nhiều lượt cùng AI theo tình huống đóng vai (Cue Card).',
    kioskBehaviorSummary:
      'Bắt buộc ghi âm trực tiếp (không sửa transcript) · Thẻ 2 vai & gợi ý · Hỗ trợ lượt hỏi đáp đóng vai cùng AI.',
    badgeTone: 'rose',
    allowedGradingModes: ['AUDIO_NATIVE_RUBRIC', 'TRANSCRIPT_RUBRIC'],
    defaultGradingMode: 'AUDIO_NATIVE_RUBRIC',
    minSubItemsFloor: 0,
    defaultMinSubItems: 0,
    defaultMaxSubItems: 0,
    maxSubItemsCeiling: 20,
    supportsSubItems: false,
    supportsFollowUp: true,
    requiresContextSource: false,
    forbidsFollowUp: false,
    mandatoryVoiceOnly: true,
    supportsAudioStimulus: false,
    supportsNotepad: false,
    supportsKeepStimulusVisible: true,
    defaultKeepStimulusVisible: true,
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
      'Chấm trực tiếp tệp ghi âm bằng AI đa phương thức (phát âm, trôi chảy, ngữ điệu; có dự phòng Whisper nếu quá tải).',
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
    description:
      'Nạp bài viết nguồn phía trước và đính kèm tệp âm thanh bài nói để AI đối chiếu tính trung thực song song chấm phát âm/trôi chảy.',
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

export function inferQuestionArchetype(options: {
  archetypeCode?: unknown
  questionTypeCode?: string | null
  itemGroups?: ReadonlyArray<{ passageCount?: number | null }> | null
  gradingMode?: unknown
}): QuestionArchetype {
  const explicit = normalizeNullableQuestionArchetype(options.archetypeCode)
  if (explicit) return explicit

  const normalizedTypeCode = options.questionTypeCode?.trim().toUpperCase() ?? ''
  if (normalizedTypeCode === 'READ_ALOUD_CLOZE') return 'ORAL_CLOZE_READ_ALOUD'
  if (
    normalizedTypeCode === 'READING_MULTI_ORAL' ||
    normalizedTypeCode === 'LISTENING_SPEAKING' ||
    normalizedTypeCode === 'CUE_CARD_MULTI'
  ) {
    return 'STIMULUS_MULTI_ORAL'
  }
  if (normalizedTypeCode === 'AUDIO_QA') return 'AUDIO_PROMPT_ORAL'
  if (
    normalizedTypeCode === 'WRITING' ||
    normalizedTypeCode === 'TEXT_WRITING' ||
    normalizedTypeCode === 'ESSAY'
  ) {
    return 'TEXT_WRITING'
  }
  if (
    normalizedTypeCode === 'REPRODUCTION' ||
    normalizedTypeCode === 'ORAL_REPRODUCTION'
  ) {
    return 'ORAL_REPRODUCTION'
  }
  if (normalizedTypeCode === 'ROLEPLAY' || normalizedTypeCode === 'AI_ROLEPLAY') {
    return 'AI_ROLEPLAY'
  }

  if (Array.isArray(options.itemGroups) && options.itemGroups.length > 0) {
    return options.itemGroups.some((g) => g?.passageCount != null)
      ? 'ORAL_CLOZE_READ_ALOUD'
      : 'STIMULUS_MULTI_ORAL'
  }

  const normalizedGradingMode = normalizeNullableSlotGradingMode(options.gradingMode)
  if (normalizedGradingMode === 'TEXT_RUBRIC') return 'TEXT_WRITING'
  if (normalizedGradingMode === 'CROSS_BLOCK_CHECK') return 'ORAL_REPRODUCTION'

  return 'ORAL_STANDARD'
}

export function isEnglishCourseCode(
  courseCode?: string | null,
  academicProgramCode?: string | null,
): boolean {
  if (
    academicProgramCode &&
    /^(?:ENT|PEN|ENG)(?:$|[_-]|\d{3}(?!\d))/i.test(academicProgramCode.trim())
  ) {
    return true
  }
  if (!courseCode) return false
  return /^(?:ENT|PEN|ENG)(?:$|[_-]|\d{3}(?!\d))/i.test(courseCode.trim())
}

const ENGLISH_AUDIO_NATIVE_STIMULUS_CODES = new Set([
  'READING_MULTI_ORAL',
  'LISTENING_SPEAKING',
  'CUE_CARD_MULTI',
])

export function getDefaultGradingModeForQuestionType(
  archetype: QuestionArchetype,
  questionTypeCode?: string | null,
  courseCode?: string | null,
  academicProgramCode?: string | null,
): SlotGradingMode {
  if (archetype === 'TEXT_WRITING') return 'TEXT_RUBRIC'
  if (archetype === 'ORAL_REPRODUCTION') return 'CROSS_BLOCK_CHECK'
  if (
    archetype === 'ORAL_CLOZE_READ_ALOUD' ||
    archetype === 'AI_ROLEPLAY' ||
    archetype === 'AUDIO_PROMPT_ORAL'
  ) {
    return 'AUDIO_NATIVE_RUBRIC'
  }
  if (archetype === 'STIMULUS_MULTI_ORAL') {
    const normalizedCode = questionTypeCode?.trim().toUpperCase() ?? ''
    if (
      ENGLISH_AUDIO_NATIVE_STIMULUS_CODES.has(normalizedCode) ||
      isEnglishCourseCode(courseCode, academicProgramCode)
    ) {
      return 'AUDIO_NATIVE_RUBRIC'
    }
  }
  return getDefaultGradingMode(archetype)
}

export function requiresMandatoryVoiceOnly(
  archetype: QuestionArchetype,
  gradingMode: SlotGradingMode,
): boolean {
  return getArchetypeMeta(archetype).mandatoryVoiceOnly || gradingMode === 'AUDIO_NATIVE_RUBRIC'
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
    const prepSeconds = readOptionalPositiveInt(
      record.prepSeconds ?? record.PrepSeconds ?? record.prep_seconds,
    )
    const result: ParsedAuthoringConfig = {}
    if (minWords !== undefined) result.minWords = minWords
    if (maxWords !== undefined) result.maxWords = maxWords
    if (prepSeconds !== undefined) result.prepSeconds = prepSeconds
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
