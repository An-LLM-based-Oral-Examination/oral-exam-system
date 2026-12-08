import { render } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ExaminationOfficerLayout } from '../ExaminationOfficerLayout'
import { useAuth } from '@/hooks/useAuth'
import { useStudentNotifications } from '@/hooks/useStudentNotifications'

vi.mock('@/hooks/useAuth', () => ({
  useAuth: vi.fn(),
}))

vi.mock('@/hooks/useStudentNotifications', () => ({
  useStudentNotifications: vi.fn(),
}))

describe('ExaminationOfficerLayout', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(useStudentNotifications).mockReturnValue({
      items: [],
      unreadCount: 0,
      totalCount: 0,
      page: 1,
      isLoading: false,
      isLoadingMore: false,
      error: null,
      hasMore: false,
      refresh: vi.fn(),
      loadMore: vi.fn(),
      markRead: vi.fn(),
      markAllRead: vi.fn(),
    } as never)
  })

  it('passes active EO user id to useStudentNotifications and updates on account switch', () => {
    vi.mocked(useAuth).mockReturnValue({
      user: {
        id: 'eo-user-1',
        email: 'eo1@fpt.edu.vn',
        fullName: 'Cán bộ Khảo thí 1',
        role: 'ExaminationOfficer',
      },
      hasRole: () => true,
      logout: vi.fn(async () => undefined),
    } as never)

    const { rerender } = render(
      <MemoryRouter initialEntries={['/examination-officer/dashboard']}>
        <ExaminationOfficerLayout>
          <div>Dashboard</div>
        </ExaminationOfficerLayout>
      </MemoryRouter>,
    )

    expect(useStudentNotifications).toHaveBeenLastCalledWith(false, true, 'eo-user-1')

    vi.mocked(useAuth).mockReturnValue({
      user: {
        id: 'eo-user-2',
        email: 'eo2@fpt.edu.vn',
        fullName: 'Cán bộ Khảo thí 2',
        role: 'ExaminationOfficer',
      },
      hasRole: () => true,
      logout: vi.fn(async () => undefined),
    } as never)

    rerender(
      <MemoryRouter initialEntries={['/examination-officer/dashboard']}>
        <ExaminationOfficerLayout>
          <div>Dashboard</div>
        </ExaminationOfficerLayout>
      </MemoryRouter>,
    )

    expect(useStudentNotifications).toHaveBeenLastCalledWith(false, true, 'eo-user-2')
  })
})
