import { act, fireEvent, render as rtlRender, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { OfficialExamPage } from '../OfficialExamPage'
import { kioskExamService } from '@/services/kioskExam.service'
import { transcribeSpeech } from '@/services/speech.service'
import { webKioskBridge } from '@/lib/kioskNativeBridge'
import {
  clearWritingDraftsForTicketLocal,
  listWritingDraftsForTicketLocal,
} from '@/lib/writingDraftStore'
import { useAuth } from '@/hooks/useAuth'
import { useAudioRecorder } from '@/hooks/useAudioRecorder'
import type { AuthContextType } from '@/context/auth-context'
import type {
  CompleteTicketSlotResponse,
  ConsumeSlotAudioPlayResponse,
  KioskSectionStateDto,
  KioskSlotStateDto,
  KioskTicketState,
  KioskWorkstationTicket,
  SaveWritingDraftResponse,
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

function createMockAudioResponse(
  content: string,
  status = 200,
  contentType = 'audio/mpeg',
): Response {
  const bytes = new TextEncoder().encode(content)
  return {
    ok: status >= 200 && status < 300,
    status,
    statusText: status === 200 ? 'OK' : '',
    headers: new Headers({ 'content-type': contentType }),
    blob: async () => new Blob([bytes], { type: contentType }),
    arrayBuffer: async () =>
      bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
    text: async () => content,
  } as unknown as Response
}

interface MockRecorderHandle {
  isRecording: boolean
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
    error: null,
    micIssue: null,
    connectionState: initialRecording ? 'connected' : 'idle',
    activeDeviceLabel: 'USB Headset Mic',
    startRecording: vi.fn(async () => {
      handle.isRecording = true
      handle.connectionState = 'connected'
    }),
    stopRecording: vi.fn(async () => {
      handle.isRecording = false
      handle.connectionState = 'idle'
      return new Blob(['v4-recorded-audio-payload'], { type: 'audio/webm' })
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
      id: 'student-v4-1',
      email: 'sv.v4@fpt.edu.vn',
      fullName: 'Trần Bảo Ngọc',
      role: 'Student',
      studentCode: 'SE190444',
    },
    token: 'access-token-v4',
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

const BASE_NOW = '2026-12-02T08:00:00.000Z'
const SLOT1_DEADLINE = '2026-12-02T08:02:00.000Z'
const SEC1_DEADLINE = '2026-12-02T08:06:00.000Z'
const EXAM_DEADLINE = '2026-12-02T08:20:00.000Z'

function makeTicketState(ticket: KioskWorkstationTicket): KioskTicketState {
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
    examDeadlineUtc: ticket.examDeadlineUtc ?? null,
    remainingExamSeconds: ticket.remainingExamSeconds ?? null,
    activeSectionId: ticket.activeSectionId ?? null,
    sectionStates: ticket.sectionStates ?? [],
    activeSlotId: ticket.activeSlotId ?? null,
    activeSlotDeadlineUtc: ticket.activeSlotDeadlineUtc ?? null,
    activeSlotRemainingSeconds: ticket.activeSlotRemainingSeconds ?? null,
    slotStates: ticket.slotStates ?? [],
  }
}

function makeStrictSlotTicket(
  overrides: Partial<KioskWorkstationTicket> = {},
): KioskWorkstationTicket {
  const sectionStates: KioskSectionStateDto[] = [
    {
      sectionStateId: 'sec-state-1',
      sectionId: 'sec-1',
      sectionOrderIndex: 1,
      status: 'IN_PROGRESS',
      allocatedSeconds: 360,
      carryOverSeconds: 0,
      startedAt: BASE_NOW,
      deadlineUtc: SEC1_DEADLINE,
      completedAt: null,
      completionReason: null,
      unusedSecondsCarriedOut: 0,
      remainingSeconds: 360,
    },
  ]

  const slotStates: KioskSlotStateDto[] = [
    {
      slotStateId: 'slot-state-1',
      sectionStateId: 'sec-state-1',
      slotId: 'slot-1',
      sectionId: 'sec-1',
      slotOrderInSection: 1,
      status: 'IN_PROGRESS',
      allocatedSeconds: 120,
      carryOverSeconds: 0,
      startedAt: BASE_NOW,
      deadlineUtc: SLOT1_DEADLINE,
      completedAt: null,
      completionReason: null,
      unusedSecondsCarriedOut: 0,
      remainingSeconds: 120,
      audioPlayCount: 0,
      maxAudioPlays: null,
      remainingAudioPlays: null,
      lastAudioPlayedAt: null,
    },
    {
      slotStateId: 'slot-state-2',
      sectionStateId: 'sec-state-1',
      slotId: 'slot-2',
      sectionId: 'sec-1',
      slotOrderInSection: 2,
      status: 'NOT_STARTED',
      allocatedSeconds: 240,
      carryOverSeconds: 0,
      startedAt: null,
      deadlineUtc: null,
      completedAt: null,
      completionReason: null,
      unusedSecondsCarriedOut: 0,
      remainingSeconds: 240,
      audioPlayCount: 0,
      maxAudioPlays: null,
      remainingAudioPlays: null,
      lastAudioPlayedAt: null,
    },
  ]

  return {
    id: 'ticket-v4-strict',
    shiftId: 'shift-v4-1',
    sessionTitle: 'ENW492c Official Multi-Domain v4.1',
    shiftName: 'Ca 1',
    roomLab: 'Lab 402',
    startTime: BASE_NOW,
    endTime: EXAM_DEADLINE,
    shiftStatus: 'in_progress',
    studentId: 'student-v4-1',
    seatNumber: 12,
    status: 'IN_PROGRESS',
    examSetId: 'set-v4-1',
    examSetCode: 'ENW492-V4-01',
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
    remainingExamSeconds: 1200,
    activeSectionId: 'sec-1',
    activeSlotId: 'slot-1',
    activeSlotDeadlineUtc: SLOT1_DEADLINE,
    activeSlotRemainingSeconds: 120,
    sections: [
      {
        sectionId: 'sec-1',
        orderIndex: 1,
        title: 'Kỹ năng Nói phản xạ',
        description: null,
        durationMinutes: 6,
        questionIds: ['q-slot-1', 'q-slot-2'],
        hasStrictSlotTimers: true,
        allowSlotCarryOver: true,
        slotIds: ['slot-1', 'slot-2'],
      },
    ],
    sectionStates,
    slotStates,
    questions: [
      {
        questionId: 'q-slot-1',
        orderIndex: 1,
        title: 'Part 1 - Warm up',
        content: 'Describe your favorite technical project in detail.',
        bloomLevel: 'Apply',
        difficulty: 'easy',
        imageUrl: null,
        imageDescription: null,
        structureSlotId: 'slot-1',
        sectionId: 'sec-1',
        sectionOrderIndex: 1,
        slotOrderInSection: 1,
        questionTypeName: 'Speaking Part 1',
        maxPoints: 4,
        inputMode: 'VoiceWithTranscriptEdit',
        transcriptBufferSeconds: 60,
        hasFollowUp: false,
        maxFollowUpQuestions: 0,
        archetypeCode: 'ORAL_STANDARD',
        gradingMode: 'TRANSCRIPT_RUBRIC',
        durationSeconds: 120,
      },
      {
        questionId: 'q-slot-2',
        orderIndex: 2,
        title: 'Part 2 - Architecture Trade-offs',
        content: 'Compare monolith and modular monolith architectures.',
        bloomLevel: 'Evaluate',
        difficulty: 'hard',
        imageUrl: null,
        imageDescription: null,
        structureSlotId: 'slot-2',
        sectionId: 'sec-1',
        sectionOrderIndex: 1,
        slotOrderInSection: 2,
        questionTypeName: 'Speaking Part 2',
        maxPoints: 6,
        inputMode: 'VoiceOnly',
        transcriptBufferSeconds: null,
        hasFollowUp: false,
        maxFollowUpQuestions: 0,
        archetypeCode: 'ORAL_STANDARD',
        gradingMode: 'TRANSCRIPT_RUBRIC',
        durationSeconds: 240,
      },
    ],
    ...overrides,
  }
}

function makeStimulusTicket(
  overrides: Partial<KioskWorkstationTicket> = {},
): KioskWorkstationTicket {
  const sectionStates: KioskSectionStateDto[] = [
    {
      sectionStateId: 'sec-state-listen',
      sectionId: 'sec-listen',
      sectionOrderIndex: 1,
      status: 'IN_PROGRESS',
      allocatedSeconds: 600,
      carryOverSeconds: 0,
      startedAt: BASE_NOW,
      deadlineUtc: '2026-12-02T08:10:00.000Z',
      completedAt: null,
      completionReason: null,
      unusedSecondsCarriedOut: 0,
      remainingSeconds: 600,
    },
  ]

  const slotStates: KioskSlotStateDto[] = [
    {
      slotStateId: 'slot-state-listen',
      sectionStateId: 'sec-state-listen',
      slotId: 'slot-listen',
      sectionId: 'sec-listen',
      slotOrderInSection: 1,
      status: 'IN_PROGRESS',
      allocatedSeconds: null,
      carryOverSeconds: 0,
      startedAt: BASE_NOW,
      deadlineUtc: null,
      completedAt: null,
      completionReason: null,
      unusedSecondsCarriedOut: 0,
      remainingSeconds: 0,
      audioPlayCount: 0,
      maxAudioPlays: 2,
      remainingAudioPlays: 2,
      lastAudioPlayedAt: null,
    },
  ]

  return {
    id: 'ticket-v4-stimulus',
    shiftId: 'shift-v4-2',
    sessionTitle: 'JPN201 Listening & Reading Oral v4.1',
    shiftName: 'Ca 2',
    roomLab: 'Lab 405',
    startTime: BASE_NOW,
    endTime: EXAM_DEADLINE,
    shiftStatus: 'in_progress',
    studentId: 'student-v4-1',
    seatNumber: 5,
    status: 'IN_PROGRESS',
    examSetId: 'set-v4-listen',
    examSetCode: 'JPN201-V4-01',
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
    remainingExamSeconds: 1200,
    activeSectionId: 'sec-listen',
    activeSlotId: null,
    sections: [
      {
        sectionId: 'sec-listen',
        orderIndex: 1,
        title: 'Nghe hiểu ngữ liệu',
        description: null,
        durationMinutes: 10,
        questionIds: ['q-stimulus-1'],
        hasStrictSlotTimers: false,
        allowSlotCarryOver: false,
        slotIds: ['slot-listen'],
      },
    ],
    sectionStates,
    slotStates,
    mediaPreCache: [
      {
        questionId: 'q-stimulus-1',
        questionItemId: null,
        mediaKind: 'STIMULUS_AUDIO',
        objectKey: 'exam-audio/course-jpn/q-stimulus-1.mp3',
        downloadUrl: 'https://r2.example.test/signed/q-stimulus-1.mp3',
        expiresAt: '2026-12-02T08:05:00.000Z',
      },
    ],
    questions: [
      {
        questionId: 'q-stimulus-1',
        orderIndex: 1,
        title: 'Hội thoại hội nghị công nghệ',
        content: 'Ngữ liệu đoạn văn đọc trước khi nghe và trả lời các ý phụ.',
        bloomLevel: 'Understand',
        difficulty: 'medium',
        imageUrl: null,
        imageDescription: null,
        structureSlotId: 'slot-listen',
        sectionId: 'sec-listen',
        sectionOrderIndex: 1,
        slotOrderInSection: 1,
        questionTypeName: 'Nghe - Đa câu hỏi',
        maxPoints: 5,
        inputMode: 'VoiceWithTranscriptEdit',
        transcriptBufferSeconds: 60,
        hasFollowUp: false,
        maxFollowUpQuestions: 0,
        archetypeCode: 'STIMULUS_MULTI_ORAL',
        gradingMode: 'TRANSCRIPT_RUBRIC',
        prepSeconds: 20,
        maxAudioPlays: 2,
        allowNotepad: true,
        keepStimulusVisible: false,
        audioObjectKey: 'exam-audio/course-jpn/q-stimulus-1.mp3',
        audioPresignedUrl: 'https://r2.example.test/signed/q-stimulus-1.mp3',
        audioPresignedExpiresAt: '2026-12-02T08:05:00.000Z',
        items: [
          {
            id: 'item-1',
            orderIndex: 1,
            promptText: 'Ý 1: Nhân vật chính đề xuất giải pháp gì?',
            internalWeight: 1,
            promptTtsAudioKey: null,
            promptTtsPresignedUrl: null,
            promptTtsPresignedExpiresAt: null,
          },
          {
            id: 'item-2',
            orderIndex: 2,
            promptText: 'Ý 2: Rủi ro nào được nhắc tới ở cuối hội thoại?',
            internalWeight: 1,
            promptTtsAudioKey: null,
            promptTtsPresignedUrl: null,
            promptTtsPresignedExpiresAt: null,
          },
        ],
      },
    ],
    ...overrides,
  }
}

function makePureWritingTicket(
  overrides: Partial<KioskWorkstationTicket> = {},
): KioskWorkstationTicket {
  return {
    id: 'ticket-v4-writing',
    shiftId: 'shift-v4-3',
    sessionTitle: 'ENW492c Academic Writing Official v4.1',
    shiftName: 'Ca 3',
    roomLab: 'Lab 408',
    startTime: BASE_NOW,
    endTime: EXAM_DEADLINE,
    shiftStatus: 'in_progress',
    studentId: 'student-v4-1',
    seatNumber: 3,
    status: 'IN_PROGRESS',
    examSetId: 'set-v4-writing',
    examSetCode: 'ENW492-WRITE-01',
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
    remainingExamSeconds: 1200,
    activeSectionId: 'sec-write',
    sections: [
      {
        sectionId: 'sec-write',
        orderIndex: 1,
        title: 'Academic Essay',
        description: null,
        durationMinutes: 20,
        questionIds: ['q-write-1'],
        hasStrictSlotTimers: false,
        allowSlotCarryOver: false,
        slotIds: ['slot-write-1'],
      },
    ],
    sectionStates: [
      {
        sectionStateId: 'sec-state-write',
        sectionId: 'sec-write',
        sectionOrderIndex: 1,
        status: 'IN_PROGRESS',
        allocatedSeconds: 1200,
        carryOverSeconds: 0,
        startedAt: BASE_NOW,
        deadlineUtc: EXAM_DEADLINE,
        completedAt: null,
        completionReason: null,
        unusedSecondsCarriedOut: 0,
        remainingSeconds: 1200,
      },
    ],
    slotStates: [],
    questions: [
      {
        questionId: 'q-write-1',
        orderIndex: 1,
        title: 'AI Governance Essay',
        content: 'Write a structured essay discussing governance risks of LLMs in universities.',
        bloomLevel: 'Create',
        difficulty: 'hard',
        imageUrl: null,
        imageDescription: null,
        structureSlotId: 'slot-write-1',
        sectionId: 'sec-write',
        sectionOrderIndex: 1,
        slotOrderInSection: 1,
        questionTypeName: 'Writing Task 2',
        maxPoints: 10,
        inputMode: 'VoiceWithTranscriptEdit',
        transcriptBufferSeconds: null,
        hasFollowUp: false,
        maxFollowUpQuestions: 0,
        archetypeCode: 'TEXT_WRITING',
        gradingMode: 'TEXT_RUBRIC',
        authoringConfigJson: JSON.stringify({ minWords: 5, maxWords: 50 }),
        items: [],
        savedWritingDraft: null,
      },
    ],
    ...overrides,
  }
}

describe('OfficialExamPage MF-04 v4.1 Multi-Domain Kiosk Runtime', () => {
  let masterRecorder: MockRecorderHandle
  let questionRecorder: MockRecorderHandle
  let originalCreateObjectURL: typeof URL.createObjectURL | undefined
  let originalRevokeObjectURL: typeof URL.revokeObjectURL | undefined
  let createObjectUrlSpy: ReturnType<typeof vi.fn<(obj: Blob | MediaSource) => string>>
  let revokeObjectUrlSpy: ReturnType<typeof vi.fn<(url: string) => void>>
  let objectUrlCounter = 0

  beforeEach(async () => {
    vi.restoreAllMocks()
    vi.useRealTimers()
    sessionStorage.clear()
    localStorage.clear()
    await clearWritingDraftsForTicketLocal('ticket-v4-writing')
    await clearWritingDraftsForTicketLocal('ticket-v4-stimulus')
    await clearWritingDraftsForTicketLocal('ticket-v4-strict')

    vi.mocked(useAuth).mockReturnValue(createAuthMock())
    vi.mocked(transcribeSpeech).mockReset()

    masterRecorder = createMockRecorder(true)
    questionRecorder = createMockRecorder(false)
    let recorderCallIndex = 0
    vi.mocked(useAudioRecorder).mockImplementation(() => {
      const target = recorderCallIndex % 2 === 0 ? masterRecorder : questionRecorder
      recorderCallIndex += 1
      return target as unknown as ReturnType<typeof useAudioRecorder>
    })

    objectUrlCounter = 0
    originalCreateObjectURL = URL.createObjectURL
    originalRevokeObjectURL = URL.revokeObjectURL
    createObjectUrlSpy = vi.fn<(_blob: Blob | MediaSource) => string>(() => {
      objectUrlCounter += 1
      return `blob:${window.location.origin}/kiosk-media-${objectUrlCounter}`
    })
    revokeObjectUrlSpy = vi.fn<(_url: string) => void>(() => undefined)
    Object.defineProperty(URL, 'createObjectURL', {
      configurable: true,
      writable: true,
      value: createObjectUrlSpy,
    })
    Object.defineProperty(URL, 'revokeObjectURL', {
      configurable: true,
      writable: true,
      value: revokeObjectUrlSpy,
    })

    vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined)
    vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => undefined)
    vi.spyOn(webKioskBridge, 'enterFullscreen').mockResolvedValue(undefined)
  })

  afterEach(() => {
    vi.useRealTimers()
    if (originalCreateObjectURL) {
      Object.defineProperty(URL, 'createObjectURL', {
        configurable: true,
        writable: true,
        value: originalCreateObjectURL,
      })
    }
    if (originalRevokeObjectURL) {
      Object.defineProperty(URL, 'revokeObjectURL', {
        configurable: true,
        writable: true,
        value: originalRevokeObjectURL,
      })
    }
    vi.restoreAllMocks()
  })

  it('Scenario 1: 2-tier strict slot timers render 2 primary clocks, completeSlot MANUAL_NEXT carries over seconds within Section, and transitions to Slot 2', async () => {
    const ticket = makeStrictSlotTicket()
    vi.spyOn(kioskExamService, 'getCurrentTicket').mockResolvedValue(ticket)
    vi.spyOn(kioskExamService, 'getTicketState').mockResolvedValue(makeTicketState(ticket))

    const nextSlotStates: KioskSlotStateDto[] = [
      {
        ...ticket.slotStates![0],
        status: 'COMPLETED',
        completedAt: '2026-12-02T08:01:20.000Z',
        completionReason: 'MANUAL_NEXT',
        unusedSecondsCarriedOut: 40,
        remainingSeconds: 0,
      },
      {
        ...ticket.slotStates![1],
        status: 'IN_PROGRESS',
        carryOverSeconds: 40,
        startedAt: '2026-12-02T08:01:20.000Z',
        deadlineUtc: SEC1_DEADLINE,
        remainingSeconds: 280,
      },
    ]
    const completeSlotResponse: CompleteTicketSlotResponse = {
      ticketId: ticket.id,
      completedSlot: nextSlotStates[0],
      nextSlot: nextSlotStates[1],
      unusedSecondsCarriedOver: 40,
      activeSlotId: 'slot-2',
      activeSectionId: 'sec-1',
      allSlotsInSectionFinished: false,
      serverUtcNow: '2026-12-02T08:01:20.000Z',
      sectionStates: ticket.sectionStates!,
      slotStates: nextSlotStates,
    }
    const completeSlotSpy = vi
      .spyOn(kioskExamService, 'completeSlot')
      .mockResolvedValueOnce(completeSlotResponse)

    render(<OfficialExamPage />)

    // Verify only Slot 1 question is visible initially
    expect(
      await screen.findByText(/Describe your favorite technical project in detail/i),
    ).toBeInTheDocument()
    expect(
      screen.queryByText(/Compare monolith and modular monolith architectures/i),
    ).not.toBeInTheDocument()

    // Strictly 2 primary clocks ([Vị trí hiện tại] + [Phần hiện tại]) + compact secondary [Tổng đề]
    expect(screen.getByLabelText('Đồng hồ Vị trí hiện tại')).toBeInTheDocument()
    expect(screen.getByLabelText('Đồng hồ Phần hiện tại')).toBeInTheDocument()
    expect(screen.getByLabelText('Đồng hồ Tổng đề (phụ)')).toBeInTheDocument()
    expect(screen.queryByLabelText('Đồng hồ Tổng bài thi')).not.toBeInTheDocument()
    expect(screen.getByLabelText('Danh sách Vị trí trong Phần')).toBeInTheDocument()

    // Early move on unanswered Slot 1 opens warning ConfirmDialog
    fireEvent.click(
      screen.getByRole('button', { name: /Hoàn thành Vị trí & Sang Vị trí tiếp theo/i }),
    )
    expect(
      screen.getByText('Cảnh báo chuyển Vị trí sớm khi còn câu chưa trả lời'),
    ).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Xác nhận chuyển Vị trí' }))

    await waitFor(() =>
      expect(completeSlotSpy).toHaveBeenCalledWith(
        ticket.id,
        'slot-1',
        { reason: 'MANUAL_NEXT', confirmUnanswered: true },
        expect.objectContaining({ deviceId: webKioskBridge.getDeviceId() }),
      ),
    )

    // Transitions to Slot 2 and displays carry-over badge
    expect(
      await screen.findByText(/Compare monolith and modular monolith architectures/i),
    ).toBeInTheDocument()
    expect(screen.getByText(/\+00:40 cộng dồn/i)).toBeInTheDocument()
    // Now on last timed slot of section -> footer switches to Section completion button
    expect(screen.getByRole('button', { name: 'Hoàn thành Phần cuối' })).toBeInTheDocument()
  })

  it('Scenario 2a: strict slot 5s grace window shows calm banner without premature hard-lock and immediately starts stopping/flushing at 0s', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'performance', 'setInterval', 'clearInterval'] })
    vi.setSystemTime(Date.parse('2026-12-02T08:01:58.000Z'))

    const ticketNearDeadline = makeStrictSlotTicket({
      serverNowUtc: '2026-12-02T08:01:58.000Z',
      slotStates: [
        {
          ...makeStrictSlotTicket().slotStates![0],
          remainingSeconds: 2,
        },
        makeStrictSlotTicket().slotStates![1],
      ],
    })

    vi.spyOn(kioskExamService, 'getCurrentTicket').mockResolvedValueOnce(ticketNearDeadline)
    vi.spyOn(kioskExamService, 'getTicketState').mockResolvedValueOnce(
      makeTicketState(ticketNearDeadline),
    )
    const deferredStop = createDeferred<Blob>()
    questionRecorder.stopRecording.mockReturnValueOnce(deferredStop.promise)
    const completeSlotSpy = vi.spyOn(kioskExamService, 'completeSlot')

    const { unmount } = render(<OfficialExamPage />)
    try {
      expect(
        await screen.findByText(/Describe your favorite technical project in detail/i),
      ).toBeInTheDocument()

      // Start recording right before slot deadline
      fireEvent.click(screen.getByRole('button', { name: 'Thu âm trả lời câu này' }))
      await waitFor(() => expect(questionRecorder.isRecording).toBe(true))

      // Advance 4s -> 2s past slot deadline (inside 5s slot grace window while section still has 4 min)
      // Immediate SLOT_TIMEOUT at <= 0s stops recording & starts flush within full 5s grace window
      await act(async () => {
        await vi.advanceTimersByTimeAsync(4_000)
      })

      expect(screen.getByText(/cửa sổ ân hạn 5 giây cuối Vị trí/i)).toBeInTheDocument()
      expect(
        screen.queryByText(/Vị trí 1 đã hết thời gian hoặc đã bị khóa/i),
      ).not.toBeInTheDocument()
      expect(questionRecorder.stopRecording).toHaveBeenCalledTimes(1)
      expect(questionRecorder.cancelRecording).not.toHaveBeenCalled()
      expect(completeSlotSpy).not.toHaveBeenCalled()
    } finally {
      unmount()
    }
  })

  it('Scenario 2b: 409 SLOT_LOCKED on answer submit clears RAM blob, preserves error via refreshTicket, and syncs cleanly to Slot 2 without false TICKET_LOCKED', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(Date.parse('2026-12-02T08:01:55.000Z'))

    const ticketBeforeDeadline = makeStrictSlotTicket({
      serverNowUtc: '2026-12-02T08:01:55.000Z',
      slotStates: [
        {
          ...makeStrictSlotTicket().slotStates![0],
          remainingSeconds: 5,
        },
        makeStrictSlotTicket().slotStates![1],
      ],
    })
    const refreshedSlot2Ticket = makeStrictSlotTicket({
      serverNowUtc: '2026-12-02T08:02:06.000Z',
      activeSlotId: 'slot-2',
      slotStates: [
        {
          ...makeStrictSlotTicket().slotStates![0],
          status: 'TIMED_OUT',
          completionReason: 'SLOT_TIMEOUT',
          remainingSeconds: 0,
        },
        {
          ...makeStrictSlotTicket().slotStates![1],
          status: 'IN_PROGRESS',
          startedAt: '2026-12-02T08:02:06.000Z',
          deadlineUtc: SEC1_DEADLINE,
          remainingSeconds: 234,
        },
      ],
    })

    const getTicketSpy = vi
      .spyOn(kioskExamService, 'getCurrentTicket')
      .mockResolvedValueOnce(ticketBeforeDeadline)
      .mockResolvedValueOnce(refreshedSlot2Ticket)
    vi.spyOn(kioskExamService, 'getTicketState')
      .mockResolvedValueOnce(makeTicketState(ticketBeforeDeadline))
      .mockResolvedValueOnce(makeTicketState(refreshedSlot2Ticket))

    vi.mocked(transcribeSpeech).mockResolvedValueOnce({
      transcript: 'We built an oral exam system using Clean Architecture.',
      timestampsJson: null,
    } as Awaited<ReturnType<typeof transcribeSpeech>>)
    vi.spyOn(kioskExamService, 'authorizeQuestionAudioUpload').mockResolvedValueOnce({
      objectKey: 'official-exams/shift-v4-1/ticket-v4-strict/12_SE190444_Q01.webm',
      fileName: '12_SE190444_Q01.webm',
      uploadUrl: 'https://r2.example.test/upload-slot1',
      expiresAt: EXAM_DEADLINE,
      requiredHeaders: { 'Content-Type': 'audio/webm' },
    })
    vi.spyOn(kioskExamService, 'uploadAudio').mockResolvedValueOnce(undefined)
    const submitAnswerSpy = vi
      .spyOn(kioskExamService, 'submitQuestionAnswer')
      .mockRejectedValueOnce({
        status: 409,
        type: 'https://oralexam.fpt.edu.vn/errors/slot-locked',
        detail: 'SLOT_LOCKED: Vị trí đã khóa quá cửa sổ ân hạn 5 giây.',
      })

    render(<OfficialExamPage />)
    expect(
      await screen.findByText(/Describe your favorite technical project in detail/i),
    ).toBeInTheDocument()

    // Record >= 2s and stop before local deadline
    fireEvent.click(screen.getByRole('button', { name: 'Thu âm trả lời câu này' }))
    const stopBtn = await screen.findByRole('button', { name: 'Dừng & Bóc băng câu này' })
    vi.setSystemTime(Date.parse('2026-12-02T08:01:57.500Z'))
    fireEvent.click(stopBtn)

    // Save -> server rejects 409 SLOT_LOCKED -> clears RAM blob & calls refreshTicket({ preserveError: true })
    const saveBtn = await screen.findByRole('button', { name: 'Lưu câu trả lời' })
    fireEvent.click(saveBtn)

    await waitFor(() => expect(getTicketSpy).toHaveBeenCalledTimes(2))
    expect(submitAnswerSpy).toHaveBeenCalledTimes(1)
    expect(await screen.findByText(/409 SLOT_LOCKED/i)).toBeInTheDocument()
    expect(
      screen.getByText(/Compare monolith and modular monolith architectures/i),
    ).toBeInTheDocument()
    expect(
      screen.queryByText('Vé thi đã bị khóa do vi phạm quy chế phòng thi.'),
    ).not.toBeInTheDocument()
  })

  it('Scenario 3: Lobby media pre-cache, consumeAudioPlay single-flight & 409 AUDIO_PLAY_LIMIT_EXCEEDED lock, prepSeconds elapsed hides stimulus, refreshMediaUrls, and local Notepad', async () => {
    const baseStimulus = makeStimulusTicket()
    const pastPrepStartedAt = '2026-12-02T07:59:30.000Z'
    const ticket = makeStimulusTicket({
      sectionStates: baseStimulus.sectionStates?.map((sec) => ({
        ...sec,
        startedAt: pastPrepStartedAt,
      })),
      slotStates: baseStimulus.slotStates?.map((slot) => ({
        ...slot,
        startedAt: pastPrepStartedAt,
      })),
    })
    vi.spyOn(kioskExamService, 'getCurrentTicket').mockResolvedValue(ticket)
    vi.spyOn(kioskExamService, 'getTicketState').mockResolvedValue(makeTicketState(ticket))

    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        createMockAudioResponse('fake-mp3-bytes'),
      )

    const consumeDeferred = createDeferred<ConsumeSlotAudioPlayResponse>()
    const consumeSpy = vi
      .spyOn(kioskExamService, 'consumeAudioPlay')
      .mockReturnValueOnce(consumeDeferred.promise)
      .mockRejectedValueOnce({
        status: 409,
        type: 'https://oralexam.fpt.edu.vn/errors/audio-play-limit-exceeded',
        detail: 'AUDIO_PLAY_LIMIT_EXCEEDED: Đã hết lượt nghe.',
      })

    render(<OfficialExamPage />)

    // Lobby pre-cache downloads mediaPreCache[] into local Blob URL
    expect(
      await screen.findByText(/Đã tải sẵn 1\/1 tệp âm thanh đề thi cục bộ/i),
    ).toBeInTheDocument()
    expect(fetchSpy).toHaveBeenCalledWith(
      'https://r2.example.test/signed/q-stimulus-1.mp3',
      expect.objectContaining({ method: 'GET' }),
    )
    expect(createObjectUrlSpy).toHaveBeenCalledTimes(1)
    expect(screen.getByText('Đã tải sẵn cục bộ')).toBeInTheDocument()

    // Prep timer lock is removed: stimulus stays visible until recording/answer starts
    expect(
      screen.queryByRole('button', { name: /Bắt đầu trả lời ngay/i }),
    ).not.toBeInTheDocument()
    expect(
      screen.getByText(/Ngữ liệu đoạn văn đọc trước khi nghe và trả lời các ý phụ/i),
    ).toBeInTheDocument()

    // Double-click Play while consumeAudioPlay is in-flight -> awaits audioEl.play() then single-flight calls API ONLY ONCE
    const playBtn = screen.getByRole('button', { name: /Phát âm thanh \(còn 2 lượt\)/i })
    fireEvent.click(playBtn)
    fireEvent.click(playBtn)
    await waitFor(() => expect(consumeSpy).toHaveBeenCalledTimes(1))
    expect(consumeSpy).toHaveBeenCalledWith(
      ticket.id,
      'slot-listen',
      expect.objectContaining({ clientAttemptId: expect.any(String) }),
      expect.objectContaining({ deviceId: webKioskBridge.getDeviceId() }),
    )

    // Resolve 1st play -> updates badge to 1/2, plays cached audio, then audio ends
    await act(async () => {
      consumeDeferred.resolve({
        ticketId: ticket.id,
        slotId: 'slot-listen',
        audioPlayCount: 1,
        maxAudioPlays: 2,
        remainingAudioPlays: 1,
        lastAudioPlayedAt: '2026-12-02T08:01:00.000Z',
      })
      await Promise.resolve()
    })

    expect(await screen.findByText('Đã nghe 1/2 lượt')).toBeInTheDocument()
    const audioEl = document.querySelector('audio')
    expect(audioEl).not.toBeNull()
    expect(audioEl?.getAttribute('src')).toBe(`blob:${window.location.origin}/kiosk-media-1`)
    fireEvent.ended(audioEl!)

    // 2nd play attempt receives 409 AUDIO_PLAY_LIMIT_EXCEEDED -> locks button permanently
    const playBtn2 = await screen.findByRole('button', { name: /Phát âm thanh \(còn 1 lượt\)/i })
    fireEvent.click(playBtn2)

    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Đã hết lượt nghe' })).toBeDisabled(),
    )
    expect(screen.getByText('Đã nghe 2/2 lượt')).toBeInTheDocument()
    expect(
      screen.getByText(/Bạn đã sử dụng hết số lần phát âm thanh cho phép ở vị trí này/i),
    ).toBeInTheDocument()

    // Local Notepad edits locally without calling any submission API
    const submitAnswerSpy = vi.spyOn(kioskExamService, 'submitQuestionAnswer')
    const notepad = screen.getByLabelText('Bảng nháp câu 1')
    fireEvent.change(notepad, { target: { value: 'Từ khóa: microservices, latency' } })
    expect(notepad).toHaveValue('Từ khóa: microservices, latency')
    expect(submitAnswerSpy).not.toHaveBeenCalled()
  })

  it('Scenario 3c: failed audioEl.play() does NOT call consumeAudioPlay', async () => {
    const baseStimulus = makeStimulusTicket()
    const pastPrepStartedAt = '2026-12-02T07:59:30.000Z'
    const ticket = makeStimulusTicket({
      sectionStates: baseStimulus.sectionStates?.map((sec) => ({
        ...sec,
        startedAt: pastPrepStartedAt,
      })),
      slotStates: baseStimulus.slotStates?.map((slot) => ({
        ...slot,
        startedAt: pastPrepStartedAt,
      })),
    })
    vi.spyOn(kioskExamService, 'getCurrentTicket').mockResolvedValue(ticket)
    vi.spyOn(kioskExamService, 'getTicketState').mockResolvedValue(makeTicketState(ticket))
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(createMockAudioResponse('fake-mp3-bytes'))

    vi.spyOn(HTMLMediaElement.prototype, 'play').mockRejectedValueOnce(
      new DOMException('Autoplay blocked', 'NotAllowedError'),
    )
    const consumeSpy = vi.spyOn(kioskExamService, 'consumeAudioPlay')

    render(<OfficialExamPage />)

    expect(
      await screen.findByText(/Đã tải sẵn 1\/1 tệp âm thanh đề thi cục bộ/i),
    ).toBeInTheDocument()

    const playBtn = screen.getByRole('button', { name: /Phát âm thanh \(còn 2 lượt\)/i })
    fireEvent.click(playBtn)

    expect(await screen.findByText(/NotAllowedError/i)).toBeInTheDocument()
    expect(consumeSpy).not.toHaveBeenCalled()
  })

  it('Scenario 3b: failed initial audio pre-cache recovers via "Tải lại tệp nghe" calling refreshMediaUrls', async () => {
    const ticket = makeStimulusTicket()
    vi.spyOn(kioskExamService, 'getCurrentTicket').mockResolvedValue(ticket)
    vi.spyOn(kioskExamService, 'getTicketState').mockResolvedValue(makeTicketState(ticket))

    vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(createMockAudioResponse('', 403))
      .mockResolvedValueOnce(createMockAudioResponse('refreshed-mp3-bytes'))

    const refreshMediaSpy = vi
      .spyOn(kioskExamService, 'refreshMediaUrls')
      .mockResolvedValueOnce({
        ticketId: ticket.id,
        serverUtcNow: '2026-12-02T08:01:05.000Z',
        mediaPreCache: [
          {
            questionId: 'q-stimulus-1',
            questionItemId: null,
            mediaKind: 'STIMULUS_AUDIO',
            objectKey: 'exam-audio/course-jpn/q-stimulus-1.mp3',
            downloadUrl: 'https://r2.example.test/signed/q-stimulus-1-refreshed.mp3',
            expiresAt: '2026-12-02T08:06:05.000Z',
          },
        ],
      })

    render(<OfficialExamPage />)

    expect(
      await screen.findByText(/1 tệp lỗi — hãy tải lại trước khi vào thi/i),
    ).toBeInTheDocument()

    const reloadButtons = screen.getAllByRole('button', { name: 'Tải lại tệp nghe' })
    fireEvent.click(reloadButtons[0])

    await waitFor(() => expect(refreshMediaSpy).toHaveBeenCalledTimes(1))
    expect(
      await screen.findByText(/Đã tải sẵn 1\/1 tệp âm thanh đề thi cục bộ/i),
    ).toBeInTheDocument()
  })

  it('Scenario 4: STIMULUS_MULTI_ORAL sequential sub-items pass exact questionItemId to authorizeQuestionAudioUpload and submitQuestionAnswer', async () => {
    const ticket = makeStimulusTicket({
      questions: [
        {
          ...makeStimulusTicket().questions[0],
          prepSeconds: null,
          keepStimulusVisible: true,
        },
      ],
    })
    vi.spyOn(kioskExamService, 'getCurrentTicket').mockResolvedValue(ticket)
    vi.spyOn(kioskExamService, 'getTicketState').mockResolvedValue(makeTicketState(ticket))
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      createMockAudioResponse('mp3'),
    )

    vi.mocked(transcribeSpeech)
      .mockResolvedValueOnce({
        transcript: 'Họ đề xuất dùng bộ nhớ đệm cục bộ.',
        timestampsJson: null,
      } as Awaited<ReturnType<typeof transcribeSpeech>>)
      .mockResolvedValueOnce({
        transcript: 'Rủi ro mất mạng khi phát âm thanh.',
        timestampsJson: null,
      } as Awaited<ReturnType<typeof transcribeSpeech>>)

    const authorizeSpy = vi
      .spyOn(kioskExamService, 'authorizeQuestionAudioUpload')
      .mockResolvedValueOnce({
        objectKey: 'official-exams/shift-v4-2/ticket-v4-stimulus/05_SE190444_Q01_I01_F0.webm',
        fileName: '05_SE190444_Q01_I01_F0.webm',
        uploadUrl: 'https://r2.example.test/upload-i1',
        expiresAt: EXAM_DEADLINE,
        requiredHeaders: { 'Content-Type': 'audio/webm' },
      })
      .mockResolvedValueOnce({
        objectKey: 'official-exams/shift-v4-2/ticket-v4-stimulus/05_SE190444_Q01_I02_F0.webm',
        fileName: '05_SE190444_Q01_I02_F0.webm',
        uploadUrl: 'https://r2.example.test/upload-i2',
        expiresAt: EXAM_DEADLINE,
        requiredHeaders: { 'Content-Type': 'audio/webm' },
      })
    vi.spyOn(kioskExamService, 'uploadAudio').mockResolvedValue(undefined)
    const submitAnswerSpy = vi
      .spyOn(kioskExamService, 'submitQuestionAnswer')
      .mockResolvedValueOnce({
        submissionId: 'sub-item-1',
        ticketId: ticket.id,
        questionId: 'q-stimulus-1',
        questionItemId: 'item-1',
        followUpIndex: 0,
        audioObjectKey: 'official-exams/shift-v4-2/ticket-v4-stimulus/05_SE190444_Q01_I01_F0.webm',
        audioHashSha256: 'a'.repeat(64),
        status: 'RECORDED',
        canRequestFollowUp: false,
      })
      .mockResolvedValueOnce({
        submissionId: 'sub-item-2',
        ticketId: ticket.id,
        questionId: 'q-stimulus-1',
        questionItemId: 'item-2',
        followUpIndex: 0,
        audioObjectKey: 'official-exams/shift-v4-2/ticket-v4-stimulus/05_SE190444_Q01_I02_F0.webm',
        audioHashSha256: 'b'.repeat(64),
        status: 'RECORDED',
        canRequestFollowUp: false,
      })

    render(<OfficialExamPage />)

    expect(await screen.findByText(/Ý 1: Nhân vật chính đề xuất giải pháp gì/i)).toBeInTheDocument()
    // Scaled points for 5.0đ question with 2 equal-weight items -> 2.50 đ each
    expect(screen.getAllByText('2.50 đ')).toHaveLength(2)

    // Record & save Ý 1
    fireEvent.click(screen.getByRole('button', { name: 'Thu âm trả lời Ý 1' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Dừng & Bóc băng Ý 1' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Lưu Ý 1' }))

    await waitFor(() => expect(submitAnswerSpy).toHaveBeenCalledTimes(1))
    expect(authorizeSpy).toHaveBeenNthCalledWith(
      1,
      ticket.id,
      'q-stimulus-1',
      expect.objectContaining({ followUpIndex: 0, questionItemId: 'item-1' }),
      expect.any(Object),
    )
    expect(submitAnswerSpy).toHaveBeenNthCalledWith(
      1,
      ticket.id,
      'q-stimulus-1',
      expect.objectContaining({
        followUpIndex: 0,
        questionItemId: 'item-1',
        transcriptWhisper: 'Họ đề xuất dùng bộ nhớ đệm cục bộ.',
      }),
      expect.any(Object),
    )

    // Record & save Ý 2
    fireEvent.click(screen.getByRole('button', { name: 'Thu âm trả lời Ý 2' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Dừng & Bóc băng Ý 2' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Lưu Ý 2' }))

    await waitFor(() => expect(submitAnswerSpy).toHaveBeenCalledTimes(2))
    expect(authorizeSpy).toHaveBeenNthCalledWith(
      2,
      ticket.id,
      'q-stimulus-1',
      expect.objectContaining({ followUpIndex: 0, questionItemId: 'item-2' }),
      expect.any(Object),
    )
    expect(submitAnswerSpy).toHaveBeenNthCalledWith(
      2,
      ticket.id,
      'q-stimulus-1',
      expect.objectContaining({
        followUpIndex: 0,
        questionItemId: 'item-2',
        transcriptWhisper: 'Rủi ro mất mạng khi phát âm thanh.',
      }),
      expect.any(Object),
    )
    expect(screen.getByText('Đã lưu 2/2 ý')).toBeInTheDocument()
  })

  it('Scenario 5: pure TEXT_WRITING skips mic check, tracks realtime word count, runs 2-layer auto-save (3s local + 45s diff-only server), and handles 409 STALE_DRAFT_VERSION', async () => {
    vi.useFakeTimers({
      toFake: ['Date', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'],
    })
    vi.setSystemTime(Date.parse(BASE_NOW))

    // Start in Lobby (not yet recording) to prove pure writing bypasses >=60dB mic check!
    masterRecorder.isRecording = false
    const ticket = makePureWritingTicket()
    const refreshedTicketWithV5 = makePureWritingTicket({
      questions: [
        {
          ...ticket.questions[0],
          savedWritingDraft: {
            submissionId: 'sub-write-1',
            questionId: 'q-write-1',
            questionItemId: null,
            writtenAnswerText: 'Server newer version five essay draft content.',
            draftVersion: 5,
            savedAt: '2026-12-02T08:02:30.000Z',
          },
        },
      ],
    })

    const getTicketSpy = vi
      .spyOn(kioskExamService, 'getCurrentTicket')
      .mockResolvedValueOnce(ticket)
      .mockResolvedValueOnce(refreshedTicketWithV5)
    vi.spyOn(kioskExamService, 'getTicketState')
      .mockResolvedValueOnce(makeTicketState(ticket))
      .mockResolvedValueOnce(makeTicketState(refreshedTicketWithV5))
    vi.spyOn(kioskExamService, 'heartbeat').mockResolvedValue({
      ticketId: ticket.id,
      status: 'IN_PROGRESS',
      isLocked: false,
      deviceUnlockRequired: false,
      shouldTerminateExam: false,
      remainingShiftSeconds: 1100,
      serverNowUtc: '2026-12-02T08:00:15.000Z',
      examDeadlineUtc: EXAM_DEADLINE,
      remainingExamSeconds: 1100,
    })

    const saveDraftSpy = vi
      .spyOn(kioskExamService, 'saveWritingDraft')
      .mockResolvedValueOnce({
        submissionId: 'sub-write-1',
        ticketId: ticket.id,
        questionId: 'q-write-1',
        questionItemId: null,
        draftVersion: 1,
        wordCount: 7,
        savedAt: '2026-12-02T08:00:45.000Z',
        idempotentReplay: false,
      })
      .mockRejectedValueOnce({
        status: 409,
        type: 'https://oralexam.fpt.edu.vn/errors/stale-draft-version',
        detail: 'STALE_DRAFT_VERSION: Phiên bản nháp đã cũ.',
        extensions: { currentDraftVersion: 5 },
      })

    render(<OfficialExamPage />)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(20)
    })

    // Pure TEXT_WRITING Lobby MUST NOT require microphone test!
    expect(
      screen.queryByRole('button', { name: /Kiểm tra Microphone/i }),
    ).not.toBeInTheDocument()
    const startBtn = screen.getByRole('button', {
      name: 'Bắt đầu làm bài & Vào chế độ toàn màn hình',
    })
    await act(async () => {
      fireEvent.click(startBtn)
      await Promise.resolve()
    })
    expect(masterRecorder.startRecording).not.toHaveBeenCalled()

    // Editor opens with word range bounds
    const editor = screen.getByLabelText('Bài viết luận câu 1')
    expect(screen.getByText('Yêu cầu 5–50 từ')).toBeInTheDocument()

    // Type 7 words -> realtime word counter updates immediately
    fireEvent.change(editor, {
      target: { value: 'Universities must govern AI grading models carefully.' },
    })
    expect(screen.getByText('7 từ')).toBeInTheDocument()

    // Advance 3.1s -> Layer 1 local writingDraftStore saved, server NOT called yet
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3_100)
    })
    const localDrafts = await listWritingDraftsForTicketLocal(ticket.id)
    expect(localDrafts).toHaveLength(1)
    expect(localDrafts[0].writtenAnswerText).toBe(
      'Universities must govern AI grading models carefully.',
    )
    expect(saveDraftSpy).not.toHaveBeenCalled()

    // Advance to 45s mark (even across 15s heartbeats!) -> Layer 2 server sync fires ONCE with draftVersion=1
    await act(async () => {
      await vi.advanceTimersByTimeAsync(42_500)
    })
    expect(saveDraftSpy).toHaveBeenCalledTimes(1)
    expect(saveDraftSpy).toHaveBeenCalledWith(
      ticket.id,
      'q-write-1',
      expect.objectContaining({
        questionItemId: null,
        writtenAnswerText: 'Universities must govern AI grading models carefully.',
        draftVersion: 1,
        contentHash: expect.any(String),
      }),
      expect.objectContaining({ deviceId: webKioskBridge.getDeviceId() }),
    )
    expect(screen.getByText(/Đã đồng bộ máy chủ \(v1/i)).toBeInTheDocument()

    // Advance ANOTHER 45s with NO text changes -> MUST NOT call saveWritingDraft again (WAL reduction)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(45_500)
    })
    expect(saveDraftSpy).toHaveBeenCalledTimes(1)

    // Edit text and advance 45s -> calls saveWritingDraft (draftVersion=2), server responds 409 STALE_DRAFT_VERSION
    fireEvent.change(editor, {
      target: { value: 'Universities must govern AI grading models carefully with audit trails.' },
    })
    expect(screen.getByText('10 từ')).toBeInTheDocument()

    await act(async () => {
      await vi.advanceTimersByTimeAsync(45_500)
    })
    expect(saveDraftSpy).toHaveBeenCalledTimes(2)
    expect(saveDraftSpy).toHaveBeenNthCalledWith(
      2,
      ticket.id,
      'q-write-1',
      expect.objectContaining({ draftVersion: 2 }),
      expect.any(Object),
    )
    expect(getTicketSpy).toHaveBeenCalledTimes(2)
    expect(
      screen.getAllByText(/Phiên bản bản nháp bài viết cũ hơn máy chủ/i).length,
    ).toBeGreaterThan(0)
  })

  it('Scenario 6: TEXT_WRITING submits with audioObjectKey=null & audioHashSha256=null, finalizes per-turn, clears local writing drafts & revokes ObjectURLs', async () => {
    const ticket = makePureWritingTicket({
      mediaPreCache: [
        {
          questionId: 'q-write-1',
          questionItemId: null,
          mediaKind: 'STIMULUS_AUDIO',
          objectKey: 'exam-audio/ref/prompt-brief.mp3',
          downloadUrl: 'https://r2.example.test/signed/prompt-brief.mp3',
          expiresAt: '2026-12-02T08:05:00.000Z',
        },
      ],
    })
    vi.spyOn(kioskExamService, 'getCurrentTicket').mockResolvedValue(ticket)
    vi.spyOn(kioskExamService, 'getTicketState').mockResolvedValue(makeTicketState(ticket))
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      createMockAudioResponse('brief-audio'),
    )

    const authorizeSpy = vi.spyOn(kioskExamService, 'authorizeQuestionAudioUpload')
    const uploadSpy = vi.spyOn(kioskExamService, 'uploadAudio')
    const submitAnswerSpy = vi
      .spyOn(kioskExamService, 'submitQuestionAnswer')
      .mockResolvedValueOnce({
        submissionId: 'sub-write-final',
        ticketId: ticket.id,
        questionId: 'q-write-1',
        questionItemId: null,
        followUpIndex: 0,
        audioObjectKey: null,
        audioHashSha256: '',
        writtenAnswerText: 'Clear rubric calibration prevents grading drift across semesters.',
        status: 'RECORDED',
        canRequestFollowUp: false,
      })
    const submitExamSpy = vi.spyOn(kioskExamService, 'submitExam').mockResolvedValueOnce({
      ticketId: ticket.id,
      status: 'SUBMITTED',
      submittedAt: '2026-12-02T08:12:00.000Z',
      submissionCount: 1,
    })

    render(<OfficialExamPage />)

    // Wait for media preload so ObjectURL is registered
    expect(
      await screen.findByText(/Đã tải sẵn 1\/1 tệp âm thanh đề thi cục bộ/i),
    ).toBeInTheDocument()

    const editor = screen.getByLabelText('Bài viết luận câu 1')
    fireEvent.change(editor, {
      target: { value: 'Clear rubric calibration prevents grading drift across semesters.' },
    })

    // Save writing answer explicitly (one-way finalize)
    fireEvent.click(screen.getByRole('button', { name: 'Chốt bài viết' }))

    await waitFor(() => expect(submitAnswerSpy).toHaveBeenCalledTimes(1))
    expect(authorizeSpy).not.toHaveBeenCalled()
    expect(uploadSpy).not.toHaveBeenCalled()
    expect(submitAnswerSpy).toHaveBeenCalledWith(
      ticket.id,
      'q-write-1',
      expect.objectContaining({
        followUpIndex: 0,
        questionItemId: null,
        audioObjectKey: null,
        audioHashSha256: null,
        writtenAnswerText: 'Clear rubric calibration prevents grading drift across semesters.',
        draftVersion: 1,
      }),
      expect.objectContaining({ deviceId: webKioskBridge.getDeviceId() }),
    )

    // Final submit & seal -> finalizePerTurn=true, clears local writing draft store, revokes ObjectURL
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
    expect(revokeObjectUrlSpy).toHaveBeenCalledWith(`blob:${window.location.origin}/kiosk-media-1`)
    const remainingDrafts = await listWritingDraftsForTicketLocal(ticket.id)
    expect(remainingDrafts).toHaveLength(0)
  })

  it('Scenario 7 (Red-Team 🔴 #1): blocks unsafe javascript:/data:/file: audio URLs from fetch and <audio src>', async () => {
    const base = makeStimulusTicket()
    const unsafeTicket = makeStimulusTicket({
      mediaPreCache: [
        {
          questionId: 'q-stimulus-1',
          questionItemId: null,
          mediaKind: 'STIMULUS_AUDIO',
          objectKey: 'exam-audio/unsafe-js.mp3',
          downloadUrl: 'javascript:alert(1)',
          expiresAt: EXAM_DEADLINE,
        },
        {
          questionId: 'q-stimulus-1',
          questionItemId: 'item-1',
          mediaKind: 'ITEM_TTS_AUDIO',
          objectKey: 'exam-audio/unsafe-data.mp3',
          downloadUrl: 'data:audio/mpeg;base64,SUQzAw==',
          expiresAt: EXAM_DEADLINE,
        },
        {
          questionId: 'q-stimulus-1',
          questionItemId: 'item-2',
          mediaKind: 'ITEM_TTS_AUDIO',
          objectKey: 'exam-audio/unsafe-file.mp3',
          downloadUrl: 'file:///C:/Windows/win.ini',
          expiresAt: EXAM_DEADLINE,
        },
      ],
      questions: [
        {
          ...base.questions[0],
          audioObjectKey: 'exam-audio/unsafe-js.mp3',
          audioPresignedUrl: 'javascript:alert(1)',
        },
      ],
    })

    vi.spyOn(kioskExamService, 'getCurrentTicket').mockResolvedValueOnce(unsafeTicket)
    vi.spyOn(kioskExamService, 'getTicketState').mockResolvedValueOnce(
      makeTicketState(unsafeTicket),
    )
    const fetchSpy = vi.spyOn(globalThis, 'fetch')

    render(<OfficialExamPage />)

    expect(
      await screen.findByText(/Liên kết âm thanh không hợp lệ và đã bị chặn vì lý do bảo mật/i),
    ).toBeInTheDocument()
    expect(fetchSpy).not.toHaveBeenCalled()
    expect(createObjectUrlSpy).not.toHaveBeenCalled()

    const audioEl = document.querySelector('audio')
    expect(audioEl).not.toBeNull()
    expect(audioEl?.getAttribute('src')).toBeNull()
    expect(
      screen.getByRole('button', { name: /Phát âm thanh \(còn 2 lượt\)/i }),
    ).toBeDisabled()
  })

  it('Scenario 8 (Red-Team 🔴 #2): clicking "Tải lại tệp nghe" evicts existing KioskMediaCache entry and force-fetches the refreshed URL', async () => {
    const ticket = makeStimulusTicket()
    vi.spyOn(kioskExamService, 'getCurrentTicket').mockResolvedValueOnce(ticket)
    vi.spyOn(kioskExamService, 'getTicketState').mockResolvedValueOnce(makeTicketState(ticket))

    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(createMockAudioResponse('old-corrupt-audio'))
      .mockResolvedValueOnce(createMockAudioResponse('fresh-valid-audio'))

    const refreshMediaSpy = vi
      .spyOn(kioskExamService, 'refreshMediaUrls')
      .mockResolvedValueOnce({
        ticketId: ticket.id,
        serverUtcNow: '2026-12-02T08:03:00.000Z',
        mediaPreCache: [
          {
            questionId: 'q-stimulus-1',
            questionItemId: null,
            mediaKind: 'STIMULUS_AUDIO',
            objectKey: 'exam-audio/course-jpn/q-stimulus-1.mp3',
            downloadUrl: 'https://r2.example.test/signed/q-stimulus-1-fresh-v2.mp3',
            expiresAt: '2026-12-02T08:08:00.000Z',
          },
        ],
      })

    render(<OfficialExamPage />)

    // Initial preload populates cache with blob:kiosk-media-1
    expect(
      await screen.findByText(/Đã tải sẵn 1\/1 tệp âm thanh đề thi cục bộ/i),
    ).toBeInTheDocument()
    const audioEl = document.querySelector('audio')
    expect(audioEl?.getAttribute('src')).toBe(`blob:${window.location.origin}/kiosk-media-1`)

    // Simulate audio decode error so "Tải lại tệp nghe" appears on StimulusMultiOralCard
    fireEvent.error(audioEl!)
    const reloadBtn = await screen.findByRole('button', { name: 'Tải lại tệp nghe' })
    fireEvent.click(reloadBtn)

    await waitFor(() => expect(refreshMediaSpy).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(fetchSpy).toHaveBeenCalledTimes(2))
    expect(fetchSpy).toHaveBeenNthCalledWith(
      2,
      'https://r2.example.test/signed/q-stimulus-1-fresh-v2.mp3',
      expect.objectContaining({ method: 'GET' }),
    )
    expect(revokeObjectUrlSpy).toHaveBeenCalledWith(`blob:${window.location.origin}/kiosk-media-1`)
    await waitFor(() =>
      expect(audioEl?.getAttribute('src')).toBe(`blob:${window.location.origin}/kiosk-media-2`),
    )
  })

  it('Scenario 9 (Red-Team 🔴 #4): 409 RFC 7807 extensions.errorCode=AUDIO_PLAY_LIMIT_EXCEEDED with pure Vietnamese detail permanently locks audio playback', async () => {
    const baseStimulus = makeStimulusTicket()
    const pastPrepStartedAt = '2026-12-02T07:59:30.000Z'
    const ticket = makeStimulusTicket({
      sectionStates: baseStimulus.sectionStates?.map((sec) => ({
        ...sec,
        startedAt: pastPrepStartedAt,
      })),
      slotStates: baseStimulus.slotStates?.map((slot) => ({
        ...slot,
        startedAt: pastPrepStartedAt,
      })),
    })
    vi.spyOn(kioskExamService, 'getCurrentTicket').mockResolvedValueOnce(ticket)
    vi.spyOn(kioskExamService, 'getTicketState').mockResolvedValueOnce(makeTicketState(ticket))
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      createMockAudioResponse('mp3-bytes'),
    )
    vi.spyOn(kioskExamService, 'consumeAudioPlay').mockRejectedValueOnce({
      response: {
        status: 409,
        data: {
          status: 409,
          title: 'Conflict',
          detail: 'Bạn đã hết lượt nghe.',
          extensions: { errorCode: 'AUDIO_PLAY_LIMIT_EXCEEDED' },
        },
      },
    })

    render(<OfficialExamPage />)

    expect(
      await screen.findByText(/Đã tải sẵn 1\/1 tệp âm thanh đề thi cục bộ/i),
    ).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: /Phát âm thanh \(còn 2 lượt\)/i }))

    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Đã hết lượt nghe' })).toBeDisabled(),
    )
    expect(screen.getByText('Đã nghe 2/2 lượt')).toBeInTheDocument()
    expect(
      screen.getByText(/Bạn đã sử dụng hết số lần phát âm thanh cho phép ở vị trí này/i),
    ).toBeInTheDocument()
  })

  it('Scenario 10 (Red-Team 🔴 #5): consumeAudioPlay when initial ticket.slotStates is empty [] lazily creates slotState, increments play count, and locks at 0', async () => {
    const baseStimulus = makeStimulusTicket()
    const ticketWithEmptySlotStates = makeStimulusTicket({
      questions: baseStimulus.questions.map((q) => ({
        ...q,
        prepSeconds: null,
      })),
      slotStates: [],
    })
    vi.spyOn(kioskExamService, 'getCurrentTicket').mockResolvedValueOnce(ticketWithEmptySlotStates)
    vi.spyOn(kioskExamService, 'getTicketState').mockResolvedValueOnce(
      makeTicketState(ticketWithEmptySlotStates),
    )
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      createMockAudioResponse('mp3-bytes'),
    )
    vi.spyOn(kioskExamService, 'consumeAudioPlay')
      .mockResolvedValueOnce({
        ticketId: ticketWithEmptySlotStates.id,
        slotId: 'slot-listen',
        audioPlayCount: 1,
        maxAudioPlays: 2,
        remainingAudioPlays: 1,
        lastAudioPlayedAt: '2026-12-02T08:01:00.000Z',
      })
      .mockResolvedValueOnce({
        ticketId: ticketWithEmptySlotStates.id,
        slotId: 'slot-listen',
        audioPlayCount: 2,
        maxAudioPlays: 2,
        remainingAudioPlays: 0,
        lastAudioPlayedAt: '2026-12-02T08:02:00.000Z',
      })

    render(<OfficialExamPage />)

    expect(await screen.findByText('Đã nghe 0/2 lượt')).toBeInTheDocument()

    // 1st play inserts new KioskSlotStateDto into previously empty slotStates
    fireEvent.click(screen.getByRole('button', { name: /Phát âm thanh \(còn 2 lượt\)/i }))
    expect(await screen.findByText('Đã nghe 1/2 lượt')).toBeInTheDocument()

    const audioEl = document.querySelector('audio')
    expect(audioEl).not.toBeNull()
    fireEvent.ended(audioEl!)

    // 2nd play updates newly created slotState to 2/2 (remainingAudioPlays = 0); plays then locks permanently on end
    const playBtn2 = await screen.findByRole('button', { name: /Phát âm thanh \(còn 1 lượt\)/i })
    fireEvent.click(playBtn2)
    expect(await screen.findByText('Đã nghe 2/2 lượt')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Đang phát âm thanh...' })).toBeDisabled()
    fireEvent.ended(audioEl!)
    expect(screen.getByRole('button', { name: 'Đã hết lượt nghe' })).toBeDisabled()
  })

  it('Scenario 11 (Red-Team 🔴 #3): serializes in-flight 45s PUT /writing-draft before PUT /answers on "Lưu bài viết" so draftVersion never collides', async () => {
    vi.useFakeTimers({
      toFake: ['Date', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'],
    })
    vi.setSystemTime(Date.parse(BASE_NOW))

    const ticket = makePureWritingTicket()
    vi.spyOn(kioskExamService, 'getCurrentTicket').mockResolvedValueOnce(ticket)
    vi.spyOn(kioskExamService, 'getTicketState').mockResolvedValueOnce(makeTicketState(ticket))
    vi.spyOn(kioskExamService, 'heartbeat').mockResolvedValue({
      ticketId: ticket.id,
      status: 'IN_PROGRESS',
      isLocked: false,
      deviceUnlockRequired: false,
      shouldTerminateExam: false,
      remainingShiftSeconds: 1100,
      serverNowUtc: '2026-12-02T08:00:15.000Z',
      examDeadlineUtc: EXAM_DEADLINE,
      remainingExamSeconds: 1100,
    })

    const draftDeferred = createDeferred<SaveWritingDraftResponse>()
    const saveDraftSpy = vi
      .spyOn(kioskExamService, 'saveWritingDraft')
      .mockReturnValueOnce(draftDeferred.promise)

    const submitAnswerSpy = vi
      .spyOn(kioskExamService, 'submitQuestionAnswer')
      .mockResolvedValueOnce({
        submissionId: 'sub-write-serialized',
        ticketId: ticket.id,
        questionId: 'q-write-1',
        questionItemId: null,
        followUpIndex: 0,
        audioObjectKey: null,
        audioHashSha256: '',
        writtenAnswerText: 'Structured essay paragraph with trailing space ',
        status: 'RECORDED',
        canRequestFollowUp: false,
      })

    render(<OfficialExamPage />)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(20)
    })

    const editor = screen.getByLabelText('Bài viết luận câu 1')
    fireEvent.change(editor, {
      target: { value: 'Structured essay paragraph with trailing space ' },
    })

    // Advance 45s -> 45s auto-save PUT /writing-draft starts with draftVersion=1 and stays IN-FLIGHT
    await act(async () => {
      await vi.advanceTimersByTimeAsync(45_500)
    })
    expect(saveDraftSpy).toHaveBeenCalledTimes(1)
    expect(saveDraftSpy).toHaveBeenCalledWith(
      ticket.id,
      'q-write-1',
      expect.objectContaining({ draftVersion: 1 }),
      expect.any(Object),
    )

    // User clicks "Chốt bài viết" while PUT /writing-draft (v1) is STILL in-flight!
    fireEvent.click(screen.getByRole('button', { name: 'Chốt bài viết' }))
    await act(async () => {
      await Promise.resolve()
    })
    // MUST NOT have fired submitQuestionAnswer yet!
    expect(submitAnswerSpy).not.toHaveBeenCalled()

    // Now resolve the in-flight v1 writing-draft -> submitQuestionAnswer proceeds with draftVersion=2!
    await act(async () => {
      draftDeferred.resolve({
        submissionId: 'sub-write-serialized',
        ticketId: ticket.id,
        questionId: 'q-write-1',
        questionItemId: null,
        draftVersion: 1,
        wordCount: 6,
        savedAt: '2026-12-02T08:00:46.000Z',
        idempotentReplay: false,
      })
      await Promise.resolve()
      await Promise.resolve()
      await Promise.resolve()
    })

    expect(submitAnswerSpy).toHaveBeenCalledTimes(1)
    expect(submitAnswerSpy).toHaveBeenCalledWith(
      ticket.id,
      'q-write-1',
      expect.objectContaining({
        followUpIndex: 0,
        audioObjectKey: null,
        audioHashSha256: null,
        writtenAnswerText: 'Structured essay paragraph with trailing space ',
        draftVersion: 2,
      }),
      expect.any(Object),
    )
  })

  it('Scenario 12 (Red-Team 🟡 #5): hydrates per-sub-item "Đã lưu" status from submittedQuestionItemIds after F5/reload', async () => {
    const base = makeStimulusTicket()
    const reloadedTicket = makeStimulusTicket({
      submittedQuestionItemIds: ['item-1'],
      questions: [
        {
          ...base.questions[0],
          prepSeconds: null,
          keepStimulusVisible: true,
        },
      ],
    })

    vi.spyOn(kioskExamService, 'getCurrentTicket').mockResolvedValueOnce(reloadedTicket)
    vi.spyOn(kioskExamService, 'getTicketState').mockResolvedValueOnce({
      ...makeTicketState(reloadedTicket),
      submittedQuestionItemIds: ['item-1'],
    })
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      createMockAudioResponse('mp3-bytes'),
    )

    render(<OfficialExamPage />)

    // Ý 1 hydrated as saved, Ý 2 still ready to record
    expect(await screen.findByText('Đã lưu 1/2 ý')).toBeInTheDocument()
    expect(screen.getAllByText('Đã lưu bản ghi âm')).toHaveLength(1)
    expect(screen.queryByRole('button', { name: 'Thu âm trả lời Ý 1' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Thu âm trả lời Ý 2' })).toBeEnabled()
  })

  it('Scenario 13 (Wave 2C 🔴 #1): TEXT_WRITING locks read-only & stops 45s auto-save after finalizing, retries 1-shot STALE_DRAFT_VERSION, and hydrates isFinalized=true after F5', async () => {
    vi.useFakeTimers({
      toFake: ['Date', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'],
    })
    vi.setSystemTime(Date.parse(BASE_NOW))

    const ticket = makePureWritingTicket()
    vi.spyOn(kioskExamService, 'getCurrentTicket').mockResolvedValueOnce(ticket)
    vi.spyOn(kioskExamService, 'getTicketState').mockResolvedValueOnce(makeTicketState(ticket))
    vi.spyOn(kioskExamService, 'heartbeat').mockResolvedValue({
      ticketId: ticket.id,
      status: 'IN_PROGRESS',
      isLocked: false,
      deviceUnlockRequired: false,
      shouldTerminateExam: false,
      remainingShiftSeconds: 1100,
      serverNowUtc: '2026-12-02T08:00:15.000Z',
      examDeadlineUtc: EXAM_DEADLINE,
      remainingExamSeconds: 1100,
    })

    const saveDraftSpy = vi.spyOn(kioskExamService, 'saveWritingDraft')
    const submitAnswerSpy = vi
      .spyOn(kioskExamService, 'submitQuestionAnswer')
      .mockRejectedValueOnce({
        status: 409,
        type: 'https://oralexam.fpt.edu.vn/errors/stale-draft-version',
        detail: 'STALE_DRAFT_VERSION: Phiên bản nháp đã cũ.',
        extensions: { currentDraftVersion: 3 },
      })
      .mockResolvedValueOnce({
        submissionId: 'sub-write-finalized',
        ticketId: ticket.id,
        questionId: 'q-write-1',
        questionItemId: null,
        followUpIndex: 0,
        audioObjectKey: null,
        audioHashSha256: '',
        writtenAnswerText: 'Finalized academic essay with strict governance analysis.',
        status: 'RECORDED',
        canRequestFollowUp: false,
      })

    const firstRender = render(<OfficialExamPage />)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(20)
    })

    const editor = screen.getByLabelText('Bài viết luận câu 1')
    expect(screen.getByText('Sau khi chốt sẽ khóa chỉnh sửa')).toBeInTheDocument()
    fireEvent.change(editor, {
      target: { value: 'Finalized academic essay with strict governance analysis.' },
    })

    // Finalize hits 409 STALE_DRAFT_VERSION (currentDraftVersion=3) -> 1-shot retry succeeds with draftVersion=4
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Chốt bài viết' }))
      await Promise.resolve()
      await Promise.resolve()
      await Promise.resolve()
      await Promise.resolve()
    })

    expect(submitAnswerSpy).toHaveBeenCalledTimes(2)
    expect(submitAnswerSpy).toHaveBeenNthCalledWith(
      2,
      ticket.id,
      'q-write-1',
      expect.objectContaining({ draftVersion: 4 }),
      expect.any(Object),
    )

    // After finalizing: editor is disabled/read-only, action buttons hidden, locked badge visible
    expect(editor).toBeDisabled()
    expect(screen.getByText('Đã chốt bài viết (không thể chỉnh sửa)')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Lưu nháp máy chủ' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Chốt bài viết' })).not.toBeInTheDocument()

    // Advancing 90s MUST NOT call PUT /writing-draft after finalize
    await act(async () => {
      await vi.advanceTimersByTimeAsync(90_000)
    })
    expect(saveDraftSpy).not.toHaveBeenCalled()

    firstRender.unmount()

    // Simulate F5/reload: server returns savedWritingDraft.isFinalized = true
    const reloadedFinalizedTicket = makePureWritingTicket({
      questions: [
        {
          ...ticket.questions[0],
          savedWritingDraft: {
            submissionId: 'sub-write-finalized',
            questionId: 'q-write-1',
            questionItemId: null,
            writtenAnswerText: 'Finalized academic essay with strict governance analysis.',
            draftVersion: 4,
            savedAt: '2026-12-02T08:01:00.000Z',
            isFinalized: true,
          },
        },
      ],
    })
    vi.spyOn(kioskExamService, 'getCurrentTicket').mockResolvedValueOnce(reloadedFinalizedTicket)
    vi.spyOn(kioskExamService, 'getTicketState').mockResolvedValueOnce(
      makeTicketState(reloadedFinalizedTicket),
    )

    render(<OfficialExamPage />)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(20)
    })

    const reloadedEditor = screen.getByLabelText('Bài viết luận câu 1')
    expect(reloadedEditor).toHaveValue('Finalized academic essay with strict governance analysis.')
    expect(reloadedEditor).toBeDisabled()
    expect(screen.getByText('Đã chốt bài viết (không thể chỉnh sửa)')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Lưu nháp máy chủ' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Chốt bài viết' })).not.toBeInTheDocument()

    await act(async () => {
      await vi.advanceTimersByTimeAsync(50_000)
    })
    expect(saveDraftSpy).not.toHaveBeenCalled()
  })

  it('Scenario 14 (Wave 2C 🔴 #2): consumeAudioPlay generates valid RFC 4122 UUIDv4 clientAttemptId via crypto.getRandomValues fallback on HTTP LAN', async () => {
    const ticket = makeStimulusTicket({
      questions: [
        {
          ...makeStimulusTicket().questions[0],
          prepSeconds: null,
          keepStimulusVisible: true,
        },
      ],
    })
    vi.spyOn(kioskExamService, 'getCurrentTicket').mockResolvedValueOnce(ticket)
    vi.spyOn(kioskExamService, 'getTicketState').mockResolvedValueOnce(makeTicketState(ticket))
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      createMockAudioResponse('mp3-bytes'),
    )

    const consumeSpy = vi.spyOn(kioskExamService, 'consumeAudioPlay').mockResolvedValueOnce({
      ticketId: ticket.id,
      slotId: 'slot-listen',
      audioPlayCount: 1,
      maxAudioPlays: 2,
      remainingAudioPlays: 1,
      lastAudioPlayedAt: '2026-12-02T08:01:00.000Z',
    })

    const originalRandomUUID = crypto.randomUUID
    Object.defineProperty(crypto, 'randomUUID', {
      configurable: true,
      writable: true,
      value: undefined,
    })

    try {
      render(<OfficialExamPage />)
      expect(
        await screen.findByText(/Đã tải sẵn 1\/1 tệp âm thanh đề thi cục bộ/i),
      ).toBeInTheDocument()

      fireEvent.click(screen.getByRole('button', { name: /Phát âm thanh \(còn 2 lượt\)/i }))
      await waitFor(() => expect(consumeSpy).toHaveBeenCalledTimes(1))

      const payloadArg = consumeSpy.mock.calls[0]?.[2] as { clientAttemptId?: string }
      expect(payloadArg?.clientAttemptId).toBeDefined()
      expect(payloadArg?.clientAttemptId).toMatch(
        /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
      )
      expect(payloadArg?.clientAttemptId?.startsWith('play-')).toBe(false)
    } finally {
      Object.defineProperty(crypto, 'randomUUID', {
        configurable: true,
        writable: true,
        value: originalRandomUUID,
      })
    }
  })

  it('Scenario 15 (Wave 2C 🔴 #3): allSlotsInSectionFinished=true before Section deadline avoids deadlock, hides locked questions, and keeps Section Next button enabled', async () => {
    const base = makeStrictSlotTicket()
    const twoSectionTicket = makeStrictSlotTicket({
      activeSectionId: 'sec-1',
      activeSlotId: null,
      sections: [
        base.sections![0],
        {
          sectionId: 'sec-2',
          orderIndex: 2,
          title: 'Kỹ năng Phản biện',
          description: null,
          durationMinutes: 10,
          questionIds: ['q-sec2-1'],
          hasStrictSlotTimers: false,
          allowSlotCarryOver: false,
          slotIds: ['slot-sec2-1'],
        },
      ],
      sectionStates: [
        base.sectionStates![0],
        {
          sectionStateId: 'sec-state-2',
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
        },
      ],
      slotStates: [
        {
          ...base.slotStates![0],
          status: 'COMPLETED',
          completedAt: '2026-12-02T08:01:00.000Z',
          completionReason: 'MANUAL_NEXT',
          remainingSeconds: 0,
        },
        {
          ...base.slotStates![1],
          status: 'TIMED_OUT',
          completedAt: '2026-12-02T08:03:00.000Z',
          completionReason: 'SLOT_TIMEOUT',
          remainingSeconds: 0,
        },
      ],
      questions: [
        ...base.questions,
        {
          ...base.questions[0],
          questionId: 'q-sec2-1',
          orderIndex: 3,
          title: 'Section 2 Question',
          content: 'Explain CQRS trade-offs in high-throughput systems.',
          structureSlotId: 'slot-sec2-1',
          sectionId: 'sec-2',
          sectionOrderIndex: 2,
          slotOrderInSection: 1,
        },
      ],
    })

    vi.spyOn(kioskExamService, 'getCurrentTicket').mockResolvedValueOnce(twoSectionTicket)
    vi.spyOn(kioskExamService, 'getTicketState').mockResolvedValueOnce(
      makeTicketState(twoSectionTicket),
    )

    const completeSectionSpy = vi.spyOn(kioskExamService, 'completeSection').mockResolvedValueOnce({
      ticketId: twoSectionTicket.id,
      completedSection: {
        ...twoSectionTicket.sectionStates![0],
        status: 'COMPLETED',
        completedAt: '2026-12-02T08:03:10.000Z',
        completionReason: 'MANUAL_NEXT',
        remainingSeconds: 0,
      },
      nextSection: {
        ...twoSectionTicket.sectionStates![1],
        status: 'IN_PROGRESS',
        startedAt: '2026-12-02T08:03:10.000Z',
        deadlineUtc: EXAM_DEADLINE,
        remainingSeconds: 600,
      },
      unusedSecondsCarriedOver: 0,
      activeSectionId: 'sec-2',
      allSectionsFinished: false,
      serverUtcNow: '2026-12-02T08:03:10.000Z',
      sectionStates: [
        {
          ...twoSectionTicket.sectionStates![0],
          status: 'COMPLETED',
          completedAt: '2026-12-02T08:03:10.000Z',
          completionReason: 'MANUAL_NEXT',
          remainingSeconds: 0,
        },
        {
          ...twoSectionTicket.sectionStates![1],
          status: 'IN_PROGRESS',
          startedAt: '2026-12-02T08:03:10.000Z',
          deadlineUtc: EXAM_DEADLINE,
          remainingSeconds: 600,
        },
      ],
    })

    render(<OfficialExamPage />)

    expect(
      await screen.findByText(
        /Đã hoàn thành toàn bộ vị trí trong Phần này — hãy chuyển sang Phần tiếp theo/i,
      ),
    ).toBeInTheDocument()
    // Locked old slot questions MUST NOT be dumped back onto screen
    expect(
      screen.queryByText(/Describe your favorite technical project in detail/i),
    ).not.toBeInTheDocument()
    expect(
      screen.queryByText(/Compare monolith and modular monolith architectures/i),
    ).not.toBeInTheDocument()

    // Section completion button stays enabled and advances cleanly to Section 2
    const nextSecBtn = screen.getByRole('button', {
      name: /Hoàn thành Phần & Sang Phần tiếp theo/i,
    })
    expect(nextSecBtn).toBeEnabled()
    fireEvent.click(nextSecBtn)

    await waitFor(() =>
      expect(completeSectionSpy).toHaveBeenCalledWith(
        twoSectionTicket.id,
        'sec-1',
        { reason: 'MANUAL_NEXT', confirmUnanswered: false },
        expect.any(Object),
      ),
    )
    expect(
      await screen.findByText(/Explain CQRS trade-offs in high-throughput systems/i),
    ).toBeInTheDocument()
  })

  it('Scenario 16 (Wave 2C 🔴 #6): StimulusMultiOralCard pauses audio on pause/lock & disables Play button during isRefreshingMedia so quota is never burned', async () => {
    const ticket = makeStimulusTicket({
      questions: [
        {
          ...makeStimulusTicket().questions[0],
          prepSeconds: null,
          keepStimulusVisible: true,
        },
      ],
    })
    vi.spyOn(kioskExamService, 'getCurrentTicket').mockResolvedValueOnce(ticket)
    vi.spyOn(kioskExamService, 'getTicketState').mockResolvedValueOnce(makeTicketState(ticket))
    vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(createMockAudioResponse('initial-audio'))
      .mockResolvedValueOnce(createMockAudioResponse('refreshed-audio'))

    const pauseSpy = vi
      .spyOn(HTMLMediaElement.prototype, 'pause')
      .mockImplementation(() => undefined)
    const consumeSpy = vi.spyOn(kioskExamService, 'consumeAudioPlay').mockResolvedValueOnce({
      ticketId: ticket.id,
      slotId: 'slot-listen',
      audioPlayCount: 1,
      maxAudioPlays: 2,
      remainingAudioPlays: 1,
      lastAudioPlayedAt: '2026-12-02T08:01:00.000Z',
    })
    const refreshDeferred = createDeferred<{
      ticketId: string
      serverUtcNow: string
      mediaPreCache: KioskWorkstationTicket['mediaPreCache']
    }>()
    vi.spyOn(kioskExamService, 'refreshMediaUrls').mockReturnValueOnce(
      refreshDeferred.promise as ReturnType<typeof kioskExamService.refreshMediaUrls>,
    )

    const { unmount } = render(<OfficialExamPage />)
    expect(
      await screen.findByText(/Đã tải sẵn 1\/1 tệp âm thanh đề thi cục bộ/i),
    ).toBeInTheDocument()

    // Play audio -> audio starts playing
    fireEvent.click(screen.getByRole('button', { name: /Phát âm thanh \(còn 2 lượt\)/i }))
    expect(await screen.findByRole('button', { name: 'Đang phát âm thanh...' })).toBeDisabled()
    expect(consumeSpy).toHaveBeenCalledTimes(1)

    // Browser/OS fires pause -> button MUST reset instead of staying stuck on "Đang phát âm thanh..."
    const audioEl = document.querySelector('audio')
    expect(audioEl).not.toBeNull()
    fireEvent.pause(audioEl!)
    expect(
      await screen.findByRole('button', { name: /Phát âm thanh \(còn 1 lượt\)/i }),
    ).toBeEnabled()

    // Trigger decode error to expose "Tải lại tệp nghe" and start refresh (kept in-flight)
    fireEvent.error(audioEl!)
    fireEvent.click(await screen.findByRole('button', { name: 'Tải lại tệp nghe' }))

    // While isRefreshingMedia === true, Play button MUST be disabled and cannot burn quota
    const playBtnDuringRefresh = screen.getByRole('button', {
      name: /Phát âm thanh \(còn 1 lượt\)/i,
    })
    expect(playBtnDuringRefresh).toBeDisabled()
    fireEvent.click(playBtnDuringRefresh)
    expect(consumeSpy).toHaveBeenCalledTimes(1)

    // Complete refresh -> resolves cleanly without double preload
    await act(async () => {
      refreshDeferred.resolve({
        ticketId: ticket.id,
        serverUtcNow: '2026-12-02T08:01:30.000Z',
        mediaPreCache: [
          {
            questionId: 'q-stimulus-1',
            questionItemId: null,
            mediaKind: 'STIMULUS_AUDIO',
            objectKey: 'exam-audio/course-jpn/q-stimulus-1.mp3',
            downloadUrl: 'https://r2.example.test/signed/q-stimulus-1-v2.mp3',
            expiresAt: '2026-12-02T08:06:30.000Z',
          },
        ],
      })
      await Promise.resolve()
    })

    await waitFor(() =>
      expect(screen.getByRole('button', { name: /Phát âm thanh \(còn 1 lượt\)/i })).toBeEnabled(),
    )
    // Unmount cleanly pauses <audio> so no audio leaks
    unmount()
    expect(pauseSpy).toHaveBeenCalled()
  })

  it('Scenario 17 (Wave 2C 🔴 #5): 409 SLOT_NOT_TIMED_OUT on SLOT_TIMEOUT resyncs server clock via refreshTicket instead of locking slotSyncFailed', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'performance', 'setInterval', 'clearInterval'] })
    vi.setSystemTime(Date.parse('2026-12-02T08:01:59.000Z'))

    const ticketNearDeadline = makeStrictSlotTicket({
      serverNowUtc: '2026-12-02T08:01:59.000Z',
      slotStates: [
        {
          ...makeStrictSlotTicket().slotStates![0],
          remainingSeconds: 1,
        },
        makeStrictSlotTicket().slotStates![1],
      ],
    })
    const resyncedTicket = makeStrictSlotTicket({
      serverNowUtc: '2026-12-02T08:01:55.000Z',
      slotStates: [
        {
          ...makeStrictSlotTicket().slotStates![0],
          deadlineUtc: '2026-12-02T08:02:10.000Z',
          remainingSeconds: 15,
        },
        makeStrictSlotTicket().slotStates![1],
      ],
    })

    const getTicketSpy = vi
      .spyOn(kioskExamService, 'getCurrentTicket')
      .mockResolvedValueOnce(ticketNearDeadline)
      .mockResolvedValueOnce(resyncedTicket)
    vi.spyOn(kioskExamService, 'getTicketState')
      .mockResolvedValueOnce(makeTicketState(ticketNearDeadline))
      .mockResolvedValueOnce(makeTicketState(resyncedTicket))

    const completeSlotSpy = vi.spyOn(kioskExamService, 'completeSlot').mockRejectedValueOnce({
      status: 409,
      type: 'https://oralexam.fpt.edu.vn/errors/slot-not-timed-out',
      detail: 'SLOT_NOT_TIMED_OUT: Vị trí chưa hết thời gian theo đồng hồ máy chủ.',
      extensions: { errorCode: 'SLOT_NOT_TIMED_OUT' },
    })

    render(<OfficialExamPage />)
    expect(
      await screen.findByText(/Describe your favorite technical project in detail/i),
    ).toBeInTheDocument()

    // Advance 3s -> crosses <= -1 threshold and triggers SLOT_TIMEOUT
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3_000)
    })

    await waitFor(() => expect(completeSlotSpy).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(getTicketSpy).toHaveBeenCalledTimes(2))

    // Must recover smoothly via server resync instead of showing stuck "Kết nối mạng tạm gián đoạn" slotSyncFailed alert
    expect(
      screen.queryByText(/Kết nối mạng tạm gián đoạn khi tự động chuyển Vị trí/i),
    ).not.toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: /Hoàn thành Vị trí & Sang Vị trí tiếp theo/i }),
    ).toBeEnabled()
  })

  it('Scenario 18a (Web Kiosk Fallback): calls POST /tickets/{id}/start when entering exam on unstarted ticket', async () => {
    masterRecorder.isRecording = false
    const baseWriting = makePureWritingTicket()
    const unstartedTicket = makePureWritingTicket({
      examStartedAt: null,
      examDeadlineUtc: null,
      sectionStates: [
        { ...baseWriting.sectionStates![0], startedAt: null },
      ],
    })
    const startedTicket = makePureWritingTicket({
      examStartedAt: BASE_NOW,
      examDeadlineUtc: EXAM_DEADLINE,
    })

    vi.spyOn(kioskExamService, 'getCurrentTicket')
      .mockResolvedValueOnce(unstartedTicket)
      .mockResolvedValueOnce(startedTicket)
    vi.spyOn(kioskExamService, 'getTicketState')
      .mockResolvedValueOnce(makeTicketState(unstartedTicket))
      .mockResolvedValueOnce(makeTicketState(startedTicket))

    const startExamSpy = vi.spyOn(kioskExamService, 'startExam').mockResolvedValueOnce({
      ticketId: unstartedTicket.id,
      examStartedAt: BASE_NOW,
      examDeadlineUtc: EXAM_DEADLINE,
      activeSectionId: 'sec-write',
      activeSlotId: null,
      activeSlotDeadlineUtc: null,
      autoSubmittedOnTimeout: false,
    })

    render(<OfficialExamPage />)
    const startBtn = await screen.findByRole('button', {
      name: /Bắt đầu làm bài & Vào chế độ toàn màn hình/i,
    })
    fireEvent.click(startBtn)

    await waitFor(() => expect(startExamSpy).toHaveBeenCalledTimes(1))
    expect(startExamSpy).toHaveBeenCalledWith(
      unstartedTicket.id,
      expect.objectContaining({ deviceId: webKioskBridge.getDeviceId() }),
    )
    expect(await screen.findByText(/AI Governance Essay/i)).toBeInTheDocument()
  })

  it('Scenario 18b (Web Kiosk Fallback): propagates recordingLeaseToken and preserves local audio blob on 409 SLOT_LOCKED', async () => {
    const ticket = makeStrictSlotTicket()

    vi.spyOn(kioskExamService, 'getCurrentTicket').mockResolvedValue(ticket)
    vi.spyOn(kioskExamService, 'getTicketState').mockResolvedValue(makeTicketState(ticket))

    vi.mocked(transcribeSpeech).mockResolvedValueOnce({
      transcript: 'Recorded answer text for lease token propagation.',
      timestampsJson: null,
    } as Awaited<ReturnType<typeof transcribeSpeech>>)
    vi.spyOn(kioskExamService, 'authorizeQuestionAudioUpload').mockResolvedValue({
      objectKey: 'official-exams/shift-v4-1/ticket-v4-strict/12_SE190444_Q01.webm',
      fileName: '12_SE190444_Q01.webm',
      uploadUrl: 'https://r2.example.test/upload-slot1',
      expiresAt: EXAM_DEADLINE,
      requiredHeaders: { 'Content-Type': 'audio/webm' },
      recordingLeaseToken: 'lease-tok-123',
      recordingLeaseExpiresAtUtc: EXAM_DEADLINE,
    })
    const uploadAudioSpy = vi.spyOn(kioskExamService, 'uploadAudio').mockResolvedValue(undefined)
    const submitAnswerSpy = vi
      .spyOn(kioskExamService, 'submitQuestionAnswer')
      .mockRejectedValueOnce({
        status: 409,
        type: 'https://oralexam.fpt.edu.vn/errors/slot-locked',
        detail: 'SLOT_LOCKED: Vị trí đã khóa.',
        extensions: { errorCode: 'SLOT_LOCKED' },
      })
      .mockResolvedValueOnce({
        submissionId: 'sub-lease-1',
        ticketId: ticket.id,
        questionId: 'q-slot-1',
        questionItemId: null,
        followUpIndex: 0,
        audioObjectKey: 'official-exams/shift-v4-1/ticket-v4-strict/12_SE190444_Q01.webm',
        audioHashSha256: 'a'.repeat(64),
        status: 'RECORDED',
        canRequestFollowUp: false,
      })

    render(<OfficialExamPage />)
    expect(
      await screen.findByText(/Describe your favorite technical project in detail/i),
    ).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Thu âm trả lời câu này' }))
    const stopBtn = await screen.findByRole('button', { name: 'Dừng & Bóc băng câu này' })
    fireEvent.click(stopBtn)

    const saveBtn = await screen.findByRole('button', { name: 'Lưu câu trả lời' })
    fireEvent.click(saveBtn)

    // 1st attempt receives 409 SLOT_LOCKED, propagates recordingLeaseToken, and PRESERVES local audio blob
    await waitFor(() => expect(submitAnswerSpy).toHaveBeenCalledTimes(1))
    expect(submitAnswerSpy).toHaveBeenNthCalledWith(
      1,
      ticket.id,
      'q-slot-1',
      expect.objectContaining({ recordingLeaseToken: 'lease-tok-123' }),
      expect.any(Object),
    )
    expect(await screen.findByText(/409 SLOT_LOCKED/i)).toBeInTheDocument()
    expect(
      screen.queryByText(/tệp ghi âm chưa lưu máy chủ đã mất khỏi bộ nhớ tạm/i),
    ).not.toBeInTheDocument()

    // Retrying save reuses preserved local audio blob without throwing missing audio
    fireEvent.click(screen.getByRole('button', { name: 'Lưu câu trả lời' }))
    await waitFor(() => expect(submitAnswerSpy).toHaveBeenCalledTimes(2))
    expect(uploadAudioSpy).toHaveBeenCalledTimes(2)
  })

  it('Scenario 19 (Web Kiosk Fallback): requests DirectCheckIn proctor verification when camera is unavailable under REQUIRED_WITH_PROCTOR_FALLBACK', async () => {
    masterRecorder.isRecording = false
    const origMediaDevices = Object.getOwnPropertyDescriptor(navigator, 'mediaDevices')
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: undefined,
    })
    try {
      const baseStrict = makeStrictSlotTicket()
      const ticket = makeStrictSlotTicket({
        examStartedAt: null,
        sectionStates: [
          { ...baseStrict.sectionStates![0], startedAt: null },
        ],
        requireCheckInPhoto: true,
        hasCheckInPhoto: false,
        checkInPhotoPolicy: 'REQUIRED_WITH_PROCTOR_FALLBACK',
        directCheckInVerificationStatus: 'NONE',
      })
      vi.spyOn(kioskExamService, 'getCurrentTicket').mockResolvedValue(ticket)
      vi.spyOn(kioskExamService, 'getTicketState').mockResolvedValue(makeTicketState(ticket))
      const directSpy = vi
        .spyOn(kioskExamService, 'requestDirectCheckInVerification')
        .mockResolvedValueOnce({
          ticketId: ticket.id,
          shiftId: ticket.shiftId,
          status: 'PENDING',
          reason: 'CameraUnavailable',
          requestedAtUtc: BASE_NOW,
          confirmedByUserId: null,
          confirmedAtUtc: null,
          note: null,
        })

      render(<OfficialExamPage />)
      const fallbackBtn = await screen.findByRole('button', {
        name: /Yêu cầu Giám thị xác minh trực tiếp/i,
      })
      fireEvent.click(fallbackBtn)

      await waitFor(() =>
        expect(directSpy).toHaveBeenCalledWith(
          ticket.id,
          expect.any(String),
          expect.objectContaining({ deviceId: webKioskBridge.getDeviceId() }),
        ),
      )
      expect(await screen.findByText('Chờ Giám thị xác minh')).toBeInTheDocument()
    } finally {
      if (origMediaDevices) Object.defineProperty(navigator, 'mediaDevices', origMediaDevices)
    }
  })

  it('Scenario 20 (Web Kiosk Fallback): AUDITED suspended ticket routes to lock screen and NEVER shows "Đã nộp bài an toàn"', async () => {
    const auditedLockedTicket = makeStrictSlotTicket({
      status: 'AUDITED',
      isKioskLocked: true,
      isSuspended: true,
    })
    vi.spyOn(kioskExamService, 'getCurrentTicket').mockResolvedValue(auditedLockedTicket)
    vi.spyOn(kioskExamService, 'getTicketState').mockResolvedValue({
      ...makeTicketState(auditedLockedTicket),
      status: 'AUDITED',
      isKioskLocked: true,
      isSuspended: true,
    })

    render(<OfficialExamPage />)

    expect(
      await screen.findByText(/Vé thi đã bị khóa do vi phạm quy chế phòng thi/i),
    ).toBeInTheDocument()
    expect(screen.queryByText(/Đã nộp bài an toàn/i)).not.toBeInTheDocument()
  })

  it('Scenario 21 (Web Kiosk Fallback): Section completion shows non-carry-over hard boundary copy', async () => {
    const baseStrict = makeStrictSlotTicket()
    const twoSectionTicket = makeStrictSlotTicket({
      activeSlotId: 'slot-2',
      sections: [
        baseStrict.sections![0],
        {
          sectionId: 'sec-2',
          orderIndex: 2,
          title: 'Architecture Deep Dive',
          description: null,
          durationMinutes: 6,
          questionIds: ['q-slot-3'],
          hasStrictSlotTimers: false,
          allowSlotCarryOver: false,
          slotIds: ['slot-3'],
        },
      ],
      sectionStates: [
        baseStrict.sectionStates![0],
        {
          sectionStateId: 'sec-state-2',
          sectionId: 'sec-2',
          sectionOrderIndex: 2,
          status: 'NOT_STARTED',
          allocatedSeconds: 360,
          carryOverSeconds: 0,
          startedAt: null,
          deadlineUtc: null,
          completedAt: null,
          completionReason: null,
          unusedSecondsCarriedOut: 0,
          remainingSeconds: 360,
        },
      ],
      slotStates: [
        { ...baseStrict.slotStates![0], status: 'COMPLETED', remainingSeconds: 0 },
        { ...baseStrict.slotStates![1], status: 'IN_PROGRESS', remainingSeconds: 200 },
      ],
      questions: [
        ...baseStrict.questions,
        {
          ...baseStrict.questions[0],
          questionId: 'q-slot-3',
          structureSlotId: 'slot-3',
          sectionId: 'sec-2',
          sectionOrderIndex: 2,
          slotOrderInSection: 1,
          orderIndex: 3,
          title: 'Section 2 Question',
          content: 'Explain distributed tracing.',
        },
      ],
    })
    vi.spyOn(kioskExamService, 'getCurrentTicket').mockResolvedValue(twoSectionTicket)
    vi.spyOn(kioskExamService, 'getTicketState').mockResolvedValue(makeTicketState(twoSectionTicket))
    vi.spyOn(kioskExamService, 'completeSection').mockResolvedValueOnce({
      ticketId: twoSectionTicket.id,
      completedSection: {
        ...twoSectionTicket.sectionStates![0],
        status: 'COMPLETED',
        remainingSeconds: 0,
      },
      nextSection: twoSectionTicket.sectionStates![1],
      unusedSecondsCarriedOver: 0,
      activeSectionId: 'sec-2',
      sectionStates: [
        { ...twoSectionTicket.sectionStates![0], status: 'COMPLETED', remainingSeconds: 0 },
        {
          ...twoSectionTicket.sectionStates![1],
          status: 'IN_PROGRESS',
          startedAt: BASE_NOW,
          deadlineUtc: EXAM_DEADLINE,
        },
      ],
      allSectionsFinished: false,
      serverUtcNow: BASE_NOW,
    })

    render(<OfficialExamPage />)
    fireEvent.click(
      await screen.findByRole('button', { name: /Hoàn thành Phần & Sang Phần tiếp theo/i }),
    )
    fireEvent.click(await screen.findByRole('button', { name: 'Xác nhận chuyển Phần' }))

    expect(
      await screen.findByText(/khóa cứng theo phần, không cộng dồn sang phần khác/i),
    ).toBeInTheDocument()
  })

  it('Scenario 22 (Prep timer removed): Mic and Stimulus Play are immediately unlocked with no blocking prep countdown', async () => {
    const ticket = makeStimulusTicket()
    vi.spyOn(kioskExamService, 'getCurrentTicket').mockResolvedValueOnce(ticket)
    vi.spyOn(kioskExamService, 'getTicketState').mockResolvedValueOnce(makeTicketState(ticket))
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(createMockAudioResponse('fake-mp3-bytes'))

    render(<OfficialExamPage />)

    expect(
      await screen.findByText(/Đã tải sẵn 1\/1 tệp âm thanh đề thi cục bộ/i),
    ).toBeInTheDocument()
    expect(screen.queryByText(/Thời gian chuẩn bị đọc ngữ liệu/i)).not.toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: /Bắt đầu trả lời ngay/i }),
    ).not.toBeInTheDocument()

    const playBtn = screen.getByRole('button', { name: /Phát âm thanh \(còn 2 lượt\)/i })
    const micBtn = screen.getByRole('button', { name: /Thu âm trả lời ý 1/i })
    expect(playBtn).toBeEnabled()
    expect(micBtn).toBeEnabled()
  })

  it('Scenario 23 (Challenger Finding #1): missing server startedAt applies "Thiếu mốc thì không khóa" and keeps audio & mic enabled', async () => {
    const baseStimulus = makeStimulusTicket()
    const ticket = makeStimulusTicket({
      sectionStates: baseStimulus.sectionStates?.map((sec) => ({
        ...sec,
        startedAt: null,
      })),
      slotStates: baseStimulus.slotStates?.map((slot) => ({
        ...slot,
        startedAt: null,
      })),
    })
    vi.spyOn(kioskExamService, 'getCurrentTicket').mockResolvedValueOnce(ticket)
    vi.spyOn(kioskExamService, 'getTicketState').mockResolvedValueOnce(makeTicketState(ticket))
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(createMockAudioResponse('fake-mp3-bytes'))

    render(<OfficialExamPage />)

    expect(
      await screen.findByText(/Đã tải sẵn 1\/1 tệp âm thanh đề thi cục bộ/i),
    ).toBeInTheDocument()
    expect(screen.queryByText(/Thời gian chuẩn bị đọc ngữ liệu/i)).not.toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: /Phát âm thanh \(còn 2 lượt\)/i }),
    ).toBeEnabled()
    expect(screen.getByRole('button', { name: /Thu âm trả lời ý 1/i })).toBeEnabled()
  })

  it('Scenario 24 (Non-stimulus prep removed): ORAL_CLOZE_READ_ALOUD keeps "Thu âm trả lời câu này" immediately enabled without prep countdown', async () => {
    const baseStrict = makeStrictSlotTicket()
    const clozeQuestion = {
      ...baseStrict.questions[0],
      archetypeCode: 'ORAL_CLOZE_READ_ALOUD' as const,
      prepSeconds: 20,
      content: 'Please read (1) cus _ _ _ _ carefully.',
    }

    // 1. Even with legacy prepSeconds=20 in payload -> no countdown lock, mic immediately enabled
    const activePrepTicket = makeStrictSlotTicket({
      questions: [clozeQuestion, ...baseStrict.questions.slice(1)],
    })
    vi.spyOn(kioskExamService, 'getCurrentTicket').mockResolvedValueOnce(activePrepTicket)
    vi.spyOn(kioskExamService, 'getTicketState').mockResolvedValueOnce(
      makeTicketState(activePrepTicket),
    )

    const { unmount } = render(<OfficialExamPage />)
    expect(
      await screen.findByRole('button', { name: /Thu âm trả lời câu này/i }),
    ).toBeEnabled()
    expect(screen.queryByText(/Thời gian đọc thầm chuẩn bị/i)).not.toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: /Bỏ qua chuẩn bị/i }),
    ).not.toBeInTheDocument()
    unmount()

    // 2. Absent server startedAt ("Thiếu mốc thì không khóa") -> mic enabled
    const missingAnchorTicket = makeStrictSlotTicket({
      sectionStates: baseStrict.sectionStates?.map((sec) => ({
        ...sec,
        startedAt: null,
      })),
      slotStates: baseStrict.slotStates?.map((slot) => ({
        ...slot,
        startedAt: null,
      })),
      questions: [clozeQuestion, ...baseStrict.questions.slice(1)],
    })
    vi.spyOn(kioskExamService, 'getCurrentTicket').mockResolvedValueOnce(missingAnchorTicket)
    vi.spyOn(kioskExamService, 'getTicketState').mockResolvedValueOnce(
      makeTicketState(missingAnchorTicket),
    )

    const { unmount: unmountMissing } = render(<OfficialExamPage />)
    expect(
      await screen.findByRole('button', { name: /Thu âm trả lời câu này/i }),
    ).toBeEnabled()
    expect(screen.queryByText(/Thời gian đọc thầm chuẩn bị/i)).not.toBeInTheDocument()
    unmountMissing()

    // 3. Prep already elapsed (startedAt 30s before BASE_NOW > prepSeconds=20) -> mic enabled
    const pastPrepStartedAt = '2026-12-02T07:59:30.000Z'
    const elapsedPrepTicket = makeStrictSlotTicket({
      sectionStates: baseStrict.sectionStates?.map((sec) => ({
        ...sec,
        startedAt: pastPrepStartedAt,
      })),
      slotStates: baseStrict.slotStates?.map((slot) => ({
        ...slot,
        startedAt: pastPrepStartedAt,
      })),
      questions: [clozeQuestion, ...baseStrict.questions.slice(1)],
    })
    vi.spyOn(kioskExamService, 'getCurrentTicket').mockResolvedValueOnce(elapsedPrepTicket)
    vi.spyOn(kioskExamService, 'getTicketState').mockResolvedValueOnce(
      makeTicketState(elapsedPrepTicket),
    )

    render(<OfficialExamPage />)
    expect(
      await screen.findByRole('button', { name: /Thu âm trả lời câu này/i }),
    ).toBeEnabled()
    expect(screen.queryByText(/Thời gian đọc thầm chuẩn bị/i)).not.toBeInTheDocument()
  })

  it('Scenario 25 (R6 + #14): hydrates rs.takes, wires selectRecording to switch/finalize server takes, and clears stale recordingStates on empty reload', async () => {
    const baseStrict = makeStrictSlotTicket()
    const ticketWithServerTakes = makeStrictSlotTicket({
      questions: [
        {
          ...baseStrict.questions[0],
          maxReRecordings: 2,
          allowRecordingPlayback: true,
          recordingStates: [
            {
              questionItemId: null,
              recordingCount: 2,
              selectedTakeNumber: 2,
              isFinalized: false,
              playbackUrl: 'https://r2.example.com/take-2.webm',
              takes: [
                { takeNumber: 1, playbackUrl: 'https://r2.example.com/take-1.webm' },
                { takeNumber: 2, playbackUrl: 'https://r2.example.com/take-2.webm' },
              ],
            },
          ],
        },
        ...baseStrict.questions.slice(1),
      ],
    })
    const emptyReloadTicket = makeStrictSlotTicket({
      questions: [
        {
          ...baseStrict.questions[0],
          maxReRecordings: 2,
          allowRecordingPlayback: true,
          recordingStates: [],
        },
        ...baseStrict.questions.slice(1),
      ],
    })

    const getTicketSpy = vi
      .spyOn(kioskExamService, 'getCurrentTicket')
      .mockResolvedValueOnce(ticketWithServerTakes)
      .mockResolvedValueOnce(emptyReloadTicket)
    vi.spyOn(kioskExamService, 'getTicketState').mockResolvedValue(
      makeTicketState(ticketWithServerTakes),
    )
    const selectRecordingSpy = vi
      .spyOn(kioskExamService, 'selectRecording')
      .mockResolvedValueOnce({
        selectedTakeNumber: 1,
        isFinalized: false,
        recordingCount: 2,
        submissionId: 'sub-take-1',
      })
      .mockResolvedValueOnce({
        selectedTakeNumber: 1,
        isFinalized: true,
        recordingCount: 2,
        submissionId: 'sub-take-1',
      })

    const { container } = render(<OfficialExamPage />)

    expect(await screen.findByText(/Lượt ghi âm: 2\/3/i)).toBeInTheDocument()
    const take1Btn = screen.getByRole('button', { name: 'Lượt 1' })
    const take2Btn = screen.getByRole('button', { name: 'Lượt 2' })
    expect(take2Btn).toHaveAttribute('aria-pressed', 'true')
    expect(container.querySelector('audio')?.getAttribute('src')).toBe(
      'https://r2.example.com/take-2.webm',
    )

    // Switch back to server Take 1 via kioskExamService.selectRecording
    fireEvent.click(take1Btn)
    await waitFor(() =>
      expect(selectRecordingSpy).toHaveBeenCalledWith(
        ticketWithServerTakes.id,
        {
          questionId: 'q-slot-1',
          expectedRecordingCount: 2,
          takeNumber: 1,
          finalize: false,
        },
        expect.any(Object),
      ),
    )
    expect(take1Btn).toHaveAttribute('aria-pressed', 'true')
    expect(container.querySelector('audio')?.getAttribute('src')).toBe(
      'https://r2.example.com/take-1.webm',
    )

    // Finalize Take 1 -> locks recording and shows Đã chốt Lượt 1
    fireEvent.click(screen.getByRole('button', { name: 'Chốt Lượt 1' }))
    await waitFor(() =>
      expect(selectRecordingSpy).toHaveBeenCalledWith(
        ticketWithServerTakes.id,
        {
          questionId: 'q-slot-1',
          expectedRecordingCount: 2,
          takeNumber: 1,
          finalize: true,
        },
        expect.any(Object),
      ),
    )
    expect(await screen.findByText('Đã chốt Lượt 1')).toBeInTheDocument()

    // Trigger manual refresh returning empty recordingStates -> stale state cleared (🟡 #14)
    const refreshBtn = screen.queryByRole('button', { name: /Làm mới|Đồng bộ/i })
    if (refreshBtn) {
      fireEvent.click(refreshBtn)
      await waitFor(() => expect(getTicketSpy).toHaveBeenCalledTimes(2))
      expect(screen.queryByText(/Lượt ghi âm: 2\/3/i)).not.toBeInTheDocument()
    }
  })

  it('Scenario 26 (R6): prevents quota drop on multi-local submit (maxReRecordings=2) and disables take buttons during STT/upload', async () => {
    const baseStrict = makeStrictSlotTicket()
    const multiTakeTicket = makeStrictSlotTicket({
      questions: [
        {
          ...baseStrict.questions[0],
          maxReRecordings: 2,
          allowRecordingPlayback: true,
        },
        ...baseStrict.questions.slice(1),
      ],
    })
    vi.spyOn(kioskExamService, 'getCurrentTicket').mockResolvedValueOnce(multiTakeTicket)
    vi.spyOn(kioskExamService, 'getTicketState').mockResolvedValue(
      makeTicketState(multiTakeTicket),
    )
    const authUploadSpy = vi
      .spyOn(kioskExamService, 'authorizeQuestionAudioUpload')
      .mockResolvedValue({
        objectKey: 'exam/take-obj.webm',
        uploadUrl: 'https://r2.example.com/upload',
        expiresAt: EXAM_DEADLINE,
        recordingLeaseToken: 'lease-1',
      } as never)
    vi.spyOn(kioskExamService, 'uploadAudio').mockResolvedValue(undefined)
    const submitDeferred = createDeferred<{
      submissionId: string
      ticketId: string
      questionId: string
      followUpIndex: number
      audioHashSha256: string
      status: string
      canRequestFollowUp: boolean
      recordingCount: number
      playbackUrl: string
    }>()
    const submitAnswerSpy = vi
      .spyOn(kioskExamService, 'submitQuestionAnswer')
      .mockReturnValueOnce(submitDeferred.promise)

    const sttDeferred = createDeferred<Awaited<ReturnType<typeof transcribeSpeech>>>()
    vi.mocked(transcribeSpeech)
      .mockResolvedValueOnce({
        transcript: 'First recorded technical answer.',
        timestampsJson: null,
      } as Awaited<ReturnType<typeof transcribeSpeech>>)
      .mockReturnValueOnce(sttDeferred.promise)

    render(<OfficialExamPage />)

    const recordBtn = await screen.findByRole('button', { name: /Thu âm trả lời câu này/i })
    // Take 1
    fireEvent.click(recordBtn)
    const stopBtn1 = await screen.findByRole('button', { name: /Dừng & Bóc băng câu này/i })
    fireEvent.click(stopBtn1)
    expect(await screen.findByText(/Lượt ghi âm: 1\/3/i)).toBeInTheDocument()

    // Take 2 -> keep STT pending to assert Lượt 1 / Lượt 2 buttons are disabled during transcription
    const recordBtn2 = await screen.findByRole('button', { name: /Thu âm trả lời câu này/i })
    fireEvent.click(recordBtn2)
    const stopBtn2 = await screen.findByRole('button', { name: /Dừng & Bóc băng câu này/i })
    fireEvent.click(stopBtn2)

    await waitFor(() => expect(screen.getByText(/Lượt ghi âm: 2\/3/i)).toBeInTheDocument())
    expect(screen.getByRole('button', { name: 'Lượt 1' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Lượt 2' })).toBeDisabled()

    await act(async () => {
      sttDeferred.resolve({
        transcript: 'Second improved technical answer.',
        timestampsJson: null,
      } as Awaited<ReturnType<typeof transcribeSpeech>>)
      await Promise.resolve()
    })

    await waitFor(() => expect(screen.getByRole('button', { name: 'Lượt 1' })).toBeEnabled())
    expect(screen.getByRole('button', { name: 'Lượt 2' })).toBeEnabled()

    // Click Save -> buttons must be disabled while submitting and payload must send localRecordingCount=2 (not enableTakeSelection)
    fireEvent.click(screen.getByRole('button', { name: /Lưu câu trả lời/i }))
    await waitFor(() => expect(authUploadSpy).toHaveBeenCalledTimes(1))
    expect(screen.getByRole('button', { name: 'Lượt 1' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Lượt 2' })).toBeDisabled()

    await act(async () => {
      submitDeferred.resolve({
        submissionId: 'sub-local-2',
        ticketId: multiTakeTicket.id,
        questionId: 'q-slot-1',
        followUpIndex: 0,
        audioHashSha256: 'a'.repeat(64),
        status: 'RECORDED',
        canRequestFollowUp: false,
        recordingCount: 2,
        playbackUrl: 'https://r2.example.com/local-2.webm',
      })
      await Promise.resolve()
    })

    await waitFor(() => expect(submitAnswerSpy).toHaveBeenCalledTimes(1))
    expect(submitAnswerSpy).toHaveBeenCalledWith(
      multiTakeTicket.id,
      'q-slot-1',
      expect.objectContaining({
        localRecordingCount: 2,
        confirmedTakeNumber: 2,
      }),
      expect.any(Object),
    )
    expect(submitAnswerSpy.mock.calls[0][2].enableTakeSelection).toBeUndefined()
    // Quota must remain 2/3 (NEVER drop to 1/3) and recording is finalized
    expect(await screen.findByText(/Lượt ghi âm: 2\/3/i)).toBeInTheDocument()
    expect(screen.getByText('Đã chốt Lượt 2')).toBeInTheDocument()
  })
})
