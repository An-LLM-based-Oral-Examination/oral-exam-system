import type { OfficialExamSession } from '@/types/officialExam.types'

export function reviewCourseFilter(sessions: OfficialExamSession[], course: string) {
  const courses = new Map<string, string>()
  for (const session of sessions) {
    const label = [session.courseCode?.trim(), session.courseName?.trim()].filter(Boolean).join(' · ')
    if (session.courseId && label) courses.set(session.courseId, label)
  }
  const options = Array.from(courses, ([value, label]) => ({ value, label }))
    .sort((a, b) => a.label.localeCompare(b.label, 'vi', { numeric: true }))
  const selectedCourse = options.length > 1 && courses.has(course) ? course : 'ALL'
  return { options, selectedCourse }
}
