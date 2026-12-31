import { expect, it } from 'vitest'
import { writingWordLimit } from '../writingWordLimit'

const config = '{"minWords":150,"maxWords":250}'

it.each([
  [125, 'Còn thiếu 25 từ.'],
  [150, ''],
  [250, ''],
  [251, ''],
] as const)('checks a %i-word essay against the configured range', (size, warning) => {
  expect(writingWordLimit('word  '.repeat(size), config)).toEqual({
    count: size, target: 150, warning,
  })
})

it('handles one-sided limits and missing configuration', () => {
  expect(writingWordLimit('A short essay', '{"MinWords":4}').warning).toBe('Còn thiếu 1 từ.')
  expect(writingWordLimit('A short essay', '{"maxWords":2}').warning).toBe('')
  expect(writingWordLimit('A short essay').warning).toBe('')
})
