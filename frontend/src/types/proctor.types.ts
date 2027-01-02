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
  examStartedAt?: string | null
  submittedAt: string | null
  hasCheckInPhoto?: boolean
  checkInPhotoCapturedAtUtc?: string | null
  directCheckInVerificationStatus?: 'NONE' | 'PENDING' | 'CONFIRMED'
  directCheckInVerificationRequestedAtUtc?: string | null
  directCheckInVerificationReason?: string | null
  directCheckInVerificationConfirmedByUserId?: string | null
  directCheckInVerificationConfirmedAtUtc?: string | null
  directCheckInVerificationNote?: string | null
}

export interface ShiftAttendanceMonitor {
  attendanceOpensAtUtc?: string | null
  attendanceClosesAtUtc?: string | null
  isAttendanceWindowOpen?: boolean
  isAttendanceLocked?: boolean
  shiftId: string
  shiftName: string
  roomLab: string
  shiftStatus: string
  startTime: string
  endTime: string
  totalSeats: number
  assignedTicketsCount: number
  checkedInCount: number
  waitingToStartCount?: number
  inProgressCount: number
  submittedCount: number
  suspendedCount: number
  checkInPhotoPolicy?: 'REQUIRED_WITH_PROCTOR_FALLBACK' | 'REQUIRED_PHOTO_ONLY' | 'DISABLED'
  pendingDirectVerificationCount?: number
  seats: ProctorSeatItem[]
}

export interface DirectCheckInVerificationResponse {
  ticketId: string
  shiftId: string
  status: 'PENDING' | 'CONFIRMED'
  reason: string
  requestedAtUtc: string
  confirmedByUserId: string | null
  confirmedAtUtc: string | null
  note: string | null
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
  requestSuspension?: boolean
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
