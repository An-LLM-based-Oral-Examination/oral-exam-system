import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { OfficialExamPage } from '../OfficialExamPage'
import { StimulusMultiOralCard, type StimulusTurnRuntimeState } from '@/components/kiosk/StimulusMultiOralCard'
import { kioskExamService } from '@/services/kioskExam.service'
import { normalizeWorkstationTicket } from '@/services/officialExam.service'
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
  CompleteTicketSectionResponse,
  KioskSectionStateDto,
  KioskTicketState,
  KioskWorkstationTicket,
  WorkstationExamQuestion,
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
      return new Blob(['kiosk-fix-audio-payload'], { type: 'audio/webm' })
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
      id: 'student-fix-1',
      email: 'sv.fix@fpt.edu.vn',
      fullName: 'Lê Minh Khôi',
      role: 'Student',
      studentCode: 'SE190888',
    },
    token: 'access-token-fix',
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

const BASE_NOW = '2026-12-10T08:00:00.000Z'
const SEC1_DEADLINE = '2026-12-10T08:05:00.000Z'
const EXAM_DEADLINE = '2026-12-10T08:15:00.000Z'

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
    examDeadlineUtc: ticket.examDeadlineUtc ?? null,
    remainingExamSeconds: ticket.remainingExamSeconds ?? null,
    deviceId: ticket.deviceId ?? null,
    deviceLockedAt: ticket.deviceLockedAt ?? null,
    deviceUnlockCount: ticket.deviceUnlockCount ?? 0,
    activeSectionId: ticket.activeSectionId ?? null,
    sectionStates: ticket.sectionStates ?? [],
    activeSlotId: ticket.activeSlotId ?? null,
    slotStates: ticket.slotStates ?? [],
    followUps: ticket.followUps ?? [],
    ...overrides,
  }
}

function makeBaseSectionTicket(
  overrides: Partial<KioskWorkstationTicket> = {},
): KioskWorkstationTicket {
  const defaultSectionState: KioskSectionStateDto = {
    sectionStateId: 'ss-1',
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
  }
  return {
    id: 'ticket-fix-1',
    shiftId: 'shift-fix-1',
    sessionTitle: 'ENT403 Official Exam',
    shiftName: 'Ca 1',
    roomLab: 'Lab 204',
    startTime: BASE_NOW,
    endTime: EXAM_DEADLINE,
    studentId: 'student-fix-1',
    seatNumber: 3,
    status: 'IN_PROGRESS',
    shiftStatus: 'in_progress',
    examSetId: 'set-fix-1',
    examSetCode: 'ENT403-SET-01',
    examCode: 'ENT403-CA1-01',
    examInputMode: 'VoiceOnly',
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
    examDeadlineUtc: EXAM_DEADLINE,
    remainingExamSeconds: 900,
    activeSectionId: 'sec-1',
    sections: [
      {
        sectionId: 'sec-1',
        orderIndex: 1,
        title: 'Part 1: Speaking',
        description: null,
        durationMinutes: 5,
        questionIds: ['q-1', 'q-2'],
        hasStrictSlotTimers: false,
        allowSlotCarryOver: false,
      },
    ],
    sectionStates: [defaultSectionState],
    slotStates: [],
    followUps: [],
    questions: [
      {
        questionId: 'q-1',
        orderIndex: 1,
        title: 'Question 1',
        content: 'Describe your system architecture.',
        bloomLevel: 'Understand',
        difficulty: 'medium',
        imageUrl: null,
        imageDescription: null,
        sectionId: 'sec-1',
        sectionOrderIndex: 1,
        slotOrderInSection: 1,
        structureSlotId: 'slot-1',
        archetypeCode: 'ORAL_STANDARD',
        gradingMode: 'TRANSCRIPT_RUBRIC',
        maxPoints: 5,
      },
      {
        questionId: 'q-2',
        orderIndex: 2,
        title: 'Question 2',
        content: 'Explain how you handle database transactions.',
        bloomLevel: 'Apply',
        difficulty: 'medium',
        imageUrl: null,
        imageDescription: null,
        sectionId: 'sec-1',
        sectionOrderIndex: 1,
        slotOrderInSection: 2,
        structureSlotId: 'slot-2',
        archetypeCode: 'ORAL_STANDARD',
        gradingMode: 'TRANSCRIPT_RUBRIC',
        maxPoints: 5,
      },
    ],
    ...overrides,
  }
}

