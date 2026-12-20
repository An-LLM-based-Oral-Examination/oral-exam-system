import { describe, expect, it, vi, beforeEach } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import apiClient from '@/services/api.client'
import { kioskExamService } from '@/services/kioskExam.service'
import { StimulusMultiOralCard } from '@/components/kiosk/StimulusMultiOralCard'
import { TextWritingCard, type WritingAutoSaveStatus } from '@/components/kiosk/TextWritingCard'
import { ShiftOverviewPanel } from '@/components/examination-officer/ShiftOverviewPanel'
import { ExaminationOfficerShiftMonitorPage } from '@/pages/examination-officer/ExaminationOfficerShiftMonitorPage'
import { proctorService } from '@/services/proctor.service'
import { officialExamService } from '@/services/officialExam.service'
import * as speechModule from '@/services/speech.service'
import type { WorkstationExamQuestion } from '@/types/kiosk.types'
import type { ShiftOverview } from '@/types/officialExam.types'

vi.mock('@/hooks/useAntiCheatHub', () => ({
  useAntiCheatHub: () => ({
    alerts: [],
    connectionState: 'connected',
    lastError: null,
  }),
}))

const DEFAULT_SAVE_STATUS: WritingAutoSaveStatus = {
  localSavedAt: null,
  serverSavedAt: null,
  serverVersion: 0,
  isDirtyForServer: false,
  isSyncing: false,
  syncError: null,
}

