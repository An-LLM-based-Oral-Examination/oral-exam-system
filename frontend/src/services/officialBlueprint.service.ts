import apiClient from './api.client'
import {
  field,
  isRecord,
  readBoolean,
  readNullableNumber,
  readNullableString,
  readNumber,
  readString,
  requiredString,
  requireRecord,
  unwrapPayload,
} from './mf04.response'
import { inferQuestionArchetype, normalizeSlotGradingMode } from '@/lib/mf04V4Archetypes'
import type {
  BlueprintInputMode,
  BlueprintRubricCriterionDto,
  BlueprintRubricDto,
  OfficialBlueprintDto,
  OfficialBlueprintResponse,
  OfficialBlueprintSectionDto,
  OfficialBlueprintSlotDto,
  OfficialBlueprintVersionSummaryDto,
  RubricBandDescriptor,
  SaveOfficialBlueprintRequest,
  SaveOfficialBlueprintResponse,
} from '@/types/mf04V3.types'
import type { BloomLevel, QuestionDifficulty } from '@/types/rubric.types'

const BLOOM_LEVEL_MAP: Record<string, BloomLevel> = {
  remember: 'Remember',
  understand: 'Understand',
  apply: 'Apply',
  analyze: 'Analyze',
  evaluate: 'Evaluate',
  create: 'Create',
}

const DIFFICULTY_MAP: Record<string, QuestionDifficulty> = {
  easy: 'easy',
  medium: 'medium',
  hard: 'hard',
}

function normalizeBloomLevel(value: unknown): BloomLevel | null {
  if (typeof value !== 'string') return null
  const normalized = value.trim().toLowerCase()
  return normalized ? (BLOOM_LEVEL_MAP[normalized] ?? null) : null
}

function normalizeDifficulty(value: unknown): QuestionDifficulty {
  if (typeof value !== 'string') return 'medium'
  return DIFFICULTY_MAP[value.trim().toLowerCase()] ?? 'medium'
}

function normalizeInputMode(value: unknown): BlueprintInputMode {
  if (typeof value === 'string' && value.trim().toLowerCase() === 'voiceonly') {
    return 'VoiceOnly'
  }
  return 'VoiceWithTranscriptEdit'
}

function normalizeBandDescriptors(value: unknown): RubricBandDescriptor[] | null {
  if (!Array.isArray(value) || value.length === 0) return null
  const result: RubricBandDescriptor[] = []
  for (const item of value) {
    if (!isRecord(item)) continue
    const band = readString(item, 'band')?.trim()
    const descriptor = readString(item, 'descriptor')?.trim()
    if (band && descriptor) {
      result.push({ band, descriptor })
    }
  }
  return result.length > 0 ? result : null
}

function normalizeBlueprintRubric(value: unknown): BlueprintRubricDto | null {
  if (!isRecord(value)) return null
  const rawCriteria = field(value, 'criteria')
  if (!Array.isArray(rawCriteria) || rawCriteria.length === 0) return null
  const criteria: BlueprintRubricCriterionDto[] = rawCriteria
    .filter(isRecord)
    .map((item, idx) => ({
      id: readNullableString(item, 'id'),
      criterionName: readString(item, 'criterionName') ?? '',
      description: readNullableString(item, 'description'),
      maxScore: readNumber(item, 'maxScore') ?? 0,
      weight: readNumber(item, 'weight') ?? 0,
      bloomLevel: normalizeBloomLevel(readString(item, 'bloomLevel')),
      orderIndex: readNumber(item, 'orderIndex') ?? idx + 1,
      bandDescriptors: normalizeBandDescriptors(field(item, 'bandDescriptors')),
    }))
    .sort((a, b) => a.orderIndex - b.orderIndex)
  if (criteria.length === 0) return null
  return {
    id: readNullableString(value, 'id'),
    name: readString(value, 'name') ?? '',
    description: readNullableString(value, 'description'),
    totalMaxScore: readNumber(value, 'totalMaxScore') ?? 10,
    criteria,
  }
}

function readResponseMode(value: unknown) {
  if (value == null) return null
  if (value === 'TEXT_ONLY' || value === 'AUDIO_ONLY' || value === 'AUDIO_AND_TEXT') return value
  throw new Error('Không nhận diện được chế độ phản hồi của AI trong khung đề.')
}

