import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { RouterProvider, createMemoryRouter } from 'react-router-dom'
import { InClassExamSessionPage } from '../InClassExamSessionPage'
import { inClassShiftService } from '@/services/inClassShift.service'
import {
  clearInClassExamDrafts,
  clearInClassExamSession,
  saveInClassExamDrafts,
  saveInClassExamSession,
} from '@/utils/inClassExamSessionStorage'
import type { InClassShift, StudentExamQuestion } from '@/types/inClassShift.types'

const mockRecorderState = vi.hoisted(() => ({
  startRecording: vi.fn<() => Promise<void>>(),
  stopRecording: vi.fn<() => Promise<Blob>>(),
  cancelRecording: vi.fn(),
  clearError: vi.fn(),
}))

vi.mock('@/services/inClassShift.service', () => ({
  inClassShiftService: {
    getStudentShift: vi.fn(),
    resumeStudentShift: vi.fn(),
    listStudentResults: vi.fn(),
    submitStudentAnswer: vi.fn(),
    requestNextFollowUp: vi.fn(),
    finishStudentExam: vi.fn(),
    reportSecurityEvent: vi.fn(),
  },
}))

vi.mock('@/hooks/useAudioRecorder', async () => {
  const React = await import('react')
  return {
    useAudioRecorder: () => {
      const [isRecording, setIsRecording] = React.useState(false)
      return {
        isRecording,
        error: null,
        micIssue: null,
        connectionState: 'ready',
        activeDeviceLabel: 'Mic',
        inputLevel: 0,
        inputSpectrum: [],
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
        cancelRecording: () => {
          mockRecorderState.cancelRecording()
          setIsRecording(false)
        },
        clearError: mockRecorderState.clearError,
        reconnectMicrophone: vi.fn(),
      }
    },
  }
})

vi.mock('@/services/signalr.service', () => ({
  createInClassShiftHubConnection: () => ({
    on: vi.fn(),
    off: vi.fn(),
    onreconnected: vi.fn(),
    start: vi.fn().mockResolvedValue(undefined),
    stop: vi.fn().mockResolvedValue(undefined),
    invoke: vi.fn().mockResolvedValue(undefined),
  }),
}))

vi.mock('@/services/speech.service', () => ({
  getSpeechRecognitionLangForCourse: () => 'en-US',
  getTtsVoiceForCourse: () => 'en-US-JennyNeural',
  isSpeechPlaybackCancellation: () => false,
  playNaturalSpeech: vi.fn().mockResolvedValue(undefined),
  stopSpeechPlayback: vi.fn(),
  transcribeSpeech: vi.fn(),
}))

const SHIFT_ID = 'shift-ent-ct5-challenger'

function buildEnglishShift(overrides: Partial<InClassShift> = {}): InClassShift {
  return {
    id: SHIFT_ID,
    classId: 'cls-ent',
    className: 'ENT104 - SE1801',
    courseCode: 'ENT104',
    englishStt: true,
    title: 'English Gate 2 Challenger Shift',
    description: '',
    status: 'ACTIVE',
    isLocked: false,
    startTime: '2026-12-30T08:00:00Z',
    endTime: '2026-12-30T09:00:00Z',
    durationMinutes: 60,
    examDurationMinutes: 25,
    questionCount: 2,
    hasFollowUp: false,
    maxFollowUpQuestions: 0,
    isAutoPublishGrades: false,
    questionPoolMode: 'QUESTION_TYPES',
    selectedDifficulties: ['easy', 'medium'],
    selectedCloIds: [],
    passwordRotationSeconds: 300,
    gracePeriodSeconds: 45,
    joinedCount: 1,
    submittedCount: 0,
    createdAt: '2026-12-30T07:50:00Z',
    ...overrides,
  }
}

