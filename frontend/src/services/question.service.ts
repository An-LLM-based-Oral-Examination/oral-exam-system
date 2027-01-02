import apiClient from './api.client'
import {
  field,
  isRecord,
  readBoolean,
  readNullableString,
  readNumber,
  readString,
  unwrapPayload,
} from './mf04.response'
import { normalizeQuestionArchetype } from '@/lib/mf04V4Archetypes'
import { userMessage } from '@/lib/userMessage'
import type { RubricBandDescriptor } from '@/types/mf04V3.types'
import type {
  BatchApprovePendingFailure,
  BatchApprovePendingResult,
  BatchApproveQuestionsRequest,
  BatchApproveQuestionsResult,
  BatchSubmitForReviewRequest,
  BatchSubmitForReviewResponse,
  BloomLevel,
  CefrLevel,
  CreateDraftQuestionRequest,
  CreateDraftQuestionResponse,
  ExamQuestionItemDto,
  GenerateQuestionsFromFlmRequest,
  GenerateQuestionsFromFlmResponse,
  GeneratedQuestionDraft,
  PagedResult,
  QuestionApprovalStatus,
  QuestionAudioPreviewUrlResponse,
  QuestionBankItem,
  QuestionDetail,
  QuestionDifficulty,
  QuestionFilters,
  QuestionSource,
  QuestionSummary,
  ReviewQuestionDecisionRequest,
  RubricCriterionDetail,
  RubricCriterionDraft,
  RubricDetail,
  RubricDraft,
  UpdateQuestionDraftRequest,
  TranscribeStimulusAudioRequest,
  TranscribeStimulusAudioResponse,
  UploadQuestionAudioResponse,
  UploadQuestionImageResponse,
  UsageScope,
} from '@/types/rubric.types'

type JsonRecord = Record<string, unknown>

const DIFFICULTY_MAP: Record<string, QuestionDifficulty> = {
  easy: 'easy',
  medium: 'medium',
  hard: 'hard',
}

const BLOOM_MAP: Record<string, BloomLevel> = {
  remember: 'Remember',
  understand: 'Understand',
  apply: 'Apply',
  analyze: 'Analyze',
  evaluate: 'Evaluate',
  create: 'Create',
}

const SOURCE_MAP: Record<string, QuestionSource> = {
  manual: 'manual',
  flm_api: 'flm_api',
}

const APPROVAL_STATUS_MAP: Record<string, QuestionApprovalStatus> = {
  DRAFT: 'DRAFT',
  SUBMITTED_FOR_REVIEW: 'SUBMITTED_FOR_REVIEW',
  APPROVED: 'APPROVED',
  NEEDS_REVISION: 'NEEDS_REVISION',
  REJECTED: 'REJECTED',
}

const USAGE_SCOPE_MAP: Record<string, UsageScope> = {
  practice: 'practice',
  exam: 'exam',
  official_exam: 'official_exam',
}

function normalizeDifficulty(value: unknown): QuestionDifficulty {
  if (typeof value !== 'string') return 'medium'
  return DIFFICULTY_MAP[value.trim().toLowerCase()] ?? 'medium'
}

function normalizeBloom(value: unknown): BloomLevel {
  if (typeof value !== 'string') return 'Understand'
  return BLOOM_MAP[value.trim().toLowerCase()] ?? 'Understand'
}

function normalizeNullableBloom(value: unknown): BloomLevel | null {
  if (typeof value !== 'string' || !value.trim()) return null
  return BLOOM_MAP[value.trim().toLowerCase()] ?? null
}

function normalizeSource(value: unknown): QuestionSource {
  if (typeof value !== 'string') return 'manual'
  return SOURCE_MAP[value.trim().toLowerCase()] ?? 'manual'
}

function normalizeApprovalStatus(value: unknown): QuestionApprovalStatus {
  if (typeof value !== 'string') return 'DRAFT'
  return APPROVAL_STATUS_MAP[value.trim().toUpperCase()] ?? 'DRAFT'
}

function normalizeUsageScope(value: unknown): UsageScope | null {
  if (typeof value !== 'string' || !value.trim()) return null
  return USAGE_SCOPE_MAP[value.trim().toLowerCase()] ?? null
}

