import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { RouterProvider, createMemoryRouter } from 'react-router-dom'
import { MockExamSessionPage } from '../MockExamSessionPage'
import { mockExamService } from '@/services/mockExam.service'
import {
  isSpeechPlaybackCancellation,
  playNaturalSpeech,
  transcribeSpeech,
} from '@/services/speech.service'
import { toast } from '@/components/common/toastStore'
import { clearMockExamSession, saveMockExamSession } from '@/utils/mockExamSessionStorage'
import type { StoredMockExamSession } from '@/types/mockExam.types'

const mockRecorderState = vi.hoisted(() => ({
  error: null as string | null,
  startRecording: vi.fn<() => Promise<void>>(),
  stopRecording: vi.fn<() => Promise<Blob>>(),
  getLastTailBlob: vi.fn<() => Blob | null>(() => null),
  cancelRecording: vi.fn(),
  clearError: vi.fn(),
  onSegment: undefined as ((blob: Blob, index: number) => void) | undefined,
  preserveFullTurnAudio: undefined as boolean | undefined,
}))

vi.mock('@/services/mockExam.service', () => ({
  mockExamService: {
    resumeSession: vi.fn(),
    submitAnswer: vi.fn(),
    submitSession: vi.fn(),
    pauseSession: vi.fn(),
    getHistoryDetail: vi.fn(),
  },
  getMockExamErrorDetail: (error: unknown, fallback: string) =>
    typeof error === 'object' &&
    error !== null &&
    'detail' in error &&
    typeof (error as { detail?: unknown }).detail === 'string' &&
    (error as { detail: string }).detail.trim()
      ? (error as { detail: string }).detail
      : fallback,
  getMockExamErrorStatus: (error: unknown) =>
    typeof error === 'object' &&
    error !== null &&
    'status' in error &&
    typeof (error as { status?: unknown }).status === 'number'
      ? (error as { status: number }).status
      : null,
}))

vi.mock('@/hooks/useAudioRecorder', async () => {
  const React = await import('react')
  return {
    useAudioRecorder: (options?: {
      onSegment?: (blob: Blob, index: number) => void
      preserveFullTurnAudio?: boolean
    }) => {
      const [isRecording, setIsRecording] = React.useState(false)
      React.useLayoutEffect(() => {
        mockRecorderState.onSegment = options?.onSegment
        mockRecorderState.preserveFullTurnAudio = options?.preserveFullTurnAudio
      }, [options?.onSegment, options?.preserveFullTurnAudio])
      return {
        isRecording,
        error: mockRecorderState.error,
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
        clearError: mockRecorderState.clearError,
      }
    },
  }
})

vi.mock('@/services/speech.service', () => ({
  getTtsVoiceForCourse: () => 'vi-VN-HoaiMyNeural',
  playNaturalSpeech: vi.fn().mockResolvedValue(undefined),
  stopSpeechPlayback: vi.fn(),
  isSpeechPlaybackCancellation: vi.fn(() => false),
  transcribeSpeech: vi.fn(),
}))

function buildSession(): StoredMockExamSession {
  const now = Date.now()
  return {
    sessionId: 'mock-sess-1',
    courseId: 'course-1',
    courseCode: 'SWT301',
    courseName: 'Software Testing',
    hasFollowUp: false,
    durationMinutes: 30,
    startedAt: new Date(now - 60_000).toISOString(),
    expiresAt: new Date(now + 29 * 60_000).toISOString(),
    usedQuota: 1,
    remainingQuota: 2,
    maxDailyQuota: 3,
    questions: [
      {
        id: 'mq-1',
        orderIndex: 1,
        title: 'Boundary Value Analysis',
        content: 'Giải thích kỹ thuật Boundary Value Analysis và ví dụ áp dụng.',
        bloomLevel: 'Understand',
        difficulty: 'medium',
        rubricCriteria: [{ name: 'Định nghĩa', maxScore: 5 }, { name: 'Ví dụ', maxScore: 5 }],
      },
      {
        id: 'mq-2',
        orderIndex: 2,
        title: 'Equivalence Partitioning',
        content: 'Phân vùng tương đương giúp giảm số lượng test case như thế nào?',
        bloomLevel: 'Apply',
        difficulty: 'medium',
        rubricCriteria: [{ name: 'Khái niệm', maxScore: 10 }],
      },
    ],
    answers: [],
  }
}

function renderMockExam() {
  const session = buildSession()
  saveMockExamSession(session)
  vi.mocked(mockExamService.resumeSession).mockResolvedValue({
    ...session,
    answers: [],
    activeFollowUp: null,
  })
  vi.mocked(mockExamService.pauseSession).mockResolvedValue(1700)
  vi.mocked(mockExamService.submitAnswer).mockImplementation(async (_sessionId, req) => ({
    answerId: 'ans-mock-1',
    questionId: req.questionId,
    transcript: req.transcript ?? '',
    status: 'SUBMITTED',
    answeredAt: new Date().toISOString(),
    isFollowUp: false,
    parentAnswerId: null,
    needsFollowUp: false,
    followUpPrompt: null,
    followUpAnswerId: null,
    followUpIndex: 0,
    maxFollowUps: 0,
  }))

  const router = createMemoryRouter(
    [
      { path: '/mock-exam/session', element: <MockExamSessionPage /> },
      { path: '/mock-exam', element: <div>Phòng chờ thi thử</div> },
    ],
    { initialEntries: ['/mock-exam/session?session=mock-sess-1'] },
  )
  return render(<RouterProvider router={router} />)
}

