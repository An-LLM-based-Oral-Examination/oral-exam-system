import { describe, expect, it, vi } from 'vitest'
import type { AuditEvidenceItem, ExamShift } from '@/types/officialExam.types'
import {
  SUBMISSION_GRACE_PERIOD_MS,
  countPendingAuditTickets,
  isZeroSubmissionKioskAutoLocked,
  reviewGroup,
} from './auditStatus'

function makeShift(overrides: Partial<ExamShift> = {}): ExamShift {
  return {
    id: 'shift-1',
    sessionId: 'session-1',
    shiftName: 'Ca 1',
    roomLab: 'Lab 301',
    startTime: '2026-12-20T08:00:00Z',
    endTime: '2026-12-20T09:00:00Z',
    status: 'in_progress',
    isGradesPublished: false,
    ...overrides,
  } as ExamShift
}

function makeCandidate(overrides: Partial<AuditEvidenceItem> = {}): AuditEvidenceItem {
  return {
    ticketId: 'ticket-1',
    submissionId: null,
    studentCode: 'SE180001',
    fullName: 'Nguyễn Văn A',
    seatNumber: 1,
    status: 'LOCKED',
    isLocked: false,
    overrideReason: null,
    audioR2Url: null,
    mainSubmissions: [],
    hasNoAnswers: false,
    isSuspicious: false,
    confidenceScore: null,
    aiScore: null,
    finalScore: null,
    isManuallyReviewed: false,
    ...overrides,
  } as unknown as AuditEvidenceItem
}

describe('auditStatus R1 #9 (0-submission Kiosk LOCKED)', () => {
  it('detects 0-submission Kiosk LOCKED tickets and excludes submissions/audio/suspended/locked', () => {
    expect(isZeroSubmissionKioskAutoLocked(makeCandidate())).toBe(true)
    expect(isZeroSubmissionKioskAutoLocked(makeCandidate({ submissionId: 'sub-1' }))).toBe(false)
    expect(
      isZeroSubmissionKioskAutoLocked(
        makeCandidate({ mainSubmissions: [{ submissionId: 'sub-1' }] as AuditEvidenceItem['mainSubmissions'] }),
      ),
    ).toBe(false)
    expect(isZeroSubmissionKioskAutoLocked(makeCandidate({ audioR2Url: 'official-exams/master.webm' }))).toBe(false)
    expect(isZeroSubmissionKioskAutoLocked(makeCandidate({ overrideReason: '[SUSPENDED] Vi phạm' }))).toBe(false)
    expect(isZeroSubmissionKioskAutoLocked(makeCandidate({ isLocked: true }))).toBe(false)
  })

  it('classifies 0-submission Kiosk LOCKED under attention instead of returning null', () => {
    const zeroKioskLocked = makeCandidate()
    expect(reviewGroup(zeroKioskLocked, false, false)).toBe('attention')
    expect(reviewGroup(zeroKioskLocked, true, false)).toBe('attention')
  })

  it('excludes 0-submission Kiosk LOCKED from pending audit blocker only after shift ends, while keeping submissions-present Kiosk LOCKED blocked', () => {
    vi.useFakeTimers()
    try {
      const endMs = Date.parse('2026-12-20T09:00:00Z')
      const zeroTicket = makeCandidate({ ticketId: 'ticket-zero' })
      const withSubTicket = makeCandidate({
        ticketId: 'ticket-sub',
        submissionId: 'sub-1',
        mainSubmissions: [
          {
            submissionId: 'sub-1',
            examQuestionId: 'q-1',
            orderIndex: 1,
            aiScore: 7,
            finalScore: 7,
            confidenceScore: 0.9,
            isSuspicious: false,
          },
        ] as AuditEvidenceItem['mainSubmissions'],
      })

      vi.setSystemTime(endMs - 60_000)
      expect(countPendingAuditTickets([zeroTicket], makeShift())).toBe(1)

      vi.setSystemTime(endMs + SUBMISSION_GRACE_PERIOD_MS)
      expect(countPendingAuditTickets([zeroTicket], makeShift())).toBe(0)
      expect(countPendingAuditTickets([zeroTicket, withSubTicket], makeShift())).toBe(1)
    } finally {
      vi.useRealTimers()
    }
  })
})
