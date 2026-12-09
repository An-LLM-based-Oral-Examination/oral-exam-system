import { act, renderHook } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { useLiveMicrophoneLevel } from '../useLiveMicrophoneLevel'

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

it('raises and lowers the level with the microphone samples, then releases the stream', async () => {
  vi.useFakeTimers()
  let amplitude = 0
  const stop = vi.fn()
  const close = vi.fn().mockResolvedValue(undefined)
  vi.stubGlobal('AudioContext', class {
    close = close
    createAnalyser() {
      return {
        getByteTimeDomainData: (samples: Uint8Array) => samples.fill(128 + amplitude),
      }
    }
    createMediaStreamSource() {
      return { connect: vi.fn() }
    }
  })
  vi.stubGlobal('navigator', {
    mediaDevices: { getUserMedia: vi.fn().mockResolvedValue({ getTracks: () => [{ stop }] }) },
  })

  const { result, unmount } = renderHook(() => useLiveMicrophoneLevel(true))
  await act(async () => {})
  expect(result.current).toBe(0)

  amplitude = 5
  act(() => { vi.advanceTimersByTime(80) })
  const quietLevel = result.current ?? 0
  expect(quietLevel).toBeGreaterThan(0)
  amplitude = 10
  act(() => { vi.advanceTimersByTime(80) })
  expect(result.current).toBeGreaterThan(quietLevel)
  amplitude = 0
  act(() => { vi.advanceTimersByTime(80) })
  expect(result.current).toBe(0)

  unmount()
  expect(stop).toHaveBeenCalledOnce()
  expect(close).toHaveBeenCalledOnce()
  expect(vi.getTimerCount()).toBe(0)
})
