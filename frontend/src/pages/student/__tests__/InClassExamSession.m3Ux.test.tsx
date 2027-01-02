import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { RouterProvider, createMemoryRouter, useLocation } from 'react-router-dom'
import { InClassExamSessionPage } from '../InClassExamSessionPage'
import { toast } from '@/components/common/toastStore'
import { inClassShiftService } from '@/services/inClassShift.service'
import {
  getTtsVoiceForCourse,
  isSpeechPlaybackCancellation,
  playNaturalSpeech,
  transcribeSpeech,
} from '@/services/speech.service'
import {
  clearInClassExamDrafts,
  clearInClassExamSession,
  loadInClassExamDrafts,
  saveInClassExamDrafts,
  saveInClassExamSession,
} from '@/utils/inClassExamSessionStorage'
import type { InClassShift, StudentExamQuestion } from '@/types/inClassShift.types'

const mockRecorderState = vi.hoisted(() => ({
  error: null as string | null,
  startRecording: vi.fn<() => Promise<void>>(),
  stopRecording: vi.fn<() => Promise<Blob>>(),
  cancelRecording: vi.fn(),
  clearError: vi.fn(),
  onSegment: undefined as ((blob: Blob, index: number) => void) | undefined,
}))

vi.mock('@/services/inClassShift.service', () => ({
  inClassShiftService: {
    getStudentShift: vi.fn(),
    resumeStudentShift: vi.fn(),
    listStudentResults: vi.fn(),
    submitStudentAnswer: vi.fn(),
    requestNextFollowUp: vi.fn(),
    finishStudentExam: vi.fn(),
  },
}))

