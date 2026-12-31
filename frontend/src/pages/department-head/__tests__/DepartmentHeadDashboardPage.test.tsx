import { PageRefreshAction, PageRefreshProvider } from '@/components/common/PageRefresh'
import apiClient from '@/services/api.client'
import { MemoryRouter } from 'react-router-dom'
import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { DepartmentHeadDashboardPage } from '../DepartmentHeadDashboardPage'
import { courseCloService } from '@/services/courseClo.service'
import { questionReviewRequestService } from '@/services/questionReviewRequest.service'
import { examPreparationService } from '@/services/examPreparation.service'

vi.mock('@/services/api.client', () => ({ default: { get: vi.fn(async () => ({ data: [] })) } }))
vi.mock('@/services/class.service', () => ({
  classService: {
    listSemesters: async () => [
      { id: 'sem-1', code: 'FA26', startDate: '2026-09-01', endDate: '2026-12-31', isActive: true },
    ],
  },
}))
vi.mock('@/services/lecturerAssignment.service', () => ({
  lecturerAssignmentService: {
    offerings: async () =>
      ['1', '2'].map((id) => ({
        courseOfferingId: id,
        courseId: 'c-1',
        semesterId: 'sem-1',
        isOfferingEnabled: true,
      })),
    assignments: async () => [{ lecturerId: 'same', isActive: true }],
  },
}))
vi.mock('@/services/examSetBank.service', () => ({
  examSetBankService: {
    list: async (id: string) => ({
      items:
        id === 'c-1'
          ? [1, 2].map((n) => ({
              id: 'p' + n,
              assignmentId: 'batch',
              courseId: id,
              createdByName: 'Giảng viên A',
              status: 'SUBMITTED_FOR_REVIEW',
            }))
          : [],
    }),
  },
}))
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: { fullName: 'Nguyễn Minh' } }) }))

vi.mock('@/services/courseClo.service', () => ({
  courseCloService: {
    getManagedCourses: vi.fn(),
  },
}))

vi.mock('@/services/questionReviewRequest.service', () => ({
  questionReviewRequestService: {
    list: vi.fn(),
  },
}))

vi.mock('@/services/examPreparation.service', () => ({
  examPreparationService: {
    list: vi.fn(),
  },
}))