function normalizeBlueprintSlot(value: unknown): OfficialBlueprintSlotDto {
  const record = requireRecord(value, 'Dữ liệu vị trí câu hỏi trong khung đề không hợp lệ.')
  const rawItemGroups = Array.isArray(record.itemGroups) ? record.itemGroups : null
  const questionTypeCode = readNullableString(record, 'questionTypeCode')
  const archetypeCode = inferQuestionArchetype({
    archetypeCode: field(record, 'archetypeCode'),
    questionTypeCode,
    itemGroups: rawItemGroups as ReadonlyArray<{ passageCount?: number | null }> | null,
    gradingMode: field(record, 'gradingMode'),
  })
  const gradingMode = normalizeSlotGradingMode(field(record, 'gradingMode'), archetypeCode)
  return {
    id: requiredString(record, 'id', 'Vị trí câu hỏi trong khung đề thiếu mã định danh.'),
    sectionId: readString(record, 'sectionId') ?? '',
    slotOrderInSection: readNumber(record, 'slotOrderInSection') ?? 1,
    globalOrderIndex: readNumber(record, 'globalOrderIndex') ?? 1,
    questionTypeId: requiredString(
      record,
      'questionTypeId',
      'Vị trí câu hỏi trong khung đề thiếu loại câu hỏi.',
    ),
    questionTypeCode: readNullableString(record, 'questionTypeCode'),
    itemGroups: Array.isArray(record.itemGroups)
      ? record.itemGroups.map((group) => ({
          code: String(group.code),
          passageCount: group.passageCount == null ? undefined : Number(group.passageCount),
          label: String(group.label),
          count: Number(group.count),
          weight: Number(group.weight),
          missingEndingScorePercent:
            group.missingEndingScorePercent == null
              ? undefined
              : Number(group.missingEndingScorePercent),
          fullCreditAccuracyThreshold:
            group.fullCreditAccuracyThreshold == null
              ? undefined
              : Number(group.fullCreditAccuracyThreshold),
          autoApproveClearMatches:
            typeof group.autoApproveClearMatches === 'boolean'
              ? group.autoApproveClearMatches
              : undefined,
        }))
      : null,
    roleplayRules:
      record.roleplayRules && typeof record.roleplayRules === 'object'
        ? {
            minCues: readNumber(record.roleplayRules as Record<string, unknown>, 'minCues') ?? 0,
            maxCues: readNumber(record.roleplayRules as Record<string, unknown>, 'maxCues') ?? 10,
            responseMode: readResponseMode(field(record.roleplayRules as Record<string, unknown>, 'responseMode')),
          }
        : null,
    questionTypeName: readString(record, 'questionTypeName') ?? '',
    archetypeCode,
    cloId: readNullableString(record, 'cloId'),
    cloCode: readNullableString(record, 'cloCode'),
    difficulty: normalizeDifficulty(readString(record, 'difficulty')),
    bloomLevel: normalizeBloomLevel(readString(record, 'bloomLevel')),
    maxPoints: readNumber(record, 'maxPoints') ?? 0,
    inputMode: normalizeInputMode(readString(record, 'inputMode')),
    transcriptBufferSeconds: readNullableNumber(record, 'transcriptBufferSeconds'),
    hasFollowUp: readBoolean(record, 'hasFollowUp') ?? false,
    maxFollowUpQuestions: readNumber(record, 'maxFollowUpQuestions') ?? 0,
    durationSeconds: readNullableNumber(record, 'durationSeconds'),
    prepSeconds: readNullableNumber(record, 'prepSeconds'),
    minSubItems: readNumber(record, 'minSubItems') ?? 0,
    maxSubItems: readNumber(record, 'maxSubItems') ?? 0,
    contextSourceSlotId: readNullableString(record, 'contextSourceSlotId'),
    contextSourceGlobalOrderIndex: readNullableNumber(record, 'contextSourceGlobalOrderIndex'),
    gradingMode,
    maxAudioPlays: readNullableNumber(record, 'maxAudioPlays'),
    maxReRecordings:
      readNumber(record, 'maxReRecordings') ??
      (archetypeCode === 'TEXT_WRITING' || archetypeCode === 'AI_ROLEPLAY' ? 0 : 1),
    allowRecordingPlayback: readBoolean(record, 'allowRecordingPlayback') ?? true,
    allowNotepad: readBoolean(record, 'allowNotepad') ?? false,
    keepStimulusVisible: readBoolean(record, 'keepStimulusVisible') ?? true,
    scoringRuleNotes: readNullableString(record, 'scoringRuleNotes'),
    authoringGuidelineNotes: readNullableString(record, 'authoringGuidelineNotes'),
    rubric: normalizeBlueprintRubric(field(record, 'rubric')),
  }
}

