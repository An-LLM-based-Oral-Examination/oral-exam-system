import apiClient from './api.client'
import {
  asArray,
  field,
  isRecord,
  readBoolean,
  readNullableNumber,
  readNullableString,
  readNumber,
  readString,
  requiredString,
  requireRecord,
  unwrapPayload,
} from './mf04.response'
import type {
  CourseAuthoringAssignmentDto,
  CreateCourseAuthoringAssignmentsRequest,
  CreateCourseAuthoringAssignmentsResponse,
  ExamSetBankItemDto,
  GetAllAuthoringAssignmentsParams,
  GetCourseAuthoringAssignmentsParams,
  GetExamSetBankParams,
  RevokeHandedOverSetResponse,
} from '@/types/mf04V3.types'
import type { PagedResult } from '@/types/rubric.types'

function normalizeCourseAuthoringAssignment(value: unknown): CourseAuthoringAssignmentDto {
  const record = requireRecord(value, 'Dữ liệu phân công soạn bộ đề không hợp lệ.')
  const sessionId = readNullableString(record, 'sessionId')
  return {
    id: requiredString(record, 'id', 'Phân công soạn bộ đề thiếu mã định danh.'),
    courseId: requiredString(record, 'courseId', 'Phân công soạn bộ đề thiếu mã môn học.'),
    sessionId,
    sessionTitle: readNullableString(record, 'sessionTitle'),
    isBankAssignment: readBoolean(record, 'isBankAssignment') ?? sessionId === null,
    structureId: readNullableString(record, 'structureId'),
    structureName: readNullableString(record, 'structureName'),
    structureVersion: readNullableNumber(record, 'structureVersion'),
    lecturerId: requiredString(record, 'lecturerId', 'Phân công soạn bộ đề thiếu mã giảng viên.'),
    lecturerName: readString(record, 'lecturerName') ?? 'Giảng viên',
    assignedBy: readString(record, 'assignedBy') ?? '',
    setCount: readNumber(record, 'setCount') ?? 0,
    deadline: readString(record, 'deadline') ?? '',
    notes: readNullableString(record, 'notes'),
    assignedAt: readString(record, 'assignedAt') ?? '',
    draft: readNumber(record, 'draft') ?? 0,
    readyDraftCount: readNumber(record, 'readyDraftCount') ?? undefined,
    pending: readNumber(record, 'pending') ?? 0,
    hasReturnedPapers: readBoolean(record, 'hasReturnedPapers') ?? false,
    needsRevision: readNumber(record, 'needsRevision') ?? 0,
    rejected: readNumber(record, 'rejected') ?? 0,
    approved: readNumber(record, 'approved') ?? 0,
  }
}

function normalizeExamSetBankItem(value: unknown): ExamSetBankItemDto {
  const record = requireRecord(value, 'Dữ liệu bộ đề trong ngân hàng không hợp lệ.')
  const rawPastCodes = field(record, 'pastSemesterCodes')
  return {
    id: requiredString(record, 'id', 'Bộ đề trong ngân hàng thiếu mã định danh.'),
    courseId: requiredString(record, 'courseId', 'Bộ đề trong ngân hàng thiếu mã môn học.'),
    structureId: readString(record, 'structureId') ?? '',
    structureVersion: readNumber(record, 'structureVersion') ?? 1,
    submissionBatchId: readNullableString(record, 'submissionBatchId'),
    submittedAt: readNullableString(record, 'submittedAt'),
    structureName: readNullableString(record, 'structureName'),
    isSessionAssignment: readBoolean(record, 'isSessionAssignment') ?? false,
    assignmentId: readNullableString(record, 'assignmentId'),
    setCode: requiredString(record, 'setCode', 'Bộ đề trong ngân hàng thiếu mã bộ đề.'),
    status: readString(record, 'status') ?? 'DRAFT',
    isSampleSet: readBoolean(record, 'isSampleSet') ?? false,
    isActive: readBoolean(record, 'isActive') ?? true,
    createdBy: readNullableString(record, 'createdBy'),
    createdByName: readNullableString(record, 'createdByName'),
    approvedBy: readNullableString(record, 'approvedBy'),
    approvedAt: readNullableString(record, 'approvedAt'),
    questionCount: readNumber(record, 'questionCount') ?? 0,
    expectedQuestionCount: readNumber(record, 'expectedQuestionCount') ?? undefined,
    usedInCurrentSemester: readBoolean(record, 'usedInCurrentSemester') ?? false,
    currentSemesterSessionTitle: readNullableString(record, 'currentSemesterSessionTitle'),
    pastUsageCount: readNumber(record, 'pastUsageCount') ?? 0,
    pastSemesterCodes: Array.isArray(rawPastCodes)
      ? rawPastCodes.filter((code): code is string => typeof code === 'string' && code.trim().length > 0)
      : [],
    handedOverToCurrentSession: readBoolean(record, 'handedOverToCurrentSession') ?? false,
    sessionSetId: readNullableString(record, 'sessionSetId'),
    canRevokeFromCurrentSession: readBoolean(record, 'canRevokeFromCurrentSession') ?? false,
  }
}

