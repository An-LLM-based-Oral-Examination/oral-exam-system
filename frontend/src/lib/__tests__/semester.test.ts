import { describe, expect, it } from 'vitest'
import { pickCurrentSemester, sortSemestersNewestFirst } from '../semester'
import type { SemesterOption } from '@/types/class.types'

function makeSemester(overrides: Partial<SemesterOption> & { id: string; code: string }): SemesterOption {
  return {
    name: overrides.code,
    startDate: '2026-01-01',
    endDate: '2026-04-30',
    isActive: true,
    ...overrides,
  }
}

describe('semester helpers', () => {
  it('returns undefined when semester list is empty', () => {
    expect(pickCurrentSemester([])).toBeUndefined()
    expect(sortSemestersNewestFirst([])).toEqual([])
  })

  it('picks the covering active semester when today is inside a semester', () => {
    const sp26 = makeSemester({ id: 'sp26', code: 'SP26', startDate: '2026-01-05', endDate: '2026-04-25' })
    const su26 = makeSemester({ id: 'su26', code: 'SU26', startDate: '2026-05-04', endDate: '2026-08-20' })
    const fa26 = makeSemester({ id: 'fa26', code: 'FA26', startDate: '2026-09-07', endDate: '2026-12-20' })

    const picked = pickCurrentSemester([sp26, su26, fa26], true, new Date(2026, 6, 15))
    expect(picked?.id).toBe('su26')
  })

  it('picks the nearest upcoming semester during an inter-semester break instead of oldest first', () => {
    const sp26 = makeSemester({ id: 'sp26', code: 'SP26', startDate: '2026-01-05', endDate: '2026-04-25' })
    const su26 = makeSemester({ id: 'su26', code: 'SU26', startDate: '2026-05-04', endDate: '2026-08-20' })
    const fa26 = makeSemester({ id: 'fa26', code: 'FA26', startDate: '2026-09-07', endDate: '2026-12-20' })

    // Ngày 2026-08-28 nằm giữa SU26 và FA26 -> phải chọn FA26 (sắp diễn ra gần nhất), không rơi về SP26!
    const picked = pickCurrentSemester([sp26, su26, fa26], true, new Date(2026, 7, 28))
    expect(picked?.id).toBe('fa26')
  })

  it('picks the most recently ended semester when all semesters are in the past', () => {
    const sp25 = makeSemester({ id: 'sp25', code: 'SP25', startDate: '2025-01-05', endDate: '2025-04-25' })
    const fa25 = makeSemester({ id: 'fa25', code: 'FA25', startDate: '2025-09-05', endDate: '2025-12-20' })

    const picked = pickCurrentSemester([sp25, fa25], true, new Date(2026, 1, 10))
    expect(picked?.id).toBe('fa25')
  })

  it('does not fall back to inactive past or inactive covering semesters when fallbackToFirst is false', () => {
    const pastInactive = makeSemester({
      id: 'su26',
      code: 'SU26',
      startDate: '2026-05-01',
      endDate: '2026-08-31',
      isActive: false,
    })
    const coveringInactive = makeSemester({
      id: 'fa26',
      code: 'FA26',
      startDate: '2026-09-01',
      endDate: '2026-12-31',
      isActive: false,
    })

    expect(pickCurrentSemester([pastInactive], false, new Date(2026, 10, 17))).toBeUndefined()
    expect(pickCurrentSemester([coveringInactive], false, new Date(2026, 10, 17))).toBeUndefined()
  })

  it('sorts semesters newest first without mutating input', () => {
    const sp26 = makeSemester({ id: 'sp26', code: 'SP26', startDate: '2026-01-05', endDate: '2026-04-25' })
    const fa26 = makeSemester({ id: 'fa26', code: 'FA26', startDate: '2026-09-07', endDate: '2026-12-20' })
    const su26 = makeSemester({ id: 'su26', code: 'SU26', startDate: '2026-05-04', endDate: '2026-08-20' })
    const input = [sp26, fa26, su26]

    const sorted = sortSemestersNewestFirst(input)
    expect(sorted.map((item) => item.code)).toEqual(['FA26', 'SU26', 'SP26'])
    expect(input.map((item) => item.code)).toEqual(['SP26', 'FA26', 'SU26'])
  })
})
