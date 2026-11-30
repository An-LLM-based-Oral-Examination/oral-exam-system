import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { ProfilePage } from './ProfilePage'

const mockUseAuth = vi.fn()

vi.mock('@/hooks/useAuth', () => ({
  useAuth: () => mockUseAuth(),
}))

vi.mock('@/pages/auth/ChangePasswordPage', () => ({
  ChangePasswordPage: () => <div data-testid="change-password-dialog" />,
}))

describe('ProfilePage layout & identity rendering (A1-T1-07)', () => {
  it('renders student heading in its own header row above the 3-column metadata grid so long emails never crush the name', () => {
    mockUseAuth.mockReturnValue({
      user: {
        id: 'student-1',
        fullName: 'Le Vu Hoang',
        email: 'hoanglvse170001@fpt.edu.vn',
        studentCode: 'SE170001',
        role: 'Student',
        loginMethod: 'password',
        createdAt: '2026-10-15T00:00:00Z',
      },
    })

    const { container } = render(<ProfilePage />)

    const heading = screen.getByRole('heading', { level: 2, name: 'Le Vu Hoang' })
    expect(heading).toBeVisible()
    expect(screen.getByText('hoanglvse170001@fpt.edu.vn')).toBeVisible()
    expect(screen.getByText('SE170001')).toBeVisible()
    expect(screen.getByText('Sinh viên')).toBeVisible()
    expect(screen.getByText('Tài khoản đang hoạt động')).toBeVisible()

    // Ensure the old side-by-side lg:min-w-[620px] grid that crushed the name column at 1280x720 is absent
    expect(container.querySelector('[class*="lg:min-w-[620px]"]')).toBeNull()
    const metadataGrid = screen.getByText('hoanglvse170001@fpt.edu.vn').closest('.grid')
    expect(metadataGrid).not.toBeNull()
    expect(metadataGrid?.contains(heading)).toBe(false)
  })

  it('keeps Google-login password card crisp without wrapping disabled button in opacity-65', () => {
    mockUseAuth.mockReturnValue({
      user: {
        id: 'student-2',
        fullName: 'Tran Thi B',
        email: 'btt@fpt.edu.vn',
        studentCode: 'SE170002',
        role: 'Student',
        loginMethod: 'google',
        createdAt: '2026-10-15T00:00:00Z',
      },
    })

    render(<ProfilePage />)

    const changePasswordButton = screen.getByRole('button', { name: 'Đổi mật khẩu' })
    expect(changePasswordButton).toBeDisabled()
    expect(changePasswordButton.className).toContain('disabled:border-[#7290B0]')
    expect(changePasswordButton.className).toContain('disabled:text-[#1E3A5F]')
    const card = changePasswordButton.closest('[aria-disabled="true"]')
    expect(card).not.toBeNull()
    expect(card?.className).not.toContain('opacity-65')
  })
})
