import type { StudentNotification } from '@/types/notification.types'

const GUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function isGuid(value: string | null | undefined): value is string {
  return value != null && GUID_PATTERN.test(value)
}

function readMetadata(notification: StudentNotification, key: string): string | null {
  const value =
    notification.metadata[key] ?? notification.metadata[key.charAt(0).toUpperCase() + key.slice(1)]
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

function guidFrom(
  notification: StudentNotification,
  metadataKey: string,
  entityNames: string[] = [],
): string | null {
  const metaValue = readMetadata(notification, metadataKey)
  if (isGuid(metaValue)) return metaValue

  const entityName = notification.relatedEntityName?.toLowerCase() ?? ''
  if (entityNames.includes(entityName) && isGuid(notification.relatedEntityId)) {
    return notification.relatedEntityId
  }
  return null
}

function ticketIdFrom(notification: StudentNotification): string | null {
  return guidFrom(notification, 'ticketId', ['student_exam_ticket', 'student_exam_tickets'])
}

export function resolveStudentNotificationRoute(notification: StudentNotification): string | null {
  const type = notification.type.toUpperCase()
  const ticketId = ticketIdFrom(notification)

  if (
    (type === 'OFFICIAL_GRADE_PUBLISHED' ||
      type === 'APPEAL_FORWARDED' ||
      type === 'APPEAL_ASSIGNED' ||
      type === 'APPEAL_REGRADED' ||
      type === 'APPEAL_DECIDED') &&
    ticketId
  ) {
    const section = type.startsWith('APPEAL_') ? '&section=appeal' : ''
    return `/exam?tab=results&id=${encodeURIComponent(ticketId)}${section}`
  }

  if (type === 'IN_CLASS_SHIFT_FINALIZED') {
    const shiftId = guidFrom(notification, 'shiftId', [
      'in_class_shift',
      'in_class_shifts',
      'inclassshift',
      'in_class_exam_shift',
      'in_class_exam_shifts',
    ])
    return shiftId
      ? `/in-class-exam?result=${encodeURIComponent(shiftId)}`
      : '/classes'
  }

  return null
}

export function resolveNotificationRoute(
  notification: StudentNotification,
  role?: string | null,
): string | null {
  const normalizedRole = (role ?? '').trim()
  if (normalizedRole === 'Student') {
    return resolveStudentNotificationRoute(notification)
  }

  const type = notification.type.toUpperCase()
  const sessionId = guidFrom(notification, 'sessionId', [
    'official_exam_session',
    'official_exam_sessions',
  ])
  const courseId = guidFrom(notification, 'courseId', ['course', 'courses'])
  const assignmentId = guidFrom(notification, 'assignmentId', [
    'exam_authoring_assignment',
    'exam_authoring_assignments',
  ])
  const appealId = guidFrom(notification, 'appealId', [
    'appeal_request',
    'appeal_requests',
    'appealrequest',
  ])
  const requestId = guidFrom(notification, 'requestId', [
    'question_review_request',
    'question_review_requests',
  ])

  if (normalizedRole === 'DepartmentHead') {
    if (type === 'EXAM_SET_SUBMITTED') {
      if (sessionId) {
        return `/department-head/exam-structures/${encodeURIComponent(sessionId)}`
      }
      if (courseId) {
        return `/department-head/exam-structures?view=bank&bankCourse=${encodeURIComponent(courseId)}`
      }
      return '/department-head/exam-structures'
    }
    if (type === 'EXAM_PREPARATION_REQUESTED') {
      return sessionId
        ? `/department-head/exam-structures/${encodeURIComponent(sessionId)}`
        : '/department-head/exam-structures'
    }
    if (type === 'QUESTION_REVIEW_SUBMITTED') {
      return requestId
        ? `/department-head/question-review/${encodeURIComponent(requestId)}`
        : '/department-head/question-review'
    }
    if (type.startsWith('APPEAL_')) {
      return '/department-head/dashboard'
    }
    return null
  }

  if (normalizedRole === 'Instructor' || normalizedRole === 'Lecturer') {
    if (type === 'EXAM_AUTHORING_ASSIGNMENT_REMOVED') {
      return '/lecturer/exam-authoring'
    }
    if (
      type === 'EXAM_AUTHORING_ASSIGNED' ||
      type === 'EXAM_SET_APPROVED' ||
      type === 'EXAM_SET_NEEDS_REVISION' ||
      type === 'EXAM_SET_CHANGES_REQUESTED' ||
      type === 'EXAM_SET_RETURNED_FOR_REVISION' ||
      type === 'EXAM_SET_REJECTED'
    ) {
      if (sessionId && assignmentId) {
        return `/lecturer/exam-authoring/${encodeURIComponent(sessionId)}/${encodeURIComponent(assignmentId)}`
      }
      return '/lecturer/exam-authoring'
    }
    if (type === 'QUESTION_REVIEW_DECIDED') {
      return '/lecturer/question-bank'
    }
    if (type === 'APPEAL_REASSIGNED_OUT') {
      return '/lecturer/appeals'
    }
    if (type.startsWith('APPEAL_')) {
      return appealId
        ? `/lecturer/appeals/${encodeURIComponent(appealId)}`
        : '/lecturer/appeals'
    }
    return null
  }

  if (normalizedRole === 'ExaminationOfficer') {
    if (type === 'EXAM_PREPARATION_HANDED_OVER' || type === 'EXAM_PREPARATION_REQUESTED') {
      return sessionId
        ? `/examination-officer/exams/${encodeURIComponent(sessionId)}`
        : '/examination-officer/exams'
    }
    if (type.startsWith('APPEAL_')) {
      return appealId
        ? `/examination-officer/appeals/${encodeURIComponent(appealId)}`
        : '/examination-officer/appeals'
    }
    return null
  }

  return null
}
