import { beforeEach, describe, expect, it, vi } from 'vitest'
import apiClient from './api.client'
import { practiceService } from './practice.service'

const courseId = '00000000-0000-4000-8000-000000000001'
const studentId = '00000000-0000-4000-8000-000000000002'
const sessionId = '00000000-0000-4000-8000-000000000003'
const questionId = '00000000-0000-4000-8000-000000000004'
const answerId = '00000000-0000-4000-8000-000000000005'

const question = {
  questionId,
  content: 'Explain dependency inversion with a concrete example.',
  imageUrl: null,
  imageAlt: null,
  rubricCriteria: ['Definition', 'Example'],
}

describe('practiceService MF-01 contract', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
  })

  it('starts a session with the selected practice mode and normalizes questions', async () => {
    const post = vi.spyOn(apiClient, 'post').mockResolvedValue({
      data: { sessionId, transcriptBufferSeconds: 60, questions: [question] },
    } as never)

    const result = await practiceService.startSession({
      courseId,
      isFullSession: false,
      difficulty: 'medium',
      questionCount: null,
      studentId,
    })

    expect(post).toHaveBeenCalledWith('/practice/sessions', {
      courseId,
      isFullSession: false,
      difficulty: 'medium',
      questionCount: null,
      studentId,
    })
    expect(result).toMatchObject({ sessionId, transcriptBufferSeconds: 60 })
    expect(result.questions[0]).toMatchObject({ questionId, content: question.content })
  })

  it('requests the next question on-demand and preserves the anti-cheat query contract', async () => {
    const post = vi.spyOn(apiClient, 'post').mockResolvedValue({
      data: {
        hasMoreQuestions: true,
        message: null,
        question: {
          id: questionId,
          content: question.content,
          difficulty: 'MEDIUM',
          questionOrder: 1,
          rubricCriteria: question.rubricCriteria,
        },
      },
    } as never)

    const result = await practiceService.getNextQuestion(sessionId, studentId)

    expect(post).toHaveBeenCalledWith(`/practice/sessions/${sessionId}/next-question`, undefined, {
      params: { studentId },
    })
    expect(result.question).toMatchObject({ id: questionId, difficulty: 'medium', questionOrder: 1 })
  })

  it('submits a transcript answer and rejects invalid identifiers before any request', async () => {
    const post = vi.spyOn(apiClient, 'post').mockResolvedValue({ data: { answerId } } as never)
    const payload = {
      questionId,
      studentId,
      answerText: 'Dependency inversion separates policy from implementation details.',
      isFollowUp: false,
      parentAnswerId: null,
    }

    await expect(practiceService.submitAnswer(sessionId, payload)).resolves.toEqual({ answerId })
    expect(post).toHaveBeenCalledWith(`/practice/sessions/${sessionId}/answers`, payload)

    await expect(
      practiceService.submitAnswer('not-a-guid', payload),
    ).rejects.toMatchObject({ status: 400 })
    expect(post).toHaveBeenCalledTimes(1)
  })

  it('requires HTTP 202 for full-session batch persistence and completes through the API', async () => {
    const post = vi
      .spyOn(apiClient, 'post')
      .mockResolvedValueOnce({ status: 202, data: null } as never)
      .mockResolvedValueOnce({ data: { message: 'Session completed.' } } as never)

    await practiceService.submitBatch(sessionId, {
      studentId,
      answers: [
        {
          questionId,
          answerText: 'A complete answer transcript with enough detail.',
          isFollowUp: false,
          parentAnswerId: null,
        },
      ],
    })
    await expect(practiceService.completeSession(sessionId, studentId)).resolves.toEqual({
      message: 'Session completed.',
    })

    expect(post).toHaveBeenNthCalledWith(1, `/practice/sessions/${sessionId}/batch-submit`, {
      studentId,
      answers: [
        {
          questionId,
          answerText: 'A complete answer transcript with enough detail.',
          isFollowUp: false,
          parentAnswerId: null,
        },
      ],
    })
    expect(post).toHaveBeenNthCalledWith(2, `/practice/sessions/${sessionId}/complete`, undefined, {
      params: { studentId },
    })
  })

  it('does not bypass the backend validation when the batch response is not accepted', async () => {
    vi.spyOn(apiClient, 'post').mockResolvedValue({ status: 200, data: null } as never)

    await expect(
      practiceService.submitBatch(sessionId, {
        studentId,
        answers: [
          {
            questionId,
            answerText: 'A complete answer transcript with enough detail.',
            isFollowUp: false,
          },
        ],
      }),
    ).rejects.toMatchObject({ status: 502 })
  })

  it('preserves the backend HTTP 410 timeout contract for an expired session', async () => {
    vi.spyOn(apiClient, 'post').mockRejectedValue({
      status: 410,
      title: 'Phiên luyện tập đã hết hạn',
      detail: 'Phiên không còn hoạt động do quá thời gian không tương tác.',
    })

    await expect(
      practiceService.submitAnswer(sessionId, {
        questionId,
        studentId,
        answerText: 'Dependency inversion separates policy from implementation details.',
        isFollowUp: false,
        parentAnswerId: null,
      }),
    ).rejects.toMatchObject({
      status: 410,
      detail: 'Phiên không còn hoạt động do quá thời gian không tương tác.',
    })
  })

  it('accepts timed_out session status in getSession and getStudentHistory without throwing 502', async () => {
    vi.spyOn(apiClient, 'get')
      .mockResolvedValueOnce({
        data: {
          sessionId,
          courseId,
          courseCode: 'PRN231',
          courseName: 'Web API',
          studentId,
          studentName: 'Sinh viên A',
          practiceMode: 'full_session',
          status: 'timed_out',
          transcriptBufferSeconds: 60,
          startedAt: '2026-11-20T08:00:00Z',
          endedAt: '2026-11-20T08:05:00Z',
          questions: [],
          answers: [],
        },
      } as never)
      .mockResolvedValueOnce({
        data: [
          {
            sessionId,
            courseId,
            courseCode: 'PRN231',
            courseName: 'Web API',
            practiceMode: 'full_session',
            status: 'timed_out',
            averageScore: null,
            startedAt: '2026-11-20T08:00:00Z',
            endedAt: '2026-11-20T08:05:00Z',
            totalQuestions: 5,
            answeredQuestions: 1,
          },
        ],
      } as never)

    const session = await practiceService.getSession(sessionId)
    const history = await practiceService.getStudentHistory(studentId)

    expect(session.status).toBe('timed_out')
    expect(history).toHaveLength(1)
    expect(history[0].status).toBe('timed_out')
  })

  it('M1-3: fetches and clamps practice runtime config via GET /practice/config', async () => {
    const getSpy = vi.spyOn(apiClient, 'get').mockResolvedValueOnce({
      data: {
        minMixedPracticeQuestions: 0,
        maxMixedPracticeQuestions: 99,
        maxPracticeQuestionsPerSession: 25,
        maxPracticeFollowUpQuestions: 3,
        sessionInactivityTimeoutMinutes: 5,
        transcriptBufferSeconds: 60,
        courseId,
      },
    } as never)

    const config = await practiceService.getRuntimeConfig(courseId)

    expect(getSpy).toHaveBeenCalledWith('/practice/config', { params: { courseId } })
    expect(config.minMixedPracticeQuestions).toBe(3)
    expect(config.maxMixedPracticeQuestions).toBe(50)
    expect(config.maxPracticeQuestionsPerSession).toBe(25)
    expect(config.courseId).toBe(courseId)
  })

  it('M1-3: clamps MinMixed/MaxMixed to [3, 50] and maxPracticeQuestionsPerSession to [1, 50]', async () => {
    vi.spyOn(apiClient, 'get').mockResolvedValueOnce({
      data: {
        minMixedPracticeQuestions: 2,
        maxMixedPracticeQuestions: 2,
        maxPracticeQuestionsPerSession: 99,
        maxPracticeFollowUpQuestions: 2,
        sessionInactivityTimeoutMinutes: 5,
        transcriptBufferSeconds: 60,
        courseId: null,
      },
    } as never)

    const config = await practiceService.getRuntimeConfig()

    expect(config.minMixedPracticeQuestions).toBe(3)
    expect(config.maxMixedPracticeQuestions).toBe(3)
    expect(config.maxPracticeQuestionsPerSession).toBe(50)
  })

  it('Phase 3: normalizes live_voice history, session detail, and additive Live runtime config fields', async () => {
    const transcriptJson = JSON.stringify([
      { role: 'examiner', text: 'Hãy trình bày về SOLID.', timestampMs: 500 },
      { role: 'student', text: 'SOLID gồm 5 nguyên lý thiết kế hướng đối tượng.', timestampMs: 4000 },
    ])

    vi.spyOn(apiClient, 'get')
      .mockResolvedValueOnce({
        data: {
          minMixedPracticeQuestions: 3,
          maxMixedPracticeQuestions: 10,
          maxPracticeQuestionsPerSession: 10,
          maxPracticeFollowUpQuestions: 2,
          sessionInactivityTimeoutMinutes: 5,
          transcriptBufferSeconds: 60,
          courseId,
          liveEnabled: true,
          liveMaxSessionsPerCoursePerDay: 3,
          liveRemainingSessionsTodayForCourse: 2,
          liveMaxDurationSeconds: 300,
          liveIdleTimeoutSeconds: 45,
          liveMaxOffTopicStrikes: 2,
        },
      } as never)
      .mockResolvedValueOnce({
        data: {
          sessionId,
          courseId,
          courseCode: 'PRN231',
          courseName: 'Web API',
          studentId,
          studentName: 'Sinh viên A',
          practiceMode: 'live_voice',
          status: 'completed',
          totalScore: 8.5,
          transcriptBufferSeconds: 60,
          startedAt: '2026-12-10T02:00:00Z',
          endedAt: '2026-12-10T02:03:00Z',
          questions: [question],
          answers: [],
          livePersona: 'se_tech_lead',
          liveDurationSeconds: 180,
          liveOffTopicStrikes: 1,
          liveTerminationReason: 'completed_by_student',
          liveTranscriptJson: transcriptJson,
        },
      } as never)
      .mockResolvedValueOnce({
        data: [
          {
            sessionId,
            courseId,
            courseCode: 'PRN231',
            courseName: 'Web API',
            practiceMode: 'live_voice',
            status: 'completed',
            startedAt: '2026-12-10T02:00:00Z',
            endedAt: '2026-12-10T02:03:00Z',
            totalQuestions: 1,
            answeredQuestions: 1,
            averageScore: 8.5,
            livePersona: 'se_tech_lead',
            liveDurationSeconds: 180,
            liveOffTopicStrikes: 1,
            liveTerminationReason: 'completed_by_student',
          },
        ],
      } as never)

    const config = await practiceService.getRuntimeConfig(courseId)
    expect(config).toMatchObject({
      liveEnabled: true,
      liveMaxSessionsPerCoursePerDay: 3,
      liveRemainingSessionsTodayForCourse: 2,
      liveMaxDurationSeconds: 300,
      liveIdleTimeoutSeconds: 45,
      liveMaxOffTopicStrikes: 2,
    })

    const detail = await practiceService.getSession(sessionId)
    expect(detail.practiceMode).toBe('live_voice')
    expect(detail.livePersona).toBe('se_tech_lead')
    expect(detail.liveDurationSeconds).toBe(180)
    expect(detail.liveTranscriptJson).toBe(transcriptJson)

    const history = await practiceService.getStudentHistory(studentId)
    expect(history[0].practiceMode).toBe('live_voice')
    expect(history[0].liveTerminationReason).toBe('completed_by_student')
  })

  it('Phase 3: uses explicit 50s/140s/15s timeouts and validates limits on Live token/complete/abort endpoints', async () => {
    const criterionId = '00000000-0000-4000-8000-000000000009'
    const post = vi
      .spyOn(apiClient, 'post')
      .mockResolvedValueOnce({
        data: {
          sessionId,
          questionId,
          questionTitle: 'SOLID Principles',
          questionContent: 'Giải thích Dependency Inversion.',
          cloCode: 'CLO1',
          courseCode: 'PRN231',
          persona: 'se_tech_lead',
          ephemeralToken: 'auth_tokens/abc',
          model: 'gemini-3.8-live',
          expiresAtUtc: '2026-12-10T03:00:00Z',
          maxDurationSeconds: 300,
          idleTimeoutSeconds: 45,
          maxOffTopicStrikes: 2,
          remainingSessionsTodayForCourse: 2,
        },
      } as never)
      .mockResolvedValueOnce({
        data: {
          sessionId,
          answerId,
          score: 9.0,
          confidenceScore: 0.95,
          feedback: 'Rất tốt',
          isSuspicious: false,
          suspiciousReason: null,
          terminationReason: 'completed_by_student',
          offTopicStrikes: 0,
          durationSeconds: 90,
          details: [
            {
              criterionId,
              criterionName: 'Hiểu đúng khái niệm',
              score: 9.0,
              maxScore: 10,
              comment: 'Ví dụ rõ ràng',
            },
          ],
        },
      } as never)
      .mockResolvedValueOnce({
        data: {
          sessionId,
          status: 'abandoned',
          quotaRefunded: true,
          remainingSessionsTodayForCourse: 3,
        },
      } as never)

    const tokenRes = await practiceService.createLiveSessionToken({
      courseId,
      difficulty: 'medium',
      persona: 'se_tech_lead',
    })
    expect(tokenRes.ephemeralToken).toBe('auth_tokens/abc')
    expect(post).toHaveBeenNthCalledWith(
      1,
      '/practice/live-sessions/token',
      { courseId, difficulty: 'medium', persona: 'se_tech_lead' },
      { timeout: 50_000 },
    )

    const completeRes = await practiceService.completeLiveSession(sessionId, {
      turns: [{ role: 'student', text: 'Dependency Inversion', timestampMs: 1000 }],
      durationSeconds: 90,
      offTopicStrikes: 0,
      terminationReason: 'completed_by_student',
    })
    expect(completeRes.score).toBe(9.0)
    expect(post).toHaveBeenNthCalledWith(
      2,
      `/practice/live-sessions/${sessionId}/complete`,
      expect.objectContaining({ terminationReason: 'completed_by_student' }),
      { timeout: 140_000 },
    )

    const abortRes = await practiceService.abortLiveSession(sessionId, {
      reason: 'student_cancelled_early',
      hadAnyUserTurn: false,
    })
    expect(abortRes.quotaRefunded).toBe(true)
    expect(post).toHaveBeenNthCalledWith(
      3,
      `/practice/live-sessions/${sessionId}/abort`,
      { reason: 'student_cancelled_early', hadAnyUserTurn: false },
      { timeout: 15_000 },
    )

    // Client-side guard blocks > 200 turns before hitting API
    const tooManyTurns = Array.from({ length: 201 }, (_, idx) => ({
      role: 'student' as const,
      text: `turn ${idx}`,
      timestampMs: idx * 100,
    }))
    await expect(
      practiceService.completeLiveSession(sessionId, {
        turns: tooManyTurns,
        durationSeconds: 90,
        offTopicStrikes: 0,
        terminationReason: 'completed_by_student',
      }),
    ).rejects.toMatchObject({ status: 422 })
  })

  it('Phase 3 v3.1 Tutor: normalizes ungraded Tutor token, study summary, history hasLiveSummary, and detail liveSummaryText', async () => {
    const summaryText =
      'Các nội dung đã trao đổi:\n- Đã phân tích Dependency Injection.\n\nĐiểm mạnh:\n- Giải thích rõ Scoped.\n\nĐiểm cần ôn thêm:\n- Ôn thêm Captive Dependency.\n\nGợi ý bước tiếp theo:\n- Thực hành với DbContext.'

    vi.spyOn(apiClient, 'post')
      .mockResolvedValueOnce({
        data: {
          sessionId,
          courseCode: 'PRN231',
          courseName: 'Building Cross-Platform Back-End Application With .NET',
          isEnglishCourse: false,
          activeClosCount: 4,
          questionId: null,
          questionTitle: null,
          questionContent: null,
          cloCode: null,
          persona: null,
          ephemeralToken: 'auth_tokens/tutor-v31',
          model: 'gemini-3.8-live',
          expiresAtUtc: '2026-12-11T03:00:00Z',
          maxDurationSeconds: 300,
          idleTimeoutSeconds: 45,
          maxOffTopicStrikes: 2,
          remainingSessionsTodayForCourse: 2,
        },
      } as never)
      .mockResolvedValueOnce({
        data: {
          sessionId,
          summaryText,
          terminationReason: 'completed_by_student',
          offTopicStrikes: 0,
          durationSeconds: 125,
          isSuspicious: false,
          suspiciousReason: null,
          answerId: null,
          score: null,
          confidenceScore: null,
          feedback: summaryText,
          details: [],
        },
      } as never)

    vi.spyOn(apiClient, 'get')
      .mockResolvedValueOnce({
        data: {
          sessionId,
          courseId,
          courseCode: 'PRN231',
          courseName: 'Building Cross-Platform Back-End Application With .NET',
          studentId,
          studentName: 'Nguyễn Sinh Viên',
          practiceMode: 'live_voice',
          status: 'completed',
          transcriptBufferSeconds: 60,
          startedAt: '2026-12-11T02:00:00Z',
          endedAt: '2026-12-11T02:02:05Z',
          totalScore: null,
          liveDurationSeconds: 125,
          liveOffTopicStrikes: 0,
          liveTerminationReason: 'completed_by_student',
          liveTranscriptJson: JSON.stringify([{ role: 'student', text: 'Xin hỏi về DI', timestampMs: 1000 }]),
          liveSummaryText: summaryText,
          questions: [],
          answers: [],
        },
      } as never)
      .mockResolvedValueOnce({
        data: [
          {
            sessionId,
            courseId,
            courseCode: 'PRN231',
            courseName: 'Building Cross-Platform Back-End Application With .NET',
            practiceMode: 'live_voice',
            status: 'completed',
            startedAt: '2026-12-11T02:00:00Z',
            endedAt: '2026-12-11T02:02:05Z',
            answeredQuestions: 0,
            totalQuestions: 0,
            averageScore: null,
            liveDurationSeconds: 125,
            liveTerminationReason: 'completed_by_student',
            hasLiveSummary: true,
          },
        ],
      } as never)

    const tokenRes = await practiceService.createLiveSessionToken({ courseId })
    expect(tokenRes.courseName).toBe('Building Cross-Platform Back-End Application With .NET')
    expect(tokenRes.isEnglishCourse).toBe(false)
    expect(tokenRes.activeClosCount).toBe(4)
    expect(tokenRes.questionId).toBeNull()
    expect(tokenRes.persona).toBeNull()

    const completeRes = await practiceService.completeLiveSession(sessionId, {
      turns: [{ role: 'student', text: 'Xin hỏi về DI', timestampMs: 1000 }],
      durationSeconds: 125,
      offTopicStrikes: 0,
      terminationReason: 'completed_by_student',
    })
    expect(completeRes.summaryText).toBe(summaryText)
    expect(completeRes.score).toBeNull()
    expect(completeRes.answerId).toBeNull()
    expect(completeRes.details).toEqual([])

    const detail = await practiceService.getSession(sessionId)
    expect(detail.liveSummaryText).toBe(summaryText)
    expect(detail.totalScore).toBeNull()

    const history = await practiceService.getStudentHistory(studentId)
    expect(history[0].hasLiveSummary).toBe(true)
    expect(history[0].averageScore).toBeNull()
  })
})
