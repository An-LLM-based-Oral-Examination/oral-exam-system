import { render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { AdminOverviewPage } from '../AdminOverviewPage'
import { adminService } from '@/services/admin.service'

vi.mock('@/services/admin.service', () => ({
  adminService: {
    getUsers: vi.fn(),
    getSemesters: vi.fn(),
    getCourses: vi.fn(),
    getRuntimeDiagnostics: vi.fn(),
  },
}))

describe('AdminOverviewPage', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(adminService.getUsers).mockResolvedValue({
      items: [],
      totalCount: 42,
      page: 1,
      pageSize: 1,
      totalPages: 42,
    })
    vi.mocked(adminService.getSemesters).mockResolvedValue([
      {
        id: 'sem-1',
        code: 'FA26',
        name: 'Fall 2026',
        startDate: '2026-09-01',
        endDate: '2026-12-31',
        isActive: true,
        createdAt: '2026-08-01T00:00:00Z',
      },
      {
        id: 'sem-2',
        code: 'SU26',
        name: 'Summer 2026',
        startDate: '2026-05-01',
        endDate: '2026-08-31',
        isActive: false,
        createdAt: '2026-04-01T00:00:00Z',
      },
    ])
    vi.mocked(adminService.getCourses).mockResolvedValue([
      {
        id: 'c-1',
        code: 'PRN231',
        name: 'Cross-Platform',
        credits: 3,
        maxMockExamsPerDay: 3,
        mockExamDurationMinutes: 30,
        mockExamTotalQuestions: 5,
        hasFollowUp: false,
        examInputMode: 'VoiceWithTranscriptEdit',
        isActive: true,
      },
    ])
    vi.mocked(adminService.getRuntimeDiagnostics).mockResolvedValue({
      timestamp: '2026-11-18T12:00:00Z',
      uptime: '0.01:00:00',
      boundedChannels: { gradingQueue: { count: 4, capacity: 1000 } },
      deadLetterQueue: {
        totalPending: 7,
        byFlowType: { practice: 1, mockExam: 2, inClassExam: 4 },
      },
      abuseMetrics: { requests: 10, rejected: 0, loginLockouts: 0 },
      performance: {
        totalRequests: 10,
        serverErrors5xx: 0,
        serverErrorRatePercent: 0,
        averageLatencyMs: 12.5,
        p95LatencyMs: 25.0,
      },
      system: { workingSetMb: 120, gcTotalMemoryMb: 40, threadCount: 12 },
    })
  })

  it('renders academic KPI strip, academic attention block, quick nav strictly within /admin/*, and hides DevOps panels', async () => {
    render(
      <MemoryRouter>
        <AdminOverviewPage />
      </MemoryRouter>,
    )

    await waitFor(() => {
      expect(screen.getByText('42')).toBeInTheDocument()
      expect(screen.getByText('1/2')).toBeInTheDocument()
      expect(screen.getByText('1/1')).toBeInTheDocument()
      expect(screen.getAllByText('Bài chấm cần xử lý lại').length).toBeGreaterThanOrEqual(2)
      expect(screen.getByText('7')).toBeInTheDocument()
      expect(screen.getByText('Luyện tập: 1 · Thi thử: 2 · Kiểm tra lớp: 4')).toBeInTheDocument()
    })

    // Must NOT render DevOps panels or technical jargon
    expect(screen.queryByText(/Hiệu năng HTTP API/i)).toBeNull()
    expect(screen.queryByText(/Working Set/i)).toBeNull()
    expect(screen.queryByText(/GC Heap/i)).toBeNull()
    expect(screen.queryByText(/Bảo vệ API và đăng nhập/i)).toBeNull()
    expect(screen.queryByText(/Lỗi 5xx/i)).toBeNull()
    expect(screen.queryByText(/MF-01/i)).toBeNull()
    expect(screen.queryByText(/DLQ/i)).toBeNull()

    // Academic status block shows active semester, unassigned course warning, and grading breakdown
    expect(screen.getByText('Tình trạng học thuật cần lưu ý')).toBeInTheDocument()
    expect(screen.getByText('FA26')).toBeInTheDocument()
    expect(screen.getByText(/Fall 2026/)).toBeInTheDocument()
    expect(screen.getByText('1 môn chưa phân công')).toBeInTheDocument()
    expect(screen.getByText('PRN231')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /Phân công ngay/i })).toHaveAttribute(
      'href',
      '/admin/courses',
    )
    expect(screen.getByRole('link', { name: /Xử lý bài chấm lỗi/i })).toHaveAttribute(
      'href',
      '/admin/dlq',
    )

    const links = screen.getAllByRole('link').map((el) => el.getAttribute('href'))
    expect(links.length).toBeGreaterThanOrEqual(10)
    expect(links.every((href) => href?.startsWith('/admin/'))).toBe(true)
    expect(links.some((href) => href?.includes('official-exam') || href?.includes('appeals'))).toBe(
      false,
    )

    const quickNavLink = screen.getByRole('link', { name: 'Người dùng' })
    expect(quickNavLink).toHaveClass('border-[#7290B0]')
    expect(quickNavLink.className).not.toContain('border-[#9EB7D2]')
  })

  it('handles partial Promise.allSettled failure gracefully and preserves working panels', async () => {
    vi.mocked(adminService.getUsers).mockRejectedValueOnce({
      status: 503,
      detail: 'Dịch vụ người dùng tạm thời quá tải.',
    })

    render(
      <MemoryRouter>
        <AdminOverviewPage />
      </MemoryRouter>,
    )

    expect(await screen.findByText('1/2')).toBeInTheDocument()
    expect(screen.queryByText('Dịch vụ người dùng tạm thời quá tải.')).not.toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(screen.getByText('Tình trạng học thuật cần lưu ý')).toBeInTheDocument()
  })

  it('escalates grading issues KPI card by pending count (>=5 danger, 1..4 warning, 0 default) without showing 5xx badges', async () => {
    vi.mocked(adminService.getRuntimeDiagnostics).mockResolvedValueOnce({
      timestamp: '2026-11-18T12:00:00Z',
      uptime: '0.01:00:00',
      boundedChannels: { gradingQueue: { count: 4, capacity: 1000 } },
      deadLetterQueue: {
        totalPending: 6,
        byFlowType: { practice: 2, mockExam: 1, inClassExam: 3 },
      },
      abuseMetrics: { requests: 10, rejected: 0, loginLockouts: 0 },
      performance: {
        totalRequests: 10,
        serverErrors5xx: 3,
        serverErrorRatePercent: 30,
        averageLatencyMs: 12.5,
        p95LatencyMs: 25.0,
      },
      system: { workingSetMb: 120, gcTotalMemoryMb: 40, threadCount: 12 },
    })

    render(
      <MemoryRouter>
        <AdminOverviewPage />
      </MemoryRouter>,
    )

    await screen.findByText('Luyện tập: 2 · Thi thử: 1 · Kiểm tra lớp: 3')
    expect(screen.queryByText(/Lỗi 5xx/i)).toBeNull()

    const kpiCard = screen.getAllByText('Bài chấm cần xử lý lại')[0].closest('article')!
    expect(kpiCard).toHaveClass('border-rose-400', 'bg-rose-50')
    expect(kpiCard).not.toHaveClass('border-t-[3px]')
    expect(screen.getByRole('link', { name: 'Xem bài chấm lỗi' })).toHaveAttribute(
      'href',
      '/admin/dlq',
    )
  })

  it('sanitizes runtime-diagnostics error text inside grading issues card', async () => {
    vi.mocked(adminService.getRuntimeDiagnostics).mockRejectedValueOnce({
      status: 403,
      detail: 'FORBIDDEN: Bạn không có quyền xem thống kê vận hành (OFFICIAL_EXAM).',
    })

    render(
      <MemoryRouter>
        <AdminOverviewPage />
      </MemoryRouter>,
    )

    expect(
      await screen.findByText('Bạn không có quyền xem thống kê vận hành.'),
    ).toBeInTheDocument()
    expect(screen.queryByText(/FORBIDDEN:/i)).toBeNull()
    expect(screen.queryByText(/OFFICIAL_EXAM/i)).toBeNull()
  })
})
