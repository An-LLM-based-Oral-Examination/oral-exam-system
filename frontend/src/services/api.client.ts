import axios, { type AxiosError, type InternalAxiosRequestConfig } from 'axios'
import { toast } from '@/components/common/toastStore'
import { isNetworkError, NETWORK_ERROR_TOAST } from '@/lib/userMessage'
import type { ProblemDetails } from '@/types/auth.types'
import { safeJsonParse } from '@/utils/json.utils'
import { browserAuthSession } from '@/services/browserAuthSession'
import {
  getSessionEpoch,
  isSessionEpochCurrent,
  rotateSessionEpoch,
} from '@/services/authSessionState'

declare module 'axios' {
  interface AxiosRequestConfig {
    _retry?: boolean
    _retriedWithStoredToken?: boolean
    _skipAuthRefresh?: boolean
    _silentAuthFailure?: boolean
    suppressNetworkToast?: boolean
  }
}

type JsonRecord = Record<string, unknown>
type RetryConfig = InternalAxiosRequestConfig & {
  _retry?: boolean
  _retriedWithStoredToken?: boolean
  _skipAuthRefresh?: boolean
  _silentAuthFailure?: boolean
  _sessionEpoch?: string
}

function isRecord(value: unknown): value is JsonRecord {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  if (typeof Blob !== 'undefined' && value instanceof Blob) return false
  if (
    typeof ArrayBuffer !== 'undefined' &&
    (value instanceof ArrayBuffer || ArrayBuffer.isView(value))
  ) {
    return false
  }
  return true
}

const MAX_ERROR_BLOB_BYTES = 64 * 1024

async function readBlobText(blob: Blob): Promise<string> {
  if (typeof blob.text === 'function') {
    return blob.text()
  }
  if (typeof FileReader !== 'undefined') {
    return await new Promise<string>((resolve, reject) => {
      const reader = new FileReader()
      reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '')
      reader.onerror = () => reject(reader.error ?? new Error('Không đọc được nội dung lỗi Blob.'))
      reader.readAsText(blob)
    })
  }
  return ''
}

async function extractErrorPayload(responseData: unknown): Promise<JsonRecord> {
  if (isRecord(responseData)) return responseData
  if (typeof Blob !== 'undefined' && responseData instanceof Blob) {
    const mime = (responseData.type || '').toLowerCase()
    const looksReadable = !mime || mime.includes('json') || mime.startsWith('text/')
    if (!looksReadable || responseData.size === 0 || responseData.size > MAX_ERROR_BLOB_BYTES) {
      return {}
    }
    try {
      const rawText = await readBlobText(responseData)
      const parsed = safeJsonParse<unknown>(rawText, null)
      return isRecord(parsed) ? parsed : {}
    } catch {
      return {}
    }
  }
  return {}
}

function readString(record: JsonRecord, ...keys: string[]) {
  for (const key of keys) {
    const value = record[key]
    if (typeof value === 'string' && value.trim()) return value
  }
  return undefined
}

function extractFirstValidationError(record: JsonRecord): string | undefined {
  const rawErrors = record.errors ?? record.Errors
  if (Array.isArray(rawErrors)) {
    for (const item of rawErrors) {
      if (typeof item === 'string' && item.trim()) return item.trim()
    }
    return undefined
  }
  if (!isRecord(rawErrors)) return undefined
  for (const value of Object.values(rawErrors)) {
    if (Array.isArray(value)) {
      for (const item of value) {
        if (typeof item === 'string' && item.trim()) return item.trim()
      }
    } else if (typeof value === 'string' && value.trim()) {
      return value.trim()
    }
  }
  return undefined
}

export const apiClient = axios.create({
  baseURL: import.meta.env.VITE_API_BASE_URL || '/api/v1',
  withCredentials: true,
  headers: { 'Content-Type': 'application/json' },
  timeout: 15000,
  transformResponse: [
    (data) => {
      if (typeof data === 'string') {
        const trimmed = data.trim()
        if (!trimmed) return null
        try {
          return JSON.parse(trimmed)
        } catch {
          return data
        }
      }
      return data
    },
  ],
})