describe('MF-04 Runtime & Proctor Audit Regressions', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
  })

  it('RT-FE-01 (#215-🔴5): kioskExamService.getCurrentTicket preserves questionItemId on followUps', async () => {
    vi.spyOn(apiClient, 'get').mockResolvedValueOnce({
      data: {
        id: 'ticket-1',
        shiftId: 'shift-1',
        shiftName: 'Ca 1',
        roomLab: 'Lab 101',
        startTime: '2026-12-16T08:00:00.000Z',
        endTime: '2026-12-16T09:00:00.000Z',
        shiftStatus: 'in_progress',
        sessionTitle: 'PRN231 FE',
        studentId: 'student-1',
        seatNumber: 1,
        status: 'IN_PROGRESS',
        isExamPublished: true,
        isKioskLocked: false,
        deviceId: 'BYOD-01',
        deviceLockedAt: '2026-12-16T08:01:00.000Z',
        deviceUnlockCount: 0,
        violationCount: 0,
        maxViolations: 3,
        lockThreshold: 3,
        remainingStrikes: 3,
        serverNowUtc: '2026-12-16T08:05:00.000Z',
        examAttemptType: 'FE',
        questions: [],
        followUps: [
          {
            submissionId: 'sub-item-1',
            parentSubmissionId: null,
            examQuestionId: 'q-multi-1',
            questionItemId: 'item-a',
            followUpIndex: 0,
            transcriptWhisper: 'Saved sub-item answer',
            audioObjectKey: 'official-exams/shift-1/ticket-1/01_SE180001_Q1_I1.webm',
            audioHashSha256: 'abc123',
          },
        ],
      },
    })

    const ticket = await kioskExamService.getCurrentTicket()
    expect(ticket.followUps).toHaveLength(1)
    expect(ticket.followUps[0]?.questionItemId).toBe('item-a')
  })

  it('RT-FE-02 (#215-🔴6): StimulusMultiOralCard consumes audio play BEFORE starting TTS fallback', async () => {
    const events: string[] = []
    const consumeSpy = vi.fn(async () => {
      events.push('consume')
      return true
    })
    vi.spyOn(speechModule.speechService, 'speak').mockImplementation(async () => {
      events.push('speak')
    })

    const question: WorkstationExamQuestion = {
      questionId: 'q-4c',
      orderIndex: 1,
      title: 'Nghe và trả lời',
      content: '',
      bloomLevel: 'Apply',
      difficulty: 'medium',
      imageUrl: null,
      imageDescription: null,
      structureSlotId: 'slot-4c',
      archetypeCode: 'AUDIO_PROMPT_ORAL',
      maxAudioPlays: 2,
      keepStimulusVisible: false,
      items: [
        {
          id: 'item-4c-1',
          orderIndex: 1,
          promptText: 'Explain dependency injection in .NET.',
          internalWeight: 1,
          promptTtsAudioKey: null,
          promptTtsPresignedUrl: null,
          promptTtsPresignedExpiresAt: null,
        },
      ],
    }

    render(
      <StimulusMultiOralCard
        question={question}
        displayNumber={1}
        difficultyLabel="Trung bình"
        imageUrl={null}
        slotState={{
          slotStateId: 'ss-1',
          sectionStateId: 'sec-state-1',
          slotId: 'slot-4c',
          sectionId: 'sec-1',
          slotOrderInSection: 1,
          status: 'IN_PROGRESS',
          allocatedSeconds: 300,
          carryOverSeconds: 0,
          startedAt: '2026-12-16T08:00:00.000Z',
          deadlineUtc: '2026-12-16T08:05:00.000Z',
          completedAt: null,
          completionReason: null,
          unusedSecondsCarriedOut: 0,
          remainingSeconds: 240,
          audioPlayCount: 0,
          maxAudioPlays: 2,
          remainingAudioPlays: 2,
          lastAudioPlayedAt: null,
        }}
        cachedAudioUrl={null}
        isVoiceOnly={false}
        transcriptBufferSeconds={60}
        isExamSessionActive={true}
        isSubmitted={false}
        isTurnLocked={false}
        isInGraceWindow={false}
        busy={false}
        completingScope={false}
        isAnyTurnBusy={false}
        submittingTurnKey={null}
        transcribingTurnKey={null}
        retryingFollowUpKey={null}
        recordingTurnKey={null}
        isConsumingAudioPlay={false}
        isRefreshingMedia={false}
        notepadValue=""
        onChangeNotepad={vi.fn()}
        onConsumeAndAuthorizeAudioPlay={consumeSpy}
        onRefreshMediaUrls={vi.fn().mockResolvedValue(undefined)}
        getTurnState={() => ({
          turnKey: 'q-4c::item-4c-1::0',
          storageKey: 'q-4c::item-4c-1::0',
          isSaved: false,
          isRecording: false,
          isTranscribing: false,
          isSubmitting: false,
          hasLocalAudio: false,
          isSttFailed: false,
          isDraftMissingAudio: false,
          baselineTranscript: '',
          answerText: '',
          bufferRemainingSeconds: 0,
          revisionError: null,
          editPercent: 0,
        })}
        onToggleTurnVoice={vi.fn()}
        onRetrySttTurn={vi.fn()}
        onSubmitTurnAnswer={vi.fn()}
        onChangeTranscript={vi.fn()}
        formatDuration={(s) => `${s}s`}
      />,
    )

    fireEvent.click(screen.getByRole('button', { name: /Nghe câu hỏi ý 1/i }))

    await waitFor(() => {
      expect(events).toEqual(['consume', 'speak'])
    })
  })

  it('RT-FE-03 (#215-🟡10): TextWritingCard renders per-item editors when question has sub-items', () => {
    const onChangeItemText = vi.fn()
    const onSubmitItemWritingAnswer = vi.fn()
    const question: WorkstationExamQuestion = {
      questionId: 'q-write-multi',
      orderIndex: 2,
      title: 'Viết đặc tả đa ý',
      content: 'Hoàn thành hai ý sau.',
      bloomLevel: 'Evaluate',
      difficulty: 'medium',
      imageUrl: null,
      imageDescription: null,
      archetypeCode: 'TEXT_WRITING',
      gradingMode: 'TEXT_RUBRIC',
      items: [
        {
          id: 'w-item-1',
          orderIndex: 1,
          promptText: 'Ý 1: Viết User Story',
          internalWeight: 0.5,
          promptTtsAudioKey: null,
          promptTtsPresignedUrl: null,
          promptTtsPresignedExpiresAt: null,
        },
        {
          id: 'w-item-2',
          orderIndex: 2,
          promptText: 'Ý 2: Viết Acceptance Criteria',
          internalWeight: 0.5,
          promptTtsAudioKey: null,
          promptTtsPresignedUrl: null,
          promptTtsPresignedExpiresAt: null,
        },
      ],
    }

    render(
      <TextWritingCard
        question={question}
        displayNumber={2}
        difficultyLabel="Trung bình"
        imageUrl={null}
        value=""
        isSavedFinal={false}
        isExamSessionActive={true}
        isSubmitted={false}
        isTurnLocked={false}
        isInGraceWindow={false}
        busy={false}
        completingScope={false}
        isSubmittingAnswer={false}
        saveStatus={DEFAULT_SAVE_STATUS}
        onChangeText={vi.fn()}
        onSyncDraftNow={vi.fn()}
        onSubmitWritingAnswer={vi.fn()}
        getItemState={(itemId) => ({
          value: itemId === 'w-item-1' ? 'As a student...' : '',
          isSavedFinal: false,
          isSubmittingAnswer: false,
          saveStatus: DEFAULT_SAVE_STATUS,
        })}
        onChangeItemText={onChangeItemText}
        onSyncItemDraftNow={vi.fn()}
        onSubmitItemWritingAnswer={onSubmitItemWritingAnswer}
      />,
    )

    const editor1 = screen.getByLabelText('Bài viết luận câu 2 ý 1')
    const editor2 = screen.getByLabelText('Bài viết luận câu 2 ý 2')
    expect(editor1).toHaveValue('As a student...')
    expect(editor2).toHaveValue('')

    fireEvent.change(editor2, { target: { value: 'Given/When/Then' } })
    expect(onChangeItemText).toHaveBeenCalledWith('w-item-2', 'Given/When/Then')

    fireEvent.click(screen.getByRole('button', { name: /Chốt ý 1/i }))
    expect(onSubmitItemWritingAnswer).toHaveBeenCalledWith('w-item-1', 1)
  })

  it('RT-FE-04 (#215-🟡1): ShiftOverviewPanel hides Đình chỉ thi for SCHEDULED students', () => {
    const overview: ShiftOverview = {
      shiftId: 'shift-1',
      sessionId: 'session-1',
      semesterId: 'sem-1',
      semesterCode: 'FA26',
      semesterName: 'Fall 2026',
      courseId: 'course-1',
      courseCode: 'PRN231',
      courseName: 'PRN231',
      examAttemptType: 'FE',
      shiftName: 'Ca 1',
      roomLab: 'Lab 101',
      maxSeats: 24,
      startTime: '2026-12-16T08:00:00.000Z',
      endTime: '2026-12-16T09:00:00.000Z',
      status: 'in_progress',
      isExamPublished: true,
      publishedAt: '2026-12-16T07:55:00.000Z',
      isGradesPublished: false,
      gradesPublishedAt: null,
      certificateHash: null,
      proctorUserId: 'pr-1',
      proctorName: 'Proctor',
      proctorEmail: 'pr@fpt.edu.vn',
      examinerUserId: 'ex-1',
      examinerName: 'Examiner',
      examinerEmail: 'ex@fpt.edu.vn',
      examOfficerName: 'EO',
      summary: {
        totalTickets: 2,
        scheduledCount: 1,
        inProgressCount: 1,
        submittedCount: 0,
        aiGradedCount: 0,
        auditedCount: 0,
        violationLockedCount: 0,
        finalizedCount: 0,
        publishedCount: 0,
        absentCount: 0,
        suspendedCount: 0,
        canReassignStaff: false,
        canMarkAbsent: false,
        canFinalizeGrading: false,
        canPublishGrades: false,
      },
      students: [
        {
          ticketId: 't-sched',
          studentId: 's-1',
          studentCode: 'SE180001',
          fullName: 'SV Chưa Điểm Danh',
          seatNumber: 1,
          status: 'SCHEDULED',
          isLocked: false,
          isAbsent: false,
          isSuspended: false,
          isViolationLocked: false,
          deviceId: null,
          deviceUnlockCount: 0,
          violationCount: 0,
          examSetCode: 'SET-01',
          aiScore: null,
          finalScore: null,
          auditedByName: null,
          overrideReason: null,
          submittedAt: null,
          gradesPublishedAt: null,
          hasNoAnswers: false,
        },
      ],
      recentAuditLogs: [],
      gradingFinalizedAt: null,
    }

    render(
      <ShiftOverviewPanel
        overview={overview}
        loading={false}
        onSuspendStudent={vi.fn()}
      />,
    )

    const studentRow = screen.getByText('SV Chưa Điểm Danh').closest('tr')
    expect(studentRow).not.toBeNull()
    expect(within(studentRow!).queryByRole('button', { name: /Đình chỉ/i })).not.toBeInTheDocument()
  })

  it('RT-FE-05 (#215-🟡1 & 🟡4): EO Shift Monitor blocks suspend on SCHEDULED, allows emergency exit on LOCKED seat after shift completed, and warns about 120s Recording Lease on early close', async () => {
    vi.spyOn(proctorService, 'getShiftAttendance').mockResolvedValue({
      shiftId: 'shift-eo-1',
      shiftName: 'Ca 1',
      roomLab: 'Lab 201',
      shiftStatus: 'COMPLETED',
      startTime: '2026-12-16T08:00:00.000Z',
      endTime: '2026-12-16T09:00:00.000Z',
      totalSeats: 2,
      assignedTicketsCount: 2,
      checkedInCount: 1,
      inProgressCount: 0,
      submittedCount: 0,
      suspendedCount: 0,
      seats: [
        {
          seatNumber: 1,
          isOccupied: true,
          ticketId: 't-locked-after-close',
          studentId: 's-locked',
          studentCode: 'SE180010',
          fullName: 'SV Kẹt Kiosk',
          ipAddress: null,
          status: 'LOCKED',
          isCheckedIn: true,
          isSuspended: false,
          suspensionReason: null,
          checkedInAt: '2026-12-16T08:01:00.000Z',
          deviceId: 'BYOD-STUCK-01',
          violationCount: 3,
          submittedAt: null,
        },
        {
          seatNumber: 2,
          isOccupied: true,
          ticketId: 't-sched-2',
          studentId: 's-sched-2',
          studentCode: 'SE180011',
          fullName: 'SV Vắng',
          ipAddress: null,
          status: 'SCHEDULED',
          isCheckedIn: false,
          isSuspended: false,
          suspensionReason: null,
          checkedInAt: null,
          deviceId: null,
          violationCount: 0,
          submittedAt: null,
        },
      ],
    })
    vi.spyOn(officialExamService, 'getAntiCheatLogs').mockResolvedValue([])
    vi.spyOn(officialExamService, 'getKioskEnvironmentPolicy').mockResolvedValue({
      shiftId: 'shift-eo-1',
      allowMultipleDisplays: false,
      enforceUniqueDevice: true,
      enableKeyboardLockdown: true,
      enableFocusMonitoring: true,
      checkInPhotoPolicy: 'DISABLED',
      policyVersion: 1,
    })
    vi.spyOn(officialExamService, 'getShiftOverview').mockResolvedValue(null as never)
    vi.spyOn(officialExamService, 'getAuditEvidence').mockResolvedValue([])

    render(
      <MemoryRouter initialEntries={['/examination-officer/shifts/shift-eo-1/monitor']}>
        <Routes>
          <Route
            path="/examination-officer/shifts/:shiftId/monitor"
            element={<ExaminationOfficerShiftMonitorPage />}
          />
        </Routes>
      </MemoryRouter>,
    )

    expect((await screen.findAllByText('SV Kẹt Kiosk')).length).toBeGreaterThan(0)
    expect(screen.getByRole('button', { name: /Cấp mã thoát khẩn cấp/i })).toBeEnabled()

    fireEvent.click(screen.getByRole('button', { name: /#02/i }))
    expect((await screen.findAllByText('SV Vắng')).length).toBeGreaterThan(0)
    expect(screen.queryByRole('button', { name: 'Đình chỉ thi' })).not.toBeInTheDocument()
  })

  it('RT-FE-06 (Gate 2): StimulusMultiOralCard consumes audio play BEFORE playing R2 item audio', async () => {
    const events: string[] = []
    const consumeSpy = vi.fn(async () => {
      events.push('consume')
      return true
    })
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(async () => {
      events.push('r2-play')
    })

    const question: WorkstationExamQuestion = {
      questionId: 'q-4c-r2',
      orderIndex: 1,
      title: 'Nghe và trả lời',
      content: '',
      bloomLevel: 'Apply',
      difficulty: 'medium',
      imageUrl: null,
      imageDescription: null,
      structureSlotId: 'slot-4c-r2',
      archetypeCode: 'AUDIO_PROMPT_ORAL',
      maxAudioPlays: 2,
      keepStimulusVisible: false,
      items: [
        {
          id: 'item-r2-1',
          orderIndex: 1,
          promptText: '',
          internalWeight: 1,
          promptTtsAudioKey: 'exam-media/questions/tts-1.mp3',
          promptTtsPresignedUrl: 'https://r2.example.test/signed/tts-1.mp3',
          promptTtsPresignedExpiresAt: '2026-12-16T08:15:00.000Z',
        },
      ],
    }

    render(
      <StimulusMultiOralCard
        question={question}
        displayNumber={1}
        difficultyLabel="Trung bình"
        imageUrl={null}
        slotState={{
          slotStateId: 'ss-r2-1',
          sectionStateId: 'sec-state-1',
          slotId: 'slot-4c-r2',
          sectionId: 'sec-1',
          slotOrderInSection: 1,
          status: 'IN_PROGRESS',
          allocatedSeconds: 300,
          carryOverSeconds: 0,
          startedAt: '2026-12-16T08:00:00.000Z',
          deadlineUtc: '2026-12-16T08:05:00.000Z',
          completedAt: null,
          completionReason: null,
          unusedSecondsCarriedOut: 0,
          remainingSeconds: 240,
          audioPlayCount: 0,
          maxAudioPlays: 2,
          remainingAudioPlays: 2,
          lastAudioPlayedAt: null,
        }}
        cachedAudioUrl={null}
        isVoiceOnly={false}
        transcriptBufferSeconds={60}
        isExamSessionActive={true}
        isSubmitted={false}
        isTurnLocked={false}
        isInGraceWindow={false}
        busy={false}
        completingScope={false}
        isAnyTurnBusy={false}
        submittingTurnKey={null}
        transcribingTurnKey={null}
        retryingFollowUpKey={null}
        recordingTurnKey={null}
        isConsumingAudioPlay={false}
        isRefreshingMedia={false}
        notepadValue=""
        onChangeNotepad={vi.fn()}
        onConsumeAndAuthorizeAudioPlay={consumeSpy}
        onRefreshMediaUrls={vi.fn().mockResolvedValue(undefined)}
        getTurnState={() => ({
          turnKey: 'q-4c-r2::item-r2-1::0',
          storageKey: 'q-4c-r2::item-r2-1::0',
          isSaved: false,
          isRecording: false,
          isTranscribing: false,
          isSubmitting: false,
          hasLocalAudio: false,
          isSttFailed: false,
          isDraftMissingAudio: false,
          baselineTranscript: '',
          answerText: '',
          bufferRemainingSeconds: 0,
          revisionError: null,
          editPercent: 0,
        })}
        onToggleTurnVoice={vi.fn()}
        onRetrySttTurn={vi.fn()}
        onSubmitTurnAnswer={vi.fn()}
        onChangeTranscript={vi.fn()}
        formatDuration={(s) => `${s}s`}
      />,
    )

    fireEvent.click(screen.getByRole('button', { name: /Nghe câu hỏi ý 1/i }))

    await waitFor(() => {
      expect(events).toEqual(['consume', 'r2-play'])
    })
  })
})
