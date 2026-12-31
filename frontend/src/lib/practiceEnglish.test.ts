import { describe, expect, it } from 'vitest'
import type { PracticeQuestion } from '@/types/practice.types'
import {
  answerFields,
  averagePracticeScore,
  expandPracticeQuestions,
  formatClozeAnswer,
  parseClozeAnswer,
  resolvePracticeMode,
  safePracticeAudioUrl,
} from './practiceEnglish'

const item = (id: string, orderIndex: number, internalWeight = 1) => ({
  id,
  orderIndex,
  promptText: `Ý ${orderIndex}`,
  internalWeight,
})
const make = (archetypeCode: string, items: ReturnType<typeof item>[] = []) =>
  ({ questionId: 'parent', content: 'Ngữ liệu', rubricCriteria: [], archetypeCode, items }) as unknown as PracticeQuestion

describe('practiceEnglish', () => {
  it('tách ý con theo thứ tự và nộp lại đúng ID câu cha', () => {
    const steps = expandPracticeQuestions([make('STIMULUS_MULTI_ORAL', [item('b', 2), item('a', 1)])])
    expect(steps.map((step) => step.questionId)).toEqual(['a', 'b'])
    expect(answerFields(steps[0], 'text')).toEqual({ questionId: 'parent', questionItemId: 'a', inputModality: 'VOICE' })
    expect(expandPracticeQuestions(steps)).toEqual(steps)
  })

  it('chọn cách trả lời theo dạng bài, kể cả môn VoiceOnly', () => {
    expect(resolvePracticeMode(make('ORAL_CLOZE_READ_ALOUD'), 'text', true)).toBe('text')
    expect(resolvePracticeMode(make('TEXT_WRITING'), 'voice', true)).toBe('text')
    expect(resolvePracticeMode(make('STIMULUS_MULTI_ORAL'), 'text', false)).toBe('voice')
    expect(resolvePracticeMode(make('ORAL_STANDARD'), 'text', true)).toBe('voice')
    expect(answerFields(make('ORAL_CLOZE_READ_ALOUD'), 'text')).toEqual({ questionId: 'parent', questionItemId: null, inputModality: 'TEXT' })
    expect(answerFields(make('ORAL_STANDARD'), 'text')).toEqual({ questionId: 'parent' })
  })

  it('giữ đúng số ô trống khi bỏ trống ô ở giữa', () => {
    const text = formatClozeAnswer({ 1: 'cat', 2: '', 3: 'dog; bird' })
    expect(parseClozeAnswer(text)[1]).toBe('cat')
    expect(parseClozeAnswer(text)[2]).toBeUndefined()
    expect(parseClozeAnswer(text)[3]).toMatch(/^dog\s+bird$/)
  })

  it('từ chối link R2 công khai', () => {
    expect(safePracticeAudioUrl('https://pub-x.r2.dev/a.mp3')).toBeNull()
    expect(safePracticeAudioUrl('https://pub-x.r2.dev/a.mp3?X-Amz-Signature=abc')).toContain('X-Amz-Signature')
  })

  it('gộp ý con theo trọng số rồi chia đều cho số câu', () => {
    const steps = expandPracticeQuestions([
      make('STIMULUS_MULTI_ORAL', [item('a', 1, 3), item('b', 2, 1)]),
      { ...make('ORAL_STANDARD'), questionId: 'other' },
    ])
    const scores: Record<string, number> = { a: 8, b: 4, other: 5 }
    expect(averagePracticeScore(steps, (question) => scores[question.questionId])).toBe(6)
  })
})
