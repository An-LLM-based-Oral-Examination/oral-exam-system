import { formatViDateTime } from '@/lib/formatViDateTime'
import { userMessage } from '@/lib/userMessage'
import type { ExamPaper, ExamPreparation } from '@/types/examPreparation.types'
export const EXAM_PREPARATION_PATH = '/department-head/exam-structures'
export const PAPER_LABELS: Record<string, string> = {
  DRAFT: 'Bản nháp',
  SUBMITTED_FOR_REVIEW: 'Chờ duyệt',
  NEEDS_REVISION: 'Cần chỉnh sửa',
  REJECTED: 'Từ chối',
  OFFICIAL: 'Đã duyệt',
  HANDED_OVER: 'Đã bàn giao',
}
export const PREPARATION_LABELS: Record<string, string> = {
  REQUESTED: 'Chưa phân công',
  PREPARING: 'Đang chuẩn bị',
  HANDED_OVER: 'Đã bàn giao',
}
export const DIFFICULTY_LABELS: Record<string, string> = {
  easy: 'Dễ',
  medium: 'Trung bình',
  hard: 'Khó',
}
export { formatSectionHeading } from '@/lib/formatSectionHeading'

const PREPARATION_ERROR_PREFIX =
  /^(?:VALIDATION|CONFLICT|NOT_FOUND|FORBIDDEN|UNPROCESSABLE|LOCKED|UNAUTHORIZED|BAD_REQUEST|[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+)\s*[:—–]\s*/

export const MF04_V4_ERROR_MESSAGES: Readonly<Record<string, string>> = {
  FE_RE_QUESTION_CONFLICT:
    'Không thể dùng chung câu hỏi giữa FE và RE của cùng môn trong một học kỳ.',
  QUESTION_TYPE_ARCHETYPE_IN_USE:
    'Không thể đổi kiểu bài học thuật vì loại câu hỏi này đang được câu hỏi hoặc khung đề tham chiếu.',
  SLOT_CARRY_OVER_REQUIRES_STRICT_TIMERS:
    'Chỉ được bật chuyển thời gian dư giữa các vị trí khi Phần thi bật đồng hồ cứng theo vị trí.',
  SLOT_TIMER_REQUIRED:
    'Phần thi đang bật đồng hồ cứng theo vị trí nên mọi vị trí phải khai báo thời lượng tối thiểu 15 giây.',
  SLOT_TIMER_FORBIDDEN_WHEN_SECTION_UNTIMED:
    'Không thể khai báo thời lượng riêng cho vị trí khi Phần thi chưa bật đồng hồ cứng theo vị trí.',
  SLOT_TIMER_EXCEEDS_SECTION_DURATION:
    'Tổng thời lượng các vị trí vượt quá tổng thời lượng của Phần thi.',
  INVALID_PREP_SECONDS: 'Thời gian chuẩn bị đọc ngữ liệu phải nằm trong khoảng 0 đến 600 giây.',
  INVALID_SUB_ITEMS_CORRIDOR:
    'Hành lang số câu hỏi con (tối thiểu–tối đa) không hợp lệ với kiểu bài đã chọn (tối đa 20 câu con).',
  INVALID_MAX_AUDIO_PLAYS: 'Số lượt nghe tệp âm thanh tối đa phải nằm trong khoảng từ 1 đến 5 lần.',
  ARCHETYPE_GRADING_MODE_MISMATCH:
    'Chế độ chấm điểm hoặc tùy chọn câu hỏi phụ không tương thích với kiểu bài học thuật đã chọn.',
  CONTEXT_SOURCE_SLOT_REQUIRED:
    'Kiểu bài trình bày lại / đối chiếu chéo bắt buộc phải chọn vị trí nguồn đứng trước.',
  SLOT_DAG_CYCLE_OR_BACKWARD_REF:
    'Vị trí nguồn đối chiếu phải đứng trước vị trí hiện tại trong khung đề (không được tự trỏ hoặc tạo vòng lặp).',
  PAYLOAD_TOO_LARGE: 'Dung lượng tệp tải lên vượt quá giới hạn cho phép (tối đa 25 MB cho tệp âm thanh).',
  UNSUPPORTED_AUDIO_MEDIA_TYPE:
    'Định dạng tệp âm thanh không được hỗ trợ. Vui lòng chọn tệp MP3, WAV, WebM, OGG, M4A hoặc FLAC hợp lệ.',
  COURSE_ID_REQUIRED:
    'Thiếu mã môn học. Vui lòng chọn môn học trước khi tải tệp âm thanh ngữ liệu.',
  INVALID_AUDIO_OBJECT_KEY:
    'Khóa tệp âm thanh ngữ liệu không hợp lệ hoặc không thuộc đúng môn học hiện tại.',
  STORAGE_UNAVAILABLE:
    'Kho lưu trữ tệp âm thanh hiện tạm thời không khả dụng. Vui lòng thử lại sau ít phút.',
  SUB_ITEMS_COUNT_OUT_OF_RANGE:
    'Số lượng câu hỏi con không nằm trong khoảng tối thiểu–tối đa mà Khung đề quy định cho vị trí này.',
  QUESTION_AUDIO_REQUIRED_FOR_SLOT:
    'Vị trí này yêu cầu tệp âm thanh ngữ liệu. Vui lòng chọn câu có sẵn âm thanh hoặc tải tệp âm thanh lên.',
  INVALID_QUESTION_ITEMS:
    'Danh sách câu hỏi con không hợp lệ (thứ tự, nội dung hoặc trọng số nội bộ phải lớn hơn 0).',
  QUESTION_ITEM_REQUIRED:
    'Vui lòng chọn đúng câu hỏi con cần nộp bài trước khi ghi nhận câu trả lời.',
  QUESTION_ITEM_INVALID:
    'Câu hỏi con không hợp lệ hoặc không thuộc câu hỏi đang làm bài.',
  INVALID_AUTHORING_CONFIG_JSON:
    'Cấu hình mở rộng của câu hỏi (ví dụ giới hạn số từ bài viết) không đúng định dạng JSON hợp lệ.',
  INVALID_DRAFT_VERSION:
    'Phiên bản bản nháp bài viết không hợp lệ (bắt buộc là số nguyên từ 1 trở lên).',
  SLOT_NOT_STARTED: 'Vị trí câu hỏi này chưa được kích hoạt.',
  SLOT_NOT_TIMED_OUT: 'Vị trí câu hỏi này chưa hết thời gian theo đồng hồ máy chủ.',
  SLOT_PREPARING: 'Chưa hết thời gian chuẩn bị.',
  UNANSWERED_QUESTIONS_IN_SLOT:
    'Vẫn còn câu hỏi chưa hoàn tất trong vị trí này. Hãy xác nhận nếu bạn muốn chuyển tiếp.',
  SLOT_NOT_FOUND: 'Không tìm thấy vị trí câu hỏi tương ứng trên vé thi.',
  SLOT_LOCKED: 'Vị trí câu hỏi này đã hết giờ và được khóa tự động.',
  SECTION_LOCKED: 'Phần thi này đã hết giờ và được khóa tự động.',
  AUDIO_PLAY_LIMIT_EXCEEDED: 'Bạn đã dùng hết số lượt nghe tệp âm thanh cho phép ở vị trí này.',
  SLOT_AUDIO_NOT_CONFIGURED: 'Vị trí câu hỏi này không cấu hình tệp âm thanh nghe có giới hạn lượt.',
  STALE_DRAFT_VERSION:
    'Phiên bản bản nháp bài viết cũ hơn máy chủ. Hệ thống sẽ đồng bộ lại bản mới nhất.',
  WRITING_NOT_ALLOWED_FOR_SLOT: 'Vị trí câu hỏi này không phải dạng bài viết luận văn bản.',
  SUBMISSION_ALREADY_EXISTS: 'Câu hỏi này đã có bài nộp chính thức và không thể nộp trùng lặp.',
  AUDIO_ALREADY_SEALED: 'Tệp ghi âm của bài thi đã được niêm phong và không thể ghi đè.',
  TICKET_NOT_IN_PROGRESS: 'Vé thi hiện không ở trạng thái đang làm bài.',
  SHIFT_NOT_OPEN: 'Ca thi chưa mở hoặc chưa tới thời điểm làm bài.',
  SHIFT_CLOSED: 'Ca thi đã kết thúc hoặc đã bị đóng.',
  EXAM_SET_NOT_ASSIGNED: 'Vé thi chưa được gán bộ đề thi chính thức.',
} as const

function normalizeErrorCodeToken(raw: string): string {
  const trimmed = raw.trim()
  if (!trimmed) return ''
  const withoutQueryOrHash = trimmed.split(/[?#]/, 1)[0].replace(/\/+$/, '')
  const slugSegment = withoutQueryOrHash.includes('/')
    ? (withoutQueryOrHash.split('/').pop() ?? withoutQueryOrHash)
    : withoutQueryOrHash
  return slugSegment.replace(/-/g, '_').toUpperCase()
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

function collectErrorSources(error: unknown): Record<string, unknown>[] {
  const root = asRecord(error)
  if (!root) return []
  const sources: Record<string, unknown>[] = []
  const seen = new Set<Record<string, unknown>>()

  const pushUnique = (candidate: unknown) => {
    const rec = asRecord(candidate)
    if (!rec || seen.has(rec)) return
    seen.add(rec)
    sources.push(rec)
  }

  const response = asRecord(root.response)
  const responseData = asRecord(response?.data)
  const data = asRecord(root.data)
  const problem = asRecord(root.problem)
  const responseProblem = asRecord(responseData?.problem)
  const cause = asRecord(root.cause)

  // Ưu tiên payload RFC 7807 sâu nhất trước, rồi mới tới bản ghi gốc
  pushUnique(responseProblem)
  pushUnique(responseData)
  pushUnique(problem)
  pushUnique(data)
  pushUnique(root)
  pushUnique(cause)
  return sources
}

export function extractMf04ErrorCode(error: unknown): string | null {
  if (typeof error === 'string') {
    const normalized = normalizeErrorCodeToken(error)
    if (normalized && normalized in MF04_V4_ERROR_MESSAGES) {
      return normalized
    }
    const match = error.match(/\b([A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+)\b/)
    return match?.[1] && match[1] in MF04_V4_ERROR_MESSAGES ? match[1] : null
  }

  const sources = collectErrorSources(error)
  if (sources.length === 0) return null

  for (const source of sources) {
    const extensions = asRecord(source.extensions) ?? asRecord(source.Extensions)
    const candidates = [
      extensions?.errorCode,
      extensions?.ErrorCode,
      extensions?.code,
      extensions?.Code,
      source.errorCode,
      source.ErrorCode,
      source.code,
      source.Code,
      source.type,
      source.Type,
    ]
    for (const candidate of candidates) {
      if (typeof candidate === 'string' && candidate.trim()) {
        const normalized = normalizeErrorCodeToken(candidate)
        if (normalized && normalized in MF04_V4_ERROR_MESSAGES) {
          return normalized
        }
      }
    }
  }

  for (const source of sources) {
    const rawDetail =
      typeof source.detail === 'string'
        ? source.detail
        : typeof source.Detail === 'string'
          ? source.Detail
          : typeof source.message === 'string'
            ? source.message
            : ''
    const prefixMatch = rawDetail.match(/\b([A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+)\b/)
    if (prefixMatch?.[1] && prefixMatch[1] in MF04_V4_ERROR_MESSAGES) {
      return prefixMatch[1]
    }
  }
  return null
}

function stripErrorPrefixes(message: string): string {
  let cleaned = message.trim()
  for (let i = 0; i < 3; i += 1) {
    const next = cleaned.replace(PREPARATION_ERROR_PREFIX, '').trim()
    if (next === cleaned) break
    cleaned = next
  }
  return cleaned
}

const GENERIC_AXIOS_STATUS_MESSAGE = /^Request failed with status code \d+\b/i

function extractPayloadDetail(error: unknown): string {
  const root = asRecord(error)
  const sources = collectErrorSources(error)
  for (const source of sources) {
    for (const key of ['detail', 'Detail', 'error', 'Error']) {
      const value = source[key]
      if (typeof value === 'string' && value.trim()) {
        return value.trim()
      }
    }
  }
  for (const source of sources) {
    if (source === root) continue
    for (const key of ['message', 'Message']) {
      const value = source[key]
      if (typeof value === 'string' && value.trim()) {
        return value.trim()
      }
    }
  }
  return ''
}

export function translateMf04V4Error(
  error: unknown,
  fallback = 'Không thể xử lý yêu cầu. Vui lòng thử lại.',
): string {
  const code = extractMf04ErrorCode(error)
  const mappedMessage = code ? MF04_V4_ERROR_MESSAGES[code] : undefined
  const payloadDetail = stripErrorPrefixes(extractPayloadDetail(error))

  if (mappedMessage) {
    if (
      payloadDetail &&
      payloadDetail !== code &&
      !/^[A-Z0-9_:\-—–]+$/.test(payloadDetail) &&
      !GENERIC_AXIOS_STATUS_MESSAGE.test(payloadDetail)
    ) {
      return payloadDetail
    }
    return mappedMessage
  }

  if (payloadDetail && !GENERIC_AXIOS_STATUS_MESSAGE.test(payloadDetail)) {
    return payloadDetail
  }

  const rawMessage = stripErrorPrefixes(userMessage(error, ''))
  if (rawMessage && !GENERIC_AXIOS_STATUS_MESSAGE.test(rawMessage)) {
    return rawMessage
  }
  return fallback
}

export function mapMf04ErrorMessage(
  errorOrCode: unknown,
  fallback = 'Không thể xử lý yêu cầu. Vui lòng thử lại.',
): string {
  if (typeof errorOrCode === 'string') {
    const normalized = normalizeErrorCodeToken(errorOrCode)
    if (normalized && normalized in MF04_V4_ERROR_MESSAGES) {
      return MF04_V4_ERROR_MESSAGES[normalized]
    }
  }
  return translateMf04V4Error(errorOrCode, fallback)
}

export function preparationError(error: unknown) {
  return translateMf04V4Error(error, 'Không thể tải dữ liệu. Vui lòng thử lại.')
}
export function preparationDate(value?: string | null) {
  if (!value || !Number.isFinite(Date.parse(value))) return '—'
  return formatViDateTime(new Date(value), { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })
}
export function departmentPreparationStatus(item: ExamPreparation) {
  const delivered = Math.max(item.handedOverSetCount ?? 0, getHandedOverSetIds(item).size)
  const legacyHandover = item.status === 'HANDED_OVER' && !item.handedOverSets && delivered === 0
  if (legacyHandover || (delivered > 0 && delivered >= item.requiredSetCount)) return 'HANDED_OVER'
  // Bank availability does not tell us whether a lecturer has been assigned.
  return item.assignments?.length ? 'PREPARING' : 'REQUESTED'
}

export function preparationMatches(item: ExamPreparation, value: string) {
  return !value || departmentPreparationStatus(item) === value
}
export function getHandedOverSetIds(
  preparation?: Pick<ExamPreparation, 'handedOverSets'> | null,
): ReadonlySet<string> {
  return new Set(
    (preparation?.handedOverSets ?? [])
      .map((item) => item.examSetId)
      .filter((id): id is string => typeof id === 'string' && id.trim().length > 0),
  )
}
export function isPaperHandedOver(
  paper: Pick<ExamPaper, 'id' | 'status' | 'handedOverAt'>,
  handedOverSetIds?: ReadonlySet<string> | null,
): boolean {
  return Boolean(
    handedOverSetIds?.has(paper.id) || paper.handedOverAt || paper.status === 'HANDED_OVER',
  )
}
function isHandedOverIdSet(
  value: ExamPreparation | ReadonlySet<string> | null | undefined,
): value is ReadonlySet<string> {
  return value instanceof Set
}
export function isDeliverable(
  paper: ExamPaper,
  preparationOrHandedOverIds?: ExamPreparation | ReadonlySet<string> | null,
  handedOverSetIds?: ReadonlySet<string> | null,
): boolean {
  if (!paper.isActive || paper.isSampleSet || paper.status !== 'OFFICIAL') {
    return false
  }
  const resolvedHandedOverIds = isHandedOverIdSet(preparationOrHandedOverIds)
    ? preparationOrHandedOverIds
    : (handedOverSetIds ?? getHandedOverSetIds(preparationOrHandedOverIds))
  if (isPaperHandedOver(paper, resolvedHandedOverIds)) {
    return false
  }
  if (preparationOrHandedOverIds && !isHandedOverIdSet(preparationOrHandedOverIds)) {
    if (paper.courseId !== preparationOrHandedOverIds.courseId) {
      return false
    }
    if (
      preparationOrHandedOverIds.examStructureId &&
      paper.structureId !== preparationOrHandedOverIds.examStructureId
    ) {
      return false
    }
  }
  return true
}
export function localDateTime(value: string) {
  const date = new Date(value)
  if (!Number.isFinite(date.getTime())) return ''
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60000)
  return local.toISOString().slice(0, 16)
}

export function isValidExamDeadline(value: string, maximum: string, now = Date.now()) {
  const time = Date.parse(value)
  return Number.isFinite(time) && time > now && time <= Date.parse(maximum)
}

export const similarityTone = (percent: number) =>
  percent >= 80
    ? 'border-[#f3bdc9] bg-[#fff1f3] text-[#b73550]'
    : percent >= 70
      ? 'border-[#efd092] bg-[#fff7e6] text-[#94600e]'
      : 'border-[#b8e3d5] bg-[#edf9f4] text-[#14765e]'
