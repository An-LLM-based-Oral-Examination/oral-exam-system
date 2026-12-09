import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PracticeLiveSessionPage } from '../PracticeLiveSessionPage'
import { courseService } from '@/services/course.service'
import { practiceService } from '@/services/practice.service'
import type {
  GeminiLiveCallbacks,
  GeminiLiveSessionController,
  PreflightMicHandle,
} from '@/services/geminiLiveAudio'

vi.mock('@/hooks/useAuth', () => ({
  useAuth: () => ({
    user: {
      id: '00000000-0000-4000-8000-000000000002',
      fullName: 'Nguyễn Sinh Viên',
      email: 'sv@fpt.edu.vn',
      role: 'student',
    },
  }),
}))

vi.mock('@/services/course.service', () => ({
  courseService: {
    getEnrolledCourses: vi.fn(),
  },
}))

vi.mock('@/services/practice.service', () => ({
  practiceService: {
    getRuntimeConfig: vi.fn(),
    createLiveSessionToken: vi.fn(),
    completeLiveSession: vi.fn(),
    abortLiveSession: vi.fn(),
    sendLiveAbortKeepalive: vi.fn(),
  },
}))

const COURSE_ID = '11111111-1111-4111-8111-111111111111'
const SESSION_ID = '22222222-2222-4222-8222-222222222222'
const QUESTION_ID = '33333333-3333-4333-8333-333333333333'
const ANSWER_ID = '44444444-4444-4444-8444-444444444444'
const CRITERION_ID = '55555555-5555-4555-8555-555555555555'

interface FakeLiveHarness {
  controller: GeminiLiveSessionController
  callbacks: GeminiLiveCallbacks | null
  runPreflightMic: ReturnType<typeof vi.fn>
  connect: ReturnType<typeof vi.fn>
  dispose: ReturnType<typeof vi.fn>
  setPushToTalkMode: ReturnType<typeof vi.fn>
  setPushToTalkTalking: ReturnType<typeof vi.fn>
  nudgeExaminer: ReturnType<typeof vi.fn>
}

function createFakeControllerHarness(options?: {
  preflightError?: Error
}): FakeLiveHarness {
  const harness: FakeLiveHarness = {
    controller: null as unknown as GeminiLiveSessionController,
    callbacks: null,
    runPreflightMic: vi.fn(),
    connect: vi.fn(),
    dispose: vi.fn(),
    setPushToTalkMode: vi.fn(),
    setPushToTalkTalking: vi.fn(),
    nudgeExaminer: vi.fn().mockReturnValue(true),
  }

  harness.runPreflightMic.mockImplementation(async () => {
    if (options?.preflightError) {
      throw options.preflightError
    }
    const handle: PreflightMicHandle = {
      audioContext: { state: 'running', close: vi.fn().mockResolvedValue(undefined) } as unknown as AudioContext,
      stream: {} as MediaStream,
      workletNode: {} as AudioWorkletNode,
      sourceNode: {} as MediaStreamAudioSourceNode,
      silentGainNode: {} as GainNode,
      deviceLabel: 'Headset Test Mic',
      setOnLevel: vi.fn(),
      setOnPcmChunk: vi.fn(),
      setOnTrackEnded: vi.fn(),
      setMuted: vi.fn(),
      dispose: vi.fn(),
    }
    return handle
  })

  harness.connect.mockImplementation(async (params: { callbacks: GeminiLiveCallbacks }) => {
    harness.callbacks = params.callbacks
    params.callbacks.onOpen?.()
  })

  harness.controller = {
    runPreflightMic: harness.runPreflightMic,
    connect: harness.connect,
    flushPendingTranscripts: vi.fn(),
    setPushToTalkMode: harness.setPushToTalkMode,
    setPushToTalkTalking: harness.setPushToTalkTalking,
    nudgeExaminer: harness.nudgeExaminer,
    replacePreflightMic: vi.fn(),
    closeWebSocket: vi.fn(),
    dispose: harness.dispose,
  } as unknown as GeminiLiveSessionController

  return harness
}