function setupSession(
  questions: StudentExamQuestion[],
  shiftOverrides: Partial<InClassShift> = {},
  resumeOverrides: Partial<{ isOnHold: boolean; holdReason: string | null }> = {},
) {
  const shift = buildEnglishShift({ questionCount: questions.length, ...shiftOverrides })
  const nowMs = Date.now()
  const endsAtMs = nowMs + 20 * 60_000
  saveInClassExamSession({
    shift,
    questions,
    startedAt: nowMs,
    examEndsAt: endsAtMs,
    joinedAt: new Date(nowMs).toISOString(),
  })
  vi.mocked(inClassShiftService.getStudentShift).mockResolvedValue(shift)
  vi.mocked(inClassShiftService.resumeStudentShift).mockResolvedValue({
    questions,
    joinedAt: new Date(nowMs).toISOString(),
    examEndsAt: new Date(endsAtMs).toISOString(),
    remainingSeconds: shift.myRemainingSeconds ?? 1200,
    timedOut: false,
    status: 'IN_PROGRESS',
    ...resumeOverrides,
  })
  vi.mocked(inClassShiftService.listStudentResults).mockResolvedValue([])
  vi.mocked(inClassShiftService.submitStudentAnswer).mockResolvedValue({
    submissionId: 'sub-challenger',
    shiftId: SHIFT_ID,
    questionId: questions[0].questionId,
    status: 'SUBMITTED',
    isFollowUp: false,
    parentSubmissionId: null,
    followUpIndex: 0,
  })
  vi.mocked(inClassShiftService.finishStudentExam).mockResolvedValue(undefined)

  const router = createMemoryRouter(
    [
      { path: '/in-class-exam/session', element: <InClassExamSessionPage /> },
      { path: '/in-class-exam', element: <div>Danh sách ca</div> },
    ],
    { initialEntries: [`/in-class-exam/session?shiftId=${SHIFT_ID}`] },
  )
  return render(<RouterProvider router={router} />)
}

