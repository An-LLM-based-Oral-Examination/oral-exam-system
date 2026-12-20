import { render, screen } from '@testing-library/react'
import type { ReactNode } from 'react'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it } from 'vitest'
import { AuthContext, type AuthContextType } from '@/context/auth-context'
import { Sidebar } from '@/components/layout/Sidebar'
import { ExaminationOfficerLayout } from '@/layouts/ExaminationOfficerLayout'
import type { User, UserRole } from '@/types/auth.types'

function createAuthValue(role: UserRole): AuthContextType {
  const user: User = {
    id: `${role}-navigation-user`,
    email: `${role.toLowerCase()}@test.local`,
    fullName: 'Navigation Test User',
    role,
    mustChangePassword: false,
  }

  return {
    user,
    token: 'navigation-test-token',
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

function renderWithAuth(role: UserRole, element: ReactNode) {
  return render(
    <AuthContext.Provider value={createAuthValue(role)}>
      <MemoryRouter>{element}</MemoryRouter>
    </AuthContext.Provider>,
  )
}

describe('portal navigation boundaries', () => {
  it.each([
    [
      'Instructor',
      [
        '/lecturer/dashboard',
        '/lecturer/dashboard#assigned-courses',
        '/lecturer/classes',
        '/lecturer/question-bank',
        '/lecturer/exam-authoring',
        '/lecturer/audit',
        '/lecturer/appeals',
        '/lecturer/question-bank?view=bank',
      ],
    ],
    [
      'DepartmentHead',
      [
        '/department-head/dashboard',
        '/department-head/courses',
        '/department-head/question-bank',
        '/department-head/exam-structures?view=bank',
        '/department-head/question-review',
        '/department-head/exam-structures',
        '/department-head/ai-calibration',
      ],
    ],
    ['Proctor', ['/proctor']],
    [
      'Admin',
      [
        '/admin/dashboard',
        '/admin/ai-calibration',
        '/admin/users',
        '/admin/semesters',
        '/admin/courses',
        '/admin/configs',
        '/admin/notifications',
        '/admin/audit-logs',
        '/admin/dlq',
      ],
    ],
  ] as Array<[UserRole, string[]]>)('%s only exposes its own portal links', (role, allowedPaths) => {
    renderWithAuth(role, <Sidebar collapsed={false} mobileOpen={false} onCollapse={() => undefined} onMobileClose={() => undefined} />)

    const links = screen.getAllByRole('link').map((link) => link.getAttribute('href'))
    expect(new Set(links)).toEqual(new Set(allowedPaths))
  })

  it('student navigation contains only student actions', () => {
    renderWithAuth(
      'Student',
      <Sidebar collapsed={false} mobileOpen={false} onCollapse={() => undefined} onMobileClose={() => undefined} />,
    )

    const links = screen.getAllByRole('link').map((link) => link.getAttribute('href'))
    expect(links).toEqual(
      expect.arrayContaining([
        '/student/overview',
        '/classes',
        '/practice',
        '/practice/live',
        '/mock-exam',
        '/exam',
      ]),
    )
    expect(links.some((path) => path?.startsWith('/lecturer/'))).toBe(false)
    expect(links.some((path) => path?.startsWith('/admin/'))).toBe(false)
    expect(links).not.toContain('/results')
    expect(links.some((path) => path?.startsWith('/examination-officer/'))).toBe(false)
  })

  it('highlights /practice/live and /practice mutually exclusively in student sidebar', () => {
    const auth = createAuthValue('Student')
    const { unmount } = render(
      <AuthContext.Provider value={auth}>
        <MemoryRouter initialEntries={['/practice/live']}>
          <Sidebar
            collapsed={false}
            mobileOpen={false}
            onCollapse={() => undefined}
            onMobileClose={() => undefined}
          />
        </MemoryRouter>
      </AuthContext.Provider>,
    )

    expect(screen.getByRole('link', { name: 'Trợ giảng AI Live' })).toHaveClass('bg-[#1C4D8D]')
    expect(screen.getByRole('link', { name: 'Luyện tập' })).not.toHaveClass('bg-[#1C4D8D]')
    unmount()

    render(
      <AuthContext.Provider value={auth}>
        <MemoryRouter initialEntries={['/practice/session?session=abc']}>
          <Sidebar
            collapsed={false}
            mobileOpen={false}
            onCollapse={() => undefined}
            onMobileClose={() => undefined}
          />
        </MemoryRouter>
      </AuthContext.Provider>,
    )

    expect(screen.getByRole('link', { name: 'Luyện tập' })).toHaveClass('bg-[#1C4D8D]')
    expect(screen.getByRole('link', { name: 'Trợ giảng AI Live' })).not.toHaveClass('bg-[#1C4D8D]')
  })

  it('examination officer navigation contains only MF-04 operations', () => {
    renderWithAuth('ExaminationOfficer', <ExaminationOfficerLayout />)

    const links = screen.getAllByRole('link').map((link) => link.getAttribute('href'))
    expect(links).toEqual(
      expect.arrayContaining([
        '/examination-officer/dashboard',
        '/examination-officer/exams',
        '/examination-officer/monitor',
        '/examination-officer/grades',
        '/examination-officer/appeals',
        '/examination-officer/dlq',
      ]),
    )
    expect(links).not.toContain('/examination-officer/ai-calibration')
    expect(links).not.toContain('/examination-officer/tickets/assign')
    expect(screen.getByText('Điều hành')).toBeInTheDocument()
    expect(screen.getByText('Tổ chức & Coi thi')).toBeInTheDocument()
    expect(screen.getByText('Hậu kỳ & Sự cố')).toBeInTheDocument()
    expect(links.some((path) => path?.startsWith('/lecturer/'))).toBe(false)
    expect(links.some((path) => path?.startsWith('/admin/'))).toBe(false)
    expect(links.some((path) => path?.startsWith('/department-head/'))).toBe(false)
  })

  it('keeps mobile close button non-shrinking at 44px and nav items at min-h-11', () => {
    renderWithAuth(
      'Admin',
      <Sidebar collapsed={false} mobileOpen onCollapse={() => undefined} onMobileClose={() => undefined} />,
    )

    const closeButton = screen.getByRole('button', { name: 'Đóng menu' })
    expect(closeButton).toHaveClass('shrink-0', 'size-11')

    const navLinks = screen.getAllByRole('link')
    expect(navLinks.length).toBe(9)
    for (const link of navLinks) {
      expect(link).toHaveClass('min-h-11')
    }
  })

  it('groups Admin sidebar items into 3 visual sections without adding or removing links', () => {
    renderWithAuth(
      'Admin',
      <Sidebar collapsed={false} mobileOpen={false} onCollapse={() => undefined} onMobileClose={() => undefined} />,
    )

    expect(screen.getByText('Giám sát & Tài khoản')).toBeInTheDocument()
    expect(screen.getByText('Học thuật')).toBeInTheDocument()
    expect(screen.getByText('Hệ thống & Sự cố')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Hiệu chuẩn điểm AI' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Cấu hình luyện tập' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Thông báo hệ thống' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Bài chấm cần xử lý' })).toBeInTheDocument()
    expect(screen.queryByText(/MF-01|3NF/)).not.toBeInTheDocument()
    expect(screen.getAllByRole('link')).toHaveLength(9)
  })

  it('uses end-user Vietnamese labels and fallback identity in ExaminationOfficerLayout', () => {
    const auth = createAuthValue('ExaminationOfficer')
    auth.user = { ...auth.user!, email: '' }
    render(
      <AuthContext.Provider value={auth}>
        <MemoryRouter initialEntries={['/examination-officer/dlq']}>
          <ExaminationOfficerLayout />
        </MemoryRouter>
      </AuthContext.Provider>,
    )

    expect(screen.getByRole('link', { name: 'Bài chấm cần xử lý' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Bài chấm cần xử lý' })).toBeInTheDocument()
    expect(screen.queryByText('Lỗi chấm AI')).not.toBeInTheDocument()
    expect(screen.queryByText('examination_officer')).not.toBeInTheDocument()
  })
})
