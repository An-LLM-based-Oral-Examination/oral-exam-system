import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LoginPage } from './LoginPage'

const mocks = vi.hoisted(() => ({
  challenge: vi.fn(),
  initialize: vi.fn(),
  renderButton: vi.fn(),
  isLoaded: vi.fn(),
  googleLogin: vi.fn(),
  passwordLogin: vi.fn(),
  navigate: vi.fn(),
  authState: {
    isAuthenticated: false,
    isLoading: false,
    user: null as null | { id: string; role: string; mustChangePassword: boolean },
  },
}))
vi.mock('@/hooks/useAuth', () => ({
  useAuth: () => ({
    loginWithGoogle: mocks.googleLogin,
    loginWithPassword: mocks.passwordLogin,
    ...mocks.authState,
  }),
}))
vi.mock('@/services/auth.service', () => ({ authService: { createGoogleChallenge: mocks.challenge, getCurrentUser: () => null } }))
vi.mock('@/services/googleAuth.service', () => ({ googleAuthManager: {
  isLoaded: () => mocks.isLoaded(),
  initialize: mocks.initialize,
  renderButton: (element: HTMLElement, options?: Record<string, string | number>) => mocks.renderButton(element, options),
} }))
vi.mock('react-router-dom', () => ({ useNavigate: () => mocks.navigate }))
vi.mock('@/components/common/toastStore', () => ({ toast: { error: vi.fn(), info: vi.fn() } }))
vi.mock('./LoginThreeScene', () => ({ LoginThreeScene: () => null }))

beforeEach(() => {
  vi.stubEnv('VITE_GOOGLE_CLIENT_ID', 'qa-client')
  mocks.challenge.mockReset()
  mocks.initialize.mockReset()
  mocks.renderButton.mockReset()
  mocks.isLoaded.mockReset()
  mocks.googleLogin.mockReset()
  mocks.passwordLogin.mockReset()
  mocks.navigate.mockReset()
  mocks.isLoaded.mockReturnValue(true)
  mocks.initialize.mockReturnValue(true)
  mocks.renderButton.mockImplementation((element: HTMLElement) => {
    element.replaceChildren(document.createElement('span'))
    return true
  })
  mocks.authState.isAuthenticated = false
  mocks.authState.isLoading = false
  mocks.authState.user = null
  mocks.challenge.mockResolvedValue({ nonce: 'n'.repeat(43), expiresIn: 300 })
})
afterEach(() => { vi.unstubAllEnvs() })

describe('Google login challenge UI', () => {
  it('fetches the backend challenge before initializing GIS with the nonce', async () => {
    render(<LoginPage />)
    await waitFor(() => expect(mocks.initialize).toHaveBeenCalledWith('qa-client', expect.any(Function), 'n'.repeat(43)))
    expect(mocks.challenge).toHaveBeenCalledTimes(1)
  })
  it('shows a retryable challenge error instead of submitting an unbound credential', async () => {
    mocks.challenge.mockRejectedValueOnce(new Error('backend unavailable'))
    render(<LoginPage />)
    await screen.findByText('Không tạo được phiên đăng nhập Google. Vui lòng thử lại.')
    expect(mocks.initialize).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Thử lại Google' }))
    await waitFor(() => expect(mocks.initialize).toHaveBeenCalled())
  })
  it('renews the single-use challenge after a rejected credential', async () => {
    mocks.googleLogin.mockRejectedValue({ detail: 'Nonce expired' })
    mocks.challenge.mockResolvedValueOnce({ nonce: 'a'.repeat(43), expiresIn: 300 })
    render(<LoginPage />)
    await waitFor(() => expect(mocks.initialize).toHaveBeenCalled())
    await act(async () => { mocks.initialize.mock.calls[0][1]({ credential: 'qa-credential' }) })
    await waitFor(() => expect(mocks.challenge).toHaveBeenCalledTimes(2))
    expect(mocks.initialize.mock.calls.at(-1)?.[2]).toBe('n'.repeat(43))
  })
  it('does not navigate after a pending credential resolves following unmount', async () => {
    let complete!: () => void
    mocks.googleLogin.mockReturnValue(new Promise<void>(resolve => { complete = resolve }))
    const view = render(<LoginPage />)
    await waitFor(() => expect(mocks.initialize).toHaveBeenCalled())
    act(() => { mocks.initialize.mock.calls[0][1]({ credential: 'qa-credential' }) })
    view.unmount()
    await act(async () => { complete() })
    expect(mocks.navigate).not.toHaveBeenCalled()
  })

  it('leaves an already-open login page after another tab restores the shared session', async () => {
    const view = render(<LoginPage />)
    expect(mocks.navigate).not.toHaveBeenCalled()

    mocks.authState.isAuthenticated = true
    mocks.authState.user = { id: 'lecturer-1', role: 'Instructor', mustChangePassword: false }
    view.rerender(<LoginPage />)

    await waitFor(() => expect(mocks.navigate).toHaveBeenCalledWith('/', { replace: true }))
  })

  it('preserves the password-change gate when another tab restores the shared session', async () => {
    const view = render(<LoginPage />)

    mocks.authState.isAuthenticated = true
    mocks.authState.user = { id: 'student-1', role: 'Student', mustChangePassword: true }
    view.rerender(<LoginPage />)

    await waitFor(() =>
      expect(mocks.navigate).toHaveBeenCalledWith('/change-password', { replace: true }),
    )
  })

  it('shows friendly Vietnamese fallback with zero console errors when GIS initialize fails offline', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    mocks.initialize.mockReturnValue(false)

    render(<LoginPage />)

    expect(
      await screen.findByText('Đăng nhập Google hiện tạm không khả dụng trên môi trường này.'),
    ).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Đăng nhập' })).toBeEnabled()
    expect(errorSpy).not.toHaveBeenCalled()
    errorSpy.mockRestore()
  })

  it('falls back cleanly when GIS renderButton returns false', async () => {
    mocks.renderButton.mockReturnValue(false)

    render(<LoginPage />)

    expect(
      await screen.findByText('Đăng nhập Google hiện tạm không khả dụng trên môi trường này.'),
    ).toBeInTheDocument()
  })
})
