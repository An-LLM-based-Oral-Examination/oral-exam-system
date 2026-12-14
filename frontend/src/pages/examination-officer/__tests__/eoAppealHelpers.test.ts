import { describe, expect, it } from 'vitest'
import type { Appeal } from '@/types/appeal.types'
import type { OfficialExamSession } from '@/types/officialExam.types'
import type { SemesterOption } from '@/types/class.types'
import {
  computeBalancedCourseDraft,
  computeCourseLecturerLoads,
  groupAppealsByCourse,
} from '../eoAppealHelpers'

function makeAppeal(
  id: string,
  options: Partial<Appeal> & Pick<Appeal, 'studentId' | 'sessionId' | 'status'>,
): Appeal {
  const { studentId, sessionId, status, ...overrides } = options
  return {
    id,
    ticketId: `ticket-${id}`,
    studentId,
    studentCode: `SE-${studentId}`,
    studentName: `Student ${studentId}`,
    sessionId,
    sessionTitle: 'Legacy session title must not group appeals',
    submissionId: null,
    reason: 'Appeal reason',
    status,
    assignedTo: null,
    assignedToName: '',
    reviewedBy: null,
    reviewedByName: null,
    decision: null,
    originalScore: 6,
    proposedScore: null,
    reviewNotes: null,
    decisionNotes: null,
    createdAt: `2026-01-01T00:00:0${id.length}Z`,
    updatedAt: '2026-01-01T00:00:00Z',
    resolvedAt: null,
    ...overrides,
  }
}

function makeSession(
  id: string,
  courseId: string,
  courseCode: string,
  semesterId: string,
): OfficialExamSession {
  return {
    id,
    courseId,
    courseCode,
    courseName: `${courseCode} course`,
    semesterId,
    title: 'Official exam',
    examDate: '2026-01-01T00:00:00Z',
    hasFollowUp: false,
    maxFollowUpQuestions: 0,
    examInputMode: 'VOICE',
    transcriptBufferSeconds: 0,
    status: 'COMPLETED',
  }
}

const semesters: SemesterOption[] = [
  { id: 'fa', code: 'FA26', name: 'Fall 2026', startDate: '', endDate: '', isActive: true },
  { id: 'sp', code: 'SP26', name: 'Spring 2026', startDate: '', endDate: '', isActive: false },
]

