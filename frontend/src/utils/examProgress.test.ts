import { expect, it } from 'vitest'
import { examSummary, readProgress, saveProgress } from './examProgress'

it('counts only synced answers and preserves question numbering', () => {
  const summary = examSummary(['missing', 'draft', 'saved', 'missing'])
  expect(summary).toContain('1/4')
  expect(summary).toContain('đồng bộ: 1')
  expect(summary).toContain('1, 4')
})

it('isolates progress by room and clears it on completion', () => {
  saveProgress('mock:1', { item: 2 })
  expect(readProgress('class:1', null)).toBeNull()
  expect(readProgress('mock:1', null)).toEqual({ item: 2 })
  saveProgress('mock:1', null)
  expect(readProgress('mock:1', null)).toBeNull()
})
