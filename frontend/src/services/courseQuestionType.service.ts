import apiClient from './api.client'
import {
  field,
  isRecord,
  readBoolean,
  readNullableString,
  readNumber,
  readString,
  requiredString,
  requireRecord,
  unwrapPayload,
} from './mf04.response'
import { normalizeQuestionArchetype } from '@/lib/mf04V4Archetypes'
import type {
  CourseQuestionTypeDto,
  CreateCourseQuestionTypeRequest,
  UpdateCourseQuestionTypeRequest,
} from '@/types/mf04V3.types'

function normalizeOptionalCode(value: string | null | undefined): string | null {
  const trimmed = (value ?? '').trim()
  return trimmed.length > 0 ? trimmed : null
}

function normalizeCourseQuestionType(value: unknown): CourseQuestionTypeDto {
  const record = requireRecord(value, 'Dữ liệu loại câu hỏi không hợp lệ.')
  const rawCode = readString(record, 'code')
  const canDelete = readBoolean(record, 'canDelete')
  return {
    id: requiredString(record, 'id', 'Loại câu hỏi thiếu mã định danh.'),
    courseId: requiredString(record, 'courseId', 'Loại câu hỏi thiếu mã môn học.'),
    code: rawCode?.trim() ? rawCode.trim() : null,
    name: requiredString(record, 'name', 'Loại câu hỏi thiếu tên hiển thị.'),
    description: readNullableString(record, 'description'),
    displayOrder: readNumber(record, 'displayOrder') ?? 1,
    isActive: readBoolean(record, 'isActive') ?? true,
    usageCount: readNumber(record, 'usageCount') ?? 0,
    ...(canDelete !== null ? { canDelete } : {}),
    archetypeCode: normalizeQuestionArchetype(field(record, 'archetypeCode')),
    createdBy: readNullableString(record, 'createdBy'),
    createdAt: readString(record, 'createdAt') ?? '',
    updatedAt: readString(record, 'updatedAt') ?? '',
  }
}

export const courseQuestionTypeService = {
  async list(
    courseId: string,
    includeInactive = false,
    signal?: AbortSignal,
  ): Promise<CourseQuestionTypeDto[]> {
    const response = await apiClient.get<unknown>(
      `/courses/${encodeURIComponent(courseId)}/question-types`,
      {
        params: { includeInactive },
        ...(signal ? { signal } : {}),
      },
    )
    const unwrapped = unwrapPayload(response.data)
    if (Array.isArray(unwrapped)) {
      return unwrapped.map(normalizeCourseQuestionType)
    }
    if (isRecord(unwrapped)) {
      const items = field(unwrapped, 'items')
      if (Array.isArray(items)) {
        return items.map(normalizeCourseQuestionType)
      }
    }
    return []
  },

  async create(
    courseId: string,
    input: CreateCourseQuestionTypeRequest,
    signal?: AbortSignal,
  ): Promise<CourseQuestionTypeDto> {
    const response = await apiClient.post<unknown>(
      `/courses/${encodeURIComponent(courseId)}/question-types`,
      {
        code: normalizeOptionalCode(input.code),
        name: input.name.trim(),
        description: input.description?.trim() ? input.description.trim() : null,
        displayOrder: input.displayOrder,
        ...(input.archetypeCode ? { archetypeCode: input.archetypeCode } : {}),
      },
      ...(signal ? [{ signal }] : []),
    )
    return normalizeCourseQuestionType(unwrapPayload(response.data))
  },

  async update(
    courseId: string,
    id: string,
    input: UpdateCourseQuestionTypeRequest,
    signal?: AbortSignal,
  ): Promise<CourseQuestionTypeDto> {
    const response = await apiClient.put<unknown>(
      `/courses/${encodeURIComponent(courseId)}/question-types/${encodeURIComponent(id)}`,
      {
        code: normalizeOptionalCode(input.code),
        name: input.name.trim(),
        description: input.description?.trim() ? input.description.trim() : null,
        displayOrder: input.displayOrder,
        isActive: input.isActive,
        ...(input.archetypeCode ? { archetypeCode: input.archetypeCode } : {}),
      },
      ...(signal ? [{ signal }] : []),
    )
    return normalizeCourseQuestionType(unwrapPayload(response.data))
  },

  async remove(courseId: string, id: string, signal?: AbortSignal): Promise<void> {
    await apiClient.delete(
      `/courses/${encodeURIComponent(courseId)}/question-types/${encodeURIComponent(id)}`,
      ...(signal ? [{ signal }] : []),
    )
  },
}
