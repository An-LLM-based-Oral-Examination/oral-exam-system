import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ReassignShiftStaffDialog } from '../ReassignShiftStaffDialog'
import { UnsuspendTicketDialog } from '../UnsuspendTicketDialog'
import { ShiftOverviewPanel } from '../ShiftOverviewPanel'
import { AuditEvidencePage } from '@/pages/lecturer/AuditEvidencePage'
import { ExaminationOfficerShiftMonitorPage } from '@/pages/examination-officer/ExaminationOfficerShiftMonitorPage'
import { ExaminationOfficerExamDetailPage } from '@/pages/examination-officer/ExaminationOfficerExamDetailPage'
import { officialExamService } from '@/services/officialExam.service'
import { proctorService } from '@/services/proctor.service'
import { examPreparationService } from '@/services/examPreparation.service'
import { useAuth } from '@/hooks/useAuth'
import { useAntiCheatHub } from '@/hooks/useAntiCheatHub'
import type {
  AuditEvidenceItem,
  ExamShift,
  ShiftOverview,
} from '@/types/officialExam.types'

vi.mock('@/services/officialExam.service', () => ({
  officialExamService: {
    getSessions: vi.fn(),
    getShifts: vi.fn(),
    getExamSets: vi.fn(),
    getEnrollmentEstimate: vi.fn(),
    getShiftStaff: vi.fn(),
    getShiftOverview: vi.fn(),
    reassignShiftStaff: vi.fn(),
    unsuspendTicket: vi.fn(),
    markAbsentTickets: vi.fn(),
    finalizeShiftGrading: vi.fn(),
    getAuditEvidence: vi.fn(),
    getAntiCheatLogs: vi.fn(),
    overrideScore: vi.fn(),
    lockTicket: vi.fn(),
    exportShiftExcel: vi.fn(),
    exportShiftPdf: vi.fn(),
    updateShiftStatus: vi.fn(),
  },
}))

vi.mock('@/services/proctor.service', () => ({
  proctorService: {
    getShiftAttendance: vi.fn(),
    suspendTicket: vi.fn(),
  },
}))

vi.mock('@/services/examPreparation.service', () => ({
  examPreparationService: {
    list: vi.fn(),
  },
}))

vi.mock('@/hooks/useAuth', () => ({
  useAuth: vi.fn(),
}))

vi.mock('@/hooks/useAntiCheatHub', () => ({
  useAntiCheatHub: vi.fn(),
}))

const sampleOverview: ShiftOverview = {
  shiftId: 'shift-1',
  sessionId: 'session-1',
  semesterCode: 'FA26',
  semesterName: 'Fall 2026',
  courseId: 'course-1',
  courseCode: 'PRN231',
  courseName: 'Building Cross-Platform Back-End Application With .NET',
  examAttemptType: 'FE',
  shiftName: 'Ca 1 - Sáng',
  roomLab: 'LAB-301',
  maxSeats: 24,
  startTime: '2026-11-20T08:00:00.000Z',
  endTime: '2026-11-20T09:30:00.000Z',
  status: 'completed',
  isExamPublished: true,
  publishedAt: '2026-11-20T07:50:00.000Z',
  isGradesPublished: false,
  gradesPublishedAt: null,
  certificateHash: null,
  proctorUserId: 'p1',
  proctorName: 'Trần Giám Thị',
  proctorEmail: 'proctor1@fpt.edu.vn',
  examinerUserId: 'e1',
  examinerName: 'Nguyễn Giám Khảo',
  examinerEmail: 'examiner1@fpt.edu.vn',
  examOfficerName: 'Lê Khảo Thí',
  summary: {
    totalTickets: 4,
    scheduledCount: 0,
    inProgressCount: 0,
    submittedCount: 0,
    aiGradedCount: 1,
    auditedCount: 1,
    violationLockedCount: 0,
    finalizedCount: 2,
    publishedCount: 0,
    absentCount: 1,
    suspendedCount: 1,
    canReassignStaff: true,
    canMarkAbsent: false,
    canFinalizeGrading: true,
    canPublishGrades: false,
  },
  students: [
    {
      ticketId: 't-1',
      studentId: 's-1',
      studentCode: 'SE180001',
      fullName: 'Nguyễn Văn An',
      seatNumber: 1,
      status: 'AI_GRADED',
      isLocked: false,
      isViolationLocked: false,
      isSuspended: false,
      isAbsent: false,
      examSetCode: 'SET-01',
      deviceId: 'WIN-BYOD-001',
      deviceUnlockCount: 1,
      violationCount: 0,
      aiScore: 8.5,
      finalScore: 8.5,
      auditedByName: null,
      overrideReason: null,
      submittedAt: '2026-11-20T09:10:00.000Z',
      gradesPublishedAt: null,
    },
    {
      ticketId: 't-2',
      studentId: 's-2',
      studentCode: 'SE180002',
      fullName: 'Phạm Thị Bình',
      seatNumber: 2,
      status: 'LOCKED',
      isLocked: false,
      isViolationLocked: false,
      isSuspended: true,
      isAbsent: false,
      examSetCode: 'SET-02',
      deviceId: 'WIN-BYOD-002',
      deviceUnlockCount: 0,
      violationCount: 4,
      aiScore: 0,
      finalScore: 0,
      auditedByName: 'Lê Khảo Thí',
      overrideReason: '[SUSPENDED - Blur=4] Rời cửa sổ thi nhiều lần',
      submittedAt: null,
      gradesPublishedAt: null,
    },
    {
      ticketId: 't-3',
      studentId: 's-3',
      studentCode: 'SE180003',
      fullName: 'Võ Minh Cường',
      seatNumber: 3,
      status: 'AUDITED',
      isLocked: true,
      isViolationLocked: false,
      isSuspended: false,
      isAbsent: true,
      examSetCode: 'SET-03',
      deviceId: null,
      deviceUnlockCount: 0,
      violationCount: 0,
      aiScore: 0,
      finalScore: 0,
      auditedByName: 'Nguyễn Giám Khảo',
      overrideReason: '[ABSENT] Thí sinh không có mặt',
      submittedAt: null,
      gradesPublishedAt: null,
    },
  ],
  recentAuditLogs: [
    {
      id: 'log-1',
      action: 'REASSIGN_SHIFT_STAFF',
      actorName: 'Lê Khảo Thí',
      detail: 'Đổi Giám khảo từ GV cũ sang Nguyễn Giám Khảo',
      createdAt: '2026-11-20T08:05:00.000Z',
    },
  ],
}

