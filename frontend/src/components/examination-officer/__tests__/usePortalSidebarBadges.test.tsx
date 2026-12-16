import { StrictMode } from 'react'
import { act, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useAdminSidebarBadges, useOfficerSidebarBadges } from '../usePortalSidebarBadges'
import { adminService } from '@/services/admin.service'
import { appealsService } from '@/services/appeals.service'
import { deadLetterQueueService } from '@/services/deadLetterQueue.service'
import { officialExamService } from '@/services/officialExam.service'

vi.mock('@/services/admin.service', () => ({
  adminService: {
    getCourses: vi.fn(),
    getRuntimeDiagnostics: vi.fn(),
  },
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

function AdminBadgeProbe({ enabled, pathname }: { enabled: boolean; pathname: string }) {
  const badges = useAdminSidebarBadges(enabled, pathname)
  return (
    <div>
      <span data-testid="admin-unassigned">{badges.unassignedCourses}</span>
      <span data-testid="admin-dlq">{badges.dlq}</span>
    </div>
  )
}

function OfficerBadgeProbe({ enabled, pathname }: { enabled: boolean; pathname: string }) {
  const badges = useOfficerSidebarBadges(enabled, pathname)
  return (
    <div>
      <span data-testid="eo-exams">{badges.exams}</span>
      <span data-testid="eo-dlq">{badges.dlq}</span>
    </div>
  )
}

function createDeferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

describe('usePortalSidebarBadges', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.stubEnv('MODE', 'development')
  })

  afterEach(() => {
    vi.unstubAllEnvs()
    vi.useRealTimers()
  })

  it('populates Admin sidebar badges under React StrictMode with a single flight and honors 30s cooldown', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-15T10:00:00Z'))

    const coursesDeferred = createDeferred<Awaited<ReturnType<typeof adminService.getCourses>>>()
    const diagDeferred = createDeferred<Awaited<ReturnType<typeof adminService.getRuntimeDiagnostics>>>()

    vi.mocked(adminService.getCourses).mockReturnValueOnce(coursesDeferred.promise)
    vi.mocked(adminService.getRuntimeDiagnostics).mockReturnValueOnce(diagDeferred.promise)

    const { rerender } = render(
      <StrictMode>
        <AdminBadgeProbe enabled pathname="/admin/dashboard" />
      </StrictMode>,
    )

    // StrictMode mount -> unmount -> remount must not trigger duplicate in-flight requests
    expect(adminService.getCourses).toHaveBeenCalledTimes(1)
    expect(adminService.getRuntimeDiagnostics).toHaveBeenCalledTimes(1)

    // Rapid route change while request is still in-flight must also stay single-flight
    rerender(
      <StrictMode>
        <AdminBadgeProbe enabled pathname="/admin/users" />
      </StrictMode>,
    )
    expect(adminService.getCourses).toHaveBeenCalledTimes(1)

    await act(async () => {
      coursesDeferred.resolve([
        {
          id: 'c-1',
          code: 'PRN231',
          name: 'PRN231',
          credits: 3,
          maxMockExamsPerDay: 3,
          mockExamDurationMinutes: 30,
          mockExamTotalQuestions: 5,
          hasFollowUp: false,
          examInputMode: 'VoiceOnly',
          isActive: true,
        },
      ])
      diagDeferred.resolve({
        timestamp: '2026-12-15T10:00:00Z',
        uptime: '0.00:10:00',
        boundedChannels: { gradingQueue: { count: 0, capacity: 1000 } },
        deadLetterQueue: {
          totalPending: 5,
          byFlowType: { practice: 1, mockExam: 1, inClassExam: 1, officialExam: 2 },
        },
        abuseMetrics: { requests: 1, rejected: 0, loginLockouts: 0 },
        performance: {
          totalRequests: 1,
          serverErrors5xx: 0,
          serverErrorRatePercent: 0,
          averageLatencyMs: 1,
          p95LatencyMs: 2,
        },
        system: { workingSetMb: 50, gcTotalMemoryMb: 20, threadCount: 4 },
      })
      await Promise.resolve()
    })

    expect(screen.getByTestId('admin-unassigned')).toHaveTextContent('1')
    expect(screen.getByTestId('admin-dlq')).toHaveTextContent('3')

    // Within 30s cooldown, route change should NOT refetch
    vi.advanceTimersByTime(10_000)
    rerender(
      <StrictMode>
        <AdminBadgeProbe enabled pathname="/admin/courses" />
      </StrictMode>,
    )
    expect(adminService.getCourses).toHaveBeenCalledTimes(1)

    // After 30s cooldown, route change refetches cleanly
    vi.mocked(adminService.getCourses).mockResolvedValueOnce([])
    vi.mocked(adminService.getRuntimeDiagnostics).mockResolvedValueOnce({
      timestamp: '2026-12-15T10:01:00Z',
      uptime: '0.00:11:00',
      boundedChannels: { gradingQueue: { count: 0, capacity: 1000 } },
      deadLetterQueue: {
        totalPending: 0,
        byFlowType: { practice: 0, mockExam: 0, inClassExam: 0, officialExam: 0 },
      },
      abuseMetrics: { requests: 1, rejected: 0, loginLockouts: 0 },
      performance: {
        totalRequests: 1,
        serverErrors5xx: 0,
        serverErrorRatePercent: 0,
        averageLatencyMs: 1,
        p95LatencyMs: 2,
      },
      system: { workingSetMb: 50, gcTotalMemoryMb: 20, threadCount: 4 },
    })

    vi.advanceTimersByTime(21_000)
    await act(async () => {
      rerender(
        <StrictMode>
          <AdminBadgeProbe enabled pathname="/admin/dlq" />
        </StrictMode>,
      )
      await Promise.resolve()
    })

    expect(adminService.getCourses).toHaveBeenCalledTimes(2)
    expect(screen.getByTestId('admin-unassigned')).toHaveTextContent('0')
    expect(screen.getByTestId('admin-dlq')).toHaveTextContent('0')
  })

  it('does not lock the 30s cooldown when all requests fail and resets cache when disabled', async () => {
    vi.mocked(adminService.getCourses).mockRejectedValueOnce(new Error('network'))
    vi.mocked(adminService.getRuntimeDiagnostics).mockRejectedValueOnce(new Error('network'))

    const { rerender } = render(<AdminBadgeProbe enabled pathname="/admin/dashboard" />)
    await act(async () => {
      await Promise.resolve()
    })
    expect(adminService.getCourses).toHaveBeenCalledTimes(1)

    // Immediate retry on next navigation must NOT be blocked by 30s cooldown
    vi.mocked(adminService.getCourses).mockResolvedValueOnce([])
    vi.mocked(adminService.getRuntimeDiagnostics).mockResolvedValueOnce({
      timestamp: '2026-12-15T10:00:05Z',
      uptime: '0.00:10:05',
      boundedChannels: { gradingQueue: { count: 0, capacity: 1000 } },
      deadLetterQueue: {
        totalPending: 2,
        byFlowType: { practice: 2, mockExam: 0, inClassExam: 0, officialExam: 0 },
      },
      abuseMetrics: { requests: 1, rejected: 0, loginLockouts: 0 },
      performance: {
        totalRequests: 1,
        serverErrors5xx: 0,
        serverErrorRatePercent: 0,
        averageLatencyMs: 1,
        p95LatencyMs: 2,
      },
      system: { workingSetMb: 50, gcTotalMemoryMb: 20, threadCount: 4 },
    })

    await act(async () => {
      rerender(<AdminBadgeProbe enabled pathname="/admin/users" />)
      await Promise.resolve()
    })
    expect(adminService.getCourses).toHaveBeenCalledTimes(2)
    expect(screen.getByTestId('admin-dlq')).toHaveTextContent('2')

    // Disabling resets cooldown so re-enabling (e.g. account switch) fetches immediately
    vi.mocked(adminService.getCourses).mockResolvedValueOnce([])
    vi.mocked(adminService.getRuntimeDiagnostics).mockResolvedValueOnce({
      timestamp: '2026-12-15T10:00:06Z',
      uptime: '0.00:10:06',
      boundedChannels: { gradingQueue: { count: 0, capacity: 1000 } },
      deadLetterQueue: {
        totalPending: 0,
        byFlowType: { practice: 0, mockExam: 0, inClassExam: 0, officialExam: 0 },
      },
      abuseMetrics: { requests: 1, rejected: 0, loginLockouts: 0 },
      performance: {
        totalRequests: 1,
        serverErrors5xx: 0,
        serverErrorRatePercent: 0,
        averageLatencyMs: 1,
        p95LatencyMs: 2,
      },
      system: { workingSetMb: 50, gcTotalMemoryMb: 20, threadCount: 4 },
    })

    rerender(<AdminBadgeProbe enabled={false} pathname="/login" />)
    expect(screen.getByTestId('admin-dlq')).toHaveTextContent('0')

    await act(async () => {
      rerender(<AdminBadgeProbe enabled pathname="/admin/dashboard" />)
      await Promise.resolve()
    })
    expect(adminService.getCourses).toHaveBeenCalledTimes(3)
    expect(screen.getByTestId('admin-dlq')).toHaveTextContent('0')
  })

  it('populates Officer sidebar badges under StrictMode and tolerates missing status fields', async () => {
    vi.mocked(officialExamService.getSessions).mockResolvedValueOnce([
      { id: 's1' } as never,
      { id: 's2' } as never,
    ])
    vi.mocked(officialExamService.getShifts).mockResolvedValueOnce([
      { id: 'sh1', status: undefined as unknown as string } as never,
    ])
    vi.mocked(appealsService.list).mockResolvedValueOnce([
      { id: 'a1', status: undefined as unknown as string } as never,
    ])
    vi.mocked(deadLetterQueueService.listForExaminationOfficer).mockResolvedValueOnce([
      { id: 'd1' } as never,
    ])

    await act(async () => {
      render(
        <StrictMode>
          <OfficerBadgeProbe enabled pathname="/examination-officer/dashboard" />
        </StrictMode>,
      )
      await Promise.resolve()
    })

    expect(officialExamService.getSessions).toHaveBeenCalledTimes(1)
    expect(screen.getByTestId('eo-exams')).toHaveTextContent('2')
    expect(screen.getByTestId('eo-dlq')).toHaveTextContent('1')
  })
})