function safeSessionGet(key: string): string | null {
  if (typeof sessionStorage === 'undefined') return null
  try {
    return sessionStorage.getItem(key)
  } catch {
    return null
  }
}

function safeSessionSet(key: string, value: string): boolean {
  if (typeof sessionStorage === 'undefined') return false
  try {
    sessionStorage.setItem(key, value)
    return true
  } catch {
    return false
  }
}

function safeSessionRemove(key: string): void {
  if (typeof sessionStorage === 'undefined') return
  try {
    sessionStorage.removeItem(key)
  } catch {
    // Bỏ qua lỗi truy cập storage.
  }
}

let fallbackSessionEpoch = `mem-${Date.now()}`

function safeGetSessionEpoch(): string {
  try {
    return getSessionEpoch()
  } catch {
    return fallbackSessionEpoch
  }
}

function safeIsSessionEpochCurrent(expected: string): boolean {
  try {
    return isSessionEpochCurrent(expected)
  } catch {
    return expected === fallbackSessionEpoch
  }
}

function safeRotateSessionEpoch(): string {
  try {
    return rotateSessionEpoch()
  } catch {
    fallbackSessionEpoch = `mem-${Date.now()}-${Math.random().toString(36).slice(2)}`
    return fallbackSessionEpoch
  }
}

apiClient.interceptors.request.use(
  (config: InternalAxiosRequestConfig) => {
    const retryConfig = config as RetryConfig
    retryConfig._sessionEpoch = safeGetSessionEpoch()
    const token = safeSessionGet('access_token')
    if (token && config.headers) config.headers.Authorization = `Bearer ${token}`
    // Default Content-Type là application/json — FormData phải để browser gắn multipart + boundary.
    if (typeof FormData !== 'undefined' && config.data instanceof FormData && config.headers) {
      config.headers.delete('Content-Type')
    }
    return config
  },
  (error) => Promise.reject(error),
)

let refreshInFlight: { epoch: string; promise: Promise<string> } | null = null

function decodeJwtPayload(token: string): JsonRecord | null {
  const parts = token.split('.')
  if (parts.length !== 3 || !parts[1]) return null
  try {
    const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/')
    const padded = base64.padEnd(base64.length + ((4 - (base64.length % 4)) % 4), '=')
    const binary = atob(padded)
    const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0))
    const decoded = new TextDecoder().decode(bytes)
    const parsed = safeJsonParse<unknown>(decoded, null)
    return isRecord(parsed) ? parsed : null
  } catch {
    return null
  }
}

export function getJwtExpiryMs(token: string): number | null {
  const payload = decodeJwtPayload(token)
  if (!payload) return null
  return typeof payload.exp === 'number' && Number.isFinite(payload.exp) && payload.exp > 0
    ? payload.exp * 1000
    : null
}

function readMustChangeFromToken(token: string): boolean | undefined {
  const payload = decodeJwtPayload(token)
  if (!payload) return undefined
  return payload.must_change_password === 'true' || payload.must_change_password === true
}

async function refreshAccessToken(): Promise<string> {
  const epoch = safeGetSessionEpoch()
  const response = await browserAuthSession.withRefreshLock(() =>
    apiClient.post<{ accessToken: string }>(
      '/auth/refresh-token',
      {},
      { _skipAuthRefresh: true, suppressNetworkToast: true, withCredentials: true },
    ),
  )
  if (!response.data.accessToken) {
    throw new Error('Backend không trả về token mới hợp lệ')
  }

  // A response from an old session must never resurrect logout or replace a new login.
  if (!safeIsSessionEpochCurrent(epoch)) {
    throw new Error('Phiên đăng nhập đã thay đổi trong khi làm mới token')
  }

  safeSessionSet('access_token', response.data.accessToken)
  safeSessionRemove('refresh_token')
  const mustChange = readMustChangeFromToken(response.data.accessToken)
  const rawProfile = safeSessionGet('user_profile')
  if (rawProfile && mustChange !== undefined) {
    const parsedProfile = safeJsonParse<unknown>(rawProfile, null)
    if (isRecord(parsedProfile)) {
      safeSessionSet(
        'user_profile',
        JSON.stringify({ ...parsedProfile, mustChangePassword: mustChange }),
      )
    }
  }
  window.dispatchEvent(
    new CustomEvent('auth:token-refreshed', { detail: { token: response.data.accessToken } }),
  )
  return response.data.accessToken
}

