import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { dismissToast, getToasts, toast } from '../toastStore'

beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(() => {
  for (const item of getToasts()) dismissToast(item.id)
  vi.useRealTimers()
})

it.each([
  ['success', 3000],
  ['info', 4000],
  ['warning', 5000],
  ['error', 5000],
] as const)('deduplicates visible %s messages and allows them after expiry', (tone, ms) => {
  toast[tone]('Thông báo')
  toast[tone]('Thông báo')
  vi.advanceTimersByTime(ms - 1)
  expect(getToasts()).toHaveLength(1)
  vi.advanceTimersByTime(1)
  expect(getToasts()).toHaveLength(0)
  toast[tone]('Thông báo')
  expect(getToasts()[0]).toMatchObject({ tone, message: 'Thông báo' })
})

it('preserves distinct tones and limits the stack to the newest three messages', () => {
  toast.info('A')
  toast.info('B')
  toast.success('B')
  toast.warning('C')
  expect(getToasts().map(({ tone }) => tone)).toEqual(['info', 'success', 'warning'])
})
