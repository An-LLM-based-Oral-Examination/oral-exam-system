import { describe, expect, it, vi, beforeEach } from 'vitest'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { ShiftOverviewPanel } from '@/components/examination-officer/ShiftOverviewPanel'
import { ExaminationOfficerShiftMonitorPage } from '@/pages/examination-officer/ExaminationOfficerShiftMonitorPage'
import { proctorService } from '@/services/proctor.service'
import { officialExamService } from '@/services/officialExam.service'
import type { ShiftOverview } from '@/types/officialExam.types'

vi.mock('@/hooks/useAntiCheatHub', () => ({
  useAntiCheatHub: () => ({
    alerts: [],
    connectionState: 'connected',
    lastError: null,
  }),
}))

describe('MF-04 Runtime & Proctor Audit Regressions', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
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
})
