import { getToasts } from '@/components/common/toastStore'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { RouterProvider, createMemoryRouter } from 'react-router-dom'
import apiClient from '@/services/api.client'
import { practiceService } from '@/services/practice.service'
import { mockExamService } from '@/services/mockExam.service'
import { storageService } from '@/services/storage.service'
import { transcribeSpeech } from '@/services/speech.service'
import {
  clearPracticeRuntimes,
  loadPracticeRuntime,
  savePracticeRuntime,
  type StoredPracticeRuntime,
} from '@/utils/practiceSessionStorage'
import {
  clearMockExamSession,
  readMockExamSessionById,
  saveMockExamSession,
} from '@/utils/mockExamSessionStorage'
import { BufferScreen } from '@/components/practice/BufferScreen'
import { PracticeSessionPage } from '@/pages/student/PracticeSessionPage'
import { MockExamSessionPage } from '@/pages/student/MockExamSessionPage'
import type { PracticeSessionDetail } from '@/types/practice.types'
import type { StoredMockExamSession } from '@/types/mockExam.types'
import type { PracticeGradingError, PracticeHubStatus } from '@/hooks/useSignalR'

const STUDENT_ID = '00000000-0000-4000-8000-000000000012'
const SESSION_ID = '11111111-1111-4111-8111-111111111121'
const MOCK_SESSION_ID = '11111111-1111-4111-8111-111111111122'
const COURSE_ID = '22222222-2222-4222-8222-222222222222'
const QUESTION_ID = '33333333-3333-4333-8333-333333333333'
const QUESTION_2_ID = '33333333-3333-4333-8333-333333333334'
const ANSWER_ID = '44444444-4444-4444-8444-444444444444'
const FOLLOW_UP_ANSWER_ID = '44444444-4444-4444-8444-444444444445'

const mockSignalRState = vi.hoisted(() => ({
  status: 'connected' as PracticeHubStatus,
  isConnected: true,
  gradingResults: [] as PracticeSessionDetail['answers'],
  gradingErrors: [] as PracticeGradingError[],
  reconnectVersion: 0,
}))

const mockRecorderState = vi.hoisted(() => ({
  error: null as string | null,
  startRecording: vi.fn<() => Promise<void>>(),
  stopRecording: vi.fn<() => Promise<Blob>>(),
  getLastTailBlob: vi.fn<() => Blob | null>(() => null),
  cancelRecording: vi.fn(),
  clearError: vi.fn(),
}))

vi.mock('@/hooks/useAuth', () => ({
  useAuth: () => ({
    user: {
      id: STUDENT_ID,
      fullName: 'Sinh viên VoiceOnly',
      email: 'sv.voiceonly@fpt.edu.vn',
      role: 'student',
    },
    isAuthenticated: true,
    isLoading: false,
    mustChangePassword: false,
    loginWithGoogle: vi.fn(),
    loginWithPassword: vi.fn(),
    logout: vi.fn(),
    refreshProfile: vi.fn(),
  }),
}))

vi.mock('@/hooks/useSignalR', () => ({
  useSignalR: () => ({
    status: mockSignalRState.status,
    isConnected: mockSignalRState.isConnected,
    gradingResults: mockSignalRState.gradingResults,
    gradingErrors: mockSignalRState.gradingErrors,
    reconnectVersion: mockSignalRState.reconnectVersion,
    clearGradingResult: vi.fn(),
  }),
}))

vi.mock('@/hooks/useAudioRecorder', async () => {
  const React = await import('react')
  return {
    useAudioRecorder: () => {
      const [isRecording, setIsRecording] = React.useState(false)
      return {
        isRecording,
        inputLevel: 0,
        inputSpectrum: [],
        error: mockRecorderState.error,
        micIssue: null,
        connectionState: 'ready',
        activeDeviceLabel: 'Micro Test',
        startRecording: async () => {
          await mockRecorderState.startRecording()
          setIsRecording(true)
        },
        stopRecording: async () => {
          try {
            return await mockRecorderState.stopRecording()
          } finally {
            setIsRecording(false)
          }
        },
        getLastTailBlob: mockRecorderState.getLastTailBlob,
        cancelRecording: () => {
          mockRecorderState.cancelRecording()
          setIsRecording(false)
        },
        reconnectMicrophone: vi.fn(),
        clearError: mockRecorderState.clearError,
      }
    },
  }
})

vi.mock('@/services/speech.service', async () => {
  const actual = await vi.importActual<typeof import('@/services/speech.service')>(
    '@/services/speech.service',
  )
  return {
    getTtsVoiceForCourse: () => 'vi-VN-HoaiMyNeural',
    playNaturalSpeech: vi.fn().mockResolvedValue(undefined),
    stopSpeechPlayback: vi.fn(),
    isSpeechPlaybackCancellation: () => false,
    sanitizeTextForTts: actual.sanitizeTextForTts,
    transcribeSpeech: vi.fn(),
  }
})

