import { isLanguageCourse } from '@/lib/courseLanguage'
import apiClient from './api.client'
import { normalizeExamInputMode } from '@/lib/examInputMode'
import type {
  AbortLivePracticeSessionRequest,
  AbortLivePracticeSessionResponse,
  ApiPracticeMode,
  CompleteLivePracticeSessionRequest,
  CompleteLivePracticeSessionResponse,
  CompletePracticeSessionResponse,
  CreateLivePracticeTokenRequest,
  CreateLivePracticeTokenResponse,
  LivePracticePersona,
  LivePracticeScorecardDetail,
  LivePracticeStoredTerminationReason,
  LivePracticeTerminationReason,
  NextPracticeQuestion,
  NextPracticeQuestionResponse,
  PracticeAnswerDetail,
  PracticeAnswerMetadata,
  PracticeAnswerStatus,
  PracticeDifficulty,
  PracticeEvaluationDetail,
  PracticeHistoryItem,
  PracticeQuestion,
  PracticeRuntimeConfigDto,
  PracticeSessionDetail,
  PracticeSessionStatus,
  StartPracticeSessionRequest,
  StartPracticeSessionResponse,
  SubmitPracticeAnswerRequest,
  SubmitPracticeAnswerResponse,
  SubmitPracticeBatchRequest,
} from '@/types/practice.types'

type JsonRecord = Record<string, unknown>

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const API_PRACTICE_MODES = new Set<ApiPracticeMode>(['per_question', 'full_session', 'live_voice'])
const SESSION_STATUSES = new Set<PracticeSessionStatus>(['in_progress', 'completed', 'abandoned', 'timed_out'])
const ANSWER_STATUSES = new Set<PracticeAnswerStatus>(['pending', 'grading', 'graded', 'failed'])
const DIFFICULTIES = new Set<PracticeDifficulty>(['easy', 'medium', 'hard'])
const LIVE_PERSONAS = new Set<LivePracticePersona>(['se_tech_lead', 'se_client', 'ent_examiner'])
const LIVE_TERMINATION_REASONS = new Set<LivePracticeTerminationReason>([
  'completed_by_student',
  'time_limit_reached',
  'idle_timeout',
  'off_topic_terminated',
  'prompt_injection_terminated',
  'connection_lost',
])
const LIVE_STORED_TERMINATION_REASONS = new Set<LivePracticeStoredTerminationReason>([
  ...LIVE_TERMINATION_REASONS,
  'aborted',
])
const LIVE_TOKEN_TIMEOUT_MS = 50_000
const LIVE_COMPLETE_TIMEOUT_MS = 140_000
const LIVE_ABORT_TIMEOUT_MS = 15_000
const MAX_LIVE_TURNS = 200
const MAX_LIVE_TRANSCRIPT_CHARS = 40_000
const MAX_LIVE_OFF_TOPIC_STRIKES = 10

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function field(record: JsonRecord, key: string): unknown {
  if (key in record) return record[key]
  const pascalCaseKey = `${key.charAt(0).toUpperCase()}${key.slice(1)}`
  return record[pascalCaseKey]
}

function unwrapPayload(payload: unknown): unknown {
  if (!isRecord(payload)) return payload

  for (const key of ['value', 'Value', 'data', 'Data']) {
    if (key in payload) return payload[key]
  }

  return payload
}

function invalidApiResponse(detail: string): never {
  throw {
    status: 502,
    title: 'Phản hồi API không hợp lệ',
    detail,
  }
}

function rethrowApiError(error: unknown, fallbackDetail: string): never {
  if (isRecord(error)) {
    const rawStatus = error.status ?? error.Status
    const status = typeof rawStatus === 'number' && Number.isFinite(rawStatus) ? rawStatus : 500
    const rawTitle = error.title ?? error.Title
    const rawDetail = error.error ?? error.detail ?? error.Detail ?? error.message ?? error.Message
    const rawCode = error.code ?? error.Code
    const rawErrorCode = error.errorCode ?? error.ErrorCode
    const code = typeof rawCode === 'string' && rawCode.trim() ? rawCode.trim() : undefined
    const errorCode =
      typeof rawErrorCode === 'string' && rawErrorCode.trim() ? rawErrorCode.trim() : undefined
    const rawExtensions = error.extensions ?? error.Extensions

    throw {
      status,
      title: typeof rawTitle === 'string' && rawTitle.trim() ? rawTitle : 'Không thể xử lý yêu cầu',
      detail: typeof rawDetail === 'string' && rawDetail.trim() ? rawDetail : fallbackDetail,
      ...(code ? { code } : {}),
      ...(errorCode ? { errorCode } : {}),
      ...(isRecord(rawExtensions) ? { extensions: rawExtensions } : {}),
    }
  }

  throw {
    status: 500,
    title: 'Không thể xử lý yêu cầu',
    detail: fallbackDetail,
  }
}

function requireRecord(value: unknown, detail: string): JsonRecord {
  if (!isRecord(value)) return invalidApiResponse(detail)
  return value
}

function requireString(record: JsonRecord, key: string, detail: string): string {
  const value = field(record, key)
  if (typeof value !== 'string') return invalidApiResponse(detail)
  return value
}

function requireNonEmptyString(record: JsonRecord, key: string, detail: string): string {
  const value = requireString(record, key, detail)
  if (!value.trim()) return invalidApiResponse(detail)
  return value
}

function requireGuid(record: JsonRecord, key: string, detail: string): string {
  const value = requireNonEmptyString(record, key, detail)
  if (!UUID_PATTERN.test(value)) return invalidApiResponse(detail)
  return value
}

function requireNumber(record: JsonRecord, key: string, detail: string): number {
  const value = field(record, key)
  if (typeof value !== 'number' || !Number.isFinite(value)) return invalidApiResponse(detail)
  return value
}

function requireInteger(record: JsonRecord, key: string, detail: string): number {
  const value = requireNumber(record, key, detail)
  if (!Number.isInteger(value)) return invalidApiResponse(detail)
  return value
}

function requireBoolean(record: JsonRecord, key: string, detail: string): boolean {
  const value = field(record, key)
  if (typeof value !== 'boolean') return invalidApiResponse(detail)
  return value
}

function requireDateString(record: JsonRecord, key: string, detail: string): string {
  const value = requireNonEmptyString(record, key, detail)
  if (Number.isNaN(Date.parse(value))) return invalidApiResponse(detail)
  return value
}

function nullableString(record: JsonRecord, key: string, detail: string): string | null {
  const value = field(record, key)
  if (value === null || value === undefined) return null
  if (typeof value !== 'string') return invalidApiResponse(detail)
  return value
}