export const examSetBankService = {
  async list(
    courseId: string,
    params: GetExamSetBankParams = {},
    signal?: AbortSignal,
  ): Promise<PagedResult<ExamSetBankItemDto>> {
    const response = await apiClient.get<unknown>(
      `/courses/${encodeURIComponent(courseId)}/exam-set-bank`,
      {
        params: {
          structureId: params.structureId || undefined,
          status: params.status || undefined,
          sessionId: params.sessionId || undefined,
          search: params.search?.trim() || undefined,
          pageNumber: params.pageNumber ?? 1,
          pageSize: params.pageSize ?? 20,
        },
        ...(signal ? { signal } : {}),
      },
    )
    const unwrapped = unwrapPayload(response.data)
    const record = isRecord(unwrapped) ? unwrapped : {}
    const rawItems = Array.isArray(unwrapped) ? unwrapped : field(record, 'items')
    const items = Array.isArray(rawItems) ? rawItems.map(normalizeExamSetBankItem) : []
    const pageSize = readNumber(record, 'pageSize') ?? params.pageSize ?? 20
    const totalCount = readNumber(record, 'totalCount') ?? items.length
    const pageNumber = readNumber(record, 'pageNumber') ?? params.pageNumber ?? 1
    const totalPages =
      readNumber(record, 'totalPages') ??
      (pageSize > 0 ? Math.max(1, Math.ceil(totalCount / pageSize)) : 1)
    return {
      items,
      totalCount,
      pageNumber,
      pageSize,
      totalPages,
    }
  },

  async listAuthoringAssignments(
    courseId: string,
    params: GetCourseAuthoringAssignmentsParams = {},
    signal?: AbortSignal,
  ): Promise<CourseAuthoringAssignmentDto[]> {
    const queryParams: Record<string, string | boolean> = {}
    if (params.structureId) queryParams.structureId = params.structureId
    if (params.sessionId) queryParams.sessionId = params.sessionId
    if (typeof params.bankOnly === 'boolean') queryParams.bankOnly = params.bankOnly

    const response = await apiClient.get<unknown>(
      `/courses/${encodeURIComponent(courseId)}/authoring-assignments`,
      {
        ...(Object.keys(queryParams).length > 0 ? { params: queryParams } : {}),
        ...(signal ? { signal } : {}),
      },
    )
    return asArray(
      unwrapPayload(response.data),
      'API phân công soạn bộ đề không trả về danh sách hợp lệ.',
    ).map(normalizeCourseAuthoringAssignment)
  },

  async listAllAuthoringAssignments(
    params: GetAllAuthoringAssignmentsParams = {},
    signal?: AbortSignal,
  ): Promise<CourseAuthoringAssignmentDto[]> {
    const queryParams: Record<string, string | boolean> = {}
    if (params.courseId) queryParams.courseId = params.courseId
    if (params.structureId) queryParams.structureId = params.structureId
    if (params.sessionId) queryParams.sessionId = params.sessionId
    if (typeof params.bankOnly === 'boolean') queryParams.bankOnly = params.bankOnly

    const response = await apiClient.get<unknown>('/exam-set-bank/assignments', {
      ...(Object.keys(queryParams).length > 0 ? { params: queryParams } : {}),
      ...(signal ? { signal } : {}),
    })
    return asArray(
      unwrapPayload(response.data),
      'API danh sách phân công soạn bộ đề không trả về danh sách hợp lệ.',
    ).map(normalizeCourseAuthoringAssignment)
  },

  async createAuthoringAssignments(
    courseId: string,
    input: CreateCourseAuthoringAssignmentsRequest,
    signal?: AbortSignal,
  ): Promise<CreateCourseAuthoringAssignmentsResponse> {
    const response = await apiClient.post<unknown>(
      `/courses/${encodeURIComponent(courseId)}/authoring-assignments`,
      {
        structureId: input.structureId,
        sessionId: input.sessionId ?? null,
        lecturers: input.lecturers,
        deadline: input.deadline,
        notes: input.notes?.trim() ? input.notes.trim() : null,
      },
      ...(signal ? [{ signal }] : []),
    )
    const record = requireRecord(
      unwrapPayload(response.data),
      'Phản hồi phân công soạn bộ đề không hợp lệ.',
    )
    const rawIds = field(record, 'ids')
    const ids = Array.isArray(rawIds)
      ? rawIds.filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
      : []
    return {
      count: readNumber(record, 'count') ?? ids.length,
      ids,
    }
  },

  async revokeHandedOverSet(
    sessionId: string,
    examSetId: string,
    reason: string,
    signal?: AbortSignal,
  ): Promise<RevokeHandedOverSetResponse> {
    const trimmedReason = reason.trim()
    const response = await apiClient.delete<unknown>(
      `/official-exams/sessions/${encodeURIComponent(sessionId)}/handed-over-sets/${encodeURIComponent(examSetId)}`,
      {
        ...(trimmedReason ? { params: { reason: trimmedReason } } : {}),
        data: { reason: trimmedReason },
        ...(signal ? { signal } : {}),
      },
    )
    const record = requireRecord(
      unwrapPayload(response.data),
      'Phản hồi thu hồi bộ đề đã bàn giao không hợp lệ.',
    )
    return {
      sessionSetId: readString(record, 'sessionSetId') ?? '',
      examSetId: readString(record, 'examSetId') ?? examSetId,
      revokedAt: readString(record, 'revokedAt') ?? new Date().toISOString(),
    }
  },
}
