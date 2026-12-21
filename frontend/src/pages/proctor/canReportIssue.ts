import type { RecoveryTicket } from '@/services/examRecovery.service'
import type { ProctorSeatItem } from '@/types/proctor.types'
export function canReportIssue(seat: ProctorSeatItem, row?: RecoveryTicket) {
  return (
    !!row &&
    seat.ticketId === row.ticketId &&
    seat.isCheckedIn &&
    !seat.isSuspended &&
    !seat.isLocked &&
    row.status === 'IN_PROGRESS' &&
    (row.incidents.some((i) => i.kind === 'SESSION_INTERRUPTED' && i.status === 'OPEN') ||
      (row.resumeState === 'ACTIVE' && !!seat.examStartedAt))
  )
}
