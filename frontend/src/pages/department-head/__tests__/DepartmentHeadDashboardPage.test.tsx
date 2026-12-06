import { MemoryRouter } from 'react-router-dom'
import { render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { DepartmentHeadDashboardPage } from '../DepartmentHeadDashboardPage'
import { courseCloService } from '@/services/courseClo.service'
import { questionReviewRequestService } from '@/services/questionReviewRequest.service'
import { examPreparationService } from '@/services/examPreparation.service'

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
      { id: 'prep-1', status: 'PREPARING' },
      { id: 'prep-2', status: 'HANDED_OVER' },
    ] as never)
  })

  it('removes dead /department-head/appeals link, exposes valid DH routes and renders 3 KPI cards', async () => {
    render(
      <MemoryRouter>
        <DepartmentHeadDashboardPage />
      </MemoryRouter>,
    )

    const links = screen.getAllByRole('link').map((link) => link.getAttribute('href'))
    expect(links).not.toContain('/department-head/appeals')
    expect(links).toEqual(
      expect.arrayContaining([
        '/department-head/question-review',
        '/department-head/exam-structures',
        '/department-head/exam-structures?view=curation',
        '/department-head/question-bank',
        '/department-head/courses',
        '/department-head/lecturer-assignments',
      ]),
    )
    expect(document.getElementById('department-head-workspace-title')).toHaveTextContent(
      'Không gian nghiệp vụ',
    )

    await waitFor(() => {
      expect(screen.getByText('Môn phụ trách')).toBeInTheDocument()
      expect(screen.getByText('Câu hỏi chờ duyệt')).toBeInTheDocument()
      expect(screen.getByText('Chuẩn bị đề đang xử lý')).toBeInTheDocument()
      expect(screen.getByText('4 câu hỏi đang chờ quyết định')).toBeInTheDocument()
      expect(screen.getByText('Tổng 2 đợt chuẩn bị đề thi chính thức')).toBeInTheDocument()
    })
  })

  it('renders urgent "Cần xử lý ngay" panel with top 5 pending reviews and top 5 active preparations sorted by earliest deadline', async () => {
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

    expect(screen.getByText('Cần xử lý ngay')).toBeInTheDocument()
    // Caps pending review requests at 5
    expect(await screen.findByText('GV 1')).toBeInTheDocument()
    expect(screen.getByText('GV 5')).toBeInTheDocument()
    expect(screen.queryByText('GV 6')).not.toBeInTheDocument()
    expect(screen.getByRole('link', { name: /GV 1/ })).toHaveAttribute(
      'href',
      '/department-head/question-review/req-1',
    )

    // Excludes HANDED_OVER and orders active preparations by earliest deadline first
    expect(screen.queryByText('Đợt đã bàn giao ẩn khỏi danh sách gấp')).not.toBeInTheDocument()
    const urgentLink = screen.getByRole('link', { name: /Đợt gấp nhất/ })
    const lateLink = screen.getByRole('link', { name: /Đợt muộn nhất/ })
    expect(urgentLink).toHaveAttribute('href', '/department-head/exam-structures/sess-urgent')
    expect(
      urgentLink.compareDocumentPosition(lateLink) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
  })
})
