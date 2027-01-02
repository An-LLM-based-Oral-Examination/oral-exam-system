import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { officialExamService } from '@/services/officialExam.service'
import type { AuditEvidenceItem, ShiftOverviewStudent } from '@/types/officialExam.types'
import { AuditEvidencePage } from '../AuditEvidencePage'
import { DepartmentHeadReconciliationPanel } from '../DepartmentHeadReconciliationPanel'

vi.mock('@/hooks/useAuth', () => ({
  useAuth: () => ({
    user: { id: 'examiner-1', role: 'lecturer', fullName: 'Giám Khảo Ca Thi' },
  }),
}))

vi.mock('@/services/officialExam.service', () => ({
  officialExamService: {
    resolveTicketReconciliation: vi.fn(),
    getShifts: vi.fn(),
    getAuditEvidence: vi.fn(),
    getShiftOverview: vi.fn(),
    finalizeShiftGrading: vi.fn(),
  },
}))

const pendingStudent: ShiftOverviewStudent = {
  ticketId: 'ticket-dh-05a',
  studentId: 'stu-1',
  studentCode: 'SE180123',
  fullName: 'Trần Minh Khôi',
  seatNumber: 4,
  status: 'SUBMITTED',
  isLocked: false,
  isViolationLocked: false,
  isSuspended: false,
  isAbsent: false,
  examSetCode: 'SET-01',
  deviceId: 'BYOD-01',
  deviceUnlockCount: 1,
  violationCount: 0,
  aiScore: 6.5,
  finalScore: null,
  auditedByName: null,
  overrideReason: null,
  submittedAt: '2027-01-02T09:00:00.000Z',
  gradesPublishedAt: null,
  hasPending05AReconciliation: true,
  reconciliation: {
    decision: null,
    cause: 'Đổi máy khi chưa đồng bộ',
    verification: null,
    received: 2,
    missing: 1,
    reportedAt: ['2027-01-02T09:00:00.000Z'],
  },
}

