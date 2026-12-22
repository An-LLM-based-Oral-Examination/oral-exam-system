import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ExaminationOfficerLayout } from '../ExaminationOfficerLayout'
import { useAuth } from '@/hooks/useAuth'
import { useStudentNotifications } from '@/hooks/useStudentNotifications'

vi.mock('@/hooks/useAuth', () => ({
  useAuth: vi.fn(),
}))

vi.mock('@/hooks/useStudentNotifications', () => ({
  useStudentNotifications: vi.fn(),
}))

const originalInnerWidth = window.innerWidth
vi.mock('@/services/incidentCenter.service', () => ({ incidentSummary: async () => [] }))
vi.mock('@/services/signalr.service', () => ({
  createAntiCheatHubConnection: () => ({
    start: async () => {},
    stop: async () => {},
    invoke: async () => {},
    on: vi.fn(),
    off: vi.fn(),
    onreconnected: vi.fn(),
    onclose: vi.fn(),
  }),
}))
const originalMatchMedia = window.matchMedia

function mockResponsiveViewport(initialWidth: number) {
  Object.defineProperty(window, 'innerWidth', {
    configurable: true,
    writable: true,
    value: initialWidth,
  })

  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    writable: true,
    value: vi.fn().mockImplementation((query: string) => ({
      get matches() {
        if (query === '(min-width: 768px)') {
          return window.innerWidth >= 768
        }
        return false
      },
      media: query,
      onchange: null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })),
  })
}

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

  afterEach(() => {
    window.localStorage.removeItem('oes:sidebar-collapsed')
    Object.defineProperty(window, 'innerWidth', {
      configurable: true,
      writable: true,
      value: originalInnerWidth,
    })
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      writable: true,
      value: originalMatchMedia,
    })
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
    expect(screen.getByText('Tài khoản')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Hồ sơ & Đổi mật khẩu' })).toHaveAttribute(
      'href',
      '/profile',
    )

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

  it('keeps mobile drawer open on mobile-range resize (< 768px) and closes automatically on desktop resize (>= 768px)', () => {
    mockResponsiveViewport(375)
    vi.mocked(useAuth).mockReturnValue({
      user: {
        id: 'eo-mobile-1',
        email: 'eo.mobile@fpt.edu.vn',
        fullName: 'Cán bộ Khảo thí',
        role: 'ExaminationOfficer',
      },
      hasRole: () => true,
      logout: vi.fn(async () => undefined),
    } as never)

    const { container } = render(
      <MemoryRouter initialEntries={['/examination-officer/dashboard']}>
        <ExaminationOfficerLayout>
          <div>Dashboard</div>
        </ExaminationOfficerLayout>
      </MemoryRouter>,
    )

    const openMenuButton = screen.getByRole('button', { name: 'Mở menu Khảo thí' })
    const backdrop = container.querySelector(
      'button[aria-label="Đóng menu Khảo thí"]',
    ) as HTMLButtonElement | null
    const sidebar = container.querySelector(
      'aside[aria-label="Điều hướng Cán bộ Khảo thí"]',
    ) as HTMLElement | null
    expect(backdrop).not.toBeNull()
    expect(sidebar).not.toBeNull()
    expect(backdrop).toBeDisabled()
    expect(sidebar).toHaveClass('-translate-x-full')

    fireEvent.click(openMenuButton)
    expect(backdrop).toBeEnabled()
    expect(backdrop).toHaveAttribute('aria-hidden', 'false')
    expect(sidebar).toHaveClass('translate-x-0')

    // Mobile-range resize (< 768px, e.g. virtual keyboard / address bar change) must keep drawer open
    Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: 412 })
    fireEvent(window, new Event('resize'))
    expect(backdrop).toBeEnabled()
    expect(backdrop).toHaveAttribute('aria-hidden', 'false')
    expect(sidebar).toHaveClass('translate-x-0')

    // Desktop-range resize (>= 768px) must automatically close mobileOpen
    Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: 1024 })
    fireEvent(window, new Event('resize'))
    expect(backdrop).toBeDisabled()
    expect(backdrop).toHaveAttribute('aria-hidden', 'true')
    expect(sidebar).toHaveClass('-translate-x-full')
  })

  it('requires ConfirmDialog confirmation before logging out and persists sidebar collapse state', async () => {
    mockResponsiveViewport(1280)
    window.localStorage.removeItem('oes:sidebar-collapsed')
    const logoutMock = vi.fn(async () => undefined)
    vi.mocked(useAuth).mockReturnValue({
      user: {
        id: 'eo-confirm-1',
        email: 'eo.confirm@fpt.edu.vn',
        fullName: 'Cán bộ Khảo thí',
        role: 'ExaminationOfficer',
      },
      hasRole: () => true,
      logout: logoutMock,
    } as never)

    render(
      <MemoryRouter initialEntries={['/examination-officer/dashboard']}>
        <ExaminationOfficerLayout>
          <div>Dashboard</div>
        </ExaminationOfficerLayout>
      </MemoryRouter>,
    )

    fireEvent.click(screen.getByRole('button', { name: 'Đăng xuất' }))
    expect(logoutMock).not.toHaveBeenCalled()
    expect(screen.getByText('Đăng xuất khỏi hệ thống?')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Ở lại' }))
    expect(logoutMock).not.toHaveBeenCalled()
    expect(screen.queryByText('Đăng xuất khỏi hệ thống?')).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Đăng xuất' }))
    const confirmButtons = screen.getAllByRole('button', { name: 'Đăng xuất' })
    fireEvent.click(confirmButtons[confirmButtons.length - 1])
    expect(logoutMock).toHaveBeenCalledTimes(1)
    await waitFor(() => {
      expect(screen.queryByText('Đăng xuất khỏi hệ thống?')).not.toBeInTheDocument()
    })

    fireEvent.click(screen.getByRole('button', { name: 'Thu gọn thanh điều hướng' }))
    expect(window.localStorage.getItem('oes:sidebar-collapsed')).toBe('1')
  })

  it('guards against duplicate logout clicks and settles cleanly when logout rejects', async () => {
    mockResponsiveViewport(1280)
    let rejectLogout!: (reason: Error) => void
    const logoutMock = vi.fn(
      () =>
        new Promise<void>((_, reject) => {
          rejectLogout = reject
        }),
    )
    vi.mocked(useAuth).mockReturnValue({
      user: {
        id: 'eo-reject-1',
        email: 'eo.reject@fpt.edu.vn',
        fullName: 'Cán bộ Khảo thí',
        role: 'ExaminationOfficer',
      },
      hasRole: () => true,
      logout: logoutMock,
    } as never)

    render(
      <MemoryRouter initialEntries={['/examination-officer/dashboard']}>
        <ExaminationOfficerLayout>
          <div>Dashboard</div>
        </ExaminationOfficerLayout>
      </MemoryRouter>,
    )

    fireEvent.click(screen.getByRole('button', { name: 'Đăng xuất' }))
    const confirmButtons = screen.getAllByRole('button', { name: 'Đăng xuất' })
    const confirmButton = confirmButtons[confirmButtons.length - 1]
    fireEvent.click(confirmButton)
    fireEvent.click(confirmButton)
    expect(logoutMock).toHaveBeenCalledTimes(1)

    rejectLogout(new Error('Network failure'))
    await waitFor(() => {
      expect(screen.queryByText('Đăng xuất khỏi hệ thống?')).not.toBeInTheDocument()
    })
  })
})
