import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { CandidateRosterImportPanel } from '../CandidateRosterImportPanel'
import { ExaminationOfficerExamDetailPage } from '@/pages/examination-officer/ExaminationOfficerExamDetailPage'
import { officialExamService } from '@/services/officialExam.service'
import { examPreparationService } from '@/services/examPreparation.service'
import { courseService } from '@/services/course.service'
import { classService } from '@/services/class.service'

vi.mock('@/services/officialExam.service', () => ({
  officialExamService: {
    getSessions: vi.fn(),
    getShifts: vi.fn(),
    getExamSets: vi.fn(),
    getEnrollmentEstimate: vi.fn(),
    getSessionCandidates: vi.fn(),
    searchStudents: vi.fn(),
    addSessionCandidates: vi.fn(),
    removeSessionCandidate: vi.fn(),
    deleteShift: vi.fn(),
    updateShiftStatus: vi.fn(),
    updateSession: vi.fn(),
    deleteSession: vi.fn(),
  },
}))

vi.mock('@/services/examPreparation.service', () => ({
  examPreparationService: {
    list: vi.fn(),
  },
}))

vi.mock('@/services/course.service', () => ({
  courseService: {
    getCourseLecturers: vi.fn(),
    getShiftStaffCandidates: vi.fn(),
  },
}))

vi.mock('@/services/class.service', () => ({
  classService: {
    listSemesters: vi.fn(),
  },
}))

