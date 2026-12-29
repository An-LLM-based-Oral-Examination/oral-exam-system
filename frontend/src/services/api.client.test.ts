import { afterEach, describe, expect, it, vi } from 'vitest'
import { AxiosError, AxiosHeaders, type AxiosAdapter } from 'axios'
import apiClient from './api.client'
import { dismissToast, getToasts, LOAD_FAILURE_TOAST, toast } from '@/components/common/toastStore'
import { NETWORK_ERROR_TOAST } from '@/lib/userMessage'

afterEach(() => {
  sessionStorage.clear()
  for (const { id } of getToasts()) dismissToast(id)
  vi.restoreAllMocks()
})

function rejectingAdapter(status: number, data: unknown): AxiosAdapter {
  return async (config) => {
    throw new AxiosError('request failed', 'ERR_BAD_REQUEST', config, null, {
      data, status, statusText: 'Conflict', config, headers: new AxiosHeaders(),
    })
  }
}

describe('ProblemDetails consumer', () => {
  it.each([
    [NETWORK_ERROR_TOAST, LOAD_FAILURE_TOAST],
    [LOAD_FAILURE_TOAST, NETWORK_ERROR_TOAST],
  ])('keeps only the network error when the first toast is %s', (first, second) => {
    toast.error(first)
    toast.error(second)
    expect(getToasts().map(item => item.message)).toEqual([NETWORK_ERROR_TOAST])
  })

  it('shows one Vietnamese toast for simultaneous network failures', async () => {
    const adapter: AxiosAdapter = async (config) => {
      throw new AxiosError('Network Error', 'ERR_NETWORK', config)
    }

    await expect(apiClient.get('/one', { adapter, _silentAuthFailure: true })).rejects.toMatchObject({
      code: 'ERR_NETWORK',
    })
    expect(getToasts()).toHaveLength(0)

    const results = await Promise.allSettled([
      apiClient.get('/one', { adapter }),
      apiClient.get('/two', { adapter }),
    ])
    for (const result of results) {
      expect(result).toMatchObject({
        status: 'rejected',
        reason: { code: 'ERR_NETWORK', detail: 'Không thể hoàn tất yêu cầu.' },
      })
    }
    expect(getToasts()).toMatchObject([{ tone: 'error', message: NETWORK_ERROR_TOAST }])
  })

  it('uses actual HTTP status and retains errorCode/traceId/extensions', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    await expect(apiClient.get('/contract', {
      adapter: rejectingAdapter(409, { status: 400, title: 'Conflict', detail: 'CLO đang được dùng', errorCode: 'CLO_IN_USE', traceId: 'trace-1', references: 2 }),
    })).rejects.toMatchObject({ status: 409, detail: 'CLO đang được dùng', errorCode: 'CLO_IN_USE', traceId: 'trace-1', references: 2 })
  })

  it('continues reading legacy PascalCase errors during rollout', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    await expect(apiClient.get('/contract', {
      adapter: rejectingAdapter(403, { Title: 'Không được phép', Detail: 'Sai môn', Status: 403 }),
    })).rejects.toMatchObject({ status: 403, title: 'Không được phép', detail: 'Sai môn' })
  })

  it('extracts RFC 7807 ProblemDetails from application/problem+json Blob responses', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const blob = new Blob(
      [
        JSON.stringify({
          status: 400,
          title: 'Dữ liệu TTS không hợp lệ',
          detail: 'Nội dung tổng hợp giọng nói vượt quá giới hạn.',
          errorCode: 'TTS_TEXT_INVALID',
          traceId: 'trace-blob-1',
        }),
      ],
      { type: 'application/problem+json' },
    )
    await expect(
      apiClient.post('/speech/tts', { text: 'hello' }, {
        responseType: 'blob',
        adapter: rejectingAdapter(400, blob),
      }),
    ).rejects.toMatchObject({
      status: 400,
      title: 'Dữ liệu TTS không hợp lệ',
      detail: 'Nội dung tổng hợp giọng nói vượt quá giới hạn.',
      errorCode: 'TTS_TEXT_INVALID',
      traceId: 'trace-blob-1',
    })
  })

  it('parses untyped Blob and PascalCase ProblemDetails inside Blob responses', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const untypedBlob = new Blob([
      JSON.stringify({
        Title: 'Tạm khóa thao tác',
        Detail: 'Không thể xuất file báo cáo lúc này.',
        ErrorCode: 'EXPORT_LOCKED',
      }),
    ])
    await expect(
      apiClient.get('/official-exams/shifts/1/export-excel', {
        responseType: 'blob',
        adapter: rejectingAdapter(422, untypedBlob),
      }),
    ).rejects.toMatchObject({
      status: 422,
      title: 'Tạm khóa thao tác',
      detail: 'Không thể xuất file báo cáo lúc này.',
      ErrorCode: 'EXPORT_LOCKED',
    })
  })

  it('falls back safely when error Blob is HTML, empty, or binary audio', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})

    const htmlBlob = new Blob(['<html><body>502 Bad Gateway</body></html>'], { type: 'text/html' })
    let htmlRejection: { status: number; detail: string } | null = null
    try {
      await apiClient.get('/speech/tts', { responseType: 'blob', adapter: rejectingAdapter(502, htmlBlob) })
    } catch (err: unknown) {
      htmlRejection = err as { status: number; detail: string }
    }
    expect(htmlRejection).not.toBeNull()
    expect(htmlRejection?.status).toBe(502)
    expect(htmlRejection?.detail).toBe('request failed')
    expect(htmlRejection?.detail).not.toContain('<html>')

    const emptyBlob = new Blob([], { type: 'application/problem+json' })
    await expect(
      apiClient.get('/speech/tts', { responseType: 'blob', adapter: rejectingAdapter(500, emptyBlob) }),
    ).rejects.toMatchObject({ status: 500, detail: 'request failed' })

    const binaryBlob = new Blob([new Uint8Array([0xff, 0xfb, 0x90, 0x00])], { type: 'audio/mpeg' })
    await expect(
      apiClient.get('/speech/tts', { responseType: 'blob', adapter: rejectingAdapter(503, binaryBlob) }),
    ).rejects.toMatchObject({ status: 503, detail: 'request failed' })
  })

  it('detects 403 MUST_CHANGE_PASSWORD inside Blob and dispatches auth:must-change-password', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    sessionStorage.setItem('user_profile', JSON.stringify({ id: 'u1', mustChangePassword: false }))
    const listener = vi.fn()
    window.addEventListener('auth:must-change-password', listener)

    try {
      const blob = new Blob(
        [
          JSON.stringify({
            title: 'Cần đổi mật khẩu',
            detail: 'Bạn phải đổi mật khẩu trước khi tiếp tục.',
            errorCode: 'MUST_CHANGE_PASSWORD',
          }),
        ],
        { type: 'application/problem+json' },
      )
      await expect(
        apiClient.post('/speech/tts', { text: 'test' }, {
          responseType: 'blob',
          adapter: rejectingAdapter(403, blob),
        }),
      ).rejects.toMatchObject({
        status: 403,
        errorCode: 'MUST_CHANGE_PASSWORD',
        detail: 'Bạn phải đổi mật khẩu trước khi tiếp tục.',
      })
      expect(listener).toHaveBeenCalledTimes(1)
      expect(JSON.parse(sessionStorage.getItem('user_profile') || '{}')).toMatchObject({
        mustChangePassword: true,
      })
    } finally {
      window.removeEventListener('auth:must-change-password', listener)
    }
  })

  it('does not refresh token or retry duplicate 401 when wrong TOTP is submitted to in-class shift enter', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    sessionStorage.setItem('access_token', 'valid-student-jwt')
    const calledUrls: string[] = []

    const adapter: AxiosAdapter = async (config) => {
      calledUrls.push(config.url ?? '')
      throw new AxiosError('Unauthorized', 'ERR_BAD_REQUEST', config, null, {
        data: {
          status: 401,
          title: 'Sai mã vào phòng thi',
          detail: 'Mã vào phòng thi (TOTP) không chính xác hoặc đã hết hạn.',
          errorCode: 'INVALID_SHIFT_PASSWORD',
        },
        status: 401,
        statusText: 'Unauthorized',
        config,
        headers: new AxiosHeaders(),
      })
    }

    await expect(
      apiClient.post(
        '/student/in-class-shifts/11111111-1111-1111-1111-111111111111/enter',
        { password: '000000' },
        { adapter },
      ),
    ).rejects.toMatchObject({
      status: 401,
      errorCode: 'INVALID_SHIFT_PASSWORD',
    })

    expect(calledUrls).toEqual(['/student/in-class-shifts/11111111-1111-1111-1111-111111111111/enter'])
  })

  it('extracts ValidationProblemDetails.errors into detail when detail is omitted', async () => {
    await expect(
      apiClient.post(
        '/official-exams/sessions',
        {},
        {
          adapter: rejectingAdapter(400, {
            title: 'One or more validation errors occurred.',
            status: 400,
            errors: {
              RequiredSetCount: ['Số bộ đề phải lớn hơn 0.'],
            },
          }),
        },
      ),
    ).rejects.toMatchObject({
      status: 400,
      detail: 'Số bộ đề phải lớn hơn 0.',
    })
  })

  it('does not show a duplicate toast when caller re-toasts generic network failure detail', async () => {
    const adapter: AxiosAdapter = async (config) => {
      throw new AxiosError('Network Error', 'ERR_NETWORK', config)
    }
    const { toast } = await import('@/components/common/toastStore')
    try {
      await apiClient.get('/offline-check', { adapter })
    } catch (err: unknown) {
      const detail = (err as { detail?: string }).detail ?? ''
      toast.error(detail)
    }
    expect(getToasts()).toHaveLength(1)
    expect(getToasts()[0]).toMatchObject({ tone: 'error', message: NETWORK_ERROR_TOAST })
  })

  it('retries 401 with newer stored token first and still runs single-flight refresh if that token also returns 401', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    sessionStorage.setItem('access_token', 'stale-token-1')
    const authHeadersSent: string[] = []
    let refreshCalls = 0

    const adapter: AxiosAdapter = async (config) => {
      if (config.url === '/auth/refresh-token') {
        refreshCalls += 1
        return {
          data: { accessToken: 'fresh-token-3' },
          status: 200,
          statusText: 'OK',
          headers: new AxiosHeaders(),
          config,
        }
      }

      const authHeader =
        typeof config.headers?.get === 'function'
          ? String(config.headers.get('Authorization') ?? '')
          : String(config.headers?.Authorization ?? '')
      authHeadersSent.push(authHeader)

      if (authHeader === 'Bearer stale-token-1') {
        // Simulate another tab/flow writing a newer (but already expired) token before response returns
        sessionStorage.setItem('access_token', 'newer-expired-token-2')
        throw new AxiosError('Unauthorized', 'ERR_BAD_REQUEST', config, null, {
          data: { status: 401, detail: 'Token expired' },
          status: 401,
          statusText: 'Unauthorized',
          config,
          headers: new AxiosHeaders(),
        })
      }

      if (authHeader === 'Bearer newer-expired-token-2') {
        throw new AxiosError('Unauthorized', 'ERR_BAD_REQUEST', config, null, {
          data: { status: 401, detail: 'Stored token also expired' },
          status: 401,
          statusText: 'Unauthorized',
          config,
          headers: new AxiosHeaders(),
        })
      }

      return {
        data: { ok: true },
        status: 200,
        statusText: 'OK',
        headers: new AxiosHeaders(),
        config,
      }
    }

    const originalDefaultAdapter = apiClient.defaults.adapter
    apiClient.defaults.adapter = adapter
    try {
      const response = await apiClient.get<{ ok: boolean }>('/protected-resource')
      expect(response.data).toEqual({ ok: true })
      expect(authHeadersSent).toEqual([
        'Bearer stale-token-1',
        'Bearer newer-expired-token-2',
        'Bearer fresh-token-3',
      ])
      expect(refreshCalls).toBe(1)
    } finally {
      apiClient.defaults.adapter = originalDefaultAdapter
    }
  })
})
