import { useState } from 'react'
import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { BlueprintSectionRubricEditor } from '../BlueprintSectionRubricEditor'
import { ClozePassagesEditor } from '../ClozePassagesEditor'
import { PaperQuestionFields } from '../PaperQuestionFields'
import { ExamPaperAuthoringDialog } from '../ExamPaperAuthoringDialog'
import { WordReadingReview } from '@/pages/lecturer/WordReadingReview'
import { ReviewAnswer } from '@/pages/lecturer/ReviewAnswer'
import { buildMonologueSpeakingBlueprintRubric } from '@/lib/speakingRubricTemplates'
import {
  emptyQuestion,
  synthesizeClozeSampleAnswer,
  type ExamQuestionItemDraft,
  type QuestionSlot,
} from '@/lib/examPaperAuthoring'
import type { BlueprintRubricDto } from '@/types/mf04V3.types'
import type { AuditEvidenceItem, AuditMainSubmissionItem } from '@/types/officialExam.types'

vi.mock('@/components/audio/WaveformPlayer', () => ({
  WaveformPlayer: () => <div data-testid="mock-waveform" />,
}))

describe('Blueprint Rubric & English Authoring Clean UI', () => {
  it('BlueprintSectionRubricEditor applies 4-criteria and 5-criteria Speaking presets summing to 10.00', () => {
    let captured: BlueprintRubricDto | null = null
    const handleChange = vi.fn((next: BlueprintRubricDto | null) => {
      captured = next
    })

    const { rerender } = render(
      <BlueprintSectionRubricEditor
        courseId="course-ent"
        sectionLocalId="sec-1"
        sectionTitle="Part 4"
        isEnglishCourse
        rubric={null}
        onChange={handleChange}
      />,
    )

    fireEvent.click(screen.getByLabelText('Chọn mẫu'))
    fireEvent.click(screen.getByText(/Speaking – Monologue/))
    expect(captured).not.toBeNull()
    expect(captured!.criteria).toHaveLength(4)
    expect(captured!.criteria.reduce((sum, c) => sum + c.maxScore, 0)).toBeCloseTo(10, 2)
    expect(captured!.criteria[0].bandDescriptors).toHaveLength(10)

    rerender(
      <BlueprintSectionRubricEditor
        courseId="course-ent"
        sectionLocalId="sec-1"
        sectionTitle="Part 4"
        isEnglishCourse
        rubric={captured}
        onChange={handleChange}
      />,
    )

    expect(screen.getByRole('table')).toBeVisible()
    expect(screen.queryByRole('textbox')).toBeNull()
    fireEvent.click(screen.getByText('Xem chi tiết'))
    expect(screen.getByText('Chi tiết Rubric')).toBeVisible()
    expect(screen.queryByRole('textbox')).toBeNull()
    fireEvent.click(screen.getByText('Đóng'))
    fireEvent.click(screen.getByLabelText('Tùy chọn tiêu chí'))
    fireEvent.click(screen.getByLabelText('Đổi mẫu'))
    fireEvent.click(screen.getByText(/Speaking – Interactive/))
    expect(captured!.criteria).toHaveLength(4)
    fireEvent.click(screen.getByText('Áp dụng thay đổi'))
    expect(captured!.criteria).toHaveLength(5)
    expect(captured!.criteria.map((c) => c.criterionName)).toContain('Interaction')
    expect(captured!.criteria.reduce((sum, c) => sum + c.maxScore, 0)).toBeCloseTo(10, 2)
  })

  it('PaperQuestionFields on English Cloze slot (legacy min=0,max=0) opens ClozePassagesEditor and hides clutter', () => {
    const clozeSlot: QuestionSlot = {
      difficulty: 'medium',
      step: 1,
      archetypeCode: 'ORAL_CLOZE_READ_ALOUD',
      questionTypeCode: 'READ_ALOUD_CLOZE',
      questionTypeName: 'Đọc từ điền khuyết',
      minSubItems: 0,
      maxSubItems: 0,
      itemGroups: [],
      question: emptyQuestion('', { isEnglishCourse: true, archetypeCode: 'ORAL_CLOZE_READ_ALOUD' }),
    }

    render(
      <PaperQuestionFields
        courseId="course-ent"
        courseCode="ENT104"
        slot={clozeSlot}
        index={0}
        clos={[]}
        errors={{}}
        busy={false}
        onChange={vi.fn()}
        onStep={vi.fn()}
        onUploading={vi.fn()}
      />,
    )

    expect(screen.getByText(/Từ khuyết · 0 từ/i)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Thêm ảnh/i })).not.toBeInTheDocument()
    expect(screen.queryByText(/Ý chính \(tùy chọn\)/i)).not.toBeInTheDocument()
    expect(screen.queryByText(/Barem rubric/i)).not.toBeInTheDocument()
    expect(screen.getByLabelText('Đáp án mẫu').closest('details')?.open).toBe(false)
    expect(screen.getByText(/Đáp án chấm phát âm tự động/i)).toBeInTheDocument()
  })

  it('PaperQuestionFields locks Rubric to read-only TBM summary when Blueprint Rubric is configured', () => {
    const bpRubric = buildMonologueSpeakingBlueprintRubric()
    const speakingSlot: QuestionSlot = {
      difficulty: 'medium',
      step: 1,
      archetypeCode: 'ORAL_STANDARD',
      questionTypeName: 'Speaking Part 4',
      blueprintRubric: bpRubric,
      question: emptyQuestion('', { isEnglishCourse: true, archetypeCode: 'ORAL_STANDARD' }),
    }

    render(
      <PaperQuestionFields
        courseId="course-ent"
        courseCode="ENT403"
        slot={speakingSlot}
        index={0}
        clos={[]}
        errors={{}}
        busy={false}
        onChange={vi.fn()}
        onStep={vi.fn()}
        onUploading={vi.fn()}
      />,
    )

    const heading = screen.getByText('Tiêu chí chấm chung của phần')
    const panel = heading.closest('details')!
    expect(panel.open).toBe(false)
    fireEvent.click(heading)
    expect(panel.open).toBe(true)
    expect(screen.getByText(/Tiêu chí do trưởng bộ môn thiết lập/)).toBeVisible()
    expect(screen.queryByRole('button', { name: /Thêm tiêu chí/ })).not.toBeInTheDocument()
    fireEvent.click(heading)
    expect(panel.open).toBe(false)
    expect(screen.queryByRole('button', { name: /^Barem$/i })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Thêm ảnh/i })).not.toBeInTheDocument()
    expect(screen.getByText('Range')).toBeInTheDocument()
  })

  it('ExamPaperAuthoringDialog hides AI generation button on English courses', () => {
    render(
      <ExamPaperAuthoringDialog
        preparation={{ courseId: 'c-ent', courseCode: 'ENT104', title: 'Kỳ thi ENT104' }}
        assignment={null}
        blueprint={{
          id: 'bp-1',
          name: 'Khung ENT104',
          totalQuestions: 1,
          durationMinutes: 15,
          easyCount: 0,
          mediumCount: 1,
          hardCount: 0,
          cloIds: [],
        }}
        clos={[]}
        onClose={vi.fn()}
        onSaved={vi.fn()}
      />,
    )

    expect(screen.getByRole('button', { name: /Ngân hàng câu hỏi/i })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Tạo bằng AI/i })).not.toBeInTheDocument()
  })

  it('WordReadingReview uses dynamic missing-ending percentage and ReviewAnswer renders Band descriptors', () => {
    const wordSub: AuditMainSubmissionItem = {
      submissionId: 'sub-word-1',
      examQuestionId: 'q-1',
      orderIndex: 1,
      questionTitle: 'Part 1 Cloze',
      questionContent: 'Read aloud',
      questionImageUrl: null,
      questionImageDescription: null,
      audioR2Url: 'https://example.com/word.webm',
      audioHashSha256: 'abc',
      transcriptWhisper: 'gesture',
      timestampsWhisper: null,
      aiScore: 5,
      confidenceScore: 0.9,
      isSuspicious: false,
      suspiciousReason: null,
      finalScore: 5,
      cotTrace: null,
      sectionId: 'sec-1',
      sectionOrderIndex: 1,
      sectionTitle: 'Part 1',
      questionTypeName: 'Cloze',
      maxPoints: 2,
      effectiveMaxPoints: 0.4,
      weightedAiScore: 0.2,
      weightedFinalScore: 0.2,
      archetypeCode: 'ORAL_CLOZE_READ_ALOUD',
      questionItemId: 'item-1',
      questionItemOrderIndex: 1,
      questionItemPrompt: 'gestures',
      requiresPronunciationReview: true,
      clozeMissingEndingScorePercent: 25,
      clozeFullCreditAccuracyThreshold: 80,
    }
    const candidate: AuditEvidenceItem = {
      ticketId: 't-1',
      studentCode: 'SE180001',
      fullName: 'Nguyen Van A',
      seatNumber: 1,
      status: 'AI_GRADED',
      audioR2Url: null,
      audioHashSha256: null,
      transcriptWhisper: null,
      aiScore: 7.5,
      confidenceScore: 0.9,
      isSuspicious: false,
      suspiciousReason: null,
      cotTrace: null,
      finalScore: 7.5,
      isLocked: false,
    }

    render(
      <WordReadingReview
        candidate={candidate}
        words={[wordSub]}
        selected={wordSub}
        onSelect={vi.fn()}
        onEdit={vi.fn()}
        enableKeyboardShortcuts={false}
      />,
    )

    expect(screen.getByText(/Nếu thiếu âm cuối/)).toHaveTextContent('25% (0.10 đ)')

    const speakingSub: AuditMainSubmissionItem = {
      ...wordSub,
      submissionId: 'sub-speak-1',
      archetypeCode: 'ORAL_STANDARD',
      questionItemId: null,
      questionItemPrompt: null,
      maxPoints: 5,
      effectiveMaxPoints: 5,
      criterionDetails: [
        {
          criterionId: 'crit-1',
          criterionName: 'Range',
          maxScore: 2.5,
          aiScore: 2,
          auditedScore: null,
          comment: 'Good lexical range.',
          bandDescriptors: [
            { band: '10', descriptor: 'Has a good command of a broad range of language.' },
            { band: '<2', descriptor: 'Says (almost) nothing' },
          ],
        },
      ],
    }

    render(
      <ReviewAnswer
        activeCandidate={candidate}
        activeMaxPoints={5}
        activeSub={speakingSub}
        mainSubmissions={[speakingSub]}
        embedded
        enableKeyboardShortcuts={false}
        onPartChange={vi.fn()}
      />,
    )

    expect(screen.getByText(/Xem mô tả mức Band \(2 mức\)/i)).toBeInTheDocument()
    expect(screen.getByText(/Has a good command of a broad range of language\./i)).toBeInTheDocument()
  })

  it('synthesizeClozeSampleAnswer updates [Key: ...] on edit and BlueprintSectionRubricEditor allows clearing Band table', () => {
    const initial = synthesizeClozeSampleAnswer('', [
      { orderIndex: 1, promptText: 'gestures', expectedAnswer: 'gestures', scoringNotes: '', internalWeight: 1 },
      { orderIndex: 2, promptText: 'should', expectedAnswer: 'should', scoringNotes: '', internalWeight: 1 },
    ])
    expect(initial.length).toBeGreaterThanOrEqual(50)
    expect(initial).toContain('[Key: (1) gestures, (2) should]')

    const updated = synthesizeClozeSampleAnswer(initial, [
      { orderIndex: 1, promptText: 'polite', expectedAnswer: 'polite', scoringNotes: '', internalWeight: 1 },
      { orderIndex: 2, promptText: 'greeting', expectedAnswer: 'greeting', scoringNotes: '', internalWeight: 1 },
      { orderIndex: 3, promptText: 'culture', expectedAnswer: 'culture', scoringNotes: '', internalWeight: 1 },
    ])
    expect(updated).toContain('[Key: (1) polite, (2) greeting, (3) culture]')
    expect(updated).not.toContain('gestures')

    let currentRubric: BlueprintRubricDto | null = buildMonologueSpeakingBlueprintRubric()
    const handleChange = vi.fn((next: BlueprintRubricDto | null) => {
      currentRubric = next
    })
    render(
      <BlueprintSectionRubricEditor
        courseId="course-ent"
        sectionLocalId="sec-2"
        sectionTitle="Part 4"
        isEnglishCourse
        rubric={currentRubric}
        onChange={handleChange}
      />,
    )
    fireEvent.click(screen.getByText('Chỉnh sửa'))
    fireEvent.change(screen.getByLabelText('Tên tiêu chí'), { target: { value: 'Test' } })
    fireEvent.click(screen.getByText('Hủy'))
    expect(handleChange).not.toHaveBeenCalled()
    fireEvent.click(screen.getByText('Chỉnh sửa'))
    expect(screen.getByLabelText('Tên tiêu chí')).toHaveValue('Range')
    fireEvent.click(screen.getByRole('button', { name: /Xóa các mức điểm/i }))
    fireEvent.click(screen.getByText('Áp dụng thay đổi'))
    expect(currentRubric!.criteria[0].bandDescriptors).toBeNull()
  })

  it('ClozePassagesEditor trims trailing whitespace on double-click and preserves spaces & punctuation when creating blanks', () => {
    function Harness() {
      const [content, setContent] = useState('Body gestures should be polite.')
      const [items, setItems] = useState<ExamQuestionItemDraft[]>([])
      return (
        <>
          <ClozePassagesEditor
            freeform
            passages={1}
            total={3}
            content={content}
            items={items}
            disabled={false}
            onChange={(nextContent, nextItems) => {
              setContent(nextContent)
              setItems(nextItems)
            }}
          />
          <output data-testid="cloze-result">{content}</output>
          <output data-testid="cloze-words">{items.map((i) => i.promptText).join(',')}</output>
        </>
      )
    }

    render(<Harness />)
    const textarea = screen.getByLabelText(/Nội dung câu hỏi/i) as HTMLTextAreaElement

    // Windows double-click on "gestures" selects "gestures " (including trailing space)
    textarea.setSelectionRange(5, 14)
    fireEvent.doubleClick(textarea)
    fireEvent.select(textarea)

    expect(textarea.selectionStart).toBe(5)
    expect(textarea.selectionEnd).toBe(13)
    expect(screen.queryByText(/không có khoảng trắng/i)).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Tạo từ khuyết' })).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Tạo từ khuyết' }))
    expect(screen.getByTestId('cloze-result')).toHaveTextContent('Body [1:________] should be polite.')
    expect(screen.getByTestId('cloze-words')).toHaveTextContent('gestures')

    // Selecting "polite." (with trailing period) trims period and preserves it after blank
    const updatedText = screen.getByTestId('cloze-result').textContent ?? ''
    const politeStart = updatedText.indexOf('polite.')
    textarea.setSelectionRange(politeStart, politeStart + 'polite.'.length)
    fireEvent.select(textarea)
    fireEvent.click(screen.getByRole('button', { name: 'Tạo từ khuyết' }))

    expect(screen.getByTestId('cloze-result')).toHaveTextContent('Body [1:________] should be [2:______].')
    expect(screen.getByTestId('cloze-words')).toHaveTextContent('gestures,polite')
  })
})
