import apiClient from './api.client'
import {
  field,
  readBoolean,
  readNullableString,
  readNumber,
  requiredBoolean,
  requiredDateString,
  requiredNumber,
  requiredString,
  requireRecord,
  unwrapPayload,
} from './mf04.response'
import type {
  ProctorSeatItem,
  ProctorViolationResponse,
  RecordProctorViolationRequest,
  ShiftAttendanceMonitor,
  SuspendExamTicketRequest,
  TicketProctorActionResponse,
  UpdateTicketAttendanceRequest,
  DirectCheckInVerificationResponse,
} from '@/types/proctor.types'

function normalizeSeat(value: unknown): ProctorSeatItem {
  const record = requireRecord(value, 'Sơ đồ ghế coi thi không hợp lệ.')
  const isLocked = readBoolean(record, 'isLocked')
  return {
    seatNumber: requiredNumber(record, 'seatNumber', 'Sơ đồ ghế thiếu số ghế.'),
    isOccupied: requiredBoolean(record, 'isOccupied', 'Sơ đồ ghế thiếu trạng thái sử dụng.'),
    ticketId: readNullableString(record, 'ticketId'),
    studentId: readNullableString(record, 'studentId'),
    studentCode: readNullableString(record, 'studentCode'),
    fullName: readNullableString(record, 'fullName'),
    ipAddress: readNullableString(record, 'ipAddress'),
    deviceId: readNullableString(record, 'deviceId'),
    deviceLockedAt: readNullableString(record, 'deviceLockedAt'),
    deviceUnlockCount: readNumber(record, 'deviceUnlockCount') ?? 0,
    violationCount: readNumber(record, 'violationCount') ?? 0,
    examSetId: readNullableString(record, 'examSetId'),
    setCode: readNullableString(record, 'examSetCode', 'setCode'),
    examCode: readNullableString(record, 'examCode'),
    status: readNullableString(record, 'status'),
    ...(isLocked !== null ? { isLocked } : {}),
    isCheckedIn: readBoolean(record, 'isCheckedIn') ?? false,
    isSuspended: readBoolean(record, 'isSuspended') ?? false,
    suspensionReason: readNullableString(record, 'suspensionReason'),
    checkedInAt: readNullableString(record, 'checkedInAt'),
    examStartedAt: readNullableString(record, 'examStartedAt'),
    submittedAt: readNullableString(record, 'submittedAt'),
    hasCheckInPhoto: readBoolean(record, 'hasCheckInPhoto') ?? undefined,
    checkInPhotoCapturedAtUtc: readNullableString(
      record,
      'checkInPhotoCapturedAtUtc',
      'checkInPhotoCapturedAt',
    ),
    directCheckInVerificationStatus: (readNullableString(record, 'directCheckInVerificationStatus') ?? 'NONE') as ProctorSeatItem['directCheckInVerificationStatus'],
    directCheckInVerificationRequestedAtUtc: readNullableString(record, 'directCheckInVerificationRequestedAtUtc'),
    directCheckInVerificationReason: readNullableString(record, 'directCheckInVerificationReason'),
    directCheckInVerificationConfirmedByUserId: readNullableString(record, 'directCheckInVerificationConfirmedByUserId'),
    directCheckInVerificationConfirmedAtUtc: readNullableString(record, 'directCheckInVerificationConfirmedAtUtc'),
    directCheckInVerificationNote: readNullableString(record, 'directCheckInVerificationNote'),
  }
}

function normalizeAttendance(payload: unknown): ShiftAttendanceMonitor {
  const record = requireRecord(unwrapPayload(payload), 'Thông tin điểm danh ca thi không hợp lệ.')
  const seats = field(record, 'seats')
  const normalizedSeats = Array.isArray(seats) ? seats.map(normalizeSeat) : []
  return {
    shiftId: requiredString(record, 'shiftId', 'Thông tin điểm danh thiếu mã ca thi.'),
    shiftName: requiredString(record, 'shiftName', 'Thông tin điểm danh thiếu tên ca.'),
    roomLab: requiredString(record, 'roomLab', 'Thông tin điểm danh thiếu phòng thi.'),
    shiftStatus: requiredString(record, 'shiftStatus', 'Thông tin điểm danh thiếu trạng thái ca.'),
    attendanceOpensAtUtc: readNullableString(record, 'attendanceOpensAtUtc'),
    attendanceClosesAtUtc: readNullableString(record, 'attendanceClosesAtUtc'),
    isAttendanceWindowOpen: readBoolean(record, 'isAttendanceWindowOpen') ?? undefined,
    isAttendanceLocked: readBoolean(record, 'isAttendanceLocked') ?? undefined,
    startTime: requiredDateString(record, 'startTime', 'Thông tin điểm danh thiếu giờ bắt đầu.'),
    endTime: requiredDateString(record, 'endTime', 'Thông tin điểm danh thiếu giờ kết thúc.'),
    totalSeats: readNumber(record, 'totalSeats', 'maxSeats') ?? (normalizedSeats.length || 24),
    assignedTicketsCount: readNumber(record, 'assignedTicketsCount') ?? 0,
    checkedInCount: readNumber(record, 'checkedInCount') ?? 0,
    waitingToStartCount: readNumber(record, 'waitingToStartCount') ?? 0,
    inProgressCount: readNumber(record, 'inProgressCount') ?? 0,
    submittedCount: readNumber(record, 'submittedCount') ?? 0,
    suspendedCount: readNumber(record, 'suspendedCount') ?? 0,
    checkInPhotoPolicy: (readNullableString(record, 'checkInPhotoPolicy') ?? 'DISABLED') as ShiftAttendanceMonitor['checkInPhotoPolicy'],
    pendingDirectVerificationCount: readNumber(record, 'pendingDirectVerificationCount') ?? 0,
    seats: normalizedSeats,
  }
}

