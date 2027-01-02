import { formatViDateTime } from '@/lib/formatViDateTime'
import type { SemesterOption } from '@/types/class.types'
import { eoUi } from './eoUi'

export interface StatusMeta {
  label: string
  chipClass: string
}

export function isSemesterOpenForSetup(
  semester: Pick<SemesterOption, 'isActive' | 'endDate'>,
  now: Date = new Date(),
): boolean {
  const endDate = semester.endDate?.slice(0, 10) ?? ''
  if (!semester.isActive || !/^\d{4}-\d{2}-\d{2}$/.test(endDate)) return false

  const vietnamDateParts = new Intl.DateTimeFormat('en', {
    timeZone: 'Asia/Ho_Chi_Minh',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now)
  const partsByType = new Map(vietnamDateParts.map((part) => [part.type, part.value]))
  const todayInVietnam = `${partsByType.get('year')}-${partsByType.get('month')}-${partsByType.get('day')}`
  return todayInVietnam <= endDate
}

export function formatEoDateTime(value?: string | null): string {
  if (!value) return '—'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  return formatViDateTime(date, {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  })
}

export function formatEoDate(value?: string | null): string {
  if (!value) return '—'
  const trimmed = value.trim()
  const dateOnlyMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed)
  if (dateOnlyMatch) {
    return `${dateOnlyMatch[3]}/${dateOnlyMatch[2]}/${dateOnlyMatch[1]}`
  }
  const date = new Date(trimmed)
  if (Number.isNaN(date.getTime())) return value
  return new Intl.DateTimeFormat('vi-VN', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).format(date)
}

export function formatEoTimeRange(startTime?: string | null, endTime?: string | null): string {
  if (!startTime) return '—'
  const start = new Date(startTime)
  if (Number.isNaN(start.getTime())) return startTime
  const dateFormatter = new Intl.DateTimeFormat('vi-VN', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  })
  const clockFormatter = new Intl.DateTimeFormat('vi-VN', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  })
  const datePart = dateFormatter.format(start)
  const startClock = clockFormatter.format(start)
  if (!endTime) return `${datePart} · ${startClock}`
  const end = new Date(endTime)
  if (Number.isNaN(end.getTime())) return `${datePart} · ${startClock}`
  const endDatePart = dateFormatter.format(end)
  const endClock = clockFormatter.format(end)
  if (endDatePart !== datePart) {
    return `${datePart} · ${startClock} – ${endDatePart} · ${endClock}`
  }
  return `${datePart} · ${startClock}–${endClock}`
}

export function getShiftStatusMeta(status?: string | null): StatusMeta {
  switch ((status ?? '').trim().toLowerCase()) {
    case 'in_progress':
      return {
        label: 'Đang diễn ra',
        chipClass: eoUi.pillSuccess,
      }
    case 'completed':
      return { label: 'Đã kết thúc', chipClass: eoUi.pillNeutral }
    case 'cancelled':
      return { label: 'Đã hủy', chipClass: eoUi.pillDanger }
    case 'scheduled':
    default:
      return { label: 'Đã lên lịch', chipClass: eoUi.pillBrand }
  }
}

export function getSessionStatusMeta(status?: string | null): StatusMeta {
  switch ((status ?? '').trim().toLowerCase()) {
    case 'in_progress':
      return {
        label: 'Đang diễn ra',
        chipClass: eoUi.pillWarning,
      }
    case 'grading':
      return {
        label: 'Đang chấm bài',
        chipClass: eoUi.pillBrand,
      }
    case 'auditing':
      return {
        label: 'Đang hậu kiểm',
        chipClass: eoUi.pillBrand,
      }
    case 'concluded':
    case 'completed':
      return { label: 'Đã kết thúc', chipClass: eoUi.pillDanger }
    case 'cancelled':
      return { label: 'Đã hủy', chipClass: eoUi.pillDanger }
    case 'overdue':
      return { label: 'Quá lịch thi', chipClass: eoUi.pillWarning }
    case 'scheduled':
      return { label: 'Đã lên lịch', chipClass: eoUi.pillBrand }
    default:
      return { label: 'Chưa xác định', chipClass: eoUi.pillNeutral }
  }
}

export function getOperationalStageMeta(stage?: string | null): StatusMeta {
  switch ((stage ?? '').trim().toUpperCase()) {
    case 'CANCELLED':
      return { label: 'Đợt thi đã hủy', chipClass: eoUi.pillDanger }
    case 'CONCLUDED':
      return { label: 'Đã hoàn tất', chipClass: eoUi.pillSuccess }
    case 'READY':
      return { label: 'Sẵn sàng thi', chipClass: eoUi.pillSuccess }
    case 'IN_PROGRESS':
      return { label: 'Đang diễn ra', chipClass: eoUi.pillBrand }
    case 'AWAITING_AUDIT':
      return { label: 'Chờ hậu kiểm', chipClass: eoUi.pillWarning }
    case 'AWAITING_PUBLISH':
      return { label: 'Chờ công bố', chipClass: eoUi.pillWarning }
    case 'PREPARING':
      return { label: 'Đang chuẩn bị', chipClass: eoUi.pillBrand }
    default:
      return { label: 'Chưa xác định', chipClass: eoUi.pillNeutral }
  }
}

