import '@/styles/eoPortal.css'
import { eoUi } from '@/components/examination-officer/eoUi'
import type { ExamAntiCheatLog, ExamShift } from '@/types/officialExam.types'
import type { ProctorSeatItem, ShiftAttendanceMonitor } from '@/types/proctor.types'

export type ExtendedAntiCheatLog = ExamAntiCheatLog & {
  isLocked?: boolean
  remainingStrikes?: number
}

export type SeatFilterMode = 'all' | 'assigned' | 'pending' | 'checked_in' | 'alerts'

export const WIDE_ROOM_QUERY = '(min-width: 64rem)'

export const ANTI_CHEAT_EVENT_LABELS: Record<string, string> = {
  TAB_SWITCH: 'Chuyển tab trình duyệt',
  WINDOW_BLUR: 'Rời màn hình thi',
  FULLSCREEN_EXIT: 'Thoát toàn màn hình',
  MULTIPLE_FACES: 'Phát hiện nhiều khuôn mặt',
  VOICE_DETECTED: 'Phát hiện giọng nói lạ',
  DEVICE_DISCONNECTION: 'Ngắt kết nối thiết bị',
  DISALLOWED_PROCESS: 'Phát hiện ứng dụng bị cấm',
  MULTI_MONITOR: 'Phát hiện nhiều màn hình',
  VM_DETECTED: 'Phát hiện máy ảo',
  REMOTE_CONTROL: 'Phát hiện điều khiển từ xa',
  REMOTE_TOOL_BACKGROUND: 'Công cụ điều khiển từ xa chạy nền',
  AUDIO_TAMPER: 'Nghi vấn can thiệp âm thanh',
  HEARTBEAT_TIMEOUT: 'Mất tín hiệu kết nối thiết bị',
  PROCTOR_REPORTED_VIOLATION: 'Vi phạm quy chế',
  TAB_SWITCH_OR_BLUR: 'Chuyển cửa sổ / rời màn hình',
  UNAUTHORIZED_DEVICE: 'Thiết bị / tài liệu cấm',
  IDENTITY_MISMATCH: 'Sai lệch giấy tờ',
  CAMERA_UNAVAILABLE_AT_CHECKIN: 'Thiếu camera khi vào thi (cần đối chiếu thẻ SV)',
}

export const VIOLATION_TYPE_OPTIONS = [
  { value: 'PROCTOR_REPORTED_VIOLATION', label: 'Vi phạm quy chế' },
  { value: 'TAB_SWITCH_OR_BLUR', label: 'Chuyển cửa sổ' },
  { value: 'UNAUTHORIZED_DEVICE', label: 'Thiết bị cấm' },
  { value: 'IDENTITY_MISMATCH', label: 'Sai giấy tờ' },
]

export const NON_EDITABLE_ATTENDANCE_STATUSES = new Set([
  'SUBMITTED',
  'AI_GRADED',
  'AUDITED',
  'PUBLISHED',
  'LOCKED',
])

export function formatSeverityLabel(severity?: string | null): string {
  const normalized = (severity ?? '').trim().toUpperCase()
  if (normalized === 'LOW') return 'Thấp'
  if (normalized === 'MEDIUM') return 'Trung bình'
  if (normalized === 'HIGH') return 'Cao'
  if (normalized === 'CRITICAL') return 'Nghiêm trọng'
  return severity || 'Trung bình'
}

export const VIOLATION_SEVERITY_OPTIONS = ['MEDIUM', 'HIGH', 'CRITICAL'].map((value) => ({
  value,
  label: formatSeverityLabel(value),
}))

export function normalizeShiftStatus(status?: string | null): string {
  return (status ?? '').trim().toUpperCase()
}

export function isShiftActiveStatus(status?: string | null): boolean {
  const normalized = normalizeShiftStatus(status)
  return normalized === 'IN_PROGRESS' || normalized === 'ACTIVE'
}

export function isShiftScheduledStatus(status?: string | null): boolean {
  return normalizeShiftStatus(status) === 'SCHEDULED'
}

export function isShiftDoneStatus(status?: string | null): boolean {
  const normalized = normalizeShiftStatus(status)
  return normalized === 'COMPLETED' || normalized === 'CLOSED' || normalized === 'PUBLISHED'
}

