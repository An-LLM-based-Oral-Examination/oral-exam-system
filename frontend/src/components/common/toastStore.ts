import { clarifyToastText, NETWORK_ERROR_TOAST } from '@/lib/userMessage'

export const LOAD_FAILURE_TOAST = 'Không tải được một số dữ liệu. Vui lòng làm mới trang.'

export type ToastTone = 'success' | 'info' | 'warning' | 'error'

export type ToastItem = {
  id: string
  message: string
  tone: ToastTone
  durationMs: number
}

const DURATION_MS: Record<ToastTone, number> = {
  success: 3000,
  info: 4000,
  warning: 5000,
  error: 5000,
}

const MAX_TOASTS = 3

type Listener = () => void

let toasts: ToastItem[] = []
const listeners = new Set<Listener>()
const timers = new Map<string, number>()
let seed = 0

function emit() {
  for (const listener of listeners) listener()
}

function clearTimer(id: string) {
  const timer = timers.get(id)
  if (timer == null) return
  window.clearTimeout(timer)
  timers.delete(id)
}

export function getToasts() {
  return toasts
}

export function subscribeToasts(listener: Listener) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function dismissToast(id: string) {
  clearTimer(id)
  const next = toasts.filter((item) => item.id !== id)
  if (next.length === toasts.length) return
  toasts = next
  emit()
}

function push(message: string, tone: ToastTone, durationMs?: number) {
  const text = clarifyToastText(message)
  if (!text) return
  const duplicate = toasts.some(
    (item) => item.message === text && (item.tone === tone || text === NETWORK_ERROR_TOAST),
  )
  if (duplicate) return
  if (
    tone === 'error' &&
    (text === LOAD_FAILURE_TOAST || text === 'Không thể hoàn tất yêu cầu.') &&
    toasts.some((item) => item.tone === 'error' && item.message === NETWORK_ERROR_TOAST)
  ) return

  const duration = durationMs ?? DURATION_MS[tone]
  const id = `toast-${Date.now()}-${seed++}`
  const nextItem: ToastItem = { id, message: text, tone, durationMs: duration }
  // Network errors supersede the generic load warning, even if the page reported first.
  if (tone === 'error' && text === NETWORK_ERROR_TOAST) {
    toasts = toasts.filter(item => {
      if (item.tone !== 'error' || item.message !== LOAD_FAILURE_TOAST) return true
      clearTimer(item.id)
      return false
    })
  }
  const overflow = [...toasts, nextItem]
  const removed = overflow.slice(0, Math.max(0, overflow.length - MAX_TOASTS))
  for (const item of removed) clearTimer(item.id)
  toasts = overflow.slice(-MAX_TOASTS)
  emit()

  timers.set(
    id,
    window.setTimeout(() => dismissToast(id), duration),
  )
  return id
}

export const toast = {
  success(message: string, durationMs?: number) {
    return push(message, 'success', durationMs)
  },
  info(message: string, durationMs?: number) {
    push(message, 'info', durationMs)
  },
  warning(message: string, durationMs?: number) {
    push(message, 'warning', durationMs)
  },
  error(message: string, durationMs?: number) {
    push(message, 'error', durationMs)
  },
  dismiss: dismissToast,
}