function stubBrowserAudioSupport(supported = true) {
  Object.defineProperty(window, 'isSecureContext', { value: supported, configurable: true })
  Object.defineProperty(navigator, 'mediaDevices', {
    value: supported ? { getUserMedia: vi.fn() } : undefined,
    configurable: true,
  })
  if (supported) {
    class MockAudioContext {
      state = 'running'
      resume = vi.fn().mockResolvedValue(undefined)
      close = vi.fn().mockResolvedValue(undefined)
    }
    vi.stubGlobal('AudioContext', MockAudioContext)
    vi.stubGlobal('AudioWorkletNode', class MockAudioWorkletNode {})
  } else {
    vi.stubGlobal('AudioWorkletNode', undefined)
  }
}

const TOKEN_RESPONSE = {
  sessionId: SESSION_ID,
  questionId: QUESTION_ID,
  questionTitle: 'Dependency Injection trong .NET 8',
  questionContent: 'Giải thích sự khác nhau giữa Scoped, Transient và Singleton trong ASP.NET Core.',
  cloCode: 'CLO2',
  courseCode: 'PRN231',
  persona: 'se_tech_lead' as const,
  ephemeralToken: 'auth_tokens/ephemeral-live-123',
  model: 'gemini-3.8-live',
  expiresAtUtc: '2026-12-10T03:05:00Z',
  maxDurationSeconds: 300,
  idleTimeoutSeconds: 45,
  maxOffTopicStrikes: 2,
  remainingSessionsTodayForCourse: 2,
}

const COMPLETE_RESPONSE = {
  sessionId: SESSION_ID,
  answerId: ANSWER_ID,
  score: 8.5,
  confidenceScore: 0.92,
  feedback: 'Trình bày rõ ràng vòng đời service và đưa được ví dụ thực tế với DbContext.',
  isSuspicious: false,
  suspiciousReason: null,
  terminationReason: 'completed_by_student' as const,
  offTopicStrikes: 0,
  durationSeconds: 75,
  details: [
    {
      criterionId: CRITERION_ID,
      criterionName: 'Phân biệt đúng 3 vòng đời DI',
      score: 8.5,
      maxScore: 10,
      comment: 'Nêu đúng phạm vi HTTP request của Scoped.',
    },
  ],
}

function renderLivePage(harness: FakeLiveHarness, path = `/practice/live?courseId=${COURSE_ID}`) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route
          path="/practice/live"
          element={<PracticeLiveSessionPage createLiveController={() => harness.controller} />}
        />
        <Route path="/practice" element={<div data-testid="classic-practice-page">Classic MF-01</div>} />
      </Routes>
    </MemoryRouter>,
  )
}

async function enterActiveInterview(harness: FakeLiveHarness) {
  renderLivePage(harness)
  const preflightBtn = await screen.findByRole('button', { name: /Kiểm tra micro & chuẩn bị/i })
  fireEvent.click(preflightBtn)

  const checkbox = await screen.findByRole('checkbox', { name: /tai nghe/i })
  fireEvent.click(checkbox)

  const startBtn = screen.getByRole('button', { name: /Bắt đầu phỏng vấn ngay/i })
  fireEvent.click(startBtn)

  await screen.findByText('Phụ đề hội thoại trực tiếp')
}

