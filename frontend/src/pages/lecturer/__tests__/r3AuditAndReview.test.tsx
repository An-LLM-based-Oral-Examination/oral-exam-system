import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { countPendingAuditTickets, reviewGroup } from '../auditStatus'
import { ReviewAnswer } from '../ReviewAnswer'
import { WordReadingReview } from '../WordReadingReview'
import { normalizeAuditEvidence } from '@/services/officialExam.service'
import type {
  AuditEvidenceItem,
  AuditMainSubmissionItem,
  PronunciationAssessmentEvidence,
} from '@/types/officialExam.types'

vi.mock('@/components/audio/WaveformPlayer', () => ({
  WaveformPlayer: (props: { submissionId: string }) => (
    <div data-testid={`waveform-${props.submissionId}`}>Waveform {props.submissionId}</div>
  ),
}))

describe('R3 Audit, Standalone Cloze Review & Follow-up CriterionDetails regressions', () => {
  it('auditStatus unlocks Hoàn tất hậu kiểm for auto-approved Cloze while keeping lecturer-saved pending-lock in attention', () => {
    const autoApprovedCloze: AuditEvidenceItem = {
      ticketId: 'ticket-auto-cloze',
      submissionId: 'sub-1',
      status: 'AI_GRADED',
      isLocked: false,
      isManuallyReviewed: false,
      auditedByName: null,
      overrideReason: null,
      aiScore: 10,
      finalScore: 10,
      confidenceScore: 0.95,
      isSuspicious: false,
      pronunciationAssessmentStatus: 'AVAILABLE',
      mainSubmissions: [
        {
          submissionId: 'sub-1',
          examQuestionId: 'q-1',
          archetypeCode: 'ORAL_CLOZE_READ_ALOUD',
          questionItemId: 'word-1',
          answerStatus: 'RECORDED',
          requiresPronunciationReview: false,
          pronunciationAssessmentStatus: 'AVAILABLE',
        },
      ],
    } as AuditEvidenceItem

    expect(reviewGroup(autoApprovedCloze, true, false)).toBe('ai-graded')
    expect(countPendingAuditTickets([autoApprovedCloze], null)).toBe(0)

    const lecturerSavedPendingLock: AuditEvidenceItem = {
      ...autoApprovedCloze,
      ticketId: 'ticket-manual-pending',
      auditedByName: 'Giảng viên',
      aiScore: 7,
      finalScore: 8,
    }
    expect(reviewGroup(lecturerSavedPendingLock, true, false)).toBe('attention')
    expect(countPendingAuditTickets([lecturerSavedPendingLock], null)).toBe(1)
  })

  it('ReviewAnswer renders WordReadingReview in standalone mode (embedded=false) and scales maxWordPoints on legacy passage Cloze', () => {
    const paFourWords: PronunciationAssessmentEvidence = {
      provider: 'AzureSpeech',
      assessmentMode: 'SCRIPTED',
      locale: 'en-US',
      accuracyScore: 82,
      fluencyScore: 85,
      prosodyScore: 80,
      completenessScore: 100,
      pronunciationScore: 84,
      speechRateWpm: 110,
      pauseCount: 0,
      mispronouncedWordCount: 0,
      omissionCount: 0,
      words: [
        { word: 'customs', accuracyScore: 85, offsetMs: 100, durationMs: 250, errorType: 'None' },
        { word: 'respect', accuracyScore: 80, offsetMs: 400, durationMs: 250, errorType: 'None' },
        { word: 'travel', accuracyScore: 90, offsetMs: 700, durationMs: 250, errorType: 'None' },
        { word: 'polite', accuracyScore: 75, offsetMs: 1000, durationMs: 250, errorType: 'None' },
      ],
      assessedAt: '2026-12-20T08:00:00Z',
    }

    const perWordSub = {
      submissionId: 'word-1',
      examQuestionId: 'q-cloze',
      questionItemId: 'item-1',
      questionItemPrompt: 'customs',
      archetypeCode: 'ORAL_CLOZE_READ_ALOUD',
      answerStatus: 'RECORDED',
      aiScore: 10,
      finalScore: 10,
      effectiveMaxPoints: 0.5,
      requiresPronunciationReview: false,
      audioR2Url: 'https://r2.example.test/word1.webm',
      transcriptWhisper: 'customs',
    } as AuditMainSubmissionItem

    render(
      <ReviewAnswer
        activeCandidate={{ ticketId: 't-standalone' } as AuditEvidenceItem}
        mainSubmissions={[perWordSub]}
        activeSub={perWordSub}
        activeMaxPoints={0.5}
        onPartChange={vi.fn()}
        onEditPart={vi.fn()}
        embedded={false}
        enableKeyboardShortcuts
      />,
    )

    expect(screen.getByRole('region', { name: 'Chấm từng từ' })).toBeInTheDocument()

    // Legacy single-audio passage Cloze (questionItemId === null, slot maxPoints = 2.0, 4 PA words -> maxWordPoints = 0.50)
    const legacyPassageSub = {
      submissionId: 'passage-sub-1',
      examQuestionId: 'q-legacy-cloze',
      questionItemId: null,
      questionTitle: 'Legacy Cloze Passage',
      questionContent: 'Read the passage.',
      archetypeCode: 'ORAL_CLOZE_READ_ALOUD',
      answerStatus: 'RECORDED',
      aiScore: 8,
      finalScore: null,
      maxPoints: 2.0,
      requiresPronunciationReview: false,
      audioR2Url: 'https://r2.example.test/passage.webm',
      transcriptWhisper: 'customs respect travel polite',
      pronunciationAssessmentStatus: 'AVAILABLE',
      pronunciationAssessment: paFourWords,
    } as AuditMainSubmissionItem

    render(
      <ReviewAnswer
        activeCandidate={{ ticketId: 't-legacy-passage' } as AuditEvidenceItem}
        mainSubmissions={[legacyPassageSub]}
        activeSub={legacyPassageSub}
        activeMaxPoints={2.0}
        onPartChange={vi.fn()}
        embedded
        enableKeyboardShortcuts
      />,
    )

    // 100% of 0.50đ = 0.50đ (never 2.00đ)
    expect(screen.getAllByText(/0\.50đ/i).length).toBeGreaterThan(0)
    expect(screen.queryByText(/2\.00đ/i)).not.toBeInTheDocument()
  })

  it('WordReadingReview surfaces specific missing-ending diagnostic reason (phoneme / transcript mismatch) and applies Cloze percent', async () => {
    const onQuickScore = vi.fn().mockResolvedValue(undefined)
    const word: AuditMainSubmissionItem = {
      submissionId: 'w-missing-ending',
      examQuestionId: 'q-1',
      questionItemId: 'item-1',
      questionItemPrompt: 'customs',
      archetypeCode: 'ORAL_CLOZE_READ_ALOUD',
      answerStatus: 'RECORDED',
      requiresPronunciationReview: true,
      effectiveMaxPoints: 0.5,
      clozeMissingEndingScorePercent: 25,
      transcriptWhisper: 'custom',
      audioR2Url: 'https://r2.example.test/customs.webm',
      pronunciationAssessmentStatus: 'AVAILABLE',
      pronunciationAssessment: {
        provider: 'AzureSpeech',
        assessmentMode: 'SCRIPTED',
        locale: 'en-US',
        accuracyScore: 60,
        fluencyScore: 80,
        prosodyScore: 75,
        completenessScore: 100,
        pronunciationScore: 70,
        speechRateWpm: 105,
        pauseCount: 0,
        mispronouncedWordCount: 1,
        omissionCount: 0,
        words: [
          {
            word: 'customs',
            accuracyScore: 58,
            offsetMs: 500,
            durationMs: 300,
            errorType: 'Mispronunciation',
            suspectedMissingEnding: true,
            phonemeIssues: [{ phoneme: 'z', accuracyScore: 28 }],
          },
        ],
        assessedAt: '2026-12-20T08:00:00Z',
      },
    } as AuditMainSubmissionItem

    render(
      <WordReadingReview
        candidate={{ ticketId: 't-word', studentCode: 'SE180001', seatNumber: 1 } as AuditEvidenceItem}
        words={[word]}
        selected={word}
        onSelect={vi.fn()}
        onEdit={vi.fn()}
        onQuickScore={onQuickScore}
        enableKeyboardShortcuts
      />,
    )

    fireEvent.click(screen.getByRole('button', { name: /^25% \(0\.13đ\)$/i }))
    expect(screen.getByText(/âm vị yếu \/z\/ \(28\/100\)/i)).toBeInTheDocument()
    expect(screen.getByText(/áp dụng mức 25%/i)).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: /Lưu nhanh/i }))
    await waitFor(() => {
      expect(onQuickScore).toHaveBeenCalledWith(
        'w-missing-ending',
        2.5,
        expect.stringContaining('/z/ (28/100)'),
      )
    })
  })

  it('officialExam.service.normalizeAuditEvidence preserves followUpItems[].criterionDetails with bandDescriptors', () => {
    const normalized = normalizeAuditEvidence({
      ticketId: 'ticket-fu-1',
      studentId: 'stu-1',
      studentCode: 'SE180001',
      fullName: 'Nguyễn Văn A',
      seatNumber: 1,
      status: 'AI_GRADED',
      isLocked: false,
      followUpItems: [
        {
          submissionId: 'fu-sub-1',
          examQuestionId: 'q-1',
          followUpIndex: 1,
          followUpPrompt: 'Give a concrete example.',
          aiScore: 7.5,
          finalScore: 7.5,
          criterionDetails: [
            {
              criterionId: 'crit-1',
              criterionName: 'Accuracy',
              maxScore: 5,
              aiScore: 4,
              auditedScore: null,
              comment: 'Good grammatical control.',
              bandDescriptors: [{ band: '8', descriptor: 'Consistently accurate.' }],
            },
          ],
        },
      ],
    })

    expect(normalized.followUpItems).toHaveLength(1)
    expect(normalized.followUpItems?.[0].criterionDetails).toHaveLength(1)
    expect(normalized.followUpItems?.[0].criterionDetails?.[0]).toMatchObject({
      criterionId: 'crit-1',
      criterionName: 'Accuracy',
      maxScore: 5,
      aiScore: 4,
      bandDescriptors: [{ band: '8', descriptor: 'Consistently accurate.' }],
    })
  })
})
