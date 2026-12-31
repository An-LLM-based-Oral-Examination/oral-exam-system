import { describe, expect, it } from 'vitest'
import { getAcademicProgramFilterOptions, matchesAcademicProgram } from '../academicProgramFilters'

describe('academic program filters', () => {
  it('builds unique options from available API data and keeps all programs first', () => {
    expect(
      getAcademicProgramFilterOptions([
        { academicProgramId: 'program-se', academicProgramCode: 'SE', academicProgramName: 'Software Engineering' },
        { academicProgramId: 'program-se', academicProgramCode: 'SE', academicProgramName: 'Software Engineering' },
        { academicProgramId: null, academicProgramCode: 'NO-ID', academicProgramName: 'Ignored' },
        { academicProgramId: 'program-ent', academicProgramCode: 'ENT', academicProgramName: 'English' },
      ]),
    ).toEqual([
      { value: 'ALL', label: 'Tất cả ngành' },
      { value: 'program-ent', label: 'ENT · English' },
      { value: 'program-se', label: 'SE · Software Engineering' },
    ])
  })

  it('matches only records from the selected program', () => {
    expect(matchesAcademicProgram({ academicProgramId: 'program-se' }, 'program-se')).toBe(true)
    expect(matchesAcademicProgram({ academicProgramId: 'program-ent' }, 'program-se')).toBe(false)
    expect(matchesAcademicProgram({}, 'ALL')).toBe(true)
  })
})
