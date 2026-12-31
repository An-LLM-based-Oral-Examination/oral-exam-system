import { afterEach, describe, expect, it, vi } from 'vitest'
import { apiClient } from '@/services/api.client'
import { inClassShiftService } from '@/services/inClassShift.service'

vi.mock('@/services/api.client', () => ({
  apiClient: {
    get: vi.fn(),
    post: vi.fn(),
    put: vi.fn(),
    delete: vi.fn(),
  },
}))

describe('inClassShiftService CT-5 Gate 2 Challenger probes', () => {
  afterEach(() => {
    vi.resetAllMocks()
  })

  it('sends X-Device-Id on enterStudentShift and resumeStudentShift for CT-7 preservation', async () => {
    vi.mocked(apiClient.post).mockResolvedValue({
      data: {
        joinedAt: '2026-12-30T08:00:00Z',
        examEndsAt: '2026-12-30T08:20:00Z',
        remainingSeconds: 1200,
        timedOut: false,
        status: 'IN_PROGRESS',
        assignedQuestions: [],
      },
    } as never)

    await inClassShiftService.enterStudentShift('shift-ct7', '123456')
    await inClassShiftService.resumeStudentShift('shift-ct7')

    expect(apiClient.post).toHaveBeenNthCalledWith(
      1,
      '/student/in-class-shifts/shift-ct7/enter',
      { otpCode: '123456' },
      expect.objectContaining({
        headers: expect.objectContaining({
          'X-Device-Id': expect.stringMatching(/\S+/),
        }),
      }),
    )
    expect(apiClient.post).toHaveBeenNthCalledWith(
      2,
      '/student/in-class-shifts/shift-ct7/resume',
      undefined,
      expect.objectContaining({
        headers: expect.objectContaining({
          'X-Device-Id': expect.stringMatching(/\S+/),
        }),
      }),
    )
  })

  it('excludes pending/ungraded multi-item submissions from finalized total score until all items are graded', async () => {
    vi.mocked(apiClient.get).mockImplementation(async (url: string) => {
      if (url.endsWith('/submissions')) {
        return {
          data: [
            {
              id: 'sub-i1',
              shiftId: 'shift-partial',
              studentId: 'stu-p-1',
              studentCode: 'SE180555',
              studentName: 'Nguyễn Chờ Chấm',
              questionId: 'q-listen-1',
              questionItemId: 'item-1',
              questionItemOrderIndex: 1,
              questionItemPromptText: 'Item 1',
              inputModality: 'VOICE',
              transcript: 'Answer 1',
              aiScore: 8.5,
              finalScore: 8.5,
              status: 'AI_GRADED',
              isFollowUp: false,
              followUpIndex: 0,
            },
          ],
        } as never
      }

      return {
        data: {
          id: 'shift-partial',
          status: 'CLOSED',
          isLocked: false,
          participants: [
            {
              studentId: 'stu-p-1',
              studentCode: 'SE180555',
              studentName: 'Nguyễn Chờ Chấm',
              status: 'IN_PROGRESS',
              joinedAt: '2026-12-30T08:05:00Z',
              assignedQuestions: [
                {
                  questionId: 'q-listen-1',
                  title: 'Listening Track',
                  content: 'Listen carefully.',
                  archetypeCode: 'STIMULUS_MULTI_ORAL',
                  items: [
                    { id: 'item-1', orderIndex: 1, promptText: 'Item 1', internalWeight: 1.0 },
                    { id: 'item-2', orderIndex: 2, promptText: 'Item 2', internalWeight: 2.0 },
                  ],
                },
              ],
            },
          ],
        },
      } as never
    })

    const rows = await inClassShiftService.listSubmissions('shift-partial')
    expect(rows).toHaveLength(1)
    expect(rows[0].status).toBe('IN_PROGRESS')
    expect(rows[0].aiScore).toBeNull()
    expect(rows[0].finalScore).toBeNull()
    expect(rows[0].answers.map((a) => a.status)).toEqual(['GRADED', 'PENDING'])
  })

  it('does NOT expand ORAL_CLOZE_READ_ALOUD 5 items into phantom PENDING rows so grading and finalization complete cleanly', async () => {
    vi.mocked(apiClient.get).mockImplementation(async (url: string) => {
      if (url.endsWith('/submissions')) {
        return {
          data: [
            {
              id: 'sub-cloze-1',
              shiftId: 'shift-cloze',
              studentId: 'stu-cloze-1',
              studentCode: 'SE180999',
              studentName: 'Trần Điền Khuyết',
              questionId: 'q-cloze-1',
              questionItemId: null,
              inputModality: 'VOICE',
              questionTypeCode: 'CLOZE_READ',
              questionTypeName: 'Part 1 Cloze',
              archetypeCode: 'ORAL_CLOZE_READ_ALOUD',
              transcript: 'word1, word2, word3, word4, word5',
              aiScore: 8.0,
              finalScore: 8.0,
              status: 'AI_GRADED',
              isFollowUp: false,
              followUpIndex: 0,
            },
          ],
        } as never
      }

      return {
        data: {
          id: 'shift-cloze',
          status: 'CLOSED',
          isLocked: false,
          participants: [
            {
              studentId: 'stu-cloze-1',
              studentCode: 'SE180999',
              studentName: 'Trần Điền Khuyết',
              status: 'GRADED',
              totalAiScore: 8.0,
              totalFinalScore: 8.0,
              joinedAt: '2026-12-30T08:05:00Z',
              assignedQuestions: [
                {
                  questionId: 'q-cloze-1',
                  title: 'Part 1 Cloze Passage',
                  content: 'Fill in 5 blanks.',
                  questionTypeCode: 'CLOZE_READ',
                  questionTypeName: 'Part 1 Cloze',
                  archetypeCode: 'ORAL_CLOZE_READ_ALOUD',
                  items: [
                    { id: 'blank-1', orderIndex: 1, promptText: 'Blank 1', internalWeight: 1.0 },
                    { id: 'blank-2', orderIndex: 2, promptText: 'Blank 2', internalWeight: 1.0 },
                    { id: 'blank-3', orderIndex: 3, promptText: 'Blank 3', internalWeight: 1.0 },
                    { id: 'blank-4', orderIndex: 4, promptText: 'Blank 4', internalWeight: 1.0 },
                    { id: 'blank-5', orderIndex: 5, promptText: 'Blank 5', internalWeight: 1.0 },
                  ],
                },
              ],
            },
          ],
        },
      } as never
    })

    const rows = await inClassShiftService.listSubmissions('shift-cloze')
    expect(rows).toHaveLength(1)
    expect(rows[0].status).toBe('GRADED')
    expect(rows[0].aiScore).toBe(8.0)
    expect(rows[0].finalScore).toBe(8.0)
    expect(rows[0].answers).toHaveLength(1)
    expect(rows[0].answers[0].status).toBe('GRADED')
  })

  it('preserves questionItemWeight on listStudentResults for weighted STIMULUS_MULTI_ORAL display', async () => {
    vi.mocked(apiClient.get).mockResolvedValue({
      data: [
        {
          id: 'sub-r-1',
          questionId: 'q-read-1',
          questionItemId: 'item-1',
          questionItemOrderIndex: 1,
          questionItemPromptText: 'Q1?',
          questionItemWeight: 1.0,
          archetypeCode: 'STIMULUS_MULTI_ORAL',
          questionTitle: 'Reading',
          questionContent: 'Passage',
          transcript: 'Ans 1',
          aiScore: 10,
          finalScore: 10,
          status: 'AI_GRADED',
          isFollowUp: false,
        },
        {
          id: 'sub-r-2',
          questionId: 'q-read-1',
          questionItemId: 'item-2',
          questionItemOrderIndex: 2,
          questionItemPromptText: 'Q2?',
          questionItemWeight: 3.0,
          archetypeCode: 'STIMULUS_MULTI_ORAL',
          questionTitle: 'Reading',
          questionContent: 'Passage',
          transcript: 'Ans 2',
          aiScore: 2,
          finalScore: 2,
          status: 'AI_GRADED',
          isFollowUp: false,
        },
      ],
    } as never)

    const results = await inClassShiftService.listStudentResults('shift-read')
    expect(results).toHaveLength(2)
    expect(results[0].questionItemWeight).toBe(1.0)
    expect(results[1].questionItemWeight).toBe(3.0)
  })
})
