import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { StudentOfficialExamsPage } from '../ExamHistoryPage'
import type { InClassShift } from '@/types/inClassShift.types'

const mocks = vi.hoisted(() => ({
  getStudentHistory: vi.fn(),
  getMockHistory: vi.fn(),
  listStudentShifts: vi.fn(),
  listStudentResults: vi.fn(),
  apiGet: vi.fn(),
  appealsList: vi.fn(),
}))

vi.mock('@/hooks/useAuth', () => ({
  useAuth: () => ({
    user: {
      id: 'student-1',
      role: 'student',
      fullName: 'Nguyễn Văn Sinh Viên',
    },
  }),
}))

vi.mock('@/services/practice.service', () => ({
  practiceService: {
    getStudentHistory: mocks.getStudentHistory,
    getSession: vi.fn(),
  },
}))

vi.mock('@/services/mockExam.service', () => ({
  mockExamService: {
    getHistory: mocks.getMockHistory,
    getHistoryDetail: vi.fn(),
  },
}))

vi.mock('@/services/inClassShift.service', () => ({
  inClassShiftService: {
    listStudentShifts: mocks.listStudentShifts,
    listStudentResults: mocks.listStudentResults,
  },
}))

vi.mock('@/services/api.client', () => ({
  default: {
    get: mocks.apiGet,
  },
  apiClient: {
    get: mocks.apiGet,
  },
}))

vi.mock('@/services/appeals.service', () => ({
  appealsService: {
    list: mocks.appealsList,
    create: vi.fn(),
  },
}))

function makeShift(overrides: Partial<InClassShift>): InClassShift {
  return {
    id: 'shift-default',
    classId: 'cls-1',
    className: 'SE1801',
    courseCode: 'PRN231',
    courseName: 'Back-End .NET',
    title: 'Kiểm tra tiến độ 1',
    description: '',
    status: 'CLOSED',
    isLocked: false,
    startTime: '2026-11-18T07:00:00Z',
    endTime: '2026-11-18T08:00:00Z',
    durationMinutes: 60,
    examDurationMinutes: 15,
    questionCount: 2,
    hasFollowUp: true,
    maxFollowUpQuestions: 1,
    isAutoPublishGrades: false,
    questionPoolMode: 'SELECTED_CLOS',
    selectedDifficulties: ['easy', 'medium'],
    selectedCloIds: ['clo-1'],
    passwordRotationSeconds: 300,
    gracePeriodSeconds: 60,
    joinedCount: 20,
    submittedCount: 20,
    createdAt: '2026-11-18T06:30:00Z',
    myParticipationStatus: 'GRADED',
    myJoinedAt: '2026-11-18T07:05:00Z',
    myRemainingSeconds: 0,
    myFinalScore: null,
    ...overrides,
  }
}