function nullableStringFromKeys(
  record: JsonRecord,
  keys: readonly string[],
  detail: string,
): string | null {
  for (const key of keys) {
    const value = field(record, key)
    if (value === null || value === undefined) continue
    if (typeof value !== 'string') return invalidApiResponse(detail)
    return value
  }

  return null
}

function nullableGuid(record: JsonRecord, key: string, detail: string): string | null {
  const value = nullableString(record, key, detail)
  if (value !== null && !UUID_PATTERN.test(value)) return invalidApiResponse(detail)
  return value
}

function nullableNumber(record: JsonRecord, key: string, detail: string): number | null {
  const value = field(record, key)
  if (value === null || value === undefined) return null
  if (typeof value !== 'number' || !Number.isFinite(value)) return invalidApiResponse(detail)
  return value
}

function nullableBoolean(record: JsonRecord, key: string, detail: string): boolean | null {
  const value = field(record, key)
  if (value === null || value === undefined) return null
  if (typeof value !== 'boolean') return invalidApiResponse(detail)
  return value
}

function nullableDateString(record: JsonRecord, key: string, detail: string): string | null {
  const value = nullableString(record, key, detail)
  if (value !== null && Number.isNaN(Date.parse(value))) return invalidApiResponse(detail)
  return value
}

function stringArray(record: JsonRecord, key: string, detail: string): string[] {
  const value = field(record, key)
  if (!Array.isArray(value) || !value.every((item) => typeof item === 'string')) {
    return invalidApiResponse(detail)
  }
  return value
}

function assertGuid(value: string, fieldName: string): void {
  if (!UUID_PATTERN.test(value)) {
    throw {
      status: 400,
      title: 'Dữ liệu đầu vào không hợp lệ',
      detail: `${fieldName} không phải mã định danh UUID hợp lệ.`,
    }
  }
}

function assertAnswerText(value: string, allowsShortAnswer = false): void {
  if (value.trim().length < (allowsShortAnswer ? 1 : 10)) {
    throw {
      status: 400,
      title: 'Dữ liệu đầu vào không hợp lệ',
      detail: 'Bản transcript câu trả lời phải có ít nhất 10 ký tự.',
    }
  }
}

/** Ý con và Điền khuyết (luôn gửi kèm inputModality) có thể chỉ gồm một từ. */
function allowsShortAnswer(answer: PracticeAnswerMetadata): boolean {
  return Boolean(answer.questionItemId || answer.inputModality)
}

function questionMetadata(candidate: JsonRecord) {
  const items = field(candidate, 'items')
  const detail = 'Dữ liệu loại câu hoặc câu hỏi con không hợp lệ.'
  if (items != null && !Array.isArray(items)) return invalidApiResponse(detail)
  if (!items && !field(candidate, 'archetypeCode') && !field(candidate, 'questionTypeId')) return {}
  return {
    questionTypeId: nullableGuid(candidate, 'questionTypeId', detail),
    questionTypeCode: nullableString(candidate, 'questionTypeCode', detail),
    questionTypeName: nullableString(candidate, 'questionTypeName', detail),
    archetypeCode: nullableString(candidate, 'archetypeCode', detail),
    audioPreviewUrl: nullableString(candidate, 'audioPreviewUrl', detail),
    authoringConfigJson: nullableString(candidate, 'authoringConfigJson', detail),
    items: (items ?? []).map((value: unknown) => {
      const item = requireRecord(value, detail)
      return {
        id: requireGuid(item, 'id', detail),
        orderIndex: requireInteger(item, 'orderIndex', detail),
        promptText: requireString(item, 'promptText', detail),
        internalWeight: requireNumber(item, 'internalWeight', detail),
      }
    }),
  }
}

function optionalDifficulty(record: JsonRecord): PracticeDifficulty | null {
  const raw = field(record, 'difficulty')
  if (typeof raw !== 'string') return null
  const normalized = raw.trim().toLowerCase()
  return DIFFICULTIES.has(normalized as PracticeDifficulty)
    ? (normalized as PracticeDifficulty)
    : null
}

function optionalLivePersona(record: JsonRecord, key: string): LivePracticePersona | null {
  const raw = field(record, key)
  if (raw === null || raw === undefined) return null
  if (typeof raw !== 'string') return null
  const normalized = raw.trim().toLowerCase()
  return LIVE_PERSONAS.has(normalized as LivePracticePersona)
    ? (normalized as LivePracticePersona)
    : null
}

function optionalLiveStoredTerminationReason(
  record: JsonRecord,
  key: string,
): LivePracticeStoredTerminationReason | null {
  const raw = field(record, key)
  if (raw === null || raw === undefined) return null
  if (typeof raw !== 'string') return null
  const normalized = raw.trim().toLowerCase()
  return LIVE_STORED_TERMINATION_REASONS.has(normalized as LivePracticeStoredTerminationReason)
    ? (normalized as LivePracticeStoredTerminationReason)
    : null
}

function optionalNonNegativeInteger(record: JsonRecord, key: string): number | undefined {
  const raw = field(record, key)
  if (raw === null || raw === undefined) return undefined
  if (typeof raw === 'number' && Number.isInteger(raw) && raw >= 0) return raw
  return undefined
}

function normalizeQuestion(payload: unknown): PracticeQuestion {
  const candidate = requireRecord(payload, 'API không trả về câu hỏi luyện tập dạng JSON hợp lệ.')
  const difficulty = optionalDifficulty(candidate)
  const cloCode = nullableStringFromKeys(
    candidate,
    ['cloCode', 'clo', 'cloName'],
    'Mã CLO câu hỏi luyện tập không hợp lệ.',
  )
  const bloomLevel = nullableString(candidate, 'bloomLevel', 'Mức Bloom câu hỏi không hợp lệ.')
  return {
    questionId: requireGuid(candidate, 'questionId', 'Câu hỏi luyện tập thiếu questionId hợp lệ.'),
    ...questionMetadata(candidate),
    content: requireNonEmptyString(candidate, 'content', 'Câu hỏi luyện tập thiếu nội dung.'),
    imageUrl: nullableString(candidate, 'imageUrl', 'URL hình ảnh câu hỏi không hợp lệ.'),
    imageAlt: nullableStringFromKeys(
      candidate,
      ['imageAlt', 'imageDescription'],
      'Mô tả hình ảnh câu hỏi không hợp lệ.',
    ),
    ...(difficulty ? { difficulty } : {}),
    ...(cloCode ? { cloCode } : {}),
    ...(bloomLevel ? { bloomLevel } : {}),
    rubricCriteria: stringArray(
      candidate,
      'rubricCriteria',
      'Câu hỏi luyện tập thiếu danh sách tiêu chí rubric.',
    ),
  }
}

