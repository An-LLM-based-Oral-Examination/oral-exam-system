import type { RecoveryBlock } from './ExamRecoveryPanel'
export type RoomFilter =
  | 'all'
  | 'present'
  | 'unmarked'
  | 'waiting'
  | 'active'
  | 'pending'
  | 'received'
  | 'attention'
  | 'forwarded'
  | 'flagged'
  | 'byod'
export type Seat = {
  ticketId: string | null
  isCheckedIn: boolean
  status: string | null
  examStartedAt?: string | null
  deviceId?: string | null
  isSuspended: boolean
  violationCount?: number
}
export function matchesRoomFilter(s: Seat, filter: RoomFilter, r?: RecoveryBlock, alert = false) {
  const id = s.ticketId
  if (filter === 'all') return true
  if (!id) return false
  const status = s.status?.toUpperCase()
  switch (filter) {
    case 'present':
      return s.isCheckedIn
    case 'unmarked':
      return !s.isCheckedIn
    case 'waiting':
      return status === 'IN_PROGRESS' && !s.examStartedAt
    case 'active':
      return status === 'IN_PROGRESS' && !!s.examStartedAt
    case 'pending':
      return !!r?.pending?.has(id)
    case 'received':
      return r?.delivery?.get(id) === 'Đã nhận bài'
    case 'attention':
      return !!r?.attention?.has(id)
    case 'forwarded':
      return !!r?.forwarded?.has(id)
    case 'flagged':
      return alert || s.isSuspended
    case 'byod':
      return !!s.deviceId
  }
}
