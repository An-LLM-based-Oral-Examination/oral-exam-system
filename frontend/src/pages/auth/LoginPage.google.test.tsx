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
  location: { pathname: '/login', search: '', hash: '', state: null as unknown, key: 'default' },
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
vi.mock('react-router-dom', () => ({
  useNavigate: () => mocks.navigate,
  useLocation: () => mocks.location,
}))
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
  mocks.location = { pathname: '/login', search: '', hash: '', state: null, key: 'default' }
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

  it('restores allowed deep-link from location.state.from after authentication', async () => {
    mocks.location = {
      pathname: '/login',
      search: '',
      hash: '',
      state: { from: { pathname: '/lecturer/classes', search: '?page=2', hash: '#active' } },
      key: 'deep-link',
    }
    mocks.authState.isAuthenticated = true
    mocks.authState.user = { id: 'lecturer-1', role: 'Instructor', mustChangePassword: false }

    render(<LoginPage />)

    await waitFor(() =>
      expect(mocks.navigate).toHaveBeenCalledWith('/lecturer/classes?page=2#active', { replace: true }),
    )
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

  it('restores the Google button when the SDK finishes loading after the fallback timer', async () => {
    vi.useFakeTimers()
    try {
      mocks.isLoaded.mockReturnValue(false)
      render(<LoginPage />)

      await act(async () => { vi.advanceTimersByTime(4001) })
      expect(screen.getByText('Đăng nhập Google hiện tạm không khả dụng trên môi trường này.')).toBeInTheDocument()

      mocks.isLoaded.mockReturnValue(true)
      const script = document.querySelector<HTMLScriptElement>('script[data-google-identity]')
      expect(script).not.toBeNull()
      await act(async () => {
        fireEvent.load(script!)
        await Promise.resolve()
      })

      expect(mocks.initialize).toHaveBeenCalledOnce()
      expect(screen.queryByText('Đăng nhập Google hiện tạm không khả dụng trên môi trường này.')).not.toBeInTheDocument()
    } finally {
      vi.useRealTimers()
    }
  })

  it('creates a fresh SDK script when retrying after a script load error', async () => {
    mocks.isLoaded.mockReturnValue(false)
    render(<LoginPage />)

    const failedScript = document.querySelector<HTMLScriptElement>('script[data-google-identity]')
    expect(failedScript).not.toBeNull()
    fireEvent.error(failedScript!)
    fireEvent.click(await screen.findByRole('button', { name: 'Thử lại Google' }))

    const retryScript = document.querySelector<HTMLScriptElement>('script[data-google-identity]')
    expect(retryScript).not.toBeNull()
    expect(retryScript).not.toBe(failedScript)
  })

  it('clears an old Google iframe when challenge renewal fails', async () => {
    mocks.renderButton.mockImplementation((element: HTMLElement) => {
      element.replaceChildren(document.createElement('iframe'))
      return true
    })
    mocks.googleLogin.mockRejectedValue(new Error('Credential rejected'))
    mocks.challenge.mockResolvedValueOnce({ nonce: 'a'.repeat(43), expiresIn: 300 })
    mocks.challenge.mockRejectedValueOnce(new Error('Backend unavailable'))
    const view = render(<LoginPage />)
    await waitFor(() => expect(mocks.initialize).toHaveBeenCalledOnce())

    const googleIframe = view.container.querySelector('.login-google iframe')
    expect(googleIframe).not.toBeNull()
    await act(async () => {
      mocks.initialize.mock.calls[0][1]({ credential: 'qa-credential' })
      await Promise.resolve()
    })

    expect(await screen.findByText('Không tạo được phiên đăng nhập Google. Vui lòng thử lại.')).toBeInTheDocument()
    expect(view.container.querySelector('.login-google iframe')).toBeNull()
  })
})
