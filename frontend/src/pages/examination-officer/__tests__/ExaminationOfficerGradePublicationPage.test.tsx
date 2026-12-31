import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ExaminationOfficerGradePublicationPage } from '../ExaminationOfficerGradePublicationPage'
import { officialExamService } from '@/services/officialExam.service'
import { proctorService } from '@/services/proctor.service'
import type {
  AuditEvidenceItem,
  AuditFollowUpEvidenceItem,
  AuditMainSubmissionItem,
  ExamShift,
} from '@/types/officialExam.types'

vi.mock('@/services/proctor.service', () => ({
  proctorService: {
    suspendTicket: vi.fn(),
  },
}))

vi.mock('@/services/officialExam.service', () => ({
  officialExamService: {
    getAuditEvidence: vi.fn(),
    getShifts: vi.fn(),
    getShiftOverview: vi.fn(),
    resolveTicketReconciliation: vi.fn(),
    publishGrades: vi.fn(),
    publishSessionGrades: vi.fn(),
    exportSessionExcel: vi.fn(),
    markAbsentTickets: vi.fn(),
    unsuspendTicket: vi.fn(),
    reassignShiftStaff: vi.fn(),
    getShiftStaff: vi.fn(),
    exportShiftExcel: vi.fn(),
    exportShiftPdf: vi.fn(),
  },
}))

const getAuditEvidence = vi.mocked(officialExamService.getAuditEvidence)
const getShifts = vi.mocked(officialExamService.getShifts)
const getShiftOverview = vi.mocked(officialExamService.getShiftOverview)
const resolveTicketReconciliation = vi.mocked(officialExamService.resolveTicketReconciliation)
const publishGrades = vi.mocked(officialExamService.publishGrades)
const publishSessionGrades = vi.mocked(officialExamService.publishSessionGrades)
const markAbsentTickets = vi.mocked(officialExamService.markAbsentTickets)
const unsuspendTicket = vi.mocked(officialExamService.unsuspendTicket)
const suspendTicket = vi.mocked(proctorService.suspendTicket)

const baseShift: ExamShift = {
  id: 'shift-grade-1',
  gradingFinalizedAt: '2026-11-20T10:00:00Z',
  sessionId: 'session-1',
  shiftName: 'Ca 1 - Sáng',
  roomLab: 'LAB-301',
  startTime: '2026-11-20T08:00:00.000Z',
  endTime: '2026-11-20T09:30:00.000Z',
  proctorUserId: 'proctor-1',
  examinerUserId: 'examiner-1',
  examinerName: 'Giám khảo A',
  proctorName: 'Giám thị A',
  status: 'completed',
  isGradesPublished: false,
  gradesPublishedAt: null,
}

const auditedItem: AuditEvidenceItem = {
  ticketId: 'ticket-1',
  studentCode: 'SE170001',
  fullName: 'Nguyen Van A',
  seatNumber: 1,
  status: 'AUDITED',
  audioR2Url: null,
  audioHashSha256: null,
  transcriptWhisper: 'Answer',
  aiScore: 8.0,
  confidenceScore: 0.92,
  isSuspicious: false,
  suspiciousReason: null,
  cotTrace: 'Solid',
  finalScore: 8.0,
  isLocked: true,
}

function createRoleplayMainSubmission(
  overrides: Partial<AuditMainSubmissionItem> = {},
): AuditMainSubmissionItem {
  return {
    submissionId: 'roleplay-main-1',
    examQuestionId: 'roleplay-question-1',
    orderIndex: 1,
    questionTitle: 'AI Roleplay',
    questionContent: null,
    questionImageUrl: null,
    questionImageDescription: null,
    audioR2Url: null,
    audioHashSha256: null,
    transcriptWhisper: null,
    timestampsWhisper: null,
    aiScore: null,
    confidenceScore: null,
    isSuspicious: true,
    suspiciousReason: 'AI system interruption',
    finalScore: null,
    cotTrace: null,
    sectionId: null,
    sectionOrderIndex: null,
    sectionTitle: null,
    questionTypeName: 'AI Roleplay',
    maxPoints: 10,
    weightedAiScore: null,
    weightedFinalScore: null,
    archetypeCode: 'AI_ROLEPLAY',
    ...overrides,
  }
}

