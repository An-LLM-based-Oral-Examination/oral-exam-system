import apiClient from './api.client'
import {
  asArray,
  field,
  readBoolean,
  readNullableNumber,
  readNullableString,
  readNumber,
  requiredDateString,
  requiredString,
  requireRecord,
  unwrapPayload,
} from './mf04.response'
import { normalizeAuditEvidence } from './officialExam.service'
import type {
  Appeal,
  AppealAllocationProposal,
  AppealAssignmentProposalItem,
  AssignAppealLecturerRequest,
  BatchAssignAppealsRequest,
  BatchAssignAppealsResponse,
  CreateAppealRequest,
  GetAllocationProposalParams,
  GetAppealsParams,
  LecturerAllocationSummary,
  RegradeAppealRequest,
  ReviewAppealRequest,
} from '@/types/appeal.types'
import type { AuditEvidenceItem } from '@/types/officialExam.types'

function normalizeAppeal(value: unknown): Appeal {
  const record = requireRecord(value, 'Đơn phúc khảo không hợp lệ.')
  const courseId = readNullableString(record, 'courseId')
  const courseCode = readNullableString(record, 'courseCode')
  const courseName = readNullableString(record, 'courseName')
  const semesterId = readNullableString(record, 'semesterId')
  const semesterCode = readNullableString(record, 'semesterCode')
  const academicProgramId = readNullableString(record, 'academicProgramId')
  const academicProgramCode = readNullableString(record, 'academicProgramCode')
  const academicProgramName = readNullableString(record, 'academicProgramName')
  const initialExaminerUserId = readNullableString(record, 'initialExaminerUserId')
  const initialAuditorUserId = readNullableString(record, 'initialAuditorUserId')
  const pendingHours = readNullableNumber(record, 'pendingHours')
  return {
    id: requiredString(record, 'id', 'Đơn phúc khảo thiếu mã đơn.'),
    ticketId: requiredString(record, 'ticketId', 'Đơn phúc khảo thiếu mã vé thi.'),
    studentId: requiredString(record, 'studentId', 'Đơn phúc khảo thiếu mã sinh viên.'),
    studentCode: readNullableString(record, 'studentCode') ?? '—',
    studentName: requiredString(record, 'studentName', 'Đơn phúc khảo thiếu tên sinh viên.'),
    sessionId: requiredString(record, 'sessionId', 'Đơn phúc khảo thiếu mã kỳ thi.'),
    sessionTitle: requiredString(record, 'sessionTitle', 'Đơn phúc khảo thiếu tên kỳ thi.'),
    ...(courseId !== null ? { courseId } : {}),
    ...(courseCode !== null ? { courseCode } : {}),
    ...(courseName !== null ? { courseName } : {}),
    ...(semesterId !== null ? { semesterId } : {}),
    ...(semesterCode !== null ? { semesterCode } : {}),
    ...(academicProgramId !== null ? { academicProgramId } : {}),
    ...(academicProgramCode !== null ? { academicProgramCode } : {}),
    ...(academicProgramName !== null ? { academicProgramName } : {}),
    submissionId: readNullableString(record, 'submissionId'),
    paperStatus: readNullableString(record, 'paperStatus'),
    targetQuestionId: readNullableString(record, 'targetQuestionId'),
    targetItemId: readNullableString(record, 'targetItemId'),
    reason: requiredString(record, 'reason', 'Đơn phúc khảo thiếu lý do.'),
    status: requiredString(record, 'status', 'Đơn phúc khảo thiếu trạng thái.'),
    assignedTo: readNullableString(record, 'assignedTo'),
    assignedToName: readNullableString(record, 'assignedToName') ?? '',
    ...(initialExaminerUserId !== null ? { initialExaminerUserId } : {}),
    ...(initialAuditorUserId !== null ? { initialAuditorUserId } : {}),
    reviewedBy: readNullableString(record, 'reviewedBy'),
    reviewedByName: readNullableString(record, 'reviewedByName'),
    decision: readNullableString(record, 'decision'),
    originalScore: readNullableNumber(record, 'originalScore'),
    proposedScore: readNullableNumber(record, 'proposedScore'),
    reviewNotes: readNullableString(record, 'reviewNotes'),
    decisionNotes: readNullableString(record, 'decisionNotes'),
    createdAt: requiredDateString(record, 'createdAt', 'Đơn phúc khảo thiếu thời điểm tạo.'),
    updatedAt: requiredDateString(record, 'updatedAt', 'Đơn phúc khảo thiếu thời điểm cập nhật.'),
    resolvedAt: readNullableString(record, 'resolvedAt'),
    ...(pendingHours !== null ? { pendingHours } : {}),
    ...(readBoolean(record, 'isOverdueSla') ? { isOverdueSla: true } : {}),
  }
}

