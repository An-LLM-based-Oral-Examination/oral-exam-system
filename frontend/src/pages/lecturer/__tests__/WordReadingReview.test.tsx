import { fireEvent, render, screen, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type {
  AuditEvidenceItem,
  AuditMainSubmissionItem,
  PronunciationAssessmentEvidence,
} from '@/types/officialExam.types'
import { ReviewAnswer } from '../ReviewAnswer'

const waveformSpy = vi.fn()

vi.mock('@/components/audio/WaveformPlayer', () => ({
  WaveformPlayer: (props: { submissionId: string; seekRequest?: { timeSec: number } | null }) => {
    waveformSpy(props)
    return (
      <div data-testid={`waveform-${props.submissionId}`}>
        Audio {props.submissionId}
        {props.seekRequest ? ` @${props.seekRequest.timeSec.toFixed(1)}s` : ''}
      </div>
    )
  },
}))

const SAMPLE_PA: PronunciationAssessmentEvidence = {
  provider: 'AzureSpeech',
  assessmentMode: 'SCRIPTED',
  locale: 'en-US',
  accuracyScore: 68,
  fluencyScore: 82,
  prosodyScore: 76,
  completenessScore: 100,
  pronunciationScore: 74.5,
  speechRateWpm: 112,
  pauseCount: 0,
  mispronouncedWordCount: 1,
  omissionCount: 0,
  words: [
    {
      word: 'customs',
      accuracyScore: 64,
      offsetMs: 1200,
      durationMs: 450,
      errorType: 'None',
      suspectedMissingEnding: true,
      phonemeIssues: [{ phoneme: 'z', accuracyScore: 28 }],
    },
  ],
  assessedAt: '2026-12-19T08:00:00Z',
}

describe('Word reading review', () => {
  it('shows each target once, keeps provisional scores distinct and skips blank evidence', () => {
    const words = ['customs', 'respect', 'dentist'].map((word, index) => ({
      submissionId: word, examQuestionId: 'q', questionItemId: word, questionItemPrompt: word,
      questionContent: 'Old cloze passage', archetypeCode: 'ORAL_CLOZE_READ_ALOUD',
      aiScore: 10, finalScore: 10, effectiveMaxPoints: 0.5, confidenceScore: 0.92,
      requiresPronunciationReview: index === 0, answerStatus: index === 2 ? 'UNRECORDED' : 'RECORDED',
      cotTrace: 'Old generated comment',
    })) as AuditMainSubmissionItem[]
    const edit = vi.fn()
    const select = vi.fn()
    render(<ReviewAnswer activeCandidate={{ ticketId: 'test' } as AuditEvidenceItem}
      mainSubmissions={words} activeSub={words[0]} activeMaxPoints={0.5}
      onPartChange={select} onEditPart={edit} embedded enableKeyboardShortcuts />)
    expect(screen.getByText('Audio customs')).toBeInTheDocument()
    expect(screen.getByText('Bỏ trống')).toBeInTheDocument()
    expect(screen.queryByText(/Old cloze|Old generated|92%|Cần duyệt/)).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /điểm dentist/ })).not.toBeInTheDocument()
    fireEvent.click(screen.getByText('respect'))
    expect(select).toHaveBeenCalledWith('respect')
    fireEvent.click(screen.getByRole('button', { name: 'Chấm điểm customs' }))
    expect(edit).toHaveBeenCalledWith('customs')
    expect(screen.getByRole('button', { name: 'Sửa điểm respect' })).toBeInTheDocument()
  })

  it('renders PronunciationAssessmentCard with waveform seek, missing ending warning, and original question image', () => {
    const word: AuditMainSubmissionItem = {
      submissionId: 'w-customs',
      examQuestionId: 'q1',
      questionItemId: 'item-1',
      questionItemPrompt: 'customs',
      questionContent: 'Read each word aloud.',
      questionImageUrl: 'https://cdn.example.test/word-card.png',
      questionImageDescription: 'Minh họa từ',
      archetypeCode: 'ORAL_CLOZE_READ_ALOUD',
      audioR2Url: 'https://r2.example.test/customs.webm',
      transcriptWhisper: 'custom',
      aiScore: 10,
      finalScore: null,
      effectiveMaxPoints: 0.5,
      requiresPronunciationReview: true,
      answerStatus: 'RECORDED',
      pronunciationAssessmentStatus: 'AVAILABLE',
      pronunciationAssessment: SAMPLE_PA,
      isSuspicious: true,
      suspiciousReason: 'Nghi thiếu âm cuối -s',
    } as AuditMainSubmissionItem

    render(
      <ReviewAnswer
        activeCandidate={{ ticketId: 't-1', studentCode: 'SE180001', seatNumber: 1 } as AuditEvidenceItem}
        mainSubmissions={[word]}
        activeSub={word}
        activeMaxPoints={0.5}
        onPartChange={vi.fn()}
        onEditPart={vi.fn()}
        embedded
        enableKeyboardShortcuts
      />,
    )

    expect(screen.getByRole('button', { name: /Xem ảnh/i })).toBeInTheDocument()
    expect(screen.getByText(/Phân tích phát âm \(Azure Speech\)/i)).toBeInTheDocument()
    expect(screen.getByText(/Cảnh báo nghi thiếu âm cuối -s\/-es\/-ed/i)).toBeInTheDocument()
    expect(screen.getByText('Nghi thiếu âm cuối -s')).toBeInTheDocument()

    const paSection = screen.getByRole('region', { name: /Phân tích phát âm/i })
    expect(within(paSection).getByText(/Độ chính xác \(Accuracy\)/i)).toBeInTheDocument()
    expect(within(paSection).queryByText(/Độ trôi chảy \(Fluency\)/i)).not.toBeInTheDocument()
    expect(within(paSection).queryByText(/WPM/i)).not.toBeInTheDocument()
    expect(within(paSection).queryByText(/khoảng lặng/i)).not.toBeInTheDocument()

    const wordChipBtn = within(paSection).getByRole('button', { name: /customs/i })
    fireEvent.click(wordChipBtn)
    expect(screen.getByTestId('waveform-w-customs')).toHaveTextContent('@1.2s')
  })

  it.each([
    ['PENDING', /Azure đang chấm phát âm/i],
    ['NO_SPEECH', /Không nhận được giọng nói/i],
    ['SERVICE_ERROR', /Chưa có kết quả chấm phát âm/i],
  ] as const)(
    'displays distinct notice for pronunciationAssessmentStatus=%s and keeps audio + manual grading available',
    (status, expectedText) => {
      const edit = vi.fn()
      const word = {
        submissionId: `w-${status}`,
        examQuestionId: 'q1',
        questionItemId: `item-${status}`,
        questionItemPrompt: 'respect',
        archetypeCode: 'ORAL_CLOZE_READ_ALOUD',
        audioR2Url: 'https://r2.example.test/respect.webm',
        transcriptWhisper: status === 'NO_SPEECH' ? '' : 'respect',
        aiScore: status === 'SERVICE_ERROR' ? null : 10,
        finalScore: null,
        effectiveMaxPoints: 0.5,
        requiresPronunciationReview: true,
        answerStatus: 'RECORDED',
        pronunciationAssessmentStatus: status,
        pronunciationAssessment: null,
      } as AuditMainSubmissionItem

      render(
        <ReviewAnswer
          activeCandidate={{ ticketId: 't-status' } as AuditEvidenceItem}
          mainSubmissions={[word]}
          activeSub={word}
          activeMaxPoints={0.5}
          onPartChange={vi.fn()}
          onEditPart={edit}
          embedded
          enableKeyboardShortcuts
        />,
      )

      expect(screen.getByText(expectedText)).toBeInTheDocument()
      expect(screen.getByText(`Audio w-${status}`)).toBeInTheDocument()
      const gradeBtn = screen.getByRole('button', { name: 'Chấm điểm respect' })
      expect(gradeBtn).toBeEnabled()
      fireEvent.click(gradeBtn)
      expect(edit).toHaveBeenCalledWith(`w-${status}`)
    },
  )

  it('blocks grading button while answerStatus is PROCESSING', () => {
    const word = {
      submissionId: 'w-proc',
      examQuestionId: 'q1',
      questionItemId: 'item-proc',
      questionItemPrompt: 'customs',
      archetypeCode: 'ORAL_CLOZE_READ_ALOUD',
      audioR2Url: 'https://r2.example.test/customs.webm',
      transcriptWhisper: null,
      aiScore: null,
      finalScore: null,
      effectiveMaxPoints: 0.5,
      requiresPronunciationReview: true,
      answerStatus: 'PROCESSING',
      pronunciationAssessmentStatus: 'PENDING',
      pronunciationAssessment: null,
    } as AuditMainSubmissionItem

    render(
      <ReviewAnswer
        activeCandidate={{ ticketId: 't-proc' } as AuditEvidenceItem}
        mainSubmissions={[word]}
        activeSub={word}
        activeMaxPoints={0.5}
        onPartChange={vi.fn()}
        onEditPart={vi.fn()}
        embedded
        enableKeyboardShortcuts
      />,
    )

    expect(screen.getByText(/AI đang xử lý bản ghi/i)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Chấm điểm customs/i })).not.toBeInTheDocument()
  })

  it('hides NOT_ENABLED pronunciation banner in WordReadingReview while keeping audio and manual grading available', () => {
    const edit = vi.fn()
    const word = {
      submissionId: 'w-not-enabled',
      examQuestionId: 'q1',
      questionItemId: 'item-ne',
      questionItemPrompt: 'respect',
      archetypeCode: 'ORAL_CLOZE_READ_ALOUD',
      audioR2Url: 'https://r2.example.test/respect.webm',
      transcriptWhisper: 'respect',
      aiScore: 10,
      finalScore: null,
      effectiveMaxPoints: 0.5,
      requiresPronunciationReview: true,
      answerStatus: 'RECORDED',
      pronunciationAssessmentStatus: 'NOT_ENABLED',
      pronunciationAssessment: null,
    } as AuditMainSubmissionItem

    render(
      <ReviewAnswer
        activeCandidate={{ ticketId: 't-ne' } as AuditEvidenceItem}
        mainSubmissions={[word]}
        activeSub={word}
        activeMaxPoints={0.5}
        onPartChange={vi.fn()}
        onEditPart={edit}
        embedded
        enableKeyboardShortcuts
      />,
    )

    expect(screen.queryByText(/Chưa bật chấm phát âm tự động/i)).not.toBeInTheDocument()
    expect(screen.getByText('Audio w-not-enabled')).toBeInTheDocument()
    const gradeBtn = screen.getByRole('button', { name: 'Chấm điểm respect' })
    expect(gradeBtn).toBeEnabled()
    fireEvent.click(gradeBtn)
    expect(edit).toHaveBeenCalledWith('w-not-enabled')
  })

  it('hides Chỉnh điểm button in ReviewAnswer when answerStatus is UNRECORDED or PROCESSING', () => {
    const processingSub = {
      submissionId: 'sub-proc-1',
      examQuestionId: 'q-std-1',
      orderIndex: 1,
      questionTitle: 'Câu hỏi chuẩn',
      questionContent: 'Giải thích Clean Architecture',
      archetypeCode: 'ORAL_STANDARD',
      answerStatus: 'PROCESSING',
      audioR2Url: 'https://r2.example.test/std.webm',
      transcriptWhisper: null,
      aiScore: null,
      finalScore: null,
      maxPoints: 5,
    } as AuditMainSubmissionItem

    const { rerender } = render(
      <ReviewAnswer
        activeCandidate={{ ticketId: 't-std', studentCode: 'SE180001', seatNumber: 1 } as AuditEvidenceItem}
        mainSubmissions={[processingSub]}
        activeSub={processingSub}
        activeMaxPoints={5}
        onPartChange={vi.fn()}
        onEditPart={vi.fn()}
        embedded
        enableKeyboardShortcuts
      />,
    )

    expect(screen.queryByRole('button', { name: /Chỉnh điểm/i })).not.toBeInTheDocument()

    const unrecordedSub = {
      ...processingSub,
      submissionId: 'sub-unrec-1',
      answerStatus: 'UNRECORDED',
      audioR2Url: 'https://r2.example.test/placeholder.webm',
    } as AuditMainSubmissionItem

    rerender(
      <ReviewAnswer
        activeCandidate={{ ticketId: 't-std', studentCode: 'SE180001', seatNumber: 1 } as AuditEvidenceItem}
        mainSubmissions={[unrecordedSub]}
        activeSub={unrecordedSub}
        activeMaxPoints={5}
        onPartChange={vi.fn()}
        onEditPart={vi.fn()}
        embedded
        enableKeyboardShortcuts
      />,
    )

    expect(screen.queryByRole('button', { name: /Chỉnh điểm/i })).not.toBeInTheDocument()
  })
})