async function runSingleFlightRefresh(): Promise<string> {
  const originalAccessToken = safeSessionGet('access_token')
  const originalEpoch = safeGetSessionEpoch()
  try {
    if (!refreshInFlight || refreshInFlight.epoch !== originalEpoch) {
      const entry = { epoch: originalEpoch, promise: Promise.resolve('') }
      entry.promise = refreshAccessToken().finally(() => {
        if (refreshInFlight === entry) refreshInFlight = null
      })
      refreshInFlight = entry
    }
    const token = await refreshInFlight.promise
    const storedToken = safeSessionGet('access_token')
    if (!safeIsSessionEpochCurrent(originalEpoch) || (storedToken !== null && storedToken !== token)) {
      throw new Error('Phiên đăng nhập đã thay đổi')
    }
    return token
  } catch (refreshError) {
    const failureStatus = isRecord(refreshError) ? refreshError.status : undefined
    if (
      safeIsSessionEpochCurrent(originalEpoch) &&
      safeSessionGet('access_token') === originalAccessToken &&
      (failureStatus === 401 || failureStatus === 403)
    ) {
      safeRotateSessionEpoch()
      safeSessionRemove('access_token')
      safeSessionRemove('refresh_token')
      safeSessionRemove('user_profile')
      window.dispatchEvent(new Event('auth:session-expired'))
    }
    throw refreshError
  }
}

export async function ensureFreshAccessToken(minValiditySeconds = 90): Promise<string> {
  const currentToken = safeSessionGet('access_token')
  if (!currentToken) return ''

  const expMs = getJwtExpiryMs(currentToken)
  if (expMs === null) return currentToken

  if (expMs - Date.now() > Math.max(0, minValiditySeconds) * 1000) {
    return currentToken
  }

  try {
    return await runSingleFlightRefresh()
  } catch {
    const latestToken = safeSessionGet('access_token')
    if (!latestToken) return ''
    const latestExpMs = getJwtExpiryMs(latestToken)
    if (latestExpMs === null || latestExpMs > Date.now()) {
      return latestToken
    }
    return ''
  }
}

