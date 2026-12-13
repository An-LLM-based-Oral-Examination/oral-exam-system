import type { AuditMainSubmissionItem } from '@/types/officialExam.types'

// Older APIs put raw scores in the weighted fields when a paper lacks slots.
export function reviewWeights(items: AuditMainSubmissionItem[]) {
  if (items.every(item => (item.effectiveMaxPoints ?? item.maxPoints ?? 0) > 0)) return [...items]

  const key = (item: AuditMainSubmissionItem) => item.examQuestionId || String(item.orderIndex)
  const weight = ({ questionItemWeight: w }: AuditMainSubmissionItem) => w && w > 0 ? w : 1
  const totals = new Map<string, number>()
  for (const item of items) {
    totals.set(key(item), (totals.get(key(item)) ?? 0) + weight(item))
  }
  const maxPoints = 10 / totals.size
  return items.map(item => {
    const effectiveMaxPoints = maxPoints * weight(item) / totals.get(key(item))!
    const convert = (raw: number | null) => raw == null ? null : Math.round(raw * effectiveMaxPoints * 10) / 100
    return {
      ...item, maxPoints, effectiveMaxPoints,
      weightedAiScore: convert(item.aiScore),
      weightedFinalScore: convert(item.finalScore),
    }
  })
}
