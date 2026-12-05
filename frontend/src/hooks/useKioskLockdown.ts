import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'

export type KioskViolationEventType =
  | 'WINDOW_BLUR'
  | 'TAB_SWITCH'
  | 'FULLSCREEN_EXIT'
  | 'DISALLOWED_PROCESS'

export type KioskViolationSeverity = 'low' | 'medium' | 'high' | 'critical'

export interface KioskViolationEvent {
  clientEventId: string
  eventType: KioskViolationEventType
  severity: KioskViolationSeverity
  details: string
}

export interface ServerKioskViolationState {
  violationCount: number
  maxViolations?: number
  lockThreshold?: number
  remainingStrikes?: number
  isLocked: boolean
  eventType?: string
}

export interface UseKioskLockdownOptions {
  initialViolations?: number
  initialLocked?: boolean
  maxViolations?: number
  lockThreshold?: number
  enabled?: boolean
  onViolation?: (event: KioskViolationEvent) => void | Promise<void>
}

const DEFAULT_MAX_VIOLATIONS = 3
const DEFAULT_LOCK_THRESHOLD = 4
const VIOLATION_DEBOUNCE_MS = 800

function deriveAuthoritativeBlurCount(
  serverState: ServerKioskViolationState,
  nextThreshold: number,
  nextRemaining: number,
): number {
  const rawViolationCount = Math.max(0, serverState.violationCount)
  if (typeof serverState.remainingStrikes === 'number') {
    const fromStrikes = Math.max(0, nextThreshold - nextRemaining)
    if (nextRemaining === 0 && serverState.eventType === 'WINDOW_BLUR') {
      return Math.max(fromStrikes, rawViolationCount)
    }
    return fromStrikes
  }
  return rawViolationCount
}