describe('MF-04 Shift Lifecycle Controls (Staff Reassign, Unsuspend, Overview, Absent & Finalize)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(useAuth).mockReturnValue({
      user: {
        id: 'e1',
        email: 'examiner1@fpt.edu.vn',
        fullName: 'Nguyễn Giám Khảo',
        role: 'Instructor',
      },
      isAuthenticated: true,
    } as never)
    vi.mocked(useAntiCheatHub).mockReturnValue({
      status: 'connected',
      isConnected: true,
      alerts: [],
      latestAlert: null,
      incidentRevision: 0,
      reconnectVersion: 0,
      lastError: null,
      clearAlerts: vi.fn(),
    })
    vi.mocked(examPreparationService.list).mockResolvedValue([])
    vi.mocked(officialExamService.getEnrollmentEstimate).mockResolvedValue(null as never)
    vi.mocked(officialExamService.getAntiCheatLogs).mockResolvedValue([])
    vi.mocked(officialExamService.getShiftStaff).mockResolvedValue({
      proctors: [
        {
          userId: 'p1',
          fullName: 'Trần Giám Thị',
          email: 'p1@fpt.edu.vn',
          username: 'p1',
          role: 'proctor',
          detail: 'Giám thị 1',
          isCourseAssigned: false,
        },
        {
          userId: 'p2',
          fullName: 'Đỗ Giám Thị 2',
          email: 'p2@fpt.edu.vn',
          username: 'p2',
          role: 'proctor',
          detail: 'Giám thị 2',
          isCourseAssigned: false,
        },
      ],
      examiners: [
        {
          userId: 'e1',
          fullName: 'Nguyễn Giám Khảo',
          email: 'e1@fpt.edu.vn',
          username: 'e1',
          role: 'lecturer',
          detail: 'Giảng viên 1',
          isCourseAssigned: true,
        },
        {
          userId: 'e2',
          fullName: 'Hoàng Giám Khảo 2',
          email: 'e2@fpt.edu.vn',
          username: 'e2',
          role: 'lecturer',
          detail: 'Giảng viên 2',
          isCourseAssigned: true,
        },
      ],
    })
  })

  it('ReassignShiftStaffDialog loads staff pools, warns on overlapping busy shift, and submits reassignment', async () => {
    const overlappingShift: ExamShift = {
      id: 'shift-other',
      sessionId: 'session-1',
      shiftName: 'Ca 1 - Phòng khác',
      roomLab: 'LAB-302',
      startTime: '2026-11-20T08:00:00.000Z',
      endTime: '2026-11-20T09:30:00.000Z',
      proctorUserId: 'p2',
      proctorName: 'Đỗ Giám Thị 2',
      examinerUserId: 'e9',
      examinerName: 'GV Khác',
      status: 'in_progress',
    }
    vi.mocked(officialExamService.reassignShiftStaff).mockResolvedValue({
      shiftId: 'shift-1',
      proctorUserId: 'p2',
      proctorName: 'Đỗ Giám Thị 2',
      examinerUserId: 'e2',
      examinerName: 'Hoàng Giám Khảo 2',
      updatedAt: '2026-11-20T08:20:00.000Z',
    })
    const onReassigned = vi.fn()
    const onClose = vi.fn()

    render(
      <ReassignShiftStaffDialog
        open
        target={{
          shiftId: 'shift-1',
          shiftName: 'Ca 1 - Sáng',
          roomLab: 'LAB-301',
          courseId: 'course-1',
          startTime: '2026-11-20T08:00:00.000Z',
          endTime: '2026-11-20T09:30:00.000Z',
          proctorUserId: 'p1',
          proctorName: 'Trần Giám Thị',
          examinerUserId: 'e1',
          examinerName: 'Nguyễn Giám Khảo',
        }}
        existingShifts={[overlappingShift]}
        onClose={onClose}
        onReassigned={onReassigned}
      />,
    )

    const proctorSelect = await screen.findByLabelText(/Giám thị coi thi/i)
    const examinerSelect = screen.getByLabelText(/Giám khảo hậu kiểm/i)
    fireEvent.click(proctorSelect)
    fireEvent.click(await screen.findByRole('option', { name: /Đỗ Giám Thị 2/ }))
    expect(screen.getByText(/Đang bận ca khác cùng giờ/i)).toBeInTheDocument()

    fireEvent.click(examinerSelect)
    fireEvent.click(screen.getByRole('option', { name: /Hoàng Giám Khảo 2/ }))
    fireEvent.change(screen.getByLabelText(/Lý do điều chỉnh nhân sự/i), {
      target: { value: 'Giảng viên phụ trách bận đột xuất.' },
    })

    fireEvent.click(screen.getByRole('button', { name: /Lưu thay đổi nhân sự/i }))

    await waitFor(() =>
      expect(officialExamService.reassignShiftStaff).toHaveBeenCalledWith('shift-1', {
        proctorUserId: 'p2',
        examinerUserId: 'e2',
        reason: 'Giảng viên phụ trách bận đột xuất.',
      }),
    )
    expect(onReassigned).toHaveBeenCalled()
    expect(onClose).toHaveBeenCalled()
  })

  it('UnsuspendTicketDialog enforces >=10-char reason and supports active-shift reopenForExam toggle', async () => {
    vi.mocked(officialExamService.unsuspendTicket).mockResolvedValue({
      ticketId: 't-2',
      shiftId: 'shift-1',
      studentCode: 'SE180002',
      fullName: 'Phạm Thị Bình',
      seatNumber: 2,
      previousStatus: 'LOCKED',
      newStatus: 'IN_PROGRESS',
      reopenedForExam: true,
      requeuedGradingJobs: 0,
      updatedAt: '2026-11-20T08:30:00.000Z',
      message: 'Đã mở lại phòng thi cho thí sinh làm tiếp.',
    })
    const onUnsuspended = vi.fn()
    const onClose = vi.fn()

    render(
      <UnsuspendTicketDialog
        open
        target={{
          ticketId: 't-2',
          studentCode: 'SE180002',
          fullName: 'Phạm Thị Bình',
          seatNumber: 2,
          suspensionReason: '[SUSPENDED - Blur=4] Lỗi thông báo Windows',
          canReopenForExam: true,
        }}
        onClose={onClose}
        onUnsuspended={onUnsuspended}
      />,
    )

    expect(screen.getByText(/Mở lại phòng thi cho thí sinh làm tiếp/i)).toBeInTheDocument()
    expect(screen.getByText(/Khôi phục bài nộp để chấm lại/i)).toBeInTheDocument()

    fireEvent.change(screen.getByLabelText(/Lý do gỡ đình chỉ/i), {
      target: { value: 'Quá ngắn' },
    })
    fireEvent.click(screen.getByRole('button', { name: /Xác nhận gỡ đình chỉ/i }))
    expect(await screen.findByRole('alert')).toHaveTextContent(/ít nhất 10 ký tự/i)
    expect(officialExamService.unsuspendTicket).not.toHaveBeenCalled()

    fireEvent.change(screen.getByLabelText(/Lý do gỡ đình chỉ/i), {
      target: { value: 'Giám thị xác nhận lỗi cửa sổ cập nhật hệ điều hành, không gian lận.' },
    })
    fireEvent.click(screen.getByRole('button', { name: /Xác nhận gỡ đình chỉ/i }))

    await waitFor(() =>
      expect(officialExamService.unsuspendTicket).toHaveBeenCalledWith('t-2', {
        reason: 'Giám thị xác nhận lỗi cửa sổ cập nhật hệ điều hành, không gian lận.',
        reopenForExam: true,
      }),
    )
    expect(onUnsuspended).toHaveBeenCalled()
  })

  it('ShiftOverviewPanel displays staff, KPI summary, filterable student table, unsuspend action, and collapsible audit logs', () => {
    const onReassignStaff = vi.fn()
    const onUnsuspendStudent = vi.fn()

    render(
      <ShiftOverviewPanel
        overview={sampleOverview}
        canReassignStaff
        onReassignStaff={onReassignStaff}
        onUnsuspendStudent={onUnsuspendStudent}
      />,
    )

    expect(screen.getByText('Hồ sơ Tổng hợp Ca thi')).toBeInTheDocument()
    expect(screen.getByText('Trần Giám Thị')).toBeInTheDocument()
    expect(screen.getByText('Nguyễn Giám Khảo')).toBeInTheDocument()
    expect(screen.getByText('Lê Khảo Thí')).toBeInTheDocument()
    expect(screen.getByText('2/4')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: /Đổi Giám thị \/ Giám khảo/i }))
    expect(onReassignStaff).toHaveBeenCalledTimes(1)

    // Filter suspended students and click Gỡ đình chỉ
    fireEvent.click(screen.getByRole('button', { name: /Đình chỉ \(1\)/i }))
    expect(screen.getByText('SE180002')).toBeInTheDocument()
    expect(screen.queryByText('SE180001')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /Gỡ đình chỉ/i }))
    expect(onUnsuspendStudent).toHaveBeenCalledWith(expect.objectContaining({ ticketId: 't-2' }))

    // Expand audit logs
    fireEvent.click(screen.getByRole('button', { name: /Nhật ký tác động ca thi \(1\)/i }))
    expect(screen.getByText(/Đổi Giám khảo từ GV cũ sang Nguyễn Giám Khảo/i)).toBeInTheDocument()
  })

  it('AuditEvidencePage groups 5 tabs (Attention, AI Graded, Suspended, Absent, All), supports mark absent and finalizeShiftGrading', async () => {
    const completedShift: ExamShift = {
      id: 'shift-audit-1',
      sessionId: 'session-1',
      shiftName: 'Ca 1 - Chiều',
      roomLab: 'LAB-201',
      startTime: '2026-11-20T13:00:00.000Z',
      endTime: '2026-11-20T14:30:00.000Z',
      proctorUserId: 'p1',
      examinerUserId: 'e1',
      proctorName: 'Trần Giám Thị',
      examinerName: 'Nguyễn Giám Khảo',
      status: 'completed',
      isGradesPublished: false,
    }
    const items: AuditEvidenceItem[] = [
      {
        ticketId: 't-att',
        studentCode: 'SE180010',
        fullName: 'SV Nghi Ngờ',
        seatNumber: 1,
        status: 'AI_GRADED',
        audioR2Url: null,
        audioHashSha256: null,
        transcriptWhisper: 'Trả lời chưa rõ',
        aiScore: 4.5,
        confidenceScore: 0.62,
        isSuspicious: true,
        suspiciousReason: 'Độ tin cậy thấp',
        cotTrace: 'Cần kiểm tra',
        finalScore: 4.5,
        isLocked: false,
      },
      {
        ticketId: 't-ai',
        studentCode: 'SE180011',
        fullName: 'SV AI Ổn Định',
        seatNumber: 2,
        status: 'AI_GRADED',
        audioR2Url: null,
        audioHashSha256: null,
        transcriptWhisper: 'Trả lời tốt',
        aiScore: 8.5,
        confidenceScore: 0.94,
        isSuspicious: false,
        suspiciousReason: null,
        cotTrace: 'Chấm tốt',
        finalScore: 8.5,
        isLocked: false,
      },
      {
        ticketId: 't-susp',
        studentCode: 'SE180012',
        fullName: 'SV Đình Chỉ',
        seatNumber: 3,
        status: 'LOCKED',
        audioR2Url: null,
        audioHashSha256: null,
        transcriptWhisper: null,
        aiScore: 0,
        confidenceScore: null,
        isSuspicious: false,
        suspiciousReason: null,
        cotTrace: null,
        finalScore: 0,
        isLocked: false,
        overrideReason: '[SUSPENDED - Blur=4] Rời màn hình 4 lần',
      },
      {
        ticketId: 't-abs',
        studentCode: 'SE180013',
        fullName: 'SV Vắng Thi',
        seatNumber: 4,
        status: 'SCHEDULED',
        audioR2Url: null,
        audioHashSha256: null,
        transcriptWhisper: null,
        aiScore: null,
        confidenceScore: null,
        isSuspicious: false,
        suspiciousReason: null,
        cotTrace: null,
        finalScore: null,
        isLocked: false,
      },
    ]

    vi.mocked(officialExamService.getShifts).mockResolvedValue([completedShift])
    vi.mocked(officialExamService.getAuditEvidence)
      .mockResolvedValueOnce(items)
      .mockResolvedValueOnce(
        items.map((item) =>
          item.ticketId === 't-abs'
            ? {
                ...item,
                status: 'AUDITED',
                aiScore: 0,
                finalScore: 0,
                isLocked: false,
                overrideReason: '[ABSENT] Thí sinh vắng thi',
              }
            : item,
        ),
      )
      .mockResolvedValue(
        items.map((item) => ({
          ...item,
          status: item.ticketId === 't-susp' ? 'LOCKED' : 'AUDITED',
          aiScore: item.aiScore ?? 0,
          finalScore: item.finalScore ?? 0,
          isLocked: true,
        })),
      )
    vi.mocked(officialExamService.markAbsentTickets).mockResolvedValue({
      shiftId: 'shift-audit-1',
      markedCount: 1,
      markedStudentCodes: ['SE180013'],
      updatedAt: '2026-11-20T15:00:00.000Z',
      message: 'Đã chốt vắng thi (0đ) cho 1 thí sinh.',
    })
    vi.mocked(officialExamService.finalizeShiftGrading).mockResolvedValue({
      shiftId: 'shift-audit-1',
      finalizedCount: 4,
      alreadyFinalizedCount: 0,
      totalTickets: 4,
      finalizedAt: '2026-11-20T15:05:00.000Z',
      message: 'Đã chốt điểm toàn ca — Phòng Khảo thí có thể công bố điểm.',
    })

    render(
      <MemoryRouter initialEntries={['/lecturer/audit?shiftId=shift-audit-1']}>
        <Routes>
          <Route path="/lecturer/audit" element={<AuditEvidencePage />} />
        </Routes>
      </MemoryRouter>,
    )

    expect(await screen.findByRole('tab', { name: /^Cần chấm \/ Nghi ngờ/i })).toBeInTheDocument()
    expect(screen.getByRole('tab', { name: /^AI đã chấm/i })).toBeInTheDocument()
    expect(screen.getByRole('tab', { name: /^Bị đình chỉ/i })).toBeInTheDocument()
    expect(screen.getByRole('tab', { name: /^Vắng thi/i })).toBeInTheDocument()

    // Finalize button is blocked until unmarked SCHEDULED absent student is marked 0đ
    const finalizeBtn = screen.getByRole('button', { name: 'Hoàn tất & Khóa sổ toàn ca' })
    expect(finalizeBtn).toBeDisabled()

    // Check AI đã chấm tab shows reassuring banner
    fireEvent.click(screen.getByRole('tab', { name: /^AI đã chấm/i }))
    expect(
      screen.getByText(/AI đã chấm ổn định — Giám khảo có thể rà nhanh hoặc giữ nguyên điểm AI/i),
    ).toBeInTheDocument()

    // Check Bị đình chỉ tab shows red badge & suspension reason
    fireEvent.click(screen.getByRole('tab', { name: /^Bị đình chỉ/i }))
    expect(screen.getAllByText(/Đình chỉ · 0\.00đ/i).length).toBeGreaterThanOrEqual(1)

    // Check Vắng thi tab shows gray badge + 1-click mark absent
    fireEvent.click(screen.getByRole('tab', { name: /^Vắng thi/i }))
    expect(screen.getAllByText('Không có bài · 0.00đ').length).toBeGreaterThan(0)

    fireEvent.click(screen.getAllByRole('button', { name: /Chốt vắng thi \(0đ\) cho 1 thí sinh/i })[0])
    expect(await screen.findByRole('alertdialog')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Xác nhận chốt vắng thi' }))
    await waitFor(() =>
      expect(officialExamService.markAbsentTickets).toHaveBeenCalledWith('shift-audit-1'),
    )

    // Now Finalize button becomes enabled!
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Hoàn tất & Khóa sổ toàn ca' })).toBeEnabled(),
    )
    fireEvent.click(screen.getByRole('button', { name: 'Hoàn tất & Khóa sổ toàn ca' }))
    const dialog = await screen.findByRole('alertdialog')
    expect(within(dialog).getByText('Hoàn tất hậu kiểm & Khóa sổ toàn ca?')).toBeInTheDocument()
    const summary = within(dialog).getByLabelText('Đối chiếu điểm cả phòng')
    for (const label of ['Điểm cao nhất', 'Điểm thấp nhất', 'Số bài 0đ (gồm vắng, đình chỉ)', 'Số bài chỉnh điểm']) {
      expect(within(summary).getByText(label)).toBeInTheDocument()
    }
    fireEvent.click(within(dialog).getByRole('button', { name: 'Hoàn tất & Khóa sổ toàn ca' }))
    await waitFor(() =>
      expect(officialExamService.finalizeShiftGrading).toHaveBeenCalledWith('shift-audit-1'),
    )
  })

  it('ExaminationOfficerShiftMonitorPage renders ShiftOverviewPanel and allows unsuspending active seat with reopenForExam=true', async () => {
    vi.mocked(officialExamService.getShiftOverview).mockResolvedValue({
      ...sampleOverview,
      status: 'in_progress',
    })
    vi.mocked(proctorService.getShiftAttendance).mockResolvedValue({
      shiftId: 'shift-1',
      shiftName: 'Ca 1 - Sáng',
      roomLab: 'LAB-301',
      shiftStatus: 'in_progress',
      startTime: new Date(Date.now() - 60_000).toISOString(),
      endTime: new Date(Date.now() + 3_600_000).toISOString(),
      totalSeats: 24,
      assignedTicketsCount: 1,
      checkedInCount: 1,
      inProgressCount: 0,
      submittedCount: 0,
      suspendedCount: 1,
      seats: [
        {
          seatNumber: 2,
          ticketId: 't-2',
          studentId: 's-2',
          studentCode: 'SE180002',
          fullName: 'Phạm Thị Bình',
          isOccupied: true,
          isCheckedIn: true,
          status: 'LOCKED',
          isSuspended: true,
          suspensionReason: '[SUSPENDED - Blur=4] Lỗi thông báo Windows',
          ipAddress: null,
          checkedInAt: null,
          submittedAt: null,
          deviceId: 'WIN-BYOD-002',
          deviceUnlockCount: 0,
          violationCount: 4,
        },
      ],
    })
    vi.mocked(officialExamService.unsuspendTicket).mockResolvedValue({
      ticketId: 't-2',
      shiftId: 'shift-1',
      studentCode: 'SE180002',
      fullName: 'Phạm Thị Bình',
      seatNumber: 2,
      previousStatus: 'LOCKED',
      newStatus: 'IN_PROGRESS',
      reopenedForExam: true,
      requeuedGradingJobs: 0,
      updatedAt: '2026-11-20T08:30:00.000Z',
      message: 'Đã gỡ đình chỉ.',
    })

    render(
      <MemoryRouter initialEntries={['/examination-officer/monitor/shift-1']}>
        <Routes>
          <Route
            path="/examination-officer/monitor/:shiftId"
            element={<ExaminationOfficerShiftMonitorPage />}
          />
        </Routes>
      </MemoryRouter>,
    )

    fireEvent.click(await screen.findByRole('button', { name: 'Hồ sơ ca thi' }))
    const profile = screen.getByRole('dialog', { name: 'Hồ sơ ca thi' })
    expect(within(profile).getByRole('region', { name: 'Cấu hình chung phòng thi' })).toBeInTheDocument()
    expect(await screen.findByText('Hồ sơ Tổng hợp Ca thi')).toBeInTheDocument()
    expect(within(profile).queryByText(/danh sách sinh viên/i)).not.toBeInTheDocument()
    expect(within(profile).queryByText(/Đã chốt điểm/i)).not.toBeInTheDocument()
    fireEvent.keyDown(document, { key: 'Escape' })
    fireEvent.click(screen.getAllByRole('button', { name: /Gỡ đình chỉ/i })[0])

    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText(/Mở lại phòng thi cho thí sinh làm tiếp/i)).toBeInTheDocument()
    fireEvent.change(within(dialog).getByLabelText(/Lý do gỡ đình chỉ/i), {
      target: { value: 'Giám thị xác nhận lỗi cửa sổ cập nhật, cho thí sinh thi tiếp.' },
    })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Xác nhận gỡ đình chỉ' }))
    await waitFor(() =>
      expect(officialExamService.unsuspendTicket).toHaveBeenCalledWith('t-2', {
        reason: 'Giám thị xác nhận lỗi cửa sổ cập nhật, cho thí sinh thi tiếp.',
        reopenForExam: true,
      }),
    )
  })

  it('ExaminationOfficerExamDetailPage shows Đổi Giám thị / Giám khảo button when shift is published/in-progress and room editing is disabled', async () => {
    vi.mocked(officialExamService.getSessions).mockResolvedValue([
      {
        id: 'session-1',
        courseId: 'course-1',
        courseCode: 'PRN231',
        title: 'PRN231 · FE',
        examDate: '2026-11-20',
        hasFollowUp: false,
        maxFollowUpQuestions: 0,
        examInputMode: 'VoiceOnly',
        transcriptBufferSeconds: 30,
        status: 'in_progress',
      },
    ])
    vi.mocked(officialExamService.getShifts).mockResolvedValue([
      {
        id: 'shift-running-1',
        sessionId: 'session-1',
        shiftName: 'Ca 1 Đang Thi',
        roomLab: 'LAB-301',
        startTime: '2026-11-20T08:00:00.000Z',
        endTime: '2026-11-20T09:30:00.000Z',
        proctorUserId: 'p1',
        proctorName: 'Trần Giám Thị',
        examinerUserId: 'e1',
        examinerName: 'Nguyễn Giám Khảo',
        status: 'in_progress',
        isExamPublished: true,
        isGradesPublished: false,
        maxSeats: 24,
        assignedTicketsCount: 10,
      },
    ])
    vi.mocked(officialExamService.getExamSets).mockResolvedValue([])

    render(
      <MemoryRouter initialEntries={['/examination-officer/exams/session-1?step=2']}>
        <Routes>
          <Route
            path="/examination-officer/exams/:sessionId"
            element={<ExaminationOfficerExamDetailPage />}
          />
        </Routes>
      </MemoryRouter>,
    )

    expect(await screen.findByRole('button', { name: 'Chỉnh sửa phòng và lịch' })).toBeDisabled()
    const more = screen.getByRole('button', { name: /Thao tác khác tại/ })
    fireEvent.click(more)
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(more).toHaveAttribute('aria-expanded', 'false')
    expect(more).toHaveFocus()
    fireEvent.click(more)
    const reassignBtn = screen.getByRole('button', { name: /Đổi Giám thị \/ Giám khảo/i })
    expect(reassignBtn).toBeEnabled()

    fireEvent.click(reassignBtn)
    expect(await screen.findByRole('dialog', { name: /Đổi Giám thị \/ Giám khảo/i })).toBeInTheDocument()
  })

  it('ExaminationOfficerExamDetailPage exposes + Thêm SV directly on Step 2 shift cards so officer can add students right after creating a shift', async () => {
    const futureStart = new Date(Date.now() + 60 * 60 * 1000).toISOString()
    const futureEnd = new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString()
    vi.mocked(officialExamService.getSessions).mockResolvedValue([
      {
        id: 'session-1',
        courseId: 'course-1',
        courseCode: 'ENT001',
        title: 'ENT001 · FE',
        examDate: futureStart.slice(0, 10),
        hasFollowUp: false,
        maxFollowUpQuestions: 0,
        examInputMode: 'VoiceWithTranscriptEdit',
        transcriptBufferSeconds: 60,
        status: 'scheduled',
        candidateCount: 13,
        allocatedCandidateCount: 3,
      },
    ])
    vi.mocked(officialExamService.getShifts).mockResolvedValue([
      {
        id: 'shift-ca-2',
        sessionId: 'session-1',
        shiftName: 'Ca 2',
        roomLab: 'Phòng 102',
        startTime: futureStart,
        endTime: futureEnd,
        proctorUserId: 'p1',
        proctorName: 'Giam Thi 2',
        examinerUserId: 'e1',
        examinerName: 'Nguyen Phuong Thao',
        status: 'scheduled',
        isExamPublished: false,
        isGradesPublished: false,
        maxSeats: 24,
        assignedTicketsCount: 0,
      },
    ])
    vi.mocked(officialExamService.getExamSets).mockResolvedValue([])
    vi.mocked(proctorService.getShiftAttendance).mockResolvedValue({
      shiftId: 'shift-ca-2',
      shiftName: 'Ca 2',
      roomLab: 'Phòng 102',
      shiftStatus: 'scheduled',
      startTime: futureStart,
      endTime: futureEnd,
      totalSeats: 24,
      assignedTicketsCount: 0,
      checkedInCount: 0,
      inProgressCount: 0,
      submittedCount: 0,
      suspendedCount: 0,
      seats: [],
    })

    render(
      <MemoryRouter initialEntries={['/examination-officer/exams/session-1?step=4']}>
        <Routes>
          <Route
            path="/examination-officer/exams/:sessionId"
            element={<ExaminationOfficerExamDetailPage />}
          />
        </Routes>
      </MemoryRouter>,
    )

    const addStudentBtn = await screen.findByRole('button', { name: /\+ Thêm SV \(0\)/i })
    expect(addStudentBtn).toBeEnabled()
    fireEvent.click(addStudentBtn)
    expect(await screen.findByRole('dialog', { name: /Thí sinh trong phòng/i })).toBeInTheDocument()
  })

  it('ExaminationOfficerExamDetailPage exposes Đổi Giám thị / Giám khảo directly on Step 2 (pre-open) and Step 4 shift cards', async () => {
    const futureStart = new Date(Date.now() + 60 * 60 * 1000).toISOString()
    const futureEnd = new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString()
    vi.mocked(officialExamService.getSessions).mockResolvedValue([
      {
        id: 'session-1',
        courseId: 'course-1',
        courseCode: 'ENT001',
        title: 'ENT001 · FE',
        examDate: futureStart.slice(0, 10),
        hasFollowUp: false,
        maxFollowUpQuestions: 0,
        examInputMode: 'VoiceWithTranscriptEdit',
        transcriptBufferSeconds: 60,
        status: 'scheduled',
        candidateCount: 3,
        allocatedCandidateCount: 3,
      },
    ])
    vi.mocked(officialExamService.getShifts).mockResolvedValue([
      {
        id: 'shift-preopen-1',
        sessionId: 'session-1',
        shiftName: 'Ca 1',
        roomLab: 'Phòng 101',
        startTime: futureStart,
        endTime: futureEnd,
        proctorUserId: 'p1',
        proctorName: 'Giam Thi 1',
        examinerUserId: 'e1',
        examinerName: 'Ly Minh Chau',
        status: 'scheduled',
        isExamPublished: false,
        isGradesPublished: false,
        maxSeats: 3,
        assignedTicketsCount: 3,
      },
    ])
    vi.mocked(officialExamService.getExamSets).mockResolvedValue([])

    const { unmount } = render(
      <MemoryRouter initialEntries={['/examination-officer/exams/session-1?step=2']}>
        <Routes>
          <Route
            path="/examination-officer/exams/:sessionId"
            element={<ExaminationOfficerExamDetailPage />}
          />
        </Routes>
      </MemoryRouter>,
    )

    expect(await screen.findByRole('button', { name: 'Chỉnh sửa phòng và lịch' })).toBeEnabled()
    expect(
      screen.queryByRole('button', { name: /Đổi Giám thị \/ Giám khảo/i }),
    ).not.toBeInTheDocument()

    unmount()

    render(
      <MemoryRouter initialEntries={['/examination-officer/exams/session-1?step=4']}>
        <Routes>
          <Route
            path="/examination-officer/exams/:sessionId"
            element={<ExaminationOfficerExamDetailPage />}
          />
        </Routes>
      </MemoryRouter>,
    )

    const viewRoom = await screen.findByRole('button', { name: /^Xem thông tin / })
    expect(screen.queryByText('Giam Thi 1')).not.toBeInTheDocument()
    fireEvent.click(viewRoom)
    expect(await screen.findByRole('dialog', { name: /Thông tin phòng thi/ })).toBeInTheDocument()
    expect(await screen.findByText('Giam Thi 1')).toBeInTheDocument()
    expect(screen.getByText('Ly Minh Chau')).toBeInTheDocument()
    fireEvent.click(screen.getByText('Đóng', { selector: 'button' }))
    const step4ReassignBtn = screen.getByRole('button', { name: /Đổi Giám thị \/ Giám khảo/i })
    expect(step4ReassignBtn).toBeEnabled()
    fireEvent.click(step4ReassignBtn)
    expect(await screen.findByRole('dialog', { name: /Đổi Giám thị \/ Giám khảo/i })).toBeInTheDocument()
  })

  it('ExaminationOfficerExamDetailPage Step 5 passes shiftStatus=completed to ReassignShiftStaffDialog so proctor is locked', async () => {
    vi.mocked(officialExamService.getSessions).mockResolvedValue([
      {
        id: 'session-1',
        courseId: 'course-1',
        courseCode: 'PRN231',
        title: 'PRN231 · FE',
        examDate: '2026-11-20',
        hasFollowUp: false,
        maxFollowUpQuestions: 0,
        examInputMode: 'VoiceOnly',
        transcriptBufferSeconds: 30,
        status: 'completed',
      },
    ])
    vi.mocked(officialExamService.getShifts).mockResolvedValue([
      {
        id: 'shift-done-1',
        sessionId: 'session-1',
        shiftName: 'Ca 1 Hoàn Tất',
        roomLab: 'LAB-301',
        startTime: '2026-11-20T08:00:00.000Z',
        endTime: '2026-11-20T09:30:00.000Z',
        proctorUserId: 'p1',
        proctorName: 'Trần Giám Thị',
        examinerUserId: 'e1',
        examinerName: 'Nguyễn Giám Khảo',
        status: 'completed',
        isExamPublished: true,
        isGradesPublished: false,
        maxSeats: 24,
        assignedTicketsCount: 10,
      },
    ])
    vi.mocked(officialExamService.getExamSets).mockResolvedValue([])

    render(
      <MemoryRouter initialEntries={['/examination-officer/exams/session-1?step=5']}>
        <Routes>
          <Route
            path="/examination-officer/exams/:sessionId"
            element={<ExaminationOfficerExamDetailPage />}
          />
        </Routes>
      </MemoryRouter>,
    )

    const reassignBtn = await screen.findByRole('button', { name: /Đổi giám khảo hậu kiểm/i })
    fireEvent.click(reassignBtn)

    const dialog = await screen.findByRole('dialog', { name: /Đổi giám khảo hậu kiểm/i })
    expect(dialog.querySelector('#reassign-shift-proctor')).toBeDisabled()
    expect(dialog.querySelector('#reassign-shift-examiner')).toBeEnabled()
  })

  it('ExaminationOfficerExamDetailPage hides Đổi Giám thị / Giám khảo when shift is cancelled or grades are published', async () => {
    vi.mocked(officialExamService.getSessions).mockResolvedValue([
      {
        id: 'session-1',
        courseId: 'course-1',
        courseCode: 'PRN231',
        title: 'PRN231 · FE',
        examDate: '2026-11-20',
        hasFollowUp: false,
        maxFollowUpQuestions: 0,
        examInputMode: 'VoiceOnly',
        transcriptBufferSeconds: 30,
        status: 'completed',
      },
    ])
    vi.mocked(officialExamService.getShifts).mockResolvedValue([
      {
        id: 'shift-cancelled-1',
        sessionId: 'session-1',
        shiftName: 'Ca Hủy',
        roomLab: 'LAB-101',
        startTime: '2026-11-20T08:00:00.000Z',
        endTime: '2026-11-20T09:30:00.000Z',
        proctorUserId: 'p1',
        proctorName: 'Trần Giám Thị',
        examinerUserId: 'e1',
        examinerName: 'Nguyễn Giám Khảo',
        status: 'cancelled',
        isExamPublished: false,
        isGradesPublished: false,
        maxSeats: 24,
        assignedTicketsCount: 0,
      },
      {
        id: 'shift-published-grades-1',
        sessionId: 'session-1',
        shiftName: 'Ca Đã Công Bố',
        roomLab: 'LAB-102',
        startTime: '2026-11-20T10:00:00.000Z',
        endTime: '2026-11-20T11:30:00.000Z',
        proctorUserId: 'p1',
        proctorName: 'Trần Giám Thị',
        examinerUserId: 'e1',
        examinerName: 'Nguyễn Giám Khảo',
        status: 'completed',
        isExamPublished: true,
        isGradesPublished: true,
        maxSeats: 24,
        assignedTicketsCount: 10,
      },
    ])
    vi.mocked(officialExamService.getExamSets).mockResolvedValue([])

    render(
      <MemoryRouter initialEntries={['/examination-officer/exams/session-1?step=2']}>
        <Routes>
          <Route
            path="/examination-officer/exams/:sessionId"
            element={<ExaminationOfficerExamDetailPage />}
          />
        </Routes>
      </MemoryRouter>,
    )

    expect((await screen.findAllByText(/LAB-102/)).length).toBeGreaterThan(0)
    expect(screen.queryByRole('button', { name: /Đổi Giám thị \/ Giám khảo/i })).not.toBeInTheDocument()

    const groupSelect = screen.getByRole('button', { name: 'Ca thi cần xem' })
    fireEvent.click(groupSelect)
    fireEvent.click(screen.getByRole('option', { name: 'Ca 1 (đã hủy)' }))
    expect((await screen.findAllByText(/LAB-101/)).length).toBeGreaterThan(0)
    expect(screen.queryByRole('button', { name: /Đổi Giám thị \/ Giám khảo/i })).not.toBeInTheDocument()
  })
})