describe('EO appeal helpers', () => {
  it('groups only by the session course and semester and isolates appeals without a matching session', () => {
    const appeals = [
      makeAppeal('appeal-1', { studentId: 'student-1', sessionId: 'session-a', status: 'SUBMITTED_TO_EXAM_OFFICE' }),
      makeAppeal('appeal-2', { studentId: 'student-2', sessionId: 'session-b', status: 'SUBMITTED_TO_EXAM_OFFICE' }),
      makeAppeal('appeal-3', { studentId: 'student-3', sessionId: 'session-c', status: 'APPROVED' }),
      makeAppeal('appeal-unmatched', { studentId: 'student-4', sessionId: 'missing', status: 'SUBMITTED_TO_EXAM_OFFICE' }),
    ]
    const result = groupAppealsByCourse(
      appeals,
      [
        makeSession('session-a', 'course-1', 'SWD392', 'fa'),
        makeSession('session-b', 'course-1', 'SWD392', 'fa'),
        makeSession('session-c', 'course-1', 'SWD392', 'sp'),
      ],
      semesters,
    )

    expect(result.groups).toHaveLength(2)
    expect(result.groups.find((group) => group.semesterId === 'fa')).toMatchObject({
      courseId: 'course-1',
      courseCode: 'SWD392',
      semesterCode: 'FA26',
      sessionIds: ['session-a', 'session-b'],
    })
    expect(result.unmatchedAppeals.map((appeal) => appeal.id)).toEqual(['appeal-unmatched'])
  })

  it('counts distinct students only for active assignments and includes saved drafts', () => {
    const appeals = [
      makeAppeal('assigned-1', { studentId: 'student-1', sessionId: 's1', status: 'ASSIGNED_TO_LECTURER', assignedTo: 'lecturer-1' }),
      makeAppeal('assigned-2', { studentId: 'student-1', sessionId: 's2', status: 'REGRADED_BY_LECTURER', assignedTo: 'lecturer-1' }),
      makeAppeal('done', { studentId: 'student-2', sessionId: 's1', status: 'APPROVED', assignedTo: 'lecturer-2' }),
      makeAppeal('cancelled', { studentId: 'student-3', sessionId: 's1', status: 'CANCELLED', assignedTo: 'lecturer-1' }),
      makeAppeal('stale-pending', { studentId: 'student-4', sessionId: 's1', status: 'SUBMITTED_TO_EXAM_OFFICE', assignedTo: 'legacy-id' }),
      makeAppeal('draft', { studentId: 'student-5', sessionId: 's1', status: 'SUBMITTED_TO_EXAM_OFFICE' }),
    ]

    const loads = computeCourseLecturerLoads(appeals, { draft: 'lecturer-1' })
    expect(Array.from(loads.get('lecturer-1') ?? []).sort()).toEqual(['student-1', 'student-5'])
    expect(loads.get('lecturer-2')).toEqual(new Set(['student-2']))
    expect(loads.has('legacy-id')).toBe(false)
  })

  it('suggests balanced assignments within the per-course student and global appeal caps', () => {
    const pending = [
      makeAppeal('pending-1', { studentId: 'new-1', sessionId: 's1', status: 'SUBMITTED_TO_EXAM_OFFICE' }),
      makeAppeal('pending-2', { studentId: 'new-2', sessionId: 's1', status: 'SUBMITTED_TO_EXAM_OFFICE' }),
      makeAppeal('pending-3', { studentId: 'new-3', sessionId: 's1', status: 'SUBMITTED_TO_EXAM_OFFICE' }),
    ]
    const existingStudents = new Set(Array.from({ length: 11 }, (_, index) => `existing-${index}`))
    const otherExistingStudents = new Set(Array.from({ length: 11 }, (_, index) => `other-existing-${index}`))
    const assignments = computeBalancedCourseDraft(
      pending,
      new Map([
        ['pending-1', ['lecturer-full', 'lecturer-open']],
        ['pending-2', ['lecturer-full', 'lecturer-open']],
        ['pending-3', ['lecturer-global-full']],
      ]),
      new Map([
        ['lecturer-full', existingStudents],
        ['lecturer-open', otherExistingStudents],
      ]),
      new Map([
        ['lecturer-full', 24],
        ['lecturer-open', 2],
        ['lecturer-global-full', 0],
      ]),
      12,
    )

    expect(Object.keys(assignments)).toHaveLength(2)
    expect(assignments).toMatchObject({
      'pending-1': 'lecturer-full',
      'pending-2': 'lecturer-open',
    })
    expect(assignments['pending-3']).toBeUndefined()
  })

  it('groups directly from enriched appeal course and semester fields without requiring session lookup', () => {
    const enriched = [
      makeAppeal('enriched-1', {
        studentId: 'student-e1',
        sessionId: 'session-unloaded',
        status: 'SUBMITTED_TO_EXAM_OFFICE',
        courseId: 'course-swt',
        courseCode: 'SWT301',
        courseName: 'Software Testing',
        semesterId: 'sem-fa26',
        semesterCode: 'FA26',
      }),
    ]
    const result = groupAppealsByCourse(enriched, [], [])
    expect(result.unmatchedAppeals).toHaveLength(0)
    expect(result.groups).toHaveLength(1)
    expect(result.groups[0]).toMatchObject({
      courseId: 'course-swt',
      courseCode: 'SWT301',
      courseName: 'Software Testing',
      semesterId: 'sem-fa26',
      semesterCode: 'FA26',
    })
  })
})