describe('Thi chính thức', () => {
  beforeEach(() => {
    mocks.getStudentHistory.mockResolvedValue([])
    mocks.getMockHistory.mockResolvedValue({
      items: [],
      pageIndex: 1,
      pageSize: 50,
      totalCount: 0,
      totalPages: 0,
    })
    mocks.apiGet.mockResolvedValue({ data: { officialExamTickets: [] } })
    mocks.appealsList.mockResolvedValue([])
  })

  afterEach(() => {
    cleanup()
    vi.clearAllMocks()
  })

  it('excludes in-class history and unpublished official grades, with no details for an unfinished mock exam', async () => {
    mocks.appealsList.mockResolvedValue([
      { id: 'appeal-unpub', ticketId: 'tick-unpub', status: 'ASSIGNED_TO_LECTURER' },
    ])
    mocks.getMockHistory.mockResolvedValue({
      items: [
        {
          sessionId: 'mock-live-1',
          courseId: 'c1',
          courseCode: 'SWT301',
          courseName: 'Software Testing',
          startedAt: '2026-11-29T08:00:00Z',
          durationMinutes: 20,
          totalScore: null,
          status: 'IN_PROGRESS',
          answeredQuestions: 1,
          totalQuestions: 5,
        },
      ],
      pageIndex: 1,
      pageSize: 50,
      totalCount: 1,
      totalPages: 1,
    })
    mocks.listStudentShifts.mockResolvedValue([
      makeShift({
        id: 'shift-unfinalized',
        title: 'Ca lab chưa chốt',
        status: 'CLOSED',
        isLocked: false,
        myFinalScore: null,
      }),
    ])
    mocks.apiGet.mockResolvedValue({
      data: {
        officialExamTickets: [
          {
            ticketId: 'tick-unpub',
            shiftId: 's-1',
            courseCode: 'PRN231',
            courseName: 'Web API',
            sessionTitle: 'Kỳ thi FE',
            shiftName: 'Ca 1',
            roomLab: 'P101',
            examDate: '2026-11-29',
            startTime: '08:00',
            endTime: '09:00',
            seatNumber: 1,
            status: 'AUDITED',
            finalScore: 8.5,
            isLocked: false,
            studentAcknowledgementStatus: 'NONE',
          },
        ],
      },
    })

    render(
      <MemoryRouter initialEntries={['/exam']}>
        <StudentOfficialExamsPage />
      </MemoryRouter>,
    )

    fireEvent.click(await screen.findByRole('tab', { name: /Tất cả/ }))
    expect(await screen.findByText('Web API')).toBeInTheDocument()
    expect(mocks.listStudentShifts).not.toHaveBeenCalled()
    expect(screen.queryByText('Ca lab chưa chốt')).not.toBeInTheDocument()
    expect(screen.queryByText('Phúc khảo đang xử lý')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Xem câu hỏi & nhận xét/i })).not.toBeInTheDocument()
  })

  it('shows the scorecard action and appeal badge only for the published locked ticket', async () => {
    mocks.listStudentShifts.mockResolvedValue([])
    mocks.appealsList.mockResolvedValue([
      'tick-blur-flag',
      'tick-blur-legacy',
      'tick-published-locked',
    ].map((ticketId) => ({
      id: `appeal-${ticketId}`,
      ticketId,
      status: 'ASSIGNED_TO_LECTURER',
      createdAt: '2026-11-29T16:00:00Z',
    })))
    mocks.apiGet.mockResolvedValue({
      data: {
        officialExamTickets: [
          {
            ticketId: 'tick-blur-flag',
            shiftId: 's-1',
            courseCode: 'PRN231',
            courseName: 'Blur Locked With Flag',
            sessionTitle: 'Kỳ thi FE',
            shiftName: 'Ca 1',
            roomLab: 'P101',
            examDate: '2026-11-29',
            startTime: '08:00',
            endTime: '09:00',
            seatNumber: 1,
            status: 'LOCKED',
            finalScore: null,
            isLocked: false,
            isGradesPublished: false,
            gradesPublishedAt: null,
            studentAcknowledgementStatus: 'PENDING',
          },
          {
            ticketId: 'tick-blur-legacy',
            shiftId: 's-2',
            courseCode: 'SWT301',
            courseName: 'Blur Locked Without Flag',
            sessionTitle: 'Kỳ thi FE',
            shiftName: 'Ca 2',
            roomLab: 'P102',
            examDate: '2026-11-29',
            startTime: '10:00',
            endTime: '11:00',
            seatNumber: 2,
            status: 'LOCKED',
            finalScore: null,
            isLocked: false,
            studentAcknowledgementStatus: 'PENDING',
          },
          {
            ticketId: 'tick-published-locked',
            shiftId: 's-3',
            courseCode: 'SWD392',
            courseName: 'Published Locked Exam',
            sessionTitle: 'Kỳ thi FE',
            shiftName: 'Ca 3',
            roomLab: 'P103',
            examDate: '2026-11-29',
            startTime: '13:00',
            endTime: '14:00',
            seatNumber: 3,
            status: 'LOCKED',
            finalScore: 8.5,
            isLocked: true,
            isGradesPublished: true,
            gradesPublishedAt: '2026-11-29T15:00:00Z',
            studentAcknowledgementStatus: 'PENDING',
          },
        ],
      },
    })

    render(
      <MemoryRouter initialEntries={['/exam']}>
        <StudentOfficialExamsPage />
      </MemoryRouter>,
    )

    fireEvent.click(await screen.findByRole('tab', { name: /Tất cả/ }))
    expect(await screen.findByText('Published Locked Exam')).toBeInTheDocument()
    expect(screen.getByText('Blur Locked With Flag')).toBeInTheDocument()
    expect(screen.getByText('Blur Locked Without Flag')).toBeInTheDocument()
    expect(screen.getAllByRole('button', { name: /Xem chi tiết/i })).toHaveLength(1)
    const appealBadge = screen.getByText('Phúc khảo đang xử lý')
    expect(appealBadge.closest('li')).toContainElement(screen.getByText('Published Locked Exam'))
  })

  it('keeps unpublished locked results private', async () => {
    mocks.listStudentShifts.mockResolvedValue([])
    mocks.apiGet.mockResolvedValue({
      data: {
        officialExamTickets: [
          {
            ticketId: 'tick-blur-only',
            shiftId: 's-1',
            courseCode: 'PRN231',
            courseName: 'Unpublished Blur Ticket',
            sessionTitle: 'Kỳ thi FE',
            shiftName: 'Ca 1',
            roomLab: 'P101',
            examDate: '2026-11-29',
            startTime: '08:00',
            endTime: '09:00',
            seatNumber: 1,
            status: 'LOCKED',
            finalScore: null,
            isLocked: false,
            isGradesPublished: false,
            studentAcknowledgementStatus: 'PENDING',
          },
        ],
      },
    })

    render(
      <MemoryRouter initialEntries={['/exam']}>
        <StudentOfficialExamsPage />
      </MemoryRouter>,
    )

    fireEvent.click(await screen.findByRole('tab', { name: /Tất cả/ }))
    expect(await screen.findByText('Unpublished Blur Ticket')).toBeInTheDocument()
    expect(screen.queryByText('Đã công bố điểm')).toBeNull()
  })
})
