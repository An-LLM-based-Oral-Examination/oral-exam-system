import { describe, expect, it } from 'vitest'
import type { AuditEvidenceItem } from '@/types/officialExam.types'
import { countPendingAuditTickets, isReviewedCandidate, reviewGroup } from '../auditStatus'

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

  it('keeps the ticket open until all word recordings are reviewed', () => {
    const ticket = {
      ...paper, isManuallyReviewed: true, confidenceScore: 1,
      mainSubmissions: [
        { submissionId: 'word-a', requiresPronunciationReview: false },
        { submissionId: 'word-b', requiresPronunciationReview: true },
      ],
    } as AuditEvidenceItem
    expect(reviewGroup(ticket, true, false)).toBe('attention')
    ticket.mainSubmissions![1].requiresPronunciationReview = false
    expect(reviewGroup(ticket, true, false)).toBe('reviewed')
  })

  it('keeps the last saved word visible until the lecturer locks the ticket', () => {
    const saved = { ...paper, status: 'AI_GRADED', confidenceScore: 0.92, mainSubmissions: [
      { archetypeCode: 'ORAL_CLOZE_READ_ALOUD', questionItemId: 'word', answerStatus: 'RECORDED', requiresPronunciationReview: false },
    ] } as AuditEvidenceItem
    expect(reviewGroup(saved, true, false)).toBe('attention')
    expect(reviewGroup({ ...saved, isLocked: true, isManuallyReviewed: true }, true, false)).toBe('reviewed')
  })

  it('moves the paper to reviewed after individual confirmation', () => {
    expect(reviewGroup({ ...paper, isLocked: true, isManuallyReviewed: true }, true, false)).toBe('reviewed')
  })

  describe('confirmation saved without locking the ticket (KT-14)', () => {
    const confirmed = {
      ...paper, overrideReason: '[CONFIRMED] Giám khảo đã kiểm tra và xác nhận kết quả hậu kiểm bài thi.',
    } as AuditEvidenceItem

    it('counts it as reviewed and stops blocking the shift', () => {
      expect(countPendingAuditTickets([{ ...paper, status: 'AI_GRADED' }], null)).toBe(1)
      expect(reviewGroup(confirmed, true, false)).toBe('reviewed')
      expect(countPendingAuditTickets([confirmed], null)).toBe(0)
    })

    it('stays reviewed after the whole shift is locked', () => {
      expect(reviewGroup({ ...confirmed, status: 'LOCKED', isLocked: true }, true, false)).toBe('reviewed')
    })

    it('needs another confirmation after the score is edited again', () => {
      const edited = { ...confirmed, overrideReason: 'Bổ sung ý còn thiếu ở câu 2' }
      expect(isReviewedCandidate(edited)).toBe(false)
      expect(reviewGroup(edited, true, false)).toBe('attention')
    })

    it('does not count unfinished papers or unreviewed words', () => {
      expect(isReviewedCandidate({ ...confirmed, status: 'AI_GRADED' })).toBe(false)
      expect(isReviewedCandidate({ ...confirmed, status: 'LOCKED' })).toBe(false)
      const words = [{ submissionId: 'word', requiresPronunciationReview: true }]
      expect(reviewGroup({ ...confirmed, mainSubmissions: words } as AuditEvidenceItem, true, false)).toBe('attention')
    })
  })
})