function createClientEventId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID()
  }
  return `kiosk-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
}

/**
 * MF-04 Server-Authoritative Kiosk Mode Lockdown Hook.
 * Records debounced violation events with idempotent clientEventId and delegates
 * violation counting & lockdown state strictly to backend responses via syncFromServer.
 */
export function useKioskLockdown(options: UseKioskLockdownOptions = {}) {
  const {
    initialViolations = 0,
    initialLocked = false,
    maxViolations: initialMaxViolations = DEFAULT_MAX_VIOLATIONS,
    lockThreshold: initialLockThreshold = DEFAULT_LOCK_THRESHOLD,
    enabled = true,
    onViolation,
  } = options

  const [violations, setViolations] = useState(initialViolations)
  const [maxViolations, setMaxViolations] = useState(initialMaxViolations)
  const [lockThreshold, setLockThreshold] = useState(initialLockThreshold)
  const [remainingStrikes, setRemainingStrikes] = useState(
    Math.max(0, initialLockThreshold - initialViolations),
  )
  const [isLocked, setIsLocked] = useState(initialLocked)
  const [lastViolationEvent, setLastViolationEvent] = useState<KioskViolationEvent | null>(null)

  const enteredFullscreenRef = useRef(
    typeof document !== 'undefined' && Boolean(document.fullscreenElement),
  )
  const lastViolationAtByKeyRef = useRef<Map<string, number>>(new Map())
  const onViolationRef = useRef(onViolation)

  useLayoutEffect(() => {
    onViolationRef.current = onViolation
  }, [onViolation])

  const syncFromServer = useCallback(
    (
      serverState: ServerKioskViolationState,
      syncOptions: { allowUnlockReset?: boolean } = {},
    ) => {
      const allowUnlockReset = syncOptions.allowUnlockReset === true
      const nextMax = serverState.maxViolations ?? DEFAULT_MAX_VIOLATIONS
      const nextThreshold =
        serverState.lockThreshold ?? Math.max(nextMax + 1, DEFAULT_LOCK_THRESHOLD)
      const nextRemaining =
        typeof serverState.remainingStrikes === 'number'
          ? Math.max(0, serverState.remainingStrikes)
          : Math.max(0, nextThreshold - Math.max(0, serverState.violationCount))
      const nextViolations = deriveAuthoritativeBlurCount(serverState, nextThreshold, nextRemaining)
      const nextLocked = Boolean(serverState.isLocked)

      setMaxViolations(nextMax)
      setLockThreshold(nextThreshold)
      if (allowUnlockReset) {
        setViolations(nextViolations)
        setRemainingStrikes(nextRemaining)
        setIsLocked(nextLocked)
      } else {
        setViolations((prev) => Math.max(prev, nextViolations))
        setRemainingStrikes((prev) => Math.min(prev, nextRemaining))
        setIsLocked((prev) => prev || nextLocked)
      }
    },
    [],
  )

  const emitViolation = useCallback(
    (
      eventType: KioskViolationEventType,
      severity: KioskViolationSeverity,
      details: string,
      debounceKey: string = eventType,
    ) => {
      const now = Date.now()
      const lastAt = lastViolationAtByKeyRef.current.get(debounceKey) ?? 0
      if (now - lastAt < VIOLATION_DEBOUNCE_MS) {
        return
      }
      lastViolationAtByKeyRef.current.set(debounceKey, now)

      const event: KioskViolationEvent = {
        clientEventId: createClientEventId().slice(0, 128),
        eventType,
        severity,
        details,
      }
      setLastViolationEvent(event)
      void onViolationRef.current?.(event)
    },
    [],
  )

  useEffect(() => {
    if (!enabled || isLocked || document.fullscreenElement) return
    void document.documentElement.requestFullscreen?.().catch(() => undefined)
  }, [enabled, isLocked])

  useLayoutEffect(() => {
    if (!enabled || isLocked) return

    enteredFullscreenRef.current = Boolean(document.fullscreenElement)

    const handleContextMenu = (e: MouseEvent) => {
      e.preventDefault()
      emitViolation(
        'DISALLOWED_PROCESS',
        'medium',
        'Thí sinh mở menu chuột phải bị chặn trong phòng thi.',
        'contextmenu',
      )
    }

    const handleClipboardBlocked = (e: ClipboardEvent) => {
      e.preventDefault()
      emitViolation(
        'DISALLOWED_PROCESS',
        'medium',
        'Thao tác sao chép/cắt/dán bị chặn trong phòng thi.',
        'clipboard',
      )
    }

    const handleBlur = () => {
      emitViolation('WINDOW_BLUR', 'high', 'Cửa sổ làm bài mất tiêu điểm.', 'WINDOW_BLUR')
    }

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        emitViolation(
          'TAB_SWITCH',
          'high',
          'Thí sinh chuyển tab hoặc ẩn cửa sổ trình duyệt.',
          'TAB_SWITCH',
        )
      }
    }

    const handleFullscreenChange = () => {
      if (document.fullscreenElement) {
        enteredFullscreenRef.current = true
      } else if (enteredFullscreenRef.current) {
        emitViolation(
          'FULLSCREEN_EXIT',
          'high',
          'Thí sinh thoát khỏi chế độ toàn màn hình khi đang thi.',
          'FULLSCREEN_EXIT',
        )
      }
    }

    const handleKeyDown = (e: KeyboardEvent) => {
      const key = e.key
      const lowerKey = key.toLowerCase()
      const hasPrimaryMod = e.ctrlKey || e.metaKey
      if (
        key === 'F12' ||
        key === 'F11' ||
        key === 'Escape' ||
        (e.altKey && lowerKey === 'tab') ||
        (hasPrimaryMod && e.shiftKey && ['i', 'j', 'c'].includes(lowerKey)) ||
        (hasPrimaryMod && ['c', 'x', 'v', 'u', 'p', 's'].includes(lowerKey))
      ) {
        e.preventDefault()
        if (!e.repeat) {
          emitViolation(
            'DISALLOWED_PROCESS',
            'medium',
            `Tổ hợp phím bị chặn trong phòng thi (${key}).`,
            'shortcut',
          )
        }
      }
    }

    window.addEventListener('blur', handleBlur)
    document.addEventListener('visibilitychange', handleVisibilityChange)
    document.addEventListener('fullscreenchange', handleFullscreenChange)
    document.addEventListener('contextmenu', handleContextMenu)
    document.addEventListener('copy', handleClipboardBlocked)
    document.addEventListener('cut', handleClipboardBlocked)
    document.addEventListener('paste', handleClipboardBlocked)
    document.addEventListener('keydown', handleKeyDown)

    return () => {
      window.removeEventListener('blur', handleBlur)
      document.removeEventListener('visibilitychange', handleVisibilityChange)
      document.removeEventListener('fullscreenchange', handleFullscreenChange)
      document.removeEventListener('contextmenu', handleContextMenu)
      document.removeEventListener('copy', handleClipboardBlocked)
      document.removeEventListener('cut', handleClipboardBlocked)
      document.removeEventListener('paste', handleClipboardBlocked)
      document.removeEventListener('keydown', handleKeyDown)
      enteredFullscreenRef.current = false
    }
  }, [enabled, isLocked, emitViolation])

  const resetViolations = useCallback(() => {
    lastViolationAtByKeyRef.current.clear()
    setViolations(0)
    setMaxViolations(DEFAULT_MAX_VIOLATIONS)
    setLockThreshold(DEFAULT_LOCK_THRESHOLD)
    setRemainingStrikes(DEFAULT_LOCK_THRESHOLD)
    setIsLocked(false)
    setLastViolationEvent(null)
  }, [])

  return {
    violations,
    maxViolations,
    lockThreshold,
    remainingStrikes,
    isLocked,
    lastViolationEvent,
    syncFromServer,
    resetViolations,
  }
}

export { useKioskLockdown as useKiosk }
