import { MemoryRouter } from 'react-router-dom'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ExaminationOfficerExamManagementPage } from '../ExaminationOfficerExamManagementPage'
import { toast } from '@/components/common/toastStore'
import { classService } from '@/services/class.service'
import { courseService } from '@/services/course.service'
import { officialExamService } from '@/services/officialExam.service'
import { DEFAULT_SHIFT_KIOSK_POLICY } from '@/components/examination-officer/shiftKioskPolicy'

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
    deleteSession: vi.fn(),
    createShift: vi.fn(),
    batchOpenShifts: vi.fn(),
    previewCandidateImport: vi.fn(),
    commitCandidateImport: vi.fn(),
    searchStudents: vi.fn(),
    addSessionCandidates: vi.fn(),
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

const listSemesters = vi.mocked(classService.listSemesters)
const listSemesterCourseOfferings = vi.mocked(classService.listSemesterCourseOfferings)
const getConfiguration = vi.mocked(courseService.getConfiguration)
const getCourseLecturers = vi.mocked(courseService.getCourseLecturers)
const getShiftStaffCandidates = vi.mocked(courseService.getShiftStaffCandidates)
const getSessions = vi.mocked(officialExamService.getSessions)
const getShifts = vi.mocked(officialExamService.getShifts)
const getExamStructures = vi.mocked(officialExamService.getExamStructures)
const createSession = vi.mocked(officialExamService.createSession)
const deleteSession = vi.mocked(officialExamService.deleteSession)
const createShift = vi.mocked(officialExamService.createShift)
const batchOpenShifts = vi.mocked(officialExamService.batchOpenShifts)
const previewCandidateImport = vi.mocked(officialExamService.previewCandidateImport)
const commitCandidateImport = vi.mocked(officialExamService.commitCandidateImport)
const searchStudents = vi.mocked(officialExamService.searchStudents)
const addSessionCandidates = vi.mocked(officialExamService.addSessionCandidates)
const autoAllocateStudents = vi.mocked(officialExamService.autoAllocateStudents)

const semester = {
  id: 'semester-1',
  code: 'FA26',
  name: 'Fall 2026',
  startDate: '2026-09-01',
  endDate: '2026-12-31',
  isActive: true,
}

const offering = {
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
}

const existingSession = {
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
}

const courseLecturers = [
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
  {
    lecturerId: 'other-semester-lecturer',
    fullName: 'Giảng viên học kỳ khác',
    email: 'other-semester@example.com',
    studentCode: 'GV003',
    isActive: true,
    semesterId: 'semester-2',
    semesterCode: 'SU26',
    courseOfferingId: 'offering-2',
  },
]