function buildPracticeRuntime(
  overrides: Partial<StoredPracticeRuntime> = {},
): StoredPracticeRuntime {
  return {
    version: 1,
    sessionId: SESSION_ID,
    studentId: STUDENT_ID,
    transcriptBufferSeconds: 60,
    examInputMode: 'VoiceOnly',
    config: {
      courseId: COURSE_ID,
      courseCode: 'ENT401',
      courseName: 'English Speaking Practice',
      mode: 'PER_QUESTION',
      selectedDifficulties: ['medium'],
      questionCount: null,
      microphoneName: 'Micro Test',
      examInputMode: 'VoiceOnly',
    },
    questions: [
      {
        questionId: QUESTION_ID,
        content: 'Describe your favorite technical project in detail.',
        rubricCriteria: ['Fluency', 'Vocabulary'],
      },
    ],
    drafts: [],
    currentQuestionIndex: 0,
    mainQuestionsCompleted: 0,
    questionDifficulties: { [QUESTION_ID]: 'medium' },
    activeFollowUp: null,
    pendingSubmission: null,
    pendingAnswerId: null,
    resolvedAnswer: null,
    submittedAnswerIdsByQuestion: {},
    fullSessionSubmitted: false,
    draftAnswerText: '',
    voiceBaselineTranscript: '',
    draftAnswerMode: 'voice',
    showBuffer: false,
    bufferDeadlineTimestamp: null,
    ...overrides,
  }
}

function buildMockExamSession(
  overrides: Partial<StoredMockExamSession> = {},
): StoredMockExamSession {
  const now = Date.now()
  return {
    sessionId: MOCK_SESSION_ID,
    courseId: COURSE_ID,
    courseCode: 'ENT401',
    courseName: 'English Speaking Mock',
    hasFollowUp: true,
    durationMinutes: 30,
    transcriptBufferSeconds: 60,
    examInputMode: 'VoiceOnly',
    maxFollowUps: 2,
    startedAt: new Date(now - 60_000).toISOString(),
    expiresAt: new Date(now + 29 * 60_000).toISOString(),
    usedQuota: 1,
    remainingQuota: 2,
    maxDailyQuota: 3,
    questions: [
      {
        id: QUESTION_ID,
        orderIndex: 1,
        title: 'Project Discussion',
        content: 'Explain the architecture of a project you built recently.',
        bloomLevel: 'Understand',
        difficulty: 'medium',
        rubricCriteria: [
          { name: 'Clarity', maxScore: 5 },
          { name: 'Detail', maxScore: 5 },
        ],
      },
      {
        id: QUESTION_2_ID,
        orderIndex: 2,
        title: 'Trade-offs',
        content: 'What trade-offs did you consider when choosing your database?',
        bloomLevel: 'Evaluate',
        difficulty: 'hard',
        rubricCriteria: [{ name: 'Reasoning', maxScore: 10 }],
      },
    ],
    answers: [],
    ...overrides,
  }
}

function renderPracticeSession() {
  const router = createMemoryRouter(
    [
      { path: '/practice/session', element: <PracticeSessionPage /> },
      { path: '/practice', element: <div>Danh sách luyện tập</div> },
    ],
    { initialEntries: [`/practice/session?session=${SESSION_ID}`] },
  )
  return render(<RouterProvider router={router} />)
}

function renderMockExamSession() {
  const router = createMemoryRouter(
    [
      { path: '/mock-exam/session', element: <MockExamSessionPage /> },
      { path: '/mock-exam', element: <div>Phòng chờ thi thử</div> },
    ],
    { initialEntries: [`/mock-exam/session?session=${MOCK_SESSION_ID}`] },
  )
  return render(<RouterProvider router={router} />)
}