describe('DepartmentHeadReconciliationPanel', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('submits FORCE_ZERO decision with validated reason and notifies parent on completion', async () => {
    const onResolved = vi.fn()
    const onInspectTicket = vi.fn()
    vi.mocked(officialExamService.resolveTicketReconciliation).mockResolvedValue({
      ticketId: pendingStudent.ticketId,
      shiftId: 'shift-1',
      resolutionDecision: 'FORCE_ZERO',
      ticketStatus: 'AUDITED',
      resolvedAuditCount: 1,
      resolvedAtUtc: '2027-01-02T09:10:00.000Z',
      reason: 'Đã kiểm tra bằng chứng âm thanh bị thiếu và chốt 0 điểm theo quy chế.',
    })

    render(
      <DepartmentHeadReconciliationPanel
        students={[pendingStudent]}
        alreadyPublished={false}
        onInspectTicket={onInspectTicket}
        onResolved={onResolved}
      />,
    )

    expect(
      screen.getByText(/Đối soát hồ sơ bất thường 05-A · 1 vé cần Giám khảo xử lý/),
    ).toBeInTheDocument()
    expect(screen.getByText(/Đổi máy khi chưa đồng bộ/)).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: /Xem bài làm/ }))
    expect(onInspectTicket).toHaveBeenCalledWith('ticket-dh-05a')

    fireEvent.click(screen.getByRole('button', { name: /Đối soát 05-A/ }))
    const confirmBtn = screen.getByRole('button', { name: 'Xác nhận đối soát' })
    expect(confirmBtn).toBeDisabled()

    fireEvent.click(screen.getByRole('radio', { name: /Ghi nhận 0\.00 điểm/ }))
    fireEvent.change(screen.getByLabelText(/Căn cứ đối soát/), {
      target: { value: 'Quá ngắn' },
    })
    expect(confirmBtn).toBeDisabled()

    fireEvent.change(screen.getByLabelText(/Căn cứ đối soát/), {
      target: { value: 'Đã kiểm tra bằng chứng âm thanh bị thiếu và chốt 0 điểm theo quy chế.' },
    })
    expect(confirmBtn).toBeEnabled()

    fireEvent.click(confirmBtn)

    await waitFor(() => {
      expect(officialExamService.resolveTicketReconciliation).toHaveBeenCalledWith(
        'ticket-dh-05a',
        {
          resolutionDecision: 'FORCE_ZERO',
          reason: 'Đã kiểm tra bằng chứng âm thanh bị thiếu và chốt 0 điểm theo quy chế.',
        },
      )
    })
    expect(onResolved).toHaveBeenCalledWith(
      'Đã đối soát 05-A vé SE180123 và ghi nhận 0.00 điểm.',
    )
  })

  it('submits GRADE_AS_IS decision and renders RFC 7807 conflict error when server rejects', async () => {
    const onResolved = vi.fn()
    vi.mocked(officialExamService.resolveTicketReconciliation)
      .mockRejectedValueOnce({
        status: 409,
        detail: 'Vé thi vẫn đang chờ đồng bộ gói niêm phong sau ca thi.',
      })
      .mockResolvedValueOnce({
        ticketId: pendingStudent.ticketId,
        shiftId: 'shift-1',
        resolutionDecision: 'GRADE_AS_IS',
        ticketStatus: 'AI_GRADED',
        resolvedAuditCount: 1,
        resolvedAtUtc: '2027-01-02T09:12:00.000Z',
        reason: 'Đã nghe đủ 2 câu có âm thanh hợp lệ, giữ nguyên điểm các câu đã nhận.',
      })

    render(
      <DepartmentHeadReconciliationPanel
        students={[pendingStudent]}
        alreadyPublished={false}
        canInspectTicket={() => false}
        onInspectTicket={vi.fn()}
        onResolved={onResolved}
      />,
    )

    expect(screen.getByText('Chưa có bài nộp')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Xem bài làm/ })).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: /Đối soát 05-A/ }))
    fireEvent.click(screen.getByRole('radio', { name: /Chấm theo bằng chứng hiện có/ }))
    fireEvent.change(screen.getByLabelText(/Căn cứ đối soát/), {
      target: { value: 'Đã nghe đủ 2 câu có âm thanh hợp lệ, giữ nguyên điểm các câu đã nhận.' },
    })

    const confirmBtn = screen.getByRole('button', { name: 'Xác nhận đối soát' })
    fireEvent.click(confirmBtn)

    expect(
      await screen.findByRole('alert'),
    ).toHaveTextContent('Vé thi vẫn đang chờ đồng bộ gói niêm phong sau ca thi.')
    expect(confirmBtn).toBeEnabled()
    expect(onResolved).not.toHaveBeenCalled()

    fireEvent.click(confirmBtn)
    await waitFor(() => {
      expect(onResolved).toHaveBeenCalledWith(
        'Đã đối soát 05-A vé SE180123: chấm theo bằng chứng hiện có.',
      )
    })
  })

  it('renders nothing when grades are already published or all pending tickets are locked', () => {
    const { container: lockedContainer } = render(
      <DepartmentHeadReconciliationPanel
        students={[{ ...pendingStudent, isLocked: true }]}
        alreadyPublished={false}
        onResolved={vi.fn()}
      />,
    )
    expect(lockedContainer).toBeEmptyDOMElement()

    const { container: publishedContainer } = render(
      <DepartmentHeadReconciliationPanel
        students={[pendingStudent]}
        alreadyPublished={true}
        onResolved={vi.fn()}
      />,
    )
    expect(publishedContainer).toBeEmptyDOMElement()

    const { container: finalizedContainer } = render(
      <DepartmentHeadReconciliationPanel
        students={[pendingStudent]}
        alreadyPublished={false}
        gradingFinalized={true}
        onResolved={vi.fn()}
      />,
    )
    expect(finalizedContainer).toBeEmptyDOMElement()
  })

  it('disables 05-A resolution during active shift grace period or pending post-shift delivery and locks suspended tickets to FORCE_ZERO', () => {
    const { rerender } = render(
      <DepartmentHeadReconciliationPanel
        students={[pendingStudent]}
        alreadyPublished={false}
        shiftBlocksAudit={true}
        onResolved={vi.fn()}
      />,
    )
    expect(screen.getByRole('button', { name: /Đối soát 05-A/ })).toBeDisabled()

    rerender(
      <DepartmentHeadReconciliationPanel
        students={[
          {
            ...pendingStudent,
            reconciliation: {
              ...pendingStudent.reconciliation!,
              deliveryStatus: 'PENDING',
            },
          },
        ]}
        alreadyPublished={false}
        shiftBlocksAudit={false}
        onResolved={vi.fn()}
      />,
    )
    expect(screen.getByRole('button', { name: /Đối soát 05-A/ })).toBeDisabled()

    rerender(
      <DepartmentHeadReconciliationPanel
        students={[{ ...pendingStudent, isSuspended: true }]}
        alreadyPublished={false}
        shiftBlocksAudit={false}
        onResolved={vi.fn()}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: /Đối soát 05-A/ }))
    expect(screen.getByRole('radio', { name: /Chấm theo bằng chứng hiện có/ })).toBeDisabled()
    expect(screen.getByRole('radio', { name: /Ghi nhận 0\.00 điểm/ })).toBeChecked()
  })

  it('switches AuditEvidencePage filter to all and opens the exact 05-A student instead of falling back to another student in attention tab', async () => {
    const attentionStudent: AuditEvidenceItem = {
      ticketId: 'ticket-other-attention',
      studentCode: 'SE180001',
      fullName: 'Nguyễn Thị Khác',
      seatNumber: 1,
      status: 'AI_GRADED',
      isLocked: false,
      isSuspicious: true,
      suspiciousReason: 'Độ tin cậy AI thấp',
      aiScore: 4,
      finalScore: null,
      confidenceScore: 0.4,
      isManuallyReviewed: false,
      auditedByName: null,
      overrideReason: null,
      audioR2Url: null,
      audioHashSha256: null,
      transcriptWhisper: null,
      cotTrace: null,
      submissionId: 'sub-other',
      mainSubmissions: [],
      followUpItems: [],
    }
    const clean05AStudent: AuditEvidenceItem = {
      ticketId: 'ticket-dh-05a',
      studentCode: 'SE180123',
      fullName: 'Trần Minh Khôi',
      seatNumber: 4,
      status: 'AI_GRADED',
      isLocked: false,
      isSuspicious: false,
      suspiciousReason: null,
      aiScore: 7.5,
      finalScore: null,
      confidenceScore: 0.95,
      isManuallyReviewed: false,
      auditedByName: null,
      overrideReason: null,
      audioR2Url: null,
      audioHashSha256: null,
      cotTrace: null,
      submissionId: 'sub-05a',
      questionContent: 'Explain transaction isolation levels.',
      transcriptWhisper: 'Serializable prevents phantom reads.',
      mainSubmissions: [],
      followUpItems: [],
    }

    vi.mocked(officialExamService.getShifts).mockResolvedValue([
      {
        id: 'shift-05a',
        sessionId: 'session-1',
        shiftName: 'Ca chiều Lab 202',
        roomLab: 'Lab 202',
        startTime: '2026-12-20T08:00:00.000Z',
        endTime: '2026-12-20T09:30:00.000Z',
        proctorUserId: null,
        examinerUserId: null,
        proctorName: null,
        examinerName: null,
        status: 'completed',
      },
    ])
    vi.mocked(officialExamService.getAuditEvidence).mockResolvedValue([
      attentionStudent,
      clean05AStudent,
    ])
    vi.mocked(officialExamService.getShiftOverview).mockResolvedValue({
      shiftId: 'shift-05a',
      sessionId: 'session-1',
      semesterCode: 'FA26',
      semesterName: 'Fall 2026',
      courseId: 'course-1',
      courseCode: 'SWD392',
      courseName: 'Software Architecture',
      examAttemptType: 'FE',
      shiftName: 'Ca chiều Lab 202',
      roomLab: 'Lab 202',
      maxSeats: 24,
      startTime: '2026-12-20T08:00:00.000Z',
      endTime: '2026-12-20T09:30:00.000Z',
      status: 'completed',
      isExamPublished: true,
      publishedAt: '2026-12-20T08:00:00.000Z',
      isGradesPublished: false,
      gradesPublishedAt: null,
      certificateHash: null,
      proctorUserId: null,
      proctorName: null,
      proctorEmail: null,
      examinerUserId: null,
      examinerName: null,
      examinerEmail: null,
      examOfficerName: null,
      summary: {
        totalTickets: 2,
        scheduledCount: 0,
        inProgressCount: 0,
        submittedCount: 0,
        aiGradedCount: 2,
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
        pending05AReconciliationCount: 1,
      },
      students: [pendingStudent],
      recentAuditLogs: [],
    })

    render(
      <MemoryRouter initialEntries={['/lecturer/audit?shiftId=shift-05a']}>
        <Routes>
          <Route path="/lecturer/audit" element={<AuditEvidencePage />} />
        </Routes>
      </MemoryRouter>,
    )

    expect(
      await screen.findByText(/Đối soát hồ sơ bất thường 05-A · 1 vé cần Giám khảo xử lý/),
    ).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: /Xem bài làm/ }))

    expect(
      await screen.findByText('Serializable prevents phantom reads.'),
    ).toBeInTheDocument()
  })
})
