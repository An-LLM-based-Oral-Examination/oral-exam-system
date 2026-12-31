import { describe, expect, it } from 'vitest'
import { isLanguageCourse } from '../courseLanguage'
import { isEnglishCourseCode } from '../mf04V4Archetypes'

describe('isLanguageCourse', () => {
  it('returns true for ENT001..ENT503 (case-insensitive and trimmed)', () => {
    expect(isLanguageCourse('ENT001')).toBe(true)
    expect(isLanguageCourse('ENT101')).toBe(true)
    expect(isLanguageCourse('ENT303')).toBe(true)
    expect(isLanguageCourse('ENT503')).toBe(true)
    expect(isLanguageCourse('  ent202  ')).toBe(true)
  })

  it('returns true for PEN and ENG courses and language academicProgramCode values', () => {
    expect(isLanguageCourse('PEN401')).toBe(true)
    expect(isLanguageCourse('pen301')).toBe(true)
    expect(isLanguageCourse('ENG102')).toBe(true)
    expect(isLanguageCourse('  eng201  ')).toBe(true)
    expect(isLanguageCourse('COM101', 'ENT')).toBe(true)
    expect(isLanguageCourse('COM101', 'PEN')).toBe(true)
    expect(isLanguageCourse('COM101', 'ENG')).toBe(true)
    expect(isLanguageCourse('COM101', '  pen401 ')).toBe(true)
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
    expect(isLanguageCourse('PEN12')).toBe(false)
    expect(isLanguageCourse('PEN1234')).toBe(false)
    expect(isLanguageCourse('ENG12')).toBe(false)
    expect(isLanguageCourse('ENG1234')).toBe(false)
    expect(isLanguageCourse('PRN231', 'SE')).toBe(false)
    expect(isLanguageCourse('')).toBe(false)
    expect(isLanguageCourse(null)).toBe(false)
    expect(isLanguageCourse(undefined)).toBe(false)
  })

  it('keeps mf04V4Archetypes.isEnglishCourseCode in parity with isLanguageCourse across ENT/PEN/ENG and program codes', () => {
    const cases: Array<[string | null | undefined, string | null | undefined, boolean]> = [
      ['COM101', 'PEN27', true],
      ['COM101', 'ENT27', true],
      ['COM101', 'ENT_SE', false],
      ['ENTERPRISE101', 'SE', false],
      ['ENT403', null, true],
      ['PEN401', null, true],
      ['ENG102', null, true],
      ['CUSTOM101', 'ENT', true],
      ['CUSTOM101', 'PEN', true],
      ['CUSTOM101', 'ENG', true],
      ['PRN231', 'SE', false],
      ['ENW492', null, false],
      ['ENT12', null, false],
      ['ENT1234', null, false],
    ]
    for (const [courseCode, programCode, expected] of cases) {
      expect(isLanguageCourse(courseCode, programCode)).toBe(expected)
      expect(isEnglishCourseCode(courseCode, programCode)).toBe(expected)
    }
  })
})
