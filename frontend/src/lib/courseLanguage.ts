const LANGUAGE_CODE_REGEX = /^(?:ENT|PEN|ENG)(?:$|[_-]|\d{3}(?!\d))/i

export function isLanguageCourse(
  courseCode?: string | null,
  academicProgramCode?: string | null,
): boolean {
  if (academicProgramCode && LANGUAGE_CODE_REGEX.test(academicProgramCode.trim())) {
    return true
  }
  if (!courseCode) return false
  return LANGUAGE_CODE_REGEX.test(courseCode.trim())
}
