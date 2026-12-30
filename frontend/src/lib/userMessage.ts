const STATUS_PREFIX =
  /^(VALIDATION|CONFLICT|BAD[\s_]*REQUEST|UNAUTHORIZED|FORBIDDEN|NOT[\s_]*FOUND|UNPROCESSABLE|LOCKED|INTERNAL[\s_]*SERVER[\s_]*ERROR|ERROR|WARNING|INFO)\s*[:\-–—]\s*/i

const DOMAIN_CODE_PREFIX = /^[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+\s*[:\-–—]\s*/

function stripLeadingErrorPrefixes(raw: string): string {
  let current = raw.trim()
  for (let i = 0; i < 4; i += 1) {
    const next = current.replace(STATUS_PREFIX, '').replace(DOMAIN_CODE_PREFIX, '').trim()
    if (next === current) break
    current = next
  }
  return current
}

const TECHNICAL =
  /\b(?:42[0-9A-Z]{3}|22[0-9]{3}|235\d{2}|42703)\b|column\s+.+\s+does not exist|does not exist|POSITION:\s*\d+|Npgsql|PostgresException|EntityFrameworkCore|LINQ expression|DbSet<|SqlException|System\.\w*Exception|at\s+\S+\.cs:line\s+\d+/i

export const SHIFT_CAPACITY_BELOW_ALLOCATION_MESSAGE =
  'Không thể giảm sức chứa thấp hơn số vé hoặc số ghế cao nhất đã cấp.'

export const RECOVERY_AND_LOCK_ERROR_MESSAGES: Readonly<Record<string, string>> = {
  FORBIDDEN: 'Bạn không có quyền thực hiện thao tác này.',
  NOT_FOUND: 'Không tìm thấy vé thi hoặc dữ liệu yêu cầu.',
  INCIDENT_NOT_OPEN: 'Sự cố này đã được xử lý hoặc không còn ở trạng thái mở.',
  SYNC_WINDOW_ACTIVE: 'Máy thi vẫn đang trong thời gian đồng bộ hợp lệ, chưa thể cho phép gửi trễ.',
  SESSION_RESUME_REQUIRED: 'Phiên thi đang tạm giữ chờ xác nhận vào lại phòng thi.',
  SESSION_SYNC_ONLY: 'Phiên thi đang ở chế độ chỉ đồng bộ bài đã làm, không thể thao tác thêm.',
  EXAM_ENDED: 'Thời gian làm bài của ca thi hoặc vé thi đã kết thúc.',
  SECTION_CLOSED: 'Phần thi này đã kết thúc và được khóa, không thể thao tác thêm.',
  RESUME_NOT_APPROVED: 'Yêu cầu vào lại phòng thi chưa được Khảo thí phê duyệt.',
  PENDING_ANSWER_SYNC: 'Thí sinh vẫn còn dữ liệu câu trả lời chưa đồng bộ xong về máy chủ.',
  UNRESOLVED_EXAM_INCIDENT: 'Ca thi vẫn còn sự cố phiên thi hoặc đồng bộ chưa được xử lý xong.',
  REASON_REQUIRED: 'Vui lòng nhập lý do xác nhận.',
  INVALID_DECISION: 'Quyết định xử lý sự cố không hợp lệ.',
  INVALID_REQUEST: 'Thông tin yêu cầu xử lý sự cố không hợp lệ.',
  INCIDENT_CONFLICT: 'Sự cố này đang xung đột với trạng thái hiện tại của vé thi.',
  TICKET_NOT_IN_PROGRESS: 'Vé thi không còn ở trạng thái đang làm bài.',
  EXAM_NOT_STARTED: 'Thí sinh chưa bắt đầu làm bài thi trên máy.',
  SESSION_NOT_HELD: 'Phiên thi hiện không ở trạng thái tạm giữ để vào lại.',
  INVALID_INCIDENT: 'Thông tin sự cố ghi nhận không hợp lệ.',
  INVALID_HASH: 'Mã băm SHA-256 của bản ghi không hợp lệ.',
  INVALID_QUESTION: 'Câu hỏi không thuộc bộ đề của vé thi này.',
  INVALID_ITEM: 'Ý câu hỏi không hợp lệ hoặc không thuộc câu hỏi đã chọn.',
  INVALID_COUNT: 'Số lượng câu hỏi đang chờ đồng bộ không hợp lệ.',
  DELIVERY_LOCKED: 'Yêu cầu tải lên câu trả lời này đã bị từ chối hoặc khóa đồng bộ. Vui lòng kiểm tra trạng thái sự cố.',
  RETRY_WINDOW_ACTIVE: 'Phiên làm bài hoặc thời gian đồng bộ của thí sinh vẫn còn hiệu lực.',
  KIOSK_VERSION_UNAVAILABLE: 'Không thể xác minh phiên bản ứng dụng Kiosk trên máy chủ. Vui lòng thử lại sau.',
  VOICE_ONLY_MODE:
    'Môn học áp dụng chế độ chỉ thu giọng nói (VoiceOnly) — không cho phép chỉnh sửa hoặc nhập văn bản thủ công. Vui lòng ghi âm lại.',
}

export const NETWORK_ERROR_TOAST =
  'Không thể kết nối với máy chủ. Vui lòng kiểm tra kết nối mạng và thử lại.'

const AXIOS_TIMEOUT_MESSAGE_REGEX = /timeout of \d+\s*ms exceeded/i
export const TIMEOUT_ERROR_MESSAGE =
  'Yêu cầu xử lý quá lâu (hết thời gian chờ). Vui lòng thử lại sau.'

export function isTimeoutError(error: unknown): boolean {
  const code = extractProblemErrorCode(error)?.toUpperCase()
  if (code === 'ECONNABORTED' || code === 'ETIMEDOUT') return true
  if (typeof error === 'string') return AXIOS_TIMEOUT_MESSAGE_REGEX.test(error)
  if (typeof error === 'object' && error !== null) {
    if (
      'detail' in error &&
      typeof error.detail === 'string' &&
      AXIOS_TIMEOUT_MESSAGE_REGEX.test(error.detail)
    ) {
      return true
    }
    if (error instanceof Error && AXIOS_TIMEOUT_MESSAGE_REGEX.test(error.message)) {
      return true
    }
    if (
      'message' in error &&
      typeof error.message === 'string' &&
      AXIOS_TIMEOUT_MESSAGE_REGEX.test(error.message)
    ) {
      return true
    }
  }
  return false
}

export function extractProblemErrorCode(error: unknown): string | null {
  if (typeof error === 'object' && error !== null) {
    if ('code' in error && typeof error.code === 'string' && error.code.trim()) {
      return error.code.trim()
    }
    if ('errorCode' in error && typeof error.errorCode === 'string' && error.errorCode.trim()) {
      return error.errorCode.trim()
    }
    if ('extensions' in error && typeof error.extensions === 'object' && error.extensions !== null) {
      const ext = error.extensions as Record<string, unknown>
      if (typeof ext.errorCode === 'string' && ext.errorCode.trim()) return ext.errorCode.trim()
      if (typeof ext.code === 'string' && ext.code.trim()) return ext.code.trim()
    }
  }
  return null
}

function mapKnownErrorCode(code: string | null): string | null {
  if (!code) return null
  const normalized = code.trim().toUpperCase()
  if (normalized === 'SHIFT_CAPACITY_BELOW_ALLOCATION') return SHIFT_CAPACITY_BELOW_ALLOCATION_MESSAGE
  return RECOVERY_AND_LOCK_ERROR_MESSAGES[normalized] ?? RECOVERY_AND_LOCK_ERROR_MESSAGES[code] ?? null
}

function readDetail(error: unknown) {
  const code = extractProblemErrorCode(error)
  if (code === 'SHIFT_CAPACITY_BELOW_ALLOCATION') {
    return SHIFT_CAPACITY_BELOW_ALLOCATION_MESSAGE
  }
  if (typeof error === 'string') {
    const trimmed = error.trim()
    if (
      trimmed === 'SHIFT_CAPACITY_BELOW_ALLOCATION' ||
      trimmed.includes('Sức chứa mới không được thấp hơn số vé hoặc số ghế cao nhất đã cấp')
    ) {
      return SHIFT_CAPACITY_BELOW_ALLOCATION_MESSAGE
    }
    return trimmed
  }
  if (typeof error === 'object' && error !== null) {
    if ('detail' in error && typeof error.detail === 'string') {
      const trimmed = error.detail.trim()
      if (
        trimmed === 'SHIFT_CAPACITY_BELOW_ALLOCATION' ||
        trimmed.includes('Sức chứa mới không được thấp hơn số vé hoặc số ghế cao nhất đã cấp')
      ) {
        return SHIFT_CAPACITY_BELOW_ALLOCATION_MESSAGE
      }
      if (trimmed) return trimmed
    }
    if (error instanceof Error && error.message.trim()) return error.message.trim()
  }
  return mapKnownErrorCode(code) ?? ''
}

export function isNetworkError(error: unknown): boolean {
  return extractProblemErrorCode(error) === 'ERR_NETWORK' ||
    /^(?:network\s*error|failed to fetch|load failed|networkerror when attempting to fetch resource)\.?$/i
      .test(stripLeadingErrorPrefixes(readDetail(error)))
}

function humanizeTechnicalTerms(detail: string): string {
  return detail
    .replace(/\s*\(official_exam_candidates\)/gi, '')
    .replace(/\s*\(CourseOffering\)/gi, '')
    .replace(/\s*\(semester_id[^)]*\)/gi, '')
    .replace(/\s*\(examAttemptType\)/gi, '')
    .replace(/\s*\(proctorUserId\)/gi, '')
    .replace(/\s*\(examinerUserId\)/gi, '')
    .replace(/\s*\(DepartmentHeadUserId\)/gi, '')
    .replace(/\s*\(OfficialExamSession\)/gi, '')
    .replace(/\s*\(RealExamSessionShift\)/gi, '')
    .replace(/\s*\(InClassExamShift\)/gi, '')
    .replace(/\s*\((?:CourseId|SemesterId|CloId|CloCode|OrderIndex|Credits|Code|Name|StartDate|EndDate|StartTime|EndTime|Key|Value|Role|StudentCode|department_head|max_mock_exams_per_day|MaxMockExamsPerDay|MaxLivePracticePerDay|ClearMaxLivePracticePerDay|MockExamDurationMinutes|MockExamTotalQuestions|MockExamBloomDistribution|Change Password|ASSIGNED_TO_LECTURER|HANDED_OVER|MF-0[1-5]|PRACTICE|MOCK_EXAM|IN_CLASS_EXAM|OFFICIAL_EXAM)\)/gi, '')
    .replace(/\s*\((?:scheduled|in_progress|closed|completed|cancelled|pending|active|inactive|locked)(?:\s*[/|,]\s*(?:scheduled|in_progress|closed|completed|cancelled|pending|active|inactive|locked))*\)/gi, '')
    .replace(/chế độ\s+REPLACE/gi, 'chế độ "Thay thế danh sách cũ"')
    .replace(/chế độ\s+APPEND/gi, 'chế độ "Thêm vào danh sách hiện có"')
    .replace(/kho\s+HANDED_OVER/gi, 'bộ đề đã bàn giao')
    .replace(/bộ đề\s+HANDED_OVER/gi, 'bộ đề đã bàn giao')
    .replace(/ở trạng thái\s+['"]?scheduled['"]?\s+hoặc\s+['"]?in_progress['"]?/gi, 'đang lên lịch hoặc đang diễn ra')
    .replace(/trạng thái\s+['"]?scheduled['"]?/gi, 'trạng thái Đã lên lịch')
    .replace(/chỉ chấp nhận\s+USER,\s*ROLE\s+hoặc\s+ALL_ACTIVE/gi, 'chỉ hỗ trợ gửi theo tài khoản cụ thể, theo vai trò hoặc toàn bộ tài khoản đang hoạt động')
    .replace(/vai trò\s+student\b/gi, 'vai trò Sinh viên')
    .replace(/vai trò\s+admin\b/gi, 'vai trò Quản trị viên')
    .replace(/Tác vụ DLQ/g, 'Bài chấm lỗi')
    .replace(/tác vụ DLQ/gi, 'bài chấm lỗi')
    .replace(/\s+([.,;:])/g, '$1')
    .replace(/\s{2,}/g, ' ')
    .trim()
}

/** Câu người dùng đọc được. Lỗi mạng và chi tiết nội bộ được thay bằng fallback. */
export function userMessage(error: unknown, fallback: string) {
  if (isTimeoutError(error)) return TIMEOUT_ERROR_MESSAGE
  if (isNetworkError(error)) return fallback
  const detail = stripLeadingErrorPrefixes(readDetail(error))
  const mappedDetail = mapKnownErrorCode(detail)
  if (mappedDetail) return mappedDetail
  const codeMapped = mapKnownErrorCode(extractProblemErrorCode(error))
  if ((!detail || /^Request failed with status code \d+\b/i.test(detail)) && codeMapped) {
    return codeMapped
  }
  if (!detail || TECHNICAL.test(detail)) return fallback
  return humanizeTechnicalTerms(detail) || fallback
}

export function clarifyToastText(message: string) {
  if (isTimeoutError(message)) return TIMEOUT_ERROR_MESSAGE
  if (isNetworkError(message)) return NETWORK_ERROR_TOAST
  const detail = stripLeadingErrorPrefixes(message)
  const mappedDetail = mapKnownErrorCode(detail)
  if (mappedDetail) return mappedDetail
  if (!detail || TECHNICAL.test(detail)) return 'Không thực hiện được thao tác. Vui lòng thử lại.'
  return humanizeTechnicalTerms(detail) || 'Không thực hiện được thao tác. Vui lòng thử lại.'
}
