const LANGUAGE_COURSE_CODE_REGEX = /^ENT\d{3}$/i

export function isLanguageCourse(courseCode?: string | null): boolean {
  if (!courseCode) return false
  return LANGUAGE_COURSE_CODE_REGEX.test(courseCode.trim())
}
