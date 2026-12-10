import { fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import { Navbar } from '@/components/layout/Navbar'
import { AuthContext, type AuthContextType } from '@/context/auth-context'
import { ProfilePage } from '@/pages/profile/ProfilePage'
import { ProfileRouteLayout } from '@/routes/ProfileRouteLayout'
import type { User } from '@/types/auth.types'

vi.mock('@/components/layout/AppLayout', async () => {
  const { Outlet } = await import('react-router-dom')
  return {
    AppLayout: () => (
      <div data-testid="app-layout">
        <Outlet />
      </div>
    ),
  }
})

vi.mock('@/layouts/ExaminationOfficerLayout', async () => {
  const { Outlet } = await import('react-router-dom')
  return {
    ExaminationOfficerLayout: () => (
      <div data-testid="eo-layout">
        <Outlet />
      </div>
    ),
  }
})

vi.mock('@/layouts/AdminLayout', async () => {
  const { Outlet } = await import('react-router-dom')
  return {
    AdminLayout: () => (
      <div data-testid="admin-layout">
        <Outlet />
      </div>
    ),
  }
})

function createAuthForRole(role: User['role'], loginMethod: User['loginMethod'] = 'password'): AuthContextType {
  const user: User = {
    id: `user-${String(role).toLowerCase()}`,
    email: `${String(role).toLowerCase()}@fpt.edu.vn`,
    fullName: 'Nguyễn Văn Giảng Viên',
    role,
    loginMethod,
    mustChangePassword: false,
  }
  return {
    user,
    token: 'token-123',
    isAuthenticated: true,
    isStudent: role === 'Student',
    isInstructor: role === 'Instructor',
    isDepartmentHead: role === 'DepartmentHead',
    isExaminationOfficer: role === 'ExaminationOfficer',
    isProctor: role === 'Proctor',
    isAdmin: role === 'Admin',
    loginWithPassword: async () => undefined,
    loginWithGoogle: async () => undefined,
    changePassword: async () => undefined,
    logout: async () => undefined,
    hasRole: (roles) => roles.includes(role),
  }
}

describe('All-roles profile & password access', () => {
  it.each(['Student', 'Instructor', 'DepartmentHead', 'ExaminationOfficer', 'Admin'] as const)(
    'shows the "Hồ sơ & Đổi mật khẩu" Navbar link for %s',
    (role) => {
      render(
        <AuthContext.Provider value={createAuthForRole(role)}>
          <MemoryRouter initialEntries={['/lecturer/dashboard']}>
            <Navbar onOpenSidebar={vi.fn()} />
          </MemoryRouter>
        </AuthContext.Provider>,
      )

      const profileLink = screen.getByRole('link', { name: 'Hồ sơ & Đổi mật khẩu' })
      expect(profileLink).toHaveAttribute('href', '/profile')
      expect(screen.getByText('Nguyễn Văn Giảng Viên')).toBeInTheDocument()
    },
  )

  it('shows the Proctor identity without a profile link in the Navbar', () => {
    render(
      <AuthContext.Provider value={createAuthForRole('Proctor')}>
        <MemoryRouter initialEntries={['/proctor']}>
          <Navbar />
        </MemoryRouter>
      </AuthContext.Provider>,
    )

    expect(screen.getByText('Nguyễn Văn Giảng Viên')).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Hồ sơ & Đổi mật khẩu' })).not.toBeInTheDocument()
  })

  it.each([
    ['Instructor', 'app-layout'],
    ['DepartmentHead', 'app-layout'],
    ['ExaminationOfficer', 'eo-layout'],
    ['Proctor', 'app-layout'],
    ['Admin', 'admin-layout'],
  ] as const)(
    'allows %s to access /profile in %s without student-only sections',
    (role, expectedLayoutTestId) => {
      render(
        <AuthContext.Provider value={createAuthForRole(role)}>
          <MemoryRouter initialEntries={['/profile']}>
            <Routes>
              <Route element={<ProfileRouteLayout />}>
                <Route path="/profile" element={<ProfilePage />} />
              </Route>
              <Route path="/lecturer/dashboard" element={<div>Lecturer Dashboard Redirect</div>} />
            </Routes>
          </MemoryRouter>
        </AuthContext.Provider>,
      )

      expect(screen.getByTestId(expectedLayoutTestId)).toBeInTheDocument()
      expect(screen.getByText('Thông tin cá nhân')).toBeInTheDocument()
      expect(screen.getByText('Bảo mật tài khoản')).toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'Đổi mật khẩu' })).toBeEnabled()
      expect(screen.queryByText('Tùy chọn trên thiết bị này')).toBeNull()
      expect(screen.queryByText('Mã sinh viên')).toBeNull()
    },
  )

  it.each(['google', 'password'] as const)(
    'keeps the student profile and disables password changes only for Google (%s)',
    (loginMethod) => {
      const auth = createAuthForRole('Student', loginMethod)
      render(
        <AuthContext.Provider value={auth}>
          <MemoryRouter>
            <ProfilePage />
          </MemoryRouter>
        </AuthContext.Provider>,
      )
      const changePassword = screen.getByRole('button', { name: 'Đổi mật khẩu' })
      if (loginMethod === 'google') {
        expect(changePassword).toBeDisabled()
        fireEvent.click(changePassword)
        expect(screen.queryByRole('dialog')).toBeNull()
      } else {
        expect(changePassword).toBeEnabled()
        fireEvent.click(changePassword)
        expect(screen.getByRole('dialog')).toBeInTheDocument()
      }
    },
  )
})