export function getTicketStatusMeta(status?: string | null): StatusMeta {
  switch ((status ?? '').trim().toUpperCase()) {
    case 'IN_PROGRESS':
      return {
        label: 'Đang thi',
        chipClass: eoUi.pillWarning,
      }
    case 'SUBMITTED':
      return { label: 'Đã nộp', chipClass: eoUi.pillBrand }
    case 'AI_GRADED':
      return { label: 'Đã chấm AI', chipClass: eoUi.pillBrand }
    case 'AUDITED':
      return { label: 'Đã hậu kiểm', chipClass: eoUi.pillSuccess }
    case 'PUBLISHED':
      return { label: 'Đã công bố', chipClass: eoUi.pillSuccess }
    case 'LOCKED':
      return { label: 'Đình chỉ', chipClass: eoUi.pillDanger }
    case 'SCHEDULED':
    default:
      return { label: 'Chưa vào thi', chipClass: eoUi.pillNeutral }
  }
}

export function getExamSetStatusLabel(status?: string | null): string {
  switch ((status ?? '').trim().toUpperCase()) {
    case 'HANDED_OVER':
      return 'Đã bàn giao'
    case 'OFFICIAL':
      return 'Chính thức'
    default:
      return status || '—'
  }
}

export function formatAttemptTypeLabel(attempt?: string | null): string {
  return (attempt ?? '').trim().toUpperCase() === 'RE' ? 'Thi lại' : 'Thi lần 1'
}

export function formatRoomLabLabel(roomLab?: string | null): string {
  const trimmed = (roomLab ?? '').trim()
  if (!trimmed) return '—'
  return /^(phòng|phong)(?:[\s-]|$)/i.test(trimmed) ? trimmed : `Phòng ${trimmed}`
}

export function formatExamWaveBlockLabel(block?: string | null): string {
  return block === 'B3W' ? 'Học kỳ rút gọn (3 tuần)' : 'Học kỳ chính (10 tuần)'
}

export function formatPreparationStatusLabel(status?: string | null): string {
  switch ((status ?? '').trim().toUpperCase()) {
    case 'HANDED_OVER':
      return 'Đã bàn giao đề'
    case 'READY_FOR_HANDOVER':
      return 'Đủ đề bàn giao'
    case 'APPROVED':
      return 'Đã duyệt đủ đề'
    case 'CONFIGURED':
      return 'Đã cấu hình khung đề'
    case 'IN_PROGRESS':
      return 'Đang chuẩn bị đề'
    case 'REQUESTED':
    case 'PENDING':
      return 'Đã gửi yêu cầu'
    default:
      return status || 'Đang xử lý'
  }
}

export function formatDlqStatusLabel(status?: string | null): string {
  switch ((status ?? '').trim().toLowerCase()) {
    case 'resolved':
      return 'Đã xử lý'
    case 'abandoned':
      return 'Đã đóng'
    case 'pending':
    default:
      return 'Chờ xử lý'
  }
}

export function formatDlqTaskTypeLabel(taskType?: string | null): string {
  switch ((taskType ?? '').trim().toUpperCase()) {
    case 'OFFICIAL_GRADING':
    case 'OFFICIAL_EXAM_GRADING':
    case 'OFFICIALEXAMGRADING':
      return 'Chấm bài thi chính thức'
    case 'STT_TRANSCRIPTION':
    case 'WHISPER_STT':
      return 'Nhận diện giọng nói bài thi'
    default:
      return 'Bài chấm thi chính thức'
  }
}

export const OFFICIAL_ANTI_CHEAT_EVENT_LABELS: Readonly<Record<string, string>> = {
  WINDOW_BLUR: 'Rời cửa sổ thi',
  TAB_SWITCH: 'Chuyển cửa sổ / tab',
  TAB_SWITCH_OR_BLUR: 'Chuyển cửa sổ / rời màn hình',
  FULLSCREEN_EXIT: 'Thoát toàn màn hình',
  MULTI_MONITOR: 'Phát hiện nhiều màn hình',
  VM_DETECTED: 'Phát hiện máy ảo',
  REMOTE_CONTROL: 'Phát hiện điều khiển từ xa',
  REMOTE_TOOL_BACKGROUND: 'Công cụ điều khiển từ xa chạy nền',
  REMOTE_DESKTOP: 'Phát hiện điều khiển từ xa',
  DISALLOWED_PROCESS: 'Phát hiện ứng dụng bị cấm',
  AUDIO_TAMPER: 'Nghi vấn can thiệp âm thanh',
  HEARTBEAT_TIMEOUT: 'Mất tín hiệu kết nối thiết bị',
  DEVICE_DISCONNECTION: 'Ngắt kết nối thiết bị',
  MULTIPLE_FACES: 'Phát hiện nhiều khuôn mặt',
  VOICE_DETECTED: 'Phát hiện giọng nói lạ',
  UNAUTHORIZED_DEVICE: 'Sử dụng thiết bị / tài liệu cấm',
  IDENTITY_MISMATCH: 'Sai lệch thẻ SV / CCCD',
  PROCTOR_REPORTED_VIOLATION: 'Giám thị lập biên bản vi phạm',
  PROCTOR_REPORT: 'Giám thị lập biên bản',
  CAMERA_UNAVAILABLE_AT_CHECKIN: 'Thiếu camera khi vào thi (cần đối chiếu thẻ SV)',
}

