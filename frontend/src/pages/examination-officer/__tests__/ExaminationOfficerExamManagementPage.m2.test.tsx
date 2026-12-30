import { MemoryRouter } from 'react-router-dom'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ExaminationOfficerExamManagementPage } from '../ExaminationOfficerExamManagementPage'
import { classService } from '@/services/class.service'
import { courseService } from '@/services/course.service'
import { officialExamService } from '@/services/officialExam.service'

vi.mock('@/services/class.service', () => ({
  classService: {
    listSemesters: vi.fn(),
    listSemesterCourseOfferings: vi.fn(),
  },
}))

vi.mock('@/services/course.service', () => ({
  courseService: {
    getConfiguration: vi.fn(),
    getCourseLecturers: vi.fn(),
    getShiftStaffCandidates: vi.fn(),
  },
}))

vi.mock('@/services/officialExam.service', () => ({
  officialExamService: {
    getSessions: vi.fn(),
    getShifts: vi.fn(),
    getExamStructures: vi.fn(),
    createSession: vi.fn(),
    createShift: vi.fn(),
    batchOpenShifts: vi.fn(),
    previewCandidateImport: vi.fn(),
    commitCandidateImport: vi.fn(),
    autoAllocateStudents: vi.fn(),
    updateShift: vi.fn(),
  },
}))

vi.mock('@/services/examPreparation.service', () => ({
  examPreparationService: {
    list: vi.fn().mockResolvedValue([]),
    request: vi.fn().mockResolvedValue({}),
  },
}))