function readTrimmedNullable(record: JsonRecord, key: string, ...aliases: string[]): string | null {
  const raw = readNullableString(record, key, ...aliases)
  return raw && raw.trim() ? raw.trim() : null
}

function readStringArray(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === 'string')
    : []
}

function unwrapRecord(payload: unknown): JsonRecord | null {
  const unwrapped = unwrapPayload(payload)
  return isRecord(unwrapped) ? unwrapped : null
}

function invalidApiResponse(detail: string): never {
  throw {
    status: 502,
    title: 'Phản hồi API không hợp lệ',
    detail,
  }
}

function normalizeExamQuestionItem(value: unknown, index: number): ExamQuestionItemDto {
  if (!isRecord(value)) {
    return invalidApiResponse('Dữ liệu câu hỏi con trong ngân hàng câu hỏi không hợp lệ.')
  }
  return {
    id: readString(value, 'id') ?? '',
    orderIndex: readNumber(value, 'orderIndex') ?? index + 1,
    promptText: readString(value, 'promptText') ?? '',
    expectedAnswer: readNullableString(value, 'expectedAnswer'),
    scoringNotes: readNullableString(value, 'scoringNotes'),
    internalWeight: readNumber(value, 'internalWeight') ?? 1,
    promptTtsAudioKey: readTrimmedNullable(value, 'promptTtsAudioKey'),
  }
}

function normalizeExamQuestionItemList(value: unknown): ExamQuestionItemDto[] {
  if (!Array.isArray(value)) return []
  return value
    .map(normalizeExamQuestionItem)
    .sort((left, right) => left.orderIndex - right.orderIndex)
}

function normalizeQuestionSummary(value: unknown): QuestionSummary {
  if (!isRecord(value)) {
    return invalidApiResponse('API trả về phần tử câu hỏi không hợp lệ.')
  }
  const usageScope = normalizeUsageScope(field(value, 'usageScope'))
  const audioObjectKey = readTrimmedNullable(value, 'audioObjectKey')
  const rawItems = field(value, 'items')
  const items = Array.isArray(rawItems) ? normalizeExamQuestionItemList(rawItems) : undefined
  const hasAudio = readBoolean(value, 'hasAudio') ?? (audioObjectKey !== null ? true : undefined)
  const itemCount = readNumber(value, 'itemCount') ?? (items ? items.length : undefined)
  const rawArchetype = field(value, 'archetypeCode')
  return {
    id: readString(value, 'id') ?? '',
    courseId: readString(value, 'courseId') ?? '',
    courseCode: readString(value, 'courseCode') ?? '',
    title: readString(value, 'title') ?? '',
    difficulty: normalizeDifficulty(field(value, 'difficulty')),
    bloomLevel: normalizeBloom(field(value, 'bloomLevel')),
    source: normalizeSource(field(value, 'source')),
    approvalStatus: normalizeApprovalStatus(field(value, 'approvalStatus')),
    submittedBy: readTrimmedNullable(value, 'submittedBy'),
    approvedBy: readTrimmedNullable(value, 'approvedBy'),
    approvedAt: readTrimmedNullable(value, 'approvedAt'),
    createdAt: readString(value, 'createdAt') ?? '',
    totalRubricScore: readNumber(value, 'totalRubricScore') ?? 0,
    isActive: readBoolean(value, 'isActive') ?? true,
    cloId: readTrimmedNullable(value, 'cloId'),
    cloCode: readTrimmedNullable(value, 'cloCode'),
    structureId: readTrimmedNullable(value, 'structureId'),
    questionTypeId: readTrimmedNullable(value, 'questionTypeId'),
    questionTypeName: readTrimmedNullable(value, 'questionTypeName'),
    usageScope,
    bankCurationStatus: readTrimmedNullable(value, 'bankCurationStatus'),
    reviewNotes: readTrimmedNullable(value, 'reviewNotes'),
    imageUrl: readTrimmedNullable(value, 'imageUrl'),
    imageDescription: readTrimmedNullable(value, 'imageDescription'),
    ...(rawArchetype !== undefined
      ? { archetypeCode: normalizeQuestionArchetype(rawArchetype) }
      : {}),
    ...(audioObjectKey !== null ? { audioObjectKey } : {}),
    ...(hasAudio !== undefined ? { hasAudio } : {}),
    ...(field(value, 'authoringConfigJson') !== undefined
      ? { authoringConfigJson: readNullableString(value, 'authoringConfigJson') }
      : {}),
    ...(itemCount !== undefined ? { itemCount } : {}),
    ...(items !== undefined ? { items } : {}),
  }
}

