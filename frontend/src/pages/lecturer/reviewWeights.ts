import type { AuditEvidenceItem, AuditMainSubmissionItem } from '@/types/officialExam.types'

// A saved correction belongs to one answer, even while the ticket awaits confirmation.
export function answerScore(answer: AuditMainSubmissionItem | AuditEvidenceItem, maximum: number | null, confirmed = false) {
  const { finalScore, aiScore, weightedFinalScore, weightedAiScore } = answer
  const adjusted = (finalScore != null && finalScore !== aiScore) ||
    (weightedFinalScore != null && weightedFinalScore !== weightedAiScore)
  const final = adjusted || (confirmed && (weightedFinalScore ?? finalScore) != null)
  const weighted = final ? weightedFinalScore : weightedAiScore
  const raw = final ? finalScore : aiScore
  const status = 'answerStatus' in answer ? answer.answerStatus : null
  const unanswered = status === 'MISSING' || status === 'UNRECORDED' ||
    ('hasNoAnswers' in answer && answer.hasNoAnswers)
  if (unanswered && (weighted ?? raw) == null) {
    return { points: 0, maximum, final: false, label: 'Điểm' }
  }
  const points = weighted ?? (raw == null || maximum == null ? null : raw * maximum / 10)
  return { points, maximum, final, label: final && !confirmed ? 'Đã chỉnh' : undefined }
}

// A reload can replace a missing tab's local key with a real submission ID.
export function findReviewSubmission(items: AuditMainSubmissionItem[], id: string) {
  return items.find(item => item.submissionId === id ||
    (id.startsWith('missing:') && id === `missing:${item.examQuestionId}:${item.questionItemId ?? ''}`))
}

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