function createRoleplayFollowUpEvidence(
  overrides: Partial<AuditFollowUpEvidenceItem> = {},
): AuditFollowUpEvidenceItem {
  return {
    submissionId: 'roleplay-followup-1',
    parentSubmissionId: 'roleplay-main-1',
    examQuestionId: 'roleplay-question-1',
    followUpIndex: 1,
    followUpPrompt: 'Could you explain your choice?',
    transcriptWhisper: null,
    timestampsWhisper: null,
    audioR2Url: null,
    audioHashSha256: null,
    aiScore: null,
    finalScore: null,
    cotTrace: null,
    ...overrides,
  }
}

function renderGradePage() {
  return render(
    <MemoryRouter initialEntries={['/examination-officer/grades/shift-grade-1']}>
      <Routes>
        <Route
          path="/examination-officer/grades/:shiftId"
          element={<ExaminationOfficerGradePublicationPage />}
        />
      </Routes>
    </MemoryRouter>,
  )
}

describe('ExaminationOfficerGradePublicationPage', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    getShifts.mockResolvedValue([baseShift])
    getShiftOverview.mockResolvedValue(null as never)
    resolveTicketReconciliation.mockResolvedValue({
      ticketId: 'ticket-05a',
      shiftId: 'shift-grade-1',
      resolutionDecision: 'GRADE_AS_IS',
      ticketStatus: 'AUDITED',
      resolvedAuditCount: 1,
      resolvedAtUtc: '2026-11-20T12:00:00.000Z',
      reason: 'Đã đối chiếu biên nhận bài làm đầy đủ.',
    })
    getAuditEvidence.mockResolvedValue([auditedItem])
    publishGrades.mockResolvedValue({
      shiftId: 'shift-grade-1',
      totalPublished: 1,
      publishedAt: '2026-11-20T12:00:00.000Z',
      message: 'Đã công bố điểm toàn ca.',
    })
    publishSessionGrades.mockResolvedValue({
      sessionId: 'session-1',
      publishedShiftCount: 1,
      totalPublishedTickets: 1,
      publishedAt: '2026-11-20T12:00:00.000Z',
      sessionStatus: 'CONCLUDED',
      message: 'Đã công bố điểm toàn đợt thi.',
    })
    markAbsentTickets.mockResolvedValue({
      shiftId: 'shift-grade-1',
      markedCount: 1,
      markedStudentCodes: ['SE170002'],
      updatedAt: '2026-11-20T12:00:00.000Z',
      message: 'Đã chốt vắng thi (0đ) cho 1 thí sinh.',
    })
    unsuspendTicket.mockResolvedValue({
      ticketId: 'ticket-susp-1',
      shiftId: 'shift-grade-1',
      studentCode: 'SE170003',
      fullName: 'Le Van C',
      seatNumber: 3,
      previousStatus: 'LOCKED',
      newStatus: 'AI_GRADED',
      reopenedForExam: false,
      requeuedGradingJobs: 1,
      updatedAt: '2026-11-20T12:05:00.000Z',
      message: 'Đã gỡ đình chỉ và khôi phục bài nộp để chấm lại.',
    })
  })

  it('blocks publication after the last individual confirmation until the examiner hands off the shift', async () => {
    getShifts.mockResolvedValue([{ ...baseShift, gradingFinalizedAt: null }])
    renderGradePage()
    expect(await screen.findByText(/Giảng viên cần chọn “Hoàn tất hậu kiểm”/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Công bố điểm' })).toBeDisabled()
    expect(publishGrades).not.toHaveBeenCalled()
  })

  it('resolves a pending 05-A ticket before publication using the selected decision and reason', async () => {
    getShiftOverview.mockResolvedValue({
      shiftId: 'shift-grade-1',
      sessionId: 'session-1',
      semesterCode: 'FA26',
      semesterName: 'Fall 2026',
      courseId: 'course-1',
      courseCode: 'PRN231',
      courseName: 'Backend',
      examAttemptType: 'FE',
      shiftName: 'Ca 1 - Sáng',
      roomLab: 'LAB-301',
      maxSeats: 24,
      startTime: '2026-11-20T08:00:00.000Z',
      endTime: '2026-11-20T09:30:00.000Z',
      status: 'completed',
      isExamPublished: false,
      publishedAt: null,
      isGradesPublished: false,
      gradesPublishedAt: null,
      certificateHash: null,
      proctorUserId: 'proctor-1',
      proctorName: 'Giám thị A',
      proctorEmail: null,
      examinerUserId: 'examiner-1',
      examinerName: 'Giám khảo A',
      examinerEmail: null,
      examOfficerName: null,
      summary: {
        totalTickets: 1,
        scheduledCount: 0,
        inProgressCount: 0,
        submittedCount: 0,
        aiGradedCount: 0,
        auditedCount: 1,
        violationLockedCount: 0,
        finalizedCount: 0,
        publishedCount: 0,
        absentCount: 0,
        suspendedCount: 0,
        canReassignStaff: false,
        canMarkAbsent: false,
        canFinalizeGrading: false,
        canPublishGrades: false,
        pending05AReconciliationCount: 1,
      },
      students: [
        {
          ticketId: 'ticket-05a',
          studentId: 'student-1',
          studentCode: 'SE170001',
          fullName: 'Nguyễn Văn A',
          seatNumber: 1,
          status: 'AUDITED',
          isLocked: false,
          isViolationLocked: false,
          isSuspended: false,
          isAbsent: false,
          examSetCode: null,
          deviceId: 'BYOD-1',
          deviceUnlockCount: 0,
          violationCount: 0,
          aiScore: 7,
          finalScore: 7,
          auditedByName: null,
          overrideReason: null,
          submittedAt: null,
          gradesPublishedAt: null,
          hasPending05AReconciliation: true,
        },
      ],
      recentAuditLogs: [],
    })

    renderGradePage()

    expect(await screen.findByText(/Đối soát hồ sơ bài làm 05-A · 1 vé đang chờ/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Đối soát 05-A' }))
    fireEvent.click(screen.getByRole('radio', { name: /Ghi nhận 0 điểm/ }))
    fireEvent.change(screen.getByLabelText(/Lý do đối soát/), {
      target: { value: 'Đã xác minh hồ sơ thiếu bằng chứng hợp lệ.' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Xác nhận đối soát' }))

    await waitFor(() =>
      expect(resolveTicketReconciliation).toHaveBeenCalledWith('ticket-05a', {
        resolutionDecision: 'FORCE_ZERO',
        reason: 'Đã xác minh hồ sơ thiếu bằng chứng hợp lệ.',
      }),
    )
  })

  it('asks the examiner to confirm recorded roleplay turns after an AI interruption', async () => {
    getAuditEvidence.mockResolvedValue([
      {
        ...auditedItem,
        status: 'AI_GRADED',
        mainSubmissions: [
          createRoleplayMainSubmission({
            gradingStatus: 'ai_graded',
            followUpGenerationStatus: 'SKIPPED_SYSTEM_ERROR',
            transcriptWhisper: 'I would choose the first option.',
          }),
        ],
        followUpItems: [
          createRoleplayFollowUpEvidence({
            audioHashSha256: 'a'.repeat(64),
            transcriptWhisper: 'The reason is the travel time.',
          }),
        ],
      },
    ])

    renderGradePage()

    expect(
      await screen.findByText(
        'AI gián đoạn · Giám khảo cần xác nhận 2 lượt nói đã ghi nhận',
      ),
    ).toBeInTheDocument()
    expect(screen.queryByText(/xem xét xếp thi bù/)).not.toBeInTheDocument()
  })

  it('suggests makeup review when an AI roleplay failure has no spoken turns', async () => {
    getAuditEvidence.mockResolvedValue([
      {
        ...auditedItem,
        status: 'AI_GRADED',
        mainSubmissions: [
          createRoleplayMainSubmission({
            gradingStatus: 'failed',
            gradingFailureCode: 'AI_ROLEPLAY_ZERO_TURNS_REQUIRES_RESCHEDULE',
          }),
        ],
        followUpItems: [],
      },
    ])

    renderGradePage()

    expect(
      await screen.findByText('AI gặp sự cố trước lượt nói · chờ Giám khảo xác nhận'),
    ).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /xếp thi bù/i })).not.toBeInTheDocument()
  })

  it('shows processing until grading of captured roleplay turns reaches a terminal state', async () => {
    getAuditEvidence.mockResolvedValue([
      {
        ...auditedItem,
        status: 'SUBMITTED',
        mainSubmissions: [
          createRoleplayMainSubmission({
            gradingStatus: 'pending',
            followUpGenerationStatus: 'SKIPPED_SYSTEM_ERROR',
            audioHashSha256: 'a'.repeat(64),
          }),
        ],
      },
    ])

    renderGradePage()

    expect(
      await screen.findByText('Đang xử lý các lượt nói đã ghi nhận sau sự cố AI.'),
    ).toBeInTheDocument()
    expect(screen.queryByText(/Giám khảo cần xác nhận/)).not.toBeInTheDocument()
  })

  it('shows a neutral examiner confirmation when outage turn evidence is unavailable without the zero-turn failure code', async () => {
    getAuditEvidence.mockResolvedValue([
      {
        ...auditedItem,
        status: 'AI_GRADED',
        mainSubmissions: [
          createRoleplayMainSubmission({
            gradingStatus: 'ai_graded',
            followUpGenerationStatus: 'SKIPPED_SYSTEM_ERROR',
          }),
        ],
        followUpItems: [],
      },
    ])

    renderGradePage()

    expect(
      await screen.findByText('AI gián đoạn · Giám khảo cần xác nhận bài Roleplay'),
    ).toBeInTheDocument()
    expect(screen.queryByText(/xem xét xếp thi bù/)).not.toBeInTheDocument()
  })

  it('keeps the interruption in processing while a related follow-up submission is pending', async () => {
    getAuditEvidence.mockResolvedValue([
      {
        ...auditedItem,
        status: 'AI_GRADED',
        mainSubmissions: [
          createRoleplayMainSubmission({
            gradingStatus: 'ai_graded',
            followUpGenerationStatus: 'SKIPPED_SYSTEM_ERROR',
          }),
        ],
        followUpItems: [
          createRoleplayFollowUpEvidence({
            gradingStatus: 'pending',
            audioHashSha256: 'a'.repeat(64),
          }),
        ],
      },
    ])

    renderGradePage()

    expect(
      await screen.findByText('Đang xử lý các lượt nói đã ghi nhận sau sự cố AI.'),
    ).toBeInTheDocument()
    expect(screen.queryByText(/Giám khảo cần xác nhận/)).not.toBeInTheDocument()
  })

  it('hides roleplay interruption guidance after the ticket has been audited', async () => {
    getAuditEvidence.mockResolvedValue([
      {
        ...auditedItem,
        status: 'AUDITED',
        mainSubmissions: [
          createRoleplayMainSubmission({
            followUpGenerationStatus: 'SKIPPED_SYSTEM_ERROR',
          }),
        ],
      },
    ])

    renderGradePage()

    expect(screen.queryByText(/AI gặp sự cố trước lượt nói/)).not.toBeInTheDocument()
    expect(screen.queryByText(/AI gián đoạn · Giám khảo cần xác nhận/)).not.toBeInTheDocument()
  })

  it('publishes via ConfirmDialog (zero window.confirm) and preserves ĐÃ CÔNG BỐ across F5 remount', async () => {
    const confirmSpy = vi.spyOn(window, 'confirm')
    const firstRender = renderGradePage()

    expect(await screen.findByText('SE170001 · Nguyen Van A')).toBeInTheDocument()
    expect(screen.getByText('Chưa công bố')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Xuất Excel' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Xuất PDF' })).toBeDisabled()

    getAuditEvidence.mockResolvedValue([{ ...auditedItem, status: 'PUBLISHED', isLocked: true }])
    getShifts.mockResolvedValue([
      {
        ...baseShift,
        isGradesPublished: true,
        gradesPublishedAt: '2026-11-20T12:00:00.000Z',
      },
    ])

    fireEvent.click(screen.getByRole('button', { name: 'Công bố điểm' }))
    expect(confirmSpy).not.toHaveBeenCalled()
    expect(await screen.findByRole('alertdialog')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Xác nhận công bố điểm' }))
    await waitFor(() => expect(publishGrades).toHaveBeenCalledWith('shift-grade-1', {}))
    expect((await screen.findAllByText('Đã công bố')).length).toBeGreaterThan(0)
    expect(screen.queryByRole('button', { name: 'Công bố điểm' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Xuất Excel' })).toBeEnabled()
    expect(screen.getByRole('button', { name: 'Xuất PDF' })).toBeEnabled()

    firstRender.unmount()

    // Simulate F5 full reload where local React state resets to initial values
    renderGradePage()
    expect(await screen.findByText('SE170001 · Nguyen Van A')).toBeInTheDocument()
    expect(screen.getAllByText('Đã công bố').length).toBeGreaterThan(0)
    expect(screen.queryByRole('button', { name: 'Công bố điểm' })).not.toBeInTheDocument()

    confirmSpy.mockRestore()
  })

  it('requires an explicit checkbox before an early partial room publication and sends the backend confirmation flag', async () => {
    getShifts.mockResolvedValue([
      baseShift,
      {
        ...baseShift,
        id: 'shift-grade-2',
        shiftName: 'Ca 2',
        status: 'scheduled',
        startTime: '2099-11-20T13:00:00.000Z',
        endTime: '2099-11-20T14:30:00.000Z',
      },
    ])

    renderGradePage()
    const publishRoomButton = await screen.findByRole('button', { name: 'Công bố điểm' })
    await waitFor(() => expect(publishRoomButton).toBeEnabled())
    fireEvent.click(publishRoomButton)
    const dialog = await screen.findByRole('alertdialog')
    fireEvent.click(within(dialog).getByRole('button', { name: 'Xác nhận công bố điểm' }))
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('xác nhận rõ việc công bố riêng ca này')
    expect(publishGrades).not.toHaveBeenCalled()

    fireEvent.click(within(dialog).getByRole('checkbox'))
    fireEvent.click(within(dialog).getByRole('button', { name: 'Xác nhận công bố điểm' }))
    await waitFor(() =>
      expect(publishGrades).toHaveBeenCalledWith('shift-grade-1', {
        confirmEarlyPartialPublish: true,
      }),
    )
  })

  it('offers atomic whole-session publication from the grade page', async () => {
    renderGradePage()
    const publishSessionButton = await screen.findByRole('button', { name: /Công bố toàn đợt \(1 ca\)/ })
    await waitFor(() => expect(publishSessionButton).toBeEnabled())
    fireEvent.click(publishSessionButton)
    const dialog = await screen.findByRole('alertdialog')
    expect(within(dialog).getByText(/tất cả hoặc không ca nào/)).toBeInTheDocument()
    fireEvent.click(within(dialog).getByRole('button', { name: 'Xác nhận công bố toàn đợt' }))
    await waitFor(() => expect(publishSessionGrades).toHaveBeenCalledWith('session-1'))
  })

  it('blocks publish when an unresolved suspicious submission has not been audited yet', async () => {
    getAuditEvidence.mockResolvedValue([
      {
        ...auditedItem,
        status: 'AI_GRADED',
        isLocked: false,
        isSuspicious: true,
        suspiciousReason: 'Confidence < 0.7',
      },
    ])

    renderGradePage()

    expect(await screen.findByText(/Còn 1 bài nghi ngờ chưa được Giám khảo hậu kiểm/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Công bố điểm' })).toBeDisabled()
  })

  it('blocks publishing when a ticket is Kiosk anti-cheat auto-locked (status LOCKED, isLocked false) and allows officially suspended tickets (status LOCKED, isLocked true)', async () => {
    getAuditEvidence.mockResolvedValue([
      {
        ...auditedItem,
        status: 'LOCKED',
        isLocked: false,
        aiScore: 0,
        finalScore: 0,
        isSuspicious: false,
      },
    ])

    const { unmount } = renderGradePage()

    expect(await screen.findByText('SE170001 · Nguyen Van A')).toBeInTheDocument()
    expect(screen.getByText('Chưa công bố')).toBeInTheDocument()
    expect(
      screen.getByText(
        'Còn 1 vé bị Kiosk tự khóa do vi phạm chưa được đình chỉ hoặc hậu kiểm.',
      ),
    ).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Công bố điểm' })).toBeDisabled()
    unmount()

    getAuditEvidence.mockResolvedValue([
      {
        ...auditedItem,
        status: 'LOCKED',
        isLocked: true,
        aiScore: 0,
        finalScore: 0,
        isSuspicious: false,
      },
    ])

    renderGradePage()
    expect(await screen.findByText('SE170001 · Nguyen Van A')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Công bố điểm' })).toBeEnabled()
  })

  it('allows publishing after explicit shift finalization and blocks in_progress before endTime', async () => {
    getAuditEvidence.mockResolvedValue([
      {
        ...auditedItem,
        status: 'AUDITED',
        isLocked: true,
      },
    ])

    const { unmount } = renderGradePage()
    expect(await screen.findByText('SE170001 · Nguyen Van A')).toBeInTheDocument()
    expect(screen.getByText('Chưa công bố')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Công bố điểm' })).toBeEnabled()
    unmount()

    getShifts.mockResolvedValue([
      {
        ...baseShift,
        status: 'in_progress',
        endTime: '2099-11-20T09:30:00.000Z',
      },
    ])
    getAuditEvidence.mockResolvedValue([
      {
        ...auditedItem,
        status: 'SUBMITTED',
        aiScore: null,
        finalScore: null,
        isLocked: false,
      },
    ])

    renderGradePage()
    expect(
      await screen.findByText(/Ca thi đang diễn ra và chưa tới giờ kết thúc\./),
    ).toBeInTheDocument()
    expect(screen.getByText(/Còn 1 bài thi chưa hoàn tất chấm AI\./)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Công bố điểm' })).toBeDisabled()
  })

  it('blocks publish when tickets are not yet finalized by examiner (isLocked=false) and shows chốt điểm progress', async () => {
    getAuditEvidence.mockResolvedValue([
      { ...auditedItem, ticketId: 'ticket-1', isLocked: true },
      {
        ...auditedItem,
        ticketId: 'ticket-2',
        studentCode: 'SE170002',
        fullName: 'Tran Thi B',
        seatNumber: 2,
        status: 'AI_GRADED',
        isLocked: false,
      },
    ])

    renderGradePage()

    expect(await screen.findByText('Đã chốt điểm: 1/2 thí sinh')).toBeInTheDocument()
    expect(
      screen.getByText(
        'Cần Giám khảo chốt điểm toàn bộ 2/2 bài (hiện đã chốt 1/2) trước khi công bố điểm.',
      ),
    ).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Công bố điểm' })).toBeDisabled()
  })

  it('supports one-click mark absent (0đ) and unsuspend dialog on suspended unlocked tickets', async () => {
    getAuditEvidence.mockResolvedValue([
      {
        ...auditedItem,
        ticketId: 'ticket-abs-1',
        studentCode: 'SE170002',
        fullName: 'Tran Thi B',
        seatNumber: 2,
        status: 'SCHEDULED',
        aiScore: null,
        finalScore: null,
        isLocked: false,
      },
      {
        ...auditedItem,
        ticketId: 'ticket-susp-1',
        studentCode: 'SE170003',
        fullName: 'Le Van C',
        seatNumber: 3,
        status: 'LOCKED',
        aiScore: 0,
        finalScore: 0,
        isLocked: false,
        overrideReason: '[SUSPENDED - Blur=4] Rời cửa sổ thi nhiều lần',
      },
    ])

    renderGradePage()

    expect(await screen.findByText('Đình chỉ (0.00đ)')).toBeInTheDocument()
    const markAbsentBtn = screen.getByRole('button', {
      name: /Chốt vắng thi \(0đ\) cho 1 thí sinh/i,
    })
    fireEvent.click(markAbsentBtn)
    expect(await screen.findByRole('alertdialog')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Xác nhận chốt vắng thi' }))
    await waitFor(() => expect(markAbsentTickets).toHaveBeenCalledWith('shift-grade-1'))

    const unsuspendBtn = await screen.findByRole('button', { name: /Gỡ đình chỉ/i })
    fireEvent.click(unsuspendBtn)
    const dialog = await screen.findByRole('dialog')
    fireEvent.change(dialog.querySelector('textarea') as HTMLTextAreaElement, {
      target: {
        value: 'Đã xác minh lại biên bản giám thị, sự cố do hệ điều hành bật thông báo ngoài ý muốn.',
      },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Xác nhận gỡ đình chỉ' }))
    await waitFor(() =>
      expect(unsuspendTicket).toHaveBeenCalledWith('ticket-susp-1', {
        reason:
          'Đã xác minh lại biên bản giám thị, sự cố do hệ điều hành bật thông báo ngoài ý muốn.',
        reopenForExam: false,
      }),
    )
  })

  it('allows EO to suspend a Kiosk auto-locked ticket after shift completion directly on GradePublicationPage', async () => {
    suspendTicket.mockResolvedValue({
      ticketId: 'ticket-autolock-1',
      shiftId: 'shift-grade-1',
      studentId: 'sv-1',
      studentCode: 'SE170099',
      fullName: 'Pham Van D',
      seatNumber: 9,
      ipAddress: null,
      status: 'AUDITED',
      isSuspended: true,
      suspensionReason: '[SUSPENDED] Xác nhận vi phạm chuyển cửa sổ sau khi đóng ca thi.',
      updatedAt: '2026-11-20T10:00:00.000Z',
    })
    getAuditEvidence.mockResolvedValue([
      {
        ...auditedItem,
        ticketId: 'ticket-autolock-1',
        studentCode: 'SE170099',
        fullName: 'Pham Van D',
        seatNumber: 9,
        status: 'LOCKED',
        aiScore: null,
        finalScore: null,
        isLocked: false,
        overrideReason: null,
      },
    ])

    renderGradePage()

    expect(await screen.findByText('Kiosk tự khóa')).toBeInTheDocument()
    const suspendBtn = screen.getByRole('button', { name: /Đình chỉ thi/i })
    fireEvent.click(suspendBtn)

    const dialog = await screen.findByRole('dialog')
    fireEvent.change(dialog.querySelector('textarea') as HTMLTextAreaElement, {
      target: {
        value: 'Xác nhận vi phạm chuyển cửa sổ sau khi đóng ca thi.',
      },
    })
    fireEvent.click(screen.getByRole('button', { name: /Xác nhận đình chỉ/i }))

    await waitFor(() =>
      expect(suspendTicket).toHaveBeenCalledWith('ticket-autolock-1', {
        reason: 'Xác nhận vi phạm chuyển cửa sổ sau khi đóng ca thi.',
        blurViolationCount: 0,
      }),
    )
  })

  it('blocks grade publication and highlights students with pending pronunciation review', async () => {
    getAuditEvidence.mockResolvedValue([
      {
        ...auditedItem,
        ticketId: 'ticket-pron-1',
        studentCode: 'SE170123',
        fullName: 'Nguyen Thi Pronunciation',
        isLocked: true,
        mainSubmissions: [
          {
            submissionId: 'sub-pron-1',
            examQuestionId: 'q-pron-1',
            orderIndex: 1,
            questionTitle: 'Word Reading',
            questionContent: 'Read words aloud',
            questionImageUrl: null,
            questionImageDescription: null,
            audioR2Url: null,
            audioHashSha256: null,
            transcriptWhisper: 'apple banana',
            timestampsWhisper: null,
            aiScore: 8,
            confidenceScore: 0.9,
            isSuspicious: false,
            suspiciousReason: null,
            finalScore: 8,
            cotTrace: null,
            sectionId: null,
            sectionOrderIndex: null,
            sectionTitle: null,
            questionTypeName: null,
            maxPoints: 10,
            weightedAiScore: 8,
            weightedFinalScore: 8,
            requiresPronunciationReview: true,
          },
        ],
      },
    ])

    renderGradePage()

    expect(
      await screen.findByText(/Còn 1 bài thi chờ Giảng viên duyệt phát âm từng từ/i),
    ).toBeInTheDocument()
    expect(screen.getByText('Chờ duyệt phát âm')).toBeInTheDocument()
    expect(screen.getByText('Chờ GV duyệt phát âm (1 câu)')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Công bố điểm' })).toBeDisabled()
  })
})