function normalizeNextQuestion(payload: unknown): NextPracticeQuestion {
  const candidate = requireRecord(payload, 'API không trả về câu hỏi tiếp theo dạng JSON hợp lệ.')
  const difficulty = requireNonEmptyString(
    candidate,
    'difficulty',
    'Câu hỏi tiếp theo thiếu mức độ.',
  ).toLowerCase()

  if (!DIFFICULTIES.has(difficulty as PracticeDifficulty)) {
    return invalidApiResponse('Câu hỏi tiếp theo có mức độ không hợp lệ.')
  }

  const questionOrder = requireInteger(
    candidate,
    'questionOrder',
    'Câu hỏi tiếp theo thiếu số thứ tự hợp lệ.',
  )
  if (questionOrder < 1) return invalidApiResponse('Số thứ tự câu hỏi phải lớn hơn 0.')

  const cloCode = nullableStringFromKeys(
    candidate,
    ['cloCode', 'clo', 'cloName'],
    'Mã CLO câu hỏi tiếp theo không hợp lệ.',
  )
  const bloomLevel = nullableString(
    candidate,
    'bloomLevel',
    'Mức Bloom câu hỏi tiếp theo không hợp lệ.',
  )

  return {
    id: requireGuid(candidate, 'id', 'Câu hỏi tiếp theo thiếu id hợp lệ.'),
    ...questionMetadata(candidate),
    content: requireNonEmptyString(candidate, 'content', 'Câu hỏi tiếp theo thiếu nội dung.'),
    imageUrl: nullableString(candidate, 'imageUrl', 'URL hình ảnh câu hỏi tiếp theo không hợp lệ.'),
    imageAlt: nullableStringFromKeys(
      candidate,
      ['imageAlt', 'imageDescription'],
      'Mô tả hình ảnh câu hỏi tiếp theo không hợp lệ.',
    ),
    difficulty: difficulty as PracticeDifficulty,
    ...(cloCode ? { cloCode } : {}),
    ...(bloomLevel ? { bloomLevel } : {}),
    questionOrder,
    rubricCriteria: stringArray(
      candidate,
      'rubricCriteria',
      'Câu hỏi tiếp theo thiếu danh sách tiêu chí rubric.',
    ),
  }
}

function normalizeEvaluationDetail(payload: unknown): PracticeEvaluationDetail {
  const candidate = requireRecord(payload, 'Chi tiết điểm rubric không phải JSON hợp lệ.')
  return {
    criterionId: requireGuid(candidate, 'criterionId', 'Chi tiết điểm thiếu criterionId hợp lệ.'),
    criterionName: requireString(candidate, 'criterionName', 'Chi tiết điểm thiếu tên tiêu chí.'),
    score: requireNumber(candidate, 'score', 'Chi tiết điểm thiếu số điểm hợp lệ.'),
    maxScore:
      nullableNumber(candidate, 'maxScore', 'Điểm tối đa của tiêu chí không hợp lệ.') ?? undefined,
    comment: nullableString(candidate, 'comment', 'Nhận xét tiêu chí không hợp lệ.'),
  }
}

export function normalizePracticeAnswerDetail(payload: unknown): PracticeAnswerDetail {
  const candidate = requireRecord(payload, 'Kết quả chấm luyện tập không phải JSON hợp lệ.')
  const status = requireNonEmptyString(
    candidate,
    'status',
    'Kết quả chấm thiếu trạng thái.',
  ).toLowerCase()
  if (!ANSWER_STATUSES.has(status as PracticeAnswerStatus)) {
    return invalidApiResponse('Kết quả chấm có trạng thái không hợp lệ.')
  }

  const rawCriteriaScores = field(candidate, 'criteriaScores')
  if (!Array.isArray(rawCriteriaScores)) {
    return invalidApiResponse('Kết quả chấm thiếu danh sách điểm rubric.')
  }

  const rawNeedsFollowUp = field(candidate, 'needsFollowUp')
  const needsFollowUp =
    rawNeedsFollowUp === undefined
      ? false
      : requireBoolean(candidate, 'needsFollowUp', 'Cờ yêu cầu câu hỏi phụ không hợp lệ.')

  return {
    answerId: requireGuid(candidate, 'answerId', 'Kết quả chấm thiếu answerId hợp lệ.'),
    questionId: requireGuid(candidate, 'questionId', 'Kết quả chấm thiếu questionId hợp lệ.'),
    ...(field(candidate, 'questionItemId') != null && {
      questionItemId: nullableGuid(candidate, 'questionItemId', 'Mã câu hỏi con không hợp lệ.'),
    }),
    ...(field(candidate, 'inputModality') === 'VOICE' && { inputModality: 'VOICE' as const }),
    ...(field(candidate, 'inputModality') === 'TEXT' && { inputModality: 'TEXT' as const }),
    answerText: requireString(candidate, 'answerText', 'Kết quả chấm thiếu nội dung trả lời.'),
    isFollowUp: requireBoolean(candidate, 'isFollowUp', 'Cờ câu hỏi phụ không hợp lệ.'),
    parentAnswerId: nullableGuid(candidate, 'parentAnswerId', 'Mã câu trả lời cha không hợp lệ.'),
    promptText: nullableString(candidate, 'promptText', 'Nội dung câu hỏi phụ không hợp lệ.'),
    status: status as PracticeAnswerStatus,
    submittedAt: requireDateString(candidate, 'submittedAt', 'Thời gian nộp bài không hợp lệ.'),
    totalScore: nullableNumber(candidate, 'totalScore', 'Tổng điểm không hợp lệ.'),
    feedback: nullableString(candidate, 'feedback', 'Nhận xét tổng thể không hợp lệ.'),
    confidenceScore: nullableNumber(candidate, 'confidenceScore', 'Điểm tin cậy không hợp lệ.'),
    isSuspicious: nullableBoolean(candidate, 'isSuspicious', 'Cờ nghi ngờ không hợp lệ.'),
    needsFollowUp,
    followUpPrompt: nullableString(
      candidate,
      'followUpPrompt',
      'Nội dung câu hỏi phụ không hợp lệ.',
    ),
    criteriaScores: rawCriteriaScores.map(normalizeEvaluationDetail),
  }
}

