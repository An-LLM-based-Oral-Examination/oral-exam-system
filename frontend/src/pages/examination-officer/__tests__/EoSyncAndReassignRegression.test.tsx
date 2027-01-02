import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ReassignShiftStaffDialog } from '@/components/examination-officer/ReassignShiftStaffDialog'
import { ExaminationOfficerExamDetailPage } from '@/pages/examination-officer/ExaminationOfficerExamDetailPage'
import { officialExamService } from '@/services/officialExam.service'
import { examPreparationService } from '@/services/examPreparation.service'
import { courseService } from '@/services/course.service'
import { classService } from '@/services/class.service'
import type { ExamShift, OfficialExamSession } from '@/types/officialExam.types'

vi.mock('@/hooks/useAuth', () => ({
  useAuth: () => ({
    user: { id: 'eo-1', role: 'ExaminationOfficer', fullName: 'Cán bộ Khảo thí' },
  }),
}))

vi.mock('@/services/officialExam.service', () => ({
  officialExamService: {
    getSessions: vi.fn(),
    getShifts: vi.fn(),
    getEnrollmentEstimate: vi.fn(),
    getExamSets: vi.fn(),
    getSessionCandidates: vi.fn(),
    updateSession: vi.fn(),
    deleteSession: vi.fn(),
    distributeShiftTickets: vi.fn(),
    reassignShiftStaff: vi.fn(),
  },
}))

vi.mock('@/services/examPreparation.service', () => ({
  examPreparationService: {
    list: vi.fn(),
  },
}))

vi.mock('@/services/course.service', () => ({
  courseService: {
    getShiftStaffCandidates: vi.fn(),
  },
}))

vi.mock('@/services/class.service', () => ({
  classService: {
    listSemesters: vi.fn(),
  },
}))

