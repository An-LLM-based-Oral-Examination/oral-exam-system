import { describe, expect, it } from 'vitest'
import { isLanguageCourse } from '../courseLanguage'

describe('isLanguageCourse', () => {
  it('returns true for ENT001..ENT503 (case-insensitive and trimmed)', () => {
    expect(isLanguageCourse('ENT001')).toBe(true)
    expect(isLanguageCourse('ENT101')).toBe(true)
    expect(isLanguageCourse('ENT303')).toBe(true)
    expect(isLanguageCourse('ENT503')).toBe(true)
    expect(isLanguageCourse('  ent202  ')).toBe(true)
  })

  it('returns false for SE courses, non-matching codes, and empty/null values', () => {
    expect(isLanguageCourse('PRN231')).toBe(false)
    expect(isLanguageCourse('SWD392')).toBe(false)
    expect(isLanguageCourse('SWR302')).toBe(false)
    expect(isLanguageCourse('SWT301')).toBe(false)
    expect(isLanguageCourse('PRF192')).toBe(false)
    expect(isLanguageCourse('ENW492')).toBe(false)
    expect(isLanguageCourse('ENT12')).toBe(false)
    expect(isLanguageCourse('ENT1234')).toBe(false)
    expect(isLanguageCourse('')).toBe(false)
    expect(isLanguageCourse(null)).toBe(false)
    expect(isLanguageCourse(undefined)).toBe(false)
  })
})