describe('MockExamSessionPage UX hardening (M3)', () => {
  beforeEach(() => {
    sessionStorage.clear()
    localStorage.clear()
    vi.mocked(transcribeSpeech).mockReset()
    vi.mocked(playNaturalSpeech).mockReset()
    vi.mocked(playNaturalSpeech).mockResolvedValue(undefined)
    vi.mocked(isSpeechPlaybackCancellation).mockReset()
    vi.mocked(isSpeechPlaybackCancellation).mockReturnValue(false)
    mockRecorderState.error = null
    mockRecorderState.preserveFullTurnAudio = undefined
    const defaultAudioBlob = new Blob([new Uint8Array(3000)], { type: 'audio/webm' })
    mockRecorderState.getLastTailBlob.mockReset()
    mockRecorderState.getLastTailBlob.mockReturnValue(defaultAudioBlob)
    mockRecorderState.startRecording.mockResolvedValue(undefined)
    mockRecorderState.stopRecording.mockResolvedValue(defaultAudioBlob)
  })

  afterEach(() => {
    cleanup()
    clearMockExamSession()
    vi.clearAllMocks()
  })

  it('ignores Space shortcut on interactive elements, nested children, modifiers, and open ConfirmDialog while body triggers recording', async () => {
    renderMockExam()
    await screen.findByText(/Giải thích kỹ thuật Boundary Value Analysis/i)

    const readBtn = screen.getByRole('button', { name: /Đọc câu hỏi/i })
    fireEvent.keyDown(readBtn, { code: 'Space', key: ' ', bubbles: true })
    expect(mockRecorderState.startRecording).not.toHaveBeenCalled()

    const selectEl = document.createElement('select')
    const anchorEl = document.createElement('a')
    anchorEl.href = '#top'
    const roleBtn = document.createElement('div')
    roleBtn.setAttribute('role', 'button')
    const nestedSpan = document.createElement('span')
    roleBtn.appendChild(nestedSpan)
    const roleSwitch = document.createElement('div')
    roleSwitch.setAttribute('role', 'switch')
    const editable = document.createElement('div')
    editable.setAttribute('contenteditable', 'true')
    document.body.append(selectEl, anchorEl, roleBtn, roleSwitch, editable)

    for (const target of [selectEl, anchorEl, roleBtn, nestedSpan, roleSwitch, editable]) {
      const ev = new KeyboardEvent('keydown', { code: 'Space', key: ' ', bubbles: true, cancelable: true })
      target.dispatchEvent(ev)
      expect(ev.defaultPrevented).toBe(false)
    }
    fireEvent.keyDown(document.body, { code: 'Space', key: ' ', ctrlKey: true, bubbles: true })
    fireEvent.keyDown(document.body, { code: 'Space', key: ' ', altKey: true, bubbles: true })
    expect(mockRecorderState.startRecording).not.toHaveBeenCalled()

    // Open ConfirmDialog ("Nộp khi còn câu chưa làm?") -> Space must not trigger recording
    fireEvent.click(screen.getByRole('button', { name: /^Nộp bài$/i }))
    expect(await screen.findByText(/Nộp khi còn câu chưa làm\?/i)).toBeInTheDocument()
    fireEvent.keyDown(document.body, { code: 'Space', key: ' ', bubbles: true })
    expect(mockRecorderState.startRecording).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('button', { name: /Quay lại/i }))
    await waitFor(() => {
      expect(screen.queryByText(/Nộp khi còn câu chưa làm\?/i)).not.toBeInTheDocument()
    })

    // Pressing Space on document.body triggers startRecording
    fireEvent.keyDown(document.body, { code: 'Space', key: ' ', bubbles: true })
    await waitFor(() => expect(mockRecorderState.startRecording).toHaveBeenCalledTimes(1))

    selectEl.remove()
    anchorEl.remove()
    roleBtn.remove()
    roleSwitch.remove()
    editable.remove()
  })

  it('surfaces chunk failure warning without poisoning answerError so leaveRoom still calls pauseSession', async () => {
    const warnSpy = vi.spyOn(toast, 'warning').mockImplementation(() => '')
    vi.mocked(transcribeSpeech)
      .mockRejectedValueOnce({ status: 502, detail: 'Bad Gateway' })
      .mockResolvedValueOnce({ transcript: 'Boundary values test min and max.' })
      .mockResolvedValueOnce({ transcript: 'For example age 18 and 65.' })

    renderMockExam()
    await screen.findByText(/Giải thích kỹ thuật Boundary Value Analysis/i)

    fireEvent.click(screen.getByRole('button', { name: /Bắt đầu ghi âm/i }))
    await waitFor(() => expect(mockRecorderState.startRecording).toHaveBeenCalledTimes(1))

    act(() => {
      mockRecorderState.onSegment?.(new Blob([new Uint8Array(2500)], { type: 'audio/webm' }), 0)
      mockRecorderState.onSegment?.(new Blob([new Uint8Array(2500)], { type: 'audio/webm' }), 1)
    })

    fireEvent.click(screen.getByRole('button', { name: /Dừng ghi âm/i }))

    const transcriptBox = await screen.findByLabelText(/Câu trả lời chính/i)
    expect((transcriptBox as HTMLTextAreaElement).value).toBe(
      'Boundary values test min and max. For example age 18 and 65.',
    )
    expect(
      screen.getByText(/Có 1 đoạn ghi âm \(20 giây\) gặp lỗi kết nối khi nhận diện giọng nói/i),
    ).toBeInTheDocument()
    expect(warnSpy).not.toHaveBeenCalled()

    // Leaving room must still pauseSession (answerError was NOT polluted)
    fireEvent.click(screen.getByRole('button', { name: /Rời phòng thi/i }))
    expect(await screen.findByText(/Thời gian làm bài sẽ được tạm dừng/i)).toBeInTheDocument()
    const leaveDialog = screen.getByRole('alertdialog', { name: /Rời phòng thi\?/i })
    expect(leaveDialog.parentElement?.parentElement).toBe(document.body)
    expect(leaveDialog.parentElement).toHaveClass('z-[200]')
    expect(screen.getByRole('button', { name: /^Tiếp tục thi$/i })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /^Tạm dừng & Rời phòng$/i }))

    await waitFor(() => {
      expect(mockExamService.pauseSession).toHaveBeenCalledWith('mock-sess-1')
    })
    expect(await screen.findByText(/Phòng chờ thi thử/i)).toBeInTheDocument()
  })

  it('does not show chunk warning for 422 silence or Whisper hallucination chunks, and warns if tail fails with 500', async () => {
    const warnSpy = vi.spyOn(toast, 'warning').mockImplementation(() => '')
    vi.mocked(transcribeSpeech)
      .mockResolvedValueOnce({ transcript: 'Thank you for watching' })
      .mockResolvedValueOnce({ transcript: 'Valid boundary value explanation from segment one.' })
      .mockRejectedValueOnce({ status: 422, detail: 'Im lặng' })

    renderMockExam()
    await screen.findByText(/Giải thích kỹ thuật Boundary Value Analysis/i)

    fireEvent.click(screen.getByRole('button', { name: /Bắt đầu ghi âm/i }))
    await waitFor(() => expect(mockRecorderState.startRecording).toHaveBeenCalledTimes(1))
    act(() => {
      mockRecorderState.onSegment?.(new Blob([new Uint8Array(2500)], { type: 'audio/webm' }), 0)
      mockRecorderState.onSegment?.(new Blob([new Uint8Array(2500)], { type: 'audio/webm' }), 1)
    })
    fireEvent.click(screen.getByRole('button', { name: /Dừng ghi âm/i }))

    const transcriptBox = await screen.findByLabelText(/Câu trả lời chính/i)
    expect((transcriptBox as HTMLTextAreaElement).value).toBe(
      'Valid boundary value explanation from segment one.',
    )
    expect(screen.queryByText(/đoạn ghi âm \(20 giây\) gặp lỗi/i)).not.toBeInTheDocument()
    expect(warnSpy).not.toHaveBeenCalled()

    // Now test tail chunk 500 failure on question 2
    fireEvent.click(screen.getByRole('button', { name: /Câu tiếp/i }))
    await screen.findByText(/Phân vùng tương đương giúp giảm số lượng test case/i)

    vi.mocked(transcribeSpeech)
      .mockResolvedValueOnce({ transcript: 'Partitioning divides input into valid and invalid classes.' })
      .mockRejectedValueOnce({ status: 500, detail: 'Internal Server Error' })

    fireEvent.click(screen.getByRole('button', { name: /Bắt đầu ghi âm/i }))
    await waitFor(() => expect(mockRecorderState.startRecording).toHaveBeenCalledTimes(2))
    act(() => {
      mockRecorderState.onSegment?.(new Blob([new Uint8Array(2500)], { type: 'audio/webm' }), 0)
    })
    fireEvent.click(screen.getByRole('button', { name: /Dừng ghi âm/i }))

    await waitFor(() => {
      expect(
        screen.getByText(/Có 1 đoạn ghi âm \(20 giây\) gặp lỗi kết nối khi nhận diện giọng nói/i),
      ).toBeInTheDocument()
    })
    expect((screen.getByLabelText(/Câu trả lời chính/i) as HTMLTextAreaElement).value).toBe(
      'Partitioning divides input into valid and invalid classes.',
    )
    expect(warnSpy).not.toHaveBeenCalled()
  })

  it('M1-4: displays cloCode, uses session.maxFollowUps fallback, and shows transcriptBufferSeconds countdown', async () => {
    const base = buildSession()
    const sessionWithCloAndBuffer: StoredMockExamSession = {
      ...base,
      hasFollowUp: true,
      transcriptBufferSeconds: 90,
      maxFollowUps: 3,
      questions: [
        {
          ...base.questions[0],
          cloCode: 'CLO2',
        },
        base.questions[1],
      ],
    }
    saveMockExamSession(sessionWithCloAndBuffer)
    vi.mocked(mockExamService.resumeSession).mockResolvedValue({
      ...sessionWithCloAndBuffer,
      answers: [],
      activeFollowUp: null,
    })
    vi.mocked(mockExamService.submitAnswer).mockResolvedValue({
      answerId: 'ans-main-1',
      questionId: 'mq-1',
      transcript: 'Boundary value testing tests edges of input equivalence classes.',
      status: 'SUBMITTED',
      answeredAt: new Date().toISOString(),
      isFollowUp: false,
      parentAnswerId: null,
      needsFollowUp: true,
      followUpPrompt: 'Nêu thêm ví dụ cụ thể?',
      followUpAnswerId: 'ans-fu-1',
      followUpIndex: 1,
      maxFollowUps: 0,
    })
    vi.mocked(transcribeSpeech).mockResolvedValueOnce({
      transcript: 'Boundary value testing tests edges of input equivalence classes.',
    })

    const router = createMemoryRouter(
      [
        { path: '/mock-exam/session', element: <MockExamSessionPage /> },
        { path: '/mock-exam', element: <div>Phòng chờ thi thử</div> },
      ],
      { initialEntries: ['/mock-exam/session?session=mock-sess-1'] },
    )
    render(<RouterProvider router={router} />)

    expect(await screen.findByText(/CLO2 · Hiểu · Trung bình/i)).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: /Bắt đầu ghi âm/i }))
    await waitFor(() => expect(mockRecorderState.startRecording).toHaveBeenCalledTimes(1))
    fireEvent.click(screen.getByRole('button', { name: /Dừng ghi âm/i }))

    expect(
      await screen.findByText(/Thời gian hiệu đính: còn \d+s \(tối đa 90s\)/i),
    ).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: /^Câu hỏi phụ$/i }))
    expect(await screen.findByText('Câu hỏi phụ 1/3')).toBeInTheDocument()
  })

  it('uses monotonic clock resistant to wall-clock jumps and passes short courseCode vocabularyHint to STT', async () => {
    const base = buildSession()
    const anchoredSession: StoredMockExamSession = {
      ...base,
      remainingSeconds: 600,
    }
    saveMockExamSession(anchoredSession)
    vi.mocked(mockExamService.resumeSession).mockResolvedValue({
      ...anchoredSession,
      answers: [],
      activeFollowUp: null,
    })
    vi.mocked(transcribeSpeech).mockResolvedValueOnce({
      transcript: 'Boundary values test edge conditions of equivalence classes.',
    })

    const dateNowSpy = vi.spyOn(Date, 'now')
    const baseWallMs = Date.now()
    dateNowSpy.mockReturnValue(baseWallMs)

    const router = createMemoryRouter(
      [
        { path: '/mock-exam/session', element: <MockExamSessionPage /> },
        { path: '/mock-exam', element: <div>Phòng chờ thi thử</div> },
      ],
      { initialEntries: ['/mock-exam/session?session=mock-sess-1'] },
    )
    render(<RouterProvider router={router} />)
    await screen.findByText(/Giải thích kỹ thuật Boundary Value Analysis/i)

    // Giả lập đồng hồ máy tính nhảy vọt +20 phút — đồng hồ monotonic vẫn không tự nộp bài sớm!
    dateNowSpy.mockReturnValue(baseWallMs + 20 * 60_000)

    fireEvent.click(screen.getByRole('button', { name: /Bắt đầu ghi âm/i }))
    await waitFor(() => expect(mockRecorderState.startRecording).toHaveBeenCalledTimes(1))
    fireEvent.click(screen.getByRole('button', { name: /Dừng ghi âm/i }))

    await waitFor(() => {
      expect(transcribeSpeech).toHaveBeenCalledWith(
        expect.any(Blob),
        expect.objectContaining({
          vocabularyHint: 'SWT301 - Software Testing',
        }),
      )
    })
    const sentHint = vi.mocked(transcribeSpeech).mock.calls[0]?.[1]?.vocabularyHint ?? ''
    expect(sentHint).not.toContain('Boundary Value Analysis')
    expect(sentHint.length).toBeLessThanOrEqual(160)
    expect(mockExamService.submitSession).not.toHaveBeenCalled()
    dateNowSpy.mockRestore()
  })

  it('shows warning toast when TTS question playback fails, but stays silent when user cancels playback', async () => {
    const warnSpy = vi.spyOn(toast, 'warning').mockImplementation(() => '')
    vi.mocked(playNaturalSpeech).mockRejectedValueOnce(new Error('TTS upstream unavailable'))

    renderMockExam()
    await screen.findByText(/Giải thích kỹ thuật Boundary Value Analysis/i)

    fireEvent.click(screen.getByRole('button', { name: /Đọc câu hỏi/i }))

    await waitFor(() => {
      expect(warnSpy).toHaveBeenCalledWith(
        expect.stringContaining('Không thể phát giọng đọc câu hỏi lúc này'),
      )
    })

    warnSpy.mockClear()
    vi.mocked(isSpeechPlaybackCancellation).mockReturnValueOnce(true)
    vi.mocked(playNaturalSpeech).mockRejectedValueOnce(new Error('AbortError'))
    fireEvent.click(screen.getByRole('button', { name: /Đọc câu hỏi/i }))
    await waitFor(() => expect(playNaturalSpeech).toHaveBeenCalledTimes(2))
    expect(warnSpy).not.toHaveBeenCalled()
  })

  it('does not re-transcribe fullTurnBlob or duplicate transcript when getLastTailBlob returns null right after a 20s segment cut', async () => {
    const fullTurnBlob = new Blob([new Uint8Array(6400)], { type: 'audio/webm' })
    mockRecorderState.stopRecording.mockResolvedValueOnce(fullTurnBlob)
    mockRecorderState.getLastTailBlob.mockReturnValueOnce(null)
    vi.mocked(transcribeSpeech).mockResolvedValueOnce({
      transcript: 'Boundary Value kiểm tra cận trên và cận dưới.',
    })

    renderMockExam()
    await screen.findByText(/Giải thích kỹ thuật Boundary Value Analysis/i)

    fireEvent.click(screen.getByRole('button', { name: /Bắt đầu ghi âm/i }))
    await waitFor(() => expect(mockRecorderState.startRecording).toHaveBeenCalledTimes(1))

    act(() => {
      mockRecorderState.onSegment?.(new Blob([new Uint8Array(2500)], { type: 'audio/webm' }), 0)
    })

    fireEvent.click(screen.getByRole('button', { name: /Dừng ghi âm/i }))

    const textarea = (await screen.findByLabelText(/Câu trả lời chính/i)) as HTMLTextAreaElement
    expect(textarea.value).toBe('Boundary Value kiểm tra cận trên và cận dưới.')
    expect(vi.mocked(transcribeSpeech)).toHaveBeenCalledTimes(1)
    expect(vi.mocked(mockExamService.submitAnswer)).toHaveBeenCalledWith(
      'mock-sess-1',
      expect.objectContaining({
        questionId: 'mq-1',
        file: fullTurnBlob,
        transcript: 'Boundary Value kiểm tra cận trên và cận dưới.',
      }),
    )
  })

  it('renders single Vietnamese STT status without (Việt / Anh), preserves full-turn audio with tail STT, and enforces expanded textarea & footer button hierarchy', async () => {
    let resolveTailStt!: (value: { transcript: string }) => void
    const tailBlob = new Blob([new Uint8Array(2600)], { type: 'audio/webm' })
    const fullTurnBlob = new Blob([new Uint8Array(7200)], { type: 'audio/webm' })
    mockRecorderState.stopRecording.mockResolvedValueOnce(fullTurnBlob)
    mockRecorderState.getLastTailBlob.mockReturnValueOnce(tailBlob)

    vi.mocked(transcribeSpeech)
      .mockResolvedValueOnce({ transcript: 'Boundary Value kiểm tra giá trị tại' })
      .mockImplementationOnce(
        () =>
          new Promise<{ transcript: string }>((resolve) => {
            resolveTailStt = resolve
          }),
      )

    renderMockExam()
    await screen.findByText(/Giải thích kỹ thuật Boundary Value Analysis/i)
    expect(mockRecorderState.preserveFullTurnAudio).toBe(true)

    // Trên câu 1 (chưa ở câu cuối): nút Nộp bài phải mang kiểu phụ (nền trắng, không tô màu chính)
    const submitBeforeAnswer = screen.getByRole('button', { name: /^Nộp bài$/i })
    expect(submitBeforeAnswer).toHaveClass('bg-white')
    expect(submitBeforeAnswer).not.toHaveClass('bg-[#1C4D8D]')

    fireEvent.click(screen.getByRole('button', { name: /Bắt đầu ghi âm/i }))
    await waitFor(() => expect(mockRecorderState.startRecording).toHaveBeenCalledTimes(1))

    act(() => {
      mockRecorderState.onSegment?.(new Blob([new Uint8Array(2500)], { type: 'audio/webm' }), 0)
    })

    fireEvent.click(screen.getByRole('button', { name: /Dừng ghi âm/i }))

    // Trong lúc chờ STT: chỉ hiện ĐÚNG 1 dòng "Đang nhận diện giọng nói…", không có "(Việt / Anh)"
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Đang nhận diện giọng nói' })).toHaveTextContent('Đang xử lý…')
    })
    expect(screen.queryByText(/Việt \/ Anh/i)).not.toBeInTheDocument()

    // Hoàn tất STT phần đuôi
    act(() => {
      resolveTailStt({ transcript: 'cận trên, cận dưới.' })
    })

    const textarea = (await screen.findByLabelText(
      /Câu trả lời chính/i,
    )) as HTMLTextAreaElement
    expect(textarea.value).toBe('Boundary Value kiểm tra giá trị tại cận trên, cận dưới.')
    expect(textarea).toHaveAttribute('rows', '4')
    expect(textarea).toHaveClass('min-h-[112px]', 'resize-y', 'text-[15px]', 'leading-7')

    // Segment tail đi qua transcribeSpeech, còn toàn bộ fullTurnBlob gửi lên submitAnswer
    expect(vi.mocked(transcribeSpeech).mock.calls[1]?.[0]).toBe(tailBlob)
    expect(vi.mocked(mockExamService.submitAnswer)).toHaveBeenCalledWith(
      'mock-sess-1',
      expect.objectContaining({
        questionId: 'mq-1',
        file: fullTurnBlob,
        transcript: 'Boundary Value kiểm tra giá trị tại cận trên, cận dưới.',
      }),
    )

    // Nút "Ghi âm lại" nằm gọn cùng hàng tiêu đề với label "Câu trả lời chính"
    const reRecordBtn = screen.getByRole('button', { name: /^Ghi âm lại$/i })
    const labelEl = screen.getByText(/^Câu trả lời chính$/i)
    expect(reRecordBtn.parentElement).toBe(labelEl.parentElement)

    // Trên câu 1 đã trả lời: "Câu tiếp" là nút chính nổi bật, "Nộp bài" vẫn là nút phụ
    const nextBtn = screen.getByRole('button', { name: /^Câu tiếp$/i })
    expect(nextBtn).toHaveClass('bg-[#1C4D8D]')
    expect(screen.getByRole('button', { name: /^Nộp bài$/i })).toHaveClass('bg-white')

    // Chuyển sang câu cuối (Câu 2 — Bloom "Apply" -> "Vận dụng"): "Nộp bài" chuyển thành nút chính nổi bật
    fireEvent.click(nextBtn)
    expect(await screen.findByText(/Vận dụng · Trung bình/i)).toBeInTheDocument()
    const submitOnLastQuestion = screen.getByRole('button', { name: /^Nộp bài$/i })
    expect(submitOnLastQuestion).toHaveClass('bg-[#1C4D8D]')
    expect(submitOnLastQuestion).toHaveClass('text-white')
  })

  it('exits cleanly to /mock-exam and clears local storage when pauseSession returns 409 or 410', async () => {
    const warnSpy = vi.spyOn(toast, 'warning').mockImplementation(() => '')
    renderMockExam()
    await screen.findByText(/Giải thích kỹ thuật Boundary Value Analysis/i)

    vi.mocked(mockExamService.pauseSession).mockRejectedValueOnce({
      status: 410,
      detail: 'Phiên thi thử đã hết hạn trên máy chủ.',
    })

    fireEvent.click(screen.getByRole('button', { name: /Rời phòng thi/i }))
    expect(await screen.findByText(/Thời gian làm bài sẽ được tạm dừng/i)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /^Tạm dừng & Rời phòng$/i }))

    expect(await screen.findByText(/Phòng chờ thi thử/i)).toBeInTheDocument()
    expect(warnSpy).toHaveBeenCalledTimes(1)
  })

  it('preserves queuedFollowUp and answerError when skipping follow-up fails transcript revision check', async () => {
    const baseSession = buildSession()
    const followUpSession: StoredMockExamSession = {
      ...baseSession,
      hasFollowUp: true,
    }
    saveMockExamSession(followUpSession)
    vi.mocked(mockExamService.resumeSession).mockResolvedValue({
      ...followUpSession,
      answers: [],
      activeFollowUp: null,
    })
    vi.mocked(mockExamService.submitAnswer).mockResolvedValue({
      answerId: 'ans-main-fu-1',
      questionId: 'mq-1',
      transcript: 'Boundary Value Analysis tests minimum and maximum edge values cleanly.',
      status: 'SUBMITTED',
      answeredAt: new Date().toISOString(),
      isFollowUp: false,
      parentAnswerId: null,
      needsFollowUp: true,
      followUpPrompt: 'Hãy nêu ví dụ cụ thể cho Boundary Value Analysis.',
      followUpAnswerId: 'fu-queued-1',
      followUpIndex: 1,
      maxFollowUps: 2,
    })
    vi.mocked(transcribeSpeech).mockResolvedValue({
      transcript: 'Boundary Value Analysis tests minimum and maximum edge values cleanly.',
    })

    const router = createMemoryRouter(
      [
        { path: '/mock-exam/session', element: <MockExamSessionPage /> },
        { path: '/mock-exam', element: <div>Phòng chờ thi thử</div> },
      ],
      { initialEntries: ['/mock-exam/session?session=mock-sess-1'] },
    )
    render(<RouterProvider router={router} />)

    await screen.findByText(/Giải thích kỹ thuật Boundary Value Analysis/i)
    fireEvent.click(screen.getByRole('button', { name: /Bắt đầu ghi âm/i }))
    await waitFor(() => expect(mockRecorderState.startRecording).toHaveBeenCalledTimes(1))
    fireEvent.click(screen.getByRole('button', { name: /Dừng ghi âm/i }))

    const transcriptBox = (await screen.findByLabelText(/Câu trả lời chính/i)) as HTMLTextAreaElement
    expect(await screen.findByRole('button', { name: /Bỏ qua câu phụ/i })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Câu hỏi phụ/i })).toBeInTheDocument()

    // Exceed transcript revision threshold on main draft
    fireEvent.change(transcriptBox, {
      target: {
        value:
          'Kubernetes orchestrates distributed container workloads and ingress controllers across production clusters.',
      },
    })

    fireEvent.click(screen.getByRole('button', { name: /Bỏ qua câu phụ/i }))

    await waitFor(() =>
      expect(screen.getByText(/Chỉ được hiệu đính nhỏ/i)).toBeInTheDocument(),
    )
    expect(screen.getByRole('button', { name: /Câu hỏi phụ/i })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Bỏ qua câu phụ/i })).toBeInTheDocument()
    expect(screen.getByText(/Giải thích kỹ thuật Boundary Value Analysis/i)).toBeInTheDocument()
  })

  it('[P1-30 & P1-32 FE] keeps student in active exam on 409 pause quota exhaustion and preserves previous transcript when re-recording STT fails', async () => {
    const warnSpy = vi.spyOn(toast, 'warning').mockImplementation(() => '')
    const base = buildSession()
    const activeSession: StoredMockExamSession = {
      ...base,
      answers: [
        {
          questionId: 'mq-1',
          transcript: 'Transcript gốc cần được giữ nguyên nếu ghi âm lại lỗi.',
          initialTranscript: 'Transcript gốc cần được giữ nguyên nếu ghi âm lại lỗi.',
          timeTakenSeconds: 12,
          answerId: 'ans-keep-1',
          answeredAt: new Date().toISOString(),
          isFollowUp: false,
        },
      ],
    }
    saveMockExamSession(activeSession)
    vi.mocked(mockExamService.resumeSession).mockResolvedValue({
      ...activeSession,
      activeFollowUp: null,
    })
    vi.mocked(mockExamService.pauseSession).mockRejectedValueOnce({
      status: 409,
      detail: 'Bạn đã dùng hết giới hạn tạm dừng 15 phút cho ca thi này.',
    })

    const router = createMemoryRouter(
      [
        { path: '/mock-exam/session', element: <MockExamSessionPage /> },
        { path: '/mock-exam', element: <div>Phòng chờ thi thử</div> },
      ],
      { initialEntries: ['/mock-exam/session?session=mock-sess-1'] },
    )
    render(<RouterProvider router={router} />)

    // initialQuestionIndex lands on first unanswered question (mq-2); click Câu 1 to inspect answered mq-1
    await screen.findByText(/Phân vùng tương đương giúp giảm số lượng test case/i)
    fireEvent.click(screen.getByRole('button', { name: /Câu 1/i }))
    await screen.findByDisplayValue('Transcript gốc cần được giữ nguyên nếu ghi âm lại lỗi.')

    // Trigger leaveRoom -> 409 pause quota exhausted -> stay in active exam with toast
    fireEvent.click(screen.getByRole('button', { name: /Rời phòng thi/i }))
    const confirmLeave = screen.queryByRole('button', { name: /^Tạm dừng & Rời phòng$/i })
    if (confirmLeave) fireEvent.click(confirmLeave)

    await waitFor(() => {
      expect(warnSpy).toHaveBeenCalledWith(expect.stringMatching(/15 phút/i))
    })
    expect(screen.queryByText('Phòng chờ thi thử')).not.toBeInTheDocument()
    expect(
      screen.getByDisplayValue('Transcript gốc cần được giữ nguyên nếu ghi âm lại lỗi.'),
    ).toBeInTheDocument()

    // Re-record and fail STT -> previous transcript must stay visible
    vi.mocked(transcribeSpeech).mockRejectedValueOnce(new Error('STT timeout'))
    fireEvent.click(screen.getByRole('button', { name: /Ghi âm lại/i }))
    fireEvent.click(await screen.findByRole('button', { name: /Bắt đầu ghi âm/i }))
    await waitFor(() => expect(mockRecorderState.startRecording).toHaveBeenCalledTimes(1))
    expect(
      screen.getByDisplayValue('Transcript gốc cần được giữ nguyên nếu ghi âm lại lỗi.'),
    ).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /Dừng ghi âm/i }))
    await waitFor(() => expect(transcribeSpeech).toHaveBeenCalledTimes(1))
    expect(
      screen.getByDisplayValue('Transcript gốc cần được giữ nguyên nếu ghi âm lại lỗi.'),
    ).toBeInTheDocument()
    warnSpy.mockRestore()
  })

  it('[P1-32 FE] opens Scorecard via getHistoryDetail when /submit returns 409 already submitted', async () => {
    const base = buildSession()
    saveMockExamSession(base)
    vi.mocked(mockExamService.resumeSession).mockResolvedValue({
      ...base,
      answers: [],
      activeFollowUp: null,
    })
    vi.mocked(mockExamService.submitSession).mockRejectedValueOnce({
      status: 409,
      detail: 'Phiên thi thử đã được nộp trước đó.',
    })
    vi.mocked(mockExamService.getHistoryDetail).mockResolvedValueOnce({
      sessionId: base.sessionId,
      courseId: base.courseId,
      courseCode: base.courseCode,
      courseName: base.courseName,
      totalScore: 8.5,
      classification: 'Giỏi',
      totalQuestions: 2,
      answeredQuestions: 2,
      durationMinutes: 20,
      isOverdue: false,
      startedAt: base.startedAt,
      submittedAt: new Date().toISOString(),
      questions: [],
    })

    const router = createMemoryRouter(
      [
        { path: '/mock-exam/session', element: <MockExamSessionPage /> },
        { path: '/mock-exam', element: <div>Phòng chờ thi thử</div> },
      ],
      { initialEntries: ['/mock-exam/session?session=mock-sess-1'] },
    )
    render(<RouterProvider router={router} />)

    await screen.findByText(/Giải thích kỹ thuật Boundary Value Analysis/i)
    fireEvent.click(screen.getByRole('button', { name: /^Nộp bài$/i }))
    fireEvent.click(await screen.findByRole('button', { name: /Vẫn nộp bài/i }))

    await waitFor(() => {
      expect(mockExamService.getHistoryDetail).toHaveBeenCalledWith(base.sessionId)
    })
    expect(await screen.findByText(/8\.5/)).toBeInTheDocument()
  })

  it('[P0-14 & P1-32 FE] auto-submits after inHoldChain releases when timeout occurs mid-STT and resyncs countdown via wall-clock Date.now on visibilitychange', async () => {
    const nowMs = Date.now()
    const dateNowSpy = vi.spyOn(Date, 'now').mockReturnValue(nowMs)
    const base = buildSession()
    const shortSession: StoredMockExamSession = {
      ...base,
      durationMinutes: 1,
      remainingSeconds: 10,
      expiresAt: new Date(nowMs + 10_000).toISOString(),
    }
    saveMockExamSession(shortSession)
    vi.mocked(mockExamService.resumeSession).mockResolvedValue({
      ...shortSession,
      answers: [],
      activeFollowUp: null,
    })

    let resolveStt!: (value: { transcript: string }) => void
    vi.mocked(transcribeSpeech).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveStt = resolve
        }),
    )
    vi.mocked(mockExamService.submitAnswer).mockResolvedValue({
      answerId: 'ans-mid-stt',
      questionId: 'mq-1',
      transcript: 'Boundary Value Analysis tests edge values right before timeout.',
      status: 'SUBMITTED',
      answeredAt: new Date(nowMs).toISOString(),
      isFollowUp: false,
      parentAnswerId: null,
      needsFollowUp: false,
      followUpPrompt: null,
      followUpAnswerId: null,
      followUpIndex: 0,
      maxFollowUps: 0,
    })
    vi.mocked(mockExamService.submitSession).mockResolvedValue({
      sessionId: shortSession.sessionId,
      courseId: shortSession.courseId,
      courseCode: shortSession.courseCode,
      courseName: shortSession.courseName,
      totalScore: 9.0,
      classification: 'Xuất sắc',
      totalQuestions: 2,
      answeredQuestions: 1,
      durationMinutes: 1,
      isOverdue: false,
      startedAt: shortSession.startedAt,
      submittedAt: new Date(nowMs + 15_000).toISOString(),
      questions: [],
    })

    const router = createMemoryRouter(
      [
        { path: '/mock-exam/session', element: <MockExamSessionPage /> },
        { path: '/mock-exam', element: <div>Phòng chờ thi thử</div> },
      ],
      { initialEntries: ['/mock-exam/session?session=mock-sess-1'] },
    )
    render(<RouterProvider router={router} />)

    await screen.findByText(/Giải thích kỹ thuật Boundary Value Analysis/i)
    fireEvent.click(screen.getByRole('button', { name: /Bắt đầu ghi âm/i }))
    await waitFor(() => expect(mockRecorderState.startRecording).toHaveBeenCalledTimes(1))
    // Release mic -> inHoldChain is true while STT is in flight
    fireEvent.click(screen.getByRole('button', { name: /Dừng ghi âm/i }))
    await waitFor(() => expect(transcribeSpeech).toHaveBeenCalledTimes(1))

    // Simulate OS sleep advancing wall clock past remainingSeconds while performance.now is frozen
    dateNowSpy.mockReturnValue(nowMs + 15_000)
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'))
    })

    // Complete STT -> hold chain releases -> deferred forceSubmit MUST fire (no 00:00 deadlock)
    await act(async () => {
      resolveStt({ transcript: 'Boundary Value Analysis tests edge values right before timeout.' })
    })

    await waitFor(() => {
      expect(mockExamService.submitSession).toHaveBeenCalledWith(shortSession.sessionId)
    })
    expect(await screen.findByText(/9\.0/)).toBeInTheDocument()
    dateNowSpy.mockRestore()
  })
})
