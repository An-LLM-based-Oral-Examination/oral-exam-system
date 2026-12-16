import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AdminLayout } from '../AdminLayout'
import { useAuth } from '@/hooks/useAuth'
import { useStudentNotifications } from '@/hooks/useStudentNotifications'

vi.mock('@/hooks/useAuth', () => ({
  useAuth: vi.fn(),
}))

vi.mock('@/hooks/useStudentNotifications', () => ({
  useStudentNotifications: vi.fn(),
}))

const originalInnerWidth = window.innerWidth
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

describe('AdminLayout', () => {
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

  it('renders grouped Admin navigation sections and updates notification subscription on account switch', () => {
    mockResponsiveViewport(1280)
    vi.mocked(useAuth).mockReturnValue({
      user: {
        id: 'admin-user-1',
        email: 'admin1@fpt.edu.vn',
        fullName: 'Quản trị viên 1',
        role: 'Admin',
      },
      hasRole: () => true,
      logout: vi.fn(async () => undefined),
    } as never)

    const { rerender } = render(
      <MemoryRouter initialEntries={['/admin/dashboard']}>
        <AdminLayout>
          <div>Dashboard</div>
        </AdminLayout>
      </MemoryRouter>,
    )

    expect(screen.getByText('Giám sát & Tài khoản')).toBeInTheDocument()
    expect(screen.getByText('Học thuật')).toBeInTheDocument()
    expect(screen.getByText('Hệ thống & Sự cố')).toBeInTheDocument()
    expect(screen.getByText('Tài khoản')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Tổng quan' })).toHaveAttribute('href', '/admin/dashboard')
    expect(screen.getByRole('link', { name: 'Hiệu chuẩn điểm AI' })).toHaveAttribute(
      'href',
      '/admin/ai-calibration',
    )
    expect(screen.getByRole('link', { name: 'Người dùng' })).toHaveAttribute('href', '/admin/users')
    expect(screen.getByRole('link', { name: 'Học kỳ' })).toHaveAttribute('href', '/admin/semesters')
    expect(screen.getByRole('link', { name: 'Môn học & CLO' })).toHaveAttribute('href', '/admin/courses')
    expect(screen.getByRole('link', { name: 'Cấu hình luyện tập' })).toHaveAttribute(
      'href',
      '/admin/configs',
    )
    expect(screen.getByRole('link', { name: 'Thông báo hệ thống' })).toHaveAttribute(
      'href',
      '/admin/notifications',
    )
    expect(screen.getByRole('link', { name: 'Nhật ký kiểm toán' })).toHaveAttribute(
      'href',
      '/admin/audit-logs',
    )
    expect(screen.getByRole('link', { name: 'Bài chấm cần xử lý' })).toHaveAttribute(
      'href',
      '/admin/dlq',
    )
    expect(screen.getByRole('link', { name: 'Hồ sơ & Đổi mật khẩu' })).toHaveAttribute(
      'href',
      '/profile',
    )

    expect(useStudentNotifications).toHaveBeenLastCalledWith(false, true, 'admin-user-1')

    vi.mocked(useAuth).mockReturnValue({
      user: {
        id: 'admin-user-2',
        email: 'admin2@fpt.edu.vn',
        fullName: 'Quản trị viên 2',
        role: 'Admin',
      },
      hasRole: () => true,
      logout: vi.fn(async () => undefined),
    } as never)

    rerender(
      <MemoryRouter initialEntries={['/admin/dashboard']}>
        <AdminLayout>
          <div>Dashboard</div>
        </AdminLayout>
      </MemoryRouter>,
    )

    expect(useStudentNotifications).toHaveBeenLastCalledWith(false, true, 'admin-user-2')
  })

  it('keeps mobile drawer open on mobile-range resize (< 768px) and closes automatically on desktop resize (>= 768px)', () => {
    mockResponsiveViewport(375)
    vi.mocked(useAuth).mockReturnValue({
      user: {
        id: 'admin-mobile-1',
        email: 'admin.mobile@fpt.edu.vn',
        fullName: 'Quản trị viên',
        role: 'Admin',
      },
      hasRole: () => true,
      logout: vi.fn(async () => undefined),
    } as never)

    const { container } = render(
      <MemoryRouter initialEntries={['/admin/dashboard']}>
        <AdminLayout>
          <div>Dashboard</div>
        </AdminLayout>
      </MemoryRouter>,
    )

    const openMenuButton = screen.getByRole('button', { name: 'Mở menu Quản trị' })
    const backdrop = container.querySelector(
      'button[aria-label="Đóng menu Quản trị"]',
    ) as HTMLButtonElement | null
    const sidebar = container.querySelector(
      'aside[aria-label="Điều hướng Quản trị viên"]',
    ) as HTMLElement | null
    expect(backdrop).not.toBeNull()
    expect(sidebar).not.toBeNull()
    expect(backdrop).toBeDisabled()
    expect(sidebar).toHaveClass('-translate-x-full')

    fireEvent.click(openMenuButton)
    expect(backdrop).toBeEnabled()
    expect(backdrop).toHaveAttribute('aria-hidden', 'false')
    expect(sidebar).toHaveClass('translate-x-0')

    Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: 412 })
    fireEvent(window, new Event('resize'))
    expect(backdrop).toBeEnabled()
    expect(backdrop).toHaveAttribute('aria-hidden', 'false')
    expect(sidebar).toHaveClass('translate-x-0')

    Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: 1024 })
    fireEvent(window, new Event('resize'))
    expect(backdrop).toBeDisabled()
    expect(backdrop).toHaveAttribute('aria-hidden', 'true')
    expect(sidebar).toHaveClass('-translate-x-full')
  })

  it('hides Admin navigation links when user does not have Admin role', () => {
    mockResponsiveViewport(1280)
    vi.mocked(useAuth).mockReturnValue({
      user: {
        id: 'student-1',
        email: 'student@fpt.edu.vn',
        fullName: 'Sinh viên',
        role: 'Student',
      },
      hasRole: () => false,
      logout: vi.fn(async () => undefined),
    } as never)

    render(
      <MemoryRouter initialEntries={['/admin/dashboard']}>
        <AdminLayout>
          <div>Forbidden</div>
        </AdminLayout>
      </MemoryRouter>,
    )

    expect(screen.queryByRole('link', { name: 'Người dùng' })).toBeNull()
    expect(screen.queryByText('Giám sát & Tài khoản')).toBeNull()
  })

  it('guards against duplicate logout clicks and settles cleanly when Admin logout rejects', async () => {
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
        id: 'admin-logout-1',
        email: 'admin.logout@fpt.edu.vn',
        fullName: 'Quản trị viên',
        role: 'Admin',
      },
      hasRole: () => true,
      logout: logoutMock,
    } as never)

    render(
      <MemoryRouter initialEntries={['/admin/dashboard']}>
        <AdminLayout>
          <div>Dashboard</div>
        </AdminLayout>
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