function normalizeStartSession(payload: unknown): StartPracticeSessionResponse {
  const candidate = requireRecord(
    unwrapPayload(payload),
    'API không trả về thông tin phiên luyện tập hợp lệ.',
  )
  const rawQuestions = field(candidate, 'questions')
  if (!Array.isArray(rawQuestions)) {
    return invalidApiResponse('Phiên luyện tập thiếu danh sách câu hỏi.')
  }

  const transcriptBufferSeconds = requireInteger(
    candidate,
    'transcriptBufferSeconds',
    'Phiên luyện tập thiếu thời gian hiệu đính transcript.',
  )
  if (transcriptBufferSeconds < 1) {
    return invalidApiResponse('Thời gian hiệu đính transcript phải lớn hơn 0.')
  }

  return {
    sessionId: requireGuid(candidate, 'sessionId', 'Phiên luyện tập thiếu sessionId hợp lệ.'),
    transcriptBufferSeconds,
    examInputMode: normalizeExamInputMode(field(candidate, 'examInputMode')),
    questions: rawQuestions.map(normalizeQuestion),
  }
}

function normalizeNextQuestionResponse(payload: unknown): NextPracticeQuestionResponse {
  const candidate = requireRecord(
    unwrapPayload(payload),
    'API không trả về kết quả bốc câu hỏi tiếp theo hợp lệ.',
  )
  const hasMoreQuestions = requireBoolean(
    candidate,
    'hasMoreQuestions',
    'Phản hồi thiếu cờ hasMoreQuestions.',
  )
  const rawQuestion = field(candidate, 'question')
  const question =
    rawQuestion === null || rawQuestion === undefined ? null : normalizeNextQuestion(rawQuestion)

  if (hasMoreQuestions && question === null) {
    return invalidApiResponse('API báo còn câu hỏi nhưng không trả về nội dung câu hỏi tiếp theo.')
  }

  return {
    hasMoreQuestions,
    message: nullableString(candidate, 'message', 'Thông báo câu hỏi tiếp theo không hợp lệ.'),
    question,
  }
}

function normalizeSubmitAnswer(payload: unknown): SubmitPracticeAnswerResponse {
  const candidate = requireRecord(
    unwrapPayload(payload),
    'API không trả về xác nhận tiếp nhận câu trả lời hợp lệ.',
  )
  return {
    answerId: requireGuid(candidate, 'answerId', 'Phản hồi thiếu answerId hợp lệ.'),
  }
}

function normalizeSessionDetail(payload: unknown): PracticeSessionDetail {
  const candidate = requireRecord(
    unwrapPayload(payload),
    'API không trả về chi tiết phiên luyện tập hợp lệ.',
  )
  const practiceMode = requireNonEmptyString(
    candidate,
    'practiceMode',
    'Chi tiết phiên thiếu chế độ luyện tập.',
  )
  const status = requireNonEmptyString(candidate, 'status', 'Chi tiết phiên thiếu trạng thái.')
  if (!API_PRACTICE_MODES.has(practiceMode as ApiPracticeMode)) {
    return invalidApiResponse('Chế độ luyện tập trong phản hồi không hợp lệ.')
  }
  if (!SESSION_STATUSES.has(status as PracticeSessionStatus)) {
    return invalidApiResponse('Trạng thái phiên luyện tập trong phản hồi không hợp lệ.')
  }

  const rawQuestions = field(candidate, 'questions')
  const rawAnswers = field(candidate, 'answers')
  if (!Array.isArray(rawQuestions) || !Array.isArray(rawAnswers)) {
    return invalidApiResponse('Chi tiết phiên thiếu danh sách câu hỏi hoặc câu trả lời.')
  }

  const transcriptBufferSeconds = requireInteger(
    candidate,
    'transcriptBufferSeconds',
    'Chi tiết phiên thiếu thời gian hiệu đính transcript.',
  )

  const livePersona = optionalLivePersona(candidate, 'livePersona')
  const liveDurationSeconds = optionalNonNegativeInteger(candidate, 'liveDurationSeconds')
  const liveOffTopicStrikes = optionalNonNegativeInteger(candidate, 'liveOffTopicStrikes')
  const liveTerminationReason = optionalLiveStoredTerminationReason(candidate, 'liveTerminationReason')
  const liveTranscriptJson = nullableString(
    candidate,
    'liveTranscriptJson',
    'Bản ghi hội thoại phiên Trợ giảng AI Live không hợp lệ.',
  )
  const liveSummaryText = nullableString(
    candidate,
    'liveSummaryText',
    'Bản tổng kết buổi trò chuyện Trợ giảng AI Live không hợp lệ.',
  )

  return {
    sessionId: requireGuid(candidate, 'sessionId', 'Chi tiết phiên thiếu sessionId hợp lệ.'),
    courseId: requireGuid(candidate, 'courseId', 'Chi tiết phiên thiếu courseId hợp lệ.'),
    academicProgramCode: nullableString(candidate, 'academicProgramCode', 'Mã chương trình không hợp lệ.'),
    courseCode: requireString(candidate, 'courseCode', 'Chi tiết phiên thiếu mã môn học.'),
    courseName: requireString(candidate, 'courseName', 'Chi tiết phiên thiếu tên môn học.'),
    studentId: requireGuid(candidate, 'studentId', 'Chi tiết phiên thiếu studentId hợp lệ.'),
    studentName: requireString(candidate, 'studentName', 'Chi tiết phiên thiếu tên sinh viên.'),
    practiceMode: practiceMode as ApiPracticeMode,
    status: status as PracticeSessionStatus,
    totalScore: nullableNumber(candidate, 'totalScore', 'Điểm phiên luyện tập không hợp lệ.'),
    transcriptBufferSeconds,
    examInputMode: normalizeExamInputMode(field(candidate, 'examInputMode')),
    startedAt: requireDateString(candidate, 'startedAt', 'Thời gian bắt đầu phiên không hợp lệ.'),
    endedAt: nullableDateString(candidate, 'endedAt', 'Thời gian kết thúc phiên không hợp lệ.'),
    questions: rawQuestions.map(normalizeQuestion),
    answers: rawAnswers.map(normalizePracticeAnswerDetail),
    ...(livePersona !== null ? { livePersona } : {}),
    ...(liveDurationSeconds !== undefined ? { liveDurationSeconds } : {}),
    ...(liveOffTopicStrikes !== undefined ? { liveOffTopicStrikes } : {}),
    ...(liveTerminationReason !== null ? { liveTerminationReason } : {}),
    ...(liveTranscriptJson !== null ? { liveTranscriptJson } : {}),
    ...(liveSummaryText !== null ? { liveSummaryText } : {}),
  }
}

