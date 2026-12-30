import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ExaminationOfficerGradePublicationPage } from '../ExaminationOfficerGradePublicationPage'
import { officialExamService } from '@/services/officialExam.service'
import { proctorService } from '@/services/proctor.service'
import type { AuditEvidenceItem, ExamShift } from '@/types/officialExam.types'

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
    publishGrades: vi.fn(),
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
const publishGrades = vi.mocked(officialExamService.publishGrades)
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
    getAuditEvidence.mockResolvedValue([auditedItem])
    publishGrades.mockResolvedValue({
      shiftId: 'shift-grade-1',
      totalPublished: 1,
      publishedAt: '2026-11-20T12:00:00.000Z',
      message: 'Đã công bố điểm toàn ca.',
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

  it('requires explicit consent for early publication and never retries a second conflict', async () => {
    const conflict = { status: 409, errorCode: 'EARLY_PARTIAL_PUBLISH_CONFIRMATION_REQUIRED',
      detail: 'Còn phòng chưa kết thúc.' }
    publishGrades.mockRejectedValueOnce(conflict).mockRejectedValueOnce(conflict).mockRejectedValueOnce(conflict)
    renderGradePage()
    await screen.findByText('SE170001 · Nguyen Van A')
    for (const cancel of [true, false]) {
      fireEvent.click(screen.getByRole('button', { name: 'Công bố điểm' }))
      fireEvent.click(screen.getByRole('button', { name: 'Xác nhận công bố điểm' }))
      const confirm = await screen.findByRole('button', { name: 'Xác nhận công bố sớm' })
      expect(publishGrades).toHaveBeenLastCalledWith('shift-grade-1')
      fireEvent.click(cancel ? screen.getByRole('button', { name: 'Hủy' }) : confirm)
      await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument())
      expect(publishGrades).toHaveBeenCalledTimes(cancel ? 1 : 3)
    }
    expect(publishGrades).toHaveBeenLastCalledWith('shift-grade-1', { confirmEarlyPartialPublish: true })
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
    await waitFor(() => expect(publishGrades).toHaveBeenCalledWith('shift-grade-1'))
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
