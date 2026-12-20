const STATUS_PREFIX =
  /^(VALIDATION|CONFLICT|BAD[\s_]*REQUEST|UNAUTHORIZED|FORBIDDEN|NOT[\s_]*FOUND|UNPROCESSABLE|LOCKED|INTERNAL[\s_]*SERVER[\s_]*ERROR|ERROR|WARNING|INFO)\s*[:\-–—]\s*/i

const DOMAIN_CODE_PREFIX = /^[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+\s*:\s*/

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
  /\b(?:42[0-9A-Z]{3}|22[0-9]{3}|235\d{2}|42703)\b|column\s+.+\s+does not exist|does not exist|POSITION:\s*\d+|Npgsql|PostgresException|EntityFrameworkCore|SqlException|System\.\w*Exception|at\s+\S+\.cs:line\s+\d+/i

export const SHIFT_CAPACITY_BELOW_ALLOCATION_MESSAGE =
  'Không thể giảm sức chứa thấp hơn số vé hoặc số ghế cao nhất đã cấp.'

export const NETWORK_ERROR_TOAST =
  'Không thể kết nối với máy chủ. Vui lòng kiểm tra kết nối mạng và thử lại.'

export function extractProblemErrorCode(error: unknown): string | null {
  if (typeof error === 'object' && error !== null) {
    if ('code' in error && typeof error.code === 'string' && error.code.trim()) {
      return error.code.trim()
    }
    if ('errorCode' in error && typeof error.errorCode === 'string' && error.errorCode.trim()) {
      return error.errorCode.trim()
    }
  }
  return null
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
      return trimmed
    }
    if (error instanceof Error && error.message.trim()) return error.message.trim()
  }
  return ''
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
    .replace(/\s*\(EndTime\)/gi, '')
    .replace(/chế độ\s+REPLACE/gi, 'chế độ "Thay thế danh sách cũ"')
    .replace(/chế độ\s+APPEND/gi, 'chế độ "Thêm vào danh sách hiện có"')
    .replace(/kho\s+HANDED_OVER/gi, 'bộ đề đã bàn giao')
    .replace(/bộ đề\s+HANDED_OVER/gi, 'bộ đề đã bàn giao')
    .replace(/\s*\(HANDED_OVER\)/gi, '')
    .replace(/trạng thái\s+['"]?scheduled['"]?/gi, 'trạng thái Đã lên lịch')
    .replace(/\s*\(scheduled\)/gi, '')
    .replace(/\s*\(in_progress\)/gi, '')
    .replace(/\s*\(completed\)/gi, '')
    .replace(/\s*\(cancelled\)/gi, '')
    .replace(/\s{2,}/g, ' ')
    .trim()
}

/** Câu người dùng đọc được. Lỗi mạng và chi tiết nội bộ được thay bằng fallback. */
export function userMessage(error: unknown, fallback: string) {
  if (isNetworkError(error)) return fallback
  const detail = stripLeadingErrorPrefixes(readDetail(error))
  if (!detail || TECHNICAL.test(detail)) return fallback
  return humanizeTechnicalTerms(detail)
}

export function clarifyToastText(message: string) {
  if (isNetworkError(message)) return NETWORK_ERROR_TOAST
  const detail = stripLeadingErrorPrefixes(message)
  if (!detail || TECHNICAL.test(detail)) return 'Không thực hiện được thao tác. Vui lòng thử lại.'
  return humanizeTechnicalTerms(detail)
}
