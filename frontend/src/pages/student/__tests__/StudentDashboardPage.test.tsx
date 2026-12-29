import { PageRefreshAction, PageRefreshProvider } from '@/components/common/PageRefresh'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MemoryRouter } from 'react-router-dom'
import { StudentDashboardPage } from '../StudentDashboardPage'
import apiClient from '@/services/api.client'
import { studentOverviewService } from '@/services/studentOverview.service'
import { classService } from '@/services/class.service'
import { mockExamService } from '@/services/mockExam.service'
import { inClassShiftService } from '@/services/inClassShift.service'
import type { CourseSummary, PracticeHistoryItem } from '@/services/studentOverview.service'
import type { StudentClassItem } from '@/types/class.types'

vi.mock('@/hooks/useAuth', () => ({
  useAuth: () => ({
    user: {
      id: 'student-uuid-1',
      fullName: 'Trần Sinh Viên',
      email: 'sinhvien@fpt.edu.vn',
      role: 'student',
    },
  }),
}))

vi.mock('@/services/api.client', () => ({
  default: {
    get: vi.fn(),
  },
}))

vi.mock('@/services/studentOverview.service', () => ({
  studentOverviewService: {
    getCourses: vi.fn(),
    getPracticeHistory: vi.fn(),
    getOfficialExamTickets: vi.fn(),
    getMockExamQuota: vi.fn(),
  },
}))

vi.mock('@/services/class.service', () => ({
  classService: {
    listMyClasses: vi.fn(),
    listSemesters: vi.fn(),
  },
}))

vi.mock('@/services/mockExam.service', () => ({
  mockExamService: {
    getHistory: vi.fn(),
  },
}))

vi.mock('@/services/inClassShift.service', () => ({
  inClassShiftService: {
    listStudentShifts: vi.fn(),
  },
}))

vi.mock('../StudentOverviewThreeScene', () => ({
  StudentOverviewThreeScene: () => <div data-testid="student-three-scene-mock" />,
}))

