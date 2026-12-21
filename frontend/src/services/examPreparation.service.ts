import apiClient from './api.client'
import { examSetBankService } from './examSetBank.service'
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
import type {
  AvailablePaperQuestion,
  AvailablePaperQuestionsResponse,
  BankCurationCandidatesResponse,
  BankPromotionCandidate,
  BlueprintInput,
  DecideBankCurationRequest,
  DecideBankCurationResult,
  DuplicatePaperQuestion,
  ExamBlueprint,
  ExamCapacityReport,
  ExamPaper,
  ExamPaperSlotAssignmentInput,
  ExamPreparation,
  ExamQuestionItemDto,
  HandOverExamSetsResponse,
  InlineExamQuestionInput,
  PaperDecision,
  PaperDecisionResult,
  PaperQuestion,
  PaperRevision,
  PaperSimilarityReport,
  UpdateExamAssignmentInput,
} from '@/types/examPreparation.types'
import type {
  RevokeHandedOverSetResponse,
  RubricBandDescriptor,
} from '@/types/mf04V3.types'
import type { CreateDraftQuestionRequest } from '@/types/rubric.types'

const root = '/official-exams'
const DEFAULT_YELLOW_THRESHOLD_PERCENT = 70

function readTrimmedNullable(
  record: Record<string, unknown>,
  key: string,
  ...aliases: string[]
): string | null {
  const raw = readNullableString(record, key, ...aliases)
  return raw && raw.trim() ? raw.trim() : null
}

