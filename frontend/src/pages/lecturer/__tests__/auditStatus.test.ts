import { describe, expect, it } from 'vitest'
import type { AuditEvidenceItem } from '@/types/officialExam.types'
import { reviewGroup } from '../auditStatus'

describe('reviewGroup', () => {
  const paper = {
    ticketId: 'ticket', submissionId: 'submission', status: 'AUDITED',
    isLocked: false, isManuallyReviewed: false, auditedByName: 'Giảng viên',
    aiScore: 7, finalScore: 8, confidenceScore: 0.6, isSuspicious: false,
  } as AuditEvidenceItem

  it('keeps blank submitted tickets visible and separates them from absences', () => {
    const blank = { ...paper, submissionId: null, hasNoAnswers: true, confidenceScore: null, aiScore: 0, finalScore: 0 }
    expect(reviewGroup(blank, true, false)).toBe('ai-graded')
    expect(reviewGroup({ ...blank, overrideReason: '[ABSENT] Vắng thi' }, true, false)).toBeNull()
  })

  it('keeps a saved score adjustment in the pending review group', () => {
    expect(reviewGroup(paper, true, false)).toBe('attention')
  })

  it('moves the paper to reviewed after individual confirmation', () => {
    expect(reviewGroup({ ...paper, isLocked: true, isManuallyReviewed: true }, true, false)).toBe('reviewed')
  })
})