function normalizeBlueprintSection(value: unknown): OfficialBlueprintSectionDto {
  const record = requireRecord(value, 'Dữ liệu Phần thi trong khung đề không hợp lệ.')
  const rawSlots = field(record, 'slots')
  const hasStrictSlotTimers = readBoolean(record, 'hasStrictSlotTimers') ?? false
  const allowSlotCarryOver = hasStrictSlotTimers
    ? (readBoolean(record, 'allowSlotCarryOver') ?? false)
    : false
  return {
    id: requiredString(record, 'id', 'Phần thi trong khung đề thiếu mã định danh.'),
    orderIndex: readNumber(record, 'orderIndex') ?? 1,
    title: readString(record, 'title') ?? 'Phần thi',
    description: readNullableString(record, 'description'),
    durationMinutes: readNumber(record, 'durationMinutes') ?? 0,
    hasStrictSlotTimers,
    allowSlotCarryOver,
    scoringRuleNotes: readNullableString(record, 'scoringRuleNotes'),
    authoringGuidelineNotes: readNullableString(record, 'authoringGuidelineNotes'),
    rubric: normalizeBlueprintRubric(field(record, 'rubric')),
    slots: Array.isArray(rawSlots)
      ? rawSlots
          .map(normalizeBlueprintSlot)
          .sort((a, b) => a.slotOrderInSection - b.slotOrderInSection)
      : [],
  }
}

function normalizeOfficialBlueprint(value: unknown): OfficialBlueprintDto {
  const record = requireRecord(value, 'Dữ liệu khung đề thi thật không hợp lệ.')
  const rawSections = field(record, 'sections')
  const academicProgramCode = readNullableString(record, 'academicProgramCode')
  return {
    id: requiredString(record, 'id', 'Khung đề thi thật thiếu mã định danh.'),
    courseId: requiredString(record, 'courseId', 'Khung đề thi thật thiếu mã môn học.'),
    courseCode: readString(record, 'courseCode') ?? '',
    ...(academicProgramCode ? { academicProgramCode } : {}),
    name: readString(record, 'name') ?? '',
    structureKind: readString(record, 'structureKind') ?? 'OFFICIAL',
    version: readNumber(record, 'version') ?? 1,
    parentStructureId: readNullableString(record, 'parentStructureId'),
    totalQuestions: readNumber(record, 'totalQuestions') ?? 0,
    easyCount: readNumber(record, 'easyCount') ?? 0,
    mediumCount: readNumber(record, 'mediumCount') ?? 0,
    hardCount: readNumber(record, 'hardCount') ?? 0,
    durationMinutes: readNumber(record, 'durationMinutes') ?? 0,
    requiredSetCount: readNumber(record, 'requiredSetCount') ?? 1,
    isActive: readBoolean(record, 'isActive') ?? false,
    isReferenced: readBoolean(record, 'isReferenced') ?? false,
    createdBy: readString(record, 'createdBy') ?? '',
    createdAt: readString(record, 'createdAt') ?? '',
    sections: Array.isArray(rawSections)
      ? rawSections.map(normalizeBlueprintSection).sort((a, b) => a.orderIndex - b.orderIndex)
      : [],
  }
}

function normalizeBlueprintVersionSummary(value: unknown): OfficialBlueprintVersionSummaryDto {
  const record = requireRecord(value, 'Dữ liệu phiên bản khung đề không hợp lệ.')
  return {
    blueprintGroupId: readString(record, 'blueprintGroupId') ?? undefined,
    id: requiredString(record, 'id', 'Phiên bản khung đề thiếu mã định danh.'),
    courseId: requiredString(record, 'courseId', 'Phiên bản khung đề thiếu mã môn học.'),
    name: readString(record, 'name') ?? '',
    version: readNumber(record, 'version') ?? 1,
    parentStructureId: readNullableString(record, 'parentStructureId'),
    totalQuestions: readNumber(record, 'totalQuestions') ?? 0,
    durationMinutes: readNumber(record, 'durationMinutes') ?? 0,
    sectionCount: readNumber(record, 'sectionCount') ?? 0,
    requiredSetCount: readNumber(record, 'requiredSetCount') ?? 1,
    isActive: readBoolean(record, 'isActive') ?? false,
    isReferenced: readBoolean(record, 'isReferenced') ?? false,
    createdAt: readString(record, 'createdAt') ?? '',
  }
}

