import { render, screen } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { AuthContext, type AuthContextType } from '@/context/auth-context'
import { appRoutes } from '@/routes/AppRoutes'
import { ROUTE_PATHS } from '@/routes/routePaths'
import type { User, UserRole } from '@/types/auth.types'

const eoLayoutSpy = vi.fn()
const adminLayoutSpy = vi.fn()
const appLayoutSpy = vi.fn()

vi.mock('@/layouts/ExaminationOfficerLayout', async () => {
  const { createElement } = await import('react')
  const { Outlet } = await import('react-router-dom')
  return {
    ExaminationOfficerLayout: () => {
      eoLayoutSpy()
      return createElement('div', { 'data-testid': 'eo-layout' }, createElement(Outlet))
    },
  }
})

vi.mock('@/layouts/AdminLayout', async () => {
  const { createElement } = await import('react')
  const { Outlet } = await import('react-router-dom')
  return {
    AdminLayout: () => {
      adminLayoutSpy()
      return createElement('div', { 'data-testid': 'admin-layout' }, createElement(Outlet))
    },
  }
})

vi.mock('@/components/layout/AppLayout', async () => {
  const { createElement } = await import('react')
  const { Outlet } = await import('react-router-dom')
  return {
    AppLayout: () => {
      appLayoutSpy()
      return createElement('div', { 'data-testid': 'app-layout' }, createElement(Outlet))
    },
  }
})

vi.mock('@/pages/analytics/AiCalibrationDashboardPage', () => ({
  AiCalibrationDashboardPage: () => (
    <div data-testid="ai-calibration-page">Hiệu chuẩn điểm AI</div>
  ),
}))

function createAuthValue(role: UserRole): AuthContextType {
  const user: User = {
    id: `route-test-${role.toLowerCase()}`,
    email: `${role.toLowerCase()}@fpt.edu.vn`,
    fullName: 'Người dùng kiểm thử phân quyền',
    role,
    mustChangePassword: false,
  }
  return {
    user,
    token: 'test-token',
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

describe('ExaminationOfficer AI Calibration Route Isolation', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('redirects ExaminationOfficer from /examination-officer/ai-calibration to /unauthorized without mounting ExaminationOfficerLayout', async () => {
    const router = createMemoryRouter(appRoutes, {
      initialEntries: [ROUTE_PATHS.examinationOfficer.aiCalibration],
    })

    render(
      <AuthContext.Provider value={createAuthValue('ExaminationOfficer')}>
        <RouterProvider router={router} />
      </AuthContext.Provider>,
    )

    expect(await screen.findByText(/403/)).toBeInTheDocument()
    expect(router.state.location.pathname).toBe('/unauthorized')
    expect(eoLayoutSpy).not.toHaveBeenCalled()
    expect(adminLayoutSpy).not.toHaveBeenCalled()
    expect(screen.queryByTestId('eo-layout')).not.toBeInTheDocument()
    expect(screen.queryByTestId('ai-calibration-page')).not.toBeInTheDocument()
  })

  it.each<[UserRole, string]>([
    ['Admin', ROUTE_PATHS.admin.aiCalibration],
    ['DepartmentHead', ROUTE_PATHS.departmentHead.aiCalibration],
  ])('keeps AI Calibration accessible for %s at %s', async (role, path) => {
    const router = createMemoryRouter(appRoutes, {
      initialEntries: [path],
    })

    render(
      <AuthContext.Provider value={createAuthValue(role)}>
        <RouterProvider router={router} />
      </AuthContext.Provider>,
    )

    expect(await screen.findByTestId('ai-calibration-page')).toBeInTheDocument()
    expect(router.state.location.pathname).toBe(path)
    if (role === 'Admin') {
      expect(adminLayoutSpy).toHaveBeenCalled()
    } else {
      expect(appLayoutSpy).toHaveBeenCalled()
    }
    expect(eoLayoutSpy).not.toHaveBeenCalled()
  })
})
