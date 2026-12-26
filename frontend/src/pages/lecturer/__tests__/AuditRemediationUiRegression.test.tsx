import { describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { isEnglishCourseCode } from '@/lib/mf04V4Archetypes'
import { hasCandidateSubmissions, isRealMainSubmission } from '@/pages/lecturer/auditStatus'
import { WordReadingReview } from '@/pages/lecturer/WordReadingReview'
import type { AuditEvidenceItem, AuditMainSubmissionItem } from '@/types/officialExam.types'

vi.mock('@/components/audio/WaveformPlayer', () => ({
  WaveformPlayer: () => <div data-testid="waveform-stub" />,
}))

vi.mock('@/components/audio/PronunciationAssessmentPanel', () => ({
  PronunciationAssessmentPanel: () => <div data-testid="pa-panel-stub" />,
}))

describe('Audit Remediation UI Regression Tests', () => {
  it('recognizes ENT, PEN, ENG course codes and academicProgramCode for English courses', () => {
    expect(isEnglishCourseCode('ENT104')).toBe(true)
    expect(isEnglishCourseCode('PEN401')).toBe(true)
    expect(isEnglishCourseCode('ENG101')).toBe(true)
    expect(isEnglishCourseCode('SPEAK01', 'ENT')).toBe(true)
    expect(isEnglishCourseCode('SWD392', 'SE')).toBe(false)
  })

  it('ignores synthetic MISSING rows in hasCandidateSubmissions and isRealMainSubmission', () => {
    const missingRow = {
      submissionId: 'missing:q1',
      answerStatus: 'MISSING',
    } as AuditMainSubmissionItem
    const recordedRow = {
      submissionId: 'sub-1',
      answerStatus: 'RECORDED',
    } as AuditMainSubmissionItem

    expect(isRealMainSubmission(missingRow)).toBe(false)
    expect(isRealMainSubmission(recordedRow)).toBe(true)
    expect(
      hasCandidateSubmissions({
        submissionId: null,
        mainSubmissions: [missingRow],
      }),
    ).toBe(false)
    expect(
      hasCandidateSubmissions({
        submissionId: null,
        mainSubmissions: [missingRow, recordedRow],
      }),
    ).toBe(true)
  })

  it('resets quick score to 0 when switching from 100% to a negative pronunciation reason chip', async () => {
    const user = userEvent.setup()
    const onQuickScore = vi.fn()
    const word = {
      submissionId: 'sub-word-1',
      examQuestionId: 'q-1',
      questionItemId: 'item-1',
      questionItemPrompt: 'customs',
      questionItemWeight: 1,
      slotMaxPoints: 1,
      answerStatus: 'RECORDED',
      transcriptWhisper: 'customs',
      aiScore: null,
      finalScore: null,
      requiresPronunciationReview: true,
      audioR2Url: 'https://r2.local/word1.webm',
      audioHashSha256: null,
      isSuspicious: false,
      suspiciousReason: null,
    } as unknown as AuditMainSubmissionItem

    const candidate = {
      ticketId: 'ticket-1',
      studentCode: 'SE180001',
      seatNumber: 1,
    } as AuditEvidenceItem

    render(
      <WordReadingReview
        candidate={candidate}
        words={[word]}
        selected={word}
        onSelect={vi.fn()}
        onEdit={vi.fn()}
        onQuickScore={onQuickScore}
        enableKeyboardShortcuts={false}
      />,
    )

    await user.click(screen.getByRole('button', { name: /100%/ }))
    await user.click(screen.getByRole('button', { name: 'Không ghi nhận giọng nói' }))
    await user.click(screen.getByRole('button', { name: 'Lưu nhanh' }))

    expect(onQuickScore).toHaveBeenCalledWith('sub-word-1', 0, 'Không ghi nhận giọng nói')
  })
})
