import { act, renderHook } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { canSuspendTicket, useDisciplineWindow } from './useDisciplineWindow'

afterEach(() => {
  vi.useRealTimers()
})

it('opens at StartTime and closes exactly at EndTime without waiting for the next server refresh', () => {
  vi.useFakeTimers()
  const start = '2027-01-01T01:00:00Z'
  const end = '2027-01-01T02:00:00Z'
  vi.setSystemTime(Date.parse(start) - 1)
  const { result, unmount } = renderHook(() => useDisciplineWindow('IN_PROGRESS', start, end))
  expect(result.current).toBe(false)
  act(() => vi.advanceTimersByTime(1))
  expect(result.current).toBe(true)
  act(() => vi.advanceTimersByTime(3_600_000))
  expect(result.current).toBe(false)
  unmount()
})

it('allows temporary kiosk locks but excludes submitted, suspended, absent and finalized tickets', () => {
  const seat = { status: 'IN_PROGRESS', isCheckedIn: true }
  expect(canSuspendTicket(seat)).toBe(true)
  expect(canSuspendTicket({ ...seat, status: 'LOCKED' })).toBe(true)
  expect(canSuspendTicket({ ...seat, status: 'LOCKED', isLocked: true })).toBe(false)
  expect(canSuspendTicket({ ...seat, isCheckedIn: false })).toBe(false)
  expect(canSuspendTicket({ ...seat, isSuspended: true })).toBe(false)
  expect(canSuspendTicket({ ...seat, isAbsent: true })).toBe(false)
  expect(canSuspendTicket({ ...seat, submittedAt: '2027-01-01T01:18:00Z' })).toBe(false)
  for (const status of ['SCHEDULED', 'SUBMITTED', 'AI_GRADED', 'AUDITED', 'PUBLISHED']) {
    expect(canSuspendTicket({ ...seat, status })).toBe(false)
  }
})