function normalizeHistoryItem(payload: unknown): PracticeHistoryItem {
  const candidate = requireRecord(payload, 'Một mục lịch sử luyện tập không phải JSON hợp lệ.')
  const practiceMode = requireNonEmptyString(
    candidate,
    'practiceMode',
    'Lịch sử luyện tập thiếu chế độ.',
  )
  const status = requireNonEmptyString(candidate, 'status', 'Lịch sử luyện tập thiếu trạng thái.')
  if (!API_PRACTICE_MODES.has(practiceMode as ApiPracticeMode)) {
    return invalidApiResponse('Lịch sử luyện tập có chế độ không hợp lệ.')
  }
  if (!SESSION_STATUSES.has(status as PracticeSessionStatus)) {
    return invalidApiResponse('Lịch sử luyện tập có trạng thái không hợp lệ.')
  }

  const totalQuestions = requireInteger(
    candidate,
    'totalQuestions',
    'Lịch sử luyện tập thiếu tổng số câu hỏi.',
  )
  const answeredQuestions = requireInteger(
    candidate,
    'answeredQuestions',
    'Lịch sử luyện tập thiếu số câu đã trả lời.',
  )
  if (totalQuestions < 0 || answeredQuestions < 0) {
    return invalidApiResponse('Số lượng câu hỏi trong lịch sử không được âm.')
  }

  const livePersona = optionalLivePersona(candidate, 'livePersona')
  const liveDurationSeconds = optionalNonNegativeInteger(candidate, 'liveDurationSeconds')
  const liveOffTopicStrikes = optionalNonNegativeInteger(candidate, 'liveOffTopicStrikes')
  const liveTerminationReason = optionalLiveStoredTerminationReason(candidate, 'liveTerminationReason')
  const rawHasLiveSummary = field(candidate, 'hasLiveSummary')
  const hasLiveSummary = typeof rawHasLiveSummary === 'boolean' ? rawHasLiveSummary : undefined

  return {
    sessionId: requireGuid(candidate, 'sessionId', 'Lịch sử luyện tập thiếu sessionId hợp lệ.'),
    courseId: requireGuid(candidate, 'courseId', 'Lịch sử luyện tập thiếu courseId hợp lệ.'),
    courseCode: requireString(candidate, 'courseCode', 'Lịch sử luyện tập thiếu mã môn học.'),
    courseName: requireString(candidate, 'courseName', 'Lịch sử luyện tập thiếu tên môn học.'),
    practiceMode: practiceMode as ApiPracticeMode,
    status: status as PracticeSessionStatus,
    startedAt: requireDateString(
      candidate,
      'startedAt',
      'Thời gian bắt đầu trong lịch sử không hợp lệ.',
    ),
    endedAt: nullableDateString(
      candidate,
      'endedAt',
      'Thời gian kết thúc trong lịch sử không hợp lệ.',
    ),
    totalQuestions,
    answeredQuestions,
    averageScore: nullableNumber(candidate, 'averageScore', 'Điểm trung bình không hợp lệ.'),
    ...(livePersona !== null ? { livePersona } : {}),
    ...(liveDurationSeconds !== undefined ? { liveDurationSeconds } : {}),
    ...(liveOffTopicStrikes !== undefined ? { liveOffTopicStrikes } : {}),
    ...(liveTerminationReason !== null ? { liveTerminationReason } : {}),
    ...(hasLiveSummary !== undefined ? { hasLiveSummary } : {}),
  }
}

function normalizeHistory(payload: unknown): PracticeHistoryItem[] {
  const candidate = unwrapPayload(payload)
  if (!Array.isArray(candidate)) {
    return invalidApiResponse('API không trả về danh sách lịch sử luyện tập hợp lệ.')
  }
  return candidate.map(normalizeHistoryItem)
}

function normalizeCompleteResponse(payload: unknown): CompletePracticeSessionResponse {
  const candidate = requireRecord(
    unwrapPayload(payload),
    'API không trả về xác nhận kết thúc phiên hợp lệ.',
  )
  return {
    message: requireNonEmptyString(
      candidate,
      'message',
      'Phản hồi kết thúc phiên thiếu thông báo.',
    ),
  }
}

function validateStartRequest(payload: StartPracticeSessionRequest): void {
  assertGuid(payload.courseId, 'courseId')
  if (payload.studentId) assertGuid(payload.studentId, 'studentId')
  if (payload.questionCount !== null && payload.questionCount !== undefined) {
    if (!Number.isInteger(payload.questionCount) || payload.questionCount < 1) {
      throw {
        status: 400,
        title: 'Dữ liệu đầu vào không hợp lệ',
        detail: 'Số lượng câu hỏi phải là số nguyên lớn hơn 0.',
      }
    }
  }
}

async function startSession(
  payload: StartPracticeSessionRequest,
): Promise<StartPracticeSessionResponse> {
  validateStartRequest(payload)
  try {
    const response = await apiClient.post<unknown>('/practice/sessions', payload)
    return normalizeStartSession(response.data)
  } catch (error) {
    return rethrowApiError(error, 'Không thể bắt đầu phiên luyện tập.')
  }
}

async function getSession(sessionId: string): Promise<PracticeSessionDetail> {
  assertGuid(sessionId, 'sessionId')
  try {
    const response = await apiClient.get<unknown>(`/practice/sessions/${sessionId}`)
    return normalizeSessionDetail(response.data)
  } catch (error) {
    return rethrowApiError(error, 'Không thể tải chi tiết phiên luyện tập.')
  }
}

async function getNextQuestion(
  sessionId: string,
  studentId?: string,
): Promise<NextPracticeQuestionResponse> {
  assertGuid(sessionId, 'sessionId')
  if (studentId) assertGuid(studentId, 'studentId')
  try {
    const response = await apiClient.post<unknown>(
      `/practice/sessions/${sessionId}/next-question`,
      undefined,
      { params: studentId ? { studentId } : undefined },
    )
    return normalizeNextQuestionResponse(response.data)
  } catch (error) {
    return rethrowApiError(error, 'Không thể lấy câu hỏi luyện tập tiếp theo.')
  }
}

async function submitAnswer(
  sessionId: string,
  payload: SubmitPracticeAnswerRequest,
): Promise<SubmitPracticeAnswerResponse> {
  assertGuid(sessionId, 'sessionId')
  assertGuid(payload.questionId, 'questionId')
  assertGuid(payload.studentId, 'studentId')
  if (payload.parentAnswerId) assertGuid(payload.parentAnswerId, 'parentAnswerId')
  assertAnswerText(payload.answerText, allowsShortAnswer(payload))

  try {
    const response = await apiClient.post<unknown>(
      `/practice/sessions/${sessionId}/answers`,
      payload,
    )
    return normalizeSubmitAnswer(response.data)
  } catch (error) {
    return rethrowApiError(error, 'Không thể nộp câu trả lời luyện tập.')
  }
}

