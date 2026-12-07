import type { KioskRequestHeaders } from '@/types/kiosk.types'

const SESSION_DEVICE_ID_KEY = 'oes_web_kiosk_device_id'
const SESSION_TOKEN_PREFIX = 'oes_web_kiosk_session_token_'
const KIOSK_SESSION_STORAGE_PREFIXES = ['oes_web_kiosk_', 'mf04_kiosk_'] as const
const KIOSK_WEB_VERSION = 'web-prototype-2.0.0'

/**
 * Shared contract between the React 19 Kiosk UI and the host runtime:
 * - Web SPA Prototype/Fallback uses WebKioskBridge (RAM + sessionStorage only).
 * - Sprint 4 Desktop Kiosk (OralExamination.DesktopKiosk) injects a native implementation
 *   backed by OS Keychain/DPAPI and encrypted LocalJournal via window.__OES_DESKTOP_KIOSK_BRIDGE__.
 */
export interface IKioskNativeBridge {
  readonly runtime: 'web-prototype' | 'desktop-kiosk'
  getDeviceId(): string
  getSessionToken(ticketId: string): string | null
  setSessionToken(ticketId: string, token: string): void
  clearSessionToken(ticketId: string): void
  getKioskVersion(): string
  getKioskHeaders(ticketId?: string | null): KioskRequestHeaders
  enterFullscreen(): Promise<void>
  exitFullscreen(): Promise<void>
  saveDraft<T>(scopeKey: string, payload: T): void
  loadDraft<T>(scopeKey: string): T | null
  clearDraft(scopeKey: string): void
}

declare global {
  interface Window {
    __OES_DESKTOP_KIOSK_BRIDGE__?: IKioskNativeBridge
  }
}

function generateWebKioskDeviceId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `WEB-KIOSK-${crypto.randomUUID()}`
  }
  const randomPart = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`
  return `WEB-KIOSK-${randomPart.padEnd(20, '0')}`
}

function isValidDeviceId(value: string | null | undefined): value is string {
  return typeof value === 'string' && /^[A-Za-z0-9._:-]{16,128}$/.test(value.trim())
}

export class WebKioskBridge implements IKioskNativeBridge {
  readonly runtime = 'web-prototype' as const
  private cachedDeviceId: string | null = null
  private readonly memorySessionTokens = new Map<string, string>()

  getDeviceId(): string {
    if (isValidDeviceId(this.cachedDeviceId)) {
      return this.cachedDeviceId
    }
    try {
      const existing = sessionStorage.getItem(SESSION_DEVICE_ID_KEY)
      if (isValidDeviceId(existing)) {
        this.cachedDeviceId = existing.trim()
        return this.cachedDeviceId
      }
    } catch {
      // sessionStorage có thể không khả dụng trong môi trường sandboxed.
    }

    const generated = generateWebKioskDeviceId()
    this.cachedDeviceId = generated
    try {
      sessionStorage.setItem(SESSION_DEVICE_ID_KEY, generated)
    } catch {
      // Giữ trong RAM khi không ghi được sessionStorage.
    }
    return generated
  }

  getSessionToken(ticketId: string): string | null {
    const normalizedId = ticketId.trim()
    if (!normalizedId) return null
    const fromMemory = this.memorySessionTokens.get(normalizedId)
    if (fromMemory) return fromMemory
    try {
      const stored = sessionStorage.getItem(`${SESSION_TOKEN_PREFIX}${normalizedId}`)
      if (stored && stored.trim()) {
        this.memorySessionTokens.set(normalizedId, stored.trim())
        return stored.trim()
      }
    } catch {
      // Bỏ qua lỗi đọc sessionStorage.
    }
    return null
  }

  setSessionToken(ticketId: string, token: string): void {
    const normalizedId = ticketId.trim()
    const normalizedToken = token.trim()
    if (!normalizedId || !normalizedToken) return
    this.memorySessionTokens.set(normalizedId, normalizedToken)
    try {
      sessionStorage.setItem(`${SESSION_TOKEN_PREFIX}${normalizedId}`, normalizedToken)
    } catch {
      // Giữ trong RAM nếu sessionStorage đầy.
    }
  }

  clearSessionToken(ticketId: string): void {
    const normalizedId = ticketId.trim()
    if (!normalizedId) return
    this.memorySessionTokens.delete(normalizedId)
    try {
      sessionStorage.removeItem(`${SESSION_TOKEN_PREFIX}${normalizedId}`)
    } catch {
      // Bỏ qua lỗi xóa sessionStorage.
    }
  }

  getKioskVersion(): string {
    return KIOSK_WEB_VERSION
  }

  getKioskHeaders(ticketId?: string | null): KioskRequestHeaders {
    const headers: KioskRequestHeaders = {
      deviceId: this.getDeviceId(),
      kioskVersion: this.getKioskVersion(),
    }
    if (ticketId) {
      const token = this.getSessionToken(ticketId)
      if (token) {
        headers.kioskSessionToken = token
      }
    }
    return headers
  }

  async enterFullscreen(): Promise<void> {
    if (typeof document === 'undefined') return
    await document.documentElement.requestFullscreen?.().catch(() => undefined)
  }

  async exitFullscreen(): Promise<void> {
    if (typeof document === 'undefined' || !document.fullscreenElement) return
    await document.exitFullscreen?.().catch(() => undefined)
  }

  saveDraft<T>(scopeKey: string, payload: T): void {
    try {
      sessionStorage.setItem(scopeKey, JSON.stringify(payload))
    } catch {
      // Bỏ qua lỗi giới hạn dung lượng sessionStorage.
    }
  }

  loadDraft<T>(scopeKey: string): T | null {
    try {
      const raw = sessionStorage.getItem(scopeKey)
      if (!raw) return null
      return JSON.parse(raw) as T
    } catch {
      return null
    }
  }

  clearDraft(scopeKey: string): void {
    try {
      sessionStorage.removeItem(scopeKey)
    } catch {
      // Bỏ qua lỗi xóa sessionStorage.
    }
  }

  clearAllSessionState(options?: ClearWebKioskSessionOptions): void {
    const preserveDeviceId = Boolean(options?.preserveDeviceId)
    if (!preserveDeviceId) {
      this.cachedDeviceId = null
    }
    this.memorySessionTokens.clear()
    try {
      if (typeof sessionStorage === 'undefined') return
      const keysToRemove: string[] = []
      for (let i = 0; i < sessionStorage.length; i += 1) {
        const key = sessionStorage.key(i)
        if (!key) continue
        if (preserveDeviceId && key === SESSION_DEVICE_ID_KEY) continue
        if (KIOSK_SESSION_STORAGE_PREFIXES.some((prefix) => key.startsWith(prefix))) {
          keysToRemove.push(key)
        }
      }
      for (const key of keysToRemove) {
        sessionStorage.removeItem(key)
      }
    } catch {
      // Bỏ qua lỗi truy cập sessionStorage trong môi trường sandboxed/test.
    }
  }
}

export interface ClearWebKioskSessionOptions {
  preserveDeviceId?: boolean
}

export const webKioskBridge = new WebKioskBridge()

export function clearWebKioskSessionState(options?: ClearWebKioskSessionOptions): void {
  webKioskBridge.clearAllSessionState(options)
}

export function getActiveKioskBridge(): IKioskNativeBridge {
  if (typeof window !== 'undefined' && window.__OES_DESKTOP_KIOSK_BRIDGE__) {
    return window.__OES_DESKTOP_KIOSK_BRIDGE__
  }
  return webKioskBridge
}

interface KioskTabSyncMessage {
  type: 'HELLO' | 'ACTIVE_ACK'
  tabId: string
  openedAt: number
}

function createKioskTabInstanceId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID()
  }
  return `tab-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
}

