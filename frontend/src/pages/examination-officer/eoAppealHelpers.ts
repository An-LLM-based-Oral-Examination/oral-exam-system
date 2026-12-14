import type { Appeal } from '@/types/appeal.types'
import type { SemesterOption } from '@/types/class.types'
import type { OfficialExamSession } from '@/types/officialExam.types'

export interface EoAppealCourseGroup {
  key: string
  courseId: string
  courseCode: string
  courseName: string
  semesterId: string
  semesterCode: string
  appeals: Appeal[]
  sessionIds: string[]
}

export interface GroupedAppealsResult {
  groups: EoAppealCourseGroup[]
  unmatchedAppeals: Appeal[]
}

const CANCELLED = 'CANCELLED'
const ASSIGNMENT_STATES = new Set(['ASSIGNED_TO_LECTURER', 'REGRADED_BY_LECTURER', 'APPROVED', 'REJECTED'])

export function normalizeAppealStatus(status: string): string {
  return status.trim().toUpperCase()
}

export function isCancelledAppeal(appeal: Appeal): boolean {
  return normalizeAppealStatus(appeal.status) === CANCELLED
}

export function groupAppealsByCourse(
  appeals: Appeal[],
  sessions: OfficialExamSession[],
  semesters: SemesterOption[],
): GroupedAppealsResult {
  const sessionsById = new Map(sessions.map((session) => [session.id, session]))
  const semestersById = new Map(semesters.map((semester) => [semester.id, semester]))
  const grouped = new Map<string, EoAppealCourseGroup>()
  const unmatchedAppeals: Appeal[] = []

  for (const appeal of appeals) {
    const session = sessionsById.get(appeal.sessionId)
    const courseId = appeal.courseId?.trim() || session?.courseId?.trim() || ''
    const semesterId = appeal.semesterId?.trim() || session?.semesterId?.trim() || ''
    if (!courseId || !semesterId) {
      unmatchedAppeals.push(appeal)
      continue
    }

    const key = `${courseId}:${semesterId}`
    let group = grouped.get(key)
    if (!group) {
      const semester = semestersById.get(semesterId)
      group = {
        key,
        courseId,
        courseCode: appeal.courseCode?.trim() || session?.courseCode?.trim() || courseId,
        courseName: appeal.courseName?.trim() || session?.courseName?.trim() || 'Môn học',
        semesterId,
        semesterCode: appeal.semesterCode?.trim() || semester?.code?.trim() || `Kỳ ${semesterId.slice(0, 8)}`,
        appeals: [],
        sessionIds: [],
      }
      grouped.set(key, group)
    }
    group.appeals.push(appeal)
    if (!group.sessionIds.includes(appeal.sessionId)) group.sessionIds.push(appeal.sessionId)
  }

  return {
    groups: [...grouped.values()].sort((left, right) => {
      const leftSubmitted = left.appeals.filter(
        (appeal) => normalizeAppealStatus(appeal.status) === 'SUBMITTED_TO_EXAM_OFFICE',
      ).length
      const rightSubmitted = right.appeals.filter(
        (appeal) => normalizeAppealStatus(appeal.status) === 'SUBMITTED_TO_EXAM_OFFICE',
      ).length
      if (leftSubmitted !== rightSubmitted) return rightSubmitted - leftSubmitted

      const leftLegacy = left.appeals.filter(
        (appeal) => normalizeAppealStatus(appeal.status) === 'REGRADED_BY_LECTURER',
      ).length
      const rightLegacy = right.appeals.filter(
        (appeal) => normalizeAppealStatus(appeal.status) === 'REGRADED_BY_LECTURER',
      ).length
      if (leftLegacy !== rightLegacy) return rightLegacy - leftLegacy
      return (
        left.courseCode.localeCompare(right.courseCode) ||
        left.semesterCode.localeCompare(right.semesterCode) ||
        left.courseId.localeCompare(right.courseId)
      )
    }),
    unmatchedAppeals,
  }
}

export function computeCourseLecturerLoads(
  appeals: Appeal[],
  draftAssignments: Readonly<Record<string, string>> = {},
): Map<string, Set<string>> {
  const loads = new Map<string, Set<string>>()

  for (const appeal of appeals) {
    if (isCancelledAppeal(appeal)) continue
    const status = normalizeAppealStatus(appeal.status)
    const draftLecturerId = draftAssignments[appeal.id]
    const assignedLecturerId = ASSIGNMENT_STATES.has(status) ? appeal.assignedTo : ''
    const lecturerId = draftLecturerId ?? assignedLecturerId ?? ''
    if (!lecturerId) continue
    const studentIds = loads.get(lecturerId) ?? new Set<string>()
    studentIds.add(appeal.studentId)
    loads.set(lecturerId, studentIds)
  }

  return loads
}

export function computeBalancedCourseDraft(
  pendingAppeals: Appeal[],
  eligibleMap: ReadonlyMap<string, readonly string[]>,
  currentLoads: ReadonlyMap<string, ReadonlySet<string>>,
  globalRemainingMap: ReadonlyMap<string, number>,
  maxPerCourse = 12,
): Record<string, string> {
  const loads = new Map<string, Set<string>>(
    [...currentLoads].map(([lecturerId, studentIds]) => [lecturerId, new Set(studentIds)]),
  )
  const remaining = new Map(globalRemainingMap)
  const assignments: Record<string, string> = {}
  const ordered = [...pendingAppeals]
    .filter((appeal) => normalizeAppealStatus(appeal.status) === 'SUBMITTED_TO_EXAM_OFFICE')
    .sort((left, right) => {
      const leftCandidates = eligibleMap.get(left.id)?.length ?? 0
      const rightCandidates = eligibleMap.get(right.id)?.length ?? 0
      if (leftCandidates !== rightCandidates) return leftCandidates - rightCandidates
      return left.createdAt.localeCompare(right.createdAt) || left.studentCode.localeCompare(right.studentCode)
    })

  for (const appeal of ordered) {
    const candidates = eligibleMap.get(appeal.id) ?? []
    const available = candidates
      .filter((lecturerId) => (remaining.get(lecturerId) ?? 0) > 0)
      .map((lecturerId) => {
        const studentIds = loads.get(lecturerId) ?? new Set<string>()
        const nextCount = studentIds.size + (studentIds.has(appeal.studentId) ? 0 : 1)
        return { lecturerId, studentIds, nextCount, currentCount: studentIds.size }
      })
      .filter((candidate) => candidate.nextCount <= maxPerCourse)
      .sort(
        (left, right) =>
          left.currentCount - right.currentCount ||
          (remaining.get(right.lecturerId) ?? 0) -
            (remaining.get(left.lecturerId) ?? 0) ||
          left.lecturerId.localeCompare(right.lecturerId),
      )

    const selected = available[0]
    if (!selected) continue
    selected.studentIds.add(appeal.studentId)
    loads.set(selected.lecturerId, selected.studentIds)
    remaining.set(selected.lecturerId, (remaining.get(selected.lecturerId) ?? 0) - 1)
    assignments[appeal.id] = selected.lecturerId
  }

  return assignments
}