async function submitBatch(sessionId: string, payload: SubmitPracticeBatchRequest): Promise<void> {
  assertGuid(sessionId, 'sessionId')
  assertGuid(payload.studentId, 'studentId')
  if (payload.answers.length === 0) {
    throw {
      status: 400,
      title: 'Dữ liệu đầu vào không hợp lệ',
      detail: 'Danh sách câu trả lời không được để trống.',
    }
  }
  for (const answer of payload.answers) {
    assertGuid(answer.questionId, 'questionId')
    if (answer.parentAnswerId) assertGuid(answer.parentAnswerId, 'parentAnswerId')
    if (answer.answerText.trim().length > 0) {
      assertAnswerText(answer.answerText, allowsShortAnswer(answer))
    }
  }

  try {
    const response = await apiClient.post(`/practice/sessions/${sessionId}/batch-submit`, payload)
    if (response.status !== 202) {
      return invalidApiResponse(
        'Backend không xác nhận tiếp nhận danh sách câu trả lời bằng HTTP 202.',
      )
    }
  } catch (error) {
    return rethrowApiError(error, 'Không thể nộp danh sách câu trả lời luyện tập.')
  }
}

async function completeSession(
  sessionId: string,
  studentId?: string,
): Promise<CompletePracticeSessionResponse> {
  assertGuid(sessionId, 'sessionId')
  if (studentId) assertGuid(studentId, 'studentId')
  try {
    const response = await apiClient.post<unknown>(
      `/practice/sessions/${sessionId}/complete`,
      undefined,
      { params: studentId ? { studentId } : undefined },
    )
    return normalizeCompleteResponse(response.data)
  } catch (error) {
    return rethrowApiError(error, 'Không thể kết thúc phiên luyện tập.')
  }
}

function normalizeRuntimeConfig(value: unknown): PracticeRuntimeConfigDto {
  const record = requireRecord(value, 'Cấu hình luyện tập không hợp lệ.')
  const rawMin = requireInteger(record, 'minMixedPracticeQuestions', 'Thiếu minMixedPracticeQuestions.')
  const rawMax = requireInteger(record, 'maxMixedPracticeQuestions', 'Thiếu maxMixedPracticeQuestions.')
  const clampedMin = Math.min(50, Math.max(3, rawMin))
  const clampedMax = Math.min(50, Math.max(clampedMin, rawMax))
  const rawMaxPerSession = requireInteger(
    record,
    'maxPracticeQuestionsPerSession',
    'Thiếu maxPracticeQuestionsPerSession.',
  )
  const clampedMaxPerSession = Math.min(50, Math.max(1, rawMaxPerSession))
  const rawCourseId = field(record, 'courseId')
  const rawLiveEnabled = field(record, 'liveEnabled')
  const liveEnabled = typeof rawLiveEnabled === 'boolean' ? rawLiveEnabled : undefined
  const liveMaxSessionsPerCoursePerDay = optionalNonNegativeInteger(
    record,
    'liveMaxSessionsPerCoursePerDay',
  )
  const rawLiveRemaining = field(record, 'liveRemainingSessionsTodayForCourse')
  const liveRemainingSessionsTodayForCourse =
    rawLiveRemaining === null
      ? null
      : typeof rawLiveRemaining === 'number' && Number.isInteger(rawLiveRemaining) && rawLiveRemaining >= 0
        ? rawLiveRemaining
        : undefined
  const liveMaxDurationSeconds = optionalNonNegativeInteger(record, 'liveMaxDurationSeconds')
  const liveIdleTimeoutSeconds = optionalNonNegativeInteger(record, 'liveIdleTimeoutSeconds')
  const liveMaxOffTopicStrikes = optionalNonNegativeInteger(record, 'liveMaxOffTopicStrikes')

  return {
    minMixedPracticeQuestions: clampedMin,
    maxMixedPracticeQuestions: clampedMax,
    maxPracticeQuestionsPerSession: clampedMaxPerSession,
    maxPracticeFollowUpQuestions: requireInteger(
      record,
      'maxPracticeFollowUpQuestions',
      'Thiếu maxPracticeFollowUpQuestions.',
    ),
    sessionInactivityTimeoutMinutes: requireInteger(
      record,
      'sessionInactivityTimeoutMinutes',
      'Thiếu sessionInactivityTimeoutMinutes.',
    ),
    transcriptBufferSeconds: requireInteger(
      record,
      'transcriptBufferSeconds',
      'Thiếu transcriptBufferSeconds.',
    ),
    examInputMode: normalizeExamInputMode(field(record, 'examInputMode')),
    courseId: typeof rawCourseId === 'string' && rawCourseId.trim() ? rawCourseId : null,
    ...(liveEnabled !== undefined ? { liveEnabled } : {}),
    ...(liveMaxSessionsPerCoursePerDay !== undefined ? { liveMaxSessionsPerCoursePerDay } : {}),
    ...(liveRemainingSessionsTodayForCourse !== undefined
      ? { liveRemainingSessionsTodayForCourse }
      : {}),
    ...(liveMaxDurationSeconds !== undefined ? { liveMaxDurationSeconds } : {}),
    ...(liveIdleTimeoutSeconds !== undefined ? { liveIdleTimeoutSeconds } : {}),
    ...(liveMaxOffTopicStrikes !== undefined ? { liveMaxOffTopicStrikes } : {}),
  }
}