describe('DepartmentHeadDashboardPage', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(courseCloService.getManagedCourses).mockResolvedValue([
      { id: 'c-1', code: 'PRN231', name: 'Web API' },
      { id: 'c-2', code: 'SWP391', name: 'Capstone' },
    ] as never)
    vi.mocked(questionReviewRequestService.list).mockResolvedValue({
      items: [{ id: 'req-1', pending: 4 }],
      totalCount: 1,
      page: 1,
      pageSize: 20,
    } as never)
    vi.mocked(examPreparationService.list).mockResolvedValue([
      { semesterId: 'sem-1', id: 'prep-1', status: 'PREPARING' },
      { semesterId: 'sem-1', id: 'prep-2', status: 'HANDED_OVER' },
    ] as never)
  })

  it('groups bank papers, deduplicates lecturers and links to the selected request', async () => {
    render(
      <MemoryRouter>
        <DepartmentHeadDashboardPage />
      </MemoryRouter>,
    )
    expect(await screen.findByText('1 giảng viên trong kỳ')).toBeVisible()
    expect(await screen.findByText('2 bộ đề chờ duyệt')).toBeVisible()
    expect(screen.getByText('4 câu hỏi chờ duyệt')).toBeVisible()
    expect(screen.getByText('50%')).toBeVisible()
    expect(screen.queryByText('Môn học của bộ môn')).toBeNull()
    expect(screen.getByRole('link', { name: /Đã bàn giao/ })).toHaveAttribute(
      'href',
      '/department-head/exam-structures?status=HANDED_OVER',
    )
    expect(screen.queryByRole('tab')).toBeNull()
    expect(screen.getByRole('link', { name: /Giảng viên A/ })).toHaveAttribute(
      'href',
      '/department-head/exam-structures?view=bank&queue=pending&bankCourse=c-1&request=batch',
    )
  })

  it('combines all pending pages and in-progress reviews, excluding other semesters from handover', async () => {
    vi.mocked(questionReviewRequestService.list).mockImplementation(
      async ({ status, page }) =>
        ({
          items: [
            {
              id: status + String(page),
              lecturerName: status + String(page),
              pending: 2,
              submittedAt:
                page === 2 ? '2025-01-01' : status === 'IN_PROGRESS' ? '2025-10-01' : '2026-01-01',
            },
          ],
          page,
          pageSize: 1,
          totalCount: status === 'PENDING' ? 2 : 1,
        }) as never,
    )
    vi.mocked(examPreparationService.list).mockResolvedValueOnce([
      { id: 'old', semesterId: 'old', status: 'HANDED_OVER' },
      { id: 'current', semesterId: 'sem-1', status: 'CONFIGURED', title: 'Chờ phân công môn học' },
    ] as never)
    render(
      <MemoryRouter>
        <DepartmentHeadDashboardPage />
      </MemoryRouter>,
    )
    expect(await screen.findByText('6 câu hỏi chờ duyệt')).toBeVisible()
    expect(screen.getByText('0%')).toBeVisible()
    expect(
      screen.getByText('PENDING2').compareDocumentPosition(screen.getByText('IN_PROGRESS1')) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
  })

  it('shows empty queues when all work is complete', async () => {
    vi.mocked(courseCloService.getManagedCourses).mockResolvedValueOnce([])
    vi.mocked(questionReviewRequestService.list).mockResolvedValue({
      items: [],
      totalCount: 0,
    } as never)
    vi.mocked(examPreparationService.list).mockResolvedValueOnce([])
    render(
      <MemoryRouter>
        <DepartmentHeadDashboardPage />
      </MemoryRouter>,
    )
    expect(await screen.findByText('Chưa có hoạt động')).toBeVisible()
    expect(await screen.findByText('Không có yêu cầu chờ duyệt')).toBeVisible()
  })

  it('shows overdue handovers and the number of approved sets', async () => {
    vi.mocked(examPreparationService.list).mockResolvedValueOnce([
      {
        id: 'late',
        semesterId: 'sem-1',
        title: 'Kỳ thi thử',
        status: 'IN_PROGRESS',
        deadline: '2020-01-01T10:00:00Z',
        requiredSetCount: 3,
        approvedSetCount: 2,
      },
    ] as never)
    render(
      <MemoryRouter>
        <DepartmentHeadDashboardPage />
      </MemoryRouter>,
    )
    expect(await screen.findByText(/1 đợt thi quá hạn/)).toBeVisible()
    expect(screen.queryByText('Kế hoạch bàn giao đề thi')).toBeNull()
  })

  it('keeps other tasks accessible when the review list fails', async () => {
    vi.mocked(questionReviewRequestService.list).mockRejectedValueOnce(new Error('offline'))
    render(
      <MemoryRouter>
        <PageRefreshProvider>
          <header><PageRefreshAction /></header>
          <DepartmentHeadDashboardPage />
        </PageRefreshProvider>
      </MemoryRouter>,
    )
    expect(await screen.findByText('Chưa thể hiển thị dữ liệu')).toBeVisible()
    expect(await screen.findByRole('button', { name: /Làm mới/ })).toBeVisible()
    expect(screen.getByText('50%')).toBeVisible()
    expect(screen.queryByText('Không có yêu cầu chờ duyệt')).toBeNull()
  })

  it('renders urgent "Công việc cần xử lý" panel with 3 pending reviews per page', async () => {
    vi.mocked(questionReviewRequestService.list).mockResolvedValue({
      items: Array.from({ length: 6 }, (_, idx) => ({
        id: `req-${idx + 1}`,
        courseId: 'c-1',
        courseCode: `SWP39${idx + 1}`,
        courseName: `Môn ${idx + 1}`,
        lecturerName: `GV ${idx + 1}`,
        lecturerEmail: `gv${idx + 1}@fpt.edu.vn`,
        submittedAt: '2026-12-01T08:00:00Z',
        notes: null,
        status: 'PENDING',
        total: 5,
        pending: idx + 1,
        approved: 0,
        needsRevision: 0,
        rejected: 0,
        version: 1,
      })),
      totalCount: 6,
      page: 1,
      pageSize: 20,
    })
    vi.mocked(examPreparationService.list).mockResolvedValue([
      {
        id: 'prep-late',
        sessionId: 'sess-late',
        title: 'Đợt muộn nhất',
        courseId: 'c-1',
        courseCode: 'PRN231',
        semesterId: 'sem-1',
        semesterCode: 'FA26',
        examStructureId: 'bp-1',
        status: 'IN_PROGRESS',
        requiredSetCount: 4,
        approvedSetCount: 1,
        handedOverSetCount: 0,
        deadline: '2026-12-28T10:00:00Z',
        notes: null,
        requestedAt: '2026-12-01T00:00:00Z',
        handedOverAt: null,
        assignments: [],
      },
      {
        id: 'prep-done',
        sessionId: 'sess-done',
        title: 'Đợt đã bàn giao ẩn khỏi danh sách gấp',
        courseId: 'c-1',
        courseCode: 'SWD392',
        semesterId: 'sem-1',
        semesterCode: 'FA26',
        examStructureId: 'bp-1',
        status: 'HANDED_OVER',
        requiredSetCount: 2,
        approvedSetCount: 2,
        handedOverSetCount: 2,
        deadline: '2026-12-02T10:00:00Z',
        notes: null,
        requestedAt: '2026-12-01T00:00:00Z',
        handedOverAt: '2026-12-01T12:00:00Z',
        assignments: [],
      },
      {
        id: 'prep-urgent',
        sessionId: 'sess-urgent',
        title: 'Đợt gấp nhất',
        courseId: 'c-2',
        courseCode: 'SWP391',
        semesterId: 'sem-1',
        semesterCode: 'FA26',
        examStructureId: 'bp-2',
        status: 'READY_FOR_HANDOVER',
        requiredSetCount: 3,
        approvedSetCount: 3,
        handedOverSetCount: 0,
        deadline: '2026-12-10T10:00:00Z',
        notes: null,
        requestedAt: '2026-12-01T00:00:00Z',
        handedOverAt: null,
        assignments: [],
      },
    ])

    render(
      <MemoryRouter>
        <DepartmentHeadDashboardPage />
      </MemoryRouter>,
    )

    expect(screen.getByText('Công việc cần xử lý')).toBeInTheDocument()
    // Caps pending review requests at 5
    expect(await screen.findByText('GV 1')).toBeInTheDocument()
    expect(screen.getByText('GV 3')).toBeInTheDocument()
    expect(screen.queryByText('GV 4')).not.toBeInTheDocument()
    expect(screen.getByRole('link', { name: /GV 1/ })).toHaveAttribute(
      'href',
      '/department-head/question-review/req-1',
    )

    fireEvent.click(screen.getByRole('button', { name: /Sau/ }))
    expect(screen.getByText('GV 4')).toBeVisible()
    expect(screen.queryByText('GV 1')).toBeNull()

    expect(screen.getByText('33%')).toBeVisible()
  })
  it('links recent decisions, bank approvals and handovers to their source', async () => {
    const base = { code: 'SWR302', courseId: 'c-1', at: '2026-12-01T10:00:00Z', count: 2 }
    vi.mocked(apiClient.get).mockResolvedValueOnce({
      data: [
        { ...base, id: 'r', kind: 'NEEDS_REVISION', subject: 'Nguyễn An' },
        { ...base, id: 'p', kind: 'BANK', subject: 'SET-01' },
        { ...base, id: 's', kind: 'HANDOVER', subject: 'Thi cuối kỳ' },
      ],
    })
    render(
      <MemoryRouter>
        <DepartmentHeadDashboardPage />
      </MemoryRouter>,
    )
    expect(
      await screen.findByRole('link', { name: /Yêu cầu chỉnh sửa 2 câu hỏi/ }),
    ).toHaveAttribute('href', '/department-head/question-review/r')
    expect(screen.getByRole('link', { name: /SET-01/ })).toHaveAttribute(
      'href',
      '/department-head/exam-structures?view=bank&bankCourse=c-1',
    )
    expect(screen.getByRole('link', { name: /Thi cuối kỳ/ })).toHaveAttribute(
      'href',
      '/department-head/exam-structures/s',
    )
  })
})
