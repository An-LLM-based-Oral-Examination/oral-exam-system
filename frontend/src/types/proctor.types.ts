export interface ProctorSeatItem {
  seatNumber: number
  isOccupied: boolean
  ticketId: string | null
  studentId: string | null
  studentCode: string | null
  fullName: string | null
  ipAddress: string | null
  deviceId?: string | null
  deviceLockedAt?: string | null
  deviceUnlockCount?: number
  violationCount?: number
  examSetId?: string | null
  setCode?: string | null
  examCode?: string | null
  status: string | null
  isLocked?: boolean
  isCheckedIn: boolean
  isSuspended: boolean
  suspensionReason: string | null
  checkedInAt: string | null
  submittedAt: string | null
  hasCheckInPhoto?: boolean
  checkInPhotoCapturedAtUtc?: string | null
}

export interface ShiftAttendanceMonitor {
  shiftId: string
  shiftName: string
  roomLab: string
  shiftStatus: string
  startTime: string
  endTime: string
  totalSeats: number
  assignedTicketsCount: number
  checkedInCount: number
  inProgressCount: number
  submittedCount: number
  suspendedCount: number
  seats: ProctorSeatItem[]
}

export interface UpdateTicketAttendanceRequest {
  isPresent?: boolean
  ipAddress?: string | null
  note?: string | null
  seatNumber?: number | null
}

export interface SuspendExamTicketRequest {
  reason: string
  blurViolationCount?: number | null
}

export interface RecordProctorViolationRequest {
  ticketId?: string | null
  studentId?: string | null
  eventType: string
  severity: string
  details: string
}

export interface ProctorViolationResponse {
  id: string
  shiftId: string
  ticketId: string | null
  studentId: string | null
  eventType: string
  severity: string
  details: string
  occurredAt: string
}

export interface TicketProctorActionResponse {
  ticketId: string
  shiftId: string
  studentId: string
  studentCode: string
  fullName: string
  seatNumber: number
  ipAddress: string | null
  examSetId?: string | null
  setCode?: string | null
  status: string
  isSuspended: boolean
  suspensionReason: string | null
  updatedAt: string
}
