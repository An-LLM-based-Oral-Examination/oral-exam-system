import { expect, it } from 'vitest'
import { resolveContextSource } from '../resolveContextSource'

const slots = [0, 1, 2, 3].map(sectionIndex => ({
  sectionIndex, localId: 'w' + sectionIndex, archetype: 'TEXT_WRITING',
}))

it('prefers the last Writing in an earlier section, even with Writing before the target in the same section', () => {
  expect(resolveContextSource(slots, 2, '')).toBe('w1')
  expect(resolveContextSource(slots, 2, 'w2')).toBe('w1')
  expect(resolveContextSource(slots, 2, 'w3')).toBe('w1')
})

it('preserves a valid manual selection', () => {
  expect(resolveContextSource(slots, 2, 'w0')).toBe('w0')
})

it('leaves the source empty without a valid earlier Writing', () => {
  expect(resolveContextSource(slots, 0, '')).toBe('')
  expect(resolveContextSource(slots, undefined, 'w0')).toBe('')
  expect(resolveContextSource([{ ...slots[0], archetype: 'ORAL_STANDARD' }], 1, '')).toBe('')
})
