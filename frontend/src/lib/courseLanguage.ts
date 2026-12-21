const LANGUAGE_COURSE_CODE_REGEX = /^(?:ENT|PEN|ENG)\d{3}(?!\d)/i
const LANGUAGE_PROGRAM_CODE_REGEX = /^(?:ENT|PEN|ENG)(?:\d{3}(?!\d))?$/i

export function isLanguageCourse(
  courseCode?: string | null,
  academicProgramCode?: string | null,
): boolean {
  if (academicProgramCode && LANGUAGE_PROGRAM_CODE_REGEX.test(academicProgramCode.trim())) {
    return true
  }
  if (!courseCode) return false
  return LANGUAGE_COURSE_CODE_REGEX.test(courseCode.trim())
}
