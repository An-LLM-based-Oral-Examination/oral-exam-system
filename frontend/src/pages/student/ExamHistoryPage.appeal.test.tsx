import type { ComponentProps } from 'react'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { isPublishedOfficialTicket } from '@/lib/officialExamStatus'
import { OfficialExamScorecardView, StudentOfficialExamsPage } from './ExamHistoryPage'

const studentMocks = vi.hoisted(() => ({
  dashboardGet: vi.fn(),
  appealsList: vi.fn(),
  appealsCreate: vi.fn(),
  getStudentGrade: vi.fn(),
  acknowledgeGrade: vi.fn(),
}))

vi.mock('@/hooks/useAuth', () => ({
  useAuth: () => ({
    user: { id: 'stu-1', fullName: 'QA', email: 'qa@fpt.edu.vn', role: 'Student' },
  }),
}))

vi.mock('@/services/api.client', () => ({
  default: { get: studentMocks.dashboardGet },
}))

vi.mock('@/services/appeals.service', () => ({
  appealsService: {
    list: studentMocks.appealsList,
    create: studentMocks.appealsCreate,
  },
}))

vi.mock('@/services/officialExam.service', () => ({
  officialExamService: {
    getStudentGrade: studentMocks.getStudentGrade,
    acknowledgeGrade: studentMocks.acknowledgeGrade,
  },
}))

