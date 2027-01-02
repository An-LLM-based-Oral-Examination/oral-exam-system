import { ToastHost } from '@/components/common/toast'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PracticeLiveSessionPage } from '../PracticeLiveSessionPage'
import { courseService } from '@/services/course.service'
import { practiceService } from '@/services/practice.service'
import { saveLiveDraft } from '@/utils/livePracticeStorage'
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
  courseCode: 'PRN231',
  courseName: 'Building Cross-Platform Back-End Application With .NET',
  isEnglishCourse: false,
  activeClosCount: 4,
  questionId: null,
  questionTitle: null,
  questionContent: null,
  cloCode: null,
  persona: null,
  ephemeralToken: 'auth_tokens/ephemeral-live-123',
  model: 'gemini-3.8-live',
  expiresAtUtc: '2026-12-10T03:05:00Z',
  maxDurationSeconds: 300,
  idleTimeoutSeconds: 45,
  maxOffTopicStrikes: 2,
  remainingSessionsTodayForCourse: 2,
}

const SUMMARY_TEXT = [
  'Các nội dung đã trao đổi:',
  '- Đã thảo luận về vòng đời Scoped, Transient và Singleton trong ASP.NET Core.',
  '',
  'Điểm mạnh:',
  '- Nêu rõ phạm vi HTTP request của Scoped và ví dụ thực tế với DbContext.',
  '',
  'Điểm cần ôn thêm:',
  '- Phân tích kỹ rủi ro Captive Dependency khi inject Scoped vào Singleton.',
  '',
  'Gợi ý bước tiếp theo:',
  '- Thử cấu hình một service Scoped dùng chung với IServiceScopeFactory trong BackgroundService.',
].join('\n')

const COMPLETE_RESPONSE = {
  sessionId: SESSION_ID,
  summaryText: SUMMARY_TEXT,
  terminationReason: 'completed_by_student' as const,
  offTopicStrikes: 0,
  durationSeconds: 75,
  isSuspicious: false,
  suspiciousReason: null,
  answerId: null,
  score: null,
  confidenceScore: null,
  feedback: SUMMARY_TEXT,
  details: [],
}

function renderLivePage(harness: FakeLiveHarness, path = `/practice/live?courseId=${COURSE_ID}`) {
  const router = createMemoryRouter(
    [
      {
        path: '/practice/live',
        element: <PracticeLiveSessionPage createLiveController={() => harness.controller} />,
      },
      {
        path: '/practice',
        element: <div data-testid="classic-practice-page">Classic MF-01</div>,
      },
    ],
    { initialEntries: [path] },
  )
  return render(<><ToastHost /><RouterProvider router={router} /></>)
}

