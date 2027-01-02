import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { RouterProvider, createMemoryRouter } from 'react-router-dom'
import { InClassExamSessionPage } from '../InClassExamSessionPage'
import { inClassShiftService } from '@/services/inClassShift.service'
import { playNaturalSpeech, transcribeSpeech } from '@/services/speech.service'
import {
  clearInClassExamDrafts,
  clearInClassExamSession,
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
    saveWritingDraft: vi.fn().mockResolvedValue(undefined),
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

const SHIFT_ID = 'shift-ent-ct5-1'

function buildEnglishShift(questionCount: number): InClassShift {
  return {
    id: SHIFT_ID,
    classId: 'cls-ent',
    className: 'ENT104 - SE1801',
    courseCode: 'ENT104',
    englishStt: true,
    title: 'English Progress Test',
    description: '',
    status: 'ACTIVE',
    isLocked: false,
    startTime: '2026-12-30T08:00:00Z',
    endTime: '2026-12-30T09:00:00Z',
    durationMinutes: 60,
    examDurationMinutes: 25,
    questionCount,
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
  }
}

function setupEnglishSession(questions: StudentExamQuestion[]) {
  const shift = buildEnglishShift(questions.length)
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
    remainingSeconds: 1200,
    timedOut: false,
    status: 'IN_PROGRESS',
  })
  vi.mocked(inClassShiftService.listStudentResults).mockResolvedValue([])
  vi.mocked(inClassShiftService.submitStudentAnswer).mockResolvedValue({
    submissionId: 'sub-1',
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

describe('InClassExamSessionPage CT-5 English Part 1-2-3 modalities & multi-item recording', () => {
  beforeEach(() => {
    sessionStorage.clear()
    localStorage.clear()
    mockRecorderState.startRecording.mockReset()
    mockRecorderState.startRecording.mockResolvedValue(undefined)
    mockRecorderState.stopRecording.mockResolvedValue(
      new Blob([new Uint8Array(2048)], { type: 'audio/webm' }),
    )
    vi.mocked(playNaturalSpeech).mockReset()
    vi.mocked(playNaturalSpeech).mockResolvedValue(undefined)
    vi.mocked(transcribeSpeech).mockReset()
  })

  afterEach(() => {
    cleanup()
    clearInClassExamSession()
    clearInClassExamDrafts(SHIFT_ID)
    vi.restoreAllMocks()
  })

  it('locks later parts and advances without finishing the whole shift', async () => {
    const essay = { title: 'Essay', content: 'Write a short essay.', archetypeCode: 'TEXT_WRITING' }
    setupEnglishSession([
      { ...essay, questionId: 'q-a', partTitle: 'Đọc', partOrder: 1, startSeconds: 0, endSeconds: 2 },
      { ...essay, questionId: 'q-b', partTitle: 'Viết', partOrder: 2, startSeconds: 2, endSeconds: 1200 },
    ])
    const first = await screen.findByRole('button', { name: 'Chuyển tới câu 1' })
    expect(screen.queryByRole('button', { name: 'Chuyển tới câu 2' })).toBeNull()
    expect(await screen.findByRole('timer', { name: 'Thời gian còn lại của phần' })).toBeInTheDocument()
    const second = await screen.findByRole('button', { name: 'Chuyển tới câu 2' }, { timeout: 5000 })
    await waitFor(() => expect(second).toHaveAttribute('aria-current', 'step'))
    expect(first).not.toBeInTheDocument()
    expect(inClassShiftService.finishStudentExam).not.toHaveBeenCalled()
  }, 10000)

  it('supports TEXT | VOICE toggle on Part 1 ORAL_CLOZE_READ_ALOUD and TEXT essay + word counter on Part 3 TEXT_WRITING', async () => {
    setupEnglishSession([
      {
        questionId: 'q-cloze-1',
        title: 'Part 1 Cloze',
        content: 'Please check the (1) cus _ _ _ _ order before shipping.',
        questionTypeCode: 'READ_ALOUD_CLOZE',
        questionTypeName: 'Part 1: Reading & Cloze',
        archetypeCode: 'ORAL_CLOZE_READ_ALOUD',
      },
      {
        questionId: 'q-writing-1',
        title: 'Part 3 Essay',
        content: 'Write a short essay on remote work.',
        questionTypeCode: 'ENGLISH_WRITING',
        questionTypeName: 'Part 3: Writing',
        archetypeCode: 'TEXT_WRITING',
        authoringConfigJson: '{"minWords":8,"maxWords":50}',
      },
    ])

    // Part 1 mặc định cho phép TEXT (không hiện nút ghi âm), gõ đáp án rồi chuyển sang Part 3
    const clozeInput = await screen.findByLabelText(/Điền từ khuyết/i)
    expect(screen.queryByRole('button', { name: 'Bắt đầu ghi âm' })).toBeNull()
    fireEvent.change(clozeInput, { target: { value: 'customer' } })

    // Kiểm tra nút chuyển qua Voice hoạt động
    fireEvent.click(screen.getByRole('button', { name: /Ghi âm đọc to \(Voice\)/i }))
    expect(screen.getByRole('button', { name: 'Bắt đầu ghi âm' })).toBeInTheDocument()
    // Quay lại Text để nộp dạng TEXT
    fireEvent.click(screen.getByRole('button', { name: /Nhập văn bản \(Text\)/i }))
    expect((screen.getByLabelText(/Điền từ khuyết/i) as HTMLTextAreaElement).value).toBe('customer')

    // Bấm Câu tiếp -> submit Part 1 với inputModality: 'TEXT' và chuyển sang Part 3 Writing
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /^Câu tiếp$/i }))
    })
    await waitFor(() => {
      expect(inClassShiftService.submitStudentAnswer).toHaveBeenCalledWith(
        SHIFT_ID,
        'q-cloze-1',
        'customer',
        expect.objectContaining({ inputModality: 'TEXT' }),
      )
    })

    // Part 3 Writing: hiện bộ đếm từ live & không có micro; Space không kích hoạt ghi âm
    const essayArea = await screen.findByLabelText(/Bài viết trả lời \(Text\)/i)
    expect(screen.getByTestId('writing-word-counter')).toHaveTextContent('0/8 từ')
    expect(screen.queryByRole('button', { name: 'Bắt đầu ghi âm' })).toBeNull()

    fireEvent.change(essayArea, { target: { value: 'word '.repeat(51) } })
    expect(screen.getByTestId('writing-word-counter')).toHaveTextContent('51/8 từ')
    expect(screen.queryByText(/Còn thiếu|Vượt quá/)).toBeNull()
    fireEvent.change(essayArea, { target: { value: 'word '.repeat(8) } })
    expect(screen.queryByText(/Còn thiếu|Vượt quá/)).toBeNull()
    fireEvent.change(essayArea, {
      target: { value: 'Remote work improves employee productivity and flexibility.' },
    })
    expect(screen.getByTestId('writing-word-counter')).toHaveTextContent('7/8 từ')

    fireEvent.click(screen.getByRole('button', { name: /^Nộp bài$/i }))
    expect(await screen.findByText(/Writing câu 2 có 7\/8 từ.*Còn thiếu 1 từ/)).toBeInTheDocument()
    const confirmBtns = await screen.findAllByRole('button', { name: /^Nộp bài$/i })
    fireEvent.click(confirmBtns[confirmBtns.length - 1])

    await waitFor(() => {
      expect(inClassShiftService.submitStudentAnswer).toHaveBeenCalledWith(
        SHIFT_ID,
        'q-writing-1',
        'Remote work improves employee productivity and flexibility.',
        expect.objectContaining({ inputModality: 'TEXT' }),
      )
    })
    expect(await screen.findByText('Danh sách ca')).toBeInTheDocument()
  })

  it('keeps an autosaved essay editable and submits the most recent text', async () => {
    setupEnglishSession([{ questionId: 'essay', title: 'Writing', content: 'Essay', archetypeCode: 'TEXT_WRITING' }])
    const field = await screen.findByLabelText(/Bài viết trả lời/)
    fireEvent.change(field, { target: { value: 'First draft' } })
    await waitFor(() => expect(inClassShiftService.saveWritingDraft).toHaveBeenCalledWith(SHIFT_ID, 'essay', 'First draft'), { timeout: 3000 })
    expect(field).toBeEnabled()
    fireEvent.click(screen.getByRole('button', { name: 'Rời phòng kiểm tra' }))
    expect(await screen.findByText('Nộp bài và thoát phòng?')).toBeVisible()
    expect(screen.getByRole('button', { name: 'Nộp và thoát' })).toBeEnabled()
    expect(screen.getByText(/Rời phòng sẽ nộp bài và kết thúc lượt kiểm tra/)).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: 'Làm tiếp' }))
    expect(field).toHaveValue('First draft')
    expect(inClassShiftService.submitStudentAnswer).not.toHaveBeenCalled()
    fireEvent.change(field, { target: { value: 'Final version' } })
    fireEvent.click(screen.getByRole('button', { name: 'Nộp bài' }))
    const actions = await screen.findAllByRole('button', { name: 'Nộp bài' })
    fireEvent.click(actions[actions.length - 1])
    await waitFor(() => expect(inClassShiftService.submitStudentAnswer).toHaveBeenCalledWith(
      SHIFT_ID, 'essay', 'Final version', expect.objectContaining({ inputModality: 'TEXT' }),
    ))
  })

  it('records a separate voice clip for each cloze blank and moves the highlight', async () => {
    setupEnglishSession([{
      questionId: 'q-words', title: 'Read aloud', content: 'A [1:b___] and [2:p___]',
      questionTypeCode: 'READ_ALOUD_CLOZE', questionTypeName: 'Cloze',
      archetypeCode: 'ORAL_CLOZE_READ_ALOUD',
      items: [1, 2].map(orderIndex => ({
        id: 'word-' + orderIndex, orderIndex, promptText: 'Ô ' + orderIndex, internalWeight: 1,
      })),
    }])
    expect(await screen.findByRole('group', { name: 'Trả lời' })).toContainElement(screen.getByLabelText('Trả lời từng từ'))
    expect(await screen.findByText('(1) b___')).toHaveAttribute('aria-current', 'step')
    expect(screen.queryByLabelText(/Điền từ khuyết/i)).toBeNull()
    for (const name of ['Bắt đầu ghi âm', 'Dừng ghi âm']) {
      await act(async () => { fireEvent.click(await screen.findByRole('button', { name })) })
    }
    expect(screen.queryByRole('button', { name: /Xác nhận và lưu|Ghi lại/ })).toBeNull()
    expect(screen.queryByLabelText('Nghe lại bản ghi')).toBeNull()
    await waitFor(() => expect(inClassShiftService.submitStudentAnswer).toHaveBeenCalledWith(
      SHIFT_ID, 'q-words', expect.any(String),
      expect.objectContaining({ questionItemId: 'word-1', inputModality: 'VOICE', clozeAudio: expect.any(Blob) }),
    ))
    expect(screen.getByText('(2) p___')).toHaveAttribute('aria-current', 'step')
  })

  it('renders private audioPreviewUrl <audio> and records/submits per-item VOICE answers on Part 2.2 STIMULUS_MULTI_ORAL', async () => {
    vi.mocked(transcribeSpeech)
      .mockResolvedValueOnce({
        transcript: 'The meeting is in room 302.',
        rawText: 'The meeting is in room 302.',
        provider: 'CloudflareWhisper',
        usedFallback: false,
        confidenceScore: 0.94,
      })
      .mockResolvedValueOnce({
        transcript: 'Because the train was delayed.',
        rawText: 'Because the train was delayed.',
        provider: 'CloudflareWhisper',
        usedFallback: false,
        confidenceScore: 0.92,
      })

    const { container } = setupEnglishSession([
      {
        questionId: 'q-listen-1',
        title: 'Part 2.2 Listening Track',
        content: 'Listen and answer the questions below.',
        questionTypeCode: 'LISTENING_SPEAKING',
        questionTypeName: 'Part 2.2: Listening',
        archetypeCode: 'STIMULUS_MULTI_ORAL',
        audioPreviewUrl: 'https://r2.private.example/signed-track.mp3?X-Amz-Signature=xyz',
        items: [
          {
            id: 'item-1',
            orderIndex: 1,
            promptText: 'Where does the meeting take place?',
            internalWeight: 1,
          },
          {
            id: 'item-2',
            orderIndex: 2,
            promptText: 'Why was the speaker late?',
            internalWeight: 1,
          },
        ],
      },
    ])

    expect(await screen.findByText('Where does the meeting take place?')).toBeInTheDocument()
    expect(screen.getByRole('group', { name: 'Trả lời' })).toContainElement(screen.getByText('Why was the speaker late?'))
    const audioEl = container.querySelector('audio')
    expect(audioEl).not.toBeNull()
    expect(audioEl?.getAttribute('src')).toBe(
      'https://r2.private.example/signed-track.mp3?X-Amz-Signature=xyz',
    )

    // Ghi âm Ý 1
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Bắt đầu ghi âm' }))
    })
    await act(async () => {
      fireEvent.click(await screen.findByRole('button', { name: 'Dừng ghi âm' }))
    })
    expect(
      (await screen.findByLabelText(/Nội dung trả lời để kiểm tra và chỉnh sửa/i) as HTMLTextAreaElement)
        .value,
    ).toBe('The meeting is in room 302.')

    // Bấm Ý tiếp theo -> nộp Ý 1 với questionItemId: 'item-1', inputModality: 'VOICE' và chuyển sang Ý 2
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Ý tiếp theo/i }))
    })
    await waitFor(() => {
      expect(inClassShiftService.submitStudentAnswer).toHaveBeenCalledWith(
        SHIFT_ID,
        'q-listen-1',
        'The meeting is in room 302.',
        expect.objectContaining({
          questionItemId: 'item-1',
          inputModality: 'VOICE',
        }),
      )
    })

    expect(await screen.findByText('Why was the speaker late?')).toBeInTheDocument()

    // Ghi âm Ý 2 & Nộp bài
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Bắt đầu ghi âm' }))
    })
    await act(async () => {
      fireEvent.click(await screen.findByRole('button', { name: 'Dừng ghi âm' }))
    })
    await screen.findByLabelText(/Nội dung trả lời để kiểm tra và chỉnh sửa/i)

    fireEvent.click(screen.getByRole('button', { name: /^Nộp bài$/i }))
    const confirmBtns = await screen.findAllByRole('button', { name: /^Nộp bài$/i })
    fireEvent.click(confirmBtns[confirmBtns.length - 1])

    await waitFor(() => {
      expect(inClassShiftService.submitStudentAnswer).toHaveBeenCalledWith(
        SHIFT_ID,
        'q-listen-1',
        'Because the train was delayed.',
        expect.objectContaining({
          questionItemId: 'item-2',
          inputModality: 'VOICE',
        }),
      )
    })
    expect(await screen.findByText('Danh sách ca')).toBeInTheDocument()
  })

  it('shows primary mic button after clearing TEXT draft and switching to VOICE on ORAL_CLOZE_READ_ALOUD', async () => {
    setupEnglishSession([
      {
        questionId: 'q-cloze-clear',
        title: 'Part 1 Cloze',
        content: 'Fill in (1) cus _ _ _ _.',
        questionTypeCode: 'READ_ALOUD_CLOZE',
        questionTypeName: 'Part 1: Reading & Cloze',
        archetypeCode: 'ORAL_CLOZE_READ_ALOUD',
      },
    ])

    const clozeInput = await screen.findByLabelText(/Điền từ khuyết/i)
    fireEvent.change(clozeInput, { target: { value: 'customer' } })
    fireEvent.change(clozeInput, { target: { value: '' } })

    fireEvent.click(screen.getByRole('button', { name: /Ghi âm đọc to \(Voice\)/i }))
    expect(screen.getByRole('button', { name: 'Bắt đầu ghi âm' })).toBeInTheDocument()
  })

  it('rejects unsigned *.r2.dev URLs (allowing autoRead) and ignores Space shortcut when <audio> is targeted', async () => {
    vi.mocked(playNaturalSpeech).mockClear()
    const unsignedView = setupEnglishSession([
      {
        questionId: 'q-listen-unsigned',
        title: 'Unsigned Track',
        content: 'Listen to the unsigned audio fallback prompt.',
        questionTypeCode: 'LISTENING_SPEAKING',
        questionTypeName: 'Part 2.2: Listening',
        archetypeCode: 'STIMULUS_MULTI_ORAL',
        audioPreviewUrl: 'https://pub-demo.r2.dev/audio/track.mp3',
        items: [
          {
            id: 'item-u1',
            orderIndex: 1,
            promptText: 'What is the main topic?',
            internalWeight: 1,
          },
        ],
      },
    ])

    expect(await screen.findByText('What is the main topic?')).toBeInTheDocument()
    expect(unsignedView.container.querySelector('audio')).toBeNull()

    // Bật Tự động đọc câu nếu mặc định tắt để kiểm chứng autoRead vẫn chạy khi URL unsigned bị chặn
    fireEvent.click(screen.getByRole('button', { name: 'Cài đặt phòng thi' }))
    const autoReadBtn = screen.getByRole('button', { name: /Tự động đọc câu/i })
    if (autoReadBtn.getAttribute('aria-pressed') === 'false') {
      fireEvent.click(autoReadBtn)
    }
    fireEvent.click(screen.getByRole('button', { name: 'Cài đặt phòng thi' }))
    await waitFor(() => {
      expect(playNaturalSpeech).toHaveBeenCalled()
    })

    unsignedView.unmount()
    clearInClassExamSession()
    clearInClassExamDrafts(SHIFT_ID)
    vi.mocked(playNaturalSpeech).mockClear()
    mockRecorderState.startRecording.mockClear()

    const signedView = setupEnglishSession([
      {
        questionId: 'q-listen-signed',
        title: 'Signed Track',
        content: 'Listen carefully.',
        questionTypeCode: 'LISTENING_SPEAKING',
        questionTypeName: 'Part 2.2: Listening',
        archetypeCode: 'STIMULUS_MULTI_ORAL',
        audioPreviewUrl: 'https://pub-demo.r2.dev/audio/track.mp3?X-Amz-Signature=sig123',
        items: [
          {
            id: 'item-s1',
            orderIndex: 1,
            promptText: 'Where is the office?',
            internalWeight: 1,
          },
        ],
      },
    ])

    expect(await screen.findByText('Where is the office?')).toBeInTheDocument()
    const audioEl = signedView.container.querySelector('audio')
    expect(audioEl).not.toBeNull()
    expect(audioEl?.getAttribute('src')).toBe(
      'https://pub-demo.r2.dev/audio/track.mp3?X-Amz-Signature=sig123',
    )

    fireEvent.keyDown(audioEl!, { key: ' ', code: 'Space' })
    expect(mockRecorderState.startRecording).not.toHaveBeenCalled()
  })
})