function normalizePagedQuestions(payload: unknown): PagedResult<QuestionSummary> {
  if (Array.isArray(payload)) {
    const items = payload.map(normalizeQuestionSummary)
    return {
      items,
      totalCount: items.length,
      pageNumber: 1,
      pageSize: items.length,
      totalPages: items.length > 0 ? 1 : 0,
    }
  }

  const candidate = unwrapRecord(payload)
  if (!candidate) {
    throw {
      status: 502,
      title: 'Phản hồi API không hợp lệ',
      detail:
        'Không nhận được danh sách câu hỏi dạng JSON. Hãy kiểm tra Backend API và cấu hình VITE_API_BASE_URL.',
    }
  }

  const rawItems = field(candidate, 'items')
  if (!Array.isArray(rawItems)) {
    throw {
      status: 502,
      title: 'Phản hồi API không hợp lệ',
      detail: 'API câu hỏi không trả về trường items. Hãy khởi động Backend API rồi tải lại trang.',
    }
  }

  const items = rawItems.map(normalizeQuestionSummary)
  const pageSize = readNumber(candidate, 'pageSize') ?? items.length
  const totalCount = readNumber(candidate, 'totalCount') ?? items.length
  const pageNumber = readNumber(candidate, 'pageNumber') ?? 1
  const totalPages =
    readNumber(candidate, 'totalPages') ?? (pageSize > 0 ? Math.ceil(totalCount / pageSize) : 0)

  return { items, totalCount, pageNumber, pageSize, totalPages }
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

function resolveBandDescriptorFields(record: JsonRecord): {
  bandDescriptors: RubricBandDescriptor[] | null
  bandDescriptorsJson: string | null
} {
  let bandDescriptors = normalizeBandDescriptors(field(record, 'bandDescriptors'))
  let bandDescriptorsJson = readTrimmedNullable(record, 'bandDescriptorsJson')
  if (!bandDescriptors && bandDescriptorsJson) {
    try {
      const parsed: unknown = JSON.parse(bandDescriptorsJson)
      bandDescriptors = normalizeBandDescriptors(parsed)
    } catch {
      bandDescriptors = null
    }
  }
  if (bandDescriptors && !bandDescriptorsJson) {
    bandDescriptorsJson = JSON.stringify(bandDescriptors)
  }
  return { bandDescriptors, bandDescriptorsJson }
}

function normalizeRubricCriterionDetail(value: unknown, index: number): RubricCriterionDetail {
  if (!isRecord(value)) {
    return invalidApiResponse('Tiêu chí chấm điểm trong Barem Rubric không hợp lệ.')
  }
  const { bandDescriptors, bandDescriptorsJson } = resolveBandDescriptorFields(value)
  return {
    id: readString(value, 'id') ?? '',
    criterionName: readString(value, 'criterionName', 'name') ?? '',
    description: readNullableString(value, 'description'),
    maxScore: readNumber(value, 'maxScore') ?? 0,
    weight: readNumber(value, 'weight') ?? 0,
    bloomLevel: normalizeNullableBloom(field(value, 'bloomLevel')),
    orderIndex: readNumber(value, 'orderIndex') ?? index + 1,
    ...(bandDescriptors ? { bandDescriptors } : {}),
    ...(bandDescriptorsJson ? { bandDescriptorsJson } : {}),
  }
}

function normalizeRubricDetail(record: JsonRecord): RubricDetail {
  const rawCriteria = field(record, 'criteria')
  return {
    id: readString(record, 'id') ?? '',
    name: readString(record, 'name') ?? '',
    description: readNullableString(record, 'description'),
    totalMaxScore: readNumber(record, 'totalMaxScore') ?? 10,
    criteria: Array.isArray(rawCriteria) ? rawCriteria.map(normalizeRubricCriterionDetail) : [],
  }
}

function normalizeQuestion(payload: unknown): QuestionDetail {
  const candidate = unwrapRecord(payload)
  const id = candidate ? readString(candidate, 'id') : null
  const title = candidate ? readString(candidate, 'title') : null
  const rawRubric = candidate ? field(candidate, 'rubric') : null
  const rawCriteria = isRecord(rawRubric) ? field(rawRubric, 'criteria') : null
  if (!candidate || !id || !title || !isRecord(rawRubric) || !Array.isArray(rawCriteria)) {
    return invalidApiResponse('API không trả về chi tiết câu hỏi và Barem Rubric hợp lệ.')
  }

  const audioObjectKey = readTrimmedNullable(candidate, 'audioObjectKey')
  const academicProgramCode = readTrimmedNullable(candidate, 'academicProgramCode')
  const items = normalizeExamQuestionItemList(field(candidate, 'items'))
  const hasAudio = readBoolean(candidate, 'hasAudio') ?? audioObjectKey !== null
  const itemCount = readNumber(candidate, 'itemCount') ?? items.length
  const rawArchetype = field(candidate, 'archetypeCode')

  return {
    id,
    courseId: readString(candidate, 'courseId') ?? '',
    courseCode: readString(candidate, 'courseCode') ?? '',
    ...(academicProgramCode !== null ? { academicProgramCode } : {}),
    rubricId: readString(candidate, 'rubricId') ?? readString(rawRubric, 'id') ?? '',
    structureId: readTrimmedNullable(candidate, 'structureId'),
    title,
    content: readString(candidate, 'content') ?? '',
    imageUrl: readTrimmedNullable(candidate, 'imageUrl'),
    imageAlt: readTrimmedNullable(candidate, 'imageAlt'),
    imageDescription: readTrimmedNullable(candidate, 'imageDescription'),
    cloId: readTrimmedNullable(candidate, 'cloId'),
    cloCode: readTrimmedNullable(candidate, 'cloCode'),
    questionTypeId: readTrimmedNullable(candidate, 'questionTypeId'),
    questionTypeName: readTrimmedNullable(candidate, 'questionTypeName'),
    ...(rawArchetype !== undefined
      ? { archetypeCode: normalizeQuestionArchetype(rawArchetype) }
      : {}),
    audioObjectKey,
    hasAudio,
    authoringConfigJson: readNullableString(candidate, 'authoringConfigJson'),
    itemCount,
    items,
    usageScope: normalizeUsageScope(field(candidate, 'usageScope')),
    sampleAnswer: readNullableString(candidate, 'sampleAnswer', 'modelAnswer'),
    keyPoints: readStringArray(field(candidate, 'keyPoints')),
    difficulty: normalizeDifficulty(field(candidate, 'difficulty')),
    bloomLevel: normalizeBloom(field(candidate, 'bloomLevel')),
    source: normalizeSource(field(candidate, 'source')),
    approvalStatus: normalizeApprovalStatus(field(candidate, 'approvalStatus')),
    submittedBy: readTrimmedNullable(candidate, 'submittedBy'),
    submittedByName: readNullableString(candidate, 'submittedByName'),
    approvedBy: readTrimmedNullable(candidate, 'approvedBy'),
    approvedByName: readNullableString(candidate, 'approvedByName'),
    approvedAt: readTrimmedNullable(candidate, 'approvedAt'),
    reviewNotes: readNullableString(candidate, 'reviewNotes'),
    isActive: readBoolean(candidate, 'isActive') ?? true,
    createdAt: readString(candidate, 'createdAt') ?? '',
    rubric: normalizeRubricDetail(rawRubric),
  }
}

function normalizeCreateResponse(payload: unknown): CreateDraftQuestionResponse {
  const candidate = unwrapRecord(payload)
  const questionId = candidate ? readString(candidate, 'questionId') : null
  if (!questionId) {
    return invalidApiResponse('Backend không trả về mã câu hỏi vừa tạo.')
  }
  return { questionId }
}

function normalizeRubricCriterionDraft(value: unknown, index: number): RubricCriterionDraft {
  const record = isRecord(value) ? value : {}
  const { bandDescriptors, bandDescriptorsJson } = resolveBandDescriptorFields(record)
  return {
    criterionName: readString(record, 'criterionName', 'name') ?? '',
    maxScore: readNumber(record, 'maxScore') ?? 0,
    weight: readNumber(record, 'weight') ?? 0,
    bloomLevel: normalizeBloom(field(record, 'bloomLevel')),
    description: readString(record, 'description') ?? '',
    orderIndex: readNumber(record, 'orderIndex') ?? index + 1,
    ...(bandDescriptors ? { bandDescriptors } : {}),
    ...(bandDescriptorsJson ? { bandDescriptorsJson } : {}),
  }
}

function normalizeRubricDraft(value: unknown): RubricDraft {
  const record = isRecord(value) ? value : {}
  const rawCriteria = field(record, 'criteria')
  return {
    name: readString(record, 'name') ?? '',
    description: readNullableString(record, 'description'),
    totalMaxScore: readNumber(record, 'totalMaxScore') ?? 10,
    criteria: Array.isArray(rawCriteria) ? rawCriteria.map(normalizeRubricCriterionDraft) : [],
  }
}

function normalizeGeneratedDraft(value: unknown, index: number): GeneratedQuestionDraft {
  const record = isRecord(value) ? value : {}
  const rawArchetype = field(record, 'archetypeCode')
  const rawCefrLevel = readString(record, 'cefrLevel')?.trim().toUpperCase()
  const cefrLevel =
    rawCefrLevel === 'A1' || rawCefrLevel === 'A2' || rawCefrLevel === 'B1' || rawCefrLevel === 'B2'
      ? (rawCefrLevel as CefrLevel)
      : null
  const rawItems = field(record, 'items')
  return {
    tempId: readString(record, 'tempId') ?? `draft-${index + 1}`,
    cloId: readTrimmedNullable(record, 'cloId'),
    cloCode: readTrimmedNullable(record, 'cloCode'),
    title: readString(record, 'title') ?? '',
    content: readString(record, 'content') ?? '',
    imageUrl: readTrimmedNullable(record, 'imageUrl'),
    imageAlt: readTrimmedNullable(record, 'imageAlt'),
    difficulty: normalizeDifficulty(field(record, 'difficulty')),
    bloomLevel: normalizeBloom(field(record, 'bloomLevel')),
    source: normalizeSource(field(record, 'source')),
    usageScope: normalizeUsageScope(field(record, 'usageScope')) ?? 'practice',
    modelAnswer: readString(record, 'modelAnswer', 'sampleAnswer') ?? '',
    keyPoints: readStringArray(field(record, 'keyPoints')),
    hasFollowUp: readBoolean(record, 'hasFollowUp') ?? false,
    followUpPrompt: readNullableString(record, 'followUpPrompt'),
    rubric: normalizeRubricDraft(field(record, 'rubric')),
    questionTypeId: readTrimmedNullable(record, 'questionTypeId'),
    ...(rawArchetype !== undefined && rawArchetype !== null
      ? { archetypeCode: normalizeQuestionArchetype(rawArchetype) }
      : {}),
    cefrLevel,
    audioObjectKey: readTrimmedNullable(record, 'audioObjectKey'),
    authoringConfigJson: readNullableString(record, 'authoringConfigJson'),
    ...(Array.isArray(rawItems) ? { items: normalizeExamQuestionItemList(rawItems) } : {}),
  }
}

function normalizeGenerationResponse(payload: unknown): GenerateQuestionsFromFlmResponse {
  const candidate = unwrapRecord(payload)
  const courseId = candidate ? readString(candidate, 'courseId') : null
  const courseCode = candidate ? readString(candidate, 'courseCode') : null
  const generatedCount = candidate ? readNumber(candidate, 'generatedCount') : null
  const rawQuestions = candidate ? field(candidate, 'questions') : null
  if (!candidate || !courseId || !courseCode || generatedCount === null || !Array.isArray(rawQuestions)) {
    return invalidApiResponse('API FLM không trả về danh sách câu hỏi đề xuất hợp lệ.')
  }
  return {
    courseId,
    courseCode,
    generatedCount,
    source: 'flm_api',
    questions: rawQuestions.map(normalizeGeneratedDraft),
  }
}

function normalizeBatchResponse(payload: unknown): BatchSubmitForReviewResponse {
  const candidate = unwrapRecord(payload)
  const courseId = candidate ? readString(candidate, 'courseId') : null
  const submittedCount = candidate ? readNumber(candidate, 'submittedCount') : null
  const message = candidate ? readString(candidate, 'message') : null
  if (!candidate || !courseId || submittedCount === null || !message) {
    return invalidApiResponse('Backend không trả về xác nhận gửi thẩm định hợp lệ.')
  }
  return {
    courseId,
    submittedCount,
    approvalStatus: 'SUBMITTED_FOR_REVIEW',
    submittedBy: readString(candidate, 'submittedBy') ?? '',
    submittedAt: readString(candidate, 'submittedAt') ?? '',
    message,
  }
}

export const questionService = {
  async getQuestions(
    filters: Readonly<QuestionFilters> = {},
    signal?: AbortSignal,
  ): Promise<PagedResult<QuestionSummary>> {
    const response = await apiClient.get<unknown>('/questions', {
      params: filters,
      ...(signal ? { signal } : {}),
    })
    return normalizePagedQuestions(response.data)
  },

  async getMyApprovedQuestions(
    filters: Readonly<QuestionFilters> = {},
    signal?: AbortSignal,
  ): Promise<PagedResult<QuestionSummary>> {
    const response = await apiClient.get<unknown>('/questions/my-approved', {
      params: filters,
      ...(signal ? { signal } : {}),
    })
    return normalizePagedQuestions(response.data)
  },

  async getQuestionById(id: string, signal?: AbortSignal): Promise<QuestionDetail> {
    const response = await apiClient.get<unknown>(
      `/questions/${encodeURIComponent(id)}`,
      ...(signal ? [{ signal }] : []),
    )
    return normalizeQuestion(response.data)
  },

  async createDraft(payload: CreateDraftQuestionRequest): Promise<CreateDraftQuestionResponse> {
    const response = await apiClient.post<unknown>('/questions', {
      ...payload,
      usageScope: payload.usageScope ?? 'practice',
    })
    return normalizeCreateResponse(response.data)
  },

  /**
   * Luồng MF-03 / R8 — Giảng viên tạo câu hỏi thẳng vào kho luyện tập & thi thử.
   * Backend cố định usageScope = "practice" trên bảng practice_questions.
   */
  async uploadQuestionImage(
    file: File,
    description?: string,
  ): Promise<UploadQuestionImageResponse> {
    const formData = new FormData()
    formData.append('file', file)
    if (description?.trim()) {
      formData.append('description', description.trim())
    }

    const response = await apiClient.post<UploadQuestionImageResponse>(
      '/questions/upload-image',
      formData,
      {
        headers: {
          'Content-Type': 'multipart/form-data',
        },
        timeout: 60_000,
      },
    )
    return response.data
  },

  async uploadQuestionAudio(
    file: File,
    courseId: string | undefined,
    signal?: AbortSignal,
  ): Promise<UploadQuestionAudioResponse> {
    const trimmedCourseId = courseId?.trim() ?? ''
    if (!trimmedCourseId) {
      throw {
        status: 422,
        title: 'Thiếu mã môn học',
        detail: 'Thiếu mã môn học. Vui lòng chọn môn học trước khi tải tệp âm thanh ngữ liệu.',
        errorCode: 'COURSE_ID_REQUIRED',
        type: 'https://oralexam.fpt.edu.vn/errors/course-id-required',
        extensions: { errorCode: 'COURSE_ID_REQUIRED' },
      }
    }

    const formData = new FormData()
    formData.append('file', file)
    formData.append('courseId', trimmedCourseId)

    const response = await apiClient.post<unknown>('/questions/upload-audio', formData, {
      headers: {
        'Content-Type': 'multipart/form-data',
      },
      timeout: 120_000,
      ...(signal ? { signal } : {}),
    })
    const record = unwrapRecord(response.data)
    const audioObjectKey = record ? readString(record, 'audioObjectKey') : null
    const previewUrl = record ? readString(record, 'previewUrl', 'downloadUrl') : null
    if (!record || !audioObjectKey || !previewUrl) {
      return invalidApiResponse('Phản hồi tải tệp âm thanh câu hỏi không hợp lệ.')
    }
    return {
      audioObjectKey,
      previewUrl,
      expiresAt: readString(record, 'expiresAt') ?? '',
      contentType: readString(record, 'contentType') || file.type || 'application/octet-stream',
      sizeBytes: readNumber(record, 'sizeBytes') ?? file.size,
    }
  },

  async transcribeStimulusAudio(
    payload: Readonly<TranscribeStimulusAudioRequest>,
    signal?: AbortSignal,
  ): Promise<TranscribeStimulusAudioResponse> {
    const courseId = payload.courseId.trim()
    const audioObjectKey = payload.audioObjectKey.trim()
    if (!courseId || !audioObjectKey) {
      return invalidApiResponse('Cần chọn môn học và tải âm thanh ngữ liệu trước khi gỡ băng.')
    }

    const response = await apiClient.post<unknown>(
      '/questions/transcribe-stimulus-audio',
      { courseId, audioObjectKey },
      {
        timeout: 120_000,
        ...(signal ? { signal } : {}),
      },
    )
    const record = unwrapRecord(response.data)
    const transcript = record ? readString(record, 'transcript')?.trim() : null
    const resolvedCourseId = record ? readString(record, 'courseId') : null
    const resolvedAudioObjectKey = record ? readString(record, 'audioObjectKey') : null
    if (!record || !transcript || !resolvedCourseId || !resolvedAudioObjectKey) {
      return invalidApiResponse('API gỡ băng không trả về bản chép lời hợp lệ.')
    }

    return {
      courseId: resolvedCourseId,
      audioObjectKey: resolvedAudioObjectKey,
      transcript,
      rawTranscript: readString(record, 'rawTranscript') ?? transcript,
      provider: readString(record, 'provider') ?? '',
      usedFallback: readBoolean(record, 'usedFallback') ?? false,
      confidenceScore: readNumber(record, 'confidenceScore'),
    }
  },

  async getQuestionAudioPreviewUrl(
    questionId: string,
    itemId?: string | null,
    signal?: AbortSignal,
  ): Promise<QuestionAudioPreviewUrlResponse> {
    const trimmedItemId = itemId?.trim() || undefined
    const response = await apiClient.get<unknown>(
      `/questions/${encodeURIComponent(questionId)}/audio-preview-url`,
      {
        ...(trimmedItemId ? { params: { itemId: trimmedItemId } } : {}),
        ...(signal ? { signal } : {}),
      },
    )
    const record = unwrapRecord(response.data)
    const audioObjectKey = record ? readString(record, 'audioObjectKey') : null
    const downloadUrl = record ? readString(record, 'downloadUrl', 'previewUrl') : null
    if (!record || !audioObjectKey || !downloadUrl) {
      return invalidApiResponse('Không lấy được liên kết nghe trước âm thanh câu hỏi.')
    }
    return {
      audioObjectKey,
      downloadUrl,
      expiresAt: readString(record, 'expiresAt') ?? '',
    }
  },

  async createPracticeQuestion(
    payload: CreateDraftQuestionRequest,
  ): Promise<CreateDraftQuestionResponse> {
    const response = await apiClient.post<unknown>('/practice/questions', {
      ...payload,
      usageScope: 'practice',
    })
    return normalizeCreateResponse(response.data)
  },

  async generateFromFlm(
    payload: GenerateQuestionsFromFlmRequest,
  ): Promise<GenerateQuestionsFromFlmResponse> {
    const response = await apiClient.post<unknown>(
      '/questions/generate-from-flm',
      {
        ...payload,
        usageScope: payload.usageScope ?? 'practice',
      },
      { timeout: 90_000 },
    )
    return normalizeGenerationResponse(response.data)
  },

  async generateFromClo(
    payload: GenerateQuestionsFromFlmRequest,
  ): Promise<GenerateQuestionsFromFlmResponse> {
    const response = await apiClient.post<unknown>(
      '/questions/generate-from-clo',
      {
        ...payload,
        usageScope: payload.usageScope ?? 'practice',
      },
      { timeout: 90_000 },
    )
    return normalizeGenerationResponse(response.data)
  },

  async batchSubmitForReview(
    payload: BatchSubmitForReviewRequest,
  ): Promise<BatchSubmitForReviewResponse> {
    const response = await apiClient.post<unknown>('/questions/batch-submit-review', payload)
    return normalizeBatchResponse(response.data)
  },

  async batchSubmitReview(
    questionIdsOrPayload: string[] | BatchSubmitForReviewRequest,
    courseId?: string,
    submissionNotes?: string,
    lecturerId?: string,
  ): Promise<BatchSubmitForReviewResponse> {
    if (!Array.isArray(questionIdsOrPayload)) {
      return this.batchSubmitForReview(questionIdsOrPayload)
    }

    let resolvedCourseId = courseId ?? ''
    if (!resolvedCourseId && questionIdsOrPayload.length > 0) {
      const detail = await this.getQuestionById(questionIdsOrPayload[0])
      resolvedCourseId = detail.courseId
    }

    const response = await apiClient.post<unknown>('/questions/batch-submit-review', {
      courseId: resolvedCourseId,
      questionIds: questionIdsOrPayload,
      submissionNotes,
      lecturerId,
    })
    return normalizeBatchResponse(response.data)
  },

  async reviewDecision(
    id: string,
    payload: ReviewQuestionDecisionRequest,
  ): Promise<QuestionBankItem> {
    const defaultNotes =
      payload.decision === 'APPROVED'
        ? 'Câu hỏi và Barem Rubric 10.0 điểm đạt chuẩn thẩm định của Bộ môn.'
        : 'Đề nghị rà soát lại nội dung câu hỏi và Barem Rubric theo góp ý của Bộ môn.'
    const trimmedNotes = payload.reviewNotes?.trim() ?? ''
    const effectiveNotes = trimmedNotes.length >= 10 ? trimmedNotes : defaultNotes

    const response = await apiClient.post<unknown>(
      `/questions/${encodeURIComponent(id)}/review-decision`,
      {
        ...payload,
        reviewNotes: effectiveNotes,
      },
    )
    const candidate = unwrapRecord(response.data)
    const rawRubric = candidate ? field(candidate, 'rubric') : null
    if (
      candidate &&
      readString(candidate, 'id') &&
      readString(candidate, 'title') &&
      isRecord(rawRubric) &&
      Array.isArray(field(rawRubric, 'criteria'))
    ) {
      return normalizeQuestion(response.data)
    }
    return this.getQuestionById(id)
  },

  async batchApprove(payload: BatchApproveQuestionsRequest): Promise<BatchApproveQuestionsResult> {
    if (payload.questions.length === 0) {
      return { approvedCount: 0, questionIds: [] }
    }

    const response = await apiClient.post<unknown>('/questions/batch-approve', {
      courseId: payload.courseId,
      questions: payload.questions,
      ...(payload.approverId ? { approverId: payload.approverId } : {}),
    })
    const candidate = unwrapRecord(response.data)
    const count =
      (candidate ? readNumber(candidate, 'totalApproved', 'approvedCount') : null) ??
      payload.questions.length
    const rawApproved = candidate ? field(candidate, 'approvedQuestions') : undefined
    const questionIds = Array.isArray(rawApproved)
      ? rawApproved
          .map((item) => (isRecord(item) ? readString(item, 'questionId', 'id') : null))
          .filter((value): value is string => Boolean(value))
      : []
    return questionIds.length > 0 ? { approvedCount: count, questionIds } : { approvedCount: count }
  },

  async batchApprovePendingQuestions(
    questionIds: string[],
    options?: { reviewNotes?: string; reviewerId?: string },
  ): Promise<BatchApprovePendingResult> {
    const uniqueIds = [...new Set(questionIds.map((id) => id.trim()).filter(Boolean))]
    if (uniqueIds.length === 0) {
      return { approvedCount: 0, approvedIds: [], failed: [] }
    }

    const approvedIds: string[] = []
    const failed: BatchApprovePendingFailure[] = []

    for (const id of uniqueIds) {
      try {
        await this.reviewDecision(id, {
          decision: 'APPROVED',
          reviewNotes: options?.reviewNotes,
          reviewerId: options?.reviewerId,
        })
        approvedIds.push(id)
      } catch (error) {
        failed.push({
          id,
          message: userMessage(error, 'Không phê duyệt được câu hỏi này.'),
        })
      }
    }

    return {
      approvedCount: approvedIds.length,
      approvedIds,
      failed,
    }
  },

  async updateDraft(
    id: string,
    payload: UpdateQuestionDraftRequest,
  ): Promise<CreateDraftQuestionResponse> {
    const response = await apiClient.put<unknown>(`/questions/${encodeURIComponent(id)}`, payload)
    return normalizeCreateResponse(response.data)
  },

  async setQuestionActive(id: string, isActive: boolean): Promise<void> {
    await apiClient.patch(`/questions/${encodeURIComponent(id)}/active`, { isActive })
  },

  async deleteDraft(id: string): Promise<void> {
    await apiClient.delete(`/questions/${encodeURIComponent(id)}`)
  },
}
