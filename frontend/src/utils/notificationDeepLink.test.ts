import { describe, expect, it } from 'vitest'
import { resolveNotificationRoute, resolveStudentNotificationRoute } from './notificationDeepLink'
import type { StudentNotification } from '@/types/notification.types'

function notification(overrides: Partial<StudentNotification> = {}): StudentNotification {
  return {
    id: '00000000-0000-4000-8000-000000000001',
    userId: '00000000-0000-4000-8000-000000000002',
    type: 'OFFICIAL_GRADE_PUBLISHED',
    title: 'Điểm đã công bố',
    message: 'Mở kết quả',
    relatedEntityName: 'student_exam_ticket',
    relatedEntityId: '00000000-0000-4000-8000-000000000003',
    metadata: {},
    isRead: false,
    readAt: null,
    createdAt: '2026-11-14T00:00:00.000Z',
    ...overrides,
  }
}

describe('resolveStudentNotificationRoute', () => {
  it('creates an official result route from a ticket notification', () => {
    expect(resolveStudentNotificationRoute(notification())).toBe(
      '/exam?tab=results&id=00000000-0000-4000-8000-000000000003',
    )
  })

  it('uses the allowlisted metadata ticket id for appeal notifications', () => {
    expect(
      resolveStudentNotificationRoute(
        notification({
          type: 'APPEAL_DECIDED',
          relatedEntityName: 'appeal_request',
          relatedEntityId: '00000000-0000-4000-8000-000000000004',
          metadata: { ticketId: '00000000-0000-4000-8000-000000000005' },
        }),
      ),
    ).toBe('/exam?tab=results&id=00000000-0000-4000-8000-000000000005&section=appeal')
  })

  it('routes IN_CLASS_SHIFT_FINALIZED notifications to in-class exam results', () => {
    const shiftId = '00000000-0000-4000-8000-000000000099'
    expect(
      resolveStudentNotificationRoute(
        notification({
          type: 'IN_CLASS_SHIFT_FINALIZED',
          relatedEntityName: 'in_class_shift',
          relatedEntityId: shiftId,
        }),
      ),
    ).toBe(`/in-class-exam?result=${shiftId}`)

    expect(
      resolveStudentNotificationRoute(
        notification({
          type: 'IN_CLASS_SHIFT_FINALIZED',
          relatedEntityName: null,
          relatedEntityId: null,
          metadata: {},
        }),
      ),
    ).toBe('/classes')
  })

  it('returns null for SYSTEM_ANNOUNCEMENT and Admin/Proctor non-routable notifications', () => {
    expect(
      resolveNotificationRoute(
        notification({ type: 'SYSTEM_ANNOUNCEMENT', relatedEntityName: null, relatedEntityId: null }),
        'Student',
      ),
    ).toBeNull()
    expect(
      resolveNotificationRoute(
        notification({ type: 'SYSTEM_ANNOUNCEMENT' }),
        'Admin',
      ),
    ).toBeNull()
    expect(
      resolveNotificationRoute(
        notification({ type: 'SYSTEM_ANNOUNCEMENT' }),
        'Proctor',
      ),
    ).toBeNull()
  })

  it('does not follow an arbitrary external URL or an invalid id', () => {
    expect(
      resolveStudentNotificationRoute(
        notification({
          relatedEntityName: null,
          relatedEntityId: null,
          metadata: { url: 'https://evil.example/steal-session', ticketId: 'not-a-guid' },
        }),
      ),
    ).toBeNull()
  })
})