export function isLockTriggeringAlert(alert: ExamAntiCheatLog): boolean {
  const extended = alert as ExtendedAntiCheatLog
  if (extended.isLocked === true) return true
  if (typeof extended.remainingStrikes === 'number' && extended.remainingStrikes === 0) {
    return true
  }
  return (alert.severity ?? '').trim().toUpperCase() === 'CRITICAL' && (alert.violationCount ?? 0) >= 4
}

export function createClientEventId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `proctor-${crypto.randomUUID()}`
  }
  return `proctor-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
}

export function formatDeviceShort(deviceId?: string | null): string {
  if (!deviceId) return 'Chưa gắn thiết bị'
  return deviceId.length > 22 ? `${deviceId.slice(0, 20)}…` : deviceId
}

export function formatShiftStatusLabel(status?: string | null): string {
  const normalized = normalizeShiftStatus(status)
  if (normalized === 'SCHEDULED') return 'Chưa bắt đầu'
  if (normalized === 'IN_PROGRESS' || normalized === 'ACTIVE') return 'Đang diễn ra'
  if (normalized === 'COMPLETED' || normalized === 'CLOSED') return 'Đã kết thúc'
  if (normalized === 'PUBLISHED') return 'Đã công bố điểm'
  return status || 'Chưa xác định'
}

export function formatShiftListStatusLabel(status?: string | null): string {
  const normalized = normalizeShiftStatus(status)
  if (normalized === 'SCHEDULED') return 'Sắp tới'
  if (normalized === 'IN_PROGRESS' || normalized === 'ACTIVE') return 'Đang diễn ra'
  if (normalized === 'COMPLETED' || normalized === 'CLOSED') return 'Đã kết thúc'
  if (normalized === 'PUBLISHED') return 'Đã công bố điểm'
  return status || 'Chưa xác định'
}

export function formatTicketStatusLabel(status?: string | null): string {
  const normalized = (status ?? '').trim().toUpperCase()
  if (!normalized || normalized === 'SCHEDULED') return 'Chưa vào thi'
  if (normalized === 'IN_PROGRESS') return 'Đang thi'
  if (normalized === 'SUBMITTED') return 'Đã nộp bài'
  if (normalized === 'AI_GRADED') return 'Đã chấm sơ bộ'
  if (normalized === 'AUDITED') return 'Đã hậu kiểm'
  if (normalized === 'PUBLISHED') return 'Đã công bố'
  if (normalized === 'LOCKED') return 'Đã khóa'
  return status || 'Chưa vào thi'
}

export function formatEventTypeLabel(eventType?: string | null): string {
  const normalized = (eventType ?? '').trim().toUpperCase()
  return ANTI_CHEAT_EVENT_LABELS[normalized] ?? (eventType || 'Cảnh báo giám sát')
}

export function alertKey(alert: ExamAntiCheatLog): string {
  return alert.clientEventId || alert.id
}

export function formatClock(iso?: string | null): string {
  if (!iso) return '—'
  const ms = Date.parse(iso)
  if (!Number.isFinite(ms)) return '—'
  return new Date(ms).toLocaleTimeString('vi-VN', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  })
}

export function formatHeaderTime(iso: string): string {
  const ms = Date.parse(iso)
  if (!Number.isFinite(ms)) return '—'
  return new Date(ms).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })
}

export function formatShiftDateLabel(iso: string): string {
  const ms = Date.parse(iso)
  if (!Number.isFinite(ms)) return '—'
  return new Date(ms).toLocaleDateString('vi-VN', {
    weekday: 'short',
    day: '2-digit',
    month: '2-digit',
  })
}

export function formatShiftTimeRange(start: string, end: string): string {
  return `${formatHeaderTime(start)} – ${formatHeaderTime(end)}`
}

export function severityChipClass(severity?: string | null): string {
  const normalized = (severity ?? '').trim().toUpperCase()
  if (normalized === 'CRITICAL') return 'border-[#E68A9C] bg-[#FCDDE3] text-[#A61C34]'
  if (normalized === 'HIGH') return 'border-[#E3A93E] bg-[#FDEEC9] text-[#8B4B03]'
  if (normalized === 'MEDIUM') return 'border-[#E6C77A] bg-[#FFF8E5] text-[#8A5A00]'
  return 'border-[#9BBCE0] bg-[#E2EEF9] text-[#264266]'
}

export function attendanceStatusMeta(seat: ProctorSeatItem) {
  if (seat.isSuspended) {
    return {
      label: 'Tạm dừng',
      chip: eoUi.pillDanger,
    }
  }

  const status = (seat.status ?? '').trim().toUpperCase()

  if (status === 'LOCKED') {
    return {
      label: 'Đã khóa',
      chip: 'inline-flex items-center gap-1 rounded-full border border-[#94A3B8] bg-[#EEF2F6] px-2 py-0.5 text-[11px] font-semibold text-[#334155] tabular-nums',
    }
  }

  if (
    status === 'SUBMITTED' ||
    status === 'AI_GRADED' ||
    status === 'AUDITED' ||
    status === 'PUBLISHED'
  ) {
    return {
      label: formatTicketStatusLabel(seat.status),
      chip: eoUi.pillTeal,
    }
  }

  if (status === 'IN_PROGRESS') {
    if (!seat.examStartedAt) {
      return {
        label: 'Đang chờ bắt đầu',
        chip: eoUi.pillSuccess,
      }
    }

    return {
      label: 'Đang làm bài',
      chip: eoUi.pillBrand,
    }
  }

  if (seat.isCheckedIn) {
    return {
      label: 'Đã điểm danh',
      chip: eoUi.pillSuccess,
    }
  }

  return {
    label: 'Chưa điểm danh',
    chip: eoUi.pillWarning,
  }
}

export function createEmptySeat(seatNumber: number): ProctorSeatItem {
  return {
    seatNumber,
    isOccupied: false,
    ticketId: null,
    studentId: null,
    studentCode: null,
    fullName: null,
    ipAddress: null,
    deviceId: null,
    violationCount: 0,
    setCode: null,
    examCode: null,
    status: null,
    isCheckedIn: false,
    isSuspended: false,
    suspensionReason: null,
    checkedInAt: null,
    examStartedAt: null,
    submittedAt: null,
    directCheckInVerificationStatus: 'NONE',
    directCheckInVerificationRequestedAtUtc: null,
    directCheckInVerificationReason: null,
    directCheckInVerificationConfirmedByUserId: null,
    directCheckInVerificationConfirmedAtUtc: null,
    directCheckInVerificationNote: null,
  }
}

export function isAssignedSeat(seat: ProctorSeatItem): boolean {
  return Boolean(seat.ticketId) || seat.isOccupied
}

export function buildRoomSeats(monitor: ShiftAttendanceMonitor): ProctorSeatItem[] {
  const byNumber = new Map(monitor.seats.map((seat) => [seat.seatNumber, seat]))
  const maxFromData = monitor.seats.reduce((max, seat) => Math.max(max, seat.seatNumber), 0)
  const total = Math.max(monitor.totalSeats || 0, maxFromData)
  if (total <= 0) return []
  return Array.from({ length: total }, (_, index) => {
    const seatNumber = index + 1
    return byNumber.get(seatNumber) ?? createEmptySeat(seatNumber)
  })
}

export function getProctorShiftPriorityRank(shift: ExamShift): number {
  if (isShiftActiveStatus(shift.status)) return 0
  if (isShiftScheduledStatus(shift.status)) return 1
  if (isShiftDoneStatus(shift.status)) return 2
  return 3
}

export function sortProctorShiftsByPriority(
  shifts: readonly ExamShift[],
  nowMs: number = Date.now(),
): ExamShift[] {
  return [...shifts].sort((a, b) => {
    const rankA = getProctorShiftPriorityRank(a)
    const rankB = getProctorShiftPriorityRank(b)
    if (rankA !== rankB) return rankA - rankB
    const startA = Date.parse(a.startTime)
    const startB = Date.parse(b.startTime)
    const validA = Number.isFinite(startA)
    const validB = Number.isFinite(startB)
    if (!validA && !validB) return 0
    if (!validA) return 1
    if (!validB) return -1
    if (rankA === 1) {
      return Math.abs(startA - nowMs) - Math.abs(startB - nowMs)
    }
    if (rankA === 0) {
      return startA - startB
    }
    return startB - startA
  })
}