describe('PracticeLiveSessionPage — 9-State Deterministic Lifecycle', () => {
  beforeEach(() => {
    sessionStorage.clear()
    stubBrowserAudioSupport(true)

    vi.mocked(courseService.getEnrolledCourses).mockResolvedValue([
      {
        id: COURSE_ID,
        code: 'PRN231',
        name: 'Building Cross-Platform Back-End Application With .NET',
        credits: 3,
        transcriptBufferSeconds: 60,
        maxFollowUpQuestions: 2,
        hasFollowUp: true,
        examInputMode: 'VoiceWithTranscriptEdit',
        isActive: true,
      },
    ])
    vi.mocked(practiceService.getRuntimeConfig).mockResolvedValue({
      minMixedPracticeQuestions: 3,
      maxMixedPracticeQuestions: 10,
      maxPracticeQuestionsPerSession: 10,
      maxPracticeFollowUpQuestions: 2,
      sessionInactivityTimeoutMinutes: 5,
      transcriptBufferSeconds: 60,
      courseId: COURSE_ID,
      liveEnabled: true,
      liveMaxSessionsPerCoursePerDay: 3,
      liveRemainingSessionsTodayForCourse: 3,
      liveMaxDurationSeconds: 300,
      liveIdleTimeoutSeconds: 45,
      liveMaxOffTopicStrikes: 2,
    })
    vi.mocked(practiceService.createLiveSessionToken).mockResolvedValue(TOKEN_RESPONSE)
    vi.mocked(practiceService.completeLiveSession).mockResolvedValue(COMPLETE_RESPONSE)
    vi.mocked(practiceService.abortLiveSession).mockResolvedValue({
      sessionId: SESSION_ID,
      status: 'abandoned',
      quotaRefunded: true,
      remainingSessionsTodayForCourse: 3,
    })
  })

  afterEach(() => {
    cleanup()
    vi.clearAllMocks()
    vi.unstubAllGlobals()
  })

  it('1. Pre-Flight mic denial NEVER calls /live-sessions/token (0 quota burned) and offers fallback', async () => {
    const deniedErr = new Error('Permission denied')
    deniedErr.name = 'NotAllowedError'
    const harness = createFakeControllerHarness({ preflightError: deniedErr })

    renderLivePage(harness)
    const preflightBtn = await screen.findByRole('button', { name: /Kiểm tra micro & chuẩn bị/i })
    fireEvent.click(preflightBtn)

    expect(await screen.findByText(/Chưa thể mở micro/i)).toBeInTheDocument()
    expect(screen.getByText(/Lượt luyện tập trong ngày KHÔNG bị trừ/i)).toBeInTheDocument()
    expect(practiceService.createLiveSessionToken).not.toHaveBeenCalled()
    expect(screen.getByRole('link', { name: /Chuyển sang Luyện tập từng câu/i })).toHaveAttribute(
      'href',
      `/practice?course=${COURSE_ID}`,
    )
  })

  it('2. Happy path: Pre-Flight -> /token -> live subtitles -> /complete -> Rubric Scorecard with collapsible transcript', async () => {
    const harness = createFakeControllerHarness()
    await enterActiveInterview(harness)

    expect(practiceService.createLiveSessionToken).toHaveBeenCalledWith({
      courseId: COURSE_ID,
      persona: 'se_tech_lead',
    })

    act(() => {
      harness.callbacks?.onTurnCommitted?.({
        role: 'examiner',
        text: 'Em hãy phân biệt Scoped và Singleton trong ASP.NET Core.',
        timestampMs: 1_000,
      })
      harness.callbacks?.onTurnCommitted?.({
        role: 'student',
        text: 'Scoped tạo một instance cho mỗi HTTP request còn Singleton dùng chung toàn ứng dụng.',
        timestampMs: 8_000,
      })
    })

    expect(
      screen.getByText(/Scoped tạo một instance cho mỗi HTTP request/i),
    ).toBeInTheDocument()

    // Verify ephemeralToken is NEVER written to sessionStorage
    const serializedStorage = Object.values(sessionStorage).join(' ')
    expect(serializedStorage).not.toContain(TOKEN_RESPONSE.ephemeralToken)

    fireEvent.click(screen.getByRole('button', { name: /Kết thúc & Chấm điểm/i }))

    await waitFor(() => {
      expect(practiceService.completeLiveSession).toHaveBeenCalledWith(
        SESSION_ID,
        expect.objectContaining({
          terminationReason: 'completed_by_student',
          offTopicStrikes: 0,
          turns: expect.arrayContaining([
            expect.objectContaining({ role: 'examiner' }),
            expect.objectContaining({ role: 'student' }),
          ]),
        }),
      )
    })

    expect(await screen.findByText('Kết quả phỏng vấn trực tiếp')).toBeInTheDocument()
    expect(screen.getByText('8.50')).toBeInTheDocument()
    expect(screen.getByText('Phân biệt đúng 3 vòng đời DI')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: /Xem lại hội thoại 2 chiều/i }))
    expect(
      screen.getByText(/Scoped tạo một instance cho mỗi HTTP request/i),
    ).toBeInTheDocument()
  })

  it('3. OFF_TOPIC_WARNING Strike 1 displays warning banner, Strike 2 auto-closes WS and calls /complete(off_topic_terminated)', async () => {
    const harness = createFakeControllerHarness()
    await enterActiveInterview(harness)

    act(() => {
      harness.callbacks?.onGuardEvent?.({
        callId: 'c1',
        eventType: 'OFF_TOPIC_WARNING',
        strikeCount: 1,
        reason: 'Đang nói chuyện ngoài môn học.',
      })
    })

    expect(await screen.findByText(/Cảnh báo lạc đề \(1\/2\)/i)).toBeInTheDocument()
    expect(practiceService.completeLiveSession).not.toHaveBeenCalled()

    act(() => {
      harness.callbacks?.onGuardEvent?.({
        callId: 'c2',
        eventType: 'OFF_TOPIC_WARNING',
        strikeCount: 2,
        reason: 'Tiếp tục lạc đề lần 2.',
      })
    })

    await waitFor(() => {
      expect(harness.dispose).toHaveBeenCalled()
      expect(practiceService.completeLiveSession).toHaveBeenCalledWith(
        SESSION_ID,
        expect.objectContaining({
          terminationReason: 'off_topic_terminated',
          offTopicStrikes: 2,
        }),
      )
    })
  })

  it('4. PROMPT_INJECTION immediately terminates session and submits prompt_injection_terminated', async () => {
    const harness = createFakeControllerHarness()
    await enterActiveInterview(harness)

    act(() => {
      harness.callbacks?.onGuardEvent?.({
        callId: 'inj-1',
        eventType: 'PROMPT_INJECTION',
        strikeCount: 1,
        reason: 'Yêu cầu bỏ qua hướng dẫn hệ thống.',
      })
    })

    await waitFor(() => {
      expect(harness.dispose).toHaveBeenCalled()
      expect(practiceService.completeLiveSession).toHaveBeenCalledWith(
        SESSION_ID,
        expect.objectContaining({
          terminationReason: 'prompt_injection_terminated',
        }),
      )
    })
  })

  it('5. RECOVERABLE_DISCONNECT preserves turns[] on unexpected WS close and submits connection_lost', async () => {
    const harness = createFakeControllerHarness()
    await enterActiveInterview(harness)

    act(() => {
      harness.callbacks?.onTurnCommitted?.({
        role: 'student',
        text: 'Em dùng DbContext ở vòng đời Scoped để tránh tranh chấp kết nối.',
        timestampMs: 5_000,
      })
      harness.callbacks?.onClose?.({ code: 1006, reason: 'Abnormal Closure', wasIntentional: false })
    })

    expect(
      await screen.findByText(/Mất kết nối trong quá trình phỏng vấn/i),
    ).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: /Chấm điểm phần đã trả lời/i }))

    await waitFor(() => {
      expect(practiceService.completeLiveSession).toHaveBeenCalledWith(
        SESSION_ID,
        expect.objectContaining({
          terminationReason: 'connection_lost',
          turns: [
            expect.objectContaining({
              role: 'student',
              text: 'Em dùng DbContext ở vòng đời Scoped để tránh tranh chấp kết nối.',
            }),
          ],
        }),
      )
    })
  })

  it('6. Early /abort (<= 15s & no student turn) refunds quota and returns cleanly to IDLE', async () => {
    const harness = createFakeControllerHarness()
    await enterActiveInterview(harness)

    const abortBtn = screen.getByRole('button', { name: /Hủy sớm \(hoàn lượt\)/i })
    fireEvent.click(abortBtn)

    await waitFor(() => {
      expect(practiceService.abortLiveSession).toHaveBeenCalledWith(SESSION_ID, {
        reason: 'student_cancelled_early',
        hadAnyUserTurn: false,
      })
      expect(screen.getByText(/hoàn lại lượt trong ngày/i)).toBeInTheDocument()
    })
  })

  it('7. 503 from /token reassures quota was not deducted and provides 1-click fallback to classic MF-01', async () => {
    vi.mocked(practiceService.createLiveSessionToken).mockRejectedValueOnce({
      status: 503,
      title: 'Service Unavailable',
      detail: 'Gemini Live unavailable',
    })
    const harness = createFakeControllerHarness()
    renderLivePage(harness)

    fireEvent.click(await screen.findByRole('button', { name: /Kiểm tra micro & chuẩn bị/i }))
    fireEvent.click(await screen.findByRole('checkbox', { name: /tai nghe/i }))
    fireEvent.click(screen.getByRole('button', { name: /Bắt đầu phỏng vấn ngay/i }))

    expect(
      await screen.findByRole('heading', { name: /Phỏng vấn trực tiếp tạm thời gián đoạn/i }),
    ).toBeInTheDocument()
    expect(screen.getByText(/Lượt luyện tập trong ngày KHÔNG bị trừ/i)).toBeInTheDocument()

    fireEvent.click(screen.getByRole('link', { name: /Chuyển sang Luyện tập từng câu/i }))
    expect(await screen.findByTestId('classic-practice-page')).toBeInTheDocument()
  })

  it('8. /complete network failure preserves turns[] and succeeds on retry click', async () => {
    vi.mocked(practiceService.completeLiveSession)
      .mockRejectedValueOnce({ status: 504, detail: 'Gateway timeout' })
      .mockResolvedValueOnce(COMPLETE_RESPONSE)

    const harness = createFakeControllerHarness()
    await enterActiveInterview(harness)

    act(() => {
      harness.callbacks?.onTurnCommitted?.({
        role: 'student',
        text: 'Transient tạo mới mỗi lần inject.',
        timestampMs: 4_000,
      })
    })

    fireEvent.click(screen.getByRole('button', { name: /Kết thúc & Chấm điểm/i }))

    expect(await screen.findByText(/Chưa thể gửi bài chấm điểm/i)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /Thử nộp lại/i }))

    expect(await screen.findByText('Kết quả phỏng vấn trực tiếp')).toBeInTheDocument()
    expect(practiceService.completeLiveSession).toHaveBeenCalledTimes(2)
  })

  it('9. WS connect failure immediately after /token calls abortLiveSession(ws_connect_failed) to refund quota', async () => {
    const harness = createFakeControllerHarness()
    harness.connect.mockRejectedValueOnce(new Error('WebSocket handshake rejected'))

    renderLivePage(harness)
    fireEvent.click(await screen.findByRole('button', { name: /Kiểm tra micro & chuẩn bị/i }))
    fireEvent.click(await screen.findByRole('checkbox', { name: /tai nghe/i }))
    fireEvent.click(screen.getByRole('button', { name: /Bắt đầu phỏng vấn ngay/i }))

    expect(
      await screen.findByRole('heading', { name: /Không thể kết nối phòng phỏng vấn trực tiếp/i }),
    ).toBeInTheDocument()
    expect(screen.getByText(/Lượt luyện tập trong ngày KHÔNG bị trừ/i)).toBeInTheDocument()
    expect(practiceService.abortLiveSession).toHaveBeenCalledWith(SESSION_ID, {
      reason: 'ws_connect_failed',
      hadAnyUserTurn: false,
    })
  })

  it('10. SPA unmount and pagehide during INTERVIEWING fire sendLiveAbortKeepalive exactly once', async () => {
    const harness = createFakeControllerHarness()
    const { unmount } = renderLivePage(harness)

    fireEvent.click(await screen.findByRole('button', { name: /Kiểm tra micro & chuẩn bị/i }))
    fireEvent.click(await screen.findByRole('checkbox', { name: /tai nghe/i }))
    fireEvent.click(screen.getByRole('button', { name: /Bắt đầu phỏng vấn ngay/i }))
    await screen.findByText('Phụ đề hội thoại trực tiếp')

    // Trigger pagehide then SPA unmount -> keepalive abort fires once only
    act(() => {
      window.dispatchEvent(new Event('pagehide'))
    })
    unmount()

    expect(practiceService.sendLiveAbortKeepalive).toHaveBeenCalledTimes(1)
    expect(practiceService.sendLiveAbortKeepalive).toHaveBeenCalledWith(SESSION_ID, {
      reason: 'page_unload',
      hadAnyUserTurn: false,
    })

    // Fresh mount: SPA unmount alone (no pagehide) still calls sendLiveAbortKeepalive
    vi.mocked(practiceService.sendLiveAbortKeepalive).mockClear()
    const harness2 = createFakeControllerHarness()
    const { unmount: unmount2 } = renderLivePage(harness2)

    fireEvent.click(await screen.findByRole('button', { name: /Kiểm tra micro & chuẩn bị/i }))
    fireEvent.click(await screen.findByRole('checkbox', { name: /tai nghe/i }))
    fireEvent.click(screen.getByRole('button', { name: /Bắt đầu phỏng vấn ngay/i }))
    await screen.findByText('Phụ đề hội thoại trực tiếp')

    unmount2()
    expect(practiceService.sendLiveAbortKeepalive).toHaveBeenCalledTimes(1)
    expect(practiceService.sendLiveAbortKeepalive).toHaveBeenCalledWith(SESSION_ID, {
      reason: 'spa_navigation',
      hadAnyUserTurn: false,
    })
  })

  it('11. Deterministic timers auto-finalize on idle_timeout and time_limit_reached', async () => {
    vi.useFakeTimers()
    try {
      // Sub-case A: idle_timeout (idleTimeoutSeconds = 20, maxDurationSeconds = 300)
      vi.mocked(practiceService.createLiveSessionToken).mockResolvedValueOnce({
        ...TOKEN_RESPONSE,
        maxDurationSeconds: 300,
        idleTimeoutSeconds: 20,
      })
      const harnessA = createFakeControllerHarness()
      const { unmount: unmountA } = renderLivePage(harnessA)

      await act(async () => {
        await vi.advanceTimersByTimeAsync(20)
      })
      fireEvent.click(screen.getByRole('button', { name: /Kiểm tra micro & chuẩn bị/i }))
      await act(async () => {
        await vi.advanceTimersByTimeAsync(20)
      })
      fireEvent.click(screen.getByRole('checkbox', { name: /tai nghe/i }))
      fireEvent.click(screen.getByRole('button', { name: /Bắt đầu phỏng vấn ngay/i }))
      await act(async () => {
        await vi.advanceTimersByTimeAsync(20)
      })
      expect(screen.getByText('Phụ đề hội thoại trực tiếp')).toBeInTheDocument()

      await act(async () => {
        await vi.advanceTimersByTimeAsync(21_000)
      })
      expect(practiceService.completeLiveSession).toHaveBeenCalledWith(
        SESSION_ID,
        expect.objectContaining({ terminationReason: 'idle_timeout' }),
      )
      unmountA()

      // Sub-case B: time_limit_reached (maxDurationSeconds = 12, idleTimeoutSeconds = 60)
      vi.mocked(practiceService.completeLiveSession).mockClear()
      vi.mocked(practiceService.createLiveSessionToken).mockResolvedValueOnce({
        ...TOKEN_RESPONSE,
        maxDurationSeconds: 12,
        idleTimeoutSeconds: 60,
      })
      const harnessB = createFakeControllerHarness()
      renderLivePage(harnessB)

      await act(async () => {
        await vi.advanceTimersByTimeAsync(20)
      })
      fireEvent.click(screen.getByRole('button', { name: /Kiểm tra micro & chuẩn bị/i }))
      await act(async () => {
        await vi.advanceTimersByTimeAsync(20)
      })
      fireEvent.click(screen.getByRole('checkbox', { name: /tai nghe/i }))
      fireEvent.click(screen.getByRole('button', { name: /Bắt đầu phỏng vấn ngay/i }))
      await act(async () => {
        await vi.advanceTimersByTimeAsync(20)
      })

      await act(async () => {
        await vi.advanceTimersByTimeAsync(13_000)
      })
      expect(practiceService.completeLiveSession).toHaveBeenCalledWith(
        SESSION_ID,
        expect.objectContaining({ terminationReason: 'time_limit_reached' }),
      )
    } finally {
      vi.useRealTimers()
    }
  })
})