function normalizeExamQuestionItem(value: unknown, index: number): ExamQuestionItemDto | null {
  if (!isRecord(value)) return null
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

function normalizeExamQuestionItems(value: unknown): ExamQuestionItemDto[] {
  if (!Array.isArray(value)) return []
  return value
    .map(normalizeExamQuestionItem)
    .filter((item): item is ExamQuestionItemDto => item !== null)
    .sort((left, right) => left.orderIndex - right.orderIndex)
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

function normalizePaperCriterion(
  value: unknown,
  fallback: PaperQuestion['criteria'][number] | undefined,
  index: number,
): PaperQuestion['criteria'][number] {
  if (!isRecord(value)) {
    return (
      fallback ?? {
        name: '',
        description: null,
        maxScore: 0,
        weight: 0,
        bloomLevel: null,
        orderIndex: index + 1,
      }
    )
  }
  let bandDescriptors = normalizeBandDescriptors(field(value, 'bandDescriptors'))
  let bandDescriptorsJson = readTrimmedNullable(value, 'bandDescriptorsJson')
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
  return {
    name: readString(value, 'name', 'criterionName') ?? fallback?.name ?? '',
    description: readNullableString(value, 'description') ?? fallback?.description ?? null,
    maxScore: readNumber(value, 'maxScore') ?? fallback?.maxScore ?? 0,
    weight: readNumber(value, 'weight') ?? fallback?.weight ?? 0,
    bloomLevel: readNullableString(value, 'bloomLevel') ?? fallback?.bloomLevel ?? null,
    orderIndex: readNumber(value, 'orderIndex') ?? fallback?.orderIndex ?? index + 1,
    ...(bandDescriptors ? { bandDescriptors } : {}),
    ...(bandDescriptorsJson ? { bandDescriptorsJson } : {}),
  }
}

function normalizePaperQuestion(question: PaperQuestion): PaperQuestion {
  const record = question as unknown as Record<string, unknown>
  const rawArchetype = field(record, 'archetypeCode')
  const rawAudioKeyPresent = field(record, 'audioObjectKey') !== undefined
  const audioObjectKey = readTrimmedNullable(record, 'audioObjectKey')
  const rawItems = field(record, 'items')
  const items = Array.isArray(rawItems) ? normalizeExamQuestionItems(rawItems) : undefined
  const hasAudio = readBoolean(record, 'hasAudio') ?? (audioObjectKey !== null ? true : undefined)
  const itemCount = readNumber(record, 'itemCount') ?? (items ? items.length : undefined)
  const rawAuthoringConfig = field(record, 'authoringConfigJson')
  const rawCriteria = field(record, 'criteria')
  const criteria = Array.isArray(rawCriteria)
    ? rawCriteria.map((item, idx) => normalizePaperCriterion(item, question.criteria?.[idx], idx))
    : question.criteria
  return {
    ...question,
    criteria,
    ...(rawArchetype !== undefined
      ? { archetypeCode: normalizeQuestionArchetype(rawArchetype) }
      : {}),
    ...(audioObjectKey !== null
      ? { audioObjectKey }
      : rawAudioKeyPresent
        ? { audioObjectKey: null }
        : {}),
    ...(hasAudio !== undefined ? { hasAudio } : {}),
    ...(rawAuthoringConfig !== undefined
      ? { authoringConfigJson: readNullableString(record, 'authoringConfigJson') }
      : {}),
    ...(itemCount !== undefined ? { itemCount } : {}),
    ...(items !== undefined ? { items } : {}),
  }
}

function normalizeExamPaper(paper: ExamPaper): ExamPaper {
  if (!paper || !Array.isArray(paper.questions)) return paper
  const record = paper as unknown as Record<string, unknown>
  const academicProgramCode = readTrimmedNullable(record, 'academicProgramCode')
  return {
    ...paper,
    ...(academicProgramCode !== null ? { academicProgramCode } : {}),
    questions: paper.questions.map(normalizePaperQuestion),
  }
}

function normalizeAvailablePaperQuestion(
  value: unknown,
  fallbackYellowThresholdPercent: number,
): AvailablePaperQuestion | null {
  if (!isRecord(value)) return null
  const questionId = readString(value, 'questionId', 'id')
  if (!questionId) return null
  const usedCount = readNumber(value, 'usedCount') ?? 0
  const maxUses = readNumber(value, 'maxUses') ?? 0
  const remainingUses = readNumber(value, 'remainingUses') ?? Math.max(0, maxUses - usedCount)
  const itemYellowThreshold =
    readNumber(value, 'yellowThresholdPercent') ?? fallbackYellowThresholdPercent
  const rawArchetype = field(value, 'archetypeCode')
  const audioObjectKey = readTrimmedNullable(value, 'audioObjectKey')
  const rawItems = field(value, 'items')
  const items = Array.isArray(rawItems) ? normalizeExamQuestionItems(rawItems) : undefined
  const hasAudio = readBoolean(value, 'hasAudio') ?? (audioObjectKey !== null ? true : undefined)
  const itemCount = readNumber(value, 'itemCount') ?? (items ? items.length : undefined)
  const rawAuthoringConfig = field(value, 'authoringConfigJson')
  return {
    questionId,
    sourceQuestionId: readNullableString(value, 'sourceQuestionId'),
    title: readString(value, 'title') ?? undefined,
    content: readString(value, 'content') ?? undefined,
    difficulty: readString(value, 'difficulty') ?? undefined,
    bloomLevel: readString(value, 'bloomLevel') ?? undefined,
    cloId: readNullableString(value, 'cloId'),
    cloCode: readNullableString(value, 'cloCode'),
    questionTypeId: readNullableString(value, 'questionTypeId'),
    questionTypeName: readNullableString(value, 'questionTypeName'),
    bankUsageCount: readNumber(value, 'bankUsageCount') ?? undefined,
    rubricId: readNullableString(value, 'rubricId'),
    source: readString(value, 'source') ?? undefined,
    approvalStatus: readString(value, 'approvalStatus') ?? undefined,
    bankCurationStatus: readString(value, 'bankCurationStatus') ?? undefined,
    isOwnQuestion: readBoolean(value, 'isOwnQuestion') ?? undefined,
    usedCount,
    maxUses,
    remainingUses,
    canSelect: readBoolean(value, 'canSelect') ?? true,
    disabledReason: readNullableString(value, 'disabledReason'),
    isYellowPendingByOtherLecturer: readBoolean(value, 'isYellowPendingByOtherLecturer') ?? false,
    yellowWarningLabel: readNullableString(value, 'yellowWarningLabel'),
    yellowThresholdPercent: itemYellowThreshold,
    imageUrl: readNullableString(value, 'imageUrl'),
    imageDescription: readNullableString(value, 'imageDescription'),
    ...(rawArchetype !== undefined
      ? { archetypeCode: normalizeQuestionArchetype(rawArchetype) }
      : {}),
    ...(audioObjectKey !== null ? { audioObjectKey } : {}),
    ...(hasAudio !== undefined ? { hasAudio } : {}),
    ...(rawAuthoringConfig !== undefined
      ? { authoringConfigJson: readNullableString(value, 'authoringConfigJson') }
      : {}),
    ...(itemCount !== undefined ? { itemCount } : {}),
    ...(items !== undefined ? { items } : {}),
    createdAt: readString(value, 'createdAt') ?? undefined,
  }
}

function normalizeAvailableQuestionsResponse(
  payload: unknown,
  fallbackStructureId: string,
): AvailablePaperQuestionsResponse {
  const unwrapped = unwrapPayload(payload)
  if (Array.isArray(unwrapped)) {
    const items = unwrapped
      .map((item) => normalizeAvailablePaperQuestion(item, DEFAULT_YELLOW_THRESHOLD_PERCENT))
      .filter((item): item is AvailablePaperQuestion => item !== null)
    return {
      structureId: fallbackStructureId,
      courseId: '',
      courseCode: '',
      requiredSetCount: 0,
      yellowThresholdPercent: DEFAULT_YELLOW_THRESHOLD_PERCENT,
      totalAvailable: items.length,
      yellowCount: items.filter((item) => item.isYellowPendingByOtherLecturer).length,
      items,
    }
  }
  if (!isRecord(unwrapped)) {
    return {
      structureId: fallbackStructureId,
      courseId: '',
      courseCode: '',
      requiredSetCount: 0,
      yellowThresholdPercent: DEFAULT_YELLOW_THRESHOLD_PERCENT,
      totalAvailable: 0,
      yellowCount: 0,
      items: [],
    }
  }
  const yellowThresholdPercent =
    readNumber(unwrapped, 'yellowThresholdPercent') ?? DEFAULT_YELLOW_THRESHOLD_PERCENT
  const rawItems = field(unwrapped, 'items')
  const items = Array.isArray(rawItems)
    ? rawItems
        .map((item) => normalizeAvailablePaperQuestion(item, yellowThresholdPercent))
        .filter((item): item is AvailablePaperQuestion => item !== null)
    : []
  return {
    structureId: readString(unwrapped, 'structureId') ?? fallbackStructureId,
    courseId: readString(unwrapped, 'courseId') ?? '',
    courseCode: readString(unwrapped, 'courseCode') ?? '',
    requiredSetCount: readNumber(unwrapped, 'requiredSetCount') ?? 0,
    yellowThresholdPercent,
    totalAvailable: readNumber(unwrapped, 'totalAvailable') ?? items.length,
    yellowCount:
      readNumber(unwrapped, 'yellowCount') ??
      items.filter((item) => item.isYellowPendingByOtherLecturer).length,
    items,
  }
}

export const examPreparationService = {
  async list(sessionId?: string, signal?: AbortSignal) {
    const data = (
      await apiClient.get<ExamPreparation[]>(`${root}/preparations`, {
        params: { sessionId: sessionId || undefined },
        ...(signal ? { signal } : {}),
      })
    ).data
    return Array.isArray(data)
      ? data.map((prep) => {
          const record = prep as unknown as Record<string, unknown>
          const academicProgramCode = readTrimmedNullable(record, 'academicProgramCode')
          return academicProgramCode !== null ? { ...prep, academicProgramCode } : prep
        })
      : []
  },
  async request(
    sessionId: string,
    input: { requiredSetCount: number; deadline: string; notes?: string | null },
  ) {
    return (
      await apiClient.post<{
        id: string
        sessionId: string
        requiredSetCount: number
        suggestedRequiredSetCount?: number
        deadline: string
      }>(`${root}/sessions/${encodeURIComponent(sessionId)}/preparation`, input)
    ).data
  },
  async updateCount(
    preparation: Pick<ExamPreparation, 'sessionId' | 'deadline' | 'notes'>,
    requiredSetCount: number,
  ) {
    const { sessionId, deadline, notes } = preparation
    await apiClient.put(`${root}/sessions/${encodeURIComponent(sessionId)}/preparation`, {
      requiredSetCount, deadline, notes,
    })
  },
  async papers(courseId: string, sessionId?: string | null, signal?: AbortSignal) {
    const data = (
      await apiClient.get<ExamPaper[]>(`${root}/exam-sets`, {
        params: { courseId, sessionId: sessionId || undefined },
        ...(signal ? { signal } : {}),
      })
    ).data
    return Array.isArray(data) ? data.map(normalizeExamPaper) : []
  },
  async paperById(id: string, signal?: AbortSignal) {
    const data = (
      await apiClient.get<ExamPaper>(
        `${root}/exam-sets/${encodeURIComponent(id)}`,
        ...(signal ? [{ signal }] : []),
      )
    ).data
    return normalizeExamPaper(data)
  },
  async blueprint(id: string, signal?: AbortSignal) {
    return (
      await apiClient.get<ExamBlueprint>(
        `/exam-structures/${encodeURIComponent(id)}`,
        ...(signal ? [{ signal }] : []),
      )
    ).data
  },
  async configure(sessionId: string, input: BlueprintInput) {
    return (
      await apiClient.post<{ structureId: string; updatedInPlace: boolean }>(
        `${root}/sessions/${encodeURIComponent(sessionId)}/preparation/blueprints`,
        input,
      )
    ).data
  },
  async switchBlueprintVersion(sessionId: string, structureId: string) {
    return (
      await apiClient.put<{
        sessionId: string
        examStructureId: string
        blueprintVersion: number
        blueprintName: string
        migratedAssignmentCount: number
      }>(`${root}/sessions/${encodeURIComponent(sessionId)}/preparation/blueprint-version`, {
        structureId,
      })
    ).data
  },
  async assignBatch(
    sessionId: string,
    input: {
      structureId: string
      lecturers: { lecturerId: string; setCount: number }[]
      deadline: string
      notes: string
    },
  ) {
    return (
      await apiClient.post<{ count: number; ids: string[] }>(
        `${root}/sessions/${encodeURIComponent(sessionId)}/preparation/assignments/batch`,
        input,
      )
    ).data
  },
  async assign(
    sessionId: string,
    input: {
      structureId: string
      lecturerId: string
      setCount: number
      deadline: string
      notes: string
    },
  ) {
    return (
      await apiClient.post<{ id: string }>(
        `${root}/sessions/${encodeURIComponent(sessionId)}/preparation/assignments`,
        input,
      )
    ).data
  },
  async updateAssignment(id: string, input: UpdateExamAssignmentInput) {
    return (
      await apiClient.put<{ id: string }>(
        `${root}/preparation/assignments/${encodeURIComponent(id)}`,
        input,
      )
    ).data
  },
  async deleteAssignment(id: string) {
    await apiClient.delete(`${root}/preparation/assignments/${encodeURIComponent(id)}`)
  },
  async decide(id: string, decision: PaperDecision, notes: string) {
    return (
      await apiClient.post<PaperDecisionResult>(
        `${root}/exam-sets/${encodeURIComponent(id)}/${decision}`,
        decision === 'approve' ? { reviewNotes: notes || null } : { notes },
        { timeout: 60_000 },
      )
    ).data
  },
  async duplicates(id: string, signal?: AbortSignal) {
    return (
      await apiClient.get<DuplicatePaperQuestion[]>(
        `${root}/exam-sets/${encodeURIComponent(id)}/duplicates`,
        ...(signal ? [{ signal }] : []),
      )
    ).data
  },
  async similarity(id: string, signal?: AbortSignal) {
    return (
      await apiClient.get<PaperSimilarityReport>(
        `${root}/exam-sets/${encodeURIComponent(id)}/similarity`,
        {
          timeout: 60_000,
          ...(signal ? { signal } : {}),
        },
      )
    ).data
  },
  async bankCandidates(id: string, signal?: AbortSignal) {
    return (
      await apiClient.get<BankPromotionCandidate[]>(
        `${root}/exam-sets/${encodeURIComponent(id)}/bank-candidates`,
        ...(signal ? [{ signal }] : []),
      )
    ).data
  },
  async promoteQuestions(id: string, questionIds: string[]): Promise<Record<string, unknown>> {
    return (
      await apiClient.post<Record<string, unknown>>(
        `${root}/exam-sets/${encodeURIComponent(id)}/bank-questions`,
        { questionIds },
      )
    ).data
  },
  async capacity(sessionId: string, input: BlueprintInput, signal?: AbortSignal) {
    return (
      await apiClient.post<ExamCapacityReport>(
        `${root}/sessions/${encodeURIComponent(sessionId)}/preparation/capacity-preview`,
        input,
        ...(signal ? [{ signal }] : []),
      )
    ).data
  },
  async updateReuse(sessionId: string, reusePercent: number): Promise<Record<string, unknown>> {
    return (
      await apiClient.put<Record<string, unknown>>(
        `${root}/sessions/${encodeURIComponent(sessionId)}/preparation/reuse-policy`,
        {
          reusePercent,
        },
      )
    ).data
  },
  async availableQuestionsWithMeta(
    structureId: string,
    sessionId?: string | null,
    signal?: AbortSignal,
    excludeExamSetId?: string,
    filters?: {
      slotId?: string
      questionTypeId?: string
      difficulty?: string
      cloId?: string
    },
  ): Promise<AvailablePaperQuestionsResponse> {
    const response = await apiClient.get<unknown>(
      `${root}/structures/${encodeURIComponent(structureId)}/available-questions`,
      {
        params: {
          sessionId: sessionId || undefined,
          excludeExamSetId: excludeExamSetId || undefined,
          slotId: filters?.slotId || undefined,
          questionTypeId: filters?.questionTypeId || undefined,
          difficulty: filters?.difficulty || undefined,
          cloId: filters?.cloId || undefined,
        },
        ...(signal ? { signal } : {}),
      },
    )
    return normalizeAvailableQuestionsResponse(response.data, structureId)
  },
  async availableQuestions(
    structureId: string,
    sessionId?: string | null,
    signal?: AbortSignal,
    excludeExamSetId?: string,
    filters?: {
      slotId?: string
      questionTypeId?: string
      difficulty?: string
      cloId?: string
    },
  ): Promise<AvailablePaperQuestion[]> {
    const result = await this.availableQuestionsWithMeta(
      structureId,
      sessionId,
      signal,
      excludeExamSetId,
      filters,
    )
    return result.items
  },
  async history(id: string, signal?: AbortSignal) {
    return (
      await apiClient.get<PaperRevision[]>(
        `${root}/exam-sets/${encodeURIComponent(id)}/history`,
        ...(signal ? [{ signal }] : []),
      )
    ).data
  },
  async createPaper(input: {
    assignmentId: string | null
    structureId: string
    courseId: string
    sessionId?: string | null
    setCode: string
    questionIds: string[]
    slotAssignments?: ExamPaperSlotAssignmentInput[]
    inlineManualQuestions?: InlineExamQuestionInput[]
    isSampleSet?: boolean
  }) {
    const data = (await apiClient.post<ExamPaper>(`${root}/exam-sets`, input)).data
    return normalizeExamPaper(data)
  },
  async createSamplePaper(input: {
    structureId: string
    courseId: string
    sessionId?: string | null
    setCode: string
    questionIds: string[]
    slotAssignments?: ExamPaperSlotAssignmentInput[]
    inlineManualQuestions?: InlineExamQuestionInput[]
  }) {
    const data = (
      await apiClient.post<ExamPaper>(`${root}/exam-sets`, {
        ...input,
        isSampleSet: true,
      })
    ).data
    return normalizeExamPaper(data)
  },
  async updateSamplePaper(
    id: string,
    input: {
      setCode: string
      questionIds: string[]
      slotAssignments?: ExamPaperSlotAssignmentInput[]
      inlineManualQuestions?: InlineExamQuestionInput[]
    },
  ) {
    const data = (
      await apiClient.put<ExamPaper>(`${root}/exam-sets/${encodeURIComponent(id)}`, input)
    ).data
    return normalizeExamPaper(data)
  },
  async deleteSamplePaper(id: string) {
    await apiClient.delete(`${root}/exam-sets/${encodeURIComponent(id)}`)
  },
  async archiveDraftPaper(id: string): Promise<Record<string, unknown>> {
    return (
      await apiClient.delete<Record<string, unknown>>(
        `${root}/preparation/exam-sets/${encodeURIComponent(id)}`,
      )
    ).data
  },
  async savePaper(
    id: string,
    questionIds: string[],
    slotAssignments?: ExamPaperSlotAssignmentInput[],
  ): Promise<Record<string, unknown>> {
    const body =
      slotAssignments && slotAssignments.length > 0
        ? { questionIds, slotAssignments }
        : { questionIds }
    return (
      await apiClient.put<Record<string, unknown>>(
        `${root}/exam-sets/${encodeURIComponent(id)}/draft`,
        body,
      )
    ).data
  },
  async submitSinglePaper(id: string, assignmentId?: string | null): Promise<Record<string, unknown>> {
    return (
      await apiClient.post<Record<string, unknown>>(
        `${root}/exam-sets/${encodeURIComponent(id)}/submit-review`,
        undefined,
        { params: assignmentId === undefined ? undefined : { changeAssignment: true, assignmentId } },
      )
    ).data
  },
  async createQuestion(input: CreateDraftQuestionRequest) {
    return (
      await apiClient.post<{ questionId: string }>('/questions', { ...input, usageScope: 'exam' })
    ).data
  },
  async getBankCurationCandidates(courseId: string, band?: string, signal?: AbortSignal) {
    return (
      await apiClient.get<BankCurationCandidatesResponse>(
        `${root}/courses/${encodeURIComponent(courseId)}/bank-curation-candidates`,
        {
          params: band && band !== 'ALL' ? { band } : undefined,
          timeout: 60_000,
          ...(signal ? { signal } : {}),
        },
      )
    ).data
  },
  async decideBankCuration(courseId: string, payload: DecideBankCurationRequest) {
    return (
      await apiClient.post<DecideBankCurationResult>(
        `${root}/courses/${encodeURIComponent(courseId)}/bank-curation/decide`,
        payload,
        { timeout: 60_000 },
      )
    ).data
  },
  async submitAssignment(id: string, examSetIds: string[], changeAssignment = false) {
    return (
      await apiClient.post<{ submittedCount: number }>(
        `${root}/preparation/assignments/${encodeURIComponent(id)}/submit-review`,
        { examSetIds, ...(changeAssignment ? { changeAssignment } : {}) },
      )
    ).data
  },
  async handOver(sessionId: string, examSetIds: string[]) {
    return (
      await apiClient.post<HandOverExamSetsResponse>(
        `${root}/sessions/${encodeURIComponent(sessionId)}/preparation/hand-over`,
        { examSetIds },
        { timeout: 60_000 },
      )
    ).data
  },
  async revokeHandedOverSet(
    sessionId: string,
    examSetId: string,
    reason: string,
    signal?: AbortSignal,
  ): Promise<RevokeHandedOverSetResponse> {
    return examSetBankService.revokeHandedOverSet(sessionId, examSetId, reason, signal)
  },
}
