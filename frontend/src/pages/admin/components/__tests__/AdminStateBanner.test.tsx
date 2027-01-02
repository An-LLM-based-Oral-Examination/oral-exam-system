import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AuthProvider } from '@/context/AuthContext'
import { useAuth } from '@/hooks/useAuth'
import type { NormalizedProblem } from '@/lib/problemDetails'
import { LoginPage } from '@/pages/auth/LoginPage'
import { adminUi } from '@/pages/admin/components/adminUi'
import apiClient from '@/services/api.client'
import { authService } from '@/services/auth.service'
import { AdminStateBanner } from '../AdminStateBanner'

vi.mock('@/pages/auth/LoginThreeScene', () => ({
  LoginThreeScene: () => null,
}))

const problem401: NormalizedProblem = {
  status: 401,
  title: 'Unauthorized',
  detail: 'Phiên đăng nhập đã hết hạn.',
  errorCode: 'UNAUTHORIZED',
  traceId: null,
  fieldErrors: {},
  fieldMessages: [],
  isAuthError: true,
  isConflict: false,
  isGone: false,
  isRateLimited: false,
}

const adminUser = {
  id: '00000000-0000-0000-0000-000000000099',
  email: 'admin@fpt.edu.vn',
  fullName: 'Quản trị viên',
  role: 'Admin' as const,
  mustChangePassword: false,
}

function AuthenticatedAdminBannerHarness() {
  const { isAuthenticated, isLoading } = useAuth()
  return (
    <div>
      <output data-testid="auth-state">
        {isLoading ? 'loading' : isAuthenticated ? 'authenticated' : 'anonymous'}
      </output>
      <AdminStateBanner problem={problem401} />
    </div>
  )
}

