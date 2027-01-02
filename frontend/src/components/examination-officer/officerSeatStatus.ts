import type { RecoveryBlock } from '@/components/official-exams/ExamRecoveryPanel'
import { resolveSeatStatus } from '@/components/official-exams/room/roomStatus'
import { canSuspendTicket } from '@/hooks/useDisciplineWindow'
import {
  hasDeviceBlockingIncident,
  isDeliveryIncident,
  isSyncOnlyResumeState,
  requiresOfficerReview,
} from '@/lib/examRecoveryRules'
import type { PendingIncident } from '@/services/incidentCenter.service'
import type { ProctorSeatItem } from '@/types/proctor.types'

export const mainFilters = {
  all: 'Tất cả',
  not_checked_in: 'Chưa điểm danh',
  in_progress: 'Đang thi',
  received: 'Đã nộp bài',
  review: 'Cần xử lý',
}
export const extraFilters = {
  flagged: 'Có cảnh báo',
  locked: 'Máy tự khóa',
  suspended: 'Đã đình chỉ',
  absent: 'Vắng thi',
  verifying: 'Chờ Giám thị xác minh',
  ready: 'Chờ vào lại',
  checked: 'Đã điểm danh',
}
export type SeatFilter = keyof typeof mainFilters | keyof typeof extraFilters

export function pendingBySeat(requests: readonly PendingIncident[] | null, shiftId?: string) {
  if (!requests) return null
  const kinds = new Map<number, Set<string>>()
  for (const request of requests) {
    if (request.shiftId !== shiftId || request.seatNumber == null) continue
    const group = kinds.get(request.seatNumber) ?? new Set<string>()
    group.add(request.kind)
    kinds.set(request.seatNumber, group)
  }
  return kinds
}

const neutral = 'border-slate-200 bg-slate-50 text-slate-700'
const waiting = 'border-amber-200 bg-amber-50 text-amber-900'
const blue = 'border-blue-200 bg-blue-50 text-blue-800'
type SymbolName = 'suspended' | 'proposal' | 'technical' | 'alert' | 'received'