function normalizeLecturerSummary(value: unknown): LecturerAllocationSummary {
  const record = requireRecord(value, 'Thông tin phân bổ giảng viên không hợp lệ.')
  const existingActiveCount = readNullableNumber(record, 'existingActiveCount')
  const remainingQuota = readNullableNumber(record, 'remainingQuota')
  const courseStudentCount = readNullableNumber(record, 'courseStudentCount')
  const remainingCourseStudentQuota = readNullableNumber(record, 'remainingCourseStudentQuota')
  return {
    lecturerId: requiredString(record, 'lecturerId', 'Thiếu mã giảng viên.'),
    lecturerName: readNullableString(record, 'lecturerName') ?? 'Giảng viên',
    email: readNullableString(record, 'email') ?? '',
    assignedCount: readNumber(record, 'assignedCount') ?? 0,
    ...(existingActiveCount !== null ? { existingActiveCount } : {}),
    ...(remainingQuota !== null ? { remainingQuota } : {}),
    ...(courseStudentCount !== null ? { courseStudentCount } : {}),
    ...(remainingCourseStudentQuota !== null ? { remainingCourseStudentQuota } : {}),
  }
}

function normalizeProposalItem(value: unknown): AppealAssignmentProposalItem {
  const record = requireRecord(value, 'Đề xuất phân bổ đơn phúc khảo không hợp lệ.')
  const rawEligible = field(record, 'eligibleLecturerIds')
  const eligibleLecturerIds = Array.isArray(rawEligible)
    ? rawEligible.filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
    : undefined
  const courseId = readNullableString(record, 'courseId')
  const courseCode = readNullableString(record, 'courseCode')
  const courseName = readNullableString(record, 'courseName')
  const semesterId = readNullableString(record, 'semesterId')
  const semesterCode = readNullableString(record, 'semesterCode')
  return {
    appealId: requiredString(record, 'appealId', 'Thiếu mã đơn phúc khảo.'),
    ticketId: requiredString(record, 'ticketId', 'Thiếu mã vé thi.'),
    studentCode: readNullableString(record, 'studentCode') ?? '',
    studentName: readNullableString(record, 'studentName') ?? '',
    sessionId: readNullableString(record, 'sessionId') ?? '',
    sessionTitle: readNullableString(record, 'sessionTitle') ?? '',
    ...(courseId !== null ? { courseId } : {}),
    ...(courseCode !== null ? { courseCode } : {}),
    ...(courseName !== null ? { courseName } : {}),
    ...(semesterId !== null ? { semesterId } : {}),
    ...(semesterCode !== null ? { semesterCode } : {}),
    initialExaminerUserId: readNullableString(record, 'initialExaminerUserId'),
    initialExaminerName: readNullableString(record, 'initialExaminerName'),
    proposedLecturerId: readNullableString(record, 'proposedLecturerId'),
    proposedLecturerName: readNullableString(record, 'proposedLecturerName'),
    originalScore: readNullableNumber(record, 'originalScore'),
    reason: readNullableString(record, 'reason') ?? '',
    ...(eligibleLecturerIds ? { eligibleLecturerIds } : {}),
  }
}

