import { describe, expect, it } from 'vitest'
import type { InClassApprovedBasketQuestion, InClassShiftPoolStats } from '@/types/inClassShift.types'
import {
  evaluateInClassPoolSelection,
  formatPoolModeLabel,
  isFollowUpCompatibleWithArchetype,
  isPart4Archetype,
} from '../inClassShiftPool'

const englishPoolStats: InClassShiftPoolStats = {
  classId: 'cls-ent-1',
  courseId: 'course-ent-1',
  courseCode: 'ENT104',
  isEnglishCourse: true,
  courseBankCounts: { easy: 3, medium: 4, hard: 2, total: 9 },
  clos: [],
  questionTypes: [
    {
      questionTypeId: 'qt-cloze',
      code: 'READ_ALOUD_CLOZE',
      name: 'Part 1: Reading & Cloze',
      archetypeCode: 'ORAL_CLOZE_READ_ALOUD',
      counts: { easy: 2, medium: 1, hard: 0, total: 3 },
    },
    {
      questionTypeId: 'qt-listen',
      code: 'LISTENING_SPEAKING',
      name: 'Part 2.2: Listening',
      archetypeCode: 'STIMULUS_MULTI_ORAL',
      counts: { easy: 1, medium: 2, hard: 1, total: 4 },
    },
    {
      questionTypeId: 'qt-writing',
      code: 'ENGLISH_WRITING',
      name: 'Part 3: Writing',
      archetypeCode: 'TEXT_WRITING',
      counts: { easy: 0, medium: 1, hard: 1, total: 2 },
    },
  ],
}

describe('inClassShiftPool CT-5 QUESTION_TYPES helpers & validation', () => {
  it('identifies Part 4 archetypes and follow-up incompatibility accurately', () => {
    expect(isPart4Archetype('ORAL_REPRODUCTION')).toBe(true)
    expect(isPart4Archetype('AI_ROLEPLAY')).toBe(true)
    expect(isPart4Archetype('AUDIO_PROMPT_ORAL')).toBe(true)
    expect(isPart4Archetype('ORAL_CLOZE_READ_ALOUD')).toBe(false)

    expect(isFollowUpCompatibleWithArchetype('ORAL_STANDARD')).toBe(true)
    expect(isFollowUpCompatibleWithArchetype('TEXT_WRITING')).toBe(false)
    expect(isFollowUpCompatibleWithArchetype('ORAL_CLOZE_READ_ALOUD')).toBe(false)
    expect(isFollowUpCompatibleWithArchetype('STIMULUS_MULTI_ORAL')).toBe(false)

    expect(formatPoolModeLabel('QUESTION_TYPES')).toBe('Theo Loại câu hỏi (Part 1–2–3)')
  })

  it('validates QUESTION_TYPES sum == totalQuestionsPerStudent and per-type bank sufficiency', () => {
    const emptyRes = evaluateInClassPoolSelection({
      poolStats: englishPoolStats,
      poolMode: 'QUESTION_TYPES',
      totalQuestionsPerStudent: 3,
      selectedDifficulties: ['easy', 'medium'],
      selectedCloIds: [],
      typeAllocations: [],
    })
    expect(emptyRes.isValid).toBe(false)

    const mismatchSum = evaluateInClassPoolSelection({
      poolStats: englishPoolStats,
      poolMode: 'QUESTION_TYPES',
      totalQuestionsPerStudent: 3,
      selectedDifficulties: ['easy', 'medium'],
      selectedCloIds: [],
      typeAllocations: [
        { questionTypeId: 'qt-cloze', questionCount: 1 },
        { questionTypeId: 'qt-listen', questionCount: 1 },
      ],
    })
    expect(mismatchSum.isValid).toBe(false)
    expect(mismatchSum.errors.some((e) => e.includes('(2)') && e.includes('(3)'))).toBe(true)

    const validBank = evaluateInClassPoolSelection({
      poolStats: englishPoolStats,
      poolMode: 'QUESTION_TYPES',
      totalQuestionsPerStudent: 3,
      selectedDifficulties: ['easy', 'medium'],
      selectedCloIds: [],
      typeAllocations: [
        { questionTypeId: 'qt-cloze', questionCount: 1 },
        { questionTypeId: 'qt-listen', questionCount: 1 },
        { questionTypeId: 'qt-writing', questionCount: 1 },
      ],
    })
    expect(validBank.isValid).toBe(true)
    expect(validBank.typePreview).toHaveLength(3)
    expect(validBank.totalAvailable).toBe(7)
  })

  it('validates optional approved question basket sufficiency per type', () => {
    const basket = new Map<string, InClassApprovedBasketQuestion>([
      [
        'q-c1',
        {
          id: 'q-c1',
          title: 'Cloze 1',
          difficulty: 'easy',
          questionTypeId: 'qt-cloze',
        },
      ],
      [
        'q-l1',
        {
          id: 'q-l1',
          title: 'Listen 1',
          difficulty: 'medium',
          questionTypeId: 'qt-listen',
        },
      ],
    ])

    const insufficientBasket = evaluateInClassPoolSelection({
      poolStats: englishPoolStats,
      poolMode: 'QUESTION_TYPES',
      totalQuestionsPerStudent: 3,
      selectedDifficulties: ['easy', 'medium'],
      selectedCloIds: [],
      typeAllocations: [
        { questionTypeId: 'qt-cloze', questionCount: 2 },
        { questionTypeId: 'qt-listen', questionCount: 1 },
      ],
      selectedQuestionIds: ['q-c1', 'q-l1'],
      basketQuestionsById: basket,
    })
    expect(insufficientBasket.isValid).toBe(false)
    expect(insufficientBasket.errors.some((e) => e.includes('Giỏ câu hỏi đã chọn'))).toBe(true)

    const validBasket = evaluateInClassPoolSelection({
      poolStats: englishPoolStats,
      poolMode: 'QUESTION_TYPES',
      totalQuestionsPerStudent: 2,
      selectedDifficulties: ['easy', 'medium'],
      selectedCloIds: [],
      typeAllocations: [
        { questionTypeId: 'qt-cloze', questionCount: 1 },
        { questionTypeId: 'qt-listen', questionCount: 1 },
      ],
      selectedQuestionIds: ['q-c1', 'q-l1'],
      basketQuestionsById: basket,
    })
    expect(validBasket.isValid).toBe(true)
  })

  it('rejects Part 4 archetype if leaked into poolStats.questionTypes', () => {
    const leakedStats: InClassShiftPoolStats = {
      ...englishPoolStats,
      questionTypes: [
        {
          questionTypeId: 'qt-roleplay',
          code: 'ROLEPLAY',
          name: 'Part 4: Roleplay',
          archetypeCode: 'AI_ROLEPLAY',
          counts: { easy: 2, medium: 2, hard: 0, total: 4 },
        },
      ],
    }
    const res = evaluateInClassPoolSelection({
      poolStats: leakedStats,
      poolMode: 'QUESTION_TYPES',
      totalQuestionsPerStudent: 1,
      selectedDifficulties: ['easy'],
      selectedCloIds: [],
      typeAllocations: [{ questionTypeId: 'qt-roleplay', questionCount: 1 }],
    })
    expect(res.isValid).toBe(false)
    expect(res.errors.some((e) => e.includes('Part 4'))).toBe(true)
  })
})
