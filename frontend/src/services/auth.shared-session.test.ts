import { beforeEach, describe, expect, it, vi } from 'vitest'
import apiClient from './api.client'
import { authService } from './auth.service'
import { browserAuthSession } from './browserAuthSession'
import { webKioskBridge } from '@/lib/kioskNativeBridge'
import { loadWritingDraftLocal, saveWritingDraftLocal } from '@/lib/writingDraftStore'

const user = {
  id: 'user-1',
  email: 'qa@example.test',
  fullName: 'QA User',
  role: 'student',
  studentCode: null,
  username: 'qa',
  isActive: true,
  mustChangePassword: false,
}

beforeEach(() => {
  sessionStorage.clear()
  localStorage.clear()
  vi.restoreAllMocks()
  vi.spyOn(browserAuthSession, 'withRefreshLock').mockImplementation((action) => action())
})

describe('shared browser authentication session', () => {
  it.each(['google', 'password'] as const)('restores the %s login method in a new tab', async (method) => {
    browserAuthSession.activateIdentity(user.id, method)
    vi.spyOn(apiClient, 'post').mockResolvedValue({ data: { accessToken: 'restored-access', tokenType: 'Bearer', expiresIn: 900 } })
    vi.spyOn(apiClient, 'get').mockResolvedValue({ data: user })
    expect((await authService.restoreSession())?.user.loginMethod).toBe(method)
    expect(authService.getCurrentUser()?.loginMethod).toBe(method)
  })

  it('does not persist the refresh token returned by a legacy login response', async () => {
    vi.spyOn(apiClient, 'post').mockResolvedValue({
      data: {
        accessToken: 'access-login',
        refreshToken: 'legacy-refresh-token',
        tokenType: 'Bearer',
        expiresIn: 900,
        user,
      },
    })

    await authService.passwordLogin({ username: 'qa', password: 'not-a-real-password' })

    expect(sessionStorage.getItem('access_token')).toBe('access-login')
    expect(sessionStorage.getItem('refresh_token')).toBeNull()
    expect(authService.getCurrentUser()).toMatchObject({ id: user.id, role: 'Student' })
  })

  it('restores a new tab from the HttpOnly cookie and verifies the server profile', async () => {
    vi.spyOn(apiClient, 'post').mockResolvedValue({
      data: { accessToken: 'restored-access', tokenType: 'Bearer', expiresIn: 900 },
    })
    vi.spyOn(apiClient, 'get').mockResolvedValue({ data: user })

    const restored = await authService.restoreSession()

    expect(apiClient.post).toHaveBeenCalledWith(
      '/auth/refresh-token',
      {},
      expect.objectContaining({
        _skipAuthRefresh: true,
        _silentAuthFailure: true,
        withCredentials: true,
      }),
    )
    expect(apiClient.get).toHaveBeenCalledWith(
      '/auth/me',
      expect.objectContaining({
        _skipAuthRefresh: true,
        _silentAuthFailure: true,
      }),
    )
    expect(restored).toEqual({
      accessToken: 'restored-access',
      user: expect.objectContaining({ id: user.id, role: 'Student' }),
    })
    expect(sessionStorage.getItem('refresh_token')).toBeNull()
  })

  it('calls server sign-out even though no refresh token is readable by JavaScript', async () => {
    sessionStorage.setItem('access_token', 'access-login')
    const post = vi.spyOn(apiClient, 'post').mockResolvedValue({ data: {} })

    await authService.logout()

    expect(post).toHaveBeenCalledWith(
      '/auth/sign-out',
      {},
      expect.objectContaining({ withCredentials: true }),
    )
    expect(sessionStorage.getItem('access_token')).toBeNull()
  })

  it.each([401, 403, 409])(
    'returns null without throwing when /auth/refresh-token responds with HTTP %i',
    async (status) => {
      vi.spyOn(apiClient, 'post').mockRejectedValue({ status, detail: 'expired or rotated' })

      const restored = await authService.restoreSession()

      expect(restored).toBeNull()
      expect(sessionStorage.getItem('access_token')).toBeNull()
    },
  )

  it('cleans up orphaned access_token and returns null when /auth/me rejects with 401', async () => {
    vi.spyOn(apiClient, 'post').mockResolvedValue({
      data: { accessToken: 'ephemeral-access', tokenType: 'Bearer', expiresIn: 900 },
    })
    vi.spyOn(apiClient, 'get').mockRejectedValue({ status: 401, detail: 'revoked' })

    const restored = await authService.restoreSession()

    expect(restored).toBeNull()
    expect(sessionStorage.getItem('access_token')).toBeNull()
    expect(sessionStorage.getItem('user_profile')).toBeNull()
  })

  it('cleans up orphaned access_token and rethrows when /auth/me fails with 500', async () => {
    vi.spyOn(apiClient, 'post').mockResolvedValue({
      data: { accessToken: 'ephemeral-access', tokenType: 'Bearer', expiresIn: 900 },
    })
    vi.spyOn(apiClient, 'get').mockRejectedValue({ status: 500, detail: 'server error' })

    await expect(authService.restoreSession()).rejects.toMatchObject({ status: 500 })
    expect(sessionStorage.getItem('access_token')).toBeNull()
  })

  it('cleans up orphaned access_token when verification is invalidated while /auth/me is in flight', async () => {
    let active = true
    vi.spyOn(apiClient, 'post').mockResolvedValue({
      data: { accessToken: 'stale-access', tokenType: 'Bearer', expiresIn: 900 },
    })
    vi.spyOn(apiClient, 'get').mockImplementation(async () => {
      active = false
      return { data: user }
    })

    const restored = await authService.restoreSession(() => active)

    expect(restored).toBeNull()
    expect(sessionStorage.getItem('access_token')).toBeNull()
    expect(sessionStorage.getItem('user_profile')).toBeNull()
  })

  it('clears Kiosk session tokens, MF-04 drafts, and writing draft store on clearSession()', async () => {
    sessionStorage.setItem('oes:review:roleplay:speakers', 'both')
    sessionStorage.setItem('access_token', 'token-shared-pc')
    sessionStorage.setItem('oes_web_kiosk_device_id', 'WEB-KIOSK-SHARED-1234567890')
    sessionStorage.setItem('mf04_kiosk_session_draft_user-1_ticket-1', '{"step":2}')
    sessionStorage.setItem('mf04_kiosk_notepad_draft_user-1_ticket-1', '{"notes":"secret"}')
    sessionStorage.setItem('unrelated_ui_key', 'keep-me')
    webKioskBridge.setSessionToken('ticket-1', 'kiosk-secret-token')

    await saveWritingDraftLocal({
      userId: 'user-1',
      ticketId: 'ticket-1',
      questionId: 'q-write-1',
      writtenAnswerText: 'Bài làm tự luận của tài khoản trước',
      draftVersion: 3,
      timeSpentSeconds: 95,
    })

    expect(webKioskBridge.getSessionToken('ticket-1')).toBe('kiosk-secret-token')
    expect(sessionStorage.getItem('oralexam.writingDraft.v1:ticket-1:q-write-1:root')).not.toBeNull()

    authService.clearSession()

    expect(sessionStorage.getItem('oes:review:roleplay:speakers')).toBeNull()
    expect(sessionStorage.getItem('access_token')).toBeNull()
    expect(sessionStorage.getItem('oes_web_kiosk_device_id')).toBeNull()
    expect(sessionStorage.getItem('oes_web_kiosk_session_token_ticket-1')).toBeNull()
    expect(sessionStorage.getItem('mf04_kiosk_session_draft_user-1_ticket-1')).toBeNull()
    expect(sessionStorage.getItem('mf04_kiosk_notepad_draft_user-1_ticket-1')).toBeNull()
    expect(sessionStorage.getItem('unrelated_ui_key')).toBe('keep-me')
    expect(webKioskBridge.getSessionToken('ticket-1')).toBeNull()

    await expect(loadWritingDraftLocal('ticket-1', 'q-write-1', null, 'user-1')).resolves.toBeNull()
    expect(sessionStorage.getItem('oralexam.writingDraft.v1:ticket-1:q-write-1:root')).toBeNull()
  })

  it('preserves deviceId and writing drafts on session-expired clearSession() to prevent DEVICE_MISMATCH and draft loss', async () => {
    const originalDeviceId = 'WEB-KIOSK-EXAM-PC-1234567890'
    sessionStorage.setItem('access_token', 'expired-token')
    sessionStorage.setItem('oes_web_kiosk_device_id', originalDeviceId)
    sessionStorage.setItem('mf04_kiosk_session_draft_user-1_ticket-1', '{"step":2}')
    webKioskBridge.setSessionToken('ticket-1', 'kiosk-token-old')
    expect(webKioskBridge.getDeviceId()).toBe(originalDeviceId)

    await saveWritingDraftLocal({
      userId: 'user-1',
      ticketId: 'ticket-1',
      questionId: 'q-write-1',
      writtenAnswerText: 'Nội dung tự luận chưa kịp đồng bộ lên máy chủ',
      draftVersion: 4,
      timeSpentSeconds: 120,
    })

    authService.clearSession({ preserveDeviceId: true, skipWritingDraftWipe: true })

    expect(sessionStorage.getItem('access_token')).toBeNull()
    expect(sessionStorage.getItem('oes_web_kiosk_session_token_ticket-1')).toBeNull()
    expect(sessionStorage.getItem('mf04_kiosk_session_draft_user-1_ticket-1')).toBeNull()
    expect(webKioskBridge.getSessionToken('ticket-1')).toBeNull()
    expect(sessionStorage.getItem('oes_web_kiosk_device_id')).toBe(originalDeviceId)
    expect(webKioskBridge.getDeviceId()).toBe(originalDeviceId)

    const preservedDraft = await loadWritingDraftLocal('ticket-1', 'q-write-1', null, 'user-1')
    expect(preservedDraft?.writtenAnswerText).toBe('Nội dung tự luận chưa kịp đồng bộ lên máy chủ')
  })

  it('keeps the newly logged-in user drafts intact on cross-tab account switch clearSession()', async () => {
    sessionStorage.setItem('oes_web_kiosk_device_id', 'WEB-KIOSK-CROSS-TAB-123456')

    await saveWritingDraftLocal({
      userId: 'user-old',
      ticketId: 'ticket-old',
      questionId: 'q-old',
      writtenAnswerText: 'Nháp của tài khoản cũ',
      draftVersion: 1,
      timeSpentSeconds: 30,
    })
    await saveWritingDraftLocal({
      userId: 'user-new',
      ticketId: 'ticket-new',
      questionId: 'q-new',
      writtenAnswerText: 'Nháp của tài khoản mới ở tab 2',
      draftVersion: 2,
      timeSpentSeconds: 45,
    })

    authService.clearSession({
      preserveDeviceId: true,
      preserveWritingDraftsForUserId: 'user-new',
    })

    expect(sessionStorage.getItem('oes_web_kiosk_device_id')).toBe('WEB-KIOSK-CROSS-TAB-123456')
    await expect(loadWritingDraftLocal('ticket-old', 'q-old', null, 'user-old')).resolves.toBeNull()
    const newUserDraft = await loadWritingDraftLocal('ticket-new', 'q-new', null, 'user-new')
    expect(newUserDraft?.writtenAnswerText).toBe('Nháp của tài khoản mới ở tab 2')
  })
})