type Props = ComponentProps<typeof OfficialExamScorecardView>
const initial: Props = {
  ticket: { ticketId: 'ticket', shiftId: 'shift', courseCode: 'CSD201', courseName: 'Algorithms',
    sessionTitle: 'QA', shiftName: 'Shift', roomLab: 'Lab', examDate: '', startTime: '', endTime: '',
    seatNumber: 1, status: 'PUBLISHED', finalScore: 8, isLocked: true, studentAcknowledgementStatus: 'PENDING' },
  grade: { ticketId: 'ticket', studentCode: 'SE123456', fullName: 'QA', courseCode: 'CSD201',
    status: 'PUBLISHED', isLocked: true, totalScore: 8, publishedAt: '2026-11-14T00:00:00Z', publishedBy: 'QA',
    studentAcknowledgementStatus: 'PENDING', detailedScorecard: [], internalAppeal: {
      canAppeal: true, canAcknowledge: true, instruction: 'Có thể gửi đơn.', appealDeadlineDays: 3,
      appealDeadlineAtUtc: '2026-11-17T00:00:00Z', appealEndpoint: '/api/v1/appeals',
    } },
  appeal: undefined, appealReason: 'Xin xem xét lại', appealReasonError: '',
  focusAppeal: true,
  onChangeAppealReason: vi.fn(), onAcknowledge: vi.fn(), onCreateAppeal: vi.fn(), busy: false,
}
afterEach(() => { cleanup(); vi.useRealTimers(); vi.clearAllMocks() })
beforeEach(() => {
  studentMocks.dashboardGet.mockResolvedValue({ data: { officialExamTickets: [] } })
  studentMocks.appealsList.mockResolvedValue([])
  studentMocks.getStudentGrade.mockResolvedValue(initial.grade)
  studentMocks.acknowledgeGrade.mockResolvedValue({})
})
describe('official result appeal controls', () => {
  it('only offers a whole-paper appeal when the server restricts an absent or blank ticket', () => {
    render(<OfficialExamScorecardView {...initial} onChangeAppealScope={vi.fn()}
      grade={{ ...initial.grade, internalAppeal: { ...initial.grade.internalAppeal, wholeTicketOnly: true } }} />)
    expect(screen.getByText('Toàn bài')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Phạm vi phúc khảo' })).toBeNull()
  })
  it('keeps unpublished official tickets out of the results view', () => {
    expect(isPublishedOfficialTicket('PUBLISHED')).toBe(true)
    // Fail-closed: LOCKED without isGradesPublished or gradesPublishedAt must NOT leak results
    expect(isPublishedOfficialTicket('locked')).toBe(false)
    expect(
      isPublishedOfficialTicket('LOCKED', {
        finalScore: null,
        isLocked: false,
        isGradesPublished: false,
      }),
    ).toBe(false)
    expect(
      isPublishedOfficialTicket('LOCKED', {
        finalScore: null,
        isLocked: false,
      }),
    ).toBe(false)
    expect(
      isPublishedOfficialTicket('LOCKED', {
        finalScore: 8,
        isLocked: false,
      }),
    ).toBe(false)
    expect(
      isPublishedOfficialTicket('LOCKED', {
        gradesPublishedAt: '2026-11-14T00:00:00Z',
      }),
    ).toBe(true)
    expect(
      isPublishedOfficialTicket('LOCKED', {
        isGradesPublished: true,
      }),
    ).toBe(true)
    expect(isPublishedOfficialTicket('AI_GRADED')).toBe(false)
    expect(isPublishedOfficialTicket('SCHEDULED')).toBe(false)
  })

  it('does not lock out appeal button when client clock is skewed past deadline but server returns canAppeal=true', () => {
    vi.useFakeTimers()
    // Client laptop clock is 2 hours past deadline, while server still authorized canAppeal=true
    vi.setSystemTime(new Date('2026-11-17T02:00:00Z'))
    render(<OfficialExamScorecardView {...initial} focusAppeal={false} />)
    fireEvent.click(screen.getByRole('button', { name: 'Phúc khảo' }))
    const button = screen.getByRole('button', { name: 'Gửi đơn phúc khảo' }) as HTMLButtonElement
    expect(button.disabled).toBe(false)
    fireEvent.click(button)
    expect(initial.onCreateAppeal).toHaveBeenCalledTimes(1)
  })

  it('shows the actual deadline and disables submission exactly at expiry without reload', () => {
    vi.useFakeTimers(); vi.setSystemTime(new Date('2026-11-16T23:59:59Z'))
    render(<OfficialExamScorecardView {...initial} />)
    expect(screen.getByText(/Hạn gửi phúc khảo:/).textContent).toContain('17/11/2026')
    const button = screen.getByRole('button', { name: 'Gửi đơn phúc khảo' }) as HTMLButtonElement
    expect(button.disabled).toBe(false)
    act(() => vi.advanceTimersByTime(1000))
    expect(button.disabled).toBe(true)
    fireEvent.click(button)
    expect(initial.onCreateAppeal).not.toHaveBeenCalled()
  })
  it('blocks acknowledgement while the server reports an active appeal', () => {
    render(<OfficialExamScorecardView {...initial} focusAppeal={false} grade={{ ...initial.grade, internalAppeal: {
      ...initial.grade.internalAppeal, canAcknowledge: false, canAppeal: false,
      instruction: 'Đơn phúc khảo đang xử lý.',
    } }} />)
    const button = screen.getByRole('button', { name: 'Xác nhận điểm' }) as HTMLButtonElement
    expect(button.disabled).toBe(true)
    fireEvent.click(button)
    expect(initial.onAcknowledge).not.toHaveBeenCalled()
  })
  it('fails closed when the publication/deadline is missing', () => {
    render(<OfficialExamScorecardView {...initial} grade={{ ...initial.grade, publishedAt: null,
      internalAppeal: { ...initial.grade.internalAppeal, appealDeadlineAtUtc: null, canAcknowledge: false } }} />)
    expect((screen.getByRole('button', { name: 'Gửi đơn phúc khảo' }) as HTMLButtonElement).disabled).toBe(true)
    expect(screen.getByText(/Hạn gửi phúc khảo:/).textContent).toContain('Chưa ghi nhận')
  })
  it('does not permit appeal from an acknowledged grade even with stale permission', () => {
    render(<OfficialExamScorecardView {...initial} grade={{ ...initial.grade, studentAcknowledgementStatus: 'ACKNOWLEDGED' }} />)
    expect(screen.queryByRole('button', { name: 'Xác nhận điểm' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Gửi đơn phúc khảo' })).not.toBeInTheDocument()
  })

  it('M4-8: displays decisionNotes from Examination Officer on student appeal card', () => {
    render(
      <OfficialExamScorecardView
        {...initial}
        appeal={{
          id: 'appeal-1',
          ticketId: 'ticket',
          studentId: 'stu-1',
          studentCode: 'SE123456',
          studentName: 'QA',
          sessionId: 'session-1',
          sessionTitle: 'QA',
          submissionId: null,
          reason: 'Xin xem xét lại câu 2',
          status: 'APPROVED',
          assignedTo: 'lec-2',
          assignedToName: 'GV Độc Lập',
          reviewedBy: 'eo-1',
          reviewedByName: 'Khảo thí',
          decision: 'APPROVED',
          originalScore: 7,
          proposedScore: 8.5,
          reviewNotes: 'Biên bản GV',
          decisionNotes: 'Chấp thuận nâng điểm sau khi kiểm tra lại bản ghi.',
          createdAt: '2026-11-15T00:00:00Z',
          updatedAt: '2026-11-16T00:00:00Z',
          resolvedAt: '2026-11-16T00:00:00Z',
        }}
      />,
    )

    expect(
      screen.getByText(/Chấp thuận nâng điểm sau khi kiểm tra lại bản ghi\./),
    ).toBeInTheDocument()
  })

  it('shows expandable questions only within the selected section', () => {
    const rows = [1, 1, 2].map((sectionOrderIndex, index) => ({
      strengths: null, weaknesses: null, improvementSuggestions: null,
      questionImageUrl: null, questionImageDescription: null, studentTranscript: null, lecturerOverrideReason: null,
      questionId: 'q' + index,
      questionTitle: 'Chủ đề ' + index,
      questionContent: 'Nội dung ' + index,
      score: 8, criteriaScores: [], sectionOrderIndex, slotOrder: index + 1,
    }))
    render(<OfficialExamScorecardView {...initial} focusAppeal={false}
      grade={{ ...initial.grade, detailedScorecard: rows }} />)
    expect(screen.queryByRole('tab', { name: 'Câu 1' })).toBeNull()
    fireEvent.click(screen.getByRole('tab', { name: /Phần 2/ }))
    expect(screen.queryByRole('tablist', { name: 'Các câu trong bài thi' })).not.toBeInTheDocument()
    expect(screen.getByText(/Câu 3 · Chủ đề 2/)).toBeInTheDocument()
    expect(screen.queryByText('Nội dung 0')).not.toBeInTheDocument()
  })

  it('opens only the first question by default in a single weighted section', () => {
    render(
      <OfficialExamScorecardView
        {...initial}
        focusAppeal={false}
        ticket={{
          ...initial.ticket,
          roomLab: 'Phòng AL-R301',
        }}
        grade={{
          ...initial.grade,
          publishedBy: null,
          totalScore: 4.8,
          detailedScorecard: [
            {
              questionId: 'q-v3-1',
              questionTitle: 'SOLID Principles',
              questionContent: 'Giải thích nguyên lý Dependency Inversion.',
              questionImageUrl: null,
              questionImageDescription: null,
              score: 8,
              criteriaScores: [{ criterionName: 'Đúng trọng tâm', score: 8, maxScore: 10, comment: 'Rõ ràng' }],
              strengths: 'Trình bày mạch lạc',
              weaknesses: null,
              improvementSuggestions: null,
              studentTranscript: 'Nguyên lý phụ thuộc đảo ngược giúp tách phụ thuộc.',
              lecturerOverrideReason: null,
              sectionOrderIndex: 1,
              sectionTitle: 'Phần 1: Lý thuyết cốt lõi',
              slotOrder: 1,
              questionTypeCode: 'CONCEPT',
              questionTypeName: 'Lý thuyết',
              maxPoints: 6,
              weightedScore: 4.8,
            },
            {
              questionId: 'q-v3-2',
              questionTitle: 'Thiết kế hệ thống',
              questionContent: 'Thiết kế hệ thống phân tán chịu lỗi.',
              questionImageUrl: null,
              questionImageDescription: null,
              score: 0,
              criteriaScores: [],
              strengths: null,
              weaknesses: null,
              improvementSuggestions: null,
              studentTranscript: null,
              lecturerOverrideReason: null,
              sectionOrderIndex: 1,
              sectionTitle: 'Phần 1: Lý thuyết cốt lõi',
              slotOrder: 2,
              questionTypeCode: 'DESIGN',
              questionTypeName: 'Thiết kế',
              maxPoints: 4,
              weightedScore: 0,
            },
          ],
        }}
      />,
    )

    expect(screen.queryByText('Người công bố:')).not.toBeInTheDocument()
    expect(screen.getByText(/Phòng AL-R301/)).toBeInTheDocument()
    expect(screen.queryByText(/Phòng Phòng/)).not.toBeInTheDocument()
    expect(screen.queryByRole('tablist', { name: 'Các phần của bài thi' })).not.toBeInTheDocument()
    expect(screen.queryByText(/Phần 1:\s*Phần 1:/)).not.toBeInTheDocument()
    expect(screen.queryByText('Tổng điểm quy đổi theo trọng số đề thi')).not.toBeInTheDocument()
    expect(screen.queryByRole('tab', { name: 'Câu 1' })).toBeNull()
    expect(screen.queryByRole('tab', { name: 'Câu 2' })).toBeNull()
    const first = screen.getByText(/Câu 1 · SOLID Principles/).closest('details')
    const criteria = screen.getByText('Tiêu chí chấm')
    const panel = criteria.closest('details')
    expect(panel).not.toHaveAttribute('open')
    fireEvent.click(criteria)
    expect(panel).toHaveAttribute('open')
    expect(first).toHaveAttribute('open')
    fireEvent.click(criteria)
    expect(panel).not.toHaveAttribute('open')
    const second = screen.getByText(/Câu 2 · Thiết kế hệ thống/)
    expect(first).toHaveAttribute('open')
    expect(second.closest('details')).not.toHaveAttribute('open')
    fireEvent.click(second)
    expect(second.closest('details')).toHaveAttribute('open')
    expect(first).toHaveAttribute('open')
  })

  it('disables appeal textarea and scope selector when cannot appeal and displays multiple appeals', () => {
    const appealBase = {
      ticketId: 'ticket',
      studentId: 'stu-1',
      studentCode: 'SE123456',
      studentName: 'QA',
      sessionId: 'session-1',
      sessionTitle: 'QA',
      submissionId: null,
      assignedTo: null,
      assignedToName: '',
      reviewedBy: null,
      reviewedByName: '',
      decision: null,
      originalScore: 7,
      proposedScore: null,
      reviewNotes: null,
      decisionNotes: null,
      createdAt: '2026-11-15T00:00:00Z',
      updatedAt: '2026-11-15T00:00:00Z',
      resolvedAt: null,
    }

    const { rerender } = render(
      <OfficialExamScorecardView
        {...initial}
        grade={{
          ...initial.grade,
          detailedScorecard: [
            {
              questionId: 'q-scope-1',
              questionTitle: 'Câu 1',
              questionContent: 'Nội dung câu 1',
              questionImageUrl: null,
              questionImageDescription: null,
              score: 6,
              criteriaScores: [],
              strengths: null,
              weaknesses: null,
              improvementSuggestions: null,
              studentTranscript: 'Trả lời câu 1',
              lecturerOverrideReason: null,
            },
          ],
          internalAppeal: {
            ...initial.grade.internalAppeal,
            canAppeal: false,
            instruction: 'Đã hết hạn gửi đơn phúc khảo.',
          },
        }}
        appeals={[]}
        appealScope="whole"
        onChangeAppealScope={vi.fn()}
      />,
    )

    expect(screen.queryByLabelText(/Lý do phúc khảo/i)).not.toBeInTheDocument()
    expect(screen.queryByLabelText(/Phạm vi phúc khảo/i)).not.toBeInTheDocument()
    expect(screen.getByText('Đã hết hạn gửi đơn phúc khảo.')).toBeInTheDocument()

    rerender(
      <OfficialExamScorecardView
        {...initial}
        appeals={[
          { ...appealBase, id: 'appeal-a', status: 'REJECTED', reason: 'Đơn phúc khảo lần 1' },
          { ...appealBase, id: 'appeal-b', status: 'APPROVED', reason: 'Đơn phúc khảo lần 2', proposedScore: 8.5 },
        ]}
      />,
    )

    expect(screen.getByText(/Đơn phúc khảo lần 1/)).toBeInTheDocument()
    expect(screen.getByText(/Đơn phúc khảo lần 2/)).toBeInTheDocument()
  })

  it('R2.1: falls back to reviewNotes on scorecard and appeals modal when decisionNotes is null', async () => {
    const appealWithReviewNotesOnly = {
      id: 'appeal-r21-1',
      ticketId: 'ticket',
      studentId: 'stu-1',
      studentCode: 'SE123456',
      studentName: 'QA',
      sessionId: 'session-1',
      sessionTitle: 'Kỳ thi CSD201',
      submissionId: null,
      reason: 'Xin xem lại điểm phần thiết kế.',
      status: 'APPROVED',
      assignedTo: 'lec-2',
      assignedToName: 'GV Độc Lập',
      reviewedBy: 'lec-2',
      reviewedByName: 'GV Độc Lập',
      decision: 'APPROVED',
      originalScore: 6.5,
      proposedScore: 8.0,
      reviewNotes: 'Biên bản chấm lại của giảng viên khi decisionNotes null.',
      decisionNotes: null,
      createdAt: '2026-11-15T00:00:00Z',
      updatedAt: '2026-11-16T00:00:00Z',
      resolvedAt: '2026-11-16T00:00:00Z',
    }

    const { unmount } = render(
      <OfficialExamScorecardView {...initial} appeal={appealWithReviewNotesOnly} />,
    )
    expect(
      screen.getByText(/Biên bản chấm lại của giảng viên khi decisionNotes null\./),
    ).toBeInTheDocument()
    unmount()

    studentMocks.dashboardGet.mockResolvedValue({
      data: {
        officialExamTickets: [
          {
            ticketId: 'ticket',
            shiftId: 'shift',
            courseCode: 'CSD201',
            courseName: 'Algorithms',
            sessionTitle: 'Kỳ thi CSD201',
            shiftName: 'Ca 1',
            roomLab: 'Lab 1',
            examDate: '2026-11-14',
            startTime: '2026-11-14T01:00:00Z',
            endTime: '2026-11-14T02:00:00Z',
            seatNumber: 1,
            status: 'PUBLISHED',
            finalScore: 8,
            isLocked: true,
            gradesPublishedAt: '2026-11-14T00:00:00Z',
            studentAcknowledgementStatus: 'PENDING',
          },
        ],
      },
    })
    studentMocks.appealsList.mockResolvedValue([appealWithReviewNotesOnly])

    render(
      <MemoryRouter>
        <StudentOfficialExamsPage />
      </MemoryRouter>,
    )

    const openAppealsBtn = await screen.findByRole('button', { name: /Đơn phúc khảo/ })
    fireEvent.click(openAppealsBtn)
    const appealsDialog = await screen.findByRole('dialog', { name: 'Đơn phúc khảo của tôi' })
    expect(
      await within(appealsDialog).findByText(/Biên bản chấm lại của giảng viên khi decisionNotes null\./),
    ).toBeInTheDocument()
  })

  it('R2.2: keeps Xác nhận điểm and Phúc khảo form available when only CANCELLED appeals exist, and renders Đã hủy', async () => {
    const cancelledAppeal = {
      id: 'appeal-cancelled-1',
      ticketId: 'ticket',
      studentId: 'stu-1',
      studentCode: 'SE123456',
      studentName: 'QA',
      sessionId: 'session-1',
      sessionTitle: 'Kỳ thi CSD201',
      submissionId: null,
      reason: 'Đơn cũ đã hủy.',
      status: 'CANCELLED',
      assignedTo: null,
      assignedToName: '',
      reviewedBy: null,
      reviewedByName: null,
      decision: null,
      originalScore: 8,
      proposedScore: null,
      reviewNotes: null,
      decisionNotes: null,
      createdAt: '2026-11-15T00:00:00Z',
      updatedAt: '2026-11-15T01:00:00Z',
      resolvedAt: null,
    }

    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-11-15T12:00:00Z'))

    const { unmount } = render(
      <OfficialExamScorecardView
        {...initial}
        focusAppeal={false}
        appeals={[cancelledAppeal]}
      />,
    )

    expect(screen.getByText('Đã hủy')).toBeInTheDocument()
    const ackBtn = screen.getByRole('button', { name: 'Xác nhận điểm' }) as HTMLButtonElement
    expect(ackBtn).toBeEnabled()
    fireEvent.click(ackBtn)
    expect(initial.onAcknowledge).toHaveBeenCalledTimes(1)

    fireEvent.click(screen.getByRole('button', { name: 'Phúc khảo' }))
    const submitAppealBtn = screen.getByRole('button', { name: 'Gửi đơn phúc khảo' }) as HTMLButtonElement
    expect(submitAppealBtn).toBeEnabled()
    fireEvent.click(submitAppealBtn)
    expect(initial.onCreateAppeal).toHaveBeenCalledTimes(1)
    unmount()
    vi.useRealTimers()

    studentMocks.dashboardGet.mockResolvedValue({
      data: {
        officialExamTickets: [
          {
            ticketId: 'ticket',
            shiftId: 'shift',
            courseCode: 'CSD201',
            courseName: 'Algorithms',
            sessionTitle: 'Kỳ thi CSD201',
            shiftName: 'Ca 1',
            roomLab: 'Lab 1',
            examDate: '2026-11-14',
            startTime: '2026-11-14T01:00:00Z',
            endTime: '2026-11-14T02:00:00Z',
            seatNumber: 1,
            status: 'PUBLISHED',
            finalScore: 8,
            isLocked: true,
            gradesPublishedAt: '2026-11-14T00:00:00Z',
            studentAcknowledgementStatus: 'PENDING',
          },
        ],
      },
    })
    studentMocks.appealsList.mockResolvedValue([cancelledAppeal])
    studentMocks.getStudentGrade.mockResolvedValue(initial.grade)

    render(
      <MemoryRouter>
        <StudentOfficialExamsPage />
      </MemoryRouter>,
    )

    const tabs = await screen.findAllByRole('tab')
    expect(tabs[0]).toHaveTextContent('Sắp tới')
    expect(tabs[0]).toHaveAttribute('aria-selected', 'true')
    expect(tabs.at(-1)).toHaveTextContent('Tất cả')
    fireEvent.click(await screen.findByRole('tab', { name: /Đã có điểm/ }))
    await waitFor(() => expect(screen.getByText('Đã hủy đơn phúc khảo')).toBeInTheDocument())
    fireEvent.click(await screen.findByRole('button', { name: /Xem chi tiết/ }))
    const detailDialog = await screen.findByRole('dialog', { name: 'Chi tiết thi chính thức' })
    expect(within(detailDialog).getByText('Đã hủy')).toBeInTheDocument()
    expect(within(detailDialog).getByRole('button', { name: 'Xác nhận điểm' })).toBeEnabled()
    expect(within(detailDialog).getByRole('button', { name: 'Phúc khảo' })).toBeEnabled()
  })

  it('D8: submitting a second per-question appeal sends effectiveAppealScope (not stale whole) and disables resolved Approved/Rejected scopes', async () => {
    const nowSpy = vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-11-15T12:00:00Z'))
    try {
      const scorecard = [
        {
          submissionId: 'sub-1',
          questionId: 'q-1',
          questionTitle: 'Câu hỏi 1',
          questionContent: 'Nội dung câu 1',
          questionImageUrl: null,
          questionImageDescription: null,
          score: 6.5,
          criteriaScores: [],
          strengths: null,
          weaknesses: null,
          improvementSuggestions: null,
          studentTranscript: 'Trả lời 1',
          lecturerOverrideReason: null,
        },
        {
          submissionId: 'sub-2',
          questionId: 'q-2',
          questionTitle: 'Câu hỏi 2',
          questionContent: 'Nội dung câu 2',
          questionImageUrl: null,
          questionImageDescription: null,
          score: 7.0,
          criteriaScores: [],
          strengths: null,
          weaknesses: null,
          improvementSuggestions: null,
          studentTranscript: 'Trả lời 2',
          lecturerOverrideReason: null,
        },
        {
          submissionId: 'sub-3',
          questionId: 'q-3',
          questionTitle: 'Câu hỏi 3',
          questionContent: 'Nội dung câu 3',
          questionImageUrl: null,
          questionImageDescription: null,
          score: 5.5,
          criteriaScores: [],
          strengths: null,
          weaknesses: null,
          improvementSuggestions: null,
          studentTranscript: 'Trả lời 3',
          lecturerOverrideReason: null,
        },
      ]

      const resolvedApprovedQ1 = {
        id: 'appeal-approved-q1',
        ticketId: 'ticket-d8',
        studentId: 'stu-1',
        studentCode: 'SE123456',
        studentName: 'QA',
        sessionId: 'session-1',
        sessionTitle: 'Kỳ thi CSD201',
        submissionId: 'sub-1',
        targetQuestionId: 'q-1',
        reason: 'Phúc khảo câu 1 lần trước.',
        status: 'APPROVED',
        assignedTo: 'lec-2',
        assignedToName: 'GV 2',
        reviewedBy: 'lec-2',
        reviewedByName: 'GV 2',
        decision: 'APPROVED',
        originalScore: 6.5,
        proposedScore: 7.5,
        reviewNotes: 'Nâng điểm câu 1.',
        decisionNotes: null,
        createdAt: '2026-11-14T05:00:00Z',
        updatedAt: '2026-11-14T08:00:00Z',
        resolvedAt: '2026-11-14T08:00:00Z',
      }

      const resolvedRejectedQ2 = {
        id: 'appeal-rejected-q2',
        ticketId: 'ticket-d8',
        studentId: 'stu-1',
        studentCode: 'SE123456',
        studentName: 'QA',
        sessionId: 'session-1',
        sessionTitle: 'Kỳ thi CSD201',
        submissionId: null,
        targetQuestionId: 'q-2',
        targetItemId: null,
        reason: 'Phúc khảo câu 2 lần trước.',
        status: 'REJECTED',
        assignedTo: 'lec-2',
        assignedToName: 'GV 2',
        reviewedBy: 'lec-2',
        reviewedByName: 'GV 2',
        decision: 'REJECTED',
        originalScore: 7.0,
        proposedScore: 7.0,
        reviewNotes: 'Giữ nguyên điểm câu 2.',
        decisionNotes: null,
        createdAt: '2026-11-14T09:00:00Z',
        updatedAt: '2026-11-14T11:00:00Z',
        resolvedAt: '2026-11-14T11:00:00Z',
      }

      // 1) Unit test: OfficialExamScorecardView with focusAppeal=true and stale appealScope="whole"
      const onCreateAppeal = vi.fn()
      const { unmount } = render(
        <OfficialExamScorecardView
          {...initial}
          ticket={{ ...initial.ticket, ticketId: 'ticket-d8' }}
          grade={{
            ...initial.grade,
            ticketId: 'ticket-d8',
            detailedScorecard: scorecard,
          }}
          appeals={[resolvedApprovedQ1, resolvedRejectedQ2]}
          focusAppeal
          appealScope="whole"
          onChangeAppealScope={vi.fn()}
          onCreateAppeal={onCreateAppeal}
        />,
      )

      const unitDialog = screen.getByRole('dialog', { name: 'Gửi đơn phúc khảo' })
      fireEvent.click(within(unitDialog).getByRole('button', { name: 'Phạm vi phúc khảo' }))
      const unitListbox = await screen.findByRole('listbox', { name: 'Phạm vi phúc khảo' })
      expect(within(unitListbox).queryByText('Toàn bộ bài thi')).not.toBeInTheDocument()
      expect(within(unitListbox).getByRole('option', { name: /Câu 1: Câu hỏi 1/i })).toBeDisabled()
      expect(within(unitListbox).getByRole('option', { name: /Câu 2: Câu hỏi 2/i })).toBeDisabled()
      expect(within(unitListbox).getByRole('option', { name: /Câu 3: Câu hỏi 3/i })).toBeEnabled()

      fireEvent.click(within(unitDialog).getByRole('button', { name: 'Gửi đơn phúc khảo' }))
      expect(onCreateAppeal).toHaveBeenCalledWith('sub:sub-3')
      unmount()

      // 2) Full page flow: StudentOfficialExamsPage sends submissionId='sub-3' instead of null/'whole'
      studentMocks.dashboardGet.mockResolvedValue({
        data: {
          officialExamTickets: [
            {
              ticketId: 'ticket-d8',
              shiftId: 'shift',
              courseCode: 'CSD201',
              courseName: 'Algorithms',
              sessionTitle: 'Kỳ thi CSD201',
              shiftName: 'Ca 1',
              roomLab: 'Lab 1',
              examDate: '2026-11-14',
              startTime: '2026-11-14T01:00:00Z',
              endTime: '2026-11-14T02:00:00Z',
              seatNumber: 1,
              status: 'PUBLISHED',
              finalScore: 6.8,
              isLocked: true,
              gradesPublishedAt: '2026-11-14T00:00:00Z',
              studentAcknowledgementStatus: 'PENDING',
            },
          ],
        },
      })
      studentMocks.appealsList.mockResolvedValue([resolvedApprovedQ1, resolvedRejectedQ2])
      studentMocks.getStudentGrade.mockResolvedValue({
        ...initial.grade,
        ticketId: 'ticket-d8',
        detailedScorecard: scorecard,
      })
      studentMocks.appealsCreate.mockResolvedValue({
        ...resolvedApprovedQ1,
        id: 'appeal-q3',
        submissionId: 'sub-3',
        targetQuestionId: 'q-3',
        reason: 'Xin phúc khảo lại câu hỏi 3 vì đã trình bày đủ ý.',
        status: 'SUBMITTED_TO_EXAM_OFFICE',
        decision: null,
        proposedScore: null,
        resolvedAt: null,
      })

      render(
        <MemoryRouter>
          <StudentOfficialExamsPage />
        </MemoryRouter>,
      )

      fireEvent.click(await screen.findByRole('tab', { name: /Đã có điểm/ }))
      fireEvent.click(await screen.findByRole('button', { name: /Xem chi tiết/ }))
      const detailDialog = await screen.findByRole('dialog', { name: 'Chi tiết thi chính thức' })
      fireEvent.click(within(detailDialog).getByRole('button', { name: 'Phúc khảo câu khác' }))

      const appealDialog = await screen.findByRole('dialog', { name: 'Gửi đơn phúc khảo' })
      fireEvent.change(within(appealDialog).getByLabelText('Lý do phúc khảo'), {
        target: { value: 'Xin phúc khảo lại câu hỏi 3 vì đã trình bày đủ ý.' },
      })
      fireEvent.click(within(appealDialog).getByRole('button', { name: 'Gửi đơn phúc khảo' }))

      await waitFor(() =>
        expect(studentMocks.appealsCreate).toHaveBeenCalledWith({
          ticketId: 'ticket-d8',
          submissionId: 'sub-3',
          reason: 'Xin phúc khảo lại câu hỏi 3 vì đã trình bày đủ ý.',
        }),
      )
    } finally {
      nowSpy.mockRestore()
    }
  })
})
