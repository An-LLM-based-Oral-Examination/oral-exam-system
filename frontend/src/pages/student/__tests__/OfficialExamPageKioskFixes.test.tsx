import { describe, expect, it } from 'vitest'
import { normalizeWorkstationTicket } from '@/services/officialExam.service'

const BASE_NOW = '2026-12-10T08:00:00.000Z'
const EXAM_DEADLINE = '2026-12-10T08:15:00.000Z'
describe('Web kiosk contracts', () => {
  describe('Fix #1: normalizeWorkstationTicket accepts empty string content for Lobby & AUDIO_PROMPT_ORAL', () => {
    const rawTicketBase = {
      id: 'ticket-lobby-1',
      shiftId: 'shift-1',
      sessionTitle: 'ENT403 Final Exam',
      shiftName: 'Ca 1',
      roomLab: 'Lab 201',
      startTime: BASE_NOW,
      endTime: EXAM_DEADLINE,
      studentId: 'student-fix-1',
      seatNumber: 1,
      status: 'IN_PROGRESS',
      shiftStatus: 'in_progress',
      isExamPublished: true,
      isKioskLocked: false,
      serverNowUtc: BASE_NOW,
    }

    it('accepts content: "" in Lobby after check-in (!hasStartedExam) without 502 error', () => {
      const normalized = normalizeWorkstationTicket({
        ...rawTicketBase,
        questions: [
          {
            questionId: 'q-lobby-1',
            orderIndex: 1,
            title: 'Nội dung đang chờ bắt đầu',
            content: '',
            bloomLevel: 'Understand',
            difficulty: 'medium',
            archetypeCode: 'ORAL_STANDARD',
          },
        ],
      })

      expect(normalized.questions).toHaveLength(1)
      expect(normalized.questions[0]?.title).toBe('Nội dung đang chờ bắt đầu')
      expect(normalized.questions[0]?.content).toBe('')
    })

    it('accepts content: "" for AUDIO_PROMPT_ORAL (ENT Part 4C) without 502 error', () => {
      const normalized = normalizeWorkstationTicket({
        ...rawTicketBase,
        questions: [
          {
            questionId: 'q-4c-1',
            orderIndex: 1,
            title: 'Nghe và trả lời',
            content: '',
            bloomLevel: 'Apply',
            difficulty: 'medium',
            archetypeCode: 'AUDIO_PROMPT_ORAL',
            gradingMode: 'TRANSCRIPT_RUBRIC',
            keepStimulusVisible: false,
            items: [
              {
                id: 'item-4c-1',
                orderIndex: 1,
                promptText: '',
                internalWeight: 1,
                promptTtsAudioKey: 'exam-audio/ent403/4c-1.mp3',
                promptTtsPresignedUrl: 'https://r2.example.test/4c-1.mp3',
              },
            ],
          },
        ],
      })

      expect(normalized.questions).toHaveLength(1)
      expect(normalized.questions[0]?.archetypeCode).toBe('AUDIO_PROMPT_ORAL')
      expect(normalized.questions[0]?.content).toBe('')
    })

    it('still throws 502 when content is null, missing, or non-string', () => {
      for (const badContent of [null, undefined, 123, {}]) {
        try {
          normalizeWorkstationTicket({
            ...rawTicketBase,
            questions: [
              {
                questionId: 'q-bad',
                orderIndex: 1,
                title: 'Bad Question',
                ...(badContent !== undefined ? { content: badContent } : {}),
                bloomLevel: 'Understand',
                difficulty: 'easy',
              },
            ],
          })
          expect.unreachable('Expected 502 invalidResponse error')
        } catch (err) {
          expect(err).toMatchObject({ status: 502, detail: 'Câu hỏi thi thật thiếu nội dung.' })
        }
      }
    })
  })
})