describe('StudentDashboardPage (Shared Portal UI)', () => {
  const mockCourse: CourseSummary = {
    id: 'course-1',
    code: 'PRN231',
    name: 'Xây dựng dịch vụ Web với .NET',
    credits: 3,
    isActive: true,
  }

  const mockMyClass: StudentClassItem = {
    classId: 'class-1',
    classCode: 'SE1701',
    className: 'PRN231 - SE1701',
    courseId: 'course-1',
    courseCode: 'PRN231',
    courseName: 'Xây dựng dịch vụ Web với .NET',
    semesterId: 'sem-1',
    semesterCode: 'FA26',
    lecturerName: 'Thầy Nguyễn Văn Giảng',
    enrolledAt: '2026-11-01T00:00:00Z',
  }

  const mockPracticeHistory: PracticeHistoryItem[] = [
    {
      sessionId: 'sess-1',
      courseId: 'course-1',
      courseCode: 'PRN231',
      courseName: 'Xây dựng dịch vụ Web với .NET',
      practiceMode: 'on_demand',
      status: 'completed',
      averageScore: 8.5,
      startedAt: '2026-11-15T10:00:00Z',
      endedAt: '2026-11-15T10:20:00Z',
      totalQuestions: 5,
      answeredQuestions: 5,
    },
  ]

  beforeEach(() => {
    vi.mocked(studentOverviewService.getCourses).mockResolvedValue([mockCourse])
    vi.mocked(classService.listMyClasses).mockResolvedValue([mockMyClass])
    vi.mocked(classService.listSemesters).mockResolvedValue([
      {
        id: 'sem-1',
        code: 'FA26',
        name: 'Học kỳ Thu 2026',
        startDate: '2026-09-01',
        endDate: '2026-12-31',
        isActive: true,
      },
    ])
    vi.mocked(studentOverviewService.getPracticeHistory).mockResolvedValue(mockPracticeHistory)
    vi.mocked(inClassShiftService.listStudentShifts).mockResolvedValue([])
    vi.mocked(apiClient.get).mockResolvedValue({
      data: {
        officialExamTickets: [],
        courseQuotas: [
          {
            courseId: 'course-1',
            courseCode: 'PRN231',
            courseName: 'Xây dựng dịch vụ Web với .NET',
            maxMockExamsPerDay: 3,
            usedMockExamsToday: 1,
            remainingMockExamsToday: 2,
          },
        ],
      },
    } as never)
    vi.mocked(mockExamService.getHistory).mockResolvedValue({
      items: [],
      pageIndex: 1,
      pageSize: 10,
      totalCount: 0,
      totalPages: 0,
    })
  })

  afterEach(() => {
    cleanup()
    vi.resetAllMocks()
  })

  it('renders student welcome banner with active semester, 3 KPI cards, and zero N+1 quota calls', async () => {
    render(
      <MemoryRouter>
        <StudentDashboardPage />
      </MemoryRouter>,
    )

    expect(await screen.findByText('Học kỳ Thu 2026')).toBeInTheDocument()
    expect(screen.getByText(/Trần Sinh Viên/)).toBeInTheDocument()
    expect(screen.getByText('Lớp đã tham gia')).toBeInTheDocument()
    expect(screen.getByText('Phiên đã hoàn tất')).toBeInTheDocument()
    expect(screen.getByText('2/3 lượt thi thử còn lại hôm nay')).toBeInTheDocument()
    expect(screen.getByText('Điểm trung bình')).toBeInTheDocument()
    expect(screen.getByText('8.5')).toBeInTheDocument()
    expect(studentOverviewService.getMockExamQuota).not.toHaveBeenCalled()
    expect(apiClient.get).toHaveBeenCalledWith('/student/dashboard')
  })

  it('renders recent completed activities including finalized in-class myFinalScore and result link', async () => {
    vi.mocked(inClassShiftService.listStudentShifts).mockResolvedValue([
      {
        id: 'shift-finalized-1',
        classId: 'class-1',
        className: 'PRN231 - SE1701',
        courseCode: 'PRN231',
        title: 'Kiểm tra cuối chương 1',
        description: 'Vấn đáp trên lớp',
        status: 'FINALIZED',
        isLocked: true,
        startTime: '2026-11-16T08:00:00Z',
        durationMinutes: 45,
        examDurationMinutes: 15,
        questionCount: 3,
        hasFollowUp: false,
        maxFollowUpQuestions: 0,
        isAutoPublishGrades: false,
        questionPoolMode: 'ALL_COURSE_BANK',
        selectedDifficulties: ['medium'],
        selectedCloIds: [],
        passwordRotationSeconds: 300,
        gracePeriodSeconds: 60,
        joinedCount: 20,
        submittedCount: 20,
        createdAt: '2026-11-15T00:00:00Z',
        myParticipationStatus: 'FINALIZED',
        myJoinedAt: '2026-11-16T08:05:00Z',
        myFinalScore: 8.25,
      },
    ])

    render(
      <MemoryRouter>
        <StudentDashboardPage />
      </MemoryRouter>,
    )

    expect(await screen.findByText('8.25 / 10')).toBeInTheDocument()
    expect(screen.getByText('Bài đã làm gần đây')).toBeInTheDocument()
    expect(screen.getByText('Luyện từng câu')).toBeInTheDocument()
    expect(
      screen.getByRole('link', { name: /Xem chi tiết cho Kiểm tra cuối chương 1/ }),
    ).toBeInTheDocument()
    expect(
      screen.getByRole('link', { name: /Xem chi tiết cho Xây dựng dịch vụ Web với \.NET/ }),
    ).toBeInTheDocument()
  })

  it('renders active upcoming shifts with entry CTA and in-progress mock exam resume card', async () => {
    vi.mocked(inClassShiftService.listStudentShifts).mockResolvedValue([
      {
        id: 'shift-1',
        classId: 'class-1',
        className: 'PRN231 - SE1701',
        courseCode: 'PRN231',
        title: 'Ca kiểm tra giữa kỳ Sprint 2',
        description: 'Kiểm tra vấn đáp Web API',
        status: 'ACTIVE',
        isLocked: false,
        startTime: '2026-11-16T08:00:00Z',
        durationMinutes: 45,
        examDurationMinutes: 15,
        questionCount: 3,
        hasFollowUp: true,
        maxFollowUpQuestions: 2,
        isAutoPublishGrades: false,
        questionPoolMode: 'ALL_COURSE_BANK',
        selectedDifficulties: ['easy', 'medium', 'hard'],
        selectedCloIds: [],
        passwordRotationSeconds: 300,
        gracePeriodSeconds: 60,
        joinedCount: 12,
        submittedCount: 5,
        createdAt: '2026-11-15T00:00:00Z',
        myParticipationStatus: null,
        myJoinedAt: null,
      },
    ])
    vi.mocked(mockExamService.getHistory).mockResolvedValue({
      items: [
        {
          sessionId: 'mock-live-1',
          courseId: 'course-1',
          courseCode: 'PRN231',
          courseName: 'Xây dựng dịch vụ Web với .NET',
          startedAt: '2026-11-16T06:00:00Z',
          durationMinutes: 20,
          totalScore: null,
          status: 'in_progress',
          answeredQuestions: 1,
          totalQuestions: 4,
        },
      ],
      pageIndex: 1,
      pageSize: 10,
      totalCount: 1,
      totalPages: 1,
    })

    render(
      <MemoryRouter>
        <StudentDashboardPage />
      </MemoryRouter>,
    )

    expect(await screen.findByText('Ca kiểm tra giữa kỳ Sprint 2')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Vào lớp' })).toHaveAttribute(
      'href',
      '/classes/class-1',
    )
    expect(screen.getByRole('link', { name: /Tiếp tục/ })).toHaveAttribute(
      'href',
      '/mock-exam/session?session=mock-live-1',
    )
  })

  it('directs unenrolled students to /classes in the learning panel', async () => {
    vi.mocked(classService.listMyClasses).mockResolvedValue([])
    vi.mocked(studentOverviewService.getCourses).mockResolvedValue([mockCourse])

    render(
      <MemoryRouter>
        <StudentDashboardPage />
      </MemoryRouter>,
    )

    expect(await screen.findByText('Chưa tham gia lớp')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Tìm lớp' })).toHaveAttribute('href', '/classes')
    expect(screen.queryByLabelText('Lịch thi chính thức')).not.toBeInTheDocument()
  })

  it('renders official exam card with /exam link and avoids duplicate Phòng prefix', async () => {
    vi.mocked(apiClient.get).mockResolvedValue({
      data: {
        courseQuotas: [],
        officialExamTickets: [
          {
            ticketId: 'ticket-official-1',
            courseCode: 'PRN231',
            courseName: 'Xây dựng dịch vụ Web với .NET',
            shiftName: 'Ca 1 · Thi cuối kỳ FE',
            roomLab: 'Phòng AL-R301',
            startTime: '2026-11-25T08:00:00Z',
            seatNumber: 7,
            status: 'SCHEDULED',
          },
          {
            ticketId: 'ticket-official-old',
            courseCode: 'SWP391',
            courseName: 'Software Project',
            shiftName: 'Ca cũ đã công bố',
            roomLab: 'AL-R102',
            startTime: '2026-10-01T08:00:00Z',
            seatNumber: 2,
            status: 'PUBLISHED',
          },
        ],
      },
    } as never)

    render(
      <MemoryRouter>
        <StudentDashboardPage />
      </MemoryRouter>,
    )

    expect(await screen.findByText('Ca 1 · Thi cuối kỳ FE')).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Lịch kiểm tra và thi sắp tới' })).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Phòng thi chính thức' })).not.toBeInTheDocument()
    expect(screen.getByText(/Phòng AL-R301 · Ghế #07/)).toBeInTheDocument()
    expect(screen.queryByText(/Phòng Phòng/)).not.toBeInTheDocument()
    expect(screen.queryByText('Ca cũ đã công bố')).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Xem lịch sử' })).not.toBeInTheDocument()
    expect(screen.getByRole('link', { name: /Xem lịch thi/ })).toHaveAttribute(
      'href',
      '/exam',
    )
  })

  it('allows resuming in_progress practice sessions from Tiếp tục học card', async () => {
    vi.mocked(studentOverviewService.getPracticeHistory).mockResolvedValue([
      {
        sessionId: 'prac-live-1',
        courseId: 'course-1',
        courseCode: 'PRN231',
        courseName: 'Xây dựng dịch vụ Web với .NET',
        practiceMode: 'on_demand',
        status: 'in_progress',
        averageScore: null,
        startedAt: '2026-11-16T07:00:00Z',
        endedAt: null,
        totalQuestions: 5,
        answeredQuestions: 2,
      },
    ])

    render(
      <MemoryRouter>
        <StudentDashboardPage />
      </MemoryRouter>,
    )

    expect(await screen.findByText('Tiếp tục học')).toBeInTheDocument()
    expect(await screen.findByRole('link', { name: /Tiếp tục/ })).toHaveAttribute(
      'href',
      '/practice/session?session=prac-live-1',
    )
  })

  it('renders a section placeholder with retry button instead of silent 00 when overview fails', async () => {
    vi.mocked(studentOverviewService.getCourses).mockRejectedValueOnce(new Error('500 Server Error'))

    render(
      <MemoryRouter>
        <PageRefreshProvider>
          <header><PageRefreshAction /></header>
          <StudentDashboardPage />
        </PageRefreshProvider>
      </MemoryRouter>,
    )

    const alert = await screen.findByText('Chưa thể hiển thị dữ liệu')
    expect(alert.closest('section')).not.toBeNull()
    expect(screen.queryByRole('button', { name: /Thử lại/ })).toBeNull()
    expect(screen.queryByText('Không tải được dữ liệu tổng quan')).not.toBeInTheDocument()
    const retryBtn = await screen.findByRole('button', { name: /Làm mới/i })
    fireEvent.click(retryBtn)

    expect(await screen.findByText('2/3 lượt thi thử còn lại hôm nay')).toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('shows a section placeholder with retry button when /student/dashboard API fails', async () => {
    vi.mocked(apiClient.get).mockRejectedValueOnce(new Error('503 Service Unavailable'))

    render(
      <MemoryRouter>
        <PageRefreshProvider>
          <header><PageRefreshAction /></header>
          <StudentDashboardPage />
        </PageRefreshProvider>
      </MemoryRouter>,
    )

    const alert = await screen.findByText('Chưa thể hiển thị dữ liệu')
    expect(alert.closest('section')).not.toBeNull()
    expect(screen.queryByRole('button', { name: /Thử lại/ })).toBeNull()
    expect(screen.queryByText('Không tải được dữ liệu tổng quan')).not.toBeInTheDocument()
    expect(await screen.findByRole('button', { name: /Làm mới/i })).toBeInTheDocument()
  })

  it('excludes expired official tickets from upcoming exams', async () => {
    vi.mocked(apiClient.get).mockResolvedValue({
      data: {
        courseQuotas: [],
        officialExamTickets: [
          {
            ticketId: 'ticket-expired-1',
            courseCode: 'PRN231',
            courseName: 'Xây dựng dịch vụ Web với .NET',
            shiftName: 'Ca quá giờ',
            roomLab: 'Phòng AL-R301',
            startTime: '2020-01-01T08:00:00Z',
            endTime: '2020-01-01T09:00:00Z',
            seatNumber: 1,
            status: 'IN_PROGRESS',
          },
        ],
      },
    } as never)

    render(
      <MemoryRouter>
        <StudentDashboardPage />
      </MemoryRouter>,
    )

    expect(await screen.findByText('Chưa có lịch kiểm tra hoặc thi sắp tới')).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Xem lịch thi' })).not.toBeInTheDocument()
    expect(screen.queryByText('Đang thi')).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: /Tiếp tục thi/i })).not.toBeInTheDocument()
  })
})
