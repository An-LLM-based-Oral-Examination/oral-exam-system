import { describe, expect, it } from 'vitest'
import { formatSectionHeading } from './formatSectionHeading'

describe('formatSectionHeading', () => {
  it('avoids doubling the "Phần X" prefix when title already includes it', () => {
    expect(formatSectionHeading(1, 'Phần 1: Khởi động')).toBe('Phần 1: Khởi động')
    expect(formatSectionHeading(1, '  PHẦN 1. Kiến thức cốt lõi  ')).toBe(
      'PHẦN 1. Kiến thức cốt lõi',
    )
    expect(formatSectionHeading(2, 'Phần 2 - Xử lý tình huống')).toBe('Phần 2 - Xử lý tình huống')
    expect(formatSectionHeading(3, 'Phần 3 Tổng hợp')).toBe('Phần 3 Tổng hợp')
  })

  it('prepends "Phần X:" when title does not start with a section prefix', () => {
    expect(formatSectionHeading(1, 'Kiến thức nền tảng')).toBe('Phần 1: Kiến thức nền tảng')
    expect(formatSectionHeading(2, '  Thực hành tình huống  ')).toBe('Phần 2: Thực hành tình huống')
  })

  it('handles missing titles and missing orderIndex gracefully', () => {
    expect(formatSectionHeading(2, null)).toBe('Phần 2')
    expect(formatSectionHeading(2, '   ')).toBe('Phần 2')
    expect(formatSectionHeading(null, 'Tự luận ngắn')).toBe('Tự luận ngắn')
    expect(formatSectionHeading(undefined, null)).toBe('')
  })
})

it('avoids duplicate English part numbers', () => {
  expect(formatSectionHeading(1, 'Part 1: Social Interaction')).toBe('Part 1: Social Interaction')
})