describe('Wave 3 B3 — VoiceOnly UI Enforcement & Contract Normalization', () => {
  beforeEach(() => {
    sessionStorage.clear()
    localStorage.clear()
    mockSignalRState.status = 'connected'
    mockSignalRState.isConnected = true
    mockSignalRState.gradingResults = []
    mockSignalRState.gradingErrors = []
    mockSignalRState.reconnectVersion = 0
    mockRecorderState.error = null
    const defaultBlob = new Blob([new Uint8Array(3000)], { type: 'audio/webm' })
    mockRecorderState.startRecording.mockReset().mockResolvedValue(undefined)
    mockRecorderState.stopRecording.mockReset().mockResolvedValue(defaultBlob)
    mockRecorderState.getLastTailBlob.mockReset().mockReturnValue(defaultBlob)
    mockRecorderState.cancelRecording.mockReset()
    mockRecorderState.clearError.mockReset()
    vi.mocked(transcribeSpeech).mockReset()
  })

  afterEach(() => {
    cleanup()
    clearPracticeRuntimes()
    clearMockExamSession()
    vi.restoreAllMocks()
  })

  describe('1. Service & Session Storage Normalization', () => {
    it('normalizes examInputMode across MF-01 practice start/config/detail and preserves VOICE_ONLY_MODE error code', async () => {
      vi.spyOn(apiClient, 'post')
        .mockResolvedValueOnce({
          data: {
            sessionId: SESSION_ID,
            transcriptBufferSeconds: 45,
            examInputMode: 'VoiceOnly',
            questions: [
              {
                questionId: QUESTION_ID,
                content: 'Explain REST statelessness.',
                rubricCriteria: ['Definition'],
              },
            ],
          },
        } as never)
        .mockRejectedValueOnce({
          status: 422,
          code: 'VOICE_ONLY_MODE',
          errorCode: 'VOICE_ONLY_MODE',
          title: 'Unprocessable Entity',
          detail: 'Môn học chỉ cho phép trả lời bằng giọng nói.',
        })

      vi.spyOn(apiClient, 'get')
        .mockResolvedValueOnce({
          data: {
            minMixedPracticeQuestions: 3,
            maxMixedPracticeQuestions: 10,
            maxPracticeQuestionsPerSession: 10,
            maxPracticeFollowUpQuestions: 2,
            sessionInactivityTimeoutMinutes: 5,
            transcriptBufferSeconds: 60,
            examInputMode: 'voiceonly',
            courseId: COURSE_ID,
          },
        } as never)
        .mockResolvedValueOnce({
          data: {
            sessionId: SESSION_ID,
            courseId: COURSE_ID,
            courseCode: 'ENT401',
            courseName: 'English Speaking',
            studentId: STUDENT_ID,
            studentName: 'Sinh viên VoiceOnly',
            practiceMode: 'per_question',
            status: 'in_progress',
            transcriptBufferSeconds: 60,
            // omitted examInputMode -> defaults cleanly to VoiceWithTranscriptEdit
            startedAt: '2026-12-22T10:00:00Z',
            endedAt: null,
            questions: [],
            answers: [],
          },
        } as never)

      const started = await practiceService.startSession({
        courseId: COURSE_ID,
        isFullSession: false,
        studentId: STUDENT_ID,
      })
      expect(started.examInputMode).toBe('VoiceOnly')

      const config = await practiceService.getRuntimeConfig(COURSE_ID)
      expect(config.examInputMode).toBe('VoiceOnly')

      const detail = await practiceService.getSession(SESSION_ID)
      expect(detail.examInputMode).toBe('VoiceWithTranscriptEdit')

      await expect(
        practiceService.submitAnswer(SESSION_ID, {
          questionId: QUESTION_ID,
          studentId: STUDENT_ID,
          answerText: 'Manually edited transcript text submitted to VoiceOnly course.',
          isFollowUp: false,
          parentAnswerId: null,
        }),
      ).rejects.toMatchObject({
        status: 422,
        code: 'VOICE_ONLY_MODE',
        errorCode: 'VOICE_ONLY_MODE',
      })
    })

    it('normalizes examInputMode across MF-02 mockExam start/resume/submit/detail responses', async () => {
      const baseStartPayload = {
        sessionId: MOCK_SESSION_ID,
        courseId: COURSE_ID,
        courseCode: 'ENT401',
        courseName: 'English Speaking',
        hasFollowUp: false,
        durationMinutes: 20,
        transcriptBufferSeconds: 60,
        startedAt: '2026-12-22T10:00:00Z',
        expiresAt: '2026-12-22T10:20:00Z',
        usedQuota: 1,
        remainingQuota: 2,
        maxDailyQuota: 3,
        questions: [
          {
            id: QUESTION_ID,
            orderIndex: 1,
            title: 'Intro',
            content: 'Introduce yourself.',
            bloomLevel: 'Understand',
            difficulty: 'easy',
            rubricCriteria: [{ name: 'Fluency', maxScore: 10 }],
          },
        ],
      }
      const baseScorecardPayload = {
        sessionId: MOCK_SESSION_ID,
        courseId: COURSE_ID,
        courseCode: 'ENT401',
        courseName: 'English Speaking',
        totalScore: 8.5,
        classification: 'Giỏi',
        totalQuestions: 1,
        answeredQuestions: 1,
        durationMinutes: 20,
        isOverdue: false,
        startedAt: '2026-12-22T10:00:00Z',
        submittedAt: '2026-12-22T10:12:00Z',
        questions: [],
      }

      vi.spyOn(apiClient, 'post')
        .mockResolvedValueOnce({
          data: { ...baseStartPayload, examInputMode: 'VoiceOnly' },
        } as never)
        .mockResolvedValueOnce({
          data: { ...baseStartPayload, examInputMode: 'VoiceOnly', answers: [] },
        } as never)
        .mockResolvedValueOnce({
          data: { ...baseScorecardPayload, examInputMode: 'VoiceOnly' },
        } as never)
      vi.spyOn(apiClient, 'get').mockResolvedValueOnce({
        data: { ...baseScorecardPayload, examInputMode: 'UnknownMode' },
      } as never)

      const started = await mockExamService.startSession(COURSE_ID, false)
      expect(started.examInputMode).toBe('VoiceOnly')

      const resumed = await mockExamService.resumeSession(MOCK_SESSION_ID)
      expect(resumed.examInputMode).toBe('VoiceOnly')

      const submitted = await mockExamService.submitSession(MOCK_SESSION_ID)
      expect(submitted.examInputMode).toBe('VoiceOnly')

      const detail = await mockExamService.getHistoryDetail(MOCK_SESSION_ID)
      expect(detail.examInputMode).toBe('VoiceWithTranscriptEdit')
    })

    it('preserves VoiceOnly in session storage and defaults legacy records to VoiceWithTranscriptEdit', () => {
      // Practice storage: VoiceOnly also forces draftAnswerMode back to 'voice'
      savePracticeRuntime(
        buildPracticeRuntime({
          examInputMode: 'VoiceOnly',
          draftAnswerMode: 'text',
        }),
      )
      const restoredPractice = loadPracticeRuntime(SESSION_ID)
      expect(restoredPractice?.examInputMode).toBe('VoiceOnly')
      expect(restoredPractice?.config.examInputMode).toBe('VoiceOnly')
      expect(restoredPractice?.draftAnswerMode).toBe('voice')

      // Legacy Practice record without examInputMode defaults to VoiceWithTranscriptEdit
      const legacyPractice = buildPracticeRuntime()
      delete legacyPractice.examInputMode
      delete legacyPractice.config.examInputMode
      sessionStorage.setItem(
        `mf01_practice_session:${SESSION_ID}`,
        JSON.stringify(legacyPractice),
      )
      expect(loadPracticeRuntime(SESSION_ID)?.examInputMode).toBe('VoiceWithTranscriptEdit')

      // Mock exam storage round-trip
      saveMockExamSession(buildMockExamSession({ examInputMode: 'VoiceOnly' }))
      expect(readMockExamSessionById(MOCK_SESSION_ID)?.examInputMode).toBe('VoiceOnly')

      // Legacy Mock exam record without examInputMode defaults to VoiceWithTranscriptEdit
      const legacyMock = buildMockExamSession()
      delete legacyMock.examInputMode
      saveMockExamSession(legacyMock)
      expect(readMockExamSessionById(MOCK_SESSION_ID)?.examInputMode).toBe(
        'VoiceWithTranscriptEdit',
      )
    })
  })

  describe('2. MF-01 BufferScreen & PracticeSessionPage VoiceOnly Enforcement', () => {
    it('BufferScreen locks textarea readOnly when isVoiceOnly=true, blocks manual edits/empty submit, and keeps re-record & submit working', () => {
      const onConfirmSubmit = vi.fn()
      const onTranscriptChange = vi.fn()
      const onReRecord = vi.fn()

      render(
        <BufferScreen
          initialTranscript="Clean architecture separates business rules from delivery frameworks."
          isVoiceOnly={true}
          onConfirmSubmit={onConfirmSubmit}
          onTranscriptChange={onTranscriptChange}
          onReRecord={onReRecord}
        />,
      )

      expect(
        screen.getByText(/Chế độ chỉ thu giọng nói \(VoiceOnly\)/i),
      ).toBeInTheDocument()

      const textarea = screen.getByLabelText(/Bản trả lời của bạn/i) as HTMLTextAreaElement
      expect(textarea).toHaveAttribute('readonly')
      expect(textarea).toHaveAttribute('aria-readonly', 'true')

      // Attempt to edit -> ignored completely
      fireEvent.change(textarea, {
        target: { value: 'Tampered manual text that should be rejected' },
      })
      expect(textarea.value).toBe(
        'Clean architecture separates business rules from delivery frameworks.',
      )
      expect(onTranscriptChange).not.toHaveBeenCalled()

      // Re-record works
      fireEvent.click(screen.getByRole('button', { name: /Thu âm lại/i }))
      expect(onReRecord).toHaveBeenCalledTimes(1)

      // Confirm submit sends the exact untouched STT transcript
      const submitBtn = screen.getByRole('button', { name: /Xác nhận nộp ngay/i })
      expect(submitBtn).toBeEnabled()
      fireEvent.click(submitBtn)
      expect(onConfirmSubmit).toHaveBeenCalledWith(
        'Clean architecture separates business rules from delivery frameworks.',
      )

      // Inaudible/empty voice recording blocks manual entry & submission in VoiceOnly mode
      cleanup()
      const onConfirmEmpty = vi.fn()
      render(
        <BufferScreen
          initialTranscript=""
          isVoiceOnly={true}
          onConfirmSubmit={onConfirmEmpty}
          onReRecord={onReRecord}
        />,
      )
      const emptyTextarea = screen.getByLabelText(/Bản trả lời của bạn/i) as HTMLTextAreaElement
      expect(emptyTextarea).toHaveAttribute('readonly')
      fireEvent.change(emptyTextarea, {
        target: { value: 'Manually typed fallback answer with more than ten chars' },
      })
      expect(emptyTextarea.value).toBe('')
      expect(screen.getByRole('button', { name: /Xác nhận nộp ngay/i })).toBeDisabled()
      expect(onConfirmEmpty).not.toHaveBeenCalled()
    })

    it('BufferScreen keeps transcript editable when isVoiceOnly is false/default', () => {
      const onConfirmSubmit = vi.fn()
      render(
        <BufferScreen
          initialTranscript="Dependency inversion separates high-level policy from low-level detail."
          onConfirmSubmit={onConfirmSubmit}
        />,
      )

      const textarea = screen.getByLabelText(/Bản trả lời của bạn/i) as HTMLTextAreaElement
      expect(textarea).not.toHaveAttribute('readonly')
      expect(textarea).not.toHaveAttribute('aria-readonly', 'true')

      fireEvent.change(textarea, {
        target: {
          value: 'Dependency Inversion separates high-level policy from low-level details.',
        },
      })
      expect(textarea.value).toBe(
        'Dependency Inversion separates high-level policy from low-level details.',
      )
      fireEvent.click(screen.getByRole('button', { name: /Xác nhận nộp ngay/i }))
      expect(onConfirmSubmit).toHaveBeenCalledWith(
        'Dependency Inversion separates high-level policy from low-level details.',
      )
    })

    it('PracticeSessionPage enforces VoiceOnly: hides text-mode toggle, locks BufferScreen readOnly, submits STT transcript, and handles 422 VOICE_ONLY_MODE cleanly', async () => {
      savePracticeRuntime(buildPracticeRuntime({ examInputMode: 'VoiceOnly' }))
      vi.spyOn(storageService, 'uploadPracticeAudio').mockResolvedValue({
        transcript: 'I built an oral examination platform using .NET 8 and React.',
      })
      const submitSpy = vi
        .spyOn(practiceService, 'submitAnswer')
        .mockRejectedValueOnce({
          status: 422,
          code: 'VOICE_ONLY_MODE',
          errorCode: 'VOICE_ONLY_MODE',
          title: 'Unprocessable Entity',
          detail: 'Môn học chỉ cho phép trả lời bằng giọng nói, không chấp nhận văn bản sửa tay.',
        })
        .mockResolvedValueOnce({ answerId: ANSWER_ID })
      const getSessionSpy = vi.spyOn(practiceService, 'getSession')

      renderPracticeSession()

      // Text-mode switch button is NOT rendered in VoiceOnly mode
      expect(
        await screen.findByText(/Chế độ chỉ thu giọng nói \(VoiceOnly\)/i),
      ).toBeInTheDocument()
      expect(
        screen.queryByRole('button', { name: /Chuyển sang trả lời bằng văn bản/i }),
      ).not.toBeInTheDocument()

      // Record voice -> BufferScreen opens with read-only textarea
      fireEvent.click(screen.getByRole('button', { name: /Bắt đầu ghi âm/i }))
      await waitFor(() => expect(mockRecorderState.startRecording).toHaveBeenCalledTimes(1))
      fireEvent.click(screen.getByRole('button', { name: /Dừng ghi âm/i }))

      const bufferTextarea = (await screen.findByLabelText(
        /Bản trả lời của bạn/i,
      )) as HTMLTextAreaElement
      expect(bufferTextarea).toHaveAttribute('readonly')
      expect(bufferTextarea).toHaveAttribute('aria-readonly', 'true')
      expect(bufferTextarea.value).toBe(
        'I built an oral examination platform using .NET 8 and React.',
      )

      // First submit hits 422 VOICE_ONLY_MODE -> handled immediately without polling getSession
      fireEvent.click(screen.getByRole('button', { name: /Xác nhận nộp ngay/i }))
      await waitFor(() => {
        expect(submitSpy).toHaveBeenCalledTimes(1)
      })
      expect(
        await screen.findByText(
          /Môn học chỉ cho phép trả lời bằng giọng nói, không chấp nhận văn bản sửa tay\./i,
        ),
      ).toBeInTheDocument()
      expect(getSessionSpy).not.toHaveBeenCalled()
      expect(loadPracticeRuntime(SESSION_ID)?.pendingSubmission).toBeNull()

      // Re-record & submit succeeds cleanly
      fireEvent.click(screen.getByRole('button', { name: /Thu âm lại/i }))
      expect(screen.queryByLabelText(/Bản trả lời của bạn/i)).not.toBeInTheDocument()

      fireEvent.click(screen.getByRole('button', { name: /Bắt đầu ghi âm/i }))
      await waitFor(() => expect(mockRecorderState.startRecording).toHaveBeenCalledTimes(2))
      fireEvent.click(screen.getByRole('button', { name: /Dừng ghi âm/i }))

      const confirmBtn = await screen.findByRole('button', { name: /Xác nhận nộp ngay/i })
      fireEvent.click(confirmBtn)
      await waitFor(() => {
        expect(submitSpy).toHaveBeenCalledTimes(2)
      })
      expect(submitSpy).toHaveBeenLastCalledWith(SESSION_ID, {
        questionId: QUESTION_ID,
        studentId: STUDENT_ID,
        answerText: 'I built an oral examination platform using .NET 8 and React.',
        isFollowUp: false,
        parentAnswerId: null,
      })
    })

    it('PracticeSessionPage preserves text mode toggle and editable BufferScreen when examInputMode is VoiceWithTranscriptEdit', async () => {
      savePracticeRuntime(
        buildPracticeRuntime({
          examInputMode: 'VoiceWithTranscriptEdit',
          config: {
            courseId: COURSE_ID,
            courseCode: 'PRN231',
            courseName: 'Back-End with .NET',
            mode: 'PER_QUESTION',
            selectedDifficulties: ['medium'],
            questionCount: null,
            microphoneName: 'Micro Test',
            examInputMode: 'VoiceWithTranscriptEdit',
          },
        }),
      )

      renderPracticeSession()

      const switchBtn = await screen.findByRole('button', {
        name: /Chuyển sang trả lời bằng văn bản/i,
      })
      expect(switchBtn).toBeEnabled()
      expect(
        screen.queryByText(/Chế độ chỉ thu giọng nói \(VoiceOnly\)/i),
      ).not.toBeInTheDocument()
    })
  })

  describe('3. MF-02 MockExamSessionPage VoiceOnly Enforcement', () => {
    it('locks main and follow-up textareas as readOnly, blocks text-revision requests, and keeps recording, re-recording, follow-up & submit functional when VoiceOnly', async () => {
      const voiceOnlySession = buildMockExamSession({ examInputMode: 'VoiceOnly' })
      saveMockExamSession(voiceOnlySession)

      vi.spyOn(mockExamService, 'resumeSession').mockResolvedValue({
        ...voiceOnlySession,
        answers: [],
        activeFollowUp: null,
      })
      const submitAnswerSpy = vi
        .spyOn(mockExamService, 'submitAnswer')
        .mockImplementationOnce(async (_sid, req) => ({
          answerId: ANSWER_ID,
          questionId: req.questionId,
          transcript: req.transcript ?? '',
          status: 'answered',
          answeredAt: new Date().toISOString(),
          isFollowUp: false,
          parentAnswerId: null,
          needsFollowUp: true,
          followUpPrompt: 'How did you secure authentication in that project?',
          followUpAnswerId: FOLLOW_UP_ANSWER_ID,
          followUpIndex: 1,
          maxFollowUps: 2,
        }))
        .mockImplementationOnce(async (_sid, req) => ({
          answerId: ANSWER_ID,
          questionId: req.questionId,
          transcript: req.transcript ?? '',
          status: 'answered',
          answeredAt: new Date().toISOString(),
          isFollowUp: false,
          parentAnswerId: null,
          needsFollowUp: true,
          followUpPrompt: 'How did you secure authentication in that project?',
          followUpAnswerId: FOLLOW_UP_ANSWER_ID,
          followUpIndex: 1,
          maxFollowUps: 2,
        }))
        .mockImplementationOnce(async (_sid, req) => ({
          answerId: FOLLOW_UP_ANSWER_ID,
          questionId: req.questionId,
          transcript: req.transcript ?? '',
          status: 'answered',
          answeredAt: new Date().toISOString(),
          isFollowUp: true,
          parentAnswerId: ANSWER_ID,
          needsFollowUp: false,
          followUpPrompt: null,
          followUpAnswerId: null,
          followUpIndex: 1,
          maxFollowUps: 2,
        }))
      const submitSessionSpy = vi.spyOn(mockExamService, 'submitSession').mockResolvedValue({
        sessionId: MOCK_SESSION_ID,
        courseId: COURSE_ID,
        courseCode: 'ENT401',
        courseName: 'English Speaking Mock',
        examInputMode: 'VoiceOnly',
        totalScore: 8.8,
        classification: 'Giỏi',
        totalQuestions: 2,
        answeredQuestions: 1,
        durationMinutes: 30,
        isOverdue: false,
        startedAt: voiceOnlySession.startedAt,
        submittedAt: new Date().toISOString(),
        questions: [],
      })

      vi.mocked(transcribeSpeech)
        .mockResolvedValueOnce({
          transcript: 'We used Clean Architecture with four separated layers.',
        })
        .mockResolvedValueOnce({
          transcript: 'We updated our answer via re-recording with full audio evidence.',
        })
        .mockResolvedValueOnce({
          transcript: 'We enforced JWT with refresh token rotation and auth version checks.',
        })

      renderMockExamSession()

      expect(
        await screen.findByText(
          /Chỉ trả lời bằng giọng nói\. Bạn có thể ghi âm lại nếu cần/i,
        ),
      ).toBeInTheDocument()

      // 1. Record main answer
      fireEvent.click(screen.getByRole('button', { name: /Bắt đầu ghi âm/i }))
      await waitFor(() => expect(mockRecorderState.startRecording).toHaveBeenCalledTimes(1))
      fireEvent.click(screen.getByRole('button', { name: /Dừng ghi âm/i }))

      const mainTextarea = (await screen.findByLabelText(
        /Câu trả lời chính/i,
      )) as HTMLTextAreaElement
      expect(mainTextarea.value).toBe('We used Clean Architecture with four separated layers.')
      expect(mainTextarea).toHaveAttribute('readonly')
      expect(mainTextarea).toHaveAttribute('aria-readonly', 'true')
      expect(submitAnswerSpy).toHaveBeenCalledTimes(1)
      expect(submitAnswerSpy.mock.calls[0]?.[1]?.file).toBeInstanceOf(Blob)

      // Attempt manual edit + blur -> completely blocked, zero text-revision API call
      fireEvent.change(mainTextarea, {
        target: { value: 'Edited text that must never be sent' },
      })
      fireEvent.blur(mainTextarea)
      expect(mainTextarea.value).toBe('We used Clean Architecture with four separated layers.')
      expect(submitAnswerSpy).toHaveBeenCalledTimes(1)

      // 2. Re-recording main answer stays functional
      fireEvent.click(screen.getByRole('button', { name: /^Ghi âm lại$/i }))
      fireEvent.click(await screen.findByRole('button', { name: /Bắt đầu ghi âm/i }))
      await waitFor(() => expect(mockRecorderState.startRecording).toHaveBeenCalledTimes(2))
      fireEvent.click(screen.getByRole('button', { name: /Dừng ghi âm/i }))

      await waitFor(() => {
        expect(mainTextarea.value).toBe(
          'We updated our answer via re-recording with full audio evidence.',
        )
      })
      expect(submitAnswerSpy).toHaveBeenCalledTimes(2)
      expect(submitAnswerSpy.mock.calls[1]?.[1]?.file).toBeInstanceOf(Blob)

      // 3. Follow-up voice recording works and locks active follow-up textarea readOnly
      fireEvent.click(screen.getByRole('button', { name: /^Câu hỏi phụ$/i }))
      expect(
        await screen.findByText(/How did you secure authentication in that project\?/i),
      ).toBeInTheDocument()

      fireEvent.click(screen.getByRole('button', { name: /Bắt đầu ghi âm/i }))
      await waitFor(() => expect(mockRecorderState.startRecording).toHaveBeenCalledTimes(3))
      fireEvent.click(screen.getByRole('button', { name: /Dừng ghi âm/i }))

      const followUpTextarea = (await screen.findByLabelText(
        /Câu trả lời phụ/i,
      )) as HTMLTextAreaElement
      expect(followUpTextarea.value).toBe(
        'We enforced JWT with refresh token rotation and auth version checks.',
      )
      expect(followUpTextarea).toHaveAttribute('readonly')
      expect(followUpTextarea).toHaveAttribute('aria-readonly', 'true')
      fireEvent.change(followUpTextarea, { target: { value: 'Manual follow-up edit attempt' } })
      fireEvent.blur(followUpTextarea)
      expect(followUpTextarea.value).toBe(
        'We enforced JWT with refresh token rotation and auth version checks.',
      )
      expect(submitAnswerSpy).toHaveBeenCalledTimes(3)
      expect(submitAnswerSpy.mock.calls[2]?.[1]?.file).toBeInstanceOf(Blob)

      // 4. Final submission works seamlessly without sending any text-only revision
      fireEvent.click(screen.getByRole('button', { name: /^Nộp bài$/i }))
      const dialog = await screen.findByRole('dialog')
      const confirmSubmitBtn = within(dialog).getByRole('button', { name: /^(Vẫn nộp bài|Nộp bài)$/i })
      await waitFor(() => expect(confirmSubmitBtn).toBeEnabled())
      fireEvent.click(confirmSubmitBtn)

      await waitFor(() => {
        expect(submitSessionSpy).toHaveBeenCalledWith(MOCK_SESSION_ID)
      })
      expect(submitAnswerSpy).toHaveBeenCalledTimes(3)
      expect(await screen.findByText(/Phòng chờ thi thử/i)).toBeInTheDocument()
      expect(readMockExamSessionById(MOCK_SESSION_ID)).toBeNull()
      expect(getToasts()).toContainEqual(
        expect.objectContaining({
          tone: 'success',
          message: 'Đã nộp bài thi thử. Bạn có thể xem kết quả trong lịch sử.',
        }),
      )
    })

    it('preserves editable transcript and minor term revision when examInputMode is VoiceWithTranscriptEdit, and locks UI cleanly if server responds 422 VOICE_ONLY_MODE', async () => {
      const editableSession = buildMockExamSession({
        examInputMode: 'VoiceWithTranscriptEdit',
        hasFollowUp: false,
      })
      saveMockExamSession(editableSession)

      vi.spyOn(mockExamService, 'resumeSession').mockResolvedValue({
        ...editableSession,
        answers: [],
        activeFollowUp: null,
      })
      const submitAnswerSpy = vi
        .spyOn(mockExamService, 'submitAnswer')
        .mockResolvedValueOnce({
          answerId: ANSWER_ID,
          questionId: QUESTION_ID,
          transcript: 'We used clean architecture with four separated layers.',
          status: 'answered',
          answeredAt: new Date().toISOString(),
          isFollowUp: false,
          parentAnswerId: null,
          needsFollowUp: false,
          followUpPrompt: null,
          followUpAnswerId: null,
          followUpIndex: 0,
          maxFollowUps: 0,
        })
        .mockResolvedValueOnce({
          answerId: ANSWER_ID,
          questionId: QUESTION_ID,
          transcript: 'We used Clean Architecture with four separated layers.',
          status: 'answered',
          answeredAt: new Date().toISOString(),
          isFollowUp: false,
          parentAnswerId: null,
          needsFollowUp: false,
          followUpPrompt: null,
          followUpAnswerId: null,
          followUpIndex: 0,
          maxFollowUps: 0,
        })
        .mockRejectedValueOnce({
          status: 422,
          code: 'VOICE_ONLY_MODE',
          errorCode: 'VOICE_ONLY_MODE',
          title: 'Unprocessable Entity',
          detail: 'Môn học đã chuyển sang chế độ chỉ thu giọng nói.',
        })

      vi.mocked(transcribeSpeech).mockResolvedValueOnce({
        transcript: 'We used clean architecture with four separated layers.',
      })

      renderMockExamSession()
      await screen.findByText(/Explain the architecture of a project you built recently\./i)
      expect(
        screen.queryByText(/không cho phép chỉnh sửa văn bản bóc băng/i),
      ).not.toBeInTheDocument()

      fireEvent.click(screen.getByRole('button', { name: /Bắt đầu ghi âm/i }))
      await waitFor(() => expect(mockRecorderState.startRecording).toHaveBeenCalledTimes(1))
      fireEvent.click(screen.getByRole('button', { name: /Dừng ghi âm/i }))

      const mainTextarea = (await screen.findByLabelText(
        /Câu trả lời chính/i,
      )) as HTMLTextAreaElement
      expect(mainTextarea).not.toHaveAttribute('readonly')
      expect(mainTextarea).not.toHaveAttribute('aria-readonly', 'true')

      // Minor edit persists via blur when VoiceWithTranscriptEdit
      fireEvent.change(mainTextarea, {
        target: { value: 'We used Clean Architecture with four separated layers.' },
      })
      fireEvent.blur(mainTextarea)
      await waitFor(() => {
        expect(submitAnswerSpy).toHaveBeenCalledTimes(2)
      })
      expect(submitAnswerSpy.mock.calls[1]?.[1]).toMatchObject({
        questionId: QUESTION_ID,
        file: null,
        transcript: 'We used Clean Architecture with four separated layers.',
      })

      // If server returns 422 VOICE_ONLY_MODE on a later edit, UI switches to readOnly & reverts draft
      fireEvent.change(mainTextarea, {
        target: { value: 'We used Clean Architecture with 4 separated layers.' },
      })
      fireEvent.blur(mainTextarea)
      expect(
        await screen.findByText(/Môn học đã chuyển sang chế độ chỉ thu giọng nói\./i),
      ).toBeInTheDocument()
      expect(mainTextarea).toHaveAttribute('readonly')
      expect(mainTextarea).toHaveAttribute('aria-readonly', 'true')
      expect(mainTextarea.value).toBe('We used Clean Architecture with four separated layers.')
    })
  })
})
