import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ShiftOverviewPanel } from '../ShiftOverviewPanel'
import { ExaminationOfficerDashboardPage } from '@/pages/examination-officer/ExaminationOfficerDashboardPage'
import { StudentOfficialExamsPage } from '@/pages/student/ExamHistoryPage'
import { officialExamService } from '@/services/officialExam.service'
import { appealsService } from '@/services/appeals.service'
import { deadLetterQueueService } from '@/services/deadLetterQueue.service'
import { studentOverviewService } from '@/services/studentOverview.service'
import apiClient from '@/services/api.client'
import type { ShiftOverview } from '@/types/officialExam.types'

vi.mock('@/hooks/useAuth', () => ({
  useAuth: () => ({
    user: { id: 'user-1', fullName: 'Tester', role: 'Student', email: 'test@fpt.edu.vn' },
  }),
}))

vi.mock('@/services/officialExam.service', () => ({
  officialExamService: {
    getSessions: vi.fn(),
    getShifts: vi.fn(),
    getStudentGrade: vi.fn(),
    acknowledgeGrade: vi.fn(),
  },
}))

vi.mock('@/services/appeals.service', () => ({
  appealsService: {
    list: vi.fn(),
    create: vi.fn(),
  },
}))

vi.mock('@/services/deadLetterQueue.service', () => ({
  deadLetterQueueService: {
    listForExaminationOfficer: vi.fn(),
  },
}))

vi.mock('@/services/api.client', () => ({
  default: {
    get: vi.fn(),
  },
}))