describe('Web Kiosk MF-04 Fixes (#278/#281)', () => {
  let masterRecorder: MockRecorderHandle
  let questionRecorder: MockRecorderHandle

  beforeEach(async () => {
    vi.restoreAllMocks()
    vi.mocked(transcribeSpeech).mockReset()
    localStorage.clear()
    sessionStorage.clear()
    await clearWritingDraftsForTicketLocal('ticket-fix-1')

    webKioskBridge.setSessionToken('ticket-fix-1', 'session-token-fix')
    vi.mocked(useAuth).mockReturnValue(createAuthMock())
    masterRecorder = createMockRecorder(true)
    questionRecorder = createMockRecorder(false)
    vi.mocked(useAudioRecorder).mockImplementation((options) =>
      (options?.onSegment ? questionRecorder : masterRecorder) as unknown as ReturnType<
        typeof useAudioRecorder
      >,
    )
    vi.spyOn(kioskExamService, 'heartbeat').mockImplementation(() => new Promise(() => {}))
    vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => undefined)
  })

  afterEach(async () => {
    vi.useRealTimers()
    vi.restoreAllMocks()
    await clearWritingDraftsForTicketLocal('ticket-fix-1')
  })

  describe('Fix #1: normalizeWorkstationTicket accepts empty string content for Lobby & AUDIO_PROMPT_ORAL', () => {
    const rawTicketBase = {
      id: 'ticket-lobby-1',
      shiftId: 'shift-1',
      sessionTitle: 'ENT403 Final Exam',
      shiftName: 'Ca 1',
      roomLab: 'Lab 201',
      startTime: BASE_NOW,
      endTime: EXAM_DEADLINE,
      studentId: 'student-fix-1',
      seatNumber: 1,
      status: 'IN_PROGRESS',
      shiftStatus: 'in_progress',
      isExamPublished: true,
      isKioskLocked: false,
      serverNowUtc: BASE_NOW,
    }

    it('accepts content: "" in Lobby after check-in (!hasStartedExam) without 502 error', () => {
      const normalized = normalizeWorkstationTicket({
        ...rawTicketBase,
        questions: [
          {
            questionId: 'q-lobby-1',
            orderIndex: 1,
            title: 'Nội dung đang chờ bắt đầu',
            content: '',
            bloomLevel: 'Understand',
            difficulty: 'medium',
            archetypeCode: 'ORAL_STANDARD',
          },
        ],
      })

      expect(normalized.questions).toHaveLength(1)
      expect(normalized.questions[0]?.title).toBe('Nội dung đang chờ bắt đầu')
      expect(normalized.questions[0]?.content).toBe('')
    })

    it('accepts content: "" for AUDIO_PROMPT_ORAL (ENT Part 4C) without 502 error', () => {
      const normalized = normalizeWorkstationTicket({
        ...rawTicketBase,
        questions: [
          {
            questionId: 'q-4c-1',
            orderIndex: 1,
            title: 'Nghe và trả lời',
            content: '',
            bloomLevel: 'Apply',
            difficulty: 'medium',
            archetypeCode: 'AUDIO_PROMPT_ORAL',
            gradingMode: 'TRANSCRIPT_RUBRIC',
            keepStimulusVisible: false,
            items: [
              {
                id: 'item-4c-1',
                orderIndex: 1,
                promptText: '',
                internalWeight: 1,
                promptTtsAudioKey: 'exam-audio/ent403/4c-1.mp3',
                promptTtsPresignedUrl: 'https://r2.example.test/4c-1.mp3',
              },
            ],
          },
        ],
      })

      expect(normalized.questions).toHaveLength(1)
      expect(normalized.questions[0]?.archetypeCode).toBe('AUDIO_PROMPT_ORAL')
      expect(normalized.questions[0]?.content).toBe('')
    })

    it('still throws 502 when content is null, missing, or non-string', () => {
      for (const badContent of [null, undefined, 123, {}]) {
        try {
          normalizeWorkstationTicket({
            ...rawTicketBase,
            questions: [
              {
                questionId: 'q-bad',
                orderIndex: 1,
                title: 'Bad Question',
                ...(badContent !== undefined ? { content: badContent } : {}),
                bloomLevel: 'Understand',
                difficulty: 'easy',
              },
            ],
          })
          expect.unreachable('Expected 502 invalidResponse error')
        } catch (err) {
          expect(err).toMatchObject({ status: 502, detail: 'Câu hỏi thi thật thiếu nội dung.' })
        }
      }
    })
  })

  describe('Fix #2: Disables other record buttons while recording a turn and never cancels active recording', () => {
    it('disables Q2 record button with tooltip & hint while Q1 is recording in the same Part', async () => {
      const ticket = makeBaseSectionTicket()
      vi.spyOn(kioskExamService, 'getCurrentTicket').mockResolvedValueOnce(ticket)
      vi.spyOn(kioskExamService, 'getTicketState').mockResolvedValueOnce(makeTicketState(ticket))

      render(<OfficialExamPage />)
      const recordButtons = await screen.findAllByRole('button', {
        name: 'Thu âm trả lời câu này',
      })
      expect(recordButtons).toHaveLength(2)

      fireEvent.click(recordButtons[0])
      await waitFor(() => expect(questionRecorder.isRecording).toBe(true))

      expect(screen.getByRole('button', { name: 'Dừng & Bóc băng câu này' })).toBeEnabled()
      const otherRecordBtn = screen.getByRole('button', { name: 'Thu âm trả lời câu này' })
      expect(otherRecordBtn).toBeDisabled()
      expect(otherRecordBtn).toHaveAttribute(
        'title',
        'Đang ghi âm ở câu khác — vui lòng dừng và lưu câu hiện tại trước',
      )
      expect(
        screen.getByText(/Đang ghi âm ở câu khác — vui lòng dừng và lưu câu hiện tại trước/i),
      ).toBeInTheDocument()
      expect(questionRecorder.cancelRecording).not.toHaveBeenCalled()
    })

    it('disables other sub-item record buttons inside StimulusMultiOralCard when recording one sub-item', () => {
      const question: WorkstationExamQuestion = {
        questionId: 'q-stim',
        orderIndex: 1,
        title: 'Listening Passage',
        content: 'Listen to the conversation.',
        bloomLevel: 'Understand',
        difficulty: 'medium',
        imageUrl: null,
        imageDescription: null,
        archetypeCode: 'STIMULUS_MULTI_ORAL',
        keepStimulusVisible: false,
        items: [
          {
            id: 'item-1',
            orderIndex: 1,
            promptText: 'First question?',
            internalWeight: 1,
            promptTtsAudioKey: null,
            promptTtsPresignedUrl: null,
            promptTtsPresignedExpiresAt: null,
          },
          {
            id: 'item-2',
            orderIndex: 2,
            promptText: 'Second question?',
            internalWeight: 1,
            promptTtsAudioKey: null,
            promptTtsPresignedUrl: null,
            promptTtsPresignedExpiresAt: null,
          },
        ],
      }
      const getTurnState = (itemId: string | null): StimulusTurnRuntimeState => {
        const key = itemId ? `q-stim::${itemId}::0` : 'q-stim::0'
        return {
          turnKey: key,
          storageKey: key,
          isSaved: false,
          isRecording: itemId === 'item-1',
          isTranscribing: false,
          isSubmitting: false,
          hasLocalAudio: false,
          isSttFailed: false,
          isDraftMissingAudio: false,
          baselineTranscript: '',
          answerText: '',
          bufferRemainingSeconds: 60,
          revisionError: null,
          editPercent: 0,
        }
      }

      render(
        <StimulusMultiOralCard
          question={question}
          displayNumber={1}
          difficultyLabel="Trung bình"
          imageUrl={null}
          slotState={null}
          cachedAudioUrl={null}
          isVoiceOnly
          transcriptBufferSeconds={60}
          isExamSessionActive
          isSubmitted={false}
          isTurnLocked={false}
          isInGraceWindow={false}
          busy={false}
          completingScope={false}
          isAnyTurnBusy={false}
          submittingTurnKey={null}
          transcribingTurnKey={null}
          retryingFollowUpKey={null}
          recordingTurnKey="q-stim::item-1::0"
          isConsumingAudioPlay={false}
          isRefreshingMedia={false}
          notepadValue=""
          onChangeNotepad={vi.fn()}
          onConsumeAndAuthorizeAudioPlay={vi.fn(async () => true)}
          onRefreshMediaUrls={vi.fn(async () => undefined)}
          getTurnState={getTurnState}
          onToggleTurnVoice={vi.fn()}
          onRetrySttTurn={vi.fn()}
          onSubmitTurnAnswer={vi.fn()}
          onChangeTranscript={vi.fn()}
          formatDuration={() => '00:00'}
        />,
      )

      expect(screen.getByRole('button', { name: 'Dừng & Bóc băng Ý 1' })).toBeEnabled()
      const item2Btn = screen.getByRole('button', { name: 'Thu âm trả lời Ý 2' })
      expect(item2Btn).toBeDisabled()
      expect(item2Btn).toHaveAttribute(
        'title',
        'Đang ghi âm ở câu khác — vui lòng dừng và lưu câu hiện tại trước',
      )
      // Fix #11 prep-timer cleanup: no leftover "sau giai đoạn đọc chuẩn bị"
      expect(
        screen.getByText('Ngữ liệu bài đọc đã được ẩn khi bắt đầu trả lời theo cấu hình đề thi.'),
      ).toBeInTheDocument()
      expect(screen.queryByText(/đọc chuẩn bị/i)).not.toBeInTheDocument()
    })
  })

  describe('Fix #3 & #9: Immediate SECTION_TIMEOUT at <= 0s, 409 SECTION_LOCKED warning, auto-submit on last Part, and termination flush', () => {
    it('triggers SECTION_TIMEOUT immediately at remainingSeconds <= 0 (not waiting -3s) and surfaces 409 SECTION_LOCKED warning instead of swallowing it', async () => {
      vi.useFakeTimers({ toFake: ['Date', 'performance', 'setInterval', 'clearInterval'] })
      vi.setSystemTime(Date.parse(BASE_NOW))

      const ticket = makeBaseSectionTicket({
        sections: [
          {
            sectionId: 'sec-1',
            orderIndex: 1,
            title: 'Part 1',
            description: null,
            durationMinutes: 5,
            questionIds: ['q-1'],
            hasStrictSlotTimers: false,
            allowSlotCarryOver: false,
          },
          {
            sectionId: 'sec-2',
            orderIndex: 2,
            title: 'Part 2',
            description: null,
            durationMinutes: 5,
            questionIds: [],
            hasStrictSlotTimers: false,
            allowSlotCarryOver: false,
          },
        ],
        sectionStates: [
          {
            sectionStateId: 'ss-1',
            sectionId: 'sec-1',
            sectionOrderIndex: 1,
            status: 'IN_PROGRESS',
            allocatedSeconds: 2,
            carryOverSeconds: 0,
            startedAt: BASE_NOW,
            deadlineUtc: '2026-12-10T08:00:02.000Z',
            completedAt: null,
            completionReason: null,
            unusedSecondsCarriedOut: 0,
            remainingSeconds: 2,
          },
          {
            sectionStateId: 'ss-2',
            sectionId: 'sec-2',
            sectionOrderIndex: 2,
            status: 'NOT_STARTED',
            allocatedSeconds: 300,
            carryOverSeconds: 0,
            startedAt: null,
            deadlineUtc: null,
            completedAt: null,
            completionReason: null,
            unusedSecondsCarriedOut: 0,
            remainingSeconds: 300,
          },
        ],
        questions: [makeBaseSectionTicket().questions[0]],
      })

      vi.spyOn(kioskExamService, 'getCurrentTicket').mockResolvedValue(ticket)
      vi.spyOn(kioskExamService, 'getTicketState').mockResolvedValue(makeTicketState(ticket))
      vi.mocked(transcribeSpeech).mockResolvedValueOnce({
        transcript: 'Clean architecture isolates domain logic.',
        timestampsJson: null,
      } as Awaited<ReturnType<typeof transcribeSpeech>>)
      vi.spyOn(kioskExamService, 'authorizeQuestionAudioUpload').mockRejectedValueOnce({
        status: 409,
        code: 'SECTION_LOCKED',
        detail: 'CONFLICT: SECTION_LOCKED',
      })
      const completeSectionSpy = vi
        .spyOn(kioskExamService, 'completeSection')
        .mockResolvedValueOnce({
          ticketId: ticket.id,
          completedSection: {
            ...ticket.sectionStates![0],
            status: 'TIMED_OUT',
            completionReason: 'SECTION_TIMEOUT',
            remainingSeconds: 0,
          },
          nextSection: {
            ...ticket.sectionStates![1],
            status: 'IN_PROGRESS',
            startedAt: '2026-12-10T08:00:02.000Z',
            deadlineUtc: EXAM_DEADLINE,
            remainingSeconds: 300,
          },
          unusedSecondsCarriedOver: 0,
          activeSectionId: 'sec-2',
          allSectionsFinished: false,
          serverUtcNow: '2026-12-10T08:00:02.000Z',
          sectionStates: [
            { ...ticket.sectionStates![0], status: 'TIMED_OUT', remainingSeconds: 0 },
            {
              ...ticket.sectionStates![1],
              status: 'IN_PROGRESS',
              startedAt: '2026-12-10T08:00:02.000Z',
              deadlineUtc: EXAM_DEADLINE,
              remainingSeconds: 300,
            },
          ],
        })

      render(<OfficialExamPage />)
      const recBtn = await screen.findByRole('button', { name: 'Thu âm trả lời câu này' })
      fireEvent.click(recBtn)
      await waitFor(() => expect(questionRecorder.isRecording).toBe(true))

      // Advance exactly 2 seconds (hits rawActiveSectionRemainingSeconds === 0 — NOT waiting -3s!)
      await act(async () => {
        await vi.advanceTimersByTimeAsync(2_000)
      })

      await waitFor(() => expect(completeSectionSpy).toHaveBeenCalledTimes(1))
      expect(questionRecorder.stopRecording).toHaveBeenCalledTimes(1)
      expect(
        await screen.findByText(/409 SECTION_LOCKED/i),
      ).toBeInTheDocument()
    })

    it('auto-calls handleSubmit() when last section finishes (res.allSectionsFinished === true)', async () => {
      vi.useFakeTimers({ toFake: ['Date', 'performance', 'setInterval', 'clearInterval'] })
      vi.setSystemTime(Date.parse(BASE_NOW))

      const ticket = makeBaseSectionTicket({
        sectionStates: [
          {
            sectionStateId: 'ss-1',
            sectionId: 'sec-1',
            sectionOrderIndex: 1,
            status: 'IN_PROGRESS',
            allocatedSeconds: 2,
            carryOverSeconds: 0,
            startedAt: BASE_NOW,
            deadlineUtc: '2026-12-10T08:00:02.000Z',
            completedAt: null,
            completionReason: null,
            unusedSecondsCarriedOut: 0,
            remainingSeconds: 2,
          },
        ],
        questions: [makeBaseSectionTicket().questions[0]],
      })

      vi.spyOn(kioskExamService, 'getCurrentTicket').mockResolvedValue(ticket)
      vi.spyOn(kioskExamService, 'getTicketState').mockResolvedValue(makeTicketState(ticket))
      const completeSectionRes: CompleteTicketSectionResponse = {
        ticketId: ticket.id,
        completedSection: {
          ...ticket.sectionStates![0],
          status: 'TIMED_OUT',
          completionReason: 'SECTION_TIMEOUT',
          remainingSeconds: 0,
        },
        nextSection: null,
        unusedSecondsCarriedOver: 0,
        activeSectionId: null,
        allSectionsFinished: true,
        serverUtcNow: '2026-12-10T08:00:02.000Z',
        sectionStates: [
          {
            ...ticket.sectionStates![0],
            status: 'TIMED_OUT',
            completionReason: 'SECTION_TIMEOUT',
            remainingSeconds: 0,
          },
        ],
      }
      vi.spyOn(kioskExamService, 'completeSection').mockResolvedValueOnce(completeSectionRes)
      const submitExamSpy = vi.spyOn(kioskExamService, 'submitExam').mockResolvedValueOnce({
        ticketId: ticket.id,
        status: 'SUBMITTED',
        submittedAt: '2026-12-10T08:00:03.000Z',
        submissionCount: 1,
      })

      render(<OfficialExamPage />)
      await screen.findByText('Describe your system architecture.')

      await act(async () => {
        await vi.advanceTimersByTimeAsync(2_000)
      })

      await waitFor(() =>
        expect(submitExamSpy).toHaveBeenCalledWith(
          ticket.id,
          [],
          expect.any(Object),
          { finalizePerTurn: true },
        ),
      )
    })

    it('flushes active recording instead of cancelling when Heartbeat reports shouldTerminateExam', async () => {
      vi.useFakeTimers({ toFake: ['Date', 'performance', 'setInterval', 'clearInterval'] })
      vi.setSystemTime(Date.parse(BASE_NOW))

      const ticket = makeBaseSectionTicket({
        questions: [makeBaseSectionTicket().questions[0]],
      })
      vi.spyOn(kioskExamService, 'getCurrentTicket').mockResolvedValue(ticket)
      vi.spyOn(kioskExamService, 'getTicketState').mockResolvedValue(makeTicketState(ticket))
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
        serverNowUtc: '2026-12-10T08:00:15.000Z',
        examDeadlineUtc: EXAM_DEADLINE,
        remainingExamSeconds: 0,
        activeSectionId: 'sec-1',
        sectionStates: ticket.sectionStates,
      })
      vi.mocked(transcribeSpeech).mockResolvedValueOnce({
        transcript: 'Flushed before heartbeat termination.',
        timestampsJson: null,
      } as Awaited<ReturnType<typeof transcribeSpeech>>)
      vi.spyOn(kioskExamService, 'authorizeQuestionAudioUpload').mockResolvedValueOnce({
        objectKey: 'official-exams/shift-fix-1/ticket-fix-1/03_SE190888_Q01.webm',
        fileName: '03_SE190888_Q01.webm',
        uploadUrl: 'https://r2.example.test/upload-hb',
        expiresAt: EXAM_DEADLINE,
        requiredHeaders: { 'Content-Type': 'audio/webm' },
      })
      vi.spyOn(kioskExamService, 'uploadAudio').mockResolvedValueOnce(undefined)
      const submitAnswerSpy = vi
        .spyOn(kioskExamService, 'submitQuestionAnswer')
        .mockResolvedValueOnce({
          submissionId: 'sub-hb-1',
          ticketId: ticket.id,
          questionId: 'q-1',
          followUpIndex: 0,
          audioObjectKey: 'official-exams/shift-fix-1/ticket-fix-1/03_SE190888_Q01.webm',
          audioHashSha256: 'a'.repeat(64),
          status: 'SUBMITTED',
          canRequestFollowUp: false,
        })

      render(<OfficialExamPage />)
      fireEvent.click(await screen.findByRole('button', { name: 'Thu âm trả lời câu này' }))
      await waitFor(() => expect(questionRecorder.isRecording).toBe(true))

      await act(async () => {
        await vi.advanceTimersByTimeAsync(15_000)
      })

      await waitFor(() => expect(submitAnswerSpy).toHaveBeenCalledTimes(1))
      expect(questionRecorder.stopRecording).toHaveBeenCalledTimes(1)
      expect(questionRecorder.cancelRecording).not.toHaveBeenCalled()
    })

    it('flushes open TEXT_WRITING answer and auto-submits when totalExamRemainingSeconds reaches 0', async () => {
      vi.useFakeTimers({ toFake: ['Date', 'performance', 'setInterval', 'clearInterval'] })
      vi.setSystemTime(Date.parse(BASE_NOW))

      const ticket = makeBaseSectionTicket({
        sections: [],
        sectionStates: [],
        activeSectionId: null,
        examDeadlineUtc: '2026-12-10T08:00:02.000Z',
        remainingExamSeconds: 2,
        questions: [
          {
            questionId: 'q-write-timeout',
            orderIndex: 1,
            title: 'Essay Question',
            content: 'Write a short reflection.',
            bloomLevel: 'Apply',
            difficulty: 'medium',
            imageUrl: null,
            imageDescription: null,
            archetypeCode: 'TEXT_WRITING',
            gradingMode: 'TEXT_RUBRIC',
            maxPoints: 10,
          },
        ],
      })
      vi.spyOn(kioskExamService, 'getCurrentTicket').mockResolvedValue(ticket)
      vi.spyOn(kioskExamService, 'getTicketState').mockResolvedValue(makeTicketState(ticket))
      const submitAnswerSpy = vi
        .spyOn(kioskExamService, 'submitQuestionAnswer')
        .mockResolvedValueOnce({
          submissionId: 'sub-write-timeout',
          ticketId: ticket.id,
          questionId: 'q-write-timeout',
          followUpIndex: 0,
          audioObjectKey: null,
          audioHashSha256: '',
          status: 'SUBMITTED',
          canRequestFollowUp: false,
        })
      const submitExamSpy = vi.spyOn(kioskExamService, 'submitExam').mockResolvedValueOnce({
        ticketId: ticket.id,
        status: 'SUBMITTED',
        submittedAt: '2026-12-10T08:00:02.000Z',
        submissionCount: 1,
      })

      render(<OfficialExamPage />)
      const editor = await screen.findByRole('textbox', { name: /Bài viết luận câu 1/i })
      fireEvent.change(editor, { target: { value: 'Final essay text before total exam timeout.' } })

      await act(async () => {
        await vi.advanceTimersByTimeAsync(2_000)
      })

      await waitFor(() => expect(submitAnswerSpy).toHaveBeenCalledTimes(1))
      expect(submitAnswerSpy).toHaveBeenCalledWith(
        ticket.id,
        'q-write-timeout',
        expect.objectContaining({
          writtenAnswerText: 'Final essay text before total exam timeout.',
        }),
        expect.any(Object),
      )
      await waitFor(() =>
        expect(submitExamSpy).toHaveBeenCalledWith(
          ticket.id,
          [],
          expect.any(Object),
          { finalizePerTurn: true },
        ),
      )
    })
  })

  describe('Fix #10: TEXT_WRITING sub-item unmount cleanup uses parseTurnKey', () => {
    it('persists exact questionId and questionItemId to writingDraftStore when unmounting before 3s debounce', async () => {
      const ticket = makeBaseSectionTicket({
        questions: [
          {
            questionId: 'q-write-multi',
            orderIndex: 1,
            title: 'Part 3: Writing',
            content: 'Answer both writing prompts.',
            bloomLevel: 'Apply',
            difficulty: 'medium',
            imageUrl: null,
            imageDescription: null,
            sectionId: 'sec-1',
            sectionOrderIndex: 1,
            slotOrderInSection: 1,
            structureSlotId: 'slot-w1',
            archetypeCode: 'TEXT_WRITING',
            gradingMode: 'TEXT_RUBRIC',
            maxPoints: 10,
            items: [
              {
                id: 'w-item-1',
                orderIndex: 1,
                promptText: 'Prompt 1',
                internalWeight: 1,
                promptTtsAudioKey: null,
                promptTtsPresignedUrl: null,
                promptTtsPresignedExpiresAt: null,
              },
              {
                id: 'w-item-2',
                orderIndex: 2,
                promptText: 'Prompt 2',
                internalWeight: 1,
                promptTtsAudioKey: null,
                promptTtsPresignedUrl: null,
                promptTtsPresignedExpiresAt: null,
              },
            ],
          },
        ],
      })
      vi.spyOn(kioskExamService, 'getCurrentTicket').mockResolvedValueOnce(ticket)
      vi.spyOn(kioskExamService, 'getTicketState').mockResolvedValueOnce(makeTicketState(ticket))

      const { unmount } = render(<OfficialExamPage />)
      const item1Box = await screen.findByRole('textbox', {
        name: /Bài viết luận câu 1 ý 1/i,
      })
      fireEvent.change(item1Box, { target: { value: 'Draft saved on unmount for sub-item 1' } })

      // Unmount immediately before the 3s debounce timer fires
      unmount()

      await waitFor(async () => {
        const drafts = await listWritingDraftsForTicketLocal(ticket.id)
        expect(drafts).toHaveLength(1)
        expect(drafts[0]).toMatchObject({
          questionId: 'q-write-multi',
          questionItemId: 'w-item-1',
          writtenAnswerText: 'Draft saved on unmount for sub-item 1',
        })
      })
    })
  })

  describe('Fix #11: Accurate quick-nav navDone & Part-level cross-card audio lock', () => {
    it('does not mark TEXT_WRITING done on 1 typed char and requires follow-ups answered before navDone turns green', async () => {
      const ticket = makeBaseSectionTicket({
        hasFollowUp: true,
        maxFollowUpQuestions: 1,
        questions: [
          {
            questionId: 'q-write-nav',
            orderIndex: 1,
            title: 'Writing Q1',
            content: 'Write essay.',
            bloomLevel: 'Apply',
            difficulty: 'medium',
            imageUrl: null,
            imageDescription: null,
            sectionId: 'sec-1',
            sectionOrderIndex: 1,
            slotOrderInSection: 1,
            structureSlotId: 'slot-w',
            archetypeCode: 'TEXT_WRITING',
            gradingMode: 'TEXT_RUBRIC',
            maxPoints: 5,
          },
          {
            questionId: 'q-oral-fu',
            orderIndex: 2,
            title: 'Oral Q2 with Follow-up',
            content: 'Explain SOLID.',
            bloomLevel: 'Understand',
            difficulty: 'medium',
            imageUrl: null,
            imageDescription: null,
            sectionId: 'sec-1',
            sectionOrderIndex: 1,
            slotOrderInSection: 2,
            structureSlotId: 'slot-o',
            archetypeCode: 'ORAL_STANDARD',
            gradingMode: 'TRANSCRIPT_RUBRIC',
            hasFollowUp: true,
            maxFollowUpQuestions: 1,
            maxPoints: 5,
          },
        ],
        followUps: [
          {
            submissionId: 'sub-oral-main',
            parentSubmissionId: null,
            examQuestionId: 'q-oral-fu',
            followUpIndex: 0,
            followUpPrompt: null,
            generatedFollowUpPrompt: 'Can you give a concrete example of LSP?',
            transcriptWhisper: 'SOLID principles...',
            audioObjectKey: 'official-exams/shift-fix-1/ticket-fix-1/q2.webm',
            audioR2Url: null,
            audioHashSha256: 'b'.repeat(64),
            aiScore: null,
            finalScore: null,
          },
        ],
      })
      vi.spyOn(kioskExamService, 'getCurrentTicket').mockResolvedValueOnce(ticket)
      vi.spyOn(kioskExamService, 'getTicketState').mockResolvedValueOnce(makeTicketState(ticket))
      vi.spyOn(kioskExamService, 'submitQuestionAnswer').mockResolvedValueOnce({
        submissionId: 'sub-w-1',
        ticketId: ticket.id,
        questionId: 'q-write-nav',
        followUpIndex: 0,
        audioObjectKey: null,
        audioHashSha256: '',
        status: 'SUBMITTED',
        canRequestFollowUp: false,
      })

      render(<OfficialExamPage />)
      const navQ1 = await screen.findByRole('button', { name: 'Câu 1' })
      const navQ2 = screen.getByRole('button', { name: 'Câu 2' })

      // Typing 1 character into TEXT_WRITING must NOT mark Câu 1 done
      const writeBox = screen.getByRole('textbox', { name: /Bài viết luận câu 1/i })
      fireEvent.change(writeBox, { target: { value: 'A' } })
      expect(navQ1.className).not.toContain('bg-[#eaf8f1]')

      // Oral Q2 has main answer saved BUT an unanswered follow-up -> must NOT mark Câu 2 done
      expect(navQ2.className).not.toContain('bg-[#eaf8f1]')

      // After actually submitting TEXT_WRITING, Câu 1 turns green (navDone === true)
      fireEvent.click(screen.getByRole('button', { name: /Chốt bài viết/i }))
      await waitFor(() => expect(navQ1.className).toContain('bg-[#eaf8f1]'))
    })

    it('synchronizes audio playback across two StimulusMultiOralCard instances in the same Part via activeAudioCardKey', async () => {
      vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined)
      const ticket = makeBaseSectionTicket({
        questions: [
          {
            questionId: 'q-audio-1',
            orderIndex: 1,
            title: 'Listening 1',
            content: 'Listen to Track 1',
            bloomLevel: 'Understand',
            difficulty: 'medium',
            imageUrl: null,
            imageDescription: null,
            sectionId: 'sec-1',
            sectionOrderIndex: 1,
            slotOrderInSection: 1,
            structureSlotId: 'slot-a1',
            archetypeCode: 'STIMULUS_MULTI_ORAL',
            gradingMode: 'TRANSCRIPT_RUBRIC',
            audioObjectKey: 'exam-audio/track-1.mp3',
            audioPresignedUrl: 'https://r2.example.test/track-1.mp3',
            maxPoints: 5,
            items: [
              {
                id: 'a1-i1',
                orderIndex: 1,
                promptText: 'Q1?',
                internalWeight: 1,
                promptTtsAudioKey: null,
                promptTtsPresignedUrl: null,
                promptTtsPresignedExpiresAt: null,
              },
            ],
          },
          {
            questionId: 'q-audio-2',
            orderIndex: 2,
            title: 'Listening 2',
            content: 'Listen to Track 2',
            bloomLevel: 'Understand',
            difficulty: 'medium',
            imageUrl: null,
            imageDescription: null,
            sectionId: 'sec-1',
            sectionOrderIndex: 1,
            slotOrderInSection: 2,
            structureSlotId: 'slot-a2',
            archetypeCode: 'STIMULUS_MULTI_ORAL',
            gradingMode: 'TRANSCRIPT_RUBRIC',
            audioObjectKey: 'exam-audio/track-2.mp3',
            audioPresignedUrl: 'https://r2.example.test/track-2.mp3',
            maxPoints: 5,
            items: [
              {
                id: 'a2-i1',
                orderIndex: 1,
                promptText: 'Q2?',
                internalWeight: 1,
                promptTtsAudioKey: null,
                promptTtsPresignedUrl: null,
                promptTtsPresignedExpiresAt: null,
              },
            ],
          },
        ],
      })
      vi.spyOn(kioskExamService, 'getCurrentTicket').mockResolvedValueOnce(ticket)
      vi.spyOn(kioskExamService, 'getTicketState').mockResolvedValueOnce(makeTicketState(ticket))

      const { container } = render(<OfficialExamPage />)
      const playButtons = await screen.findAllByRole('button', { name: 'Phát âm thanh' })
      expect(playButtons).toHaveLength(2)

      // Start playing audio on Card 1 -> Card 2's Play button MUST become disabled
      fireEvent.click(playButtons[0])
      await waitFor(() => {
        expect(screen.getByRole('button', { name: 'Đang phát âm thanh...' })).toBeDisabled()
        const secondPlayBtn = screen.getByRole('button', { name: 'Phát âm thanh' })
        expect(secondPlayBtn).toBeDisabled()
        expect(secondPlayBtn).toHaveAttribute(
          'title',
          'Đang phát âm thanh ở câu khác trong Phần — vui lòng chờ phát xong',
        )
      })

      // Once Card 1's audio ends -> Card 2's Play button re-enables
      const audioElements = container.querySelectorAll('audio')
      expect(audioElements.length).toBeGreaterThanOrEqual(2)
      fireEvent.ended(audioElements[0])
      await waitFor(() => {
        const enabledPlayButtons = screen.getAllByRole('button', { name: 'Phát âm thanh' })
        expect(enabledPlayButtons).toHaveLength(2)
        expect(enabledPlayButtons[1]).toBeEnabled()
      })
    })

    it('restores baselineTranscript, editedTranscript, and timestampsJson when re-selecting an earlier local take', async () => {
      const ticket = makeBaseSectionTicket({
        examInputMode: 'VoiceWithTranscriptEdit',
        transcriptBufferSeconds: 60,
        questions: [
          {
            questionId: 'q-take-sync',
            orderIndex: 1,
            title: 'Câu hỏi chọn lượt',
            content: 'Trình bày ưu điểm của Clean Architecture.',
            bloomLevel: 'Understand',
            difficulty: 'medium',
            imageUrl: null,
            imageDescription: null,
            sectionId: 'sec-1',
            sectionOrderIndex: 1,
            slotOrderInSection: 1,
            structureSlotId: 'slot-take-1',
            archetypeCode: 'ORAL_STANDARD',
            gradingMode: 'TRANSCRIPT_RUBRIC',
            inputMode: 'VoiceWithTranscriptEdit',
            transcriptBufferSeconds: 60,
            maxPoints: 10,
            maxReRecordings: 1,
            allowRecordingPlayback: true,
          },
        ],
      })
      vi.spyOn(kioskExamService, 'getCurrentTicket').mockResolvedValueOnce(ticket)
      vi.spyOn(kioskExamService, 'getTicketState').mockResolvedValueOnce(makeTicketState(ticket))
      vi.mocked(transcribeSpeech)
        .mockResolvedValueOnce({
          transcript: 'Clean Architecture tách biệt tầng Domain khỏi hạ tầng.',
          timestampsJson: '[{"w":"Clean","s":0,"e":0.5}]',
        } as Awaited<ReturnType<typeof transcribeSpeech>>)
        .mockResolvedValueOnce({
          transcript: 'Hệ thống phân tầng giúp kiểm thử độc lập từng thành phần.',
          timestampsJson: '[{"w":"He","s":0,"e":0.4}]',
        } as Awaited<ReturnType<typeof transcribeSpeech>>)
      vi.spyOn(kioskExamService, 'authorizeQuestionAudioUpload').mockResolvedValueOnce({
        objectKey: 'official-exams/shift-fix-1/ticket-fix-1/01_SE180001_Q01.webm',
        fileName: '01_SE180001_Q01.webm',
        uploadUrl: 'https://r2.example.test/upload-take',
        expiresAt: EXAM_DEADLINE,
        requiredHeaders: { 'Content-Type': 'audio/webm' },
      })
      vi.spyOn(kioskExamService, 'uploadAudio').mockResolvedValueOnce(undefined)
      const submitSpy = vi.spyOn(kioskExamService, 'submitQuestionAnswer').mockResolvedValueOnce({
        submissionId: 'sub-take-1',
        ticketId: ticket.id,
        questionId: 'q-take-sync',
        followUpIndex: 0,
        audioHashSha256: 'a'.repeat(64),
        status: 'RECORDED',
        canRequestFollowUp: false,
        recordingCount: 2,
      })

      render(<OfficialExamPage />)
      const recordBtn = await screen.findByRole('button', { name: 'Thu âm trả lời câu này' })

      // Take 1 -> STT A
      fireEvent.click(recordBtn)
      fireEvent.click(await screen.findByRole('button', { name: 'Dừng & Bóc băng câu này' }))
      const answerBox = (await screen.findByLabelText('Nội dung trả lời câu 1')) as HTMLTextAreaElement
      await waitFor(() =>
        expect(answerBox.value).toBe('Clean Architecture tách biệt tầng Domain khỏi hạ tầng.'),
      )

      // Take 2 -> STT B (maxTakes = 2 -> record button disables after Take 2)
      fireEvent.click(screen.getByRole('button', { name: 'Thu âm trả lời câu này' }))
      fireEvent.click(await screen.findByRole('button', { name: 'Dừng & Bóc băng câu này' }))
      await waitFor(() =>
        expect(answerBox.value).toBe('Hệ thống phân tầng giúp kiểm thử độc lập từng thành phần.'),
      )
      expect(screen.getByRole('button', { name: 'Thu âm trả lời câu này' })).toBeDisabled()

      // Switch back to Take 1 -> transcript & timestamps restore to Take 1
      fireEvent.click(screen.getByRole('button', { name: 'Lượt 1' }))
      expect(answerBox.value).toBe('Clean Architecture tách biệt tầng Domain khỏi hạ tầng.')

      // Save -> submits Take 1 transcript + timestamps with localRecordingCount=2, confirmedTakeNumber=1
      fireEvent.click(screen.getByRole('button', { name: 'Lưu câu trả lời' }))
      await waitFor(() => expect(submitSpy).toHaveBeenCalledTimes(1))
      expect(submitSpy).toHaveBeenCalledWith(
        ticket.id,
        'q-take-sync',
        expect.objectContaining({
          localRecordingCount: 2,
          confirmedTakeNumber: 1,
          initialVoiceTranscript: 'Clean Architecture tách biệt tầng Domain khỏi hạ tầng.',
          transcriptWhisper: 'Clean Architecture tách biệt tầng Domain khỏi hạ tầng.',
          timestampsWhisper: '[{"w":"Clean","s":0,"e":0.5}]',
        }),
        expect.any(Object),
      )
    })
  })
})
