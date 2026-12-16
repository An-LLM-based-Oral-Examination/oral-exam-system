import { beforeEach, describe, expect, it } from 'vitest'
import {
  clearLiveDraft,
  loadLiveDraft,
  saveLiveDraft,
  type LivePracticeDraft,
} from './livePracticeStorage'

describe('livePracticeStorage', () => {
  beforeEach(() => {
    window.sessionStorage.clear()
  })

  it('round-trips live practice draft including question metadata and persona without leaking tokens', () => {
    const draft = {
      sessionId: 'live-session-1',
      courseId: 'course-1',
      courseCode: 'SWD392',
      courseName: 'Software Architecture',
      isEnglishCourse: false,
      questionTitle: 'SOLID Principles',
      questionContent: 'Giải thích nguyên lý Dependency Inversion trong Clean Architecture.',
      cloCode: 'CLO2',
      persona: 'se_tech_lead',
      startedAtMs: 1_700_000_000_000,
      durationSeconds: 45,
      offTopicStrikes: 1,
      turns: [{ role: 'student', text: 'Dependency Inversion giúp đảo ngược sự phụ thuộc.', timestampMs: 1200 }],
      ephemeralToken: 'secret-token-should-never-persist',
    } as LivePracticeDraft & { ephemeralToken: string }

    saveLiveDraft(draft)

    const loaded = loadLiveDraft('live-session-1')
    expect(loaded).toEqual({
      sessionId: 'live-session-1',
      courseId: 'course-1',
      courseCode: 'SWD392',
      courseName: 'Software Architecture',
      isEnglishCourse: false,
      questionTitle: 'SOLID Principles',
      questionContent: 'Giải thích nguyên lý Dependency Inversion trong Clean Architecture.',
      cloCode: 'CLO2',
      persona: 'se_tech_lead',
      startedAtMs: 1_700_000_000_000,
      durationSeconds: 45,
      offTopicStrikes: 1,
      turns: [{ role: 'student', text: 'Dependency Inversion giúp đảo ngược sự phụ thuộc.', timestampMs: 1200 }],
    })

    const raw = window.sessionStorage.getItem('oralexam:live-practice-draft:live-session-1')
    expect(raw).not.toBeNull()
    expect(raw).not.toContain('secret-token-should-never-persist')

    clearLiveDraft('live-session-1')
    expect(loadLiveDraft('live-session-1')).toBeNull()
  })
})
