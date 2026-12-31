import { describe, expect, it } from 'vitest'
import { oralWindow } from '../oralClock'

describe('SE oral mock clock', () => {
  const parts = [
    { title: 'Lý thuyết', minutes: 8, questionCount: 2 },
    { title: 'Tình huống', minutes: 12, questionCount: 3 },
  ]
  it('maps the exact boundary and a resumed clock to the correct questions', () => {
    expect(oralWindow(parts, 1200)).toMatchObject({ first: 0, end: 2, left: 480 })
    expect(oralWindow(parts, 721)).toMatchObject({ first: 0, end: 2, left: 1 })
    expect(oralWindow(parts, 720)).toMatchObject({ first: 2, end: 5, left: 720 })
    expect(oralWindow(parts, 361)).toMatchObject({ first: 2, end: 5, left: 361 })
  })
  it('leaves legacy sessions untimed and closes expired sessions', () => {
    expect(oralWindow(undefined, 60)).toBeNull()
    expect(oralWindow(parts, 0)).toBeNull()
  })
})