export function formatAntiCheatEventLabel(eventType?: string | null): string {
  const normalized = (eventType ?? '').trim().toUpperCase()
  if (!normalized) return 'Cảnh báo quy chế'
  return OFFICIAL_ANTI_CHEAT_EVENT_LABELS[normalized] ?? 'Cảnh báo quy chế'
}

export function isSuspendedOverrideReason(reason?: string | null): boolean {
  return /^\[SUSPENDED/i.test((reason ?? '').trim())
}

export function isAbsentOverrideReason(reason?: string | null): boolean {
  return /^\[ABSENT\]/i.test((reason ?? '').trim())
}

export function formatAbsentReason(reason?: string | null): string {
  const trimmed = (reason ?? '').trim()
  if (!trimmed) return 'Sinh viên vắng thi (0.00đ)'
  const match = /^\[ABSENT\]\s*(.*)$/i.exec(trimmed)
  if (match) {
    const detail = match[1]?.trim()
    return detail ? `Vắng thi: ${detail}` : 'Sinh viên vắng thi (0.00đ)'
  }
  return trimmed
}

export function formatShiftAuditActionLabel(action?: string | null): string {
  const normalized = (action ?? '').trim().toUpperCase()
  switch (normalized) {
    case 'OFFICIAL_SHIFT_STAFF_REASSIGNED':
    case 'REASSIGN_SHIFT_STAFF':
    case 'REASSIGN_STAFF':
    case 'UPDATE_SHIFT_STAFF':
      return 'Đổi Giám thị / Giám khảo'
    case 'KIOSK_TICKET_UNSUSPENDED':
    case 'UNSUSPEND_TICKET':
    case 'UNSUSPEND_EXAM_TICKET':
      return 'Gỡ đình chỉ vé thi'
    case 'KIOSK_TICKET_SUSPENDED':
    case 'SUSPEND_TICKET':
    case 'SUSPEND_EXAM_TICKET':
      return 'Đình chỉ thi'
    case 'OFFICIAL_SHIFT_ABSENT_MARKED':
    case 'MARK_ABSENT':
    case 'MARK_ABSENT_TICKETS':
      return 'Chốt vắng thi (0đ)'
    case 'SHIFT_GRADING_FINALIZED':
    case 'FINALIZE_GRADING':
    case 'FINALIZE_SHIFT_GRADING':
      return 'Chốt điểm toàn ca'
    case 'PUBLISH_GRADES':
    case 'PUBLISH_SHIFT_GRADES':
      return 'Công bố điểm ca thi'
    case 'OFFICIAL_TICKET_DEVICE_UNLOCKED':
    case 'UNLOCK_DEVICE':
    case 'UNLOCK_TICKET_DEVICE':
      return 'Mở khóa thiết bị BYOD'
    case 'EMERGENCY_EXIT_CHALLENGE':
    case 'ISSUE_EMERGENCY_EXIT_CHALLENGE':
    case 'EMERGENCY_EXIT_CHALLENGE_ISSUED':
    case 'KIOSK_EMERGENCY_EXIT_CHALLENGE_ISSUED':
      return 'Cấp mã thoát khẩn cấp'
    case 'EMERGENCY_EXIT_CHALLENGE_CONSUMED':
    case 'KIOSK_EMERGENCY_EXIT_CHALLENGE_CONSUMED':
      return 'Đã dùng mã thoát khẩn cấp'
    case 'OVERRIDE_EXAM_SCORE':
    case 'OVERRIDE_SCORE':
      return 'Hậu kiểm điểm'
    case 'LOCK_TICKET_GRADE':
    case 'LOCK_TICKET':
      return 'Khóa điểm vé thi'
    case 'PROCTOR_ATTENDANCE_UPDATED':
      return 'Cập nhật điểm danh phòng thi'
    case 'KIOSK_RECORDING_ACCEPTED':
      return 'Đã tiếp nhận bản ghi âm'
    case 'KIOSK_QUESTION_AUDIO_UPLOAD_AUTHORIZED':
    case 'KIOSK_AUDIO_UPLOAD_AUTHORIZED':
      return 'Cấp quyền tải bản ghi âm'
    case 'OFFICIAL_EXAM_SHIFT_AUTO_CLOSED':
      return 'Hệ thống tự động kết thúc ca hết giờ'
    case 'SHIFT_CLOSE_DEMOTE_UNCHECKED_IN_TICKET':
      return 'Hạ vé chưa vào Kiosk về Chưa vào thi'
    default:
      return 'Hoạt động trong ca thi'
  }
}

type AuditDetailRecord = Record<string, unknown>

function parseAuditDetailRecord(value: string): AuditDetailRecord | null {
  try {
    const parsed: unknown = JSON.parse(value)
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as AuditDetailRecord)
      : null
  } catch {
    return null
  }
}