export const officialBlueprintService = {
  async getActive(courseId: string, signal?: AbortSignal): Promise<OfficialBlueprintResponse> {
    const response = await apiClient.get<unknown>(
      `/courses/${encodeURIComponent(courseId)}/official-blueprint`,
      ...(signal ? [{ signal }] : []),
    )
    const unwrapped = unwrapPayload(response.data)
    if (!isRecord(unwrapped)) {
      return { hasBlueprint: false, blueprint: null }
    }
    const rawBlueprint = field(unwrapped, 'blueprint')
    if (!isRecord(rawBlueprint)) {
      return { hasBlueprint: false, blueprint: null }
    }
    const hasBlueprint = readBoolean(unwrapped, 'hasBlueprint') ?? true
    return {
      hasBlueprint,
      blueprint: hasBlueprint ? normalizeOfficialBlueprint(rawBlueprint) : null,
    }
  },

  async save(
    courseId: string,
    input: SaveOfficialBlueprintRequest,
    signal?: AbortSignal,
  ): Promise<SaveOfficialBlueprintResponse> {
    const payload: SaveOfficialBlueprintRequest = {
      structureId: input.structureId,
      createIndependent: input.createIndependent,
      name: input.name,
      sections: input.sections.map((section) => {
        const hasStrictSlotTimers = section.hasStrictSlotTimers
        const allowSlotCarryOver =
          hasStrictSlotTimers === false ? false : section.allowSlotCarryOver
        return {
          ...section,
          ...(hasStrictSlotTimers !== undefined ? { hasStrictSlotTimers } : {}),
          ...(allowSlotCarryOver !== undefined ? { allowSlotCarryOver } : {}),
          slots: section.slots.map((slot) => ({
            ...slot,
            bloomLevel: slot.bloomLevel ?? null,
            ...(hasStrictSlotTimers === false
              ? { durationSeconds: null }
              : slot.durationSeconds !== undefined
                ? { durationSeconds: slot.durationSeconds }
                : {}),
            ...(slot.contextSourceGlobalOrderIndex !== undefined
              ? { contextSourceGlobalOrderIndex: slot.contextSourceGlobalOrderIndex }
              : {}),
          })),
        }
      }),
    }
    const response = await apiClient.put<unknown>(
      `/courses/${encodeURIComponent(courseId)}/official-blueprint`,
      payload,
      ...(signal ? [{ signal }] : []),
    )
    const record = requireRecord(
      unwrapPayload(response.data),
      'Phản hồi lưu khung đề thi thật không hợp lệ.',
    )
    return {
      blueprint: normalizeOfficialBlueprint(field(record, 'blueprint')),
      createdNewVersion: readBoolean(record, 'createdNewVersion') ?? false,
      previousStructureId: readNullableString(record, 'previousStructureId'),
    }
  },

  async listVersions(
    courseId: string,
    signal?: AbortSignal,
  ): Promise<OfficialBlueprintVersionSummaryDto[]> {
    const response = await apiClient.get<unknown>(
      `/courses/${encodeURIComponent(courseId)}/official-blueprint/versions`,
      ...(signal ? [{ signal }] : []),
    )
    const unwrapped = unwrapPayload(response.data)
    if (Array.isArray(unwrapped)) {
      return unwrapped.map(normalizeBlueprintVersionSummary)
    }
    if (isRecord(unwrapped)) {
      const items = field(unwrapped, 'items')
      if (Array.isArray(items)) {
        return items.map(normalizeBlueprintVersionSummary)
      }
    }
    return []
  },

  async getVersion(
    courseId: string,
    structureId: string,
    signal?: AbortSignal,
  ): Promise<OfficialBlueprintDto> {
    const response = await apiClient.get<unknown>(
      `/courses/${encodeURIComponent(courseId)}/official-blueprint/versions/${encodeURIComponent(structureId)}`,
      ...(signal ? [{ signal }] : []),
    )
    return normalizeOfficialBlueprint(unwrapPayload(response.data))
  },

  async deactivateVersion(courseId: string, structureId: string) {
    await apiClient.post(`/courses/${encodeURIComponent(courseId)}/official-blueprint/versions/${encodeURIComponent(structureId)}/deactivate`, {})
  },
  async activateVersion(
    courseId: string,
    structureId: string,
    signal?: AbortSignal,
  ): Promise<OfficialBlueprintDto> {
    const response = await apiClient.post<unknown>(
      `/courses/${encodeURIComponent(courseId)}/official-blueprint/versions/${encodeURIComponent(structureId)}/activate`,
      {},
      ...(signal ? [{ signal }] : []),
    )
    return normalizeOfficialBlueprint(unwrapPayload(response.data))
  },

  async parseRubricXlsx(
    courseId: string,
    file: File,
    signal?: AbortSignal,
  ): Promise<BlueprintRubricDto> {
    const formData = new FormData()
    formData.append('file', file)
    const response = await apiClient.post<unknown>(
      `/courses/${encodeURIComponent(courseId)}/official-blueprint/parse-rubric-xlsx`,
      formData,
      {
        headers: { 'Content-Type': 'multipart/form-data' },
        ...(signal ? { signal } : {}),
      },
    )
    const parsed = normalizeBlueprintRubric(unwrapPayload(response.data))
    if (!parsed) {
      throw new Error('Phản hồi phân tích tệp Excel Rubric không hợp lệ.')
    }
    return parsed
  },
}