function normalizeLiveTokenResponse(payload: unknown): CreateLivePracticeTokenResponse {
  const candidate = requireRecord(
    unwrapPayload(payload),
    'API không trả về thông tin phiên Trợ giảng AI Live hợp lệ.',
  )
  const courseCode = requireNonEmptyString(candidate, 'courseCode', 'Phiên trò chuyện thiếu mã môn học.')
  const rawCourseName = nullableString(candidate, 'courseName', 'Tên môn học không hợp lệ.')
  const rawIsEnglish = field(candidate, 'isEnglishCourse')
  const program = field(candidate, 'academicProgramCode')
  const isEnglishCourse =
    typeof rawIsEnglish === 'boolean'
      ? rawIsEnglish
      : isLanguageCourse(courseCode, typeof program === 'string' ? program : undefined)
  const activeClosCount = optionalNonNegativeInteger(candidate, 'activeClosCount') ?? 0

  const rawQuestionId = field(candidate, 'questionId')
  let questionId: string | null = null
  if (typeof rawQuestionId === 'string' && rawQuestionId.trim()) {
    if (!UUID_PATTERN.test(rawQuestionId.trim())) {
      return invalidApiResponse('Mã câu hỏi trong phản hồi phiên Live không hợp lệ.')
    }
    questionId = rawQuestionId.trim()
  }
  const questionTitle = nullableString(candidate, 'questionTitle', 'Tiêu đề câu hỏi không hợp lệ.')
  const questionContent = nullableString(candidate, 'questionContent', 'Nội dung câu hỏi không hợp lệ.')
  const cloCode = nullableString(candidate, 'cloCode', 'Mã CLO phiên trò chuyện không hợp lệ.')
  const persona = optionalLivePersona(candidate, 'persona')

  return {
    sessionId: requireGuid(candidate, 'sessionId', 'Phiên trò chuyện thiếu sessionId hợp lệ.'),
    courseCode,
    courseName: rawCourseName?.trim() || courseCode,
    isEnglishCourse,
    activeClosCount,
    ephemeralToken: requireNonEmptyString(
      candidate,
      'ephemeralToken',
      'Phiên trò chuyện thiếu token kết nối tạm thời.',
    ),
    model: requireNonEmptyString(candidate, 'model', 'Phiên trò chuyện thiếu tên mô hình AI.'),
    expiresAtUtc: requireDateString(
      candidate,
      'expiresAtUtc',
      'Thời hạn token phiên trò chuyện không hợp lệ.',
    ),
    maxDurationSeconds: requireInteger(
      candidate,
      'maxDurationSeconds',
      'Thời lượng tối đa phiên trò chuyện không hợp lệ.',
    ),
    idleTimeoutSeconds: requireInteger(
      candidate,
      'idleTimeoutSeconds',
      'Thời gian chờ im lặng phiên trò chuyện không hợp lệ.',
    ),
    maxOffTopicStrikes: requireInteger(
      candidate,
      'maxOffTopicStrikes',
      'Giới hạn cảnh báo lạc đề không hợp lệ.',
    ),
    remainingSessionsTodayForCourse: requireInteger(
      candidate,
      'remainingSessionsTodayForCourse',
      'Số lượt trò chuyện còn lại hôm nay không hợp lệ.',
    ),
    questionId,
    questionTitle,
    questionContent,
    cloCode,
    persona,
  }
}

function normalizeLiveScorecardDetail(payload: unknown): LivePracticeScorecardDetail {
  const candidate = requireRecord(payload, 'Chi tiết tiêu chí chấm phiên trực tiếp không hợp lệ.')
  const rawMaxScore = nullableNumber(candidate, 'maxScore', 'Điểm tối đa của tiêu chí không hợp lệ.')
  return {
    criterionId: requireGuid(candidate, 'criterionId', 'Chi tiết chấm thiếu criterionId hợp lệ.'),
    criterionName: requireString(candidate, 'criterionName', 'Chi tiết chấm thiếu tên tiêu chí.'),
    score: requireNumber(candidate, 'score', 'Chi tiết chấm thiếu điểm hợp lệ.'),
    maxScore: rawMaxScore ?? 10,
    comment: nullableString(candidate, 'comment', 'Nhận xét tiêu chí không hợp lệ.'),
  }
}

function normalizeLiveCompleteResponse(payload: unknown): CompleteLivePracticeSessionResponse {
  const candidate = requireRecord(
    unwrapPayload(payload),
    'API không trả về kết quả tổng kết phiên Trợ giảng AI Live hợp lệ.',
  )
  const rawDetails = field(candidate, 'details')
  if (rawDetails !== undefined && rawDetails !== null && !Array.isArray(rawDetails)) {
    return invalidApiResponse('Danh sách chi tiết phiên trực tiếp không hợp lệ.')
  }
  const terminationRaw = requireNonEmptyString(
    candidate,
    'terminationReason',
    'Kết quả tổng kết thiếu lý do kết thúc phiên.',
  ).toLowerCase()
  if (!LIVE_STORED_TERMINATION_REASONS.has(terminationRaw as LivePracticeStoredTerminationReason)) {
    return invalidApiResponse('Lý do kết thúc phiên trò chuyện không hợp lệ.')
  }

  const rawAnswerId = field(candidate, 'answerId')
  let answerId: string | null = null
  if (typeof rawAnswerId === 'string' && rawAnswerId.trim()) {
    if (!UUID_PATTERN.test(rawAnswerId.trim())) {
      return invalidApiResponse('Mã answerId trong kết quả phiên Live không hợp lệ.')
    }
    answerId = rawAnswerId.trim()
  }

  const rawSummaryText = nullableString(candidate, 'summaryText', 'Bản tổng kết buổi học không hợp lệ.')
  const rawFeedback = nullableString(candidate, 'feedback', 'Nhận xét phiên trò chuyện không hợp lệ.')
  const summaryText = rawSummaryText ?? rawFeedback ?? ''

  return {
    sessionId: requireGuid(candidate, 'sessionId', 'Kết quả tổng kết thiếu sessionId hợp lệ.'),
    summaryText,
    isSuspicious: requireBoolean(candidate, 'isSuspicious', 'Cờ bất thường không hợp lệ.'),
    suspiciousReason: nullableString(
      candidate,
      'suspiciousReason',
      'Lý do đánh dấu bất thường không hợp lệ.',
    ),
    terminationReason: terminationRaw as LivePracticeStoredTerminationReason,
    offTopicStrikes: requireInteger(
      candidate,
      'offTopicStrikes',
      'Số lần cảnh báo lạc đề không hợp lệ.',
    ),
    durationSeconds: requireInteger(
      candidate,
      'durationSeconds',
      'Thời lượng phiên trò chuyện không hợp lệ.',
    ),
    answerId,
    score: nullableNumber(candidate, 'score', 'Điểm số phiên trực tiếp không hợp lệ.'),
    confidenceScore: nullableNumber(
      candidate,
      'confidenceScore',
      'Độ tin cậy phiên trực tiếp không hợp lệ.',
    ),
    feedback: rawFeedback ?? summaryText,
    details: Array.isArray(rawDetails) ? rawDetails.map(normalizeLiveScorecardDetail) : [],
  }
}

function normalizeLiveAbortResponse(payload: unknown): AbortLivePracticeSessionResponse {
  const candidate = requireRecord(
    unwrapPayload(payload),
    'API không trả về kết quả hủy phiên phỏng vấn hợp lệ.',
  )
  return {
    sessionId: requireGuid(candidate, 'sessionId', 'Kết quả hủy phiên thiếu sessionId hợp lệ.'),
    status: requireNonEmptyString(candidate, 'status', 'Kết quả hủy phiên thiếu trạng thái.'),
    quotaRefunded: requireBoolean(
      candidate,
      'quotaRefunded',
      'Kết quả hủy phiên thiếu trạng thái hoàn lượt.',
    ),
    remainingSessionsTodayForCourse: requireInteger(
      candidate,
      'remainingSessionsTodayForCourse',
      'Kết quả hủy phiên thiếu số lượt còn lại.',
    ),
  }
}

