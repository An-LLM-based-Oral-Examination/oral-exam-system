import { act, fireEvent, render as rtlRender, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { OfficialExamPage } from '../OfficialExamPage'
import apiClient from '@/services/api.client'
import { kioskExamService } from '@/services/kioskExam.service'
import { transcribeSpeech } from '@/services/speech.service'
import { webKioskBridge } from '@/lib/kioskNativeBridge'
import { useAuth } from '@/hooks/useAuth'
import { useAudioRecorder } from '@/hooks/useAudioRecorder'
import type { AuthContextType } from '@/context/auth-context'
import type {
  CompleteTicketSectionResponse,
  KioskHeartbeatResponse,
  KioskSectionStateDto,
  KioskTicketState,
  KioskWorkstationTicket,
  SubmitOfficialQuestionAnswerResponse,
} from '@/types/kiosk.types'

vi.mock('@/services/speech.service', () => ({
  transcribeSpeech: vi.fn(),
}))

vi.mock('@/hooks/useAuth', () => ({
  useAuth: vi.fn(),
}))

vi.mock('@/hooks/useAudioRecorder', () => ({
  useAudioRecorder: vi.fn(),
}))

const render = (
  ui: Parameters<typeof rtlRender>[0],
  options?: Parameters<typeof rtlRender>[1],
) => rtlRender(ui, { wrapper: MemoryRouter, ...options })

interface MockRecorderHandle {
  isRecording: boolean
  inputLevel: number
  inputSpectrum: number[]
  error: string | null
  micIssue: null
  connectionState: 'idle' | 'connected' | 'disconnected' | 'reconnecting' | 'reconnected'
  activeDeviceLabel: string
  startRecording: ReturnType<typeof vi.fn<() => Promise<void>>>
  stopRecording: ReturnType<typeof vi.fn<() => Promise<Blob>>>
  getLastTailBlob: ReturnType<typeof vi.fn<() => Blob | null>>
  cancelRecording: ReturnType<typeof vi.fn<() => void>>
  reconnectMicrophone: ReturnType<typeof vi.fn<() => Promise<boolean>>>
  clearError: ReturnType<typeof vi.fn<() => void>>
}

function createDeferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

function createMockRecorder(initialRecording: boolean): MockRecorderHandle {
  const handle: MockRecorderHandle = {
    isRecording: initialRecording,
    inputLevel: 0,
    inputSpectrum: [],
    error: null,
    micIssue: null,
    connectionState: initialRecording ? 'connected' : 'idle',
    activeDeviceLabel: 'USB Microphone',
    startRecording: vi.fn(async () => {
      handle.isRecording = true
      handle.connectionState = 'connected'
    }),
    stopRecording: vi.fn(async () => {
      handle.isRecording = false
      handle.connectionState = 'idle'
      return new Blob(['recorded-audio-payload'], { type: 'audio/webm' })
    }),
    getLastTailBlob: vi.fn<() => Blob | null>(() => null),
    cancelRecording: vi.fn(() => {
      handle.isRecording = false
      handle.connectionState = 'idle'
    }),
    reconnectMicrophone: vi.fn(async () => true),
    clearError: vi.fn(),
  }
  return handle
}

function createAuthMock(): AuthContextType {
  return {
    user: {
      id: 'student-v3-1',
      email: 'sv.v3@fpt.edu.vn',
      fullName: 'Nguyễn Minh An',
      role: 'Student',
      studentCode: 'SE180999',
    },
    token: 'access-token-v3',
    isAuthenticated: true,
    isLoading: false,
    isStudent: true,
    isInstructor: false,
    isDepartmentHead: false,
    isExaminationOfficer: false,
    isProctor: false,
    isAdmin: false,
    loginWithPassword: vi.fn(async () => undefined),
    loginWithGoogle: vi.fn(async () => undefined),
    changePassword: vi.fn(async () => undefined),
    logout: vi.fn(async () => undefined),
    hasRole: vi.fn(() => true),
  }
}

const BASE_NOW = '2026-12-01T08:00:00.000Z'
const SEC1_DEADLINE = '2026-12-01T08:05:00.000Z'
const EXAM_DEADLINE = '2026-12-01T08:15:00.000Z'

function makeSectionStates(
  overrides?: Partial<Record<'sec1' | 'sec2', Partial<KioskSectionStateDto>>>,
): KioskSectionStateDto[] {
  return [
    {
      sectionStateId: 'state-1',
      sectionId: 'sec-1',
      sectionOrderIndex: 1,
      status: 'IN_PROGRESS',
      allocatedSeconds: 300,
      carryOverSeconds: 0,
      startedAt: BASE_NOW,
      deadlineUtc: SEC1_DEADLINE,
      completedAt: null,
      completionReason: null,
      unusedSecondsCarriedOut: 0,
      remainingSeconds: 300,
      ...overrides?.sec1,
    },
    {
      sectionStateId: 'state-2',
      sectionId: 'sec-2',
      sectionOrderIndex: 2,
      status: 'NOT_STARTED',
      allocatedSeconds: 600,
      carryOverSeconds: 0,
      startedAt: null,
      deadlineUtc: null,
      completedAt: null,
      completionReason: null,
      unusedSecondsCarriedOut: 0,
      remainingSeconds: 600,
      ...overrides?.sec2,
    },
  ]
}

function makeMultiSectionTicket(
  overrides: Partial<KioskWorkstationTicket> = {},
): KioskWorkstationTicket {
  return {
    id: 'ticket-v3-1',
    shiftId: 'shift-v3-1',
    sessionTitle: 'SWP391 Official Multi-Section v3',
    shiftName: 'Ca 1',
    roomLab: 'Lab 305',
    startTime: BASE_NOW,
    endTime: EXAM_DEADLINE,
    shiftStatus: 'in_progress',
    studentId: 'student-v3-1',
    seatNumber: 7,
    status: 'IN_PROGRESS',
    examSetId: 'set-v3-1',
    examSetCode: 'SWP391-V3-01',
    examInputMode: 'VoiceWithTranscriptEdit',
    transcriptBufferSeconds: 60,
    hasFollowUp: false,
    maxFollowUpQuestions: 0,
    examAttemptType: 'FE',
    isExamPublished: true,
    isKioskLocked: false,
    deviceId: webKioskBridge.getDeviceId(),
    deviceLockedAt: BASE_NOW,
    deviceUnlockCount: 0,
    violationCount: 0,
    maxViolations: 3,
    lockThreshold: 4,
    remainingStrikes: 4,
    serverNowUtc: BASE_NOW,
    followUps: [],
    examDeadlineUtc: EXAM_DEADLINE,
    remainingExamSeconds: 900,
    activeSectionId: 'sec-1',
    sections: [
      {
        sectionId: 'sec-1',
        orderIndex: 1,
        title: 'Lý thuyết nền tảng',
        description: null,
        durationMinutes: 5,
        questionIds: ['q-1'],
      },
      {
        sectionId: 'sec-2',
        orderIndex: 2,
        title: 'Thiết kế hệ thống',
        description: null,
        durationMinutes: 10,
        questionIds: ['q-2'],
      },
    ],
    sectionStates: makeSectionStates(),
    questions: [
      {
        questionId: 'q-1',
        orderIndex: 1,
        title: 'Clean Architecture',
        content: 'Trình bày Dependency Inversion Principle trong .NET 8.',
        bloomLevel: 'Understand',
        difficulty: 'easy',
        imageUrl: null,
        imageDescription: null,
        sectionId: 'sec-1',
        sectionOrderIndex: 1,
        slotOrderInSection: 1,
        questionTypeName: 'Lý thuyết',
        maxPoints: 4,
        inputMode: 'VoiceWithTranscriptEdit',
        transcriptBufferSeconds: 60,
        hasFollowUp: false,
        maxFollowUpQuestions: 0,
      },
      {
        questionId: 'q-2',
        orderIndex: 2,
        title: 'Outbox Pattern',
        content: 'Thiết kế Outbox Pattern đảm bảo gửi message bền vững.',
        bloomLevel: 'Analyze',
        difficulty: 'hard',
        imageUrl: null,
        imageDescription: null,
        sectionId: 'sec-2',
        sectionOrderIndex: 2,
        slotOrderInSection: 1,
        questionTypeName: 'Thiết kế',
        maxPoints: 6,
        inputMode: 'VoiceOnly',
        transcriptBufferSeconds: null,
        hasFollowUp: true,
        maxFollowUpQuestions: 2,
      },
    ],
    ...overrides,
  }
}

function makeTicketState(
  ticket: KioskWorkstationTicket,
  overrides: Partial<KioskTicketState> = {},
): KioskTicketState {
  return {
    ticketId: ticket.id,
    shiftId: ticket.shiftId,
    status: ticket.status,
    isExamPublished: ticket.isExamPublished,
    isKioskLocked: ticket.isKioskLocked,
    violationCount: ticket.violationCount,
    maxViolations: ticket.maxViolations,
    lockThreshold: ticket.lockThreshold,
    remainingStrikes: ticket.remainingStrikes,
    serverNowUtc: ticket.serverNowUtc,
    deviceId: ticket.deviceId,
    deviceLockedAt: ticket.deviceLockedAt,
    deviceUnlockCount: ticket.deviceUnlockCount,
    followUps: ticket.followUps,
    examDeadlineUtc: ticket.examDeadlineUtc,
    remainingExamSeconds: ticket.remainingExamSeconds,
    activeSectionId: ticket.activeSectionId,
    sectionStates: ticket.sectionStates,
    ...overrides,
  }
}

describe('OfficialExamPage — MF-04 v3 Runtime Guards, Heartbeat, Grace Window & Per-Turn Integrity', () => {
  let masterRecorder: MockRecorderHandle
  let questionRecorder: MockRecorderHandle

  beforeEach(() => {
    vi.clearAllMocks()
    sessionStorage.clear()
    localStorage.clear()
    webKioskBridge.setSessionToken('ticket-v3-1', 'session-token-v3')

    masterRecorder = createMockRecorder(true)
    questionRecorder = createMockRecorder(false)

    vi.mocked(useAuth).mockReturnValue(createAuthMock())
    vi.mocked(useAudioRecorder).mockImplementation((options) =>
      options?.onSegment ? questionRecorder : masterRecorder,
    )
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('Scenario 1a: parses BE ticketStatus (without status) + shouldTerminateExam from 15s heartbeat, stops both recorders, and handles 409 DEVICE_MISMATCH', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(Date.parse(BASE_NOW))

    const ticket = makeMultiSectionTicket()
    questionRecorder.isRecording = true

    vi.spyOn(kioskExamService, 'getCurrentTicket').mockResolvedValue(ticket)
    vi.spyOn(kioskExamService, 'getTicketState').mockResolvedValue(makeTicketState(ticket))

    // Use real kioskExamService.heartbeat -> spy directly on apiClient.post to prove BE `ticketStatus` parity
    const apiPostSpy = vi.spyOn(apiClient, 'post').mockResolvedValueOnce({
      data: {
        ticketId: ticket.id,
        shiftId: ticket.shiftId,
        ticketStatus: 'LOCKED',
        shiftStatus: 'in_progress',
        serverUtcNow: '2026-12-01T08:00:15.000Z',
        remainingShiftSeconds: 885,
        isLocked: true,
        deviceUnlockRequired: false,
        shouldTerminateExam: true,
        notice: 'Vé thi đã bị khóa từ phòng Khảo thí.',
      },
    })

    const { unmount } = render(<OfficialExamPage />)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10)
    })
    expect(screen.getByText('SWP391 Official Multi-Section v3')).toBeInTheDocument()

    await act(async () => {
      await vi.advanceTimersByTimeAsync(15_000)
    })

    expect(apiPostSpy).toHaveBeenCalledWith(
      `/official-exams/tickets/${encodeURIComponent(ticket.id)}/heartbeat`,
      expect.objectContaining({ deviceId: webKioskBridge.getDeviceId() }),
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    )
    expect(masterRecorder.cancelRecording).toHaveBeenCalledTimes(1)
    expect(questionRecorder.cancelRecording).toHaveBeenCalledTimes(1)
    expect(
      screen.getByText('Vé thi đã bị khóa do vi phạm quy chế phòng thi.'),
    ).toBeInTheDocument()
    expect(screen.getByText('Vé thi đã bị khóa từ phòng Khảo thí.')).toBeInTheDocument()
    unmount()

    // Part B: 409 DEVICE_MISMATCH on heartbeat cancels both recorders and triggers BYOD rebind
    masterRecorder = createMockRecorder(true)
    questionRecorder = createMockRecorder(true)
    vi.spyOn(kioskExamService, 'heartbeat').mockRejectedValueOnce({
      status: 409,
      code: 'DEVICE_MISMATCH',
      detail: 'DEVICE_MISMATCH: Vé thi đã được gắn sang máy tính khác.',
    })

    const secondRender = render(<OfficialExamPage />)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10)
    })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(15_000)
    })

    expect(masterRecorder.cancelRecording).toHaveBeenCalledTimes(1)
    expect(questionRecorder.cancelRecording).toHaveBeenCalledTimes(1)
    expect(
      screen.getByRole('button', { name: /Khôi phục phiên \/ Gắn lại máy tính dự thi/i }),
    ).toBeInTheDocument()
    expect(
      screen.getByText(/Vé thi này đã được khóa với một máy tính dự thi khác/i),
    ).toBeInTheDocument()
    secondRender.unmount()

    // Part C: shouldTerminateExam === true while IN_PROGRESS stops recorders, does NOT auto-call completeSection, & offers finalize/reload
    masterRecorder = createMockRecorder(true)
    questionRecorder = createMockRecorder(true)
    const completeSectionSpy = vi.spyOn(kioskExamService, 'completeSection')
    vi.spyOn(kioskExamService, 'heartbeat').mockResolvedValueOnce({
      ticketId: ticket.id,
      shiftId: ticket.shiftId,
      status: 'IN_PROGRESS',
      shiftStatus: 'completed',
      isLocked: false,
      deviceUnlockRequired: false,
      shouldTerminateExam: true,
      notice: 'Ca thi đã kết thúc theo đồng hồ máy chủ.',
      remainingShiftSeconds: 0,
      serverNowUtc: '2026-12-01T08:15:00.000Z',
      examDeadlineUtc: EXAM_DEADLINE,
      remainingExamSeconds: 0,
      activeSectionId: 'sec-1',
      sectionStates: ticket.sectionStates,
    })

    const thirdRender = render(<OfficialExamPage />)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10)
    })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(15_000)
    })

    expect(masterRecorder.cancelRecording).toHaveBeenCalledTimes(1)
    expect(questionRecorder.cancelRecording).toHaveBeenCalledTimes(1)
    expect(completeSectionSpy).not.toHaveBeenCalled()
    expect(screen.getByText('Phiên làm bài đã dừng theo đồng hồ ca thi')).toBeInTheDocument()
    expect(screen.getByText('Ca thi đã kết thúc theo đồng hồ máy chủ.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Nộp bài và niêm phong/i })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Tải lại trạng thái vé/i })).toBeInTheDocument()
    thirdRender.unmount()
  })

  it('Scenario 1b: ignores stale in-flight heartbeat responses so activeSectionId never reverts and SUBMITTED tickets never un-submit', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(Date.parse(BASE_NOW))

    const ticket = makeMultiSectionTicket()
    vi.spyOn(kioskExamService, 'getCurrentTicket').mockResolvedValue(ticket)
    vi.spyOn(kioskExamService, 'getTicketState').mockResolvedValue(makeTicketState(ticket))

    const staleSectionHeartbeat = createDeferred<KioskHeartbeatResponse>()
    const staleSubmitHeartbeat = createDeferred<KioskHeartbeatResponse>()
    vi.spyOn(kioskExamService, 'heartbeat')
      .mockImplementation(() => new Promise<KioskHeartbeatResponse>(() => {}))
      .mockReturnValueOnce(staleSectionHeartbeat.promise)
      .mockReturnValueOnce(staleSubmitHeartbeat.promise)

    const completedRes: CompleteTicketSectionResponse = {
      ticketId: ticket.id,
      completedSection: {
        sectionStateId: 'state-1',
        sectionId: 'sec-1',
        sectionOrderIndex: 1,
        status: 'COMPLETED',
        allocatedSeconds: 300,
        carryOverSeconds: 0,
        startedAt: BASE_NOW,
        deadlineUtc: SEC1_DEADLINE,
        completedAt: '2026-12-01T08:00:20.000Z',
        completionReason: 'MANUAL_NEXT',
        unusedSecondsCarriedOut: 280,
        remainingSeconds: 0,
      },
      nextSection: {
        sectionStateId: 'state-2',
        sectionId: 'sec-2',
        sectionOrderIndex: 2,
        status: 'IN_PROGRESS',
        allocatedSeconds: 600,
        carryOverSeconds: 280,
        startedAt: '2026-12-01T08:00:20.000Z',
        deadlineUtc: EXAM_DEADLINE,
        completedAt: null,
        completionReason: null,
        unusedSecondsCarriedOut: 0,
        remainingSeconds: 880,
      },
      unusedSecondsCarriedOver: 280,
      activeSectionId: 'sec-2',
      allSectionsFinished: false,
      serverUtcNow: '2026-12-01T08:00:20.000Z',
      sectionStates: [
        {
          sectionStateId: 'state-1',
          sectionId: 'sec-1',
          sectionOrderIndex: 1,
          status: 'COMPLETED',
          allocatedSeconds: 300,
          carryOverSeconds: 0,
          startedAt: BASE_NOW,
          deadlineUtc: SEC1_DEADLINE,
          completedAt: '2026-12-01T08:00:20.000Z',
          completionReason: 'MANUAL_NEXT',
          unusedSecondsCarriedOut: 280,
          remainingSeconds: 0,
        },
        {
          sectionStateId: 'state-2',
          sectionId: 'sec-2',
          sectionOrderIndex: 2,
          status: 'IN_PROGRESS',
          allocatedSeconds: 600,
          carryOverSeconds: 280,
          startedAt: '2026-12-01T08:00:20.000Z',
          deadlineUtc: EXAM_DEADLINE,
          completedAt: null,
          completionReason: null,
          unusedSecondsCarriedOut: 0,
          remainingSeconds: 880,
        },
      ],
    }
    vi.spyOn(kioskExamService, 'completeSection').mockResolvedValueOnce(completedRes)
    vi.spyOn(kioskExamService, 'submitExam').mockResolvedValueOnce({
      ticketId: ticket.id,
      status: 'SUBMITTED',
      submittedAt: '2026-12-01T08:00:36.000Z',
      submissionCount: 2,
    })

    render(<OfficialExamPage />)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10)
    })
    expect(screen.getByText(/Dependency Inversion Principle/)).toBeInTheDocument()

    // 1. Fire heartbeat #1 at t=15s (stays in-flight)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(15_000)
    })
    expect(kioskExamService.heartbeat).toHaveBeenCalledTimes(1)

    // 2. Student advances to Section 2 at t=20s (newer serverUtcNow)
    fireEvent.click(screen.getByRole('button', { name: /Hoàn thành Phần & Sang Phần tiếp theo/i }))
    fireEvent.click(screen.getByRole('button', { name: 'Xác nhận chuyển Phần' }))
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0)
    })
    expect(
      screen.getByRole('heading', { name: /Thiết kế Outbox Pattern/i }),
    ).toBeInTheDocument()

    // 3. Stale heartbeat #1 resolves with older serverNowUtc & sec-1 -> MUST NOT revert to sec-1
    await act(async () => {
      staleSectionHeartbeat.resolve({
        ticketId: ticket.id,
        status: 'IN_PROGRESS',
        isLocked: false,
        deviceUnlockRequired: false,
        shouldTerminateExam: false,
        remainingShiftSeconds: 885,
        serverNowUtc: '2026-12-01T08:00:15.000Z',
        examDeadlineUtc: EXAM_DEADLINE,
        remainingExamSeconds: 885,
        activeSectionId: 'sec-1',
        sectionStates: makeSectionStates(),
      })
      await Promise.resolve()
    })
    expect(
      screen.getByRole('heading', { name: /Thiết kế Outbox Pattern/i }),
    ).toBeInTheDocument()
    expect(screen.queryByText(/Dependency Inversion Principle/)).not.toBeInTheDocument()

    // 4. Fire heartbeat #2 at t=30s (stays in-flight), then student submits exam -> SUBMITTED
    await act(async () => {
      await vi.advanceTimersByTimeAsync(15_000)
    })
    expect(kioskExamService.heartbeat).toHaveBeenCalledTimes(2)

    fireEvent.click(screen.getByRole('button', { name: /Nộp bài và niêm phong/i }))
    fireEvent.click(screen.getByRole('button', { name: 'Xác nhận nộp bài' }))
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0)
    })
    expect(screen.getByText(/Nội dung đề thi đã được ẩn sau khi nộp bài/)).toBeInTheDocument()

    // 5. Resolve in-flight heartbeat #2 (even with newer serverNowUtc & IN_PROGRESS) -> MUST NOT un-submit
    await act(async () => {
      staleSubmitHeartbeat.resolve({
        ticketId: ticket.id,
        status: 'IN_PROGRESS',
        isLocked: false,
        deviceUnlockRequired: false,
        shouldTerminateExam: false,
        remainingShiftSeconds: 860,
        serverNowUtc: '2026-12-01T08:00:40.000Z',
        examDeadlineUtc: EXAM_DEADLINE,
        remainingExamSeconds: 860,
        activeSectionId: 'sec-2',
        sectionStates: completedRes.sectionStates,
      })
      await Promise.resolve()
    })
    expect(screen.getByText(/Nội dung đề thi đã được ẩn sau khi nộp bài/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Cập nhật trạng thái' })).toBeInTheDocument()
    expect(
      screen.queryByRole('heading', { name: /Thiết kế Outbox Pattern/i }),
    ).not.toBeInTheDocument()
  })

  it.each(['SUBMITTED', 'AI_GRADED', 'PUBLISHED'] as const)(
    'Scenario 2a: F5 reload of %s ticket with backend isKioskLocked=true renders submitted UI + status refresh button and NEVER shows disciplinary violation lock banner',
    async (terminalStatus) => {
      masterRecorder.isRecording = false
      const submittedTicket = makeMultiSectionTicket({
        status: terminalStatus,
        isKioskLocked: true,
        activeSectionId: null,
        questions: [],
      })
      vi.spyOn(kioskExamService, 'getCurrentTicket').mockResolvedValue(submittedTicket)
      vi.spyOn(kioskExamService, 'getTicketState').mockResolvedValue(
        makeTicketState(submittedTicket, { status: terminalStatus, isKioskLocked: true }),
      )

      render(<OfficialExamPage />)

      expect(
        await screen.findByText(/Bài thi đã được tiếp nhận và niêm phong an toàn/),
      ).toBeInTheDocument()
      expect(screen.getByText(/Nội dung đề thi đã được ẩn sau khi nộp bài/)).toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'Cập nhật trạng thái' })).toBeInTheDocument()
      expect(
        screen.queryByText(/Vé thi đã bị khóa do vi phạm quy chế phòng thi/),
      ).not.toBeInTheDocument()
      expect(webKioskBridge.getSessionToken(submittedTicket.id)).toBeNull()
    },
  )

  it('Scenario 2b: check-in returning autoSubmittedOnTimeout=true clears sessionToken/draft and shows submitted screen without false violation lock', async () => {
    masterRecorder.isRecording = false
    const draftKey = 'mf04_kiosk_session_draft_student-v3-1_ticket-v3-1'
    sessionStorage.setItem(draftKey, JSON.stringify({ answers: { 'q-1': 'draft' } }))

    const scheduledTicket = makeMultiSectionTicket({
      status: 'IN_PROGRESS',
      deviceId: null,
      questions: [],
    })
    const submittedAfterCheckIn = makeMultiSectionTicket({
      status: 'SUBMITTED',
      isKioskLocked: true,
      activeSectionId: null,
      questions: [],
    })

    vi.spyOn(kioskExamService, 'getCurrentTicket')
      .mockResolvedValueOnce(scheduledTicket)
      .mockResolvedValueOnce(submittedAfterCheckIn)
    vi.spyOn(kioskExamService, 'getTicketState')
      .mockResolvedValueOnce(makeTicketState(scheduledTicket))
      .mockResolvedValueOnce(makeTicketState(submittedAfterCheckIn))
    vi.spyOn(kioskExamService, 'checkInTicket').mockResolvedValueOnce({
      id: scheduledTicket.id,
      shiftId: scheduledTicket.shiftId,
      studentId: scheduledTicket.studentId,
      studentCode: 'SE180999',
      seatNumber: 7,
      ipAddress: null,
      status: 'SUBMITTED',
      checkedInAt: BASE_NOW,
      examSetId: scheduledTicket.examSetId,
      deviceId: webKioskBridge.getDeviceId(),
      deviceLockedAt: BASE_NOW,
      deviceUnlockCount: 1,
      activeSessionToken: 'token-should-not-persist',
      activeSectionId: null,
      sectionStates: makeSectionStates({
        sec1: { status: 'TIMED_OUT', completionReason: 'SECTION_TIMEOUT', remainingSeconds: 0 },
        sec2: { status: 'TIMED_OUT', completionReason: 'SECTION_TIMEOUT', remainingSeconds: 0 },
      }),
      autoSubmittedOnTimeout: true,
    })

    render(<OfficialExamPage />)

    fireEvent.click(
      await screen.findByRole('button', {
        name: /Khôi phục phiên \/ Gắn lại máy tính dự thi/i,
      }),
    )

    expect(
      await screen.findByText(/hệ thống đã tự động chốt và nộp bài của bạn/i),
    ).toBeInTheDocument()
    expect(screen.getByText(/Nội dung đề thi đã được ẩn sau khi nộp bài/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Cập nhật trạng thái' })).toBeInTheDocument()
    expect(
      screen.queryByText(/Vé thi đã bị khóa do vi phạm quy chế phòng thi/),
    ).not.toBeInTheDocument()
    expect(webKioskBridge.getSessionToken(scheduledTicket.id)).toBeNull()
    expect(sessionStorage.getItem(draftKey)).toBeNull()
  })

  it('Scenario 3: multi-section handleSubmit ALWAYS calls finalizePerTurn=true (even with 0 answers or partial answers) and never runs legacy master-audio batch/STT', async () => {
    const ticket = makeMultiSectionTicket({
      activeSectionId: null,
      sectionStates: makeSectionStates({
        sec1: { status: 'COMPLETED', completionReason: 'MANUAL_NEXT', remainingSeconds: 0 },
        sec2: { status: 'COMPLETED', completionReason: 'MANUAL_NEXT', remainingSeconds: 0 },
      }),
    })

    vi.spyOn(kioskExamService, 'getCurrentTicket').mockResolvedValue(ticket)
    vi.spyOn(kioskExamService, 'getTicketState').mockResolvedValue(makeTicketState(ticket))
    const createMasterAuthSpy = vi.spyOn(kioskExamService, 'createAudioUploadAuthorization')
    const sealAudioSpy = vi.spyOn(kioskExamService, 'sealAudio')
    const submitExamSpy = vi.spyOn(kioskExamService, 'submitExam').mockResolvedValueOnce({
      ticketId: ticket.id,
      status: 'SUBMITTED',
      submittedAt: '2026-12-01T08:10:00.000Z',
      submissionCount: 2,
    })

    const firstRender = render(<OfficialExamPage />)
    expect(await screen.findByText('Đã hoàn thành tất cả các Phần thi')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: /Nộp bài và niêm phong/i }))
    fireEvent.click(screen.getByRole('button', { name: 'Xác nhận nộp bài' }))

    await waitFor(() =>
      expect(submitExamSpy).toHaveBeenCalledWith(
        ticket.id,
        [],
        expect.objectContaining({ deviceId: webKioskBridge.getDeviceId() }),
        { finalizePerTurn: true },
      ),
    )
    expect(createMasterAuthSpy).not.toHaveBeenCalled()
    expect(sealAudioSpy).not.toHaveBeenCalled()
    expect(transcribeSpeech).not.toHaveBeenCalled()
    firstRender.unmount()

    // Part B: Partial answers across multi-section (Q1 already saved on server, Q2 blank in active Section 2)
    masterRecorder = createMockRecorder(true)
    questionRecorder = createMockRecorder(false)
    const partialTicket = makeMultiSectionTicket({
      activeSectionId: 'sec-2',
      sectionStates: makeSectionStates({
        sec1: { status: 'COMPLETED', completionReason: 'MANUAL_NEXT', remainingSeconds: 0 },
        sec2: { status: 'IN_PROGRESS', remainingSeconds: 500, deadlineUtc: EXAM_DEADLINE },
      }),
      followUps: [
        {
          submissionId: 'sub-q1-saved',
          examQuestionId: 'q-1',
          followUpIndex: 0,
          parentSubmissionId: null,
          followUpPrompt: null,
          generatedFollowUpPrompt: null,
          audioObjectKey: 'official-exams/shift-v3-1/ticket-v3-1/07_SE180999_Q01.webm',
          audioR2Url: null,
          audioHashSha256: 'b'.repeat(64),
          transcriptWhisper: 'Câu trả lời phần 1 đã được lưu hợp lệ.',
          aiScore: null,
          finalScore: null,
        },
      ],
    })
    vi.spyOn(kioskExamService, 'getCurrentTicket').mockResolvedValueOnce(partialTicket)
    vi.spyOn(kioskExamService, 'getTicketState').mockResolvedValueOnce(
      makeTicketState(partialTicket),
    )
    submitExamSpy.mockResolvedValueOnce({
      ticketId: partialTicket.id,
      status: 'SUBMITTED',
      submittedAt: '2026-12-01T08:11:00.000Z',
      submissionCount: 2,
    })

    render(<OfficialExamPage />)
    expect(
      await screen.findByRole('heading', { name: /Thiết kế Outbox Pattern/i }),
    ).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: /Nộp bài và niêm phong/i }))
    fireEvent.click(screen.getByRole('button', { name: 'Xác nhận nộp bài' }))

    await waitFor(() => expect(submitExamSpy).toHaveBeenCalledTimes(2))
    expect(submitExamSpy).toHaveBeenLastCalledWith(
      partialTicket.id,
      [],
      expect.objectContaining({ deviceId: webKioskBridge.getDeviceId() }),
      { finalizePerTurn: true },
    )
    expect(createMasterAuthSpy).not.toHaveBeenCalled()
    expect(sealAudioSpy).not.toHaveBeenCalled()
    expect(transcribeSpeech).not.toHaveBeenCalled()
  })

  it('Scenario 4: disables Submit and Complete Section buttons while Whisper transcription or per-turn answer submission is in flight (prevents empty transcript flush & race)', async () => {
    const ticket = makeMultiSectionTicket()
    vi.spyOn(kioskExamService, 'getCurrentTicket').mockResolvedValue(ticket)
    vi.spyOn(kioskExamService, 'getTicketState').mockResolvedValue(makeTicketState(ticket))

    const sttDeferred = createDeferred<{ transcript: string; timestampsJson: string | null }>()
    vi.mocked(transcribeSpeech).mockReturnValueOnce(
      sttDeferred.promise as ReturnType<typeof transcribeSpeech>,
    )

    const submitTurnDeferred = createDeferred<SubmitOfficialQuestionAnswerResponse>()
    vi.spyOn(kioskExamService, 'authorizeQuestionAudioUpload').mockResolvedValueOnce({
      objectKey: 'official-exams/shift-v3-1/ticket-v3-1/07_SE180999_Q01.webm',
      fileName: '07_SE180999_Q01.webm',
      uploadUrl: 'https://r2.example.test/upload-q1',
      expiresAt: EXAM_DEADLINE,
      requiredHeaders: { 'Content-Type': 'audio/webm' },
    })
    vi.spyOn(kioskExamService, 'uploadAudio').mockResolvedValueOnce(undefined)
    vi.spyOn(kioskExamService, 'submitQuestionAnswer').mockReturnValueOnce(
      submitTurnDeferred.promise,
    )
    const completeSectionSpy = vi.spyOn(kioskExamService, 'completeSection')
    const submitExamSpy = vi.spyOn(kioskExamService, 'submitExam')

    render(<OfficialExamPage />)
    expect(await screen.findByText(/Dependency Inversion Principle/)).toBeInTheDocument()

    // Start recording Q1 -> while recording, Complete Section button is disabled
    fireEvent.click(screen.getByRole('button', { name: 'Thu âm trả lời câu này' }))
    const stopBtn = await screen.findByRole('button', { name: 'Dừng & Bóc băng câu này' })
    const nextSectionBtn = screen.getByRole('button', {
      name: /Hoàn thành Phần & Sang Phần tiếp theo/i,
    })
    expect(nextSectionBtn).toBeDisabled()

    // Stop recording -> Whisper in flight (transcribingTurnKey set) -> BOTH Submit & Next Section disabled
    fireEvent.click(stopBtn)
    await waitFor(() =>
      expect(screen.getByRole('button', { name: /Nộp bài và niêm phong/i })).toBeDisabled(),
    )
    expect(nextSectionBtn).toBeDisabled()
    expect(completeSectionSpy).not.toHaveBeenCalled()
    expect(submitExamSpy).not.toHaveBeenCalled()

    // Resolve Whisper (<= 12 words valid for 1s test recording) -> buttons re-enable, save button appears
    await act(async () => {
      sttDeferred.resolve({
        transcript: 'Module cấp cao chỉ phụ thuộc vào interface trừu tượng.',
        timestampsJson: null,
      })
      await Promise.resolve()
    })

    const saveTurnBtn = await screen.findByRole('button', { name: 'Lưu câu trả lời' })
    expect(screen.getByRole('button', { name: /Nộp bài và niêm phong/i })).toBeEnabled()
    expect(nextSectionBtn).toBeEnabled()

    // Click Save -> submitQuestionAnswer in flight (submittingTurnKey set) -> BOTH Submit & Next Section disabled
    fireEvent.click(saveTurnBtn)
    await waitFor(() =>
      expect(screen.getByRole('button', { name: /Nộp bài và niêm phong/i })).toBeDisabled(),
    )
    expect(nextSectionBtn).toBeDisabled()

    // Resolve per-turn save -> buttons re-enable cleanly
    await act(async () => {
      submitTurnDeferred.resolve({
        submissionId: 'sub-q1-1',
        ticketId: ticket.id,
        questionId: 'q-1',
        followUpIndex: 0,
        audioHashSha256: 'a'.repeat(64),
        status: 'RECORDED',
        canRequestFollowUp: false,
      })
      await Promise.resolve()
    })
    await waitFor(() =>
      expect(screen.getByRole('button', { name: /Nộp bài và niêm phong/i })).toBeEnabled(),
    )
    expect(nextSectionBtn).toBeEnabled()
    expect(screen.getByText('Đã lưu bản ghi âm lượt trả lời Câu 1.')).toBeInTheDocument()
  })

  it('Scenario 5a: shows calm status banner during 5s grace window without premature hard-lock alert and immediately starts stopping/flushing at 0s', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(Date.parse('2026-12-01T08:04:58.000Z'))

    const ticket = makeMultiSectionTicket({
      serverNowUtc: '2026-12-01T08:04:58.000Z',
      sectionStates: makeSectionStates({
        sec1: { remainingSeconds: 2 },
      }),
    })
    vi.spyOn(kioskExamService, 'getCurrentTicket').mockResolvedValueOnce(ticket)
    vi.spyOn(kioskExamService, 'getTicketState').mockResolvedValueOnce(makeTicketState(ticket))
    const deferredStt = createDeferred<Awaited<ReturnType<typeof transcribeSpeech>>>()
    vi.mocked(transcribeSpeech).mockReturnValueOnce(deferredStt.promise)
    const completeSectionSpy = vi.spyOn(kioskExamService, 'completeSection')

    try {
      render(<OfficialExamPage />)
      await act(async () => {
        await vi.advanceTimersByTimeAsync(10)
      })

      // Start recording Q1 right before deadline
      fireEvent.click(screen.getByRole('button', { name: 'Thu âm trả lời câu này' }))
      await act(async () => {
        await vi.advanceTimersByTimeAsync(0)
      })

      // Advance 4 seconds -> now 2 seconds PAST deadline (inside 5s grace window)
      // Immediate SECTION_TIMEOUT at <= 0s stops recording & starts STT/flush within full 5s grace window
      await act(async () => {
        await vi.advanceTimersByTimeAsync(4_000)
      })

      expect(screen.getByText(/cửa sổ ân hạn 5 giây cuối Phần/i)).toBeInTheDocument()
      expect(
        screen.queryByText(/Phần 1 đã hết thời gian hoặc đã bị khóa/i),
      ).not.toBeInTheDocument()
      expect(
        screen.queryByRole('button', { name: /Đồng bộ & Chuyển Phần/i }),
      ).not.toBeInTheDocument()
      expect(questionRecorder.stopRecording).toHaveBeenCalledTimes(1)
      expect(questionRecorder.cancelRecording).not.toHaveBeenCalled()
      expect(completeSectionSpy).not.toHaveBeenCalled()
    } finally {
      vi.mocked(transcribeSpeech).mockReset()
    }
  })

  it('Scenario 5b: preserves 409 SECTION_LOCKED error across refreshTicket({ preserveError: true }) and subsequent auto SECTION_TIMEOUT', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(Date.parse('2026-12-01T08:04:55.000Z'))

    const ticket = makeMultiSectionTicket({
      serverNowUtc: '2026-12-01T08:04:55.000Z',
      sectionStates: makeSectionStates({
        sec1: { remainingSeconds: 5 },
      }),
    })
    const refreshedTicketPastGrace = makeMultiSectionTicket({
      serverNowUtc: '2026-12-01T08:05:06.000Z',
      sectionStates: makeSectionStates({
        sec1: { remainingSeconds: 0 },
      }),
    })

    vi.spyOn(kioskExamService, 'getCurrentTicket')
      .mockResolvedValueOnce(ticket)
      .mockResolvedValueOnce(refreshedTicketPastGrace)
    vi.spyOn(kioskExamService, 'getTicketState')
      .mockResolvedValueOnce(makeTicketState(ticket))
      .mockResolvedValueOnce(makeTicketState(refreshedTicketPastGrace))

    vi.mocked(transcribeSpeech).mockResolvedValueOnce({
      transcript:
        'Các lớp nghiệp vụ cấp cao chỉ giao tiếp qua hợp đồng trừu tượng giúp giảm phụ thuộc chéo và dễ mở rộng.',
      timestampsJson: null,
    } as Awaited<ReturnType<typeof transcribeSpeech>>)

    vi.spyOn(kioskExamService, 'authorizeQuestionAudioUpload')
      .mockRejectedValue({
        status: 409,
        type: 'https://oralexam.fpt.edu.vn/errors/section-locked',
        detail: 'SECTION_LOCKED: Phần thi đã khóa.',
      })
      .mockResolvedValueOnce({
        objectKey: 'official-exams/shift-v3-1/ticket-v3-1/07_SE180999_Q01.webm',
        fileName: '07_SE180999_Q01.webm',
        uploadUrl: 'https://r2.example.test/upload-q1',
        expiresAt: EXAM_DEADLINE,
        requiredHeaders: { 'Content-Type': 'audio/webm' },
      })
    vi.spyOn(kioskExamService, 'uploadAudio').mockResolvedValueOnce(undefined)
    const submitAnswerSpy = vi
      .spyOn(kioskExamService, 'submitQuestionAnswer')
      .mockRejectedValueOnce({
        status: 409,
        type: 'https://oralexam.fpt.edu.vn/errors/section-locked',
        detail: 'SECTION_LOCKED: Phần thi đã khóa quá cửa sổ ân hạn 5 giây.',
      })
    const completeSectionSpy = vi.spyOn(kioskExamService, 'completeSection').mockResolvedValueOnce({
      ticketId: ticket.id,
      completedSection: {
        sectionStateId: 'state-1',
        sectionId: 'sec-1',
        sectionOrderIndex: 1,
        status: 'TIMED_OUT',
        allocatedSeconds: 300,
        carryOverSeconds: 0,
        startedAt: BASE_NOW,
        deadlineUtc: SEC1_DEADLINE,
        completedAt: '2026-12-01T08:05:06.000Z',
        completionReason: 'SECTION_TIMEOUT',
        unusedSecondsCarriedOut: 0,
        remainingSeconds: 0,
      },
      nextSection: {
        sectionStateId: 'state-2',
        sectionId: 'sec-2',
        sectionOrderIndex: 2,
        status: 'IN_PROGRESS',
        allocatedSeconds: 600,
        carryOverSeconds: 0,
        startedAt: '2026-12-01T08:05:06.000Z',
        deadlineUtc: EXAM_DEADLINE,
        completedAt: null,
        completionReason: null,
        unusedSecondsCarriedOut: 0,
        remainingSeconds: 594,
      },
      unusedSecondsCarriedOver: 0,
      activeSectionId: 'sec-2',
      allSectionsFinished: false,
      serverUtcNow: '2026-12-01T08:05:06.000Z',
      sectionStates: [
        {
          sectionStateId: 'state-1',
          sectionId: 'sec-1',
          sectionOrderIndex: 1,
          status: 'TIMED_OUT',
          allocatedSeconds: 300,
          carryOverSeconds: 0,
          startedAt: BASE_NOW,
          deadlineUtc: SEC1_DEADLINE,
          completedAt: '2026-12-01T08:05:06.000Z',
          completionReason: 'SECTION_TIMEOUT',
          unusedSecondsCarriedOut: 0,
          remainingSeconds: 0,
        },
        {
          sectionStateId: 'state-2',
          sectionId: 'sec-2',
          sectionOrderIndex: 2,
          status: 'IN_PROGRESS',
          allocatedSeconds: 600,
          carryOverSeconds: 0,
          startedAt: '2026-12-01T08:05:06.000Z',
          deadlineUtc: EXAM_DEADLINE,
          completedAt: null,
          completionReason: null,
          unusedSecondsCarriedOut: 0,
          remainingSeconds: 594,
        },
      ],
    })

    render(<OfficialExamPage />)
    expect(await screen.findByText(/Dependency Inversion Principle/)).toBeInTheDocument()

    // Record >= 2s & transcribe Q1 before deadline (avoids short-recording hallucination guard)
    fireEvent.click(screen.getByRole('button', { name: 'Thu âm trả lời câu này' }))
    const stopBtn = await screen.findByRole('button', { name: 'Dừng & Bóc băng câu này' })
    vi.setSystemTime(Date.parse('2026-12-01T08:04:57.500Z'))
    fireEvent.click(stopBtn)

    // Click Save -> server rejects 409 SECTION_LOCKED -> refreshTicket({ preserveError: true }) syncs server clock past grace -> auto SECTION_TIMEOUT advances to Section 2
    const saveBtn = await screen.findByRole('button', { name: 'Lưu câu trả lời' })
    fireEvent.click(saveBtn)

    await waitFor(() =>
      expect(completeSectionSpy).toHaveBeenCalledWith(
        ticket.id,
        'sec-1',
        { reason: 'SECTION_TIMEOUT', confirmUnanswered: true },
        expect.anything(),
      ),
    )
    expect(submitAnswerSpy).toHaveBeenCalledTimes(1)
    expect(
      await screen.findByRole('heading', { name: /Thiết kế Outbox Pattern/i }),
    ).toBeInTheDocument()
    // 409 SECTION_LOCKED error banner MUST STILL PERSIST even after auto SECTION_TIMEOUT ran!
    expect(screen.getByText(/409 SECTION_LOCKED/)).toBeInTheDocument()
  })

  it('Scenario 6: cancels BOTH master audioRecorder and per-turn questionRecorder when anti-cheat violation locks the ticket', async () => {
    const ticket = makeMultiSectionTicket()
    vi.spyOn(kioskExamService, 'getCurrentTicket').mockResolvedValue(ticket)
    vi.spyOn(kioskExamService, 'getTicketState').mockResolvedValue(makeTicketState(ticket))
    vi.spyOn(kioskExamService, 'logAntiCheat').mockResolvedValueOnce({
      id: 'log-lock-4',
      clientEventId: 'evt-lock-4',
      ticketId: ticket.id,
      shiftId: ticket.shiftId,
      studentId: ticket.studentId,
      studentCode: 'SE180999',
      studentName: 'Nguyễn Minh An',
      eventType: 'WINDOW_BLUR',
      severity: 'high',
      details: 'Cửa sổ làm bài mất tiêu điểm.',
      violationCount: 4,
      occurredAt: '2026-12-01T08:01:00.000Z',
      isLocked: true,
      maxViolations: 3,
      lockThreshold: 4,
      remainingStrikes: 0,
    })

    render(<OfficialExamPage />)
    expect(await screen.findByText(/Dependency Inversion Principle/)).toBeInTheDocument()

    // Start per-turn recording so BOTH masterRecorder & questionRecorder are actively recording
    fireEvent.click(screen.getByRole('button', { name: 'Thu âm trả lời câu này' }))
    await screen.findByRole('button', { name: 'Dừng & Bóc băng câu này' })
    expect(masterRecorder.isRecording).toBe(true)
    expect(questionRecorder.isRecording).toBe(true)

    fireEvent(window, new Event('blur'))

    await waitFor(() =>
      expect(
        screen.getByText('Vé thi đã bị khóa do vi phạm quy chế phòng thi.'),
      ).toBeInTheDocument(),
    )
    expect(masterRecorder.cancelRecording).toHaveBeenCalledTimes(1)
    expect(questionRecorder.cancelRecording).toHaveBeenCalledTimes(1)
  })

  it('locks kiosk controls when final submission returns TICKET_LOCKED', async () => {
    const ticket = makeMultiSectionTicket({
      activeSectionId: null,
      sectionStates: makeSectionStates({
        sec1: { status: 'COMPLETED', completionReason: 'MANUAL_NEXT', remainingSeconds: 0 },
        sec2: { status: 'COMPLETED', completionReason: 'MANUAL_NEXT', remainingSeconds: 0 },
      }),
    })
    vi.spyOn(kioskExamService, 'getCurrentTicket').mockResolvedValue(ticket)
    vi.spyOn(kioskExamService, 'getTicketState').mockResolvedValue(makeTicketState(ticket))
    vi.spyOn(kioskExamService, 'submitExam').mockRejectedValue({
      response: { status: 409, data: { detail: 'CONFLICT: TICKET_LOCKED' } },
    })

    render(<OfficialExamPage />)
    const submitButton = await screen.findByRole('button', { name: /Nộp bài và niêm phong/i })
    fireEvent.click(submitButton)
    fireEvent.click(screen.getByRole('button', { name: 'Xác nhận nộp bài' }))

    expect(await screen.findByText('Vé thi đã bị khóa do vi phạm quy chế phòng thi.')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Nộp bài và niêm phong/i })).not.toBeInTheDocument()
  })

  it('Scenario 7: monotonic server clock resists +10 min OS NTP wall-clock jump and never fires premature SECTION_TIMEOUT', async () => {
    vi.useFakeTimers({
      toFake: ['Date', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'],
    })
    vi.setSystemTime(Date.parse(BASE_NOW))

    const ticket = makeMultiSectionTicket()
    vi.spyOn(kioskExamService, 'getCurrentTicket').mockResolvedValue(ticket)
    vi.spyOn(kioskExamService, 'getTicketState').mockResolvedValue(makeTicketState(ticket))
    const completeSectionSpy = vi.spyOn(kioskExamService, 'completeSection')

    render(<OfficialExamPage />)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10)
    })
    expect(screen.getByText(/Dependency Inversion Principle/)).toBeInTheDocument()

    // Simulate OS NTP jumping wall-clock forward by +10 minutes past both section & exam deadlines
    vi.setSystemTime(Date.parse('2026-12-01T08:10:00.000Z'))
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3_000)
    })

    // Section 1 must remain active and completeSection(SECTION_TIMEOUT) must NEVER fire
    expect(completeSectionSpy).not.toHaveBeenCalled()
    expect(screen.getByText(/Dependency Inversion Principle/)).toBeInTheDocument()
    expect(
      screen.queryByText(/Phần 1 đã hết thời gian hoặc đã bị khóa/i),
    ).not.toBeInTheDocument()
  })

  it('Scenario 8: handles 409 AudioAlreadySealed idempotently on per-turn retry by marking recorded and refreshing ticket', async () => {
    const ticket = makeMultiSectionTicket()
    const syncedTicket = makeMultiSectionTicket({
      followUps: [
        {
          submissionId: 'sub-q1-sealed',
          examQuestionId: 'q-1',
          followUpIndex: 0,
          parentSubmissionId: null,
          followUpPrompt: null,
          generatedFollowUpPrompt: null,
          audioObjectKey: 'official-exams/shift-v3-1/ticket-v3-1/07_SE180999_Q01.webm',
          audioR2Url: null,
          audioHashSha256: 'c'.repeat(64),
          transcriptWhisper: 'Module cấp cao phụ thuộc abstraction.',
          aiScore: null,
          finalScore: null,
        },
      ],
    })
    const getTicketSpy = vi
      .spyOn(kioskExamService, 'getCurrentTicket')
      .mockResolvedValueOnce(ticket)
      .mockResolvedValueOnce(syncedTicket)
    vi.spyOn(kioskExamService, 'getTicketState')
      .mockResolvedValueOnce(makeTicketState(ticket))
      .mockResolvedValueOnce(makeTicketState(syncedTicket))

    vi.mocked(transcribeSpeech).mockResolvedValueOnce({
      transcript: 'Module cấp cao phụ thuộc abstraction.',
      timestampsJson: null,
    } as Awaited<ReturnType<typeof transcribeSpeech>>)

    vi.spyOn(kioskExamService, 'authorizeQuestionAudioUpload').mockResolvedValueOnce({
      objectKey: 'official-exams/shift-v3-1/ticket-v3-1/07_SE180999_Q01.webm',
      fileName: '07_SE180999_Q01.webm',
      uploadUrl: 'https://r2.example.test/upload-q1',
      expiresAt: EXAM_DEADLINE,
      requiredHeaders: { 'Content-Type': 'audio/webm' },
    })
    vi.spyOn(kioskExamService, 'uploadAudio').mockResolvedValueOnce(undefined)
    vi.spyOn(kioskExamService, 'submitQuestionAnswer').mockRejectedValueOnce({
      status: 409,
      detail: 'Audio của bài thi đã được niêm phong.',
    })

    render(<OfficialExamPage />)
    expect(await screen.findByText(/Dependency Inversion Principle/)).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Thu âm trả lời câu này' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Dừng & Bóc băng câu này' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Lưu câu trả lời' }))

    await waitFor(() => expect(getTicketSpy).toHaveBeenCalledTimes(2))
    expect(
      screen.getByText(/Lượt trả lời Câu 1 đã được lưu an toàn trên máy chủ trước đó/i),
    ).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Lưu câu trả lời' })).not.toBeInTheDocument()
  })

  it('Scenario 9: isolates requestNextFollowUp network error after save and recovers via "Kiểm tra lại câu hỏi phụ" retry button', async () => {
    const ticket = makeMultiSectionTicket({
      activeSectionId: 'sec-2',
      sectionStates: makeSectionStates({
        sec1: { status: 'COMPLETED', completionReason: 'MANUAL_NEXT', remainingSeconds: 0 },
        sec2: { status: 'IN_PROGRESS', remainingSeconds: 500, deadlineUtc: EXAM_DEADLINE },
      }),
    })
    vi.spyOn(kioskExamService, 'getCurrentTicket').mockResolvedValue(ticket)
    vi.spyOn(kioskExamService, 'getTicketState').mockResolvedValue(makeTicketState(ticket))
    vi.mocked(transcribeSpeech).mockResolvedValueOnce({
      transcript: 'Outbox lưu sự kiện cùng transaction DB rồi đẩy sang broker.',
      timestampsJson: null,
    } as Awaited<ReturnType<typeof transcribeSpeech>>)

    vi.spyOn(kioskExamService, 'authorizeQuestionAudioUpload').mockResolvedValueOnce({
      objectKey: 'official-exams/shift-v3-1/ticket-v3-1/07_SE180999_Q02.webm',
      fileName: '07_SE180999_Q02.webm',
      uploadUrl: 'https://r2.example.test/upload-q2',
      expiresAt: EXAM_DEADLINE,
      requiredHeaders: { 'Content-Type': 'audio/webm' },
    })
    vi.spyOn(kioskExamService, 'uploadAudio').mockResolvedValueOnce(undefined)
    vi.spyOn(kioskExamService, 'submitQuestionAnswer').mockResolvedValueOnce({
      submissionId: 'sub-q2-main',
      ticketId: ticket.id,
      questionId: 'q-2',
      followUpIndex: 0,
      audioHashSha256: 'd'.repeat(64),
      status: 'RECORDED',
      canRequestFollowUp: true,
    })
    const followUpSpy = vi
      .spyOn(kioskExamService, 'requestNextFollowUp')
      .mockRejectedValueOnce(new Error('Network timeout'))
      .mockResolvedValueOnce({
        questionId: 'q-2',
        hasMoreFollowUp: true,
        followUpIndex: 1,
        maxFollowUpQuestions: 2,
        parentSubmissionId: 'sub-q2-main',
        followUpPrompt: 'Làm sao chống gửi trùng sự kiện ở phía consumer?',
      })

    render(<OfficialExamPage />)
    expect(
      await screen.findByRole('heading', { name: /Thiết kế Outbox Pattern/i }),
    ).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Thu âm trả lời câu này' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Dừng & Bóc băng câu này' }))
    fireEvent.click(
      await screen.findByRole('button', { name: 'Lưu câu trả lời & Kiểm tra câu phụ' }),
    )

    const retryFollowUpBtn = await screen.findByRole('button', {
      name: 'Kiểm tra lại câu hỏi phụ',
    })
    expect(retryFollowUpBtn).toBeInTheDocument()
    expect(
      screen.getByText(/Đã lưu an toàn bản ghi âm Câu 2, nhưng kiểm tra câu hỏi phụ tạm gián đoạn/i),
    ).toBeInTheDocument()

    fireEvent.click(retryFollowUpBtn)
    expect(
      await screen.findByText('Làm sao chống gửi trùng sự kiện ở phía consumer?'),
    ).toBeInTheDocument()
    expect(followUpSpy).toHaveBeenCalledTimes(2)
    expect(
      screen.queryByRole('button', { name: 'Kiểm tra lại câu hỏi phụ' }),
    ).not.toBeInTheDocument()
  })

  it('Scenario 10: requires ConfirmDialog before sealing submit and preserves recorded audio for "Thử bóc băng lại" on STT network failure', async () => {
    const ticket = makeMultiSectionTicket()
    vi.spyOn(kioskExamService, 'getCurrentTicket').mockResolvedValue(ticket)
    vi.spyOn(kioskExamService, 'getTicketState').mockResolvedValue(makeTicketState(ticket))
    const submitExamSpy = vi.spyOn(kioskExamService, 'submitExam')

    vi.mocked(transcribeSpeech)
      .mockRejectedValueOnce(new Error('Whisper 503'))
      .mockResolvedValueOnce({
        transcript: 'Dependency Inversion tách module cấp cao khỏi chi tiết cài đặt.',
        timestampsJson: null,
      } as Awaited<ReturnType<typeof transcribeSpeech>>)

    render(<OfficialExamPage />)
    expect(await screen.findByText(/Dependency Inversion Principle/)).toBeInTheDocument()

    // Part A: Clicking "Nộp bài và niêm phong" opens ConfirmDialog; cancelling must NOT call submitExam
    fireEvent.click(screen.getByRole('button', { name: /Nộp bài và niêm phong/i }))
    expect(screen.getByText('Xác nhận nộp bài và niêm phong')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Quay lại làm bài' }))
    expect(submitExamSpy).not.toHaveBeenCalled()
    expect(screen.queryByText('Xác nhận nộp bài và niêm phong')).not.toBeInTheDocument()

    // Part B: STT failure retains audio blob in RAM and recovers via "Thử bóc băng lại"
    fireEvent.click(screen.getByRole('button', { name: 'Thu âm trả lời câu này' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Dừng & Bóc băng câu này' }))

    const retrySttBtn = await screen.findByRole('button', { name: 'Thử bóc băng lại' })
    expect(retrySttBtn).toBeInTheDocument()
    expect(screen.getByText(/Bản ghi âm đã được giữ lại trong bộ nhớ tạm/i)).toBeInTheDocument()

    fireEvent.click(retrySttBtn)
    expect(await screen.findByRole('button', { name: 'Lưu câu trả lời' })).toBeInTheDocument()
    expect(transcribeSpeech).toHaveBeenCalledTimes(2)
    expect(screen.queryByRole('button', { name: 'Thử bóc băng lại' })).not.toBeInTheDocument()
  })

  it('Scenario 11: flags F5-restored draft missing local RAM audio and maps UNPROCESSABLE_ENTITY 35% transcript limit from BE Vietnamese detail', async () => {
    const ticket = makeMultiSectionTicket()
    const draftKey = 'mf04_kiosk_session_draft_student-v3-1_ticket-v3-1'
    sessionStorage.setItem(
      draftKey,
      JSON.stringify({
        answers: { 'q-1': 'Bản nháp văn bản sau khi F5.' },
        voiceBaselines: { 'q-1': 'Bản nháp văn bản sau khi F5.' },
        timestamps: {},
        bufferDeadlines: { 'q-1': Date.now() + 60_000 },
      }),
    )

    vi.spyOn(kioskExamService, 'getCurrentTicket').mockResolvedValue(ticket)
    vi.spyOn(kioskExamService, 'getTicketState').mockResolvedValue(makeTicketState(ticket))
    vi.mocked(transcribeSpeech).mockResolvedValueOnce({
      transcript: 'Module cấp cao phụ thuộc abstraction.',
      timestampsJson: null,
    } as Awaited<ReturnType<typeof transcribeSpeech>>)

    vi.spyOn(kioskExamService, 'authorizeQuestionAudioUpload').mockResolvedValueOnce({
      objectKey: 'official-exams/shift-v3-1/ticket-v3-1/07_SE180999_Q01.webm',
      fileName: '07_SE180999_Q01.webm',
      uploadUrl: 'https://r2.example.test/upload-q1',
      expiresAt: EXAM_DEADLINE,
      requiredHeaders: { 'Content-Type': 'audio/webm' },
    })
    vi.spyOn(kioskExamService, 'uploadAudio').mockResolvedValueOnce(undefined)
    vi.spyOn(kioskExamService, 'submitQuestionAnswer').mockRejectedValueOnce({
      status: 422,
      code: 'UNPROCESSABLE_ENTITY',
      detail: 'UNPROCESSABLE: Tỷ lệ chỉnh sửa bản transcript vượt quá ngưỡng tối đa 35%.',
    })

    render(<OfficialExamPage />)
    expect(await screen.findByText(/Dependency Inversion Principle/)).toBeInTheDocument()

    // Part A: Amber missing-audio warning visible & Save button hidden until re-recorded
    expect(
      screen.getByText(
        /tệp ghi âm chưa lưu máy chủ đã mất khỏi bộ nhớ tạm/i,
      ),
    ).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Lưu câu trả lời' })).not.toBeInTheDocument()

    // Part B: Re-record -> Save -> BE returns generic UNPROCESSABLE_ENTITY with Vietnamese 35% detail
    fireEvent.click(screen.getByRole('button', { name: 'Thu âm trả lời câu này' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Dừng & Bóc băng câu này' }))
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Lưu câu trả lời' })).toBeEnabled(),
    )
    fireEvent.click(screen.getByRole('button', { name: 'Lưu câu trả lời' }))

    expect(
      await screen.findByText(
        'Tỷ lệ chỉnh sửa nội dung vượt quá ngưỡng tối đa 35%. Vui lòng giữ nguyên hoặc chỉnh sửa nhỏ thuật ngữ.',
      ),
    ).toBeInTheDocument()
  })

  it('Scenario 12: avoids duplicate Phần 1 prefix and stops + flushes active recording on SECTION_TIMEOUT instead of discarding audio', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'performance', 'setInterval', 'clearInterval'] })
    vi.setSystemTime(Date.parse(BASE_NOW))

    const baseTicket = makeMultiSectionTicket()
    const ticket = makeMultiSectionTicket({
      sections: [
        {
          ...baseTicket.sections![0],
          title: 'Phần 1: Lý thuyết kiến trúc',
        },
        baseTicket.sections![1],
      ],
      sectionStates: makeSectionStates({
        sec1: {
          deadlineUtc: '2026-12-01T08:00:02.000Z',
          remainingSeconds: 2,
        },
      }),
    })

    vi.spyOn(kioskExamService, 'getCurrentTicket').mockResolvedValue(ticket)
    vi.spyOn(kioskExamService, 'getTicketState').mockResolvedValue(makeTicketState(ticket))
    vi.mocked(transcribeSpeech).mockResolvedValueOnce({
      transcript: 'Dependency Inversion giúp giảm phụ thuộc chặt giữa các tầng.',
      timestampsJson: null,
    } as Awaited<ReturnType<typeof transcribeSpeech>>)

    const authorizeSpy = vi
      .spyOn(kioskExamService, 'authorizeQuestionAudioUpload')
      .mockResolvedValueOnce({
        objectKey: 'official-exams/shift-v3-1/ticket-v3-1/07_SE180999_Q01.webm',
        fileName: '07_SE180999_Q01.webm',
        uploadUrl: 'https://r2.example.test/upload-q1-timeout',
        expiresAt: EXAM_DEADLINE,
        requiredHeaders: { 'Content-Type': 'audio/webm' },
      })
    const uploadSpy = vi.spyOn(kioskExamService, 'uploadAudio').mockResolvedValueOnce(undefined)
    const submitAnswerSpy = vi
      .spyOn(kioskExamService, 'submitQuestionAnswer')
      .mockResolvedValueOnce({
        submissionId: 'sub-q1-timeout',
        ticketId: ticket.id,
        questionId: 'q-1',
        followUpIndex: 0,
        audioObjectKey: 'official-exams/shift-v3-1/ticket-v3-1/07_SE180999_Q01.webm',
        audioHashSha256: 'a'.repeat(64),
        status: 'SUBMITTED',
        canRequestFollowUp: false,
      })
    const nextSectionStates = makeSectionStates({
      sec1: { status: 'TIMED_OUT', remainingSeconds: 0, completionReason: 'SECTION_TIMEOUT' },
      sec2: {
        status: 'IN_PROGRESS',
        startedAt: '2026-12-01T08:00:05.000Z',
        deadlineUtc: EXAM_DEADLINE,
        remainingSeconds: 600,
      },
    })
    const completeSectionSpy = vi
      .spyOn(kioskExamService, 'completeSection')
      .mockResolvedValueOnce({
        ticketId: ticket.id,
        completedSection: nextSectionStates[0],
        nextSection: nextSectionStates[1],
        unusedSecondsCarriedOver: 0,
        activeSectionId: 'sec-2',
        allSectionsFinished: false,
        serverUtcNow: '2026-12-01T08:00:05.000Z',
        sectionStates: nextSectionStates,
      })

    render(<OfficialExamPage />)
    expect((await screen.findAllByText('Phần 1: Lý thuyết kiến trúc')).length).toBeGreaterThan(0)
    // Không lặp tiền tố "Phần 1: Phần 1:"
    expect(screen.queryByText(/Phần 1:\s*Phần 1:/i)).not.toBeInTheDocument()

    // Bắt đầu ghi âm Q1 trước khi đồng hồ phần 1 chạm mốc hết giờ + auto-flush (-3s)
    fireEvent.click(screen.getByRole('button', { name: 'Thu âm trả lời câu này' }))
    await waitFor(() => expect(questionRecorder.isRecording).toBe(true))

    // Tiến 6 giây (vượt mốc deadline 2s + 3s grace auto-flush trong cửa sổ 5s của BE)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(6_000)
    })

    await waitFor(() => expect(completeSectionSpy).toHaveBeenCalledTimes(1))
    expect(questionRecorder.stopRecording).toHaveBeenCalledTimes(1)
    expect(questionRecorder.cancelRecording).not.toHaveBeenCalled()
    expect(authorizeSpy).toHaveBeenCalledTimes(1)
    expect(uploadSpy).toHaveBeenCalledTimes(1)
    expect(submitAnswerSpy).toHaveBeenCalledWith(
      ticket.id,
      'q-1',
      expect.objectContaining({
        followUpIndex: 0,
        transcriptWhisper: 'Dependency Inversion giúp giảm phụ thuộc chặt giữa các tầng.',
      }),
      expect.any(Object),
    )
    expect(completeSectionSpy).toHaveBeenCalledWith(
      ticket.id,
      'sec-1',
      { reason: 'SECTION_TIMEOUT', confirmUnanswered: true },
      expect.any(Object),
    )
  })
})
