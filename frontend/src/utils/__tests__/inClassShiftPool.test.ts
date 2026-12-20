import { describe, expect, it } from 'vitest'
import type { InClassShiftPoolStats } from '@/types/inClassShift.types'
import { evaluateInClassPoolSelection } from '../inClassShiftPool'

const basePoolStats: InClassShiftPoolStats = {
  classId: 'class-1',
  courseId: 'course-1',
  courseCode: 'SWD392',
  courseBankCounts: { easy: 6, medium: 6, hard: 6, total: 18 },
  clos: [
    {
      cloId: 'clo-1',
      cloCode: 'CLO1',
      description: 'CLO 1',
      counts: { easy: 3, medium: 3, hard: 3, total: 9 },
    },
    {
      cloId: 'clo-2',
      cloCode: 'CLO2',
      description: 'CLO 2',
      counts: { easy: 3, medium: 3, hard: 3, total: 9 },
    },
    {
      cloId: 'clo-3',
      cloCode: 'CLO3',
      description: 'CLO 3',
      counts: { easy: 3, medium: 3, hard: 3, total: 9 },
    },
  ],
}

describe('inClassShiftPool R1 #12 (SELECTED_CLOS cap vs totalQuestionsPerStudent)', () => {
  it('blocks when selectedCloIds.length exceeds totalQuestionsPerStudent', () => {
    const result = evaluateInClassPoolSelection({
      poolStats: basePoolStats,
      poolMode: 'SELECTED_CLOS',
      totalQuestionsPerStudent: 2,
      selectedDifficulties: ['easy', 'medium'],
      selectedCloIds: ['clo-1', 'clo-2', 'clo-3'],
    })

    expect(result.isValid).toBe(false)
    expect(result.errors).toContain(
      'Số CLO đã chọn (3) không được vượt quá tổng số câu hỏi mỗi sinh viên (2).',
    )
  })

  it('passes when unique selectedCloIds.length <= totalQuestionsPerStudent and allocates balanced counts', () => {
    const result = evaluateInClassPoolSelection({
      poolStats: basePoolStats,
      poolMode: 'SELECTED_CLOS',
      totalQuestionsPerStudent: 2,
      selectedDifficulties: ['easy', 'medium'],
      selectedCloIds: ['clo-1', 'clo-2', 'clo-1'],
    })

    expect(result.isValid).toBe(true)
    expect(result.errors).toEqual([])
    expect(result.cloPreview.map((item) => item.allocatedCount)).toEqual([1, 1])
  })
})
