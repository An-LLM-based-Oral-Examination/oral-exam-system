import type { StartMockExamResponse } from '@/types/mockExam.types'

export function oralWindow(parts: StartMockExamResponse['oralParts'], remaining: number) {
  if (!parts?.length || remaining <= 0) return null
  let after = parts.reduce((sum, p) => sum + p.minutes * 60, 0)
  let first = 0
  for (const part of parts) {
    after -= part.minutes * 60
    const end = first + part.questionCount
    if (remaining > after) return { part, first, end, left: remaining - after }
    first = end
  }
  return null
}
