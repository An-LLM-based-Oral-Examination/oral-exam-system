import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useKioskLockdown } from '../useKioskLockdown'

function setFullscreenElement(value: Element | null) {
  Object.defineProperty(document, 'fullscreenElement', {
    configurable: true,
    value,
  })
}

describe('useKioskLockdown — FULLSCREEN_EXIT first-exit detection', () => {
  const originalRequestFullscreen = document.documentElement.requestFullscreen

  beforeEach(() => {
    setFullscreenElement(null)
    document.documentElement.requestFullscreen = vi.fn().mockResolvedValue(undefined)
  })

  afterEach(() => {
    setFullscreenElement(null)
    document.documentElement.requestFullscreen = originalRequestFullscreen
    vi.restoreAllMocks()
  })

  it('triggers FULLSCREEN_EXIT on the very first fullscreenchange when already fullscreen on mount', () => {
    const onViolation = vi.fn()
    setFullscreenElement(document.documentElement)

    renderHook(() =>
      useKioskLockdown({
        enabled: true,
        onViolation,
      }),
    )

    expect(document.documentElement.requestFullscreen).not.toHaveBeenCalled()

    act(() => {
      setFullscreenElement(null)
      document.dispatchEvent(new Event('fullscreenchange'))
    })

    expect(onViolation).toHaveBeenCalledTimes(1)
    expect(onViolation).toHaveBeenCalledWith(
      expect.objectContaining({
        eventType: 'FULLSCREEN_EXIT',
        severity: 'high',
        clientEventId: expect.any(String),
      }),
    )
  })

  it('triggers FULLSCREEN_EXIT on first exit when fullscreen was entered before enabled became true (OfficialExamPage flow)', () => {
    const onViolation = vi.fn()

    const { rerender } = renderHook(
      ({ enabled }: { enabled: boolean }) =>
        useKioskLockdown({
          enabled,
          onViolation,
        }),
      { initialProps: { enabled: false } },
    )

    // Simulate bridge.enterFullscreen() completing before audioRecorder.startRecording() enables lockdown.
    setFullscreenElement(document.documentElement)
    rerender({ enabled: true })

    act(() => {
      setFullscreenElement(null)
      document.dispatchEvent(new Event('fullscreenchange'))
    })

    expect(onViolation).toHaveBeenCalledTimes(1)
    expect(onViolation).toHaveBeenCalledWith(
      expect.objectContaining({
        eventType: 'FULLSCREEN_EXIT',
        severity: 'high',
      }),
    )
  })

  it('does not emit false-positive FULLSCREEN_EXIT if fullscreen was never active', () => {
    const onViolation = vi.fn()
    setFullscreenElement(null)

    renderHook(() =>
      useKioskLockdown({
        enabled: true,
        onViolation,
      }),
    )

    act(() => {
      document.dispatchEvent(new Event('fullscreenchange'))
    })

    expect(onViolation).not.toHaveBeenCalled()
  })

  it('derives authoritative blur count from remainingStrikes when non-blur DISALLOWED_PROCESS returns higher per-event violationCount', () => {
    const { result } = renderHook(() => useKioskLockdown({ enabled: true }))

    act(() => {
      result.current.syncFromServer({
        eventType: 'DISALLOWED_PROCESS',
        violationCount: 6,
        maxViolations: 3,
        lockThreshold: 4,
        remainingStrikes: 4,
        isLocked: false,
      })
    })

    expect(result.current.violations).toBe(0)
    expect(result.current.remainingStrikes).toBe(4)
    expect(result.current.isLocked).toBe(false)

    act(() => {
      result.current.syncFromServer({
        eventType: 'WINDOW_BLUR',
        violationCount: 2,
        maxViolations: 3,
        lockThreshold: 4,
        remainingStrikes: 2,
        isLocked: false,
      })
    })

    expect(result.current.violations).toBe(2)
    expect(result.current.remainingStrikes).toBe(2)
  })

  it('debounces per event category so right-click or copy never swallows an immediate WINDOW_BLUR and ignores key repeat', () => {
    const onViolation = vi.fn()
    renderHook(() => useKioskLockdown({ enabled: true, onViolation }))

    act(() => {
      document.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }))
      window.dispatchEvent(new Event('blur'))
      document.dispatchEvent(new Event('copy', { bubbles: true, cancelable: true }))
      document.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'c', ctrlKey: true, repeat: true, cancelable: true }),
      )
      document.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'p', ctrlKey: true, repeat: false, cancelable: true }),
      )
    })

    const types = onViolation.mock.calls.map((call) => call[0].eventType)
    expect(types).toEqual([
      'DISALLOWED_PROCESS',
      'WINDOW_BLUR',
      'DISALLOWED_PROCESS',
      'DISALLOWED_PROCESS',
    ])
  })

  it('keeps violation state monotonic on out-of-order live responses, avoids 4/3 on pre-unlock replay, and resets only with allowUnlockReset', () => {
    const { result } = renderHook(() => useKioskLockdown({ enabled: true }))

    // Pre-unlock idempotent replay returning stale violationCount=4 with remainingStrikes=4 must stay 0
    act(() => {
      result.current.syncFromServer({
        eventType: 'WINDOW_BLUR',
        violationCount: 4,
        maxViolations: 3,
        lockThreshold: 4,
        remainingStrikes: 4,
        isLocked: false,
      })
    })
    expect(result.current.violations).toBe(0)
    expect(result.current.remainingStrikes).toBe(4)

    // Blur 4 locks ticket
    act(() => {
      result.current.syncFromServer({
        eventType: 'WINDOW_BLUR',
        violationCount: 4,
        maxViolations: 3,
        lockThreshold: 4,
        remainingStrikes: 0,
        isLocked: true,
      })
    })
    expect(result.current.isLocked).toBe(true)
    expect(result.current.violations).toBe(4)
    expect(result.current.remainingStrikes).toBe(0)

    // Stale parallel contextmenu response arriving late MUST NOT unlock or regress counts
    act(() => {
      result.current.syncFromServer({
        eventType: 'DISALLOWED_PROCESS',
        violationCount: 2,
        maxViolations: 3,
        lockThreshold: 4,
        remainingStrikes: 4,
        isLocked: false,
      })
    })
    expect(result.current.isLocked).toBe(true)
    expect(result.current.violations).toBe(4)
    expect(result.current.remainingStrikes).toBe(0)

    // Authoritative ticket hydration after EO unlock resets cleanly
    act(() => {
      result.current.syncFromServer(
        {
          violationCount: 0,
          maxViolations: 3,
          lockThreshold: 4,
          remainingStrikes: 4,
          isLocked: false,
        },
        { allowUnlockReset: true },
      )
    })
    expect(result.current.isLocked).toBe(false)
    expect(result.current.violations).toBe(0)
    expect(result.current.remainingStrikes).toBe(4)
  })
})
