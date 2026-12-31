const PROGRAM_CODE_REGEX = /^(?:ENT|PEN|ENG)\d*$/i
const LANGUAGE_CODE_REGEX = /^(?:ENT|PEN|ENG)(?:$|[_-]|\d{3}(?!\d))/i

export function isLanguageCourse(
  courseCode?: string | null,
  academicProgramCode?: string | null,
): boolean {
  const program = academicProgramCode?.trim() ?? ''
  const course = courseCode?.trim() ?? ''
  return (
    (program.length <= 64 && PROGRAM_CODE_REGEX.test(program)) ||
    (course.length <= 64 && LANGUAGE_CODE_REGEX.test(course))
  )
}
