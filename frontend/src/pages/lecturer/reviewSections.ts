import { answerScore } from './reviewWeights'
import { formatSectionHeading } from '@/lib/formatSectionHeading'
import type { AuditMainSubmissionItem } from '@/types/officialExam.types'

export const CONFIDENCE_THRESHOLD = 0.7

export function submissionNeedsAttention(sub: AuditMainSubmissionItem) {
  return sub.isSuspicious || (sub.confidenceScore != null && sub.confidenceScore < CONFIDENCE_THRESHOLD)
}

function sectionKey(sub: AuditMainSubmissionItem) {
  return sub.sectionId || (sub.sectionOrderIndex != null ? 'section-' + sub.sectionOrderIndex : sub.sectionTitle?.trim() || 'unknown')
}

export function reviewSections(items: AuditMainSubmissionItem[], targetId?: string | null) {
  const groups = new Map<string, AuditMainSubmissionItem[]>()
  for (const item of items) {
    const key = sectionKey(item)
    const group = groups.get(key)
    if (group) group.push(item)
    else groups.set(key, [item])
  }
  return Array.from(groups, ([value, questions]) => ({ value, questions }))
    .sort((a, b) => (a.questions[0].sectionOrderIndex ?? Infinity) - (b.questions[0].sectionOrderIndex ?? Infinity))
    .map(({ value, questions }, index) => {
      const first = questions[0]
      const label = formatSectionHeading(first.sectionOrderIndex || index + 1, first.sectionTitle)
      const target = questions.find(q => q.submissionId === targetId)
      const flagged = questions.filter(submissionNeedsAttention)
      let earned = 0
      let maximum = 0
      let graded = true
      for (const q of questions) {
        const max = q.effectiveMaxPoints ?? q.maxPoints
        const { points: score } = answerScore(q, max, true)
        if (max == null || score == null) graded = false
        maximum += max ?? 0
        earned += score ?? 0
      }
      const scoreLabel = graded ? earned.toFixed(2) + ' / ' + maximum.toFixed(2) + ' đ' : 'Chưa đủ điểm'
      const description = [scoreLabel, target && 'Có câu phúc khảo']
        .filter(Boolean).join(' · ')
      return { value, label, questions, scoreLabel, description, preferred: target ?? questions.find(q => q.requiresPronunciationReview) ?? flagged[0] ?? first }
    })
}
