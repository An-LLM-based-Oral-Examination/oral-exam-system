import type { ComponentProps } from 'react'
import { MemoryRouter } from 'react-router-dom'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { OfficialExamScorecardView, StudentOfficialExamsPage } from '@/pages/student/ExamHistoryPage'
import apiClient from '@/services/api.client'
import { appealsService } from '@/services/appeals.service'
import { inClassShiftService } from '@/services/inClassShift.service'
import { mockExamService } from '@/services/mockExam.service'
import { normalizeGrade, officialExamService } from '@/services/officialExam.service'
import { practiceService } from '@/services/practice.service'
import type {
  StudentOfficialExamGrade,
  StudentOfficialExamQuestionScorecard,
} from '@/types/officialExam.types'

vi.mock('@/hooks/useAuth', () => ({
  useAuth: () => ({
    user: {
      id: 'student-v4-1',
      role: 'Student',
      fullName: 'Trần Minh Khôi',
    },
  }),
}))

type ScorecardProps = ComponentProps<typeof OfficialExamScorecardView>

function buildBaseProps(
  detailedScorecard: StudentOfficialExamQuestionScorecard[],
  totalScore = 8.4,
): ScorecardProps {
  return {
    ticket: {
      ticketId: 'ticket-v4-1',
      shiftId: 'shift-v4-1',
      courseCode: 'ENW492c',
      courseName: 'Academic Writing & Oral Communication',
      sessionTitle: 'ENW492c · FA26 · Thi thật',
      shiftName: 'Ca 1 - Sáng',
      roomLab: 'AL-R302',
      examDate: '2026-11-28',
      startTime: '2026-11-28T08:00:00Z',
      endTime: '2026-11-28T09:30:00Z',
      seatNumber: 5,
      status: 'PUBLISHED',
      finalScore: totalScore,
      isLocked: true,
      isGradesPublished: true,
      gradesPublishedAt: '2026-11-29T08:00:00Z',
      studentAcknowledgementStatus: 'PENDING',
    },
    grade: {
      ticketId: 'ticket-v4-1',
      studentCode: 'SE180401',
      fullName: 'Trần Minh Khôi',
      courseCode: 'ENW492c',
      status: 'PUBLISHED',
      isLocked: true,
      totalScore,
      publishedAt: '2026-11-29T08:00:00Z',
      publishedBy: 'Phòng Khảo thí',
      studentAcknowledgementStatus: 'PENDING',
      detailedScorecard,
      internalAppeal: {
        canAppeal: true,
        canAcknowledge: true,
        instruction: 'Bạn có thể gửi phúc khảo trong vòng 3 ngày.',
        appealDeadlineDays: 3,
        appealDeadlineAtUtc: '2099-12-02T08:00:00Z',
        appealEndpoint: '/api/v1/appeals',
      },
    },
    appeal: undefined,
    appealScope: 'whole',
    onChangeAppealScope: vi.fn(),
    appealReason: '',
    appealReasonError: '',
    onChangeAppealReason: vi.fn(),
    onAcknowledge: vi.fn(),
    onCreateAppeal: vi.fn(),
    busy: false,
  }
}

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe('MF-04 v4.1 Student Scorecard (OfficialExamScorecardView)', () => {
  it('shows the student opening and all roleplay exchanges in order, including missing replies', () => {
    const props = buildBaseProps([], 8)
    const grade = normalizeGrade({
      ...props.grade,
      detailedScorecard: [{
        questionId: 'role', questionTitle: 'Hotel', questionContent: 'Hotel reception',
        archetypeCode: 'AI_ROLEPLAY', score: 8, criteriaScores: [],
        studentTranscript: 'My reservation',
        roleplayTurns: [
          { followUpIndex: 2, prompt: 'Second prompt', transcript: null },
          { followUpIndex: 1, prompt: 'First prompt', transcript: 'First reply' },
        ],
      }],
    })
    render(<OfficialExamScorecardView {...props} grade={grade} />)
    const dialogue = screen.getByRole('region', { name: 'Hội thoại nhập vai' })
    expect(dialogue).toHaveTextContent(/My reservation.*First prompt.*First reply.*Second prompt.*Chưa ghi nhận/)
  })

  it('keeps each cloze word together with its own recognition result', () => {
    const props = buildBaseProps([], 5)
    const grade = normalizeGrade({
      ...props.grade,
      detailedScorecard: ['train', null].map((studentTranscript, i) => ({
        questionId: 'cloze', questionTitle: 'Read aloud', questionContent: 'Read both words.',
        archetypeCode: 'ORAL_CLOZE_READ_ALOUD', questionItemOrderIndex: i + 1,
        questionItemId: 'word-' + i, score: i ? 0 : 10, studentTranscript, criteriaScores: [],
      })),
    })
    render(<OfficialExamScorecardView {...props} grade={grade} />)
    expect(screen.getByRole('group', { name: 'Từ 1' })).toHaveTextContent('train')
    expect(screen.getByRole('group', { name: 'Từ 2' })).toHaveTextContent('Chưa nhận dạng được từ này.')
  })

  it('distinguishes an absence from a submitted blank exam even at the same score', () => {
    const props = buildBaseProps([], 0)
    const { rerender } = render(
      <OfficialExamScorecardView {...props} ticket={{ ...props.ticket, isAbsent: true }} />,
    )
    expect(screen.getByText('Vắng thi')).toBeInTheDocument()
    expect(screen.getByRole('status')).toHaveTextContent('không có bài làm')
    expect(screen.queryByText('Không làm câu nào')).toBeNull()

    rerender(<OfficialExamScorecardView {...props} ticket={{ ...props.ticket, hasNoAnswers: true }} />)
    expect(screen.getByText('Không làm câu nào')).toBeInTheDocument()
    expect(screen.queryByText('Vắng thi')).toBeNull()

    rerender(<OfficialExamScorecardView {...props} />)
    expect(screen.queryByText('Vắng thi')).toBeNull()
    expect(screen.queryByText('Không làm câu nào')).toBeNull()
  })

  it('renders STIMULUS_MULTI_ORAL sub-items with Ý {index}, prompt, weight, and parent stimulus context', async () => {
    const subItemCards: StudentOfficialExamQuestionScorecard[] = [
      {
        questionId: 'q-stim-1',
        questionTitle: 'Bài đọc tình huống Logistics',
        questionContent: 'Công ty X gặp tình trạng trễ giao hàng 25% tại kho trung chuyển.',
        questionImageUrl: null,
        questionImageDescription: null,
        score: 8.5,
        criteriaScores: [
          { criterionName: 'Phân tích nguyên nhân', score: 8.5, maxScore: 10, comment: 'Nêu đúng nút thắt.' },
        ],
        strengths: 'Trình bày mạch lạc, dẫn chứng sát ngữ liệu.',
        weaknesses: null,
        improvementSuggestions: null,
        studentTranscript: 'Nguyên nhân chính là khâu phân loại thủ công ở kho trung chuyển.',
        lecturerOverrideReason: null,
        sectionOrderIndex: 1,
        sectionTitle: 'Phần 1: Đọc hiểu & Vấn đáp',
        slotOrder: 1,
        questionTypeCode: 'READING_QA',
        questionTypeName: 'Đọc hiểu vấn đáp',
        maxPoints: 2.5,
        weightedScore: 2.13,
        archetypeCode: 'STIMULUS_MULTI_ORAL',
        gradingMode: 'TRANSCRIPT_RUBRIC',
        questionItemId: 'item-1',
        questionItemOrderIndex: 1,
        questionItemPrompt: 'Chỉ ra nguyên nhân gốc rễ khiến tỷ lệ giao hàng trễ tăng cao?',
        questionItemWeight: 2,
        writtenAnswerText: null,
      },
      {
        questionId: 'q-stim-1',
        questionTitle: 'Bài đọc tình huống Logistics',
        questionContent: 'Công ty X gặp tình trạng trễ giao hàng 25% tại kho trung chuyển.',
        questionImageUrl: null,
        questionImageDescription: null,
        score: 7.5,
        criteriaScores: [],
        strengths: 'Giải pháp khả thi.',
        weaknesses: null,
        improvementSuggestions: null,
        studentTranscript: 'Đề xuất áp dụng mã vạch và sắp xếp ca xuất hàng theo khung giờ.',
        lecturerOverrideReason: null,
        sectionOrderIndex: 1,
        sectionTitle: 'Phần 1: Đọc hiểu & Vấn đáp',
        slotOrder: 1,
        questionTypeCode: 'READING_QA',
        questionTypeName: 'Đọc hiểu vấn đáp',
        maxPoints: 2.5,
        weightedScore: 1.88,
        archetypeCode: 'STIMULUS_MULTI_ORAL',
        gradingMode: 'TRANSCRIPT_RUBRIC',
        questionItemId: 'item-2',
        questionItemOrderIndex: 2,
        questionItemPrompt: 'Đề xuất giải pháp cải thiện trong 30 ngày đầu?',
        questionItemWeight: 1.5,
        writtenAnswerText: null,
      },
    ]

    render(<OfficialExamScorecardView {...buildBaseProps(subItemCards, 8.0)} />)

    // Both sub-items share Câu 1 and render distinct Ý 1 / Ý 2 badges + weights + prompts
    expect(screen.getByText('Ý 1')).toBeInTheDocument()
    expect(screen.getByText('Ý 2')).toBeInTheDocument()
    expect(
      screen.getByText('Chỉ ra nguyên nhân gốc rễ khiến tỷ lệ giao hàng trễ tăng cao?'),
    ).toBeInTheDocument()
    expect(screen.getByText('Đề xuất giải pháp cải thiện trong 30 ngày đầu?')).toBeInTheDocument()

    // First sub-item is expanded by default: displays parent stimulus context & oral transcript
    expect(screen.getByText('Ngữ liệu / Đề bài gốc')).toBeInTheDocument()
    expect(
      screen.getByText('Công ty X gặp tình trạng trễ giao hàng 25% tại kho trung chuyển.'),
    ).toBeInTheDocument()
    expect(screen.getAllByText('Câu trả lời của bạn:')).toHaveLength(2)
    expect(
      screen.getByText('Nguyên nhân chính là khâu phân loại thủ công ở kho trung chuyển.'),
    ).toBeInTheDocument()

    // Các ý cùng hiển thị trong một câu.
    expect(
      screen.getByText('Đề xuất áp dụng mã vạch và sắp xếp ca xuất hàng theo khung giờ.'),
    ).toBeInTheDocument()

    // Appeal scope selector lists sub-items clearly with Ý 1 / Ý 2
    fireEvent.click(screen.getByRole('button', { name: 'Phúc khảo' }))
    fireEvent.click(screen.getByRole('button', { name: 'Phạm vi phúc khảo' }))
    expect(await screen.findByRole('option', { name: /Câu 1 · Ý 1:/ })).toBeInTheDocument()
    expect(screen.getByRole('option', { name: /Câu 1 · Ý 2:/ })).toBeInTheDocument()
  })

  it('renders TEXT_WRITING essay block with Bài viết của bạn and word count instead of empty recording text', () => {
    const essayText =
      'Continuous integration reduces integration defects early in software delivery cycles.'
    const writingCard: StudentOfficialExamQuestionScorecard[] = [
      {
        questionId: 'q-write-1',
        questionTitle: 'Essay on Continuous Integration',
        questionContent: 'Write a short paragraph explaining the benefits of CI.',
        questionImageUrl: null,
        questionImageDescription: null,
        score: 9.0,
        criteriaScores: [
          { criterionName: 'Task Response', score: 9.0, maxScore: 10, comment: 'Clear argument.' },
        ],
        strengths: 'Bố cục rõ ràng, dùng thuật ngữ chính xác.',
        weaknesses: null,
        improvementSuggestions: null,
        studentTranscript: null,
        lecturerOverrideReason: null,
        sectionOrderIndex: 2,
        sectionTitle: 'Phần 2: Viết luận',
        slotOrder: 1,
        questionTypeCode: 'ESSAY',
        questionTypeName: 'Bài luận',
        maxPoints: 5,
        weightedScore: 4.5,
        archetypeCode: 'TEXT_WRITING',
        gradingMode: 'TEXT_RUBRIC',
        questionItemId: null,
        questionItemOrderIndex: null,
        questionItemPrompt: null,
        questionItemWeight: null,
        writtenAnswerText: essayText,
      },
    ]

    render(<OfficialExamScorecardView {...buildBaseProps(writingCard, 9.0)} />)

    expect(screen.getByText(/Câu 1 ·/)).toBeInTheDocument()
    expect(screen.getByText('Bài viết của bạn')).toBeInTheDocument()
    expect(screen.getByText('10 từ')).toBeInTheDocument()
    expect(screen.getByText(essayText)).toBeInTheDocument()
    expect(screen.queryByText('Câu trả lời của bạn')).not.toBeInTheDocument()
    expect(screen.queryByText('Bỏ trống · 0đ')).not.toBeInTheDocument()
  })

  it('keeps legacy SE ORAL_STANDARD scorecard rows (questionItemId == null) 100% backward compatible', () => {
    const legacyOralCards: StudentOfficialExamQuestionScorecard[] = [
      {
        questionId: 'q-se-1',
        questionTitle: 'Clean Architecture',
        questionContent: 'Trình bày Dependency Rule trong Clean Architecture.',
        questionImageUrl: null,
        questionImageDescription: null,
        score: 8.0,
        criteriaScores: [
          { criterionName: 'Kiến thức cốt lõi', score: 8.0, maxScore: 10, comment: 'Đầy đủ.' },
        ],
        strengths: 'Hiểu rõ hướng phụ thuộc vào tầng Domain.',
        weaknesses: null,
        improvementSuggestions: null,
        studentTranscript: 'Các tầng ngoài phụ thuộc vào tầng trong, Domain không phụ thuộc hạ tầng.',
        lecturerOverrideReason: null,
        sectionOrderIndex: 1,
        sectionTitle: 'Phần 1: Kiến trúc phần mềm',
        slotOrder: 1,
        questionTypeCode: 'ORAL',
        questionTypeName: 'Vấn đáp lý thuyết',
        maxPoints: 10,
        weightedScore: 8.0,
      },
    ]

    render(<OfficialExamScorecardView {...buildBaseProps(legacyOralCards, 8.0)} />)

    expect(screen.getByText(/Câu 1 · Clean Architecture/)).toBeInTheDocument()
    expect(screen.getByText('Câu trả lời của bạn:')).toBeInTheDocument()
    expect(
      screen.getByText('Các tầng ngoài phụ thuộc vào tầng trong, Domain không phụ thuộc hạ tầng.'),
    ).toBeInTheDocument()
    expect(screen.queryByText(/^Ý \d+$/)).not.toBeInTheDocument()
    expect(screen.queryByText('Bài viết của bạn')).not.toBeInTheDocument()
    expect(screen.queryByText('Ngữ liệu / Đề bài gốc')).not.toBeInTheDocument()
  })

  it('shows weighted scores for standalone and unanswered questions in the appeal dropdown', async () => {
    const question = {
      questionId: 'q1', questionTitle: 'Luồng tạo đơn hàng', questionContent: null,
      questionImageUrl: null, questionImageDescription: null, studentTranscript: null,
      lecturerOverrideReason: null, strengths: null, weaknesses: null, improvementSuggestions: null,
      criteriaScores: [], score: 8, maxPoints: 2, weightedScore: 1.6,
    }
    render(<OfficialExamScorecardView {...buildBaseProps([
      question,
      { ...question, questionId: 'q2', questionTitle: 'Giao tiếp bất đồng bộ', score: 0, weightedScore: null },
    ])} />)

    fireEvent.click(screen.getByRole('button', { name: 'Phúc khảo' }))
    fireEvent.click(screen.getByRole('button', { name: 'Phạm vi phúc khảo' }))
    expect(await screen.findByRole('option', { name: /Câu 1:/ })).toHaveTextContent('Điểm: 1.60/2.00 đ')
    expect(screen.getByRole('option', { name: /Câu 2:/ })).toHaveTextContent('Điểm: 0.00/2.00 đ')
  })

  it('guards against double-counting parentMaxPoints when sub-items repeat the parent slot maxPoints', async () => {
    const repeatedParentMaxCards: StudentOfficialExamQuestionScorecard[] = [
      {
        questionId: 'q-stim-dup',
        questionTitle: 'Phân tích tình huống kiến trúc',
        questionContent: 'Hệ thống thanh toán gặp nút thắt cổ chai khi lưu lượng tăng gấp 5 lần.',
        questionImageUrl: '/images/diagram.png',
        questionImageDescription: 'Sơ đồ thanh toán',
        score: 8.0,
        criteriaScores: [],
        strengths: 'Phân tích đúng nguyên nhân khóa bảng.',
        weaknesses: null,
        improvementSuggestions: null,
        studentTranscript: 'Nút thắt nằm ở transaction giữ khóa lâu trên bảng thanh toán.',
        lecturerOverrideReason: null,
        sectionOrderIndex: 1,
        sectionTitle: 'Phần 1: Đọc hiểu & Hỏi đáp',
        slotOrder: 1,
        questionTypeCode: 'READING_QA',
        questionTypeName: 'Đọc hiểu vấn đáp',
        maxPoints: 6,
        weightedScore: 1.2,
        archetypeCode: 'STIMULUS_MULTI_ORAL',
        gradingMode: 'TRANSCRIPT_RUBRIC',
        questionItemId: 'dup-item-1',
        questionItemOrderIndex: 1,
        questionItemPrompt: 'Chỉ ra nguyên nhân gây nghẽn giao dịch?',
        questionItemWeight: 1,
        writtenAnswerText: null,
      },
      {
        questionId: 'q-stim-dup',
        questionTitle: 'Phân tích tình huống kiến trúc',
        questionContent: 'Hệ thống thanh toán gặp nút thắt cổ chai khi lưu lượng tăng gấp 5 lần.',
        questionImageUrl: '/images/diagram.png',
        questionImageDescription: 'Sơ đồ thanh toán',
        score: 8.0,
        criteriaScores: [],
        strengths: 'Giải pháp hàng đợi bất đồng bộ phù hợp.',
        weaknesses: null,
        improvementSuggestions: null,
        studentTranscript: 'Áp dụng hàng đợi tin nhắn và idempotency key để tách xử lý.',
        lecturerOverrideReason: null,
        sectionOrderIndex: 1,
        sectionTitle: 'Phần 1: Đọc hiểu & Hỏi đáp',
        slotOrder: 1,
        questionTypeCode: 'READING_QA',
        questionTypeName: 'Đọc hiểu vấn đáp',
        maxPoints: 6,
        weightedScore: 3.6,
        archetypeCode: 'STIMULUS_MULTI_ORAL',
        gradingMode: 'TRANSCRIPT_RUBRIC',
        questionItemId: 'dup-item-2',
        questionItemOrderIndex: 2,
        questionItemPrompt: 'Đề xuất kiến trúc giảm tải khi cao điểm?',
        questionItemWeight: 3,
        writtenAnswerText: null,
      },
      {
        questionId: 'q-stim-null-weighted',
        questionTitle: 'Nghe trao đổi với khách hàng',
        questionContent: 'Khách hàng yêu cầu rút ngắn thời gian triển khai còn 2 tuần.',
        questionImageUrl: null,
        questionImageDescription: null,
        score: 9.0,
        criteriaScores: [],
        strengths: 'Tóm tắt chính xác phạm vi ưu tiên.',
        weaknesses: null,
        improvementSuggestions: null,
        studentTranscript: 'Ưu tiên chức năng lõi trong sprint đầu tiên.',
        lecturerOverrideReason: null,
        sectionOrderIndex: 2,
        sectionTitle: 'Phần 2: Nghe tình huống',
        slotOrder: 1,
        questionTypeCode: 'LISTENING_QA',
        questionTypeName: 'Nghe hiểu vấn đáp',
        maxPoints: 4,
        weightedScore: null,
        archetypeCode: 'STIMULUS_MULTI_ORAL',
        gradingMode: 'TRANSCRIPT_RUBRIC',
        questionItemId: 'dup-item-3',
        questionItemOrderIndex: 1,
        questionItemPrompt: 'Yêu cầu ưu tiên số một của khách hàng là gì?',
        questionItemWeight: 1,
        writtenAnswerText: null,
      },
      {
        questionId: 'q-stim-null-weighted',
        questionTitle: 'Nghe trao đổi với khách hàng',
        questionContent: 'Khách hàng yêu cầu rút ngắn thời gian triển khai còn 2 tuần.',
        questionImageUrl: null,
        questionImageDescription: null,
        score: 7.0,
        criteriaScores: [],
        strengths: 'Nhận diện rủi ro tiến độ hợp lý.',
        weaknesses: null,
        improvementSuggestions: null,
        studentTranscript: 'Cần cắt bớt tính năng báo cáo nâng cao sang đợt sau.',
        lecturerOverrideReason: null,
        sectionOrderIndex: 2,
        sectionTitle: 'Phần 2: Nghe tình huống',
        slotOrder: 1,
        questionTypeCode: 'LISTENING_QA',
        questionTypeName: 'Nghe hiểu vấn đáp',
        maxPoints: 4,
        weightedScore: null,
        archetypeCode: 'STIMULUS_MULTI_ORAL',
        gradingMode: 'TRANSCRIPT_RUBRIC',
        questionItemId: 'dup-item-4',
        questionItemOrderIndex: 2,
        questionItemPrompt: 'Đề xuất phạm vi cắt giảm rủi ro?',
        questionItemWeight: 1,
        writtenAnswerText: null,
      },
    ]

    render(<OfficialExamScorecardView {...buildBaseProps(repeatedParentMaxCards, 8.0)} />)

    // Per-sub-item effective max points scaled by weight (1:3 of 6 -> 1.50 & 4.50; 1:1 of 4 -> 2.00 & 2.00)
    expect(screen.getByText('4.80/6.00 đ')).toBeInTheDocument()
    expect(screen.getByText('2 ý')).toBeInTheDocument()
    expect(screen.queryByRole('img')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Xem ảnh' }))
    expect(screen.getByRole('img', { name: 'Sơ đồ thanh toán' })).toBeInTheDocument()
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(screen.queryByRole('dialog', { name: 'Hình ảnh câu hỏi phóng to' })).toBeNull()
    expect(screen.getByText('1.20/1.50 đ')).toBeInTheDocument()
    expect(screen.getByText('3.60/4.50 đ')).toBeInTheDocument()
    const secondSection = screen.getByRole('tab', { name: /Phần 2/ })
    expect(screen.getByRole('tab', { name: /Phần 1/ })).toHaveTextContent('4,8/6 đ')
    expect(secondSection).toHaveTextContent('3,2/4 đ')
    fireEvent.click(secondSection)
    expect(screen.getByText('1.80/2.00 đ')).toBeInTheDocument()
    expect(screen.getByText('1.40/2.00 đ')).toBeInTheDocument()

    // Section totals & grand total never double-count parentMaxPoints
    expect(screen.getByText('8.00')).toHaveTextContent('8.00/10')

    // Doubled max-point values must never appear
    expect(screen.queryByText('1.20/6.00 đ')).not.toBeInTheDocument()
    expect(screen.queryByText('3.60/6.00 đ')).not.toBeInTheDocument()
    expect(screen.queryByText(/12\.00 đ/)).not.toBeInTheDocument()
    expect(screen.queryByText(/20\.00 đ/)).not.toBeInTheDocument()
    expect(screen.queryByText(/\/8\.00 đ/)).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Phúc khảo' }))
    fireEvent.click(screen.getByRole('button', { name: 'Phạm vi phúc khảo' }))
    expect(await screen.findByRole('option', { name: /Câu 1 · Ý 1:/ })).toHaveTextContent('Điểm: 1.20/1.50 đ')
    expect(screen.getByRole('option', { name: /Câu 1 · Ý 2:/ })).toHaveTextContent('Điểm: 3.60/4.50 đ')
    expect(screen.getByRole('option', { name: /Câu 2 · Ý 1:/ })).toHaveTextContent('Điểm: 1.80/2.00 đ')
  })
})

describe('Wave 2D ExamHistoryPage v4.1 appeal scope, submissionId & state reset', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('shows the correct participation label on each published zero-score row', async () => {
    const { ticket } = buildBaseProps([], 0)
    vi.spyOn(appealsService, 'list').mockResolvedValue([])
    vi.spyOn(apiClient, 'get').mockResolvedValue({
      data: {
        officialExamTickets: [
          { ...ticket, ticketId: 'absent', courseCode: 'SWR302', isAbsent: true },
          { ...ticket, ticketId: 'blank', courseCode: 'SWD392', hasNoAnswers: true },
          { ...ticket, ticketId: 'zero', courseCode: 'PRN231' },
        ],
      },
    } as never)

    render(<MemoryRouter initialEntries={['/exam']}><StudentOfficialExamsPage /></MemoryRouter>)
    fireEvent.click(await screen.findByRole('tab', { name: /Đã có điểm/ }))
    expect((await screen.findByText('SWR302')).closest('li')).toHaveTextContent('Vắng thi')
    expect(screen.getByText('SWD392').closest('li')).toHaveTextContent('Không làm câu nào')
    expect(screen.getByText('PRN231').closest('li')).not.toHaveTextContent(/Vắng thi|Không làm câu nào/)
  })

  function buildOfficialGrade(
    ticketId: string,
    courseCode: string,
    detailedScorecard: StudentOfficialExamQuestionScorecard[],
  ): StudentOfficialExamGrade {
    return {
      ticketId,
      studentCode: 'SE180401',
      fullName: 'Trần Minh Khôi',
      courseCode,
      status: 'PUBLISHED',
      isLocked: true,
      totalScore: 8.0,
      publishedAt: '2026-11-29T08:00:00Z',
      publishedBy: 'Phòng Khảo thí',
      studentAcknowledgementStatus: 'PENDING',
      detailedScorecard,
      internalAppeal: {
        canAppeal: true,
        canAcknowledge: true,
        instruction: 'Bạn có thể gửi phúc khảo trong vòng 3 ngày.',
        appealDeadlineDays: 3,
        appealDeadlineAtUtc: '2099-12-02T08:00:00Z',
        appealEndpoint: '/api/v1/appeals',
      },
    }
  }

  function buildScorecardRow(
    overrides: Partial<StudentOfficialExamQuestionScorecard> & { questionId: string },
  ): StudentOfficialExamQuestionScorecard {
    return {
      questionTitle: 'Bài đọc tình huống',
      questionContent: 'Nội dung ngữ liệu chung.',
      questionImageUrl: null,
      questionImageDescription: null,
      score: 7.5,
      criteriaScores: [],
      strengths: 'Trả lời rõ ràng.',
      weaknesses: null,
      improvementSuggestions: null,
      studentTranscript: 'Câu trả lời của sinh viên.',
      lecturerOverrideReason: null,
      sectionOrderIndex: 1,
      sectionTitle: 'Phần 1: Đọc hiểu',
      slotOrder: 1,
      maxPoints: 6,
      weightedScore: 1.5,
      archetypeCode: 'STIMULUS_MULTI_ORAL',
      gradingMode: 'TRANSCRIPT_RUBRIC',
      questionItemId: null,
      questionItemOrderIndex: null,
      questionItemPrompt: null,
      questionItemWeight: null,
      writtenAnswerText: null,
      ...overrides,
    }
  }

  it('preserves appeal scope and clears the draft when switching tickets', async () => {
    const ticketAScorecard: StudentOfficialExamQuestionScorecard[] = [
      buildScorecardRow({
        questionId: 'q-parent-1',
        questionItemId: 'item-1',
        questionItemOrderIndex: 1,
        questionItemPrompt: 'Ý phụ thứ nhất',
        questionItemWeight: 1,
      }),
      buildScorecardRow({
        questionId: 'q-parent-1',
        questionItemId: 'item-2',
        questionItemOrderIndex: 2,
        questionItemPrompt: 'Ý phụ thứ hai',
        questionItemWeight: 1,
      }),
      buildScorecardRow({
        questionId: 'q-parent-1',
        questionItemId: 'item-3',
        questionItemOrderIndex: 3,
        questionItemPrompt: 'Ý phụ thứ ba',
        questionItemWeight: 1,
      }),
      buildScorecardRow({
        questionId: 'q-parent-2',
        questionTitle: 'Bài luận CI/CD',
        sectionOrderIndex: 2,
        sectionTitle: 'Phần 2: Viết luận',
        archetypeCode: 'TEXT_WRITING',
        gradingMode: 'TEXT_RUBRIC',
        maxPoints: 4,
        weightedScore: 3.2,
        studentTranscript: null,
        writtenAnswerText: 'Continuous integration improves feedback loops.',
      }),
    ]

    const ticketBScorecard: StudentOfficialExamQuestionScorecard[] = [
      buildScorecardRow({
        submissionId: 'sub-direct-1',
        questionId: 'q-b-1',
        questionItemId: 'b-item-1',
        questionItemOrderIndex: 1,
        questionItemPrompt: 'Ý B1',
      }),
      buildScorecardRow({
        submissionId: 'sub-direct-3',
        questionId: 'q-b-1',
        questionItemId: 'b-item-3',
        questionItemOrderIndex: 3,
        questionItemPrompt: 'Ý B3 có submissionId',
      }),
    ]

    vi.spyOn(practiceService, 'getStudentHistory').mockResolvedValue([])
    vi.spyOn(mockExamService, 'getHistory').mockResolvedValue({
      items: [],
      pageIndex: 1,
      pageSize: 50,
      totalCount: 0,
      totalPages: 0,
    })
    vi.spyOn(inClassShiftService, 'listStudentShifts').mockResolvedValue([])
    vi.spyOn(appealsService, 'list').mockResolvedValue([])
    vi.spyOn(apiClient, 'get').mockResolvedValue({
      data: {
        officialExamTickets: [
          {
            ticketId: 'ticket-a',
            shiftId: 'shift-a',
            courseCode: 'ENW492c',
            courseName: 'ENW492c Thi thật A',
            sessionTitle: 'ENW492c FE',
            shiftName: 'Ca 1',
            roomLab: 'AL-101',
            examDate: '2026-11-28',
            startTime: '2026-11-28T08:00:00Z',
            endTime: '2026-11-28T09:30:00Z',
            seatNumber: 1,
            status: 'PUBLISHED',
            finalScore: 8.0,
            isLocked: true,
            isGradesPublished: true,
            gradesPublishedAt: '2026-11-29T08:00:00Z',
            studentAcknowledgementStatus: 'PENDING',
          },
          {
            ticketId: 'ticket-b',
            shiftId: 'shift-b',
            courseCode: 'SWP391',
            courseName: 'SWP391 Thi thật B',
            sessionTitle: 'SWP391 FE',
            shiftName: 'Ca 2',
            roomLab: 'AL-102',
            examDate: '2026-11-27',
            startTime: '2026-11-27T08:00:00Z',
            endTime: '2026-11-27T09:30:00Z',
            seatNumber: 2,
            status: 'PUBLISHED',
            finalScore: 7.5,
            isLocked: true,
            isGradesPublished: true,
            gradesPublishedAt: '2026-11-28T08:00:00Z',
            studentAcknowledgementStatus: 'PENDING',
          },
          {
            ticketId: 'ticket-c',
            shiftId: 'shift-c',
            courseCode: 'PRN231',
            courseName: 'PRN231 Thi thật C',
            sessionTitle: 'PRN231 FE',
            shiftName: 'Ca 3',
            roomLab: 'AL-103',
            examDate: '2026-11-26',
            startTime: '2026-11-26T08:00:00Z',
            endTime: '2026-11-26T09:30:00Z',
            seatNumber: 3,
            status: 'PUBLISHED',
            finalScore: 7.0,
            isLocked: true,
            isGradesPublished: true,
            gradesPublishedAt: '2026-11-27T08:00:00Z',
            studentAcknowledgementStatus: 'PENDING',
          },
        ],
      },
    } as never)

    vi.spyOn(officialExamService, 'getStudentGrade').mockImplementation(async (ticketId) => {
      if (ticketId === 'ticket-b') return buildOfficialGrade('ticket-b', 'SWP391', ticketBScorecard)
      if (ticketId === 'ticket-c') return buildOfficialGrade('ticket-c', 'PRN231', ticketAScorecard)
      return buildOfficialGrade('ticket-a', 'ENW492c', ticketAScorecard)
    })

    const createAppealSpy = vi.spyOn(appealsService, 'create').mockImplementation(async (payload) => ({
      id: `appeal-${payload.ticketId}`,
      ticketId: payload.ticketId,
      studentId: 'student-v4-1',
      studentCode: 'SE180401',
      studentName: 'Trần Minh Khôi',
      sessionId: 'session-1',
      sessionTitle: 'Official',
      submissionId: payload.submissionId ?? null,
      reason: payload.reason,
      status: 'SUBMITTED_TO_EXAM_OFFICE',
      assignedTo: null,
      assignedToName: '',
      reviewedBy: null,
      reviewedByName: '',
      decision: null,
      originalScore: 7.5,
      proposedScore: null,
      reviewNotes: null,
      decisionNotes: null,
      createdAt: '2026-11-29T09:00:00Z',
      updatedAt: '2026-11-29T09:00:00Z',
      resolvedAt: null,
    }))

    render(
      <MemoryRouter initialEntries={['/exam']}>
        <StudentOfficialExamsPage />
      </MemoryRouter>,
    )

    expect(await screen.findByText('Bài thi được thực hiện trên ứng dụng desktop.')).toBeInTheDocument()
    fireEvent.click(await screen.findByRole('tab', { name: /Đã có điểm/i }))
    expect(await screen.findByText('ENW492c Thi thật A')).toBeInTheDocument()
    const detailButtons = screen.getAllByRole('button', {
      name: /Xem chi tiết/i,
    })

    // 1. Open Ticket A, type unsent draft reason, close modal, open Ticket B -> draft MUST reset to ''
    fireEvent.click(detailButtons[0])
    fireEvent.click(await screen.findByRole('button', { name: 'Phúc khảo' }))
    const reasonBoxA = await screen.findByLabelText(/Lý do phúc khảo/i)
    fireEvent.change(reasonBoxA, { target: { value: 'Nháp lý do riêng của ticket A chưa gửi' } })
    expect(reasonBoxA).toHaveValue('Nháp lý do riêng của ticket A chưa gửi')

    fireEvent.click(screen.getAllByRole('button', { name: 'Đóng' }).at(-1)!)
    fireEvent.click(screen.getByRole('button', { name: 'Đóng' }))
    fireEvent.click(detailButtons[1])
    fireEvent.click(await screen.findByRole('button', { name: 'Phúc khảo' }))

    const reasonBoxB = await screen.findByLabelText(/Lý do phúc khảo/i)
    expect(reasonBoxB).toHaveValue('')

    // 2. Ticket B has submissionId on Câu 1 · Ý 3 -> sends exact submissionId directly
    fireEvent.click(await screen.findByRole('button', { name: 'Phạm vi phúc khảo' }))
    fireEvent.click(await screen.findByRole('option', { name: /Câu 1 · Ý 3:/ }))
    fireEvent.change(reasonBoxB, { target: { value: 'Đề nghị xem lại điểm ý ba chi tiết hơn' } })
    fireEvent.click(screen.getByRole('button', { name: 'Gửi đơn phúc khảo' }))

    await waitFor(() => {
      expect(createAppealSpy).toHaveBeenCalledWith({
        ticketId: 'ticket-b',
        submissionId: 'sub-direct-3',
        reason: 'Đề nghị xem lại điểm ý ba chi tiết hơn',
      })
    })

    // 3. Missing sub-item uses its assigned question and item ids.
    fireEvent.click(screen.getAllByRole('button', { name: 'Đóng' })[0])
    fireEvent.click(detailButtons[0])
    fireEvent.click(await screen.findByRole('button', { name: 'Phúc khảo' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Phạm vi phúc khảo' }))
    fireEvent.click(await screen.findByRole('option', { name: /Câu 1 · Ý 3:/ }))
    fireEvent.change(screen.getByLabelText(/Lý do phúc khảo/i), {
      target: { value: 'Đề nghị chấm lại phần giải pháp ở ý ba' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Gửi đơn phúc khảo' }))

    await waitFor(() => {
      expect(createAppealSpy).toHaveBeenCalledWith({
        ticketId: 'ticket-a',
        submissionId: null,
        targetQuestionId: 'q-parent-1', targetItemId: 'item-3',
        reason: 'Đề nghị chấm lại phần giải pháp ở ý ba',
      })
    })

    // 4. Missing standalone question uses its assigned question id.
    fireEvent.click(screen.getAllByRole('button', { name: 'Đóng' })[0])
    fireEvent.click(detailButtons[2])
    fireEvent.click(await screen.findByRole('button', { name: 'Phúc khảo' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Phạm vi phúc khảo' }))
    fireEvent.click(await screen.findByRole('option', { name: /Câu 2:/ }))
    fireEvent.change(screen.getByLabelText(/Lý do phúc khảo/i), {
      target: { value: 'Đề nghị rà soát lại tiêu chí cấu trúc bài luận' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Gửi đơn phúc khảo' }))

    await waitFor(() => {
      expect(createAppealSpy).toHaveBeenCalledWith({
        ticketId: 'ticket-c',
        submissionId: null,
        targetQuestionId: 'q-parent-2', targetItemId: null,
        reason: 'Đề nghị rà soát lại tiêu chí cấu trúc bài luận',
      })
    })

    fireEvent.click(screen.getAllByRole('button', { name: 'Đóng' })[0])
    fireEvent.click(screen.getByRole('button', { name: /^Đơn phúc khảo/ }))
    expect(await screen.findByText('Đơn phúc khảo của tôi')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Xem đơn' })).toBeNull()
    expect(await screen.findByText(/Đề nghị rà soát lại tiêu chí cấu trúc bài luận/)).toBeInTheDocument()
  }, 15_000)
})