function readAuditString(record: AuditDetailRecord, key: string): string | null {
  const value = record[key]
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

function readAuditNumber(record: AuditDetailRecord, key: string): number | null {
  const value = record[key]
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

function formatAuditStatus(status?: string | null): string | null {
  switch ((status ?? '').trim().toUpperCase()) {
    case 'IN_PROGRESS':
      return 'Đang làm bài thi'
    case 'SCHEDULED':
      return 'Chưa vào thi'
    case 'SUBMITTED':
      return 'Đã nộp bài'
    case 'AI_GRADED':
      return 'Đã chấm tự động'
    case 'AUDITED':
      return 'Đã hậu kiểm'
    case 'PUBLISHED':
      return 'Đã công bố điểm'
    case 'LOCKED':
      return 'Đã đình chỉ'
    default:
      return null
  }
}

function formatStructuredAuditDetail(action: string, record: AuditDetailRecord): string | null {
  if (action === 'LOCK_TICKET_GRADE' || action === 'LOCK_TICKET') {
    if (record.is_locked === true) return 'Điểm bài thi đã được khóa.'
    if (record.is_locked === false) return 'Điểm bài thi đã được mở khóa.'
  }

  if (action === 'KIOSK_RECORDING_ACCEPTED') {
    const questionOrder = readAuditNumber(record, 'questionOrder')
    const takeNumber = readAuditNumber(record, 'selectedTakeNumber')
    const recordingCount = readAuditNumber(record, 'recordingCount')
    const details = [
      questionOrder !== null && questionOrder > 0 ? `Câu hỏi ${questionOrder}` : null,
      takeNumber !== null ? `Lượt ghi thứ ${takeNumber}` : null,
      recordingCount !== null ? `${recordingCount} bản ghi được tiếp nhận` : null,
    ].filter((part): part is string => Boolean(part))
    return details.length > 0 ? details.join(' · ') : 'Bản ghi âm đã được tiếp nhận.'
  }

  if (
    action === 'KIOSK_QUESTION_AUDIO_UPLOAD_AUTHORIZED' ||
    action === 'KIOSK_AUDIO_UPLOAD_AUTHORIZED'
  ) {
    return 'Quyền tải bản ghi âm lên hệ thống đã được cấp.'
  }

  const details: string[] = []
  const studentCode = readAuditString(record, 'studentCode')
  const proctorName = readAuditString(record, 'proctorName')
  const examinerName = readAuditString(record, 'examinerName')
  const markedCount = readAuditNumber(record, 'markedCount')
  const finalizedCount = readAuditNumber(record, 'finalizedCount')
  const autoSubmittedCount = readAuditNumber(record, 'autoSubmittedCount')
  const demotedCount = readAuditNumber(record, 'demotedToScheduledCount')
  const status = formatAuditStatus(readAuditString(record, 'newStatus'))
  const reason = readAuditString(record, 'reason')

  if (studentCode) details.push(`SV ${studentCode}`)
  if (proctorName) details.push(`Giám thị: ${proctorName}`)
  if (examinerName) details.push(`Giám khảo: ${examinerName}`)
  if (markedCount !== null) details.push(`Đã chốt vắng ${markedCount} thí sinh`)
  if (finalizedCount !== null) details.push(`Đã chốt điểm ${finalizedCount} bài`)
  if (autoSubmittedCount !== null) details.push(`Đã tự nộp ${autoSubmittedCount} bài`)
  if (demotedCount !== null && demotedCount > 0) details.push(`Đưa ${demotedCount} vé về trạng thái chưa vào thi`)
  if (status) details.push(`Trạng thái mới: ${status}`)
  if (reason) details.push(`Lý do: ${reason}`)

  return details.length > 0 ? details.join(' · ') : null
}

function formatKeyValueAuditDetail(action: string, detail: string): string | null {
  const pairs = detail
    .split(';')
    .map((part) => part.split('=').map((value) => value.trim()))
  if (pairs.some(([key]) => !key || !/^[A-Za-z][A-Za-z0-9_]*$/.test(key))) return null

  const values = new Map(pairs.map(([key, value]) => [key.toLowerCase(), value?.trim() ?? '']))
  const lockValue = values.get('is_locked')?.toLowerCase()
  if (action === 'LOCK_TICKET_GRADE' || action === 'LOCK_TICKET') {
    if (lockValue === 'true') return 'Điểm bài thi đã được khóa.'
    if (lockValue === 'false') return 'Điểm bài thi đã được mở khóa.'
  }

  const seatNumber = values.get('seat_number')
  const status = formatAuditStatus(values.get('status'))
  const details: string[] = []
  if (seatNumber && /^\d+$/.test(seatNumber)) details.push(`Ghế số ${seatNumber}`)
  if (status) details.push(status)
  return details.length > 0 ? details.join(' · ') : null
}

export function formatShiftAuditDetail(action?: string | null, detail?: string | null): string | null {
  const trimmed = (detail ?? '').trim()
  if (!trimmed) return null

  const normalizedAction = (action ?? '').trim().toUpperCase()
  if (normalizedAction === 'KIOSK_TICKET_SUSPENDED' || normalizedAction === 'SUSPEND_TICKET') {
    const formattedReason = formatSuspensionReason(trimmed)
    if (formattedReason !== trimmed) return formattedReason
  }

  if (normalizedAction === 'OFFICIAL_SHIFT_ABSENT_MARKED' || normalizedAction === 'MARK_ABSENT') {
    const formattedReason = formatAbsentReason(trimmed)
    if (formattedReason !== trimmed) return formattedReason
  }

  const structured = parseAuditDetailRecord(trimmed)
  if (structured) return formatStructuredAuditDetail(normalizedAction, structured)

  const keyValueDetail = formatKeyValueAuditDetail(normalizedAction, trimmed)
  if (keyValueDetail) return keyValueDetail

  if (
    trimmed.startsWith('{') ||
    trimmed.startsWith('[') ||
    /^[A-Z][A-Z0-9_]{4,}$/.test(trimmed) ||
    /\b[A-Za-z][A-Za-z0-9_]*=/.test(trimmed) ||
    /\b[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}\b/i.test(trimmed)
  ) {
    return null
  }

  return trimmed
}

export type ShiftAuditTone = 'success' | 'warning' | 'danger' | 'neutral'

export function getShiftAuditTone(action?: string | null): ShiftAuditTone {
  const normalized = (action ?? '').trim().toUpperCase()
  if (
    (normalized.includes('SUSPEND') && !normalized.includes('UNSUSPEND')) ||
    normalized.includes('ABSENT')
  ) {
    return 'danger'
  }
  if (normalized.includes('FINALIZE') || normalized.includes('PUBLISH') || normalized.includes('UNSUSPEND')) {
    return 'success'
  }
  if (normalized.includes('EMERGENCY') || normalized.includes('AUTO_CLOSED')) return 'warning'
  return 'neutral'
}

export function formatSuspensionReason(reason?: string | null): string {
  const trimmed = (reason ?? '').trim()
  if (!trimmed) return ''
  const withBlur = /^\[SUSPENDED\s*-\s*Blur\s*=\s*(\d+)\]\s*(.*)$/i.exec(trimmed)
  if (withBlur) {
    const count = withBlur[1]
    const detail = withBlur[2]?.trim()
    return detail
      ? `Đình chỉ (${count} lần rời màn hình): ${detail}`
      : `Đình chỉ do rời màn hình ${count} lần`
  }
  const plainPrefix = /^\[SUSPENDED[^\]]*\]\s*(.*)$/i.exec(trimmed)
  if (plainPrefix) {
    const detail = plainPrefix[1]?.trim()
    return detail ? `Đình chỉ thi: ${detail}` : 'Đã đình chỉ thi do vi phạm quy chế'
  }
  return trimmed
}

export function formatSeverityLabel(severity?: string | null): string {
  switch ((severity ?? '').trim().toUpperCase()) {
    case 'CRITICAL':
      return 'Nghiêm trọng'
    case 'HIGH':
      return 'Cao'
    case 'MEDIUM':
      return 'Trung bình'
    case 'LOW':
      return 'Thấp'
    default:
      return severity || 'Thông báo'
  }
}

export interface ShiftPlanItem {
  label: string
  shiftCount: number
  isLastShift: boolean
  studentsPerShift: number
  roomsCount: number
  minStudentsPerRoom: number
  maxStudentsPerRoom: number
  roomCapacities: number[]
  roomDistributionText: string
}

export interface ShiftRoomRecommendation {
  totalStudents: number
  standardStudentsPerRoom: number
  recommendedShifts: number
  totalRooms: number
  minRoomsPerShift: number
  maxRoomsPerShift: number
  roomsPerShiftText: string
  suggestedMaxSeats: number
  shifts: ShiftPlanItem[]
}

export const STANDARD_STUDENTS_PER_ROOM = 24
export const RECOMMENDED_MAX_ROOMS_PER_SHIFT = 5
type PlannedRoom = {
  status?: string | null
  maxSeats?: number | null
  assignedTicketsCount?: number | null
  startTime?: string
  endTime?: string
  originalStartTime?: string | null
  originalEndTime?: string | null
}

export const MIN_REQUIRED_EXAM_SETS = 1

export function computeDefaultRequiredExamSets({
  mode,
  shifts,
  eligibleStudentCount,
  maxStudentsPerRoom = STANDARD_STUDENTS_PER_ROOM,
  recommendedRoomCount,
}: {
  mode?: import('@/types/officialExam.types').ExamDistributionMode
  shifts?: ReadonlyArray<PlannedRoom>
  eligibleStudentCount?: number | null
  maxStudentsPerRoom?: number | null
  recommendedRoomCount?: number | null
}): number {
  const roomCap = Math.max(
    1,
    Math.min(40, Math.floor(Number(maxStudentsPerRoom) || STANDARD_STUDENTS_PER_ROOM)),
  )
  const students = Math.floor(Number(eligibleStudentCount ?? 0))
  const hasKnownStudents = Number.isFinite(students) && students > 0
  const slots = new Map<
    string,
    { startSort: number; endSort: number; capacities: number[]; assigned: number[] }
  >()
  let totalAssigned = 0
  for (const room of shifts ?? []) {
    if ((room.status ?? '').trim().toLowerCase() === 'cancelled') continue
    const seats = Math.ceil(Number(room.maxSeats))
    if (!Number.isFinite(seats) || seats <= 0) continue
    const assigned = Math.max(0, Math.floor(Number(room.assignedTicketsCount ?? 0) || 0))
    const clampedSeats = Math.max(assigned, Math.max(1, Math.min(40, seats)))
    totalAssigned += assigned
    const start = room.originalStartTime ?? room.startTime
    const end = room.originalEndTime ?? room.endTime
    const parsedStart = start ? Date.parse(start) : Number.NaN
    const parsedEnd = end ? Date.parse(end) : Number.NaN
    const slot =
      mode && mode !== 'LEGACY' && start && end
        ? [start, end].map((time) => Date.parse(time) || time).join('/')
        : 'shared'
    const entry = slots.get(slot)
    if (entry) {
      entry.capacities.push(clampedSeats)
      entry.assigned.push(assigned)
    } else {
      slots.set(slot, {
        startSort: Number.isFinite(parsedStart) ? parsedStart : Number.MAX_SAFE_INTEGER,
        endSort: Number.isFinite(parsedEnd) ? parsedEnd : Number.MAX_SAFE_INTEGER,
        capacities: [clampedSeats],
        assigned: [assigned],
      })
    }
  }
  if (slots.size) {
    if (mode === 'SHARED_PER_SHIFT') return slots.size
    if (mode === 'UNIQUE_PER_STUDENT' && hasKnownStudents) {
      const orderedGroups = [...slots.values()].sort(
        (a, b) => a.startSort - b.startSort || a.endSort - b.endSort,
      )
      let remaining = Math.max(0, students - totalAssigned)
      let totalSuggested = 0
      for (const group of orderedGroups) {
        const peak = Math.max(...group.assigned)
        const occupied = group.assigned.reduce((sum, count) => sum + count, 0)
        const groupCapacity = group.capacities.reduce((sum, cap) => sum + cap, 0)
        const extra = Math.min(remaining, Math.max(0, groupCapacity - occupied))
        remaining -= extra
        let low = peak
        let high = Math.max(...group.capacities)
        while (low < high) {
          const mid = Math.floor((low + high) / 2)
          const seated = group.capacities.reduce((sum, cap) => sum + Math.min(cap, mid), 0)
          if (seated >= occupied + extra) high = mid
          else low = mid + 1
        }
        totalSuggested += low
      }
      return Math.max(1, totalSuggested)
    }
    return [...slots.values()].reduce((sum, group) => sum + Math.max(...group.capacities), 0)
  }

  if (hasKnownStudents) {
    const minRoomsForCap = Math.ceil(students / roomCap)
    const rooms = Math.max(
      1,
      minRoomsForCap,
      recommendedRoomCount && recommendedRoomCount > 0 ? Math.floor(recommendedRoomCount) : 0,
    )
    const slotCount = Math.ceil(rooms / RECOMMENDED_MAX_ROOMS_PER_SHIFT)
    if (mode === 'SHARED_PER_SHIFT') return slotCount
    if (slotCount > 1) {
      if (mode !== 'UNIQUE_PER_STUDENT') return roomCap
      const previousRooms = (slotCount - 1) * RECOMMENDED_MAX_ROOMS_PER_SHIFT
      const remainingStudents = students - previousRooms * roomCap
      return (slotCount - 1) * roomCap + Math.max(1, Math.ceil(remainingStudents / (rooms - previousRooms)))
    }
    return Math.max(1, Math.min(roomCap, Math.ceil(students / rooms)))
  }

  return mode === 'SHARED_PER_SHIFT' ? 1 : roomCap
}

export function computeMaxAllowedExamSets({
  mode,
  shifts,
  eligibleStudentCount,
}: {
  mode?: import('@/types/officialExam.types').ExamDistributionMode
  shifts?: ReadonlyArray<PlannedRoom>
  eligibleStudentCount?: number | null
}): number | null {
  if (!mode || mode === 'LEGACY') return null

  const students = Math.max(0, Math.floor(Number(eligibleStudentCount ?? 0) || 0))
  const slotMaxSeats = new Map<string, number>()
  let totalRoomSeats = 0
  for (const room of shifts ?? []) {
    if ((room.status ?? '').trim().toLowerCase() === 'cancelled') continue
    const rawSeats = Number(room.maxSeats)
    const clampedSeats = Math.max(
      1,
      Math.min(40, Number.isFinite(rawSeats) ? Math.ceil(rawSeats) : 1),
    )
    const assigned = Math.max(0, Math.floor(Number(room.assignedTicketsCount ?? 0) || 0))
    const effectiveSeats = Math.max(assigned, clampedSeats)
    totalRoomSeats += effectiveSeats
    const start = room.originalStartTime ?? room.startTime
    const end = room.originalEndTime ?? room.endTime
    const slotKey =
      start && end ? [start, end].map((time) => Date.parse(time) || time).join('/') : 'shared'
    slotMaxSeats.set(slotKey, Math.max(slotMaxSeats.get(slotKey) ?? 0, effectiveSeats))
  }

  if (mode === 'SHARED_PER_SHIFT') {
    return slotMaxSeats.size > 0 ? slotMaxSeats.size : 20
  }

  if (slotMaxSeats.size === 0) {
    return Math.max(40, students)
  }

  const slotPeakCapacitySum = [...slotMaxSeats.values()].reduce((sum, cap) => sum + cap, 0)
  return students > totalRoomSeats
    ? slotPeakCapacitySum + (students - totalRoomSeats)
    : slotPeakCapacitySum
}

function formatRoomSplit(students: number, rooms: number): {
  roomsCount: number
  minStudentsPerRoom: number
  maxStudentsPerRoom: number
  roomCapacities: number[]
  roomDistributionText: string
} {
  const activeRooms = Math.max(1, Math.min(rooms, students))
  const minStudentsPerRoom = Math.floor(students / activeRooms)
  const maxStudentsPerRoom = Math.ceil(students / activeRooms)
  const roomsWithMax = students % activeRooms
  const roomsWithMin = activeRooms - roomsWithMax

  const roomCapacities = Array.from({ length: activeRooms }, (_, idx) =>
    idx < roomsWithMax ? maxStudentsPerRoom : minStudentsPerRoom,
  )

  const roomDistributionText =
    minStudentsPerRoom === maxStudentsPerRoom
      ? `${activeRooms} phòng × ${maxStudentsPerRoom} SV`
      : `${roomsWithMax} phòng × ${maxStudentsPerRoom} SV & ${roomsWithMin} phòng × ${minStudentsPerRoom} SV`

  return {
    roomsCount: activeRooms,
    minStudentsPerRoom,
    maxStudentsPerRoom,
    roomCapacities,
    roomDistributionText,
  }
}

/**
 * Đề xuất chia ca và phòng thi theo trần cứng chuẩn 24 SV/phòng (khớp 100% với auto-allocate Backend):
 * 1. Tổng số phòng = ceil(tổng SV / 24).
 * 2. Chia đều tổng số phòng vào các ca theo ngưỡng khuyến nghị tối đa 5 phòng/ca
 *    (ví dụ 1–5 phòng giữ 1 ca; 6 phòng -> Ca 1: 3 phòng, Ca 2: 3 phòng).
 * 3. Các ca trước ca cuối xếp đủ 24 SV/phòng; số sinh viên còn lại ở ca cuối chia đều cho tất cả
 *    các phòng của ca cuối (chênh lệch <= 1 SV/phòng).
 */
export function buildShiftRoomRecommendation(totalStudents: number): ShiftRoomRecommendation {
  const safeStudents = Math.max(0, Math.floor(Number.isFinite(totalStudents) ? totalStudents : 0))

  if (safeStudents === 0) {
    return {
      totalStudents: 0,
      standardStudentsPerRoom: STANDARD_STUDENTS_PER_ROOM,
      recommendedShifts: 0,
      totalRooms: 0,
      minRoomsPerShift: 0,
      maxRoomsPerShift: 0,
      roomsPerShiftText: '0 phòng/ca',
      suggestedMaxSeats: STANDARD_STUDENTS_PER_ROOM,
      shifts: [],
    }
  }

  const totalRooms = Math.ceil(safeStudents / STANDARD_STUDENTS_PER_ROOM)
  const recommendedShifts = Math.ceil(totalRooms / RECOMMENDED_MAX_ROOMS_PER_SHIFT)
  const baseRoomsPerShift = Math.floor(totalRooms / recommendedShifts)
  const shiftsWithExtraRoom = totalRooms % recommendedShifts

  const roomsPerShiftPlan: number[] = Array.from({ length: recommendedShifts }, (_, index) =>
    index < shiftsWithExtraRoom ? baseRoomsPerShift + 1 : baseRoomsPerShift,
  )

  const minRoomsPerShift = baseRoomsPerShift
  const maxRoomsPerShift = shiftsWithExtraRoom > 0 ? baseRoomsPerShift + 1 : baseRoomsPerShift
  const roomsPerShiftText =
    minRoomsPerShift === maxRoomsPerShift
      ? `${maxRoomsPerShift} phòng/ca`
      : `${minRoomsPerShift}–${maxRoomsPerShift} phòng/ca`

  const rawShifts: ShiftPlanItem[] = []
  let remainingStudents = safeStudents

  roomsPerShiftPlan.forEach((roomsInShift, idx) => {
    const isLast = idx === recommendedShifts - 1
    const studentsInShift = isLast
      ? remainingStudents
      : Math.min(remainingStudents, roomsInShift * STANDARD_STUDENTS_PER_ROOM)
    remainingStudents -= studentsInShift

    const split = formatRoomSplit(studentsInShift, roomsInShift)

    rawShifts.push({
      label:
        recommendedShifts === 1
          ? 'Ca 1 (ca duy nhất)'
          : isLast
            ? `Ca ${idx + 1} (ca cuối)`
            : `Ca ${idx + 1}`,
      shiftCount: 1,
      isLastShift: isLast,
      studentsPerShift: studentsInShift,
      ...split,
    })
  })

  // Gom các ca đầu giống hệt nhau nếu có >= 3 ca để giao diện gọn gàng
  const shifts: ShiftPlanItem[] = []
  if (rawShifts.length >= 3) {
    const first = rawShifts[0]
    let samePrefixCount = 1
    while (
      samePrefixCount < rawShifts.length - 1 &&
      rawShifts[samePrefixCount].studentsPerShift === first.studentsPerShift &&
      rawShifts[samePrefixCount].roomDistributionText === first.roomDistributionText
    ) {
      samePrefixCount += 1
    }

    if (samePrefixCount >= 2) {
      shifts.push({
        ...first,
        label: `Ca 1 – Ca ${samePrefixCount}`,
        shiftCount: samePrefixCount,
      })
      shifts.push(...rawShifts.slice(samePrefixCount))
    } else {
      shifts.push(...rawShifts)
    }
  } else {
    shifts.push(...rawShifts)
  }

  return {
    totalStudents: safeStudents,
    standardStudentsPerRoom: STANDARD_STUDENTS_PER_ROOM,
    recommendedShifts,
    totalRooms,
    minRoomsPerShift,
    maxRoomsPerShift,
    roomsPerShiftText,
    suggestedMaxSeats: STANDARD_STUDENTS_PER_ROOM,
    shifts,
  }
}

function formatLocalDateIso(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

function parseDateOnlyIso(value?: string | null): string | null {
  if (!value) return null
  const match = /^(\d{4}-\d{2}-\d{2})/.exec(value.trim())
  return match ? match[1] : null
}

/**
 * Tính ngày thi mặc định (`YYYY-MM-DD` theo lịch nội địa, tránh lệch ngày UTC)
 * từ mốc tham chiếu (ví dụ hạn bàn giao bộ đề + 2 ngày) và kẹp gọn trong khoảng [startDate, endDate] của học kỳ.
 */
export function resolveDefaultExamDate(
  reference: Date | string,
  semester?: { startDate?: string | null; endDate?: string | null } | null,
  addDays = 2,
): string {
  const baseDate = reference instanceof Date ? reference : new Date(reference)
  const effectiveBase = Number.isNaN(baseDate.getTime()) ? new Date() : baseDate
  const shifted = new Date(
    effectiveBase.getFullYear(),
    effectiveBase.getMonth(),
    effectiveBase.getDate() + addDays,
  )
  let candidate = formatLocalDateIso(shifted)
  const startIso = parseDateOnlyIso(semester?.startDate)
  const endIso = parseDateOnlyIso(semester?.endDate)

  if (startIso && candidate < startIso) {
    candidate = startIso
  }
  if (endIso && candidate > endIso) {
    const baseIso = formatLocalDateIso(effectiveBase)
    candidate =
      baseIso <= endIso && (!startIso || baseIso >= startIso) ? baseIso : endIso
  }
  return candidate
}

export const MAX_MANUAL_CANDIDATES = 200

export function parseManualStudentCodes(raw: string): string[] {
  const tokens = raw
    .split(/[\s,;]+/)
    .map((item) => item.trim().toUpperCase())
    .filter((item) => item.length > 0)
  return Array.from(new Set(tokens))
}