export const appealsService = {
  async create(payload: CreateAppealRequest): Promise<Appeal> {
    const response = await apiClient.post<unknown>('/appeals', payload)
    return normalizeAppeal(response.data)
  },

  async list(params: GetAppealsParams = {}): Promise<Appeal[]> {
    const response = await apiClient.get<unknown>('/appeals', { params })
    return asArray(response.data, 'API phúc khảo không trả về danh sách đơn.').map(normalizeAppeal)
  },

  async getById(id: string): Promise<Appeal> {
    const response = await apiClient.get<unknown>(`/appeals/${encodeURIComponent(id)}`)
    return normalizeAppeal(unwrapPayload(response.data))
  },

  async review(id: string, payload: ReviewAppealRequest): Promise<Appeal> {
    const response = await apiClient.put<unknown>(
      `/appeals/${encodeURIComponent(id)}/review`,
      payload,
    )
    return normalizeAppeal(response.data)
  },

  async assignLecturer(id: string, payload: AssignAppealLecturerRequest): Promise<Appeal> {
    const response = await apiClient.post<unknown>(
      `/examination-officer/appeals/${encodeURIComponent(id)}/assign-lecturer`,
      payload,
    )
    return normalizeAppeal(response.data)
  },

  async getAllocationProposal(
    params?: string | GetAllocationProposalParams,
  ): Promise<AppealAllocationProposal> {
    const queryParams: GetAllocationProposalParams | undefined =
      typeof params === 'string'
        ? params.trim()
          ? { sessionId: params.trim() }
          : undefined
        : params
          ? {
              ...(params.sessionId?.trim() ? { sessionId: params.sessionId.trim() } : {}),
              ...(params.courseId?.trim() ? { courseId: params.courseId.trim() } : {}),
              ...(params.semesterId?.trim() ? { semesterId: params.semesterId.trim() } : {}),
            }
          : undefined
    const response = await apiClient.get<unknown>(
      '/examination-officer/appeals/propose-allocation',
      {
        params: queryParams && Object.keys(queryParams).length > 0 ? queryParams : undefined,
      },
    )
    const record = requireRecord(unwrapPayload(response.data), 'Đề xuất phân bổ không hợp lệ.')
    const summaries = field(record, 'lecturerSummaries')
    const items = field(record, 'items')
    return {
      totalAppeals: readNumber(record, 'totalAppeals') ?? 0,
      totalLecturers: readNumber(record, 'totalLecturers') ?? 0,
      exceedsStandardQuota: readBoolean(record, 'exceedsStandardQuota') ?? false,
      lecturerSummaries: Array.isArray(summaries) ? summaries.map(normalizeLecturerSummary) : [],
      items: Array.isArray(items) ? items.map(normalizeProposalItem) : [],
    }
  },

  async batchAssign(payload: BatchAssignAppealsRequest): Promise<BatchAssignAppealsResponse> {
    const response = await apiClient.post<unknown>(
      '/examination-officer/appeals/batch-assign',
      payload,
    )
    const record = requireRecord(
      unwrapPayload(response.data),
      'Phản hồi phân công đồng loạt không hợp lệ.',
    )
    const assigned = field(record, 'assignedAppeals')
    const totalAssigned = readNumber(record, 'totalAssigned') ?? 0
    return {
      totalAssigned,
      assignedCount: readNumber(record, 'assignedCount') ?? totalAssigned,
      failedCount: readNumber(record, 'failedCount') ?? 0,
      assignedAppeals: Array.isArray(assigned) ? assigned.map(normalizeAppeal) : [],
    }
  },

  async regrade(id: string, payload: RegradeAppealRequest): Promise<Appeal> {
    const response = await apiClient.put<unknown>(
      `/appeals/${encodeURIComponent(id)}/regrade`,
      payload,
    )
    return normalizeAppeal(response.data)
  },

  async getEvidence(appealId: string): Promise<AuditEvidenceItem> {
    const response = await apiClient.get<unknown>(
      `/appeals/${encodeURIComponent(appealId)}/evidence`,
    )
    return normalizeAuditEvidence(unwrapPayload(response.data))
  },
}

export type AppealsService = typeof appealsService