async function enterActiveDiscussion(harness: FakeLiveHarness) {
  renderLivePage(harness)
  const preflightBtn = await screen.findByRole('button', { name: /Kiểm tra micro & vào trò chuyện/i })
  fireEvent.click(preflightBtn)

  const checkbox = await screen.findByRole('checkbox', { name: /tai nghe/i })
  fireEvent.click(checkbox)

  const startBtn = screen.getByRole('button', { name: /Bắt đầu trò chuyện ngay/i })
  fireEvent.click(startBtn)

  await screen.findByText('Trò chuyện trực tiếp bằng giọng nói')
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

  it('1. IDLE lobby has course picker only (no persona/difficulty) and Pre-Flight mic denial NEVER calls /token', async () => {
    const deniedErr = new Error('Permission denied')
    deniedErr.name = 'NotAllowedError'
    const harness = createFakeControllerHarness({ preflightError: deniedErr })

    renderLivePage(harness)
    const preflightBtn = await screen.findByRole('button', { name: /Kiểm tra micro & vào trò chuyện/i })

    expect(screen.queryByRole('radio')).not.toBeInTheDocument()
    expect(document.querySelector('#live-difficulty-select')).toBeNull()
    expect(screen.getByText('Không tính điểm số', { exact: true })).toBeInTheDocument()

    fireEvent.click(preflightBtn)

    expect(await screen.findByText(/Chưa thể mở micro/i)).toBeInTheDocument()
    expect(screen.getByText(/Lượt trò chuyện trong ngày KHÔNG bị trừ/i)).toBeInTheDocument()
    expect(practiceService.createLiveSessionToken).not.toHaveBeenCalled()
    expect(screen.getByRole('link', { name: /Chuyển sang Luyện tập từng câu/i })).toHaveAttribute(
      'href',
      `/practice?course=${COURSE_ID}`,
    )
  })

  it('2. Happy path: Pre-Flight -> /token({ courseId }) -> subject scope discussion -> /complete -> 4-point Study Summary (no 0-10 score/Rubric)', async () => {
    const harness = createFakeControllerHarness()
    await enterActiveDiscussion(harness)

    expect(practiceService.createLiveSessionToken).toHaveBeenCalledWith({
      courseId: COURSE_ID,
    })
    expect(screen.getByText('Phạm vi môn học đang trò chuyện')).toBeInTheDocument()
    expect(screen.queryByText(/Câu hỏi chính/i)).not.toBeInTheDocument()

    act(() => {
      harness.callbacks?.onTurnCommitted?.({
        role: 'examiner',
        text: 'Chào bạn, hôm nay mình cùng ôn phần nào của PRN231 nhỉ?',
        timestampMs: 1_000,
      })
      harness.callbacks?.onTurnCommitted?.({
        role: 'student',
        text: 'Em muốn hỏi sự khác nhau giữa Scoped và Singleton với DbContext ạ.',
        timestampMs: 8_000,
      })
    })

    expect(screen.getByTestId('live-voice-stage')).toBeInTheDocument()
    expect(screen.getByText('2 lượt đã ghi nhận')).toBeInTheDocument()
    // Không hiển thị văn bản hội thoại trực tiếp trong lúc đang nói chuyện
    expect(
      screen.queryByText(/Em muốn hỏi sự khác nhau giữa Scoped và Singleton với DbContext ạ/i),
    ).not.toBeInTheDocument()

    // Verify ephemeralToken is NEVER written to sessionStorage
    const serializedStorage = Object.values(sessionStorage).join(' ')
    expect(serializedStorage).not.toContain(TOKEN_RESPONSE.ephemeralToken)

    fireEvent.click(screen.getByRole('button', { name: /Kết thúc & Tổng kết buổi học/i }))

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

    expect(await screen.findByText(/Tổng kết buổi trò chuyện · Trợ giảng AI Live/i)).toBeInTheDocument()
    expect(screen.getByText('Bản tổng kết buổi học')).toBeInTheDocument()
    expect(screen.getByText(/Đã thảo luận về vòng đời Scoped/i)).toBeInTheDocument()
    expect(screen.getByText('Đã tổng kết')).toBeInTheDocument()
    expect(screen.queryByText(/Chi tiết theo tiêu chí Rubric/i)).not.toBeInTheDocument()
    expect(screen.queryByText(/\/10/)).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: /Xem lại hội thoại 2 chiều/i }))
    expect(
      screen.getByText(/Em muốn hỏi sự khác nhau giữa Scoped và Singleton với DbContext ạ/i),
    ).toBeInTheDocument()
  })

  it('3. OFF_TOPIC_WARNING Strike 1 displays warning banner, Strike 2 auto-closes WS and calls /complete(off_topic_terminated)', async () => {
    const harness = createFakeControllerHarness()
    await enterActiveDiscussion(harness)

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

  it('4. PROMPT_INJECTION immediately terminates session, submits prompt_injection_terminated, and shows warning summary card', async () => {
    vi.mocked(practiceService.completeLiveSession).mockResolvedValueOnce({
      ...COMPLETE_RESPONSE,
      summaryText: 'Phiên trò chuyện đã bị dừng ngay do phát hiện nội dung can thiệp chỉ thị hệ thống.',
      isSuspicious: true,
      suspiciousReason: 'Phát hiện Prompt Injection.',
      terminationReason: 'prompt_injection_terminated',
    })
    const harness = createFakeControllerHarness()
    await enterActiveDiscussion(harness)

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

    expect(await screen.findByText('Thông báo kết thúc phiên')).toBeInTheDocument()
    expect(screen.queryByText('Bản tổng kết buổi học')).not.toBeInTheDocument()
  })

  it('5. RECOVERABLE_DISCONNECT preserves turns[] on unexpected WS close and submits connection_lost', async () => {
    const harness = createFakeControllerHarness()
    await enterActiveDiscussion(harness)

    act(() => {
      harness.callbacks?.onTurnCommitted?.({
        role: 'student',
        text: 'Em dùng DbContext ở vòng đời Scoped để tránh tranh chấp kết nối.',
        timestampMs: 5_000,
      })
      harness.callbacks?.onClose?.({ code: 1006, reason: 'Abnormal Closure', wasIntentional: false })
    })

    expect(
      await screen.findByText(/Mất kết nối trong quá trình trò chuyện/i),
    ).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: /Tạo tổng kết phần đã trao đổi/i }))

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
    await enterActiveDiscussion(harness)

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

    fireEvent.click(await screen.findByRole('button', { name: /Kiểm tra micro & vào trò chuyện/i }))
    fireEvent.click(await screen.findByRole('checkbox', { name: /tai nghe/i }))
    fireEvent.click(screen.getByRole('button', { name: /Bắt đầu trò chuyện ngay/i }))

    expect(
      await screen.findByRole('heading', { name: /Trợ giảng AI Live tạm thời gián đoạn/i }),
    ).toBeInTheDocument()
    expect(screen.getByText(/Lượt trò chuyện trong ngày KHÔNG bị trừ/i)).toBeInTheDocument()

    fireEvent.click(screen.getByRole('link', { name: /Chuyển sang Luyện tập từng câu/i }))
    expect(await screen.findByTestId('classic-practice-page')).toBeInTheDocument()
  })

  it('8. /complete network failure preserves turns[] and succeeds on retry click', async () => {
    vi.mocked(practiceService.completeLiveSession)
      .mockRejectedValueOnce({ status: 504, detail: 'Gateway timeout' })
      .mockResolvedValueOnce(COMPLETE_RESPONSE)

    const harness = createFakeControllerHarness()
    await enterActiveDiscussion(harness)

    act(() => {
      harness.callbacks?.onTurnCommitted?.({
        role: 'student',
        text: 'Transient tạo mới mỗi lần inject.',
        timestampMs: 4_000,
      })
    })

    fireEvent.click(screen.getByRole('button', { name: /Kết thúc & Tổng kết buổi học/i }))

    expect(await screen.findByText(/Chưa thể lưu bản tổng kết buổi học/i)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /Thử lưu lại/i }))

    expect(await screen.findByText(/Tổng kết buổi trò chuyện · Trợ giảng AI Live/i)).toBeInTheDocument()
    expect(practiceService.completeLiveSession).toHaveBeenCalledTimes(2)
  })

  it('9. WS connect failure immediately after /token calls abortLiveSession(ws_connect_failed) to refund quota', async () => {
    const harness = createFakeControllerHarness()
    harness.connect.mockRejectedValueOnce(new Error('WebSocket handshake rejected'))

    renderLivePage(harness)
    fireEvent.click(await screen.findByRole('button', { name: /Kiểm tra micro & vào trò chuyện/i }))
    fireEvent.click(await screen.findByRole('checkbox', { name: /tai nghe/i }))
    fireEvent.click(screen.getByRole('button', { name: /Bắt đầu trò chuyện ngay/i }))

    expect(
      await screen.findByRole('heading', { name: /Không thể kết nối phòng Trợ giảng AI Live/i }),
    ).toBeInTheDocument()
    expect(screen.getByText(/Lượt trò chuyện trong ngày KHÔNG bị trừ/i)).toBeInTheDocument()
    expect(practiceService.abortLiveSession).toHaveBeenCalledWith(SESSION_ID, {
      reason: 'ws_connect_failed',
      hadAnyUserTurn: false,
    })
  })

  it('10. SPA unmount and pagehide during DISCUSSING fire sendLiveAbortKeepalive exactly once', async () => {
    const harness = createFakeControllerHarness()
    const { unmount } = renderLivePage(harness)

    fireEvent.click(await screen.findByRole('button', { name: /Kiểm tra micro & vào trò chuyện/i }))
    fireEvent.click(await screen.findByRole('checkbox', { name: /tai nghe/i }))
    fireEvent.click(screen.getByRole('button', { name: /Bắt đầu trò chuyện ngay/i }))
    await screen.findByText('Trò chuyện trực tiếp bằng giọng nói')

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

    fireEvent.click(await screen.findByRole('button', { name: /Kiểm tra micro & vào trò chuyện/i }))
    fireEvent.click(await screen.findByRole('checkbox', { name: /tai nghe/i }))
    fireEvent.click(screen.getByRole('button', { name: /Bắt đầu trò chuyện ngay/i }))
    await screen.findByText('Trò chuyện trực tiếp bằng giọng nói')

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
      fireEvent.click(screen.getByRole('button', { name: /Kiểm tra micro & vào trò chuyện/i }))
      await act(async () => {
        await vi.advanceTimersByTimeAsync(20)
      })
      fireEvent.click(screen.getByRole('checkbox', { name: /tai nghe/i }))
      fireEvent.click(screen.getByRole('button', { name: /Bắt đầu trò chuyện ngay/i }))
      await act(async () => {
        await vi.advanceTimersByTimeAsync(20)
      })
      expect(screen.getByText('Trò chuyện trực tiếp bằng giọng nói')).toBeInTheDocument()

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
      fireEvent.click(screen.getByRole('button', { name: /Kiểm tra micro & vào trò chuyện/i }))
      await act(async () => {
        await vi.advanceTimersByTimeAsync(20)
      })
      fireEvent.click(screen.getByRole('checkbox', { name: /tai nghe/i }))
      fireEvent.click(screen.getByRole('button', { name: /Bắt đầu trò chuyện ngay/i }))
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

  it('12. Clears draft on pagehide & 409 conflict, preserves retry + abort on 422, and refunds quota if connect throws after onOpen', async () => {
    // Sub-case A: pagehide clears sessionStorage draft so reload never gets trapped in 409 loop
    const harnessA = createFakeControllerHarness()
    const { unmount: unmountA } = renderLivePage(harnessA)
    fireEvent.click(await screen.findByRole('button', { name: /Kiểm tra micro & vào trò chuyện/i }))
    fireEvent.click(await screen.findByRole('checkbox', { name: /tai nghe/i }))
    fireEvent.click(screen.getByRole('button', { name: /Bắt đầu trò chuyện ngay/i }))
    await screen.findByText('Trò chuyện trực tiếp bằng giọng nói')

    act(() => {
      harnessA.callbacks?.onTurnCommitted?.({
        role: 'student',
        text: 'Em muốn ôn về Dependency Injection.',
        timestampMs: 2_000,
      })
    })
    expect(Object.keys(sessionStorage).some((k) => k.includes(SESSION_ID))).toBe(true)

    act(() => {
      window.dispatchEvent(new Event('pagehide'))
    })
    expect(Object.keys(sessionStorage).some((k) => k.includes(SESSION_ID))).toBe(false)
    unmountA()

    // Sub-case B: 409 from /complete clears draft & hides retry; 422 preserves retry + offers "Hủy phiên hiện tại"
    vi.mocked(practiceService.completeLiveSession).mockRejectedValueOnce({
      status: 409,
      detail: 'Phiên đã đóng.',
    })
    const harnessB = createFakeControllerHarness()
    const { unmount: unmountB } = renderLivePage(harnessB)
    fireEvent.click(await screen.findByRole('button', { name: /Kiểm tra micro & vào trò chuyện/i }))
    fireEvent.click(await screen.findByRole('checkbox', { name: /tai nghe/i }))
    fireEvent.click(screen.getByRole('button', { name: /Bắt đầu trò chuyện ngay/i }))
    await screen.findByText('Trò chuyện trực tiếp bằng giọng nói')
    fireEvent.click(screen.getByRole('button', { name: /Kết thúc & Tổng kết buổi học/i }))

    expect(await screen.findByText(/Chưa thể lưu bản tổng kết buổi học/i)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Thử lưu lại/i })).not.toBeInTheDocument()
    unmountB()

    vi.mocked(practiceService.completeLiveSession).mockRejectedValueOnce({
      status: 422,
      detail: 'Phiên trò chuyện quá ngắn (dưới 10 giây).',
    })
    const harnessC = createFakeControllerHarness()
    const { unmount: unmountC } = renderLivePage(harnessC)
    fireEvent.click(await screen.findByRole('button', { name: /Kiểm tra micro & vào trò chuyện/i }))
    fireEvent.click(await screen.findByRole('checkbox', { name: /tai nghe/i }))
    fireEvent.click(screen.getByRole('button', { name: /Bắt đầu trò chuyện ngay/i }))
    await screen.findByText('Trò chuyện trực tiếp bằng giọng nói')
    fireEvent.click(screen.getByRole('button', { name: /Kết thúc & Tổng kết buổi học/i }))

    expect(await screen.findByRole('button', { name: /Thử lưu lại/i })).toBeInTheDocument()
    const abortPendingBtn = screen.getByRole('button', { name: /Hủy phiên hiện tại/i })
    fireEvent.click(abortPendingBtn)
    await waitFor(() => {
      expect(practiceService.abortLiveSession).toHaveBeenCalledWith(SESSION_ID, {
        reason: 'complete_aborted_by_student',
        hadAnyUserTurn: false,
      })
    })
    unmountC()

    // Sub-case C: connect() throws AFTER onOpen (e.g. sendClientContent fails) -> still calls abortLiveSession(ws_connect_failed)
    vi.mocked(practiceService.abortLiveSession).mockClear()
    const harnessD = createFakeControllerHarness()
    harnessD.connect.mockImplementationOnce(async (params: { callbacks: GeminiLiveCallbacks }) => {
      params.callbacks.onOpen?.()
      throw new Error('sendClientContent failed after open')
    })
    renderLivePage(harnessD)
    fireEvent.click(await screen.findByRole('button', { name: /Kiểm tra micro & vào trò chuyện/i }))
    fireEvent.click(await screen.findByRole('checkbox', { name: /tai nghe/i }))
    fireEvent.click(screen.getByRole('button', { name: /Bắt đầu trò chuyện ngay/i }))

    await waitFor(() => {
      expect(practiceService.abortLiveSession).toHaveBeenCalledWith(SESSION_ID, {
        reason: 'ws_connect_failed',
        hadAnyUserTurn: false,
      })
    })
  })

  it('[P1-25] calls best-effort /abort when discarding a recovered draft or clicking Thử lại after failed /complete', async () => {
    // Sub-case A: Discard recovered draft calls abortLiveSession
    saveLiveDraft({
      sessionId: SESSION_ID,
      courseId: COURSE_ID,
      courseCode: 'PRN231',
      courseName: 'PRN231',
      turns: [
        {
          role: 'student',
          text: 'Dependency injection decouples components.',
          timestampMs: Date.now() - 20_000,
        },
      ],
      startedAtMs: Date.now() - 30_000,
      durationSeconds: 30,
      offTopicStrikes: 0,
    })
    vi.mocked(practiceService.abortLiveSession).mockResolvedValue({
      sessionId: SESSION_ID,
      status: 'aborted',
      quotaRefunded: true,
      remainingSessionsTodayForCourse: 3,
    })
    const harnessA = createFakeControllerHarness()
    const { unmount: unmountA } = renderLivePage(harnessA)

    const discardBtn = await screen.findByRole('button', { name: /Bỏ bản nháp/i })
    fireEvent.click(discardBtn)
    await waitFor(() => {
      expect(practiceService.abortLiveSession).toHaveBeenCalledWith(SESSION_ID, {
        reason: 'draft_discarded_by_student',
        hadAnyUserTurn: true,
      })
    })
    unmountA()

    // Sub-case B: Clicking "Thử lại" after failed /complete calls abortLiveSession
    vi.mocked(practiceService.abortLiveSession).mockClear()
    vi.mocked(practiceService.completeLiveSession).mockRejectedValueOnce({
      status: 503,
      detail: 'Dịch vụ tổng kết đang bận.',
    })
    const harnessB = createFakeControllerHarness()
    renderLivePage(harnessB)
    fireEvent.click(await screen.findByRole('button', { name: /Kiểm tra micro & vào trò chuyện/i }))
    fireEvent.click(await screen.findByRole('checkbox', { name: /tai nghe/i }))
    fireEvent.click(screen.getByRole('button', { name: /Bắt đầu trò chuyện ngay/i }))
    await screen.findByText('Trò chuyện trực tiếp bằng giọng nói')
    fireEvent.click(screen.getByRole('button', { name: /Kết thúc & Tổng kết buổi học/i }))

    const retryResetBtn = await screen.findByRole('button', { name: /^Thử lại$/i })
    fireEvent.click(retryResetBtn)
    await waitFor(() => {
      expect(practiceService.abortLiveSession).toHaveBeenCalledWith(SESSION_ID, {
        reason: 'complete_retry_aborted_by_student',
        hadAnyUserTurn: false,
      })
    })
  })
})
