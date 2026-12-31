import { MemoryRouter } from 'react-router-dom'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ExaminationOfficerDashboardPage } from '../ExaminationOfficerDashboardPage'
import { officialExamService } from '@/services/officialExam.service'
import { appealsService } from '@/services/appeals.service'
import { deadLetterQueueService } from '@/services/deadLetterQueue.service'
import { classService } from '@/services/class.service'

vi.mock('@/hooks/useAuth', () => ({
  useAuth: () => ({
    user: { id: 'eo-1', role: 'ExaminationOfficer', fullName: 'Cán bộ Khảo thí' },
  }),
}))

vi.mock('@/services/officialExam.service', () => ({
  officialExamService: {
    getSessions: vi.fn(),
    getShifts: vi.fn(),
  },
}))

vi.mock('@/services/appeals.service', () => ({
  appealsService: {
    list: vi.fn(),
  },
}))

vi.mock('@/services/deadLetterQueue.service', () => ({
  deadLetterQueueService: {
    listForExaminationOfficer: vi.fn(),
  },
}))

vi.mock('@/services/class.service', () => ({
  classService: {
    listSemesters: vi.fn(),
  },
}))

describe('ExaminationOfficerDashboardPage', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(officialExamService.getSessions).mockResolvedValue([])
    vi.mocked(officialExamService.getShifts).mockResolvedValue([])
    vi.mocked(appealsService.list).mockResolvedValue([])
    vi.mocked(deadLetterQueueService.listForExaminationOfficer).mockResolvedValue([])
    vi.mocked(classService.listSemesters).mockResolvedValue([
      {
        id: 'semester-current',
        code: 'FA26',
        name: 'Fall 2026',
        startDate: '2026-08-01',
        endDate: '2026-12-31',
        isActive: true,
      },
      {
        id: 'semester-old',
        code: 'SU26',
        name: 'Summer 2026',
        startDate: '2026-05-01',
        endDate: '2026-07-31',
        isActive: false,
      },
    ])
  })

  it('defaults the dashboard data to the active semester', async () => {
    render(
      <MemoryRouter>
        <ExaminationOfficerDashboardPage />
      </MemoryRouter>,
    )

    await waitFor(() => {
      expect(officialExamService.getSessions).toHaveBeenCalledWith({ semesterId: 'semester-current' })
      expect(officialExamService.getShifts).toHaveBeenCalledWith({ semesterId: 'semester-current' })
      expect(appealsService.list).toHaveBeenCalledWith({ semesterId: 'semester-current' })
    })
  })

  it('keeps the total appeal count distinct from officer actions and follows up only assigned appeals', async () => {
    vi.mocked(appealsService.list).mockResolvedValue([
      {
        id: 'appeal-step1-null',
        ticketId: 't-1',
        studentId: 's-1',
        studentCode: 'SE170001',
        studentName: 'Nguyen Van A',
        sessionId: 'sess-1',
        sessionTitle: 'PRN231 FE',
        submissionId: null,
        reason: 'Chưa phân công bước 1 (null)',
        status: 'SUBMITTED_TO_EXAM_OFFICE',
        assignedTo: null,
        assignedToName: '',
        reviewedBy: null,
        reviewedByName: null,
        decision: null,
        originalScore: 6,
        proposedScore: null,
        reviewNotes: null,
        decisionNotes: null,
        createdAt: '2026-11-20T08:00:00Z',
        updatedAt: '2026-11-20T08:00:00Z',
        resolvedAt: null,
      },
      {
        id: 'appeal-step1-stale',
        ticketId: 't-2',
        studentId: 's-2',
        studentCode: 'SE170002',
        studentName: 'Tran Thi B',
        sessionId: 'sess-1',
        sessionTitle: 'PRN231 FE',
        submissionId: null,
        reason: 'Chưa phân công trạng thái bước 1',
        status: 'SUBMITTED_TO_EXAM_OFFICE',
        assignedTo: 'legacy-officer-id',
        assignedToName: '',
        reviewedBy: null,
        reviewedByName: null,
        decision: null,
        originalScore: 6.5,
        proposedScore: null,
        reviewNotes: null,
        decisionNotes: null,
        createdAt: '2026-11-20T08:05:00Z',
        updatedAt: '2026-11-20T08:05:00Z',
        resolvedAt: null,
      },
      {
        id: 'appeal-step3',
        ticketId: 't-3',
        studentId: 's-3',
        studentCode: 'SE170003',
        studentName: 'Le Van C',
        sessionId: 'sess-1',
        sessionTitle: 'PRN231 FE',
        submissionId: null,
        reason: 'Đã giao giảng viên',
        status: 'ASSIGNED_TO_LECTURER',
        assignedTo: 'lec-2',
        assignedToName: 'GV Độc Lập',
        reviewedBy: null,
        reviewedByName: null,
        decision: null,
        originalScore: 5.5,
        proposedScore: null,
        reviewNotes: null,
        decisionNotes: null,
        createdAt: '2026-11-20T08:10:00Z',
        updatedAt: '2026-11-20T08:10:00Z',
        resolvedAt: null,
      },
      {
        id: 'appeal-step4-regraded',
        ticketId: 't-4',
        studentId: 's-4',
        studentCode: 'SE170004',
        studentName: 'Pham Van D',
        sessionId: 'sess-1',
        sessionTitle: 'PRN231 FE',
        submissionId: null,
        reason: 'Đã chấm lại chờ duyệt',
        status: 'REGRADED_BY_LECTURER',
        assignedTo: 'lec-2',
        assignedToName: 'GV Độc Lập',
        reviewedBy: 'lec-2',
        reviewedByName: 'GV Độc Lập',
        decision: null,
        originalScore: 5.5,
        proposedScore: 7.0,
        reviewNotes: 'Cập nhật điểm',
        decisionNotes: null,
        createdAt: '2026-11-20T08:15:00Z',
        updatedAt: '2026-11-20T08:20:00Z',
        resolvedAt: null,
      },
    ])

    render(
      <MemoryRouter>
        <ExaminationOfficerDashboardPage />
      </MemoryRouter>,
    )

    await waitFor(() => {
      const appealsMetric = screen.getByRole('link', { name: /Phúc khảo đang xử lý/ })
      expect(appealsMetric).toHaveTextContent('4')
      expect(appealsMetric).toHaveTextContent('3 đơn cần bạn xử lý')
    })
    const urgentSection = screen.getByRole('region', { name: 'Cần xử lý ngay' })
    expect(within(urgentSection).getAllByText('Chờ phân công')).toHaveLength(2)
    expect(within(urgentSection).queryByText('Chờ phân công GV')).not.toBeInTheDocument()
    const followUpCard = screen.getByRole('heading', { name: 'Theo dõi phúc khảo' }).closest('section')
    expect(followUpCard).not.toBeNull()
    const followUpContent = within(followUpCard as HTMLElement)
    expect(followUpContent.getByText('SE170003')).toBeInTheDocument()
    expect(followUpContent.getByText('PRN231 FE')).toBeInTheDocument()
    expect(followUpContent.getByText('Đã phân công')).toBeInTheDocument()
    expect(followUpContent.queryByText('SE170001')).not.toBeInTheDocument()
    expect(followUpContent.queryByText('SE170002')).not.toBeInTheDocument()
    expect(followUpContent.queryByText('SE170004')).not.toBeInTheDocument()
  })

  it('links MetricCards to sections and only offers publication after grading is finalized', async () => {
    const completedShift = {
      id: 'shift-done',
      sessionId: 'sess-1',
      shiftName: 'Ca Đã Kết Thúc',
      roomLab: 'Lab 102',
      startTime: '2026-11-20T08:00:00Z',
      endTime: '2026-11-20T09:00:00Z',
      proctorUserId: 'p1',
      examinerUserId: 'e1',
      proctorName: 'GT 1',
      examinerName: 'GK 1',
      status: 'completed' as const,
      isGradesPublished: false,
    }
    vi.mocked(appealsService.list).mockResolvedValue([])
    vi.mocked(officialExamService.getShifts).mockResolvedValue([
      {
        id: 'shift-running',
        sessionId: 'sess-1',
        shiftName: 'Ca Đang Chạy Quá Giờ',
        roomLab: 'Lab 101',
        startTime: '2020-01-01T08:00:00Z',
        endTime: '2020-01-01T09:00:00Z',
        proctorUserId: 'p1',
        examinerUserId: 'e1',
        proctorName: 'GT 1',
        examinerName: 'GK 1',
        status: 'in_progress',
      },
      { ...completedShift, gradingFinalizedAt: '2026-11-20T09:15:00Z' },
      {
        ...completedShift,
        id: 'shift-awaiting-audit',
        shiftName: 'Ca Chờ Hậu Kiểm',
        gradingFinalizedAt: null,
      },
    ])

    render(
      <MemoryRouter>
        <ExaminationOfficerDashboardPage />
      </MemoryRouter>,
    )

    expect(await within(screen.getByRole('table')).findByText('Ca Đang Chạy Quá Giờ')).toBeInTheDocument()
    const gradeShiftLinks = screen.getAllByRole('link', { name: 'Công bố điểm' })
    expect(screen.getByRole('link', { name: 'Xem tiến độ' })).toHaveAttribute(
      'href',
      '/examination-officer/grades/shift-awaiting-audit',
    )
    const urgentSection = screen.getByRole('region', { name: 'Cần xử lý ngay' })
    expect(within(urgentSection).queryByText('Ca Chờ Hậu Kiểm')).not.toBeInTheDocument()
    expect(gradeShiftLinks.map((el) => el.getAttribute('href'))).toEqual([
      '/examination-officer/grades/shift-done',
    ])
    expect(screen.getByRole('link', { name: /Đợt thi/i })).toHaveAttribute(
      'href',
      '/examination-officer/exams',
    )
    expect(screen.getByRole('link', { name: /Bài chấm cần xử lý/i })).toHaveAttribute(
      'href',
      '/examination-officer/dlq',
    )
    const dlqCard = screen.getByRole('heading', { name: 'Bài chấm cần xử lý' }).closest('section')
    expect(dlqCard).not.toBeNull()
    expect(within(dlqCard as HTMLElement).getByRole('link', { name: 'Xem tất cả' })).toHaveAttribute(
      'href',
      '/examination-officer/dlq',
    )
  })

  it('shows a load error instead of presenting a failed DLQ request as zero tasks', async () => {
    vi.mocked(appealsService.list).mockResolvedValue([])
    vi.mocked(deadLetterQueueService.listForExaminationOfficer).mockRejectedValue(
      new Error('Request failed'),
    )

    render(
      <MemoryRouter>
        <ExaminationOfficerDashboardPage />
      </MemoryRouter>,
    )

    const dlqMetric = screen.getByRole('link', { name: /Bài chấm cần xử lý/ })
    await waitFor(() => expect(dlqMetric).toHaveTextContent('Chưa tải được'))
    const dlqCard = screen.getByRole('heading', { name: 'Bài chấm cần xử lý' }).closest('section')
    expect(dlqCard).not.toBeNull()
    expect(within(dlqCard as HTMLElement).getByRole('alert')).toHaveTextContent(
      'Không tải được danh sách bài chấm.',
    )
    expect(within(dlqCard as HTMLElement).getByRole('link', { name: 'Xem tất cả' })).toHaveAttribute(
      'href',
      '/examination-officer/dlq',
    )
  })

  it('prioritizes unpublished completed shifts right after in_progress (before scheduled) and shows Cần xử lý ngay section capped at 5 items each', async () => {
    vi.mocked(officialExamService.getShifts).mockResolvedValue([
      {
        id: 'shift-future',
        sessionId: 'sess-1',
        shiftName: 'Ca Sắp Tới',
        roomLab: 'Lab 201',
        startTime: '2099-12-01T08:00:00Z',
        endTime: '2099-12-01T09:30:00Z',
        proctorUserId: 'p1',
        examinerUserId: 'e1',
        proctorName: 'GT 1',
        examinerName: 'GK 1',
        status: 'scheduled',
        isGradesPublished: false,
      },
      {
        id: 'shift-unpublished',
        sessionId: 'sess-1',
        shiftName: 'Ca Chờ Công Bố',
        roomLab: 'Lab 202',
        startTime: '2026-11-20T08:00:00Z',
        endTime: '2026-11-20T09:30:00Z',
        proctorUserId: 'p1',
        examinerUserId: 'e1',
        proctorName: 'GT 1',
        examinerName: 'GK 1',
        status: 'completed',
        gradingFinalizedAt: '2026-11-20T09:45:00Z',
        isGradesPublished: false,
      },
      {
        id: 'shift-live',
        sessionId: 'sess-1',
        shiftName: 'Ca Đang Thi',
        roomLab: 'Lab 203',
        startTime: '2026-11-20T10:00:00Z',
        endTime: '2026-11-20T11:30:00Z',
        proctorUserId: 'p1',
        examinerUserId: 'e1',
        proctorName: 'GT 1',
        examinerName: 'GK 1',
        status: 'in_progress',
        isGradesPublished: false,
      },
    ])
    vi.mocked(appealsService.list).mockResolvedValue(
      Array.from({ length: 6 }, (_, index) => ({
        id: `appeal-urgent-${index + 1}`,
        ticketId: `t-${index + 1}`,
        studentId: `s-${index + 1}`,
        studentCode: `SE18000${index + 1}`,
        studentName: `Sinh viên ${index + 1}`,
        sessionId: 'sess-1',
        sessionTitle: 'PRN231 FE',
        submissionId: null,
        reason: `Lý do phúc khảo #${index + 1}`,
        status: index % 2 === 0 ? 'SUBMITTED_TO_EXAM_OFFICE' : 'REGRADED_BY_LECTURER',
        assignedTo: index % 2 === 0 ? null : 'lec-2',
        assignedToName: '',
        reviewedBy: null,
        reviewedByName: null,
        decision: null,
        originalScore: 6,
        proposedScore: null,
        reviewNotes: null,
        decisionNotes: null,
        createdAt: '2026-11-20T08:00:00Z',
        updatedAt: '2026-11-20T08:00:00Z',
        resolvedAt: null,
      })),
    )

    render(
      <MemoryRouter>
        <ExaminationOfficerDashboardPage />
      </MemoryRouter>,
    )

    expect(await within(screen.getByRole('table')).findByText('Ca Đang Thi')).toBeInTheDocument()

    // Table row order: in_progress -> completed && !isGradesPublished -> scheduled
    const rows = screen.getAllByRole('row').slice(1)
    expect(rows[0]).toHaveTextContent('Ca Đang Thi')
    expect(rows[1]).toHaveTextContent('Ca Chờ Công Bố')
    expect(rows[2]).toHaveTextContent('Ca Sắp Tới')

    // Urgent action section shows 1-click links, defaults to 3 items, and expands up to cap of 5
    const urgentSection = screen.getByRole('region', { name: 'Cần xử lý ngay' })
    const publishQuickLink = urgentSection.querySelector('a[href="/examination-officer/grades/shift-unpublished"]')
    expect(publishQuickLink).not.toBeNull()
    expect(
      urgentSection.querySelectorAll('a[href^="/examination-officer/appeals/appeal-urgent-"]'),
    ).toHaveLength(3)
    fireEvent.click(within(urgentSection).getByRole('button', { name: /Xem thêm 2 đơn/i }))
    const appealQuickLinks = urgentSection.querySelectorAll('a[href^="/examination-officer/appeals/appeal-urgent-"]')
    expect(appealQuickLinks).toHaveLength(5)
  })
})