apiClient.interceptors.response.use(
  (response) => response,
  async (error: AxiosError<unknown>) => {
    if (
      axios.isCancel(error) ||
      error.code === 'ERR_CANCELED' ||
      error.name === 'CanceledError' ||
      error.name === 'AbortError'
    ) {
      return Promise.reject(error)
    }

    const config = error.config as RetryConfig | undefined
    if (!error.response && isNetworkError(error)) {
      if (!config?._silentAuthFailure && !config?.suppressNetworkToast && typeof window !== 'undefined') {
        toast.error(NETWORK_ERROR_TOAST)
      }
      return Promise.reject({
        status: 500,
        code: 'ERR_NETWORK',
        title: 'Không thể xử lý yêu cầu',
        detail: 'Không thể hoàn tất yêu cầu.',
      } satisfies ProblemDetails)
    }
    const status = error.response?.status
    const url = config?.url ?? ''
    const isAuthEndpoint =
      url.includes('/auth/login') ||
      url.includes('/auth/password-login') ||
      url.includes('/auth/refresh-token') ||
      url.includes('/auth/google-login') ||
      url.includes('/auth/sign-out')

    const sentAuthHeader =
      typeof config?.headers?.get === 'function'
        ? config.headers.get('Authorization')
        : config?.headers?.Authorization
    const hadAuthHeader = typeof sentAuthHeader === 'string' && sentAuthHeader.trim().length > 0

    const responseStatus = error.response?.status ?? 500
    const responseData = error.response?.data
    const payload = await extractErrorPayload(responseData)

    const payloadErrorCode = readString(payload, 'errorCode', 'ErrorCode', 'code', 'Code') ?? ''
    const payloadDetail =
      readString(payload, 'detail', 'Detail', 'error', 'Error', 'message', 'Message') ??
      extractFirstValidationError(payload) ??
      ''
    const isShiftTotpEndpoint = /\/in-class-shifts\/[^/]+\/(enter|join)(?:[/?#]|$)/i.test(url)
    const isJwtBearerChallenge = /access token|bearer|token.*(hết hạn|không hợp lệ)|phiên đăng nhập/i.test(
      payloadDetail,
    )
    const isBusinessCredential401 =
      status === 401 &&
      (/(?:TOTP|OTP|SHIFT_PASSWORD|INVALID_PASSWORD|WRONG_PASSWORD)/i.test(payloadErrorCode) ||
        (isShiftTotpEndpoint &&
          Boolean(payloadErrorCode || (payloadDetail && !isJwtBearerChallenge))))

    if (
      status === 401 &&
      config &&
      !config._retry &&
      !config._skipAuthRefresh &&
      !isAuthEndpoint &&
      !isBusinessCredential401 &&
      hadAuthHeader &&
      typeof config._sessionEpoch === 'string' &&
      safeIsSessionEpochCurrent(config._sessionEpoch)
    ) {
      try {
        const currentStoredToken = safeSessionGet('access_token')
        const canRetryWithStoredToken =
          !config._retriedWithStoredToken &&
          Boolean(currentStoredToken) &&
          sentAuthHeader !== `Bearer ${currentStoredToken}`
        let token: string
        if (canRetryWithStoredToken && currentStoredToken) {
          config._retriedWithStoredToken = true
          token = currentStoredToken
        } else {
          config._retry = true
          token = await runSingleFlightRefresh()
        }
        if (config.signal?.aborted) {
          return Promise.reject(error)
        }
        if (config.headers) config.headers.Authorization = `Bearer ${token}`
        return apiClient.request(config)
      } catch {
        if (config.signal?.aborted) {
          return Promise.reject(error)
        }
        // Phản hồi lỗi gốc 401 hoặc xử lý hết phiên đã được runSingleFlightRefresh thực hiện.
      }
    }

    // Transport status is authoritative, including during mixed-version rollout.
    const normalizedStatus = responseStatus
    const detail = payloadDetail || error.message || 'Không thể kết nối đến máy chủ.'
    const title =
      readString(payload, 'title', 'Title') ??
      (error.response ? 'Không thể xử lý yêu cầu' : 'Lỗi kết nối hoặc máy chủ')

    const problem: ProblemDetails = { ...payload, status: normalizedStatus, title, detail }

    const isMustChangePasswordError =
      normalizedStatus === 403 &&
      (payload.code === 'MUST_CHANGE_PASSWORD' ||
        payload.errorCode === 'MUST_CHANGE_PASSWORD' ||
        title.includes('Cần đổi mật khẩu') ||
        detail.includes('Bạn phải đổi mật khẩu'))

    if (isMustChangePasswordError) {
      const rawProfile = safeSessionGet('user_profile')
      if (rawProfile) {
        const parsedProfile = safeJsonParse<unknown>(rawProfile, null)
        if (isRecord(parsedProfile)) {
          safeSessionSet(
            'user_profile',
            JSON.stringify({ ...parsedProfile, mustChangePassword: true }),
          )
        }
      }
      window.dispatchEvent(new Event('auth:must-change-password'))
      console.warn(`[API Error 403 MUST_CHANGE_PASSWORD]: ${detail}`)
      return Promise.reject(problem)
    }

    if (!config?._silentAuthFailure) console.warn(`[API Error ${normalizedStatus}]: ${detail}`)
    return Promise.reject(problem)
  },
)

export default apiClient
