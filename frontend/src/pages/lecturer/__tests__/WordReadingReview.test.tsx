import { fireEvent, render, screen, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type {
  AuditEvidenceItem,
  AuditMainSubmissionItem,
  PronunciationAssessmentEvidence,
} from '@/types/officialExam.types'
import { ReviewAnswer, ReviewTabs } from '../ReviewAnswer'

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
  it('uses the lowest recorded confidence for the question, independent of the selected word', () => {
    const words = [0.92, 0.62, 0.2].map((confidenceScore, i) => ({
      submissionId: String(i), examQuestionId: 'q', orderIndex: 1, confidenceScore,
      archetypeCode: 'ORAL_CLOZE_READ_ALOUD', answerStatus: i === 2 ? 'UNRECORDED' : 'RECORDED',
    })) as AuditMainSubmissionItem[]
    render(<ReviewTabs mainSubmissions={words} activeSub={words[0]} onChange={vi.fn()} />)
    expect(screen.getByRole('tab', { name: /Câu 1.*62%/ })).toBeVisible()
  })

  it('shows the original group beside the single appealed prompt', () => {
    const item = {
      submissionId: 'second', examQuestionId: 'q', questionItemId: 'i2', questionItemOrderIndex: 2,
      questionItemPrompt: 'Which platform?', confidenceScore: 0.92, answerStatus: 'RECORDED',
      reviewConfigJson: JSON.stringify({ presentation: { groups: [
        { label: 'Reading', count: 1 }, { label: 'Listening', count: 1 },
      ] } }),
    } as AuditMainSubmissionItem
    render(<ReviewAnswer activeCandidate={{ ticketId: 'test' } as AuditEvidenceItem}
      mainSubmissions={[item]} activeSub={item} activeMaxPoints={1} targetId="second"
      onPartChange={vi.fn()} embedded enableKeyboardShortcuts />)
    expect(screen.getByText('Which platform?')).toHaveTextContent('Listening')
    expect(screen.getAllByText(/Listening/)).toHaveLength(1)
  })

  it('limits a cloze appeal to the requested word without renumbering or rescaling it', () => {
    const words = ['one', 'two'].map((id, index) => ({
      submissionId: id, examQuestionId: 'q', questionItemId: id, questionItemPrompt: id,
      questionItemOrderIndex: index + 1, questionItemWeight: 1, maxPoints: 2,
      questionContent: 'Count [1:o__] and [2:t__].', archetypeCode: 'ORAL_CLOZE_READ_ALOUD',
      aiScore: 10, finalScore: 10, answerStatus: 'RECORDED',
    })) as AuditMainSubmissionItem[]
    render(<ReviewAnswer activeCandidate={{ ticketId: 'test' } as AuditEvidenceItem}
      mainSubmissions={words} activeSub={words[1]} activeMaxPoints={1} targetId="two"
      onPartChange={vi.fn()} embedded enableKeyboardShortcuts />)
    expect(screen.getByText('(2) t__')).toBeVisible()
    expect(screen.getByText('Audio two')).toBeVisible()
    expect(screen.queryByText('one')).not.toBeInTheDocument()
    expect(screen.getByText('1.00 / 1.00')).toBeVisible()
  })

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
    expect(screen.getByText('Bỏ trống')).toBeVisible()
    expect(screen.getAllByText('92%')).toHaveLength(2)
    expect(screen.getByText('1 từ cần kiểm tra')).toBeVisible()
    expect(screen.queryByText(/Old cloze|Old generated|Cần duyệt/)).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /điểm dentist/ })).not.toBeInTheDocument()
    fireEvent.click(screen.getByText('respect'))
    expect(select).toHaveBeenCalledWith('respect')
    expect(screen.getAllByText('Đã chấm')).toHaveLength(2)
    fireEvent.click(screen.getByRole('button', { name: 'Sửa điểm customs' }))
    expect(edit).toHaveBeenCalledWith('customs')
    expect(screen.getByRole('button', { name: 'Sửa điểm respect' })).toBeVisible()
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
    expect(screen.getByText(/Phân tích phát âm/i)).toBeInTheDocument()
    expect(screen.getByText(/Có thể thiếu âm cuối/i)).toBeInTheDocument()
    expect(screen.getByText('Nghi thiếu âm cuối -s')).toBeInTheDocument()

    const paSection = screen.getByRole('region', { name: /Phân tích phát âm/i })
    expect(within(paSection).getByText(/Độ chính xác/i)).toBeInTheDocument()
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
      const gradeBtn = screen.getByRole('button', { name: status === 'SERVICE_ERROR' ? 'Chấm điểm respect' : 'Sửa điểm respect' })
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
    const gradeBtn = screen.getByRole('button', { name: 'Sửa điểm respect' })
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

it('pairs roleplay replies with the correct speaker and recording in turn order', () => {
  const main = {
    submissionId: 'main', examQuestionId: 'q', archetypeCode: 'AI_ROLEPLAY',
    questionContent: 'Situation: Hotel', transcriptWhisper: 'My reservation',
    reviewConfigJson: JSON.stringify({ presentation: { studentRole: 'Guest', examinerRole: 'Host' } }),
  } as AuditMainSubmissionItem
  const candidate = {
    ticketId: 't',
    followUpItems: [2, 1].map(n => ({
      submissionId: 'turn-' + n, parentSubmissionId: 'main', followUpIndex: n,
      cotTrace: 'Feedback ' + n, pronunciationAssessment: SAMPLE_PA,
      followUpPrompt: 'Prompt ' + n, transcriptWhisper: 'Answer ' + n, audioR2Url: 'recording-' + n,
    })),
  } as AuditEvidenceItem
  render(<ReviewAnswer activeCandidate={candidate} mainSubmissions={[main]} activeSub={main}
    activeMaxPoints={2} onPartChange={vi.fn()} embedded enableKeyboardShortcuts />)
  expect(screen.getByText('Hội thoại nhập vai')).toBeVisible()
  expect(screen.getByText('2 lượt trao đổi')).toBeVisible()
  expect(screen.queryByText('Lời mở đầu của sinh viên')).toBeNull()
  expect(screen.queryByText('Tính chung với câu chính')).toBeNull()
  const turns = screen.getAllByRole('article')
  expect(screen.getByText('My reservation')).toBeVisible()
  turns.forEach((turn, index) => {
    expect(turn).toHaveTextContent('AI · Host')
    expect(turn).toHaveTextContent('Prompt ' + (index + 1))
    expect(turn).toHaveTextContent('Sinh viên · Guest')
    expect(turn).toHaveTextContent('Answer ' + (index + 1))
    expect(within(turn).getByText('Audio turn-' + (index + 1))).toBeVisible()
    const feedback = within(turn).getByText('Feedback ' + (index + 1))
    expect(feedback).not.toBeVisible()
    fireEvent.click(within(turn).getByText('Nhận xét của AI cho lượt này'))
    expect(feedback).toBeVisible()
    expect(within(turn).getByText('Phân tích phát âm', { selector: 'summary' }).closest('details')).not.toHaveAttribute('open')
  })
  expect(turns).toHaveLength(2)
})