describe('resolveNotificationRoute (multi-role)', () => {
  const sessionId = '00000000-0000-4000-8000-000000000010'
  const assignmentId = '00000000-0000-4000-8000-000000000020'
  const requestId = '00000000-0000-4000-8000-000000000030'
  const appealId = '00000000-0000-4000-8000-000000000040'

  it('routes DepartmentHead preparation & question review notifications to exact detail pages', () => {
    expect(
      resolveNotificationRoute(
        notification({
          type: 'EXAM_PREPARATION_REQUESTED',
          relatedEntityName: 'official_exam_session',
          relatedEntityId: sessionId,
        }),
        'DepartmentHead',
      ),
    ).toBe(`/department-head/exam-structures/${sessionId}`)

    expect(
      resolveNotificationRoute(
        notification({
          type: 'EXAM_SET_SUBMITTED',
          metadata: { sessionId },
        }),
        'DepartmentHead',
      ),
    ).toBe(`/department-head/exam-structures/${sessionId}`)

    const courseId = '00000000-0000-4000-8000-000000000050'
    expect(
      resolveNotificationRoute(
        notification({
          type: 'EXAM_SET_SUBMITTED',
          relatedEntityName: 'course',
          relatedEntityId: courseId,
          metadata: { sessionId: null, courseId },
        }),
        'DepartmentHead',
      ),
    ).toBe(`/department-head/exam-structures?view=bank&bankCourse=${courseId}`)

    expect(
      resolveNotificationRoute(
        notification({
          type: 'QUESTION_REVIEW_SUBMITTED',
          metadata: { requestId },
        }),
        'DepartmentHead',
      ),
    ).toBe(`/department-head/question-review/${requestId}`)
  })

  it('routes Instructor authoring & review notifications directly to authoring detail or question bank', () => {
    expect(
      resolveNotificationRoute(
        notification({
          type: 'EXAM_AUTHORING_ASSIGNED',
          metadata: { sessionId, assignmentId },
        }),
        'Instructor',
      ),
    ).toBe(`/lecturer/exam-authoring/${sessionId}/${assignmentId}`)

    expect(
      resolveNotificationRoute(
        notification({
          type: 'EXAM_SET_NEEDS_REVISION',
          metadata: { sessionId, assignmentId },
        }),
        'Instructor',
      ),
    ).toBe(`/lecturer/exam-authoring/${sessionId}/${assignmentId}`)

    expect(
      resolveNotificationRoute(
        notification({
          type: 'QUESTION_REVIEW_DECIDED',
          metadata: { questionId: assignmentId },
        }),
        'Instructor',
      ),
    ).toBe('/lecturer/question-bank')

    expect(
      resolveNotificationRoute(
        notification({
          type: 'EXAM_SET_CHANGES_REQUESTED',
          metadata: { sessionId, assignmentId },
        }),
        'Instructor',
      ),
    ).toBe(`/lecturer/exam-authoring/${sessionId}/${assignmentId}`)

    expect(
      resolveNotificationRoute(
        notification({
          type: 'EXAM_SET_RETURNED_FOR_REVISION',
          metadata: { sessionId, assignmentId },
        }),
        'Instructor',
      ),
    ).toBe(`/lecturer/exam-authoring/${sessionId}/${assignmentId}`)

    expect(
      resolveNotificationRoute(
        notification({
          type: 'EXAM_AUTHORING_ASSIGNMENT_REMOVED',
          metadata: { sessionId, assignmentId },
        }),
        'Instructor',
      ),
    ).toBe('/lecturer/exam-authoring')

    expect(
      resolveNotificationRoute(
        notification({
          type: 'APPEAL_ASSIGNED',
          relatedEntityName: 'AppealRequest',
          relatedEntityId: appealId,
        }),
        'Instructor',
      ),
    ).toBe(`/lecturer/appeals/${appealId}`)

    expect(
      resolveNotificationRoute(
        notification({
          type: 'APPEAL_REASSIGNED_OUT',
          relatedEntityName: 'appeal_requests',
          relatedEntityId: appealId,
        }),
        'Instructor',
      ),
    ).toBe('/lecturer/appeals')

    expect(
      resolveNotificationRoute(
        notification({
          type: 'APPEAL_REASSIGNED_OUT',
          relatedEntityName: 'appeal_requests',
          relatedEntityId: appealId,
        }),
        'Lecturer',
      ),
    ).toBe('/lecturer/appeals')
  })

  it('routes ExaminationOfficer handover & appeal notifications cleanly and ignores unsafe metadata', () => {
    expect(
      resolveNotificationRoute(
        notification({
          type: 'EXAM_PREPARATION_HANDED_OVER',
          relatedEntityName: 'official_exam_session',
          relatedEntityId: sessionId,
        }),
        'ExaminationOfficer',
      ),
    ).toBe(`/examination-officer/exams/${sessionId}`)

    expect(
      resolveNotificationRoute(
        notification({
          type: 'APPEAL_FORWARDED',
          relatedEntityName: 'appeal_request',
          relatedEntityId: appealId,
        }),
        'ExaminationOfficer',
      ),
    ).toBe(`/examination-officer/appeals/${appealId}`)

    expect(
      resolveNotificationRoute(
        notification({
          type: 'EXAM_PREPARATION_HANDED_OVER',
          relatedEntityName: null,
          relatedEntityId: null,
          metadata: { sessionId: '../../evil', url: 'https://evil.test' },
        }),
        'ExaminationOfficer',
      ),
    ).toBe('/examination-officer/exams')
  })
})
