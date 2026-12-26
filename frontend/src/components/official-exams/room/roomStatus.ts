import { isDeliveryIncident, requiresOfficerReview } from '@/lib/examRecoveryRules'
import type { ShiftAttendanceMonitor } from '@/types/proctor.types'
import { formatAntiCheatEventLabel } from '@/components/examination-officer/eoFormatters'
import type { RecoveryBlock } from '@/components/official-exams/ExamRecoveryPanel'
import type { ProctorSeatItem } from '@/types/proctor.types'
import type { ExamAntiCheatLog } from '@/types/officialExam.types'

const neutral = 'border-slate-200 bg-slate-50 text-slate-700'
const amber = 'border-amber-200 bg-amber-50 text-amber-900'
const red = 'border-rose-200 bg-rose-50 text-rose-800'
const green = 'border-emerald-200 bg-emerald-50 text-emerald-800'
export function resolveSeatStatus(seat: ProctorSeatItem, recovery?: RecoveryBlock) {
  const status = seat.status?.trim().toUpperCase()
  const id = seat.ticketId ?? ''
  const row = recovery?.tickets?.get(id)
  const state = row?.resumeState
  const pending = state === 'SYNC_ONLY' || state === 'SEALED_SYNC'
  const support =
    seat.directCheckInVerificationStatus === 'PENDING' ||
    state === 'HOLD' ||
    state === 'RESUME_READY' ||
    !!recovery?.attention?.has(id)
  const received = !!id && !!recovery?.confirmed?.has(id)
  const suspended = seat.isSuspended || status === 'SUSPENDED'
  const forwarded =
    !!recovery?.forwarded?.has(id) || !!row?.incidents.some((i) => requiresOfficerReview(i.status))
  // A live ticket can still be waiting for verification or submission confirmation.
  const active =
    status === 'IN_PROGRESS' &&
    !suspended &&
    !received &&
    !forwarded &&
    !['HOLD', 'RESUME_READY', 'BLOCKED'].includes(state ?? '')
  const meta = (label: string, chip: string, help = support) => ({
    label,
    chip,
    help,
    active,
    received,
    forwarded,
    suspended,
    waitingForReceipt: false,
  })
  if (suspended) return meta('Đình chỉ', red, false)
  if (status === 'ABSENT') return meta('Vắng thi', neutral, false)
  if (received) return meta('Đã nộp bài', green, false)
  if (status === 'LOCKED' && !seat.isLocked) return meta('Kiosk tự khóa', amber)
  if (row?.incidents.some((i) => isDeliveryIncident(i.kind) && i.status === 'OPEN'))
    return meta('Cần xác minh', amber, true)
  if (forwarded) return meta('Chờ Khảo thí', amber)
  if (state === 'BLOCKED') return meta('Từ chối vào lại', red, false)
  if (state === 'HOLD') return meta('Cần xác minh', amber)
  if (state === 'RESUME_READY') return meta('Chờ vào lại', amber)
  if (status === 'LOCKED' && seat.isLocked) return meta('Đã khóa', neutral)
  if (seat.isLocked) return meta('Tạm khóa', red)
  if (seat.directCheckInVerificationStatus === 'PENDING') return meta('Cần đối chiếu', amber)
  if (
    pending ||
    row?.incidents.some((i) => i.status === 'LATE_ALLOWED') ||
    seat.submittedAt ||
    ['SUBMITTED', 'AI_GRADED', 'AUDITED', 'PUBLISHED'].includes(status ?? '')
  )
    return { ...meta('Chờ xác nhận', amber), waitingForReceipt: true }
  if (status === 'IN_PROGRESS' && seat.examStartedAt)
    return meta('Đang thi', 'border-blue-200 bg-blue-50 text-blue-800')
  return seat.isCheckedIn ? meta('Đã điểm danh', green) : meta('Chưa điểm danh', neutral)
}

export function alertSource(a: ExamAntiCheatLog) {
  if (a.eventType.startsWith('PROCTOR_REPORT') || a.clientEventId?.startsWith('proctor-'))
    return 'Biên bản'
  if (a.eventType === 'CAMERA_UNAVAILABLE_AT_CHECKIN') return 'Đối chiếu'
  return 'Hệ thống'
}
export function priority(a: ExamAntiCheatLog) {
  if (alertSource(a) !== 'Hệ thống') return 0
  return { CRITICAL: 3, HIGH: 2, MEDIUM: 1 }[a.severity.toUpperCase()] ?? 0
}
export function groupAlerts(alerts: ExamAntiCheatLog[]) {
  const groups = new Map<string, ExamAntiCheatLog[]>()
  for (const a of alerts) {
    const k = [alertSource(a), a.eventType, a.severity].join(':')
    const group = groups.get(k)
    if (group) group.push(a)
    else groups.set(k, [a])
  }
  return [...groups.values()]
}
export function searchable(text: string) {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .trim()
}

export function matchesSeat(seat: ProctorSeatItem, term: string) {
  if (!term) return true
  if (/^#?\d{1,2}$/.test(term)) return seat.seatNumber === Number(term.replace('#', ''))
  return [seat.studentCode, seat.fullName].some((value) => searchable(value ?? '').includes(term))
}
export function formatSeverityLabel(severity?: string | null) {
  const normalized = (severity ?? '').trim().toUpperCase()
  if (normalized === 'LOW') return 'Thấp'
  if (normalized === 'MEDIUM') return 'Trung bình'
  if (normalized === 'HIGH') return 'Cao'
  if (normalized === 'CRITICAL') return 'Nghiêm trọng'
  return severity || 'Trung bình'
}

export function formatEventTypeLabel(eventType?: string | null) {
  return formatAntiCheatEventLabel(eventType)
}

export function alertKey(alert: ExamAntiCheatLog) {
  return alert.clientEventId || alert.id
}

export function formatClock(iso?: string | null) {
  if (!iso) return '—'
  const ms = Date.parse(iso)
  if (!Number.isFinite(ms)) return '—'
  return new Date(ms).toLocaleTimeString('vi-VN', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  })
}
function createEmptySeat(seatNumber: number): ProctorSeatItem {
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
  }
}

export function isAssignedSeat(seat: ProctorSeatItem) {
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
