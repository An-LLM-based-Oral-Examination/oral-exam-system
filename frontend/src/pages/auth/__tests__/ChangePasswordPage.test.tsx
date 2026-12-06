import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { ChangePasswordPage } from '../ChangePasswordPage'

const mocks = vi.hoisted(() => ({
  navigate: vi.fn(),
  changePassword: vi.fn(),
  logout: vi.fn(),
  loginMethod: 'password' as 'google' | 'password',
}))

vi.mock('react-router-dom', () => ({
  useNavigate: () => mocks.navigate,
}))

vi.mock('@/hooks/useAuth', () => ({
  useAuth: () => ({
    user: {
      id: 'user-1',
      fullName: 'Nguyen Van A',
      email: 'anv@fpt.edu.vn',
      role: 'Student',
      loginMethod: mocks.loginMethod,
      mustChangePassword: false,
    },
    changePassword: mocks.changePassword,
    logout: mocks.logout,
  }),
}))

vi.mock('@/components/common/toastStore', () => ({
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
}))

describe('ChangePasswordPage contrast & validation styles', () => {
  it('uses high-contrast dark borders and dark error tokens in full-page (!onClose) mode', () => {
    render(<ChangePasswordPage />)

    const currentInput = screen.getByLabelText('Mật khẩu hiện tại')
    const newInput = screen.getByLabelText('Mật khẩu mới')
    const confirmInput = screen.getByLabelText('Xác nhận mật khẩu mới')

    for (const input of [currentInput, newInput, confirmInput]) {
      expect(input.className).toContain('border-[#8cc2f5]')
      expect(input.className).toContain('focus:border-[#BDE8F5]')
      expect(input.className).toContain('text-white')
      expect(input.className).not.toContain('border-[#3B6998]')
    }

    fireEvent.click(screen.getByRole('button', { name: 'Xác Nhận Đổi Mật Khẩu' }))

    for (const input of [currentInput, newInput, confirmInput]) {
      expect(input).toHaveAttribute('aria-invalid', 'true')
      expect(input.className).toContain('border-[#fda4af]')
      expect(input.className).toContain('bg-[#3b1526]/85')
      expect(input.className).toContain('text-white')
      expect(input.className).toContain('placeholder:text-[#fecdd3]')
      expect(input.className).not.toContain('bg-[#fff7f8]')
    }

    const errorMessage = screen.getByText('Vui lòng nhập mật khẩu hiện tại.')
    expect(errorMessage.className).toContain('text-[#fecdd3]')
  })

  it('keeps light-mode fieldInvalidClass when rendered as a modal (onClose)', () => {
    render(<ChangePasswordPage onClose={vi.fn()} />)

    const currentInput = screen.getByLabelText('Mật khẩu hiện tại')
    expect(currentInput.className).toContain('bg-white')
    expect(currentInput.className).toContain('text-[#0F2854]')

    fireEvent.click(screen.getByRole('button', { name: 'Xác Nhận Đổi Mật Khẩu' }))

    expect(currentInput.className).toContain('border-[#c2415b]')
    expect(currentInput.className).toContain('bg-[#fff7f8]')

    const errorMessage = screen.getByText('Vui lòng nhập mật khẩu hiện tại.')
    expect(errorMessage.className).toContain('text-[#9f1239]')
  })

  it('redirects Google login users away from /change-password', () => {
    mocks.navigate.mockClear()
    mocks.loginMethod = 'google'
    try {
      const { container } = render(<ChangePasswordPage />)
      expect(container.firstChild).toBeNull()
      expect(mocks.navigate).toHaveBeenCalledWith('/student/overview', { replace: true })
    } finally {
      mocks.loginMethod = 'password'
    }
  })
})