describe('InClassExamSessionPage CT-5 Gate 2 Challenger probes', () => {
  beforeEach(() => {
    sessionStorage.clear()
    localStorage.clear()
    mockRecorderState.startRecording.mockResolvedValue(undefined)
    mockRecorderState.stopRecording.mockResolvedValue(
      new Blob([new Uint8Array(2048)], { type: 'audio/webm' }),
    )
  })

  afterEach(() => {
    vi.useRealTimers()
    cleanup()
    clearInClassExamSession()
    clearInClassExamDrafts(SHIFT_ID)
    vi.restoreAllMocks()
  })

  it('rejects raw R2 object key or javascript: URI in audioPreviewUrl without rendering <audio>', async () => {
    const { container, unmount } = setupSession([
      {
        questionId: 'q-raw-key',
        title: 'Part 2.2 Raw Key Probe',
        content: 'Listen to the audio.',
        questionTypeCode: 'LISTENING_SPEAKING',
        archetypeCode: 'STIMULUS_MULTI_ORAL',
        audioPreviewUrl: 'exam-media/questions/c1/raw-key.mp3',
        items: [
          { id: 'item-1', orderIndex: 1, promptText: 'Question 1?', internalWeight: 1 },
        ],
      },
    ])

    expect(await screen.findByText('Question 1?')).toBeInTheDocument()
    expect(container.querySelector('audio')).toBeNull()
    unmount()

    cleanup()
    const xssView = setupSession([
      {
        questionId: 'q-xss-uri',
        title: 'Part 2.2 XSS URI Probe',
        content: 'Listen to the audio.',
        questionTypeCode: 'LISTENING_SPEAKING',
        archetypeCode: 'STIMULUS_MULTI_ORAL',
        audioPreviewUrl: 'javascript:alert(1)',
        items: [
          { id: 'item-1', orderIndex: 1, promptText: 'Question 2?', internalWeight: 1 },
        ],
      },
    ])

    expect(await screen.findByText('Question 2?')).toBeInTheDocument()
    expect(xssView.container.querySelector('audio')).toBeNull()
  })

  it('blocks Space shortcut on TEXT_WRITING both inside textarea and on document.body', async () => {
    setupSession([
      {
        questionId: 'q-writing-space',
        title: 'Part 3 Writing',
        content: 'Discuss AI in education.',
        questionTypeCode: 'ENGLISH_WRITING',
        archetypeCode: 'TEXT_WRITING',
        authoringConfigJson: '{"minWords":10,"maxWords":150}',
      },
    ])

    const essayBox = await screen.findByLabelText(/Bài viết trả lời \(Text\)/i)
    fireEvent.keyDown(document.body, { code: 'Space', key: ' ', bubbles: true })
    fireEvent.keyDown(essayBox, { code: 'Space', key: ' ', bubbles: true })
    expect(mockRecorderState.startRecording).not.toHaveBeenCalled()

    fireEvent.change(essayBox, {
      target: { value: '  Artificial   intelligence supports personalized feedback. ' },
    })
    expect(screen.getByTestId('writing-word-counter')).toHaveTextContent('5/10 từ')
  })

  it('auto-submits all unsubmitted multi-item VOICE answers and TEXT_WRITING essay at 00:00', async () => {
    saveInClassExamDrafts(SHIFT_ID, {
      drafts: {
        'q-listen:item:item-1': 'Draft answer for item 1.',
        'q-listen:item:item-2': 'Draft answer for item 2.',
        'q-writing': 'Essay answer saved before timeout.',
      },
      submittedKeys: {},
      questionIndex: 0,
    })

    setupSession(
      [
        {
          questionId: 'q-listen',
          title: 'Part 2.2 Multi-Item',
          content: 'Listen and answer.',
          questionTypeCode: 'LISTENING_SPEAKING',
          archetypeCode: 'STIMULUS_MULTI_ORAL',
          items: [
            { id: 'item-1', orderIndex: 1, promptText: 'Sub-item 1', internalWeight: 1 },
            { id: 'item-2', orderIndex: 2, promptText: 'Sub-item 2', internalWeight: 2 },
          ],
        },
        {
          questionId: 'q-writing',
          title: 'Part 3 Writing',
          content: 'Write an essay.',
          questionTypeCode: 'ENGLISH_WRITING',
          archetypeCode: 'TEXT_WRITING',
        },
      ],
      { myRemainingSeconds: 0 },
    )

    await waitFor(() => {
      expect(inClassShiftService.submitStudentAnswer).toHaveBeenCalledTimes(3)
    })

    expect(inClassShiftService.submitStudentAnswer).toHaveBeenCalledWith(
      SHIFT_ID,
      'q-listen',
      'Draft answer for item 1.',
      expect.objectContaining({ questionItemId: 'item-1', inputModality: 'VOICE' }),
    )
    expect(inClassShiftService.submitStudentAnswer).toHaveBeenCalledWith(
      SHIFT_ID,
      'q-listen',
      'Draft answer for item 2.',
      expect.objectContaining({ questionItemId: 'item-2', inputModality: 'VOICE' }),
    )
    expect(inClassShiftService.submitStudentAnswer).toHaveBeenCalledWith(
      SHIFT_ID,
      'q-writing',
      'Essay answer saved before timeout.',
      expect.objectContaining({ inputModality: 'TEXT' }),
    )
    expect(inClassShiftService.finishStudentExam).toHaveBeenCalledWith(SHIFT_ID)
    expect(await screen.findByText('Danh sách ca')).toBeInTheDocument()
  })

  it('preserves CT-7 lecturer hold lock on Part 3 TEXT_WRITING (disables textarea and Nộp bài)', async () => {
    setupSession(
      [
        {
          questionId: 'q-writing-hold',
          title: 'Part 3 Writing Hold',
          content: 'Write a short paragraph.',
          questionTypeCode: 'ENGLISH_WRITING',
          archetypeCode: 'TEXT_WRITING',
        },
      ],
      {},
      { isOnHold: true, holdReason: 'Kiểm tra thiết bị tại lớp' },
    )

    expect(await screen.findByText('Bài làm đang được Giảng viên tạm khóa')).toBeInTheDocument()
    expect(screen.getByText(/Kiểm tra thiết bị tại lớp/)).toBeInTheDocument()
    expect(screen.getByLabelText(/Bài viết trả lời \(Text\)/i)).toBeDisabled()
    expect(screen.getByRole('button', { name: /^Nộp bài$/i })).toBeDisabled()

    await act(async () => {
      fireEvent.keyDown(document.body, { code: 'Space', key: ' ', bubbles: true })
    })
    expect(mockRecorderState.startRecording).not.toHaveBeenCalled()
  })
})
