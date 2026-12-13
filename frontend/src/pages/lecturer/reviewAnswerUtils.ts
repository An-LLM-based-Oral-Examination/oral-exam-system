import type { AuditMainSubmissionItem } from '@/types/officialExam.types'

export function formatConfidence(value: number | null) {
  if (value === null) return 'Chưa có'
  return `${Math.round(value * 100)}%`
}

export function formatSubmissionTabLabel(sub: AuditMainSubmissionItem, fallbackIndex = 0): string {
  const base = `Câu ${sub.orderIndex || fallbackIndex + 1}`
  return sub.questionItemOrderIndex != null ? `${base} · Ý ${sub.questionItemOrderIndex}` : base
}

function isQuestionPart(item: AuditMainSubmissionItem) {
  return Boolean(item.questionItemId || item.questionItemPrompt || item.questionItemOrderIndex != null)
}

export function questionParts(active: AuditMainSubmissionItem | null, all: AuditMainSubmissionItem[]) {
  if (!active) return []
  if (!active.examQuestionId) return isQuestionPart(active) ? [active] : []
  return all.filter(item => item.examQuestionId === active.examQuestionId &&
    item.sectionId === active.sectionId && isQuestionPart(item))
}

export function appealQuestionParts(target: AuditMainSubmissionItem, all: AuditMainSubmissionItem[]) {
  return isQuestionPart(target) ? [target] : questionParts(target, all)
}
