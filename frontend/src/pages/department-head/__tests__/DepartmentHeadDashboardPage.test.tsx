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
})