/**
 * Phát hiện Duplicate Tab trên cùng trình duyệt (khi Chrome/Edge nhân bản sessionStorage
 * chứa chung deviceId + kioskSessionToken sang tab thứ 2) bằng BroadcastChannel.
 */
export function watchKioskDuplicateTab(
  ticketId: string,
  onDuplicateDetected: () => void,
): () => void {
  const normalizedTicketId = ticketId.trim()
  if (!normalizedTicketId || typeof BroadcastChannel === 'undefined') {
    return () => undefined
  }

  let channel: BroadcastChannel | null = null
  const tabId = createKioskTabInstanceId()
  const openedAt = Date.now()
  let notified = false

  const triggerDuplicate = () => {
    if (notified) return
    notified = true
    onDuplicateDetected()
  }

  try {
    channel = new BroadcastChannel(`oes-kiosk-ticket-${normalizedTicketId}`)
    channel.onmessage = (event: MessageEvent<unknown>) => {
      const data = event.data as Partial<KioskTabSyncMessage> | null
      if (
        !data ||
        (data.type !== 'HELLO' && data.type !== 'ACTIVE_ACK') ||
        typeof data.tabId !== 'string' ||
        data.tabId === tabId
      ) {
        return
      }
      const peerOpenedAt = typeof data.openedAt === 'number' ? data.openedAt : 0
      if (data.type === 'HELLO') {
        const isSelfPrimary =
          openedAt < peerOpenedAt || (openedAt === peerOpenedAt && tabId < data.tabId)
        if (isSelfPrimary && !notified) {
          try {
            channel?.postMessage({
              type: 'ACTIVE_ACK',
              tabId,
              openedAt,
            } satisfies KioskTabSyncMessage)
          } catch {
            // Bỏ qua nếu kênh đã đóng.
          }
        } else {
          triggerDuplicate()
        }
        return
      }

      if (data.type === 'ACTIVE_ACK') {
        triggerDuplicate()
      }
    }

    channel.postMessage({
      type: 'HELLO',
      tabId,
      openedAt,
    } satisfies KioskTabSyncMessage)
  } catch {
    channel = null
  }

  return () => {
    if (!channel) return
    try {
      channel.close()
    } catch {
      // Bỏ qua lỗi khi đóng BroadcastChannel.
    }
  }
}