describe('EO Sync & ReassignShiftStaffDialog Regression', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(classService.listSemesters).mockResolvedValue([
      {
        id: 'sem-1',
        code: 'FA26',
        name: 'Fall 2026',
        startDate: '2099-09-01',
        endDate: '2099-12-31',
        isActive: true,
      },
    ])
  })

  it('ReassignShiftStaffDialog locks Proctor select on completed shifts while allowing Examiner reassignment', async () => {
    vi.mocked(officialExamService.getShifts).mockResolvedValue([])
    vi.mocked(officialExamService.reassignShiftStaff).mockResolvedValue({
      shiftId: 'shift-done-1',
      proctorUserId: 'proctor-1',
      proctorName: 'Giám thị A',
      examinerUserId: 'examiner-2',
      examinerName: 'Giám khảo B',
      updatedAt: '2026-12-01T09:10:00Z',
    })

    const onReassigned = vi.fn()
    const { container } = render(
      <ReassignShiftStaffDialog
        open
        target={{
          shiftId: 'shift-done-1',
          shiftName: 'Ca 1',
          roomLab: 'Lab 201',
          shiftStatus: 'completed',
          courseId: 'course-1',
          semesterId: 'sem-1',
          startTime: '2026-12-01T08:00:00Z',
          endTime: '2026-12-01T09:00:00Z',
          proctorUserId: 'proctor-1',
          proctorName: 'Giám thị A',
          examinerUserId: 'examiner-1',
          examinerName: 'Giám khảo A',
        }}
        initialProctors={[
          { userId: 'proctor-1', fullName: 'Giám thị A', detail: 'proctorA@fpt.edu.vn' },
          { userId: 'proctor-2', fullName: 'Giám thị B', detail: 'proctorB@fpt.edu.vn' },
        ]}
        initialExaminers={[
          { userId: 'examiner-1', fullName: 'Giám khảo A', detail: 'ex1@fpt.edu.vn' },
          { userId: 'examiner-2', fullName: 'Giám khảo B', detail: 'ex2@fpt.edu.vn' },
        ]}
        onClose={vi.fn()}
        onReassigned={onReassigned}
      />,
    )

    const proctorSelect = await screen.findByLabelText(/Giám thị coi thi/i)
    expect(proctorSelect).toBeDisabled()
    expect(
      screen.getByText(/Ca thi đã kết thúc: Giám thị coi thi được giữ cố định/i),
    ).toBeInTheDocument()

    const examinerSelect = container.querySelector('#reassign-shift-examiner') as HTMLButtonElement
    expect(examinerSelect).not.toBeNull()
    expect(examinerSelect).toBeEnabled()
    fireEvent.click(examinerSelect)
    fireEvent.click(screen.getByRole('option', { name: /Giám khảo B/ }))

    const reasonInput = screen.getByLabelText(/Lý do/i)
    fireEvent.change(reasonInput, { target: { value: 'Đổi giám khảo hậu kiểm' } })
    fireEvent.click(screen.getByRole('button', { name: /Lưu thay đổi nhân sự/i }))

    await waitFor(() =>
      expect(officialExamService.reassignShiftStaff).toHaveBeenCalledWith('shift-done-1', {
        proctorUserId: 'proctor-1',
        examinerUserId: 'examiner-2',
        reason: 'Đổi giám khảo hậu kiểm',
      }),
    )
    expect(onReassigned).toHaveBeenCalledTimes(1)
  })

  it('ExaminationOfficerExamDetailPage keeps Sửa/Xóa đợt thi visible when only cancelled shifts exist and blocks distribute/publish on ended shifts', async () => {
    const session: OfficialExamSession = {
      id: 'session-eo-sync',
      semesterId: 'sem-1',
      courseId: 'course-1',
      courseCode: 'PRN231',
      courseName: 'Cross-Platform .NET',
      title: 'Đợt thi FA26 PRN231',
      examAttemptType: 'FE',
      examDate: '2026-12-10T08:00:00Z',
      status: 'scheduled',
      examInputMode: 'VoiceOnly',
      hasFollowUp: false,
      transcriptBufferSeconds: 0,
      maxFollowUpQuestions: 0,
      candidateCount: 0,
    }
    const cancelledShift: ExamShift = {
      id: 'shift-cancelled-1',
      sessionId: session.id,
      shiftName: 'Ca đã hủy',
      roomLab: 'Lab 101',
      maxSeats: 24,
      startTime: '2020-01-01T08:00:00Z',
      endTime: '2020-01-01T09:00:00Z',
      proctorUserId: 'proctor-1',
      proctorName: 'Giám thị A',
      examinerUserId: 'examiner-1',
      examinerName: 'Giám khảo A',
      status: 'cancelled',
      isExamPublished: false,
      assignedTicketsCount: 0,
    }

    vi.mocked(officialExamService.getSessions).mockResolvedValue([session])
    vi.mocked(officialExamService.getShifts).mockResolvedValue([cancelledShift])
    vi.mocked(officialExamService.getEnrollmentEstimate).mockResolvedValue({
      sessionId: session.id,
      courseId: session.courseId,
      courseCode: 'PRN231',
      courseName: 'Cross-Platform .NET',
      semesterId: session.semesterId ?? 'sem-1',
      semesterCode: 'FA26',
      examAttemptType: 'FE',
      candidateSource: 'ROSTER',
      hasImportedCandidates: false,
      importedCandidateCount: 0,
      semesterEnrolledCount: 24,
      eligibleStudentCount: 24,
      allocatedStudentCount: 0,
      unallocatedStudentCount: 24,
      maxStudentsPerRoom: 24,
      recommendedTotalRooms: 1,
      recommendedAdditionalRooms: 1,
      currentShiftRoomCount: 0,
      currentTotalCapacity: 0,
      currentAvailableSeats: 0,
      handedOverExamSetCount: 0,
    })
    vi.mocked(officialExamService.getExamSets).mockResolvedValue([])
    vi.mocked(officialExamService.getSessionCandidates).mockResolvedValue({
      sessionId: session.id,
      examAttemptType: 'FE',
      totalCount: 0,
      allocatedCount: 0,
      unallocatedCount: 0,
      pageNumber: 1,
      pageSize: 50,
      items: [],
    })
    vi.mocked(examPreparationService.list).mockResolvedValue([])
    vi.mocked(courseService.getShiftStaffCandidates).mockResolvedValue({
      proctors: [],
      examiners: [],
      departmentHeadIds: [],
    })

    render(
      <MemoryRouter initialEntries={[`/examination-officer/exams/${session.id}?step=4`]}>
        <Routes>
          <Route
            path="/examination-officer/exams/:sessionId"
            element={<ExaminationOfficerExamDetailPage />}
          />
        </Routes>
      </MemoryRouter>,
    )

    expect(await screen.findByRole('button', { name: /Sửa đợt thi/i })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Xóa đợt thi/i })).toBeEnabled()
  })

  it('ExaminationOfficerExamDetailPage locks distribute and publish when scheduled shift has already ended (hasShiftEnded)', async () => {
    const session: OfficialExamSession = {
      id: 'session-eo-ended',
      semesterId: 'sem-1',
      courseId: 'course-1',
      courseCode: 'PRN231',
      courseName: 'Cross-Platform .NET',
      title: 'Đợt thi quá giờ ca',
      examAttemptType: 'FE',
      examDate: '2020-01-01T08:00:00Z',
      status: 'scheduled',
      examInputMode: 'VoiceOnly',
      hasFollowUp: false,
      transcriptBufferSeconds: 0,
      maxFollowUpQuestions: 0,
      candidateCount: 1,
    }
    const endedShift: ExamShift = {
      id: 'shift-ended-1',
      sessionId: session.id,
      shiftName: 'Ca 1 quá giờ',
      roomLab: 'Lab 101',
      maxSeats: 24,
      startTime: '2020-01-01T08:00:00Z',
      endTime: '2020-01-01T09:00:00Z',
      proctorUserId: 'proctor-1',
      proctorName: 'Giám thị A',
      examinerUserId: 'examiner-1',
      examinerName: 'Giám khảo A',
      status: 'scheduled',
      isExamPublished: false,
      assignedTicketsCount: 1,
    }

    vi.mocked(officialExamService.getSessions).mockResolvedValue([session])
    vi.mocked(officialExamService.getShifts).mockResolvedValue([endedShift])
    vi.mocked(officialExamService.getEnrollmentEstimate).mockResolvedValue({
      sessionId: session.id,
      courseId: session.courseId,
      courseCode: 'PRN231',
      courseName: 'Cross-Platform .NET',
      semesterId: session.semesterId ?? 'sem-1',
      semesterCode: 'FA26',
      examAttemptType: 'FE',
      candidateSource: 'ROSTER',
      hasImportedCandidates: true,
      importedCandidateCount: 1,
      semesterEnrolledCount: 24,
      eligibleStudentCount: 1,
      allocatedStudentCount: 1,
      unallocatedStudentCount: 0,
      maxStudentsPerRoom: 24,
      recommendedTotalRooms: 1,
      recommendedAdditionalRooms: 0,
      currentShiftRoomCount: 1,
      currentTotalCapacity: 24,
      currentAvailableSeats: 23,
      handedOverExamSetCount: 0,
    })
    vi.mocked(officialExamService.getExamSets).mockResolvedValue([])
    vi.mocked(officialExamService.getSessionCandidates).mockResolvedValue({
      sessionId: session.id,
      examAttemptType: 'FE',
      totalCount: 1,
      allocatedCount: 1,
      unallocatedCount: 0,
      pageNumber: 1,
      pageSize: 50,
      items: [],
    })
    vi.mocked(examPreparationService.list).mockResolvedValue([])
    vi.mocked(courseService.getShiftStaffCandidates).mockResolvedValue({
      proctors: [],
      examiners: [],
      departmentHeadIds: [],
    })

    render(
      <MemoryRouter initialEntries={[`/examination-officer/exams/${session.id}?step=4`]}>
        <Routes>
          <Route
            path="/examination-officer/exams/:sessionId"
            element={<ExaminationOfficerExamDetailPage />}
          />
        </Routes>
      </MemoryRouter>,
    )

    expect(
      await screen.findByText(/Ca thi đã quá giờ kết thúc dự kiến nên không thể mở đề thi/i),
    ).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Phát đề/i })).not.toBeInTheDocument()
  })
})
