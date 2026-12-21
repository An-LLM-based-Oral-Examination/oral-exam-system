import { AxiosError } from 'axios'
import { afterEach, describe, expect, it, vi } from 'vitest'
import apiClient from '../api.client'
import { examPreparationService } from '../examPreparation.service'
import { questionService } from '../question.service'
import { DEFAULT_TTS_VOICE, synthesizeSpeech } from '../speech.service'
import { TIMEOUT_ERROR_MESSAGE, isTimeoutError, userMessage } from '@/lib/userMessage'

afterEach(() => {
  vi.restoreAllMocks()
})

describe('R1 & R2 regression: Question bandDescriptors, Speech timeout & Vietnamese error localization', () => {
  it('questionService.getQuestionById preserves bandDescriptors, bandDescriptorsJson, and academicProgramCode', async () => {
    const sampleBands = [
      { band: '10', descriptor: 'Wide range of vocabulary and structures.' },
      { band: '8', descriptor: 'Good range with minor errors.' },
    ]
    const jsonBands = JSON.stringify(sampleBands)

    vi.spyOn(apiClient, 'get').mockResolvedValueOnce({
      data: {
        id: 'q-1',
        courseId: 'c-1',
        courseCode: 'PEN401',
        academicProgramCode: 'PEN',
        rubricId: 'r-1',
        title: 'Speaking Part 2',
        content: 'Describe an unforgettable journey.',
        difficulty: 'medium',
        bloomLevel: 'Understand',
        source: 'manual',
        approvalStatus: 'DRAFT',
        isActive: true,
        createdAt: '2026-12-20T00:00:00Z',
        rubric: {
          id: 'r-1',
          name: 'Speaking Rubric',
          totalMaxScore: 10,
          criteria: [
            {
              id: 'crit-1',
              criterionName: 'Range',
              maxScore: 5,
              weight: 0.5,
              orderIndex: 1,
              bandDescriptors: sampleBands,
            },
            {
              id: 'crit-2',
              criterionName: 'Accuracy',
              maxScore: 5,
              weight: 0.5,
              orderIndex: 2,
              bandDescriptorsJson: jsonBands,
            },
          ],
        },
      },
    })

    const detail = await questionService.getQuestionById('q-1')
    expect(detail.academicProgramCode).toBe('PEN')
    expect(detail.rubric.criteria[0].bandDescriptors).toEqual(sampleBands)
    expect(detail.rubric.criteria[0].bandDescriptorsJson).toBe(jsonBands)
    expect(detail.rubric.criteria[1].bandDescriptors).toEqual(sampleBands)
    expect(detail.rubric.criteria[1].bandDescriptorsJson).toBe(jsonBands)
  })

  it('examPreparationService.papers preserves PaperQuestion criteria bandDescriptors', async () => {
    const sampleBands = [{ band: '10', descriptor: 'Precise fluency and coherence.' }]
    vi.spyOn(apiClient, 'get').mockResolvedValueOnce({
      data: [
        {
          id: 'set-1',
          structureId: 'struct-1',
          courseId: 'c-1',
          courseCode: 'PEN401',
          setCode: 'SET-01',
          status: 'DRAFT',
          questions: [
            {
              questionId: 'q-1',
              orderIndex: 1,
              title: 'Task 1',
              content: 'Talk about work-life balance.',
              difficulty: 'medium',
              bloomLevel: 'Understand',
              keyPoints: [],
              sampleAnswer: 'Sample answer text exceeding minimum required length cleanly.',
              rubricName: 'Speaking Rubric',
              criteria: [
                {
                  name: 'Fluency',
                  maxScore: 10,
                  weight: 1,
                  orderIndex: 1,
                  bandDescriptors: sampleBands,
                },
              ],
            },
          ],
        },
      ],
    })

    const papers = await examPreparationService.papers('c-1')
    expect(papers[0].questions[0].criteria[0].bandDescriptors).toEqual(sampleBands)
    expect(papers[0].questions[0].criteria[0].bandDescriptorsJson).toBe(JSON.stringify(sampleBands))
  })

  it('synthesizeSpeech sends timeout >= 120000ms (120s) to align with backend fallback chain', async () => {
    const audioBlob = new Blob([new Uint8Array([1, 2, 3])], { type: 'audio/mpeg' })
    const postSpy = vi.spyOn(apiClient, 'post').mockResolvedValueOnce({ data: audioBlob })

    await synthesizeSpeech({
      text: 'Describe your favorite technical book.',
      voiceName: DEFAULT_TTS_VOICE,
      speakingRate: 1.0,
    })

    expect(postSpy).toHaveBeenCalledWith(
      '/speech/tts',
      expect.objectContaining({
        text: 'Describe your favorite technical book.',
      }),
      expect.objectContaining({
        responseType: 'blob',
        timeout: 120000,
      }),
    )
  })

  it('userMessage localizes Axios timeout errors ("timeout of 15000ms exceeded", ECONNABORTED, ETIMEDOUT) to Vietnamese', () => {
    const rawTimeoutError = new AxiosError('timeout of 15000ms exceeded', 'ECONNABORTED')
    expect(isTimeoutError(rawTimeoutError)).toBe(true)
    const msg1 = userMessage(rawTimeoutError, 'Fallback')
    expect(msg1).toBe(TIMEOUT_ERROR_MESSAGE)
    expect(msg1).not.toMatch(/timeout of \d+\s*ms exceeded/i)

    const plainMessageTimeout = { detail: 'timeout of 30000ms exceeded' }
    expect(isTimeoutError(plainMessageTimeout)).toBe(true)
    expect(userMessage(plainMessageTimeout, 'Fallback')).toBe(TIMEOUT_ERROR_MESSAGE)

    const etimedoutError = new AxiosError('connect ETIMEDOUT', 'ETIMEDOUT')
    expect(isTimeoutError(etimedoutError)).toBe(true)
    expect(userMessage(etimedoutError, 'Fallback')).toBe(TIMEOUT_ERROR_MESSAGE)
  })

  it.each(['***', '###', '😀🔥'])(
    'synthesizeSpeech rejects non-speakable text %s with 400 before calling /speech/tts',
    async (nonSpeakableText) => {
      const postSpy = vi.spyOn(apiClient, 'post')
      await expect(synthesizeSpeech({ text: nonSpeakableText })).rejects.toMatchObject({ status: 400 })
      expect(postSpy).not.toHaveBeenCalled()
    },
  )
})
