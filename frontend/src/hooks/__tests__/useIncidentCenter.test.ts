import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { useOfficerInbox } from '../useIncidentCenter'
import { incidentSummary } from '@/services/incidentCenter.service'
import { createAntiCheatHubConnection } from '@/services/signalr.service'

vi.mock('@/services/incidentCenter.service', () => ({ incidentSummary: vi.fn() }))
vi.mock('@/services/signalr.service', () => ({ createAntiCheatHubConnection: vi.fn() }))
afterEach(() => {
  cleanup()
  vi.resetAllMocks()
  vi.useRealTimers()
})

it('recovers a missed request via polling without a hub and cleans up', async () => {
  vi.useFakeTimers()
  vi.mocked(createAntiCheatHubConnection).mockImplementation(() => {
    throw new Error('offline')
  })
  const item = { id: 'one', shiftId: 'morning', roomLab: 'LAB 1', seatNumber: 2, kind: 'SESSION_INTERRUPTED', queuedAt: '2027-01-01T01:00:00Z' }
  vi.mocked(incidentSummary)
    .mockResolvedValueOnce([])
    .mockResolvedValueOnce([item])
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValue([])
  const { result, unmount } = renderHook(() => useOfficerInbox(true))
  const tick = async (ms: number) =>
    act(async () => {
      await vi.advanceTimersByTimeAsync(ms)
    })
  await tick(15000)
  expect(result.current.count).toBe(1)
  expect(result.current.notice?.to).toContain('incident=one')
  await tick(15000)
  expect(result.current.count).toBe(1)
  expect(result.current.items).toEqual([item])
  await tick(15000)
  expect(result.current.count).toBe(0)
  unmount()
  await tick(30000)
  expect(incidentSummary).toHaveBeenCalledTimes(4)
})

it('does not subscribe or fetch data for other roles', () => {
  renderHook(() => useOfficerInbox(false))
  expect(createAntiCheatHubConnection).not.toHaveBeenCalled()
  expect(incidentSummary).not.toHaveBeenCalled()
})

it('does not start a discarded inbox connection during StrictMode remount', async () => {
  const start = vi.fn().mockResolvedValue(undefined)
  const invoke = vi.fn().mockResolvedValue(undefined)
  vi.mocked(incidentSummary).mockResolvedValue([])
  vi.mocked(createAntiCheatHubConnection).mockImplementation(() => ({
    start, invoke, on: vi.fn(), off: vi.fn(), onclose: vi.fn(), onreconnected: vi.fn(),
    stop: vi.fn().mockResolvedValue(undefined),
  }) as unknown as ReturnType<typeof createAntiCheatHubConnection>)
  renderHook(() => useOfficerInbox(true), { reactStrictMode: true })
  await act(async () => { await Promise.resolve() })
  expect(start).toHaveBeenCalledTimes(1)
  expect(invoke).toHaveBeenCalledWith('JoinIncidentInbox')
})