async function createLiveSessionToken(
  payload: CreateLivePracticeTokenRequest,
): Promise<CreateLivePracticeTokenResponse> {
  assertGuid(payload.courseId, 'courseId')
  if (payload.difficulty && !DIFFICULTIES.has(payload.difficulty)) {
    throw {
      status: 400,
      title: 'Dữ liệu đầu vào không hợp lệ',
      detail: 'Mức độ câu hỏi phải là easy, medium hoặc hard.',
    }
  }
  if (payload.persona && !LIVE_PERSONAS.has(payload.persona)) {
    throw {
      status: 400,
      title: 'Dữ liệu đầu vào không hợp lệ',
      detail: 'Vai diễn giám khảo không hợp lệ.',
    }
  }

  try {
    const response = await apiClient.post<unknown>('/practice/live-sessions/token', payload, {
      timeout: LIVE_TOKEN_TIMEOUT_MS,
    })
    return normalizeLiveTokenResponse(response.data)
  } catch (error) {
    return rethrowApiError(error, 'Không thể cấp phiên Trợ giảng AI Live lúc này.')
  }
}

async function completeLiveSession(
  sessionId: string,
  payload: CompleteLivePracticeSessionRequest,
): Promise<CompleteLivePracticeSessionResponse> {
  assertGuid(sessionId, 'sessionId')
  if (!Array.isArray(payload.turns) || payload.turns.length > MAX_LIVE_TURNS) {
    throw {
      status: 422,
      title: 'Dữ liệu hội thoại vượt giới hạn',
      detail: `Số lượt hội thoại không được vượt quá ${MAX_LIVE_TURNS} lượt.`,
    }
  }
  const totalChars = payload.turns.reduce((sum, turn) => sum + (turn.text?.length ?? 0), 0)
  if (totalChars > MAX_LIVE_TRANSCRIPT_CHARS) {
    throw {
      status: 422,
      title: 'Dữ liệu hội thoại vượt giới hạn',
      detail: `Tổng độ dài bản ghi hội thoại không được vượt quá ${MAX_LIVE_TRANSCRIPT_CHARS.toLocaleString('vi-VN')} ký tự.`,
    }
  }
  if (!Number.isInteger(payload.durationSeconds) || payload.durationSeconds < 0) {
    throw {
      status: 422,
      title: 'Dữ liệu đầu vào không hợp lệ',
      detail: 'Thời lượng phiên phỏng vấn không hợp lệ.',
    }
  }
  if (
    !Number.isInteger(payload.offTopicStrikes) ||
    payload.offTopicStrikes < 0 ||
    payload.offTopicStrikes > MAX_LIVE_OFF_TOPIC_STRIKES
  ) {
    throw {
      status: 422,
      title: 'Dữ liệu đầu vào không hợp lệ',
      detail: `Số lần cảnh báo lạc đề phải nằm trong khoảng 0 đến ${MAX_LIVE_OFF_TOPIC_STRIKES}.`,
    }
  }
  if (!LIVE_TERMINATION_REASONS.has(payload.terminationReason)) {
    throw {
      status: 422,
      title: 'Dữ liệu đầu vào không hợp lệ',
      detail: 'Lý do kết thúc phiên phỏng vấn không hợp lệ.',
    }
  }

  try {
    const response = await apiClient.post<unknown>(
      `/practice/live-sessions/${encodeURIComponent(sessionId)}/complete`,
      payload,
      { timeout: LIVE_COMPLETE_TIMEOUT_MS },
    )
    return normalizeLiveCompleteResponse(response.data)
  } catch (error) {
    return rethrowApiError(error, 'Không thể hoàn tất và tạo bản tổng kết buổi trò chuyện.')
  }
}

async function abortLiveSession(
  sessionId: string,
  payload: AbortLivePracticeSessionRequest,
): Promise<AbortLivePracticeSessionResponse> {
  assertGuid(sessionId, 'sessionId')
  try {
    const response = await apiClient.post<unknown>(
      `/practice/live-sessions/${encodeURIComponent(sessionId)}/abort`,
      payload,
      { timeout: LIVE_ABORT_TIMEOUT_MS },
    )
    return normalizeLiveAbortResponse(response.data)
  } catch (error) {
    return rethrowApiError(error, 'Không thể hủy phiên Trợ giảng AI Live.')
  }
}

function sendLiveAbortKeepalive(
  sessionId: string,
  payload: AbortLivePracticeSessionRequest,
): void {
  if (!UUID_PATTERN.test(sessionId) || typeof fetch !== 'function') return

  let accessToken: string | null = null
  if (typeof sessionStorage !== 'undefined') {
    try {
      accessToken = sessionStorage.getItem('access_token')
    } catch {
      accessToken = null
    }
  }

  const baseUrl = (import.meta.env.VITE_API_BASE_URL || '/api/v1').replace(/\/$/, '')
  const url = `${baseUrl}/practice/live-sessions/${encodeURIComponent(sessionId)}/abort`
  const headers: Record<string, string> = { 'Content-Type': 'application/json' }
  if (accessToken) {
    headers.Authorization = `Bearer ${accessToken}`
  }

  void fetch(url, {
    method: 'POST',
    keepalive: true,
    credentials: 'include',
    headers,
    body: JSON.stringify(payload),
  }).catch(() => undefined)
}

async function getRuntimeConfig(courseId?: string): Promise<PracticeRuntimeConfigDto> {
  if (courseId) assertGuid(courseId, 'courseId')
  try {
    const response = await apiClient.get<unknown>('/practice/config', {
      params: courseId ? { courseId } : undefined,
    })
    return normalizeRuntimeConfig(unwrapPayload(response.data))
  } catch (error) {
    return rethrowApiError(error, 'Không thể tải cấu hình luyện tập.')
  }
}

async function getStudentHistory(studentId?: string): Promise<PracticeHistoryItem[]> {
  if (studentId) assertGuid(studentId, 'studentId')
  try {
    const response = await apiClient.get<unknown>('/practice/student/history', {
      params: studentId ? { studentId } : undefined,
    })
    return normalizeHistory(response.data)
  } catch (error) {
    return rethrowApiError(error, 'Không thể tải lịch sử luyện tập.')
  }
}

export const practiceService = {
  getRuntimeConfig,
  startSession,
  getSession,
  getNextQuestion,
  submitAnswer,
  submitBatch,
  submitBatchAnswers: submitBatch,
  completeSession,
  getStudentHistory,
  createLiveSessionToken,
  completeLiveSession,
  abortLiveSession,
  sendLiveAbortKeepalive,
  startPracticeSession: startSession,
  getPracticeSession: getSession,
  submitPracticeAnswer: submitAnswer,
  submitPracticeBatch: submitBatch,
  completePracticeSession: completeSession,
}