describe('AdminStateBanner 401 re-login', () => {
  beforeEach(() => {
    sessionStorage.clear()
    localStorage.clear()
  })

  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
    sessionStorage.clear()
    localStorage.clear()
  })

  it('clears AuthProvider session on 401 re-login link click and stays on /login without bouncing back to /', async () => {
    sessionStorage.setItem('access_token', 'active.admin.token')
    sessionStorage.setItem('user_profile', JSON.stringify(adminUser))

    vi.spyOn(apiClient, 'get').mockResolvedValue({
      data: {
        ...adminUser,
        role: 'admin',
        isActive: true,
      },
      config: { headers: { Authorization: 'Bearer active.admin.token' } },
    })
    vi.spyOn(apiClient, 'post').mockResolvedValue({ data: {} })
    const logoutSpy = vi.spyOn(authService, 'logout')

    render(
      <AuthProvider>
        <MemoryRouter initialEntries={['/admin/users']}>
          <Routes>
            <Route path="/" element={<div data-testid="portal-home">Portal Home</div>} />
            <Route path="/admin/users" element={<AuthenticatedAdminBannerHarness />} />
            <Route path="/login" element={<LoginPage />} />
          </Routes>
        </MemoryRouter>
      </AuthProvider>,
    )

    await waitFor(() => {
      expect(screen.getByTestId('auth-state')).toHaveTextContent('authenticated')
    })

    const reLoginLink = screen.getByRole('link', { name: 'Đăng nhập lại' })
    expect(reLoginLink).toHaveAttribute('href', '/login')
    expect(reLoginLink).toHaveClass('border-rose-500')
    expect(reLoginLink.className).not.toContain('border-rose-400')

    fireEvent.click(reLoginLink)

    expect(await screen.findByText('Cổng đăng nhập')).toBeInTheDocument()
    expect(screen.queryByTestId('portal-home')).toBeNull()
    expect(logoutSpy).toHaveBeenCalledTimes(1)
    expect(sessionStorage.getItem('access_token')).toBeNull()
    expect(sessionStorage.getItem('user_profile')).toBeNull()
  })

  it('falls back to authService.clearSession without throwing when rendered outside AuthProvider', () => {
    sessionStorage.setItem('access_token', 'stale.admin.token')
    sessionStorage.setItem('user_profile', JSON.stringify(adminUser))
    const clearSessionSpy = vi.spyOn(authService, 'clearSession')

    render(
      <MemoryRouter initialEntries={['/admin/users']}>
        <AdminStateBanner problem={problem401} />
      </MemoryRouter>,
    )

    const reLoginLink = screen.getByRole('link', { name: 'Đăng nhập lại' })
    expect(reLoginLink).toHaveAttribute('href', '/login')
    expect(reLoginLink).toHaveClass('border-rose-500')
    expect(reLoginLink.className).not.toContain('border-rose-400')

    fireEvent.click(reLoginLink)

    expect(clearSessionSpy).toHaveBeenCalledTimes(1)
    expect(sessionStorage.getItem('access_token')).toBeNull()
    expect(sessionStorage.getItem('user_profile')).toBeNull()
  })

  it('uses WCAG 1.4.11 >= 3.0:1 borders on retry/neutral admin buttons, preserves 429 bg-[#fff8eb], and sets status icon strokeWidth=1.9', () => {
    const onRetry = vi.fn()
    const rateLimitedProblem: NormalizedProblem = {
      ...problem401,
      status: 429,
      title: 'Too Many Requests',
      detail: 'Quá giới hạn yêu cầu.',
      errorCode: 'RATE_LIMITED',
      isAuthError: false,
      isRateLimited: true,
    }

    const { rerender } = render(
      <MemoryRouter initialEntries={['/admin/users']}>
        <AdminStateBanner problem={rateLimitedProblem} onRetry={onRetry} />
      </MemoryRouter>,
    )

    const alert = screen.getByRole('alert')
    expect(alert.className).toContain('bg-[#fff8eb]')
    const retryBtn = screen.getByRole('button', { name: 'Thử lại' })
    expect(retryBtn).toHaveClass('border-[#7290B0]')
    expect(retryBtn.className).not.toContain('border-[#94A3B8]')

    expect(adminUi.btnSecondary).toContain('border-[#7290B0]')
    expect(adminUi.btnSubtle).toContain('border-[#7290B0]')
    expect(adminUi.btnRowNeutral).toContain('border-[#7290B0]')
    expect(adminUi.btnMobileNeutral).toContain('border-[#7290B0]')
    expect(adminUi.btnSecondary).not.toContain('border-[#94A3B8]')

    rerender(
      <MemoryRouter initialEntries={['/admin/users']}>
        <AdminStateBanner statusMessage="Đã lưu cấu hình thành công." />
      </MemoryRouter>,
    )

    const statusBanner = screen.getByRole('status')
    const statusIcon = statusBanner.querySelector('svg')
    expect(statusIcon).not.toBeNull()
    expect(statusIcon).toHaveAttribute('stroke-width', '1.9')
  })

  it('hides HTTP status badges and Trace ID on 4xx business errors and shows a Vietnamese support code only on 5xx errors', () => {
    const conflictProblem: NormalizedProblem = {
      ...problem401,
      status: 409,
      title: 'Conflict',
      detail: 'Không thể vô hiệu hóa học kỳ khi vẫn còn ca thi thật đang lên lịch hoặc đang diễn ra.',
      errorCode: 'CONFLICT',
      traceId: '216cf124-f3e7-4544-9936-fe9d338e7d20',
      isAuthError: false,
      isConflict: true,
    }

    const { rerender } = render(
      <MemoryRouter>
        <AdminStateBanner problem={conflictProblem} />
      </MemoryRouter>,
    )

    const conflictAlert = screen.getByRole('alert')
    expect(conflictAlert).toHaveTextContent(
      'Không thể vô hiệu hóa học kỳ khi vẫn còn ca thi thật đang lên lịch hoặc đang diễn ra.',
    )
    expect(conflictAlert).not.toHaveTextContent('[409]')
    expect(conflictAlert).not.toHaveTextContent(/Trace ID/i)
    expect(conflictAlert).not.toHaveTextContent('216cf124-f3e7-4544-9936-fe9d338e7d20')

    const serverProblem: NormalizedProblem = {
      ...conflictProblem,
      status: 500,
      title: 'Internal Server Error',
      detail: 'Đã xảy ra lỗi hệ thống. Vui lòng thử lại sau.',
      errorCode: 'INTERNAL_SERVER_ERROR',
      traceId: 'srv-trace-987654',
      isConflict: false,
    }

    rerender(
      <MemoryRouter>
        <AdminStateBanner problem={serverProblem} />
      </MemoryRouter>,
    )

    const serverAlert = screen.getByRole('alert')
    expect(serverAlert).toHaveTextContent('Đã xảy ra lỗi hệ thống. Vui lòng thử lại sau.')
    expect(serverAlert).not.toHaveTextContent('[500]')
    expect(serverAlert).not.toHaveTextContent(/Trace ID/i)
    expect(serverAlert).toHaveTextContent('Mã hỗ trợ: srv-trace-987654')
  })

  it('sanitizes raw problem.detail/errorMessage props and falls back when problem.detail is whitespace-only', () => {
    const { rerender } = render(
      <MemoryRouter>
        <AdminStateBanner
          problem={{ ...problem401, status: 409, detail: '   ' }}
          errorMessage="CONFLICT: Không thể tắt mở môn (scheduled/in_progress)."
        />
      </MemoryRouter>,
    )

    const fallbackAlert = screen.getByRole('alert')
    expect(fallbackAlert).toHaveTextContent('Không thể tắt mở môn.')
    expect(fallbackAlert).not.toHaveTextContent('CONFLICT:')
    expect(fallbackAlert).not.toHaveTextContent('scheduled/in_progress')

    rerender(
      <MemoryRouter>
        <AdminStateBanner
          problem={{
            ...problem401,
            status: 400,
            detail: 'VALIDATION: Mã học kỳ (Code) không được để trống.',
          }}
        />
      </MemoryRouter>,
    )

    const sanitizedAlert = screen.getByRole('alert')
    expect(sanitizedAlert).toHaveTextContent('Mã học kỳ không được để trống.')
    expect(sanitizedAlert).not.toHaveTextContent('(Code)')
  })
})