vi.mock('@/hooks/useAudioRecorder', async () => {
  const React = await import('react')
  return {
    useAudioRecorder: (options?: { onSegment?: (blob: Blob, index: number) => void }) => {
      const [isRecording, setIsRecording] = React.useState(false)
      React.useEffect(() => {
        mockRecorderState.onSegment = options?.onSegment
      }, [options?.onSegment])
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
  getSpeechRecognitionLangForCourse: () => 'vi-VN',
  getTtsVoiceForCourse: vi.fn(() => 'vi-VN-HoaiMyNeural'),
  playNaturalSpeech: vi.fn().mockResolvedValue(undefined),
  stopSpeechPlayback: vi.fn(),
  isSpeechPlaybackCancellation: vi.fn(() => false),
  transcribeSpeech: vi.fn(),
}))

function buildShift(overrides: Partial<InClassShift> = {}): InClassShift {
  return {
    id: 'shift-m3-1',
    classId: 'cls-1',
    className: 'SWT301 - SE1801',
    courseCode: 'SWT301',
    title: 'Ca kiểm tra giữa kỳ',
    description: '',
    status: 'ACTIVE',
    isLocked: false,
    startTime: '2026-11-21T08:00:00Z',
    endTime: '2026-11-21T09:00:00Z',
    durationMinutes: 60,
    examDurationMinutes: 20,
    questionCount: 2,
    hasFollowUp: false,
    maxFollowUpQuestions: 0,
    isAutoPublishGrades: false,
    questionPoolMode: 'ALL_COURSE_BANK',
    selectedDifficulties: ['medium'],
    selectedCloIds: [],
    passwordRotationSeconds: 300,
    gracePeriodSeconds: 60,
    joinedCount: 1,
    submittedCount: 0,
    createdAt: '2026-11-21T07:50:00Z',
    ...overrides,
  }
}

const QUESTIONS: StudentExamQuestion[] = [
  {
    questionId: 'iq-1',
    title: 'CLO1 · Equivalence Partitioning',
    content: 'Phân vùng tương đương là gì?',
  },
  {
    questionId: 'iq-2',
    title: 'CLO2 · Regression Testing',
    content: 'Khi nào cần thực hiện kiểm thử hồi quy?',
  },
]

function PortalProbe() {
  const location = useLocation()
  const state = location.state as { notice?: string; finishedShiftId?: string } | null
  return (
    <div>
      <span>Trang danh sách ca</span>
      {state?.notice && <p data-testid="portal-notice">{state.notice}</p>}
      {state?.finishedShiftId && <p data-testid="finished-shift">{state.finishedShiftId}</p>}
    </div>
  )
}

function renderInClassExam(shiftOverrides: Partial<InClassShift> = {}, withSessionStorage = true) {
  const shift = buildShift(shiftOverrides)
  const nowMs = Date.now()
  const endsAtMs = nowMs + 15 * 60_000

  if (withSessionStorage) {
    saveInClassExamSession({
      shift,
      questions: QUESTIONS,
      startedAt: nowMs,
      examEndsAt: endsAtMs,
      joinedAt: new Date(nowMs).toISOString(),
    })
  }

  vi.mocked(inClassShiftService.getStudentShift).mockResolvedValue(shift)
  vi.mocked(inClassShiftService.resumeStudentShift).mockResolvedValue({
    questions: QUESTIONS,
    joinedAt: new Date(nowMs).toISOString(),
    examEndsAt: new Date(endsAtMs).toISOString(),
    remainingSeconds: 900,
    timedOut: false,
    status: 'IN_PROGRESS',
  })
  vi.mocked(inClassShiftService.listStudentResults).mockResolvedValue([])
  vi.mocked(inClassShiftService.submitStudentAnswer).mockResolvedValue({
    submissionId: 'sub-1',
    shiftId: shift.id,
    questionId: QUESTIONS[0].questionId,
    status: 'SUBMITTED',
    isFollowUp: false,
    parentSubmissionId: null,
    followUpIndex: 0,
  })
  vi.mocked(inClassShiftService.finishStudentExam).mockResolvedValue(undefined)

  const router = createMemoryRouter(
    [
      { path: '/in-class-exam/session', element: <InClassExamSessionPage /> },
      { path: '/in-class-exam', element: <PortalProbe /> },
    ],
    { initialEntries: [`/in-class-exam/session?shiftId=${shift.id}`] },
  )
  return render(<RouterProvider router={router} />)
}

describe('InClassExamSessionPage M3 UX hardening', () => {
  beforeEach(() => {
    sessionStorage.clear()
    localStorage.clear()
    mockRecorderState.error = null
    mockRecorderState.startRecording.mockResolvedValue(undefined)
    mockRecorderState.stopRecording.mockResolvedValue(
      new Blob([new Uint8Array(2500)], { type: 'audio/webm' }),
    )
  })

  afterEach(() => {
    vi.useRealTimers()
    cleanup()
    clearInClassExamSession()
    clearInClassExamDrafts('shift-m3-1')
    vi.clearAllMocks()
  })

  it('ignores Space shortcut on buttons, select, anchor, role=button/switch, nested spans, contenteditable, and ConfirmDialog while body works', async () => {
    renderInClassExam()
    await screen.findByText(/Phân vùng tương đương là gì/i)

    const readBtn = screen.getByRole('button', { name: /Đọc câu hỏi/i })
    fireEvent.keyDown(readBtn, { code: 'Space', key: ' ', bubbles: true })
    expect(mockRecorderState.startRecording).not.toHaveBeenCalled()

    const selectEl = document.createElement('select')
    const linkEl = document.createElement('a')
    linkEl.href = '#help'
    const roleButton = document.createElement('div')
    roleButton.setAttribute('role', 'button')
    const nestedSpan = document.createElement('span')
    roleButton.appendChild(nestedSpan)
    const roleSwitch = document.createElement('div')
    roleSwitch.setAttribute('role', 'switch')
    const editable = document.createElement('div')
    editable.setAttribute('contenteditable', 'true')
    document.body.append(selectEl, linkEl, roleButton, roleSwitch, editable)

    for (const target of [selectEl, linkEl, roleButton, nestedSpan, roleSwitch, editable]) {
      const ev = new KeyboardEvent('keydown', { code: 'Space', key: ' ', bubbles: true, cancelable: true })
      target.dispatchEvent(ev)
      expect(ev.defaultPrevented).toBe(false)
    }
    expect(mockRecorderState.startRecording).not.toHaveBeenCalled()

    // ConfirmDialog open -> Space ignored
    fireEvent.click(screen.getByRole('button', { name: /^Nộp bài$/i }))
    expect(await screen.findByText(/Xác nhận nộp bài/i)).toBeInTheDocument()
    fireEvent.keyDown(document.body, { code: 'Space', key: ' ', bubbles: true })
    expect(mockRecorderState.startRecording).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: /Làm tiếp/i }))

    // Space on body triggers recording
    fireEvent.keyDown(document.body, { code: 'Space', key: ' ', bubbles: true })
    await waitFor(() => expect(mockRecorderState.startRecording).toHaveBeenCalledTimes(1))

    selectEl.remove()
    linkEl.remove()
    roleButton.remove()
    roleSwitch.remove()
    editable.remove()
  })

  it('flushes unsent local drafts best-effort when 3s polling detects remote CLOSED within grace period', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    saveInClassExamDrafts('shift-m3-1', {
      drafts: { 'iq-1': 'Bản nháp câu 1 chưa bấm nộp khi giảng viên đóng ca' },
      questionIndex: 0,
    })

    const activeShift = buildShift({ status: 'ACTIVE' })
    const closedShift = buildShift({ status: 'CLOSED' })

    renderInClassExam()
    await screen.findByText(/Phân vùng tương đương là gì/i)

    vi.mocked(inClassShiftService.getStudentShift).mockResolvedValue(closedShift)
    expect(activeShift.status).toBe('ACTIVE')

    await act(async () => {
      await vi.advanceTimersByTimeAsync(3_100)
    })

    await waitFor(() => {
      expect(inClassShiftService.submitStudentAnswer).toHaveBeenCalledWith(
        'shift-m3-1',
        'iq-1',
        'Bản nháp câu 1 chưa bấm nộp khi giảng viên đóng ca',
        { isFollowUp: false, parentSubmissionId: null, followUpIndex: 0 },
      )
    })
    expect(inClassShiftService.finishStudentExam).toHaveBeenCalledWith('shift-m3-1')
    expect(await screen.findByText('Trang danh sách ca')).toBeInTheDocument()
  })

  it('stops 3s retry loop, preserves local drafts, and shows blocking warning modal when remote CLOSED past grace rejects (400)', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    saveInClassExamDrafts('shift-m3-1', {
      drafts: {
        'iq-1': 'Câu trả lời 1 chưa nộp kịp',
        'iq-2': 'Câu trả lời 2 chưa nộp kịp',
      },
      questionIndex: 0,
    })

    renderInClassExam()
    await screen.findByText(/Phân vùng tương đương là gì/i)

    vi.mocked(inClassShiftService.submitStudentAnswer).mockRejectedValue({
      status: 400,
      detail: 'Ca thi đã hết thời gian tiếp nhận bài nộp muộn.',
    })
    vi.mocked(inClassShiftService.getStudentShift).mockResolvedValue(buildShift({ status: 'CLOSED' }))

    await act(async () => {
      await vi.advanceTimersByTimeAsync(3_100)
    })

    expect(await screen.findByText(/Ca thi đã đóng/i)).toBeInTheDocument()
    expect(screen.getByText('Câu 1', { selector: 'li' })).toBeInTheDocument()
    expect(screen.getByText('Câu 2', { selector: 'li' })).toBeInTheDocument()
    expect(screen.getByText(/Ca thi đã hết thời gian tiếp nhận bài nộp muộn/i)).toBeInTheDocument()

    // Attempts both pending items once and does NOT loop every 3s afterwards
    expect(inClassShiftService.submitStudentAnswer).toHaveBeenCalledTimes(2)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(9_500)
    })
    expect(inClassShiftService.submitStudentAnswer).toHaveBeenCalledTimes(2)

    // Drafts preserved in localStorage
    expect(loadInClassExamDrafts('shift-m3-1')?.drafts['iq-1']).toBe('Câu trả lời 1 chưa nộp kịp')

    fireEvent.click(screen.getByRole('button', { name: /Đã hiểu, về danh sách ca/i }))
    expect(await screen.findByText('Trang danh sách ca')).toBeInTheDocument()
    expect(loadInClassExamDrafts('shift-m3-1')?.drafts['iq-2']).toBe('Câu trả lời 2 chưa nộp kịp')
  })

  it('syncSessionFromServer (F5 recovery) flushes local draft when CLOSED has empty auto-submitted server rows', async () => {
    saveInClassExamDrafts('shift-m3-1', {
      drafts: { 'iq-2': 'Bản nháp câu 2 cần cứu sau F5 khi ca vừa CLOSED' },
      questionIndex: 1,
    })

    const closedShift = buildShift({ status: 'CLOSED' })
    vi.mocked(inClassShiftService.getStudentShift).mockResolvedValue(closedShift)
    vi.mocked(inClassShiftService.resumeStudentShift).mockResolvedValue({
      questions: QUESTIONS,
      joinedAt: new Date(Date.now() - 300_000).toISOString(),
      examEndsAt: new Date(Date.now() + 600_000).toISOString(),
      remainingSeconds: 600,
      timedOut: false,
      status: 'SUBMITTED',
    })
    // Backend SubmitMissingAsync creates empty transcript rows ("") for unanswered questions
    vi.mocked(inClassShiftService.listStudentResults).mockResolvedValue([
      {
        submissionId: 'sub-empty-1',
        questionId: 'iq-1',
        title: QUESTIONS[0].title,
        content: QUESTIONS[0].content,
        transcript: 'Đã nộp câu 1 trước đó.',
        aiScore: null,
        aiFeedback: null,
        finalScore: null,
        lecturerNotes: null,
        status: 'SUBMITTED',
      },
      {
        submissionId: 'sub-empty-2',
        questionId: 'iq-2',
        title: QUESTIONS[1].title,
        content: QUESTIONS[1].content,
        transcript: '',
        aiScore: null,
        aiFeedback: null,
        finalScore: null,
        lecturerNotes: null,
        status: 'SUBMITTED',
      },
    ])
    vi.mocked(inClassShiftService.submitStudentAnswer).mockResolvedValue({
      submissionId: 'sub-saved-2',
      shiftId: 'shift-m3-1',
      questionId: 'iq-2',
      status: 'SUBMITTED',
      isFollowUp: false,
      parentSubmissionId: null,
      followUpIndex: 0,
    })
    vi.mocked(inClassShiftService.finishStudentExam).mockResolvedValue(undefined)

    const router = createMemoryRouter(
      [
        { path: '/in-class-exam/session', element: <InClassExamSessionPage /> },
        { path: '/in-class-exam', element: <PortalProbe /> },
      ],
      { initialEntries: ['/in-class-exam/session?shiftId=shift-m3-1'] },
    )
    render(<RouterProvider router={router} />)

    await waitFor(() => {
      expect(inClassShiftService.submitStudentAnswer).toHaveBeenCalledWith(
        'shift-m3-1',
        'iq-2',
        'Bản nháp câu 2 cần cứu sau F5 khi ca vừa CLOSED',
        { isFollowUp: false, parentSubmissionId: null, followUpIndex: 0 },
      )
    })
    expect(inClassShiftService.submitStudentAnswer).toHaveBeenCalledTimes(1)
    expect(await screen.findByText('Trang danh sách ca')).toBeInTheDocument()
  })

  it('syncSessionFromServer preserves local draft and shows warning modal when shift is already FINALIZED', async () => {
    saveInClassExamDrafts('shift-m3-1', {
      drafts: { 'iq-1': 'Bản nháp câu 1 chưa kịp nộp trước khi FINALIZED' },
      questionIndex: 0,
    })

    const finalizedShift = buildShift({ status: 'FINALIZED', isLocked: true })
    vi.mocked(inClassShiftService.getStudentShift).mockResolvedValue(finalizedShift)
    vi.mocked(inClassShiftService.resumeStudentShift).mockResolvedValue({
      questions: QUESTIONS,
      joinedAt: new Date(Date.now() - 300_000).toISOString(),
      examEndsAt: new Date(Date.now() + 600_000).toISOString(),
      remainingSeconds: 600,
      timedOut: false,
      status: 'FINALIZED',
    })
    vi.mocked(inClassShiftService.listStudentResults).mockResolvedValue([])

    const router = createMemoryRouter(
      [
        { path: '/in-class-exam/session', element: <InClassExamSessionPage /> },
        { path: '/in-class-exam', element: <PortalProbe /> },
      ],
      { initialEntries: ['/in-class-exam/session?shiftId=shift-m3-1'] },
    )
    render(<RouterProvider router={router} />)

    expect(await screen.findByRole('heading', { name: /Ca thi đã chốt sổ điểm/i })).toBeInTheDocument()
    expect(inClassShiftService.submitStudentAnswer).not.toHaveBeenCalled()
    expect(loadInClassExamDrafts('shift-m3-1')?.drafts['iq-1']).toBe(
      'Bản nháp câu 1 chưa kịp nộp trước khi FINALIZED',
    )

    fireEvent.click(screen.getByRole('button', { name: /Đã hiểu, về danh sách ca/i }))
    expect(await screen.findByText('Trang danh sách ca')).toBeInTheDocument()
    expect(loadInClassExamDrafts('shift-m3-1')?.drafts['iq-1']).toBe(
      'Bản nháp câu 1 chưa kịp nộp trước khi FINALIZED',
    )
  })

  it('M5-3: reconstructs pending followUpTurns on F5 reload from my-submissions nextFollowUpPrompt', async () => {
    const activeShift = buildShift({
      status: 'ACTIVE',
      hasFollowUp: true,
      maxFollowUpQuestions: 2,
      questionCount: 1,
    })
    vi.mocked(inClassShiftService.getStudentShift).mockResolvedValue(activeShift)
    vi.mocked(inClassShiftService.resumeStudentShift).mockResolvedValue({
      questions: [QUESTIONS[0]],
      joinedAt: new Date(Date.now() - 120_000).toISOString(),
      examEndsAt: new Date(Date.now() + 900_000).toISOString(),
      remainingSeconds: 900,
      timedOut: false,
      status: 'IN_PROGRESS',
    })
    vi.mocked(inClassShiftService.listStudentResults).mockResolvedValue([
      {
        submissionId: 'sub-main-f5',
        questionId: QUESTIONS[0].questionId,
        title: QUESTIONS[0].title,
        content: QUESTIONS[0].content,
        transcript: 'Phân vùng tương đương chia miền đầu vào thành các lớp.',
        aiScore: null,
        aiFeedback: null,
        finalScore: null,
        lecturerNotes: null,
        status: 'SUBMITTED',
        isFollowUp: false,
        followUpIndex: 0,
        parentSubmissionId: null,
        followUpPrompt: null,
        nextFollowUpPrompt: 'Hãy cho một ví dụ áp dụng phân vùng tương đương cho tuổi từ 18–60?',
      },
    ])

    const router = createMemoryRouter(
      [
        { path: '/in-class-exam/session', element: <InClassExamSessionPage /> },
        { path: '/in-class-exam', element: <PortalProbe /> },
      ],
      { initialEntries: ['/in-class-exam/session?shiftId=shift-m3-1'] },
    )
    render(<RouterProvider router={router} />)

    expect(
      await screen.findByText('Hãy cho một ví dụ áp dụng phân vùng tương đương cho tuổi từ 18–60?'),
    ).toBeInTheDocument()
    expect(screen.queryByLabelText(/Nội dung câu trả lời phụ #1/i)).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Bắt đầu ghi âm' })).toBeEnabled()
  })

  it('reads question with courseName (not className), speed 0.96, warns via toast on TTS error, and stays silent on user cancellation', async () => {
    const warnSpy = vi.spyOn(toast, 'warning').mockImplementation(() => {})
    vi.mocked(isSpeechPlaybackCancellation).mockReturnValue(false)
    vi.mocked(playNaturalSpeech).mockResolvedValueOnce(undefined)

    renderInClassExam({
      courseCode: 'SWT301',
      courseName: 'Software Testing',
      className: 'SE1801-ClassLabel',
    })
    await screen.findByText(/Phân vùng tương đương là gì/i)

    // Bấm Đọc câu hỏi -> truyền courseName (không phải className) và tốc độ 0.96
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Đọc câu hỏi/i }))
    })
    await waitFor(() => {
      expect(getTtsVoiceForCourse).toHaveBeenCalledWith(
        'SWT301',
        'Software Testing',
        'Phân vùng tương đương là gì?',
      )
      expect(playNaturalSpeech).toHaveBeenCalledWith(
        'Phân vùng tương đương là gì?',
        'vi-VN-HoaiMyNeural',
        0.96,
      )
    })
    expect(warnSpy).not.toHaveBeenCalled()

    // Lỗi phát TTS thật -> hiện toast.warning nhẹ, không đổ lỗi chặn vào answerError
    vi.mocked(playNaturalSpeech).mockRejectedValueOnce(new Error('TTS network error'))
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Đọc câu hỏi/i }))
    })
    await waitFor(() => {
      expect(warnSpy).toHaveBeenCalledWith(
        expect.stringMatching(/Không thể phát giọng đọc câu hỏi/i),
      )
    })

    // Người dùng chủ động hủy đọc (cancellation) -> không hiện toast.warning
    warnSpy.mockClear()
    vi.mocked(isSpeechPlaybackCancellation).mockReturnValueOnce(true)
    vi.mocked(playNaturalSpeech).mockRejectedValueOnce(new Error('Cancelled'))
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Đọc câu hỏi/i }))
    })
    await waitFor(() => {
      expect(playNaturalSpeech).toHaveBeenCalledTimes(3)
    })
    expect(warnSpy).not.toHaveBeenCalled()
    warnSpy.mockRestore()
  })

  it('renders readable 4-to-9-line transcript textarea synced with MF-02 sizing', async () => {
    saveInClassExamDrafts('shift-m3-1', { drafts: { 'iq-1': 'Bản chép lời' }, questionIndex: 0 })
    renderInClassExam()
    await screen.findByText(/Phân vùng tương đương là gì/i)

    const textarea = screen.getByLabelText(
      /Nội dung trả lời để kiểm tra và chỉnh sửa/i,
    ) as HTMLTextAreaElement
    expect(textarea.rows).toBe(4)
    expect(textarea.className).toContain('min-h-[112px]')
    expect(textarea.className).toContain('text-[15px]')
    expect(textarea.className).toContain('leading-7')
    expect(textarea.className).toContain('resize-y')

    // Kiểm tra fitTranscriptTextarea giãn từ tối thiểu 4 dòng tới tối đa 9 dòng
    const computedSpy = vi.spyOn(window, 'getComputedStyle').mockReturnValue({
      lineHeight: '28px',
      paddingTop: '12px',
      paddingBottom: '12px',
    } as CSSStyleDeclaration)
    Object.defineProperty(textarea, 'scrollHeight', { configurable: true, value: 40 })
    fireEvent.change(textarea, { target: { value: 'Ngắn 1 dòng' } })
    expect(textarea.style.height).toBe('136px') // max(112, 28*4 + 24)
    expect(textarea.style.overflowY).toBe('hidden')

    Object.defineProperty(textarea, 'scrollHeight', { configurable: true, value: 500 })
    fireEvent.change(textarea, { target: { value: 'Nội dung rất dài vượt quá 9 dòng...' } })
    expect(textarea.style.height).toBe('276px') // 28*9 + 24
    expect(textarea.style.overflowY).toBe('auto')
    computedSpy.mockRestore()
  })

  it('prioritizes Câu tiếp / Gửi & Câu phụ as primary CTA and promotes Nộp bài only on last question or when all main questions are answered without pending follow-up', async () => {
    saveInClassExamDrafts('shift-m3-1', { drafts: { 'iq-1': 'Bản chép lời' }, questionIndex: 0 })
    renderInClassExam({ hasFollowUp: true, maxFollowUpQuestions: 1 })
    await screen.findByText(/Phân vùng tương đương là gì/i)

    const submitBtn = screen.getByRole('button', { name: /^Nộp bài$/i })
    // Câu 1/2 chưa trả lời hết -> Nộp bài phải là kiểu phụ (bg-white border)
    expect(submitBtn.className).toContain('bg-white')
    expect(submitBtn.className).toContain('border')
    expect(submitBtn.className).not.toContain('bg-[#1C4D8D]')

    // Nhập đáp án Câu 1/2 -> nút Gửi & Câu phụ nổi chính (bg-[#1C4D8D] text-white), Nộp bài vẫn phụ
    const textarea = screen.getByLabelText(
      /Nội dung trả lời để kiểm tra và chỉnh sửa/i,
    ) as HTMLTextAreaElement
    fireEvent.change(textarea, { target: { value: 'Đáp án câu 1' } })
    const nextActionBtn = screen.getByRole('button', { name: /Gửi & Câu phụ \(1\/1\)/i })
    expect(nextActionBtn.className).toContain('bg-[#1C4D8D]')
    expect(nextActionBtn.className).toContain('text-white')
    expect(submitBtn.className).toContain('bg-white')

    // Sang Câu 2/2 (câu cuối), chưa nhập đáp án -> không còn nút tiếp, Nộp bài nổi chính
    fireEvent.click(screen.getByRole('button', { name: 'Chuyển tới câu 2' }))
    await screen.findByText(/Khi nào cần thực hiện kiểm thử hồi quy/i)
    expect(screen.getByRole('button', { name: /^Nộp bài$/i }).className).toContain('bg-[#1C4D8D]')

    // Transcript từ STT của câu 2 mở thao tác Gửi & Câu phụ.
    mockRecorderState.stopRecording.mockResolvedValueOnce(new Blob([new Uint8Array(4096)], { type: 'audio/webm' }))
    vi.mocked(transcribeSpeech).mockResolvedValueOnce({
      transcript: 'Đáp án câu 2. Dùng khi phần mềm có thay đổi.',
      rawText: 'Đáp án câu 2. Dùng khi phần mềm có thay đổi.',
      confidenceScore: 0.9,
      provider: 'CloudflareWhisper',
      usedFallback: false,
    })
    fireEvent.click(screen.getByRole('button', { name: 'Bắt đầu ghi âm' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Dừng ghi âm' }))
    await screen.findByLabelText(/Nội dung trả lời để kiểm tra và chỉnh sửa/i)
    const lastFollowUpBtn = screen.getByRole('button', { name: /^Gửi & Câu phụ$/i })
    expect(lastFollowUpBtn.className).toContain('bg-[#1C4D8D]')
    expect(lastFollowUpBtn.className).toContain('text-white')
    expect(screen.getByRole('button', { name: /^Nộp bài$/i }).className).toContain('bg-white')

    // Ca không có câu phụ: quay về Câu 1 khi cả 2 câu đã có nội dung -> Nộp bài nổi chính
    cleanup()
    clearInClassExamSession()
    clearInClassExamDrafts('shift-m3-1')
    saveInClassExamDrafts('shift-m3-1', {
      drafts: { 'iq-1': 'Đáp án 1', 'iq-2': 'Đáp án 2' },
      questionIndex: 0,
    })
    renderInClassExam({ hasFollowUp: false, maxFollowUpQuestions: 0 })
    await screen.findByText(/Phân vùng tương đương là gì/i)
    const nextOnlyBtn = screen.getByRole('button', { name: /^Câu tiếp$/i })
    expect(nextOnlyBtn.className).toContain('bg-[#1C4D8D]')
    expect(nextOnlyBtn.className).toContain('text-white')
    expect(screen.getByRole('button', { name: /^Nộp bài$/i }).className).toContain('bg-[#1C4D8D]')
  })

  it('[P0-16 FE] keeps manual Nộp bài enabled at 00:00 and treats 409 DuplicateSubmission as already persisted while submitting remaining drafts', async () => {
    saveInClassExamDrafts('shift-m3-1', {
      drafts: { 'iq-1': 'Đáp án câu 1 đã nộp trước đó', 'iq-2': 'Đáp án câu 2 cần nộp bù' },
      questionIndex: 0,
    })
    // First auto-submit at 00:00 fails on finishStudentExam so student stays on screen at 00:00
    vi.mocked(inClassShiftService.submitStudentAnswer)
      .mockRejectedValueOnce({ status: 409, detail: 'DuplicateSubmission: câu trả lời đã tồn tại.' })
      .mockResolvedValue({
        submissionId: 'sub-q2',
        questionId: 'iq-2',
        status: 'SUBMITTED',
      } as never)
    vi.mocked(inClassShiftService.finishStudentExam)
      .mockRejectedValueOnce({ status: 503, detail: 'Mất kết nối tạm thời khi chốt bài.' })
      .mockResolvedValueOnce(undefined as never)

    renderInClassExam({
      hasFollowUp: false,
      maxFollowUpQuestions: 0,
      myRemainingSeconds: 0,
    })

    // Auto-submit runs at 00:00: q1 gets 409 duplicate (treated as persisted), q2 submits, finish fails with 503
    await waitFor(() => {
      expect(inClassShiftService.submitStudentAnswer).toHaveBeenCalledWith(
        'shift-m3-1',
        'iq-2',
        'Đáp án câu 2 cần nộp bù',
        expect.objectContaining({ isFollowUp: false }),
      )
    })
    await screen.findByText(/Mất kết nối tạm thời khi chốt bài/i)

    // Manual Nộp bài button MUST remain enabled even when secondsLeft === 0
    const manualSubmitBtn = screen.getByRole('button', { name: /^Nộp bài$/i })
    expect(manualSubmitBtn).toBeEnabled()
    fireEvent.click(manualSubmitBtn)
    const confirmDialog = await screen.findByRole('dialog', { name: /Xác nhận nộp bài/i })
    fireEvent.click(within(confirmDialog).getByRole('button', { name: /^Nộp bài$/i }))

    await waitFor(() => {
      expect(inClassShiftService.finishStudentExam).toHaveBeenCalledTimes(2)
    })
  })

  it('[P1-35] does not swallow POST /next-followup network error as DONE and allows retrying to load follow-up prompt', async () => {
    saveInClassExamDrafts('shift-m3-1', {
      drafts: { 'iq-1': 'Phân vùng tương đương chia miền đầu vào thành các lớp.' },
      questionIndex: 0,
    })
    vi.mocked(inClassShiftService.submitStudentAnswer).mockResolvedValueOnce({
      submissionId: 'sub-fu-parent-1',
      questionId: 'iq-1',
      status: 'SUBMITTED',
    } as never)
    vi.mocked(inClassShiftService.requestNextFollowUp)
      .mockRejectedValueOnce(new Error('Network Error'))
      .mockResolvedValueOnce({
        hasMoreFollowUp: true,
        followUpIndex: 1,
        maxFollowUpQuestions: 1,
        questionId: 'iq-1',
        parentSubmissionId: 'sub-fu-parent-1',
        followUpPrompt: 'Hãy nêu ví dụ phân vùng tương đương cho mật khẩu 8-20 ký tự?',
      })

    renderInClassExam({ hasFollowUp: true, maxFollowUpQuestions: 1 })
    await screen.findByText(/Phân vùng tương đương là gì/i)

    fireEvent.click(screen.getByRole('button', { name: /Gửi & Câu phụ \(1\/1\)/i }))

    // Must NOT advance to Question 2; must show retry follow-up CTA
    const retryBtn = await screen.findByRole('button', { name: /Thử tải lại câu hỏi phụ/i })
    expect(screen.getByText(/Phân vùng tương đương là gì/i)).toBeInTheDocument()

    fireEvent.click(retryBtn)
    expect(
      await screen.findByText('Hãy nêu ví dụ phân vùng tương đương cho mật khẩu 8-20 ký tự?'),
    ).toBeInTheDocument()
  })
})
