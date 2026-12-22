import { expect, it } from 'vitest'
import { formatViDateTime } from './formatViDateTime'

const date = new Date('2026-10-18T10:00:24Z')

it('separates a short clock and date in the requested time zone', () => {
  expect(formatViDateTime(date, { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Ho_Chi_Minh' }))
    .toBe('17:00 · 18/10/2026')
})

it('keeps seconds and leaves single values intact', () => {
  expect(formatViDateTime(date, { hour: '2-digit', minute: '2-digit', second: '2-digit', day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'UTC' }))
    .toBe('10:00:24 · 18/10/2026')
  expect(formatViDateTime(date, { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'UTC' })).toBe('18/10/2026')
  expect(formatViDateTime(date, { hour: '2-digit', minute: '2-digit', timeZone: 'UTC' })).toBe('10:00')
})