describe('Wave 2: No-answer distinction, expired shift urgency, and student status sync', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('ShiftOverviewPanel distinguishes Không làm câu nào (0.00đ) from Vắng thi & Đình chỉ, filters it, and formats system auto-close log', async () => {
    const user = userEvent.setup()
    const overview: ShiftOverview = {
      shiftId: 'shift-1',
      sessionId: 'ses-1',
      semesterCode: 'FA26',
      semesterName: 'Fall 2026',
      courseId: 'course-1',
      courseCode: 'SWD392',
      courseName: 'Architecture',
      examAttemptType: 'FE',
      shiftName: 'Ca 1',
      roomLab: 'P101',
      maxSeats: 24,
      startTime: '2026-12-10T01:00:00Z',
      endTime: '2026-12-10T02:00:00Z',
      status: 'completed',
      isExamPublished: true,
      publishedAt: '2026-12-10T01:00:00Z',
      isGradesPublished: false,
      gradesPublishedAt: null,
      certificateHash: null,
      proctorUserId: 'p1',
      proctorName: 'Proctor A',
      proctorEmail: 'p@fpt.edu.vn',
      examinerUserId: 'e1',
      examinerName: 'Examiner B',
      examinerEmail: 'e@fpt.edu.vn',
      examOfficerName: 'Officer C',
      summary: {
        totalTickets: 3,
        scheduledCount: 0,
        inProgressCount: 0,
        submittedCount: 0,
        aiGradedCount: 1,
        auditedCount: 0,
        violationLockedCount: 0,
        finalizedCount: 2,
        publishedCount: 0,
        absentCount: 1,
        suspendedCount: 1,
        noAnswerCount: 1,
        canReassignStaff: true,
        canMarkAbsent: false,
        canFinalizeGrading: true,
        canPublishGrades: false,
      },
      students: [
        {
          ticketId: 't-no-answer',
          studentId: 's1',
          studentCode: 'SE180001',
          fullName: 'SV Không Làm Bài',
          seatNumber: 1,
          status: 'AI_GRADED',
          isLocked: false,
          isViolationLocked: false,
          isSuspended: false,
          isAbsent: false,
          hasNoAnswers: true,
          answeredSubmissionCount: 0,
          examSetCode: 'SET-1',
          deviceId: 'BYOD-1',
          deviceUnlockCount: 0,
          violationCount: 0,
          aiScore: 0,
          finalScore: 0,
          auditedByName: null,
          overrideReason: null,
          submittedAt: '2026-12-10T02:00:00Z',
          gradesPublishedAt: null,
        },
        {
          ticketId: 't-absent',
          studentId: 's2',
          studentCode: 'SE180002',
          fullName: 'SV Vắng Mặt',
          seatNumber: 2,
          status: 'LOCKED',
          isLocked: true,
          isViolationLocked: false,
          isSuspended: false,
          isAbsent: true,
          hasNoAnswers: false,
          answeredSubmissionCount: 0,
          examSetCode: 'SET-2',
          deviceId: null,
          deviceUnlockCount: 0,
          violationCount: 0,
          aiScore: 0,
          finalScore: 0,
          auditedByName: 'Examiner B',
          overrideReason: '[ABSENT] Vắng thi',
          submittedAt: null,
          gradesPublishedAt: null,
        },
        {
          ticketId: 't-suspended',
          studentId: 's3',
          studentCode: 'SE180003',
          fullName: 'SV Đình Chỉ',
          seatNumber: 3,
          status: 'LOCKED',
          isLocked: true,
          isViolationLocked: false,
          isSuspended: true,
          isAbsent: false,
          hasNoAnswers: false,
          answeredSubmissionCount: 0,
          examSetCode: 'SET-3',
          deviceId: 'BYOD-3',
          deviceUnlockCount: 0,
          violationCount: 3,
          aiScore: 0,
          finalScore: 0,
          auditedByName: 'Officer C',
          overrideReason: '[SUSPENDED] Gian lận',
          submittedAt: null,
          gradesPublishedAt: null,
        },
      ],
      recentAuditLogs: [
        {
          id: 'log-1',
          action: 'OFFICIAL_EXAM_SHIFT_AUTO_CLOSED',
          actorName: '',
          detail: 'Tự nộp 1 bài',
          createdAt: '2026-12-10T02:02:01Z',
        },
      ],
    }

    render(<ShiftOverviewPanel overview={overview} />)

    expect(screen.getByText('Không làm câu nào (0.00đ)')).toBeInTheDocument()
    expect(screen.getByText('Vắng thi (0.00đ)')).toBeInTheDocument()
    expect(screen.getByText('Đình chỉ (0.00đ)')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: /Không làm câu nào \(1\)/i }))
    expect(screen.getByText('SE180001')).toBeInTheDocument()
    expect(screen.queryByText('SE180002')).not.toBeInTheDocument()
    expect(screen.queryByText('SE180003')).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: /Nhật ký tác động ca thi/i }))
    expect(screen.getByText(/Hệ thống tự động kết thúc ca hết giờ/i)).toBeInTheDocument()
    expect(screen.getByText('· Hệ thống tự động')).toBeInTheDocument()
  })

  it('ExaminationOfficerDashboardPage surfaces expired in_progress shifts in the urgent action queue', async () => {
    const pastStart = new Date(Date.now() - 2 * 60 * 60_000).toISOString()
    const pastEnd = new Date(Date.now() - 10 * 60_000).toISOString()

    vi.mocked(officialExamService.getSessions).mockResolvedValue([
      {
        id: 'ses-1',
        courseId: 'c1',
        courseCode: 'SWD392',
        courseName: 'Architecture',
        title: 'FE SWD392',
        examDate: '2026-12-11',
        hasFollowUp: false,
        maxFollowUpQuestions: 0,
        examInputMode: 'VoiceOnly',
        transcriptBufferSeconds: 60,
        status: 'scheduled',
      },
    ])
    vi.mocked(officialExamService.getShifts).mockResolvedValue([
      {
        id: 'shift-expired',
        sessionId: 'ses-1',
        shiftName: 'Ca quá giờ',
        roomLab: 'P301',
        startTime: pastStart,
        endTime: pastEnd,
        proctorUserId: 'p1',
        examinerUserId: 'e1',
        examinerName: 'Examiner',
        proctorName: 'Proctor',
        status: 'in_progress',
        isExamPublished: true,
        isGradesPublished: false,
        maxSeats: 24,
        assignedTicketsCount: 5,
        remainingSeats: 19,
      },
    ])
    vi.mocked(appealsService.list).mockResolvedValue([])
    vi.mocked(deadLetterQueueService.listForExaminationOfficer).mockResolvedValue([])

    render(
      <MemoryRouter>
        <ExaminationOfficerDashboardPage />
      </MemoryRouter>,
    )

    await waitFor(() => {
      expect(screen.getByText('Hết giờ · Chờ chốt ca')).toBeInTheDocument()
    })
    const closeLink = screen.getByRole('link', { name: /Chốt ca ngay/i })
    expect(closeLink).toHaveAttribute('href', '/examination-officer/monitor/shift-expired')
  })

  it('StudentOfficialExamsPage never shows Đang diễn ra after submission, early shift close, or cancellation', async () => {
    const now = Date.now()
    const startIso = new Date(now - 20 * 60_000).toISOString()
    const futureEndIso = new Date(now + 40 * 60_000).toISOString()

    vi.mocked(apiClient.get).mockResolvedValue({
      data: {
        officialExamTickets: [
          {
            ticketId: 't-submitted-early',
            shiftId: 'sh-1',
            courseCode: 'SWD392',
            courseName: 'Architecture',
            sessionTitle: 'FE SWD392 Submitted Early',
            shiftName: 'Ca 1',
            roomLab: 'P101',
            examDate: '2026-12-11',
            startTime: startIso,
            endTime: futureEndIso,
            seatNumber: 1,
            status: 'SUBMITTED',
            shiftStatus: 'in_progress',
            submittedAt: new Date(now - 5 * 60_000).toISOString(),
            finalScore: null,
            isLocked: false,
            isGradesPublished: false,
            studentAcknowledgementStatus: 'PENDING',
          },
          {
            ticketId: 't-shift-closed',
            shiftId: 'sh-2',
            courseCode: 'PRN222',
            courseName: '.NET',
            sessionTitle: 'FE PRN222 Shift Closed',
            shiftName: 'Ca 2',
            roomLab: 'P102',
            examDate: '2026-12-11',
            startTime: startIso,
            endTime: futureEndIso,
            seatNumber: 2,
            status: 'SCHEDULED',
            shiftStatus: 'completed',
            submittedAt: null,
            finalScore: null,
            isLocked: false,
            isGradesPublished: false,
            studentAcknowledgementStatus: 'PENDING',
          },
          {
            ticketId: 't-shift-cancelled',
            shiftId: 'sh-3',
            courseCode: 'SWT301',
            courseName: 'Testing',
            sessionTitle: 'FE SWT301 Cancelled',
            shiftName: 'Ca 3',
            roomLab: 'P103',
            examDate: '2026-12-11',
            startTime: startIso,
            endTime: futureEndIso,
            seatNumber: 3,
            status: 'SCHEDULED',
            shiftStatus: 'cancelled',
            submittedAt: null,
            finalScore: null,
            isLocked: false,
            isGradesPublished: false,
            studentAcknowledgementStatus: 'PENDING',
          },
        ],
      },
    })
    vi.mocked(appealsService.list).mockResolvedValue([])

    render(
      <MemoryRouter>
        <StudentOfficialExamsPage />
      </MemoryRouter>,
    )

    const user = userEvent.setup()
    await user.click(await screen.findByRole('tab', { name: /Tất cả/ }))
    expect(await screen.findByText('FE SWD392 Submitted Early')).toBeInTheDocument()

    // Zero tickets should be classified as "Đang diễn ra", and cancelled shift must NOT be counted under "Chờ công bố điểm"
    expect(screen.getByRole('tab', { name: /Đang diễn ra/i })).toHaveTextContent('0')
    expect(screen.getByRole('tab', { name: /Chờ công bố điểm/i })).toHaveTextContent('2')
    expect(screen.getByText('Đã nộp bài')).toBeInTheDocument()
    expect(screen.getByText('Ca thi đã hủy')).toBeInTheDocument()

    await user.click(screen.getByRole('tab', { name: /Chờ công bố điểm/i }))
    expect(screen.getByText('FE SWD392 Submitted Early')).toBeInTheDocument()
    expect(screen.getByText('FE PRN222 Shift Closed')).toBeInTheDocument()
    expect(screen.queryByText('FE SWT301 Cancelled')).not.toBeInTheDocument()
  })

  it('studentOverviewService.getOfficialExamTickets maps endTime, shiftStatus, submittedAt, isGradesPublished, and hasNoAnswers', async () => {
    vi.mocked(apiClient.get).mockResolvedValueOnce({
      data: {
        officialExamTickets: [
          {
            ticketId: 't-camel',
            courseCode: 'SWD392',
            courseName: 'Architecture',
            shiftName: 'Ca 1',
            roomLab: 'P101',
            startTime: '2026-12-12T08:00:00Z',
            endTime: '2026-12-12T09:00:00Z',
            seatNumber: 1,
            status: 'PUBLISHED',
            shiftStatus: 'completed',
            submittedAt: '2026-12-12T08:50:00Z',
            isGradesPublished: true,
            hasNoAnswers: true,
          },
          {
            TicketId: 't-pascal',
            CourseCode: 'PRN222',
            CourseName: '.NET',
            ShiftName: 'Ca 2',
            RoomLab: 'P102',
            StartTime: '2026-12-12T10:00:00Z',
            EndTime: '2026-12-12T11:00:00Z',
            SeatNumber: 2,
            Status: 'SUBMITTED',
            ShiftStatus: 'in_progress',
            SubmittedAt: null,
            IsGradesPublished: false,
            HasNoAnswers: false,
          },
        ],
      },
    })

    const tickets = await studentOverviewService.getOfficialExamTickets()
    expect(tickets).toHaveLength(2)
    expect(tickets[0]).toMatchObject({
      ticketId: 't-camel',
      endTime: '2026-12-12T09:00:00Z',
      shiftStatus: 'completed',
      submittedAt: '2026-12-12T08:50:00Z',
      isGradesPublished: true,
      hasNoAnswers: true,
    })
    expect(tickets[1]).toMatchObject({
      ticketId: 't-pascal',
      endTime: '2026-12-12T11:00:00Z',
      shiftStatus: 'in_progress',
      submittedAt: null,
      isGradesPublished: false,
      hasNoAnswers: false,
    })
  })
})