function normalizeAction(payload: unknown): TicketProctorActionResponse {
  const record = requireRecord(unwrapPayload(payload), 'Phản hồi thao tác coi thi không hợp lệ.')
  return {
    ticketId: requiredString(record, 'ticketId', 'Phản hồi coi thi thiếu mã vé.'),
    shiftId: requiredString(record, 'shiftId', 'Phản hồi coi thi thiếu mã ca thi.'),
    studentId: requiredString(record, 'studentId', 'Phản hồi coi thi thiếu mã sinh viên.'),
    studentCode: requiredString(record, 'studentCode', 'Phản hồi coi thi thiếu mã sinh viên hiển thị.'),
    fullName: requiredString(record, 'fullName', 'Phản hồi coi thi thiếu họ tên.'),
    seatNumber: requiredNumber(record, 'seatNumber', 'Phản hồi coi thi thiếu số ghế.'),
    ipAddress: readNullableString(record, 'ipAddress'),
    examSetId: readNullableString(record, 'examSetId'),
    setCode: readNullableString(record, 'examSetCode', 'setCode'),
    status: requiredString(record, 'status', 'Phản hồi coi thi thiếu trạng thái vé.'),
    isSuspended: readBoolean(record, 'isSuspended') ?? false,
    suspensionReason: readNullableString(record, 'suspensionReason'),
    updatedAt: requiredDateString(record, 'updatedAt', 'Phản hồi coi thi thiếu thời điểm cập nhật.'),
  }
}

export const proctorService = {
  async getShiftAttendance(shiftId: string): Promise<ShiftAttendanceMonitor> {
    const response = await apiClient.get<unknown>(`/proctor/shifts/${shiftId}/attendance`)
    return normalizeAttendance(response.data)
  },

  async updateTicketAttendance(
    ticketId: string,
    payload: UpdateTicketAttendanceRequest = {},
  ): Promise<TicketProctorActionResponse> {
    const response = await apiClient.put<unknown>(`/proctor/tickets/${ticketId}/attendance`, payload)
    return normalizeAction(response.data)
  },

  async suspendTicket(
    ticketId: string,
    payload: SuspendExamTicketRequest,
  ): Promise<TicketProctorActionResponse> {
    const response = await apiClient.post<unknown>(`/proctor/tickets/${ticketId}/suspend`, payload)
    return normalizeAction(response.data)
  },

  async confirmDirectCheckInVerification(
    ticketId: string,
    note?: string | null,
  ): Promise<DirectCheckInVerificationResponse> {
    const response = await apiClient.post<unknown>(
      `/proctor/tickets/${ticketId}/direct-check-in-verification/confirm`,
      { note: note?.trim() || null },
    )
    const record = requireRecord(unwrapPayload(response.data), 'Phản hồi xác nhận đối chiếu không hợp lệ.')
    return {
      ticketId: requiredString(record, 'ticketId', 'Phản hồi thiếu mã vé.'),
      shiftId: requiredString(record, 'shiftId', 'Phản hồi thiếu mã ca.'),
      status: requiredString(record, 'status', 'Phản hồi thiếu trạng thái.') as DirectCheckInVerificationResponse['status'],
      reason: requiredString(record, 'reason', 'Phản hồi thiếu lý do.'),
      requestedAtUtc: requiredDateString(record, 'requestedAtUtc', 'Phản hồi thiếu thời điểm yêu cầu.'),
      confirmedByUserId: readNullableString(record, 'confirmedByUserId'),
      confirmedAtUtc: readNullableString(record, 'confirmedAtUtc'),
      note: readNullableString(record, 'note'),
    }
  },

  async recordViolation(
    shiftId: string,
    payload: RecordProctorViolationRequest,
  ): Promise<ProctorViolationResponse> {
    const response = await apiClient.post<unknown>(`/proctor/shifts/${shiftId}/violations`, payload)
    const record = requireRecord(unwrapPayload(response.data), 'Phản hồi báo cáo vi phạm không hợp lệ.')
    return {
      id: readNullableString(record, 'id') ?? '',
      shiftId: readNullableString(record, 'shiftId') ?? shiftId,
      ticketId: readNullableString(record, 'ticketId'),
      studentId: readNullableString(record, 'studentId'),
      eventType: readNullableString(record, 'eventType') ?? payload.eventType,
      severity: readNullableString(record, 'severity') ?? payload.severity,
      details: readNullableString(record, 'details') ?? payload.details,
      occurredAt: readNullableString(record, 'occurredAt') ?? new Date().toISOString(),
    }
  },
}

export type ProctorService = typeof proctorService