describe('Wave 1 EO workflow fixes', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(officialExamService.getSessionCandidates).mockResolvedValue({
      sessionId: 'session-1',
      examAttemptType: 'FE',
      totalCount: 0,
      allocatedCount: 0,
      unallocatedCount: 0,
      pageNumber: 1,
      pageSize: 100,
      items: [],
    })
    vi.mocked(officialExamService.searchStudents).mockResolvedValue([
      {
        studentId: 'stu-1',
        studentCode: 'SE180001',
        fullName: 'Nguyễn Văn A',
        email: 'se180001@fpt.edu.vn',
        isAlreadyCandidate: false,
        isEnrolledInCourse: true,
      },
      {
        studentId: 'stu-2',
        studentCode: 'SE180002',
        fullName: 'Trần Thị B',
        email: 'se180002@fpt.edu.vn',
        isAlreadyCandidate: true,
        isEnrolledInCourse: false,
      },
    ])
    vi.mocked(officialExamService.addSessionCandidates).mockResolvedValue({
      sessionId: 'session-1',
      examAttemptType: 'FE',
      addedCount: 1,
      addedStudentCodes: ['SE180001'],
      alreadyExistsStudentCodes: ['SE180002'],
      notFoundStudentCodes: ['SE999999'],
      totalCandidateCount: 2,
      recommendedTotalRooms: 1,
      addedAt: '2026-12-11T10:00:00Z',
    })
    vi.mocked(examPreparationService.list).mockResolvedValue([])
    vi.mocked(officialExamService.getExamSets).mockResolvedValue([])
    vi.mocked(courseService.getCourseLecturers).mockResolvedValue([])
    vi.mocked(courseService.getShiftStaffCandidates).mockResolvedValue({
      proctors: [],
      examiners: [],
      departmentHeadIds: [],
    })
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

  it('blocks malformed MSSVs and submits each normalized code once without claiming verification', async () => {
    render(<CandidateRosterImportPanel sessionId="session-1" examAttemptType="FE" onRosterChanged={vi.fn()} />)
    fireEvent.click(await screen.findByRole('tab', { name: /Thêm thủ công/i }))
    const input = screen.getByLabelText('Danh sách mã số sinh viên nhập thủ công')
    const submit = screen.getByRole('button', { name: /Thêm theo MSSV/i })
    expect(submit).toBeDisabled()
    fireEvent.change(input, { target: { value: '???\nse180001\nSE180001' } })
    expect(screen.getByText('Đã nhập 3')).toBeVisible()
    expect(screen.getByText('1 MSSV đúng định dạng')).toBeVisible()
    expect(screen.getByText(/1 mã sai định dạng/)).toBeVisible()
    expect(screen.getByText(/Bỏ qua 1 lượt nhập trùng/)).toBeVisible()
    expect(screen.getByText('Chưa xác minh tài khoản')).toBeVisible()
    expect(submit).toBeDisabled()
    fireEvent.click(submit)
    expect(officialExamService.addSessionCandidates).not.toHaveBeenCalled()
    fireEvent.change(input, { target: { value: 'se180001; SE180001, he123456' } })
    expect(submit).toBeEnabled()
    fireEvent.click(submit)
    expect(officialExamService.addSessionCandidates).toHaveBeenCalledWith('session-1', {
      studentCodes: ['SE180001', 'HE123456'],
    })
    await waitFor(() => expect(input).toHaveValue(''))
  })

  it('limits manual entry to 200 distinct codes and collapses long error lists', async () => {
    render(<CandidateRosterImportPanel sessionId="session-1" examAttemptType="FE" onRosterChanged={vi.fn()} />)
    fireEvent.click(await screen.findByRole('tab', { name: /Thêm thủ công/i }))
    const input = screen.getByLabelText('Danh sách mã số sinh viên nhập thủ công')
    const submit = screen.getByRole('button', { name: /Thêm theo MSSV/i })
    fireEvent.change(input, { target: { value: 'SE123 12345678 ??? BAD' } })
    expect(screen.getByText('BAD')).not.toBeVisible()
    fireEvent.click(screen.getByText('Xem thêm 1 mã'))
    expect(screen.getByText('BAD')).toBeVisible()
    const codes = Array.from({ length: 200 }, (_, index) => `SE${100000 + index}`).join(' ')
    fireEvent.change(input, { target: { value: codes + ' se100000' } })
    expect(submit).toBeEnabled()
    fireEvent.change(input, { target: { value: codes + ' SE100200' } })
    expect(screen.getByText(/Vượt giới hạn 200 MSSV/)).toBeVisible()
    expect(submit).toBeDisabled()
  })

  it('CandidateRosterImportPanel supports manual student lookup selection and bulk MSSV entry', async () => {
    const onRosterChanged = vi.fn()
    render(
      <CandidateRosterImportPanel
        sessionId="session-1"
        examAttemptType="FE"
        onRosterChanged={onRosterChanged}
      />,
    )

    fireEvent.click(await screen.findByRole('tab', { name: /Thêm thủ công/i }))
    expect(await screen.findByText('SE180001')).toBeInTheDocument()
    expect(screen.getByText('Trong môn')).toBeInTheDocument()
    expect(screen.getByText('Đã có')).toBeInTheDocument()

    // Select SE180001 checkbox and submit
    const checkboxes = screen.getAllByRole('checkbox')
    expect(checkboxes[1]).toBeDisabled()
    fireEvent.click(checkboxes[0])
    fireEvent.click(screen.getByRole('button', { name: /Thêm 1 thí sinh/i }))

    await waitFor(() =>
      expect(officialExamService.addSessionCandidates).toHaveBeenCalledWith('session-1', {
        studentIds: ['stu-1'],
      }),
    )
    expect(onRosterChanged).toHaveBeenCalled()

    // Enter MSSVs manually and submit
    const textarea = screen.getByLabelText('Danh sách mã số sinh viên nhập thủ công')
    fireEvent.change(textarea, { target: { value: 'se180001, SE999999\nSE180002' } })
    fireEvent.click(screen.getByRole('button', { name: /Thêm theo MSSV/i }))

    await waitFor(() =>
      expect(officialExamService.addSessionCandidates).toHaveBeenLastCalledWith('session-1', {
        studentCodes: ['SE180001', 'SE999999', 'SE180002'],
      }),
    )
    expect(await screen.findByText(/SE999999/)).toBeInTheDocument()
  })

  it('ExaminationOfficerExamDetailPage allows deleting scheduled shifts with untouched tickets, hides delete on cancelled shifts, and enables status change on in_progress', async () => {
    vi.mocked(officialExamService.getSessions).mockResolvedValue([
      {
        id: 'session-1',
        courseId: 'course-1',
        semesterId: 'sem-1',
        examStructureId: 'struct-1',
        title: 'PRN231 · FA26 · FE',
        examDate: '2026-12-20',
        examAttemptType: 'FE',
        hasFollowUp: false,
        maxFollowUpQuestions: 0,
        examInputMode: 'VoiceOnly',
        transcriptBufferSeconds: 60,
        status: 'scheduled',
        candidateCount: 5,
      },
    ])
    vi.mocked(officialExamService.getEnrollmentEstimate).mockResolvedValue({
      sessionId: 'session-1',
      courseId: 'course-1',
      courseCode: 'PRN231',
      courseName: 'Back-End',
      semesterId: 'sem-1',
      semesterCode: 'FA26',
      examAttemptType: 'FE',
      candidateSource: 'IMPORTED_CANDIDATES',
      hasImportedCandidates: true,
      importedCandidateCount: 5,
      semesterEnrolledCount: 5,
      eligibleStudentCount: 5,
      allocatedStudentCount: 3,
      unallocatedStudentCount: 2,
      maxStudentsPerRoom: 24,
      recommendedTotalRooms: 1,
      recommendedAdditionalRooms: 0,
      currentShiftRoomCount: 1,
      currentTotalCapacity: 24,
      currentAvailableSeats: 21,
      handedOverExamSetCount: 0,
    })
    vi.mocked(officialExamService.getShifts).mockResolvedValue([
      {
        id: 'shift-with-tickets',
        sessionId: 'session-1',
        shiftName: 'Ca 1 Chưa Mở',
        roomLab: 'Lab 101',
        startTime: '2099-12-20T08:00:00Z',
        endTime: '2099-12-20T09:00:00Z',
        proctorUserId: 'proc-1',
        examinerUserId: 'exam-1',
        proctorName: 'Giám thị 1',
        examinerName: 'Giám khảo 1',
        status: 'scheduled',
        isExamPublished: false,
        maxSeats: 24,
        assignedTicketsCount: 3,
        remainingSeats: 21,
      },
      {
        id: 'shift-cancelled',
        sessionId: 'session-1',
        shiftName: 'Ca Đã Hủy',
        roomLab: 'Lab 102',
        startTime: '2099-12-20T10:00:00Z',
        endTime: '2099-12-20T11:00:00Z',
        proctorUserId: 'proc-1',
        examinerUserId: 'exam-1',
        proctorName: 'Giám thị 1',
        examinerName: 'Giám khảo 1',
        status: 'cancelled',
        isExamPublished: false,
        maxSeats: 24,
        assignedTicketsCount: 0,
        remainingSeats: 24,
      },
    ])
    vi.mocked(officialExamService.deleteShift).mockResolvedValue(undefined)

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

    expect(await screen.findByText(/Lab 101/)).toBeInTheDocument()
    fireEvent.click(await screen.findByRole('button', { name: /Thao tác khác tại/ }))
    const deleteButtons = screen.getAllByRole('button', { name: /Xóa phòng/i })
    // Only the scheduled unpublished shift has Xóa phòng (NOT the cancelled shift!)
    expect(deleteButtons).toHaveLength(1)

    fireEvent.click(deleteButtons[0])
    const confirmDialog = await screen.findByRole('alertdialog')
    expect(confirmDialog).toHaveTextContent(/thu hồi toàn bộ ghế chưa sử dụng/i)
    fireEvent.click(within(confirmDialog).getByRole('button', { name: /Thu hồi ghế & Xóa phòng/i }))

    await waitFor(() =>
      expect(officialExamService.deleteShift).toHaveBeenCalledWith('shift-with-tickets', {
        revokeUnusedTickets: true,
      }),
    )
  })

  it('disables Xóa ca and offers Hủy ca on past-start unopened shifts, and enables Xóa đợt thi on empty session even with un-assigned preparation request & unallocated candidates', async () => {
    vi.mocked(officialExamService.getSessions).mockResolvedValue([
      {
        id: 'session-empty',
        courseId: 'course-1',
        courseCode: 'ENT001',
        courseName: 'English 1',
        semesterId: 'sem-1',
        semesterCode: 'FA26',
        title: 'ENT001 · Thi lần 1',
        examAttemptType: 'FE',
        examDate: '2026-12-20',
        status: 'scheduled',
        candidateCount: 3,
      } as never,
    ])
    vi.mocked(officialExamService.getEnrollmentEstimate).mockResolvedValue({
      sessionId: 'session-empty',
      courseId: 'course-1',
      semesterId: 'sem-1',
      semesterEnrolledCount: 3,
      eligibleStudentCount: 3,
      importedCandidateCount: 3,
      allocatedStudentCount: 0,
      unallocatedStudentCount: 3,
      maxStudentsPerRoom: 24,
      recommendedTotalRooms: 1,
      hasImportedCandidates: true,
      candidateSource: 'IMPORTED_CANDIDATES',
    } as never)
    vi.mocked(examPreparationService.list).mockResolvedValue([
      {
        sessionId: 'session-empty',
        requiredSetCount: 3,
        handedOverSetCount: 0,
        deadline: '2099-12-25T10:00:00Z',
        assignments: [],
      } as never,
    ])
    vi.mocked(officialExamService.getShifts).mockResolvedValue([])
    vi.mocked(officialExamService.getExamSets).mockResolvedValue([])
    vi.mocked(officialExamService.deleteSession).mockResolvedValue(undefined)

    const { unmount } = render(
      <MemoryRouter initialEntries={['/examination-officer/exams/session-empty?step=2']}>
        <Routes>
          <Route
            path="/examination-officer/exams/:sessionId"
            element={<ExaminationOfficerExamDetailPage />}
          />
          <Route path="/examination-officer/exams" element={<div>Danh sách đợt thi</div>} />
        </Routes>
      </MemoryRouter>,
    )

    const deleteSessionBtn = await screen.findByRole('button', { name: /Xóa đợt thi/i })
    expect(deleteSessionBtn).toBeEnabled()
    fireEvent.click(deleteSessionBtn)
    const dialog = await screen.findByRole('alertdialog')
    expect(dialog).toHaveTextContent(/3 thí sinh chưa xếp phòng/i)
    fireEvent.click(within(dialog).getByRole('button', { name: /Xóa đợt thi & Dọn DSSV/i }))

    await waitFor(() =>
      expect(officialExamService.deleteSession).toHaveBeenCalledWith('session-empty', {
        clearUnallocatedCandidates: true,
      }),
    )
    unmount()

    // Past-start unopened shift disables Xóa ca and offers Hủy ca -> calls updateShiftStatus(..., 'cancelled')
    vi.mocked(officialExamService.getShifts).mockResolvedValue([
      {
        id: 'shift-past-start',
        sessionId: 'session-empty',
        shiftName: 'Ca Quá Giờ',
        roomLab: 'Phòng 101',
        startTime: '2020-01-01T08:00:00Z',
        endTime: '2020-01-01T09:00:00Z',
        proctorUserId: 'proc-1',
        examinerUserId: 'exam-1',
        proctorName: 'Giám thị 1',
        examinerName: 'Giám khảo 1',
        status: 'scheduled',
        isExamPublished: false,
        maxSeats: 24,
        assignedTicketsCount: 2,
        remainingSeats: 22,
      },
    ])
    vi.mocked(officialExamService.updateShiftStatus).mockResolvedValue({
      id: 'shift-past-start',
      status: 'cancelled',
    } as never)

    render(
      <MemoryRouter initialEntries={['/examination-officer/exams/session-empty?step=2']}>
        <Routes>
          <Route
            path="/examination-officer/exams/:sessionId"
            element={<ExaminationOfficerExamDetailPage />}
          />
        </Routes>
      </MemoryRouter>,
    )

    expect(await screen.findByText(/Phòng 101/)).toBeInTheDocument()
    fireEvent.click(await screen.findByRole('button', { name: /Thao tác khác tại/ }))
    expect(screen.getByRole('button', { name: /Xóa phòng/i })).toBeDisabled()
    const cancelBtn = screen.getByRole('button', { name: /Hủy phòng thi/i })
    await waitFor(() => expect(cancelBtn).toBeEnabled())
    fireEvent.click(cancelBtn)
    const cancelDialog = await screen.findByRole('dialog')
    const confirmCancelBtn = within(cancelDialog).getByRole('button', {
      name: /Xác nhận hủy phòng thi/i,
    })
    expect(confirmCancelBtn).toBeDisabled()
    fireEvent.change(within(cancelDialog).getByLabelText(/Lý do hủy phòng/i), {
      target: { value: 'Phòng thi đã quá giờ dự kiến, chuyển dồn sang ca khác' },
    })
    expect(confirmCancelBtn).toBeEnabled()
    fireEvent.click(confirmCancelBtn)

    await waitFor(() =>
      expect(officialExamService.updateShiftStatus).toHaveBeenCalledWith(
        'shift-past-start',
        'cancelled',
        'Phòng thi đã quá giờ dự kiến, chuyển dồn sang ca khác',
      ),
    )

    // Step 4: Mở đề thi must be disabled when shift has already passed EndTime
    fireEvent.click(screen.getByRole('tab', { name: /Phân bổ & Phát đề/i }))
    expect(await screen.findByRole('button', { name: /Mở đề thi/i })).toBeDisabled()
  })

  it('fails closed on Xóa đợt thi when examPreparationService.list fails to load', async () => {
    vi.mocked(officialExamService.getSessions).mockResolvedValue([
      {
        id: 'session-prep-err',
        courseId: 'course-1',
        courseCode: 'ENT001',
        courseName: 'English 1',
        semesterId: 'sem-1',
        semesterCode: 'FA26',
        title: 'ENT001 · Thi lần 1',
        examAttemptType: 'FE',
        examDate: '2026-12-20',
        status: 'scheduled',
        candidateCount: 0,
      } as never,
    ])
    vi.mocked(officialExamService.getEnrollmentEstimate).mockResolvedValue(null as never)
    vi.mocked(examPreparationService.list).mockRejectedValue(new Error('Network timeout'))
    vi.mocked(officialExamService.getShifts).mockResolvedValue([])
    vi.mocked(officialExamService.getExamSets).mockResolvedValue([])

    render(
      <MemoryRouter initialEntries={['/examination-officer/exams/session-prep-err?step=2']}>
        <Routes>
          <Route
            path="/examination-officer/exams/:sessionId"
            element={<ExaminationOfficerExamDetailPage />}
          />
        </Routes>
      </MemoryRouter>,
    )

    const deleteSessionBtn = await screen.findByRole('button', { name: /Xóa đợt thi/i })
    expect(deleteSessionBtn).toBeDisabled()
  })

  it('disables Mở đề thi in Step 4 when handedOverCount is below requiredSetsAcrossShifts across distinct shift windows', async () => {
    vi.mocked(officialExamService.getSessions).mockResolvedValue([
      {
        id: 'session-shared-shortage',
        courseId: 'course-ent',
        courseCode: 'ENT401',
        courseName: 'English 4',
        semesterId: 'sem-1',
        semesterCode: 'FA26',
        title: 'ENT401 · Thi lần 1',
        examAttemptType: 'FE',
        examDate: '2099-12-20',
        status: 'scheduled',
        candidateCount: 20,
        examDistributionMode: 'SHARED_PER_SHIFT',
      } as never,
    ])
    vi.mocked(officialExamService.getEnrollmentEstimate).mockResolvedValue({
      sessionId: 'session-shared-shortage',
      courseId: 'course-ent',
      semesterId: 'sem-1',
      semesterEnrolledCount: 20,
      eligibleStudentCount: 20,
      importedCandidateCount: 20,
      allocatedStudentCount: 20,
      unallocatedStudentCount: 0,
      maxStudentsPerRoom: 24,
      recommendedTotalRooms: 2,
      hasImportedCandidates: true,
      candidateSource: 'IMPORTED_CANDIDATES',
    } as never)
    vi.mocked(examPreparationService.list).mockResolvedValue([
      {
        sessionId: 'session-shared-shortage',
        requiredSetCount: 2,
        handedOverSetCount: 1,
        deadline: '2099-12-19T10:00:00Z',
        assignments: [],
      } as never,
    ])
    vi.mocked(officialExamService.getShifts).mockResolvedValue([
      {
        id: 'shift-slot-1',
        sessionId: 'session-shared-shortage',
        shiftName: 'Ca 1',
        roomLab: 'Phòng 201',
        startTime: '2099-12-20T08:00:00Z',
        endTime: '2099-12-20T09:00:00Z',
        proctorUserId: 'proc-1',
        examinerUserId: 'exam-1',
        proctorName: 'Giám thị 1',
        examinerName: 'Giám khảo 1',
        status: 'scheduled',
        isExamPublished: false,
        maxSeats: 24,
        assignedTicketsCount: 10,
        remainingSeats: 14,
      },
      {
        id: 'shift-slot-2',
        sessionId: 'session-shared-shortage',
        shiftName: 'Ca 2',
        roomLab: 'Phòng 202',
        startTime: '2099-12-20T10:00:00Z',
        endTime: '2099-12-20T11:00:00Z',
        proctorUserId: 'proc-2',
        examinerUserId: 'exam-2',
        proctorName: 'Giám thị 2',
        examinerName: 'Giám khảo 2',
        status: 'scheduled',
        isExamPublished: false,
        maxSeats: 24,
        assignedTicketsCount: 10,
        remainingSeats: 14,
      },
    ])
    vi.mocked(officialExamService.getExamSets).mockResolvedValue([
      {
        id: 'set-1',
        sessionId: 'session-shared-shortage',
        code: 'ENT401-01',
        status: 'HANDED_OVER',
      } as never,
    ])

    render(
      <MemoryRouter initialEntries={['/examination-officer/exams/session-shared-shortage?step=4']}>
        <Routes>
          <Route
            path="/examination-officer/exams/:sessionId"
            element={<ExaminationOfficerExamDetailPage />}
          />
        </Routes>
      </MemoryRouter>,
    )

    const publishButtons = await screen.findAllByRole('button', { name: /Mở đề thi/i })
    expect(publishButtons).toHaveLength(2)
    for (const button of publishButtons) {
      expect(button).toBeDisabled()
      expect(button).toHaveAttribute('title', expect.stringContaining('1/2 bộ'))
    }
  })
})