describe('ExaminationOfficerExamManagementPage M4-8 >24 seats (up to 40)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(classService.listSemesters).mockResolvedValue([
      {
        id: 'semester-1',
        code: 'FA26',
        name: 'Fall 2026',
        startDate: '2026-09-01',
        endDate: '2026-12-31',
        isActive: true,
      },
    ])
    vi.mocked(classService.listSemesterCourseOfferings).mockResolvedValue([
      {
        courseOfferingId: 'offering-1',
        courseId: 'course-1',
        courseCode: 'PRN231',
        courseName: 'Building Cross-Platform Back-End Applications',
        description: null,
        credits: 3,
        academicProgramId: null,
        academicProgramCode: null,
        isCourseActive: true,
        isSelected: true,
      },
    ])
    vi.mocked(officialExamService.getSessions).mockResolvedValue([])
    vi.mocked(officialExamService.getShifts).mockResolvedValue([])
    vi.mocked(officialExamService.getExamStructures).mockResolvedValue([])
    vi.mocked(officialExamService.createSession).mockResolvedValue({
      id: 'session-1',
      courseId: 'course-1',
      examStructureId: 'structure-1',
      title: 'PRN231 · Fall 2026 · Thi thật',
      examDate: '2026-11-20',
      hasFollowUp: true,
      maxFollowUpQuestions: 2,
      examInputMode: 'VoiceWithTranscriptEdit',
      transcriptBufferSeconds: 60,
      status: 'SCHEDULED',
      examAttemptType: 'FE',
    })
    vi.mocked(courseService.getCourseLecturers).mockResolvedValue([
      {
        lecturerId: 'proctor-1',
        fullName: 'Nguyễn Giám thị',
        email: 'proctor@example.com',
        studentCode: 'GV001',
        isActive: true,
        semesterId: 'semester-1',
        semesterCode: 'FA26',
        courseOfferingId: 'offering-1',
      },
      {
        lecturerId: 'examiner-1',
        fullName: 'Nguyễn Giám khảo',
        email: 'examiner@example.com',
        studentCode: 'GV002',
        isActive: true,
        semesterId: 'semester-1',
        semesterCode: 'FA26',
        courseOfferingId: 'offering-1',
      },
    ])
    vi.mocked(courseService.getShiftStaffCandidates).mockResolvedValue({
      proctors: [],
      examiners: [],
      departmentHeadIds: [],
    })
    vi.mocked(courseService.getConfiguration).mockResolvedValue({
      courseId: 'course-1',
      courseCode: 'PRN231',
      courseName: 'Building Cross-Platform Back-End Applications',
      transcriptBufferSeconds: 60,
      maxFollowUpQuestions: 2,
      hasFollowUp: true,
      examInputMode: 'VoiceWithTranscriptEdit',
      isActive: true,
    })
    vi.mocked(officialExamService.previewCandidateImport).mockResolvedValue({
      sessionId: 'session-1',
      examAttemptType: 'FE',
      mode: 'REPLACE',
      totalRows: 35,
      validCount: 35,
      invalidCount: 0,
      duplicateCount: 0,
      canCommit: true,
      existingCandidateCount: 0,
      projectedTotalCandidates: 35,
      maxStudentsPerRoom: 24,
      recommendedTotalRooms: 2,
      issues: [],
      rows: [],
    })
    vi.mocked(officialExamService.commitCandidateImport).mockResolvedValue({
      sessionId: 'session-1',
      examAttemptType: 'FE',
      mode: 'REPLACE',
      importedCount: 35,
      totalCandidateCount: 35,
      recommendedTotalRooms: 2,
      importedAt: '2026-11-20T07:00:00Z',
    })
    vi.mocked(officialExamService.createShift).mockResolvedValue({
      id: 'shift-35',
      sessionId: 'session-1',
      shiftName: 'Ca 1',
      roomLab: 'Lab 402',
      startTime: '2026-11-20T08:00:00Z',
      endTime: '2026-11-20T09:00:00Z',
      proctorUserId: 'proctor-1',
      examinerUserId: 'examiner-1',
      examinerName: 'Nguyễn Giám khảo',
      proctorName: 'Nguyễn Giám thị',
      status: 'SCHEDULED',
      maxSeats: 35,
    })
    vi.mocked(officialExamService.autoAllocateStudents).mockResolvedValue({
      sessionId: 'session-1',
      dryRun: false,
      totalEligibleStudents: 35,
      previouslyAllocatedCount: 0,
      newlyAllocatedCount: 35,
      shiftGroups: [],
    })
  })

  it('allows single-room shift with maxSeats=35 (>24, <=40) for 35 imported candidates without clamping to 24', async () => {
    render(
      <MemoryRouter>
        <ExaminationOfficerExamManagementPage />
      </MemoryRouter>,
    )

    fireEvent.click(await screen.findByRole('button', { name: 'Lọc theo môn học' }))
    fireEvent.click(await screen.findByRole('option', { name: /PRN231/ }))
    const setupButtons = await screen.findAllByRole('button', { name: 'Thiết lập đợt thi đầu tiên' })
    fireEvent.click(setupButtons[setupButtons.length - 1])
    const dialog = await screen.findByRole('dialog', {
      name: /Thiết lập đợt thi và ca\/phòng|Thêm ca\/phòng vào đợt thi/,
    })

    expect(within(dialog).queryByLabelText(/Môn thi trong học kỳ/)).not.toBeInTheDocument()
    await waitFor(() =>
      expect(within(dialog).getByRole('button', { name: /Tiếp tục: Cấu hình ca & phòng/i })).toBeDisabled(),
    )

    const excelFile = new File(['student_code\nSE190001'], 'candidates35.xlsx', {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    })
    fireEvent.change(screen.getByLabelText('Chọn tệp Excel danh sách thí sinh'), {
      target: { files: [excelFile] },
    })
    expect(await screen.findByText(/Hợp lệ: 35 thí sinh/)).toBeInTheDocument()
    await waitFor(() =>
      expect(within(dialog).getByRole('button', { name: /Tiếp tục: Cấu hình ca & phòng/i })).toBeEnabled(),
    )

    fireEvent.click(within(dialog).getByRole('button', { name: /Tiếp tục: Cấu hình ca & phòng/i }))
    const proctorPicker = within(dialog).getByRole('button', { name: 'Giám thị phòng 1' })
    fireEvent.click(proctorPicker)
    expect(await screen.findByRole('option', { name: /Nguyễn Giám thị/ })).toBeInTheDocument()
    fireEvent.keyDown(window, { key: 'Escape' })

    const removeRoom2 = screen.queryByRole('button', { name: 'Xóa phòng 2' })
    if (removeRoom2) {
      fireEvent.click(removeRoom2)
    }

    fireEvent.change(screen.getByLabelText(/Tên ca/), { target: { value: 'Ca 1' } })
    fireEvent.change(screen.getByLabelText(/Bắt đầu/), { target: { value: '2026-11-20T08:00' } })
    fireEvent.change(screen.getByLabelText(/Kết thúc/), { target: { value: '2026-11-20T09:00' } })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Phòng thi' }))
    fireEvent.click(await screen.findByRole('option', { name: /Lab 402/ }))
    fireEvent.change(screen.getAllByLabelText(/Sức chứa/)[0], { target: { value: '35' } })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Giám thị phòng 1' }))
    fireEvent.click(await screen.findByRole('option', { name: /Nguyễn Giám thị/ }))
    fireEvent.click(within(dialog).getByRole('button', { name: 'Giám khảo phòng 1' }))
    fireEvent.click(await screen.findByRole('option', { name: /Nguyễn Giám khảo/ }))

    fireEvent.click(within(dialog).getByRole('button', { name: /Tiếp tục: Xem lại/i }))
    expect(screen.queryByText(/tối đa 24 ghế\/phòng/)).toBeNull()

    fireEvent.click(
      within(dialog).getByRole('button', { name: /Mở đợt thi .* tạo .* ca|Thêm .* ca vào đợt thi/i }),
    )

    await waitFor(() =>
      expect(officialExamService.createShift).toHaveBeenCalledWith(
        expect.objectContaining({
          shiftName: 'Ca 1',
          roomLab: 'Lab 402',
          maxSeats: 35,
        }),
      ),
    )
    await waitFor(() =>
      expect(officialExamService.autoAllocateStudents).toHaveBeenCalledWith('session-1', {
        shiftIds: ['shift-35'],
        assignHandedOverExamSets: true,
        dryRun: false,
      }),
    )
  }, 15_000)
})