describe('ExaminationOfficerExamManagementPage', () => {
  const dialogName = /Thiết lập đợt thi và ca\/phòng|Thêm ca\/phòng vào đợt thi/
  const actionName = /Thiết lập đợt thi (đầu tiên|mới)|Mở đợt thi .* tạo .* ca|Thêm .* ca vào đợt thi/i

  const renderCoursePage = (courseId = offering.courseId) =>
    render(
      <MemoryRouter initialEntries={['/?course=' + courseId]}>
        <ExaminationOfficerExamManagementPage />
      </MemoryRouter>,
    )

  const chooseDropdownOption = async (
    label: string | RegExp,
    optionName: string | RegExp,
    index = 0,
  ) => {
    const trigger = screen.getAllByRole('button', { name: label })[index]
    fireEvent.click(trigger)
    fireEvent.click(await screen.findByRole('option', { name: optionName }))
  }

  const readDropdownOptions = async (label: string | RegExp, index = 0) => {
    const trigger = screen.getAllByRole('button', { name: label })[index]
    fireEvent.click(trigger)
    const options = await screen.findAllByRole('option')
    const labels = options.map((option) => option.textContent?.trim() ?? '')
    fireEvent.click(trigger)
    return labels
  }

  const openCreateDialog = async () => {
    await screen.findByPlaceholderText(/Tìm đợt thi hoặc phòng thi của PRN231/)
    const openButtonPattern = /^(Tạo đợt thi|Thiết lập đợt thi đầu tiên)$/i
    const openButtons = await screen.findAllByRole('button', { name: openButtonPattern })
    fireEvent.click(openButtons[0])
    await waitFor(() => expect(screen.getByRole('dialog', { name: dialogName })).toBeInTheDocument())
  }

  const selectCourse = async () => {
    const dialog = within(
      screen.getByRole('dialog', {
        name: dialogName,
      }),
    )
    expect(dialog.queryByLabelText(/Môn thi trong học kỳ/)).not.toBeInTheDocument()
    await waitFor(() =>
      expect(
        dialog.getByRole('button', { name: /Tiếp tục: Cấu hình ca & phòng/i }),
      ).toBeInTheDocument(),
    )
  }

  const defaultManualCodes = Array.from({ length: 24 }, (_, idx) => `SE1800${String(idx + 1).padStart(2, '0')}`)

  const goToStep2 = () => {
    const dialog = within(screen.getByRole('dialog', { name: dialogName }))
    const nextButton = dialog.getByRole('button', {
      name: /Tiếp tục: Cấu hình ca & phòng/i,
    })
    if (nextButton.hasAttribute('disabled')) {
      fireEvent.click(dialog.getByRole('tab', { name: /Thêm thủ công/i }))
      fireEvent.change(dialog.getByLabelText('Nhập nhanh MSSV khi tạo ca thi'), {
        target: { value: defaultManualCodes.join(', ') },
      })
    }
    fireEvent.click(nextButton)
  }

  const goToStep3AndSubmit = async () => {
    const dialog = screen.getByRole('dialog', { name: dialogName })
    const reviewButton = within(dialog).getByRole('button', { name: /Tiếp tục: Xem lại/i })
    await waitFor(() => expect(reviewButton).toBeEnabled())
    fireEvent.click(reviewButton)
    const submitButton = await within(dialog).findByRole('button', { name: actionName })
    fireEvent.click(submitButton)
  }

  afterEach(() => {
    vi.useRealTimers()
  })

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-10-15T03:00:00Z'))
    officialExamService.batchOpenShifts = batchOpenShifts
    vi.clearAllMocks()
    listSemesters.mockResolvedValue([semester])
    listSemesterCourseOfferings.mockResolvedValue([offering])
    getSessions.mockResolvedValue([existingSession])
    createSession.mockResolvedValue(existingSession)
    getShifts.mockResolvedValue([])
    getExamStructures.mockResolvedValue([])
    getCourseLecturers.mockResolvedValue(courseLecturers)
    addSessionCandidates.mockResolvedValue({
      sessionId: 'session-1',
      examAttemptType: 'FE',
      addedCount: defaultManualCodes.length,
      addedStudentCodes: defaultManualCodes,
      alreadyExistsStudentCodes: [],
      notFoundStudentCodes: [],
      totalCandidateCount: defaultManualCodes.length,
      recommendedTotalRooms: 1,
      addedAt: '2026-10-01T00:00:00Z',
    })
    autoAllocateStudents.mockResolvedValue({
      sessionId: 'session-1',
      dryRun: false,
      totalEligibleStudents: defaultManualCodes.length,
      previouslyAllocatedCount: 0,
      newlyAllocatedCount: defaultManualCodes.length,
      shiftGroups: [],
    })
    getShiftStaffCandidates.mockResolvedValue({
      proctors: [],
      examiners: [],
      departmentHeadIds: [],
    })
    getConfiguration.mockResolvedValue({
      courseId: 'course-1',
      courseCode: 'PRN231',
      courseName: offering.courseName,
      transcriptBufferSeconds: 60,
      maxFollowUpQuestions: 2,
      hasFollowUp: true,
      examInputMode: 'VoiceWithTranscriptEdit',
      isActive: true,
    })
    createSession.mockResolvedValue(existingSession)
    deleteSession.mockResolvedValue(undefined)
    createShift.mockResolvedValue({
      id: 'shift-1',
      sessionId: 'session-1',
      shiftName: 'Ca 1',
      roomLab: 'Lab 301',
      startTime: '2026-11-20T08:00',
      endTime: '2026-11-20T09:30',
      proctorUserId: 'proctor-1',
      examinerUserId: 'examiner-1',
      examinerName: 'Examiner',
      proctorName: 'Proctor',
      status: 'SCHEDULED',
    })
    batchOpenShifts.mockResolvedValue({
      sessionId: 'session-1',
      shiftGroupName: 'Ca 1',
      createdRoomCount: 2,
      totalCapacityCreated: 51,
      shifts: [],
    })
  })

  it('searches by course and supports direct links to courses without sessions', async () => {
    listSemesterCourseOfferings.mockResolvedValue([
      offering,
      {
        ...offering,
        courseOfferingId: 'offering-2',
        courseId: 'course-2',
        courseCode: 'SWT301',
        courseName: 'Software Testing',
      },
    ])

    const { unmount } = render(
      <MemoryRouter>
        <ExaminationOfficerExamManagementPage />
      </MemoryRouter>,
    )

    await waitFor(() => expect(screen.getByText(existingSession.title)).toBeInTheDocument())
    expect(screen.getByRole('link', { name: existingSession.title })).toBeInTheDocument()
    expect(screen.queryByRole('tab', { name: 'Môn học' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Lọc theo môn học' })).not.toBeInTheDocument()
    const search = screen.getByPlaceholderText(/Tìm mã môn, tên môn/)
    fireEvent.change(search, { target: { value: 'SWT301' } })
    expect(screen.queryByText(existingSession.title)).not.toBeInTheDocument()
    fireEvent.change(search, { target: { value: 'Cross-Platform' } })
    expect(await screen.findByText(existingSession.title)).toBeInTheDocument()
    expect(screen.getByRole('tablist', { name: 'Lọc theo trạng thái đợt thi' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Tạo đợt thi' })).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Tạo đợt thi' }))
    const unscopedDialog = await screen.findByRole('dialog', { name: dialogName })
    expect(within(unscopedDialog).getByLabelText(/Môn thi trong học kỳ/)).toHaveTextContent(/PRN231/)
    fireEvent.click(within(unscopedDialog).getByRole('button', { name: 'Hủy' }))

    unmount()
    renderCoursePage('course-2')
    expect(await screen.findByText('Môn SWT301 chưa có đợt thi FE/RE')).toBeInTheDocument()
    const firstExamButtons = screen.getAllByRole('button', { name: 'Thiết lập đợt thi đầu tiên' })
    fireEvent.click(firstExamButtons[firstExamButtons.length - 1])
    const dialog = await screen.findByRole('dialog', { name: dialogName })
    expect(within(dialog).getByText(/SWT301 — Software Testing/)).toBeInTheDocument()
    await waitFor(() => expect(screen.getByLabelText(/Học kỳ/)).toHaveTextContent(/Fall 2026 · FA26/))
    expect(within(dialog).queryByLabelText(/Môn thi trong học kỳ/)).not.toBeInTheDocument()
    expect(within(dialog).queryByText(/Sinh viên dự kiến/i)).not.toBeInTheDocument()
    expect(listSemesters).toHaveBeenCalledWith()
    expect(listSemesterCourseOfferings).toHaveBeenCalledWith('semester-1')
    expect(screen.queryByText('Tạo kỳ thi')).not.toBeInTheDocument()
  })

  it('filters the session list by effective status and shows live status counts', async () => {
    const liveSession = {
      ...existingSession,
      id: 'session-live',
      title: 'PRN231 · Fall 2026 · Thi đang diễn ra',
      status: 'IN_PROGRESS',
    }
    getSessions.mockResolvedValueOnce([existingSession, liveSession])

    render(
      <MemoryRouter>
        <ExaminationOfficerExamManagementPage />
      </MemoryRouter>,
    )

    expect(await screen.findByText(existingSession.title)).toBeInTheDocument()
    expect(screen.getByText(liveSession.title)).toBeInTheDocument()
    const statusTabs = within(
      screen.getByRole('tablist', { name: 'Lọc theo trạng thái đợt thi' }),
    )
    expect(statusTabs.getByRole('tab', { name: /Đã lên lịch\s*1/ })).toBeInTheDocument()
    expect(statusTabs.getByRole('tab', { name: /Đang diễn ra\s*1/ })).toBeInTheDocument()

    fireEvent.click(statusTabs.getByRole('tab', { name: /Đang diễn ra\s*1/ }))
    expect(screen.queryByText(existingSession.title)).not.toBeInTheDocument()
    expect(screen.getByText(liveSession.title)).toBeInTheDocument()
  })

  it('shows the server operational stage on the list and filters by it', async () => {
    const auditing = {
      ...existingSession,
      id: 'session-audit',
      title: 'PRN231 · Fall 2026 · Chờ chấm',
      operationalStage: 'AWAITING_AUDIT',
    }
    getSessions.mockResolvedValueOnce([existingSession, auditing])
    render(
      <MemoryRouter>
        <ExaminationOfficerExamManagementPage />
      </MemoryRouter>,
    )
    expect(await screen.findByText(auditing.title)).toBeInTheDocument()
    const statusTabs = within(screen.getByRole('tablist', { name: 'Lọc theo trạng thái đợt thi' }))
    fireEvent.click(statusTabs.getByRole('tab', { name: /Chờ hậu kiểm\s*1/ }))
    expect(screen.queryByText(existingSession.title)).not.toBeInTheDocument()
    expect(screen.getByText(auditing.title)).toBeInTheDocument()
    expect(screen.getAllByText('Chờ hậu kiểm')).toHaveLength(2)
  })

  it('filters by academic program and switches between course-grouped FE/RE and session views', async () => {
    const feSession = {
      ...existingSession,
      courseCode: 'PRN231',
      courseName: 'Cross-Platform Applications',
      examAttemptType: 'FE' as const,
      semesterId: 'semester-1',
      academicProgramId: 'program-se',
      academicProgramCode: 'SE',
      academicProgramName: 'Software Engineering',
    }
    const reSession = {
      ...feSession,
      id: 'session-re',
      title: 'PRN231 · Thi lại',
      examAttemptType: 'RE' as const,
    }
    const otherProgramSession = {
      ...existingSession,
      id: 'session-ent',
      courseId: 'course-ent',
      courseCode: 'ENT104',
      courseName: 'English Preparation 2',
      title: 'ENT104 · Thi lần 1',
      examAttemptType: 'FE' as const,
      semesterId: 'semester-1',
      academicProgramId: 'program-ent',
      academicProgramCode: 'ENT',
      academicProgramName: 'English Studies',
    }
    getSessions.mockResolvedValueOnce([feSession, reSession, otherProgramSession])

    render(
      <MemoryRouter>
        <ExaminationOfficerExamManagementPage />
      </MemoryRouter>,
    )

    expect(await screen.findByText('ENT104 · Thi lần 1')).toBeInTheDocument()
    const programFilter = screen.getByRole('button', { name: 'Lọc theo ngành' })
    fireEvent.click(programFilter)
    fireEvent.click(await screen.findByRole('option', { name: 'SE · Software Engineering' }))
    expect(screen.getByText(feSession.title)).toBeInTheDocument()
    expect(screen.getByText('PRN231 · Thi lại')).toBeInTheDocument()
    expect(screen.queryByText('ENT104 · Thi lần 1')).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Theo môn học' }))
    const courseGroup = screen.getByRole('region', { name: 'Thi lần 1' })
    expect(courseGroup).toBeInTheDocument()
    expect(screen.getByRole('region', { name: 'Thi lại' })).toBeInTheDocument()
    expect(screen.queryByText('ENT104 · Thi lần 1')).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Theo đợt thi' }))
    expect(screen.getByText(feSession.title)).toBeInTheDocument()
  })

  it('opens the unscoped create flow from the session list with a course selector', async () => {
    render(
      <MemoryRouter>
        <ExaminationOfficerExamManagementPage />
      </MemoryRouter>,
    )

    expect(await screen.findByText(existingSession.title)).toBeInTheDocument()
    const createButton = screen.getByRole('button', { name: 'Tạo đợt thi' })
    await waitFor(() => expect(createButton).toBeEnabled())
    fireEvent.click(createButton)

    const dialog = await screen.findByRole('dialog', { name: dialogName })
    const courseSelector = within(dialog).getByLabelText(/Môn thi trong học kỳ/)
    expect(courseSelector).toHaveTextContent(/PRN231/)
    fireEvent.click(courseSelector)
    expect(await within(dialog).findByRole('option', { name: /PRN231 —/ })).toBeInTheDocument()
  })

  it('opens the create-shift dialog and closes it without submitting', async () => {
    renderCoursePage()

    await openCreateDialog()
    fireEvent.click(screen.getByRole('button', { name: 'Hủy' }))

    expect(screen.queryByRole('dialog', { name: dialogName })).not.toBeInTheDocument()
    expect(createShift).not.toHaveBeenCalled()
  })

  it('keeps the locked course when the examination officer changes semester inside the modal and warns when the target semester has no offering', async () => {
    listSemesters.mockResolvedValueOnce([
      semester,
      {
        ...semester,
        id: 'semester-2',
        code: 'SU26',
        name: 'Summer 2026',
        startDate: '2026-05-01',
        endDate: '2026-12-31',
      },
    ])
    listSemesterCourseOfferings.mockResolvedValueOnce([offering]).mockResolvedValueOnce([])

    renderCoursePage()

    await openCreateDialog()
    const semesterSelector = screen.getByLabelText(/Học kỳ/)
    await waitFor(() => expect(semesterSelector).toHaveTextContent(/Fall 2026 · FA26/))
    fireEvent.click(semesterSelector)
    fireEvent.click(await screen.findByRole('option', { name: /Summer 2026 · SU26/ }))

    await waitFor(() =>
      expect(
        screen.getByText(/Môn học này chưa có lớp\/đợt mở trong học kỳ đang chọn/i),
      ).toBeInTheDocument(),
    )
    expect(screen.queryByLabelText(/Môn thi trong học kỳ/)).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Tiếp tục: Cấu hình ca & phòng/i })).toBeDisabled()
    expect(listSemesterCourseOfferings).toHaveBeenLastCalledWith('semester-2')
  })

  it('loads eligible lecturers for the selected course and semester', async () => {
    renderCoursePage()

    await openCreateDialog()
    await selectCourse()

    await waitFor(() => expect(getCourseLecturers).toHaveBeenCalledWith('course-1'))
    goToStep2()
    const proctorOptions = await readDropdownOptions(/Giám thị phòng 1/)
    expect(proctorOptions.some((option) => option.includes('Nguyễn Giám thị'))).toBe(true)
    expect(proctorOptions.some((option) => option.includes('Giảng viên học kỳ khác'))).toBe(false)
    const examinerOptions = await readDropdownOptions(/Giám khảo phòng 1/)
    expect(examinerOptions.some((option) => option.includes('Nguyễn Giám khảo'))).toBe(true)
    expect(examinerOptions.some((option) => option.includes('Giảng viên học kỳ khác'))).toBe(false)
  })

  it('falls back to accessible examination-officer staff endpoints when /courses/{id}/lecturers returns 403', async () => {
    getCourseLecturers.mockRejectedValueOnce({
      status: 403,
      detail: 'FORBIDDEN: Không có quyền xem phân công của môn học này.',
    })
    getShifts.mockResolvedValueOnce([
      {
        id: 'existing-shift-1',
        sessionId: 'session-other',
        shiftName: 'Ca mẫu',
        roomLab: 'Lab 201',
        startTime: '2026-11-19T08:00:00.000Z',
        endTime: '2026-11-19T09:30:00.000Z',
        proctorUserId: 'pure-proctor-1',
        examinerUserId: 'lecturer-2',
        proctorName: 'Nguyen Dang Hai',
        examinerName: 'Lê Thu Hà',
        status: 'SCHEDULED',
      },
    ])
    getShiftStaffCandidates.mockResolvedValueOnce({
      proctors: [
        {
          userId: 'lecturer-1',
          fullName: 'Nguyen Trong Tot',
          detail: 'Giảng viên phụ trách môn',
        },
      ],
      examiners: [
        {
          userId: 'lecturer-1',
          fullName: 'Nguyen Trong Tot',
          detail: 'Giảng viên phụ trách môn',
        },
        {
          userId: 'head-1',
          fullName: 'Tran Van Truong',
          detail: 'Trưởng bộ môn SE',
        },
      ],
      departmentHeadIds: ['head-1'],
    })

    renderCoursePage()

    await openCreateDialog()
    await selectCourse()

    await waitFor(() =>
      expect(getShiftStaffCandidates).toHaveBeenCalledWith({
        courseId: 'course-1',
        semesterId: 'semester-1',
        academicProgramId: null,
      }),
    )

    goToStep2()
    const proctorSelect = screen.getByLabelText(/Giám thị/)
    const examinerSelect = screen.getByLabelText(/Giám khảo/)
    await waitFor(() => expect(proctorSelect).toBeEnabled())
    expect(examinerSelect).toBeEnabled()
    expect(
      screen.queryByText(/Không có quyền xem phân công của môn học này/),
    ).not.toBeInTheDocument()

    // Trưởng bộ môn bị loại hoàn toàn khỏi cả Giám thị lẫn Giám khảo; Giám thị thuần chỉ nằm ở Giám thị
    const proctorOptions = await readDropdownOptions(/Giám thị phòng 1/)
    expect(proctorOptions.join(' ')).toContain('Nguyen Dang Hai')
    expect(proctorOptions.join(' ')).toContain('Nguyen Trong Tot')
    expect(proctorOptions.join(' ')).not.toContain('Tran Van Truong')

    const examinerOptions = await readDropdownOptions(/Giám khảo phòng 1/)
    expect(examinerOptions.join(' ')).toContain('Nguyen Trong Tot')
    expect(examinerOptions.join(' ')).toContain('Lê Thu Hà')
    expect(examinerOptions.join(' ')).not.toContain('Tran Van Truong')
    expect(examinerOptions.join(' ')).not.toContain('Nguyen Dang Hai')

    fireEvent.change(screen.getByLabelText(/Tên ca/), { target: { value: 'Ca 2' } })
    fireEvent.change(screen.getByLabelText(/Tên phòng/), { target: { value: 'Lab 402' } })
    fireEvent.change(screen.getByLabelText(/Bắt đầu/), { target: { value: '2026-11-20T13:00' } })
    fireEvent.change(screen.getByLabelText(/Kết thúc/), { target: { value: '2026-11-20T14:30' } })
    await chooseDropdownOption(/Giám thị phòng 1/, /Nguyen Dang Hai/)
    await chooseDropdownOption(/Giám khảo phòng 1/, /Lê Thu Hà/)
    await goToStep3AndSubmit()

    await waitFor(() =>
      expect(createShift).toHaveBeenCalledWith(
        expect.objectContaining({
          sessionId: 'session-1',
          proctorUserId: 'pure-proctor-1',
          examinerUserId: 'lecturer-2',
          maxSeats: 24,
        }),
      ),
    )
  })

  it('opens the missing RE attempt from the course workspace CTA', async () => {
    renderCoursePage()

    await openCreateDialog()
    await selectCourse()
    goToStep2()
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Giám thị phòng 1/ })).toBeEnabled()
      expect(screen.getByRole('button', { name: /Giám khảo phòng 1/ })).toBeEnabled()
    })
    fireEvent.change(screen.getByLabelText(/Tên ca/), { target: { value: 'Ca 1' } })
    fireEvent.change(screen.getByLabelText(/Tên phòng/), { target: { value: 'Lab 401' } })
    fireEvent.change(screen.getByLabelText(/Bắt đầu/), { target: { value: '2026-11-20T08:00' } })
    fireEvent.change(screen.getByLabelText(/Kết thúc/), { target: { value: '2026-11-20T09:30' } })
    await chooseDropdownOption(/Giám thị phòng 1/, /Nguyễn Giám thị/)
    await chooseDropdownOption(/Giám khảo phòng 1/, /Nguyễn Giám khảo/)
    fireEvent.click(screen.getByRole('button', { name: /Tùy chỉnh/i }))
    await chooseDropdownOption('Ảnh điểm danh', 'Tắt kiểm tra ảnh')
    fireEvent.click(screen.getByRole('checkbox', { name: /Cho phép nhiều màn hình/ }))
    fireEvent.click(screen.getByRole('checkbox', { name: /Kiểm tra trùng thiết bị/ }))
    fireEvent.click(screen.getByRole('checkbox', { name: /Khóa phím Windows/ }))
    fireEvent.click(screen.getByRole('checkbox', { name: /Giám sát mất focus/ }))
    await goToStep3AndSubmit()

    await waitFor(() =>
      expect(createShift).toHaveBeenCalledWith(
        expect.objectContaining({
          sessionId: 'session-1',
          examinerUserId: 'examiner-1',
          checkInPhotoPolicy: 'DISABLED',
          allowMultipleDisplays: true,
          enforceUniqueDevice: false,
          enableKeyboardLockdown: false,
          enableFocusMonitoring: false,
          startTime: new Date('2026-11-20T08:00').toISOString(),
          endTime: new Date('2026-11-20T09:30').toISOString(),
        }),
      ),
    )
    expect(screen.getByRole('dialog', { name: /Đợt thi và ca\/phòng đã tạo|Ca\/phòng đã thêm/ })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Đã hiểu' })).toBeInTheDocument()
    expect(createSession).toHaveBeenCalledWith(
      expect.objectContaining({
        courseId: 'course-1',
        semesterId: 'semester-1',
        examAttemptType: 'RE',
      }),
    )
  })

  it('creates a technical session from the backend course configuration when no matching session exists', async () => {
    getSessions.mockResolvedValue([])

    renderCoursePage()

    await openCreateDialog()
    await selectCourse()
    goToStep2()
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Giám thị phòng 1/ })).toBeEnabled()
      expect(screen.getByRole('button', { name: /Giám khảo phòng 1/ })).toBeEnabled()
    })
    fireEvent.change(screen.getByLabelText(/Tên ca/), { target: { value: 'Ca 1' } })
    fireEvent.change(screen.getByLabelText(/Tên phòng/), { target: { value: 'Lab 401' } })
    fireEvent.change(screen.getByLabelText(/Bắt đầu/), { target: { value: '2026-11-20T08:00' } })
    fireEvent.change(screen.getByLabelText(/Kết thúc/), { target: { value: '2026-11-20T09:30' } })
    await chooseDropdownOption(/Giám thị phòng 1/, /Nguyễn Giám thị/)
    await chooseDropdownOption(/Giám khảo phòng 1/, /Nguyễn Giám khảo/)
    await goToStep3AndSubmit()

    await waitFor(() =>
      expect(getExamStructures).toHaveBeenCalledWith({
        courseId: 'course-1',
        isActive: true,
        mockOnly: false,
      }),
    )
    await waitFor(() =>
      expect(createSession).toHaveBeenCalledWith(
        expect.objectContaining({
          courseId: 'course-1',
          examStructureId: null,
          examDate: '2026-11-20',
        }),
      ),
    )
    expect(createShift).toHaveBeenCalledWith(
      expect.objectContaining({
        sessionId: 'session-1',
        maxSeats: 24,
      }),
    )
  })

  it('rejects 0, negative, decimal, or > 40 capacity values when creating a shift', async () => {
    renderCoursePage()

    await openCreateDialog()
    await selectCourse()
    goToStep2()
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Giám thị phòng 1/ })).toBeEnabled()
      expect(screen.getByRole('button', { name: /Giám khảo phòng 1/ })).toBeEnabled()
    })
    fireEvent.change(screen.getByLabelText(/Tên ca/), { target: { value: 'Ca 1' } })
    fireEvent.change(screen.getByLabelText(/Tên phòng/), { target: { value: 'Lab 401' } })
    fireEvent.change(screen.getByLabelText(/Bắt đầu/), { target: { value: '2026-11-20T08:00' } })
    fireEvent.change(screen.getByLabelText(/Kết thúc/), { target: { value: '2026-11-20T09:30' } })
    await chooseDropdownOption(/Giám thị phòng 1/, /Nguyễn Giám thị/)
    await chooseDropdownOption(/Giám khảo phòng 1/, /Nguyễn Giám khảo/)

    const maxSeatsInput = screen.getByLabelText(/Sức chứa tối đa/)
    for (const invalidValue of ['0', '-5', '12.5', '41']) {
      fireEvent.change(maxSeatsInput, { target: { value: invalidValue } })
      fireEvent.click(
        within(screen.getByRole('dialog', { name: dialogName })).getByRole('button', {
          name: /Tiếp tục: Xem lại/i,
        }),
      )
      expect(createShift).not.toHaveBeenCalled()
    }
  })

  it('keeps exam cards concise while retaining status, progress, and actions', async () => {
    vi.setSystemTime(new Date('2026-11-21T03:00:00Z'))
    getSessions.mockResolvedValueOnce([{ ...existingSession, candidateCount: 6 }])
    getShifts.mockResolvedValue([
      {
        id: 'shift-30',
        sessionId: 'session-1',
        shiftName: 'Ca 30 ghế',
        roomLab: 'Lab 305',
        startTime: '2026-11-20T08:00:00.000Z',
        endTime: '2026-11-20T09:30:00.000Z',
        proctorUserId: 'proctor-1',
        examinerUserId: 'examiner-1',
        examinerName: 'Nguyễn Giám khảo',
        proctorName: 'Nguyễn Giám thị',
        status: 'SCHEDULED',
        maxSeats: 30,
        assignedTicketsCount: 10,
        remainingSeats: 20,
      },
    ])

    renderCoursePage()

    expect(await screen.findByText('PRN231 · Fall 2026 · Thi thật')).toBeInTheDocument()
    const sessionCard = screen
      .getByRole('link', { name: existingSession.title })
      .closest('article')
    expect(sessionCard).not.toBeNull()
    expect(within(sessionCard!).getByText('Quá lịch thi')).toBeInTheDocument()
    expect(sessionCard).toHaveTextContent('Tiến độ tổ chức')
    expect(sessionCard).not.toHaveTextContent('6 thí sinh')
    expect(sessionCard).not.toHaveTextContent('1 phòng')
    expect(sessionCard).not.toHaveTextContent('Lab 305')
    expect(sessionCard).not.toHaveTextContent('Chưa yêu cầu đề')
    expect(within(sessionCard!).getByRole('link', { name: /Chi tiết/ })).toHaveAttribute(
      'href',
      '/examination-officer/exams/session-1?course=course-1',
    )
  })

  it.each([true, false])('creates multiple rooms preserving kiosk policies with batch available=%s', async (useBatch) => {
    if (!useBatch) officialExamService.batchOpenShifts = undefined as never
    getCourseLecturers.mockResolvedValue([
      ...courseLecturers,
      {
        lecturerId: 'proctor-2',
        fullName: 'Trần Giám thị 2',
        email: 'proctor2@example.com',
        studentCode: 'GV004',
        isActive: true,
        semesterId: 'semester-1',
        semesterCode: 'FA26',
        courseOfferingId: 'offering-1',
      },
      {
        lecturerId: 'examiner-2',
        fullName: 'Trần Giám khảo 2',
        email: 'examiner2@example.com',
        studentCode: 'GV005',
        isActive: true,
        semesterId: 'semester-1',
        semesterCode: 'FA26',
        courseOfferingId: 'offering-1',
      },
    ])

    renderCoursePage()

    await openCreateDialog()
    await selectCourse()
    goToStep2()
    await waitFor(() => expect(screen.getByRole('button', { name: /Giám thị phòng 1/ })).toBeEnabled())

    fireEvent.change(screen.getByLabelText(/Tên ca/), { target: { value: 'Ca 1' } })
    fireEvent.change(screen.getByLabelText(/Bắt đầu/), { target: { value: '2026-11-20T08:00' } })
    fireEvent.change(screen.getByLabelText(/Kết thúc/), { target: { value: '2026-11-20T09:30' } })

    fireEvent.click(screen.getByRole('button', { name: /Thêm phòng/i }))

    const labInputs = screen.getAllByLabelText(/Tên phòng/)
    const seatInputs = screen.getAllByLabelText(/Sức chứa tối đa/)
    const proctorSelects = screen.getAllByLabelText(/Giám thị/)
    const examinerSelects = screen.getAllByLabelText(/Giám khảo/)

    expect(labInputs).toHaveLength(2)
    await waitFor(() => {
      expect(proctorSelects[1]).toBeEnabled()
      expect(examinerSelects[1]).toBeEnabled()
      expect(proctorSelects[1]).toBeEnabled()
      expect(examinerSelects[1]).toBeEnabled()
    })

    await chooseDropdownOption('Phòng thi', /Phòng 201/, 0)
    fireEvent.change(seatInputs[0], { target: { value: '24' } })
    await chooseDropdownOption(/Giám thị phòng 1/, /Nguyễn Giám thị/)
    await chooseDropdownOption(/Giám khảo phòng 1/, /Nguyễn Giám khảo/)

    await chooseDropdownOption('Phòng thi', /Phòng 202/, 1)
    fireEvent.change(seatInputs[1], { target: { value: '24' } })
    await chooseDropdownOption(/Giám thị phòng 2/, /Trần Giám thị 2/)
    await chooseDropdownOption(/Giám khảo phòng 2/, /Trần Giám khảo 2/)

    expect(proctorSelects[0]).toHaveTextContent('Nguyễn Giám thị')
    expect(proctorSelects[1]).toHaveTextContent('Trần Giám thị 2')
    expect(examinerSelects[0]).toHaveTextContent('Nguyễn Giám khảo')
    expect(examinerSelects[1]).toHaveTextContent('Trần Giám khảo 2')

    const selectedPolicy = {
      checkInPhotoPolicy: 'DISABLED',
      allowMultipleDisplays: true,
      enforceUniqueDevice: false,
      enableKeyboardLockdown: false,
      enableFocusMonitoring: false,
    }
    fireEvent.click(screen.getByRole('button', { name: /Tùy chỉnh/i }))
    await chooseDropdownOption('Ảnh điểm danh', 'Tắt kiểm tra ảnh')
    fireEvent.click(screen.getByRole('checkbox', { name: /Cho phép nhiều màn hình/ }))
    fireEvent.click(screen.getByRole('checkbox', { name: /Kiểm tra trùng thiết bị/ }))
    fireEvent.click(screen.getByRole('checkbox', { name: /Khóa phím Windows/ }))
    fireEvent.click(screen.getByRole('checkbox', { name: /Giám sát mất focus/ }))

    await goToStep3AndSubmit()

    if (!useBatch) {
      await waitFor(() => expect(createShift).toHaveBeenCalledTimes(2))
      for (const [request] of createShift.mock.calls) {
        expect(request).toEqual(expect.objectContaining(selectedPolicy))
      }
      expect(batchOpenShifts).not.toHaveBeenCalled()
      return
    }
    await waitFor(() =>
      expect(batchOpenShifts).toHaveBeenCalledWith('session-1', {
        ...selectedPolicy,
        shiftGroupName: 'Ca 1',
        startTime: new Date('2026-11-20T08:00').toISOString(),
        endTime: new Date('2026-11-20T09:30').toISOString(),
        rooms: [
          {
            roomLab: 'Phòng 201',
            maxSeats: 24,
            proctorUserId: 'proctor-1',
            examinerUserId: 'examiner-1',
          },
          {
            roomLab: 'Phòng 202',
            maxSeats: 24,
            proctorUserId: 'proctor-2',
            examinerUserId: 'examiner-2',
          },
        ],
      }),
    )
    expect(createShift).not.toHaveBeenCalled()
  })

  it('creates multiple shifts in one submission and supports copying rooms/staff from Ca 1', async () => {
    renderCoursePage()

    await openCreateDialog()
    await selectCourse()
    goToStep2()
    await waitFor(() => expect(screen.getByRole('button', { name: /Giám thị phòng 1/ })).toBeEnabled())

    // Điền Ca 1
    fireEvent.change(screen.getByLabelText(/Tên ca/), { target: { value: 'Ca 1' } })
    fireEvent.change(screen.getByLabelText(/Bắt đầu/), { target: { value: '2026-11-20T08:00' } })
    fireEvent.change(screen.getByLabelText(/Kết thúc/), { target: { value: '2026-11-20T09:00' } })
    await chooseDropdownOption('Phòng thi', /Lab 402/)
    await chooseDropdownOption(/Giám thị phòng 1/, /Nguyễn Giám thị/)
    await chooseDropdownOption(/Giám khảo phòng 1/, /Nguyễn Giám khảo/)

    // Thêm Ca 2 (tự nối giờ sau Ca 1 + 30 phút) và copy phòng/nhân sự từ Ca 1
    fireEvent.click(screen.getByRole('button', { name: 'Thêm ca' }))
    expect(screen.getByLabelText(/Tên ca/)).toHaveValue('Ca 2')
    expect(screen.getByLabelText(/Bắt đầu/)).toHaveValue('2026-11-20T09:30')
    expect(screen.getByLabelText(/Kết thúc/)).toHaveValue('2026-11-20T10:30')

    fireEvent.click(screen.getByRole('button', { name: /Dùng lại từ Ca 1/i }))
    expect(screen.getByRole('button', { name: 'Phòng thi' })).toHaveTextContent('Lab 402')

    await goToStep3AndSubmit()

    await waitFor(() => expect(createShift).toHaveBeenCalledTimes(2))
    expect(createShift).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        ...DEFAULT_SHIFT_KIOSK_POLICY,
        shiftName: 'Ca 1',
        roomLab: 'Lab 402',
        startTime: new Date('2026-11-20T08:00').toISOString(),
        endTime: new Date('2026-11-20T09:00').toISOString(),
      }),
    )
    expect(createShift).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        shiftName: 'Ca 2',
        roomLab: 'Lab 402',
        startTime: new Date('2026-11-20T09:30').toISOString(),
        endTime: new Date('2026-11-20T10:30').toISOString(),
      }),
    )
  })

  it('previews Excel candidates, recommends rooms by Excel count, commits and auto-allocates on submit', async () => {
    previewCandidateImport.mockResolvedValueOnce({
      sessionId: 'session-1',
      examAttemptType: 'FE',
      mode: 'REPLACE',
      totalRows: 20,
      validCount: 20,
      invalidCount: 0,
      duplicateCount: 0,
      canCommit: true,
      existingCandidateCount: 0,
      projectedTotalCandidates: 20,
      maxStudentsPerRoom: 24,
      recommendedTotalRooms: 1,
      issues: [],
      rows: [],
    })
    commitCandidateImport.mockResolvedValueOnce({
      sessionId: 'session-1',
      examAttemptType: 'FE',
      mode: 'REPLACE',
      importedCount: 20,
      totalCandidateCount: 20,
      recommendedTotalRooms: 1,
      importedAt: '2026-11-20T07:00:00Z',
    })
    autoAllocateStudents.mockResolvedValueOnce({
      sessionId: 'session-1',
      dryRun: false,
      totalEligibleStudents: 20,
      previouslyAllocatedCount: 0,
      newlyAllocatedCount: 20,
      shiftGroups: [
        {
          startTime: '2026-11-20T08:00:00Z',
          endTime: '2026-11-20T09:00:00Z',
          isFinalBalancedShift: true,
          totalAssignedInGroup: 20,
          rooms: [
            {
              shiftId: 'shift-1',
              roomLab: 'Lab 402',
              maxSeats: 20,
              assignedBefore: 0,
              assignedNow: 20,
              totalAfter: 20,
            },
          ],
        },
      ],
    })

    renderCoursePage()

    await openCreateDialog()
    await selectCourse()

    const excelFile = new File(['student_code\nSE190001'], 'candidates.xlsx', {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    })
    const fileInput = screen.getByLabelText('Chọn tệp Excel danh sách thí sinh')
    fireEvent.change(fileInput, { target: { files: [excelFile] } })

    await waitFor(() =>
      expect(previewCandidateImport).toHaveBeenCalledWith('session-1', excelFile, 'REPLACE'),
    )
    expect(await screen.findByText(/Hợp lệ: 20 thí sinh/)).toBeInTheDocument()

    goToStep2()
    await waitFor(() => expect(screen.getByRole('button', { name: /Giám thị phòng 1/ })).toBeEnabled())
    fireEvent.change(screen.getByLabelText(/Bắt đầu/), { target: { value: '2026-11-20T08:00' } })
    fireEvent.change(screen.getByLabelText(/Kết thúc/), { target: { value: '2026-11-20T09:00' } })
    fireEvent.change(screen.getByLabelText(/Tên phòng/), { target: { value: 'Lab 402' } })
    await chooseDropdownOption(/Giám thị phòng 1/, /Nguyễn Giám thị/)
    await chooseDropdownOption(/Giám khảo phòng 1/, /Nguyễn Giám khảo/)

    await goToStep3AndSubmit()

    await waitFor(() =>
      expect(commitCandidateImport).toHaveBeenCalledWith('session-1', excelFile, 'REPLACE'),
    )
    await waitFor(() =>
      expect(autoAllocateStudents).toHaveBeenCalledWith('session-1', {
        shiftIds: ['shift-1'],
        assignHandedOverExamSets: true,
        dryRun: false,
      }),
    )
    expect(await screen.findByText(/chia ngẫu nhiên 20 thí sinh/)).toBeInTheDocument()
  })

  it('allows toggling assignHandedOverExamSets off on Step 3 and keeps Tạo ca thi as single entry point', async () => {
    const previewCandidateImport = vi.mocked(officialExamService.previewCandidateImport)
    const commitCandidateImport = vi.mocked(officialExamService.commitCandidateImport)
    const autoAllocateStudents = vi.mocked(officialExamService.autoAllocateStudents)

    previewCandidateImport.mockResolvedValue({
      sessionId: 'session-1',
      examAttemptType: 'FE',
      mode: 'REPLACE',
      totalRows: 10,
      validCount: 10,
      invalidCount: 0,
      duplicateCount: 0,
      canCommit: true,
      existingCandidateCount: 0,
      projectedTotalCandidates: 10,
      maxStudentsPerRoom: 24,
      recommendedTotalRooms: 1,
      issues: [],
      rows: [],
    })
    commitCandidateImport.mockResolvedValue({
      sessionId: 'session-1',
      examAttemptType: 'FE',
      mode: 'REPLACE',
      importedCount: 10,
      totalCandidateCount: 10,
      recommendedTotalRooms: 1,
      importedAt: '2026-11-20T07:00:00Z',
    })
    autoAllocateStudents.mockResolvedValue({
      sessionId: 'session-1',
      dryRun: false,
      totalEligibleStudents: 10,
      previouslyAllocatedCount: 0,
      newlyAllocatedCount: 10,
      shiftGroups: [],
    })

    renderCoursePage()

    await waitFor(() => expect(screen.getByRole('button', { name: 'Tạo đợt thi' })).toBeInTheDocument())
    expect(screen.queryByRole('button', { name: /Khởi tạo đợt thi/i })).not.toBeInTheDocument()

    await openCreateDialog()
    await selectCourse()

    const excelFile = new File(['student_code\nSE190001'], 'candidates.xlsx', {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    })
    fireEvent.change(screen.getByLabelText('Chọn tệp Excel danh sách thí sinh'), {
      target: { files: [excelFile] },
    })
    expect(await screen.findByText(/Hợp lệ: 10 thí sinh/)).toBeInTheDocument()

    goToStep2()
    await waitFor(() => expect(screen.getByRole('button', { name: /Giám thị phòng 1/ })).toBeEnabled())
    fireEvent.change(screen.getByLabelText(/Bắt đầu/), { target: { value: '2026-11-20T08:00' } })
    fireEvent.change(screen.getByLabelText(/Kết thúc/), { target: { value: '2026-11-20T09:00' } })
    fireEvent.change(screen.getByLabelText(/Tên phòng/), { target: { value: 'Lab 402' } })
    await chooseDropdownOption(/Giám thị phòng 1/, /Nguyễn Giám thị/)
    await chooseDropdownOption(/Giám khảo phòng 1/, /Nguyễn Giám khảo/)

    const dialog = screen.getByRole('dialog', { name: dialogName })
    fireEvent.click(within(dialog).getByRole('button', { name: /Tiếp tục: Xem lại/i }))
    const assignSetsToggle = within(dialog).getByRole('checkbox', {
      name: /Phát bộ đề đã bàn giao ngay khi chia phòng/i,
    })
    expect(assignSetsToggle).toBeChecked()
    fireEvent.click(assignSetsToggle)
    expect(assignSetsToggle).not.toBeChecked()

    fireEvent.click(within(dialog).getByRole('button', { name: actionName }))

    await waitFor(() =>
      expect(autoAllocateStudents).toHaveBeenCalledWith('session-1', {
        shiftIds: ['shift-1'],
        assignHandedOverExamSets: false,
        dryRun: false,
      }),
    )
  })

  it('creates shift and allocates students with assignHandedOverExamSets=false (zero red error) when handedOverExamSetCount is 0', async () => {
    const getEligibleCoursesMock = vi.fn().mockResolvedValue([
      {
        courseId: 'course-1',
        courseCode: 'PRN231',
        courseName: offering.courseName,
        semesterId: 'semester-1',
        semesterCode: 'FA26',
        activeClassCount: 1,
        eligibleStudentCount: 3,
        maxStudentsPerRoom: 24,
        recommendedRoomCount: 1,
        activeExamStructureId: 'structure-1',
        activeExamStructureName: 'Official',
        handedOverExamSetCount: 0,
        hasFollowUp: false,
        maxFollowUpQuestions: 0,
        existingSessionId: 'session-1',
        existingSessionTitle: existingSession.title,
        existingSessionStatus: 'SCHEDULED',
        feSession: null,
        reSession: null,
      },
    ])
    const serviceRecord = officialExamService as unknown as Record<string, unknown>
    const previousGetEligibleCourses = serviceRecord.getEligibleCourses
    serviceRecord.getEligibleCourses = getEligibleCoursesMock

    try {
      previewCandidateImport.mockResolvedValueOnce({
        sessionId: 'session-1',
        examAttemptType: 'FE',
        mode: 'REPLACE',
        totalRows: 3,
        validCount: 3,
        invalidCount: 0,
        duplicateCount: 0,
        canCommit: true,
        existingCandidateCount: 0,
        projectedTotalCandidates: 3,
        maxStudentsPerRoom: 24,
        recommendedTotalRooms: 1,
        issues: [],
        rows: [],
      })
      commitCandidateImport.mockResolvedValueOnce({
        sessionId: 'session-1',
        examAttemptType: 'FE',
        mode: 'REPLACE',
        importedCount: 3,
        totalCandidateCount: 3,
        recommendedTotalRooms: 1,
        importedAt: '2026-11-20T07:00:00Z',
      })
      autoAllocateStudents.mockResolvedValueOnce({
        sessionId: 'session-1',
        dryRun: false,
        totalEligibleStudents: 3,
        previouslyAllocatedCount: 0,
        newlyAllocatedCount: 3,
        shiftGroups: [
          {
            startTime: '2026-11-20T08:00:00Z',
            endTime: '2026-11-20T09:00:00Z',
            isFinalBalancedShift: true,
            totalAssignedInGroup: 3,
            rooms: [
              {
                shiftId: 'shift-1',
                roomLab: 'Phòng 101',
                maxSeats: 3,
                assignedBefore: 0,
                assignedNow: 3,
                totalAfter: 3,
              },
            ],
          },
        ],
      })

      renderCoursePage()

      await openCreateDialog()
      await selectCourse()

      const csvFile = new File(['student_code\nSE190001\nSE190002\nSE190003'], 'dssv_test_3_sv.csv', {
        type: 'text/csv',
      })
      fireEvent.change(screen.getByLabelText('Chọn tệp Excel danh sách thí sinh'), {
        target: { files: [csvFile] },
      })
      expect(await screen.findByText(/Hợp lệ: 3 thí sinh/)).toBeInTheDocument()

      goToStep2()
      await waitFor(() => expect(screen.getByRole('button', { name: /Giám thị phòng 1/ })).toBeEnabled())
      fireEvent.change(screen.getByLabelText(/Bắt đầu/), { target: { value: '2026-11-20T08:00' } })
      fireEvent.change(screen.getByLabelText(/Kết thúc/), { target: { value: '2026-11-20T09:00' } })
      fireEvent.change(screen.getByLabelText(/Tên phòng/), { target: { value: 'Phòng 101' } })
      await chooseDropdownOption(/Giám thị phòng 1/, /Nguyễn Giám thị/)
      await chooseDropdownOption(/Giám khảo phòng 1/, /Nguyễn Giám khảo/)

      const dialog = screen.getByRole('dialog', { name: dialogName })
      fireEvent.click(within(dialog).getByRole('button', { name: /Tiếp tục: Xem lại/i }))

      expect(
        within(dialog).getByText(/Đã bàn giao 0 bộ đề\. Dự kiến cần 3 bộ cho đợt thi\./),
      ).toBeInTheDocument()
      expect(within(dialog).getByRole('button', { name: /Yêu cầu TBM làm đề/i })).toBeInTheDocument()
      expect(
        within(dialog).queryByRole('checkbox', {
          name: /Phát bộ đề đã bàn giao ngay khi chia phòng/i,
        }),
      ).not.toBeInTheDocument()
      expect(
        within(dialog).getByText(/Tự chia phòng · Phát đề sau khi Trưởng Bộ môn bàn giao/),
      ).toBeInTheDocument()
      expect(within(dialog).queryByRole('alert')).not.toBeInTheDocument()

      fireEvent.click(within(dialog).getByRole('button', { name: actionName }))

      await waitFor(() =>
        expect(autoAllocateStudents).toHaveBeenCalledWith('session-1', {
          shiftIds: ['shift-1'],
          assignHandedOverExamSets: false,
          dryRun: false,
        }),
      )
      expect(await screen.findByText(/chia ngẫu nhiên 3 thí sinh/)).toBeInTheDocument()
      expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    } finally {
      if (previousGetEligibleCourses === undefined) {
        delete serviceRecord.getEligibleCourses
      } else {
        serviceRecord.getEligibleCourses = previousGetEligibleCourses
      }
    }
  })

  it('skips already-created shifts on retry after a partial failure so Ca 1 is never duplicated', async () => {
    createShift
      .mockResolvedValueOnce({
        id: 'shift-ca1',
        sessionId: 'session-1',
        shiftName: 'Ca 1',
        roomLab: 'Lab 402',
        startTime: '2026-11-20T08:00:00Z',
        endTime: '2026-11-20T09:00:00Z',
        proctorUserId: 'proctor-1',
        examinerUserId: 'examiner-1',
        examinerName: 'Examiner',
        proctorName: 'Proctor',
        status: 'SCHEDULED',
      })
      .mockRejectedValueOnce({ status: 422, detail: 'Giám thị ở Ca 2 đang bị khóa.' })
      .mockResolvedValueOnce({
        id: 'shift-ca2',
        sessionId: 'session-1',
        shiftName: 'Ca 2',
        roomLab: 'Lab 402',
        startTime: '2026-11-20T09:15:00Z',
        endTime: '2026-11-20T10:15:00Z',
        proctorUserId: 'proctor-1',
        examinerUserId: 'examiner-1',
        examinerName: 'Examiner',
        proctorName: 'Proctor',
        status: 'SCHEDULED',
      })

    renderCoursePage()

    await openCreateDialog()
    await selectCourse()
    goToStep2()
    await waitFor(() => expect(screen.getByRole('button', { name: /Giám thị phòng 1/ })).toBeEnabled())

    fireEvent.change(screen.getByLabelText(/Tên ca/), { target: { value: 'Ca 1' } })
    fireEvent.change(screen.getByLabelText(/Bắt đầu/), { target: { value: '2026-11-20T08:00' } })
    fireEvent.change(screen.getByLabelText(/Kết thúc/), { target: { value: '2026-11-20T09:00' } })
    fireEvent.change(screen.getByLabelText(/Tên phòng/), { target: { value: 'Lab 402' } })
    await chooseDropdownOption(/Giám thị phòng 1/, /Nguyễn Giám thị/)
    await chooseDropdownOption(/Giám khảo phòng 1/, /Nguyễn Giám khảo/)

    fireEvent.click(screen.getByRole('button', { name: 'Thêm ca' }))
    fireEvent.click(screen.getByRole('button', { name: /Dùng lại từ Ca 1/i }))

    const dialog = screen.getByRole('dialog', { name: dialogName })
    fireEvent.click(within(dialog).getByRole('button', { name: /Tiếp tục: Xem lại/i }))
    const submitBtn = () => within(dialog).getByRole('button', { name: actionName })

    const toastErrorSpy = vi.spyOn(toast, 'error')
    try {
      // Lần 1: Ca 1 thành công, Ca 2 lỗi -> chỉ hiện lỗi trong form, không bắn toast trùng góc phải
      fireEvent.click(submitBtn())
      await waitFor(() => expect(createShift).toHaveBeenCalledTimes(2))
      expect(await within(dialog).findByRole('alert')).toHaveTextContent(
        'Giám thị ở Ca 2 đang bị khóa.',
      )
      expect(toastErrorSpy).not.toHaveBeenCalled()

      // Lần 2: Retry — chỉ tạo Ca 2, tuyệt đối không gọi lại Ca 1
      fireEvent.click(submitBtn())
      await waitFor(() => expect(createShift).toHaveBeenCalledTimes(3))
      expect(createShift).toHaveBeenNthCalledWith(3, expect.objectContaining({ shiftName: 'Ca 2' }))
    } finally {
      toastErrorSpy.mockRestore()
    }
  })

  it('auto-fills distinct proctor and examiner across multiple rooms in Step 2 via 1-click button while excluding department heads', async () => {
    getCourseLecturers.mockRejectedValue({ status: 403, detail: 'FORBIDDEN' })
    getShiftStaffCandidates.mockResolvedValue({
      proctors: [
        { userId: 'proctor-1', fullName: 'Giám thị 1', detail: 'gt1@fe.edu.vn' },
        { userId: 'proctor-2', fullName: 'Giám thị 2', detail: 'gt2@fe.edu.vn' },
        { userId: 'head-1', fullName: 'Trưởng BM SE', detail: 'head@fe.edu.vn' },
      ],
      examiners: [
        { userId: 'examiner-1', fullName: 'Giám khảo 1', detail: 'gk1@fe.edu.vn' },
        { userId: 'examiner-2', fullName: 'Giám khảo 2', detail: 'gk2@fe.edu.vn' },
        { userId: 'head-1', fullName: 'Trưởng BM SE', detail: 'head@fe.edu.vn' },
      ],
      departmentHeadIds: ['head-1'],
    })

    renderCoursePage()

    await openCreateDialog()
    await selectCourse()

    goToStep2()
    const dialog = screen.getByRole('dialog', { name: dialogName })
    const fields = within(dialog)
    fireEvent.click(fields.getByRole('button', { name: /Thêm phòng/i }))
    await waitFor(() => {
      expect(fields.getAllByRole('button', { name: /^Giám thị phòng/ })).toHaveLength(2)
      expect(fields.getAllByRole('button', { name: /^Giám khảo phòng/ })).toHaveLength(2)
    })

    const autoFill = fields.getByRole('button', { name: /Tự điền nhanh Giám thị & Giám khảo/i })
    await waitFor(() => expect(autoFill).toBeEnabled())
    fireEvent.click(autoFill)

    await waitFor(() => {
      const proctorSelects = fields.getAllByRole('button', { name: /^Giám thị phòng/ })
      const examinerSelects = fields.getAllByRole('button', { name: /^Giám khảo phòng/ })

      expect(proctorSelects).toHaveLength(2)
      expect(proctorSelects[0]).toHaveTextContent('Giám thị 1')
      expect(proctorSelects[1]).toHaveTextContent('Giám thị 2')
      expect(examinerSelects[0]).toHaveTextContent('Giám khảo 1')
      expect(examinerSelects[1]).toHaveTextContent('Giám khảo 2')
      expect(proctorSelects[0].textContent).not.toContain('Trưởng BM SE')
      expect(examinerSelects[0].textContent).not.toContain('Trưởng BM SE')
    })
  })

  it('ignores stale candidate preview results when the user removes the file or switches courses mid-request', async () => {
    let resolveSlowPreview!: (value: Awaited<ReturnType<typeof officialExamService.previewCandidateImport>>) => void
    previewCandidateImport.mockReturnValueOnce(
      new Promise((resolve) => {
        resolveSlowPreview = resolve
      }),
    )

    renderCoursePage()

    await openCreateDialog()
    await selectCourse()

    const excelFile = new File(['student_code\nSE190001'], 'slow-candidates.xlsx', {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    })
    fireEvent.change(screen.getByLabelText('Chọn tệp Excel danh sách thí sinh'), {
      target: { files: [excelFile] },
    })

    await waitFor(() => expect(previewCandidateImport).toHaveBeenCalledTimes(1))

    // Remove the file while the preview request is still in-flight
    fireEvent.click(screen.getByRole('button', { name: 'Gỡ tệp' }))

    // Now resolve the stale preview response -> must be ignored by epoch guard
    resolveSlowPreview({
      sessionId: 'session-1',
      examAttemptType: 'FE',
      mode: 'REPLACE',
      totalRows: 25,
      validCount: 25,
      invalidCount: 0,
      duplicateCount: 0,
      canCommit: true,
      existingCandidateCount: 0,
      projectedTotalCandidates: 25,
      maxStudentsPerRoom: 24,
      recommendedTotalRooms: 2,
      issues: [],
      rows: [],
    })

    await waitFor(() => {
      expect(screen.queryByText(/Hợp lệ: 25 thí sinh/)).not.toBeInTheDocument()
      expect(screen.queryByText('slow-candidates.xlsx')).not.toBeInTheDocument()
    })
  })

  it('defaults to the current semester filter, shows quick fallback to all semesters when empty, and respects ?semester=', async () => {
    const pastSemester = {
      id: 'semester-su26',
      code: 'SU26',
      name: 'Summer 2026',
      startDate: '2026-05-01',
      endDate: '2026-08-31',
      isActive: false,
    }
    const oldSession = {
      ...existingSession,
      id: 'session-old',
      semesterId: 'semester-su26',
      title: 'SWP391 · Summer 2026 · Thi thật',
      examDate: '2026-08-15',
    }
    listSemesters.mockResolvedValue([pastSemester, semester])
    getSessions.mockResolvedValue([oldSession])

    const { unmount } = render(
      <MemoryRouter>
        <ExaminationOfficerExamManagementPage />
      </MemoryRouter>,
    )

    expect(await screen.findByText(/Chưa có đợt thi trong kỳ FA26/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Lọc theo học kỳ' }))
    const closedSemesterOption = await screen.findByRole('option', {
      name: 'SU26 · Summer 2026 (Đã đóng)',
    })
    fireEvent.click(closedSemesterOption)
    expect(await screen.findByText('SWP391 · Summer 2026 · Thi thật')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Lọc theo học kỳ' }))
    fireEvent.click(await screen.findByRole('option', { name: 'Tất cả học kỳ' }))
    expect(await screen.findByText('SWP391 · Summer 2026 · Thi thật')).toBeInTheDocument()
    unmount()

    render(
      <MemoryRouter initialEntries={['/?semester=SU26&course=course-1']}>
        <ExaminationOfficerExamManagementPage />
      </MemoryRouter>,
    )
    expect(await screen.findByText('SWP391 · Summer 2026 · Thi thật')).toBeInTheDocument()
  })

  it('supports adding candidates manually inside CreateSingleShiftDialog and auto-allocates after shift creation', async () => {
    const warnSpy = vi.spyOn(toast, 'warning').mockImplementation(() => '')
    searchStudents.mockResolvedValue([
      {
        studentId: 'stu-manual-1',
        studentCode: 'SE180111',
        fullName: 'Nguyễn Minh A',
        email: 'se180111@fpt.edu.vn',
        isAlreadyCandidate: false,
        isEnrolledInCourse: true,
      },
    ])
    addSessionCandidates.mockResolvedValue({
      sessionId: 'session-1',
      examAttemptType: 'FE',
      addedCount: 2,
      addedStudentCodes: ['SE180111', 'SE180222'],
      alreadyExistsStudentCodes: [],
      notFoundStudentCodes: ['SE999999'],
      totalCandidateCount: 2,
      recommendedTotalRooms: 1,
      addedAt: '2026-12-12T08:00:00Z',
    })
    autoAllocateStudents.mockResolvedValue({
      sessionId: 'session-1',
      dryRun: false,
      totalEligibleStudents: 2,
      previouslyAllocatedCount: 0,
      newlyAllocatedCount: 2,
      shiftGroups: [
        {
          startTime: '2026-11-20T08:00:00Z',
          endTime: '2026-11-20T09:30:00Z',
          isFinalBalancedShift: true,
          totalAssignedInGroup: 2,
          rooms: [
            {
              shiftId: 'shift-1',
              roomLab: 'Phòng 101',
              maxSeats: 24,
              assignedBefore: 0,
              assignedNow: 2,
              totalAfter: 2,
            },
          ],
        },
      ],
    })

    renderCoursePage()

    await openCreateDialog()
    await selectCourse()

    const dialog = within(screen.getByRole('dialog', { name: dialogName }))
    fireEvent.click(dialog.getByRole('tab', { name: /Thêm thủ công/i }))
    expect(await dialog.findByText('SE180111')).toBeInTheDocument()

    const checkboxes = dialog.getAllByRole('checkbox')
    fireEvent.click(checkboxes[0])
    fireEvent.change(dialog.getByLabelText('Nhập nhanh MSSV khi tạo ca thi'), {
      target: { value: 'SE180222, SE999999' },
    })
    expect(dialog.getByText(/Đã chọn thủ công 3 thí sinh/i)).toBeInTheDocument()

    goToStep2()
    await goToStep3AndSubmit()

    await waitFor(() =>
      expect(addSessionCandidates).toHaveBeenCalledWith('session-1', {
        studentIds: ['stu-manual-1'],
        studentCodes: ['SE180222', 'SE999999'],
      }),
    )
    expect(createShift).toHaveBeenCalledTimes(1)
    expect(autoAllocateStudents).toHaveBeenCalledWith('session-1', {
      shiftIds: ['shift-1'],
      assignHandedOverExamSets: true,
      dryRun: false,
    })
    expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('SE999999'))
    warnSpy.mockRestore()
  })

  it('isolates modal semester offerings from the main course grid and keeps lockedCourseId when switching semesters inside the modal', async () => {
    const otherSemester = {
      id: 'semester-2',
      code: 'SU26',
      name: 'Summer 2026',
      startDate: '2026-05-01',
      endDate: '2026-12-31',
      isActive: true,
    }
    const su26Offering = {
      ...offering,
      courseOfferingId: 'offering-su26',
      courseId: 'course-other',
      courseCode: 'SWT301',
      courseName: 'Software Testing',
    }
    listSemesters.mockResolvedValue([semester, otherSemester])
    listSemesterCourseOfferings.mockImplementation(async (semesterId) =>
      semesterId === 'semester-2' ? [su26Offering] : [offering],
    )

    renderCoursePage()

    await openCreateDialog()
    await selectCourse()

    const dialog = within(screen.getByRole('dialog', { name: dialogName }))
    fireEvent.click(dialog.getByLabelText(/Học kỳ/))
    fireEvent.click(await dialog.findByRole('option', { name: /Summer 2026 · SU26/ }))

    // Locked course stays preserved without redundant #exam-course select and shows warning because SU26 does not offer PRN231
    await waitFor(() =>
      expect(
        dialog.getByText(/Môn học này chưa có lớp\/đợt mở trong học kỳ đang chọn/i),
      ).toBeInTheDocument(),
    )
    expect(dialog.queryByLabelText(/Môn thi trong học kỳ/)).not.toBeInTheDocument()
    expect(dialog.getByRole('button', { name: /Tiếp tục: Cấu hình ca & phòng/i })).toBeDisabled()

    // Closing the modal preserves the original course scope.
    fireEvent.click(dialog.getByRole('button', { name: 'Hủy' }))
    await waitFor(() => expect(screen.queryByRole('dialog', { name: dialogName })).not.toBeInTheDocument())
    expect(screen.getByPlaceholderText(/Tìm đợt thi hoặc phòng thi của PRN231/)).toBeInTheDocument()
    expect(screen.queryByText('SWT301')).not.toBeInTheDocument()
  })

  it('fails fast before creating shifts when 100% of manual MSSVs are not found and blocks batches exceeding 200 students', async () => {
    searchStudents.mockResolvedValue([])
    addSessionCandidates.mockResolvedValue({
      sessionId: 'session-1',
      examAttemptType: 'FE',
      addedCount: 0,
      addedStudentCodes: [],
      alreadyExistsStudentCodes: [],
      notFoundStudentCodes: ['SE999999'],
      totalCandidateCount: 0,
      recommendedTotalRooms: 0,
      addedAt: '2026-12-12T08:00:00Z',
    })

    renderCoursePage()

    await openCreateDialog()
    await selectCourse()

    const dialog = within(screen.getByRole('dialog', { name: dialogName }))
    fireEvent.click(dialog.getByRole('tab', { name: /Thêm thủ công/i }))

    // > 200 MSSVs blocks Step 1 progression immediately
    const overLimitCodes = Array.from({ length: 201 }, (_, i) => `SE${180001 + i}`).join(', ')
    fireEvent.change(dialog.getByLabelText('Nhập nhanh MSSV khi tạo ca thi'), {
      target: { value: overLimitCodes },
    })
    expect(dialog.getByText(/vượt tối đa 200 SV/i)).toBeInTheDocument()
    expect(dialog.getByRole('button', { name: /Tiếp tục: Cấu hình ca & phòng/i })).toBeDisabled()

    // Single invalid MSSV -> fails fast before createShift / autoAllocateStudents
    fireEvent.change(dialog.getByLabelText('Nhập nhanh MSSV khi tạo ca thi'), {
      target: { value: 'SE999999' },
    })
    goToStep2()
    await goToStep3AndSubmit()

    expect(
      await dialog.findByText(/Không tìm thấy sinh viên hợp lệ trong danh sách MSSV đã nhập/i),
    ).toBeInTheDocument()
    expect(addSessionCandidates).toHaveBeenCalledTimes(1)
    expect(createShift).not.toHaveBeenCalled()
    expect(autoAllocateStudents).not.toHaveBeenCalled()
  })

  it('keeps manual candidate commit idempotent on retry and resets manual selections when cancelling the dialog', async () => {
    searchStudents.mockResolvedValue([])
    addSessionCandidates.mockResolvedValue({
      sessionId: 'session-1',
      examAttemptType: 'FE',
      addedCount: 1,
      addedStudentCodes: ['SE180777'],
      alreadyExistsStudentCodes: [],
      notFoundStudentCodes: [],
      totalCandidateCount: 1,
      recommendedTotalRooms: 1,
      addedAt: '2026-12-12T08:00:00Z',
    })
    autoAllocateStudents.mockResolvedValue({
      sessionId: 'session-1',
      dryRun: false,
      totalEligibleStudents: 1,
      previouslyAllocatedCount: 0,
      newlyAllocatedCount: 1,
      shiftGroups: [],
    })
    createShift.mockRejectedValueOnce(new Error('Tạm mất kết nối máy chủ'))

    renderCoursePage()

    await openCreateDialog()
    await selectCourse()

    // Cancel clears manual selection so it does not leak into a reopened dialog
    let dialog = within(screen.getByRole('dialog', { name: dialogName }))
    fireEvent.click(dialog.getByRole('tab', { name: /Thêm thủ công/i }))
    fireEvent.change(dialog.getByLabelText('Nhập nhanh MSSV khi tạo ca thi'), {
      target: { value: 'SE180888' },
    })
    fireEvent.click(dialog.getByRole('button', { name: 'Hủy' }))
    await waitFor(() => expect(screen.queryByRole('dialog', { name: dialogName })).not.toBeInTheDocument())

    await openCreateDialog()
    await selectCourse()
    dialog = within(screen.getByRole('dialog', { name: dialogName }))
    fireEvent.click(dialog.getByRole('tab', { name: /Thêm thủ công/i }))
    expect(dialog.getByLabelText('Nhập nhanh MSSV khi tạo ca thi')).toHaveValue('')

    // Enter SE180777, fail createShift on attempt 1, retry -> addSessionCandidates called ONLY once
    fireEvent.change(dialog.getByLabelText('Nhập nhanh MSSV khi tạo ca thi'), {
      target: { value: 'SE180777' },
    })
    goToStep2()
    await goToStep3AndSubmit()
    expect(await dialog.findByText(/Tạm mất kết nối máy chủ/i)).toBeInTheDocument()
    expect(addSessionCandidates).toHaveBeenCalledTimes(1)

    fireEvent.click(dialog.getByRole('button', { name: actionName }))
    await waitFor(() => expect(autoAllocateStudents).toHaveBeenCalledTimes(1))
    expect(addSessionCandidates).toHaveBeenCalledTimes(1)
  })

  it('ignores stale slow modal semester offerings when switching back to FA26 and never hangs isLoadingOfferings after closing', async () => {
    const otherSemester = {
      id: 'semester-2',
      code: 'SU26',
      name: 'Summer 2026',
      startDate: '2026-05-01',
      endDate: '2026-12-31',
      isActive: true,
    }
    let resolveSlowSu26!: (value: (typeof offering)[]) => void
    listSemesters.mockResolvedValue([semester, otherSemester])
    listSemesterCourseOfferings.mockImplementation((semesterId) => {
      if (semesterId === 'semester-2') {
        return new Promise((resolve) => {
          resolveSlowSu26 = resolve
        })
      }
      return Promise.resolve([offering])
    })

    renderCoursePage()

    await openCreateDialog()
    await selectCourse()

    const dialog = within(screen.getByRole('dialog', { name: dialogName }))
    fireEvent.click(dialog.getByLabelText(/Học kỳ/))
    fireEvent.click(await dialog.findByRole('option', { name: /Summer 2026 · SU26/ }))
    // Switch right back to FA26 while SU26 request is still in-flight
    fireEvent.click(dialog.getByLabelText(/Học kỳ/))
    fireEvent.click(await dialog.findByRole('option', { name: /Fall 2026 · FA26/ }))

    // Now resolve the stale SU26 response -> must NOT overwrite FA26 offerings or clear staff
    resolveSlowSu26([
      {
        ...offering,
        courseOfferingId: 'offering-su26',
        courseId: 'course-other',
        courseCode: 'SWT301',
        courseName: 'Software Testing',
      },
    ])

    await waitFor(() =>
      expect(dialog.queryByText(/Đang tải danh sách môn/i)).not.toBeInTheDocument(),
    )
    expect(dialog.getByText(/Danh sách thí sinh dự thi/i)).toBeInTheDocument()
    expect(dialog.queryByLabelText(/Môn thi trong học kỳ/)).not.toBeInTheDocument()
    goToStep2()
    await waitFor(() => expect(screen.getByRole('button', { name: /Giám thị phòng 1/ })).toBeEnabled())

    // Cancel while a second slow request is in-flight -> reopening must NOT stick on loading
    fireEvent.click(dialog.getByRole('button', { name: /Quay lại/i }))
    fireEvent.click(dialog.getByLabelText(/Học kỳ/))
    fireEvent.click(await dialog.findByRole('option', { name: /Summer 2026 · SU26/ }))
    fireEvent.click(dialog.getByRole('button', { name: 'Hủy' }))
    await waitFor(() => expect(screen.queryByRole('dialog', { name: dialogName })).not.toBeInTheDocument())

    await openCreateDialog()
    const reopened = within(screen.getByRole('dialog', { name: dialogName }))
    await waitFor(() =>
      expect(reopened.getByText(/Danh sách thí sinh dự thi/i)).toBeInTheDocument(),
    )
    expect(reopened.queryByText(/Đang tải danh sách môn/i)).not.toBeInTheDocument()
  })

  it('pauses on Step 3 review without auto-submitting when clicking Tiếp tục: Xem lại in Step 2', async () => {
    renderCoursePage()

    await openCreateDialog()
    await selectCourse()
    goToStep2()
    await waitFor(() => expect(screen.getByRole('button', { name: /Giám thị phòng 1/ })).toBeEnabled())

    const dialog = screen.getByRole('dialog', { name: dialogName })
    fireEvent.change(screen.getByLabelText(/Tên ca/), { target: { value: 'Ca 1' } })
    fireEvent.change(screen.getByLabelText(/Tên phòng/), { target: { value: 'Phòng 101' } })
    fireEvent.change(screen.getByLabelText(/Bắt đầu/), { target: { value: '2026-11-20T08:00' } })
    fireEvent.change(screen.getByLabelText(/Kết thúc/), { target: { value: '2026-11-20T09:00' } })
    await chooseDropdownOption(/Giám thị phòng 1/, /Nguyễn Giám thị/)
    await chooseDropdownOption(/Giám khảo phòng 1/, /Nguyễn Giám khảo/)

    // Bấm Tiếp tục: Xem lại ở Bước 2 -> phải dừng lại ở Bước 3, KHÔNG tự gọi createShift
    const reviewButton = within(dialog).getByRole('button', { name: /Tiếp tục: Xem lại/i })
    fireEvent.click(reviewButton)

    expect(await within(dialog).findByText(/Xác nhận thông tin trước khi tạo/i)).toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: actionName })).toBeInTheDocument()
    expect(createShift).not.toHaveBeenCalled()
    expect(batchOpenShifts).not.toHaveBeenCalled()
  })

  it('exposes a contextual add-shift entry for an existing attempt', async () => {
    renderCoursePage()

    const addShiftLink = await screen.findByRole('link', { name: /Thêm ca\/phòng/i })
    expect(addShiftLink).toHaveAttribute(
      'href',
      '/examination-officer/exams/session-1?course=course-1&step=2',
    )
  })

  it('hides and deletes a provisional Excel preview session when the user cancels Step 1 without creating', async () => {
    getSessions.mockResolvedValue([])
    const provisionalSession = {
      ...existingSession,
      id: 'session-provisional-1',
      title: 'PRN231 · FA26 · Thi thật 2026-10-01',
    }
    createSession.mockResolvedValueOnce(provisionalSession)
    previewCandidateImport.mockResolvedValueOnce({
      sessionId: provisionalSession.id,
      examAttemptType: 'FE',
      mode: 'REPLACE',
      totalRows: 2,
      validCount: 2,
      invalidCount: 0,
      duplicateCount: 0,
      canCommit: true,
      existingCandidateCount: 0,
      projectedTotalCandidates: 2,
      maxStudentsPerRoom: 24,
      recommendedTotalRooms: 1,
      issues: [],
      rows: [],
    })

    renderCoursePage()

    await openCreateDialog()
    await selectCourse()

    const dialog = within(screen.getByRole('dialog', { name: dialogName }))
    const excelFile = new File(['student_code\nSE180001\nSE180002'], 'roster.csv', {
      type: 'text/csv',
    })
    fireEvent.change(dialog.getByLabelText('Chọn tệp Excel danh sách thí sinh'), {
      target: { files: [excelFile] },
    })

    expect(await dialog.findByText(/Hợp lệ: 2 thí sinh/)).toBeInTheDocument()
    // Provisional session must NOT appear on the page before submit
    expect(screen.queryByText(provisionalSession.title)).not.toBeInTheDocument()

    // Cancelling the dialog deletes the provisional session and leaves no orphan session on screen
    fireEvent.click(dialog.getByRole('button', { name: 'Hủy' }))
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: dialogName })).not.toBeInTheDocument(),
    )
    expect(deleteSession).toHaveBeenCalledWith(provisionalSession.id)
    expect(screen.queryByText(provisionalSession.title)).not.toBeInTheDocument()
  })

  it('automatically hides and cleans up an abandoned provisional session after a hard reload (Ctrl+F5)', async () => {
    const abandonedSession = {
      ...existingSession,
      id: 'session-abandoned-reload',
      title: 'PRN231 · FA26 · Thi thật 2026-10-01',
      candidateCount: 0,
      allocatedCandidateCount: 0,
      activeShiftCount: 0,
    }
    window.localStorage.setItem(
      'eo_provisional_exam_session_ids',
      JSON.stringify([abandonedSession.id]),
    )
    getSessions.mockResolvedValue([abandonedSession])
    getShifts.mockResolvedValue([])

    render(
      <MemoryRouter>
        <ExaminationOfficerExamManagementPage />
      </MemoryRouter>,
    )

    await waitFor(() => expect(deleteSession).toHaveBeenCalledWith(abandonedSession.id))
    expect(screen.queryByText(abandonedSession.title)).not.toBeInTheDocument()
    await waitFor(() =>
      expect(window.localStorage.getItem('eo_provisional_exam_session_ids')).toBeNull(),
    )
  })
})