export function officerSeatStatus(
  seat: ProctorSeatItem,
  recovery: RecoveryBlock | undefined,
  queue: ReturnType<typeof pendingBySeat>,
  disciplineOpen: boolean,
  absent: boolean,
  hasAlert: boolean,
) {
  const base = resolveSeatStatus(seat, recovery)
  const ticket = recovery?.tickets?.get(seat.ticketId ?? '')
  const status = seat.status?.trim().toUpperCase()
  const isAbsent = absent || status === 'ABSENT'
  const submitted =
    !!seat.submittedAt || ['SUBMITTED', 'AI_GRADED', 'AUDITED', 'PUBLISHED'].includes(status ?? '')
  const eligible = !base.suspended && !isAbsent && !submitted && !seat.isLocked
  // The inbox also contains standalone disciplinary requests, unlike the recovery snapshot.
  const forwarded = (ticket?.incidents ?? []).filter((i) => requiresOfficerReview(i.status))
  const kinds = queue ? [...(queue.get(seat.seatNumber) ?? [])] : forwarded.map((i) => i.kind)
  // The room snapshot can receive a linked proposal before the inbox poll completes.
  const proposal =
    eligible &&
    disciplineOpen &&
    canSuspendTicket(seat) &&
    (kinds.includes('DISCIPLINE') || ticket?.incidents.some((i) => i.pendingDisciplineId))
  const technical = eligible && kinds.some((kind) => kind !== 'DISCIPLINE')
  const review = Boolean(proposal || technical)
  const verifying =
    eligible &&
    !review &&
    Boolean(
      ticket?.hasUnverifiedIncidents ||
      ticket?.resumeState === 'HOLD' ||
      seat.directCheckInVerificationStatus === 'PENDING',
    )
  const ready = eligible && !review && !verifying && ticket?.resumeState === 'RESUME_READY'
  const locked = status === 'LOCKED' && !seat.isLocked && !base.suspended && !isAbsent
  const active =
    eligible &&
    status === 'IN_PROGRESS' &&
    !!seat.examStartedAt &&
    !base.received &&
    !['HOLD', 'BLOCKED', 'RESUME_READY', 'SYNC_ONLY', 'SEALED_SYNC'].includes(
      ticket?.resumeState ?? '',
    )
  const flags: Record<SeatFilter, boolean> = {
    all: true,
    review,
    verifying,
    ready,
    locked,
    absent: isAbsent,
    suspended: base.suspended,
    flagged: hasAlert,
    checked: !isAbsent && seat.isCheckedIn,
    not_checked_in: !isAbsent && !seat.isCheckedIn && !base.suspended && !submitted,
    in_progress: active,
    received: base.received && !base.suspended && !isAbsent,
  }
  function show(label: string, chip: string, icon?: SymbolName, cardClass?: string) {
    return { flags, meta: { ...base, label, chip }, icon, cardClass }
  }
  if (base.suspended)
    return show(
      'Đã đình chỉ',
      'border-rose-700 bg-rose-700 text-white',
      'suspended',
      'border-rose-500 bg-rose-50',
    )
  if (isAbsent) return show('Vắng thi', neutral)
  if (proposal)
    return show(
      'Đề nghị đình chỉ',
      'border-rose-200 bg-rose-100 text-rose-800',
      'proposal',
      'border-rose-300 bg-rose-50',
    )
  if (technical) {
    const storage = kinds.includes('STORAGE_ERROR') || kinds.includes('VERSION_CONFLICT')
    const label = storage
      ? 'Sự cố lưu bài'
      : kinds.some(isDeliveryIncident)
        ? 'Sự cố gửi bài'
        : kinds.includes('SESSION_INTERRUPTED')
          ? 'Gián đoạn thi'
          : 'Cần xử lý'
    return show(label, waiting, 'technical', 'border-amber-300 bg-amber-50')
  }
  if (verifying) return show('Chờ Giám thị xác minh', neutral)
  if (ready) return show('Chờ vào lại', blue)
  if (flags.received)
    return show('Đã nộp bài', 'border-emerald-600 bg-emerald-600 text-white', 'received')
  const icon = hasAlert && !submitted ? 'alert' : undefined
  if (ticket?.resumeState === 'BLOCKED') return show('Từ chối vào lại', neutral, icon)
  if (seat.isLocked) return show(status === 'LOCKED' ? 'Đã khóa' : 'Tạm khóa', neutral, icon)
  if (active) return show('Đang thi', blue, icon)
  return show(base.label, base.chip, icon)
}

export function officerDeviceActions(
  seat: ProctorSeatItem,
  view: ReturnType<typeof officerSeatStatus>,
  recovery: RecoveryBlock | undefined,
) {
  const ticket = recovery?.tickets?.get(seat.ticketId ?? '')
  const canShowUnlock = view.flags.locked && ticket?.resumeState !== 'BLOCKED'
  const proposal = view.icon === 'proposal'
  const unavailable =
    !recovery?.blockedDevices ||
    !ticket ||
    ticket.status.toUpperCase() !== seat.status?.toUpperCase()
  const hasIssue =
    ticket && (hasDeviceBlockingIncident(ticket) || isSyncOnlyResumeState(ticket.resumeState))
  const blocked = proposal || unavailable || !!hasIssue
  const pending = !!ticket && ticket.pendingCount > 0
  const message = proposal
    ? ''
    : unavailable
      ? 'Chưa xác minh được dữ liệu trên máy thi.'
      : hasIssue
        ? 'Cần xử lý sự cố trên vé thi trước.'
        : pending
          ? 'Chờ đồng bộ bài làm trước khi đổi máy.'
          : ''
  return { canShowUnlock, unlockDisabled: blocked, changeDisabled: blocked || pending, message }
}
